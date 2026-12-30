// ==========================================================
// GLOBAL AR HUNT V12 - 背景向量圖磚 MVT 解碼與 150m 區塊幾何合併 Worker (world_tile_worker.js)
// 1. 純原生零外部依賴 Protobuf / Mapbox Vector Tile (MVT .pbf) 解碼器，支援 OpenFreeMap / OpenMapTiles 格式
// 2. 解析 building、building:part (min_height > 0 嚴格分離至 elevatedParts)、transportation (含鐵道/橋梁/高架)、landuse/landcover/water 與地標名稱
// 3. 於背景執行多邊形耳切三角化、一樓／樓上分離立面與多樣屋頂（平頂／斜屋頂／尖頂／圓頂）生成，並依 150m×150m 區塊與材質合併為 Transferable Buffer
// ==========================================================

const METERS_PER_DEG_LAT = 111320;
const DEG2RAD = Math.PI / 180;

// ==========================================================
// 1. 輕量級 Protobuf Reader 與 MVT v2 解碼器
// ==========================================================
class PbfReader {
  constructor(buf, start = 0, end = buf.byteLength) {
    this.buf = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    this.pos = start;
    this.end = end;
  }
  readVarint() {
    let val = 0;
    let shift = 0;
    while (this.pos < this.end) {
      const b = this.buf[this.pos++];
      if (shift < 28) {
        val |= (b & 0x7f) << shift;
      } else {
        val += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) return val;
      shift += 7;
      if (shift > 56) break;
    }
    return val;
  }
  readSVarint() {
    const n = this.readVarint();
    return (n >>> 1) ^ -(n & 1);
  }
  readFloat() {
    const dv = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4);
    this.pos += 4;
    return dv.getFloat32(0, true);
  }
  readDouble() {
    const dv = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8);
    this.pos += 8;
    return dv.getFloat64(0, true);
  }
  readString() {
    const len = this.readVarint();
    const slice = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return textDecoder.decode(slice);
  }
  readPackedVarints() {
    const len = this.readVarint();
    const stop = Math.min(this.end, this.pos + len);
    const out = [];
    while (this.pos < stop) out.push(this.readVarint());
    return out;
  }
  skip(wireType) {
    if (wireType === 0) this.readVarint();
    else if (wireType === 1) this.pos += 8;
    else if (wireType === 2) { const len = this.readVarint(); this.pos += len; }
    else if (wireType === 5) this.pos += 4;
    else this.pos = this.end;
  }
}

const textDecoder = new TextDecoder("utf-8");

function readMvtValue(pbf, end) {
  let val = null;
  while (pbf.pos < end) {
    const tag = pbf.readVarint();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1) val = pbf.readString();
    else if (field === 2) val = pbf.readFloat();
    else if (field === 3) val = pbf.readDouble();
    else if (field === 4) val = pbf.readVarint();
    else if (field === 5) val = pbf.readVarint();
    else if (field === 6) val = pbf.readSVarint();
    else if (field === 7) val = pbf.readVarint() !== 0;
    else pbf.skip(wire);
  }
  return val;
}

function decodeMvtGeometry(geomInts, type) {
  const rings = [];
  let ring = null;
  let x = 0;
  let y = 0;
  let i = 0;
  const len = geomInts.length;
  while (i < len) {
    const cmdInt = geomInts[i++];
    const cmd = cmdInt & 0x7;
    const count = cmdInt >>> 3;
    if (cmd === 1 || cmd === 2) {
      for (let k = 0; k < count && i + 1 < len; k++) {
        const dx = geomInts[i++];
        const dy = geomInts[i++];
        x += (dx >>> 1) ^ -(dx & 1);
        y += (dy >>> 1) ^ -(dy & 1);
        if (cmd === 1) {
          if (ring && ring.length > 0) rings.push(ring);
          ring = [[x, y]];
        } else if (ring) {
          ring.push([x, y]);
        }
      }
    } else if (cmd === 7) {
      if (ring && ring.length > 0) {
        rings.push(ring);
        ring = null;
      }
    }
  }
  if (ring && ring.length > 0) rings.push(ring);
  return rings;
}

function readMvtFeature(pbf, end, keys, values) {
  let id = 0;
  let type = 0;
  let tagInts = null;
  let geomInts = null;
  while (pbf.pos < end) {
    const tag = pbf.readVarint();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1) id = pbf.readVarint();
    else if (field === 2) tagInts = pbf.readPackedVarints();
    else if (field === 3) type = pbf.readVarint();
    else if (field === 4) geomInts = pbf.readPackedVarints();
    else pbf.skip(wire);
  }
  const props = {};
  if (tagInts) {
    for (let i = 0; i + 1 < tagInts.length; i += 2) {
      const k = keys[tagInts[i]];
      if (k !== undefined) props[k] = values[tagInts[i + 1]];
    }
  }
  const rings = geomInts ? decodeMvtGeometry(geomInts, type) : [];
  return { id, type, props, rings };
}

function readMvtLayer(pbf, end) {
  let name = "";
  let extent = 4096;
  const keys = [];
  const values = [];
  const rawFeatures = [];
  while (pbf.pos < end) {
    const tag = pbf.readVarint();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 1) name = pbf.readString();
    else if (field === 2) {
      const len = pbf.readVarint();
      rawFeatures.push([pbf.pos, pbf.pos + len]);
      pbf.pos += len;
    } else if (field === 3) keys.push(pbf.readString());
    else if (field === 4) {
      const len = pbf.readVarint();
      const vEnd = pbf.pos + len;
      values.push(readMvtValue(pbf, vEnd));
      pbf.pos = vEnd;
    } else if (field === 5) extent = pbf.readVarint() || 4096;
    else pbf.skip(wire);
  }
  return { name, extent, keys, values, rawFeatures };
}

function tilePixelToLatLng(px, py, z, tx, ty, extent) {
  const n = Math.pow(2, z);
  const lng = ((tx + px / extent) / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * ((ty + py / extent) / n))));
  const lat = (latRad * 180) / Math.PI;
  return [lat, lng];
}

function signedRingArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]);
  }
  return a * 0.5;
}

const ROAD_WIDTH_MAP = {
  motorway: 14.0,
  trunk: 13.0,
  primary: 11.8,
  secondary: 10.2,
  tertiary: 8.8,
  minor: 6.8,
  unclassified: 7.2,
  residential: 6.6,
  living_street: 5.4,
  service: 4.8,
  rail: 6.2,
  transit: 6.2,
};

async function maybeDecompressGzip(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer);
  if (u8.byteLength >= 2 && u8[0] === 0x1f && u8[1] === 0x8b && typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  }
  return u8;
}

async function handleDecodeMvt(msg) {
  const { z, x, y, buffer } = msg;
  const u8 = await maybeDecompressGzip(buffer);
  const pbf = new PbfReader(u8);
  const layers = {};
  while (pbf.pos < pbf.end) {
    const tag = pbf.readVarint();
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field === 3 && wire === 2) {
      const len = pbf.readVarint();
      const lEnd = pbf.pos + len;
      const layer = readMvtLayer(pbf, lEnd);
      pbf.pos = lEnd;
      layers[layer.name] = layer;
    } else {
      pbf.skip(wire);
    }
  }

  const buildings = [];
  const elevatedParts = [];
  const roads = [];
  const landuses = [];
  const pois = [];

  // 1) building & building:part 圖層
  const bLayer = layers.building;
  if (bLayer) {
    for (let i = 0; i < bLayer.rawFeatures.length; i++) {
      const [s, e] = bLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, bLayer.keys, bLayer.values);
      if (feat.type !== 3 || !feat.rings.length) continue;
      const props = feat.props || {};
      const minH = Number(props.render_min_height ?? props.min_height ?? 0) || 0;
      const rawH = Number(props.render_height ?? props.height ?? 0);
      const levelsRaw = Number(props["building:levels"] ?? props.levels ?? 0);
      const levels = Number.isFinite(levelsRaw) && levelsRaw >= 1 && levelsRaw <= 120
        ? Math.round(levelsRaw)
        : (Number.isFinite(rawH) && rawH >= 2.5 ? Math.max(1, Math.round(rawH / 3.2)) : null);
      const heightM = Number.isFinite(rawH) && rawH >= 2.4 && rawH <= 550
        ? rawH
        : (levels ? levels * 3.2 : null);

      // 只取外環（MVT 規範：外環為順時針，面積 > 0）
      for (let ri = 0; ri < feat.rings.length; ri++) {
        const ring = feat.rings[ri];
        if (!ring || ring.length < 3) continue;
        if (ri > 0 && signedRingArea(ring) < 0) continue; // 忽略內洞環
        const pts = [];
        let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
        let sumLat = 0, sumLng = 0;
        for (let k = 0; k < ring.length; k++) {
          const [lt, lg] = tilePixelToLatLng(ring[k][0], ring[k][1], z, x, y, bLayer.extent);
          pts.push([lt, lg]);
          if (lt < minLat) minLat = lt;
          if (lt > maxLat) maxLat = lt;
          if (lg < minLng) minLng = lg;
          if (lg > maxLng) maxLng = lg;
          sumLat += lt;
          sumLng += lg;
        }
        if (pts.length < 3) continue;
        const cLat = sumLat / pts.length;
        const cLng = sumLng / pts.length;
        const cosLat = Math.max(0.2, Math.cos(cLat * DEG2RAD));
        const spanM = Math.max((maxLat - minLat) * METERS_PER_DEG_LAT, (maxLng - minLng) * METERS_PER_DEG_LAT * cosLat);
        if (spanM < 2.2) continue;
        const radiusM = Number(Math.max(4, Math.min(28, spanM * 0.5)).toFixed(1));

        const item = {
          id: `v_${z}_${x}_${y}_${feat.id || i}_${ri}`,
          name: String(props["name:zh"] || props.name || "").trim().slice(0, 22),
          nameEn: String(props["name:en"] || props.name_en || "").trim().slice(0, 24),
          buildingType: String(props.class || props.building || "yes"),
          amenity: String(props.amenity || ""),
          tourism: String(props.tourism || ""),
          railway: String(props.railway || ""),
          historic: String(props.historic || ""),
          leisure: String(props.leisure || ""),
          roofShape: String(props["roof:shape"] || props.roof_shape || ""),
          roofColour: String(props["roof:colour"] || props.roof_color || props.colour || ""),
          buildingColour: String(props["building:colour"] || props.color || props.colour || ""),
          buildingMaterial: String(props["building:material"] || props.material || ""),
          heightM,
          minHeightM: minH > 0 ? minH : 0,
          levels,
          underground: 0,
          levelsEstimated: levels != null && !props["building:levels"],
          floorLabel: levels ? `~${levels}F` : "",
          centerLat: cLat,
          centerLng: cLng,
          radiusM,
          minLat,
          maxLat,
          minLng,
          maxLng,
          polygon: pts,
          isElevatedPart: minH > 0.35,
        };

        // 紅線：min_height > 0 嚴格寫入 elevatedParts，絕不汙染地面 2D 碰撞表！
        if (item.isElevatedPart) {
          elevatedParts.push(item);
        } else {
          buildings.push(item);
        }
      }
    }
  }

  // 2) transportation 圖層（道路、橋梁、高架、鐵軌）
  const tLayer = layers.transportation;
  if (tLayer) {
    for (let i = 0; i < tLayer.rawFeatures.length; i++) {
      const [s, e] = tLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, tLayer.keys, tLayer.values);
      if (feat.type !== 2 || !feat.rings.length) continue;
      const props = feat.props || {};
      const cls = String(props.class || "");
      const brunnel = String(props.brunnel || "");
      const layerNum = Number(props.layer || 0) || 0;
      if (brunnel === "tunnel" || layerNum < 0) continue;
      if (!ROAD_WIDTH_MAP[cls]) continue;
      const isRail = cls === "rail" || cls === "transit";
      const isBridge = brunnel === "bridge" || props.bridge === "yes" || layerNum > 0;
      const elevM = isBridge ? Math.max(4.5, layerNum * 5.0) : 0;
      const widthM = ROAD_WIDTH_MAP[cls];

      for (let ri = 0; ri < feat.rings.length; ri++) {
        const line = feat.rings[ri];
        if (!line || line.length < 2) continue;
        const pts = [];
        for (let k = 0; k < line.length; k++) {
          pts.push(tilePixelToLatLng(line[k][0], line[k][1], z, x, y, tLayer.extent));
        }
        roads.push({
          id: `vr_${z}_${x}_${y}_${feat.id || i}_${ri}`,
          highway: cls,
          name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
          widthM,
          hasCenterline: !isRail && widthM >= 8.2,
          isWide: !isRail && widthM >= 11.0,
          isRail,
          isBridge,
          elevM,
          points: pts,
        });
      }
    }
  }

  // 3) landuse / landcover / water / park 圖層（偏鄉無建物區地形兜底）
  const pushLanduseLayer = (layer, defaultKind) => {
    if (!layer) return;
    for (let i = 0; i < layer.rawFeatures.length; i++) {
      const [s, e] = layer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, layer.keys, layer.values);
      if (feat.type !== 3 || !feat.rings.length) continue;
      const props = feat.props || {};
      const cls = String(props.class || props.subclass || defaultKind || "");
      let kind = defaultKind || "grass";
      if (layer.name === "water" || cls === "lake" || cls === "river" || cls === "pond" || cls === "ocean") kind = "water";
      else if (cls === "wood" || cls === "forest") kind = "forest";
      else if (cls === "farmland" || cls === "orchard" || cls === "vineyard" || cls === "agriculture") kind = "farmland";
      else if (cls === "park" || cls === "grass" || cls === "meadow" || cls === "recreation_ground" || cls === "garden") kind = "grass";
      else if (cls === "sand" || cls === "beach" || cls === "desert") kind = "sand";
      else if (cls === "cemetery" || cls === "pitch" || cls === "stadium") kind = "grass";
      else continue;

      const ring = feat.rings[0];
      if (!ring || ring.length < 3) continue;
      const step = Math.max(1, Math.floor(ring.length / 28));
      const pts = [];
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      let sumLat = 0, sumLng = 0;
      for (let k = 0; k < ring.length; k += step) {
        const [lt, lg] = tilePixelToLatLng(ring[k][0], ring[k][1], z, x, y, layer.extent);
        pts.push([lt, lg]);
        if (lt < minLat) minLat = lt;
        if (lt > maxLat) maxLat = lt;
        if (lg < minLng) minLng = lg;
        if (lg > maxLng) maxLng = lg;
        sumLat += lt;
        sumLng += lg;
      }
      if (pts.length < 3) continue;
      landuses.push({
        id: `lu_${z}_${x}_${y}_${layer.name}_${i}`,
        kind,
        name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
        centerLat: sumLat / pts.length,
        centerLng: sumLng / pts.length,
        minLat, maxLat, minLng, maxLng,
        polygon: pts,
      });
    }
  };
  pushLanduseLayer(layers.landcover, "grass");
  pushLanduseLayer(layers.landuse, "grass");
  pushLanduseLayer(layers.park, "grass");
  pushLanduseLayer(layers.water, "water");

  // 4) poi / transportation_name / place 地標與車站名稱
  const pushPoiLayer = (layer) => {
    if (!layer) return;
    for (let i = 0; i < layer.rawFeatures.length; i++) {
      const [s, e] = layer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, layer.keys, layer.values);
      if (feat.type !== 1 || !feat.rings.length || !feat.rings[0].length) continue;
      const props = feat.props || {};
      const cls = String(props.class || props.subclass || "");
      const name = String(props["name:zh"] || props.name || "").trim();
      const nameEn = String(props["name:en"] || props.name_en || "").trim();
      if (!name && !nameEn) continue;
      const isImportant = /railway|station|subway|tram|bus|park|attraction|museum|monument|castle|hospital|university|stadium|square|harbour|airport/.test(cls)
        || /車站|高鐵|捷運|公園|廣場|紀念|大橋|機場|醫院|博物館|寺|宮|廟|Station|Park|Plaza|Tower|Museum/i.test(name + " " + nameEn);
      if (!isImportant) continue;
      const [lt, lg] = tilePixelToLatLng(feat.rings[0][0][0], feat.rings[0][0][1], z, x, y, layer.extent);
      pois.push({
        id: `poi_${z}_${x}_${y}_${i}`,
        name: (name || nameEn).slice(0, 22),
        nameEn: nameEn.slice(0, 24),
        cls,
        lat: lt,
        lng: lg,
      });
    }
  };
  pushPoiLayer(layers.poi);
  pushPoiLayer(layers.place);

  return { z, x, y, buildings, elevatedParts, roads, landuses, pois };
}

// ==========================================================
// 2. 多邊形耳切三角化（Ear Clipping）與 150m 區塊幾何合併
// ==========================================================
function polyAreaXZ(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a * 0.5;
}

function pointInTri2D(px, pz, ax, az, bx, bz, cx, cz) {
  const v0x = cx - ax, v0z = cz - az;
  const v1x = bx - ax, v1z = bz - az;
  const v2x = px - ax, v2z = pz - az;
  const d00 = v0x * v0x + v0z * v0z;
  const d01 = v0x * v1x + v0z * v1z;
  const d02 = v0x * v2x + v0z * v2z;
  const d11 = v1x * v1x + v1z * v1z;
  const d12 = v1x * v2x + v1z * v2z;
  const inv = d00 * d11 - d01 * d01;
  if (Math.abs(inv) < 1e-9) return false;
  const u = (d11 * d02 - d01 * d12) / inv;
  const v = (d00 * d12 - d01 * d02) / inv;
  return u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001;
}

function triangulatePolygonXZ(rawPts) {
  const pts = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.15) pts.push(p);
  }
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.15) {
    pts.pop();
  }
  if (pts.length < 3) return [];
  // 統一轉為逆時針 (CCW in XZ: signed area > 0)
  if (polyAreaXZ(pts) < 0) pts.reverse();
  if (pts.length === 3) return [0, 1, 2];

  const idx = [];
  for (let i = 0; i < pts.length; i++) idx.push(i);
  const tris = [];
  let guard = pts.length * pts.length + 12;
  while (idx.length > 3 && guard-- > 0) {
    let clipped = false;
    const m = idx.length;
    for (let i = 0; i < m; i++) {
      const ia = idx[(i - 1 + m) % m];
      const ib = idx[i];
      const ic = idx[(i + 1) % m];
      const a = pts[ia], b = pts[ib], c = pts[ic];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-6) continue;
      let contains = false;
      for (let k = 0; k < m; k++) {
        const ik = idx[k];
        if (ik === ia || ik === ib || ik === ic) continue;
        const p = pts[ik];
        if (pointInTri2D(p[0], p[1], a[0], a[1], b[0], b[1], c[0], c[1])) {
          contains = true;
          break;
        }
      }
      if (contains) continue;
      tris.push(ia, ib, ic);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // 退化多邊形扇形兜底
      for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0], idx[i], idx[i + 1]);
      break;
    }
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
  return { pts, tris };
}

class MeshAccumulator {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.uv = [];
  }
  addTri(ax, ay, az, bx, by, bz, cx, cy, cz, u0, v0, u1, v1, u2, v2, nx, ny, nz) {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uv.push(u0, v0, u1, v1, u2, v2);
  }
  addQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, u0, v0, u1, v1) {
    // 計算面法線 (b-a) x (c-a)
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, u0, v0, u1, v0, u1, v1, nx, ny, nz);
    this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, u0, v0, u1, v1, u0, v1, nx, ny, nz);
  }
}

function hashSeed(a, b) {
  let h = Math.imul(Math.floor(a * 10000), 374761393) ^ Math.imul(Math.floor(b * 10000), 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function classifyArchWorker(b, levels) {
  const nm = String(b.name || "");
  const bt = String(b.buildingType || "").toLowerCase();
  const am = String(b.amenity || "").toLowerCase();
  const rw = String(b.railway || "").toLowerCase();
  const mat = String(b.buildingMaterial || "").toLowerCase();
  if (b.isElevatedPart) return "canopy";
  if (rw === "station" || bt === "train_station" || bt === "transportation" || /車站|高鐵|轉運站|捷運站|Station/i.test(nm)) return "station";
  if (am === "place_of_worship" || bt === "temple" || bt === "shrine" || bt === "church" || /宮|廟|寺|神社|教堂|紀念館|博物館/i.test(nm)) return "temple";
  if (mat === "glass" || levels >= 11 || bt === "office" || bt === "hotel" || (bt === "commercial" && levels >= 7)) return "glass";
  return "default";
}

function handleBuildMergedChunks(msg) {
  const {
    refLat, refLng, originVersion, chunkSizeM = 150,
    buildings = [], elevatedParts = [], regionPack = "tw_east_asia",
    hideZones = [], maxDistM = 380,
  } = msg;

  const cosLat = Math.max(0.25, Math.cos(refLat * DEG2RAD));
  const toXZ = (lt, lg) => [
    (lg - refLng) * METERS_PER_DEG_LAT * cosLat,
    -(lt - refLat) * METERS_PER_DEG_LAT,
  ];

  // chunkBuckets[chunkKey][matKey] = MeshAccumulator
  const chunkBuckets = new Map();
  const getAcc = (chunkKey, matKey) => {
    let cmap = chunkBuckets.get(chunkKey);
    if (!cmap) { cmap = new Map(); chunkBuckets.set(chunkKey, cmap); }
    let acc = cmap.get(matKey);
    if (!acc) { acc = new MeshAccumulator(); cmap.set(matKey, acc); }
    return acc;
  };

  const isInsideHideZone = (lt, lg) => {
    for (let i = 0; i < hideZones.length; i++) {
      const hz = hideZones[i];
      const dLat = (lt - hz.lat) * METERS_PER_DEG_LAT;
      const dLng = (lg - hz.lng) * METERS_PER_DEG_LAT * cosLat;
      if (Math.hypot(dLat, dLng) <= hz.radiusM) return true;
    }
    return false;
  };

  const allItems = [...buildings, ...elevatedParts];
  const collidersOut = [];

  for (let i = 0; i < allItems.length; i++) {
    const b = allItems[i];
    if (!b || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    const [cx, cz] = toXZ(b.centerLat, b.centerLng);
    const distOrigin = Math.hypot(cx, cz);
    if (distOrigin > maxDistM) continue;
    if (isInsideHideZone(b.centerLat, b.centerLng)) continue;

    const rawXZ = [];
    for (let k = 0; k < b.polygon.length; k++) {
      rawXZ.push(toXZ(b.polygon[k][0], b.polygon[k][1]));
    }
    const triRes = triangulatePolygonXZ(rawXZ);
    const pts = Array.isArray(triRes) ? rawXZ : triRes.pts;
    const tris = Array.isArray(triRes) ? triRes : triRes.tris;
    if (!pts || pts.length < 3 || !tris || tris.length < 3) continue;

    const seed = hashSeed(b.centerLat, b.centerLng);
    const baseY = Math.max(0, Number(b.minHeightM || 0));
    const estLevels = b.levels || (3 + Math.floor(seed * 5));
    const topY = b.heightM && b.heightM > baseY + 1.2
      ? Math.min(260, b.heightM)
      : Math.max(baseY + 2.8, Math.min(68, estLevels * 3.2));
    const hM = Math.max(1.6, topY - baseY);

    if (!b.isElevatedPart) {
      collidersOut.push({
        minLat: b.minLat, maxLat: b.maxLat,
        minLng: b.minLng, maxLng: b.maxLng,
        cLat: b.centerLat, cLng: b.centerLng,
        ring: b.polygon,
        topM: topY,
      });
    }

    const chunkX = Math.floor(cx / chunkSizeM);
    const chunkZ = Math.floor(cz / chunkSizeM);
    const chunkKey = `${chunkX}_${chunkZ}`;

    const arch = classifyArchWorker(b, estLevels);
    const variantIdx = Math.floor(seed * 4) % 4;
    const hasDistinct1F = !b.isElevatedPart && hM >= 5.2 && arch !== "glass" && arch !== "canopy";
    const splitY = hasDistinct1F ? Math.min(baseY + 3.6, topY - 1.4) : baseY;

    const groundWallKey = arch === "glass" ? "glass_wall"
      : (arch === "canopy" ? "canopy_metal"
        : (arch === "station" ? "station_1f"
          : (arch === "temple" ? "temple_wall" : `wall_1f_${regionPack}_${variantIdx}`)));
    const upperWallKey = arch === "glass" ? "glass_wall"
      : (arch === "canopy" ? "canopy_metal"
        : (arch === "station" ? "station_upper"
          : (arch === "temple" ? "temple_wall" : `wall_up_${regionPack}_${variantIdx}`)));

    const acc1F = getAcc(chunkKey, groundWallKey);
    const accUp = getAcc(chunkKey, upperWallKey);

    // 1) 外牆（強制 CCW 逆時針保證外法線朝外；一樓與二樓以上分離貼圖！）
    const nPts = pts.length;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < nPts; k++) {
      const p0 = pts[k];
      const p1 = pts[(k + 1) % nPts];
      if (p0[0] < minX) minX = p0[0]; if (p0[0] > maxX) maxX = p0[0];
      if (p0[1] < minZ) minZ = p0[1]; if (p0[1] > maxZ) maxZ = p0[1];
      const edgeLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (edgeLen < 0.25) continue;
      const uRepeat = Math.max(0.5, edgeLen / 7.5);

      if (hasDistinct1F) {
        // 一樓立面（鐵捲門／店面／騎樓）：[baseY .. splitY]
        acc1F.addQuad(
          p0[0], baseY, p0[1],
          p1[0], baseY, p1[1],
          p1[0], splitY, p1[1],
          p0[0], splitY, p0[1],
          0, 0, uRepeat, 1.0
        );
        // 二樓以上立面（窗格／陽台／夜間微光）：[splitY .. topY]
        const upFloors = Math.max(1, (topY - splitY) / 3.2);
        accUp.addQuad(
          p0[0], splitY, p0[1],
          p1[0], splitY, p1[1],
          p1[0], topY, p1[1],
          p0[0], topY, p0[1],
          0, 0, uRepeat, upFloors
        );
      } else {
        const totFloors = Math.max(1, hM / 3.2);
        accUp.addQuad(
          p0[0], baseY, p0[1],
          p1[0], baseY, p1[1],
          p1[0], topY, p1[1],
          p0[0], topY, p0[1],
          0, 0, uRepeat, totFloors
        );
      }
    }

    // 2) 屋頂結構（支援 OSM roof:shape：平頂／斜屋頂 gabled・hipped／圓頂 dome／尖頂 pyramidal）
    const rsRaw = String(b.roofShape || "").toLowerCase();
    const spanX = Math.max(2, maxX - minX);
    const spanZ = Math.max(2, maxZ - minZ);
    const minSpan = Math.min(spanX, spanZ);
    const isPitchedRegion = regionPack === "japan" || regionPack === "europe";
    let roofMode = "flat";
    if (rsRaw === "dome" || rsRaw === "onion" || rsRaw === "half-dome") roofMode = "dome";
    else if (rsRaw === "pyramidal" || rsRaw === "cone") roofMode = "pyramidal";
    else if (rsRaw === "gabled" || rsRaw === "hipped" || rsRaw === "pitched" || rsRaw === "half-hipped" || arch === "temple") roofMode = "pitched";
    else if (isPitchedRegion && !b.isElevatedPart && estLevels <= 5 && minSpan <= 22 && seed > 0.35) roofMode = "pitched";

    const roofMatKey = arch === "temple"
      ? "roof_terracotta"
      : (roofMode === "pitched"
        ? (regionPack === "japan" ? "roof_slate" : "roof_terracotta")
        : (roofMode === "dome" ? "roof_copper" : (arch === "canopy" ? "canopy_metal" : "roof_concrete")));
    const accRoof = getAcc(chunkKey, roofMatKey);

    if (roofMode === "flat" || nPts > 26 || minSpan > 48) {
      for (let t = 0; t + 2 < tris.length; t += 3) {
        const pa = pts[tris[t]], pb = pts[tris[t + 1]], pc = pts[tris[t + 2]];
        // 朝上法線 +Y：交換 pb / pc 使 Three.js 右手座標系頂面朝上
        accRoof.addTri(
          pa[0], topY, pa[1],
          pc[0], topY, pc[1],
          pb[0], topY, pb[1],
          pa[0] / 12, pa[1] / 12,
          pc[0] / 12, pc[1] / 12,
          pb[0] / 12, pb[1] / 12,
          0, 1, 0
        );
      }
      // 平頂屋頂外緣細邊框線（增強戰術低多邊形輪廓辨識度）
      if (!b.isElevatedPart && hM >= 4.5 && nPts <= 16) {
        const accEdge = getAcc(chunkKey, "roof_trim");
        const rimH = 0.42;
        for (let k = 0; k < nPts; k++) {
          const p0 = pts[k];
          const p1 = pts[(k + 1) % nPts];
          accEdge.addQuad(
            p0[0], topY, p0[1],
            p1[0], topY, p1[1],
            p1[0], topY + rimH, p1[1],
            p0[0], topY + rimH, p0[1],
            0, 0, 1, 1
          );
        }
      }
    } else if (roofMode === "dome") {
      // 雙層圓頂（低多邊形八面圓穹）
      const midY = topY + Math.min(4.2, minSpan * 0.24);
      const peakY = topY + Math.min(6.8, minSpan * 0.38);
      for (let k = 0; k < nPts; k++) {
        const p0 = pts[k], p1 = pts[(k + 1) % nPts];
        const m0x = p0[0] + (cx - p0[0]) * 0.45, m0z = p0[1] + (cz - p0[1]) * 0.45;
        const m1x = p1[0] + (cx - p1[0]) * 0.45, m1z = p1[1] + (cz - p1[1]) * 0.45;
        accRoof.addQuad(p0[0], topY, p0[1], p1[0], topY, p1[1], m1x, midY, m1z, m0x, midY, m0z, 0, 0, 1, 1);
        const e1x = m1x - m0x, e1y = 0, e1z = m1z - m0z;
        const e2x = cx - m0x, e2y = peakY - midY, e2z = cz - m0z;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1;
        accRoof.addTri(m0x, midY, m0z, m1x, midY, m1z, cx, peakY, cz, 0, 0, 1, 0, 0.5, 1, nx / nl, ny / nl, nz / nl);
      }
    } else {
      // 斜屋頂 / 尖頂（收斂至中心屋脊高度）
      const peakY = topY + Math.max(1.5, Math.min(5.2, minSpan * (roofMode === "pyramidal" ? 0.34 : 0.24)));
      for (let k = 0; k < nPts; k++) {
        const p0 = pts[k], p1 = pts[(k + 1) % nPts];
        const e1x = p1[0] - p0[0], e1y = 0, e1z = p1[1] - p0[1];
        const e2x = cx - p0[0], e2y = peakY - topY, e2z = cz - p0[1];
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1;
        accRoof.addTri(
          p0[0], topY, p0[1],
          p1[0], topY, p1[1],
          cx, peakY, cz,
          0, 0, 1, 0, 0.5, 1,
          nx / nl, ny / nl, nz / nl
        );
      }
    }
  }

  // 封裝為 Transferable TypedArrays 回傳主執行緒
  const chunksOut = [];
  const transferables = [];
  chunkBuckets.forEach((matMap, chunkKey) => {
    const [cxIdx, czIdx] = chunkKey.split("_").map(Number);
    const meshes = [];
    matMap.forEach((acc, matKey) => {
      if (acc.pos.length === 0) return;
      const positions = new Float32Array(acc.pos);
      const normals = new Float32Array(acc.nor);
      const uvs = new Float32Array(acc.uv);
      transferables.push(positions.buffer, normals.buffer, uvs.buffer);
      meshes.push({ matKey, positions, normals, uvs });
    });
    if (meshes.length > 0) {
      chunksOut.push({
        chunkKey,
        centerX: (cxIdx + 0.5) * chunkSizeM,
        centerZ: (czIdx + 0.5) * chunkSizeM,
        meshes,
      });
    }
  });

  return {
    payload: {
      refLat,
      refLng,
      originVersion,
      chunks: chunksOut,
      colliders: collidersOut,
    },
    transferables,
  };
}

// ==========================================================
// 3. Worker 訊息分派
// ==========================================================
self.onmessage = async (ev) => {
  const msg = ev.data || {};
  const id = msg.id;
  try {
    if (msg.type === "decode_mvt") {
      const result = await handleDecodeMvt(msg);
      self.postMessage({ id, ok: true, result });
    } else if (msg.type === "build_merged_chunks") {
      const { payload, transferables } = handleBuildMergedChunks(msg);
      self.postMessage({ id, ok: true, result: payload }, transferables);
    } else {
      self.postMessage({ id, ok: false, error: "unknown_task" });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err?.message || err) });
  }
};
