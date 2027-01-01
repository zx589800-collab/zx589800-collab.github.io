// ==========================================================
// GLOBAL AR HUNT V12 - 防作弊、行車載具保護與封包驗證模組 (anticheat.js)
// 1. 門檻全面對齊 state.js?v=12.0（載具保護 40~180 km/h、異常瞬移 >180 km/h），消除舊版 v8.6 (60/190) 衝突
// 2. 支援伺服器時間校正 (calibrateServerTime / serverNow)、GPS 瞬移檢測與 PvP／組隊共鬥／投擲物封包防偽驗證
// 3. 全面移除系統 Emoji，保留所有匯出介面供主控與戰鬥模組統一歸檔串接
// ==========================================================
import { VEHICLE_SHIELD_MIN_KMH, TELEPORT_VIOLATION_KMH } from "./state.js?v=12.0";

const DRIVE_LOCK_KMH = VEHICLE_SHIELD_MIN_KMH; // 40 km/h（與 state.js / sensors.js 單一來源對齊）
const DRIVE_UNLOCK_KMH = 30;                   // 解除行車保護遲滯門檻（防臨界跳動）
const DRIVE_HOLD_MS = 4500;                    // 觸發後最少維持 4.5 秒
const TELEPORT_KMH = TELEPORT_VIOLATION_KMH;   // 180 km/h（異常高速瞬移判定門檻）
const TELEPORT_MIN_DIST_M = 80;                // 瞬移判定最短距離
const GPS_EXEMPT_MS = 6500;                    // 切回前景後的 GPS 免檢視窗
const MAX_STRIKES = 3;                         // 累計違規次數上限
const CHEAT_LOCK_MS = 20 * 1000;               // 單次違規暫時鎖槍 20 秒
const HIT_FRESH_MS = 25 * 1000;                // 收件匣與命中事件有效時間窗

// 組隊共鬥專用事件白名單（須通過同隊 partyKey 驗證）
export const COOP_EVENTS = new Set([
  "__DG_JOIN__",
  "__DG_LEAVE__",
  "__DG_STATE__",
  "__MOB_HIT__",
  "__MOB_STUN__",
  "__MOB_ATK__",
]);

const SPECIAL_WEAPON_NAMES = new Set([
  "火箭彈",
  "40mm 榴彈",
  "破片手榴彈",
  "戰術閃光彈",
  "近戰",
  "120mm 主砲",
  "30mm 機砲",
  "20mm 機砲",
  "7.62mm 同軸機槍",
  "車載重機槍",
  "反裝甲飛彈",
  "機鼻 30mm 鍊砲",
  "70mm 火箭巢",
  "遙控機砲",
]);

let deps = null;
let timeOffsetMs = 0;
let timeCalibrated = false;

let lastGps = null;
let exemptUntil = 0;
let currentSpeedKmh = 0;
let driveLockUntil = 0;
let cheatLockUntil = 0;
let strikes = 0;
let droppedHits = 0;

export function initAntiCheat(options) {
  deps = options || null;
  resetAntiCheatSession();
}

export function resetAntiCheatSession() {
  lastGps = null;
  exemptUntil = Date.now() + GPS_EXEMPT_MS;
  currentSpeedKmh = 0;
  driveLockUntil = 0;
  cheatLockUntil = 0;
  strikes = 0;
  droppedHits = 0;
}

export function grantGpsExemption(ms = GPS_EXEMPT_MS) {
  exemptUntil = Math.max(exemptUntil, Date.now() + ms);
  lastGps = null;
}

export function serverNow() {
  return Date.now() + timeOffsetMs;
}

export async function calibrateServerTime(db, fb, uid) {
  if (!db || !fb || !uid) return false;
  try {
    const snap = await fb.getDoc(fb.doc(db, "players", uid));
    if (!snap.exists()) return false;
    const sc = snap.data()?.serverClock;
    const serverMs = typeof sc?.toMillis === "function"
      ? sc.toMillis()
      : (typeof sc?.seconds === "number" ? sc.seconds * 1000 : null);
    if (typeof serverMs === "number" && Number.isFinite(serverMs)) {
      timeOffsetMs = serverMs - Date.now();
      timeCalibrated = true;
      return true;
    }
  } catch (_) {}
  return false;
}

export function evaluateGpsSample(pos) {
  const coords = pos?.coords;
  if (!coords) return { accept: false };

  const lat = coords.latitude;
  const lng = coords.longitude;
  const acc = Number(coords.accuracy ?? 999);
  const now = Date.now();

  // 1) 模擬定位常見特徵：accuracy === 0
  if (acc === 0) {
    registerStrike("偵測到異常定位訊號 (accuracy=0)");
    return { accept: false };
  }

  // 2) 原生速度感測（若有提供且精度佳）
  const rawSpeedMs = typeof coords.speed === "number" && coords.speed >= 0 ? coords.speed : null;
  let speedKmh = rawSpeedMs !== null && acc <= 35 ? rawSpeedMs * 3.6 : null;

  // 3) 兩點位移除以時間差計算瞬時速度
  if (lastGps && deps?.distMeters) {
    const dt = (now - lastGps.ts) / 1000;
    if (dt >= 0.45) {
      const dm = deps.distMeters(lastGps.lat, lastGps.lng, lat, lng);
      const calcKmh = (dm / dt) * 3.6;

      // 異常瞬移檢測（避開剛切回前景的免檢視窗、PC 墜落白名單 isFalling、搭乘隊友載具乘客白名單與低精度漂移）
      const st = deps?.getState?.();
      const fallingExempt = Boolean(st?.platform === "pc" && st?.isFalling);
      const passengerExempt = Boolean(st?.pcPassengerDriverUid);
      if (!fallingExempt && !passengerExempt && now >= exemptUntil && acc <= 25 && lastGps.acc <= 30 && dm >= TELEPORT_MIN_DIST_M && calcKmh > TELEPORT_KMH) {
        registerStrike(`偵測到異常高速瞬移 (${Math.round(calcKmh)} km/h)`);
        lastGps = { lat, lng, acc, ts: now };
        return { accept: false };
      }

      if (speedKmh === null && acc <= 40 && dm >= 5) {
        speedKmh = calcKmh;
      }
    }
  }

  lastGps = { lat, lng, acc, ts: now };

  if (speedKmh !== null && Number.isFinite(speedKmh)) {
    currentSpeedKmh = currentSpeedKmh > 0
      ? currentSpeedKmh * 0.45 + speedKmh * 0.55
      : speedKmh;

    const sNow = serverNow();
    if (currentSpeedKmh >= DRIVE_LOCK_KMH && currentSpeedKmh <= TELEPORT_KMH) {
      driveLockUntil = Math.max(driveLockUntil, sNow + DRIVE_HOLD_MS);
    } else if (currentSpeedKmh <= DRIVE_UNLOCK_KMH && sNow >= driveLockUntil) {
      driveLockUntil = 0;
    }
  }

  return { accept: true };
}

function registerStrike(reason) {
  strikes += 1;
  const st = deps?.getState?.();
  if (st) st.cheatFlags = (st.cheatFlags || 0) + 1;

  const sNow = serverNow();
  cheatLockUntil = Math.max(cheatLockUntil, sNow + CHEAT_LOCK_MS);
  deps?.showToast?.(`[防作弊警告 ${strikes}/${MAX_STRIKES}] ${reason}`, 2800);
  deps?.onStrike?.(strikes, reason);

  if (strikes >= MAX_STRIKES) {
    deps?.onKick?.(`防作弊系統已將你移出戰場：${reason}（累計 ${strikes} 次違規）`);
  }
}

export function getActionLock(now = serverNow()) {
  if (now < cheatLockUntil) {
    const rem = Math.max(1, Math.ceil((cheatLockUntil - now) / 1000));
    return {
      locked: true,
      type: "cheat",
      banner: `[異常定位] 暫時鎖定作戰（剩 ${rem}s）`,
      toast: `[異常定位] 鎖定中（剩 ${rem}s）`,
    };
  }
  const st = deps?.getState?.();
  if (st?.platform !== "pc" && (now < driveLockUntil || (currentSpeedKmh >= DRIVE_LOCK_KMH && currentSpeedKmh <= TELEPORT_KMH))) {
    return {
      locked: true,
      type: "drive",
      banner: `[載具保護] ${Math.round(currentSpeedKmh)} km/h (40~180) · 已鎖定開火與拾取`,
      toast: `[載具保護] ${Math.round(currentSpeedKmh)} km/h 禁止作戰`,
    };
  }
  return { locked: false, type: "", banner: "", toast: "" };
}

export function validateIncomingHit(hit, state, weapons = []) {
  if (!hit || typeof hit !== "object") {
    droppedHits++;
    return false;
  }

  const now = serverNow();
  const wName = String(hit.weaponName || "");
  const dmg = Number(hit.dmg ?? 0);
  const ts = Number(hit.ts || 0);

  // 時間戳記過期或過超前檢查（容忍 12 秒時鐘誤差）
  if (ts > 0 && (now - ts > HIT_FRESH_MS || ts - now > 12000)) {
    droppedHits++;
    return false;
  }

  // 1) 系統結算封包：擊殺確認 / 隊友遊戲幣平分
  if (wName === "__KILL_CONFIRM__") {
    if (!hit.from || hit.from === state?.uid) { droppedHits++; return false; }
    return true;
  }
  if (wName === "__PARTY_COIN__") {
    if (!hit.from || dmg < 0 || dmg > 60) { droppedHits++; return false; }
    return true;
  }

  // 2) 組隊共鬥副本封包（僅允許同小隊成員互傳）
  if (COOP_EVENTS.has(wName)) {
    if (!hit.from || hit.from === state?.uid) { droppedHits++; return false; }
    const sameParty = Boolean(state?.partyKey && hit.partyKey && hit.partyKey === state.partyKey);
    if (!sameParty) {
      droppedHits++;
      return false;
    }
    if (wName === "__MOB_HIT__") {
      if (!Number.isFinite(dmg) || dmg <= 0 || dmg > 350) { droppedHits++; return false; }
      return true;
    }
    if (wName === "__MOB_ATK__") {
      if (!Number.isFinite(dmg) || dmg <= 0 || dmg > 180) { droppedHits++; return false; }
      return true;
    }
    if (!Number.isFinite(dmg) || dmg < 0 || dmg > 10) { droppedHits++; return false; }
    return true;
  }

  // 3) 一般 PvP 槍枝、榴彈、手榴彈與火箭傷害封包
  if (!Number.isFinite(dmg) || dmg <= 0 || dmg > 350) {
    droppedHits++;
    return false;
  }
  const validWeapon = SPECIAL_WEAPON_NAMES.has(wName) || weapons.some((w) => w.name === wName);
  if (!validWeapon) {
    droppedHits++;
    return false;
  }
  return true;
}

export function getAntiCheatStats() {
  return {
    speedKmh: Math.round(currentSpeedKmh),
    isDriving: (currentSpeedKmh >= DRIVE_LOCK_KMH && currentSpeedKmh <= TELEPORT_KMH) || serverNow() < driveLockUntil,
    strikes,
    maxStrikes: MAX_STRIKES,
    droppedHits,
    timeCalibrated,
    offsetSec: (timeOffsetMs / 1000).toFixed(1),
  };
}
