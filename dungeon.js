// ==========================================================
// GLOBAL AR HUNT v9.1.1 - Extraction Dungeon, Armored Vehicles, NPCs & Event Scheduler
// 基於 v9.0.1 純增量更新：
// 1. 修復隨機空投進場需苦等 15 分鐘導致地圖看不到空投的問題（改為進場 15 秒首刷，之後每 10 分鐘刷新）
// 2. 補齊戰場隨機 NPC／戰利品箱自動排程，避免隨機地圖事件空白
// 3. 戰利品箱與裝甲車掉落完整對齊 v9.1.1 分級零件 (parts.t1~t4)、分級藍圖 (T1~T5) 與技術祕石
// 4. 戰地工程師維修同步對齊基礎防彈衣 200 護值與永久防爆盾
// ==========================================================
import { clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=9.0";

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
const AIRDROP_FIRST_DELAY_MS = 15 * 1000;        // 進場 15 秒後首刷隨機空投
const AIRDROP_INTERVAL_MS = 10 * 60 * 1000;      // 後續每 10 分鐘刷一次空投
const AIRDROP_DURATION_MS = 10 * 60 * 1000;
const FIELD_EVENT_INTERVAL_MS = 3 * 60 * 1000;   // 每 3 分鐘嘗試刷出 1 個隨機 NPC 或寶箱
const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// ── V9.0 模組化突發事件排程表（已對齊 shop.js 道具 ID 與遊戲幣經濟） ──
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
    greeting: "特勤，這批軍規物資只在這裡停留幾分鐘。要趁現在把戰利品高價變現，還是補點高級針劑？",
    options: [
      { label: "💰 高價出售背包戰利品 (+15% 幣)", action: "sell_all_loot", bonusMult: 1.15 },
      { label: "🔴 購買腎上腺素 A 型 x1 (85 幣)", action: "buy_supply", itemId: "adrA", costCoins: 85 },
      { label: "🔵 購買腎上腺素 C 型 x1 (85 幣)", action: "buy_supply", itemId: "adrC", costCoins: 85 },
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
    greeting: "咳……我的小隊被巡邏裝甲車伏擊了。如果你有恢復針劑，救我一把，我把藏好的紫金戰利品箱座標交給你！",
    options: [
      { label: "💉 交出恢復針劑 x1（換取 T5 珍品箱＋120 幣）", action: "heal_wounded", costItem: "med" },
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
    greeting: "雷達截獲敵方裝甲巡邏車正進入區域。接下這份 180 秒緊急懸賞，擊毀裝甲載具立刻撥發高額獎金與積分！",
    options: [
      { label: "🎯 接取懸賞：180秒內擊毀裝甲車 (+250 幣 / +25 分)", action: "start_armor_bounty", durationSec: 180, rewardCoins: 250, rewardPts: 25 },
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
    greeting: "看你的防彈衣與盾牌磨損不少啊。給我一點工本費，我立刻幫你現場焊補到滿耐久並順便處理輕傷。",
    options: [
      { label: "🔧 現場補滿防彈衣與防爆盾＋回 25 HP (60 幣)", action: "repair_gear", costCoins: 60 },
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
    greeting: "週末夜戰特供！我手邊有特價副本鑰匙，也高價收購你搜到的戰利品。",
    options: [
      { label: "🔑 特價購買副本鑰匙 x1 (120 幣)", action: "buy_supply", itemId: "dungeonKey", costCoins: 120 },
      { label: "💰 週末高價收購戰利品 (+25% 幣)", action: "sell_all_loot", bonusMult: 1.25 },
      { label: "✖ 結束通訊", action: "close" },
    ],
  },
];

const FALLBACK_LOOT_TABLE = [
  { id: "L01", tier: 1, name: "戰術絕緣膠帶", sellCoins: 25, weight: 0.15 },
  { id: "L16", tier: 2, name: "強化碳纖管", sellCoins: 55, weight: 0.55 },
  { id: "L28", tier: 3, name: "軍用加密隨身碟", sellCoins: 110, weight: 0.08 },
  { id: "L38", tier: 4, name: "熱成像感測核心", sellCoins: 210, weight: 0.60 },
  { id: "L46", tier: 5, name: "999.9 軍儲金條", sellCoins: 420, weight: 1.00 },
];

export const DUNGEON_MODES = {
  tower: {
    id: "tower", name: "據點防衛", icon: "🏰", waves: 2,
    desc: "防衛前線據點，清剿 2 波戰術敵軍（含盾衛／突擊／醫護）",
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
    id: "boss", name: "據點攻堅", icon: "🐉", waves: 1,
    desc: "攻堅區域重裝首領與護衛，留意大招蓄力與增援",
    rewards: {
      normal: { coins: 70, pts: 20, memberPts: 8, dropMin: 0, dropMax: 0 },
      hard:   { coins: 125, pts: 38, memberPts: 15, dropMin: 0, dropMax: 0 },
      hell:   { coins: 220, pts: 70, memberPts: 28, dropMin: 0, dropMax: 0 },
    },
  },
};

export const DUNGEON_VARIANTS = [
  { id: "tower_normal",   modeId: "tower",   difficulty: "normal", label: "據點防衛·普通", shortTag: "防衛·普", icon: "🏰", diffName: "普通" },
  { id: "tower_hard",     modeId: "tower",   difficulty: "hard",   label: "據點防衛·困難", shortTag: "防衛·困", icon: "⚔️", diffName: "困難" },
  { id: "tower_hell",     modeId: "tower",   difficulty: "hell",   label: "據點防衛·地獄", shortTag: "防衛·獄", icon: "🔥", diffName: "地獄" },
  { id: "airdrop_normal", modeId: "airdrop", difficulty: "normal", label: "空投奪寶·普通", shortTag: "空投·普", icon: "📦", diffName: "普通" },
  { id: "airdrop_hard",   modeId: "airdrop", difficulty: "hard",   label: "空投奪寶·困難", shortTag: "空投·困", icon: "🟥", diffName: "困難" },
  { id: "boss_normal",    modeId: "boss",    difficulty: "normal", label: "據點攻堅·普通", shortTag: "攻堅·普", icon: "🐉", diffName: "普通" },
  { id: "boss_hard",      modeId: "boss",    difficulty: "hard",   label: "據點攻堅·困難", shortTag: "攻堅·困", icon: "👹", diffName: "困難" },
  { id: "boss_hell",      modeId: "boss",    difficulty: "hell",   label: "據點攻堅·地獄", shortTag: "攻堅·獄", icon: "💀", diffName: "地獄" },
];

export const DUNGEON_DROP_POOL = [
  { id: "med", name: "恢復針劑", icon: "💉", weight: 28 },
  { id: "plate", name: "抗彈板", icon: "🛡️", weight: 26 },
  { id: "adrA", name: "腎上腺素 A 型", icon: "🔴", weight: 16 },
  { id: "adrB", name: "腎上腺素 B 型", icon: "🟡", weight: 15 },
  { id: "adrC", name: "腎上腺素 C 型", icon: "🔵", weight: 15 },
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
  { id: "fb_park_1", name: "美崙山生態公園", category: "大型公園", lat: 23.9985, lng: 121.6135 },
  { id: "fb_park_2", name: "太平洋公園南濱段", category: "大型公園", lat: 23.9685, lng: 121.6112 },
  { id: "fb_park_3", name: "知卡宣綠森林親水公園", category: "大型公園", lat: 23.9522, lng: 121.5841 },
  { id: "fb_park_4", name: "大安森林公園", category: "大型公園", lat: 25.0330, lng: 121.5354 },
  { id: "fb_park_5", name: "中央公園", category: "大型公園", lat: 22.6125, lng: 120.3016 },
];

const SMALL_SITE_NAMES = ["小型前哨據點", "街區補給哨", "鄰里警戒點", "戰術中繼站"];

const TEST_SITE_ID = "__test_site_local__";
const TEST_COOLDOWN_KEY = "ar_test_site_cd_v1";
const TEST_VARIANT_KEY = "ar_test_site_variant_v1";
const OSM_CACHE_KEY = "ar_osm_parks_cache_v2";

let ctx = {
  getState: () => null, now: () => Date.now(), distMeters, offsetLatLng,
  fmtMMSS: (ms) => `${Math.max(0, Math.ceil(ms / 1000))}s`, showToast: () => {},
  onSitesUpdated: () => {}, onSlotUpdated: () => {},
  playTone: null, updateHudDom: null, syncSelf: null, renderSupplyStrip: null,
  onPlayerHit: null, onLootPickup: null, onSellAllLoot: null, onRepairGear: null,
};

let osmSites = [], localSmallSites = [], lastSmallCellKey = "";
let activeAirdrop = null, lastAirdropSpawnMs = 0, nextFieldEventMs = 0;
let lastOsmFetchMs = 0, lastOsmLat = null, lastOsmLng = null, osmFetching = false, osmStatus = "尚未掃描";
let testSite = null, testVariantId = localStorage.getItem(TEST_VARIANT_KEY) || "tower_normal";
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;

// V9.0 場景實體（雙層 8 方向裝甲車、4 種 NPC、5 階戰利品箱與懸賞）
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

function ensureCraftBags(st) {
  if (!st) return;
  if (!st.parts || typeof st.parts !== "object") st.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
  ["t1", "t2", "t3", "t4"].forEach((k) => { st.parts[k] = Math.max(0, Number(st.parts[k] || 0)); });
  if (!st.tierBlueprints || typeof st.tierBlueprints !== "object") {
    st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  }
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => {
    st.tierBlueprints[k] = Math.max(0, Number(st.tierBlueprints[k] || 0));
  });
}

export function initDungeon(options) {
  ctx = { ...ctx, ...options };
  loadOsmCache();
  const btnCtx = document.getElementById("btn-context-action");
  if (btnCtx) btnCtx.addEventListener("click", triggerContextAction);
  const btnNpcClose = document.getElementById("btn-npc-close");
  if (btnNpcClose) btnNpcClose.addEventListener("click", closeNPCDialog);
}

export function getDungeonStats() {
  return {
    osmCount: osmSites.length + localSmallSites.length,
    osmStatus,
    hasAirdrop: Boolean(activeAirdrop),
    testEnabled: Boolean(testSite),
    testVariantId,
    nextRotationMs: getNextRotationMs(ctx.now()),
    v9Vehicles: v9Scene.vehicles.filter((v) => v.hp > 0).length,
    v9Npcs: v9Scene.npcs.length,
    v9Crates: v9Scene.crates.filter((c) => !c.opened).length,
  };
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
    osmStatus = `已快取 ${osmSites.length} 處公園/小型據點`;
  } catch (_) {}
}

function saveOsmCache(lat, lng, sites) {
  try { localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), lat, lng, sites })); } catch (_) {}
}

// ── 依玩家所在區塊穩定生成周圍 4 處小型據點 ──
function ensureNearbySmallSites(lat, lng) {
  if (typeof lat !== "number" || typeof lng !== "number") return;
  const cellLat = Math.round(lat * 250);
  const cellLng = Math.round(lng * 250);
  const cellKey = `${cellLat}_${cellLng}`;
  if (cellKey === lastSmallCellKey && localSmallSites.length > 0) return;

  lastSmallCellKey = cellKey;
  const centerLat = cellLat / 250;
  const centerLng = cellLng / 250;
  const generated = [];

  for (let i = 0; i < 4; i++) {
    const seed = hashSiteSeed(`small_${cellKey}`, i + 1);
    const bearing = i * 90 + (seed % 56) + 14;
    const dist = 115 + (seed % 245);
    const pos = offsetLatLng(centerLat, centerLng, dist, bearing);
    generated.push({
      id: `small_${cellKey}_${i}`,
      name: `${SMALL_SITE_NAMES[i % SMALL_SITE_NAMES.length]} #${i + 1}`,
      category: "小型據點",
      lat: pos.lat,
      lng: pos.lng,
      isSmall: true,
    });
  }
  localSmallSites = generated;
}

export async function refreshNearbyParkSites(lat, lng, force = false) {
  if (typeof lat !== "number" || typeof lng !== "number") return getAllDungeonSites();
  ensureNearbySmallSites(lat, lng);
  ctx.onSitesUpdated?.();

  const now = Date.now();
  if (!force && osmFetching) return osmSites;
  if (!force && lastOsmLat != null && lastOsmLng != null) {
    if (distMeters(lastOsmLat, lastOsmLng, lat, lng) < OSM_RESCAN_MOVE_M && now - lastOsmFetchMs < OSM_CACHE_TTL_MS) return osmSites;
  }
  osmFetching = true; osmStatus = "掃描附近大小型公園中…";
  const query = `[out:json][timeout:10];(node["leisure"~"park|garden|nature_reserve|playground|pitch|recreation_ground"](around:2500,${lat},${lng});way["leisure"~"park|garden|nature_reserve|playground|pitch|recreation_ground"](around:2500,${lat},${lng});relation["leisure"~"park|garden|nature_reserve"](around:2500,${lat},${lng});node["tourism"="theme_park"](around:2500,${lat},${lng});way["tourism"="theme_park"](around:2500,${lat},${lng});node["place"="square"](around:1500,${lat},${lng});way["place"="square"](around:1500,${lat},${lng}););out center 40;`;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController(); const tid = setTimeout(() => ctrl.abort(), 7500);
      const resp = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" }, body: "data=" + encodeURIComponent(query), signal: ctrl.signal });
      clearTimeout(tid);
      if (!resp.ok) continue;
      const data = await resp.json();
      const seen = new Set(), parsed = [];
      for (const el of (data.elements || [])) {
        const leisure = el.tags?.leisure || "";
        const isSmallTag = ["playground", "pitch", "recreation_ground"].includes(leisure) || el.tags?.place === "square";
        const rawName = (el.tags?.name || el.tags?.["name:zh"] || "").trim();
        const name = rawName || (isSmallTag ? "鄰里小型公園" : "");
        const cLat = el.lat ?? el.center?.lat, cLng = el.lon ?? el.center?.lon;
        if (!name || typeof cLat !== "number" || typeof cLng !== "number") continue;
        const key = `${name}_${cLat.toFixed(3)}_${cLng.toFixed(3)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cat = el.tags?.tourism === "theme_park"
          ? "主題園區"
          : (el.tags?.leisure === "nature_reserve"
            ? "生態園區"
            : (isSmallTag ? "小型據點" : "公園"));
        parsed.push({ id: `osm_${el.type}_${el.id}`, name, category: cat, lat: cLat, lng: cLng, isSmall: isSmallTag });
        if (parsed.length >= 24) break;
      }
      if (parsed.length > 0) {
        osmSites = parsed; lastOsmFetchMs = Date.now(); lastOsmLat = lat; lastOsmLng = lng;
        osmStatus = `已載入 ${osmSites.length} 處公園＋${localSmallSites.length} 處小型據點`;
        saveOsmCache(lat, lng, osmSites); ctx.onSitesUpdated?.(); break;
      }
    } catch (_) {}
  }
  if (osmSites.length === 0) {
    osmSites = FALLBACK_PARKS.slice();
    osmStatus = `預設大公園 (${osmSites.length})＋鄰里小型據點 (${localSmallSites.length})`;
  }
  osmFetching = false;
  ctx.onSitesUpdated?.();
  return osmSites;
}

export function spawnAirdropNow(lat, lng) {
  const now = ctx.now();
  const distM = 35 + Math.random() * 60; // 35m ~ 95m，地圖與雷達皆清晰可見
  const pos = offsetLatLng(lat, lng, distM, Math.random() * 360);
  const isHard = Math.random() < 0.45;
  activeAirdrop = {
    id: "airdrop_active",
    name: isHard ? "高價值空投·紅箱" : "戰術物資空投",
    category: "隨機空投事件",
    lat: pos.lat,
    lng: pos.lng,
    isAirdrop: true,
    difficulty: isHard ? "hard" : "normal",
    expiresAt: now + AIRDROP_DURATION_MS,
  };
  lastAirdropSpawnMs = now;
  ctx.onSitesUpdated?.();
  ctx.showToast(
    isHard
      ? `🟥 緊急空投！高價值紅箱已降落於附近 ${Math.round(distM)}m`
      : `📦 戰術空投已降落於附近 ${Math.round(distM)}m！開啟地圖查看`,
    2800
  );
}

export function removeActiveAirdrop() { activeAirdrop = null; ctx.onSitesUpdated?.(); }

export function stepAirdropSpawner(lat, lng, inDungeon, now = ctx.now()) {
  if (activeAirdrop && now >= activeAirdrop.expiresAt) {
    activeAirdrop = null;
    ctx.onSitesUpdated?.();
  }
  if (inDungeon || activeAirdrop) return;
  if (!lastAirdropSpawnMs) {
    // 進場 15 秒後立即刷出第一波隨機空投，不再讓玩家空等 15 分鐘
    lastAirdropSpawnMs = now - AIRDROP_INTERVAL_MS + AIRDROP_FIRST_DELAY_MS;
    return;
  }
  if (now - lastAirdropSpawnMs >= AIRDROP_INTERVAL_MS) {
    spawnAirdropNow(lat, lng);
  }
}

export function getAllDungeonSites() {
  const list = osmSites.length > 0 ? osmSites.slice() : FALLBACK_PARKS.slice();
  if (localSmallSites.length > 0) list.push(...localSmallSites);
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
  const nonAirdrop = DUNGEON_VARIANTS.filter((v) => v.modeId !== "airdrop");
  const pool = (site?.isTest || site?.isSmall)
    ? nonAirdrop.filter((v) => v.difficulty !== "hell")
    : nonAirdrop;
  return pool[hashSiteSeed(site?.id || "site", slotIdx) % pool.length];
}

export function getRequiredKeyMeta(difficulty) {
  if (difficulty === "hell") return { keyId: "hellKey", name: "地獄副本鑰匙", icon: "🗝️", price: 400, cdHours: 4, failMin: 20 };
  return { keyId: "dungeonKey", name: "副本鑰匙", icon: "🔑", price: 150, cdHours: 2, failMin: 10 };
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
      variantId: variant.id,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status,
      difficulty: variant.difficulty,
      isAirdrop: Boolean(site.isAirdrop),
      isTest: Boolean(site.isTest),
      isSmall: Boolean(site.isSmall),
      expiresAt: site.expiresAt || 0,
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
    name: isHell ? "地獄裝甲首領" : (isHard ? "重裝突擊首領" : "據點指揮官"),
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
  mob.healFxUntil = now + 1100;
  return { healed: true, targetName: target.name, amount };
}

export function stepMobMovement(mob, tgt, dist, site, now, dt) {
  if (!mob || !tgt) return;
  const bearToTgt = bearingDeg(mob.lat, mob.lng, tgt.lat, tgt.lng);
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

// ==========================================================
// V9.0 雙層 8 方向裝甲車／戰車、5 階戰利品箱與 4 種戰場 NPC 實機互動
// ==========================================================

export function spawnArmoredVehicle(kind = "apc", playerLat, playerLng, playerHeading = 0, distM = 28) {
  const now = ctx.now();
  const isTank = kind === "tank";
  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  const veh = {
    id: nextV9Id(isTank ? "tank" : "apc"),
    kind: isTank ? "tank" : "apc",
    isTank,
    name: isTank ? "重型主戰坦克" : "裝甲運兵巡邏車",
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    anchorLat: playerLat,
    anchorLng: playerLng,
    floor: ctx.getState?.()?.floor || 1,
    heading: normDeg(playerHeading + 90),
    turretHeading: normDeg(playerHeading + 180),
    orbitDir: Math.random() < 0.5 ? 1 : -1,
    speedMps: isTank ? 2.4 : 3.4,
    hp: isTank ? 1200 : 650,
    maxHp: isTank ? 1200 : 650,
    armor: isTank ? 600 : 280,
    maxArmor: isTank ? 600 : 280,
    dmg: isTank ? 32 : 18,
    range: isTank ? 95 : 75,
    attackMs: isTank ? 5200 : 3400,
    nextAttackAt: now + 3200,
    chargeEndAt: 0,
    recoilUntil: 0,
    rewardCoins: isTank ? 260 : 140,
    rewardPts: isTank ? 30 : 16,
  };
  v9Scene.vehicles.push(veh);
  v9Scene.active = true;
  ctx.showToast?.(`🚜 警告！${veh.name} 已出現在前方 ${Math.round(distM)}m 處！`, 2600);
  return veh;
}

export function spawnLootCrate(lat, lng, tier = 3, label = "") {
  const crate = {
    id: nextV9Id("crate"),
    lat,
    lng,
    tier: clamp(Math.round(tier), 1, 5),
    label: label || `T${clamp(Math.round(tier), 1, 5)} 戰利品箱`,
    opened: false,
  };
  v9Scene.crates.push(crate);
  return crate;
}

function rollLootForCrate(tier) {
  if (typeof window !== "undefined" && window.ItemDB?.getLootByTier) {
    const pool = window.ItemDB.getLootByTier(tier);
    if (Array.isArray(pool) && pool.length > 0) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      return {
        id: picked.id,
        tier: picked.tier,
        name: picked.name?.zh || picked.id,
        sellCoins: Math.max(20, Math.round((picked.sellCR || 200) / 30)),
        weight: picked.weight || 0.3,
      };
    }
  }
  const fb = FALLBACK_LOOT_TABLE.find((it) => it.tier === tier) || FALLBACK_LOOT_TABLE[0];
  return { ...fb };
}

export function openLootCrate(crate) {
  if (!crate || crate.opened) return null;
  const st = ctx.getState?.();
  if (!st) return null;
  crate.opened = true;
  ensureCraftBags(st);

  const tier = clamp(Math.round(crate.tier || 1), 1, 5);
  const loot = rollLootForCrate(tier);
  if (!Array.isArray(st.lootBag)) st.lootBag = [];
  st.lootBag.push(loot);

  const bonusCoins = Math.round(15 * tier);
  st.coins = (st.coins || 0) + bonusCoins;

  // 依寶箱階級發放分級零件、分級藍圖與技術祕石
  const tags = [];
  if (tier === 1) {
    st.parts.t1 += 2;
    tags.push("🔩低級x2");
  } else if (tier === 2) {
    st.parts.t2 += 2;
    tags.push("🔩中級x2");
    if (Math.random() < 0.30) { st.tierBlueprints.t1 += 1; tags.push("📜T1藍圖x1"); }
  } else if (tier === 3) {
    st.parts.t3 += 2;
    tags.push("🔩高級x2");
    if (Math.random() < 0.40) { st.tierBlueprints.t2 += 1; tags.push("📜T2藍圖x1"); }
  } else if (tier === 4) {
    st.parts.t3 += 2;
    st.parts.t4 += 1;
    st.tierBlueprints.t3 += 1;
    tags.push("🔩高級x2+軍規x1", "📜T3藍圖x1");
    if (Math.random() < 0.55) { st.techStones = (st.techStones || 0) + 1; tags.push("💎祕石x1"); }
  } else {
    st.parts.t4 += 3;
    const isT5Bp = Math.random() < 0.25;
    if (isT5Bp) { st.tierBlueprints.t5 += 1; tags.push("📜T5珍品藍圖x1"); }
    else { st.tierBlueprints.t4 += 1; tags.push("📜T4藍圖x1"); }
    const stones = Math.random() < 0.40 ? 2 : 1;
    st.techStones = (st.techStones || 0) + stones;
    tags.push("🔩軍規x3", `💎祕石x${stones}`);
  }

  ctx.playTone?.("loot");
  ctx.showToast?.(`📦 獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.join(" ")}`, 3000);
  ctx.onLootPickup?.(loot, crate);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  return loot;
}

export function damageArmoredVehicle(vehicle, rawDmg, isExplosive = false, now = ctx.now()) {
  if (!vehicle || vehicle.hp <= 0) return { hit: false, destroyed: false };
  const dmg = Math.max(1, Math.round(rawDmg));
  let effDmg = dmg;
  let armored = false;

  if ((vehicle.armor || 0) > 0) {
    armored = true;
    const armorHit = isExplosive ? Math.round(dmg * 1.8) : Math.max(4, Math.round(dmg * 0.45));
    vehicle.armor = Math.max(0, vehicle.armor - armorHit);
    effDmg = isExplosive ? Math.round(dmg * 0.9) : Math.max(2, Math.round(dmg * 0.25));
    if (!isExplosive) ctx.playTone?.("ricochet");
  }

  vehicle.hp = Math.max(0, vehicle.hp - effDmg);

  if (vehicle.hp <= 0) {
    const st = ctx.getState?.();
    let bountyCleared = false;
    let totalCoins = vehicle.rewardCoins || 140;
    let totalPts = vehicle.rewardPts || 16;

    if (v9Scene.bounty && v9Scene.bounty.type === "armor" && now <= v9Scene.bounty.expiresAt) {
      bountyCleared = true;
      totalCoins += v9Scene.bounty.rewardCoins || 250;
      totalPts += v9Scene.bounty.rewardPts || 25;
      v9Scene.bounty = null;
    }

    if (st) {
      ensureCraftBags(st);
      st.coins = (st.coins || 0) + totalCoins;
      st.points = (st.points || 0) + totalPts;
      if (vehicle.isTank) {
        st.parts.t3 += 3;
        st.parts.t4 += 4;
        st.techStones = (st.techStones || 0) + 2;
      } else {
        st.parts.t2 += 3;
        st.parts.t3 += 4;
        st.techStones = (st.techStones || 0) + 1;
      }
    }

    spawnLootCrate(vehicle.lat, vehicle.lng, vehicle.isTank ? 5 : 4, `${vehicle.name}殘骸箱`);
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => v.hp > 0);

    ctx.playTone?.("explosion");
    ctx.showToast?.(
      bountyCleared
        ? `💥 懸賞完成！擊毀${vehicle.name} ＋${totalCoins} 幣 / ＋${totalPts} 分，掉落高階殘骸箱與零件！`
        : `💥 擊毀${vehicle.name}！＋${totalCoins} 幣 / ＋${totalPts} 分，已掉落高階殘骸箱與零件！`,
      3200
    );
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return { hit: true, armored, effDmg, destroyed: true, rewardCoins: totalCoins, rewardPts: totalPts, bountyCleared };
  }

  return { hit: true, armored, effDmg, destroyed: false };
}

function stepRandomFieldEvents(state, now) {
  if (state.inDungeon) return;
  if (!nextFieldEventMs) {
    nextFieldEventMs = now + 40 * 1000;
    return;
  }
  if (now < nextFieldEventMs) return;
  nextFieldEventMs = now + FIELD_EVENT_INTERVAL_MS;

  const unopenedCrates = v9Scene.crates.filter((c) => !c.opened);
  if (unopenedCrates.length < 2) {
    const pos = offsetLatLng(state.lat, state.lng, 18 + Math.random() * 42, Math.random() * 360);
    const r = Math.random();
    const tier = r < 0.12 ? 4 : (r < 0.42 ? 3 : (r < 0.78 ? 2 : 1));
    spawnLootCrate(pos.lat, pos.lng, tier);
  } else if (v9Scene.npcs.length < 1) {
    const roles = ["merchant", "wounded_pmc", "intel_officer", "engineer"];
    const pick = roles[Math.floor(Math.random() * roles.length)];
    spawnNPCByRole(pick, state.lat, state.lng, Math.random() * 360);
  }
}

export function stepV9Scene(state, now = ctx.now(), dt = 0.05) {
  if (!state || !state.inGame) return;

  stepRandomFieldEvents(state, now);

  if (v9Scene.bounty && now > v9Scene.bounty.expiresAt) {
    v9Scene.bounty = null;
    ctx.showToast?.("⏳ 裝甲車緊急懸賞已逾時失效", 2000);
  }

  if (!Array.isArray(v9Scene.vehicles) || v9Scene.vehicles.length === 0) return;

  const playerAlive = now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);

  for (const veh of v9Scene.vehicles) {
    if (!veh || veh.hp <= 0) continue;
    const dist = distMeters(veh.lat, veh.lng, state.lat, state.lng);
    const bearToPlayer = bearingDeg(veh.lat, veh.lng, state.lat, state.lng);

    const targetMoveBear = dist > 42
      ? bearToPlayer
      : (dist < 18 ? normDeg(bearToPlayer + 180) : normDeg(bearToPlayer + (veh.orbitDir || 1) * 85));
    veh.heading = lerpAngle(veh.heading ?? targetMoveBear, targetMoveBear, Math.min(1, dt * 1.4));
    const nextPos = offsetLatLng(veh.lat, veh.lng, (veh.speedMps || 2.8) * dt, veh.heading);
    veh.lat = nextPos.lat;
    veh.lng = nextPos.lng;
    veh.dispLat = veh.lat;
    veh.dispLng = veh.lng;

    veh.turretHeading = lerpAngle(veh.turretHeading ?? veh.heading, bearToPlayer, Math.min(1, dt * 2.6));

    if (playerAlive && !state.shieldOn && dist <= (veh.range || 80)) {
      if (veh.chargeEndAt && now >= veh.chargeEndAt) {
        veh.chargeEndAt = 0;
        veh.recoilUntil = now + 260;
        veh.nextAttackAt = now + (veh.attackMs || 3800);
        ctx.playTone?.("cannon");
        ctx.onPlayerHit?.(veh.dmg || 20, veh.name || "裝甲載具");
      } else if (!veh.chargeEndAt && now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 22) {
        veh.chargeEndAt = now + (veh.isTank ? 1600 : 1100);
      }
    } else if (veh.chargeEndAt) {
      veh.chargeEndAt = 0;
    }
  }
}

export function spawnNPCByRole(role, playerLat, playerLng, playerHeading = 0) {
  const evt = EVENT_SCHEDULES.find((e) => e.role === role) || EVENT_SCHEDULES[0];
  const pos = offsetLatLng(playerLat, playerLng, 5.5, playerHeading);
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
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`💬 前方出現 ${npc.name}（走近 ${INTERACT_RANGE_NPC_M}m 內可通訊）`, 2200);
  return npc;
}

function executeNpcOption(npc, opt) {
  const st = ctx.getState?.();
  if (!st || !opt) return;

  if (opt.action === "close") {
    closeNPCDialog();
    return;
  }

  if (opt.action === "sell_all_loot") {
    const bag = Array.isArray(st.lootBag) ? st.lootBag : [];
    if (bag.length === 0) {
      ctx.showToast?.("🎒 背包內目前沒有戰利品可出售（擊毀裝甲車或開啟寶箱可獲得）", 2000);
      return;
    }
    const mult = opt.bonusMult || 1.15;
    const baseSum = bag.reduce((s, it) => s + Number(it.sellCoins || 25), 0);
    const earned = Math.round(baseSum * mult);
    st.lootBag = [];
    st.coins = (st.coins || 0) + earned;
    ctx.playTone?.("loot");
    ctx.showToast?.(`💰 已高價出售 ${bag.length} 件戰利品！獲得 ＋${earned} 遊戲幣`, 2400);
    ctx.onSellAllLoot?.(earned, bag.length);
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    closeNPCDialog();
    return;
  }

  if (opt.action === "buy_supply") {
    const cost = Number(opt.costCoins || 85);
    if ((st.coins || 0) < cost) {
      ctx.showToast?.(`🪙 遊戲幣不足（需要 ${cost} 幣）`, 1600);
      return;
    }
    st.coins -= cost;
    st.inv = st.inv || {};
    st.inv[opt.itemId] = (st.inv[opt.itemId] || 0) + 1;
    ctx.playTone?.("hit");
    ctx.showToast?.(`✅ 交易完成！已放入隨身補給（剩餘 ${st.coins} 幣）`, 1800);
    ctx.renderSupplyStrip?.();
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return;
  }

  if (opt.action === "heal_wounded") {
    const reqId = opt.costItem || "med";
    if (Number(st.inv?.[reqId] || 0) <= 0) {
      ctx.showToast?.("💉 背包沒有恢復針劑，請先至商店購買", 1800);
      return;
    }
    if (npc.completed) {
      ctx.showToast?.("這名特勤已經接受過救治了！", 1500);
      closeNPCDialog();
      return;
    }
    st.inv[reqId] -= 1;
    st.coins = (st.coins || 0) + 120;
    st.points = (st.points || 0) + 15;
    npc.completed = true;
    const cratePos = offsetLatLng(npc.lat, npc.lng, 4.5, st.heading || 0);
    spawnLootCrate(cratePos.lat, cratePos.lng, 5, "灰狼的機密珍品箱");
    ctx.playTone?.("loot");
    ctx.showToast?.("💉 救援成功！獲得 ＋120 幣 / ＋15 分，旁邊出現 T5 珍品箱！", 2800);
    ctx.renderSupplyStrip?.();
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    closeNPCDialog();
    return;
  }

  if (opt.action === "start_armor_bounty") {
    const now = ctx.now();
    const durMs = (opt.durationSec || 180) * 1000;
    v9Scene.bounty = {
      type: "armor",
      expiresAt: now + durMs,
      rewardCoins: opt.rewardCoins || 250,
      rewardPts: opt.rewardPts || 25,
    };
    npc.completed = true;
    if (!v9Scene.vehicles.some((v) => v.hp > 0)) {
      spawnArmoredVehicle("apc", st.lat, st.lng, st.heading || 0, 26);
    }
    ctx.playTone?.("npc");
    ctx.showToast?.(`🎯 懸賞啟動！${opt.durationSec || 180} 秒內擊毀裝甲車即領 ＋${v9Scene.bounty.rewardCoins} 幣`, 2600);
    closeNPCDialog();
    return;
  }

  if (opt.action === "repair_gear") {
    const cost = Number(opt.costCoins || 60);
    if ((st.coins || 0) < cost) {
      ctx.showToast?.(`🪙 遊戲幣不足（需要 ${cost} 幣）`, 1600);
      return;
    }
    st.coins -= cost;
    st.armorHp = st.maxArmorHp || 200;
    if (st.hasRiotShield) {
      st.riotHp = 300;
      st.riotBrokenUntil = 0;
    }
    st.hp = Math.min(100, (st.hp || 100) + 25);
    npc.completed = true;
    ctx.playTone?.("hit");
    ctx.showToast?.("🔧 現場焊補完成！防彈衣與防爆盾已補滿並回復 +25 HP", 2200);
    ctx.onRepairGear?.();
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    closeNPCDialog();
  }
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
  if (textEl) textEl.textContent = npc.completed ? "協助已完成，祝你順利撤離！（若仍需交易請直接點選）" : npc.greeting;

  optsEl.innerHTML = "";
  (npc.options || []).forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "npc-opt-btn";
    btn.textContent = opt.label;
    btn.addEventListener("click", () => executeNpcOption(npc, opt));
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
  if (v9Scene.activeContext.type === "npc") {
    openNPCDialog(v9Scene.activeContext.target);
  } else if (v9Scene.activeContext.type === "crate") {
    openLootCrate(v9Scene.activeContext.target);
  }
}

export function clearV9Scene() {
  closeNPCDialog();
  v9Scene.active = false;
  v9Scene.bounty = null;
  v9Scene.activeContext = null;
  v9Scene.vehicles = [];
  v9Scene.npcs = [];
  v9Scene.crates = [];
  v9Scene.extractions = [];
}

export function getV9SceneEntities() {
  return v9Scene;
}
