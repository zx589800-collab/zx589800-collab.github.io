// ==========================================================
// GLOBAL AR HUNT V12 - 即時 OSM 建築物輪廓、樓層快取與戶外建築掩護 AI 模組 (buildings.js)
// 1. 透過 Overpass API 抓取玩家半徑 320m 內的建築多邊形、名稱、預估半徑與地上／地下樓層標籤
// 2. 預計算建築半徑 (radiusM) 與快速包圍盒過濾，加速戶外副本敵軍 AI 建築掩護點計算與避障查詢
// 3. 加入 Overpass 失敗 25 秒退避冷卻，避免行動端網路不穩時重複打爆 API 造成耗電
// 4. 完整保留 map.js（戰術大地圖）、radar.js（圓形雷達）與 isPointInsideAnyBuilding 避障介面
// ==========================================================
import { distMeters, bearingDeg, offsetLatLng, normDeg, clamp } from "./utils.js?v=12.0";

export const BUILDING_SCAN_RADIUS_M = 320;
const REFETCH_MOVE_M = 120;
const REFETCH_COOLDOWN_MS = 45 * 1000;
const FAIL_BACKOFF_MS = 25 * 1000;
const MAX_BUILDINGS = 320;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const GRID_CACHE_INDEX_KEY = "ar_bld_road_idx_v12_3";
const GRID_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const GRID_CACHE_MAX_ITEMS = 24;
const OVERPASS_TIMEOUT_MS = 8000;
let endpointCursor = 0;

const cacheState = {
  buildings: [],
  roads: [],
  lastLat: null,
  lastLng: null,
  lastFetchAt: 0,
  lastFailAt: 0,
  fetching: false,
  version: 0,
  loadCode: "idle", // "idle" | "loading" | "rate_limited" | "empty" | "ok" | "cached"
  statusText: "尚未掃描建物",
};

const listeners = new Set();

function notifyListeners() {
  cacheState.version += 1;
  listeners.forEach((fn) => {
    try { fn(cacheState.buildings, cacheState.roads, cacheState.version); } catch (_) {}
  });
}

export function subscribeBuildingsUpdated(cb) {
  if (typeof cb === "function") listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getCachedBuildings() {
  return cacheState.buildings;
}

export function getCachedRoads() {
  return cacheState.roads;
}

export function getBuildingScanStatus() {
  return cacheState.statusText;
}

export function getBuildingLoadMeta() {
  const bCount = cacheState.buildings.length;
  const rCount = cacheState.roads.length;
  let shortLabel = "OSM 圖資待命";
  if (cacheState.fetching || cacheState.loadCode === "loading") {
    shortLabel = bCount > 0 ? `圖資更新中 (${bCount}棟)` : "圖資讀取中…";
  } else if (cacheState.loadCode === "rate_limited") {
    shortLabel = bCount > 0 ? `API 限流重試中 · 沿用 ${bCount}棟` : "API 限流重試中 · 街景補齊";
  } else if (cacheState.loadCode === "empty" || (cacheState.lastFetchAt > 0 && bCount === 0)) {
    shortLabel = "此區 OSM 無建築資料 · 已補齊街景";
  } else if (bCount < 12 && cacheState.lastFetchAt > 0) {
    shortLabel = `OSM ${bCount}棟/${rCount}路 · 街景補齊`;
  } else if (bCount > 0) {
    shortLabel = `OSM ${bCount}棟 · ${rCount}路`;
  }
  return {
    code: cacheState.loadCode,
    fetching: cacheState.fetching,
    version: cacheState.version,
    buildingsCount: bCount,
    roadsCount: rCount,
    shortLabel,
  };
}

function parseFloorInfo(tags) {
  if (!tags) return { levels: null, underground: 0, estimated: false, label: "" };
  let levels = null;
  let estimated = false;

  const rawLv = tags["building:levels"] ?? tags.levels;
  if (rawLv !== undefined && rawLv !== null && rawLv !== "") {
    const n = Math.round(parseFloat(String(rawLv).replace(/[^\d.]/g, "")));
    if (Number.isFinite(n) && n >= 1 && n <= 120) levels = n;
  }

  if (levels == null && tags.height) {
    const h = parseFloat(String(tags.height).replace(/[^\d.]/g, ""));
    if (Number.isFinite(h) && h >= 2.5 && h <= 550) {
      levels = Math.max(1, Math.round(h / 3.2));
      estimated = true;
    }
  }

  let underground = 0;
  const rawUg = tags["building:levels:underground"];
  if (rawUg !== undefined && rawUg !== null && rawUg !== "") {
    const ug = Math.round(parseFloat(String(rawUg).replace(/[^\d.]/g, "")));
    if (Number.isFinite(ug) && ug >= 1 && ug <= 15) underground = ug;
  }

  let label = "";
  if (levels != null) {
    label = `${estimated ? "~" : ""}${levels}F`;
    if (underground > 0) label += `/B${underground}`;
  } else if (underground > 0) {
    label = `B${underground}`;
  }

  return { levels, underground, estimated, label };
}

function computePolygonRadiusM(centerLat, centerLng, pts) {
  let maxR = 4;
  for (let i = 0; i < pts.length; i++) {
    const r = distMeters(centerLat, centerLng, pts[i][0], pts[i][1]);
    if (r > maxR) maxR = r;
  }
  return Number(clamp(maxR, 4, 24).toFixed(1));
}

function parseOverpassBuildings(elements, refLat, refLng) {
  if (!Array.isArray(elements)) return [];
  const ranked = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (!el || el.type !== "way" || !el.tags?.building || !Array.isArray(el.geometry) || el.geometry.length < 3) continue;

    const pts = [];
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    let sumLat = 0, sumLng = 0;

    const rawLen = el.geometry.length;
    const lastIsDup = rawLen > 3
      && el.geometry[0].lat === el.geometry[rawLen - 1].lat
      && el.geometry[0].lon === el.geometry[rawLen - 1].lon;
    const count = lastIsDup ? rawLen - 1 : rawLen;
    if (count < 3) continue;

    for (let j = 0; j < count; j++) {
      const g = el.geometry[j];
      const lat = Number(g?.lat);
      const lng = Number(g?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      pts.push([lat, lng]);
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      sumLat += lat;
      sumLng += lng;
    }
    if (pts.length < 3) continue;

    const centerLat = sumLat / pts.length;
    const centerLng = sumLng / pts.length;
    const dist = distMeters(refLat, refLng, centerLat, centerLng);
    const tags = el.tags || {};
    const floor = parseFloorInfo(tags);
    const name = String(tags["name:zh"] || tags.name || "").trim().slice(0, 18);

    const rawHeightM = tags.height ? parseFloat(String(tags.height).replace(/[^\d.]/g, "")) : NaN;
    ranked.push({
      dist,
      item: {
        id: `b_${el.id}`,
        name,
        buildingType: String(tags.building || "yes"),
        amenity: String(tags.amenity || ""),
        tourism: String(tags.tourism || ""),
        railway: String(tags.railway || ""),
        historic: String(tags.historic || ""),
        leisure: String(tags.leisure || ""),
        roofShape: String(tags["roof:shape"] || ""),
        heightM: Number.isFinite(rawHeightM) && rawHeightM >= 2.5 && rawHeightM <= 550 ? rawHeightM : null,
        levels: floor.levels,
        underground: floor.underground,
        levelsEstimated: floor.estimated,
        floorLabel: floor.label,
        centerLat,
        centerLng,
        radiusM: computePolygonRadiusM(centerLat, centerLng, pts),
        minLat,
        maxLat,
        minLng,
        maxLng,
        polygon: pts,
      },
    });
  }

  ranked.sort((a, b) => a.dist - b.dist);
  return ranked.slice(0, MAX_BUILDINGS).map((r) => r.item);
}

const ROAD_WIDTH_BY_CLASS = {
  motorway: 14.0,
  trunk: 13.0,
  primary: 11.8,
  secondary: 10.2,
  tertiary: 8.8,
  unclassified: 7.2,
  residential: 6.6,
  living_street: 5.4,
  service: 4.8,
};

function parseOverpassRoads(elements, refLat, refLng) {
  if (!Array.isArray(elements)) return [];
  const ranked = [];
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tags = el?.tags || {};
    const hw = tags.highway;
    if (!el || el.type !== "way" || !hw || !ROAD_WIDTH_BY_CLASS[hw] || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    // 排除地下隧道、負樓層、建築內通道、停車場車道與建築門前私人引道，避免道路穿插進建築物本體
    const layerNum = tags.layer !== undefined ? parseFloat(String(tags.layer)) : 0;
    if (Number.isFinite(layerNum) && layerNum < 0) continue;
    if (tags.tunnel && tags.tunnel !== "no") continue;
    if (tags.covered === "yes" || tags.indoor === "yes") continue;
    if (hw === "service") {
      const sv = String(tags.service || "");
      if (sv === "parking_aisle" || sv === "driveway" || sv === "drive-through" || sv === "emergency_access") continue;
      if (tags.access === "private" || tags.access === "no") continue;
    }
    const pts = [];
    let sumLat = 0, sumLng = 0;
    for (let j = 0; j < el.geometry.length; j++) {
      const lat = Number(el.geometry[j]?.lat);
      const lng = Number(el.geometry[j]?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      pts.push([lat, lng]);
      sumLat += lat;
      sumLng += lng;
    }
    if (pts.length < 2) continue;
    const cLat = sumLat / pts.length;
    const cLng = sumLng / pts.length;
    const dist = distMeters(refLat, refLng, cLat, cLng);
    const widthM = ROAD_WIDTH_BY_CLASS[hw];
    const name = String(tags["name:zh"] || tags.name || "").trim().slice(0, 20);
    ranked.push({
      dist,
      item: {
        id: `r_${el.id}`,
        highway: hw,
        name,
        widthM,
        hasCenterline: widthM >= 8.2,
        isWide: widthM >= 11.0,
        points: pts,
      },
    });
  }
  ranked.sort((a, b) => a.dist - b.dist);
  return ranked.slice(0, 180).map((r) => r.item);
}

function makeGridCacheKey(lat, lng) {
  const gx = Math.round(lat * 400);
  const gy = Math.round(lng * 400);
  return `ar_bld_road_v12_3_${gx}_${gy}`;
}

function readPersistentGridCache(gridKey) {
  try {
    const raw = localStorage.getItem(gridKey) || sessionStorage.getItem(gridKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.items)) return null;
    if ((Date.now() - (parsed.ts || 0)) > GRID_CACHE_TTL_MS) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function writePersistentGridCache(gridKey, items, roads) {
  const payload = JSON.stringify({ ts: Date.now(), items, roads });
  try {
    sessionStorage.setItem(gridKey, payload);
  } catch (_) {}
  try {
    let idx = [];
    try {
      const rawIdx = localStorage.getItem(GRID_CACHE_INDEX_KEY);
      if (rawIdx) idx = JSON.parse(rawIdx);
      if (!Array.isArray(idx)) idx = [];
    } catch (_) { idx = []; }
    idx = idx.filter((k) => k !== gridKey);
    idx.push(gridKey);
    while (idx.length > GRID_CACHE_MAX_ITEMS) {
      const oldest = idx.shift();
      if (oldest) try { localStorage.removeItem(oldest); } catch (_) {}
    }
    localStorage.setItem(gridKey, payload);
    localStorage.setItem(GRID_CACHE_INDEX_KEY, JSON.stringify(idx));
  } catch (_) {}
}

async function fetchFromOverpass(query) {
  let sawRateLimit = false;
  const n = OVERPASS_ENDPOINTS.length;
  const startIdx = endpointCursor % n;
  for (let offset = 0; offset < n; offset++) {
    const idx = (startIdx + offset) % n;
    const url = OVERPASS_ENDPOINTS[idx];
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), OVERPASS_TIMEOUT_MS) : null;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl?.signal,
      });
      if (timer) clearTimeout(timer);
      if (res.status === 429 || res.status === 504 || res.status === 503) {
        sawRateLimit = true;
        endpointCursor = (idx + 1) % n;
        continue;
      }
      if (!res.ok) continue;
      const json = await res.json();
      if (json && Array.isArray(json.elements)) {
        endpointCursor = idx;
        return { elements: json.elements, rateLimited: false };
      }
    } catch (_) {
      if (timer) clearTimeout(timer);
      sawRateLimit = true;
      endpointCursor = (idx + 1) % n;
    }
  }
  return { elements: null, rateLimited: sawRateLimit };
}

export async function refreshNearbyBuildings(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return cacheState.buildings;
  const now = Date.now();

  if (cacheState.fetching) return cacheState.buildings;
  if (!force && cacheState.lastFailAt > 0 && (now - cacheState.lastFailAt) < FAIL_BACKOFF_MS) {
    return cacheState.buildings;
  }
  if (!force && cacheState.lastLat != null && cacheState.lastLng != null) {
    const movedM = distMeters(cacheState.lastLat, cacheState.lastLng, lat, lng);
    if (movedM < REFETCH_MOVE_M && (now - cacheState.lastFetchAt) < REFETCH_COOLDOWN_MS) {
      return cacheState.buildings;
    }
  }

  // 優先秒讀本機快取（曾經去過的街區 0ms 立即出建築）
  const gridKey = makeGridCacheKey(lat, lng);
  const cached = readPersistentGridCache(gridKey);
  if (cached && !force) {
    cacheState.buildings = cached.items;
    cacheState.roads = Array.isArray(cached.roads) ? cached.roads : [];
    cacheState.lastLat = lat;
    cacheState.lastLng = lng;
    cacheState.lastFetchAt = now;
    cacheState.loadCode = cached.items.length > 0 ? "cached" : "empty";
    const withFloor = cached.items.filter((b) => b.floorLabel).length;
    cacheState.statusText = `已快取 ${cached.items.length} 棟建物 · ${cacheState.roads.length} 條道路（含樓層 ${withFloor} 棟）`;
    notifyListeners();
    return cacheState.buildings;
  }
  if (cached && cached.items.length > 0 && cacheState.buildings.length === 0) {
    // 即使 force 重抓，也先立即塞入舊快取避免畫面空白
    cacheState.buildings = cached.items;
    cacheState.roads = Array.isArray(cached.roads) ? cached.roads : [];
    notifyListeners();
  }

  cacheState.fetching = true;
  cacheState.loadCode = "loading";
  cacheState.statusText = "正在掃描附近建築與道路圖資…";

  const latS = lat.toFixed(5);
  const lngS = lng.toFixed(5);
  const query = `[out:json][timeout:8];(way["building"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS}););out body geom;`;
  try {
    const res = await fetchFromOverpass(query);
    if (res && Array.isArray(res.elements)) {
      const parsed = parseOverpassBuildings(res.elements, lat, lng);
      const parsedRoads = parseOverpassRoads(res.elements, lat, lng);
      cacheState.buildings = parsed;
      cacheState.roads = parsedRoads;
      cacheState.lastLat = lat;
      cacheState.lastLng = lng;
      cacheState.lastFetchAt = Date.now();
      cacheState.lastFailAt = 0;
      cacheState.loadCode = parsed.length > 0 ? "ok" : "empty";
      const withFloor = parsed.filter((b) => b.floorLabel).length;
      cacheState.statusText = parsed.length > 0
        ? `已載入 ${parsed.length} 棟建物 · ${parsedRoads.length} 條道路（含樓層 ${withFloor} 棟）`
        : `此區 OSM 無建築多邊形（道路 ${parsedRoads.length} 條）`;
      writePersistentGridCache(gridKey, parsed, parsedRoads);
      notifyListeners();
    } else {
      cacheState.lastFailAt = Date.now();
      cacheState.loadCode = "rate_limited";
      cacheState.statusText = "OSM 圖資 API 限流／逾時，稍後自動重試";
    }
  } finally {
    cacheState.fetching = false;
  }

  return cacheState.buildings;
}

function pointInPoly(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > lng) !== (yj > lng))
      && (lat < ((xj - xi) * (lng - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// ── 供戶外喪屍避障、道路生怪過濾與室內外判定共用 ──
export function isPointInsideAnyBuilding(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const list = cacheState.buildings;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || lat < b.minLat || lat > b.maxLat || lng < b.minLng || lng > b.maxLng) continue;
    if (Array.isArray(b.polygon) && pointInPoly(lat, lng, b.polygon)) return b;
  }
  return null;
}

// ── 尋找附近建築物（含粗略經緯度包圍盒預濾） ──
export function findNearestBuilding(lat, lng, maxDistM = 36) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const list = cacheState.buildings;
  if (!Array.isArray(list) || list.length === 0) return null;

  const degLatPad = maxDistM / 111000 + 0.0002;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const degLngPad = maxDistM / (111000 * cosLat) + 0.0002;

  let best = null;
  let bestDist = maxDistM;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || !Number.isFinite(b.centerLat) || !Number.isFinite(b.centerLng)) continue;
    if (Math.abs(b.centerLat - lat) > degLatPad || Math.abs(b.centerLng - lng) > degLngPad) continue;
    const d = distMeters(lat, lng, b.centerLat, b.centerLng);
    if (d <= bestDist) {
      bestDist = d;
      best = { building: b, distM: d };
    }
  }
  return best;
}

// ── 計算「建築物背對玩家後方」的掩護點（供戶外副本敵軍 AI 躲避使用） ──
export function computeBuildingRearCoverPoint(mobLat, mobLng, tgtLat, tgtLng, maxSearchDistM = 36) {
  const found = findNearestBuilding(mobLat, mobLng, maxSearchDistM);
  if (!found?.building) return null;
  const b = found.building;

  const approxRadiusM = Number.isFinite(b.radiusM)
    ? clamp(b.radiusM, 4, 24)
    : (Array.isArray(b.polygon) && b.polygon.length > 0 ? computePolygonRadiusM(b.centerLat, b.centerLng, b.polygon) : 8);

  const awayFromPlayerBear = bearingDeg(tgtLat, tgtLng, b.centerLat, b.centerLng);
  const candidateOffsets = [0, 28, -28, 52, -52];
  for (let i = 0; i < candidateOffsets.length; i++) {
    const bear = normDeg(awayFromPlayerBear + candidateOffsets[i]);
    const pt = offsetLatLng(b.centerLat, b.centerLng, approxRadiusM + 2.5, bear);
    if (!isPointInsideAnyBuilding(pt.lat, pt.lng)) {
      return {
        lat: pt.lat,
        lng: pt.lng,
        building: b,
        distToCoverM: distMeters(mobLat, mobLng, pt.lat, pt.lng),
      };
    }
  }
  return null;
}

// ── 將出生點／車站／地標自動貼齊至鄰近道路路面，嚴格避開任何建築物內部 ──
export function snapToNearestRoadOutsideBuildings(lat, lng, maxSearchM = 120) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { lat, lng, snapped: false, roadName: "" };
  }
  const inside = isPointInsideAnyBuilding(lat, lng);
  const roads = cacheState.roads || [];
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));

  let bestLat = lat;
  let bestLng = lng;
  let bestDist = Infinity;
  let bestRoadName = "";

  for (let i = 0; i < roads.length; i++) {
    const r = roads[i];
    if (!r || !Array.isArray(r.points) || r.points.length < 2) continue;
    for (let j = 0; j < r.points.length - 1; j++) {
      const p0 = r.points[j];
      const p1 = r.points[j + 1];
      const ax = (p0[1] - lng) * 111320 * cosLat;
      const ay = (p0[0] - lat) * 111320;
      const bx = (p1[1] - lng) * 111320 * cosLat;
      const by = (p1[0] - lat) * 111320;
      const vx = bx - ax;
      const vy = by - ay;
      const lenSq = vx * vx + vy * vy;
      const t = lenSq > 1e-6 ? clamp(-(ax * vx + ay * vy) / lenSq, 0, 1) : 0;
      const cx = ax + vx * t;
      const cy = ay + vy * t;
      const d = Math.hypot(cx, cy);
      if (d > maxSearchM || d >= bestDist) continue;
      const cLat = p0[0] + (p1[0] - p0[0]) * t;
      const cLng = p0[1] + (p1[1] - p0[1]) * t;
      if (isPointInsideAnyBuilding(cLat, cLng)) continue;
      bestDist = d;
      bestLat = cLat;
      bestLng = cLng;
      bestRoadName = r.name || "";
    }
  }

  // 若已經在建築外且本來就非常貼近道路，直接採用最精準路點；若在建築內或離道路有距離則強制貼齊最近道路
  if (bestDist <= maxSearchM && (inside || bestDist >= 2.0)) {
    return { lat: bestLat, lng: bestLng, snapped: true, roadName: bestRoadName };
  }

  // 備援：若尚無 OSM 道路資料但點位在建築多邊形內，往 8 方位推出建築外緣 4m
  if (inside) {
    const rM = clamp(Number(inside.radiusM || 12), 5, 34) + 4.2;
    for (let k = 0; k < 8; k++) {
      const cand = offsetLatLng(inside.centerLat ?? lat, inside.centerLng ?? lng, rM, k * 45);
      if (!isPointInsideAnyBuilding(cand.lat, cand.lng)) {
        return { lat: cand.lat, lng: cand.lng, snapped: true, roadName: "" };
      }
    }
  }

  return { lat, lng, snapped: false, roadName: "" };
}
