// ==========================================================
// GLOBAL AR HUNT V12 - 戰場 HUD、防毒濾毒罐量條、VR 右眼鏡像、360° 掃描與彈窗 UI 模組 (hud_ui.js)
// 1. 自 game.js 拆出所有 HUD DOM 更新、VR 雙眼同步鏡像、倉庫遊戲幣保險箱、復活針彈窗、嘲諷卡、360° 掃描與副本進場彈窗
// 2. 新增 V11.5 血甲數值內嵌進度條與喪屍模式專屬濾毒罐量條（平時隱藏、直橫向位於武器列上方並自動讓位予戰術輪盤、VR 雙眼對齊 Arm 下方）
// 3. 副本倒地遮罩即時顯示 30% 純遊戲幣廣告領回預估額度 (getDungeonDeathSalvageCoins)，徹底移除看廣告復活顯示
// 4. 全面移除系統 Emoji，統一透過 pixel_icons.js?v=12.0 渲染原創像素圖示
// ==========================================================
import {
  $, clamp, distMeters, fmtMMSS, fmtDuration, cardinal, escHtml,
} from "./utils.js?v=12.0";
import { playTone, playReloadStage, unlockAudio } from "./audio.js?v=12.0";
import { updatePartyHud } from "./party.js?v=12.0";
import { isTacMapOpen, closeTacMap } from "./map.js?v=12.0";
import { getBuildingScanStatus } from "./buildings.js?v=12.0";
import {
  EXTRACTION_ENTRANCE_OPEN_M, DUNGEON_MODES, SKIRMISH_DAILY_MAX, SKIRMISH_MAX_ROUNDS,
  ZOMBIE_DAILY_MAX, ZOMBIE_MAX_ROUNDS, FIXED_NEST_UNLOCK_KILLS,
  RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL, NEST_PHASE_META,
  isSkirmishActive, isZombieHordeActive, startSkirmishRun, startZombieHordeRun,
  checkPartyPersonalCooldown, getPersonalCooldownKey, getZombieZoneDoc,
  getReviveSyringeCandidates, getDungeonStats, getNextRotationMs, getSiteVariant,
  getRequiredKeyMeta, getSiteStatus, canJoinActiveSlot, getModeReward,
  getDistanceToLargeParkBoundary, getExtractionCycleInfo, isNpcSafeModeActive,
  getActiveMissionTracker, getDungeonDeathSalvageCoins, getV9SceneEntities,
} from "./dungeon.js?v=12.0";
import {
  isCustomRoomActive, isCustomRoomItemBanned, isCustomRoomWeaponBanned,
} from "./custom_room.js?v=12.0";
import { getMedalMeta, updateMissionBadgeDom } from "./missions.js?v=12.0";
import {
  REVIVE_SYRINGE_COOLDOWN_MS, REVIVE_SYRINGE_QUOTA_MAX,
  refillReviveSyringeFromBag, ensureDailyReset, getLootBagSummary, renderSupplyStrip,
} from "./shop.js?v=12.0";
import { setVrRenderOptions, getPcQualityPreset, setPcRenderQuality } from "./scene3d.js?v=12.0";
import { getGamepadStatus } from "./gamepad.js?v=12.0";
import { ensureQuickSupplies } from "./bag_ui.js?v=12.0";
import { t, getContinentLabel } from "./i18n.js?v=12.0";
import { getCountryFlag } from "./geo_region.js?v=12.0";
import {
  ACTIVE_WINDOW_MS, MAX_HP, MAX_ARMOR_HP, MAX_AC_VIOLATIONS,
  KILL_TAUNT_STICKERS, getTauntStickerMeta, isHeavyWeapon, isLauncherWeapon,
  state, nowMs, canUseIronSight, getSlotWeapon, getCurrentWeapon,
} from "./state.js?v=12.0";
import {
  syncAiModeUi, setSpaceFloorBounds, formatFloorLabel, detectEnvironmentSuggestion,
  startSpaceScan360, stopSpaceScan360, getSpaceScanState, applyAutoEnvMode,
  stopClothingScanPreview,
} from "./vision_ai.js?v=12.0";
import { switchCameraForVr, requestIosSensorPermissionsSync } from "./sensors.js?v=12.0";
import { captureAcLedger, getAcLockState } from "./world_spawner.js?v=12.0";
import {
  getCurrentZoom, startWeaponEquip, syncDistanceWheelPanel,
  triggerSupplyAction, equipThrowable, syncSelf,
} from "./combat_pvp.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { formatWeatherHudTag } from "./weather_sky.js?v=12.0";
import { forceRebuildPcWorld3D } from "./pc_world_3d.js?v=12.0";
import {
  getPcVehicleWeapons, getPcVehiclePrimaryWeapons, getPcVehicleCoaxWeapon,
  getActivePcVehicleWeapon, getPcVehicleMeta, getPcVehicleSeatMeta, ensurePcVehicleMags,
  isPcSeatUsingHandWeapon, isPcCivilianVehicle,
  PC_UI_SCALE_KEY, PC_SHOW_TOUCH_KEY, applyPcUiPreferences,
} from "./pc_controls.js?v=12.0";

const VR_HUD_POS_KEY = "ar_vr_hud_pos_v11";
let lastVehWeaponStripSig = "";

let deps = {
  getDb: () => null,
  getFb: () => null,
  enterDungeon: async () => {},
  isProtectionActive: () => false,
  isManualUnlockableShield: () => false,
  getEffectiveRiotMaxHp: () => 300,
  onPcModalsClosed: () => {},
};

let selectedDungeonSite = null;
let pendingScanLaunch = null;
let scanQuickBattleMode = "skirmish";
let scanFloorVal = 1;
let scanMaxFloorVal = 1;
let scanMinBasementVal = 0;

let lastPortalSummaryMs = 0;
let lastVrMirrorMs = 0;
let lastVrHudHtml = "";
let lastVrModalSig = "";
let hudDirty = false;
let lastHudDomMs = 0;
let cachedBagSum = null;
let cachedBagSumMs = 0;

function iconKey(raw, fallback = "box") {
  const s = String(raw || "").trim();
  if (!s) return fallback;
  return s.startsWith("px:") ? s.slice(3) : s;
}

let hScrollBound = false;
function bindDesktopHorizontalScroll() {
  if (hScrollBound || typeof document === "undefined") return;
  hScrollBound = true;
  const SEL = ".h-scroll-tabs, .bag-cat-tabs, .style-pills, .settings-tabs, .pers-options-rail";

  // 滑鼠滾輪在橫向標籤列上直接左右捲動
  document.addEventListener("wheel", (e) => {
    const el = e.target?.closest?.(SEL);
    if (!el || el.scrollWidth <= el.clientWidth + 2) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 0.5) return;
    el.scrollLeft += delta;
    e.preventDefault();
  }, { passive: false });

  // 支援滑鼠左鍵按住左右拖曳滑動（拖曳超過 6px 才攔截點擊）
  let dragEl = null;
  let dragStartX = 0;
  let dragStartScroll = 0;
  let didDrag = false;

  document.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const el = e.target?.closest?.(SEL);
    if (!el || el.scrollWidth <= el.clientWidth + 2) return;
    dragEl = el;
    dragStartX = e.clientX;
    dragStartScroll = el.scrollLeft;
    didDrag = false;
  });

  window.addEventListener("mousemove", (e) => {
    if (!dragEl) return;
    const dx = e.clientX - dragStartX;
    if (Math.abs(dx) > 6) didDrag = true;
    if (didDrag) {
      dragEl.scrollLeft = dragStartScroll - dx;
      e.preventDefault();
    }
  });

  window.addEventListener("mouseup", () => {
    if (!dragEl) return;
    const suppress = didDrag;
    dragEl = null;
    if (suppress) {
      const cancelClick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener("click", cancelClick, { capture: true, once: true });
      setTimeout(() => document.removeEventListener("click", cancelClick, { capture: true }), 80);
    }
  });
}

let pcSettingsBound = false;
function bindPcSettingsControls() {
  if (pcSettingsBound || typeof document === "undefined") return;
  pcSettingsBound = true;

  const selQual = $("sel-pc-quality");
  if (selQual) {
    selQual.value = getPcQualityPreset().id;
    selQual.addEventListener("change", () => {
      const tier = selQual.value;
      const p = setPcRenderQuality(tier, state.platform === "pc");
      forceRebuildPcWorld3D();
      showToast(`PC 3D 畫質已切換為【${p.label}】（視距 ${p.viewDistM}m · ${p.shadows ? "柔和陰影" : "關閉陰影"}）`, 2200);
    });
  }

  const selScale = $("sel-pc-ui-scale");
  if (selScale) {
    selScale.addEventListener("change", () => {
      try { localStorage.setItem(PC_UI_SCALE_KEY, String(selScale.value)); } catch (_) {}
      applyPcUiPreferences();
      showToast(`PC 介面縮放已調整為 ${Math.round(Number(selScale.value || 1.5) * 100)}%`, 1600);
    });
  }

  const chkTouch = $("chk-pc-touch-btns");
  if (chkTouch) {
    chkTouch.addEventListener("change", () => {
      try { localStorage.setItem(PC_SHOW_TOUCH_KEY, chkTouch.checked ? "1" : "0"); } catch (_) {}
      applyPcUiPreferences();
      showToast(chkTouch.checked ? "已顯示 PC 畫面觸控按鈕" : "已切換為精簡 PC 鍵鼠彈藥 HUD", 1600);
    });
  }
  applyPcUiPreferences();
}

export function initHudUi(options = {}) {
  deps = { ...deps, ...options };
  bindDesktopHorizontalScroll();
  bindPcSettingsControls();
}

export function getSelectedDungeonSite() {
  return selectedDungeonSite;
}

export function setScanQuickBattleMode(mode) {
  scanQuickBattleMode = mode === "zombie" ? "zombie" : "skirmish";
}

export function adjustScanFloorValues(kind, delta) {
  if (kind === "max") {
    scanMaxFloorVal = clamp(scanMaxFloorVal + delta, 1, 99);
  } else if (kind === "min") {
    scanMinBasementVal = clamp(scanMinBasementVal + delta, 0, 10);
  } else if (kind === "cur") {
    syncScanFloorBoundsFromInputs();
    const minAllowed = scanMinBasementVal > 0 ? -scanMinBasementVal : 1;
    if (delta > 0) {
      scanFloorVal = scanFloorVal === -1 ? 1 : clamp(scanFloorVal + 1, minAllowed, scanMaxFloorVal);
    } else {
      scanFloorVal = scanFloorVal === 1 ? (scanMinBasementVal > 0 ? -1 : 1) : clamp(scanFloorVal - 1, minAllowed, scanMaxFloorVal);
    }
  }
  renderSpaceScanUi();
}

export function getCachedBagSummary(now = nowMs(), force = false) {
  if (!force && cachedBagSum && (now - cachedBagSumMs) < 320) return cachedBagSum;
  cachedBagSum = getLootBagSummary(state);
  cachedBagSumMs = now;
  return cachedBagSum;
}

export function requestHudUpdate() {
  hudDirty = true;
}

export function isHudDirty() {
  return hudDirty;
}

export function getLastHudDomMs() {
  return lastHudDomMs;
}

// ── Toast 與彈窗管理 ──
export function showToast(msg, dur = 2000) {
  const box = $("toast-box");
  if (!box || !msg) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => el.remove(), dur);
}

export function showLobbyError(msg) {
  const errBox = $("boot-error-box");
  if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = msg; }
  showToast(msg, 3200);
}

export function openModal(id) {
  const bd = $("modal-backdrop");
  if (!bd) return;
  if (typeof document !== "undefined" && document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_) {}
  }
  const clothModal = $("modal-clothing-scan");
  if (id !== "modal-clothing-scan" && clothModal && !clothModal.classList.contains("hidden")) {
    stopClothingScanPreview(true);
  }
  bd.style.zIndex = "1200";
  bd.classList.remove("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.toggle("hidden", m.id !== id));
  if (id === "modal-bag") updateStashCoinBankUi();
  if (state.vrMode) syncVrRightEyeMirrors(nowMs(), true);
}

export function closeAllModals(opts = null) {
  if (getSpaceScanState().active) {
    stopSpaceScan360(false);
    pendingScanLaunch = null;
  }
  const clothModal = $("modal-clothing-scan");
  if (clothModal && !clothModal.classList.contains("hidden")) {
    stopClothingScanPreview(true);
  }
  const bd = $("modal-backdrop");
  if (!bd) return;
  const wasOpen = !bd.classList.contains("hidden");
  bd.classList.add("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
  if (state.vrMode) syncVrRightEyeMirrors(nowMs(), true);
  if (wasOpen) {
    deps.onModalsClosed?.();
  }
  if (wasOpen && state.platform === "pc" && state.inGame && !opts?.keepCursor && !isAnyModalOpen()) {
    deps.onPcModalsClosed?.();
  }
}

export function isAnyModalOpen() {
  const bd = $("modal-backdrop");
  const npcBox = $("npc-dialog-box");
  const deathBox = $("death-overlay");
  const wipeBox = $("dg-wipe-overlay");
  return Boolean(
    (bd && !bd.classList.contains("hidden"))
    || (npcBox && !npcBox.classList.contains("hidden"))
    || (deathBox && !deathBox.classList.contains("hidden"))
    || (wipeBox && !wipeBox.classList.contains("hidden"))
    || isTacMapOpen()
  );
}

// ── VR 雙眼透視、HUD 拖曳與右眼同步鏡像引擎（100ms 節流） ──
function stripCloneIds(node) {
  if (!node) return node;
  if (node.removeAttribute) node.removeAttribute("id");
  node.querySelectorAll?.("[id]").forEach((el) => el.removeAttribute("id"));
  return node;
}

export function hideVrRightEyeMirrors() {
  const hudM = $("vr-right-hud-mirror");
  const modM = $("vr-right-modal-mirror");
  if (hudM) { hudM.classList.add("hidden"); hudM.innerHTML = ""; }
  if (modM) { modM.classList.add("hidden"); modM.innerHTML = ""; }
  lastVrHudHtml = "";
  lastVrModalSig = "";
}

export function syncVrRightEyeMirrors(now = nowMs(), force = false) {
  if (!state.vrMode || !state.inGame) {
    if (lastVrHudHtml || lastVrModalSig) hideVrRightEyeMirrors();
    return;
  }
  if (!force && now - lastVrMirrorMs < 100) return;
  lastVrMirrorMs = now;

  const hudMirror = $("vr-right-hud-mirror");
  const srcCluster = $("hud-left-cluster");
  const srcToast = $("toast-box");
  if (hudMirror && srcCluster) {
    hudMirror.classList.remove("hidden");
    const toastHtml = srcToast ? srcToast.innerHTML : "";
    const curHudHtml = `${srcCluster.innerHTML}__T__${toastHtml}`;
    if (curHudHtml !== lastVrHudHtml) {
      lastVrHudHtml = curHudHtml;
      const cloned = stripCloneIds(srcCluster.cloneNode(true));
      hudMirror.innerHTML = "";
      hudMirror.appendChild(cloned);
      if (toastHtml) {
        const toastClone = document.createElement("div");
        toastClone.className = "vr-right-toast-clone";
        toastClone.innerHTML = toastHtml;
        hudMirror.appendChild(toastClone);
      }
    }
    const srcRadar = $("radar-canvas");
    const dstRadar = hudMirror.querySelector(".radar-wrap canvas");
    if (srcRadar && dstRadar && srcRadar.width > 0 && srcRadar.height > 0) {
      if (dstRadar.width !== srcRadar.width || dstRadar.height !== srcRadar.height) {
        dstRadar.width = srcRadar.width;
        dstRadar.height = srcRadar.height;
      }
      const dCtx = dstRadar.getContext("2d");
      if (dCtx) {
        dCtx.clearRect(0, 0, dstRadar.width, dstRadar.height);
        dCtx.drawImage(srcRadar, 0, 0);
      }
    }
  }

  const modMirror = $("vr-right-modal-mirror");
  if (!modMirror) return;

  let activeNode = null;
  let bgMode = "modal";
  const gpWheel = $("gp-wheel-overlay");
  const gpBar = $("gp-hud-bar");
  const wipeEl = $("dg-wipe-overlay");
  const deathEl = $("death-overlay");
  const npcEl = $("npc-dialog-box");
  const mapEl = $("map-overlay");
  const bd = $("modal-backdrop");

  if (gpWheel && !gpWheel.classList.contains("hidden")) {
    activeNode = gpWheel.querySelector(".gp-wheel-ring");
    bgMode = "wheel";
  } else if (gpBar && !gpBar.classList.contains("hidden")) {
    activeNode = gpBar;
    bgMode = "clear";
  } else if (wipeEl && !wipeEl.classList.contains("hidden")) {
    activeNode = wipeEl.querySelector(".death-card");
    bgMode = "modal";
  } else if (deathEl && !deathEl.classList.contains("hidden")) {
    activeNode = deathEl.querySelector(".death-card");
    bgMode = "modal";
  } else if (npcEl && !npcEl.classList.contains("hidden")) {
    activeNode = npcEl;
    bgMode = "clear";
  } else if (mapEl && !mapEl.classList.contains("hidden")) {
    activeNode = mapEl;
    bgMode = "clear";
  } else if (bd && !bd.classList.contains("hidden")) {
    activeNode = bd.querySelector(".modal:not(.hidden)");
    bgMode = "modal";
  }

  if (!activeNode) {
    if (lastVrModalSig) {
      modMirror.classList.add("hidden");
      modMirror.innerHTML = "";
      lastVrModalSig = "";
    }
    return;
  }

  modMirror.classList.remove("hidden");
  modMirror.classList.toggle("is-transparent-bg", bgMode === "wheel");
  modMirror.classList.toggle("is-clear-bg", bgMode === "clear");

  const srcBodies = Array.from(activeNode.querySelectorAll(".modal-body:not(.hidden)"));
  const scrollSig = srcBodies.map((b) => Math.round(b.scrollTop)).join(",");
  const srcSelects = Array.from(activeNode.querySelectorAll("select"));
  const srcInputs = Array.from(activeNode.querySelectorAll("input"));
  const formSig = srcSelects.map((s) => s.selectedIndex).join(",")
    + "|" + srcInputs.map((ip) => (ip.type === "checkbox" ? (ip.checked ? "1" : "0") : ip.value)).join(",");
  const htmlSig = `${bgMode}|${activeNode.id || activeNode.className}|${scrollSig}|${formSig}|${activeNode.innerHTML}`;

  if (htmlSig !== lastVrModalSig) {
    lastVrModalSig = htmlSig;
    const cloned = stripCloneIds(activeNode.cloneNode(true));
    modMirror.innerHTML = "";
    modMirror.appendChild(cloned);

    const dstBodies = Array.from(cloned.querySelectorAll(".modal-body:not(.hidden)"));
    for (let i = 0; i < Math.min(srcBodies.length, dstBodies.length); i++) {
      dstBodies[i].scrollTop = srcBodies[i].scrollTop;
    }

    const dstSelects = cloned.querySelectorAll("select");
    for (let i = 0; i < Math.min(srcSelects.length, dstSelects.length); i++) {
      dstSelects[i].selectedIndex = srcSelects[i].selectedIndex;
    }
    const dstInputs = cloned.querySelectorAll("input");
    for (let i = 0; i < Math.min(srcInputs.length, dstInputs.length); i++) {
      if (srcInputs[i].type === "checkbox") dstInputs[i].checked = srcInputs[i].checked;
      else dstInputs[i].value = srcInputs[i].value;
    }
  }

  const srcCanvases = activeNode.querySelectorAll("canvas");
  const dstCanvases = modMirror.querySelectorAll("canvas");
  for (let i = 0; i < Math.min(srcCanvases.length, dstCanvases.length); i++) {
    const sc = srcCanvases[i], dc = dstCanvases[i];
    if (sc.width > 0 && sc.height > 0) {
      if (dc.width !== sc.width || dc.height !== sc.height) {
        dc.width = sc.width;
        dc.height = sc.height;
      }
      const dcCtx = dc.getContext("2d");
      if (dcCtx) {
        dcCtx.clearRect(0, 0, dc.width, dc.height);
        dcCtx.drawImage(sc, 0, 0);
      }
    }
  }
}

export function applySavedVrHudPosition() {
  try {
    const raw = localStorage.getItem(VR_HUD_POS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      document.documentElement.style.setProperty("--vr-hud-x", `${p.x}px`);
      document.documentElement.style.setProperty("--vr-hud-y", `${p.y}px`);
    }
  } catch (_) {}
}

export function setVrHudDragMode(enabled) {
  state.vrHudDragMode = Boolean(enabled && state.vrMode);
  document.body.classList.toggle("vr-hud-dragging", state.vrHudDragMode);
  $("vr-hud-drag-bar")?.classList.toggle("hidden", !state.vrHudDragMode);
  if (state.vrHudDragMode) {
    closeAllModals();
    showToast("請直接拖曳調整 HUD 位置（左右眼同步），完成後點「完成」", 2400);
  }
}

export function resetVrHudPosition() {
  document.documentElement.style.setProperty("--vr-hud-x", "0px");
  document.documentElement.style.setProperty("--vr-hud-y", "0px");
  try { localStorage.removeItem(VR_HUD_POS_KEY); } catch (_) {}
  showToast("VR 雙眼 HUD 位置已重置", 1500);
}

export function bindVrHudDragging() {
  const cluster = $("hud-left-cluster");
  if (!cluster) return;
  let dragging = false, startX = 0, startY = 0, baseX = 0, baseY = 0;

  cluster.addEventListener("pointerdown", (e) => {
    if (!state.vrMode || !state.vrHudDragMode) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const cs = getComputedStyle(document.documentElement);
    baseX = parseFloat(cs.getPropertyValue("--vr-hud-x")) || 0;
    baseY = parseFloat(cs.getPropertyValue("--vr-hud-y")) || 0;
    try { cluster.setPointerCapture(e.pointerId); } catch (_) {}
  });
  cluster.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const maxX = Math.max(40, window.innerWidth * 0.18);
    const maxY = Math.max(60, window.innerHeight * 0.45);
    const nx = clamp(Math.round(baseX + (e.clientX - startX)), -36, maxX);
    const ny = clamp(Math.round(baseY + (e.clientY - startY)), -36, maxY);
    document.documentElement.style.setProperty("--vr-hud-x", `${nx}px`);
    document.documentElement.style.setProperty("--vr-hud-y", `${ny}px`);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    const cs = getComputedStyle(document.documentElement);
    const x = parseFloat(cs.getPropertyValue("--vr-hud-x")) || 0;
    const y = parseFloat(cs.getPropertyValue("--vr-hud-y")) || 0;
    try { localStorage.setItem(VR_HUD_POS_KEY, JSON.stringify({ x, y })); } catch (_) {}
  };
  cluster.addEventListener("pointerup", endDrag);
  cluster.addEventListener("pointercancel", endDrag);
}

export async function setVrMode(enabled, userTriggered = false) {
  const onFlag = Boolean(enabled);
  state.vrMode = onFlag;
  document.body.classList.toggle("vr-mode", onFlag);
  $("btn-vr-exit")?.classList.toggle("hidden", !onFlag);
  if (!onFlag) {
    setVrHudDragMode(false);
    hideVrRightEyeMirrors();
  }
  if ($("chk-vr-mode")) $("chk-vr-mode").checked = onFlag;
  setVrRenderOptions({ enabled: onFlag, ipdMm: state.vrIpdMm });

  if (state.inGame) {
    switchCameraForVr(onFlag, state.vrPreferWideCam !== false).catch(() => {});
  }

  if (onFlag) {
    applySavedVrHudPosition();
    closeAllModals();
    closeTacMap();
    if (userTriggered) {
      const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
      if (reqFs && !document.fullscreenElement) {
        try { await reqFs.call(document.documentElement); } catch (_) {}
      }
      try { await screen.orientation?.lock?.("landscape"); } catch (_) {}
      showToast("VR 雙眼安全區鏡像已啟動（點右上角退出按鈕即可離開 VR）", 3000);
    }
    syncVrRightEyeMirrors(nowMs(), true);
  } else if (userTriggered) {
    try { screen.orientation?.unlock?.(); } catch (_) {}
    showToast("已退出 VR 雙眼透視模式", 1600);
  }
  updateHudDom();
}

// ── 倉庫遊戲幣保險箱 ──
export function updateStashCoinBankUi() {
  if ($("stash-wallet-coins")) $("stash-wallet-coins").textContent = state.devTestMode ? "∞" : String(Math.max(0, Math.floor(state.coins || 0)));
  if ($("stash-bank-coins")) $("stash-bank-coins").textContent = String(Math.max(0, Math.floor(state.stashCoins || 0)));
}

function isStashBankLocked(now = nowMs()) {
  if (state.inDungeon || isCustomRoomActive(state)) { showToast("副本、突圍與對戰房進行中禁止存取倉庫遊戲幣", 1800); return true; }
  if (now < (state.stashCombatLockUntil || 0)) {
    showToast(`倉庫受擊鎖定中（剩 ${fmtMMSS(state.stashCombatLockUntil - now)}）`, 1800);
    return true;
  }
  return false;
}

export function depositStashCoins(all = false) {
  if (isStashBankLocked()) return;
  const wallet = Math.max(0, Math.floor(Number(state.coins || 0)));
  const raw = Math.floor(Number($("input-stash-coins")?.value || 0));
  const amt = all ? wallet : raw;
  if (amt <= 0) { showToast("請輸入有效的存入金額", 1400); return; }
  if (!state.devTestMode && amt > wallet) { showToast("身上遊戲幣不足", 1400); return; }
  if (!state.devTestMode) state.coins = wallet - amt;
  state.stashCoins = Math.max(0, Math.floor(Number(state.stashCoins || 0))) + amt;
  if ($("input-stash-coins")) $("input-stash-coins").value = "";
  captureAcLedger();
  playTone("hit");
  showToast(`已存入 ${amt} 遊戲幣至倉庫（倉庫餘額 ${state.stashCoins}）`, 1800);
  updateStashCoinBankUi(); updateHudDom(); syncSelf(true);
}

export function withdrawStashCoins() {
  if (isStashBankLocked()) return;
  const bank = Math.max(0, Math.floor(Number(state.stashCoins || 0)));
  const amt = Math.floor(Number($("input-stash-coins")?.value || 0));
  if (amt <= 0) { showToast("請輸入有效的領出金額", 1400); return; }
  if (amt > bank) { showToast("倉庫遊戲幣餘額不足", 1400); return; }
  state.stashCoins = bank - amt;
  if (!state.devTestMode) state.coins = Math.max(0, Math.floor(Number(state.coins || 0))) + amt;
  if ($("input-stash-coins")) $("input-stash-coins").value = "";
  captureAcLedger();
  playTone("hit");
  showToast(`已從倉庫領出 ${amt} 遊戲幣（倉庫餘額 ${state.stashCoins}）`, 1800);
  updateStashCoinBankUi(); updateHudDom(); syncSelf(true);
}

// ── 副本內「復活針」救援彈窗 ──
export function openReviveSyringeModal() {
  const now = nowMs();
  if (!state.inDungeon) { showToast("復活針僅限副本內使用", 1600); return; }
  const cdLeft = (state.reviveSyringeCdUntil || 0) - now;
  if (cdLeft > 0) { showToast(`復活針冷卻中（剩 ${fmtMMSS(cdLeft)}）`, 1600); return; }

  const qs = ensureQuickSupplies(state);
  if (!state.devTestMode && Number(qs.reviveSyringe || 0) <= 0) {
    const moved = refillReviveSyringeFromBag(state, REVIVE_SYRINGE_QUOTA_MAX);
    if (moved <= 0) {
      showToast("配額與包包皆無復活針，請至積分商店購買", 1800);
      return;
    }
  }

  const listEl = $("revive-syringe-list");
  const statusEl = $("revive-syringe-status");
  const candidates = getReviveSyringeCandidates(state, now);
  if (statusEl) {
    statusEl.textContent = `全副本通用：可救援任意倒地玩家（不限同隊 · 無距離限制 · 配額剩 ${state.devTestMode ? "∞" : qs.reviveSyringe} 支）`;
  }
  if (listEl) {
    if (candidates.length === 0) {
      listEl.innerHTML = `<div class="muted center-note" style="padding:14px 0;">目前副本內沒有可救援的倒地玩家。</div>`;
    } else {
      const syrIcon = pxIconHtml("revive_syringe", 14);
      const partyIcon = pxIconHtml("party", 14);
      listEl.innerHTML = candidates.map((c) => `
        <div class="party-member-card">
          <div class="pm-left">
            <span class="pm-name">${c.isAlly ? `${partyIcon} 隊友` : `${syrIcon} 玩家`} · ${escHtml(c.codename)}</span>
            <span class="pm-sub">樓層 ${formatFloorLabel(c.floor)} · 無距離限制</span>
          </div>
          <button type="button" class="btn-mini gold js-syringe-target" data-uid="${escHtml(c.uid)}" data-name="${escHtml(c.codename)}">${syrIcon} 救援</button>
        </div>`).join("");
      listEl.querySelectorAll(".js-syringe-target").forEach((btn) => {
        btn.addEventListener("click", () => executeReviveSyringe(btn.dataset.uid, btn.dataset.name));
      });
    }
  }
  openModal("modal-revive-syringe");
}

async function executeReviveSyringe(targetUid, targetName = "玩家") {
  const now = nowMs();
  if (!state.inDungeon || !targetUid) return;
  const qs = ensureQuickSupplies(state);
  if (!state.devTestMode) {
    if (Number(qs.reviveSyringe || 0) <= 0) {
      if (refillReviveSyringeFromBag(state, REVIVE_SYRINGE_QUOTA_MAX) <= 0) {
        showToast("復活針不足", 1500);
        return;
      }
    }
    qs.reviveSyringe = Math.max(0, Number(qs.reviveSyringe || 0) - 1);
  }
  state.reviveSyringeCdUntil = now + REVIVE_SYRINGE_COOLDOWN_MS;
  state.itemCdUntil.reviveSyringe = state.reviveSyringeCdUntil;
  closeAllModals();

  const db = deps.getDb();
  const fb = deps.getFb();
  if (db && fb?.addDoc && fb?.collection) {
    try {
      await fb.addDoc(fb.collection(db, "hit_events"), {
        eventType: "syringe_revive",
        fromUid: state.uid,
        fromName: state.codename,
        toUid: targetUid,
        ts: now,
        expireAt: fb.makeExpireAt ? fb.makeExpireAt(3600000) : (fb.Timestamp?.fromMillis ? fb.Timestamp.fromMillis(Date.now() + 3600000) : new Date(Date.now() + 3600000)),
      });
    } catch (_) {}
  }
  playTone("loot");
  showToast(`已對「${targetName}」施打復活針！（冷卻 3 分鐘）`, 2200);
  renderSupplyStrip(); updateHudDom(); syncSelf(true);
}

// ── 擊殺嘲諷貼圖設定與陣亡展示 ──
export function renderTauntSettingsUi() {
  const grid = $("taunt-sticker-grid");
  const inp = $("input-taunt-text");
  if (inp && inp !== document.activeElement) inp.value = state.killTaunt?.text || "太輕鬆了";
  if (!grid) return;
  const curId = state.killTaunt?.stickerId || KILL_TAUNT_STICKERS[0].id;
  grid.innerHTML = KILL_TAUNT_STICKERS.map((s) => `
    <button type="button" class="taunt-sticker-btn ${s.id === curId ? "active" : ""}" data-sticker-id="${s.id}" data-default-txt="${escHtml(s.label)}">
      <img src="${escHtml(s.gif)}" alt="${escHtml(s.name)}" loading="lazy" style="width:38px;height:38px;object-fit:cover;border-radius:6px;display:block;margin:0 auto 2px;" onerror="this.style.display='none'" />
      <span>${escHtml(s.name)}</span>
    </button>`).join("");
}

export function showDeathTauntCard(tauntInfo) {
  const card = $("death-taunt-card");
  if (!card) return;
  if (!tauntInfo) { card.classList.add("hidden"); return; }
  const stMeta = getTauntStickerMeta(tauntInfo.stickerId);
  const stickerEl = $("death-taunt-sticker");
  if (stickerEl) {
    stickerEl.innerHTML = stMeta.gif
      ? `<img src="${escHtml(stMeta.gif)}" alt="${escHtml(stMeta.name || "")}" style="width:62px;height:62px;object-fit:cover;border-radius:8px;display:block;" onerror="this.style.display='none'" />`
      : pxIconHtml(iconKey(stMeta.icon, "skull"), 40);
  }
  const medalEl = $("death-taunt-medal");
  if (medalEl) {
    const mMeta = tauntInfo.medalId ? getMedalMeta(tauntInfo.medalId) : null;
    if (mMeta) {
      medalEl.innerHTML = `${pxIconHtml(iconKey(mMeta.icon, "medal"), 14)} ${escHtml(mMeta.name)}`;
      medalEl.style.color = mMeta.color || "#fde047";
      medalEl.classList.remove("hidden");
    } else {
      medalEl.textContent = "";
      medalEl.classList.add("hidden");
    }
  }
  if ($("death-taunt-killer")) {
    const gHtml = tauntInfo.guildName
      ? `<span class="rank-guild" style="margin-right:4px;vertical-align:middle;">${pxIconHtml(iconKey(tauntInfo.guildIcon, "guild"), 10)}${escHtml(tauntInfo.guildName)}</span>`
      : "";
    const kTxt = `${escHtml(tauntInfo.killerName || "敵方特勤")}${tauntInfo.weaponName ? ` · ${escHtml(tauntInfo.weaponName)}` : ""}`;
    $("death-taunt-killer").innerHTML = `${gHtml}${kTxt}`;
  }
  if ($("death-taunt-text")) $("death-taunt-text").textContent = String(tauntInfo.text || stMeta.label).slice(0, 16);
  card.classList.remove("hidden");
}

// ── 360° 周邊環境掃描彈窗 ──
function getEffectiveScanMode(scanSt = getSpaceScanState()) {
  return scanSt?.suggestion?.mode === "indoor" ? "indoor" : "outdoor";
}

function syncScanFloorBoundsFromInputs() {
  scanMaxFloorVal = clamp(Math.round(Number(scanMaxFloorVal) || 1), 1, 99);
  scanMinBasementVal = clamp(Math.round(Number(scanMinBasementVal) || 0), 0, 10);
  const minAllowed = scanMinBasementVal > 0 ? -scanMinBasementVal : 1;
  if (scanFloorVal === 0) scanFloorVal = 1;
  scanFloorVal = clamp(scanFloorVal, minAllowed, scanMaxFloorVal);
}

function drawSpaceScanLivePreview(scanSt) {
  const canvas = $("scan-live-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const video = $("cam-video");
  if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(w / vw, h / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    try {
      ctx.drawImage(video, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
    } catch (_) {}
    ctx.fillStyle = "rgba(4, 10, 20, 0.36)";
    ctx.fillRect(0, 0, w, h);
  } else {
    ctx.fillStyle = "#07111e";
    ctx.fillRect(0, 0, w, h);
  }

  // 繪製中央 36 扇區（每格 10°）覆蓋進度環
  const cx = w * 0.5;
  const cy = h * 0.5;
  const ringR = Math.min(w, h) * 0.36;
  const sectors = Array.isArray(scanSt?.sectors) && scanSt.sectors.length === 36
    ? scanSt.sectors
    : null;
  const curH = Number(scanSt?.virtualHeading ?? state.heading ?? 0);
  const curSec = Math.floor((((curH % 360) + 360) % 360) / 10) % 36;

  ctx.save();
  for (let i = 0; i < 36; i++) {
    const a0 = ((i * 10 - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * 10 - 90) * Math.PI) / 180 - 0.03;
    const filled = sectors ? Boolean(sectors[i]) : false;
    const isCur = i === curSec;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, a0, a1);
    ctx.lineWidth = isCur ? 8 : (filled ? 6.5 : 4.5);
    ctx.strokeStyle = isCur
      ? "#fde047"
      : (filled ? (scanSt?.completed ? "#4ade80" : "#2ef2b8") : "rgba(148, 163, 184, 0.32)");
    ctx.stroke();
  }

  // 門框與樓梯候選點標記於圓環外側
  const doors = Array.isArray(scanSt?.doorCandidates) ? scanSt.doorCandidates : [];
  doors.forEach((d) => {
    const rad = (((d.headingDeg || 0) - 90) * Math.PI) / 180;
    const px = cx + Math.cos(rad) * (ringR + 9);
    const py = cy + Math.sin(rad) * (ringR + 9);
    ctx.fillStyle = "#4ade80";
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
  });
  const stairs = Array.isArray(scanSt?.stairCandidates) ? scanSt.stairCandidates : [];
  stairs.forEach((s) => {
    const rad = (((s.headingDeg || 0) - 90) * Math.PI) / 180;
    const px = cx + Math.cos(rad) * (ringR + 9);
    const py = cy + Math.sin(rad) * (ringR + 9);
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
  });

  // 中心進度百分比文字
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "800 16px ui-monospace, SFMono-Regular, monospace";
  ctx.fillStyle = scanSt?.completed ? "#4ade80" : "#f8fafc";
  ctx.fillText(`${scanSt?.pct ?? 0}%`, cx, cy - 5);
  ctx.font = "700 10px ui-monospace, SFMono-Regular, monospace";
  ctx.fillStyle = "#bae6fd";
  ctx.fillText(`${Math.round(((curH % 360) + 360) % 360)}°`, cx, cy + 12);
  ctx.restore();
}

export function renderSpaceScanUi(scanSt = getSpaceScanState()) {
  syncScanFloorBoundsFromInputs();
  const sug = scanSt.suggestion || detectEnvironmentSuggestion(false);
  const aiLabel = sug.mode === "indoor" ? "室內" : "室外";
  const confPct = Math.round(clamp((sug.confidence || 0.6) * 100, 50, 99));

  const isQuick = pendingScanLaunch?.kind === "quick";
  $("scan-quick-mode-row")?.classList.toggle("hidden", !isQuick);
  if (isQuick) {
    const daily = ensureDailyReset(state);
    const skMax = Math.min(3, Number(SKIRMISH_DAILY_MAX || 3));
    const zbMax = Math.min(3, Number(ZOMBIE_DAILY_MAX || 3));
    const skLeft = state.devTestMode ? "∞" : `${Math.max(0, skMax - Number(daily.skirmishCount || 0))}/${skMax}`;
    const zbLeft = state.devTestMode ? "∞" : `${Math.max(0, zbMax - Number(daily.zombieCount || 0))}/${zbMax}`;
    const bSk = $("btn-scan-mode-skirmish"), bZb = $("btn-scan-mode-siege");
    if (bSk) {
      bSk.innerHTML = `${pxIconHtml("bolt", 14)} 遭遇戰·${SKIRMISH_MAX_ROUNDS}輪 (${skLeft})`;
      bSk.style.outline = scanQuickBattleMode === "skirmish" ? "2px solid #facc15" : "none";
    }
    if (bZb) {
      bZb.innerHTML = `${pxIconHtml("zombie", 14)} 喪屍圍城·${ZOMBIE_MAX_ROUNDS}輪 (${zbLeft})`;
      bZb.style.outline = scanQuickBattleMode === "zombie" ? "2px solid #4ade80" : "none";
    }
  }

  if ($("scan-sensor-src")) {
    $("scan-sensor-src").textContent = `感測來源：${scanSt.sourceLabel || "初始化中"}`;
  }
  drawSpaceScanLivePreview(scanSt);

  if ($("scan-deg-text")) {
    $("scan-deg-text").textContent = `${scanSt.accumDeg}° / 360° (${scanSt.pct}%)${scanSt.completed ? " 完成" : ""}`;
  }
  if ($("scan-progress-fill")) {
    $("scan-progress-fill").style.width = `${scanSt.pct}%`;
  }
  if ($("scan-portal-status")) {
    const dCnt = scanSt.doorCount || 0, sCnt = scanSt.stairCount || 0;
    $("scan-portal-status").textContent = (dCnt > 0 || sCnt > 0)
      ? `已標記門框 ${dCnt} 處 · 樓梯轉接口 ${sCnt} 處（已去重）`
      : "門框／樓梯偵測：旋轉鏡頭自動偵測或點擊下方手動標記";
  }
  if ($("scan-ai-result")) {
    $("scan-ai-result").textContent = `AI 統一判讀結果：${aiLabel}（${confPct}% · ${sug.reason || "環境分析中"}）`;
  }

  $("scan-floor-row")?.classList.remove("hidden");
  if ($("scan-floor-val")) $("scan-floor-val").textContent = formatFloorLabel(scanFloorVal);
  if ($("scan-max-floor-val")) $("scan-max-floor-val").textContent = `${scanMaxFloorVal}F`;
  if ($("scan-min-floor-val")) $("scan-min-floor-val").textContent = scanMinBasementVal > 0 ? `B${scanMinBasementVal}F` : "無";
}

function getActiveActivityBlockReason(st, now = nowMs()) {
  const v9 = getV9SceneEntities?.();
  if (st?.inDungeon) return "目前已在副本作戰中，請先完成或撤離目前副本";
  if (v9?.roadMission) return "目前有進行中的道路委託，請先完成或放棄任務";
  if (v9?.bounty && now < (v9.bounty.expiresAt || 0)) return "目前有進行中的載具懸賞，請先完成或結束懸賞";
  if (v9?.skirmish || isSkirmishActive()) return "請先完成或撤出目前的遭遇戰";
  if (v9?.zombieHorde || isZombieHordeActive()) return "請先撤離目前的喪屍圍城";
  return "";
}

export function openSpaceScanModal(launchConfig) {
  if (!launchConfig) return;
  if (isCustomRoomActive(state)) {
    showToast("自訂對戰房進行中，請先離開房間再參與副本或快速戰鬥", 2000);
    return;
  }
  const blockReason = getActiveActivityBlockReason(state, nowMs());
  if (blockReason) {
    showToast(blockReason, 2000);
    return;
  }
  if (launchConfig.kind === "skirmish" || launchConfig.kind === "zombie") {
    scanQuickBattleMode = launchConfig.kind;
  }

  // V12：PC 模擬模式無需 360° 旋轉掃描，副本直接開始；快速戰鬥直接於精簡模式彈窗選擇遭遇戰／喪屍圍城
  if (state.platform === "pc") {
    if (launchConfig.kind === "dungeon" || launchConfig.kind === "skirmish" || launchConfig.kind === "zombie") {
      pendingScanLaunch = launchConfig;
      confirmSpaceScanAndLaunch();
      return;
    }
    if (launchConfig.kind === "quick") {
      pendingScanLaunch = launchConfig;
      const modal = $("modal-calib");
      const titleEl = modal?.querySelector(".modal-head h3");
      const list = $("calib-list");
      const daily = ensureDailyReset(state);
      const skMax = Math.min(3, Number(SKIRMISH_DAILY_MAX || 3));
      const zbMax = Math.min(3, Number(ZOMBIE_DAILY_MAX || 3));
      const skLeft = state.devTestMode ? "∞" : `${Math.max(0, skMax - Number(daily.skirmishCount || 0))}/${skMax}`;
      const zbLeft = state.devTestMode ? "∞" : `${Math.max(0, zbMax - Number(daily.zombieCount || 0))}/${zbMax}`;
      if (titleEl) titleEl.textContent = "快速戰鬥（PC 免掃描直接開戰）";
      if (list) {
        list.innerHTML = `
          <button type="button" class="btn-primary js-pc-quick" data-mode="skirmish">${pxIconHtml("bolt", 14)} 遭遇戰 · ${SKIRMISH_MAX_ROUNDS} 輪（剩餘 ${skLeft}）</button>
          <button type="button" class="btn-secondary js-pc-quick" data-mode="zombie">${pxIconHtml("zombie", 14)} 喪屍圍城 · ${ZOMBIE_MAX_ROUNDS} 輪（剩餘 ${zbLeft}）</button>
        `;
        list.querySelectorAll(".js-pc-quick").forEach((btn) => {
          btn.addEventListener("click", () => {
            scanQuickBattleMode = btn.dataset.mode === "zombie" ? "zombie" : "skirmish";
            confirmSpaceScanAndLaunch();
          });
        });
      }
      openModal("modal-calib");
      return;
    }
  }

  // 在使用者點擊開啟掃描的當下立即補請求 iOS 動作／方向權限
  requestIosSensorPermissionsSync(false);

  pendingScanLaunch = launchConfig;
  scanMaxFloorVal = Math.max(1, Number(state.maxFloor || 1));
  scanMinBasementVal = Math.max(0, Number(state.minBasement || 0));
  scanFloorVal = Number(state.floor || 1) || 1;
  if ($("scan-mode-title")) {
    $("scan-mode-title").innerHTML = `${pxIconHtml("refresh", 15)} 360° 環境掃描 · ${escHtml(launchConfig.title || "作戰準備")}`;
  }
  const st = startSpaceScan360();
  openModal("modal-space-scan");
  renderSpaceScanUi(st);
}

export function cancelSpaceScanModal() {
  stopSpaceScan360(false);
  pendingScanLaunch = null;
  closeAllModals();
}

export async function confirmSpaceScanAndLaunch() {
  const launch = pendingScanLaunch;
  pendingScanLaunch = null;
  syncScanFloorBoundsFromInputs();
  const scanSt = stopSpaceScan360(true);
  const effMode = getEffectiveScanMode(scanSt);
  closeAllModals();

  setSpaceFloorBounds(scanMaxFloorVal, scanMinBasementVal);
  await applyAutoEnvMode({
    forceMode: effMode,
    floor: effMode === "indoor" ? scanFloorVal : 1,
    lightweight: true,
    silent: false,
  });
  updateHudDom();

  if (!launch) return;
  const resolvedKind = launch.kind === "quick" ? scanQuickBattleMode : launch.kind;
  if (resolvedKind === "skirmish") {
    const res = startSkirmishRun(state);
    if (!res.ok && res.error) showToast(res.error, 2400);
  } else if (resolvedKind === "zombie") {
    const res = startZombieHordeRun(state);
    if (!res.ok && res.error) showToast(res.error, 2400);
  } else if (resolvedKind === "dungeon") {
    await deps.enterDungeon(Boolean(launch.useKey), Boolean(launch.isJoin));
  }
}

// ── 副本詳情與入場彈窗（區分重／輕度感染區） ──
export function openDungeonSiteModal(site) {
  if (!site) return;
  if (isCustomRoomActive(state)) {
    showToast("自訂對戰房進行中，請先離開房間再參與副本", 1800);
    return;
  }
  const blockReason = getActiveActivityBlockReason(state, nowMs());
  if (blockReason) {
    showToast(blockReason, 2000);
    return;
  }
  selectedDungeonSite = site;
  const now = nowMs(), v = getSiteVariant(site, now), st = getSiteStatus(site, state, now);
  const joinInfo = canJoinActiveSlot(site, state, now);
  const isLargeExt = Boolean(site.isLargePark || v.modeId === "extraction");
  const isZombieSite = Boolean(site.isZombieClearSite);
  const isRandomZombie = Boolean(site.isRandomZombieZone);
  const hasFixedPoly = Boolean(isZombieSite && Array.isArray(site.polygon) && site.polygon.length >= 3);
  const dist = (isLargeExt || hasFixedPoly)
    ? getDistanceToLargeParkBoundary(state.lat, state.lng, site)
    : distMeters(state.lat, state.lng, site.lat, site.lng);
  const openNeedM = isLargeExt
    ? EXTRACTION_ENTRANCE_OPEN_M
    : (isRandomZombie ? (site.radiusM || RANDOM_ZOMBIE_RADIUS_M) : (isZombieSite ? (hasFixedPoly ? 5 : (site.radiusM || 120)) : 5));
  const keyMeta = getRequiredKeyMeta(v.difficulty, v.modeId);
  const reward = getModeReward(v.modeId, v.difficulty, true, Boolean(site.isTest));
  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const extCyc = isLargeExt ? getExtractionCycleInfo(now, site.id) : null;
  const zCloud = (isZombieSite || isRandomZombie) ? getZombieZoneDoc(site.id) : null;
  const nestPhaseKey = zCloud?.nestPhase || "dormant";
  const nestPhaseMeta = NEST_PHASE_META[nestPhaseKey] || NEST_PHASE_META.dormant;

  const pCdKey = getPersonalCooldownKey(v.modeId, site);
  const partyCdInfo = pCdKey ? checkPartyPersonalCooldown(state, v.modeId, site, false, now) : { ok: true, blockedMembers: [] };
  const isPartyOrSelfPersonalCd = Boolean(pCdKey && !partyCdInfo.ok);
  const isCooldownState = st.status === "cooldown" || isPartyOrSelfPersonalCd;
  const vIconHtml = pxIconHtml(iconKey(v.icon, "tower"), 15);
  const kIconHtml = pxIconHtml(iconKey(keyMeta.icon, "key"), 14);

  if ($("dg-modal-title")) $("dg-modal-title").innerHTML = `${vIconHtml} ${escHtml(site.name)}`;
  if ($("dg-variant-badge")) $("dg-variant-badge").innerHTML = `${vIconHtml} ${escHtml(v.label)}`;
  if ($("dg-rotation-info")) {
    $("dg-rotation-info").textContent = isLargeExt
      ? `24H 開放 · ${extCyc.remainMin}分後轉${extCyc.isHard ? "普通" : "困難"}`
      : (isRandomZombie
        ? `12H 輕度感染 · 剩 ${fmtDuration(Math.max(0, (site.expiresAt || now) - now))}`
        : (isZombieSite ? `重度感染 · 母巢：${nestPhaseMeta.shortLabel}` : `輪替倒數 ${fmtDuration(getNextRotationMs(now))}`));
  }
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;
  if ($("dg-site-meta")) {
    const distLabel = isLargeExt
      ? (dist <= 0.5 ? "園區內部" : `距邊界 ${dist.toFixed(1)}m`)
      : (isRandomZombie
        ? `距中心 ${dist >= 1000 ? `${(dist / 1000).toFixed(2)}km` : `${Math.round(dist)}m`}（半徑 1.5km）`
        : (hasFixedPoly ? (dist <= 0.5 ? "場域內部" : `距邊界 ${dist.toFixed(1)}m`) : `距離 ${dist.toFixed(1)}m`));
    $("dg-site-meta").textContent = `${site.category || "公園"} · ${distLabel} · ${modeInfo.desc}`;
  }

  const statusEl = $("dg-site-status");
  if (statusEl) {
    statusEl.className = "dg-site-status";
    if (joinInfo.hasTeamSlot) { statusEl.classList.add("is-joinable"); statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）"; }
    else if (st.status === "cleared" && isRandomZombie) { statusEl.classList.add("is-cooldown"); statusEl.textContent = "狀態：本 12H 時段已清剿完畢，請等待下個時段輪替"; }
    else if (isPartyOrSelfPersonalCd) {
      statusEl.classList.add("is-cooldown");
      const names = (partyCdInfo.blockedMembers || []).map((c) => `${c.codename}(${fmtMMSS(c.leftMs)})`).join("、");
      statusEl.textContent = `狀態：個人 30 分鐘冷卻中 — ${names}（可使用${keyMeta.name}免等）`;
    } else if (st.status === "cooldown") {
      statusEl.classList.add("is-cooldown");
      statusEl.textContent = `狀態：進出鎖定 4 小時中（剩 ${fmtDuration(st.cooldownLeftMs)}）`;
    } else if (st.status === "active") { statusEl.classList.add("is-active"); statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`; }
    else if (site.isTest) statusEl.textContent = "狀態：測試副本（無獎勵・結束自動回復原狀態）";
    else if (isRandomZombie) {
      const curK = Math.max(0, Number(zCloud?.totalKills || site.totalKills || 0));
      const goalK = Number(site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
      statusEl.textContent = dist <= openNeedM
        ? `狀態：已位於 1.5km 輕度感染區內，可投入合作清剿（全區進度 ${Math.min(curK, goalK)}/${goalK} · 禁 PvP · 需濾毒罐）`
        : "狀態：需進入 1.5km 輕度感染區內才可投入合作清剿";
    } else if (isZombieSite) {
      const curK = Math.max(0, Number(zCloud?.totalKills || 0));
      const needK = Number(site.unlockKills || FIXED_NEST_UNLOCK_KILLS);
      statusEl.textContent = dist <= openNeedM
        ? `狀態：已進入重度感染清剿場域 · 母巢【${nestPhaseMeta.label}】（破膜進度 ${Math.min(curK, needK)}/${needK} · 可 PvP · 濾毒罐加速消耗）`
        : `狀態：需進入場域${hasFixedPoly ? "邊界 5m 內" : ` ${openNeedM}m 內`}開啟重度感染喪屍清剿`;
    } else if (isLargeExt) statusEl.textContent = dist <= openNeedM ? `狀態：可立即突圍 [${extCyc.label}]（禁買賣・結束個人冷卻 30 分）` : `狀態：大型公園突圍 24H 開放 [${extCyc.label}]（走近任一邊界 3m 開啟）`;
    else statusEl.textContent = dist <= openNeedM ? "狀態：已進入 5m 內，可立即挑戰（進出皆鎖 4 小時）" : "狀態：需走近至 5m 內開啟（進出皆鎖 4 小時）";
  }

  if ($("dg-reward-box")) {
    if (site.isTest) $("dg-reward-box").innerHTML = `${pxIconHtml("wrench", 14)} <b>測試副本模式</b>：無實際獎勵與寶箱，結束無論成敗<b>自動回復測試前血量、護甲、護盾、彈藥與消耗品</b>。`;
    else if (isRandomZombie) $("dg-reward-box").innerHTML = `${pxIconHtml("biohazard", 14)} <b>12H 輕度感染合作清剿（1.5km 純 PvE · 禁 PvP）</b>：入場自動配戴防毒面具（輕度毒霧），依<b>擊殺數 × 怪物階級</b>分配獎勵；結束個人冷卻 30 分鐘（可用初階鑰匙跳過）。`;
    else if (isZombieSite) $("dg-reward-box").innerHTML = `${pxIconHtml("zombie", 14)} <b>固定據點重度感染母巢（PvPvE）</b>：場內毒霧濃密且濾毒罐消耗加速、開放 PvP 並禁一鍵撤出！擊破領保底獎勵並掉落實體箱爭奪；結束個人冷卻 30 分鐘（可用高階鑰匙跳過）。`;
    else if (isLargeExt) $("dg-reward-box").innerHTML = `${pxIconHtml("park", 14)} <b>突圍規則</b>：單人／組隊皆可，無限回合刷怪（4h普通T1~T4 / 2h困難T5~T7），內含補給與專屬配件掉落，走到撤出口 10m 內安全撤離；結束個人冷卻 30 分鐘（可用高階鑰匙跳過）。`;
    else {
      const partName = v.difficulty === "hell" ? "T3~T5 高階細項零件＋T3/T4藍圖" : (v.difficulty === "hard" ? "T2~T4 細項零件＋T2/T3藍圖" : "T1~T3 細項零件＋T1/T2藍圖");
      $("dg-reward-box").innerHTML = `${pxIconHtml("box", 14)} 通關獎勵：<b>+${reward.coins} 幣</b> · <b>+${reward.pts} 分</b> · 頭盔 · ${partName}${v.difficulty === "hell" ? " · 機率掉祕石" : ""}`;
    }
  }

  const keyRow = $("dg-key-row"), ownedKey = state.inv[keyMeta.keyId] || 0;
  if (keyRow) {
    keyRow.classList.toggle("hidden", !isCooldownState);
    if ($("dg-key-label")) $("dg-key-label").innerHTML = `${kIconHtml} 持有${escHtml(keyMeta.name)}：<b id="dg-key-count">${ownedKey}</b> 把`;
    if ($("dg-key-hint")) $("dg-key-hint").textContent = pCdKey ? "組隊免等須冷卻中成員每人消耗 1 把" : "組隊免等須每人消耗 1 把";
  }
  const keyStartBtn = $("btn-dg-start-key");
  if (keyStartBtn) {
    keyStartBtn.classList.toggle("hidden", !isCooldownState);
    keyStartBtn.innerHTML = `${kIconHtml} 消耗 1 把${escHtml(keyMeta.name)}立即開打`;
  }
  const hideStart = isCooldownState || st.status === "cleared" || joinInfo.hasTeamSlot;
  $("btn-dg-join")?.classList.toggle("hidden", !joinInfo.hasTeamSlot);
  $("btn-dg-start")?.classList.toggle("hidden", hideStart);
  openModal("modal-dungeon");
}

// ── 武器列、輪盤與自動保護切換 ──
export function renderWeaponStrip() {
  const strip = $("weapon-strip");
  if (!strip) return;
  strip.innerHTML = "";

  // V12 階段二：PC 駕駛武裝載具時顯示車載武器列；民間／乘員持槍座位 (allowHandWeapon) 改顯示真實個人隨身武器列
  if (state.platform === "pc" && state.pcVehicleKind && !isPcSeatUsingHandWeapon(state)) {
    const now = nowMs();
    const seat = state.pcVehicleSeat || 1;
    const vWeaps = getPcVehiclePrimaryWeapons(state.pcVehicleKind, seat);
    const coax = getPcVehicleCoaxWeapon(state.pcVehicleKind, seat);
    const vMags = ensurePcVehicleMags(state, state.pcVehicleKind);
    const activeIdx = clamp(Number(state.pcVehicleWeaponIdx || 0), 0, Math.max(0, vWeaps.length - 1));
    const vehReloading = Boolean(state.pcVehicleReloadUntil && now < state.pcVehicleReloadUntil);
    const reloadWeapId = state.pcVehicleReloadWeaponId || "";
    const reloadRemMs = vehReloading ? Math.max(0, state.pcVehicleReloadUntil - now) : 0;
    const rStart = Number(state.pcVehicleReloadStartAt || (state.pcVehicleReloadUntil - 2500));
    const rTot = Math.max(300, (state.pcVehicleReloadUntil || now) - rStart);
    const rProgPct = vehReloading ? Math.round(clamp((now - rStart) / rTot, 0, 1) * 100) : 0;

    const getRes = (ammoKey) => {
      if (state.devTestMode) return "∞";
      if (ammoKey === "rockets") return Math.max(0, Math.floor(Number(state.rockets || 0)));
      if (ammoKey === "autocannon") return Math.max(0, Math.floor(Number(state.ammoReserve?.autocannon || 0)));
      return Math.max(0, Math.floor(Number(state.ammoReserve?.["762"] || 0)));
    };

    if (vWeaps.length === 0 && !coax) {
      strip.style.gridTemplateColumns = "1fr";
      const emptyChip = document.createElement("button");
      emptyChip.type = "button";
      emptyChip.className = "w-chip veh-w-chip";
      emptyChip.disabled = true;
      const isCiv = isPcCivilianVehicle(state.pcVehicleKind);
      emptyChip.innerHTML = isCiv
        ? `<span class="wp-name">[1 號位 · 駕駛座]</span><span class="wp-range">[WASD] 控制行駛 · [2~4] 換乘員位持槍 · [C] 視角 · [F] 下車</span>`
        : `<span class="wp-name">[1 號位 · 駕駛座]</span><span class="wp-range">[WASD] 控制行駛 · [2] 主砲／機槍手 · [3~4] 射擊位 · [C] 視角 · [F] 下車</span>`;
      strip.appendChild(emptyChip);
      return;
    }

    const colCount = vWeaps.length + (coax ? 1 : 0);
    strip.style.gridTemplateColumns = `repeat(${Math.max(1, colCount)}, minmax(0, 1fr))`;

    vWeaps.forEach((vw, idx) => {
      const maxMag = Math.max(1, Number(vw.mag || 1));
      const curMag = Math.max(0, Math.floor(Number(vMags[vw.id] ?? maxMag)));
      const res = getRes(vw.ammoKey);
      const isThisReloading = vehReloading && (!reloadWeapId || reloadWeapId === vw.id);
      const isEmpty = curMag <= 0 && !isThisReloading;
      const isActive = idx === activeIdx;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-chip veh-w-chip"
        + (isActive ? " active" : "")
        + (isThisReloading ? " reloading" : "")
        + (isEmpty ? " empty" : "");

      const subTxt = isThisReloading
        ? `裝填中 ${(reloadRemMs / 1000).toFixed(1)}s`
        : `${curMag}/${maxMag} · 備彈 ${res}`;
      const prefix = vWeaps.length > 1 ? "[Tab] " : "[LMB] ";
      btn.innerHTML = `<span class="wp-name">${prefix}${escHtml(vw.name)}</span>`
        + `<span class="wp-range">${escHtml(subTxt)}</span>`
        + (isThisReloading ? `<span class="w-chip-reload-bar" style="width:${rProgPct}%"></span>` : "");

      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (state.pcVehicleWeaponIdx !== idx) {
          state.pcVehicleWeaponIdx = idx;
          playTone("click");
          renderWeaponStrip();
          updateHudDom();
        }
      });
      strip.appendChild(btn);
    });

    if (coax) {
      const cMax = Math.max(1, Number(coax.mag || 120));
      const cCur = Math.max(0, Math.floor(Number(vMags[coax.id] ?? cMax)));
      const cRes = getRes(coax.ammoKey);
      const cReloading = Boolean(state.pcCoaxReloadUntil && now < state.pcCoaxReloadUntil);
      const cRem = cReloading ? Math.max(0, state.pcCoaxReloadUntil - now) : 0;
      const cBtn = document.createElement("button");
      cBtn.type = "button";
      cBtn.className = "w-chip veh-w-chip" + (cReloading ? " reloading" : "") + (cCur <= 0 && !cReloading ? " empty" : "");
      cBtn.disabled = true;
      cBtn.innerHTML = `<span class="wp-name">[右鍵] ${escHtml(coax.name)}</span>`
        + `<span class="wp-range">${escHtml(cReloading ? `裝填 ${(cRem / 1000).toFixed(1)}s` : `${cCur}/${cMax} · 備彈 ${cRes}`)}</span>`;
      strip.appendChild(cBtn);
    }
    return;
  }

  strip.style.gridTemplateColumns = "";
  const slotLabels = ["1", "2", "3"];
  const heavyLock = isHeavyWeapon(getSlotWeapon(0));

  for (let idx = 0; idx < 3; idx++) {
    const w = getSlotWeapon(idx);
    const btn = document.createElement("button");
    btn.type = "button";
    const isLockedSlot = idx === 1 && (heavyLock || !w);
    const isBannedSlot = Boolean(w && isCustomRoomWeaponBanned(state, w));
    btn.className = "w-chip"
      + (!state.rocketEquipped && !state.heldThrowable && state.weaponIdx === idx && !isLockedSlot ? " active" : "")
      + ((isLockedSlot || isBannedSlot) ? " locked" : "");

    if (isLockedSlot) {
      btn.disabled = true;
      btn.innerHTML = `<span class="wp-name">2 重武占用</span><span class="wp-range">單主武</span>`;
    } else {
      const baseName = `${w.id} ${w.name.split(" ")[0]}`.slice(0, 10);
      btn.innerHTML = `<span class="wp-name">${slotLabels[idx]} ${escHtml(baseName)}</span><span class="wp-range">${isBannedSlot ? "禁用" : `${w.range}m`}</span>`;
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (isBannedSlot) { showToast(`此對戰房已禁用【${w.name}】`, 1500); return; }
        if (state.riotActive && idx !== 2) { showToast("舉盾狀態下僅能使用副武器（手槍／單手榴彈）", 1400); return; }
        const changed = state.weaponIdx !== idx || Boolean(state.heldThrowable) || Boolean(state.rocketEquipped);
        state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
        state.weaponIdx = idx; state.spreadDeg = w.spread;
        if (changed) { startWeaponEquip(w, false); playReloadStage("equip"); }
        syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
      });
    }
    strip.appendChild(btn);
  }
}

export function handleToggleShieldButton() {
  const now = nowMs();
  if (state.vehicleShieldOn) { showToast("載具移動保護中（40~180 km/h），降速後自動解除", 1600); return; }
  if (now < state.forcedShieldUntil) { showToast(`強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s），無法關閉`, 1600); return; }
  if (!state.shieldOn) {
    if (state.inDungeon || isCustomRoomActive(state)) { showToast("副本與對戰房進行中禁止開啟自動保護裝置", 1800); return; }
    if (now < state.shieldLockUntil) { showToast(`戰鬥鎖定中，剩餘 ${fmtMMSS(state.shieldLockUntil - now)} 才可開啟自動保護`, 2000); return; }
    state.shieldOn = true; showToast("已開啟自動保護（無法開火・左鍵或點擊保護條可快速解除）", 1800);
  } else {
    state.shieldOn = false; state.shieldUnlockFireGuardUntil = now + 350; showToast("已解除自動保護，可開始作戰", 1500);
  }
  updateHudDom(); syncSelf(true);
}

export function syncRadialLayout() {
  const leftSlot = $("slot-radial-left"), rightSlot = $("slot-radial-right");
  const gadWrap = $("radial-gadget-wrap"), supWrap = $("radial-supply-wrap");
  if (!leftSlot || !rightSlot || !gadWrap || !supWrap) return;
  if (state.swapRadials) {
    if (leftSlot.firstElementChild !== supWrap) leftSlot.appendChild(supWrap);
    if (rightSlot.firstElementChild !== gadWrap) rightSlot.appendChild(gadWrap);
  } else {
    if (leftSlot.firstElementChild !== gadWrap) leftSlot.appendChild(gadWrap);
    if (rightSlot.firstElementChild !== supWrap) rightSlot.appendChild(supWrap);
  }
  if (leftSlot.firstElementChild) leftSlot.firstElementChild.dataset.side = state.leftHand ? "right" : "left";
  if (rightSlot.firstElementChild) rightSlot.firstElementChild.dataset.side = state.leftHand ? "left" : "right";
}

function setRadialWheelPriorityState(isOpen) {
  state.radialWheelOpen = Boolean(isOpen);
  const filterWrap = $("hud-filter-wrap");
  if (filterWrap) filterWrap.classList.toggle("yield-hidden", state.radialWheelOpen);
}

export function bindRadialOrigins() {
  const supFan = $("radial-supply-fan"), adrSubFan = $("radial-adr-subfan"), gadFan = $("radial-gadget-fan");
  const closeFans = () => {
    [supFan, adrSubFan, gadFan].forEach((f) => {
      if (!f) return;
      f.classList.add("hidden");
      f.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
    });
    setRadialWheelPriorityState(false);
  };

  const bindArcControl = (originBtn, fanEl, subFanEl, onShortTap, onSelectItem) => {
    if (!originBtn || !fanEl) return;
    let timer = null, opened = false, activePointerId = null, hoveredItem = null;

    const clearHover = () => {
      fanEl.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
      subFanEl?.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
      hoveredItem = null;
    };

    const pickItemAt = (clientX, clientY) => {
      let best = null, bestD = 44;
      if (subFanEl && !subFanEl.classList.contains("hidden")) {
        subFanEl.querySelectorAll(".fan-item").forEach((el) => {
          const r = el.getBoundingClientRect();
          if (clientX >= r.left - 14 && clientX <= r.right + 14 && clientY >= r.top - 8 && clientY <= r.bottom + 8) {
            const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
            if (d < bestD + 30) { bestD = d; best = el; }
          }
        });
      }
      if (!best) {
        fanEl.querySelectorAll(".fan-item").forEach((el) => {
          const r = el.getBoundingClientRect();
          const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
          if (d < bestD) { bestD = d; best = el; }
        });
      }
      if (best !== hoveredItem) {
        clearHover();
        if (best) {
          best.classList.add("hover-active"); hoveredItem = best;
          if (subFanEl) {
            const isAdrGroup = best.dataset.supply === "adr_group", isAdrSub = best.classList.contains("adr-sub-item");
            if (isAdrGroup || isAdrSub) {
              subFanEl.classList.remove("hidden");
              if (isAdrSub) fanEl.querySelector('[data-supply="adr_group"]')?.classList.add("hover-active");
            } else subFanEl.classList.add("hidden");
          }
        }
      }
    };

    originBtn.addEventListener("contextmenu", (e) => e.preventDefault());
    originBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault(); unlockAudio();
      activePointerId = e.pointerId; opened = false; clearHover();
      originBtn.classList.add("pressing");
      try { originBtn.setPointerCapture(e.pointerId); } catch (_) {}
      (fanEl === supFan ? gadFan : supFan)?.classList.add("hidden");
      adrSubFan?.classList.add("hidden");
      timer = setTimeout(() => {
        opened = true;
        fanEl.classList.remove("hidden");
        setRadialWheelPriorityState(true);
      }, 200);
    });
    originBtn.addEventListener("pointermove", (e) => { if (activePointerId === e.pointerId && opened) pickItemAt(e.clientX, e.clientY); });

    const finishGesture = (e, cancelled = false) => {
      if (activePointerId !== null && e?.pointerId !== undefined && e.pointerId !== activePointerId) return;
      if (timer) { clearTimeout(timer); timer = null; }
      originBtn.classList.remove("pressing");
      if (activePointerId !== null) try { originBtn.releasePointerCapture(activePointerId); } catch (_) {}
      const wasOpen = opened, chosen = hoveredItem;
      activePointerId = null; opened = false; closeFans();
      if (cancelled) return;
      if (wasOpen) { if (chosen) onSelectItem(chosen); } else onShortTap();
    };
    originBtn.addEventListener("pointerup", (e) => finishGesture(e, false));
    originBtn.addEventListener("pointercancel", (e) => finishGesture(e, true));
    originBtn.addEventListener("lostpointercapture", (e) => finishGesture(e, true));
  };

  bindArcControl($("btn-radial-supply"), supFan, adrSubFan, () => triggerSupplyAction("med"), (el) => {
    const supId = el.dataset.supply;
    if (supId === "adr_group") {
      const qs = ensureQuickSupplies(state);
      triggerSupplyAction(["adrA", "adrB", "adrC"].find((k) => Number(qs[k] || 0) > 0) || "adrA");
    } else if (supId) triggerSupplyAction(supId);
  });

  bindArcControl($("btn-radial-gadget"), gadFan, null, () => {
    if (state.platform === "pc" && state.pcVehicleKind) {
      showToast("載具駕駛中無法使用投擲物，僅可使用 [E] 道具補給", 1700);
      return;
    }
    if (state.heldThrowable) {
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    } else equipThrowable(state.lastThrowableType || "flash");
  }, (el) => {
    if (state.platform === "pc" && state.pcVehicleKind) {
      showToast("載具駕駛中無法使用投擲物，僅可使用 [E] 道具補給", 1700);
      return;
    }
    if (el.dataset.gadget) equipThrowable(el.dataset.gadget);
  });
}

export function updateMissionTrackerDom(now) {
  const box = $("mission-tracker");
  if (!box) return;
  const mt = (!state.inDungeon && !isCustomRoomActive(state) && !state.tutorial?.active) ? getActiveMissionTracker(state, now) : null;
  if (!mt) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  box.classList.toggle("is-bounty", mt.kind === "bounty");
  box.classList.toggle("is-skirmish", mt.kind === "skirmish");
  if ($("mt-badge")) $("mt-badge").textContent = mt.badge;
  if ($("mt-title")) $("mt-title").textContent = mt.title;
  if ($("mt-hint")) $("mt-hint").textContent = mt.stepHint;
  if ($("mt-reward")) $("mt-reward").textContent = mt.rewardText;
  if ($("mt-dist")) $("mt-dist").textContent = `${mt.arrow} ${mt.dirLabel} ${mt.distM}m`;
  if ($("mt-progress-fill")) $("mt-progress-fill").style.width = `${mt.progressPct}%`;
}

export function updateGamepadStatusDom(status = getGamepadStatus()) {
  const el = $("gamepad-status-text");
  if (!el) return;
  if (!status.connected) {
    el.textContent = "手把狀態：未偵測到手把（配對後按任意鍵即自動啟用，Switch 右手把 + 開任務）";
  } else {
    const modeTag = status.isSplitDual ? "雙分離手把已合併" : (status.isMiniPad ? "單手迷你模式" : "標準手把模式");
    el.textContent = `已連線：${status.names.join(" + ")}（${modeTag} · + 任務 / - 撤退）`;
  }
}

// ── V11.5 濾毒罐量條同步（非喪屍模式隱藏；VR 鏡像對齊 Arm 下方；讓位予戰術輪盤） ──
function updateFilterHudDom(qs) {
  const activeSev = (state.infectionSeverity === "heavy" || state.infectionSeverity === "light") ? state.infectionSeverity : null;
  const showFilter = Boolean(state.gasMaskOn || activeSev);
  const pct = Math.round(clamp(Number(state.gasFilterPct ?? 100), 0, 100));
  const isHeavy = activeSev === "heavy";
  const spare = state.devTestMode ? "∞" : String(Number(qs.gasFilter || 0) + Number(state.inv?.gasFilter || 0));
  const isLow = pct <= 20 && pct > 0;
  const isEmpty = pct <= 0;

  const mainWrap = $("hud-filter-wrap");
  if (mainWrap) {
    mainWrap.classList.toggle("hidden", !showFilter || Boolean(state.vrMode));
    mainWrap.classList.toggle("yield-hidden", Boolean(state.radialWheelOpen));
    mainWrap.classList.toggle("is-heavy", isHeavy);
    mainWrap.classList.toggle("is-low", isLow);
    mainWrap.classList.toggle("is-empty", isEmpty);
  }
  if ($("hud-filter-fill")) $("hud-filter-fill").style.width = `${pct}%`;
  if ($("hud-filter-num")) $("hud-filter-num").textContent = `${pct}%`;
  if ($("hud-filter-tag")) $("hud-filter-tag").textContent = isHeavy ? "重度毒霧" : "輕度毒霧";
  if ($("hud-filter-spare")) $("hud-filter-spare").textContent = `x${spare}`;

  // VR 專屬濾毒罐量條（位於 #hud-left-cluster 內 Arm 下方，自動隨左右眼鏡像同步）
  const vrWrap = $("vr-hud-filter-wrap");
  if (vrWrap) {
    vrWrap.classList.toggle("hidden", !showFilter || !state.vrMode);
    vrWrap.classList.toggle("is-heavy", isHeavy);
    vrWrap.classList.toggle("is-low", isLow);
    vrWrap.classList.toggle("is-empty", isEmpty);
  }
  if ($("vr-hud-filter-fill")) $("vr-hud-filter-fill").style.width = `${pct}%`;
  if ($("vr-hud-filter-num")) $("vr-hud-filter-num").textContent = `${pct}%`;
}

// ── 主 HUD DOM 更新 ──
export function updateHudDom() {
  const now = nowMs();
  const inCustomRoom = isCustomRoomActive(state);
  hudDirty = false;
  lastHudDomMs = now;

  if ($("player-name")) {
    const devHtml = state.devTestMode
      ? ` ${pxIconHtml(state.devGodMode ? "sparkle" : "wrench", 13)}`
      : "";
    const eqMedal = state.equippedMedal ? getMedalMeta(state.equippedMedal) : null;
    const medalHtml = eqMedal ? `${pxIconHtml(iconKey(eqMedal.icon, "medal"), 13)} ` : "";
    const helmHtml = state.helmetHp > 0 ? ` ${pxIconHtml("helmet", 13)}` : "";
    const maskHtml = state.gasMaskOn ? ` ${pxIconHtml("gasmask", 13)}` : "";
    $("player-name").innerHTML = `${medalHtml}${escHtml(state.codename)}${helmHtml}${maskHtml}${devHtml}`;
  }

  // V11.5：HP 與 Armor 數值直接內嵌進度條內（移除右側獨立數值與 Emoji）
  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  if ($("hp-num")) {
    $("hp-num").textContent = `${Math.round(state.hp)}/${MAX_HP}`;
    $("hp-num").classList.toggle("is-regen", Boolean(state.hpRegenActive));
  }
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, MAX_HP)}%`;
  if ($("hud-armor-num")) $("hud-armor-num").textContent = `${Math.round(state.armorHp ?? 0)}/${maxArm}`;
  if ($("hud-armor-fill")) $("hud-armor-fill").style.width = `${clamp(((state.armorHp ?? 0) / Math.max(1, maxArm)) * 100, 0, 100)}%`;

  // V12：PC 條件式奔跑耐力能量條（跑步／跳躍／水下或回復中 < 100% 才顯示，回滿 100% 後 1.5 秒淡出）
  const staRow = $("hud-stamina-row");
  if (staRow) {
    const isPc = state.platform === "pc";
    const staVal = Math.round(clamp(Number(state.stamina ?? 100), 0, 100));
    const exhausted = now < (state.staminaExhaustedUntil || 0);
    const staActive = isPc && (staVal < 100 || exhausted || state.moveState === "run" || state.isJumping || Boolean(state.underwater));
    if (staActive) {
      state.staminaFullAt = 0;
    } else if (isPc && !staRow.classList.contains("hidden") && !state.staminaFullAt) {
      state.staminaFullAt = now;
    }
    const sinceFull = state.staminaFullAt ? (now - state.staminaFullAt) : 99999;
    const showSta = isPc && (staActive || sinceFull < 1500);
    const isFading = isPc && !staActive && sinceFull >= 1150 && sinceFull < 1500;
    staRow.classList.toggle("hidden", !showSta);
    staRow.classList.toggle("sta-fading", isFading);
    if (showSta) {
      if ($("hud-stamina-fill")) {
        $("hud-stamina-fill").style.width = `${staVal}%`;
        $("hud-stamina-fill").classList.toggle("is-low", exhausted || staVal < 25);
      }
      if ($("hud-stamina-num")) {
        const stanceTag = state.isJumping ? " 跳" : (state.isCrouching ? " 蹲" : "");
        $("hud-stamina-num").textContent = exhausted ? `恢復中 ${staVal}%` : `${staVal}%${stanceTag}`;
      }
    }
  }

  // V12：無框浮空氧氣條（青藍色，低於 25% 轉紅，水下時與體力條於畫面下方中央上下堆疊）
  const o2Row = $("hud-oxygen-row");
  const isUnderwater = Boolean(state.underwater);
  document.body?.classList?.toggle("is-underwater", isUnderwater);
  if (o2Row) {
    const o2Val = Math.round(clamp(Number(state.oxygen ?? 100), 0, 100));
    const showO2 = isUnderwater || o2Val < 100;
    o2Row.classList.toggle("hidden", !showO2);
    if (showO2) {
      if ($("hud-oxygen-fill")) {
        $("hud-oxygen-fill").style.width = `${o2Val}%`;
        $("hud-oxygen-fill").classList.toggle("is-low", o2Val < 25);
      }
      if ($("hud-oxygen-num")) {
        $("hud-oxygen-num").textContent = `${o2Val}%`;
      }
    }
  }

  const covPill = $("hud-cover-pill");
  if (covPill) {
    if (state.aiMode === "indoor") {
      covPill.className = "cover-pill";
      covPill.textContent = state.onStairwell ? `樓道 ${formatFloorLabel(state.floor || 1)}` : `室內 ${formatFloorLabel(state.floor || 1)}`;
    } else if (state.inCover && !state.peeking) { covPill.className = "cover-pill"; covPill.textContent = "隱蔽中"; }
    else if (state.peeking) { covPill.className = "cover-pill peeking"; covPill.textContent = "露頭射擊"; }
    else covPill.className = "cover-pill hidden";
  }
  $("cover-banner")?.classList.toggle("hidden", !(state.coverSystemEnabled && state.aiMode !== "indoor" && state.inCover && !state.peeking));

  const bagSum = getCachedBagSummary(now);
  const debuffPill = $("hud-debuff-pill");
  if (debuffPill) {
    const debuffs = [];
    if (state.hp > 0 && state.hp < 35) debuffs.push("殘血抖動");
    if (now < (state.flashBlindUntil || 0)) debuffs.push("致盲");
    if (now < (state.crippledUntil || 0)) debuffs.push("致殘");
    if (state.gasMaskOn) debuffs.push((state.gasFilterPct ?? 100) <= 0 ? "毒霧扣血" : "面具瞄準-");
    if (bagSum.pct >= 85) debuffs.push("超重");
    debuffPill.classList.toggle("hidden", debuffs.length === 0);
    if (debuffs.length > 0) debuffPill.textContent = debuffs.join(" · ");
  }

  const bagBtn = $("btn-bag-dock");
  if (bagBtn) {
    bagBtn.classList.remove("wt-green", "wt-yellow", "wt-red");
    bagBtn.classList.add(bagSum.pct >= 85 ? "wt-red" : (bagSum.pct >= 60 ? "wt-yellow" : "wt-green"));
  }
  if ($("hud-weight-pill")) $("hud-weight-pill").textContent = `${Number(bagSum.totalWeight).toFixed(1)}kg · ${bagSum.pct}%`;

  $("floor-ctrl-wrap")?.classList.add("hidden");
  if ($("hud-floor")) $("hud-floor").textContent = formatFloorLabel(state.floor || 1);
  if ($("set-floor-val")) $("set-floor-val").textContent = formatFloorLabel(state.floor || 1);
  if ($("set-max-floor-val")) $("set-max-floor-val").textContent = `${Math.max(1, Number(state.maxFloor || 1))}F`;
  if ($("set-min-floor-val")) {
    const minB = Math.max(0, Number(state.minBasement || 0));
    $("set-min-floor-val").textContent = minB > 0 ? `B${minB}F` : "無";
  }

  if (now - lastPortalSummaryMs >= 750 || lastPortalSummaryMs === 0) {
    lastPortalSummaryMs = now;
    syncAiModeUi();
    $("settings-floor-ctrl")?.classList.remove("hidden");
    if ($("ai-portal-summary")) {
      const portals = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
      const sug = detectEnvironmentSuggestion(false);
      const sugLabel = sug.mode === "indoor" ? "室內" : "室外";
      if (sug.mode === "indoor" && portals.length > 0) {
        const pTxt = portals.map((p) => `${p.label}(${formatFloorLabel(p.floor || state.floor || 1)})`).join("、");
        $("ai-portal-summary").textContent = `AI 統一判定：${sugLabel}（${sug.reason}） · 轉換點：${pTxt}`;
      } else if (sug.mode === "outdoor") {
        $("ai-portal-summary").textContent = `AI 統一判定：${sugLabel}（${sug.reason}） · 室外開闊空間`;
      } else {
        $("ai-portal-summary").textContent = `AI 統一判定：${sugLabel}（${sug.reason}） · 門框／樓梯轉換點待掃描`;
      }
    }
  }

  const floorSyncBtn = $("btn-pvp-floor-sync");
  if (floorSyncBtn) {
    const cand = state.pvpFloorDesyncCandidate;
    if (cand && state.aiMode === "indoor" && !state.inDungeon) {
      floorSyncBtn.classList.remove("hidden");
      floorSyncBtn.innerHTML = `${pxIconHtml("warn", 14)} 疑似與「${escHtml(cand.codename)}」同層誤差 · 對齊至 ${escHtml(formatFloorLabel(cand.floor))}`;
    } else {
      floorSyncBtn.classList.add("hidden");
    }
  }

  if ($("hud-gps")) {
    $("hud-gps").textContent = state.platform === "pc"
      ? (state.pcVehicleKind === "heli" ? `PC 高空 ${Math.round(state.altitudeM || 0)}m` : `PC 1:1 街道`)
      : (state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內");
  }
  const pcStrip = $("pc-hud-strip");
  if (pcStrip) {
    pcStrip.classList.toggle("hidden", state.platform !== "pc");
    if (state.platform === "pc") {
      const wTag = formatWeatherHudTag();
      state.weatherHudText = wTag;
      if ($("hud-weather-tag")) {
        const altTxt = state.pcVehicleKind === "heli" ? ` · 高度 ${Math.round(state.altitudeM || 0)}m` : "";
        $("hud-weather-tag").textContent = `${wTag}${altTxt}`;
      }
      if ($("btn-pc-vehicle")) {
        $("btn-pc-vehicle").textContent = state.pcVehicleKind ? `載具(${state.pcVehicleKind.toUpperCase()}) [H]` : "載具 [H]";
      }
    }
  }
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) {
    if (inCustomRoom) {
      const rmCnt = Object.keys(state.customRoom?.players || {}).length || 1;
      $("hud-online").textContent = `房 #${state.customRoomId} (${rmCnt}人)`;
    } else {
      const rCode = state.countryCode && state.countryCode !== "GLOBAL" ? `[${getCountryFlag(state.countryCode)}] ` : "";
      $("hud-online").textContent = `${rCode}分區 ${state.enemies.size + 1}`;
    }
  }

  const crBtn = $("btn-custom-room");
  if (crBtn) {
    crBtn.disabled = Boolean(state.inDungeon);
    if ($("cr-menu-title")) $("cr-menu-title").textContent = inCustomRoom ? `房 #${state.customRoomId}` : "對戰房";
    if ($("cr-menu-sub")) {
      $("cr-menu-sub").textContent = state.inDungeon
        ? "副本進行中無法進入對戰房"
        : (inCustomRoom ? "點擊查看目前對戰房狀態" : "4 碼獨立位面 · FFA／紅藍對抗");
    }
  }

  const skBtn = $("btn-skirmish");
  if (skBtn) {
    const quickActive = isSkirmishActive() || isZombieHordeActive();
    const qbCdRem = Math.max(0, Math.ceil(((state.quickBattleCdUntil || 0) - now) / 1000));
    if (qbCdRem > 0) hudDirty = true;
    skBtn.classList.toggle("exhausted", qbCdRem > 0);
    skBtn.disabled = quickActive || qbCdRem > 0 || Boolean(state.inDungeon || inCustomRoom);
    if ($("skirmish-menu-title")) {
      $("skirmish-menu-title").textContent = quickActive ? "快速戰鬥中" : (qbCdRem > 0 ? `快速戰鬥 (${qbCdRem}s)` : "快速戰鬥");
    }
    if ($("skirmish-menu-sub")) {
      $("skirmish-menu-sub").textContent = state.inDungeon
        ? "副本進行中不可重複開啟"
        : (inCustomRoom
          ? "對戰房內不可開啟快速戰鬥"
          : (qbCdRem > 0 ? `冷卻中（剩餘 ${qbCdRem} 秒）` : "單人進場 · 遭遇戰／喪屍圍城 3 輪"));
    }
  }

  const gMenuSub = $("guild-menu-sub");
  if (gMenuSub) {
    if (state.guildId && state.guildName) {
      const gLv = Math.max(1, Number(state.guildData?.level || 1));
      const gBonds = Math.max(0, Math.floor(Number(state.guildData?.bonds || 0)));
      gMenuSub.textContent = `[Lv.${gLv}] ${state.guildName} · ${gBonds} 債券`;
    } else {
      const hearts = Math.max(0, Math.floor(Number(state.guildHearts || 0)));
      gMenuSub.textContent = hearts > 0 ? `持有工會之心 x${hearts} · 可建立工會` : "尚未加入工會 · 建立／加入";
    }
  }
  const hasGuildAlert = Boolean(deps.hasGuildNotification?.());
  $("guild-menu-badge")?.classList.toggle("hidden", !hasGuildAlert);
  $("menu-badge")?.classList.toggle("hidden", !hasGuildAlert);

  const syrCtxBtn = $("btn-open-revive-syringe");
  if (syrCtxBtn) {
    const hasSyringeTarget = state.inDungeon && !state.dungeon?.spectating && getReviveSyringeCandidates(state, now).length > 0;
    syrCtxBtn.classList.toggle("hidden", !hasSyringeTarget);
  }

  const effRiotMax = deps.getEffectiveRiotMaxHp();
  const hasShieldAccess = (state.hasRiotShield || state.devTestMode) && !isCustomRoomItemBanned(state, "riot");
  $("ctrl-riot-wrap")?.classList.toggle("empty-slot", !hasShieldAccess);
  const riotPill = $("riot-pill");
  if (riotPill && hasShieldAccess) {
    const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
    riotPill.classList.toggle("broken", broken);
    riotPill.innerHTML = broken
      ? `${pxIconHtml("warn", 13)} 破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}`
      : `${pxIconHtml("shield", 13)} ${Math.round(state.riotHp)}/${effRiotMax}`;
  }
  $("btn-riot")?.classList.toggle("active", state.riotActive);
  $("controls-grid")?.classList.toggle("left-hand", Boolean(state.leftHand));
  syncRadialLayout();

  const qt = state.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  const qs = ensureQuickSupplies(state);
  updateFilterHudDom(qs);

  const fmtQ = (n) => (state.devTestMode ? "∞" : String(n || 0));
  const adrA = Number(qs.adrA || 0), adrB = Number(qs.adrB || 0), adrC = Number(qs.adrC || 0);
  if ($("radial-supply-cnt")) $("radial-supply-cnt").textContent = fmtQ(qs.med);
  if ($("fan-cnt-plate")) $("fan-cnt-plate").textContent = fmtQ(qs.plate);
  if ($("fan-cnt-sedative")) $("fan-cnt-sedative").textContent = fmtQ(qs.sedative);
  if ($("fan-cnt-apAmmo")) $("fan-cnt-apAmmo").textContent = fmtQ(qs.apAmmo);
  if ($("fan-cnt-adr")) $("fan-cnt-adr").textContent = state.devTestMode ? "∞" : String(adrA + adrB + adrC);
  if ($("fan-cnt-adrA")) $("fan-cnt-adrA").textContent = fmtQ(adrA);
  if ($("fan-cnt-adrB")) $("fan-cnt-adrB").textContent = fmtQ(adrB);
  if ($("fan-cnt-adrC")) $("fan-cnt-adrC").textContent = fmtQ(adrC);
  if ($("fan-cnt-reviveSyringe")) $("fan-cnt-reviveSyringe").textContent = fmtQ(qs.reviveSyringe);
  if ($("fan-cnt-gasFilter")) $("fan-cnt-gasFilter").textContent = fmtQ(qs.gasFilter);

  const activeG = state.heldThrowable || state.lastThrowableType || "flash";
  const gIconKeyMap = { flash: "flash", smoke: "smoke", frag: "frag" };
  const gLblMap = { flash: "閃光", smoke: "煙霧", frag: "手榴彈" };
  if ($("radial-gadget-icon")) $("radial-gadget-icon").innerHTML = pxIconHtml(gIconKeyMap[activeG] || "flash", 18);
  if ($("radial-gadget-lbl")) $("radial-gadget-lbl").textContent = state.heldThrowable ? (gLblMap[state.heldThrowable] || "道具") : t("lblGadget");
  if ($("radial-gadget-cnt")) $("radial-gadget-cnt").textContent = fmtQ(qt[activeG]);
  $("btn-radial-gadget")?.classList.toggle("frag-armed", Boolean(state.heldThrowable));
  if ($("fan-cnt-smoke")) $("fan-cnt-smoke").textContent = isCustomRoomItemBanned(state, "smoke") ? "禁" : fmtQ(qt.smoke);
  if ($("fan-cnt-frag")) $("fan-cnt-frag").textContent = isCustomRoomItemBanned(state, "frag") ? "禁" : fmtQ(qt.frag);
  if ($("fan-cnt-flash")) $("fan-cnt-flash").textContent = isCustomRoomItemBanned(state, "flash") ? "禁" : fmtQ(qt.flash);

  // V12：PC 載具左側狀態欄（與玩家 HP/Arm 同款樣式，平行於 道具／舉盾）＋載具內禁用投擲物與舉盾
  const inPcVeh = Boolean(state.platform === "pc" && state.pcVehicleKind);
  $("radial-gadget-wrap")?.classList.toggle("veh-disabled", inPcVeh);
  $("ctrl-riot-wrap")?.classList.toggle("veh-disabled", inPcVeh);
  const vehPanel = $("pc-veh-status-panel");
  if (vehPanel) {
    vehPanel.classList.toggle("hidden", !inPcVeh);
    if (inPcVeh) {
      const vMeta = getPcVehicleMeta(state.pcVehicleKind);
      const isHeli = state.pcVehicleKind === "heli";
      const curHp = Math.max(0, Math.round(Number(state.pcVehicleHp || 0)));
      const maxHp = Math.max(1, Math.round(Number(state.pcVehicleMaxHp || vMeta?.hp || 500)));
      const curArm = Math.max(0, Math.round(Number(state.pcVehicleArmor || 0)));
      const maxArmV = Math.max(1, Math.round(Number(state.pcVehicleMaxArmor || vMeta?.armor || 200)));
      const maxKmh = vMeta ? Math.round((vMeta.maxSpeedMps || 20) * 3.6) : 90;
      const curVel = Number(state.pcVehicleVelMps || 0);
      const gearTag = isHeli ? `ALT ${Math.round(state.altitudeM || 0)}m` : (curVel > 0.4 ? "D" : (curVel < -0.4 ? "R" : "N"));

      const curSeatNum = Math.max(1, Math.round(Number(state.pcVehicleSeat || 1)));
      const curSeatMeta = getPcVehicleSeatMeta(state.pcVehicleKind, curSeatNum);
      const curSeatLabel = curSeatMeta?.label || "乘員";
      if ($("pc-veh-name")) $("pc-veh-name").textContent = `${String(vMeta?.name || state.pcVehicleKind).toUpperCase()} · ${curSeatNum}號位（${curSeatLabel}）`;
      if ($("pc-veh-speed")) $("pc-veh-speed").textContent = `${gearTag} · ${Math.round(state.speedKmh || 0)}/${maxKmh} km/h`;
      if ($("pc-veh-hp-fill")) $("pc-veh-hp-fill").style.width = `${clamp((curHp / maxHp) * 100, 0, 100)}%`;
      if ($("pc-veh-hp-num")) $("pc-veh-hp-num").textContent = `${curHp}/${maxHp}`;
      if ($("pc-veh-arm-fill")) $("pc-veh-arm-fill").style.width = `${clamp((curArm / maxArmV) * 100, 0, 100)}%`;
      if ($("pc-veh-arm-num")) $("pc-veh-arm-num").textContent = `${curArm}/${maxArmV}`;
      if ($("pc-veh-hint")) {
        const camTag = state.pcCamMode === "first" ? "座艙" : "第三人稱";
        const useHandW = isPcSeatUsingHandWeapon(state);
        const isCiv = isPcCivilianVehicle(state.pcVehicleKind);
        const roleNow = curSeatMeta?.role || "";
        $("pc-veh-hint").textContent = useHandW
          ? `[Tab/滾輪]切槍 · [R]換彈 · [右鍵]瞄準 · [1~6]換位 · [F]下車`
          : (roleNow === "driver" && !isHeli && state.pcVehicleKind !== "ugv"
            ? (isCiv
              ? `[WASD]控制行駛 · [Space煞車] · [C]${camTag} · [2~4]換乘員位 · [F]下車`
              : `[1號位·駕駛座] [WASD]控制行駛 · [2]砲手/機槍 · [3~4]射擊孔 · [C]${camTag} · [F]下車`)
            : (isHeli
              ? (curSeatNum === 1
                ? `[Space升/Ctrl降] · [左鍵]4連火箭 · [2]30mm機鼻砲 · [3~4]側門射手 · [F]下車`
                : `[左鍵]30mm機鼻砲 · [右鍵]砲手瞄準窗 · [R]裝填 · [1/3/4]換位 · [F]下車`)
              : (roleNow === "pintle_gunner"
                ? `[左鍵]車頂機槍 · [Ctrl]縮艙掩蔽 · [R]裝填 · [1~6]換位 · [F]下車`
                : `[左鍵]主砲 · [右鍵]同軸 · [Z]倍鏡 · [R]裝填 · [1~6]換位 · [F]下車`)));
      }
    }
  }

  // 自動同步載具／步兵武器列（上下載具、切武、射擊耗彈與裝填倒數皆即時更新）
  const inPcHandSeat = Boolean(inPcVeh && isPcSeatUsingHandWeapon(state));
  let vehStripSig = "";
  if (inPcVeh && !inPcHandSeat) {
    const vMags = ensurePcVehicleMags(state, state.pcVehicleKind);
    const vWeaps = getPcVehicleWeapons(state.pcVehicleKind);
    const magSig = vWeaps.map((vw) => `${vw.id}:${vMags[vw.id] ?? vw.mag}`).join(",");
    const reloading = Boolean(state.pcVehicleReloadUntil && now < state.pcVehicleReloadUntil);
    const coaxRel = Boolean(state.pcCoaxReloadUntil && now < state.pcCoaxReloadUntil);
    const remQ = reloading ? Math.ceil((state.pcVehicleReloadUntil - now) / 100) : 0;
    const cRemQ = coaxRel ? Math.ceil((state.pcCoaxReloadUntil - now) / 100) : 0;
    const resR = state.devTestMode ? "inf" : Math.floor(Number(state.rockets || 0));
    const resA = state.devTestMode ? "inf" : Math.floor(Number(state.ammoReserve?.autocannon || 0));
    const resM = state.devTestMode ? "inf" : Math.floor(Number(state.ammoReserve?.["762"] || 0));
    vehStripSig = `v:${state.pcVehicleKind}|s:${state.pcVehicleSeat || 1}|i:${state.pcVehicleWeaponIdx || 0}|m:${magSig}|r:${remQ}|cr:${cRemQ}|rr:${resR}|ra:${resA}|rm:${resM}`;
    if (reloading || coaxRel) hudDirty = true;
  } else if (inPcHandSeat) {
    vehStripSig = `hand:${state.pcVehicleKind}|s:${state.pcVehicleSeat || 1}|w:${state.weaponIdx}|a:${state.ammo?.[state.weaponIdx] ?? 0}`;
  }
  if (vehStripSig !== lastVehWeaponStripSig) {
    lastVehWeaponStripSig = vehStripSig;
    renderWeaponStrip();
  }

  const shieldActive = deps.isProtectionActive(now), npcSafe = isNpcSafeModeActive();
  const btnShieldSet = $("btn-toggle-shield");
  if (btnShieldSet) {
    if (state.vehicleShieldOn) { btnShieldSet.disabled = true; btnShieldSet.textContent = `載具自動保護中 (${Math.round(state.speedKmh)} km/h)`; }
    else if (now < state.forcedShieldUntil) { btnShieldSet.disabled = true; btnShieldSet.textContent = `強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s）`; }
    else if (state.inDungeon || inCustomRoom) { btnShieldSet.disabled = !state.shieldOn; btnShieldSet.textContent = state.shieldOn ? "自動保護：已開啟（點此手動關閉）" : (inCustomRoom ? "自動保護（對戰房中禁止開啟）" : "自動保護（副本中禁止開啟）"); }
    else if (!state.shieldOn && now < state.shieldLockUntil) { btnShieldSet.disabled = true; btnShieldSet.textContent = `戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`; }
    else { btnShieldSet.disabled = false; btnShieldSet.textContent = state.shieldOn ? "自動保護：已開啟（點此手動關閉）" : "自動保護：已關閉（點此開啟）"; }
  }
  const shieldBanner = $("shield-banner");
  if (shieldBanner) {
    if (shieldActive) {
      shieldBanner.classList.remove("hidden");
      const forceSec = Math.max(0, Math.ceil((state.forcedShieldUntil - now) / 1000));
      shieldBanner.textContent = state.vehicleShieldOn
        ? "高速移動保護中 · 已鎖定開火與投擲"
        : (forceSec > 0
          ? `強制保護啟動中（剩 ${forceSec}s）· 無法開火`
          : (state.platform === "pc"
            ? "自動保護啟動中（無法開火・左鍵快速解除）"
            : "自動保護啟動中（無法開火・點此或按 FIRE 快速解除）"));
    } else if (npcSafe && !inCustomRoom) {
      shieldBanner.classList.remove("hidden");
      shieldBanner.textContent = "NPC 對話／任務進行中 · PvP 免互射保護";
    } else shieldBanner.classList.add("hidden");
  }

  updateMissionTrackerDom(now);
  updateMissionBadgeDom(state);

  const curW = getCurrentWeapon(), isLauncherMode = !state.heldThrowable && (state.rocketEquipped || isLauncherWeapon(curW));
  const btnFire = $("btn-fire");
  if (btnFire) {
    const canQuickUnlock = Boolean(state.shieldOn && !state.vehicleShieldOn && now >= (state.forcedShieldUntil || 0));
    btnFire.classList.toggle("shield-unlock-mode", canQuickUnlock);
    btnFire.classList.toggle("throw-mode", !canQuickUnlock && Boolean(state.heldThrowable));
    btnFire.classList.toggle("rocket-mode", !canQuickUnlock && isLauncherMode);
    if ($("fire-title")) {
      $("fire-title").textContent = canQuickUnlock
        ? "解除保護"
        : (state.heldThrowable ? "THROW" : (isLauncherMode ? "LAUNCH" : "FIRE"));
    }
    const isPumpCanInterrupt = state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1;
    const actionSubMap = {
      plate: "換板中...",
      gasmask_on: "戴面具中...",
      gasmask_off: "脫面具中...",
      filter_swap: "換濾毒罐...",
    };
    if ($("fire-sub")) {
      $("fire-sub").textContent = state.actionFx?.endAt > now ? (actionSubMap[state.actionFx.type] || "注射中...")
        : (state.equipUntil > now ? "切槍中..."
          : (isPumpCanInterrupt ? "點擊可開火"
            : (state.reloadingUntil > now ? "換彈中..."
              : (state.heldThrowable ? `${state.throwPreviewDist}m`
                : (isLauncherMode ? `${state.launcherPreviewDist}m` : (curW.auto ? "長按連發" : "單發點擊"))))));
    }
  }

  const zoom = getCurrentZoom(), scopeBtn = $("btn-scope"), ironEligible = canUseIronSight(curW);
  if (scopeBtn) {
    if (ironEligible) {
      scopeBtn.innerHTML = `${pxIconHtml("optic", 14)} ${state.ironSightActive ? "機瞄" : "1x"}`;
      scopeBtn.disabled = Boolean(state.heldThrowable || state.riotActive);
    } else {
      scopeBtn.innerHTML = `${pxIconHtml("optic", 14)} ${curW.cat === "shotgun" ? "無鏡" : `${zoom}x`}`;
      scopeBtn.disabled = curW.cat === "shotgun" || curW.scopes.length <= 1 || Boolean(state.heldThrowable);
    }
  }
  $("scope-overlay")?.classList.toggle("hidden", zoom <= 1 || Boolean(state.ironSightActive) || state.vrMode);
  if ($("scope-label")) $("scope-label").textContent = `${zoom}x`;

  // V12 PC 右下角精簡彈藥與熱鍵狀態塊同步（支援步兵武器、乘員持槍座位、載具主武器＋同軸機槍與 Alt 舉盾狀態）
  if (state.platform === "pc" && $("pc-combat-hud")) {
    const wTag = $("pc-weapon-tag");
    const aCur = $("pc-ammo-cur");
    const aRes = $("pc-ammo-res");
    const rTag = $("pc-riot-tag");
    const kRow = $("pc-keybinds-row");
    if (inPcVeh && !inPcHandSeat) {
      const vw = getActivePcVehicleWeapon(state);
      const coax = getPcVehicleCoaxWeapon(state.pcVehicleKind, state.pcVehicleSeat || 1);
      const vMags = ensurePcVehicleMags(state, state.pcVehicleKind);
      const curM = vw ? Number(vMags[vw.id] ?? vw.mag) : 0;
      const maxM = vw ? Number(vw.mag || 1) : 1;
      const resCount = vw
        ? (state.devTestMode
          ? "∞"
          : String(Math.floor(
            vw.ammoKey === "rockets"
              ? Number(state.rockets || 0)
              : (vw.ammoKey === "autocannon" ? Number(state.ammoReserve?.autocannon || 0) : Number(state.ammoReserve?.["762"] || 0))
          )))
        : "-";
      const reloadingV = Boolean(state.pcVehicleReloadUntil && now < state.pcVehicleReloadUntil);
      const coaxTag = coax ? ` · [右鍵]同軸 ${vMags[coax.id] ?? coax.mag}` : "";
      if (wTag) {
        const curSeatMetaHud = getPcVehicleSeatMeta(state.pcVehicleKind, Number(state.pcVehicleSeat || 1));
        wTag.textContent = !vw
          ? `[1 號位 · ${curSeatMetaHud?.label || "駕駛座"}]`
          : (reloadingV ? `${vw.name} · 裝填中` : `${vw.name}${coaxTag}`);
      }
      if (aCur) {
        aCur.textContent = vw ? String(curM) : "-";
        aCur.classList.toggle("is-low", Boolean(vw) && curM <= Math.max(1, Math.floor(maxM * 0.25)));
      }
      if (aRes) aRes.textContent = vw ? resCount : "-";
      if (rTag) rTag.classList.add("hidden");
      if (kRow) {
        const isHeliSeat = state.pcVehicleKind === "heli";
        const sNumHud = Number(state.pcVehicleSeat || 1);
        kRow.innerHTML = !vw
          ? "[WASD] 控制行駛 · Space煞車 · C視角 · V補給<br />2主砲/機槍 · 3~4射擊位 · F下車"
          : (isHeliSeat && sNumHud === 1
            ? "WASD/Space/Ctrl飛行 · 左鍵4連火箭 · R裝填<br />2切30mm機鼻砲 · 3~4側門射手 · C視角 · F下車"
            : (isHeliSeat && sNumHud === 2
              ? "左鍵30mm機鼻砲(360°) · 右鍵光學瞄準窗 · R裝填<br />1回駕駛座 · 3~4側門射手 · C視角 · F下車"
              : "左鍵主武 · 右鍵同軸 · Tab/滾輪切武 · Z倍鏡<br />C視角 · V補給 · Alt環顧 · 1~6換位 · F下車"));
      }
    } else {
      const isRel = Boolean(state.reloadingUntil && now < state.reloadingUntil);
      const curMag = state.heldThrowable
        ? (state.devTestMode ? "∞" : String(qt[state.heldThrowable] || 0))
        : String(Math.max(0, Math.floor(Number(state.ammo?.[state.weaponIdx] ?? 0))));
      const ammoKey = curW?.ammo || "556";
      const resTxt = state.heldThrowable
        ? "投擲"
        : (state.devTestMode
          ? "∞"
          : String(Math.floor(ammoKey === "rocket" ? Number(state.rockets || 0) : Number(state.ammoReserve?.[ammoKey] ?? 0))));
      const opticTxt = ironEligible ? (state.ironSightActive ? "機瞄" : "1x") : (curW?.cat === "shotgun" ? "無鏡" : `${zoom}x`);
      const overspeedBlocked = Boolean(inPcHandSeat && isPcCivilianVehicle(state.pcVehicleKind) && Math.abs(state.speedKmh || 0) > 40);
      if (wTag) {
        wTag.textContent = state.heldThrowable
          ? `${gLblMap[state.heldThrowable] || "投擲物"} · ${state.throwPreviewDist}m`
          : (isRel
            ? `${curW?.name || "武器"} · 換彈中`
            : (overspeedBlocked
              ? `${curW?.name || "武器"} · 超速(>40km/h)禁射`
              : `${curW?.name || "武器"} · ${opticTxt}`));
      }
      if (aCur) {
        aCur.textContent = curMag;
        const maxMag = Math.max(1, Number(curW?.mag || 1));
        aCur.classList.toggle("is-low", !state.heldThrowable && Number(curMag) <= Math.max(1, Math.floor(maxMag * 0.25)));
      }
      if (aRes) aRes.textContent = resTxt;
      if (rTag) {
        const showRiot = hasShieldAccess && !inPcHandSeat;
        rTag.classList.toggle("hidden", !showRiot);
        if (showRiot) {
          const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
          rTag.classList.toggle("active", Boolean(state.riotActive));
          rTag.classList.toggle("broken", broken);
          rTag.textContent = broken
            ? `破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}`
            : (state.riotActive ? `舉盾中 ${Math.round(state.riotHp)}` : `Alt 盾 ${Math.round(state.riotHp)}/${effRiotMax}`);
        }
      }
      if (kRow) {
        const isCivSeat = Boolean(inPcHandSeat && isPcCivilianVehicle(state.pcVehicleKind));
        kRow.innerHTML = inPcHandSeat
          ? `${isCivSeat ? "左鍵射擊(≤40km/h)" : "左鍵射擊"} · 右鍵瞄準 · R隨時換彈<br />Tab/滾輪切槍 · 1~6換位 · F下車`
          : "Q/E側身 · C投擲 · V補給 · H載具 · Alt舉盾<br />Tab/滾輪切槍 · ~地圖 · B背包 · F互動";
      }
    }
  }

  const ac = getAcLockState(), acBanner = $("ac-banner");
  if (acBanner) { acBanner.classList.toggle("hidden", !ac.locked); acBanner.classList.toggle("danger", ac.locked); acBanner.textContent = ac.reason; }

  const dgBanner = $("dungeon-banner");
  if (dgBanner) {
    dgBanner.classList.toggle("hidden", !(state.inDungeon && state.dungeon));
    if (state.inDungeon && state.dungeon && $("dg-banner-text")) {
      const dg = state.dungeon;
      const aliveCnt = state.dungeonEnemies.filter((m) => m.hp > 0 && !m.isNest).length;
      const tTag = (dg.teamCount || 1) > 1 ? ` · ${dg.teamCount}人` : "";
      if (dg.modeId === "extraction") {
        const cyc = getExtractionCycleInfo(now, dg.site?.id);
        $("dg-banner-text").textContent = `[突圍] ${cyc.label}${tTag} · 無限回合 · 場上 ${aliveCnt} 隻${cyc.warnText ? ` · ${cyc.warnText}` : ""}`;
      } else if (dg.modeId === "zombie") {
        const nest = state.dungeonEnemies.find((m) => m && m.isNest && m.hp > 0);
        const pMeta = NEST_PHASE_META[nest?.nestPhase || "dormant"] || NEST_PHASE_META.dormant;
        const needK = nest?.unlockKills || FIXED_NEST_UNLOCK_KILLS;
        const curK = Math.min(needK, Number(dg.sharedKills || 0));
        const nestTxt = !nest
          ? "母巢已擊破 · 爭奪戰利品箱"
          : (nest.nestPhase === "dormant"
            ? `母巢護膜無敵 (${curK}/${needK})`
            : `${pMeta.label} · 母巢 HP ${Math.round(nest.hp)}/${Math.round(nest.maxHp)}`);
        $("dg-banner-text").textContent = `[重度感染] ${dg.site?.name || "固定清剿"} [PvPvE] · ${nestTxt}`;
      } else if (dg.modeId === "random_zombie") {
        const goalK = Number(dg.site?.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
        const curK = Math.min(goalK, Number(dg.sharedKills || 0));
        const remTxt = fmtDuration(Math.max(0, (dg.site?.expiresAt || now) - now));
        $("dg-banner-text").textContent = `[輕度感染] 12H 合作清剿 [1.5km 禁PvP] · 進度 ${curK}/${goalK} · 貢獻 ${dg.myContribScore || 0} 分 · 剩 ${remTxt}`;
      } else {
        $("dg-banner-text").textContent = `${dg.variant.label}${tTag} · 第 ${dg.wave}/${dg.maxWaves === Infinity ? "∞" : dg.maxWaves} 波 · 剩 ${aliveCnt} 隻`;
      }
    }
  }

  // 副本倒地 30% 純遊戲幣廣告領回按鈕預估金額同步
  const recBtn = $("btn-dg-wipe-recover");
  if (recBtn && state.inDungeon && state.dungeon?.spectating) {
    const isTest = Boolean(state.dungeon.site?.isTest);
    const salvage = isTest ? 0 : getDungeonDeathSalvageCoins(state, now);
    recBtn.classList.toggle("hidden", isTest);
    recBtn.textContent = salvage > 0
      ? `觀看廣告領取 30% 收益 (+${salvage} 遊戲幣)`
      : "觀看廣告領取 30% 遊戲幣收益";
  }

  const isDeadPvp = !state.inDungeon && (state.manualRevivePending || now < state.deadUntil);
  const isTauntPreview = now < (state.tauntPreviewUntil || 0);
  $("death-overlay")?.classList.toggle("hidden", !isDeadPvp && !isTauntPreview);
  const manBtn = $("btn-manual-revive");
  if (isDeadPvp) {
    const cdLeftMs = Math.max(0, (state.deadUntil || 0) - now);
    const cdSec = Math.ceil(cdLeftMs / 1000);
    if ($("death-timer")) $("death-timer").textContent = cdLeftMs > 0 ? fmtMMSS(cdLeftMs) : "已就緒（請手動點擊復活）";
    if (manBtn) {
      manBtn.disabled = cdLeftMs > 0;
      manBtn.textContent = cdLeftMs > 0 ? `復活冷卻中（${cdSec}s）` : "立即復活";
    }
  } else if (isTauntPreview) {
    if ($("death-timer")) $("death-timer").textContent = "預覽中";
    if (manBtn) { manBtn.disabled = true; manBtn.textContent = "預覽中"; }
  }

  updateStashCoinBankUi();

  const dgStats = getDungeonStats();
  if ($("set-geo-region")) {
    const rCode = getCountryFlag(state.countryCode);
    $("set-geo-region").textContent = `[${rCode}] ${state.countryName || state.countryCode || "解析中"} · ${getContinentLabel(state.continent)} · 網格 ${state.geoCell || "--"} (11km九宮格)`;
  }
  if ($("set-dg-status")) $("set-dg-status").textContent = `${dgStats.osmStatus} · ${getBuildingScanStatus()} · 載具 ${dgStats.v9Vehicles} / NPC ${dgStats.v9Npcs} / 寶箱 ${dgStats.v9Crates}`;
  if ($("set-dem-elev")) $("set-dem-elev").textContent = Number.isFinite(state.groundElev) ? `海拔 ${state.groundElev.toFixed(1)} m（背景快取）` : "偵測中…";
  if ($("set-ac-speed")) $("set-ac-speed").textContent = `${Math.round(state.speedKmh)} km/h (${state.moveState})`;
  if ($("set-ac-status")) $("set-ac-status").textContent = state.lastSyncErr ? `同步異常 (${state.lastSyncErr})` : (ac.locked ? "載具保護中 (40~180)" : `正常（違規 ${state.acViolations}/${MAX_AC_VIOLATIONS}）`);
  if ($("set-ac-clock")) $("set-ac-clock").textContent = `${state.clockOffsetMs >= 0 ? "+" : ""}${state.clockOffsetMs} ms`;
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.syncSkipped);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.hitBatched);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google 綁定" : "遊客"}${state.isDevChen ? " · Chen Dev" : ""})`;
  if ($("rng-compass")) $("rng-compass").value = String(Math.round(state.compassOffset));
  if ($("compass-val")) $("compass-val").textContent = `${Math.round(state.compassOffset)}°`;
  updateGamepadStatusDom();
  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
}
