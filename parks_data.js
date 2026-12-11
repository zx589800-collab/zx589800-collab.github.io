// ==========================================================
// GLOBAL AR HUNT v10.0 - 全台 32 大公園、任意邊界 3m 距離算法與雙段獨立 OSM 掃描 (parks_data.js)
// 修正：
// 1. 加入 60 秒自動掃描失敗冷卻鎖，避免 GPS 每 20 秒連打 Overpass 遭限流封鎖
// 2. 改採 GET 請求免 CORS preflight，並將第 2 段請求間隔拉長至 1.8 秒降低限流機率
// 3. 維持八角形/內建多邊形保護與既有中小型據點保留，不因重掃失敗而清空地圖
// ==========================================================
import { clamp, normDeg, distMeters, offsetLatLng } from "./utils.js?v=9.0";

const OSM_CACHE_KEY = "ar_osm_parks_cache_v10_poly";
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const FAIL_COOLDOWN_MS = 60 * 1000;
const SMALL_PARK_SCAN_M = 3000;
const LARGE_PARK_SCAN_M = 10000;
const SMALL_DEDUP_M = 180;
const MILITARY_EXCLUSION_M = 280;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const MOUNTAIN_PARK_RE = /國家公園|山脈|登山|步道|森林遊樂區|保護區|國家風景區|national\s*park|mountain/i;
const MILITARY_RE = /營區|軍營|軍事|基地|部隊|指揮部|憲兵|空軍|海軍|陸軍|聯勤|彈藥庫|military|barracks|airfield/i;
const COMMUNITY_HALL_RE = /活動中心|聚會所|集會所|里民|社區中心|文化館|體育館/i;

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

// ── 幾何工具：多邊形面積、點在多邊形內、點到任意邊界線段最短距離 ──
function makeApproxPoly(lat, lng, rxM, ryM) {
  const pts = [];
  const cosLat = Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const dLat = (Math.sin(a) * ryM) / 111320;
    const dLng = (Math.cos(a) * rxM) / (111320 * cosLat);
    pts.push([Number((lat + dLat).toFixed(6)), Number((lng + dLng).toFixed(6))]);
  }
  return pts;
}

function makeApproxPolyFromBounds(cLat, cLng, bounds, fallbackRadiusM = 240) {
  if (bounds) {
    const rxM = clamp(distMeters(cLat, bounds.minlon, cLat, bounds.maxlon) * 0.44, 150, 450);
    const ryM = clamp(distMeters(bounds.minlat, cLng, bounds.maxlat, cLng) * 0.44, 150, 450);
    return makeApproxPoly(cLat, cLng, rxM, ryM);
  }
  const r = clamp(fallbackRadiusM, 150, 450);
  return makeApproxPoly(cLat, cLng, r, r);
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

// 計算玩家到多邊形「任一邊界」的最短距離（公尺）；若玩家已在多邊形內部則回傳 0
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

function mkLargePark(id, name, cLat, cLng, areaHa, rxM, ryM) {
  const poly = makeApproxPoly(cLat, cLng, rxM, ryM);
  return {
    id,
    name,
    category: `大型公園 (${areaHa}公頃·突圍)`,
    lat: cLat,
    lng: cLng,
    centerLat: cLat,
    centerLng: cLng,
    isLargePark: true,
    hasExactPoly: false,
    areaHa,
    polygon: poly,
    radiusM: Math.round((rxM + ryM) * 0.5),
  };
}

// ── 全台 32 處 >=15 公頃免費大型公園內建清單 ──
export const FALLBACK_PARKS = [
  mkLargePark("fb_tp_daan",      "大安森林公園",         25.0330, 121.5354, 26,   280, 300),
  mkLargePark("fb_tp_youth",     "青年公園",             25.0226, 121.5034, 25,   260, 290),
  mkLargePark("fb_tp_dajia",     "大佳河濱公園",         25.0736, 121.5361, 42,   380, 260),
  mkLargePark("fb_nt_metro",     "新北大都會公園",       25.0566, 121.4819, 424,  420, 450),
  mkLargePark("fb_nt_sunshine",  "陽光運動公園",         24.9788, 121.5198, 20,   250, 260),
  mkLargePark("fb_ty_hutoushan", "虎頭山公園",           25.0028, 121.3282, 15,   220, 230),
  mkLargePark("fb_hc_green",     "青青草原",             24.7731, 120.9278, 64,   380, 360),
  mkLargePark("fb_hc_park",      "新竹公園",             24.8012, 120.9794, 18,   230, 250),
  mkLargePark("fb_ml_zhunan",    "竹南運動公園",         24.6889, 120.8872, 17,   230, 240),
  mkLargePark("fb_tc_metro",     "臺中都會公園",         24.2036, 120.5988, 88,   400, 420),
  mkLargePark("fb_tc_central",   "臺中中央公園",         24.1872, 120.6540, 67,   300, 440),
  mkLargePark("fb_tc_aofeng",    "鰲峰山運動公園",       24.2673, 120.5839, 60,   360, 380),
  mkLargePark("fb_ch_xizhou",    "溪州公園",             23.8510, 120.5177, 123,  420, 400),
  mkLargePark("fb_yl_expo",      "雲林農博生態園區",     23.7295, 120.4150, 18,   240, 240),
  mkLargePark("fb_cy_beixiang",  "北香湖公園",           23.4945, 120.4314, 25,   280, 280),
  mkLargePark("fb_cy_park",      "嘉義公園",             23.4828, 120.4638, 23,   270, 270),
  mkLargePark("fb_tn_metro",     "臺南都會公園",         22.9347, 120.2261, 66,   380, 400),
  mkLargePark("fb_kh_weiwuying", "衛武營都會公園",       22.6215, 120.3435, 47,   360, 390),
  mkLargePark("fb_kh_metro",     "高雄都會公園",         22.7248, 120.3210, 95,   420, 440),
  mkLargePark("fb_kh_cijin",     "旗津海岸公園",         22.5968, 120.2738, 45,   220, 420),
  mkLargePark("fb_pt_civic",     "屏東縣民公園",         22.6625, 120.4910, 20,   250, 280),
  mkLargePark("fb_pt_linhou",    "林後四林平地森林園區", 22.5175, 120.5930, 1005, 420, 420),
  mkLargePark("fb_il_luodong",   "羅東運動公園",         24.6838, 121.7556, 47,   380, 380),
  mkLargePark("fb_il_yilan",     "宜蘭運動公園",         24.7365, 121.7575, 27,   290, 290),
  mkLargePark("fb_il_dongshan",  "冬山河親水公園",       24.6725, 121.8128, 24,   280, 270),
  mkLargePark("fb_hl_meilun",    "美崙山生態公園",       23.9985, 121.6135, 50,   360, 420),
  mkLargePark("fb_hl_pacific",   "太平洋公園南濱段",     23.9685, 121.6112, 21,   240, 280),
  mkLargePark("fb_hl_zhikaxuan", "知卡宣綠森林親水公園", 23.9522, 121.5841, 18,   220, 260),
  mkLargePark("fb_hl_danong",    "大農大富平地森林園區", 23.6062, 121.4048, 1250, 420, 420),
  mkLargePark("fb_tt_forest",    "臺東森林公園",         22.7652, 121.1583, 280,  400, 400),
  mkLargePark("fb_km_zhongshan", "中山紀念林",           24.4446, 118.3522, 100,  380, 380),
  mkLargePark("fb_ph_lintou",    "林投公園",             23.5625, 119.6562, 20,   250, 260),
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
    osmSites = parsed.sites;
    militaryZones = Array.isArray(parsed.militaryZones) ? parsed.militaryZones : [];
    lastOsmFetchMs = parsed.ts;
    lastOsmLat = parsed.lat;
    lastOsmLng = parsed.lng;
    const lgCnt = osmSites.filter((s) => s.isLargePark).length;
    osmStatus = `已快取 ${lgCnt} 大型突圍 / ${osmSites.length - lgCnt} 中小型據點`;
  } catch (_) {}
}

function saveOsmCache(lat, lng, sites, milZones) {
  try {
    localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), lat, lng, sites, militaryZones: milZones }));
  } catch (_) {}
}

async function fetchOverpassJson(query, timeoutMs = 11000) {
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

function getElementCenter(el) {
  if (typeof el.lat === "number" && typeof el.lon === "number") {
    return { lat: el.lat, lng: el.lon };
  }
  if (el.center && typeof el.center.lat === "number" && typeof el.center.lon === "number") {
    return { lat: el.center.lat, lng: el.center.lon };
  }
  if (el.bounds) {
    return {
      lat: (el.bounds.minlat + el.bounds.maxlat) / 2,
      lng: (el.bounds.minlon + el.bounds.maxlon) / 2,
    };
  }
  return null;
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
      site.polygon = poly;
      site.hasExactPoly = true;
      site.areaHa = Math.max(15, exactHa);
      site.category = `大型公園 (${site.areaHa}公頃·突圍)`;
    }
  }
}

// 合併內建 32 大公園與 OSM 大型公園：僅在 OSM 成功取得真實多邊形時才覆蓋內建邊界，杜絕長方形覆蓋
function mergeLargeWithFallbacks(osmLargeList) {
  const out = FALLBACK_PARKS.map((p) => ({ ...p, polygon: p.polygon.slice() }));
  for (const lg of (osmLargeList || [])) {
    const matchIdx = out.findIndex((base) =>
      distMeters(base.centerLat ?? base.lat, base.centerLng ?? base.lng, lg.centerLat ?? lg.lat, lg.centerLng ?? lg.lng) < 650
    );
    if (matchIdx >= 0) {
      if (lg.hasExactPoly && Array.isArray(lg.polygon) && lg.polygon.length >= 3) {
        out[matchIdx] = {
          ...out[matchIdx],
          osmType: lg.osmType,
          osmId: lg.osmId,
          polygon: lg.polygon,
          hasExactPoly: true,
          areaHa: lg.areaHa,
          category: lg.category,
        };
      }
    } else {
      out.push({ ...lg });
    }
  }
  return out;
}

// ── V10.0 雙段獨立掃描：防重入＋60秒失敗冷卻＋GET輕量請求 ──
export async function refreshNearbyParkSites(lat, lng, force = false, onUpdated = null) {
  if (typeof lat !== "number" || typeof lng !== "number") return osmSites;
  if (osmFetching) return osmSites;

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
  osmStatus = "第 1 段：掃描 3km 中小型公園與活動中心…";

  try {
    const smallBbox = makeBboxStr(lat, lng, SMALL_PARK_SCAN_M);
    const smallQuery = `[out:json][timeout:12][bbox:${smallBbox}];(nwr["leisure"="park"];nwr["leisure"="garden"];nwr["landuse"="recreation_ground"];nwr["amenity"="community_centre"];nwr["amenity"="townhall"];nwr["landuse"="military"];);out tags bb 160;`;
    const smallData = await fetchOverpassJson(smallQuery, 12500);

    if (!smallData) {
      lastFailMs = Date.now();
      const prevSmallCnt = osmSites.filter((s) => !s.isLargePark).length;
      const prevLargeCnt = osmSites.filter((s) => s.isLargePark).length;
      if (prevSmallCnt > 0) {
        osmStatus = `重掃限流(${lastHttpErr || "逾時"})·沿用 ${prevLargeCnt} 大型 / ${prevSmallCnt} 中小型`;
      } else {
        const fallbackLarge = mergeLargeWithFallbacks([]);
        if (osmSites.length === 0) osmSites = fallbackLarge;
        osmStatus = `掃描失敗(${lastHttpErr || "逾時"})·60s後重試 · 保留 ${fallbackLarge.length} 大型突圍`;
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
      if (distMeters(lat, lng, cLat, cLng) > SMALL_PARK_SCAN_M + 300) continue;
      const rawName = (tags.name || tags["name:zh"] || "").trim();

      if (tags.landuse === "military" || tags.military || MILITARY_RE.test(rawName)) {
        milList.push({ lat: cLat, lng: cLng, name: rawName || "軍事管制區" });
        continue;
      }
      if (tags.boundary === "national_park" || tags.protect_class === "2" || MOUNTAIN_PARK_RE.test(rawName)) {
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
    const keptSmall = finalSmall.slice(0, 28);

    militaryZones = milList;
    osmSites = [...initialLarge, ...keptSmall];
    lastOsmFetchMs = Date.now();
    lastOsmLat = lat;
    lastOsmLng = lng;
    osmStatus = `已載入 ${initialLarge.length} 大型突圍 / ${keptSmall.length} 中小型據點 (OSM ${rawCount}筆)`;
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
        osmStatus = `已載入 ${mergedLarge.length} 大型突圍 / ${keptSmall.length} 中小型據點 (OSM ${rawCount}筆)`;
        saveOsmCache(lat, lng, osmSites, militaryZones);
        onUpdated?.();
      }
    } catch (_) {}

    return osmSites;
  } finally {
    osmFetching = false;
  }
}
