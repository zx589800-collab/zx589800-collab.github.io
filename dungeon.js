// ==========================================================
// GLOBAL AR HUNT v10.5 - 副本輪替、NPC 全遊戲幣化、週末軍火商修復、每日 3 次 60 秒遭遇戰 (dungeon.js 上半部)
// 1. 隨機 NPC 全面刪除積分獎勵，改發更多遊戲幣（道路委託 +240幣、救灰狼 +200幣、夜鷹懸賞 +380幣）
// 2. 修復週末夜行軍火商因 role 撞名無法觸發的 Bug（UTC+8 六日 18:00~02:00 優先刷新）
// 3. 新增每日 3 次「⚡ 60 秒遭遇戰」個人小型即時副本（通關才扣次數，發放 +80幣＋簡易補給＋基礎材料，無積分）
// 4. 完整保留大型公園突圍 12 梯次錯開輪替、全 18 種敵軍、全 7 種載具與 10 分鐘動態撤出口
// ==========================================================
import { clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=9.0";
import { generateAppearanceFromSeed } from "./sprites.js?v=10.0";
import {
  FALLBACK_PARKS, isPointInPolygon, getDistanceToLargeParkBoundary,
  getOsmSites, getOsmStatus, getMilitaryZonesCount, isNearMilitaryZone,
  loadOsmCache, refreshNearbyParkSites as refreshOsmSitesRaw,
  pickRoadsidePoint,
} from "./parks_data.js?v=10.0";

export { isPointInPolygon, getDistanceToLargeParkBoundary };

export const SITE_TRIGGER_M = 80;
export const SITE_OPEN_M = 5;
export const EXTRACTION_ENTRANCE_OPEN_M = 3;
export const EXTRACTION_PARK_RADIUS_M = 180;
export const AIRDROP_TRIGGER_M = 50;
export const AIRDROP_LOOT_M = 5;
export const SPAWN_PROTECTION_MS = 30000;
export const INTERACT_RANGE_NPC_M = 5;
export const INTERACT_RANGE_CRATE_M = 5;
export const INTERACT_RANGE_EXTRACT_M = 10;

export const SKIRMISH_DAILY_MAX = 3;
export const SKIRMISH_DURATION_MS = 60 * 1000;
export const SKIRMISH_REWARD_COINS = 80;

const ROTATION_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_CYCLE_MS = 6 * 60 * 60 * 1000;   // 突圍難度 6 小時一輪（4h 普通 + 2h 困難）
const EXTRACTION_NORMAL_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_EXIT_ROTATE_MS = 10 * 60 * 1000; // 撤出口每 10 分鐘更換一次地點
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const SLOT_EXPIRE_MS = 20 * 60 * 1000;
const SLOT_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FAIL_COOLDOWN_MS = 4 * 60 * 60 * 1000;

const AIRDROP_MIN_INTERVAL_MS = 3 * 60 * 1000;
const AIRDROP_MAX_INTERVAL_MS = 7 * 60 * 1000;
const AIRDROP_DURATION_MS = 10 * 60 * 1000;

const NPC_LIFETIME_MS = 15 * 60 * 1000;
const NPC_SPAWN_MIN_INTERVAL_MS = 4 * 60 * 1000;
const NPC_SPAWN_MAX_INTERVAL_MS = 6 * 60 * 1000;
const NPC_MAX_ACTIVE = 3;
const NPC_SPAWN_MIN_M = 25;
const NPC_SPAWN_MAX_M = 65;
const FIELD_CRATE_INTERVAL_MS = 6 * 60 * 1000;

const CAT_LABELS_ZH = {
  pistol: "手槍", shotgun: "霰彈槍", smg: "衝鋒槍", ar: "突擊步槍",
  br: "戰鬥步槍", lmg: "輕機槍", dmr: "射手步槍", sniper: "狙擊槍", launcher: "爆裂重武",
};

export const EVENT_SCHEDULES = [
  {
    id: "evt_black_market", role: "merchant", name: "暗影走私商", roleTag: "黑市走私商",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.55,
    greeting: "【服務】限時 15 分鐘黑市交易\n• 高價收購背包戰利品（售價 +15%）\n• 販售特價腎上腺素 A／C 型（85 幣）",
    options: [
      { label: "💰 高價出售背包戰利品 (+15% 幣)", action: "sell_all_loot", bonusMult: 1.15 },
      { label: "🔴 購買腎上腺素 A 型 x1 (85 幣)", action: "buy_supply", itemId: "adrA", costCoins: 85 },
      { label: "🔵 購買腎上腺素 C 型 x1 (85 幣)", action: "buy_supply", itemId: "adrC", costCoins: 85 },
      { label: "✖ 結束通訊", action: "close" },
    ],
  },
  {
    id: "evt_wounded_rescue", role: "wounded_pmc", name: "負傷特勤「灰狼」", roleTag: "負傷特勤",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.50,
    greeting: "【需求】交付「恢復針劑 x1」救治傷員\n【報酬】立刻於身旁生成 T5 機密珍品箱 ＋ 200 幣",
    options: [
      { label: "💉 交出恢復針劑 x1（換取 T5 珍品箱＋200 幣）", action: "heal_wounded", costItem: "med", rewardCoins: 200 },
      { label: "✖ 暫時離開", action: "close" },
    ],
  },
  {
    id: "evt_bounty_armor", role: "intel_officer", name: "前線情報官「夜鷹」", roleTag: "戰場情報官",
    zone: "large_park", daysOfWeek: [], hours: null, dateRange: null, chance: 0.45,
    greeting: "【目標】180 秒內擊毀附近出現的敵方巡邏載具\n【提示】普通級為輕裝悍馬／武裝皮卡，一般步槍與手榴彈即可有效擊穿\n【報酬】＋380 幣（外加載具殘骸箱）",
    options: [
      { label: "🎯 接取懸賞：180秒內擊毀巡邏載具 (+380 幣)", action: "start_armor_bounty", durationSec: 180, rewardCoins: 380, rewardPts: 0 },
      { label: "✖ 拒絕任務", action: "close" },
    ],
  },
  {
    id: "evt_field_engineer", role: "engineer", name: "戰地工程師「扳手」", roleTag: "戰地工程師",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.45,
    greeting: "【服務】現場裝備焊補與簡易包紮\n【費用】60 幣\n【效果】防彈衣與防爆盾補滿耐久 ＋ 回復 25 HP",
    options: [
      { label: "🔧 現場補滿防彈衣與防爆盾＋回 25 HP (60 幣)", action: "repair_gear", costCoins: 60 },
      { label: "✖ 不用，謝謝", action: "close" },
    ],
  },
  {
    id: "evt_weekend_night_raid", role: "merchant", name: "週末夜行軍火商", roleTag: "限時黑市商",
    zone: "large_park", daysOfWeek: [0, 6], hours: [18, 2], dateRange: null, chance: 0.85,
    greeting: "【週末限定】夜戰特供黑市\n• 特價副本鑰匙 x1（120 幣）\n• 戰利品超高價收購（售價 +25%）",
    options: [
      { label: "🔑 特價購買副本鑰匙 x1 (120 幣)", action: "buy_supply", itemId: "dungeonKey", costCoins: 120 },
      { label: "💰 週末高價收購戰利品 (+25% 幣)", action: "sell_all_loot", bonusMult: 1.25 },
      { label: "✖ 結束通訊", action: "close" },
    ],
  },
];

const FALLBACK_LOOT_TABLE = [
  { id: "L01", tier: 1, icon: "📼", name: "戰術絕緣膠帶", sellCoins: 25, weight: 0.15 },
  { id: "L16", tier: 2, icon: "🥢", name: "強化碳纖管", sellCoins: 55, weight: 0.55 },
  { id: "L28", tier: 3, icon: "💾", name: "軍用加密隨身碟", sellCoins: 110, weight: 0.08 },
  { id: "L38", tier: 4, icon: "🌡️", name: "熱成像感測核心", sellCoins: 210, weight: 0.60 },
  { id: "L46", tier: 5, icon: "🪙", name: "999.9 軍儲金條", sellCoins: 420, weight: 1.00 },
];

export const DUNGEON_MODES = {
  tower: {
    id: "tower", name: "訊號塔守護", icon: "🏰", waves: 2,
    desc: "生成於中小型公園／獨立活動中心，清剿 2 波戰術敵軍（普通 T1~T4／困難 T3~T6）",
    rewards: {
      normal: { coins: 45, pts: 12, dropMin: 1, dropMax: 2 },
      hard:   { coins: 85, pts: 24, dropMin: 2, dropMax: 3 },
    },
  },
  boss: {
    id: "boss", name: "攻堅陣地", icon: "🐉", waves: 1,
    desc: "生成於中小型公園／獨立活動中心，攻堅 T5~T7 重裝首領與護衛（普通／困難／少數地獄）",
    rewards: {
      normal: { coins: 70, pts: 20, memberPts: 8, dropMin: 0, dropMax: 0 },
      hard:   { coins: 125, pts: 38, memberPts: 15, dropMin: 0, dropMax: 0 },
      hell:   { coins: 220, pts: 70, memberPts: 28, dropMin: 0, dropMax: 0 },
    },
  },
  airdrop: {
    id: "airdrop", name: "高價值空投", icon: "📦", waves: 1,
    desc: "街道隨機突發事件：擊退空投守衛並走近 5m 內開啟物資箱",
    rewards: {
      normal: { coins: 55, pts: 15, dropMin: 1, dropMax: 3 },
      hard:   { coins: 100, pts: 30, dropMin: 2, dropMax: 4 },
    },
  },
  extraction: {
    id: "extraction", name: "大型公園突圍", icon: "🌲", waves: Infinity,
    desc: "≥15 公頃大型公園 24H 無限回合突圍！4h 普通(T1~T4) / 2h 困難(T5~T7) 錯開輪替，每 10 分鐘更換撤出口",
    rewards: {
      normal: { coins: 130, pts: 35, dropMin: 2, dropMax: 4 },
      hard:   { coins: 210, pts: 58, dropMin: 3, dropMax: 5 },
    },
  },
  road_npc: {
    id: "road_npc", name: "道路隨機 NPC 委託", icon: "🚶", waves: 1,
    desc: "沿道路兩側（不跨路口，呈 L/ㄇ/口字形）行走 500~800m 完成蒐集或清剿任務",
    rewards: { normal: { coins: 240, pts: 0, dropMin: 1, dropMax: 3 } },
  },
};

export const DUNGEON_VARIANTS = [
  { id: "tower_normal",    modeId: "tower",      difficulty: "normal", label: "訊號塔守護·普通",     shortTag: "訊號塔·普", icon: "🏰", diffName: "普通", color: "#6366f1", strokeColor: "#e0e7ff" },
  { id: "tower_hard",      modeId: "tower",      difficulty: "hard",   label: "訊號塔守護·困難",     shortTag: "訊號塔·困", icon: "⚔️", diffName: "困難", color: "#a855f7", strokeColor: "#f3e8ff" },
  { id: "boss_normal",     modeId: "boss",       difficulty: "normal", label: "攻堅陣地(Boss)·普通", shortTag: "攻堅·普",   icon: "🐉", diffName: "普通", color: "#ec4899", strokeColor: "#fce7f3" },
  { id: "boss_hard",       modeId: "boss",       difficulty: "hard",   label: "攻堅陣地(Boss)·困難", shortTag: "攻堅·困",   icon: "👹", diffName: "困難", color: "#f97316", strokeColor: "#ffedd5" },
  { id: "boss_hell",       modeId: "boss",       difficulty: "hell",   label: "攻堅陣地(Boss)·地獄", shortTag: "攻堅·獄",   icon: "💀", diffName: "地獄", color: "#991b1b", strokeColor: "#fde047" },
  { id: "airdrop_normal",  modeId: "airdrop",    difficulty: "normal", label: "高價值空投·普通",     shortTag: "空投·普",   icon: "📦", diffName: "普通", color: "#f59e0b", strokeColor: "#fef3c7" },
  { id: "airdrop_hard",    modeId: "airdrop",    difficulty: "hard",   label: "高價值空投·困難",     shortTag: "空投·困",   icon: "🟥", diffName: "困難", color: "#ef4444", strokeColor: "#fee2e2" },
  { id: "extraction_park", modeId: "extraction", difficulty: "normal", label: "大型公園突圍(24H)",    shortTag: "突圍·24H",  icon: "🌲", diffName: "突圍", color: "#10b981", strokeColor: "#d1fae5" },
  { id: "road_npc_event",  modeId: "road_npc",   difficulty: "normal", label: "AI 道路隨機 NPC 事件", shortTag: "道路NPC",   icon: "🚶", diffName: "事件", color: "#c084fc", strokeColor: "#f3e8ff" },
];

export const DUNGEON_DROP_POOL = [
  { id: "med", name: "恢復針劑", icon: "💉", weight: 28 },
  { id: "plate", name: "抗彈板", icon: "🛡️", weight: 26 },
  { id: "adrA", name: "腎上腺素 A 型", icon: "🔴", weight: 16 },
  { id: "adrB", name: "腎上腺素 B 型", icon: "🟡", weight: 15 },
  { id: "adrC", name: "腎上腺素 C 型", icon: "🔵", weight: 15 },
];

const ENEMY_TIER_MULT = {
  1: { hp: 0.85, armor: 0.75, dmg: 0.85 },
  2: { hp: 1.00, armor: 1.00, dmg: 1.00 },
  3: { hp: 1.25, armor: 1.25, dmg: 1.15 },
  4: { hp: 1.55, armor: 1.55, dmg: 1.30 },
  5: { hp: 1.90, armor: 1.90, dmg: 1.48 },
  6: { hp: 2.35, armor: 2.30, dmg: 1.68 },
  7: { hp: 2.95, armor: 2.85, dmg: 1.95 },
};

const DIFFICULTY_TIER_RANGES = {
  normal:            [1, 4],
  hard:              [3, 6],
  hell:              [5, 7],
  extraction_normal: [1, 4],
  extraction_hard:   [5, 7],
};

const MOB_ARCHETYPES = {
  grunt:      { kind: "grunt",      code: "突擊", name: "突擊步槍兵",   hp: 90,  armor: 30,  dmg: 11, speedMps: 2.3,  range: 65,  attackMs: 1450, riot: false, preferredRange: 24, minTier: 1, maxTier: 4 },
  rusher:     { kind: "rusher",     code: "衝鋒", name: "衝鋒突擊手",   hp: 85,  armor: 20,  dmg: 14, speedMps: 3.6,  range: 26,  attackMs: 1050, riot: false, preferredRange: 8,  minTier: 1, maxTier: 4 },
  drone:      { kind: "drone",      code: "飛蜂", name: "偵察無人機",   hp: 62,  armor: 15,  dmg: 10, speedMps: 4.4,  range: 55,  attackMs: 1150, riot: false, preferredRange: 22, minTier: 1, maxTier: 4, isFlying: true },
  flanker:    { kind: "flanker",    code: "側襲", name: "側翼獵手",     hp: 90,  armor: 30,  dmg: 13, speedMps: 3.1,  range: 35,  attackMs: 1200, riot: false, preferredRange: 14, minTier: 2, maxTier: 5 },
  medic:      { kind: "medic",      code: "醫護", name: "戰地醫護兵",   hp: 85,  armor: 35,  dmg: 9,  speedMps: 2.1,  range: 40,  attackMs: 1600, riot: false, preferredRange: 22, minTier: 2, maxTier: 5, nextHealAt: 0 },
  berserker:  { kind: "berserker",  code: "狂戰", name: "雙持狂戰士",   hp: 105, armor: 25,  dmg: 17, speedMps: 4.1,  range: 18,  attackMs: 850,  riot: false, preferredRange: 6,  minTier: 2, maxTier: 5 },
  wardog:     { kind: "wardog",     code: "戰犬", name: "機械戰犬",     hp: 75,  armor: 35,  dmg: 15, speedMps: 5.2,  range: 12,  attackMs: 780,  riot: false, preferredRange: 4,  minTier: 2, maxTier: 5, isLow: true, isZigzag: true },
  bomber:     { kind: "bomber",     code: "爆衝", name: "爆裂衝鋒兵",   hp: 88,  armor: 15,  dmg: 42, speedMps: 4.5,  range: 6,   attackMs: 900,  riot: false, preferredRange: 2,  minTier: 2, maxTier: 5, isSuicide: true, chainBlastM: 8 },
  shield:     { kind: "shield",     code: "盾衛", name: "重裝盾衛",     hp: 120, armor: 85,  dmg: 10, speedMps: 1.7,  range: 22,  attackMs: 1550, riot: true,  preferredRange: 7,  minTier: 3, maxTier: 6 },
  grenadier:  { kind: "grenadier",  code: "擲彈", name: "擲彈兵",       hp: 90,  armor: 30,  dmg: 18, speedMps: 1.9,  range: 55,  attackMs: 2400, riot: false, preferredRange: 30, minTier: 3, maxTier: 6, splashM: 9 },
  jammer:     { kind: "jammer",     code: "干擾", name: "電磁干擾兵",   hp: 95,  armor: 45,  dmg: 11, speedMps: 2.2,  range: 48,  attackMs: 1750, riot: false, preferredRange: 24, minTier: 3, maxTier: 6, isJammer: true },
  fpv_drone:  { kind: "fpv_drone",  code: "自爆機", name: "FPV 自殺無人機", hp: 42, armor: 5, dmg: 38, speedMps: 6.4,  range: 5,   attackMs: 800,  riot: false, preferredRange: 1,  minTier: 2, maxTier: 6, isFlying: true, isSuicide: true, splashM: 6 },
  stealth:    { kind: "stealth",    code: "隱匿", name: "光學迷彩特勤", hp: 82,  armor: 25,  dmg: 19, speedMps: 3.4,  range: 42,  attackMs: 1150, riot: false, preferredRange: 14, minTier: 3, maxTier: 6, isStealth: true },
  flamer:     { kind: "flamer",     code: "噴火", name: "噴火重裝兵",   hp: 135, armor: 95,  dmg: 20, speedMps: 1.85, range: 20,  attackMs: 1100, riot: false, preferredRange: 8,  minTier: 4, maxTier: 7, isFlamer: true },
  sniper:     { kind: "sniper",     code: "狙擊", name: "戰術狙擊手",   hp: 78,  armor: 20,  dmg: 22, speedMps: 1.4,  range: 110, attackMs: 2600, riot: false, preferredRange: 52, minTier: 4, maxTier: 7 },
  heavy_mg:   { kind: "heavy_mg",   code: "重機", name: "重型機槍兵",   hp: 155, armor: 120, dmg: 13, speedMps: 1.35, range: 68,  attackMs: 780,  riot: false, preferredRange: 28, minTier: 4, maxTier: 7 },
  commando:   { kind: "commando",   code: "精銳", name: "精銳突擊兵",   hp: 110, armor: 55,  dmg: 14, speedMps: 2.6,  range: 55,  attackMs: 1300, riot: false, preferredRange: 18, minTier: 4, maxTier: 7 },
  juggernaut: { kind: "juggernaut", code: "巨無霸", name: "重裝巨無霸", hp: 260, armor: 240, dmg: 16, speedMps: 1.15, range: 52,  attackMs: 680,  riot: false, preferredRange: 16, minTier: 5, maxTier: 7, isJuggernaut: true },
};

const VEHICLE_TIER_RANGES = {
  humvee: { minTier: 2, maxTier: 4, refTier: 3 },
  pickup: { minTier: 2, maxTier: 4, refTier: 3 },
  ugv:    { minTier: 3, maxTier: 5, refTier: 4 },
  apc:    { minTier: 4, maxTier: 6, refTier: 5 },
  ifv:    { minTier: 5, maxTier: 6, refTier: 5 },
  heli:   { minTier: 5, maxTier: 7, refTier: 6 },
  tank:   { minTier: 6, maxTier: 7, refTier: 7 },
};

const TEST_SITE_ID = "__test_site_local__";
const TEST_COOLDOWN_KEY = "ar_test_site_cd_v1";
const TEST_VARIANT_KEY = "ar_test_site_variant_v1";

let ctx = {
  getState: () => null, now: () => Date.now(), distMeters, offsetLatLng,
  fmtMMSS: (ms) => `${Math.max(0, Math.ceil(ms / 1000))}s`, showToast: () => {},
  onSitesUpdated: () => {}, onSlotUpdated: () => {},
  playTone: null, updateHudDom: null, syncSelf: null, renderSupplyStrip: null,
  onPlayerHit: null, onLootPickup: null, onSellAllLoot: null, onRepairGear: null,
  onTestVehicleFinished: null, onTestVehicleCleared: null,
  onTestRoadStart: null, onTestRoadFinished: null,
};

let activeAirdrop = null, nextAirdropAtMs = 0, nextCrateEventMs = 0, nextNpcSpawnMs = 0;
let testSite = null, testVariantId = localStorage.getItem(TEST_VARIANT_KEY) || "tower_normal";
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;

let v9Scene = {
  active: false, timeLeftSec: 300, spawnProtectionUntil: 0,
  bounty: null, activeNpc: null, activeContext: null,
  vehicles: [], npcs: [], crates: [], extractions: [],
  extractionRunId: "", extractionNextAmbushAt: 0, extractionNextCrateAt: 0,
  extractionLastAliveCount: 0, extractionZoneTier: 2,
  extractionLastDiff: "", extractionLastWarnMin: -1,
  roadMission: null,
  skirmish: null,
};
let idSeq = 1;
const nextV9Id = (p) => `${p}_${Date.now().toString(36)}_${idSeq++}`;

export function isNpcSafeModeActive() { return Boolean(v9Scene.activeNpc || v9Scene.roadMission); }
export function isSkirmishActive() { return Boolean(v9Scene.skirmish); }
export function hasActiveTestVehicle() { return v9Scene.vehicles.some((v) => v && v.isTestEntity && v.hp > 0); }
export function clearTestVehicles() { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v?.isTestEntity); }

// ── 檢查 NPC 時段排程（支援 UTC+8 星期與跨夜時段如 [18, 2]） ──
function isEventScheduleActive(evt, now = ctx.now()) {
  if (!evt) return false;
  const d = new Date(now + TZ_OFFSET_MS);
  const dow = d.getUTCDay();
  const hr = d.getUTCHours();
  if (Array.isArray(evt.daysOfWeek) && evt.daysOfWeek.length > 0 && !evt.daysOfWeek.includes(dow)) {
    return false;
  }
  if (Array.isArray(evt.hours) && evt.hours.length === 2) {
    const [startH, endH] = evt.hours;
    if (startH <= endH) {
      if (hr < startH || hr >= endH) return false;
    } else {
      if (hr < startH && hr >= endH) return false;
    }
  }
  return true;
}

function rollTierInRange(lo, hi, decay = 0.58) {
  const minT = clamp(Math.round(lo), 1, 7);
  const maxT = clamp(Math.round(hi), minT, 7);
  if (minT === maxT) return minT;
  const weights = [];
  let total = 0;
  for (let t = minT; t <= maxT; t++) {
    const w = Math.pow(decay, t - minT);
    weights.push({ t, w });
    total += w;
  }
  let r = Math.random() * total;
  for (const item of weights) {
    r -= item.w;
    if (r <= 0) return item.t;
  }
  return minT;
}

function resolveMobIndividualTier(base, diffRange) {
  const bMin = base.minTier || 1;
  const bMax = base.maxTier || 4;
  const dMin = Array.isArray(diffRange) ? diffRange[0] : 1;
  const dMax = Array.isArray(diffRange) ? diffRange[1] : 4;
  const lo = Math.max(bMin, dMin);
  const hi = Math.min(bMax, dMax);
  if (lo <= hi) return rollTierInRange(lo, hi);
  return dMin > bMax ? bMax : bMin;
}

function getDifficultyRange(modeId, difficulty) {
  if (modeId === "extraction") {
    return difficulty === "hard" ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
  }
  if (difficulty === "hell") return DIFFICULTY_TIER_RANGES.hell;
  if (difficulty === "hard") return DIFFICULTY_TIER_RANGES.hard;
  return DIFFICULTY_TIER_RANGES.normal;
}

export function getExtractionCycleInfo(now = ctx.now(), siteId = "") {
  const localMs = now + TZ_OFFSET_MS;
  const sid = typeof siteId === "object" ? String(siteId?.id || "") : String(siteId || "");
  const phaseOffsetMs = sid ? (hashSiteSeed(`ext_phase_${sid}`, 0) % 12) * 30 * 60 * 1000 : 0;
  const posInCycle = (((localMs + phaseOffsetMs) % EXTRACTION_CYCLE_MS) + EXTRACTION_CYCLE_MS) % EXTRACTION_CYCLE_MS;
  const isHard = posInCycle >= EXTRACTION_NORMAL_MS;
  const remainMs = isHard ? (EXTRACTION_CYCLE_MS - posInCycle) : (EXTRACTION_NORMAL_MS - posInCycle);
  const remainMin = Math.max(1, Math.ceil(remainMs / 60000));
  const nextLabel = isHard ? "普通 (T1~T4)" : "困難 (T5~T7)";
  return {
    difficulty: isHard ? "hard" : "normal",
    isHard,
    label: isHard ? "困難 (T5~T7)" : "普通 (T1~T4)",
    nextLabel,
    remainMs,
    remainMin,
    warnText: remainMin <= 15 ? `即將在 ${remainMin} 分後更換為${nextLabel}` : "",
  };
}

export function getActiveExtractionPoint() {
  return (v9Scene.extractions && v9Scene.extractions.length > 0) ? v9Scene.extractions[0] : null;
}

export function addLootBagItem(st, item) {
  if (!st || !item) return false;
  if (!Array.isArray(st.lootBag)) st.lootBag = [];
  const isRaidGear = item.kind === "raidWeapon" || item.kind === "raidMod";
  if (isRaidGear) {
    st.lootBag.push({ ...item, count: 1 });
    return true;
  }
  const maxStack = (typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("loot", item.id || item.tier)) || 3;
  const existing = st.lootBag.find((x) => x && x.id === item.id && x.kind !== "raidWeapon" && x.kind !== "raidMod" && (x.count || 1) < maxStack);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    return true;
  }
  st.lootBag.push({ ...item, count: 1 });
  return true;
}

function getRelativeDirMeta(targetBearing, playerHeading) {
  const rel = diffDeg(targetBearing, playerHeading || 0);
  if (Math.abs(rel) <= 22.5) return { arrow: "⬆️", label: "前方" };
  if (rel > 22.5 && rel <= 67.5) return { arrow: "↗️", label: "右前" };
  if (rel > 67.5 && rel <= 112.5) return { arrow: "➡️", label: "右側" };
  if (rel > 112.5 && rel <= 157.5) return { arrow: "↘️", label: "右後" };
  if (rel < -22.5 && rel >= -67.5) return { arrow: "↖️", label: "左前" };
  if (rel < -67.5 && rel >= -112.5) return { arrow: "⬅️", label: "左側" };
  if (rel < -112.5 && rel >= -157.5) return { arrow: "↙️", label: "左後" };
  return { arrow: "⬇️", label: "後方" };
}

function getCardinalZh(deg) {
  const dirs = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
  return dirs[Math.round(normDeg(deg) / 45) % 8];
}

export function getActiveMissionTracker(playerState, now = ctx.now()) {
  if (!playerState) return null;

  if (v9Scene.skirmish) {
    const sk = v9Scene.skirmish;
    const remainMs = Math.max(0, sk.expiresAt - now);
    let nearestMob = null, nearestD = Infinity;
    for (const m of (playerState.dungeonEnemies || [])) {
      if (!m || !m.isSkirmishMob || m.hp <= 0) continue;
      const d = distMeters(playerState.lat, playerState.lng, m.dispLat ?? m.lat, m.dispLng ?? m.lng);
      if (d < nearestD) { nearestD = d; nearestMob = m; }
    }
    const bear = nearestMob
      ? bearingDeg(playerState.lat, playerState.lng, nearestMob.dispLat ?? nearestMob.lat, nearestMob.dispLng ?? nearestMob.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);

    return {
      kind: "skirmish",
      badge: `⚡ 60 秒遭遇戰 · 剩 ${ctx.fmtMMSS(remainMs)}`,
      title: `清剿遭遇戰敵軍 (${sk.done}/${sk.goal})`,
      stepHint: nearestMob
        ? `目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · [T${nearestMob.tier || 1}] ${nearestMob.name}`
        : "正在確認剩餘目標…",
      rewardText: `報酬：+${sk.rewardCoins}幣 / 簡易補給x1 / 基礎材料x1`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs,
      progressPct: clamp(Math.round((sk.done / Math.max(1, sk.goal)) * 100), 0, 100),
    };
  }

  if (v9Scene.roadMission) {
    const rm = v9Scene.roadMission;
    let target = null;
    if (rm.taskType === "collect") {
      target = (v9Scene.crates || []).find((c) => c && !c.opened && c.isRoadQuestItem) || null;
    } else {
      target = (playerState.dungeonEnemies || []).find((m) => m && m.isRoadQuestMob && m.hp > 0) || null;
    }

    const tLat = target ? (target.dispLat ?? target.lat) : null;
    const tLng = target ? (target.dispLng ?? target.lng) : null;
    const distM = tLat != null ? Math.round(distMeters(playerState.lat, playerState.lng, tLat, tLng)) : 0;
    const bear = tLat != null ? bearingDeg(playerState.lat, playerState.lng, tLat, tLng) : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);

    const isCollect = rm.taskType === "collect";
    const stepHint = target
      ? (isCollect
        ? (distM <= INTERACT_RANGE_CRATE_M
          ? "已抵達物資箱旁！請點擊下方「🎯 回收任務物資箱」"
          : `往 ${rel.arrow} ${rel.label}（${cardZh}）走 ${distM}m 回收金標物資箱`)
        : `往 ${rel.arrow} ${rel.label}（${cardZh}）${distM}m 擊倒「🎯任務·道路游擊兵」`)
      : "正在產生下一個任務目標…";

    return {
      kind: "road",
      badge: rm.isTest ? "🧪 測試道路委託（無獎勵・結束還原）" : "🚶 道路委託（PvP 免傷）",
      title: isCollect
        ? `回收任務物資箱 (${rm.done}/${rm.goal})`
        : `清剿道路游擊兵 (${rm.done}/${rm.goal})`,
      stepHint,
      rewardText: rm.isTest ? "測試演練模式：結束自動回復狀態" : `報酬：+${rm.rewardCoins}幣 / 零件x2`,
      distM,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs: 0,
      progressPct: clamp(Math.round((rm.done / Math.max(1, rm.goal)) * 100), 0, 100),
    };
  }

  if (v9Scene.bounty && now < v9Scene.bounty.expiresAt) {
    const b = v9Scene.bounty;
    let nearestVeh = null, nearestD = Infinity;
    for (const v of (v9Scene.vehicles || [])) {
      if (!v || v.hp <= 0) continue;
      const d = distMeters(playerState.lat, playerState.lng, v.dispLat ?? v.lat, v.dispLng ?? v.lng);
      if (d < nearestD) { nearestD = d; nearestVeh = v; }
    }
    const bear = nearestVeh
      ? bearingDeg(playerState.lat, playerState.lng, nearestVeh.dispLat ?? nearestVeh.lat, nearestVeh.dispLng ?? nearestVeh.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);
    const remainMs = Math.max(0, b.expiresAt - now);

    return {
      kind: "bounty",
      badge: `🎯 緊急懸賞 · 剩 ${ctx.fmtMMSS(remainMs)}`,
      title: "擊毀敵方巡邏載具",
      stepHint: nearestVeh
        ? `目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · HP ${Math.round(nearestVeh.hp)}`
        : "請警戒周圍尋找敵方巡邏載具",
      rewardText: `報酬：+${b.rewardCoins}幣`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs,
      progressPct: clamp(Math.round((remainMs / 180000) * 100), 0, 100),
    };
  }

  return null;
}

export function abandonActiveMission(playerState) {
  if (v9Scene.skirmish) {
    endSkirmishRun(playerState, false, "✖ 已撤出 60 秒遭遇戰（未扣除今日次數，附 5 秒保護）");
    return true;
  }
  if (v9Scene.roadMission) {
    const rm = v9Scene.roadMission;
    const wasTest = Boolean(rm.isTest);
    const npcId = rm.npcId;
    v9Scene.crates = (v9Scene.crates || []).filter((c) => !c?.isRoadQuestItem);
    if (Array.isArray(playerState?.dungeonEnemies)) {
      playerState.dungeonEnemies = playerState.dungeonEnemies.filter((m) => !m?.isRoadQuestMob);
    }
    if (wasTest && npcId) {
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId && !n.isTestEntity);
    }
    v9Scene.roadMission = null;
    if (wasTest) {
      ctx.onTestRoadFinished?.(false);
    } else {
      if (playerState) playerState.forcedShieldUntil = Math.max(playerState.forcedShieldUntil || 0, ctx.now() + 5000);
      ctx.showToast?.("✖ 已放棄道路委託任務（強制開啟 5 秒自動保護）", 2000);
    }
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return true;
  }
  if (v9Scene.bounty) {
    v9Scene.bounty = null;
    ctx.showToast?.("✖ 已放棄巡邏載具緊急懸賞", 1800);
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return true;
  }
  return false;
}

function ensureCraftBags(st) {
  if (!st) return;
  if (!st.craftParts || typeof st.craftParts !== "object") st.craftParts = {};
  if (!st.parts || typeof st.parts !== "object") st.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
  ["t1", "t2", "t3", "t4"].forEach((k) => { st.parts[k] = Math.max(0, Number(st.parts[k] || 0)); });
  if (!st.tierBlueprints || typeof st.tierBlueprints !== "object") st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => { st.tierBlueprints[k] = Math.max(0, Number(st.tierBlueprints[k] || 0)); });
}

export function grantRandomCraftParts(st, count = 2, maxTier = 5, minTier = 1) {
  if (!st) return [];
  ensureCraftBags(st);
  const gained = [];
  for (let i = 0; i < count; i++) {
    const pt = (typeof window !== "undefined" && window.ItemDB?.rollCraftPart)
      ? window.ItemDB.rollCraftPart(maxTier, minTier)
      : { id: "p1_screw", icon: "🔩", tier: 1, name: { zh: "工業螺絲組" } };
    if (!pt) continue;
    const cap = (typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("craftPart", pt.id)) || 20;
    if ((st.craftParts[pt.id] || 0) < cap) {
      st.craftParts[pt.id] = (st.craftParts[pt.id] || 0) + 1;
      gained.push(`${pt.icon}[T${pt.tier}]${pt.name?.zh || pt.id}`);
    }
  }
  return gained;
}

function grantExtractionSupply(st, isHard = false) {
  if (!st || !window.ItemDB?.rollExtractionSupplyDrop) return null;
  const drop = window.ItemDB.rollExtractionSupplyDrop(isHard);
  if (!drop) return null;
  if (drop.kind === "inv") {
    st.inv = st.inv || {};
    const maxS = window.ItemDB.getItemStackLimit("inv", drop.id) || 15;
    st.inv[drop.id] = Math.min(maxS, Number(st.inv[drop.id] || 0) + drop.count);
  } else if (drop.kind === "ammo") {
    st.ammoReserve = st.ammoReserve || {};
    st.ammoReserve[drop.id] = Math.min(360, Number(st.ammoReserve[drop.id] || 0) + drop.count);
  }
  return drop.label;
}

function rollRaidGearItem(tier = 2, isHard = false) {
  const weapons = Array.isArray(window.WEAPONS_DATA) ? window.WEAPONS_DATA : [];
  const atts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  if (weapons.length === 0) return null;

  const targetTier = clamp(isHard ? Math.max(2, tier) : Math.min(3, tier), 1, 4);
  const wPool = weapons.filter((w) => Number(w.tier || 1) <= targetTier);
  const wPick = (wPool.length ? wPool : weapons)[Math.floor(Math.random() * (wPool.length ? wPool.length : weapons.length))];
  const wName = typeof wPick.name === "object" ? (wPick.name.zh || wPick.id) : String(wPick.name || wPick.id);
  const wCatLabel = CAT_LABELS_ZH[wPick.cat] || "槍械";

  if (atts.length > 0 && Math.random() < 0.72) {
    const aPool = atts.filter((a) => Number(a.tier || 1) <= targetTier);
    const aPick = (aPool.length ? aPool : atts)[Math.floor(Math.random() * (aPool.length ? aPool.length : atts.length))];
    const mName = typeof aPick.name === "object" ? (aPick.name.zh || aPick.id) : String(aPick.name || aPick.id);
    const wgt = Number(aPick.weight || 0.28);
    const eqCoins = Math.max(45, Math.round((Number(aPick.tier || 1) * 55)));
    return {
      id: `rmod_${wPick.id}_${aPick.id}_${Date.now().toString(36)}`,
      kind: "raidMod",
      tier: Number(aPick.tier || 1),
      icon: "🔧",
      weaponId: String(wPick.id),
      weaponName: wName.split(" ")[0],
      weaponCatLabel: wCatLabel,
      modId: String(aPick.id),
      modName: mName,
      name: `${wName.split(" ")[0]}/${mName}`,
      weight: wgt,
      sellCoins: eqCoins,
      count: 1,
    };
  }

  const wgt = Number(wPick.weight || 2.8);
  const eqCoins = Math.max(120, Math.round(Number(wPick.tier || 1) * 140));
  return {
    id: `rwp_${wPick.id}_${Date.now().toString(36)}`,
    kind: "raidWeapon",
    tier: Number(wPick.tier || 1),
    icon: "🔫",
    weaponId: String(wPick.id),
    weaponName: wName.split(" ")[0],
    weaponCatLabel: wCatLabel,
    name: wName.split(" ")[0],
    weight: wgt,
    sellCoins: eqCoins,
    count: 1,
  };
}

export function grantExtractionMobKillDrop(st, mob) {
  if (!st || !mob || isInTestDungeon(st)) return;
  const tier = clamp(Number(mob.tier || 1), 1, 7);
  const isHard = tier >= 5;
  const coinReward = Math.round(12 + Math.pow(tier, 1.45) * 9 + (mob.isBoss ? 65 : 0));
  const ptsReward = Math.max(1, Math.round(tier * 1.35));
  st.coins = (st.coins || 0) + coinReward;
  st.points = (st.points || 0) + ptsReward;

  const tags = [`+${coinReward}幣`, `+${ptsReward}分`];
  if (Math.random() < 0.38 + tier * 0.06) {
    const supLbl = grantExtractionSupply(st, isHard);
    if (supLbl) tags.push(supLbl);
  }
  if (Math.random() < 0.22 + tier * 0.07) {
    const maxPartT = clamp(Math.ceil(tier * 0.72), 1, 5);
    const minPartT = isHard ? Math.max(2, maxPartT - 2) : 1;
    const pts = grantRandomCraftParts(st, tier >= 6 ? 2 : 1, maxPartT, minPartT);
    if (pts.length) tags.push(pts[0]);
  }
  ctx.showToast?.(`💀 擊倒 [T${tier}]${mob.name}：${tags.join(" · ")}`, 2200);
}

function isInTestDungeon(st) { return Boolean(st?.inDungeon && st?.dungeon?.site?.isTest); }

export function initDungeon(options) {
  ctx = { ...ctx, ...options };
  loadOsmCache();
  document.getElementById("btn-context-action")?.addEventListener("click", triggerContextAction);
  document.getElementById("btn-npc-close")?.addEventListener("click", closeNPCDialog);
}

export async function refreshNearbyParkSites(lat, lng, force = false) {
  return refreshOsmSitesRaw(lat, lng, force, () => ctx.onSitesUpdated?.());
}

export function getDungeonStats() {
  return {
    osmCount: getOsmSites().length,
    osmStatus: getOsmStatus(),
    hasAirdrop: Boolean(activeAirdrop),
    testEnabled: Boolean(testSite),
    testVariantId,
    nextRotationMs: getNextRotationMs(ctx.now()),
    v9Vehicles: v9Scene.vehicles.filter((v) => v.hp > 0).length,
    v9Npcs: v9Scene.npcs.length,
    v9Crates: v9Scene.crates.filter((c) => !c.opened).length,
    militaryZonesCount: getMilitaryZonesCount(),
  };
}

export function getTestSiteVariant() { return testVariantId; }

export function setTestSiteVariant(variantId) {
  if (!DUNGEON_VARIANTS.some((v) => v.id === variantId)) return;
  testVariantId = variantId;
  try { localStorage.setItem(TEST_VARIANT_KEY, variantId); } catch (_) {}
  if (testSite) {
    testSite.forcedVariantId = variantId;
    testSite.radiusM = variantId === "extraction_park" ? EXTRACTION_PARK_RADIUS_M : SITE_TRIGGER_M;
  }
}

export function setTestSiteEnabled(enabled, lat, lng, heading = 0) {
  if (enabled) {
    const pos = offsetLatLng(lat, lng, 3, heading);
    testSite = {
      id: TEST_SITE_ID, name: "室內測試據點", category: "測試場地（無獎勵）",
      lat: pos.lat, lng: pos.lng, isTest: true, forcedVariantId: testVariantId,
      radiusM: testVariantId === "extraction_park" ? EXTRACTION_PARK_RADIUS_M : SITE_TRIGGER_M,
    };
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

export function spawnAirdropNow(lat, lng) {
  const now = ctx.now();
  const roadPt = pickRoadsidePoint(lat, lng, 35, 95);
  const distM = distMeters(lat, lng, roadPt.lat, roadPt.lng);
  const isHard = Math.random() < 0.45;
  activeAirdrop = {
    id: "airdrop_active", name: isHard ? "高價值空投·困難" : "高價值空投·普通",
    category: "街道隨機空投", lat: roadPt.lat, lng: roadPt.lng,
    isAirdrop: true, difficulty: isHard ? "hard" : "normal", expiresAt: now + AIRDROP_DURATION_MS,
  };
  nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
  ctx.onSitesUpdated?.();
  ctx.showToast(
    isHard
      ? `🟥 緊急高價值空投！困難紅箱已突發降落於路邊 ${Math.round(distM)}m`
      : `📦 高價值空投已突發降落於路邊 ${Math.round(distM)}m！開啟地圖查看`,
    2800
  );
}

export function removeActiveAirdrop() { activeAirdrop = null; ctx.onSitesUpdated?.(); }

export function stepAirdropSpawner(lat, lng, inDungeon, now = ctx.now()) {
  if (activeAirdrop && now >= activeAirdrop.expiresAt) { activeAirdrop = null; ctx.onSitesUpdated?.(); }
  if (inDungeon || activeAirdrop) return;
  if (!nextAirdropAtMs) {
    nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
    return;
  }
  if (now >= nextAirdropAtMs) spawnAirdropNow(lat, lng);
}

function hashSiteSeed(siteId, slotIdx) {
  const str = `${siteId}_${slotIdx}`; let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function getDailyRotationInfo(now = ctx.now()) {
  const localMs = now + TZ_OFFSET_MS;
  const dayIdx = Math.floor(localMs / 86400000);
  const dailyOffsetMs = (hashSiteSeed("daily_rot_shift", dayIdx) % 24) * 10 * 60 * 1000;
  const shifted = Math.max(0, localMs - dailyOffsetMs);
  const slotIdx = Math.floor(shifted / ROTATION_MS);
  const remainMs = ROTATION_MS - (shifted % ROTATION_MS);
  return { dayIdx, slotIdx, remainMs };
}

export function getAllDungeonSites(now = ctx.now()) {
  const osm = getOsmSites();
  const base = osm.length > 0 ? osm : FALLBACK_PARKS;
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const largeOnes = base.filter((s) => s.isLargePark);
  const smallOnes = base.filter((s) => !s.isLargePark);

  let activeSmalls = smallOnes.filter((s) => (hashSiteSeed(`${s.id}_open_${dayIdx}`, slotIdx) % 100) < 65);
  if (smallOnes.length > 0 && activeSmalls.length === 0) {
    const sorted = smallOnes.slice().sort((a, b) => hashSiteSeed(`${a.id}_fb_${dayIdx}`, slotIdx) - hashSiteSeed(`${b.id}_fb_${dayIdx}`, slotIdx));
    activeSmalls = sorted.slice(0, Math.min(2, sorted.length));
  }

  const list = [...largeOnes, ...activeSmalls];
  if (activeAirdrop) list.push(activeAirdrop);
  if (testSite) list.push(testSite);
  return list;
}

export function getSiteById(id) { return getAllDungeonSites().find((s) => s.id === id) || null; }
export function getNextRotationMs(now = ctx.now()) { return getDailyRotationInfo(now).remainMs; }

export function getSiteVariant(site, now = ctx.now()) {
  if (site?.isAirdrop) {
    const diff = site.difficulty === "hard" ? "hard" : "normal";
    return DUNGEON_VARIANTS.find((v) => v.id === `airdrop_${diff}`) || DUNGEON_VARIANTS[5];
  }
  if (site?.isTest && site.forcedVariantId) {
    const found = DUNGEON_VARIANTS.find((v) => v.id === site.forcedVariantId);
    if (found) {
      if (found.modeId === "extraction") {
        const cyc = getExtractionCycleInfo(now, site.id);
        return { ...found, difficulty: cyc.difficulty, label: `大型公園突圍·${cyc.isHard ? "困難" : "普通"}` };
      }
      return found;
    }
  }
  if (site?.isLargePark) {
    const base = DUNGEON_VARIANTS.find((v) => v.id === "extraction_park") || DUNGEON_VARIANTS[7];
    const cyc = getExtractionCycleInfo(now, site.id);
    return {
      ...base,
      difficulty: cyc.difficulty,
      label: cyc.isHard ? "大型公園突圍·困難 (T5~T7)" : "大型公園突圍·普通 (T1~T4)",
      shortTag: cyc.isHard ? "突圍·困" : "突圍·普",
      color: cyc.isHard ? "#f97316" : "#10b981",
    };
  }
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const roll = hashSiteSeed(`${site?.id || "site"}_var_${dayIdx}`, slotIdx) % 100;
  let vid = "tower_normal";
  if (roll < 32) vid = "tower_normal";
  else if (roll < 60) vid = "boss_normal";
  else if (roll < 76) vid = "tower_hard";
  else if (roll < 90) vid = "boss_hard";
  else vid = "boss_hell";
  return DUNGEON_VARIANTS.find((v) => v.id === vid) || DUNGEON_VARIANTS[0];
}

export function getRequiredKeyMeta(difficulty) {
  if (difficulty === "hell") return { keyId: "hellKey", name: "地獄副本鑰匙", icon: "🗝️", price: 400, cdHours: 4, failMin: 240 };
  return { keyId: "dungeonKey", name: "副本鑰匙", icon: "🔑", price: 150, cdHours: 4, failMin: 240 };
}

export function getCooldownMs() { return SLOT_COOLDOWN_MS; }
export function getFailCooldownMs() { return FAIL_COOLDOWN_MS; }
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
  if (!site || site.isLargePark) return null;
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
  if (site?.isLargePark) {
    return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot: null };
  }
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
  if (!site || site.isTest || site.isAirdrop || site.isLargePark) return { ok: false, hasTeamSlot: false };
  const slot = getRawSlot(site, now);
  if (!slot || slot.status !== "active" || !slot.ownerUid || slot.ownerUid === playerState?.uid) return { ok: false, hasTeamSlot: false };
  if (!playerState?.partyKey || !slot.partyKey || slot.partyKey !== playerState.partyKey) return { ok: false, hasTeamSlot: false };
  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  const maxJoinD = Math.max(SITE_TRIGGER_M, site.radiusM || SITE_TRIGGER_M);
  if (dist > maxJoinD) return { ok: true, hasTeamSlot: true, slot, error: `需走近至 ${maxJoinD}m 內才可加入共鬥（目前 ${Math.round(dist)}m）` };
  return { ok: true, hasTeamSlot: true, slot };
}

export async function tryClaimSiteSlot(db, fb, site, modeId, difficulty, useKey, playerState) {
  const now = ctx.now();
  if (!site) return { ok: false, error: "找不到指定據點" };

  if (modeId === "road_npc") {
    spawnRoadNpcEvent(playerState.lat, playerState.lng, playerState.heading || 0, true);
    return { ok: false, error: "已於前方生成「測試道路 NPC 事件」（無獎勵・結束後自動消失並還原狀態）！" };
  }

  if (site.isTest) {
    return { ok: true, runId: `test_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };
  }

  if (site.isLargePark || modeId === "extraction") {
    const dist = getDistanceToLargeParkBoundary(playerState.lat, playerState.lng, site);
    if (dist > EXTRACTION_ENTRANCE_OPEN_M) {
      return { ok: false, error: `需走近公園任一邊界 ${EXTRACTION_ENTRANCE_OPEN_M}m 內才可開啟突圍（目前距邊界 ${dist.toFixed(1)}m）` };
    }
    return { ok: true, runId: `ext_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };
  }

  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_OPEN_M) {
    return { ok: false, error: `需走近至 ${SITE_OPEN_M}m 內才可開啟副本（目前 ${dist.toFixed(1)}m）` };
  }

  if (site.isAirdrop) {
    return { ok: true, runId: `air_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };
  }

  const slot = getRawSlot(site, now);
  if (slot && slot.status === "active" && slot.ownerUid !== playerState.uid) {
    return { ok: false, error: `場地正由 ${slot.ownerName || "其他隊伍"} 挑戰中` };
  }

  let consumedKey = false, consumedKeyId = null, prevCooldownUntil = 0;
  if (slot && slot.status === "cooldown" && slot.cooldownUntil > now) {
    prevCooldownUntil = slot.cooldownUntil;
    if (!useKey) return { ok: false, error: `場地已鎖定 4 小時（剩 ${ctx.fmtMMSS(slot.cooldownUntil - now)}）` };
    const keyMeta = getRequiredKeyMeta(difficulty);
    if (!playerState.devTestMode && Number(playerState.inv?.[keyMeta.keyId] || 0) <= 0) {
      return { ok: false, error: `${keyMeta.name}不足` };
    }
    consumedKey = !playerState.devTestMode;
    consumedKeyId = keyMeta.keyId;
  }

  const runId = `run_${now}_${Math.random().toString(36).slice(2, 7)}`;
  if (db && fb?.doc && fb?.setDoc) {
    try {
      await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), {
        siteId: site.id, siteName: site.name, status: "active", runId, mode: modeId, difficulty,
        ownerUid: playerState.uid, ownerName: playerState.codename || "特勤", partyKey: playerState.partyKey || "",
        wave: 1, maxWaves: DUNGEON_MODES[modeId]?.waves === Infinity ? 999 : (DUNGEON_MODES[modeId]?.waves || 1),
        teamCount: 1, participants: [playerState.uid],
        startedAt: now, expiresAt: now + SLOT_EXPIRE_MS, updatedAt: now,
      }, { merge: true });
    } catch (_) {}
  }
  return { ok: true, runId, consumedKey, consumedKeyId, prevCooldownUntil };
}

export async function syncHostSlotState(db, fb, site, payload) {
  if (!db || !fb?.doc || !fb?.setDoc || !site || site.isTest || site.isAirdrop || site.isLargePark) return;
  try {
    await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), {
      siteId: site.id, status: "active", ...payload, updatedAt: ctx.now(),
    }, { merge: true });
  } catch (_) {}
}

export async function releaseSiteSlot(db, fb, site, playerState, cleared, prevCooldownUntil, difficulty, opts = {}) {
  const now = ctx.now();
  if (!site) return;

  const isExtraction = Boolean(site.isLargePark || playerState?.dungeon?.modeId === "extraction");
  if (isExtraction) {
    v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isExtractionPatrol);
    v9Scene.extractions = [];
    v9Scene.extractionRunId = "";
    v9Scene.extractionLastDiff = "";
    v9Scene.extractionLastWarnMin = -1;
    return;
  }
  if (site.isTest) { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isTestEntity); writeTestCooldown(0); return; }
  if (site.isAirdrop) return;

  const lockUntil = now + SLOT_COOLDOWN_MS;
  slotDocsMap.set(site.id, { siteId: site.id, status: "cooldown", cooldownUntil: lockUntil, updatedAt: now });
  ctx.onSitesUpdated?.();

  if (!db || !fb?.doc || !fb?.setDoc) return;
  try {
    await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), {
      siteId: site.id, status: "cooldown", cooldownUntil: lockUntil,
      clearedRunId: cleared ? (opts.runId || "") : "", failedRunId: !cleared ? (opts.runId || "") : "",
      leaderUid: opts.leaderUid || playerState?.uid || "", participants: opts.participants || [],
      mobs: [], updatedAt: now,
    }, { merge: true });
  } catch (_) {}
}

export function buildDungeonMapMarkers(playerState, onSelectSite, now = ctx.now()) {
  const sites = getAllDungeonSites(now);
  return sites.map((site) => {
    const variant = getSiteVariant(site, now);
    const st = getSiteStatus(site, playerState, now);
    const joinInfo = canJoinActiveSlot(site, playerState, now);
    return {
      id: site.id, name: site.name, lat: site.lat, lng: site.lng,
      centerLat: site.centerLat ?? site.lat, centerLng: site.centerLng ?? site.lng,
      polygon: site.polygon || null, areaHa: site.areaHa || 0, radiusM: site.radiusM || SITE_TRIGGER_M,
      icon: site.isAirdrop ? (variant.difficulty === "hard" ? "🟥" : "📦") : variant.icon,
      label: `${site.name} [${variant.shortTag}]`, variantId: variant.id,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status, difficulty: variant.difficulty,
      isAirdrop: Boolean(site.isAirdrop), isTest: Boolean(site.isTest),
      isSmall: Boolean(site.isSmall), isLargePark: Boolean(site.isLargePark),
      expiresAt: site.expiresAt || 0, site, onClick: () => onSelectSite?.(site),
    };
  });
}
// ====== 上半部結束（請接續貼上下半部） ======
function createMobFromArchetype(kindKey, siteLat, siteLng, diffRange, teamMult, floor, now, idx = 0, forcedTier = null) {
  const base = MOB_ARCHETYPES[kindKey] || MOB_ARCHETYPES.grunt;
  const tier = forcedTier != null ? clamp(forcedTier, 1, 7) : resolveMobIndividualTier(base, diffRange);
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[1];
  const dist = clamp(16 + Math.random() * 24, 12, 46);
  const pos = offsetLatLng(siteLat, siteLng, dist, Math.random() * 360);
  const maxHp = Math.round(base.hp * tm.hp * teamMult);
  const maxArmor = Math.round(base.armor * tm.armor * teamMult);
  const id = `mob_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
  return {
    id, kind: base.kind, code: base.code, name: base.name, tier,
    appearance: generateAppearanceFromSeed(id),
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, floor: floor || 1,
    heading: Math.random() * 360, facing: Math.random() * 360,
    hp: maxHp, maxHp, armor: maxArmor, maxArmor, dmg: Math.round(base.dmg * tm.dmg),
    speedMps: base.speedMps, range: base.range, attackMs: base.attackMs,
    riot: Boolean(base.riot), riotActive: Boolean(base.riot), preferredRange: base.preferredRange,
    isFlying: Boolean(base.isFlying), isJammer: Boolean(base.isJammer), isFlamer: Boolean(base.isFlamer),
    isLow: Boolean(base.isLow), isZigzag: Boolean(base.isZigzag),
    isSuicide: Boolean(base.isSuicide), chainBlastM: base.chainBlastM || 0,
    isStealth: Boolean(base.isStealth), isJuggernaut: Boolean(base.isJuggernaut),
    strafeDir: Math.random() < 0.5 ? 1 : -1, nextStrafeAt: now + (base.isZigzag ? 750 : 2000) + Math.random() * 1800,
    nextAttackAt: now + 1400 + Math.random() * 1200, splashM: base.splashM || 0,
    stunUntil: 0, aggroUid: "", aggroUntil: 0, isBoss: false,
  };
}

function createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now) {
  const isHell = difficulty === "hell", isHard = difficulty === "hard";
  const tier = isHell ? rollTierInRange(6, 7, 0.55) : (isHard ? rollTierInRange(5, 7, 0.55) : rollTierInRange(5, 6, 0.40));
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[5];
  const refTm = ENEMY_TIER_MULT[5];
  const scaleHp = tm.hp / refTm.hp;
  const scaleArm = tm.armor / refTm.armor;
  const scaleDmg = tm.dmg / refTm.dmg;

  const pos = offsetLatLng(siteLat, siteLng, 26, Math.random() * 360);
  const baseHp = isHell ? 2400 : (isHard ? 1450 : 950);
  const baseArm = isHell ? 820 : (isHard ? 460 : 260);
  const maxHp = Math.round(baseHp * scaleHp * teamMult);
  const maxArmor = Math.round(baseArm * scaleArm * teamMult);
  return {
    id: `boss_${now}_${Math.random().toString(36).slice(2, 5)}`,
    kind: "boss", code: isHell ? "獄王" : "首領",
    name: isHell ? "地獄裝甲首領" : (isHard ? "重裝突擊首領" : "據點指揮官"), tier,
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, floor: floor || 1,
    heading: Math.random() * 360, facing: Math.random() * 360,
    hp: maxHp, maxHp, armor: maxArmor, maxArmor,
    dmg: Math.round((isHell ? 24 : (isHard ? 18 : 14)) * scaleDmg),
    ultDmg: Math.round((isHell ? 82 : (isHard ? 58 : 45)) * scaleDmg),
    speedMps: isHell ? 2.2 : 1.85, range: 58, attackMs: isHell ? 1250 : 1500,
    riot: false, riotActive: false, preferredRange: 18, strafeDir: 1,
    nextStrafeAt: now + 2600, nextAttackAt: now + 2200, nextUltAt: now + 9000,
    chargeEndAt: 0, enraged: false, summonMarks: isHell ? [0.7, 0.35] : [0.5],
    stunUntil: 0, aggroUid: "", aggroUntil: 0, isBoss: true,
  };
}

export function buildWaveMobs(modeId, difficulty, wave, siteLat, siteLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const diffRange = getDifficultyRange(modeId, difficulty);
  const extraMembers = Math.max(0, Math.floor(teamCount) - 1);
  const teamMult = 1 + extraMembers * 0.45;
  const extraCount = Math.min(4, extraMembers);
  const mobs = [];

  if (modeId === "boss") {
    mobs.push(createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now));
    const guards = difficulty === "hell"
      ? ["juggernaut", "stealth", "medic", "fpv_drone", "jammer"]
      : (difficulty === "hard" ? ["shield", "wardog", "medic", "bomber"] : ["grunt", "drone", "wardog", "shield"]);
    const totalGuards = guards.length + extraCount;
    for (let i = 0; i < totalGuards; i++) {
      mobs.push(createMobFromArchetype(guards[i % guards.length], siteLat, siteLng, diffRange, teamMult, floor, now, i + 1));
    }
    return mobs;
  }

  if (modeId === "extraction") {
    const isHard = difficulty === "hard";
    const extRange = isHard ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
    const pool = isHard
      ? ["juggernaut", "stealth", "fpv_drone", "heavy_mg", "flamer", "jammer", "sniper", "commando", "bomber"]
      : ["grunt", "rusher", "drone", "wardog", "bomber", "flanker", "berserker", "medic", "shield"];
    v9Scene.extractionZoneTier = isHard ? 4 : 2;
    const initCount = (isHard ? 4 : 3) + extraCount;
    for (let i = 0; i < initCount; i++) {
      const k = pool[Math.floor(Math.random() * pool.length)];
      const mob = createMobFromArchetype(k, siteLat, siteLng, extRange, teamMult, floor, now, i);
      mob.isExtractionMob = true;
      mobs.push(mob);
    }
    return mobs;
  }

  const pool = modeId === "airdrop"
    ? (difficulty === "hard" ? ["juggernaut", "stealth", "fpv_drone", "heavy_mg", "jammer", "medic"] : ["grunt", "wardog", "bomber", "drone", "shield"])
    : (wave === 1 ? ["grunt", "rusher", "drone", "wardog", "bomber"] : ["commando", "stealth", "fpv_drone", "shield", "jammer", "juggernaut"]);
  const baseCount = modeId === "airdrop" ? (difficulty === "hard" ? 5 : 3) : (difficulty === "hell" ? 6 : (difficulty === "hard" ? 5 : 4));
  const count = baseCount + extraCount;
  const waveRange = wave > 1 ? [Math.min(diffRange[1], diffRange[0] + 1), diffRange[1]] : diffRange;
  for (let i = 0; i < count; i++) {
    mobs.push(createMobFromArchetype(pool[i % pool.length], siteLat, siteLng, waveRange, teamMult, floor, now, i));
  }
  return mobs;
}

export function buildBossSummonMobs(difficulty, bossLat, bossLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const diffRange = getDifficultyRange("boss", difficulty);
  const extraMembers = Math.max(0, Math.floor(teamCount) - 1);
  const teamMult = 1 + extraMembers * 0.35;
  const picks = difficulty === "hell" ? ["fpv_drone", "stealth", "bomber"] : ["wardog", "fpv_drone"];
  if (teamCount >= 3) picks.push(difficulty === "hell" ? "commando" : "bomber");
  return picks.map((k, i) => createMobFromArchetype(k, bossLat, bossLng, diffRange, teamMult, floor, now, 80 + i));
}

export function rescaleMobsForTeamCount(mobs, oldCount, newCount) {
  if (!Array.isArray(mobs) || newCount <= oldCount) return;
  const ratio = (1 + Math.max(0, newCount - 1) * 0.45) / Math.max(1, 1 + Math.max(0, oldCount - 1) * 0.45);
  mobs.forEach((m) => {
    if (!m || m.hp <= 0) return;
    m.maxHp = Math.round((m.maxHp || m.hp) * ratio);
    m.hp = Math.min(m.maxHp, Math.round(m.hp * ratio));
    if (m.maxArmor > 0) { m.maxArmor = Math.round(m.maxArmor * ratio); m.armor = Math.min(m.maxArmor, Math.round((m.armor || 0) * ratio)); }
  });
}

export function recordMobAggro(mob, attackerUid, now = ctx.now()) {
  if (!mob || !attackerUid) return;
  mob.aggroUid = attackerUid; mob.aggroUntil = now + 7000;
}

export function selectMobTarget(mob, aliveTargets, now = ctx.now()) {
  if (!mob || !Array.isArray(aliveTargets) || aliveTargets.length === 0) return null;
  if (mob.aggroUid && now < (mob.aggroUntil || 0)) {
    const aggroTgt = aliveTargets.find((t) => t.uid === mob.aggroUid);
    if (aggroTgt) return { target: aggroTgt, dist: distMeters(mob.lat, mob.lng, aggroTgt.lat, aggroTgt.lng) };
  }
  let best = null, bestDist = Infinity;
  for (const t of aliveTargets) {
    const d = distMeters(mob.lat, mob.lng, t.lat, t.lng);
    if (d < bestDist) { bestDist = d; best = t; }
  }
  return best ? { target: best, dist: bestDist } : null;
}

export function stepMedicHeal(mob, allMobs, now = ctx.now()) {
  if (!mob || mob.kind !== "medic" || now < (mob.nextHealAt || 0)) return null;
  let target = null, lowestRatio = 0.85;
  for (const m of allMobs) {
    if (!m || m.hp <= 0 || m.id === mob.id) continue;
    const ratio = m.hp / Math.max(1, m.maxHp || 100);
    if (ratio < lowestRatio) { lowestRatio = ratio; target = m; }
  }
  if (!target) return null;
  const rawAmt = Math.round(Math.max(18, (target.maxHp || 100) * 0.16));
  const amount = target.isBoss ? Math.min(180, rawAmt) : rawAmt;
  target.hp = Math.min(target.maxHp || 100, target.hp + amount);
  mob.nextHealAt = now + 6500;
  mob.healFxUntil = now + 1100;
  return { healed: true, targetName: target.name, amount };
}

export function stepMobMovement(mob, tgt, dist, site, now, dt) {
  if (!mob || !tgt) return;
  const bearToTgt = bearingDeg(mob.lat, mob.lng, tgt.lat, tgt.lng);
  const turnRate = mob.riot ? 36 : (mob.isFlying ? 170 : (mob.isZigzag ? 160 : 95));
  const curFacing = typeof mob.heading === "number" ? mob.heading : bearToTgt;
  const nextFacing = normDeg(curFacing + clamp(diffDeg(bearToTgt, curFacing), -turnRate * dt, turnRate * dt));
  mob.heading = nextFacing; mob.facing = nextFacing;

  if (now >= (mob.nextStrafeAt || 0)) {
    mob.strafeDir = (mob.strafeDir || 1) * -1;
    mob.nextStrafeAt = now + (mob.isZigzag ? 700 + Math.random() * 600 : 2000 + Math.random() * 2400);
  }

  let speed = mob.speedMps || 2.0;
  if (mob.isBoss && mob.enraged) speed *= 1.35;
  let moveBearing = bearToTgt;
  const pref = mob.preferredRange || 18;

  if (mob.isSuicide) {
    moveBearing = bearToTgt;
  } else if (mob.isZigzag) {
    moveBearing = dist > 6 ? normDeg(bearToTgt + (mob.strafeDir || 1) * 42) : bearToTgt;
  } else if (dist < pref * 0.65) {
    moveBearing = normDeg(bearToTgt + 180 + (mob.strafeDir || 1) * 35);
  } else if (dist <= pref * 1.25) {
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 90); speed *= 0.72;
  } else if (mob.kind === "flanker" || mob.kind === "drone" || mob.isStealth) {
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 35);
  }

  const nextPos = offsetLatLng(mob.lat, mob.lng, speed * dt, moveBearing);
  if (!site) { mob.lat = nextPos.lat; mob.lng = nextPos.lng; }
  else if (Array.isArray(site.polygon) && site.polygon.length >= 3) {
    if (isPointInPolygon(nextPos.lat, nextPos.lng, site.polygon)) { mob.lat = nextPos.lat; mob.lng = nextPos.lng; }
  } else {
    const maxR = site.isAirdrop ? AIRDROP_TRIGGER_M : (site.radiusM || SITE_TRIGGER_M);
    if (distMeters(site.lat, site.lng, nextPos.lat, nextPos.lng) <= maxR - 4) { mob.lat = nextPos.lat; mob.lng = nextPos.lng; }
  }
  mob.dispLat = mob.lat; mob.dispLng = mob.lng;
}

export function serializeMobs(mobs) {
  return (mobs || []).filter((m) => m && m.hp > 0).map((m) => ({
    id: m.id, kind: m.kind, code: m.code, name: m.name, tier: m.tier || 1,
    lat: Number(m.lat.toFixed(6)), lng: Number(m.lng.toFixed(6)), floor: m.floor || 1,
    heading: Math.round(m.heading || 0), hp: Math.round(m.hp), maxHp: Math.round(m.maxHp || m.hp),
    armor: Math.round(m.armor || 0), maxArmor: Math.round(m.maxArmor || 0),
    riot: Boolean(m.riot), isBoss: Boolean(m.isBoss), enraged: Boolean(m.enraged),
    chargeEndAt: m.chargeEndAt || 0, stunUntil: m.stunUntil || 0,
  }));
}

export function deserializeMobs(rawList, prevList = []) {
  const prevMap = new Map((prevList || []).map((m) => [m.id, m]));
  return (rawList || []).map((r) => {
    const prev = prevMap.get(r.id);
    return { ...r, facing: typeof r.heading === "number" ? r.heading : 0, riotActive: Boolean(r.riot), dispLat: prev ? prev.dispLat : r.lat, dispLng: prev ? prev.dispLng : r.lng };
  });
}

export function rollRandomDropItems(minCount = 1, maxCount = 2) {
  const totalW = DUNGEON_DROP_POOL.reduce((s, it) => s + it.weight, 0);
  const count = minCount + Math.floor(Math.random() * Math.max(1, maxCount - minCount + 1));
  const out = [];
  for (let i = 0; i < count; i++) {
    let roll = Math.random() * totalW, picked = DUNGEON_DROP_POOL[0];
    for (const item of DUNGEON_DROP_POOL) { roll -= item.weight; if (roll <= 0) { picked = item; break; } }
    out.push({ id: picked.id, name: picked.name, icon: picked.icon });
  }
  return out;
}

export function getModeReward(modeId, difficulty, isLeader = true, isTest = false) {
  if (isTest) return { coins: 0, pts: 0, dropMin: 0, dropMax: 0 };
  const mode = DUNGEON_MODES[modeId] || DUNGEON_MODES.tower;
  const r = mode.rewards?.[difficulty] || mode.rewards?.normal || { coins: 40, pts: 10, dropMin: 0, dropMax: 0 };
  return { coins: r.coins || 0, pts: isLeader ? (r.pts || 0) : (r.memberPts != null ? r.memberPts : (r.pts || 0)), dropMin: r.dropMin || 0, dropMax: r.dropMax || 0 };
}

// ── v10.5 每日 3 次「⚡ 60 秒遭遇戰」個人小型即時副本（無積分，通關才扣次數） ──
function grantSkirmishSimpleSupply(st) {
  if (!st) return "";
  const roll = Math.random();
  st.inv = st.inv || {};
  st.ammoReserve = st.ammoReserve || {};
  if (roll < 0.35) {
    const maxS = window.ItemDB?.getItemStackLimit?.("inv", "med") || 15;
    st.inv.med = Math.min(maxS, Number(st.inv.med || 0) + 1);
    return "💉恢復針劑x1";
  }
  if (roll < 0.70) {
    const maxS = window.ItemDB?.getItemStackLimit?.("inv", "plate") || 15;
    st.inv.plate = Math.min(maxS, Number(st.inv.plate || 0) + 1);
    return "🛡️抗彈板x1";
  }
  const ammoId = Math.random() < 0.5 ? "556" : "9mm";
  st.ammoReserve[ammoId] = Math.min(360, Number(st.ammoReserve[ammoId] || 0) + 20);
  return ammoId === "556" ? "🔫5.56彈藥x20" : "🔫9mm彈藥x20";
}

export function startSkirmishRun(playerState) {
  const st = playerState || ctx.getState?.();
  const now = ctx.now();
  if (!st) return { ok: false, error: "玩家狀態尚未就緒" };
  if (st.inDungeon) return { ok: false, error: "副本／突圍進行中無法開啟遭遇戰" };
  if (v9Scene.skirmish) return { ok: false, error: "目前已在 60 秒遭遇戰中！" };
  if (v9Scene.roadMission) return { ok: false, error: "請先完成或放棄目前的道路委託" };
  if (now < (st.deadUntil || 0)) return { ok: false, error: "重生倒數中無法開啟遭遇戰" };
  if (now < (st.shieldLockUntil || 0)) {
    return { ok: false, error: `戰鬥冷卻中，請於 ${ctx.fmtMMSS(st.shieldLockUntil - now)} 後再試` };
  }

  const used = Number(st.daily?.skirmishCount || 0);
  if (!st.devTestMode && used >= SKIRMISH_DAILY_MAX) {
    return { ok: false, error: `今日 60 秒遭遇戰已達上限 (${SKIRMISH_DAILY_MAX}/${SKIRMISH_DAILY_MAX})，明日 00:00 重置` };
  }

  if (!Array.isArray(st.dungeonEnemies)) st.dungeonEnemies = [];
  st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isSkirmishMob);

  const pool = ["grunt", "rusher", "drone", "wardog"];
  const baseHeading = Number(st.heading || 0);
  const floor = st.aiMode === "indoor" ? (st.floor || 1) : 1;
  const goal = 4;

  for (let i = 0; i < goal; i++) {
    const kind = pool[Math.floor(Math.random() * pool.length)];
    const mob = createMobFromArchetype(kind, st.lat, st.lng, [1, 2], 0.92, floor, now, 500 + i);
    const bear = normDeg(baseHeading + (i - 1.5) * 42 + (Math.random() * 18 - 9));
    const dist = 9 + Math.random() * 13;
    const pos = offsetLatLng(st.lat, st.lng, dist, bear);
    mob.lat = pos.lat; mob.lng = pos.lng; mob.dispLat = pos.lat; mob.dispLng = pos.lng;
    mob.isSkirmishMob = true;
    st.dungeonEnemies.push(mob);
  }

  v9Scene.skirmish = {
    id: nextV9Id("skirmish"),
    startedAt: now,
    expiresAt: now + SKIRMISH_DURATION_MS,
    goal,
    done: 0,
    rewardCoins: SKIRMISH_REWARD_COINS,
  };
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`⚡ 60 秒遭遇戰開始！周圍出現 ${goal} 名 T1~T2 敵軍，限時全數清剿！`, 2600);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  return { ok: true };
}

export function endSkirmishRun(playerState, cleared = false, customMsg = "") {
  const st = playerState || ctx.getState?.();
  const sk = v9Scene.skirmish;
  if (!sk) return;

  v9Scene.skirmish = null;
  if (st && Array.isArray(st.dungeonEnemies)) {
    st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isSkirmishMob);
  }
  if (!st) return;

  st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);

  if (cleared) {
    if (!st.devTestMode) {
      if (!st.daily || typeof st.daily !== "object") st.daily = {};
      st.daily.skirmishCount = Number(st.daily.skirmishCount || 0) + 1;
    }
    ensureCraftBags(st);
    const rewardCoins = sk.rewardCoins || SKIRMISH_REWARD_COINS;
    st.coins = (st.coins || 0) + rewardCoins;
    const supTag = grantSkirmishSimpleSupply(st);
    const parts = grantRandomCraftParts(st, 1, 2, 1);
    const tags = [`+${rewardCoins} 幣`, supTag, ...parts].filter(Boolean);
    const rem = Math.max(0, SKIRMISH_DAILY_MAX - Number(st.daily?.skirmishCount || 0));
    ctx.playTone?.("loot");
    ctx.showToast?.(`🎉 遭遇戰清剿完成！${tags.join(" · ")}（今日剩 ${rem}/${SKIRMISH_DAILY_MAX} 次，附 5 秒保護）`, 3400);
  } else {
    ctx.showToast?.(customMsg || "⏳ 60 秒遭遇戰結束（未扣除今日次數，附 5 秒保護）", 2600);
  }
  ctx.renderSupplyStrip?.();
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function stepSkirmishMode(state, now) {
  const sk = v9Scene.skirmish;
  if (!sk || !state) return;

  if (now < (state.deadUntil || 0)) {
    endSkirmishRun(state, false, "💀 遭遇戰陣亡撤離（未扣除今日次數・無裝備損失）");
    return;
  }

  if (Array.isArray(state.dungeonEnemies)) {
    let killedNow = 0;
    state.dungeonEnemies = state.dungeonEnemies.filter((m) => {
      if (m && m.isSkirmishMob && m.hp <= 0) {
        killedNow += 1;
        return false;
      }
      return true;
    });
    if (killedNow > 0) {
      sk.done = Math.min(sk.goal, sk.done + killedNow);
      if (sk.done >= sk.goal) {
        endSkirmishRun(state, true);
        return;
      }
      ctx.showToast?.(`⚡ 遭遇戰進度 (${sk.done}/${sk.goal})`, 1400);
      ctx.updateHudDom?.();
    }
  }

  if (now >= sk.expiresAt) {
    endSkirmishRun(state, false, "⏳ 60 秒遭遇戰逾時撤離（未扣除今日次數，附 5 秒保護）");
  }
}

// ── V10.0 全 7 種載具生成（支援組隊人數動態強化血甲） ──
export function spawnArmoredVehicle(kind = "humvee", playerLat, playerLng, playerHeading = 0, distM = 28, extra = {}) {
  const now = ctx.now();
  const validKinds = new Set(["humvee", "pickup", "ugv", "apc", "ifv", "heli", "tank"]);
  const vKey = validKinds.has(kind) ? kind : "humvee";
  const vSpec = VEHICLE_TIER_RANGES[vKey] || VEHICLE_TIER_RANGES.humvee;
  const tier = extra.forcedTier != null ? clamp(extra.forcedTier, 1, 7) : rollTierInRange(vSpec.minTier, vSpec.maxTier, 0.55);
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[3];
  const refTm = ENEMY_TIER_MULT[vSpec.refTier] || ENEMY_TIER_MULT[3];
  const vehTeamMult = 1 + Math.max(0, Math.floor(Number(extra.teamCount || 1)) - 1) * 0.35;
  const hpScale = (tm.hp / refTm.hp) * vehTeamMult;
  const armScale = (tm.armor / refTm.armor) * vehTeamMult;
  const dmgScale = tm.dmg / refTm.dmg;

  const PRESETS = {
    humvee: { name: "武裝悍馬突擊車",   icon: "🚙", hp: 420,  armor: 140, dmg: 11, speedMps: 4.2, range: 68,  attackMs: 950,  coins: 90,  pts: 10, rapidFire: true },
    pickup: { name: "武裝增援皮卡",     icon: "🛻", hp: 360,  armor: 90,  dmg: 10, speedMps: 4.8, range: 65,  attackMs: 1100, coins: 105, pts: 12, rapidFire: true, canDeployTroops: true },
    ugv:    { name: "履帶無人戰車(UGV)",icon: "🤖", hp: 520,  armor: 340, dmg: 12, speedMps: 2.8, range: 58,  attackMs: 850,  coins: 125, pts: 15, rapidFire: true, isLow: true },
    apc:    { name: "裝甲運兵巡邏車",   icon: "🚜", hp: 720,  armor: 320, dmg: 18, speedMps: 3.4, range: 75,  attackMs: 3400, coins: 140, pts: 16, rapidFire: false },
    ifv:    { name: "機砲步兵戰車(IFV)",icon: "🛡️", hp: 960,  armor: 460, dmg: 14, speedMps: 3.1, range: 85,  attackMs: 750,  coins: 195, pts: 22, rapidFire: true },
    heli:   { name: "武裝攻擊直升機",   icon: "🚁", hp: 680,  armor: 260, dmg: 16, speedMps: 5.5, range: 110, attackMs: 1800, coins: 260, pts: 30, rapidFire: false, isFlying: true, altitudeM: 18 },
    tank:   { name: "重型主戰坦克",     icon: "🛡️", hp: 1400, armor: 680, dmg: 34, speedMps: 2.4, range: 95,  attackMs: 5200, coins: 240, pts: 28, rapidFire: false },
  };
  const cfg = PRESETS[vKey] || PRESETS.humvee;

  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  const veh = {
    id: nextV9Id(vKey),
    kind: vKey,
    isTank: vKey === "tank",
    isHumvee: vKey === "humvee" || vKey === "pickup",
    isPickup: vKey === "pickup",
    isIfv: vKey === "ifv",
    isUgv: vKey === "ugv",
    isHeli: vKey === "heli",
    isFlying: Boolean(cfg.isFlying),
    isLow: Boolean(cfg.isLow),
    altitudeM: cfg.altitudeM || 0,
    rapidFire: Boolean(cfg.rapidFire),
    canDeployTroops: Boolean(cfg.canDeployTroops),
    deployedTroops: false,
    tier,
    name: cfg.name,
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, anchorLat: playerLat, anchorLng: playerLng,
    floor: ctx.getState?.()?.aiMode === "indoor" ? (ctx.getState?.()?.floor || 1) : 1,
    heading: normDeg(playerHeading + 90), turretHeading: normDeg(playerHeading + 180),
    orbitDir: Math.random() < 0.5 ? 1 : -1,
    speedMps: cfg.speedMps,
    hp: Math.round(cfg.hp * hpScale),
    maxHp: Math.round(cfg.hp * hpScale),
    armor: Math.round(cfg.armor * armScale),
    maxArmor: Math.round(cfg.armor * armScale),
    dmg: Math.round(cfg.dmg * dmgScale),
    range: cfg.range,
    attackMs: cfg.attackMs,
    nextAttackAt: now + (cfg.rapidFire ? 1600 : 3000),
    chargeEndAt: 0, recoilUntil: 0,
    rewardCoins: Math.round(cfg.coins * (tm.hp / refTm.hp)),
    rewardPts: extra.isNpcBounty ? 0 : Math.max(5, Math.round(cfg.pts * dmgScale)),
    ...extra,
  };
  v9Scene.vehicles.push(veh); v9Scene.active = true;
  ctx.showToast?.(`${cfg.icon} 警告！[T${veh.tier}] ${veh.name} 已出現在前方 ${Math.round(distM)}m${veh.isHeli ? " 高空" : ""}！`, 2600);
  return veh;
}

export function spawnLootCrate(lat, lng, tier = 2, label = "", extra = {}) {
  const st = ctx.getState?.();
  if ((extra.isTestDrop || isInTestDungeon(st)) && !extra.isRoadQuestItem) return null;
  const crate = { id: nextV9Id("crate"), lat, lng, tier: clamp(Math.round(tier), 1, 5), label: label || `T${clamp(Math.round(tier), 1, 5)} 戰利品箱`, opened: false, ...extra };
  v9Scene.crates.push(crate);
  return crate;
}

function rollLootForCrate(tier) {
  if (typeof window !== "undefined" && window.ItemDB?.getLootByTier) {
    const pool = window.ItemDB.getLootByTier(tier);
    if (Array.isArray(pool) && pool.length > 0) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      return {
        id: picked.id, tier: picked.tier, icon: picked.icon || "📦",
        name: picked.name?.zh || picked.id,
        sellCoins: Math.max(20, Math.round((picked.sellCR || 200) / 30)),
        weight: picked.weight || 0.3,
        count: 1,
      };
    }
  }
  return { ...(FALLBACK_LOOT_TABLE.find((it) => it.tier === tier) || FALLBACK_LOOT_TABLE[0]), count: 1 };
}

export function openLootCrate(crate) {
  if (!crate || crate.opened) return null;
  const st = ctx.getState?.();
  if (!st) return null;
  crate.opened = true;

  if (crate.isRoadQuestItem && v9Scene.roadMission) {
    v9Scene.roadMission.done += 1;
    ctx.playTone?.("loot");
    ctx.showToast?.(
      v9Scene.roadMission.isTest
        ? `🧪 [測試] 已回收委託物資 (${v9Scene.roadMission.done}/${v9Scene.roadMission.goal})`
        : `📦 已回收道路委託物資 (${v9Scene.roadMission.done}/${v9Scene.roadMission.goal})`,
      2200
    );
    checkRoadMissionComplete(st);
    return null;
  }

  if (crate.isTestDrop || isInTestDungeon(st)) {
    ctx.playTone?.("loot"); ctx.showToast?.("🧪 測試模式不發放實際獎勵", 1800); return null;
  }
  ensureCraftBags(st);

  const tier = clamp(Math.round(crate.tier || 1), 1, 5);
  const loot = rollLootForCrate(tier);
  addLootBagItem(st, loot);
  const bonusCoins = Math.round(15 * tier);
  st.coins = (st.coins || 0) + bonusCoins;

  const gainedParts = grantRandomCraftParts(st, tier >= 4 ? 3 : 2, tier, tier >= 4 ? tier - 1 : 1);
  const tags = [...gainedParts];

  if (crate.isExtractionDrop || (st.inDungeon && st.dungeon?.modeId === "extraction")) {
    const cyc = getExtractionCycleInfo(ctx.now(), st.dungeon?.site?.id);
    const supLbl = grantExtractionSupply(st, cyc.isHard);
    if (supLbl) tags.push(supLbl);
    if (Math.random() < (cyc.isHard ? 0.50 : 0.32)) {
      const gear = rollRaidGearItem(tier, cyc.isHard);
      if (gear) {
        addLootBagItem(st, gear);
        tags.push(gear.kind === "raidMod" ? `🔧${gear.weaponName}/${gear.modName}` : `🔫${gear.weaponName}`);
      }
    }
  }

  if (tier === 2 && Math.random() < 0.30) { st.tierBlueprints.t1 += 1; tags.push("📜T1藍圖x1"); }
  else if (tier === 3 && Math.random() < 0.40) { st.tierBlueprints.t2 += 1; tags.push("📜T2藍圖x1"); }
  else if (tier === 4) {
    st.tierBlueprints.t3 += 1; tags.push("📜T3藍圖x1");
    if (Math.random() < 0.55) { st.techStones = (st.techStones || 0) + 1; tags.push("💎祕石x1"); }
  } else if (tier === 5) {
    if (Math.random() < 0.25) { st.tierBlueprints.t5 += 1; tags.push("📜T5珍品藍圖x1"); }
    else { st.tierBlueprints.t4 += 1; tags.push("📜T4藍圖x1"); }
    const stones = Math.random() < 0.40 ? 2 : 1;
    st.techStones = (st.techStones || 0) + stones; tags.push(`💎祕石x${stones}`);
  }

  ctx.playTone?.("loot");
  ctx.showToast?.(`📦 獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.slice(0, 4).join(" ")}`, 3200);
  ctx.onLootPickup?.(loot, crate); ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  return loot;
}

export function damageArmoredVehicle(vehicle, rawDmg, isExplosive = false, now = ctx.now()) {
  if (!vehicle || vehicle.hp <= 0) return { hit: false, destroyed: false };
  const dmg = Math.max(1, Math.round(rawDmg));
  let effDmg = dmg, armored = false;

  if ((vehicle.armor || 0) > 0) {
    armored = true;
    const armorMult = (vehicle.isHumvee || vehicle.isPickup) ? 0.85 : (vehicle.isHeli ? 0.72 : 0.45);
    const armorHit = isExplosive ? Math.round(dmg * 1.8) : Math.max(4, Math.round(dmg * armorMult));
    vehicle.armor = Math.max(0, vehicle.armor - armorHit);
    effDmg = isExplosive ? Math.round(dmg * 0.9) : Math.max(2, Math.round(dmg * (vehicle.isHumvee || vehicle.isPickup ? 0.65 : 0.25)));
    if (!isExplosive) ctx.playTone?.("ricochet");
  }
  vehicle.hp = Math.max(0, vehicle.hp - effDmg);

  if (vehicle.canDeployTroops && !vehicle.deployedTroops && vehicle.hp > 0 && vehicle.hp <= vehicle.maxHp * 0.5) {
    vehicle.deployedTroops = true;
    const st = ctx.getState?.();
    if (st && Array.isArray(st.dungeonEnemies)) {
      const deployKinds = ["rusher", "grunt"];
      deployKinds.forEach((k, i) => {
        const mob = createMobFromArchetype(k, vehicle.lat, vehicle.lng, [Math.max(1, (vehicle.tier || 2) - 1), vehicle.tier || 3], 1.0, st.floor || 1, now, 300 + i);
        mob.isExtractionMob = Boolean(vehicle.isExtractionPatrol);
        st.dungeonEnemies.push(mob);
      });
      ctx.showToast?.("🛻 武裝皮卡受損！車上放出 2 名增援突擊兵！", 2400);
    }
  }

  if (vehicle.hp <= 0) {
    const st = ctx.getState?.();
    const isTestRun = Boolean(vehicle.isTestEntity || isInTestDungeon(st));
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => v.hp > 0);
    ctx.playTone?.("explosion");

    if (isTestRun) {
      ctx.showToast?.(`🧪 已擊毀測試載具【${vehicle.name}】（測試結束，已回復測試前狀態）`, 2400);
      if (vehicle.isTestEntity && !hasActiveTestVehicle()) {
        ctx.onTestVehicleFinished?.(true, vehicle);
        ctx.onTestVehicleCleared?.(true, vehicle);
      }
      return { hit: true, armored, effDmg, destroyed: true, rewardCoins: 0, rewardPts: 0, bountyCleared: false };
    }

    let bountyCleared = false;
    let totalCoins = vehicle.rewardCoins || 140;
    let totalPts = vehicle.isNpcBounty ? 0 : (vehicle.rewardPts || 16);
    if (v9Scene.bounty && v9Scene.bounty.type === "armor" && now <= v9Scene.bounty.expiresAt) {
      bountyCleared = true;
      totalCoins += v9Scene.bounty.rewardCoins || 380;
      totalPts = 0;
      v9Scene.bounty = null;
      if (st) st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, now + 5000);
    }
    const vTier = clamp(Number(vehicle.tier || 3), 1, 7);
    if (st) {
      ensureCraftBags(st);
      st.coins = (st.coins || 0) + totalCoins;
      if (totalPts > 0) st.points = (st.points || 0) + totalPts;
      if (vTier >= 6) { grantRandomCraftParts(st, 5, 5, 3); st.techStones = (st.techStones || 0) + 2; }
      else if (vTier >= 4) { grantRandomCraftParts(st, 4, 4, 2); st.techStones = (st.techStones || 0) + 1; }
      else { grantRandomCraftParts(st, 2, 3, 1); grantExtractionSupply(st, false); }
    }
    const crateTier = clamp(Math.ceil(vTier * 0.72), 2, 5);
    spawnLootCrate(vehicle.lat, vehicle.lng, crateTier, `[T${vTier}]${vehicle.name}殘骸箱`, { isExtractionDrop: Boolean(vehicle.isExtractionPatrol) });
    const ptsText = totalPts > 0 ? ` / ＋${totalPts} 分` : "";
    ctx.showToast?.(
      bountyCleared
        ? `💥 懸賞完成！擊毀 [T${vTier}]${vehicle.name} ＋${totalCoins} 幣，已掉落 T${crateTier} 殘骸箱（附 5 秒保護）`
        : `💥 擊毀 [T${vTier}]${vehicle.name}！＋${totalCoins} 幣${ptsText}，已掉落 T${crateTier} 殘骸箱！`,
      3200
    );
    ctx.updateHudDom?.(); ctx.syncSelf?.(true);
    return { hit: true, armored, effDmg, destroyed: true, rewardCoins: totalCoins, rewardPts: totalPts, bountyCleared };
  }
  return { hit: true, armored, effDmg, destroyed: false };
}

function buildNoCrossRoadRoute(startLat, startLng, baseHeading, side, totalDistM, shape) {
  const turnSign = side === "right" ? 90 : -90;
  const legs = shape === "L" ? 2 : (shape === "U" ? 3 : 4);
  const segLen = Math.round(totalDistM / legs);
  const waypoints = [];
  let curLat = startLat, curLng = startLng, curBear = normDeg(baseHeading);
  for (let i = 0; i < legs; i++) {
    const nextP = offsetLatLng(curLat, curLng, segLen, curBear);
    waypoints.push({ lat: nextP.lat, lng: nextP.lng, segLen, bear: curBear });
    curLat = nextP.lat; curLng = nextP.lng; curBear = normDeg(curBear + turnSign);
  }
  return waypoints;
}

export function spawnRoadNpcEvent(playerLat, playerLng, playerHeading = 0, forceTest = false) {
  if (!forceTest && isNearMilitaryZone(playerLat, playerLng)) return null;
  const now = ctx.now();
  let side = Math.random() < 0.5 ? "right" : "left";
  let distM = 2.5;
  let npcPos;

  if (forceTest) {
    v9Scene.npcs = (v9Scene.npcs || []).filter((n) => !n.isTestEntity);
    const sideOffsetBear = normDeg(playerHeading + (side === "right" ? 32 : -32));
    npcPos = offsetLatLng(playerLat, playerLng, distM, sideOffsetBear);
  } else {
    const roadPt = pickRoadsidePoint(playerLat, playerLng, NPC_SPAWN_MIN_M, NPC_SPAWN_MAX_M, playerHeading);
    npcPos = { lat: roadPt.lat, lng: roadPt.lng };
    side = roadPt.side || side;
    distM = distMeters(playerLat, playerLng, npcPos.lat, npcPos.lng);
    if (isNearMilitaryZone(npcPos.lat, npcPos.lng)) return null;
  }

  const sideLabel = side === "right" ? "右側路邊（免跨路口）" : "左側路邊（免跨路口）";
  const shapes = ["L", "U", "O"];
  const shape = shapes[Math.floor(Math.random() * shapes.length)];
  const shapeLabel = shape === "L" ? "L字形" : (shape === "U" ? "ㄇ字形" : "口字形");
  const totalDistM = Math.round(500 + Math.random() * 300);
  const taskType = Math.random() < 0.5 ? "collect" : "eliminate";
  const npcId = nextV9Id("road_npc");
  const roadNames = ["街頭線人「阿凱」", "流浪快遞員「小梅」", "前線偵察兵「老周」", "民間搜救員「阿傑」"];
  const testNote = forceTest
    ? "\n【測試模式】無正式獎勵；完成或放棄後自動消失並 100% 回復彈藥與狀態"
    : "\n【報酬】＋240 幣 / 隨機零件x2（全程 PvP 免傷）";
  const npc = {
    id: npcId, role: "road_npc", name: (forceTest ? "[測試]" : "") + roadNames[Math.floor(Math.random() * roadNames.length)],
    roleTag: forceTest ? "測試道路委託" : "道路隨機委託",
    isTestEntity: Boolean(forceTest),
    appearance: generateAppearanceFromSeed(npcId),
    lat: npcPos.lat, lng: npcPos.lng, facing: bearingDeg(npcPos.lat, npcPos.lng, playerLat, playerLng),
    completed: false, expiresAt: now + NPC_LIFETIME_MS,
    roadMeta: { side, sideLabel, shape, shapeLabel, totalDistM, taskType },
    greeting: taskType === "collect"
      ? `【目標】依序回收 3 個金色任務物資箱\n【路線】沿${sideLabel}・${shapeLabel}約 ${totalDistM}m（上方追蹤欄即時指路）${testNote}`
      : `【目標】依序清剿 3 名道路游擊兵\n【路線】沿${sideLabel}・${shapeLabel}約 ${totalDistM}m（上方追蹤欄即時指路）${testNote}`,
    options: [
      { label: `🚶 接取委託：${taskType === "collect" ? "回收 3 個物資箱" : "清剿 3 名游擊兵"}${forceTest ? "（測試演練）" : " (+240 幣)"}`, action: "start_road_mission" },
      { label: "✖ 暫不接取", action: "close" },
    ],
  };
  v9Scene.npcs.push(npc); v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`🚶 雷達偵測到路邊 NPC【${npc.name}】(${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

function startRoadMissionFromNpc(npc, st) {
  const m = npc.roadMeta;
  if (!m || !st) return;
  const isTest = Boolean(npc.isTestEntity);
  if (isTest) ctx.onTestRoadStart?.();

  const waypoints = buildNoCrossRoadRoute(st.lat, st.lng, st.heading || 0, m.side, m.totalDistM, m.shape);
  v9Scene.roadMission = {
    id: nextV9Id("rm"), npcId: npc.id, isTest, side: m.side, shape: m.shape, shapeLabel: m.shapeLabel,
    totalDistM: m.totalDistM, walkedM: 0, lastLat: st.lat, lastLng: st.lng,
    waypoints, wpIdx: 0, taskType: m.taskType, goal: 3, done: 0, rewardCoins: isTest ? 0 : 240, rewardPts: 0,
  };
  npc.completed = true;
  spawnNextRoadMissionTarget(st, v9Scene.roadMission);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function spawnNextRoadMissionTarget(st, rm) {
  if (!rm || rm.done >= rm.goal) return;
  const wp = rm.waypoints[Math.min(rm.wpIdx, rm.waypoints.length - 1)];
  const roadPt = rm.isTest
    ? offsetLatLng(st.lat, st.lng, 4.5, normDeg((st.heading || 0) + (rm.done - 1) * 28))
    : pickRoadsidePoint(st.lat, st.lng, 22, 42, wp ? wp.bear : (st.heading || 0));
  const d = Math.round(distMeters(st.lat, st.lng, roadPt.lat, roadPt.lng));
  const bear = bearingDeg(st.lat, st.lng, roadPt.lat, roadPt.lng);
  const rel = getRelativeDirMeta(bear, st.heading || 0);
  const cardZh = getCardinalZh(bear);

  if (rm.taskType === "collect") {
    spawnLootCrate(roadPt.lat, roadPt.lng, 2, "道路委託物資箱", { isRoadQuestItem: true, isTestDrop: Boolean(rm.isTest) });
    ctx.showToast?.(`🎯 任務目標 (${rm.done + 1}/${rm.goal})：物資箱位於 ${rel.arrow}${rel.label}(${cardZh}) ${d}m`, 2800);
  } else {
    const mob = createMobFromArchetype(Math.random() < 0.5 ? "grunt" : "flanker", roadPt.lat, roadPt.lng, [1, 3], 1.0, st.floor || 1, ctx.now(), rm.done);
    mob.lat = roadPt.lat; mob.lng = roadPt.lng; mob.dispLat = roadPt.lat; mob.dispLng = roadPt.lng;
    mob.isRoadQuestMob = true; mob.isTestMob = Boolean(rm.isTest); mob.name = rm.isTest ? "[測試]道路游擊兵" : "道路游擊兵";
    st.dungeonEnemies.push(mob);
    ctx.showToast?.(`🎯 任務目標 (${rm.done + 1}/${rm.goal})：游擊兵位於 ${rel.arrow}${rel.label}(${cardZh}) ${d}m`, 2800);
  }
  ctx.updateHudDom?.();
}

function checkRoadMissionComplete(st) {
  const rm = v9Scene.roadMission;
  if (!rm || !st) return;
  if (rm.done >= rm.goal) {
    const wasTest = Boolean(rm.isTest);
    const npcId = rm.npcId;
    v9Scene.roadMission = null;
    if (wasTest) {
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId && !n.isTestEntity);
      v9Scene.crates = (v9Scene.crates || []).filter((c) => !c?.isRoadQuestItem);
      ctx.onTestRoadFinished?.(true);
    } else {
      ensureCraftBags(st);
      st.coins = (st.coins || 0) + rm.rewardCoins;
      const gained = grantRandomCraftParts(st, 2, 3, 1);
      st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId);
      ctx.playTone?.("loot");
      ctx.showToast?.(`🎉 道路委託完成！＋${rm.rewardCoins} 幣 / ${gained.join(" ")}（附 5 秒保護）`, 3200);
    }
    ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  } else {
    rm.wpIdx = Math.min(rm.waypoints.length - 1, rm.wpIdx + 1);
    spawnNextRoadMissionTarget(st, rm);
  }
}

function pickPointInsidePark(site, playerLat, playerLng, isTest) {
  if (isTest) {
    return offsetLatLng(playerLat, playerLng, 14 + Math.random() * 10, Math.random() * 360);
  }
  const cLat = site.centerLat ?? site.lat;
  const cLng = site.centerLng ?? site.lng;
  const poly = Array.isArray(site.polygon) && site.polygon.length >= 3 ? site.polygon : null;
  const maxR = clamp(site.radiusM || 140, 45, 220);

  for (let i = 0; i < 24; i++) {
    const pt = offsetLatLng(cLat, cLng, 20 + Math.random() * (maxR * 0.78), Math.random() * 360);
    if (!poly || isPointInPolygon(pt.lat, pt.lng, poly)) {
      if (distMeters(playerLat, playerLng, pt.lat, pt.lng) >= 22 || i > 16) return pt;
    }
  }
  return { lat: cLat, lng: cLng };
}

function rotateExtractionExit(site, playerLat, playerLng, now, isTest, silent = false) {
  const pt = pickPointInsidePark(site, playerLat, playerLng, isTest);
  const ex = {
    id: nextV9Id("ext_exit"),
    lat: pt.lat,
    lng: pt.lng,
    expiresAt: now + EXTRACTION_EXIT_ROTATE_MS,
    label: "公園撤離點",
  };
  v9Scene.extractions = [ex];
  ctx.onSitesUpdated?.();
  if (!silent) {
    const d = Math.round(distMeters(playerLat, playerLng, ex.lat, ex.lng));
    ctx.showToast?.(`🚪 撤出口已更換至公園內新位置（距你 ${d}m，10 分鐘後輪換），請看地圖／雷達！`, 3000);
  }
  return ex;
}

function stepExtractionParkMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "extraction") return;
  const dg = state.dungeon;
  const isTest = Boolean(dg.site?.isTest);
  const cyc = getExtractionCycleInfo(now, dg.site?.id);
  const teamCount = Math.max(1, Math.floor(Number(dg.teamCount || 1)));
  const extraMembers = teamCount - 1;
  const teamMult = 1 + extraMembers * 0.45;

  if (v9Scene.extractionRunId !== dg.runId) {
    v9Scene.extractionRunId = dg.runId;
    v9Scene.extractionLastDiff = cyc.difficulty;
    v9Scene.extractionLastWarnMin = -1;
    const protMs = isTest ? 6000 : SPAWN_PROTECTION_MS;
    v9Scene.extractionNextAmbushAt = now + protMs + (isTest ? 4000 : 12000);
    v9Scene.extractionNextCrateAt = now + 18000;
    v9Scene.extractionLastAliveCount = state.dungeonEnemies.filter((m) => m.hp > 0).length;
    state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + protMs);
    rotateExtractionExit(dg.site, state.lat, state.lng, now, isTest, true);
    ctx.showToast?.(
      isTest
        ? `🧪 測試突圍模式 [${cyc.label}]！撤出口每 10 分鐘輪換，靠近 10m 可撤離`
        : `🌲 進入大型公園突圍 [${cyc.label}]！無限回合搜刮，每 10 分鐘更換撤出口，30 秒強制保護中`,
      3200
    );
  }

  const curExit = getActiveExtractionPoint();
  if (!curExit || now >= curExit.expiresAt) {
    rotateExtractionExit(dg.site, state.lat, state.lng, now, isTest, false);
  }

  if (cyc.remainMin <= 15) {
    const mark = cyc.remainMin <= 1 ? 1 : (cyc.remainMin <= 5 ? 5 : (cyc.remainMin <= 10 ? 10 : 15));
    if (v9Scene.extractionLastWarnMin !== mark) {
      v9Scene.extractionLastWarnMin = mark;
      ctx.showToast?.(`⏰ 突圍難度預告：即將在 ${cyc.remainMin} 分後更換為 ${cyc.nextLabel}（不會中斷現有戰鬥）`, 3200);
    }
  } else {
    v9Scene.extractionLastWarnMin = -1;
  }

  if (v9Scene.extractionLastDiff && v9Scene.extractionLastDiff !== cyc.difficulty) {
    v9Scene.extractionLastDiff = cyc.difficulty;
    dg.difficulty = cyc.difficulty;
    dg.variant = {
      ...dg.variant,
      difficulty: cyc.difficulty,
      label: cyc.isHard ? "大型公園突圍·困難 (T5~T7)" : "大型公園突圍·普通 (T1~T4)",
    };
    ctx.showToast?.(
      cyc.isHard
        ? "🔥 突圍難度已無縫切換為【困難 T5~T7】！後續新刷敵軍將全面強化、獎勵大幅提升！"
        : "🌿 突圍難度已無縫切換為【普通 T1~T4】！後續新刷敵軍恢復普通階級。",
      3400
    );
  }

  if (!isTest) {
    const outDist = getDistanceToLargeParkBoundary(state.lat, state.lng, dg.site);
    if (outDist > 12) {
      if (!dg.oobUntil) {
        dg.oobUntil = now + 8000;
        ctx.showToast?.("⚠️ 已超出公園突圍邊界！8 秒內返回，否則掉落箱將全數消失！", 2600);
      } else if (now >= dg.oobUntil) {
        v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
        ctx.showToast?.("💨 未於安全區撤出，突圍掉落箱已消失！", 2400);
        dg.oobUntil = 0;
      }
    } else if (dg.oobUntil) {
      dg.oobUntil = 0;
    }
  }

  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0).length;
  if (v9Scene.extractionLastAliveCount > 0 && aliveMobs === 0 && !isTest) {
    const tier = clamp((cyc.isHard ? 3 : 1) + (Math.random() < 0.45 ? 1 : 0) + (Math.random() < 0.2 ? 1 : 0), 1, 5);
    const pos = offsetLatLng(state.lat, state.lng, 6, state.heading || 0);
    spawnLootCrate(pos.lat, pos.lng, tier, `突圍清區寶箱 T${tier}`, { isExtractionDrop: true });
    ctx.showToast?.(`📦 區域敵軍已肅清！前方生成 T${tier} 突圍寶箱`, 2400);
  }
  v9Scene.extractionLastAliveCount = aliveMobs;

  if (!isTest && now >= v9Scene.extractionNextCrateAt) {
    v9Scene.extractionNextCrateAt = now + 35000 + Math.random() * 25000;
    const extCrates = v9Scene.crates.filter((c) => !c.opened && c.isExtractionDrop);
    if (extCrates.length < 3) {
      const cPos = offsetLatLng(state.lat, state.lng, 16 + Math.random() * 26, Math.random() * 360);
      const r = Math.random();
      const tier = cyc.isHard
        ? (r < 0.15 ? 5 : (r < 0.50 ? 4 : 3))
        : (r < 0.08 ? 4 : (r < 0.30 ? 3 : (r < 0.70 ? 2 : 1)));
      spawnLootCrate(cPos.lat, cPos.lng, tier, `突圍物資箱 T${tier}`, { isExtractionDrop: true });
    }
  }

  const maxAliveMobs = 5 + Math.min(4, extraMembers);
  if (now >= (state.forcedShieldUntil || 0) && now >= v9Scene.extractionNextAmbushAt) {
    v9Scene.extractionNextAmbushAt = now + (isTest ? 16000 : 18000) + Math.random() * 14000;
    const roll = Math.random();
    const hasVeh = v9Scene.vehicles.some((v) => v.hp > 0);

    if (!hasVeh && roll < (cyc.isHard ? 0.38 : 0.28)) {
      if (cyc.isHard) {
        const hardVehs = ["heli", "ifv", "tank", "apc"];
        const vKind = hardVehs[Math.floor(Math.random() * hardVehs.length)];
        spawnArmoredVehicle(vKind, state.lat, state.lng, state.heading || 0, vKind === "heli" ? 38 : 30, { isExtractionPatrol: true, isTestEntity: isTest, teamCount });
      } else {
        const normVehs = ["humvee", "pickup", "ugv", "apc"];
        const vKind = normVehs[Math.floor(Math.random() * normVehs.length)];
        spawnArmoredVehicle(vKind, state.lat, state.lng, state.heading || 0, 26, { isExtractionPatrol: true, isTestEntity: isTest, teamCount });
      }
    } else if (aliveMobs < maxAliveMobs) {
      const extRange = cyc.isHard ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
      const pool = cyc.isHard
        ? ["juggernaut", "stealth", "fpv_drone", "heavy_mg", "flamer", "jammer", "sniper", "commando", "bomber"]
        : ["grunt", "rusher", "drone", "wardog", "bomber", "flanker", "berserker", "medic", "shield"];
      const spawnCnt = Math.min(maxAliveMobs - aliveMobs, 1 + Math.floor(Math.random() * 2) + (teamCount >= 3 ? 1 : 0));
      for (let i = 0; i < spawnCnt; i++) {
        const k = pool[Math.floor(Math.random() * pool.length)];
        const mob = createMobFromArchetype(k, state.lat, state.lng, extRange, teamMult, state.floor || 1, now, 200 + i);
        mob.isExtractionMob = true;
        state.dungeonEnemies.push(mob);
      }
      ctx.showToast?.(cyc.isHard ? "⚠️ 困難精銳巡邏隊來襲！" : "⚠️ 公園巡邏敵軍接近中！", 2000);
    }
  }
}

function stepRandomFieldEvents(state, now) {
  v9Scene.npcs = v9Scene.npcs.filter((n) => n && ((v9Scene.activeNpc && v9Scene.activeNpc.id === n.id) || !n.expiresAt || now < n.expiresAt));
  if (state.inDungeon) return;

  const rm = v9Scene.roadMission;
  if (rm) {
    const stepM = distMeters(rm.lastLat, rm.lastLng, state.lat, state.lng);
    if (stepM >= 2 && stepM <= 40) { rm.walkedM += stepM; rm.lastLat = state.lat; rm.lastLng = state.lng; }
    if (rm.taskType === "eliminate") {
      const killedIdx = state.dungeonEnemies.findIndex((m) => m.isRoadQuestMob && m.hp <= 0);
      if (killedIdx >= 0) {
        state.dungeonEnemies.splice(killedIdx, 1); rm.done += 1;
        ctx.showToast?.(`🎯 已擊殺道路游擊兵 (${rm.done}/${rm.goal})`, 2000);
        checkRoadMissionComplete(state);
      }
    }
  }

  if (!nextNpcSpawnMs) {
    nextNpcSpawnMs = now + 45 * 1000;
  } else if (now >= nextNpcSpawnMs && v9Scene.npcs.length < NPC_MAX_ACTIVE) {
    nextNpcSpawnMs = now + NPC_SPAWN_MIN_INTERVAL_MS + Math.random() * (NPC_SPAWN_MAX_INTERVAL_MS - NPC_SPAWN_MIN_INTERVAL_MS);
    if (Math.random() < 0.55) spawnRoadNpcEvent(state.lat, state.lng, state.heading || 0, false);
    else {
      const roles = ["merchant", "wounded_pmc", "intel_officer", "engineer"];
      spawnNPCByRole(roles[Math.floor(Math.random() * roles.length)], state.lat, state.lng, state.heading || 0, false);
    }
  }

  if (!nextCrateEventMs) { nextCrateEventMs = now + 60 * 1000; return; }
  if (now < nextCrateEventMs) return;
  nextCrateEventMs = now + FIELD_CRATE_INTERVAL_MS;

  const unopenedCrates = v9Scene.crates.filter((c) => !c.opened && !c.isRoadQuestItem);
  if (unopenedCrates.length < 2) {
    const roadPt = pickRoadsidePoint(state.lat, state.lng, 22, 62);
    const r = Math.random();
    spawnLootCrate(roadPt.lat, roadPt.lng, r < 0.65 ? 1 : (r < 0.95 ? 2 : 3));
  }
}

function stepSpecialMobBehaviors(state, now) {
  const mobs = state.dungeonEnemies;
  if (!Array.isArray(mobs) || mobs.length === 0) return;
  const playerAlive = now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);

  for (const mob of mobs) {
    if (!mob) continue;
    if (mob.hp <= 0 && mob.chainBlastM > 0 && !mob._chainBlasted) {
      mob._chainBlasted = true;
      ctx.playTone?.("explosion");
      let hitCount = 0;
      mobs.forEach((other) => {
        if (!other || other.id === mob.id || other.hp <= 0) return;
        const d = distMeters(mob.lat, mob.lng, other.lat, other.lng);
        if (d <= mob.chainBlastM) {
          other.hp = Math.max(0, other.hp - 65);
          hitCount += 1;
        }
      });
      if (hitCount > 0) ctx.showToast?.(`💥 爆裂衝鋒兵殉爆！連鎖重創周圍 ${hitCount} 名敵軍！`, 2000);
      continue;
    }

    if (mob.hp > 0 && mob.isSuicide && playerAlive && now >= (mob.stunUntil || 0)) {
      const d = distMeters(mob.lat, mob.lng, state.lat, state.lng);
      if (d <= (mob.range || 5)) {
        mob.hp = 0;
        mob._chainBlasted = true;
        ctx.playTone?.("explosion");
        ctx.onPlayerHit?.(mob.dmg || 38, `${mob.name}自爆`, "torso", { isExplosive: true, isPve: true });
      }
    }
  }
}

export function stepV9Scene(state, now = ctx.now(), dt = 0.05) {
  if (!state || !state.inGame) return;
  stepExtractionParkMode(state, now);
  stepSkirmishMode(state, now);
  stepRandomFieldEvents(state, now);
  stepSpecialMobBehaviors(state, now);

  if (v9Scene.bounty && now > v9Scene.bounty.expiresAt) {
    v9Scene.bounty = null;
    ctx.showToast?.("⏳ 巡邏載具緊急懸賞已逾時失效", 2000);
    ctx.updateHudDom?.();
  }
  if (!Array.isArray(v9Scene.vehicles) || v9Scene.vehicles.length === 0) return;

  const playerAlive = now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);
  for (const veh of v9Scene.vehicles) {
    if (!veh || veh.hp <= 0) continue;
    const dist = distMeters(veh.lat, veh.lng, state.lat, state.lng);
    const bearToPlayer = bearingDeg(veh.lat, veh.lng, state.lat, state.lng);
    const maxOrbitD = veh.isHeli ? 52 : 42;
    const minOrbitD = veh.isHeli ? 24 : 18;
    const targetMoveBear = dist > maxOrbitD ? bearToPlayer : (dist < minOrbitD ? normDeg(bearToPlayer + 180) : normDeg(bearToPlayer + (veh.orbitDir || 1) * 85));
    veh.heading = lerpAngle(veh.heading ?? targetMoveBear, targetMoveBear, Math.min(1, dt * (veh.isHeli ? 1.9 : 1.4)));
    const nextPos = offsetLatLng(veh.lat, veh.lng, (veh.speedMps || 2.8) * dt, veh.heading);
    veh.lat = nextPos.lat; veh.lng = nextPos.lng; veh.dispLat = veh.lat; veh.dispLng = veh.lng;
    veh.turretHeading = lerpAngle(veh.turretHeading ?? veh.heading, bearToPlayer, Math.min(1, dt * 2.6));

    if (playerAlive && !state.shieldOn && !state.vehicleShieldOn && now >= (state.forcedShieldUntil || 0) && dist <= (veh.range || 80)) {
      if (veh.rapidFire) {
        if (now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 28) {
          veh.recoilUntil = now + 140;
          veh.nextAttackAt = now + (veh.attackMs || 950);
          ctx.playTone?.("hit");
          ctx.onPlayerHit?.(veh.dmg || 11, veh.name || "敵方載具", "torso", { isExplosive: Boolean(veh.isIfv), isPve: true, fromTestVehicle: Boolean(veh.isTestEntity) });
        }
      } else if (veh.chargeEndAt && now >= veh.chargeEndAt) {
        veh.chargeEndAt = 0; veh.recoilUntil = now + 260; veh.nextAttackAt = now + (veh.attackMs || 3800);
        ctx.playTone?.("cannon");
        ctx.onPlayerHit?.(veh.dmg || 20, veh.name || "裝甲載具", "torso", { isExplosive: Boolean(veh.isTank || veh.isHeli), isPve: true, fromTestVehicle: Boolean(veh.isTestEntity) });
      } else if (!veh.chargeEndAt && now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 24) {
        veh.chargeEndAt = now + (veh.isTank ? 1600 : (veh.isHeli ? 1300 : 1100));
      }
    } else if (veh.chargeEndAt) {
      veh.chargeEndAt = 0;
    }
  }
}

export function spawnNPCByRole(role, playerLat, playerLng, playerHeading = 0, forceClose = true) {
  if (role === "road_npc") return spawnRoadNpcEvent(playerLat, playerLng, playerHeading, forceClose);
  const now = ctx.now();

  // 修復週末夜行軍火商撞名 Bug：六日 18:00~02:00 (UTC+8) 優先刷出限時軍火商
  let evt = null;
  if (role === "merchant") {
    const weekendEvt = EVENT_SCHEDULES.find((e) => e.id === "evt_weekend_night_raid");
    if (weekendEvt && isEventScheduleActive(weekendEvt, now)) {
      evt = weekendEvt;
    }
  }
  if (!evt) {
    evt = EVENT_SCHEDULES.find((e) => e.role === role && isEventScheduleActive(e, now))
      || EVENT_SCHEDULES.find((e) => e.role === role)
      || EVENT_SCHEDULES[0];
  }

  let pos, distM;
  if (forceClose) {
    distM = 2.5;
    pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  } else {
    const roadPt = pickRoadsidePoint(playerLat, playerLng, NPC_SPAWN_MIN_M, NPC_SPAWN_MAX_M, playerHeading);
    pos = { lat: roadPt.lat, lng: roadPt.lng };
    distM = distMeters(playerLat, playerLng, pos.lat, pos.lng);
    if (isNearMilitaryZone(pos.lat, pos.lng)) return null;
  }

  const id = nextV9Id("npc");
  const npc = {
    id, eventId: evt.id, role: evt.role, name: evt.name, roleTag: evt.roleTag,
    appearance: generateAppearanceFromSeed(id), greeting: evt.greeting, options: evt.options,
    lat: pos.lat, lng: pos.lng, facing: bearingDeg(pos.lat, pos.lng, playerLat, playerLng),
    expiresAt: now + NPC_LIFETIME_MS, completed: false,
  };
  v9Scene.npcs.push(npc); v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`💬 雷達偵測到路邊 ${npc.name} (${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

function executeNpcOption(npc, opt) {
  const st = ctx.getState?.();
  if (!st || !opt) return;
  if (opt.action === "close") {
    if (npc.isTestEntity && !v9Scene.roadMission) {
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npc.id);
    }
    closeNPCDialog();
    return;
  }
  if (opt.action === "start_road_mission") {
    if (npc.completed) { ctx.showToast?.("此道路委託已經接取過了！", 1500); closeNPCDialog(); return; }
    startRoadMissionFromNpc(npc, st); closeNPCDialog(); return;
  }
  if (opt.action === "sell_all_loot") {
    if (st.inDungeon) { ctx.showToast?.("🚫 副本／突圍進行中禁止販售物品", 1800); return; }
    const bag = Array.isArray(st.lootBag) ? st.lootBag : [];
    if (bag.length === 0) { ctx.showToast?.("🎒 背包內目前沒有戰利品可出售", 2000); return; }
    const earned = Math.round(bag.reduce((s, it) => s + Number(it.sellCoins || 25) * Math.max(1, Number(it.count || 1)), 0) * (opt.bonusMult || 1.15));
    const totalCnt = bag.reduce((s, it) => s + Math.max(1, Number(it.count || 1)), 0);
    st.lootBag = []; st.coins = (st.coins || 0) + earned;
    ctx.playTone?.("loot"); ctx.showToast?.(`💰 已高價出售 ${totalCnt} 件戰利品！獲得 ＋${earned} 戰爭信用`, 2400);
    ctx.onSellAllLoot?.(earned, totalCnt); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "buy_supply") {
    if (st.inDungeon) { ctx.showToast?.("🚫 副本／突圍進行中禁止購買物品", 1800); return; }
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 85);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.inv = st.inv || {}; st.inv[opt.itemId] = (st.inv[opt.itemId] || 0) + 1;
    ctx.playTone?.("hit"); ctx.showToast?.(`✅ 交易完成！已放入戰術用品（${st.devTestMode ? "測試免費" : `剩餘 ${st.coins} 幣`}）`, 1800);
    ctx.renderSupplyStrip?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); return;
  }
  if (opt.action === "heal_wounded") {
    const reqId = opt.costItem || "med";
    const bagCnt = Number(st.inv?.[reqId] || 0);
    const quickCnt = Number(st.quickSupplies?.[reqId] || 0);
    if (!st.devTestMode && bagCnt + quickCnt <= 0) { ctx.showToast?.("💉 背包與配額皆沒有恢復針劑，請先至商店購買", 1800); return; }
    if (npc.completed) { ctx.showToast?.("這名特勤已經接受過救治了！", 1500); closeNPCDialog(); return; }
    if (!st.devTestMode) {
      if (bagCnt > 0) st.inv[reqId] -= 1;
      else st.quickSupplies[reqId] -= 1;
    }
    const rewardCoins = Number(opt.rewardCoins || 200);
    st.coins = (st.coins || 0) + rewardCoins;
    npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
    const cratePos = offsetLatLng(npc.lat, npc.lng, 2.5, st.heading || 0);
    spawnLootCrate(cratePos.lat, cratePos.lng, 5, "灰狼的機密珍品箱");
    ctx.playTone?.("loot"); ctx.showToast?.(`💉 救援成功！＋${rewardCoins} 幣，身旁出現 T5 珍品箱（附 5 秒保護）`, 2800);
    ctx.renderSupplyStrip?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "start_armor_bounty") {
    v9Scene.bounty = {
      type: "armor",
      expiresAt: ctx.now() + (opt.durationSec || 180) * 1000,
      rewardCoins: opt.rewardCoins || 380,
      rewardPts: 0,
    };
    npc.completed = true;
    if (!v9Scene.vehicles.some((v) => v.hp > 0)) {
      const bountyKind = Math.random() < 0.5 ? "humvee" : "pickup";
      spawnArmoredVehicle(bountyKind, st.lat, st.lng, st.heading || 0, 26, { isNpcBounty: true });
    }
    ctx.playTone?.("npc"); ctx.showToast?.(`🎯 懸賞啟動！${opt.durationSec || 180} 秒內擊毀巡邏載具即領 ＋${v9Scene.bounty.rewardCoins} 幣`, 2600);
    ctx.updateHudDom?.(); closeNPCDialog(); return;
  }
  if (opt.action === "repair_gear") {
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 60);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.armorHp = st.maxArmorHp || 200;
    if (st.hasRiotShield || st.devTestMode) { st.riotHp = 300; st.riotBrokenUntil = 0; }
    st.hp = Math.min(100, (st.hp || 100) + 25); npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
    ctx.playTone?.("hit"); ctx.showToast?.("🔧 現場焊補完成！防彈衣與防爆盾已補滿並回復 +25 HP（附 5 秒保護）", 2200);
    ctx.onRepairGear?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog();
  }
}

export function openNPCDialog(npc) {
  const st = ctx.getState?.();
  const now = ctx.now();
  if (st && now < (st.shieldLockUntil || 0)) {
    ctx.showToast?.(`⚔️ 未脫離戰鬥，待冷卻時間結束即可對話（剩 ${ctx.fmtMMSS(st.shieldLockUntil - now)}）`, 2400);
    return;
  }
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
  if (textEl) {
    textEl.style.whiteSpace = "pre-line";
    textEl.textContent = npc.completed ? "協助已完成，祝你順利撤離！（若仍需交易請直接點選）" : npc.greeting;
  }

  optsEl.innerHTML = "";
  (npc.options || []).forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "npc-opt-btn"; btn.textContent = opt.label;
    btn.addEventListener("click", () => executeNpcOption(npc, opt));
    optsEl.appendChild(btn);
  });
  ctx.syncSelf?.(true);
}

export function closeNPCDialog() {
  const wasActive = Boolean(v9Scene.activeNpc);
  document.getElementById("npc-dialog-box")?.classList.add("hidden");
  v9Scene.activeNpc = null;
  const st = ctx.getState?.();
  if (wasActive && st && !st.inDungeon) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
  }
  ctx.syncSelf?.(true);
}

export function triggerContextAction() {
  if (!v9Scene.activeContext) return;
  if (v9Scene.activeContext.type === "npc") openNPCDialog(v9Scene.activeContext.target);
  else if (v9Scene.activeContext.type === "crate") openLootCrate(v9Scene.activeContext.target);
}

export function clearV9Scene() {
  closeNPCDialog();
  v9Scene.active = false; v9Scene.bounty = null; v9Scene.activeContext = null;
  v9Scene.vehicles = []; v9Scene.npcs = []; v9Scene.crates = [];
  v9Scene.extractions = []; v9Scene.extractionRunId = ""; v9Scene.roadMission = null;
  v9Scene.skirmish = null;
}

export function getV9SceneEntities() { return v9Scene; }
