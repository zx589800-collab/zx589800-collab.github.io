// ==========================================================
// GLOBAL AR HUNT v8.7.8 3D - 獨立地區副本與組隊共鬥模組 (dungeon.js)
// 8 種人類戰術敵軍 + 首領 + 四方向動態朝向 (facing / fa) 搭便車同步
// Firebase Spark 讀寫零增加
// ==========================================================

export const DUNGEON_COOLDOWN_MS = 2 * 60 * 60 * 1000;      // 普/困通關冷卻 2 小時
export const DUNGEON_HELL_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 地獄通關冷卻 4 小時
export const DUNGEON_FAIL_COOLDOWN_MS = 15 * 60 * 1000;     // 普/困失敗懲罰冷卻 15 分鐘
export const DUNGEON_HELL_FAIL_COOLDOWN_MS = 30 * 60 * 1000;// 地獄失敗懲罰冷卻 30 分鐘
export const DUNGEON_ROTATION_HOURS = 6;                    // 每 6 小時全服輪替 (00/06/12/18)
export const SLOT_EXPIRE_MS = 12 * 60 * 1000;               // 斷線超時自動釋放 (12 分鐘)
export const SITE_TRIGGER_M = 80;                           // 公園據點可開啟與作戰半徑
export const MOB_LEASH_M = 35;                              // 怪物離開據點中心的最大活動半徑
export const AIRDROP_TRIGGER_M = 110;                       // 空投可開戰與作戰半徑
export const AIRDROP_LOOT_M = 5;                            // 空投清完後開箱距離
export const AIRDROP_LIFESPAN_MS = 15 * 60 * 1000;          // 空投存在 15 分鐘
export const AIRDROP_MIN_INTERVAL_MS = 8 * 60 * 1000;       // 空投最短間隔 8 分鐘
export const AIRDROP_MAX_INTERVAL_MS = 12 * 60 * 1000;      // 空投最長間隔 12 分鐘
export const AIRDROP_HARD_CHANCE = 0.3;                     // 30% 機率刷出困難紅箱

const OSM_SEARCH_RADIUS_M = 1500;
const OSM_CACHE_KEY = "ar_osm_dungeon_sites_v1";
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_REFETCH_DIST_M = 600;
const OSM_DEDUP_DIST_M = 60;
const OSM_MAX_SITES = 24;

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// 5 種固定公園副本配置（總權重 100）
export const PARK_VARIANTS = [
  {
    id: "tower_normal",
    modeId: "tower",
    difficulty: "normal",
    label: "訊號塔防衛 · 普通",
    shortTag: "防衛·普",
    diffName: "普通",
    icon: "📡",
    color: "#818cf8",
    strokeColor: "#ffffff",
    weight: 30,
    cooldownMs: DUNGEON_COOLDOWN_MS,
    keyId: "dungeonKey",
  },
  {
    id: "tower_hard",
    modeId: "tower",
    difficulty: "hard",
    label: "訊號塔防衛 · 困難",
    shortTag: "防衛·困",
    diffName: "困難 ×1.5",
    icon: "📡",
    color: "#a855f7",
    strokeColor: "#ffffff",
    weight: 20,
    cooldownMs: DUNGEON_COOLDOWN_MS,
    keyId: "dungeonKey",
  },
  {
    id: "boss_normal",
    modeId: "boss",
    difficulty: "normal",
    label: "據點攻堅 · 普通",
    shortTag: "攻堅·普",
    diffName: "普通",
    icon: "💀",
    color: "#ec4899",
    strokeColor: "#ffffff",
    weight: 25,
    cooldownMs: DUNGEON_COOLDOWN_MS,
    keyId: "dungeonKey",
  },
  {
    id: "boss_hard",
    modeId: "boss",
    difficulty: "hard",
    label: "據點攻堅 · 困難",
    shortTag: "攻堅·困",
    diffName: "困難 ×1.5",
    icon: "💀",
    color: "#f97316",
    strokeColor: "#ffffff",
    weight: 15,
    cooldownMs: DUNGEON_COOLDOWN_MS,
    keyId: "dungeonKey",
  },
  {
    id: "boss_hell",
    modeId: "boss",
    difficulty: "hell",
    label: "據點攻堅 · 地獄",
    shortTag: "攻堅·地獄",
    diffName: "地獄 ×2",
    icon: "🔥",
    color: "#9f1239",
    strokeColor: "#fbbf24",
    weight: 10,
    cooldownMs: DUNGEON_HELL_COOLDOWN_MS,
    keyId: "hellKey",
  },
];

const VARIANT_BY_ID = Object.fromEntries(PARK_VARIANTS.map((v) => [v.id, v]));

export const DROP_ITEM_POOL = [
  { id: "plate", name: "抗彈板", icon: "🛡️", weight: 28 },
  { id: "med", name: "恢復針劑", icon: "💉", weight: 28 },
  { id: "adrA", name: "腎上腺素 A 型", icon: "🔴", weight: 15 },
  { id: "adrB", name: "腎上腺素 B 型", icon: "🟡", weight: 15 },
  { id: "adrC", name: "腎上腺素 C 型", icon: "🔵", weight: 14 },
];

export const DUNGEON_MODES = {
  tower: {
    id: "tower",
    name: "訊號塔防衛",
    shortName: "訊號防衛",
    icon: "📡",
    waves: 3,
    fixedSite: true,
    usesCooldown: true,
    desc: "原地守住 3 波敵軍戰術突襲，清怪機率掉落補給道具。",
    rewards: {
      normal: { coins: 300, leaderPts: 0, memberPts: 0, dropMin: 1, dropMax: 2 },
      hard:   { coins: 450, leaderPts: 0, memberPts: 0, dropMin: 2, dropMax: 3 },
    },
  },
  boss: {
    id: "boss",
    name: "據點攻堅",
    shortName: "Boss 討伐",
    icon: "💀",
    waves: 1,
    fixedSite: true,
    usesCooldown: true,
    desc: "討伐高血量據點首領！舉防爆盾減傷 80%，閃光彈可斷大招並暈眩 4 秒。",
    rewards: {
      normal: { coins: 400, leaderPts: 10, memberPts: 5, dropMin: 0, dropMax: 0 },
      hard:   { coins: 600, leaderPts: 15, memberPts: 8, dropMin: 0, dropMax: 0 },
      hell:   { coins: 800, leaderPts: 20, memberPts: 10, dropMin: 0, dropMax: 0 },
    },
  },
  airdrop: {
    id: "airdrop",
    name: "高價值空投",
    shortName: "空投開箱",
    icon: "📦",
    waves: 1,
    fixedSite: false,
    usesCooldown: false,
    desc: "清除空投周圍守衛後，走近 5m 內開啟寶箱領取獎勵。",
    rewards: {
      normal: { coins: 200, leaderPts: 0, memberPts: 0, dropMin: 1, dropMax: 2 },
      hard:   { coins: 300, leaderPts: 0, memberPts: 0, dropMin: 2, dropMax: 3 },
    },
  },
};

export const SITE_COLORS = {
  towerNormal: "#818cf8",
  towerHard: "#a855f7",
  bossNormal: "#ec4899",
  bossHard: "#f97316",
  bossHell: "#9f1239",
  bossHellStroke: "#fbbf24",
  idle: "#818cf8",
  active: "#ef4444",
  activeSelf: "#38bdf8",
  cooldown: "#64748b",
  airdropNormal: "#f59e0b",
  airdropHard: "#dc2626",
};

let deps = null;
let parkSites = [];
let testSite = null;
let testVariantId = "tower_normal";
let activeAirdrop = null;
let nextAirdropAt = 0;
let slotMap = new Map();
let localTestSlots = new Map();
let slotUnsub = null;
let lastFetchLat = null;
let lastFetchLng = null;
let isFetchingOsm = false;
let lastOsmStatus = "尚未掃描";
let lastRotationKey = "";

const nowMs = () => (typeof deps?.now === "function" ? deps.now() : Date.now());
const roundCoord = (v) => Math.round(Number(v || 0) * 1e6) / 1e6;

function calcBearing(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180;
  const y = Math.sin((lng2 - lng1) * r) * Math.cos(lat2 * r);
  const x =
    Math.cos(lat1 * r) * Math.sin(lat2 * r) -
    Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lng2 - lng1) * r);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getRotationKey(ts = nowMs()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const block = Math.floor(d.getHours() / DUNGEON_ROTATION_HOURS);
  return `${y}-${m}-${day}_b${block}`;
}

export function getNextRotationMs(ts = nowMs()) {
  const d = new Date(ts);
  const nextBlockHour = (Math.floor(d.getHours() / DUNGEON_ROTATION_HOURS) + 1) * DUNGEON_ROTATION_HOURS;
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate(), nextBlockHour, 0, 0, 0);
  return Math.max(0, next.getTime() - ts);
}

export function checkDungeonRotation(ts = nowMs()) {
  const key = getRotationKey(ts);
  if (lastRotationKey && key !== lastRotationKey) {
    lastRotationKey = key;
    deps?.showToast?.("🔄 地區副本已完成 6 小時輪替！", 2400);
    deps?.onSitesUpdated?.();
    return true;
  }
  lastRotationKey = key;
  return false;
}

export function getParkVariantForSite(siteId, ts = nowMs()) {
  if (!siteId) return PARK_VARIANTS[0];
  if (siteId === "test_site_local") {
    return VARIANT_BY_ID[testVariantId] || PARK_VARIANTS[0];
  }
  const key = `${siteId}::${getRotationKey(ts)}`;
  const totalW = PARK_VARIANTS.reduce((s, v) => s + v.weight, 0);
  const roll = (hashString(key) % (totalW * 10)) / 10;
  let acc = 0;
  for (const v of PARK_VARIANTS) {
    acc += v.weight;
    if (roll < acc) return v;
  }
  return PARK_VARIANTS[0];
}

export function getSiteVariant(site, ts = nowMs()) {
  if (!site) return PARK_VARIANTS[0];
  if (site.isAirdrop) {
    const isHard = site.difficulty === "hard";
    return {
      id: isHard ? "airdrop_hard" : "airdrop_normal",
      modeId: "airdrop",
      difficulty: isHard ? "hard" : "normal",
      label: isHard ? "高價值空投 · 困難紅箱" : "高價值空投 · 普通",
      shortTag: isHard ? "紅箱空投" : "普通空投",
      diffName: isHard ? "困難 ×1.5" : "普通",
      icon: isHard ? "🟥" : "📦",
      color: isHard ? SITE_COLORS.airdropHard : SITE_COLORS.airdropNormal,
      strokeColor: "#ffffff",
      cooldownMs: 0,
      keyId: "",
    };
  }
  return getParkVariantForSite(site.id, ts);
}

export function getSiteCooldownMs(difficulty) {
  return difficulty === "hell" ? DUNGEON_HELL_COOLDOWN_MS : DUNGEON_COOLDOWN_MS;
}

export function getFailCooldownMs(difficulty) {
  return difficulty === "hell" ? DUNGEON_HELL_FAIL_COOLDOWN_MS : DUNGEON_FAIL_COOLDOWN_MS;
}

export function getRequiredKeyMeta(difficulty) {
  if (difficulty === "hell") {
    return { keyId: "hellKey", name: "地獄副本鑰匙", icon: "🗝️", price: 400, cdHours: 4, failMin: 30 };
  }
  return { keyId: "dungeonKey", name: "副本鑰匙", icon: "🔑", price: 150, cdHours: 2, failMin: 15 };
}

export function initDungeon(options) {
  deps = options;
  const now = nowMs();
  lastRotationKey = getRotationKey(now);
  nextAirdropAt = now + (2 + Math.random() * 2) * 60 * 1000;
  loadCachedParkSites();
}

export function getDungeonStats() {
  return {
    parkCount: parkSites.length,
    hasTestSite: Boolean(testSite),
    testVariantId,
    hasAirdrop: Boolean(activeAirdrop),
    osmStatus: lastOsmStatus,
    isFetchingOsm,
    nextRotationMs: getNextRotationMs(),
  };
}

// ── 1. OpenStreetMap 自動抓取公園／園區／聚會所 ──

function loadCachedParkSites() {
  try {
    const raw = localStorage.getItem(OSM_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.sites)) return;
    if (Date.now() - (parsed.savedAt || 0) > OSM_CACHE_TTL_MS) return;
    parkSites = parsed.sites;
    lastFetchLat = parsed.lat ?? null;
    lastFetchLng = parsed.lng ?? null;
    lastOsmStatus = `已載入快取 (${parkSites.length} 處)`;
  } catch (_) {}
}

function saveCachedParkSites(lat, lng, sites) {
  try {
    localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({
      savedAt: Date.now(),
      lat,
      lng,
      sites,
    }));
  } catch (_) {}
}

function classifyOsmSite(tags = {}) {
  const name = (tags["name:zh-Hant"] || tags["name:zh"] || tags.name || "").trim();
  if (tags.amenity === "community_centre") {
    return { category: "聚會所", icon: "🏛️", name: name || "社區聚會所" };
  }
  if (tags.tourism === "theme_park" || tags.tourism === "zoo" || (name && name.includes("園區"))) {
    return { category: "園區", icon: "🏟️", name: name || "休閒園區" };
  }
  if (tags.landuse === "recreation_ground") {
    return { category: "休憩區", icon: "🌳", name: name || "休憩廣場" };
  }
  if (tags.leisure === "garden") {
    return { category: "花園", icon: "🌿", name: name || "社區花園" };
  }
  return { category: "公園", icon: "🌲", name: name || "地區公園" };
}

function parseOverpassElements(elements, originLat, originLng) {
  const rawList = [];
  for (const el of elements || []) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    const tags = el.tags || {};
    const hasName = Boolean(tags["name:zh-Hant"] || tags["name:zh"] || tags.name);
    const meta = classifyOsmSite(tags);
    const dist = deps?.distMeters ? deps.distMeters(originLat, originLng, lat, lng) : 0;
    rawList.push({
      id: `osm_${el.type}_${el.id}`,
      name: meta.name,
      category: meta.category,
      icon: meta.icon,
      hasName,
      lat,
      lng,
      dist,
      isTest: false,
      isAirdrop: false,
    });
  }

  rawList.sort((a, b) => {
    if (a.hasName !== b.hasName) return a.hasName ? -1 : 1;
    return a.dist - b.dist;
  });

  const deduped = [];
  for (const item of rawList) {
    const tooClose = deduped.some(
      (x) => deps.distMeters(x.lat, x.lng, item.lat, item.lng) < OSM_DEDUP_DIST_M
    );
    if (tooClose) continue;
    deduped.push({
      id: item.id,
      name: item.name,
      category: item.category,
      icon: item.icon,
      lat: item.lat,
      lng: item.lng,
      isTest: false,
      isAirdrop: false,
    });
    if (deduped.length >= OSM_MAX_SITES) break;
  }
  return deduped;
}

async function queryOverpass(queryStr) {
  let lastErr = null;
  for (const url of OVERPASS_ENDPOINTS) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(queryStr)}`,
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
    }
  }
  throw lastErr || new Error("Overpass 連線失敗");
}

export async function refreshNearbyParkSites(lat, lng, force = false) {
  if (!deps || typeof lat !== "number" || typeof lng !== "number") return parkSites;
  if (isFetchingOsm) return parkSites;

  if (!force && lastFetchLat != null && lastFetchLng != null && parkSites.length > 0) {
    const moved = deps.distMeters(lastFetchLat, lastFetchLng, lat, lng);
    if (moved < OSM_REFETCH_DIST_M) return parkSites;
  }

  isFetchingOsm = true;
  lastOsmStatus = "掃描周圍公園中…";

  const q = `[out:json][timeout:10];(
    node["leisure"~"^(park|garden)$"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    way["leisure"~"^(park|garden)$"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    relation["leisure"~"^(park|garden)$"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    way["landuse"="recreation_ground"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    node["amenity"="community_centre"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    way["amenity"="community_centre"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
    way["tourism"~"^(theme_park|zoo)$"](around:${OSM_SEARCH_RADIUS_M},${lat},${lng});
  );out center tags 80;`;

  try {
    const data = await queryOverpass(q);
    const parsed = parseOverpassElements(data.elements, lat, lng);
    parkSites = parsed;
    lastFetchLat = lat;
    lastFetchLng = lng;
    saveCachedParkSites(lat, lng, parsed);
    lastOsmStatus = parsed.length > 0
      ? `已找到 ${parsed.length} 處據點（1.5km 內）`
      : "1.5km 內無標示公園（可開測試據點）";
    deps.onSitesUpdated?.();
    return parkSites;
  } catch (_) {
    lastOsmStatus = parkSites.length > 0
      ? `沿用快取 (${parkSites.length} 處)`
      : "地圖據點掃描逾時（可開測試據點）";
    return parkSites;
  } finally {
    isFetchingOsm = false;
  }
}

// ── 2. 室內測試據點與隨機空投事件 ──

export function setTestSiteVariant(variantId) {
  if (!VARIANT_BY_ID[variantId]) return testVariantId;
  testVariantId = variantId;
  deps?.onSitesUpdated?.();
  return testVariantId;
}

export function getTestSiteVariant() {
  return testVariantId;
}

export function setTestSiteEnabled(enabled, lat, lng, heading = 0) {
  if (!enabled) {
    testSite = null;
    localTestSlots.delete("test_site_local");
    deps?.onSitesUpdated?.();
    return null;
  }
  const pos = deps?.offsetLatLng
    ? deps.offsetLatLng(lat, lng, 15, heading)
    : { lat, lng };
  testSite = {
    id: "test_site_local",
    name: "測試公園據點",
    category: "測試",
    icon: "🧪",
    lat: pos.lat,
    lng: pos.lng,
    isTest: true,
    isAirdrop: false,
  };
  deps?.onSitesUpdated?.();
  return testSite;
}

export function clearTestSiteCooldown() {
  localTestSlots.delete("test_site_local");
  deps?.onSitesUpdated?.();
}

export function spawnAirdropNow(lat, lng, forceHard = null) {
  const now = nowMs();
  const dist = 45 + Math.random() * 75;
  const bear = Math.random() * 360;
  const pos = deps?.offsetLatLng ? deps.offsetLatLng(lat, lng, dist, bear) : { lat, lng };
  const isHard = forceHard === null ? (Math.random() < AIRDROP_HARD_CHANCE) : Boolean(forceHard);
  activeAirdrop = {
    id: `airdrop_${now.toString(36)}`,
    name: isHard ? "高價值紅箱空投" : "高價值空投",
    category: isHard ? "困難空投" : "普通空投",
    icon: isHard ? "🟥" : "📦",
    difficulty: isHard ? "hard" : "normal",
    lat: pos.lat,
    lng: pos.lng,
    spawnedAt: now,
    expiresAt: now + AIRDROP_LIFESPAN_MS,
    isTest: false,
    isAirdrop: true,
  };
  scheduleNextAirdrop(now);
  deps?.showToast?.(
    `${activeAirdrop.icon} 附近 ${Math.round(dist)}m 出現${activeAirdrop.name}！（限時 15 分鐘）`,
    3000
  );
  deps?.onSitesUpdated?.();
  return activeAirdrop;
}

function scheduleNextAirdrop(now) {
  const span = AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS;
  nextAirdropAt = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * span;
}

export function removeActiveAirdrop() {
  if (!activeAirdrop) return;
  activeAirdrop = null;
  deps?.onSitesUpdated?.();
}

export function stepAirdropSpawner(lat, lng, inDungeon = false, now = nowMs()) {
  if (!inDungeon) checkDungeonRotation(now);
  if (activeAirdrop && !inDungeon && now >= activeAirdrop.expiresAt) {
    activeAirdrop = null;
    deps?.showToast?.("📦 附近的空投補給已逾時消失", 2000);
    deps?.onSitesUpdated?.();
  }
  if (!activeAirdrop && !inDungeon && nextAirdropAt > 0 && now >= nextAirdropAt) {
    spawnAirdropNow(lat, lng);
  }
}

export function getAllDungeonSites() {
  const list = [...parkSites];
  if (testSite) list.unshift(testSite);
  if (activeAirdrop) list.unshift(activeAirdrop);
  return list;
}

export function getSiteById(siteId) {
  if (!siteId) return null;
  if (testSite && testSite.id === siteId) return testSite;
  if (activeAirdrop && activeAirdrop.id === siteId) return activeAirdrop;
  return parkSites.find((s) => s.id === siteId) || null;
}

export function getActiveAirdrop() {
  return activeAirdrop;
}

export function getSlotData(siteId) {
  if (!siteId) return null;
  if (siteId === "test_site_local") return localTestSlots.get(siteId) || null;
  return slotMap.get(siteId) || null;
}

// ── 3. Firestore 場地獨佔鎖、共鬥狀態監聽與同步 ──

export function attachDungeonSlotListener(db, fb) {
  detachDungeonSlotListener();
  if (!db || !fb) return;
  try {
    const { collection, query, where, onSnapshot } = fb;
    const cutoff = nowMs() - DUNGEON_HELL_COOLDOWN_MS - 60000;
    const q = query(collection(db, "dungeon_slots"), where("updatedAt", ">=", cutoff));
    slotUnsub = onSnapshot(q, (snap) => {
      snap.docChanges().forEach((chg) => {
        const sid = chg.doc.id;
        if (chg.type === "removed") {
          slotMap.delete(sid);
          deps?.onSlotUpdated?.(sid, null);
        } else {
          const data = chg.doc.data();
          slotMap.set(sid, data);
          deps?.onSlotUpdated?.(sid, data);
        }
      });
      deps?.onSitesUpdated?.();
    }, () => {});
  } catch (_) {}
}

export function detachDungeonSlotListener() {
  if (slotUnsub) {
    try { slotUnsub(); } catch (_) {}
    slotUnsub = null;
  }
  slotMap.clear();
}

export function getSiteStatus(site, state, now = nowMs()) {
  if (!site) return { status: "idle", cooldownLeftMs: 0, expiresLeftMs: 0, slot: null, isMine: false };
  if (site.isAirdrop) {
    return {
      status: "idle",
      cooldownLeftMs: 0,
      expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now),
      slot: null,
      isMine: false,
    };
  }
  if (site.isTest) {
    const tSlot = localTestSlots.get(site.id);
    if (tSlot && tSlot.status === "active" && (tSlot.expiresAt || 0) > now) {
      return {
        status: "active",
        cooldownLeftMs: 0,
        expiresLeftMs: tSlot.expiresAt - now,
        slot: tSlot,
        isMine: true,
        ownerLabel: tSlot.partyCode ? `[${tSlot.partyCode}]` : (tSlot.ownerName || "測試中"),
      };
    }
    return { status: "idle", cooldownLeftMs: 0, expiresLeftMs: 0, slot: null, isMine: false };
  }

  const slot = slotMap.get(site.id);
  if (!slot) {
    return { status: "idle", cooldownLeftMs: 0, expiresLeftMs: 0, slot: null, isMine: false };
  }
  const isMine = Boolean(
    state?.uid && (
      slot.ownerUid === state.uid ||
      (state.partyKey && slot.partyKey && slot.partyKey === state.partyKey)
    )
  );
  if (slot.status === "active" && (slot.expiresAt || 0) > now) {
    return {
      status: "active",
      cooldownLeftMs: 0,
      expiresLeftMs: slot.expiresAt - now,
      slot,
      isMine,
      ownerLabel: slot.partyCode ? `[${slot.partyCode}]` : (slot.ownerName || "其他玩家"),
    };
  }
  if ((slot.cooldownUntil || 0) > now) {
    return {
      status: "cooldown",
      cooldownLeftMs: slot.cooldownUntil - now,
      expiresLeftMs: 0,
      slot,
      isMine,
    };
  }
  return { status: "idle", cooldownLeftMs: 0, expiresLeftMs: 0, slot, isMine: false };
}

export function canJoinActiveSlot(site, state, now = nowMs()) {
  if (!site || site.isTest || site.isAirdrop) {
    return { hasTeamSlot: false, ok: false, error: "" };
  }
  const slot = slotMap.get(site.id);
  if (!slot || slot.status !== "active" || (slot.expiresAt || 0) <= now) {
    return { hasTeamSlot: false, ok: false, error: "" };
  }
  const sameParty = Boolean(state?.partyKey && slot.partyKey && slot.partyKey === state.partyKey);
  if (!sameParty || slot.ownerUid === state?.uid) {
    return { hasTeamSlot: false, ok: false, error: "" };
  }
  if (now < (state.deadUntil || 0)) {
    return { hasTeamSlot: true, ok: false, slot, error: "陣亡期間無法加入共鬥。" };
  }
  if (now < (state.shieldLockUntil || 0)) {
    const left = deps?.fmtMMSS ? deps.fmtMMSS(state.shieldLockUntil - now) : "";
    return { hasTeamSlot: true, ok: false, slot, error: `PvP 交戰鎖定中，無法加入共鬥（剩 ${left}）。` };
  }
  if (state.shieldOn) {
    return { hasTeamSlot: true, ok: false, slot, error: "請先關閉保護裝置再加入共鬥。" };
  }
  const dist = deps?.distMeters ? deps.distMeters(state.lat, state.lng, site.lat, site.lng) : 0;
  if (dist > SITE_TRIGGER_M) {
    return { hasTeamSlot: true, ok: false, slot, error: `距離太遠（${Math.round(dist)}m），請走近至 ${SITE_TRIGGER_M}m 內加入。` };
  }
  return { hasTeamSlot: true, ok: true, slot, error: "" };
}

export async function tryClaimSiteSlot(db, fb, site, modeId, difficulty, useKey, state) {
  const now = nowMs();
  if (!site) return { ok: false, error: "找不到該副本據點。" };

  const variant = getSiteVariant(site, now);
  const finalMode = variant.modeId || modeId;
  const finalDiff = variant.difficulty || difficulty;
  const keyMeta = getRequiredKeyMeta(finalDiff);
  const ownedKeyCount = Number(state.inv?.[keyMeta.keyId] || 0);
  const runId = `run_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  if (now < (state.deadUntil || 0)) return { ok: false, error: "陣亡期間無法開啟副本。" };
  if (now < (state.shieldLockUntil || 0)) {
    const left = deps?.fmtMMSS ? deps.fmtMMSS(state.shieldLockUntil - now) : "";
    return { ok: false, error: `PvP 交戰鎖定中，無法進入副本（剩 ${left}）。` };
  }
  if (state.shieldOn) return { ok: false, error: "請先關閉保護裝置再進入副本。" };

  const dist = deps?.distMeters ? deps.distMeters(state.lat, state.lng, site.lat, site.lng) : 0;
  const maxDist = site.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
  if (!site.isTest && dist > maxDist) {
    return { ok: false, error: `距離太遠（${Math.round(dist)}m），請走近至 ${maxDist}m 內再開啟。` };
  }

  if (site.isAirdrop) {
    if (now >= (site.expiresAt || 0)) {
      removeActiveAirdrop();
      return { ok: false, error: "此空投已逾時消失。" };
    }
    return { ok: true, runId, consumedKey: false, consumedKeyId: "", prevCooldownUntil: 0, variant };
  }

  const newSlotPayload = {
    siteId: site.id,
    siteName: site.name,
    runId,
    ownerUid: state.uid,
    ownerName: state.codename,
    partyKey: state.partyKey || "",
    partyCode: state.partyCode || "",
    mode: finalMode,
    difficulty: finalDiff,
    variantId: variant.id,
    status: "active",
    wave: 1,
    maxWaves: DUNGEON_MODES[finalMode]?.waves || 1,
    teamCount: 1,
    participants: [state.uid],
    mobs: [],
    wipeDeadline: 0,
    wipePausedBy: "",
    clearedRunId: "",
    failedRunId: "",
    startedAt: now,
    expiresAt: now + SLOT_EXPIRE_MS,
    cooldownUntil: 0,
    updatedAt: now,
  };

  if (site.isTest) {
    localTestSlots.set(site.id, newSlotPayload);
    deps?.onSitesUpdated?.();
    return { ok: true, runId, consumedKey: false, consumedKeyId: "", prevCooldownUntil: 0, variant };
  }

  if (!db || !fb) return { ok: false, error: "尚未連線至伺服器。" };
  const ref = fb.doc(db, "dungeon_slots", site.id);

  try {
    let consumedKey = false;
    let prevCooldownUntil = 0;

    if (typeof fb.runTransaction === "function") {
      await fb.runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists()) {
          const d = snap.data();
          const isActive = d.status === "active" && (d.expiresAt || 0) > now;
          if (isActive && d.ownerUid !== state.uid) {
            const who = d.partyCode ? `小隊 [${d.partyCode}]` : (d.ownerName || "其他玩家");
            throw new Error(`此場地目前由 ${who} 挑戰中，同一場地限 1 隊遊玩。`);
          }
          const inCd = (d.cooldownUntil || 0) > now;
          if (inCd) {
            if (!useKey) {
              const left = deps?.fmtMMSS ? deps.fmtMMSS(d.cooldownUntil - now) : `${keyMeta.cdHours} 小時內`;
              throw new Error(`此場地冷卻中（剩 ${left}），可使用 ${keyMeta.icon} ${keyMeta.name}立即跳過。`);
            }
            if (ownedKeyCount <= 0) {
              throw new Error(`沒有${keyMeta.name}（請至遊戲幣商店以 ${keyMeta.price} 幣購買）。`);
            }
            consumedKey = true;
            prevCooldownUntil = d.cooldownUntil;
          }
        }
        tx.set(ref, newSlotPayload);
      });
    } else {
      const snap = await fb.getDoc(ref);
      if (snap.exists()) {
        const d = snap.data();
        if (d.status === "active" && (d.expiresAt || 0) > now && d.ownerUid !== state.uid) {
          return { ok: false, error: "此場地已有其他隊伍挑戰中。" };
        }
        if ((d.cooldownUntil || 0) > now) {
          if (!useKey) return { ok: false, error: `此場地冷卻中，請使用 ${keyMeta.icon} ${keyMeta.name}跳過。` };
          if (ownedKeyCount <= 0) return { ok: false, error: `沒有${keyMeta.name}。` };
          consumedKey = true;
          prevCooldownUntil = d.cooldownUntil;
        }
      }
      await fb.setDoc(ref, newSlotPayload);
    }

    slotMap.set(site.id, newSlotPayload);
    deps?.onSitesUpdated?.();
    return {
      ok: true,
      runId,
      consumedKey,
      consumedKeyId: consumedKey ? keyMeta.keyId : "",
      prevCooldownUntil,
      variant,
    };
  } catch (err) {
    return { ok: false, error: err?.message || "場地佔用失敗，請稍後再試。" };
  }
}

export async function syncHostSlotState(db, fb, site, patch) {
  if (!site || site.isTest || site.isAirdrop || !db || !fb) return;
  const now = nowMs();
  const payload = {
    ...patch,
    updatedAt: now,
    expiresAt: now + SLOT_EXPIRE_MS,
  };
  try {
    await fb.setDoc(fb.doc(db, "dungeon_slots", site.id), payload, { merge: true });
    const prev = slotMap.get(site.id) || {};
    slotMap.set(site.id, { ...prev, ...payload });
  } catch (_) {}
}

export async function releaseSiteSlot(db, fb, site, state, cleared, prevCooldownUntil = 0, difficulty = null, extra = null) {
  if (!site || site.isAirdrop) return;
  if (site.isTest) {
    localTestSlots.delete(site.id);
    deps?.onSitesUpdated?.();
    return;
  }

  const now = nowMs();
  const resolvedDiff = difficulty || getSiteVariant(site, now).difficulty;
  let nextCooldown = 0;
  if (cleared) {
    nextCooldown = now + getSiteCooldownMs(resolvedDiff);
  } else if (extra?.failedPenalty) {
    nextCooldown = Math.max(prevCooldownUntil || 0, now + getFailCooldownMs(resolvedDiff));
  } else if (prevCooldownUntil > now) {
    nextCooldown = prevCooldownUntil;
  }

  const payload = {
    siteId: site.id,
    siteName: site.name,
    ownerUid: state.uid,
    ownerName: state.codename,
    partyKey: state.partyKey || "",
    partyCode: state.partyCode || "",
    difficulty: resolvedDiff,
    status: nextCooldown > now ? "cooldown" : "idle",
    mobs: [],
    wipeDeadline: 0,
    wipePausedBy: "",
    expiresAt: 0,
    cooldownUntil: nextCooldown,
    updatedAt: now,
  };

  if (cleared && extra?.runId) {
    payload.clearedRunId = extra.runId;
    payload.clearedAt = now;
    payload.failedRunId = "";
    payload.participants = Array.isArray(extra.participants) ? extra.participants : [state.uid];
    payload.leaderUid = extra.leaderUid || state.uid;
  } else if (!cleared && extra?.runId) {
    payload.failedRunId = extra.runId;
    payload.failedAt = now;
    payload.failReason = extra.failReason || "";
  }

  if (!db || !fb) return;
  try {
    await fb.setDoc(fb.doc(db, "dungeon_slots", site.id), payload, { merge: true });
    const prev = slotMap.get(site.id) || {};
    slotMap.set(site.id, { ...prev, ...payload });
    deps?.onSitesUpdated?.();
  } catch (_) {}
}

// ── 4. 戰術地圖圖釘轉換 ──

function fmtCooldownShort(ms) {
  const totalMin = Math.max(1, Math.ceil(ms / 60000));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m`;
}

export function buildDungeonMapMarkers(state, onSelectSite, now = nowMs()) {
  const items = [];
  for (const site of getAllDungeonSites()) {
    const dist = deps?.distMeters ? Math.round(deps.distMeters(state.lat, state.lng, site.lat, site.lng)) : 0;

    if (site.isAirdrop) {
      const remMin = Math.max(1, Math.ceil(((site.expiresAt || 0) - now) / 60000));
      const isHard = site.difficulty === "hard";
      items.push({
        id: site.id,
        lat: site.lat,
        lng: site.lng,
        radiusM: 22,
        color: isHard ? SITE_COLORS.airdropHard : SITE_COLORS.airdropNormal,
        label: `${site.icon} ${site.name} (${remMin}m) · ${dist}m`,
        onClick: () => onSelectSite?.(site),
      });
      continue;
    }

    const v = getSiteVariant(site, now);
    const st = getSiteStatus(site, state, now);
    let color = v.color;
    let strokeColor = v.strokeColor || "#ffffff";
    let tag = site.isTest ? "免冷卻·測試" : "可挑戰";

    if (st.status === "active") {
      strokeColor = st.isMine ? SITE_COLORS.activeSelf : SITE_COLORS.active;
      if (st.isMine) {
        tag = st.slot?.ownerUid && st.slot.ownerUid !== state?.uid
          ? "👥 隊友挑戰中（可加入）"
          : "我方進行中";
      } else {
        tag = `🔒 ${st.ownerLabel} 挑戰中`;
      }
    } else if (st.status === "cooldown") {
      color = SITE_COLORS.cooldown;
      strokeColor = "#cbd5e1";
      tag = `⏳ 冷卻 ${fmtCooldownShort(st.cooldownLeftMs)}`;
    }

    const prefix = site.isTest ? "🧪 " : `${v.icon} `;
    items.push({
      id: site.id,
      lat: site.lat,
      lng: site.lng,
      radiusM: site.isTest ? 20 : SITE_TRIGGER_M,
      color,
      strokeColor,
      isHell: v.difficulty === "hell",
      label: `${prefix}${site.name} [${v.shortTag}] · ${tag} · ${dist}m`,
      onClick: () => onSelectSite?.(site),
    });
  }
  return items;
}

// ── 5. 怪物難度縮放、8 兵種戰術 AI、醫護補血、四方向同步與波次生成 ──

export function scaleMobHp(baseHp, teamCount = 1) {
  const n = Math.max(1, Number(teamCount || 1));
  return Math.round(baseHp * (1 + 0.6 * (n - 1)));
}

export function rescaleMobsForTeamCount(mobs, oldCount, newCount) {
  const oldN = Math.max(1, Number(oldCount || 1));
  const newN = Math.max(1, Number(newCount || 1));
  if (newN <= oldN || !Array.isArray(mobs)) return false;
  const mult = (1 + 0.6 * (newN - 1)) / (1 + 0.6 * (oldN - 1));
  mobs.forEach((m) => {
    if (!m || m.hp <= 0) return;
    const nextMaxHp = Math.round(m.maxHp * mult);
    const addHp = Math.max(0, nextMaxHp - m.maxHp);
    m.maxHp = nextMaxHp;
    m.hp = Math.min(nextMaxHp, m.hp + addHp);
    if (m.maxArmor > 0) {
      const nextMaxAr = Math.round(m.maxArmor * mult);
      const addAr = Math.max(0, nextMaxAr - m.maxArmor);
      m.maxArmor = nextMaxAr;
      if (m.armor > 0) m.armor = Math.min(nextMaxAr, m.armor + addAr);
    }
  });
  return true;
}

export function recordMobAggro(mob, attackerUid, now = nowMs()) {
  if (!mob || !attackerUid) return;
  mob.aggroUid = attackerUid;
  mob.aggroUntil = now + 5500;
}

export function selectMobTarget(mob, aliveTargets, now = nowMs()) {
  if (!Array.isArray(aliveTargets) || aliveTargets.length === 0) return null;
  let nearest = aliveTargets[0];
  let nearestDist = deps.distMeters(mob.lat, mob.lng, nearest.lat, nearest.lng);
  let aggroTgt = null;
  let aggroDist = Infinity;

  for (let i = 0; i < aliveTargets.length; i++) {
    const t = aliveTargets[i];
    const d = deps.distMeters(mob.lat, mob.lng, t.lat, t.lng);
    if (d < nearestDist) {
      nearestDist = d;
      nearest = t;
    }
    if (mob.aggroUid && t.uid === mob.aggroUid && now < (mob.aggroUntil || 0)) {
      aggroTgt = t;
      aggroDist = d;
    }
  }

  const chosen = (aggroTgt && aggroDist <= nearestDist + 22)
    ? { target: aggroTgt, dist: aggroDist }
    : { target: nearest, dist: nearestDist };

  // 鎖定目標時同步更新怪物羅盤朝向（包含 Boss 蓄力與射手蹲下瞄準）
  mob.facing = Math.round(calcBearing(mob.lat, mob.lng, chosen.target.lat, chosen.target.lng));
  return chosen;
}

// 戰地醫護兵補血邏輯（隊長端每幀檢查，每 5.2 秒替 28m 內最殘血友軍回血）
export function stepMedicHeal(mob, allMobs, now = nowMs()) {
  if (!mob || mob.kind !== "medic" || mob.hp <= 0) return null;
  if (now < (mob.stunUntil || 0) || now < (mob.nextHealAt || 0)) return null;
  if (!Array.isArray(allMobs) || !deps?.distMeters) return null;

  let best = null;
  let bestRatio = 0.96;
  for (let i = 0; i < allMobs.length; i++) {
    const ally = allMobs[i];
    if (!ally || ally.hp <= 0 || ally.hp >= ally.maxHp) continue;
    const d = deps.distMeters(mob.lat, mob.lng, ally.lat, ally.lng);
    if (d > 28) continue;
    const ratio = ally.hp / Math.max(1, ally.maxHp);
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = ally;
    }
  }

  mob.nextHealAt = now + 5200;
  if (!best) return null;

  const healAmt = Math.min(180, Math.max(35, Math.round(best.maxHp * 0.16)));
  const before = best.hp;
  best.hp = Math.min(best.maxHp, best.hp + healAmt);
  mob.healFxUntil = now + 950;
  return { healed: true, targetName: best.name, amount: best.hp - before };
}

// 8 兵種差異化戰術走位（射手蹲下瞄準停步／擲彈兵蓄力停步／霰彈蛇行／無人機繞飛）
export function stepMobMovement(mob, tgt, dist, site, now, dt) {
  if (!mob || !tgt || !site || !deps?.offsetLatLng || !deps?.distMeters) return;

  const br = calcBearing(mob.lat, mob.lng, tgt.lat, tgt.lng);
  mob.facing = Math.round(br);

  const timeToAtk = (mob.nextAttackAt && mob.nextAttackAt > now) ? (mob.nextAttackAt - now) : Infinity;

  // 步槍兵、狙擊手蹲下瞄準期間停步穩槍；擲彈兵舉手蓄力投擲期間定點站穩
  if (mob.kind === "shooter" && dist <= mob.range && timeToAtk < 850) return;
  if (mob.kind === "sniper" && dist <= mob.range && timeToAtk < 1200) return;
  if (mob.kind === "grenadier" && dist <= mob.range && timeToAtk < 950) return;

  const enraged = Boolean(mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35);

  const flipInterval = mob.kind === "shotgun" ? 1400 : (mob.kind === "drone" ? 2100 : 3200);
  if (!mob.nextStrafeFlipAt || now >= mob.nextStrafeFlipAt) {
    mob.strafeDir = (mob.strafeDir || 1) * -1;
    mob.nextStrafeFlipAt = now + flipInterval + Math.random() * 1200;
  }

  let moveSpeed = mob.speed || 0;
  let moveBearing = br;
  let stepDist = 0;

  if (mob.kind === "rusher") {
    if (dist > 11 && dist <= 26 && now >= (mob.nextDashAt || 0)) {
      mob.dashUntil = now + 1800;
      mob.nextDashAt = now + 6200;
    }
    const dashing = now < (mob.dashUntil || 0);
    if (dist > mob.stopDist) {
      moveSpeed = mob.speed * (dashing ? 1.9 : 1);
      moveBearing = (br + (dashing ? (mob.strafeDir || 1) * 16 : 0) + 360) % 360;
      stepDist = Math.min(dist - mob.stopDist, moveSpeed * dt);
    }
  } else if (mob.kind === "shotgun") {
    if (dist > mob.stopDist) {
      moveBearing = (br + (mob.strafeDir || 1) * 34 + 360) % 360;
      stepDist = Math.min(dist - mob.stopDist, moveSpeed * dt);
    } else {
      moveBearing = (br + (mob.strafeDir || 1) * 85 + 360) % 360;
      stepDist = moveSpeed * 0.55 * dt;
    }
  } else if (mob.kind === "drone") {
    if (dist < 14) {
      moveBearing = (br + 150 * (mob.strafeDir || 1) + 360) % 360;
      stepDist = moveSpeed * dt;
    } else if (dist > 26) {
      moveBearing = (br + (mob.strafeDir || 1) * 28 + 360) % 360;
      stepDist = moveSpeed * dt;
    } else {
      moveBearing = (br + (mob.strafeDir || 1) * 88 + 360) % 360;
      stepDist = moveSpeed * 0.92 * dt;
    }
  } else if (mob.kind === "shooter" || mob.kind === "sniper" || mob.kind === "medic" || mob.kind === "grenadier") {
    const retreatDist = mob.retreatDist || 18;
    if (dist < retreatDist) {
      moveBearing = (br + 180 + (mob.strafeDir || 1) * 20 + 360) % 360;
      stepDist = moveSpeed * 0.92 * dt;
    } else if (dist > mob.stopDist) {
      moveBearing = br;
      stepDist = Math.min(dist - mob.stopDist, moveSpeed * dt);
    } else {
      moveBearing = (br + (mob.strafeDir || 1) * 90 + 360) % 360;
      stepDist = moveSpeed * 0.45 * dt;
    }
  } else if (mob.kind === "shield") {
    if (dist > mob.stopDist) {
      moveSpeed = mob.speed * ((mob.armor || 0) <= 0 ? 1.25 : 1);
      stepDist = Math.min(dist - mob.stopDist, moveSpeed * dt);
    }
  } else if (mob.isBoss) {
    const spd = mob.speed * (enraged ? 1.35 : 1);
    if (dist > mob.stopDist) {
      stepDist = Math.min(dist - mob.stopDist, spd * dt);
    } else {
      moveBearing = (br + (mob.strafeDir || 1) * 85 + 360) % 360;
      stepDist = spd * 0.38 * dt;
    }
  } else if (moveSpeed > 0 && dist > mob.stopDist) {
    stepDist = Math.min(dist - mob.stopDist, moveSpeed * dt);
  }

  if (stepDist <= 0) return;
  const nextPos = deps.offsetLatLng(mob.lat, mob.lng, stepDist, moveBearing);
  const curSiteDist = deps.distMeters(site.lat, site.lng, mob.lat, mob.lng);
  const nextSiteDist = deps.distMeters(site.lat, site.lng, nextPos.lat, nextPos.lng);
  if (nextSiteDist <= MOB_LEASH_M || nextSiteDist < curSiteDist) {
    mob.lat = nextPos.lat;
    mob.lng = nextPos.lng;
    mob.dispLat = mob.lat;
    mob.dispLng = mob.lng;
  }
}

// 精簡序列化怪物陣列（搭便車同步朝向 fa 與各狀態，零額外 Firestore 寫入）
export function serializeMobs(mobs = []) {
  return mobs
    .filter((m) => m && m.hp > 0)
    .map((m) => ({
      id: m.id,
      k: m.kind,
      n: m.name,
      b: m.isBoss ? 1 : 0,
      z: m.isZombie ? 1 : 0,
      hp: Math.round(m.hp),
      mhp: Math.round(m.maxHp),
      ar: Math.round(m.armor || 0),
      mar: Math.round(m.maxArmor || 0),
      lat: roundCoord(m.lat),
      lng: roundCoord(m.lng),
      f: m.floor || 1,
      fa: Math.round(m.facing || 0),
      ce: m.chargeEndAt || 0,
      su: m.stunUntil || 0,
      na: m.nextAttackAt || 0,
      du: m.dashUntil || 0,
      hf: m.healFxUntil || 0,
      eg: m.enraged ? 1 : 0,
    }));
}

export function deserializeMobs(rawList = [], prevMobs = []) {
  const prevById = new Map();
  (prevMobs || []).forEach((m) => { if (m?.id) prevById.set(m.id, m); });
  return (rawList || []).map((r) => {
    const prev = prevById.get(r.id);
    return {
      id: r.id,
      kind: r.k || "rusher",
      name: r.n || "敵兵",
      isBoss: Boolean(r.b),
      isZombie: Boolean(r.z),
      hp: Number(r.hp || 0),
      maxHp: Math.max(1, Number(r.mhp || r.hp || 1)),
      armor: Number(r.ar || 0),
      maxArmor: Number(r.mar || 0),
      lat: Number(r.lat || 0),
      lng: Number(r.lng || 0),
      dispLat: prev ? (prev.dispLat ?? prev.lat) : Number(r.lat || 0),
      dispLng: prev ? (prev.dispLng ?? prev.lng) : Number(r.lng || 0),
      floor: Number(r.f || 1),
      facing: typeof r.fa === "number" ? r.fa : (prev?.facing ?? null),
      chargeEndAt: Number(r.ce || 0),
      stunUntil: Number(r.su || 0),
      nextAttackAt: Number(r.na || 0),
      dashUntil: Number(r.du || 0),
      healFxUntil: Number(r.hf || 0),
      enraged: Boolean(r.eg),
    };
  });
}

function makeMob(spec, idx, centerLat, centerLng, teamCount, difficulty, floor, now) {
  const bear = spec.bear ?? Math.random() * 360;
  const dist = spec.dist ?? (18 + Math.random() * 14);
  const pos = deps?.offsetLatLng
    ? deps.offsetLatLng(centerLat, centerLng, dist, bear)
    : { lat: centerLat, lng: centerLng };
  const dmgMult = difficulty === "hell" ? 1.8 : (difficulty === "hard" ? 1.4 : 1);
  const hp = scaleMobHp(spec.hp, teamCount);
  const armor = spec.armor ? scaleMobHp(spec.armor, teamCount) : 0;

  return {
    id: `mob_${now.toString(36)}_${idx}_${Math.floor(Math.random() * 999)}`,
    kind: spec.kind,
    name: spec.name,
    isBoss: Boolean(spec.isBoss),
    isZombie: Boolean(spec.isZombie),
    hp,
    maxHp: hp,
    armor,
    maxArmor: armor,
    dmg: Math.round(spec.dmg * dmgMult),
    ultDmg: spec.ultDmg ? Math.round(spec.ultDmg) : 0,
    splashM: spec.splashM || 0,
    range: spec.range,
    stopDist: spec.stopDist,
    retreatDist: spec.retreatDist || 0,
    speed: spec.speed,
    attackMs: spec.attackMs,
    nextAttackAt: now + 1800 + Math.random() * 1400,
    nextHealAt: spec.kind === "medic" ? now + 3800 + Math.random() * 1200 : 0,
    healFxUntil: 0,
    dashUntil: 0,
    nextDashAt: now + 2600 + Math.random() * 2200,
    strafeDir: Math.random() > 0.5 ? 1 : -1,
    nextStrafeFlipAt: now + 2000 + Math.random() * 1800,
    aggroUid: "",
    aggroUntil: 0,
    facing: Math.round((bear + 180) % 360),
    enraged: false,
    warnAt: 0,
    chargeEndAt: 0,
    nextUltAt: spec.isBoss ? now + 14000 : 0,
    stunUntil: 0,
    summonMarks: spec.summonMarks ? [...spec.summonMarks] : [],
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    floor: floor || 1,
  };
}

export function buildWaveMobs(modeId, difficulty, waveNum, centerLat, centerLng, teamCount = 1, floor = 1, now = nowMs()) {
  const isHard = difficulty === "hard";
  const isHell = difficulty === "hell";
  const rusherSpeed = isHell ? 1.1 : (isHard ? 1.0 : 0.9);
  const specs = [];

  const rusher = (hp, name = "突擊兵") => ({
    kind: "rusher", name, hp, armor: 0, dmg: 8, range: 16, stopDist: 9, speed: rusherSpeed, attackMs: 1200, dist: 18 + Math.random() * 12,
  });
  const shooter = (hp, name = "步槍兵") => ({
    kind: "shooter", name, hp, armor: 0, dmg: 12, range: 95, stopDist: 34, retreatDist: 18, speed: 0.75, attackMs: 2600, dist: 24 + Math.random() * 10,
  });
  const shield = (hp, armor, name = "重裝盾兵") => ({
    kind: "shield", name, hp, armor, dmg: 11, range: 24, stopDist: 12, speed: 0.65, attackMs: 1800, dist: 18 + Math.random() * 10,
  });
  const sniper = (hp, name = "遠程狙擊手") => ({
    kind: "sniper", name, hp, armor: 0, dmg: 24, range: 135, stopDist: 44, retreatDist: 26, speed: 0.7, attackMs: 3900, dist: 29 + Math.random() * 6,
  });
  const medic = (hp, name = "戰地醫護兵") => ({
    kind: "medic", name, hp, armor: 0, dmg: 7, range: 60, stopDist: 30, retreatDist: 20, speed: 0.85, attackMs: 2500, dist: 24 + Math.random() * 8,
  });
  const shotgun = (hp, name = "霰彈破門手") => ({
    kind: "shotgun", name, hp, armor: 0, dmg: 18, range: 15, stopDist: 10, speed: rusherSpeed * 1.12, attackMs: 1650, dist: 17 + Math.random() * 10,
  });
  const grenadier = (hp, name = "擲彈兵") => ({
    kind: "grenadier", name, hp, armor: 0, dmg: 17, splashM: 9, range: 44, stopDist: 28, retreatDist: 16, speed: 0.72, attackMs: 3500, dist: 23 + Math.random() * 8,
  });
  const drone = (hp, name = "攻擊無人機") => ({
    kind: "drone", name, hp, armor: 0, dmg: 6, range: 48, stopDist: 20, speed: 2.1, attackMs: 1150, dist: 18 + Math.random() * 10,
  });

  if (modeId === "airdrop") {
    if (!isHard) {
      specs.push(rusher(150), shotgun(170), shooter(140), drone(95));
    } else {
      specs.push(shotgun(250), shooter(210), sniper(190), grenadier(220), medic(200), shield(220, 150));
    }
  } else if (modeId === "tower") {
    if (!isHard) {
      if (waveNum === 1) specs.push(rusher(170), shotgun(185), shooter(160), grenadier(175));
      else if (waveNum === 2) specs.push(drone(100), shooter(160), sniper(150), medic(170), rusher(170));
      else specs.push(shield(240, 160), shotgun(195), grenadier(185), medic(180), drone(110));
    } else {
      if (waveNum === 1) specs.push(rusher(230), shotgun(250), shooter(210), grenadier(230), drone(135));
      else if (waveNum === 2) specs.push(shield(260, 180), sniper(210), shooter(210), medic(220), drone(140), shotgun(260));
      else specs.push(shield(280, 200), sniper(230), grenadier(250), medic(240), drone(150), shotgun(300, "菁英破門手"));
    }
  } else if (modeId === "boss") {
    if (isHell) {
      specs.push({
        kind: "boss",
        name: "重裝指揮官 (地獄)",
        isBoss: true,
        hp: 3000,
        armor: 1000,
        dmg: 14,
        ultDmg: 95,
        range: 90,
        stopDist: 26,
        speed: 0.6,
        attackMs: 2100,
        dist: 26,
        summonMarks: [0.75, 0.5, 0.25],
      });
    } else {
      specs.push({
        kind: "boss",
        name: isHard ? "重裝指揮官 (困難)" : "重裝指揮官",
        isBoss: true,
        hp: isHard ? 2000 : 1200,
        armor: isHard ? 700 : 400,
        dmg: 14,
        ultDmg: isHard ? 70 : 45,
        range: 85,
        stopDist: 26,
        speed: 0.55,
        attackMs: 2300,
        dist: 26,
        summonMarks: isHard ? [0.65, 0.3] : [0.5],
      });
    }
  }

  const baseAngle = Math.random() * 360;
  return specs.map((sp, i) => {
    sp.bear = (baseAngle + (360 / Math.max(1, specs.length)) * i + (Math.random() * 24 - 12) + 360) % 360;
    return makeMob(sp, i, centerLat, centerLng, teamCount, difficulty, floor, now);
  });
}

export function buildBossSummonMobs(difficulty, centerLat, centerLng, teamCount = 1, floor = 1, now = nowMs()) {
  let specs;
  if (difficulty === "hell") {
    specs = [
      { kind: "shield", name: "地獄護衛盾", hp: 280, armor: 200, dmg: 11, range: 24, stopDist: 12, speed: 0.65, attackMs: 1700, dist: 16 },
      { kind: "shotgun", name: "地獄破門手", hp: 270, armor: 0, dmg: 18, range: 15, stopDist: 10, speed: 1.2, attackMs: 1550, dist: 14 },
      { kind: "grenadier", name: "地獄擲彈兵", hp: 250, armor: 0, dmg: 18, splashM: 9, range: 44, stopDist: 28, retreatDist: 16, speed: 0.75, attackMs: 3200, dist: 22 },
      { kind: "medic", name: "地獄醫護兵", hp: 240, armor: 0, dmg: 8, range: 60, stopDist: 30, retreatDist: 20, speed: 0.85, attackMs: 2400, dist: 24 },
      { kind: "drone", name: "地獄無人機", hp: 145, armor: 0, dmg: 7, range: 48, stopDist: 20, speed: 2.2, attackMs: 1100, dist: 18 },
    ];
  } else if (difficulty === "hard") {
    specs = [
      { kind: "shield", name: "首領護衛盾", hp: 220, armor: 150, dmg: 10, range: 24, stopDist: 12, speed: 0.65, attackMs: 1800, dist: 16 },
      { kind: "grenadier", name: "首領擲彈兵", hp: 210, armor: 0, dmg: 16, splashM: 9, range: 44, stopDist: 28, retreatDist: 16, speed: 0.72, attackMs: 3400, dist: 22 },
      { kind: "medic", name: "首領醫護兵", hp: 200, armor: 0, dmg: 7, range: 60, stopDist: 30, retreatDist: 20, speed: 0.85, attackMs: 2500, dist: 24 },
      { kind: "drone", name: "護衛無人機", hp: 125, armor: 0, dmg: 6, range: 48, stopDist: 20, speed: 2.1, attackMs: 1150, dist: 18 },
    ];
  } else {
    specs = [
      { kind: "shotgun", name: "首領破門手", hp: 160, armor: 0, dmg: 15, range: 15, stopDist: 10, speed: 1.0, attackMs: 1700, dist: 15 },
      { kind: "grenadier", name: "首領擲彈兵", hp: 150, armor: 0, dmg: 14, splashM: 9, range: 42, stopDist: 26, retreatDist: 16, speed: 0.72, attackMs: 3600, dist: 22 },
      { kind: "sniper", name: "首領狙擊手", hp: 140, armor: 0, dmg: 20, range: 120, stopDist: 42, retreatDist: 24, speed: 0.7, attackMs: 4000, dist: 28 },
    ];
  }
  const baseAngle = Math.random() * 360;
  return specs.map((sp, i) => {
    sp.bear = (baseAngle + (360 / specs.length) * i) % 360;
    return makeMob(sp, i, centerLat, centerLng, teamCount, difficulty, floor, now);
  });
}

export function rollRandomDropItems(minCount, maxCount) {
  if (maxCount <= 0) return [];
  const count = minCount + Math.floor(Math.random() * (maxCount - minCount + 1));
  const totalW = DROP_ITEM_POOL.reduce((s, it) => s + it.weight, 0);
  const picked = [];
  for (let i = 0; i < count; i++) {
    let r = Math.random() * totalW;
    for (const it of DROP_ITEM_POOL) {
      r -= it.weight;
      if (r <= 0) {
        picked.push(it);
        break;
      }
    }
  }
  return picked;
}

export function getModeReward(modeId, difficulty, isLeader = true) {
  const mode = DUNGEON_MODES[modeId];
  if (!mode) return { coins: 0, pts: 0, dropMin: 0, dropMax: 0 };
  const r = mode.rewards[difficulty] || mode.rewards.normal;
  return {
    coins: r.coins,
    pts: isLeader ? r.leaderPts : r.memberPts,
    dropMin: r.dropMin,
    dropMax: r.dropMax,
  };
}
