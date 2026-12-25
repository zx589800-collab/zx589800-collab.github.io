// ==========================================================
// GLOBAL AR HUNT V11 - 副本輪替、全台 26 處校正喪屍據點（外層公園對齊）、道路／門口±1樓出怪與個人冷卻 (dungeon.js) [Part 1/2]
// 1. 同步校正中正紀念堂園區、新莊運動公園、苗栗經國路體育場、恆春石牌公園（猴洞山）與宜蘭中興文創 5 處固定喪屍座標
// 2. 12H 1.5km 隨機喪屍據點採 0.06° 鄉鎮市區固定網格快取，不再以玩家為中心漂移
// 3. 隨機喪屍室外強制於道路生成；隨機與固定喪屍副本掃描到門口／樓梯通道且有上下樓層時，啟用 ±1 樓出怪
// 4. 完整保留個人 30 分鐘冷卻、初高階鑰匙組隊檢核、全副本復活針與 30 秒倒地常數
// ==========================================================
import { clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=9.0";
import { generateAppearanceFromSeed } from "./sprites.js?v=10.0";
import { isPointInsideAnyBuilding } from "./buildings.js?v=11.0";
import {
  FALLBACK_PARKS, isPointInPolygon, getDistanceToLargeParkBoundary,
  getOsmSites, getOsmStatus, getMilitaryZonesCount, isNearMilitaryZone,
  loadOsmCache, refreshNearbyParkSites as refreshOsmSitesRaw,
  applyFixedZombiePolygons, refreshFixedZombiePolygons, refreshPolygonsForViewport,
  pickRoadsidePoint,
} from "./parks_data.js?v=10.0";
import {
  DUNGEON_DROP_POOL, ENEMY_TIER_MULT, DIFFICULTY_TIER_RANGES,
  rollTierInRange, createMobFromArchetype, buildWaveMobsCore,
  buildBossSummonMobs, rescaleMobsForTeamCount, recordMobAggro,
  selectMobTarget, stepMedicHeal, stepMobMovement, stepSpecialMobBehaviors,
  serializeMobs, deserializeMobs, rollRandomDropItems,
} from "./mob_ai.js?v=11.0";
import {
  FIXED_NEST_UNLOCK_KILLS, RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL,
  NEST_PHASE_META, getRandomZombieWindowInfo, buildRandomZombieZone,
  resolveNestPhase, createZombieNestMob, calcZombieContributionScore,
  calcCoopClearReward, buildZombieWaveMobs, stepZombieBehaviors,
} from "./zombie_mode.js?v=11.0";

export {
  isPointInPolygon, getDistanceToLargeParkBoundary,
  DUNGEON_DROP_POOL, buildBossSummonMobs, rescaleMobsForTeamCount,
  recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  serializeMobs, deserializeMobs, rollRandomDropItems,
  FIXED_NEST_UNLOCK_KILLS, RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL,
  NEST_PHASE_META, getRandomZombieWindowInfo,
};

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
export const SKIRMISH_MAX_ROUNDS = 3;
export const SKIRMISH_DURATION_MS = 60 * 1000;
export const SKIRMISH_REWARD_COINS = 80;
export const ZOMBIE_DAILY_MAX = 3;
export const ZOMBIE_MAX_ROUNDS = 3;
export const REVIVE_SYRINGE_COOLDOWN_MS = 3 * 60 * 1000;

export const PERSONAL_DUNGEON_CD_MS = 30 * 60 * 1000;
export const DUNGEON_DOWN_WAIT_MS = 30 * 1000;
export const DUNGEON_DOWN_MOVE_EXIT_M = 15;

const PERSONAL_CD_STORAGE_KEY = "ar_personal_dg_cd_v11";
const PVE_OFF_FLOOR_FAILSAFE_MS = 18 * 1000;
const MELEE_MIN_DIST_M = 2.8;
const MELEE_HOLD_DIST_M = 3.5;

function mkFixedZombieSite(id, name, lat, lng, radiusM = 140) {
  return {
    id,
    name,
    category: "固定喪屍據點 · PvPvE（母巢）",
    lat,
    lng,
    centerLat: lat,
    centerLng: lng,
    radiusM,
    polygon: null,
    hasExactPoly: false,
    isZombieClearSite: true,
    unlockKills: FIXED_NEST_UNLOCK_KILLS,
  };
}

// ── 全台 26 處固定喪屍清剿據點（已同步校正中正紀念堂園區／新莊運動公園／苗栗體育場／恆春石牌公園／宜蘭中興文創） ──
export const OPEN_ZOMBIE_CLEAR_SITES = [
  mkFixedZombieSite("open_zombie_kl_culture",       "基隆市文化／海洋廣場",       25.1306, 121.7443, 110),
  mkFixedZombieSite("open_zombie_tp_liberty",       "中正紀念堂園區",             25.0357, 121.5202, 220),
  mkFixedZombieSite("open_zombie_tp_tmc",           "台北流行音樂中心戶外廣場",   25.0525, 121.5987, 130),
  mkFixedZombieSite("open_zombie_nt_civic",         "新北市市民廣場（板橋）",     25.0135, 121.4648, 130),
  mkFixedZombieSite("open_zombie_nt_xinzhuang",     "新莊運動公園",               25.0414, 121.4488, 220),
  mkFixedZombieSite("open_zombie_ty_arts",          "桃園藝文廣場",               25.0165, 121.3005, 140),
  mkFixedZombieSite("open_zombie_ty_stadium",       "桃園市立田徑場／巨蛋廣場",   24.9935, 121.3248, 150),
  mkFixedZombieSite("open_zombie_hc_stadium",       "新竹市立體育場廣場",         24.8010, 120.9818, 120),
  mkFixedZombieSite("open_zombie_hcc_stadium",      "新竹縣體育場廣場（竹北）",   24.8211, 121.0185, 150),
  mkFixedZombieSite("open_zombie_ml_stadium",       "苗栗縣立體育場",             24.5772, 120.8414, 160),
  mkFixedZombieSite("open_zombie_tc_civic",         "台中市民廣場（草悟道）",     24.1501, 120.6636, 130),
  mkFixedZombieSite("open_zombie_tc_wenxin",        "台中文心森林公園圓滿劇場",   24.1458, 120.6443, 140),
  mkFixedZombieSite("open_zombie_ch_stadium",       "彰化縣立體育場",             24.0694, 120.5567, 150),
  mkFixedZombieSite("open_zombie_ntou_stadium",     "南投縣立體育場",             23.9038, 120.6813, 140),
  mkFixedZombieSite("open_zombie_yl_stadium",       "斗六膨鼠森林公園",           23.6982, 120.5300, 140),
  mkFixedZombieSite("open_zombie_cy_stadium",       "嘉義市立體育場",             23.4735, 120.4619, 140),
  mkFixedZombieSite("open_zombie_tn_stadium",       "台南市立體育場廣場",         22.9781, 120.2066, 150),
  mkFixedZombieSite("open_zombie_kh_culture",       "高雄市文化中心圓形廣場",     22.6270, 120.3175, 140),
  mkFixedZombieSite("open_zombie_kh_national",      "高雄國家體育場（世運廣場）", 22.7029, 120.2949, 160),
  mkFixedZombieSite("open_zombie_pt_stadium",       "屏東縣立體育場／屏東公園",   22.6752, 120.4932, 140),
  mkFixedZombieSite("open_zombie_pt_hengchun",      "恆春石牌公園（猴洞山）",     22.0042, 120.7428, 140),
  mkFixedZombieSite("open_zombie_il_zhongxing",     "宜蘭中興文化創意園區",       24.6943, 121.7715, 160),
  mkFixedZombieSite("open_zombie_tt_tiehua",        "台東鐵花村／鐵道藝術村草坪", 22.7517, 121.1466, 130),
  mkFixedZombieSite("open_zombie_hualien_culture",  "花蓮縣文化局廣場",           23.9888, 121.6296, 120),
  mkFixedZombieSite("open_zombie_hualien_dexing",   "花蓮德興運動場",             24.0033, 121.5835, 150),
  mkFixedZombieSite("open_zombie_hualien_dongdamen","花蓮東大門夜市廣場",         23.9739, 121.6110, 140),
];

const JUNK_DROP_TABLE = [
  { id: "junk_scrap_metal",   kind: "junk", tier: 1, icon: "🔩", name: "生鏽廢鐵片",   sellCoins: 15, weight: 0.25 },
  { id: "junk_broken_radio",  kind: "junk", tier: 1, icon: "📻", name: "損壞對講機",   sellCoins: 22, weight: 0.30 },
  { id: "junk_empty_shell",   kind: "junk", tier: 1, icon: "🥫", name: "空彈殼袋",     sellCoins: 18, weight: 0.20 },
  { id: "junk_cracked_optic", kind: "junk", tier: 2, icon: "🔎", name: "裂鏡瞄具殘件", sellCoins: 38, weight: 0.22 },
  { id: "junk_copper_coil",   kind: "junk", tier: 2, icon: "🧵", name: "廢棄銅線圈",   sellCoins: 45, weight: 0.35 },
  { id: "junk_burnt_board",   kind: "junk", tier: 2, icon: "📟", name: "燒毀軍用主板", sellCoins: 55, weight: 0.18 },
];

const ROTATION_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_CYCLE_MS = 6 * 60 * 60 * 1000;
const EXTRACTION_NORMAL_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_EXIT_ROTATE_MS = 10 * 60 * 1000;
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
    greeting: "【週末限定】夜戰特供黑市\n• 特價初階鑰匙 x1（120 幣）\n• 戰利品超高價收購（售價 +25%）",
    options: [
      { label: "🔑 特價購買初階鑰匙 x1 (120 幣)", action: "buy_supply", itemId: "dungeonKey", costCoins: 120 },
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
    desc: "≥15 公頃大型公園 24H 無限回合突圍！4h 普通(T1~T4) / 2h 困難(T5~T7) 錯開輪替，結束後個人冷卻 30 分鐘",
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
  zombie: {
    id: "zombie", name: "固定喪屍母巢清剿", icon: "🧟", waves: Infinity,
    desc: "空曠據點 PvPvE 清剿（單人／組隊皆可）！共用擊殺解鎖母巢 3 型態，結束後個人冷卻 30 分鐘",
    rewards: { normal: { coins: 260, pts: 40, dropMin: 2, dropMax: 3 } },
  },
  random_zombie: {
    id: "random_zombie", name: "12H 區域喪屍清剿", icon: "☣️", waves: Infinity,
    desc: "半徑 1.5km 純合作 PvE（單人／組隊皆可 · 禁 PvP），依貢獻分配成果，結束後個人冷卻 30 分鐘",
    rewards: { normal: { coins: 420, pts: 60, dropMin: 2, dropMax: 4 } },
  },
};

export const DUNGEON_VARIANTS = [
  { id: "tower_normal",       modeId: "tower",         difficulty: "normal", label: "訊號塔守護·普通",       shortTag: "訊號塔·普", icon: "🏰", diffName: "普通", color: "#6366f1", strokeColor: "#e0e7ff" },
  { id: "tower_hard",         modeId: "tower",         difficulty: "hard",   label: "訊號塔守護·困難",       shortTag: "訊號塔·困", icon: "⚔️", diffName: "困難", color: "#a855f7", strokeColor: "#f3e8ff" },
  { id: "boss_normal",        modeId: "boss",          difficulty: "normal", label: "攻堅陣地(Boss)·普通",   shortTag: "攻堅·普",   icon: "🐉", diffName: "普通", color: "#ec4899", strokeColor: "#fce7f3" },
  { id: "boss_hard",          modeId: "boss",          difficulty: "hard",   label: "攻堅陣地(Boss)·困難",   shortTag: "攻堅·困",   icon: "👹", diffName: "困難", color: "#f97316", strokeColor: "#ffedd5" },
  { id: "boss_hell",          modeId: "boss",          difficulty: "hell",   label: "攻堅陣地(Boss)·地獄",   shortTag: "攻堅·獄",   icon: "💀", diffName: "地獄", color: "#991b1b", strokeColor: "#fde047" },
  { id: "airdrop_normal",     modeId: "airdrop",       difficulty: "normal", label: "高價值空投·普通",       shortTag: "空投·普",   icon: "📦", diffName: "普通", color: "#f59e0b", strokeColor: "#fef3c7" },
  { id: "airdrop_hard",       modeId: "airdrop",       difficulty: "hard",   label: "高價值空投·困難",       shortTag: "空投·困",   icon: "🟥", diffName: "困難", color: "#ef4444", strokeColor: "#fee2e2" },
  { id: "extraction_park",    modeId: "extraction",    difficulty: "normal", label: "大型公園突圍(24H)",      shortTag: "突圍·24H",  icon: "🌲", diffName: "突圍", color: "#10b981", strokeColor: "#d1fae5" },
  { id: "road_npc_event",     modeId: "road_npc",      difficulty: "normal", label: "AI 道路隨機 NPC 事件",   shortTag: "道路NPC",   icon: "🚶", diffName: "事件", color: "#c084fc", strokeColor: "#f3e8ff" },
  { id: "zombie_horde",       modeId: "zombie",        difficulty: "normal", label: "固定喪屍清剿(PvPvE)",    shortTag: "喪屍母巢",  icon: "🧟", diffName: "PvPvE", color: "#22c55e", strokeColor: "#bbf7d0" },
  { id: "random_zombie_coop", modeId: "random_zombie", difficulty: "normal", label: "12H 區域喪屍清剿(PvE)",  shortTag: "12H清剿",   icon: "☣️", diffName: "合作PvE", color: "#16a34a", strokeColor: "#bbf7d0" },
];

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
  onRandomZombieAutoExit: null,
  onMissionProgress: null,
  captureAcLedger: null,
  getEffectiveRiotMaxHp: null,
};

let activeAirdrop = null, nextAirdropAtMs = 0, nextCrateEventMs = 0, nextNpcSpawnMs = 0;
let testSite = null, testVariantId = localStorage.getItem(TEST_VARIANT_KEY) || "tower_normal";
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;
let zombieZoneDocsMap = new Map(), zombieZoneUnsub = null;
let cachedRandomZombieZone = null, cachedRandomZoneSig = "";

let v9Scene = {
  active: false, timeLeftSec: 300, spawnProtectionUntil: 0,
  bounty: null, activeNpc: null, activeContext: null,
  vehicles: [], npcs: [], crates: [], extractions: [],
  extractionRunId: "", extractionNextAmbushAt: 0, extractionNextCrateAt: 0,
  extractionLastAliveCount: 0, extractionZoneTier: 2,
  extractionLastDiff: "", extractionLastWarnMin: -1,
  roadMission: null,
  skirmish: null,
  zombieHorde: null,
  randomZombieNextWaveAt: 0,
};
let idSeq = 1;
const nextV9Id = (p) => `${p}_${Date.now().toString(36)}_${idSeq++}`;

export function isNpcSafeModeActive() { return Boolean(v9Scene.activeNpc || v9Scene.roadMission); }
export function isSkirmishActive() { return Boolean(v9Scene.skirmish); }
export function isZombieHordeActive() { return Boolean(v9Scene.zombieHorde); }
export function hasActiveTestVehicle() { return v9Scene.vehicles.some((v) => v && v.isTestEntity && v.hp > 0); }
export function clearTestVehicles() { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v?.isTestEntity); }

// ── 個人 30 分鐘冷卻工具（大型突圍／固定喪屍／隨機喪屍專用，防隊長繞過帶入） ──
export function getPersonalCooldownKey(modeId, site = null) {
  if (site?.isLargePark || modeId === "extraction") return "extraction";
  if (site?.isZombieClearSite || modeId === "zombie") return "zombie";
  if (site?.isRandomZombieZone || modeId === "random_zombie") return "random_zombie";
  return "";
}

function readLocalPersonalCd() {
  try {
    const raw = localStorage.getItem(PERSONAL_CD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object") ? parsed : {};
  } catch (_) { return {}; }
}

function writeLocalPersonalCd(cdObj) {
  try { localStorage.setItem(PERSONAL_CD_STORAGE_KEY, JSON.stringify(cdObj || {})); } catch (_) {}
}

export function getPersonalDungeonCooldownLeft(playerState, cdKey, now = ctx.now()) {
  if (!cdKey || playerState?.devTestMode) return 0;
  const fromState = Number(playerState?.personalDungeonCd?.[cdKey] || 0);
  const fromLocal = Number(readLocalPersonalCd()?.[cdKey] || 0);
  const until = Math.max(fromState, fromLocal);
  return Math.max(0, until - now);
}

export function setPersonalDungeonCooldown(playerState, modeId, site = null, now = ctx.now()) {
  if (!playerState || site?.isTest || playerState.devTestMode) return;
  const cdKey = getPersonalCooldownKey(modeId, site);
  if (!cdKey) return;
  const until = now + PERSONAL_DUNGEON_CD_MS;
  if (!playerState.personalDungeonCd || typeof playerState.personalDungeonCd !== "object") {
    playerState.personalDungeonCd = {};
  }
  playerState.personalDungeonCd[cdKey] = until;
  const merged = { ...readLocalPersonalCd(), ...playerState.personalDungeonCd };
  writeLocalPersonalCd(merged);
}

function getOnlinePartyMates(playerState, now = ctx.now()) {
  if (!playerState?.partyKey) return [];
  const mates = [];
  const seen = new Set();
  const pushMate = (m) => {
    if (!m || !m.uid || m.uid === playerState.uid || seen.has(m.uid)) return;
    if (m.online === false) return;
    seen.add(m.uid);
    mates.push(m);
  };
  if (Array.isArray(playerState.partyMembers)) {
    playerState.partyMembers.forEach(pushMate);
  }
  if (playerState.enemies && typeof playerState.enemies.forEach === "function") {
    playerState.enemies.forEach((p) => {
      if (p?.partyKey && p.partyKey === playerState.partyKey) pushMate(p);
    });
  }
  return mates;
}

export function checkPartyPersonalCooldown(playerState, modeId, site, useKey = false, now = ctx.now()) {
  const cdKey = getPersonalCooldownKey(modeId, site);
  const keyMeta = getRequiredKeyMeta(getSiteVariant(site, now)?.difficulty || "normal", modeId);
  if (!cdKey || site?.isTest) return { ok: true, selfOnCd: false, blockedMembers: [], keyMeta };

  const selfLeft = getPersonalDungeonCooldownLeft(playerState, cdKey, now);
  const mates = getOnlinePartyMates(playerState, now);
  const cooledList = [];
  if (selfLeft > 0) {
    cooledList.push({
      uid: playerState.uid,
      codename: "你",
      isSelf: true,
      leftMs: selfLeft,
      hasKey: Boolean(playerState.devTestMode || Number(playerState.inv?.[keyMeta.keyId] || 0) > 0),
    });
  }
  mates.forEach((m) => {
    const mUntil = Number(m?.personalDungeonCd?.[cdKey] || 0);
    const mLeft = Math.max(0, mUntil - now);
    if (mLeft > 0) {
      const mKeyCnt = Number(m?.inv?.[keyMeta.keyId] ?? m?.keyCounts?.[keyMeta.keyId] ?? 0);
      cooledList.push({
        uid: m.uid,
        codename: m.codename || "隊友",
        isSelf: false,
        leftMs: mLeft,
        hasKey: mKeyCnt > 0,
      });
    }
  });

  if (cooledList.length === 0) {
    return { ok: true, selfOnCd: false, blockedMembers: [], keyMeta };
  }

  if (!useKey) {
    const desc = cooledList.map((c) => `${c.codename}(剩 ${ctx.fmtMMSS(c.leftMs)})`).join("、");
    return {
      ok: false,
      selfOnCd: selfLeft > 0,
      blockedMembers: cooledList,
      keyMeta,
      error: `⏳ 個人冷卻 30 分鐘中：${desc}（組隊時全員皆須冷卻完畢，或冷卻中成員每人消耗 1 把${keyMeta.name}）`,
    };
  }

  const missingKey = cooledList.filter((c) => !c.hasKey);
  if (missingKey.length > 0) {
    const names = missingKey.map((c) => c.codename).join("、");
    return {
      ok: false,
      selfOnCd: selfLeft > 0,
      blockedMembers: cooledList,
      keyMeta,
      error: `🔑 組隊免等冷卻須每人持有${keyMeta.name}，以下成員不足：${names}`,
    };
  }

  return {
    ok: true,
    selfOnCd: selfLeft > 0,
    consumeSelfKey: selfLeft > 0 && !playerState.devTestMode,
    cooledMembers: cooledList,
    keyMeta,
  };
}

export function getZombieZoneDoc(zoneId) {
  if (!zoneId) return null;
  return zombieZoneDocsMap.get(zoneId) || zombieZoneDocsMap.get(makeSafeDocId(zoneId)) || null;
}

// ── 取得當期 12H 半徑 1.5km 隨機喪屍據點（依 0.06° 市／區／鄉鎮固定網格生成，不隨玩家移動漂移） ──
export function getCurrentRandomZombieZone(playerState = ctx.getState?.(), now = ctx.now()) {
  const st = playerState;
  if (!st || !Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return null;
  const win = getRandomZombieWindowInfo(now);
  const gx = Math.floor(st.lat / 0.06);
  const gy = Math.floor(st.lng / 0.06);
  const sig = `tw_${gx}_${gy}|${win.windowKey}`;

  if (!cachedRandomZombieZone || cachedRandomZoneSig !== sig) {
    const osm = getOsmSites();
    const parks = osm.length > 0 ? osm : FALLBACK_PARKS;
    const avoidSites = [...parks, ...OPEN_ZOMBIE_CLEAR_SITES];
    cachedRandomZombieZone = buildRandomZombieZone(st.lat, st.lng, {
      now,
      avoidSites,
    });
    cachedRandomZoneSig = sig;
  }

  const cloud = getZombieZoneDoc(cachedRandomZombieZone.id);
  const totalKills = Math.max(0, Number(cloud?.totalKills || 0));
  const clearGoal = Number(cachedRandomZombieZone.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const status = cloud?.status === "cleared" || totalKills >= clearGoal ? "cleared" : "active";

  return {
    ...cachedRandomZombieZone,
    status,
    totalKills,
    clearGoal,
    totalScore: Math.max(0, Number(cloud?.totalScore || 0)),
    contributors: (cloud?.contributors && typeof cloud.contributors === "object") ? cloud.contributors : {},
    progressText: `進度 ${Math.min(totalKills, clearGoal)}/${clearGoal}`,
  };
}

export function isPlayerInRandomZombieRange(playerState = ctx.getState?.(), now = ctx.now()) {
  const st = playerState;
  if (!st) return { inRange: false, zone: null, distM: Infinity };
  const zone = getCurrentRandomZombieZone(st, now);
  if (!zone) return { inRange: false, zone: null, distM: Infinity };
  const distM = distMeters(st.lat, st.lng, zone.lat, zone.lng);
  return { inRange: distM <= (zone.radiusM || RANDOM_ZOMBIE_RADIUS_M), zone, distM };
}

export function isZombieDungeonMode(playerState) {
  const st = playerState || ctx.getState?.();
  if (!st) return false;
  if (v9Scene.zombieHorde) return true;
  if (st.inDungeon && (
    st.dungeon?.modeId === "zombie"
    || st.dungeon?.modeId === "random_zombie"
    || st.dungeon?.site?.isZombieClearSite
    || st.dungeon?.site?.isRandomZombieZone
  )) return true;
  return false;
}

export function getReviveSyringeCandidates(playerState, now = ctx.now()) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon) return [];
  const myParty = st.partyKey || "";
  const list = [];
  const seen = new Set();

  const tryPush = (p, isAlly) => {
    if (!p || !p.uid || p.uid === st.uid || seen.has(p.uid)) return;
    const isDown = Boolean(p.spectating || (p.hp != null && p.hp <= 0) || (p.deadUntil && now < p.deadUntil));
    if (!isDown) return;
    seen.add(p.uid);
    list.push({
      uid: p.uid,
      codename: p.codename || "倒地玩家",
      isAlly: Boolean(isAlly),
      floor: p.floor || 1,
    });
  };

  if (Array.isArray(st.partyMembers)) {
    st.partyMembers.forEach((m) => tryPush(m, true));
  }
  if (st.enemies && typeof st.enemies.forEach === "function") {
    st.enemies.forEach((p) => {
      const sameParty = Boolean(myParty && p?.partyKey && p.partyKey === myParty);
      tryPush(p, sameParty);
    });
  }
  return list;
}

export function checkDungeonFailCondition(playerState, now = ctx.now()) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon) return { failed: false, isSolo: true };
  const teamCount = Math.max(1, Math.floor(Number(st.dungeon.teamCount || 1)));
  const selfDown = Boolean(st.hp <= 0 || st.dungeon.spectating || now < (st.deadUntil || 0));
  if (teamCount <= 1) {
    return { failed: selfDown, isSolo: true };
  }
  if (!selfDown) return { failed: false, isSolo: false };
  const mates = Array.isArray(st.partyMembers) ? st.partyMembers.filter((m) => m && m.uid !== st.uid) : [];
  if (mates.length === 0) return { failed: true, isSolo: true };
  const anyMateAlive = mates.some((m) => !m.spectating && (m.hp == null || m.hp > 0) && (!m.deadUntil || now >= m.deadUntil));
  return { failed: !anyMateAlive, isSolo: false };
}

// ── 室內 360° 跨樓層生怪與隨機／固定喪屍道路＋門口通道 ±1 樓出怪控制 ──
function clampFloorToBounds(rawFloor, maxFloor, minBasement) {
  const maxF = Math.max(1, Math.round(Number(maxFloor) || 1));
  const minB = Math.max(0, Math.round(Number(minBasement) || 0));
  const minAllowed = minB > 0 ? -minB : 1;
  let f = Math.round(Number(rawFloor) || 1);
  if (f === 0) f = minB > 0 ? -1 : 1;
  return clamp(f, minAllowed, maxF);
}

function pickAdjacentFloor(curFloor, maxFloor, minBasement, dir) {
  let target = curFloor + dir;
  if (target === 0) target = dir < 0 ? (minBasement > 0 ? -1 : 1) : 1;
  return clampFloorToBounds(target, maxFloor, minBasement);
}

function buildZombieSpawnOptions(playerState, centerLat, centerLng, isRandomZombie = false) {
  const isIndoor = playerState?.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(playerState?.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(playerState?.minBasement || 0)));
  const curF = isIndoor ? clampFloorToBounds(playerState?.floor || 1, maxF, minB) : 1;
  const portals = (Array.isArray(playerState?.aiEntryPortals) ? playerState.aiEntryPortals : [])
    .filter((p) => p && (p.kind === "door" || p.kind === "stairs"));
  const canUp = isIndoor && curF < maxF;
  const canDown = isIndoor && ((minB > 0 && curF > -minB) || curF > 1);
  const canUsePortalFloors = isIndoor && portals.length > 0 && (canUp || canDown);

  return {
    isZombieHordeMob: false,
    pickSpawnPos: (_kind, idx) => {
      if (canUsePortalFloors && (idx % 3 === 1 || idx % 3 === 2)) {
        const portal = portals[idx % portals.length];
        const dir = (idx % 3 === 1 && canDown) ? -1 : (canUp ? 1 : -1);
        const targetF = pickAdjacentFloor(curF, maxF, minB, dir);
        const bear = typeof portal?.headingDeg === "number"
          ? normDeg(portal.headingDeg + (Math.random() * 20 - 10))
          : Math.random() * 360;
        const pos = offsetLatLng(centerLat, centerLng, 10 + Math.random() * 8, bear);
        return { lat: pos.lat, lng: pos.lng, floor: targetF };
      }
      if (isRandomZombie && !isIndoor) {
        const rp = pickRoadsidePoint(centerLat, centerLng, 16, 38);
        return { lat: rp.lat, lng: rp.lng, floor: 1 };
      }
      return { floor: curF };
    },
  };
}

function assignIndoorMobFloors(mobs, playerState, opts = null) {
  if (!Array.isArray(mobs) || !playerState) return mobs;
  const isIndoor = playerState.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(playerState.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(playerState.minBasement || 0)));
  const curF = isIndoor ? clampFloorToBounds(playerState.floor || 1, maxF, minB) : 1;

  if (!isIndoor) {
    mobs.forEach((m) => {
      if (!m) return;
      m.floor = 1;
      m.spawnFloor = 1;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
    });
    return mobs;
  }

  if (opts?.preserveAssignedFloors) {
    mobs.forEach((m) => {
      if (!m) return;
      m.floor = m.isBoss || m.isNest ? curF : clampFloorToBounds(m.floor ?? curF, maxF, minB);
      m.spawnFloor = m.floor;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
    });
    return mobs;
  }

  const canUp = curF < maxF;
  const canDown = (minB > 0 && curF > -minB) || curF > 1;

  mobs.forEach((m, idx) => {
    if (!m) return;
    if (m.isBoss || m.isNest || (!canUp && !canDown)) {
      m.floor = curF;
      m.spawnFloor = curF;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
      return;
    }
    if (idx % 3 === 1 && canDown) {
      m.floor = pickAdjacentFloor(curF, maxF, minB, -1);
    } else if (idx % 3 === 2 && canUp) {
      m.floor = pickAdjacentFloor(curF, maxF, minB, 1);
    } else {
      m.floor = curF;
    }
    m.floor = clampFloorToBounds(m.floor, maxF, minB);
    m.spawnFloor = m.floor;
    m.floorTransitionDir = "";
    m.floorTransitionUntil = 0;
  });
  return mobs;
}

export function buildWaveMobs(modeId, difficulty, wave, siteLat, siteLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const st = ctx.getState?.();
  const safeFloor = st && st.aiMode === "indoor"
    ? clampFloorToBounds(floor, st.maxFloor || 1, st.minBasement || 0)
    : 1;

  if (modeId === "zombie") {
    const spawnOpts = buildZombieSpawnOptions(st, siteLat, siteLng, false);
    const zMobs = buildZombieWaveMobs(wave, siteLat, siteLng, safeFloor, now, spawnOpts);
    zMobs.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
    if (wave === 1) {
      const site = st?.dungeon?.site;
      const cloud = site?.id ? getZombieZoneDoc(site.id) : null;
      const sharedKills = Math.max(0, Number(cloud?.totalKills || st?.dungeon?.sharedKills || 0));
      const nestLat = site?.lat ?? siteLat;
      const nestLng = site?.lng ?? siteLng;
      const nest = createZombieNestMob(nestLat, nestLng, teamCount, safeFloor, now, site?.unlockKills || FIXED_NEST_UNLOCK_KILLS);
      if (cloud && typeof cloud.nestHp === "number" && cloud.nestHp > 0) {
        nest.hp = Math.min(nest.maxHp, Math.round(cloud.nestHp));
      }
      const ph = resolveNestPhase(nest, sharedKills, nest.unlockKills);
      nest.nestPhase = ph.id;
      nest.invulnerable = ph.invulnerable;
      nest.dmgTakenMult = ph.dmgTakenMult;
      zMobs.unshift(nest);
    }
    return assignIndoorMobFloors(zMobs, st, { preserveAssignedFloors: true });
  }

  if (modeId === "random_zombie") {
    const spawnOpts = buildZombieSpawnOptions(st, siteLat, siteLng, true);
    const rMobs = buildZombieWaveMobs(wave, siteLat, siteLng, safeFloor, now, spawnOpts);
    rMobs.forEach((m) => { m.isZombieHordeMob = false; m.isRandomZombieMob = true; });
    return assignIndoorMobFloors(rMobs, st, { preserveAssignedFloors: true });
  }

  if (modeId === "extraction") {
    v9Scene.extractionZoneTier = difficulty === "hard" ? 4 : 2;
  }
  const coreMobs = buildWaveMobsCore(modeId, difficulty, wave, siteLat, siteLng, teamCount, safeFloor, now);
  return assignIndoorMobFloors(coreMobs, st);
}

function findClearSlidePos(fromLat, fromLng, baseBear, stepM, checkBuilding) {
  const offsets = [45, -45, 90, -90, 135, -135, 180];
  for (let i = 0; i < offsets.length; i++) {
    const cand = offsetLatLng(fromLat, fromLng, stepM, normDeg(baseBear + offsets[i]));
    if (!checkBuilding || !isPointInsideAnyBuilding(cand.lat, cand.lng)) {
      return cand;
    }
  }
  return offsetLatLng(fromLat, fromLng, stepM, normDeg(baseBear + 90));
}

function stepMobAntiStuckAndFloorClimb(state, now, dt) {
  const mobs = Array.isArray(state?.dungeonEnemies) ? state.dungeonEnemies : [];
  if (mobs.length === 0) {
    state.pveOffFloorSince = 0;
    return;
  }

  const pLat = state.lat;
  const pLng = state.lng;
  const isIndoor = state.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(state.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(state.minBasement || 0)));
  const pFloor = isIndoor ? clampFloorToBounds(state.floor || 1, maxF, minB) : 1;
  const portals = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
  const stairPortal = portals.find((p) => p && p.kind === "stairs") || portals[0] || null;
  const alive = [];
  let hasSameFloorAlive = false;

  for (let i = 0; i < mobs.length; i++) {
    const m = mobs[i];
    if (!m || m.hp <= 0) continue;
    alive.push(m);

    if (m.isNest) {
      hasSameFloorAlive = true;
      continue;
    }

    if (isIndoor) {
      m.floor = clampFloorToBounds(m.floor ?? pFloor, maxF, minB);
    } else {
      m.floor = 1;
    }

    const mLat = m.dispLat ?? m.lat;
    const mLng = m.dispLng ?? m.lng;
    const distToPlayer = distMeters(pLat, pLng, mLat, mLng);

    if (m._prevNextAttackAt && m.nextAttackAt > m._prevNextAttackAt + 200) {
      m._meleeRecoverUntil = now + 700;
    }
    m._prevNextAttackAt = m.nextAttackAt || 0;

    if (isIndoor && m.floor !== pFloor) {
      if (!m._climbStartAt) m._climbStartAt = now;
      const dir = pFloor > m.floor ? 1 : -1;
      const climbDelayMs = m.isZombie ? 5500 : 7500;
      const targetBear = stairPortal && typeof stairPortal.headingDeg === "number"
        ? stairPortal.headingDeg
        : bearingDeg(mLat, mLng, pLat, pLng);

      const elapsedClimb = now - m._climbStartAt;
      if (elapsedClimb >= Math.max(1500, climbDelayMs - 3000) || (m._failsafePullAt && now < m._failsafePullAt)) {
        m.floorTransitionDir = dir > 0 ? "up" : "down";
        m.floorTransitionUntil = now + 2600;
      }

      const stepPos = offsetLatLng(mLat, mLng, Math.max(0.8, (m.speedMps || 2.1) * 0.72) * dt, targetBear);
      m.lat = stepPos.lat; m.lng = stepPos.lng;
      m.dispLat = stepPos.lat; m.dispLng = stepPos.lng;

      const failsafeReady = Boolean(m._failsafePullAt && now >= m._failsafePullAt);
      if (failsafeReady || elapsedClimb >= climbDelayMs || distToPlayer <= 8.5) {
        let nextF = failsafeReady ? pFloor : (m.floor + dir);
        if (nextF === 0) nextF = dir > 0 ? 1 : -1;
        m.floor = clampFloorToBounds(nextF, maxF, minB);
        m._climbStartAt = now;
        m._failsafePullAt = 0;

        if (m.floor === pFloor) {
          m.floorTransitionDir = dir > 0 ? "up" : "down";
          m.floorTransitionUntil = now + 2200;
          if (stairPortal && typeof stairPortal.headingDeg === "number") {
            const entryPos = offsetLatLng(pLat, pLng, 7.5 + Math.random() * 4, stairPortal.headingDeg);
            m.lat = entryPos.lat; m.lng = entryPos.lng;
            m.dispLat = entryPos.lat; m.dispLng = entryPos.lng;
          }
        }
      }
      continue;
    }

    hasSameFloorAlive = true;
    m._failsafePullAt = 0;
    if (m.floorTransitionUntil && now >= m.floorTransitionUntil) {
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
    }

    const isMeleeType = Boolean(m.isZombie || m.kind === "rusher" || m.kind === "berserker" || m.kind === "wardog" || m.kind === "bomber");
    if (isMeleeType && m.kind !== "z_spitter") {
      if (m._flankSlotAngle == null) {
        m._flankSlotAngle = ((i % 7) - 3) * 26;
      }
      if (now < (m._meleeRecoverUntil || 0) && m._lastStableLat != null) {
        m.lat = m._lastStableLat; m.lng = m._lastStableLng;
        m.dispLat = m._lastStableLat; m.dispLng = m._lastStableLng;
      } else if (distToPlayer < MELEE_MIN_DIST_M) {
        const awayBear = normDeg(bearingDeg(pLat, pLng, mLat, mLng) + (m._flankSlotAngle * 0.25));
        const holdPos = offsetLatLng(pLat, pLng, MELEE_HOLD_DIST_M, awayBear);
        m.lat = holdPos.lat; m.lng = holdPos.lng;
        m.dispLat = holdPos.lat; m.dispLng = holdPos.lng;
      }
      m._lastStableLat = m.lat;
      m._lastStableLng = m.lng;
    }

    const checkBldg = !isIndoor && !m.isFlying;
    if (checkBldg && isPointInsideAnyBuilding(m.lat, m.lng)) {
      const toPlayer = bearingDeg(m.lat, m.lng, pLat, pLng);
      const slid = findClearSlidePos(m.lat, m.lng, toPlayer, 3.2, true);
      m.lat = slid.lat; m.lng = slid.lng;
      m.dispLat = slid.lat; m.dispLng = slid.lng;
    }

    if (!m._stuckCheckAt) {
      m._stuckCheckAt = now;
      m._stuckRefLat = m.lat;
      m._stuckRefLng = m.lng;
    } else if (now - m._stuckCheckAt >= 3000) {
      const movedM = distMeters(m._stuckRefLat, m._stuckRefLng, m.lat, m.lng);
      if (movedM < 0.45 && distToPlayer > 3.8 && now >= (m._meleeRecoverUntil || 0)) {
        const toPlayer = bearingDeg(m.lat, m.lng, pLat, pLng);
        const sideSign = (m._unstuckFlip = -(m._unstuckFlip || 1));
        const escaped = checkBldg
          ? findClearSlidePos(m.lat, m.lng, normDeg(toPlayer + sideSign * 45), 2.5, true)
          : offsetLatLng(m.lat, m.lng, 2.4, normDeg(toPlayer + sideSign * 52));
        m.lat = escaped.lat; m.lng = escaped.lng;
        m.dispLat = escaped.lat; m.dispLng = escaped.lng;
      }
      m._stuckCheckAt = now;
      m._stuckRefLat = m.lat;
      m._stuckRefLng = m.lng;
    }
  }

  if (isIndoor && alive.length > 0 && !hasSameFloorAlive) {
    if (!state.pveOffFloorSince) {
      state.pveOffFloorSince = now;
    } else if (now - state.pveOffFloorSince >= PVE_OFF_FLOOR_FAILSAFE_MS) {
      let triggered = false;
      alive.forEach((m) => {
        if (!m.isNest && !m._failsafePullAt) {
          m._failsafePullAt = now + 3000;
          m.floorTransitionDir = pFloor > m.floor ? "up" : "down";
          m.floorTransitionUntil = now + 3600;
          triggered = true;
        }
      });
      if (triggered) {
        ctx.showToast?.("🪜 偵測到敵軍位於其他樓層，正循樓梯向你所在樓層推進！", 2400);
      }
    }
  } else {
    state.pveOffFloorSince = 0;
  }

  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j];
      if (a.isNest || b.isNest) continue;
      if ((a.floor || 1) !== (b.floor || 1)) continue;
      const d = distMeters(a.lat, a.lng, b.lat, b.lng);
      if (d > 0.01 && d < 1.35) {
        const pushBear = bearingDeg(a.lat, a.lng, b.lat, b.lng);
        const pushDist = (1.35 - d) * 0.45;
        const nextB = offsetLatLng(b.lat, b.lng, pushDist, pushBear);
        const nextA = offsetLatLng(a.lat, a.lng, pushDist, normDeg(pushBear + 180));
        b.lat = nextB.lat; b.lng = nextB.lng; b.dispLat = nextB.lat; b.dispLng = nextB.lng;
        a.lat = nextA.lat; a.lng = nextA.lng; a.dispLat = nextA.lat; a.dispLng = nextA.lng;
      }
    }
  }
}

function isEventScheduleActive(evt, now = ctx.now()) {
  if (!evt) return false;
  const d = new Date(now + TZ_OFFSET_MS);
  const dow = d.getUTCDay();
  const hr = d.getUTCHours();
  if (Array.isArray(evt.daysOfWeek) && evt.daysOfWeek.length > 0 && !evt.daysOfWeek.includes(dow)) return false;
  if (Array.isArray(evt.hours) && evt.hours.length === 2) {
    const [startH, endH] = evt.hours;
    if (startH <= endH) {
      if (hr < startH || hr >= endH) return false;
    } else if (hr < startH && hr >= endH) {
      return false;
    }
  }
  return true;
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
  const maxStack = item.kind === "junk"
    ? 10
    : ((typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("loot", item.id || item.tier)) || 3);
  const existing = st.lootBag.find((x) => x && x.id === item.id && x.kind !== "raidWeapon" && x.kind !== "raidMod" && (x.count || 1) < maxStack);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    return true;
  }
  st.lootBag.push({ ...item, count: 1 });
  return true;
}

function rollJunkLootItem() {
  const pick = JUNK_DROP_TABLE[Math.floor(Math.random() * JUNK_DROP_TABLE.length)] || JUNK_DROP_TABLE[0];
  return { ...pick, count: 1 };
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

  if (v9Scene.zombieHorde) {
    const zh = v9Scene.zombieHorde;
    const maxR = zh.maxRounds || ZOMBIE_MAX_ROUNDS;
    let nearestZ = null, nearestD = Infinity, aliveCnt = 0;
    for (const m of (playerState.dungeonEnemies || [])) {
      if (!m || !m.isZombieHordeMob || m.hp <= 0) continue;
      aliveCnt += 1;
      const d = distMeters(playerState.lat, playerState.lng, m.dispLat ?? m.lat, m.dispLng ?? m.lng);
      if (d < nearestD) { nearestD = d; nearestZ = m; }
    }
    const bear = nearestZ
      ? bearingDeg(playerState.lat, playerState.lng, nearestZ.dispLat ?? nearestZ.lat, nearestZ.dispLng ?? nearestZ.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);

    return {
      kind: "skirmish",
      badge: `🧟 喪屍圍城（單人）· 第 ${zh.wave}/${maxR} 輪`,
      title: `剩餘 ${aliveCnt} 隻喪屍 · 累計擊殺 ${zh.totalKills}`,
      stepHint: nearestZ
        ? `最近目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · ${nearestZ.name}`
        : (zh.wave >= maxR ? "正在結算清剿獎勵…" : `準備迎接第 ${zh.wave + 1}/${maxR} 輪屍潮…`),
      rewardText: `每輪過關：+${45 + zh.wave * 15}幣 / 零件 / 榮譽分（固定 ${maxR} 輪）`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs: 0,
      progressPct: clamp(Math.round(((zh.waveTotal - aliveCnt) / Math.max(1, zh.waveTotal)) * 100), 0, 100),
    };
  }

  if (v9Scene.skirmish) {
    const sk = v9Scene.skirmish;
    const maxR = sk.maxRounds || SKIRMISH_MAX_ROUNDS;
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
      badge: `⚡ 遭遇戰 · 第 ${sk.round}/${maxR} 輪 · 剩 ${ctx.fmtMMSS(remainMs)}`,
      title: `本輪清剿 (${sk.done}/${sk.goal}) · 累計 ${sk.totalKills || 0} 殺`,
      stepHint: nearestMob
        ? `目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · [T${nearestMob.tier || 1}] ${nearestMob.name}`
        : "正在確認剩餘目標…",
      rewardText: `通關 ${maxR} 輪：+${sk.rewardCoins}幣 / 補給x1 / 材料x2（每輪 60s）`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs,
      progressPct: clamp(Math.round((sk.done / Math.max(1, sk.goal)) * 100), 0, 100),
    };
  }

  if (v9Scene.roadMission) {
    const rm = v9Scene.roadMission;
    const target = rm.taskType === "collect"
      ? (v9Scene.crates || []).find((c) => c && !c.opened && c.isRoadQuestItem) || null
      : (playerState.dungeonEnemies || []).find((m) => m && m.isRoadQuestMob && m.hp > 0) || null;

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
      title: isCollect ? `回收任務物資箱 (${rm.done}/${rm.goal})` : `清剿道路游擊兵 (${rm.done}/${rm.goal})`,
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
  if (v9Scene.zombieHorde) {
    const zh = v9Scene.zombieHorde;
    const note = zh.countDeducted
      ? "🚪 已撤離喪屍圍城（已保留已完成輪數獎勵，附 5 秒保護）"
      : "🚪 已撤離喪屍圍城（未扣今日次數，附 5 秒保護）";
    endZombieHordeRun(playerState, note);
    return true;
  }
  if (v9Scene.skirmish) {
    endSkirmishRun(playerState, false, "✖ 已撤出遭遇戰（未扣除今日次數，附 5 秒保護）");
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
    return {
      id: `rmod_${wPick.id}_${aPick.id}_${Date.now().toString(36)}`,
      kind: "raidMod", tier: Number(aPick.tier || 1), icon: "🔧",
      weaponId: String(wPick.id), weaponName: wName.split(" ")[0], weaponCatLabel: wCatLabel,
      modId: String(aPick.id), modName: mName, name: `${wName.split(" ")[0]}/${mName}`,
      weight: Number(aPick.weight || 0.28), sellCoins: Math.max(45, Math.round(Number(aPick.tier || 1) * 55)), count: 1,
    };
  }

  return {
    id: `rwp_${wPick.id}_${Date.now().toString(36)}`,
    kind: "raidWeapon", tier: Number(wPick.tier || 1), icon: "🔫",
    weaponId: String(wPick.id), weaponName: wName.split(" ")[0], weaponCatLabel: wCatLabel,
    name: wName.split(" ")[0], weight: Number(wPick.weight || 2.8),
    sellCoins: Math.max(120, Math.round(Number(wPick.tier || 1) * 140)), count: 1,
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
  ctx.captureAcLedger?.();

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
  if (Math.random() < 0.42) {
    const junk = rollJunkLootItem();
    addLootBagItem(st, junk);
    tags.push(`${junk.icon}${junk.name}`);
  }
  ctx.showToast?.(`💀 擊倒 [T${tier}]${mob.name}：${tags.join(" · ")}`, 2200);
}

function isInTestDungeon(st) { return Boolean(st?.inDungeon && st?.dungeon?.site?.isTest); }

export function initDungeon(options) {
  ctx = { ...ctx, ...options };
  loadOsmCache();
  applyFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES);
  document.getElementById("btn-context-action")?.addEventListener("click", triggerContextAction);
  document.getElementById("btn-npc-close")?.addEventListener("click", closeNPCDialog);
}

export async function refreshNearbyParkSites(lat, lng, force = false) {
  const res = await refreshOsmSitesRaw(lat, lng, force, () => ctx.onSitesUpdated?.());
  refreshFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES, lat, lng, () => ctx.onSitesUpdated?.()).catch(() => {});
  return res;
}

export async function refreshViewportPolygons(centerLat, centerLng) {
  return refreshPolygonsForViewport(centerLat, centerLng, OPEN_ZOMBIE_CLEAR_SITES, () => ctx.onSitesUpdated?.());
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
  const st = ctx.getState?.();
  if (inDungeon || st?.customRoomId || activeAirdrop) return;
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

  applyFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES);
  const list = [...largeOnes, ...activeSmalls, ...OPEN_ZOMBIE_CLEAR_SITES];
  const st = ctx.getState?.();
  const rz = getCurrentRandomZombieZone(st, now);
  if (rz) list.push(rz);
  if (activeAirdrop) list.push(activeAirdrop);
  if (testSite) list.push(testSite);
  return list;
}

export function getSiteById(id) { return getAllDungeonSites().find((s) => s.id === id) || null; }
export function getNextRotationMs(now = ctx.now()) { return getDailyRotationInfo(now).remainMs; }

export function getSiteVariant(site, now = ctx.now()) {
  if (site?.isRandomZombieZone) {
    return DUNGEON_VARIANTS.find((v) => v.id === "random_zombie_coop") || DUNGEON_VARIANTS[DUNGEON_VARIANTS.length - 1];
  }
  if (site?.isZombieClearSite) {
    return DUNGEON_VARIANTS.find((v) => v.id === "zombie_horde") || DUNGEON_VARIANTS[DUNGEON_VARIANTS.length - 2];
  }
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

export function getRequiredKeyMeta(difficulty, modeId = "") {
  const isHigh = difficulty === "hell" || modeId === "extraction" || modeId === "zombie";
  if (isHigh) {
    return { keyId: "hellKey", name: "高階鑰匙", icon: "🗝️", price: 400, cdHours: 4, failMin: 30 };
  }
  return { keyId: "dungeonKey", name: "初階鑰匙", icon: "🔑", price: 150, cdHours: 4, failMin: 30 };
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

  try {
    zombieZoneUnsub = fb.onSnapshot(fb.collection(db, "zombie_zones"), (snap) => {
      snap.docChanges().forEach((chg) => {
        const docId = chg.doc.id;
        if (chg.type === "removed") { zombieZoneDocsMap.delete(docId); ctx.onSitesUpdated?.(); return; }
        const data = chg.doc.data() || {};
        const zId = data.zoneId || docId;
        zombieZoneDocsMap.set(zId, data);

        const st = ctx.getState?.();
        if (st?.inDungeon && st.dungeon?.site?.id === zId) {
          st.dungeon.sharedKills = Math.max(Number(st.dungeon.sharedKills || 0), Number(data.totalKills || 0));
          st.dungeon.sharedScore = Math.max(Number(st.dungeon.sharedScore || 0), Number(data.totalScore || 0));
          if (st.dungeon.modeId === "zombie" && typeof data.nestHp === "number") {
            const nest = (st.dungeonEnemies || []).find((m) => m && m.isNest);
            if (nest && data.nestHp < nest.hp) nest.hp = Math.max(0, Math.round(data.nestHp));
          }
        }
        ctx.onSitesUpdated?.();
      });
    }, () => {});
  } catch (_) {}
}

export function detachDungeonSlotListener() {
  if (slotUnsub) { try { slotUnsub(); } catch (_) {} slotUnsub = null; }
  if (zombieZoneUnsub) { try { zombieZoneUnsub(); } catch (_) {} zombieZoneUnsub = null; }
  if (slotSyncTimer) { clearTimeout(slotSyncTimer); slotSyncTimer = null; }
  slotDocsMap.clear();
  zombieZoneDocsMap.clear();
}

function getRawSlot(site, now = ctx.now()) {
  if (!site || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return null;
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
  if (site?.isRandomZombieZone) {
    const cloud = getZombieZoneDoc(site.id);
    const cleared = Boolean(cloud?.status === "cleared" || (cloud?.totalKills || 0) >= (site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL));
    const pLeft = getPersonalDungeonCooldownLeft(playerState, "random_zombie", now);
    if (cleared) {
      return { status: "cleared", isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: 0, slot: cloud };
    }
    if (pLeft > 0) {
      return { status: "cooldown", isPersonalCd: true, isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: pLeft, slot: cloud };
    }
    return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: 0, slot: cloud };
  }
  if (site?.isLargePark || site?.isZombieClearSite) {
    const cdKey = site.isLargePark ? "extraction" : "zombie";
    const pLeft = getPersonalDungeonCooldownLeft(playerState, cdKey, now);
    if (pLeft > 0) {
      return { status: "cooldown", isPersonalCd: true, isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: pLeft, slot: null };
    }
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
  if (!site || site.isTest || site.isAirdrop || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return { ok: false, hasTeamSlot: false };
  const slot = getRawSlot(site, now);
  if (!slot || slot.status !== "active" || !slot.ownerUid || slot.ownerUid === playerState?.uid) return { ok: false, hasTeamSlot: false };
  if (!playerState?.partyKey || !slot.partyKey || slot.partyKey !== playerState.partyKey) return { ok: false, hasTeamSlot: false };
  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  const maxJoinD = Math.max(SITE_TRIGGER_M, site.radiusM || SITE_TRIGGER_M);
  if (dist > maxJoinD) return { ok: true, hasTeamSlot: true, slot, error: `需走近至 ${maxJoinD}m 內才可加入共鬥（目前 ${Math.round(dist)}m）` };
  return { ok: true, hasTeamSlot: true, slot };
}
// ==========================================================
// GLOBAL AR HUNT V11 - 副本輪替、全台 26 處校正喪屍據點（外層公園對齊）、道路／門口±1樓出怪與個人冷卻 (dungeon.js) [Part 2/2]
// 1. 固定喪屍與 12H 隨機喪屍後續補波皆套用 buildZombieSpawnOptions（室外鎖道路／掃到門口通道啟用 ±1 樓出怪）
// 2. 巡邏載具攻擊補上室內嚴格同樓層檢核，杜絕跨樓層砲擊傷害
// 3. 完整保留雲端進度同步、個人 30 分鐘冷卻、初高階鑰匙組隊檢核、快速戰鬥 3 輪與 NPC 委託
// ==========================================================

// ── 喪屍據點（固定母巢 PvPvE / 12H 1.5km 隨機合作 PvE）雲端進度同步與結算 ──
export async function syncZombieZoneProgress(db, fb, site, playerState, patch = {}) {
  if (!db || !fb?.doc || !fb?.setDoc || !site?.id) return;
  const now = ctx.now();
  const isRandom = Boolean(site.isRandomZombieZone);
  const zoneType = isRandom ? "random_zombie" : "fixed_zombie";
  const docId = makeSafeDocId(site.id);
  const prev = getZombieZoneDoc(site.id) || {};

  const totalKills = Math.max(0, Math.round(Number(patch.totalKills ?? prev.totalKills ?? 0)));
  const totalScore = Math.max(0, Math.round(Number(patch.totalScore ?? prev.totalScore ?? 0)));
  const nestHp = Math.max(0, Math.round(Number(patch.nestHp ?? prev.nestHp ?? (isRandom ? 0 : 2200))));
  const status = patch.status || prev.status || "active";
  const nestPhase = patch.nestPhase || prev.nestPhase || "dormant";

  const contributors = { ...(prev.contributors || {}) };
  if (playerState?.uid && patch.myScore != null) {
    contributors[playerState.uid] = Math.max(
      Number(contributors[playerState.uid] || 0),
      Math.round(Number(patch.myScore || 0))
    );
  }

  const payload = {
    zoneId: site.id,
    zoneType,
    status,
    totalKills,
    totalScore,
    nestHp,
    nestPhase,
    contributors,
    windowKey: site.windowKey || "",
    expiresAt: Number(site.expiresAt || 0),
    updatedAt: now,
  };
  zombieZoneDocsMap.set(site.id, payload);
  try {
    await fb.setDoc(fb.doc(db, "zombie_zones", docId), payload, { merge: true });
  } catch (_) {}
}

export function recordZombieZoneKill(db, fb, playerState, mob) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon || !mob) return;
  const dg = st.dungeon;
  if (dg.modeId !== "zombie" && dg.modeId !== "random_zombie") return;

  const site = dg.site;
  const addScore = calcZombieContributionScore(mob);
  dg.myContribScore = Number(dg.myContribScore || 0) + addScore;
  dg.sharedKills = Number(dg.sharedKills || 0) + 1;
  dg.sharedScore = Number(dg.sharedScore || 0) + addScore;

  const isRandom = dg.modeId === "random_zombie";
  const clearGoal = Number(site?.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const reachedGoal = isRandom && dg.sharedKills >= clearGoal;
  const nest = !isRandom ? (st.dungeonEnemies || []).find((m) => m && m.isNest) : null;
  const nestPhase = nest ? resolveNestPhase(nest, dg.sharedKills, nest.unlockKills).id : (dg.nestPhase || "dormant");

  syncZombieZoneProgress(db, fb, site, st, {
    totalKills: dg.sharedKills,
    totalScore: dg.sharedScore,
    nestHp: nest ? Math.max(0, Math.round(nest.hp)) : 0,
    nestPhase,
    status: reachedGoal ? "cleared" : "active",
    myScore: dg.myContribScore,
  });

  if (reachedGoal && !dg.coopSettled) {
    settleRandomZombieZoneClear(st, dg);
  }
}

export function recordFixedNestHit(db, fb, playerState, nestMob, dmgDealt) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon || !nestMob || !nestMob.isNest) return;
  const dg = st.dungeon;
  if (dg.modeId !== "zombie") return;

  const dmg = Math.max(0, Math.round(Number(dmgDealt || 0)));
  if (dmg <= 0) return;
  dg.myNestDmg = Number(dg.myNestDmg || 0) + dmg;
  dg.myContribScore = Number(dg.myContribScore || 0) + Math.max(1, Math.round(dmg * 0.2));
  dg.sharedScore = Number(dg.sharedScore || 0) + Math.max(1, Math.round(dmg * 0.2));

  const ph = resolveNestPhase(nestMob, dg.sharedKills || 0, nestMob.unlockKills || FIXED_NEST_UNLOCK_KILLS);
  const dead = nestMob.hp <= 0;

  syncZombieZoneProgress(db, fb, dg.site, st, {
    totalKills: dg.sharedKills || 0,
    totalScore: dg.sharedScore || 0,
    nestHp: Math.max(0, Math.round(nestMob.hp)),
    nestPhase: ph.id,
    status: dead ? "cleared" : "active",
    myScore: dg.myContribScore,
  });

  if (dead && !dg.nestSettled) {
    settleFixedZombieNestClear(st, dg, nestMob);
  }
}

function settleFixedZombieNestClear(st, dg, nestMob) {
  if (!st || !dg || dg.nestSettled) return;
  dg.nestSettled = true;

  const myDmg = Number(dg.myNestDmg || 0);
  const myScore = Number(dg.myContribScore || 0);
  const totalScore = Math.max(myScore, Number(dg.sharedScore || 0));
  const medalNestBonus = 1 + Math.max(0, Number(st.medalPerks?.nestBonus || 0));

  if (!dg.site?.isTest && !st.devTestMode && (myDmg > 0 || myScore > 0) && st.hp > 0) {
    const rw = calcCoopClearReward(myScore || myDmg, totalScore || Math.max(1, nestMob?.maxHp || 2200), { coins: 320, pts: 45 });
    const finalCoins = Math.round(rw.coins * medalNestBonus);
    const finalPts = Math.round(rw.pts * medalNestBonus);
    ensureCraftBags(st);
    st.coins = (st.coins || 0) + finalCoins;
    st.points = (st.points || 0) + finalPts;
    const parts = grantRandomCraftParts(st, rw.partsCount, 5, 2);
    ctx.captureAcLedger?.();
    ctx.playTone?.("loot");
    ctx.showToast?.(
      `🧬 喪屍母巢已擊破！傷害貢獻 ${Math.round(rw.ratio * 100)}% 保底：+${finalCoins}幣 / +${finalPts}分 / ${parts.slice(0, 2).join(" ")}`,
      3800
    );
  } else {
    ctx.playTone?.("explosion");
    ctx.showToast?.("🧬 喪屍母巢已擊破！現場掉落高階實體戰利品箱（可 PvP 爭奪）！", 3200);
  }

  const dropLat = nestMob?.lat ?? dg.site?.lat ?? st.lat;
  const dropLng = nestMob?.lng ?? dg.site?.lng ?? st.lng;
  spawnLootCrate(dropLat, dropLng, 5, "母巢高階戰利品箱（PvP 爭奪）", { isNestLoot: true });

  dg.nextNestRespawnAt = ctx.now() + 12000;
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function settleRandomZombieZoneClear(st, dg) {
  if (!st || !dg || dg.coopSettled) return;
  dg.coopSettled = true;

  const myScore = Number(dg.myContribScore || 0);
  const totalScore = Math.max(myScore, Number(dg.sharedScore || 0));
  const medalRzBonus = 1 + Math.max(0, Number(st.medalPerks?.randomZombieBonus || 0));

  if (!st.devTestMode && myScore > 0) {
    const rw = calcCoopClearReward(myScore, totalScore, { coins: 420, pts: 60 });
    const finalCoins = Math.round(rw.coins * medalRzBonus);
    const finalPts = Math.round(rw.pts * medalRzBonus);
    ensureCraftBags(st);
    st.coins = (st.coins || 0) + finalCoins;
    st.points = (st.points || 0) + finalPts;
    const parts = grantRandomCraftParts(st, rw.partsCount, 5, 2);
    const tb = st.tierBlueprints || (st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 });
    if (rw.ratio >= 0.25) tb.t3 = Number(tb.t3 || 0) + 1;
    else tb.t2 = Number(tb.t2 || 0) + 1;
    ctx.captureAcLedger?.();
    ctx.onMissionProgress?.("random_zombie_clear", 1);
    ctx.playTone?.("loot");
    ctx.showToast?.(
      `🎉 12H 區域喪屍據點清剿完畢！貢獻度 ${Math.round(rw.ratio * 100)}%：+${finalCoins}幣 / +${finalPts}分 / ${parts.slice(0, 2).join(" ")}`,
      4200
    );
  } else {
    ctx.showToast?.("🎉 12H 區域喪屍據點已清剿完畢！", 3000);
  }

  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  ctx.onRandomZombieAutoExit?.(true, "");
}

function stepFixedZombieNestMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "zombie") return;
  const dg = state.dungeon;
  const site = dg.site;
  if (!site) return;

  const nest = (state.dungeonEnemies || []).find((m) => m && m.isNest);
  if (nest && nest.hp <= 0 && !dg.nestSettled) {
    settleFixedZombieNestClear(state, dg, nest);
  }

  if (dg.nestSettled && dg.nextNestRespawnAt && now >= dg.nextNestRespawnAt) {
    dg.nestSettled = false;
    dg.nextNestRespawnAt = 0;
    dg.sharedKills = 0;
    dg.myNestDmg = 0;
    dg.wave = (dg.wave || 1) + 1;
    const activeFloor = state.aiMode === "indoor"
      ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
      : 1;
    const freshNest = createZombieNestMob(site.lat, site.lng, dg.teamCount || 1, activeFloor, now, site.unlockKills || FIXED_NEST_UNLOCK_KILLS);
    const spawnOpts = buildZombieSpawnOptions(state, state.lat, state.lng, false);
    const waveMobs = buildZombieWaveMobs(dg.wave, state.lat, state.lng, activeFloor, now, spawnOpts);
    waveMobs.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
    state.dungeonEnemies = assignIndoorMobFloors([freshNest, ...waveMobs], state, { preserveAssignedFloors: true });
    ctx.showToast?.(`🥚 新一輪喪屍母巢於「${site.name}」孵化中！累積擊殺解鎖護膜`, 2800);
    return;
  }

  const aliveNormal = (state.dungeonEnemies || []).filter((m) => m && m.hp > 0 && !m.isNest).length;
  if (!dg.nestSettled && aliveNormal === 0) {
    dg.wave = (dg.wave || 1) + 1;
    const activeFloor = state.aiMode === "indoor"
      ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
      : 1;
    const spawnOpts = buildZombieSpawnOptions(state, state.lat, state.lng, false);
    const nextWave = buildZombieWaveMobs(dg.wave, state.lat, state.lng, activeFloor, now, spawnOpts);
    nextWave.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
    assignIndoorMobFloors(nextWave, state, { preserveAssignedFloors: true });
    state.dungeonEnemies.push(...nextWave);
    ctx.showToast?.(`🧟 固定據點第 ${dg.wave} 波護衛屍潮來襲！`, 2000);
  }
}

function stepRandomZombieCoopMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "random_zombie") return;
  const dg = state.dungeon;
  const site = dg.site;
  if (!site) return;

  if (site.expiresAt && now >= site.expiresAt) {
    if (!dg.coopSettled) {
      dg.coopSettled = true;
      ctx.onRandomZombieAutoExit?.(false, "⏳ 本時段 12H 區域喪屍據點已逾時結束（未清剿完畢，無額外獎勵）");
    }
    return;
  }

  const cloud = getZombieZoneDoc(site.id);
  const clearGoal = Number(site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const totalKills = Math.max(Number(dg.sharedKills || 0), Number(cloud?.totalKills || 0));
  dg.sharedKills = totalKills;
  if ((cloud?.status === "cleared" || totalKills >= clearGoal) && !dg.coopSettled) {
    settleRandomZombieZoneClear(state, dg);
    return;
  }

  const distM = distMeters(state.lat, state.lng, site.lat, site.lng);
  if (distM > (site.radiusM || RANDOM_ZOMBIE_RADIUS_M) + 80) {
    ctx.onRandomZombieAutoExit?.(false, "🚪 你已離開 1.5km 感染區範圍，已退出合作清剿位面");
    return;
  }

  const aliveCnt = (state.dungeonEnemies || []).filter((m) => m && m.hp > 0).length;
  if (aliveCnt === 0) {
    if (!v9Scene.randomZombieNextWaveAt) {
      v9Scene.randomZombieNextWaveAt = now + 3000;
    } else if (now >= v9Scene.randomZombieNextWaveAt) {
      v9Scene.randomZombieNextWaveAt = 0;
      dg.wave = (dg.wave || 1) + 1;
      const activeFloor = state.aiMode === "indoor"
        ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
        : 1;
      const spawnOpts = buildZombieSpawnOptions(state, state.lat, state.lng, true);
      const nextWave = buildZombieWaveMobs(dg.wave, state.lat, state.lng, activeFloor, now, spawnOpts);
      nextWave.forEach((m) => { m.isZombieHordeMob = false; m.isRandomZombieMob = true; });
      assignIndoorMobFloors(nextWave, state, { preserveAssignedFloors: true });
      state.dungeonEnemies.push(...nextWave);
      ctx.showToast?.(`☣️ 區域清剿第 ${dg.wave} 波來襲（合作進度 ${dg.sharedKills}/${clearGoal}）`, 2000);
    }
  }
}

export async function tryClaimSiteSlot(db, fb, site, modeId, difficulty, useKey, playerState) {
  const now = ctx.now();
  if (!site) return { ok: false, error: "找不到指定據點" };
  if (playerState?.customRoomId) return { ok: false, error: "⚔️ 自訂對戰房進行中，請先離開房間再參與副本" };

  if (modeId === "road_npc") {
    spawnRoadNpcEvent(playerState.lat, playerState.lng, playerState.heading || 0, true);
    return { ok: false, error: "已於前方生成「測試道路 NPC 事件」（無獎勵・結束後自動消失並還原狀態）！" };
  }

  if (site.isTest) {
    return { ok: true, runId: `test_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };
  }

  if (site.isRandomZombieZone) {
    const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
    const maxR = site.radiusM || RANDOM_ZOMBIE_RADIUS_M;
    if (dist > maxR) {
      return { ok: false, error: `需位於 1.5km 感染區內才可投入區域喪屍清剿（目前距中心 ${Math.round(dist)}m）` };
    }
    const cloud = getZombieZoneDoc(site.id);
    if (cloud?.status === "cleared" || (cloud?.totalKills || 0) >= (site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL)) {
      return { ok: false, error: "本時段 12H 區域喪屍據點已清剿完畢，請等待下個時段輪替" };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "random_zombie", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `rz_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  if (site.isZombieClearSite) {
    const hasPoly = Array.isArray(site.polygon) && site.polygon.length >= 3;
    const dist = hasPoly
      ? getDistanceToLargeParkBoundary(playerState.lat, playerState.lng, site)
      : distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
    const maxR = hasPoly ? 5 : (site.radiusM || 120);
    if (dist > maxR) {
      return {
        ok: false,
        error: hasPoly
          ? `需進入「${site.name}」場地邊界 5m 內才可開啟喪屍清剿（目前距邊界 ${dist.toFixed(1)}m）`
          : `需進入「${site.name}」場域範圍 ${maxR}m 內才可開啟喪屍清剿（目前 ${Math.round(dist)}m）`,
      };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "zombie", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `zclear_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  if (site.isLargePark || modeId === "extraction") {
    const dist = getDistanceToLargeParkBoundary(playerState.lat, playerState.lng, site);
    if (dist > EXTRACTION_ENTRANCE_OPEN_M) {
      return { ok: false, error: `需走近公園任一邊界 ${EXTRACTION_ENTRANCE_OPEN_M}m 內才可開啟突圍（目前距邊界 ${dist.toFixed(1)}m）` };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "extraction", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `ext_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_OPEN_M) return { ok: false, error: `需走近至 ${SITE_OPEN_M}m 內才可開啟副本（目前 ${dist.toFixed(1)}m）` };
  if (site.isAirdrop) return { ok: true, runId: `air_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };

  const slot = getRawSlot(site, now);
  if (slot && slot.status === "active" && slot.ownerUid !== playerState.uid) {
    return { ok: false, error: `場地正由 ${slot.ownerName || "其他隊伍"} 挑戰中` };
  }

  let consumedKey = false, consumedKeyId = null, prevCooldownUntil = 0;
  if (slot && slot.status === "cooldown" && slot.cooldownUntil > now) {
    prevCooldownUntil = slot.cooldownUntil;
    if (!useKey) return { ok: false, error: `場地已鎖定 4 小時（剩 ${ctx.fmtMMSS(slot.cooldownUntil - now)}）` };
    const keyMeta = getRequiredKeyMeta(difficulty, modeId);
    if (!playerState.devTestMode && Number(playerState.inv?.[keyMeta.keyId] || 0) <= 0) {
      return { ok: false, error: `${keyMeta.name}不足` };
    }
    const mates = getOnlinePartyMates(playerState, now);
    const missingMates = mates.filter((m) => Number(m?.inv?.[keyMeta.keyId] ?? m?.keyCounts?.[keyMeta.keyId] ?? 0) <= 0);
    if (missingMates.length > 0) {
      return {
        ok: false,
        error: `🔑 組隊免等冷卻須每人持有${keyMeta.name}，以下隊員不足：${missingMates.map((m) => m.codename || "隊友").join("、")}`,
      };
    }
    consumedKey = !playerState.devTestMode;
    consumedKeyId = keyMeta.keyId;
  }

  const runId = `run_${now}_${Math.random().toString(36).slice(2, 7)}`;
  if (db && fb?.doc && fb?.setDoc) {
    try {
      await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), {
        siteId: site.id, siteName: site.name, status: "active", runId, mode: modeId, difficulty,
        lat: site.lat, lng: site.lng, countryCode: playerState.countryCode || "",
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
  if (!db || !fb?.doc || !fb?.setDoc || !site || site.isTest || site.isAirdrop || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return;
  try {
    await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), {
      siteId: site.id, status: "active", ...payload, updatedAt: ctx.now(),
    }, { merge: true });
  } catch (_) {}
}

export async function releaseSiteSlot(db, fb, site, playerState, cleared, prevCooldownUntil, difficulty, opts = {}) {
  const now = ctx.now();
  if (!site) return;

  const modeId = playerState?.dungeon?.modeId || (site.isLargePark ? "extraction" : (site.isZombieClearSite ? "zombie" : (site.isRandomZombieZone ? "random_zombie" : "")));
  const isExtraction = Boolean(site.isLargePark || modeId === "extraction");

  if (!site.isTest && (isExtraction || site.isZombieClearSite || site.isRandomZombieZone)) {
    setPersonalDungeonCooldown(playerState, modeId, site, now);
  }

  if (isExtraction) {
    v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isExtractionPatrol);
    v9Scene.extractions = [];
    v9Scene.extractionRunId = "";
    v9Scene.extractionLastDiff = "";
    v9Scene.extractionLastWarnMin = -1;
    return;
  }
  if (site.isRandomZombieZone) {
    v9Scene.randomZombieNextWaveAt = 0;
    return;
  }
  if (site.isTest) { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isTestEntity); writeTestCooldown(0); return; }
  if (site.isAirdrop || site.isZombieClearSite) return;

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
    const zCloud = (site.isZombieClearSite || site.isRandomZombieZone) ? getZombieZoneDoc(site.id) : null;
    const nestPhase = site.isZombieClearSite ? (zCloud?.nestPhase || "dormant") : "";
    const nestPhaseMeta = nestPhase ? (NEST_PHASE_META[nestPhase] || NEST_PHASE_META.dormant) : null;

    return {
      id: site.id, name: site.name, lat: site.lat, lng: site.lng,
      centerLat: site.centerLat ?? site.lat, centerLng: site.centerLng ?? site.lng,
      polygon: site.polygon || null, areaHa: site.areaHa || 0, radiusM: site.radiusM || SITE_TRIGGER_M,
      icon: site.isAirdrop ? (variant.difficulty === "hard" ? "🟥" : "📦") : variant.icon,
      label: `${site.name} [${variant.shortTag}]`, variantId: variant.id,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status, difficulty: variant.difficulty,
      isAirdrop: Boolean(site.isAirdrop), isTest: Boolean(site.isTest),
      isSmall: Boolean(site.isSmall), isLargePark: Boolean(site.isLargePark),
      isZombieClearSite: Boolean(site.isZombieClearSite),
      isRandomZombieZone: Boolean(site.isRandomZombieZone),
      nestPhase,
      nestPhaseLabel: nestPhaseMeta ? `${nestPhaseMeta.icon} ${nestPhaseMeta.label}` : "",
      progressText: site.isRandomZombieZone ? (site.progressText || "") : "",
      expiresAt: site.expiresAt || 0, site, onClick: () => onSelectSite?.(site),
    };
  });
}

export function getModeReward(modeId, difficulty, isLeader = true, isTest = false) {
  if (isTest) return { coins: 0, pts: 0, dropMin: 0, dropMax: 0 };
  const mode = DUNGEON_MODES[modeId] || DUNGEON_MODES.tower;
  const r = mode.rewards?.[difficulty] || mode.rewards?.normal || { coins: 40, pts: 10, dropMin: 0, dropMax: 0 };
  return { coins: r.coins || 0, pts: isLeader ? (r.pts || 0) : (r.memberPts != null ? r.memberPts : (r.pts || 0)), dropMin: r.dropMin || 0, dropMax: r.dropMax || 0 };
}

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

// ── V11 喪屍圍城（快速戰鬥：強制單人進場、每日上限 3 次、單場固定 3 輪、死亡即結束） ──
export function startZombieHordeRun(playerState) {
  const st = playerState || ctx.getState?.();
  const now = ctx.now();
  if (!st) return { ok: false, error: "玩家狀態尚未就緒" };
  if (st.inDungeon || st.customRoomId) return { ok: false, error: "副本／突圍／對戰房進行中無法開啟喪屍圍城" };
  if (v9Scene.zombieHorde) return { ok: false, error: "目前已在喪屍圍城中！" };
  if (v9Scene.skirmish) return { ok: false, error: "請先完成或撤出目前的遭遇戰" };
  if (v9Scene.roadMission) return { ok: false, error: "請先完成或放棄目前的道路委託" };
  if (st.manualRevivePending || now < (st.deadUntil || 0)) return { ok: false, error: "重生倒數中無法開啟喪屍圍城" };
  if (now < (st.shieldLockUntil || 0)) return { ok: false, error: `戰鬥冷卻中，請於 ${ctx.fmtMMSS(st.shieldLockUntil - now)} 後再試` };

  const used = Number(st.daily?.zombieCount || 0);
  if (!st.devTestMode && used >= ZOMBIE_DAILY_MAX) {
    return { ok: false, error: `今日喪屍圍城已達上限 (${ZOMBIE_DAILY_MAX}/${ZOMBIE_DAILY_MAX})，明日 00:00 重置` };
  }

  if (!Array.isArray(st.dungeonEnemies)) st.dungeonEnemies = [];
  st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isZombieHordeMob);

  const floor = st.aiMode === "indoor"
    ? clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const mobs = assignIndoorMobFloors(buildZombieWaveMobs(1, st.lat, st.lng, floor, now), st);
  st.dungeonEnemies.push(...mobs);

  v9Scene.zombieHorde = {
    id: nextV9Id("zombie"),
    startedAt: now,
    wave: 1,
    maxRounds: ZOMBIE_MAX_ROUNDS,
    waveTotal: mobs.length,
    totalKills: 0,
    nextWaveAt: 0,
    countDeducted: false,
    forceSolo: true,
  };
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`🧟 喪屍圍城（單人 · 固定 ${ZOMBIE_MAX_ROUNDS} 輪）開始！第 1/${ZOMBIE_MAX_ROUNDS} 輪 ${mobs.length} 隻喪屍來襲`, 2800);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  return { ok: true };
}

export function endZombieHordeRun(playerState, customMsg = "") {
  const st = playerState || ctx.getState?.();
  const zh = v9Scene.zombieHorde;
  if (!zh) return;

  v9Scene.zombieHorde = null;
  if (st && Array.isArray(st.dungeonEnemies)) {
    st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isZombieHordeMob);
  }
  if (!st) return;

  if (st.hp > 0 && !st.manualRevivePending) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
  }
  ctx.showToast?.(customMsg || `🧟 喪屍圍城結束！完成 ${Math.min(zh.wave, zh.maxRounds || ZOMBIE_MAX_ROUNDS)}/${zh.maxRounds || ZOMBIE_MAX_ROUNDS} 輪、擊殺 ${zh.totalKills} 隻喪屍`, 3200);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function stepZombieHordeMode(state, now) {
  const zh = v9Scene.zombieHorde;
  if (!zh || !state) return;
  const maxR = zh.maxRounds || ZOMBIE_MAX_ROUNDS;

  if (state.hp <= 0 || state.manualRevivePending || now < (state.deadUntil || 0)) {
    endZombieHordeRun(state, "💀 喪屍圍城挑戰失敗！");
    return;
  }

  let aliveCnt = 0;
  let killedNow = 0;
  if (Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies = state.dungeonEnemies.filter((m) => {
      if (m && m.isZombieHordeMob) {
        if (m.hp <= 0) {
          zh.totalKills += 1;
          killedNow += 1;
          if (!state.devTestMode) state.kills += 1;
          return false;
        }
        aliveCnt += 1;
      }
      return true;
    });
  }
  if (killedNow > 0) ctx.onMissionProgress?.("kill_zombie", killedNow);

  if (aliveCnt === 0) {
    if (!zh.nextWaveAt) {
      if (!zh.countDeducted) {
        zh.countDeducted = true;
        if (!state.devTestMode) {
          if (!state.daily || typeof state.daily !== "object") state.daily = {};
          state.daily.zombieCount = Number(state.daily.zombieCount || 0) + 1;
        }
      }
      const waveCoins = 45 + zh.wave * 15;
      const wavePts = 6 + zh.wave * 3;
      if (!state.devTestMode) {
        state.coins = (state.coins || 0) + waveCoins;
        state.points = (state.points || 0) + wavePts;
      }
      const sup = grantSkirmishSimpleSupply(state);
      const parts = grantRandomCraftParts(state, zh.wave >= maxR ? 2 : 1, clamp(Math.ceil(zh.wave / 2) + 1, 1, 5), 1);
      ctx.captureAcLedger?.();
      const tags = [`+${waveCoins}幣`, `+${wavePts}分`, sup, ...parts].filter(Boolean);
      ctx.playTone?.("loot");

      if (zh.wave >= maxR) {
        ctx.renderSupplyStrip?.();
        endZombieHordeRun(state, `🎉 喪屍圍城 ${maxR}/${maxR} 輪全數清剿！${tags.join(" · ")}（附 5 秒保護）`);
        return;
      }

      ctx.showToast?.(`🎉 守住第 ${zh.wave}/${maxR} 輪屍潮！${tags.join(" · ")}（3 秒後下一輪）`, 3000);
      zh.nextWaveAt = now + 3000;
      ctx.renderSupplyStrip?.();
      ctx.updateHudDom?.();
      ctx.syncSelf?.(true);
    } else if (now >= zh.nextWaveAt) {
      zh.wave += 1;
      zh.nextWaveAt = 0;
      const floor = state.aiMode === "indoor"
        ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
        : 1;
      const nextMobs = assignIndoorMobFloors(buildZombieWaveMobs(zh.wave, state.lat, state.lng, floor, now), state);
      zh.waveTotal = nextMobs.length;
      state.dungeonEnemies.push(...nextMobs);
      ctx.playTone?.("npc");
      ctx.showToast?.(`🧟 第 ${zh.wave}/${maxR} 輪屍潮來襲！${zh.wave >= maxR ? "⚠️ 最終輪：重裝暴君登場！" : `共 ${nextMobs.length} 隻喪屍`}`, 2600);
      ctx.updateHudDom?.();
    }
  }
}

function spawnSkirmishRoundMobs(st, round, now) {
  const pool = round >= 3
    ? ["grunt", "rusher", "flanker", "drone", "wardog"]
    : (round === 2 ? ["grunt", "rusher", "drone", "wardog", "flanker"] : ["grunt", "rusher", "drone", "wardog"]);
  const tierRange = round >= 3 ? [2, 3] : (round === 2 ? [1, 3] : [1, 2]);
  const goal = round >= 3 ? 5 : 4;
  const baseHeading = Number(st.heading || 0);
  const floor = st.aiMode === "indoor"
    ? clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const spawned = [];

  for (let i = 0; i < goal; i++) {
    const kind = pool[Math.floor(Math.random() * pool.length)];
    const mob = createMobFromArchetype(kind, st.lat, st.lng, tierRange, 0.92 + (round - 1) * 0.08, floor, now, 500 + round * 20 + i);
    const bear = normDeg(baseHeading + (i - (goal - 1) * 0.5) * 40 + (Math.random() * 18 - 9));
    const dist = 14 + Math.random() * 12;
    const pos = offsetLatLng(st.lat, st.lng, dist, bear);
    mob.lat = pos.lat; mob.lng = pos.lng; mob.dispLat = pos.lat; mob.dispLng = pos.lng;
    mob.dmg = clamp(Math.round((mob.dmg || 12) * (0.42 + (round - 1) * 0.06)), 7, 15);
    mob.attackMs = Math.max(1650, Math.round((mob.attackMs || 1500) * 1.15));
    mob.nextAttackAt = now + 1700 + i * 520 + Math.round(Math.random() * 320);
    mob.isSkirmishMob = true;
    spawned.push(mob);
  }
  assignIndoorMobFloors(spawned, st);
  return { spawned, goal };
}

export function startSkirmishRun(playerState) {
  const st = playerState || ctx.getState?.();
  const now = ctx.now();
  if (!st) return { ok: false, error: "玩家狀態尚未就緒" };
  if (st.inDungeon || st.customRoomId) return { ok: false, error: "副本／突圍／對戰房進行中無法開啟遭遇戰" };
  if (v9Scene.skirmish) return { ok: false, error: "目前已在遭遇戰中！" };
  if (v9Scene.zombieHorde) return { ok: false, error: "請先撤離目前的喪屍圍城" };
  if (v9Scene.roadMission) return { ok: false, error: "請先完成或放棄目前的道路委託" };
  if (st.manualRevivePending || now < (st.deadUntil || 0)) return { ok: false, error: "重生倒數中無法開啟遭遇戰" };
  if (now < (st.shieldLockUntil || 0)) return { ok: false, error: `戰鬥冷卻中，請於 ${ctx.fmtMMSS(st.shieldLockUntil - now)} 後再試` };

  const used = Number(st.daily?.skirmishCount || 0);
  if (!st.devTestMode && used >= SKIRMISH_DAILY_MAX) {
    return { ok: false, error: `今日遭遇戰已達上限 (${SKIRMISH_DAILY_MAX}/${SKIRMISH_DAILY_MAX})，明日 00:00 重置` };
  }

  if (!Array.isArray(st.dungeonEnemies)) st.dungeonEnemies = [];
  st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isSkirmishMob);

  const { spawned, goal } = spawnSkirmishRoundMobs(st, 1, now);
  st.dungeonEnemies.push(...spawned);

  v9Scene.skirmish = {
    id: nextV9Id("skirmish"),
    startedAt: now,
    expiresAt: now + SKIRMISH_DURATION_MS,
    round: 1,
    maxRounds: SKIRMISH_MAX_ROUNDS,
    goal,
    done: 0,
    totalKills: 0,
    rewardCoins: SKIRMISH_REWARD_COINS,
    forceSolo: true,
  };
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`⚡ 遭遇戰（單人 · 固定 ${SKIRMISH_MAX_ROUNDS} 輪）開始！第 1/${SKIRMISH_MAX_ROUNDS} 輪 ${goal} 名敵軍（每輪 60 秒）`, 2800);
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

  if (st.hp > 0 && !st.manualRevivePending) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
  }

  if (cleared) {
    if (!st.devTestMode) {
      if (!st.daily || typeof st.daily !== "object") st.daily = {};
      st.daily.skirmishCount = Number(st.daily.skirmishCount || 0) + 1;
    }
    ensureCraftBags(st);
    const rewardCoins = sk.rewardCoins || SKIRMISH_REWARD_COINS;
    st.coins = (st.coins || 0) + rewardCoins;
    const supTag = grantSkirmishSimpleSupply(st);
    const parts = grantRandomCraftParts(st, 2, 2, 1);
    ctx.captureAcLedger?.();
    const tags = [`+${rewardCoins} 幣`, supTag, ...parts].filter(Boolean);
    ctx.playTone?.("loot");
    ctx.showToast?.(`🎉 遭遇戰 ${sk.maxRounds || SKIRMISH_MAX_ROUNDS}/${sk.maxRounds || SKIRMISH_MAX_ROUNDS} 輪清剿完成！${tags.join(" · ")}（附 5 秒保護）`, 3400);
  } else {
    ctx.showToast?.(customMsg || "⏳ 遭遇戰結束（未扣除今日次數）", 2600);
  }
  ctx.renderSupplyStrip?.();
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function stepSkirmishMode(state, now) {
  const sk = v9Scene.skirmish;
  if (!sk || !state) return;
  const maxR = sk.maxRounds || SKIRMISH_MAX_ROUNDS;

  if (state.hp <= 0 || state.manualRevivePending || now < (state.deadUntil || 0)) {
    endSkirmishRun(state, false, "💀 遭遇戰挑戰失敗！");
    return;
  }

  if (Array.isArray(state.dungeonEnemies)) {
    let killedNow = 0;
    state.dungeonEnemies = state.dungeonEnemies.filter((m) => {
      if (m && m.isSkirmishMob && m.hp <= 0) { killedNow += 1; return false; }
      return true;
    });
    if (killedNow > 0) {
      ctx.onMissionProgress?.("kill_mob", killedNow);
      sk.done = Math.min(sk.goal, sk.done + killedNow);
      sk.totalKills = (sk.totalKills || 0) + killedNow;
      if (sk.done >= sk.goal) {
        if (sk.round < maxR) {
          sk.round += 1;
          sk.done = 0;
          sk.expiresAt = now + SKIRMISH_DURATION_MS;
          const { spawned, goal } = spawnSkirmishRoundMobs(state, sk.round, now);
          sk.goal = goal;
          state.dungeonEnemies.push(...spawned);
          ctx.playTone?.("npc");
          ctx.showToast?.(`⚡ 第 ${sk.round - 1}/${maxR} 輪肅清！第 ${sk.round}/${maxR} 輪 ${goal} 名敵軍來襲（已重置 60 秒）`, 2600);
          ctx.updateHudDom?.();
          return;
        }
        endSkirmishRun(state, true);
        return;
      }
      ctx.showToast?.(`⚡ 遭遇戰 第 ${sk.round}/${maxR} 輪 (${sk.done}/${sk.goal})`, 1400);
      ctx.updateHudDom?.();
    }
  }

  if (now >= sk.expiresAt) {
    endSkirmishRun(state, false, `⏳ 遭遇戰第 ${sk.round}/${maxR} 輪逾時撤離（未扣除今日次數，附 5 秒保護）`);
  }
}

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

  const st = ctx.getState?.();
  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  const vehFloor = st?.aiMode === "indoor"
    ? clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const veh = {
    id: nextV9Id(vKey), kind: vKey,
    isTank: vKey === "tank", isHumvee: vKey === "humvee" || vKey === "pickup",
    isPickup: vKey === "pickup", isIfv: vKey === "ifv", isUgv: vKey === "ugv",
    isHeli: vKey === "heli", isFlying: Boolean(cfg.isFlying), isLow: Boolean(cfg.isLow),
    altitudeM: cfg.altitudeM || 0, rapidFire: Boolean(cfg.rapidFire),
    canDeployTroops: Boolean(cfg.canDeployTroops), deployedTroops: false,
    tier, name: cfg.name,
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, anchorLat: playerLat, anchorLng: playerLng,
    floor: vehFloor,
    heading: normDeg(playerHeading + 90), turretHeading: normDeg(playerHeading + 180),
    orbitDir: Math.random() < 0.5 ? 1 : -1, speedMps: cfg.speedMps,
    aiPhase: "advance", aiPhaseUntil: now + 4500,
    hp: Math.round(cfg.hp * hpScale), maxHp: Math.round(cfg.hp * hpScale),
    armor: Math.round(cfg.armor * armScale), maxArmor: Math.round(cfg.armor * armScale),
    dmg: Math.round(cfg.dmg * dmgScale), range: cfg.range, attackMs: cfg.attackMs,
    nextAttackAt: now + (cfg.rapidFire ? 1600 : 3000), chargeEndAt: 0, recoilUntil: 0,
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
        weight: picked.weight || 0.3, count: 1,
      };
    }
  }
  return { ...(FALLBACK_LOOT_TABLE.find((it) => it.tier === tier) || FALLBACK_LOOT_TABLE[0]), count: 1 };
}

export function openLootCrate(crate) {
  if (!crate || crate.opened) return null;
  const st = ctx.getState?.();
  if (!st) return null;
  if (st.customRoomId) { ctx.showToast?.("⚔️ 自訂對戰房進行中禁止開啟大世界寶箱", 1600); return null; }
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
  const bonusCoins = crate.isNestLoot ? 180 : Math.round(15 * tier);
  st.coins = (st.coins || 0) + bonusCoins;

  const extraPartBonus = Math.random() < Number(st.medalPerks?.extraPartChance || 0) ? 1 : 0;
  const gainedParts = grantRandomCraftParts(st, (tier >= 4 ? 3 : 2) + extraPartBonus, tier, tier >= 4 ? tier - 1 : 1);
  const tags = [...gainedParts];

  if (Math.random() < 0.55) {
    const junk = rollJunkLootItem();
    addLootBagItem(st, junk);
    tags.push(`${junk.icon}${junk.name}`);
  }

  if (crate.isNestLoot || crate.isExtractionDrop || (st.inDungeon && st.dungeon?.modeId === "extraction")) {
    const cyc = getExtractionCycleInfo(ctx.now(), st.dungeon?.site?.id);
    const isHardRoll = crate.isNestLoot || cyc.isHard;
    const supLbl = grantExtractionSupply(st, isHardRoll);
    if (supLbl) tags.push(supLbl);
    if (Math.random() < (isHardRoll ? 0.55 : 0.32)) {
      const gear = rollRaidGearItem(tier, isHardRoll);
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
  ctx.showToast?.(
    crate.isNestLoot
      ? `👑 搶得母巢戰利品箱！獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.slice(0, 4).join(" ")}`
      : `📦 獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.slice(0, 4).join(" ")}`,
    3200
  );
  ctx.captureAcLedger?.();
  ctx.onLootPickup?.(loot, crate); ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  return loot;
}

export function damageArmoredVehicle(vehicle, rawDmg, isExplosive = false, now = ctx.now()) {
  if (!vehicle || vehicle.hp <= 0) return { hit: false, destroyed: false };
  const st = ctx.getState?.();
  const medalMobMult = 1 + Math.max(0, Number(st?.medalPerks?.mobDmgBonus || 0));
  const dmg = Math.max(1, Math.round(rawDmg * medalMobMult));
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
    if (st && Array.isArray(st.dungeonEnemies)) {
      const activeFloor = st.aiMode === "indoor"
        ? clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
        : 1;
      ["rusher", "grunt"].forEach((k, i) => {
        const mob = createMobFromArchetype(k, vehicle.lat, vehicle.lng, [Math.max(1, (vehicle.tier || 2) - 1), vehicle.tier || 3], 1.0, activeFloor, now, 300 + i);
        mob.isExtractionMob = Boolean(vehicle.isExtractionPatrol);
        st.dungeonEnemies.push(mob);
      });
      ctx.showToast?.("🛻 武裝皮卡受損！車上放出 2 名增援突擊兵！", 2400);
    }
  }

  if (vehicle.hp <= 0) {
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

    ctx.onMissionProgress?.("kill_mob", 1);
    let bountyCleared = false;
    let totalCoins = vehicle.rewardCoins || 140;
    let totalPts = vehicle.isNpcBounty ? 0 : (vehicle.rewardPts || 16);
    if (v9Scene.bounty && v9Scene.bounty.type === "armor" && now <= v9Scene.bounty.expiresAt) {
      bountyCleared = true;
      const npcBonus = 1 + Math.max(0, Number(st?.medalPerks?.npcQuestBonus || 0));
      totalCoins += Math.round((v9Scene.bounty.rewardCoins || 380) * npcBonus);
      totalPts = 0;
      v9Scene.bounty = null;
      ctx.onMissionProgress?.("help_npc", 1);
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
      ctx.captureAcLedger?.();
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
    npcPos = offsetLatLng(playerLat, playerLng, distM, normDeg(playerHeading + (side === "right" ? 32 : -32)));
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
    ? offsetLatLng(st.lat, st.lng, 5.5, normDeg((st.heading || 0) + (rm.done - 1) * 28))
    : pickRoadsidePoint(st.lat, st.lng, 22, 42, wp ? wp.bear : (st.heading || 0));
  const d = Math.round(distMeters(st.lat, st.lng, roadPt.lat, roadPt.lng));
  const bear = bearingDeg(st.lat, st.lng, roadPt.lat, roadPt.lng);
  const rel = getRelativeDirMeta(bear, st.heading || 0);
  const cardZh = getCardinalZh(bear);

  if (rm.taskType === "collect") {
    spawnLootCrate(roadPt.lat, roadPt.lng, 2, "道路委託物資箱", { isRoadQuestItem: true, isTestDrop: Boolean(rm.isTest) });
    ctx.showToast?.(`🎯 任務目標 (${rm.done + 1}/${rm.goal})：物資箱位於 ${rel.arrow}${rel.label}(${cardZh}) ${d}m`, 2800);
  } else {
    const now = ctx.now();
    const activeFloor = st.aiMode === "indoor"
      ? clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
      : 1;
    const mob = createMobFromArchetype(Math.random() < 0.5 ? "grunt" : "flanker", roadPt.lat, roadPt.lng, [1, 3], 1.0, activeFloor, now, rm.done);
    mob.lat = roadPt.lat; mob.lng = roadPt.lng; mob.dispLat = roadPt.lat; mob.dispLng = roadPt.lng;
    mob.dmg = clamp(Math.round((mob.dmg || 14) * 0.52), 8, 15);
    mob.attackMs = Math.max(1650, Math.round((mob.attackMs || 1500) * 1.12));
    mob.nextAttackAt = now + 2000;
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
      const npcBonus = 1 + Math.max(0, Number(st.medalPerks?.npcQuestBonus || 0));
      const finalCoins = Math.round(rm.rewardCoins * npcBonus);
      st.coins = (st.coins || 0) + finalCoins;
      const gained = grantRandomCraftParts(st, 2, 3, 1);
      ctx.captureAcLedger?.();
      st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId);
      ctx.onMissionProgress?.("help_npc", 1);
      ctx.playTone?.("loot");
      ctx.showToast?.(`🎉 道路委託完成！＋${finalCoins} 幣 / ${gained.join(" ")}（附 5 秒保護）`, 3200);
    }
    ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  } else {
    rm.wpIdx = Math.min(rm.waypoints.length - 1, rm.wpIdx + 1);
    spawnNextRoadMissionTarget(st, rm);
  }
}

function pickPointInsidePark(site, playerLat, playerLng, isTest) {
  if (isTest) return offsetLatLng(playerLat, playerLng, 14 + Math.random() * 10, Math.random() * 360);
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
  const ex = { id: nextV9Id("ext_exit"), lat: pt.lat, lng: pt.lng, expiresAt: now + EXTRACTION_EXIT_ROTATE_MS, label: "公園撤離點" };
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
  const activeFloor = state.aiMode === "indoor"
    ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
    : 1;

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
  if (!curExit || now >= curExit.expiresAt) rotateExtractionExit(dg.site, state.lat, state.lng, now, isTest, false);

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
      ...dg.variant, difficulty: cyc.difficulty,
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
      const tier = cyc.isHard ? (r < 0.15 ? 5 : (r < 0.50 ? 4 : 3)) : (r < 0.08 ? 4 : (r < 0.30 ? 3 : (r < 0.70 ? 2 : 1)));
      spawnLootCrate(cPos.lat, cPos.lng, tier, `突圍物資箱 T${tier}`, { isExtractionDrop: true });
    }
  }

  const maxAliveMobs = 5 + Math.min(4, extraMembers);
  if (now >= (state.forcedShieldUntil || 0) && now >= v9Scene.extractionNextAmbushAt) {
    v9Scene.extractionNextAmbushAt = now + (isTest ? 16000 : 18000) + Math.random() * 14000;
    const roll = Math.random();
    const hasVeh = v9Scene.vehicles.some((v) => v.hp > 0);

    if (!hasVeh && roll < (cyc.isHard ? 0.38 : 0.28)) {
      const vehPool = cyc.isHard ? ["heli", "ifv", "tank", "apc"] : ["humvee", "pickup", "ugv", "apc"];
      const vKind = vehPool[Math.floor(Math.random() * vehPool.length)];
      spawnArmoredVehicle(vKind, state.lat, state.lng, state.heading || 0, vKind === "heli" ? 38 : (cyc.isHard ? 30 : 26), { isExtractionPatrol: true, isTestEntity: isTest, teamCount });
    } else if (aliveMobs < maxAliveMobs) {
      const extRange = cyc.isHard ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
      const pool = cyc.isHard
        ? ["juggernaut", "stealth", "fpv_drone", "heavy_mg", "flamer", "jammer", "sniper", "commando", "bomber"]
        : ["grunt", "rusher", "drone", "wardog", "bomber", "flanker", "berserker", "medic", "shield"];
      const spawnCnt = Math.min(maxAliveMobs - aliveMobs, 1 + Math.floor(Math.random() * 2) + (teamCount >= 3 ? 1 : 0));
      const newlySpawned = [];
      for (let i = 0; i < spawnCnt; i++) {
        const k = pool[Math.floor(Math.random() * pool.length)];
        const mob = createMobFromArchetype(k, state.lat, state.lng, extRange, teamMult, activeFloor, now, 200 + i);
        mob.isExtractionMob = true;
        newlySpawned.push(mob);
      }
      assignIndoorMobFloors(newlySpawned, state);
      state.dungeonEnemies.push(...newlySpawned);
      ctx.showToast?.(cyc.isHard ? "⚠️ 困難精銳巡邏隊來襲！" : "⚠️ 公園巡邏敵軍接近中！", 2000);
    }
  }
}

function stepRandomFieldEvents(state, now) {
  v9Scene.npcs = v9Scene.npcs.filter((n) => n && ((v9Scene.activeNpc && v9Scene.activeNpc.id === n.id) || !n.expiresAt || now < n.expiresAt));
  if (state.inDungeon || state.customRoomId) return;

  const rm = v9Scene.roadMission;
  if (rm) {
    const stepM = distMeters(rm.lastLat, rm.lastLng, state.lat, state.lng);
    if (stepM >= 2 && stepM <= 40) { rm.walkedM += stepM; rm.lastLat = state.lat; rm.lastLng = state.lng; }
    if (rm.taskType === "eliminate") {
      const killedIdx = state.dungeonEnemies.findIndex((m) => m.isRoadQuestMob && m.hp <= 0);
      if (killedIdx >= 0) {
        state.dungeonEnemies.splice(killedIdx, 1); rm.done += 1;
        ctx.onMissionProgress?.("kill_mob", 1);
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

export function stepV9Scene(state, now = ctx.now(), dt = 0.05) {
  if (!state || !state.inGame) return;

  stepSpecialMobBehaviors(state, now, {
    playTone: ctx.playTone,
    showToast: ctx.showToast,
    onPlayerHit: ctx.onPlayerHit,
  });
  stepZombieBehaviors(state, now, {
    sharedKills: state.dungeon?.sharedKills || 0,
    playTone: ctx.playTone,
    showToast: ctx.showToast,
    onPlayerHit: ctx.onPlayerHit,
  });

  stepMobAntiStuckAndFloorClimb(state, now, dt);
  stepExtractionParkMode(state, now);
  stepFixedZombieNestMode(state, now);
  stepRandomZombieCoopMode(state, now);
  stepZombieHordeMode(state, now);
  stepSkirmishMode(state, now);
  stepRandomFieldEvents(state, now);

  if (v9Scene.bounty && now > v9Scene.bounty.expiresAt) {
    v9Scene.bounty = null;
    ctx.showToast?.("⏳ 巡邏載具緊急懸賞已逾時失效", 2000);
    ctx.updateHudDom?.();
  }
  if (!Array.isArray(v9Scene.vehicles) || v9Scene.vehicles.length === 0) return;

  const isIndoor = state.aiMode === "indoor";
  const myFloor = isIndoor ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0) : 1;
  const playerAlive = !state.manualRevivePending && now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);

  for (const veh of v9Scene.vehicles) {
    if (!veh || veh.hp <= 0) continue;
    const dist = distMeters(veh.lat, veh.lng, state.lat, state.lng);
    const bearToPlayer = bearingDeg(veh.lat, veh.lng, state.lat, state.lng);

    if (!veh.aiPhase || now >= (veh.aiPhaseUntil || 0)) {
      const r = Math.random();
      if (dist > (veh.isHeli ? 58 : 46)) {
        veh.aiPhase = "advance";
      } else if (dist < (veh.isHeli ? 22 : 16)) {
        veh.aiPhase = "reposition";
      } else if (r < 0.34 && !veh.isHeli) {
        veh.aiPhase = "hold";
      } else if (r < 0.68) {
        veh.aiPhase = "flank";
        if (Math.random() < 0.5) veh.orbitDir = -(veh.orbitDir || 1);
      } else {
        veh.aiPhase = "advance";
      }
      veh.aiPhaseUntil = now + (veh.aiPhase === "hold" ? 2600 + Math.random() * 1400 : 4200 + Math.random() * 2800);
    }

    let moveMult = 1.0;
    let targetMoveBear = bearToPlayer;
    if (veh.aiPhase === "hold") {
      moveMult = 0.08;
      targetMoveBear = bearToPlayer;
    } else if (veh.aiPhase === "reposition") {
      moveMult = 1.05;
      targetMoveBear = normDeg(bearToPlayer + 180 + (veh.orbitDir || 1) * 28);
    } else if (veh.aiPhase === "flank") {
      moveMult = 0.92;
      targetMoveBear = normDeg(bearToPlayer + (veh.orbitDir || 1) * 62);
    } else {
      moveMult = dist > 26 ? 1.0 : 0.45;
      targetMoveBear = normDeg(bearToPlayer + (veh.orbitDir || 1) * 18);
    }

    veh.heading = lerpAngle(veh.heading ?? targetMoveBear, targetMoveBear, Math.min(1, dt * (veh.isHeli ? 1.9 : 1.4)));
    const nextPos = offsetLatLng(veh.lat, veh.lng, (veh.speedMps || 2.8) * moveMult * dt, veh.heading);
    veh.lat = nextPos.lat; veh.lng = nextPos.lng; veh.dispLat = veh.lat; veh.dispLng = veh.lng;
    veh.turretHeading = lerpAngle(veh.turretHeading ?? veh.heading, bearToPlayer, Math.min(1, dt * 2.8));

    const sameFloor = !isIndoor || Math.round(Number(veh.floor ?? 1)) === myFloor;
    if (sameFloor && playerAlive && !state.shieldOn && !state.vehicleShieldOn && now >= (state.forcedShieldUntil || 0) && dist <= (veh.range || 80)) {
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

  let evt = null;
  if (role === "merchant") {
    const weekendEvt = EVENT_SCHEDULES.find((e) => e.id === "evt_weekend_night_raid");
    if (weekendEvt && isEventScheduleActive(weekendEvt, now)) evt = weekendEvt;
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
    if (npc.isTestEntity && !v9Scene.roadMission) v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npc.id);
    closeNPCDialog();
    return;
  }
  if (opt.action === "start_road_mission") {
    if (npc.completed) { ctx.showToast?.("此道路委託已經接取過了！", 1500); closeNPCDialog(); return; }
    startRoadMissionFromNpc(npc, st); closeNPCDialog(); return;
  }
  if (opt.action === "sell_all_loot") {
    if (st.inDungeon || st.customRoomId) { ctx.showToast?.("🚫 副本／突圍／對戰房進行中禁止販售物品", 1800); return; }
    const bag = Array.isArray(st.lootBag) ? st.lootBag : [];
    const isWearable = (it) => Boolean(it && (it.kind === "apparel" || it.kind === "bag" || it.kind === "vest" || ["head", "shirt", "vest", "pants", "shoes", "bag"].includes(it.slot)));
    const sellable = bag.filter((it) => !isWearable(it));
    if (sellable.length === 0) { ctx.showToast?.("🎒 背包內目前沒有戰利品可出售", 2000); return; }
    const medalSellMult = 1 + Math.max(0, Number(st.medalPerks?.npcSellBonus || 0));
    const earned = Math.round(sellable.reduce((s, it) => s + Number(it.sellCoins || 25) * Math.max(1, Number(it.count || 1)), 0) * (opt.bonusMult || 1.15) * medalSellMult);
    const totalCnt = sellable.reduce((s, it) => s + Math.max(1, Number(it.count || 1)), 0);
    st.lootBag = bag.filter(isWearable); st.coins = (st.coins || 0) + earned;
    ctx.captureAcLedger?.();
    ctx.playTone?.("loot"); ctx.showToast?.(`💰 已高價出售 ${totalCnt} 件戰利品！獲得 ＋${earned} 戰爭信用`, 2400);
    ctx.onSellAllLoot?.(earned, totalCnt); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "buy_supply") {
    if (st.inDungeon || st.customRoomId) { ctx.showToast?.("🚫 副本／突圍／對戰房進行中禁止購買物品", 1800); return; }
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 85);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.inv = st.inv || {}; st.inv[opt.itemId] = (st.inv[opt.itemId] || 0) + 1;
    ctx.captureAcLedger?.();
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
    const npcBonus = 1 + Math.max(0, Number(st.medalPerks?.npcQuestBonus || 0));
    const rewardCoins = Math.round(Number(opt.rewardCoins || 200) * npcBonus);
    st.coins = (st.coins || 0) + rewardCoins;
    ctx.captureAcLedger?.();
    npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
    const cratePos = offsetLatLng(npc.lat, npc.lng, 2.5, st.heading || 0);
    spawnLootCrate(cratePos.lat, cratePos.lng, 5, "灰狼的機密珍品箱");
    ctx.onMissionProgress?.("help_npc", 1);
    ctx.playTone?.("loot"); ctx.showToast?.(`💉 救援成功！＋${rewardCoins} 幣，身旁出現 T5 珍品箱（附 5 秒保護）`, 2800);
    ctx.renderSupplyStrip?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "start_armor_bounty") {
    v9Scene.bounty = {
      type: "armor", expiresAt: ctx.now() + (opt.durationSec || 180) * 1000,
      rewardCoins: opt.rewardCoins || 380, rewardPts: 0,
    };
    npc.completed = true;
    if (!v9Scene.vehicles.some((v) => v.hp > 0)) {
      spawnArmoredVehicle(Math.random() < 0.5 ? "humvee" : "pickup", st.lat, st.lng, st.heading || 0, 26, { isNpcBounty: true });
    }
    ctx.playTone?.("npc"); ctx.showToast?.(`🎯 懸賞啟動！${opt.durationSec || 180} 秒內擊毀巡邏載具即領 ＋${v9Scene.bounty.rewardCoins} 幣`, 2600);
    ctx.updateHudDom?.(); closeNPCDialog(); return;
  }
  if (opt.action === "repair_gear") {
    if (st.customRoomId) { ctx.showToast?.("⚔️ 自訂對戰房進行中無法使用大世界 NPC 焊補", 1800); return; }
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 60);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.armorHp = st.maxArmorHp || 200;
    if (st.hasRiotShield || st.devTestMode) {
      const effRiotMax = typeof ctx.getEffectiveRiotMaxHp === "function" ? ctx.getEffectiveRiotMaxHp() : 300;
      st.riotHp = effRiotMax;
      st.riotBrokenUntil = 0;
    }
    st.hp = Math.min(100, (st.hp || 100) + 25); npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, ctx.now() + 5000);
    ctx.captureAcLedger?.();
    ctx.playTone?.("hit"); ctx.showToast?.("🔧 現場焊補完成！防彈衣與防爆盾已補滿並回復 +25 HP（附 5 秒保護）", 2200);
    ctx.onRepairGear?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog();
  }
}

export function openNPCDialog(npc) {
  const st = ctx.getState?.();
  const now = ctx.now();
  if (st?.customRoomId) {
    ctx.showToast?.("⚔️ 自訂對戰房進行中，無法與大世界 NPC 互動", 1800);
    return;
  }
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
  v9Scene.skirmish = null; v9Scene.zombieHorde = null; v9Scene.randomZombieNextWaveAt = 0;
}

export function getV9SceneEntities() { return v9Scene; }
