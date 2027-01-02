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
import {
  THREE, isScene3DReady, getScene3D, getVoxelMaterial, geoToWorldPos,
  getPcQualityPreset, setPcRenderQuality,
} from "./scene3d.js?v=12.0";
import {
  getCachedBuildings, getCachedElevatedParts, getCachedRoads,
  getCachedFootways, getCachedWaterways,
  getCachedLanduses, getCachedLandmarkPois, refreshNearbyBuildings,
  subscribeBuildingsUpdated, getBuildingLoadMeta, postWorldWorkerTask,
  resolveBuildingFloorBounds,
} from "./buildings.js?v=12.0";
import { getCurrentWeatherState, applyWeatherToScene3D } from "./weather_sky.js?v=12.0";
import { isPointInPolygon } from "./parks_data.js?v=12.0";
import { guessContinentByCoords } from "./geo_region.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";
import { resolveWallMovementCollision, raycastWallHit } from "./military_zones.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const EYE_HEIGHT_M = 1.55;
const TILE_CONCURRENCY_MAX = 4;
const TILE_CACHE_DB = "ar_hunt_pc_tiles_v12_v4";
const TILE_CACHE_STORE = "tiles";
const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TILE_LRU_MAX = 36;
const EVICT_DISTANCE_M = 500;
const FLOATING_ORIGIN_RESET_M = 200;
const REBUILD_MIN_INTERVAL_MS = 850;
const MAX_3D_FOREST_TREES = 900;
const OFFSHORE_LIMIT_M = 100;

// 免 API Key 之穩定公開圖磚來源（主站 OSM 標準圖磚，備援 OSM HOT 街道圖磚）
export const TILE_SOURCE_CONFIG = {
  primary: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  fallback: (z, x, y) => `https://a.tile.openstreetmap.fr/hot/${z}/${x}/${y}.png`,
};

let pcWorldRoot = null;
let horizonApronMesh = null;
let tileLayerGroup = null;
let landuseLayerGroup = null;
let parkLayerGroup = null;
let roadLayerGroup = null;
let bldgLayerGroup = null;
let chunkBldgLayerGroup = null;
let propLayerGroup = null;
let poiLayerGroup = null;
let heroLandmarkGroup = null;

let originLat = null;
let originLng = null;
let originVersion = 0;
let activeRegionPack = "tw_east_asia";
let lastBuildSig = "";
let lastNightBucket = -1;
let lastBldgAutoFetchMs = 0;
let lastWorldRebuildMs = 0;
let pendingAsyncRebuild = false;
let workerChunkReqId = 0;

subscribeBuildingsUpdated(() => {
  pendingAsyncRebuild = true;
});

// 簡化建築碰撞資料快取（含外環與 Multipolygon 內洞 holes，用於精準貼牆滑動、敵軍防穿牆與 LOS 判定）
let buildingColliders = []; // [{ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, holes, topM }]
let landmarkColliders = [];
let activeParksMeta = [];
let activeBridgeDecks = []; // [{ x1, z1, x2, z2, halfW, elevM, rampLenM, refLat, refLng, cosLat }]
let activeWaterBodies = []; // [{ kind, subKind, minLat, maxLat, minLng, maxLng, ring, holes }]
let activeWaterwaySegs = []; // [{ lat1, lng1, lat2, lng2, halfW, kind }]
let activeCoastlineSegs = []; // [{ lat1, lng1, lat2, lng2 }] (OSM coastline: left=land, right=ocean)

// §2.6 戰術破壞與樹木摧毀狀態池（防 ReferenceError 中斷首幀 3D 建置管線）
let destructibleTrees = [];
let destructibleLamps = [];
const fallingTreesPool = [];
const destroyedPropKeys = new Set();
let activeTreeMeshes = null;
let activePalmMeshes = null;
let activeLampMeshes = null;
const ZERO_MAT4 = new THREE.Matrix4().makeScale(0, 0, 0);
let sharedStumpGeo = null;
let sharedFallTrunkGeo = null;
let sharedFallLeafGeo = null;

function finalizeInstancedMesh(inst) {
  if (!inst) return inst;
  if (inst.instanceMatrix) inst.instanceMatrix.needsUpdate = true;
  inst.frustumCulled = false;
  return inst;
}

// ==========================================================
// 1. 共用快取貼圖與材質池（杜絕每次重建重複 new Material / Texture.clone 造成 WebGL 爆記憶體）
// ==========================================================
const facadeTexCache = new Map();
const facadeMatCache = new Map();
const roadMatCache = new Map();
const specialMatCache = new Map();
const parkMatCache = new Map();
const mergedMatCache = new Map();
const poiSignMatCache = new Map();
let cachedCrosswalkMat = null;
let cachedNightBulbMat = null;
let cachedLampGlowMat = null;
let cachedWaterShaderDay = null;
let cachedWaterShaderNight = null;
const WATER_SURFACE_Y = 0.036;
const waterUniformTime = { value: 0 };
const waterUniformFogColor = { value: new THREE.Color(0x94bddc) };
const waterUniformFogDensity = { value: 0.0024 };
const waterUniformUnderwater = { value: 0.0 };

// ── 全球五大區域風格包（依 geo_region.js 與經緯度自動切換）──
export function resolveRegionalStylePack(lat, lng, countryCode = "") {
  const cc = String(countryCode || "").toUpperCase();
  if (cc === "JP" || (lat >= 24.0 && lat <= 46.0 && lng >= 128.0 && lng <= 146.5)) return "japan";
  if (cc === "TW" || cc === "HK" || cc === "MO" || cc === "KR" || cc === "CN"
    || (lat >= 21.5 && lat <= 42.0 && lng >= 100.0 && lng <= 128.0)) return "tw_east_asia";
  const cont = guessContinentByCoords(lat, lng);
  if (cont === "europe") return "europe";
  if (cc === "US" || cc === "CA" || (cont === "americas" && lat >= 24.0)) return "north_america";
  if (Math.abs(lat) < 23.5 || (lat >= 12 && lat <= 34 && lng >= -15 && lng <= 60) || cont === "oceania" || cont === "africa") {
    return "tropical_desert";
  }
  return "tw_east_asia";
}

const REGION_PALETTES = {
  tw_east_asia: [
    { wall1f: "#69717a", shutter: "#464d56", wallUp: "#9aa0a6", band: "#7c838a", win: "#2c343d", awning: "#b45309" },
    { wall1f: "#756a60", shutter: "#4a433d", wallUp: "#b5a695", band: "#968776", win: "#312e2b", awning: "#991b1b" },
    { wall1f: "#506173", shutter: "#374151", wallUp: "#7b8d9e", band: "#637485", win: "#1e293b", awning: "#1d4ed8" },
    { wall1f: "#6b655e", shutter: "#44403c", wallUp: "#a89886", band: "#8c7c6c", win: "#2d2622", awning: "#0f766e" },
  ],
  japan: [
    { wall1f: "#6e7278", shutter: "#454a52", wallUp: "#c9c4ba", band: "#a9a398", win: "#28303b", awning: "#1e3a5f" },
    { wall1f: "#5d646b", shutter: "#383e45", wallUp: "#b3b8be", band: "#90979e", win: "#252c36", awning: "#7c2d12" },
    { wall1f: "#787066", shutter: "#4e4942", wallUp: "#d4cbbd", band: "#b5ab9c", win: "#2d2a26", awning: "#155e75" },
    { wall1f: "#666b73", shutter: "#3f444d", wallUp: "#a6aeb8", band: "#858d96", win: "#1f2937", awning: "#991b1b" },
  ],
  europe: [
    { wall1f: "#8d8272", shutter: "#5c5346", wallUp: "#d9c6a5", band: "#bda988", win: "#2e2a24", awning: "#7f1d1d" },
    { wall1f: "#877565", shutter: "#594a3d", wallUp: "#cfb095", band: "#b09278", win: "#30261e", awning: "#14532d" },
    { wall1f: "#7a7772", shutter: "#504d49", wallUp: "#cfc9be", band: "#b0aa9f", win: "#2b2b29", awning: "#1e3a8a" },
    { wall1f: "#8f7d6c", shutter: "#5e4f42", wallUp: "#d6ba96", band: "#b59a77", win: "#2e271f", awning: "#78350f" },
  ],
  north_america: [
    { wall1f: "#5c342e", shutter: "#332220", wallUp: "#8f4e43", band: "#733c33", win: "#1f2937", awning: "#1e3a8a" },
    { wall1f: "#4b5563", shutter: "#2b323c", wallUp: "#7b8794", band: "#616d7a", win: "#1e293b", awning: "#065f46" },
    { wall1f: "#6b5d50", shutter: "#3d352e", wallUp: "#9c8d7d", band: "#7f7162", win: "#262320", awning: "#991b1b" },
    { wall1f: "#3e4c5c", shutter: "#222b36", wallUp: "#647a91", band: "#4d6175", win: "#17212b", awning: "#374151" },
  ],
  tropical_desert: [
    { wall1f: "#a6957c", shutter: "#6e614e", wallUp: "#e0d2b8", band: "#c4b59b", win: "#3a3228", awning: "#0f766e" },
    { wall1f: "#9e8873", shutter: "#665546", wallUp: "#d9c2ab", band: "#bda68f", win: "#382e25", awning: "#b45309" },
    { wall1f: "#8f9894", shutter: "#565e5b", wallUp: "#cfd8d3", band: "#b2bcb7", win: "#2b3632", awning: "#0369a1" },
    { wall1f: "#a89276", shutter: "#6b5b47", wallUp: "#e3cca8", band: "#c7b08c", win: "#3b3022", awning: "#9a3412" },
  ],
};

// ── 分離式 1F（鐵捲門／店面／騎樓）與樓上（窗格／陽台／夜間微光）程式化貼圖池 ──
function getMergedChunkMaterial(matKey, isNight) {
  const fullKey = `${matKey}_${isNight ? "n" : "d"}`;
  if (mergedMatCache.has(fullKey)) return mergedMatCache.get(fullKey);

  const makeMat = (mat) => {
    if (mat) mat.side = THREE.DoubleSide;
    mergedMatCache.set(fullKey, mat);
    return mat;
  };

  if (matKey === "roof_concrete") return makeMat(getVoxelMaterial(isNight ? 0x333c48 : 0x5c646e, { roughness: 0.90, metalness: 0.06 }));
  if (matKey === "roof_terracotta") return makeMat(getVoxelMaterial(isNight ? 0x6b281c : 0xa8432a, { roughness: 0.80, metalness: 0.06 }));
  if (matKey === "roof_slate") return makeMat(getVoxelMaterial(isNight ? 0x263242 : 0x455568, { roughness: 0.78, metalness: 0.14 }));
  if (matKey === "roof_copper") return makeMat(getVoxelMaterial(isNight ? 0x1e5c52 : 0x388e7c, { roughness: 0.56, metalness: 0.34 }));
  if (matKey === "roof_trim") return makeMat(getVoxelMaterial(isNight ? 0x27303b : 0x454e59, { roughness: 0.86, metalness: 0.12 }));
  if (matKey === "canopy_metal") return makeMat(getVoxelMaterial(isNight ? 0x475569 : 0x94a3b8, { roughness: 0.48, metalness: 0.42 }));
  if (matKey === "temple_wall") return makeMat(getVoxelMaterial(isNight ? 0x733228 : 0xb34d3d, { roughness: 0.82, metalness: 0.05 }));
  if (matKey === "glass_wall") {
    const mat = getSpecialFacadeMaterial("glass_tower", isNight);
    return makeMat(mat);
  }
  if (matKey === "station_1f" || matKey === "station_upper") {
    const mat = getSpecialFacadeMaterial("station", isNight);
    return makeMat(mat);
  }

  // 解析 wall_1f_<region>_<idx> 或 wall_up_<region>_<idx>
  const m = /^wall_(1f|up)_([a-z_]+)_(\d+)$/.exec(matKey);
  if (!m) return makeMat(getVoxelMaterial(isNight ? 0x475569 : 0x8b929a, { roughness: 0.88, metalness: 0.06 }));

  const floorBand = m[1]; // "1f" | "up"
  const region = REGION_PALETTES[m[2]] ? m[2] : "tw_east_asia";
  const vIdx = Number(m[3]) % 4;
  const pal = REGION_PALETTES[region][vIdx];

  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");

  if (floorBand === "1f") {
    // 1F：騎樓柱子、鐵捲門／店面櫥窗、遮雨棚與小招牌
    g.fillStyle = pal.wall1f;
    g.fillRect(0, 0, 256, 256);
    // 左右騎樓柱
    g.fillStyle = pal.band;
    g.fillRect(0, 0, 22, 256);
    g.fillRect(234, 0, 22, 256);
    g.fillRect(118, 0, 20, 256);
    // 頂部店面看板／遮雨棚
    g.fillStyle = pal.awning;
    g.fillRect(0, 0, 256, 36);
    g.fillStyle = "rgba(0,0,0,0.28)";
    g.fillRect(0, 36, 256, 12);
    // 雙間店面：左鐵捲門、右微亮玻璃櫥窗
    g.fillStyle = pal.shutter;
    g.fillRect(26, 56, 86, 194);
    g.fillStyle = "rgba(255,255,255,0.10)";
    for (let sy = 64; sy < 246; sy += 12) g.fillRect(28, sy, 82, 2);

    g.fillStyle = isNight ? "#59482a" : "#303d4d";
    g.fillRect(142, 62, 88, 160);
    g.fillStyle = isNight ? "rgba(253,224,138,0.52)" : "rgba(186,230,253,0.24)";
    g.fillRect(148, 70, 76, 118);
    // 底部踢腳水泥牆
    g.fillStyle = "rgba(15,23,42,0.45)";
    g.fillRect(0, 240, 256, 16);
  } else {
    // 2F+：獨立窗格、水平樓層線、陽台陰影與夜間微弱溫暖窗光
    g.fillStyle = pal.wallUp;
    g.fillRect(0, 0, 256, 256);
    // 水平磚縫／磁磚肌理
    g.fillStyle = "rgba(0,0,0,0.06)";
    for (let y = 0; y < 256; y += 16) g.fillRect(0, y, 256, 2);
    // 樓板腰帶與陽台欄杆陰影
    g.fillStyle = pal.band;
    g.fillRect(0, 0, 256, 22);
    g.fillRect(0, 228, 256, 28);
    g.fillStyle = "rgba(0,0,0,0.22)";
    g.fillRect(0, 22, 256, 8);

    // 3 扇窗戶
    const winXs = [22, 100, 178];
    winXs.forEach((wx, wi) => {
      g.fillStyle = pal.win;
      g.fillRect(wx, 52, 56, 118);
      const lit = isNight && ((vIdx + wi) % 2 === 0);
      g.fillStyle = lit ? "rgba(253,230,138,0.68)" : (isNight ? "#1a2333" : "#4b6278");
      g.fillRect(wx + 5, 58, 46, 106);
      // 窗框十字格
      g.fillStyle = pal.win;
      g.fillRect(wx + 26, 58, 4, 106);
      g.fillRect(wx + 5, 112, 46, 4);
      // 窗台下方陰影
      g.fillStyle = "rgba(0,0,0,0.28)";
      g.fillRect(wx - 2, 170, 60, 10);
    });
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    color: isNight ? 0x8ea0b8 : 0xffffff,
  });
  return makeMat(mat);
}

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
  const mat = new THREE.MeshLambertMaterial({ map: getTaiwanFacadeTexture(idx, isNight), side: THREE.DoubleSide });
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
  const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
  specialMatCache.set(key, mat);
  return mat;
}

const urbanBaseTexCache = new Map();
function getUrbanBaseTexture(isNight) {
  const key = isNight ? "n" : "d";
  if (urbanBaseTexCache.has(key)) return urbanBaseTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d");

  // 高解析 512x512 無縫平鋪都市透水磚／人行道水泥塊紋理（淘汰模糊放大 2D 地圖底圖）
  g.fillStyle = isNight ? "#2a313b" : "#9aa0a6";
  g.fillRect(0, 0, 512, 512);

  // 交錯人行道透水磚色階（64x32 磚格，自然微差不死板）
  const tileW = 64;
  const tileH = 32;
  for (let row = 0; row < 512 / tileH; row++) {
    const xOff = (row % 2) * (tileW * 0.5);
    for (let col = -1; col <= 512 / tileW; col++) {
      const x = col * tileW + xOff;
      const y = row * tileH;
      const h = ((row * 31 + (col + 7) * 17) & 7);
      if (isNight) {
        const tones = ["#2c343f", "#303844", "#272f39", "#343d4a", "#2b323d", "#313a46", "#29303a", "#323b47"];
        g.fillStyle = tones[h];
      } else {
        const tones = ["#a5aab0", "#9ca2a8", "#adb2b8", "#969ca3", "#a2a7ad", "#a9aeb4", "#989ea5", "#a0a6ac"];
        g.fillStyle = tones[h];
      }
      g.fillRect(x + 1, y + 1, tileW - 2, tileH - 2);
      // 磚面微亮頂緣
      g.fillStyle = isNight ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.09)";
      g.fillRect(x + 1, y + 1, tileW - 2, 2);
    }
  }

  // 細緻磚縫與 256px 伸縮縫
  g.strokeStyle = isNight ? "rgba(12,16,24,0.48)" : "rgba(62,68,76,0.28)";
  g.lineWidth = 1.5;
  for (let y = 0; y <= 512; y += tileH) {
    g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
  }
  g.strokeStyle = isNight ? "rgba(8,12,20,0.62)" : "rgba(52,58,66,0.38)";
  g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, 256); g.lineTo(512, 256); g.moveTo(256, 0); g.lineTo(256, 512); g.stroke();

  // 石英骨材微粒質感（防徒步近看單調）
  for (let k = 0; k < 1400; k++) {
    const px = (k * 97 + ((k * 13) & 31)) % 512;
    const py = (k * 193 + ((k * 29) & 31)) % 512;
    g.fillStyle = (k % 3 === 0)
      ? (isNight ? "rgba(203,213,225,0.045)" : "rgba(255,255,255,0.085)")
      : (isNight ? "rgba(10,14,22,0.12)" : "rgba(48,54,62,0.095)");
    g.fillRect(px, py, 2, 2);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(160, 160);
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  urbanBaseTexCache.set(key, tex);
  return tex;
}

const asphaltTexCache = new Map();
function resolveRoadVariant(lanes, isOneway, hasCenterline, isWide) {
  if (isOneway) return "oneway";
  const n = Number(lanes || 0);
  if (n >= 6) return "6lane";
  if (n >= 4 || isWide) return "4lane";
  if (n === 1) return "1lane";
  return hasCenterline ? "2lane" : "1lane";
}

function getAsphaltRoadTexture(variant, isNight, regionPack = "tw_east_asia") {
  const isNA = regionPack === "north_america";
  const isEU = regionPack === "europe";
  const regKey = isNA ? "na" : (isEU ? "eu" : "as");
  const key = `${variant}_${isNight ? "n" : "d"}_${regKey}`;
  if (asphaltTexCache.has(key)) return asphaltTexCache.get(key);
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");

  // 夜間／黃昏冷調藍灰光澤柏油路面，白天為俐落深灰瀝青
  const baseGrad = g.createLinearGradient(0, 0, 256, 0);
  if (isNight) {
    baseGrad.addColorStop(0.0, "#17202c");
    baseGrad.addColorStop(0.28, "#222f40");
    baseGrad.addColorStop(0.5, "#1b2533");
    baseGrad.addColorStop(0.72, "#222f40");
    baseGrad.addColorStop(1.0, "#17202c");
  } else {
    baseGrad.addColorStop(0.0, "#2b313a");
    baseGrad.addColorStop(0.28, "#343b46");
    baseGrad.addColorStop(0.5, "#2f3640");
    baseGrad.addColorStop(0.72, "#343b46");
    baseGrad.addColorStop(1.0, "#2b313a");
  }
  g.fillStyle = baseGrad;
  g.fillRect(0, 0, 256, 256);

  // 細微骨材噪點與輪胎磨光微反光帶
  for (let i = 0; i < 280; i++) {
    const px = (i * 53) % 256;
    const py = (i * 97) % 256;
    g.fillStyle = (i % 3 === 0)
      ? (isNight ? "rgba(148,185,225,0.065)" : "rgba(255,255,255,0.05)")
      : "rgba(0,0,0,0.14)";
    g.fillRect(px, py, 3, 3);
  }

  const whiteLine = isNight ? "rgba(241,245,249,0.88)" : "rgba(248,250,252,0.92)";
  const yellowLine = isNight ? "#eab308" : "#facc15";
  const dashWhite = (x) => {
    g.fillStyle = whiteLine;
    for (let y = 10; y < 256; y += 48) g.fillRect(x, y, 4, 24);
  };

  // 左右白色邊線（清晰銳利）
  g.fillStyle = whiteLine;
  g.fillRect(8, 0, 5, 256);
  g.fillRect(243, 0, 5, 256);

  if (variant === "oneway") {
    // 單行道：白色虛線分道 + 清晰單向箭頭標線（無雙黃中線）
    dashWhite(126);
    g.fillStyle = isNight ? "rgba(241,245,249,0.72)" : "rgba(248,250,252,0.82)";
    [64, 192].forEach((ax) => {
      g.fillRect(ax - 3, 108, 6, 46);
      g.beginPath();
      g.moveTo(ax, 84);
      g.lineTo(ax - 12, 110);
      g.lineTo(ax + 12, 110);
      g.closePath();
      g.fill();
    });
  } else if (variant === "1lane") {
    // 單線小巷／窄道：僅繪製兩側白邊線，維持巷弄清爽不畫雙黃線
  } else {
    // 雙向車道中線（2 / 4 / 6 線道）
    if (isEU) {
      g.fillStyle = whiteLine;
      g.fillRect(123, 0, 4, 256);
      g.fillRect(130, 0, 4, 256);
    } else if (isNA || variant === "4lane" || variant === "6lane") {
      g.fillStyle = yellowLine;
      g.fillRect(121, 0, 4, 256);
      g.fillRect(131, 0, 4, 256);
    } else {
      g.fillStyle = yellowLine;
      for (let y = 10; y < 256; y += 52) g.fillRect(126, y, 4, 28);
    }

    if (variant === "4lane") {
      dashWhite(66);
      dashWhite(186);
    } else if (variant === "6lane") {
      dashWhite(48);
      dashWhite(86);
      dashWhite(166);
      dashWhite(204);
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

// 共用道路材質（全場景僅 5 款共享貼圖，搭配 polygonOffset 杜絕十字路口重疊破圖閃爍，零 Texture.clone）
function getAsphaltRoadMaterial(lanes, isOneway, hasCenterline, isWide, isNight, regionPack = "tw_east_asia") {
  const variant = resolveRoadVariant(lanes, isOneway, hasCenterline, isWide);
  const isNA = regionPack === "north_america";
  const isEU = regionPack === "europe";
  const regKey = isNA ? "na" : (isEU ? "eu" : "as");
  const key = `${variant}_${isNight ? "n" : "d"}_${regKey}`;
  if (roadMatCache.has(key)) return roadMatCache.get(key);
  const mat = new THREE.MeshStandardMaterial({
    map: getAsphaltRoadTexture(variant, isNight, regionPack),
    roughness: isNight ? 0.56 : 0.86,
    metalness: isNight ? 0.22 : 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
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
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  return cachedCrosswalkMat;
}

function getNightBulbMaterial() {
  if (!cachedNightBulbMat) {
    cachedNightBulbMat = new THREE.MeshBasicMaterial({ color: 0xffd27d });
  }
  return cachedNightBulbMat;
}

// §1.3 路燈下方暖橘黃漸層光暈貼花（AdditiveBlending + 單次 InstancedMesh，零動態 PointLight 負擔）
function getLampGlowMaterial() {
  if (cachedLampGlowMat) return cachedLampGlowMat;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0.0, "rgba(255, 198, 102, 0.56)");
  grad.addColorStop(0.38, "rgba(245, 158, 52, 0.28)");
  grad.addColorStop(0.75, "rgba(217, 119, 6, 0.08)");
  grad.addColorStop(1.0, "rgba(217, 119, 6, 0.0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedLampGlowMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  return cachedLampGlowMat;
}

// §1.2 低耗能動態雙層波紋＋菲涅爾天空色反射＋霧化融合水面著色器（雙面可見、GTX 1050 穩跑 60 FPS）
function getWaterSurfaceMaterial(isNight) {
  if (isNight && cachedWaterShaderNight) return cachedWaterShaderNight;
  if (!isNight && cachedWaterShaderDay) return cachedWaterShaderDay;
  const deepCol = isNight ? new THREE.Color(0x092438) : new THREE.Color(0x0f5f87);
  const shallowCol = isNight ? new THREE.Color(0x164a66) : new THREE.Color(0x2898bd);
  const skyRefCol = isNight ? new THREE.Color(0x27405f) : new THREE.Color(0xa9dcf7);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: waterUniformTime,
      uDeep: { value: deepCol },
      uShallow: { value: shallowCol },
      uSky: { value: skyRefCol },
      uFogColor: waterUniformFogColor,
      uFogDensity: waterUniformFogDensity,
      uUnderwater: waterUniformUnderwater,
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vec4 mvPos = viewMatrix * wp;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uSky;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uUnderwater;
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec2 p = vWorldPos.xz * 0.28;
        float w1 = sin(p.x * 1.45 + uTime * 1.45 + cos(p.y * 1.18 - uTime * 0.95)) * 0.5 + 0.5;
        float w2 = sin((p.x * 0.85 - p.y * 1.15) * 2.25 - uTime * 1.85) * 0.5 + 0.5;
        float w3 = sin((p.x + p.y * 0.7) * 3.8 + uTime * 2.4) * 0.5 + 0.5;
        float ripple = w1 * 0.48 + w2 * 0.34 + w3 * 0.18;
        vec3 baseCol = mix(uDeep, uShallow, ripple * 0.78);
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - clamp(abs(viewDir.y), 0.0, 1.0), 2.8);
        float crestFoam = smoothstep(0.76, 0.97, ripple) * 0.26;
        vec3 surfaceCol = mix(baseCol, uSky, clamp(fresnel * 0.58 + crestFoam, 0.0, 0.82));
        vec3 underCol = mix(vec3(0.08, 0.42, 0.52), uSky * 1.05, clamp(w3 * 0.35 + (1.0 - fresnel) * 0.55, 0.0, 0.85));
        vec3 col = mix(surfaceCol, underCol, step(0.5, uUnderwater));
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
        float alpha = mix(0.88, 0.72, step(0.5, uUnderwater));
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  if (isNight) cachedWaterShaderNight = mat;
  else cachedWaterShaderDay = mat;
  return mat;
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
    horizonApronMesh.receiveShadow = true;

    tileLayerGroup = new THREE.Group();
    landuseLayerGroup = new THREE.Group();
    parkLayerGroup = new THREE.Group();
    roadLayerGroup = new THREE.Group();
    bldgLayerGroup = new THREE.Group();
    chunkBldgLayerGroup = new THREE.Group();
    propLayerGroup = new THREE.Group();
    poiLayerGroup = new THREE.Group();
    heroLandmarkGroup = new THREE.Group();
    pcWorldRoot.add(
      horizonApronMesh,
      tileLayerGroup,
      landuseLayerGroup,
      parkLayerGroup,
      roadLayerGroup,
      bldgLayerGroup,
      chunkBldgLayerGroup,
      propLayerGroup,
      poiLayerGroup,
      heroLandmarkGroup
    );
    worldRoot.add(pcWorldRoot);
  }
  return true;
}

// ── 嚴格 500m 顯存回收（圖磚貼圖與超出距離之區塊一律 .dispose() 釋放）──
function evictFarGpuResources(playerLat, playerLng) {
  if (!Number.isFinite(playerLat) || !Number.isFinite(playerLng)) return;
  tileTexMap.forEach((rec, key) => {
    const parts = key.split("/");
    if (parts.length !== 3) return;
    const z = Number(parts[0]), tx = Number(parts[1]), ty = Number(parts[2]);
    if (!Number.isFinite(z) || !Number.isFinite(tx) || !Number.isFinite(ty)) return;
    const b = tileXYToLatLngBounds(tx, ty, z);
    const cLat = (b.north + b.south) * 0.5;
    const cLng = (b.east + b.west) * 0.5;
    const tileRadiusM = z <= 15 ? 780 : EVICT_DISTANCE_M;
    if (distMeters(playerLat, playerLng, cLat, cLng) > tileRadiusM) {
      if (rec?.tex) { try { rec.tex.dispose(); } catch (_) {} }
      tileTexMap.delete(key);
    }
  });
  if (chunkBldgLayerGroup && Number.isFinite(originLat) && Number.isFinite(originLng)) {
    const pLoc = latLngToLocalXZ(playerLat, playerLng, originLat, originLng);
    for (let i = chunkBldgLayerGroup.children.length - 1; i >= 0; i--) {
      const ch = chunkBldgLayerGroup.children[i];
      const cx = (ch.userData?.centerX || 0) + ch.position.x;
      const cz = (ch.userData?.centerZ || 0) + ch.position.z;
      if (Math.hypot(cx - pLoc.x, cz - pLoc.z) > EVICT_DISTANCE_M + 120) {
        chunkBldgLayerGroup.remove(ch);
        disposeObjectDeep(ch);
      }
    }
  }
}

// ── §1.2 1:1 開放空間與四大實景地景（硬鋪面廣場／草皮／田徑場／湖海河川＋雙層 LOD 分區森林）──
function buildShapeWithHolesXZ(outerXZ, holesXZ = []) {
  const shape = new THREE.Shape();
  shape.moveTo(outerXZ[0][0], -outerXZ[0][1]);
  for (let k = 1; k < outerXZ.length; k++) shape.lineTo(outerXZ[k][0], -outerXZ[k][1]);
  shape.closePath();
  if (Array.isArray(holesXZ)) {
    for (let hi = 0; hi < holesXZ.length; hi++) {
      const h = holesXZ[hi];
      if (!Array.isArray(h) || h.length < 3) continue;
      const path = new THREE.Path();
      path.moveTo(h[0][0], -h[0][1]);
      for (let k = 1; k < h.length; k++) path.lineTo(h[k][0], -h[k][1]);
      path.closePath();
      shape.holes.push(path);
    }
  }
  return shape;
}

function pointInLandusePoly(lat, lng, lu) {
  if (!lu || !Array.isArray(lu.polygon) || lu.polygon.length < 3) return false;
  if (lat < lu.minLat || lat > lu.maxLat || lng < lu.minLng || lng > lu.maxLng) return false;
  if (!pointInRingLatLng(lat, lng, lu.polygon)) return false;
  if (Array.isArray(lu.holes) && lu.holes.length > 0) {
    for (let hi = 0; hi < lu.holes.length; hi++) {
      if (pointInRingLatLng(lat, lng, lu.holes[hi])) return false;
    }
  }
  return true;
}

let cachedBillboardTreeMatDay = null;
let cachedBillboardTreeMatNight = null;
function getBillboardTreeMaterial(isNight) {
  if (isNight && cachedBillboardTreeMatNight) return cachedBillboardTreeMatNight;
  if (!isNight && cachedBillboardTreeMatDay) return cachedBillboardTreeMatDay;
  const c = document.createElement("canvas");
  c.width = 64; c.height = 96;
  const g = c.getContext("2d");
  g.clearRect(0, 0, 64, 96);
  // 樹幹
  g.fillStyle = isNight ? "#3a291c" : "#61442c";
  g.fillRect(28, 56, 8, 40);
  // 樹冠分層剪影
  g.fillStyle = isNight ? "#163b22" : "#2f6b32";
  g.beginPath(); g.arc(32, 42, 22, 0, Math.PI * 2); g.fill();
  g.fillStyle = isNight ? "#1f502d" : "#438a40";
  g.beginPath(); g.arc(26, 30, 16, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(40, 34, 15, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
  });
  if (isNight) cachedBillboardTreeMatNight = mat;
  else cachedBillboardTreeMatDay = mat;
  return mat;
}

function buildCrossedBillboardGeo() {
  // 兩片垂直交叉平面（僅 4 個三角形），專供 120m~360m 遠景森林 LOD 使用
  const positions = new Float32Array([
    -2.2, 0, 0,   2.2, 0, 0,   2.2, 6.2, 0,
    -2.2, 0, 0,   2.2, 6.2, 0, -2.2, 6.2, 0,
     0, 0, -2.2,  0, 0, 2.2,   0, 6.2, 2.2,
     0, 0, -2.2,  0, 6.2, 2.2, 0, 6.2, -2.2,
  ]);
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    1, 0, 0,  1, 0, 0,  1, 0, 0,
    1, 0, 0,  1, 0, 0,  1, 0, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo._pcOwned = true;
  return geo;
}

function rebuildLanduseTerrain3D(refLat, refLng, isNight, preset) {
  if (!landuseLayerGroup) return;
  clearGroupChildren(landuseLayerGroup);
  activeWaterBodies = [];
  activeWaterwaySegs = [];
  activeCoastlineSegs = [];
  activeParksMeta = [];

  const landuses = getCachedLanduses?.() || [];
  const waterways = getCachedWaterways?.() || [];
  const cosLat = Math.max(0.25, Math.cos((refLat * Math.PI) / 180));
  const useShadows = Boolean(preset?.shadows);
  const viewDist = Math.min(420, (preset?.viewDistM || 350) + 120);
  const propDensity = Number.isFinite(preset?.propDensity) ? preset.propDensity : 1.0;

  const waterMat = getWaterSurfaceMaterial(isNight);
  const bankMat = getVoxelMaterial(isNight ? 0x475569 : 0x9aa5b1, { roughness: 0.90, metalness: 0.03 });
  const hardscapeMat = getParkMaterial("path", isNight);
  const grassMat = getParkMaterial("grass", isNight);
  const colorByKind = {
    forest: isNight ? 0x16331e : 0x346435,
    farmland: isNight ? 0x364422 : 0x7b9648,
    grass: isNight ? 0x1f3f28 : 0x508c46,
    pitch: isNight ? 0x1c4a2b : 0x3e8948,
    athletic_track: isNight ? 0x6b2c22 : 0xa84332,
    sand: isNight ? 0x5e5340 : 0xcab68d,
  };

  const toXZ = (lt, lg) => [
    (lg - refLng) * METERS_PER_DEG_LAT * cosLat,
    -(lt - refLat) * METERS_PER_DEG_LAT,
  ];

  const forestPolys = [];
  const grassPolys = [];

  // 1) 渲染多邊形地景（以包圍盒距離判定避免大型河川／湖泊／海域遺漏；嚴格保留 Multipolygon 內洞與清晰分層）
  const distToBboxM = (lt, lg, minLt, maxLt, minLg, maxLg) => {
    const cLt = clamp(lt, minLt, maxLt);
    const cLg = clamp(lg, minLg, maxLg);
    return distMeters(lt, lg, cLt, cLg);
  };
  for (let i = 0; i < landuses.length && i < 200; i++) {
    const lu = landuses[i];
    if (!lu || !Array.isArray(lu.polygon) || lu.polygon.length < 3) continue;
    const bboxDist = (Number.isFinite(lu.minLat) && Number.isFinite(lu.maxLat) && Number.isFinite(lu.minLng) && Number.isFinite(lu.maxLng))
      ? distToBboxM(refLat, refLng, lu.minLat, lu.maxLat, lu.minLng, lu.maxLng)
      : distMeters(refLat, refLng, lu.centerLat, lu.centerLng);
    if (bboxDist > viewDist + 140) continue;

    if (lu.kind === "water") {
      activeWaterBodies.push({
        kind: "water",
        subKind: lu.subKind || "lake",
        isCoastline: Boolean(lu.isCoastline),
        minLat: lu.minLat, maxLat: lu.maxLat,
        minLng: lu.minLng, maxLng: lu.maxLng,
        ring: lu.polygon,
        holes: lu.holes || [],
      });
      if (lu.isCoastline || lu.subKind === "ocean") {
        const rp = lu.polygon;
        for (let ci = 0; ci < rp.length - 1; ci++) {
          const a = rp[ci], b = rp[ci + 1];
          if (a && b && Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(b[0]) && Number.isFinite(b[1])) {
            activeCoastlineSegs.push({ lat1: a[0], lng1: a[1], lat2: b[0], lng2: b[1] });
          }
        }
      }
    } else if (lu.kind === "forest" || lu.kind === "grass" || lu.kind === "hardscape" || lu.kind === "pitch" || lu.kind === "athletic_track") {
      activeParksMeta.push({
        lat: lu.centerLat, lng: lu.centerLng,
        minLat: lu.minLat, maxLat: lu.maxLat,
        minLng: lu.minLng, maxLng: lu.maxLng,
        ring: lu.polygon, holes: lu.holes || [], kind: lu.kind,
      });
      if (lu.kind === "forest") forestPolys.push(lu);
      else if (lu.kind === "grass") grassPolys.push(lu);
    }

    const outerXZ = lu.polygon.map(([lt, lg]) => toXZ(lt, lg));
    const holesXZ = Array.isArray(lu.holes)
      ? lu.holes.map((hr) => hr.map(([lt, lg]) => toXZ(lt, lg)))
      : [];

    try {
      const shape = buildShapeWithHolesXZ(outerXZ, holesXZ);
      const geo = new THREE.ShapeGeometry(shape);
      // 針對程序化平鋪貼圖材質（草皮、硬鋪面廣場、林地、農田）正規化世界座標 UV
      if (lu.kind === "hardscape" || lu.kind === "grass" || lu.kind === "forest" || lu.kind === "farmland") {
        const posAttr = geo.attributes.position;
        const uvArr = new Float32Array(posAttr.count * 2);
        const tileM = lu.kind === "hardscape" ? 6.0 : 10.0;
        for (let k = 0; k < posAttr.count; k++) {
          uvArr[k * 2] = posAttr.getX(k) / tileM;
          uvArr[k * 2 + 1] = posAttr.getY(k) / tileM;
        }
        geo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
      }
      geo.rotateX(-Math.PI * 0.5);
      geo._pcOwned = true;

      let mat = null;
      let yPos = 0.018;
      if (lu.kind === "water") {
        mat = waterMat;
        yPos = WATER_SURFACE_Y;
        // 貼地低矮淺色石緣（高 0.036m、不凸出水面，徹底消除黑色水平切邊黑線）
        for (let k = 0; k < outerXZ.length; k++) {
          const p0 = outerXZ[k];
          const p1 = outerXZ[(k + 1) % outerXZ.length];
          const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
          const slen = Math.hypot(dx, dz);
          if (slen < 2.2 || slen > 110) continue;
          const bankGeo = new THREE.BoxGeometry(0.48, 0.036, slen + 0.12);
          bankGeo._pcOwned = true;
          const bMesh = new THREE.Mesh(bankGeo, bankMat);
          bMesh.position.set((p0[0] + p1[0]) * 0.5, 0.016, (p0[1] + p1[1]) * 0.5);
          bMesh.rotation.y = Math.atan2(dx, dz);
          landuseLayerGroup.add(bMesh);
        }
      } else if (lu.kind === "hardscape") {
        mat = hardscapeMat;
        yPos = 0.024;
      } else if (lu.kind === "grass" || lu.kind === "forest" || lu.kind === "farmland") {
        mat = grassMat;
        yPos = lu.kind === "grass" ? 0.020 : 0.018;
      } else if (lu.kind === "athletic_track") {
        mat = getVoxelMaterial(colorByKind.athletic_track, { roughness: 0.90, metalness: 0.02 });
        yPos = 0.026;
      } else if (lu.kind === "pitch") {
        mat = getVoxelMaterial(colorByKind.pitch, { roughness: 0.90, metalness: 0.02 });
        yPos = 0.028;
      } else {
        mat = getVoxelMaterial(colorByKind[lu.kind] || colorByKind.grass, { roughness: 0.92, metalness: 0.02 });
        yPos = 0.018;
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = yPos;
      if (lu.kind === "water") {
        mesh.renderOrder = 1;
      } else {
        mesh.receiveShadow = useShadows;
      }
      landuseLayerGroup.add(mesh);
    } catch (_) {}
  }

  // 2) 渲染線段水道（完整涵蓋 river/canal/stream/drain/ditch，置於 WATER_SURFACE_Y 並附貼地淺色石岸）
  for (let i = 0; i < waterways.length && i < 110; i++) {
    const ww = waterways[i];
    if (!ww || !Array.isArray(ww.points) || ww.points.length < 2) continue;
    const widthM = clamp(Number(ww.widthM || 6.0), 2.8, 36);
    for (let j = 0; j < ww.points.length - 1; j++) {
      try {
        const a = ww.points[j], b = ww.points[j + 1];
        if (!a || !b || !Number.isFinite(a[0]) || !Number.isFinite(a[1]) || !Number.isFinite(b[0]) || !Number.isFinite(b[1])) continue;
        const p0 = toXZ(a[0], a[1]);
        const p1 = toXZ(b[0], b[1]);
        const midX = (p0[0] + p1[0]) * 0.5;
        const midZ = (p0[1] + p1[1]) * 0.5;
        if (Math.hypot(midX, midZ) > viewDist + 80) continue;
        const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
        const len = Math.hypot(dx, dz);
        if (!Number.isFinite(len) || len < 0.8) continue;
        const yaw = Math.atan2(dx, dz);

        activeWaterwaySegs.push({
          lat1: a[0], lng1: a[1], lat2: b[0], lng2: b[1],
          halfW: widthM * 0.5, kind: ww.kind || "stream",
        });

        const wGeo = new THREE.PlaneGeometry(widthM, len + 0.8);
        wGeo.rotateX(-Math.PI * 0.5);
        wGeo._pcOwned = true;
        const wMesh = new THREE.Mesh(wGeo, waterMat);
        wMesh.position.set(midX, WATER_SURFACE_Y, midZ);
        wMesh.rotation.y = yaw;
        wMesh.renderOrder = 1;
        landuseLayerGroup.add(wMesh);

        // 兩岸貼地石砌護岸（低矮不凸出、無黑線裂縫）
        const perpX = dz / len, perpZ = -dx / len;
        const bankGeo = new THREE.BoxGeometry(0.45, 0.036, len + 0.4);
        bankGeo._pcOwned = true;
        for (const side of [-1, 1]) {
          const bMesh = new THREE.Mesh(bankGeo, bankMat);
          bMesh.position.set(midX + perpX * (widthM * 0.5 + 0.24) * side, 0.016, midZ + perpZ * (widthM * 0.5 + 0.24) * side);
          bMesh.rotation.y = yaw;
          landuseLayerGroup.add(bMesh);
        }
      } catch (_) {}
    }
  }

  // 3) §1.2 雙層 LOD 分區森林系統（120m 內 3D InstancedMesh 上限 900 棵；120~360m 遠景交叉十字片）
  if (propDensity > 0 && (forestPolys.length > 0 || grassPolys.length > 0)) {
    const nearTrees = []; // <= 120m (3D)
    const farTrees = [];  // 120m ~ 360m (crossed billboard)
    const max3d = Math.round(MAX_3D_FOREST_TREES * propDensity);
    const maxFar = Math.round(700 * propDensity);

    const bldgsRef = getCachedBuildings?.() || [];
    const roadsRef = getCachedRoads?.() || [];
    const isBlockedTreeSpot = (lt, lg, x, z) => {
      if (Math.hypot(x, z) < 6) return true;
      // 避開道路與橋梁
      for (let r = 0; r < roadsRef.length; r++) {
        const rd = roadsRef[r];
        if (!rd || !Array.isArray(rd.points)) continue;
        const hw = Number(rd.widthM || 7) * 0.5 + 2.2;
        for (let k = 0; k < rd.points.length - 1; k++) {
          const p0 = toXZ(rd.points[k][0], rd.points[k][1]);
          const p1 = toXZ(rd.points[k + 1][0], rd.points[k + 1][1]);
          if (distPointToSegSq(x, z, p0[0], p0[1], p1[0], p1[1]) < hw * hw) return true;
        }
      }
      // 避開真實建物
      for (let b = 0; b < bldgsRef.length; b++) {
        const bd = bldgsRef[b];
        if (!bd || bd.isElevatedPart || lt < bd.minLat || lt > bd.maxLat || lg < bd.minLng || lg > bd.maxLng) continue;
        if (pointInRingLatLng(lt, lg, bd.polygon)) return true;
      }
      // 嚴格全域水域排除（湖／池／河／運河／水庫／海岸海側＋2.0m 岸線安全緩衝，零容忍水面長樹）
      if (isPointInOrNearWater(lt, lg, 2.0)) return true;
      return false;
    };

    const scatterInPolys = (polys, gridM, spawnProb) => {
      for (let pi = 0; pi < polys.length; pi++) {
        const lu = polys[pi];
        const minXZ = toXZ(lu.maxLat, lu.minLng);
        const maxXZ = toXZ(lu.minLat, lu.maxLng);
        const x0 = Math.max(-350, Math.floor(Math.min(minXZ[0], maxXZ[0]) / gridM) * gridM);
        const x1 = Math.min(350, Math.ceil(Math.max(minXZ[0], maxXZ[0]) / gridM) * gridM);
        const z0 = Math.max(-350, Math.floor(Math.min(minXZ[1], maxXZ[1]) / gridM) * gridM);
        const z1 = Math.min(350, Math.ceil(Math.max(minXZ[1], maxXZ[1]) / gridM) * gridM);
        for (let gx = x0; gx <= x1; gx += gridM) {
          for (let gz = z0; gz <= z1; gz += gridM) {
            if (nearTrees.length >= max3d && farTrees.length >= maxFar) return;
            const dOrigin = Math.hypot(gx, gz);
            if (dOrigin > 355) continue;
            const wLat = refLat - gz / METERS_PER_DEG_LAT;
            const wLng = refLng + gx / (METERS_PER_DEG_LAT * cosLat);
            const s1 = hashSeed(Math.round(wLat * 5000), Math.round(wLng * 5000));
            if (s1 > spawnProb) continue;
            const s2 = hashSeed(Math.round(wLat * 5000) + 17, Math.round(wLng * 5000) - 31);
            const tx = gx + (s1 - 0.5) * gridM * 0.72;
            const tz = gz + (s2 - 0.5) * gridM * 0.72;
            const tLat = refLat - tz / METERS_PER_DEG_LAT;
            const tLng = refLng + tx / (METERS_PER_DEG_LAT * cosLat);
            if (!pointInLandusePoly(tLat, tLng, lu)) continue;
            if (isBlockedTreeSpot(tLat, tLng, tx, tz)) continue;
            const entry = { x: tx, z: tz, sc: 0.82 + s2 * 0.65, yaw: s1 * Math.PI * 2, isConifer: s2 > 0.55 };
            if (dOrigin <= 120) {
              if (nearTrees.length < max3d) nearTrees.push(entry);
            } else if (farTrees.length < maxFar) {
              farTrees.push(entry);
            }
          }
        }
      }
    };

    scatterInPolys(forestPolys, 10.5, 0.76);
    scatterInPolys(grassPolys, 22.0, 0.28);

    const dummy = new THREE.Object3D();
    // Tier 1: 近景 3D 森林 InstancedMesh（依區域自動切換針葉／闊葉風格）
    if (nearTrees.length > 0) {
      const preferConifer = activeRegionPack === "europe" || activeRegionPack === "north_america";
      const tGeo = new THREE.CylinderGeometry(0.18, 0.30, 2.7, 5); tGeo._pcOwned = true;
      const broadGeo = new THREE.DodecahedronGeometry(1.95, 0); broadGeo._pcOwned = true;
      const coneGeo = new THREE.ConeGeometry(1.65, 4.6, 6); coneGeo._pcOwned = true;
      const tMat = getVoxelMaterial(isNight ? 0x3b2a1c : 0x6b4c32, { roughness: 0.94, metalness: 0.02 });
      const bMat = getVoxelMaterial(isNight ? 0x194225 : 0x387b3b, { roughness: 0.88, metalness: 0.02 });
      const cMat = getVoxelMaterial(isNight ? 0x143823 : 0x2b6334, { roughness: 0.88, metalness: 0.02 });

      const broadList = [];
      const coneList = [];
      for (let i = 0; i < nearTrees.length; i++) {
        const p = nearTrees[i];
        if ((preferConifer && p.isConifer) || (!preferConifer && p.sc > 1.25)) coneList.push(p);
        else broadList.push(p);
      }

      const instT = new THREE.InstancedMesh(tGeo, tMat, nearTrees.length);
      nearTrees.forEach((p, idx) => {
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.sc, p.sc, p.sc);
        dummy.position.set(p.x, 1.35 * p.sc, p.z);
        dummy.updateMatrix();
        instT.setMatrixAt(idx, dummy.matrix);
      });
      landuseLayerGroup.add(finalizeInstancedMesh(instT));

      if (broadList.length > 0) {
        const instB = new THREE.InstancedMesh(broadGeo, bMat, broadList.length);
        broadList.forEach((p, idx) => {
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(p.sc * 1.05, p.sc * 0.92, p.sc * 1.05);
          dummy.position.set(p.x, 3.65 * p.sc, p.z);
          dummy.updateMatrix();
          instB.setMatrixAt(idx, dummy.matrix);
        });
        landuseLayerGroup.add(finalizeInstancedMesh(instB));
      }
      if (coneList.length > 0) {
        const instC = new THREE.InstancedMesh(coneGeo, cMat, coneList.length);
        coneList.forEach((p, idx) => {
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(p.sc, p.sc, p.sc);
          dummy.position.set(p.x, 4.15 * p.sc, p.z);
          dummy.updateMatrix();
          instC.setMatrixAt(idx, dummy.matrix);
        });
        landuseLayerGroup.add(finalizeInstancedMesh(instC));
      }
    }

    // Tier 2: 遠景 120m~360m 交叉十字片 InstancedMesh（單一 Draw Call 呈現整片山林）
    if (farTrees.length > 0) {
      const bbGeo = buildCrossedBillboardGeo();
      const bbMat = getBillboardTreeMaterial(isNight);
      const instFar = new THREE.InstancedMesh(bbGeo, bbMat, farTrees.length);
      farTrees.forEach((p, idx) => {
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.sc, p.sc, p.sc);
        dummy.position.set(p.x, 0, p.z);
        dummy.updateMatrix();
        instFar.setMatrixAt(idx, dummy.matrix);
      });
      landuseLayerGroup.add(finalizeInstancedMesh(instFar));
    }
  }
}

// ── §1.1 全域關閉商業／租車／停車場等 3D 懸浮看板，保持寫實街道視覺純淨 ──
function rebuildLandmarkSigns3D() {
  if (!poiLayerGroup) return;
  clearGroupChildren(poiLayerGroup);
}

// ── Hero Landmarks (landmarks_registry.json) Draco .glb 動態串流與 500m 顯存釋放槽 ──
let landmarksRegistryData = null;
let landmarksRegistryLoading = false;
let gltfLoaderPromise = null;
const loadedHeroLandmarks = new Map(); // id -> { state: "loading"|"ready"|"err", entry, root }

function ensureLandmarksRegistryLoaded() {
  if (landmarksRegistryData || landmarksRegistryLoading) return;
  landmarksRegistryLoading = true;
  fetch("./landmarks_registry.json")
    .then((r) => (r && r.ok ? r.json() : null))
    .then((j) => {
      if (j && Array.isArray(j.landmarks)) landmarksRegistryData = j;
      pendingAsyncRebuild = true;
    })
    .catch(() => {})
    .finally(() => { landmarksRegistryLoading = false; });
}

function getActiveHeroHideZones(refLat, refLng) {
  const zones = [];
  if (!landmarksRegistryData || !Array.isArray(landmarksRegistryData.landmarks)) return zones;
  landmarksRegistryData.landmarks.forEach((lm) => {
    if (!lm || !lm.glbUrl) return;
    const d = distMeters(refLat, refLng, lm.lat, lm.lng);
    if (d <= Number(lm.loadRadiusM || 450)) {
      zones.push({ lat: lm.lat, lng: lm.lng, radiusM: Number(lm.hideOsmRadiusM || 55) });
    }
  });
  return zones;
}

async function getDracoGltfLoader(dracoPath) {
  if (gltfLoaderPromise) return gltfLoaderPromise;
  gltfLoaderPromise = (async () => {
    const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
      import("https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js"),
      import("https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/DRACOLoader.js"),
    ]);
    const draco = new DRACOLoader();
    draco.setDecoderPath(dracoPath || "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    return loader;
  })();
  return gltfLoaderPromise;
}

function disposeGltfDeep(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry) { try { obj.geometry.dispose(); } catch (_) {} }
    const mats = Array.isArray(obj.material) ? obj.material : (obj.material ? [obj.material] : []);
    mats.forEach((m) => {
      if (!m) return;
      ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap"].forEach((k) => {
        if (m[k] && typeof m[k].dispose === "function") { try { m[k].dispose(); } catch (_) {} }
      });
      try { m.dispose(); } catch (_) {}
    });
  });
}

function syncHeroLandmarksRegistry3D(playerLat, playerLng, refLat, refLng) {
  ensureLandmarksRegistryLoaded();
  if (!heroLandmarkGroup || !landmarksRegistryData?.landmarks) return;
  const list = landmarksRegistryData.landmarks;

  for (let i = 0; i < list.length; i++) {
    const lm = list[i];
    if (!lm || !lm.id || !lm.glbUrl) continue;
    const d = distMeters(playerLat, playerLng, lm.lat, lm.lng);
    const loadR = Number(lm.loadRadiusM || 450);
    const unloadR = Number(lm.unloadRadiusM || Math.max(500, loadR + 60));
    const rec = loadedHeroLandmarks.get(lm.id);

    if (d > unloadR) {
      if (rec?.root) {
        heroLandmarkGroup.remove(rec.root);
        disposeGltfDeep(rec.root);
      }
      loadedHeroLandmarks.delete(lm.id);
      continue;
    }

    if (d <= loadR && !rec) {
      const slot = { state: "loading", entry: lm, root: null };
      loadedHeroLandmarks.set(lm.id, slot);
      getDracoGltfLoader(landmarksRegistryData.dracoDecoderPath)
        .then((loader) => new Promise((res, rej) => loader.load(lm.glbUrl, res, undefined, rej)))
        .then((gltf) => {
          const cur = loadedHeroLandmarks.get(lm.id);
          if (!cur || !gltf?.scene) {
            if (gltf?.scene) disposeGltfDeep(gltf.scene);
            return;
          }
          const root = gltf.scene;
          const sc = Number(lm.scale || 1);
          root.scale.set(sc, sc, sc);
          root.rotation.y = ((Number(lm.yawDeg) || 0) * Math.PI) / 180;
          const loc = latLngToLocalXZ(lm.lat, lm.lng, originLat ?? refLat, originLng ?? refLng);
          root.position.set(loc.x, Number(lm.yOffsetM || 0), loc.z);
          cur.state = "ready";
          cur.root = root;
          heroLandmarkGroup.add(root);
        })
        .catch(() => {
          const cur = loadedHeroLandmarks.get(lm.id);
          if (cur) cur.state = "err";
        });
    } else if (rec?.state === "ready" && rec.root) {
      const loc = latLngToLocalXZ(lm.lat, lm.lng, refLat, refLng);
      rec.root.position.set(loc.x, Number(lm.yOffsetM || 0), loc.z);
    }
  }
}

// ── 公園與鋪面專屬程序化材質池（512x512 無縫草地泥土／石板磚鋪面／水面，支援各向異性濾波）──
function getParkMaterial(kind, isNight) {
  const key = `pk_${kind}_${isNight ? "n" : "d"}`;
  if (parkMatCache.has(key)) return parkMatCache.get(key);

  if (kind === "grass") {
    const c = document.createElement("canvas");
    c.width = 512; c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = isNight ? "#1c3824" : "#4a8440";
    g.fillRect(0, 0, 512, 512);
    // 割草條紋與草皮自然層次
    g.fillStyle = isNight ? "rgba(38,76,46,0.30)" : "rgba(102,164,80,0.28)";
    for (let x = 0; x < 512; x += 64) g.fillRect(x, 0, 32, 512);
    // 柔和泥土斑塊增加自然度
    for (let p = 0; p < 36; p++) {
      const cx = (p * 149 + 37) % 512;
      const cy = (p * 223 + 61) % 512;
      const r = 14 + (p % 18);
      g.fillStyle = isNight ? "rgba(52,44,32,0.16)" : "rgba(116,96,62,0.15)";
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    }
    // 細草葉微粒
    for (let i = 0; i < 2400; i++) {
      const px = (i * 89 + ((i * 17) & 31)) % 512;
      const py = (i * 173 + ((i * 29) & 31)) % 512;
      g.fillStyle = i % 3 === 0
        ? (isNight ? "rgba(16,40,22,0.48)" : "rgba(48,98,42,0.38)")
        : (isNight ? "rgba(58,108,64,0.30)" : "rgba(146,198,104,0.34)");
      g.fillRect(px, py, 2, 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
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
    c.width = 512; c.height = 512;
    const g = c.getContext("2d");
    g.fillStyle = isNight ? "#52524c" : "#cfc5b2";
    g.fillRect(0, 0, 512, 512);
    const bw = 64, bh = 64;
    for (let row = 0; row < 8; row++) {
      const off = (row % 2) * 32;
      for (let col = -1; col <= 8; col++) {
        const x = col * bw + off;
        const y = row * bh;
        const h = (row * 19 + (col + 5) * 11) & 3;
        g.fillStyle = isNight
          ? ["#4e4e48", "#56554f", "#484944", "#5b5a53"][h]
          : ["#d4cab8", "#cbc0ac", "#dbd2c1", "#c5baa5"][h];
        g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      }
    }
    g.strokeStyle = isNight ? "rgba(22,24,26,0.52)" : "rgba(118,106,88,0.42)";
    g.lineWidth = 2;
    for (let y = 0; y <= 512; y += bh) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
    }
    for (let i = 0; i < 900; i++) {
      const px = (i * 113) % 512;
      const py = (i * 197) % 512;
      g.fillStyle = i % 2 === 0 ? "rgba(255,255,255,0.06)" : "rgba(40,36,30,0.08)";
      g.fillRect(px, py, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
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
  const padDeg = padM / METERS_PER_DEG_LAT;
  for (let i = 0; i < activeParksMeta.length; i++) {
    const pk = activeParksMeta[i];
    if (lat < pk.minLat - padDeg || lat > pk.maxLat + padDeg || lng < pk.minLng - padDeg || lng > pk.maxLng + padDeg) {
      continue;
    }
    if (Array.isArray(pk.ring) && pk.ring.length >= 3) {
      if (isPointInPolygon(lat, lng, pk.ring)) return true;
    }
  }
  for (let i = 0; i < activeWaterBodies.length; i++) {
    const wb = activeWaterBodies[i];
    if (lat < wb.minLat - padDeg || lat > wb.maxLat + padDeg || lng < wb.minLng - padDeg || lng > wb.maxLng + padDeg) {
      continue;
    }
    if (Array.isArray(wb.ring) && wb.ring.length >= 3 && pointInRingLatLng(lat, lng, wb.ring)) return true;
  }
  return false;
}

// ── §1.2 1:1 渲染真實 OSM 行人步道（一般鋪面強制貼地 Y=0.022 嚴禁浮空；真實人行橋補齊引道、橋墩與碰撞）──
function rebuildParks3D(refLat, refLng, isNight, preset = null) {
  if (!parkLayerGroup) return;
  clearGroupChildren(parkLayerGroup);
  activeBridgeDecks = activeBridgeDecks.filter((bd) => bd && !bd.isFootBridge);

  const footways = getCachedFootways?.() || [];
  if (footways.length === 0) return;

  const useShadows = Boolean(preset?.shadows);
  const viewDist = Math.min(340, (preset?.viewDistM || 320));
  const cosLat = Math.max(0.25, Math.cos((refLat * Math.PI) / 180));
  const pathMat = getParkMaterial("path", isNight);
  const railMat = getVoxelMaterial(isNight ? 0x475569 : 0x94a3b8, { roughness: 0.72, metalness: 0.28 });

  let segCount = 0;
  for (let i = 0; i < footways.length && segCount < 300; i++) {
    try {
      const fw = footways[i];
      if (!fw || !Array.isArray(fw.points) || fw.points.length < 2) continue;
      const widthM = clamp(Number(fw.widthM || 2.4), 1.8, 4.2);
      const isBridge = Boolean(fw.isBridge);
      const baseY = isBridge ? clamp(Number(fw.elevM || 3.8), 2.8, 8.0) : 0.022;
      const ptCount = fw.points.length;

      for (let j = 0; j < ptCount - 1 && segCount < 300; j++) {
        const p0 = latLngToLocalXZ(fw.points[j][0], fw.points[j][1], refLat, refLng);
        const p1 = latLngToLocalXZ(fw.points[j + 1][0], fw.points[j + 1][1], refLat, refLng);
        const midX = (p0.x + p1.x) * 0.5;
        const midZ = (p0.z + p1.z) * 0.5;
        if (!Number.isFinite(midX) || !Number.isFinite(midZ) || Math.hypot(midX, midZ) > viewDist) continue;
        const dx = p1.x - p0.x, dz = p1.z - p0.z;
        const len = Math.hypot(dx, dz);
        if (!Number.isFinite(len) || len < 0.8) continue;
        const yaw = Math.atan2(dx, dz);

        const geo = new THREE.PlaneGeometry(widthM, len + 0.35);
        const uv = geo.attributes.uv;
        for (let ui = 0; ui < uv.count; ui++) {
          uv.setXY(ui, uv.getX(ui) * (widthM / 3.0), uv.getY(ui) * (len / 3.0));
        }
        uv.needsUpdate = true;
        geo.rotateX(-Math.PI * 0.5);
        geo._pcOwned = true;
        const mesh = new THREE.Mesh(geo, pathMat);
        mesh.position.set(midX, baseY + (isBridge ? 0.04 : (segCount % 8) * 0.0005), midZ);
        mesh.rotation.y = yaw;
        mesh.receiveShadow = useShadows;
        parkLayerGroup.add(mesh);

        if (isBridge) {
          const deckGeo = new THREE.BoxGeometry(widthM + 0.4, 0.34, len + 0.25);
          deckGeo._pcOwned = true;
          const deck = new THREE.Mesh(deckGeo, railMat);
          deck.position.set(midX, baseY - 0.17, midZ);
          deck.rotation.y = yaw;
          parkLayerGroup.add(deck);

          // 橋墩支撐落地防浮空
          const pierH = Math.max(1.5, baseY + 0.2);
          const pierGeo = new THREE.BoxGeometry(0.65, pierH, 0.65);
          pierGeo._pcOwned = true;
          const pier = new THREE.Mesh(pierGeo, railMat);
          pier.position.set(midX, pierH * 0.5 - 0.2, midZ);
          parkLayerGroup.add(pier);

          const isStart = j === 0;
          const isEnd = j === ptCount - 2;
          const rampLenM = Math.min(14, Math.max(8, baseY * 2.6));
          activeBridgeDecks.push({
            x1: p0.x, z1: p0.z, x2: p1.x, z2: p1.z,
            halfW: widthM * 0.5 + 0.85,
            elevM: baseY,
            hasStartRamp: isStart,
            hasEndRamp: isEnd,
            rampLenM,
            refLat, refLng, cosLat,
            isFootBridge: true,
          });

          const nx = dx / len, nz = dz / len;
          const addFootRamp = (endX, endZ, dirSign) => {
            const slopeLen = Math.hypot(rampLenM, baseY);
            const pitch = Math.atan2(baseY, rampLenM);
            const rGeo = new THREE.BoxGeometry(widthM + 0.3, 0.30, slopeLen);
            rGeo._pcOwned = true;
            const rMesh = new THREE.Mesh(rGeo, railMat);
            rMesh.position.set(endX + nx * dirSign * (rampLenM * 0.5), baseY * 0.5 - 0.14, endZ + nz * dirSign * (rampLenM * 0.5));
            rMesh.rotation.order = "YXZ";
            rMesh.rotation.y = Math.atan2(nx * dirSign, nz * dirSign);
            rMesh.rotation.x = pitch;
            parkLayerGroup.add(rMesh);
          };
          if (isStart) addFootRamp(p0.x, p0.z, -1);
          if (isEnd) addFootRamp(p1.x, p1.z, 1);
        }
        segCount++;
      }
    } catch (_) {}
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
  const baseTex = getUrbanBaseTexture(isNight);
  if (horizonApronMesh?.material) {
    horizonApronMesh.material.map = baseTex;
    horizonApronMesh.material.color.setHex(0xffffff);
    horizonApronMesh.material.needsUpdate = true;
    horizonApronMesh.position.y = -0.025;
  }

  // 全距離統一使用高解析程序化無縫鋪面地磚（Y=0.00），徹底淘汰模糊放大 2D 地圖字樣與像素塊
  const spanM = 840;
  const tileM = 5.2;
  const geo = new THREE.PlaneGeometry(spanM, spanM);
  const uv = geo.attributes.uv;
  const rep = spanM / tileM;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * rep, uv.getY(i) * rep);
  }
  uv.needsUpdate = true;
  geo.rotateX(-Math.PI * 0.5);
  geo._pcOwned = true;

  const mat = new THREE.MeshLambertMaterial({
    map: baseTex,
    color: 0xffffff,
  });
  mat._pcOwned = true;
  const groundMesh = new THREE.Mesh(geo, mat);
  groundMesh.position.set(0, 0.0, 0);
  groundMesh.receiveShadow = Boolean(getPcQualityPreset()?.shadows);
  tileLayerGroup.add(groundMesh);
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

function rebuildRoads3D(refLat, refLng, isNight, preset = null) {
  clearGroupChildren(roadLayerGroup);
  lastRoadSegments = [];
  // 僅清除舊道路橋面，保留 rebuildParks3D 剛建立之人行橋面
  activeBridgeDecks = activeBridgeDecks.filter((bd) => bd && bd.isFootBridge);
  const useShadows = Boolean(preset?.shadows);
  const propDensity = Number.isFinite(preset?.propDensity) ? preset.propDensity : 1.0;
  const cosLat = Math.max(0.25, Math.cos((refLat * Math.PI) / 180));

  const bldgMasks = buildLocalBldgMasks(refLat, refLng);
  const osmRoads = getCachedRoads?.() || [];
  const segments = [];

  if (osmRoads.length > 0) {
    for (let i = 0; i < osmRoads.length; i++) {
      try {
        const r = osmRoads[i];
        if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;
        const isRail = Boolean(r.isRail);
        const isBridge = Boolean(r.isBridge || (Number(r.elevM || 0) >= 2.2));
        const elevM = isBridge ? clamp(Number(r.elevM || 4.4), 3.2, 16) : 0;
        const lanes = Number(r.lanes || (r.isWide ? 4 : 2));
        const isOneway = Boolean(r.isOneway);
        const onewayReverse = Boolean(r.onewayReverse);

        // 先去除重複／無效節點，避免相鄰零長度線段產生 NaN 法向量
        const cleanPts = [];
        for (let k = 0; k < r.points.length; k++) {
          const pt = r.points[k];
          if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
          const xz = latLngToLocalXZ(pt[0], pt[1], refLat, refLng);
          if (!Number.isFinite(xz.x) || !Number.isFinite(xz.z)) continue;
          if (cleanPts.length > 0) {
            const prev = cleanPts[cleanPts.length - 1];
            if (Math.hypot(xz.x - prev.x, xz.z - prev.z) < 0.15) continue;
          }
          cleanPts.push(xz);
        }
        const ptLen = cleanPts.length;
        if (ptLen < 2) continue;

        for (let j = 0; j < ptLen - 1; j++) {
          const p0 = cleanPts[j];
          const p1 = cleanPts[j + 1];
          const midDist = Math.hypot((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5);
          if (!Number.isFinite(midDist) || midDist > 360) continue;
          const len = Math.hypot(p1.x - p0.x, p1.z - p0.z);
          if (!Number.isFinite(len) || len < 0.35) continue;

          // 道路防穿建築：僅在線段完全埋於建築內部（in0 && in1 && inM）才濾除，不再因中點擦過騎樓／建物邊角就整段消失
          if (!isBridge && !isRail && bldgMasks.length > 0) {
            const in0 = isPointInAnyLocalMask(p0.x, p0.z, bldgMasks);
            const in1 = isPointInAnyLocalMask(p1.x, p1.z, bldgMasks);
            const inM = isPointInAnyLocalMask((p0.x + p1.x) * 0.5, (p0.z + p1.z) * 0.5, bldgMasks);
            if (in0 && in1 && inM) continue;
          }

          segments.push({
            x1: p0.x, z1: p0.z, x2: p1.x, z2: p1.z,
            midDist,
            widthM: clamp(Number(r.widthM || (isRail ? 4.4 : 7.2)), isRail ? 3.2 : 3.8, 22.0),
            lanes,
            isOneway,
            onewayReverse,
            hasCenterline: Boolean(r.hasCenterline),
            isWide: Boolean(r.isWide),
            isRail,
            isBridge,
            isBridgeStart: false,
            isBridgeEnd: false,
            elevM,
          });
        }
      } catch (_) {}
    }
  }

  // 依距離玩家由近到遠排序，確保玩家周邊與視野核心路段 100% 優先繪製不被截斷
  if (segments.length > 1) {
    segments.sort((a, b) => (a.midDist || 0) - (b.midDist || 0));
  }

  if (segments.length === 0) {
    const offsets = [-140, -70, 0, 70, 140];
    offsets.forEach((off) => {
      const isMain = off === 0;
      segments.push({
        x1: -220, z1: off, x2: 220, z2: off, midDist: Math.abs(off),
        widthM: isMain ? 12.0 : 8.0, lanes: isMain ? 4 : 2, isOneway: false, onewayReverse: false,
        hasCenterline: true, isWide: isMain, isRail: false, isBridge: false, isBridgeStart: false, isBridgeEnd: false, elevM: 0,
      });
      segments.push({
        x1: off, z1: -220, x2: off, z2: 220, midDist: Math.abs(off),
        widthM: isMain ? 12.0 : 8.0, lanes: isMain ? 4 : 2, isOneway: false, onewayReverse: false,
        hasCenterline: true, isWide: isMain, isRail: false, isBridge: false, isBridgeStart: false, isBridgeEnd: false, elevM: 0,
      });
    });
  }

  const maxSegs = Math.min(segments.length, 860);

  // 全域偵測真實橋梁開放起迄端（跨圖磚／跨 Way 切分時僅對未與其他橋段相接之端點補建平滑引道）
  const bridgeIdxList = [];
  for (let i = 0; i < maxSegs; i++) {
    if (segments[i].isBridge && !segments[i].isRail) bridgeIdxList.push(i);
  }
  for (let a = 0; a < bridgeIdxList.length; a++) {
    const s = segments[bridgeIdxList[a]];
    let startLinked = false;
    let endLinked = false;
    for (let b = 0; b < bridgeIdxList.length; b++) {
      if (a === b) continue;
      const o = segments[bridgeIdxList[b]];
      if (!startLinked && (Math.hypot(s.x1 - o.x1, s.z1 - o.z1) < 3.4 || Math.hypot(s.x1 - o.x2, s.z1 - o.z2) < 3.4)) {
        startLinked = true;
      }
      if (!endLinked && (Math.hypot(s.x2 - o.x1, s.z2 - o.z1) < 3.4 || Math.hypot(s.x2 - o.x2, s.z2 - o.z2) < 3.4)) {
        endLinked = true;
      }
      if (startLinked && endLinked) break;
    }
    s.isBridgeStart = !startLinked;
    s.isBridgeEnd = !endLinked;
  }

  const curbMat = getVoxelMaterial(isNight ? 0x3b4454 : 0x8b929a, { roughness: 0.9, metalness: 0.04 });
  const bridgeMat = getVoxelMaterial(isNight ? 0x475569 : 0x9ca3af, { roughness: 0.88, metalness: 0.06 });
  const ballastMat = getVoxelMaterial(isNight ? 0x333840 : 0x6b655c, { roughness: 0.95, metalness: 0.02 });
  const railSteelMat = getVoxelMaterial(isNight ? 0x64748b : 0x94a3b8, { roughness: 0.42, metalness: 0.65 });
  const sleeperMat = getVoxelMaterial(isNight ? 0x3b2d22 : 0x5c4636, { roughness: 0.92, metalness: 0.02 });
  const cwMat = getCrosswalkMaterial();
  const barrierPositions = [];
  const bridgePiers = [];
  const railSleepers = [];

  for (let i = 0; i < maxSegs; i++) {
    try {
      const s = segments[i];
      const dx = s.x2 - s.x1;
      const dz = s.z2 - s.z1;
      const len = Math.hypot(dx, dz);
      if (!Number.isFinite(len) || len < 0.35) continue;
      const midX = (s.x1 + s.x2) * 0.5;
      const midZ = (s.z1 + s.z2) * 0.5;
      const yaw = Math.atan2(dx, dz);
      if (!Number.isFinite(yaw)) continue;
      const roadW = s.widthM;
      const baseY = s.isBridge ? s.elevM : 0;

      if (!s.isRail && !s.isBridge) {
        lastRoadSegments.push({
          x1: s.x1, z1: s.z1, x2: s.x2, z2: s.z2,
          midX, midZ, len, dx, dz, yaw, roadW,
          hasCenterline: s.hasCenterline,
        });
      }

      if (s.isRail) {
        const balGeo = new THREE.BoxGeometry(roadW, 0.16, len + 0.35); balGeo._pcOwned = true;
        const balMesh = new THREE.Mesh(balGeo, ballastMat);
        balMesh.position.set(midX, baseY + 0.08, midZ);
        balMesh.rotation.y = yaw;
        balMesh.receiveShadow = useShadows;
        roadLayerGroup.add(balMesh);

        const railGeo = new THREE.BoxGeometry(0.14, 0.14, len + 0.25); railGeo._pcOwned = true;
        const perpX = dz / len, perpZ = -dx / len;
        for (const side of [-0.72, 0.72]) {
          const rMesh = new THREE.Mesh(railGeo, railSteelMat);
          rMesh.position.set(midX + perpX * side, baseY + 0.20, midZ + perpZ * side);
          rMesh.rotation.y = yaw;
          roadLayerGroup.add(rMesh);
        }
        if (railSleepers.length < 280) {
          const step = 1.65;
          const cnt = Math.min(24, Math.floor(len / step));
          for (let k = 0; k < cnt && railSleepers.length < 280; k++) {
            const frac = (k + 0.5) / cnt;
            railSleepers.push({ x: s.x1 + dx * frac, y: baseY + 0.17, z: s.z1 + dz * frac, yaw });
          }
        }
        if (s.isBridge && bridgePiers.length < 85) {
          const nPiers = Math.max(1, Math.floor(len / 18));
          for (let p = 0; p < nPiers && bridgePiers.length < 85; p++) {
            const frac = (p + 0.5) / nPiers;
            bridgePiers.push({ x: s.x1 + dx * frac, z: s.z1 + dz * frac, h: baseY + 0.3, yaw });
          }
        }
        continue;
      }

      const rMat = getAsphaltRoadMaterial(s.lanes, s.isOneway, s.hasCenterline, s.isWide, isNight, activeRegionPack);

      if (s.isBridge) {
        // §1.2 橋面板、橋墩（直抵地面以下 -0.35m）、兩側護欄，以及起迄端帶柏油路面與護欄的平滑引道斜坡
        const deckGeo = new THREE.BoxGeometry(roadW + 1.4, 0.65, len + 0.55); deckGeo._pcOwned = true;
        const deckMesh = new THREE.Mesh(deckGeo, bridgeMat);
        deckMesh.position.set(midX, baseY - 0.32, midZ);
        deckMesh.rotation.y = yaw;
        deckMesh.receiveShadow = useShadows;
        deckMesh.castShadow = useShadows;
        roadLayerGroup.add(deckMesh);

        const paraGeo = new THREE.BoxGeometry(0.42, 0.92, len + 0.40); paraGeo._pcOwned = true;
        const perpX = dz / len, perpZ = -dx / len;
        for (const side of [-1, 1]) {
          const pMesh = new THREE.Mesh(paraGeo, curbMat);
          pMesh.position.set(midX + perpX * (roadW * 0.5 + 0.48) * side, baseY + 0.46, midZ + perpZ * (roadW * 0.5 + 0.48) * side);
          pMesh.rotation.y = yaw;
          roadLayerGroup.add(pMesh);
        }
        const nPiers = Math.max(1, Math.floor(len / 15));
        for (let p = 0; p < nPiers && bridgePiers.length < 96; p++) {
          const frac = (p + 0.5) / nPiers;
          bridgePiers.push({ x: s.x1 + dx * frac, z: s.z1 + dz * frac, h: baseY + 0.35, yaw });
        }

        const rampLenM = clamp(baseY * 3.2, 12, 24);
        activeBridgeDecks.push({
          x1: s.x1, z1: s.z1, x2: s.x2, z2: s.z2,
          halfW: roadW * 0.5 + 1.4,
          elevM: baseY,
          hasStartRamp: s.isBridgeStart,
          hasEndRamp: s.isBridgeEnd,
          rampLenM,
          refLat, refLng, cosLat,
          isFootBridge: false,
        });

        // 兩端引道視覺斜坡（結構體＋柏油面＋側護欄，確保地面道路與橋面零落差順暢銜接）
        const nx = dx / len, nz = dz / len;
        const addApproachRamp = (endX, endZ, dirSign) => {
          const rLen = rampLenM;
          const slopeLen = Math.hypot(rLen, baseY);
          const pitch = Math.atan2(baseY, rLen);
          const rMidX = endX + nx * dirSign * (rLen * 0.5);
          const rMidZ = endZ + nz * dirSign * (rLen * 0.5);
          const rYaw = Math.atan2(nx * dirSign, nz * dirSign);

          const rampGeo = new THREE.BoxGeometry(roadW + 1.1, 0.48, slopeLen + 0.5);
          rampGeo._pcOwned = true;
          const rampMesh = new THREE.Mesh(rampGeo, bridgeMat);
          rampMesh.position.set(rMidX, baseY * 0.5 - 0.22, rMidZ);
          rampMesh.rotation.order = "YXZ";
          rampMesh.rotation.y = rYaw;
          rampMesh.rotation.x = pitch;
          roadLayerGroup.add(rampMesh);

          // 引道頂面柏油貼層，視覺完全連貫
          const rTopGeo = new THREE.PlaneGeometry(roadW, slopeLen + 0.4);
          rTopGeo.rotateX(-Math.PI * 0.5);
          rTopGeo._pcOwned = true;
          const rTopMesh = new THREE.Mesh(rTopGeo, rMat);
          rTopMesh.position.set(rMidX, baseY * 0.5 + 0.05, rMidZ);
          rTopMesh.rotation.order = "YXZ";
          rTopMesh.rotation.y = rYaw;
          rTopMesh.rotation.x = pitch;
          rTopMesh.renderOrder = 2;
          roadLayerGroup.add(rTopMesh);

          // 引道落地支撐墩（中段）防懸空
          if (bridgePiers.length < 96) {
            bridgePiers.push({ x: rMidX, z: rMidZ, h: Math.max(1.2, baseY * 0.5 + 0.2), yaw: rYaw });
          }
        };
        if (s.isBridgeStart) addApproachRamp(s.x1, s.z1, -1);
        if (s.isBridgeEnd) addApproachRamp(s.x2, s.z2, 1);
      } else {
        // 平面道路貼地薄型路緣石（Y=0.015，低於柏油面 Y=0.050，絕不浮空亦不遮擋路口）
        const swGeo = new THREE.BoxGeometry(roadW + 2.2, 0.04, len + Math.min(0.55, roadW * 0.14));
        swGeo._pcOwned = true;
        const swMesh = new THREE.Mesh(swGeo, curbMat);
        swMesh.position.set(midX, 0.015, midZ);
        swMesh.rotation.y = yaw;
        swMesh.receiveShadow = useShadows;
        roadLayerGroup.add(swMesh);
      }

      // 2) §1.1 & §1.3 動態多線道／單行道柏油路面（嚴格位於 Y=+0.050，高於地磚 0.00、公園 0.02、水域 0.036，搭配 polygonOffset -3）
      const overlapPad = Math.min(0.95, Math.max(0.40, roadW * 0.24));
      const rGeo = new THREE.PlaneGeometry(roadW, len + overlapPad);
      const uvAttr = rGeo.attributes.uv;
      const vRep = Math.max(0.25, (len + overlapPad) / 14);
      for (let uvi = 0; uvi < uvAttr.count; uvi++) {
        uvAttr.setY(uvi, uvAttr.getY(uvi) * vRep);
      }
      uvAttr.needsUpdate = true;
      rGeo._pcOwned = true;
      rGeo.rotateX(-Math.PI * 0.5);
      const rMesh = new THREE.Mesh(rGeo, rMat);
      rMesh.position.set(midX, baseY + 0.050 + (i % 16) * 0.0008, midZ);
      rMesh.rotation.y = s.isOneway && s.onewayReverse ? (yaw + Math.PI) : yaw;
      rMesh.receiveShadow = useShadows;
      rMesh.renderOrder = 2;
      roadLayerGroup.add(rMesh);

      // 3) 斑馬線（僅平面雙向幹道，Y=0.068 清晰浮於柏油之上）
      if (!s.isBridge && len >= 18 && s.hasCenterline) {
        const nx = dx / len;
        const nz = dz / len;
        const cwDist = Math.min(len * 0.25, roadW * 0.62 + 2.4);
        const cwGeo = new THREE.PlaneGeometry(roadW * 0.88, 2.8);
        cwGeo._pcOwned = true;
        cwGeo.rotateX(-Math.PI * 0.5);
        const cw1 = new THREE.Mesh(cwGeo, cwMat);
        cw1.position.set(s.x1 + nx * cwDist, 0.068, s.z1 + nz * cwDist);
        cw1.rotation.y = yaw;
        cw1.renderOrder = 3;
        roadLayerGroup.add(cw1);
      }

      // 4) 沿主幹道與路口人行道邊緣放置斜角紐澤西水泥護欄（距建築外牆 >= 1.55m 防穿牆）
      const maxBarriers = Math.round(56 * propDensity);
      if (!s.isBridge && len >= 16 && barrierPositions.length < maxBarriers && (i % 2 === 0)) {
        const perpX = dz / len;
        const perpZ = -dx / len;
        const side = (i % 4 === 0) ? 1 : -1;
        const bx = midX + perpX * (roadW * 0.5 + 0.65) * side;
        const bz = midZ + perpZ * (roadW * 0.5 + 0.65) * side;
        if (
          Math.hypot(bx, bz) > 8 && Math.hypot(bx, bz) < 165
          && !isPointInAnyLocalMask(bx, bz, bldgMasks)
          && !isPointInAnyLocalMask(bx + 1.55, bz, bldgMasks)
          && !isPointInAnyLocalMask(bx - 1.55, bz, bldgMasks)
          && !isPointInAnyLocalMask(bx, bz + 1.55, bldgMasks)
          && !isPointInAnyLocalMask(bx, bz - 1.55, bldgMasks)
        ) {
          barrierPositions.push({ x: bx, z: bz, yaw });
        }
      }
    } catch (_) {}
  }

  const dummy = new THREE.Object3D();

  if (railSleepers.length > 0) {
    const slGeo = new THREE.BoxGeometry(2.35, 0.10, 0.26); slGeo._pcOwned = true;
    const instSl = new THREE.InstancedMesh(slGeo, sleeperMat, railSleepers.length);
    railSleepers.forEach((sp, idx) => {
      dummy.rotation.set(0, sp.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(sp.x, sp.y, sp.z);
      dummy.updateMatrix();
      instSl.setMatrixAt(idx, dummy.matrix);
    });
    roadLayerGroup.add(finalizeInstancedMesh(instSl));
  }

  if (bridgePiers.length > 0) {
    const pierGeo = new THREE.BoxGeometry(1.6, 1, 1.6); pierGeo._pcOwned = true;
    const instPier = new THREE.InstancedMesh(pierGeo, bridgeMat, bridgePiers.length);
    instPier.castShadow = useShadows;
    bridgePiers.forEach((bp, idx) => {
      const h = Math.max(1.5, bp.h);
      dummy.rotation.set(0, bp.yaw, 0);
      dummy.scale.set(1, h, 1);
      dummy.position.set(bp.x, h * 0.5 - 0.35, bp.z);
      dummy.updateMatrix();
      instPier.setMatrixAt(idx, dummy.matrix);
    });
    roadLayerGroup.add(finalizeInstancedMesh(instPier));
  }

  if (barrierPositions.length > 0) {
    const baseGeo = new THREE.BoxGeometry(0.68, 0.34, 2.4); baseGeo._pcOwned = true;
    const topGeo = new THREE.BoxGeometry(0.32, 0.56, 2.34); topGeo._pcOwned = true;
    const bMat = getVoxelMaterial(isNight ? 0x626b76 : 0xa59f94, { roughness: 0.92, metalness: 0.04 });
    const bDark = getVoxelMaterial(isNight ? 0x4b5563 : 0x8a847a, { roughness: 0.94, metalness: 0.04 });
    const instBase = new THREE.InstancedMesh(baseGeo, bDark, barrierPositions.length);
    const instTop = new THREE.InstancedMesh(topGeo, bMat, barrierPositions.length);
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
    roadLayerGroup.add(finalizeInstancedMesh(instBase), finalizeInstancedMesh(instTop));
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

function isPointInsideRingWithHoles(lat, lng, ring, holes) {
  if (!pointInRingLatLng(lat, lng, ring)) return false;
  if (Array.isArray(holes) && holes.length > 0) {
    for (let hi = 0; hi < holes.length; hi++) {
      if (Array.isArray(holes[hi]) && holes[hi].length >= 3 && pointInRingLatLng(lat, lng, holes[hi])) {
        return false;
      }
    }
  }
  return true;
}

function isPointInsideCollider(lat, lng, c, marginDeg = 0) {
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  const mLat = marginDeg;
  const mLng = marginDeg / cosLat;
  if (lat < c.minLat - mLat || lat > c.maxLat + mLat || lng < c.minLng - mLng || lng > c.maxLng + mLng) {
    return false;
  }
  if (Array.isArray(c.ring) && c.ring.length >= 3) {
    const holes = c.holes;
    if (isPointInsideRingWithHoles(lat, lng, c.ring, holes)) return true;
    if (marginDeg > 0) {
      const dLat = mLat * 0.7071;
      const dLng = mLng * 0.7071;
      if (isPointInsideRingWithHoles(lat + mLat, lng, c.ring, holes)
        || isPointInsideRingWithHoles(lat - mLat, lng, c.ring, holes)
        || isPointInsideRingWithHoles(lat, lng + mLng, c.ring, holes)
        || isPointInsideRingWithHoles(lat, lng - mLng, c.ring, holes)
        || isPointInsideRingWithHoles(lat + dLat, lng + dLng, c.ring, holes)
        || isPointInsideRingWithHoles(lat + dLat, lng - dLng, c.ring, holes)
        || isPointInsideRingWithHoles(lat - dLat, lng + dLng, c.ring, holes)
        || isPointInsideRingWithHoles(lat - dLat, lng - dLng, c.ring, holes)) {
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

function buildFallbackExtrudedBuildings(refLat, refLng, isNight, preset, bldgs, hideZones, roofMat) {
  const useShadows = Boolean(preset?.shadows);
  const maxDist = Math.min(360, (preset?.viewDistM || 350) + 20);
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    if (b?.isOpenCanopy) continue;
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const bCenterLat = b.centerLat ?? ring[0][0];
    const bCenterLng = b.centerLng ?? ring[0][1];
    if (distMeters(refLat, refLng, bCenterLat, bCenterLng) > maxDist) continue;
    if (hideZones.some((hz) => distMeters(bCenterLat, bCenterLng, hz.lat, hz.lng) < hz.radiusM)) continue;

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
    if (Array.isArray(b.holes)) {
      for (let hi = 0; hi < b.holes.length; hi++) {
        const hr = b.holes[hi];
        if (!Array.isArray(hr) || hr.length < 3) continue;
        const hPath = new THREE.Path();
        hr.forEach((pt, idx) => {
          const loc = latLngToLocalXZ(pt[0], pt[1], refLat, refLng);
          if (idx === 0) hPath.moveTo(loc.x, -loc.z);
          else hPath.lineTo(loc.x, -loc.z);
        });
        hPath.closePath();
        shape.holes.push(hPath);
      }
    }

    const bounds = resolveBuildingFloorBounds(b);
    const levels = bounds.maxFloor;
    const heightM = bounds.heightM;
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
      mesh.castShadow = useShadows;
      mesh.receiveShadow = useShadows;
      bldgLayerGroup.add(mesh);
    } catch (_) {}
  }
}

function rebuildBuildingsAndProps(refLat, refLng, isNight, preset = null) {
  clearGroupChildren(bldgLayerGroup);
  clearGroupChildren(propLayerGroup);
  buildingColliders = [];
  landmarkColliders = [];
  destructibleTrees = [];
  destructibleLamps = [];
  activeTreeMeshes = null;
  activePalmMeshes = null;
  activeLampMeshes = null;

  const effPreset = preset || getPcQualityPreset();
  const useShadows = Boolean(effPreset?.shadows);
  const propDensity = Number.isFinite(effPreset?.propDensity) ? effPreset.propDensity : 1.0;
  const allowSecondaryProps = effPreset?.secondaryProps !== false;
  const maxViewDist = Math.min(390, Number(effPreset?.viewDistM || 350) + 30);

  const bldgs = getCachedBuildings?.() || [];
  const elevParts = getCachedElevatedParts?.() || [];
  const osmRoads = getCachedRoads?.() || [];
  const treePositions = [];
  const palmPositions = [];
  const lampPositions = [];
  const polePositions = [];
  const scooterPositions = [];
  const utilBoxPositions = [];
  const vendingPositions = [];
  const hydrantPositions = [];
  const roofTankPositions = [];
  const roofHousePositions = [];
  const acUnitPositions = [];
  const awningPositions = [];
  const balconyPositions = [];

  const roofMat = getVoxelMaterial(isNight ? 0x333c48 : 0x5c646e, { roughness: 0.90, metalness: 0.06 });
  const roofHouseMat = getVoxelMaterial(isNight ? 0x475569 : 0x8b929a, { roughness: 0.88, metalness: 0.06 });
  const parapetMat = getVoxelMaterial(isNight ? 0x3d4652 : 0x565e68, { roughness: 0.84, metalness: 0.14 });
  const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));

  // 0) 優先放置 320m 內的 1:1 代表性地標建築＋已註冊 Hero .glb 覆蓋區，避免通用 OSM 重疊破圖
  const activeLandmarks = [];
  const hideZones = getActiveHeroHideZones(refLat, refLng);
  for (let i = 0; i < FAMOUS_LANDMARKS.length; i++) {
    const lm = FAMOUS_LANDMARKS[i];
    if (distMeters(refLat, refLng, lm.lat, lm.lng) > 320) continue;
    const loc = latLngToLocalXZ(lm.lat, lm.lng, refLat, refLng);
    const meshGrp = buildFamousLandmarkMesh(lm, loc, isNight);
    bldgLayerGroup.add(meshGrp);
    activeLandmarks.push(lm);
    hideZones.push({ lat: lm.lat, lng: lm.lng, radiusM: lm.radiusM });

    const dLat = (lm.dM * 0.5) / METERS_PER_DEG_LAT;
    const dLng = (lm.wM * 0.5) / (METERS_PER_DEG_LAT * cosLat);
    const ring = [
      [lm.lat - dLat, lm.lng - dLng],
      [lm.lat - dLat, lm.lng + dLng],
      [lm.lat + dLat, lm.lng + dLng],
      [lm.lat + dLat, lm.lng - dLng],
    ];
    const col = {
      minLat: lm.lat - dLat, maxLat: lm.lat + dLat,
      minLng: lm.lng - dLng, maxLng: lm.lng + dLng,
      cLat: lm.lat, cLng: lm.lng, ring, holes: [], topM: lm.hM,
    };
    landmarkColliders.push(col);
    buildingColliders.push(col);
  }

  // 1) 同步建立 OSM 建物碰撞（保留 Multipolygon holes 並排除開放雨棚）與外牆道具點位
  const visibleBldgs = [];
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    const ring = Array.isArray(b?.polygon) ? b.polygon : (Array.isArray(b?.ring) ? b.ring : null);
    if (!ring || ring.length < 3) continue;
    const bCenterLat = b.centerLat ?? ring[0][0];
    const bCenterLng = b.centerLng ?? ring[0][1];
    const dist = distMeters(refLat, refLng, bCenterLat, bCenterLng);
    if (dist > maxViewDist) continue;
    if (hideZones.some((hz) => distMeters(bCenterLat, bCenterLng, hz.lat, hz.lng) < hz.radiusM)) continue;

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    const localPts = [];
    ring.forEach((pt) => {
      const lat = pt[0], lng = pt[1];
      if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      localPts.push(latLngToLocalXZ(lat, lng, refLat, refLng));
    });
    const cLat = (minLat + maxLat) * 0.5;
    const cLng = (minLng + maxLng) * 0.5;
    const isCanopy = Boolean(b.isOpenCanopy);
    const bounds = isCanopy ? null : resolveBuildingFloorBounds(b);
    const levels = isCanopy ? 1 : bounds.maxFloor;
    const heightM = isCanopy
      ? Math.max(3.4, Number(b.heightM || 3.8))
      : bounds.heightM;
    const holes = Array.isArray(b.holes) ? b.holes : [];
    if (!isCanopy) {
      buildingColliders.push({ minLat, maxLat, minLng, maxLng, cLat, cLng, ring, holes, topM: heightM });
    }
    visibleBldgs.push({
      ...b,
      polygon: ring,
      holes,
      centerLat: cLat,
      centerLng: cLng,
      minLat, maxLat, minLng, maxLng,
      levels,
      heightM,
      minHeightM: isCanopy ? Math.max(2.8, Number(b.minHeightM || 2.9)) : 0,
      isOpenCanopy: isCanopy,
      isElevatedPart: false,
    });

    if (isCanopy) continue;
    const archetype = classifyBuildingArchetype(b, levels);
    const styleIdx = Math.floor(hashSeed(minLat, minLng) * 6);
    const cLoc = latLngToLocalXZ(cLat, cLng, refLat, refLng);
    const spanX = Math.abs(maxLng - minLng) * METERS_PER_DEG_LAT * cosLat;
    const spanZ = Math.abs(maxLat - minLat) * METERS_PER_DEG_LAT;

    // 語意建築專屬屋頂造型（醫院紅十字；室內巨蛋僅於無內洞操場時才加穹頂）
    if (archetype === "hospital" && spanX >= 8 && spanZ >= 8 && holes.length === 0) {
      const crossMat = getVoxelMaterial(0xdc2626, { roughness: 0.4 });
      const c1Geo = new THREE.BoxGeometry(4.2, 0.25, 1.3); c1Geo._pcOwned = true;
      const c2Geo = new THREE.BoxGeometry(1.3, 0.25, 4.2); c2Geo._pcOwned = true;
      const c1 = new THREE.Mesh(c1Geo, crossMat); c1.position.set(cLoc.x, heightM + 0.18, cLoc.z);
      const c2 = new THREE.Mesh(c2Geo, crossMat); c2.position.set(cLoc.x, heightM + 0.18, cLoc.z);
      bldgLayerGroup.add(c1, c2);
    } else if (archetype === "stadium" && holes.length === 0 && spanX >= 14 && spanZ >= 14 && spanX <= 65 && spanZ <= 65) {
      const dGeo = new THREE.CylinderGeometry(clamp(Math.min(spanX, spanZ) * 0.34, 6, 30), clamp(Math.min(spanX, spanZ) * 0.46, 8, 38), 4.2, 12);
      dGeo._pcOwned = true;
      const dMat = getVoxelMaterial(isNight ? 0x475569 : 0xb8c2cc, { roughness: 0.5, metalness: 0.38 });
      const dome = new THREE.Mesh(dGeo, dMat);
      dome.position.set(cLoc.x, heightM + 2.1, cLoc.z);
      bldgLayerGroup.add(dome);
    }

    if (allowSecondaryProps && archetype === "taiwan_default" && holes.length === 0) {
      if (dist <= 115 && localPts.length >= 3) {
        const maxEdges = Math.min(localPts.length, 6);
        const maxAc = Math.round(140 * propDensity);
        const maxAw = Math.round(75 * propDensity);
        const maxBal = Math.round(180 * propDensity);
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

          if (isNearAnyRoadXZ(mx + nx * 0.4, mz + nz * 0.4, 2.0)) continue;
          if ((activeRegionPack === "tw_east_asia" || activeRegionPack === "japan") && acUnitPositions.length < maxAc && heightM >= 6.4) {
            const acSeed = hashSeed(mx * 0.1, mz * 0.1);
            if (acSeed > 0.28) {
              acUnitPositions.push({ x: mx + nx * 0.22, y: 4.1, z: mz + nz * 0.22, yaw: faceYaw });
              if (heightM >= 9.6 && acSeed > 0.58) {
                acUnitPositions.push({ x: mx + nx * 0.22 + (edx / elen) * 1.8, y: 7.3, z: mz + nz * 0.22 + (edz / elen) * 1.8, yaw: faceYaw });
              }
            }
          }
          // 已移除獨立懸空斜角紅雨棚幾何（1F 立面貼圖已內建遮雨棚，徹底消除道路退縮後的懸空紅色楔形雜物）
          if (balconyPositions.length < maxBal && elen >= 5.2 && heightM >= 9.4 && hashSeed(mx * 0.21, mz * 0.19) > 0.38) {
            const bLen = clamp(elen * 0.78, 3.6, 11.5);
            for (let by = 6.2; by <= Math.min(heightM - 2.6, 16.0); by += 3.2) {
              if (balconyPositions.length >= maxBal) break;
              balconyPositions.push({ x: mx + nx * 0.42, y: by, z: mz + nz * 0.42, yaw: faceYaw, len: bLen });
            }
          }
        }
      }
    }
  }

  // 1.5) 派發 Web Worker 執行 150m × 150m 區塊幾何合併（含帶洞三角化、道路避讓退縮、平頂機電與開放雨棚立柱）
  const reqId = ++workerChunkReqId;
  const reqOriginVer = originVersion;
  if (visibleBldgs.length > 0 || elevParts.length > 0) {
    postWorldWorkerTask({
      type: "build_merged_chunks",
      refLat,
      refLng,
      originVersion: reqOriginVer,
      chunkSizeM: 150,
      buildings: visibleBldgs,
      elevatedParts: elevParts,
      roads: osmRoads,
      regionPack: activeRegionPack,
      hideZones,
      maxDistM: maxViewDist,
    }).then((res) => {
      if (reqId !== workerChunkReqId || !chunkBldgLayerGroup) return;
      if (!res || !Array.isArray(res.chunks)) {
        buildFallbackExtrudedBuildings(refLat, refLng, isNight, effPreset, visibleBldgs, hideZones, roofMat);
        return;
      }
      clearGroupChildren(chunkBldgLayerGroup);
      const shift = (Number.isFinite(originLat) && Number.isFinite(originLng) && Number.isFinite(res.refLat) && Number.isFinite(res.refLng))
        ? latLngToLocalXZ(res.refLat, res.refLng, originLat, originLng)
        : { x: 0, z: 0 };

      // 同步 Worker 經過道路退縮與內洞處理後的精準碰撞箱
      if (Array.isArray(res.colliders) && res.colliders.length > 0) {
        buildingColliders = [...landmarkColliders, ...res.colliders];
      }

      for (let ci = 0; ci < res.chunks.length; ci++) {
        const ch = res.chunks[ci];
        if (!ch || !Array.isArray(ch.meshes) || ch.meshes.length === 0) continue;
        const chGrp = new THREE.Group();
        chGrp.position.set(shift.x, 0, shift.z);
        chGrp.userData = {
          chunkKey: ch.chunkKey,
          centerX: Number(ch.centerX || 0),
          centerZ: Number(ch.centerZ || 0),
        };
        for (let mi = 0; mi < ch.meshes.length; mi++) {
          const m = ch.meshes[mi];
          if (!m || !m.positions || m.positions.length === 0) continue;
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
          geo.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
          geo.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
          geo._pcOwned = true;
          const mat = getMergedChunkMaterial(m.matKey, isNight);
          const mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = useShadows;
          mesh.receiveShadow = useShadows;
          chGrp.add(mesh);
        }
        chunkBldgLayerGroup.add(chGrp);
      }

      // §1.3 批次繪製 Worker 輸出的平頂機電方塊／水塔／樓梯間（零實時陰影、極低 Draw Call）
      const instDummy = new THREE.Object3D();
      if (allowSecondaryProps && Array.isArray(res.roofProps) && res.roofProps.length > 0) {
        const pentList = [];
        const tankList = [];
        const hvacList = [];
        for (let ri = 0; ri < res.roofProps.length; ri++) {
          const rp = res.roofProps[ri];
          if (rp.kind === 0) pentList.push(rp);
          else if (rp.kind === 1) tankList.push(rp);
          else hvacList.push(rp);
        }
        const rpGrp = new THREE.Group();
        rpGrp.position.set(shift.x, 0, shift.z);
        rpGrp.userData = { chunkKey: "roof_props", centerX: 0, centerZ: 0 };

        if (pentList.length > 0) {
          const pGeo = new THREE.BoxGeometry(2.8, 2.2, 2.6); pGeo._pcOwned = true;
          const instP = new THREE.InstancedMesh(pGeo, roofHouseMat, pentList.length);
          pentList.forEach((p, idx) => {
            const sc = p.scale || 1;
            instDummy.rotation.set(0, p.rotY || 0, 0);
            instDummy.scale.set(sc, sc, sc);
            instDummy.position.set(p.x, p.y + 1.1 * sc, p.z);
            instDummy.updateMatrix();
            instP.setMatrixAt(idx, instDummy.matrix);
          });
          rpGrp.add(finalizeInstancedMesh(instP));
        }
        if (tankList.length > 0) {
          const tGeo = new THREE.CylinderGeometry(0.62, 0.62, 1.5, 8); tGeo._pcOwned = true;
          const tMat = getVoxelMaterial(isNight ? 0x8ea0b2 : 0xcbd5e1, { roughness: 0.35, metalness: 0.62 });
          const instT = new THREE.InstancedMesh(tGeo, tMat, tankList.length);
          tankList.forEach((p, idx) => {
            const sc = p.scale || 1;
            instDummy.rotation.set(0, 0, 0);
            instDummy.scale.set(sc, sc, sc);
            instDummy.position.set(p.x, p.y + 0.78 * sc, p.z);
            instDummy.updateMatrix();
            instT.setMatrixAt(idx, instDummy.matrix);
          });
          rpGrp.add(finalizeInstancedMesh(instT));
        }
        if (hvacList.length > 0) {
          const hGeo = new THREE.BoxGeometry(1.4, 0.95, 1.1); hGeo._pcOwned = true;
          const hMat = getVoxelMaterial(isNight ? 0x4b5563 : 0x94a3b8, { roughness: 0.68, metalness: 0.28 });
          const instH = new THREE.InstancedMesh(hGeo, hMat, hvacList.length);
          hvacList.forEach((p, idx) => {
            const sc = p.scale || 1;
            instDummy.rotation.set(0, p.rotY || 0, 0);
            instDummy.scale.set(sc, sc, sc);
            instDummy.position.set(p.x, p.y + 0.48 * sc, p.z);
            instDummy.updateMatrix();
            instH.setMatrixAt(idx, instDummy.matrix);
          });
          rpGrp.add(finalizeInstancedMesh(instH));
        }
        chunkBldgLayerGroup.add(rpGrp);
      }

      // §1.2 批次繪製開放式雨棚／涼亭／月台棚架之支撐結構立柱
      if (Array.isArray(res.canopyPillars) && res.canopyPillars.length > 0) {
        const cpGrp = new THREE.Group();
        cpGrp.position.set(shift.x, 0, shift.z);
        cpGrp.userData = { chunkKey: "canopy_pillars", centerX: 0, centerZ: 0 };
        const pilGeo = new THREE.CylinderGeometry(0.14, 0.16, 1, 6); pilGeo._pcOwned = true;
        const pilMat = getVoxelMaterial(isNight ? 0x475569 : 0x64748b, { roughness: 0.55, metalness: 0.45 });
        const instPil = new THREE.InstancedMesh(pilGeo, pilMat, res.canopyPillars.length);
        res.canopyPillars.forEach((cp, idx) => {
          const h = Math.max(2.2, Number(cp.h || 2.9));
          instDummy.rotation.set(0, 0, 0);
          instDummy.scale.set(1, h, 1);
          instDummy.position.set(cp.x, h * 0.5, cp.z);
          instDummy.updateMatrix();
          instPil.setMatrixAt(idx, instDummy.matrix);
        });
        cpGrp.add(finalizeInstancedMesh(instPil));
        chunkBldgLayerGroup.add(cpGrp);
      }
    }).catch(() => {
      if (reqId === workerChunkReqId) {
        buildFallbackExtrudedBuildings(refLat, refLng, isNight, effPreset, visibleBldgs, hideZones, roofMat);
      }
    });
  } else if (chunkBldgLayerGroup) {
    clearGroupChildren(chunkBldgLayerGroup);
  }

  // 2) 稀疏區補間街屋（無 OSM 建物區域保持基本街道輪廓）
  if (buildingColliders.length < 28) {
    const addInfillBlock = (cx, cz, wM, dM, hM, styleIdx, yaw = 0) => {
      const dOrigin = Math.hypot(cx, cz);
      if (dOrigin < 12 || dOrigin > 215) return false;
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
      const wallMat = getMergedChunkMaterial(`wall_up_${activeRegionPack}_${styleIdx % 4}`, isNight);
      const mesh = new THREE.Mesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat]);
      mesh.position.set(cx, hM * 0.5, cz);
      mesh.rotation.y = yaw;
      mesh.castShadow = useShadows;
      mesh.receiveShadow = useShadows;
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

      if (allowSecondaryProps && dOrigin <= 155) {
        if (activeRegionPack === "tw_east_asia" && roofTankPositions.length < Math.round(90 * propDensity)) {
          roofTankPositions.push({ x: cx + 1.2, y: hM, z: cz + 0.8 });
        }
        if (roofHousePositions.length < Math.round(80 * propDensity)) {
          roofHousePositions.push({ x: cx - 1.0, y: hM, z: cz - 0.6, w: wM * 0.34, d: dM * 0.34, h: 2.3 });
        }
      }
      return true;
    };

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

    if (buildingColliders.length < 24) {
      for (const ringR of [36, 68, 108, 148]) {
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

  // 2.5) 遠景城市天際線輪廓圈（180m~255m 淡化霧氣剪影大樓，自然融入 FogExp2 地平線）
  {
    const skylineMat = getVoxelMaterial(isNight ? 0x243247 : 0x6f7c8a, { roughness: 0.94, metalness: 0.04 });
    const skyGeo = new THREE.BoxGeometry(1, 1, 1); skyGeo._pcOwned = true;
    const skylineSlots = [];
    for (let si = 0; si < 24; si++) {
      const ang = (si / 24) * Math.PI * 2;
      const seed = hashSeed(Math.round(refLat * 500) + si, Math.round(refLng * 500) + si * 3);
      const r = 188 + seed * 64;
      const sx = Math.cos(ang) * r;
      const sz = Math.sin(ang) * r;
      if (isNearAnyRoadXZ(sx, sz, 10)) continue;
      const sLat = refLat - sz / METERS_PER_DEG_LAT;
      const sLng = refLng + sx / (METERS_PER_DEG_LAT * cosLat);
      if (isPointInOrNearWater(sLat, sLng, 2.0)) continue;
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
      bldgLayerGroup.add(finalizeInstancedMesh(instSky));
    }
  }

  // 3) 沿真實人行道配置五大區域專屬街景物件（全 InstancedMesh 批次繪製，固定座標種子確保跨裝置一致）
  const isClearProp = (x, z) => {
    const d0 = Math.hypot(x, z);
    if (d0 < 6 || d0 > 155) return false;
    const pLat = refLat - z / METERS_PER_DEG_LAT;
    const pLng = refLng + x / (METERS_PER_DEG_LAT * cosLat);
    // 嚴格全域水域排除遮罩（水體多邊形、河流運河線段、海岸線海側＋2.0m 岸線緩衝），徹底杜絕水面長樹與街景浮水
    if (isPointInOrNearWater(pLat, pLng, 2.0)) return false;
    const bldgMarginDeg = 1.55 / METERS_PER_DEG_LAT;
    for (let k = 0; k < buildingColliders.length; k++) {
      if (isPointInsideCollider(pLat, pLng, buildingColliders[k], bldgMarginDeg)) return false;
    }
    return !isNearAnyRoadXZ(x, z, 0.35);
  };

  const maxTrees = Math.round(135 * propDensity);
  const maxLamps = Math.round(95 * propDensity);
  const maxPoles = Math.round(70 * propDensity);
  const maxScooters = allowSecondaryProps ? Math.round(68 * propDensity) : 0;
  const maxUtils = allowSecondaryProps ? Math.round(40 * propDensity) : 0;
  const maxVending = allowSecondaryProps ? Math.round(42 * propDensity) : 0;
  const maxHydrants = allowSecondaryProps ? Math.round(44 * propDensity) : 0;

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

        if (r < 0.38) {
          if (activeRegionPack === "tropical_desert" && palmPositions.length < maxTrees) {
            palmPositions.push({ x: ox, z: oz, sc: 0.9 + (r / 0.38) * 0.38, yaw: r * Math.PI * 2 });
          } else if (treePositions.length < maxTrees) {
            treePositions.push({ x: ox, z: oz, sc: 0.85 + (r / 0.38) * 0.38, yaw: r * Math.PI * 2 });
          }
        } else if (r < 0.56 && lampPositions.length < maxLamps) {
          lampPositions.push({ x: ox, z: oz, yaw: faceRoadYaw });
        } else if (r < 0.70 && activeRegionPack !== "europe" && polePositions.length < maxPoles) {
          polePositions.push({ x: ox, z: oz, yaw: s.yaw });
        } else if (r < 0.86) {
          if (activeRegionPack === "japan" && vendingPositions.length < maxVending) {
            vendingPositions.push({ x: ox + px * 0.32 * side, z: oz + pz * 0.32 * side, yaw: faceRoadYaw, colIdx: Math.floor(r * 100) % 3 });
          } else if (activeRegionPack === "north_america" && hydrantPositions.length < maxHydrants) {
            hydrantPositions.push({ x: ox - px * 0.25 * side, z: oz - pz * 0.25 * side, yaw: faceRoadYaw });
          } else if (scooterPositions.length < maxScooters) {
            scooterPositions.push({ x: ox - px * 0.35 * side, z: oz - pz * 0.35 * side, yaw: s.yaw + (r > 0.78 ? Math.PI : 0), colIdx: Math.floor(r * 100) % 4 });
          }
        } else if (utilBoxPositions.length < maxUtils) {
          utilBoxPositions.push({ x: ox + px * 0.25 * side, z: oz + pz * 0.25 * side, yaw: faceRoadYaw });
        }
      }
    }
  }

  const stepDeg = 0.00022;
  const baseLatI = Math.floor(refLat / stepDeg);
  const baseLngI = Math.floor(refLng / stepDeg);
  const extraTreeCap = Math.round(160 * propDensity);
  for (let di = -4; di <= 4 && (treePositions.length + palmPositions.length) < extraTreeCap; di++) {
    for (let dj = -4; dj <= 4 && (treePositions.length + palmPositions.length) < extraTreeCap; dj++) {
      const pLat = (baseLatI + di + 0.5) * stepDeg;
      const pLng = (baseLngI + dj + 0.5) * stepDeg;
      const loc = latLngToLocalXZ(pLat, pLng, refLat, refLng);
      const r = hashSeed(pLat, pLng);
      if (r < 0.34 && isClearProp(loc.x, loc.z) && !isNearAnyRoadXZ(loc.x, loc.z, 2.8)) {
        if (activeRegionPack === "tropical_desert") {
          palmPositions.push({ x: loc.x, z: loc.z, sc: 0.95 + r * 0.45, yaw: r * 12 });
        } else {
          treePositions.push({ x: loc.x, z: loc.z, sc: 0.9 + r * 0.5, yaw: r * 12 });
        }
      }
    }
  }

  const dummy = new THREE.Object3D();

  // 重置當下區塊可破壞樹木與路燈註冊表（保留跨區塊重建之已毀紀錄 destroyedPropKeys）
  destructibleTrees.length = 0;
  destructibleLamps.length = 0;
  activeTreeMeshes = null;
  activePalmMeshes = null;
  activeLampMeshes = null;

  const cosOriginLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
  const localToLatLng = (lx, lz) => ({
    lat: refLat - lz / METERS_PER_DEG_LAT,
    lng: refLng + lx / (METERS_PER_DEG_LAT * cosOriginLat),
  });
  const propGridKey = (prefix, latV, lngV) => `${prefix}_${Math.round(latV * 35000)}_${Math.round(lngV * 35000)}`;

  // A) 多面體低模行道樹（支援重武器／機砲／載具衝撞摧毀＋零重建隱藏實例＋樹樁）
  if (treePositions.length > 0) {
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.4, 6); trunkGeo._pcOwned = true;
    const blobGeo = new THREE.DodecahedronGeometry(1.18, 0); blobGeo._pcOwned = true;
    const trunks = new THREE.InstancedMesh(trunkGeo, getVoxelMaterial(0x5c4028, { roughness: 0.92, metalness: 0.03 }), treePositions.length);
    const leafMain = new THREE.InstancedMesh(blobGeo, getVoxelMaterial(isNight ? 0x1c4a2e : 0x557038, { roughness: 0.88, metalness: 0.02 }), treePositions.length * 2);
    const leafAccent = new THREE.InstancedMesh(blobGeo, getVoxelMaterial(isNight ? 0x245a38 : 0x6c8747, { roughness: 0.86, metalness: 0.02 }), treePositions.length);
    trunks.castShadow = useShadows;
    leafMain.castShadow = useShadows;
    activeTreeMeshes = { trunks, leafMain, leafAccent };

    treePositions.forEach((p, idx) => {
      const sc = p.sc || 1;
      const geoPt = localToLatLng(p.x, p.z);
      const pKey = propGridKey("tr", geoPt.lat, geoPt.lng);
      const alreadyDead = destroyedPropKeys.has(pKey);
      destructibleTrees.push({
        key: pKey, idx, type: "broadleaf", x: p.x, z: p.z,
        lat: geoPt.lat, lng: geoPt.lng, sc, yaw: p.yaw || 0,
        isThick: sc >= 1.12,
        hp: alreadyDead ? 0 : (sc >= 1.12 ? 155 : 95),
        maxHp: sc >= 1.12 ? 155 : 95,
        destroyed: alreadyDead,
      });
      if (alreadyDead) {
        trunks.setMatrixAt(idx, ZERO_MAT4);
        leafMain.setMatrixAt(idx * 2, ZERO_MAT4);
        leafMain.setMatrixAt(idx * 2 + 1, ZERO_MAT4);
        leafAccent.setMatrixAt(idx, ZERO_MAT4);
        addTreeStumpAtLocal(p.x, p.z, sc);
        return;
      }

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

  // A2) 熱帶與沙漠區棕櫚樹（InstancedMesh）
  if (palmPositions.length > 0) {
    const pTrunkGeo = new THREE.CylinderGeometry(0.14, 0.24, 5.2, 6); pTrunkGeo._pcOwned = true;
    const frondGeo = new THREE.BoxGeometry(0.45, 0.12, 2.45); frondGeo._pcOwned = true;
    const pTrunks = new THREE.InstancedMesh(pTrunkGeo, getVoxelMaterial(0x7c5a3a, { roughness: 0.92 }), palmPositions.length);
    const pFronds = new THREE.InstancedMesh(frondGeo, getVoxelMaterial(isNight ? 0x1d5230 : 0x4b8f3c, { roughness: 0.85 }), palmPositions.length * 4);
    activePalmMeshes = { pTrunks, pFronds };

    palmPositions.forEach((p, idx) => {
      const sc = p.sc || 1;
      const geoPt = localToLatLng(p.x, p.z);
      const pKey = propGridKey("pm", geoPt.lat, geoPt.lng);
      const alreadyDead = destroyedPropKeys.has(pKey);
      destructibleTrees.push({
        key: pKey, idx, type: "palm", x: p.x, z: p.z,
        lat: geoPt.lat, lng: geoPt.lng, sc, yaw: p.yaw || 0,
        isThick: false,
        hp: alreadyDead ? 0 : 90,
        maxHp: 90,
        destroyed: alreadyDead,
      });
      if (alreadyDead) {
        pTrunks.setMatrixAt(idx, ZERO_MAT4);
        for (let f = 0; f < 4; f++) pFronds.setMatrixAt(idx * 4 + f, ZERO_MAT4);
        addTreeStumpAtLocal(p.x, p.z, sc);
        return;
      }

      dummy.rotation.set(0.06, p.yaw || 0, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.position.set(p.x, 2.55 * sc, p.z);
      dummy.updateMatrix();
      pTrunks.setMatrixAt(idx, dummy.matrix);
      for (let f = 0; f < 4; f++) {
        const fa = (p.yaw || 0) + f * (Math.PI * 0.5);
        dummy.position.set(p.x + Math.sin(fa) * 0.9 * sc, 5.0 * sc, p.z + Math.cos(fa) * 0.9 * sc);
        dummy.rotation.set(0.32, fa, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        pFronds.setMatrixAt(idx * 4 + f, dummy.matrix);
      }
    });
    propLayerGroup.add(pTrunks, pFronds);
  }

  // B) 街道路燈（被擊毀後同步熄滅地面光暈貼花）
  if (lampPositions.length > 0) {
    const isEuroLamp = activeRegionPack === "europe";
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.12, isEuroLamp ? 4.6 : 5.8, 6); poleGeo._pcOwned = true;
    const armGeo = new THREE.BoxGeometry(0.10, 0.10, 1.25); armGeo._pcOwned = true;
    const bulbGeo = isEuroLamp
      ? new THREE.DodecahedronGeometry(0.28, 0)
      : new THREE.BoxGeometry(0.28, 0.12, 0.46);
    bulbGeo._pcOwned = true;
    const poles = new THREE.InstancedMesh(poleGeo, parapetMat, lampPositions.length);
    const bulbMat = isNight
      ? getNightBulbMaterial()
      : getVoxelMaterial(0xdbeafe, { roughness: 0.3, metalness: 0.2, emissive: 0xfef08a, emissiveIntensity: 0.35 });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPositions.length);
    const arms = isEuroLamp ? null : new THREE.InstancedMesh(armGeo, parapetMat, lampPositions.length);
    let glowDecals = null;
    if (isNight) {
      const glowGeo = new THREE.PlaneGeometry(7.2, 7.2);
      glowGeo.rotateX(-Math.PI * 0.5);
      glowGeo._pcOwned = true;
      glowDecals = new THREE.InstancedMesh(glowGeo, getLampGlowMaterial(), lampPositions.length);
    }
    activeLampMeshes = { poles, arms, bulbs, glowDecals };

    lampPositions.forEach((p, idx) => {
      const geoPt = localToLatLng(p.x, p.z);
      const pKey = propGridKey("lp", geoPt.lat, geoPt.lng);
      const alreadyDead = destroyedPropKeys.has(pKey);
      destructibleLamps.push({
        key: pKey, idx, x: p.x, z: p.z,
        lat: geoPt.lat, lng: geoPt.lng,
        hp: alreadyDead ? 0 : 40,
        maxHp: 40,
        destroyed: alreadyDead,
      });
      if (alreadyDead) {
        poles.setMatrixAt(idx, ZERO_MAT4);
        bulbs.setMatrixAt(idx, ZERO_MAT4);
        if (arms) arms.setMatrixAt(idx, ZERO_MAT4);
        if (glowDecals) glowDecals.setMatrixAt(idx, ZERO_MAT4);
        return;
      }

      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, isEuroLamp ? 2.3 : 2.9, p.z);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      if (isEuroLamp) {
        dummy.position.set(p.x, 4.78, p.z);
        dummy.updateMatrix();
        bulbs.setMatrixAt(idx, dummy.matrix);
      } else {
        dummy.position.set(p.x + fx * 0.56, 5.75, p.z + fz * 0.56);
        dummy.updateMatrix();
        arms.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x + fx * 1.05, 5.66, p.z + fz * 1.05);
        dummy.updateMatrix();
        bulbs.setMatrixAt(idx, dummy.matrix);
      }

      if (glowDecals) {
        const gx = isEuroLamp ? p.x : (p.x + fx * 1.15);
        const gz = isEuroLamp ? p.z : (p.z + fz * 1.15);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(gx, 0.145, gz);
        dummy.updateMatrix();
        glowDecals.setMatrixAt(idx, dummy.matrix);
      }
    });
    if (arms) propLayerGroup.add(poles, arms, bulbs);
    else propLayerGroup.add(poles, bulbs);
    if (glowDecals) propLayerGroup.add(glowDecals);
  }

  // C) 水泥電線桿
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

  // D2) 日本街頭飲料自動販賣機（InstancedMesh）
  if (vendingPositions.length > 0) {
    const vBodyGeo = new THREE.BoxGeometry(1.05, 1.85, 0.72); vBodyGeo._pcOwned = true;
    const vWinGeo = new THREE.BoxGeometry(0.86, 0.78, 0.08); vWinGeo._pcOwned = true;
    const vBodyMat = getVoxelMaterial(isNight ? 0xb91c1c : 0xdc2626, { roughness: 0.55, metalness: 0.18 });
    const vWinMat = isNight
      ? getNightBulbMaterial()
      : getVoxelMaterial(0xe0f2fe, { roughness: 0.25, metalness: 0.1 });
    const instVB = new THREE.InstancedMesh(vBodyGeo, vBodyMat, vendingPositions.length);
    const instVW = new THREE.InstancedMesh(vWinGeo, vWinMat, vendingPositions.length);
    vendingPositions.forEach((p, idx) => {
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 0.96, p.z);
      dummy.updateMatrix();
      instVB.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + fx * 0.36, 1.24, p.z + fz * 0.36);
      dummy.updateMatrix();
      instVW.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instVB, instVW);
  }

  // D3) 北美紅色消防栓（InstancedMesh）
  if (hydrantPositions.length > 0) {
    const hGeo = new THREE.CylinderGeometry(0.16, 0.20, 0.82, 7); hGeo._pcOwned = true;
    const hCapGeo = new THREE.BoxGeometry(0.46, 0.16, 0.16); hCapGeo._pcOwned = true;
    const hMat = getVoxelMaterial(isNight ? 0x991b1b : 0xdc2626, { roughness: 0.52, metalness: 0.25 });
    const instH = new THREE.InstancedMesh(hGeo, hMat, hydrantPositions.length);
    const instHC = new THREE.InstancedMesh(hCapGeo, hMat, hydrantPositions.length);
    hydrantPositions.forEach((p, idx) => {
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, 0.48, p.z);
      dummy.updateMatrix();
      instH.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, 0.68, p.z);
      dummy.updateMatrix();
      instHC.setMatrixAt(idx, dummy.matrix);
    });
    propLayerGroup.add(instH, instHC);
  }

  // E) 路邊變電箱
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
  if (propLayerGroup) {
    for (let ci = 0; ci < propLayerGroup.children.length; ci++) {
      const ch = propLayerGroup.children[ci];
      if (ch && ch.isInstancedMesh) finalizeInstancedMesh(ch);
    }
  }
}

let lastSyncedPcActive = null;

function syncPcInteriorOutdoorVisibility(state) {
  const ib = state?.pcInsideBuilding;
  const insideEnclosed = Boolean(ib && !ib.isRooftop);
  const isPeeking = Boolean(insideEnclosed && state?.stance === "peek");

  if (!insideEnclosed) {
    if (pcWorldRoot) pcWorldRoot.visible = true;
    if (bldgLayerGroup) bldgLayerGroup.visible = true;
    if (chunkBldgLayerGroup) {
      chunkBldgLayerGroup.visible = true;
      for (let i = 0; i < chunkBldgLayerGroup.children.length; i++) {
        chunkBldgLayerGroup.children[i].visible = true;
      }
    }
    if (propLayerGroup) propLayerGroup.visible = true;
    if (poiLayerGroup) poiLayerGroup.visible = true;
    if (heroLandmarkGroup) heroLandmarkGroup.visible = true;
    return;
  }

  if (!isPeeking) {
    // 純室內探索：直接隱藏整個室外世界群組 pcWorldRoot（徹底隔離外部馬路、樹木、底圖與所有他棟建築外牆）
    if (pcWorldRoot) pcWorldRoot.visible = false;
    return;
  }

  // 窗邊探頭模式：顯示外部街道／樹木與遠方天際線，僅隱藏本棟所屬鄰近區塊外牆避免擋住窗景
  if (pcWorldRoot) pcWorldRoot.visible = true;
  if (bldgLayerGroup) bldgLayerGroup.visible = false;
  if (propLayerGroup) propLayerGroup.visible = true;
  if (poiLayerGroup) poiLayerGroup.visible = false;
  if (heroLandmarkGroup) heroLandmarkGroup.visible = true;
  if (chunkBldgLayerGroup) {
    chunkBldgLayerGroup.visible = true;
    const hideRadiusM = Math.max(85, Math.max(Number(ib.halfW || 8), Number(ib.halfD || 8)) + 78);
    const hasOrigin = Number.isFinite(originLat) && Number.isFinite(originLng)
      && Number.isFinite(ib.centerLat) && Number.isFinite(ib.centerLng);
    const ibLoc = hasOrigin ? latLngToLocalXZ(ib.centerLat, ib.centerLng, originLat, originLng) : null;
    for (let i = 0; i < chunkBldgLayerGroup.children.length; i++) {
      const ch = chunkBldgLayerGroup.children[i];
      if (!ch) continue;
      if (ch.userData?.chunkKey === "roof_props" || ch.userData?.chunkKey === "canopy_pillars") {
        ch.visible = false;
        continue;
      }
      if (!ibLoc) {
        ch.visible = false;
        continue;
      }
      const cx = (ch.userData?.centerX || 0) + ch.position.x;
      const cz = (ch.userData?.centerZ || 0) + ch.position.z;
      ch.visible = Math.hypot(cx - ibLoc.x, cz - ibLoc.z) > hideRadiusM;
    }
  }
}

export function forceRebuildPcWorld3D() {
  pendingAsyncRebuild = true;
  lastBuildSig = "";
  lastWorldRebuildMs = 0;
}

// ==========================================================
// 5. 每幀同步 PC 3D 世界（追蹤非同步圖資版本＋區域風格＋500m 顯存回收＋畫質預算）
// ==========================================================
export function syncPcVirtualWorld3D(state, now, dt) {
  const pcActive = Boolean(state?.platform === "pc" && state?.inGame);
  if (pcActive !== lastSyncedPcActive) {
    lastSyncedPcActive = pcActive;
    setPcRenderQuality(null, pcActive);
  }
  applyWeatherToScene3D(pcActive, dt);

  // §2.10.2 水下青綠迷霧覆寫（相機低於水面時啟動深藍綠水下霧，浮出即由 applyWeatherToScene3D 自動還原）
  const isCamUnderwater = Boolean(
    pcActive && (state?.underwater || (state?.swimming && Number(state.altitudeM || 0) < -0.45))
  );
  const sc = getScene3D();
  if (sc?.worldScene) {
    if (isCamUnderwater) {
      if (!sc.worldScene._uwFog) {
        sc.worldScene._uwFog = new THREE.FogExp2(0x0a4d60, 0.062);
      }
      sc.worldScene.fog = sc.worldScene._uwFog;
      if (!sc.worldScene._uwBg) sc.worldScene._uwBg = new THREE.Color(0x073848);
      sc.worldScene.background = sc.worldScene._uwBg;
      waterUniformUnderwater.value = 1.0;
      waterUniformFogColor.value.setHex(0x0a4d60);
      waterUniformFogDensity.value = 0.062;
    } else {
      waterUniformUnderwater.value = 0.0;
      if (sc.worldScene.fog?.color) {
        waterUniformFogColor.value.copy(sc.worldScene.fog.color);
        waterUniformFogDensity.value = Number.isFinite(sc.worldScene.fog.density) ? sc.worldScene.fog.density : 0.0024;
      } else {
        waterUniformFogColor.value.setHex(0x94bddc);
        waterUniformFogDensity.value = 0.0024;
      }
    }
  }

  if (!pcActive) {
    if (pcWorldRoot) pcWorldRoot.visible = false;
    return false;
  }
  if (!ensurePcWorldGroups()) return false;
  pcWorldRoot.visible = true;

  // 低耗能更新水面波紋時間參數與倒樹動畫池
  const safeDt = Math.min(0.06, Math.max(0.004, Number(dt || 0.016)));
  waterUniformTime.value += safeDt;
  try { stepFallingTrees3D(safeDt); } catch (err) { console.warn("[PC 3D] stepFallingTrees3D:", err); }

  const lat = state.lat, lng = state.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;

  const preset = getPcQualityPreset();
  activeRegionPack = resolveRegionalStylePack(lat, lng, state.countryCode || "");

  const altM = Math.max(0, Number(state.altitudeM || 0));
  const weather = getCurrentWeatherState();
  const nightBucket = weather.nightFactor >= 0.55 ? 1 : 0;
  const loadMeta = getBuildingLoadMeta?.() || { version: 0, buildingsCount: 0, elevatedCount: 0, roadsCount: 0, footwaysCount: 0, waterwaysCount: 0 };
  const bldgCount = loadMeta.buildingsCount;
  const elevCount = loadMeta.elevatedCount || 0;
  const roadCount = loadMeta.roadsCount;
  const fwCount = loadMeta.footwaysCount || 0;
  const wwCount = loadMeta.waterwaysCount || 0;
  const highAltFlag = altM > 28 ? 1 : 0;

  if ((bldgCount === 0 || roadCount === 0) && (now - lastBldgAutoFetchMs) >= 12000) {
    lastBldgAutoFetchMs = now;
    refreshNearbyBuildings?.(lat, lng, false);
  }

  const isFirstBuild = originLat === null || originLng === null;
  const needOriginReset = isFirstBuild
    || distMeters(originLat, originLng, lat, lng) >= FLOATING_ORIGIN_RESET_M;
  const sig = `${loadMeta.version}_${bldgCount}_${elevCount}_${roadCount}_${fwCount}_${wwCount}_${nightBucket}_${highAltFlag}_${preset.id}_${activeRegionPack}`;
  const wantsRebuild = needOriginReset || pendingAsyncRebuild || sig !== lastBuildSig || nightBucket !== lastNightBucket;

  if (wantsRebuild && (isFirstBuild || (now - lastWorldRebuildMs) >= REBUILD_MIN_INTERVAL_MS)) {
    if (needOriginReset) {
      originLat = lat;
      originLng = lng;
      originVersion += 1;
    }
    pendingAsyncRebuild = false;
    lastBuildSig = sig;
    lastNightBucket = nightBucket;
    lastWorldRebuildMs = now;
    const runLayer = (name, fn) => {
      try { fn(); } catch (err) { console.warn(`[PC 3D] ${name} rebuild error:`, err); }
    };
    runLayer("evictFarGpuResources", () => evictFarGpuResources(lat, lng));
    runLayer("groundTiles", () => rebuildGroundTiles(originLat, originLng, altM, nightBucket === 1));
    runLayer("landuseTerrain", () => rebuildLanduseTerrain3D(originLat, originLng, nightBucket === 1, preset));
    runLayer("parks", () => rebuildParks3D(originLat, originLng, nightBucket === 1, preset));
    runLayer("roads", () => rebuildRoads3D(originLat, originLng, nightBucket === 1, preset));
    runLayer("buildingsAndProps", () => rebuildBuildingsAndProps(originLat, originLng, nightBucket === 1, preset));
    runLayer("landmarkSigns", () => rebuildLandmarkSigns3D());
    runLayer("heroLandmarks", () => syncHeroLandmarksRegistry3D(lat, lng, originLat, originLng));
  }

  syncPcInteriorOutdoorVisibility(state);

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
  // 優先嘗試正南／正北／正東／正西直線脫出（大車站與大型場館最短邊出口）
  dirs.push([-1, 0], [1, 0], [0, 1], [0, -1]);
  for (let a = 0; a < 12; a++) {
    const rad = (a * Math.PI) / 6;
    dirs.push([Math.cos(rad), Math.sin(rad)]);
  }

  const halfLatM = Math.max(4, ((hit.maxLat - hit.minLat) * 0.5) * METERS_PER_DEG_LAT);
  const halfLngM = Math.max(4, ((hit.maxLng - hit.minLng) * 0.5) * METERS_PER_DEG_LAT * cosLat);
  const maxHalfM = Math.min(180, Math.max(halfLatM, halfLngM));
  const probeDists = [
    3.5, 7, 12, 18, 26, 36,
    Math.ceil(Math.min(halfLatM, halfLngM) + 4),
    Math.ceil(maxHalfM + 5),
    55, 75, 98, 125,
  ];

  for (let di = 0; di < probeDists.length; di++) {
    const distM = probeDists[di];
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
  let outLat = nextLat;
  let outLng = nextLng;
  let bldgCollided = false;

  if (buildingColliders.length > 0) {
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
      if (!findHit(nextLat, nextLng)) {
        outLat = nextLat;
        outLng = nextLng;
      } else {
        const cosLat = Math.max(0.25, Math.cos((curLat * Math.PI) / 180));
        let dLat = curLat - curTrap.cLat;
        let dLng = (curLng - curTrap.cLng) * cosLat;
        let norm = Math.hypot(dLat, dLng);
        // 避免玩家正好落在建築幾何中心 (dLat=0, dLng=0) 時產生零向量導致原地鎖死
        if (norm < 1e-7) {
          dLat = nextLat - curLat;
          dLng = (nextLng - curLng) * cosLat;
          norm = Math.hypot(dLat, dLng);
        }
        if (norm < 1e-7) {
          dLat = -1;
          dLng = 0;
          norm = 1;
        }
        const ux = dLat / norm;
        const uy = dLng / norm;
        let escaped = false;
        for (const pushM of [1.2, 2.5, 4.5, 7.5, 11.5]) {
          const eLat = curLat + (ux * pushM) / METERS_PER_DEG_LAT;
          const eLng = curLng + (uy * pushM) / (METERS_PER_DEG_LAT * cosLat);
          if (!findHit(eLat, eLng)) {
            outLat = eLat;
            outLng = eLng;
            bldgCollided = true;
            escaped = true;
            break;
          }
        }
        if (!escaped) {
          const fullEject = pushOutOfPcBuildings3D(curLat, curLng, nextLat, nextLng);
          if (fullEject?.pushed) {
            outLat = fullEject.lat;
            outLng = fullEject.lng;
          } else {
            outLat = curLat + (ux * 1.4) / METERS_PER_DEG_LAT;
            outLng = curLng + (uy * 1.4) / (METERS_PER_DEG_LAT * cosLat);
          }
          bldgCollided = true;
        }
      }
    } else if (sweepHit(curLat, curLng, nextLat, nextLng)) {
      bldgCollided = true;
      if (!sweepHit(curLat, curLng, nextLat, curLng)) {
        outLat = nextLat;
        outLng = curLng;
      } else if (!sweepHit(curLat, curLng, curLat, nextLng)) {
        outLat = curLat;
        outLng = nextLng;
      } else {
        const midLat = curLat + (nextLat - curLat) * 0.4;
        const midLng = curLng + (nextLng - curLng) * 0.4;
        if (!sweepHit(curLat, curLng, midLat, curLng)) {
          outLat = midLat;
          outLng = curLng;
        } else if (!sweepHit(curLat, curLng, curLat, midLng)) {
          outLat = curLat;
          outLng = midLng;
        } else {
          outLat = curLat;
          outLng = curLng;
        }
      }
    }
  }

  // 疊加軍事營區圍牆與全地圖 barrier=wall|fence 實體碰撞（大門缺口自動放行）
  const wallRes = resolveWallMovementCollision(curLat, curLng, outLat, outLng, altM, Math.max(0.45, Number(radiusM || 0.75)));
  return {
    lat: wallRes.lat,
    lng: wallRes.lng,
    collided: Boolean(bldgCollided || wallRes.collided),
  };
}

export function raycastBuilding3DHit(lat1, lng1, alt1, lat2, lng2, alt2) {
  if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) return null;
  const totalDistM = distMeters(lat1, lng1, lat2, lng2);
  const dAlt = Math.abs((Number(alt2) || 0) - (Number(alt1) || 0));
  if (totalDistM < 0.04 && dAlt < 0.04) return null;

  const wallHit = raycastWallHit(lat1, lng1, alt1, lat2, lng2, alt2);
  let bldgHit = null;

  if (buildingColliders.length > 0) {
    const padDeg = 0.000045;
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

    if (candidates.length > 0) {
      // 逐幀 CCD 連續碰撞採樣（短距離步長 <= 0.45m，涵蓋端點 t=1 防高速穿牆）
      const steps = clamp(Math.ceil(Math.max(totalDistM, dAlt) / 0.45), 2, 72);
      const hitMarginDeg = 0.28 / METERS_PER_DEG_LAT;
      outer: for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const lt = lat1 + (lat2 - lat1) * t;
        const lg = lng1 + (lng2 - lng1) * t;
        const al = alt1 + (alt2 - alt1) * t;
        for (let k = 0; k < candidates.length; k++) {
          const c = candidates[k];
          const topM = (c.topM || 10) + 0.25;
          if (al < topM && isPointInsideCollider(lt, lg, c, hitMarginDeg)) {
            const prevT = Math.max(0, (i - 1) / steps);
            const pLat = lat1 + (lat2 - lat1) * prevT;
            const pLng = lng1 + (lng2 - lng1) * prevT;
            const pAlt = alt1 + (alt2 - alt1) * prevT;
            const isRoof = pAlt >= topM - 0.15 && al < topM;

            // 計算外推牆面法向量（取最近邊或由建築中心指向撞擊點）
            const cosLat = Math.max(0.2, Math.cos(lt * DEG2RAD));
            let nE = (pLng - ((c.minLng + c.maxLng) * 0.5)) * cosLat;
            let nN = pLat - ((c.minLat + c.maxLat) * 0.5);
            if (Array.isArray(c.ring) && c.ring.length >= 3) {
              let bestEdgeD2 = Infinity;
              for (let e = 0; e < c.ring.length; e++) {
                const a = c.ring[e];
                const b = c.ring[(e + 1) % c.ring.length];
                const ax = a[1] * cosLat, ay = a[0];
                const bx = b[1] * cosLat, by = b[0];
                const px = pLng * cosLat, py = pLat;
                const dx = bx - ax, dy = by - ay;
                const len2 = dx * dx + dy * dy;
                if (len2 < 1e-14) continue;
                const u = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
                const cx = ax + dx * u, cy = ay + dy * u;
                const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
                if (d2 < bestEdgeD2) {
                  bestEdgeD2 = d2;
                  let ex = px - cx;
                  let ey = py - cy;
                  const el = Math.hypot(ex, ey);
                  if (el > 1e-9) { nE = ex / el; nN = ey / el; }
                  else {
                    const len = Math.sqrt(len2);
                    nE = -dy / len;
                    nN = dx / len;
                  }
                }
              }
            }
            const nLen = Math.hypot(nE, nN) || 1;
            nE /= nLen;
            nN /= nLen;
            // 確保法線朝向射線來源側（點積 < 0 則翻轉）
            const rayE = (lng2 - lng1) * cosLat;
            const rayN = lat2 - lat1;
            if (rayE * nE + rayN * nN > 0) { nE = -nE; nN = -nN; }

            bldgHit = {
              lat: pLat,
              lng: pLng,
              hitLat: lt,
              hitLng: lg,
              altM: Math.max(0.2, pAlt),
              distM: totalDistM * prevT,
              t: prevT,
              normalE: nE,
              normalN: nN,
              isRoof,
            };
            break outer;
          }
        }
      }
    }
  }

  if (bldgHit && wallHit) {
    return (Number(wallHit.t ?? 1) < Number(bldgHit.t ?? 1)) ? wallHit : bldgHit;
  }
  return bldgHit || wallHit || null;
}

export function isLineOfSightBlockedByBuilding3D(lat1, lng1, alt1, lat2, lng2, alt2) {
  return Boolean(raycastBuilding3DHit(lat1, lng1, alt1, lat2, lng2, alt2));
}

// ── §1.2 雙層橋梁高程查詢：讓步兵與地面載具沿起迄引道平滑上橋通行，不會墜落河床或穿過橋底 ──
export function getBridgeDeckElevationAt(lat, lng, curAltM = 0) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || activeBridgeDecks.length === 0) {
    return { onBridge: false, deckY: 0 };
  }
  let bestY = 0;
  let found = false;
  const curY = Math.max(0, Number(curAltM || 0));

  for (let i = 0; i < activeBridgeDecks.length; i++) {
    const bd = activeBridgeDecks[i];
    const px = (lng - bd.refLng) * METERS_PER_DEG_LAT * bd.cosLat;
    const pz = -(lat - bd.refLat) * METERS_PER_DEG_LAT;
    const vx = bd.x2 - bd.x1;
    const vz = bd.z2 - bd.z1;
    const len = Math.hypot(vx, vz);
    if (len < 0.5) continue;
    const nx = vx / len;
    const nz = vz / len;
    const along = (px - bd.x1) * nx + (pz - bd.z1) * nz;
    const perp = Math.abs((px - bd.x1) * (-nz) + (pz - bd.z1) * nx);
    if (perp > bd.halfW + 1.1) continue;

    let targetY = -1;
    if (along >= -0.8 && along <= len + 0.8) {
      // 主橋面：在橋面上或接近引道頂端時平滑吸附（低橋或靠近已爬升高度皆可順暢銜接）
      if (curY >= bd.elevM - 3.6 || bd.elevM <= 3.6) targetY = bd.elevM;
    } else if (bd.hasStartRamp && along < -0.8 && along >= -bd.rampLenM - 1.5) {
      const frac = clamp(1 + along / bd.rampLenM, 0, 1);
      targetY = bd.elevM * frac;
    } else if (bd.hasEndRamp && along > len + 0.8 && along <= len + bd.rampLenM + 1.5) {
      const frac = clamp(1 - (along - len) / bd.rampLenM, 0, 1);
      targetY = bd.elevM * frac;
    }

    if (targetY >= 0 && Math.abs(targetY - curY) <= 3.6) {
      if (!found || targetY > bestY) {
        bestY = targetY;
        found = true;
      }
    }
  }
  return { onBridge: found, deckY: found ? Number(bestY.toFixed(2)) : 0 };
}

// ── §1.2 + §2.10 真實水域判定（湖／河／海＋水深估算）、全域水面長樹排除遮罩 (2.0m 緩衝) 與外海邊界保護 ──
function isPointNearRingEdgeM(lat, lng, ring, bufferM) {
  if (!Array.isArray(ring) || ring.length < 2 || bufferM <= 0) return false;
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  const bufSq = bufferM * bufferM;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const ax = (a[1] - lng) * METERS_PER_DEG_LAT * cosLat;
    const az = -(a[0] - lat) * METERS_PER_DEG_LAT;
    const bx = (b[1] - lng) * METERS_PER_DEG_LAT * cosLat;
    const bz = -(b[0] - lat) * METERS_PER_DEG_LAT;
    if (distPointToSegSq(0, 0, ax, az, bx, bz) <= bufSq) return true;
  }
  return false;
}

function isOnCoastlineOceanSideOrNear(lat, lng, bufferM = 0) {
  if (!activeCoastlineSegs.length) return false;
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  let bestDistSq = Infinity;
  let bestSideCross = 0;
  const maxCheckSq = 380 * 380;
  for (let i = 0; i < activeCoastlineSegs.length; i++) {
    const s = activeCoastlineSegs[i];
    const ax = (s.lng1 - lng) * METERS_PER_DEG_LAT * cosLat;
    const ay = (s.lat1 - lat) * METERS_PER_DEG_LAT;
    const bx = (s.lng2 - lng) * METERS_PER_DEG_LAT * cosLat;
    const by = (s.lat2 - lat) * METERS_PER_DEG_LAT;
    const dSq = distPointToSegSq(0, 0, ax, ay, bx, by);
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      // OSM natural=coastline 規約：沿節點方向左側為陸地、右側為海域；East-North 座標中 AB x AP < 0 為右側（海域）
      const abx = bx - ax;
      const aby = by - ay;
      const apx = -ax;
      const apy = -ay;
      bestSideCross = abx * apy - aby * apx;
    }
  }
  if (bestDistSq > maxCheckSq) return false;
  if (bufferM > 0 && bestDistSq <= bufferM * bufferM) return true;
  return bestSideCross < 0;
}

function isRawPointInWater(lat, lng) {
  for (let i = 0; i < activeWaterBodies.length; i++) {
    const wb = activeWaterBodies[i];
    if (lat < wb.minLat || lat > wb.maxLat || lng < wb.minLng || lng > wb.maxLng) continue;
    if (isPointInsideRingWithHoles(lat, lng, wb.ring, wb.holes)) {
      return { inWater: true, subKind: wb.subKind || "lake" };
    }
  }
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i < activeWaterwaySegs.length; i++) {
    const s = activeWaterwaySegs[i];
    const ax = (s.lng1 - lng) * METERS_PER_DEG_LAT * cosLat;
    const az = -(s.lat1 - lat) * METERS_PER_DEG_LAT;
    const bx = (s.lng2 - lng) * METERS_PER_DEG_LAT * cosLat;
    const bz = -(s.lat2 - lat) * METERS_PER_DEG_LAT;
    if (distPointToSegSq(0, 0, ax, az, bx, bz) <= s.halfW * s.halfW) {
      return { inWater: true, subKind: "river" };
    }
  }
  if (isOnCoastlineOceanSideOrNear(lat, lng, 0)) {
    return { inWater: true, subKind: "ocean" };
  }
  return { inWater: false, subKind: "" };
}

export function isPointInOrNearWater(lat, lng, bufferM = 2.0, elevY = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (typeof elevY === "number" && Number.isFinite(elevY) && elevY <= WATER_SURFACE_Y) return true;
  const buf = Math.max(0, Number(bufferM || 0));
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  const padLat = (buf + 1.0) / METERS_PER_DEG_LAT;
  const padLng = (buf + 1.0) / (METERS_PER_DEG_LAT * cosLat);

  // 1) 所有 OSM 水域多邊形（湖泊、水庫、池塘、河岸、海灣）＋ 2.0m 岸線安全緩衝
  for (let i = 0; i < activeWaterBodies.length; i++) {
    const wb = activeWaterBodies[i];
    if (lat < wb.minLat - padLat || lat > wb.maxLat + padLat || lng < wb.minLng - padLng || lng > wb.maxLng + padLng) {
      continue;
    }
    if (isPointInsideRingWithHoles(lat, lng, wb.ring, wb.holes)) return true;
    if (buf > 0) {
      if (isPointNearRingEdgeM(lat, lng, wb.ring, buf)) return true;
      if (Array.isArray(wb.holes)) {
        for (let h = 0; h < wb.holes.length; h++) {
          if (isPointNearRingEdgeM(lat, lng, wb.holes[h], buf)) return true;
        }
      }
    }
  }

  // 2) 所有 OSM 線段水道（river / canal / stream / drain / ditch）＋ (半寬 + 2.0m) 緩衝
  for (let i = 0; i < activeWaterwaySegs.length; i++) {
    const s = activeWaterwaySegs[i];
    const ax = (s.lng1 - lng) * METERS_PER_DEG_LAT * cosLat;
    const az = -(s.lat1 - lat) * METERS_PER_DEG_LAT;
    const bx = (s.lng2 - lng) * METERS_PER_DEG_LAT * cosLat;
    const bz = -(s.lat2 - lat) * METERS_PER_DEG_LAT;
    const effHalfW = Number(s.halfW || 3.0) + buf;
    if (distPointToSegSq(0, 0, ax, az, bx, bz) <= effHalfW * effHalfW) return true;
  }

  // 3) 海岸線 (natural=coastline) 海側與 2.0m 岸線安全緩衝
  if (isOnCoastlineOceanSideOrNear(lat, lng, buf)) return true;

  return false;
}

export function getWaterSurfaceInfoAt(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { inWater: false, subKind: "", depthM: 0 };
  const base = isRawPointInWater(lat, lng);
  if (!base.inWater) return { inWater: false, subKind: "", depthM: 0 };

  // 4 方向快速探測距離岸邊遠近，平滑區分淺水涉水 (0.45~0.85m) 與深水游泳／下潛 (1.6~8.5m)
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  let shoreNear = false;
  let midDeep = true;
  for (let a = 0; a < 4; a++) {
    const rad = (a * Math.PI) / 2;
    const pNearLat = lat + (Math.cos(rad) * 2.2) / METERS_PER_DEG_LAT;
    const pNearLng = lng + (Math.sin(rad) * 2.2) / (METERS_PER_DEG_LAT * cosLat);
    if (!isRawPointInWater(pNearLat, pNearLng).inWater) {
      shoreNear = true;
      midDeep = false;
      break;
    }
    const pMidLat = lat + (Math.cos(rad) * 7.5) / METERS_PER_DEG_LAT;
    const pMidLng = lng + (Math.sin(rad) * 7.5) / (METERS_PER_DEG_LAT * cosLat);
    if (!isRawPointInWater(pMidLat, pMidLng).inWater) {
      midDeep = false;
    }
  }
  const maxD = base.subKind === "ocean" ? 8.5 : (base.subKind === "lake" ? 4.8 : 3.4);
  const depthM = shoreNear ? 0.60 : (midDeep ? maxD : Math.min(2.2, maxD));
  return { inWater: true, subKind: base.subKind, depthM };
}

export function isBeyondOffshoreBoundary(lat, lng) {
  const info = isRawPointInWater(lat, lng);
  if (!info.inWater || info.subKind !== "ocean") return false;
  const cosLat = Math.max(0.25, Math.cos((lat * Math.PI) / 180));
  for (let a = 0; a < 8; a++) {
    const rad = (a * Math.PI) / 4;
    const probeLat = lat + (Math.cos(rad) * OFFSHORE_LIMIT_M) / METERS_PER_DEG_LAT;
    const probeLng = lng + (Math.sin(rad) * OFFSHORE_LIMIT_M) / (METERS_PER_DEG_LAT * cosLat);
    if (!isRawPointInWater(probeLat, probeLng).inWater) return false;
  }
  return true;
}

// ==========================================================
// §2.6 戰術破壞與森林樹木摧毀（物件池倒樹 0.8s＋樹樁＋路燈熄滅＋載具撞樹分級）
// ==========================================================
function recordDestroyedPropKey(key) {
  if (!key) return;
  destroyedPropKeys.add(key);
  if (destroyedPropKeys.size > 320) {
    const first = destroyedPropKeys.values().next().value;
    if (first) destroyedPropKeys.delete(first);
  }
}

function addTreeStumpAtLocal(x, z, sc = 1) {
  if (!propLayerGroup) return;
  if (!sharedStumpGeo) {
    sharedStumpGeo = new THREE.CylinderGeometry(0.18, 0.26, 0.56, 6);
  }
  const mesh = new THREE.Mesh(sharedStumpGeo, getVoxelMaterial(0x5c4028, { roughness: 0.94, metalness: 0.02 }));
  mesh.position.set(x, 0.28 * sc, z);
  mesh.scale.set(sc, sc, sc);
  propLayerGroup.add(mesh);
}

function spawnFallingTreeAnim(tree, impactHeadingDeg = 0) {
  if (!propLayerGroup) return;
  if (fallingTreesPool.length >= 10) {
    const old = fallingTreesPool.shift();
    if (old?.pivot?.parent) old.pivot.parent.remove(old.pivot);
  }
  if (!sharedFallTrunkGeo) {
    sharedFallTrunkGeo = new THREE.CylinderGeometry(0.15, 0.23, 2.5, 6);
    sharedFallTrunkGeo.translate(0, 1.25, 0);
  }
  if (!sharedFallLeafGeo) {
    sharedFallLeafGeo = new THREE.DodecahedronGeometry(1.15, 0);
  }
  const pivot = new THREE.Group();
  pivot.position.set(tree.x, 0.25 * tree.sc, tree.z);
  const fallYaw = -((Number(impactHeadingDeg) || 0) * Math.PI) / 180;
  pivot.rotation.order = "YXZ";
  pivot.rotation.y = fallYaw;

  const trunk = new THREE.Mesh(sharedFallTrunkGeo, getVoxelMaterial(0x5c4028, { roughness: 0.92 }));
  trunk.scale.set(tree.sc, tree.sc * (tree.type === "palm" ? 1.8 : 1.0), tree.sc);
  pivot.add(trunk);

  const crown = new THREE.Mesh(sharedFallLeafGeo, getVoxelMaterial(0x557038, { roughness: 0.88 }));
  crown.position.set(0, (tree.type === "palm" ? 4.4 : 3.0) * tree.sc, 0);
  crown.scale.setScalar(tree.sc * (tree.type === "palm" ? 0.95 : 1.15));
  pivot.add(crown);

  propLayerGroup.add(pivot);
  fallingTreesPool.push({ pivot, age: 0, fallDur: 0.8, life: 5.0 });
}

function stepFallingTrees3D(safeDt) {
  for (let i = fallingTreesPool.length - 1; i >= 0; i--) {
    const ft = fallingTreesPool[i];
    ft.age += safeDt;
    if (ft.age >= ft.life || !ft.pivot.parent) {
      if (ft.pivot.parent) ft.pivot.parent.remove(ft.pivot);
      fallingTreesPool.splice(i, 1);
      continue;
    }
    const p = clamp(ft.age / ft.fallDur, 0, 1);
    // 加速倒伏曲線（傾倒約 86°）
    const ease = p * p;
    ft.pivot.rotation.x = -ease * 1.48;
  }
}

function hideTreeInstanceAndFell(tree, impactHeadingDeg = 0) {
  if (!tree || tree.destroyed) return false;
  tree.destroyed = true;
  tree.hp = 0;
  recordDestroyedPropKey(tree.key);

  if (tree.type === "broadleaf" && activeTreeMeshes) {
    const { trunks, leafMain, leafAccent } = activeTreeMeshes;
    trunks.setMatrixAt(tree.idx, ZERO_MAT4);
    leafMain.setMatrixAt(tree.idx * 2, ZERO_MAT4);
    leafMain.setMatrixAt(tree.idx * 2 + 1, ZERO_MAT4);
    leafAccent.setMatrixAt(tree.idx, ZERO_MAT4);
    trunks.instanceMatrix.needsUpdate = true;
    leafMain.instanceMatrix.needsUpdate = true;
    leafAccent.instanceMatrix.needsUpdate = true;
  } else if (tree.type === "palm" && activePalmMeshes) {
    const { pTrunks, pFronds } = activePalmMeshes;
    pTrunks.setMatrixAt(tree.idx, ZERO_MAT4);
    for (let f = 0; f < 4; f++) pFronds.setMatrixAt(tree.idx * 4 + f, ZERO_MAT4);
    pTrunks.instanceMatrix.needsUpdate = true;
    pFronds.instanceMatrix.needsUpdate = true;
  }

  addTreeStumpAtLocal(tree.x, tree.z, tree.sc);
  spawnFallingTreeAnim(tree, impactHeadingDeg);
  return true;
}

function hideLampInstance(lamp) {
  if (!lamp || lamp.destroyed) return false;
  lamp.destroyed = true;
  lamp.hp = 0;
  recordDestroyedPropKey(lamp.key);

  if (activeLampMeshes) {
    const { poles, arms, bulbs, glowDecals } = activeLampMeshes;
    poles.setMatrixAt(lamp.idx, ZERO_MAT4);
    bulbs.setMatrixAt(lamp.idx, ZERO_MAT4);
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    if (arms) {
      arms.setMatrixAt(lamp.idx, ZERO_MAT4);
      arms.instanceMatrix.needsUpdate = true;
    }
    if (glowDecals) {
      // 同步熄滅該路燈於地面的照明光暈貼花
      glowDecals.setMatrixAt(lamp.idx, ZERO_MAT4);
      glowDecals.instanceMatrix.needsUpdate = true;
    }
  }
  return true;
}

// ── 武器爆炸／機砲／子彈對路邊街景與森林樹木破壞判定 (§2.6.2 & §2.6.5) ──
export function damageDestructiblesInRadius3D(lat, lng, radiusM = 6, dmg = 80, weaponType = "bullet", impactHeadingDeg = 0) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { treesFelled: 0, lampsBroken: 0 };
  const isHeavyOrd = weaponType === "tank_shell" || weaponType === "rocket_missile" || weaponType === "frag" || weaponType === "explosive";
  const isAutocannon = weaponType === "autocannon";
  let treesFelled = 0;
  let lampsBroken = 0;

  // 1) 路燈破壞（任何武器／爆炸命中皆可破壞並熄滅地面光暈）
  for (let i = 0; i < destructibleLamps.length; i++) {
    const lp = destructibleLamps[i];
    if (lp.destroyed) continue;
    const d = distMeters(lat, lng, lp.lat, lp.lng);
    if (d <= Math.max(1.6, radiusM)) {
      lp.hp -= Math.max(15, Number(dmg) || 35);
      if (lp.hp <= 0) {
        if (hideLampInstance(lp)) lampsBroken += 1;
      }
    }
  }

  // 2) 森林／行道樹木破壞（重火砲／爆炸直接倒伏；機砲累積破壞；輕武器不擊倒）
  if (isHeavyOrd || isAutocannon) {
    const treeR = isHeavyOrd ? Math.max(4.5, radiusM) : Math.max(2.2, radiusM);
    for (let i = 0; i < destructibleTrees.length; i++) {
      const tr = destructibleTrees[i];
      if (tr.destroyed) continue;
      const d = distMeters(lat, lng, tr.lat, tr.lng);
      if (d <= treeR) {
        const effDmg = isHeavyOrd ? Math.max(180, Number(dmg) || 180) : Math.max(38, Number(dmg) || 45);
        tr.hp -= effDmg;
        if (tr.hp <= 0) {
          if (hideTreeInstanceAndFell(tr, impactHeadingDeg)) treesFelled += 1;
        }
      }
    }
  }

  return { treesFelled, lampsBroken };
}

// ── 載具撞樹分級結算 (§2.6.5) ──
export function checkVehicleTreeCollision3D(lat, lng, vehKind, speedMps = 0, headingDeg = 0) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || destructibleTrees.length === 0) {
    return { hit: false, vehDmg: 0, riderDmg: 0, speedMult: 1, hardStop: false, felled: false };
  }
  const kind = String(vehKind || "");
  const isHeli = kind === "heli";
  const hitRadius = isHeli ? 3.8 : (kind === "motorcycle" ? 1.25 : (kind === "tank" || kind === "ifv" || kind === "apc" ? 2.6 : 2.0));

  for (let i = 0; i < destructibleTrees.length; i++) {
    const tr = destructibleTrees[i];
    if (tr.destroyed) continue;
    const d = distMeters(lat, lng, tr.lat, tr.lng);
    if (d > hitRadius) continue;

    if (kind === "tank") {
      hideTreeInstanceAndFell(tr, headingDeg);
      return { hit: true, vehDmg: 5, riderDmg: 0, speedMult: 0.88, hardStop: false, felled: true };
    }
    if (kind === "ifv" || kind === "apc") {
      hideTreeInstanceAndFell(tr, headingDeg);
      return { hit: true, vehDmg: 17, riderDmg: 0, speedMult: 0.70, hardStop: false, felled: true };
    }
    if (kind === "humvee" || kind === "ugv") {
      if (!tr.isThick) {
        hideTreeInstanceAndFell(tr, headingDeg);
        return { hit: true, vehDmg: 32, riderDmg: 0, speedMult: 0.62, hardStop: false, felled: true };
      }
      return { hit: true, vehDmg: 50, riderDmg: 0, speedMult: 0, hardStop: true, felled: false };
    }
    if (isHeli) {
      hideTreeInstanceAndFell(tr, headingDeg);
      return { hit: true, vehDmg: 88, riderDmg: 0, speedMult: 0.45, hardStop: false, felled: true };
    }
    // pickup / car / motorcycle：硬攔停＋依車速受重傷，機車同步施加騎士撞擊傷害
    const spdScale = clamp(speedMps / 16, 0.5, 1.35);
    const vehDmg = Math.round((kind === "motorcycle" ? 45 : 62) * spdScale);
    const riderDmg = kind === "motorcycle" ? Math.round(24 * spdScale) : 0;
    return { hit: true, vehDmg, riderDmg, speedMult: 0, hardStop: true, felled: false };
  }

  return { hit: false, vehDmg: 0, riderDmg: 0, speedMult: 1, hardStop: false, felled: false };
}

export function clearPcVirtualWorld3D() {
  workerChunkReqId += 1;
  if (tileLayerGroup) clearGroupChildren(tileLayerGroup);
  if (landuseLayerGroup) clearGroupChildren(landuseLayerGroup);
  if (parkLayerGroup) clearGroupChildren(parkLayerGroup);
  if (roadLayerGroup) clearGroupChildren(roadLayerGroup);
  if (bldgLayerGroup) clearGroupChildren(bldgLayerGroup);
  if (chunkBldgLayerGroup) clearGroupChildren(chunkBldgLayerGroup);
  if (propLayerGroup) clearGroupChildren(propLayerGroup);
  if (poiLayerGroup) clearGroupChildren(poiLayerGroup);
  if (heroLandmarkGroup) {
    loadedHeroLandmarks.forEach((rec) => {
      if (rec?.root) {
        heroLandmarkGroup.remove(rec.root);
        disposeGltfDeep(rec.root);
      }
    });
    loadedHeroLandmarks.clear();
  }
  destructibleTrees.length = 0;
  destructibleLamps.length = 0;
  fallingTreesPool.length = 0;
  activeTreeMeshes = null;
  activePalmMeshes = null;
  activeLampMeshes = null;
  buildingColliders = [];
  landmarkColliders = [];
  activeParksMeta = [];
  activeBridgeDecks = [];
  activeWaterBodies = [];
  activeWaterwaySegs = [];
  activeCoastlineSegs = [];
  lastRoadSegments = [];
  originLat = null;
  originLng = null;
  lastBuildSig = "";
  lastWorldRebuildMs = 0;
  lastSyncedPcActive = null;
}
