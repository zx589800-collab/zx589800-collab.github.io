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

// 簡化建築碰撞資料快取（含精準多邊形與中心點，用於精準貼牆滑動、脫困與 LOS 判定）
let buildingColliders = []; // [{ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, topM }]

// ── 程式化台灣風格啞光低模建築立面貼圖（1 張貼圖對應寬 9.6m x 高 16.0m＝5 層樓，含一樓鐵捲門／騎樓＋上層深色十字窗框＋暖黃亮燈）──
const facadeTexCache = new Map();
function getTaiwanFacadeTexture(styleIdx, isNight) {
  const key = `v2_${styleIdx}_${isNight ? "n" : "d"}`;
  if (facadeTexCache.has(key)) return facadeTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d");

  // 參考台灣寫實低模街景配色（啞光暖灰、灰藍、水泥米白、復古磚褐、冷霧藍、溫潤砂岩）
  const palettes = [
    { wall: "#9aa0a6", band: "#7c838a", trim: "#626970", shutter: "#464d56", awning: "#b45309", frame: "#2c343d" },
    { wall: "#b5a695", band: "#968776", trim: "#75685b", shutter: "#4b4a48", awning: "#991b1b", frame: "#312e2b" },
    { wall: "#6c8194", band: "#56697a", trim: "#415261", shutter: "#374151", awning: "#1d4ed8", frame: "#1e293b" },
    { wall: "#8b949e", band: "#707982", trim: "#555e67", shutter: "#3f464e", awning: "#0f766e", frame: "#232a32" },
    { wall: "#a88f7d", band: "#8c7464", trim: "#6e5a4d", shutter: "#44403c", awning: "#c2410c", frame: "#2d2622" },
    { wall: "#bab5ac", band: "#9d978e", trim: "#7e7971", shutter: "#4b5563", awning: "#b91c1c", frame: "#2b3036" },
  ];
  const pal = palettes[Math.abs(styleIdx) % palettes.length];

  // 主牆面與細微水泥色差層次
  g.fillStyle = pal.wall;
  g.fillRect(0, 0, 256, 512);
  for (let y = 0; y < 512; y += 16) {
    g.fillStyle = (y % 32 === 0) ? "rgba(255,255,255,0.035)" : "rgba(15,23,42,0.04)";
    g.fillRect(0, y, 256, 16);
  }

  // 一樓騎樓店面與鐵捲門（底部 108px，對應 0m ~ 3.4m）
  const gfY = 404;
  g.fillStyle = pal.trim;
  g.fillRect(0, gfY - 8, 256, 10); // 一樓騎樓橫樑
  g.fillStyle = "#262b33";
  g.fillRect(0, gfY + 2, 256, 106);

  // 兩側騎樓水泥柱
  g.fillStyle = pal.band;
  g.fillRect(0, gfY, 18, 108);
  g.fillRect(238, gfY, 18, 108);
  g.fillRect(122, gfY, 14, 108);

  // 左側店面：波紋鐵捲門
  g.fillStyle = pal.shutter;
  g.fillRect(22, gfY + 10, 94, 98);
  g.fillStyle = "rgba(15,23,42,0.34)";
  for (let sy = gfY + 16; sy < 510; sy += 7) g.fillRect(22, sy, 94, 2);
  g.fillStyle = "rgba(255,255,255,0.08)";
  for (let sy = gfY + 19; sy < 510; sy += 7) g.fillRect(22, sy, 94, 1);

  // 右側店面：深色玻璃門與微亮櫥窗
  g.fillStyle = "#18212c";
  g.fillRect(140, gfY + 10, 94, 98);
  g.fillStyle = isNight ? "rgba(245, 200, 120, 0.42)" : "rgba(56, 72, 92, 0.72)";
  g.fillRect(146, gfY + 16, 42, 68);
  g.fillRect(194, gfY + 16, 34, 86);
  g.fillStyle = "#2d3748";
  g.fillRect(189, gfY + 12, 4, 94);

  // 一樓招牌橫條（淺米白底＋低飽和店招色塊）
  g.fillStyle = "#d6d3cd";
  g.fillRect(18, gfY - 22, 106, 15);
  g.fillStyle = pal.awning;
  g.fillRect(136, gfY - 22, 104, 15);
  g.fillStyle = "rgba(255,255,255,0.28)";
  g.fillRect(140, gfY - 19, 96, 4);

  // 2F ~ 5F（每層 96px，共 4 層，上方留 20px 女兒牆壓頂）
  g.fillStyle = pal.trim;
  g.fillRect(0, 0, 256, 14);
  g.fillStyle = "rgba(15,23,42,0.22)";
  g.fillRect(0, 14, 256, 4);

  for (let floorIdx = 0; floorIdx < 4; floorIdx++) {
    const fy = 20 + floorIdx * 96;
    // 樓層陽台挑簷與下方陰影
    g.fillStyle = pal.band;
    g.fillRect(0, fy + 68, 256, 22);
    g.fillStyle = "rgba(15,23,42,0.26)";
    g.fillRect(0, fy + 90, 256, 6);
    g.fillStyle = "rgba(255,255,255,0.12)";
    g.fillRect(0, fy + 68, 256, 3);

    // 陽台欄杆細格（部分樓層）
    if ((floorIdx + styleIdx) % 2 === 0) {
      g.fillStyle = pal.trim;
      g.fillRect(8, fy + 58, 240, 4);
      g.fillStyle = "rgba(15,23,42,0.25)";
      for (let rx = 14; rx < 246; rx += 14) g.fillRect(rx, fy + 62, 3, 6);
    }

    // 每層 3 扇寫實窗戶（深灰藍玻璃＋十字窗櫺＋部分暖黃室內燈光，徹底移除刺眼亮藍）
    for (let col = 0; col < 3; col++) {
      const wx = 16 + col * 80;
      const wy = fy + 10;
      const ww = 60;
      const wh = 46;
      // 窗框凹槽陰影
      g.fillStyle = pal.frame;
      g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
      const seed = (floorIdx * 11 + col * 7 + styleIdx * 5) % 9;
      const lit = isNight ? (seed < 5) : (seed < 2);
      if (lit) {
        // 暖橘黃室內燈光（像夕陽／傍晚窗內微光）
        const grad = g.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, isNight ? "#fbbf24" : "#d4a86a");
        grad.addColorStop(1, isNight ? "#d97706" : "#9c7a50");
        g.fillStyle = grad;
      } else {
        // 沉穩啞光深灰藍玻璃（帶微弱天光漸層）
        const grad = g.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, isNight ? "#16202e" : "#2e3d4f");
        grad.addColorStop(1, isNight ? "#0f1722" : "#1d2733");
        g.fillStyle = grad;
      }
      g.fillRect(wx, wy, ww, wh);
      // 窗玻璃十字鋁窗框
      g.fillStyle = pal.frame;
      g.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
      g.fillRect(wx, wy + Math.floor(wh * 0.52) - 1, ww, 3);
      // 微弱斜光反射
      if (!lit && !isNight) {
        g.fillStyle = "rgba(226,232,240,0.09)";
        g.fillRect(wx + 3, wy + 3, 20, 16);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  facadeTexCache.set(key, tex);
  return tex;
}

// ── 啞光都市人行道石板底圖（暖灰混凝土鋪面＋細緻磚縫，對比深灰柏油馬路）──
const urbanBaseTexCache = new Map();
function getUrbanBaseTexture(isNight) {
  const key = isNight ? "n" : "d";
  if (urbanBaseTexCache.has(key)) return urbanBaseTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = isNight ? "#262d36" : "#6b7078";
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = isNight ? "rgba(15,23,42,0.42)" : "rgba(45,52,62,0.22)";
  g.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  for (let k = 0; k < 220; k++) {
    const x = (k * 73) % 256;
    const y = (k * 137) % 256;
    g.fillStyle = (k % 2 === 0)
      ? (isNight ? "rgba(148,163,184,0.05)" : "rgba(255,255,255,0.06)")
      : "rgba(15,23,42,0.08)";
    g.fillRect(x, y, 4, 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(110, 110);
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
  g.fillStyle = isNight ? "#1a1f27" : "#2e343c";
  g.fillRect(0, 0, 256, 256);
  // 輪胎行駛磨耗暗帶與顆粒感
  g.fillStyle = isNight ? "rgba(0,0,0,0.20)" : "rgba(15,23,42,0.14)";
  g.fillRect(40, 0, 46, 256);
  g.fillRect(170, 0, 46, 256);
  for (let i = 0; i < 260; i++) {
    const px = (i * 53) % 256;
    const py = (i * 97) % 256;
    g.fillStyle = (i % 3 === 0) ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.13)";
    g.fillRect(px, py, 3, 3);
  }
  // 兩側白色路緣邊線
  g.fillStyle = isNight ? "rgba(226,232,240,0.68)" : "rgba(235,240,245,0.86)";
  g.fillRect(10, 0, 5, 256);
  g.fillRect(241, 0, 5, 256);
  // 雙黃實線（主要／次要幹道）或中央白虛線（巷道）
  if (hasCenterline) {
    g.fillStyle = isNight ? "#c88a1e" : "#eab308";
    g.fillRect(122, 0, 4, 256);
    g.fillRect(130, 0, 4, 256);
  } else {
    g.fillStyle = isNight ? "rgba(226,232,240,0.58)" : "rgba(241,245,249,0.72)";
    for (let y = 12; y < 256; y += 52) g.fillRect(126, y, 4, 26);
  }
  // 四線道以上繪製左右白色虛線分隔車道
  if (isWide) {
    g.fillStyle = isNight ? "rgba(226,232,240,0.64)" : "rgba(241,245,249,0.80)";
    for (let y = 8; y < 256; y += 48) {
      g.fillRect(66, y, 4, 22);
      g.fillRect(186, y, 4, 22);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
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
  g.fillStyle = "rgba(235,240,245,0.90)";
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

// 儲存當前回合的本地道路線段，供街景物件沿人行道精準排列
let lastRoadSegments = [];

// ── 建築立面精準比例 UV 生成器（寬度每 9.6m = 3 扇寫實窗格，高度 0m 起對齊一樓鐵捲門，杜絕 1m 內密麻重複破圖）──
function makeTaiwanExtrudeUvGen(heightM) {
  const tileW = 9.6;
  const effH = heightM <= 16.5 ? 16.0 : Math.min(heightM, 28.0);
  return {
    generateTopUV(_geo, vertices, indexA, indexB, indexC) {
      const ax = vertices[indexA * 3], ay = vertices[indexA * 3 + 1];
      const bx = vertices[indexB * 3], by = vertices[indexB * 3 + 1];
      const cx = vertices[indexC * 3], cy = vertices[indexC * 3 + 1];
      return [
        new THREE.Vector2(ax * 0.1, ay * 0.1),
        new THREE.Vector2(bx * 0.1, by * 0.1),
        new THREE.Vector2(cx * 0.1, cy * 0.1),
      ];
    },
    generateSideWallUV(_geo, vertices, indexA, indexB, indexC, indexD) {
      const ax = vertices[indexA * 3], ay = vertices[indexA * 3 + 1], az = vertices[indexA * 3 + 2];
      const bx = vertices[indexB * 3], by = vertices[indexB * 3 + 1], bz = vertices[indexB * 3 + 2];
      const cx = vertices[indexC * 3], cy = vertices[indexC * 3 + 1], cz = vertices[indexC * 3 + 2];
      const dx = vertices[indexD * 3], dy = vertices[indexD * 3 + 1], dz = vertices[indexD * 3 + 2];
      const edgeLen = Math.max(0.5, Math.hypot(bx - ax, by - ay));
      const uSpan = edgeLen / tileW;
      return [
        new THREE.Vector2(0, clamp(az / effH, 0, 0.99)),
        new THREE.Vector2(uSpan, clamp(bz / effH, 0, 0.99)),
        new THREE.Vector2(uSpan, clamp(cz / effH, 0, 0.99)),
        new THREE.Vector2(0, clamp(dz / effH, 0, 0.99)),
      ];
    },
  };
}

// ── 依實體尺寸正規化 BoxGeometry 建築四面牆壁 UV（讓補間街屋與 OSM 真實建物擁有一致的窗戶比例）──
function applyBoxFacadeUvs(boxGeo, wM, hM, dM) {
  const uv = boxGeo.attributes.uv;
  const pos = boxGeo.attributes.position;
  const norm = boxGeo.attributes.normal;
  if (!uv || !pos || !norm) return;
  const tileW = 9.6;
  const effH = hM <= 16.5 ? 16.0 : Math.min(hM, 28.0);
  const vMax = clamp(hM / effH, 0.25, 0.99);
  for (let i = 0; i < uv.count; i++) {
    const ny = norm.getY(i);
    if (Math.abs(ny) > 0.5) continue; // 屋頂與底面略過
    const nx = Math.abs(norm.getX(i));
    const faceW = nx > 0.5 ? dM : wM;
    const uOrig = uv.getX(i);
    const vOrig = uv.getY(i);
    uv.setXY(i, uOrig * (faceW / tileW), vOrig * vMax);
  }
  uv.needsUpdate = true;
}

// ── 建立 1:1 寫實低模 3D 柏油道路網（深灰柏油＋雙黃線＋白虛線＋斑馬線＋立體人行道＋斜角紐澤西護欄）──
function rebuildRoads3D(refLat, refLng, isNight) {
  clearGroupChildren(roadLayerGroup);
  lastRoadSegments = [];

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

  const curbMat = getVoxelMaterial(isNight ? 0x3b4454 : 0x8b929a, { roughness: 0.9, metalness: 0.04 });
  const junctionMat = getVoxelMaterial(isNight ? 0x1a1f27 : 0x2e343c, { roughness: 0.92, metalness: 0.04 });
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

    lastRoadSegments.push({
      x1: s.x1, z1: s.z1, x2: s.x2, z2: s.z2,
      midX, midZ, len, dx, dz, yaw, roadW,
      hasCenterline: s.hasCenterline,
    });

    // 1) 立體灰色水泥人行道／路緣石底座（兩側各加寬 2.1m 人行道，凸起 0.16m）
    const swGeo = new THREE.BoxGeometry(roadW + 4.2, 0.16, len + 1.4);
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
    rMesh.position.set(midX, 0.14 + (i % 7) * 0.001, midZ);
    rMesh.rotation.y = yaw;
    roadLayerGroup.add(rMesh);

    // 3) 路口圓形柏油修補盤與白色斑馬線（較長路段兩端）
    if (len >= 16 && s.hasCenterline) {
      const capGeo = new THREE.CylinderGeometry(roadW * 0.55, roadW * 0.55, 0.03, 10);
      capGeo._pcOwned = true;
      const capMesh = new THREE.Mesh(capGeo, junctionMat);
      capMesh.position.set(s.x1, 0.132, s.z1);
      roadLayerGroup.add(capMesh);

      const nx = dx / len;
      const nz = dz / len;
      const cwDist = Math.min(len * 0.25, roadW * 0.62 + 2.4);
      const cwGeo = new THREE.PlaneGeometry(roadW * 0.88, 2.9);
      cwGeo._pcOwned = true;
      cwGeo.rotateX(-Math.PI * 0.5);
      const cw1 = new THREE.Mesh(cwGeo, cwMat);
      cw1.position.set(s.x1 + nx * cwDist, 0.156, s.z1 + nz * cwDist);
      cw1.rotation.y = yaw;
      roadLayerGroup.add(cw1);
    }

    // 4) 沿主幹道與路口人行道邊緣放置斜角紐澤西水泥護欄
    if (len >= 16 && barrierPositions.length < 64 && (i % 2 === 0)) {
      const perpX = dz / len;
      const perpZ = -dx / len;
      const side = (i % 4 === 0) ? 1 : -1;
      const bx = midX + perpX * (roadW * 0.5 + 0.65) * side;
      const bz = midZ + perpZ * (roadW * 0.5 + 0.65) * side;
      if (Math.hypot(bx, bz) > 8 && Math.hypot(bx, bz) < 165) {
        barrierPositions.push({ x: bx, z: bz, yaw });
      }
    }
  }

  // 雙層斜角造型紐澤西護欄（底座寬、上部收窄，對齊圖三戰術街頭護欄）
  if (barrierPositions.length > 0) {
    const baseGeo = new THREE.BoxGeometry(0.68, 0.34, 2.4); baseGeo._pcOwned = true;
    const topGeo = new THREE.BoxGeometry(0.32, 0.56, 2.34); topGeo._pcOwned = true;
    const bMat = getVoxelMaterial(isNight ? 0x626b76 : 0xa59f94, { roughness: 0.92, metalness: 0.04 });
    const bDark = getVoxelMaterial(isNight ? 0x4b5563 : 0x8a847a, { roughness: 0.94, metalness: 0.04 });
    const instBase = new THREE.InstancedMesh(baseGeo, bDark, barrierPositions.length);
    const instTop = new THREE.InstancedMesh(topGeo, bMat, barrierPositions.length);
    const dummy = new THREE.Object3D();
    barrierPositions.forEach((bp, idx) => {
      dummy.rotation.set(0, bp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(bp.x, 0.29, bp.z);
      dummy.updateMatrix();
      instBase.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(bp.x, 0.72, bp.z);
      dummy.updateMatrix();
      instTop.setMatrixAt(idx, dummy.matrix);
    });
    roadLayerGroup.add(instBase, instTop);
  }
}

// ── 點到線段距離（用於確保路邊物件與補間建物絕不擋在馬路中央）──
function distPointToSegSq(px, pz, x1, z1, x2, z2) {
  const vx = x2 - x1, vz = z2 - z1;
  const l2 = vx * vx + vz * vz;
  if (l2 < 1e-4) return (px - x1) * (px - x1) + (pz - z1) * (pz - z1);
  const t = clamp(((px - x1) * vx + (pz - z1) * vz) / l2, 0, 1);
  const cx = x1 + t * vx, cz = z1 + t * vz;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

function isNearAnyRoadXZ(x, z, extraClearM = 1.0) {
  for (let i = 0; i < lastRoadSegments.length; i++) {
    const s = lastRoadSegments[i];
    const halfW = s.roadW * 0.5 + extraClearM;
    if (distPointToSegSq(x, z, s.x1, s.z1, s.x2, s.z2) < halfW * halfW) return true;
  }
  return false;
}

// ── 精準多邊形內部判定（射線法，徹底取代粗糙 AABB 避免斜向建築空氣牆卡人）──
function pointInRingLatLng(lat, lng, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    const intersect = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInsideCollider(lat, lng, c) {
  if (lat < c.minLat || lat > c.maxLat || lng < c.minLng || lng > c.maxLng) return false;
  if (Array.isArray(c.ring) && c.ring.length >= 3) {
    return pointInRingLatLng(lat, lng, c.ring);
  }
  return true;
}

function rebuildBuildingsAndProps(refLat, refLng, isNight) {
  clearGroupChildren(bldgLayerGroup);
  clearGroupChildren(propLayerGroup);
  buildingColliders = [];

  const bldgs = getCachedBuildings?.() || [];
  const treePositions = [];       // { x, z, sc, yaw }
  const lampPositions = [];       // { x, z, yaw }
  const polePositions = [];       // { x, z, yaw }
  const scooterPositions = [];    // { x, z, yaw, colIdx }
  const utilBoxPositions = [];    // { x, z, yaw }
  const roofTankPositions = [];   // { x, y, z }
  const roofHousePositions = [];  // { x, y, z, w, d, h }
  const acUnitPositions = [];     // { x, y, z, yaw }
  const awningPositions = [];     // { x, y, z, yaw, len, colIdx }

  const roofMat = getVoxelMaterial(isNight ? 0x333c48 : 0x5c646e, { roughness: 0.90, metalness: 0.06 });
  const roofHouseMat = getVoxelMaterial(isNight ? 0x475569 : 0x8b929a, { roughness: 0.88, metalness: 0.06 });
  const parapetMat = getVoxelMaterial(isNight ? 0x3d4652 : 0x565e68, { roughness: 0.84, metalness: 0.14 });
  const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));

  // 1) 渲染 OSM 真實多邊形建築（正確世界比例 UV＋壁掛冷氣機＋一樓遮雨棚＋頂樓水塔與梯間）
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const dist = distMeters(refLat, refLng, b.centerLat ?? ring[0][0], b.centerLng ?? ring[0][1]);
    if (dist > 280) continue;

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    const shape = new THREE.Shape();
    const localPts = [];
    ring.forEach((pt, idx) => {
      const lat = pt[0], lng = pt[1];
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      const loc = latLngToLocalXZ(lat, lng, refLat, refLng);
      localPts.push(loc);
      if (idx === 0) shape.moveTo(loc.x, -loc.z);
      else shape.lineTo(loc.x, -loc.z);
    });
    shape.closePath();

    const cLat = (minLat + maxLat) * 0.5;
    const cLng = (minLng + maxLng) * 0.5;
    const levels = clamp(Number(b.levels || (3 + Math.floor(hashSeed(minLat, minLng) * 4))), 2, 20);
    const heightM = Math.max(6.4, levels * 3.2);
    buildingColliders.push({ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, topM: heightM });

    try {
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: heightM,
        bevelEnabled: false,
        UVGenerator: makeTaiwanExtrudeUvGen(heightM),
      });
      geo._pcOwned = true;
      geo.rotateX(-Math.PI * 0.5);
      const styleIdx = Math.floor(hashSeed(minLat, minLng) * 6);
      const wallMat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(styleIdx, isNight) });
      const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
      bldgLayerGroup.add(mesh);

      const cLoc = latLngToLocalXZ(cLat, cLng, refLat, refLng);
      if (dist <= 160) {
        if (hashSeed(maxLat, maxLng) > 0.25) {
          roofTankPositions.push({ x: cLoc.x + 1.4, y: heightM, z: cLoc.z + 1.1 });
        }
        const spanX = Math.abs(maxLng - minLng) * METERS_PER_DEG_LAT * cosLat;
        const spanZ = Math.abs(maxLat - minLat) * METERS_PER_DEG_LAT;
        if (spanX >= 8 && spanZ >= 8 && roofHousePositions.length < 90 && hashSeed(minLat, maxLng) > 0.32) {
          roofHousePositions.push({
            x: cLoc.x - 1.2, y: heightM, z: cLoc.z - 0.8,
            w: clamp(spanX * 0.32, 3.2, 6.4),
            d: clamp(spanZ * 0.32, 3.2, 6.4),
            h: 2.4 + (styleIdx % 2) * 0.6,
          });
        }
      }

      // 115m 內建築外牆掛設 3D 冷氣室外機與一樓遮雨棚（營造圖三台灣街屋立體感）
      if (dist <= 115 && localPts.length >= 3) {
        const maxEdges = Math.min(localPts.length, 6);
        for (let e = 0; e < maxEdges; e++) {
          const p0 = localPts[e];
          const p1 = localPts[(e + 1) % localPts.length];
          const edx = p1.x - p0.x, edz = p1.z - p0.z;
          const elen = Math.hypot(edx, edz);
          if (elen < 4.5) continue;
          const mx = (p0.x + p1.x) * 0.5;
          const mz = (p0.z + p1.z) * 0.5;
          // 計算指向建物外部的法線方向
          let nx = -edz / elen, nz = edx / elen;
          if ((mx - cLoc.x) * nx + (mz - cLoc.z) * nz < 0) { nx = -nx; nz = -nz; }
          const faceYaw = Math.atan2(nx, nz);

          if (acUnitPositions.length < 180 && heightM >= 6.4) {
            const acSeed = hashSeed(mx * 0.1, mz * 0.1);
            if (acSeed > 0.25) {
              acUnitPositions.push({ x: mx + nx * 0.22, y: 4.1, z: mz + nz * 0.22, yaw: faceYaw });
              if (heightM >= 9.6 && acSeed > 0.55) {
                acUnitPositions.push({ x: mx + nx * 0.22 + (edx / elen) * 1.8, y: 7.3, z: mz + nz * 0.22 + (edz / elen) * 1.8, yaw: faceYaw });
              }
            }
          }
          if (awningPositions.length < 95 && elen >= 5.5 && hashSeed(mz * 0.15, mx * 0.15) > 0.42) {
            awningPositions.push({
              x: mx + nx * 0.58, y: 3.15, z: mz + nz * 0.58,
              yaw: faceYaw, len: clamp(elen * 0.52, 3.2, 7.0), colIdx: styleIdx,
            });
          }
        }
      }
    } catch (_) {}
  }

  // 2) 若該區 OSM 建築稀疏（< 22 棟），自動沿路兩側補齊確定性台灣低模街屋（絕不擋馬路、不蓋在現有建物上）
  if (buildingColliders.length < 22) {
    const addInfillBlock = (cx, cz, wM, dM, hM, styleIdx, yaw = 0) => {
      if (Math.hypot(cx, cz) < 15 || Math.hypot(cx, cz) > 210) return;
      if (isNearAnyRoadXZ(cx, cz, Math.max(wM, dM) * 0.52 + 1.4)) return;
      const bLat = refLat - cz / METERS_PER_DEG_LAT;
      const bLng = refLng + cx / (METERS_PER_DEG_LAT * cosLat);
      const overlap = buildingColliders.some((c) =>
        bLat >= c.minLat - 0.00010 && bLat <= c.maxLat + 0.00010
        && bLng >= c.minLng - 0.00010 && bLng <= c.maxLng + 0.00010
      );
      if (overlap) return;

      const boxGeo = new THREE.BoxGeometry(wM, hM, dM);
      boxGeo._pcOwned = true;
      applyBoxFacadeUvs(boxGeo, wM, hM, dM);
      const wallMat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(styleIdx, isNight) });
      const mesh = new THREE.Mesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat]);
      mesh.position.set(cx, hM * 0.5, cz);
      mesh.rotation.y = yaw;
      bldgLayerGroup.add(mesh);

      // 精準計算旋轉後四角多邊形加入碰撞清單
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const hw = wM * 0.5, hd = dM * 0.5;
      const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([lx, lz]) => {
        const wx = cx + lx * cosY + lz * sinY;
        const wz = cz - lx * sinY + lz * cosY;
        return [refLat - wz / METERS_PER_DEG_LAT, refLng + wx / (METERS_PER_DEG_LAT * cosLat)];
      });
      let minLt = Infinity, maxLt = -Infinity, minLg = Infinity, maxLg = -Infinity;
      corners.forEach(([lt, lg]) => {
        if (lt < minLt) minLt = lt; if (lt > maxLt) maxLt = lt;
        if (lg < minLg) minLg = lg; if (lg > maxLg) maxLg = lg;
      });
      buildingColliders.push({ minLat: minLt, maxLat: maxLt, minLng: minLg, maxLng: maxLg, cLat: bLat, cLng: bLng, ring: corners, topM: hM });

      if (Math.hypot(cx, cz) <= 150) {
        roofTankPositions.push({ x: cx + 1.2, y: hM, z: cz + 0.8 });
        if (roofHousePositions.length < 110) {
          roofHousePositions.push({ x: cx - 1.0, y: hM, z: cz - 0.6, w: wM * 0.34, d: dM * 0.34, h: 2.3 });
        }
      }
    };

    // 沿現有道路兩側排布透天街屋，讓街景立體緊湊不空曠
    for (let i = 0; i < lastRoadSegments.length && buildingColliders.length < 56; i++) {
      const s = lastRoadSegments[i];
      if (s.len < 16) continue;
      const nx = s.dx / s.len, nz = s.dz / s.len;
      const px = nz, pz = -nx;
      const count = Math.min(4, Math.floor(s.len / 20));
      for (let k = 0; k < count && buildingColliders.length < 56; k++) {
        const frac = (k + 0.5) / count;
        const rx = s.x1 + s.dx * frac;
        const rz = s.z1 + s.dz * frac;
        for (const side of [-1, 1]) {
          const seed = hashSeed(rx * 0.08 + side, rz * 0.08 + k);
          if (seed < 0.28) continue;
          const wM = 9 + Math.floor(seed * 7);
          const dM = 11 + Math.floor(((seed * 13) % 1) * 8);
          const levels = 3 + Math.floor(((seed * 29) % 1) * 4);
          const offDist = s.roadW * 0.5 + 2.4 + wM * 0.5;
          addInfillBlock(rx + px * offDist * side, rz + pz * offDist * side, wM, dM, levels * 3.2, Math.floor(seed * 17) % 6, s.yaw);
        }
      }
    }
  }

  // 3) 沿真實人行道精準排列台灣街景物件（多面體低模行道樹、彎臂路燈、水泥電線桿、路邊機車、變電箱）
  const isClearProp = (x, z) => {
    const d0 = Math.hypot(x, z);
    if (d0 < 6 || d0 > 155) return false;
    const pLat = refLat - z / METERS_PER_DEG_LAT;
    const pLng = refLng + x / (METERS_PER_DEG_LAT * cosLat);
    for (let k = 0; k < buildingColliders.length; k++) {
      if (isPointInsideCollider(pLat, pLng, buildingColliders[k])) return false;
    }
    return !isNearAnyRoadXZ(x, z, 0.35);
  };

  for (let i = 0; i < lastRoadSegments.length; i++) {
    const s = lastRoadSegments[i];
    if (s.len < 10) continue;
    const nx = s.dx / s.len, nz = s.dz / s.len;
    const px = nz, pz = -nx;
    const stepM = 15.5;
    const nSteps = Math.min(12, Math.floor(s.len / stepM));
    for (let k = 0; k < nSteps; k++) {
      const distAlong = (k + 0.45) * stepM;
      const bx = s.x1 + nx * distAlong;
      const bz = s.z1 + nz * distAlong;
      for (const side of [-1, 1]) {
        const curbOff = s.roadW * 0.5 + 1.25;
        const ox = bx + px * curbOff * side;
        const oz = bz + pz * curbOff * side;
        if (!isClearProp(ox, oz)) continue;
        const r = hashSeed(ox * 0.13 + side, oz * 0.13);
        const faceRoadYaw = Math.atan2(-px * side, -pz * side);

        if (r < 0.38 && treePositions.length < 150) {
          treePositions.push({ x: ox, z: oz, sc: 0.85 + (r / 0.38) * 0.38, yaw: r * Math.PI * 2 });
        } else if (r < 0.56 && lampPositions.length < 110) {
          lampPositions.push({ x: ox, z: oz, yaw: faceRoadYaw });
        } else if (r < 0.70 && polePositions.length < 85) {
          polePositions.push({ x: ox, z: oz, yaw: s.yaw });
        } else if (r < 0.86 && scooterPositions.length < 80) {
          scooterPositions.push({ x: ox - px * 0.35 * side, z: oz - pz * 0.35 * side, yaw: s.yaw + (r > 0.78 ? Math.PI : 0), colIdx: Math.floor(r * 100) % 4 });
        } else if (utilBoxPositions.length < 48) {
          utilBoxPositions.push({ x: ox + px * 0.25 * side, z: oz + pz * 0.25 * side, yaw: faceRoadYaw });
        }
      }
    }
  }

  // 空地／公園綠化補樹（確保非道路空曠區也有自然樹叢）
  const stepDeg = 0.00022;
  const baseLatI = Math.floor(refLat / stepDeg);
  const baseLngI = Math.floor(refLng / stepDeg);
  for (let di = -4; di <= 4 && treePositions.length < 185; di++) {
    for (let dj = -4; dj <= 4 && treePositions.length < 185; dj++) {
      const pLat = (baseLatI + di + 0.5) * stepDeg;
      const pLng = (baseLngI + dj + 0.5) * stepDeg;
      const loc = latLngToLocalXZ(pLat, pLng, refLat, refLng);
      const r = hashSeed(pLat, pLng);
      if (r < 0.36 && isClearProp(loc.x, loc.z) && !isNearAnyRoadXZ(loc.x, loc.z, 2.8)) {
        treePositions.push({ x: loc.x, z: loc.z, sc: 0.9 + r * 0.5, yaw: r * 12 });
      }
    }
  }

  const dummy = new THREE.Object3D();

  // A) 多面體低模行道樹（對齊圖三：圓柱樹幹＋3 團錯落十二面體啞光橄欖綠樹冠！）
  if (treePositions.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.4, 6); trunkGeo._pcOwned = true;
    const blobGeo = new THREE.DodecahedronGeometry(1.18, 0); blobGeo._pcOwned = true;
    const trunks = new THREE.InstancedMesh(trunkGeo, getVoxelMaterial(0x5c4028, { roughness: 0.92, metalness: 0.03 }), treePositions.length);
    const leafMain = new THREE.InstancedMesh(blobGeo, getVoxelMaterial(isNight ? 0x1c4a2e : 0x557038, { roughness: 0.88, metalness: 0.02 }), treePositions.length * 2);
    const leafAccent = new THREE.InstancedMesh(blobGeo, getVoxelMaterial(isNight ? 0x245a38 : 0x6c8747, { roughness: 0.86, metalness: 0.02 }), treePositions.length);
    treePositions.forEach((p, idx) => {
      const sc = p.sc || 1;
      dummy.rotation.set(0, p.yaw || 0, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.position.set(p.x, 1.2 * sc, p.z);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);

      // 下層主樹冠
      dummy.position.set(p.x + Math.cos(p.yaw) * 0.35 * sc, 2.95 * sc, p.z + Math.sin(p.yaw) * 0.35 * sc);
      dummy.scale.set(1.05 * sc, 0.95 * sc, 1.02 * sc);
      dummy.updateMatrix();
      leafMain.setMatrixAt(idx * 2, dummy.matrix);

      // 側邊第二團樹冠
      dummy.position.set(p.x - Math.cos(p.yaw) * 0.45 * sc, 3.25 * sc, p.z - Math.sin(p.yaw) * 0.45 * sc);
      dummy.rotation.set(0.3, (p.yaw || 0) + 1.1, 0.2);
      dummy.scale.set(0.88 * sc, 0.84 * sc, 0.88 * sc);
      dummy.updateMatrix();
      leafMain.setMatrixAt(idx * 2 + 1, dummy.matrix);

      // 頂部淺橄欖綠樹冠（增加陽光受光層次）
      dummy.position.set(p.x, 4.05 * sc, p.z);
      dummy.rotation.set(0.2, (p.yaw || 0) + 2.2, -0.15);
      dummy.scale.set(0.76 * sc, 0.72 * sc, 0.76 * sc);
      dummy.updateMatrix();
      leafAccent.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(trunks, leafMain, leafAccent);
  }

  // B) 彎臂街道路燈（燈桿＋伸臂＋暖白燈頭）
  if (lampPositions.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 5.8, 6); poleGeo._pcOwned = true;
    const armGeo = new THREE.BoxGeometry(0.10, 0.10, 1.25); armGeo._pcOwned = true;
    const bulbGeo = new THREE.BoxGeometry(0.28, 0.12, 0.46); bulbGeo._pcOwned = true;
    const poles = new THREE.InstancedMesh(poleGeo, parapetMat, lampPositions.length);
    const arms = new THREE.InstancedMesh(armGeo, parapetMat, lampPositions.length);
    const bulbMat = isNight
      ? new THREE.MeshBasicMaterial({ color: 0xfef08a })
      : getVoxelMaterial(0xdbeafe, { roughness: 0.3, metalness: 0.2, emissive: 0xfef08a, emissiveIntensity: 0.35 });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPositions.length);
    lampPositions.forEach((p, idx) => {
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 2.9, p.z);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.position.set(p.x + fx * 0.56, 5.75, p.z + fz * 0.56);
      dummy.updateMatrix();
      arms.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + fx * 1.05, 5.66, p.z + fz * 1.05);
      dummy.updateMatrix();
      bulbs.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(poles, arms, bulbs);
  }

  // C) 台灣水泥電線桿（圓柱桿身＋頂端橫擔＋柱上變壓器，不畫空中細電線防鋸齒）
  if (polePositions.length > 0) {
    const pGeo = new THREE.CylinderGeometry(0.13, 0.18, 7.6, 7); pGeo._pcOwned = true;
    const xGeo = new THREE.BoxGeometry(1.75, 0.11, 0.11); xGeo._pcOwned = true;
    const tGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.68, 7); tGeo._pcOwned = true;
    const pMat = getVoxelMaterial(isNight ? 0x4b5563 : 0x7c828a, { roughness: 0.92, metalness: 0.05 });
    const tMat = getVoxelMaterial(0x525a64, { roughness: 0.72, metalness: 0.28 });
    const instP = new THREE.InstancedMesh(pGeo, pMat, polePositions.length);
    const instX = new THREE.InstancedMesh(xGeo, parapetMat, polePositions.length);
    const instT = new THREE.InstancedMesh(tGeo, tMat, polePositions.length);
    polePositions.forEach((p, idx) => {
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 3.8, p.z);
      dummy.updateMatrix();
      instP.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 6.9, p.z);
      dummy.updateMatrix();
      instX.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + Math.cos(p.yaw) * 0.34, 5.7, p.z - Math.sin(p.yaw) * 0.34);
      dummy.updateMatrix();
      instT.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instP, instX, instT);
  }

  // D) 台灣街頭路邊停放機車（對齊圖三人行道速克達輪廓：車身＋黑色坐墊＋斜面板＋前後輪）
  if (scooterPositions.length > 0) {
    const bodyGeo = new THREE.BoxGeometry(0.54, 0.42, 1.48); bodyGeo._pcOwned = true;
    const frontGeo = new THREE.BoxGeometry(0.46, 0.74, 0.28); frontGeo._pcOwned = true;
    const seatGeo = new THREE.BoxGeometry(0.46, 0.14, 0.74); seatGeo._pcOwned = true;
    const scBodyMat = getVoxelMaterial(isNight ? 0x64748b : 0xb8bec6, { roughness: 0.62, metalness: 0.22 });
    const scDarkMat = getVoxelMaterial(0x1f252e, { roughness: 0.85, metalness: 0.1 });
    const instB = new THREE.InstancedMesh(bodyGeo, scBodyMat, scooterPositions.length);
    const instF = new THREE.InstancedMesh(frontGeo, scBodyMat, scooterPositions.length);
    const instS = new THREE.InstancedMesh(seatGeo, scDarkMat, scooterPositions.length);
    scooterPositions.forEach((p, idx) => {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 0.42, p.z);
      dummy.updateMatrix();
      instB.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + fx * 0.56, 0.72, p.z + fz * 0.56);
      dummy.updateMatrix();
      instF.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x - fx * 0.20, 0.68, p.z - fz * 0.20);
      dummy.updateMatrix();
      instS.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instB, instF, instS);
  }

  // E) 街頭綠色台電變電箱
  if (utilBoxPositions.length > 0) {
    const uGeo = new THREE.BoxGeometry(1.15, 1.38, 0.82); uGeo._pcOwned = true;
    const uMat = getVoxelMaterial(isNight ? 0x1e4635 : 0x3b6e52, { roughness: 0.78, metalness: 0.18 });
    const instU = new THREE.InstancedMesh(uGeo, uMat, utilBoxPositions.length);
    utilBoxPositions.forEach((p, idx) => {
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 0.80, p.z);
      dummy.updateMatrix();
      instU.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instU);
  }

  // F) 建築外牆 3D 冷氣室外機（米白外殼＋深灰風扇格柵，重現圖三台灣公寓外牆特徵）
  if (acUnitPositions.length > 0) {
    const acGeo = new THREE.BoxGeometry(0.86, 0.58, 0.36); acGeo._pcOwned = true;
    const fanGeo = new THREE.CylinderGeometry(0.20, 0.20, 0.05, 8); fanGeo._pcOwned = true;
    fanGeo.rotateX(Math.PI * 0.5);
    const acMat = getVoxelMaterial(isNight ? 0x7c838c : 0xcbd0d6, { roughness: 0.72, metalness: 0.15 });
    const fanMat = getVoxelMaterial(0x1f262e, { roughness: 0.85, metalness: 0.2 });
    const instAc = new THREE.InstancedMesh(acGeo, acMat, acUnitPositions.length);
    const instFan = new THREE.InstancedMesh(fanGeo, fanMat, acUnitPositions.length);
    acUnitPositions.forEach((p, idx) => {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, p.y, p.z);
      dummy.updateMatrix();
      instAc.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + fx * 0.18 - fz * 0.14, p.y, p.z + fz * 0.18 + fx * 0.14);
      dummy.updateMatrix();
      instFan.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instAc, instFan);
  }

  // G) 一樓店面斜式遮雨棚
  if (awningPositions.length > 0) {
    const awGeo = new THREE.BoxGeometry(1, 0.10, 1.05); awGeo._pcOwned = true;
    const awMat = getVoxelMaterial(isNight ? 0x6b2c25 : 0x9e4234, { roughness: 0.82, metalness: 0.06 });
    const instAw = new THREE.InstancedMesh(awGeo, awMat, awningPositions.length);
    awningPositions.forEach((p, idx) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0.26, p.yaw, 0);
      dummy.scale.set(p.len, 1, 1);
      dummy.updateMatrix();
      instAw.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instAw);
  }

  // H) 頂樓不鏽鋼水塔與樓梯間小屋（讓大樓剪影更接近真實台灣天際線）
  if (roofTankPositions.length > 0) {
    const tankGeo = new THREE.CylinderGeometry(0.68, 0.68, 1.55, 8); tankGeo._pcOwned = true;
    const tanks = new THREE.InstancedMesh(tankGeo, getVoxelMaterial(0xcbd5e1, { roughness: 0.35, metalness: 0.68 }), roofTankPositions.length);
    roofTankPositions.forEach((p, idx) => {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, p.y + 0.82, p.z);
      dummy.updateMatrix();
      tanks.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(tanks);
  }

  if (roofHousePositions.length > 0) {
    const rhGeo = new THREE.BoxGeometry(1, 1, 1); rhGeo._pcOwned = true;
    const instRh = new THREE.InstancedMesh(rhGeo, roofHouseMat, roofHousePositions.length);
    roofHousePositions.forEach((p, idx) => {
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(p.x, p.y + p.h * 0.5, p.z);
      dummy.scale.set(p.w, p.h, p.d);
      dummy.updateMatrix();
      instRh.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instRh);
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

// ── 精準多邊形貼牆滑動碰撞＋自動防卡牆脫困（高空飛行自動豁免，絕不再發生卡在牆邊無法動彈）──
export function resolvePcMovementCollision(curLat, curLng, nextLat, nextLng, altM = 0) {
  if (altM > 3.5 || buildingColliders.length === 0) return { lat: nextLat, lng: nextLng, collided: false };

  const findHit = (lt, lg) => {
    for (let i = 0; i < buildingColliders.length; i++) {
      if (isPointInsideCollider(lt, lg, buildingColliders[i])) return buildingColliders[i];
    }
    return null;
  };

  // 若當前位置因 OSM 建物剛載入或高速擦邊已落在建物多邊形內：一律放行往外脫困並溫和推出，杜絕卡死！
  const curTrap = findHit(curLat, curLng);
  if (curTrap) {
    const nextHit = findHit(nextLat, nextLng);
    if (!nextHit) return { lat: nextLat, lng: nextLng, collided: false };
    const curD = Math.hypot(curLat - curTrap.cLat, curLng - curTrap.cLng);
    const nxtD = Math.hypot(nextLat - curTrap.cLat, nextLng - curTrap.cLng);
    if (nxtD >= curD) return { lat: nextLat, lng: nextLng, collided: false };
    // 沿建物中心向外推動 0.8m 協助脫離
    const dLat = curLat - curTrap.cLat;
    const dLng = curLng - curTrap.cLng;
    const norm = Math.hypot(dLat, dLng) || 1e-6;
    const pushDeg = 0.000008;
    return { lat: curLat + (dLat / norm) * pushDeg, lng: curLng + (dLng / norm) * pushDeg, collided: false };
  }

  if (!findHit(nextLat, nextLng)) return { lat: nextLat, lng: nextLng, collided: false };
  if (!findHit(nextLat, curLng)) return { lat: nextLat, lng: curLng, collided: true };
  if (!findHit(curLat, nextLng)) return { lat: curLat, lng: nextLng, collided: true };
  // 雙軸貼角時嘗試 50% 滑動量，避免斜牆直角卡死
  const midLat = curLat + (nextLat - curLat) * 0.4;
  const midLng = curLng + (nextLng - curLng) * 0.4;
  if (!findHit(midLat, curLng)) return { lat: midLat, lng: curLng, collided: true };
  if (!findHit(curLat, midLng)) return { lat: curLat, lng: midLng, collided: true };
  return { lat: curLat, lng: curLng, collided: true };
}

// ── 保守精準多邊形建物視線遮蔽（LOS Ray-Blocking，含建築高度判定）──
export function isLineOfSightBlockedByBuilding3D(lat1, lng1, alt1, lat2, lng2, alt2) {
  if (buildingColliders.length === 0) return false;
  const steps = 10;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lt = lat1 + (lat2 - lat1) * t;
    const lg = lng1 + (lng2 - lng1) * t;
    const al = alt1 + (alt2 - alt1) * t;
    for (let k = 0; k < buildingColliders.length; k++) {
      const c = buildingColliders[k];
      if (al < c.topM && isPointInsideCollider(lt, lg, c)) {
        return true;
      }
    }
  }
  return false;
}

export function clearPcVirtualWorld3D() {
  if (tileLayerGroup) clearGroupChildren(tileLayerGroup);
  if (roadLayerGroup) clearGroupChildren(roadLayerGroup);
  if (bldgLayerGroup) clearGroupChildren(bldgLayerGroup);
  if (propLayerGroup) clearGroupChildren(propLayerGroup);
  buildingColliders = [];
  lastRoadSegments = [];
  originLat = null;
  originLng = null;
  lastBuildSig = "";
}
