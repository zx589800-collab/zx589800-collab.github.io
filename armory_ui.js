// ==========================================================
// GLOBAL AR HUNT v10.0 - 軍械合成工坊與槍械改裝 UI 模組 (armory_ui.js)
// 從 game.js 拆出瘦身：
// 1. 直接內嵌於整合背包 #bag-view-armory，進入改裝後按「返回軍械」無縫回到背包槍械頁
// 2. 保留 T1~T5 五級細項零件合成、技術祕石調整、破碎藍圖重鑄、配件合成與槍聲試聽
// ==========================================================
import { $, clamp, escHtml } from "./utils.js?v=9.0";
import { SOUND_STYLES, getSoundStyle, setSoundStyle } from "./audio.js?v=9.0";

const CRAFT_BASE_RATE = { 1: 80, 2: 65, 3: 45, 4: 30, 5: 20 };
const STONE_RATE_BONUS = 12;
const STONE_REFUND_RATES = [0.30, 0.45, 0.60, 0.75, 0.85, 0.95];
const REFORGE_COSTS = { 1: 3, 2: 6, 3: 12, 4: 20, 5: 35 };

const MOD_SLOT_LABELS = {
  optic: "瞄準鏡",
  muzzle: "槍口",
  grip: "握把",
  mag: "彈匣",
  stock: "槍托",
  laser: "側軌雷射",
  barrel: "槍管護木",
};

const ARMORY_CATS = [
  { id: "all", label: "全部" },
  { id: "pistol", label: "手槍" },
  { id: "smg", label: "衝鋒" },
  { id: "shotgun", label: "霰彈" },
  { id: "ar", label: "突擊" },
  { id: "br", label: "戰步" },
  { id: "lmg", label: "機槍" },
  { id: "dmr", label: "射手" },
  { id: "sniper", label: "狙擊" },
  { id: "launcher", label: "重武" },
];

const TIER_COLORS = {
  1: { color: "#e2e8f0", label: "T1 制式" },
  2: { color: "#60a5fa", label: "T2 精良" },
  3: { color: "#c084fc", label: "T3 特勤" },
  4: { color: "#fbbf24", label: "T4 實驗" },
};

let ctx = {
  getState: () => null,
  WEAPON_CATALOG: [],
  WEAPON_MAP: new Map(),
  DEFAULT_WEAPONS: [],
  isHeavyWeapon: () => false,
  isWeaponOwned: () => false,
  isModOwned: () => false,
  isAttachmentAllowedForWeapon: () => true,
  getComputedWeaponStats: () => null,
  getSlotWeapon: () => null,
  getCurrentWeapon: () => null,
  ensureCraftPartsObj: () => ({}),
  ensureTierBlueprints: () => ({ t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 }),
  getWeaponCraftRecipe: () => [],
  getAttachmentCraftRecipe: () => [],
  getCraftPartName: (id) => id,
  findAvailableBlueprint: () => ({ ok: false }),
  startWeaponEquip: () => {},
  syncDistanceWheelPanel: () => {},
  renderWeaponStrip: () => {},
  openBagModal: () => {},
  openModal: () => {},
  playTone: () => {},
  playGunshot: () => {},
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
};

let armoryFilterCat = "all";
let selectedModWeaponId = "";
let weaponStonePicks = Object.create(null);

export function initArmoryUi(options) {
  ctx = { ...ctx, ...options };
  selectedModWeaponId = ctx.DEFAULT_WEAPONS?.[0]?.id || "A01";
}

function equipWeaponToSlot(w, targetSlot) {
  const st = ctx.getState();
  if (!st || !w) return;

  if (w.cat === "pistol") {
    st.loadoutIds[2] = w.id;
    const comp = ctx.getComputedWeaponStats(w.id);
    st.ammo[2] = comp.mag;
    st.weaponIdx = 2;
    st.spreadDeg = comp.spread;
    ctx.showToast(`🔫 已裝備副武【${w.name}】`, 1500);
  } else if (ctx.isHeavyWeapon(w)) {
    st.loadoutIds[0] = w.id;
    st.loadoutIds[1] = null;
    const comp = ctx.getComputedWeaponStats(w.id);
    st.ammo[0] = comp.mag;
    st.ammo[1] = 0;
    st.weaponIdx = 0;
    st.spreadDeg = comp.spread;
    ctx.showToast(`⚠️ 重武器【${w.name}】僅能作為單一主武器，已卸除主武 2`, 2200);
  } else {
    const slot = targetSlot === 1 ? 1 : 0;
    if (slot === 1 && ctx.isHeavyWeapon(ctx.getSlotWeapon(0))) {
      ctx.showToast("⚠️ 主武 1 已裝備重武器，請先替換主武 1 才可裝備雙主武", 2000);
      return;
    }
    const other = slot === 0 ? 1 : 0;
    if (st.loadoutIds[other] === w.id) {
      st.loadoutIds[other] = st.loadoutIds[slot];
      st.ammo[other] = st.ammo[slot];
    }
    st.loadoutIds[slot] = w.id;
    const comp = ctx.getComputedWeaponStats(w.id);
    st.ammo[slot] = comp.mag;
    st.weaponIdx = slot;
    st.spreadDeg = comp.spread;
    ctx.showToast(`🔫 已裝備【${w.name}】至主武 ${slot + 1}`, 1500);
  }

  selectedModWeaponId = w.id;
  st.heldThrowable = null;
  st.fragEquipped = false;
  ctx.startWeaponEquip(ctx.getCurrentWeapon(), false);
  ctx.playTone("reload");
  ctx.syncDistanceWheelPanel();
  ctx.renderWeaponStrip();
  renderArmoryModal();
  ctx.updateHudDom();
  ctx.syncSelf(true);
}

function craftWeapon(w) {
  const st = ctx.getState();
  if (!st || !w) return;
  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();
  const bpInfo = ctx.findAvailableBlueprint(w);

  if (!bpInfo.ok) {
    ctx.showToast(`📜 缺少 T${w.tier} 藍圖（可通關副本或用破碎藍圖重鑄）`, 2200);
    return;
  }

  const recipe = ctx.getWeaponCraftRecipe(w);
  for (const req of recipe) {
    if ((cp[req.partId] || 0) < req.count) {
      ctx.showToast(`🔩 ${ctx.getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2200);
      return;
    }
  }

  const maxAllowedStones = Math.min(5, Math.max(0, st.techStones || 0));
  const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxAllowedStones);
  if (stonesUsed > 0 && st.techStones < stonesUsed) {
    ctx.showToast(`💎 技術祕石不足（現有 ${st.techStones} 顆）`, 2000);
    return;
  }

  if (bpInfo.kind === "specific") st.blueprints[w.id] -= 1;
  else if (bpInfo.kind === "tier") tb[bpInfo.key] -= 1;
  else if (bpInfo.kind === "uni") st.uniBlueprints -= 1;
  else if (bpInfo.kind === "t5") tb.t5 -= 1;

  recipe.forEach((req) => { cp[req.partId] = Math.max(0, (cp[req.partId] || 0) - req.count); });
  st.techStones -= stonesUsed;
  weaponStonePicks[w.id] = 0;

  const baseRate = (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0);
  const finalRate = Math.min(100, baseRate + stonesUsed * STONE_RATE_BONUS);

  if (Math.random() * 100 < finalRate) {
    if (!st.ownedWeapons.includes(w.id)) st.ownedWeapons.push(w.id);
    ctx.playTone("loot");
    ctx.showToast(`🔧 合成成功（成功率 ${finalRate}%）！已打造【${w.name}】！`, 2400);
    equipWeaponToSlot(w, w.slot);
  } else {
    const refundRatio = STONE_REFUND_RATES[stonesUsed] ?? 0.30;
    const refundTags = [];
    recipe.forEach((req) => {
      const back = Math.ceil(req.count * refundRatio);
      cp[req.partId] = (cp[req.partId] || 0) + back;
      refundTags.push(`${ctx.getCraftPartName(req.partId)}x${back}`);
    });
    const brokenGain = clamp(w.tier || 1, 1, 5);
    st.brokenBlueprints = (st.brokenBlueprints || 0) + brokenGain;
    ctx.playTone("hurt");
    ctx.showToast(`💥 合成失敗（成功率 ${finalRate}%）！退回 ${refundTags.join("、")}，獲得 🧩破碎藍圖x${brokenGain}`, 3400);
    renderArmoryModal();
    ctx.updateHudDom();
    ctx.syncSelf(true);
  }
}

function reforgeBlueprint(tier) {
  const st = ctx.getState();
  const cost = REFORGE_COSTS[tier];
  if (!st || !cost) return;
  if ((st.brokenBlueprints || 0) < cost) {
    ctx.showToast(`🧩 破碎藍圖不足（重鑄 T${tier} 藍圖需 ${cost} 片，現有 ${st.brokenBlueprints || 0} 片）`, 2000);
    return;
  }
  const tb = ctx.ensureTierBlueprints();
  st.brokenBlueprints -= cost;
  tb[`t${tier}`] = (tb[`t${tier}`] || 0) + 1;
  ctx.playTone("loot");
  ctx.showToast(`✨ 重鑄成功！已消耗 ${cost} 片破碎藍圖合成【T${tier} 藍圖】x1`, 2200);
  renderArmoryModal();
  ctx.updateHudDom();
  ctx.syncSelf(true);
}

function ensureWeaponModModal() {
  let modal = $("modal-weapon-mod");
  if (modal) return modal;
  const bd = $("modal-backdrop");
  if (!bd) return null;
  modal = document.createElement("div");
  modal.id = "modal-weapon-mod";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="modal-head">
      <h3 id="wmod-title">🛠️ 槍械改裝工坊</h3>
      <button type="button" class="modal-close" id="btn-wmod-back">返回軍械</button>
    </div>
    <div id="wmod-body" class="modal-body"></div>`;
  bd.appendChild(modal);
  // 返回整合背包的「槍械」分頁，不直接關閉跳出
  modal.querySelector("#btn-wmod-back")?.addEventListener("click", () => {
    ctx.openBagModal("armory");
  });
  return modal;
}

function craftAttachment(att) {
  const st = ctx.getState();
  if (!st || !att) return false;
  const cp = ctx.ensureCraftPartsObj();
  const tier = clamp(Number(att.tier || 1), 1, 5);
  const recipe = ctx.getAttachmentCraftRecipe(tier);
  const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

  if (!st.devTestMode) {
    if ((st.coins || 0) < coinCost) {
      ctx.showToast(`🪙 戰爭信用不足（合成需 ${coinCost} 幣）`, 1600);
      return false;
    }
    for (const req of recipe) {
      if ((cp[req.partId] || 0) < req.count) {
        ctx.showToast(`🔩 ${ctx.getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2000);
        return false;
      }
    }
    st.coins -= coinCost;
    recipe.forEach((req) => { cp[req.partId] = Math.max(0, (cp[req.partId] || 0) - req.count); });
  }
  if (!st.ownedMods.includes(att.id)) st.ownedMods.push(att.id);
  ctx.playTone("loot");
  ctx.showToast(`🔧 已合成配件【${att.name?.zh || att.id}】（不佔背包格數與重量）`, 1600);
  return true;
}

function openWeaponModModal(weaponId) {
  selectedModWeaponId = weaponId;
  const modal = ensureWeaponModModal();
  if (!modal) return;
  renderWeaponModModal();
  ctx.openModal("modal-weapon-mod");
}

function renderWeaponModModal() {
  const st = ctx.getState();
  const body = $("wmod-body");
  const titleEl = $("wmod-title");
  if (!st || !body) return;

  const wId = selectedModWeaponId || ctx.getCurrentWeapon().id;
  const baseW = ctx.WEAPON_MAP.get(wId) || ctx.DEFAULT_WEAPONS[0];
  const compW = ctx.getComputedWeaponStats(wId);
  const allAtts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  const cp = ctx.ensureCraftPartsObj();

  if (titleEl) titleEl.textContent = `🛠️ 改裝：${baseW.name}`;
  body.innerHTML = "";

  const totalParts = Object.values(cp).reduce((s, v) => s + Number(v || 0), 0);
  const summary = document.createElement("div");
  summary.className = "stats-box";
  summary.style.margin = "0 0 10px 0";
  summary.innerHTML = `
    <div><b>${escHtml(baseW.name)}</b> ${ctx.isHeavyWeapon(baseW) ? '<span style="color:#fbbf24;">[重武器·單主武]</span>' : ""}</div>
    <div>射程 <b>${compW.range}m</b> · 傷害 <b>${compW.dmg}</b> · 散布 <b>${compW.spread}°</b> · 彈匣 <b>${compW.mag}</b> · 倍鏡 <b>${compW.scopes.join("x/")}x</b></div>
    <div class="muted">🪙 ${st.devTestMode ? "∞" : st.coins}幣 · 🔩 五級細項零件共 ${totalParts} 件${st.devTestMode ? " · 🛠️測試模式全配件解鎖" : ""}</div>`;
  body.appendChild(summary);

  const curMap = st.equippedMods?.[wId] || {};
  (baseW.attachSlots || []).forEach((slotKey) => {
    const slotTitle = MOD_SLOT_LABELS[slotKey] || slotKey;
    const candidates = allAtts.filter((a) => a.slot === slotKey && ctx.isAttachmentAllowedForWeapon(baseW, slotKey, a));
    if (candidates.length === 0) return;

    const sec = document.createElement("div");
    sec.className = "stats-box";
    sec.style.margin = "0 0 8px 0";
    sec.innerHTML = `<div style="font-weight:800;margin-bottom:6px;color:#38bdf8;">插槽：${slotTitle}</div>`;

    candidates.forEach((att) => {
      const owned = ctx.isModOwned(att.id);
      const equipped = curMap[slotKey] === att.id;
      const tier = clamp(Number(att.tier || 1), 1, 5);
      const recipe = ctx.getAttachmentCraftRecipe(tier);
      const recipeStr = recipe.map((r) => `${ctx.getCraftPartName(r.partId)}x${r.count}(有${cp[r.partId] || 0})`).join("＋");
      const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

      const row = document.createElement("div");
      row.className = "armory-card";
      row.style.marginBottom = "6px";
      if (equipped) row.style.borderColor = "rgba(56, 189, 248, 0.8)";

      const modTags = [];
      if (att.mods?.zoom) modTags.push(`倍鏡 ${att.mods.zoom}x`);
      if (att.mods?.rangeMult) modTags.push(`射程×${att.mods.rangeMult}`);
      if (att.mods?.spreadMult) modTags.push(`散布×${att.mods.spreadMult}`);
      if (att.mods?.recoilMult) modTags.push(`後座×${att.mods.recoilMult}`);
      if (att.mods?.magMult) modTags.push(`彈匣×${att.mods.magMult}`);
      if (att.mods?.reloadMult) modTags.push(`換彈×${att.mods.reloadMult}`);
      if (att.mods?.dmgMult) modTags.push(`傷害×${att.mods.dmgMult}`);

      const btnHtml = equipped
        ? `<button type="button" class="btn-mini js-mod-unequip">卸除</button>`
        : (owned
          ? `<button type="button" class="btn-mini accent js-mod-equip">裝上</button>`
          : `<button type="button" class="btn-mini gold js-mod-craft">🔧 合成</button>`);

      row.innerHTML = `
        <div>
          <b>${escHtml(att.name?.zh || att.id)}</b> <span class="muted">T${tier}</span>
          <div class="muted">${modTags.join(" · ") || "戰術強化"}</div>
          ${owned ? "" : `<div class="muted" style="color:#fde68a;">合成：🪙${coinCost}幣 ＋ ${recipeStr}</div>`}
        </div>
        <div class="armory-actions">${btnHtml}</div>`;

      row.querySelector(".js-mod-unequip")?.addEventListener("click", () => {
        const nextMap = { ...(st.equippedMods[wId] || {}) };
        delete nextMap[slotKey];
        st.equippedMods[wId] = nextMap;
        ctx.playTone("reload");
        renderWeaponModModal(); ctx.renderWeaponStrip(); ctx.updateHudDom(); ctx.syncSelf(true);
      });

      row.querySelector(".js-mod-equip")?.addEventListener("click", () => {
        if (!ctx.isWeaponOwned(wId)) {
          ctx.showToast("⚠️ 需先合成此槍械後才能進行裝配", 1600);
          return;
        }
        st.equippedMods[wId] = { ...(st.equippedMods[wId] || {}), [slotKey]: att.id };
        const sIdx = st.loadoutIds.indexOf(wId);
        if (sIdx >= 0) {
          const updated = ctx.getComputedWeaponStats(wId);
          st.ammo[sIdx] = Math.min(st.ammo[sIdx] || updated.mag, updated.mag);
          st.spreadDeg = updated.spread;
        }
        ctx.playTone("hit");
        ctx.showToast(`✅ 已裝配【${att.name?.zh || att.id}】`, 1400);
        renderWeaponModModal(); ctx.renderWeaponStrip(); ctx.updateHudDom(); ctx.syncSelf(true);
      });

      row.querySelector(".js-mod-craft")?.addEventListener("click", () => {
        if (craftAttachment(att)) {
          renderWeaponModModal(); ctx.updateHudDom(); ctx.syncSelf(true);
        }
      });

      sec.appendChild(row);
    });
    body.appendChild(sec);
  });
}

export function renderArmoryModal() {
  const st = ctx.getState();
  if (!st) return;

  const stylesWrap = $("armory-sound-styles");
  if (stylesWrap) {
    stylesWrap.innerHTML = "";
    const cur = getSoundStyle();
    SOUND_STYLES.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "style-pill" + (s.id === cur ? " active" : "");
      btn.textContent = s.label;
      btn.addEventListener("click", () => {
        setSoundStyle(s.id);
        if ($("sel-sound-style")) $("sel-sound-style").value = s.id;
        renderArmoryModal();
        const curW = ctx.getCurrentWeapon();
        ctx.playGunshot(curW.modelId || curW.id);
      });
      stylesWrap.appendChild(btn);
    });
  }

  const list = $("armory-list");
  if (!list) return;
  list.innerHTML = "";

  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();
  const catalog = ctx.WEAPON_CATALOG;
  const ownedCnt = st.devTestMode ? catalog.length : st.ownedWeapons.length;
  const uniTag = st.uniBlueprints > 0 ? ` · 通用:${st.uniBlueprints}` : "";

  const tierPartSummary = [1, 2, 3, 4, 5].map((t) => {
    const sum = (window.ItemDB?.getCraftPartsByTier?.(t) || []).reduce((acc, pt) => acc + (cp[pt.id] || 0), 0);
    return `T${t}:<b>${sum}</b>`;
  }).join(" ");

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>🔧 軍械合成工坊（T1~T5 細項零件制）</b>（持有 <b>${ownedCnt}/${catalog.length}</b> 把）</div>
    <div>📜 藍圖：T1:<b>${tb.t1}</b> T2:<b>${tb.t2}</b> T3:<b>${tb.t3}</b> T4:<b>${tb.t4}</b> T5:<b>${tb.t5}</b>${uniTag}</div>
    <div>🔩 五級零件：${tierPartSummary} · 🧩 破碎:<b>${st.brokenBlueprints || 0}</b> · 💎 祕石:<b>${st.techStones}</b></div>
    <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2);">
      <div class="muted" style="margin-bottom:4px;">🧩 破碎藍圖重鑄（T5 為萬用藍圖且額外 +15% 成功率）：</div>
      <div class="dg-tool-row" id="reforge-btn-row"></div>
    </div>`;

  const rfRow = resBar.querySelector("#reforge-btn-row");
  [1, 2, 3, 4, 5].forEach((tier) => {
    const cost = REFORGE_COSTS[tier];
    const canReforge = (st.brokenBlueprints || 0) >= cost;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn-mini ${canReforge ? "gold" : ""}`;
    btn.textContent = `T${tier}藍圖 (${cost}片)`;
    btn.addEventListener("click", () => reforgeBlueprint(tier));
    rfRow?.appendChild(btn);
  });
  list.appendChild(resBar);

  const bar = document.createElement("div");
  bar.className = "style-pills";
  bar.style.marginBottom = "8px";
  ARMORY_CATS.forEach((c) => {
    const cnt = c.id === "all" ? catalog.length : catalog.filter((w) => w.cat === c.id).length;
    if (c.id !== "all" && cnt === 0) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (armoryFilterCat === c.id ? " active" : "");
    b.textContent = `${c.label}(${cnt})`;
    b.addEventListener("click", () => { armoryFilterCat = c.id; renderArmoryModal(); });
    bar.appendChild(b);
  });
  list.appendChild(bar);

  const filtered = armoryFilterCat === "all" ? catalog : catalog.filter((w) => w.cat === armoryFilterCat);
  const heavyInSlot0 = ctx.isHeavyWeapon(ctx.getSlotWeapon(0));
  const maxUsableStones = Math.min(5, Math.max(0, st.techStones || 0));

  filtered.forEach((w) => {
    const owned = ctx.isWeaponOwned(w.id);
    const inSlot = st.loadoutIds.indexOf(w.id);
    const tc = TIER_COLORS[w.tier] || TIER_COLORS[1];
    const bpInfo = ctx.findAvailableBlueprint(w);
    const recipe = ctx.getWeaponCraftRecipe(w);
    const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxUsableStones);
    weaponStonePicks[w.id] = stonesUsed;

    const liveRate = Math.min(100, (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0) + stonesUsed * STONE_RATE_BONUS);
    const refundPct = Math.round((STONE_REFUND_RATES[stonesUsed] ?? 0.30) * 100);
    const partsEnough = recipe.every((r) => (cp[r.partId] || 0) >= r.count);
    const canCraft = bpInfo.ok && partsEnough && st.techStones >= stonesUsed;
    const recipePartsTxt = recipe.map((r) => `${ctx.getCraftPartName(r.partId)}x${r.count}(${cp[r.partId] || 0})`).join(" · ");
    const heavyTag = ctx.isHeavyWeapon(w) ? " [重武·單主武]" : (w.cat === "pistol" ? " [副武]" : " [主武]");

    let equipHtml = "";
    if (!owned) {
      equipHtml = `<button type="button" class="btn-mini ${canCraft ? "gold" : ""} js-craft-w">🔧 合成</button>`;
    } else if (inSlot >= 0) {
      equipHtml = `<button type="button" class="btn-mini accent" disabled>✅ ${inSlot === 2 ? "副武" : `主${inSlot + 1}`}</button>`;
    } else if (w.cat === "pistol") {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-2">裝副武</button>`;
    } else if (ctx.isHeavyWeapon(w)) {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝單主武</button>`;
    } else {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝主1</button>`
        + (heavyInSlot0 ? "" : `<button type="button" class="btn-mini accent js-equip-1">裝主2</button>`);
    }

    const card = document.createElement("div");
    card.className = "armory-card";
    card.style.flexDirection = "column";
    card.style.alignItems = "stretch";
    if (inSlot >= 0) card.style.borderColor = "rgba(56, 189, 248, 0.78)";

    const stoneRowHtml = !owned ? `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:6px;padding-top:6px;border-top:1px dashed rgba(148,163,184,0.22);font-size:11px;">
        <span>💎 投入技術祕石：<b>${stonesUsed}</b>/${maxUsableStones}（機率 <b>${liveRate}%</b> · 退料 ${refundPct}%）</span>
        <span style="display:flex;gap:4px;">
          <button type="button" class="btn-mini js-wstone-dec" ${stonesUsed <= 0 ? "disabled" : ""}>−1</button>
          <button type="button" class="btn-mini gold js-wstone-inc" ${(maxUsableStones <= 0 || stonesUsed >= maxUsableStones) ? "disabled" : ""}>+1</button>
        </span>
      </div>` : "";

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div>
          <b style="color:${tc.color};">[${tc.label}] ${escHtml(w.name)}</b> <span class="muted">${heavyTag} · ${w.ammo.toUpperCase()}</span>
          <div class="muted">射程 ${w.range}m · 傷 ${w.dmg} · 散布 ${w.spread}° · 彈匣 ${w.mag} · 初始鏡 ${w.scopes[w.scopes.length - 1]}x</div>
          ${owned ? "" : `<div class="muted" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">📜${bpInfo.label}x1 · ${recipePartsTxt}</div>`}
        </div>
        <div class="armory-actions">
          <button type="button" class="btn-mini js-test-snd">🔊</button>
          <button type="button" class="btn-mini gold js-mod-open">改裝</button>
          ${equipHtml}
        </div>
      </div>
      ${stoneRowHtml}`;

    card.querySelector(".js-test-snd")?.addEventListener("click", () => ctx.playGunshot(w.modelId || w.id));
    card.querySelector(".js-mod-open")?.addEventListener("click", () => openWeaponModModal(w.id));
    card.querySelector(".js-equip-0")?.addEventListener("click", () => equipWeaponToSlot(w, 0));
    card.querySelector(".js-equip-1")?.addEventListener("click", () => equipWeaponToSlot(w, 1));
    card.querySelector(".js-equip-2")?.addEventListener("click", () => equipWeaponToSlot(w, 2));
    card.querySelector(".js-craft-w")?.addEventListener("click", () => craftWeapon(w));
    card.querySelector(".js-wstone-dec")?.addEventListener("click", () => {
      weaponStonePicks[w.id] = clamp(stonesUsed - 1, 0, maxUsableStones);
      renderArmoryModal();
    });
    card.querySelector(".js-wstone-inc")?.addEventListener("click", () => {
      if (st.techStones <= 0) { ctx.showToast("💎 包包內沒有技術祕石", 1400); return; }
      weaponStonePicks[w.id] = clamp(stonesUsed + 1, 0, maxUsableStones);
      renderArmoryModal();
    });
    list.appendChild(card);
  });
}
