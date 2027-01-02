// ==========================================================
// GLOBAL AR HUNT V11.5 - 遊戲幣經濟、分類整理商店、防毒濾毒罐、初高階鑰匙、積分造型商店、復活針與交易所模組 (shop.js)
// 1. 全版本對齊 V11.5，全面以像素圖示 (px:* / pxIconHtml) 取代 Emoji，所有 Toast 提示維持純文字
// 2. 新增平價戰術補給「防毒濾毒罐 (gasFilter，40 幣 · 0.15 kg · 配額上限 4 顆)」，支援商店購買、負重計算與快捷更換濾毒罐動作
// 3. 依 V11.5 規則移除廢棄之看廣告復活常數 (AD_REVIVE_DAILY_MAX) 與相關計數，保留 10 秒標準復活與副本戰敗 30% 純幣回收機制
// 4. 完整保留 5 類單排橫向滑動商店分類、初高階鑰匙、積分造型、復活針、技術祕石、防爆盾、勳章被動與雲端交易所／月度續獎池
// ==========================================================
import { $, escHtml } from "./utils.js?v=12.0";
import { renderSkinShop } from "./skin_ui.js?v=12.0";
import { getEquippedSkinMeta } from "./skins_data.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { PC_VEHICLE_CATALOG } from "./pc_controls.js?v=12.0";

export const STARTER_COINS = 500;
export const DAILY_SIGNIN_COIN = 500;
export const MEDKIT_COIN_REWARD = 10;
export const MEDKIT_COIN_DAILY_MAX = 10;
export const HELL_KEY_DAILY_MAX = 2;
export const KILL_COIN_REWARD = 30;
export const PVP_DAILY_POINTS_CAP = 3000;
export const ADRENALINE_DURATION_MS = 30 * 1000;
export const ADRENALINE_COOLDOWN_MS = 15 * 1000;
export const SEDATIVE_DURATION_MS = 45 * 1000;
export const AP_AMMO_DURATION_MS = 30 * 1000;
export const RIOT_SHIELD_PTS_COST = 250;
export const TECH_STONE_PTS_COST = 30;
export const GUILD_HEART_PTS_COST = 3000;
export const OLD_REVIVE_TICKET_PTS_PRICE = 100;
export const REVIVE_SYRINGE_PTS_COST = 5;
export const REVIVE_SYRINGE_DAILY_MAX = 5;
export const REVIVE_SYRINGE_BAG_STACK = 10;
export const REVIVE_SYRINGE_QUOTA_MAX = 5;
export const REVIVE_SYRINGE_COOLDOWN_MS = 3 * 60 * 1000;
export const GAS_FILTER_QUOTA_MAX = 4;
export const RIOT_BROKEN_RESET_MS = 5 * 60 * 1000;
export const QUICK_THROWABLE_MAX = 6;
export const HONOR_TO_COINS_RATE = 10;
export const LOTTERY_TICKET_PRICE = 100;
export const EXCHANGE_TAX_RATE = 0.10;

const GUEST_STARTER_KEY = "ar_guest_starter_claimed_v1";
const LOCAL_EXCHANGE_KEY = "ar_local_exchange_v115";
const LOCAL_LOTTERY_KEY = "ar_local_lottery_pool_v115";

const LOOT_TIER_STYLE = {
  1: { color: "#d1d5db", label: "普通" },
  2: { color: "#4ade80", label: "精良" },
  3: { color: "#60a5fa", label: "軍規" },
  4: { color: "#c084fc", label: "機密" },
  5: { color: "#fbbf24", label: "珍品" },
};

const BP_BASE_COINS = { t1: 80, t2: 180, t3: 360, t4: 750, t5: 1500 };

const AMMO_ICON_KEY = {
  "9mm": "ammo_9mm",
  "556": "ammo_556",
  "762": "ammo_762",
  "12g": "ammo_12g",
  "338": "ammo_338",
  "40mm": "ammo_40mm",
  autocannon: "ammo_40mm",
  rocket: "rocket",
};

function iconKey(raw, fallback = "box") {
  const s = String(raw || "").trim();
  if (s.startsWith("px:")) return s.slice(3) || fallback;
  if (/^[a-z0-9_]+$/i.test(s)) return s;
  return fallback;
}

export const JUNK_LOOT_POOL = [
  { id: "junk_scrap_metal",   kind: "junk", tier: 1, icon: "px:part",  name: "生鏽廢鐵片",   sellCoins: 15, weight: 0.25 },
  { id: "junk_broken_radio",  kind: "junk", tier: 1, icon: "px:radio", name: "損壞對講機",   sellCoins: 22, weight: 0.30 },
  { id: "junk_empty_shell",   kind: "junk", tier: 1, icon: "px:shell", name: "空彈殼袋",     sellCoins: 18, weight: 0.20 },
  { id: "junk_cracked_optic", kind: "junk", tier: 2, icon: "px:optic", name: "裂鏡瞄具殘件", sellCoins: 38, weight: 0.22 },
  { id: "junk_copper_coil",   kind: "junk", tier: 2, icon: "px:bolt",  name: "廢棄銅線圈",   sellCoins: 45, weight: 0.35 },
  { id: "junk_burnt_board",   kind: "junk", tier: 2, icon: "px:chip",  name: "燒毀軍用主板", sellCoins: 55, weight: 0.18 },
];

export const AMMO_UNIT_WEIGHT = {
  "9mm": 0.012,
  "556": 0.015,
  "762": 0.022,
  "12g": 0.045,
  "338": 0.040,
  "40mm": 0.25,
  autocannon: 0.055,
  rocket: 1.40,
};

export const SUPPLY_UNIT_WEIGHT = {
  plate: 1.20,
  med: 0.15,
  sedative: 0.12,
  apAmmo: 0.55,
  adrA: 0.15,
  adrB: 0.15,
  adrC: 0.15,
  gasFilter: 0.15,
  reviveSyringe: 0,
  dungeonKey: 0.05,
  hellKey: 0.08,
  frag: 0.42,
  flash: 0.35,
  smoke: 0.38,
};

export const BAG_TIERS = [
  { tier: 1, name: "無背包（戰術腰包）", maxWeight: 35, price: 0,    desc: "基礎出勤負重上限 35 kg（已擁有槍械與配件不計重）" },
  { tier: 2, name: "I 級輕型突擊包",     maxWeight: 45, price: 350,  desc: "擴充至 45 kg，減緩高負重晃動" },
  { tier: 3, name: "II 級野戰行軍包",    maxWeight: 60, price: 800,  desc: "擴充至 60 kg，適合大型公園突圍搜刮" },
  { tier: 4, name: "III 級特勤重裝背囊",  maxWeight: 70, price: 1500, desc: "頂級 70 kg，滿載高階戰利品與副本零件" },
];

export const THROWABLE_SHOP_ITEMS = [
  { id: "frag",  name: "破片手榴彈", icon: "px:frag",  weight: 0.42, maxStack: 15, price: 60, cdMs: 0, desc: "0.42 kg/顆（上限 15）· 落彈 2s 引爆；PvP 顯示實體彈、滿血滿甲不單顆致命" },
  { id: "flash", name: "戰術閃光彈", icon: "px:flash", weight: 0.35, maxStack: 15, price: 45, cdMs: 0, desc: "0.35 kg/顆（上限 15）· 落彈 2s 引爆，直視強化致盲與耳鳴" },
  { id: "smoke", name: "戰術煙霧彈", icon: "px:smoke", weight: 0.38, maxStack: 15, price: 45, cdMs: 0, desc: "0.38 kg/顆（上限 15）· 落彈 2s 釋放濃煙持續 15 秒" },
];

export const AMMO_SHOP_ITEMS = [
  { id: "9mm",        name: "9mm 戰術彈匣 (+60發)",       weight: 0.72, price: 60,  rounds: 60, maxStack: 360, desc: "手槍與衝鋒槍（上限 360 發）" },
  { id: "556",        name: "5.56mm NATO 彈匣 (+60發)",    weight: 0.90, price: 90,  rounds: 60, maxStack: 360, desc: "突擊步槍與輕機槍（上限 360 發）" },
  { id: "762",        name: "7.62mm 穿甲彈匣 (+40發)",    weight: 0.88, price: 120, rounds: 40, maxStack: 240, desc: "戰鬥步槍／狙擊槍／載具同軸與車頂機槍（上限 240 發）" },
  { id: "12g",        name: "12G 霰彈彈藥 (+24發)",       weight: 1.08, price: 85,  rounds: 24, maxStack: 120, desc: "霰彈槍（上限 120 發）" },
  { id: "338",        name: ".338 狙擊彈匣 (+20發)",      weight: 0.80, price: 160, rounds: 20, maxStack: 100, desc: "重型狙擊槍，高穿甲（上限 100 發）" },
  { id: "40mm",       name: "40mm 榴彈發射器彈藥 (+3發)", weight: 0.75, price: 140, rounds: 3,  maxStack: 18,  desc: "40mm 榴彈發射器（上限 18 發）" },
  { id: "autocannon", name: "車載機砲穿甲彈箱 (+60發)",   weight: 1.65, price: 190, rounds: 60, maxStack: 360, desc: "專供步戰車 30mm／裝甲車 20mm／無人戰車／直升機機鼻機砲（上限 360 發）" },
  { id: "rocket",     name: "高爆反裝甲砲彈／火箭 (+1發)", weight: 1.40, price: 180, rounds: 1,  maxStack: 8,   desc: "反裝甲火箭筒、坦克 120mm 主砲、步戰車飛彈與直升機火箭巢（上限 8 發）" },
];

export const SHOP_ITEMS = [
  { id: "plate",         shopCat: "supply", name: "抗彈板",       shortName: "抗彈板",   icon: "px:plate",          dot: "cyan",   price: 80,  cdMs: 0,                          sub: "+100衣甲",   desc: "修補防彈衣護值 +100（1.20 kg/片 · 0 秒冷卻）", inQuickBar: true,  isAdrenaline: false },
  { id: "med",           shopCat: "supply", name: "恢復針劑",     shortName: "急救針",   icon: "px:med",            dot: "green",  price: 80,  cdMs: 3 * 1000,                   sub: "+30%血",     desc: "立即回復 +30 HP（0.15 kg/支 · 冷卻 3s）", inQuickBar: true,  isAdrenaline: false },
  { id: "gasFilter",     shopCat: "supply", name: "防毒濾毒罐",   shortName: "濾毒罐",   icon: "px:gas_filter",     dot: "green",  price: 40,  cdMs: 2 * 1000,                   sub: "濾毒100%",   desc: "更換防毒面具濾毒罐並回滿 100%（0.15 kg/顆 · 喪屍感染區必備）", inQuickBar: true, isAdrenaline: false },
  { id: "sedative",      shopCat: "supply", name: "神經鎮靜劑",   shortName: "鎮靜劑",   icon: "px:sedative",       dot: "cyan",   price: 120, cdMs: 15 * 1000, durMs: SEDATIVE_DURATION_MS, sub: "穩槍45s", desc: "45 秒內槍身晃動減半（×0.5）· 冷卻 15s", inQuickBar: true, isAdrenaline: false },
  { id: "apAmmo",        shopCat: "supply", name: "穿甲彈匣",     shortName: "穿甲彈",   icon: "px:ap_ammo",        dot: "red",    price: 150, cdMs: 15 * 1000, durMs: AP_AMMO_DURATION_MS,  sub: "破甲+50%", desc: "30 秒內對護甲與裝甲車傷害 +50% · 冷卻 15s", inQuickBar: true, isAdrenaline: false },
  { id: "adrA",          shopCat: "supply", name: "腎上腺素 A 型", shortName: "腎上腺A", buffLabel: "A型", icon: "px:adr_a", dot: "red",    price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "目標+30%", desc: "目標框與命中判定放大 30% · 持續 30s / 冷卻 15s", inQuickBar: true, isAdrenaline: true },
  { id: "adrB",          shopCat: "supply", name: "腎上腺素 B 型", shortName: "腎上腺B", buffLabel: "B型", icon: "px:adr_b", dot: "yellow", price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "換彈-30%", desc: "換彈速度加快 30%（時間 ×0.7）· 持續 30s / 冷卻 15s", inQuickBar: true, isAdrenaline: true },
  { id: "adrC",          shopCat: "supply", name: "腎上腺素 C 型", shortName: "腎上腺C", buffLabel: "C型", icon: "px:adr_c", dot: "blue",   price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "散射-30%", desc: "減少子彈散射 30%（散佈 ×0.7）· 持續 30s / 冷卻 15s", inQuickBar: true, isAdrenaline: true },
  { id: "reviveSyringe", shopCat: "supply", name: "復活針",       shortName: "復活針",   icon: "px:revive_syringe", dot: "gold",   price: REVIVE_SYRINGE_PTS_COST, currency: "honor", noDrop: true, boughtWithHonor: true, cdMs: REVIVE_SYRINGE_COOLDOWN_MS, sub: "副本救援", desc: "所有副本內皆可救援任意倒地玩家 · 冷卻 3 分鐘 · 0 kg", inQuickBar: true, isAdrenaline: false, hideInCoinShop: true },
  { id: "dungeonKey",    shopCat: "keys",   name: "初階鑰匙",     shortName: "初階鑰匙", icon: "px:key",            dot: "gold",   price: 150, cdMs: 0, sub: "初階免等", desc: "跳過【訊號塔／攻堅普困／12H 隨機喪屍】冷卻（組隊須冷卻中成員每人持有）", inQuickBar: false, isAdrenaline: false },
  { id: "hellKey",       shopCat: "keys",   name: "高階鑰匙",     shortName: "高階鑰匙", icon: "px:hell_key",       dot: "red",    price: 400, cdMs: 0, dailyLimit: HELL_KEY_DAILY_MAX, dailyKey: "hellKeyBought", sub: "高階免等", desc: `跳過【地獄難度／大型公園突圍／固定喪屍清剿】冷卻（每日限購 ${HELL_KEY_DAILY_MAX} 支；組隊須每人持有）`, inQuickBar: false, isAdrenaline: false },
];

export const QUICK_SUPPLY_ITEMS = SHOP_ITEMS.filter((it) => it.inQuickBar);

let deps = null;
let shopUiBound = false;
let currentTab = "coins";
let currentCoinCat = "all"; // "all" | "supply" | "throw" | "keys" | "ammo"
let exchangeListings = [];
let lotteryPoolState = { month: "", coinsPool: 0, ticketHolders: [], winners: [] };
let unsubExchange = null;
let unsubLottery = null;
let exchangeBusy = false;
const claimingSoldIds = new Set();

const nowMs = () => (deps?.now ? deps.now() : Date.now());

function isShopModalVisible() {
  const m = $("modal-shop");
  return Boolean(m && !m.classList.contains("hidden"));
}

function isShopInputFocused() {
  const m = $("modal-shop");
  const act = typeof document !== "undefined" ? document.activeElement : null;
  return Boolean(m && act && m.contains(act) && /^(INPUT|TEXTAREA|SELECT)$/i.test(act.tagName));
}

function isTradeBlockedInDungeon(st) {
  if (st?.inDungeon || st?.customRoomId) {
    deps?.showToast?.("副本、突圍與對戰房進行中嚴禁購買或販售物品，請先撤離或離房！", 2000);
    return true;
  }
  return false;
}

export function isNoDropHonorItem(it) {
  if (!it) return false;
  if (typeof it === "string") {
    return it === "reviveSyringe" || it === "techStones" || it === "riotShield";
  }
  if (it.noDrop || it.boughtWithHonor || it.currency === "honor") return true;
  if (it.id === "reviveSyringe" || it.kind === "skin") return true;
  return false;
}

export function refundLegacyReviveTickets(st, silent = false) {
  if (!st || typeof st !== "object") return 0;
  const legacyCount = Math.max(0, Math.floor(Number(st.revives || 0)));
  if (legacyCount <= 0) return 0;
  const refundPts = legacyCount * OLD_REVIVE_TICKET_PTS_PRICE;
  st.revives = 0;
  if (!st.devTestMode) {
    st.points = Math.max(0, Number(st.points || 0)) + refundPts;
  }
  deps?.captureAcLedger?.();
  const noteEl = $("shop-revive-refund-note");
  if (noteEl) {
    noteEl.innerHTML = `${pxIconHtml("coin", 13)} 已將下架的 ${legacyCount} 張舊復活卷 1:1 折現退還 +${refundPts} 榮譽幣`;
    noteEl.classList.remove("hidden");
  }
  if (!silent) {
    deps?.showToast?.(`舊復活卷已下架：${legacyCount} 張已 1:1 退還 +${refundPts} 榮譽幣`, 2600);
  }
  return refundPts;
}

function isProtectedWearableLoot(it) {
  if (!it) return true;
  if (it.kind === "apparel" || it.kind === "bag" || it.kind === "vest") return true;
  if (it.slot && ["head", "shirt", "vest", "pants", "shoes", "bag"].includes(it.slot)) return true;
  return false;
}

export function getTodayKey(ts = nowMs()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function getMonthKey(ts = nowMs()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function createDefaultInv() {
  return {
    plate: 0, med: 0, gasFilter: 0, sedative: 0, apAmmo: 0,
    adrA: 0, adrB: 0, adrC: 0,
    reviveSyringe: 0,
    dungeonKey: 0, hellKey: 0,
    frag: 0, flash: 0, smoke: 0,
  };
}

export function createDefaultQuickSupplies() {
  return {
    med: 0, plate: 0, gasFilter: 0, sedative: 0, apAmmo: 0,
    adrA: 0, adrB: 0, adrC: 0,
    reviveSyringe: 0,
  };
}

export function normalizeQuickSupplies(raw) {
  const base = createDefaultQuickSupplies();
  if (!raw || typeof raw !== "object") return base;
  Object.keys(base).forEach((k) => {
    const val = Math.max(0, Math.floor(Number(raw[k] || 0)));
    if (k === "reviveSyringe") base[k] = Math.min(REVIVE_SYRINGE_QUOTA_MAX, val);
    else if (k === "gasFilter") base[k] = Math.min(GAS_FILTER_QUOTA_MAX, val);
    else base[k] = val;
  });
  return base;
}

export function createDefaultCd() {
  return { plate: 0, med: 0, gasFilter: 0, sedative: 0, apAmmo: 0, adrA: 0, adrB: 0, adrC: 0, reviveSyringe: 0 };
}

export function normalizeInv(raw) {
  const base = createDefaultInv();
  if (!raw || typeof raw !== "object") return base;
  Object.keys(base).forEach((k) => { base[k] = Math.max(0, Number(raw[k] || 0)); });
  return base;
}

export function ensureDailyReset(state) {
  const today = getTodayKey();
  if (!state.daily || state.daily.date !== today) {
    state.daily = {
      date: today,
      signedIn: false,
      medCoinCount: 0,
      hellKeyBought: 0,
      skirmishCount: 0,
      zombieCount: 0,
      pvpKillPoints: 0,
      reviveSyringeBought: 0,
    };
  } else {
    if (typeof state.daily.medCoinCount !== "number") state.daily.medCoinCount = 0;
    if (typeof state.daily.hellKeyBought !== "number") state.daily.hellKeyBought = 0;
    if (typeof state.daily.skirmishCount !== "number") state.daily.skirmishCount = 0;
    if (typeof state.daily.zombieCount !== "number") state.daily.zombieCount = 0;
    if (typeof state.daily.pvpKillPoints !== "number") state.daily.pvpKillPoints = 0;
    if (typeof state.daily.reviveSyringeBought !== "number") state.daily.reviveSyringeBought = 0;
  }
  return state.daily;
}

export function refillReviveSyringeFromBag(st, amount = REVIVE_SYRINGE_QUOTA_MAX) {
  if (!st) return 0;
  st.inv = st.inv || createDefaultInv();
  st.quickSupplies = st.quickSupplies || createDefaultQuickSupplies();
  const curQ = Math.max(0, Math.floor(Number(st.quickSupplies.reviveSyringe || 0)));
  const bagCnt = Math.max(0, Math.floor(Number(st.inv.reviveSyringe || 0)));
  const need = Math.max(0, REVIVE_SYRINGE_QUOTA_MAX - curQ);
  const move = Math.min(need, bagCnt, Math.max(1, Math.floor(Number(amount) || need)));
  if (move <= 0) return 0;
  st.inv.reviveSyringe = bagCnt - move;
  st.quickSupplies.reviveSyringe = curQ + move;
  return move;
}

export function getActiveAdrenaline(state, now = nowMs()) {
  if (!state.activeBuff) return null;
  if (now >= state.activeBuff.endAt) {
    state.activeBuff = null;
    return null;
  }
  return state.activeBuff.id;
}

export function getBagMeta(tier = 1) {
  return BAG_TIERS.find((b) => b.tier === tier) || BAG_TIERS[0];
}

// ── 純重量負重計算：套用勳章負重上限加成（復活針重量嚴格為 0 kg） ──
export function getLootBagSummary(state) {
  const bag = Array.isArray(state?.lootBag) ? state.lootBag : [];
  let totalCoins = 0;
  let totalWeight = 0;
  let lootCount = 0;

  bag.forEach((it) => {
    const qty = Math.max(1, Number(it?.count || 1));
    const itemW = typeof it?.weight === "number" ? it.weight : 0.25;
    totalWeight += itemW * qty;
    if (!isProtectedWearableLoot(it)) {
      lootCount += qty;
      totalCoins += Number(it?.sellCoins || 25) * qty;
    }
  });

  if (state?.inv && typeof state.inv === "object") {
    Object.keys(state.inv).forEach((k) => {
      const cnt = Math.max(0, Number(state.inv[k] || 0));
      if (cnt > 0) {
        const dbW = (typeof window !== "undefined") ? window.ItemDB?.getItemUnitWeight?.("inv", k) : undefined;
        const uw = typeof SUPPLY_UNIT_WEIGHT[k] === "number"
          ? SUPPLY_UNIT_WEIGHT[k]
          : (typeof dbW === "number" ? dbW : 0.15);
        if (uw > 0) totalWeight += cnt * uw;
      }
    });
  }
  if (state?.quickThrowables && typeof state.quickThrowables === "object") {
    ["frag", "flash", "smoke"].forEach((k) => {
      const cnt = Math.max(0, Number(state.quickThrowables[k] || 0));
      const uw = typeof SUPPLY_UNIT_WEIGHT[k] === "number" ? SUPPLY_UNIT_WEIGHT[k] : 0.4;
      if (cnt > 0 && uw > 0) totalWeight += cnt * uw;
    });
  }
  if (state?.quickSupplies && typeof state.quickSupplies === "object") {
    ["plate", "med", "gasFilter", "sedative", "apAmmo", "adrA", "adrB", "adrC", "reviveSyringe"].forEach((k) => {
      const cnt = Math.max(0, Number(state.quickSupplies[k] || 0));
      const uw = typeof SUPPLY_UNIT_WEIGHT[k] === "number" ? SUPPLY_UNIT_WEIGHT[k] : 0.15;
      if (cnt > 0 && uw > 0) totalWeight += cnt * uw;
    });
  }
  if (state?.craftParts && typeof state.craftParts === "object") {
    Object.keys(state.craftParts).forEach((pid) => {
      const cnt = Math.max(0, Number(state.craftParts[pid] || 0));
      if (cnt > 0) {
        const meta = typeof window !== "undefined" ? window.ItemDB?.getCraftPart?.(pid) : null;
        totalWeight += cnt * Number(meta?.weight || 0.15);
      }
    });
  }
  if (state?.tierBlueprints && typeof state.tierBlueprints === "object") {
    Object.keys(state.tierBlueprints).forEach((k) => {
      const cnt = Math.max(0, Number(state.tierBlueprints[k] || 0));
      if (cnt > 0) totalWeight += cnt * 0.05;
    });
  }
  if ((state?.brokenBlueprints || 0) > 0) totalWeight += Number(state.brokenBlueprints) * 0.03;
  if ((state?.techStones || 0) > 0) totalWeight += Number(state.techStones) * 0.20;
  if ((state?.revives || 0) > 0) totalWeight += Number(state.revives) * 0.02;
  if (state?.ammoReserve && typeof state.ammoReserve === "object") {
    Object.keys(state.ammoReserve).forEach((k) => {
      const rounds = Math.max(0, Number(state.ammoReserve[k] || 0));
      if (rounds > 0) totalWeight += rounds * (AMMO_UNIT_WEIGHT[k] || 0.02);
    });
  }
  if ((state?.rockets || 0) > 0) totalWeight += Math.min(20, state.rockets) * AMMO_UNIT_WEIGHT.rocket;

  const bagMeta = getBagMeta(state?.bagTier || 1);
  const medalWtBonus = Math.max(0, Number(state?.medalPerks?.bagWeightBonus || 0));
  const maxWeight = Math.max(bagMeta.maxWeight, Number(state?.maxBagWeight || bagMeta.maxWeight)) + medalWtBonus;
  const pct = Math.round((totalWeight / Math.max(1, maxWeight)) * 100);
  return {
    tier: bagMeta.tier,
    bagName: bagMeta.name,
    count: lootCount,
    totalCoins: Math.round(totalCoins),
    totalWeight: Number(totalWeight.toFixed(2)),
    maxWeight,
    pct,
    overweight: pct >= 75,
  };
}

export function sellAllLootInShop(bonusMult = 1) {
  if (!deps) return 0;
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return 0;
  const bag = Array.isArray(st?.lootBag) ? st.lootBag : [];
  const sellable = bag.filter((it) => !isProtectedWearableLoot(it));
  if (sellable.length === 0) {
    deps.showToast("背包內目前沒有可變現的戰利品或雜物", 1500);
    return 0;
  }
  const skinBonus = Number(getEquippedSkinMeta(st)?.perk?.coinBonus || 0);
  const effMult = bonusMult * (1 + skinBonus);
  const baseCoins = sellable.reduce((s, it) => s + Number(it?.sellCoins || 25) * Math.max(1, Number(it?.count || 1)), 0);
  const earned = Math.round(baseCoins * effMult);
  const count = sellable.reduce((s, it) => s + Math.max(1, Number(it?.count || 1)), 0);
  st.lootBag = bag.filter((it) => isProtectedWearableLoot(it));
  if (!st.devTestMode) st.coins = (st.coins || 0) + earned;
  deps.captureAcLedger?.();
  deps.playTone?.("loot");
  const bonusTag = skinBonus > 0 ? `（含造型 +${Math.round(skinBonus * 100)}%）` : "";
  deps.showToast(`已出售 ${count} 件戰利品／雜物！${st.devTestMode ? "（測試模式無限信用）" : `獲得 ＋${earned} 戰爭信用${bonusTag}`}`, 2000);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return earned;
}

function buyReviveSyringe() {
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return;
  const daily = ensureDailyReset(st);
  st.inv = st.inv || createDefaultInv();
  st.quickSupplies = st.quickSupplies || createDefaultQuickSupplies();

  const boughtToday = Math.max(0, Number(daily.reviveSyringeBought || 0));
  if (!st.devTestMode && boughtToday >= REVIVE_SYRINGE_DAILY_MAX) {
    deps.showToast(`復活針今日已達限購上限 (${REVIVE_SYRINGE_DAILY_MAX}/${REVIVE_SYRINGE_DAILY_MAX})，明日重置`, 1800);
    return;
  }
  if (!st.devTestMode) {
    if ((st.points || 0) < REVIVE_SYRINGE_PTS_COST) {
      deps.showToast(`積分不足（需要 ${REVIVE_SYRINGE_PTS_COST} 分）`, 1400);
      return;
    }
    st.points -= REVIVE_SYRINGE_PTS_COST;
    daily.reviveSyringeBought = boughtToday + 1;
  }

  st.inv.reviveSyringe = (st.inv.reviveSyringe || 0) + 1;
  if ((st.quickSupplies.reviveSyringe || 0) < REVIVE_SYRINGE_QUOTA_MAX) {
    refillReviveSyringeFromBag(st, 1);
  }
  deps.captureAcLedger?.();
  deps.playTone?.("hit");
  deps.showToast(
    `已購入復活針 x1（配額 ${st.quickSupplies.reviveSyringe}/${REVIVE_SYRINGE_QUOTA_MAX} · 包包 ${st.inv.reviveSyringe} · 0kg）`,
    1800
  );
  renderShopModal();
  renderSupplyStrip();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

function buyThrowableItem(tItem) {
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return;
  st.inv = st.inv || createDefaultInv();
  const maxStack = tItem.maxStack || 15;
  if (!st.devTestMode && (st.inv[tItem.id] || 0) >= maxStack) {
    deps.showToast(`${tItem.name} 背包堆疊已達上限 (${maxStack} 顆)`, 1600);
    return;
  }
  if (!st.devTestMode) {
    if ((st.coins || 0) < tItem.price) {
      deps.showToast(`戰爭信用不足（需要 ${tItem.price} 幣）`, 1400);
      return;
    }
    st.coins -= tItem.price;
  }
  st.inv[tItem.id] = (st.inv[tItem.id] || 0) + 1;
  deps.captureAcLedger?.();
  deps.playTone?.("hit");
  deps.showToast(`已取得 ${tItem.name} x1（背包持有 ${st.inv[tItem.id]}/${maxStack}${st.devTestMode ? " · 測試免費" : ""}）`, 1700);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

function buyAmmoPack(ammoItem) {
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return;
  const curCnt = ammoItem.id === "rocket" ? Number(st.rockets || 0) : Number(st.ammoReserve?.[ammoItem.id] || 0);
  const maxStack = ammoItem.maxStack || 360;
  if (!st.devTestMode && curCnt >= maxStack) {
    deps.showToast(`${ammoItem.name} 已達堆疊上限 (${maxStack} 發)`, 1600);
    return;
  }
  if (!st.devTestMode) {
    if ((st.coins || 0) < ammoItem.price) {
      deps.showToast(`戰爭信用不足（需要 ${ammoItem.price} 幣）`, 1400);
      return;
    }
    st.coins -= ammoItem.price;
  }
  if (ammoItem.id === "rocket") {
    st.rockets = Math.min(maxStack, (st.rockets || 0) + ammoItem.rounds);
  } else {
    st.ammoReserve = st.ammoReserve || {};
    st.ammoReserve[ammoItem.id] = Math.min(maxStack, (st.ammoReserve[ammoItem.id] || 0) + ammoItem.rounds);
  }
  deps.captureAcLedger?.();
  deps.playTone?.("hit");
  deps.showToast(`已取得 ${ammoItem.name}${st.devTestMode ? "（測試免費）" : ""}`, 1500);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

async function buyMonthlyLotteryTicket() {
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return;
  const monthKey = getMonthKey();
  if (st.lotteryTicketMonth === monthKey) {
    deps.showToast(`本月 (${monthKey}) 已購買過續獎池彩券（每人每月限購 1 張）`, 1800);
    return;
  }
  if (st.devTestMode) {
    st.lotteryTicketMonth = monthKey;
    deps.playTone?.("loot");
    deps.showToast(`測試模式已體驗領取 ${monthKey} 彩券（不計入正式獎池）`, 2200);
    renderShopModal();
    deps.updateHudDom?.();
    return;
  }
  if ((st.coins || 0) < LOTTERY_TICKET_PRICE) {
    deps.showToast(`戰爭信用不足（需要 ${LOTTERY_TICKET_PRICE} 幣）`, 1400);
    return;
  }
  st.coins -= LOTTERY_TICKET_PRICE;
  st.lotteryTicketMonth = monthKey;
  deps.captureAcLedger?.();
  await addLotteryPoolTicketAndCoins(monthKey, st.uid, st.codename, LOTTERY_TICKET_PRICE);
  deps.playTone?.("loot");
  deps.showToast(`已購入 ${monthKey} 月度續獎池彩券！（0 kg；月底抽出 3 名平分獎池）`, 2600);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

// ==========================================================
// V11.5 交易所與月度續獎池（支援 Firestore 雲端同步＋賣家安全自助領款＋本機備援）
// ==========================================================
function loadLocalExchangeState() {
  try {
    const raw = localStorage.getItem(LOCAL_EXCHANGE_KEY);
    if (raw) exchangeListings = JSON.parse(raw) || [];
  } catch (_) { exchangeListings = []; }
  try {
    const m = getMonthKey();
    const rawP = localStorage.getItem(LOCAL_LOTTERY_KEY);
    const parsed = rawP ? JSON.parse(rawP) : null;
    if (parsed && parsed.month === m) lotteryPoolState = parsed;
    else lotteryPoolState = { month: m, coinsPool: 0, ticketHolders: [], winners: [] };
  } catch (_) {}
}

function saveLocalExchangeState() {
  try { localStorage.setItem(LOCAL_EXCHANGE_KEY, JSON.stringify(exchangeListings.slice(0, 60))); } catch (_) {}
  try { localStorage.setItem(LOCAL_LOTTERY_KEY, JSON.stringify(lotteryPoolState)); } catch (_) {}
}

async function addLotteryPoolTicketAndCoins(monthKey, uid, codename, addCoins = 0) {
  if (lotteryPoolState.month !== monthKey) {
    lotteryPoolState = { month: monthKey, coinsPool: 0, ticketHolders: [], winners: [] };
  }
  lotteryPoolState.coinsPool = Math.max(0, Number(lotteryPoolState.coinsPool || 0)) + Math.max(0, Math.round(addCoins));
  if (uid && !lotteryPoolState.ticketHolders.some((h) => h.uid === uid)) {
    lotteryPoolState.ticketHolders.push({ uid, codename: codename || "特勤" });
  }
  saveLocalExchangeState();

  const db = deps?.getDb?.();
  const fb = deps?.getFb?.();
  if (db && fb?.doc && fb?.setDoc) {
    try {
      await fb.setDoc(fb.doc(db, "lottery_pool", monthKey), {
        month: monthKey,
        coinsPool: lotteryPoolState.coinsPool,
        ticketHolders: lotteryPoolState.ticketHolders.slice(0, 500),
        updatedAt: nowMs(),
      }, { merge: true });
    } catch (_) {}
  }
}

// ── 賣家端安全領取已成交但尚未入帳的交易所款項（由賣家自己寫入 players/{uid}，符合 Firestore 規則） ──
async function claimSoldExchangePayouts(db, fb, soldList) {
  const st = deps?.getState?.();
  if (!st || !st.uid || st.devTestMode || !db || !fb?.doc || !fb?.setDoc) return;
  if (!Array.isArray(soldList) || soldList.length === 0) return;

  for (const ls of soldList) {
    if (!ls?.id || ls.sellerUid !== st.uid || ls.status !== "sold" || ls.sellerPaid === true) continue;
    if (claimingSoldIds.has(ls.id)) continue;
    claimingSoldIds.add(ls.id);
    try {
      await fb.setDoc(fb.doc(db, "exchange_listings", ls.id), {
        sellerPaid: true,
        sellerPaidAt: nowMs(),
      }, { merge: true });

      const isHonor = ls.currency === "honor";
      const sellerNet = Math.max(1, Math.floor(Number(ls.price || 0) * (1 - EXCHANGE_TAX_RATE)));
      if (isHonor) {
        st.points = Math.max(0, Number(st.points || 0)) + sellerNet;
      } else {
        st.coins = Math.max(0, Number(st.coins || 0)) + sellerNet;
      }
      deps.captureAcLedger?.();
      deps.playTone?.("loot");
      deps.showToast?.(
        `交易所售出【${ls.name || "物品"}】！實得 ＋${sellerNet} ${isHonor ? "榮譽幣" : "戰爭信用"}（已自動入帳）`,
        2800
      );
      deps.updateHudDom?.();
      deps.syncSelf?.(true);
    } catch (_) {
      claimingSoldIds.delete(ls.id);
    }
  }
}

let lastSellerPayoutCheckMs = 0;
let lastLotteryFetchMs = 0;

async function fetchLotteryPoolOnce(db, fb, force = false) {
  if (!db || !fb?.doc || !fb?.getDoc) return;
  const now = nowMs();
  if (!force && now - lastLotteryFetchMs < 20000) return;
  lastLotteryFetchMs = now;
  const mKey = getMonthKey(now);
  try {
    const snap = await fb.getDoc(fb.doc(db, "lottery_pool", mKey));
    if (snap?.exists?.()) {
      const d = snap.data() || {};
      lotteryPoolState = {
        month: mKey,
        coinsPool: Number(d.coinsPool || 0),
        ticketHolders: Array.isArray(d.ticketHolders) ? d.ticketHolders : [],
        winners: Array.isArray(d.winners) ? d.winners : [],
      };
      if (!isShopModalVisible()) return;
      if (currentTab === "exchange") {
        if (isShopInputFocused()) {
          const pc = $("ex-pool-coins");
          const ph = $("ex-pool-holders");
          if (pc) pc.textContent = String(lotteryPoolState.coinsPool || 0);
          if (ph) ph.textContent = `(${lotteryPoolState.ticketHolders.length} 人參與)`;
        } else {
          renderExchangePanel();
        }
      } else if (currentTab === "coins") {
        renderShopModal();
      }
    }
  } catch (_) {}
}

async function checkSellerPayoutsOnce(db, fb, force = false) {
  const myUid = deps?.getState?.()?.uid || "";
  if (!db || !fb?.collection || !fb?.getDocs || !fb?.query || !fb?.where || !myUid) return;
  const now = nowMs();
  if (!force && now - lastSellerPayoutCheckMs < 30000) return;
  lastSellerPayoutCheckMs = now;
  try {
    const qMine = fb.query(fb.collection(db, "exchange_listings"), fb.where("sellerUid", "==", myUid));
    const snap = await fb.getDocs(qMine);
    const unpaidSoldMine = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d && d.status === "sold" && d.sellerUid === myUid && d.sellerPaid !== true) {
        unpaidSoldMine.push({ id: docSnap.id, ...d });
      }
    });
    if (unpaidSoldMine.length > 0) {
      await claimSoldExchangePayouts(db, fb, unpaidSoldMine);
    }
  } catch (_) {}
}

export function attachExchangeListeners(db, fb) {
  loadLocalExchangeState();
  if (!db || !fb?.collection) return;
  fetchLotteryPoolOnce(db, fb, false);
  checkSellerPayoutsOnce(db, fb, false);

  if (unsubExchange || !fb?.onSnapshot) return;
  try {
    const openRef = (fb.query && fb.where)
      ? fb.query(fb.collection(db, "exchange_listings"), fb.where("status", "==", "open"))
      : fb.collection(db, "exchange_listings");
    unsubExchange = fb.onSnapshot(openRef, (snap) => {
      const list = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d && d.status === "open") {
          list.push({ id: docSnap.id, ...d });
        }
      });
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      exchangeListings = list;

      if (isShopModalVisible() && currentTab === "exchange") {
        if (isShopInputFocused()) {
          renderExchangeListOnly();
        } else {
          renderExchangePanel();
        }
      }
    }, () => {});
  } catch (_) {}
}

export function detachExchangeListeners() {
  if (unsubExchange) { try { unsubExchange(); } catch (_) {} unsubExchange = null; }
  if (unsubLottery) { try { unsubLottery(); } catch (_) {} unsubLottery = null; }
}

function getSellableItemsForExchange(st) {
  const out = [];
  const cp = st.craftParts || {};
  const allParts = (typeof window !== "undefined" && Array.isArray(window.CRAFT_PARTS_DATA)) ? window.CRAFT_PARTS_DATA : [];
  allParts.forEach((pt) => {
    const cnt = Math.max(0, Number(cp[pt.id] || 0));
    if (cnt > 0) {
      out.push({
        key: `cp:${pt.id}`, itemKind: "craftPart", itemId: pt.id, tier: pt.tier,
        icon: pt.icon || "px:part", name: pt.name?.zh || pt.id, count: cnt,
        baseCoins: pt.baseCoins, allowHonor: Boolean(pt.honorTrade || pt.tier >= 4),
      });
    }
  });
  const tb = st.tierBlueprints || {};
  ["t1", "t2", "t3", "t4", "t5"].forEach((k, idx) => {
    const cnt = Math.max(0, Number(tb[k] || 0));
    if (cnt > 0) {
      const tier = idx + 1;
      out.push({
        key: `bp:${k}`, itemKind: "blueprint", itemId: k, tier,
        icon: "px:blueprint", name: `T${tier} 武器藍圖`, count: cnt,
        baseCoins: BP_BASE_COINS[k] || 100, allowHonor: tier >= 4,
      });
    }
  });
  (st.lootBag || []).forEach((lt, idx) => {
    if (lt.kind === "raidWeapon" || lt.kind === "raidMod" || isProtectedWearableLoot(lt)) return;
    out.push({
      key: `loot:${idx}`, itemKind: "loot", itemId: String(idx), tier: Number(lt.tier || 1),
      icon: lt.icon || "px:box", name: lt.name || "戰利品", count: Math.max(1, Number(lt.count || 1)),
      baseCoins: Math.max(20, Number(lt.sellCoins || 25)), allowHonor: Number(lt.tier || 1) >= 4, raw: lt,
    });
  });
  return out;
}

async function listItemOnExchange(selItem, currency, rawPrice) {
  const st = deps.getState();
  if (!selItem || exchangeBusy || isTradeBlockedInDungeon(st)) return;
  if (st.devTestMode) {
    deps.showToast("測試者模式關閉後再上架正式交易所，以免影響正式經濟", 2000);
    return;
  }
  const isHonor = currency === "honor" && selItem.allowHonor;
  const baseVal = isHonor
    ? Math.max(1, Math.round(selItem.baseCoins / HONOR_TO_COINS_RATE))
    : Math.max(5, Math.round(selItem.baseCoins));
  const minP = Math.max(1, Math.round(baseVal * 0.8));
  const maxP = Math.max(minP, Math.round(baseVal * 1.2));
  const price = Math.round(Number(rawPrice) || baseVal);

  if (price < minP || price > maxP) {
    deps.showToast(`定價須介於基準價 ±20%（${minP} ~ ${maxP} ${isHonor ? "榮譽幣" : "戰爭信用"}）`, 2200);
    return;
  }

  exchangeBusy = true;
  try {
    if (selItem.itemKind === "craftPart") {
      if ((st.craftParts?.[selItem.itemId] || 0) <= 0) return;
      st.craftParts[selItem.itemId] -= 1;
    } else if (selItem.itemKind === "blueprint") {
      if ((st.tierBlueprints?.[selItem.itemId] || 0) <= 0) return;
      st.tierBlueprints[selItem.itemId] -= 1;
    } else if (selItem.itemKind === "loot") {
      const idx = Number(selItem.itemId);
      const entry = st.lootBag?.[idx];
      if (!entry) return;
      if ((entry.count || 1) > 1) entry.count -= 1;
      else st.lootBag.splice(idx, 1);
    }

    const listing = {
      id: `ex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sellerUid: st.uid, sellerName: st.codename || "特勤",
      itemKind: selItem.itemKind, itemId: selItem.itemId, tier: selItem.tier,
      icon: selItem.icon, name: selItem.name,
      raw: selItem.raw ? { ...selItem.raw, count: 1 } : null,
      currency: isHonor ? "honor" : "coins", price, status: "open", sellerPaid: false, createdAt: nowMs(),
    };

    const db = deps?.getDb?.();
    const fb = deps?.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      try { await fb.setDoc(fb.doc(db, "exchange_listings", listing.id), listing); }
      catch (_) { exchangeListings.unshift(listing); saveLocalExchangeState(); }
    } else {
      exchangeListings.unshift(listing);
      saveLocalExchangeState();
    }

    deps.captureAcLedger?.();
    deps.playTone?.("hit");
    deps.showToast(`已上架【${listing.name}】售價 ${price} ${isHonor ? "榮譽幣" : "戰爭信用"}（成交實得 90%）`, 2200);
    renderExchangePanel();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
  } finally {
    exchangeBusy = false;
  }
}

async function buyExchangeListing(listing) {
  const st = deps.getState();
  if (!listing || listing.status !== "open" || exchangeBusy || isTradeBlockedInDungeon(st)) return;
  const isHonor = listing.currency === "honor";

  if (listing.sellerUid === st.uid) {
    await cancelExchangeListing(listing);
    return;
  }
  if (st.devTestMode) {
    deps.showToast("請先關閉測試者模式再向其他玩家交易", 1800);
    return;
  }

  if (isHonor) {
    if ((st.points || 0) < listing.price) { deps.showToast(`榮譽幣不足（需要 ${listing.price} 榮譽幣）`, 1600); return; }
  } else {
    if ((st.coins || 0) < listing.price) { deps.showToast(`戰爭信用不足（需要 ${listing.price} 幣）`, 1600); return; }
  }

  exchangeBusy = true;
  try {
    const db = deps?.getDb?.();
    const fb = deps?.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      const ref = fb.doc(db, "exchange_listings", listing.id);
      if (fb.getDoc) {
        try {
          const fresh = await fb.getDoc(ref);
          if (!fresh.exists() || fresh.data()?.status !== "open") {
            exchangeListings = exchangeListings.filter((x) => x.id !== listing.id);
            deps.showToast("此商品剛剛已被其他玩家買走或下架", 1800);
            renderExchangePanel();
            return;
          }
        } catch (_) {}
      }
      try {
        await fb.setDoc(ref, {
          status: "sold",
          buyerUid: st.uid,
          soldAt: nowMs(),
          sellerPaid: false,
        }, { merge: true });
      } catch (_) {
        deps.showToast("購買失敗：商品可能已被搶購或雲端權限不足", 2000);
        return;
      }
    } else {
      exchangeListings = exchangeListings.filter((x) => x.id !== listing.id);
      saveLocalExchangeState();
    }

    if (isHonor) st.points -= listing.price;
    else st.coins -= listing.price;

    if (listing.itemKind === "craftPart") {
      st.craftParts = st.craftParts || {};
      st.craftParts[listing.itemId] = (st.craftParts[listing.itemId] || 0) + 1;
    } else if (listing.itemKind === "blueprint") {
      st.tierBlueprints = st.tierBlueprints || { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
      st.tierBlueprints[listing.itemId] = (st.tierBlueprints[listing.itemId] || 0) + 1;
    } else if (listing.itemKind === "loot") {
      st.lootBag = st.lootBag || [];
      const baseLoot = listing.raw
        ? { ...listing.raw }
        : { id: listing.itemId, tier: listing.tier, name: listing.name, sellCoins: listing.price, weight: 0.3, count: 1 };
      if (isHonor) { baseLoot.boughtWithHonor = true; baseLoot.noDrop = true; }
      st.lootBag.push(baseLoot);
    }

    exchangeListings = exchangeListings.filter((x) => x.id !== listing.id);
    const sellerNet = Math.max(1, Math.floor(listing.price * (1 - EXCHANGE_TAX_RATE)));
    const taxRaw = Math.max(1, listing.price - sellerNet);
    const taxToPoolCoins = isHonor ? taxRaw * HONOR_TO_COINS_RATE : taxRaw;
    await addLotteryPoolTicketAndCoins(getMonthKey(), null, null, taxToPoolCoins);

    deps.captureAcLedger?.();
    deps.playTone?.("loot");
    deps.showToast(`交易成功！獲得【${listing.name}】（10% 抽成 ＋${taxToPoolCoins} 幣已匯入月度續獎池）`, 2400);
    renderExchangePanel();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
  } finally {
    exchangeBusy = false;
  }
}

async function cancelExchangeListing(listing) {
  const st = deps.getState();
  if (!listing || listing.sellerUid !== st.uid || listing.status !== "open" || exchangeBusy || isTradeBlockedInDungeon(st)) return;

  exchangeBusy = true;
  try {
    const db = deps?.getDb?.();
    const fb = deps?.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      const ref = fb.doc(db, "exchange_listings", listing.id);
      if (fb.getDoc) {
        try {
          const fresh = await fb.getDoc(ref);
          if (!fresh.exists() || fresh.data()?.status !== "open") {
            exchangeListings = exchangeListings.filter((x) => x.id !== listing.id);
            deps.showToast("商品已成交或已下架，無法重複取回", 1800);
            renderExchangePanel();
            return;
          }
        } catch (_) {}
      }
      try {
        await fb.setDoc(ref, { status: "cancelled" }, { merge: true });
      } catch (_) {
        deps.showToast("下架失敗：商品可能剛已成交，請稍後確認入帳", 2000);
        return;
      }
    }

    listing.status = "cancelled";
    exchangeListings = exchangeListings.filter((x) => x.id !== listing.id);
    if (!db) saveLocalExchangeState();

    if (listing.itemKind === "craftPart") {
      st.craftParts = st.craftParts || {};
      st.craftParts[listing.itemId] = (st.craftParts[listing.itemId] || 0) + 1;
    } else if (listing.itemKind === "blueprint") {
      st.tierBlueprints = st.tierBlueprints || { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
      st.tierBlueprints[listing.itemId] = (st.tierBlueprints[listing.itemId] || 0) + 1;
    } else if (listing.itemKind === "loot") {
      st.lootBag = st.lootBag || [];
      st.lootBag.push(listing.raw || { id: listing.itemId, tier: listing.tier, name: listing.name, sellCoins: listing.price, weight: 0.3, count: 1 });
    }

    deps.captureAcLedger?.();
    deps.playTone?.("hit");
    deps.showToast(`已下架並取回【${listing.name}】`, 1500);
    renderExchangePanel();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
  } finally {
    exchangeBusy = false;
  }
}

function ensureExchangeTabDom() {
  const modal = $("modal-shop");
  if (!modal) return;
  const tabsWrap = modal.querySelector(".shop-tabs");
  const bodyWrap = modal.querySelector(".modal-body");
  if (tabsWrap && !$("tab-shop-exchange")) {
    const btn = document.createElement("button");
    btn.id = "tab-shop-exchange";
    btn.type = "button";
    btn.className = "shop-tab";
    btn.innerHTML = `${pxIconHtml("shop", 13)} 交易所`;
    btn.addEventListener("click", () => switchShopTab("exchange"));
    tabsWrap.appendChild(btn);
  }
  if (bodyWrap && !$("shop-panel-exchange")) {
    const panel = document.createElement("div");
    panel.id = "shop-panel-exchange";
    panel.className = "shop-panel hidden";
    bodyWrap.appendChild(panel);
  }
}

function renderExchangeListOnly() {
  const panel = $("shop-panel-exchange");
  if (!panel || !deps) return;
  const st = deps.getState();
  const countEl = panel.querySelector("#ex-list-count");
  if (countEl) countEl.textContent = String(exchangeListings.length);

  const listWrap = panel.querySelector("#ex-list-wrap");
  if (!listWrap) return;
  listWrap.innerHTML = "";
  if (exchangeListings.length === 0) {
    listWrap.innerHTML = `<div class="muted center-note">目前交易所尚無上架物品，快來當第一位賣家！</div>`;
  } else {
    exchangeListings.forEach((ls) => {
      const isMine = ls.sellerUid === st.uid;
      const isHonor = ls.currency === "honor";
      const ts = LOOT_TIER_STYLE[ls.tier] || LOOT_TIER_STYLE[1];
      const itemIco = pxIconHtml(iconKey(ls.icon, "box"), 14);
      const curIco = isHonor ? pxIconHtml("trophy", 12) : pxIconHtml("coin", 12);
      const row = document.createElement("div");
      row.className = "shop-item";
      row.innerHTML = `
        <div class="shop-item-info">
          <b style="color:${ts.color};">${itemIco} [T${ls.tier || 1}] ${escHtml(ls.name)}</b>
          <div class="muted">賣家：${escHtml(ls.sellerName || "特勤")} · 售價：<b>${ls.price} ${curIco}${isHonor ? "榮譽幣" : "信用"}</b></div>
        </div>
        <button type="button" class="btn-mini ${isMine ? "" : (isHonor ? "accent" : "gold")} js-ex-act">
          ${isMine ? "下架" : "購買"}
        </button>`;
      row.querySelector(".js-ex-act")?.addEventListener("click", () => buyExchangeListing(ls));
      listWrap.appendChild(row);
    });
  }
}

function renderExchangePanel() {
  ensureExchangeTabDom();
  const panel = $("shop-panel-exchange");
  if (!panel || !deps) return;
  const st = deps.getState();
  const monthKey = getMonthKey();
  const poolCoins = Number(lotteryPoolState.coinsPool || 0);
  const holderCnt = (lotteryPoolState.ticketHolders || []).length;
  const hasTicket = st.lotteryTicketMonth === monthKey;
  const sellables = getSellableItemsForExchange(st);

  panel.innerHTML = `
    <div class="coin-banner" style="margin-bottom:8px;">
      <div>
        <div class="muted">${pxIconHtml("lottery", 13)} ${monthKey} 月度續獎池（月底抽 3 名平分）</div>
        <div class="coin-balance">${pxIconHtml("coin", 14)} <b id="ex-pool-coins">${poolCoins}</b> 信用 <span id="ex-pool-holders" class="muted" style="font-size:11px;">(${holderCnt} 人參與)</span></div>
      </div>
      <span class="party-count-chip">${hasTicket ? `${pxIconHtml("ticket", 12)} 本月已購票` : "未購彩券"}</span>
    </div>
    <div class="muted center-note" style="margin-bottom:8px;">
      定價限基準價 <b>±20%</b> · 賣家實得 <b>90%</b>（10% 入續獎池）· <b>1 榮譽幣 = ${HONOR_TO_COINS_RATE} 戰爭信用</b>
    </div>
    <div id="ex-sell-box" class="stats-box" style="margin:0 0 10px 0;"></div>
    <div style="font-weight:800;font-size:12.5px;margin-bottom:6px;color:#7dd3fc;">${pxIconHtml("shop", 13)} 交易所上架清單 (<span id="ex-list-count">${exchangeListings.length}</span>)</div>
    <div id="ex-list-wrap" class="shop-list"></div>`;

  const sellBox = panel.querySelector("#ex-sell-box");
  if (sellBox) {
    if (sellables.length === 0) {
      sellBox.innerHTML = `<div class="muted">背包內尚無可上架的 T1~T5 細項零件、藍圖或戰利品。</div>`;
    } else {
      sellBox.innerHTML = `
        <div style="font-weight:800;margin-bottom:6px;color:#fde68a;">${pxIconHtml("box", 13)} 上架背包物品</div>
        <select id="ex-sel-item" class="mini-select" style="width:100%;max-width:100%;margin-bottom:6px;">
          ${sellables.map((it, i) => `<option value="${i}">[T${it.tier}] ${escHtml(it.name)} (x${it.count} · 基準 ${it.baseCoins}幣)</option>`).join("")}
        </select>
        <div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;">
          <select id="ex-sel-cur" class="mini-select" style="width:110px;">
            <option value="coins">戰爭信用</option>
            <option value="honor">榮譽幣</option>
          </select>
          <input id="ex-inp-price" type="number" class="text-input compact-input" style="flex:1;" />
          <button id="ex-btn-post" type="button" class="btn-mini gold">上架</button>
        </div>
        <div id="ex-price-hint" class="muted"></div>`;

      const selItemEl = sellBox.querySelector("#ex-sel-item");
      const selCurEl = sellBox.querySelector("#ex-sel-cur");
      const inpPriceEl = sellBox.querySelector("#ex-inp-price");
      const hintEl = sellBox.querySelector("#ex-price-hint");

      const syncPriceBounds = () => {
        const it = sellables[Number(selItemEl.value) || 0];
        if (!it) return;
        const honorOpt = selCurEl.querySelector("option[value='honor']");
        if (honorOpt) honorOpt.disabled = !it.allowHonor;
        if (!it.allowHonor) selCurEl.value = "coins";
        const isHonor = selCurEl.value === "honor" && it.allowHonor;
        const baseV = isHonor ? Math.max(1, Math.round(it.baseCoins / HONOR_TO_COINS_RATE)) : it.baseCoins;
        const minV = Math.max(1, Math.round(baseV * 0.8));
        const maxV = Math.max(minV, Math.round(baseV * 1.2));
        inpPriceEl.min = String(minV);
        inpPriceEl.max = String(maxV);
        inpPriceEl.value = String(baseV);
        hintEl.textContent = `允許範圍：${minV} ~ ${maxV} ${isHonor ? "榮譽幣" : "戰爭信用"}（成交賣家實得 90%）`;
      };
      selItemEl.addEventListener("change", syncPriceBounds);
      selCurEl.addEventListener("change", syncPriceBounds);
      syncPriceBounds();

      sellBox.querySelector("#ex-btn-post")?.addEventListener("click", () => {
        const it = sellables[Number(selItemEl.value) || 0];
        listItemOnExchange(it, selCurEl.value, inpPriceEl.value);
      });
    }
  }

  renderExchangeListOnly();
}

export function claimStarterCoins(state, isGoogle, cloudClaimed) {
  if (cloudClaimed) {
    state.starterClaimed = true;
    return false;
  }
  if (!isGoogle) {
    try {
      if (localStorage.getItem(GUEST_STARTER_KEY) === "1") {
        state.starterClaimed = true;
        return false;
      }
      localStorage.setItem(GUEST_STARTER_KEY, "1");
    } catch (_) {}
  }
  state.coins = (state.coins || 0) + STARTER_COINS;
  state.starterClaimed = true;
  return true;
}

export function initShopUi(options) {
  deps = options;
  loadLocalExchangeState();
  ensureExchangeTabDom();
  if (shopUiBound) return;
  shopUiBound = true;

  $("tab-shop-pts")?.addEventListener("click", () => switchShopTab("pts"));
  $("tab-shop-coins")?.addEventListener("click", () => switchShopTab("coins"));
  $("tab-shop-skins")?.addEventListener("click", () => switchShopTab("skins"));
  $("btn-buy-syringe")?.addEventListener("click", buyReviveSyringe);

  // 每日簽到已移至日任務，商店原鈕改為一鍵跳轉至日任務頁簽到 (+500 信用)
  $("btn-daily-signin")?.addEventListener("click", () => {
    if (typeof deps?.onOpenMissions === "function") {
      deps.onOpenMissions("daily");
    } else {
      deps?.showToast?.("每日簽到已移至主畫面「任務 → 日任務」（+500 戰爭信用）", 2000);
    }
  });

  $("btn-toggle-supply")?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const st = deps.getState();
    st.supplyOpen = !st.supplyOpen;
    updateSupplyDockVisibility(st);
  });
}

function updateSupplyDockVisibility(st) {
  const strip = $("supply-strip");
  const btn = $("btn-toggle-supply");
  if (strip) strip.classList.toggle("hidden", !st.supplyOpen);
  if (btn) {
    btn.classList.toggle("open", st.supplyOpen);
    btn.innerHTML = `${pxIconHtml("bag", 13)} 補給 ${st.supplyOpen ? "▾" : "▴"}`;
  }
}

export function switchShopTab(tab) {
  ensureExchangeTabDom();
  currentTab = ["pts", "skins", "exchange"].includes(tab) ? tab : "coins";
  $("tab-shop-pts")?.classList.toggle("active", currentTab === "pts");
  $("tab-shop-coins")?.classList.toggle("active", currentTab === "coins");
  $("tab-shop-skins")?.classList.toggle("active", currentTab === "skins");
  $("tab-shop-exchange")?.classList.toggle("active", currentTab === "exchange");
  $("shop-panel-pts")?.classList.toggle("hidden", currentTab !== "pts");
  $("shop-panel-coins")?.classList.toggle("hidden", currentTab !== "coins");
  $("shop-panel-skins")?.classList.toggle("hidden", currentTab !== "skins");
  $("shop-panel-exchange")?.classList.toggle("hidden", currentTab !== "exchange");
  const db = deps?.getDb?.();
  const fb = deps?.getFb?.();
  if (currentTab === "exchange") {
    if (db && fb) attachExchangeListeners(db, fb);
  } else {
    detachExchangeListeners();
  }
  renderShopModal();
}

export function openShopModal(defaultTab) {
  const st = deps?.getState?.();
  if (isTradeBlockedInDungeon(st)) return;
  if (defaultTab) currentTab = defaultTab;
  deps?.openModal?.("modal-shop");
  const db = deps?.getDb?.();
  const fb = deps?.getFb?.();
  if (db && fb) {
    fetchLotteryPoolOnce(db, fb, false);
    checkSellerPayoutsOnce(db, fb, false);
  }
  switchShopTab(currentTab);
}

function makeSectionHeader(pxKey, title) {
  const hd = document.createElement("div");
  hd.style.cssText = "font-size:11.5px;font-weight:800;color:#7dd3fc;margin:10px 0 4px 2px;letter-spacing:0.4px;";
  hd.innerHTML = `${pxIconHtml(pxKey, 13)} ${escHtml(title)}`;
  return hd;
}

export function renderShopModal() {
  if (!deps) return;
  ensureExchangeTabDom();
  const st = deps.getState();
  const daily = ensureDailyReset(st);
  const isDev = Boolean(st.devTestMode);

  if ((st.revives || 0) > 0) {
    refundLegacyReviveTickets(st, false);
    deps.syncSelf?.(true);
  }

  if (currentTab === "exchange") { renderExchangePanel(); return; }
  if (currentTab === "skins") { renderSkinShop(deps); return; }

  if ($("shop-pts")) $("shop-pts").textContent = isDev ? "∞ (測試)" : String(st.points);
  if ($("shop-revives")) $("shop-revives").textContent = "0";
  if ($("shop-coins")) $("shop-coins").textContent = isDev ? "∞ (測試)" : String(st.coins);

  const syrBagCnt = Math.max(0, Number(st.inv?.reviveSyringe || 0));
  const syrQuotaCnt = Math.max(0, Number(st.quickSupplies?.reviveSyringe || 0));
  const syrBought = Math.max(0, Number(daily.reviveSyringeBought || 0));
  const syrLeft = Math.max(0, REVIVE_SYRINGE_DAILY_MAX - syrBought);
  if ($("shop-revive-syringes")) $("shop-revive-syringes").textContent = `${syrBagCnt}（配額 ${syrQuotaCnt}/${REVIVE_SYRINGE_QUOTA_MAX}）`;
  if ($("shop-syringe-daily")) $("shop-syringe-daily").textContent = `${syrLeft}/${REVIVE_SYRINGE_DAILY_MAX}`;
  const syrBtn = $("btn-buy-syringe");
  if (syrBtn) {
    const soldOut = !isDev && syrLeft <= 0;
    syrBtn.disabled = soldOut;
    syrBtn.textContent = soldOut ? "今日已滿" : (isDev ? "免費" : `${REVIVE_SYRINGE_PTS_COST} 分`);
    syrBtn.classList.toggle("cant-afford", !isDev && !soldOut && (st.points || 0) < REVIVE_SYRINGE_PTS_COST);
  }

  if ($("daily-med-info")) {
    $("daily-med-info").innerHTML = isDev
      ? `${pxIconHtml("wrench", 13)} 測試者模式：無限信用 / 無限榮譽，所有商店物品皆免費購買`
      : `醫療包賺幣：${daily.medCoinCount}/${MEDKIT_COIN_DAILY_MAX} 次 · 每日簽到 (+500) 已移至「日任務」`;
  }
  const signBtn = $("btn-daily-signin");
  if (signBtn) {
    signBtn.disabled = false;
    signBtn.innerHTML = daily.signedIn
      ? `${pxIconHtml("medal", 13)} 查看日任務`
      : `${pxIconHtml("medal", 13)} 日任務簽到 +500`;
  }

  // 積分／榮譽幣商店
  const ptsPanel = $("shop-panel-pts");
  if (ptsPanel && !$("pts-dynamic-extras")) {
    const extraWrap = document.createElement("div");
    extraWrap.id = "pts-dynamic-extras";
    extraWrap.innerHTML = `
      <div class="shop-item">
        <div class="shop-item-info">
          <b>${pxIconHtml("gem", 14)} 技術祕石</b>（持有：<span id="shop-tech-stones">0</span> · 榮譽幣購得免掉落）
          <div class="muted">合成槍械可投入 0～5 顆：每顆 +12% 成功率，失敗提高零件退回比例</div>
        </div>
        <button id="btn-buy-tech-stone" type="button" class="btn-mini accent">${TECH_STONE_PTS_COST} 分</button>
      </div>
      <div class="shop-item">
        <div class="shop-item-info">
          <b>${pxIconHtml("shield", 14)} 特勤防爆盾牌（永久解鎖 · 免掉落）</b><span id="shop-shield-badge" class="muted"></span>
          <div class="muted">永久解鎖長壓舉盾（搭配副武手槍）；破盾後 5 分鐘自動回復</div>
        </div>
        <button id="btn-buy-riot-shield" type="button" class="btn-mini gold">${RIOT_SHIELD_PTS_COST} 分</button>
      </div>
      <div class="shop-item" style="border-color:rgba(56,189,248,0.5);">
        <div class="shop-item-info">
          <b>${pxIconHtml("guild_heart", 14)} 工會之心（建立工會必需 · 0kg）</b>（持有：<span id="shop-guild-hearts">0</span>）
          <div class="muted">消耗 1 顆即可創立專屬戰術工會、累積債券升級工會並參與週末據點爭奪戰</div>
        </div>
        <button id="btn-buy-guild-heart" type="button" class="btn-mini gold">${GUILD_HEART_PTS_COST} 分</button>
      </div>
      <div id="shop-pc-vehicles-box" style="margin-top:10px;"></div>`;
    ptsPanel.appendChild(extraWrap);

    $("btn-buy-tech-stone")?.addEventListener("click", () => {
      const s = deps.getState();
      if (isTradeBlockedInDungeon(s)) return;
      if (!s.devTestMode) {
        if ((s.points || 0) < TECH_STONE_PTS_COST) { deps.showToast(`榮譽幣不足（需要 ${TECH_STONE_PTS_COST} 分）`, 1400); return; }
        s.points -= TECH_STONE_PTS_COST;
      }
      s.techStones = (s.techStones || 0) + 1;
      deps.captureAcLedger?.();
      deps.playTone?.("hit");
      deps.showToast(`已取得技術祕石 x1（持有 ${s.techStones}${s.devTestMode ? " · 測試免費" : ""}）`, 1500);
      renderShopModal(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    });

    $("btn-buy-riot-shield")?.addEventListener("click", () => {
      const s = deps.getState();
      if (isTradeBlockedInDungeon(s)) return;
      if (s.hasRiotShield) { deps.showToast("已永久擁有特勤防爆盾牌", 1400); return; }
      if (!s.devTestMode) {
        if ((s.points || 0) < RIOT_SHIELD_PTS_COST) { deps.showToast(`榮譽幣不足（需要 ${RIOT_SHIELD_PTS_COST} 分）`, 1400); return; }
        s.points -= RIOT_SHIELD_PTS_COST;
      }
      s.hasRiotShield = true;
      s.riotHp = typeof deps.getEffectiveRiotMaxHp === "function" ? deps.getEffectiveRiotMaxHp() : (deps.RIOT_MAX_HP || 300);
      s.riotBrokenUntil = 0;
      deps.captureAcLedger?.();
      deps.playTone?.("loot");
      deps.showToast("已解鎖「特勤防爆盾牌」！長壓左下角即可舉盾", 2400);
      renderShopModal(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    });

    $("btn-buy-guild-heart")?.addEventListener("click", () => {
      const s = deps.getState();
      if (isTradeBlockedInDungeon(s)) return;
      if (!s.devTestMode) {
        if ((s.points || 0) < GUILD_HEART_PTS_COST) {
          deps.showToast(`榮譽積分不足（購買工會之心需要 ${GUILD_HEART_PTS_COST} 分）`, 1800);
          return;
        }
        s.points -= GUILD_HEART_PTS_COST;
      }
      s.guildHearts = Math.max(0, Math.floor(Number(s.guildHearts || 0))) + 1;
      deps.captureAcLedger?.();
      deps.playTone?.("loot");
      deps.showToast(`已購得【工會之心】x1（持有 ${s.guildHearts}），可前往「選單 → 工會」建立工會！`, 2600);
      renderShopModal(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    });
  }

  if ($("shop-tech-stones")) $("shop-tech-stones").textContent = String(st.techStones || 0);
  const stBtn = $("btn-buy-tech-stone");
  if (stBtn) stBtn.textContent = isDev ? "免費" : `${TECH_STONE_PTS_COST} 分`;

  const shBtn = $("btn-buy-riot-shield");
  if (shBtn) {
    shBtn.disabled = Boolean(st.hasRiotShield);
    shBtn.innerHTML = st.hasRiotShield
      ? `${pxIconHtml("check", 12)} 已永久擁有`
      : (isDev ? "免費" : `${RIOT_SHIELD_PTS_COST} 分`);
  }

  const curHearts = Math.max(0, Math.floor(Number(st.guildHearts || 0)));
  if ($("shop-guild-hearts")) $("shop-guild-hearts").textContent = isDev ? "∞ (測試)" : String(curHearts);
  const ghBtn = $("btn-buy-guild-heart");
  if (ghBtn) {
    ghBtn.textContent = isDev ? "免費" : `${GUILD_HEART_PTS_COST} 分`;
    ghBtn.classList.toggle("cant-afford", !isDev && (st.points || 0) < GUILD_HEART_PTS_COST);
  }

  // V12-C：PC 載具永久解鎖（7 款戰術載具含武裝直升機，於榮譽積分商店購得免掉落）
  const pcVehBox = $("shop-pc-vehicles-box");
  if (pcVehBox) {
    if (!Array.isArray(st.ownedPcVehicles)) st.ownedPcVehicles = [];
    pcVehBox.innerHTML = `
      <div style="font-size:11.5px;font-weight:800;color:#7dd3fc;margin:6px 0 6px 2px;">${pxIconHtml("pc", 13)} PC 模擬專用載具（榮譽積分永久解鎖 · 死亡免掉落）</div>
      ${PC_VEHICLE_CATALOG.map((v) => {
        const owned = Boolean(st.ownedPcVehicles.includes(v.kind));
        const cantAfford = !isDev && !owned && (st.points || 0) < v.pointsCost;
        return `
          <div class="shop-item">
            <div class="shop-item-info">
              <b>${pxIconHtml(v.icon, 14)} ${escHtml(v.name)}</b>${v.isHeli ? " <span class='muted'>(高空 58m)</span>" : ""}
              <div class="muted">HP ${v.hp} · 外甲 ${v.armor} · 呼叫 ${v.callCoins} 幣 · ${escHtml(v.desc)}</div>
            </div>
            <button type="button" class="btn-mini ${owned ? "" : "gold"}${cantAfford ? " cant-afford" : ""} js-buy-pc-veh" data-kind="${v.kind}" ${owned ? "disabled" : ""}>
              ${owned ? `${pxIconHtml("check", 12)} 已永久擁有` : (isDev ? "免費" : `${v.pointsCost} 分`)}
            </button>
          </div>`;
      }).join("")}
    `;
    pcVehBox.querySelectorAll(".js-buy-pc-veh").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = deps.getState();
        if (isTradeBlockedInDungeon(s)) return;
        const kind = btn.dataset.kind || "";
        const meta = PC_VEHICLE_CATALOG.find((x) => x.kind === kind);
        if (!meta) return;
        if (!Array.isArray(s.ownedPcVehicles)) s.ownedPcVehicles = [];
        if (s.ownedPcVehicles.includes(kind)) {
          deps.showToast(`已永久擁有 ${meta.name}`, 1400);
          return;
        }
        if (!s.devTestMode) {
          if ((s.points || 0) < meta.pointsCost) {
            deps.showToast(`榮譽積分不足（解鎖 ${meta.name} 需要 ${meta.pointsCost} 分）`, 1800);
            return;
          }
          s.points -= meta.pointsCost;
        }
        s.ownedPcVehicles.push(kind);
        deps.captureAcLedger?.();
        deps.playTone?.("loot");
        deps.showToast(`已永久解鎖 PC 載具【${meta.name}】！可於 PC 模式按 V 呼叫出擊`, 2400);
        renderShopModal(); deps.updateHudDom?.(); deps.syncSelf?.(true);
      });
    });
  }

  const list = $("coin-shop-list");
  if (!list) return;
  list.innerHTML = "";

  // ── 商店分類篩選列（單排橫向可滑動） ──
  const catBar = document.createElement("div");
  catBar.className = "bag-cat-tabs h-scroll-tabs";
  catBar.style.cssText = "margin:0 0 8px 0;flex-wrap:nowrap;overflow-x:auto;";
  const cats = [
    { id: "all",    icon: "sparkle", label: "全部" },
    { id: "supply", icon: "med",     label: "補給" },
    { id: "keys",   icon: "key",     label: "鑰匙" },
    { id: "throw",  icon: "frag",    label: "投擲" },
    { id: "ammo",   icon: "ammo_556", label: "彈藥" },
  ];
  catBar.innerHTML = cats.map((c) =>
    `<button type="button" class="style-pill ${currentCoinCat === c.id ? "active" : ""}" data-shop-cat="${c.id}" style="flex-shrink:0;">${pxIconHtml(c.icon, 12)} ${c.label}</button>`
  ).join("");
  catBar.querySelectorAll("[data-shop-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentCoinCat = btn.dataset.shopCat || "all";
      renderShopModal();
    });
  });
  list.appendChild(catBar);

  // 1) 變現與月度彩券（僅於「全部」頁顯示於最上方）
  if (currentCoinCat === "all") {
    const lootSum = getLootBagSummary(st);
    const sellableLoot = (st.lootBag || []).filter((it) => !isProtectedWearableLoot(it));
    const tb = st.tierBlueprints || { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
    const totalPartsCount = Object.values(st.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
    const previewChips = lootSum.count > 0
      ? sellableLoot.slice(0, 5).map((it) => {
          const ts = LOOT_TIER_STYLE[it.tier] || LOOT_TIER_STYLE[1];
          const qtyTxt = (it.count || 1) > 1 ? `x${it.count}` : "";
          return `<span style="color:${ts.color};font-weight:700;">[T${it.tier || 1}]${escHtml(it.name)}${qtyTxt}</span>`;
        }).join("、") + (sellableLoot.length > 5 ? ` 等 ${lootSum.count} 件` : "")
      : "尚無可變現戰利品或雜物";

    const lootCard = document.createElement("div");
    lootCard.className = "shop-item";
    lootCard.style.borderColor = lootSum.overweight ? "rgba(239, 68, 68, 0.7)" : "rgba(56, 189, 248, 0.55)";
    lootCard.innerHTML = `
      <div class="shop-item-info">
        <b>${pxIconHtml("coin", 14)} 戰利品／雜物變現</b>（負重 <span class="coin-num">${lootSum.totalWeight}/${lootSum.maxWeight}kg</span>）
        <div class="muted">${pxIconHtml("part", 12)} 零件:${totalPartsCount} · ${pxIconHtml("blueprint", 12)} 藍圖 T1:${tb.t1 || 0} T2:${tb.t2 || 0} T3:${tb.t3 || 0} T4:${tb.t4 || 0} T5:${tb.t5 || 0}</div>
        <div class="muted">${previewChips}</div>
      </div>
      ${lootSum.count > 0
        ? `<button type="button" class="btn-mini gold js-sell-all-loot">${pxIconHtml("coin", 12)} +${lootSum.totalCoins}</button>`
        : `<button type="button" class="btn-mini" disabled>空</button>`}`;
    lootCard.querySelector(".js-sell-all-loot")?.addEventListener("click", () => sellAllLootInShop(1));
    list.appendChild(lootCard);

    const curMonth = getMonthKey();
    const hasMonthlyTicket = st.lotteryTicketMonth === curMonth;
    const lotCard = document.createElement("div");
    lotCard.className = "shop-item";
    lotCard.style.borderColor = "rgba(192, 132, 252, 0.55)";
    lotCard.innerHTML = `
      <div class="shop-item-info">
        <b>${pxIconHtml("ticket", 14)} ${curMonth} 續獎池彩券</b>（獎池 ${pxIconHtml("coin", 12)} <span class="coin-num">${lotteryPoolState.coinsPool || 0}</span>）
        <div class="muted">每月限購 1 張（0 kg），月底抽 3 名平分交易所抽成獎池</div>
      </div>
      <button type="button" class="btn-mini gold js-buy-lottery" ${hasMonthlyTicket ? "disabled" : ""}>${hasMonthlyTicket ? `${pxIconHtml("check", 12)} 已購` : (isDev ? "免費" : `${LOTTERY_TICKET_PRICE} 幣`)}</button>`;
    const lotBtn = lotCard.querySelector(".js-buy-lottery");
    if (!isDev && !hasMonthlyTicket && (st.coins || 0) < LOTTERY_TICKET_PRICE) lotBtn?.classList.add("cant-afford");
    lotBtn?.addEventListener("click", buyMonthlyLotteryTicket);
    list.appendChild(lotCard);
  }

  const renderShopItemsByCat = (catKey, secIcon, heading) => {
    const items = SHOP_ITEMS.filter((it) => !it.hideInCoinShop && it.shopCat === catKey);
    if (items.length === 0) return;
    if (currentCoinCat === "all") list.appendChild(makeSectionHeader(secIcon, heading));
    items.forEach((item) => {
      const owned = st.inv[item.id] || 0;
      const maxStack = (typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("inv", item.id)) || 15;
      const eqCnt = item.inQuickBar ? Number(st.quickSupplies?.[item.id] || 0) : 0;
      const hasLimit = Boolean(item.dailyLimit && item.dailyKey);
      const boughtToday = hasLimit ? (daily[item.dailyKey] || 0) : 0;
      const soldOut = !isDev && hasLimit && boughtToday >= item.dailyLimit;
      const limitTag = hasLimit ? ` · 今日 ${boughtToday}/${item.dailyLimit}` : "";
      const countMeta = item.inQuickBar
        ? `背包：<span class="coin-num">${owned}/${maxStack}</span> · 配額：${eqCnt}`
        : `持有：<span class="coin-num">${owned}/${maxStack}</span>${limitTag}`;

      const row = document.createElement("div");
      row.className = "shop-item";
      if (catKey === "keys") row.style.borderColor = item.id === "hellKey" ? "rgba(239, 68, 68, 0.45)" : "rgba(250, 204, 21, 0.45)";
      if (item.id === "gasFilter") row.style.borderColor = "rgba(132, 204, 22, 0.55)";
      row.innerHTML = `
        <div class="shop-item-info">
          <b>${pxIconHtml(iconKey(item.icon, "box"), 14)} ${escHtml(item.name)}</b>（${countMeta}）
          <div class="muted">${escHtml(item.desc)}</div>
        </div>
        <button type="button" class="btn-mini gold js-buy-item">${soldOut ? "今日已滿" : (isDev ? "免費" : `${item.price} 幣`)}</button>`;
      const btn = row.querySelector(".js-buy-item");
      if (soldOut) { if (btn) btn.disabled = true; }
      else if (!isDev && st.coins < item.price) btn?.classList.add("cant-afford");
      btn?.addEventListener("click", () => buyCoinItem(item));
      list.appendChild(row);
    });
  };

  // 2) 副本鑰匙區
  if (currentCoinCat === "all" || currentCoinCat === "keys") {
    renderShopItemsByCat("keys", "key", "副本鑰匙（初階／高階分流）");
  }

  // 3) 戰術補給區（含平價防毒濾毒罐）
  if (currentCoinCat === "all" || currentCoinCat === "supply") {
    renderShopItemsByCat("supply", "med", "戰術補給品");
  }

  // 4) 投擲道具區
  if (currentCoinCat === "all" || currentCoinCat === "throw") {
    if (currentCoinCat === "all") list.appendChild(makeSectionHeader("frag", "戰術投擲道具"));
    THROWABLE_SHOP_ITEMS.forEach((tItem) => {
      const bagCnt = Number(st.inv?.[tItem.id] || 0);
      const eqCnt = Number(st.quickThrowables?.[tItem.id] || 0);
      const row = document.createElement("div");
      row.className = "shop-item";
      row.innerHTML = `
        <div class="shop-item-info">
          <b>${pxIconHtml(iconKey(tItem.icon, "frag"), 14)} ${escHtml(tItem.name)}</b>（背包：<span class="coin-num">${bagCnt}/${tItem.maxStack}</span> · 配額：${eqCnt}）
          <div class="muted">${escHtml(tItem.desc)}</div>
        </div>
        <button type="button" class="btn-mini gold js-buy-throw">${isDev ? "免費" : `${tItem.price} 幣`}</button>`;
      const btn = row.querySelector(".js-buy-throw");
      if (!isDev && (st.coins || 0) < tItem.price) btn?.classList.add("cant-afford");
      btn?.addEventListener("click", () => buyThrowableItem(tItem));
      list.appendChild(row);
    });
  }

  // 5) 彈藥補給區
  if (currentCoinCat === "all" || currentCoinCat === "ammo") {
    if (currentCoinCat === "all") list.appendChild(makeSectionHeader("ammo_556", "彈藥補給"));
    AMMO_SHOP_ITEMS.forEach((ammoItem) => {
      const curCount = ammoItem.id === "rocket"
        ? (st.rockets || 0)
        : (st.ammoReserve?.[ammoItem.id] || 0);
      const aIco = AMMO_ICON_KEY[ammoItem.id] || "ammo_556";
      const row = document.createElement("div");
      row.className = "shop-item";
      row.innerHTML = `
        <div class="shop-item-info">
          <b>${pxIconHtml(aIco, 14)} ${escHtml(ammoItem.name)}</b>（持有：<span class="coin-num">${curCount}/${ammoItem.maxStack}</span> · ${ammoItem.weight}kg）
          <div class="muted">${escHtml(ammoItem.desc)}</div>
        </div>
        <button type="button" class="btn-mini gold js-buy-ammo">${isDev ? "免費" : `${ammoItem.price} 幣`}</button>`;
      const btn = row.querySelector(".js-buy-ammo");
      if (!isDev && (st.coins || 0) < ammoItem.price) btn?.classList.add("cant-afford");
      btn?.addEventListener("click", () => buyAmmoPack(ammoItem));
      list.appendChild(row);
    });
  }
}

function buyCoinItem(item) {
  const st = deps.getState();
  if (isTradeBlockedInDungeon(st)) return;
  const daily = ensureDailyReset(st);
  const maxStack = (typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("inv", item.id)) || 15;

  if (!st.devTestMode) {
    if ((st.inv?.[item.id] || 0) >= maxStack) {
      deps.showToast(`${item.name} 背包堆疊已達上限 (${maxStack})`, 1600);
      return;
    }
    if (item.dailyLimit && item.dailyKey) {
      const bought = daily[item.dailyKey] || 0;
      if (bought >= item.dailyLimit) {
        deps.showToast(`${item.name}今日已達限購上限 (${item.dailyLimit}/${item.dailyLimit})，明日重置`, 1800);
        return;
      }
    }
    if (st.coins < item.price) {
      deps.showToast(`戰爭信用不足（需要 ${item.price} 幣）`, 1400);
      return;
    }
    st.coins -= item.price;
    if (item.dailyLimit && item.dailyKey) {
      daily[item.dailyKey] = (daily[item.dailyKey] || 0) + 1;
    }
  }

  st.inv[item.id] = (st.inv[item.id] || 0) + 1;
  deps.captureAcLedger?.();
  deps.playTone?.("hit");
  const quotaMsg = (!st.devTestMode && item.dailyLimit && item.dailyKey)
    ? ` · 今日 ${daily[item.dailyKey]}/${item.dailyLimit}`
    : (st.devTestMode ? " · 測試免費" : "");
  deps.showToast(`已取得 ${item.name}（背包 ${st.inv[item.id]}/${maxStack}${quotaMsg}）`, 1400);
  renderShopModal();
  renderSupplyStrip();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

export function useSupplyItem(itemId) {
  const st = deps.getState();
  const now = nowMs();
  if (!st.inGame || now < st.deadUntil || (st.inDungeon && st.dungeon?.spectating)) return;

  const item = SHOP_ITEMS.find((it) => it.id === itemId);
  if (!item || !item.inQuickBar) return;

  st.quickSupplies = st.quickSupplies || createDefaultQuickSupplies();
  const quickCnt = Number(st.quickSupplies[item.id] || 0);
  const bagCnt = Number(st.inv?.[item.id] || 0);

  if (item.id === "reviveSyringe") {
    if (!st.inDungeon) {
      deps.showToast("復活針僅限副本內使用", 1600);
      return;
    }
    if (!st.devTestMode && quickCnt <= 0) {
      if (bagCnt > 0) {
        const moved = refillReviveSyringeFromBag(st, REVIVE_SYRINGE_QUOTA_MAX);
        if (moved > 0) deps.showToast(`已從包包補充 ${moved} 支復活針至配額`, 1500);
      } else {
        deps.showToast("復活針不足，請於積分商店購買（5 積分／支）", 1800);
        return;
      }
    }
    const cdLeft = Math.max((st.reviveSyringeCdUntil || 0), (st.itemCdUntil?.reviveSyringe || 0)) - now;
    if (cdLeft > 0) {
      deps.showToast(`復活針冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1400);
      return;
    }
    if (typeof deps.openReviveSyringeModal === "function") deps.openReviveSyringeModal();
    else deps.showToast("請於副本中選擇倒地玩家進行救援", 1500);
    return;
  }

  // V11.5：防毒濾毒罐更換（優先消耗配額，無配額時自動消耗背包備用）
  if (item.id === "gasFilter") {
    if (!st.gasMaskOn) {
      deps.showToast("未配戴防毒面具（進入喪屍感染區時將自動配戴）", 1700);
      return;
    }
    if ((st.gasFilterPct ?? 100) >= 99) {
      deps.showToast("濾毒罐目前為滿載狀態 (100%)", 1300);
      return;
    }
    const cdLeft = (st.itemCdUntil?.gasFilter || 0) - now;
    if (cdLeft > 0) {
      deps.showToast(`更換濾毒罐冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200);
      return;
    }
    if (!st.devTestMode && quickCnt <= 0 && bagCnt <= 0) {
      deps.showToast("沒有備用防毒濾毒罐，請至遊戲幣商店購買（40 幣）", 1800);
      return;
    }
    if (!st.devTestMode) {
      if (quickCnt > 0) st.quickSupplies.gasFilter = Math.max(0, quickCnt - 1);
      else st.inv.gasFilter = Math.max(0, bagCnt - 1);
    }
    st.gasFilterPct = 100;
    st.itemCdUntil = st.itemCdUntil || createDefaultCd();
    st.itemCdUntil.gasFilter = now + item.cdMs;
    st.actionFx = { type: "filter_swap", startAt: now, endAt: now + 1350 };
    deps.playTone?.("reload");
    deps.showToast("已更換全新防毒濾毒罐（濾毒量 100%）", 1700);
    renderSupplyStrip();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
    return;
  }

  if (!st.devTestMode && quickCnt <= 0) {
    deps.showToast(
      bagCnt > 0
        ? `${item.name}快捷配額已用完！請開包包「配額」補充（背包剩 ${bagCnt}）`
        : `沒有${item.name}，請至遊戲幣商店購買並裝入「配額」`,
      1800
    );
    return;
  }

  const consumeOne = () => {
    if (!st.devTestMode) {
      st.quickSupplies[item.id] = Math.max(0, Number(st.quickSupplies[item.id] || 0) - 1);
    }
  };

  if (item.id === "plate") {
    const maxArmor = st.maxArmorHp || 200;
    if ((st.armorHp ?? maxArmor) >= maxArmor) {
      deps.showToast(`防彈衣護值已滿 (${maxArmor}/${maxArmor})`, 1200);
      return;
    }
    consumeOne();
    const before = st.armorHp ?? 0;
    st.armorHp = Math.min(maxArmor, before + 100);
    st.itemCdUntil.plate = 0;
    deps.playTone?.("hit");
    deps.showToast(`已裝入抗彈板 +${st.armorHp - before} 護值（${st.armorHp}/${maxArmor}）`, 1500);
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "med") {
    const isFractured = now < Number(st.fractureUntil || 0);
    if (st.hp >= 100 && !isFractured) { deps.showToast("血量已滿 (100/100)", 1200); return; }
    const cdLeft = (st.itemCdUntil.med || 0) - now;
    if (cdLeft > 0) { deps.showToast(`恢復針劑冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    consumeOne();
    const before = st.hp;
    const healMult = 1 + Math.max(0, Number(st.medalPerks?.medHealBonus || 0));
    const healAmt = Math.round(30 * healMult);
    st.hp = Math.min(100, st.hp + healAmt);
    st.itemCdUntil.med = now + item.cdMs;
    if (isFractured) st.fractureUntil = 0;
    deps.playTone?.("hit");
    const healed = st.hp - before;
    deps.showToast(
      isFractured
        ? (healed > 0 ? `已施打恢復針劑 +${healed} HP，腿部骨折立即癒合！` : "已施打恢復針劑，腿部骨折立即癒合！")
        : `已施打恢復針劑 +${healed} HP`,
      1700
    );
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "sedative") {
    if (now < (st.sedativeUntil || 0)) {
      deps.showToast(`神經鎮靜劑生效中（剩 ${Math.ceil((st.sedativeUntil - now) / 1000)}s）`, 1300);
      return;
    }
    const cdLeft = (st.itemCdUntil.sedative || 0) - now;
    if (cdLeft > 0) { deps.showToast(`神經鎮靜劑冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    consumeOne();
    st.sedativeUntil = now + item.durMs;
    st.itemCdUntil.sedative = st.sedativeUntil + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast("神經鎮靜劑啟動！45 秒內晃動減半", 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "apAmmo") {
    if (now < (st.apAmmoUntil || 0)) {
      deps.showToast(`穿甲彈匣生效中（剩 ${Math.ceil((st.apAmmoUntil - now) / 1000)}s）`, 1300);
      return;
    }
    const cdLeft = (st.itemCdUntil.apAmmo || 0) - now;
    if (cdLeft > 0) { deps.showToast(`穿甲彈匣冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    consumeOne();
    st.apAmmoUntil = now + item.durMs;
    st.itemCdUntil.apAmmo = st.apAmmoUntil + item.cdMs;
    deps.playTone?.("reload");
    deps.showToast("裝填穿甲彈匣！30 秒內對護甲／裝甲車傷害 +50%", 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
    return;
  }

  if (item.isAdrenaline) {
    const activeId = getActiveAdrenaline(st, now);
    if (activeId) {
      const rem = Math.ceil((st.activeBuff.endAt - now) / 1000);
      deps.showToast(`同時僅限 1 種功能針劑生效（${st.activeBuff.label} 剩 ${rem}s）`, 1600);
      return;
    }
    const cdLeft = (st.itemCdUntil[item.id] || 0) - now;
    if (cdLeft > 0) { deps.showToast(`${item.name} 冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    consumeOne();
    const endAt = now + item.durMs;
    st.activeBuff = { id: item.id, label: item.buffLabel, dot: item.dot, endAt };
    st.itemCdUntil[item.id] = endAt + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`${item.name} 啟動！${item.sub}（30s）`, 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
  }
}

export function renderSupplyStrip() {
  if (!deps) return;
  const st = deps.getState();
  updateSupplyDockVisibility(st);
  const wrap = $("supply-strip");
  if (!wrap) return;
  wrap.innerHTML = "";
  const qs = st.quickSupplies || createDefaultQuickSupplies();
  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const count = st.devTestMode
      ? "∞"
      : (item.id === "gasFilter"
        ? (Number(qs.gasFilter || 0) + Number(st.inv?.gasFilter || 0))
        : (qs[item.id] || 0));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sp-slot dot-${item.dot}` + (!st.devTestMode && count <= 0 ? " empty" : "");
    btn.dataset.itemId = item.id;
    btn.innerHTML = `
      <span class="sp-head"><i class="sp-dot ${item.dot}"></i><span class="sp-name">${item.shortName}</span></span>
      <span class="sp-sub">${item.sub} · x${count}</span>`;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      useSupplyItem(item.id);
    });
    wrap.appendChild(btn);
  });
}

export function updateSupplyAndBuffTimers(st, now) {
  const pill = $("hud-buff-pill");
  const activeId = getActiveAdrenaline(st, now);
  if (pill) {
    if (activeId && st.activeBuff) {
      const rem = Math.max(1, Math.ceil((st.activeBuff.endAt - now) / 1000));
      pill.className = `buff-pill ${st.activeBuff.dot}`;
      pill.innerHTML = `<i class="bp-dot"></i>${st.activeBuff.label} ${rem}s`;
    } else if (now < (st.apAmmoUntil || 0)) {
      const rem = Math.max(1, Math.ceil((st.apAmmoUntil - now) / 1000));
      pill.className = "buff-pill red";
      pill.innerHTML = `<i class="bp-dot"></i>穿甲 ${rem}s`;
    } else if (now < (st.sedativeUntil || 0)) {
      const rem = Math.max(1, Math.ceil((st.sedativeUntil - now) / 1000));
      pill.className = "buff-pill cyan";
      pill.innerHTML = `<i class="bp-dot"></i>穩槍 ${rem}s`;
    } else {
      pill.className = "buff-pill hidden";
      pill.textContent = "";
    }
  }
  if (!st.supplyOpen) return;
  const wrap = $("supply-strip");
  if (!wrap) return;
  const qs = st.quickSupplies || createDefaultQuickSupplies();

  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const btn = wrap.querySelector(`.sp-slot[data-item-id="${item.id}"]`);
    if (!btn) return;
    const subEl = btn.querySelector(".sp-sub");
    const count = st.devTestMode
      ? "∞"
      : (item.id === "gasFilter"
        ? (Number(qs.gasFilter || 0) + Number(st.inv?.gasFilter || 0))
        : (qs[item.id] || 0));
    const isSedActive = item.id === "sedative" && now < (st.sedativeUntil || 0);
    const isApActive = item.id === "apAmmo" && now < (st.apAmmoUntil || 0);
    const isThisActive = activeId === item.id || isSedActive || isApActive;
    const cdUntil = item.id === "reviveSyringe"
      ? Math.max(st.reviveSyringeCdUntil || 0, st.itemCdUntil?.reviveSyringe || 0)
      : (st.itemCdUntil[item.id] || 0);
    const inCd = !isThisActive && now < cdUntil;
    const blockedByOther = item.isAdrenaline && activeId && !isThisActive;

    btn.classList.toggle("buff-active", isThisActive);
    btn.classList.toggle("on-cd", inCd || Boolean(blockedByOther));
    btn.classList.toggle("empty", !st.devTestMode && count <= 0 && !isThisActive);
    if (!subEl) return;
    if (isSedActive) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.sedativeUntil - now) / 1000))}s · x${count}`;
    } else if (isApActive) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.apAmmoUntil - now) / 1000))}s · x${count}`;
    } else if (activeId === item.id && st.activeBuff) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.activeBuff.endAt - now) / 1000))}s · x${count}`;
    } else if (inCd) {
      subEl.textContent = `CD ${Math.max(1, Math.ceil((cdUntil - now) / 1000))}s · x${count}`;
    } else if (item.id === "gasFilter" && st.gasMaskOn) {
      subEl.textContent = `${Math.round(st.gasFilterPct ?? 100)}% · x${count}`;
    } else {
      subEl.textContent = `${item.sub} · x${count}`;
    }
  });
}
