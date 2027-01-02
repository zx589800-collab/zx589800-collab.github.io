// ==========================================================
// GLOBAL AR HUNT V12 - 背景向量圖磚 MVT 解碼與 150m 區塊幾何合併 Worker (world_tile_worker.js)
// 1. 純原生零外部依賴 Protobuf / Mapbox Vector Tile (MVT .pbf) 解碼器，完整保留 Multipolygon 外環與內洞 (holes)
// 2. 全域演算法修正：封堵無支撐懸空 min_height 建築、強制正確外法線杜絕單面透視牆、開放式運動場/雨棚去實牆與碰撞、建物退縮避讓道路
// 3. 解析動態車道數 (lanes) 與單行道 (oneway)、行人步道 (footways)、水道線 (waterways)、硬鋪面廣場與森林/水域
// 4. 背景執行帶洞多邊形橋接耳切三角化、150m 區塊材質合併與平頂屋頂機電/水塔/雨棚柱實例點輸出
// ==========================================================

const METERS_PER_DEG_LAT = 111320;
const DEG2RAD = Math.PI / 180;

const OPEN_CANOPY_TYPES = new Set([
  "roof", "canopy", "pavilion", "kiosk", "shed", "carport", "shelter", "gazebo", "pergola",
]);
const OPEN_SPORTS_LEISURE = new Set([
  "track", "pitch", "playground", "golf_course", "swimming_pool",
]);
const COMMERCIAL_POI_RE = /shop|rental|car_rental|parking|restaurant|cafe|fast_food|bar|pub|bank|atm|fuel|pharmacy|convenience|supermarket|mall|department_store|hotel|motel|hostel|clinic|dentist|hairdresser|beauty|laundry|bakery|butcher|clothes|electronics|mobile_phone|jewelry|optician|real_estate|travel_agency|insurance|office|company|commercial|retail/i;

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

function decodeMvtGeometry(geomInts) {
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
  const rings = geomInts ? decodeMvtGeometry(geomInts) : [];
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

function pointInRing2D(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const inter = ((yi > py) !== (yj > py))
      && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (inter) inside = !inside;
  }
  return inside;
}

// 依 MVT v2 規範把同一個 Feature 的多個環分組為 [{ outer, holes: [...] }]
function groupMvtPolygonRings(rings) {
  const polygons = [];
  if (!Array.isArray(rings) || rings.length === 0) return polygons;
  let outerSign = 0;
  for (let i = 0; i < rings.length; i++) {
    const ring = rings[i];
    if (!ring || ring.length < 3) continue;
    const area = signedRingArea(ring);
    if (Math.abs(area) < 0.25) continue;
    if (polygons.length === 0) {
      outerSign = area > 0 ? 1 : -1;
      polygons.push({ outer: ring, holes: [] });
      continue;
    }
    const isOuter = (area > 0 ? 1 : -1) === outerSign;
    if (isOuter) {
      polygons.push({ outer: ring, holes: [] });
    } else {
      // 內洞環：掛載至包覆此洞的外環（優先檢查最後一個外環，再回溯所有外環）
      const probe = ring[0];
      let attached = false;
      for (let p = polygons.length - 1; p >= 0; p--) {
        if (pointInRing2D(probe[0], probe[1], polygons[p].outer)) {
          polygons[p].holes.push(ring);
          attached = true;
          break;
        }
      }
      if (!attached && polygons.length > 0) {
        polygons[polygons.length - 1].holes.push(ring);
      }
    }
  }
  return polygons;
}

const ROAD_DEFAULT_LANES = {
  motorway: 4,
  motorway_link: 2,
  trunk: 4,
  trunk_link: 2,
  primary: 4,
  primary_link: 2,
  secondary: 2,
  secondary_link: 2,
  tertiary: 2,
  tertiary_link: 1,
  link: 2,
  minor: 2,
  street: 2,
  street_limited: 1,
  unclassified: 2,
  residential: 2,
  living_street: 1,
  service: 1,
  road: 2,
  pedestrian: 1,
  track: 1,
  rail: 2,
  transit: 2,
};

const ROAD_WIDTH_MAP = {
  motorway: 14.2,
  motorway_link: 7.4,
  trunk: 13.4,
  trunk_link: 7.2,
  primary: 12.6,
  primary_link: 7.0,
  secondary: 9.2,
  secondary_link: 6.4,
  tertiary: 8.2,
  tertiary_link: 6.0,
  link: 6.8,
  minor: 6.4,
  street: 6.4,
  street_limited: 5.0,
  unclassified: 6.8,
  residential: 6.4,
  living_street: 4.8,
  service: 4.6,
  road: 6.4,
  pedestrian: 4.2,
  track: 4.2,
  rail: 6.0,
  transit: 6.0,
};

const FOOTWAY_CLASSES = new Set(["path", "footway", "steps", "cycleway"]);

function parseOsmWidthMeters(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  const n = parseFloat(String(raw).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= 1.5 && n <= 120 ? n : fallback;
}

function resolveRoadMetrics(cls, props, isRail) {
  if (isRail) {
    return { lanes: 2, widthM: 6.0, isOneway: false, onewayReverse: false };
  }
  const onewayVal = props.oneway;
  const isOneway = onewayVal === 1 || onewayVal === true || onewayVal === "yes" || onewayVal === "1" || onewayVal === "-1";
  const onewayReverse = onewayVal === "-1" || onewayVal === -1;
  const rawLanes = Number(props.lanes);
  let lanes = Number.isFinite(rawLanes) && rawLanes >= 1 && rawLanes <= 8
    ? Math.round(rawLanes)
    : (ROAD_DEFAULT_LANES[cls] || 2);
  if (isOneway && !Number.isFinite(rawLanes)) {
    lanes = Math.max(1, Math.min(3, Math.ceil(lanes * 0.55)));
  }
  let widthM = ROAD_WIDTH_MAP[cls] || 6.6;
  if (Number.isFinite(rawLanes) && rawLanes >= 1 && rawLanes <= 8) {
    widthM = Math.max(3.8, Math.min(22.0, lanes * 3.35 + (isOneway ? 0.6 : 1.0)));
  } else if (isOneway) {
    widthM = Math.max(4.0, Math.min(12.0, lanes * 3.4 + 0.8));
  }
  return { lanes, widthM: Number(widthM.toFixed(1)), isOneway, onewayReverse };
}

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

function convertRingToLatLng(ring, z, x, y, extent, maxVerts = 0) {
  const step = maxVerts > 0 && ring.length > maxVerts ? Math.max(1, Math.floor(ring.length / maxVerts)) : 1;
  const pts = [];
  for (let k = 0; k < ring.length; k += step) {
    pts.push(tilePixelToLatLng(ring[k][0], ring[k][1], z, x, y, extent));
  }
  return pts;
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
  const footways = [];
  const waterways = [];
  const landuses = [];
  const barriers = [];
  const pois = [];

  // 1) building & building:part 圖層（完整保留 Multipolygon 內洞、區分開放棚架與運動場）
  const bLayer = layers.building;
  if (bLayer) {
    for (let i = 0; i < bLayer.rawFeatures.length; i++) {
      const [s, e] = bLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, bLayer.keys, bLayer.values);
      if (feat.type !== 3 || !feat.rings.length) continue;
      const props = feat.props || {};
      const bt = String(props.class || props.building || "yes").toLowerCase();
      const leisure = String(props.leisure || "").toLowerCase();
      const sport = String(props.sport || "").toLowerCase();
      const amenity = String(props.amenity || "").toLowerCase();

      // 過濾純露天運動場地（田徑場跑道、球場草皮等不得長出實體建築牆）
      const isOpenSports = OPEN_SPORTS_LEISURE.has(leisure)
        || bt === "track" || bt === "pitch"
        || (sport === "athletics" && bt !== "stadium" && bt !== "grandstand");
      if (isOpenSports) continue;

      const isOpenCanopy = OPEN_CANOPY_TYPES.has(bt)
        || amenity === "shelter"
        || String(props.public_transport || "") === "platform";

      const minH = Number(props.render_min_height ?? props.min_height ?? 0) || 0;
      const rawH = Number(props.render_height ?? props.height ?? 0);
      const levelsRaw = Number(props["building:levels"] ?? props.levels ?? 0);
      const levels = Number.isFinite(levelsRaw) && levelsRaw >= 1 && levelsRaw <= 120
        ? Math.round(levelsRaw)
        : (Number.isFinite(rawH) && rawH >= 2.5 ? Math.max(1, Math.round(rawH / 3.2)) : null);
      const heightM = Number.isFinite(rawH) && rawH >= 2.4 && rawH <= 550
        ? rawH
        : (levels ? levels * 3.2 : (isOpenCanopy ? 4.2 : null));

      const grouped = groupMvtPolygonRings(feat.rings);
      for (let ri = 0; ri < grouped.length; ri++) {
        const poly = grouped[ri];
        const pts = convertRingToLatLng(poly.outer, z, x, y, bLayer.extent, 0);
        if (pts.length < 3) continue;
        let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
        let sumLat = 0, sumLng = 0;
        for (let k = 0; k < pts.length; k++) {
          const lt = pts[k][0], lg = pts[k][1];
          if (lt < minLat) minLat = lt;
          if (lt > maxLat) maxLat = lt;
          if (lg < minLng) minLng = lg;
          if (lg > maxLng) maxLng = lg;
          sumLat += lt;
          sumLng += lg;
        }
        const cLat = sumLat / pts.length;
        const cLng = sumLng / pts.length;
        const cosLat = Math.max(0.2, Math.cos(cLat * DEG2RAD));
        const spanM = Math.max((maxLat - minLat) * METERS_PER_DEG_LAT, (maxLng - minLng) * METERS_PER_DEG_LAT * cosLat);
        if (spanM < 2.2) continue;

        const holesLatLng = [];
        for (let hi = 0; hi < poly.holes.length; hi++) {
          const hPts = convertRingToLatLng(poly.holes[hi], z, x, y, bLayer.extent, 0);
          if (hPts.length >= 3) holesLatLng.push(hPts);
        }

        // 若大型田徑場/體育場無內洞但被標記為 stadium/grandstand 且面積過大，避免把整個操場封成實心方塊
        if ((bt === "stadium" || leisure === "stadium") && holesLatLng.length === 0 && spanM > 70) {
          continue;
        }

        const radiusM = Number(Math.max(4, Math.min(36, spanM * 0.5)).toFixed(1));
        const item = {
          id: `v_${z}_${x}_${y}_${feat.id || i}_${ri}`,
          name: String(props["name:zh"] || props.name || "").trim().slice(0, 22),
          nameEn: String(props["name:en"] || props.name_en || "").trim().slice(0, 24),
          buildingType: bt,
          amenity,
          tourism: String(props.tourism || ""),
          railway: String(props.railway || ""),
          historic: String(props.historic || ""),
          leisure,
          roofShape: String(props["roof:shape"] || props.roof_shape || ""),
          roofColour: String(props["roof:colour"] || props.roof_color || props.colour || ""),
          buildingColour: String(props["building:colour"] || props.color || props.colour || ""),
          buildingMaterial: String(props["building:material"] || props.material || ""),
          heightM,
          minHeightM: minH > 0 ? minH : (isOpenCanopy ? 2.9 : 0),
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
          holes: holesLatLng,
          isOpenCanopy,
          isElevatedPart: minH > 0.35 && !isOpenCanopy,
        };

        if (item.isElevatedPart) {
          elevatedParts.push(item);
        } else {
          buildings.push(item);
        }
      }
    }
  }

  // 2) transportation 圖層（動態多線道/單行道、橋梁與高架、鐵軌、公園/廣場行人步道）
  const tLayer = layers.transportation;
  if (tLayer) {
    for (let i = 0; i < tLayer.rawFeatures.length; i++) {
      const [s, e] = tLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, tLayer.keys, tLayer.values);
      if (feat.type !== 2 || !feat.rings.length) continue;
      const props = feat.props || {};
      const cls = String(props.class || "").toLowerCase();
      const subCls = String(props.subclass || "").toLowerCase();
      const brunnel = String(props.brunnel || "").toLowerCase();
      const layerNum = Number(props.layer || 0) || 0;
      if (brunnel === "tunnel" || layerNum < 0) continue;

      const explicitBridge = brunnel === "bridge" || props.bridge === "yes" || props.bridge === 1;
      const isFootway = FOOTWAY_CLASSES.has(cls) || FOOTWAY_CLASSES.has(subCls);

      // 公園/廣場內行人步道單獨輸出至 footways：僅明確標記 bridge=yes 才抬升，一般步道嚴禁浮空
      if (isFootway) {
        const fwIsBridge = explicitBridge;
        const fwElevM = fwIsBridge ? Math.max(3.6, Math.min(7.5, (layerNum > 0 ? layerNum : 1) * 4.0)) : 0;
        const fwWidth = cls === "cycleway" ? 2.6 : 2.2;
        for (let ri = 0; ri < feat.rings.length; ri++) {
          const line = feat.rings[ri];
          if (!line || line.length < 2) continue;
          const pts = convertRingToLatLng(line, z, x, y, tLayer.extent, 0);
          footways.push({
            id: `fw_${z}_${x}_${y}_${feat.id || i}_${ri}`,
            kind: subCls || cls,
            widthM: fwWidth,
            isBridge: fwIsBridge,
            elevM: fwElevM,
            points: pts,
          });
        }
        continue;
      }

      const effectiveCls = ROAD_WIDTH_MAP[cls] ? cls
        : (ROAD_WIDTH_MAP[subCls] ? subCls
          : (cls.endsWith("_link") || subCls.endsWith("_link") ? "link" : ""));
      if (!effectiveCls) continue;
      const isRail = effectiveCls === "rail" || effectiveCls === "transit";
      const isBridge = explicitBridge || layerNum >= 1;
      const elevM = isBridge ? Math.max(4.0, Math.min(8.5, (layerNum > 0 ? layerNum : 1) * 4.4)) : 0;
      const metrics = resolveRoadMetrics(effectiveCls, props, isRail);

      for (let ri = 0; ri < feat.rings.length; ri++) {
        try {
          const line = feat.rings[ri];
          if (!line || line.length < 2) continue;
          const rawPts = convertRingToLatLng(line, z, x, y, tLayer.extent, 0);
          const pts = [];
          for (let pi = 0; pi < rawPts.length; pi++) {
            const p = rawPts[pi];
            if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
            if (pts.length > 0 && Math.abs(p[0] - pts[pts.length - 1][0]) < 1e-7 && Math.abs(p[1] - pts[pts.length - 1][1]) < 1e-7) continue;
            pts.push(p);
          }
          if (pts.length < 2) continue;
          roads.push({
            id: `vr_${z}_${x}_${y}_${feat.id || i}_${ri}`,
            highway: effectiveCls,
            name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
            lanes: metrics.lanes,
            widthM: metrics.widthM,
            isOneway: metrics.isOneway,
            onewayReverse: metrics.onewayReverse,
            hasCenterline: !isRail && !metrics.isOneway && metrics.lanes >= 2 && metrics.widthM >= 7.6,
            isWide: !isRail && metrics.lanes >= 4,
            isRail,
            isBridge,
            layer: layerNum,
            elevM,
            points: pts,
          });
        } catch (_) {}
      }
    }
  }

  // 2b) waterway 圖層（完整涵蓋 river/canal/stream/drain/ditch 線段與 riverbank 面狀水體）
  const wwLayer = layers.waterway;
  if (wwLayer) {
    for (let i = 0; i < wwLayer.rawFeatures.length; i++) {
      const [s, e] = wwLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, wwLayer.keys, wwLayer.values);
      if (!feat.rings.length) continue;
      const props = feat.props || {};
      const cls = String(props.class || props.subclass || "stream").toLowerCase();
      if (props.tunnel === "yes" || props.brunnel === "tunnel") continue;
      if (feat.type === 3) {
        const grouped = groupMvtPolygonRings(feat.rings);
        for (let ri = 0; ri < grouped.length; ri++) {
          const pts = convertRingToLatLng(grouped[ri].outer, z, x, y, wwLayer.extent, 42);
          if (pts.length < 3) continue;
          let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180, sumLat = 0, sumLng = 0;
          for (let k = 0; k < pts.length; k++) {
            const lt = pts[k][0], lg = pts[k][1];
            if (lt < minLat) minLat = lt; if (lt > maxLat) maxLat = lt;
            if (lg < minLng) minLng = lg; if (lg > maxLng) maxLng = lg;
            sumLat += lt; sumLng += lg;
          }
          landuses.push({
            id: `wwp_${z}_${x}_${y}_${i}_${ri}`,
            kind: "water",
            subKind: cls || "river",
            name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
            centerLat: sumLat / pts.length,
            centerLng: sumLng / pts.length,
            minLat, maxLat, minLng, maxLng,
            polygon: pts,
            holes: grouped[ri].holes.map((hr) => convertRingToLatLng(hr, z, x, y, wwLayer.extent, 28)).filter((h) => h.length >= 3),
          });
        }
        continue;
      }
      if (feat.type !== 2) continue;
      const defW = cls === "river" ? 16.0 : (cls === "canal" ? 8.5 : (cls === "drain" || cls === "ditch" ? 3.8 : 4.6));
      const widthM = parseOsmWidthMeters(props.width, defW);
      for (let ri = 0; ri < feat.rings.length; ri++) {
        const line = feat.rings[ri];
        if (!line || line.length < 2) continue;
        const pts = convertRingToLatLng(line, z, x, y, wwLayer.extent, 0);
        if (pts.length < 2) continue;
        waterways.push({
          id: `ww_${z}_${x}_${y}_${feat.id || i}_${ri}`,
          kind: cls,
          widthM,
          name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
          points: pts,
        });
      }
    }
  }

  // 2c) barrier 圖層（若圖磚提供圍牆／圍籬線段則一併匯出）
  const barLayer = layers.barrier || layers.boundaries;
  if (barLayer && barLayer.name === "barrier") {
    for (let i = 0; i < barLayer.rawFeatures.length; i++) {
      const [s, e] = barLayer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, barLayer.keys, barLayer.values);
      if ((feat.type !== 2 && feat.type !== 3) || !feat.rings.length) continue;
      const props = feat.props || {};
      const bCls = String(props.class || props.subclass || props.barrier || "wall").toLowerCase();
      if (!/wall|fence|hedge|retaining/.test(bCls)) continue;
      for (let ri = 0; ri < feat.rings.length; ri++) {
        const pts = convertRingToLatLng(feat.rings[ri], z, x, y, barLayer.extent, 0);
        if (pts.length >= 2) {
          barriers.push({ id: `bar_${z}_${x}_${y}_${i}_${ri}`, kind: bCls, closed: feat.type === 3, points: pts });
        }
      }
    }
  }

  // 3) landuse / landcover / water / park 圖層（1:1 還原硬鋪面廣場、草地、森林、全類別水域、運動場）
  const pushLanduseLayer = (layer, defaultKind) => {
    if (!layer) return;
    for (let i = 0; i < layer.rawFeatures.length; i++) {
      const [s, e] = layer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, layer.keys, layer.values);
      if (feat.type !== 3 || !feat.rings.length) continue;
      const props = feat.props || {};
      const cls = String(props.class || props.subclass || defaultKind || "").toLowerCase();
      let kind = defaultKind || "grass";
      let subKind = cls;
      if (layer.name === "aeroway" || cls === "aerodrome" || cls === "runway" || cls === "apron" || cls === "helipad" || cls === "taxiway" || cls === "terminal") {
        kind = "aeroway";
        subKind = cls || "aerodrome";
      } else if (cls === "military" || cls === "barracks" || cls === "airfield" || cls === "naval_base" || cls === "range" || cls === "training_area" || cls === "danger_area") {
        kind = "military";
        subKind = cls || "military";
      } else if (
        layer.name === "water"
        || cls === "water" || cls === "lake" || cls === "river" || cls === "riverbank"
        || cls === "pond" || cls === "ocean" || cls === "sea" || cls === "bay" || cls === "coastline"
        || cls === "reservoir" || cls === "basin" || cls === "wetland" || cls === "canal"
        || cls === "dock" || cls === "swimming_pool" || cls === "stream"
      ) {
        kind = "water";
        subKind = (cls === "ocean" || cls === "sea" || cls === "bay" || cls === "coastline") ? "ocean"
          : (cls === "river" || cls === "riverbank" || cls === "canal" ? "river" : "lake");
      } else if (cls === "wood" || cls === "forest" || cls === "scrub") {
        kind = "forest";
      } else if (cls === "farmland" || cls === "orchard" || cls === "vineyard" || cls === "agriculture") {
        kind = "farmland";
      } else if (cls === "pedestrian" || cls === "plaza" || cls === "square" || cls === "marketplace" || cls === "common") {
        kind = "hardscape";
      } else if (cls === "track") {
        kind = "athletic_track";
      } else if (cls === "pitch" || cls === "stadium") {
        kind = "pitch";
      } else if (cls === "park" || cls === "grass" || cls === "meadow" || cls === "recreation_ground" || cls === "garden" || cls === "village_green" || cls === "cemetery") {
        kind = "grass";
      } else if (cls === "sand" || cls === "beach" || cls === "desert") {
        kind = "sand";
      } else {
        continue;
      }

      const grouped = groupMvtPolygonRings(feat.rings);
      for (let ri = 0; ri < grouped.length; ri++) {
        const poly = grouped[ri];
        const pts = convertRingToLatLng(poly.outer, z, x, y, layer.extent, 48);
        if (pts.length < 3) continue;
        let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
        let sumLat = 0, sumLng = 0;
        for (let k = 0; k < pts.length; k++) {
          const lt = pts[k][0], lg = pts[k][1];
          if (lt < minLat) minLat = lt;
          if (lt > maxLat) maxLat = lt;
          if (lg < minLng) minLng = lg;
          if (lg > maxLng) maxLng = lg;
          sumLat += lt;
          sumLng += lg;
        }
        const holesLatLng = [];
        for (let hi = 0; hi < poly.holes.length; hi++) {
          const hPts = convertRingToLatLng(poly.holes[hi], z, x, y, layer.extent, 28);
          if (hPts.length >= 3) holesLatLng.push(hPts);
        }
        landuses.push({
          id: `lu_${z}_${x}_${y}_${layer.name}_${i}_${ri}`,
          kind,
          subKind,
          name: String(props["name:zh"] || props.name || "").trim().slice(0, 20),
          centerLat: sumLat / pts.length,
          centerLng: sumLng / pts.length,
          minLat, maxLat, minLng, maxLng,
          polygon: pts,
          holes: holesLatLng,
        });
      }
    }
  };
  pushLanduseLayer(layers.landcover, "grass");
  pushLanduseLayer(layers.landuse, "grass");
  pushLanduseLayer(layers.park, "grass");
  pushLanduseLayer(layers.water, "water");
  pushLanduseLayer(layers.aeroway, "aeroway");

  // 4) poi 圖層：全域依標籤類別過濾所有商業店家、租車、停車場等雜訊，僅保留車站/機場交通節點供導航資料使用
  const pushTransitPoiOnly = (layer) => {
    if (!layer) return;
    for (let i = 0; i < layer.rawFeatures.length; i++) {
      const [s, e] = layer.rawFeatures[i];
      pbf.pos = s;
      const feat = readMvtFeature(pbf, e, layer.keys, layer.values);
      if (feat.type !== 1 || !feat.rings.length || !feat.rings[0].length) continue;
      const props = feat.props || {};
      const cls = String(props.class || props.subclass || "").toLowerCase();
      if (COMMERCIAL_POI_RE.test(cls)) continue;
      const isMajorTransit = cls === "railway" || cls === "station" || cls === "subway" || cls === "aerodrome" || cls === "airport";
      if (!isMajorTransit) continue;
      const name = String(props["name:zh"] || props.name || "").trim();
      const nameEn = String(props["name:en"] || props.name_en || "").trim();
      if (!name && !nameEn) continue;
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
  pushTransitPoiOnly(layers.poi);

  return { z, x, y, buildings, elevatedParts, roads, footways, waterways, landuses, barriers, pois };
}

// ==========================================================
// 2. 帶洞多邊形橋接耳切三角化（Polygon with Holes Ear Clipping）與 150m 區塊幾何合併
// ==========================================================
function polyAreaXZ(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a * 0.5;
}

function cleanRingXZ(rawPts, minStep = 0.15) {
  const pts = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > minStep) {
      pts.push([p[0], p[1]]);
    }
  }
  if (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= minStep) {
    pts.pop();
  }
  return pts;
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

// 將內洞透過水平 +X 射線橋接縫合進外環，轉為單一簡單多邊形供耳切使用
function mergeHolesIntoOuterXZ(outerCW, holesCCW) {
  if (!holesCCW || holesCCW.length === 0) return outerCW;
  let poly = outerCW.slice();

  // 依每個洞的最右側頂點 (max X) 由大到小排序，確保先縫合靠右的洞不互相阻擋
  const sortedHoles = holesCCW.map((h) => {
    let maxIdx = 0;
    for (let i = 1; i < h.length; i++) {
      if (h[i][0] > h[maxIdx][0]) maxIdx = i;
    }
    return { ring: h, maxIdx, maxX: h[maxIdx][0] };
  }).sort((a, b) => b.maxX - a.maxX);

  for (let hi = 0; hi < sortedHoles.length; hi++) {
    const hole = sortedHoles[hi].ring;
    const mIdx = sortedHoles[hi].maxIdx;
    const mx = hole[mIdx][0];
    const mz = hole[mIdx][1];

    // 向 +X 方向射線找外環最近交點
    let bestEdgeIdx = -1;
    let bestIx = Infinity;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const az = a[1], bz = b[1];
      if ((az > mz) === (bz > mz)) continue;
      const denom = (bz - az);
      if (Math.abs(denom) < 1e-9) continue;
      const t = (mz - az) / denom;
      if (t < -1e-6 || t > 1.000001) continue;
      const ix = a[0] + (b[0] - a[0]) * t;
      if (ix >= mx - 1e-5 && ix < bestIx) {
        bestIx = ix;
        bestEdgeIdx = i;
      }
    }

    let pIdx = -1;
    if (bestEdgeIdx >= 0) {
      const a = poly[bestEdgeIdx];
      const b = poly[(bestEdgeIdx + 1) % n];
      pIdx = a[0] >= b[0] ? bestEdgeIdx : (bestEdgeIdx + 1) % n;
      const px = poly[pIdx][0], pz = poly[pIdx][1];

      // 檢查三角形 (M, I, P) 內是否有更佳的可見外環頂點
      let bestDistSq = Infinity;
      for (let i = 0; i < n; i++) {
        if (i === pIdx) continue;
        const v = poly[i];
        if (v[0] < mx - 1e-5) continue;
        if (pointInTri2D(v[0], v[1], mx, mz, bestIx, mz, px, pz)) {
          const dSq = (v[0] - mx) * (v[0] - mx) + (v[1] - mz) * (v[1] - mz);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            pIdx = i;
          }
        }
      }
    } else {
      // 備援：找外環離 M 最近的頂點
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(poly[i][0] - mx, poly[i][1] - mz);
        if (d < bestD) { bestD = d; pIdx = i; }
      }
    }

    if (pIdx < 0) continue;

    // 拼接：poly[0..pIdx] -> hole[mIdx..end..0..mIdx] -> poly[pIdx..end]
    const nextPoly = [];
    for (let i = 0; i <= pIdx; i++) nextPoly.push(poly[i]);
    for (let k = 0; k <= hole.length; k++) {
      nextPoly.push(hole[(mIdx + k) % hole.length]);
    }
    for (let i = pIdx; i < poly.length; i++) nextPoly.push(poly[i]);
    poly = nextPoly;
  }

  return poly;
}

function triangulateSimpleXZ(pts) {
  if (!pts || pts.length < 3) return [];
  if (pts.length === 3) return [0, 1, 2];

  const idx = [];
  for (let i = 0; i < pts.length; i++) idx.push(i);
  const tris = [];
  let guard = pts.length * pts.length + 24;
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
        // 允許橋接重複點本身不阻擋耳切
        if ((Math.abs(p[0] - a[0]) < 1e-5 && Math.abs(p[1] - a[1]) < 1e-5)
          || (Math.abs(p[0] - b[0]) < 1e-5 && Math.abs(p[1] - b[1]) < 1e-5)
          || (Math.abs(p[0] - c[0]) < 1e-5 && Math.abs(p[1] - c[1]) < 1e-5)) {
          continue;
        }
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
      for (let i = 1; i + 1 < idx.length; i++) tris.push(idx[0], idx[i], idx[i + 1]);
      break;
    }
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

function triangulatePolygonWithHolesXZ(rawOuter, rawHoles = []) {
  const outer = cleanRingXZ(rawOuter);
  if (outer.length < 3) return null;
  // 在 XZ 平面（+X 向右、+Z 向南）：signed area > 0 為從 +Y 俯視順時針
  if (polyAreaXZ(outer) < 0) outer.reverse();

  const holes = [];
  if (Array.isArray(rawHoles)) {
    for (let i = 0; i < rawHoles.length; i++) {
      const h = cleanRingXZ(rawHoles[i]);
      if (h.length < 3) continue;
      const area = polyAreaXZ(h);
      if (Math.abs(area) < 0.6) continue;
      // 內洞強制相反方向 (signed area < 0)
      if (area > 0) h.reverse();
      holes.push(h);
    }
  }

  const mergedPts = mergeHolesIntoOuterXZ(outer, holes);
  const tris = triangulateSimpleXZ(mergedPts);
  return { outer, holes, pts: mergedPts, tris };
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

// 強制外法線朝開放空氣側（外環 polyAreaXZ > 0 時傳 p1->p0 法線朝外；內洞 polyAreaXZ < 0 時傳 p1->p0 法線朝洞內）
function addOutwardWallQuad(acc, p0, p1, y0, y1, uRepeat, vRepeat) {
  acc.addQuad(
    p1[0], y0, p1[1],
    p0[0], y0, p0[1],
    p0[0], y1, p0[1],
    p1[0], y1, p1[1],
    0, 0, uRepeat, vRepeat
  );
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
  if (b.isElevatedPart || b.isOpenCanopy) return "canopy";
  if (rw === "station" || bt === "train_station" || bt === "transportation" || /車站|高鐵|轉運站|捷運站|Station/i.test(nm)) return "station";
  if (am === "place_of_worship" || bt === "temple" || bt === "shrine" || bt === "church" || /宮|廟|寺|神社|教堂|紀念館|博物館/i.test(nm)) return "temple";
  if (mat === "glass" || levels >= 11 || bt === "office" || bt === "hotel" || (bt === "commercial" && levels >= 7)) return "glass";
  return "default";
}

// ── 建物退縮避讓道路演算法：推回侵入車道寬度內的建物頂點，杜絕房屋凸出壓馬路 ──
function buildRoadSegmentsXZ(roads, toXZ) {
  const segs = [];
  if (!Array.isArray(roads)) return segs;
  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (!r || r.isRail || r.isBridge || !Array.isArray(r.points) || r.points.length < 2) continue;
    const halfW = Math.max(2.2, Number(r.widthM || 6.6) * 0.5) + 0.65;
    for (let j = 0; j < r.points.length - 1; j++) {
      const a = toXZ(r.points[j][0], r.points[j][1]);
      const b = toXZ(r.points[j + 1][0], r.points[j + 1][1]);
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.25) continue;
      segs.push({
        ax: a[0], az: a[1], bx: b[0], bz: b[1],
        dx, dz, lenSq, halfW,
        minX: Math.min(a[0], b[0]) - halfW - 1,
        maxX: Math.max(a[0], b[0]) + halfW + 1,
        minZ: Math.min(a[1], b[1]) - halfW - 1,
        maxZ: Math.max(a[1], b[1]) + halfW + 1,
      });
    }
  }
  return segs;
}

function insetPolygonAwayFromRoads(ptsXZ, cx, cz, roadSegs) {
  if (!roadSegs || roadSegs.length === 0 || !ptsXZ || ptsXZ.length < 3) return { pts: ptsXZ, dropped: false };
  // 先檢查中心點是否整個落在車道中央且建築極小
  let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
  for (let i = 0; i < ptsXZ.length; i++) {
    const x = ptsXZ[i][0], z = ptsXZ[i][1];
    if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
    if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z;
  }

  // 篩出附近可能重疊的路段
  const near = [];
  for (let s = 0; s < roadSegs.length; s++) {
    const seg = roadSegs[s];
    if (seg.maxX < bMinX || seg.minX > bMaxX || seg.maxZ < bMinZ || seg.minZ > bMaxZ) continue;
    near.push(seg);
  }
  if (near.length === 0) return { pts: ptsXZ, dropped: false };

  const out = ptsXZ.map((p) => [p[0], p[1]]);
  for (let i = 0; i < out.length; i++) {
    let px = out[i][0];
    let pz = out[i][1];
    for (let s = 0; s < near.length; s++) {
      const seg = near[s];
      if (px < seg.minX || px > seg.maxX || pz < seg.minZ || pz > seg.maxZ) continue;
      const t = Math.max(0, Math.min(1, ((px - seg.ax) * seg.dx + (pz - seg.az) * seg.dz) / seg.lenSq));
      const qx = seg.ax + seg.dx * t;
      const qz = seg.az + seg.dz * t;
      const vx = px - qx;
      const vz = pz - qz;
      const dist = Math.hypot(vx, vz);
      if (dist < seg.halfW) {
        // 優先沿道路法線朝建築質心側垂直推離，保持方正輪廓並徹底清離車道邊界
        const segLen = Math.sqrt(seg.lenSq) || 1;
        let perpX = -seg.dz / segLen;
        let perpZ = seg.dx / segLen;
        const cDot = (cx - qx) * perpX + (cz - qz) * perpZ;
        if (cDot < 0) {
          perpX = -perpX;
          perpZ = -perpZ;
        }
        const needPush = Math.min(6.0, (seg.halfW - dist) + 0.18);
        const signedFromCenter = (cx - px) * perpX + (cz - pz) * perpZ;
        const safePush = signedFromCenter > 0.2
          ? Math.min(needPush, signedFromCenter * 0.88)
          : Math.min(needPush, 1.5);
        px += perpX * safePush;
        pz += perpZ * safePush;
      }
    }
    out[i][0] = px;
    out[i][1] = pz;
  }

  // 若退縮後剩餘面積太小（< 4 平方公尺）代表該建築圖資嚴重錯位在馬路正中央，予以濾除
  if (Math.abs(polyAreaXZ(out)) < 4.0) {
    return { pts: out, dropped: true };
  }
  return { pts: out, dropped: false };
}

function hasGroundSupportForElevated(b, groundBoxes) {
  const padLat = 6 / METERS_PER_DEG_LAT;
  const padLng = padLat / Math.max(0.25, Math.cos((b.centerLat || 24) * DEG2RAD));
  for (let i = 0; i < groundBoxes.length; i++) {
    const g = groundBoxes[i];
    if (b.maxLat + padLat < g.minLat || b.minLat - padLat > g.maxLat) continue;
    if (b.maxLng + padLng < g.minLng || b.minLng - padLng > g.maxLng) continue;
    return true;
  }
  return false;
}

function handleBuildMergedChunks(msg) {
  const {
    refLat, refLng, originVersion, chunkSizeM = 150,
    buildings = [], elevatedParts = [], roads = [], regionPack = "tw_east_asia",
    hideZones = [], maxDistM = 380,
  } = msg;

  const cosLat = Math.max(0.25, Math.cos(refLat * DEG2RAD));
  const toXZ = (lt, lg) => [
    (lg - refLng) * METERS_PER_DEG_LAT * cosLat,
    -(lt - refLat) * METERS_PER_DEG_LAT,
  ];
  const fromXZ = (x, z) => [
    refLat - z / METERS_PER_DEG_LAT,
    refLng + x / (METERS_PER_DEG_LAT * cosLat),
  ];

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

  const roadSegs = buildRoadSegmentsXZ(roads, toXZ);

  // 先建立有效落地建物邊界表，供過濾「無下方建物支撐的懸空 min_height 幽靈方塊」
  const groundBoxes = [];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b || b.isElevatedPart || b.isOpenCanopy || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    groundBoxes.push({
      minLat: b.minLat, maxLat: b.maxLat, minLng: b.minLng, maxLng: b.maxLng,
    });
  }

  const validElevated = [];
  for (let i = 0; i < elevatedParts.length; i++) {
    const ep = elevatedParts[i];
    if (!ep || !Array.isArray(ep.polygon) || ep.polygon.length < 3) continue;
    if (ep.isOpenCanopy || ep.buildingType === "roof" || ep.railway === "platform") {
      validElevated.push(ep);
    } else if (hasGroundSupportForElevated(ep, groundBoxes)) {
      validElevated.push(ep);
    }
    // 其餘毫無地面支撐的孤立 min_height > 0 區塊一律過濾，徹底消除空中懸浮藍塊
  }

  const allItems = [...buildings, ...validElevated];
  const collidersOut = [];
  const roofPropsOut = [];
  const canopyPillarsOut = [];

  for (let i = 0; i < allItems.length; i++) {
    const b = allItems[i];
    if (!b || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    const [cx, cz] = toXZ(b.centerLat, b.centerLng);
    const distOrigin = Math.hypot(cx, cz);
    if (distOrigin > maxDistM) continue;
    if (isInsideHideZone(b.centerLat, b.centerLng)) continue;

    let rawOuterXZ = [];
    for (let k = 0; k < b.polygon.length; k++) {
      rawOuterXZ.push(toXZ(b.polygon[k][0], b.polygon[k][1]));
    }

    // 地面實心建物才執行道路退縮修正（開放雨棚與高空結構不退縮）
    if (!b.isElevatedPart && !b.isOpenCanopy && (!b.holes || b.holes.length === 0)) {
      const insetRes = insetPolygonAwayFromRoads(rawOuterXZ, cx, cz, roadSegs);
      if (insetRes.dropped) continue;
      rawOuterXZ = insetRes.pts;
    }

    const rawHolesXZ = [];
    if (Array.isArray(b.holes) && b.holes.length > 0) {
      for (let hi = 0; hi < b.holes.length; hi++) {
        const hr = b.holes[hi];
        if (!Array.isArray(hr) || hr.length < 3) continue;
        const hXZ = [];
        for (let k = 0; k < hr.length; k++) hXZ.push(toXZ(hr[k][0], hr[k][1]));
        rawHolesXZ.push(hXZ);
      }
    }

    const triRes = triangulatePolygonWithHolesXZ(rawOuterXZ, rawHolesXZ);
    if (!triRes || triRes.outer.length < 3 || triRes.tris.length < 3) continue;
    const { outer, holes, pts, tris } = triRes;

    const seed = hashSeed(b.centerLat, b.centerLng);
    const isCanopy = Boolean(b.isOpenCanopy);
    const baseY = isCanopy ? Math.max(2.7, Number(b.minHeightM || 2.9)) : Math.max(0, Number(b.minHeightM || 0));
    const estLevels = b.levels || (3 + Math.floor(seed * 5));
    const topY = isCanopy
      ? Math.max(baseY + 0.35, Math.min(baseY + 1.2, Number(b.heightM || (baseY + 0.55))))
      : (b.heightM && b.heightM > baseY + 1.2
        ? Math.min(260, b.heightM)
        : Math.max(baseY + 2.8, Math.min(68, estLevels * 3.2)));
    const hM = Math.max(0.35, topY - baseY);

    // 碰撞箱輸出：開放雨棚／涼亭／棚架與懸空結構絕不加入實心碰撞箱；帶內洞建築同步輸出 holes 供 2D 碰撞挖空
    if (!b.isElevatedPart && !isCanopy) {
      const colOuterRing = outer.map((p) => fromXZ(p[0], p[1]));
      const colHoles = holes.map((hr) => hr.map((p) => fromXZ(p[0], p[1])));
      let cMinLat = 90, cMaxLat = -90, cMinLng = 180, cMaxLng = -180;
      for (let k = 0; k < colOuterRing.length; k++) {
        const lt = colOuterRing[k][0], lg = colOuterRing[k][1];
        if (lt < cMinLat) cMinLat = lt; if (lt > cMaxLat) cMaxLat = lt;
        if (lg < cMinLng) cMinLng = lg; if (lg > cMaxLng) cMaxLng = lg;
      }
      collidersOut.push({
        minLat: cMinLat, maxLat: cMaxLat,
        minLng: cMinLng, maxLng: cMaxLng,
        cLat: b.centerLat, cLng: b.centerLng,
        ring: colOuterRing,
        holes: colHoles,
        topM: topY,
      });
    }

    const chunkX = Math.floor(cx / chunkSizeM);
    const chunkZ = Math.floor(cz / chunkSizeM);
    const chunkKey = `${chunkX}_${chunkZ}`;

    const arch = classifyArchWorker(b, estLevels);
    const variantIdx = Math.floor(seed * 4) % 4;
    const hasDistinct1F = !b.isElevatedPart && !isCanopy && hM >= 5.2 && arch !== "glass" && arch !== "canopy";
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

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < outer.length; k++) {
      const p = outer[k];
      if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1];
    }

    // 1) 外牆與內洞立面（所有立面法線嚴格指向開放空氣側，杜絕單面透明）
    const extrudeRingWalls = (ringPts) => {
      const nR = ringPts.length;
      for (let k = 0; k < nR; k++) {
        const p0 = ringPts[k];
        const p1 = ringPts[(k + 1) % nR];
        const edgeLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (edgeLen < 0.25) continue;
        const uRepeat = Math.max(0.5, edgeLen / 7.5);
        if (hasDistinct1F) {
          addOutwardWallQuad(acc1F, p0, p1, baseY, splitY, uRepeat, 1.0);
          const upFloors = Math.max(1, (topY - splitY) / 3.2);
          addOutwardWallQuad(accUp, p0, p1, splitY, topY, uRepeat, upFloors);
        } else {
          const totFloors = Math.max(0.5, hM / 3.2);
          addOutwardWallQuad(accUp, p0, p1, baseY, topY, uRepeat, totFloors);
        }
      }
    };

    if (isCanopy) {
      // 開放式遮雨棚／涼亭／市集攤棚：僅建薄屋頂簷邊 + 四角圓柱／方柱（零實心封牆）
      extrudeRingWalls(outer);
      if (canopyPillarsOut.length < 400) {
        const step = Math.max(1, Math.floor(outer.length / 4));
        let added = 0;
        for (let k = 0; k < outer.length && added < 6; k += step) {
          const p = outer[k];
          // 稍微向中心內縮 0.35m 放置結構立柱
          const vx = cx - p[0], vz = cz - p[1];
          const vl = Math.hypot(vx, vz) || 1;
          const inset = Math.min(0.4, vl * 0.2);
          canopyPillarsOut.push({
            x: p[0] + (vx / vl) * inset,
            z: p[1] + (vz / vl) * inset,
            h: baseY,
          });
          added++;
        }
      }
    } else {
      extrudeRingWalls(outer);
      for (let hi = 0; hi < holes.length; hi++) {
        extrudeRingWalls(holes[hi]);
      }
    }

    // 2) 屋頂結構（支援帶洞平頂、女兒牆邊框、斜屋頂、圓頂、尖頂）
    const rsRaw = String(b.roofShape || "").toLowerCase();
    const spanX = Math.max(2, maxX - minX);
    const spanZ = Math.max(2, maxZ - minZ);
    const minSpan = Math.min(spanX, spanZ);
    const isPitchedRegion = regionPack === "japan" || regionPack === "europe";
    let roofMode = "flat";
    if (holes.length === 0 && !isCanopy) {
      if (rsRaw === "dome" || rsRaw === "onion" || rsRaw === "half-dome") roofMode = "dome";
      else if (rsRaw === "pyramidal" || rsRaw === "cone") roofMode = "pyramidal";
      else if (rsRaw === "gabled" || rsRaw === "hipped" || rsRaw === "pitched" || rsRaw === "half-hipped" || arch === "temple") roofMode = "pitched";
      else if (isPitchedRegion && !b.isElevatedPart && estLevels <= 5 && minSpan <= 22 && seed > 0.35) roofMode = "pitched";
    }

    const roofMatKey = arch === "temple"
      ? "roof_terracotta"
      : (roofMode === "pitched"
        ? (regionPack === "japan" ? "roof_slate" : "roof_terracotta")
        : (roofMode === "dome" ? "roof_copper" : (arch === "canopy" ? "canopy_metal" : "roof_concrete")));
    const accRoof = getAcc(chunkKey, roofMatKey);

    if (roofMode === "flat" || outer.length > 26 || minSpan > 48 || holes.length > 0) {
      for (let t = 0; t + 2 < tris.length; t += 3) {
        const pa = pts[tris[t]], pb = pts[tris[t + 1]], pc = pts[tris[t + 2]];
        // 朝上法線 +Y：交換 pb / pc 使右手座標系頂面朝上
        accRoof.addTri(
          pa[0], topY, pa[1],
          pc[0], topY, pc[1],
          pb[0], topY, pb[1],
          pa[0] / 12, pa[1] / 12,
          pc[0] / 12, pc[1] / 12,
          pb[0] / 12, pb[1] / 12,
          0, 1, 0
        );
        // 開放雨棚與懸空結構補上底面 (-Y)，從下方抬頭看不會變透明
        if (isCanopy || b.isElevatedPart) {
          accRoof.addTri(
            pa[0], baseY, pa[1],
            pb[0], baseY, pb[1],
            pc[0], baseY, pc[1],
            pa[0] / 12, pa[1] / 12,
            pb[0] / 12, pb[1] / 12,
            pc[0] / 12, pc[1] / 12,
            0, -1, 0
          );
        }
      }

      // §1.3 平頂女兒牆立體護緣（內外側皆有面，杜絕單面穿透）
      if (!b.isElevatedPart && !isCanopy && hM >= 4.5 && outer.length <= 20) {
        const accEdge = getAcc(chunkKey, "roof_trim");
        const rimH = 0.55;
        for (let k = 0; k < outer.length; k++) {
          const p0 = outer[k];
          const p1 = outer[(k + 1) % outer.length];
          addOutwardWallQuad(accEdge, p0, p1, topY, topY + rimH, 1, 1);
          // 女兒牆內側同步封閉，讓俯視／高處視角看屋頂更立體
          addOutwardWallQuad(accEdge, p1, p0, topY, topY + rimH, 1, 1);
        }
      }

      // §1.3 平頂屋頂極簡機電方塊、水塔與樓梯間實例點輸出（每棟平頂 1~3 個，無實時陰影零卡頓）
      if (!b.isElevatedPart && !isCanopy && holes.length === 0 && hM >= 5.2 && minSpan >= 6.5 && roofPropsOut.length < 640) {
        const propCount = minSpan >= 14 ? 3 : (minSpan >= 9 ? 2 : 1);
        const angle = Math.atan2(outer[1][1] - outer[0][1], outer[1][0] - outer[0][0]);
        for (let pi = 0; pi < propCount && roofPropsOut.length < 640; pi++) {
          const s2 = hashSeed(b.centerLat + pi * 0.0013, b.centerLng - pi * 0.0017);
          const offR = minSpan * (0.14 + s2 * 0.16);
          const ang = angle + pi * 2.094 + s2 * 0.8;
          const px = cx + Math.cos(ang) * offR;
          const pz = cz + Math.sin(ang) * offR;
          if (!pointInRing2D(px, pz, outer)) continue;
          const kind = pi === 0 ? 0 : (s2 > 0.52 ? 1 : 2); // 0=樓梯間/機房, 1=不鏽鋼圓水塔, 2=冷氣散熱箱
          roofPropsOut.push({
            x: px,
            y: topY,
            z: pz,
            rotY: angle,
            kind,
            scale: 0.85 + s2 * 0.4,
          });
        }
      }
    } else if (roofMode === "dome") {
      const midY = topY + Math.min(4.2, minSpan * 0.24);
      const peakY = topY + Math.min(6.8, minSpan * 0.38);
      for (let k = 0; k < outer.length; k++) {
        const p0 = outer[k], p1 = outer[(k + 1) % outer.length];
        const m0x = p0[0] + (cx - p0[0]) * 0.45, m0z = p0[1] + (cz - p0[1]) * 0.45;
        const m1x = p1[0] + (cx - p1[0]) * 0.45, m1z = p1[1] + (cz - p1[1]) * 0.45;
        // 傳 p1 -> p0 確保屋頂法線朝外上方
        accRoof.addQuad(p1[0], topY, p1[1], p0[0], topY, p0[1], m0x, midY, m0z, m1x, midY, m1z, 0, 0, 1, 1);
        const e1x = m0x - m1x, e1y = 0, e1z = m0z - m1z;
        const e2x = cx - m1x, e2y = peakY - midY, e2z = cz - m1z;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1;
        accRoof.addTri(m1x, midY, m1z, m0x, midY, m0z, cx, peakY, cz, 0, 0, 1, 0, 0.5, 1, nx / nl, ny / nl, nz / nl);
      }
    } else {
      const peakY = topY + Math.max(1.5, Math.min(5.2, minSpan * (roofMode === "pyramidal" ? 0.34 : 0.24)));
      for (let k = 0; k < outer.length; k++) {
        const p0 = outer[k], p1 = outer[(k + 1) % outer.length];
        const e1x = p0[0] - p1[0], e1y = 0, e1z = p0[1] - p1[1];
        const e2x = cx - p1[0], e2y = peakY - topY, e2z = cz - p1[1];
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nl = Math.hypot(nx, ny, nz) || 1;
        accRoof.addTri(
          p1[0], topY, p1[1],
          p0[0], topY, p0[1],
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
      roofProps: roofPropsOut,
      canopyPillars: canopyPillarsOut,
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
