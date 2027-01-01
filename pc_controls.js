// ==========================================================
// GLOBAL AR HUNT V12 - PC 鍵鼠操縱、體力衝刺、Q/E 蘑菇頭輪盤、路邊召喚上車、第一/第三人稱視角與降落地圖 (pc_controls.js)
// 1. 修復滑鼠事件綁定至 #game-screen：點擊戰場直接進入 PointerLock 360° 轉向、左鍵射擊、右鍵開鏡／機瞄；開任何彈窗／地圖自動釋放游標
// 2. 新增徒步衝刺體力條（Shift 消耗 22/s、歸零短暫過熱鎖定、待機恢復 17/s），不可無限奔跑
// 3. 按住 Q（8 格戰術補給品）／按住 E（4 格投擲物）彈出輪盤不跳滑鼠，以滑鼠位移模擬蘑菇頭選向、左鍵確認使用、放開取消
// 4. 呼叫載具改為「駛向路邊停靠」→ 走近按 F 播放上車動畫 → 支援 [C] 切換車內座艙／第三人稱追尾視角 → [F] 下車停放路邊
// 5. 直升機垂直升降改為 Space 上升／Ctrl 或 X 下降，與 Q/E 輪盤零衝突
// 6. 存活登出精準保留原座標；首次 PC 登入或死亡復活開啟 Leaflet 降落地圖供玩家自由選點
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters, offsetLatLng, bearingDeg, escHtml, fmtMMSS } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import {
  resolvePcMovementCollision, getBridgeDeckElevationAt, isBeyondOffshoreBoundary,
} from "./pc_world_3d.js?v=12.0";
import { refreshNearbyBuildings, snapToNearestRoadOutsideBuildings } from "./buildings.js?v=12.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=12.0";
import { refreshLocalWeather } from "./weather_sky.js?v=12.0";
import { ensureQuickSupplies } from "./bag_ui.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const PC_FOOT_WALK_MPS = 4.8;
const PC_FOOT_CROUCH_MPS = 2.85;
const PC_FOOT_SPRINT_MPS = 8.4;
const PC_MAX_SPEED_CLAMP_MPS = 45.0; // 162 km/h 上限（容納武裝直升機 145 km/h）
const HELI_CLIMB_MPS = 16.5;
const JUMP_STAMINA_COST = 18;
const JUMP_LAUNCH_MPS = 5.6;
const JUMP_GRAVITY_MPS2 = 16.0;
const STAMINA_DRAIN_PER_SEC = 22;
const STAMINA_REGEN_IDLE_PER_SEC = 18;
const STAMINA_REGEN_WALK_PER_SEC = 10;
const STAMINA_EXHAUST_LOCK_MS = 2600;
const PC_LAST_POS_PREFIX = "ar_pc_last_pos_v12_";

export const HELI_MAX_ALT_M = 58;
export const PLATFORM_MODE_KEY = "ar_platform_mode_v12";
export const VEHICLE_BOARD_RANGE_M = 7.5;
export const PC_UI_SCALE_KEY = "ar_pc_ui_scale_v12";
export const PC_SHOW_TOUCH_KEY = "ar_pc_show_touch_v12";

export function applyPcUiPreferences() {
  if (typeof document === "undefined") return;
  let scale = 1.5;
  let showTouch = false;
  try {
    const rawScale = Number(localStorage.getItem(PC_UI_SCALE_KEY));
    if (Number.isFinite(rawScale) && rawScale >= 1.0 && rawScale <= 1.75) scale = rawScale;
    showTouch = localStorage.getItem(PC_SHOW_TOUCH_KEY) === "1";
  } catch (_) {}
  document.body.style.setProperty("--pc-ui-scale", String(scale));
  document.body.classList.toggle("pc-show-touch", showTouch);
  const selScale = $("sel-pc-ui-scale");
  if (selScale) selScale.value = String(scale);
  const chkTouch = $("chk-pc-touch-btns");
  if (chkTouch) chkTouch.checked = showTouch;
}

// ── PC 載具武裝配置與對應彈藥／彈匣／裝填時間規則 ──
// 所有載具機砲、重機槍、主砲與外掛火箭彈均具真實彈匣容量與裝填時間（不再無限連射或瞬補）
export const PC_VEHICLE_WEAPONS = {
  tank: [
    { id: "tank_cannon", name: "120mm 主砲", type: "rocket", ammoKey: "rockets", ammoLabel: "火箭彈", mag: 1, reloadMs: 3200, dmg: 245, blastM: 9.5, rpm: 24, range: 650, spread: 0.45, recoil: 1.0, auto: false },
    { id: "tank_coax", name: "同軸 30mm 機砲", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 40, reloadMs: 2600, dmg: 34, rpm: 380, range: 450, spread: 1.15, recoil: 0.35, auto: true },
  ],
  ifv: [
    { id: "ifv_autocannon", name: "30mm 機砲", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 30, reloadMs: 2500, dmg: 38, rpm: 320, range: 480, spread: 1.05, recoil: 0.42, auto: true },
    { id: "ifv_missile", name: "反甲火箭彈", type: "rocket", ammoKey: "rockets", ammoLabel: "火箭彈", mag: 2, reloadMs: 3400, dmg: 215, blastM: 8.5, rpm: 40, range: 600, spread: 0.5, recoil: 0.85, auto: false },
  ],
  apc: [
    { id: "apc_autocannon", name: "20mm 機砲", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 45, reloadMs: 2600, dmg: 30, rpm: 420, range: 420, spread: 1.2, recoil: 0.32, auto: true },
  ],
  ugv: [
    { id: "ugv_autocannon", name: "遙控機砲", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 50, reloadMs: 2400, dmg: 28, rpm: 440, range: 380, spread: 1.25, recoil: 0.3, auto: true },
  ],
  humvee: [
    { id: "humvee_hmg", name: "車頂重機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 60, reloadMs: 2800, dmg: 25, rpm: 480, range: 380, spread: 1.35, recoil: 0.28, auto: true },
  ],
  pickup: [
    { id: "pickup_hmg", name: "貨斗重機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 50, reloadMs: 2600, dmg: 23, rpm: 500, range: 350, spread: 1.45, recoil: 0.26, auto: true },
  ],
  heli: [
    { id: "heli_chaingun", name: "30mm 機鼻機砲", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", mag: 50, reloadMs: 2800, dmg: 32, rpm: 450, range: 540, spread: 1.15, recoil: 0.34, auto: true },
    { id: "heli_rockets", name: "4連裝外掛火箭彈", type: "heli_rocket", ammoKey: "rockets", ammoLabel: "火箭彈", mag: 4, reloadMs: 3600, dmg: 205, blastM: 8.8, rpm: 100, range: 620, spread: 0.65, recoil: 0.78, auto: false },
  ],
};

export function getPcVehicleWeapons(kind) {
  return PC_VEHICLE_WEAPONS[kind] || [];
}

export function getActivePcVehicleWeapon(st) {
  if (!st || !st.pcVehicleKind) return null;
  const list = PC_VEHICLE_WEAPONS[st.pcVehicleKind];
  if (!Array.isArray(list) || list.length === 0) return null;
  const idx = clamp(Number(st.pcVehicleWeaponIdx || 0), 0, list.length - 1);
  return list[idx] || list[0];
}

export function ensurePcVehicleMags(st, kind = null) {
  if (!st) return {};
  if (!st.pcVehicleMags || typeof st.pcVehicleMags !== "object") st.pcVehicleMags = {};
  const vKind = kind || st.pcVehicleKind;
  const list = PC_VEHICLE_WEAPONS[vKind] || [];
  for (let i = 0; i < list.length; i++) {
    const vw = list[i];
    const maxMag = Math.max(1, Number(vw.mag || 30));
    if (typeof st.pcVehicleMags[vw.id] !== "number" || !Number.isFinite(st.pcVehicleMags[vw.id])) {
      if (st.devTestMode) {
        st.pcVehicleMags[vw.id] = maxMag;
      } else if (vw.ammoKey === "rockets") {
        const avail = Math.max(0, Math.floor(Number(st.rockets || 0)));
        const load = Math.min(maxMag, avail);
        st.rockets = Math.max(0, avail - load);
        st.pcVehicleMags[vw.id] = load;
      } else {
        const avail = Math.max(0, Math.floor(Number(st.ammoReserve?.["762"] || 0)));
        const load = Math.min(maxMag, avail);
        if (st.ammoReserve) st.ammoReserve["762"] = Math.max(0, avail - load);
        st.pcVehicleMags[vw.id] = load;
      }
    } else {
      st.pcVehicleMags[vw.id] = clamp(Math.floor(st.pcVehicleMags[vw.id]), 0, maxMag);
    }
    if (vw.id === "heli_rockets") st.pcHeliRocketMag = st.pcVehicleMags[vw.id];
  }
  return st.pcVehicleMags;
}

export const PC_VEHICLE_CATALOG = [
  {
    kind: "pickup",
    name: "武裝皮卡",
    icon: "vehicle",
    pointsCost: 400,
    callCoins: 120,
    maxSpeedMps: 30.6, // 110 km/h
    reverseMps: 9.5,
    accelMps2: 14.5,
    brakeMps2: 24.0,
    dragMps2: 5.5,
    turnDegPerSec: 92,
    driveType: "wheeled",
    driveLabel: "高速四驅",
    hp: 380,
    armor: 180,
    cdMs: 10 * 60 * 1000,
    isHeli: false,
    desc: "最高 110 km/h 高機動皮卡，加速輕快，配貨斗重機槍（機槍彈藥）。",
  },
  {
    kind: "humvee",
    name: "悍馬裝甲車",
    icon: "vehicle",
    pointsCost: 650,
    callCoins: 180,
    maxSpeedMps: 26.4, // 95 km/h
    reverseMps: 8.5,
    accelMps2: 11.2,
    brakeMps2: 22.0,
    dragMps2: 5.2,
    turnDegPerSec: 78,
    driveType: "wheeled",
    driveLabel: "裝甲四驅",
    hp: 480,
    armor: 260,
    cdMs: 12 * 60 * 1000,
    isHeli: false,
    desc: "最高 95 km/h 防彈裝甲車，配車頂重機槍（機槍彈藥），適合突擊推進。",
  },
  {
    kind: "ugv",
    name: "無人履帶戰車",
    icon: "ugv",
    pointsCost: 900,
    callCoins: 240,
    maxSpeedMps: 14.4, // 52 km/h
    reverseMps: 6.5,
    accelMps2: 10.5,
    brakeMps2: 22.0,
    dragMps2: 7.5,
    turnDegPerSec: 110,
    driveType: "tracked",
    driveLabel: "履帶快轉",
    hp: 620,
    armor: 340,
    cdMs: 12 * 60 * 1000,
    isHeli: false,
    desc: "最高 52 km/h 履帶遙控戰車，原地極速迴轉，配遙控機砲（機槍彈藥）。",
  },
  {
    kind: "apc",
    name: "八輪裝甲運兵車",
    icon: "apc",
    pointsCost: 1200,
    callCoins: 320,
    maxSpeedMps: 22.2, // 80 km/h
    reverseMps: 7.5,
    accelMps2: 8.6,
    brakeMps2: 19.0,
    dragMps2: 4.8,
    turnDegPerSec: 62,
    driveType: "wheeled",
    driveLabel: "八輪重甲",
    hp: 820,
    armor: 480,
    cdMs: 15 * 60 * 1000,
    isHeli: false,
    desc: "最高 80 km/h 厚實八輪裝甲車，沉穩慣性配 20mm 機砲塔（機槍彈藥）。",
  },
  {
    kind: "ifv",
    name: "機砲步兵戰車",
    icon: "apc",
    pointsCost: 1600,
    callCoins: 450,
    maxSpeedMps: 18.9, // 68 km/h
    reverseMps: 7.0,
    accelMps2: 7.4,
    brakeMps2: 18.0,
    dragMps2: 5.8,
    turnDegPerSec: 68,
    driveType: "tracked",
    driveLabel: "履帶步戰",
    hp: 1050,
    armor: 640,
    cdMs: 16 * 60 * 1000,
    isHeli: false,
    desc: "最高 68 km/h 履帶戰車（支援原地轉向），配 30mm 機砲＋反甲火箭彈。",
  },
  {
    kind: "tank",
    name: "主戰坦克",
    icon: "tank",
    pointsCost: 2400,
    callCoins: 650,
    maxSpeedMps: 16.1, // 58 km/h
    reverseMps: 6.2,
    accelMps2: 5.6,
    brakeMps2: 16.0,
    dragMps2: 6.2,
    turnDegPerSec: 54,
    driveType: "tracked",
    driveLabel: "重型履帶",
    hp: 1500,
    armor: 950,
    cdMs: 20 * 60 * 1000,
    isHeli: false,
    desc: "最高 58 km/h 重甲主戰坦克，獨立穩定砲塔配 120mm 主砲＋同軸機砲。",
  },
  {
    kind: "heli",
    name: "武裝直升機",
    icon: "heli",
    pointsCost: 2800,
    callCoins: 800,
    maxSpeedMps: 40.3, // 145 km/h
    strafeMps: 22.0,
    accelMps2: 16.5,
    brakeMps2: 18.0,
    dragMps2: 5.2,
    turnDegPerSec: 95,
    driveType: "heli",
    driveLabel: "高空旋翼",
    hp: 950,
    armor: 420,
    cdMs: 20 * 60 * 1000,
    isHeli: true,
    desc: "最高 145 km/h 武裝直升機，Space 爬升／Ctrl 下降，配 30mm 機砲＋4連裝火箭彈。",
  },
];

const PC_SUPPLY_WHEEL_ITEMS = [
  { id: "med",           icon: "med",            label: "急救針" },
  { id: "plate",         icon: "plate",          label: "抗彈板" },
  { id: "sedative",      icon: "sedative",       label: "鎮靜劑" },
  { id: "apAmmo",        icon: "ap_ammo",        label: "穿甲彈" },
  { id: "adrA",          icon: "adr_a",          label: "腎上腺A" },
  { id: "adrB",          icon: "adr_b",          label: "腎上腺B" },
  { id: "adrC",          icon: "adr_c",          label: "腎上腺C" },
  { id: "gasFilter",     icon: "gas_filter",     label: "濾毒罐" },
];

const PC_THROW_WHEEL_ITEMS = [
  { id: "frag",   icon: "frag",   label: "破片手榴彈" },
  { id: "flash",  icon: "flash",  label: "閃光彈" },
  { id: "smoke",  icon: "smoke",  label: "煙霧彈" },
  { id: "cancel", icon: "weapon", label: "收起投擲物" },
];

// 預設出生點皆精準對齊車站／地標前主幹道路面（非建物屋頂內部）
const PC_SPAWN_PRESETS = [
  { name: "台北車站前路面", lat: 25.0468, lng: 121.5171 },
  { name: "台中車站前路面", lat: 24.1376, lng: 120.6844 },
  { name: "高雄車站前路面", lat: 22.6386, lng: 120.3022 },
  { name: "花蓮車站前路面", lat: 23.9926, lng: 121.6024 },
  { name: "台北 101 市府路", lat: 25.0345, lng: 121.5637 },
  { name: "台南車站前路面", lat: 22.9974, lng: 120.2121 },
];

export function getPcVehicleMeta(kind) {
  return PC_VEHICLE_CATALOG.find((v) => v.kind === kind) || null;
}

export function detectDefaultPlatform() {
  try {
    const saved = localStorage.getItem(PLATFORM_MODE_KEY);
    if (saved === "pc" || saved === "mobile") return saved;
  } catch (_) {}
  if (typeof window !== "undefined") {
    const ua = String(navigator.userAgent || "");
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const wideScreen = (window.innerWidth || 0) >= 920;
    const finePointer = Boolean(window.matchMedia?.("(pointer: fine)")?.matches);
    if (!isMobileUa && wideScreen && finePointer) return "pc";
  }
  return "mobile";
}

// ── PC 最後存活座標本機儲存（未死亡登出在哪裡，下次登入就在哪裡）──
export function savePcLastAlivePos(uid, lat, lng) {
  if (!uid || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
  try {
    localStorage.setItem(`${PC_LAST_POS_PREFIX}${uid}`, JSON.stringify({
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      savedAt: Date.now(),
    }));
  } catch (_) {}
}

export function loadPcLastAlivePos(uid) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`${PC_LAST_POS_PREFIX}${uid}`);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj && Number.isFinite(obj.lat) && Number.isFinite(obj.lng) && !(obj.lat === 0 && obj.lng === 0)) {
      return { lat: obj.lat, lng: obj.lng };
    }
  } catch (_) {}
  return null;
}

export function clearPcLastAlivePos(uid) {
  if (!uid) return;
  try { localStorage.removeItem(`${PC_LAST_POS_PREFIX}${uid}`); } catch (_) {}
}

let deps = null;
const keysDown = new Set();
let mouseDragging = false;
let pointerLocked = false;
let lastMouseX = 0;
let lastMouseY = 0;
let lastWorldRefreshLat = null;
let lastWorldRefreshLng = null;
let lastPosSaveMs = 0;
let listenersBound = false;

// ── PC 降落／復活地點地圖挑選器狀態 ──
let spawnPickerMap = null;
let spawnPickerMarker = null;
let spawnPickerPos = null;
let spawnPickerCallback = null;

function isTypingTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

function isUiOverlayBlocked() {
  const bd = $("modal-backdrop");
  const mapEl = $("map-overlay");
  const npcBox = $("npc-dialog-box");
  const deathBox = $("death-overlay");
  const wipeBox = $("dg-wipe-overlay");
  const adBox = $("ad-overlay");
  return Boolean(
    (bd && !bd.classList.contains("hidden"))
    || (mapEl && !mapEl.classList.contains("hidden"))
    || (npcBox && !npcBox.classList.contains("hidden"))
    || (deathBox && !deathBox.classList.contains("hidden"))
    || (wipeBox && !wipeBox.classList.contains("hidden"))
    || (adBox && !adBox.classList.contains("hidden"))
  );
}

function isInteractiveClickTarget(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest(
    "button, a, input, textarea, select, label, .modal, .modal-backdrop, .map-overlay, .hud-top, .hud-bottom, .context-dock, .mission-tracker, .death-overlay, .ad-overlay, .tut-box, .pc-wheel-overlay, .pc-hud-strip, .radar-wrap"
  ));
}

export function releasePcPointerLock() {
  if (typeof document !== "undefined" && document.pointerLockElement && document.exitPointerLock) {
    try { document.exitPointerLock(); } catch (_) {}
  }
  pointerLocked = false;
  mouseDragging = false;
  keysDown.clear();
  const st = deps?.getState?.();
  if (st) {
    st.firing = false;
    closePcWheel(st);
  }
}

export function requestPcPointerLock() {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
  const gs = $("game-screen");
  if (!gs || !gs.requestPointerLock) return;
  try {
    const p = gs.requestPointerLock();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch (_) {}
}

export function togglePcPointerLock() {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
  if (pointerLocked || document.pointerLockElement) {
    releasePcPointerLock();
    deps?.showToast?.("已呼出滑鼠游標（再按滑鼠中鍵或點擊戰場收回游標）", 1500);
  } else {
    requestPcPointerLock();
  }
}

// ── Q（補給品）/ E（投擲物）滑鼠蘑菇頭輪盤 ──
function getWheelItems(mode) {
  return mode === "throwable" ? PC_THROW_WHEEL_ITEMS : PC_SUPPLY_WHEEL_ITEMS;
}

function getWheelItemCount(st, mode, itemId) {
  if (!st || itemId === "cancel") return "";
  if (st.devTestMode) return "∞";
  if (mode === "throwable") {
    return String(Math.max(0, Number(st.quickThrowables?.[itemId] || 0)));
  }
  const qs = ensureQuickSupplies(st);
  if (itemId === "gasFilter") {
    return String(Math.max(0, Number(qs.gasFilter || 0) + Number(st.inv?.gasFilter || 0)));
  }
  return String(Math.max(0, Number(qs[itemId] || 0)));
}

function renderPcWheelOverlay(st) {
  const el = $("pc-wheel-overlay");
  if (!el) return;
  const mode = st?.pcWheelMode || "";
  if (!mode) {
    el.classList.add("hidden");
    return;
  }
  const items = getWheelItems(mode);
  const sel = st.pcWheelSelectedIdx;
  const title = mode === "throwable" ? "投擲物輪盤 [Q]" : "道具補給輪盤 [E]";
  const ringR = 116;
  const nodesHtml = items.map((it, idx) => {
    const angle = (idx / items.length) * Math.PI * 2 - Math.PI / 2;
    const x = Math.round(Math.cos(angle) * ringR);
    const y = Math.round(Math.sin(angle) * ringR);
    const cnt = getWheelItemCount(st, mode, it.id);
    const active = idx === sel ? "active" : "";
    return `
      <div class="pc-wheel-node ${active}" style="transform:translate(${x}px, ${y}px)">
        <span class="pwn-ic">${pxIconHtml(it.icon, 18)}</span>
        <span class="pwn-lbl">${escHtml(it.label)}</span>
        ${cnt !== "" ? `<span class="pwn-cnt">x${escHtml(cnt)}</span>` : ""}
      </div>
    `;
  }).join("");

  const curItem = (sel >= 0 && sel < items.length) ? items[sel] : null;
  const dotX = Math.round(clamp(st.pcWheelVecX || 0, -56, 56));
  const dotY = Math.round(clamp(st.pcWheelVecY || 0, -56, 56));
  el.innerHTML = `
    <div class="pc-wheel-ring">
      <div class="pc-wheel-center">
        <div class="pwc-title">${escHtml(curItem ? curItem.label : title)}</div>
        <div class="pwc-sub">${curItem ? "點左鍵確認使用" : "移動滑鼠選向 · 放開取消"}</div>
        <div class="pc-wheel-stick-dot" style="transform:translate(${dotX}px, ${dotY}px)"></div>
      </div>
      ${nodesHtml}
    </div>
  `;
  el.classList.remove("hidden");
}

function openPcWheel(st, mode) {
  if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
  if (mode === "throwable" && st.pcVehicleKind) {
    deps?.showToast?.("載具駕駛中無法使用投擲物，僅可使用 [E] 道具補給", 1700);
    return;
  }
  if (st.pcWheelMode === mode) return;
  st.pcWheelMode = mode;
  st.pcWheelSelectedIdx = -1;
  st.pcWheelVecX = 0;
  st.pcWheelVecY = 0;
  st.firing = false;
  renderPcWheelOverlay(st);
}

function closePcWheel(st) {
  if (!st) return;
  if (!st.pcWheelMode) return;
  st.pcWheelMode = "";
  st.pcWheelSelectedIdx = -1;
  st.pcWheelVecX = 0;
  st.pcWheelVecY = 0;
  $("pc-wheel-overlay")?.classList.add("hidden");
}

function updatePcWheelFromDelta(st, dx, dy) {
  if (!st || !st.pcWheelMode) return;
  const nx = clamp((st.pcWheelVecX || 0) + dx * 0.65, -80, 80);
  const ny = clamp((st.pcWheelVecY || 0) + dy * 0.65, -80, 80);
  const dist = Math.hypot(nx, ny);
  if (dist > 80) {
    st.pcWheelVecX = (nx / dist) * 80;
    st.pcWheelVecY = (ny / dist) * 80;
  } else {
    st.pcWheelVecX = nx;
    st.pcWheelVecY = ny;
  }
  const items = getWheelItems(st.pcWheelMode);
  if (dist < 14) {
    st.pcWheelSelectedIdx = -1;
  } else {
    const rawAng = Math.atan2(st.pcWheelVecY, st.pcWheelVecX) + Math.PI / 2;
    const normAng = ((rawAng % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const step = (Math.PI * 2) / items.length;
    st.pcWheelSelectedIdx = Math.floor((normAng + step * 0.5) / step) % items.length;
  }
  renderPcWheelOverlay(st);
}

function confirmPcWheelSelection(st) {
  if (!st || !st.pcWheelMode) return false;
  const mode = st.pcWheelMode;
  const items = getWheelItems(mode);
  const sel = st.pcWheelSelectedIdx;
  const chosen = (sel >= 0 && sel < items.length) ? items[sel] : null;
  closePcWheel(st);
  if (!chosen) return true;
  if (mode === "supply") {
    if (chosen.id === "gasFilter") deps?.useGasFilter?.();
    else deps?.useSupplyItem?.(chosen.id);
  } else if (mode === "throwable") {
    if (st.pcVehicleKind) {
      deps?.showToast?.("載具駕駛中無法使用投擲物，僅可使用 [E] 道具補給", 1700);
      return true;
    }
    if (chosen.id === "cancel") deps?.cancelThrowable?.();
    else deps?.equipThrowable?.(chosen.id);
  }
  return true;
}

// ── 視角切換（車內座艙 vs 第三人稱追尾視角）──
export function togglePcCameraMode() {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc") return;
  if (!st.pcVehicleKind) {
    deps?.showToast?.("請先上車駕駛載具後再按 [C] 切換車內座艙／第三人稱視角", 2000);
    return;
  }
  st.pcCamMode = st.pcCamMode === "third" ? "first" : "third";
  deps?.playTone?.("ok");
  deps?.showToast?.(
    st.pcCamMode === "third" ? "已切換為【第三人稱追尾視角】（再按 C 切回車內）" : "已切換為【第一人稱車內砲手座艙】（再按 C 切第三人稱）",
    1900
  );
  deps?.updateHudDom?.();
}

// ── 啟動上車平滑動畫（自有載具或路邊計程車）──
export function startPcVehicleBoarding(type = "vehicle") {
  const st = deps?.getState?.();
  if (!st || !deps) return false;
  const now = deps.now ? deps.now() : Date.now();
  if (st.pcBoarding && now < st.pcBoarding.endAt) return false;

  if (type === "taxi") {
    const tx = st.pcTaxi;
    if (!tx) return false;
    if (tx.arriveEndAt && now < tx.arriveEndAt) {
      deps.showToast?.("計程車正在停靠路邊，請稍候 1 秒...", 1400);
      return false;
    }
    const d = distMeters(st.lat, st.lng, tx.lat, tx.lng);
    if (d > VEHICLE_BOARD_RANGE_M) {
      deps.showToast?.(`請走近路邊計程車 ${VEHICLE_BOARD_RANGE_M}m 內再按 [F] 上車（目前 ${d.toFixed(1)}m）`, 1800);
      return false;
    }
    st.pcBoarding = {
      type: "taxi",
      startAt: now,
      endAt: now + 560,
      fromLat: st.lat,
      fromLng: st.lng,
      toLat: tx.lat,
      toLng: tx.lng,
      targetHeading: tx.heading || st.heading,
      kind: "taxi",
    };
    deps.playTone?.("ok");
    deps.showToast?.("正在拉開車門搭上計程車...", 1200);
    return true;
  }

  const pv = st.pcParkedVehicle;
  if (!pv || !pv.kind) return false;
  if (pv.arriveEndAt && now < pv.arriveEndAt) {
    deps.showToast?.(`${pv.name || "載具"} 正駛向路邊停靠，請稍候...`, 1400);
    return false;
  }
  const d = distMeters(st.lat, st.lng, pv.lat, pv.lng);
  if (d > VEHICLE_BOARD_RANGE_M) {
    deps.showToast?.(`請走近路邊「${pv.name || pv.kind}」${VEHICLE_BOARD_RANGE_M}m 內再按 [F] 上車（目前 ${d.toFixed(1)}m）`, 1800);
    return false;
  }
  st.pcBoarding = {
    type: "vehicle",
    startAt: now,
    endAt: now + 640,
    fromLat: st.lat,
    fromLng: st.lng,
    toLat: pv.lat,
    toLng: pv.lng,
    targetHeading: pv.heading || st.heading,
    kind: pv.kind,
  };
  deps.playTone?.("ok");
  deps.showToast?.(`正在登車進入「${pv.name || pv.kind}」駕駛座...`, 1200);
  return true;
}

// ── 下車並將載具停放於原路邊（保留可再次按 F 上車）──
export function dismountPcVehicle(stowCompletely = false) {
  const st = deps?.getState?.();
  if (!st || !st.pcVehicleKind) return false;
  const meta = getPcVehicleMeta(st.pcVehicleKind);
  if (st.pcVehicleKind === "heli" && (st.altitudeM || 0) > 6) {
    deps?.showToast?.("請先按 Ctrl 或 X 降落至離地 6m 內再下機！", 2000);
    return false;
  }
  const vLat = st.lat;
  const vLng = st.lng;
  const vHead = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
  const vHp = st.pcVehicleHp || meta?.hp || 400;
  const vMaxHp = st.pcVehicleMaxHp || meta?.hp || 400;
  const vArm = st.pcVehicleArmor || 0;
  const vMaxArm = st.pcVehicleMaxArmor || meta?.armor || 200;

  if (!stowCompletely && meta) {
    st.pcParkedVehicle = {
      kind: meta.kind,
      name: meta.name,
      lat: vLat,
      lng: vLng,
      heading: vHead,
      hp: vHp,
      maxHp: vMaxHp,
      armor: vArm,
      maxArmor: vMaxArm,
      arriveEndAt: 0,
    };
    // 修正參數順序：offsetLatLng(lat, lng, distM, bearDeg) 退至車門左側 2.8m
    const sidePt = offsetLatLng(vLat, vLng, 2.8, normDeg(vHead - 90));
    const safePt = resolvePcMovementCollision(vLat, vLng, sidePt.lat, sidePt.lng, 0);
    st.lat = safePt.lat;
    st.lng = safePt.lng;
  } else {
    st.pcParkedVehicle = null;
  }

  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.pcVehicleWeaponIdx = 0;
  st.pcVehicleRecoil = 0;
  st.pcVehicleVelMps = 0;
  st.pcVehicleVelRightMps = 0;
  st.pcVehicleVertVelMps = 0;
  st.pcVehicleSteerAngle = 0;
  st.pcVehiclePitchTilt = 0;
  st.pcVehicleRollTilt = 0;
  st.speedKmh = 0;
  st.altitudeM = 0;
  st.pcCamMode = "first";
  deps?.playTone?.("ok");
  deps?.showToast?.(
    stowCompletely
      ? `已收起 ${meta?.name || "載具"} 返回車庫`
      : `已下車（${meta?.name || "載具"} 停放路邊，走近可再按 [F] 上車）`,
    2200
  );
  renderPcVehicleModal();
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
  return true;
}

export function initPcControls(injectedDeps) {
  deps = injectedDeps;
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;

  const syncLockHint = () => {
    const hint = $("pc-pointer-hint");
    const st = deps?.getState?.();
    if (!hint) return;
    const show = Boolean(st?.platform === "pc" && st?.inGame && !pointerLocked && !isUiOverlayBlocked());
    hint.classList.toggle("hidden", !show);
  };

  window.addEventListener("keydown", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame) return;
    if (isTypingTarget(ev.target)) return;
    const code = ev.code || "";

    // Escape 永遠優先關閉彈窗／地圖，並在返回戰場時提示／自動恢復控制
    if (code === "Escape") {
      if (isUiOverlayBlocked()) {
        ev.preventDefault();
        deps.closeMapModal?.();
        deps.closeAllModals?.();
        syncLockHint();
      }
      return;
    }

    // Tab：開關半透明戰術地圖疊層（即使地圖已開啟亦可再按 Tab 立即關閉並回到戰場）
    if (code === "Tab" && !ev.repeat) {
      const mapEl = $("map-overlay");
      const mapOpen = Boolean(mapEl && !mapEl.classList.contains("hidden"));
      const modalBd = $("modal-backdrop");
      const otherModalOpen = Boolean(modalBd && !modalBd.classList.contains("hidden"));
      if (!otherModalOpen) {
        ev.preventDefault();
        if (mapOpen) {
          deps.toggleQuickMap?.();
        } else {
          releasePcPointerLock();
          deps.toggleQuickMap?.();
        }
        syncLockHint();
      }
      return;
    }

    // M：開關全畫面戰術地圖（地圖開啟時再按 M 關閉）
    if (code === "KeyM" && !ev.repeat) {
      const mapEl = $("map-overlay");
      const mapOpen = Boolean(mapEl && !mapEl.classList.contains("hidden"));
      const modalBd = $("modal-backdrop");
      const otherModalOpen = Boolean(modalBd && !modalBd.classList.contains("hidden"));
      if (!otherModalOpen && mapOpen) {
        ev.preventDefault();
        deps.closeMapModal?.();
        syncLockHint();
        return;
      }
    }

    if (isUiOverlayBlocked()) return;
    keysDown.add(code);
    if (
      ev.ctrlKey && (
        code === "KeyW" || code === "KeyA" || code === "KeyS" || code === "KeyD"
        || code === "KeyR" || code === "KeyF" || code === "KeyG" || code === "KeyT"
        || code === "KeyB" || code === "KeyM" || code === "KeyV" || code === "KeyC"
        || code === "KeyQ" || code === "KeyE" || code === "Space"
        || code === "Digit1" || code === "Digit2" || code === "Digit3"
      )
    ) {
      ev.preventDefault();
    }

    // Alt（左／右 Alt）：按住舉起防爆盾，放開收盾（防止觸發瀏覽器選單列失焦；載具內禁用）
    if (code === "AltLeft" || code === "AltRight") {
      ev.preventDefault();
      if (!ev.repeat) {
        if (st.pcVehicleKind) {
          deps.showToast?.("載具駕駛中無法舉盾", 1300);
        } else {
          deps.setRiotHeld?.(true);
        }
      }
      return;
    }

    // 按住 Q（投擲物）／按住 E（道具補給）開啟戰術輪盤（不跳滑鼠，以滑鼠位移選向）
    if (code === "KeyQ" && !ev.repeat) {
      ev.preventDefault();
      openPcWheel(st, "throwable");
      return;
    }
    if (code === "KeyE" && !ev.repeat) {
      ev.preventDefault();
      openPcWheel(st, "supply");
      return;
    }

    if (code === "KeyR") {
      ev.preventDefault();
      deps.triggerReload?.();
    } else if (code === "Digit1" || code === "Digit2" || code === "Digit3") {
      const slotIdx = code === "Digit1" ? 0 : (code === "Digit2" ? 1 : 2);
      if (st.pcVehicleKind) {
        const vWeaps = getPcVehicleWeapons(st.pcVehicleKind);
        if (slotIdx < vWeaps.length) {
          if (st.pcVehicleWeaponIdx !== slotIdx) {
            st.pcVehicleWeaponIdx = slotIdx;
            st.pcVehicleReloadStartAt = 0;
            st.pcVehicleReloadUntil = 0;
            st.pcVehicleReloadWeaponId = "";
          }
          const vw = vWeaps[slotIdx];
          deps.playTone?.("ok");
          deps.showToast?.(`車載武器切換：${vw.name}（彈藥：${vw.ammoLabel}）`, 1600);
          deps.updateHudDom?.();
        }
      } else {
        deps.selectWeaponSlot?.(slotIdx);
      }
    } else if (code === "KeyC" && !ev.repeat) {
      ev.preventDefault();
      togglePcCameraMode();
    } else if (code === "KeyB") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openBagModal?.();
    } else if (code === "KeyM") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openMapModal?.();
    } else if (code === "KeyV") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openModal?.("modal-pc-vehicle");
      openPcVehicleModal();
    } else if (code === "KeyT") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openTransitModal?.("taxi");
    } else if (code === "KeyG") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openGuildModal?.();
    } else if (code === "KeyF" && !ev.repeat) {
      ev.preventDefault();
      deps.triggerInteract?.();
    } else if (code === "Space") {
      ev.preventDefault();
      if (!st.pcVehicleKind && !ev.repeat && !st.pcBoarding) {
        const now = deps.now ? deps.now() : Date.now();
        if (now < (st.deadUntil || 0)) return;
        const grounded = !st.isJumping && (Number(st.jumpOffsetM || 0) <= 0.02);
        if (grounded) {
          const exhausted = now < (st.staminaExhaustedUntil || 0);
          const curSta = Number(st.stamina ?? 100);
          if (!st.devTestMode && (exhausted || curSta < JUMP_STAMINA_COST)) {
            if (now - (st._lastJumpWarnAt || 0) >= 1300) {
              st._lastJumpWarnAt = now;
              deps.playTone?.("empty");
              deps.showToast?.(`能量不足，無法跳躍（需 ${JUMP_STAMINA_COST}% 耐力能量）`, 1400);
            }
          } else {
            if (!st.devTestMode) {
              st.stamina = Math.max(0, curSta - JUMP_STAMINA_COST);
              if (st.stamina <= 0) {
                st.staminaExhaustedUntil = now + STAMINA_EXHAUST_LOCK_MS;
              }
            }
            st.isJumping = true;
            st.isCrouching = false;
            st.jumpVelMps = JUMP_LAUNCH_MPS;
            st.jumpLandDip = 0.26;
            deps.playTone?.("ok");
            deps.updateHudDom?.();
          }
        }
      }
    }
  });

  window.addEventListener("keyup", (ev) => {
    const code = ev.code || "";
    keysDown.delete(code);
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc") return;
    if (code === "AltLeft" || code === "AltRight") {
      ev.preventDefault();
      deps.setRiotHeld?.(false);
    }
    if ((code === "KeyQ" && st.pcWheelMode === "throwable") || (code === "KeyE" && st.pcWheelMode === "supply")) {
      closePcWheel(st);
    }
  });

  window.addEventListener("blur", () => {
    keysDown.clear();
    mouseDragging = false;
    const st = deps?.getState?.();
    if (st) {
      st.firing = false;
      closePcWheel(st);
      deps.setRiotHeld?.(false);
    }
    syncLockHint();
  });

  document.addEventListener("pointerlockchange", () => {
    const gs = $("game-screen");
    pointerLocked = Boolean(gs && document.pointerLockElement === gs);
    if (!pointerLocked) {
      const st = deps?.getState?.();
      if (st) st.firing = false;
    }
    syncLockHint();
  });

  // 全域滑鼠中鍵切換呼出／收回滑鼠游標（並阻止瀏覽器中鍵自動捲動）
  window.addEventListener("mousedown", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
    if (ev.button === 1) {
      ev.preventDefault();
      togglePcPointerLock();
    }
  }, true);

  window.addEventListener("auxclick", (ev) => {
    const st = deps?.getState?.();
    if (st?.platform === "pc" && st?.inGame && ev.button === 1) {
      ev.preventDefault();
    }
  });

  // 關鍵修復：將滑鼠監聽綁定在 #game-screen（而非 pointer-events:none 的 #ar-canvas）
  const gameScreen = $("game-screen");
  if (gameScreen) {
    gameScreen.addEventListener("mousedown", (ev) => {
      const st = deps?.getState?.();
      if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
      if (ev.button === 1) return;
      if (isInteractiveClickTarget(ev.target)) return;

      // 若正在按住 Q/E 輪盤，左鍵即確認使用／裝備（不開火）
      if (st.pcWheelMode) {
        if (ev.button === 0) {
          ev.preventDefault();
          confirmPcWheelSelection(st);
        } else if (ev.button === 2) {
          ev.preventDefault();
          closePcWheel(st);
        }
        return;
      }

      if (ev.button === 0) {
        ev.preventDefault();
        if (!pointerLocked) {
          requestPcPointerLock();
          mouseDragging = true;
          lastMouseX = ev.clientX;
          lastMouseY = ev.clientY;
        }
        st.firing = true;
        deps.fireShot?.();
      } else if (ev.button === 2) {
        ev.preventDefault();
        if (st.pcVehicleKind) {
          const vWeaps = getPcVehicleWeapons(st.pcVehicleKind);
          if (vWeaps.length > 1) {
            st.pcVehicleWeaponIdx = ((st.pcVehicleWeaponIdx || 0) + 1) % vWeaps.length;
            st.pcVehicleReloadStartAt = 0;
            st.pcVehicleReloadUntil = 0;
            st.pcVehicleReloadWeaponId = "";
            const vw = vWeaps[st.pcVehicleWeaponIdx];
            deps.playTone?.("ok");
            deps.showToast?.(`車載武器切換：${vw.name}（彈藥：${vw.ammoLabel}）`, 1500);
            deps.updateHudDom?.();
          }
        } else {
          deps.cycleScopeOrIron?.();
        }
      }
    });

    gameScreen.addEventListener("contextmenu", (ev) => {
      const st = deps?.getState?.();
      if (st?.platform === "pc" && st?.inGame && !isUiOverlayBlocked() && !isInteractiveClickTarget(ev.target)) {
        ev.preventDefault();
      }
    });
  }

  window.addEventListener("mouseup", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc") return;
    if (ev.button === 0) {
      mouseDragging = false;
      st.firing = false;
    }
  });

  window.addEventListener("mousemove", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;

    // 輪盤開啟時滑鼠移動直接控制輪盤選向（模擬手把蘑菇頭，不轉動鏡頭）
    if (st.pcWheelMode) {
      const dx = pointerLocked ? (ev.movementX || 0) : (ev.clientX - lastMouseX);
      const dy = pointerLocked ? (ev.movementY || 0) : (ev.clientY - lastMouseY);
      lastMouseX = ev.clientX;
      lastMouseY = ev.clientY;
      updatePcWheelFromDelta(st, dx, dy);
      return;
    }

    if (!pointerLocked && !mouseDragging) return;
    const dx = pointerLocked ? (ev.movementX || 0) : (ev.clientX - lastMouseX);
    const dy = pointerLocked ? (ev.movementY || 0) : (ev.clientY - lastMouseY);
    lastMouseX = ev.clientX;
    lastMouseY = ev.clientY;
    const sens = st.scopeIdx > 0 || st.ironSightActive ? 0.13 : 0.22;
    st.heading = normDeg((st.heading || 0) + dx * sens);
    st.pitch = clamp((st.pitch || 0) - dy * sens, -75, 75);
  });
}

export function stepPcControls(now, dt) {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame) return;
  const safeDt = clamp(Number(dt) || 0.016, 0.004, 0.08);

  // 更新滑鼠鎖定提示顯示狀態
  const hint = $("pc-pointer-hint");
  if (hint) {
    hint.classList.toggle("hidden", pointerLocked || isUiOverlayBlocked());
  }

  // 1) 更新路邊召喚載具駛入／直升機高空降落動畫
  if (st.pcParkedVehicle && st.pcParkedVehicle.arriveEndAt && now <= st.pcParkedVehicle.arriveEndAt + 60) {
    const pv = st.pcParkedVehicle;
    const dur = Math.max(200, (pv.arriveEndAt - pv.calledAt) || 1300);
    const p = clamp((now - pv.calledAt) / dur, 0, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    if (pv.kind === "heli" && Number(pv.startAltM || 0) > 1) {
      // 直升機先水平靠近降落區上方，再垂直盤旋平穩落地（拉平煞停手感）
      const horizEase = 1 - Math.pow(1 - Math.min(1, p / 0.72), 2.6);
      const vertEase = 1 - Math.pow(1 - p, 2.2);
      pv.lat = pv.startLat + (pv.targetLat - pv.startLat) * horizEase;
      pv.lng = pv.startLng + (pv.targetLng - pv.startLng) * horizEase;
      pv.altitudeM = Math.max(0.05, Number(pv.startAltM) * (1 - vertEase));
    } else {
      pv.lat = pv.startLat + (pv.targetLat - pv.startLat) * ease;
      pv.lng = pv.startLng + (pv.targetLng - pv.startLng) * ease;
      pv.altitudeM = 0;
    }
    if (p >= 1) {
      pv.lat = pv.targetLat;
      pv.lng = pv.targetLng;
      pv.altitudeM = pv.kind === "heli" ? 0.05 : 0;
      pv.arriveEndAt = 0;
      if (pv.kind === "heli") {
        deps.playTone?.("ok");
        deps.showToast?.("武裝直升機已降落就位！請走近按 [F] 登機起飛", 2400);
      }
    }
  }

  // 2) 更新路邊小黃計程車駛入動畫
  if (st.pcTaxi && st.pcTaxi.arriveEndAt && now <= st.pcTaxi.arriveEndAt + 60) {
    const tx = st.pcTaxi;
    const dur = Math.max(200, (tx.arriveEndAt - tx.calledAt) || 1450);
    const p = clamp((now - tx.calledAt) / dur, 0, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    tx.lat = tx.startLat + (tx.targetLat - tx.startLat) * ease;
    tx.lng = tx.startLng + (tx.targetLng - tx.startLng) * ease;
    if (p >= 1) {
      tx.lat = tx.targetLat;
      tx.lng = tx.targetLng;
      tx.arriveEndAt = 0;
      tx.arrived = true;
      deps.playTone?.("ok");
      deps.showToast?.("小黃計程車已停妥路邊！請走近按 [F] 上車並於地圖點選目的地", 2600);
    }
  }

  // 3) 上車平滑動畫插值
  if (st.pcBoarding) {
    const b = st.pcBoarding;
    const dur = Math.max(150, b.endAt - b.startAt);
    const p = clamp((now - b.startAt) / dur, 0, 1);
    const ease = p * p * (3 - 2 * p);
    st.lat = b.fromLat + (b.toLat - b.fromLat) * ease;
    st.lng = b.fromLng + (b.toLng - b.fromLng) * ease;
    if (p >= 1) {
      st.pcBoarding = null;
      if (b.type === "vehicle" && st.pcParkedVehicle) {
        const pv = st.pcParkedVehicle;
        const meta = getPcVehicleMeta(pv.kind);
        st.pcVehicleKind = pv.kind;
        st.heldThrowable = null;
        st.fragEquipped = false;
        st.riotActive = false;
        if (st.pcWheelMode === "throwable") closePcWheel(st);
        st.pcVehicleHp = pv.hp || meta?.hp || 400;
        st.pcVehicleMaxHp = pv.maxHp || meta?.hp || 400;
        st.pcVehicleArmor = pv.armor || 0;
        st.pcVehicleMaxArmor = pv.maxArmor || meta?.armor || 200;
        st.pcVehicleWeaponIdx = 0;
        st.pcVehicleRecoil = 0;
        st.pcVehicleFireCdUntil = 0;
        st.pcVehicleReloadStartAt = 0;
        st.pcVehicleReloadUntil = 0;
        st.pcVehicleReloadWeaponId = "";
        st.pcVehicleReloadPendingAdd = 0;
        ensurePcVehicleMags(st, pv.kind);
        st.pcCamMode = "first";
        st.altitudeM = meta?.isHeli ? 2.8 : 0;
        st.pcVehicleHullHeading = Number.isFinite(pv.heading) ? normDeg(pv.heading) : normDeg(st.heading || 0);
        st.pcVehicleVelMps = 0;
        st.pcVehicleVelRightMps = 0;
        st.pcVehicleVertVelMps = 0;
        st.pcVehicleSteerAngle = 0;
        st.pcVehiclePitchTilt = 0;
        st.pcVehicleRollTilt = 0;
        st.pcParkedVehicle = null;
        deps.playTone?.("loot");
        const weapList = getPcVehicleWeapons(pv.kind);
        const weapHint = weapList.length > 1 ? ` · [1/2] 切換武器` : "";
        const topKmh = Math.round((meta?.maxSpeedMps || 20) * 3.6);
        deps.showToast?.(
          meta?.isHeli
            ? `已登機駕駛 ${meta.name}（極速 ${topKmh} km/h）！[C] 座艙／第三人稱${weapHint} · Space 爬升 / Ctrl 下降`
            : `已上車駕駛 ${meta?.name || "載具"}（極速 ${topKmh} km/h · ${meta?.driveLabel || "裝甲"}）！W/S 油門煞車 · A/D 轉向 · Space 手煞 · [C] 視角`,
          3400
        );
        deps.updateHudDom?.();
        deps.syncSelf?.(true);
      } else if (b.type === "taxi") {
        releasePcPointerLock();
        deps.openTaxiMapPicker?.();
      }
    }
    return;
  }

  // 車載砲管後座平滑回復
  if (st.pcVehicleRecoil > 0.001) {
    st.pcVehicleRecoil = Math.max(0, st.pcVehicleRecoil - safeDt * 4.5);
  }

  if (now < (st.deadUntil || 0) || isUiOverlayBlocked()) {
    st.pcVehicleVelMps = 0;
    st.pcVehicleVelRightMps = 0;
    st.pcVehicleVertVelMps = 0;
    st.speedKmh = 0;
    st.moveState = "idle";
    if (isUiOverlayBlocked() && pointerLocked) releasePcPointerLock();
    return;
  }

  // 鍵盤左右箭頭輔助微調視角
  if (keysDown.has("ArrowLeft")) st.heading = normDeg((st.heading || 0) - 95 * safeDt);
  if (keysDown.has("ArrowRight")) st.heading = normDeg((st.heading || 0) + 95 * safeDt);
  if (keysDown.has("ArrowUp")) st.pitch = clamp((st.pitch || 0) + 65 * safeDt, -75, 75);
  if (keysDown.has("ArrowDown")) st.pitch = clamp((st.pitch || 0) - 65 * safeDt, -75, 75);

  let fwd = 0;
  let right = 0;
  if (keysDown.has("KeyW")) fwd += 1;
  if (keysDown.has("KeyS")) fwd -= 1;
  if (keysDown.has("KeyD")) right += 1;
  if (keysDown.has("KeyA")) right -= 1;

  const veh = st.pcVehicleKind ? getPcVehicleMeta(st.pcVehicleKind) : null;
  const isHeli = Boolean(veh?.isHeli);
  const shiftHeld = keysDown.has("ShiftLeft") || keysDown.has("ShiftRight");
  const spaceHeld = keysDown.has("Space");
  const descendHeld = keysDown.has("ControlLeft") || keysDown.has("ControlRight") || keysDown.has("KeyX");

  // ── 載具真實物理駕駛系統（區分高空旋翼／輪式慣性轉向／履帶原地轉向與獨立極速）──
  if (veh && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
    st.stamina = Math.min(100, Number(st.stamina ?? 100) + STAMINA_REGEN_IDLE_PER_SEC * safeDt);
    st.vehicleShieldOn = false;

    let northM = 0;
    let eastM = 0;
    let actualSpeedMps = 0;

    if (isHeli) {
      // 1) 武裝直升機：空氣動力慣性飛行（前後俯仰推力、左右橫移傾側、Space/Ctrl 平滑升降）
      const climbInput = (spaceHeld ? 1 : 0) - (descendHeld ? 1 : 0);
      const targetVert = climbInput * (veh.climbMps || HELI_CLIMB_MPS);
      const vLerp = Math.min(1, safeDt * (climbInput !== 0 ? 4.8 : 3.6));
      st.pcVehicleVertVelMps = (Number(st.pcVehicleVertVelMps) || 0) + (targetVert - (Number(st.pcVehicleVertVelMps) || 0)) * vLerp;
      if (Math.abs(st.pcVehicleVertVelMps) < 0.04 && climbInput === 0) st.pcVehicleVertVelMps = 0;
      const nextAlt = clamp((Number(st.altitudeM) || 0) + st.pcVehicleVertVelMps * safeDt, 0, HELI_MAX_ALT_M);
      if ((nextAlt <= 0 && st.pcVehicleVertVelMps < 0) || (nextAlt >= HELI_MAX_ALT_M && st.pcVehicleVertVelMps > 0)) {
        st.pcVehicleVertVelMps = 0;
      }
      st.altitudeM = nextAlt;

      // 機身偏航平滑對齊準心方向
      const curHull = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
      const yawErr = diffDeg(st.heading || 0, curHull);
      st.pcVehicleHullHeading = normDeg(curHull + yawErr * Math.min(1, safeDt * 6.5));

      const topFwd = Math.min(PC_MAX_SPEED_CLAMP_MPS, veh.maxSpeedMps * (shiftHeld ? 1.0 : 0.86));
      const topRev = topFwd * 0.45;
      const topStrafe = veh.strafeMps || 22.0;
      const accel = veh.accelMps2 || 16.5;
      const drag = veh.dragMps2 || 5.2;

      let vF = Number(st.pcVehicleVelMps || 0);
      let vR = Number(st.pcVehicleVelRightMps || 0);
      const grounded = (st.altitudeM || 0) < 0.8;

      if (grounded) {
        // 貼地未起飛時水平滑行大幅受限，鼓勵按 Space 起飛
        vF *= Math.max(0, 1 - safeDt * 6.5);
        vR *= Math.max(0, 1 - safeDt * 6.5);
        if (fwd > 0) vF = Math.min(5.0, vF + 6.0 * safeDt);
      } else {
        if (fwd > 0) {
          vF = Math.min(topFwd, vF + accel * safeDt);
        } else if (fwd < 0) {
          vF = Math.max(-topRev, vF - (vF > 0 ? (veh.brakeMps2 || 18) : accel * 0.8) * safeDt);
        } else {
          const dec = drag * safeDt;
          vF = Math.abs(vF) <= dec ? 0 : (vF - Math.sign(vF) * dec);
        }

        if (right !== 0) {
          vR = clamp(vR + right * accel * 0.85 * safeDt, -topStrafe, topStrafe);
        } else {
          const decR = (drag * 1.35) * safeDt;
          vR = Math.abs(vR) <= decR ? 0 : (vR - Math.sign(vR) * decR);
        }
      }

      st.pcVehicleVelMps = vF;
      st.pcVehicleVelRightMps = vR;

      // 旋翼姿態傾角（前進機頭下壓、煞車抬頭、左右橫移／轉向側傾）
      const targetPitchTilt = grounded ? 0 : clamp(-vF / Math.max(10, topFwd) * 0.24, -0.24, 0.16);
      const targetRollTilt = grounded ? 0 : clamp((-vR / Math.max(8, topStrafe) * 0.28) + clamp(-yawErr * 0.004, -0.14, 0.14), -0.32, 0.32);
      st.pcVehiclePitchTilt = (Number(st.pcVehiclePitchTilt) || 0) + (targetPitchTilt - (Number(st.pcVehiclePitchTilt) || 0)) * Math.min(1, safeDt * 5.5);
      st.pcVehicleRollTilt = (Number(st.pcVehicleRollTilt) || 0) + (targetRollTilt - (Number(st.pcVehicleRollTilt) || 0)) * Math.min(1, safeDt * 5.5);

      const hRad = (st.pcVehicleHullHeading * Math.PI) / 180;
      northM = (vF * Math.cos(hRad) - vR * Math.sin(hRad)) * safeDt;
      eastM = (vF * Math.sin(hRad) + vR * Math.cos(hRad)) * safeDt;
      actualSpeedMps = Math.hypot(vF, vR);
    } else {
      // 2) 地面載具（輪式車輛：慣性油門＋煞車倒車＋Space手煞＋車速連動轉向；履帶戰車：重甲慣性＋原地迴轉＋砲塔獨立穩定；橋梁平滑上橋）
      const bridgeRes = getBridgeDeckElevationAt(st.lat, st.lng, st.altitudeM || 0);
      const targetGroundY = bridgeRes.onBridge ? bridgeRes.deckY : 0;
      const curAlt = Number(st.altitudeM || 0);
      if (Math.abs(curAlt - targetGroundY) > 0.02) {
        const rate = bridgeRes.onBridge ? 22 : 18;
        st.altitudeM = curAlt + clamp(targetGroundY - curAlt, -rate * safeDt, rate * safeDt);
      } else {
        st.altitudeM = targetGroundY;
      }
      const isTracked = veh.driveType === "tracked";
      const topFwd = Math.min(PC_MAX_SPEED_CLAMP_MPS, veh.maxSpeedMps * (shiftHeld ? 1.08 : 1.0));
      const topRev = veh.reverseMps || 7.5;
      const accel = veh.accelMps2 || 10.0;
      const brake = veh.brakeMps2 || 20.0;
      const drag = veh.dragMps2 || 5.2;

      let vF = Number(st.pcVehicleVelMps || 0);
      let accelFeel = 0;

      if (spaceHeld) {
        // Space 手煞車急停
        const hbDec = brake * 1.45 * safeDt;
        vF = Math.abs(vF) <= hbDec ? 0 : (vF - Math.sign(vF) * hbDec);
        accelFeel = vF !== 0 ? -Math.sign(vF) * 0.85 : 0;
      } else if (fwd > 0) {
        if (vF < -0.2) {
          vF = Math.min(0, vF + brake * safeDt);
          accelFeel = 0.65;
        } else {
          // 接近極速時加速力道漸減，呈現真實排氣量加速曲線
          const speedRatio = clamp(vF / Math.max(1, topFwd), 0, 1);
          const effAccel = accel * (1.12 - speedRatio * 0.55);
          vF = Math.min(topFwd, vF + effAccel * safeDt);
          accelFeel = (1 - speedRatio * 0.6) * 0.75;
        }
      } else if (fwd < 0) {
        if (vF > 0.2) {
          vF = Math.max(0, vF - brake * safeDt);
          accelFeel = -0.9;
        } else {
          vF = Math.max(-topRev, vF - accel * 0.65 * safeDt);
          accelFeel = -0.4;
        }
      } else {
        // 放開油門自然滑行減速
        const coastDec = (drag + Math.abs(vF) * 0.08) * safeDt;
        vF = Math.abs(vF) <= coastDec ? 0 : (vF - Math.sign(vF) * coastDec);
      }

      st.pcVehicleVelMps = vF;
      st.pcVehicleVelRightMps = 0;

      // 方向盤／履帶轉向
      const targetSteer = right;
      st.pcVehicleSteerAngle = (Number(st.pcVehicleSteerAngle) || 0) + (targetSteer - (Number(st.pcVehicleSteerAngle) || 0)) * Math.min(1, safeDt * 11);
      const steer = st.pcVehicleSteerAngle;
      const curHull = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
      let hullTurnDelta = 0;

      if (Math.abs(steer) > 0.01) {
        const turnRate = veh.turnDegPerSec || 75;
        if (isTracked) {
          // 履帶車：支援原地 360° 中心迴轉；高速行進時轉向略收斂防失控
          const speedFactor = 1.0 - clamp(Math.abs(vF) / Math.max(1, topFwd), 0, 1) * 0.28;
          const dirSign = vF < -0.5 ? -1 : 1;
          hullTurnDelta = steer * turnRate * speedFactor * dirSign * safeDt;
        } else {
          // 輪式車：需車速帶動轉向，倒車轉向反轉；高速自然收斂增加穩定度（低速亦保留最小微調以免卡死）
          const absV = Math.abs(vF);
          if (absV > 0.25) {
            const lowRamp = clamp(absV / 4.2, 0.25, 1.0);
            const highDamp = 1.0 - clamp(absV / Math.max(1, topFwd), 0, 1) * 0.36;
            const dirSign = vF < 0 ? -1 : 1;
            hullTurnDelta = steer * turnRate * lowRamp * highDamp * dirSign * safeDt;
          }
        }
      }

      st.pcVehicleHullHeading = normDeg(curHull + hullTurnDelta);
      // 輪式載具轉彎時視角輕柔跟隨車頭（55%），保留滑鼠隨時 360° 自由環顧／瞄準；履帶戰車維持砲塔完全穩定鎖定目標
      if (!isTracked && Math.abs(hullTurnDelta) > 0.001) {
        st.heading = normDeg((st.heading || 0) + hullTurnDelta * 0.55);
      }

      // 車身避震俯仰（加速仰頭、煞車點頭）與過彎側傾
      const speedNorm = clamp(Math.abs(vF) / Math.max(1, topFwd), 0, 1);
      const targetPitchTilt = clamp(accelFeel * (isTracked ? 0.032 : 0.045), -0.055, 0.055);
      const targetRollTilt = clamp(-steer * speedNorm * (isTracked ? 0.03 : 0.065), -0.075, 0.075);
      st.pcVehiclePitchTilt = (Number(st.pcVehiclePitchTilt) || 0) + (targetPitchTilt - (Number(st.pcVehiclePitchTilt) || 0)) * Math.min(1, safeDt * 7.5);
      st.pcVehicleRollTilt = (Number(st.pcVehicleRollTilt) || 0) + (targetRollTilt - (Number(st.pcVehicleRollTilt) || 0)) * Math.min(1, safeDt * 7.5);

      const hRad = (st.pcVehicleHullHeading * Math.PI) / 180;
      northM = vF * Math.cos(hRad) * safeDt;
      eastM = vF * Math.sin(hRad) * safeDt;
      actualSpeedMps = Math.abs(vF);
    }

    if (Math.hypot(northM, eastM) > 0.0005) {
      const cosLat = Math.max(0.2, Math.cos((st.lat * Math.PI) / 180));
      const nextLat = st.lat + northM / METERS_PER_DEG_LAT;
      const nextLng = st.lng + eastM / (METERS_PER_DEG_LAT * cosLat);
      if (!isHeli && isBeyondOffshoreBoundary(nextLat, nextLng)) {
        st.pcVehicleVelMps *= 0.1;
        actualSpeedMps = Math.abs(st.pcVehicleVelMps);
        if (!st._offshoreWarnAt || now - st._offshoreWarnAt > 3000) {
          st._offshoreWarnAt = now;
          deps?.showToast?.("已達外海安全邊界，請折返岸邊！", 1800);
        }
      } else {
        const vehRadiusM = isHeli ? 3.2 : 2.1;
        const col = resolvePcMovementCollision(st.lat, st.lng, nextLat, nextLng, st.altitudeM || 0, vehRadiusM);
        st.lat = col.lat;
        st.lng = col.lng;
        if (col.collided) {
          if (isHeli) {
            st.pcVehicleVelMps *= 0.15;
            st.pcVehicleVelRightMps *= 0.15;
            actualSpeedMps = Math.hypot(st.pcVehicleVelMps, st.pcVehicleVelRightMps);
          } else {
            st.pcVehicleVelMps *= 0.18;
            actualSpeedMps = Math.abs(st.pcVehicleVelMps);
          }
        }
      }

      if (now - lastPosSaveMs >= 3000) {
        lastPosSaveMs = now;
        savePcLastAlivePos(st.uid, st.lat, st.lng);
      }
      if (lastWorldRefreshLat === null || Math.hypot(st.lat - lastWorldRefreshLat, st.lng - lastWorldRefreshLng) > 0.0012) {
        lastWorldRefreshLat = st.lat;
        lastWorldRefreshLng = st.lng;
        refreshNearbyBuildings?.(st.lat, st.lng, false);
        refreshNearbyParkSites?.(st.lat, st.lng, false);
        refreshLocalWeather?.(st.lat, st.lng, false);
      }
    }

    st.speedKmh = Number((actualSpeedMps * 3.6).toFixed(1));
    st.moveState = actualSpeedMps > 0.6 ? "walk" : "idle";
    st.isCrouching = false;
    st.crouchBlend = 0;
    st.isJumping = false;
    st.jumpOffsetM = 0;
    st.jumpVelMps = 0;
    st.jumpLandDip = 0;
    if (actualSpeedMps > 0.6) st.movingUntil = now + 450;
    return;
  }

  // ── 徒步移動、Ctrl 蹲下、橋梁高程平滑跟隨與 Space 跳躍物理（非載具狀態）──
  {
    const bridgeFoot = getBridgeDeckElevationAt(st.lat, st.lng, st.altitudeM || 0);
    const targetFootY = bridgeFoot.onBridge ? bridgeFoot.deckY : 0;
    const curAlt = Number(st.altitudeM || 0);
    if (Math.abs(curAlt - targetFootY) > 0.02) {
      const rate = bridgeFoot.onBridge ? 20 : 18;
      st.altitudeM = curAlt + clamp(targetFootY - curAlt, -rate * safeDt, rate * safeDt);
    } else {
      st.altitudeM = targetFootY;
    }
  }
  st.pcVehicleVelMps = 0;
  st.pcVehicleVelRightMps = 0;
  st.pcVehicleVertVelMps = 0;
  st.pcVehiclePitchTilt = 0;
  st.pcVehicleRollTilt = 0;

  // 1) 跳躍拋物線物理與落地緩衝下沉
  if (st.isJumping || (st.jumpOffsetM || 0) > 0 || (st.jumpVelMps || 0) !== 0) {
    st.jumpVelMps = Number(st.jumpVelMps || 0) - JUMP_GRAVITY_MPS2 * safeDt;
    st.jumpOffsetM = Number(st.jumpOffsetM || 0) + st.jumpVelMps * safeDt;
    if (st.jumpOffsetM <= 0) {
      st.jumpOffsetM = 0;
      st.jumpVelMps = 0;
      st.isJumping = false;
      st.jumpLandDip = 1.0;
    }
  }
  if ((st.jumpLandDip || 0) > 0.001) {
    st.jumpLandDip = Math.max(0, Number(st.jumpLandDip || 0) - safeDt * 5.2);
  } else {
    st.jumpLandDip = 0;
  }

  // 2) Ctrl 蹲姿平滑切換（空中跳躍時自動維持站姿收腿，落地再蹲）
  const ctrlHeld = keysDown.has("ControlLeft") || keysDown.has("ControlRight");
  const wantCrouch = !st.isJumping && ctrlHeld;
  st.isCrouching = wantCrouch;
  const targetCrouch = wantCrouch ? 1 : 0;
  st.crouchBlend = Number(st.crouchBlend || 0) + (targetCrouch - Number(st.crouchBlend || 0)) * Math.min(1, safeDt * 12.5);
  if (st.crouchBlend < 0.004) st.crouchBlend = 0;
  if (st.crouchBlend > 0.996) st.crouchBlend = 1;

  const mag = Math.hypot(fwd, right);

  // 3) 徒步衝刺與跳躍體力條控制（蹲姿無法奔跑；滯空時暫停回體防止連跳）
  let canFootSprint = false;
  const exhausted = now < (st.staminaExhaustedUntil || 0);
  if (shiftHeld && !wantCrouch && !st.isJumping && mag > 0.01 && !exhausted && (st.stamina ?? 100) > 1 && !st.ironSightActive && (st.scopeIdx || 0) === 0) {
    canFootSprint = true;
    if (!st.devTestMode) {
      st.stamina = Math.max(0, Number(st.stamina ?? 100) - STAMINA_DRAIN_PER_SEC * safeDt);
      if (st.stamina <= 0) {
        st.staminaExhaustedUntil = now + STAMINA_EXHAUST_LOCK_MS;
        canFootSprint = false;
      }
    }
  } else if (!st.isJumping) {
    const regen = mag > 0.01 && !wantCrouch ? STAMINA_REGEN_WALK_PER_SEC : STAMINA_REGEN_IDLE_PER_SEC;
    st.stamina = Math.min(100, Number(st.stamina ?? 100) + regen * safeDt);
  }

  const footSpeed = wantCrouch
    ? PC_FOOT_CROUCH_MPS
    : (canFootSprint ? PC_FOOT_SPRINT_MPS : PC_FOOT_WALK_MPS);

  if (mag > 0.01 && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
    const nf = fwd / mag;
    const nr = right / mag;
    const hRad = ((st.heading || 0) * Math.PI) / 180;
    const northM = (nf * Math.cos(hRad) - nr * Math.sin(hRad)) * footSpeed * safeDt;
    const eastM = (nf * Math.sin(hRad) + nr * Math.cos(hRad)) * footSpeed * safeDt;

    const cosLat = Math.max(0.2, Math.cos((st.lat * Math.PI) / 180));
    const nextLat = st.lat + northM / METERS_PER_DEG_LAT;
    const nextLng = st.lng + eastM / (METERS_PER_DEG_LAT * cosLat);

    if (isBeyondOffshoreBoundary(nextLat, nextLng)) {
      if (!st._offshoreWarnAt || now - st._offshoreWarnAt > 3000) {
        st._offshoreWarnAt = now;
        deps?.showToast?.("已達外海 100m 安全邊界，請游回岸邊！", 1800);
      }
    } else {
      const col = resolvePcMovementCollision(st.lat, st.lng, nextLat, nextLng, st.altitudeM || 0, 0.75);
      st.lat = col.lat;
      st.lng = col.lng;
    }
    st.speedKmh = Number((footSpeed * 3.6).toFixed(1));
    st.moveState = st.isJumping ? "jump" : (wantCrouch ? "crouch_walk" : (canFootSprint ? "run" : "walk"));
    st.movingUntil = now + 450;
    st.vehicleShieldOn = false;

    if (now - lastPosSaveMs >= 3000) {
      lastPosSaveMs = now;
      savePcLastAlivePos(st.uid, st.lat, st.lng);
    }

    if (lastWorldRefreshLat === null || Math.hypot(st.lat - lastWorldRefreshLat, st.lng - lastWorldRefreshLng) > 0.0012) {
      lastWorldRefreshLat = st.lat;
      lastWorldRefreshLng = st.lng;
      refreshNearbyBuildings?.(st.lat, st.lng, false);
      refreshNearbyParkSites?.(st.lat, st.lng, false);
      refreshLocalWeather?.(st.lat, st.lng, false);
    }
  } else {
    st.speedKmh = 0;
    st.moveState = st.isJumping ? "jump" : (wantCrouch ? "crouch" : "idle");
    st.vehicleShieldOn = false;
  }
}

export function callOrTogglePcVehicle(kind) {
  const st = deps?.getState?.();
  if (!st || !deps) return false;
  const now = deps.now ? deps.now() : Date.now();

  if (st.platform !== "pc") {
    deps.showToast?.("載具駕駛僅支援 PC 虛擬街道模擬模式！", 2000);
    return false;
  }
  if (st.inIndoorCqb) {
    deps.showToast?.("室內近戰模式無法呼叫載具！", 2000);
    return false;
  }
  if (st.customRoomId) {
    deps.showToast?.("自訂對戰房內禁止呼叫 PC 載具！", 2000);
    return false;
  }

  // 收起／下車
  if (!kind || st.pcVehicleKind === kind) {
    if (st.pcVehicleKind) {
      return dismountPcVehicle(kind === "__stow__");
    }
    if (st.pcParkedVehicle) {
      const prevName = st.pcParkedVehicle.name || "載具";
      st.pcParkedVehicle = null;
      deps.playTone?.("ok");
      deps.showToast?.(`已收回停放於路邊的 ${prevName}`, 1800);
      renderPcVehicleModal();
      deps.updateHudDom?.();
      return true;
    }
    return false;
  }

  if (st.pcVehicleKind) {
    deps.showToast?.("請先按 [F] 下車或收起目前載具再呼叫其他載具！", 2000);
    return false;
  }

  const meta = getPcVehicleMeta(kind);
  if (!meta) return false;
  if (!Array.isArray(st.ownedPcVehicles)) st.ownedPcVehicles = [];
  if (!st.devTestMode && !st.ownedPcVehicles.includes(kind)) {
    deps.showToast?.(`尚未解鎖 ${meta.name}，請先至「榮譽積分商店」購買永久解鎖！`, 2200);
    return false;
  }

  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  const cdEnd = Number(st.pcVehicleCdUntil[kind] || 0);
  if (!st.devTestMode && now < cdEnd) {
    deps.showToast?.(`${meta.name} 整修冷卻中（剩餘 ${fmtMMSS(cdEnd - now)}）`, 2000);
    return false;
  }

  if (!st.devTestMode && (st.coins || 0) < meta.callCoins) {
    deps.showToast?.(`呼叫 ${meta.name} 需要 ${meta.callCoins} 戰爭信用（目前 ${st.coins || 0}）`, 2000);
    return false;
  }

  if (!st.devTestMode) {
    st.coins = Math.max(0, (st.coins || 0) - meta.callCoins);
  }

  // 修正參數順序：offsetLatLng(lat, lng, distM, bearDeg) 召喚載具至前方路邊並自動貼齊道路；直升機自 38m 高空盤旋降落
  const head = Number(st.heading || 0);
  const isHeliCall = Boolean(meta.isHeli);
  const rawTarget = offsetLatLng(st.lat, st.lng, isHeliCall ? 10.5 : 8.5, normDeg(head + 16));
  const snappedTarget = snapToNearestRoadOutsideBuildings(rawTarget.lat, rawTarget.lng, 32);
  const targetPt = snappedTarget?.snapped ? snappedTarget : rawTarget;
  const startPt = offsetLatLng(targetPt.lat, targetPt.lng, isHeliCall ? 34 : 22, normDeg(head + (isHeliCall ? -18 : 24)));
  const arriveHead = bearingDeg(startPt.lat, startPt.lng, targetPt.lat, targetPt.lng);

  st.pcParkedVehicle = {
    kind: meta.kind,
    name: meta.name,
    lat: startPt.lat,
    lng: startPt.lng,
    startLat: startPt.lat,
    startLng: startPt.lng,
    targetLat: targetPt.lat,
    targetLng: targetPt.lng,
    heading: arriveHead,
    startAltM: isHeliCall ? 38 : 0,
    altitudeM: isHeliCall ? 38 : 0,
    hp: meta.hp,
    maxHp: meta.hp,
    armor: meta.armor,
    maxArmor: meta.armor,
    calledAt: now,
    arriveEndAt: now + (isHeliCall ? 2600 : 1350),
  };

  deps.captureAcLedger?.();
  deps.playTone?.("ok");
  deps.showToast?.(
    isHeliCall
      ? `已呼叫「${meta.name}」自高空盤旋降落！請抬頭目視降落後走近按 [F] 登機`
      : `已呼叫「${meta.name}」駛往路邊停靠！請走近按 [F] 上車（上車後按 [C] 切換第三人稱）`,
    3200
  );
  deps.closeAllModals?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return true;
}

export function onPcVehicleDestroyed() {
  const st = deps?.getState?.();
  if (!st || !st.pcVehicleKind) return;
  const meta = getPcVehicleMeta(st.pcVehicleKind);
  const now = deps?.now ? deps.now() : Date.now();
  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  if (meta) st.pcVehicleCdUntil[meta.kind] = now + meta.cdMs;
  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.pcVehicleVelMps = 0;
  st.pcVehicleVelRightMps = 0;
  st.pcVehicleVertVelMps = 0;
  st.pcVehicleSteerAngle = 0;
  st.pcVehiclePitchTilt = 0;
  st.pcVehicleRollTilt = 0;
  st.speedKmh = 0;
  st.altitudeM = 0;
  st.pcCamMode = "first";
  deps?.showToast?.(`${meta?.name || "載具"} 已被擊毀！進入整修冷卻。`, 2400);
  deps?.syncSelf?.(true);
}

export function openPcVehicleModal() {
  const modal = $("modal-pc-vehicle");
  if (!modal) return;
  renderPcVehicleModal();
}

export function renderPcVehicleModal() {
  const body = $("pc-vehicle-body");
  const st = deps?.getState?.();
  if (!body || !st) return;
  const now = deps?.now ? deps.now() : Date.now();
  const owned = Array.isArray(st.ownedPcVehicles) ? st.ownedPcVehicles : [];

  const activeMeta = st.pcVehicleKind ? getPcVehicleMeta(st.pcVehicleKind) : null;
  const parked = st.pcParkedVehicle;
  let statusTxt = "徒步狀態";
  if (activeMeta) {
    statusTxt = `駕駛中：${activeMeta.name}（${st.pcCamMode === "third" ? "第三人稱" : "車內座艙"}）`;
  } else if (parked) {
    const pd = distMeters(st.lat, st.lng, parked.lat, parked.lng);
    statusTxt = `路邊待命：${parked.name}（距離 ${pd.toFixed(1)}m · 走近按 F 上車）`;
  }

  let topActions = `<button type="button" class="btn-secondary" id="btn-pc-veh-go-shop">前往積分商店解鎖</button>`;
  if (activeMeta) {
    topActions = `
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="btn-secondary" id="btn-pc-veh-cam">切換視角 [C]</button>
        <button type="button" class="btn-secondary" id="btn-pc-veh-dismount">下車停路邊 [F]</button>
        <button type="button" class="btn-danger" id="btn-pc-veh-stow">收起回車庫</button>
      </div>
    `;
  } else if (parked) {
    topActions = `<button type="button" class="btn-secondary" id="btn-pc-veh-stow">收回停放載具</button>`;
  }

  let html = `
    <div class="coin-banner" style="margin-bottom:8px;">
      <div>
        <div class="muted">目前載具狀態 · 戰爭信用 ${st.devTestMode ? "∞" : (st.coins || 0)}</div>
        <div class="coin-balance">${pxIconHtml(activeMeta ? activeMeta.icon : "pc", 16)} <b>${escHtml(statusTxt)}</b>${activeMeta?.isHeli ? ` · 高度 ${Math.round(st.altitudeM || 0)}m` : ""}</div>
      </div>
      ${topActions}
    </div>
    <div class="muted" style="font-size:11px;margin-bottom:8px;line-height:1.5;">
      操作提示：呼叫載具將駛至路邊 → 走近按 <b>[F]</b> 登車 → <b>W/S</b> 油門煞車、<b>A/D</b> 轉向、<b>Space</b> 手煞車（直升機 <b>Space</b> 爬升 / <b>Ctrl</b> 下降）→ 按 <b>[C]</b> 切換座艙／第三人稱
    </div>
    <div class="shop-grid">
  `;

  PC_VEHICLE_CATALOG.forEach((v) => {
    const isOwned = Boolean(st.devTestMode || owned.includes(v.kind));
    const isActive = st.pcVehicleKind === v.kind;
    const isParked = parked?.kind === v.kind;
    const cdEnd = Number(st.pcVehicleCdUntil?.[v.kind] || 0);
    const onCd = !st.devTestMode && now < cdEnd;
    let btnHtml = "";
    if (!isOwned) {
      btnHtml = `<button type="button" class="btn-secondary btn-pc-veh-shop" data-kind="${v.kind}" style="font-size:11px;">需 ${v.pointsCost} 積分</button>`;
    } else if (isActive) {
      btnHtml = `<button type="button" class="btn-secondary btn-pc-veh-act" data-kind="${v.kind}" style="font-size:11px;">下車停路邊</button>`;
    } else if (isParked) {
      btnHtml = `<button type="button" class="btn-secondary btn-pc-veh-act" data-kind="__stow__" style="font-size:11px;">已停路邊(收回)</button>`;
    } else if (onCd) {
      btnHtml = `<button type="button" class="btn-secondary" disabled style="font-size:11px;">整修 ${fmtMMSS(cdEnd - now)}</button>`;
    } else {
      btnHtml = `<button type="button" class="btn-primary btn-pc-veh-act" data-kind="${v.kind}" style="font-size:11px;">呼叫到路邊 (${v.callCoins} 幣)</button>`;
    }

    html += `
      <div class="shop-card">
        <div class="shop-card-top">
          <span class="shop-card-name">${pxIconHtml(v.icon, 16)} ${escHtml(v.name)}</span>
          <span class="muted" style="font-size:10px;">${Math.round(v.maxSpeedMps * 3.6)} km/h · ${escHtml(v.driveLabel || "")}</span>
        </div>
        <div class="muted" style="font-size:11px;line-height:1.45;">HP ${v.hp} · 外甲 ${v.armor}<br/>${escHtml(v.desc)}</div>
        <div class="shop-card-foot">
          <span class="muted" style="font-size:10px;">${isOwned ? "已永久解鎖" : `${v.pointsCost} 榮譽積分`}</span>
          ${btnHtml}
        </div>
      </div>
    `;
  });
  html += `</div>`;
  body.innerHTML = html;

  $("btn-pc-veh-cam")?.addEventListener("click", () => { togglePcCameraMode(); renderPcVehicleModal(); });
  $("btn-pc-veh-dismount")?.addEventListener("click", () => dismountPcVehicle(false));
  $("btn-pc-veh-stow")?.addEventListener("click", () => {
    if (st.pcVehicleKind) dismountPcVehicle(true);
    else callOrTogglePcVehicle("");
  });
  $("btn-pc-veh-go-shop")?.addEventListener("click", () => {
    deps.closeAllModals?.();
    deps.openShopPtsTab?.();
  });
  body.querySelectorAll(".btn-pc-veh-shop").forEach((btn) => {
    btn.addEventListener("click", () => {
      deps.closeAllModals?.();
      deps.openShopPtsTab?.();
    });
  });
  body.querySelectorAll(".btn-pc-veh-act").forEach((btn) => {
    btn.addEventListener("click", () => callOrTogglePcVehicle(btn.dataset.kind || ""));
  });
}

// ── PC 首次部署／死亡復活：Leaflet 自由選擇降落地點地圖彈窗 ──
export function openPcSpawnMapModal({ title = "選擇 PC 部署降落地點", subtitle = "點擊地圖上任意位置選擇降落點（未死亡前登出將保留於原處）", initialLat = 25.0478, initialLng = 121.5170, onConfirm = null } = {}) {
  releasePcPointerLock();
  spawnPickerCallback = onConfirm;
  spawnPickerPos = {
    lat: Number.isFinite(initialLat) ? initialLat : 25.0478,
    lng: Number.isFinite(initialLng) ? initialLng : 121.5170,
  };

  const titleEl = $("pc-spawn-map-title");
  const subEl = $("pc-spawn-map-sub");
  const presetsEl = $("pc-spawn-presets");
  const coordEl = $("pc-spawn-coord");
  if (titleEl) titleEl.textContent = title;
  if (subEl) subEl.textContent = subtitle;
  if (coordEl) coordEl.textContent = `已選座標：${spawnPickerPos.lat.toFixed(5)}, ${spawnPickerPos.lng.toFixed(5)}`;

  if (presetsEl) {
    presetsEl.innerHTML = PC_SPAWN_PRESETS.map((p, idx) =>
      `<button type="button" class="btn-mini js-pc-spawn-preset" data-idx="${idx}">${escHtml(p.name)}</button>`
    ).join("");
    presetsEl.querySelectorAll(".js-pc-spawn-preset").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = PC_SPAWN_PRESETS[Number(btn.dataset.idx)];
        if (!p) return;
        setSpawnPickerPoint(p.lat, p.lng, true);
      });
    });
  }

  deps?.openModal?.("modal-pc-spawn-map");

  const confirmBtn = $("btn-pc-spawn-confirm");
  if (confirmBtn) {
    const cloned = confirmBtn.cloneNode(true);
    confirmBtn.parentNode?.replaceChild(cloned, confirmBtn);
    cloned.addEventListener("click", () => {
      if (!spawnPickerPos) return;
      const chosen = { ...spawnPickerPos };
      const cb = spawnPickerCallback;
      spawnPickerCallback = null;
      deps?.closeAllModals?.();
      if (typeof cb === "function") cb(chosen);
    });
  }

  setTimeout(() => {
    const mapDiv = $("pc-spawn-leaflet");
    if (!mapDiv || typeof window.L === "undefined") return;
    if (!spawnPickerMap) {
      spawnPickerMap = window.L.map(mapDiv, { zoomControl: true }).setView([spawnPickerPos.lat, spawnPickerPos.lng], 13);
      window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19,
      }).addTo(spawnPickerMap);
      spawnPickerMap.on("click", (e) => {
        if (e?.latlng) setSpawnPickerPoint(e.latlng.lat, e.latlng.lng, false);
      });
    } else {
      spawnPickerMap.invalidateSize();
      spawnPickerMap.setView([spawnPickerPos.lat, spawnPickerPos.lng], 13);
    }
    setTimeout(() => { try { spawnPickerMap?.invalidateSize(); } catch (_) {} }, 220);
    setSpawnPickerPoint(spawnPickerPos.lat, spawnPickerPos.lng, false);
  }, 80);
}

function setSpawnPickerPoint(lat, lng, pan = false) {
  spawnPickerPos = { lat: Number(lat), lng: Number(lng) };
  const coordEl = $("pc-spawn-coord");
  if (coordEl) coordEl.textContent = `已選座標：${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  if (spawnPickerMap && typeof window.L !== "undefined") {
    if (!spawnPickerMarker) {
      spawnPickerMarker = window.L.circleMarker([lat, lng], {
        radius: 9, color: "#2ef2b8", fillColor: "#38bdf8", fillOpacity: 0.85, weight: 2.5,
      }).addTo(spawnPickerMap);
    } else {
      spawnPickerMarker.setLatLng([lat, lng]);
    }
    if (pan) spawnPickerMap.setView([lat, lng], Math.max(13, spawnPickerMap.getZoom()));
  }
}
