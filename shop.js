// ==========================================================
// GLOBAL AR HUNT v9.1.1 - 遊戲幣經濟、商店、四階背包、彈藥與積分商店模組 (shop.js)
// 基於 v9.0.2 純增量更新：
// 1. 積分商店技術祕石對齊 v9.1.1「成功率加成 + 失敗退料保底」機制說明
// 2. 戰術背包卡片同步顯示分級零件 (低/中/高/軍規)、T1~T5 藍圖與破碎藍圖存量
// 3. 負重計算納入槍械／彈藥／補給，並回傳 usedSlots / maxSlots 供圖二質感 UI 連動
// ==========================================================
import { $, escHtml } from "./utils.js?v=9.0";

export const STARTER_COINS = 500;
export const DAILY_SIGNIN_COIN = 100;
export const MEDKIT_COIN_REWARD = 10;
export const MEDKIT_COIN_DAILY_MAX = 10;
export const HELL_KEY_DAILY_MAX = 2;
export const AD_REVIVE_DAILY_MAX = 3;
export const KILL_COIN_REWARD = 30;
export const ADRENALINE_DURATION_MS = 30 * 1000;
export const ADRENALINE_COOLDOWN_MS = 15 * 1000;
export const SEDATIVE_DURATION_MS = 45 * 1000;
export const AP_AMMO_DURATION_MS = 30 * 1000;
export const RIOT_SHIELD_PTS_COST = 250;
export const TECH_STONE_PTS_COST = 30;
export const RIOT_BROKEN_RESET_MS = 5 * 60 * 1000; // 破盾 5 分鐘才回復

const GUEST_STARTER_KEY = "ar_guest_starter_claimed_v1";

const LOOT_TIER_STYLE = {
  1: { color: "#d1d5db", label: "普通" },
  2: { color: "#4ade80", label: "精良" },
  3: { color: "#60a5fa", label: "軍規" },
  4: { color: "#c084fc", label: "機密" },
  5: { color: "#fbbf24", label: "珍品" },
};

const AMMO_UNIT_WEIGHT = {
  "9mm": 0.012,
  "556": 0.018,
  "762": 0.026,
  "12g": 0.045,
  "338": 0.048,
};

const SUPPLY_UNIT_WEIGHT = {
  plate: 0.8,
  med: 0.15,
  sedative: 0.12,
  apAmmo: 0.35,
  adrA: 0.15,
  adrB: 0.15,
  adrC: 0.15,
  dungeonKey: 0.05,
  hellKey: 0.05,
};

// 對齊 items_data.js 四階負重背包規格
export const BAG_TIERS = [
  { tier: 1, name: "無背包（戰術腰包）", maxWeight: 35, slots: 50,  price: 0,    desc: "基礎出勤負重上限 35 kg / 50 格" },
  { tier: 2, name: "I 級輕型突擊包",     maxWeight: 45, slots: 70,  price: 350,  desc: "擴充至 45 kg / 70 格，減緩高負重晃動" },
  { tier: 3, name: "II 級野戰行軍包",    maxWeight: 60, slots: 95,  price: 800,  desc: "擴充至 60 kg / 95 格，適合公園搜打撤" },
  { tier: 4, name: "III 級特勤重裝背囊",  maxWeight: 70, slots: 120, price: 1500, desc: "頂級 70 kg / 120 格，滿載高階戰利品" },
];

// 6 大彈藥包（對應 weapons_data.js AMMO_DATA）
export const AMMO_SHOP_ITEMS = [
  { id: "9mm",    name: "9mm 戰術彈匣 (+60發)",    weight: 0.72, price: 60,  rounds: 60, desc: "適用手槍與衝鋒槍（9mm 口徑）" },
  { id: "556",    name: "5.56mm NATO 彈匣 (+60發)", weight: 1.08, price: 90,  rounds: 60, desc: "適用突擊步槍與輕機槍（5.56mm 口徑）" },
  { id: "762",    name: "7.62mm 穿甲彈匣 (+40發)", weight: 1.04, price: 120, rounds: 40, desc: "適用戰鬥步槍、精準射手與狙擊槍（7.62mm 口徑）" },
  { id: "12g",    name: "12G 霰彈彈藥 (+24發)",    weight: 1.08, price: 85,  rounds: 24, desc: "適用霰彈槍（12 Gauge 口徑）" },
  { id: "338",    name: ".338 狙擊彈匣 (+20發)",   weight: 0.96, price: 160, rounds: 20, desc: "適用重型狙擊槍（.338 口徑，高穿甲）" },
  { id: "rocket", name: "高爆反裝甲火箭 (+1發)",   weight: 1.80, price: 180, rounds: 1,  desc: "補充反裝甲火箭彈（對裝甲車與群怪高爆破）" },
];

export const SHOP_ITEMS = [
  { id: "plate",      name: "抗彈板",       shortName: "抗彈板", icon: "🛡️", dot: "cyan",   price: 80,  cdMs: 8 * 1000,               sub: "+100衣甲", desc: "修補基礎防彈衣護值 +100（上限 200；軀幹中彈扣 70% 護值 / 30% HP）· 冷卻 8s", inQuickBar: true,  isAdrenaline: false },
  { id: "med",        name: "恢復針劑",     shortName: "急救針", icon: "💉", dot: "green",  price: 80,  cdMs: 8 * 1000,               sub: "+30%血",   desc: "立即回復 +30 HP（基礎上限 100）· 冷卻 8s", inQuickBar: true,  isAdrenaline: false },
  { id: "sedative",   name: "神經鎮靜劑",   shortName: "鎮靜劑", icon: "🧪", dot: "cyan",   price: 120, cdMs: 15 * 1000, durMs: SEDATIVE_DURATION_MS, sub: "穩槍45s", desc: "V9.0 新物資：45 秒內槍身晃動減半（×0.5），抵銷殘血與高負重手抖 · 冷卻 15s", inQuickBar: true, isAdrenaline: false },
  { id: "apAmmo",     name: "穿甲彈匣",     shortName: "穿甲彈", icon: "🔥", dot: "red",    price: 150, cdMs: 15 * 1000, durMs: AP_AMMO_DURATION_MS,  sub: "破甲+50%", desc: "V9.0 新物資：30 秒內對護甲與裝甲車傷害 +50% 並附加破甲 · 冷卻 15s", inQuickBar: true, isAdrenaline: false },
  { id: "adrA",       name: "腎上腺素 A 型", shortName: "腎上腺A", buffLabel: "A型", icon: "🔴", dot: "red",    price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "目標+30%", desc: "目標框與命中判定放大 30% · 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true,  isAdrenaline: true },
  { id: "adrB",       name: "腎上腺素 B 型", shortName: "腎上腺B", buffLabel: "B型", icon: "🟡", dot: "yellow", price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "換彈-30%", desc: "換彈速度加快 30%（時間 ×0.7）· 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true,  isAdrenaline: true },
  { id: "adrC",       name: "腎上腺素 C 型", shortName: "腎上腺C", buffLabel: "C型", icon: "🔵", dot: "blue",   price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "散射-30%", desc: "減少子彈散射 30%（散佈 ×0.7）· 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true,  isAdrenaline: true },
  { id: "dungeonKey", name: "副本鑰匙",     shortName: "鑰匙",   icon: "🔑", dot: "gold",   price: 150, cdMs: 0, sub: "普/困用", desc: "立即跳過普通／困難據點 2 小時冷卻時間，直接開啟副本", inQuickBar: false, isAdrenaline: false },
  { id: "hellKey",    name: "地獄副本鑰匙", shortName: "地獄鑰匙", icon: "🗝️", dot: "red",  price: 400, cdMs: 0, dailyLimit: HELL_KEY_DAILY_MAX, dailyKey: "hellKeyBought", sub: "地獄用", desc: `立即跳過地獄級據點 4 小時冷卻時間（單日限購 ${HELL_KEY_DAILY_MAX} 支）`, inQuickBar: false, isAdrenaline: false },
];

export const QUICK_SUPPLY_ITEMS = SHOP_ITEMS.filter((it) => it.inQuickBar);

let deps = null;
let currentTab = "coins";
const nowMs = () => (deps?.now ? deps.now() : Date.now());

export function getTodayKey(ts = nowMs()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function createDefaultInv() {
  return { plate: 0, med: 0, sedative: 0, apAmmo: 0, adrA: 0, adrB: 0, adrC: 0, dungeonKey: 0, hellKey: 0 };
}

export function createDefaultCd() {
  return { plate: 0, med: 0, sedative: 0, apAmmo: 0, adrA: 0, adrB: 0, adrC: 0 };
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
      adReviveCount: 0,
    };
  } else {
    if (typeof state.daily.medCoinCount !== "number") state.daily.medCoinCount = 0;
    if (typeof state.daily.hellKeyBought !== "number") state.daily.hellKeyBought = 0;
    if (typeof state.daily.adReviveCount !== "number") state.daily.adReviveCount = 0;
  }
  return state.daily;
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

export function getLootBagSummary(state) {
  const bag = Array.isArray(state?.lootBag) ? state.lootBag : [];
  let totalCoins = 0;
  let totalWeight = 0;
  bag.forEach((it) => {
    totalCoins += Number(it?.sellCoins || 25);
    totalWeight += Number(it?.weight || 0.25);
  });

  // 納入裝備槍械、隨身補給與備彈重量（對齊實戰負重與圖二 UI 格數顯示）
  let usedSlots = bag.length;
  if (Array.isArray(state?.loadoutIds)) {
    state.loadoutIds.forEach((wid) => {
      if (!wid) return;
      const wData = typeof window !== "undefined" ? window.WeaponDB?.getWeapon?.(wid) : null;
      totalWeight += Number(wData?.weight || 2.2);
    });
  }
  if (state?.inv && typeof state.inv === "object") {
    Object.keys(state.inv).forEach((k) => {
      const cnt = Math.max(0, Number(state.inv[k] || 0));
      if (cnt > 0) {
        usedSlots += 1;
        totalWeight += cnt * (SUPPLY_UNIT_WEIGHT[k] || 0.15);
      }
    });
  }
  if (state?.ammoReserve && typeof state.ammoReserve === "object") {
    Object.keys(state.ammoReserve).forEach((k) => {
      const rounds = Math.max(0, Number(state.ammoReserve[k] || 0));
      if (rounds > 0) {
        usedSlots += 1;
        const unitW = (typeof window !== "undefined" && window.AMMO_DATA?.[k]?.weightPerRound) || AMMO_UNIT_WEIGHT[k] || 0.02;
        totalWeight += rounds * unitW;
      }
    });
  }
  if ((state?.rockets || 0) > 0) {
    usedSlots += 1;
    totalWeight += Math.min(10, state.rockets) * 1.8;
  }

  const bagMeta = getBagMeta(state?.bagTier || 1);
  const maxWeight = Math.max(bagMeta.maxWeight, Number(state?.maxBagWeight || bagMeta.maxWeight));
  const pct = Math.round((totalWeight / Math.max(1, maxWeight)) * 100);
  return {
    tier: bagMeta.tier,
    bagName: bagMeta.name,
    count: bag.length,
    usedSlots,
    maxSlots: bagMeta.slots,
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
  const bag = Array.isArray(st?.lootBag) ? st.lootBag : [];
  if (bag.length === 0) {
    deps.showToast("🎒 背包內目前沒有戰利品可出售", 1500);
    return 0;
  }
  const baseCoins = bag.reduce((s, it) => s + Number(it?.sellCoins || 25), 0);
  const earned = Math.round(baseCoins * bonusMult);
  const count = bag.length;
  st.lootBag = [];
  st.coins = (st.coins || 0) + earned;
  deps.playTone?.("loot");
  deps.showToast(`💰 已出售 ${count} 件戰利品！獲得 ＋${earned} 遊戲幣`, 2000);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return earned;
}

function upgradeBagTier(targetBag) {
  const st = deps.getState();
  if ((st.bagTier || 1) >= targetBag.tier) return;
  if ((st.coins || 0) < targetBag.price) {
    deps.showToast(`🪙 遊戲幣不足（需要 ${targetBag.price} 幣）`, 1500);
    return;
  }
  st.coins -= targetBag.price;
  st.bagTier = targetBag.tier;
  st.maxBagWeight = targetBag.maxWeight;
  deps.playTone?.("loot");
  deps.showToast(`🎒 已升級為【${targetBag.name}】（負重上限 ${targetBag.maxWeight} kg）`, 2200);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

function buyAmmoPack(ammoItem) {
  const st = deps.getState();
  if ((st.coins || 0) < ammoItem.price) {
    deps.showToast(`🪙 遊戲幣不足（需要 ${ammoItem.price} 幣）`, 1400);
    return;
  }
  st.coins -= ammoItem.price;
  if (ammoItem.id === "rocket") {
    st.rockets = (st.rockets || 0) + ammoItem.rounds;
  } else {
    st.ammoReserve = st.ammoReserve || {};
    st.ammoReserve[ammoItem.id] = (st.ammoReserve[ammoItem.id] || 0) + ammoItem.rounds;
  }
  deps.playTone?.("hit");
  deps.showToast(`🔫 已購買 ${ammoItem.name}`, 1500);
  renderShopModal();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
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
  $("tab-shop-pts")?.addEventListener("click", () => switchShopTab("pts"));
  $("tab-shop-coins")?.addEventListener("click", () => switchShopTab("coins"));

  $("btn-daily-signin")?.addEventListener("click", () => {
    const st = deps.getState();
    const daily = ensureDailyReset(st);
    if (daily.signedIn) { deps.showToast("📅 今日已完成簽到"); return; }
    daily.signedIn = true;
    st.coins += DAILY_SIGNIN_COIN;
    deps.playTone?.("hit");
    deps.showToast(`📅 簽到成功！獲得 +${DAILY_SIGNIN_COIN} 遊戲幣`, 2000);
    renderShopModal();
    deps.syncSelf?.(true);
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
    btn.textContent = st.supplyOpen ? "🎒 補給 ▾" : "🎒 補給 ▴";
  }
}

export function switchShopTab(tab) {
  currentTab = tab === "pts" ? "pts" : "coins";
  $("tab-shop-pts")?.classList.toggle("active", currentTab === "pts");
  $("tab-shop-coins")?.classList.toggle("active", currentTab === "coins");
  $("shop-panel-pts")?.classList.toggle("hidden", currentTab !== "pts");
  $("shop-panel-coins")?.classList.toggle("hidden", currentTab !== "coins");
  renderShopModal();
}

export function openShopModal(defaultTab) {
  if (defaultTab) currentTab = defaultTab;
  switchShopTab(currentTab);
  deps?.openModal?.("modal-shop");
}

export function renderShopModal() {
  if (!deps) return;
  const st = deps.getState();
  const daily = ensureDailyReset(st);

  if ($("shop-pts")) $("shop-pts").textContent = st.points;
  if ($("shop-revives")) $("shop-revives").textContent = st.revives;
  if ($("shop-coins")) $("shop-coins").textContent = st.coins;
  if ($("daily-med-info")) {
    $("daily-med-info").textContent = `今日醫療包賺幣：${daily.medCoinCount}/${MEDKIT_COIN_DAILY_MAX} 次（每次 +${MEDKIT_COIN_REWARD}）`;
  }
  const signBtn = $("btn-daily-signin");
  if (signBtn) {
    signBtn.disabled = daily.signedIn;
    signBtn.textContent = daily.signedIn ? "✅ 今日已簽到" : `📅 每日簽到 +${DAILY_SIGNIN_COIN}`;
  }

  // 同步積分商店：技術祕石（機率加成 + 失敗退料保底）與永久防彈盾牌
  const ptsPanel = $("shop-panel-pts");
  if (ptsPanel && !$("pts-dynamic-extras")) {
    const extraWrap = document.createElement("div");
    extraWrap.id = "pts-dynamic-extras";
    extraWrap.innerHTML = `
      <div class="shop-item">
        <div class="shop-item-info">
          <b>💎 技術祕石</b>（持有：<span id="shop-tech-stones">0</span>）
          <div class="muted">合成槍械可投入 0～5 顆：每顆 +12% 成功率，失敗時提高零件退回比例（30%～95%）；地獄副本與高級寶箱亦有機率掉落</div>
        </div>
        <button id="btn-buy-tech-stone" type="button" class="btn-mini accent">${TECH_STONE_PTS_COST} 分</button>
      </div>
      <div class="shop-item">
        <div class="shop-item-info">
          <b>🛡️ 特勤防爆盾牌（永久解鎖）</b><span id="shop-shield-badge" class="muted"></span>
          <div class="muted">永久解鎖長壓舉盾（搭配副武手槍）；正面格擋至破盾後須等 5 分鐘才自動回復</div>
        </div>
        <button id="btn-buy-riot-shield" type="button" class="btn-mini gold">${RIOT_SHIELD_PTS_COST} 分</button>
      </div>`;
    ptsPanel.appendChild(extraWrap);

    $("btn-buy-tech-stone")?.addEventListener("click", () => {
      const s = deps.getState();
      if ((s.points || 0) < TECH_STONE_PTS_COST) {
        deps.showToast(`🏆 積分不足（需要 ${TECH_STONE_PTS_COST} 分）`, 1400);
        return;
      }
      s.points -= TECH_STONE_PTS_COST;
      s.techStones = (s.techStones || 0) + 1;
      deps.playTone?.("hit");
      deps.showToast(`💎 已兌換技術祕石 x1（持有 ${s.techStones}）`, 1500);
      renderShopModal();
      deps.updateHudDom?.();
      deps.syncSelf?.(true);
    });

    $("btn-buy-riot-shield")?.addEventListener("click", () => {
      const s = deps.getState();
      if (s.hasRiotShield) {
        deps.showToast("🛡️ 已永久擁有特勤防爆盾牌", 1400);
        return;
      }
      if ((s.points || 0) < RIOT_SHIELD_PTS_COST) {
        deps.showToast(`🏆 積分不足（需要 ${RIOT_SHIELD_PTS_COST} 分）`, 1400);
        return;
      }
      s.points -= RIOT_SHIELD_PTS_COST;
      s.hasRiotShield = true;
      s.riotHp = deps.RIOT_MAX_HP || 300;
      s.riotBrokenUntil = 0;
      deps.playTone?.("loot");
      deps.showToast("🛡️ 已永久解鎖「特勤防爆盾牌」！長壓左下角即可舉盾", 2400);
      renderShopModal();
      deps.updateHudDom?.();
      deps.syncSelf?.(true);
    });
  }

  if ($("shop-tech-stones")) $("shop-tech-stones").textContent = String(st.techStones || 0);
  const shBtn = $("btn-buy-riot-shield");
  if (shBtn) {
    if (st.hasRiotShield) {
      shBtn.disabled = true;
      shBtn.textContent = "✅ 已永久擁有";
    } else {
      shBtn.disabled = false;
      shBtn.textContent = `${RIOT_SHIELD_PTS_COST} 分`;
    }
  }

  const list = $("coin-shop-list");
  if (!list) return;
  list.innerHTML = "";

  // 1) 常駐顯示：戰術背包狀態、零件／藍圖存量、防彈衣護值與戰利品變現卡
  const lootSum = getLootBagSummary(st);
  const bag = st.lootBag || [];
  const nextBag = BAG_TIERS.find((b) => b.tier === lootSum.tier + 1) || null;
  const p = st.parts || { t1: 0, t2: 0, t3: 0, t4: 0 };
  const tb = st.tierBlueprints || { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  const previewChips = lootSum.count > 0
    ? bag.slice(0, 6).map((it) => {
        const ts = LOOT_TIER_STYLE[it.tier] || LOOT_TIER_STYLE[1];
        return `<span style="color:${ts.color};font-weight:700;">[T${it.tier || 1}] ${escHtml(it.name)}</span>`;
      }).join("、") + (bag.length > 6 ? ` 等 ${bag.length} 件` : "")
    : "目前尚無戰利品（擊毀裝甲車、開啟戰利品箱可獲得）";

  const bagCard = document.createElement("div");
  bagCard.className = "shop-item";
  bagCard.style.borderColor = lootSum.overweight ? "rgba(239, 68, 68, 0.7)" : "rgba(56, 189, 248, 0.55)";
  bagCard.innerHTML = `
    <div class="shop-item-info">
      <b>🎒 ${escHtml(lootSum.bagName)}</b>（${lootSum.usedSlots}/${lootSum.maxSlots} 格 · <span class="coin-num">${lootSum.totalWeight}/${lootSum.maxWeight} kg</span> · 衣甲 <b>${Math.round(st.armorHp ?? 200)}/200</b>）
      <div class="muted">🔩 零件 低:${p.t1 || 0} 中:${p.t2 || 0} 高:${p.t3 || 0} 軍:${p.t4 || 0} · 📜 藍圖 T1:${tb.t1 || 0} T2:${tb.t2 || 0} T3:${tb.t3 || 0} T4:${tb.t4 || 0} T5:${tb.t5 || 0} · 🧩 破碎:${st.brokenBlueprints || 0}</div>
      <div class="muted">${previewChips}</div>
    </div>
    ${lootSum.count > 0
      ? `<button type="button" class="btn-mini gold js-sell-all-loot">💰 變現 +${lootSum.totalCoins}</button>`
      : `<button type="button" class="btn-mini" disabled>空戰利品</button>`}`;
  bagCard.querySelector(".js-sell-all-loot")?.addEventListener("click", () => sellAllLootInShop(1));
  list.appendChild(bagCard);

  // 2) 常駐顯示：下一階戰術背包升級卡
  const upgCard = document.createElement("div");
  upgCard.className = "shop-item";
  upgCard.style.borderColor = "rgba(251, 191, 36, 0.48)";
  if (nextBag) {
    upgCard.innerHTML = `
      <div class="shop-item-info">
        <b>⬆️ 升級背包：${escHtml(nextBag.name)}</b>（上限 ${nextBag.maxWeight} kg / ${nextBag.slots} 格）
        <div class="muted">${nextBag.desc}</div>
      </div>
      <button type="button" class="btn-mini gold js-upg-bag">${nextBag.price} 幣</button>`;
    const uBtn = upgCard.querySelector(".js-upg-bag");
    if ((st.coins || 0) < nextBag.price) uBtn?.classList.add("cant-afford");
    uBtn?.addEventListener("click", () => upgradeBagTier(nextBag));
  } else {
    upgCard.innerHTML = `
      <div class="shop-item-info">
        <b>🏆 戰術背包已達頂階（III 級特勤重裝背囊 · 70 kg）</b>
        <div class="muted">已擁有最高負重容量</div>
      </div>
      <button type="button" class="btn-mini accent" disabled>已滿階</button>`;
  }
  list.appendChild(upgCard);

  // 3) 戰術消耗品與副本鑰匙清單
  SHOP_ITEMS.forEach((item) => {
    const owned = st.inv[item.id] || 0;
    const hasLimit = Boolean(item.dailyLimit && item.dailyKey);
    const boughtToday = hasLimit ? (daily[item.dailyKey] || 0) : 0;
    const soldOut = hasLimit && boughtToday >= item.dailyLimit;
    const limitTag = hasLimit ? ` · 今日 ${boughtToday}/${item.dailyLimit}` : "";

    const row = document.createElement("div");
    row.className = "shop-item";
    row.innerHTML = `
      <div class="shop-item-info">
        <b>${item.icon} ${item.name}</b>（持有：<span class="coin-num">${owned}</span>${limitTag}）
        <div class="muted">${item.desc}</div>
      </div>
      <button type="button" class="btn-mini gold js-buy-item">${soldOut ? "今日已滿" : `${item.price} 幣`}</button>`;
    const btn = row.querySelector(".js-buy-item");
    if (soldOut) {
      if (btn) btn.disabled = true;
    } else if (st.coins < item.price) {
      btn?.classList.add("cant-afford");
    }
    btn?.addEventListener("click", () => buyCoinItem(item));
    list.appendChild(row);
  });

  // 4) 6 大彈藥包販賣區
  AMMO_SHOP_ITEMS.forEach((ammoItem) => {
    const curCount = ammoItem.id === "rocket"
      ? (st.rockets || 0)
      : (st.ammoReserve?.[ammoItem.id] || 0);
    const row = document.createElement("div");
    row.className = "shop-item";
    row.innerHTML = `
      <div class="shop-item-info">
        <b>🔫 ${escHtml(ammoItem.name)}</b>（持有：<span class="coin-num">${curCount}</span> · ${ammoItem.weight} kg）
        <div class="muted">${ammoItem.desc}</div>
      </div>
      <button type="button" class="btn-mini gold js-buy-ammo">${ammoItem.price} 幣</button>`;
    const btn = row.querySelector(".js-buy-ammo");
    if ((st.coins || 0) < ammoItem.price) btn?.classList.add("cant-afford");
    btn?.addEventListener("click", () => buyAmmoPack(ammoItem));
    list.appendChild(row);
  });
}

function buyCoinItem(item) {
  const st = deps.getState();
  const daily = ensureDailyReset(st);

  if (item.dailyLimit && item.dailyKey) {
    const bought = daily[item.dailyKey] || 0;
    if (bought >= item.dailyLimit) {
      deps.showToast(`⏳ ${item.name}今日已達限購上限 (${item.dailyLimit}/${item.dailyLimit})，明日重置`, 1800);
      return;
    }
  }
  if (st.coins < item.price) {
    deps.showToast(`🪙 遊戲幣不足（需要 ${item.price} 幣）`, 1400);
    return;
  }

  st.coins -= item.price;
  st.inv[item.id] = (st.inv[item.id] || 0) + 1;
  if (item.dailyLimit && item.dailyKey) {
    daily[item.dailyKey] = (daily[item.dailyKey] || 0) + 1;
  }

  deps.playTone?.("hit");
  const quotaMsg = item.dailyLimit && item.dailyKey
    ? ` · 今日 ${daily[item.dailyKey]}/${item.dailyLimit}`
    : "";
  deps.showToast(`✅ 已購買 ${item.name}（持有 ${st.inv[item.id]}${quotaMsg}）`, 1400);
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
  if ((st.inv[item.id] || 0) <= 0) {
    deps.showToast(`${item.icon} 沒有${item.name}，請至遊戲幣商店購買`, 1500);
    return;
  }

  // 抗彈板：修補基礎防彈衣護值 +100（上限 200）
  if (item.id === "plate") {
    const maxArmor = st.maxArmorHp || 200;
    if ((st.armorHp ?? maxArmor) >= maxArmor) {
      deps.showToast(`🛡️ 防彈衣護值已滿 (${maxArmor}/${maxArmor})`, 1200);
      return;
    }
    const cdLeft = (st.itemCdUntil.plate || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 抗彈板冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.plate -= 1;
    const before = st.armorHp ?? 0;
    st.armorHp = Math.min(maxArmor, before + 100);
    st.itemCdUntil.plate = now + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`🛡️ 已裝入抗彈板 +${st.armorHp - before} 護值（${st.armorHp}/${maxArmor}）`, 1500);
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "med") {
    if (st.hp >= 100) { deps.showToast("💚 血量已滿 (100/100)", 1200); return; }
    const cdLeft = (st.itemCdUntil.med || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 恢復針劑冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.med -= 1;
    const before = st.hp;
    st.hp = Math.min(100, st.hp + 30);
    st.itemCdUntil.med = now + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`💉 已施打恢復針劑 +${st.hp - before} HP`, 1500);
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "sedative") {
    if (now < (st.sedativeUntil || 0)) {
      deps.showToast(`🧪 神經鎮靜劑生效中（剩 ${Math.ceil((st.sedativeUntil - now) / 1000)}s）`, 1300);
      return;
    }
    const cdLeft = (st.itemCdUntil.sedative || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 神經鎮靜劑冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.sedative -= 1;
    st.sedativeUntil = now + item.durMs;
    st.itemCdUntil.sedative = st.sedativeUntil + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast("🧪 神經鎮靜劑啟動！45 秒內晃動減半", 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "apAmmo") {
    if (now < (st.apAmmoUntil || 0)) {
      deps.showToast(`🔥 穿甲彈匣生效中（剩 ${Math.ceil((st.apAmmoUntil - now) / 1000)}s）`, 1300);
      return;
    }
    const cdLeft = (st.itemCdUntil.apAmmo || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 穿甲彈匣冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.apAmmo -= 1;
    st.apAmmoUntil = now + item.durMs;
    st.itemCdUntil.apAmmo = st.apAmmoUntil + item.cdMs;
    deps.playTone?.("reload");
    deps.showToast("🔥 裝填穿甲彈匣！30 秒內對護甲／裝甲車傷害 +50%", 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
    return;
  }

  if (item.isAdrenaline) {
    const activeId = getActiveAdrenaline(st, now);
    if (activeId) {
      const rem = Math.ceil((st.activeBuff.endAt - now) / 1000);
      deps.showToast(`⚠️ 同時僅限 1 種功能針劑生效（${st.activeBuff.label} 剩 ${rem}s）`, 1600);
      return;
    }
    const cdLeft = (st.itemCdUntil[item.id] || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ ${item.name} 冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv[item.id] -= 1;
    const endAt = now + item.durMs;
    st.activeBuff = { id: item.id, label: item.buffLabel, dot: item.dot, endAt };
    st.itemCdUntil[item.id] = endAt + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`${item.icon} ${item.name} 啟動！${item.sub}（30s）`, 1800);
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
  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const count = st.inv[item.id] || 0;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sp-slot dot-${item.dot}` + (count <= 0 ? " empty" : "");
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

  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const btn = wrap.querySelector(`.sp-slot[data-item-id="${item.id}"]`);
    if (!btn) return;
    const subEl = btn.querySelector(".sp-sub");
    const count = st.inv[item.id] || 0;
    const isSedActive = item.id === "sedative" && now < (st.sedativeUntil || 0);
    const isApActive = item.id === "apAmmo" && now < (st.apAmmoUntil || 0);
    const isThisActive = activeId === item.id || isSedActive || isApActive;
    const cdUntil = st.itemCdUntil[item.id] || 0;
    const inCd = !isThisActive && now < cdUntil;
    const blockedByOther = item.isAdrenaline && activeId && !isThisActive;

    btn.classList.toggle("buff-active", isThisActive);
    btn.classList.toggle("on-cd", inCd || Boolean(blockedByOther));
    btn.classList.toggle("empty", count <= 0 && !isThisActive);
    if (!subEl) return;
    if (isSedActive) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.sedativeUntil - now) / 1000))}s · x${count}`;
    } else if (isApActive) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.apAmmoUntil - now) / 1000))}s · x${count}`;
    } else if (activeId === item.id && st.activeBuff) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.activeBuff.endAt - now) / 1000))}s · x${count}`;
    } else if (inCd) {
      subEl.textContent = `CD ${Math.max(1, Math.ceil((cdUntil - now) / 1000))}s · x${count}`;
    } else {
      subEl.textContent = `${item.sub} · x${count}`;
    }
  });
}
