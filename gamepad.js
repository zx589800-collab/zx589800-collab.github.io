// ==========================================================
// GLOBAL AR HUNT V11.5 - 藍牙手把控制、雙輪盤（含復活針與濾毒罐）、Switch + 開任務鍵與全彈窗游標導航 (gamepad.js)
// 1. 長壓 LB + 推蘑菇頭選擇 + 按下 L3/R3 使用：9 格戰術用品輪盤（含副本復活針與喪屍模式濾毒罐）；放開取消；短按 LB 快速補血
// 2. 長壓 B  + 推蘑菇頭選擇 + 按下 L3/R3 裝備：4 格投擲物輪盤；放開取消；短按 B 快速切換/收起
// 3. 輪盤開啟期間自動通知濾毒罐 HUD 禮讓顯示優先權 (radialWheelOpen)，確保輪盤始終置頂不被遮擋
// 4. 全面移除系統 Emoji，改採 pixel_icons.js?v=12.0 繪製原創像素圖示；完整保留 3x3 快捷列、Switch +／- 與全彈窗游標導航
// ==========================================================
import { clamp, normDeg } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const STICK_DEADZONE = 0.16;
const TRIGGER_THRESHOLD = 0.35;
const MAX_OFFSET_X = 0.34;
const MAX_OFFSET_Y = 0.26;
const MAX_ADS_OFFSET_X = 0.11;
const MAX_ADS_OFFSET_Y = 0.09;
const WHEEL_HOLD_MS = 200;
const UI_NAV_REPEAT_MS = 175;
const HUD_BAR_COLS = 3;

const SUPPLY_WHEEL_ITEMS = [
  { id: "med",           icon: "med",            label: "急救針" },
  { id: "plate",         icon: "plate",          label: "抗彈板" },
  { id: "sedative",      icon: "sedative",       label: "鎮靜劑" },
  { id: "apAmmo",        icon: "ap_ammo",        label: "穿甲彈" },
  { id: "adrA",          icon: "adr_a",          label: "腎上腺A" },
  { id: "adrB",          icon: "adr_b",          label: "腎上腺B" },
  { id: "adrC",          icon: "adr_c",          label: "腎上腺C" },
  { id: "reviveSyringe", icon: "revive_syringe", label: "復活針" },
  { id: "gasFilter",     icon: "gas_filter",     label: "濾毒罐" },
];

const THROW_WHEEL_ITEMS = [
  { id: "frag",   icon: "frag",  label: "手榴彈" },
  { id: "flash",  icon: "flash", label: "閃光彈" },
  { id: "cancel", icon: "gun",   label: "收起回槍" },
  { id: "smoke",  icon: "smoke", label: "煙霧彈" },
];

const HUD_BAR_ITEMS = [
  { id: "missions",   icon: "flag",     label: "任務成就" },
  { id: "bag",        icon: "bag",      label: "包包換槍" },
  { id: "map",        icon: "map",      label: "戰術地圖" },
  { id: "menu",       icon: "menu",     label: "戰術選單" },
  { id: "guild",      icon: "guild",    label: "工會系統" },
  { id: "shop",       icon: "shop",     label: "補給商店" },
  { id: "customRoom", icon: "sword",    label: "自訂對戰" },
  { id: "skirmish",   icon: "bolt",     label: "快速戰鬥" },
  { id: "party",      icon: "party",    label: "小隊管理" },
  { id: "rank",       icon: "trophy",   label: "全球排名" },
  { id: "calib",      icon: "compass",  label: "羅盤校正" },
  { id: "settings",   icon: "settings", label: "系統設定" },
];

let deps = {
  getState: () => null,
  showToast: () => {},
  playTone: null,
  isModalOpen: () => false,
  onCloseModals: null,
  onFirePress: null,
  onFireHold: null,
  onFireRelease: null,
  onReload: null,
  onCycleWeapon: null,
  onCycleScope: null,
  onRiotHoldStart: null,
  onRiotHoldEnd: null,
  onQuickFrag: null,
  onEquipThrowable: null,
  onCancelThrowable: null,
  onUseSupply: null,
  onInteract: null,
  onFloorDelta: null, // 保留欄位維持外部相容，十字鍵已取消切樓層
  onToggleMap: null,
  onOpenBag: null,
  onOpenMenu: null,
  onOpenGuild: null,
  onOpenCustomRoom: null,
  onOpenShop: null,
  onOpenParty: null,
  onOpenMissions: null, // Switch 右手 + 鍵開啟任務（日任務／週任務／成就）
  onOpenRank: null,
  onOpenCalib: null,
  onStartSkirmish: null,
  onOpenSettings: null,
  onExitDungeon: null,  // Switch 左手 - 鍵退出目前副本或快速戰鬥
  onExitVr: null,       // 保留欄位維持外部相容，已取消手把退出 VR 綁定
  onStatusChanged: null,
  // 階段二 PC 操控模式擴充回呼（手機模式零觸發）
  onToggleLean: null,
  onJumpPress: null,
  onCycleVehicleWeapon: null,
  onVehicleSeatDelta: null,
  onToggleVehicleCam: null,
  onToggleVehicleOptics: null,
  onCoaxFirePress: null,
  onCoaxFireHold: null,
  onCoaxFireRelease: null,
  onExitVehicle: null,
};

export const GAMEPAD_MODE_KEY = "ar_gamepad_mode_v12";

export function getGamepadControlMode(state) {
  const st = state || deps.getState?.();
  try {
    const saved = localStorage.getItem(GAMEPAD_MODE_KEY);
    if (saved === "pc" || saved === "mobile") {
      if (st) st.gamepadMode = saved;
      return saved;
    }
  } catch (_) {}
  if (st?.gamepadMode === "pc" || st?.gamepadMode === "mobile") return st.gamepadMode;
  return st?.platform === "pc" ? "pc" : "mobile";
}

export function setGamepadControlMode(mode, state) {
  const valid = mode === "pc" ? "pc" : "mobile";
  try { localStorage.setItem(GAMEPAD_MODE_KEY, valid); } catch (_) {}
  const st = state || deps.getState?.();
  if (st) {
    st.gamepadMode = valid;
    // 切換模式時清除殘留輸入，確保兩條管線互不干擾
    st._gpMoveX = 0;
    st._gpMoveY = 0;
    st._gpSprint = false;
    st._gpDive = false;
    st._gpSurface = false;
    st._gpHandbrake = false;
  }
  const sel = document.getElementById("sel-gamepad-mode");
  if (sel && sel.value !== valid) sel.value = valid;
  return valid;
}

const padRuntime = {
  initialized: false,
  connected: false,
  count: 0,
  names: [],
  isSplitDual: false,
  isMiniPad: false,
  prevButtons: new Array(18).fill(false),
  fireHeld: false,
  coaxHeld: false,
  riotHeld: false,
  pcSprintToggle: false,
  pcXDownAt: 0,
  pcXExitFired: false,

  // 長壓輪盤狀態
  lbDownAt: 0,
  bDownAt: 0,
  activeWheel: null, // "supply" | "throw" | null
  wheelSelectedIdx: -1,

  // 9 大功能快捷列狀態（3x3）
  hudBarOpen: false,
  hudBarIdx: 0,

  // 彈窗、死亡選單與 NPC 對話框通用焦點導航狀態
  focusedEl: null,
  lastUiNavMs: 0,
};

let wheelDom = null;
let hudBarDom = null;

function applyDeadzone(rawVal, dz = STICK_DEADZONE) {
  const v = Number(rawVal) || 0;
  const abs = Math.abs(v);
  if (abs <= dz) return 0;
  const norm = (abs - dz) / (1 - dz);
  return Math.sign(v) * Math.pow(norm, 1.32);
}

function getConnectedGamepads() {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
  const rawList = navigator.getGamepads() || [];
  const list = [];
  for (let i = 0; i < rawList.length; i++) {
    const gp = rawList[i];
    if (gp && gp.connected) list.push(gp);
  }
  return list;
}

function syncWheelHudPriority(isOpen) {
  const st = deps.getState?.();
  if (st) st.radialWheelOpen = Boolean(isOpen);
  const filterWrap = document.getElementById("hud-filter-wrap");
  if (filterWrap) filterWrap.classList.toggle("yield-hidden", Boolean(isOpen));
}

function refreshConnectionSummary(pads, silent = false) {
  const count = pads.length;
  const connected = count > 0;
  const names = pads.map((p) => String(p.id || "藍牙手把").replace(/\s*\(.*?\)\s*/g, "").trim() || "藍牙手把");
  const isSplitDual = count >= 2;
  const isMiniPad = connected && !isSplitDual && (pads[0].buttons?.length || 0) < 10;

  const changed =
    padRuntime.connected !== connected ||
    padRuntime.count !== count ||
    padRuntime.isSplitDual !== isSplitDual ||
    padRuntime.isMiniPad !== isMiniPad;

  padRuntime.connected = connected;
  padRuntime.count = count;
  padRuntime.names = names;
  padRuntime.isSplitDual = isSplitDual;
  padRuntime.isMiniPad = isMiniPad;

  const st = deps.getState?.();
  if (st) st.gamepadConnected = connected;

  if (changed) {
    deps.onStatusChanged?.(getGamepadStatus());
    if (!silent) {
      if (connected) {
        const modeNote = isSplitDual
          ? "（雙分離手把已自動合併）"
          : (isMiniPad ? "（單手精簡模式）" : "");
        deps.showToast?.(`手把已連線：${names[0]}${modeNote} · + 任務 / - 撤退 / 長壓LB,B輪盤`, 2800);
      } else {
        closeWheelDom();
        closeHudBar();
        clearUiFocus();
        deps.showToast?.("藍牙手把已中斷連線", 1800);
      }
    }
  }
}

// ==========================================================
// 一、手把專屬「長壓蘑菇頭選取＋點擊蘑菇頭 (L3/R3) 使用」雙輪盤
// ==========================================================
function ensureWheelDom() {
  if (wheelDom) return wheelDom;
  const root = document.createElement("div");
  root.id = "gp-wheel-overlay";
  root.className = "gp-wheel-overlay hidden";
  root.innerHTML = `
    <div class="gp-wheel-ring">
      <div class="gp-wheel-center">
        <div id="gp-wheel-title" class="gp-wheel-title">戰術用品</div>
        <div id="gp-wheel-sel" class="gp-wheel-sel">推蘑菇頭選擇</div>
        <div class="gp-wheel-sub">按蘑菇頭(L3/R3)使用 · 放開取消</div>
      </div>
      <div id="gp-wheel-slots" class="gp-wheel-slots"></div>
    </div>`;
  document.body.appendChild(root);
  wheelDom = root;
  return root;
}

function getWheelItemCount(state, type, itemId) {
  if (!state) return "";
  if (state.devTestMode) return "∞";
  if (type === "supply") {
    if (itemId === "gasFilter") {
      return String(Number(state.quickSupplies?.gasFilter || 0) + Number(state.inv?.gasFilter || 0));
    }
    return String(Number(state.quickSupplies?.[itemId] || 0));
  }
  if (itemId === "cancel") return "";
  return String(Number(state.quickThrowables?.[itemId] || 0));
}

function openWheel(type, state) {
  const root = ensureWheelDom();
  const items = type === "supply" ? SUPPLY_WHEEL_ITEMS : THROW_WHEEL_ITEMS;
  const slotsWrap = root.querySelector("#gp-wheel-slots");
  const titleEl = root.querySelector("#gp-wheel-title");
  const selEl = root.querySelector("#gp-wheel-sel");

  padRuntime.activeWheel = type;
  padRuntime.wheelSelectedIdx = -1;
  syncWheelHudPriority(true);

  if (titleEl) {
    titleEl.innerHTML = type === "supply"
      ? `${pxIconHtml("med", 15)} 戰術用品輪盤`
      : `${pxIconHtml("frag", 15)} 投擲物輪盤`;
  }
  if (selEl) selEl.textContent = "推蘑菇頭選擇";

  if (slotsWrap) {
    const radius = type === "supply" ? 112 : 92;
    slotsWrap.innerHTML = items.map((it, idx) => {
      const ang = -Math.PI / 2 + (idx / items.length) * Math.PI * 2;
      const x = Math.round(Math.cos(ang) * radius);
      const y = Math.round(Math.sin(ang) * radius);
      const cnt = getWheelItemCount(state, type, it.id);
      const emptyCls = cnt === "0" ? " is-empty" : "";
      return `
        <div class="gp-wheel-item${emptyCls}" data-widx="${idx}" style="--wx:${x}px;--wy:${y}px;">
          <span class="gwi-ic">${pxIconHtml(it.icon, 18)}</span>
          <span class="gwi-tx">${it.label}</span>
          ${cnt !== "" ? `<b class="gwi-cnt">${cnt}</b>` : ""}
        </div>`;
    }).join("");
  }

  root.classList.remove("hidden");
}

function updateWheelSelection(stickX, stickY) {
  if (!padRuntime.activeWheel || !wheelDom) return;
  const items = padRuntime.activeWheel === "supply" ? SUPPLY_WHEEL_ITEMS : THROW_WHEEL_ITEMS;
  const mag = Math.hypot(stickX, stickY);
  if (mag < 0.28) return;

  let ang = Math.atan2(stickY, stickX) + Math.PI / 2;
  if (ang < 0) ang += Math.PI * 2;
  const step = (Math.PI * 2) / items.length;
  const nextIdx = Math.floor((ang + step * 0.5) / step) % items.length;

  if (nextIdx !== padRuntime.wheelSelectedIdx) {
    padRuntime.wheelSelectedIdx = nextIdx;
    const slots = wheelDom.querySelectorAll(".gp-wheel-item");
    slots.forEach((el, idx) => el.classList.toggle("active", idx === nextIdx));
    const selEl = wheelDom.querySelector("#gp-wheel-sel");
    if (selEl) {
      selEl.innerHTML = `${pxIconHtml(items[nextIdx].icon, 15)} ${items[nextIdx].label}`;
    }
    triggerGamepadRumble("tick");
  }
}

function confirmWheelSelection() {
  const type = padRuntime.activeWheel;
  const idx = padRuntime.wheelSelectedIdx;
  if (!type || idx < 0) return false;

  const items = type === "supply" ? SUPPLY_WHEEL_ITEMS : THROW_WHEEL_ITEMS;
  const picked = items[idx];
  if (!picked) return false;

  closeWheelDom();
  padRuntime.lbDownAt = 0;
  padRuntime.bDownAt = 0;
  triggerGamepadRumble("reload");

  if (type === "supply") {
    deps.onUseSupply?.(picked.id);
  } else {
    if (picked.id === "cancel") deps.onCancelThrowable?.();
    else deps.onEquipThrowable?.(picked.id);
  }
  return true;
}

function closeWheelDom() {
  padRuntime.activeWheel = null;
  padRuntime.wheelSelectedIdx = -1;
  wheelDom?.classList.add("hidden");
  syncWheelHudPriority(false);
}

// ==========================================================
// 二、9 大功能快捷列（十字鍵上開啟，3x3 排版；VR 下同步顯示於雙眼安全區）
// ==========================================================
function ensureHudBarDom() {
  if (hudBarDom) return hudBarDom;
  const bar = document.createElement("div");
  bar.id = "gp-hud-bar";
  bar.className = "gp-hud-bar hidden";
  bar.innerHTML = `
    <div class="gp-hud-bar-head">${pxIconHtml("gamepad", 15)} 戰術功能快捷列（方向鍵選擇 · A 開啟 · B 關閉）</div>
    <div class="gp-hud-bar-grid" style="grid-template-columns:repeat(${HUD_BAR_COLS},minmax(0,1fr));">
      ${HUD_BAR_ITEMS.map((it, idx) => `
        <div class="gp-hud-bar-item" data-hidx="${idx}">
          <span>${pxIconHtml(it.icon, 18)}</span><b>${it.label}</b>
        </div>`).join("")}
    </div>`;
  document.body.appendChild(bar);
  hudBarDom = bar;
  return bar;
}

function openHudBar() {
  const bar = ensureHudBarDom();
  padRuntime.hudBarOpen = true;
  renderHudBarHighlight();
  bar.classList.remove("hidden");
  triggerGamepadRumble("tick");
}

function closeHudBar() {
  padRuntime.hudBarOpen = false;
  hudBarDom?.classList.add("hidden");
}

function renderHudBarHighlight() {
  if (!hudBarDom) return;
  hudBarDom.querySelectorAll(".gp-hud-bar-item").forEach((el, i) => {
    el.classList.toggle("active", i === padRuntime.hudBarIdx);
  });
}

function executeHudBarAction(id) {
  closeHudBar();
  switch (id) {
    case "missions":   deps.onOpenMissions?.(); break;
    case "bag":        deps.onOpenBag?.(); break;
    case "map":        deps.onToggleMap?.(); break;
    case "menu":       deps.onOpenMenu?.(); break;
    case "guild":      deps.onOpenGuild?.(); break;
    case "shop":       deps.onOpenShop?.(); break;
    case "customRoom": deps.onOpenCustomRoom?.(); break;
    case "skirmish":   deps.onStartSkirmish?.(); break;
    case "party":      deps.onOpenParty?.(); break;
    case "rank":       deps.onOpenRank?.(); break;
    case "calib":      deps.onOpenCalib?.(); break;
    case "settings":   deps.onOpenSettings?.(); break;
    default: break;
  }
}

// ==========================================================
// 三、全彈窗、任務成就、死亡選單、復活針清單與 NPC 對話框通用手把焦點導航引擎
// ==========================================================
function clearUiFocus() {
  if (padRuntime.focusedEl) {
    padRuntime.focusedEl.classList.remove("gp-focus");
    padRuntime.focusedEl = null;
  }
}

function getActiveModalContainer() {
  const wipeEl = document.getElementById("dg-wipe-overlay");
  if (wipeEl && !wipeEl.classList.contains("hidden")) return wipeEl;
  const deathEl = document.getElementById("death-overlay");
  if (deathEl && !deathEl.classList.contains("hidden")) return deathEl;
  const npcEl = document.getElementById("npc-dialog-box");
  if (npcEl && !npcEl.classList.contains("hidden")) return npcEl;
  const mapEl = document.getElementById("map-overlay");
  if (mapEl && !mapEl.classList.contains("hidden")) return mapEl;
  const bd = document.getElementById("modal-backdrop");
  if (!bd || bd.classList.contains("hidden")) return null;
  return bd.querySelector(".modal:not(.hidden)") || null;
}

function isDeathOverlayContainer(container) {
  return Boolean(container && (container.id === "death-overlay" || container.id === "dg-wipe-overlay"));
}

function isElementVisible(el) {
  if (!el || el.disabled) return false;
  if (el.closest(".hidden")) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4;
}

function getFocusableElements(container) {
  if (!container) return [];
  const raw = container.querySelectorAll(
    "button:not(:disabled), input:not(:disabled):not([type='hidden']), select:not(:disabled), .bag-item-card"
  );
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (isElementVisible(raw[i])) out.push(raw[i]);
  }
  return out;
}

function setUiFocus(el) {
  if (padRuntime.focusedEl && padRuntime.focusedEl !== el) {
    padRuntime.focusedEl.classList.remove("gp-focus");
  }
  padRuntime.focusedEl = el || null;
  if (el) {
    el.classList.add("gp-focus");
    try { el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }); } catch (_) {}
  }
}

function ensureInitialUiFocus(container) {
  const list = getFocusableElements(container);
  if (list.length === 0) {
    clearUiFocus();
    return;
  }
  if (!padRuntime.focusedEl || !list.includes(padRuntime.focusedEl)) {
    setUiFocus(list[0]);
  }
}

function moveUiFocus(dirX, dirY) {
  const container = getActiveModalContainer();
  const list = getFocusableElements(container);
  if (list.length === 0) { clearUiFocus(); return; }

  if (padRuntime.focusedEl && padRuntime.focusedEl.tagName === "INPUT" && padRuntime.focusedEl.type === "range" && dirX !== 0) {
    const inp = padRuntime.focusedEl;
    const step = Number(inp.step) || 1;
    const min = Number(inp.min ?? 0);
    const max = Number(inp.max ?? 100);
    const nextVal = clamp((Number(inp.value) || 0) + dirX * step, min, max);
    inp.value = String(nextVal);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    triggerGamepadRumble("tick");
    return;
  }

  if (!padRuntime.focusedEl || !list.includes(padRuntime.focusedEl)) {
    setUiFocus(list[0]);
    triggerGamepadRumble("tick");
    return;
  }

  const curRect = padRuntime.focusedEl.getBoundingClientRect();
  const curCx = curRect.left + curRect.width * 0.5;
  const curCy = curRect.top + curRect.height * 0.5;

  let best = null;
  let bestScore = Infinity;

  for (const el of list) {
    if (el === padRuntime.focusedEl) continue;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width * 0.5;
    const cy = r.top + r.height * 0.5;
    const dx = cx - curCx;
    const dy = cy - curCy;

    if (dirX > 0 && dx <= 6) continue;
    if (dirX < 0 && dx >= -6) continue;
    if (dirY > 0 && dy <= 6) continue;
    if (dirY < 0 && dy >= -6) continue;

    const primary = dirX !== 0 ? Math.abs(dx) : Math.abs(dy);
    const cross = dirX !== 0 ? Math.abs(dy) : Math.abs(dx);
    const score = primary + cross * 2.4;
    if (score < bestScore) { bestScore = score; best = el; }
  }

  if (!best) {
    const curIdx = list.indexOf(padRuntime.focusedEl);
    const delta = (dirY > 0 || dirX > 0) ? 1 : -1;
    best = list[(curIdx + delta + list.length) % list.length];
  }

  setUiFocus(best);
  triggerGamepadRumble("tick");
}

function activateFocusedUiElement() {
  const container = getActiveModalContainer();
  const list = getFocusableElements(container);
  if (!padRuntime.focusedEl || !list.includes(padRuntime.focusedEl)) {
    if (list.length > 0) setUiFocus(list[0]);
    return;
  }
  const el = padRuntime.focusedEl;
  triggerGamepadRumble("tick");

  if (el.tagName === "SELECT") {
    const opts = Array.from(el.options || []).filter((o) => !o.disabled);
    if (opts.length > 0) {
      const curIdx = opts.findIndex((o) => o.value === el.value);
      el.value = opts[(curIdx + 1) % opts.length].value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return;
  }
  if (el.tagName === "INPUT" && el.type === "checkbox") {
    el.checked = !el.checked;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  if (el.tagName === "INPUT" && (el.type === "text" || el.type === "number")) {
    el.focus();
    return;
  }
  el.click();
}

function cycleModalTab(delta) {
  const container = getActiveModalContainer();
  if (!container) return;
  let tabs = [];
  if (container.id === "modal-bag") {
    tabs = Array.from(container.querySelectorAll(".bag-side-tab"));
  } else if (container.id === "modal-shop") {
    tabs = Array.from(container.querySelectorAll(".shop-tab"));
  } else if (container.id === "modal-missions") {
    tabs = Array.from(container.querySelectorAll("#mission-tabs .shop-tab"));
  } else if (container.id === "modal-settings") {
    tabs = Array.from(container.querySelectorAll(".settings-tab"));
  } else if (container.id === "modal-rank") {
    tabs = Array.from(container.querySelectorAll("#rank-region-tabs .style-pill"));
  }
  if (tabs.length < 2) return;
  const curIdx = Math.max(0, tabs.findIndex((t) => t.classList.contains("active")));
  const nextTab = tabs[(curIdx + delta + tabs.length) % tabs.length];
  if (nextTab) {
    nextTab.click();
    clearUiFocus();
    triggerGamepadRumble("tick");
    setTimeout(() => {
      const nextList = getFocusableElements(getActiveModalContainer());
      if (nextList.length > 0) setUiFocus(nextList[0]);
    }, 30);
  }
}

function scrollActiveModalBody(stickY, dt) {
  if (Math.abs(stickY) < 0.05) return;
  const container = getActiveModalContainer();
  if (!container) return;
  const body = container.querySelector(".modal-body:not(.hidden)") || container;
  if (body && typeof body.scrollTop === "number") {
    body.scrollTop += stickY * dt * 460;
  }
}

// ==========================================================
// 四、公開初始化、震動與主輪詢引擎
// ==========================================================
export function initGamepad(options = {}) {
  deps = { ...deps, ...options };
  if (padRuntime.initialized) return;
  padRuntime.initialized = true;

  window.addEventListener("gamepadconnected", () => {
    refreshConnectionSummary(getConnectedGamepads(), false);
    triggerGamepadRumble("reload");
  });

  window.addEventListener("gamepaddisconnected", () => {
    const pads = getConnectedGamepads();
    if (pads.length === 0) {
      if (padRuntime.fireHeld) { padRuntime.fireHeld = false; deps.onFireRelease?.(); }
      if (padRuntime.riotHeld) { padRuntime.riotHeld = false; deps.onRiotHoldEnd?.(); }
      padRuntime.prevButtons.fill(false);
    }
    refreshConnectionSummary(pads, false);
  });

  refreshConnectionSummary(getConnectedGamepads(), true);
}

export function getGamepadStatus() {
  return {
    connected: padRuntime.connected,
    count: padRuntime.count,
    names: padRuntime.names.slice(),
    isSplitDual: padRuntime.isSplitDual,
    isMiniPad: padRuntime.isMiniPad,
  };
}

export function resetSplitAim(state = null) {
  const st = state || deps.getState?.();
  if (!st) return;
  st.aimOffsetX = 0;
  st.aimOffsetY = 0;
}

export function triggerGamepadRumble(type = "fire", state = null) {
  const st = state || deps.getState?.();
  if (st && st.gamepadVibrate === false) return;
  const pads = getConnectedGamepads();
  if (pads.length === 0) return;

  const PRESETS = {
    tick:      { duration: 22,  weakMagnitude: 0.18, strongMagnitude: 0.06 },
    fire:      { duration: 55,  weakMagnitude: 0.35, strongMagnitude: 0.22 },
    headshot:  { duration: 110, weakMagnitude: 0.85, strongMagnitude: 0.55 },
    hit:       { duration: 140, weakMagnitude: 0.50, strongMagnitude: 0.85 },
    explosion: { duration: 260, weakMagnitude: 0.90, strongMagnitude: 1.00 },
    reload:    { duration: 65,  weakMagnitude: 0.40, strongMagnitude: 0.15 },
  };
  const fx = PRESETS[type] || PRESETS.fire;

  for (const gp of pads) {
    try {
      const act = gp.vibrationActuator || (Array.isArray(gp.hapticActuators) ? gp.hapticActuators[0] : null);
      if (act && typeof act.playEffect === "function") {
        act.playEffect("dual-rumble", {
          startDelay: 0,
          duration: fx.duration,
          weakMagnitude: fx.weakMagnitude,
          strongMagnitude: fx.strongMagnitude,
        }).catch(() => {});
      }
    } catch (_) {}
  }
}

function readMergedInput(pads) {
  const btns = new Array(18).fill(false);
  const axes = [0, 0, 0, 0];

  if (pads.length === 1 && (pads[0].buttons?.length || 0) < 10) {
    const gp = pads[0];
    const b = gp.buttons || [];
    const ax = gp.axes || [];
    btns[7] = Boolean(b[0]?.pressed || (b[0]?.value || 0) > TRIGGER_THRESHOLD);
    btns[2] = Boolean(b[1]?.pressed);
    btns[3] = Boolean(b[2]?.pressed);
    btns[0] = Boolean(b[3]?.pressed);
    btns[4] = Boolean(b[4]?.pressed);
    btns[1] = Boolean(b[5]?.pressed);
    axes[0] = ax[0] || 0;
    axes[1] = ax[1] || 0;
    return { btns, axes };
  }

  for (const gp of pads) {
    const b = gp.buttons || [];
    const len = Math.min(btns.length, b.length);
    for (let i = 0; i < len; i++) {
      const pressed = Boolean(b[i]?.pressed || (b[i]?.value || 0) > TRIGGER_THRESHOLD);
      if (pressed) btns[i] = true;
    }

    const ax = gp.axes || [];
    if (ax.length === 2 && pads.length >= 2) {
      const slotOffset = Math.abs(axes[0]) < 0.05 && Math.abs(axes[1]) < 0.05 ? 0 : 2;
      if (Math.abs(ax[0] || 0) > Math.abs(axes[slotOffset])) axes[slotOffset] = ax[0] || 0;
      if (Math.abs(ax[1] || 0) > Math.abs(axes[slotOffset + 1])) axes[slotOffset + 1] = ax[1] || 0;
    } else {
      for (let a = 0; a < Math.min(4, ax.length); a++) {
        if (Math.abs(ax[a] || 0) > Math.abs(axes[a])) axes[a] = ax[a] || 0;
      }
    }
  }

  return { btns, axes };
}

export function stepGamepad(state, dt = 0.016, now = Date.now()) {
  if (!state) return;
  const pads = getConnectedGamepads();
  refreshConnectionSummary(pads, false);

  if (pads.length === 0) {
    if (state.aimOffsetX || state.aimOffsetY) resetSplitAim(state);
    return;
  }

  const safeDt = Number.isFinite(dt) ? clamp(dt, 0.001, 0.1) : 0.016;
  const { btns, axes } = readMergedInput(pads);
  const justPressed = (idx) => Boolean(btns[idx] && !padRuntime.prevButtons[idx]);
  const justReleased = (idx) => Boolean(!btns[idx] && padRuntime.prevButtons[idx]);

  const leftX = applyDeadzone(axes[0]);
  const leftY = applyDeadzone(axes[1]);
  const rightX = applyDeadzone(axes[2]);
  const rightY = applyDeadzone(axes[3]);
  const activeContainer = getActiveModalContainer();
  const modalOpen = Boolean(activeContainer || deps.isModalOpen?.());

  // ── 分支 A：任何彈窗、任務成就、死亡選單、復活針清單、NPC 對話框或地圖開啟中 → 啟用通用手把導航 ──
  if (modalOpen) {
    if (padRuntime.activeWheel) closeWheelDom();
    if (padRuntime.hudBarOpen) closeHudBar();
    if (padRuntime.fireHeld) { padRuntime.fireHeld = false; deps.onFireRelease?.(); }
    if (padRuntime.riotHeld) { padRuntime.riotHeld = false; deps.onRiotHoldEnd?.(); }

    const isDeathUi = isDeathOverlayContainer(activeContainer);
    if (activeContainer) ensureInitialUiFocus(activeContainer);

    if (!isDeathUi && (justPressed(1) || justPressed(9))) {
      clearUiFocus();
      deps.onCloseModals?.();
    } else if (!isDeathUi && justPressed(4)) {
      cycleModalTab(-1);
    } else if (!isDeathUi && justPressed(5)) {
      cycleModalTab(1);
    } else if (justPressed(0)) {
      activateFocusedUiElement();
    } else {
      let navX = 0, navY = 0;
      if (justPressed(14)) navX = -1;
      else if (justPressed(15)) navX = 1;
      else if (justPressed(12)) navY = -1;
      else if (justPressed(13)) navY = 1;
      else if (now - padRuntime.lastUiNavMs >= UI_NAV_REPEAT_MS) {
        if (Math.abs(leftX) > 0.55 && Math.abs(leftX) >= Math.abs(leftY)) navX = Math.sign(leftX);
        else if (Math.abs(leftY) > 0.55) navY = Math.sign(leftY);
      }

      if (navX !== 0 || navY !== 0) {
        padRuntime.lastUiNavMs = now;
        moveUiFocus(navX, navY);
      }
      scrollActiveModalBody(rightY, safeDt);
    }

    padRuntime.prevButtons = btns;
    return;
  }

  clearUiFocus();

  if (!state.inGame) {
    padRuntime.prevButtons = btns;
    return;
  }

  // ── 分支 B：9 大功能快捷列開啟中（3x3） ──
  if (padRuntime.hudBarOpen) {
    if (justPressed(1)) {
      closeHudBar();
    } else if (justPressed(9)) {
      closeHudBar();
      deps.onOpenMissions?.();
    } else if (justPressed(0)) {
      const picked = HUD_BAR_ITEMS[padRuntime.hudBarIdx];
      if (picked) executeHudBarAction(picked.id);
    } else {
      let step = 0;
      if (justPressed(14)) step = -1;
      else if (justPressed(15)) step = 1;
      else if (justPressed(12)) step = -HUD_BAR_COLS;
      else if (justPressed(13)) step = HUD_BAR_COLS;
      else if (now - padRuntime.lastUiNavMs >= UI_NAV_REPEAT_MS) {
        if (Math.abs(leftX) > 0.55) step = Math.sign(leftX);
        else if (Math.abs(leftY) > 0.55) step = Math.sign(leftY) * HUD_BAR_COLS;
      }
      if (step !== 0) {
        padRuntime.lastUiNavMs = now;
        padRuntime.hudBarIdx = (padRuntime.hudBarIdx + step + HUD_BAR_ITEMS.length) % HUD_BAR_ITEMS.length;
        renderHudBarHighlight();
        triggerGamepadRumble("tick");
      }
    }
    padRuntime.prevButtons = btns;
    return;
  }

  // ── 分支 C：戰場中操作（Switch 左手 - 退出副本／快速戰鬥；右手 + 直接開啟任務） ──
  if (justPressed(8)) {
    const exited = deps.onExitDungeon?.();
    if (!exited) {
      deps.showToast?.("目前不在副本、對戰房或快速戰鬥中", 1400);
    }
    padRuntime.prevButtons = btns;
    return;
  }
  if (justPressed(9)) {
    triggerGamepadRumble("tick");
    deps.onOpenMissions?.();
    padRuntime.prevButtons = btns;
    return;
  }

  // ── 嚴格分支：PC 電腦操控模式 vs. 手機 AR 操控模式（絕不更動手機頭手分離瞄準） ──
  if (getGamepadControlMode(state) === "pc") {
    const inVeh = Boolean(state.pcVehicleKind);
    const inWater = Boolean(state.swimming || state.underwater);

    if (inVeh) {
      // ── PC 手把載具模式（自動切換） ──
      // 左搖桿：油門／煞車／轉向（直升機前後左右飛）
      state._gpMoveX = leftX;
      state._gpMoveY = -leftY; // 推上為前進 (+1)
      state._gpSprint = false;
      state._gpHandbrake = Boolean(btns[0]); // A 手煞車 / 直升機爬升
      state._gpDive = Boolean(btns[11]);     // R3 頂部機槍縮艙 / 直升機下降
      state._gpSurface = Boolean(btns[0]);   // A 直升機爬升
      state.pcTurretDuck = Boolean(btns[11] && state.pcVehicleSeat === 2);

      // 右搖桿：砲塔／機頭瞄準
      const zoomScale = (state.pcVehicleZoom || 1) > 1 ? (1 / Math.sqrt(state.pcVehicleZoom)) : 1;
      if (rightX !== 0) state.heading = normDeg((state.heading || 0) + rightX * safeDt * 125 * zoomScale);
      if (rightY !== 0) state.pitch = clamp((state.pitch || 0) - rightY * safeDt * 85 * zoomScale, -75, 75);

      // RT (7)：主武器開火
      const rtDown = Boolean(btns[7]);
      if (rtDown && !padRuntime.fireHeld) {
        padRuntime.fireHeld = true;
        deps.onFirePress?.();
      } else if (rtDown && padRuntime.fireHeld) {
        deps.onFireHold?.();
      } else if (!rtDown && padRuntime.fireHeld) {
        padRuntime.fireHeld = false;
        deps.onFireRelease?.();
      }

      // RB (5)：同軸機槍獨立開火（支援與 RT 同時齊射）
      const rbDown = Boolean(btns[5]);
      if (rbDown && !padRuntime.coaxHeld) {
        padRuntime.coaxHeld = true;
        deps.onCoaxFirePress?.();
      } else if (rbDown && padRuntime.coaxHeld) {
        deps.onCoaxFireHold?.();
      } else if (!rbDown && padRuntime.coaxHeld) {
        padRuntime.coaxHeld = false;
        deps.onCoaxFireRelease?.();
      }

      // LT (6)：載具光學瞄準鏡（對應 Z）
      if (justPressed(6)) deps.onToggleVehicleOptics?.();

      // 短按 LB (4) 切換主武器；長壓 LB 開啟戰術補給輪盤（車內可用）
      if (justPressed(4)) padRuntime.lbDownAt = now;
      if (btns[4] && padRuntime.lbDownAt > 0 && !padRuntime.activeWheel && now - padRuntime.lbDownAt >= WHEEL_HOLD_MS) {
        openWheel("supply", state);
      }
      if (justReleased(4)) {
        if (padRuntime.activeWheel === "supply") closeWheelDom();
        else if (padRuntime.lbDownAt > 0) deps.onCycleVehicleWeapon?.(1);
        padRuntime.lbDownAt = 0;
      }

      if (padRuntime.activeWheel) {
        const lMag = Math.hypot(leftX, leftY);
        const rMag = Math.hypot(rightX, rightY);
        if (rMag > lMag) updateWheelSelection(rightX, rightY);
        else updateWheelSelection(leftX, leftY);
        if (justPressed(10) || justPressed(11)) confirmWheelSelection();
        padRuntime.prevButtons = btns;
        return;
      }

      // Y (3)：切換座艙／第三人稱視角
      if (justPressed(3)) deps.onToggleVehicleCam?.();

      // X (2)：短按裝填，長按 (>= 550ms) 下車
      if (justPressed(2)) {
        padRuntime.pcXDownAt = now;
        padRuntime.pcXExitFired = false;
      }
      if (btns[2] && padRuntime.pcXDownAt > 0 && !padRuntime.pcXExitFired && now - padRuntime.pcXDownAt >= 550) {
        padRuntime.pcXExitFired = true;
        deps.onExitVehicle?.();
      }
      if (justReleased(2)) {
        if (!padRuntime.pcXExitFired && padRuntime.pcXDownAt > 0) deps.onReload?.();
        padRuntime.pcXDownAt = 0;
        padRuntime.pcXExitFired = false;
      }

      // 十字鍵左／右：切換 1～6 號座位（觸發換位讀條）；上開 3×3 快捷列；下開商店
      if (justPressed(14)) deps.onVehicleSeatDelta?.(-1);
      if (justPressed(15)) deps.onVehicleSeatDelta?.(1);
      if (justPressed(12)) openHudBar();
      if (justPressed(13)) deps.onOpenShop?.();

      padRuntime.prevButtons = btns;
      return;
    }

    // ── PC 手把徒步／水中模式（嚴禁觸碰手機頭手分離 aimSplitEnabled / aimOffsetX） ──
    if (padRuntime.coaxHeld) { padRuntime.coaxHeld = false; deps.onCoaxFireRelease?.(); }

    // 1) 長壓 LB (4) 戰術補給輪盤；短按 LB 快速補血
    if (justPressed(4)) padRuntime.lbDownAt = now;
    if (btns[4] && padRuntime.lbDownAt > 0 && !padRuntime.activeWheel && now - padRuntime.lbDownAt >= WHEEL_HOLD_MS) {
      openWheel("supply", state);
    }
    if (justReleased(4)) {
      if (padRuntime.activeWheel === "supply") closeWheelDom();
      else if (padRuntime.lbDownAt > 0) deps.onUseSupply?.("med");
      padRuntime.lbDownAt = 0;
    }

    // 2) 長壓 B (1) 投擲物輪盤（水中自動阻擋）；水中按住 B 亦可輔助下潛
    if (inWater) {
      if (padRuntime.activeWheel === "throw") closeWheelDom();
      padRuntime.bDownAt = 0;
    } else {
      if (justPressed(1)) padRuntime.bDownAt = now;
      if (btns[1] && padRuntime.bDownAt > 0 && !padRuntime.activeWheel && now - padRuntime.bDownAt >= WHEEL_HOLD_MS) {
        openWheel("throw", state);
      }
      if (justReleased(1)) {
        if (padRuntime.activeWheel === "throw") closeWheelDom();
        else if (padRuntime.bDownAt > 0) {
          if (state.heldThrowable) deps.onCancelThrowable?.();
          else deps.onEquipThrowable?.(state.lastThrowableType || "flash");
        }
        padRuntime.bDownAt = 0;
      }
    }

    if (padRuntime.activeWheel) {
      const lMag = Math.hypot(leftX, leftY);
      const rMag = Math.hypot(rightX, rightY);
      if (rMag > lMag) updateWheelSelection(rightX, rightY);
      else updateWheelSelection(leftX, leftY);
      if (justPressed(10) || justPressed(11)) confirmWheelSelection();
      padRuntime.prevButtons = btns;
      return;
    }

    // 左搖桿移動；L3 (10) 衝刺／水中快泳（按住 LT 開鏡時改為左側身）
    state._gpMoveX = leftX;
    state._gpMoveY = -leftY;
    const ltDown = Boolean(btns[6]);
    const isAimingPc = Boolean(ltDown || (state.scopeIdx || 0) > 0 || state.ironSightActive);

    if (ltDown && !inWater) {
      if (justPressed(10)) deps.onToggleLean?.(-1);
      if (justPressed(11)) deps.onToggleLean?.(1);
    } else {
      if (justPressed(10)) padRuntime.pcSprintToggle = !padRuntime.pcSprintToggle;
      if (Math.hypot(leftX, leftY) < 0.2) padRuntime.pcSprintToggle = false;
      if (inWater) {
        state._gpDive = Boolean(btns[11] || btns[1]); // R3 或 B 水中下潛
      } else if (justPressed(11)) {
        state.isCrouching = !state.isCrouching;
      }
    }
    state._gpSprint = Boolean((btns[10] && !ltDown) || padRuntime.pcSprintToggle);
    state._gpSurface = Boolean(inWater && btns[0]);
    state._gpHandbrake = false;

    // 右搖桿 360° 轉向與上下俯仰
    const lookSpeed = isAimingPc ? 62 : 135;
    const pitchSpeed = isAimingPc ? 44 : 92;
    if (rightX !== 0) state.heading = normDeg((state.heading || 0) + rightX * safeDt * lookSpeed);
    if (rightY !== 0) state.pitch = clamp((state.pitch || 0) - rightY * safeDt * pitchSpeed, -75, 75);

    // RT (7) 開火、LT (6) 開鏡切換
    const rtDown = Boolean(btns[7]);
    if (rtDown && !padRuntime.fireHeld) {
      padRuntime.fireHeld = true;
      deps.onFirePress?.();
    } else if (rtDown && padRuntime.fireHeld) {
      deps.onFireHold?.();
    } else if (!rtDown && padRuntime.fireHeld) {
      padRuntime.fireHeld = false;
      deps.onFireRelease?.();
    }
    if (justPressed(6)) deps.onCycleScope?.();

    // RB (5) 舉防爆盾（無盾則快丟手榴彈）
    const rbDown = Boolean(btns[5]);
    if (!inWater && (state.hasRiotShield || state.devTestMode)) {
      if (rbDown && !padRuntime.riotHeld) {
        padRuntime.riotHeld = true;
        deps.onRiotHoldStart?.();
      } else if (!rbDown && padRuntime.riotHeld) {
        padRuntime.riotHeld = false;
        deps.onRiotHoldEnd?.();
      }
    } else if (justPressed(5) && !inWater) {
      deps.onQuickFrag?.();
    }

    // X (2) 換彈、Y (3) 換槍、A (0) 跳躍／互動上車／水中上浮
    if (justPressed(2)) deps.onReload?.();
    if (justPressed(3)) deps.onCycleWeapon?.();
    if (justPressed(0) && !inWater) {
      const interacted = deps.onInteract?.();
      if (!interacted) deps.onJumpPress?.();
    }

    // 十字鍵維持既有介面：右包包、左地圖、上 3×3 快捷列、下商店
    if (justPressed(15)) deps.onOpenBag?.();
    if (justPressed(14)) deps.onToggleMap?.();
    if (justPressed(12)) openHudBar();
    if (justPressed(13)) deps.onOpenShop?.();

    padRuntime.prevButtons = btns;
    return;
  }

  // ── 手機 AR 操控模式（100% 維持既有行為不受影響） ──
  // ── 1) 長壓 LB (4) 戰術用品輪盤（按 L3/R3 執行，放開取消）／短按 LB 快速補血 ──
  if (justPressed(4)) {
    padRuntime.lbDownAt = now;
  }
  if (btns[4] && padRuntime.lbDownAt > 0 && !padRuntime.activeWheel && now - padRuntime.lbDownAt >= WHEEL_HOLD_MS) {
    openWheel("supply", state);
  }
  if (justReleased(4)) {
    if (padRuntime.activeWheel === "supply") {
      closeWheelDom();
    } else if (padRuntime.lbDownAt > 0) {
      deps.onUseSupply?.("med");
    }
    padRuntime.lbDownAt = 0;
  }

  // ── 2) 長壓 B (1) 投擲物輪盤（按 L3/R3 裝備，放開取消）／短按 B 快速切換或收起 ──
  if (justPressed(1)) {
    padRuntime.bDownAt = now;
  }
  if (btns[1] && padRuntime.bDownAt > 0 && !padRuntime.activeWheel && now - padRuntime.bDownAt >= WHEEL_HOLD_MS) {
    openWheel("throw", state);
  }
  if (justReleased(1)) {
    if (padRuntime.activeWheel === "throw") {
      closeWheelDom();
    } else if (padRuntime.bDownAt > 0) {
      if (state.heldThrowable) deps.onCancelThrowable?.();
      else deps.onEquipThrowable?.(state.lastThrowableType || "flash");
    }
    padRuntime.bDownAt = 0;
  }

  // 輪盤開啟中：雙搖桿選取，按下 L3 (10) 或 R3 (11) 立即使用／裝備
  if (padRuntime.activeWheel) {
    const lMag = Math.hypot(leftX, leftY);
    const rMag = Math.hypot(rightX, rightY);
    if (rMag > lMag) updateWheelSelection(rightX, rightY);
    else updateWheelSelection(leftX, leftY);

    if (justPressed(10) || justPressed(11)) {
      confirmWheelSelection();
    }
    padRuntime.prevButtons = btns;
    return;
  }

  // ── 3) 頭手分離瞄準系統與視角微調 ──
  const splitEnabled = Boolean(state.aimSplitEnabled);
  const isAiming = Boolean((state.scopeIdx || 0) > 0 || state.ironSightActive);
  const stickSide = state.aimStickSide === "left" ? "left" : "right";
  const sens = clamp(Number(state.aimSplitSens || 1.0), 0.4, 2.2);

  if (justPressed(10) || justPressed(11)) {
    if (splitEnabled && (Math.abs(state.aimOffsetX || 0) > 0.01 || Math.abs(state.aimOffsetY || 0) > 0.01)) {
      resetSplitAim(state);
      deps.playTone?.("hit");
      deps.showToast?.("槍口準心已歸中對齊視線", 1100);
    }
  }

  if (!splitEnabled) {
    if (state.aimOffsetX || state.aimOffsetY) resetSplitAim(state);
  }

  if (splitEnabled) {
    const aimX = stickSide === "left" ? leftX : rightX;
    const aimY = stickSide === "left" ? leftY : rightY;
    const lookX = stickSide === "left" ? rightX : leftX;
    const maxX = isAiming ? MAX_ADS_OFFSET_X : MAX_OFFSET_X;
    const maxY = isAiming ? MAX_ADS_OFFSET_Y : MAX_OFFSET_Y;
    const speedScale = isAiming ? 0.42 : 1.0;

    if (aimX !== 0 || aimY !== 0) {
      state.aimOffsetX = clamp((Number(state.aimOffsetX || 0)) + aimX * safeDt * 0.85 * sens * speedScale, -maxX, maxX);
      state.aimOffsetY = clamp((Number(state.aimOffsetY || 0)) + aimY * safeDt * 0.68 * sens * speedScale, -maxY, maxY);
    } else if (isAiming) {
      state.aimOffsetX = clamp(Number(state.aimOffsetX || 0), -maxX, maxX);
      state.aimOffsetY = clamp(Number(state.aimOffsetY || 0), -maxY, maxY);
    }
    if (lookX !== 0) {
      state.heading = normDeg((state.heading || 0) + lookX * safeDt * (isAiming ? 55 : 95));
    }
  } else {
    const yawStick = Math.abs(rightX) >= Math.abs(leftX) ? rightX : leftX;
    if (yawStick !== 0) {
      state.heading = normDeg((state.heading || 0) + yawStick * safeDt * (isAiming ? 60 : 105));
    }
  }

  // ── 4) 板機與肩鍵戰鬥控制 ──
  const rtDown = Boolean(btns[7]);
  if (rtDown && !padRuntime.fireHeld) {
    padRuntime.fireHeld = true;
    deps.onFirePress?.();
  } else if (rtDown && padRuntime.fireHeld) {
    padRuntime.fireHeld = true;
    deps.onFireHold?.();
  } else if (!rtDown && padRuntime.fireHeld) {
    padRuntime.fireHeld = false;
    deps.onFireRelease?.();
  }

  if (justPressed(6)) deps.onCycleScope?.();

  const rbDown = Boolean(btns[5]);
  if (state.hasRiotShield || state.devTestMode) {
    if (rbDown && !padRuntime.riotHeld) {
      padRuntime.riotHeld = true;
      deps.onRiotHoldStart?.();
    } else if (!rbDown && padRuntime.riotHeld) {
      padRuntime.riotHeld = false;
      deps.onRiotHoldEnd?.();
    }
  } else if (justPressed(5)) {
    deps.onQuickFrag?.();
  }

  // ── 5) X / Y / A 戰鬥鍵 ──
  if (justPressed(2)) deps.onReload?.();
  if (justPressed(3)) deps.onCycleWeapon?.();
  if (justPressed(0)) deps.onInteract?.();

  // ── 6) 十字鍵（D-Pad）：固定為右開包包、左開地圖、上開快捷列、下開商店 ──
  if (justPressed(15)) deps.onOpenBag?.();
  if (justPressed(14)) deps.onToggleMap?.();
  if (justPressed(12)) openHudBar();
  if (justPressed(13)) deps.onOpenShop?.();

  padRuntime.prevButtons = btns;
}
