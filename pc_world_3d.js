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
import { getCachedBuildings, getCachedRoads, refreshNearbyBuildings } from "./buildings.js?v=12.0";
import { getCurrentWeatherState, applyWeatherToScene3D } from "./weather_sky.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const EYE_HEIGHT_M = 1.55;
const TILE_CONCURRENCY_MAX = 4;
const TILE_CACHE_DB = "ar_hunt_pc_tiles_v12_v3";
const TILE_CACHE_STORE = "tiles";
const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FLOATING_ORIGIN_RESET_M = 200;

// 可替換高空底圖圖磚設定層（僅直升機高空 >20m 疊加外圍鳥瞰圖磚）
export const TILE_SOURCE_CONFIG = {
  primary: (z, x, y) => `https://a.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}.png`,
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

// ── 啞光都市混凝土鋪面底圖（徹底取代發白平面圖磚，讓暗灰柏油馬路與人行道清晰跳出）──
const urbanBaseTexCache = new Map();
function getUrbanBaseTexture(isNight) {
  const key = isNight ? "n" : "d";
  if (urbanBaseTexCache.has(key)) return urbanBaseTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = isNight ? "#2a323d" : "#6c7684";
  g.fillRect(0, 0, 256, 256);
  // 細微人行道混凝土方塊接縫與顆粒雜點
  g.strokeStyle = isNight ? "rgba(15,23,42,0.38)" : "rgba(51,65,85,0.22)";
  g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  for (let k = 0; k < 180; k++) {
    const x = (k * 73) % 256;
    const y = (k * 137) % 256;
    g.fillStyle = (k % 2 === 0)
      ? (isNight ? "rgba(148,163,184,0.06)" : "rgba(255,255,255,0.07)")
      : "rgba(15,23,42,0.08)";
    g.fillRect(x, y, 4, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(95, 95);
  tex.colorSpace = THREE.SRGBColorSpace;
  urbanBaseTexCache.set(key, tex);
  return tex;
}

// ── 寫實低模柏油道路貼圖（深灰瀝青＋雙黃中線＋白虛線車道＋白色路肩線）──
const asphaltTexCache = new Map();
function getAsphaltRoadTexture(hasCenterline, isWide, isNight) {
  const key = `${hasCenterline ? 1 : 0}_${isWide ? 1 : 0}_${isNight ? "n" : "d"}`;
  if (asphaltTexCache.has(key)) return asphaltTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  // 深灰瀝青基底
  g.fillStyle = isNight ? "#1b212a" : "#2d343f";
  g.fillRect(0, 0, 256, 256);
  // 輪胎行駛磨耗暗帶與顆粒感
  g.fillStyle = isNight ? "rgba(0,0,0,0.18)" : "rgba(15,23,42,0.12)";
  g.fillRect(42, 0, 44, 256);
  g.fillRect(170, 0, 44, 256);
  for (let i = 0; i < 240; i++) {
    const px = (i * 53) % 256;
    const py = (i * 97) % 256;
    g.fillStyle = (i % 3 === 0) ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.12)";
    g.fillRect(px, py, 3, 3);
  }
  // 兩側白色路緣邊線
  g.fillStyle = isNight ? "rgba(226,232,240,0.72)" : "rgba(241,245,249,0.88)";
  g.fillRect(10, 0, 5, 256);
  g.fillRect(241, 0, 5, 256);
  // 雙黃實線（主要／次要幹道）或中央白虛線（巷道）
  if (hasCenterline) {
    g.fillStyle = isNight ? "#d97706" : "#facc15";
    g.fillRect(122, 0, 4, 256);
    g.fillRect(130, 0, 4, 256);
  } else {
    g.fillStyle = isNight ? "rgba(226,232,240,0.62)" : "rgba(248,250,252,0.75)";
    for (let y = 12; y < 256; y += 52) g.fillRect(126, y, 4, 26);
  }
  // 四線道以上繪製左右白色虛線分隔車道
  if (isWide) {
    g.fillStyle = isNight ? "rgba(226,232,240,0.68)" : "rgba(248,250,252,0.82)";
    for (let y = 8; y < 256; y += 48) {
      g.fillRect(66, y, 4, 22);
      g.fillRect(186, y, 4, 22);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  asphaltTexCache.set(key, tex);
  return tex;
}

// ── 白色斑馬線貼圖 ──
let crosswalkTex = null;
function getCrosswalkTexture() {
  if (crosswalkTex) return crosswalkTex;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 256, 64);
  g.fillStyle = "rgba(241,245,249,0.92)";
  for (let x = 14; x < 242; x += 28) {
    g.fillRect(x, 6, 15, 52);
  }
  crosswalkTex = new THREE.CanvasTexture(c);
  crosswalkTex.colorSpace = THREE.SRGBColorSpace;
  return crosswalkTex;
}

// ── IndexedDB 7 天圖磚快取＋並發上限 4＋雙來源回退下載佇列（供直升機高空鳥瞰使用）──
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

const tileTexMap = new Map();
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

    // 大尺度啞光都市混凝土底盤（1800m x 1800m），徹底杜絕發白平面或地底露出天空破圖
    const apronGeo = new THREE.PlaneGeometry(1800, 1800);
    apronGeo.rotateX(-Math.PI * 0.5);
    const apronMat = new THREE.MeshLambertMaterial({ map: getUrbanBaseTexture(false) });
    horizonApronMesh = new THREE.Mesh(apronGeo, apronMat);
    horizonApronMesh.position.set(0, -0.02, 0);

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
    if (ch.material && ch.material._pcOwned) {
      if (ch.material.map && ch.material.map._pcOwned) ch.material.map.dispose();
      ch.material.dispose();
    }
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
    horizonApronMesh.material.map = getUrbanBaseTexture(isNight);
    horizonApronMesh.material.color.setHex(0xffffff);
    horizonApronMesh.material.needsUpdate = true;
  }
  // 僅直升機高空 (>20m) 額外在遠方底層鋪設 Zoom 15 暗黑廣域鳥瞰圖磚；地面以清晰 3D 柏油馬路與人行道為主
  if (altitudeM <= 20) return;

  const now = Date.now();
  const z = 15;
  const rad = 1;
  const center = latLngToTileXY(refLat, refLng, z);
  const tileTint = isNight ? 0x64748b : 0x94a3b8;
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
        map: rec?.tex || getUrbanBaseTexture(isNight),
        color: tileTint,
      });
      mat._pcOwned = true;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((nw.x + se.x) * 0.5, -0.18, (nw.z + se.z) * 0.5);
      tileLayerGroup.add(mesh);

      if (!rec || (rec.state === "err" && now >= (rec.nextTryAt || 0))) {
        rec = rec || { tex: null, state: "pending", failCount: 0, nextTryAt: 0 };
        rec.state = "pending";
        tileTexMap.set(key, rec);
        tileQueue.push({ key, z, x: tx, y: ty, mat });
      }
    }
  }
  pumpTileQueue();
}

// ── 建立 1:1 寫實低模 3D 柏油道路網（深灰柏油＋雙黃線＋白虛線＋斑馬線＋立體人行道＋紐澤西護欄）──
function rebuildRoads3D(refLat, refLng, isNight) {
  clearGroupChildren(roadLayerGroup);

  const osmRoads = getCachedRoads?.() || [];
  const segments = []; // { x1, z1, x2, z2, widthM, hasCenterline, isWide }

  if (osmRoads.length > 0) {
    for (let i = 0; i < osmRoads.length; i++) {
      const r = osmRoads[i];
      if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;
      for (let j = 0; j < r.points.length - 1; j++) {
        const p0 = latLngToLocalXZ(r.points[j][0], r.points[j][1], refLat, refLng);
        const p1 = latLngToLocalXZ(r.points[j + 1][0], r.points[j + 1][1], refLat, refLng);
        const midDist = Math.hypot((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5);
        if (midDist > 265) continue;
        const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (len < 1.2) continue;
        segments.push({
          x1: p0.x, z1: p0.z, x2: p1.x, z2: p1.z,
          widthM: clamp(Number(r.widthM || 8.0), 4.6, 15.0),
          hasCenterline: Boolean(r.hasCenterline),
          isWide: Boolean(r.isWide),
        });
      }
    }
  }

  // 若 OSM 道路尚在抓取中或偏遠區域無圖資，立即生成 1:1 十字大道＋平行街區柏油路，保證第 1 幀即有清晰馬路
  if (segments.length === 0) {
    const offsets = [-140, -70, 0, 70, 140];
    offsets.forEach((off) => {
      const isMain = off === 0;
      segments.push({ x1: -220, z1: off, x2: 220, z2: off, widthM: isMain ? 12.0 : 8.4, hasCenterline: true, isWide: isMain });
      segments.push({ x1: off, z1: -220, x2: off, z2: 220, widthM: isMain ? 12.0 : 8.4, hasCenterline: true, isWide: isMain });
    });
  }

  const curbMat = getVoxelMaterial(isNight ? 0x3b4454 : 0x8692a2, { roughness: 0.9, metalness: 0.04 });
  const junctionMat = getVoxelMaterial(isNight ? 0x1b212a : 0x2d343f, { roughness: 0.92, metalness: 0.04 });
  const cwMat = new THREE.MeshBasicMaterial({ map: getCrosswalkTexture(), transparent: true, depthWrite: false });
  cwMat._pcOwned = true;
  const barrierPositions = [];

  // 限制段數確保行動／桌機維持 60fps
  const maxSegs = Math.min(segments.length, 360);
  for (let i = 0; i < maxSegs; i++) {
    const s = segments[i];
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    const len = Math.hypot(dx, dz);
    if (len < 1.2) continue;
    const midX = (s.x1 + s.x2) * 0.5;
    const midZ = (s.z1 + s.z2) * 0.5;
    const yaw = Math.atan2(dx, dz);
    const roadW = s.widthM;

    // 1) 立體灰色水泥人行道／路緣石底座（略寬於路面，兩側凸起 0.14m）
    const swGeo = new THREE.BoxGeometry(roadW + 3.4, 0.14, len + 1.2);
    swGeo._pcOwned = true;
    const swMesh = new THREE.Mesh(swGeo, curbMat);
    swMesh.position.set(midX, 0.04, midZ);
    swMesh.rotation.y = yaw;
    roadLayerGroup.add(swMesh);

    // 2) 深灰瀝青柏油路面（含雙黃線／白虛線／路肩線）
    const baseTex = getAsphaltRoadTexture(s.hasCenterline, s.isWide, isNight);
    const segTex = baseTex.clone();
    segTex.needsUpdate = true;
    segTex.wrapS = THREE.ClampToEdgeWrapping;
    segTex.wrapT = THREE.RepeatWrapping;
    segTex.repeat.set(1, Math.max(1, len / 14));
    segTex._pcOwned = true;
    const rMat = new THREE.MeshLambertMaterial({ map: segTex });
    rMat._pcOwned = true;

    const rGeo = new THREE.PlaneGeometry(roadW, len + 0.6);
    rGeo._pcOwned = true;
    rGeo.rotateX(-Math.PI * 0.5);
    const rMesh = new THREE.Mesh(rGeo, rMat);
    rMesh.position.set(midX, 0.135 + (i % 7) * 0.001, midZ);
    rMesh.rotation.y = yaw;
    roadLayerGroup.add(rMesh);

    // 3) 路口圓形柏油修補盤與白色斑馬線（較長路段兩端）
    if (len >= 18 && s.hasCenterline) {
      const capGeo = new THREE.CylinderGeometry(roadW * 0.54, roadW * 0.54, 0.03, 10);
      capGeo._pcOwned = true;
      const capMesh = new THREE.Mesh(capGeo, junctionMat);
      capMesh.position.set(s.x1, 0.128, s.z1);
      roadLayerGroup.add(capMesh);

      const nx = dx / len;
      const nz = dz / len;
      const cwDist = Math.min(len * 0.28, roadW * 0.65 + 2.6);
      const cwGeo = new THREE.PlaneGeometry(roadW * 0.86, 2.8);
      cwGeo._pcOwned = true;
      cwGeo.rotateX(-Math.PI * 0.5);
      const cw1 = new THREE.Mesh(cwGeo, cwMat);
      cw1.position.set(s.x1 + nx * cwDist, 0.152, s.z1 + nz * cwDist);
      cw1.rotation.y = yaw;
      roadLayerGroup.add(cw1);
    }

    // 4) 沿主幹道路邊放置少量紐澤西水泥護欄（增加街頭掩體感與視覺層次）
    if (len >= 22 && s.hasCenterline && barrierPositions.length < 36 && (i % 3 === 0)) {
      const perpX = dz / len;
      const perpZ = -dx / len;
      const side = (i % 2 === 0) ? 1 : -1;
      const bx = midX + perpX * (roadW * 0.5 + 0.7) * side;
      const bz = midZ + perpZ * (roadW * 0.5 + 0.7) * side;
      if (Math.hypot(bx, bz) > 10 && Math.hypot(bx, bz) < 150) {
        barrierPositions.push({ x: bx, z: bz, yaw });
      }
    }
  }

  if (barrierPositions.length > 0) {
    const bGeo = new THREE.BoxGeometry(0.55, 0.92, 2.6);
    bGeo._pcOwned = true;
    const bMat = getVoxelMaterial(isNight ? 0x64748b : 0x9ca3af, { roughness: 0.9, metalness: 0.06 });
    const inst = new THREE.InstancedMesh(bGeo, bMat, barrierPositions.length);
    const dummy = new THREE.Object3D();
    barrierPositions.forEach((bp, idx) => {
      dummy.position.set(bp.x, 0.56, bp.z);
      dummy.rotation.set(0, bp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    roadLayerGroup.add(inst);
  }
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
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const dist = distMeters(refLat, refLng, b.centerLat ?? ring[0][0], b.centerLng ?? ring[0][1]);
    if (dist > 280) continue;

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    const shape = new THREE.Shape();
    ring.forEach((pt, idx) => {
      const lat = pt[0], lng = pt[1];
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      const loc = latLngToLocalXZ(lat, lng, refLat, refLng);
      if (idx === 0) shape.moveTo(loc.x, -loc.z);
      else shape.lineTo(loc.x, -loc.z);
    });
    shape.closePath();

    const levels = clamp(Number(b.levels || (2 + Math.floor(hashSeed(minLat, minLng) * 5))), 1, 22);
    const heightM = Math.max(4.5, levels * 3.2);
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

  // 若 OSM 建築資料仍在抓取或該區尚未收錄，生成不擋道路的確定性周邊街景建築群（OSM 回傳後即自動替換）
  if (buildingColliders.length === 0) {
    const blkStep = 0.00063; // 約 70m 街廓對齊備援道路網
    const bLatI = Math.floor(refLat / blkStep);
    const bLngI = Math.floor(refLng / blkStep);
    for (let di = -2; di <= 2; di++) {
      for (let dj = -2; dj <= 2; dj++) {
        const cLat = (bLatI + di + 0.5) * blkStep;
        const cLng = (bLngI + dj + 0.5) * blkStep;
        const d = distMeters(refLat, refLng, cLat, cLng);
        if (d < 20 || d > 195) continue;
        const r = hashSeed(cLat, cLng);
        const wM = 14 + Math.floor(hashSeed(cLat + 1, cLng) * 14);
        const dM = 14 + Math.floor(hashSeed(cLat, cLng + 1) * 14);
        const hM = 8 + Math.floor(hashSeed(cLat + 2, cLng + 2) * 18);
        const loc = latLngToLocalXZ(cLat, cLng, refLat, refLng);
        const boxGeo = new THREE.BoxGeometry(wM, hM, dM);
        boxGeo._pcOwned = true;
        const styleIdx = Math.floor(r * 10) % 4;
        const wallMat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(styleIdx, isNight) });
        const mesh = new THREE.Mesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat]);
        mesh.position.set(loc.x, hM * 0.5, loc.z);
        bldgLayerGroup.add(mesh);
        if (d <= 130) roofTankPositions.push({ x: loc.x, y: hM, z: loc.z });
      }
    }
  }

  // 120m 內確定性街景物件（行道樹、路燈；避開建築與道路中央）
  const stepDeg = 0.00024; // 約 26m 網格
  const baseLatI = Math.floor(refLat / stepDeg);
  const baseLngI = Math.floor(refLng / stepDeg);
  for (let di = -4; di <= 4; di++) {
    for (let dj = -4; dj <= 4; dj++) {
      const pLat = (baseLatI + di + 0.5) * stepDeg;
      const pLng = (baseLngI + dj + 0.5) * stepDeg;
      const d = distMeters(refLat, refLng, pLat, pLng);
      if (d < 10 || d > 130) continue;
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
  const roadCount = (getCachedRoads?.() || []).length;
  const highAltFlag = altM > 20 ? 1 : 0;

  if ((bldgCount === 0 || roadCount === 0) && (now - lastBldgAutoFetchMs) >= 12000) {
    lastBldgAutoFetchMs = now;
    refreshNearbyBuildings?.(lat, lng, false);
  }

  const needOriginReset = originLat === null || originLng === null
    || distMeters(originLat, originLng, lat, lng) >= FLOATING_ORIGIN_RESET_M;
  const sig = `${bldgCount}_${roadCount}_${nightBucket}_${highAltFlag}`;

  if (needOriginReset || sig !== lastBuildSig || nightBucket !== lastNightBucket) {
    if (needOriginReset) {
      originLat = lat;
      originLng = lng;
    }
    lastBuildSig = sig;
    lastNightBucket = nightBucket;
    rebuildGroundTiles(originLat, originLng, altM, nightBucket === 1);
    rebuildRoads3D(originLat, originLng, nightBucket === 1);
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
