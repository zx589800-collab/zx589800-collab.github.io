// ==========================================================
// GLOBAL AR HUNT V12 - 全球向量圖磚優先、IndexedDB 快取、Overpass 多節點備援與建築碰撞分表引擎 (buildings.js)
// 1. PC 模擬模式優先讀取 OpenFreeMap 全球向量圖磚 (MVT Zoom 14) 並交由 world_tile_worker.js 背景解析，搭配 IndexedDB 7 天快取秒載入
// 2. Overpass 4 組公開鏡像輪替備援（8 秒 AbortController 逾時＋同區塊冷卻防連打），補齊 building:part、屋頂、鐵道月台、高架橋與地景標籤
// 3. 嚴格碰撞分表紅線：min_height > 0 之 building:part（雨棚／空橋／高架）僅存於 elevatedParts，嚴禁寫入 2D 地面碰撞表避免手機誤判室內
// 4. 手機 AR/VR 模式嚴格隔離：不建立 world_tile_worker.js 亦不下載向量圖磚 3D 資源，維持既有輕量運作
// ==========================================================
import { distMeters, bearingDeg, offsetLatLng, normDeg, clamp } from "./utils.js?v=12.0";

export const BUILDING_SCAN_RADIUS_M = 360;
const REFETCH_MOVE_M = 120;
const REFETCH_COOLDOWN_MS = 45 * 1000;
const FAIL_BACKOFF_MS = 22 * 1000;
const MAX_BUILDINGS = 420;
const VECTOR_TILE_ZOOM = 14;
const VECTOR_TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VECTOR_IDB_NAME = "ar_hunt_vec_tiles_v12_p2";
const VECTOR_IDB_STORE = "tiles";
const VECTOR_IDB_MAX_ENTRIES = 64;

const OPENFREEMAP_TILEJSON_URLS = [
  "https://tiles.openfreemap.org/planet",
];
let cachedVectorTileTemplate = null;
let vectorTemplateFailedAt = 0;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];
const GRID_CACHE_INDEX_KEY = "ar_bld_road_idx_v12_6";
const GRID_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const GRID_CACHE_MAX_ITEMS = 24;
const OVERPASS_TIMEOUT_MS = 8000;
let endpointCursor = 0;
let pcModeEnabled = false;

// ── 共用 Web Worker（僅 PC 模擬模式惰性建立，手機端永不啟動）──
let tileWorker = null;
let tileWorkerFailed = false;
let workerSeq = 1;
const workerPending = new Map();

export function setBuildingsPcMode(enabled) {
  pcModeEnabled = Boolean(enabled);
}

export function getWorldTileWorker() {
  if (!pcModeEnabled || tileWorkerFailed || typeof Worker === "undefined") return null;
  if (tileWorker) return tileWorker;
  try {
    tileWorker = new Worker("./world_tile_worker.js");
    tileWorker.onmessage = (ev) => {
      const msg = ev.data || {};
      const rec = workerPending.get(msg.id);
      if (!rec) return;
      workerPending.delete(msg.id);
      if (msg.ok) rec.resolve(msg.result);
      else rec.reject(new Error(msg.error || "worker_error"));
    };
    tileWorker.onerror = () => {
      tileWorkerFailed = true;
      workerPending.forEach((rec) => rec.reject(new Error("worker_crashed")));
      workerPending.clear();
      try { tileWorker.terminate(); } catch (_) {}
      tileWorker = null;
    };
    return tileWorker;
  } catch (_) {
    tileWorkerFailed = true;
    return null;
  }
}

export function postWorldWorkerTask(payload, transferables = []) {
  const w = getWorldTileWorker();
  if (!w) return Promise.reject(new Error("worker_unavailable"));
  const id = workerSeq++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (workerPending.has(id)) {
        workerPending.delete(id);
        reject(new Error("worker_timeout"));
      }
    }, 12000);
    workerPending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    try {
      w.postMessage({ ...payload, id }, transferables);
    } catch (err) {
      clearTimeout(timer);
      workerPending.delete(id);
      reject(err);
    }
  });
}

// ── IndexedDB 向量圖磚與區塊本機快取（7 天 TTL、LRU 上限）──
let vecDbPromise = null;
function openVecIdb() {
  if (vecDbPromise) return vecDbPromise;
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  vecDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(VECTOR_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(VECTOR_IDB_STORE)) {
          db.createObjectStore(VECTOR_IDB_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
  return vecDbPromise;
}

async function idbGetVec(key) {
  const db = await openVecIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VECTOR_IDB_STORE, "readonly");
      const req = tx.objectStore(VECTOR_IDB_STORE).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec || (Date.now() - (rec.ts || 0)) > VECTOR_TILE_TTL_MS) {
          resolve(null);
          return;
        }
        resolve(rec.data || null);
      };
      req.onerror = () => resolve(null);
    } catch (_) {
      resolve(null);
    }
  });
}

async function idbPutVec(key, data) {
  const db = await openVecIdb();
  if (!db) return;
  try {
    const tx = db.transaction(VECTOR_IDB_STORE, "readwrite");
    const store = tx.objectStore(VECTOR_IDB_STORE);
    store.put({ key, ts: Date.now(), data });
    const countReq = store.count();
    countReq.onsuccess = () => {
      if ((countReq.result || 0) <= VECTOR_IDB_MAX_ENTRIES) return;
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const rows = (allReq.result || []).sort((a, b) => (a.ts || 0) - (b.ts || 0));
        const over = rows.length - VECTOR_IDB_MAX_ENTRIES;
        for (let i = 0; i < over; i++) {
          try { store.delete(rows[i].key); } catch (_) {}
        }
      };
    };
  } catch (_) {}
}

// ── 狀態與訂閱器 ──
const cacheState = {
  buildings: [],       // 嚴格僅含落地建物（min_height <= 0），供 2D 室內外判定與掩體使用
  elevatedParts: [],   // 嚴格存放 min_height > 0 懸空結構（車站雨棚／空橋／高架建築部位），僅供 PC 3D 渲染與高空 LOS
  roads: [],           // 道路、鐵軌、高架橋段（含 lanes / oneway）
  footways: [],        // 公園／廣場／市集行人步道與自行車道
  waterways: [],       // 河川、運河、溪流線段
  landuses: [],        // 農田／林地／草地／硬鋪面廣場／水域／沙地／運動場
  barriers: [],        // 全地圖 OSM 圍牆／圍籬線段 (barrier=wall/fence)
  pois: [],            // 僅保留車站與機場節點供交通邏輯參考（不作為 3D 商業懸浮看板）
  lastLat: null,
  lastLng: null,
  lastFetchAt: 0,
  lastFailAt: 0,
  fetching: false,
  version: 0,
  source: "none",      // "vector" | "overpass" | "cache" | "none"
  loadCode: "idle",    // "idle" | "loading" | "rate_limited" | "empty" | "ok" | "cached"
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

export function getCachedBuildings() { return cacheState.buildings; }
export function getCachedElevatedParts() { return cacheState.elevatedParts; }
export function getCachedRoads() { return cacheState.roads; }
export function getCachedFootways() { return cacheState.footways; }
export function getCachedWaterways() { return cacheState.waterways; }
export function getCachedLanduses() { return cacheState.landuses; }
export function getCachedBarriers() { return cacheState.barriers; }
export function getCachedLandmarkPois() { return cacheState.pois; }
export function getBuildingScanStatus() { return cacheState.statusText; }

export function getBuildingLoadMeta() {
  const bCount = cacheState.buildings.length;
  const rCount = cacheState.roads.length;
  const srcTag = cacheState.source === "vector" ? "向量圖磚" : "OSM";
  let shortLabel = "圖資待命";
  if (cacheState.fetching || cacheState.loadCode === "loading") {
    shortLabel = bCount > 0 ? `圖磚載入中 (${bCount}棟)` : "圖磚載入中…";
  } else if (cacheState.loadCode === "rate_limited") {
    shortLabel = bCount > 0 ? `節點重試中 · 沿用 ${bCount}棟` : "節點重試中…";
  } else if (cacheState.loadCode === "empty" || (cacheState.lastFetchAt > 0 && bCount === 0)) {
    shortLabel = "此區 OSM 無建築資料";
  } else if (bCount < 10 && cacheState.lastFetchAt > 0) {
    shortLabel = `${srcTag} ${bCount}棟/${rCount}路 · 地景補齊`;
  } else if (bCount > 0) {
    shortLabel = `${srcTag} ${bCount}棟 · ${rCount}路`;
  }
  return {
    code: cacheState.loadCode,
    source: cacheState.source,
    fetching: cacheState.fetching,
    version: cacheState.version,
    buildingsCount: bCount,
    elevatedCount: cacheState.elevatedParts.length,
    roadsCount: rCount,
    footwaysCount: cacheState.footways.length,
    waterwaysCount: cacheState.waterways.length,
    landuseCount: cacheState.landuses.length,
    barriersCount: cacheState.barriers.length,
    shortLabel,
  };
}

// ── 經緯度轉 Slippy Tile XY ──
function latLngToTileXY(lat, lng, z) {
  const n = Math.pow(2, z);
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) * 0.5 * n);
  return { x: clamp(x, 0, n - 1), y: clamp(y, 0, n - 1) };
}

function minDistToPolylineM(lat, lng, pts) {
  if (!Array.isArray(pts) || pts.length === 0) return Infinity;
  let best = Infinity;
  const step = Math.max(1, Math.floor(pts.length / 10));
  for (let i = 0; i < pts.length; i += step) {
    const p = pts[i];
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const d = distMeters(lat, lng, p[0], p[1]);
    if (d < best) best = d;
  }
  const last = pts[pts.length - 1];
  if (last && Number.isFinite(last[0]) && Number.isFinite(last[1])) {
    const dLast = distMeters(lat, lng, last[0], last[1]);
    if (dLast < best) best = dLast;
  }
  return best;
}

function distToBboxM(lat, lng, minLat, maxLat, minLng, maxLng) {
  if (!Number.isFinite(minLat) || !Number.isFinite(maxLat) || !Number.isFinite(minLng) || !Number.isFinite(maxLng)) {
    return Infinity;
  }
  const cLat = clamp(lat, minLat, maxLat);
  const cLng = clamp(lng, minLng, maxLng);
  return distMeters(lat, lng, cLat, cLng);
}

async function resolveVectorTileTemplate() {
  if (cachedVectorTileTemplate) return cachedVectorTileTemplate;
  if (Date.now() - vectorTemplateFailedAt < 90000) return null;
  for (let i = 0; i < OPENFREEMAP_TILEJSON_URLS.length; i++) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
    try {
      const res = await fetch(OPENFREEMAP_TILEJSON_URLS[i], ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res || !res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json?.tiles) && json.tiles[0]) {
        cachedVectorTileTemplate = String(json.tiles[0]);
        return cachedVectorTileTemplate;
      }
    } catch (_) {
      if (timer) clearTimeout(timer);
    }
  }
  vectorTemplateFailedAt = Date.now();
  return null;
}

const vecTileFailMap = new Map();

async function fetchAndDecodeOneVectorTile(z, x, y) {
  const tileKey = `mvt_${z}_${x}_${y}`;
  const cached = await idbGetVec(tileKey);
  if (cached) return { data: cached, fromCache: true };

  const lastFail = vecTileFailMap.get(tileKey) || 0;
  if (Date.now() - lastFail < 30000) return null;

  const tpl = await resolveVectorTileTemplate();
  if (!tpl) return null;
  const url = tpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 6500) : null;
  try {
    const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (!res || !res.ok) {
      vecTileFailMap.set(tileKey, Date.now());
      return null;
    }
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 8) return null;
    const decoded = await postWorldWorkerTask({ type: "decode_mvt", z, x, y, buffer: buf }, [buf]);
    if (decoded) {
      idbPutVec(tileKey, decoded);
      return { data: decoded, fromCache: false };
    }
  } catch (_) {
    if (timer) clearTimeout(timer);
    vecTileFailMap.set(tileKey, Date.now());
  }
  return null;
}

async function fetchFromVectorTiles(lat, lng) {
  if (!pcModeEnabled || !getWorldTileWorker()) return null;
  const center = latLngToTileXY(lat, lng, VECTOR_TILE_ZOOM);
  // 抓中心格與若接近邊緣則補抓相鄰 1 格（最多 2~4 格，避免高併發）
  const n = Math.pow(2, VECTOR_TILE_ZOOM);
  const fx = ((lng + 180) / 360) * n - center.x;
  const rad = (lat * Math.PI) / 180;
  const fy = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) * 0.5 * n - center.y;
  const dxList = fx < 0.30 ? [0, -1] : (fx > 0.70 ? [0, 1] : [0]);
  const dyList = fy < 0.30 ? [0, -1] : (fy > 0.70 ? [0, 1] : [0]);

  const coords = [];
  for (const dx of dxList) {
    for (const dy of dyList) {
      coords.push([center.x + dx, center.y + dy]);
    }
  }

  const results = await Promise.all(
    coords.slice(0, 4).map(([tx, ty]) => fetchAndDecodeOneVectorTile(VECTOR_TILE_ZOOM, tx, ty))
  );
  const valid = results.filter((r) => r && r.data);
  if (valid.length === 0) return null;

  const allBldgs = [];
  const allElev = [];
  const allRoads = [];
  const allFootways = [];
  const allWaterways = [];
  const allLand = [];
  const allBarriers = [];
  const allPois = [];
  let allFromCache = true;

  valid.forEach((r) => {
    if (!r.fromCache) allFromCache = false;
    const d = r.data;
    if (Array.isArray(d.buildings)) {
      for (let i = 0; i < d.buildings.length; i++) {
        const b = d.buildings[i];
        const dist = distToBboxM(lat, lng, b.minLat, b.maxLat, b.minLng, b.maxLng);
        if (dist <= BUILDING_SCAN_RADIUS_M + 80) allBldgs.push({ dist, item: b });
      }
    }
    if (Array.isArray(d.elevatedParts)) {
      for (let i = 0; i < d.elevatedParts.length; i++) {
        const b = d.elevatedParts[i];
        if (distToBboxM(lat, lng, b.minLat, b.maxLat, b.minLng, b.maxLng) <= BUILDING_SCAN_RADIUS_M + 80) allElev.push(b);
      }
    }
    if (Array.isArray(d.roads)) {
      for (let i = 0; i < d.roads.length; i++) {
        const rd = d.roads[i];
        const dist = minDistToPolylineM(lat, lng, rd.points);
        if (dist <= BUILDING_SCAN_RADIUS_M + 180) allRoads.push({ dist, item: rd });
      }
    }
    if (Array.isArray(d.footways)) {
      for (let i = 0; i < d.footways.length; i++) {
        const fw = d.footways[i];
        const dist = minDistToPolylineM(lat, lng, fw.points);
        if (dist <= BUILDING_SCAN_RADIUS_M + 140) allFootways.push({ dist, item: fw });
      }
    }
    if (Array.isArray(d.waterways)) {
      for (let i = 0; i < d.waterways.length; i++) {
        const ww = d.waterways[i];
        const dist = minDistToPolylineM(lat, lng, ww.points);
        if (dist <= BUILDING_SCAN_RADIUS_M + 260) allWaterways.push({ dist, item: ww });
      }
    }
    if (Array.isArray(d.landuses)) {
      for (let i = 0; i < d.landuses.length; i++) {
        const lu = d.landuses[i];
        // 以多邊形包圍盒距離判定，避免大型河流／湖泊／海域／軍營因中心點較遠而整片被遺漏
        const dist = distToBboxM(lat, lng, lu.minLat, lu.maxLat, lu.minLng, lu.maxLng);
        if (dist <= BUILDING_SCAN_RADIUS_M + 260) allLand.push({ dist, item: lu });
      }
    }
    if (Array.isArray(d.barriers)) {
      for (let i = 0; i < d.barriers.length; i++) {
        const br = d.barriers[i];
        const dist = minDistToPolylineM(lat, lng, br.points);
        if (dist <= BUILDING_SCAN_RADIUS_M + 120) allBarriers.push({ dist, item: br });
      }
    }
    if (Array.isArray(d.pois)) {
      for (let i = 0; i < d.pois.length; i++) {
        const p = d.pois[i];
        if (distMeters(lat, lng, p.lat, p.lng) <= BUILDING_SCAN_RADIUS_M + 140) allPois.push(p);
      }
    }
  });

  allBldgs.sort((a, b) => a.dist - b.dist);
  allRoads.sort((a, b) => a.dist - b.dist);
  allFootways.sort((a, b) => a.dist - b.dist);
  allWaterways.sort((a, b) => a.dist - b.dist);
  allLand.sort((a, b) => a.dist - b.dist);
  allBarriers.sort((a, b) => a.dist - b.dist);
  return {
    buildings: allBldgs.slice(0, MAX_BUILDINGS).map((r) => r.item),
    elevatedParts: allElev.slice(0, 120),
    roads: allRoads.slice(0, 420).map((r) => r.item),
    footways: allFootways.slice(0, 260).map((r) => r.item),
    waterways: allWaterways.slice(0, 120).map((r) => r.item),
    landuses: allLand.slice(0, 220).map((r) => r.item),
    barriers: allBarriers.slice(0, 160).map((r) => r.item),
    pois: allPois.slice(0, 32),
    fromCache: allFromCache,
  };
}

// ── Overpass 解析（完整支援 building:part、屋頂、鐵道車站雨棚、高架橋與 landuse）──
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
  return Number(clamp(maxR, 4, 28).toFixed(1));
}

const OPEN_CANOPY_TYPES = new Set([
  "roof", "canopy", "pavilion", "kiosk", "shed", "carport", "shelter", "gazebo", "pergola",
]);
const OPEN_SPORTS_LEISURE = new Set([
  "track", "pitch", "playground", "golf_course", "swimming_pool",
]);

function extractGeomRing(geom) {
  if (!Array.isArray(geom) || geom.length < 3) return [];
  const rawLen = geom.length;
  const lastIsDup = rawLen > 3
    && geom[0].lat === geom[rawLen - 1].lat
    && geom[0].lon === geom[rawLen - 1].lon;
  const count = lastIsDup ? rawLen - 1 : rawLen;
  const pts = [];
  for (let j = 0; j < count; j++) {
    const lat = Number(geom[j]?.lat);
    const lng = Number(geom[j]?.lon);
    if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
  }
  return pts;
}

function stitchOverpassMemberWays(members, targetRole) {
  const segs = [];
  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m || m.type !== "way" || m.role !== targetRole || !Array.isArray(m.geometry) || m.geometry.length < 2) continue;
    const pts = [];
    for (let j = 0; j < m.geometry.length; j++) {
      const lat = Number(m.geometry[j]?.lat);
      const lng = Number(m.geometry[j]?.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
    }
    if (pts.length >= 2) segs.push(pts);
  }
  const rings = [];
  const used = new Array(segs.length).fill(false);
  const samePt = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    let chain = segs[i].slice();
    let changed = true;
    let guard = segs.length + 4;
    while (changed && guard-- > 0) {
      changed = false;
      if (chain.length >= 4 && samePt(chain[0], chain[chain.length - 1])) break;
      const tail = chain[chain.length - 1];
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const s = segs[j];
        if (samePt(tail, s[0])) {
          used[j] = true;
          chain = chain.concat(s.slice(1));
          changed = true;
          break;
        }
        if (samePt(tail, s[s.length - 1])) {
          used[j] = true;
          chain = chain.concat(s.slice(0, -1).reverse());
          changed = true;
          break;
        }
      }
    }
    if (chain.length >= 4 && samePt(chain[0], chain[chain.length - 1])) chain.pop();
    if (chain.length >= 3) rings.push(chain);
  }
  return rings;
}

function parseOverpassBuildingsAndParts(elements, refLat, refLng) {
  if (!Array.isArray(elements)) return { buildings: [], elevatedParts: [] };
  const rankedGround = [];
  const elevatedParts = [];

  const pushBuildingPoly = (el, tags, pts, holes = [], suffix = "") => {
    if (!pts || pts.length < 3) return;
    const bt = String(tags.building || tags["building:part"] || "yes").toLowerCase();
    const leisure = String(tags.leisure || "").toLowerCase();
    const sport = String(tags.sport || "").toLowerCase();
    const amenity = String(tags.amenity || "").toLowerCase();

    if (OPEN_SPORTS_LEISURE.has(leisure) || bt === "track" || bt === "pitch" || (sport === "athletics" && bt !== "stadium" && bt !== "grandstand")) {
      return;
    }

    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    let sumLat = 0, sumLng = 0;
    for (let j = 0; j < pts.length; j++) {
      const lat = pts[j][0], lng = pts[j][1];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      sumLat += lat;
      sumLng += lng;
    }
    const centerLat = sumLat / pts.length;
    const centerLng = sumLng / pts.length;
    const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
    const spanM = Math.max((maxLat - minLat) * 111320, (maxLng - minLng) * 111320 * cosLat);
    if ((bt === "stadium" || leisure === "stadium") && holes.length === 0 && spanM > 70) return;

    const dist = distMeters(refLat, refLng, centerLat, centerLng);
    const floor = parseFloorInfo(tags);
    const name = String(tags["name:zh"] || tags.name || "").trim().slice(0, 22);
    const nameEn = String(tags["name:en"] || "").trim().slice(0, 24);

    const rawHeightM = tags.height ? parseFloat(String(tags.height).replace(/[^\d.]/g, "")) : NaN;
    const rawMinH = tags.min_height ? parseFloat(String(tags.min_height).replace(/[^\d.]/g, "")) : 0;
    const isOpenCanopy = OPEN_CANOPY_TYPES.has(bt)
      || amenity === "shelter"
      || tags.public_transport === "platform"
      || tags["building:part"] === "roof";
    const minHeightM = Number.isFinite(rawMinH) && rawMinH > 0 ? rawMinH : (isOpenCanopy ? 2.9 : 0);
    const heightM = Number.isFinite(rawHeightM) && rawHeightM >= 2.4 && rawHeightM <= 550
      ? rawHeightM
      : (isOpenCanopy ? minHeightM + 0.65 : null);

    const item = {
      id: `b_${el.id}${suffix}`,
      name,
      nameEn,
      buildingType: isOpenCanopy ? (bt === "yes" ? "roof" : bt) : bt,
      amenity,
      tourism: String(tags.tourism || ""),
      railway: String(tags.railway || (tags.public_transport === "platform" ? "platform" : "")),
      historic: String(tags.historic || ""),
      leisure,
      military: String(tags.military || ""),
      aeroway: String(tags.aeroway || ""),
      shop: String(tags.shop || ""),
      office: String(tags.office || ""),
      roofShape: String(tags["roof:shape"] || ""),
      roofColour: String(tags["roof:colour"] || ""),
      buildingColour: String(tags["building:colour"] || ""),
      buildingMaterial: String(tags["building:material"] || ""),
      heightM,
      minHeightM,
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
      holes,
      isOpenCanopy,
      isElevatedPart: minHeightM > 0.35 && !isOpenCanopy,
    };

    if (item.isElevatedPart) {
      elevatedParts.push(item);
    } else {
      rankedGround.push({ dist, item });
    }
  };

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tags = el?.tags || {};
    const isBldg = Boolean(tags.building || tags["building:part"] || tags.public_transport === "platform");
    if (!el || !isBldg) continue;

    if (el.type === "way" && Array.isArray(el.geometry) && el.geometry.length >= 3) {
      pushBuildingPoly(el, tags, extractGeomRing(el.geometry), []);
    } else if (el.type === "relation" && tags.type === "multipolygon" && Array.isArray(el.members)) {
      const outers = stitchOverpassMemberWays(el.members, "outer");
      const inners = stitchOverpassMemberWays(el.members, "inner");
      for (let oi = 0; oi < outers.length; oi++) {
        const outer = outers[oi];
        const attachedHoles = inners.filter((h) => h.length >= 3 && pointInPoly(h[0][0], h[0][1], outer));
        pushBuildingPoly(el, tags, outer, attachedHoles, `_r${oi}`);
      }
    }
  }

  rankedGround.sort((a, b) => a.dist - b.dist);
  return {
    buildings: rankedGround.slice(0, MAX_BUILDINGS).map((r) => r.item),
    elevatedParts: elevatedParts.slice(0, 120),
  };
}

const ROAD_WIDTH_BY_CLASS = {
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
  unclassified: 6.8,
  residential: 6.4,
  living_street: 4.8,
  service: 4.6,
  road: 6.4,
  pedestrian: 4.2,
  track: 4.2,
};

const ROAD_DEFAULT_LANES_OP = {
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
  unclassified: 2,
  residential: 2,
  living_street: 1,
  service: 1,
  road: 2,
  pedestrian: 1,
  track: 1,
};

const FOOTWAY_HW_SET = new Set(["footway", "path", "steps", "cycleway"]);

function parseTagWidthM(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  const n = parseFloat(String(raw).replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n >= 1.5 && n <= 120 ? n : fallback;
}

function parseOverpassRoadsAndRails(elements, refLat, refLng) {
  if (!Array.isArray(elements)) return { roads: [], footways: [], waterways: [], barriers: [] };
  const rankedRoads = [];
  const footways = [];
  const waterways = [];
  const barriers = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (!el || el.type !== "way" || !Array.isArray(el.geometry) || el.geometry.length < 2) continue;
    const tags = el.tags || {};

    // 全地圖圍牆／圍籬線段 (barrier=wall/fence/retaining_wall/city_wall)
    if (tags.barrier && /^(wall|fence|retaining_wall|city_wall)$/.test(String(tags.barrier).toLowerCase())) {
      const pts = [];
      for (let j = 0; j < el.geometry.length; j++) {
        const lat = Number(el.geometry[j]?.lat);
        const lng = Number(el.geometry[j]?.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
      }
      if (pts.length >= 2) {
        barriers.push({
          id: `op_bar_${el.id}`,
          kind: String(tags.barrier).toLowerCase(),
          closed: pts.length >= 4 && Math.abs(pts[0][0] - pts[pts.length - 1][0]) < 1e-6 && Math.abs(pts[0][1] - pts[pts.length - 1][1]) < 1e-6,
          points: pts,
        });
      }
      continue;
    }

    // 線狀水道（完整涵蓋 river/canal/stream/drain/ditch，支援 width 標籤與缺省自動展寬）
    if (tags.waterway && /^(river|canal|stream|drain|ditch)$/.test(String(tags.waterway).toLowerCase())) {
      if (tags.tunnel === "yes") continue;
      const pts = [];
      for (let j = 0; j < el.geometry.length; j++) {
        const lat = Number(el.geometry[j]?.lat);
        const lng = Number(el.geometry[j]?.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) pts.push([lat, lng]);
      }
      if (pts.length >= 2) {
        const ww = String(tags.waterway).toLowerCase();
        const defW = ww === "river" ? 16.0 : (ww === "canal" ? 8.5 : (ww === "drain" || ww === "ditch" ? 3.8 : 4.5));
        waterways.push({
          id: `op_ww_${el.id}`,
          kind: ww,
          widthM: parseTagWidthM(tags.width, defW),
          name: String(tags["name:zh"] || tags.name || "").trim().slice(0, 20),
          points: pts,
        });
      }
      continue;
    }

    const hw = String(tags.highway || "").toLowerCase();
    const rw = String(tags.railway || "").toLowerCase();
    const isRail = Boolean(rw && /^(rail|light_rail|subway|tram|monorail)$/.test(rw));
    const isFootway = Boolean(hw && FOOTWAY_HW_SET.has(hw) && tags.area !== "yes");
    const isLink = hw.endsWith("_link");
    const mappedHw = ROAD_WIDTH_BY_CLASS[hw] ? hw : (isLink ? "tertiary_link" : "");
    if (!mappedHw && !isRail && !isFootway) continue;

    const layerNum = tags.layer !== undefined ? parseFloat(String(tags.layer)) : 0;
    if (Number.isFinite(layerNum) && layerNum < 0) continue;
    if (tags.tunnel && tags.tunnel !== "no") continue;
    if (tags.covered === "yes" || tags.indoor === "yes") continue;

    const pts = [];
    for (let j = 0; j < el.geometry.length; j++) {
      const lat = Number(el.geometry[j]?.lat);
      const lng = Number(el.geometry[j]?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (pts.length > 0 && Math.abs(lat - pts[pts.length - 1][0]) < 1e-7 && Math.abs(lng - pts[pts.length - 1][1]) < 1e-7) {
        continue;
      }
      pts.push([lat, lng]);
    }
    if (pts.length < 2) continue;

    const explicitBridge = tags.bridge === "yes" || (tags.bridge && tags.bridge !== "no");
    if (isFootway) {
      // 行人步道僅明確標記 bridge=yes 才抬升，一般步道與磚面強制貼地
      const fwBridge = Boolean(explicitBridge);
      const fwElevM = fwBridge ? Math.max(3.6, Math.min(7.5, (Number.isFinite(layerNum) && layerNum > 0 ? layerNum : 1) * 4.0)) : 0;
      footways.push({
        id: `op_fw_${el.id}`,
        kind: hw,
        widthM: hw === "cycleway" ? 2.6 : 2.2,
        isBridge: fwBridge,
        elevM: fwElevM,
        points: pts,
      });
      continue;
    }

    const isBridge = Boolean(explicitBridge || (Number.isFinite(layerNum) && layerNum >= 1));
    const elevM = isBridge ? Math.max(4.0, Math.min(8.5, (Number.isFinite(layerNum) && layerNum > 0 ? layerNum : 1) * 4.4)) : 0;

    const dist = minDistToPolylineM(refLat, refLng, pts);
    const isOneway = tags.oneway === "yes" || tags.oneway === "1" || tags.oneway === "-1";
    const onewayReverse = tags.oneway === "-1";
    const parsedLanes = tags.lanes ? parseInt(String(tags.lanes), 10) : NaN;
    let lanes = Number.isFinite(parsedLanes) && parsedLanes >= 1 && parsedLanes <= 8
      ? parsedLanes
      : (ROAD_DEFAULT_LANES_OP[mappedHw] || 2);
    if (isOneway && !Number.isFinite(parsedLanes)) {
      lanes = Math.max(1, Math.min(3, Math.ceil(lanes * 0.55)));
    }
    let widthM = isRail ? 5.8 : ROAD_WIDTH_BY_CLASS[mappedHw];
    if (!isRail && Number.isFinite(parsedLanes) && parsedLanes >= 1 && parsedLanes <= 8) {
      widthM = clamp(lanes * 3.35 + (isOneway ? 0.6 : 1.0), 3.8, 22.0);
    } else if (!isRail && isOneway) {
      widthM = clamp(lanes * 3.4 + 0.8, 4.0, 12.0);
    }
    const name = String(tags["name:zh"] || tags.name || "").trim().slice(0, 20);

    rankedRoads.push({
      dist,
      item: {
        id: `r_${el.id}`,
        highway: isRail ? "rail" : hw,
        name,
        lanes: isRail ? 2 : lanes,
        widthM: Number(widthM.toFixed(1)),
        isOneway: !isRail && isOneway,
        onewayReverse,
        hasCenterline: !isRail && !isOneway && lanes >= 2 && widthM >= 7.6,
        isWide: !isRail && lanes >= 4,
        isRail,
        isBridge,
        layer: Number.isFinite(layerNum) ? layerNum : 0,
        elevM,
        points: pts,
      },
    });
  }
  rankedRoads.sort((a, b) => a.dist - b.dist);
  return {
    roads: rankedRoads.slice(0, 420).map((r) => r.item),
    footways: footways.slice(0, 260),
    waterways: waterways.slice(0, 120),
    barriers: barriers.slice(0, 160),
  };
}

function parseOverpassLanduseAndPois(elements) {
  if (!Array.isArray(elements)) return { landuses: [], pois: [] };
  const landuses = [];
  const pois = [];

  const pushLandPoly = (el, tags, pts, holes = [], suffix = "") => {
    if (!pts || pts.length < 3) return;
    const lu = String(tags.landuse || tags.natural || tags.leisure || tags.amenity || "").toLowerCase();
    const wwTag = String(tags.waterway || "").toLowerCase();
    const milTag = String(tags.military || "").toLowerCase();
    const aeroTag = String(tags.aeroway || "").toLowerCase();
    const isPedArea = tags.highway === "pedestrian" && tags.area === "yes";
    if (!lu && !wwTag && !milTag && !aeroTag && !isPedArea) return;

    let kind = "";
    let subKind = lu || wwTag || milTag || aeroTag;
    if (aeroTag && /^(aerodrome|runway|apron|helipad|terminal|taxiway)$/.test(aeroTag)) {
      kind = "aeroway";
      subKind = aeroTag;
    } else if (lu === "military" || Boolean(milTag)) {
      kind = "military";
      subKind = milTag || "military";
    } else if (
      lu === "water" || lu === "basin" || lu === "reservoir" || lu === "wetland" || lu === "bay" || lu === "coastline"
      || wwTag === "riverbank" || Boolean(tags.water)
    ) {
      kind = "water";
      subKind = (lu === "bay" || lu === "coastline") ? "ocean"
        : (wwTag === "riverbank" ? "river" : String(tags.water || lu || "lake").toLowerCase());
    } else if (lu === "forest" || lu === "wood" || lu === "scrub") {
      kind = "forest";
    } else if (lu === "farmland" || lu === "orchard" || lu === "vineyard") {
      kind = "farmland";
    } else if (isPedArea || lu === "marketplace" || lu === "common" || tags.place === "square") {
      kind = "hardscape";
      subKind = lu || "plaza";
    } else if (lu === "track") {
      kind = "athletic_track";
    } else if (lu === "pitch") {
      kind = "pitch";
    } else if (lu === "grass" || lu === "meadow" || lu === "garden" || lu === "park" || lu === "recreation_ground" || lu === "village_green") {
      kind = "grass";
    } else if (lu === "sand" || lu === "beach") {
      kind = "sand";
    }
    if (!kind) return;

    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    let sumLat = 0, sumLng = 0;
    for (let j = 0; j < pts.length; j++) {
      const lt = pts[j][0], lg = pts[j][1];
      if (lt < minLat) minLat = lt; if (lt > maxLat) maxLat = lt;
      if (lg < minLng) minLng = lg; if (lg > maxLng) maxLng = lg;
      sumLat += lt; sumLng += lg;
    }
    landuses.push({
      id: `op_lu_${el.id}${suffix}`,
      kind,
      subKind,
      isCoastline: lu === "coastline",
      name: String(tags["name:zh"] || tags.name || "").trim().slice(0, 20),
      centerLat: sumLat / pts.length,
      centerLng: sumLng / pts.length,
      minLat, maxLat, minLng, maxLng,
      polygon: pts,
      holes,
    });
  };

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const tags = el?.tags || {};
    if (el?.type === "node" && (tags.name || tags["name:zh"] || tags["name:en"])) {
      const isMajorTransit = Boolean(tags.railway === "station" || tags.aeroway === "aerodrome");
      if (isMajorTransit && Number.isFinite(el.lat) && Number.isFinite(el.lon)) {
        pois.push({
          id: `op_poi_${el.id}`,
          name: String(tags["name:zh"] || tags.name || tags["name:en"]).trim().slice(0, 22),
          nameEn: String(tags["name:en"] || "").trim().slice(0, 24),
          cls: String(tags.railway || tags.aeroway || "station"),
          lat: el.lat,
          lng: el.lon,
        });
      }
      continue;
    }
    if (tags.building || tags["building:part"]) continue;
    if (el?.type === "way" && Array.isArray(el.geometry) && el.geometry.length >= 3) {
      const step = Math.max(1, Math.floor(el.geometry.length / 48));
      const pts = [];
      for (let j = 0; j < el.geometry.length; j += step) {
        const lt = Number(el.geometry[j]?.lat);
        const lg = Number(el.geometry[j]?.lon);
        if (Number.isFinite(lt) && Number.isFinite(lg)) pts.push([lt, lg]);
      }
      pushLandPoly(el, tags, pts, []);
    } else if (el?.type === "relation" && Array.isArray(el.members) && el.members.length > 0) {
      const outers = stitchOverpassMemberWays(el.members, "outer");
      const inners = stitchOverpassMemberWays(el.members, "inner");
      for (let oi = 0; oi < outers.length; oi++) {
        const outer = outers[oi];
        const attachedHoles = inners.filter((h) => h.length >= 3 && pointInPoly(h[0][0], h[0][1], outer));
        pushLandPoly(el, tags, outer, attachedHoles, `_r${oi}`);
      }
    }
  }
  return { landuses: landuses.slice(0, 220), pois: pois.slice(0, 24) };
}

function makeGridCacheKey(lat, lng) {
  const gx = Math.round(lat * 400);
  const gy = Math.round(lng * 400);
  return `ar_bld_road_v12_6_${gx}_${gy}`;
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

function writePersistentGridCache(gridKey, items, roads, elevatedParts = [], landuses = [], pois = [], footways = [], waterways = [], barriers = []) {
  const payload = JSON.stringify({ ts: Date.now(), items, roads, elevatedParts, landuses, pois, footways, waterways, barriers });
  try { sessionStorage.setItem(gridKey, payload); } catch (_) {}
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

  const gridKey = makeGridCacheKey(lat, lng);
  const cached = readPersistentGridCache(gridKey);
  if (cached && !force) {
    cacheState.buildings = cached.items;
    cacheState.elevatedParts = Array.isArray(cached.elevatedParts) ? cached.elevatedParts : [];
    cacheState.roads = Array.isArray(cached.roads) ? cached.roads : [];
    cacheState.footways = Array.isArray(cached.footways) ? cached.footways : [];
    cacheState.waterways = Array.isArray(cached.waterways) ? cached.waterways : [];
    cacheState.landuses = Array.isArray(cached.landuses) ? cached.landuses : [];
    cacheState.barriers = Array.isArray(cached.barriers) ? cached.barriers : [];
    cacheState.pois = Array.isArray(cached.pois) ? cached.pois : [];
    cacheState.lastLat = lat;
    cacheState.lastLng = lng;
    cacheState.lastFetchAt = now;
    cacheState.source = "cache";
    cacheState.loadCode = cached.items.length > 0 ? "cached" : "empty";
    const withFloor = cached.items.filter((b) => b.floorLabel).length;
    cacheState.statusText = `已快取 ${cached.items.length} 棟建物 · ${cacheState.roads.length} 條道路（含樓層 ${withFloor} 棟）`;
    notifyListeners();
    return cacheState.buildings;
  }
  if (cached && cached.items.length > 0 && cacheState.buildings.length === 0) {
    cacheState.buildings = cached.items;
    cacheState.elevatedParts = Array.isArray(cached.elevatedParts) ? cached.elevatedParts : [];
    cacheState.roads = Array.isArray(cached.roads) ? cached.roads : [];
    cacheState.footways = Array.isArray(cached.footways) ? cached.footways : [];
    cacheState.waterways = Array.isArray(cached.waterways) ? cached.waterways : [];
    cacheState.landuses = Array.isArray(cached.landuses) ? cached.landuses : [];
    cacheState.barriers = Array.isArray(cached.barriers) ? cached.barriers : [];
    cacheState.pois = Array.isArray(cached.pois) ? cached.pois : [];
    notifyListeners();
  }

  cacheState.fetching = true;
  cacheState.loadCode = "loading";
  cacheState.statusText = pcModeEnabled ? "正在載入全球向量圖磚…" : "正在掃描附近建築與道路圖資…";

  try {
    // 1) PC 模擬模式優先走 OpenFreeMap 全球向量圖磚 ＋ Web Worker 解析 ＋ IndexedDB 快取
    if (pcModeEnabled) {
      const vec = await fetchFromVectorTiles(lat, lng);
      if (vec && (vec.buildings.length > 0 || vec.roads.length > 0 || vec.landuses.length > 0)) {
        cacheState.buildings = vec.buildings;
        cacheState.elevatedParts = vec.elevatedParts;
        cacheState.roads = vec.roads;
        cacheState.footways = vec.footways || [];
        cacheState.waterways = vec.waterways || [];
        cacheState.landuses = vec.landuses;
        cacheState.barriers = vec.barriers || [];
        cacheState.pois = vec.pois;
        cacheState.lastLat = lat;
        cacheState.lastLng = lng;
        cacheState.lastFetchAt = Date.now();
        cacheState.lastFailAt = 0;
        cacheState.source = "vector";
        cacheState.loadCode = vec.buildings.length > 0 ? (vec.fromCache ? "cached" : "ok") : "empty";
        cacheState.statusText = vec.buildings.length > 0
          ? `向量圖磚 ${vec.buildings.length} 棟建物 · ${vec.roads.length} 條道路`
          : `此區向量圖磚無建物（已載入 ${vec.landuses.length} 處地景）`;
        writePersistentGridCache(
          gridKey, vec.buildings, vec.roads, vec.elevatedParts,
          vec.landuses, vec.pois, cacheState.footways, cacheState.waterways, cacheState.barriers
        );
        notifyListeners();
        return cacheState.buildings;
      }
    }

    // 2) Overpass 4 組鏡像輪替備援（手機端主路徑 ＋ PC 端向量圖磚失敗降級）
    const latS = lat.toFixed(5);
    const lngS = lng.toFixed(5);
    const query = pcModeEnabled
      ? `[out:json][timeout:8];(way["building"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});relation["building"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["building:part"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["public_transport"="platform"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road|pedestrian|track|footway|path|steps|cycleway)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["railway"~"^(rail|light_rail|subway|tram)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["waterway"~"^(river|canal|stream|drain|ditch|riverbank)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});relation["waterway"="riverbank"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["landuse"~"^(forest|farmland|grass|meadow|orchard|recreation_ground|basin|reservoir|military)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["military"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});relation["landuse"="military"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["barrier"~"^(wall|fence|retaining_wall|city_wall)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["aeroway"~"^(aerodrome|runway|apron|helipad|terminal)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["natural"~"^(water|wetland|bay|coastline|wood|sand|beach)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});relation["natural"="water"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["leisure"~"^(park|pitch|track|garden)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["amenity"="marketplace"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});node["railway"="station"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS}););out body geom;`
      : `[out:json][timeout:8];(way["building"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});relation["building"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|road|pedestrian|track)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["landuse"="military"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS});way["aeroway"~"^(aerodrome|runway|apron|terminal)$"](around:${BUILDING_SCAN_RADIUS_M},${latS},${lngS}););out body geom;`;

    const res = await fetchFromOverpass(query);
    if (res && Array.isArray(res.elements)) {
      const { buildings: parsed, elevatedParts } = parseOverpassBuildingsAndParts(res.elements, lat, lng);
      const { roads: parsedRoads, footways, waterways, barriers } = parseOverpassRoadsAndRails(res.elements, lat, lng);
      const { landuses, pois } = parseOverpassLanduseAndPois(res.elements);
      cacheState.buildings = parsed;
      cacheState.elevatedParts = elevatedParts;
      cacheState.roads = parsedRoads;
      cacheState.footways = footways;
      cacheState.waterways = waterways;
      cacheState.landuses = landuses;
      cacheState.barriers = barriers;
      cacheState.pois = pois;
      cacheState.lastLat = lat;
      cacheState.lastLng = lng;
      cacheState.lastFetchAt = Date.now();
      cacheState.lastFailAt = 0;
      cacheState.source = "overpass";
      cacheState.loadCode = parsed.length > 0 ? "ok" : "empty";
      const withFloor = parsed.filter((b) => b.floorLabel).length;
      cacheState.statusText = parsed.length > 0
        ? `已載入 ${parsed.length} 棟建物 · ${parsedRoads.length} 條道路（含樓層 ${withFloor} 棟）`
        : `此區 OSM 無建築資料（道路 ${parsedRoads.length} 條）`;
      writePersistentGridCache(gridKey, parsed, parsedRoads, elevatedParts, landuses, pois, footways, waterways, barriers);
      notifyListeners();
    } else {
      cacheState.lastFailAt = Date.now();
      cacheState.loadCode = "rate_limited";
      cacheState.statusText = "節點重試中 · 暫用本機街景補齊";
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

// ── 供戶外喪屍避障、道路生怪過濾與室內外判定共用（僅檢查實體落地建物，排除開放棚架／懸空結構並挖空 Multipolygon 內洞）──
export function isPointInsideAnyBuilding(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const list = cacheState.buildings;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || b.isElevatedPart || b.isOpenCanopy || lat < b.minLat || lat > b.maxLat || lng < b.minLng || lng > b.maxLng) continue;
    if (Array.isArray(b.polygon) && pointInPoly(lat, lng, b.polygon)) {
      if (Array.isArray(b.holes) && b.holes.length > 0) {
        let inHole = false;
        for (let hi = 0; hi < b.holes.length; hi++) {
          if (Array.isArray(b.holes[hi]) && b.holes[hi].length >= 3 && pointInPoly(lat, lng, b.holes[hi])) {
            inHole = true;
            break;
          }
        }
        if (inHole) continue;
      }
      return b;
    }
  }
  return null;
}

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
    if (!b || b.isElevatedPart || !Number.isFinite(b.centerLat) || !Number.isFinite(b.centerLng)) continue;
    if (Math.abs(b.centerLat - lat) > degLatPad || Math.abs(b.centerLng - lng) > degLngPad) continue;
    const d = distMeters(lat, lng, b.centerLat, b.centerLng);
    if (d <= bestDist) {
      bestDist = d;
      best = { building: b, distM: d };
    }
  }
  return best;
}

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
    if (!r || r.isRail || r.isBridge || !Array.isArray(r.points) || r.points.length < 2) continue;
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

  if (bestDist <= maxSearchM && (inside || bestDist >= 2.0)) {
    return { lat: bestLat, lng: bestLng, snapped: true, roadName: bestRoadName };
  }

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

// ==========================================================
// 【補充規格 7】建築樓高與樓低四層判定標準（單一真相來源）
// 優先序 1：AR 實地設定樓層（B5..30F，跳過 0F；第一位設定者鎖定至 TTL 過期）
// 優先序 2：OSM building:levels 與 building:levels:underground
// 優先序 3：OSM height -> Math.round(height / 3.2)（預設最低 1F）
// 優先序 4：確定性種子 + 建築類型 + 佔地面積 Fallback（戶外 3D 與室內完全同源）
// ==========================================================
const AR_FLOOR_OVERRIDE_TTL_MS = 10 * 60 * 1000;
const arBuildingFloorOverrides = new Map(); // buildingId -> { minFloor, maxFloor, setterUid, expiresAt }

export function normalizeFloorBound(val, fallback = 1) {
  let n = Math.round(Number(val));
  if (!Number.isFinite(n)) n = fallback;
  if (n === 0) n = fallback < 0 ? -1 : 1;
  return clamp(n, -5, 30);
}

export function stepFloorSkippingZero(currentFloor, delta, minFloor = 1, maxFloor = 30) {
  const lo = normalizeFloorBound(minFloor, 1);
  const hi = Math.max(1, normalizeFloorBound(maxFloor, 1));
  const cur = normalizeFloorBound(currentFloor, 1);
  const dir = delta >= 0 ? 1 : -1;
  let next = cur + dir;
  if (next === 0) next = dir > 0 ? 1 : -1;
  if (next < lo) return lo;
  if (next > hi) return hi;
  return next;
}

export function formatBuildingFloorText(floor) {
  const n = Math.round(Number(floor) || 1);
  if (n < 0) return `B${Math.abs(n)}`;
  if (n === 0) return "1F";
  return `${n}F`;
}

export function getBuildingFootprintAreaSqM(building) {
  if (!building) return 0;
  const poly = Array.isArray(building.polygon) ? building.polygon : (Array.isArray(building.ring) ? building.ring : null);
  if (poly && poly.length >= 3) {
    const refLat = building.centerLat ?? poly[0][0];
    const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
    let area2 = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const x1 = poly[j][1] * 111320 * cosLat;
      const y1 = poly[j][0] * 111320;
      const x2 = poly[i][1] * 111320 * cosLat;
      const y2 = poly[i][0] * 111320;
      area2 += x1 * y2 - x2 * y1;
    }
    return Math.abs(area2) * 0.5;
  }
  if (Number.isFinite(building.minLat) && Number.isFinite(building.maxLat) && Number.isFinite(building.minLng) && Number.isFinite(building.maxLng)) {
    const refLat = (building.minLat + building.maxLat) * 0.5;
    const cosLat = Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
    return Math.abs(building.maxLat - building.minLat) * 111320 * Math.abs(building.maxLng - building.minLng) * 111320 * cosLat;
  }
  return 160;
}

export function getArBuildingFloorOverride(buildingId, now = Date.now()) {
  if (!buildingId) return null;
  const rec = arBuildingFloorOverrides.get(String(buildingId));
  if (!rec) return null;
  if (rec.expiresAt && now > rec.expiresAt) {
    arBuildingFloorOverrides.delete(String(buildingId));
    return null;
  }
  return rec;
}

export function setArBuildingFloorOverride(buildingId, minFloor, maxFloor, setterUid = "", expiresAt = 0, forceReplace = false) {
  if (!buildingId) return null;
  const id = String(buildingId);
  const now = Date.now();
  const prev = getArBuildingFloorOverride(id, now);
  // 第一位實地設定者鎖定至 TTL 過期，防多人互相蓋寫
  if (prev && !forceReplace && prev.setterUid && setterUid && prev.setterUid !== setterUid && now < (prev.expiresAt || 0)) {
    return prev;
  }
  const cleanMin = clamp(normalizeFloorBound(minFloor, 1), -5, 1);
  const cleanMax = clamp(normalizeFloorBound(maxFloor, 1), 1, 30);
  const rec = {
    minFloor: cleanMin === 0 ? 1 : cleanMin,
    maxFloor: Math.max(1, cleanMax),
    setterUid: String(setterUid || prev?.setterUid || ""),
    expiresAt: expiresAt > now ? expiresAt : (now + AR_FLOOR_OVERRIDE_TTL_MS),
  };
  arBuildingFloorOverrides.set(id, rec);
  if (arBuildingFloorOverrides.size > 200) {
    const firstKey = arBuildingFloorOverrides.keys().next().value;
    if (firstKey) arBuildingFloorOverrides.delete(firstKey);
  }
  return rec;
}

function deterministicBuildingSeed(building) {
  const s = String(building?.id || `${(building?.centerLat || 0).toFixed(5)}_${(building?.centerLng || 0).toFixed(5)}`);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967295;
}

export function resolveBuildingFloorBounds(building, explicitOverride = null) {
  if (!building) {
    return { minFloor: 1, maxFloor: 3, levels: 3, heightM: 9.6, source: "fallback" };
  }
  const now = Date.now();
  const arOv = explicitOverride || getArBuildingFloorOverride(building.id, now);

  // 優先序 1（最高）：AR 實地樓層覆寫
  if (arOv && Number.isFinite(Number(arOv.maxFloor))) {
    const maxFloor = clamp(normalizeFloorBound(arOv.maxFloor, 1), 1, 30);
    const minFloor = clamp(normalizeFloorBound(arOv.minFloor ?? 1, 1), -5, 1);
    return {
      minFloor: minFloor === 0 ? 1 : minFloor,
      maxFloor,
      levels: maxFloor,
      heightM: clamp(maxFloor * 3.2, 3.2, 150),
      source: "ar_override",
    };
  }

  const rawUg = clamp(Math.round(Number(building.underground || 0)), 0, 5);
  const osmMinFloor = rawUg > 0 ? -rawUg : 1;

  // 優先序 2：OSM building:levels 與 building:levels:underground
  if (!building.levelsEstimated && Number.isFinite(Number(building.levels)) && Number(building.levels) >= 1) {
    const maxFloor = clamp(Math.round(Number(building.levels)), 1, 30);
    const heightM = Number.isFinite(Number(building.heightM)) && Number(building.heightM) >= 2.8
      ? clamp(Number(building.heightM), 2.8, 150)
      : maxFloor * 3.2;
    return { minFloor: osmMinFloor, maxFloor, levels: maxFloor, heightM, source: "osm_levels" };
  }

  // 優先序 3：OSM height 換算（Math.round(height / 3.2)）
  if (Number.isFinite(Number(building.heightM)) && Number(building.heightM) >= 2.8) {
    const hM = clamp(Number(building.heightM), 2.8, 150);
    const maxFloor = clamp(Math.round(hM / 3.2), 1, 30);
    return { minFloor: osmMinFloor, maxFloor, levels: maxFloor, heightM: hM, source: "osm_height" };
  }

  // 優先序 4：確定性種子 + 建築類型 + 佔地面積 Fallback（戶外與室內同源）
  const seed = deterministicBuildingSeed(building);
  const area = getBuildingFootprintAreaSqM(building);
  const bt = String(building.buildingType || "").toLowerCase();
  const am = String(building.amenity || "").toLowerCase();

  let loF = 2, hiF = 4;
  if (/^(house|detached|bungalow|cabin|shed|garage|kiosk|hut|greenhouse|roof|canopy)$/.test(bt)) {
    loF = 1; hiF = area > 180 ? 3 : 2;
  } else if (/^(apartments|residential|dormitory)$/.test(bt)) {
    if (area < 220) { loF = 3; hiF = 5; }
    else if (area < 600) { loF = 5; hiF = 9; }
    else { loF = 8; hiF = 14; }
  } else if (/^(commercial|retail|office|hotel|hospital)$/.test(bt) || am === "hospital" || building.office) {
    if (area < 280) { loF = 3; hiF = 6; }
    else if (area < 900) { loF = 5; hiF = 11; }
    else { loF = 8; hiF = 15; }
  } else if (/^(industrial|warehouse|factory|school|university|college|civic|public|train_station|transportation)$/.test(bt) || am === "school") {
    loF = 2; hiF = area > 800 ? 5 : 4;
  } else {
    if (area < 160) { loF = 2; hiF = 4; }
    else if (area < 480) { loF = 3; hiF = 6; }
    else { loF = 5; hiF = 9; }
  }

  const maxFloor = clamp(loF + Math.floor(seed * (hiF - loF + 1)), 1, 30);
  let minFloor = osmMinFloor;
  if (minFloor === 1 && area >= 650 && (/^(commercial|office|hotel|hospital|train_station|apartments)$/.test(bt) || am === "hospital")) {
    minFloor = seed > 0.55 ? -2 : -1;
  }
  return {
    minFloor,
    maxFloor,
    levels: maxFloor,
    heightM: maxFloor * 3.2,
    source: "fallback",
  };
}

