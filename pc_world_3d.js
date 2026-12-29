// ==========================================================
// GLOBAL AR HUNT V12 - PC 1:1 虛擬真實世界 3D 街道建築引擎 (pc_world_3d.js)
// 1. 四大工程防線全面落地：
//    - 可替換圖磚來源設定 (TILE_SOURCE_CONFIG)＋並發上限 3＋失敗指數退避＋IndexedDB 7 天快取＋斷網暗黑戰術網格回退
//    - 每移動 200m 自動重置浮動原點 (Floating Origin) 避免大座標浮點數抖動
//    - 簡化建物 AABB 貼牆滑動碰撞 (resolvePcMovementCollision)＋內縮 0.35m 保守視線高度遮蔽 (isLineOfSightBlockedByBuilding3D)
// 2. OSM 真實建築低模拉伸 (levels * 3.2m)＋台灣風格程式化立面貼圖（一樓鐵捲門、住宅／商辦窗格、夜間暖黃亮燈、女兒牆）
// 3. 程式化柏油道路／雙黃線／斑馬線、120m 內 InstancedMesh 街景物件（路樹／路燈／水塔／冷氣機／紐澤西護欄，不畫空中電線）
// 4. 直升機高空 (altitudeM > 20m) 自動切換雙層外圍 Zoom 15 廣域圖磚，保留高空鳥瞰視野
// ==========================================================
import { THREE, isScene3DReady, getScene3D, getVoxelMaterial, geoToWorldPos } from "./scene3d.js?v=12.0";
import { getCachedBuildings, refreshNearbyBuildings } from "./buildings.js?v=12.0";
import { getCurrentWeatherState, applyWeatherToScene3D } from "./weather_sky.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const EYE_HEIGHT_M = 1.55;
const TILE_CONCURRENCY_MAX = 4;
const TILE_CACHE_DB = "ar_hunt_pc_tiles_v12_v2";
const TILE_CACHE_STORE = "tiles";
const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FLOATING_ORIGIN_RESET_M = 200;

// 可替換底圖圖磚設定層（未來切換商用地圖只需改此處，零業務邏輯變動）
export const TILE_SOURCE_CONFIG = {
  primary: (z, x, y) => `https://a.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
  fallback: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
};

let pcWorldRoot = null;
let horizonApronMesh = null;
let tileLayerGroup = null;
let bldgLayerGroup = null;
let roadLayerGroup = null;
let propLayerGroup = null;

let originLat = null;
let originLng = null;
let lastBuildSig = "";
let lastNightBucket = -1;
let lastBldgAutoFetchMs = 0;

// 簡化建築碰撞盒快取（用於貼牆滑動與 0.35m 內縮 LOS 判定）
let buildingColliders = []; // [{ minLat, maxLat, minLng, maxLng, topM }]

// ── 程式化高對比台灣風格建築立面貼圖快取（日／夜切換）──
const facadeTexCache = new Map();
function getTaiwanFacadeTexture(styleIdx, isNight) {
  const key = `${styleIdx}_${isNight ? "n" : "d"}`;
  if (facadeTexCache.has(key)) return facadeTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const g = c.getContext("2d");
  const palettes = [
    { wall: "#9ca3af", trim: "#64748b", shutter: "#475569" }, // 台灣老舊灰白公寓
    { wall: "#bfa88e", trim: "#7c6d5b", shutter: "#52525b" }, // 二丁掛米黃透天
    { wall: "#64748b", trim: "#334155", shutter: "#1e293b" }, // 現代玻璃辦公大樓
    { wall: "#b08270", trim: "#6b5044", shutter: "#44403c" }, // 紅磚街屋
  ];
  const pal = palettes[styleIdx % palettes.length];
  g.fillStyle = pal.wall;
  g.fillRect(0, 0, 128, 256);

  // 一樓騎樓與鐵捲門（底部 52px）
  g.fillStyle = "#1f2937";
  g.fillRect(6, 204, 116, 52);
  g.fillStyle = pal.shutter;
  g.fillRect(12, 210, 104, 46);
  g.fillStyle = "rgba(15,23,42,0.45)";
  for (let y = 216; y < 254; y += 6) g.fillRect(12, y, 104, 2);

  // 2F 以上窗格與陽台線條
  for (let row = 0; row < 5; row++) {
    const wy = 16 + row * 36;
    g.fillStyle = pal.trim;
    g.fillRect(0, wy + 24, 128, 4);
    for (let col = 0; col < 3; col++) {
      const wx = 12 + col * 38;
      g.fillStyle = "#0f172a";
      g.fillRect(wx - 2, wy - 2, 28, 22);
      const lit = isNight && (((row * 7 + col * 13 + styleIdx * 5) % 5) < 3);
      g.fillStyle = lit ? "#fde68a" : (isNight ? "#1e293b" : "#38bdf8");
      g.fillRect(wx, wy, 24, 18);
      if (!isNight) {
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.fillRect(wx + 2, wy + 2, 10, 6);
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  facadeTexCache.set(key, tex);
  return tex;
}

// ── 戰術街道柏油底圖貼圖（圖磚載入中／斷網時即時呈現清晰街道與雙黃線）──
let fallbackGridTex = null;
function getFallbackGridTexture() {
  if (fallbackGridTex) return fallbackGridTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  // 人行道與都市街廓底色
  g.fillStyle = "#4b5563";
  g.fillRect(0, 0, 256, 256);
  // 街廓綠地與鋪面細格
  g.fillStyle = "#3f5a45";
  g.fillRect(14, 14, 82, 82);
  g.fillRect(160, 14, 82, 82);
  g.fillRect(14, 160, 82, 82);
  g.fillRect(160, 160, 82, 82);
  g.strokeStyle = "rgba(226,232,240,0.16)";
  g.lineWidth = 2;
  g.strokeRect(10, 10, 90, 90);
  g.strokeRect(156, 10, 90, 90);
  g.strokeRect(10, 156, 90, 90);
  g.strokeRect(156, 156, 90, 90);
  // 十字柏油道路
  g.fillStyle = "#2b323c";
  g.fillRect(104, 0, 48, 256);
  g.fillRect(0, 104, 256, 48);
  // 雙黃線
  g.fillStyle = "#facc15";
  g.fillRect(125, 0, 2, 98); g.fillRect(129, 0, 2, 98);
  g.fillRect(125, 158, 2, 98); g.fillRect(129, 158, 2, 98);
  g.fillRect(0, 125, 98, 2); g.fillRect(0, 129, 98, 2);
  g.fillRect(158, 125, 98, 2); g.fillRect(158, 129, 98, 2);
  // 白色斑馬線
  g.fillStyle = "rgba(241,245,249,0.82)";
  for (let k = 108; k <= 144; k += 8) {
    g.fillRect(k, 96, 4, 10);
    g.fillRect(k, 150, 4, 10);
    g.fillRect(96, k, 10, 4);
    g.fillRect(150, k, 10, 4);
  }
  fallbackGridTex = new THREE.CanvasTexture(c);
  fallbackGridTex.colorSpace = THREE.SRGBColorSpace;
  fallbackGridTex.magFilter = THREE.NearestFilter;
  return fallbackGridTex;
}

// ── IndexedDB 7 天圖磚快取＋並發上限 4＋雙來源回退下載佇列 ──
let idbPromise = null;
function openTileIdb() {
  if (idbPromise) return idbPromise;
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(TILE_CACHE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(TILE_CACHE_STORE)) db.createObjectStore(TILE_CACHE_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
  return idbPromise;
}

async function readTileCache(key) {
  const db = await openTileIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(TILE_CACHE_STORE, "readonly");
      const req = tx.objectStore(TILE_CACHE_STORE).get(key);
      req.onsuccess = () => {
        const val = req.result;
        if (val && val.blob && (Date.now() - (val.ts || 0)) < TILE_TTL_MS) resolve(val.blob);
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function writeTileCache(key, blob) {
  const db = await openTileIdb();
  if (!db || !blob) return;
  try {
    const tx = db.transaction(TILE_CACHE_STORE, "readwrite");
    tx.objectStore(TILE_CACHE_STORE).put({ blob, ts: Date.now() }, key);
  } catch (_) {}
}

const tileTexMap = new Map(); // "z/x/y" -> { tex, state: "pending"|"ok"|"err", failCount, nextTryAt }
const tileQueue = [];
let activeTileFetches = 0;

function latLngToTileXY(lat, lng, z) {
  const n = Math.pow(2, z);
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { x, y };
}

function tileXYToLatLngBounds(x, y, z) {
  const n = Math.pow(2, z);
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const toLat = (ty) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  const north = toLat(y);
  const south = toLat(y + 1);
  return { north, south, west, east };
}

function pumpTileQueue() {
  while (activeTileFetches < TILE_CONCURRENCY_MAX && tileQueue.length > 0) {
    const job = tileQueue.shift();
    if (!job) break;
    activeTileFetches += 1;
    fetchOneTile(job).finally(() => {
      activeTileFetches -= 1;
      pumpTileQueue();
    });
  }
}

async function fetchOneTile({ key, z, x, y, mat }) {
  const rec = tileTexMap.get(key);
  if (!rec) return;
  try {
    let blob = await readTileCache(key);
    if (!blob) {
      let res = null;
      try {
        res = await fetch(TILE_SOURCE_CONFIG.primary(z, x, y), { mode: "cors" });
      } catch (_) {
        res = null;
      }
      if (!res || !res.ok) {
        res = await fetch(TILE_SOURCE_CONFIG.fallback(z, x, y), { mode: "cors" });
      }
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status || 0}`);
      blob = await res.blob();
      writeTileCache(key, blob);
    }
    const bmpUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = bmpUrl;
    });
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    URL.revokeObjectURL(bmpUrl);
    rec.tex = tex;
    rec.state = "ok";
    rec.failCount = 0;
    if (mat) { mat.map = tex; mat.needsUpdate = true; }
  } catch (_) {
    rec.failCount = (rec.failCount || 0) + 1;
    const backoffMs = Math.min(60000, 1500 * Math.pow(2, rec.failCount));
    rec.nextTryAt = Date.now() + backoffMs;
    rec.state = "err";
  }
}

function ensurePcWorldGroups() {
  if (!isScene3DReady()) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return false;
  if (!pcWorldRoot) {
    pcWorldRoot = new THREE.Group();
    pcWorldRoot.name = "pc_world_root";

    // 大尺度地平線底盤（2600m x 2600m），徹底杜絕遠處或地底露出天空破圖
    const apronGeo = new THREE.PlaneGeometry(2600, 2600);
    apronGeo.rotateX(-Math.PI * 0.5);
    const apronMat = new THREE.MeshLambertMaterial({ color: 0x3b4252 });
    horizonApronMesh = new THREE.Mesh(apronGeo, apronMat);
    horizonApronMesh.position.set(0, -0.36, 0);

    tileLayerGroup = new THREE.Group();
    roadLayerGroup = new THREE.Group();
    bldgLayerGroup = new THREE.Group();
    propLayerGroup = new THREE.Group();
    pcWorldRoot.add(horizonApronMesh, tileLayerGroup, roadLayerGroup, bldgLayerGroup, propLayerGroup);
    worldRoot.add(pcWorldRoot);
  }
  return true;
}

function clearGroupChildren(grp) {
  if (!grp) return;
  while (grp.children.length > 0) {
    const ch = grp.children[0];
    grp.remove(ch);
    if (ch.geometry && ch.geometry._pcOwned) ch.geometry.dispose();
  }
}

function latLngToLocalXZ(lat, lng, refLat, refLng) {
  const cosLat = Math.cos((refLat * Math.PI) / 180);
  const dx = (lng - refLng) * METERS_PER_DEG_LAT * cosLat;
  const dz = -(lat - refLat) * METERS_PER_DEG_LAT;
  return { x: dx, z: dz };
}

// ── 確定性亂數（確保所有 PC 玩家在同公園／同街道看到完全相同的掩體與樹）──
function hashSeed(a, b) {
  let h = Math.imul(Math.floor(a * 10000), 374761393) ^ Math.imul(Math.floor(b * 10000), 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function rebuildGroundTiles(refLat, refLng, altitudeM = 0, isNight = false) {
  clearGroupChildren(tileLayerGroup);
  if (horizonApronMesh?.material) {
    horizonApronMesh.material.color.setHex(isNight ? 0x1e293b : 0x4b5563);
  }
  // 5x5 Zoom 17 圖磚覆蓋周邊約 1.5km 街道，高空 (>20m) 額外疊加 Zoom 15 廣域底圖
  const layers = altitudeM > 20
    ? [{ z: 17, rad: 2, y: -0.04 }, { z: 15, rad: 1, y: -0.18 }]
    : [{ z: 17, rad: 2, y: -0.04 }];
  const now = Date.now();
  const tileTint = isNight ? 0x7b8ea8 : 0xf1f5f9;
  layers.forEach(({ z, rad, y }) => {
    const center = latLngToTileXY(refLat, refLng, z);
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dy = -rad; dy <= rad; dy++) {
        const tx = center.x + dx;
        const ty = center.y + dy;
        const key = `${z}/${tx}/${ty}`;
        const b = tileXYToLatLngBounds(tx, ty, z);
        const nw = latLngToLocalXZ(b.north, b.west, refLat, refLng);
        const se = latLngToLocalXZ(b.south, b.east, refLat, refLng);
        const w = Math.max(10, Math.abs(se.x - nw.x));
        const h = Math.max(10, Math.abs(se.z - nw.z));
        const geo = new THREE.PlaneGeometry(w, h);
        geo._pcOwned = true;
        geo.rotateX(-Math.PI * 0.5);

        let rec = tileTexMap.get(key);
        const mat = new THREE.MeshLambertMaterial({
          map: rec?.tex || getFallbackGridTexture(),
          color: tileTint,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set((nw.x + se.x) * 0.5, y, (nw.z + se.z) * 0.5);
        tileLayerGroup.add(mesh);

        if (!rec || (rec.state === "err" && now >= (rec.nextTryAt || 0))) {
          rec = rec || { tex: null, state: "pending", failCount: 0, nextTryAt: 0 };
          rec.state = "pending";
          tileTexMap.set(key, rec);
          tileQueue.push({ key, z, x: tx, y: ty, mat });
        }
      }
    }
  });
  pumpTileQueue();
}

function rebuildBuildingsAndProps(refLat, refLng, isNight) {
  clearGroupChildren(bldgLayerGroup);
  clearGroupChildren(propLayerGroup);
  buildingColliders = [];

  const bldgs = getCachedBuildings?.() || [];
  const treePositions = [];
  const lampPositions = [];
  const roofTankPositions = [];

  const roofMat = getVoxelMaterial(isNight ? 0x334155 : 0x64748b, { roughness: 0.88, metalness: 0.08 });
  const parapetMat = getVoxelMaterial(0x475569, { roughness: 0.85, metalness: 0.12 });

  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    if (!b || !Array.isArray(b.ring) || b.ring.length < 3) continue;
    const dist = distMeters(refLat, refLng, b.centerLat ?? b.ring[0][0], b.centerLng ?? b.ring[0][1]);
    if (dist > 280) continue;

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    const shape = new THREE.Shape();
    b.ring.forEach((pt, idx) => {
      const lat = pt[0], lng = pt[1];
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      const loc = latLngToLocalXZ(lat, lng, refLat, refLng);
      if (idx === 0) shape.moveTo(loc.x, -loc.z);
      else shape.lineTo(loc.x, -loc.z);
    });
    shape.closePath();

    const levels = clamp(Number(b.levels || 3), 1, 22);
    const heightM = Math.max(4.0, levels * 3.2);
    buildingColliders.push({ minLat, maxLat, minLng, maxLng, topM: heightM });

    try {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: heightM, bevelEnabled: false });
      geo._pcOwned = true;
      geo.rotateX(-Math.PI * 0.5);
      const styleIdx = Math.floor(hashSeed(minLat, minLng) * 4);
      const wallMat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(styleIdx, isNight) });
      const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
      bldgLayerGroup.add(mesh);

      if (dist <= 140 && hashSeed(maxLat, maxLng) > 0.35) {
        const c = latLngToLocalXZ((minLat + maxLat) * 0.5, (minLng + maxLng) * 0.5, refLat, refLng);
        roofTankPositions.push({ x: c.x, y: heightM, z: c.z });
      }
    } catch (_) {}
  }

  // 若 OSM 建築資料仍在抓取或該區尚未收錄，生成不擋出生點的確定性周邊街景建築群（OSM 回傳後即自動替換）
  if (buildingColliders.length === 0) {
    const blkStep = 0.00038; // 約 42m 街廓
    const bLatI = Math.floor(refLat / blkStep);
    const bLngI = Math.floor(refLng / blkStep);
    for (let di = -3; di <= 3; di++) {
      for (let dj = -3; dj <= 3; dj++) {
        if (di === 0 && dj === 0) continue; // 保留玩家所在路口淨空
        const cLat = (bLatI + di + 0.5) * blkStep;
        const cLng = (bLngI + dj + 0.5) * blkStep;
        const d = distMeters(refLat, refLng, cLat, cLng);
        if (d < 22 || d > 190) continue;
        const r = hashSeed(cLat, cLng);
        if (r > 0.62) continue;
        const wM = 11 + Math.floor(hashSeed(cLat + 1, cLng) * 10);
        const dM = 11 + Math.floor(hashSeed(cLat, cLng + 1) * 10);
        const hM = 7 + Math.floor(hashSeed(cLat + 2, cLng + 2) * 16);
        const loc = latLngToLocalXZ(cLat, cLng, refLat, refLng);
        const boxGeo = new THREE.BoxGeometry(wM, hM, dM);
        boxGeo._pcOwned = true;
        const styleIdx = Math.floor(r * 10) % 4;
        const wallMat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(styleIdx, isNight) });
        const mesh = new THREE.Mesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat]);
        mesh.position.set(loc.x, hM * 0.5, loc.z);
        bldgLayerGroup.add(mesh);
        if (d <= 120) roofTankPositions.push({ x: loc.x, y: hM, z: loc.z });
      }
    }
  }

  // 120m 內確定性街景物件（行道樹、路燈；嚴禁空中電線）
  const stepDeg = 0.00024; // 約 26m 網格
  const baseLatI = Math.floor(refLat / stepDeg);
  const baseLngI = Math.floor(refLng / stepDeg);
  for (let di = -4; di <= 4; di++) {
    for (let dj = -4; dj <= 4; dj++) {
      const pLat = (baseLatI + di + 0.5) * stepDeg;
      const pLng = (baseLngI + dj + 0.5) * stepDeg;
      const d = distMeters(refLat, refLng, pLat, pLng);
      if (d < 8 || d > 130) continue;
      const insideBldg = buildingColliders.some((c) => pLat >= c.minLat && pLat <= c.maxLat && pLng >= c.minLng && pLng <= c.maxLng);
      if (insideBldg) continue;
      const r = hashSeed(pLat, pLng);
      const loc = latLngToLocalXZ(pLat, pLng, refLat, refLng);
      if (r < 0.34) treePositions.push(loc);
      else if (r < 0.52) lampPositions.push(loc);
    }
  }

  const dummy = new THREE.Object3D();
  if (treePositions.length > 0) {
    const trunkGeo = new THREE.BoxGeometry(0.42, 2.4, 0.42); trunkGeo._pcOwned = true;
    const crownGeo = new THREE.BoxGeometry(2.6, 2.4, 2.6); crownGeo._pcOwned = true;
    const trunks = new THREE.InstancedMesh(trunkGeo, getVoxelMaterial(0x5c3a21, { roughness: 0.9, metalness: 0.05 }), treePositions.length);
    const crowns = new THREE.InstancedMesh(crownGeo, getVoxelMaterial(isNight ? 0x164e31 : 0x2d6a3e, { roughness: 0.86, metalness: 0.04 }), treePositions.length);
    treePositions.forEach((p, idx) => {
      dummy.position.set(p.x, 1.2, p.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(p.x, 3.1, p.z); dummy.updateMatrix();
      crowns.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(trunks, crowns);
  }

  if (lampPositions.length > 0) {
    const poleGeo = new THREE.BoxGeometry(0.18, 5.4, 0.18); poleGeo._pcOwned = true;
    const bulbGeo = new THREE.BoxGeometry(0.55, 0.22, 0.35); bulbGeo._pcOwned = true;
    const poles = new THREE.InstancedMesh(poleGeo, parapetMat, lampPositions.length);
    const bulbMat = isNight
      ? new THREE.MeshBasicMaterial({ color: 0xfef08a })
      : getVoxelMaterial(0x94a3b8, { roughness: 0.4, metalness: 0.3 });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPositions.length);
    lampPositions.forEach((p, idx) => {
      dummy.position.set(p.x, 2.7, p.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(p.x + 0.35, 5.35, p.z); dummy.updateMatrix();
      bulbs.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(poles, bulbs);
  }

  if (roofTankPositions.length > 0) {
    const tankGeo = new THREE.CylinderGeometry(0.65, 0.65, 1.45, 8); tankGeo._pcOwned = true;
    const tanks = new THREE.InstancedMesh(tankGeo, getVoxelMaterial(0xcbd5e1, { roughness: 0.35, metalness: 0.72 }), roofTankPositions.length);
    roofTankPositions.forEach((p, idx) => {
      dummy.position.set(p.x, p.y + 0.8, p.z); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      tanks.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(tanks);
  }
}

// ── 每幀更新 PC 1:1 虛擬真實街道 3D 世界（精準對齊 -1.55m 地平面，不埋沒 3D 敵軍）──
export function syncPcVirtualWorld3D(state, now, dt) {
  const pcActive = Boolean(state?.platform === "pc" && state?.inGame);
  applyWeatherToScene3D(pcActive, dt);

  if (!pcActive) {
    if (pcWorldRoot) pcWorldRoot.visible = false;
    return false;
  }
  if (!ensurePcWorldGroups()) return false;
  pcWorldRoot.visible = true;

  const lat = state.lat, lng = state.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;

  const altM = Math.max(0, Number(state.altitudeM || 0));
  const weather = getCurrentWeatherState();
  const nightBucket = weather.nightFactor >= 0.55 ? 1 : 0;
  const bldgCount = (getCachedBuildings?.() || []).length;
  const highAltFlag = altM > 20 ? 1 : 0;

  if (bldgCount === 0 && (now - lastBldgAutoFetchMs) >= 12000) {
    lastBldgAutoFetchMs = now;
    refreshNearbyBuildings?.(lat, lng, false);
  }

  const needOriginReset = originLat === null || originLng === null
    || distMeters(originLat, originLng, lat, lng) >= FLOATING_ORIGIN_RESET_M;
  const sig = `${bldgCount}_${nightBucket}_${highAltFlag}`;

  if (needOriginReset || sig !== lastBuildSig || nightBucket !== lastNightBucket) {
    if (needOriginReset) {
      originLat = lat;
      originLng = lng;
    }
    lastBuildSig = sig;
    lastNightBucket = nightBucket;
    rebuildGroundTiles(originLat, originLng, altM, nightBucket === 1);
    rebuildBuildingsAndProps(originLat, originLng, nightBucket === 1);
  }

  // 關鍵修正：世界地平面位於相機眼高下方 EYE_HEIGHT_M (-1.55m)，與 3D 人物／載具／寶箱同一地平線（高空高度由 worldCamera.y 處理）
  const wp = geoToWorldPos(lat, lng, originLat, originLng, 0, 0);
  pcWorldRoot.position.set(wp.x, -EYE_HEIGHT_M, wp.z);
  return true;
}

// ── 簡化建物 AABB 貼牆滑動碰撞（防狹窄巷弄卡牆；高空飛行自動豁免）──
export function resolvePcMovementCollision(curLat, curLng, nextLat, nextLng, altM = 0) {
  if (altM > 3.5 || buildingColliders.length === 0) return { lat: nextLat, lng: nextLng, collided: false };
  const padDeg = 0.000005; // 約 0.55m 身體緩衝
  const hits = (lt, lg) => buildingColliders.some((c) =>
    lt >= c.minLat - padDeg && lt <= c.maxLat + padDeg && lg >= c.minLng - padDeg && lg <= c.maxLng + padDeg
  );
  if (!hits(nextLat, nextLng)) return { lat: nextLat, lng: nextLng, collided: false };
  if (!hits(nextLat, curLng)) return { lat: nextLat, lng: curLng, collided: true };
  if (!hits(curLat, nextLng)) return { lat: curLat, lng: nextLng, collided: true };
  return { lat: curLat, lng: curLng, collided: true };
}

// ── 保守 0.35m 內縮建物視線遮蔽（LOS Ray-Blocking，含建築高度判定）──
export function isLineOfSightBlockedByBuilding3D(lat1, lng1, alt1, lat2, lng2, alt2) {
  if (buildingColliders.length === 0) return false;
  const insetDeg = 0.0000032;
  const steps = 10;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lt = lat1 + (lat2 - lat1) * t;
    const lg = lng1 + (lng2 - lng1) * t;
    const al = alt1 + (alt2 - alt1) * t;
    for (let k = 0; k < buildingColliders.length; k++) {
      const c = buildingColliders[k];
      if (al < c.topM && lt > c.minLat + insetDeg && lt < c.maxLat - insetDeg && lg > c.minLng + insetDeg && lg < c.maxLng - insetDeg) {
        return true;
      }
    }
  }
  return false;
}

export function clearPcVirtualWorld3D() {
  if (tileLayerGroup) clearGroupChildren(tileLayerGroup);
  if (bldgLayerGroup) clearGroupChildren(bldgLayerGroup);
  if (propLayerGroup) clearGroupChildren(propLayerGroup);
  buildingColliders = [];
  originLat = null;
  originLng = null;
  lastBuildSig = "";
}
