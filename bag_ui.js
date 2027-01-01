// ==========================================================
// GLOBAL AR HUNT V11.5 - 整合式背包、服飾與勳章穿戴、8 大類工作台、配額（含濾毒罐）與倉庫 UI 模組 (bag_ui.js)
// 1. 3D 角色展示台位於「服飾」分頁，維持純手動左右拖曳旋轉＋按需單幀繪製（關閉 60FPS 自動空轉，省電降溫）
// 2. 新增喪屍感染區專屬「濾毒罐 (gasFilter)」背包管理與快捷補給配額（上限 4 罐，0.15kg）
// 3. 全面移除 Emoji 改由 pixel_icons.js?v=11.5 繪製原創像素圖示，並相容舊倉庫資料與 px:* 資料鍵
// 4. 修復點選背包卡片重複渲染操作面板兩次與物件空值風險，完整保留 6 部位服飾、勳章被動、8 大類工作台、拆解與倉庫
// ==========================================================
import { $, clamp, fmtMMSS, escHtml } from "./utils.js?v=11.5";
import {
  QUICK_THROWABLE_MAX, THROWABLE_SHOP_ITEMS, REVIVE_SYRINGE_QUOTA_MAX,
  getMonthKey, getLootBagSummary, SUPPLY_UNIT_WEIGHT, AMMO_UNIT_WEIGHT,
} from "./shop.js?v=11.5";
import {
  APPEARANCE_OPTIONS, DEFAULT_APPEARANCE,
  drawPaperdollPreview, drawPixelAnimeFace, drawHairStylePreview,
} from "./sprites.js?v=11.5";
import { grantRandomCraftParts } from "./dungeon.js?v=11.5";
import { THREE } from "./scene3d.js?v=11.5";
import {
  createCharacterRig, buildProfileForPlayer, applyLowReadyPose,
} from "./characters_3d.js?v=11.5";
import { getEquippedSkinMeta } from "./skins_data.js?v=11.5";
import {
  MEDAL_CATALOG, getMedalMeta, computeMedalPerks, ensureMissionsState,
} from "./missions.js?v=11.5";
import * as ArmoryUi from "./armory_ui.js?v=11.5";
import { pxIconHtml } from "./pixel_icons.js?v=11.5";

export const QUICK_SUPPLY_LIMITS = {
  med: 3,
  plate: 3,
  sedative: 2,
  apAmmo: 2,
  adrA: 3,
  adrB: 3,
  adrC: 3,
  reviveSyringe: REVIVE_SYRINGE_QUOTA_MAX,
  gasFilter: 4,
};
export const ADR_GROUP_MAX = 3;
const ADR_IDS = ["adrA", "adrB", "adrC"];

const SUPPLY_QUOTA_ITEMS = [
  { id: "med",           name: "醫療針劑",   icon: "px:med",            max: QUICK_SUPPLY_LIMITS.med },
  { id: "plate",         name: "抗彈板",     icon: "px:plate",          max: QUICK_SUPPLY_LIMITS.plate },
  { id: "sedative",      name: "神經鎮靜劑", icon: "px:sedative",       max: QUICK_SUPPLY_LIMITS.sedative },
  { id: "apAmmo",        name: "穿甲彈匣",   icon: "px:ap_ammo",        max: QUICK_SUPPLY_LIMITS.apAmmo },
  { id: "reviveSyringe", name: "復活針",     icon: "px:revive_syringe", max: QUICK_SUPPLY_LIMITS.reviveSyringe },
  { id: "gasFilter",     name: "濾毒罐",     icon: "px:gas_filter",     max: QUICK_SUPPLY_LIMITS.gasFilter },
];

const ADR_QUOTA_ITEMS = [
  { id: "adrA", name: "腎上腺素 A 型", icon: "px:adr_a" },
  { id: "adrB", name: "腎上腺素 B 型", icon: "px:adr_b" },
  { id: "adrC", name: "腎上腺素 C 型", icon: "px:adr_c" },
];

const AMMO_META = {
  "9mm":        { name: "9mm 彈藥",    icon: "px:ammo_9mm",  batch: 30, step: 10, unitSell: 0.4, unitWeight: AMMO_UNIT_WEIGHT["9mm"] || 0.012 },
  "556":        { name: "5.56mm 彈藥", icon: "px:ammo_556",  batch: 30, step: 10, unitSell: 0.5, unitWeight: AMMO_UNIT_WEIGHT["556"] || 0.015 },
  "762":        { name: "7.62mm 彈藥", icon: "px:ammo_762",  batch: 20, step: 10, unitSell: 0.8, unitWeight: AMMO_UNIT_WEIGHT["762"] || 0.022 },
  "12g":        { name: "12G 霰彈",    icon: "px:ammo_12g",  batch: 12, step: 6,  unitSell: 1.5, unitWeight: AMMO_UNIT_WEIGHT["12g"] || 0.045 },
  "338":        { name: ".338 狙擊彈", icon: "px:ammo_338",  batch: 10, step: 5,  unitSell: 2.5, unitWeight: AMMO_UNIT_WEIGHT["338"] || 0.040 },
  "40mm":       { name: "40mm 榴彈",   icon: "px:ammo_40mm", batch: 1,  step: 1,  unitSell: 25,  unitWeight: AMMO_UNIT_WEIGHT["40mm"] || 0.25 },
  autocannon:   { name: "車載機砲彈",  icon: "px:ammo_40mm", batch: 30, step: 15, unitSell: 1.5, unitWeight: AMMO_UNIT_WEIGHT.autocannon || 0.055 },
};

const INV_NAMES = {
  frag:          { name: "破片手榴彈", icon: "px:frag",           sell: 30,  cat: "tactical" },
  flash:         { name: "戰術閃光彈", icon: "px:flash",          sell: 22,  cat: "tactical" },
  smoke:         { name: "戰術煙霧彈", icon: "px:smoke",          sell: 22,  cat: "tactical" },
  med:           { name: "醫療針劑",   icon: "px:med",            sell: 40,  cat: "tactical" },
  plate:         { name: "抗彈板",     icon: "px:plate",          sell: 40,  cat: "tactical" },
  sedative:      { name: "神經鎮靜劑", icon: "px:sedative",       sell: 60,  cat: "tactical" },
  apAmmo:        { name: "穿甲彈匣",   icon: "px:ap_ammo",        sell: 75,  cat: "tactical" },
  adrA:          { name: "腎上腺素A",  icon: "px:adr_a",          sell: 50,  cat: "tactical" },
  adrB:          { name: "腎上腺素B",  icon: "px:adr_b",          sell: 50,  cat: "tactical" },
  adrC:          { name: "腎上腺素C",  icon: "px:adr_c",          sell: 50,  cat: "tactical" },
  reviveSyringe: { name: "復活針",     icon: "px:revive_syringe", sell: 0,   cat: "special" },
  gasFilter:     { name: "濾毒罐",     icon: "px:gas_filter",     sell: 20,  cat: "tactical" },
  dungeonKey:    { name: "初階鑰匙",   icon: "px:key",            sell: 75,  cat: "tactical" },
  hellKey:       { name: "高階鑰匙",   icon: "px:hell_key",       sell: 200, cat: "tactical" },
};

const QUOTA_ITEM_IDS = new Set([
  "frag", "flash", "smoke", "med", "plate", "sedative", "apAmmo", "adrA", "adrB", "adrC", "reviveSyringe", "gasFilter",
]);

const TIER_COLORS = {
  1: { color: "#e2e8f0", label: "T1 制式" },
  2: { color: "#60a5fa", label: "T2 精良" },
  3: { color: "#c084fc", label: "T3 軍規" },
  4: { color: "#fbbf24", label: "T4 特勤" },
  5: { color: "#f472b6", label: "T5 珍品" },
};

const WARDROBE_SLOTS = [
  { id: "head",  icon: "px:helmet", label: "帽飾" },
  { id: "vest",  icon: "px:vest",   label: "外衣" },
  { id: "bag",   icon: "px:bag",    label: "包包" },
  { id: "shirt", icon: "px:shirt",  label: "上衣" },
  { id: "pants", icon: "px:pants",  label: "褲子" },
  { id: "shoes", icon: "px:shoes",  label: "鞋子" },
];

const WORKBENCH_CATS = [
  { id: "weapon",     icon: "px:gun",    label: "槍械" },
  { id: "attachment", icon: "px:wrench", label: "配件" },
  { id: "head",       icon: "px:helmet", label: "帽飾" },
  { id: "vest",       icon: "px:vest",   label: "外衣" },
  { id: "bag",        icon: "px:bag",    label: "包包" },
  { id: "shirt",      icon: "px:shirt",  label: "上衣" },
  { id: "pants",      icon: "px:pants",  label: "褲子" },
  { id: "shoes",      icon: "px:shoes",  label: "鞋子" },
];

const MODAL_VIEW_TITLES = {
  bag:       { icon: "bag",    label: "戰術背包" },
  quota:     { icon: "quota",  label: "戰術補給配額（快捷攜行量）" },
  wardrobe:  { icon: "shirt",  label: "服飾、外觀與勳章衣櫃" },
  armory:    { icon: "gun",    label: "軍械庫與槍械改裝" },
  workbench: { icon: "wrench", label: "戰術工作台（8 大類打造）" },
  stash:     { icon: "box",    label: "個人倉庫（純重量制 · 死亡不掉落）" },
};

function resolveIconKey(rawIcon, fallbackKey = "box") {
  const s = String(rawIcon || "").trim();
  if (/^(px:)?[a-z0-9_]+$/i.test(s)) return s;
  return fallbackKey;
}

function renderItemIcon(rawIcon, size = 14, opts = null, fallbackKey = "box") {
  return pxIconHtml(resolveIconKey(rawIcon, fallbackKey), size, opts);
}

function resolveStashIconKey(it) {
  if (!it) return "box";
  if (it.icon && /^(px:)?[a-z0-9_]+$/i.test(String(it.icon).trim())) return String(it.icon).trim();
  if (it.kind === "inv" && INV_NAMES[it.id]) return INV_NAMES[it.id].icon;
  if (it.kind === "ammo" && AMMO_META[it.id]) return AMMO_META[it.id].icon;
  if (it.kind === "rocket") return "px:rocket";
  if (it.kind === "craftPart") {
    const pt = window.ItemDB?.getCraftPart?.(it.id);
    if (pt?.icon) return resolveIconKey(pt.icon, "part");
    return "px:part";
  }
  return "px:box";
}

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
  renderWorkbenchWeapons: null,
  renderWorkbenchAttachments: null,
  captureAcLedger: () => {},
  openModal: () => {},
  onOpenMissions: null,
  playTone: () => {},
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
};

let activeBagCat = "all";
let activeWardrobeSlot = "head";
let activeWorkbenchCat = "weapon";
let selectedBagItemKey = null;
let selectedSellQty = 1;

// ── 橫式分頁條捲動記憶（避免點擊分頁重繪後跳回第一格） ──
const tabScrollCache = {
  wardrobe: 0,
  workbench: 0,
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

function fmtKg(w) {
  const n = Number(w || 0);
  if (n <= 0) return "0kg";
  if (n < 0.1) return `${n.toFixed(2)}kg`;
  return `${Number(n.toFixed(2))}kg`;
}

// ── 服飾與裝備狀態初始化（向下相容舊存檔） ──
export function ensureApparelState(st) {
  if (!st) return { owned: [], equipped: {} };
  const db = window.ApparelDB;
  const starters = db?.getStarterIds?.() || ["hd_none", "sh_tee", "vs_kevlar", "pt_cargo", "ft_basic", "bg_waist"];
  const defEq = db?.getDefaultEquipped?.() || {
    head: "hd_none", shirt: "sh_tee", vest: "vs_kevlar", pants: "pt_cargo", shoes: "ft_basic", bag: "bg_waist",
  };

  if (!Array.isArray(st.ownedApparel) || st.ownedApparel.length === 0) {
    st.ownedApparel = starters.slice();
  } else {
    starters.forEach((id) => {
      if (!st.ownedApparel.includes(id)) st.ownedApparel.push(id);
    });
  }

  if (!st.equippedApparel || typeof st.equippedApparel !== "object") {
    st.equippedApparel = { ...defEq };
  } else {
    Object.keys(defEq).forEach((slot) => {
      if (!st.equippedApparel[slot] || (db && !db.getById(st.equippedApparel[slot]))) {
        st.equippedApparel[slot] = defEq[slot];
      }
    });
  }

  if (!st.appearance || typeof st.appearance !== "object") st.appearance = { ...DEFAULT_APPEARANCE };
  if (st.appearance.gender == null) st.appearance.gender = DEFAULT_APPEARANCE.gender;
  if (st.appearance.skin == null) st.appearance.skin = DEFAULT_APPEARANCE.skin;
  if (st.appearance.hair == null) st.appearance.hair = DEFAULT_APPEARANCE.hair;
  if (st.appearance.hairColor == null) st.appearance.hairColor = DEFAULT_APPEARANCE.hairColor;
  if (st.appearance.expression == null) st.appearance.expression = DEFAULT_APPEARANCE.expression;
  st.appearance.apparel = { ...st.equippedApparel };
  return { owned: st.ownedApparel, equipped: st.equippedApparel };
}

function isApparelOwned(st, id) {
  if (!st) return false;
  ensureApparelState(st);
  return Boolean(st.devTestMode || st.ownedApparel.includes(id));
}

function equipApparelItem(st, item, isFreshCraft = false) {
  if (!st || !item) return;
  ensureApparelState(st);
  st.equippedApparel[item.slot] = item.id;
  st.appearance.apparel = { ...st.equippedApparel };

  const stats = item.stats || {};
  if (item.slot === "vest" && typeof stats.maxArmorHp === "number") {
    st.maxArmorHp = Math.max(100, stats.maxArmorHp);
    st.armorHp = (isFreshCraft || st.devTestMode)
      ? st.maxArmorHp
      : clamp(Number(st.armorHp || 0), 0, st.maxArmorHp);
  } else if (item.slot === "head") {
    const hMax = Math.max(0, Number(stats.helmetHp || 0));
    st.helmetMaxHp = hMax;
    st.helmetTier = hMax > 0 ? clamp(Number(stats.helmetTier || 1), 1, 3) : 0;
    st.helmetHp = hMax <= 0
      ? 0
      : ((isFreshCraft || st.devTestMode) ? hMax : clamp(Number(st.helmetHp || 0), 0, hMax));
  } else if (item.slot === "bag" && typeof stats.maxWeight === "number") {
    st.maxBagWeight = Math.max(35, stats.maxWeight);
    st.bagTier = Math.max(1, Number(stats.bagTier || 1));
  }
}

// ── 服飾頁與個人化介面共用單一 3D 角色展示台（純手動左右拖曳旋轉 · 按需單幀繪製，不額外開第二個 WebGL） ──
const DOLL_W = 120;
const DOLL_H = 154;

const doll3d = {
  ready: false,
  failed: false,
  renderer: null,
  scene: null,
  camera: null,
  rig: null,
  sig: "",
  mode: "wardrobe",
  closeup: true,
  yaw: Math.PI + 0.22,
  dragging: false,
  dragX: 0,
  rafId: 0,
};

let activePersCat = "hair";
let persUiBound = false;
const persRailScroll = { hair: 0, hairColor: 0, expression: 0, skin: 0 };

function safeOptIdx(val, list) {
  const len = Array.isArray(list) ? list.length : 0;
  if (!len) return 0;
  const n = Math.floor(Number(val) || 0);
  return ((n % len) + len) % len;
}

function getPersonalizeSummaryText(st) {
  const app = st?.appearance || DEFAULT_APPEARANCE;
  const g = APPEARANCE_OPTIONS.gender[safeOptIdx(app.gender, APPEARANCE_OPTIONS.gender)]?.label || "男特勤";
  const h = APPEARANCE_OPTIONS.hair[safeOptIdx(app.hair, APPEARANCE_OPTIONS.hair)]?.label || "碎蓋短髮";
  const hc = APPEARANCE_OPTIONS.hairColor[safeOptIdx(app.hairColor, APPEARANCE_OPTIONS.hairColor)]?.label || "墨黑";
  const ex = APPEARANCE_OPTIONS.expression[safeOptIdx(app.expression, APPEARANCE_OPTIONS.expression)]?.label || "冷靜凝視";
  return `${g} · ${h} · ${hc} · ${ex}`;
}

function updatePersonalizeSummaryLabels(st) {
  const txt = getPersonalizeSummaryText(st);
  const wSum = $("wardrobe-pers-summary");
  if (wSum) wSum.textContent = txt;
  const pSum = $("pers-head-summary");
  if (pSum) pSum.textContent = txt;
}

function getDollTargetSize(mode) {
  if (mode === "personalize") {
    const compact = typeof window !== "undefined" && window.innerHeight < 520;
    return compact ? { w: 152, h: 152 } : { w: 186, h: 198 };
  }
  return { w: DOLL_W, h: DOLL_H };
}

function applyDollCameraAndSize() {
  const canvas = $("paperdoll-canvas");
  const { w, h } = getDollTargetSize(doll3d.mode);
  if (canvas) {
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    if (doll3d.failed) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  if (!doll3d.ready || !doll3d.renderer || !doll3d.camera) return;
  doll3d.renderer.setSize(w, h, false);
  doll3d.camera.aspect = w / h;
  if (doll3d.mode === "personalize" && doll3d.closeup) {
    doll3d.camera.position.set(0, 1.50, 1.64);
    doll3d.camera.lookAt(0, 1.46, 0);
  } else {
    doll3d.camera.position.set(0, 0.98, 3.85);
    doll3d.camera.lookAt(0, 0.90, 0);
  }
  doll3d.camera.updateProjectionMatrix();
}

function mountPaperdollCanvas(mode = "wardrobe") {
  doll3d.mode = mode;
  const canvas = $("paperdoll-canvas");
  const targetHost = mode === "personalize" ? $("pers-doll-host") : $("wardrobe-doll-host");
  if (canvas && targetHost && canvas.parentElement !== targetHost) {
    targetHost.appendChild(canvas);
  }
  applyDollCameraAndSize();
}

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

function renderPaperdollFrame() {
  if (!doll3d.ready || !doll3d.rig || !isPaperdollVisible()) return;
  const rig = doll3d.rig;
  rig.root.rotation.y = doll3d.yaw;
  rig.bodyPivot.position.y = 0;

  applyLowReadyPose(rig, 0);
  if (doll3d.mode === "personalize") {
    rig.torso.rotation.y = 0;
    rig.head.rotation.set(0, 0, 0);
  } else {
    rig.head.rotation.y = 0;
  }
  rig.leftLeg.rotation.x = 0.04;
  rig.rightLeg.rotation.x = -0.04;
  rig.leftShin.rotation.x = -0.05;
  rig.rightShin.rotation.x = -0.05;

  doll3d.renderer.render(doll3d.scene, doll3d.camera);
}

function schedulePaperdollFrame() {
  if (doll3d.rafId) return;
  doll3d.rafId = requestAnimationFrame(() => {
    doll3d.rafId = 0;
    renderPaperdollFrame();
  });
}

function initPaperdoll3D(canvas) {
  if (doll3d.ready) return true;
  if (doll3d.failed || !canvas) return false;
  try {
    const { w, h } = getDollTargetSize(doll3d.mode);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    canvas.style.display = "block";

    const renderer = new THREE.WebGLRenderer({
      canvas, alpha: true, antialias: true, powerPreference: "low-power",
    });
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 20);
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
      doll3d.yaw += dx * 0.02;
      schedulePaperdollFrame();
    });
    const endDrag = (e) => {
      if (!doll3d.dragging) return;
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
    applyDollCameraAndSize();
    return true;
  } catch (_) {
    doll3d.failed = true;
    return false;
  }
}

function isPaperdollVisible() {
  const modal = $("modal-bag");
  const viewWardrobe = $("bag-view-wardrobe");
  const viewPers = $("bag-view-personalize");
  const backdrop = $("modal-backdrop");
  const subVisible = Boolean(
    (viewWardrobe && !viewWardrobe.classList.contains("hidden"))
    || (viewPers && !viewPers.classList.contains("hidden"))
  );
  return Boolean(
    modal && !modal.classList.contains("hidden")
    && subVisible
    && backdrop && !backdrop.classList.contains("hidden")
  );
}

function renderPaperdoll3D(st) {
  const canvas = $("paperdoll-canvas");
  if (!canvas) return;
  ensureApparelState(st);

  if (!initPaperdoll3D(canvas)) {
    drawPaperdollPreview(canvas, st.appearance, {
      helmetTier: st.helmetHp > 0 ? st.helmetTier : 0,
      armorHp: st.armorHp,
      bagTier: st.bagTier,
    });
    return;
  }

  applyDollCameraAndSize();
  const profile = buildProfileForPlayer({ ...st, weaponModel: resolveBagGunType(st) }, true);
  if (!doll3d.rig || doll3d.sig !== profile.sig) {
    if (doll3d.rig && doll3d.rig.root.parent === doll3d.scene) {
      doll3d.scene.remove(doll3d.rig.root);
    }
    doll3d.rig = createCharacterRig(profile);
    doll3d.scene.add(doll3d.rig.root);
    doll3d.sig = profile.sig;
  }

  renderPaperdollFrame();
  schedulePaperdollFrame();
}

function renderPersonalizeRail(ensureActiveVisible = false) {
  const st = ctx.getState();
  const rail = $("pers-options-rail");
  if (!st || !rail) return;
  ensureApparelState(st);

  const app = st.appearance;
  const cat = activePersCat;
  const list = APPEARANCE_OPTIONS[cat] || [];
  const curIdx = safeOptIdx(app[cat] ?? DEFAULT_APPEARANCE[cat] ?? 0, list);
  const isFemale = Number(app.gender || 0) === 1;
  const curSkin = safeOptIdx(app.skin, APPEARANCE_OPTIONS.skin);
  const curHairCol = safeOptIdx(app.hairColor, APPEARANCE_OPTIONS.hairColor);

  document.querySelectorAll("#pers-cat-tabs .pers-cat-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.persCat === cat);
  });
  document.querySelectorAll(".pers-gender-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.persGender) === (isFemale ? 1 : 0));
  });
  updatePersonalizeSummaryLabels(st);

  rail.innerHTML = "";
  list.forEach((opt, idx) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "pers-opt-card" + (idx === curIdx ? " active" : "");
    card.dataset.optIdx = String(idx);

    if (cat === "hair" || cat === "expression") {
      const cv = document.createElement("canvas");
      cv.className = "pers-opt-thumb";
      cv.width = 64;
      cv.height = 64;
      const c2 = cv.getContext("2d");
      if (c2) {
        if (cat === "hair") {
          drawHairStylePreview(c2, 64, 64, { hair: idx, hairColor: curHairCol, skin: curSkin, isFemale });
        } else {
          drawPixelAnimeFace(c2, 64, 64, { isFemale, skin: curSkin, hairColor: curHairCol, expression: idx });
        }
      }
      card.appendChild(cv);
    } else {
      const sw = document.createElement("div");
      sw.className = "pers-opt-swatch";
      sw.style.background = `linear-gradient(135deg, ${opt.t || opt.f} 0%, ${opt.f} 55%, ${opt.s || opt.f} 100%)`;
      card.appendChild(sw);
    }

    const lbl = document.createElement("span");
    lbl.className = "pers-opt-lbl";
    lbl.textContent = opt.label || opt.id;
    card.appendChild(lbl);

    card.addEventListener("click", () => {
      if (st.customRoomId) {
        ctx.showToast("[鎖定] 自訂對戰房進行中鎖定外觀切換", 1500);
        return;
      }
      persRailScroll[cat] = rail.scrollLeft || 0;
      st.appearance[cat] = idx;
      rail.querySelectorAll(".pers-opt-card").forEach((el) => {
        el.classList.toggle("active", Number(el.dataset.optIdx) === idx);
      });
      updatePersonalizeSummaryLabels(st);
      renderPaperdoll3D(st);
      ctx.playTone("hit");
      ctx.syncSelf(true);
    });

    rail.appendChild(card);
  });

  const restoreScroll = () => {
    rail.style.scrollBehavior = "auto";
    rail.scrollLeft = Math.max(0, Number(persRailScroll[cat] || 0));
    if (ensureActiveVisible && rail.clientWidth > 0) {
      const act = rail.querySelector(".pers-opt-card.active");
      if (act) {
        const left = act.offsetLeft;
        const right = left + act.offsetWidth;
        if (left < rail.scrollLeft) rail.scrollLeft = Math.max(0, left - 12);
        else if (right > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = Math.max(0, right - rail.clientWidth + 12);
        persRailScroll[cat] = rail.scrollLeft;
      }
    }
  };
  restoreScroll();
  requestAnimationFrame(() => {
    if (!rail.isConnected) return;
    restoreScroll();
    rail.style.scrollBehavior = "";
  });
}

export function openPersonalizeView() {
  const st = ctx.getState();
  if (!st) return;
  ensureApparelState(st);
  bindPersonalizeUiOnce();

  $("bag-view-wardrobe")?.classList.add("hidden");
  $("bag-view-personalize")?.classList.remove("hidden");

  const titleEl = $("bag-modal-title");
  if (titleEl) titleEl.innerHTML = `${pxIconHtml("skin", 15)} 個人化外觀`;

  doll3d.closeup = true;
  doll3d.yaw = Math.PI;
  const camBtn = $("btn-pers-cam");
  if (camBtn) camBtn.textContent = "切至全身";

  mountPaperdollCanvas("personalize");
  renderPersonalizeRail(true);
  renderPaperdoll3D(st);
}

function bindPersonalizeUiOnce() {
  if (persUiBound) return;
  persUiBound = true;

  $("btn-open-personalize")?.addEventListener("click", () => {
    ctx.playTone("hit");
    openPersonalizeView();
  });

  $("btn-pers-back")?.addEventListener("click", () => {
    ctx.playTone("hit");
    openBagModal("wardrobe");
  });

  $("btn-pers-cam")?.addEventListener("click", () => {
    const st = ctx.getState();
    doll3d.closeup = !doll3d.closeup;
    const camBtn = $("btn-pers-cam");
    if (camBtn) camBtn.textContent = doll3d.closeup ? "切至全身" : "切至特寫";
    applyDollCameraAndSize();
    if (st) renderPaperdoll3D(st);
    ctx.playTone("hit");
  });

  document.querySelectorAll(".pers-gender-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const st = ctx.getState();
      if (!st) return;
      if (st.customRoomId) {
        ctx.showToast("[鎖定] 自訂對戰房進行中鎖定外觀切換", 1500);
        return;
      }
      ensureApparelState(st);
      const nextG = Number(btn.dataset.persGender) === 1 ? 1 : 0;
      if (Number(st.appearance.gender || 0) === nextG) return;
      st.appearance.gender = nextG;
      renderPersonalizeRail(false);
      renderPaperdoll3D(st);
      ctx.playTone("hit");
      ctx.syncSelf(true);
    });
  });

  document.querySelectorAll("#pers-cat-tabs .pers-cat-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rail = $("pers-options-rail");
      if (rail) persRailScroll[activePersCat] = rail.scrollLeft || 0;
      activePersCat = btn.dataset.persCat || "hair";
      renderPersonalizeRail(true);
      ctx.playTone("hit");
    });
  });

  const rail = $("pers-options-rail");
  if (rail) {
    rail.addEventListener("scroll", () => {
      persRailScroll[activePersCat] = rail.scrollLeft || 0;
    }, { passive: true });
  }
}

function updateWardrobeStage(st) {
  if (!st) return;
  ensureApparelState(st);
  bindPersonalizeUiOnce();
  updatePersonalizeSummaryLabels(st);

  const db = window.ApparelDB;
  const eqHead = db?.getById?.(st.equippedApparel?.head);
  const eqVest = db?.getById?.(st.equippedApparel?.vest);
  const eqBag = db?.getById?.(st.equippedApparel?.bag);

  if ($("slot-helmet-val")) {
    $("slot-helmet-val").textContent = st.helmetHp > 0
      ? `T${st.helmetTier || 1} (${Math.round(st.helmetHp)})`
      : (eqHead ? eqHead.name.zh.slice(0, 5) : "無");
  }
  const maxArm = st.maxArmorHp || ctx.MAX_ARMOR_HP;
  if ($("slot-vest-val")) {
    $("slot-vest-val").textContent = `${Math.round(st.armorHp)}/${maxArm}`;
  }
  const bagSum = getLootBagSummary(st);
  if ($("slot-pack-val")) {
    $("slot-pack-val").textContent = `${bagSum.totalWeight}/${bagSum.maxWeight}kg`;
  }
  if ($("slot-equip-helmet") && eqHead) $("slot-equip-helmet").title = eqHead.name.zh;
  if ($("slot-equip-vest") && eqVest) $("slot-equip-vest").title = eqVest.name.zh;
  if ($("slot-equip-pack") && eqBag) $("slot-equip-pack").title = eqBag.name.zh;

  if (isPaperdollVisible() && doll3d.mode === "wardrobe") {
    renderPaperdoll3D(st);
  }
}

export function initBagUi(options) {
  ctx = { ...ctx, ...options };
  bindPersonalizeUiOnce();
}

export function setActiveBagCat(cat) {
  activeBagCat = cat || "all";
  selectedBagItemKey = null;
  selectedSellQty = 1;
}

export function setActiveWorkbenchCat(cat) {
  if (WORKBENCH_CATS.some((c) => c.id === cat)) {
    activeWorkbenchCat = cat;
  }
}

export function ensureQuickSupplies(st) {
  const empty = {
    med: 0, plate: 0, sedative: 0, apAmmo: 0,
    adrA: 0, adrB: 0, adrC: 0, reviveSyringe: 0, gasFilter: 0,
  };
  if (!st) return empty;
  if (!st.quickSupplies || typeof st.quickSupplies !== "object") {
    st.quickSupplies = { ...empty };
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

// ── 統一內嵌切換：包包 / 配額 / 服飾與勳章 / 槍械 / 工作台 / 倉庫 ──
export function openBagModal(view = "bag", subCat = null) {
  const st = ctx.getState();
  if (!st) return;
  ensureApparelState(st);
  ensureMissionsState(st, ctx.now());
  const now = ctx.now();

  if (st.inDungeon && (view === "armory" || view === "stash" || view === "workbench")) {
    const labelMap = { armory: "槍械頁面", stash: "個人倉庫", workbench: "工作台" };
    ctx.showToast(`[鎖定] 副本與突圍進行中禁止開啟${labelMap[view] || "此頁面"}`, 2000);
    return;
  }
  if (st.customRoomId && (view === "stash" || view === "workbench")) {
    const labelMap = { stash: "個人倉庫", workbench: "工作台" };
    ctx.showToast(`[鎖定] 自訂對戰房進行中禁止開啟${labelMap[view] || "此頁面"}，請退房後操作`, 2000);
    return;
  }

  if (view === "workbench" && subCat && WORKBENCH_CATS.some((c) => c.id === subCat)) {
    activeWorkbenchCat = subCat;
  }
  if (view === "wardrobe" && subCat && (subCat === "medal" || WARDROBE_SLOTS.some((s) => s.id === subCat))) {
    activeWardrobeSlot = subCat;
  }

  document.querySelectorAll(".bag-side-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.bagNav === view);
  });
  $("bag-view-personalize")?.classList.add("hidden");
  ["bag", "quota", "wardrobe", "armory", "workbench", "stash"].forEach((v) => {
    $(`bag-view-${v}`)?.classList.toggle("hidden", view !== v);
  });
  mountPaperdollCanvas("wardrobe");

  const titleEl = $("bag-modal-title");
  if (titleEl) {
    const meta = MODAL_VIEW_TITLES[view] || MODAL_VIEW_TITLES.bag;
    titleEl.innerHTML = `${pxIconHtml(meta.icon, 15)} ${escHtml(meta.label)}`;
  }

  ctx.openModal("modal-bag");

  if (view === "wardrobe") renderWardrobeView(Boolean(subCat));
  else if (view === "workbench") renderWorkbenchView(Boolean(subCat));
  else if (view === "quota") renderQuotaView();
  else if (view === "armory") ctx.renderArmoryModal();
  else if (view === "stash") renderStashView(now);
  else renderBagView();
}

// ── 分頁 3：服飾與勳章穿戴（僅顯示已擁有品項 ＋ 頂端 3D 人物手動旋轉預覽） ──
export function renderWardrobeView(ensureActiveVisible = false) {
  const st = ctx.getState();
  const wrap = $("wardrobe-container");
  const db = window.ApparelDB;
  if (!st || !wrap || !db) return;
  ensureApparelState(st);
  ensureMissionsState(st, ctx.now());

  // 同步更新頂端 3D 人物展示台與左側 頭盔／防彈衣／包包 槽位
  updateWardrobeStage(st);

  saveTabBarScroll(wrap, "wardrobe");
  wrap.innerHTML = "";
  const eq = st.equippedApparel;
  const activeSkin = getEquippedSkinMeta(st);
  const eqMedal = getMedalMeta(st.equippedMedal);
  const roomLocked = Boolean(st.customRoomId);

  const summary = document.createElement("div");
  summary.className = "stats-box";
  summary.style.margin = "0 0 8px 0";
  const eqLines = WARDROBE_SLOTS.map((s) => {
    const it = db.getById(eq[s.id]);
    return `${renderItemIcon(s.icon, 12)} <b>${escHtml(it?.name?.zh || "未穿戴")}</b>`;
  }).join(" · ");
  const medalLine = `<div style="margin-top:4px;font-size:11px;color:${eqMedal ? eqMedal.color : "#94a3b8"};">${pxIconHtml("medal", 12)} 勳章欄位：<b>${eqMedal ? `${renderItemIcon(eqMedal.icon, 12, null, "medal")} ${escHtml(eqMedal.name)}（${escHtml(eqMedal.desc)}）` : "尚未配戴（點擊「勳章」裝備）"}</b></div>`;
  const skinNote = activeSkin
    ? `<div style="margin-top:4px;font-size:11px;color:#fde047;">${pxIconHtml("skin", 12)} 積分造型：<b>${renderItemIcon(activeSkin.icon, 12, null, "skin")} ${escHtml(activeSkin.name)}</b>（覆蓋 3D 外觀，保留裝備數值）</div>`
    : "";
  const lockNote = roomLocked
    ? `<div style="margin-top:4px;font-size:11px;color:#fca5a5;">${pxIconHtml("lock", 11)} 自訂對戰房進行中鎖定裝備與勳章切換</div>`
    : "";
  summary.innerHTML = `
    <div style="font-weight:800;margin-bottom:4px;color:#7dd3fc;">${pxIconHtml("shirt", 13)} 目前穿戴配置（僅顯示已擁有服飾）</div>
    <div style="font-size:11px;line-height:1.6;">${eqLines}</div>${medalLine}${skinNote}${lockNote}`;
  wrap.appendChild(summary);

  const pills = document.createElement("div");
  pills.className = "style-pills h-scroll-tabs";
  pills.style.marginBottom = "10px";
  WARDROBE_SLOTS.forEach((s) => {
    const list = db.getBySlot(s.id);
    const ownedCnt = list.filter((it) => isApparelOwned(st, it.id)).length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "style-pill" + (activeWardrobeSlot === s.id ? " active" : "");
    btn.innerHTML = `${renderItemIcon(s.icon, 12)} ${escHtml(s.label)}(${ownedCnt})`;
    btn.addEventListener("click", () => {
      tabScrollCache.wardrobe = pills.scrollLeft || 0;
      activeWardrobeSlot = s.id;
      renderWardrobeView(false);
    });
    pills.appendChild(btn);
  });

  // 勳章衣櫃分頁按鈕
  const ownedMedals = MEDAL_CATALOG.filter((md) => Boolean(st.devTestMode || (st.ownedMedals || []).includes(md.id)));
  const medalTabBtn = document.createElement("button");
  medalTabBtn.type = "button";
  medalTabBtn.className = "style-pill" + (activeWardrobeSlot === "medal" ? " active" : "");
  medalTabBtn.innerHTML = `${pxIconHtml("medal", 12)} 勳章(${ownedMedals.length})`;
  medalTabBtn.addEventListener("click", () => {
    tabScrollCache.wardrobe = pills.scrollLeft || 0;
    activeWardrobeSlot = "medal";
    renderWardrobeView(false);
  });
  pills.appendChild(medalTabBtn);
  wrap.appendChild(pills);
  restoreTabBarScroll(pills, "wardrobe", ensureActiveVisible);

  const grid = document.createElement("div");
  grid.className = "armory-list";

  // 勳章裝備分頁（僅顯示已解鎖勳章，下方保留前往成就按鈕）
  if (activeWardrobeSlot === "medal") {
    if (ownedMedals.length === 0) {
      const empty = document.createElement("div");
      empty.className = "stats-box";
      empty.style.cssText = "margin:0;text-align:center;";
      empty.innerHTML = `
        <div class="muted" style="margin-bottom:8px;">尚未解鎖任何成就勳章</div>
        <button type="button" class="btn-mini gold js-go-ach">${pxIconHtml("trophy", 12)} 前往成就查看解鎖條件</button>`;
      empty.querySelector(".js-go-ach")?.addEventListener("click", () => ctx.onOpenMissions?.("achievements"));
      grid.appendChild(empty);
    } else {
      ownedMedals.forEach((md) => {
        const isEq = st.equippedMedal === md.id;
        const tierBadge = md.tier === 2
          ? `${pxIconHtml("crown", 11)} 傳奇勳章 (10萬階)`
          : `${pxIconHtml("medal", 11)} 初階勳章 (1千階)`;
        const card = document.createElement("div");
        card.className = "armory-card armory-card-compact" + (isEq ? " is-equipped" : "");
        card.style.borderColor = isEq ? md.color : `${md.color}66`;
        card.innerHTML = `
          <div class="armory-card-main">
            <div class="armory-info">
              <div class="armory-name" style="color:${md.color};">
                ${renderItemIcon(md.icon, 13, { color: md.color }, "medal")} ${escHtml(md.name)} <span style="font-size:10px;opacity:0.85;">· ${tierBadge}</span>
              </div>
              <div class="armory-brief">${escHtml(md.desc)}</div>
            </div>
            <div class="armory-actions">
              ${isEq
                ? `<button type="button" class="btn-mini js-unequip-medal" ${roomLocked ? "disabled" : ""}>卸下</button>`
                : `<button type="button" class="btn-mini gold js-equip-medal" ${roomLocked ? "disabled" : ""}>${pxIconHtml("medal", 11)} 配戴</button>`}
            </div>
          </div>`;

        card.querySelector(".js-equip-medal")?.addEventListener("click", () => {
          if (st.customRoomId) { ctx.showToast("[鎖定] 自訂對戰房進行中鎖定裝備切換", 1600); return; }
          st.equippedMedal = md.id;
          computeMedalPerks(st);
          ctx.playTone("loot");
          ctx.showToast(`已配戴勳章【${md.name}】：${md.desc}`, 2200);
          renderWardrobeView();
          ctx.updateHudDom();
          ctx.syncSelf(true);
        });
        card.querySelector(".js-unequip-medal")?.addEventListener("click", () => {
          if (st.customRoomId) { ctx.showToast("[鎖定] 自訂對戰房進行中鎖定裝備切換", 1600); return; }
          st.equippedMedal = "";
          computeMedalPerks(st);
          ctx.playTone("hit");
          ctx.showToast("已卸下勳章", 1400);
          renderWardrobeView();
          ctx.updateHudDom();
          ctx.syncSelf(true);
        });
        grid.appendChild(card);
      });

      const remaining = MEDAL_CATALOG.length - ownedMedals.length;
      if (remaining > 0) {
        const more = document.createElement("div");
        more.style.cssText = "text-align:center;margin-top:4px;";
        more.innerHTML = `<button type="button" class="btn-mini js-go-ach">${pxIconHtml("trophy", 12)} 查看其他 ${remaining} 枚成就勳章條件</button>`;
        more.querySelector(".js-go-ach")?.addEventListener("click", () => ctx.onOpenMissions?.("achievements"));
        grid.appendChild(more);
      }
    }
    wrap.appendChild(grid);
    return;
  }

  // 6 大類服飾與防具：僅顯示已擁有品項
  const allSlotItems = db.getBySlot(activeWardrobeSlot);
  const ownedItems = allSlotItems.filter((it) => isApparelOwned(st, it.id));
  const unownedCnt = allSlotItems.length - ownedItems.length;

  if (ownedItems.length === 0) {
    const empty = document.createElement("div");
    empty.className = "stats-box";
    empty.style.cssText = "margin:0;text-align:center;";
    empty.innerHTML = `
      <div class="muted" style="margin-bottom:8px;">此分類目前尚未擁有任何服飾</div>
      <button type="button" class="btn-mini gold js-go-bench">${pxIconHtml("wrench", 12)} 前往工作台打造</button>`;
    empty.querySelector(".js-go-bench")?.addEventListener("click", () => {
      openBagModal("workbench", activeWardrobeSlot);
    });
    grid.appendChild(empty);
  } else {
    ownedItems.forEach((it) => {
      const isEquipped = eq[it.slot] === it.id;
      const tc = TIER_COLORS[it.tier] || TIER_COLORS[1];

      const statBits = [];
      if (it.stats?.maxArmorHp) statBits.push(`護甲上限 ${it.stats.maxArmorHp}`);
      if (it.stats?.helmetHp) statBits.push(`頭甲 ${it.stats.helmetHp}`);
      if (it.stats?.maxWeight) statBits.push(`負重 ${it.stats.maxWeight}kg`);
      if (statBits.length === 0 && it.stats?.desc) statBits.push(it.stats.desc);

      const card = document.createElement("div");
      card.className = "armory-card armory-card-compact" + (isEquipped ? " is-equipped" : "");
      card.innerHTML = `
        <div class="armory-card-main">
          <div class="armory-info">
            <div class="armory-name" style="color:${tc.color};">
              <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${it.color};border:1px solid ${it.accent};margin-right:5px;vertical-align:middle;"></span>
              ${renderItemIcon(it.icon, 13, { color: it.color, accent: it.accent }, "shirt")} [${tc.label}] ${escHtml(it.name.zh)}
            </div>
            <div class="armory-brief">${escHtml(statBits.join(" · "))}</div>
          </div>
          <div class="armory-actions">
            ${isEquipped
              ? `<button type="button" class="btn-mini accent" disabled>${pxIconHtml("check", 11)} 穿戴中</button>`
              : `<button type="button" class="btn-mini accent js-wear-apparel" ${roomLocked ? "disabled" : ""}>穿戴</button>`}
          </div>
        </div>`;

      card.querySelector(".js-wear-apparel")?.addEventListener("click", () => {
        if (st.customRoomId) { ctx.showToast("[鎖定] 自訂對戰房進行中鎖定裝備與外觀切換", 1600); return; }
        equipApparelItem(st, it, false);
        ctx.playTone("hit");
        ctx.showToast(`已換上【${it.name.zh}】`, 1500);
        renderWardrobeView();
        ctx.updateHudDom();
        ctx.syncSelf(true);
      });

      grid.appendChild(card);
    });

    if (unownedCnt > 0 && !st.inDungeon && !st.customRoomId) {
      const hint = document.createElement("div");
      hint.style.cssText = "text-align:center;margin-top:4px;";
      hint.innerHTML = `<button type="button" class="btn-mini gold js-go-bench">${pxIconHtml("wrench", 12)} 工作台還有 ${unownedCnt} 款可打造</button>`;
      hint.querySelector(".js-go-bench")?.addEventListener("click", () => {
        openBagModal("workbench", activeWardrobeSlot);
      });
      grid.appendChild(hint);
    }
  }
  wrap.appendChild(grid);
}

// ── 分頁 5：工作台（8 大類橫式選單：槍械／配件／帽飾／外衣／包包／上衣／褲子／鞋子 · 僅顯示未擁有品項） ──
function craftApparelItem(st, item) {
  if (!st || !item) return;
  if (st.inDungeon || st.customRoomId) {
    ctx.showToast("[鎖定] 副本或自訂對戰房進行中禁止打造裝備", 1800);
    return;
  }
  const cp = ctx.ensureCraftPartsObj();
  const recipe = window.ItemDB?.getApparelPartRecipe?.(item.tier, item.slot, item.id) || [];

  if (!st.devTestMode) {
    for (const req of recipe) {
      const pt = window.ItemDB?.getCraftPart?.(req.partId);
      const have = Number(cp[req.partId] || 0);
      if (have < req.count) {
        ctx.showToast(`${pt?.name?.zh || req.partId} 不足（需 ${req.count}，現有 ${have}）`, 2200);
        return;
      }
    }
    recipe.forEach((req) => {
      cp[req.partId] = Math.max(0, Number(cp[req.partId] || 0) - req.count);
    });
  }

  ensureApparelState(st);
  if (!st.ownedApparel.includes(item.id)) st.ownedApparel.push(item.id);
  equipApparelItem(st, item, true);
  ctx.captureAcLedger?.();
  ctx.playTone("loot");
  ctx.showToast(`打造成功！已獲得並穿戴【${item.name.zh}】`, 2200);
  renderWorkbenchView();
  ctx.updateHudDom();
  ctx.syncSelf(true);
}

export function renderWorkbenchView(ensureActiveVisible = false) {
  const st = ctx.getState();
  const wrap = $("workbench-container");
  const db = window.ApparelDB;
  if (!st || !wrap || !db) return;
  ensureApparelState(st);

  const cp = ctx.ensureCraftPartsObj();
  saveTabBarScroll(wrap, "workbench");
  wrap.innerHTML = "";

  // 頂端 8 大類單排橫式滑動選單（槍械｜配件｜帽飾｜外衣｜包包｜上衣｜褲子｜鞋子）
  const pills = document.createElement("div");
  pills.className = "style-pills h-scroll-tabs";
  pills.style.marginBottom = "8px";
  WORKBENCH_CATS.forEach((c) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "style-pill" + (activeWorkbenchCat === c.id ? " active" : "");
    btn.innerHTML = `${renderItemIcon(c.icon, 12)} ${escHtml(c.label)}`;
    btn.addEventListener("click", () => {
      tabScrollCache.workbench = pills.scrollLeft || 0;
      activeWorkbenchCat = c.id;
      renderWorkbenchView(false);
    });
    pills.appendChild(btn);
  });
  wrap.appendChild(pills);
  restoreTabBarScroll(pills, "workbench", ensureActiveVisible);

  // 分頁 1：未擁有槍械打造（串接 armory_ui.js?v=11.5）
  if (activeWorkbenchCat === "weapon") {
    const fn = ctx.renderWorkbenchWeapons || ArmoryUi.renderWorkbenchWeapons;
    if (typeof fn === "function") {
      const body = document.createElement("div");
      wrap.appendChild(body);
      fn(body);
      return;
    }
  }

  // 分頁 2：未擁有配件打造（串接 armory_ui.js?v=11.5）
  if (activeWorkbenchCat === "attachment") {
    const fn = ctx.renderWorkbenchAttachments || ArmoryUi.renderWorkbenchAttachments;
    if (typeof fn === "function") {
      const body = document.createElement("div");
      wrap.appendChild(body);
      fn(body);
      return;
    }
  }

  // 分頁 3~8：6 大類服飾與防具（僅顯示未擁有品項）
  const gearPartSummary = [1, 2, 3, 4, 5].map((t) => {
    const sum = (window.ItemDB?.getCraftPartsByTier?.(t, "gear") || []).reduce((acc, pt) => acc + Number(cp[pt.id] || 0), 0);
    return `T${t}:<b>${sum}</b>`;
  }).join(" ");

  const resBox = document.createElement("div");
  resBox.className = "stats-box";
  resBox.style.margin = "0 0 8px 0";
  resBox.innerHTML = `
    <div><b>${pxIconHtml("wrench", 13)} 服飾／防具打造（僅顯示未擁有 · 純材料 100% 成功）</b></div>
    <div>${pxIconHtml("fabric", 12)} 紡織／防具材料：${gearPartSummary}</div>
    <div class="muted">材料來源：副本通關、公園突圍寶箱，或在「${pxIconHtml("bag", 11)} 包包」分解搜刮到的防具戰利品</div>`;
  wrap.appendChild(resBox);

  const items = db.getBySlot(activeWorkbenchCat).filter((it) => !st.ownedApparel.includes(it.id));

  if (items.length === 0) {
    const done = document.createElement("div");
    done.className = "stats-box";
    done.style.cssText = "margin:0;text-align:center;";
    done.innerHTML = `
      <div style="font-weight:800;color:#4ade80;margin-bottom:6px;">${pxIconHtml("check", 13)} 此分類全部款式皆已擁有！</div>
      <button type="button" class="btn-mini accent js-wb-go-wardrobe">${pxIconHtml("shirt", 12)} 前往服飾頁穿戴</button>`;
    done.querySelector(".js-wb-go-wardrobe")?.addEventListener("click", () => {
      openBagModal("wardrobe", activeWorkbenchCat);
    });
    wrap.appendChild(done);
    return;
  }

  [1, 2, 3, 4, 5].forEach((tierNum) => {
    const tierItems = items.filter((it) => it.tier === tierNum);
    if (tierItems.length === 0) return;

    const tc = TIER_COLORS[tierNum] || TIER_COLORS[1];
    const sec = document.createElement("div");
    sec.className = "armory-tier-section";
    sec.innerHTML = `
      <div class="armory-tier-head">
        <span class="armory-tier-badge" style="color:${tc.color};border-color:${tc.color}55;">${tc.label}</span>
        <span class="muted">未擁有 ${tierItems.length} 款</span>
      </div>`;

    const grid = document.createElement("div");
    grid.className = "armory-tier-grid";

    tierItems.forEach((it) => {
      const recipe = window.ItemDB?.getApparelPartRecipe?.(it.tier, it.slot, it.id) || [];
      const enough = st.devTestMode || recipe.every((r) => Number(cp[r.partId] || 0) >= r.count);
      const recipeHtml = recipe.map((r) => {
        const pt = window.ItemDB?.getCraftPart?.(r.partId);
        const iconHtml = pt ? renderItemIcon(pt.icon, 11, null, "fabric") : pxIconHtml("part", 11);
        const nm = pt ? `[T${pt.tier}]${escHtml(pt.name?.zh || r.partId)}` : escHtml(r.partId);
        return `${iconHtml} ${nm}x${r.count}(有${cp[r.partId] || 0})`;
      }).join(" · ");

      const card = document.createElement("div");
      card.className = "armory-card armory-card-compact";
      card.innerHTML = `
        <div class="armory-card-main">
          <div class="armory-info">
            <div class="armory-name" style="color:${tc.color};">
              <span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${it.color};border:1px solid ${it.accent};margin-right:5px;vertical-align:middle;"></span>
              ${renderItemIcon(it.icon, 13, { color: it.color, accent: it.accent }, "shirt")} ${escHtml(it.name.zh)}
            </div>
            <div class="armory-brief">${escHtml(it.stats?.desc || "")}</div>
          </div>
          <div class="armory-actions">
            <button type="button" class="btn-mini ${enough ? "gold" : ""} js-wb-craft">${pxIconHtml("wrench", 11)} 打造</button>
          </div>
        </div>
        <div class="armory-craft-foot"><div class="armory-craft-req" style="color:${enough ? "#fde68a" : "#94a3b8"};">${recipeHtml}</div></div>`;

      card.querySelector(".js-wb-craft")?.addEventListener("click", () => craftApparelItem(st, it));
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    wrap.appendChild(sec);
  });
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
  SUPPLY_QUOTA_ITEMS.forEach((it) => { while (adjustSupplyQuota(it.id, 1)) moved += 1; });
  ADR_QUOTA_ITEMS.forEach((it) => { while (adjustSupplyQuota(it.id, 1)) moved += 1; });
  THROWABLE_SHOP_ITEMS.forEach((ti) => { while (adjustThrowableQuota(ti.id, 1)) moved += 1; });

  if (moved > 0) {
    ctx.playTone("hit");
    ctx.showToast(`已快速補入 ${moved} 件戰術補給至快捷欄`, 1600);
    renderQuotaView(); ctx.updateHudDom(); ctx.syncSelf(true);
  } else {
    ctx.showToast("快捷配額已滿或背包無可補充物資", 1500);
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
    <button type="button" class="btn-mini gold" id="btn-quota-autofill">${pxIconHtml("bolt", 12)} 一鍵補滿</button>`;
  topBar.querySelector("#btn-quota-autofill")?.addEventListener("click", autoFillAllQuotas);
  stage.appendChild(topBar);

  const makeRow = (icon, name, bagCnt, eqCnt, maxLabel, canSub, canAdd, onSub, onAdd) => {
    const row = document.createElement("div");
    row.className = "quota-row";
    const bagTxt = st.devTestMode ? "∞" : String(bagCnt);
    row.innerHTML = `
      <span class="quota-lbl">${renderItemIcon(icon, 13)} <b>${escHtml(name)}</b> <span class="muted">(包:${bagTxt})</span></span>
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
  throwSec.innerHTML = `<div class="quota-sec-head"><b>${pxIconHtml("frag", 13)} 投擲物配額（0 冷卻）</b><span class="quota-cap">${throwTotal} / ${QUICK_THROWABLE_MAX} 顆</span></div>`;
  THROWABLE_SHOP_ITEMS.forEach((ti) => {
    const bagCnt = Number(st.inv?.[ti.id] || 0);
    const eqCnt = Number(qt[ti.id] || 0);
    const canAdd = throwTotal < QUICK_THROWABLE_MAX && (st.devTestMode || bagCnt > 0);
    const iconKey = INV_NAMES[ti.id]?.icon || ti.icon || "frag";
    throwSec.appendChild(makeRow(iconKey, ti.name, bagCnt, eqCnt, "", eqCnt > 0, canAdd, () => adjustThrowableQuota(ti.id, -1), () => adjustThrowableQuota(ti.id, 1)));
  });
  stage.appendChild(throwSec);

  const supSec = document.createElement("div");
  supSec.className = "quota-section";
  supSec.innerHTML = `<div class="quota-sec-head"><b>${pxIconHtml("med", 13)} 醫療、濾毒罐與戰術補給配額</b><span class="muted" style="font-size:11px;">各別攜行上限</span></div>`;
  SUPPLY_QUOTA_ITEMS.forEach((si) => {
    const bagCnt = Number(st.inv?.[si.id] || 0);
    const eqCnt = Number(qs[si.id] || 0);
    const canAdd = eqCnt < si.max && (st.devTestMode || bagCnt > 0);
    supSec.appendChild(makeRow(si.icon, si.name, bagCnt, eqCnt, String(si.max), eqCnt > 0, canAdd, () => adjustSupplyQuota(si.id, -1), () => adjustSupplyQuota(si.id, 1)));
  });
  stage.appendChild(supSec);

  const adrSec = document.createElement("div");
  adrSec.className = "quota-section";
  adrSec.innerHTML = `<div class="quota-sec-head"><b>${pxIconHtml("bolt", 13)} 腎上腺素配額（A/B/C 共用）</b><span class="quota-cap">${adrTotal} / ${ADR_GROUP_MAX} 支</span></div>`;
  ADR_QUOTA_ITEMS.forEach((ai) => {
    const bagCnt = Number(st.inv?.[ai.id] || 0);
    const eqCnt = Number(qs[ai.id] || 0);
    const canAdd = adrTotal < ADR_GROUP_MAX && (st.devTestMode || bagCnt > 0);
    adrSec.appendChild(makeRow(ai.icon, ai.name, bagCnt, eqCnt, "", eqCnt > 0, canAdd, () => adjustSupplyQuota(ai.id, -1), () => adjustSupplyQuota(ai.id, 1)));
  });
  stage.appendChild(adrSec);

  if (!grid) return;
  grid.innerHTML = "";
  const bagSupplies = [];
  Object.keys(INV_NAMES).forEach((id) => {
    if (!QUOTA_ITEM_IDS.has(id)) return;
    const cnt = Number(st.inv?.[id] || 0);
    const uw = typeof SUPPLY_UNIT_WEIGHT[id] === "number"
      ? SUPPLY_UNIT_WEIGHT[id]
      : (window.ItemDB?.getItemUnitWeight?.("inv", id) || 0.15);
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
    card.innerHTML = `<span>${renderItemIcon(it.icon, 16)}</span><b>${escHtml(it.name)}</b><span>x${it.count} · ${fmtKg(it.unitWeight * it.count)}</span>`;
    card.addEventListener("click", () => {
      const ok = ["frag", "flash", "smoke"].includes(it.id)
        ? adjustThrowableQuota(it.id, 1)
        : adjustSupplyQuota(it.id, 1);
      if (ok) { ctx.playTone("hit"); renderQuotaView(); ctx.updateHudDom(); ctx.syncSelf(true); }
      else ctx.showToast("該項目配額已達攜行上限", 1400);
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

  Object.keys(INV_NAMES).forEach((id) => {
    const cnt = Number(st.inv?.[id] || 0);
    if (cnt > 0) {
      const unitWeight = typeof SUPPLY_UNIT_WEIGHT[id] === "number"
        ? SUPPLY_UNIT_WEIGHT[id]
        : (window.ItemDB?.getItemUnitWeight?.("inv", id) || 0.15);
      items.push({
        key: `inv_${id}`, kind: "inv", id, count: cnt,
        unitWeight, totalWeight: Number((unitWeight * cnt).toFixed(2)),
        unitSell: INV_NAMES[id].sell, sellStep: 1,
        ...INV_NAMES[id],
      });
    }
  });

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
      unitSell: 45, name: "反裝甲火箭彈", icon: "px:rocket", cat: "tactical", isAmmo: true,
    });
  }

  const allParts = Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : [];
  allParts.forEach((pt) => {
    const cnt = Number(cp[pt.id] || 0);
    if (cnt > 0) {
      const uw = Number(pt.weight || 0.18);
      const fallbackIcon = pt.group === "gear" ? "px:fabric" : "px:part";
      items.push({
        key: `cp_${pt.id}`, kind: "craftPart", id: pt.id, count: cnt,
        unitWeight: uw, totalWeight: Number((uw * cnt).toFixed(2)),
        unitSell: Math.max(8, Math.round(pt.baseCoins * 0.5)), sellStep: 1,
        name: `[T${pt.tier}]${pt.name?.zh || pt.id}`,
        icon: resolveIconKey(pt.icon, fallbackIcon),
        cat: "parts",
        partGroup: pt.group || "weapon",
      });
    }
  });

  ["t1", "t2", "t3", "t4", "t5"].forEach((k, i) => {
    const cnt = Number(tb[k] || 0);
    if (cnt > 0) {
      const uw = 0.05;
      items.push({
        key: `bp_${k}`, kind: "bp", id: k, count: cnt,
        unitWeight: uw, totalWeight: Number((uw * cnt).toFixed(2)),
        unitSell: (i + 1) * 35, sellStep: 1,
        name: `T${i + 1}藍圖`, icon: "px:blueprint", cat: "blueprint",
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
      name: "破碎藍圖", icon: "px:shard", cat: "blueprint",
    });
  }

  if ((st.techStones || 0) > 0) {
    items.push({
      key: "sp_stone", kind: "special", id: "techStones", count: st.techStones,
      unitWeight: 0.20, totalWeight: Number((0.20 * st.techStones).toFixed(2)),
      unitSell: 0, sellStep: 1, name: "技術祕石", icon: "px:gem", cat: "special",
    });
  }
  if ((st.revives || 0) > 0) {
    items.push({
      key: "sp_revive", kind: "special", id: "revives", count: st.revives,
      unitWeight: 0.02, totalWeight: Number((0.02 * st.revives).toFixed(2)),
      unitSell: 0, sellStep: 1, name: "立即復活卷", icon: "px:ticket", cat: "special",
    });
  }
  if (st.lotteryTicketMonth === getMonthKey()) {
    items.push({
      key: "sp_lottery", kind: "special", id: "lottery", count: 1,
      unitWeight: 0, totalWeight: 0,
      unitSell: 0, sellStep: 1, name: `${st.lotteryTicketMonth}彩券`, icon: "px:lottery", cat: "special",
    });
  }

  (st.lootBag || []).forEach((lt, idx) => {
    const qty = Math.max(1, Number(lt.count || 1));
    const uw = Number(lt.weight || 0.30);
    const isRaidGear = lt.kind === "raidWeapon" || lt.kind === "raidMod";
    let displayName = lt.name || "戰利品";
    let detailLabel = displayName;
    const fallbackIcon = lt.kind === "raidWeapon" ? "px:gun" : (lt.kind === "raidMod" ? "px:wrench" : "px:box");
    const icon = resolveIconKey(lt.icon, fallbackIcon);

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
  ensureApparelState(st);

  // 相容既有外觀按鈕呼叫（若目前位於服飾分頁，立刻更新 3D 人物與槽位）
  updateWardrobeStage(st);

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
      <span>${renderItemIcon(it.icon, 16)}</span>
      <b>${escHtml(it.name)}</b>
      <span>x${it.count}</span>
      <span style="font-size:9px;color:#7dd3fc;">${wtLine}</span>`;
    card.addEventListener("click", () => {
      if (selectedBagItemKey !== it.key) {
        selectedBagItemKey = it.key;
        selectedSellQty = Math.min(it.count, it.sellStep || 1);
      }
      renderBagView();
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
  const tradeBlocked = Boolean(st.inDungeon || st.customRoomId);

  const canSell = !tradeBlocked && it.unitSell > 0 && !it.isRaidGear;
  const sellTotalCoins = Math.max(1, Math.round(it.unitSell * selectedSellQty));
  const batchTxt = (it.kind === "ammo" || it.kind === "rocket") && it.batch > 1 ? ` x${it.batch}` : "";
  const canDeposit = !tradeBlocked && ctx.now() >= st.stashCombatLockUntil
    && !it.isRaidGear
    && (it.kind === "loot" || it.kind === "inv" || it.kind === "craftPart" || it.kind === "ammo" || it.kind === "rocket");
  const canQuota = it.kind === "inv" && QUOTA_ITEM_IDS.has(it.id);
  const canDismantle = !st.customRoomId && !it.isRaidGear && (it.kind === "loot" || it.kind === "bp");

  const lootMeta = it.kind === "loot" && it.raw?.id ? window.ItemDB?.getLoot?.(it.raw.id) : null;
  const salvagePt = lootMeta?.salvage ? window.ItemDB?.getCraftPart?.(lootMeta.salvage.partId) : null;
  const dismantleLabel = salvagePt
    ? `${pxIconHtml("recycle", 11)} 拆解 (${renderItemIcon(salvagePt.icon, 11, null, "fabric")} ${escHtml(salvagePt.name?.zh || lootMeta.salvage.partId)}x${lootMeta.salvage.count})`
    : `${pxIconHtml("recycle", 11)} 分解 1 件`;

  const wtSummary = it.count > 1
    ? `單重 ${fmtKg(it.unitWeight)} · 總重 ${fmtKg(it.totalWeight)}`
    : `重量 ${fmtKg(it.unitWeight)}`;
  const titleTxt = it.detailLabel || it.name;

  actBox.innerHTML = `
    <div><b>${renderItemIcon(it.icon, 13)} ${escHtml(titleTxt)}</b>（持有 x${it.count}）</div>
    <div class="muted" style="font-size:11px;color:#bae6fd;">${pxIconHtml("weight", 11)} ${wtSummary}${it.isRaidGear ? " · 撤離後自動入庫（重複品折算遊戲幣）" : ""}</div>
    ${tradeBlocked && it.unitSell > 0 ? `<div class="muted" style="font-size:11px;color:#fca5a5;">${pxIconHtml("lock", 11)} 副本、突圍或自訂對戰房進行中禁止販售與存取倉庫</div>` : ""}
    ${canSell ? `
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px;">
        <span class="muted" style="font-size:11px;">販售數量：</span>
        <button type="button" class="btn-mini js-sell-dec">−${step > 1 ? step : ""}</button>
        <b class="quota-num" id="bag-sell-qty">${selectedSellQty}</b>
        <button type="button" class="btn-mini js-sell-inc">+${step > 1 ? step : ""}</button>
        <button type="button" class="btn-mini accent js-sell-all">全部(${it.count})</button>
        <button type="button" class="btn-mini gold js-bag-sell">${pxIconHtml("coin", 11)} 出售 x${selectedSellQty} (+${sellTotalCoins}幣)</button>
      </div>` : ""}
    <div class="dg-tool-row" style="margin:2px 0 0 0;">
      ${canQuota ? `<button type="button" class="btn-mini accent js-bag-quota">${pxIconHtml("quota", 11)} 裝入配額</button>` : ""}
      ${canDismantle ? `<button type="button" class="btn-mini js-bag-dismantle">${dismantleLabel}</button>` : ""}
      ${!tradeBlocked && (it.kind === "craftPart" || it.kind === "bp" || it.kind === "brokenBp") ? `<button type="button" class="btn-mini accent js-bag-craft">${pxIconHtml("wrench", 11)} 前往工作台</button>` : ""}
      ${canDeposit ? `<button type="button" class="btn-mini ally js-bag-stash">${pxIconHtml("box", 11)} 存入倉庫${batchTxt}</button>` : ""}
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
    if (st.inDungeon || st.customRoomId) {
      ctx.showToast("[鎖定] 副本、突圍或自訂對戰房進行中禁止販售物品", 1800);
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
      st.inv = st.inv || {};
      st.inv[it.id] = Math.max(0, (st.inv[it.id] || 0) - qty);
    } else if (it.kind === "craftPart") {
      const cp = ctx.ensureCraftPartsObj();
      cp[it.id] = Math.max(0, (cp[it.id] || 0) - qty);
    } else if (it.kind === "bp") {
      const tb = ctx.ensureTierBlueprints();
      tb[it.id] = Math.max(0, (tb[it.id] || 0) - qty);
    } else if (it.kind === "brokenBp") {
      st.brokenBlueprints = Math.max(0, (st.brokenBlueprints || 0) - qty);
    } else if (it.kind === "ammo") {
      st.ammoReserve = st.ammoReserve || {};
      st.ammoReserve[it.id] = Math.max(0, (st.ammoReserve[it.id] || 0) - qty);
    } else if (it.kind === "rocket") {
      st.rockets = Math.max(0, (st.rockets || 0) - qty);
    }

    if (!st.devTestMode) st.coins += earned;
    ctx.captureAcLedger?.();
    selectedBagItemKey = null;
    selectedSellQty = 1;
    ctx.playTone("loot");
    ctx.showToast(`已出售【${it.name} x${qty}】＋${earned} 幣`, 1500);
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });

  actBox.querySelector(".js-bag-dismantle")?.addEventListener("click", () => {
    if (st.customRoomId) {
      ctx.showToast("[鎖定] 自訂對戰房進行中禁止拆解物品", 1600);
      return;
    }
    if (it.kind === "loot") {
      const entry = st.lootBag?.[it.id];
      if (!entry) return;
      const tier = clamp(Number(entry.tier || 1), 1, 5);
      const cur = Math.max(1, Number(entry.count || 1));
      if (cur > 1) entry.count = cur - 1;
      else st.lootBag.splice(it.id, 1);

      if (lootMeta?.salvage) {
        const cp = ctx.ensureCraftPartsObj();
        const { partId, count } = lootMeta.salvage;
        cp[partId] = Number(cp[partId] || 0) + count;
        const pt = window.ItemDB?.getCraftPart?.(partId);
        ctx.showToast(`已拆解獲得 [T${pt?.tier || tier}]${pt?.name?.zh || partId} x${count}`, 1800);
      } else {
        const gained = grantRandomCraftParts(st, 1, tier, tier);
        ctx.showToast(`已分解為 ${gained.join(" ")}`, 1600);
      }
    } else if (it.kind === "bp") {
      const tb = ctx.ensureTierBlueprints();
      tb[it.id] = Math.max(0, (tb[it.id] || 0) - 1);
      st.brokenBlueprints = (st.brokenBlueprints || 0) + 2;
      ctx.showToast("已分解為 破碎藍圖 x2", 1600);
    }
    ctx.captureAcLedger?.();
    selectedBagItemKey = null;
    ctx.playTone("reload");
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });

  actBox.querySelector(".js-bag-craft")?.addEventListener("click", () => {
    if (it.kind === "craftPart" && it.partGroup === "gear") {
      openBagModal("workbench", "vest");
    } else {
      openBagModal("workbench", "weapon");
    }
  });

  actBox.querySelector(".js-bag-stash")?.addEventListener("click", () => {
    if (st.inDungeon || st.customRoomId) {
      ctx.showToast("[鎖定] 副本、突圍或自訂對戰房進行中禁止存取倉庫", 1800);
      return;
    }
    if (!Array.isArray(st.stash)) st.stash = [];
    const stashW = st.stash.reduce((s, x) => s + Number(x.weight || 0.25), 0);
    const addWeight = it.kind === "ammo"
      ? Number(Math.max(0.05, Math.min(it.batch, Number(st.ammoReserve?.[it.id] || 0)) * it.unitWeight).toFixed(2))
      : it.unitWeight;
    if (stashW + addWeight > ctx.STASH_MAX_WEIGHT) {
      ctx.showToast(`個人倉庫負重不足（剩餘 ${(ctx.STASH_MAX_WEIGHT - stashW).toFixed(1)}kg）`, 1600);
      return;
    }

    if (it.kind === "loot") {
      const entry = st.lootBag?.[it.id];
      if (!entry) return;
      const cur = Math.max(1, Number(entry.count || 1));
      const oneCopy = { ...entry, count: 1 };
      if (cur > 1) entry.count = cur - 1;
      else st.lootBag.splice(it.id, 1);
      st.stash.push({
        kind: "loot",
        name: oneCopy.name,
        icon: resolveIconKey(oneCopy.icon, "px:box"),
        weight: oneCopy.weight || 0.3,
        raw: oneCopy,
      });
    } else if (it.kind === "inv") {
      st.inv = st.inv || {};
      st.inv[it.id] = Math.max(0, (st.inv[it.id] || 0) - 1);
      st.stash.push({ kind: "inv", id: it.id, name: it.name, icon: it.icon, weight: it.unitWeight });
    } else if (it.kind === "craftPart") {
      const cp = ctx.ensureCraftPartsObj();
      cp[it.id] = Math.max(0, (cp[it.id] || 0) - 1);
      st.stash.push({ kind: "craftPart", id: it.id, name: it.name, icon: it.icon, weight: it.unitWeight });
    } else if (it.kind === "ammo") {
      st.ammoReserve = st.ammoReserve || {};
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
      st.stash.push({ kind: "rocket", id: "rocket", count: 1, name: "反裝甲火箭彈", icon: "px:rocket", weight: it.unitWeight });
    }
    ctx.captureAcLedger?.();
    selectedBagItemKey = null;
    ctx.playTone("hit");
    ctx.showToast("已存入個人倉庫（死亡不掉落）", 1500);
    renderBagView(); ctx.updateHudDom(); ctx.syncSelf(true);
  });
}

export function renderStashView(now = ctx.now()) {
  const st = ctx.getState();
  if (!st) return;
  if (!Array.isArray(st.stash)) st.stash = [];
  const lockBanner = $("stash-lock-banner");
  const capEl = $("stash-cap-info");
  const grid = $("stash-item-grid");
  const combatLocked = now < st.stashCombatLockUntil;
  const modeLocked = Boolean(st.inDungeon || st.customRoomId);
  const locked = combatLocked || modeLocked;

  if (lockBanner) {
    if (modeLocked) {
      lockBanner.classList.remove("hidden");
      lockBanner.innerHTML = `${pxIconHtml("lock", 12)} 副本、突圍或自訂對戰房進行中禁止存取個人倉庫`;
    } else if (combatLocked) {
      lockBanner.classList.remove("hidden");
      lockBanner.innerHTML = `${pxIconHtml("lock", 12)} PvP 戰鬥受擊鎖定中：每中一槍重新計算 1 分鐘（剩 ${escHtml(fmtMMSS(st.stashCombatLockUntil - now))}）`;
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
    const iconKey = resolveStashIconKey(it);
    card.innerHTML = `
      <span>${pxIconHtml(iconKey, 16)}</span>
      <b>${escHtml(it.name || "物資")}</b>
      <span style="font-size:9.5px;color:#7dd3fc;">${fmtKg(it.weight || 0.25)}</span>
      <span>點擊取出</span>`;
    card.addEventListener("click", () => {
      if (st.inDungeon || st.customRoomId || ctx.now() < st.stashCombatLockUntil) return;
      const item = st.stash.splice(idx, 1)[0];
      if (!item) return;
      if (item.kind === "loot" && item.raw) {
        if (!Array.isArray(st.lootBag)) st.lootBag = [];
        st.lootBag.push({ ...item.raw, count: Math.max(1, Number(item.raw.count || 1)) });
      } else if (item.kind === "inv" && item.id) {
        st.inv = st.inv || {};
        st.inv[item.id] = (st.inv[item.id] || 0) + 1;
      } else if (item.kind === "craftPart" && item.id) {
        const cp = ctx.ensureCraftPartsObj();
        cp[item.id] = (cp[item.id] || 0) + 1;
      } else if (item.kind === "ammo" && item.id) {
        st.ammoReserve = st.ammoReserve || {};
        st.ammoReserve[item.id] = (st.ammoReserve[item.id] || 0) + Math.max(1, Number(item.count || 1));
      } else if (item.kind === "rocket") {
        st.rockets = (st.rockets || 0) + Math.max(1, Number(item.count || 1));
      }

      ctx.captureAcLedger?.();
      ctx.playTone("hit");
      ctx.showToast(`已從倉庫取出【${item.name}】`, 1400);
      renderStashView(ctx.now()); ctx.updateHudDom(); ctx.syncSelf(true);
    });
    grid.appendChild(card);
  });
}
