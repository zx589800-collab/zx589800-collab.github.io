// ==========================================================
// GLOBAL AR HUNT V9.0 - Extraction Dungeon, Armored Vehicles, NPCs & Event Scheduler
// 完整保留 v8.7.8 3D 三種副本/空投/測試快照/8兵種AI + 整合 V9.0 雙層裝甲車/4種NPC/EVENT_SCHEDULES
// ==========================================================
import { clamp, normDeg, diffDeg, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=8.7.0";

export const SITE_TRIGGER_M = 80;
export const AIRDROP_TRIGGER_M = 50;
export const AIRDROP_LOOT_M = 5;
export const SPAWN_PROTECTION_MS = 30000;
export const INTERACT_RANGE_NPC_M = 8;
export const INTERACT_RANGE_CRATE_M = 10;
export const INTERACT_RANGE_EXTRACT_M = 12;

const ROTATION_MS = 4 * 60 * 60 * 1000;
const SLOT_EXPIRE_MS = 20 * 60 * 1000;
const SLOT_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const HELL_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FAIL_COOLDOWN_MS = 10 * 60 * 1000;
const HELL_FAIL_COOLDOWN_MS = 20 * 60 * 1000;
const AIRDROP_INTERVAL_MS = 15 * 60 * 1000;
const AIRDROP_DURATION_MS = 10 * 60 * 1000;
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// ── V9.0 模組化突發事件排程表（日後新增活動只需在此複製貼上物件） ──
export const EVENT_SCHEDULES = [
  {
    id: "evt_black_market",
    role: "merchant",
    name: "暗影走私商",
    roleTag: "黑市走私商",
    zone: "any",
    daysOfWeek: [],
    hours: null,
    dateRange: null,
    chance: 0.55,
    greeting: "特勤，這批軍規物資只在這裡停留幾分鐘。要趁現在把戰利品變現，還是補點高級補給？",
    options: [
      { label: "💰 高價出售背包戰利品 (+15% CR)", action: "sell_all_loot", bonusMult: 1.15 },
      { label: "⚡ 購買戰鬥腎上腺素 x1 (750 CR)", action: "buy_supply", itemId: "adrenaline", costCR: 750 },
      { label: "🧪 購買神經鎮靜劑 x1 (550 CR)", action: "buy_supply", itemId: "sedative", costCR: 550 },
      { label: "✖ 結束通訊", action: "close" },
    ],
  },
  {
    id: "evt_wounded_rescue",
    role: "wounded_pmc",
    name: "負傷特勤「灰狼」",
    roleTag: "負傷特勤",
    zone: "any",
    daysOfWeek: [],
    hours: null,
    dateRange: null,
    chance: 0.50,
    greeting: "咳……我的小隊被巡邏裝甲車伏擊了。如果你有急救針，救我一把，我把藏好的機密座標和技術祕石交給你！",
    options: [
      { label: "💉 交出急救針 x1（換取技術祕石＋隱藏紫金箱）", action: "heal_wounded", costItem: "med_stim" },
      { label: "✖ 暫時離開", action: "close" },
    ],
  },
  {
    id: "evt_bounty_armor",
    role: "intel_officer",
    name: "前線情報官「夜鷹」",
    roleTag: "戰場情報官",
    zone: "large_park",
    daysOfWeek: [],
    hours: null,
    dateRange: null,
    chance: 0.45,
    greeting: "雷達截獲敵方裝甲巡邏隊正進入公園。接下這份 180 秒緊急懸賞，擊毀裝甲載具立刻撥發功勳！",
    options: [
      { label: "🎯 接取懸賞：180秒內擊毀裝甲車 (+2500 CR / +25 MP)", action: "start_armor_bounty", durationSec: 180, rewardCR: 2500, rewardMP: 25 },
      { label: "✖ 拒絕任務", action: "close" },
    ],
  },
  {
    id: "evt_field_engineer",
    role: "engineer",
    name: "戰地工程師「扳手」",
    roleTag: "戰地工程師",
    zone: "any",
    daysOfWeek: [],
    hours: null,
    dateRange: null,
    chance: 0.45,
    greeting: "看你的抗彈板和盾牌磨損不少啊。給我一點工本費，我三秒內幫你現場焊補到滿耐久。",
    options: [
      { label: "🔧 緊急修復抗彈板與防爆盾 (600 CR)", action: "repair_gear", costCR: 600 },
      { label: "✖ 不用，謝謝", action: "close" },
    ],
  },
  {
    id: "evt_weekend_night_raid",
    role: "merchant",
    name: "週末夜行軍火商",
    roleTag: "限時黑市商",
    zone: "large_park",
    daysOfWeek: [0, 6],
    hours: [18, 2],
    dateRange: null,
    chance: 0.85,
    greeting: "週末夜戰特供！我手邊有剛解密的武器設計圖與技術祕石，手快有手慢無。",
    options: [
      { label: "💎 購買技術祕石 x1 (2800 CR)", action: "buy_supply", itemId: "tech_stone", costCR: 2800 },
      { label: "💰 週末高價收購戰利品 (+25% CR)", action: "sell_all_loot", bonusMult: 1.25 },
      { label: "✖ 結束通訊", action: "close" },
    ],
  },
];

export const DUNGEON_MODES = {
  tower: {
    id: "tower", name: "前線守衛", icon: "🏰", waves: 2,
    desc: "守衛前線據點，清剿 2 波戰術敵軍（含盾衛／突擊／醫護）",
    rewards: {
      normal: { coins: 45, pts: 12, dropMin: 1, dropMax: 2 },
      hard:   { coins: 85, pts: 24, dropMin: 2, dropMax: 3 },
      hell:   { coins: 150, pts: 45, dropMin: 3, dropMax: 4 },
    },
  },
  airdrop: {
    id: "airdrop", name: "空投奪寶", icon: "📦", waves: 1,
    desc: "擊退空投守衛並走近 5m 內開啟物資箱",
    rewards: {
      normal: { coins: 55, pts: 15, dropMin: 1, dropMax: 3 },
      hard:   { coins: 100, pts: 30, dropMin: 2, dropMax: 4 },
    },
  },
  boss: {
    id: "boss", name: "首領討伐", icon: "🐉", waves: 1,
    desc: "討伐區域重裝首領與護衛，留意大招蓄力與增援",
    rewards: {
      normal: { coins: 70, pts: 20, memberPts: 8, dropMin: 0, dropMax: 0 },
      hard:   { coins: 125, pts: 38, memberPts: 15, dropMin: 0, dropMax: 0 },
      hell:   { coins: 220, pts: 70, memberPts: 28, dropMin: 0, dropMax: 0 },
    },
  },
};

export const DUNGEON_VARIANTS = [
  { id: "tower_normal",  modeId: "tower",  difficulty: "normal", label: "前線守衛·普通", shortTag: "守衛·普", icon: "🏰", diffName: "普通" },
  { id: "tower_hard",    modeId: "tower",  difficulty: "hard",   label: "前線守衛·困難", shortTag: "守衛·困", icon: "⚔️", diffName: "困難" },
  { id: "tower_hell",    modeId: "tower",  difficulty: "hell",   label: "前線守衛·地獄", shortTag: "守衛·獄", icon: "🔥", diffName: "地獄" },
  { id: "airdrop_normal",modeId: "airdrop",difficulty: "normal", label: "空投奪寶·普通", shortTag: "空投·普", icon: "📦", diffName: "普通" },
  { id: "airdrop_hard",  modeId: "airdrop",difficulty: "hard",   label: "空投奪寶·困難", shortTag: "空投·困", icon: "🟥", diffName: "困難" },
  { id: "boss_normal",   modeId: "boss",   difficulty: "normal", label: "首領討伐·普通", shortTag: "首領·普", icon: "🐉", diffName: "普通" },
  { id: "boss_hard",     modeId: "boss",   difficulty: "hard",   label: "首領討伐·困難", shortTag: "首領·困", icon: "👹", diffName: "困難" },
  { id: "boss_hell",     modeId: "boss",   difficulty: "hell",   label: "首領討伐·地獄", shortTag: "首領·獄", icon: "💀", diffName: "地獄" },
];

export const DUNGEON_DROP_POOL = [
  { id: "med_s", name: "小型急救包", icon: "🩹", weight: 28 },
  { id: "med_l", name: "大型醫療箱", icon: "🩺", weight: 16 },
  { id: "plate", name: "強化護甲片", icon: "🦺", weight: 22 },
  { id: "adr_a", name: "腎上腺素A型", icon: "💉", weight: 14 },
  { id: "adr_b", name: "腎上腺素B型", icon: "⚡", weight: 10 },
  { id: "adr_c", name: "腎上腺素C型", icon: "🎯", weight: 10 },
];

const MOB_ARCHETYPES = {
  grunt:     { kind: "grunt",     code: "突擊", name: "突擊步槍兵", hp: 95,  armor: 35,  dmg: 11, speedMps: 2.3, range: 65, attackMs: 1450, riot: false, preferredRange: 24, strafeDir: 1,  nextStrafeAt: 0 },
  rusher:    { kind: "rusher",    code: "衝鋒", name: "衝鋒突擊手", hp: 85,  armor: 20,  dmg: 14, speedMps: 3.6, range: 26, attackMs: 1050, riot: false, preferredRange: 8,  strafeDir: -1, nextStrafeAt: 0, dashUntil: 0, nextDashAt: 0 },
  shield:    { kind: "shield",    code: "盾衛", name: "重裝盾衛",   hp: 120, armor: 85,  dmg: 10, speedMps: 1.7, range: 22, attackMs: 1550, riot: true,  preferredRange: 7,  strafeDir: 1,  nextStrafeAt: 0 },
  sniper:    { kind: "sniper",    code: "狙擊", name: "戰術狙擊手", hp: 75,  armor: 15,  dmg: 22, speedMps: 1.4, range: 110,attackMs: 2600, riot: false, preferredRange: 52, strafeDir: -1, nextStrafeAt: 0 },
  grenadier: { kind: "grenadier", code: "擲彈", name: "擲彈兵",     hp: 90,  armor: 30,  dmg: 18, speedMps: 1.9, range: 55, attackMs: 2400, riot: false, preferredRange: 30, strafeDir: 1,  nextStrafeAt: 0, splashM: 9 },
  medic:     { kind: "medic",     code: "醫護", name: "戰地醫護兵", hp: 85,  armor: 35,  dmg: 9,  speedMps: 2.1, range: 40, attackMs: 1600, riot: false, preferredRange: 22, strafeDir: -1, nextStrafeAt: 0, nextHealAt: 0 },
  flanker:   { kind: "flanker",   code: "側襲", name: "側翼獵手",   hp: 90,  armor: 30,  dmg: 13, speedMps: 3.1, range: 35, attackMs: 1200, riot: false, preferredRange: 14, strafeDir: 1,  nextStrafeAt: 0, flankSign: 1 },
  commando:  { kind: "commando",  code: "突擊", name: "精銳突擊兵", hp: 110, armor: 55,  dmg: 14, speedMps: 2.6, range: 55, attackMs: 1300, riot: false, preferredRange: 18, strafeDir: -1, nextStrafeAt: 0 },
};

const FALLBACK_PARKS = [
  { id: "fb_park_1", name: "美崙山生態公園", category: "公園", lat: 23.9985, lng: 121.6135 },
  { id: "fb_park_2", name: "太平洋公園南濱段", category: "公園", lat: 23.9685, lng: 121.6112 },
  { id: "fb_park_3", name: "知卡宣綠森林親水公園", category: "公園", lat: 23.9522, lng: 121.5841 },
  { id: "fb_park_4", name: "大安森林公園", category: "公園", lat: 25.0330, lng: 121.5354 },
  { id: "fb_park_5", name: "中央公園", category: "公園", lat: 22.6125, lng: 120.3016 },
];

const TEST_SITE_ID = "__test_site_local__";
const TEST_COOLDOWN_KEY = "ar_test_site_cd_v1";
const TEST_VARIANT_KEY = "ar_test_site_variant_v1";
const OSM_CACHE_KEY = "ar_osm_parks_cache_v1";

let ctx = {
  getState: () => null, now: () => Date.now(), distMeters, offsetLatLng,
  fmtMMSS: (ms) => `${Math.max(0, Math.ceil(ms / 1000))}s`, showToast: () => {},
  onSitesUpdated: () => {}, onSlotUpdated: () => {},
  onPlayerHit: null, onLootPickup: null, onExtractSuccess: null,
  onConsumeItem: null, onSpendCR: null, onGrantReward: null, onSellAllLoot: null, onRepairGear: null,
};

let osmSites = [], activeAirdrop = null, lastAirdropSpawnMs = 0;
let lastOsmFetchMs = 0, lastOsmLat = null, lastOsmLng = null, osmFetching = false, osmStatus = "尚未掃描";
let testSite = null, testVariantId = localStorage.getItem(TEST_VARIANT_KEY) || "tower_normal";
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;

// V9.0 額外場景實體（雙層 8 方向裝甲車、4 種 NPC、戰利品箱、撤離點與懸賞）
let v9Scene = {
  active: false,
  timeLeftSec: 300,
  spawnProtectionUntil: 0,
  bounty: null,
  activeNpc: null,
  activeContext: null,
  vehicles: [],
  npcs: [],
  crates: [],
  extractions: [],
};
let idSeq = 1;
const nextV9Id = (p) => `${p}_${Date.now().toString(36)}_${idSeq++}`;

export function initDungeon(options) {
  ctx = { ...ctx, ...options };
  loadOsmCache();
  const btnCtx = document.getElementById("btn-context-action");
  if (btnCtx) btnCtx.addEventListener("click", triggerContextAction);
  const btnNpcClose = document.getElementById("btn-npc-close");
  if (btnNpcClose) btnNpcClose.addEventListener("click", closeNPCDialog);
}
export function getDungeonStats() {
  return { osmCount: osmSites.length, osmStatus, hasAirdrop: Boolean(activeAirdrop), testEnabled: Boolean(testSite), testVariantId, nextRotationMs: getNextRotationMs(ctx.now()) };
}
export function getTestSiteVariant() { return testVariantId; }
export function setTestSiteVariant(variantId) {
  if (!DUNGEON_VARIANTS.some((v) => v.id === variantId)) return;
  testVariantId = variantId;
  try { localStorage.setItem(TEST_VARIANT_KEY, variantId); } catch (_) {}
  if (testSite) testSite.forcedVariantId = variantId;
}
export function setTestSiteEnabled(enabled, lat, lng, heading = 0) {
  if (enabled) {
    const pos = offsetLatLng(lat, lng, 15, heading);
    testSite = { id: TEST_SITE_ID, name: "室內測試據點", category: "測試場地", lat: pos.lat, lng: pos.lng, isTest: true, forcedVariantId: testVariantId };
  } else {
    testSite = null;
    const st = ctx.getState?.();
    if (st?.inDungeon && st.dungeon?.site?.id === TEST_SITE_ID) {
      st.inDungeon = false; st.dungeon = null; st.dungeonEnemies = [];
    }
  }
}
export function clearTestSiteCooldown() { try { localStorage.removeItem(TEST_COOLDOWN_KEY); } catch (_) {} }
function readTestCooldown() { try { return Number(localStorage.getItem(TEST_COOLDOWN_KEY) || 0); } catch (_) { return 0; } }
function writeTestCooldown(ts) { try { localStorage.setItem(TEST_COOLDOWN_KEY, String(ts)); } catch (_) {} }

function loadOsmCache() {
  try {
    const raw = localStorage.getItem(OSM_CACHE_KEY); if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > OSM_CACHE_TTL_MS || !Array.isArray(parsed.sites)) return;
    osmSites = parsed.sites; lastOsmFetchMs = parsed.ts; lastOsmLat = parsed.lat; lastOsmLng = parsed.lng;
    osmStatus = `已快取 ${osmSites.length} 處公園/園區`;
  } catch (_) {}
}
function saveOsmCache(lat, lng, sites) {
  try { localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), lat, lng, sites })); } catch (_) {}
}
export async function refreshNearbyParkSites(lat, lng, force = false) {
  if (typeof lat !== "number" || typeof lng !== "number") return osmSites;
  const now = Date.now();
  if (!force && osmFetching) return osmSites;
  if (!force && lastOsmLat != null && lastOsmLng != null) {
    if (distMeters(lastOsmLat, lastOsmLng, lat, lng) < OSM_RESCAN_MOVE_M && now - lastOsmFetchMs < OSM_CACHE_TTL_MS) return osmSites;
  }
  osmFetching = true; osmStatus = "掃描附近公園中…";
  const query = `[out:json][timeout:10];(node["leisure"~"park|garden|nature_reserve"](around:2500,${lat},${lng});way["leisure"~"park|garden|nature_reserve"](around:2500,${lat},${lng});relation["leisure"~"park|garden|nature_reserve"](around:2500,${lat},${lng});node["tourism"="theme_park"](around:2500,${lat},${lng});way["tourism"="theme_park"](around:2500,${lat},${lng}););out center 30;`;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController(); const tid = setTimeout(() => ctrl.abort(), 7500);
      const resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: "data=" + encodeURIComponent(query), signal: ctrl.signal });
      clearTimeout(tid);
      if (!resp.ok) continue;
      const data = await resp.json();
      const seen = new Set(), parsed = [];
      for (const el of (data.elements || [])) {
        const name = (el.tags?.name || el.tags?.["name:zh"] || "").trim();
        const cLat = el.lat ?? el.center?.lat, cLng = el.lon ?? el.center?.lon;
        if (!name || typeof cLat !== "number" || typeof cLng !== "number") continue;
        const key = `${name}_${cLat.toFixed(3)}_${cLng.toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cat = el.tags?.tourism === "theme_park" ? "主題園區" : (el.tags?.leisure === "nature_reserve" ? "生態園區" : "公園");
        parsed.push({ id: `osm_${el.type}_${el.id}`, name, category: cat, lat: cLat, lng: cLng });
        if (parsed.length >= 16) break;
      }
      if (parsed.length > 0) {
        osmSites = parsed; lastOsmFetchMs = Date.now(); lastOsmLat = lat; lastOsmLng = lng;
        osmStatus = `已載入 ${osmSites.length} 處真實公園/園區`;
        saveOsmCache(lat, lng, osmSites); ctx.onSitesUpdated?.(); break;
      }
    } catch (_) {}
  }
  if (osmSites.length === 0) { osmSites = FALLBACK_PARKS.slice(); osmStatus = `使用預設公園據點 (${osmSites.length} 處)`; }
  osmFetching = false; return osmSites;
}
export function spawnAirdropNow(lat, lng) {
  const now = ctx.now(), pos = offsetLatLng(lat, lng, 22 + Math.random() * 18, Math.random() * 360);
  const isHard = Math.random() < 0.45;
  activeAirdrop = { id: "airdrop_active", name: isHard ? "高價值空投·紅箱" : "戰術物資空投", category: "空投事件", lat: pos.lat, lng: pos.lng, isAirdrop: true, difficulty: isHard ? "hard" : "normal", expiresAt: now + AIRDROP_DURATION_MS };
  lastAirdropSpawnMs = now; ctx.onSitesUpdated?.();
  ctx.showToast(isHard ? "🟥 緊急空投！高價值紅箱守衛已降落" : "📦 戰術空投已降落！前往爭奪物資", 2600);
}
export function removeActiveAirdrop() { activeAirdrop = null; ctx.onSitesUpdated?.(); }
export function stepAirdropSpawner(lat, lng, inDungeon, now = ctx.now()) {
  if (activeAirdrop && now >= activeAirdrop.expiresAt) { activeAirdrop = null; ctx.onSitesUpdated?.(); }
  if (inDungeon || activeAirdrop) return;
  if (!lastAirdropSpawnMs) { lastAirdropSpawnMs = now; return; }
  if (now - lastAirdropSpawnMs >= AIRDROP_INTERVAL_MS) spawnAirdropNow(lat, lng);
}
export function getAllDungeonSites() {
  const list = osmSites.length > 0 ? osmSites.slice() : FALLBACK_PARKS.slice();
  if (activeAirdrop) list.push(activeAirdrop);
  if (testSite) list.push(testSite);
  return list;
}
export function getSiteById(id) { return getAllDungeonSites().find((s) => s.id === id) || null; }
export function getNextRotationMs(now = ctx.now()) { return ROTATION_MS - (now % ROTATION_MS); }
function hashSiteSeed(siteId, slotIdx) {
  const str = `${siteId}_${slotIdx}`; let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function getSiteVariant(site, now = ctx.now()) {
  if (site?.isAirdrop) {
    const diff = site.difficulty === "hard" ? "hard" : "normal";
    return { id: `airdrop_${diff}`, modeId: "airdrop", difficulty: diff, label: diff === "hard" ? "空投奪寶·困難" : "空投奪寶·普通", shortTag: diff === "hard" ? "空投·困" : "空投·普", icon: diff === "hard" ? "🟥" : "📦", diffName: diff === "hard" ? "困難" : "普通" };
  }
  if (site?.isTest && site.forcedVariantId) {
    const found = DUNGEON_VARIANTS.find((v) => v.id === site.forcedVariantId);
    if (found) return found;
  }
  const slotIdx = Math.floor(now / ROTATION_MS);
  const pool = site?.isTest ? DUNGEON_VARIANTS.filter((v) => v.difficulty !== "hell") : DUNGEON_VARIANTS;
  return pool[hashSiteSeed(site?.id || "site", slotIdx) % pool.length];
}
export function getRequiredKeyMeta(difficulty) {
  if (difficulty === "hell") return { keyId: "key_hell", name: "地獄鑰匙", icon: "🗝️", price: 140, cdHours: 4, failMin: 20 };
  return { keyId: "key_std", name: "副本鑰匙", icon: "🔑", price: 65, cdHours: 2, failMin: 10 };
}
export function getCooldownMs(difficulty) { return difficulty === "hell" ? HELL_COOLDOWN_MS : SLOT_COOLDOWN_MS; }
export function getFailCooldownMs(difficulty) { return difficulty === "hell" ? HELL_FAIL_COOLDOWN_MS : FAIL_COOLDOWN_MS; }
function makeSafeDocId(siteId) { return String(siteId || "site").replace(/[^a-zA-Z0-9_-]/g, "_"); }
export function attachDungeonSlotListener(db, fb) {
  detachDungeonSlotListener();
  if (!db || !fb?.collection || !fb?.onSnapshot) return;
  try {
    slotUnsub = fb.onSnapshot(fb.collection(db, "dungeon_slots"), (snap) => {
      const now = ctx.now();
      snap.docChanges().forEach((chg) => {
        const docId = chg.doc.id;
        if (chg.type === "removed") { slotDocsMap.delete(docId); ctx.onSitesUpdated?.(); return; }
        const data = chg.doc.data() || {};
        const siteId = data.siteId || docId;
        slotDocsMap.set(siteId, data);
        ctx.onSitesUpdated?.();
        if (data.status === "active" && data.expiresAt && now < data.expiresAt) ctx.onSlotUpdated?.(siteId, data);
      });
    }, () => {});
  } catch (_) {}
}
export function detachDungeonSlotListener() {
  if (slotUnsub) { try { slotUnsub(); } catch (_) {} slotUnsub = null; }
  if (slotSyncTimer) { clearTimeout(slotSyncTimer); slotSyncTimer = null; }
  slotDocsMap.clear();
}
function getRawSlot(site, now = ctx.now()) {
  if (!site) return null;
  if (site.isTest) {
    const cdUntil = readTestCooldown();
    return cdUntil > now ? { status: "cooldown", cooldownUntil: cdUntil } : null;
  }
  const slot = slotDocsMap.get(site.id) || slotDocsMap.get(makeSafeDocId(site.id)) || null;
  if (!slot) return null;
  if (slot.status === "active" && slot.expiresAt && now >= slot.expiresAt) return null;
  if (slot.status === "cooldown" && slot.cooldownUntil && now >= slot.cooldownUntil) return null;
  return slot;
}
export function getSiteStatus(site, playerState, now = ctx.now()) {
  const slot = getRawSlot(site, now);
  if (!slot) return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot: null };
  if (slot.status === "active") {
    const isMine = slot.ownerUid === playerState?.uid;
    return { status: "active", isMine, ownerLabel: isMine ? "你的隊伍" : (slot.ownerName || "其他玩家"), expiresLeftMs: Math.max(0, (slot.expiresAt || 0) - now), cooldownLeftMs: 0, slot };
  }
  if (slot.status === "cooldown") {
    const cdLeft = Math.max(0, (slot.cooldownUntil || 0) - now);
    if (cdLeft > 0) return { status: "cooldown", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: cdLeft, slot };
  }
  return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot };
}
export function canJoinActiveSlot(site, playerState, now = ctx.now()) {
  if (!site || site.isTest || site.isAirdrop) return { ok: false, hasTeamSlot: false };
  const slot = getRawSlot(site, now);
  if (!slot || slot.status !== "active" || !slot.ownerUid || slot.ownerUid === playerState?.uid) return { ok: false, hasTeamSlot: false };
  if (!playerState?.partyKey || !slot.partyKey || slot.partyKey !== playerState.partyKey) return { ok: false, hasTeamSlot: false };
  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_TRIGGER_M) return { ok: true, hasTeamSlot: true, slot, error: `需走近至 ${SITE_TRIGGER_M}m 內才可加入共鬥（目前 ${Math.round(dist)}m）` };
  return { ok: true, hasTeamSlot: true, slot };
}
// ================= dungeon.js PART 2 START =================

export async function tryClaimSiteSlot(db, fb, site, modeId, difficulty, useKey, playerState) {
  const now = ctx.now();
  if (!site) return { ok: false, error: "找不到指定據點" };

  if (site.isTest || site.isAirdrop) {
    return {
      ok: true,
      runId: `run_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: false,
      consumedKeyId: null,
      prevCooldownUntil: 0,
    };
  }

  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_TRIGGER_M) {
    return { ok: false, error: `需走近至 ${SITE_TRIGGER_M}m 內才可開戰（目前 ${Math.round(dist)}m）` };
  }

  const slot = getRawSlot(site, now);
  if (slot && slot.status === "active" && slot.ownerUid !== playerState.uid) {
    return { ok: false, error: `場地正由 ${slot.ownerName || "其他隊伍"} 挑戰中` };
  }

  let consumedKey = false;
  let consumedKeyId = null;
  let prevCooldownUntil = 0;

  if (slot && slot.status === "cooldown" && slot.cooldownUntil > now) {
    prevCooldownUntil = slot.cooldownUntil;
    if (!useKey) {
      return { ok: false, error: `場地冷卻中（剩 ${ctx.fmtMMSS(slot.cooldownUntil - now)}）` };
    }
    const keyMeta = getRequiredKeyMeta(difficulty);
    if (Number(playerState.inv?.[keyMeta.keyId] || 0) <= 0) {
      return { ok: false, error: `${keyMeta.name}不足` };
    }
    consumedKey = true;
    consumedKeyId = keyMeta.keyId;
  }

  const runId = `run_${now}_${Math.random().toString(36).slice(2, 7)}`;
  if (db && fb?.doc && fb?.setDoc) {
    try {
      const ref = fb.doc(db, "dungeon_slots", makeSafeDocId(site.id));
      await fb.setDoc(ref, {
        siteId: site.id,
        siteName: site.name,
        status: "active",
        runId,
        mode: modeId,
        difficulty,
        ownerUid: playerState.uid,
        ownerName: playerState.codename || "特勤",
        partyKey: playerState.partyKey || "",
        wave: 1,
        maxWaves: DUNGEON_MODES[modeId]?.waves || 1,
        teamCount: 1,
        participants: [playerState.uid],
        startedAt: now,
        expiresAt: now + SLOT_EXPIRE_MS,
        updatedAt: now,
      }, { merge: true });
    } catch (_) {}
  }

  return { ok: true, runId, consumedKey, consumedKeyId, prevCooldownUntil };
}

export async function syncHostSlotState(db, fb, site, payload) {
  if (!db || !fb?.doc || !fb?.setDoc || !site || site.isTest || site.isAirdrop) return;
  try {
    const ref = fb.doc(db, "dungeon_slots", makeSafeDocId(site.id));
    await fb.setDoc(ref, {
      siteId: site.id,
      status: "active",
      ...payload,
      updatedAt: ctx.now(),
    }, { merge: true });
  } catch (_) {}
}

export async function releaseSiteSlot(db, fb, site, playerState, cleared, prevCooldownUntil, difficulty, opts = {}) {
  const now = ctx.now();
  if (!site) return;

  if (site.isTest) {
    writeTestCooldown(0);
    return;
  }
  if (!db || !fb?.doc || !fb?.setDoc) return;

  const ref = fb.doc(db, "dungeon_slots", makeSafeDocId(site.id));
  try {
    if (cleared) {
      const cdUntil = now + getCooldownMs(difficulty);
      await fb.setDoc(ref, {
        siteId: site.id,
        status: "cooldown",
        cooldownUntil: cdUntil,
        clearedRunId: opts.runId || "",
        leaderUid: opts.leaderUid || playerState?.uid || "",
        participants: opts.participants || [],
        mobs: [],
        updatedAt: now,
      }, { merge: true });
    } else if (opts.failedPenalty) {
      const cdUntil = Math.max(prevCooldownUntil || 0, now + getFailCooldownMs(difficulty));
      await fb.setDoc(ref, {
        siteId: site.id,
        status: "cooldown",
        cooldownUntil: cdUntil,
        failedRunId: opts.runId || "",
        failReason: opts.failReason || "",
        mobs: [],
        updatedAt: now,
      }, { merge: true });
    } else {
      const keepCd = prevCooldownUntil && prevCooldownUntil > now;
      await fb.setDoc(ref, {
        siteId: site.id,
        status: keepCd ? "cooldown" : "idle",
        cooldownUntil: keepCd ? prevCooldownUntil : 0,
        failedRunId: opts.runId || "",
        failReason: opts.failReason || "",
        mobs: [],
        updatedAt: now,
      }, { merge: true });
    }
  } catch (_) {}
}

export function buildDungeonMapMarkers(playerState, onSelectSite, now = ctx.now()) {
  const sites = getAllDungeonSites();
  return sites.map((site) => {
    const variant = getSiteVariant(site, now);
    const st = getSiteStatus(site, playerState, now);
    const joinInfo = canJoinActiveSlot(site, playerState, now);
    return {
      id: site.id,
      name: site.name,
      lat: site.lat,
      lng: site.lng,
      icon: site.isAirdrop ? (variant.difficulty === "hard" ? "🟥" : "📦") : variant.icon,
      label: `${site.name} [${variant.shortTag}]`,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status,
      difficulty: variant.difficulty,
      isAirdrop: Boolean(site.isAirdrop),
      isTest: Boolean(site.isTest),
      site,
      onClick: () => onSelectSite?.(site),
    };
  });
}

// ── 8 兵種戰術敵軍生成與動態縮放 ──
function createMobFromArchetype(kindKey, siteLat, siteLng, diffMult, teamMult, floor, now, idx = 0) {
  const base = MOB_ARCHETYPES[kindKey] || MOB_ARCHETYPES.grunt;
  const dist = clamp(16 + Math.random() * 24, 12, 46);
  const pos = offsetLatLng(siteLat, siteLng, dist, Math.random() * 360);
  const maxHp = Math.round(base.hp * diffMult * teamMult);
  const maxArmor = Math.round(base.armor * diffMult * teamMult);
  return {
    id: `mob_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
    kind: base.kind,
    code: base.code,
    name: base.name,
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    floor: floor || 1,
    heading: Math.random() * 360,
    facing: Math.random() * 360,
    hp: maxHp,
    maxHp,
    armor: maxArmor,
    maxArmor,
    dmg: Math.round(base.dmg * (0.85 + diffMult * 0.25)),
    speedMps: base.speedMps,
    range: base.range,
    attackMs: base.attackMs,
    riot: Boolean(base.riot),
    riotActive: Boolean(base.riot),
    preferredRange: base.preferredRange,
    strafeDir: Math.random() < 0.5 ? 1 : -1,
    nextStrafeAt: now + 2000 + Math.random() * 2500,
    nextAttackAt: now + 1400 + Math.random() * 1200,
    splashM: base.splashM || 0,
    stunUntil: 0,
    aggroUid: "",
    aggroUntil: 0,
    isBoss: false,
  };
}

function createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now) {
  const isHell = difficulty === "hell";
  const isHard = difficulty === "hard";
  const pos = offsetLatLng(siteLat, siteLng, 26, Math.random() * 360);
  const baseHp = isHell ? 3000 : (isHard ? 1400 : 850);
  const baseArmor = isHell ? 1000 : (isHard ? 450 : 220);
  const maxHp = Math.round(baseHp * teamMult);
  const maxArmor = Math.round(baseArmor * teamMult);
  return {
    id: `boss_${now}_${Math.random().toString(36).slice(2, 5)}`,
    kind: "boss",
    code: isHell ? "獄王" : "首領",
    name: isHell ? "地獄裝甲首領" : (isHard ? "重裝突擊首領" : "前線指揮官"),
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    floor: floor || 1,
    heading: Math.random() * 360,
    facing: Math.random() * 360,
    hp: maxHp,
    maxHp,
    armor: maxArmor,
    maxArmor,
    dmg: isHell ? 26 : (isHard ? 19 : 14),
    ultDmg: isHell ? 95 : (isHard ? 62 : 45),
    speedMps: isHell ? 2.2 : 1.85,
    range: 58,
    attackMs: isHell ? 1250 : 1500,
    riot: false,
    riotActive: false,
    preferredRange: 18,
    strafeDir: 1,
    nextStrafeAt: now + 2600,
    nextAttackAt: now + 2200,
    nextUltAt: now + 9000,
    chargeEndAt: 0,
    enraged: false,
    summonMarks: isHell ? [0.7, 0.35] : [0.5],
    stunUntil: 0,
    aggroUid: "",
    aggroUntil: 0,
    isBoss: true,
  };
}

export function buildWaveMobs(modeId, difficulty, wave, siteLat, siteLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const diffMult = difficulty === "hell" ? 1.65 : (difficulty === "hard" ? 1.28 : 1.0);
  const teamMult = 1 + Math.max(0, teamCount - 1) * 0.45;
  const mobs = [];

  if (modeId === "boss") {
    mobs.push(createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now));
    const guards = difficulty === "hell" ? ["shield", "medic", "sniper", "grenadier"] : ["shield", "grunt", "medic"];
    guards.forEach((k, i) => mobs.push(createMobFromArchetype(k, siteLat, siteLng, diffMult, teamMult, floor, now, i + 1)));
    return mobs;
  }

  const pool =
    modeId === "airdrop"
      ? (difficulty === "hard" ? ["shield", "commando", "grenadier", "sniper", "medic"] : ["grunt", "rusher", "shield", "flanker"])
      : wave === 1
        ? ["grunt", "rusher", "shield", "flanker"]
        : ["commando", "shield", "medic", "grenadier", "sniper"];

  const count = modeId === "airdrop"
    ? (difficulty === "hard" ? 5 : 3)
    : (difficulty === "hell" ? 6 : (difficulty === "hard" ? 5 : 4));

  for (let i = 0; i < count; i++) {
    const kindKey = pool[i % pool.length];
    mobs.push(createMobFromArchetype(kindKey, siteLat, siteLng, diffMult, teamMult, floor, now, i));
  }
  return mobs;
}

export function buildBossSummonMobs(difficulty, bossLat, bossLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const diffMult = difficulty === "hell" ? 1.45 : (difficulty === "hard" ? 1.2 : 1.0);
  const teamMult = 1 + Math.max(0, teamCount - 1) * 0.35;
  const picks = difficulty === "hell" ? ["rusher", "flanker", "medic"] : ["rusher", "grunt"];
  return picks.map((k, i) => createMobFromArchetype(k, bossLat, bossLng, diffMult, teamMult, floor, now, 80 + i));
}

export function rescaleMobsForTeamCount(mobs, oldCount, newCount) {
  if (!Array.isArray(mobs) || newCount <= oldCount) return;
  const oldMult = 1 + Math.max(0, oldCount - 1) * 0.45;
  const newMult = 1 + Math.max(0, newCount - 1) * 0.45;
  const ratio = newMult / Math.max(1, oldMult);
  mobs.forEach((m) => {
    if (!m || m.hp <= 0) return;
    m.maxHp = Math.round((m.maxHp || m.hp) * ratio);
    m.hp = Math.min(m.maxHp, Math.round(m.hp * ratio));
    if (m.maxArmor > 0) {
      m.maxArmor = Math.round(m.maxArmor * ratio);
      m.armor = Math.min(m.maxArmor, Math.round((m.armor || 0) * ratio));
    }
  });
}

export function recordMobAggro(mob, attackerUid, now = ctx.now()) {
  if (!mob || !attackerUid) return;
  mob.aggroUid = attackerUid;
  mob.aggroUntil = now + 7000;
}

export function selectMobTarget(mob, aliveTargets, now = ctx.now()) {
  if (!mob || !Array.isArray(aliveTargets) || aliveTargets.length === 0) return null;
  if (mob.aggroUid && now < (mob.aggroUntil || 0)) {
    const aggroTgt = aliveTargets.find((t) => t.uid === mob.aggroUid);
    if (aggroTgt) return { target: aggroTgt, dist: distMeters(mob.lat, mob.lng, aggroTgt.lat, aggroTgt.lng) };
  }
  let best = null;
  let bestDist = Infinity;
  for (const t of aliveTargets) {
    const d = distMeters(mob.lat, mob.lng, t.lat, t.lng);
    if (d < bestDist) { bestDist = d; best = t; }
  }
  return best ? { target: best, dist: bestDist } : null;
}

export function stepMedicHeal(mob, allMobs, now = ctx.now()) {
  if (!mob || mob.kind !== "medic" || now < (mob.nextHealAt || 0)) return null;
  let target = null;
  let lowestRatio = 0.85;
  for (const m of allMobs) {
    if (!m || m.hp <= 0 || m.id === mob.id) continue;
    const ratio = m.hp / Math.max(1, m.maxHp || 100);
    if (ratio < lowestRatio) { lowestRatio = ratio; target = m; }
  }
  if (!target) return null;
  const amount = Math.round(Math.max(18, (target.maxHp || 100) * 0.16));
  target.hp = Math.min(target.maxHp || 100, target.hp + amount);
  mob.nextHealAt = now + 6500;
  return { healed: true, targetName: target.name, amount };
}

export function stepMobMovement(mob, tgt, dist, site, now, dt) {
  if (!mob || !tgt) return;
  const bearToTgt = bearingDeg(mob.lat, mob.lng, tgt.lat, tgt.lng);
  // 重裝盾兵轉身較慢，保留繞側破防操作空間
  const turnRate = mob.riot ? 36 : 95;
  const curFacing = typeof mob.heading === "number" ? mob.heading : bearToTgt;
  const nextFacing = normDeg(curFacing + clamp(diffDeg(bearToTgt, curFacing), -turnRate * dt, turnRate * dt));
  mob.heading = nextFacing;
  mob.facing = nextFacing;

  if (now >= (mob.nextStrafeAt || 0)) {
    mob.strafeDir = (mob.strafeDir || 1) * -1;
    mob.nextStrafeAt = now + 2200 + Math.random() * 2400;
  }

  let speed = mob.speedMps || 2.0;
  if (mob.isBoss && mob.enraged) speed *= 1.35;

  let moveBearing = bearToTgt;
  const pref = mob.preferredRange || 18;
  if (dist < pref * 0.65) {
    moveBearing = normDeg(bearToTgt + 180 + (mob.strafeDir || 1) * 35);
  } else if (dist <= pref * 1.25) {
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 90);
    speed *= 0.72;
  } else if (mob.kind === "flanker") {
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 35);
  }

  const nextPos = offsetLatLng(mob.lat, mob.lng, speed * dt, moveBearing);
  const maxR = site?.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
  if (!site || distMeters(site.lat, site.lng, nextPos.lat, nextPos.lng) <= maxR - 4) {
    mob.lat = nextPos.lat;
    mob.lng = nextPos.lng;
  }
  mob.dispLat = mob.lat;
  mob.dispLng = mob.lng;
}

export function serializeMobs(mobs) {
  return (mobs || []).filter((m) => m && m.hp > 0).map((m) => ({
    id: m.id, kind: m.kind, code: m.code, name: m.name,
    lat: Number(m.lat.toFixed(6)), lng: Number(m.lng.toFixed(6)),
    floor: m.floor || 1, heading: Math.round(m.heading || 0),
    hp: Math.round(m.hp), maxHp: Math.round(m.maxHp || m.hp),
    armor: Math.round(m.armor || 0), maxArmor: Math.round(m.maxArmor || 0),
    riot: Boolean(m.riot), isBoss: Boolean(m.isBoss),
    enraged: Boolean(m.enraged), chargeEndAt: m.chargeEndAt || 0, stunUntil: m.stunUntil || 0,
  }));
}

export function deserializeMobs(rawList, prevList = []) {
  const prevMap = new Map((prevList || []).map((m) => [m.id, m]));
  return (rawList || []).map((r) => {
    const prev = prevMap.get(r.id);
    return {
      ...r,
      facing: typeof r.heading === "number" ? r.heading : 0,
      riotActive: Boolean(r.riot),
      dispLat: prev ? prev.dispLat : r.lat,
      dispLng: prev ? prev.dispLng : r.lng,
    };
  });
}

export function rollRandomDropItems(minCount = 1, maxCount = 2) {
  const totalW = DUNGEON_DROP_POOL.reduce((s, it) => s + it.weight, 0);
  const count = minCount + Math.floor(Math.random() * Math.max(1, maxCount - minCount + 1));
  const out = [];
  for (let i = 0; i < count; i++) {
    let roll = Math.random() * totalW;
    let picked = DUNGEON_DROP_POOL[0];
    for (const item of DUNGEON_DROP_POOL) {
      roll -= item.weight;
      if (roll <= 0) { picked = item; break; }
    }
    out.push({ id: picked.id, name: picked.name, icon: picked.icon });
  }
  return out;
}

export function getModeReward(modeId, difficulty, isLeader = true) {
  const mode = DUNGEON_MODES[modeId] || DUNGEON_MODES.tower;
  const r = mode.rewards?.[difficulty] || mode.rewards?.normal || { coins: 40, pts: 10, dropMin: 0, dropMax: 0 };
  return {
    coins: r.coins || 0,
    pts: isLeader ? (r.pts || 0) : (r.memberPts != null ? r.memberPts : (r.pts || 0)),
    dropMin: r.dropMin || 0,
    dropMax: r.dropMax || 0,
  };
}

// ── V9.0 戰術 NPC 對話框與突發事件輔助接口 ──
export function spawnNPCByRole(role, playerLat, playerLng, playerHeading = 0) {
  const evt = EVENT_SCHEDULES.find((e) => e.role === role) || EVENT_SCHEDULES[0];
  const pos = offsetLatLng(playerLat, playerLng, 6, playerHeading);
  const npc = {
    id: nextV9Id("npc"),
    eventId: evt.id,
    role: evt.role,
    name: evt.name,
    roleTag: evt.roleTag,
    greeting: evt.greeting,
    options: evt.options,
    lat: pos.lat,
    lng: pos.lng,
    facing: normDeg(playerHeading + 180),
    completed: false,
  };
  v9Scene.npcs.push(npc);
  ctx.showToast?.(`💬 已召喚 NPC：${npc.name}`, 1800);
  return npc;
}

export function openNPCDialog(npc) {
  const box = document.getElementById("npc-dialog-box");
  const roleTag = document.getElementById("npc-role-tag");
  const nameEl = document.getElementById("npc-name");
  const textEl = document.getElementById("npc-text");
  const optsEl = document.getElementById("npc-options");
  if (!box || !optsEl || !npc) return;

  v9Scene.activeNpc = npc;
  box.classList.remove("hidden", "under-attack");
  if (roleTag) roleTag.textContent = npc.roleTag || "特勤 NPC";
  if (nameEl) nameEl.textContent = npc.name;
  if (textEl) textEl.textContent = npc.completed ? "交易與協助已完成，祝你順利撤離！" : npc.greeting;

  optsEl.innerHTML = "";
  (npc.options || []).forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "npc-opt-btn";
    btn.textContent = opt.label;
    btn.addEventListener("click", () => {
      if (opt.action === "close") { closeNPCDialog(); return; }
      ctx.showToast?.(`✅ 已執行：${opt.label}`, 1600);
      npc.completed = true;
      closeNPCDialog();
    });
    optsEl.appendChild(btn);
  });
}

export function closeNPCDialog() {
  const box = document.getElementById("npc-dialog-box");
  if (box) box.classList.add("hidden");
  v9Scene.activeNpc = null;
}

export function triggerContextAction() {
  if (!v9Scene.activeContext) return;
  if (v9Scene.activeContext.type === "npc") openNPCDialog(v9Scene.activeContext.target);
}

export function getV9SceneEntities() {
  return v9Scene;
}
