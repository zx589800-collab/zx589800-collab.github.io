// ==========================================================
// GLOBAL AR HUNT V11.5 - 副本資料表、全台 26 處固定重度感染喪屍據點、NPC 事件排程與載具規格 (zombie_sites_data.js)
// 1. 自 dungeon.js 拆出純資料定義，降低主模組體積並集中管理副本／喪屍據點／載具／NPC 規格
// 2. 全台 26 處固定喪屍據點標記 infectionSeverity: "heavy"（重度感染區），區隔 12H 隨機據點（輕度）
// 3. 全面移除 Emoji 改採 px:* 原創像素圖示鍵，供 pixel_icons.js?v=11.5 統一繪製
// ==========================================================
import { FIXED_NEST_UNLOCK_KILLS } from "./zombie_mode.js?v=11.5";

export const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;

function mkFixedZombieSite(id, name, lat, lng, radiusM = 140) {
  return {
    id,
    name,
    category: "固定喪屍據點 · PvPvE（重度感染／母巢）",
    lat,
    lng,
    centerLat: lat,
    centerLng: lng,
    radiusM,
    polygon: null,
    hasExactPoly: false,
    isZombieClearSite: true,
    infectionSeverity: "heavy",
    unlockKills: FIXED_NEST_UNLOCK_KILLS,
  };
}

// ── 全台 26 處固定喪屍清剿據點（重度感染區 · 已校正座標並支援外層公園多邊形對齊） ──
export const OPEN_ZOMBIE_CLEAR_SITES = [
  mkFixedZombieSite("open_zombie_kl_culture",        "基隆市文化／海洋廣場",       25.1306, 121.7443, 110),
  mkFixedZombieSite("open_zombie_tp_liberty",        "中正紀念堂園區",             25.0357, 121.5202, 220),
  mkFixedZombieSite("open_zombie_tp_tmc",            "台北流行音樂中心戶外廣場",   25.0525, 121.5987, 130),
  mkFixedZombieSite("open_zombie_nt_civic",          "新北市市民廣場（板橋）",     25.0135, 121.4648, 130),
  mkFixedZombieSite("open_zombie_nt_xinzhuang",      "新莊運動公園",               25.0414, 121.4488, 220),
  mkFixedZombieSite("open_zombie_ty_arts",           "桃園藝文廣場",               25.0165, 121.3005, 140),
  mkFixedZombieSite("open_zombie_ty_stadium",        "桃園市立田徑場／巨蛋廣場",   24.9935, 121.3248, 150),
  mkFixedZombieSite("open_zombie_hc_stadium",        "新竹市立體育場廣場",         24.8010, 120.9818, 120),
  mkFixedZombieSite("open_zombie_hcc_stadium",       "新竹縣體育場廣場（竹北）",   24.8211, 121.0185, 150),
  mkFixedZombieSite("open_zombie_ml_stadium",        "苗栗縣立體育場",             24.5772, 120.8414, 160),
  mkFixedZombieSite("open_zombie_tc_civic",          "台中市民廣場（草悟道）",     24.1501, 120.6636, 130),
  mkFixedZombieSite("open_zombie_tc_wenxin",         "台中文心森林公園圓滿劇場",   24.1458, 120.6443, 140),
  mkFixedZombieSite("open_zombie_ch_stadium",        "彰化縣立體育場",             24.0694, 120.5567, 150),
  mkFixedZombieSite("open_zombie_ntou_stadium",      "南投縣立體育場",             23.9038, 120.6813, 140),
  mkFixedZombieSite("open_zombie_yl_stadium",        "斗六膨鼠森林公園",           23.6982, 120.5300, 140),
  mkFixedZombieSite("open_zombie_cy_stadium",        "嘉義市立體育場",             23.4735, 120.4619, 140),
  mkFixedZombieSite("open_zombie_tn_stadium",        "台南市立體育場廣場",         22.9781, 120.2066, 150),
  mkFixedZombieSite("open_zombie_kh_culture",        "高雄市文化中心圓形廣場",     22.6270, 120.3175, 140),
  mkFixedZombieSite("open_zombie_kh_national",       "高雄國家體育場（世運廣場）", 22.7029, 120.2949, 160),
  mkFixedZombieSite("open_zombie_pt_stadium",        "屏東縣立體育場／屏東公園",   22.6752, 120.4932, 140),
  mkFixedZombieSite("open_zombie_pt_hengchun",       "恆春石牌公園（猴洞山）",     22.0042, 120.7428, 140),
  mkFixedZombieSite("open_zombie_il_zhongxing",      "宜蘭中興文化創意園區",       24.6943, 121.7715, 160),
  mkFixedZombieSite("open_zombie_tt_tiehua",         "台東鐵花村／鐵道藝術村草坪", 22.7517, 121.1466, 130),
  mkFixedZombieSite("open_zombie_hualien_culture",   "花蓮縣文化局廣場",           23.9888, 121.6296, 120),
  mkFixedZombieSite("open_zombie_hualien_dexing",    "花蓮德興運動場",             24.0033, 121.5835, 150),
  mkFixedZombieSite("open_zombie_hualien_dongdamen", "花蓮東大門夜市廣場",         23.9739, 121.6110, 140),
];

export const JUNK_DROP_TABLE = [
  { id: "junk_scrap_metal",   kind: "junk", tier: 1, icon: "px:part",   name: "生鏽廢鐵片",   sellCoins: 15, weight: 0.25 },
  { id: "junk_broken_radio",  kind: "junk", tier: 1, icon: "px:radio",  name: "損壞對講機",   sellCoins: 22, weight: 0.30 },
  { id: "junk_empty_shell",   kind: "junk", tier: 1, icon: "px:shell",  name: "空彈殼袋",     sellCoins: 18, weight: 0.20 },
  { id: "junk_cracked_optic", kind: "junk", tier: 2, icon: "px:optic",  name: "裂鏡瞄具殘件", sellCoins: 38, weight: 0.22 },
  { id: "junk_copper_coil",   kind: "junk", tier: 2, icon: "px:fabric", name: "廢棄銅線圈",   sellCoins: 45, weight: 0.35 },
  { id: "junk_burnt_board",   kind: "junk", tier: 2, icon: "px:chip",   name: "燒毀軍用主板", sellCoins: 55, weight: 0.18 },
];

export const FALLBACK_LOOT_TABLE = [
  { id: "L01", tier: 1, icon: "px:tape",     name: "戰術絕緣膠帶", sellCoins: 25,  weight: 0.15 },
  { id: "L16", tier: 2, icon: "px:part",     name: "強化碳纖管",   sellCoins: 55,  weight: 0.55 },
  { id: "L28", tier: 3, icon: "px:disk",     name: "軍用加密隨身碟", sellCoins: 110, weight: 0.08 },
  { id: "L38", tier: 4, icon: "px:thermal",  name: "熱成像感測核心", sellCoins: 210, weight: 0.60 },
  { id: "L46", tier: 5, icon: "px:gold_bar", name: "999.9 軍儲金條", sellCoins: 420, weight: 1.00 },
];

export const CAT_LABELS_ZH = {
  pistol: "手槍", shotgun: "霰彈槍", smg: "衝鋒槍", ar: "突擊步槍",
  br: "戰鬥步槍", lmg: "輕機槍", dmr: "射手步槍", sniper: "狙擊槍", launcher: "爆裂重武",
};

export const EVENT_SCHEDULES = [
  {
    id: "evt_black_market", role: "merchant", name: "暗影走私商", roleTag: "黑市走私商",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.55,
    greeting: "【服務】限時 15 分鐘黑市交易\n• 高價收購背包戰利品（售價 +15%）\n• 販售特價腎上腺素 A／C 型（85 幣）與濾毒罐（35 幣）",
    options: [
      { icon: "coin",       label: "高價出售背包戰利品 (+15% 幣)", action: "sell_all_loot", bonusMult: 1.15 },
      { icon: "adr_a",      label: "購買腎上腺素 A 型 x1 (85 幣)", action: "buy_supply", itemId: "adrA", costCoins: 85 },
      { icon: "adr_c",      label: "購買腎上腺素 C 型 x1 (85 幣)", action: "buy_supply", itemId: "adrC", costCoins: 85 },
      { icon: "gas_filter", label: "特價購買濾毒罐 x1 (35 幣)",    action: "buy_supply", itemId: "gasFilter", costCoins: 35 },
      { icon: "close",      label: "結束通訊", action: "close" },
    ],
  },
  {
    id: "evt_wounded_rescue", role: "wounded_pmc", name: "負傷特勤「灰狼」", roleTag: "負傷特勤",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.50,
    greeting: "【需求】交付「恢復針劑 x1」救治傷員\n【報酬】立刻於身旁生成 T5 機密珍品箱 ＋ 200 幣",
    options: [
      { icon: "med",   label: "交出恢復針劑 x1（換取 T5 珍品箱＋200 幣）", action: "heal_wounded", costItem: "med", rewardCoins: 200 },
      { icon: "close", label: "暫時離開", action: "close" },
    ],
  },
  {
    id: "evt_bounty_armor", role: "intel_officer", name: "前線情報官「夜鷹」", roleTag: "戰場情報官",
    zone: "large_park", daysOfWeek: [], hours: null, dateRange: null, chance: 0.45,
    greeting: "【目標】180 秒內擊毀附近出現的敵方巡邏載具\n【提示】普通級為輕裝悍馬／武裝皮卡，一般步槍與手榴彈即可有效擊穿\n【報酬】＋380 幣（外加載具殘骸箱）",
    options: [
      { icon: "optic", label: "接取懸賞：180秒內擊毀巡邏載具 (+380 幣)", action: "start_armor_bounty", durationSec: 180, rewardCoins: 380, rewardPts: 0 },
      { icon: "close", label: "拒絕任務", action: "close" },
    ],
  },
  {
    id: "evt_field_engineer", role: "engineer", name: "戰地工程師「扳手」", roleTag: "戰地工程師",
    zone: "any", daysOfWeek: [], hours: null, dateRange: null, chance: 0.45,
    greeting: "【服務】現場裝備焊補與簡易包紮\n【費用】60 幣\n【效果】防彈衣與防爆盾補滿耐久 ＋ 回復 25 HP",
    options: [
      { icon: "wrench", label: "現場補滿防彈衣與防爆盾＋回 25 HP (60 幣)", action: "repair_gear", costCoins: 60 },
      { icon: "close",  label: "不用，謝謝", action: "close" },
    ],
  },
  {
    id: "evt_weekend_night_raid", role: "merchant", name: "週末夜行軍火商", roleTag: "限時黑市商",
    zone: "large_park", daysOfWeek: [0, 6], hours: [18, 2], dateRange: null, chance: 0.85,
    greeting: "【週末限定】夜戰特供黑市\n• 特價初階鑰匙 x1（120 幣）\n• 戰利品超高價收購（售價 +25%）",
    options: [
      { icon: "key",   label: "特價購買初階鑰匙 x1 (120 幣)", action: "buy_supply", itemId: "dungeonKey", costCoins: 120 },
      { icon: "coin",  label: "週末高價收購戰利品 (+25% 幣)", action: "sell_all_loot", bonusMult: 1.25 },
      { icon: "close", label: "結束通訊", action: "close" },
    ],
  },
];

export const DUNGEON_MODES = {
  tower: {
    id: "tower", name: "訊號塔守護", icon: "px:tower", waves: 2,
    desc: "生成於中小型公園／獨立活動中心，清剿 2 波戰術敵軍（普通 T1~T4／困難 T3~T6）",
    rewards: {
      normal: { coins: 45, pts: 12, dropMin: 1, dropMax: 2 },
      hard:   { coins: 85, pts: 24, dropMin: 2, dropMax: 3 },
    },
  },
  boss: {
    id: "boss", name: "攻堅陣地", icon: "px:boss", waves: 1,
    desc: "生成於中小型公園／獨立活動中心，攻堅 T5~T7 重裝首領與護衛（普通／困難／少數地獄）",
    rewards: {
      normal: { coins: 70,  pts: 20, memberPts: 8,  dropMin: 0, dropMax: 0 },
      hard:   { coins: 125, pts: 38, memberPts: 15, dropMin: 0, dropMax: 0 },
      hell:   { coins: 220, pts: 70, memberPts: 28, dropMin: 0, dropMax: 0 },
    },
  },
  airdrop: {
    id: "airdrop", name: "高價值空投", icon: "px:airdrop", waves: 1,
    desc: "街道隨機突發事件：擊退空投守衛並走近 5m 內開啟物資箱",
    rewards: {
      normal: { coins: 55,  pts: 15, dropMin: 1, dropMax: 3 },
      hard:   { coins: 100, pts: 30, dropMin: 2, dropMax: 4 },
    },
  },
  extraction: {
    id: "extraction", name: "大型公園突圍", icon: "px:park", waves: Infinity,
    desc: "≥15 公頃大型公園 24H 無限回合突圍！4h 普通(T1~T4) / 2h 困難(T5~T7) 錯開輪替，結束後個人冷卻 30 分鐘",
    rewards: {
      normal: { coins: 130, pts: 35, dropMin: 2, dropMax: 4 },
      hard:   { coins: 210, pts: 58, dropMin: 3, dropMax: 5 },
    },
  },
  road_npc: {
    id: "road_npc", name: "道路隨機 NPC 委託", icon: "px:npc", waves: 1,
    desc: "沿道路兩側（不跨路口，呈 L/ㄇ/口字形）行走 500~800m 完成蒐集或清剿任務",
    rewards: { normal: { coins: 240, pts: 0, dropMin: 1, dropMax: 3 } },
  },
  zombie: {
    id: "zombie", name: "固定喪屍母巢清剿", icon: "px:zombie", waves: Infinity,
    desc: "重度感染區 PvPvE 清剿（需配戴防毒面具與濾毒罐）！共用擊殺解鎖母巢 3 型態，結束後個人冷卻 30 分鐘",
    rewards: { normal: { coins: 260, pts: 40, dropMin: 2, dropMax: 3 } },
  },
  random_zombie: {
    id: "random_zombie", name: "12H 區域喪屍清剿", icon: "px:biohazard", waves: Infinity,
    desc: "輕度感染區半徑 1.5km 純合作 PvE（需配戴防毒面具 · 禁 PvP），依貢獻分配成果，結束後個人冷卻 30 分鐘",
    rewards: { normal: { coins: 420, pts: 60, dropMin: 2, dropMax: 4 } },
  },
};

export const DUNGEON_VARIANTS = [
  { id: "tower_normal",       modeId: "tower",         difficulty: "normal", label: "訊號塔守護·普通",            shortTag: "訊號塔·普", icon: "px:tower",        diffName: "普通",   color: "#6366f1", strokeColor: "#e0e7ff" },
  { id: "tower_hard",         modeId: "tower",         difficulty: "hard",   label: "訊號塔守護·困難",            shortTag: "訊號塔·困", icon: "px:sword",        diffName: "困難",   color: "#a855f7", strokeColor: "#f3e8ff" },
  { id: "boss_normal",        modeId: "boss",          difficulty: "normal", label: "攻堅陣地(Boss)·普通",        shortTag: "攻堅·普",   icon: "px:boss",         diffName: "普通",   color: "#ec4899", strokeColor: "#fce7f3" },
  { id: "boss_hard",          modeId: "boss",          difficulty: "hard",   label: "攻堅陣地(Boss)·困難",        shortTag: "攻堅·困",   icon: "px:fire",         diffName: "困難",   color: "#f97316", strokeColor: "#ffedd5" },
  { id: "boss_hell",          modeId: "boss",          difficulty: "hell",   label: "攻堅陣地(Boss)·地獄",        shortTag: "攻堅·獄",   icon: "px:skull",        diffName: "地獄",   color: "#991b1b", strokeColor: "#fde047" },
  { id: "airdrop_normal",     modeId: "airdrop",       difficulty: "normal", label: "高價值空投·普通",            shortTag: "空投·普",   icon: "px:airdrop",      diffName: "普通",   color: "#f59e0b", strokeColor: "#fef3c7" },
  { id: "airdrop_hard",       modeId: "airdrop",       difficulty: "hard",   label: "高價值空投·困難",            shortTag: "空投·困",   icon: "px:airdrop_hard", diffName: "困難",   color: "#ef4444", strokeColor: "#fee2e2" },
  { id: "extraction_park",    modeId: "extraction",    difficulty: "normal", label: "大型公園突圍(24H)",           shortTag: "突圍·24H",  icon: "px:park",         diffName: "突圍",   color: "#10b981", strokeColor: "#d1fae5" },
  { id: "road_npc_event",     modeId: "road_npc",      difficulty: "normal", label: "AI 道路隨機 NPC 事件",        shortTag: "道路NPC",   icon: "px:npc",          diffName: "事件",   color: "#c084fc", strokeColor: "#f3e8ff" },
  { id: "zombie_horde",       modeId: "zombie",        difficulty: "normal", label: "固定喪屍清剿(重度·PvPvE)",   shortTag: "喪屍·重度", icon: "px:zombie",       diffName: "重度感染", color: "#22c55e", strokeColor: "#bbf7d0" },
  { id: "random_zombie_coop", modeId: "random_zombie", difficulty: "normal", label: "12H 區域喪屍清剿(輕度·PvE)", shortTag: "12H·輕度",  icon: "px:biohazard",    diffName: "輕度感染", color: "#16a34a", strokeColor: "#bbf7d0" },
];

export const VEHICLE_TIER_RANGES = {
  humvee: { minTier: 2, maxTier: 4, refTier: 3 },
  pickup: { minTier: 2, maxTier: 4, refTier: 3 },
  ugv:    { minTier: 3, maxTier: 5, refTier: 4 },
  apc:    { minTier: 4, maxTier: 6, refTier: 5 },
  ifv:    { minTier: 5, maxTier: 6, refTier: 5 },
  heli:   { minTier: 5, maxTier: 7, refTier: 6 },
  tank:   { minTier: 6, maxTier: 7, refTier: 7 },
};

export const VEHICLE_PRESETS = {
  humvee: { name: "武裝悍馬突擊車",    icon: "px:vehicle", hp: 420,  armor: 140, dmg: 11, speedMps: 4.2, range: 68,  attackMs: 950,  coins: 90,  pts: 10, rapidFire: true },
  pickup: { name: "武裝增援皮卡",      icon: "px:vehicle", hp: 360,  armor: 90,  dmg: 10, speedMps: 4.8, range: 65,  attackMs: 1100, coins: 105, pts: 12, rapidFire: true, canDeployTroops: true },
  ugv:    { name: "履帶無人戰車(UGV)", icon: "px:ugv",     hp: 520,  armor: 340, dmg: 12, speedMps: 2.8, range: 58,  attackMs: 850,  coins: 125, pts: 15, rapidFire: true, isLow: true },
  apc:    { name: "裝甲運兵巡邏車",    icon: "px:apc",     hp: 720,  armor: 320, dmg: 18, speedMps: 3.4, range: 75,  attackMs: 3400, coins: 140, pts: 16, rapidFire: false },
  ifv:    { name: "機砲步兵戰車(IFV)", icon: "px:apc",     hp: 960,  armor: 460, dmg: 14, speedMps: 3.1, range: 85,  attackMs: 750,  coins: 195, pts: 22, rapidFire: true },
  heli:   { name: "武裝攻擊直升機",    icon: "px:heli",    hp: 680,  armor: 260, dmg: 16, speedMps: 5.5, range: 110, attackMs: 1800, coins: 260, pts: 30, rapidFire: false, isFlying: true, altitudeM: 18 },
  tank:   { name: "重型主戰坦克",      icon: "px:tank",    hp: 1400, armor: 680, dmg: 34, speedMps: 2.4, range: 95,  attackMs: 5200, coins: 240, pts: 28, rapidFire: false },
};

export function isEventScheduleActive(evt, now = Date.now()) {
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
