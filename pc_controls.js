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
  resolvePcMovementCollision, getBridgeDeckElevationAt, getWaterSurfaceInfoAt, isBeyondOffshoreBoundary,
  isPointInsidePcBuilding3D, pushOutOfPcBuildings3D, raycastBuilding3DHit,
} from "./pc_world_3d.js?v=12.0";
import {
  refreshNearbyBuildings, snapToNearestRoadOutsideBuildings, getCachedRoads, isPointInsideAnyBuilding,
} from "./buildings.js?v=12.0";
import { refreshNearbyParkSites, canSpawnVehicleInDungeon } from "./dungeon.js?v=12.0";
import { resolvePcInteriorMovement, floorToRelElevationM } from "./pc_interiors_3d.js?v=12.0";
import { refreshLocalWeather } from "./weather_sky.js?v=12.0";
import { ensureQuickSupplies } from "./bag_ui.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const PC_FOOT_WALK_MPS = 4.8;
const PC_FOOT_CROUCH_MPS = 2.85;
const PC_FOOT_SPRINT_MPS = 8.4;
const PC_SWIM_BASE_MPS = 3.35;
const PC_SWIM_FAST_MULT = 1.56;
const PC_MAX_SPEED_CLAMP_MPS = 45.0; // 162 km/h 上限（容納武裝直升機 145 km/h）
const HELI_CLIMB_MPS = 16.5;
const JUMP_STAMINA_COST = 18;
const JUMP_LAUNCH_MPS = 5.6;
const JUMP_GRAVITY_MPS2 = 16.0;
const STAMINA_DRAIN_PER_SEC = 22;
const STAMINA_REGEN_IDLE_PER_SEC = 18;
const STAMINA_REGEN_WALK_PER_SEC = 10;
const STAMINA_REGEN_SWIM_SLOW = 9;
const STAMINA_REGEN_SWIM_TREAD = 17;
const STAMINA_EXHAUST_LOCK_MS = 2600;
const OXYGEN_DRAIN_PER_SEC = 2.5; // 閉氣 40 秒
const OXYGEN_RECOVER_PER_SEC = 28;
const OXYGEN_SUFFOCATE_DPS = 9;
const PC_LAST_POS_PREFIX = "ar_pc_last_pos_v12_";

export const HELI_MAX_ALT_M = 58;
export const PLATFORM_MODE_KEY = "ar_platform_mode_v12";
export const VEHICLE_BOARD_RANGE_M = 7.5;
export const PC_UI_SCALE_KEY = "ar_pc_ui_scale_v12";
export const PC_SHOW_TOUCH_KEY = "ar_pc_show_touch_v12";
export const PC_LEAN_MODE_KEY = "ar_pc_lean_mode_v12_hold";

export function applyPcUiPreferences() {
  if (typeof document === "undefined") return;
  let scale = 1.5;
  let showTouch = false;
  let leanMode = "hold";
  try {
    const rawScale = Number(localStorage.getItem(PC_UI_SCALE_KEY));
    if (Number.isFinite(rawScale) && rawScale >= 1.0 && rawScale <= 1.75) scale = rawScale;
    showTouch = localStorage.getItem(PC_SHOW_TOUCH_KEY) === "1";
    leanMode = localStorage.getItem(PC_LEAN_MODE_KEY) === "toggle" ? "toggle" : "hold";
  } catch (_) {}
  document.body.style.setProperty("--pc-ui-scale", String(scale));
  document.body.classList.toggle("pc-show-touch", showTouch);
  const selScale = $("sel-pc-ui-scale");
  if (selScale) selScale.value = String(scale);
  const chkTouch = $("chk-pc-touch-btns");
  if (chkTouch) chkTouch.checked = showTouch;
  const selLean = $("sel-pc-lean-mode");
  if (selLean) selLean.value = leanMode;
}

// ── PC 載具武裝配置、彈藥重劃分（762 機槍 / autocannon 機砲 / rockets 火箭與主砲）與雙火控 ──
export const PC_VEHICLE_WEAPONS = {
  motorcycle: [],
  car: [],
  tank: [
    { id: "tank_cannon", name: "120mm 主砲", type: "tank_shell", ammoKey: "rockets", ammoLabel: "火箭彈", hardpoint: "main_barrel", seat: 2, mag: 1, reloadMs: 3200, dmg: 245, blastM: 9.5, rpm: 24, range: 650, spread: 0.40, recoil: 1.0, auto: false },
    { id: "tank_coax", name: "同軸機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "coax_port", seat: 2, coax: true, mag: 60, reloadMs: 2500, dmg: 24, rpm: 620, range: 400, spread: 1.15, recoil: 0.20, auto: true },
    { id: "tank_roof_mg", name: "車頂機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "roof_mg", seat: 5, mag: 60, reloadMs: 2700, dmg: 26, rpm: 520, range: 380, spread: 1.35, recoil: 0.25, auto: true },
  ],
  ifv: [
    { id: "ifv_autocannon", name: "30mm 主機砲", type: "autocannon", ammoKey: "autocannon", ammoLabel: "機砲彈藥", hardpoint: "main_barrel", seat: 2, mag: 30, reloadMs: 2500, dmg: 42, rpm: 320, range: 480, spread: 1.02, recoil: 0.42, auto: true },
    { id: "ifv_missile", name: "反甲火箭彈", type: "rocket_missile", ammoKey: "rockets", ammoLabel: "火箭彈", hardpoint: "side_pod", seat: 2, mag: 2, reloadMs: 3400, dmg: 215, blastM: 8.5, rpm: 40, range: 600, spread: 0.50, recoil: 0.85, auto: false },
    { id: "ifv_coax", name: "同軸機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "coax_port", seat: 2, coax: true, mag: 60, reloadMs: 2400, dmg: 23, rpm: 620, range: 380, spread: 1.15, recoil: 0.18, auto: true },
    { id: "ifv_roof_mg", name: "車頂機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "roof_mg", seat: 5, mag: 60, reloadMs: 2600, dmg: 25, rpm: 520, range: 360, spread: 1.35, recoil: 0.24, auto: true },
  ],
  apc: [
    { id: "apc_autocannon", name: "20mm 主機砲", type: "autocannon", ammoKey: "autocannon", ammoLabel: "機砲彈藥", hardpoint: "main_barrel", seat: 2, mag: 45, reloadMs: 2600, dmg: 34, rpm: 420, range: 440, spread: 1.15, recoil: 0.34, auto: true },
    { id: "apc_coax", name: "同軸機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "coax_port", seat: 2, coax: true, mag: 60, reloadMs: 2400, dmg: 23, rpm: 600, range: 380, spread: 1.18, recoil: 0.18, auto: true },
    { id: "apc_roof_mg", name: "車頂機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "roof_mg", seat: 5, mag: 60, reloadMs: 2600, dmg: 25, rpm: 520, range: 360, spread: 1.35, recoil: 0.24, auto: true },
  ],
  ugv: [
    { id: "ugv_autocannon", name: "遙控機砲", type: "autocannon", ammoKey: "autocannon", ammoLabel: "機砲彈藥", hardpoint: "main_barrel", seat: 1, mag: 50, reloadMs: 2400, dmg: 30, rpm: 440, range: 400, spread: 1.22, recoil: 0.30, auto: true },
  ],
  humvee: [
    { id: "humvee_hmg", name: "車頂重機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "roof_mg", seat: 2, mag: 60, reloadMs: 2800, dmg: 26, rpm: 480, range: 380, spread: 1.35, recoil: 0.28, auto: true },
  ],
  pickup: [
    { id: "pickup_hmg", name: "貨斗重機槍", type: "bullet", ammoKey: "762", ammoLabel: "機槍彈藥", hardpoint: "bed_mg", seat: 2, mag: 50, reloadMs: 2600, dmg: 24, rpm: 500, range: 350, spread: 1.45, recoil: 0.26, auto: true },
  ],
  heli: [
    { id: "heli_rockets", name: "4連裝外掛火箭彈", type: "rocket_missile", ammoKey: "rockets", ammoLabel: "火箭彈", hardpoint: "wing_pod", seat: 1, mag: 4, reloadMs: 3600, dmg: 205, blastM: 8.8, rpm: 100, range: 620, spread: 0.65, recoil: 0.78, auto: false },
    { id: "heli_chaingun", name: "30mm 機鼻機砲", type: "autocannon", ammoKey: "autocannon", ammoLabel: "機砲彈藥", hardpoint: "nose_gun", seat: 2, mag: 50, reloadMs: 2800, dmg: 36, rpm: 450, range: 540, spread: 1.10, recoil: 0.34, auto: true },
  ],
};

// ── 砲塔轉速、俯仰角與穩定器參數表（§2.3.2 & §2.3.3） ──
const PC_TURRET_SPECS = {
  tank:   { yawRate: 26, pitchRate: 10, minPitch: -8,  maxPitch: 20, stabilizer: "heavy",   hasTurret: true },
  ifv:    { yawRate: 52, pitchRate: 25, minPitch: -10, maxPitch: 50, stabilizer: "heavy",   hasTurret: true },
  apc:    { yawRate: 56, pitchRate: 26, minPitch: -10, maxPitch: 50, stabilizer: "heavy",   hasTurret: true },
  ugv:    { yawRate: 68, pitchRate: 30, minPitch: -12, maxPitch: 45, stabilizer: "light",   hasTurret: true },
  humvee: { yawRate: 84, pitchRate: 45, minPitch: -15, maxPitch: 55, stabilizer: "none",    hasTurret: true },
  pickup: { yawRate: 82, pitchRate: 45, minPitch: -15, maxPitch: 55, stabilizer: "none",    hasTurret: true },
  heli:   { yawRate: 120, pitchRate: 68, minPitch: -65, maxPitch: 20, stabilizer: "heli",   hasTurret: true, maxRelYaw: 180 },
  car:    { yawRate: 140, pitchRate: 80, minPitch: -25, maxPitch: 45, stabilizer: "none",   hasTurret: false },
  motorcycle: { yawRate: 140, pitchRate: 80, minPitch: -25, maxPitch: 45, stabilizer: "none", hasTurret: false },
};

export function getPcVehicleTurretSpec(kind) {
  return PC_TURRET_SPECS[kind] || PC_TURRET_SPECS.humvee;
}

export function getPcVehicleWeapons(kind) {
  return PC_VEHICLE_WEAPONS[kind] || [];
}

export function getPcVehiclePrimaryWeapons(kind, seat = 1) {
  const list = PC_VEHICLE_WEAPONS[kind] || [];
  if (!list.length) return [];
  const s = Math.max(1, Math.round(Number(seat || 1)));
  if (kind === "heli") {
    if (s === 1) return list.filter((w) => w.id === "heli_rockets");
    if (s === 2) return list.filter((w) => w.id === "heli_chaingun");
    return [];
  }
  return list.filter((w) => !w.coax && Number(w.seat || 1) === s);
}

export function getPcVehicleCoaxWeapon(kind, seat = 1) {
  const s = Math.max(1, Math.round(Number(seat || 1)));
  const list = PC_VEHICLE_WEAPONS[kind] || [];
  return list.find((w) => w.coax && Number(w.seat || 2) === s) || null;
}

export function getActivePcVehicleWeapon(st) {
  if (!st || !st.pcVehicleKind) return null;
  const seat = Number(st.pcVehicleSeat || 1);
  const list = getPcVehiclePrimaryWeapons(st.pcVehicleKind, seat);
  if (!Array.isArray(list) || list.length === 0) return null;
  const idx = clamp(Number(st.pcVehicleWeaponIdx || 0), 0, list.length - 1);
  return list[idx] || list[0];
}

export const PC_VEHICLE_SEATS = {
  motorcycle: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: true,  allowHandWeapon: false, side: 0 },
    { seat: 2, role: "passenger",     label: "後座乘客",         exposed: true,  allowHandWeapon: true,  side: 0 },
  ],
  car: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "passenger",     label: "副駕駛乘員",       exposed: false, allowHandWeapon: true,  side: 1 },
    { seat: 3, role: "passenger",     label: "左後座乘員",       exposed: false, allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "passenger",     label: "右後座乘員",       exposed: false, allowHandWeapon: true,  side: 1 },
  ],
  pickup: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "pintle_gunner", label: "貨斗機槍手",       exposed: true,  allowHandWeapon: false, side: 0 },
    { seat: 3, role: "passenger",     label: "副駕駛乘員",       exposed: false, allowHandWeapon: true,  side: 1 },
    { seat: 4, role: "passenger",     label: "貨斗乘員",         exposed: true,  allowHandWeapon: true,  side: -1 },
  ],
  humvee: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "pintle_gunner", label: "車頂機槍手",       exposed: true,  allowHandWeapon: false, side: 0 },
    { seat: 3, role: "passenger",     label: "左後座乘員",       exposed: false, allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "passenger",     label: "右後座乘員",       exposed: false, allowHandWeapon: true,  side: 1 },
  ],
  ugv: [
    { seat: 1, role: "driver",        label: "遠端遙控操作",     exposed: false, allowHandWeapon: false, side: 0 },
  ],
  apc: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "turret_gunner", label: "主砲手（20mm）",   exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 3, role: "passenger",     label: "左後艙射擊孔",     exposed: false, allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "passenger",     label: "右後艙射擊孔",     exposed: false, allowHandWeapon: true,  side: 1 },
    { seat: 5, role: "pintle_gunner", label: "車頂機槍手",       exposed: true,  allowHandWeapon: false, side: 0 },
    { seat: 6, role: "passenger",     label: "後艙乘員",         exposed: false, allowHandWeapon: true,  side: 0 },
  ],
  ifv: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "turret_gunner", label: "主砲手（30mm）",   exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 3, role: "passenger",     label: "左後艙射擊孔",     exposed: false, allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "passenger",     label: "右後艙射擊孔",     exposed: false, allowHandWeapon: true,  side: 1 },
    { seat: 5, role: "pintle_gunner", label: "車頂機槍手",       exposed: true,  allowHandWeapon: false, side: 0 },
    { seat: 6, role: "passenger",     label: "後艙乘員",         exposed: false, allowHandWeapon: true,  side: 0 },
  ],
  tank: [
    { seat: 1, role: "driver",        label: "駕駛座",           exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "turret_gunner", label: "主砲手（120mm）",  exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 3, role: "passenger",     label: "左艙射擊位",       exposed: false, allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "passenger",     label: "右艙射擊位",       exposed: false, allowHandWeapon: true,  side: 1 },
    { seat: 5, role: "pintle_gunner", label: "車頂機槍手",       exposed: true,  allowHandWeapon: false, side: 0 },
  ],
  heli: [
    { seat: 1, role: "driver",        label: "駕駛／外掛火箭",   exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 2, role: "chin_gunner",   label: "副駕駛／30mm機砲", exposed: false, allowHandWeapon: false, side: 0 },
    { seat: 3, role: "door_gunner",   label: "左側門射手",       exposed: true,  allowHandWeapon: true,  side: -1 },
    { seat: 4, role: "door_gunner",   label: "右側門射手",       exposed: true,  allowHandWeapon: true,  side: 1 },
  ],
};

export function getPcVehicleSeatMeta(kind, seat = 1) {
  const list = PC_VEHICLE_SEATS[kind] || PC_VEHICLE_SEATS.car;
  const idx = clamp(Math.round(Number(seat || 1)) - 1, 0, list.length - 1);
  return list[idx] || list[0];
}

export function isPcOccupantPenetrable(kind) {
  return kind === "motorcycle" || kind === "car" || kind === "pickup";
}

export function getPcVehicleSeatCount(kind) {
  const list = PC_VEHICLE_SEATS[kind];
  if (Array.isArray(list) && list.length > 0) return list.length;
  const meta = getPcVehicleMeta(kind);
  return Number(meta?.seats || 2);
}

// 無車載武裝之民間載具（汽車／機車／小黃計程車）
export function isPcCivilianVehicle(kind) {
  return kind === "car" || kind === "motorcycle" || kind === "taxi";
}

// 判定目前載具座位是否使用玩家真實個人武器（例如汽機車 2~4、裝甲／皮卡／悍馬 3~4 射擊孔、直升機 3~4 側門射手）
export function isPcSeatUsingHandWeapon(st) {
  if (!st || !st.pcVehicleKind) return false;
  const sMeta = getPcVehicleSeatMeta(st.pcVehicleKind, Number(st.pcVehicleSeat || 1));
  return Boolean(sMeta?.allowHandWeapon);
}

// 嚴格判定能否上室外載具：屋內 (pcInsideBuilding) 一律禁止，且玩家與載具間不得有任何建築牆體或屋頂遮蔽
export function canBoardOutdoorVehicle(st, targetLat, targetLng, maxRangeM = VEHICLE_BOARD_RANGE_M) {
  if (!st || !Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return false;
  if (!Number.isFinite(targetLat) || !Number.isFinite(targetLng)) return false;
  if (st.pcInsideBuilding) return false;
  const d = distMeters(st.lat, st.lng, targetLat, targetLng);
  if (d > maxRangeM) return false;
  const eyeAlt = Math.max(0.2, Number(st.altitudeM || 0)) + 1.35;
  if (raycastBuilding3DHit(st.lat, st.lng, eyeAlt, targetLat, targetLng, 1.1)) return false;
  return true;
}

// 載具輕／重裝甲分級受擊倍率表（供停放空車、計程車與敵對玩家載具共用）
export function getVehicleDamageScale(kind, dmgClass = "bullet") {
  const k = String(kind || "car");
  const isLight = k === "car" || k === "taxi" || k === "motorcycle" || k === "pickup";
  const isMed = k === "humvee" || k === "heli" || k === "ugv";
  if (dmgClass === "rocket" || dmgClass === "tank_shell" || dmgClass === "explosive" || dmgClass === "fpv_drone") {
    return isLight ? 1.45 : 1.25;
  }
  if (dmgClass === "autocannon") {
    return isLight ? 1.30 : (isMed ? 0.95 : 0.78);
  }
  // 一般輕武器（步槍／衝鋒槍／手槍／狙擊槍）：輕型車全額有效傷，重型裝甲僅刮漆傷
  if (isLight) return 1.0;
  if (isMed) return 0.14;
  return 0.06;
}

// 對停放路邊的玩家載具或計程車造成傷害（起火冒煙 <= 25%、殉爆轉殘骸並於 5.5 秒後銷毀釋放顯存）
export function damagePcParkedVehicle(st, targetType, rawDmg, dmgClass = "bullet", now = Date.now()) {
  if (!st || !Number.isFinite(rawDmg) || rawDmg <= 0) return { hit: false, dmg: 0, destroyed: false };
  const target = targetType === "taxi" ? st.pcTaxi : st.pcParkedVehicle;
  if (!target || target.wrecked) return { hit: false, dmg: 0, destroyed: false };
  const kind = targetType === "taxi" ? "taxi" : String(target.kind || "car");
  if (!Number.isFinite(target.maxHp) || target.maxHp <= 0) {
    const meta = getPcVehicleMeta(kind);
    target.maxHp = Number(meta?.hp || (targetType === "taxi" ? 320 : 400));
  }
  if (!Number.isFinite(target.hp)) target.hp = target.maxHp;
  if (!Number.isFinite(target.armor)) target.armor = 0;

  const mult = getVehicleDamageScale(kind, dmgClass);
  const effDmg = Math.max(1, Math.round(rawDmg * mult));
  let rem = effDmg;
  if (target.armor > 0) {
    const absA = Math.min(target.armor, rem);
    target.armor -= absA;
    rem -= absA;
  }
  if (rem > 0) {
    target.hp = Math.max(0, target.hp - rem);
  }
  target.lastHitAt = now;

  const hpRatio = target.hp / Math.max(1, target.maxHp);
  if (target.hp > 0 && hpRatio <= 0.25 && !target.smokeWarned) {
    target.smokeWarned = true;
    deps?.showToast?.(`${target.name || (targetType === "taxi" ? "計程車" : "載具")} 起火冒黑煙，即將殉爆！`, 2000);
  }

  let destroyed = false;
  if (target.hp <= 0) {
    destroyed = true;
    target.wrecked = true;
    target.wreckRemoveAt = now + 5500;
    target.rotorRpm = 0;
    if (targetType !== "taxi" && target.kind) {
      const meta = getPcVehicleMeta(target.kind);
      if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
      st.pcVehicleCdUntil[target.kind] = now + Number(meta?.cdMs || 10 * 60 * 1000);
    }
    deps?.showToast?.(`${target.name || (targetType === "taxi" ? "台灣小黃計程車" : "載具")} 已被擊毀殉爆！`, 2200);
  }
  return { hit: true, dmg: effDmg, destroyed, hp: target.hp, maxHp: target.maxHp, armor: target.armor, lat: target.lat, lng: target.lng };
}

export function findNearbyAllyVehicle(st, maxDistM = VEHICLE_BOARD_RANGE_M) {
  if (!st || !st.partyKey || st.pcVehicleKind || st.pcPassengerDriverUid || !st.enemies || st.pcInsideBuilding) return null;
  let best = null;
  let bestD = maxDistM;
  st.enemies.forEach((ally, uid) => {
    if (!ally || !ally.online || ally.partyKey !== st.partyKey) return;
    if (!ally.pcVehicleKind || getPcVehicleSeatCount(ally.pcVehicleKind) < 2) return;
    const lat = ally.dispLat ?? ally.lat;
    const lng = ally.dispLng ?? ally.lng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (!canBoardOutdoorVehicle(st, lat, lng, bestD)) return;
    const d = distMeters(st.lat, st.lng, lat, lng);
    if (d < bestD) {
      bestD = d;
      best = { uid, codename: ally.codename || "隊友", kind: ally.pcVehicleKind, distM: d };
    }
  });
  return best;
}

export function boardAllyVehicle(st, driverUid, seat = 2) {
  if (!st || !driverUid || !st.enemies) return false;
  const driver = st.enemies.get(driverUid);
  if (!driver || !driver.pcVehicleKind) return false;
  const maxSeats = getPcVehicleSeatCount(driver.pcVehicleKind);
  if (maxSeats < 2) return false;
  const targetSeat = clamp(Math.round(Number(seat || 2)), 2, maxSeats);
  st.pcPassengerDriverUid = driverUid;
  st.pcPassengerSeat = targetSeat;
  st.pcVehicleSeat = targetSeat;
  deps?.playTone?.("ok");
  const sMeta = getPcVehicleSeatMeta(driver.pcVehicleKind, targetSeat);
  deps?.showToast?.(`已搭乘隊友 ${driver.codename || ""} 的載具（${targetSeat} 號：${sMeta.label}）`, 2000);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
  return true;
}

export function leaveAllyVehicle(st, reason = "") {
  if (!st || !st.pcPassengerDriverUid) return false;
  st.pcPassengerDriverUid = "";
  st.pcPassengerSeat = 0;
  st.pcVehicleSeat = 1;
  st.altitudeM = 0;
  st.speedKmh = 0;
  deps?.playTone?.("ok");
  deps?.showToast?.(reason || "已離開隊友載具", 1600);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
  return true;
}

// ── 計算載具動態散佈倍率（穩定器分級＋車速＋砲塔急轉＋連射擴散 §2.3.3） ──
export function computePcVehicleDynamicSpread(st, weapon) {
  if (!st || !weapon) return 1.0;
  const base = Number(weapon.spread || 1.0);
  const kind = st.pcVehicleKind || "";
  const seat = Number(st.pcVehicleSeat || 1);
  const spec = getPcVehicleTurretSpec(kind);
  const speedKmh = Math.abs(Number(st.speedKmh || 0));
  const steerAbs = Math.abs(Number(st.pcVehicleSteerAngle || 0));
  const sharpTurn = steerAbs > 0.55 && speedKmh > 14;

  let speedMult = 1.0;
  if (spec.stabilizer === "heavy" && seat === 1) {
    // 重型裝甲（坦克／步戰車／裝甲車，具部分穩定器）
    if (speedKmh < 10) speedMult = 1.0;
    else if (speedKmh < 38 && !sharpTurn) speedMult = 1.3 + ((speedKmh - 10) / 28) * 0.2;
    else speedMult = sharpTurn ? 2.15 : 1.85;
  } else if (spec.stabilizer === "heli") {
    // 武裝直升機
    const bankAbs = Math.abs(Number(st.pcVehicleRollTilt || 0));
    if (speedKmh < 14 && bankAbs < 0.14) speedMult = 1.08;
    else if (speedKmh < 75 && bankAbs < 0.26) speedMult = 1.45;
    else speedMult = 1.9 + clamp(bankAbs * 1.2, 0, 0.4);
  } else {
    // 無穩定器輕型載具與 2 號頂部機槍／民用車乘客
    if (speedKmh < 6) speedMult = 1.0;
    else if (speedKmh < 36 && !sharpTurn) speedMult = 1.8 + ((speedKmh - 6) / 30) * 0.4;
    else speedMult = sharpTurn ? 2.95 : 2.55;
  }

  // 砲塔急轉微懲罰（+0.2x ~ +0.3x）與連射擴散（Bloom 上限 +0.65x）
  const slewVel = Math.hypot(Number(st.pcTurretYawVel || 0), Number(st.pcTurretPitchVel || 0));
  const slewPenalty = slewVel > 18 ? clamp((slewVel - 18) / 80, 0, 0.30) : 0;
  const bloom = clamp(Number(st.pcVehSpreadBloom || 0), 0, 0.65);

  const totalMult = speedMult + slewPenalty + bloom;
  const deg = clamp(base * totalMult, 0.28, 7.8);
  st.pcVehCurrentSpreadDeg = deg;
  return deg;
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
        const rKey = vw.ammoKey === "autocannon" ? "autocannon" : "762";
        const avail = Math.max(0, Math.floor(Number(st.ammoReserve?.[rKey] || 0)));
        const load = Math.min(maxMag, avail);
        if (st.ammoReserve) st.ammoReserve[rKey] = Math.max(0, avail - load);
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
    kind: "motorcycle",
    name: "雙輪摩托車",
    icon: "vehicle",
    pointsCost: 120,
    callCoins: 40,
    seats: 2,
    penetrable: true,
    maxSpeedMps: 35.6, // 128 km/h
    reverseMps: 4.5,
    accelMps2: 18.5,
    brakeMps2: 26.0,
    dragMps2: 4.8,
    turnDegPerSec: 118,
    driveType: "moto",
    driveLabel: "輕量雙輪",
    hp: 160,
    armor: 0,
    cdMs: 5 * 60 * 1000,
    isHeli: false,
    desc: "最高 128 km/h 平價高機動雙輪機車，可鑽窄巷（2 人座 · 乘員全暴露，無重甲）。",
  },
  {
    kind: "car",
    name: "四輪民用汽車",
    icon: "vehicle",
    pointsCost: 220,
    callCoins: 70,
    seats: 4,
    penetrable: true,
    maxSpeedMps: 32.8, // 118 km/h
    reverseMps: 10.0,
    accelMps2: 15.2,
    brakeMps2: 25.0,
    dragMps2: 5.0,
    turnDegPerSec: 96,
    driveType: "wheeled",
    driveLabel: "民用四輪",
    hp: 260,
    armor: 0,
    cdMs: 6 * 60 * 1000,
    isHeli: false,
    desc: "最高 118 km/h 平價民用轎車，4 人座代步首選（車窗可遭子彈穿透傷人）。",
  },
  {
    kind: "pickup",
    name: "武裝皮卡",
    icon: "vehicle",
    pointsCost: 400,
    callCoins: 120,
    seats: 4,
    penetrable: true,
    maxSpeedMps: 30.6, // 110 km/h
    reverseMps: 9.5,
    accelMps2: 14.5,
    brakeMps2: 24.0,
    dragMps2: 5.5,
    turnDegPerSec: 92,
    driveType: "wheeled",
    driveLabel: "高速四驅",
    hp: 380,
    armor: 120,
    cdMs: 10 * 60 * 1000,
    isHeli: false,
    desc: "最高 110 km/h 高機動皮卡（4 人座），配貨斗重機槍（7.62 機槍彈藥；車體可穿透）。",
  },
  {
    kind: "humvee",
    name: "悍馬裝甲車",
    icon: "vehicle",
    pointsCost: 650,
    callCoins: 180,
    seats: 4,
    penetrable: false,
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
    desc: "最高 95 km/h 防彈裝甲車（4 人座），2 號位車頂重機槍（7.62 機槍彈藥）。",
  },
  {
    kind: "ugv",
    name: "無人履帶戰車",
    icon: "ugv",
    pointsCost: 900,
    callCoins: 240,
    seats: 1,
    penetrable: false,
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
    desc: "最高 52 km/h 單人遙控履帶戰車，原地極速迴轉，配遙控機砲（機砲彈藥）。",
  },
  {
    kind: "apc",
    name: "八輪裝甲運兵車",
    icon: "apc",
    pointsCost: 1200,
    callCoins: 320,
    seats: 6,
    penetrable: false,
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
    desc: "最高 80 km/h 六人座八輪裝甲車：1號駕駛、2號 20mm 主砲＋同軸、3~4號後艙射擊孔、5號車頂機槍。",
  },
  {
    kind: "ifv",
    name: "機砲步兵戰車",
    icon: "apc",
    pointsCost: 1600,
    callCoins: 450,
    seats: 6,
    penetrable: false,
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
    desc: "最高 68 km/h 六人座履帶步戰車：1號駕駛、2號 30mm 主砲＋飛彈＋同軸、3~4號射擊孔、5號車頂機槍。",
  },
  {
    kind: "tank",
    name: "主戰坦克",
    icon: "tank",
    pointsCost: 2400,
    callCoins: 650,
    seats: 5,
    penetrable: false,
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
    desc: "最高 58 km/h 五人座重甲主戰坦克：1號駕駛、2號 120mm 主砲＋同軸、3~4號艙口射擊位、5號車頂機槍。",
  },
  {
    kind: "heli",
    name: "武裝直升機",
    icon: "heli",
    pointsCost: 2800,
    callCoins: 800,
    seats: 4,
    penetrable: false,
    maxSpeedMps: 40.3, // 145 km/h
    strafeMps: 22.0,
    accelMps2: 16.5,
    brakeMps2: 18.0,
    dragMps2: 5.2,
    turnDegPerSec: 50,
    driveType: "heli",
    driveLabel: "高空旋翼",
    hp: 950,
    armor: 420,
    cdMs: 20 * 60 * 1000,
    isHeli: true,
    desc: "最高 145 km/h 四人座武裝直升機：1號飛行＋4連裝外掛火箭、2號 360° 機鼻 30mm 機砲、3~4號側門射手。",
  },
];

// ── 載具座位切換（1~6 鍵讀條，嚴禁瞬間切位） ──
export function requestPcVehicleSeat(st, seatNum, now = Date.now()) {
  if (!st || !st.pcVehicleKind) return false;
  const maxSeats = getPcVehicleSeatCount(st.pcVehicleKind);
  const targetSeat = Math.round(Number(seatNum) || 1);
  if (targetSeat < 1 || targetSeat > maxSeats) {
    deps?.showToast?.(`此載具共有 ${maxSeats} 個座位（1 ~ ${maxSeats} 號）`, 1400);
    return false;
  }
  const curSeat = Number(st.pcVehicleSeat || 1);
  if (st.pcSeatSwap) {
    if (st.pcSeatSwap.targetSeat === targetSeat || targetSeat === curSeat) {
      st.pcSeatSwap = null;
      deps?.showToast?.("已取消切換座位", 1100);
      return true;
    }
  }
  if (targetSeat === curSeat) return false;
  const isMoto = st.pcVehicleKind === "motorcycle";
  const curMeta = getPcVehicleSeatMeta(st.pcVehicleKind, curSeat);
  const sMeta = getPcVehicleSeatMeta(st.pcVehicleKind, targetSeat);
  const isRoofHatch = sMeta?.role === "pintle_gunner" || curMeta?.role === "pintle_gunner";
  const durMs = isMoto ? 1000 : (isRoofHatch ? 1500 : 1200);
  const seatRoleName = sMeta?.label || "乘員";
  const targetLabel = `${targetSeat} 號位（${seatRoleName}）`;
  st.pcSeatSwap = {
    fromSeat: curSeat,
    targetSeat,
    toSeat: targetSeat,
    targetLabel,
    startAt: now,
    endAt: now + durMs,
  };
  st.firing = false;
  st.pcCoaxFiring = false;
  deps?.playTone?.("ok");
  deps?.showToast?.(`正在移動至 ${targetLabel}（${(durMs / 1000).toFixed(1)}s）...`, 1200);
  return true;
}

export function cyclePcVehicleWeapon(st, dir = 1) {
  if (!st || !st.pcVehicleKind) return false;
  const seat = Number(st.pcVehicleSeat || 1);
  const vWeaps = getPcVehiclePrimaryWeapons(st.pcVehicleKind, seat);
  if (vWeaps.length <= 1) return false;
  st.pcVehicleWeaponIdx = ((Number(st.pcVehicleWeaponIdx || 0) + (dir >= 0 ? 1 : -1)) + vWeaps.length) % vWeaps.length;
  st.pcVehicleReloadStartAt = 0;
  st.pcVehicleReloadUntil = 0;
  st.pcVehicleReloadWeaponId = "";
  const vw = vWeaps[st.pcVehicleWeaponIdx];
  deps?.playTone?.("ok");
  deps?.showToast?.(`主武器切換：${vw.name}（${vw.ammoLabel}）`, 1400);
  deps?.updateHudDom?.();
  return true;
}

export function togglePcVehicleOptics(st) {
  if (!st || !st.pcVehicleKind) return false;
  const cur = Number(st.pcVehicleZoom || 1);
  const next = cur <= 1 ? 2 : (cur <= 2 ? 4 : 1);
  st.pcVehicleZoom = next;
  deps?.playTone?.("ok");
  deps?.showToast?.(next > 1 ? `載具光學瞄準鏡：${next}x` : "載具光學瞄準鏡：關閉 (1x)", 1100);
  return true;
}

export function triggerPcLean(st, dir, isRelease = false) {
  if (!st || st.pcVehicleKind || st.swimming || st.underwater) {
    if (st) st.lean = 0;
    return;
  }
  const now = deps?.now ? deps.now() : Date.now();
  const isBlockedAction = Boolean(
    st.moveState === "run" || st.isJumping || st.isFalling || (now < Number(st.reloadingUntil || 0))
  );
  if (isBlockedAction) {
    st.lean = 0;
    return;
  }
  const mode = st.leanMode === "toggle" ? "toggle" : "hold";
  if (mode === "hold") {
    const qDown = keysDown.has("KeyQ") || mouseLeanLeftDown;
    const eDown = keysDown.has("KeyE") || mouseLeanRightDown;
    if (qDown && eDown) {
      st.lean = 0;
      return;
    }
    if (isRelease) {
      if (qDown && !eDown) st.lean = -1;
      else if (eDown && !qDown) st.lean = 1;
      else st.lean = 0;
    } else {
      st.lean = dir;
    }
  } else if (!isRelease) {
    if (keysDown.has("KeyQ") && keysDown.has("KeyE")) {
      st.lean = 0;
      return;
    }
    st.lean = st.lean === dir ? 0 : dir;
  }
}

export function triggerPcJump(st) {
  if (!st || st.pcVehicleKind || st.pcBoarding || st.swimming || st.underwater) return false;
  const now = deps?.now ? deps.now() : Date.now();
  if (now < (st.deadUntil || 0)) return false;
  if (now < (st.fractureUntil || 0)) {
    if (now - (st._lastJumpWarnAt || 0) >= 1300) {
      st._lastJumpWarnAt = now;
      deps?.playTone?.("empty");
      deps?.showToast?.("腿部骨折中，無法跳躍或衝刺（使用醫療針可立即康復）", 1700);
    }
    return false;
  }
  const grounded = !st.isJumping && !st.isFalling && (Number(st.jumpOffsetM || 0) <= 0.02);
  if (!grounded) return false;
  const exhausted = now < (st.staminaExhaustedUntil || 0);
  const curSta = Number(st.stamina ?? 100);
  if (!st.devTestMode && (exhausted || curSta < JUMP_STAMINA_COST)) {
    if (now - (st._lastJumpWarnAt || 0) >= 1300) {
      st._lastJumpWarnAt = now;
      deps?.playTone?.("empty");
      deps?.showToast?.(`能量不足，無法跳躍（需 ${JUMP_STAMINA_COST}% 耐力能量）`, 1400);
    }
    return false;
  }
  if (!st.devTestMode) {
    st.stamina = Math.max(0, curSta - JUMP_STAMINA_COST);
    if (st.stamina <= 0) st.staminaExhaustedUntil = now + STAMINA_EXHAUST_LOCK_MS;
  }
  st.isJumping = true;
  st.isCrouching = false;
  st.lean = 0;
  st.jumpVelMps = JUMP_LAUNCH_MPS;
  st.jumpLandDip = 0.26;
  deps?.playTone?.("ok");
  deps?.updateHudDom?.();
  return true;
}

// ── 地面載具／計程車沿真實路網節點駛入（前方 5~8m 安全路面尋位＋雙格式欄位回傳，杜絕地面載具無法召喚或卡建築） ──
function packApproachResult(startPt, targetPt, ordered, headingDeg) {
  const waypoints = Array.isArray(ordered) && ordered.length > 0 ? ordered : [startPt, targetPt];
  return {
    startLat: startPt.lat,
    startLng: startPt.lng,
    targetLat: targetPt.lat,
    targetLng: targetPt.lng,
    heading: headingDeg,
    roadPath: waypoints,
    startPt: { lat: startPt.lat, lng: startPt.lng },
    targetPt: { lat: targetPt.lat, lng: targetPt.lng },
    waypoints,
    arriveHead: headingDeg,
  };
}

function findSafeGroundSpotAhead(playerLat, playerLng, preferHeading = 0) {
  const tryDists = [6.5, 5.2, 8.0, 10.5];
  const tryOffsets = [0, 18, -18, 42, -42, 78, -78, 120, -120, 180];
  for (let di = 0; di < tryDists.length; di++) {
    for (let ai = 0; ai < tryOffsets.length; ai++) {
      const cand = offsetLatLng(playerLat, playerLng, tryDists[di], normDeg(preferHeading + tryOffsets[ai]));
      if (!isPointInsideAnyBuilding(cand.lat, cand.lng) && !isPointInsidePcBuilding3D(cand.lat, cand.lng, 1.5)) {
        return cand;
      }
    }
  }
  const snapped = snapToNearestRoadOutsideBuildings(playerLat, playerLng, 85);
  return snapped?.snapped ? { lat: snapped.lat, lng: snapped.lng } : offsetLatLng(playerLat, playerLng, 6.5, preferHeading);
}

export function buildRoadNetworkApproachPath(playerLat, playerLng, preferHeading = 0, minApproachM = 35, maxApproachM = 58) {
  const rawSpot = findSafeGroundSpotAhead(playerLat, playerLng, preferHeading);
  const snapped = snapToNearestRoadOutsideBuildings(rawSpot.lat, rawSpot.lng, 36);
  const targetLat = (snapped?.snapped && !isPointInsidePcBuilding3D(snapped.lat, snapped.lng, 1.2)) ? snapped.lat : rawSpot.lat;
  const targetLng = (snapped?.snapped && !isPointInsidePcBuilding3D(snapped.lat, snapped.lng, 1.2)) ? snapped.lng : rawSpot.lng;

  const roads = getCachedRoads() || [];
  let bestRoad = null;
  let bestSegIdx = -1;
  let bestProj = null;
  let bestDist = Infinity;

  for (let ri = 0; ri < roads.length; ri++) {
    const r = roads[ri];
    if (!r || r.isRail || !Array.isArray(r.points) || r.points.length < 2) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [aLat, aLng] = r.points[i];
      const [bLat, bLng] = r.points[i + 1];
      const dx = bLng - aLng;
      const dy = bLat - aLat;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 1e-12 ? clamp(((targetLng - aLng) * dx + (targetLat - aLat) * dy) / lenSq, 0, 1) : 0;
      const pLat = aLat + dy * t;
      const pLng = aLng + dx * t;
      const d = distMeters(targetLat, targetLng, pLat, pLng);
      if (d < bestDist) {
        bestDist = d;
        bestRoad = r;
        bestSegIdx = i;
        bestProj = { lat: pLat, lng: pLng };
      }
    }
  }

  // 若找到路網折線，沿同一道路向後退 35m~58m 並記錄真實路徑點，每點通過建物避障驗證
  if (bestRoad && bestDist <= 38 && bestProj) {
    const pts = bestRoad.points;
    const walkDir = (stepSign) => {
      const path = [{ lat: bestProj.lat, lng: bestProj.lng }];
      let accum = 0;
      let curLat = bestProj.lat;
      let curLng = bestProj.lng;
      let idx = stepSign > 0 ? bestSegIdx + 1 : bestSegIdx;
      while (idx >= 0 && idx < pts.length && accum < maxApproachM) {
        const [nLat, nLng] = pts[idx];
        const segD = distMeters(curLat, curLng, nLat, nLng);
        if (segD > 0.5) {
          const remain = maxApproachM - accum;
          const useLat = segD > remain ? (curLat + (nLat - curLat) * (remain / segD)) : nLat;
          const useLng = segD > remain ? (curLng + (nLng - curLng) * (remain / segD)) : nLng;
          if (isPointInsideAnyBuilding(useLat, useLng) || isPointInsidePcBuilding3D(useLat, useLng, 1.2)) break;
          path.push({ lat: useLat, lng: useLng });
          accum += Math.min(segD, remain);
          curLat = useLat;
          curLng = useLng;
        }
        idx += stepSign;
      }
      return { path, accum };
    };
    const fwdWalk = walkDir(1);
    const revWalk = walkDir(-1);
    const chosen = fwdWalk.accum >= revWalk.accum ? fwdWalk : revWalk;
    if (chosen.path.length >= 2 && chosen.accum >= 10) {
      const ordered = chosen.path.reverse();
      const start = ordered[0];
      const end = ordered[ordered.length - 1];
      const prev = ordered[ordered.length - 2] || start;
      return packApproachResult(start, end, ordered, bearingDeg(prev.lat, prev.lng, end.lat, end.lng));
    }
  }

  // 備援：以射線步進檢查無穿牆的最長空曠道路方向
  const tryAngles = [0, 90, 180, 270, 45, 135, 225, 315];
  for (let a = 0; a < tryAngles.length; a++) {
    const dir = normDeg(preferHeading + tryAngles[a]);
    let clearDist = 0;
    let okPt = { lat: targetLat, lng: targetLng };
    for (let d = 6; d <= minApproachM + 8; d += 5) {
      const p = offsetLatLng(targetLat, targetLng, d, dir);
      if (isPointInsideAnyBuilding(p.lat, p.lng) || isPointInsidePcBuilding3D(p.lat, p.lng, 1.2)) break;
      clearDist = d;
      okPt = p;
    }
    if (clearDist >= 12) {
      const endPt = { lat: targetLat, lng: targetLng };
      return packApproachResult(okPt, endPt, [okPt, endPt], bearingDeg(okPt.lat, okPt.lng, targetLat, targetLng));
    }
  }
  const safePt = { lat: targetLat, lng: targetLng };
  return packApproachResult(safePt, safePt, [safePt], preferHeading);
}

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

const VEHICLE_KIND_ALIASES = {
  armored_car: "apc",
  tactical_suv: "humvee",
  helicopter: "heli",
};

export function getPcVehicleMeta(kind) {
  const norm = VEHICLE_KIND_ALIASES[kind] || kind;
  return PC_VEHICLE_CATALOG.find((v) => v.kind === norm) || null;
}

export function detectDefaultPlatform() {
  try {
    const saved = localStorage.getItem(PLATFORM_MODE_KEY);
    if (saved === "pc" || saved === "mobile") return saved;
  } catch (_) {}
  if (typeof window !== "undefined") {
    const ua = String(navigator.userAgent || "");
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const wideScreen = (window.innerWidth || 0) >= 720;
    const finePointer = Boolean(
      window.matchMedia?.("(any-pointer: fine)")?.matches
      || window.matchMedia?.("(pointer: fine)")?.matches
      || window.matchMedia?.("(hover: hover)")?.matches
      || (navigator.maxTouchPoints || 0) === 0
    );
    if (!isMobileUa && wideScreen && finePointer) return "pc";
  }
  return "mobile";
}

// ── 檢查並自動脫困：若 PC 室外玩家落於任何建築碰撞盒內，立即推擠／傳送至最近安全道路，杜絕白牆鎖死 ──
export function ensurePcOutdoorSafePos(st, forceRoadSnap = false) {
  if (!st || st.platform !== "pc" || !Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return false;
  if (st.pcInsideBuilding || st.pcVehicleKind) return false;
  if (!forceRoadSnap && (Number(st.altitudeM || 0) >= 2.8)) return false;

  const trapped = forceRoadSnap
    || isPointInsidePcBuilding3D(st.lat, st.lng, 0.35)
    || isPointInsideAnyBuilding(st.lat, st.lng);
  if (!trapped) return false;

  const isClear = (lt, lg) => (
    Number.isFinite(lt) && Number.isFinite(lg)
    && !isPointInsidePcBuilding3D(lt, lg, 0.9)
    && !isPointInsideAnyBuilding(lt, lg)
  );

  if (!forceRoadSnap) {
    const pushed = pushOutOfPcBuildings3D(st.lat, st.lng, null, null);
    if (pushed?.pushed && isClear(pushed.lat, pushed.lng)) {
      st.lat = pushed.lat;
      st.lng = pushed.lng;
      savePcLastAlivePos(st.uid, st.lat, st.lng);
      return true;
    }
  }

  const snapped = snapToNearestRoadOutsideBuildings(st.lat, st.lng, 160);
  if (snapped && Number.isFinite(snapped.lat) && isClear(snapped.lat, snapped.lng)) {
    st.lat = snapped.lat;
    st.lng = snapped.lng;
    savePcLastAlivePos(st.uid, st.lat, st.lng);
    return true;
  }

  // 環狀探測最近戶外空地（涵蓋大型火車站、百貨與體育館半徑）
  const cosLat = Math.max(0.25, Math.cos((st.lat * Math.PI) / 180));
  for (const distM of [5, 10, 18, 28, 42, 58, 76, 98, 125]) {
    for (let k = 0; k < 12; k++) {
      const ang = (k * Math.PI) / 6;
      const candLat = st.lat + (Math.cos(ang) * distM) / METERS_PER_DEG_LAT;
      const candLng = st.lng + (Math.sin(ang) * distM) / (METERS_PER_DEG_LAT * cosLat);
      if (isClear(candLat, candLng)) {
        st.lat = candLat;
        st.lng = candLng;
        savePcLastAlivePos(st.uid, st.lat, st.lng);
        return true;
      }
    }
  }
  return false;
}

// ── PC 最後存活座標本機儲存（未死亡登出在哪裡，下次登入就在哪裡；嚴禁儲存卡在建築內的座標）──
export function savePcLastAlivePos(uid, lat, lng) {
  if (!uid || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
  let safeLat = lat;
  let safeLng = lng;
  try {
    if (isPointInsidePcBuilding3D(safeLat, safeLng, 0.35) || isPointInsideAnyBuilding(safeLat, safeLng)) {
      const pushed = pushOutOfPcBuildings3D(safeLat, safeLng, null, null);
      if (pushed?.pushed && !isPointInsideAnyBuilding(pushed.lat, pushed.lng)) {
        safeLat = pushed.lat;
        safeLng = pushed.lng;
      } else {
        const snapped = snapToNearestRoadOutsideBuildings(safeLat, safeLng, 160);
        if (snapped && Number.isFinite(snapped.lat)) {
          safeLat = snapped.lat;
          safeLng = snapped.lng;
        }
      }
    }
  } catch (_) {}
  try {
    localStorage.setItem(`${PC_LAST_POS_PREFIX}${uid}`, JSON.stringify({
      lat: Number(safeLat.toFixed(6)),
      lng: Number(safeLng.toFixed(6)),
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
let mouseLeanLeftDown = false;
let mouseLeanRightDown = false;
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

function isPointerLockedNow() {
  if (typeof document === "undefined") return pointerLocked;
  return Boolean(document.pointerLockElement);
}

function isTypingTarget(el) {
  if (!el || el === document.body || el === document.documentElement) return false;
  const tag = String(el.tagName || "").toUpperCase();
  const isField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
  if (!isField) return false;
  if (typeof el.closest === "function") {
    if (el.closest("#login-screen:not(.active)") || el.closest(".hidden")) return false;
  }
  if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
  return true;
}

export function resetPcInputState() {
  keysDown.clear();
  mouseLeanLeftDown = false;
  mouseLeanRightDown = false;
  mouseDragging = false;
  if (typeof document !== "undefined") {
    pointerLocked = Boolean(document.pointerLockElement);
    try {
      const ae = document.activeElement;
      if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
      const gs = $("game-screen");
      if (gs && gs.classList.contains("active")) {
        if (!gs.hasAttribute("tabindex")) gs.setAttribute("tabindex", "-1");
        gs.focus?.({ preventScroll: true });
      }
      window.focus?.();
    } catch (_) {}
  } else {
    pointerLocked = false;
  }
  const st = deps?.getState?.();
  if (st) {
    st.firing = false;
    st.pcCoaxFiring = false;
    st.pcFreelookActive = false;
    st.pcFreelookYawOffset = 0;
    st.pcFreelookPitchOffset = 0;
    st.pcSeatSwap = null;
    st.pcWheelMode = "";
    st.lean = 0;
  }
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
    "button, a, input, textarea, select, label, .modal, .modal-backdrop, .map-overlay, .hud-top, .hud-bottom, .context-dock, .mission-tracker, .death-overlay, .ad-overlay, .tut-box, .pc-wheel-overlay, .pc-hud-strip, .radar-wrap, .shield-banner"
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
    st.pcCoaxFiring = false;
    closePcWheel(st);
  }
}

export function requestPcPointerLock() {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
  try {
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
  } catch (_) {}
  const gs = $("game-screen");
  if (!gs || !gs.requestPointerLock) return;
  try {
    if (!gs.hasAttribute("tabindex")) gs.setAttribute("tabindex", "-1");
    gs.focus?.({ preventScroll: true });
    const p = gs.requestPointerLock();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch (_) {}
}

export function togglePcPointerLock() {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
  if (isPointerLockedNow()) {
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
  const title = mode === "throwable" ? "投擲物輪盤 [C]" : "道具補給輪盤 [V]";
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
    deps?.showToast?.("載具駕駛中無法使用投擲物，僅可使用 [V] 道具補給", 1700);
    return;
  }
  if (mode === "throwable" && (st.swimming || st.underwater)) {
    deps?.showToast?.("水中僅能使用衝鋒槍與手槍，禁用投擲物", 1700);
    return;
  }
  if (st.pcWheelMode === mode) return;
  st.pcWheelMode = mode;
  st.pcWheelSelectedIdx = -1;
  st.pcWheelVecX = 0;
  st.pcWheelVecY = 0;
  st.firing = false;
  st.pcCoaxFiring = false;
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
      deps?.showToast?.("載具駕駛中無法使用投擲物，僅可使用 [V] 道具補給", 1700);
      return true;
    }
    if (st.swimming || st.underwater) {
      deps?.showToast?.("水中僅能使用衝鋒槍與手槍", 1700);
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

// ── 啟動上車平滑動畫（自有載具或路邊計程車；嚴禁在屋內或隔牆上車）──
export function startPcVehicleBoarding(type = "vehicle") {
  const st = deps?.getState?.();
  if (!st || !deps) return false;
  const now = deps.now ? deps.now() : Date.now();
  if (st.pcBoarding && now < st.pcBoarding.endAt) return false;
  if (st.pcInsideBuilding) {
    deps.showToast?.("請先離開建築物至戶外再上車！", 1600);
    return false;
  }

  if (type === "taxi") {
    const tx = st.pcTaxi;
    if (!tx || tx.wrecked) return false;
    if (tx.arriveEndAt && now < tx.arriveEndAt) {
      deps.showToast?.("計程車正在停靠路邊，請稍候 1 秒...", 1400);
      return false;
    }
    const d = distMeters(st.lat, st.lng, tx.lat, tx.lng);
    if (d > VEHICLE_BOARD_RANGE_M) {
      deps.showToast?.(`請走近路邊計程車 ${VEHICLE_BOARD_RANGE_M}m 內再按 [F] 上車（目前 ${d.toFixed(1)}m）`, 1800);
      return false;
    }
    if (!canBoardOutdoorVehicle(st, tx.lat, tx.lng, VEHICLE_BOARD_RANGE_M)) {
      deps.showToast?.("建築牆體阻擋視線，請繞到戶外再上車！", 1600);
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
  if (!pv || !pv.kind || pv.wrecked) return false;
  if (pv.arriveEndAt && now < pv.arriveEndAt) {
    deps.showToast?.(`${pv.name || "載具"} 正駛向路邊停靠，請稍候...`, 1400);
    return false;
  }
  const d = distMeters(st.lat, st.lng, pv.lat, pv.lng);
  if (d > VEHICLE_BOARD_RANGE_M) {
    deps.showToast?.(`請走近路邊「${pv.name || pv.kind}」${VEHICLE_BOARD_RANGE_M}m 內再按 [F] 上車（目前 ${d.toFixed(1)}m）`, 1800);
    return false;
  }
  if (!canBoardOutdoorVehicle(st, pv.lat, pv.lng, VEHICLE_BOARD_RANGE_M)) {
    deps.showToast?.("建築牆體阻擋視線，請繞到戶外再上車！", 1600);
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

// ── 下車並將載具停放於原路邊（直升機下機後旋翼於 3.5s 內依慣性減速至靜止）──
export function dismountPcVehicle(stowCompletely = false) {
  const st = deps?.getState?.();
  if (!st || !st.pcVehicleKind) return false;
  const meta = getPcVehicleMeta(st.pcVehicleKind);
  if (st.pcVehicleKind === "heli" && (st.altitudeM || 0) > 6) {
    deps?.showToast?.("請先按 Ctrl 或 X 降落至離地 6m 內再下機！", 2000);
    return false;
  }
  // 確保下車後一律為純室外 1F 狀態，杜絕載具因殘留室內樓層狀態而沉入地下隱形
  st.pcInsideBuilding = null;
  st.outdoorState = "outdoor";
  st.floor = 1;
  st.pcPeekAnchor = null;
  const vLat = st.lat;
  const vLng = st.lng;
  const vHead = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
  const vHp = st.pcVehicleHp || meta?.hp || 400;
  const vMaxHp = st.pcVehicleMaxHp || meta?.hp || 400;
  const vArm = st.pcVehicleArmor || 0;
  const vMaxArm = st.pcVehicleMaxArmor || meta?.armor || 200;
  const prevRotor = meta?.isHeli ? clamp(Number(st.pcHeliRotorRpm || 0), 0, 1) : 0;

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
      engineOn: false,
      rotorRpm: prevRotor,
    };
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
  st.pcVehicleSeat = 1;
  st.pcTurretDuck = false;
  st.pcSeatSwap = null;
  st.pcVehicleWeaponIdx = 0;
  st.pcVehicleZoom = 1;
  st.pcFreelookActive = false;
  st.pcFreelookYawOffset = 0;
  st.pcFreelookPitchOffset = 0;
  st.pcCoaxFiring = false;
  st.pcHeliEngineOn = false;
  st.pcHeliRotorRpm = 0;
  st.pcVehWaterFloodAt = 0;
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
    const show = Boolean(st?.platform === "pc" && st?.inGame && !isPointerLockedNow() && !isUiOverlayBlocked());
    hint.classList.toggle("hidden", !show);
  };

  window.addEventListener("keydown", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame) return;
    if (isTypingTarget(ev.target)) return;
    const code = ev.code || "";

    // Escape：優先取消換位讀條或關閉彈窗／地圖
    if (code === "Escape") {
      if (st.pcSeatSwap) {
        ev.preventDefault();
        st.pcSeatSwap = null;
        deps.showToast?.("已取消切換座位", 1100);
        return;
      }
      if (isUiOverlayBlocked()) {
        ev.preventDefault();
        deps.closeMapModal?.();
        deps.closeAllModals?.();
        syncLockHint();
      }
      return;
    }

    // `（Backquote）：開關半透明戰術地圖疊層（正式取代原 Tab，開啟中再按可立即關閉）
    if (code === "Backquote" && !ev.repeat) {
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
        || code === "KeyL"
        || code === "KeyB" || code === "KeyM" || code === "KeyV" || code === "KeyC"
        || code === "KeyQ" || code === "KeyE" || code === "KeyH" || code === "KeyZ"
        || code === "Space" || code === "Tab"
        || code === "Digit1" || code === "Digit2" || code === "Digit3"
        || code === "Digit4" || code === "Digit5" || code === "Digit6"
      )
    ) {
      ev.preventDefault();
    }

    // Tab：徒步或載具乘員手持隨身武器時循環切換個人槍枝；武裝座位切換載具主武器（防瀏覽器跳焦點）
    if (code === "Tab" && !ev.repeat) {
      ev.preventDefault();
      if (st.pcVehicleKind && !isPcSeatUsingHandWeapon(st)) {
        cyclePcVehicleWeapon(st, 1);
      } else {
        deps.cycleWeapon?.(1);
      }
      return;
    }

    // F1~F6：全載具任一座位隨時直接換位（不與乘員 1/2/3 切個人武器衝突）
    if (
      st.pcVehicleKind && !ev.repeat && (
        code === "F1" || code === "F2" || code === "F3"
        || code === "F4" || code === "F5" || code === "F6"
      )
    ) {
      ev.preventDefault();
      requestPcVehicleSeat(st, Number(code.slice(1)), deps.now ? deps.now() : Date.now());
      return;
    }

    // Alt（左／右 Alt）：徒步按住舉防爆盾；車內按住自由環顧（鎖定砲塔與直升機機頭）
    if (code === "AltLeft" || code === "AltRight") {
      ev.preventDefault();
      if (!ev.repeat) {
        if (st.pcVehicleKind) {
          st.pcFreelookActive = true;
        } else if (st.swimming || st.underwater) {
          deps.showToast?.("水中無法舉起防爆盾", 1300);
        } else {
          deps.setRiotHeld?.(true);
        }
      }
      return;
    }

    // Q / E：徒步左右側身 Peeking（預設 Toggle，設定頁可改 Hold；車內不側身）
    if (code === "KeyQ" && !ev.repeat) {
      ev.preventDefault();
      if (!st.pcVehicleKind) triggerPcLean(st, -1, false);
      return;
    }
    if (code === "KeyE" && !ev.repeat) {
      ev.preventDefault();
      if (!st.pcVehicleKind) triggerPcLean(st, 1, false);
      return;
    }

    // C（雙情境不衝突）：徒步按住開啟投擲物輪盤；上車後切換座艙／第三人稱視角
    if (code === "KeyC" && !ev.repeat) {
      ev.preventDefault();
      if (st.pcVehicleKind) {
        togglePcCameraMode();
      } else {
        openPcWheel(st, "throwable");
      }
      return;
    }

    // V：按住開啟右側戰術道具補給輪盤（徒步與車內皆可用）
    if (code === "KeyV" && !ev.repeat) {
      ev.preventDefault();
      openPcWheel(st, "supply");
      return;
    }

    // H：開啟載具召喚／車庫選單（正式取代原 V 鍵；水中禁止）
    if (code === "KeyH" && !ev.repeat) {
      ev.preventDefault();
      if (st.swimming || st.underwater) {
        deps.showToast?.("水中無法呼叫計程車或載具", 1800);
        return;
      }
      releasePcPointerLock();
      deps.openModal?.("modal-pc-vehicle");
      openPcVehicleModal();
      return;
    }

    // Z：車內切換載具光學瞄準鏡倍率（1x / 2x / 4x）；乘員手持個人槍枝時切個人瞄具
    if (code === "KeyZ" && !ev.repeat) {
      ev.preventDefault();
      if (st.pcVehicleKind) {
        if (isPcSeatUsingHandWeapon(st)) {
          if (isPcCivilianVehicle(st.pcVehicleKind) && Math.abs(st.speedKmh || 0) > 40) {
            deps.showToast?.("車速超過 40 km/h，無法探身瞄準射擊", 1500);
          } else {
            deps.cycleScopeOrIron?.();
          }
        } else if (getActivePcVehicleWeapon(st)) {
          togglePcVehicleOptics(st);
        }
      }
      return;
    }

    if (code === "KeyR") {
      ev.preventDefault();
      deps.triggerReload?.();
    } else if (
      code === "Digit1" || code === "Digit2" || code === "Digit3"
      || code === "Digit4" || code === "Digit5" || code === "Digit6"
    ) {
      const num = Number(code.slice(5));
      if (st.pcVehicleKind) {
        ev.preventDefault();
        // 汽機車等乘員手持個人武器位：1/2/3 直接切換個人武器（按 Shift+1~6 或 F1~F6 隨時換位）
        if (isPcSeatUsingHandWeapon(st) && !ev.shiftKey && num <= 3) {
          deps.selectWeaponSlot?.(num - 1);
        } else {
          requestPcVehicleSeat(st, num, deps.now ? deps.now() : Date.now());
        }
      } else if (num <= 3) {
        deps.selectWeaponSlot?.(num - 1);
      }
    } else if (code === "KeyB") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openBagModal?.();
    } else if (code === "KeyM") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openMapModal?.();
    } else if (code === "KeyT" && !ev.repeat) {
      ev.preventDefault();
      if (st.swimming || st.underwater) {
        deps.showToast?.("水中無法呼叫計程車或交通工具", 1800);
        return;
      }
      if (st.inDungeon || st.guildWarActive || st.inCustomRoom) {
        deps.showToast?.("副本或對戰進行中無法呼叫交通工具", 1800);
        return;
      }
      releasePcPointerLock();
      deps.openTransitModal?.("taxi");
    } else if (code === "KeyL" && !ev.repeat) {
      ev.preventDefault();
      deps.toggleFlashlight?.();
    } else if (code === "KeyG") {
      ev.preventDefault();
      releasePcPointerLock();
      deps.openGuildModal?.();
    } else if (code === "KeyF" && !ev.repeat) {
      ev.preventDefault();
      deps.triggerInteract?.();
    } else if (code === "Space") {
      ev.preventDefault();
      if (!st.pcVehicleKind && !ev.repeat && !st.pcBoarding && !st.swimming && !st.underwater) {
        triggerPcJump(st);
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
      st.pcFreelookActive = false;
      deps.setRiotHeld?.(false);
    }
    if (code === "KeyQ" && st.leanMode !== "toggle") triggerPcLean(st, -1, true);
    if (code === "KeyE" && st.leanMode !== "toggle") triggerPcLean(st, 1, true);
    if ((code === "KeyC" && st.pcWheelMode === "throwable") || (code === "KeyV" && st.pcWheelMode === "supply")) {
      closePcWheel(st);
    }
  });

  window.addEventListener("blur", () => {
    keysDown.clear();
    mouseLeanLeftDown = false;
    mouseLeanRightDown = false;
    mouseDragging = false;
    const st = deps?.getState?.();
    if (st) {
      st.firing = false;
      st.pcCoaxFiring = false;
      st.pcFreelookActive = false;
      st.lean = 0;
      closePcWheel(st);
      deps.setRiotHeld?.(false);
    }
    syncLockHint();
  });

  document.addEventListener("pointerlockchange", () => {
    const gs = $("game-screen");
    const ple = document.pointerLockElement;
    pointerLocked = Boolean(ple && (!gs || ple === gs || gs.contains(ple) || ple === document.body));
    if (pointerLocked) {
      try {
        const ae = document.activeElement;
        if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
      } catch (_) {}
    } else {
      const st = deps?.getState?.();
      if (st) {
        st.firing = false;
        st.pcCoaxFiring = false;
      }
    }
    syncLockHint();
  });

  document.addEventListener("pointerlockerror", () => {
    pointerLocked = Boolean(document.pointerLockElement);
    syncLockHint();
  });

  // 全域滑鼠中鍵切換游標＋滑鼠側鍵 (Mouse4/Mouse5) 同步左右側身
  window.addEventListener("mousedown", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
    if (ev.button === 1) {
      ev.preventDefault();
      togglePcPointerLock();
    } else if (ev.button === 3) {
      ev.preventDefault();
      mouseLeanLeftDown = true;
      if (!st.pcVehicleKind) triggerPcLean(st, -1, false);
    } else if (ev.button === 4) {
      ev.preventDefault();
      mouseLeanRightDown = true;
      if (!st.pcVehicleKind) triggerPcLean(st, 1, false);
    }
  }, true);

  window.addEventListener("auxclick", (ev) => {
    const st = deps?.getState?.();
    if (st?.platform === "pc" && st?.inGame && (ev.button === 1 || ev.button === 3 || ev.button === 4)) {
      ev.preventDefault();
    }
  });

  // 滑鼠滾輪循環切換隨身武器／載具主武器
  window.addEventListener("wheel", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked() || st.pcWheelMode) return;
    if (isInteractiveClickTarget(ev.target)) return;
    const dir = ev.deltaY > 0 ? 1 : (ev.deltaY < 0 ? -1 : 0);
    if (!dir) return;
    if (st.pcVehicleKind && !isPcSeatUsingHandWeapon(st)) {
      cyclePcVehicleWeapon(st, dir);
    } else {
      deps.cycleWeapon?.(dir);
    }
  }, { passive: true });

  // 關鍵修復：將滑鼠監聽綁定在 #game-screen（而非 pointer-events:none 的 #ar-canvas）
  const gameScreen = $("game-screen");
  if (gameScreen) {
    gameScreen.addEventListener("mousedown", (ev) => {
      const st = deps?.getState?.();
      if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;
      if (ev.button === 1 || ev.button === 3 || ev.button === 4) return;
      if (isInteractiveClickTarget(ev.target)) return;

      // 確保點擊戰場瞬間強制釋放任何殘留登入按鈕或輸入框焦點，防止鍵盤被攔截
      try {
        const ae = document.activeElement;
        if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
      } catch (_) {}

      // 若正在按住 C/V 輪盤，左鍵即確認使用／裝備（不開火）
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
        if (!isPointerLockedNow()) {
          requestPcPointerLock();
          mouseDragging = true;
          lastMouseX = ev.clientX;
          lastMouseY = ev.clientY;
        }
        if (st.pcSeatSwap) return;
        if (st.shieldOn) {
          st.firing = false;
          st.pcCoaxFiring = false;
          deps.quickDisableAutoShield?.("lmb");
          return;
        }
        st.firing = true;
        deps.fireShot?.();
      } else if (ev.button === 2) {
        ev.preventDefault();
        if (st.pcVehicleKind) {
          if (isPcSeatUsingHandWeapon(st)) {
            // 乘員手持個人武器位（汽機車 2~4、武裝載具 3~4、直升機 3~4 艙門）：右鍵真實開鏡／機瞄（民車 > 40 km/h 禁止探身開鏡）
            if (isPcCivilianVehicle(st.pcVehicleKind) && Math.abs(st.speedKmh || 0) > 40) {
              st.scopeIdx = 0;
              st.ironSightActive = false;
              deps.showToast?.("車速超過 40 km/h，無法探身瞄準射擊", 1500);
            } else {
              deps.cycleScopeOrIron?.();
            }
            return;
          }
          // 直升機 2 號副駕駛／機鼻機砲手：右鍵開啟 30mm 機鼻砲手專屬光學瞄準窗（2x / 4x / 1x）
          if (st.pcVehicleKind === "heli" && Number(st.pcVehicleSeat || 1) === 2) {
            togglePcVehicleOptics(st);
            return;
          }
          if (st.shieldOn) {
            st.pcCoaxFiring = false;
            deps.showToast?.("自動保護啟動中（無法開火・左鍵快速解除）", 1400);
            return;
          }
          // §2.3.1 雙火控：主砲手座位有同軸機槍之載具（坦克／步戰車／裝甲車 2 號位）右鍵獨立擊發同軸機槍
          const coax = getPcVehicleCoaxWeapon(st.pcVehicleKind, Number(st.pcVehicleSeat || 1));
          if (coax && !st.pcSeatSwap) {
            st.pcCoaxFiring = true;
            deps.fireCoaxShot?.();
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
    } else if (ev.button === 2) {
      st.pcCoaxFiring = false;
    } else if (ev.button === 3) {
      mouseLeanLeftDown = false;
      if (st.leanMode !== "toggle") triggerPcLean(st, -1, true);
    } else if (ev.button === 4) {
      mouseLeanRightDown = false;
      if (st.leanMode !== "toggle") triggerPcLean(st, 1, true);
    }
  });

  window.addEventListener("mousemove", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isUiOverlayBlocked()) return;

    const lockedNow = isPointerLockedNow();
    if (lockedNow !== pointerLocked) pointerLocked = lockedNow;

    const rawMoveX = ev.movementX ?? ev.mozMovementX ?? ev.webkitMovementX ?? 0;
    const rawMoveY = ev.movementY ?? ev.mozMovementY ?? ev.webkitMovementY ?? 0;

    // 輪盤開啟時滑鼠移動直接控制輪盤選向（模擬手把蘑菇頭，不轉動鏡頭）
    if (st.pcWheelMode) {
      const dx = lockedNow ? clamp(rawMoveX, -220, 220) : (ev.clientX - lastMouseX);
      const dy = lockedNow ? clamp(rawMoveY, -220, 220) : (ev.clientY - lastMouseY);
      lastMouseX = ev.clientX;
      lastMouseY = ev.clientY;
      updatePcWheelFromDelta(st, dx, dy);
      return;
    }

    if (!lockedNow && !mouseDragging) return;
    const dx = lockedNow ? clamp(rawMoveX, -220, 220) : (ev.clientX - lastMouseX);
    const dy = lockedNow ? clamp(rawMoveY, -220, 220) : (ev.clientY - lastMouseY);
    lastMouseX = ev.clientX;
    lastMouseY = ev.clientY;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const zoomDiv = st.pcVehicleKind
      ? Math.sqrt(Math.max(1, Number(st.pcVehicleZoom || 1)))
      : (st.scopeIdx > 0 || st.ironSightActive ? 1.65 : 1.0);
    const sens = 0.22 / zoomDiv;

    if (st.pcVehicleKind && st.pcFreelookActive) {
      // Alt 車內自由環顧：僅旋轉觀察偏移，鎖定砲塔與機頭不亂轉
      st.pcFreelookYawOffset = clamp((Number(st.pcFreelookYawOffset) || 0) + dx * sens, -135, 135);
      st.pcFreelookPitchOffset = clamp((Number(st.pcFreelookPitchOffset) || 0) - dy * sens, -40, 45);
      return;
    }
    st.heading = normDeg((st.heading || 0) + dx * sens);
    st.pitch = clamp((st.pitch || 0) - dy * sens, -75, 75);
  });
}

function samplePolylineProgress(pts, pNorm) {
  if (!Array.isArray(pts) || pts.length === 0) return null;
  if (pts.length === 1) return { lat: pts[0].lat, lng: pts[0].lng, heading: 0 };
  const p = clamp(pNorm, 0, 1);
  let totalLen = 0;
  const segLens = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distMeters(pts[i].lat, pts[i].lng, pts[i + 1].lat, pts[i + 1].lng);
    segLens.push(d);
    totalLen += d;
  }
  if (totalLen <= 0.01) {
    const last = pts[pts.length - 1];
    return { lat: last.lat, lng: last.lng, heading: 0 };
  }
  const targetD = totalLen * p;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const sl = segLens[i];
    if (acc + sl >= targetD || i === segLens.length - 1) {
      const localT = sl > 0.001 ? clamp((targetD - acc) / sl, 0, 1) : 1;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        lat: a.lat + (b.lat - a.lat) * localT,
        lng: a.lng + (b.lng - a.lng) * localT,
        heading: bearingDeg(a.lat, a.lng, b.lat, b.lng),
      };
    }
    acc += sl;
  }
  const last = pts[pts.length - 1];
  return { lat: last.lat, lng: last.lng, heading: 0 };
}

export function stepPcControls(now, dt) {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame) return;
  const safeDt = clamp(Number(dt) || 0.016, 0.004, 0.08);

  // 更新滑鼠鎖定提示顯示狀態（即時與 document.pointerLockElement 同步）
  const lockedHintNow = isPointerLockedNow();
  if (lockedHintNow !== pointerLocked && typeof document !== "undefined") {
    pointerLocked = Boolean(document.pointerLockElement);
  }
  const hint = $("pc-pointer-hint");
  if (hint) {
    hint.classList.toggle("hidden", lockedHintNow || isUiOverlayBlocked());
  }

  // 0) 載具換位讀條完成判定 + 側身與自由環顧平滑插值
  if (st.pcSeatSwap) {
    if (!st.pcVehicleKind) {
      st.pcSeatSwap = null;
    } else if (now >= Number(st.pcSeatSwap.endAt || 0)) {
      const nextSeat = Number(st.pcSeatSwap.targetSeat || st.pcSeatSwap.toSeat || 1);
      const sMeta = getPcVehicleSeatMeta(st.pcVehicleKind, nextSeat);
      st.pcVehicleSeat = nextSeat;
      st.pcVehicleWeaponIdx = 0;
      st.pcTurretDuck = false;
      st.firing = false;
      st.pcCoaxFiring = false;
      st.pcSeatSwap = null;
      if (sMeta?.role === "pintle_gunner" && Number.isFinite(st.pcPintleYaw)) {
        st.heading = normDeg(st.pcPintleYaw);
        st.pitch = clamp(Number(st.pcPintlePitch || 0), -15, 60);
      } else if ((sMeta?.role === "turret_gunner" || sMeta?.role === "chin_gunner") && Number.isFinite(st.pcTurretYaw)) {
        st.heading = normDeg(st.pcTurretYaw);
        st.pitch = clamp(Number(st.pcTurretPitch || 0), -60, 45);
      } else if (sMeta?.side === -1 && Number.isFinite(st.pcVehicleHullHeading)) {
        st.heading = normDeg(st.pcVehicleHullHeading - 90);
        st.pitch = 0;
      } else if (sMeta?.side === 1 && Number.isFinite(st.pcVehicleHullHeading)) {
        st.heading = normDeg(st.pcVehicleHullHeading + 90);
        st.pitch = 0;
      } else if (nextSeat === 1 && Number.isFinite(st.pcVehicleHullHeading)) {
        st.heading = normDeg(st.pcVehicleHullHeading);
        st.pitch = 0;
      }
      st.pcVehicleZoom = 1;
      deps.playTone?.("ok");
      deps.showToast?.(`已切換至 ${nextSeat} 號位（${sMeta?.label || "乘員"}）`, 1600);
      deps.updateHudDom?.();
    }
  }

  const leanBlocked = Boolean(
    st.pcVehicleKind
    || st.swimming
    || st.underwater
    || st.moveState === "run"
    || st.isJumping
    || st.isFalling
    || (now < Number(st.reloadingUntil || 0))
  );
  if (leanBlocked) {
    st.lean = 0;
  } else if (st.leanMode !== "toggle") {
    const qDown = keysDown.has("KeyQ") || mouseLeanLeftDown;
    const eDown = keysDown.has("KeyE") || mouseLeanRightDown;
    if (qDown && eDown) st.lean = 0;
    else if (qDown) st.lean = -1;
    else if (eDown) st.lean = 1;
    else st.lean = 0;
  }
  const targetLean = leanBlocked ? 0 : (Number(st.lean) || 0);
  // 0.15s ~ 0.18s 平滑插值回正與傾斜（alpha ~ 13.5/s）
  st.leanBlend = Number(st.leanBlend || 0) + (targetLean - Number(st.leanBlend || 0)) * Math.min(1, safeDt * 13.5);
  if (Math.abs(st.leanBlend) < 0.004 && targetLean === 0) st.leanBlend = 0;

  if (!st.pcFreelookActive) {
    const flDecay = Math.min(1, safeDt * 10.5);
    st.pcFreelookYawOffset = (Number(st.pcFreelookYawOffset) || 0) * (1 - flDecay);
    st.pcFreelookPitchOffset = (Number(st.pcFreelookPitchOffset) || 0) * (1 - flDecay);
    if (Math.abs(st.pcFreelookYawOffset) < 0.05) st.pcFreelookYawOffset = 0;
    if (Math.abs(st.pcFreelookPitchOffset) < 0.05) st.pcFreelookPitchOffset = 0;
  }

  // 1) 更新路邊召喚載具駛入／直升機高空降落動畫與殘骸銷毀清理
  if (st.pcParkedVehicle) {
    const pv = st.pcParkedVehicle;
    if (pv.wrecked && pv.wreckRemoveAt && now >= pv.wreckRemoveAt) {
      st.pcParkedVehicle = null;
    } else if (pv.arriveEndAt && now <= pv.arriveEndAt + 60) {
      const dur = Math.max(200, (pv.arriveEndAt - pv.calledAt) || 1300);
      const p = clamp((now - pv.calledAt) / dur, 0, 1);
      const ease = 1 - Math.pow(1 - p, 2.4);
      if (pv.kind === "heli" && Number(pv.startAltM || 0) > 1) {
        const horizEase = 1 - Math.pow(1 - Math.min(1, p / 0.72), 2.6);
        const vertEase = 1 - Math.pow(1 - p, 2.2);
        pv.lat = pv.startLat + (pv.targetLat - pv.startLat) * horizEase;
        pv.lng = pv.startLng + (pv.targetLng - pv.startLng) * horizEase;
        pv.altitudeM = Math.max(0.05, Number(pv.startAltM) * (1 - vertEase));
        pv.rotorRpm = 0.92;
      } else if (Array.isArray(pv.roadPath) && pv.roadPath.length >= 2) {
        const smp = samplePolylineProgress(pv.roadPath, ease);
        if (smp) {
          pv.lat = smp.lat;
          pv.lng = smp.lng;
          pv.heading = smp.heading;
        }
        pv.altitudeM = Math.max(0, 0.15 * (1 - Math.min(1, p * 4)));
        pv.wheelSpinRad = ((pv.wheelSpinRad || 0) + safeDt * 18 * (1 - p * 0.65)) % (Math.PI * 200);
      } else {
        pv.lat = pv.startLat + (pv.targetLat - pv.startLat) * ease;
        pv.lng = pv.startLng + (pv.targetLng - pv.startLng) * ease;
        pv.altitudeM = Math.max(0, 0.15 * (1 - Math.min(1, p * 4)));
      }
      if (p >= 1) {
        pv.lat = pv.targetLat;
        pv.lng = pv.targetLng;
        pv.altitudeM = pv.kind === "heli" ? 0.05 : 0;
        pv.arriveEndAt = 0;
        if (pv.kind === "heli") {
          pv.rotorRpm = 0.85;
          deps.playTone?.("ok");
          deps.showToast?.("武裝直升機已降落就位！請走近按 [F] 登機起飛", 2400);
        } else {
          deps.playTone?.("ok");
          deps.showToast?.(`${pv.name || "載具"} 已停妥於前方路面！走近按 [F] 上車`, 2200);
        }
      }
    } else if (pv.kind === "heli" && Number(pv.rotorRpm || 0) > 0) {
      // 停機狀態旋翼 3.5 秒自然減速停轉（不原地空轉）
      pv.rotorRpm = Math.max(0, Number(pv.rotorRpm || 0) - safeDt / 3.5);
    }
  }

  // 2) 更新路邊小黃計程車駛入動畫與殘骸銷毀清理
  if (st.pcTaxi && st.pcTaxi.wrecked && st.pcTaxi.wreckRemoveAt && now >= st.pcTaxi.wreckRemoveAt) {
    st.pcTaxi = null;
  } else if (st.pcTaxi && st.pcTaxi.arriveEndAt && now <= st.pcTaxi.arriveEndAt + 60) {
    const tx = st.pcTaxi;
    const dur = Math.max(200, (tx.arriveEndAt - tx.calledAt) || 1450);
    const p = clamp((now - tx.calledAt) / dur, 0, 1);
    const ease = 1 - Math.pow(1 - p, 2.4);
    if (Array.isArray(tx.roadPath) && tx.roadPath.length >= 2) {
      const smp = samplePolylineProgress(tx.roadPath, ease);
      if (smp) {
        tx.lat = smp.lat;
        tx.lng = smp.lng;
        tx.heading = smp.heading;
      }
    } else {
      tx.lat = tx.startLat + (tx.targetLat - tx.startLat) * ease;
      tx.lng = tx.startLng + (tx.targetLng - tx.startLng) * ease;
    }
    tx.wheelSpinRad = ((tx.wheelSpinRad || 0) + safeDt * 18 * (1 - p * 0.65)) % (Math.PI * 200);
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
      st.pcInsideBuilding = null;
      st.outdoorState = "outdoor";
      st.floor = 1;
      st.pcPeekAnchor = null;
      if (b.type === "vehicle" && st.pcParkedVehicle) {
        const pv = st.pcParkedVehicle;
        const meta = getPcVehicleMeta(pv.kind);
        st.pcVehicleKind = pv.kind;
        st.heldThrowable = null;
        st.fragEquipped = false;
        st.riotActive = false;
        st.swimming = false;
        st.underwater = false;
        st.lean = 0;
        st.leanBlend = 0;
        if (st.pcWheelMode === "throwable") closePcWheel(st);
        st.pcVehicleHp = pv.hp || meta?.hp || 400;
        st.pcVehicleMaxHp = pv.maxHp || meta?.hp || 400;
        st.pcVehicleArmor = pv.armor || 0;
        st.pcVehicleMaxArmor = pv.maxArmor || meta?.armor || 200;
        st.pcVehicleSeat = 1;
        st.pcTurretDuck = false;
        st.pcSeatSwap = null;
        st.pcVehicleWeaponIdx = 0;
        st.pcVehicleZoom = 1;
        st.pcFreelookActive = false;
        st.pcFreelookYawOffset = 0;
        st.pcFreelookPitchOffset = 0;
        st.pcVehicleRecoil = 0;
        st.pcVehicleFireCdUntil = 0;
        st.pcVehicleReloadStartAt = 0;
        st.pcVehicleReloadUntil = 0;
        st.pcVehicleReloadWeaponId = "";
        st.pcVehicleReloadPendingAdd = 0;
        st.pcCoaxFiring = false;
        st.pcCoaxFireCdUntil = 0;
        st.pcCoaxReloadStartAt = 0;
        st.pcCoaxReloadUntil = 0;
        st.pcVehSpreadBloom = 0;
        st.pcVehCurrentSpreadDeg = 0.25;
        st.pcVehWaterFloodAt = 0;
        st.pcVehWaterWarnUntil = 0;
        ensurePcVehicleMags(st, pv.kind);
        st.pcCamMode = "first";
        st.altitudeM = meta?.isHeli ? 0.1 : 0;
        st.pcVehicleHullHeading = Number.isFinite(pv.heading) ? normDeg(pv.heading) : normDeg(st.heading || 0);
        st.pcTurretYaw = st.pcVehicleHullHeading;
        st.pcTurretPitch = 0;
        st.pcTurretYawVel = 0;
        st.pcTurretPitchVel = 0;
        st.pcPintleYaw = st.pcVehicleHullHeading;
        st.pcPintlePitch = 0;
        st.pcPintleYawVel = 0;
        st.pcPintlePitchVel = 0;
        st.pcPintleFlashUntil = 0;
        st.pcWingPodFlashUntil = 0;
        st.pcVehicleFlashHardpoint = "";
        st.pcHeliEngineOn = Boolean(meta?.isHeli);
        st.pcHeliRotorRpm = meta?.isHeli ? Math.max(0.15, Number(pv.rotorRpm || 0)) : 0;
        st.pcVehicleVelMps = 0;
        st.pcVehicleVelRightMps = 0;
        st.pcVehicleVertVelMps = 0;
        st.pcVehicleSteerAngle = 0;
        st.pcVehiclePitchTilt = 0;
        st.pcVehicleRollTilt = 0;
        st.pcParkedVehicle = null;
        deps.playTone?.("loot");
        const weapList = getPcVehiclePrimaryWeapons(pv.kind, 1);
        const coax = getPcVehicleCoaxWeapon(pv.kind, 1);
        const weapHint = weapList.length > 1 ? " · [Tab/滾輪] 換武器" : "";
        const coaxHint = coax ? " · [右鍵] 同軸機槍" : "";
        const topKmh = Math.round((meta?.maxSpeedMps || 20) * 3.6);
        deps.showToast?.(
          meta?.isHeli
            ? `已登機駕駛 ${meta.name}（極速 ${topKmh} km/h）！旋翼啟動中 · Space 爬升 / Ctrl 下降 · [C] 視角${weapHint}`
            : `已上車駕駛 ${meta?.name || "載具"}（極速 ${topKmh} km/h · ${meta?.driveLabel || "載具"}）！W/S 油門 · A/D 轉向 · [C] 視角 · [Z] 倍鏡${weapHint}${coaxHint}`,
          3600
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

  // 車載砲管後座平滑回復（0.1s 後退 / 0.4s 回位曲線由視覺層呈現）
  if (st.pcVehicleRecoil > 0.001) {
    st.pcVehicleRecoil = Math.max(0, st.pcVehicleRecoil - safeDt * 2.5);
  }
  if (st.pcVehSpreadBloom > 0.001) {
    st.pcVehSpreadBloom = Math.max(0, st.pcVehSpreadBloom - safeDt * 1.15);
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

  // 融合藍牙手把 PC 模式搖桿輸入
  if (Math.abs(Number(st._gpMoveY || 0)) > 0.05) fwd = clamp(fwd + Number(st._gpMoveY || 0), -1, 1);
  if (Math.abs(Number(st._gpMoveX || 0)) > 0.05) right = clamp(right + Number(st._gpMoveX || 0), -1, 1);

  const veh = st.pcVehicleKind ? getPcVehicleMeta(st.pcVehicleKind) : null;
  const isHeli = Boolean(veh?.isHeli);
  const shiftHeld = keysDown.has("ShiftLeft") || keysDown.has("ShiftRight") || Boolean(st._gpSprint);
  const spaceHeld = keysDown.has("Space") || Boolean(st._gpHandbrake) || Boolean(st._gpSurface);
  const descendHeld = keysDown.has("ControlLeft") || keysDown.has("ControlRight") || Boolean(st._gpDive);

  // ── §3.5 搭乘隊友載具乘客同步（免受防作弊瞬移罰則，自動隨駕駛同步位移與高度）──
  if (st.pcPassengerDriverUid && !st.pcVehicleKind) {
    const driver = st.enemies?.get?.(st.pcPassengerDriverUid);
    if (!driver || !driver.online || !driver.pcVehicleKind) {
      leaveAllyVehicle(st, "駕駛已離線或離開載具，已自動下車");
    } else {
      const dLat = driver.dispLat ?? driver.lat;
      const dLng = driver.dispLng ?? driver.lng;
      if (Number.isFinite(dLat) && Number.isFinite(dLng)) {
        st.lat = dLat;
        st.lng = dLng;
      }
      st.altitudeM = Number(driver.altitudeM || 0);
      st.speedKmh = Number(driver.speedKmh || 0);
      st.pcTurretDuck = Boolean(keysDown.has("ControlLeft") || keysDown.has("ControlRight") || st._gpDive);
      st.moveState = "idle";
      st.vehicleShieldOn = false;
      st.isFalling = false;
      return;
    }
  }

  // ── 載具真實物理駕駛系統（旋翼升轉／輪式慣性轉向／機車過彎內傾／履帶原地轉向／砲塔與車頂機槍嚴格解耦／僅 1 號駕駛位可控車）──
  if (veh && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
    st.stamina = Math.min(100, Number(st.stamina ?? 100) + STAMINA_REGEN_IDLE_PER_SEC * safeDt);
    st.oxygen = Math.min(100, Number(st.oxygen ?? 100) + 28 * safeDt);
    st.vehicleShieldOn = false;
    st.isFalling = false;

    const seatNum = Math.max(1, Math.round(Number(st.pcVehicleSeat || 1)));
    const isDriver = seatNum === 1;
    const seatMetaNow = getPcVehicleSeatMeta(st.pcVehicleKind, seatNum);
    const driveFwd = isDriver ? fwd : 0;
    const driveRight = isDriver ? right : 0;
    const driveShift = isDriver ? shiftHeld : false;
    const driveSpace = isDriver ? spaceHeld : false;
    const driveDescend = isDriver ? descendHeld : false;
    // 暴露機槍手（pintle_gunner）按 Ctrl 縮回裝甲艙保命（縮艙時無法開火）
    const isPintleGunner = seatMetaNow?.role === "pintle_gunner";
    const isMainTurretSeat = seatMetaNow?.role === "turret_gunner" || (isDriver && st.pcVehicleKind === "ugv");
    st.pcTurretDuck = Boolean(isPintleGunner && seatMetaNow?.exposed && descendHeld);

    let northM = 0;
    let eastM = 0;
    let actualSpeedMps = 0;
    let hullTurnRateDeg = 0;

    if (isHeli) {
      // 1) 武裝直升機：僅 1 號主駕駛可操縱油門／偏航／爬升下降；切至 2~4 號位時自動切斷飛行控制並慣性減速停穩
      st.pcHeliEngineOn = true;
      const spoolRate = driveSpace ? (1 / 1.55) : (1 / 1.9);
      st.pcHeliRotorRpm = clamp(Number(st.pcHeliRotorRpm || 0) + spoolRate * safeDt, 0, 1);
      const liftReady = st.pcHeliRotorRpm >= 0.72;

      const climbInput = isDriver
        ? ((driveSpace && liftReady ? 1 : 0) - (driveDescend ? 1 : 0))
        : 0;
      const targetVert = climbInput * (veh.climbMps || HELI_CLIMB_MPS);
      const vLerp = Math.min(1, safeDt * (climbInput !== 0 ? 4.4 : 3.2));
      st.pcVehicleVertVelMps = (Number(st.pcVehicleVertVelMps) || 0) + (targetVert - (Number(st.pcVehicleVertVelMps) || 0)) * vLerp;
      if (Math.abs(st.pcVehicleVertVelMps) < 0.04 && climbInput === 0) st.pcVehicleVertVelMps = 0;
      const nextAlt = clamp((Number(st.altitudeM) || 0) + st.pcVehicleVertVelMps * safeDt, 0, HELI_MAX_ALT_M);
      if ((nextAlt <= 0 && st.pcVehicleVertVelMps < 0) || (nextAlt >= HELI_MAX_ALT_M && st.pcVehicleVertVelMps > 0)) {
        st.pcVehicleVertVelMps = 0;
      }
      st.altitudeM = nextAlt;

      // 機頭偏航角速度限制（僅 1 號駕駛位且非 Alt 自由環顧時才轉動機身）
      const curHull = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
      let yawErr = 0;
      if (isDriver && !st.pcFreelookActive) {
        yawErr = diffDeg(st.heading || 0, curHull);
        const maxYawRate = (st.altitudeM || 0) < 0.8 ? 22 : 52;
        const yawStep = clamp(yawErr, -maxYawRate * safeDt, maxYawRate * safeDt);
        st.pcVehicleHullHeading = normDeg(curHull + yawStep);
        hullTurnRateDeg = Math.abs(yawStep / safeDt);
      }

      // 機鼻 30mm 機砲：嚴格專屬 2 號副駕駛／機鼻機砲手操作，支援 360° 獨立水平旋轉與 -65°~+20° 俯仰（1 號主駕與 3~4 號側門射手鎖定不動）
      const tSpec = getPcVehicleTurretSpec("heli");
      const canAimNoseGun = (seatNum === 2) && !st.pcFreelookActive;
      if (canAimNoseGun) {
        const targetTurretYaw = normDeg(st.heading || 0);
        const curTY = Number.isFinite(st.pcTurretYaw) ? st.pcTurretYaw : st.pcVehicleHullHeading;
        const tyErr = diffDeg(targetTurretYaw, curTY);
        const tyStep = clamp(tyErr, -tSpec.yawRate * safeDt, tSpec.yawRate * safeDt);
        st.pcTurretYaw = normDeg(curTY + tyStep);
        st.pcTurretYawVel = tyStep / safeDt;

        const targetPitch = clamp(Number(st.pitch || 0), tSpec.minPitch, tSpec.maxPitch);
        const tpErr = targetPitch - Number(st.pcTurretPitch || 0);
        const tpStep = clamp(tpErr, -tSpec.pitchRate * safeDt, tSpec.pitchRate * safeDt);
        st.pcTurretPitch = Number(st.pcTurretPitch || 0) + tpStep;
        st.pcTurretPitchVel = tpStep / safeDt;
      } else {
        st.pcTurretYawVel = 0;
        st.pcTurretPitchVel = 0;
      }

      const topFwd = Math.min(PC_MAX_SPEED_CLAMP_MPS, veh.maxSpeedMps * (driveShift ? 1.0 : 0.86));
      const topRev = topFwd * 0.42;
      const topStrafe = veh.strafeMps || 21.0;
      const accel = veh.accelMps2 || 16.5;
      const drag = veh.dragMps2 || 5.2;

      let vF = Number(st.pcVehicleVelMps || 0);
      let vR = Number(st.pcVehicleVelRightMps || 0);
      const grounded = (st.altitudeM || 0) < 0.8 || !liftReady;

      if (grounded) {
        vF *= Math.max(0, 1 - safeDt * 6.5);
        vR *= Math.max(0, 1 - safeDt * 6.5);
      } else {
        if (driveFwd > 0) {
          vF = Math.min(topFwd, vF + accel * safeDt);
        } else if (driveFwd < 0) {
          vF = Math.max(-topRev, vF - (vF > 0 ? (veh.brakeMps2 || 18) : accel * 0.8) * safeDt);
        } else {
          const dec = drag * safeDt;
          vF = Math.abs(vF) <= dec ? 0 : (vF - Math.sign(vF) * dec);
        }

        if (driveRight !== 0) {
          vR = clamp(vR + driveRight * accel * 0.85 * safeDt, -topStrafe, topStrafe);
        } else {
          const decR = (drag * 1.35) * safeDt;
          vR = Math.abs(vR) <= decR ? 0 : (vR - Math.sign(vR) * decR);
        }
      }

      st.pcVehicleVelMps = vF;
      st.pcVehicleVelRightMps = vR;

      // 物理姿態傾角：前進下壓 -18° (-0.314rad)、煞車抬頭 +14° (+0.244rad)、側傾 ±26° (±0.454rad)
      const targetPitchTilt = grounded ? 0 : clamp(-vF / Math.max(10, topFwd) * 0.314, -0.314, 0.244);
      const targetRollTilt = grounded ? 0 : clamp((-vR / Math.max(8, topStrafe) * 0.38) + clamp(-yawErr * 0.0055, -0.18, 0.18), -0.454, 0.454);
      st.pcVehiclePitchTilt = (Number(st.pcVehiclePitchTilt) || 0) + (targetPitchTilt - (Number(st.pcVehiclePitchTilt) || 0)) * Math.min(1, safeDt * 5.2);
      st.pcVehicleRollTilt = (Number(st.pcVehicleRollTilt) || 0) + (targetRollTilt - (Number(st.pcVehicleRollTilt) || 0)) * Math.min(1, safeDt * 5.2);

      const hRad = (st.pcVehicleHullHeading * Math.PI) / 180;
      northM = (vF * Math.cos(hRad) - vR * Math.sin(hRad)) * safeDt;
      eastM = (vF * Math.sin(hRad) + vR * Math.cos(hRad)) * safeDt;
      actualSpeedMps = Math.hypot(vF, vR);
    } else {
      // 2) 地面載具：橋梁高程平滑跟隨；僅 1 號駕駛位可控油門與轉向，切至 2~6 號位後載具依自然阻力滑行停下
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
      const isMoto = veh.driveType === "motorcycle";
      const topFwd = Math.min(PC_MAX_SPEED_CLAMP_MPS, veh.maxSpeedMps * (driveShift ? 1.08 : 1.0));
      const topRev = veh.reverseMps || 7.5;
      const accel = veh.accelMps2 || 10.0;
      const brake = veh.brakeMps2 || 20.0;
      const drag = veh.dragMps2 || 5.2;

      let vF = Number(st.pcVehicleVelMps || 0);
      let accelFeel = 0;

      // 水域浸水檢查（§2.10.5：非橋面深水 >= 1.1m 3.5秒報廢逃生計時）
      const waterInfo = getWaterSurfaceInfoAt(st.lat, st.lng);
      const inDeepWater = Boolean(!bridgeRes.onBridge && waterInfo?.inWater && waterInfo.depthM >= 1.1);
      if (inDeepWater) {
        vF *= Math.max(0.2, 1 - safeDt * 3.8);
        if (!st.pcVehWaterFloodAt) {
          st.pcVehWaterFloodAt = now;
          deps.playTone?.("splash");
          deps.showToast?.("警告：載具進水！請於 3.5 秒內按 [F] 跳車逃生！", 2600);
        }
        st.pcVehWaterWarnUntil = now + 400;
        if (now - st.pcVehWaterFloodAt >= 3500) {
          onPcVehicleDestroyed("載具因浸水報廢！已自動跳車進入游泳狀態");
          st.swimming = true;
          st.waterDepthM = waterInfo.depthM;
          deps.enforceWaterWeapon?.(true);
          return;
        }
      } else {
        st.pcVehWaterFloodAt = 0;
      }

      if (driveSpace) {
        const hbDec = brake * 1.45 * safeDt;
        vF = Math.abs(vF) <= hbDec ? 0 : (vF - Math.sign(vF) * hbDec);
        accelFeel = vF !== 0 ? -Math.sign(vF) * 0.85 : 0;
      } else if (driveFwd > 0) {
        if (vF < -0.2) {
          vF = Math.min(0, vF + brake * safeDt);
          accelFeel = 0.65;
        } else {
          const speedRatio = clamp(vF / Math.max(1, topFwd), 0, 1);
          const effAccel = accel * (1.12 - speedRatio * 0.55);
          vF = Math.min(topFwd, vF + effAccel * safeDt);
          accelFeel = (1 - speedRatio * 0.6) * 0.75;
        }
      } else if (driveFwd < 0) {
        if (vF > 0.2) {
          vF = Math.max(0, vF - brake * safeDt);
          accelFeel = -0.9;
        } else {
          vF = Math.max(-topRev, vF - accel * 0.65 * safeDt);
          accelFeel = -0.4;
        }
      } else {
        const coastDec = (drag + Math.abs(vF) * 0.08) * safeDt;
        vF = Math.abs(vF) <= coastDec ? 0 : (vF - Math.sign(vF) * coastDec);
      }

      st.pcVehicleVelMps = vF;
      st.pcVehicleVelRightMps = 0;
      st.pcVehWheelSpinRad = ((Number(st.pcVehWheelSpinRad) || 0) + vF * safeDt * (isMoto ? 3.1 : 2.2)) % (Math.PI * 200);

      // 方向盤／履帶轉向（僅 1 號駕駛可轉向；無人駕駛時方向盤自然回正）
      const targetSteer = driveRight;
      st.pcVehicleSteerAngle = (Number(st.pcVehicleSteerAngle) || 0) + (targetSteer - (Number(st.pcVehicleSteerAngle) || 0)) * Math.min(1, safeDt * 11);
      const steer = st.pcVehicleSteerAngle;
      const curHull = Number.isFinite(st.pcVehicleHullHeading) ? st.pcVehicleHullHeading : (st.heading || 0);
      let hullTurnDelta = 0;

      if (Math.abs(steer) > 0.01) {
        const turnRate = veh.turnDegPerSec || 75;
        if (isTracked) {
          const speedFactor = 1.0 - clamp(Math.abs(vF) / Math.max(1, topFwd), 0, 1) * 0.28;
          const dirSign = vF < -0.5 ? -1 : 1;
          hullTurnDelta = steer * turnRate * speedFactor * dirSign * safeDt;
        } else {
          const absV = Math.abs(vF);
          if (absV > 0.25) {
            const lowRamp = clamp(absV / 4.0, 0.25, 1.0);
            const highDamp = 1.0 - clamp(absV / Math.max(1, topFwd), 0, 1) * (isMoto ? 0.28 : 0.36);
            const dirSign = vF < 0 ? -1 : 1;
            hullTurnDelta = steer * turnRate * lowRamp * highDamp * dirSign * safeDt;
          }
        }
      }

      st.pcVehicleHullHeading = normDeg(curHull + hullTurnDelta);
      hullTurnRateDeg = Math.abs(hullTurnDelta / safeDt);
      if (isDriver && !isTracked && Math.abs(hullTurnDelta) > 0.001 && !st.pcFreelookActive) {
        st.heading = normDeg((st.heading || 0) + hullTurnDelta * 0.52);
      }

      // 主砲塔 vs 車頂／貨斗機槍架嚴格解耦：
      // - 1 號位（戰車/IFV/APC/UGV）：僅驅動主砲塔 pcTurretYaw / pcTurretPitch
      // - 2 號機槍手（戰車/IFV/APC/悍馬/皮卡）：僅驅動獨立機槍架 pcPintleYaw / pcPintlePitch，主砲塔嚴格鎖死不動！
      // - 其餘座位（悍馬/皮卡 1 號純駕駛、3~6 號乘客）：主砲與機槍架皆鎖定不動
      const tSpec = getPcVehicleTurretSpec(st.pcVehicleKind);
      let curTurretYaw = Number.isFinite(st.pcTurretYaw) ? st.pcTurretYaw : st.pcVehicleHullHeading;
      if (!tSpec.stabilizer && Math.abs(hullTurnDelta) > 0.0005) {
        curTurretYaw = normDeg(curTurretYaw + hullTurnDelta * 0.8);
      }
      if (isMainTurretSeat && !st.pcFreelookActive) {
        const tyErr = diffDeg(st.heading || 0, curTurretYaw);
        const tyStep = clamp(tyErr, -tSpec.yawRate * safeDt, tSpec.yawRate * safeDt);
        st.pcTurretYaw = normDeg(curTurretYaw + tyStep);
        st.pcTurretYawVel = tyStep / safeDt;

        const targetPitch = clamp(Number(st.pitch || 0), tSpec.minPitch, tSpec.maxPitch);
        const tpErr = targetPitch - Number(st.pcTurretPitch || 0);
        const tpStep = clamp(tpErr, -tSpec.pitchRate * safeDt, tSpec.pitchRate * safeDt);
        st.pcTurretPitch = Number(st.pcTurretPitch || 0) + tpStep;
        st.pcTurretPitchVel = tpStep / safeDt;
      } else {
        st.pcTurretYaw = curTurretYaw;
        st.pcTurretYawVel = 0;
        st.pcTurretPitchVel = 0;
      }

      let curPintleYaw = Number.isFinite(st.pcPintleYaw) ? st.pcPintleYaw : st.pcVehicleHullHeading;
      if (Math.abs(hullTurnDelta) > 0.0005 && !isPintleGunner) {
        curPintleYaw = normDeg(curPintleYaw + hullTurnDelta);
      }
      if (isPintleGunner && !st.pcFreelookActive && !st.pcTurretDuck) {
        const pyErr = diffDeg(st.heading || 0, curPintleYaw);
        const pyStep = clamp(pyErr, -118 * safeDt, 118 * safeDt);
        st.pcPintleYaw = normDeg(curPintleYaw + pyStep);
        st.pcPintleYawVel = pyStep / safeDt;

        const targetPP = clamp(Number(st.pitch || 0), -15, 60);
        const ppErr = targetPP - Number(st.pcPintlePitch || 0);
        const ppStep = clamp(ppErr, -72 * safeDt, 72 * safeDt);
        st.pcPintlePitch = Number(st.pcPintlePitch || 0) + ppStep;
        st.pcPintlePitchVel = ppStep / safeDt;
      } else {
        st.pcPintleYaw = curPintleYaw;
        st.pcPintleYawVel = 0;
        st.pcPintlePitchVel = 0;
      }

      // 車身避震俯仰（加速仰頭、煞車點頭）與過彎側傾（機車內傾、四輪外傾，零正弦彈跳）
      const speedNorm = clamp(Math.abs(vF) / Math.max(1, topFwd), 0, 1);
      const targetPitchTilt = clamp(accelFeel * (isTracked ? 0.032 : (isMoto ? 0.062 : 0.048)), -0.07, 0.07);
      const targetRollTilt = isMoto
        ? clamp(steer * speedNorm * 0.34, -0.36, 0.36)
        : clamp(-steer * speedNorm * (isTracked ? 0.03 : 0.072), -0.085, 0.085);
      st.pcVehiclePitchTilt = (Number(st.pcVehiclePitchTilt) || 0) + (targetPitchTilt - (Number(st.pcVehiclePitchTilt) || 0)) * Math.min(1, safeDt * 7.8);
      st.pcVehicleRollTilt = (Number(st.pcVehicleRollTilt) || 0) + (targetRollTilt - (Number(st.pcVehicleRollTilt) || 0)) * Math.min(1, safeDt * 7.8);

      const hRad = (st.pcVehicleHullHeading * Math.PI) / 180;
      northM = vF * Math.cos(hRad) * safeDt;
      eastM = vF * Math.sin(hRad) * safeDt;
      actualSpeedMps = Math.abs(vF);
    }

    // 更新動態武器散佈角
    const activeAimSlew = isPintleGunner ? Math.abs(st.pcPintleYawVel || 0) : Math.abs(st.pcTurretYawVel || 0);
    st.pcVehCurrentSpreadDeg = computePcVehicleDynamicSpread(st, hullTurnRateDeg, activeAimSlew);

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
        const vehRadiusM = isHeli ? 3.2 : (veh.driveType === "motorcycle" ? 0.95 : 2.1);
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
        // §2.6.5 載具撞樹分級判定
        if ((actualSpeedMps > 1.4 && !isHeli) || (isHeli && (st.altitudeM || 0) < 13 && actualSpeedMps > 2.0)) {
          deps.onVehicleTreeCheck?.(st.lat, st.lng, st.pcVehicleKind, actualSpeedMps, st.pcVehicleHullHeading);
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
    if (isPcSeatUsingHandWeapon(st) && isPcCivilianVehicle(st.pcVehicleKind) && st.speedKmh > 40) {
      st.scopeIdx = 0;
      st.ironSightActive = false;
      st.firing = false;
    }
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

  // ── 徒步移動、水域游泳／下潛 (§2.10)、橋梁高程與 PC 掉落骨折 (§2.7)、Ctrl 蹲下與 Space 跳躍 ──
  st.pcVehicleVelMps = 0;
  st.pcVehicleVelRightMps = 0;
  st.pcVehicleVertVelMps = 0;
  st.pcVehiclePitchTilt = 0;
  st.pcVehicleRollTilt = 0;
  st.pcVehWaterFloodAt = 0;

  const bridgeFoot = getBridgeDeckElevationAt(st.lat, st.lng, st.altitudeM || 0);
  const waterInfo = getWaterSurfaceInfoAt(st.lat, st.lng);
  const inDeepSwimWater = Boolean(!bridgeFoot.onBridge && waterInfo?.inWater && waterInfo.depthM >= 0.95);
  const inShallowWade = Boolean(!bridgeFoot.onBridge && waterInfo?.inWater && waterInfo.depthM >= 0.15 && waterInfo.depthM < 0.95);
  st.waterDepthM = (!bridgeFoot.onBridge && waterInfo?.inWater) ? waterInfo.depthM : 0;

  const mag = Math.hypot(fwd, right);

  // A) 深水游泳與下潛狀態 (§2.10)
  if (inDeepSwimWater) {
    if (!st.swimming) {
      st.swimming = true;
      st.isFalling = false;
      st.fallVelMps = 0;
      st.isJumping = false;
      st.jumpOffsetM = 0;
      st.jumpVelMps = 0;
      st.isCrouching = false;
      st.crouchBlend = 0;
      st.lean = 0;
      st.leanBlend = 0;
      st.riotActive = false;
      st.heldThrowable = null;
      st.fragEquipped = false;
      if ((st.altitudeM || 0) > 0) st.altitudeM = 0;
      deps.playTone?.("splash");
      deps.enforceWaterWeapon?.(true);
    } else {
      deps.enforceWaterWeapon?.(false);
    }

    const maxDiveY = -Math.max(1.4, Math.min((waterInfo.depthM || 3.0) - 0.4, 9.5));
    let vertSwim = 0;
    if (descendHeld) vertSwim -= 2.6;
    if (spaceHeld) vertSwim += 3.0;
    if (!descendHeld && !spaceHeld && fwd > 0.2) {
      if ((st.pitch || 0) < -22) vertSwim -= 1.6 * Math.min(1, Math.abs(st.pitch + 22) / 35);
      else if ((st.pitch || 0) > 22 && (st.altitudeM || 0) < 0) vertSwim += 1.8 * Math.min(1, (st.pitch - 22) / 35);
    }
    st.altitudeM = clamp((Number(st.altitudeM) || 0) + vertSwim * safeDt, maxDiveY, 0);
    st.underwater = st.altitudeM < -0.55;

    // 游泳體力條（加速游耗體 22/s、開火自動退加速游、慢游 +9/s、踩水 +17/s）
    const exhausted = now < (st.staminaExhaustedUntil || 0);
    let fastSwim = false;
    if (shiftHeld && mag > 0.01 && !st.firing && !exhausted && (st.stamina ?? 100) > 1) {
      fastSwim = true;
      if (!st.devTestMode) {
        st.stamina = Math.max(0, Number(st.stamina ?? 100) - 22 * safeDt);
        if (st.stamina <= 0) {
          st.staminaExhaustedUntil = now + 2600;
          fastSwim = false;
        }
      }
    } else {
      const swimRegen = mag > 0.01 ? 9 : 17;
      st.stamina = Math.min(100, Number(st.stamina ?? 100) + swimRegen * safeDt);
    }

    // 肺活量 O2 系統（滿氧 40s => 2.5%/s；加速游 1.25x；歸零每秒扣 9 HP；水面每秒回 28%）
    if (st.underwater) {
      if (!st.devTestMode) {
        const o2Drain = 2.5 * (fastSwim ? 1.25 : 1.0) * safeDt;
        st.oxygen = Math.max(0, Number(st.oxygen ?? 100) - o2Drain);
        if (st.oxygen <= 0) {
          deps.applyEnvDamage?.(9 * safeDt, "水下缺氧窒息", true);
        }
      }
    } else {
      st.oxygen = Math.min(100, Number(st.oxygen ?? 100) + 28 * safeDt);
    }

    const swimSpeed = fastSwim ? 5.0 : 3.2;
    if (mag > 0.01 && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
      const nf = fwd / mag;
      const nr = right / mag;
      const hRad = ((st.heading || 0) * Math.PI) / 180;
      const northM = (nf * Math.cos(hRad) - nr * Math.sin(hRad)) * swimSpeed * safeDt;
      const eastM = (nf * Math.sin(hRad) + nr * Math.cos(hRad)) * swimSpeed * safeDt;
      const cosLat = Math.max(0.2, Math.cos((st.lat * Math.PI) / 180));
      const nextLat = st.lat + northM / METERS_PER_DEG_LAT;
      const nextLng = st.lng + eastM / (METERS_PER_DEG_LAT * cosLat);
      if (isBeyondOffshoreBoundary(nextLat, nextLng)) {
        if (!st._offshoreWarnAt || now - st._offshoreWarnAt > 3000) {
          st._offshoreWarnAt = now;
          deps?.showToast?.("已達外海 100m 安全邊界，請游回岸邊！", 1800);
        }
      } else {
        const col = resolvePcMovementCollision(st.lat, st.lng, nextLat, nextLng, st.altitudeM || 0, 0.72);
        st.lat = col.lat;
        st.lng = col.lng;
      }
      st.speedKmh = Number((swimSpeed * 3.6).toFixed(1));
      st.moveState = fastSwim ? "run" : "walk";
      st.movingUntil = now + 450;
      if (now - lastPosSaveMs >= 3000) {
        lastPosSaveMs = now;
        savePcLastAlivePos(st.uid, st.lat, st.lng);
      }
    } else {
      st.speedKmh = 0;
      st.moveState = "idle";
    }
    st.vehicleShieldOn = false;
    return;
  }

  // B) 離開深水：回復氧氣與地面狀態
  if (st.swimming) {
    st.swimming = false;
    st.underwater = false;
    if ((st.altitudeM || 0) < 0) st.altitudeM = 0;
  }
  st.oxygen = Math.min(100, Number(st.oxygen ?? 100) + 28 * safeDt);

  // C) 橋梁高程與 PC-only 掉落傷害／腿部骨折 (§2.7) — 建築室內嚴格鎖定當前樓層高程（防 2F+ 被拉回 1F 摔傷）
  if (st.pcInsideBuilding) {
    const floorY = floorToRelElevationM(st.pcInsideBuilding.floor || 1);
    st.isFalling = false;
    st.fallVelMps = 0;
    st.fallPeakAltM = floorY;
    st.altitudeM = floorY;
  } else {
    const targetFootY = bridgeFoot.onBridge ? bridgeFoot.deckY : 0;
    const curAlt = Number(st.altitudeM || 0);
    if (curAlt > targetFootY + 0.35 && !bridgeFoot.onBridge) {
      // 真正騰空墜落（例如從高架橋躍下）
      if (!st.isFalling) {
        st.isFalling = true;
        st.fallPeakAltM = curAlt;
        st.fallVelMps = 0;
      }
      st.fallPeakAltM = Math.max(Number(st.fallPeakAltM || curAlt), curAlt);
      st.fallVelMps = Number(st.fallVelMps || 0) - 9.8 * safeDt;
      const nextAlt = curAlt + st.fallVelMps * safeDt;
      if (nextAlt <= targetFootY) {
        const dropM = Math.max(0, Number(st.fallPeakAltM || targetFootY) - targetFootY);
        st.altitudeM = targetFootY;
        st.fallVelMps = 0;
        st.isFalling = false;
        st.fallPeakAltM = targetFootY;
        st.jumpLandDip = 1.0;
        if (dropM >= 1.8 && !st.devTestMode) {
          if (dropM < 3.5) {
            st.stamina = Math.max(0, Number(st.stamina ?? 100) - 12);
          } else if (dropM < 7.5) {
            const dmg = Math.round(25 + ((dropM - 3.5) / 4.0) * 20);
            const fracChance = 0.60 + ((dropM - 3.5) / 4.0) * 0.40;
            deps.applyFallDamage?.(dmg, Math.random() < fracChance, dropM);
          } else if (dropM <= 12.0) {
            const dmg = Math.round(60 + ((dropM - 7.5) / 4.5) * 25);
            deps.applyFallDamage?.(dmg, true, dropM);
          } else {
            deps.applyFallDamage?.(999, true, dropM);
          }
        }
      } else {
        st.altitudeM = nextAlt;
      }
    } else {
      st.isFalling = false;
      st.fallVelMps = 0;
      st.fallPeakAltM = targetFootY;
      if (Math.abs(curAlt - targetFootY) > 0.02) {
        const rate = bridgeFoot.onBridge ? 20 : 18;
        st.altitudeM = curAlt + clamp(targetFootY - curAlt, -rate * safeDt, rate * safeDt);
      } else {
        st.altitudeM = targetFootY;
      }
    }
  }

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

  // 2) Ctrl 蹲姿平滑切換 + 腿部骨折蹲下靜止加速康復 (45s -> 25s)
  const ctrlHeld = keysDown.has("ControlLeft") || keysDown.has("ControlRight") || Boolean(st._gpDive);
  const wantCrouch = !st.isJumping && ctrlHeld;
  st.isCrouching = wantCrouch;
  const targetCrouch = wantCrouch ? 1 : 0;
  st.crouchBlend = Number(st.crouchBlend || 0) + (targetCrouch - Number(st.crouchBlend || 0)) * Math.min(1, safeDt * 12.5);
  if (st.crouchBlend < 0.004) st.crouchBlend = 0;
  if (st.crouchBlend > 0.996) st.crouchBlend = 1;

  const isFractured = now < Number(st.fractureUntil || 0);
  if (isFractured && wantCrouch && mag <= 0.01) {
    // 靜止蹲下休養：1.8 倍癒合速度（45秒縮短為約 25 秒）
    st.fractureUntil = Math.max(now, Number(st.fractureUntil) - safeDt * 800);
  }

  // 3) 徒步衝刺與跳躍體力條控制（骨折鎖定衝刺／跳躍；奔跑自動回正側身）
  let canFootSprint = false;
  const exhausted = now < (st.staminaExhaustedUntil || 0);
  if (shiftHeld && !isFractured && !wantCrouch && !st.isJumping && mag > 0.01 && !exhausted && (st.stamina ?? 100) > 1 && !st.ironSightActive && (st.scopeIdx || 0) === 0) {
    canFootSprint = true;
    if (st.lean !== 0) st.lean = 0;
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

  let footSpeed = wantCrouch
    ? PC_FOOT_CROUCH_MPS
    : (canFootSprint ? PC_FOOT_SPRINT_MPS : PC_FOOT_WALK_MPS);
  if (isFractured) footSpeed *= 0.55;
  if (inShallowWade) footSpeed *= 0.78;
  if (Math.abs(st.leanBlend || 0) > 0.2) footSpeed *= 0.78;

  if (mag > 0.01 && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
    const nf = fwd / mag;
    const nr = right / mag;
    const hRad = ((st.heading || 0) * Math.PI) / 180;
    const northM = (nf * Math.cos(hRad) - nr * Math.sin(hRad)) * footSpeed * safeDt;
    const eastM = (nf * Math.sin(hRad) + nr * Math.cos(hRad)) * footSpeed * safeDt;

    const cosLat = Math.max(0.2, Math.cos((st.lat * Math.PI) / 180));
    const nextLat = st.lat + northM / METERS_PER_DEG_LAT;
    const nextLng = st.lng + eastM / (METERS_PER_DEG_LAT * cosLat);

    if (st.pcInsideBuilding) {
      const col = resolvePcInteriorMovement(st, st.lat, st.lng, nextLat, nextLng);
      st.lat = col.lat;
      st.lng = col.lng;
    } else if (isBeyondOffshoreBoundary(nextLat, nextLng)) {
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

  // 室外防卡牆自動脫困看門狗（即使站立不動、登入或重生落於建物內也會自動移出至安全路面，杜絕白牆鎖死）
  if (!st.pcInsideBuilding && !st.pcVehicleKind && (now - (st._lastSafePosCheckMs || 0)) >= 350) {
    st._lastSafePosCheckMs = now;
    if (ensurePcOutdoorSafePos(st, false)) {
      if (now - (st._lastAutoEjectToastMs || 0) >= 3500) {
        st._lastAutoEjectToastMs = now;
        deps?.showToast?.("偵測到位置卡入建築牆體，已自動回正至安全路面！", 2000);
      }
    }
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
  if (st.inIndoorCqb || (st.pcInsideBuilding && !st.pcInsideBuilding.isRooftop)) {
    deps.showToast?.("請先按 [F] 離開建築到街道上再呼叫載具！", 2000);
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

  if (st.swimming || st.underwater) {
    deps.showToast?.("水中無法呼叫計程車或載具！請先游回岸邊", 2200);
    return false;
  }

  // §3.2 副本單一載具入場規則（單次副本僅允許攜入 1 輛載具，損毀後禁止補充）
  const dgVehCheck = canSpawnVehicleInDungeon(st);
  if (!dgVehCheck.ok) {
    deps.showToast?.(dgVehCheck.reason, 2600);
    return false;
  }

  // §2.9.1 戰鬥中封鎖呼叫載具（脫戰 12 秒後恢復）
  const inActiveCombat = Boolean(
    st.inDungeon || st.inExtraction || st.inRandomZombie || (now - Number(st.lastCombatAt || 0) < 12000)
  );
  if (!st.devTestMode && inActiveCombat) {
    const remSec = Math.max(1, Math.ceil((12000 - (now - Number(st.lastCombatAt || 0))) / 1000));
    deps.showToast?.(
      (st.inDungeon || st.inExtraction || st.inRandomZombie)
        ? "副本戰鬥進行中無法呼叫載具！"
        : `交火戰鬥中無法呼叫載具（請脫戰 ${remSec} 秒後再試）`,
      2200
    );
    return false;
  }

  if (st.pcVehicleKind) {
    deps.showToast?.("請先按 [F] 下車或收起目前載具再呼叫其他載具！", 2000);
    return false;
  }

  const meta = getPcVehicleMeta(kind);
  if (!meta) return false;
  const resolvedKind = meta.kind;
  if (!Array.isArray(st.ownedPcVehicles)) st.ownedPcVehicles = [];
  if (!st.devTestMode && !st.ownedPcVehicles.includes(resolvedKind)) {
    deps.showToast?.(`尚未解鎖 ${meta.name}，請先至「榮譽積分商店」購買永久解鎖！`, 2200);
    return false;
  }

  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  const cdEnd = Number(st.pcVehicleCdUntil[resolvedKind] || 0);
  if (!st.devTestMode && now < cdEnd) {
    deps.showToast?.(`${meta.name} 整修冷卻中（剩餘 ${fmtMMSS(cdEnd - now)}）`, 2000);
    return false;
  }

  if (!st.devTestMode && (st.coins || 0) < meta.callCoins) {
    deps.showToast?.(`呼叫 ${meta.name} 需要 ${meta.callCoins} 戰爭信用（目前 ${st.coins || 0}）`, 2000);
    return false;
  }

  const head = Number(st.heading || 0);
  const isHeliCall = Boolean(meta.isHeli);
  let targetPt = null;
  let startPt = null;
  let roadPath = null;
  let arriveHead = head;

  if (isHeliCall) {
    // 嚴禁更動既有直升機高空盤旋降落邏輯
    const rawTarget = offsetLatLng(st.lat, st.lng, 10.5, normDeg(head + 16));
    const snappedTarget = snapToNearestRoadOutsideBuildings(rawTarget.lat, rawTarget.lng, 32);
    targetPt = snappedTarget?.snapped ? snappedTarget : rawTarget;
    startPt = offsetLatLng(targetPt.lat, targetPt.lng, 34, normDeg(head - 18));
    arriveHead = bearingDeg(startPt.lat, startPt.lng, targetPt.lat, targetPt.lng);
  } else {
    // §2.3.5 地面載具沿路網／前方 5~8m 安全路面生成（防卡建築、不穿牆、不陷入地下）
    const approach = buildRoadNetworkApproachPath(st.lat, st.lng, head);
    const fallbackPt = findSafeGroundSpotAhead(st.lat, st.lng, head);
    targetPt = approach?.targetPt || (Number.isFinite(approach?.targetLat) ? { lat: approach.targetLat, lng: approach.targetLng } : fallbackPt);
    startPt = approach?.startPt || (Number.isFinite(approach?.startLat) ? { lat: approach.startLat, lng: approach.startLng } : targetPt);
    roadPath = approach?.waypoints || approach?.roadPath || [startPt, targetPt];
    arriveHead = Number.isFinite(approach?.arriveHead) ? approach.arriveHead : (Number.isFinite(approach?.heading) ? approach.heading : head);
  }

  if (!st.devTestMode) {
    st.coins = Math.max(0, (st.coins || 0) - meta.callCoins);
  }

  st.pcParkedVehicle = {
    kind: resolvedKind,
    name: meta.name,
    lat: startPt.lat,
    lng: startPt.lng,
    startLat: startPt.lat,
    startLng: startPt.lng,
    targetLat: targetPt.lat,
    targetLng: targetPt.lng,
    roadPath,
    heading: arriveHead,
    startAltM: isHeliCall ? 38 : 0.15,
    altitudeM: isHeliCall ? 38 : 0.15,
    rotorRpm: isHeliCall ? 0.92 : 0,
    wheelSpinRad: 0,
    hp: meta.hp,
    maxHp: meta.hp,
    armor: meta.armor,
    maxArmor: meta.armor,
    calledAt: now,
    arriveEndAt: now + (isHeliCall ? 2600 : 1850),
  };

  deps.captureAcLedger?.();
  deps.playTone?.("ok");
  deps.showToast?.(
    isHeliCall
      ? `已呼叫「${meta.name}」自高空盤旋降落！請抬頭目視降落後走近按 [F] 登機`
      : `已呼叫「${meta.name}」沿真實路網駛往路邊停靠！請走近按 [F] 上車（[C] 切換視角）`,
    3200
  );
  deps.closeAllModals?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return true;
}

export function onPcVehicleDestroyed(customMsg = "") {
  const st = deps?.getState?.();
  if (!st || !st.pcVehicleKind) return;
  const meta = getPcVehicleMeta(st.pcVehicleKind);
  const now = deps?.now ? deps.now() : Date.now();
  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  if (meta) st.pcVehicleCdUntil[meta.kind] = now + meta.cdMs;
  if (st.inDungeon) st.dungeonVehicleUsed = true;
  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.pcVehicleVelMps = 0;
  st.pcVehicleVelRightMps = 0;
  st.pcVehicleVertVelMps = 0;
  st.pcVehicleSteerAngle = 0;
  st.pcVehiclePitchTilt = 0;
  st.pcVehicleRollTilt = 0;
  st.pcVehicleSeat = 1;
  st.pcTurretDuck = false;
  st.pcSeatSwap = null;
  st.pcVehicleZoom = 1;
  st.pcFreelookActive = false;
  st.pcFreelookYawOffset = 0;
  st.pcFreelookPitchOffset = 0;
  st.pcCoaxFiring = false;
  st.pcHeliEngineOn = false;
  st.pcHeliRotorRpm = 0;
  st.pcVehWaterFloodAt = 0;
  st.speedKmh = 0;
  st.altitudeM = 0;
  st.pcCamMode = "first";
  deps?.showToast?.(customMsg || `${meta?.name || "載具"} 已被擊毀！進入整修冷卻。`, 2400);
  deps?.updateHudDom?.();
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
    statusTxt = `駕駛中：${activeMeta.name}（${st.pcCamMode === "third" ? "第三人稱" : "車內座艙"} · 座位 ${st.pcVehicleSeat || 1}）`;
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
      操作提示：按 <b>[H]</b> 呼叫載具沿真實路網駛至路邊 → 走近按 <b>[F]</b> 上車 → <b>[Tab/滾輪]</b> 切換主武器、<b>[右鍵]</b> 獨立擊發同軸機槍、<b>[1~6]</b> 換位、<b>[Z]</b> 光學倍鏡、<b>[Alt]</b> 自由環顧、<b>[C]</b> 視角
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
          <span class="muted" style="font-size:10px;">${Math.round(v.maxSpeedMps * 3.6)} km/h · ${escHtml(v.driveLabel || "")} · ${v.seats || 1}座</span>
        </div>
        <div class="muted" style="font-size:11px;line-height:1.45;">HP ${v.hp} · 外甲 ${v.armor}${v.occupantPenetrable ? " · 乘員可被穿透" : ""}<br/>${escHtml(v.desc)}</div>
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
export function openPcSpawnMapModal({ title = "選擇 PC 部署降落地點", subtitle = "點擊地圖上任意位置選擇降落點（未死亡前登出將保留於原處）", initialLat = 25.0468, initialLng = 121.5171, onConfirm = null } = {}) {
  releasePcPointerLock();
  spawnPickerCallback = onConfirm;
  spawnPickerPos = {
    lat: Number.isFinite(initialLat) ? initialLat : 25.0468,
    lng: Number.isFinite(initialLng) ? initialLng : 121.5171,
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
