// ==========================================================
// GLOBAL AR HUNT v10.0 - 整合式背包、彈藥堆疊與個人倉庫 UI 模組 (bag_ui.js)
// 從 game.js 拆出瘦身：
// 1. 包包／軍械／個人倉庫三頁籤統一內嵌於 #modal-bag 切換，不中斷不跳出
// 2. 各口徑備彈與火箭彈以堆疊卡片顯示於「戰術物資」，支援批次出售與進出個人倉庫
// 3. 保留 Minecraft 紙娃娃預覽、6 格投擲快捷配置與 PvP 受擊倉庫鎖定
// ==========================================================
import { $, clamp, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import {
  QUICK_THROWABLE_MAX, THROWABLE_SHOP_ITEMS, getMonthKey, getLootBagSummary,
} from "./shop.js?v=9.0";
import { drawPaperdollPreview } from "./sprites.js?v=10.0";
import { grantRandomCraftParts } from "./dungeon.js?v=10.0";

const AMMO_META = {
  "9mm":  { name: "9mm 彈藥",    icon: "🔸", batch: 30, unitSell: 0.4, unitWeight: 0.012 },
  "556":  { name: "5.56mm 彈藥", icon: "🔸", batch: 30, unitSell: 0.5, unitWeight: 0.015 },
  "762":  { name: "7.62mm 彈藥", icon: "🟠", batch: 20, unitSell: 0.8, unitWeight: 0.022 },
  "12g":  { name: "12G 霰彈",    icon: "🔴", batch: 12, unitSell: 1.5, unitWeight: 0.045 },
  "338":  { name: ".338 狙擊彈", icon: "🟡", batch: 10, unitSell: 2.5, unitWeight: 0.040 },
  "40mm": { name: "40mm 榴彈",   icon: "💥", batch: 1,  unitSell: 25,  unitWeight: 0.25 },
};

const INV_NAMES = {
  frag:       { name: "破片手榴彈", icon: "💣", sell: 30,  cat: "tactical" },
  flash:      { name: "戰術閃光彈", icon: "⚡", sell: 22,  cat: "tactical" },
  smoke:      { name: "戰術煙霧彈", icon: "💨", sell: 22,  cat: "tactical" },
  med:        { name: "醫療針劑",   icon: "💉", sell: 40,  cat: "tactical" },
  plate:      { name: "抗彈板",     icon: "🛡️", sell: 40,  cat: "tactical" },
  sedative:   { name: "神經鎮靜劑", icon: "🧪", sell: 60,  cat: "tactical" },
  apAmmo:     { name: "穿甲彈匣",   icon: "🔥", sell: 75,  cat: "tactical" },
  adrA:       { name: "腎上腺素A",  icon: "🔴", sell: 50,  cat: "tactical" },
  adrB:       { name: "腎上腺素B",  icon: "🟡", sell: 50,  cat: "tactical" },
  adrC:       { name: "腎上腺素C",  icon: "🔵", sell: 50,  cat: "tactical" },
  dungeonKey: { name: "副本鑰匙",   icon: "🔑", sell: 75,  cat: "tactical" },
  hellKey:    { name: "地獄鑰匙",   icon: "🗝️", sell: 200, cat: "tactical" },
};

let ctx = {
  getState: () => null,
  now: () => Date.now(),
  MAX_ARMOR_HP: 200,
  HELMET_TIERS: {},
  STASH_MAX_WEIGHT: 200,
  STASH_MAX_SLOTS: 150,
  ensureCraftPartsObj: () => ({}),
  ensureTierBlueprints: () => ({ t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 }),
  renderArmoryModal: () => {},
  openModal: () => {},
  playTone: () => {},
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
};

let activeBagCat = "all";
let selectedBagItemKey = null;

export function initBagUi(options) {
  ctx = { ...ctx, ...options };
}

export function setActiveBagCat(cat) {
  activeBagCat = cat || "all";
  selectedBagItemKey = null;
}

function getQuickThrowableTotal(st) {
  const qt = st.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  return (Number(qt.flash) || 0) + (Number(qt.smoke) || 0) + (Number(qt.frag) || 0);
}

// ── 統一內嵌切換：包包 / 槍械 / 倉庫（全部留在 #modal-bag 內不跳出） ──
export function openBagModal(view = "bag") {
  const st = ctx.getState();
  if (!st) return;
  const now = ctx.now();

  if ((view === "armory" || view === "stash") && st.inDungeon) {
    ctx.showToast(view === "armory" ? "🚫 副本與突圍進行中禁止開啟槍械頁面" : "🚫 副本與突圍進行中禁止開啟個人倉庫", 2000);
    return;
  }

  document.querySelectorAll(".bag-side-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.bagNav === view);
  });
  $("bag-view-bag")?.classList.toggle("hidden", view !== "bag");
  $("bag-view-armory")?.classList.toggle("hidden", view !== "armory");
  $("bag-view-stash")?.classList.toggle("hidden", view !== "stash");

  if ($("bag-modal-title")) {
    $("bag-modal-title").textContent = view === "armory"
      ? "🔫 軍械合成工坊與內嵌改裝"
      : (view === "stash" ? "📦 個人倉庫（死亡不掉落）" : "🎒 戰術背包與角色外觀");
  }

  if (view === "armory") ctx.renderArmoryModal();
  else if (view === "stash") renderStashView(now);
  else renderBagView();

  ctx.openModal("modal-bag");
}

function buildBagItemList() {
  const st = ctx.getState();
  if (!st) return [];
  const items = [];
  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();

  // 1) 戰術物資：道具與補給品
  Object.keys(INV_NAMES).forEach((id) => {
    const cnt = Number(st.inv?.[id] || 0);
    if (cnt > 0) items.push({ key: `inv_${id}`, kind: "inv", id, count: cnt, ...INV_NAMES[id] });
  });

  // 2) V10.0 戰術物資：各口徑彈藥堆疊與反裝甲火箭彈
  Object.keys(AMMO_META).forEach((cal) => {
    const cnt = Math.max(0, Math.floor(Number(st.ammoReserve?.[cal] || 0)));
    if (cnt > 0) {
      const m = AMMO_META[cal];
      const batch = Math.min(m.batch, cnt);
      items.push({
        key: `ammo_${cal}`,
        kind: "ammo",
        id: cal,
        count: cnt,
        batch,
        unitWeight: m.unitWeight,
        name: m.name,
        icon: m.icon,
        sell: Math.max(1, Math.round(m.unitSell * batch)),
        cat: "tactical",
        isAmmo: true,
      });
    }
  });

  const rocketCnt = Math.max(0, Math.floor(Number(st.rockets || 0)));
  if (rocketCnt > 0) {
    items.push({
      key: "ammo_rocket",
      kind: "rocket",
      id: "rocket",
      count: rocketCnt,
      batch: 1,
      unitWeight: 1.4,
      name: "反裝甲火箭彈",
      icon: "🚀",
      sell: 45,
      cat: "tactical",
      isAmmo: true,
    });
  }

  // 3) 五級細項零件
  const allParts = Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : [];
  allParts.forEach((pt) => {
    const cnt = Number(cp[pt.id] || 0);
    if (cnt > 0) {
      items.push({
        key: `cp_${pt.id}`,
        kind: "craftPart",
        id: pt.id,
        count: cnt,
        name: `[T${pt.tier}]${pt.name?.zh || pt.id}`,
        icon: pt.icon || "🔩",
        sell: Math.max(8, Math.round(pt.baseCoins * 0.5)),
        cat: "parts",
      });
    }
  });

  // 4) 藍圖與破碎藍圖
  ["t1", "t2", "t3", "t4", "t5"].forEach((k, i) => {
    const cnt = Number(tb[k] || 0);
    if (cnt > 0) items.push({ key: `bp_${k}`, kind: "bp", id: k, count: cnt, name: `T${i + 1}藍圖`, icon: "📜", sell: (i + 1) * 35, cat: "blueprint" });
  });
  if ((st.brokenBlueprints || 0) > 0) {
    items.push({ key: "bp_broken", kind: "brokenBp", id: "broken", count: st.brokenBlueprints, name: "破碎藍圖", icon: "🧩", sell: 10, cat: "blueprint" });
  }

  // 5) 重要物品
  if ((st.techStones || 0) > 0) items.push({ key: "sp_stone", kind: "special", id: "techStones", count: st.techStones, name: "技術祕石", icon: "💎", sell: 0, cat: "special" });
  if ((st.revives || 0) > 0) items.push({ key: "sp_revive", kind: "special", id: "revives", count: st.revives, name: "立即復活卷", icon: "🎟️", sell: 0, cat: "special" });
  if (st.lotteryTicketMonth === getMonthKey()) {
    items.push({ key: "sp_lottery", kind: "special", id: "lottery", count: 1, name: `${st.lotteryTicketMonth}彩券`, icon: "🎰", sell: 0, cat: "special" });
  }

  // 6) 戰利品
  (st.lootBag || []).forEach((lt, idx) => {
    items.push({
      key: `loot_${idx}`, kind: "loot", id: idx, count: 1,
      name: lt.name || "戰利品", icon: "📦", sell: Number(lt.sellCoins || 25), cat: "tactical", raw: lt,
    });
  });

  return items;
}

function renderQuickThrowableConfig() {
  const st = ctx.getState();
  const bagView = $("bag-view-bag");
  if (!st || !bagView) return;

  let box = $("bag-throwable-config");
  if (!box) {
    box = document.createElement("div");
    box.id = "bag-throwable-config";
    box.className = "stats-box";
    box.style.margin = "0 0 8px 0";
    const catTabs = bagView.querySelector(".bag-cat-tabs");
    if (catTabs) bagView.insertBefore(box, catTabs);
    else bagView.appendChild(box);
  }

  const qt = st.quickThrowables || (st.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  const totalEq = getQuickThrowableTotal(st);
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
      <b>💣 快捷欄投擲配置（0 冷卻）</b>
      <span style="color:#fde047;font-weight:800;">${totalEq} / ${QUICK_THROWABLE_MAX} 顆</span>
    </div>
    <div style="display:flex;flex-direction:column;gap:4px;" id="qt-rows"></div>`;

  const rowsWrap = box.querySelector("#qt-rows");
  THROWABLE_SHOP_ITEMS.forEach((ti) => {
    const bagCnt = Number(st.inv?.[ti.id] || 0);
    const eqCnt = Number(qt[ti.id] || 0);
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;";
    row.innerHTML = `
      <span>${ti.icon} ${ti.name} <span class="muted">(包:${bagCnt})</span></span>
      <span style="display:flex;align-items:center;gap:5px;">
        <button type="button" class="btn-mini js-qt-sub" ${eqCnt <= 0 ? "disabled" : ""}>−</button>
        <b style="min-width:16px;text-align:center;">${eqCnt}</b>
        <button type="button" class="btn-mini gold js-qt-add" ${(bagCnt <= 0 || totalEq >= QUICK_THROWABLE_MAX) ? "disabled" : ""}>+</button>
      </span>`;
    row.querySelector(".js-qt-sub")?.addEventListener("click", () => {
      if ((qt[ti.id] || 0) <= 0) return;
      qt[ti.id] -= 1;
      st.inv[ti.id] = (st.inv[ti.id] || 0) + 1;
      renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
    });
    row.querySelector(".js-qt-add")?.addEventListener("click", () => {
      if ((st.inv?.[ti.id] || 0) <= 0 || getQuickThrowableTotal(st) >= QUICK_THROWABLE_MAX) return;
      st.inv[ti.id] -= 1;
      qt[ti.id] = (qt[ti.id] || 0) + 1;
      renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
    });
    rowsWrap?.appendChild(row);
  });
}

export function renderBagView() {
  const st = ctx.getState();
  if (!st) return;

  const hMeta = ctx.HELMET_TIERS[st.helmetTier];
  if ($("slot-helmet-val")) $("slot-helmet-val").textContent = st.helmetHp > 0 && hMeta ? `T${st.helmetTier} (${Math.round(st.helmetHp)})` : "無";
  const maxArm = st.maxArmorHp || ctx.MAX_ARMOR_HP;
  if ($("slot-vest-val")) $("slot-vest-val").textContent = `${Math.round(st.armorHp)}/${maxArm}`;
  const bagSum = getLootBagSummary(st);
  if ($("slot-pack-val")) $("slot-pack-val").textContent = `T${st.bagTier} · ${bagSum.maxWeight}kg`;

  drawPaperdollPreview($("paperdoll-canvas"), st.appearance, {
    helmetTier: st.helmetHp > 0 ? st.helmetTier : 0,
    armorHp: st.armorHp,
    bagTier: st.bagTier,
  });

  renderQuickThrowableConfig();

  const grid = $("bag-item-grid");
  const actBox = $("bag-item-actions");
  if (!grid) return;
  const all = buildBagItemList();
  const filtered = activeBagCat === "all" ? all : all.filter((it) => it.cat === activeBagCat);

  grid.innerHTML = "";
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:12px 0;">此分類目前沒有物品</div>`;
    actBox?.classList.add("hidden");
    return;
  }

  filtered.forEach((it) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "bag-item-card"
      + (it.isAmmo ? " ammo-card" : "")
      + (selectedBagItemKey === it.key ? " selected" : "");
    card.innerHTML = `<span>${it.icon}</span><b>${escHtml(it.name)}</b><span>x${it.count}</span>`;
    card.addEventListener("click", () => {
      selectedBagItemKey = it.key;
      renderBagView();
      renderBagItemActions(it);
    });
    grid.appendChild(card);
  });

  const sel = filtered.find((it) => it.key === selectedBagItemKey);
  if (sel) renderBagItemActions(sel);
  else actBox?.classList.add("hidden");
}

function renderBagItemActions(it) {
  const st = ctx.getState();
  const actBox = $("bag-item-actions");
  if (!st || !actBox || !it) return;
  actBox.classList.remove("hidden");

  const batchTxt = (it.kind === "ammo" || it.kind === "rocket") && it.batch > 1 ? ` x${it.batch}` : "";
  const canDeposit = !st.inDungeon && ctx.now() >= st.stashCombatLockUntil
    && (it.kind === "loot" || it.kind === "inv" || it.kind === "craftPart" || it.kind === "ammo" || it.kind === "rocket");

  actBox.innerHTML = `
    <div><b>${it.icon} ${escHtml(it.name)}</b>（持有 x${it.count}）</div>
    <div class="dg-tool-row" style="margin:2px 0 0 0;">
      ${it.sell > 0 ? `<button type="button" class="btn-mini gold js-bag-sell">💰 出售${batchTxt} (+${it.sell}幣)</button>` : ""}
      ${it.kind === "loot" || it.kind === "bp" ? `<button type="button" class="btn-mini js-bag-dismantle">♻️ 分解</button>` : ""}
      ${it.kind === "craftPart" || it.kind === "bp" || it.kind === "brokenBp" ? `<button type="button" class="btn-mini accent js-bag-craft">🔧 前往合成</button>` : ""}
      ${canDeposit ? `<button type="button" class="btn-mini ally js-bag-stash">📦 存入${batchTxt}</button>` : ""}
    </div>`;

  actBox.querySelector(".js-bag-sell")?.addEventListener("click", () => {
    if (it.kind === "loot") st.lootBag.splice(it.id, 1);
    else if (it.kind === "inv") st.inv[it.id] = Math.max(0, (st.inv[it.id] || 0) - 1);
    else if (it.kind === "craftPart") st.craftParts[it.id] = Math.max(0, (st.craftParts[it.id] || 0) - 1);
    else if (it.kind === "bp") st.tierBlueprints[it.id] = Math.max(0, (st.tierBlueprints[it.id] || 0) - 1);
    else if (it.kind === "brokenBp") st.brokenBlueprints = Math.max(0, st.brokenBlueprints - 1);
    else if (it.kind === "ammo") st.ammoReserve[it.id] = Math.max(0, (st.ammoReserve[it.id] || 0) - it.batch);
    else if (it.kind === "rocket") st.rockets = Math.max(0, (st.rockets || 0) - 1);

    st.coins += it.sell;
    selectedBagItemKey = null;
    ctx.playTone("loot");
    ctx.showToast(`💰 已出售【${it.name}${batchTxt}】＋${it.sell} 幣`, 1500);
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });

  actBox.querySelector(".js-bag-dismantle")?.addEventListener("click", () => {
    if (it.kind === "loot") {
      const tier = clamp(Number(it.raw?.tier || 1), 1, 5);
      st.lootBag.splice(it.id, 1);
      const gained = grantRandomCraftParts(st, 1, tier, tier);
      ctx.showToast(`♻️ 已分解為 ${gained.join(" ")}`, 1600);
    } else if (it.kind === "bp") {
      st.tierBlueprints[it.id] = Math.max(0, (st.tierBlueprints[it.id] || 0) - 1);
      st.brokenBlueprints += 2;
      ctx.showToast("♻️ 已分解為 🧩 破碎藍圖 x2", 1600);
    }
    selectedBagItemKey = null;
    ctx.playTone("reload");
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });

  actBox.querySelector(".js-bag-craft")?.addEventListener("click", () => openBagModal("armory"));

  actBox.querySelector(".js-bag-stash")?.addEventListener("click", () => {
    if (st.stash.length >= ctx.STASH_MAX_SLOTS) {
      ctx.showToast("📦 個人倉庫格數已滿", 1500);
      return;
    }
    if (it.kind === "loot") {
      const removed = st.lootBag.splice(it.id, 1)[0];
      if (removed) st.stash.push({ kind: "loot", name: removed.name, weight: removed.weight || 0.3, raw: removed });
    } else if (it.kind === "inv") {
      st.inv[it.id] -= 1;
      st.stash.push({ kind: "inv", id: it.id, name: it.name, icon: it.icon, weight: 0.2 });
    } else if (it.kind === "craftPart") {
      st.craftParts[it.id] -= 1;
      st.stash.push({ kind: "craftPart", id: it.id, name: it.name, icon: it.icon, weight: 0.18 });
    } else if (it.kind === "ammo") {
      const take = Math.min(it.batch, Number(st.ammoReserve[it.id] || 0));
      if (take <= 0) return;
      st.ammoReserve[it.id] -= take;
      st.stash.push({
        kind: "ammo", id: it.id, count: take,
        name: `${it.name} x${take}`, icon: it.icon,
        weight: Number(Math.max(0.05, take * (it.unitWeight || 0.015)).toFixed(2)),
      });
    } else if (it.kind === "rocket") {
      if ((st.rockets || 0) <= 0) return;
      st.rockets -= 1;
      st.stash.push({ kind: "rocket", id: "rocket", count: 1, name: "反裝甲火箭彈", icon: "🚀", weight: 1.4 });
    }
    selectedBagItemKey = null;
    ctx.playTone("hit");
    ctx.showToast("📦 已存入個人倉庫（死亡不掉落）", 1500);
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });
}

export function renderStashView(now = ctx.now()) {
  const st = ctx.getState();
  if (!st) return;
  const lockBanner = $("stash-lock-banner");
  const capEl = $("stash-cap-info");
  const grid = $("stash-item-grid");
  const locked = now < st.stashCombatLockUntil;

  if (lockBanner) {
    if (locked) {
      lockBanner.classList.remove("hidden");
      lockBanner.textContent = `🔒 PvP 戰鬥受擊鎖定中：每中一槍重新計算 1 分鐘（剩 ${fmtMMSS(st.stashCombatLockUntil - now)}）`;
    } else {
      lockBanner.classList.add("hidden");
    }
  }

  const stashW = st.stash.reduce((s, it) => s + Number(it.weight || 0.25), 0);
  if (capEl) {
    capEl.textContent = `可用 ${(ctx.STASH_MAX_WEIGHT - stashW).toFixed(1)}kg / ${ctx.STASH_MAX_SLOTS - st.stash.length} 格（已存 ${stashW.toFixed(1)}/${ctx.STASH_MAX_WEIGHT}kg）`;
  }
  if (!grid) return;
  grid.innerHTML = "";

  if (st.stash.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:12px 0;">個人倉庫目前為空（可於包包頁點選物資存入）</div>`;
    return;
  }

  st.stash.forEach((it, idx) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "bag-item-card" + (it.kind === "ammo" || it.kind === "rocket" ? " ammo-card" : "");
    card.disabled = locked;
    card.innerHTML = `<span>${it.icon || "📦"}</span><b>${escHtml(it.name || "物資")}</b><span>點擊取出</span>`;
    card.addEventListener("click", () => {
      if (ctx.now() < st.stashCombatLockUntil) return;
      const item = st.stash.splice(idx, 1)[0];
      if (!item) return;
      if (item.kind === "loot" && item.raw) st.lootBag.push(item.raw);
      else if (item.kind === "inv" && item.id) st.inv[item.id] = (st.inv[item.id] || 0) + 1;
      else if (item.kind === "craftPart" && item.id) ctx.ensureCraftPartsObj()[item.id] = (st.craftParts[item.id] || 0) + 1;
      else if (item.kind === "ammo" && item.id) st.ammoReserve[item.id] = (st.ammoReserve[item.id] || 0) + Math.max(1, Number(item.count || 1));
      else if (item.kind === "rocket") st.rockets = (st.rockets || 0) + Math.max(1, Number(item.count || 1));

      ctx.playTone("hit");
      ctx.showToast(`🎒 已從倉庫取出【${item.name}】`, 1400);
      renderStashView(ctx.now()); ctx.updateHudDom(); ctx.syncSelf(true);
    });
    grid.appendChild(card);
  });
}
