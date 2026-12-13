// ==========================================================
// GLOBAL AR HUNT v10.0 - 整合式背包、補給配額、純重量顯示、自選販售數量與個人倉庫 UI 模組 (bag_ui.js)
// 更新：
// 1. 每張物品卡直接顯示單重與堆疊總重，取消格數顯示，個人倉庫改為純重量制
// 2. 出售功能新增數量選擇器（− / + / 全部）並即時試算售價；副本與突圍進行中嚴禁販售
// 3. 副本拾取槍械／非通用配件清楚顯示「槍名 / 槍種 / 配件名 / 重量」與撤離入庫提示
// 4. 維持 3D 角色 Low Ready 姿勢展示台、補給配額頁與四頁籤內嵌切換
// ==========================================================
import { $, clamp, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import {
  QUICK_THROWABLE_MAX, THROWABLE_SHOP_ITEMS, getMonthKey, getLootBagSummary,
  SUPPLY_UNIT_WEIGHT, AMMO_UNIT_WEIGHT,
} from "./shop.js?v=9.0";
import { drawPaperdollPreview } from "./sprites.js?v=10.0";
import { grantRandomCraftParts } from "./dungeon.js?v=10.0";
import { THREE } from "./scene3d.js?v=10.0";
import {
  createCharacterRig, buildProfileForPlayer, applyLowReadyPose,
} from "./characters_3d.js?v=10.0";

export const QUICK_SUPPLY_LIMITS = {
  med: 3,
  plate: 3,
  sedative: 2,
  apAmmo: 2,
  adrA: 3,
  adrB: 3,
  adrC: 3,
};
export const ADR_GROUP_MAX = 3;
const ADR_IDS = ["adrA", "adrB", "adrC"];

const SUPPLY_QUOTA_ITEMS = [
  { id: "med",      name: "醫療針劑",   icon: "💉", max: QUICK_SUPPLY_LIMITS.med },
  { id: "plate",    name: "抗彈板",     icon: "🛡️", max: QUICK_SUPPLY_LIMITS.plate },
  { id: "sedative", name: "神經鎮靜劑", icon: "🧪", max: QUICK_SUPPLY_LIMITS.sedative },
  { id: "apAmmo",   name: "穿甲彈匣",   icon: "🔥", max: QUICK_SUPPLY_LIMITS.apAmmo },
];

const ADR_QUOTA_ITEMS = [
  { id: "adrA", name: "腎上腺素 A 型", icon: "🔴" },
  { id: "adrB", name: "腎上腺素 B 型", icon: "🟡" },
  { id: "adrC", name: "腎上腺素 C 型", icon: "🔵" },
];

const AMMO_META = {
  "9mm":  { name: "9mm 彈藥",    icon: "🔸", batch: 30, step: 10, unitSell: 0.4, unitWeight: AMMO_UNIT_WEIGHT["9mm"] || 0.012 },
  "556":  { name: "5.56mm 彈藥", icon: "🔸", batch: 30, step: 10, unitSell: 0.5, unitWeight: AMMO_UNIT_WEIGHT["556"] || 0.015 },
  "762":  { name: "7.62mm 彈藥", icon: "🟠", batch: 20, step: 10, unitSell: 0.8, unitWeight: AMMO_UNIT_WEIGHT["762"] || 0.022 },
  "12g":  { name: "12G 霰彈",    icon: "🔴", batch: 12, step: 6,  unitSell: 1.5, unitWeight: AMMO_UNIT_WEIGHT["12g"] || 0.045 },
  "338":  { name: ".338 狙擊彈", icon: "🟡", batch: 10, step: 5,  unitSell: 2.5, unitWeight: AMMO_UNIT_WEIGHT["338"] || 0.040 },
  "40mm": { name: "40mm 榴彈",   icon: "💥", batch: 1,  step: 1,  unitSell: 25,  unitWeight: AMMO_UNIT_WEIGHT["40mm"] || 0.25 },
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

const QUOTA_ITEM_IDS = new Set([
  "frag", "flash", "smoke", "med", "plate", "sedative", "apAmmo", "adrA", "adrB", "adrC",
]);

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
let selectedSellQty = 1;

function fmtKg(w) {
  const n = Number(w || 0);
  if (n <= 0) return "0kg";
  if (n < 0.1) return `${n.toFixed(2)}kg`;
  return `${Number(n.toFixed(2))}kg`;
}

// ── 包包內 3D 角色展示台（鎖定 110x146px，支援 360° 拖曳旋轉，關閉自動休眠） ──
const DOLL_W = 110;
const DOLL_H = 146;

const doll3d = {
  ready: false,
  failed: false,
  renderer: null,
  scene: null,
  camera: null,
  rig: null,
  sig: "",
  yaw: Math.PI + 0.32,
  dragging: false,
  dragX: 0,
  rafId: 0,
  lastMs: 0,
};

function resolveBagGunType(st) {
  if (st?.riotActive && (st?.riotHp || 0) > 0) return "pistol";
  const rawId = st?.loadoutIds?.[st?.weaponIdx || 0] || st?.loadoutIds?.[0] || "A01";
  const up = String(rawId).toUpperCase();
  if (up.startsWith("GL")) return "gl";
  if (up.startsWith("SG")) return "shotgun";
  if (up.startsWith("SN")) return "sniper";
  const ch = up[0];
  if (ch === "P") return "pistol";
  if (ch === "S") return "smg";
  if (ch === "G") return "shotgun";
  if (ch === "L" || ch === "M") return "lmg";
  if (ch === "D" || ch === "N") return "sniper";
  return "rifle";
}

function initPaperdoll3D(canvas) {
  if (doll3d.ready) return true;
  if (doll3d.failed || !canvas) return false;
  try {
    canvas.style.width = `${DOLL_W}px`;
    canvas.style.height = `${DOLL_H}px`;
    canvas.style.display = "block";

    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(DOLL_W, DOLL_H, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, DOLL_W / DOLL_H, 0.1, 20);
    camera.position.set(0, 0.98, 3.85);
    camera.lookAt(0, 0.90, 0);

    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.35);
    hemi.position.set(0, 8, 0);
    scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(2.5, 5, 4);
    scene.add(key);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rim.position.set(-3, 3, -3);
    scene.add(rim);

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a, roughness: 0.6, metalness: 0.45, transparent: true, opacity: 0.82,
    });
    const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.56, 0.05, 24), baseMat);
    baseRing.position.set(0, -0.025, 0);
    scene.add(baseRing);

    canvas.style.touchAction = "none";
    canvas.style.cursor = "grab";
    canvas.addEventListener("pointerdown", (e) => {
      doll3d.dragging = true;
      doll3d.dragX = e.clientX;
      canvas.style.cursor = "grabbing";
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!doll3d.dragging) return;
      const dx = e.clientX - doll3d.dragX;
      doll3d.dragX = e.clientX;
      doll3d.yaw += dx * 0.018;
    });
    const endDrag = (e) => {
      doll3d.dragging = false;
      canvas.style.cursor = "grab";
      if (e?.pointerId != null) try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);

    doll3d.renderer = renderer;
    doll3d.scene = scene;
    doll3d.camera = camera;
    doll3d.ready = true;
    return true;
  } catch (_) {
    doll3d.failed = true;
    return false;
  }
}

function isPaperdollVisible() {
  const modal = $("modal-bag");
  const viewBag = $("bag-view-bag");
  const backdrop = $("modal-backdrop");
  return Boolean(
    modal && !modal.classList.contains("hidden")
    && viewBag && !viewBag.classList.contains("hidden")
    && backdrop && !backdrop.classList.contains("hidden")
  );
}

function tickPaperdoll3D(ts) {
  if (!doll3d.ready || !doll3d.rig || !isPaperdollVisible()) {
    doll3d.rafId = 0;
    return;
  }
  doll3d.rafId = requestAnimationFrame(tickPaperdoll3D);
  const dt = Math.min(0.08, doll3d.lastMs ? (ts - doll3d.lastMs) / 1000 : 0.016);
  doll3d.lastMs = ts;

  if (!doll3d.dragging) {
    doll3d.yaw += dt * 0.42;
  }
  const rig = doll3d.rig;
  const t = ts * 0.0022;
  rig.root.rotation.y = doll3d.yaw;
  rig.bodyPivot.position.y = Math.sin(t) * 0.012;
  rig.head.rotation.y = Math.sin(t * 0.7) * 0.08;

  applyLowReadyPose(rig, Math.sin(t) * 0.015);

  rig.leftLeg.rotation.x = 0.04;
  rig.rightLeg.rotation.x = -0.04;
  rig.leftShin.rotation.x = -0.05;
  rig.rightShin.rotation.x = -0.05;

  doll3d.renderer.render(doll3d.scene, doll3d.camera);
}

function renderPaperdoll3D(st) {
  const canvas = $("paperdoll-canvas");
  if (!canvas) return;

  if (!initPaperdoll3D(canvas)) {
    drawPaperdollPreview(canvas, st.appearance, {
      helmetTier: st.helmetHp > 0 ? st.helmetTier : 0,
      armorHp: st.armorHp,
      bagTier: st.bagTier,
    });
    return;
  }

  const profile = buildProfileForPlayer({ ...st, weaponModel: resolveBagGunType(st) }, true);
  if (!doll3d.rig || doll3d.sig !== profile.sig) {
    if (doll3d.rig && doll3d.rig.root.parent === doll3d.scene) {
      doll3d.scene.remove(doll3d.rig.root);
    }
    doll3d.rig = createCharacterRig(profile);
    doll3d.scene.add(doll3d.rig.root);
    doll3d.sig = profile.sig;
  }

  doll3d.lastMs = performance.now();
  if (!doll3d.rafId) {
    doll3d.rafId = requestAnimationFrame(tickPaperdoll3D);
  }
}

export function initBagUi(options) {
  ctx = { ...ctx, ...options };
}

export function setActiveBagCat(cat) {
  activeBagCat = cat || "all";
  selectedBagItemKey = null;
  selectedSellQty = 1;
}

export function ensureQuickSupplies(st) {
  if (!st) return { med: 0, plate: 0, sedative: 0, apAmmo: 0, adrA: 0, adrB: 0, adrC: 0 };
  if (!st.quickSupplies || typeof st.quickSupplies !== "object") {
    st.quickSupplies = { med: 0, plate: 0, sedative: 0, apAmmo: 0, adrA: 0, adrB: 0, adrC: 0 };
  }
  Object.keys(QUICK_SUPPLY_LIMITS).forEach((k) => {
    st.quickSupplies[k] = clamp(Math.floor(Number(st.quickSupplies[k] || 0)), 0, QUICK_SUPPLY_LIMITS[k]);
  });
  return st.quickSupplies;
}

function getQuickThrowableTotal(st) {
  const qt = st.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  return (Number(qt.flash) || 0) + (Number(qt.smoke) || 0) + (Number(qt.frag) || 0);
}

function getQuickAdrTotal(st) {
  const qs = ensureQuickSupplies(st);
  return (qs.adrA || 0) + (qs.adrB || 0) + (qs.adrC || 0);
}

// ── 統一內嵌切換：包包 / 配額 / 槍械 / 倉庫（全部留在 #modal-bag 內不跳出） ──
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
  $("bag-view-quota")?.classList.toggle("hidden", view !== "quota");
  $("bag-view-armory")?.classList.toggle("hidden", view !== "armory");
  $("bag-view-stash")?.classList.toggle("hidden", view !== "stash");

  if ($("bag-modal-title")) {
    const titles = {
      bag: "🎒 戰術背包與角色外觀",
      quota: "🧰 戰術補給配額（快捷攜行量）",
      armory: "🔫 軍械合成工坊與內嵌改裝",
      stash: "📦 個人倉庫（純重量制 · 死亡不掉落）",
    };
    $("bag-modal-title").textContent = titles[view] || titles.bag;
  }

  ctx.openModal("modal-bag");

  if (view === "quota") renderQuotaView();
  else if (view === "armory") ctx.renderArmoryModal();
  else if (view === "stash") renderStashView(now);
  else renderBagView();
}

function adjustThrowableQuota(id, delta) {
  const st = ctx.getState();
  if (!st) return false;
  const qt = st.quickThrowables || (st.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  st.inv = st.inv || {};

  if (delta < 0) {
    if ((qt[id] || 0) <= 0) return false;
    qt[id] -= 1;
    if (!st.devTestMode) st.inv[id] = (st.inv[id] || 0) + 1;
  } else {
    if (getQuickThrowableTotal(st) >= QUICK_THROWABLE_MAX) return false;
    if (!st.devTestMode) {
      if ((st.inv[id] || 0) <= 0) return false;
      st.inv[id] -= 1;
    }
    qt[id] = (qt[id] || 0) + 1;
  }
  return true;
}

function adjustSupplyQuota(id, delta) {
  const st = ctx.getState();
  if (!st) return false;
  const qs = ensureQuickSupplies(st);
  st.inv = st.inv || {};
  const isAdr = ADR_IDS.includes(id);

  if (delta < 0) {
    if ((qs[id] || 0) <= 0) return false;
    qs[id] -= 1;
    if (!st.devTestMode) st.inv[id] = (st.inv[id] || 0) + 1;
  } else {
    if (isAdr) {
      if (getQuickAdrTotal(st) >= ADR_GROUP_MAX) return false;
    } else {
      const cap = QUICK_SUPPLY_LIMITS[id] || 3;
      if ((qs[id] || 0) >= cap) return false;
    }
    if (!st.devTestMode) {
      if ((st.inv[id] || 0) <= 0) return false;
      st.inv[id] -= 1;
    }
    qs[id] = (qs[id] || 0) + 1;
  }
  return true;
}

function autoFillAllQuotas() {
  const st = ctx.getState();
  if (!st) return;
  let moved = 0;
  SUPPLY_QUOTA_ITEMS.forEach((it) => {
    while (adjustSupplyQuota(it.id, 1)) moved += 1;
  });
  ADR_QUOTA_ITEMS.forEach((it) => {
    while (adjustSupplyQuota(it.id, 1)) moved += 1;
  });
  THROWABLE_SHOP_ITEMS.forEach((ti) => {
    while (adjustThrowableQuota(ti.id, 1)) moved += 1;
  });

  if (moved > 0) {
    ctx.playTone("hit");
    ctx.showToast(`🧰 已快速補入 ${moved} 件戰術補給至快捷欄`, 1600);
    renderQuotaView();
    ctx.updateHudDom();
    ctx.syncSelf(true);
  } else {
    ctx.showToast("🧰 快捷配額已滿或背包無可補充物資", 1500);
  }
}

export function renderQuotaView() {
  const st = ctx.getState();
  const stage = $("quota-stage");
  const grid = $("quota-bag-grid");
  if (!st || !stage) return;

  const qt = st.quickThrowables || (st.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  const qs = ensureQuickSupplies(st);
  const throwTotal = getQuickThrowableTotal(st);
  const adrTotal = getQuickAdrTotal(st);

  stage.innerHTML = "";

  const topBar = document.createElement("div");
  topBar.className = "quota-topbar";
  topBar.innerHTML = `
    <span class="muted" style="font-size:11px;">戰場上扇形僅消耗已裝填的配額，用完需開此頁補充</span>
    <button type="button" class="btn-mini gold" id="btn-quota-autofill">⚡ 一鍵補滿</button>`;
  topBar.querySelector("#btn-quota-autofill")?.addEventListener("click", autoFillAllQuotas);
  stage.appendChild(topBar);

  const makeRow = (icon, name, bagCnt, eqCnt, maxLabel, canSub, canAdd, onSub, onAdd) => {
    const row = document.createElement("div");
    row.className = "quota-row";
    const bagTxt = st.devTestMode ? "∞" : String(bagCnt);
    row.innerHTML = `
      <span class="quota-lbl">${icon} <b>${escHtml(name)}</b> <span class="muted">(包:${bagTxt})</span></span>
      <span class="quota-ctrl">
        <button type="button" class="btn-mini js-q-sub" ${canSub ? "" : "disabled"}>−</button>
        <b class="quota-num">${eqCnt}${maxLabel ? `<span class="muted">/${maxLabel}</span>` : ""}</b>
        <button type="button" class="btn-mini gold js-q-add" ${canAdd ? "" : "disabled"}>+</button>
      </span>`;
    row.querySelector(".js-q-sub")?.addEventListener("click", () => {
      if (onSub()) { ctx.playTone("hit"); renderQuotaView(); ctx.updateHudDom(); ctx.syncSelf(true); }
    });
    row.querySelector(".js-q-add")?.addEventListener("click", () => {
      if (onAdd()) { ctx.playTone("hit"); renderQuotaView(); ctx.updateHudDom(); ctx.syncSelf(true); }
    });
    return row;
  };

  const throwSec = document.createElement("div");
  throwSec.className = "quota-section";
  throwSec.innerHTML = `
    <div class="quota-sec-head">
      <b>💣 投擲物配額（0 冷卻）</b>
      <span class="quota-cap">${throwTotal} / ${QUICK_THROWABLE_MAX} 顆</span>
    </div>`;
  THROWABLE_SHOP_ITEMS.forEach((ti) => {
    const bagCnt = Number(st.inv?.[ti.id] || 0);
    const eqCnt = Number(qt[ti.id] || 0);
    const canAdd = throwTotal < QUICK_THROWABLE_MAX && (st.devTestMode || bagCnt > 0);
    throwSec.appendChild(makeRow(
      ti.icon, ti.name, bagCnt, eqCnt, "", eqCnt > 0, canAdd,
      () => adjustThrowableQuota(ti.id, -1),
      () => adjustThrowableQuota(ti.id, 1)
    ));
  });
  stage.appendChild(throwSec);

  const supSec = document.createElement("div");
  supSec.className = "quota-section";
  supSec.innerHTML = `
    <div class="quota-sec-head">
      <b>💉 醫療與戰術補給配額</b>
      <span class="muted" style="font-size:11px;">各別攜行上限</span>
    </div>`;
  SUPPLY_QUOTA_ITEMS.forEach((si) => {
    const bagCnt = Number(st.inv?.[si.id] || 0);
    const eqCnt = Number(qs[si.id] || 0);
    const canAdd = eqCnt < si.max && (st.devTestMode || bagCnt > 0);
    supSec.appendChild(makeRow(
      si.icon, si.name, bagCnt, eqCnt, String(si.max), eqCnt > 0, canAdd,
      () => adjustSupplyQuota(si.id, -1),
      () => adjustSupplyQuota(si.id, 1)
    ));
  });
  stage.appendChild(supSec);

  const adrSec = document.createElement("div");
  adrSec.className = "quota-section";
  adrSec.innerHTML = `
    <div class="quota-sec-head">
      <b>⚡ 腎上腺素配額（A/B/C 共用）</b>
      <span class="quota-cap">${adrTotal} / ${ADR_GROUP_MAX} 支</span>
    </div>`;
  ADR_QUOTA_ITEMS.forEach((ai) => {
    const bagCnt = Number(st.inv?.[ai.id] || 0);
    const eqCnt = Number(qs[ai.id] || 0);
    const canAdd = adrTotal < ADR_GROUP_MAX && (st.devTestMode || bagCnt > 0);
    adrSec.appendChild(makeRow(
      ai.icon, ai.name, bagCnt, eqCnt, "", eqCnt > 0, canAdd,
      () => adjustSupplyQuota(ai.id, -1),
      () => adjustSupplyQuota(ai.id, 1)
    ));
  });
  stage.appendChild(adrSec);

  if (!grid) return;
  grid.innerHTML = "";
  const bagSupplies = [];
  Object.keys(INV_NAMES).forEach((id) => {
    if (!QUOTA_ITEM_IDS.has(id)) return;
    const cnt = Number(st.inv?.[id] || 0);
    const uw = window.ItemDB?.getItemUnitWeight?.("inv", id) || SUPPLY_UNIT_WEIGHT[id] || 0.15;
    if (cnt > 0) bagSupplies.push({ id, count: cnt, unitWeight: uw, ...INV_NAMES[id] });
  });

  if (bagSupplies.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:10px 0;">背包目前沒有多餘的補給品（可至商店購買或從倉庫取出）</div>`;
    return;
  }

  bagSupplies.forEach((it) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "bag-item-card";
    card.innerHTML = `<span>${it.icon}</span><b>${escHtml(it.name)}</b><span>x${it.count} · ${fmtKg(it.unitWeight * it.count)}</span>`;
    card.addEventListener("click", () => {
      const ok = ["frag", "flash", "smoke"].includes(it.id)
        ? adjustThrowableQuota(it.id, 1)
        : adjustSupplyQuota(it.id, 1);
      if (ok) {
        ctx.playTone("hit");
        renderQuotaView(); ctx.updateHudDom(); ctx.syncSelf(true);
      } else {
        ctx.showToast("⚠️ 該項目配額已達攜行上限", 1400);
      }
    });
    grid.appendChild(card);
  });
}

function buildBagItemList() {
  const st = ctx.getState();
  if (!st) return [];
  const items = [];
  const cp = ctx.ensureCraftPartsObj();
  const tb = ctx.ensureTierBlueprints();

  // 1) 戰術消耗品與投擲物（含單重／總重）
  Object.keys(INV_NAMES).forEach((id) => {
    const cnt = Number(st.inv?.[id] || 0);
    if (cnt > 0) {
      const unitWeight = window.ItemDB?.getItemUnitWeight?.("inv", id) || SUPPLY_UNIT_WEIGHT[id] || 0.15;
      items.push({
        key: `inv_${id}`, kind: "inv", id, count: cnt,
        unitWeight, totalWeight: Number((unitWeight * cnt).toFixed(2)),
        unitSell: INV_NAMES[id].sell, sellStep: 1,
        ...INV_NAMES[id],
      });
    }
  });

  // 2) 各口徑彈藥（含單發重／總重，支援自選數量販售）
  Object.keys(AMMO_META).forEach((cal) => {
    const cnt = Math.max(0, Math.floor(Number(st.ammoReserve?.[cal] || 0)));
    if (cnt > 0) {
      const m = AMMO_META[cal];
      items.push({
        key: `ammo_${cal}`, kind: "ammo", id: cal, count: cnt,
        batch: Math.min(m.batch, cnt), sellStep: Math.min(m.step, cnt),
        unitWeight: m.unitWeight, totalWeight: Number((m.unitWeight * cnt).toFixed(2)),
        unitSell: m.unitSell,
        name: m.name, icon: m.icon, cat: "tactical", isAmmo: true,
      });
    }
  });

  const rocketCnt = Math.max(0, Math.floor(Number(st.rockets || 0)));
  if (rocketCnt > 0) {
    const uw = AMMO_UNIT_WEIGHT.rocket || 1.4;
    items.push({
      key: "ammo_rocket", kind: "rocket", id: "rocket", count: rocketCnt,
      batch: 1, sellStep: 1, unitWeight: uw, totalWeight: Number((uw * rocketCnt).toFixed(2)),
      unitSell: 45, name: "反裝甲火箭彈", icon: "🚀", cat: "tactical", isAmmo: true,
    });
  }

  // 3) T1~T5 細項零件（30 種，含單重／總重）
  const allParts = Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : [];
  allParts.forEach((pt) => {
    const cnt = Number(cp[pt.id] || 0);
    if (cnt > 0) {
      const uw = Number(pt.weight || 0.18);
      items.push({
        key: `cp_${pt.id}`, kind: "craftPart", id: pt.id, count: cnt,
        unitWeight: uw, totalWeight: Number((uw * cnt).toFixed(2)),
        unitSell: Math.max(8, Math.round(pt.baseCoins * 0.5)), sellStep: 1,
        name: `[T${pt.tier}]${pt.name?.zh || pt.id}`, icon: pt.icon || "🔩", cat: "parts",
      });
    }
  });

  // 4) 藍圖與破碎藍圖
  ["t1", "t2", "t3", "t4", "t5"].forEach((k, i) => {
    const cnt = Number(tb[k] || 0);
    if (cnt > 0) {
      const uw = 0.05;
      items.push({
        key: `bp_${k}`, kind: "bp", id: k, count: cnt,
        unitWeight: uw, totalWeight: Number((uw * cnt).toFixed(2)),
        unitSell: (i + 1) * 35, sellStep: 1,
        name: `T${i + 1}藍圖`, icon: "📜", cat: "blueprint",
      });
    }
  });
  if ((st.brokenBlueprints || 0) > 0) {
    const cnt = st.brokenBlueprints;
    const uw = 0.03;
    items.push({
      key: "bp_broken", kind: "brokenBp", id: "broken", count: cnt,
      unitWeight: uw, totalWeight: Number((uw * cnt).toFixed(2)),
      unitSell: 10, sellStep: 1,
      name: "破碎藍圖", icon: "🧩", cat: "blueprint",
    });
  }

  // 5) 重要特殊物品
  if ((st.techStones || 0) > 0) {
    items.push({
      key: "sp_stone", kind: "special", id: "techStones", count: st.techStones,
      unitWeight: 0.20, totalWeight: Number((0.20 * st.techStones).toFixed(2)),
      unitSell: 0, sellStep: 1, name: "技術祕石", icon: "💎", cat: "special",
    });
  }
  if ((st.revives || 0) > 0) {
    items.push({
      key: "sp_revive", kind: "special", id: "revives", count: st.revives,
      unitWeight: 0.02, totalWeight: Number((0.02 * st.revives).toFixed(2)),
      unitSell: 0, sellStep: 1, name: "立即復活卷", icon: "🎟️", cat: "special",
    });
  }
  if (st.lotteryTicketMonth === getMonthKey()) {
    items.push({
      key: "sp_lottery", kind: "special", id: "lottery", count: 1,
      unitWeight: 0, totalWeight: 0,
      unitSell: 0, sellStep: 1, name: `${st.lotteryTicketMonth}彩券`, icon: "🎰", cat: "special",
    });
  }

  // 6) 副本戰利品、副本拾取槍械與非通用配件（配件顯示「槍名 / 槍種 / 配件名 / 重量」）
  (st.lootBag || []).forEach((lt, idx) => {
    const qty = Math.max(1, Number(lt.count || 1));
    const uw = Number(lt.weight || 0.30);
    const isRaidGear = lt.kind === "raidWeapon" || lt.kind === "raidMod";
    let displayName = lt.name || "戰利品";
    let detailLabel = displayName;
    let icon = lt.icon || (lt.kind === "raidWeapon" ? "🔫" : (lt.kind === "raidMod" ? "🔧" : "📦"));

    if (lt.kind === "raidMod") {
      const wName = lt.weaponName || lt.weaponId || "專屬槍械";
      const wCat = lt.weaponCatLabel || "槍械";
      const mName = lt.modName || lt.name || "配件";
      displayName = `${wName}/${mName}`;
      detailLabel = `${wName} / ${wCat} / ${mName} / ${fmtKg(uw)}`;
    } else if (lt.kind === "raidWeapon") {
      const wName = lt.weaponName || lt.name || "槍械";
      const wCat = lt.weaponCatLabel || "槍械";
      displayName = wName;
      detailLabel = `${wName} / ${wCat} / ${fmtKg(uw)}`;
    }

    items.push({
      key: `loot_${idx}`, kind: "loot", id: idx, count: qty,
      unitWeight: uw, totalWeight: Number((uw * qty).toFixed(2)),
      unitSell: Number(lt.sellCoins || 25), sellStep: 1,
      name: displayName, detailLabel, icon, cat: "tactical",
      isRaidGear, raw: lt,
    });
  });

  return items;
}

export function renderBagView() {
  const st = ctx.getState();
  if (!st) return;

  const hMeta = ctx.HELMET_TIERS[st.helmetTier];
  if ($("slot-helmet-val")) $("slot-helmet-val").textContent = st.helmetHp > 0 && hMeta ? `T${st.helmetTier} (${Math.round(st.helmetHp)})` : "無";
  const maxArm = st.maxArmorHp || ctx.MAX_ARMOR_HP;
  if ($("slot-vest-val")) $("slot-vest-val").textContent = `${Math.round(st.armorHp)}/${maxArm}`;
  const bagSum = getLootBagSummary(st);
  if ($("slot-pack-val")) $("slot-pack-val").textContent = `${bagSum.totalWeight}/${bagSum.maxWeight}kg`;

  renderPaperdoll3D(st);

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
    const wtLine = it.count > 1
      ? `單${fmtKg(it.unitWeight)} / 總${fmtKg(it.totalWeight)}`
      : `${fmtKg(it.unitWeight)}`;
    card.innerHTML = `
      <span>${it.icon}</span>
      <b>${escHtml(it.name)}</b>
      <span>x${it.count}</span>
      <span style="font-size:9px;color:#7dd3fc;">${wtLine}</span>`;
    card.addEventListener("click", () => {
      if (selectedBagItemKey !== it.key) {
        selectedBagItemKey = it.key;
        selectedSellQty = Math.min(it.count, it.sellStep || 1);
      }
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

  const step = Math.max(1, it.sellStep || 1);
  selectedSellQty = clamp(selectedSellQty || step, 1, it.count);

  const canSell = !st.inDungeon && it.unitSell > 0 && !it.isRaidGear;
  const sellTotalCoins = Math.max(1, Math.round(it.unitSell * selectedSellQty));
  const batchTxt = (it.kind === "ammo" || it.kind === "rocket") && it.batch > 1 ? ` x${it.batch}` : "";
  const canDeposit = !st.inDungeon && ctx.now() >= st.stashCombatLockUntil
    && !it.isRaidGear
    && (it.kind === "loot" || it.kind === "inv" || it.kind === "craftPart" || it.kind === "ammo" || it.kind === "rocket");
  const canQuota = it.kind === "inv" && QUOTA_ITEM_IDS.has(it.id);
  const canDismantle = !it.isRaidGear && (it.kind === "loot" || it.kind === "bp");

  const wtSummary = it.count > 1
    ? `單重 ${fmtKg(it.unitWeight)} · 總重 ${fmtKg(it.totalWeight)}`
    : `重量 ${fmtKg(it.unitWeight)}`;
  const titleTxt = it.detailLabel || it.name;

  actBox.innerHTML = `
    <div><b>${it.icon} ${escHtml(titleTxt)}</b>（持有 x${it.count}）</div>
    <div class="muted" style="font-size:11px;color:#bae6fd;">⚖️ ${wtSummary}${it.isRaidGear ? " · 撤離後自動入庫（重複品折算遊戲幣）" : ""}</div>
    ${st.inDungeon && it.unitSell > 0 ? `<div class="muted" style="font-size:11px;color:#fca5a5;">🚫 副本／突圍進行中禁止販售物品，請先撤離</div>` : ""}
    ${canSell ? `
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px;">
        <span class="muted" style="font-size:11px;">販售數量：</span>
        <button type="button" class="btn-mini js-sell-dec">−${step > 1 ? step : ""}</button>
        <b class="quota-num" id="bag-sell-qty">${selectedSellQty}</b>
        <button type="button" class="btn-mini js-sell-inc">+${step > 1 ? step : ""}</button>
        <button type="button" class="btn-mini accent js-sell-all">全部(${it.count})</button>
        <button type="button" class="btn-mini gold js-bag-sell">💰 出售 x${selectedSellQty} (+${sellTotalCoins}幣)</button>
      </div>` : ""}
    <div class="dg-tool-row" style="margin:2px 0 0 0;">
      ${canQuota ? `<button type="button" class="btn-mini accent js-bag-quota">🧰 裝入配額</button>` : ""}
      ${canDismantle ? `<button type="button" class="btn-mini js-bag-dismantle">♻️ 分解 1 件</button>` : ""}
      ${!st.inDungeon && (it.kind === "craftPart" || it.kind === "bp" || it.kind === "brokenBp") ? `<button type="button" class="btn-mini accent js-bag-craft">🔧 前往合成</button>` : ""}
      ${canDeposit ? `<button type="button" class="btn-mini ally js-bag-stash">📦 存入倉庫${batchTxt}</button>` : ""}
    </div>`;

  actBox.querySelector(".js-sell-dec")?.addEventListener("click", () => {
    selectedSellQty = Math.max(1, selectedSellQty - step);
    renderBagItemActions(it);
  });
  actBox.querySelector(".js-sell-inc")?.addEventListener("click", () => {
    selectedSellQty = Math.min(it.count, selectedSellQty + step);
    renderBagItemActions(it);
  });
  actBox.querySelector(".js-sell-all")?.addEventListener("click", () => {
    selectedSellQty = it.count;
    renderBagItemActions(it);
  });

  actBox.querySelector(".js-bag-quota")?.addEventListener("click", () => openBagModal("quota"));

  actBox.querySelector(".js-bag-sell")?.addEventListener("click", () => {
    if (st.inDungeon) {
      ctx.showToast("🚫 副本／突圍中禁止販售物品，請先撤離！", 1800);
      return;
    }
    const qty = clamp(selectedSellQty, 1, it.count);
    const earned = Math.max(1, Math.round(it.unitSell * qty));

    if (it.kind === "loot") {
      const entry = st.lootBag?.[it.id];
      if (!entry) return;
      const cur = Math.max(1, Number(entry.count || 1));
      if (qty >= cur) st.lootBag.splice(it.id, 1);
      else entry.count = cur - qty;
    } else if (it.kind === "inv") {
      st.inv[it.id] = Math.max(0, (st.inv[it.id] || 0) - qty);
    } else if (it.kind === "craftPart") {
      st.craftParts[it.id] = Math.max(0, (st.craftParts[it.id] || 0) - qty);
    } else if (it.kind === "bp") {
      st.tierBlueprints[it.id] = Math.max(0, (st.tierBlueprints[it.id] || 0) - qty);
    } else if (it.kind === "brokenBp") {
      st.brokenBlueprints = Math.max(0, st.brokenBlueprints - qty);
    } else if (it.kind === "ammo") {
      st.ammoReserve[it.id] = Math.max(0, (st.ammoReserve[it.id] || 0) - qty);
    } else if (it.kind === "rocket") {
      st.rockets = Math.max(0, (st.rockets || 0) - qty);
    }

    if (!st.devTestMode) st.coins += earned;
    selectedBagItemKey = null;
    selectedSellQty = 1;
    ctx.playTone("loot");
    ctx.showToast(`💰 已出售【${it.name} x${qty}】＋${earned} 幣`, 1500);
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });

  actBox.querySelector(".js-bag-dismantle")?.addEventListener("click", () => {
    if (it.kind === "loot") {
      const entry = st.lootBag?.[it.id];
      if (!entry) return;
      const tier = clamp(Number(entry.tier || 1), 1, 5);
      const cur = Math.max(1, Number(entry.count || 1));
      if (cur > 1) entry.count = cur - 1;
      else st.lootBag.splice(it.id, 1);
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
    const stashW = st.stash.reduce((s, x) => s + Number(x.weight || 0.25), 0);
    const addWeight = it.kind === "ammo"
      ? Number(Math.max(0.05, Math.min(it.batch, Number(st.ammoReserve[it.id] || 0)) * it.unitWeight).toFixed(2))
      : it.unitWeight;
    if (stashW + addWeight > ctx.STASH_MAX_WEIGHT) {
      ctx.showToast(`📦 個人倉庫負重不足（剩餘 ${(ctx.STASH_MAX_WEIGHT - stashW).toFixed(1)}kg）`, 1600);
      return;
    }

    if (it.kind === "loot") {
      const entry = st.lootBag?.[it.id];
      if (!entry) return;
      const cur = Math.max(1, Number(entry.count || 1));
      const oneCopy = { ...entry, count: 1 };
      if (cur > 1) entry.count = cur - 1;
      else st.lootBag.splice(it.id, 1);
      st.stash.push({ kind: "loot", name: oneCopy.name, icon: oneCopy.icon || "📦", weight: oneCopy.weight || 0.3, raw: oneCopy });
    } else if (it.kind === "inv") {
      st.inv[it.id] -= 1;
      st.stash.push({ kind: "inv", id: it.id, name: it.name, icon: it.icon, weight: it.unitWeight });
    } else if (it.kind === "craftPart") {
      st.craftParts[it.id] -= 1;
      st.stash.push({ kind: "craftPart", id: it.id, name: it.name, icon: it.icon, weight: it.unitWeight });
    } else if (it.kind === "ammo") {
      const take = Math.min(it.batch, Number(st.ammoReserve[it.id] || 0));
      if (take <= 0) return;
      st.ammoReserve[it.id] -= take;
      st.stash.push({
        kind: "ammo", id: it.id, count: take,
        name: `${it.name} x${take}`, icon: it.icon,
        weight: Number(Math.max(0.05, take * it.unitWeight).toFixed(2)),
      });
    } else if (it.kind === "rocket") {
      if ((st.rockets || 0) <= 0) return;
      st.rockets -= 1;
      st.stash.push({ kind: "rocket", id: "rocket", count: 1, name: "反裝甲火箭彈", icon: "🚀", weight: it.unitWeight });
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
    capEl.textContent = `可用 ${Math.max(0, ctx.STASH_MAX_WEIGHT - stashW).toFixed(1)}kg（已存 ${stashW.toFixed(1)} / ${ctx.STASH_MAX_WEIGHT}kg）`;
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
    card.innerHTML = `
      <span>${it.icon || "📦"}</span>
      <b>${escHtml(it.name || "物資")}</b>
      <span style="font-size:9.5px;color:#7dd3fc;">${fmtKg(it.weight || 0.25)}</span>
      <span>點擊取出</span>`;
    card.addEventListener("click", () => {
      if (ctx.now() < st.stashCombatLockUntil) return;
      const item = st.stash.splice(idx, 1)[0];
      if (!item) return;
      if (item.kind === "loot" && item.raw) st.lootBag.push({ ...item.raw, count: Math.max(1, Number(item.raw.count || 1)) });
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
