// ==========================================================
// GLOBAL AR HUNT V11.5 - 軍械庫、槍械改裝與工作台槍械／配件合成 UI 模組 (armory_ui.js)
// 1. 「槍械」分頁與「改裝」彈窗僅顯示已擁有槍械與配件（保留 T1~T5 分階、單排橫式滑動分類與試聽槍聲）
// 2. 工作台專用匯出 renderWorkbenchWeapons / renderWorkbenchAttachments：僅顯示未擁有槍械與 47 款戰術配件（含破碎藍圖重鑄與祕石系統）
// 3. 全面移除 Emoji 改由 pixel_icons.js?v=11.5 繪製原創像素圖示，並移除第三方遊戲名稱字樣
// 4. 修復卸除彈匣／倍鏡配件時未同步裁切彈匣容量與測距輪盤的缺陷，保留自訂房配裝鎖定與捲動記憶
// ==========================================================
import { $, clamp, escHtml } from "./utils.js?v=11.5";
import { isBuiltInSuppressedWeapon } from "./audio.js?v=11.5";
import { pxIconHtml } from "./pixel_icons.js?v=11.5";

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

const MOD_SLOT_CATS = [
  { id: "all",    icon: "sparkle",    label: "全部" },
  { id: "optic",  icon: "optic",      label: "瞄準鏡" },
  { id: "muzzle", icon: "suppressor", label: "槍口" },
  { id: "grip",   icon: "grip",       label: "握把" },
  { id: "mag",    icon: "mag",        label: "彈匣" },
  { id: "stock",  icon: "stock",      label: "槍托" },
  { id: "laser",  icon: "laser",      label: "雷射" },
  { id: "barrel", icon: "barrel",     label: "槍管" },
];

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
  5: { color: "#f472b6", label: "T5 珍品" },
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
  captureAcLedger: () => {},
  openBagModal: () => {},
  openModal: () => {},
  playTone: () => {},
  playGunshot: () => {},
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
};

let armoryFilterCat = "all";
let workbenchWeaponCat = "all";
let workbenchAttSlot = "all";
let pendingWbAttEnsureVisible = false;
let selectedModWeaponId = "";
let weaponStonePicks = Object.create(null);

// ── 橫式分頁條捲動記憶（避免點擊分類重繪後跳回第一格） ──
const tabScrollCache = {
  armory: 0,
  wbWeapons: 0,
  wbAtts: 0,
};

function saveTabBarScroll(container, key) {
  const prevBar = container?.querySelector?.(`.h-scroll-tabs[data-scroll-key="${key}"]`);
  if (prevBar) tabScrollCache[key] = prevBar.scrollLeft || 0;
}

function restoreTabBarScroll(bar, key, ensureActiveVisible = false) {
  if (!bar) return;
  bar.dataset.scrollKey = key;
  bar.addEventListener("scroll", () => {
    tabScrollCache[key] = bar.scrollLeft || 0;
  }, { passive: true });

  const applyPos = () => {
    bar.style.scrollBehavior = "auto";
    bar.scrollLeft = Math.max(0, Number(tabScrollCache[key] || 0));
    if (ensureActiveVisible && bar.clientWidth > 0) {
      const act = bar.querySelector(".style-pill.active");
      if (act) {
        const left = act.offsetLeft;
        const right = left + act.offsetWidth;
        const viewL = bar.scrollLeft;
        const viewR = viewL + bar.clientWidth;
        if (left < viewL) bar.scrollLeft = Math.max(0, left - 12);
        else if (right > viewR) bar.scrollLeft = Math.max(0, right - bar.clientWidth + 12);
        tabScrollCache[key] = bar.scrollLeft;
      }
    }
  };

  applyPos();
  requestAnimationFrame(() => {
    if (!bar.isConnected) return;
    applyPos();
    bar.style.scrollBehavior = "";
  });
}

export function initArmoryUi(options) {
  ctx = { ...ctx, ...options };
  selectedModWeaponId = ctx.DEFAULT_WEAPONS?.[0]?.id || "A01";
}

function isCustomRoomLocked(st) {
  return Boolean(st?.customRoomId);
}

function isWeaponSilenced(st, w) {
  if (!w) return false;
  if (isBuiltInSuppressedWeapon(w.id)) return true;
  const m = String(st?.equippedMods?.[w.id]?.muzzle || "").toLowerCase();
  return Boolean(m && (m.includes("sup") || m.includes("sil")));
}

function isAttachmentSilencer(att) {
  const idLow = String(att?.id || "").toLowerCase();
  return Boolean(att?.mods?.silenced || idLow.includes("sup") || idLow.includes("sil"));
}

function playPreviewGunshot(st, w) {
  if (!w) return;
  const silenced = isWeaponSilenced(st, w);
  ctx.playGunshot(w.modelId || w.id, { rawWeaponId: w.id, silenced });
}

function formatWeaponPartSummary(cp) {
  return [1, 2, 3, 4, 5].map((t) => {
    const sum = (window.ItemDB?.getCraftPartsByTier?.(t, "weapon") || window.ItemDB?.getCraftPartsByTier?.(t) || [])
      .reduce((acc, pt) => acc + Number(cp[pt.id] || 0), 0);
    return `T${t}:<b>${sum}</b>`;
  }).join(" ");
}

function formatModTagsHtml(att) {
  const modTags = [];
  if (att?.mods?.zoom) modTags.push(`倍鏡 ${att.mods.zoom}x`);
  if (att?.mods?.rangeMult) modTags.push(`射程×${att.mods.rangeMult}`);
  if (att?.mods?.spreadMult) modTags.push(`散布×${att.mods.spreadMult}`);
  if (att?.mods?.recoilMult) modTags.push(`後座×${att.mods.recoilMult}`);
  if (att?.mods?.magMult) modTags.push(`彈匣×${att.mods.magMult}`);
  if (att?.mods?.reloadMult) modTags.push(`換彈×${att.mods.reloadMult}`);
  if (att?.mods?.dmgMult) modTags.push(`傷害×${att.mods.dmgMult}`);
  if (att?.mods?.armorPenBonus) modTags.push(`穿甲+${Math.round(att.mods.armorPenBonus * 100)}%`);
  const parts = modTags.map((t) => escHtml(t));
  if (isAttachmentSilencer(att)) {
    parts.push(`${pxIconHtml("suppressor", 11)} 消音槍聲`);
  }
  return parts.join(" · ") || "戰術強化";
}

function syncLoadedWeaponAfterModChange(st, wId) {
  const sIdx = st.loadoutIds.indexOf(wId);
  if (sIdx >= 0) {
    const updated = ctx.getComputedWeaponStats(wId);
    if (updated) {
      st.ammo[sIdx] = Math.min(Number(st.ammo[sIdx] ?? updated.mag), updated.mag);
      if (st.weaponIdx === sIdx) {
        st.spreadDeg = updated.spread;
        ctx.syncDistanceWheelPanel();
      }
    }
  }
}

function equipWeaponToSlot(w, targetSlot, skipArmoryRender = false) {
  const st = ctx.getState();
  if (!st || !w) return;
  if (isCustomRoomLocked(st)) {
    ctx.showToast("[鎖定] 自訂對戰房內禁止更換槍械與配件", 1800);
    return;
  }

  if (w.cat === "pistol") {
    st.loadoutIds[2] = w.id;
    const comp = ctx.getComputedWeaponStats(w.id);
    st.ammo[2] = comp.mag;
    st.weaponIdx = 2;
    st.spreadDeg = comp.spread;
    ctx.showToast(`已裝備副武【${w.name}】`, 1500);
  } else if (ctx.isHeavyWeapon(w)) {
    st.loadoutIds[0] = w.id;
    st.loadoutIds[1] = null;
    const comp = ctx.getComputedWeaponStats(w.id);
    st.ammo[0] = comp.mag;
    st.ammo[1] = 0;
    st.weaponIdx = 0;
    st.spreadDeg = comp.spread;
    ctx.showToast(`重武器【${w.name}】僅能作為單一主武器，已卸除主武 2`, 2200);
  } else {
    const slot = targetSlot === 1 ? 1 : 0;
    if (slot === 1 && ctx.isHeavyWeapon(ctx.getSlotWeapon(0))) {
      ctx.showToast("主武 1 已裝備重武器，請先替換主武 1 才可裝備雙主武", 2000);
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
    ctx.showToast(`已裝備【${w.name}】至主武 ${slot + 1}`, 1500);
  }

  selectedModWeaponId = w.id;
  st.heldThrowable = null;
  st.fragEquipped = false;
  ctx.startWeaponEquip(ctx.getCurrentWeapon(), false);
  ctx.playTone("reload");
  ctx.syncDistanceWheelPanel();
  ctx.renderWeaponStrip();
  if (!skipArmoryRender) renderArmoryModal();
  ctx.updateHudDom();
  ctx.syncSelf(true);
}

function craftWeapon(w, onRefresh = null) {
  const st = ctx.getState();
  if (!st || !w) return;
  if (isCustomRoomLocked(st) || st.inDungeon) {
    ctx.showToast("[鎖定] 副本或自訂對戰房內禁止合成或更換槍械", 1800);
    return;
  }
  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();
  const bpInfo = ctx.findAvailableBlueprint(w);

  if (!bpInfo.ok) {
    ctx.showToast(`缺少 T${w.tier} 藍圖（可通關副本或用破碎藍圖重鑄）`, 2200);
    return;
  }

  const recipe = ctx.getWeaponCraftRecipe(w);
  for (const req of recipe) {
    if ((cp[req.partId] || 0) < req.count) {
      ctx.showToast(`${ctx.getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2200);
      return;
    }
  }

  const maxAllowedStones = Math.min(5, Math.max(0, st.techStones || 0));
  const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxAllowedStones);
  if (stonesUsed > 0 && st.techStones < stonesUsed) {
    ctx.showToast(`技術祕石不足（現有 ${st.techStones} 顆）`, 2000);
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
    if (!Array.isArray(st.ownedWeapons)) st.ownedWeapons = [];
    if (!st.ownedWeapons.includes(w.id)) st.ownedWeapons.push(w.id);
    ctx.captureAcLedger?.();
    ctx.playTone("loot");
    ctx.showToast(`合成成功（成功率 ${finalRate}%）！已打造【${w.name}】並加入槍械庫`, 2400);
    equipWeaponToSlot(w, 0, Boolean(onRefresh));
    if (typeof onRefresh === "function") onRefresh();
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
    ctx.captureAcLedger?.();
    ctx.playTone("hurt");
    ctx.showToast(`合成失敗（成功率 ${finalRate}%）！退回 ${refundTags.join("、")}，獲得破碎藍圖 x${brokenGain}`, 3400);
    if (typeof onRefresh === "function") onRefresh();
    else renderArmoryModal();
    ctx.updateHudDom();
    ctx.syncSelf(true);
  }
}

function reforgeBlueprint(tier, onRefresh = null) {
  const st = ctx.getState();
  const cost = REFORGE_COSTS[tier];
  if (!st || !cost) return;
  if (isCustomRoomLocked(st) || st.inDungeon) {
    ctx.showToast("[鎖定] 副本或自訂對戰房內禁止重鑄藍圖", 1600);
    return;
  }
  if ((st.brokenBlueprints || 0) < cost) {
    ctx.showToast(`破碎藍圖不足（重鑄 T${tier} 藍圖需 ${cost} 片，現有 ${st.brokenBlueprints || 0} 片）`, 2000);
    return;
  }
  const tb = ctx.ensureTierBlueprints();
  st.brokenBlueprints -= cost;
  tb[`t${tier}`] = (tb[`t${tier}`] || 0) + 1;
  ctx.captureAcLedger?.();
  ctx.playTone("loot");
  ctx.showToast(`重鑄成功！已消耗 ${cost} 片破碎藍圖合成【T${tier} 藍圖】x1`, 2200);
  if (typeof onRefresh === "function") onRefresh();
  else renderArmoryModal();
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
      <h3 id="wmod-title">${pxIconHtml("wrench", 14)} 槍械改裝工坊</h3>
      <button type="button" class="modal-close" id="btn-wmod-back">返回軍械</button>
    </div>
    <div id="wmod-body" class="modal-body"></div>`;
  bd.appendChild(modal);
  modal.querySelector("#btn-wmod-back")?.addEventListener("click", () => {
    ctx.openBagModal("armory");
  });
  return modal;
}

function craftAttachment(att) {
  const st = ctx.getState();
  if (!st || !att) return false;
  if (isCustomRoomLocked(st) || st.inDungeon) {
    ctx.showToast("[鎖定] 副本或自訂對戰房內禁止合成與更換配件", 1800);
    return false;
  }
  const cp = ctx.ensureCraftPartsObj();
  const tier = clamp(Number(att.tier || 1), 1, 5);
  const recipe = ctx.getAttachmentCraftRecipe(tier, att.id);
  const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

  if (!st.devTestMode) {
    if ((st.coins || 0) < coinCost) {
      ctx.showToast(`戰爭信用不足（合成需 ${coinCost} 幣）`, 1600);
      return false;
    }
    for (const req of recipe) {
      if ((cp[req.partId] || 0) < req.count) {
        ctx.showToast(`${ctx.getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2000);
        return false;
      }
    }
    st.coins -= coinCost;
    recipe.forEach((req) => { cp[req.partId] = Math.max(0, (cp[req.partId] || 0) - req.count); });
  }
  if (!Array.isArray(st.ownedMods)) st.ownedMods = [];
  if (!st.ownedMods.includes(att.id)) st.ownedMods.push(att.id);
  ctx.captureAcLedger?.();
  ctx.playTone("loot");
  ctx.showToast(`已合成配件【${att.name?.zh || att.id}】（已進駐槍械改裝 · 不佔背包重量）`, 1800);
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

  const roomLocked = isCustomRoomLocked(st);
  const curW = ctx.getCurrentWeapon?.();
  const wId = selectedModWeaponId || curW?.id || ctx.DEFAULT_WEAPONS?.[0]?.id || "A01";
  const baseW = ctx.WEAPON_MAP.get(wId) || ctx.DEFAULT_WEAPONS[0];
  if (!baseW) return;
  const compW = ctx.getComputedWeaponStats(wId) || baseW;
  const tc = TIER_COLORS[baseW.tier] || TIER_COLORS[1];
  const allAtts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  const builtInSup = isBuiltInSuppressedWeapon(baseW.id);
  const silencedNow = isWeaponSilenced(st, baseW);

  if (titleEl) {
    titleEl.innerHTML = `${pxIconHtml("wrench", 14)} 改裝：${escHtml(baseW.name)}`;
  }
  body.innerHTML = "";

  if (roomLocked) {
    const lockBanner = document.createElement("div");
    lockBanner.className = "stats-box";
    lockBanner.style.cssText = "margin:0 0 8px 0;color:#fca5a5;border-color:rgba(239,68,68,0.65);font-weight:700;";
    lockBanner.innerHTML = `${pxIconHtml("lock", 13)} 自訂對戰房 #${escHtml(String(st.customRoomId))} 進行中：禁止更換或合成配件（僅供檢視屬性與試聽槍聲）`;
    body.appendChild(lockBanner);
  }

  const roleTag = ctx.isHeavyWeapon(baseW)
    ? '<span style="color:#fbbf24;">[重武器·單主武]</span>'
    : (baseW.cat === "pistol" ? '<span style="color:#94a3b8;">[副武器]</span>' : '<span style="color:#94a3b8;">[主武器]</span>');
  const supTag = builtInSup
    ? `<span style="color:#2ef2b8;">${pxIconHtml("suppressor", 12)} 內建消音管</span>`
    : (silencedNow
      ? `<span style="color:#2ef2b8;">${pxIconHtml("suppressor", 12)} 消音器生效中</span>`
      : `<span class="muted">${pxIconHtml("sound", 12)} 標準槍聲</span>`);

  const summary = document.createElement("div");
  summary.className = "stats-box";
  summary.style.margin = "0 0 10px 0";
  summary.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
      <div><b style="color:${tc.color};">[${tc.label}] ${escHtml(baseW.name)}</b> ${roleTag}</div>
      <button type="button" class="btn-mini" id="btn-wmod-preview-snd">${pxIconHtml("sound", 12)} 試聽</button>
    </div>
    <div>射程 <b>${compW.range}m</b> · 傷害 <b>${compW.dmg}</b> · 散布 <b>${compW.spread}°</b> · 彈匣 <b>${compW.mag}</b></div>
    <div class="muted">彈藥 ${escHtml(String(compW.ammo || "").toUpperCase())} · 換彈 ${(compW.reloadMs / 1000).toFixed(1)}s · 倍鏡 ${(compW.scopes || [1]).join("x/")}x · 重量 ${compW.weight}kg · ${supTag}</div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;">
      <span class="muted">僅顯示已擁有配件${st.devTestMode ? ` · ${pxIconHtml("wrench", 11)} 測試模式全解鎖` : ""}</span>
      ${(!roomLocked && !st.inDungeon) ? `<button type="button" class="btn-mini gold" id="btn-wmod-go-wb">${pxIconHtml("wrench", 12)} 工作台打造配件</button>` : ""}
    </div>`;
  summary.querySelector("#btn-wmod-preview-snd")?.addEventListener("click", () => playPreviewGunshot(st, baseW));
  summary.querySelector("#btn-wmod-go-wb")?.addEventListener("click", () => {
    workbenchAttSlot = "all";
    ctx.openBagModal("workbench", "attachment");
  });
  body.appendChild(summary);

  const curMap = st.equippedMods?.[wId] || {};
  (baseW.attachSlots || []).forEach((slotKey) => {
    const slotTitle = MOD_SLOT_LABELS[slotKey] || slotKey;
    const allCompatible = allAtts.filter((a) => a.slot === slotKey && ctx.isAttachmentAllowedForWeapon(baseW, slotKey, a));
    if (allCompatible.length === 0) return;

    const ownedCandidates = allCompatible.filter((a) => ctx.isModOwned(a.id));
    const unownedCnt = allCompatible.length - ownedCandidates.length;

    const sec = document.createElement("div");
    sec.className = "stats-box";
    sec.style.margin = "0 0 8px 0";
    sec.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">
        <span style="font-weight:800;color:#38bdf8;">插槽：${escHtml(slotTitle)}（持有 ${ownedCandidates.length}）</span>
        ${(!roomLocked && !st.inDungeon && unownedCnt > 0) ? `<button type="button" class="btn-mini gold js-slot-go-wb">${pxIconHtml("wrench", 11)} 打造(+${unownedCnt})</button>` : ""}
      </div>`;
    sec.querySelector(".js-slot-go-wb")?.addEventListener("click", () => {
      workbenchAttSlot = slotKey;
      pendingWbAttEnsureVisible = true;
      ctx.openBagModal("workbench", "attachment");
    });

    if (ownedCandidates.length === 0) {
      const emptyNote = document.createElement("div");
      emptyNote.className = "muted";
      emptyNote.style.padding = "2px 0";
      emptyNote.textContent = "尚未擁有此插槽可用配件，可點右側按鈕前往工作台打造。";
      sec.appendChild(emptyNote);
    } else {
      ownedCandidates.forEach((att) => {
        const equipped = curMap[slotKey] === att.id;
        const tier = clamp(Number(att.tier || 1), 1, 5);
        const modTagsHtml = formatModTagsHtml(att);

        const row = document.createElement("div");
        row.className = "armory-card";
        row.style.marginBottom = "6px";
        if (equipped) row.style.borderColor = "rgba(56, 189, 248, 0.8)";

        const disAttr = roomLocked ? "disabled" : "";
        const lockLabel = `${pxIconHtml("lock", 11)} 鎖定`;
        const btnHtml = equipped
          ? `<button type="button" class="btn-mini js-mod-unequip" ${disAttr}>${roomLocked ? lockLabel : "卸除"}</button>`
          : `<button type="button" class="btn-mini accent js-mod-equip" ${disAttr}>${roomLocked ? lockLabel : "裝上"}</button>`;

        row.innerHTML = `
          <div class="armory-info">
            <b>${escHtml(att.name?.zh || att.id)}</b> <span class="muted">T${tier}</span>
            <div class="muted">${modTagsHtml}</div>
          </div>
          <div class="armory-actions">${btnHtml}</div>`;

        row.querySelector(".js-mod-unequip")?.addEventListener("click", () => {
          if (isCustomRoomLocked(st)) {
            ctx.showToast("[鎖定] 自訂對戰房內禁止更換槍械與配件", 1800);
            return;
          }
          if (!st.equippedMods) st.equippedMods = {};
          const nextMap = { ...(st.equippedMods[wId] || {}) };
          delete nextMap[slotKey];
          st.equippedMods[wId] = nextMap;
          syncLoadedWeaponAfterModChange(st, wId);
          ctx.playTone("reload");
          renderWeaponModModal(); ctx.renderWeaponStrip(); ctx.updateHudDom(); ctx.syncSelf(true);
        });

        row.querySelector(".js-mod-equip")?.addEventListener("click", () => {
          if (isCustomRoomLocked(st)) {
            ctx.showToast("[鎖定] 自訂對戰房內禁止更換槍械與配件", 1800);
            return;
          }
          if (!ctx.isWeaponOwned(wId)) {
            ctx.showToast("需先合成此槍械後才能進行裝配", 1600);
            return;
          }
          if (!st.equippedMods) st.equippedMods = {};
          st.equippedMods[wId] = { ...(st.equippedMods[wId] || {}), [slotKey]: att.id };
          syncLoadedWeaponAfterModChange(st, wId);
          ctx.playTone("hit");
          ctx.showToast(`已裝配【${att.name?.zh || att.id}】`, 1400);
          renderWeaponModModal(); ctx.renderWeaponStrip(); ctx.updateHudDom(); ctx.syncSelf(true);
        });

        sec.appendChild(row);
      });
    }
    body.appendChild(sec);
  });
}

// ── 槍械分頁（僅顯示已擁有槍械 · 單排橫式分類 · 配裝／改裝／試聽） ──
export function renderArmoryModal() {
  const st = ctx.getState();
  if (!st) return;

  const roomLocked = isCustomRoomLocked(st);

  // 移除手動槍聲風格選單（改由武器內建消音與消音器自動決定）
  const stylesWrap = $("armory-sound-styles");
  if (stylesWrap) {
    stylesWrap.innerHTML = "";
    stylesWrap.classList.add("hidden");
  }

  const list = $("armory-list");
  if (!list) return;
  saveTabBarScroll(list, "armory");
  list.innerHTML = "";

  if (roomLocked) {
    const lockBar = document.createElement("div");
    lockBar.className = "stats-box";
    lockBar.style.cssText = "margin:0 0 8px 0;color:#fca5a5;border-color:rgba(239,68,68,0.65);font-weight:700;";
    lockBar.innerHTML = `${pxIconHtml("lock", 13)} 自訂對戰房 #${escHtml(String(st.customRoomId))} 進行中：已鎖定更換槍械與配件（開戰若攜帶禁用武器將由系統自動補配）`;
    list.appendChild(lockBar);
  }

  const catalog = ctx.WEAPON_CATALOG;
  const ownedCatalog = catalog.filter((w) => ctx.isWeaponOwned(w.id));
  const unownedCnt = Math.max(0, catalog.length - ownedCatalog.length);

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <div><b>${pxIconHtml("gun", 13)} 軍械庫（僅顯示已擁有槍械）</b> <span class="muted">持有 <b>${ownedCatalog.length}/${catalog.length}</b> 把</span></div>
      ${(!roomLocked && !st.inDungeon && unownedCnt > 0) ? `<button type="button" class="btn-mini gold" id="btn-armory-go-wb">${pxIconHtml("wrench", 12)} 打造新槍(+${unownedCnt})</button>` : ""}
    </div>
    <div class="muted" style="margin-top:3px;">依 T1~T5 分階排列 · 點「改裝」裝備配件與檢視完整數值</div>`;
  resBar.querySelector("#btn-armory-go-wb")?.addEventListener("click", () => {
    ctx.openBagModal("workbench", "weapon");
  });
  list.appendChild(resBar);

  // 若目前篩選分類沒有已擁有槍械，自動切回「全部」
  if (armoryFilterCat !== "all" && !ownedCatalog.some((w) => w.cat === armoryFilterCat)) {
    armoryFilterCat = "all";
  }

  const bar = document.createElement("div");
  bar.className = "style-pills h-scroll-tabs";
  bar.style.marginBottom = "10px";
  ARMORY_CATS.forEach((c) => {
    const cnt = c.id === "all" ? ownedCatalog.length : ownedCatalog.filter((w) => w.cat === c.id).length;
    if (c.id !== "all" && cnt === 0) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (armoryFilterCat === c.id ? " active" : "");
    b.textContent = `${c.label}(${cnt})`;
    b.addEventListener("click", () => {
      tabScrollCache.armory = bar.scrollLeft || 0;
      armoryFilterCat = c.id;
      renderArmoryModal();
    });
    bar.appendChild(b);
  });
  list.appendChild(bar);
  restoreTabBarScroll(bar, "armory", false);

  const filtered = (armoryFilterCat === "all" ? ownedCatalog : ownedCatalog.filter((w) => w.cat === armoryFilterCat))
    .slice()
    .sort((a, b) => (Number(a.tier || 1) - Number(b.tier || 1)) || String(a.id).localeCompare(String(b.id)));

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "stats-box";
    empty.style.cssText = "margin:0;text-align:center;";
    empty.innerHTML = `<div class="muted">目前尚未擁有此分類槍械，請前往「${pxIconHtml("wrench", 12)} 工作台」合成打造。</div>`;
    list.appendChild(empty);
    return;
  }

  const heavyInSlot0 = ctx.isHeavyWeapon(ctx.getSlotWeapon(0));

  [1, 2, 3, 4, 5].forEach((tierNum) => {
    const tierWeapons = filtered.filter((w) => clamp(Number(w.tier || 1), 1, 5) === tierNum);
    if (tierWeapons.length === 0) return;

    const tc = TIER_COLORS[tierNum] || TIER_COLORS[1];
    const section = document.createElement("div");
    section.className = "armory-tier-section";

    const head = document.createElement("div");
    head.className = "armory-tier-head";
    head.innerHTML = `<span class="armory-tier-badge" style="color:${tc.color};border-color:${tc.color}55;">${tc.label}</span><span class="muted">${tierWeapons.length} 款</span>`;
    section.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "armory-tier-grid";

    tierWeapons.forEach((w) => {
      const compW = ctx.getComputedWeaponStats(w.id) || w;
      const inSlot = st.loadoutIds.indexOf(w.id);
      const silenced = isWeaponSilenced(st, w);

      let equipHtml = "";
      if (inSlot >= 0) {
        equipHtml = `<button type="button" class="btn-mini accent" disabled>${pxIconHtml("check", 11)} ${inSlot === 2 ? "副武" : `主${inSlot + 1}`}</button>`;
      } else if (roomLocked) {
        equipHtml = `<button type="button" class="btn-mini" disabled>${pxIconHtml("lock", 11)} 鎖定</button>`;
      } else if (w.cat === "pistol") {
        equipHtml = `<button type="button" class="btn-mini accent js-equip-2">裝副武</button>`;
      } else if (ctx.isHeavyWeapon(w)) {
        equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝單主武</button>`;
      } else {
        equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝主1</button>`
          + (heavyInSlot0 ? "" : `<button type="button" class="btn-mini accent js-equip-1">裝主2</button>`);
      }

      const card = document.createElement("div");
      card.className = "armory-card armory-card-compact" + (inSlot >= 0 ? " is-equipped" : "");
      card.innerHTML = `
        <div class="armory-card-main">
          <div class="armory-info">
            <div class="armory-name" style="color:${tc.color};">${escHtml(w.name)}${silenced ? ` ${pxIconHtml("suppressor", 12)}` : ""}</div>
            <div class="armory-brief">射程 <b>${compW.range}m</b> · 傷害 <b>${compW.dmg}</b></div>
          </div>
          <div class="armory-actions">
            <button type="button" class="btn-mini js-test-snd" title="試聽槍聲" aria-label="試聽槍聲">${pxIconHtml("sound", 12)}</button>
            <button type="button" class="btn-mini gold js-mod-open">改裝</button>
            ${equipHtml}
          </div>
        </div>`;

      card.querySelector(".js-test-snd")?.addEventListener("click", () => playPreviewGunshot(st, w));
      card.querySelector(".js-mod-open")?.addEventListener("click", () => openWeaponModModal(w.id));
      card.querySelector(".js-equip-0")?.addEventListener("click", () => equipWeaponToSlot(w, 0));
      card.querySelector(".js-equip-1")?.addEventListener("click", () => equipWeaponToSlot(w, 1));
      card.querySelector(".js-equip-2")?.addEventListener("click", () => equipWeaponToSlot(w, 2));
      grid.appendChild(card);
    });

    section.appendChild(grid);
    list.appendChild(section);
  });
}

// ── 工作台匯出 1：未擁有槍械打造（完整保留藍圖、五金零件、破碎藍圖重鑄與技術祕石加成） ──
export function renderWorkbenchWeapons(container) {
  const st = ctx.getState();
  if (!st || !container) return;

  const refresh = () => renderWorkbenchWeapons(container);
  const roomLocked = isCustomRoomLocked(st) || Boolean(st.inDungeon);
  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();
  const catalog = ctx.WEAPON_CATALOG;
  const ownedIds = Array.isArray(st.ownedWeapons) ? st.ownedWeapons : [];
  const unownedCatalog = catalog.filter((w) => !ownedIds.includes(w.id));
  const uniTag = st.uniBlueprints > 0 ? ` · 通用:${st.uniBlueprints}` : "";
  const tierPartSummary = formatWeaponPartSummary(cp);

  saveTabBarScroll(container, "wbWeapons");
  container.innerHTML = "";

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>${pxIconHtml("gun", 13)} 槍械合成工坊（僅顯示未擁有 · 尚餘 ${unownedCatalog.length}/${catalog.length} 把）</b></div>
    <div>${pxIconHtml("blueprint", 12)} 藍圖：T1:<b>${tb.t1}</b> T2:<b>${tb.t2}</b> T3:<b>${tb.t3}</b> T4:<b>${tb.t4}</b> T5:<b>${tb.t5}</b>${uniTag}</div>
    <div>${pxIconHtml("part", 12)} 五金零件：${tierPartSummary} · ${pxIconHtml("shard", 12)} 破碎:<b>${st.brokenBlueprints || 0}</b> · ${pxIconHtml("gem", 12)} 祕石:<b>${st.techStones}</b></div>
    <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2);">
      <div class="muted" style="margin-bottom:4px;">${pxIconHtml("shard", 12)} 破碎藍圖重鑄（T5 為萬用藍圖且額外 +15% 成功率）：</div>
      <div class="dg-tool-row" id="wb-reforge-btn-row" style="margin:0;"></div>
    </div>`;

  const rfRow = resBar.querySelector("#wb-reforge-btn-row");
  [1, 2, 3, 4, 5].forEach((tier) => {
    const cost = REFORGE_COSTS[tier];
    const canReforge = !roomLocked && (st.brokenBlueprints || 0) >= cost;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn-mini ${canReforge ? "gold" : ""}`;
    btn.disabled = roomLocked;
    btn.textContent = `T${tier}藍圖 (${cost}片)`;
    btn.addEventListener("click", () => reforgeBlueprint(tier, refresh));
    rfRow?.appendChild(btn);
  });
  container.appendChild(resBar);

  if (unownedCatalog.length === 0) {
    const done = document.createElement("div");
    done.className = "stats-box";
    done.style.cssText = "margin:0;text-align:center;";
    done.innerHTML = `
      <div style="font-weight:800;color:#4ade80;margin-bottom:6px;">${pxIconHtml("check", 13)} 全部 ${catalog.length} 把槍械皆已擁有！</div>
      <button type="button" class="btn-mini accent" id="btn-wb-w-go-armory">${pxIconHtml("gun", 12)} 前往槍械頁配裝與改裝</button>`;
    done.querySelector("#btn-wb-w-go-armory")?.addEventListener("click", () => ctx.openBagModal("armory"));
    container.appendChild(done);
    return;
  }

  if (workbenchWeaponCat !== "all" && !unownedCatalog.some((w) => w.cat === workbenchWeaponCat)) {
    workbenchWeaponCat = "all";
  }

  const bar = document.createElement("div");
  bar.className = "style-pills h-scroll-tabs sub-scroll-tabs";
  ARMORY_CATS.forEach((c) => {
    const cnt = c.id === "all" ? unownedCatalog.length : unownedCatalog.filter((w) => w.cat === c.id).length;
    if (c.id !== "all" && cnt === 0) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (workbenchWeaponCat === c.id ? " active" : "");
    b.textContent = `${c.label}(${cnt})`;
    b.addEventListener("click", () => {
      tabScrollCache.wbWeapons = bar.scrollLeft || 0;
      workbenchWeaponCat = c.id;
      refresh();
    });
    bar.appendChild(b);
  });
  container.appendChild(bar);
  restoreTabBarScroll(bar, "wbWeapons", false);

  const filtered = (workbenchWeaponCat === "all" ? unownedCatalog : unownedCatalog.filter((w) => w.cat === workbenchWeaponCat))
    .slice()
    .sort((a, b) => (Number(a.tier || 1) - Number(b.tier || 1)) || String(a.id).localeCompare(String(b.id)));

  const maxUsableStones = Math.min(5, Math.max(0, st.techStones || 0));

  [1, 2, 3, 4, 5].forEach((tierNum) => {
    const tierWeapons = filtered.filter((w) => clamp(Number(w.tier || 1), 1, 5) === tierNum);
    if (tierWeapons.length === 0) return;

    const tc = TIER_COLORS[tierNum] || TIER_COLORS[1];
    const section = document.createElement("div");
    section.className = "armory-tier-section";
    section.innerHTML = `
      <div class="armory-tier-head">
        <span class="armory-tier-badge" style="color:${tc.color};border-color:${tc.color}55;">${tc.label}</span>
        <span class="muted">未擁有 ${tierWeapons.length} 款</span>
      </div>`;

    const grid = document.createElement("div");
    grid.className = "armory-tier-grid";

    tierWeapons.forEach((w) => {
      const compW = ctx.getComputedWeaponStats(w.id) || w;
      const silenced = isBuiltInSuppressedWeapon(w.id);
      const bpInfo = ctx.findAvailableBlueprint(w);
      const recipe = ctx.getWeaponCraftRecipe(w);
      const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxUsableStones);
      weaponStonePicks[w.id] = stonesUsed;

      const liveRate = Math.min(100, (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0) + stonesUsed * STONE_RATE_BONUS);
      const refundPct = Math.round((STONE_REFUND_RATES[stonesUsed] ?? 0.30) * 100);
      const partsEnough = recipe.every((r) => (cp[r.partId] || 0) >= r.count);
      const canCraft = !roomLocked && bpInfo.ok && partsEnough && st.techStones >= stonesUsed;
      const recipePartsTxt = recipe.map((r) => `${ctx.getCraftPartName(r.partId)}x${r.count}(${cp[r.partId] || 0})`).join(" · ");

      const card = document.createElement("div");
      card.className = "armory-card armory-card-compact";
      card.innerHTML = `
        <div class="armory-card-main">
          <div class="armory-info">
            <div class="armory-name" style="color:${tc.color};">${escHtml(w.name)}${silenced ? ` ${pxIconHtml("suppressor", 12)}` : ""}</div>
            <div class="armory-brief">射程 <b>${compW.range}m</b> · 傷害 <b>${compW.dmg}</b></div>
          </div>
          <div class="armory-actions">
            <button type="button" class="btn-mini js-test-snd" title="試聽槍聲" aria-label="試聽槍聲">${pxIconHtml("sound", 12)}</button>
            <button type="button" class="btn-mini ${canCraft ? "gold" : ""} js-craft-w" ${roomLocked ? "disabled" : ""}>${roomLocked ? `${pxIconHtml("lock", 11)} 鎖定` : `${pxIconHtml("wrench", 11)} 合成`}</button>
          </div>
        </div>
        <div class="armory-craft-foot">
          <div class="armory-craft-req" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">${pxIconHtml("blueprint", 11)} ${escHtml(bpInfo.label || "")}x1 · ${escHtml(recipePartsTxt)}</div>
          <div class="armory-stone-row">
            <span>${pxIconHtml("gem", 11)} 祕石 <b>${stonesUsed}</b>/${maxUsableStones}（<b>${liveRate}%</b> · 退${refundPct}%）</span>
            <span class="armory-stone-btns">
              <button type="button" class="btn-mini js-wstone-dec" ${(roomLocked || stonesUsed <= 0) ? "disabled" : ""}>−1</button>
              <button type="button" class="btn-mini gold js-wstone-inc" ${(roomLocked || maxUsableStones <= 0 || stonesUsed >= maxUsableStones) ? "disabled" : ""}>+1</button>
            </span>
          </div>
        </div>`;

      card.querySelector(".js-test-snd")?.addEventListener("click", () => playPreviewGunshot(st, w));
      card.querySelector(".js-craft-w")?.addEventListener("click", () => craftWeapon(w, refresh));
      card.querySelector(".js-wstone-dec")?.addEventListener("click", () => {
        weaponStonePicks[w.id] = clamp(stonesUsed - 1, 0, maxUsableStones);
        refresh();
      });
      card.querySelector(".js-wstone-inc")?.addEventListener("click", () => {
        if (st.techStones <= 0) { ctx.showToast("包包內沒有技術祕石", 1400); return; }
        weaponStonePicks[w.id] = clamp(stonesUsed + 1, 0, maxUsableStones);
        refresh();
      });
      grid.appendChild(card);
    });

    section.appendChild(grid);
    container.appendChild(section);
  });
}

// ── 工作台匯出 2：未擁有戰術槍械配件打造（支援 47 款低多邊形體素戰術配件 · 7 大部位單排橫式篩選） ──
export function renderWorkbenchAttachments(container) {
  const st = ctx.getState();
  if (!st || !container) return;

  const refresh = () => renderWorkbenchAttachments(container);
  const roomLocked = isCustomRoomLocked(st) || Boolean(st.inDungeon);
  const allAtts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  const ownedMods = Array.isArray(st.ownedMods) ? st.ownedMods : [];
  const unownedAtts = allAtts.filter((a) => !ownedMods.includes(a.id));
  const cp = ctx.ensureCraftPartsObj();
  const tierPartSummary = formatWeaponPartSummary(cp);

  saveTabBarScroll(container, "wbAtts");
  container.innerHTML = "";

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>${pxIconHtml("wrench", 13)} 槍械配件打造（僅顯示未擁有 · 尚餘 ${unownedAtts.length}/${allAtts.length} 款）</b></div>
    <div>${pxIconHtml("coin", 12)} 戰爭信用：<b>${st.devTestMode ? "∞" : st.coins}</b> 幣 · ${pxIconHtml("part", 12)} 五金零件：${tierPartSummary}</div>
    <div class="muted">打造後 100% 解鎖全槍通用（不佔背包重量），可立即於「${pxIconHtml("gun", 11)} 槍械 → 改裝」裝配</div>`;
  container.appendChild(resBar);

  if (unownedAtts.length === 0) {
    const done = document.createElement("div");
    done.className = "stats-box";
    done.style.cssText = "margin:0;text-align:center;";
    done.innerHTML = `
      <div style="font-weight:800;color:#4ade80;margin-bottom:6px;">${pxIconHtml("check", 13)} 全部 ${allAtts.length} 款戰術配件皆已擁有！</div>
      <button type="button" class="btn-mini accent" id="btn-wb-att-go-armory">${pxIconHtml("gun", 12)} 前往槍械頁改裝</button>`;
    done.querySelector("#btn-wb-att-go-armory")?.addEventListener("click", () => ctx.openBagModal("armory"));
    container.appendChild(done);
    return;
  }

  if (workbenchAttSlot !== "all" && !unownedAtts.some((a) => a.slot === workbenchAttSlot)) {
    workbenchAttSlot = "all";
  }

  // 7 大配件部位單排橫式篩選條
  const slotBar = document.createElement("div");
  slotBar.className = "style-pills h-scroll-tabs sub-scroll-tabs";
  MOD_SLOT_CATS.forEach((sc) => {
    const cnt = sc.id === "all" ? unownedAtts.length : unownedAtts.filter((a) => a.slot === sc.id).length;
    if (sc.id !== "all" && cnt === 0) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (workbenchAttSlot === sc.id ? " active" : "");
    b.innerHTML = `${pxIconHtml(sc.icon, 12)} ${escHtml(sc.label)}(${cnt})`;
    b.addEventListener("click", () => {
      tabScrollCache.wbAtts = slotBar.scrollLeft || 0;
      workbenchAttSlot = sc.id;
      refresh();
    });
    slotBar.appendChild(b);
  });
  container.appendChild(slotBar);
  const ensureAttVis = pendingWbAttEnsureVisible;
  pendingWbAttEnsureVisible = false;
  restoreTabBarScroll(slotBar, "wbAtts", ensureAttVis);

  const filtered = (workbenchAttSlot === "all" ? unownedAtts : unownedAtts.filter((a) => a.slot === workbenchAttSlot))
    .slice()
    .sort((a, b) => (Number(a.tier || 1) - Number(b.tier || 1)) || String(a.slot).localeCompare(String(b.slot)));

  [1, 2, 3, 4, 5].forEach((tierNum) => {
    const tierAtts = filtered.filter((a) => clamp(Number(a.tier || 1), 1, 5) === tierNum);
    if (tierAtts.length === 0) return;

    const tc = TIER_COLORS[tierNum] || TIER_COLORS[1];
    const sec = document.createElement("div");
    sec.className = "armory-tier-section";
    sec.innerHTML = `
      <div class="armory-tier-head">
        <span class="armory-tier-badge" style="color:${tc.color};border-color:${tc.color}55;">${tc.label}</span>
        <span class="muted">未擁有 ${tierAtts.length} 款</span>
      </div>`;

    const grid = document.createElement("div");
    grid.className = "armory-tier-grid";

    tierAtts.forEach((att) => {
      const slotLabel = MOD_SLOT_LABELS[att.slot] || att.slot;
      const recipe = ctx.getAttachmentCraftRecipe(tierNum, att.id);
      const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));
      const partsEnough = recipe.every((r) => Number(cp[r.partId] || 0) >= r.count);
      const coinsEnough = st.devTestMode || Number(st.coins || 0) >= coinCost;
      const canCraft = !roomLocked && coinsEnough && (st.devTestMode || partsEnough);
      const recipeStr = recipe.map((r) => `${ctx.getCraftPartName(r.partId)}x${r.count}(有${cp[r.partId] || 0})`).join(" · ");
      const modTagsHtml = formatModTagsHtml(att);

      const card = document.createElement("div");
      card.className = "armory-card armory-card-compact";
      card.innerHTML = `
        <div class="armory-card-main">
          <div class="armory-info">
            <div class="armory-name" style="color:${tc.color};">
              ${escHtml(att.name?.zh || att.id)} <span class="muted" style="font-size:10px;">[${escHtml(slotLabel)}]</span>
            </div>
            <div class="armory-brief">${modTagsHtml}</div>
          </div>
          <div class="armory-actions">
            <button type="button" class="btn-mini ${canCraft ? "gold" : ""} js-wb-craft-att" ${roomLocked ? "disabled" : ""}>${roomLocked ? `${pxIconHtml("lock", 11)} 鎖定` : `${pxIconHtml("wrench", 11)} 打造`}</button>
          </div>
        </div>
        <div class="armory-craft-foot">
          <div class="armory-craft-req" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">${pxIconHtml("coin", 11)} ${coinCost}幣 · ${escHtml(recipeStr)}</div>
        </div>`;

      card.querySelector(".js-wb-craft-att")?.addEventListener("click", () => {
        if (craftAttachment(att)) {
          refresh();
          ctx.updateHudDom();
          ctx.syncSelf(true);
        }
      });
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    container.appendChild(sec);
  });
}
