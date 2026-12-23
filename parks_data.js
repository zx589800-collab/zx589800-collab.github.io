// ==========================================================
// GLOBAL AR HUNT V11 - 全台 32 大公園座標校正、美崙山保底防漂移、排除固定喪屍據點與道路貼邊系統 (parks_data.js)
// 更新：
// 1. 排除德興運動場、文化局廣場、東大門夜市等固定喪屍據點，避免被 OSM 誤判成大型突圍公園
// 2. 收緊保底大型公園比對半徑（450m）與多邊形偏移檢核（<=350m），徹底修復美崙山生態公園偶發消失或飄移問題
// 3. 更新快取鍵（v11_parks_fixed3）立即清除舊快取，保留 2km 掃描、Photon 反查與 OSRM 道路貼邊
// ==========================================================
import { clamp, normDeg, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=9.0";

const OSM_CACHE_KEY = "ar_osm_parks_cache_v11_parks_fixed3";
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const FAIL_COOLDOWN_MS = 60 * 1000;
const SMALL_PARK_SCAN_M = 2000;
const LARGE_PARK_SCAN_M = 10000;
const SMALL_DEDUP_M = 140;
const MILITARY_EXCLUSION_M = 280;

const ROAD_SCAN_M = 220;
const ROAD_RESCAN_MOVE_M = 120;
const ROAD_CACHE_TTL_MS = 5 * 60 * 1000;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const PHOTON_SEARCH_ENDPOINT = "https://photon.komoot.io/api/";
const PHOTON_REVERSE_ENDPOINT = "https://photon.komoot.io/reverse";
const OSRM_NEAREST_ENDPOINT = "https://router.project-osrm.org/nearest/v1/foot/";

const MOUNTAIN_PARK_RE = /國家公園|山脈|登山|步道|森林遊樂區|保護區|國家風景區|national\s*park|mountain/i;
const MILITARY_RE = /營區|軍營|軍事|基地|部隊|指揮部|憲兵|空軍|海軍|陸軍|聯勤|彈藥庫|military|barracks|airfield/i;
const COMMUNITY_HALL_RE = /活動中心|聚會所|集會所|里民|社區中心|文化館|體育館/i;
const PHOTON_NOISE_RE = /停車場|停車|公車|客運|車站|轉運站|站$|路$|街$|巷$|弄$|號$|診所|藥局|超商|飯店|旅館|民宿|餐廳|咖啡|銀行|郵局|國小|國中|高中|大學|幼稚園|幼兒園/i;

// 固定喪屍清剿據點排除清單（避免 OSM 將德興運動場等場域誤判為大型公園突圍）
const FIXED_ZOMBIE_SITE_RE = /德興運動場|德興體育場|花蓮縣立體育場|文化局廣場|東大門夜市/i;
const FIXED_ZOMBIE_EXCLUSION_ZONES = [
  { lat: 23.9974, lng: 121.5945, radiusM: 320 }, // 花蓮德興運動場
  { lat: 23.9888, lng: 121.6226, radiusM: 200 }, // 花蓮縣文化局廣場
  { lat: 23.9737, lng: 121.6114, radiusM: 200 }, // 花蓮東大門夜市廣場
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

// ── 幾何工具：支援旋轉角之多邊形、面積、點在多邊形內、點到任意邊界線段最短距離 ──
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
  const lat0 = ring[0][0], lng0 = ring[0][1];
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
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let minD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const b = ring[(i + 1) % ring.length];
      const ax = (a[1] - lng) * 111320 * cosLat;
      const ay = (a[0] - lat) * 111320;
      const bx = (b[1] - lng) * 111320 * cosLat;
      const by = (b[0] - lat) * 111320;
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 1e-6 ? clamp(-(ax * dx + ay * dy) / lenSq, 0, 1) : 0;
      const px = ax + t * dx;
      const py = ay + t * dy;
      const d = Math.hypot(px, py);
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

// ── 全台 32 處 >=15 公頃免費大型公園內建清單（含美崙山生態公園保底座標與邊界） ──
export const FALLBACK_PARKS = [
  mkLargePark("fb_tp_daan",      "大安森林公園",         25.0301, 121.5357, 26,   205, 310),
  mkLargePark("fb_tp_youth",     "青年公園",             25.0228, 121.5055, 25,   220, 240),
  mkLargePark("fb_tp_dajia",     "大佳河濱公園",         25.0736, 121.5361, 42,   360, 210),
  mkLargePark("fb_nt_metro",     "新北大都會公園",       25.0560, 121.4782, 424,  200, 420, 15),
  mkLargePark("fb_nt_sunshine",  "陽光運動公園",         24.9762, 121.5190, 20,   180, 210),
  mkLargePark("fb_ty_hutoushan", "虎頭山公園",           25.0028, 121.3282, 15,   220, 230),
  mkLargePark("fb_hc_green",     "青青草原",             24.7731, 120.9278, 64,   360, 340),
  mkLargePark("fb_hc_park",      "新竹公園",             24.8012, 120.9794, 18,   220, 240),
  mkLargePark("fb_ml_zhunan",    "竹南運動公園",         24.6889, 120.8872, 17,   220, 230),
  mkLargePark("fb_tc_metro",     "臺中都會公園",         24.2082, 120.5968, 88,   330, 310),
  mkLargePark("fb_tc_central",   "臺中中央公園",         24.1872, 120.6540, 67,   260, 420),
  mkLargePark("fb_tc_aofeng",    "鰲峰山運動公園",       24.2673, 120.5839, 60,   340, 360),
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
  mkLargePark("fb_il_luodong",   "羅東運動公園",         24.6838, 121.7556, 47,   360, 360),
  mkLargePark("fb_il_yilan",     "宜蘭運動公園",         24.7385, 121.7528, 27,   250, 230),
  mkLargePark("fb_il_dongshan",  "冬山河親水公園",       24.6725, 121.8128, 24,   260, 250),
  mkLargePark("fb_hl_meilun",    "美崙山生態公園",       23.9922, 121.6132, 50,   230, 340),
  mkLargePark("fb_hl_pacific",   "太平洋公園南濱段",     23.9685, 121.6112, 21,   180, 260, -25),
  mkLargePark("fb_hl_zhikaxuan", "知卡宣綠森林親水公園", 23.9522, 121.5841, 18,   210, 240),
  mkLargePark("fb_hl_danong",    "大農大富平地森林園區", 23.6152, 121.4145, 1250, 400, 400),
  mkLargePark("fb_tt_forest",    "臺東森林公園",         22.7652, 121.1583, 280,  380, 380),
  mkLargePark("fb_km_zhongshan", "中山紀念林",           24.4446, 118.3522, 100,  360, 360),
  mkLargePark("fb_ph_lintou",    "林投公園",             23.5625, 119.6562, 20,   240, 220),
];

let osmSites = [];
let militaryZones = [];
let lastOsmFetchMs = 0;
let lastFailMs = 0;
let lastOsmLat = null;
let lastOsmLng = null;
let osmFetching = false;
let osmStatus = "尚未掃描";
let lastHttpErr = "";

// ── 周邊真實道路線段快取（供 NPC 與路上寶箱貼路邊生成） ──
let roadPoints = [];
let lastRoadFetchMs = 0;
let lastRoadLat = null;
let lastRoadLng = null;
let roadFetching = false;

export function getOsmSites() { return osmSites; }
export function getOsmStatus() { return osmStatus; }
export function getMilitaryZonesCount() { return militaryZones.length; }

export function isNearMilitaryZone(lat, lng) {
  if (!Array.isArray(militaryZones) || militaryZones.length === 0) return false;
  return militaryZones.some((mz) => distMeters(lat, lng, mz.lat, mz.lng) <= MILITARY_EXCLUSION_M);
}

export function loadOsmCache() {
  try {
    const raw = localStorage.getItem(OSM_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > OSM_CACHE_TTL_MS || !Array.isArray(parsed.sites)) return;
    const cachedSmalls = parsed.sites.filter((s) => s && !s.isLargePark && !isFixedZombieExclusion(s.lat, s.lng, s.name));
    const cachedLarges = parsed.sites.filter((s) => s && s.isLargePark && !isFixedZombieExclusion(s.centerLat ?? s.lat, s.centerLng ?? s.lng, s.name));
    const mergedLarges = mergeLargeWithFallbacks(cachedLarges);
    osmSites = [...mergedLarges, ...cachedSmalls];
    militaryZones = Array.isArray(parsed.militaryZones) ? parsed.militaryZones : [];
    lastOsmFetchMs = parsed.ts;
    lastOsmLat = parsed.lat;
    lastOsmLng = parsed.lng;
    osmStatus = `已快取 ${mergedLarges.length} 大型突圍 / ${cachedSmalls.length} 中小型據點`;
  } catch (_) {}
}

function saveOsmCache(lat, lng, sites, milZones) {
  try {
    localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), lat, lng, sites, militaryZones: milZones }));
  } catch (_) {}
}

async function fetchOverpassJson(query, timeoutMs = 10000) {
  lastHttpErr = "";
  const encoded = encodeURIComponent(query);
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), timeoutMs);
      const resp = await fetch(`${url}?data=${encoded}`, {
        method: "GET",
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (!resp.ok) {
        lastHttpErr = `HTTP ${resp.status}`;
        continue;
      }
      const data = await resp.json();
      if (data && Array.isArray(data.elements)) return data;
    } catch (e) {
      lastHttpErr = e?.name === "AbortError" ? "逾時" : "限流/斷線";
    }
  }
  return null;
}

// ── Photon OSM 2km 備援查詢：/reverse 範圍反查 + 鎖定 bbox 關鍵字補漏 ──
async function fetchPhotonUrl(url) {
  try {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 7500);
    const resp = await fetch(url, { method: "GET", signal: ctrl.signal });
    clearTimeout(tid);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.features) ? data.features : [];
  } catch (_) {
    return [];
  }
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

// ── 周邊道路抓取（OSRM 步行道路吸附優先；Overpass 未限流時補充精細線段） ──
async function fetchOsrmRoadSamples(lat, lng) {
  const dirs = [0, 45, 90, 135, 180, 225, 270, 315];
  const jobs = dirs.map(async (deg) => {
    const sampleDist = 28 + (deg % 90 === 0 ? 18 : 34);
    const pt = offsetLatLng(lat, lng, sampleDist, deg);
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), 4500);
    try {
      const resp = await fetch(`${OSRM_NEAREST_ENDPOINT}${pt.lng.toFixed(6)},${pt.lat.toFixed(6)}?number=1`, {
        method: "GET",
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (!resp.ok) return null;
      const data = await resp.json();
      const loc = data?.waypoints?.[0]?.location;
      if (!Array.isArray(loc) || loc.length < 2) return null;
      const rLng = Number(loc[0]), rLat = Number(loc[1]);
      if (distMeters(lat, lng, rLat, rLng) > 160) return null;
      const pt2 = offsetLatLng(rLat, rLng, 12, normDeg(deg + 90));
      let roadBear = normDeg(deg + 90);
      try {
        const resp2 = await fetch(`${OSRM_NEAREST_ENDPOINT}${pt2.lng.toFixed(6)},${pt2.lat.toFixed(6)}?number=1`);
        if (resp2.ok) {
          const d2 = await resp2.json();
          const loc2 = d2?.waypoints?.[0]?.location;
          if (Array.isArray(loc2) && distMeters(rLat, rLng, loc2[1], loc2[0]) >= 3) {
            roadBear = bearingDeg(rLat, rLng, loc2[1], loc2[0]);
          }
        }
      } catch (_) {}
      return { lat: rLat, lng: rLng, bearing: roadBear };
    } catch (_) {
      clearTimeout(tid);
      return null;
    }
  });

  const settled = await Promise.all(jobs);
  const out = [];
  for (const item of settled) {
    if (!item) continue;
    if (out.some((p) => distMeters(p.lat, p.lng, item.lat, item.lng) < 10)) continue;
    out.push(item);
  }
  return out;
}

export async function refreshNearbyRoads(lat, lng, force = false) {
  if (typeof lat !== "number" || typeof lng !== "number") return roadPoints;
  if (roadFetching) return roadPoints;
  const now = Date.now();
  if (!force && lastRoadLat != null && lastRoadLng != null && roadPoints.length >= 6) {
    if (distMeters(lastRoadLat, lastRoadLng, lat, lng) < ROAD_RESCAN_MOVE_M && now - lastRoadFetchMs < ROAD_CACHE_TTL_MS) {
      return roadPoints;
    }
  }

  roadFetching = true;
  try {
    let collected = await fetchOsrmRoadSamples(lat, lng);

    if (Date.now() - lastFailMs > FAIL_COOLDOWN_MS) {
      const roadBbox = makeBboxStr(lat, lng, ROAD_SCAN_M);
      const q = `[out:json][timeout:7][bbox:${roadBbox}];way["highway"~"^(residential|tertiary|secondary|primary|unclassified|living_street|service|pedestrian|footway)$"];out geom 40;`;
      const data = await fetchOverpassJson(q, 6500);
      if (data?.elements?.length) {
        const segPts = [];
        for (const el of data.elements) {
          const geom = el.geometry;
          if (!Array.isArray(geom) || geom.length < 2) continue;
          for (let i = 0; i < geom.length - 1; i++) {
            const a = geom[i], b = geom[i + 1];
            const segLen = distMeters(a.lat, a.lon, b.lat, b.lon);
            if (segLen < 6) continue;
            const mLat = (a.lat + b.lat) / 2;
            const mLng = (a.lon + b.lon) / 2;
            const bear = bearingDeg(a.lat, a.lon, b.lat, b.lon);
            segPts.push({ lat: mLat, lng: mLng, bearing: bear });
            if (segPts.length >= 80) break;
          }
          if (segPts.length >= 80) break;
        }
        if (segPts.length >= 4) collected = segPts;
      }
    }

    if (collected.length > 0) {
      roadPoints = collected;
      lastRoadFetchMs = Date.now();
      lastRoadLat = lat;
      lastRoadLng = lng;
    }
    return roadPoints;
  } finally {
    roadFetching = false;
  }
}

export function pickRoadsidePoint(lat, lng, minM = 20, maxM = 65, preferredHeading = null) {
  if (roadPoints.length < 4 || (lastRoadLat != null && distMeters(lat, lng, lastRoadLat, lastRoadLng) > ROAD_RESCAN_MOVE_M)) {
    refreshNearbyRoads(lat, lng, false);
  }

  let candidates = roadPoints.filter((rp) => {
    const d = distMeters(lat, lng, rp.lat, rp.lng);
    return d >= minM && d <= maxM && !isNearMilitaryZone(rp.lat, rp.lng);
  });

  if (candidates.length === 0) {
    candidates = roadPoints.filter((rp) => {
      const d = distMeters(lat, lng, rp.lat, rp.lng);
      return d >= Math.max(10, minM * 0.5) && d <= maxM + 40 && !isNearMilitaryZone(rp.lat, rp.lng);
    });
  }

  if (candidates.length > 0) {
    let picked = null;
    if (typeof preferredHeading === "number" && !Number.isNaN(preferredHeading) && Math.random() < 0.7) {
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
    const curbPos = offsetLatLng(picked.lat, picked.lng, 2.5, curbBear);
    return {
      lat: curbPos.lat,
      lng: curbPos.lng,
      roadBearing: picked.bearing || 0,
      side,
      onRoad: true,
    };
  }

  const fallbackDist = clamp(minM + Math.random() * Math.max(8, (maxM - minM) * 0.6), 12, maxM);
  const bear = typeof preferredHeading === "number" ? preferredHeading : Math.random() * 360;
  const pos = offsetLatLng(lat, lng, fallbackDist, bear);
  return { lat: pos.lat, lng: pos.lng, roadBearing: bear, side: "right", onRoad: false };
}

function getElementCenter(el) {
  if (typeof el.lat === "number" && typeof el.lon === "number") return { lat: el.lat, lng: el.lon };
  if (el.center && typeof el.center.lat === "number" && typeof el.center.lon === "number") return { lat: el.center.lat, lng: el.center.lon };
  if (el.bounds) return { lat: (el.bounds.minlat + el.bounds.maxlat) / 2, lng: (el.bounds.minlon + el.bounds.maxlon) / 2 };
  return null;
}

function calcRingCenter(ring) {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sLat = 0, sLng = 0;
  for (const p of ring) { sLat += p[0]; sLng += p[1]; }
  return { lat: Number((sLat / ring.length).toFixed(6)), lng: Number((sLng / ring.length).toFixed(6)) };
}

async function hydrateLargeParkPolygons(largeSites) {
  const targets = (largeSites || []).filter((s) => s.osmType && s.osmId && !s.hasExactPoly).slice(0, 6);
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
      const exactHa = exactM2 > 0 ? Number((exactM2 / 10000).toFixed(1)) : site.areaHa;
      const rc = calcRingCenter(poly);
      // 若多邊形還原後面積過小或偏移過大，捨棄該不完整多邊形
      if (exactHa < 10) continue;
      if (rc && distMeters(site.centerLat ?? site.lat, site.centerLng ?? site.lng, rc.lat, rc.lng) > 450) continue;
      site.polygon = poly;
      site.hasExactPoly = true;
      site.areaHa = Math.max(15, exactHa);
      site.category = `大型公園 (${site.areaHa}公頃·突圍)`;
      if (rc) {
        site.lat = rc.lat;
        site.lng = rc.lng;
        site.centerLat = rc.lat;
        site.centerLng = rc.lng;
      }
    }
  }
}

// ── 合併保底 32 大公園與 OSM 大型公園（確保美崙山永遠存在且不被鄰近場域或德興運動場劫持） ──
function mergeLargeWithFallbacks(osmLargeList) {
  const out = FALLBACK_PARKS.map((p) => ({ ...p, polygon: p.polygon.slice() }));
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
      // 僅在多邊形完整、偏移 <= 350m 且面積合理時採用真實邊界，否則保留校正後的保底邊界
      if (lg.hasExactPoly && Array.isArray(lg.polygon) && lg.polygon.length >= 3 && driftM <= 350 && (lg.areaHa || 0) >= 12) {
        out[matchIdx] = {
          ...base,
          lat: cLat, lng: cLng, centerLat: cLat, centerLng: cLng,
          osmType: lg.osmType, osmId: lg.osmId,
          polygon: lg.polygon, hasExactPoly: true, areaHa: lg.areaHa,
          radiusM: lg.radiusM || base.radiusM,
          category: lg.category,
        };
      }
    } else {
      out.push({ ...lg });
    }
  }
  return out;
}

// ── V11 雙源掃描：Overpass 優先 + Photon 2km 範圍反查自動備援 + 背景更新道路快取 ──
export async function refreshNearbyParkSites(lat, lng, force = false, onUpdated = null) {
  if (typeof lat !== "number" || typeof lng !== "number") return osmSites;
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
    const smallQuery = `[out:json][timeout:10][bbox:${smallBbox}];(nwr["leisure"="park"];nwr["leisure"="garden"];nwr["landuse"="recreation_ground"];nwr["amenity"="community_centre"];nwr["amenity"="townhall"];nwr["landuse"="military"];);out tags bb 160;`;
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
      } else {
        rawSmallParks.push({
          id: `osm_${ek}`, name: rawName || "鄰里公園", lat: cLat, lng: cLng,
          areaM2: areaM2 > 0 ? areaM2 : 9000, areaHa: areaM2 > 0 ? areaHa : 0.9,
        });
      }
    }

    const initialLarge = mergeLargeWithFallbacks(foundLargeFromSmall);
    rawSmallParks.sort((a, b) => b.areaM2 - a.areaM2);
    const finalSmall = [];

    for (const pk of rawSmallParks) {
      const insideLarge = initialLarge.some((lg) => getDistanceToLargeParkBoundary(pk.lat, pk.lng, lg) <= 30);
      const dupSm = finalSmall.some((fs) => distMeters(pk.lat, pk.lng, fs.lat, fs.lng) < SMALL_DEDUP_M);
      if (insideLarge || dupSm) continue;

      if (pk.areaHa >= 7) {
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

    // ── 第 2 段：節流延遲 1.8 秒後再補抓 10km 大型公園與真實多邊形 ──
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
        osmSites = [...mergedLarge, ...keptSmall];
        osmStatus = `已載入 ${mergedLarge.length} 大型突圍 / ${keptSmall.length} 中小型據點 (${srcTag})`;
        saveOsmCache(lat, lng, osmSites, militaryZones);
        onUpdated?.();
      }
    } catch (_) {}

    return osmSites;
  } finally {
    osmFetching = false;
  }
}
