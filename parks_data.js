// ==========================================================
// GLOBAL AR HUNT V11.5 - 全台 33 大公園、外層公園優先 OSM 貼邊、都市鋪裝道路取點與軍區／水域／山區排除模組 (parks_data.js)
// 1. 全版本對齊 V11.5，快取鍵升級至 v11_5，零 Emoji 與零外部遊戲名稱
// 2. 強化 refreshNearbyRoads 與 pickRoadsidePoint：
//    - Overpass 嚴格限定都市鋪裝道路（排除步道／泥土路／山路／隧道／橋樑／私人或軍區管制道路）
//    - 同步掃描並快取軍事管制區、水域／海岸線／河川與山區／懸崖／採石場排除區 (isUnsafeTerrain)
//    - OSRM 備援改用 driving 路徑且距離門檻 ≤ 90m，避免將點位吸往登山步道或海上
//    - pickRoadsidePoint(..., { requireRoad: true }) 無已驗證都市道路點時嚴格回傳 null，杜絕登入盲刷與不安全地形生成
// 3. 完整保留全台 33 大公園、外層公園優先包覆、5 處座標校正、固定喪屍／視窗多邊形快取與 Photon 備援
// ==========================================================
import { clamp, normDeg, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=11.5";

const OSM_CACHE_KEY = "ar_osm_parks_cache_v11_5";
const ZOMBIE_POLY_CACHE_KEY = "ar_osm_zombie_polys_v11_5";
const LARGE_POLY_CACHE_KEY = "ar_osm_large_polys_v11_5";
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const POLY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const POLY_RETRY_COOLDOWN_MS = 120 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const FAIL_COOLDOWN_MS = 60 * 1000;
const ROAD_FAIL_COOLDOWN_MS = 30 * 1000;
const SMALL_PARK_SCAN_M = 2000;
const LARGE_PARK_SCAN_M = 10000;
const SMALL_DEDUP_M = 140;
const MILITARY_EXCLUSION_M = 280;

const ROAD_SCAN_M = 280;
const ROAD_RESCAN_MOVE_M = 120;
const ROAD_CACHE_TTL_MS = 5 * 60 * 1000;
const OSRM_MAX_SNAP_DIST_M = 90;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const PHOTON_SEARCH_ENDPOINT = "https://photon.komoot.io/api/";
const PHOTON_REVERSE_ENDPOINT = "https://photon.komoot.io/reverse";
const OSRM_DRIVING_NEAREST_ENDPOINT = "https://router.project-osrm.org/nearest/v1/driving/";

const MOUNTAIN_PARK_RE = /國家公園|山脈|登山|步道|森林遊樂區|保護區|國家風景區|national\s*park|mountain/i;
const MILITARY_RE = /營區|軍營|軍事|基地|部隊|指揮部|憲兵|空軍|海軍|陸軍|聯勤|彈藥庫|military|barracks|airfield/i;
const COMMUNITY_HALL_RE = /活動中心|聚會所|集會所|里民|社區中心|文化館|體育館/i;
const PHOTON_NOISE_RE = /停車場|停車|公車|客運|車站|轉運站|站$|路$|街$|巷$|弄$|號$|診所|藥局|超商|飯店|旅館|民宿|餐廳|咖啡|銀行|郵局|國小|國中|高中|大學|幼稚園|幼兒園/i;

const URBAN_PAVED_HIGHWAYS = new Set([
  "residential",
  "tertiary",
  "secondary",
  "primary",
  "unclassified",
  "living_street",
  "pedestrian",
  "service",
]);
const UNPAVED_SURFACE_RE = /^(unpaved|dirt|gravel|grass|mud|sand|ground|earth|woodchips|rock|pebblestone|compacted|fine_gravel)$/i;
const RESTRICTED_ACCESS_RE = /^(private|no|military|forestry|agricultural)$/i;

// 固定喪屍清剿據點排除清單（已校正中正紀念堂／新莊運動公園／苗栗體育場／中興文創／恆春石牌公園）
const FIXED_ZOMBIE_SITE_RE = /德興運動場|德興運動公園|德興體育場|花蓮縣立體育場|花蓮縣文化局|文化局廣場|東大門夜市|自由廣場|中正紀念堂|台北流行音樂中心|新北市市民廣場|新莊體育|新莊運動公園|桃園藝文廣場|桃園市立田徑場|新竹市立體育場|新竹縣體育場|苗栗縣立體育場|台中市民廣場|文心森林公園|彰化縣立體育場|南投縣立體育場|斗六體育場|膨鼠森林公園|嘉義市立體育場|台南市立體育場|高雄市文化中心|高雄國家體育場|世運主場館|屏東縣立體育場|恆春古城|石牌公園|猴洞山|中興文化創意園區|鐵花村/i;
const FIXED_ZOMBIE_EXCLUSION_ZONES = [
  { lat: 25.1306, lng: 121.7443, radiusM: 180 }, // 基隆文化／海洋廣場
  { lat: 25.0357, lng: 121.5202, radiusM: 320 }, // 中正紀念堂園區
  { lat: 25.0525, lng: 121.5987, radiusM: 200 }, // 台北流行音樂中心
  { lat: 25.0135, lng: 121.4648, radiusM: 180 }, // 新北市市民廣場（板橋）
  { lat: 25.0414, lng: 121.4488, radiusM: 320 }, // 新莊運動公園
  { lat: 25.0165, lng: 121.3005, radiusM: 200 }, // 桃園藝文廣場
  { lat: 24.9935, lng: 121.3248, radiusM: 220 }, // 桃園市立田徑場
  { lat: 24.8010, lng: 120.9818, radiusM: 160 }, // 新竹市立體育場
  { lat: 24.8211, lng: 121.0185, radiusM: 220 }, // 新竹縣體育場
  { lat: 24.5772, lng: 120.8414, radiusM: 240 }, // 苗栗縣立體育場（經國路正址）
  { lat: 24.1501, lng: 120.6636, radiusM: 190 }, // 台中市民廣場
  { lat: 24.1458, lng: 120.6443, radiusM: 220 }, // 台中文心森林公園
  { lat: 24.0694, lng: 120.5567, radiusM: 220 }, // 彰化縣立體育場
  { lat: 23.9038, lng: 120.6813, radiusM: 220 }, // 南投縣立體育場
  { lat: 23.6982, lng: 120.5300, radiusM: 220 }, // 斗六膨鼠森林公園
  { lat: 23.4735, lng: 120.4619, radiusM: 220 }, // 嘉義市立體育場
  { lat: 22.9781, lng: 120.2066, radiusM: 220 }, // 台南市立體育場
  { lat: 22.6270, lng: 120.3175, radiusM: 200 }, // 高雄市文化中心
  { lat: 22.7029, lng: 120.2949, radiusM: 260 }, // 高雄國家體育場
  { lat: 22.6752, lng: 120.4932, radiusM: 220 }, // 屏東縣立體育場／屏東公園
  { lat: 22.0042, lng: 120.7428, radiusM: 180 }, // 恆春石牌公園／猴洞山
  { lat: 24.6943, lng: 121.7715, radiusM: 240 }, // 宜蘭中興文創園區
  { lat: 22.7517, lng: 121.1466, radiusM: 190 }, // 台東鐵花村草坪
  { lat: 23.9888, lng: 121.6296, radiusM: 200 }, // 花蓮縣文化局廣場
  { lat: 24.0033, lng: 121.5835, radiusM: 380 }, // 花蓮德興運動場／運動公園
  { lat: 23.9739, lng: 121.6110, radiusM: 200 }, // 花蓮東大門夜市廣場
];

function isFixedZombieExclusion(lat, lng, rawName = "") {
  if (rawName && FIXED_ZOMBIE_SITE_RE.test(rawName)) return true;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return FIXED_ZOMBIE_EXCLUSION_ZONES.some((z) => distMeters(lat, lng, z.lat, z.lng) <= z.radiusM);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function hashStr(str) {
  let h = 2166136261;
  const s = String(str || "p");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normalizePhotonOsmType(t) {
  const s = String(t || "").trim().toUpperCase();
  if (s === "N" || s === "NODE") return "node";
  if (s === "W" || s === "WAY") return "way";
  if (s === "R" || s === "RELATION") return "relation";
  return "";
}

function makeBboxStr(lat, lng, radiusM) {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * cosLat);
  const s = (lat - dLat).toFixed(5);
  const w = (lng - dLng).toFixed(5);
  const n = (lat + dLat).toFixed(5);
  const e = (lng + dLng).toFixed(5);
  return `${s},${w},${n},${e}`;
}

function makePhotonBboxStr(lat, lng, radiusM) {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * cosLat);
  const w = (lng - dLng).toFixed(5);
  const s = (lat - dLat).toFixed(5);
  const e = (lng + dLng).toFixed(5);
  const n = (lat + dLat).toFixed(5);
  return `${w},${s},${e},${n}`;
}

function makeApproxPoly(lat, lng, rxM, ryM, rotDeg = 0) {
  const pts = [];
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const rad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const lx = Math.cos(a) * rxM;
    const ly = Math.sin(a) * ryM;
    const rx = lx * cosR - ly * sinR;
    const ry = lx * sinR + ly * cosR;
    const dLat = ry / 111320;
    const dLng = rx / (111320 * cosLat);
    pts.push([Number((lat + dLat).toFixed(6)), Number((lng + dLng).toFixed(6))]);
  }
  return pts;
}

function makeApproxPolyFromBounds(cLat, cLng, bounds, fallbackRadiusM = 240) {
  if (bounds) {
    const rxM = clamp(distMeters(cLat, bounds.minlon, cLat, bounds.maxlon) * 0.44, 150, 450);
    const ryM = clamp(distMeters(bounds.minlat, cLng, bounds.maxlat, cLng) * 0.44, 150, 450);
    return makeApproxPoly(cLat, cLng, rxM, ryM, 0);
  }
  const r = clamp(fallbackRadiusM, 150, 450);
  return makeApproxPoly(cLat, cLng, r, r, 0);
}

function calcPolygonAreaM2(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  const lat0 = ring[0][0];
  const lng0 = ring[0][1];
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % ring.length];
    const x1 = (p1[1] - lng0) * 111320 * cosLat;
    const y1 = (p1[0] - lat0) * 111320;
    const x2 = (p2[1] - lng0) * 111320 * cosLat;
    const y2 = (p2[0] - lat0) * 111320;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

function distPointToSegmentM(lat, lng, aLat, aLng, bLat, bLng) {
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const ax = (aLng - lng) * 111320 * cosLat;
  const ay = (aLat - lat) * 111320;
  const bx = (bLng - lng) * 111320 * cosLat;
  const by = (bLat - lat) * 111320;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-6 ? clamp(-(ax * dx + ay * dy) / lenSq, 0, 1) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function isPointNearPolyline(lat, lng, pts, maxDistM, closed = false) {
  if (!Array.isArray(pts) || pts.length < 2) return false;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (distPointToSegmentM(lat, lng, a[0], a[1], b[0], b[1]) <= maxDistM) {
      return true;
    }
  }
  return false;
}

export function isPointInPolygon(lat, lng, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function getDistanceToLargeParkBoundary(lat, lng, site) {
  if (!site) return Infinity;
  const ring = site.polygon;
  if (Array.isArray(ring) && ring.length >= 3) {
    if (isPointInPolygon(lat, lng, ring)) return 0;
    let minD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const d = distPointToSegmentM(lat, lng, a[0], a[1], b[0], b[1]);
      if (d < minD) minD = d;
    }
    return minD;
  }
  const cLat = site.centerLat ?? site.lat;
  const cLng = site.centerLng ?? site.lng;
  const r = site.radiusM || 180;
  return Math.max(0, distMeters(lat, lng, cLat, cLng) - r);
}

function simplifyRing(ring, maxPts = 48) {
  if (!Array.isArray(ring) || ring.length <= maxPts) return ring || [];
  const step = Math.ceil(ring.length / maxPts);
  const out = [];
  for (let i = 0; i < ring.length; i += step) out.push(ring[i]);
  return out;
}

function stitchOuterWays(ways) {
  if (!Array.isArray(ways) || ways.length === 0) return [];
  const segs = ways
    .filter((w) => Array.isArray(w.geometry) && w.geometry.length >= 2)
    .map((w) => w.geometry.map((g) => [Number(g.lat.toFixed(6)), Number(g.lon.toFixed(6))]));
  if (segs.length === 0) return [];
  if (segs.length === 1) return segs[0];

  const samePt = (a, b) => Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;
  let bestRing = segs[0];
  const used = new Array(segs.length).fill(false);

  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const chain = segs[i].slice();
    let extended = true;
    while (extended) {
      extended = false;
      const tail = chain[chain.length - 1];
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const s = segs[j];
        if (samePt(tail, s[0])) {
          chain.push(...s.slice(1));
          used[j] = true;
          extended = true;
          break;
        }
        if (samePt(tail, s[s.length - 1])) {
          chain.push(...s.slice(0, -1).reverse());
          used[j] = true;
          extended = true;
          break;
        }
      }
    }
    if (chain.length > bestRing.length) bestRing = chain;
  }
  return bestRing;
}

function extractElementPolygon(el) {
  let raw = [];
  if (Array.isArray(el.geometry) && el.geometry.length >= 3) {
    raw = el.geometry.map((g) => [Number(g.lat.toFixed(6)), Number(g.lon.toFixed(6))]);
  } else if (Array.isArray(el.members)) {
    const outerWays = el.members.filter((m) => m.role === "outer" && Array.isArray(m.geometry) && m.geometry.length >= 2);
    raw = stitchOuterWays(outerWays.length ? outerWays : el.members);
  }
  return raw.length >= 3 ? simplifyRing(raw, 48) : [];
}

function isClosedGeometry(geom) {
  if (!Array.isArray(geom) || geom.length < 4) return false;
  const first = geom[0];
  const last = geom[geom.length - 1];
  return Math.abs(first.lat - last.lat) < 1e-5 && Math.abs(first.lon - last.lon) < 1e-5;
}

function mkLargePark(id, name, cLat, cLng, areaHa, rxM, ryM, rotDeg = 0) {
  const poly = makeApproxPoly(cLat, cLng, rxM, ryM, rotDeg);
  return {
    id,
    name,
    category: `大型公園 (${areaHa}公頃·突圍)`,
    lat: cLat,
    lng: cLng,
    centerLat: cLat,
    centerLng: cLng,
    isLargePark: true,
    pinnedFallback: true,
    hasExactPoly: false,
    areaHa,
    polygon: poly,
    radiusM: Math.round((rxM + ryM) * 0.5),
  };
}

// ── 全台 33 處 >=15 公頃免費大型公園內建清單（大型副本單獨制） ──
export const FALLBACK_PARKS = [
  mkLargePark("fb_tp_daan",      "大安森林公園",         25.0301, 121.5357, 26,   205, 310),
  mkLargePark("fb_tp_youth",     "青年公園",             25.0228, 121.5055, 25,   220, 240),
  mkLargePark("fb_tp_dajia",     "大佳河濱公園",         25.0736, 121.5361, 42,   360, 210),
  mkLargePark("fb_nt_metro",     "新北大都會公園",       25.0560, 121.4782, 424,  200, 420, 15),
  mkLargePark("fb_nt_sunshine",  "陽光運動公園",         24.9762, 121.5190, 20,   180, 210),
  mkLargePark("fb_ty_hutoushan", "虎頭山公園",           25.0028, 121.3282, 15,   220, 230),
  mkLargePark("fb_hc_green",     "青青草原",             24.7731, 120.9278, 64,   360, 340),
  mkLargePark("fb_hc_park",      "新竹公園",             24.8012, 120.9794, 18,   210, 215),
  mkLargePark("fb_ml_zhunan",    "竹南運動公園",         24.6889, 120.8872, 17,   220, 230),
  mkLargePark("fb_tc_metro",     "臺中都會公園",         24.2082, 120.5968, 88,   330, 310),
  mkLargePark("fb_tc_central",   "臺中中央公園",         24.1872, 120.6540, 67,   260, 420),
  mkLargePark("fb_tc_aofeng",    "鰲峰山運動公園",       24.2706, 120.5818, 60,   270, 260),
  mkLargePark("fb_ch_xizhou",    "溪州公園",             23.8403, 120.4990, 123,  320, 280),
  mkLargePark("fb_yl_expo",      "雲林農博生態園區",     23.7278, 120.4235, 18,   210, 210),
  mkLargePark("fb_cy_beixiang",  "北香湖公園",           23.4928, 120.4472, 25,   220, 240),
  mkLargePark("fb_cy_park",      "嘉義公園",             23.4828, 120.4638, 23,   260, 250),
  mkLargePark("fb_tn_metro",     "臺南都會公園",         22.9347, 120.2261, 66,   360, 380),
  mkLargePark("fb_kh_weiwuying", "衛武營都會公園",       22.6206, 120.3412, 47,   290, 330),
  mkLargePark("fb_kh_metro",     "高雄都會公園",         22.7331, 120.3108, 95,   400, 300),
  mkLargePark("fb_kh_cijin",     "旗津海岸公園",         22.5965, 120.2795, 45,   95,  380, 35),
  mkLargePark("fb_pt_civic",     "屏東縣民公園",         22.6560, 120.4905, 20,   220, 190),
  mkLargePark("fb_pt_linhou",    "林後四林平地森林園區", 22.5378, 120.5895, 1005, 380, 360),
  mkLargePark("fb_pt_dawan",     "恆春墾丁大灣草坪",     21.9436, 120.7995, 18,   240, 150, -18),
  mkLargePark("fb_il_luodong",   "羅東運動公園",         24.6838, 121.7556, 47,   360, 360),
  mkLargePark("fb_il_yilan",     "宜蘭運動公園",         24.7385, 121.7528, 27,   250, 230),
  mkLargePark("fb_il_dongshan",  "冬山河親水公園",       24.6725, 121.8128, 24,   260, 250),
  mkLargePark("fb_hl_meilun",    "美崙山生態公園",       23.9922, 121.6132, 50,   230, 340),
  mkLargePark("fb_hl_pacific",   "太平洋公園南濱段",     23.9685, 121.6112, 21,   180, 260, -25),
  mkLargePark("fb_hl_zhikaxuan", "知卡宣綠森林親水公園", 23.9522, 121.5841, 18,   210, 240),
  mkLargePark("fb_hl_danong",    "大農大富平地森林園區", 23.6152, 121.4145, 1250, 400, 400),
  mkLargePark("fb_tt_forest",    "臺東森林公園",         22.7652, 121.1583, 280,  380, 380),
  mkLargePark("fb_km_zhongshan", "中山紀念林",           24.4446, 118.3522, 100,  360, 360),
  mkLargePark("fb_ph_lintou",    "林投公園",             23.5596, 119.6412, 20,   220, 190),
];

let osmSites = [];
let militaryZones = [];
// V11.5 地形排除區快取（水域／河川／海岸線／山區／懸崖／採石場）
// 支援三種項目：{ type: "poly", ring, bufferM } | { type: "line", pts, bufferM } | { type: "point", lat, lng, radiusM }
let terrainHazards = [];
let lastOsmFetchMs = 0;
let lastFailMs = 0;
let lastRoadFailMs = 0;
let lastOsmLat = null;
let lastOsmLng = null;
let osmFetching = false;
let osmStatus = "尚未掃描";
let lastHttpErr = "";

// 固定喪屍與大型公園真實 OSM 多邊形快取（7 天）與失敗重試冷卻
let fixedZombiePolyMap = new Map();
let largeParkPolyMap = new Map();
const attemptedPolyAt = new Map();
let fixedZombiePolyFetching = false;
let viewportPolyFetching = false;

let roadPoints = [];
let lastRoadFetchMs = 0;
let lastRoadLat = null;
let lastRoadLng = null;
let roadFetchPromise = null;

export function getOsmSites() { return osmSites; }
export function getOsmStatus() { return osmStatus; }
export function getMilitaryZonesCount() { return militaryZones.length; }

export function isNearMilitaryZone(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (!Array.isArray(militaryZones) || militaryZones.length === 0) return false;
  return militaryZones.some((mz) => distMeters(lat, lng, mz.lat, mz.lng) <= MILITARY_EXCLUSION_M);
}

export function isUnsafeTerrain(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
  if (isNearMilitaryZone(lat, lng)) return true;
  if (!Array.isArray(terrainHazards) || terrainHazards.length === 0) return false;
  for (const hz of terrainHazards) {
    if (!hz) continue;
    if (hz.type === "point") {
      if (distMeters(lat, lng, hz.lat, hz.lng) <= (hz.radiusM || 60)) return true;
    } else if (hz.type === "poly" && Array.isArray(hz.ring) && hz.ring.length >= 3) {
      if (isPointInPolygon(lat, lng, hz.ring)) return true;
      if ((hz.bufferM || 0) > 0 && isPointNearPolyline(lat, lng, hz.ring, hz.bufferM, true)) return true;
    } else if (hz.type === "line" && Array.isArray(hz.pts) && hz.pts.length >= 2) {
      if (isPointNearPolyline(lat, lng, hz.pts, hz.bufferM || 18, false)) return true;
    }
  }
  return false;
}

export function hasVerifiedRoads(lat = null, lng = null) {
  if (roadPoints.length === 0) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
  if (lastRoadLat != null && lastRoadLng != null && distMeters(lat, lng, lastRoadLat, lastRoadLng) > ROAD_SCAN_M * 1.4) {
    return false;
  }
  return roadPoints.some((rp) => !isUnsafeTerrain(rp.lat, rp.lng));
}

function loadPolyMapCache(storageKey, targetMap) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    const now = Date.now();
    Object.entries(parsed).forEach(([id, entry]) => {
      if (entry && Array.isArray(entry.polygon) && entry.polygon.length >= 3 && (now - (entry.ts || 0)) < POLY_CACHE_TTL_MS) {
        targetMap.set(id, entry);
      }
    });
  } catch (_) {}
}

function savePolyMapCache(storageKey, targetMap) {
  try {
    const obj = {};
    targetMap.forEach((v, k) => { obj[k] = v; });
    localStorage.setItem(storageKey, JSON.stringify(obj));
  } catch (_) {}
}

export function applyFixedZombiePolygons(sites) {
  if (!Array.isArray(sites)) return sites;
  sites.forEach((s) => {
    if (!s || !s.id) return;
    const cached = fixedZombiePolyMap.get(s.id);
    if (cached && Array.isArray(cached.polygon) && cached.polygon.length >= 3) {
      s.polygon = cached.polygon;
      s.hasExactPoly = true;
      if (
        Number.isFinite(cached.lat) && Number.isFinite(cached.lng)
        && !isPointInPolygon(s.lat, s.lng, cached.polygon)
      ) {
        s.lat = cached.lat;
        s.lng = cached.lng;
        s.centerLat = cached.lat;
        s.centerLng = cached.lng;
      }
    }
  });
  return sites;
}

function applyLargeParkPolygons(sites) {
  if (!Array.isArray(sites)) return sites;
  sites.forEach((s) => {
    if (!s || !s.isLargePark || !s.id) return;
    const cached = largeParkPolyMap.get(s.id);
    if (cached && Array.isArray(cached.polygon) && cached.polygon.length >= 3) {
      s.polygon = cached.polygon;
      s.hasExactPoly = true;
      if (Number.isFinite(cached.lat) && Number.isFinite(cached.lng)) {
        s.lat = cached.lat;
        s.lng = cached.lng;
        s.centerLat = cached.lat;
        s.centerLng = cached.lng;
      }
      if (cached.areaHa >= 10) {
        s.areaHa = Math.max(s.areaHa || 15, cached.areaHa);
        s.category = `大型公園 (${s.areaHa}公頃·突圍)`;
      }
    }
  });
  return sites;
}

function hasNameOverlap(siteName, osmName) {
  if (!siteName || !osmName) return false;
  const clean = (s) => String(s).replace(/（.*?）|\(.*?\)|\/.*$|廣場|草坪|公園|園區|體育場/g, "").trim();
  const a = clean(siteName);
  const b = clean(osmName);
  if (a.length < 2 || b.length < 2) return false;
  return b.includes(a) || a.includes(b) || b.includes(a.slice(0, 2));
}

function isOuterParkOrComplex(tags = {}) {
  const leisure = String(tags.leisure || "");
  const landuse = String(tags.landuse || "");
  const tourism = String(tags.tourism || "");
  const amenity = String(tags.amenity || "");
  return (
    leisure === "park"
    || leisure === "sports_centre"
    || leisure === "nature_reserve"
    || landuse === "recreation_ground"
    || tourism === "attraction"
    || tourism === "theme_park"
    || amenity === "arts_centre"
    || amenity === "cultural_centre"
  );
}

// ── 外層公園優先包覆＋面積加權評分：體育館／廣場位於公園內時直接包覆整座公園 ──
async function fetchOneSiteExactPolygon(site, isLargePark = false) {
  const now = Date.now();
  const lastTry = attemptedPolyAt.get(site.id) || 0;
  if (now - lastTry < POLY_RETRY_COOLDOWN_MS) return false;
  attemptedPolyAt.set(site.id, now);

  const cLat = site.centerLat ?? site.lat;
  const cLng = site.centerLng ?? site.lng;
  const scanR = isLargePark
    ? clamp((site.radiusM || 260) + 180, 260, 520)
    : clamp((site.radiusM || 150) + 180, 240, 380);
  const bbox = makeBboxStr(cLat, cLng, scanR);
  const q = isLargePark
    ? `[out:json][timeout:9][bbox:${bbox}];(way["leisure"~"^(park|nature_reserve)$"];relation["leisure"~"^(park|nature_reserve)$"];way["landuse"~"^(recreation_ground|forest|meadow)$"];relation["landuse"~"^(recreation_ground|forest)$"];);out geom 25;`
    : `[out:json][timeout:9][bbox:${bbox}];(way["leisure"~"^(park|stadium|pitch|sports_centre|track)$"];relation["leisure"~"^(park|stadium|sports_centre)$"];way["amenity"~"^(arts_centre|community_centre|marketplace|theatre|cultural_centre)$"];relation["amenity"~"^(arts_centre|cultural_centre)$"];way["landuse"~"^(recreation_ground|plaza)$"];relation["landuse"="recreation_ground"];way["place"="square"];way["tourism"~"^(attraction|theme_park)$"];relation["tourism"~"^(attraction|theme_park)$"];);out geom 40;`;

  const data = await fetchOverpassJson(q, 9500);
  if (!data?.elements?.length) return false;

  const minArea = isLargePark ? 70000 : 3500;
  const maxArea = isLargePark ? 18000000 : 650000;
  const maxDrift = isLargePark ? 420 : 340;

  const candidates = [];
  for (const el of data.elements) {
    const poly = extractElementPolygon(el);
    if (poly.length < 3) continue;
    const areaM2 = calcPolygonAreaM2(poly);
    if (areaM2 < minArea || areaM2 > maxArea) continue;
    const rc = calcRingCenter(poly);
    if (!rc) continue;
    const d = distMeters(cLat, cLng, rc.lat, rc.lng);
    const containsPoint = isPointInPolygon(cLat, cLng, poly);
    if (!containsPoint && d > maxDrift) continue;

    const tags = el.tags || {};
    const elName = String(tags.name || tags["name:zh"] || "").trim();
    candidates.push({
      poly,
      rc,
      areaM2,
      d,
      containsPoint,
      isOuter: isOuterParkOrComplex(tags),
      nameMatch: hasNameOverlap(site.name, elName),
    });
  }

  if (candidates.length === 0) return false;

  let pool = candidates;
  if (!isLargePark) {
    const enclosingOuterParks = candidates.filter((c) => c.containsPoint && c.isOuter && c.areaM2 >= 15000);
    if (enclosingOuterParks.length > 0) {
      pool = enclosingOuterParks;
    } else {
      const nearbyOuterParks = candidates.filter((c) => c.isOuter && c.areaM2 >= 25000 && c.d <= 220);
      if (nearbyOuterParks.length > 0) {
        pool = nearbyOuterParks;
      }
    }
  }

  let best = null;
  let bestScore = Infinity;
  for (const c of pool) {
    const insideBonus = c.containsPoint ? 0.45 : 1.0;
    const nameBonus = c.nameMatch ? 0.50 : 1.0;
    const outerBonus = (!isLargePark && c.isOuter) ? 0.60 : 1.0;
    const areaFactor = isLargePark
      ? (1 / Math.pow(Math.max(c.areaM2, 30000) / 100000, 0.35))
      : (c.areaM2 < 7500 ? 2.8 : (1 / Math.pow(Math.max(c.areaM2, 7500) / 25000, 0.52)));

    const score = (c.d + 20) * insideBonus * nameBonus * outerBonus * areaFactor;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }

  if (!best) return false;

  const bestAreaHa = Number((best.areaM2 / 10000).toFixed(1));
  if (isLargePark) {
    const entry = {
      polygon: best.poly,
      lat: best.rc.lat,
      lng: best.rc.lng,
      areaHa: Math.max(site.areaHa || 15, bestAreaHa || 15),
      ts: Date.now(),
    };
    largeParkPolyMap.set(site.id, entry);
    applyLargeParkPolygons([site]);
    savePolyMapCache(LARGE_POLY_CACHE_KEY, largeParkPolyMap);
  } else {
    const entry = {
      polygon: best.poly,
      lat: best.rc.lat,
      lng: best.rc.lng,
      ts: Date.now(),
    };
    fixedZombiePolyMap.set(site.id, entry);
    applyFixedZombiePolygons([site]);
    savePolyMapCache(ZOMBIE_POLY_CACHE_KEY, fixedZombiePolyMap);
  }
  return true;
}

export async function refreshFixedZombiePolygons(sites, lat, lng, onUpdated = null) {
  if (!Array.isArray(sites) || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  applyFixedZombiePolygons(sites);
  if (fixedZombiePolyFetching || viewportPolyFetching) return;
  if (Date.now() - lastFailMs < FAIL_COOLDOWN_MS) return;

  const targets = sites
    .filter((s) => s && s.isZombieClearSite && !fixedZombiePolyMap.has(s.id) && distMeters(lat, lng, s.lat, s.lng) <= 15000)
    .sort((a, b) => distMeters(lat, lng, a.lat, a.lng) - distMeters(lat, lng, b.lat, b.lng))
    .slice(0, 4);
  if (targets.length === 0) return;

  fixedZombiePolyFetching = true;
  let updated = false;
  try {
    for (const site of targets) {
      const ok = await fetchOneSiteExactPolygon(site, false);
      if (ok) updated = true;
      await sleep(850);
    }
    if (updated) onUpdated?.();
  } finally {
    fixedZombiePolyFetching = false;
  }
}

export async function refreshPolygonsForViewport(centerLat, centerLng, fixedZombieSites = [], onUpdated = null) {
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return false;
  applyFixedZombiePolygons(fixedZombieSites);
  applyLargeParkPolygons(osmSites);
  if (viewportPolyFetching || fixedZombiePolyFetching) return false;
  if (Date.now() - lastFailMs < FAIL_COOLDOWN_MS) return false;

  const now = Date.now();
  const largePool = (osmSites.length ? osmSites : FALLBACK_PARKS)
    .filter((s) => s && s.isLargePark && !s.hasExactPoly && !largeParkPolyMap.has(s.id)
      && (now - (attemptedPolyAt.get(s.id) || 0)) >= POLY_RETRY_COOLDOWN_MS
      && distMeters(centerLat, centerLng, s.centerLat ?? s.lat, s.centerLng ?? s.lng) <= 5000)
    .sort((a, b) => distMeters(centerLat, centerLng, a.centerLat ?? a.lat, a.centerLng ?? a.lng)
      - distMeters(centerLat, centerLng, b.centerLat ?? b.lat, b.centerLng ?? b.lng))
    .slice(0, 2);

  const zombiePool = (Array.isArray(fixedZombieSites) ? fixedZombieSites : [])
    .filter((s) => s && s.isZombieClearSite && !s.hasExactPoly && !fixedZombiePolyMap.has(s.id)
      && (now - (attemptedPolyAt.get(s.id) || 0)) >= POLY_RETRY_COOLDOWN_MS
      && distMeters(centerLat, centerLng, s.lat, s.lng) <= 5000)
    .sort((a, b) => distMeters(centerLat, centerLng, a.lat, a.lng) - distMeters(centerLat, centerLng, b.lat, b.lng))
    .slice(0, 3);

  if (largePool.length === 0 && zombiePool.length === 0) return false;

  viewportPolyFetching = true;
  let updated = false;
  try {
    for (const lg of largePool) {
      const ok = await fetchOneSiteExactPolygon(lg, true);
      if (ok) updated = true;
      await sleep(800);
    }
    for (const zb of zombiePool) {
      const ok = await fetchOneSiteExactPolygon(zb, false);
      if (ok) updated = true;
      await sleep(800);
    }
    if (updated) {
      applyLargeParkPolygons(osmSites);
      onUpdated?.();
    }
    return updated;
  } finally {
    viewportPolyFetching = false;
  }
}

export function loadOsmCache() {
  loadPolyMapCache(ZOMBIE_POLY_CACHE_KEY, fixedZombiePolyMap);
  loadPolyMapCache(LARGE_POLY_CACHE_KEY, largeParkPolyMap);
  try {
    const raw = localStorage.getItem(OSM_CACHE_KEY);
    if (!raw) {
      osmSites = mergeLargeWithFallbacks([]);
      return;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > OSM_CACHE_TTL_MS || !Array.isArray(parsed.sites)) {
      osmSites = mergeLargeWithFallbacks([]);
      return;
    }
    const cachedSmalls = parsed.sites.filter((s) => s && !s.isLargePark && !isFixedZombieExclusion(s.lat, s.lng, s.name));
    const cachedLarges = parsed.sites.filter((s) => s && s.isLargePark && !isFixedZombieExclusion(s.centerLat ?? s.lat, s.centerLng ?? s.lng, s.name));
    const mergedLarges = mergeLargeWithFallbacks(cachedLarges);
    osmSites = [...mergedLarges, ...cachedSmalls];
    militaryZones = Array.isArray(parsed.militaryZones) ? parsed.militaryZones : [];
    terrainHazards = Array.isArray(parsed.terrainHazards) ? parsed.terrainHazards : [];
    lastOsmFetchMs = parsed.ts;
    lastOsmLat = parsed.lat;
    lastOsmLng = parsed.lng;
    osmStatus = `已快取 ${mergedLarges.length} 大型突圍 / ${cachedSmalls.length} 中小型據點`;
  } catch (_) {}
}

function saveOsmCache(lat, lng, sites, milZones) {
  try {
    const compactHazards = terrainHazards.slice(0, 60);
    localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({
      ts: Date.now(),
      lat,
      lng,
      sites,
      militaryZones: milZones,
      terrainHazards: compactHazards,
    }));
  } catch (_) {}
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { method: "GET", signal: ctrl.signal });
    if (!resp.ok) return { ok: false, status: resp.status, data: null };
    const data = await resp.json();
    return { ok: true, status: resp.status, data };
  } catch (e) {
    return { ok: false, status: 0, err: e?.name === "AbortError" ? "逾時" : "限流/斷線", data: null };
  } finally {
    clearTimeout(tid);
  }
}

async function fetchOverpassJson(query, timeoutMs = 10000) {
  lastHttpErr = "";
  const encoded = encodeURIComponent(query);
  for (const url of OVERPASS_ENDPOINTS) {
    const res = await fetchJsonWithTimeout(`${url}?data=${encoded}`, timeoutMs);
    if (!res.ok) {
      lastHttpErr = res.status ? `HTTP ${res.status}` : (res.err || "限流/斷線");
      continue;
    }
    if (res.data && Array.isArray(res.data.elements)) return res.data;
  }
  return null;
}

async function fetchPhotonUrl(url) {
  const res = await fetchJsonWithTimeout(url, 7500);
  return res.ok && Array.isArray(res.data?.features) ? res.data.features : [];
}

async function fetchPhotonFallbackSites(lat, lng, initialLarge) {
  const latStr = lat.toFixed(5);
  const lngStr = lng.toFixed(5);
  const radiusKm = (SMALL_PARK_SCAN_M / 1000).toFixed(1);
  const bboxStr = makePhotonBboxStr(lat, lng, SMALL_PARK_SCAN_M);

  const [revParks, revGardens, revHalls, kwParks, kwHalls] = await Promise.all([
    fetchPhotonUrl(`${PHOTON_REVERSE_ENDPOINT}?lat=${latStr}&lon=${lngStr}&radius=${radiusKm}&limit=50&osm_tag=leisure:park`),
    fetchPhotonUrl(`${PHOTON_REVERSE_ENDPOINT}?lat=${latStr}&lon=${lngStr}&radius=${radiusKm}&limit=30&osm_tag=leisure:garden`),
    fetchPhotonUrl(`${PHOTON_REVERSE_ENDPOINT}?lat=${latStr}&lon=${lngStr}&radius=${radiusKm}&limit=30&osm_tag=amenity:community_centre`),
    fetchPhotonUrl(`${PHOTON_SEARCH_ENDPOINT}?q=${encodeURIComponent("公園")}&lat=${latStr}&lon=${lngStr}&bbox=${bboxStr}&limit=30`),
    fetchPhotonUrl(`${PHOTON_SEARCH_ENDPOINT}?q=${encodeURIComponent("活動中心")}&lat=${latStr}&lon=${lngStr}&bbox=${bboxStr}&limit=20`),
  ]);

  const rawSmall = [];
  const seen = new Set();

  const processFeat = (feat, expectHall, fromTagReverse) => {
    const coords = feat?.geometry?.coordinates;
    const props = feat?.properties || {};
    if (!Array.isArray(coords) || coords.length < 2) return;
    const cLng = Number(coords[0]), cLat = Number(coords[1]);
    if (!Number.isFinite(cLat) || !Number.isFinite(cLng)) return;
    if (distMeters(lat, lng, cLat, cLng) > SMALL_PARK_SCAN_M) return;

    const rawName = String(props.name || "").trim();
    if (rawName && (MOUNTAIN_PARK_RE.test(rawName) || MILITARY_RE.test(rawName))) return;
    if (isFixedZombieExclusion(cLat, cLng, rawName)) return;
    if (!fromTagReverse && (!rawName || PHOTON_NOISE_RE.test(rawName))) return;
    if (fromTagReverse && rawName && PHOTON_NOISE_RE.test(rawName)) return;

    const normType = normalizePhotonOsmType(props.osm_type);
    const hasOsm = Boolean(normType && props.osm_id != null && String(props.osm_id).trim() !== "");
    const dedupKey = hasOsm ? `${normType}_${props.osm_id}` : `${cLat.toFixed(4)}_${cLng.toFixed(4)}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    const val = String(props.osm_value || "").toLowerCase();
    const isHall = expectHall || val === "community_centre" || val === "townhall" || COMMUNITY_HALL_RE.test(rawName);
    const isPark = !isHall && (fromTagReverse || val === "park" || val === "garden" || val === "recreation_ground" || /公園|綠地|廣場/i.test(rawName));
    if (!isHall && !isPark) return;

    const insideLarge = initialLarge.some((lg) => getDistanceToLargeParkBoundary(cLat, cLng, lg) <= 30);
    if (insideLarge) return;
    if (rawSmall.some((fs) => distMeters(cLat, cLng, fs.lat, fs.lng) < SMALL_DEDUP_M)) return;

    const finalName = rawName || (isHall ? "社區活動中心" : "鄰里公園");
    const siteId = hasOsm ? `osm_${normType}_${props.osm_id}` : `ph_${cLat.toFixed(4)}_${cLng.toFixed(4)}`;
    rawSmall.push({
      id: siteId,
      name: finalName,
      category: isHall ? "活動中心/聚會所" : "鄰里公園 (Photon)",
      lat: cLat,
      lng: cLng,
      areaHa: isHall ? 0.3 : 0.9,
      isLargePark: false,
      isSmall: true,
      radiusM: isHall ? 55 : 68,
    });
  };

  revParks.forEach((f) => processFeat(f, false, true));
  revGardens.forEach((f) => processFeat(f, false, true));
  revHalls.forEach((f) => processFeat(f, true, true));
  kwParks.forEach((f) => processFeat(f, false, false));
  kwHalls.forEach((f) => processFeat(f, true, false));

  rawSmall.sort((a, b) => distMeters(lat, lng, a.lat, a.lng) - distMeters(lat, lng, b.lat, b.lng));
  return rawSmall.slice(0, 28);
}

// ── V11.5 OSRM 備援改用 driving 路徑並嚴控吸附距離，防止吸往登山步道／河岸／海面 ──
async function fetchOsrmRoadSamples(lat, lng) {
  const dirs = [0, 45, 90, 135, 180, 225, 270, 315];
  const jobs = dirs.map(async (deg) => {
    const sampleDist = 34 + (deg % 90 === 0 ? 24 : 52);
    const pt = offsetLatLng(lat, lng, sampleDist, deg);
    const res = await fetchJsonWithTimeout(
      `${OSRM_DRIVING_NEAREST_ENDPOINT}${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}?number=1`,
      4200
    );
    if (!res.ok) return null;
    const wp = res.data?.waypoints?.[0];
    const loc = wp?.location;
    if (!Array.isArray(loc) || loc.length < 2) return null;
    if (Number.isFinite(wp.distance) && wp.distance > OSRM_MAX_SNAP_DIST_M) return null;
    const rLng = Number(loc[0]);
    const rLat = Number(loc[1]);
    if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) return null;
    if (distMeters(lat, lng, rLat, rLng) > ROAD_SCAN_M) return null;
    if (isUnsafeTerrain(rLat, rLng)) return null;

    const pt2 = offsetLatLng(rLat, rLng, 14, normDeg(deg + 90));
    let roadBear = normDeg(deg + 90);
    const res2 = await fetchJsonWithTimeout(
      `${OSRM_DRIVING_NEAREST_ENDPOINT}${pt2.lng.toFixed(6)},${pt2.lat.toFixed(6)}?number=1`,
      3200
    );
    const loc2 = res2.ok ? res2.data?.waypoints?.[0]?.location : null;
    if (Array.isArray(loc2) && distMeters(rLat, rLng, loc2[1], loc2[0]) >= 3) {
      roadBear = bearingDeg(rLat, rLng, loc2[1], loc2[0]);
    }
    return { lat: rLat, lng: rLng, bearing: roadBear, source: "osrm" };
  });

  const settled = await Promise.all(jobs);
  const out = [];
  for (const item of settled) {
    if (!item) continue;
    if (out.some((p) => distMeters(p.lat, p.lng, item.lat, item.lng) < 12)) continue;
    out.push(item);
  }
  return out;
}

function registerTerrainHazardFromElement(el, nextHazards, nextMilZones) {
  const tags = el.tags || {};
  const rawName = String(tags.name || tags["name:zh"] || "").trim();
  const nat = String(tags.natural || "");
  const ww = String(tags.waterway || "");
  const lu = String(tags.landuse || "");

  // 軍事區同步併入 militaryZones
  if (lu === "military" || tags.military || MILITARY_RE.test(rawName)) {
    const c = getElementCenter(el);
    if (c && !nextMilZones.some((m) => distMeters(m.lat, m.lng, c.lat, c.lng) < 80)) {
      nextMilZones.push({ lat: c.lat, lng: c.lng, name: rawName || "軍事管制區" });
    }
    return;
  }

  // 山峰／鞍部／火山等點狀地貌
  if (el.type === "node" && /^(peak|saddle|cliff|volcano)$/.test(nat)) {
    if (Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
      nextHazards.push({ type: "point", lat: el.lat, lng: el.lon, radiusM: nat === "cliff" ? 50 : 120 });
    }
    return;
  }

  // 水域／濕地／森林／採石場多邊形與海岸線／河川／懸崖線段
  const isWater = /^(water|bay|wetland|mud|beach|sand)$/.test(nat) || lu === "reservoir" || lu === "basin";
  const isCoastOrCliff = nat === "coastline" || nat === "cliff" || nat === "ridge" || nat === "scree";
  const isWaterway = /^(river|canal|stream|dock|dam)$/.test(ww);
  const isMountainLanduse = lu === "forest" || lu === "quarry";

  if (!isWater && !isCoastOrCliff && !isWaterway && !isMountainLanduse) return;

  if (el.type === "relation" || (Array.isArray(el.geometry) && isClosedGeometry(el.geometry) && !isWaterway && !isCoastOrCliff)) {
    const poly = extractElementPolygon(el);
    if (poly.length >= 3) {
      nextHazards.push({
        type: "poly",
        ring: simplifyRing(poly, 32),
        bufferM: isWater ? 14 : 10,
      });
    }
    return;
  }

  if (Array.isArray(el.geometry) && el.geometry.length >= 2) {
    const pts = simplifyRing(
      el.geometry.map((g) => [Number(g.lat.toFixed(6)), Number(g.lon.toFixed(6))]),
      32
    );
    if (pts.length >= 2) {
      nextHazards.push({
        type: "line",
        pts,
        bufferM: isCoastOrCliff ? 36 : (ww === "river" || ww === "canal" ? 24 : 16),
      });
    }
  }
}

function isUrbanPavedRoadElement(el) {
  if (!el || el.type !== "way" || !Array.isArray(el.geometry) || el.geometry.length < 2) return false;
  const tags = el.tags || {};
  const hw = String(tags.highway || "");
  if (!URBAN_PAVED_HIGHWAYS.has(hw)) return false;
  if (tags.access && RESTRICTED_ACCESS_RE.test(String(tags.access))) return false;
  if (tags.surface && UNPAVED_SURFACE_RE.test(String(tags.surface))) return false;
  if (tags.tunnel === "yes" || tags.bridge === "yes" || tags.indoor === "yes") return false;
  if (tags.service === "parking_aisle" || tags.service === "driveway") return false;
  const name = String(tags.name || "");
  if (name && (MILITARY_RE.test(name) || MOUNTAIN_PARK_RE.test(name))) return false;
  return true;
}

export function refreshNearbyRoads(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve(roadPoints);
  if (roadFetchPromise) return roadFetchPromise;
  const now = Date.now();
  if (!force && lastRoadLat != null && lastRoadLng != null && roadPoints.length >= 6) {
    if (distMeters(lastRoadLat, lastRoadLng, lat, lng) < ROAD_RESCAN_MOVE_M && now - lastRoadFetchMs < ROAD_CACHE_TTL_MS) {
      return Promise.resolve(roadPoints);
    }
  }

  roadFetchPromise = (async () => {
    try {
      let overpassPts = [];

      if (force || Date.now() - lastRoadFailMs > ROAD_FAIL_COOLDOWN_MS) {
        const roadBbox = makeBboxStr(lat, lng, ROAD_SCAN_M);
        const q = `[out:json][timeout:8][bbox:${roadBbox}];(`
          + `way["highway"~"^(residential|tertiary|secondary|primary|unclassified|living_street|pedestrian|service)$"]["access"!~"^(private|no|military)$"]["surface"!~"^(unpaved|dirt|gravel|grass|mud|sand|ground|earth|woodchips)$"]["tunnel"!="yes"]["bridge"!="yes"];`
          + `way["natural"~"^(water|coastline|bay|wetland|cliff|ridge|scree)$"];`
          + `relation["natural"~"^(water|bay|wetland)$"];`
          + `way["waterway"~"^(river|canal|stream|dock|dam)$"];`
          + `node["natural"~"^(peak|saddle|cliff|volcano)$"];`
          + `way["landuse"~"^(forest|quarry|military)$"];`
          + `nwr["military"];`
          + `);out geom 110;`;
        const data = await fetchOverpassJson(q, 7500);
        if (data?.elements?.length) {
          lastRoadFailMs = 0;
          const nextHazards = [];
          const nextMil = militaryZones.slice();
          const roadWays = [];

          for (const el of data.elements) {
            if (isUrbanPavedRoadElement(el)) {
              roadWays.push(el);
            } else {
              registerTerrainHazardFromElement(el, nextHazards, nextMil);
            }
          }

          if (nextHazards.length > 0 || roadWays.length > 0) {
            terrainHazards = nextHazards.slice(0, 80);
            militaryZones = nextMil;
          }

          const segPts = [];
          for (const el of roadWays) {
            const geom = el.geometry;
            for (let i = 0; i < geom.length - 1; i++) {
              const a = geom[i];
              const b = geom[i + 1];
              const segLen = distMeters(a.lat, a.lon, b.lat, b.lon);
              if (segLen < 6) continue;
              const mLat = (a.lat + b.lat) / 2;
              const mLng = (a.lon + b.lon) / 2;
              if (isUnsafeTerrain(mLat, mLng)) continue;
              const bear = bearingDeg(a.lat, a.lon, b.lat, b.lon);
              segPts.push({ lat: mLat, lng: mLng, bearing: bear, source: "overpass" });
              if (segPts.length >= 100) break;
            }
            if (segPts.length >= 100) break;
          }
          overpassPts = segPts;
        } else {
          lastRoadFailMs = Date.now();
        }
      }

      let collected = overpassPts;
      if (collected.length < 4) {
        const osrmPts = await fetchOsrmRoadSamples(lat, lng);
        if (osrmPts.length > 0) {
          collected = collected.length > 0 ? [...collected, ...osrmPts] : osrmPts;
        }
      }

      if (collected.length > 0) {
        roadPoints = collected;
        lastRoadFetchMs = Date.now();
        lastRoadLat = lat;
        lastRoadLng = lng;
      } else if (lastRoadLat != null && distMeters(lastRoadLat, lastRoadLng, lat, lng) > ROAD_SCAN_M * 1.5) {
        // 玩家已遠離舊道路快取且新位置無任何合法都市鋪裝道路（如深山／海上／軍區），清空舊點避免誤用
        roadPoints = [];
        lastRoadFetchMs = Date.now();
        lastRoadLat = lat;
        lastRoadLng = lng;
      }
      return roadPoints;
    } finally {
      roadFetchPromise = null;
    }
  })();

  return roadFetchPromise;
}

export function pickRoadsidePoint(lat, lng, minM = 20, maxM = 65, preferredHeading = null, opts = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const requireRoad = Boolean(opts && opts.requireRoad);

  if (roadPoints.length < 4 || (lastRoadLat != null && distMeters(lat, lng, lastRoadLat, lastRoadLng) > ROAD_RESCAN_MOVE_M)) {
    refreshNearbyRoads(lat, lng, false);
  }

  const filterSafe = (lo, hi) => roadPoints.filter((rp) => {
    const d = distMeters(lat, lng, rp.lat, rp.lng);
    return d >= lo && d <= hi && !isUnsafeTerrain(rp.lat, rp.lng);
  });

  let candidates = filterSafe(minM, maxM);
  if (candidates.length === 0) {
    candidates = filterSafe(Math.max(10, minM * 0.5), maxM + 40);
  }

  if (candidates.length > 0) {
    let picked = null;
    if (typeof preferredHeading === "number" && !Number.isNaN(preferredHeading) && Math.random() < 0.72) {
      candidates.sort((a, b) => {
        const da = Math.abs(((bearingDeg(lat, lng, a.lat, a.lng) - preferredHeading + 540) % 360) - 180);
        const db = Math.abs(((bearingDeg(lat, lng, b.lat, b.lng) - preferredHeading + 540) % 360) - 180);
        return da - db;
      });
      const pool = candidates.slice(0, Math.min(4, candidates.length));
      picked = pool[Math.floor(Math.random() * pool.length)];
    } else {
      picked = candidates[Math.floor(Math.random() * candidates.length)];
    }

    const side = Math.random() < 0.5 ? "right" : "left";
    const curbBear = normDeg((picked.bearing || 0) + (side === "right" ? 90 : -90));
    const curbPos = offsetLatLng(picked.lat, picked.lng, 2.2, curbBear);
    const finalPos = isUnsafeTerrain(curbPos.lat, curbPos.lng) ? { lat: picked.lat, lng: picked.lng } : curbPos;
    return {
      lat: finalPos.lat,
      lng: finalPos.lng,
      roadBearing: picked.bearing || 0,
      side,
      onRoad: true,
      roadVerified: true,
    };
  }

  // V11.5：要求都市鋪裝道路時（醫療包／隨機 NPC／野外寶箱／空投），無合法道路點一律回傳 null，絕不盲刷
  if (requireRoad) return null;

  const fallbackDist = clamp(minM + Math.random() * Math.max(8, (maxM - minM) * 0.6), 12, maxM);
  const baseBear = typeof preferredHeading === "number" && !Number.isNaN(preferredHeading)
    ? preferredHeading
    : Math.random() * 360;
  for (let i = 0; i < 6; i++) {
    const bear = normDeg(baseBear + i * 60);
    const pos = offsetLatLng(lat, lng, fallbackDist, bear);
    if (!isUnsafeTerrain(pos.lat, pos.lng)) {
      return { lat: pos.lat, lng: pos.lng, roadBearing: bear, side: "right", onRoad: false, roadVerified: false };
    }
  }
  const pos = offsetLatLng(lat, lng, fallbackDist, baseBear);
  return { lat: pos.lat, lng: pos.lng, roadBearing: baseBear, side: "right", onRoad: false, roadVerified: false };
}

function getElementCenter(el) {
  if (typeof el.lat === "number" && typeof el.lon === "number") return { lat: el.lat, lng: el.lon };
  if (el.center && typeof el.center.lat === "number" && typeof el.center.lon === "number") return { lat: el.center.lat, lng: el.center.lon };
  if (el.bounds) return { lat: (el.bounds.minlat + el.bounds.maxlat) / 2, lng: (el.bounds.minlon + el.bounds.maxlon) / 2 };
  if (Array.isArray(el.geometry) && el.geometry.length > 0) {
    let sLat = 0, sLng = 0;
    for (const g of el.geometry) { sLat += g.lat; sLng += g.lon; }
    return { lat: sLat / el.geometry.length, lng: sLng / el.geometry.length };
  }
  return null;
}

function calcRingCenter(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sLat = 0, sLng = 0;
  for (const p of ring) { sLat += p[0]; sLng += p[1]; }
  return { lat: Number((sLat / ring.length).toFixed(6)), lng: Number((sLng / ring.length).toFixed(6)) };
}

async function hydrateLargeParkPolygons(largeSites) {
  const targets = (largeSites || []).filter((s) => s.osmType && s.osmId && !s.hasExactPoly).slice(0, 8);
  if (targets.length === 0) return;
  const wayIds = targets.filter((s) => s.osmType === "way").map((s) => s.osmId);
  const relIds = targets.filter((s) => s.osmType === "relation").map((s) => s.osmId);
  const clauses = [];
  if (wayIds.length) clauses.push(`way(id:${wayIds.join(",")});`);
  if (relIds.length) clauses.push(`relation(id:${relIds.join(",")});`);
  if (!clauses.length) return;

  const q = `[out:json][timeout:10];(${clauses.join("")});out geom;`;
  const data = await fetchOverpassJson(q, 10500);
  if (!data?.elements?.length) return;

  const byKey = new Map();
  data.elements.forEach((el) => byKey.set(`${el.type}_${el.id}`, el));

  for (const site of targets) {
    const el = byKey.get(`${site.osmType}_${site.osmId}`);
    if (!el) continue;
    const poly = extractElementPolygon(el);
    if (poly.length >= 3) {
      const exactM2 = calcPolygonAreaM2(poly);
      const exactHa = exactM2 > 0 ? Number((exactM2 / 10000).toFixed(1)) : 0;
      const rc = calcRingCenter(poly);
      if (exactHa < 10) {
        site._invalidLarge = true;
        continue;
      }
      if (rc && distMeters(site.centerLat ?? site.lat, site.centerLng ?? site.lng, rc.lat, rc.lng) > 450) {
        site._invalidLarge = true;
        continue;
      }
      site.polygon = poly;
      site.hasExactPoly = true;
      site.areaHa = exactHa;
      site.category = `大型公園 (${exactHa}公頃·突圍)`;
      if (exactHa < 15) site._invalidLarge = true;
      if (rc) {
        site.lat = rc.lat;
        site.lng = rc.lng;
        site.centerLat = rc.lat;
        site.centerLng = rc.lng;
      }
    }
  }
}

function mergeLargeWithFallbacks(osmLargeList) {
  const out = FALLBACK_PARKS.map((p) => ({ ...p, polygon: p.polygon.slice() }));
  applyLargeParkPolygons(out);

  for (const lg of (osmLargeList || [])) {
    if (!lg) continue;
    const cLat = lg.centerLat ?? lg.lat;
    const cLng = lg.centerLng ?? lg.lng;
    if (isFixedZombieExclusion(cLat, cLng, lg.name)) continue;

    const matchIdx = out.findIndex((base) =>
      distMeters(base.centerLat ?? base.lat, base.centerLng ?? base.lng, cLat, cLng) < 450
    );
    if (matchIdx >= 0) {
      const base = out[matchIdx];
      const driftM = distMeters(base.centerLat ?? base.lat, base.centerLng ?? base.lng, cLat, cLng);
      if (lg.hasExactPoly && Array.isArray(lg.polygon) && lg.polygon.length >= 3 && driftM <= 350 && (lg.areaHa || 0) >= 10) {
        const finalArea = Math.max(base.areaHa || 15, lg.areaHa || 15);
        out[matchIdx] = {
          ...base,
          lat: cLat, lng: cLng, centerLat: cLat, centerLng: cLng,
          osmType: lg.osmType, osmId: lg.osmId,
          polygon: lg.polygon, hasExactPoly: true,
          areaHa: finalArea,
          radiusM: lg.radiusM || base.radiusM,
          category: `大型公園 (${finalArea}公頃·突圍)`,
        };
        largeParkPolyMap.set(base.id, { polygon: lg.polygon, lat: cLat, lng: cLng, areaHa: finalArea, ts: Date.now() });
      }
    } else {
      if (lg._invalidLarge || !lg.hasExactPoly || (lg.areaHa || 0) < 15) continue;
      out.push({ ...lg });
    }
  }
  savePolyMapCache(LARGE_POLY_CACHE_KEY, largeParkPolyMap);
  return out;
}

export async function refreshNearbyParkSites(lat, lng, force = false, onUpdated = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return osmSites;
  if (osmFetching) return osmSites;

  refreshNearbyRoads(lat, lng, force);

  const now = Date.now();
  if (!force && lastFailMs > 0 && now - lastFailMs < FAIL_COOLDOWN_MS) {
    return osmSites;
  }
  if (!force && lastOsmLat != null && lastOsmLng != null) {
    if (distMeters(lastOsmLat, lastOsmLng, lat, lng) < OSM_RESCAN_MOVE_M && now - lastOsmFetchMs < OSM_CACHE_TTL_MS) {
      return osmSites;
    }
  }

  osmFetching = true;
  osmStatus = "第 1 段：掃描 2km 中小型公園與活動中心…";

  try {
    const smallBbox = makeBboxStr(lat, lng, SMALL_PARK_SCAN_M);
    const smallQuery = `[out:json][timeout:10][bbox:${smallBbox}];(nwr["leisure"="park"];nwr["leisure"="garden"];nwr["landuse"="recreation_ground"];nwr["amenity"="community_centre"];nwr["amenity"="townhall"];nwr["landuse"="military"];nwr["military"];);out tags bb 160;`;
    const smallData = await fetchOverpassJson(smallQuery, 10500);

    if (!smallData) {
      lastFailMs = Date.now();
      osmStatus = "Overpass 限流，切換 Photon 2km 範圍反查…";
      const baseLarge = mergeLargeWithFallbacks([]);
      const photonSmalls = await fetchPhotonFallbackSites(lat, lng, baseLarge);

      if (photonSmalls.length > 0) {
        osmSites = [...baseLarge, ...photonSmalls];
        lastOsmFetchMs = Date.now();
        lastOsmLat = lat;
        lastOsmLng = lng;
        osmStatus = `已載入 ${baseLarge.length} 大型突圍 / ${photonSmalls.length} 中小型據點 (Photon 2km)`;
        saveOsmCache(lat, lng, osmSites, militaryZones);
      } else {
        const prevSmallCnt = osmSites.filter((s) => !s.isLargePark).length;
        const prevLargeCnt = osmSites.filter((s) => s.isLargePark).length;
        if (prevSmallCnt > 0) {
          osmStatus = `重掃限流(${lastHttpErr || "逾時"})·沿用 ${prevLargeCnt} 大型 / ${prevSmallCnt} 中小型`;
        } else {
          if (osmSites.length === 0) osmSites = baseLarge;
          osmStatus = `掃描失敗(${lastHttpErr || "逾時"})·保留 ${baseLarge.length} 大型突圍`;
        }
      }
      onUpdated?.();
      return osmSites;
    }

    lastFailMs = 0;
    const rawSmallParks = [];
    const rawHalls = [];
    const milList = [];
    const foundLargeFromSmall = [];
    const rawCount = smallData.elements.length;

    const seen = new Set();
    for (const el of smallData.elements) {
      const ek = `${el.type}_${el.id}`;
      if (seen.has(ek)) continue;
      seen.add(ek);
      const tags = el.tags || {};
      const center = getElementCenter(el);
      if (!center) continue;
      const cLat = center.lat, cLng = center.lng;
      if (distMeters(lat, lng, cLat, cLng) > SMALL_PARK_SCAN_M + 200) continue;
      const rawName = (tags.name || tags["name:zh"] || "").trim();

      if (tags.landuse === "military" || tags.military || MILITARY_RE.test(rawName)) {
        milList.push({ lat: cLat, lng: cLng, name: rawName || "軍事管制區" });
        continue;
      }
      if (tags.boundary === "national_park" || tags.protect_class === "2" || MOUNTAIN_PARK_RE.test(rawName)) {
        continue;
      }
      if (isFixedZombieExclusion(cLat, cLng, rawName)) {
        continue;
      }

      let areaM2 = 0;
      if (el.bounds) {
        const hM = distMeters(el.bounds.minlat, cLng, el.bounds.maxlat, cLng);
        const wM = distMeters(cLat, el.bounds.minlon, cLat, el.bounds.maxlon);
        areaM2 = Math.max(0, hM * wM * 0.72);
      }
      const areaHa = Number((areaM2 / 10000).toFixed(2));
      const amenity = tags.amenity || "";
      const isHall = ["community_centre", "townhall"].includes(amenity) || COMMUNITY_HALL_RE.test(rawName);

      if (isHall) {
        rawHalls.push({ id: `osm_${ek}`, name: rawName || "社區活動中心", lat: cLat, lng: cLng, areaHa: Math.max(areaHa, 0.25) });
        continue;
      }

      const isParkTag = tags.leisure === "park" || tags.leisure === "garden" || tags.landuse === "recreation_ground";
      if (!isParkTag) continue;
      if (!rawName && areaM2 < 600) continue;

      if (areaHa >= 15) {
        const approxR = Math.round(Math.sqrt(areaM2 / Math.PI));
        foundLargeFromSmall.push({
          id: `osm_${ek}`, osmType: el.type, osmId: el.id, name: rawName || "大型公園",
          category: `大型公園 (${areaHa}公頃·突圍)`, lat: cLat, lng: cLng, centerLat: cLat, centerLng: cLng,
          polygon: makeApproxPolyFromBounds(cLat, cLng, el.bounds, approxR),
          hasExactPoly: false, areaHa, isLargePark: true, radiusM: clamp(approxR, 160, 450),
        });
      }
      rawSmallParks.push({
        id: `osm_${ek}`, name: rawName || "鄰里公園", lat: cLat, lng: cLng,
        areaM2: areaM2 > 0 ? areaM2 : 9000, areaHa: areaM2 > 0 ? areaHa : 0.9,
      });
    }

    const initialLarge = mergeLargeWithFallbacks([]);
    rawSmallParks.sort((a, b) => b.areaM2 - a.areaM2);
    const finalSmall = [];

    for (const pk of rawSmallParks) {
      const insideLarge = initialLarge.some((lg) => getDistanceToLargeParkBoundary(pk.lat, pk.lng, lg) <= 30);
      const dupSm = finalSmall.some((fs) => distMeters(pk.lat, pk.lng, fs.lat, fs.lng) < SMALL_DEDUP_M);
      if (insideLarge || dupSm) continue;

      if (pk.areaHa >= 7 && pk.areaHa < 15) {
        const subR = clamp(Math.round(Math.sqrt((pk.areaM2 * 0.42) / Math.PI)), 50, 120);
        const spanM = clamp(Math.round(Math.sqrt(pk.areaM2) * 0.28), 70, 135);
        const bearBase = hashStr(`${pk.id}_7`) % 180;
        const pA = offsetLatLng(pk.lat, pk.lng, spanM, bearBase);
        const pB = offsetLatLng(pk.lat, pk.lng, spanM, normDeg(bearBase + 180));
        finalSmall.push({ id: `${pk.id}_A`, name: `${pk.name}·北區`, category: `中型公園 (${pk.areaHa}公頃)`, lat: pA.lat, lng: pA.lng, areaHa: pk.areaHa, isLargePark: false, isSmall: true, radiusM: subR });
        finalSmall.push({ id: `${pk.id}_B`, name: `${pk.name}·南區`, category: `中型公園 (${pk.areaHa}公頃)`, lat: pB.lat, lng: pB.lng, areaHa: pk.areaHa, isLargePark: false, isSmall: true, radiusM: subR });
      } else {
        const parkR = clamp(Math.round(Math.sqrt(pk.areaM2 / Math.PI)), 40, 145);
        finalSmall.push({ id: pk.id, name: pk.name, category: `小型公園 (${pk.areaHa}公頃)`, lat: pk.lat, lng: pk.lng, areaHa: pk.areaHa, isLargePark: false, isSmall: true, radiusM: parkR });
      }
    }

    for (const h of rawHalls) {
      const nearLarge = initialLarge.some((lg) => getDistanceToLargeParkBoundary(h.lat, h.lng, lg) <= 30);
      const nearSmall = finalSmall.some((fs) => distMeters(h.lat, h.lng, fs.lat, fs.lng) < SMALL_DEDUP_M);
      if (nearLarge || nearSmall) continue;
      finalSmall.push({ id: h.id, name: h.name, category: "活動中心/聚會所", lat: h.lat, lng: h.lng, areaHa: h.areaHa, isLargePark: false, isSmall: true, radiusM: 55 });
    }

    finalSmall.sort((a, b) => distMeters(lat, lng, a.lat, a.lng) - distMeters(lat, lng, b.lat, b.lng));
    let keptSmall = finalSmall.slice(0, 28);
    let srcTag = `OSM ${rawCount}筆`;

    if (keptSmall.length === 0) {
      const ph = await fetchPhotonFallbackSites(lat, lng, initialLarge);
      if (ph.length > 0) {
        keptSmall = ph;
        srcTag = "Photon 2km";
      }
    }

    militaryZones = milList;
    osmSites = [...initialLarge, ...keptSmall];
    lastOsmFetchMs = Date.now();
    lastOsmLat = lat;
    lastOsmLng = lng;
    osmStatus = `已載入 ${initialLarge.length} 大型突圍 / ${keptSmall.length} 中小型據點 (${srcTag})`;
    saveOsmCache(lat, lng, osmSites, militaryZones);
    onUpdated?.();

    try {
      await sleep(1800);
      const largeBbox = makeBboxStr(lat, lng, LARGE_PARK_SCAN_M);
      const largeQuery = `[out:json][timeout:10][bbox:${largeBbox}];(way["leisure"="park"];relation["leisure"="park"];way["landuse"="recreation_ground"];);out tags bb 100;`;
      const largeData = await fetchOverpassJson(largeQuery, 11000);
      const extraLarge = foundLargeFromSmall.slice();

      if (largeData?.elements) {
        for (const el of largeData.elements) {
          const tags = el.tags || {};
          const center = getElementCenter(el);
          if (!center || !el.bounds) continue;
          const cLat = center.lat, cLng = center.lng;
          const rawName = (tags.name || tags["name:zh"] || "").trim();
          if (tags.boundary === "national_park" || MOUNTAIN_PARK_RE.test(rawName) || MILITARY_RE.test(rawName)) continue;
          if (isFixedZombieExclusion(cLat, cLng, rawName)) continue;

          const hM = distMeters(el.bounds.minlat, cLng, el.bounds.maxlat, cLng);
          const wM = distMeters(cLat, el.bounds.minlon, cLat, el.bounds.maxlon);
          const areaM2 = Math.max(0, hM * wM * 0.72);
          const areaHa = Number((areaM2 / 10000).toFixed(1));
          if (areaHa < 15) continue;

          const dup = extraLarge.some((lg) => distMeters(cLat, cLng, lg.centerLat ?? lg.lat, lg.centerLng ?? lg.lng) < 350);
          if (dup) continue;
          const approxR = Math.round(Math.sqrt(areaM2 / Math.PI));
          extraLarge.push({
            id: `osm_${el.type}_${el.id}`, osmType: el.type, osmId: el.id, name: rawName || "大型公園",
            category: `大型公園 (${areaHa}公頃·突圍)`, lat: cLat, lng: cLng, centerLat: cLat, centerLng: cLng,
            polygon: makeApproxPolyFromBounds(cLat, cLng, el.bounds, approxR),
            hasExactPoly: false, areaHa, isLargePark: true, radiusM: clamp(approxR, 160, 450),
          });
        }
      }

      if (extraLarge.length > 0) {
        await sleep(1800);
        await hydrateLargeParkPolygons(extraLarge);
        const mergedLarge = mergeLargeWithFallbacks(extraLarge);
        const filteredSmall = keptSmall.filter((sm) =>
          !mergedLarge.some((lg) => getDistanceToLargeParkBoundary(sm.lat, sm.lng, lg) <= 30)
        );
        osmSites = [...mergedLarge, ...filteredSmall];
        osmStatus = `已載入 ${mergedLarge.length} 大型突圍 / ${filteredSmall.length} 中小型據點 (${srcTag})`;
        saveOsmCache(lat, lng, osmSites, militaryZones);
        onUpdated?.();
      }
    } catch (_) {}

    return osmSites;
  } finally {
    osmFetching = false;
  }
}
