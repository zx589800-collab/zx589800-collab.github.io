// ==========================================================
// GLOBAL AR HUNT v9.6 - 全台 32 大公園突圍、每日變動輪替時段、兩段式公園掃描與 NPC 脫戰檢查 (dungeon.js)
// 增量更新：
// 1. 擴充全台 32 處 >=15 公頃免費大型公園內建清單（超大型平地森林鎖定核心遊憩區半徑 380~450m）
// 2. 中小型公園改為「每日變動換班時間＋每日不同開放組合」，採全域一致公式同步（消除玩家交會落差）
// 3. 大型公園突圍維持 24 小時開放、真實多邊形邊界、入口 3m 開啟、不參與輪替與鎖定
// 4. 路上隨機寶箱僅生 T1~T3、寶箱/NPC 3m 互動、NPC 脫戰檢查、測試載具擊毀雙重回呼與醫護兵對 Boss 補血上限
// ==========================================================
import { clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=9.0";
import { generateAppearanceFromSeed } from "./sprites.js?v=9.0";

export const SITE_TRIGGER_M = 80;
export const SITE_OPEN_M = 5;                  // 中小型公園副本開啟距離
export const EXTRACTION_ENTRANCE_OPEN_M = 3;   // 大型公園突圍：離公園入口 3m 開啟
export const EXTRACTION_PARK_RADIUS_M = 180;
export const AIRDROP_TRIGGER_M = 50;
export const AIRDROP_LOOT_M = 5;
export const SPAWN_PROTECTION_MS = 30000;
export const INTERACT_RANGE_NPC_M = 3;         // NPC 靠近 3m 即可對話
export const INTERACT_RANGE_CRATE_M = 3;       // 寶箱靠近 3m 即可開啟
export const INTERACT_RANGE_EXTRACT_M = 12;

const ROTATION_MS = 4 * 60 * 60 * 1000;
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;       // 台灣時間 UTC+8
const SLOT_EXPIRE_MS = 20 * 60 * 1000;
// V9.6：中小型公園副本無論成功、失敗或撤退，只要有人進入再出來一律鎖定 4 小時
const SLOT_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const HELL_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FAIL_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const HELL_FAIL_COOLDOWN_MS = 4 * 60 * 60 * 1000;

// 高價值空投：3~7 分鐘隨機突發
const AIRDROP_MIN_INTERVAL_MS = 3 * 60 * 1000;
const AIRDROP_MAX_INTERVAL_MS = 7 * 60 * 1000;
const AIRDROP_DURATION_MS = 10 * 60 * 1000;

// V9.6 隨機事件 NPC：每次依序維持 2~3 個，每個存在 15 分鐘，生成距離 25m~65m
const NPC_LIFETIME_MS = 15 * 60 * 1000;
const NPC_SPAWN_MIN_INTERVAL_MS = 4 * 60 * 1000;
const NPC_SPAWN_MAX_INTERVAL_MS = 6 * 60 * 1000;
const NPC_MAX_ACTIVE = 3;
const NPC_SPAWN_MIN_M = 25;
const NPC_SPAWN_MAX_M = 65;
const FIELD_CRATE_INTERVAL_MS = 4 * 60 * 1000;

const OSM_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const OSM_RESCAN_MOVE_M = 350;
const SMALL_PARK_SCAN_M = 3000;
const LARGE_PARK_SCAN_M = 10000;
const SMALL_DEDUP_M = 180;
const MILITARY_EXCLUSION_M = 280;
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];

const MOUNTAIN_PARK_RE = /國家公園|山脈|登山|步道|森林遊樂區|保護區|國家風景區|national\s*park|mountain/i;
const MILITARY_RE = /營區|軍營|軍事|基地|部隊|指揮部|憲兵|空軍|海軍|陸軍|聯勤|彈藥庫|military|barracks|airfield/i;
const COMMUNITY_HALL_RE = /活動中心|聚會所|集會所|里民|社區中心|文化館|體育館/i;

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
    greeting: "特勤，這批軍規物資只在這裡停留 15 分鐘。要趁現在把戰利品高價變現，還是補點高級針劑？",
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
    greeting: "雷達截獲敵方裝甲巡邏車正進入區域。接下這份 180 秒緊急懸賞，擊毀裝甲載具立刻撥發高額獎金與榮譽幣！",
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
    id: "tower", name: "訊號塔守護", icon: "🏰", waves: 2,
    desc: "生成於中小型公園／獨立活動中心，清剿 2 波 T1~T5 戰術敵軍（普通／困難）",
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
    id: "extraction", name: "大型公園突圍", icon: "🌲", waves: 3,
    desc: "≥15 公頃大型公園 24 小時開放！依公園真實邊界作戰，離入口 3m 開啟，進場 30 秒保護",
    rewards: {
      normal: { coins: 130, pts: 35, dropMin: 2, dropMax: 4 },
      hard:   { coins: 180, pts: 50, dropMin: 3, dropMax: 5 },
    },
  },
  road_npc: {
    id: "road_npc", name: "道路隨機 NPC 委託", icon: "🚶", waves: 1,
    desc: "沿道路兩側（不跨路口，呈 L/ㄇ/口字形）行走 500~800m 完成蒐集或清剿任務",
    rewards: {
      normal: { coins: 95, pts: 22, dropMin: 1, dropMax: 3 },
    },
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

const MOB_ARCHETYPES = {
  grunt:     { kind: "grunt",     code: "突擊", name: "突擊步槍兵", hp: 90,  armor: 30,  dmg: 11, speedMps: 2.3, range: 65, attackMs: 1450, riot: false, preferredRange: 24, strafeDir: 1,  nextStrafeAt: 0, baseTier: 1 },
  rusher:    { kind: "rusher",    code: "衝鋒", name: "衝鋒突擊手", hp: 85,  armor: 20,  dmg: 14, speedMps: 3.6, range: 26, attackMs: 1050, riot: false, preferredRange: 8,  strafeDir: -1, nextStrafeAt: 0, baseTier: 1, dashUntil: 0, nextDashAt: 0 },
  flanker:   { kind: "flanker",   code: "側襲", name: "側翼獵手",   hp: 90,  armor: 30,  dmg: 13, speedMps: 3.1, range: 35, attackMs: 1200, riot: false, preferredRange: 14, strafeDir: 1,  nextStrafeAt: 0, baseTier: 2, flankSign: 1 },
  medic:     { kind: "medic",     code: "醫護", name: "戰地醫護兵", hp: 85,  armor: 35,  dmg: 9,  speedMps: 2.1, range: 40, attackMs: 1600, riot: false, preferredRange: 22, strafeDir: -1, nextStrafeAt: 0, baseTier: 2, nextHealAt: 0 },
  shield:    { kind: "shield",    code: "盾衛", name: "重裝盾衛",   hp: 120, armor: 85,  dmg: 10, speedMps: 1.7, range: 22, attackMs: 1550, riot: true,  preferredRange: 7,  strafeDir: 1,  nextStrafeAt: 0, baseTier: 3 },
  grenadier: { kind: "grenadier", code: "擲彈", name: "擲彈兵",     hp: 90,  armor: 30,  dmg: 18, speedMps: 1.9, range: 55, attackMs: 2400, riot: false, preferredRange: 30, strafeDir: 1,  nextStrafeAt: 0, baseTier: 3, splashM: 9 },
  sniper:    { kind: "sniper",    code: "狙擊", name: "戰術狙擊手", hp: 78,  armor: 20,  dmg: 22, speedMps: 1.4, range: 110,attackMs: 2600, riot: false, preferredRange: 52, strafeDir: -1, nextStrafeAt: 0, baseTier: 4 },
  commando:  { kind: "commando",  code: "精銳", name: "精銳突擊兵", hp: 110, armor: 55,  dmg: 14, speedMps: 2.6, range: 55, attackMs: 1300, riot: false, preferredRange: 18, strafeDir: -1, nextStrafeAt: 0, baseTier: 4 },
};

// ── 幾何工具：計算多邊形面積 (m²)、點是否在多邊形內、簡化頂點 ──
function makeApproxPoly(lat, lng, rxM, ryM) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const dLat = (Math.sin(a) * ryM) / 111320;
    const dLng = (Math.cos(a) * rxM) / (111320 * Math.cos((lat * Math.PI) / 180));
    pts.push([Number((lat + dLat).toFixed(6)), Number((lng + dLng).toFixed(6))]);
  }
  return pts;
}

function makeBoundsPoly(bounds) {
  if (!bounds) return [];
  const { minlat, maxlat, minlon, maxlon } = bounds;
  return [
    [Number(minlat.toFixed(6)), Number(minlon.toFixed(6))],
    [Number(minlat.toFixed(6)), Number(maxlon.toFixed(6))],
    [Number(maxlat.toFixed(6)), Number(maxlon.toFixed(6))],
    [Number(maxlat.toFixed(6)), Number(minlon.toFixed(6))],
  ];
}

function calcPolygonAreaM2(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  const lat0 = ring[0][0];
  const lng0 = ring[0][1];
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % ring.length];
    const x1 = (p1[1] - lng0) * 111320 * cosLat;
    const y1 = (p1[0] - lat0) * 111320;
    const x2 = (p2[1] - lng0) * 111320 * cosLat;
    const y2 = (p2[0] - lat0) * 111320;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

export function isPointInPolygon(lat, lng, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][0], xi = ring[i][1];
    const yj = ring[j][0], xj = ring[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function simplifyRing(ring, maxPts = 44) {
  if (!Array.isArray(ring) || ring.length <= maxPts) return ring || [];
  const step = Math.ceil(ring.length / maxPts);
  const out = [];
  for (let i = 0; i < ring.length; i += step) out.push(ring[i]);
  return out;
}

function extractElementPolygon(el) {
  let raw = [];
  if (Array.isArray(el.geometry) && el.geometry.length >= 3) {
    raw = el.geometry.map((g) => [Number(g.lat.toFixed(6)), Number(g.lon.toFixed(6))]);
  } else if (Array.isArray(el.members)) {
    const outerWay = el.members.find((m) => m.role === "outer" && Array.isArray(m.geometry) && m.geometry.length >= 3)
      || el.members.find((m) => Array.isArray(m.geometry) && m.geometry.length >= 3);
    if (outerWay) {
      raw = outerWay.geometry.map((g) => [Number(g.lat.toFixed(6)), Number(g.lon.toFixed(6))]);
    }
  }
  return simplifyRing(raw, 44);
}

function pickSouthEntrance(poly, fallbackLat, fallbackLng) {
  if (!Array.isArray(poly) || poly.length < 3) return { lat: fallbackLat, lng: fallbackLng };
  let ent = poly[0];
  for (const pt of poly) {
    if (pt[0] < ent[0]) ent = pt;
  }
  return { lat: ent[0], lng: ent[1] };
}

function mkLargePark(id, name, cLat, cLng, areaHa, rxM, ryM) {
  const poly = makeApproxPoly(cLat, cLng, rxM, ryM);
  const ent = pickSouthEntrance(poly, cLat, cLng);
  return {
    id,
    name,
    category: `大型公園 (${areaHa}公頃·突圍)`,
    lat: ent.lat,
    lng: ent.lng,
    centerLat: cLat,
    centerLng: cLng,
    entrance: ent,
    isLargePark: true,
    areaHa,
    polygon: poly,
    radiusM: Math.round((rxM + ryM) * 0.5),
  };
}

// ── 全台 32 處 >=15 公頃免費大型公園內建清單（超大型平地森林鎖定核心區 380~450m） ──
const FALLBACK_PARKS = [
  // 北部
  mkLargePark("fb_tp_daan",      "大安森林公園",         25.0330, 121.5354, 26,   280, 300),
  mkLargePark("fb_tp_youth",     "青年公園",             25.0226, 121.5034, 25,   260, 290),
  mkLargePark("fb_tp_dajia",     "大佳河濱公園",         25.0736, 121.5361, 42,   380, 260),
  mkLargePark("fb_nt_metro",     "新北大都會公園",       25.0566, 121.4819, 424,  420, 450),
  mkLargePark("fb_nt_sunshine",  "陽光運動公園",         24.9788, 121.5198, 20,   250, 260),
  mkLargePark("fb_ty_hutoushan", "虎頭山公園",           25.0028, 121.3282, 15,   220, 230),
  mkLargePark("fb_hc_green",     "青青草原",             24.7731, 120.9278, 64,   380, 360),
  mkLargePark("fb_hc_park",      "新竹公園",             24.8012, 120.9794, 18,   230, 250),
  // 中部
  mkLargePark("fb_ml_zhunan",    "竹南運動公園",         24.6889, 120.8872, 17,   230, 240),
  mkLargePark("fb_tc_metro",     "臺中都會公園",         24.2036, 120.5988, 88,   400, 420),
  mkLargePark("fb_tc_central",   "臺中中央公園",         24.1872, 120.6540, 67,   300, 440),
  mkLargePark("fb_tc_aofeng",    "鰲峰山運動公園",       24.2673, 120.5839, 60,   360, 380),
  mkLargePark("fb_ch_xizhou",    "溪州公園",             23.8510, 120.5177, 123,  420, 400),
  mkLargePark("fb_yl_expo",      "雲林農博生態園區",     23.7295, 120.4150, 18,   240, 240),
  // 南部
  mkLargePark("fb_cy_beixiang",  "北香湖公園",           23.4945, 120.4314, 25,   280, 280),
  mkLargePark("fb_cy_park",      "嘉義公園",             23.4828, 120.4638, 23,   270, 270),
  mkLargePark("fb_tn_metro",     "臺南都會公園",         22.9347, 120.2261, 66,   380, 400),
  mkLargePark("fb_kh_weiwuying", "衛武營都會公園",       22.6215, 120.3435, 47,   360, 390),
  mkLargePark("fb_kh_metro",     "高雄都會公園",         22.7248, 120.3210, 95,   420, 440),
  mkLargePark("fb_kh_cijin",     "旗津海岸公園",         22.5968, 120.2738, 45,   220, 420),
  mkLargePark("fb_pt_civic",     "屏東縣民公園",         22.6625, 120.4910, 20,   250, 280),
  mkLargePark("fb_pt_linhou",    "林後四林平地森林園區", 22.5175, 120.5930, 1005, 420, 420),
  // 東部與離島
  mkLargePark("fb_il_luodong",   "羅東運動公園",         24.6838, 121.7556, 47,   380, 380),
  mkLargePark("fb_il_yilan",     "宜蘭運動公園",         24.7365, 121.7575, 27,   290, 290),
  mkLargePark("fb_il_dongshan",  "冬山河親水公園",       24.6725, 121.8128, 24,   280, 270),
  mkLargePark("fb_hl_meilun",    "美崙山生態公園",       23.9985, 121.6135, 50,   360, 420),
  mkLargePark("fb_hl_pacific",   "太平洋公園南濱段",     23.9685, 121.6112, 21,   240, 280),
  mkLargePark("fb_hl_zhikaxuan", "知卡宣綠森林親水公園", 23.9522, 121.5841, 18,   220, 260),
  mkLargePark("fb_hl_danong",    "大農大富平地森林園區", 23.6062, 121.4048, 1250, 420, 420),
  mkLargePark("fb_tt_forest",    "臺東森林公園",         22.7652, 121.1583, 280,  400, 400),
  mkLargePark("fb_km_zhongshan", "中山紀念林",           24.4446, 118.3522, 100,  380, 380),
  mkLargePark("fb_ph_lintou",    "林投公園",             23.5625, 119.6562, 20,   250, 260),
];

const TEST_SITE_ID = "__test_site_local__";
const TEST_COOLDOWN_KEY = "ar_test_site_cd_v1";
const TEST_VARIANT_KEY = "ar_test_site_variant_v1";
const OSM_CACHE_KEY = "ar_osm_parks_cache_v8";

let ctx = {
  getState: () => null, now: () => Date.now(), distMeters, offsetLatLng,
  fmtMMSS: (ms) => `${Math.max(0, Math.ceil(ms / 1000))}s`, showToast: () => {},
  onSitesUpdated: () => {}, onSlotUpdated: () => {},
  playTone: null, updateHudDom: null, syncSelf: null, renderSupplyStrip: null,
  onPlayerHit: null, onLootPickup: null, onSellAllLoot: null, onRepairGear: null,
  onTestVehicleFinished: null, onTestVehicleCleared: null,
};

let osmSites = [], militaryZones = [];
let activeAirdrop = null, nextAirdropAtMs = 0, nextCrateEventMs = 0, nextNpcSpawnMs = 0;
let lastOsmFetchMs = 0, lastOsmLat = null, lastOsmLng = null, osmFetching = false, osmStatus = "尚未掃描";
let testSite = null, testVariantId = localStorage.getItem(TEST_VARIANT_KEY) || "tower_normal";
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;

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
  extractionRunId: "",
  extractionNextAmbushAt: 0,
  extractionLastAliveCount: 0,
  extractionZoneTier: 2,
  roadMission: null,
};
let idSeq = 1;
const nextV9Id = (p) => `${p}_${Date.now().toString(36)}_${idSeq++}`;

export function isNpcSafeModeActive() {
  return Boolean(v9Scene.activeNpc || v9Scene.roadMission);
}

export function hasActiveTestVehicle() {
  return v9Scene.vehicles.some((v) => v && v.isTestEntity && v.hp > 0);
}

export function clearTestVehicles() {
  v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v?.isTestEntity);
}

function ensureCraftBags(st) {
  if (!st) return;
  if (!st.craftParts || typeof st.craftParts !== "object") st.craftParts = {};
  if (!st.parts || typeof st.parts !== "object") st.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
  ["t1", "t2", "t3", "t4"].forEach((k) => { st.parts[k] = Math.max(0, Number(st.parts[k] || 0)); });
  if (!st.tierBlueprints || typeof st.tierBlueprints !== "object") {
    st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  }
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => {
    st.tierBlueprints[k] = Math.max(0, Number(st.tierBlueprints[k] || 0));
  });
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
    st.craftParts[pt.id] = (st.craftParts[pt.id] || 0) + 1;
    gained.push(`${pt.icon}[T${pt.tier}]${pt.name?.zh || pt.id}`);
  }
  return gained;
}

function isInTestDungeon(st) {
  return Boolean(st?.inDungeon && st?.dungeon?.site?.isTest);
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
    osmCount: osmSites.length,
    osmStatus,
    hasAirdrop: Boolean(activeAirdrop),
    testEnabled: Boolean(testSite),
    testVariantId,
    nextRotationMs: getNextRotationMs(ctx.now()),
    v9Vehicles: v9Scene.vehicles.filter((v) => v.hp > 0).length,
    v9Npcs: v9Scene.npcs.length,
    v9Crates: v9Scene.crates.filter((c) => !c.opened).length,
    militaryZonesCount: militaryZones.length,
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
      id: TEST_SITE_ID,
      name: "室內測試據點",
      category: "測試場地（無獎勵）",
      lat: pos.lat,
      lng: pos.lng,
      isTest: true,
      forcedVariantId: testVariantId,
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

function loadOsmCache() {
  try {
    const raw = localStorage.getItem(OSM_CACHE_KEY); if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.ts > OSM_CACHE_TTL_MS || !Array.isArray(parsed.sites)) return;
    osmSites = parsed.sites;
    militaryZones = Array.isArray(parsed.militaryZones) ? parsed.militaryZones : [];
    lastOsmFetchMs = parsed.ts; lastOsmLat = parsed.lat; lastOsmLng = parsed.lng;
    const lgCnt = osmSites.filter((s) => s.isLargePark).length;
    osmStatus = `已快取 ${lgCnt} 大型突圍 / ${osmSites.length - lgCnt} 中小型據點`;
  } catch (_) {}
}

function saveOsmCache(lat, lng, sites, milZones) {
  try { localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), lat, lng, sites, militaryZones: milZones })); } catch (_) {}
}

function isNearMilitaryZone(lat, lng) {
  if (!Array.isArray(militaryZones) || militaryZones.length === 0) return false;
  return militaryZones.some((mz) => distMeters(lat, lng, mz.lat, mz.lng) <= MILITARY_EXCLUSION_M);
}

async function fetchOverpassJson(query, timeoutMs = 11000) {
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), timeoutMs);
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: "data=" + encodeURIComponent(query),
        signal: ctrl.signal,
      });
      clearTimeout(tid);
      if (!resp.ok) continue;
      const data = await resp.json();
      if (data && Array.isArray(data.elements)) return data;
    } catch (_) {}
  }
  return null;
}

// ── 第 2 段：僅針對確認 >= 15 公頃的大型公園單獨抓取真實多邊形邊界（輕量不逾時） ──
async function hydrateLargeParkPolygons(largeSites) {
  const targets = (largeSites || []).filter((s) => s.osmType && s.osmId).slice(0, 6);
  if (targets.length === 0) return;
  const wayIds = targets.filter((s) => s.osmType === "way").map((s) => s.osmId);
  const relIds = targets.filter((s) => s.osmType === "relation").map((s) => s.osmId);
  const clauses = [];
  if (wayIds.length) clauses.push(`way(id:${wayIds.join(",")});`);
  if (relIds.length) clauses.push(`relation(id:${relIds.join(",")});`);
  if (!clauses.length) return;

  const q = `[out:json][timeout:10];(${clauses.join("")});out geom;`;
  const data = await fetchOverpassJson(q, 10500);
  if (!data?.elements?.length) return;

  const byKey = new Map();
  data.elements.forEach((el) => byKey.set(`${el.type}_${el.id}`, el));

  for (const site of targets) {
    const el = byKey.get(`${site.osmType}_${site.osmId}`);
    if (!el) continue;
    const poly = extractElementPolygon(el);
    if (poly.length >= 3) {
      const exactM2 = calcPolygonAreaM2(poly);
      const exactHa = exactM2 > 0 ? Number((exactM2 / 10000).toFixed(1)) : site.areaHa;
      const ent = pickSouthEntrance(poly, site.lat, site.lng);
      site.polygon = poly;
      site.entrance = ent;
      site.lat = ent.lat;
      site.lng = ent.lng;
      site.areaHa = Math.max(15, exactHa);
      site.category = `大型公園 (${site.areaHa}公頃·突圍)`;
    }
  }
}

// ── V9.6 雙半徑兩段式掃描：10km 大型公園突圍 + 3km 中小型公園/活動中心（徹底排除球場，合併全台 32 大公園） ──
export async function refreshNearbyParkSites(lat, lng, force = false) {
  if (typeof lat !== "number" || typeof lng !== "number") return getAllDungeonSites();

  const now = Date.now();
  if (!force && osmFetching) return osmSites;
  if (!force && lastOsmLat != null && lastOsmLng != null) {
    if (distMeters(lastOsmLat, lastOsmLng, lat, lng) < OSM_RESCAN_MOVE_M && now - lastOsmFetchMs < OSM_CACHE_TTL_MS) return osmSites;
  }
  osmFetching = true; osmStatus = "掃描 10km 大型公園與 3km 中小型據點…";

  const query = `[out:json][timeout:12];(nwr["leisure"~"park|garden"](around:${SMALL_PARK_SCAN_M},${lat},${lng});nwr["landuse"="recreation_ground"](around:${SMALL_PARK_SCAN_M},${lat},${lng});nwr["amenity"~"community_centre|townhall"](around:2500,${lat},${lng});way["leisure"~"park|garden"](around:${LARGE_PARK_SCAN_M},${lat},${lng});relation["leisure"~"park|garden"](around:${LARGE_PARK_SCAN_M},${lat},${lng});way["landuse"="recreation_ground"](around:${LARGE_PARK_SCAN_M},${lat},${lng});relation["landuse"="recreation_ground"](around:${LARGE_PARK_SCAN_M},${lat},${lng});way["tourism"="theme_park"](around:${LARGE_PARK_SCAN_M},${lat},${lng});nwr["landuse"="military"](around:2500,${lat},${lng});nwr["military"](around:2500,${lat},${lng}););out center bb 240;`;

  const data = await fetchOverpassJson(query, 13000);
  const rawParks = [], rawHalls = [], milList = [];

  if (data?.elements) {
    const seenEl = new Set();
    for (const el of data.elements) {
      const ek = `${el.type}_${el.id}`;
      if (seenEl.has(ek)) continue;
      seenEl.add(ek);

      const tags = el.tags || {};
      const cLat = el.lat ?? el.center?.lat, cLng = el.lon ?? el.center?.lon;
      if (typeof cLat !== "number" || typeof cLng !== "number") continue;
      const rawName = (tags.name || tags["name:zh"] || "").trim();

      if (tags.landuse === "military" || tags.military || MILITARY_RE.test(rawName)) {
        milList.push({ lat: cLat, lng: cLng, name: rawName || "軍事管制區" });
        continue;
      }
      if (tags.boundary === "national_park" || tags.protect_class === "2" || MOUNTAIN_PARK_RE.test(rawName)) {
        continue;
      }

      const amenity = tags.amenity || "";
      const isHall = ["community_centre", "townhall"].includes(amenity) || COMMUNITY_HALL_RE.test(rawName);
      const dPlayer = distMeters(lat, lng, cLat, cLng);

      let areaM2 = 0;
      if (el.bounds) {
        const hM = distMeters(el.bounds.minlat, cLng, el.bounds.maxlat, cLng);
        const wM = distMeters(cLat, el.bounds.minlon, cLat, el.bounds.maxlon);
        areaM2 = Math.max(0, hM * wM * 0.72);
      }
      const areaHa = Number((areaM2 / 10000).toFixed(2));

      if (isHall) {
        if (dPlayer <= 2500) {
          rawHalls.push({
            id: `osm_${ek}`,
            name: rawName || "社區活動中心",
            lat: cLat,
            lng: cLng,
            areaM2: Math.max(areaM2, 2500),
            areaHa: Math.max(areaHa, 0.25),
          });
        }
        continue;
      }

      const isParkTag = tags.leisure === "park" || tags.leisure === "garden"
        || tags.landuse === "recreation_ground" || tags.tourism === "theme_park";
      if (!isParkTag) continue;

      if (dPlayer > SMALL_PARK_SCAN_M && areaHa < 15) continue;
      if (!rawName && areaM2 < 2500) continue;

      rawParks.push({
        id: `osm_${ek}`,
        osmType: el.type,
        osmId: el.id,
        name: rawName || "鄰里公園",
        lat: cLat,
        lng: cLng,
        bounds: el.bounds || null,
        areaM2: areaM2 > 0 ? areaM2 : 9500,
        areaHa: areaM2 > 0 ? areaHa : 0.95,
        dPlayer,
      });
    }
  }

  rawParks.sort((a, b) => b.areaM2 - a.areaM2);
  const acceptedLarge = [];
  const acceptedSmall = [];
  const finalLarge = [];
  const finalSmall = [];

  for (const pk of rawParks) {
    if (pk.areaHa >= 15) {
      const dupLg = acceptedLarge.some((ap) => distMeters(pk.lat, pk.lng, ap.lat, ap.lng) < 350);
      if (dupLg) continue;
      acceptedLarge.push(pk);

      const fallbackPoly = pk.bounds
        ? makeBoundsPoly(pk.bounds)
        : makeApproxPoly(pk.lat, pk.lng, Math.sqrt(pk.areaM2 / Math.PI), Math.sqrt(pk.areaM2 / Math.PI));
      const ent = pickSouthEntrance(fallbackPoly, pk.lat, pk.lng);

      finalLarge.push({
        id: pk.id,
        osmType: pk.osmType,
        osmId: pk.osmId,
        name: pk.name,
        category: `大型公園 (${pk.areaHa}公頃·突圍)`,
        lat: ent.lat,
        lng: ent.lng,
        centerLat: pk.lat,
        centerLng: pk.lng,
        entrance: ent,
        polygon: fallbackPoly,
        areaHa: pk.areaHa,
        isLargePark: true,
        radiusM: Math.round(Math.sqrt(pk.areaM2 / Math.PI)),
      });
    } else {
      const insideLarge = acceptedLarge.some((lg) => distMeters(pk.lat, pk.lng, lg.lat, lg.lng) < Math.max(180, Math.sqrt(lg.areaM2 / Math.PI)));
      const dupSm = acceptedSmall.some((ap) => distMeters(pk.lat, pk.lng, ap.lat, ap.lng) < SMALL_DEDUP_M);
      if (insideLarge || dupSm) continue;
      acceptedSmall.push(pk);

      if (pk.areaHa >= 7) {
        const subR = clamp(Math.round(Math.sqrt((pk.areaM2 * 0.42) / Math.PI)), 50, 120);
        const spanM = clamp(Math.round(Math.sqrt(pk.areaM2) * 0.28), 70, 135);
        const bearBase = (hashSiteSeed(pk.id, 7) % 180);
        const pA = offsetLatLng(pk.lat, pk.lng, spanM, bearBase);
        const pB = offsetLatLng(pk.lat, pk.lng, spanM, normDeg(bearBase + 180));
        finalSmall.push({
          id: `${pk.id}_A`,
          name: `${pk.name}·北區`,
          category: `中型公園 (${pk.areaHa}公頃)`,
          lat: pA.lat,
          lng: pA.lng,
          areaHa: pk.areaHa,
          isLargePark: false,
          isSmall: true,
          radiusM: subR,
        });
        finalSmall.push({
          id: `${pk.id}_B`,
          name: `${pk.name}·南區`,
          category: `中型公園 (${pk.areaHa}公頃)`,
          lat: pB.lat,
          lng: pB.lng,
          areaHa: pk.areaHa,
          isLargePark: false,
          isSmall: true,
          radiusM: subR,
        });
      } else {
        const parkR = clamp(Math.round(Math.sqrt(pk.areaM2 / Math.PI)), 40, 145);
        finalSmall.push({
          id: pk.id,
          name: pk.name,
          category: `小型公園 (${pk.areaHa}公頃)`,
          lat: pk.lat,
          lng: pk.lng,
          areaHa: pk.areaHa,
          isLargePark: false,
          isSmall: true,
          radiusM: parkR,
        });
      }
    }
  }

  for (const h of rawHalls) {
    const nearLarge = finalLarge.some((lg) => distMeters(h.lat, h.lng, lg.centerLat ?? lg.lat, lg.centerLng ?? lg.lng) < Math.max(180, lg.radiusM || 200));
    const nearSmall = finalSmall.some((fs) => distMeters(h.lat, h.lng, fs.lat, fs.lng) < SMALL_DEDUP_M);
    if (nearLarge || nearSmall) continue;
    finalSmall.push({
      id: h.id,
      name: h.name,
      category: "活動中心/聚會所",
      lat: h.lat,
      lng: h.lng,
      areaHa: h.areaHa,
      isLargePark: false,
      isSmall: true,
      radiusM: 55,
    });
  }

  await hydrateLargeParkPolygons(finalLarge);

  // 合併全台 32 處免費大型公園（若 OSM 尚未涵蓋則保留內建邊界）
  for (const fbPk of FALLBACK_PARKS) {
    const exists = finalLarge.some((lg) =>
      distMeters(fbPk.centerLat ?? fbPk.lat, fbPk.centerLng ?? fbPk.lng, lg.centerLat ?? lg.lat, lg.centerLng ?? lg.lng) < 650
    );
    if (!exists) finalLarge.push({ ...fbPk });
  }

  militaryZones = milList;
  finalSmall.sort((a, b) => distMeters(lat, lng, a.lat, a.lng) - distMeters(lat, lng, b.lat, b.lng));
  const combined = [...finalLarge, ...finalSmall.slice(0, 28)];

  osmSites = combined;
  lastOsmFetchMs = Date.now();
  lastOsmLat = lat;
  lastOsmLng = lng;
  osmStatus = data
    ? `已載入 ${finalLarge.length} 大型突圍 / ${Math.min(28, finalSmall.length)} 中小型據點`
    : `掃描逾時·保留 ${finalLarge.length} 處全台大型突圍公園`;
  saveOsmCache(lat, lng, osmSites, militaryZones);

  osmFetching = false;
  ctx.onSitesUpdated?.();
  return osmSites;
}

export function spawnAirdropNow(lat, lng) {
  const now = ctx.now();
  const distM = 35 + Math.random() * 65;
  const pos = offsetLatLng(lat, lng, distM, Math.random() * 360);
  const isHard = Math.random() < 0.45;
  activeAirdrop = {
    id: "airdrop_active",
    name: isHard ? "高價值空投·困難" : "高價值空投·普通",
    category: "街道隨機空投",
    lat: pos.lat,
    lng: pos.lng,
    isAirdrop: true,
    difficulty: isHard ? "hard" : "normal",
    expiresAt: now + AIRDROP_DURATION_MS,
  };
  nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
  ctx.onSitesUpdated?.();
  ctx.showToast(
    isHard
      ? `🟥 緊急高價值空投！困難紅箱已突發降落於 ${Math.round(distM)}m`
      : `📦 高價值空投已突發降落於 ${Math.round(distM)}m！開啟地圖查看`,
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
  if (!nextAirdropAtMs) {
    nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
    return;
  }
  if (now >= nextAirdropAtMs) {
    spawnAirdropNow(lat, lng);
  }
}

function hashSiteSeed(siteId, slotIdx) {
  const str = `${siteId}_${slotIdx}`; let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ── V9.6 每日變動輪替時段（每天偏移 0~230 分鐘，全域公式一致，讓每天開放時段與公園組合都不同） ──
function getDailyRotationInfo(now = ctx.now()) {
  const localMs = now + TZ_OFFSET_MS;
  const dayIdx = Math.floor(localMs / 86400000);
  const dailyOffsetMs = (hashSiteSeed("daily_rot_shift", dayIdx) % 24) * 10 * 60 * 1000;
  const shifted = Math.max(0, localMs - dailyOffsetMs);
  const slotIdx = Math.floor(shifted / ROTATION_MS);
  const remainMs = ROTATION_MS - (shifted % ROTATION_MS);
  return { dayIdx, slotIdx, remainMs };
}

// ── 大型公園突圍 24H 全時段顯示；中小型公園依「日期＋每日變動 4 小時時段」全域一致輪替開放 ──
export function getAllDungeonSites(now = ctx.now()) {
  const base = osmSites.length > 0 ? osmSites : FALLBACK_PARKS;
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const largeOnes = base.filter((s) => s.isLargePark);
  const smallOnes = base.filter((s) => !s.isLargePark);

  let activeSmalls = smallOnes.filter((s) => (hashSiteSeed(`${s.id}_open_${dayIdx}`, slotIdx) % 100) < 65);
  // 若該區真的只有極少據點且剛好全未抽中，依全域固定排序保底至少開 2 個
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

// ── V9.6 難度權重：普通 (60%) > 困難 (30%) > 攻堅地獄 (10%)；大型公園固定 24H 突圍 ──
export function getSiteVariant(site, now = ctx.now()) {
  if (site?.isAirdrop) {
    const diff = site.difficulty === "hard" ? "hard" : "normal";
    return DUNGEON_VARIANTS.find((v) => v.id === `airdrop_${diff}`) || DUNGEON_VARIANTS[5];
  }
  if (site?.isTest && site.forcedVariantId) {
    const found = DUNGEON_VARIANTS.find((v) => v.id === site.forcedVariantId);
    if (found) return found;
  }
  if (site?.isLargePark) {
    return DUNGEON_VARIANTS.find((v) => v.id === "extraction_park") || DUNGEON_VARIANTS[7];
  }
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const roll = hashSiteSeed(`${site?.id || "site"}_var_${dayIdx}`, slotIdx) % 100;
  let vid = "tower_normal";
  if (roll < 32) vid = "tower_normal";      // 32% 訊號塔·普通
  else if (roll < 60) vid = "boss_normal";  // 28% 攻堅·普通
  else if (roll < 76) vid = "tower_hard";   // 16% 訊號塔·困難
  else if (roll < 90) vid = "boss_hard";    // 14% 攻堅·困難
  else vid = "boss_hell";                   // 10% 攻堅·地獄（少數）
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
  if (!site || site.isLargePark) return null; // 大型公園突圍 24H 開放不鎖定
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
    return { ok: false, error: "已於前方生成「AI 道路隨機 NPC 測試事件」，請走近 3m 內對話接取 500~800m 任務！" };
  }

  if (site.isTest) {
    return {
      ok: true,
      runId: `test_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: false,
      consumedKeyId: null,
      prevCooldownUntil: 0,
    };
  }

  // 大型公園突圍：24 小時開放，離公園入口 3m 開啟
  if (site.isLargePark || modeId === "extraction") {
    const entLat = site.entrance?.lat ?? site.lat;
    const entLng = site.entrance?.lng ?? site.lng;
    const dist = distMeters(playerState.lat, playerState.lng, entLat, entLng);
    if (dist > EXTRACTION_ENTRANCE_OPEN_M) {
      return { ok: false, error: `需走近公園入口 ${EXTRACTION_ENTRANCE_OPEN_M}m 內才可開啟突圍（目前 ${dist.toFixed(1)}m）` };
    }
    return {
      ok: true,
      runId: `ext_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: false,
      consumedKeyId: null,
      prevCooldownUntil: 0,
    };
  }

  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_OPEN_M) {
    return { ok: false, error: `需走近至 ${SITE_OPEN_M}m 內才可開啟副本（目前 ${dist.toFixed(1)}m）` };
  }

  if (site.isAirdrop) {
    return {
      ok: true,
      runId: `air_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: false,
      consumedKeyId: null,
      prevCooldownUntil: 0,
    };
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
      return { ok: false, error: `場地已鎖定 4 小時（剩 ${ctx.fmtMMSS(slot.cooldownUntil - now)}）` };
    }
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
  if (!db || !fb?.doc || !fb?.setDoc || !site || site.isTest || site.isAirdrop || site.isLargePark) return;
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

// ── V9.6：中小型公園副本無論成功、失敗或撤退，只要有人進入再出來一律鎖定 4 小時（突圍 24H 除外） ──
export async function releaseSiteSlot(db, fb, site, playerState, cleared, prevCooldownUntil, difficulty, opts = {}) {
  const now = ctx.now();
  if (!site) return;

  const isExtraction = Boolean(site.isLargePark || playerState?.dungeon?.modeId === "extraction");
  if (isExtraction && !cleared) {
    v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isExtractionPatrol);
  }
  if (isExtraction) {
    v9Scene.extractionRunId = "";
    return;
  }

  if (site.isTest) {
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isTestEntity);
    writeTestCooldown(0);
    return;
  }
  if (site.isAirdrop) return;

  const lockUntil = now + SLOT_COOLDOWN_MS;
  slotDocsMap.set(site.id, {
    siteId: site.id,
    status: "cooldown",
    cooldownUntil: lockUntil,
    updatedAt: now,
  });
  ctx.onSitesUpdated?.();

  if (!db || !fb?.doc || !fb?.setDoc) return;
  const ref = fb.doc(db, "dungeon_slots", makeSafeDocId(site.id));
  try {
    await fb.setDoc(ref, {
      siteId: site.id,
      status: "cooldown",
      cooldownUntil: lockUntil,
      clearedRunId: cleared ? (opts.runId || "") : "",
      failedRunId: !cleared ? (opts.runId || "") : "",
      leaderUid: opts.leaderUid || playerState?.uid || "",
      participants: opts.participants || [],
      mobs: [],
      updatedAt: now,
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
      id: site.id,
      name: site.name,
      lat: site.lat,
      lng: site.lng,
      centerLat: site.centerLat ?? site.lat,
      centerLng: site.centerLng ?? site.lng,
      entrance: site.entrance || null,
      polygon: site.polygon || null,
      areaHa: site.areaHa || 0,
      radiusM: site.radiusM || SITE_TRIGGER_M,
      icon: site.isAirdrop ? (variant.difficulty === "hard" ? "🟥" : "📦") : variant.icon,
      label: `${site.name} [${variant.shortTag}]`,
      variantId: variant.id,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status,
      difficulty: variant.difficulty,
      isAirdrop: Boolean(site.isAirdrop),
      isTest: Boolean(site.isTest),
      isSmall: Boolean(site.isSmall),
      isLargePark: Boolean(site.isLargePark),
      expiresAt: site.expiresAt || 0,
      site,
      onClick: () => onSelectSite?.(site),
    };
  });
}

function createMobFromArchetype(kindKey, siteLat, siteLng, tierOffset, teamMult, floor, now, idx = 0) {
  const base = MOB_ARCHETYPES[kindKey] || MOB_ARCHETYPES.grunt;
  const tier = clamp((base.baseTier || 1) + tierOffset, 1, 7);
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[1];
  const dist = clamp(16 + Math.random() * 24, 12, 46);
  const pos = offsetLatLng(siteLat, siteLng, dist, Math.random() * 360);
  const maxHp = Math.round(base.hp * tm.hp * teamMult);
  const maxArmor = Math.round(base.armor * tm.armor * teamMult);
  const id = `mob_${now}_${idx}_${Math.random().toString(36).slice(2, 5)}`;
  return {
    id,
    kind: base.kind,
    code: base.code,
    name: base.name,
    tier,
    appearance: generateAppearanceFromSeed(id),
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
    dmg: Math.round(base.dmg * tm.dmg),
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
  const tier = isHell ? 7 : (isHard ? 6 : 5);
  const pos = offsetLatLng(siteLat, siteLng, 26, Math.random() * 360);
  const baseHp = isHell ? 3200 : (isHard ? 1550 : 900);
  const baseArmor = isHell ? 1100 : (isHard ? 500 : 250);
  const maxHp = Math.round(baseHp * teamMult);
  const maxArmor = Math.round(baseArmor * teamMult);
  return {
    id: `boss_${now}_${Math.random().toString(36).slice(2, 5)}`,
    kind: "boss",
    code: isHell ? "獄王" : "首領",
    name: isHell ? "地獄裝甲首領" : (isHard ? "重裝突擊首領" : "據點指揮官"),
    tier,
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
    dmg: isHell ? 28 : (isHard ? 20 : 14),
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
  const tierOffset = difficulty === "hell" ? 2 : (difficulty === "hard" ? 1 : 0);
  const teamMult = 1 + Math.max(0, teamCount - 1) * 0.45;
  const mobs = [];

  if (modeId === "boss") {
    mobs.push(createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now));
    const guards = difficulty === "hell" ? ["shield", "medic", "sniper", "grenadier"] : ["shield", "grunt", "medic"];
    guards.forEach((k, i) => mobs.push(createMobFromArchetype(k, siteLat, siteLng, tierOffset, teamMult, floor, now, i + 1)));
    return mobs;
  }

  if (modeId === "extraction") {
    const pools = [
      ["grunt", "rusher", "flanker"],
      ["commando", "shield", "medic", "sniper"],
      ["commando", "shield", "grenadier", "sniper"],
    ];
    const pool = pools[(wave - 1) % pools.length];
    v9Scene.extractionZoneTier = clamp(wave + 1, 1, 5);
    pool.forEach((k, i) => mobs.push(createMobFromArchetype(k, siteLat, siteLng, wave - 1, teamMult, floor, now, i)));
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
    mobs.push(createMobFromArchetype(kindKey, siteLat, siteLng, tierOffset + (wave > 1 ? 1 : 0), teamMult, floor, now, i));
  }
  return mobs;
}

export function buildBossSummonMobs(difficulty, bossLat, bossLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const tierOffset = difficulty === "hell" ? 2 : (difficulty === "hard" ? 1 : 0);
  const teamMult = 1 + Math.max(0, teamCount - 1) * 0.35;
  const picks = difficulty === "hell" ? ["rusher", "flanker", "medic"] : ["rusher", "grunt"];
  return picks.map((k, i) => createMobFromArchetype(k, bossLat, bossLng, tierOffset, teamMult, floor, now, 80 + i));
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
  if (!site) {
    mob.lat = nextPos.lat; mob.lng = nextPos.lng;
  } else if (Array.isArray(site.polygon) && site.polygon.length >= 3) {
    if (isPointInPolygon(nextPos.lat, nextPos.lng, site.polygon)) {
      mob.lat = nextPos.lat; mob.lng = nextPos.lng;
    }
  } else {
    const maxR = site.isAirdrop ? AIRDROP_TRIGGER_M : (site.radiusM || SITE_TRIGGER_M);
    if (distMeters(site.lat, site.lng, nextPos.lat, nextPos.lng) <= maxR - 4) {
      mob.lat = nextPos.lat; mob.lng = nextPos.lng;
    }
  }
  mob.dispLat = mob.lat;
  mob.dispLng = mob.lng;
}

export function serializeMobs(mobs) {
  return (mobs || []).filter((m) => m && m.hp > 0).map((m) => ({
    id: m.id, kind: m.kind, code: m.code, name: m.name, tier: m.tier || 1,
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

export function getModeReward(modeId, difficulty, isLeader = true, isTest = false) {
  if (isTest) return { coins: 0, pts: 0, dropMin: 0, dropMax: 0 };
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
// V9.6 T5 裝甲車 / T7 主戰坦克、大型公園突圍與 15 分鐘隨機 NPC 系統
// ==========================================================

export function spawnArmoredVehicle(kind = "apc", playerLat, playerLng, playerHeading = 0, distM = 28, extra = {}) {
  const now = ctx.now();
  const isTank = kind === "tank";
  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  const veh = {
    id: nextV9Id(isTank ? "tank" : "apc"),
    kind: isTank ? "tank" : "apc",
    isTank,
    tier: isTank ? 7 : 5,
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
    hp: isTank ? 1400 : 720,
    maxHp: isTank ? 1400 : 720,
    armor: isTank ? 680 : 320,
    maxArmor: isTank ? 680 : 320,
    dmg: isTank ? 34 : 18,
    range: isTank ? 95 : 75,
    attackMs: isTank ? 5200 : 3400,
    nextAttackAt: now + 3200,
    chargeEndAt: 0,
    recoilUntil: 0,
    rewardCoins: isTank ? 260 : 140,
    rewardPts: isTank ? 30 : 16,
    ...extra,
  };
  v9Scene.vehicles.push(veh);
  v9Scene.active = true;
  ctx.showToast?.(`🚜 警告！[T${veh.tier}] ${veh.name} 已出現在前方 ${Math.round(distM)}m 處！`, 2600);
  return veh;
}

export function spawnLootCrate(lat, lng, tier = 2, label = "", extra = {}) {
  const st = ctx.getState?.();
  if (extra.isTestDrop || isInTestDungeon(st)) return null;
  const crate = {
    id: nextV9Id("crate"),
    lat,
    lng,
    tier: clamp(Math.round(tier), 1, 5),
    label: label || `T${clamp(Math.round(tier), 1, 5)} 戰利品箱`,
    opened: false,
    ...extra,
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

  if (crate.isTestDrop || isInTestDungeon(st)) {
    ctx.playTone?.("loot");
    ctx.showToast?.("🧪 測試模式不發放實際獎勵", 1800);
    return null;
  }

  ensureCraftBags(st);

  if (crate.isRoadQuestItem && v9Scene.roadMission) {
    v9Scene.roadMission.done += 1;
    ctx.playTone?.("loot");
    ctx.showToast?.(`📦 已回收道路委託物資 (${v9Scene.roadMission.done}/${v9Scene.roadMission.goal})`, 2200);
    checkRoadMissionComplete(st);
    return null;
  }

  const tier = clamp(Math.round(crate.tier || 1), 1, 5);
  const loot = rollLootForCrate(tier);
  if (!Array.isArray(st.lootBag)) st.lootBag = [];
  st.lootBag.push(loot);

  const bonusCoins = Math.round(15 * tier);
  st.coins = (st.coins || 0) + bonusCoins;

  const partCount = tier >= 4 ? 3 : 2;
  const minPartTier = tier >= 4 ? tier - 1 : 1;
  const gainedParts = grantRandomCraftParts(st, partCount, tier, minPartTier);
  const tags = [...gainedParts];

  if (tier === 2 && Math.random() < 0.30) { st.tierBlueprints.t1 += 1; tags.push("📜T1藍圖x1"); }
  else if (tier === 3 && Math.random() < 0.40) { st.tierBlueprints.t2 += 1; tags.push("📜T2藍圖x1"); }
  else if (tier === 4) {
    st.tierBlueprints.t3 += 1;
    tags.push("📜T3藍圖x1");
    if (Math.random() < 0.55) { st.techStones = (st.techStones || 0) + 1; tags.push("💎祕石x1"); }
  } else if (tier === 5) {
    const isT5Bp = Math.random() < 0.25;
    if (isT5Bp) { st.tierBlueprints.t5 += 1; tags.push("📜T5珍品藍圖x1"); }
    else { st.tierBlueprints.t4 += 1; tags.push("📜T4藍圖x1"); }
    const stones = Math.random() < 0.40 ? 2 : 1;
    st.techStones = (st.techStones || 0) + stones;
    tags.push(`💎祕石x${stones}`);
  }

  ctx.playTone?.("loot");
  ctx.showToast?.(`📦 獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.join(" ")}`, 3200);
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
        grantRandomCraftParts(st, 5, 5, 3);
        st.techStones = (st.techStones || 0) + 2;
      } else {
        grantRandomCraftParts(st, 4, 4, 2);
        st.techStones = (st.techStones || 0) + 1;
      }
    }

    spawnLootCrate(vehicle.lat, vehicle.lng, vehicle.isTank ? 5 : 4, `${vehicle.name}殘骸箱`, {
      isExtractionDrop: Boolean(vehicle.isExtractionPatrol),
    });

    ctx.showToast?.(
      bountyCleared
        ? `💥 懸賞完成！擊毀${vehicle.name} ＋${totalCoins} 幣 / ＋${totalPts} 分，掉落高階殘骸箱與細項零件！`
        : `💥 擊毀${vehicle.name}！＋${totalCoins} 幣 / ＋${totalPts} 分，已掉落高階殘骸箱與細項零件！`,
      3200
    );
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return { hit: true, armored, effDmg, destroyed: true, rewardCoins: totalCoins, rewardPts: totalPts, bountyCleared };
  }

  return { hit: true, armored, effDmg, destroyed: false };
}

function buildNoCrossRoadRoute(startLat, startLng, baseHeading, side, totalDistM, shape) {
  const turnSign = side === "right" ? 90 : -90;
  const legs = shape === "L" ? 2 : (shape === "U" ? 3 : 4);
  const segLen = Math.round(totalDistM / legs);
  const waypoints = [];
  let curLat = startLat;
  let curLng = startLng;
  let curBear = normDeg(baseHeading);

  for (let i = 0; i < legs; i++) {
    const nextP = offsetLatLng(curLat, curLng, segLen, curBear);
    waypoints.push({ lat: nextP.lat, lng: nextP.lng, segLen, bear: curBear });
    curLat = nextP.lat;
    curLng = nextP.lng;
    curBear = normDeg(curBear + turnSign);
  }
  return waypoints;
}

export function spawnRoadNpcEvent(playerLat, playerLng, playerHeading = 0, forceTest = false) {
  if (!forceTest && isNearMilitaryZone(playerLat, playerLng)) {
    return null;
  }

  const now = ctx.now();
  const side = Math.random() < 0.5 ? "right" : "left";
  const sideLabel = side === "right" ? "右側人行道（僅右轉不跨路口）" : "左側人行道（僅左轉不跨路口）";
  const sideOffsetBear = normDeg(playerHeading + (side === "right" ? 40 : -40));
  const distM = forceTest ? 2.5 : (NPC_SPAWN_MIN_M + Math.random() * (NPC_SPAWN_MAX_M - NPC_SPAWN_MIN_M));
  const npcPos = offsetLatLng(playerLat, playerLng, distM, sideOffsetBear);

  if (!forceTest && isNearMilitaryZone(npcPos.lat, npcPos.lng)) {
    return null;
  }

  const shapes = ["L", "U", "O"];
  const shape = shapes[Math.floor(Math.random() * shapes.length)];
  const shapeLabel = shape === "L" ? "L字形" : (shape === "U" ? "ㄇ字形" : "口字形");
  const totalDistM = Math.round(500 + Math.random() * 300);
  const taskType = Math.random() < 0.5 ? "collect" : "eliminate";
  const npcId = nextV9Id("road_npc");
  const roadNames = ["街頭線人「阿凱」", "流浪快遞員「小梅」", "前線偵察兵「老周」", "民間搜救員「阿傑」"];
  const npcName = roadNames[Math.floor(Math.random() * roadNames.length)];

  const npc = {
    id: npcId,
    role: "road_npc",
    name: npcName,
    roleTag: "道路隨機委託",
    appearance: generateAppearanceFromSeed(npcId),
    lat: npcPos.lat,
    lng: npcPos.lng,
    facing: normDeg(playerHeading + 180),
    completed: false,
    expiresAt: now + NPC_LIFETIME_MS,
    roadMeta: { side, sideLabel, shape, shapeLabel, totalDistM, taskType },
    greeting: taskType === "collect"
      ? `特勤！沿著${sideLabel}走完 ${totalDistM}m 的${shapeLabel}路線，幫我回收沿途遺落的 3 個物資箱（全程免跨路口、任務期間 PvP 免傷），報酬少不了你！`
      : `特勤！這條${sideLabel}上有敵軍游擊小隊出沒。沿著 ${totalDistM}m 的${shapeLabel}路線清剿 3 名路上敵人（全程免跨路口、任務期間 PvP 免傷），立刻結算賞金！`,
    options: [
      { label: `🚶 接取 ${totalDistM}m ${shapeLabel}道路委託 (+140幣 / +25分)`, action: "start_road_mission" },
      { label: "✖ 暫不接取", action: "close" },
    ],
  };

  v9Scene.npcs.push(npc);
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`🚶 雷達偵測到道路 NPC【${npc.name}】(${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

function startRoadMissionFromNpc(npc, st) {
  const m = npc.roadMeta;
  if (!m || !st) return;
  const waypoints = buildNoCrossRoadRoute(st.lat, st.lng, st.heading || 0, m.side, m.totalDistM, m.shape);
  v9Scene.roadMission = {
    id: nextV9Id("rm"),
    npcId: npc.id,
    side: m.side,
    shape: m.shape,
    shapeLabel: m.shapeLabel,
    totalDistM: m.totalDistM,
    walkedM: 0,
    lastLat: st.lat,
    lastLng: st.lng,
    waypoints,
    wpIdx: 0,
    taskType: m.taskType,
    goal: 3,
    done: 0,
    rewardCoins: 140,
    rewardPts: 25,
  };
  npc.completed = true;
  spawnNextRoadMissionTarget(st, v9Scene.roadMission);
  ctx.showToast?.(`🚶 道路委託啟動！沿${m.sideLabel}走 ${m.totalDistM}m（任務期間 PvP 保護，不可互射）`, 2800);
  ctx.syncSelf?.(true);
}

function spawnNextRoadMissionTarget(st, rm) {
  if (!rm || rm.done >= rm.goal) return;
  const wp = rm.waypoints[Math.min(rm.wpIdx, rm.waypoints.length - 1)];
  const bear = wp ? wp.bear : (st.heading || 0);
  const pos = offsetLatLng(st.lat, st.lng, 22 + Math.random() * 18, bear);
  if (rm.taskType === "collect") {
    spawnLootCrate(pos.lat, pos.lng, 2, "道路委託物資箱", { isRoadQuestItem: true });
  } else {
    const mob = createMobFromArchetype(Math.random() < 0.5 ? "grunt" : "flanker", pos.lat, pos.lng, 1, 1.0, st.floor || 1, ctx.now(), rm.done);
    mob.isRoadQuestMob = true;
    mob.name = "道路游擊兵";
    st.dungeonEnemies.push(mob);
  }
}

function checkRoadMissionComplete(st) {
  const rm = v9Scene.roadMission;
  if (!rm || !st) return;
  if (rm.done >= rm.goal) {
    ensureCraftBags(st);
    st.coins = (st.coins || 0) + rm.rewardCoins;
    st.points = (st.points || 0) + rm.rewardPts;
    const gained = grantRandomCraftParts(st, 2, 3, 1);
    ctx.playTone?.("loot");
    ctx.showToast?.(`🎉 道路 NPC 委託完成！獲得 ＋${rm.rewardCoins} 幣 / ＋${rm.rewardPts} 分 / ${gained.join(" ")}`, 3200);
    v9Scene.roadMission = null;
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
  } else {
    rm.wpIdx = Math.min(rm.waypoints.length - 1, rm.wpIdx + 1);
    spawnNextRoadMissionTarget(st, rm);
  }
}

// ── 大型公園突圍即時推進（依公園真實多邊形邊界判定超界） ──
function stepExtractionParkMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "extraction") return;
  const dg = state.dungeon;
  const isTest = Boolean(dg.site?.isTest);

  if (v9Scene.extractionRunId !== dg.runId) {
    v9Scene.extractionRunId = dg.runId;
    const protMs = isTest ? 6000 : SPAWN_PROTECTION_MS;
    v9Scene.extractionNextAmbushAt = now + protMs + (isTest ? 3000 : 10000);
    v9Scene.extractionLastAliveCount = state.dungeonEnemies.filter((m) => m.hp > 0).length;
    state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + protMs);
    ctx.showToast?.(
      isTest
        ? "🧪 測試大型公園突圍！6 秒後將刷出裝甲車／坦克巡邏隊（無獎勵與箱子）"
        : "🌲 進入大型公園突圍！30 秒強制自動保護啟動，依公園真實邊界自由探索",
      3000
    );
  }

  if (!isTest) {
    const hasPoly = Array.isArray(dg.site?.polygon) && dg.site.polygon.length >= 3;
    const entLat = dg.site?.entrance?.lat ?? dg.site.lat;
    const entLng = dg.site?.entrance?.lng ?? dg.site.lng;
    const nearEntrance = distMeters(state.lat, state.lng, entLat, entLng) <= 15;
    const outside = hasPoly
      ? (!isPointInPolygon(state.lat, state.lng, dg.site.polygon) && !nearEntrance)
      : (distMeters(state.lat, state.lng, dg.site.centerLat ?? dg.site.lat, dg.site.centerLng ?? dg.site.lng) > (dg.site?.radiusM || EXTRACTION_PARK_RADIUS_M));

    if (outside) {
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
  if (v9Scene.extractionLastAliveCount > 0 && aliveMobs === 0) {
    if (isTest) {
      ctx.showToast?.("🧪 測試區域敵軍已肅清（測試模式不生成寶箱）", 2000);
    } else {
      const tier = clamp(v9Scene.extractionZoneTier + (Math.random() < 0.35 ? 1 : 0), 1, 5);
      const pos = offsetLatLng(state.lat, state.lng, 8, state.heading || 0);
      spawnLootCrate(pos.lat, pos.lng, tier, `突圍清區寶箱 T${tier}`, { isExtractionDrop: true });
      ctx.showToast?.(`📦 區域敵軍已肅清！前方生成 T${tier} 突圍寶箱`, 2400);
    }
  }
  v9Scene.extractionLastAliveCount = aliveMobs;

  if (now >= (state.forcedShieldUntil || 0) && now >= v9Scene.extractionNextAmbushAt) {
    v9Scene.extractionNextAmbushAt = now + (isTest ? 20000 : 28000) + Math.random() * 15000;
    const roll = Math.random();
    if (roll < 0.35 && v9Scene.vehicles.length < 1) {
      spawnArmoredVehicle("tank", state.lat, state.lng, state.heading || 0, 32, { isExtractionPatrol: true, isTestEntity: isTest });
    } else if (roll < 0.72 && v9Scene.vehicles.length < 1) {
      spawnArmoredVehicle("apc", state.lat, state.lng, state.heading || 0, 26, { isExtractionPatrol: true, isTestEntity: isTest });
    } else if (aliveMobs < 4) {
      const adds = ["commando", "flanker"].map((k, i) => createMobFromArchetype(k, state.lat, state.lng, 2, 1.0, state.floor || 1, now, 200 + i));
      state.dungeonEnemies.push(...adds);
      ctx.showToast?.("⚠️ 公園巡邏小部隊發起突襲！", 2200);
    }
  }
}

function stepRandomFieldEvents(state, now) {
  v9Scene.npcs = v9Scene.npcs.filter((n) => {
    if (!n) return false;
    if (v9Scene.activeNpc && v9Scene.activeNpc.id === n.id) return true;
    return !n.expiresAt || now < n.expiresAt;
  });

  if (state.inDungeon) return;

  const rm = v9Scene.roadMission;
  if (rm) {
    const stepM = distMeters(rm.lastLat, rm.lastLng, state.lat, state.lng);
    if (stepM >= 2 && stepM <= 40) {
      rm.walkedM += stepM;
      rm.lastLat = state.lat;
      rm.lastLng = state.lng;
    }
    if (rm.taskType === "eliminate") {
      const killedIdx = state.dungeonEnemies.findIndex((m) => m.isRoadQuestMob && m.hp <= 0);
      if (killedIdx >= 0) {
        state.dungeonEnemies.splice(killedIdx, 1);
        rm.done += 1;
        ctx.showToast?.(`🎯 已擊殺道路游擊兵 (${rm.done}/${rm.goal})`, 2000);
        checkRoadMissionComplete(state);
      }
    }
  }

  if (!nextNpcSpawnMs) {
    nextNpcSpawnMs = now + 45 * 1000;
  } else if (now >= nextNpcSpawnMs && v9Scene.npcs.length < NPC_MAX_ACTIVE) {
    nextNpcSpawnMs = now + NPC_SPAWN_MIN_INTERVAL_MS + Math.random() * (NPC_SPAWN_MAX_INTERVAL_MS - NPC_SPAWN_MIN_INTERVAL_MS);
    if (Math.random() < 0.55) {
      spawnRoadNpcEvent(state.lat, state.lng, Math.random() * 360, false);
    } else {
      const roles = ["merchant", "wounded_pmc", "intel_officer", "engineer"];
      const pick = roles[Math.floor(Math.random() * roles.length)];
      spawnNPCByRole(pick, state.lat, state.lng, Math.random() * 360, false);
    }
  }

  // V9.6：路上隨機寶箱僅生成 T1 ~ T3（絕不隨機生成 T4/T5）
  if (!nextCrateEventMs) {
    nextCrateEventMs = now + 60 * 1000;
    return;
  }
  if (now < nextCrateEventMs) return;
  nextCrateEventMs = now + FIELD_CRATE_INTERVAL_MS;

  const unopenedCrates = v9Scene.crates.filter((c) => !c.opened && !c.isRoadQuestItem);
  if (unopenedCrates.length < 2) {
    const pos = offsetLatLng(state.lat, state.lng, 22 + Math.random() * 40, Math.random() * 360);
    const r = Math.random();
    const tier = r < 0.50 ? 1 : (r < 0.85 ? 2 : 3);
    spawnLootCrate(pos.lat, pos.lng, tier);
  }
}

export function stepV9Scene(state, now = ctx.now(), dt = 0.05) {
  if (!state || !state.inGame) return;

  stepExtractionParkMode(state, now);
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

    if (playerAlive && !state.shieldOn && !state.vehicleShieldOn && now >= (state.forcedShieldUntil || 0) && dist <= (veh.range || 80)) {
      if (veh.chargeEndAt && now >= veh.chargeEndAt) {
        veh.chargeEndAt = 0;
        veh.recoilUntil = now + 260;
        veh.nextAttackAt = now + (veh.attackMs || 3800);
        ctx.playTone?.("cannon");
        ctx.onPlayerHit?.(veh.dmg || 20, veh.name || "裝甲載具", "torso", {
          isExplosive: Boolean(veh.isTank),
          isPve: true,
          fromTestVehicle: Boolean(veh.isTestEntity),
        });
      } else if (!veh.chargeEndAt && now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 22) {
        veh.chargeEndAt = now + (veh.isTank ? 1600 : 1100);
      }
    } else if (veh.chargeEndAt) {
      veh.chargeEndAt = 0;
    }
  }
}

export function spawnNPCByRole(role, playerLat, playerLng, playerHeading = 0, forceClose = true) {
  if (role === "road_npc") {
    return spawnRoadNpcEvent(playerLat, playerLng, playerHeading, forceClose);
  }
  const now = ctx.now();
  const evt = EVENT_SCHEDULES.find((e) => e.role === role) || EVENT_SCHEDULES[0];
  const distM = forceClose ? 2.5 : (NPC_SPAWN_MIN_M + Math.random() * (NPC_SPAWN_MAX_M - NPC_SPAWN_MIN_M));
  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  if (!forceClose && isNearMilitaryZone(pos.lat, pos.lng)) return null;

  const id = nextV9Id("npc");
  const npc = {
    id,
    eventId: evt.id,
    role: evt.role,
    name: evt.name,
    roleTag: evt.roleTag,
    appearance: generateAppearanceFromSeed(id),
    greeting: evt.greeting,
    options: evt.options,
    lat: pos.lat,
    lng: pos.lng,
    facing: normDeg(playerHeading + 180),
    expiresAt: now + NPC_LIFETIME_MS,
    completed: false,
  };
  v9Scene.npcs.push(npc);
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`💬 雷達偵測到 ${npc.name} (${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

function executeNpcOption(npc, opt) {
  const st = ctx.getState?.();
  if (!st || !opt) return;

  if (opt.action === "close") {
    closeNPCDialog();
    return;
  }

  if (opt.action === "start_road_mission") {
    if (npc.completed) {
      ctx.showToast?.("此道路委託已經接取過了！", 1500);
      closeNPCDialog();
      return;
    }
    startRoadMissionFromNpc(npc, st);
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
    ctx.showToast?.(`💰 已高價出售 ${bag.length} 件戰利品！獲得 ＋${earned} 戰爭信用`, 2400);
    ctx.onSellAllLoot?.(earned, bag.length);
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    closeNPCDialog();
    return;
  }

  if (opt.action === "buy_supply") {
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 85);
    if (!st.devTestMode && (st.coins || 0) < cost) {
      ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600);
      return;
    }
    if (!st.devTestMode) st.coins -= cost;
    st.inv = st.inv || {};
    st.inv[opt.itemId] = (st.inv[opt.itemId] || 0) + 1;
    ctx.playTone?.("hit");
    ctx.showToast?.(`✅ 交易完成！已放入戰術用品（${st.devTestMode ? "測試免費" : `剩餘 ${st.coins} 幣`}）`, 1800);
    ctx.renderSupplyStrip?.();
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return;
  }

  if (opt.action === "heal_wounded") {
    const reqId = opt.costItem || "med";
    if (!st.devTestMode && Number(st.inv?.[reqId] || 0) <= 0) {
      ctx.showToast?.("💉 背包沒有恢復針劑，請先至商店購買", 1800);
      return;
    }
    if (npc.completed) {
      ctx.showToast?.("這名特勤已經接受過救治了！", 1500);
      closeNPCDialog();
      return;
    }
    if (!st.devTestMode) st.inv[reqId] -= 1;
    st.coins = (st.coins || 0) + 120;
    st.points = (st.points || 0) + 15;
    npc.completed = true;
    const cratePos = offsetLatLng(npc.lat, npc.lng, 2.5, st.heading || 0);
    spawnLootCrate(cratePos.lat, cratePos.lng, 5, "灰狼的機密珍品箱");
    ctx.playTone?.("loot");
    ctx.showToast?.("💉 救援成功！獲得 ＋120 幣 / ＋15 分，身旁出現 T5 珍品箱！", 2800);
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
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 60);
    if (!st.devTestMode && (st.coins || 0) < cost) {
      ctx.showToast?.(`🪙 戰爭信用不足（需要 ${cost} 幣）`, 1600);
      return;
    }
    if (!st.devTestMode) st.coins -= cost;
    st.armorHp = st.maxArmorHp || 200;
    if (st.hasRiotShield || st.devTestMode) {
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
  const st = ctx.getState?.();
  const now = ctx.now();
  // V9.6：剛結束 PvP/PvE 戰鬥且仍在自動保護鎖定冷卻內，禁止與 NPC 對話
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
  ctx.syncSelf?.(true);
}

export function closeNPCDialog() {
  const box = document.getElementById("npc-dialog-box");
  if (box) box.classList.add("hidden");
  v9Scene.activeNpc = null;
  ctx.syncSelf?.(true);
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
  v9Scene.extractionRunId = "";
  v9Scene.roadMission = null;
}

export function getV9SceneEntities() {
  return v9Scene;
}
