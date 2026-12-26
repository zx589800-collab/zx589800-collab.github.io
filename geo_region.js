// ==========================================================
// GLOBAL AR HUNT V11.5 - 11km 九宮格地理分區、國家代碼與五大洲解析模組 (geo_region.js)
// 1. 移除系統旗幟與地球 Emoji：getCountryFlag 改回傳兩碼 ISO 國家代碼（無效時回傳 "GLB"），符合全站無 Emoji 規範
// 2. 補齊 resolveGeoRegion 座標有限值檢查，避免無效經緯度送出無意義反查請求
// 3. 完整保留 11.1km 九宮格分區、五大洲對應與 24 小時本機快取
// ==========================================================

export const GEO_CELL_DEG = 0.1; // 約 11.1 km
export const CONTINENT_LIST = ["global", "asia", "europe", "americas", "africa", "oceania"];

const REGION_CACHE_PREFIX = "ar_geo_reg_v115_";
const REGION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const COUNTRY_TO_CONTINENT = {
  // 亞洲 Asia
  TW: "asia", JP: "asia", KR: "asia", CN: "asia", HK: "asia", MO: "asia",
  SG: "asia", MY: "asia", TH: "asia", VN: "asia", PH: "asia", ID: "asia",
  IN: "asia", PK: "asia", BD: "asia", LK: "asia", NP: "asia", MM: "asia",
  KH: "asia", LA: "asia", BN: "asia", MN: "asia", KZ: "asia", UZ: "asia",
  AE: "asia", SA: "asia", IL: "asia", TR: "asia", QA: "asia", KW: "asia",
  JO: "asia", OM: "asia", IR: "asia", IQ: "asia",
  // 歐洲 Europe
  GB: "europe", FR: "europe", DE: "europe", IT: "europe", ES: "europe", PT: "europe",
  NL: "europe", BE: "europe", CH: "europe", AT: "europe", SE: "europe", NO: "europe",
  DK: "europe", FI: "europe", PL: "europe", CZ: "europe", SK: "europe", HU: "europe",
  RO: "europe", BG: "europe", GR: "europe", IE: "europe", UA: "europe", RU: "europe",
  HR: "europe", RS: "europe", SI: "europe", LT: "europe", LV: "europe", EE: "europe",
  IS: "europe", LU: "europe",
  // 美洲 Americas
  US: "americas", CA: "americas", MX: "americas", BR: "americas", AR: "americas",
  CL: "americas", CO: "americas", PE: "americas", VE: "americas", EC: "americas",
  UY: "americas", PY: "americas", BO: "americas", CR: "americas", PA: "americas",
  GT: "americas", DO: "americas", CU: "americas", PR: "americas", JM: "americas",
  // 非洲 Africa
  EG: "africa", ZA: "africa", NG: "africa", KE: "africa", MA: "africa", DZ: "africa",
  TN: "africa", GH: "africa", ET: "africa", TZ: "africa", UG: "africa", SN: "africa",
  CM: "africa", CI: "africa", AO: "africa", ZW: "africa",
  // 大洋洲 Oceania
  AU: "oceania", NZ: "oceania", FJ: "oceania", PG: "oceania", GU: "oceania",
  NC: "oceania", PF: "oceania", WS: "oceania",
};

const memRegionCache = new Map();

export function calcGeoCell(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "239_1216";
  const ix = Math.floor(lat / GEO_CELL_DEG);
  const iy = Math.floor(lng / GEO_CELL_DEG);
  return `${ix}_${iy}`;
}

export function getNeighborGeoCells(lat, lng) {
  const safeLat = Number.isFinite(lat) ? lat : 23.9739;
  const safeLng = Number.isFinite(lng) ? lng : 121.6015;
  const cx = Math.floor(safeLat / GEO_CELL_DEG);
  const cy = Math.floor(safeLng / GEO_CELL_DEG);
  const out = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      out.push(`${cx + dx}_${cy + dy}`);
    }
  }
  return out;
}

export function guessContinentByCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "asia";
  if (lng < -28) return "americas";
  if (lat < -10 && lng >= 110) return "oceania";
  if (lat >= 35 && lng >= -28 && lng <= 45) return "europe";
  if (lat < 35 && lng >= -20 && lng <= 52) return "africa";
  return "asia";
}

export function mapCountryToContinent(countryCode, lat, lng) {
  const cc = String(countryCode || "").trim().toUpperCase();
  if (cc && COUNTRY_TO_CONTINENT[cc]) return COUNTRY_TO_CONTINENT[cc];
  return guessContinentByCoords(lat, lng);
}

// V11.5：全面去 Emoji，回傳大寫兩碼 ISO 國家代碼（如 "TW" / "JP"），未知時回傳 "GLB"
export function getCountryFlag(countryCode) {
  const cc = String(countryCode || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(cc) ? cc : "GLB";
}

function readCachedRegion(cellKey) {
  const mem = memRegionCache.get(cellKey);
  if (mem && (Date.now() - mem.ts) < REGION_CACHE_TTL_MS) return mem;
  try {
    const raw = localStorage.getItem(`${REGION_CACHE_PREFIX}${cellKey}`);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj && obj.countryCode && (Date.now() - (obj.ts || 0)) < REGION_CACHE_TTL_MS) {
      memRegionCache.set(cellKey, obj);
      return obj;
    }
  } catch (_) {}
  return null;
}

function writeCachedRegion(cellKey, info) {
  const rec = { ...info, ts: Date.now() };
  memRegionCache.set(cellKey, rec);
  try {
    localStorage.setItem(`${REGION_CACHE_PREFIX}${cellKey}`, JSON.stringify(rec));
  } catch (_) {}
}

export async function resolveGeoRegion(lat, lng, force = false) {
  const validCoords = Number.isFinite(lat) && Number.isFinite(lng);
  const geoCell = calcGeoCell(lat, lng);
  const neighborCells = getNeighborGeoCells(lat, lng);
  const fallbackContinent = guessContinentByCoords(lat, lng);

  if (!force) {
    const cached = readCachedRegion(geoCell);
    if (cached) {
      return {
        geoCell,
        neighborCells,
        countryCode: cached.countryCode,
        countryName: cached.countryName || cached.countryCode,
        continent: cached.continent || fallbackContinent,
      };
    }
  }

  let countryCode = "";
  let countryName = "";
  if (validCoords) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
    try {
      const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&localityLanguage=en`;
      const res = await fetch(url, { signal: ctrl?.signal });
      if (timer) clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        countryCode = String(json?.countryCode || "").trim().toUpperCase();
        countryName = String(json?.countryName || countryCode || "").trim();
      }
    } catch (_) {
      if (timer) clearTimeout(timer);
    }
  }

  const continent = mapCountryToContinent(countryCode, lat, lng);
  const result = {
    geoCell,
    neighborCells,
    countryCode: countryCode || "GLOBAL",
    countryName: countryName || "Global",
    continent,
  };
  if (countryCode) writeCachedRegion(geoCell, result);
  return result;
}
