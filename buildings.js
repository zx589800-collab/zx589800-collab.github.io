// ==========================================================
// GLOBAL AR HUNT v10.6.0 - 即時 OSM 建築物輪廓與樓層快取模組 (buildings.js)
// 1. 透過 Overpass API 抓取玩家半徑 320m 內的建築多邊形、名稱與地上／地下樓層標籤
// 2. 供 map.js（戰術大地圖）、radar.js（圓形雷達）與 V11 戶外喪屍避障共用
// ==========================================================
import { distMeters } from "./utils.js?v=9.0";

export const BUILDING_SCAN_RADIUS_M = 320;
const REFETCH_MOVE_M = 120;
const REFETCH_COOLDOWN_MS = 45 * 1000;
const MAX_BUILDINGS = 320;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

const cacheState = {
  buildings: [],
  lastLat: null,
  lastLng: null,
  lastFetchAt: 0,
  fetching: false,
  statusText: "尚未掃描建物",
};

const listeners = new Set();

function notifyListeners() {
  listeners.forEach((fn) => {
    try { fn(cacheState.buildings); } catch (_) {}
  });
}

export function subscribeBuildingsUpdated(cb) {
  if (typeof cb === "function") listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getCachedBuildings() {
  return cacheState.buildings;
}

export function getBuildingScanStatus() {
  return cacheState.statusText;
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

function parseOverpassBuildings(elements, refLat, refLng) {
  if (!Array.isArray(elements)) return [];
  const out = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (!el || el.type !== "way" || !Array.isArray(el.geometry) || el.geometry.length < 3) continue;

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

    out.push({
      id: `b_${el.id}`,
      name,
      buildingType: String(tags.building || "yes"),
      levels: floor.levels,
      underground: floor.underground,
      levelsEstimated: floor.estimated,
      floorLabel: floor.label,
      centerLat,
      centerLng,
      minLat,
      maxLat,
      minLng,
      maxLng,
      polygon: pts,
      _dist: dist,
    });
  }

  out.sort((a, b) => a._dist - b._dist);
  return out.slice(0, MAX_BUILDINGS);
}

function makeGridCacheKey(lat, lng) {
  const gx = Math.round(lat * 400);
  const gy = Math.round(lng * 400);
  return `ar_bld_v1_${gx}_${gy}`;
}

async function fetchFromOverpass(query) {
  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    const url = OVERPASS_ENDPOINTS[i];
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 11000) : null;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl?.signal,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) continue;
      const json = await res.json();
      if (json && Array.isArray(json.elements)) return json.elements;
    } catch (_) {
      if (timer) clearTimeout(timer);
    }
  }
  return null;
}

export async function refreshNearbyBuildings(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return cacheState.buildings;
  const now = Date.now();

  if (cacheState.fetching) return cacheState.buildings;
  if (!force && cacheState.lastLat != null && cacheState.lastLng != null) {
    const movedM = distMeters(cacheState.lastLat, cacheState.lastLng, lat, lng);
    if (movedM < REFETCH_MOVE_M && (now - cacheState.lastFetchAt) < REFETCH_COOLDOWN_MS) {
      return cacheState.buildings;
    }
  }

  const gridKey = makeGridCacheKey(lat, lng);
  if (!force) {
    try {
      const raw = sessionStorage.getItem(gridKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.items) && (now - (parsed.ts || 0)) < 15 * 60 * 1000) {
          cacheState.buildings = parsed.items;
          cacheState.lastLat = lat;
          cacheState.lastLng = lng;
          cacheState.lastFetchAt = now;
          const withFloor = parsed.items.filter((b) => b.floorLabel).length;
          cacheState.statusText = `已快取 ${parsed.items.length} 棟建物（含樓層 ${withFloor} 棟）`;
          notifyListeners();
          return cacheState.buildings;
        }
      }
    } catch (_) {}
  }

  cacheState.fetching = true;
  cacheState.statusText = "正在掃描附近建築輪廓…";

  const query = `[out:json][timeout:10];(way["building"](around:${BUILDING_SCAN_RADIUS_M},${lat.toFixed(5)},${lng.toFixed(5)}););out body geom;`;
  try {
    const elements = await fetchFromOverpass(query);
    if (elements) {
      const parsed = parseOverpassBuildings(elements, lat, lng);
      cacheState.buildings = parsed;
      cacheState.lastLat = lat;
      cacheState.lastLng = lng;
      cacheState.lastFetchAt = Date.now();
      const withFloor = parsed.filter((b) => b.floorLabel).length;
      cacheState.statusText = `已載入 ${parsed.length} 棟建物（含樓層 ${withFloor} 棟）`;
      try {
        sessionStorage.setItem(gridKey, JSON.stringify({ ts: Date.now(), items: parsed }));
      } catch (_) {}
      notifyListeners();
    } else {
      cacheState.statusText = "建物圖資暫時忙碌（維持原圖層）";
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

// ── 供 V11 戶外喪屍避障與室內外判定共用 ──
export function isPointInsideAnyBuilding(lat, lng) {
  const list = cacheState.buildings;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (lat < b.minLat || lat > b.maxLat || lng < b.minLng || lng > b.maxLng) continue;
    if (pointInPoly(lat, lng, b.polygon)) return b;
  }
  return null;
}
