// ==========================================================
// GLOBAL AR HUNT V12 - PC 1:1 虛擬真實世界 3D 街道建築引擎 (pc_world_3d.js)
// 1. 記憶體防崩潰與高效能渲染：
//    - 道路共用快取材質＋幾何 UV 烘焙（零重複 Texture.clone()）、建築共用材質池、LRU 40 張高空圖磚上限
//    - clearGroupChildren 遞迴清理群組／InstancedMesh／陣列材質，高速飛行 850ms 重建節流，杜絕長時間遊玩分頁閃退
// 2. 道路品質修正：
//    - 移除路面突兀圓盤 (capMesh)、導入 polygonOffset＋分層 Y 高度杜絕路口破圖閃爍
//    - 道路與 OSM 建物多邊形裁切／避讓，避免地下道或支路直接插進房子裡面
// 3. 1:1 台灣重要地標與語意建築：
//    - 內建台北車站、台北 101、中正紀念堂、總統府、高雄 85 大樓 1:1 專屬建築模型
//    - 依 OSM 語意標籤自動呈現高層玻璃帷幕大樓、車站拱頂雨棚、宮廟／古蹟斜瓦屋頂、醫院停機坪、體育館巨蛋屋頂
// 4. 匯出 PC 建物碰撞查詢與推出函式 (isPointInsidePcBuilding3D / pushOutOfPcBuildings3D) 供敵軍 AI 與生成使用
// ==========================================================
import { THREE, isScene3DReady, getScene3D, getVoxelMaterial, geoToWorldPos } from "./scene3d.js?v=12.0";
import {
  getCachedBuildings, getCachedRoads, refreshNearbyBuildings,
  subscribeBuildingsUpdated, getBuildingLoadMeta,
} from "./buildings.js?v=12.0";
import { getCurrentWeatherState, applyWeatherToScene3D } from "./weather_sky.js?v=12.0";
import { FALLBACK_PARKS, getOsmSites, isPointInPolygon } from "./parks_data.js?v=12.0";
import { OPEN_ZOMBIE_CLEAR_SITES } from "./zombie_sites_data.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const EYE_HEIGHT_M = 1.55;
const TILE_CONCURRENCY_MAX = 4;
const TILE_CACHE_DB = "ar_hunt_pc_tiles_v12_v4";
const TILE_CACHE_STORE = "tiles";
const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TILE_LRU_MAX = 40;
const FLOATING_ORIGIN_RESET_M = 200;
const REBUILD_MIN_INTERVAL_MS = 850;

// 免 API Key 之穩定公開圖磚來源（主站 OSM 標準圖磚，備援 OSM HOT 街道圖磚）
export const TILE_SOURCE_CONFIG = {
  primary: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  fallback: (z, x, y) => `https://a.tile.openstreetmap.fr/hot/${z}/${x}/${y}.png`,
};

let pcWorldRoot = null;
let horizonApronMesh = null;
let tileLayerGroup = null;
let parkLayerGroup = null;
let bldgLayerGroup = null;
let roadLayerGroup = null;
let propLayerGroup = null;

let originLat = null;
let originLng = null;
let lastBuildSig = "";
let lastNightBucket = -1;
let lastBldgAutoFetchMs = 0;
let lastWorldRebuildMs = 0;
let pendingAsyncRebuild = false;

subscribeBuildingsUpdated(() => {
  pendingAsyncRebuild = true;
});

// 簡化建築碰撞資料快取（含精準多邊形與中心點，用於精準貼牆滑動、敵軍防穿牆與 LOS 判定）
let buildingColliders = []; // [{ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, topM }]
let activeParksMeta = []; // [{ lat, lng, radiusM, ring, minLat, maxLat, minLng, maxLng }]

// ==========================================================
// 1. 共用快取貼圖與材質池（杜絕每次重建重複 new Material / Texture.clone 造成 WebGL 爆記憶體）
// ==========================================================
const facadeTexCache = new Map();
const facadeMatCache = new Map();
const roadMatCache = new Map();
const specialMatCache = new Map();
const parkMatCache = new Map();
let cachedCrosswalkMat = null;
let cachedNightBulbMat = null;

function getTaiwanFacadeTexture(styleIdx, isNight) {
  const key = `v3_${styleIdx}_${isNight ? "n" : "d"}`;
  if (facadeTexCache.has(key)) return facadeTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d");

  const palettes = [
    { wall: "#9aa0a6", band: "#7c838a", trim: "#626970", shutter: "#464d56", awning: "#b45309", frame: "#2c343d" },
    { wall: "#b5a695", band: "#968776", trim: "#75685b", shutter: "#4b4a48", awning: "#991b1b", frame: "#312e2b" },
    { wall: "#6c8194", band: "#56697a", trim: "#415261", shutter: "#374151", awning: "#1d4ed8", frame: "#1e293b" },
    { wall: "#8b949e", band: "#707982", trim: "#555e67", shutter: "#3f464e", awning: "#0f766e", frame: "#232a32" },
    { wall: "#a88f7d", band: "#8c7464", trim: "#6e5a4d", shutter: "#44403c", awning: "#c2410c", frame: "#2d2622" },
    { wall: "#bab5ac", band: "#9d978e", trim: "#7e7971", shutter: "#4b5563", awning: "#b91c1c", frame: "#2b3036" },
  ];
  const pal = palettes[Math.abs(styleIdx) % palettes.length];

  g.fillStyle = pal.wall;
  g.fillRect(0, 0, 256, 512);
  for (let y = 0; y < 512; y += 16) {
    g.fillStyle = (y % 32 === 0) ? "rgba(255,255,255,0.035)" : "rgba(15,23,42,0.04)";
    g.fillRect(0, y, 256, 16);
  }

  // 一樓騎樓店面與鐵捲門
  const gfY = 404;
  g.fillStyle = pal.trim;
  g.fillRect(0, gfY - 8, 256, 10);
  g.fillStyle = "#262b33";
  g.fillRect(0, gfY + 2, 256, 106);

  g.fillStyle = pal.band;
  g.fillRect(0, gfY, 18, 108);
  g.fillRect(238, gfY, 18, 108);
  g.fillRect(122, gfY, 14, 108);

  g.fillStyle = pal.shutter;
  g.fillRect(22, gfY + 10, 94, 98);
  g.fillStyle = "rgba(15,23,42,0.34)";
  for (let sy = gfY + 16; sy < 510; sy += 7) g.fillRect(22, sy, 94, 2);
  g.fillStyle = "rgba(255,255,255,0.08)";
  for (let sy = gfY + 19; sy < 510; sy += 7) g.fillRect(22, sy, 94, 1);

  g.fillStyle = "#18212c";
  g.fillRect(140, gfY + 10, 94, 98);
  g.fillStyle = isNight ? "rgba(245, 200, 120, 0.42)" : "rgba(56, 72, 92, 0.72)";
  g.fillRect(146, gfY + 16, 42, 68);
  g.fillRect(194, gfY + 16, 34, 86);
  g.fillStyle = "#2d3748";
  g.fillRect(189, gfY + 12, 4, 94);

  g.fillStyle = "#d6d3cd";
  g.fillRect(18, gfY - 22, 106, 15);
  g.fillStyle = pal.awning;
  g.fillRect(136, gfY - 22, 104, 15);
  g.fillStyle = "rgba(255,255,255,0.28)";
  g.fillRect(140, gfY - 19, 96, 4);

  g.fillStyle = pal.trim;
  g.fillRect(0, 0, 256, 14);
  g.fillStyle = "rgba(15,23,42,0.22)";
  g.fillRect(0, 14, 256, 4);

  for (let floorIdx = 0; floorIdx < 4; floorIdx++) {
    const fy = 20 + floorIdx * 96;
    g.fillStyle = pal.band;
    g.fillRect(0, fy + 68, 256, 22);
    g.fillStyle = "rgba(15,23,42,0.26)";
    g.fillRect(0, fy + 90, 256, 6);
    g.fillStyle = "rgba(255,255,255,0.12)";
    g.fillRect(0, fy + 68, 256, 3);

    if ((floorIdx + styleIdx) % 2 === 0) {
      g.fillStyle = pal.trim;
      g.fillRect(8, fy + 58, 240, 4);
      g.fillStyle = "rgba(15,23,42,0.25)";
      for (let rx = 14; rx < 246; rx += 14) g.fillRect(rx, fy + 62, 3, 6);
    }

    for (let col = 0; col < 3; col++) {
      const wx = 16 + col * 80;
      const wy = fy + 10;
      const ww = 60;
      const wh = 46;
      g.fillStyle = pal.frame;
      g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
      const seed = (floorIdx * 11 + col * 7 + styleIdx * 5) % 9;
      const lit = isNight ? (seed < 5) : (seed < 2);
      if (lit) {
        const grad = g.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, isNight ? "#fbbf24" : "#d4a86a");
        grad.addColorStop(1, isNight ? "#d97706" : "#9c7a50");
        g.fillStyle = grad;
      } else {
        const grad = g.createLinearGradient(wx, wy, wx, wy + wh);
        grad.addColorStop(0, isNight ? "#16202e" : "#2e3d4f");
        grad.addColorStop(1, isNight ? "#0f1722" : "#1d2733");
        g.fillStyle = grad;
      }
      g.fillRect(wx, wy, ww, wh);
      g.fillStyle = pal.frame;
      g.fillRect(wx + Math.floor(ww * 0.5) - 2, wy, 4, wh);
      g.fillRect(wx, wy + Math.floor(wh * 0.52) - 1, ww, 3);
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

function getTaiwanFacadeMaterial(styleIdx, isNight) {
  const idx = Math.abs(styleIdx) % 6;
  const key = `fac_${idx}_${isNight ? "n" : "d"}`;
  if (facadeMatCache.has(key)) return facadeMatCache.get(key);
  const mat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(idx, isNight) });
  facadeMatCache.set(key, mat);
  return mat;
}

// ── 語意特殊建築立面（玻璃帷幕商辦大樓 / 現代車站大廳 / 醫院白牆 / 古蹟紅磚宮廟）──
function getSpecialFacadeMaterial(kind, isNight) {
  const key = `${kind}_${isNight ? "n" : "d"}`;
  if (specialMatCache.has(key)) return specialMatCache.get(key);

  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 512;
  const g = c.getContext("2d");

  if (kind === "glass_tower") {
    g.fillStyle = isNight ? "#122130" : "#3b566e";
    g.fillRect(0, 0, 256, 512);
    for (let row = 0; row < 8; row++) {
      const y = row * 64;
      g.fillStyle = isNight ? "#0b1520" : "#223446";
      g.fillRect(0, y, 256, 12);
      for (let col = 0; col < 4; col++) {
        const x = col * 64 + 4;
        const lit = isNight ? (((row * 7 + col * 11) % 7) < 3) : (((row + col) % 5) === 0);
        g.fillStyle = lit
          ? (isNight ? "#f5c874" : "#8fb3cc")
          : (isNight ? "#1b2e42" : "#567896");
        g.fillRect(x, y + 14, 56, 46);
        if (!isNight) {
          g.fillStyle = "rgba(226,240,255,0.16)";
          g.fillRect(x + 3, y + 17, 22, 18);
        }
      }
    }
  } else if (kind === "station") {
    g.fillStyle = isNight ? "#3c434d" : "#c4bcb0";
    g.fillRect(0, 0, 256, 512);
    // 底部大片明亮落地玻璃大廳
    g.fillStyle = isNight ? "#e0b35e" : "#5d7e99";
    g.fillRect(10, 320, 236, 180);
    g.fillStyle = "#26303d";
    for (let x = 10; x <= 246; x += 38) g.fillRect(x, 320, 6, 182);
    g.fillRect(10, 380, 236, 6);
    g.fillRect(10, 444, 236, 6);
    // 上層石材拱窗與簷口
    g.fillStyle = isNight ? "#1e3a5f" : "#1d4ed8";
    g.fillRect(0, 294, 256, 18);
    for (let row = 0; row < 3; row++) {
      const y = 32 + row * 82;
      for (let col = 0; col < 3; col++) {
        const x = 18 + col * 80;
        g.fillStyle = isNight ? "#d8a956" : "#2e4054";
        g.fillRect(x, y, 54, 52);
        g.fillStyle = "#4b5563";
        g.fillRect(x + 25, y, 4, 52);
      }
    }
  } else if (kind === "temple") {
    g.fillStyle = isNight ? "#59221f" : "#9c332b";
    g.fillRect(0, 0, 256, 512);
    g.fillStyle = isNight ? "#7a5b28" : "#c99a3e";
    g.fillRect(0, 0, 256, 26);
    g.fillRect(0, 240, 256, 18);
    g.fillStyle = isNight ? "#332a24" : "#d8cfc2";
    g.fillRect(0, 370, 256, 142);
    // 朱紅宮柱與雕花窗
    for (let col = 0; col < 4; col++) {
      g.fillStyle = isNight ? "#6e1f1c" : "#b82d25";
      g.fillRect(10 + col * 66, 260, 16, 252);
    }
    for (let col = 0; col < 3; col++) {
      g.fillStyle = isNight ? "#eab308" : "#2f2520";
      g.fillRect(36 + col * 66, 100, 38, 80);
    }
  } else if (kind === "hospital") {
    g.fillStyle = isNight ? "#6e7a86" : "#dce3ea";
    g.fillRect(0, 0, 256, 512);
    g.fillStyle = isNight ? "#1e4b66" : "#2b7cb3";
    g.fillRect(0, 388, 256, 20);
    for (let row = 0; row < 5; row++) {
      const y = 26 + row * 70;
      for (let col = 0; col < 4; col++) {
        g.fillStyle = isNight ? ((row + col) % 2 === 0 ? "#cbd5e1" : "#1e2e3d") : "#36546b";
        g.fillRect(14 + col * 60, y, 44, 38);
      }
    }
  } else {
    // stadium / arena
    g.fillStyle = isNight ? "#3b424d" : "#9aa3ad";
    g.fillRect(0, 0, 256, 512);
    for (let x = 0; x < 256; x += 32) {
      g.fillStyle = isNight ? "#222933" : "#6c7682";
      g.fillRect(x, 0, 8, 512);
    }
    g.fillStyle = isNight ? "#60a5fa" : "#2f4860";
    g.fillRect(0, 190, 256, 72);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshLambertMaterial({ map: tex });
  specialMatCache.set(key, mat);
  return mat;
}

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

const asphaltTexCache = new Map();
function getAsphaltRoadTexture(hasCenterline, isWide, isNight) {
  const key = `${hasCenterline ? 1 : 0}_${isWide ? 1 : 0}_${isNight ? "n" : "d"}`;
  if (asphaltTexCache.has(key)) return asphaltTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = isNight ? "#1a1f27" : "#2e343c";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = isNight ? "rgba(0,0,0,0.20)" : "rgba(15,23,42,0.14)";
  g.fillRect(40, 0, 46, 256);
  g.fillRect(170, 0, 46, 256);
  for (let i = 0; i < 260; i++) {
    const px = (i * 53) % 256;
    const py = (i * 97) % 256;
    g.fillStyle = (i % 3 === 0) ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.13)";
    g.fillRect(px, py, 3, 3);
  }
  g.fillStyle = isNight ? "rgba(226,232,240,0.68)" : "rgba(235,240,245,0.86)";
  g.fillRect(10, 0, 5, 256);
  g.fillRect(241, 0, 5, 256);
  if (hasCenterline) {
    g.fillStyle = isNight ? "#c88a1e" : "#eab308";
    g.fillRect(122, 0, 4, 256);
    g.fillRect(130, 0, 4, 256);
  } else {
    g.fillStyle = isNight ? "rgba(226,232,240,0.58)" : "rgba(241,245,249,0.72)";
    for (let y = 12; y < 256; y += 52) g.fillRect(126, y, 4, 26);
  }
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

// 共用道路材質（搭配 polygonOffset 杜絕十字路口重疊破圖閃爍，零 Texture.clone）
function getAsphaltRoadMaterial(hasCenterline, isWide, isNight) {
  const key = `${hasCenterline ? 1 : 0}_${isWide ? 1 : 0}_${isNight ? "n" : "d"}`;
  if (roadMatCache.has(key)) return roadMatCache.get(key);
  const mat = new THREE.MeshLambertMaterial({
    map: getAsphaltRoadTexture(hasCenterline, isWide, isNight),
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  roadMatCache.set(key, mat);
  return mat;
}

let crosswalkTex = null;
function getCrosswalkMaterial() {
  if (cachedCrosswalkMat) return cachedCrosswalkMat;
  if (!crosswalkTex) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const g = c.getContext("2d");
    g.clearRect(0, 0, 256, 64);
    g.fillStyle = "rgba(235,240,245,0.90)";
    for (let x = 14; x < 242; x += 28) g.fillRect(x, 6, 15, 52);
    crosswalkTex = new THREE.CanvasTexture(c);
    crosswalkTex.colorSpace = THREE.SRGBColorSpace;
  }
  cachedCrosswalkMat = new THREE.MeshBasicMaterial({
    map: crosswalkTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  return cachedCrosswalkMat;
}

function getNightBulbMaterial() {
  if (!cachedNightBulbMat) {
    cachedNightBulbMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  }
  return cachedNightBulbMat;
}

// ==========================================================
// 2. IndexedDB 高空圖磚快取＋LRU 40 張上限
// ==========================================================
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

function pruneTileTexLru() {
  if (tileTexMap.size <= TILE_LRU_MAX) return;
  const entries = Array.from(tileTexMap.entries()).sort((a, b) => (a[1].lastUsed || 0) - (b[1].lastUsed || 0));
  const removeCount = tileTexMap.size - TILE_LRU_MAX;
  for (let i = 0; i < removeCount; i++) {
    const [k, rec] = entries[i];
    if (rec?.tex) {
      try { rec.tex.dispose(); } catch (_) {}
    }
    tileTexMap.delete(k);
  }
}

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
    rec.lastUsed = Date.now();
    if (mat && !mat._disposed) { mat.map = tex; mat.needsUpdate = true; }
    pruneTileTexLru();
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

    const apronGeo = new THREE.PlaneGeometry(1800, 1800);
    apronGeo.rotateX(-Math.PI * 0.5);
    const apronMat = new THREE.MeshLambertMaterial({ map: getUrbanBaseTexture(false) });
    horizonApronMesh = new THREE.Mesh(apronGeo, apronMat);
    horizonApronMesh.position.set(0, -0.04, 0);

    tileLayerGroup = new THREE.Group();
    parkLayerGroup = new THREE.Group();
    roadLayerGroup = new THREE.Group();
    bldgLayerGroup = new THREE.Group();
    propLayerGroup = new THREE.Group();
    pcWorldRoot.add(horizonApronMesh, tileLayerGroup, parkLayerGroup, roadLayerGroup, bldgLayerGroup, propLayerGroup);
    worldRoot.add(pcWorldRoot);
  }
  return true;
}

// ── 公園專屬材質池（草坪／石板步道／噴水池水面／涼亭瓦頂）──
function getParkMaterial(kind, isNight) {
  const key = `pk_${kind}_${isNight ? "n" : "d"}`;
  if (parkMatCache.has(key)) return parkMatCache.get(key);

  if (kind === "grass") {
    const c = document.createElement("canvas");
    c.width = 256; c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = isNight ? "#1f3d28" : "#4f8c45";
    g.fillRect(0, 0, 256, 256);
    // 割草條紋與草地層次
    g.fillStyle = isNight ? "rgba(42,84,52,0.34)" : "rgba(105,168,84,0.34)";
    for (let x = 0; x < 256; x += 32) g.fillRect(x, 0, 16, 256);
    for (let i = 0; i < 420; i++) {
      const px = (i * 73) % 256;
      const py = (i * 137) % 256;
      g.fillStyle = i % 3 === 0
        ? (isNight ? "rgba(20,48,28,0.45)" : "rgba(56,112,50,0.36)")
        : (isNight ? "rgba(62,110,66,0.28)" : "rgba(148,198,108,0.32)");
      g.fillRect(px, py, 3, 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshLambertMaterial({
      map: tex,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    parkMatCache.set(key, mat);
    return mat;
  }

  if (kind === "path") {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = isNight ? "#5c5a52" : "#cec4ad";
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = isNight ? "rgba(32,34,36,0.45)" : "rgba(130,118,96,0.38)";
    g.lineWidth = 2;
    for (let y = 0; y < 128; y += 32) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(128, y); g.stroke();
      const off = (y / 32) % 2 === 0 ? 0 : 16;
      for (let x = off; x < 128; x += 32) {
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y + 32); g.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshLambertMaterial({
      map: tex,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    parkMatCache.set(key, mat);
    return mat;
  }

  if (kind === "water") {
    const mat = new THREE.MeshStandardMaterial({
      color: isNight ? 0x0e4f63 : 0x22b8cf,
      roughness: 0.22,
      metalness: 0.12,
      transparent: true,
      opacity: 0.88,
    });
    parkMatCache.set(key, mat);
    return mat;
  }

  const mat = getVoxelMaterial(isNight ? 0x64748b : 0xbdb7aa, { roughness: 0.88, metalness: 0.04 });
  parkMatCache.set(key, mat);
  return mat;
}

function isPointInActivePark(lat, lng, padM = 4) {
  if (activeParksMeta.length === 0) return false;
  const padDeg = padM / METERS_PER_DEG_LAT;
  for (let i = 0; i < activeParksMeta.length; i++) {
    const pk = activeParksMeta[i];
    if (lat < pk.minLat - padDeg || lat > pk.maxLat + padDeg || lng < pk.minLng - padDeg || lng > pk.maxLng + padDeg) {
      continue;
    }
    if (Array.isArray(pk.ring) && pk.ring.length >= 3) {
      if (isPointInPolygon(lat, lng, pk.ring)) return true;
    } else if (distMeters(lat, lng, pk.lat, pk.lng) <= pk.radiusM + padM) {
      return true;
    }
  }
  return false;
}

function rebuildParks3D(refLat, refLng, isNight) {
  if (!parkLayerGroup) return;
  clearGroupChildren(parkLayerGroup);
  activeParksMeta = [];

  const cosLat = Math.max(0.25, Math.cos((refLat * Math.PI) / 180));
  const rawSources = [
    ...(Array.isArray(OPEN_ZOMBIE_CLEAR_SITES) ? OPEN_ZOMBIE_CLEAR_SITES : []),
    ...(Array.isArray(FALLBACK_PARKS) ? FALLBACK_PARKS : []),
    ...(typeof getOsmSites === "function" ? (getOsmSites() || []) : []),
  ];

  const picked = [];
  for (let i = 0; i < rawSources.length; i++) {
    const s = rawSources[i];
    if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
    const radM = clamp(Number(s.radiusM || s.radius || 58), 26, 220);
    const d = distMeters(refLat, refLng, s.lat, s.lng);
    if (d > radM + 260) continue;
    const ring = Array.isArray(s.polygon) && s.polygon.length >= 3 ? s.polygon : null;
    const dupIdx = picked.findIndex((p) => distMeters(p.lat, p.lng, s.lat, s.lng) < 55);
    if (dupIdx >= 0) {
      if (ring && !picked[dupIdx].ring) {
        picked[dupIdx] = { lat: s.lat, lng: s.lng, radiusM: radM, ring, name: s.name || "" };
      }
      continue;
    }
    picked.push({ lat: s.lat, lng: s.lng, radiusM: radM, ring, name: s.name || "" });
    if (picked.length >= 12) break;
  }

  if (picked.length === 0) return;

  const grassMat = getParkMaterial("grass", isNight);
  const pathMat = getParkMaterial("path", isNight);
  const curbMat = getVoxelMaterial(isNight ? 0x5c6470 : 0xc2bcb0, { roughness: 0.9, metalness: 0.04 });
  const stoneMat = getVoxelMaterial(isNight ? 0x646c78 : 0xd6d1c7, { roughness: 0.84, metalness: 0.05 });
  const waterMat = getParkMaterial("water", isNight);
  const jetMat = new THREE.MeshBasicMaterial({ color: isNight ? 0x7dd3fc : 0xe0f7fa, transparent: true, opacity: 0.65 });
  jetMat._pcOwned = true;
  const gazeboPillarMat = getVoxelMaterial(isNight ? 0x6b221b : 0x9b3124, { roughness: 0.72, metalness: 0.08 });
  const gazeboRoofMat = getVoxelMaterial(isNight ? 0x7a2b1c : 0xb54328, { roughness: 0.76, metalness: 0.08 });
  const gazeboFloorMat = getVoxelMaterial(isNight ? 0x52565e : 0xb8b0a0, { roughness: 0.88, metalness: 0.04 });

  const parkTreeSpots = [];
  const parkBenchSpots = [];
  const parkLampSpots = [];
  const parkShrubSpots = [];
  const dummy = new THREE.Object3D();

  const toLocalXZ = (lt, lg) => [
    (lg - refLng) * METERS_PER_DEG_LAT * cosLat,
    -(lt - refLat) * METERS_PER_DEG_LAT,
  ];

  picked.forEach((pk, pkIdx) => {
    const [cx, cz] = toLocalXZ(pk.lat, pk.lng);
    let minLat = pk.lat - pk.radiusM / METERS_PER_DEG_LAT;
    let maxLat = pk.lat + pk.radiusM / METERS_PER_DEG_LAT;
    let minLng = pk.lng - pk.radiusM / (METERS_PER_DEG_LAT * cosLat);
    let maxLng = pk.lng + pk.radiusM / (METERS_PER_DEG_LAT * cosLat);

    let localPts = [];
    if (pk.ring && pk.ring.length >= 3) {
      minLat = Infinity; maxLat = -Infinity; minLng = Infinity; maxLng = -Infinity;
      const step = Math.max(1, Math.floor(pk.ring.length / 42));
      for (let i = 0; i < pk.ring.length; i += step) {
        const pt = pk.ring[i];
        const lt = Array.isArray(pt) ? pt[0] : pt.lat;
        const lg = Array.isArray(pt) ? pt[1] : pt.lng;
        if (!Number.isFinite(lt) || !Number.isFinite(lg)) continue;
        if (lt < minLat) minLat = lt; if (lt > maxLat) maxLat = lt;
        if (lg < minLng) minLng = lg; if (lg > maxLng) maxLng = lg;
        localPts.push(toLocalXZ(lt, lg));
      }
    }

    const effR = pk.ring && localPts.length >= 3
      ? clamp(Math.min(maxLat - minLat, (maxLng - minLng) * cosLat) * METERS_PER_DEG_LAT * 0.45, 24, 130)
      : clamp(pk.radiusM, 26, 120);

    if (localPts.length < 3) {
      const segs = 18;
      localPts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const wobble = 0.92 + 0.14 * Math.sin(a * 3 + pkIdx * 1.7);
        localPts.push([cx + Math.cos(a) * effR * wobble, cz + Math.sin(a) * effR * wobble]);
      }
    }

    activeParksMeta.push({ lat: pk.lat, lng: pk.lng, radiusM: effR, ring: pk.ring, minLat, maxLat, minLng, maxLng });

    // 1) 綠地草坪多邊形（修正 UV 比例以 14m 磚鋪，草地自然清晰無拉伸）
    try {
      const shape = new THREE.Shape();
      shape.moveTo(localPts[0][0], -localPts[0][1]);
      for (let i = 1; i < localPts.length; i++) {
        shape.lineTo(localPts[i][0], -localPts[i][1]);
      }
      shape.closePath();
      const lawnGeo = new THREE.ShapeGeometry(shape);
      const posAttr = lawnGeo.attributes.position;
      const uvArr = new Float32Array(posAttr.count * 2);
      for (let i = 0; i < posAttr.count; i++) {
        uvArr[i * 2] = posAttr.getX(i) / 14;
        uvArr[i * 2 + 1] = posAttr.getY(i) / 14;
      }
      lawnGeo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
      lawnGeo.rotateX(-Math.PI * 0.5);
      lawnGeo._pcOwned = true;
      const lawnMesh = new THREE.Mesh(lawnGeo, grassMat);
      lawnMesh.position.y = 0.055;
      parkLayerGroup.add(lawnMesh);
    } catch (_) {}

    // 2) 公園外緣矮花崗岩緣石
    for (let i = 0; i < localPts.length; i++) {
      const p1 = localPts[i];
      const p2 = localPts[(i + 1) % localPts.length];
      const dx = p2[0] - p1[0], dz = p2[1] - p1[1];
      const segLen = Math.hypot(dx, dz);
      if (segLen < 2.2) continue;
      const curbGeo = new THREE.BoxGeometry(0.42, 0.28, segLen);
      curbGeo._pcOwned = true;
      const curb = new THREE.Mesh(curbGeo, curbMat);
      curb.position.set((p1[0] + p2[0]) * 0.5, 0.14, (p1[1] + p2[1]) * 0.5);
      curb.rotation.y = Math.atan2(dx, dz);
      parkLayerGroup.add(curb);
    }

    // 3) 中央圓形石板廣場＋十字透水磚步道＋環形慢跑道
    const plazaR = clamp(effR * 0.22, 7.2, 15.5);
    const plazaGeo = new THREE.CircleGeometry(plazaR, 24);
    plazaGeo.rotateX(-Math.PI * 0.5);
    plazaGeo._pcOwned = true;
    const plazaMesh = new THREE.Mesh(plazaGeo, pathMat);
    plazaMesh.position.set(cx, 0.082, cz);
    parkLayerGroup.add(plazaMesh);

    const walkLen = clamp(effR * 1.48, 28, 130);
    const walkW = clamp(effR * 0.075, 2.8, 4.4);
    for (let wi = 0; wi < 2; wi++) {
      const wGeo = new THREE.PlaneGeometry(walkW, walkLen);
      const uv = wGeo.attributes.uv;
      for (let ui = 0; ui < uv.count; ui++) {
        uv.setXY(ui, uv.getX(ui) * (walkW / 3), uv.getY(ui) * (walkLen / 3));
      }
      wGeo.rotateX(-Math.PI * 0.5);
      wGeo._pcOwned = true;
      const wMesh = new THREE.Mesh(wGeo, pathMat);
      wMesh.position.set(cx, 0.080, cz);
      wMesh.rotation.y = wi * Math.PI * 0.5 + (pkIdx % 3) * 0.22;
      parkLayerGroup.add(wMesh);
    }

    // 環形景觀步道
    if (effR >= 36) {
      const loopR = effR * 0.62;
      const ringGeo = new THREE.RingGeometry(loopR - 1.35, loopR + 1.35, 32);
      ringGeo.rotateX(-Math.PI * 0.5);
      ringGeo._pcOwned = true;
      const ringMesh = new THREE.Mesh(ringGeo, pathMat);
      ringMesh.position.set(cx, 0.078, cz);
      parkLayerGroup.add(ringMesh);
    }

    // 4) 中央花崗岩雙層噴水池
    if (effR >= 30) {
      const fGroup = new THREE.Group();
      fGroup.position.set(cx, 0, cz);
      const outerGeo = new THREE.CylinderGeometry(3.6, 3.9, 0.62, 12); outerGeo._pcOwned = true;
      const waterGeo = new THREE.CylinderGeometry(3.15, 3.15, 0.14, 12); waterGeo._pcOwned = true;
      const colGeo = new THREE.CylinderGeometry(0.52, 0.72, 1.9, 8); colGeo._pcOwned = true;
      const bowlGeo = new THREE.CylinderGeometry(1.55, 0.75, 0.42, 10); bowlGeo._pcOwned = true;
      const jetGeo = new THREE.CylinderGeometry(0.14, 0.34, 1.85, 8); jetGeo._pcOwned = true;

      const mOuter = new THREE.Mesh(outerGeo, stoneMat); mOuter.position.y = 0.32;
      const mWater = new THREE.Mesh(waterGeo, waterMat); mWater.position.y = 0.58;
      const mCol = new THREE.Mesh(colGeo, stoneMat); mCol.position.y = 1.25;
      const mBowl = new THREE.Mesh(bowlGeo, stoneMat); mBowl.position.y = 2.05;
      const mJet = new THREE.Mesh(jetGeo, jetMat); mJet.position.y = 3.05;
      fGroup.add(mOuter, mWater, mCol, mBowl, mJet);
      parkLayerGroup.add(fGroup);
    }

    // 5) 傳統台灣公園四角紅瓦涼亭（1~2 座）
    const gazeboCount = effR >= 65 ? 2 : 1;
    const baseRot = (pkIdx % 3) * 0.22;
    for (let gi = 0; gi < gazeboCount; gi++) {
      const gAng = baseRot + Math.PI * 0.25 + gi * Math.PI;
      const gDist = clamp(effR * 0.42, 14, 38);
      const gx = cx + Math.cos(gAng) * gDist;
      const gz = cz + Math.sin(gAng) * gDist;
      const gzGroup = new THREE.Group();
      gzGroup.position.set(gx, 0, gz);
      gzGroup.rotation.y = gAng;

      const deckGeo = new THREE.BoxGeometry(4.6, 0.32, 4.6); deckGeo._pcOwned = true;
      const deck = new THREE.Mesh(deckGeo, gazeboFloorMat); deck.position.y = 0.16;
      gzGroup.add(deck);

      const pilGeo = new THREE.CylinderGeometry(0.16, 0.18, 3.05, 6); pilGeo._pcOwned = true;
      [[-1.85, -1.85], [1.85, -1.85], [1.85, 1.85], [-1.85, 1.85]].forEach(([px, pz]) => {
        const pil = new THREE.Mesh(pilGeo, gazeboPillarMat);
        pil.position.set(px, 1.72, pz);
        gzGroup.add(pil);
      });

      const beamGeo = new THREE.BoxGeometry(4.3, 0.24, 4.3); beamGeo._pcOwned = true;
      const beam = new THREE.Mesh(beamGeo, gazeboPillarMat); beam.position.y = 3.22;
      const roofGeo = new THREE.ConeGeometry(4.1, 1.65, 4); roofGeo._pcOwned = true;
      const roof = new THREE.Mesh(roofGeo, gazeboRoofMat);
      roof.position.y = 4.10;
      roof.rotation.y = Math.PI * 0.25;
      const capGeo = new THREE.SphereGeometry(0.22, 6, 6); capGeo._pcOwned = true;
      const cap = new THREE.Mesh(capGeo, gazeboPillarMat); cap.position.y = 4.96;
      gzGroup.add(beam, roof, cap);
      parkLayerGroup.add(gzGroup);
    }

    // 6) 蒐集公園長椅、公園庭園矮燈、花叢與多層次喬木點位（避開廣場與涼亭）
    const benchR = plazaR + 1.35;
    for (let bi = 0; bi < 6; bi++) {
      const a = baseRot + (bi / 6) * Math.PI * 2 + 0.35;
      parkBenchSpots.push({ x: cx + Math.cos(a) * benchR, z: cz + Math.sin(a) * benchR, yaw: -a + Math.PI * 0.5 });
      if (parkLampSpots.length < 96) {
        parkLampSpots.push({ x: cx + Math.cos(a + 0.25) * (benchR + 0.9), z: cz + Math.sin(a + 0.25) * (benchR + 0.9) });
      }
    }
    // 沿步道擺放長椅、矮燈與花叢
    for (let wi = 0; wi < 4; wi++) {
      const a = baseRot + wi * Math.PI * 0.5;
      const dx = Math.sin(a), dz = Math.cos(a);
      const px = dz, pz = -dx;
      for (let dist = plazaR + 9; dist < effR * 0.78; dist += 16) {
        const bx = cx + dx * dist + px * (walkW * 0.5 + 1.45);
        const bz = cz + dz * dist + pz * (walkW * 0.5 + 1.45);
        if (parkBenchSpots.length < 88) parkBenchSpots.push({ x: bx, z: bz, yaw: a + Math.PI * 0.5 });
        if (parkLampSpots.length < 96) {
          parkLampSpots.push({ x: cx + dx * dist - px * (walkW * 0.5 + 1.25), z: cz + dz * dist - pz * (walkW * 0.5 + 1.25) });
        }
        if (parkShrubSpots.length < 180) {
          parkShrubSpots.push({ x: bx + dx * 2.2, z: bz + dz * 2.2, scale: 0.9 + ((dist * 7) % 5) * 0.14 });
        }
      }
    }

    // 喬木群自然散布於草坪（排除中央廣場與步道中軸）
    const treeCount = clamp(Math.round(effR * 0.65), 14, 48);
    for (let ti = 0; ti < treeCount && parkTreeSpots.length < 220; ti++) {
      const s1 = hashSeed(pk.lat * 1000 + ti * 3.1, pk.lng * 1000 + pkIdx * 11.7);
      const s2 = hashSeed(pk.lat * 1000 + ti * 7.3, pk.lng * 1000 + ti * 2.9);
      const ang = s1 * Math.PI * 2;
      const r = plazaR + 5.5 + Math.sqrt(s2) * Math.max(8, effR * 0.82 - plazaR - 5.5);
      const tx = cx + Math.cos(ang) * r;
      const tz = cz + Math.sin(ang) * r;
      // 避開十字步道
      const relAng = Math.abs(((ang - baseRot) % (Math.PI * 0.5) + Math.PI * 0.5) % (Math.PI * 0.5));
      const perpDist = Math.min(Math.sin(relAng), Math.cos(relAng)) * r;
      if (perpDist < walkW * 0.72 + 1.4) continue;
      // 避開涼亭
      const gDist = clamp(effR * 0.42, 14, 38);
      let hitGazebo = false;
      for (let gi = 0; gi < gazeboCount; gi++) {
        const ga = baseRot + Math.PI * 0.25 + gi * Math.PI;
        if (Math.hypot(tx - (cx + Math.cos(ga) * gDist), tz - (cz + Math.sin(ga) * gDist)) < 6.5) {
          hitGazebo = true; break;
        }
      }
      if (hitGazebo) continue;
      const tLat = refLat - tz / METERS_PER_DEG_LAT;
      const tLng = refLng + tx / (METERS_PER_DEG_LAT * cosLat);
      if (pk.ring && !isPointInPolygon(tLat, tLng, pk.ring)) continue;
      parkTreeSpots.push({ x: tx, z: tz, scale: 0.88 + s1 * 0.62, variant: ti % 3 });
      if (ti % 2 === 0 && parkShrubSpots.length < 180) {
        parkShrubSpots.push({ x: tx + 1.8, z: tz - 1.3, scale: 0.8 + s2 * 0.55 });
      }
    }
  });

  // A) 多層次公園大樹 InstancedMesh（樹幹＋雙層翠綠樹冠）
  if (parkTreeSpots.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.22, 0.36, 2.8, 6); trunkGeo._pcOwned = true;
    const crownLoGeo = new THREE.DodecahedronGeometry(2.15, 0); crownLoGeo._pcOwned = true;
    const crownHiGeo = new THREE.DodecahedronGeometry(1.52, 0); crownHiGeo._pcOwned = true;
    const trunkMat = getVoxelMaterial(isNight ? 0x3b2a1c : 0x6b4c32, { roughness: 0.94, metalness: 0.02 });
    const crownLoMat = getVoxelMaterial(isNight ? 0x1b4528 : 0x357a3c, { roughness: 0.86, metalness: 0.02 });
    const crownHiMat = getVoxelMaterial(isNight ? 0x265e34 : 0x52a349, { roughness: 0.84, metalness: 0.02 });

    const instT = new THREE.InstancedMesh(trunkGeo, trunkMat, parkTreeSpots.length);
    const instCL = new THREE.InstancedMesh(crownLoGeo, crownLoMat, parkTreeSpots.length);
    const instCH = new THREE.InstancedMesh(crownHiGeo, crownHiMat, parkTreeSpots.length);
    parkTreeSpots.forEach((p, idx) => {
      const sc = p.scale;
      dummy.rotation.set(0, idx * 1.13, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.position.set(p.x, 1.4 * sc, p.z);
      dummy.updateMatrix();
      instT.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 3.6 * sc, p.z);
      dummy.scale.set(sc * 1.05, sc * 0.82, sc * 1.05);
      dummy.updateMatrix();
      instCL.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + 0.35 * sc, 5.0 * sc, p.z - 0.28 * sc);
      dummy.scale.set(sc * 0.95, sc * 0.86, sc * 0.95);
      dummy.updateMatrix();
      instCH.setMatrixAt(idx, dummy.matrix);
    });
    parkLayerGroup.add(instT, instCL, instCH);
  }

  // B) 公園木條長椅 InstancedMesh
  if (parkBenchSpots.length > 0) {
    const seatGeo = new THREE.BoxGeometry(1.85, 0.12, 0.56); seatGeo._pcOwned = true;
    const backGeo = new THREE.BoxGeometry(1.85, 0.44, 0.10); backGeo._pcOwned = true;
    const legGeo = new THREE.BoxGeometry(1.65, 0.44, 0.48); legGeo._pcOwned = true;
    const woodMat = getVoxelMaterial(isNight ? 0x5c3a21 : 0xa36434, { roughness: 0.85, metalness: 0.04 });
    const ironMat = getVoxelMaterial(0x1f2937, { roughness: 0.65, metalness: 0.45 });
    const instSeat = new THREE.InstancedMesh(seatGeo, woodMat, parkBenchSpots.length);
    const instBack = new THREE.InstancedMesh(backGeo, woodMat, parkBenchSpots.length);
    const instLeg = new THREE.InstancedMesh(legGeo, ironMat, parkBenchSpots.length);
    parkBenchSpots.forEach((p, idx) => {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 0.48, p.z);
      dummy.updateMatrix();
      instSeat.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x - fx * 0.24, 0.76, p.z - fz * 0.24);
      dummy.updateMatrix();
      instBack.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 0.24, p.z);
      dummy.updateMatrix();
      instLeg.setMatrixAt(idx, dummy.matrix);
    });
    parkLayerGroup.add(instSeat, instBack, instLeg);
  }

  // C) 公園庭園矮燈 InstancedMesh
  if (parkLampSpots.length > 0) {
    const postGeo = new THREE.CylinderGeometry(0.08, 0.11, 2.65, 6); postGeo._pcOwned = true;
    const bulbGeo = new THREE.SphereGeometry(0.22, 6, 6); bulbGeo._pcOwned = true;
    const postMat = getVoxelMaterial(0x1e293b, { roughness: 0.6, metalness: 0.5 });
    const bulbMat = isNight
      ? new THREE.MeshBasicMaterial({ color: 0xffe49e })
      : getVoxelMaterial(0xf1f5f9, { roughness: 0.35, metalness: 0.1 });
    if (isNight) bulbMat._pcOwned = true;
    const instPost = new THREE.InstancedMesh(postGeo, postMat, parkLampSpots.length);
    const instBulb = new THREE.InstancedMesh(bulbGeo, bulbMat, parkLampSpots.length);
    parkLampSpots.forEach((p, idx) => {
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 1.35, p.z);
      dummy.updateMatrix();
      instPost.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 2.75, p.z);
      dummy.updateMatrix();
      instBulb.setMatrixAt(idx, dummy.matrix);
    });
    parkLayerGroup.add(instPost, instBulb);
  }

  // D) 花叢灌木 InstancedMesh
  if (parkShrubSpots.length > 0) {
    const bushGeo = new THREE.DodecahedronGeometry(0.72, 0); bushGeo._pcOwned = true;
    const flowerGeo = new THREE.BoxGeometry(0.32, 0.22, 0.32); flowerGeo._pcOwned = true;
    const bushMat = getVoxelMaterial(isNight ? 0x164226 : 0x2f7d3a, { roughness: 0.9, metalness: 0.02 });
    const flowerMat = getVoxelMaterial(isNight ? 0x9d4edd : 0xf472b6, { roughness: 0.72, metalness: 0.02 });
    const instBush = new THREE.InstancedMesh(bushGeo, bushMat, parkShrubSpots.length);
    const instFlower = new THREE.InstancedMesh(flowerGeo, flowerMat, parkShrubSpots.length);
    parkShrubSpots.forEach((p, idx) => {
      const sc = p.scale || 1;
      dummy.rotation.set(0, idx * 0.8, 0);
      dummy.scale.set(sc * 1.15, sc * 0.75, sc * 1.15);
      dummy.position.set(p.x, 0.44 * sc, p.z);
      dummy.updateMatrix();
      instBush.setMatrixAt(idx, dummy.matrix);

      dummy.scale.set(sc * 0.9, sc * 0.9, sc * 0.9);
      dummy.position.set(p.x + 0.18, 0.76 * sc, p.z - 0.14);
      dummy.updateMatrix();
      instFlower.setMatrixAt(idx, dummy.matrix);
    });
    parkLayerGroup.add(instBush, instFlower);
  }
}

// ── 遞迴徹底釋放 Geometry / InstancedMesh / Material Array（防止顯存外洩閃退）──
function disposeObjectDeep(obj) {
  if (!obj) return;
  if (Array.isArray(obj.children) && obj.children.length > 0) {
    for (let i = obj.children.length - 1; i >= 0; i--) {
      disposeObjectDeep(obj.children[i]);
    }
  }
  if (obj.isInstancedMesh && typeof obj.dispose === "function") {
    try { obj.dispose(); } catch (_) {}
  }
  if (obj.geometry && obj.geometry._pcOwned) {
    try { obj.geometry.dispose(); } catch (_) {}
  }
  const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
  for (let i = 0; i < mats.length; i++) {
    const m = mats[i];
    if (m && m._pcOwned) {
      m._disposed = true;
      if (m.map && m.map._pcOwned) {
        try { m.map.dispose(); } catch (_) {}
      }
      try { m.dispose(); } catch (_) {}
    }
  }
}

function clearGroupChildren(grp) {
  if (!grp) return;
  while (grp.children.length > 0) {
    const ch = grp.children[0];
    grp.remove(ch);
    disposeObjectDeep(ch);
  }
}

function latLngToLocalXZ(lat, lng, refLat, refLng) {
  const cosLat = Math.cos((refLat * Math.PI) / 180);
  const dx = (lng - refLng) * METERS_PER_DEG_LAT * cosLat;
  const dz = -(lat - refLat) * METERS_PER_DEG_LAT;
  return { x: dx, z: dz };
}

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

  // 鎖定穩定縮放層級：地面採 Zoom 17（3×3，單格約 300m）、高空 >28m 切換 Zoom 15，避免 Zoom 19 404 與高併發限流
  const now = Date.now();
  const isHighAlt = altitudeM > 28;
  const z = isHighAlt ? 15 : 17;
  const rad = 1;
  const center = latLngToTileXY(refLat, refLng, z);
  const tileTint = isNight ? 0x3b4656 : 0x7c8590;
  const tileY = isHighAlt ? -0.18 : -0.022;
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
      if (rec) rec.lastUsed = now;
      const mat = new THREE.MeshLambertMaterial({
        map: rec?.tex || getUrbanBaseTexture(isNight),
        color: tileTint,
      });
      mat._pcOwned = true;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((nw.x + se.x) * 0.5, tileY, (nw.z + se.z) * 0.5);
      tileLayerGroup.add(mesh);

      if (!rec || (rec.state === "err" && now >= (rec.nextTryAt || 0))) {
        rec = rec || { tex: null, state: "pending", failCount: 0, nextTryAt: 0, lastUsed: now };
        rec.state = "pending";
        rec.lastUsed = now;
        tileTexMap.set(key, rec);
        tileQueue.push({ key, z, x: tx, y: ty, mat });
      }
    }
  }
  pumpTileQueue();
}

// ==========================================================
// 3. 1:1 台灣重要地標專屬 3D 建築群（車站／101／中正紀念堂／總統府／85 大樓）
// ==========================================================
const FAMOUS_LANDMARKS = [
  { id: "taipei_main_station", name: "台北車站", lat: 25.0478, lng: 121.5170, wM: 124, dM: 94, hM: 34, radiusM: 82 },
  { id: "taipei_101", name: "台北 101", lat: 25.03396, lng: 121.56447, wM: 54, dM: 54, hM: 220, radiusM: 48 },
  { id: "cks_memorial", name: "中正紀念堂", lat: 25.03467, lng: 121.52183, wM: 64, dM: 64, hM: 58, radiusM: 56 },
  { id: "presidential_office", name: "總統府", lat: 25.0400, lng: 121.5119, wM: 112, dM: 68, hM: 60, radiusM: 76 },
  { id: "kaohsiung_85", name: "高雄 85 大樓", lat: 22.6115, lng: 120.3002, wM: 56, dM: 44, hM: 185, radiusM: 46 },
];

function addLmBox(parent, w, h, d, color, pos, opts = {}, rot = null) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo._pcOwned = true;
  const mat = opts.customMat || getVoxelMaterial(color, opts);
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  parent.add(m);
  return m;
}

function addLmCyl(parent, rTop, rBot, h, segs, color, pos, opts = {}) {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  geo._pcOwned = true;
  const mat = getVoxelMaterial(color, opts);
  const m = new THREE.Mesh(geo, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  parent.add(m);
  return m;
}

function buildFamousLandmarkMesh(lm, loc, isNight) {
  const grp = new THREE.Group();
  grp.position.set(loc.x, 0, loc.z);
  const stationMat = getSpecialFacadeMaterial("station", isNight);
  const glassMat = getSpecialFacadeMaterial("glass_tower", isNight);

  if (lm.id === "taipei_main_station") {
    // 台北車站：砂岩迴廊柱列＋四面大片入口拱門＋雙層重檐傳統紅褐瓦宮殿大屋頂
    const stoneCol = isNight ? 0x6b675f : 0xc7bfb2;
    const darkStone = isNight ? 0x45423d : 0x8f887d;
    const roofCol = isNight ? 0x5c2b22 : 0x9b4433;
    const trimCol = isNight ? 0x7c5a2c : 0xc89a4a;
    const hallGlow = isNight ? { color: 0xf6c970, emissive: 0xd97706, emissiveIntensity: 0.75 } : { color: 0x3b5978, roughness: 0.35 };

    // 1F~6F 主量體＋四面玻璃大廳入口
    addLmBox(grp, 114, 21.5, 84, stoneCol, [0, 10.75, 0], { customMat: stationMat });
    addLmBox(grp, 120, 1.4, 90, darkStone, [0, 0.7, 0]);
    // 四面入口玻璃大廳（東／西／南／北門）
    addLmBox(grp, 34, 11, 86, hallGlow.color, [0, 6.2, 0], hallGlow);
    addLmBox(grp, 116, 11, 28, hallGlow.color, [0, 6.2, 0], hallGlow);
    // 外圍經典立體柱廊（南北各 10 根、東西各 7 根）
    for (let i = -4; i <= 4; i++) {
      addLmBox(grp, 2.2, 20.5, 2.2, stoneCol, [i * 12.5, 10.8, 43.2]);
      addLmBox(grp, 2.2, 20.5, 2.2, stoneCol, [i * 12.5, 10.8, -43.2]);
    }
    for (let j = -3; j <= 3; j++) {
      addLmBox(grp, 2.2, 20.5, 2.2, stoneCol, [58.2, 10.8, j * 12]);
      addLmBox(grp, 2.2, 20.5, 2.2, stoneCol, [-58.2, 10.8, j * 12]);
    }
    // 經典雙層重檐傳統廡殿頂（下檐＋採光高窗層＋上檐坡頂＋屋脊）
    addLmBox(grp, 124, 2.6, 94, roofCol, [0, 22.8, 0], { roughness: 0.78 });
    addLmBox(grp, 126, 0.9, 96, trimCol, [0, 21.6, 0], { roughness: 0.65 });
    addLmBox(grp, 96, 4.6, 66, stoneCol, [0, 26.2, 0], { roughness: 0.8 });
    addLmBox(grp, 106, 2.8, 76, roofCol, [0, 29.6, 0], { roughness: 0.75 });
    addLmBox(grp, 82, 2.8, 52, roofCol, [0, 32.1, 0], { roughness: 0.74 });
    addLmBox(grp, 58, 1.8, 28, roofCol, [0, 34.1, 0], { roughness: 0.72 });
    addLmBox(grp, 52, 1.4, 3.2, trimCol, [0, 35.4, 0], { roughness: 0.6 });
  } else if (lm.id === "taipei_101") {
    // 台北 101：梯形基座＋8 節倒梯形青綠玻璃竹節塔身＋頂部通訊尖塔
    const tealGlass = isNight ? 0x164e5a : 0x2f7d86;
    const frameCol = isNight ? 0x233845 : 0x4b6b7a;
    const goldAccent = isNight ? 0xd4a348 : 0xb88b3a;

    // 底部梯形裙樓基座 (0 ~ 36m)
    addLmCyl(grp, 25, 31, 36, 4, frameCol, [0, 18, 0], { roughness: 0.5, metalness: 0.25 });
    // 旋轉 45° 對齊正方形方向
    grp.children[0].rotation.y = Math.PI * 0.25;
    // 8 節標誌性倒梯形竹節塔身 (每節 18.5m，共 148m)
    for (let seg = 0; seg < 8; seg++) {
      const baseY = 36 + seg * 18.5;
      const tierMesh = addLmCyl(grp, 22.8, 19.2, 18.2, 4, tealGlass, [0, baseY + 9.1, 0], {
        roughness: 0.28, metalness: 0.48, emissive: isNight ? 0x0f3b46 : 0x000000, emissiveIntensity: isNight ? 0.5 : 0,
      });
      tierMesh.rotation.y = Math.PI * 0.25;
      // 每節上緣「如意」祥雲裝飾邊帶
      const rim = addLmBox(grp, 32.5, 1.6, 32.5, goldAccent, [0, baseY + 17.8, 0], { roughness: 0.42, metalness: 0.55 });
      rim.rotation.y = 0;
    }
    // 頂部兩層縮進觀景台＋尖塔天線 (184m ~ 225m)
    addLmBox(grp, 21, 14, 21, frameCol, [0, 191, 0], { customMat: glassMat });
    addLmBox(grp, 12, 12, 12, tealGlass, [0, 204, 0], { roughness: 0.3, metalness: 0.5 });
    addLmCyl(grp, 0.5, 2.2, 26, 8, 0xcbd5e1, [0, 222, 0], { metalness: 0.72, roughness: 0.25 });
  } else if (lm.id === "cks_memorial") {
    // 中正紀念堂：三層白色大理石台基＋潔白堂身＋八角形深寶藍琉璃雙層寶頂＋金頂
    const marble = isNight ? 0x9aa3ad : 0xebeef2;
    const blueRoof = isNight ? 0x16386b : 0x1d4ed8;
    const goldTop = 0xeab308;
    addLmBox(grp, 64, 4.5, 64, marble, [0, 2.25, 0], { roughness: 0.72 });
    addLmBox(grp, 54, 4.5, 54, marble, [0, 6.75, 0], { roughness: 0.72 });
    addLmBox(grp, 42, 22, 42, marble, [0, 20, 0], { roughness: 0.68 });
    // 正面大門暗色門框與階梯
    addLmBox(grp, 14, 14, 43.2, 0x2a2420, [0, 16, 0], { roughness: 0.8 });
    // 八角雙層寶藍琉璃瓦頂
    addLmCyl(grp, 20, 32, 9, 8, blueRoof, [0, 35.5, 0], { roughness: 0.42, metalness: 0.18 });
    addLmCyl(grp, 16, 20, 4.5, 8, marble, [0, 41.8, 0], { roughness: 0.65 });
    addLmCyl(grp, 3.2, 22, 11, 8, blueRoof, [0, 49.2, 0], { roughness: 0.42, metalness: 0.18 });
    addLmCyl(grp, 0.4, 2.4, 5.2, 8, goldTop, [0, 56.8, 0], { roughness: 0.3, metalness: 0.78 });
  } else if (lm.id === "presidential_office") {
    // 總統府：紅白橫紋巴洛克磚造主體＋中央 60m 高塔＋對稱角樓
    const brickRed = isNight ? 0x6b2824 : 0xa63c32;
    const creamBand = isNight ? 0x8f8a82 : 0xe2dcd2;
    const domeCol = isNight ? 0x3b4952 : 0x56717d;
    addLmBox(grp, 108, 19, 64, brickRed, [0, 9.5, 0], { roughness: 0.84 });
    for (let y = 3.5; y <= 17.5; y += 3.5) {
      addLmBox(grp, 109.2, 0.9, 65.2, creamBand, [0, y, 0], { roughness: 0.78 });
    }
    // 兩側角樓
    for (const sx of [-1, 1]) {
      addLmBox(grp, 16, 24, 18, brickRed, [sx * 48, 12, 26], { roughness: 0.82 });
      addLmCyl(grp, 3.5, 7.8, 6.5, 4, domeCol, [sx * 48, 27.2, 26], { roughness: 0.65 });
    }
    // 中央 60m 標誌性高塔
    addLmBox(grp, 18, 48, 18, brickRed, [0, 24, 24], { roughness: 0.8 });
    for (let y = 22; y <= 46; y += 4.5) {
      addLmBox(grp, 18.8, 0.9, 18.8, creamBand, [0, y, 24], { roughness: 0.78 });
    }
    addLmCyl(grp, 1.4, 7.5, 11, 4, domeCol, [0, 53.5, 24], { roughness: 0.55 });
    addLmCyl(grp, 0.25, 0.55, 6, 6, 0xcbd5e1, [0, 61.5, 24], { metalness: 0.7 });
  } else if (lm.id === "kaohsiung_85") {
    // 高雄 85 大樓：左右雙塔柱＋中段挑空連橋（「高」字輪廓）＋中央主塔與尖頂
    const towerCol = isNight ? 0x1e3547 : 0x456982;
    addLmBox(grp, 18, 76, 38, towerCol, [-17, 38, 0], { customMat: glassMat });
    addLmBox(grp, 18, 76, 38, towerCol, [17, 38, 0], { customMat: glassMat });
    addLmBox(grp, 52, 18, 36, towerCol, [0, 82, 0], { customMat: glassMat });
    addLmBox(grp, 30, 72, 30, towerCol, [0, 126, 0], { customMat: glassMat });
    addLmCyl(grp, 1.2, 11, 20, 4, 0x64748b, [0, 172, 0], { metalness: 0.5, roughness: 0.4 });
  }

  return grp;
}

// ==========================================================
// 4. 道路網建置（去除路面圓盤、道路避開建築內部、零 Z-fighting、共用材質）
// ==========================================================
let lastRoadSegments = [];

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
    if (Math.abs(ny) > 0.5) continue;
    const nx = Math.abs(norm.getX(i));
    const faceW = nx > 0.5 ? dM : wM;
    const uOrig = uv.getX(i);
    const vOrig = uv.getY(i);
    uv.setXY(i, uOrig * (faceW / tileW), vOrig * vMax);
  }
  uv.needsUpdate = true;
}

function pointInLocalPolyXZ(x, z, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z;
    const xj = poly[j].x, zj = poly[j].z;
    const intersect = ((zi > z) !== (zj > z))
      && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// 收集本地建物多邊形供道路裁切（確保馬路不會直接插進房子內部）
function buildLocalBldgMasks(refLat, refLng) {
  const masks = [];
  const bldgs = getCachedBuildings?.() || [];
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const d = distMeters(refLat, refLng, b.centerLat ?? ring[0][0], b.centerLng ?? ring[0][1]);
    if (d > 290) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const pts = [];
    for (let k = 0; k < ring.length; k++) {
      const p = latLngToLocalXZ(ring[k][0], ring[k][1], refLat, refLng);
      pts.push(p);
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
    }
    masks.push({ minX, maxX, minZ, maxZ, pts });
  }
  for (let i = 0; i < FAMOUS_LANDMARKS.length; i++) {
    const lm = FAMOUS_LANDMARKS[i];
    if (distMeters(refLat, refLng, lm.lat, lm.lng) > 320) continue;
    const loc = latLngToLocalXZ(lm.lat, lm.lng, refLat, refLng);
    const hw = lm.wM * 0.5, hd = lm.dM * 0.5;
    masks.push({
      minX: loc.x - hw, maxX: loc.x + hw, minZ: loc.z - hd, maxZ: loc.z + hd,
      pts: [
        { x: loc.x - hw, z: loc.z - hd }, { x: loc.x + hw, z: loc.z - hd },
        { x: loc.x + hw, z: loc.z + hd }, { x: loc.x - hw, z: loc.z + hd },
      ],
    });
  }
  return masks;
}

function isPointInAnyLocalMask(x, z, masks) {
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    if (x < m.minX || x > m.maxX || z < m.minZ || z > m.maxZ) continue;
    if (pointInLocalPolyXZ(x, z, m.pts)) return true;
  }
  return false;
}

function rebuildRoads3D(refLat, refLng, isNight) {
  clearGroupChildren(roadLayerGroup);
  lastRoadSegments = [];

  const bldgMasks = buildLocalBldgMasks(refLat, refLng);
  const osmRoads = getCachedRoads?.() || [];
  const segments = [];

  if (osmRoads.length > 0) {
    for (let i = 0; i < osmRoads.length; i++) {
      const r = osmRoads[i];
      if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;
      for (let j = 0; j < r.points.length - 1; j++) {
        let p0 = latLngToLocalXZ(r.points[j][0], r.points[j][1], refLat, refLng);
        let p1 = latLngToLocalXZ(r.points[j + 1][0], r.points[j + 1][1], refLat, refLng);
        const midDist = Math.hypot((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5);
        if (midDist > 265) continue;
        let len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (len < 1.2) continue;

        // 道路與建築多邊形防穿插過濾與端點裁切（避免道路直接插進車站／大樓內部）
        if (bldgMasks.length > 0) {
          const in0 = isPointInAnyLocalMask(p0.x, p0.z, bldgMasks);
          const in1 = isPointInAnyLocalMask(p1.x, p1.z, bldgMasks);
          const inM = isPointInAnyLocalMask((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5, bldgMasks);
          if (inM || (in0 && in1)) continue;
          if (in0 !== in1) {
            // 二分法將插進建築的那一端退回建築外緣並保留 1.4m 人行道間距
            let outPt = in0 ? p1 : p0;
            let inPt = in0 ? p0 : p1;
            let lo = 0, hi = 1;
            for (let step = 0; step < 5; step++) {
              const mid = (lo + hi) * 0.5;
              const tx = outPt.x + (inPt.x - outPt.x) * mid;
              const tz = outPt.z + (inPt.z - outPt.z) * mid;
              if (isPointInAnyLocalMask(tx, tz, bldgMasks)) hi = mid;
              else lo = mid;
            }
            const safeDist = Math.max(0, lo * len - 1.4);
            if (safeDist < 2.5) continue;
            const nx = (inPt.x - outPt.x) / len;
            const nz = (inPt.z - outPt.z) / len;
            const trimmed = { x: outPt.x + nx * safeDist, z: outPt.z + nz * safeDist };
            if (in0) p0 = trimmed; else p1 = trimmed;
            len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
            if (len < 2.0) continue;
          }
        }

        segments.push({
          x1: p0.x, z1: p0.z, x2: p1.x, z2: p1.z,
          widthM: clamp(Number(r.widthM || 8.0), 4.6, 15.0),
          hasCenterline: Boolean(r.hasCenterline),
          isWide: Boolean(r.isWide),
        });
      }
    }
  }

  if (segments.length === 0) {
    const offsets = [-140, -70, 0, 70, 140];
    offsets.forEach((off) => {
      const isMain = off === 0;
      segments.push({ x1: -220, z1: off, x2: 220, z2: off, widthM: isMain ? 12.0 : 8.4, hasCenterline: true, isWide: isMain });
      segments.push({ x1: off, z1: -220, x2: off, z2: 220, widthM: isMain ? 12.0 : 8.4, hasCenterline: true, isWide: isMain });
    });
  }

  const curbMat = getVoxelMaterial(isNight ? 0x3b4454 : 0x8b929a, { roughness: 0.9, metalness: 0.04 });
  const cwMat = getCrosswalkMaterial();
  const barrierPositions = [];

  const maxSegs = Math.min(segments.length, 320);
  for (let i = 0; i < maxSegs; i++) {
    const s = segments[i];
    const dx = s.x2 - s.x1;
    const dz = s.z2 - s.z1;
    const len = Math.hypot(dx, dz);
    if (len < 1.5) continue;
    const midX = (s.x1 + s.x2) * 0.5;
    const midZ = (s.z1 + s.z2) * 0.5;
    const yaw = Math.atan2(dx, dz);
    const roadW = s.widthM;

    lastRoadSegments.push({
      x1: s.x1, z1: s.z1, x2: s.x2, z2: s.z2,
      midX, midZ, len, dx, dz, yaw, roadW,
      hasCenterline: s.hasCenterline,
    });

    // 1) 立體水泥人行道（頂面嚴格鎖定在 y = 0.100m，低於柏油面 0.115m+，杜絕 Z-fighting）
    const swGeo = new THREE.BoxGeometry(roadW + 3.6, 0.14, len + 0.4);
    swGeo._pcOwned = true;
    const swMesh = new THREE.Mesh(swGeo, curbMat);
    swMesh.position.set(midX, 0.03, midZ);
    swMesh.rotation.y = yaw;
    roadLayerGroup.add(swMesh);

    // 2) 深灰瀝青柏油路面（共用材質＋直接寫入 PlaneGeometry UV 重複，零 Texture.clone 記憶體外洩！）
    const rMat = getAsphaltRoadMaterial(s.hasCenterline, s.isWide, isNight);
    const rGeo = new THREE.PlaneGeometry(roadW, len + 0.35);
    const uvAttr = rGeo.attributes.uv;
    const vRep = Math.max(1, len / 14);
    for (let uvi = 0; uvi < uvAttr.count; uvi++) {
      uvAttr.setY(uvi, uvAttr.getY(uvi) * vRep);
    }
    uvAttr.needsUpdate = true;
    rGeo._pcOwned = true;
    rGeo.rotateX(-Math.PI * 0.5);
    const rMesh = new THREE.Mesh(rGeo, rMat);
    // 24 階微高差 (0.115 ~ 0.166m) 搭配 polygonOffset 徹底消除交叉路口閃爍破圖
    rMesh.position.set(midX, 0.115 + (i % 24) * 0.0022, midZ);
    rMesh.rotation.y = yaw;
    roadLayerGroup.add(rMesh);

    // 3) 斑馬線（已徹底移除原本造成馬路上圓盤的 CylinderGeometry capMesh！）
    if (len >= 18 && s.hasCenterline) {
      const nx = dx / len;
      const nz = dz / len;
      const cwDist = Math.min(len * 0.25, roadW * 0.62 + 2.4);
      const cwGeo = new THREE.PlaneGeometry(roadW * 0.88, 2.8);
      cwGeo._pcOwned = true;
      cwGeo.rotateX(-Math.PI * 0.5);
      const cw1 = new THREE.Mesh(cwGeo, cwMat);
      cw1.position.set(s.x1 + nx * cwDist, 0.182, s.z1 + nz * cwDist);
      cw1.rotation.y = yaw;
      roadLayerGroup.add(cw1);
    }

    // 4) 沿主幹道與路口人行道邊緣放置斜角紐澤西水泥護欄
    if (len >= 16 && barrierPositions.length < 56 && (i % 2 === 0)) {
      const perpX = dz / len;
      const perpZ = -dx / len;
      const side = (i % 4 === 0) ? 1 : -1;
      const bx = midX + perpX * (roadW * 0.5 + 0.65) * side;
      const bz = midZ + perpZ * (roadW * 0.5 + 0.65) * side;
      if (Math.hypot(bx, bz) > 8 && Math.hypot(bx, bz) < 165 && !isPointInAnyLocalMask(bx, bz, bldgMasks)) {
        barrierPositions.push({ x: bx, z: bz, yaw });
      }
    }
  }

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
      dummy.position.set(bp.x, 0.27, bp.z);
      dummy.updateMatrix();
      instBase.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(bp.x, 0.70, bp.z);
      dummy.updateMatrix();
      instTop.setMatrixAt(idx, dummy.matrix);
    });
    roadLayerGroup.add(instBase, instTop);
  }
}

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

function isPointInsideCollider(lat, lng, c, marginDeg = 0) {
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  const mLat = marginDeg;
  const mLng = marginDeg / cosLat;
  if (lat < c.minLat - mLat || lat > c.maxLat + mLat || lng < c.minLng - mLng || lng > c.maxLng + mLng) {
    return false;
  }
  if (Array.isArray(c.ring) && c.ring.length >= 3) {
    if (pointInRingLatLng(lat, lng, c.ring)) return true;
    if (marginDeg > 0) {
      const dLat = mLat * 0.7071;
      const dLng = mLng * 0.7071;
      if (pointInRingLatLng(lat + mLat, lng, c.ring)
        || pointInRingLatLng(lat - mLat, lng, c.ring)
        || pointInRingLatLng(lat, lng + mLng, c.ring)
        || pointInRingLatLng(lat, lng - mLng, c.ring)
        || pointInRingLatLng(lat + dLat, lng + dLng, c.ring)
        || pointInRingLatLng(lat + dLat, lng - dLng, c.ring)
        || pointInRingLatLng(lat - dLat, lng + dLng, c.ring)
        || pointInRingLatLng(lat - dLat, lng - dLng, c.ring)) {
        return true;
      }
    }
    return false;
  }
  return true;
}

// ── 依 OSM 語意標籤辨識建築類型（車站／宮廟古蹟／醫院／體育館／玻璃商辦高樓）──
function classifyBuildingArchetype(b, levels) {
  const nm = String(b.name || "");
  const bt = String(b.buildingType || "").toLowerCase();
  const am = String(b.amenity || "").toLowerCase();
  const rw = String(b.railway || "").toLowerCase();
  const tm = String(b.tourism || "").toLowerCase();
  const hs = String(b.historic || "").toLowerCase();
  const ls = String(b.leisure || "").toLowerCase();

  if (rw === "station" || bt === "train_station" || bt === "transportation" || /車站|高鐵|轉運站|捷運站/.test(nm)) {
    return "station";
  }
  if (am === "place_of_worship" || bt === "temple" || bt === "shrine" || hs || tm === "museum" || /宮|廟|寺|神社|紀念館|博物館|古蹟/.test(nm)) {
    return "temple";
  }
  if (am === "hospital" || bt === "hospital" || /醫院|醫學中心/.test(nm)) {
    return "hospital";
  }
  if (ls === "stadium" || bt === "stadium" || bt === "grandstand" || /巨蛋|體育館|棒球場|運動中心/.test(nm)) {
    return "stadium";
  }
  if (levels >= 11 || bt === "office" || bt === "hotel" || bt === "commercial" && levels >= 7) {
    return "glass_tower";
  }
  return "taiwan_default";
}

function rebuildBuildingsAndProps(refLat, refLng, isNight) {
  clearGroupChildren(bldgLayerGroup);
  clearGroupChildren(propLayerGroup);
  buildingColliders = [];

  const bldgs = getCachedBuildings?.() || [];
  const treePositions = [];
  const lampPositions = [];
  const polePositions = [];
  const scooterPositions = [];
  const utilBoxPositions = [];
  const roofTankPositions = [];
  const roofHousePositions = [];
  const acUnitPositions = [];
  const awningPositions = [];
  const balconyPositions = [];

  const roofMat = getVoxelMaterial(isNight ? 0x333c48 : 0x5c646e, { roughness: 0.90, metalness: 0.06 });
  const roofHouseMat = getVoxelMaterial(isNight ? 0x475569 : 0x8b929a, { roughness: 0.88, metalness: 0.06 });
  const parapetMat = getVoxelMaterial(isNight ? 0x3d4652 : 0x565e68, { roughness: 0.84, metalness: 0.14 });
  const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));

  // 0) 優先放置 320m 內的 1:1 台灣代表性地標建築（並記錄覆蓋區避免通用 OSM 擠出重疊破圖）
  const activeLandmarks = [];
  for (let i = 0; i < FAMOUS_LANDMARKS.length; i++) {
    const lm = FAMOUS_LANDMARKS[i];
    if (distMeters(refLat, refLng, lm.lat, lm.lng) > 320) continue;
    const loc = latLngToLocalXZ(lm.lat, lm.lng, refLat, refLng);
    const meshGrp = buildFamousLandmarkMesh(lm, loc, isNight);
    bldgLayerGroup.add(meshGrp);
    activeLandmarks.push(lm);

    const dLat = (lm.dM * 0.5) / METERS_PER_DEG_LAT;
    const dLng = (lm.wM * 0.5) / (METERS_PER_DEG_LAT * cosLat);
    const ring = [
      [lm.lat - dLat, lm.lng - dLng],
      [lm.lat - dLat, lm.lng + dLng],
      [lm.lat + dLat, lm.lng + dLng],
      [lm.lat + dLat, lm.lng - dLng],
    ];
    buildingColliders.push({
      minLat: lm.lat - dLat, maxLat: lm.lat + dLat,
      minLng: lm.lng - dLng, maxLng: lm.lng + dLng,
      cLat: lm.lat, cLng: lm.lng, ring, topM: lm.hM,
    });
  }

  // 1) 渲染 OSM 真實多邊形建築（共用快取材質池＋語意外觀與屋頂特徵）
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const bCenterLat = b.centerLat ?? ring[0][0];
    const bCenterLng = b.centerLng ?? ring[0][1];
    const dist = distMeters(refLat, refLng, bCenterLat, bCenterLng);
    if (dist > 280) continue;

    // 若與 1:1 專屬地標重疊，略過通用方塊擠出
    let overlapsFamous = false;
    for (let li = 0; li < activeLandmarks.length; li++) {
      if (distMeters(bCenterLat, bCenterLng, activeLandmarks[li].lat, activeLandmarks[li].lng) < activeLandmarks[li].radiusM) {
        overlapsFamous = true;
        break;
      }
    }
    if (overlapsFamous) continue;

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
    const levels = clamp(Number(b.levels || (3 + Math.floor(hashSeed(minLat, minLng) * 4))), 2, 36);
    const heightM = Number.isFinite(b.heightM) && b.heightM >= 4 ? clamp(b.heightM, 4, 150) : Math.max(6.4, levels * 3.2);
    buildingColliders.push({ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, topM: heightM });

    const archetype = classifyBuildingArchetype(b, levels);
    const styleIdx = Math.floor(hashSeed(minLat, minLng) * 6);
    const wallMat = archetype === "taiwan_default"
      ? getTaiwanFacadeMaterial(styleIdx, isNight)
      : getSpecialFacadeMaterial(archetype, isNight);

    try {
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: heightM,
        bevelEnabled: false,
        UVGenerator: makeTaiwanExtrudeUvGen(heightM),
      });
      geo._pcOwned = true;
      geo.rotateX(-Math.PI * 0.5);
      const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
      bldgLayerGroup.add(mesh);

      const cLoc = latLngToLocalXZ(cLat, cLng, refLat, refLng);
      const spanX = Math.abs(maxLng - minLng) * METERS_PER_DEG_LAT * cosLat;
      const spanZ = Math.abs(maxLat - minLat) * METERS_PER_DEG_LAT;

      // 語意建築專屬屋頂造型（車站拱頂、宮廟重檐瓦頂、醫院十字標誌、體育館巨蛋、高樓冠頂）
      if (archetype === "station" && spanX >= 8 && spanZ >= 8) {
        const canopyGeo = new THREE.BoxGeometry(clamp(spanX * 0.85, 8, 42), 2.2, clamp(spanZ * 0.85, 8, 42));
        canopyGeo._pcOwned = true;
        const canopyMat = getVoxelMaterial(isNight ? 0x1e3a5f : 0x3b6c9e, { roughness: 0.45, metalness: 0.35 });
        const canopy = new THREE.Mesh(canopyGeo, canopyMat);
        canopy.position.set(cLoc.x, heightM + 1.1, cLoc.z);
        bldgLayerGroup.add(canopy);
      } else if (archetype === "temple" && spanX >= 6 && spanZ >= 6) {
        const rGeo = new THREE.ConeGeometry(clamp(Math.min(spanX, spanZ) * 0.58, 4, 24), 4.8, 4);
        rGeo._pcOwned = true;
        const rMat = getVoxelMaterial(isNight ? 0x6b281e : 0xb3432b, { roughness: 0.65, metalness: 0.1 });
        const rMesh = new THREE.Mesh(rGeo, rMat);
        rMesh.position.set(cLoc.x, heightM + 2.4, cLoc.z);
        rMesh.rotation.y = Math.PI * 0.25;
        bldgLayerGroup.add(rMesh);
      } else if (archetype === "hospital" && spanX >= 8 && spanZ >= 8) {
        const crossMat = getVoxelMaterial(0xdc2626, { roughness: 0.4 });
        const c1Geo = new THREE.BoxGeometry(4.2, 0.25, 1.3); c1Geo._pcOwned = true;
        const c2Geo = new THREE.BoxGeometry(1.3, 0.25, 4.2); c2Geo._pcOwned = true;
        const c1 = new THREE.Mesh(c1Geo, crossMat); c1.position.set(cLoc.x, heightM + 0.18, cLoc.z);
        const c2 = new THREE.Mesh(c2Geo, crossMat); c2.position.set(cLoc.x, heightM + 0.18, cLoc.z);
        bldgLayerGroup.add(c1, c2);
      } else if (archetype === "stadium" && spanX >= 14 && spanZ >= 14) {
        const dGeo = new THREE.CylinderGeometry(clamp(Math.min(spanX, spanZ) * 0.34, 6, 36), clamp(Math.min(spanX, spanZ) * 0.46, 8, 46), 4.2, 12);
        dGeo._pcOwned = true;
        const dMat = getVoxelMaterial(isNight ? 0x475569 : 0xb8c2cc, { roughness: 0.5, metalness: 0.38 });
        const dome = new THREE.Mesh(dGeo, dMat);
        dome.position.set(cLoc.x, heightM + 2.1, cLoc.z);
        bldgLayerGroup.add(dome);
      } else if (dist <= 160 && archetype === "taiwan_default") {
        if (hashSeed(maxLat, maxLng) > 0.28) {
          roofTankPositions.push({ x: cLoc.x + 1.4, y: heightM, z: cLoc.z + 1.1 });
        }
        if (spanX >= 8 && spanZ >= 8 && roofHousePositions.length < 85 && hashSeed(minLat, maxLng) > 0.34) {
          roofHousePositions.push({
            x: cLoc.x - 1.2, y: heightM, z: cLoc.z - 0.8,
            w: clamp(spanX * 0.32, 3.2, 6.4),
            d: clamp(spanZ * 0.32, 3.2, 6.4),
            h: 2.4 + (styleIdx % 2) * 0.6,
          });
        }
      }

      if (dist <= 115 && archetype === "taiwan_default" && localPts.length >= 3) {
        const maxEdges = Math.min(localPts.length, 6);
        for (let e = 0; e < maxEdges; e++) {
          const p0 = localPts[e];
          const p1 = localPts[(e + 1) % localPts.length];
          const edx = p1.x - p0.x, edz = p1.z - p0.z;
          const elen = Math.hypot(edx, edz);
          if (elen < 4.5) continue;
          const mx = (p0.x + p1.x) * 0.5;
          const mz = (p0.z + p1.z) * 0.5;
          let nx = -edz / elen, nz = edx / elen;
          if ((mx - cLoc.x) * nx + (mz - cLoc.z) * nz < 0) { nx = -nx; nz = -nz; }
          const faceYaw = Math.atan2(nx, nz);

          if (acUnitPositions.length < 160 && heightM >= 6.4) {
            const acSeed = hashSeed(mx * 0.1, mz * 0.1);
            if (acSeed > 0.25) {
              acUnitPositions.push({ x: mx + nx * 0.22, y: 4.1, z: mz + nz * 0.22, yaw: faceYaw });
              if (heightM >= 9.6 && acSeed > 0.55) {
                acUnitPositions.push({ x: mx + nx * 0.22 + (edx / elen) * 1.8, y: 7.3, z: mz + nz * 0.22 + (edz / elen) * 1.8, yaw: faceYaw });
              }
            }
          }
          if (awningPositions.length < 85 && elen >= 5.5 && hashSeed(mz * 0.15, mx * 0.15) > 0.42) {
            awningPositions.push({
              x: mx + nx * 0.58, y: 3.15, z: mz + nz * 0.58,
              yaw: faceYaw, len: clamp(elen * 0.52, 3.2, 7.0), colIdx: styleIdx,
            });
          }
          // 立體外推混凝土陽台層板（強化台灣街屋深淺光影與立體輪廓）
          if (balconyPositions.length < 220 && elen >= 5.2 && heightM >= 9.4 && hashSeed(mx * 0.21, mz * 0.19) > 0.36) {
            const bLen = clamp(elen * 0.78, 3.6, 11.5);
            for (let by = 6.2; by <= Math.min(heightM - 2.6, 16.0); by += 3.2) {
              if (balconyPositions.length >= 220) break;
              balconyPositions.push({ x: mx + nx * 0.42, y: by, z: mz + nz * 0.42, yaw: faceYaw, len: bLen });
            }
          }
        }
      }
    } catch (_) {}
  }

  // 2) 稀疏區補間街屋（修正寬度／深度判定避免誤剔除，確保花蓮等非台北區或載入中也保有豐富街屋走廊）
  if (buildingColliders.length < 28) {
    const addInfillBlock = (cx, cz, wM, dM, hM, styleIdx, yaw = 0) => {
      const dOrigin = Math.hypot(cx, cz);
      if (dOrigin < 12 || dOrigin > 215) return false;
      // 修正：以垂直路面的實際半寬 wM*0.5 + 1.5m 檢查，避免長條街屋被誤判壓馬路而全部消失
      if (isNearAnyRoadXZ(cx, cz, Math.min(wM, dM) * 0.48 + 1.35)) return false;
      const bLat = refLat - cz / METERS_PER_DEG_LAT;
      const bLng = refLng + cx / (METERS_PER_DEG_LAT * cosLat);
      if (isPointInActivePark(bLat, bLng, Math.max(wM, dM) * 0.5 + 3)) return false;
      const overlap = buildingColliders.some((c) =>
        bLat >= c.minLat - 0.00009 && bLat <= c.maxLat + 0.00009
        && bLng >= c.minLng - 0.00009 && bLng <= c.maxLng + 0.00009
      );
      if (overlap) return false;

      const boxGeo = new THREE.BoxGeometry(wM, hM, dM);
      boxGeo._pcOwned = true;
      applyBoxFacadeUvs(boxGeo, wM, hM, dM);
      const wallMat = getTaiwanFacadeMaterial(styleIdx, isNight);
      const mesh = new THREE.Mesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat]);
      mesh.position.set(cx, hM * 0.5, cz);
      mesh.rotation.y = yaw;
      bldgLayerGroup.add(mesh);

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

      if (dOrigin <= 155) {
        roofTankPositions.push({ x: cx + 1.2, y: hM, z: cz + 0.8 });
        if (roofHousePositions.length < 110) {
          roofHousePositions.push({ x: cx - 1.0, y: hM, z: cz - 0.6, w: wM * 0.34, d: dM * 0.34, h: 2.3 });
        }
        // 補間街屋也掛上 3D 陽台層板與冷氣機，與 OSM 真實街屋無縫融合
        if (balconyPositions.length < 220 && hM >= 9.4) {
          const faceNx = Math.cos(yaw), faceNz = -Math.sin(yaw);
          const sideSign = (cx * faceNx + cz * faceNz) > 0 ? -1 : 1;
          const bx = cx + faceNx * (hw + 0.38) * sideSign;
          const bz = cz + faceNz * (hw + 0.38) * sideSign;
          const bYaw = Math.atan2(faceNx * sideSign, faceNz * sideSign);
          for (let by = 6.2; by <= Math.min(hM - 2.6, 15.8); by += 3.2) {
            if (balconyPositions.length >= 220) break;
            balconyPositions.push({ x: bx, y: by, z: bz, yaw: bYaw, len: clamp(dM * 0.76, 4.5, 11.0) });
          }
          if (acUnitPositions.length < 160) {
            acUnitPositions.push({ x: bx + faceNx * 0.08 * sideSign, y: 4.1, z: bz + faceNz * 0.08 * sideSign, yaw: bYaw });
          }
        }
      }
      return true;
    };

    // 沿現有道路兩側緊密排布透天與公寓街屋
    for (let i = 0; i < lastRoadSegments.length && buildingColliders.length < 64; i++) {
      const s = lastRoadSegments[i];
      if (s.len < 10) continue;
      const nx = s.dx / s.len, nz = s.dz / s.len;
      const px = nz, pz = -nx;
      const count = Math.max(1, Math.min(6, Math.floor(s.len / 14.5)));
      for (let k = 0; k < count && buildingColliders.length < 64; k++) {
        const frac = (k + 0.5) / count;
        const rx = s.x1 + s.dx * frac;
        const rz = s.z1 + s.dz * frac;
        for (const side of [-1, 1]) {
          const seed = hashSeed(rx * 0.08 + side, rz * 0.08 + k);
          if (seed < 0.14) continue;
          const wM = 10 + Math.floor(seed * 5);
          const dM = 10 + Math.floor(((seed * 13) % 1) * 6);
          const levels = 3 + Math.floor(((seed * 29) % 1) * 5);
          const offDist = s.roadW * 0.5 + 2.8 + wM * 0.5;
          addInfillBlock(rx + px * offDist * side, rz + pz * offDist * side, wM, dM, levels * 3.2, Math.floor(seed * 17) % 6, s.yaw);
        }
      }
    }

    // 若附近道路仍極為稀疏（如剛傳送至郊區），以確定性環狀街區補齊中遠景建築，避免出現一片空地
    if (buildingColliders.length < 24) {
      for (let ringR of [36, 68, 108, 148]) {
        const nSlots = Math.floor(ringR / 5.5);
        for (let si = 0; si < nSlots && buildingColliders.length < 56; si++) {
          const ang = (si / nSlots) * Math.PI * 2 + ringR * 0.07;
          const seed = hashSeed(refLat * 100 + ringR, refLng * 100 + si);
          if (seed < 0.22) continue;
          const cx = Math.cos(ang) * ringR;
          const cz = Math.sin(ang) * ringR;
          const wM = 10 + Math.floor(seed * 6);
          const dM = 10 + Math.floor(((seed * 17) % 1) * 6);
          const levels = 3 + Math.floor(((seed * 31) % 1) * 5);
          addInfillBlock(cx, cz, wM, dM, levels * 3.2, Math.floor(seed * 23) % 6, ang);
        }
      }
    }
  }

  // 2.5) 遠景城市天際線輪廓圈（175m~245m 淡化霧氣剪影大樓，杜絕地平線突然斷成空曠灰線）
  {
    const skylineMat = getVoxelMaterial(isNight ? 0x243247 : 0x6f7c8a, { roughness: 0.94, metalness: 0.04 });
    const skyGeo = new THREE.BoxGeometry(1, 1, 1); skyGeo._pcOwned = true;
    const skylineSlots = [];
    for (let si = 0; si < 24; si++) {
      const ang = (si / 24) * Math.PI * 2;
      const seed = hashSeed(Math.round(refLat * 500) + si, Math.round(refLng * 500) + si * 3);
      const r = 182 + seed * 58;
      const sx = Math.cos(ang) * r;
      const sz = Math.sin(ang) * r;
      if (isNearAnyRoadXZ(sx, sz, 10)) continue;
      skylineSlots.push({
        x: sx, z: sz,
        w: 14 + seed * 16,
        d: 14 + ((seed * 19) % 1) * 14,
        h: 22 + ((seed * 37) % 1) * 34,
        yaw: ang,
      });
    }
    if (skylineSlots.length > 0) {
      const instSky = new THREE.InstancedMesh(skyGeo, skylineMat, skylineSlots.length);
      const skyDummy = new THREE.Object3D();
      skylineSlots.forEach((p, idx) => {
        skyDummy.position.set(p.x, p.h * 0.5, p.z);
        skyDummy.rotation.set(0, p.yaw, 0);
        skyDummy.scale.set(p.w, p.h, p.d);
        skyDummy.updateMatrix();
        instSky.setMatrixAt(idx, skyDummy.matrix);
      });
      bldgLayerGroup.add(instSky);
    }
  }

  // 3) 沿真實人行道排列台灣街景物件（行道樹、彎臂路燈、水泥電線桿、路邊機車、變電箱）
  const isClearProp = (x, z) => {
    const d0 = Math.hypot(x, z);
    if (d0 < 6 || d0 > 155) return false;
    const pLat = refLat - z / METERS_PER_DEG_LAT;
    const pLng = refLng + x / (METERS_PER_DEG_LAT * cosLat);
    for (let k = 0; k < buildingColliders.length; k++) {
      if (isPointInsideCollider(pLat, pLng, buildingColliders[k], 0.000006)) return false;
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

        if (r < 0.38 && treePositions.length < 135) {
          treePositions.push({ x: ox, z: oz, sc: 0.85 + (r / 0.38) * 0.38, yaw: r * Math.PI * 2 });
        } else if (r < 0.56 && lampPositions.length < 95) {
          lampPositions.push({ x: ox, z: oz, yaw: faceRoadYaw });
        } else if (r < 0.70 && polePositions.length < 75) {
          polePositions.push({ x: ox, z: oz, yaw: s.yaw });
        } else if (r < 0.86 && scooterPositions.length < 70) {
          scooterPositions.push({ x: ox - px * 0.35 * side, z: oz - pz * 0.35 * side, yaw: s.yaw + (r > 0.78 ? Math.PI : 0), colIdx: Math.floor(r * 100) % 4 });
        } else if (utilBoxPositions.length < 44) {
          utilBoxPositions.push({ x: ox + px * 0.25 * side, z: oz + pz * 0.25 * side, yaw: faceRoadYaw });
        }
      }
    }
  }

  const stepDeg = 0.00022;
  const baseLatI = Math.floor(refLat / stepDeg);
  const baseLngI = Math.floor(refLng / stepDeg);
  for (let di = -4; di <= 4 && treePositions.length < 165; di++) {
    for (let dj = -4; dj <= 4 && treePositions.length < 165; dj++) {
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

  // A) 多面體低模行道樹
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

      dummy.position.set(p.x + Math.cos(p.yaw) * 0.35 * sc, 2.95 * sc, p.z + Math.sin(p.yaw) * 0.35 * sc);
      dummy.scale.set(1.05 * sc, 0.95 * sc, 1.02 * sc);
      dummy.updateMatrix();
      leafMain.setMatrixAt(idx * 2, dummy.matrix);

      dummy.position.set(p.x - Math.cos(p.yaw) * 0.45 * sc, 3.25 * sc, p.z - Math.sin(p.yaw) * 0.45 * sc);
      dummy.rotation.set(0.3, (p.yaw || 0) + 1.1, 0.2);
      dummy.scale.set(0.88 * sc, 0.84 * sc, 0.88 * sc);
      dummy.updateMatrix();
      leafMain.setMatrixAt(idx * 2 + 1, dummy.matrix);

      dummy.position.set(p.x, 4.05 * sc, p.z);
      dummy.rotation.set(0.2, (p.yaw || 0) + 2.2, -0.15);
      dummy.scale.set(0.76 * sc, 0.72 * sc, 0.76 * sc);
      dummy.updateMatrix();
      leafAccent.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(trunks, leafMain, leafAccent);
  }

  // B) 彎臂街道路燈
  if (lampPositions.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, 5.8, 6); poleGeo._pcOwned = true;
    const armGeo = new THREE.BoxGeometry(0.10, 0.10, 1.25); armGeo._pcOwned = true;
    const bulbGeo = new THREE.BoxGeometry(0.28, 0.12, 0.46); bulbGeo._pcOwned = true;
    const poles = new THREE.InstancedMesh(poleGeo, parapetMat, lampPositions.length);
    const arms = new THREE.InstancedMesh(armGeo, parapetMat, lampPositions.length);
    const bulbMat = isNight
      ? getNightBulbMaterial()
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

  // C) 台灣水泥電線桿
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

  // D) 路邊停放機車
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

  // E) 台電變電箱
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

  // F) 建築外牆冷氣室外機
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

  // G) 一樓店面遮雨棚與各樓層 3D 外推混凝土陽台層板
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

  if (balconyPositions.length > 0) {
    const balSlabGeo = new THREE.BoxGeometry(1, 0.34, 0.78); balSlabGeo._pcOwned = true;
    const balWallGeo = new THREE.BoxGeometry(1, 0.62, 0.14); balWallGeo._pcOwned = true;
    const balMat = getVoxelMaterial(isNight ? 0x525b66 : 0x8f969e, { roughness: 0.88, metalness: 0.04 });
    const balRailMat = getVoxelMaterial(isNight ? 0x3a434e : 0x69717a, { roughness: 0.86, metalness: 0.06 });
    const instSlab = new THREE.InstancedMesh(balSlabGeo, balMat, balconyPositions.length);
    const instWall = new THREE.InstancedMesh(balWallGeo, balRailMat, balconyPositions.length);
    balconyPositions.forEach((p, idx) => {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.len, 1, 1);
      dummy.updateMatrix();
      instSlab.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + fx * 0.32, p.y + 0.44, p.z + fz * 0.32);
      dummy.updateMatrix();
      instWall.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instSlab, instWall);
  }

  // H) 頂樓不鏽鋼水塔與樓梯間小屋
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

// ==========================================================
// 5. 每幀同步 PC 3D 世界（追蹤非同步圖資版本＋最新原點重建＋重建節流）
// ==========================================================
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
  const loadMeta = getBuildingLoadMeta?.() || { version: 0, buildingsCount: 0, roadsCount: 0 };
  const bldgCount = loadMeta.buildingsCount;
  const roadCount = loadMeta.roadsCount;
  const highAltFlag = altM > 28 ? 1 : 0;

  if ((bldgCount === 0 || roadCount === 0) && (now - lastBldgAutoFetchMs) >= 12000) {
    lastBldgAutoFetchMs = now;
    refreshNearbyBuildings?.(lat, lng, false);
  }

  const isFirstBuild = originLat === null || originLng === null;
  const needOriginReset = isFirstBuild
    || distMeters(originLat, originLng, lat, lng) >= FLOATING_ORIGIN_RESET_M;
  const osmParkCount = typeof getOsmSites === "function" ? (getOsmSites()?.length || 0) : 0;
  const sig = `${loadMeta.version}_${bldgCount}_${roadCount}_${osmParkCount}_${nightBucket}_${highAltFlag}`;
  const wantsRebuild = needOriginReset || pendingAsyncRebuild || sig !== lastBuildSig || nightBucket !== lastNightBucket;

  if (wantsRebuild && (isFirstBuild || (now - lastWorldRebuildMs) >= REBUILD_MIN_INTERVAL_MS)) {
    if (needOriginReset) {
      originLat = lat;
      originLng = lng;
    }
    pendingAsyncRebuild = false;
    lastBuildSig = sig;
    lastNightBucket = nightBucket;
    lastWorldRebuildMs = now;
    rebuildGroundTiles(originLat, originLng, altM, nightBucket === 1);
    rebuildParks3D(originLat, originLng, nightBucket === 1);
    rebuildRoads3D(originLat, originLng, nightBucket === 1);
    rebuildBuildingsAndProps(originLat, originLng, nightBucket === 1);
  }

  const wp = geoToWorldPos(lat, lng, originLat, originLng, 0, 0);
  pcWorldRoot.position.set(wp.x, -EYE_HEIGHT_M, wp.z);
  return true;
}

// ==========================================================
// 6. 玩家＆敵軍建物碰撞查詢／推出／視線遮蔽
// ==========================================================
export function isPointInsidePcBuilding3D(lat, lng, marginM = 0.75) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || buildingColliders.length === 0) return false;
  const marginDeg = Math.max(0, Number(marginM || 0)) / METERS_PER_DEG_LAT;
  for (let i = 0; i < buildingColliders.length; i++) {
    if (isPointInsideCollider(lat, lng, buildingColliders[i], marginDeg)) return true;
  }
  return false;
}

// 若敵軍／喪屍生成或走進 3D 建築內部，立即往外推到安全戶外街道上，杜絕敵人藏在牆內隱形！
export function pushOutOfPcBuildings3D(lat, lng, preferLat = null, preferLng = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || buildingColliders.length === 0) {
    return { lat, lng, pushed: false };
  }
  const marginDeg = 0.85 / METERS_PER_DEG_LAT;
  const findHit = (lt, lg) => {
    for (let i = 0; i < buildingColliders.length; i++) {
      if (isPointInsideCollider(lt, lg, buildingColliders[i], marginDeg)) return buildingColliders[i];
    }
    return null;
  };
  const hit = findHit(lat, lng);
  if (!hit) return { lat, lng, pushed: false };

  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  // 優先朝向玩家位置方向推離建築，其次沿 8 方位由近至遠尋找第一個室外點
  const dirs = [];
  if (Number.isFinite(preferLat) && Number.isFinite(preferLng)) {
    const pDlat = preferLat - lat;
    const pDlng = (preferLng - lng) * cosLat;
    const pNorm = Math.hypot(pDlat, pDlng);
    if (pNorm > 1e-7) dirs.push([pDlat / pNorm, pDlng / pNorm]);
  }
  const cDlat = lat - hit.cLat;
  const cDlng = (lng - hit.cLng) * cosLat;
  const cNorm = Math.hypot(cDlat, cDlng);
  if (cNorm > 1e-7) dirs.push([cDlat / cNorm, cDlng / cNorm]);
  for (let a = 0; a < 8; a++) {
    const rad = (a * Math.PI) / 4;
    dirs.push([Math.cos(rad), Math.sin(rad)]);
  }

  for (const distM of [3.5, 7, 12, 18, 26, 36]) {
    for (let i = 0; i < dirs.length; i++) {
      const nLat = lat + (dirs[i][0] * distM) / METERS_PER_DEG_LAT;
      const nLng = lng + (dirs[i][1] * distM) / (METERS_PER_DEG_LAT * cosLat);
      if (!findHit(nLat, nLng)) {
        return { lat: nLat, lng: nLng, pushed: true };
      }
    }
  }
  return { lat, lng, pushed: false };
}

export function resolvePcMovementCollision(curLat, curLng, nextLat, nextLng, altM = 0, radiusM = 0.75) {
  if (buildingColliders.length === 0) return { lat: nextLat, lng: nextLng, collided: false };

  const curAlt = Math.max(0, Number(altM || 0));
  const marginDeg = Math.max(0.45, Number(radiusM || 0.75)) / METERS_PER_DEG_LAT;
  const findHit = (lt, lg) => {
    for (let i = 0; i < buildingColliders.length; i++) {
      const c = buildingColliders[i];
      if (curAlt >= (c.topM || 10) + 1.2) continue;
      if (isPointInsideCollider(lt, lg, c, marginDeg)) return c;
    }
    return null;
  };

  const sweepHit = (aLat, aLng, bLat, bLng) => {
    const subSteps = 4;
    for (let s = 1; s <= subSteps; s++) {
      const t = s / subSteps;
      const hit = findHit(aLat + (bLat - aLat) * t, aLng + (bLng - aLng) * t);
      if (hit) return hit;
    }
    return null;
  };

  const curTrap = findHit(curLat, curLng);
  if (curTrap) {
    if (!findHit(nextLat, nextLng)) return { lat: nextLat, lng: nextLng, collided: false };
    const cosLat = Math.max(0.25, Math.cos((curLat * Math.PI) / 180));
    const dLat = curLat - curTrap.cLat;
    const dLng = (curLng - curTrap.cLng) * cosLat;
    const norm = Math.hypot(dLat, dLng) || 1e-6;
    const ux = dLat / norm;
    const uy = dLng / norm;
    for (const pushM of [1.2, 2.5, 4.5, 7.5, 11.5]) {
      const eLat = curLat + (ux * pushM) / METERS_PER_DEG_LAT;
      const eLng = curLng + (uy * pushM) / (METERS_PER_DEG_LAT * cosLat);
      if (!findHit(eLat, eLng)) return { lat: eLat, lng: eLng, collided: true };
    }
    const nudgeLat = curLat + (ux * 0.9) / METERS_PER_DEG_LAT;
    const nudgeLng = curLng + (uy * 0.9) / (METERS_PER_DEG_LAT * cosLat);
    return { lat: nudgeLat, lng: nudgeLng, collided: true };
  }

  if (!sweepHit(curLat, curLng, nextLat, nextLng)) return { lat: nextLat, lng: nextLng, collided: false };
  if (!sweepHit(curLat, curLng, nextLat, curLng)) return { lat: nextLat, lng: curLng, collided: true };
  if (!sweepHit(curLat, curLng, curLat, nextLng)) return { lat: curLat, lng: nextLng, collided: true };
  const midLat = curLat + (nextLat - curLat) * 0.4;
  const midLng = curLng + (nextLng - curLng) * 0.4;
  if (!sweepHit(curLat, curLng, midLat, curLng)) return { lat: midLat, lng: curLng, collided: true };
  if (!sweepHit(curLat, curLng, curLat, midLng)) return { lat: curLat, lng: midLng, collided: true };
  return { lat: curLat, lng: curLng, collided: true };
}

export function raycastBuilding3DHit(lat1, lng1, alt1, lat2, lng2, alt2) {
  if (buildingColliders.length === 0) return null;
  if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) return null;
  const totalDistM = distMeters(lat1, lng1, lat2, lng2);
  if (totalDistM < 2.2) return null;

  const padDeg = 0.00004;
  const rMinLat = Math.min(lat1, lat2) - padDeg;
  const rMaxLat = Math.max(lat1, lat2) + padDeg;
  const rMinLng = Math.min(lng1, lng2) - padDeg;
  const rMaxLng = Math.max(lng1, lng2) + padDeg;
  const minAlt = Math.min(alt1, alt2);

  const candidates = [];
  for (let k = 0; k < buildingColliders.length; k++) {
    const c = buildingColliders[k];
    if ((c.topM || 10) + 0.3 < minAlt) continue;
    if (c.maxLat < rMinLat || c.minLat > rMaxLat || c.maxLng < rMinLng || c.minLng > rMaxLng) continue;
    candidates.push(c);
  }
  if (candidates.length === 0) return null;

  const steps = clamp(Math.ceil(totalDistM / 2.2), 10, 72);
  const hitMarginDeg = 0.3 / METERS_PER_DEG_LAT;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const lt = lat1 + (lat2 - lat1) * t;
    const lg = lng1 + (lng2 - lng1) * t;
    const al = alt1 + (alt2 - alt1) * t;
    for (let k = 0; k < candidates.length; k++) {
      const c = candidates[k];
      if (al < (c.topM || 10) + 0.25 && isPointInsideCollider(lt, lg, c, hitMarginDeg)) {
        return { lat: lt, lng: lg, altM: al, distM: totalDistM * t, t };
      }
    }
  }
  return null;
}

export function isLineOfSightBlockedByBuilding3D(lat1, lng1, alt1, lat2, lng2, alt2) {
  return Boolean(raycastBuilding3DHit(lat1, lng1, alt1, lat2, lng2, alt2));
}

export function clearPcVirtualWorld3D() {
  if (tileLayerGroup) clearGroupChildren(tileLayerGroup);
  if (parkLayerGroup) clearGroupChildren(parkLayerGroup);
  if (roadLayerGroup) clearGroupChildren(roadLayerGroup);
  if (bldgLayerGroup) clearGroupChildren(bldgLayerGroup);
  if (propLayerGroup) clearGroupChildren(propLayerGroup);
  buildingColliders = [];
  activeParksMeta = [];
  lastRoadSegments = [];
  originLat = null;
  originLng = null;
  lastBuildSig = "";
  lastWorldRebuildMs = 0;
}
