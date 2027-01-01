// ==========================================================
// GLOBAL AR HUNT V11.5 - 純本機 AI 人形偵測、前鏡自拍預覽、配件色塊建檔、360° 空間掃描與四階段樓梯上下樓判定 (vision_ai.js)
// 1. 升級 V11.5 四階段 AI 室內樓梯狀態機 (idle -> approaching -> climbing -> landing_check)：
//    結合 >=4 條重複水平階梯邊緣 + sensors.js 垂直步態防手晃過濾 (getStepTelemetry) + 3 秒內 75°~180° 兩段式轉折平台合併 + 1.5 秒平走／駐足結算 + 6 秒防誤觸冷卻，徹底解決手持晃動誤觸與透天厝緊鄰樓梯連跳兩層問題
// 2. 串接樓道戰鬥鎖層保護 (state.combatFloorLockUntil / state.onStairwell / state.stairwellGraceUntil)：開火或受擊期間自動凍結換層並維持樓道寬限期，杜絕樓道交火異常
// 3. 全面對齊 V11.5 版本查詢字串，清除所有 Emoji 並改用純淨文字與原創像素圖示 (pixel_icons.js)
// 4. 完整保留前鏡頭自拍預覽、3 秒倒數快門、配件 HSV 色塊建檔、360° 掃描鎖定與全部既有匯出介面
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters, fmtMMSS, escHtml } from "./utils.js?v=11.5";
import { playTone } from "./audio.js?v=11.5";
import { compareClothingSig } from "./ai_matcher.js?v=11.5";
import { state, nowMs, COVER_DETECT_KEY } from "./state.js?v=11.5";
import { isPointInsideAnyBuilding } from "./buildings.js?v=11.5";
import { getStepTelemetry } from "./sensors.js?v=11.5";
import { pxIconHtml } from "./pixel_icons.js?v=11.5";

const BIN_NAMES_ZH = ["黑", "灰", "白", "紅", "橘", "黃", "綠", "青", "藍", "紫", "粉", "棕"];
const BIN_CSS_COLORS = ["#111827", "#6b7280", "#f8fafc", "#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#a855f7", "#ec4899", "#854d0e"];
const CLOTHING_SIG_STORAGE_KEY = "ar_clothing_sig_v12";
const ACC_ZONE_LABELS = {
  none: "不使用配件識別",
  arm: "臂章／袖帶",
  head: "帽子／頭帶",
  chest: "胸章／背心",
};
const COVER_USER_OFF_KEY = "ar_cover_user_off_v11";

function persistClothingSigLocal(sig) {
  try {
    if (sig && typeof sig === "object") {
      localStorage.setItem(CLOTHING_SIG_STORAGE_KEY, JSON.stringify(sig));
    } else {
      localStorage.removeItem(CLOTHING_SIG_STORAGE_KEY);
    }
  } catch (_) {}
}

function topBinCssColor(hist) {
  if (!Array.isArray(hist) || hist.length === 0) return "";
  let bestIdx = -1;
  let bestVal = 0;
  for (let i = 0; i < Math.min(hist.length, BIN_CSS_COLORS.length); i++) {
    const v = Number(hist[i]) || 0;
    if (v > bestVal) { bestVal = v; bestIdx = i; }
  }
  return bestIdx >= 0 && bestVal > 0.04 ? BIN_CSS_COLORS[bestIdx] : "";
}

function buildClothingSwatchDotsHtml(sig) {
  if (!sig || typeof sig !== "object") return "";
  const dots = [];
  const uCol = topBinCssColor(sig.u);
  const lCol = topBinCssColor(sig.l);
  const aCol = topBinCssColor(sig.acc);
  if (uCol) dots.push(`<span class="cloth-swatch-dot" title="上衣主色" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${uCol};border:1px solid rgba(255,255,255,0.65);vertical-align:middle;margin-right:3px;"></span>`);
  if (lCol) dots.push(`<span class="cloth-swatch-dot" title="下身主色" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${lCol};border:1px solid rgba(255,255,255,0.65);vertical-align:middle;margin-right:3px;"></span>`);
  if (aCol) dots.push(`<span class="cloth-swatch-dot" title="配件主色" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${aCol};border:1px solid #fde047;vertical-align:middle;margin-right:3px;"></span>`);
  return dots.join("");
}

export const FLOOR_COMBAT_LOCK_MS = 30 * 1000;
export const MANUAL_FLOOR_COOLDOWN_MS = 10 * 60 * 1000;
const MANUAL_FLOOR_BURST_MS = 20 * 1000;
const FIRE_MOTION_IGNORE_MS = 1800;

// ── V11.5 四階段樓梯狀態機常數 ──
const STAIR_APPROACH_MS = 600;            // 進入爬梯前防抖確認
const STAIR_MIN_EDGE_TRANSITIONS = 4;     // 至少 4 條重複水平階梯邊緣（排除桌緣／書櫃／百葉誤判）
const STAIR_MIN_EDGE_SCORE = 5.2;
const STAIR_FLOOR_STEP_BUDGET = 12;       // 單層完整樓梯步數門檻（約 12~16 步）
const STAIR_FULL_FLIGHT_MAX_STEPS = 18;   // 連續直行跨層上限
const STAIR_MIN_COMMIT_STEPS = 6;         // 單段最短有效爬梯步數
const STAIR_LANDING_TURN_WINDOW_MS = 3000;// 3 秒內 75°~180° 轉折視為同層兩段式後半段
const STAIR_FLAT_SETTLE_MS = 1500;        // 平走／駐足 1.5 秒後結算單層變更
const FLOOR_AUTO_COOLDOWN_MS = 6000;      // 換層後 6 秒冷卻（解決透天緊鄰樓梯連跳）
const STAIRWELL_GRACE_MS = 4500;          // 離開樓梯後保留短暫樓道戰鬥寬限期

let deps = {
  showToast: () => {},
  syncSelf: () => {},
  hasCameraStream: () => false,
  isPveBusy: () => false,
  switchCameraFacing: async () => false,
  restoreBattleCamera: async () => false,
  getCameraMeta: () => ({ isFront: false, facingMode: "environment" }),
};

let aiModel = null;
let aiLoading = false;
let aiDetectBusy = false;
let lastAiDetectMs = 0;
let lastAiResultMs = 0;

let clothSampleCanvas = null;
let clothSampleCtx = null;

// ── 自拍建檔即時預覽與倒數快門狀態 ──
let scanPreviewActive = false;
let scanPreviewRaf = 0;
let scanCountdownTimer = null;
let scanCountdownSec = 0;
let scanFrozenUntil = 0;
let scanGuideMode = "person"; // "person" | "accessory"

let coverSampleCanvas = null;
let coverSampleCtx = null;
let lastCoverSampleMs = 0;
let coverAmbientMean = null;
let coverDarkStreak = 0;

// ── 輕量環境、門框與樓梯取樣畫布（24x18，低耗能） ──
let envSampleCanvas = null;
let envSampleCtx = null;
let lastEnvSampleMs = 0;
let lastCamEnvMetrics = {
  skyRatio: 0,
  blueSkyRatio: 0,
  overcastSkyRatio: 0,
  topDarkRatio: 0,
  topCeilingRatio: 0,
  topLampRatio: 0,
  topGreenRatio: 0,
  topStd: 0,
  topMean: 110,
  fullMean: 110,
  edgeScore: 0,
  stairScore: 0,
  stairTransitions: 0,
  bestDoorX: 0.5,
  warmRatio: 0,
  lowLight: false,
  valid: false,
};

// ── V11.5 四階段樓梯偵測與方向慣性輔助狀態 ──
let motionListenerBound = false;
const gravEst = { x: 0, y: 9.8, z: 0, ready: false };
let lastVertSampleAt = 0;
let lastVertPeakAt = 0;
let prevVertNegDip = 0;
let stairUpBias = 0;
let stairDownBias = 0;
let lastStairStepCheckMs = 0;
let floorAutoCooldownUntil = 0;
let lastFloorBoundHintAt = 0;

const stairFsm = {
  phase: "idle", // "idle" | "approaching" | "climbing" | "landing_check"
  dir: "",       // "up" | "down"
  approachMs: 0,
  climbActiveMs: 0,
  startStepCount: 0,
  stepsTaken: 0,
  flightStartHeading: 0,
  flightHalf: 1,
  turnMerged: false,
  lostVisualSince: 0,
  landingEnteredAt: 0,
};

// ── 360° 掃描狀態（36 扇區多源轉向追蹤：角速度陀螺儀＋方向感測＋64x36 光流備援） ──
let spaceScan = {
  active: false,
  accumDeg: 0,
  lastHeading: null,
  virtualHeading: 0,
  sectors: new Uint8Array(36),
  sensorDeg: 0,
  flowDeg: 0,
  sourceLabel: "等待轉動",
  lastMotionTs: 0,
  lastMotionUpdateAt: 0,
  lastOrientUpdateAt: 0,
  lastRawAlpha: null,
  lastFlowSampleAt: 0,
  flowPrevCols: null,
  startedAt: 0,
  startLat: null,
  startLng: null,
  lastSampleAt: 0,
  indoorVotes: 0,
  outdoorVotes: 0,
  doorCandidates: [],
  stairCandidates: [],
  completed: false,
  lockedSuggestion: null,
};

let scanFlowCanvas = null;
let scanFlowCtx = null;
let scanMotionHandler = null;
let scanOrientHandler = null;
let scanOrientAbsHandler = null;

let lastDynamicEnvCheckMs = 0;
let dynamicEnvStreakMode = "";
let dynamicEnvStreakCount = 0;

function resetStairDetectorState(clearStairwell = true) {
  stairUpBias = 0;
  stairDownBias = 0;
  prevVertNegDip = 0;
  stairFsm.phase = "idle";
  stairFsm.dir = "";
  stairFsm.approachMs = 0;
  stairFsm.climbActiveMs = 0;
  stairFsm.startStepCount = 0;
  stairFsm.stepsTaken = 0;
  stairFsm.flightHalf = 1;
  stairFsm.turnMerged = false;
  stairFsm.lostVisualSince = 0;
  stairFsm.landingEnteredAt = 0;
  state.floorTransitionDir = "";
  state.floorTransitionUntil = 0;
  if (clearStairwell) {
    state.onStairwell = false;
  }
}

export function getStairFsmDebug() {
  return {
    phase: stairFsm.phase,
    dir: stairFsm.dir,
    stepsTaken: stairFsm.stepsTaken,
    flightHalf: stairFsm.flightHalf,
    turnMerged: stairFsm.turnMerged,
    onStairwell: Boolean(state.onStairwell),
    cooldownRemainMs: Math.max(0, floorAutoCooldownUntil - nowMs()),
  };
}

function isFiringRecoilWindow(now = nowMs()) {
  if (state.firing) return true;
  const lastShot = Math.max(Number(state.lastFireAt || 0), Number(state.lastShotMs || 0));
  return lastShot > 0 && (now - lastShot) < FIRE_MOTION_IGNORE_MS;
}

function isCombatFloorLocked(now = nowMs()) {
  return now < (state.combatFloorLockUntil || 0) || isFiringRecoilWindow(now);
}

function isGunAnimBusy(now = nowMs()) {
  if (state.firing) return true;
  if ((state.reloadingUntil || 0) > now || state.pumpReloadActive) return true;
  const lastShot = Math.max(Number(state.lastFireAt || 0), Number(state.lastShotMs || 0));
  return lastShot > 0 && (now - lastShot) < 450;
}

// 僅提供上下樓方向輔助傾向（實際步數與防手晃由 sensors.js getStepTelemetry 統一驗證）
function handleFloorMotionEvent(e) {
  if (!state.inGame || state.aiMode !== "indoor") return;
  const ag = e?.accelerationIncludingGravity;
  if (!ag || (!Number.isFinite(ag.x) && !Number.isFinite(ag.y) && !Number.isFinite(ag.z))) return;
  const gx = Number(ag.x) || 0;
  const gy = Number(ag.y) || 0;
  const gz = Number(ag.z) || 0;

  if (!gravEst.ready) {
    gravEst.x = gx; gravEst.y = gy; gravEst.z = gz; gravEst.ready = true;
    return;
  }
  const alpha = 0.86;
  gravEst.x = gravEst.x * alpha + gx * (1 - alpha);
  gravEst.y = gravEst.y * alpha + gy * (1 - alpha);
  gravEst.z = gravEst.z * alpha + gz * (1 - alpha);

  const gMag = Math.hypot(gravEst.x, gravEst.y, gravEst.z);
  if (gMag < 3.0) return;

  const now = nowMs();
  if (isCombatFloorLocked(now)) {
    prevVertNegDip = 0;
    return;
  }

  const tel = getStepTelemetry(now);
  if (tel.isShaking) {
    prevVertNegDip = 0;
    return;
  }

  const acc = e?.acceleration;
  const lx = (acc && Number.isFinite(acc.x)) ? Number(acc.x) : (gx - gravEst.x);
  const ly = (acc && Number.isFinite(acc.y)) ? Number(acc.y) : (gy - gravEst.y);
  const lz = (acc && Number.isFinite(acc.z)) ? Number(acc.z) : (gz - gravEst.z);

  const aVert = (lx * gravEst.x + ly * gravEst.y + lz * gravEst.z) / gMag;
  const horizMag = Math.hypot(
    lx - (aVert * gravEst.x) / gMag,
    ly - (aVert * gravEst.y) / gMag,
    lz - (aVert * gravEst.z) / gMag
  );

  // 水平晃動大於垂直衝量代表手持甩動，直接忽略
  if (horizMag > Math.abs(aVert) * 1.35 + 1.2) {
    prevVertNegDip = 0;
    return;
  }

  lastVertSampleAt = now;
  if (aVert < -1.15) {
    prevVertNegDip = Math.min(prevVertNegDip, aVert);
  }
  if (aVert > 1.55 && now - lastVertPeakAt >= 360) {
    lastVertPeakAt = now;
    const dropMag = Math.abs(prevVertNegDip);
    const pitch = Number.isFinite(state.pitch) ? state.pitch : 0;
    if (dropMag >= 2.0 && aVert >= 2.1) {
      stairDownBias = Math.min(10, stairDownBias + (pitch <= -20 ? 1.35 : 0.90));
    } else if (aVert >= 1.6 && dropMag <= 1.75) {
      stairUpBias = Math.min(10, stairUpBias + (pitch >= -14 ? 1.15 : 0.70));
    }
    prevVertNegDip = 0;
  }
}

export function initVisionAi(options = {}) {
  deps = { ...deps, ...options };
  if (!Array.isArray(state.aiEntryPortals)) state.aiEntryPortals = [];
  if (!state.aiEnvSuggestion) state.aiEnvSuggestion = { mode: "unknown", confidence: 0, reason: "" };
  if (typeof state.maxFloor !== "number") state.maxFloor = 1;
  if (typeof state.minBasement !== "number") state.minBasement = 0;
  if (typeof state.aiDetectFailed !== "boolean") state.aiDetectFailed = false;
  if (!state.aiDetectStatus) state.aiDetectStatus = "off";
  if (typeof state.aiLowLight !== "boolean") state.aiLowLight = false;
  if (typeof state.floorTransitionDir !== "string") state.floorTransitionDir = "";
  if (typeof state.floorTransitionUntil !== "number") state.floorTransitionUntil = 0;
  if (typeof state.onStairwell !== "boolean") state.onStairwell = false;
  if (typeof state.stairwellGraceUntil !== "number") state.stairwellGraceUntil = 0;
  if (typeof state.combatFloorLockUntil !== "number") state.combatFloorLockUntil = 0;
  if (typeof state.lastManualFloorCalibAt !== "number") state.lastManualFloorCalibAt = 0;
  if (typeof state.manualFloorBurstUntil !== "number") state.manualFloorBurstUntil = 0;
  if (typeof state.accessoryScanZone !== "string") state.accessoryScanZone = "arm";

  if (typeof state.coverUserDisabled !== "boolean") {
    try { state.coverUserDisabled = localStorage.getItem(COVER_USER_OFF_KEY) === "1"; }
    catch (_) { state.coverUserDisabled = false; }
  }

  if (typeof window !== "undefined" && !motionListenerBound && window.DeviceMotionEvent) {
    motionListenerBound = true;
    try { window.addEventListener("devicemotion", handleFloorMotionEvent, { passive: true }); }
    catch (_) {}
  }
}

export function setCoverUserDisabled(disabledByUser) {
  state.coverUserDisabled = Boolean(disabledByUser);
  try { localStorage.setItem(COVER_USER_OFF_KEY, state.coverUserDisabled ? "1" : "0"); } catch (_) {}
}

export function resetCoverSampleState() {
  coverAmbientMean = null;
  coverDarkStreak = 0;
}

function isCameraInSwitchCooldown(now = nowMs()) {
  return Boolean(state.cameraSwitching) || now < (state.cameraSwitchCoolUntil || 0);
}

function isActivePveCombat() {
  if (state.inDungeon) return true;
  if (deps.isPveBusy?.()) return true;
  if (Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length > 0) {
    for (let i = 0; i < state.dungeonEnemies.length; i++) {
      const m = state.dungeonEnemies[i];
      if (m && m.hp > 0 && (m.isZombieHordeMob || m.isSkirmishMob)) return true;
    }
  }
  return false;
}

// ── 樓層格式化、上下界設定、手動校正防作弊鎖與換層空間重設 ──
export function formatFloorLabel(floor) {
  const n = Math.round(Number(floor) || 1);
  if (n < 0) return `B${Math.abs(n)}F`;
  return `${Math.max(1, n)}F`;
}

export function setSpaceFloorBounds(maxFloorInput, minBasementInput) {
  const rawMax = Math.round(Number(maxFloorInput));
  const rawMinB = Math.round(Number(minBasementInput));
  const maxFloor = Number.isFinite(rawMax) ? clamp(rawMax <= 1 ? 1 : rawMax, 1, 99) : (state.maxFloor || 1);
  const minBasement = Number.isFinite(rawMinB) ? clamp(rawMinB <= 0 ? 0 : rawMinB, 0, 10) : (state.minBasement || 0);
  state.maxFloor = maxFloor;
  state.minBasement = minBasement;
  const minAllowed = minBasement > 0 ? -minBasement : 1;
  let cur = Math.round(Number(state.floor) || 1);
  if (cur === 0) cur = 1;
  cur = clamp(cur, minAllowed, maxFloor);
  state.floor = cur;
  syncAiModeUi();
  return { maxFloor, minBasement, floor: cur };
}

export function resetFloorSpacePortals(floor = state.floor || 1) {
  const keptStairs = (Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [])
    .filter((p) => p && p.kind === "stairs")
    .slice(0, 2)
    .map((p) => ({ ...p, floor }));
  state.aiEntryPortals = keptStairs;
  spaceScan.doorCandidates = [];
  spaceScan.stairCandidates = [];
  return state.aiEntryPortals;
}

export function canManuallyAdjustFloor(now = nowMs()) {
  if (state.devTestMode) return { ok: true, reason: "", remainMs: 0 };
  const dmgLeft = FLOOR_COMBAT_LOCK_MS - (now - (state.lastDamagedAt || 0));
  const fireLeft = FLOOR_COMBAT_LOCK_MS - (now - (state.lastFireAt || 0));
  const combatLeft = Math.max(dmgLeft, fireLeft);
  if (combatLeft > 0) {
    return {
      ok: false,
      lockType: "combat",
      remainMs: combatLeft,
      reason: `戰鬥鎖定中（剩 ${fmtMMSS(combatLeft)}）不可手動改樓層`,
    };
  }
  const inBurst = now < (state.manualFloorBurstUntil || 0);
  const cdLeft = (state.lastManualFloorCalibAt || 0) + MANUAL_FLOOR_COOLDOWN_MS - now;
  if (!inBurst && state.lastManualFloorCalibAt > 0 && cdLeft > 0) {
    return {
      ok: false,
      lockType: "cooldown",
      remainMs: cdLeft,
      reason: `校正冷卻中（剩 ${fmtMMSS(cdLeft)}）`,
    };
  }
  return { ok: true, reason: "", remainMs: 0 };
}

export function setSpaceFloor(nextFloor, silent = false) {
  const maxFloor = Math.max(1, Number(state.maxFloor) || 1);
  const minBasement = Math.max(0, Number(state.minBasement) || 0);
  const minAllowed = minBasement > 0 ? -minBasement : 1;
  const prevFloor = Math.round(Number(state.floor) || 1);
  let f = Math.round(Number(nextFloor) || 1);
  if (f === 0) f = prevFloor > 0 && minBasement > 0 ? -1 : 1;
  f = clamp(f, minAllowed, maxFloor);
  state.floor = f;

  if (prevFloor !== f && state.aiMode === "indoor") {
    resetFloorSpacePortals(f);
  }

  syncAiModeUi();
  if (!silent) deps.showToast(`目前樓層已設定為 ${formatFloorLabel(f)}`, 1400);
  deps.syncSelf?.(true);
  return f;
}

export function adjustSpaceFloor(delta = 1, silent = false) {
  const d = Math.round(Number(delta) || 0);
  const cur = Math.round(Number(state.floor) || 1);
  const minBasement = Math.max(0, Number(state.minBasement) || 0);
  if (cur === 1 && d < 0) {
    return setSpaceFloor(minBasement > 0 ? -1 : 1, silent);
  }
  if (cur === -1 && d > 0) {
    return setSpaceFloor(1, silent);
  }
  return setSpaceFloor(cur + d, silent);
}

export function manualAdjustSpaceFloor(delta = 1, opts = {}) {
  const now = nowMs();
  if (!opts.bypassLock) {
    const check = canManuallyAdjustFloor(now);
    if (!check.ok) {
      deps.showToast(check.reason, 2000);
      syncAiModeUi();
      return { ok: false, floor: state.floor, reason: check.reason };
    }
    if (now >= (state.manualFloorBurstUntil || 0)) {
      state.lastManualFloorCalibAt = now;
      state.manualFloorBurstUntil = now + MANUAL_FLOOR_BURST_MS;
    }
  }
  const f = adjustSpaceFloor(delta, Boolean(opts.silent));
  if (!opts.silent) {
    deps.showToast(`已校正為 ${formatFloorLabel(f)}（20 秒內可微調，結束後進入 10 分鐘冷卻）`, 1800);
  }
  syncAiModeUi();
  return { ok: true, floor: f };
}

// ── 輕量鏡頭特徵取樣：收緊陰天天空門檻，強化水平階梯邊緣重複性檢核 ──
function sampleEnvCameraMetrics(force = false) {
  const now = nowMs();
  if (isCameraInSwitchCooldown(now) || scanPreviewActive) return lastCamEnvMetrics;
  const isIndoor = state.aiMode === "indoor";
  const minInterval = isIndoor
    ? (state.vrMode ? 550 : 420)
    : ((state.vrMode || state.aiLowLight) ? 1400 : 950);
  if (!force && now - lastEnvSampleMs < minInterval) return lastCamEnvMetrics;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth || !deps.hasCameraStream()) {
    return lastCamEnvMetrics;
  }
  lastEnvSampleMs = now;

  if (!envSampleCanvas) {
    envSampleCanvas = document.createElement("canvas");
    envSampleCanvas.width = 24;
    envSampleCanvas.height = 18;
    envSampleCtx = envSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!envSampleCtx) return lastCamEnvMetrics;

  try {
    const W = 24, H = 18;
    envSampleCtx.drawImage(video, 0, 0, W, H);
    const data = envSampleCtx.getImageData(0, 0, W, H).data;

    let topSum = 0, topSqSum = 0, topCnt = 0;
    let blueSkyPixels = 0, overcastSkyPixels = 0, topDarkPixels = 0;
    let topCeilingPixels = 0, topLampPixels = 0, topGreenPixels = 0;
    let fullSum = 0, warmPixels = 0;
    const midColLums = new Float32Array(W);
    const botColLums = new Float32Array(W);
    const rowMidLums = new Float32Array(H);
    const rowLeftLums = new Float32Array(H);
    const rowRightLums = new Float32Array(H);
    const colSkyPixels = new Uint8Array(W);

    for (let y = 0; y < H; y++) {
      let rowSum = 0, rowCnt = 0;
      let leftSum = 0, leftCnt = 0;
      let rightSum = 0, rightCnt = 0;
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        fullSum += lum;
        if (r > b + 12 && lum > 50 && lum < 235) warmPixels += 1;

        // 嚴格區分「真實藍天（需具飽和藍色差，防白牆／冷白 LED 誤判）」與「高亮度陰天天光」
        const isBlueSky = b > r + 22 && b > g + 4 && b > 115 && lum > 90 && ((b - r) / b) >= 0.14;
        const isBrightOvercastSky = !isBlueSky && lum > 224 && b >= r + 3 && Math.abs(r - g) < 12;

        if (x >= 3 && x <= W - 4) {
          rowSum += lum;
          rowCnt += 1;
          if (x < W / 2) { leftSum += lum; leftCnt += 1; }
          else { rightSum += lum; rightCnt += 1; }
        }
        if (y >= 4 && y <= 11) {
          midColLums[x] += lum / 8;
          if (isBlueSky || isBrightOvercastSky) colSkyPixels[x] += 1;
        } else if (y >= 12 && y <= 17) {
          botColLums[x] += lum / 6;
        }

        if (y < 6) {
          topSum += lum;
          topSqSum += lum * lum;
          topCnt += 1;
          if (isBlueSky) blueSkyPixels += 1;
          else if (isBrightOvercastSky) overcastSkyPixels += 1;
          if (lum < 38) topDarkPixels += 1;

          const sat = Math.max(r, g, b) - Math.min(r, g, b);
          const isGreenLeaf = g > r + 10 && g > b + 8 && lum >= 28;
          if (isGreenLeaf) topGreenPixels += 1;
          // 室內天花板／白牆／輕鋼架反光像素（低飽和中性或微暖，排除藍天、綠葉、漆黑夜空與過曝燈面）
          if (!isBlueSky && !isGreenLeaf && lum >= 62 && lum <= 218 && sat < 42 && !(b > r + 14)) {
            topCeilingPixels += 1;
          }
          // 室內平板燈／日光燈管高亮區塊
          if (lum >= 222 && sat < 35) {
            topLampPixels += 1;
          }
        }
      }
      rowMidLums[y] = rowCnt > 0 ? rowSum / rowCnt : 0;
      rowLeftLums[y] = leftCnt > 0 ? leftSum / leftCnt : 0;
      rowRightLums[y] = rightCnt > 0 ? rightSum / rightCnt : 0;
    }

    let maxDoorScore = 0;
    let bestDoorX = 0.5;
    for (let x = 3; x < W - 4; x++) {
      const midLeft = Math.abs(midColLums[x] - midColLums[x - 2]);
      const midRight = Math.abs(midColLums[x] - midColLums[x + 2]);
      const midCenter = Math.abs(midColLums[x] - (midColLums[x - 2] + midColLums[x + 2]) * 0.5);
      const midEdge = Math.max(midLeft, midRight) * 0.45 + midCenter * 0.55;

      const botLeft = Math.abs(botColLums[x] - botColLums[x - 2]);
      const botRight = Math.abs(botColLums[x] - botColLums[x + 2]);
      const botCenter = Math.abs(botColLums[x] - (botColLums[x - 2] + botColLums[x + 2]) * 0.5);
      const botEdge = Math.max(botLeft, botRight) * 0.45 + botCenter * 0.55;

      const sillEdge = Math.abs(midColLums[x] - botColLums[x]);
      const reachesFloor = botEdge >= 14 && botEdge >= midEdge * 0.45;
      const looksLikeWindowSill = sillEdge > 24 && botEdge < midEdge * 0.68;
      const looksLikeBrightWindow = (midColLums[x] > 188 && sillEdge > 18) || colSkyPixels[x] >= 2;

      if (reachesFloor && !looksLikeWindowSill && !looksLikeBrightWindow) {
        const doorScore = midEdge * 0.5 + botEdge * 0.5;
        if (doorScore > maxDoorScore) {
          maxDoorScore = doorScore;
          bestDoorX = (x + 0.5) / W;
        }
      }
    }

    // V11.5 強化水平重複階梯邊緣偵測（要求左右半幅方向一致，排除局部雜物誤判）
    let stairTransitions = 0;
    let stairStrength = 0;
    let prevSign = 0;
    for (let y = 3; y < H - 1; y++) {
      const diff = rowMidLums[y + 1] - rowMidLums[y];
      const diffL = rowLeftLums[y + 1] - rowLeftLums[y];
      const diffR = rowRightLums[y + 1] - rowRightLums[y];
      const horizConsistent = (diffL * diffR) > 0 && Math.min(Math.abs(diffL), Math.abs(diffR)) >= 2.2;
      if (Math.abs(diff) >= 4.0 && horizConsistent) {
        const sign = diff > 0 ? 1 : -1;
        if (prevSign !== 0 && sign !== prevSign) {
          stairTransitions += 1;
          stairStrength += Math.abs(diff);
        }
        prevSign = sign;
      }
    }
    const stairScore = stairTransitions >= STAIR_MIN_EDGE_TRANSITIONS ? stairStrength / stairTransitions : 0;

    const total = W * H;
    const fullMean = fullSum / total;
    const lowLight = fullMean < 58;
    state.aiLowLight = lowLight;

    const topMean = topCnt > 0 ? topSum / topCnt : 110;
    const topVar = topCnt > 0 ? Math.max(0, (topSqSum / topCnt) - topMean * topMean) : 0;
    const topStd = Math.sqrt(topVar);
    const blueSkyRatio = topCnt > 0 ? blueSkyPixels / topCnt : 0;
    const overcastSkyRatio = topCnt > 0 ? overcastSkyPixels / topCnt : 0;
    const topDarkRatio = topCnt > 0 ? topDarkPixels / topCnt : 0;
    const topCeilingRatio = topCnt > 0 ? topCeilingPixels / topCnt : 0;
    const topLampRatio = topCnt > 0 ? topLampPixels / topCnt : 0;
    const topGreenRatio = topCnt > 0 ? topGreenPixels / topCnt : 0;

    lastCamEnvMetrics = {
      skyRatio: blueSkyRatio + overcastSkyRatio,
      blueSkyRatio,
      overcastSkyRatio,
      topDarkRatio,
      topCeilingRatio,
      topLampRatio,
      topGreenRatio,
      topStd,
      topMean,
      fullMean,
      warmRatio: warmPixels / total,
      edgeScore: maxDoorScore,
      stairScore,
      stairTransitions,
      bestDoorX,
      lowLight,
      valid: true,
    };
    if (coverAmbientMean == null) coverAmbientMean = Math.max(fullMean, 12);
  } catch (_) {}

  return lastCamEnvMetrics;
}

// ── V11.5 單層結算（含建築上下界防呆、6 秒冷卻與樓道寬限期） ──
function commitAutoFloorChange(delta, now) {
  const curFloor = Math.round(Number(state.floor || 1));
  const maxFloor = Math.max(1, Number(state.maxFloor) || 1);
  const minBasement = Math.max(0, Number(state.minBasement) || 0);
  const minAllowed = minBasement > 0 ? -minBasement : 1;

  let targetFloor = curFloor + delta;
  if (curFloor === 1 && delta < 0) targetFloor = minBasement > 0 ? -1 : 1;
  else if (curFloor === -1 && delta > 0) targetFloor = 1;
  targetFloor = clamp(targetFloor, minAllowed, maxFloor);

  resetStairDetectorState(true);
  state.stairwellGraceUntil = now + STAIRWELL_GRACE_MS;

  if (targetFloor === curFloor) {
    if (now - lastFloorBoundHintAt >= 12000) {
      lastFloorBoundHintAt = now;
      const limitTxt = delta > 0 ? `最高 ${formatFloorLabel(maxFloor)}` : `最低 ${formatFloorLabel(minAllowed)}`;
      deps.showToast(`偵測到${delta > 0 ? "上樓" : "下樓"}動作，但建築範圍已設為${limitTxt}（可於設定 → AI/羅盤調整）`, 2400);
    }
    floorAutoCooldownUntil = now + 3000;
    return false;
  }

  setSpaceFloor(targetFloor, true);
  floorAutoCooldownUntil = now + FLOOR_AUTO_COOLDOWN_MS;
  deps.showToast(`AI 偵測到${delta > 0 ? "上樓" : "下樓"}：已自動切換至 ${formatFloorLabel(targetFloor)}`, 2200);
  deps.syncSelf?.(true);
  return true;
}

// ── V11.5 四階段 AI 室內樓梯上下樓偵測（防手晃＋兩段式轉折合併＋透天緊鄰防連跳＋樓道戰鬥鎖層） ──
export function stepFloorTransitionDetection(now = nowMs()) {
  if (!state.inGame || state.aiMode !== "indoor" || isCameraInSwitchCooldown(now) || scanPreviewActive) {
    if (state.floorTransitionDir && now >= (state.floorTransitionUntil || 0)) {
      state.floorTransitionDir = "";
    }
    if (state.aiMode !== "indoor") {
      state.onStairwell = false;
    }
    return;
  }

  const dtMs = lastStairStepCheckMs > 0 ? clamp(now - lastStairStepCheckMs, 40, 1000) : 240;
  if (now - lastStairStepCheckMs < 200) return;
  lastStairStepCheckMs = now;

  const decay = Math.exp(-dtMs / 4600);
  stairUpBias *= decay;
  stairDownBias *= decay;

  const tel = getStepTelemetry(now);
  const cam = sampleEnvCameraMetrics(false);
  const curH = Number.isFinite(state.heading) ? state.heading : 0;
  const pitch = Number.isFinite(state.pitch) ? state.pitch : 0;

  // 1) 樓道戰鬥鎖層保護：開火或受擊 6 秒內禁止自動跳層，但保留樓道狀態與寬限期以支援 ±1 層視覺互射
  if (isCombatFloorLocked(now)) {
    if (stairFsm.phase === "climbing" || stairFsm.phase === "landing_check") {
      state.onStairwell = true;
      state.stairwellGraceUntil = Math.max(state.stairwellGraceUntil || 0, now + STAIRWELL_GRACE_MS);
    }
    return;
  }

  // 2) 晃動拒絕：純手持甩動直接阻斷進入樓梯偵測（但不打斷已進入的平地結算）
  if (tel.isShaking) {
    if (stairFsm.phase === "approaching") {
      resetStairDetectorState(true);
    }
    return;
  }

  const hasStairVisual = Boolean(
    cam.valid
    && cam.stairTransitions >= STAIR_MIN_EDGE_TRANSITIONS
    && cam.stairScore >= STAIR_MIN_EDGE_SCORE
  );
  const nearStairPortal = (Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : []).some(
    (p) => p && p.kind === "stairs" && Math.abs(diffDeg(curH, p.headingDeg ?? curH)) <= 62
  );
  const stairPitch = pitch >= -72 && pitch <= 36;
  const realWalking = tel.isWalkingGait || (tel.recentCount >= 2 && (now - tel.lastStepAt) <= 1500);
  const hasMotionFallback = (state.moveState === "walk" || state.moveState === "run") && (now - lastVertSampleAt < 1800);
  const isStepping = realWalking || hasMotionFallback;

  // 依據仰俯角補充方向傾向
  if (hasStairVisual || stairFsm.phase === "climbing") {
    if (pitch <= -18) {
      stairDownBias = Math.min(10, stairDownBias + (pitch <= -34 ? 0.65 : 0.40));
    } else if (pitch >= 4) {
      stairUpBias = Math.min(10, stairUpBias + (pitch >= 14 ? 0.65 : 0.42));
    } else if (pitch >= -10 && hasStairVisual) {
      stairUpBias = Math.min(10, stairUpBias + 0.20);
    }
  }

  const activeStairSignal = isStepping && stairPitch && (hasStairVisual || (nearStairPortal && realWalking));

  // ── 階段 1：idle（待機） ──
  if (stairFsm.phase === "idle") {
    state.onStairwell = false;
    if (state.floorTransitionDir && now >= (state.floorTransitionUntil || 0)) {
      state.floorTransitionDir = "";
    }
    if (now < floorAutoCooldownUntil) return;
    if (activeStairSignal) {
      stairFsm.phase = "approaching";
      stairFsm.approachMs = dtMs;
      stairFsm.startStepCount = tel.count;
      stairFsm.flightStartHeading = curH;
      stairFsm.dir = stairUpBias >= stairDownBias ? "up" : "down";
    }
    return;
  }

  // ── 階段 2：approaching（600ms 進梯前防抖） ──
  if (stairFsm.phase === "approaching") {
    if (activeStairSignal) {
      stairFsm.approachMs += dtMs;
      stairFsm.dir = stairUpBias >= stairDownBias ? "up" : "down";
      const deltaSteps = Math.max(0, tel.count - stairFsm.startStepCount);
      if (stairFsm.approachMs >= STAIR_APPROACH_MS && (deltaSteps >= 2 || stairFsm.approachMs >= 1100)) {
        stairFsm.phase = "climbing";
        stairFsm.climbActiveMs = stairFsm.approachMs;
        stairFsm.stepsTaken = deltaSteps;
        stairFsm.flightHalf = 1;
        stairFsm.turnMerged = false;
        stairFsm.lostVisualSince = 0;
        state.onStairwell = true;
        state.floorTransitionDir = stairFsm.dir;
        state.floorTransitionUntil = now + 3500;
        state.stairwellGraceUntil = now + STAIRWELL_GRACE_MS;
      }
    } else {
      stairFsm.approachMs = Math.max(0, stairFsm.approachMs - dtMs * 1.5);
      if (stairFsm.approachMs <= 0) {
        resetStairDetectorState(true);
      }
    }
    return;
  }

  // ── 階段 3：climbing（實際上下樓中） ──
  if (stairFsm.phase === "climbing") {
    state.onStairwell = true;
    state.stairwellGraceUntil = now + STAIRWELL_GRACE_MS;
    stairFsm.stepsTaken = Math.max(stairFsm.stepsTaken, Math.max(0, tel.count - stairFsm.startStepCount));
    if (stairUpBias > stairDownBias + 0.6) stairFsm.dir = "up";
    else if (stairDownBias > stairUpBias + 0.6) stairFsm.dir = "down";
    state.floorTransitionDir = stairFsm.dir || "up";
    state.floorTransitionUntil = now + 3000;

    if (activeStairSignal) {
      stairFsm.climbActiveMs += dtMs;
      stairFsm.lostVisualSince = 0;

      // 連續爬完整層（含已合併兩段式 U/L 轉折，或單段直行達 18 步）→ 直接結算單層並進入 6 秒冷卻
      const reachedFullBudget = stairFsm.turnMerged
        ? (stairFsm.stepsTaken >= STAIR_FLOOR_STEP_BUDGET || stairFsm.climbActiveMs >= 5200)
        : (stairFsm.stepsTaken >= STAIR_FULL_FLIGHT_MAX_STEPS || stairFsm.climbActiveMs >= 6800);
      if (reachedFullBudget) {
        commitAutoFloorChange(stairFsm.dir === "down" ? -1 : 1, now);
      }
      return;
    }

    // 暫時失去階梯畫面或停步 → 進入階段 4 平台轉折／平走結算
    if (!stairFsm.lostVisualSince) stairFsm.lostVisualSince = now;
    if (now - stairFsm.lostVisualSince >= 450) {
      stairFsm.phase = "landing_check";
      stairFsm.landingEnteredAt = now;
    }
    return;
  }

  // ── 階段 4：landing_check（兩段式 75°~180° 轉折合併 ＋ 1.5 秒平走／駐足結算） ──
  if (stairFsm.phase === "landing_check") {
    state.onStairwell = true;
    state.stairwellGraceUntil = now + STAIRWELL_GRACE_MS;
    stairFsm.stepsTaken = Math.max(stairFsm.stepsTaken, Math.max(0, tel.count - stairFsm.startStepCount));

    const sinceLanding = now - stairFsm.landingEnteredAt;
    const turnDeg = Math.abs(diffDeg(curH, stairFsm.flightStartHeading));

    // A) 3 秒內重新看到樓梯並繼續行走：
    if (activeStairSignal && sinceLanding <= STAIR_LANDING_TURN_WINDOW_MS) {
      // 若尚未達完整單層步數，且於中繼平台轉向 75°~180° → 合併為「同一層的後半段」避免誤計兩層！
      if (!stairFsm.turnMerged && turnDeg >= 75 && turnDeg <= 180 && stairFsm.stepsTaken < STAIR_FLOOR_STEP_BUDGET) {
        stairFsm.turnMerged = true;
        stairFsm.flightHalf = 2;
        stairFsm.flightStartHeading = curH;
        stairFsm.phase = "climbing";
        stairFsm.lostVisualSince = 0;
        return;
      }
      // 若為透天厝緊鄰下一段樓梯，且這一段已爬滿單層步數（>=12 步）→ 先結算這 1 層並鎖定 6 秒冷卻！
      if (stairFsm.stepsTaken >= STAIR_FLOOR_STEP_BUDGET || stairFsm.climbActiveMs >= 4600) {
        commitAutoFloorChange(stairFsm.dir === "down" ? -1 : 1, now);
        return;
      }
      // 否則單純是短暫視角偏開，恢復爬梯繼續累計
      stairFsm.phase = "climbing";
      stairFsm.lostVisualSince = 0;
      return;
    }

    // B) 離開樓梯達 1.5 秒（平走或停在樓層平面）：結算 1 層或取消誤觸
    if (sinceLanding >= STAIR_FLAT_SETTLE_MS) {
      const validClimb = stairFsm.stepsTaken >= STAIR_MIN_COMMIT_STEPS
        || (stairFsm.turnMerged && stairFsm.stepsTaken >= 5)
        || stairFsm.climbActiveMs >= 2800;
      if (validClimb) {
        commitAutoFloorChange(stairFsm.dir === "down" ? -1 : 1, now);
      } else {
        resetStairDetectorState(true);
      }
    }
  }
}

// ── 室內／戶外環境綜合評分核心（區分白天藍天、陰天天光、夜間夜空、輕鋼架天花板＋平板燈、白牆白光與暖光） ──
function evaluateEnvironmentScore({
  hasGps, acc, inBuilding, cam, isNightTime,
  pitch = 0,
  scanDoorCount = 0, scanStairCount = 0,
  scanActive = false, indoorVotes = 0, outdoorVotes = 0,
  fallbackAmbientMean = 110,
}) {
  let indoorScore = 0;
  let outdoorScore = 0;
  const indoorReasons = [];
  const outdoorReasons = [];

  // 1. 空間幾何與 GPS 衛星品質（現代手機室內 Wi-Fi 輔助定位常見 ±5m，建物外高精度 GPS 僅作適度加分，不壓過鏡頭天花板實證）
  if (inBuilding) {
    indoorScore += 44;
    indoorReasons.push("位於建物輪廓內");
    if (hasGps && acc > 12) indoorScore += 10;
  }

  if (!hasGps) {
    indoorScore += 38;
    indoorReasons.push("無戶外 GPS");
  } else if (acc > 24) {
    indoorScore += acc > 34 ? 32 : 22;
    indoorReasons.push(`GPS 誤差 ±${Math.round(acc)}m`);
  } else if (!inBuilding) {
    if (acc <= 6) {
      outdoorScore += 20;
      outdoorReasons.push(`GPS ±${Math.round(acc)}m`);
    } else if (acc <= 10) {
      outdoorScore += 15;
      outdoorReasons.push(`GPS ±${Math.round(acc)}m`);
    } else if (acc <= 16) {
      outdoorScore += 10;
      outdoorReasons.push(`GPS ±${Math.round(acc)}m`);
    }
  }

  // 2. 僅採信 360° 掃描階段真實結構（不回讀 state.aiEntryPortals，切斷室內鎖死迴圈）
  if (scanStairCount > 0) {
    indoorScore += 22;
    indoorReasons.push("已偵測樓梯結構");
  } else if (scanDoorCount > 0 && (inBuilding || acc > 14)) {
    indoorScore += 18;
    indoorReasons.push("已偵測室內門框");
  }

  // 3. 鏡頭光學特徵（白天藍天 / 白天陰天 / 夜間開闊夜空 / 室內天花板＋燈具／白牆／暖光）
  if (cam && cam.valid) {
    const blueSky = Number(cam.blueSkyRatio || 0);
    const overcastSky = Number(cam.overcastSkyRatio || 0);
    const topDark = Number(cam.topDarkRatio || 0);
    const topCeiling = Number(cam.topCeilingRatio || 0);
    const topLamp = Number(cam.topLampRatio || 0);
    const topGreen = Number(cam.topGreenRatio || 0);
    const topStd = Number(cam.topStd || 0);
    const topMean = Number(cam.topMean ?? 110);
    const warmRatio = Number(cam.warmRatio || 0);
    const lowLight = Boolean(cam.lowLight);
    const fullMean = Number(cam.fullMean ?? 110);
    const lookingSteepDown = Number.isFinite(pitch) && pitch < -38;

    // (A) 白天真實藍天（飽和藍色門檻，室內白牆／冷白 LED 不會誤中）
    if (blueSky >= 0.16) {
      outdoorScore += (inBuilding && hasGps && acc <= 8 && blueSky >= 0.22) ? 54 : 44;
      outdoorReasons.push("鏡頭偵測藍天");
    }
    // (B) 白天陰天開闊天光（嚴格限定建物外＋高精 GPS＋非輕鋼架天花板＋高均勻亮天）
    else if (
      !isNightTime
      && overcastSky >= 0.30
      && topMean >= 205
      && topCeiling < 0.35
      && !inBuilding
      && hasGps && acc <= 10
      && (acc <= 6 || topStd >= 14)
    ) {
      outdoorScore += 28;
      outdoorReasons.push("戶外開闊天光");
    }
    // (C) 夜間開闊夜空（上方漆黑夜空且非遮蔽鏡頭，不把室外黃色路燈誤判成室內暖光）
    else if (
      (isNightTime || lowLight)
      && topDark >= 0.22
      && (topStd >= 7 || fullMean >= 12)
    ) {
      if (!inBuilding && hasGps && acc <= 18) {
        outdoorScore += 32;
        outdoorReasons.push("夜間開闊夜空");
      } else if (inBuilding && hasGps && acc <= 6 && topDark >= 0.45 && topStd >= 18) {
        outdoorScore += 48;
        outdoorReasons.push("夜間開闊夜空");
      }
    }
    // (D) 室內天花板／平板燈／白牆／室內光源（僅在非藍天、非開闊夜空且非垂直朝下拍地面時評分）
    else if (blueSky < 0.08 && topDark < 0.14 && !lookingSteepDown) {
      const hasCeilingTilesAndLamps = topCeiling >= 0.42 && topLamp >= 0.02 && topLamp <= 0.42;
      const nightLitCeiling = isNightTime && topDark < 0.10 && topMean >= 72 && fullMean >= 58 && topCeiling >= 0.32;
      const flatBrightCeilingOrWall = topMean >= 105 && topStd < 30 && (topCeiling >= 0.45 || (topMean >= 120 && topStd < 22 && blueSky < 0.04));
      const broadNeutralCeiling = topCeiling >= 0.55 && topMean >= 68 && topMean <= 198 && topGreen < 0.14 && (topStd < 46 || warmRatio >= 0.18);

      if (nightLitCeiling) {
        // 夜間上方呈明亮室內天花板／牆面且無夜空（餐廳、住宅、商場等，即便 Wi-Fi GPS 報 ±5m 亦準確判室內）
        indoorScore += 40;
        indoorReasons.push("夜間室內照明天花板");
        if ((topLamp >= 0.02 && topLamp <= 0.42) || warmRatio >= 0.20) {
          indoorScore += 8;
          indoorReasons.push(topLamp >= 0.02 ? "室內天花板燈具" : "室內暖色光源");
        }
      } else if (hasCeilingTilesAndLamps) {
        // 白天／一般輕鋼架或粉刷天花板＋平板燈／日光燈管（含風扇等高對比紋理亦能準確識別）
        indoorScore += 38;
        indoorReasons.push("室內天花板與照明燈具");
        if (warmRatio >= 0.18 || topCeiling >= 0.55) indoorScore += 6;
      } else if (flatBrightCeilingOrWall) {
        // 室內白牆／平坦粉刷天花板＋白光燈保護
        indoorScore += (inBuilding || !hasGps || acc > 10) ? 34 : 32;
        indoorReasons.push("室內天花板／白牆特徵");
        if (warmRatio >= 0.22 && !lowLight) {
          indoorScore += 12;
          indoorReasons.push("室內暖色光源");
        }
      } else if (broadNeutralCeiling) {
        // 鏡頭未正對燈具但上方大面積為中性／米白室內天花板與牆面
        indoorScore += 36;
        indoorReasons.push("室內天花板／牆面特徵");
      } else if (warmRatio >= 0.24 && !lowLight && topMean >= 55 && (topStd < 36 || inBuilding || acc > 12)) {
        indoorScore += 26;
        indoorReasons.push("室內天花板與暖色光源");
      } else if (topMean >= 36 && topMean < 115 && topStd < 28 && (inBuilding || !hasGps || acc > 12)) {
        indoorScore += 20;
        indoorReasons.push("室內封閉空間特徵");
      }
    }

    // (E) 白天戶外綠樹林蔭／開闊街景補強（避免樹蔭下未拍到藍天時分數偏低）
    if (!isNightTime && !inBuilding && hasGps && acc <= 12 && topGreen >= 0.18 && topCeiling < 0.35) {
      outdoorScore += 18;
      outdoorReasons.push("戶外植栽與開闊光線");
    }
  } else if (!isNightTime && (inBuilding || !hasGps || acc > 14) && fallbackAmbientMean < 42) {
    indoorScore += 18;
    indoorReasons.push("室內環境偏暗");
  }

  if (scanActive && (indoorVotes + outdoorVotes) >= 4) {
    if (indoorVotes >= outdoorVotes) indoorScore += 20;
    else outdoorScore += 20;
  }

  const isIndoor = indoorScore > outdoorScore || (indoorScore === outdoorScore && (inBuilding || !hasGps || acc > 12));
  const mode = isIndoor ? "indoor" : "outdoor";
  const diff = Math.abs(indoorScore - outdoorScore);
  const confidence = clamp(0.55 + diff / 100, 0.55, 0.96);
  const winReasons = isIndoor ? indoorReasons : outdoorReasons;
  const reason = winReasons.length > 0
    ? winReasons.slice(0, 2).join(" · ")
    : (isIndoor ? "室內環境特徵吻合" : "室外開闊環境特徵");

  return { mode, confidence, reason, indoorScore, outdoorScore };
}

// ── 室內／戶外環境 AI 綜合判定（日夜通用、保留白牆與輕鋼架室內防護、移位自動解鎖舊掃描結果） ──
export function detectEnvironmentSuggestion(forceCamSample = false) {
  const now = nowMs();
  const acc = Number(state.accuracy || 999);
  const hasGps = Boolean(state.hasGps);
  const inBuilding = Boolean(
    Number.isFinite(state.lat) && Number.isFinite(state.lng) && isPointInsideAnyBuilding(state.lat, state.lng)
  );

  // 若玩家已移動超過 12m、進出建築輪廓變化或鎖定逾 2 分鐘，自動解除舊 360° 掃描鎖定
  if (spaceScan.lockedSuggestion) {
    const movedFar = Number.isFinite(spaceScan.startLat) && Number.isFinite(spaceScan.startLng)
      && Number.isFinite(state.lat) && Number.isFinite(state.lng)
      && distMeters(spaceScan.startLat, spaceScan.startLng, state.lat, state.lng) > 12;
    const bldgFlipped = inBuilding !== Boolean(spaceScan.lockedSuggestion.inBuilding);
    const expired = (now - (spaceScan.lockedSuggestion.updatedAt || 0)) > 120000;
    if (movedFar || bldgFlipped || expired) {
      spaceScan.lockedSuggestion = null;
      spaceScan.completed = false;
    }
  }

  if (spaceScan.active && spaceScan.completed && spaceScan.lockedSuggestion) {
    state.aiEnvSuggestion = spaceScan.lockedSuggestion;
    return spaceScan.lockedSuggestion;
  }

  const cam = sampleEnvCameraMetrics(forceCamSample);
  const hr = new Date().getHours();
  const isNightTime = hr >= 18 || hr < 6;

  const evalRes = evaluateEnvironmentScore({
    hasGps,
    acc,
    inBuilding,
    cam,
    isNightTime,
    pitch: Number.isFinite(state.pitch) ? state.pitch : 0,
    scanDoorCount: spaceScan.active ? (spaceScan.doorCandidates?.length || 0) : 0,
    scanStairCount: spaceScan.active ? (spaceScan.stairCandidates?.length || 0) : 0,
    scanActive: spaceScan.active,
    indoorVotes: spaceScan.indoorVotes || 0,
    outdoorVotes: spaceScan.outdoorVotes || 0,
    fallbackAmbientMean: coverAmbientMean ?? 110,
  });

  state.aiEnvSuggestion = {
    mode: evalRes.mode,
    confidence: Number(evalRes.confidence.toFixed(2)),
    reason: evalRes.reason,
    inBuilding,
    skyRatio: Number((cam.skyRatio || 0).toFixed(2)),
    lowLight: Boolean(cam.lowLight),
    updatedAt: now,
  };
  return state.aiEnvSuggestion;
}

// ── 360° 多源旋轉掃描（陀螺儀角速度＋方向感測 36 扇區＋64x36 鏡頭光流備援＋手動標記入口） ──
function detachSpaceScanListeners() {
  if (scanMotionHandler) {
    window.removeEventListener("devicemotion", scanMotionHandler);
    scanMotionHandler = null;
  }
  if (scanOrientHandler) {
    window.removeEventListener("deviceorientation", scanOrientHandler, true);
    scanOrientHandler = null;
  }
  if (scanOrientAbsHandler) {
    window.removeEventListener("deviceorientationabsolute", scanOrientAbsHandler, true);
    scanOrientAbsHandler = null;
  }
}

function advanceSpaceScanAngle(signedDeltaDeg, srcLabel, isFlow = false) {
  if (!spaceScan.active || spaceScan.completed) return;
  const absDelta = Math.abs(signedDeltaDeg);
  if (!Number.isFinite(absDelta) || absDelta < 0.35 || absDelta > 45) return;

  const prevH = spaceScan.virtualHeading;
  const nextH = normDeg(prevH + signedDeltaDeg);
  spaceScan.virtualHeading = nextH;
  if (isFlow) spaceScan.flowDeg += absDelta;
  else spaceScan.sensorDeg += absDelta;
  if (srcLabel) spaceScan.sourceLabel = srcLabel;

  // 掃過的所有 10° 扇區一併填滿（36 扇區覆蓋）
  const steps = Math.max(1, Math.ceil(absDelta / 5));
  for (let i = 0; i <= steps; i++) {
    const h = normDeg(prevH + (signedDeltaDeg * i) / steps);
    const secIdx = Math.floor(h / 10) % 36;
    spaceScan.sectors[secIdx] = 1;
  }

  let filled = 0;
  for (let i = 0; i < 36; i++) filled += spaceScan.sectors[i];
  const secDeg = filled >= 32 ? 360 : Math.min(350, filled * 10);
  spaceScan.accumDeg = Math.max(spaceScan.accumDeg, secDeg);
}

function sampleSpaceScanOpticalFlow(now) {
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  if (!scanFlowCanvas) {
    scanFlowCanvas = document.createElement("canvas");
    scanFlowCanvas.width = 64;
    scanFlowCanvas.height = 36;
    scanFlowCtx = scanFlowCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!scanFlowCtx) return;

  try {
    scanFlowCtx.drawImage(video, 0, 0, 64, 36);
    const data = scanFlowCtx.getImageData(0, 0, 64, 36).data;
    const cols = new Float32Array(64);
    let mean = 0;
    for (let x = 0; x < 64; x++) {
      let sum = 0;
      for (let y = 6; y < 30; y++) {
        const idx = (y * 64 + x) * 4;
        sum += data[idx] * 0.299 + data[idx + 1] * 0.587 + data[idx + 2] * 0.114;
      }
      cols[x] = sum / 24;
      mean += cols[x];
    }
    mean /= 64;
    let variance = 0;
    for (let x = 0; x < 64; x++) {
      cols[x] -= mean;
      variance += cols[x] * cols[x];
    }
    // 畫面紋理過低（例如緊貼純白牆或黑屏）時不產生假偏移
    if (variance / 64 < 12) {
      spaceScan.flowPrevCols = cols;
      return;
    }

    const prev = spaceScan.flowPrevCols;
    spaceScan.flowPrevCols = cols;
    if (!prev) return;

    const MAX_LAG = 9;
    let bestLag = 0;
    let bestErr = Infinity;
    let zeroErr = 0;
    for (let lag = -MAX_LAG; lag <= MAX_LAG; lag++) {
      let err = 0;
      let cnt = 0;
      for (let x = MAX_LAG; x < 64 - MAX_LAG; x++) {
        err += Math.abs(cols[x] - prev[x + lag]);
        cnt++;
      }
      const normErr = err / Math.max(1, cnt);
      if (lag === 0) zeroErr = normErr;
      if (normErr < bestErr) {
        bestErr = normErr;
        bestLag = lag;
      }
    }

    if (bestLag !== 0 && bestErr < zeroErr * 0.86) {
      // 64px 對應約 56° 水平視場
      const deltaDeg = -bestLag * (56 / 64);
      if (Math.abs(deltaDeg) >= 0.8 && Math.abs(deltaDeg) <= 18) {
        advanceSpaceScanAngle(deltaDeg, "鏡頭光流推算", true);
        spaceScan.lastFlowSampleAt = now;
      }
    }
  } catch (_) {}
}

function attachSpaceScanListeners() {
  detachSpaceScanListeners();

  scanMotionHandler = (ev) => {
    if (!spaceScan.active || spaceScan.completed) return;
    const rot = ev?.rotationRate;
    if (!rot) return;
    const now = nowMs();
    const dtSec = spaceScan.lastMotionTs ? clamp((now - spaceScan.lastMotionTs) / 1000, 0.004, 0.12) : 0.016;
    spaceScan.lastMotionTs = now;

    const ang = Number(window.screen?.orientation?.angle ?? window.orientation ?? 0);
    const isLand = Math.abs(ang) === 90 || Math.abs(ang) === 270;
    const rAlpha = Number(rot.alpha) || 0;
    const rBeta = Number(rot.beta) || 0;
    const rGamma = Number(rot.gamma) || 0;
    const yawRate = isLand
      ? (Math.abs(rGamma) >= Math.abs(rAlpha) ? rGamma : rAlpha)
      : (Math.abs(rBeta) >= Math.abs(rAlpha) ? rBeta : rAlpha);

    if (Math.abs(yawRate) >= 3.2 && Math.abs(yawRate) <= 260) {
      spaceScan.lastMotionUpdateAt = now;
      advanceSpaceScanAngle(-yawRate * dtSec, "陀螺儀角速度", false);
    }
  };

  const handleScanOrient = (ev, isAbs) => {
    if (!spaceScan.active || spaceScan.completed) return;
    let rawDeg = null;
    if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
      rawDeg = normDeg(ev.webkitCompassHeading);
    } else if (typeof ev.alpha === "number" && !Number.isNaN(ev.alpha)) {
      rawDeg = normDeg(360 - ev.alpha);
    }
    if (rawDeg == null) return;

    const now = nowMs();
    if (spaceScan.lastRawAlpha != null) {
      const delta = diffDeg(rawDeg, spaceScan.lastRawAlpha);
      if (Math.abs(delta) >= 0.65 && Math.abs(delta) <= 45) {
        spaceScan.lastOrientUpdateAt = now;
        // 避免與即時角速度重複疊加，僅在角速度未驅動時由方向感測推進
        if (now - spaceScan.lastMotionUpdateAt > 200) {
          advanceSpaceScanAngle(delta, isAbs ? "絕對羅盤方向" : "相對陀螺儀方向", false);
        }
      }
    }
    spaceScan.lastRawAlpha = rawDeg;
  };

  scanOrientAbsHandler = (ev) => handleScanOrient(ev, true);
  scanOrientHandler = (ev) => handleScanOrient(ev, false);

  try { window.addEventListener("devicemotion", scanMotionHandler, { passive: true }); } catch (_) {}
  try { window.addEventListener("deviceorientationabsolute", scanOrientAbsHandler, true); } catch (_) {}
  try { window.addEventListener("deviceorientation", scanOrientHandler, true); } catch (_) {}
}

export function startSpaceScan360() {
  const initH = Number.isFinite(state.heading) ? normDeg(state.heading) : 0;
  const initSectors = new Uint8Array(36);
  initSectors[Math.floor(initH / 10) % 36] = 1;

  spaceScan = {
    active: true,
    accumDeg: 10,
    lastHeading: initH,
    virtualHeading: initH,
    sectors: initSectors,
    sensorDeg: 0,
    flowDeg: 0,
    sourceLabel: "感測就緒（請緩慢旋轉）",
    lastMotionTs: 0,
    lastMotionUpdateAt: 0,
    lastOrientUpdateAt: 0,
    lastRawAlpha: null,
    lastFlowSampleAt: 0,
    flowPrevCols: null,
    startedAt: nowMs(),
    startLat: Number.isFinite(state.lat) ? state.lat : null,
    startLng: Number.isFinite(state.lng) ? state.lng : null,
    lastSampleAt: 0,
    indoorVotes: 0,
    outdoorVotes: 0,
    doorCandidates: [],
    stairCandidates: [],
    completed: false,
    lockedSuggestion: null,
  };
  attachSpaceScanListeners();
  detectEnvironmentSuggestion(true);
  return getSpaceScanState();
}

export function markManualScanPortal(kind = "door") {
  const now = nowMs();
  const curH = Math.round(normDeg(spaceScan.active ? spaceScan.virtualHeading : (state.heading || 0)));
  if (kind === "stairs") {
    const exists = spaceScan.stairCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, curH)) < 45);
    if (exists) {
      exists.score = Math.max(exists.score, 99);
      exists.headingDeg = curH;
      exists.manual = true;
    } else {
      spaceScan.stairCandidates.unshift({ headingDeg: curH, score: 99, manual: true });
      if (spaceScan.stairCandidates.length > 3) spaceScan.stairCandidates.length = 3;
    }
  } else {
    const exists = spaceScan.doorCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, curH)) < 45);
    if (exists) {
      exists.score = Math.max(exists.score, 99);
      exists.headingDeg = curH;
      exists.x = 0.5;
      exists.manual = true;
    } else {
      spaceScan.doorCandidates.unshift({ headingDeg: curH, x: 0.5, score: 99, manual: true });
      if (spaceScan.doorCandidates.length > 4) spaceScan.doorCandidates.length = 4;
    }
  }
  playTone("loot");
  if (!spaceScan.active && state.aiMode === "indoor") {
    commitScanPortalsToState(now);
  }
  return getSpaceScanState();
}

export function stepSpaceScan360(now = nowMs()) {
  if (!spaceScan.active) return getSpaceScanState();
  if (isCameraInSwitchCooldown(now)) return getSpaceScanState();
  if (spaceScan.completed) return getSpaceScanState();

  // 1) 若主羅盤 state.heading 有變化且直接監聽器未驅動，同步納入 36 扇區覆蓋
  const curH = Number.isFinite(state.heading) ? normDeg(state.heading) : spaceScan.virtualHeading;
  if (spaceScan.lastHeading != null) {
    const delta = diffDeg(curH, spaceScan.lastHeading);
    if (Math.abs(delta) >= 0.8 && Math.abs(delta) <= 45) {
      if (now - spaceScan.lastMotionUpdateAt > 220 && now - spaceScan.lastOrientUpdateAt > 220) {
        advanceSpaceScanAngle(delta, "羅盤方位", false);
      }
    }
  }
  spaceScan.lastHeading = curH;

  // 2) 若進入 2 秒後所有硬體感測皆無角度變化，自動啟用 64x36 即時鏡頭光流推算，絕不卡在 0°
  if (now - spaceScan.startedAt >= 2000 && spaceScan.sensorDeg < 4 && now - spaceScan.lastFlowSampleAt >= 85) {
    spaceScan.lastFlowSampleAt = now;
    sampleSpaceScanOpticalFlow(now);
  }

  // 3) 室內外環境投票與自動門框／樓梯偵測（與旋轉角度完全解耦，絕不卡住掃描進度）
  if (now - spaceScan.lastSampleAt >= 320) {
    spaceScan.lastSampleAt = now;
    const cam = sampleEnvCameraMetrics(true);
    const sug = detectEnvironmentSuggestion(false);
    if (sug.mode === "indoor") spaceScan.indoorVotes += 1;
    else spaceScan.outdoorVotes += 1;

    const portalHeading = Math.round(normDeg(spaceScan.virtualHeading));
    if (spaceScan.accumDeg >= 15 && cam.valid && sug.mode === "indoor") {
      if (cam.edgeScore >= 26) {
        const headingDeg = Math.round(normDeg(portalHeading + ((cam.bestDoorX - 0.5) * 52)));
        const exists = spaceScan.doorCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 55);
        if (exists) {
          if (!exists.manual && cam.edgeScore > exists.score) {
            exists.score = cam.edgeScore;
            exists.headingDeg = headingDeg;
            exists.x = cam.bestDoorX;
          }
        } else {
          spaceScan.doorCandidates.push({ headingDeg, x: cam.bestDoorX, score: cam.edgeScore });
        }
        spaceScan.doorCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.doorCandidates.length > 4) spaceScan.doorCandidates.length = 4;
      }

      if (cam.stairTransitions >= STAIR_MIN_EDGE_TRANSITIONS && cam.stairScore >= 5.6) {
        const headingDeg = portalHeading;
        const existsStair = spaceScan.stairCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 60);
        if (existsStair) {
          if (!existsStair.manual && cam.stairScore > existsStair.score) {
            existsStair.score = cam.stairScore;
            existsStair.headingDeg = headingDeg;
          }
        } else {
          spaceScan.stairCandidates.push({ headingDeg, score: cam.stairScore });
        }
        spaceScan.stairCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.stairCandidates.length > 3) spaceScan.stairCandidates.length = 3;
      }
    }
  }

  if (spaceScan.accumDeg >= 320 && !spaceScan.completed) {
    spaceScan.completed = true;
    spaceScan.accumDeg = 360;
    for (let i = 0; i < 36; i++) spaceScan.sectors[i] = 1;
    detachSpaceScanListeners();

    const totalVotes = Math.max(1, spaceScan.indoorVotes + spaceScan.outdoorVotes);
    const portalEvidence = (spaceScan.doorCandidates.length + spaceScan.stairCandidates.length) >= 2;
    const finalIndoor = spaceScan.indoorVotes > spaceScan.outdoorVotes
      || (spaceScan.indoorVotes === spaceScan.outdoorVotes && Boolean(state.aiEnvSuggestion?.inBuilding))
      || (portalEvidence && spaceScan.indoorVotes >= totalVotes * 0.45);
    if (finalIndoor) commitScanPortalsToState(now);
    else state.aiEntryPortals = [];

    const winVotes = finalIndoor ? Math.max(spaceScan.indoorVotes, Math.ceil(totalVotes * 0.6)) : spaceScan.outdoorVotes;
    const lockedConf = Number(clamp(0.62 + (winVotes / totalVotes) * 0.32, 0.62, 0.96).toFixed(2));
    spaceScan.lockedSuggestion = {
      mode: finalIndoor ? "indoor" : "outdoor",
      confidence: lockedConf,
      reason: finalIndoor
        ? (portalEvidence ? "360° 掃描鎖定 · 室內門框／樓梯特徵" : "360° 掃描多數決 · 室內環境")
        : "360° 掃描多數決 · 室外開闊環境",
      inBuilding: Boolean(state.aiEnvSuggestion?.inBuilding),
      skyRatio: Number(state.aiEnvSuggestion?.skyRatio || 0),
      lowLight: Boolean(state.aiLowLight),
      updatedAt: now,
    };
    state.aiEnvSuggestion = spaceScan.lockedSuggestion;
  }
  return getSpaceScanState();
}

function dedupePortalsByHeading(list, minGapDeg = 55) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p) continue;
    const clash = out.find((o) => o.kind === p.kind && Math.abs(diffDeg(o.headingDeg ?? 0, p.headingDeg ?? 0)) < minGapDeg);
    if (!clash) out.push(p);
  }
  return out;
}

function commitScanPortalsToState(now = nowMs()) {
  const floor = Math.round(Number(state.floor || 1));
  const portals = [];

  if (spaceScan.doorCandidates.length > 0) {
    spaceScan.doorCandidates.slice(0, 3).forEach((c, idx) => {
      portals.push({
        id: `portal_scan_door_${floor}_${idx}`,
        kind: "door",
        label: `${c.manual ? "手動門框" : "門框／入口"} ${c.headingDeg}°`,
        headingDeg: c.headingDeg,
        floor,
        x: clamp(c.x || 0.5, 0.12, 0.88),
        y: 0.55,
        updatedAt: now,
      });
    });
  }

  if (spaceScan.stairCandidates.length > 0) {
    spaceScan.stairCandidates.slice(0, 2).forEach((c, idx) => {
      portals.push({
        id: `portal_scan_stairs_${floor}_${idx}`,
        kind: "stairs",
        label: `樓梯轉接 ${c.headingDeg}°`,
        headingDeg: c.headingDeg,
        floor,
        x: 0.5,
        y: 0.62,
        updatedAt: now,
      });
    });
  }

  if (portals.length === 0) {
    const baseH = Math.round(normDeg(state.heading || 0));
    portals.push(
      {
        id: `portal_scan_entry_l_${floor}`,
        kind: "entry",
        label: `可通行入口 ${normDeg(baseH - 90)}°`,
        headingDeg: Math.round(normDeg(baseH - 90)),
        floor,
        x: 0.18,
        y: 0.58,
        updatedAt: now,
      },
      {
        id: `portal_scan_entry_r_${floor}`,
        kind: "entry",
        label: `可通行入口 ${normDeg(baseH + 90)}°`,
        headingDeg: Math.round(normDeg(baseH + 90)),
        floor,
        x: 0.82,
        y: 0.58,
        updatedAt: now,
      }
    );
  }

  state.aiEntryPortals = dedupePortalsByHeading(portals, 55);
  return state.aiEntryPortals;
}

export function stopSpaceScan360(commitPortals = true) {
  detachSpaceScanListeners();
  const finalSug = spaceScan.lockedSuggestion || state.aiEnvSuggestion || detectEnvironmentSuggestion(false);
  if (commitPortals) {
    if (finalSug.mode === "indoor") commitScanPortalsToState(nowMs());
    else state.aiEntryPortals = [];
  }
  spaceScan.active = false;
  return {
    ...getSpaceScanState(),
    suggestion: finalSug,
  };
}

export function getSpaceScanState() {
  const pct = Math.round(clamp((spaceScan.accumDeg / 360) * 100, 0, 100));
  return {
    active: spaceScan.active,
    accumDeg: Math.round(spaceScan.accumDeg),
    pct,
    completed: spaceScan.completed,
    doorCount: spaceScan.doorCandidates.length,
    stairCount: spaceScan.stairCandidates.length,
    virtualHeading: Math.round(normDeg(spaceScan.virtualHeading || 0)),
    sourceLabel: spaceScan.sourceLabel || "等待轉動",
    sectors: spaceScan.sectors ? Array.from(spaceScan.sectors) : new Array(36).fill(0),
    doorCandidates: spaceScan.doorCandidates.slice(),
    stairCandidates: spaceScan.stairCandidates.slice(),
    suggestion: spaceScan.lockedSuggestion || state.aiEnvSuggestion || detectEnvironmentSuggestion(false),
    portals: Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [],
  };
}

export async function applyAutoEnvMode(opts = {}) {
  // 手動點擊或自動重判時清除過期掃描鎖定，強制即時重測 GPS＋鏡頭
  if (!opts.forceMode) {
    spaceScan.lockedSuggestion = null;
    spaceScan.completed = false;
  }
  const sug = detectEnvironmentSuggestion(true);
  const target = opts.forceMode || sug.mode;
  const silent = Boolean(opts.silent);
  dynamicEnvStreakMode = "";
  dynamicEnvStreakCount = 0;

  if (target === "indoor") {
    if (opts.floor != null) setSpaceFloor(opts.floor, true);
    const ok = await setAiVisionMode("indoor", {
      allowInDungeon: true,
      lightweight: Boolean(opts.lightweight),
      silent: true,
    });
    if (ok && (!Array.isArray(state.aiEntryPortals) || state.aiEntryPortals.length === 0)) {
      commitScanPortalsToState(nowMs());
    }
    if (!silent) {
      deps.showToast(`AI 判定室內模式（${formatFloorLabel(state.floor || 1)} · ${sug.reason}）`, 2200);
    }
    return { mode: "indoor", suggestion: sug };
  }

  // 切換為室外時清除舊室內轉換點與掃描鎖定
  state.aiEntryPortals = [];
  spaceScan.lockedSuggestion = null;
  spaceScan.completed = false;

  let autoCoverMsg = "";
  if (!state.coverUserDisabled) {
    state.coverSystemEnabled = true;
    try { localStorage.setItem(COVER_DETECT_KEY, "1"); } catch (_) {}
    if ($("chk-cover-detect")) $("chk-cover-detect").checked = true;
    resetCoverSampleState();
    autoCoverMsg = " · 已自動開啟遮蔽模式";
  }

  await setAiVisionMode("outdoor", {
    allowInDungeon: true,
    lightweight: Boolean(opts.lightweight || isActivePveCombat()),
    silent: true,
  });
  if (!silent) {
    deps.showToast(`AI 判定室外模式（${sug.reason}${autoCoverMsg}）`, 2200);
  }
  return { mode: "outdoor", suggestion: sug };
}

export function stepDynamicEnvCheck(now = nowMs()) {
  if (!state.inGame || scanPreviewActive) return;

  stepFloorTransitionDetection(now);

  if (spaceScan.active || isCameraInSwitchCooldown(now)) return;
  if (now - lastDynamicEnvCheckMs < 3500) return;
  lastDynamicEnvCheckMs = now;

  const sug = detectEnvironmentSuggestion(true);
  const pveActive = isActivePveCombat();
  const modeActive = state.aiMode === "indoor" || state.aiMode === "outdoor";
  // 一般漫遊下若已啟用室內／室外模式，或處於 PvE 戰鬥中，皆持續自動進出建築切換
  if (!pveActive && !modeActive) return;
  if (!pveActive && now < (state.shieldLockUntil || 0)) return;
  if (sug.confidence < 0.72) return;

  const curIsIndoor = state.aiMode === "indoor";
  const wantIndoor = sug.mode === "indoor";
  if (curIsIndoor === wantIndoor) {
    dynamicEnvStreakMode = "";
    dynamicEnvStreakCount = 0;
    return;
  }

  if (dynamicEnvStreakMode === sug.mode) dynamicEnvStreakCount += 1;
  else {
    dynamicEnvStreakMode = sug.mode;
    dynamicEnvStreakCount = 1;
  }

  if (dynamicEnvStreakCount >= 2) {
    dynamicEnvStreakMode = "";
    dynamicEnvStreakCount = 0;
    applyAutoEnvMode({
      forceMode: sug.mode,
      lightweight: pveActive || !state.aiEnabled,
      silent: false,
    });
  }
}

function updateEntryPortalsFromBoxes(boxes, now) {
  const floor = Math.round(Number(state.floor || 1));
  if (Array.isArray(state.aiEntryPortals) && state.aiEntryPortals.some((p) => p && String(p.id || "").startsWith("portal_scan_"))) {
    state.aiEntryPortals.forEach((p) => { p.floor = floor; p.updatedAt = now; });
    return state.aiEntryPortals;
  }

  const portals = [];
  (boxes || []).forEach((b, idx) => {
    const nearLeft = b.x < 0.16;
    const nearRight = (b.x + b.w) > 0.84;
    if (nearLeft || nearRight) {
      portals.push({
        id: `portal_door_${floor}_${idx}`,
        kind: "door",
        label: nearLeft ? "左側門口／通道" : "右側門口／通道",
        headingDeg: Math.round(normDeg((state.heading || 0) + (nearLeft ? -60 : 60))),
        floor,
        x: nearLeft ? 0.12 : 0.88,
        y: clamp(b.cy || 0.55, 0.2, 0.85),
        updatedAt: now,
      });
    }
  });

  if (portals.length === 0) {
    portals.push(
      {
        id: `portal_entry_l_${floor}`,
        kind: "entry",
        label: "左側可通行入口",
        headingDeg: Math.round(normDeg((state.heading || 0) - 90)),
        floor,
        x: 0.18,
        y: 0.58,
        updatedAt: now,
      },
      {
        id: `portal_entry_r_${floor}`,
        kind: "entry",
        label: "右側可通行入口",
        headingDeg: Math.round(normDeg((state.heading || 0) + 90)),
        floor,
        x: 0.82,
        y: 0.58,
        updatedAt: now,
      }
    );
  }

  state.aiEntryPortals = dedupePortalsByHeading(portals, 55);
  return state.aiEntryPortals;
}

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("腳本載入失敗"));
    document.head.appendChild(s);
  });
}

function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max <= 1e-5 ? 0 : d / max;
  return { h, s, v: max };
}

function classifyHsvBin(h, s, v) {
  if (v < 0.22) return 0;
  if (s < 0.18) return v > 0.72 ? 2 : 1;
  if (h < 15 || h >= 342) return v < 0.55 ? 11 : 3;
  if (h < 38) return v < 0.52 ? 11 : 4;
  if (h < 68) return 5;
  if (h < 155) return 6;
  if (h < 195) return 7;
  if (h < 258) return 8;
  if (h < 308) return 9;
  return 10;
}

function normalizeBins(bins, total) {
  if (total < 10) return [];
  return bins.map((c) => Number((c / total).toFixed(3)));
}

function formatClothingSummary(sig) {
  if (!sig) return "";
  const parts = [];
  if (Array.isArray(sig.u) && sig.u.length > 0) {
    const topU = sig.u.indexOf(Math.max(...sig.u));
    const topL = (Array.isArray(sig.l) && sig.l.length > 0) ? sig.l.indexOf(Math.max(...sig.l)) : -1;
    parts.push(topL >= 0 ? `上衣:${BIN_NAMES_ZH[topU]} 下身:${BIN_NAMES_ZH[topL]}` : `上衣:${BIN_NAMES_ZH[topU]}`);
  }
  if (sig.acc && Array.isArray(sig.acc) && sig.acc.length > 0 && sig.accZone && sig.accZone !== "none") {
    const topA = sig.acc.indexOf(Math.max(...sig.acc));
    const zLbl = ACC_ZONE_LABELS[sig.accZone] || "配件";
    parts.push(`${zLbl}:${BIN_NAMES_ZH[topA]}`);
  }
  return parts.join(" · ");
}

// ── 同步擷取上衣、下半身與 3 個配件候選區（頭飾／胸章／臂章）的 12 色 HSV 直方圖 ──
function extractClothingSigFromVideo(video, normBox) {
  if (!video || !normBox || !video.videoWidth || !video.videoHeight) return null;
  if (!clothSampleCanvas) {
    clothSampleCanvas = document.createElement("canvas");
    clothSampleCanvas.width = 48;
    clothSampleCanvas.height = 64;
    clothSampleCtx = clothSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!clothSampleCtx) return null;

  const vw = video.videoWidth, vh = video.videoHeight;
  const padX = normBox.w * 0.04;
  const padY = normBox.h * 0.04;
  const sx = clamp(Math.floor((normBox.x - padX) * vw), 0, vw - 2);
  const sy = clamp(Math.floor((normBox.y - padY) * vh), 0, vh - 2);
  const sw = clamp(Math.floor((normBox.w + padX * 2) * vw), 2, vw - sx);
  const sh = clamp(Math.floor((normBox.h + padY * 2) * vh), 2, vh - sy);

  try {
    clothSampleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, 48, 64);
    const data = clothSampleCtx.getImageData(0, 0, 48, 64).data;
    const upperBins = new Array(12).fill(0);
    const lowerBins = new Array(12).fill(0);
    const headBins = new Array(12).fill(0);
    const chestBins = new Array(12).fill(0);
    const armBins = new Array(12).fill(0);
    let uTotal = 0, lTotal = 0, headTotal = 0, chestTotal = 0, armTotal = 0;

    for (let y = 1; y < 60; y++) {
      const isHead = y >= 1 && y <= 11;
      const isUpper = y >= 10 && y <= 34;
      const isLower = y >= 36 && y <= 59;
      const isChestY = y >= 16 && y <= 28;
      const isArmY = y >= 15 && y <= 33;

      for (let x = 3; x < 45; x++) {
        const inUpperX = x >= 10 && x < 38;
        const inHeadX = x >= 14 && x < 34;
        const inChestX = x >= 16 && x < 32;
        const inArmX = (x >= 3 && x <= 11) || (x >= 36 && x <= 44);
        if (!((isUpper && inUpperX) || (isLower && inUpperX) || (isHead && inHeadX) || (isChestY && inChestX) || (isArmY && inArmX))) {
          continue;
        }
        const idx = (y * 48 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        const bin = classifyHsvBin(h, s, v);
        if (isUpper && inUpperX) { upperBins[bin] += 1; uTotal += 1; }
        if (isLower && inUpperX) { lowerBins[bin] += 1; lTotal += 1; }
        if (isHead && inHeadX) { headBins[bin] += 1; headTotal += 1; }
        if (isChestY && inChestX) { chestBins[bin] += 1; chestTotal += 1; }
        if (isArmY && inArmX) { armBins[bin] += 1; armTotal += 1; }
      }
    }
    if (uTotal < 12) return null;

    const uNorm = normalizeBins(upperBins, uTotal);
    const lNorm = normalizeBins(lowerBins, lTotal);
    const accZones = {
      head: normalizeBins(headBins, headTotal),
      chest: normalizeBins(chestBins, chestTotal),
      arm: normalizeBins(armBins, armTotal),
    };
    const sig = { u: uNorm, l: lNorm, accZones, updatedAt: nowMs() };
    sig.summary = formatClothingSummary(sig);
    return sig;
  } catch (_) {
    return null;
  }
}

function extractCenterSwatchBins(video) {
  if (!video || !video.videoWidth || !video.videoHeight) return null;
  if (!clothSampleCanvas) {
    clothSampleCanvas = document.createElement("canvas");
    clothSampleCanvas.width = 48;
    clothSampleCanvas.height = 64;
    clothSampleCtx = clothSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!clothSampleCtx) return null;
  const vw = video.videoWidth, vh = video.videoHeight;
  const boxSize = Math.max(16, Math.floor(Math.min(vw, vh) * 0.28));
  const sx = Math.max(0, Math.floor((vw - boxSize) * 0.5));
  const sy = Math.max(0, Math.floor((vh - boxSize) * 0.5));
  try {
    clothSampleCtx.drawImage(video, sx, sy, boxSize, boxSize, 0, 0, 32, 32);
    const data = clothSampleCtx.getImageData(0, 0, 32, 32).data;
    const bins = new Array(12).fill(0);
    let total = 0;
    for (let y = 4; y < 28; y++) {
      for (let x = 4; x < 28; x++) {
        const idx = (y * 32 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        bins[classifyHsvBin(h, s, v)] += 1;
        total += 1;
      }
    }
    const norm = normalizeBins(bins, total);
    if (!norm.length) return null;
    const topBin = norm.indexOf(Math.max(...norm));
    return { norm, topBin, colorZh: BIN_NAMES_ZH[topBin] };
  } catch (_) {
    return null;
  }
}

// ── 自拍建檔即時預覽（前鏡頭鏡像＋對準框＋3 秒倒數疊加） ──
function cancelScanCountdown() {
  if (scanCountdownTimer) {
    clearInterval(scanCountdownTimer);
    scanCountdownTimer = null;
  }
  scanCountdownSec = 0;
}

function drawScanPreviewFrame() {
  if (!scanPreviewActive) return;
  scanPreviewRaf = requestAnimationFrame(drawScanPreviewFrame);

  const canvas = $("cloth-scan-canvas");
  const video = $("cam-video");
  if (!canvas || !video || video.readyState < 2 || !video.videoWidth) return;
  const now = nowMs();
  if (now < scanFrozenUntil) return;

  const pCtx = canvas.getContext("2d");
  if (!pCtx) return;

  const cw = canvas.width || 240;
  const ch = canvas.height || 300;
  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // 等比例置中裁切 (object-fit: cover)
  const targetAspect = cw / ch;
  const videoAspect = vw / vh;
  let sx = 0, sy = 0, sw = vw, sh = vh;
  if (videoAspect > targetAspect) {
    sw = Math.floor(vh * targetAspect);
    sx = Math.floor((vw - sw) * 0.5);
  } else {
    sh = Math.floor(vw / targetAspect);
    sy = Math.floor((vh - sh) * 0.5);
  }

  const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
  pCtx.save();
  pCtx.clearRect(0, 0, cw, ch);
  if (isFront) {
    pCtx.translate(cw, 0);
    pCtx.scale(-1, 1);
  }
  pCtx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
  pCtx.restore();

  // 繪製人形／配件對準引導框
  pCtx.save();
  if (scanGuideMode === "accessory") {
    const box = Math.round(Math.min(cw, ch) * 0.42);
    const bx = Math.round((cw - box) * 0.5);
    const by = Math.round((ch - box) * 0.5);
    pCtx.strokeStyle = "#2ef2b8";
    pCtx.lineWidth = 2.5;
    pCtx.setLineDash([6, 4]);
    pCtx.strokeRect(bx, by, box, box);
    pCtx.setLineDash([]);
    pCtx.fillStyle = "rgba(7, 15, 28, 0.72)";
    pCtx.fillRect(bx - 12, by + box + 8, box + 24, 22);
    pCtx.fillStyle = "#a7f3d0";
    pCtx.font = "bold 11px sans-serif";
    pCtx.textAlign = "center";
    pCtx.textBaseline = "middle";
    pCtx.fillText("將配件對準綠框內", cw * 0.5, by + box + 19);
  } else {
    pCtx.strokeStyle = "rgba(56, 189, 248, 0.85)";
    pCtx.lineWidth = 2;
    pCtx.setLineDash([6, 5]);
    pCtx.strokeRect(cw * 0.14, ch * 0.08, cw * 0.72, ch * 0.84);
    pCtx.setLineDash([]);
    pCtx.fillStyle = "rgba(7, 15, 28, 0.65)";
    pCtx.fillRect(0, ch - 24, cw, 24);
    pCtx.fillStyle = "#bae6fd";
    pCtx.font = "bold 11px sans-serif";
    pCtx.textAlign = "center";
    pCtx.textBaseline = "middle";
    pCtx.fillText(isFront ? "前鏡頭自拍預覽（請讓上半身入框）" : "後鏡頭預覽（由隊友協助拍攝）", cw * 0.5, ch - 12);
  }

  // 3 秒倒數數字疊加
  if (scanCountdownSec > 0) {
    pCtx.fillStyle = "rgba(0, 0, 0, 0.42)";
    pCtx.fillRect(0, 0, cw, ch);
    pCtx.fillStyle = "#fde047";
    pCtx.font = "900 72px ui-monospace, SFMono-Regular, sans-serif";
    pCtx.textAlign = "center";
    pCtx.textBaseline = "middle";
    pCtx.fillText(String(scanCountdownSec), cw * 0.5, ch * 0.48);
    pCtx.fillStyle = "#ffffff";
    pCtx.font = "bold 13px sans-serif";
    pCtx.fillText("請拿穩手機，保持人物在框內…", cw * 0.5, ch * 0.68);
  }
  pCtx.restore();
}

export async function startClothingScanPreview(opts = {}) {
  cancelScanCountdown();
  scanGuideMode = opts.guideMode === "accessory" ? "accessory" : "person";
  scanFrozenUntil = 0;
  scanPreviewActive = true;

  const wantFacing = opts.facingMode || "user";
  const statusEl = $("cloth-scan-status");
  if (statusEl) {
    statusEl.textContent = wantFacing === "user"
      ? "正在切換前鏡頭自拍預覽…"
      : "正在開啟後鏡頭預覽…";
  }

  const switched = await deps.switchCameraFacing?.(wantFacing, { notifySwitch: false });
  updateScanCameraBtnLabel();
  refreshClothingSwatchDom();

  if (statusEl) {
    const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
    if (!switched) {
      const errReason = state.lastCameraError ? `（${state.lastCameraError}）` : "";
      statusEl.textContent = `切換鏡頭失敗${errReason}：目前模式已保留，可點擊下方切換後鏡頭或重試`;
    } else {
      statusEl.textContent = isFront
        ? "前鏡頭已就緒：按下快門後將倒數 3 秒自動擷取特徵"
        : "後鏡頭已就緒：請對準玩家人形後按下快門";
    }
  }

  if (scanPreviewRaf) cancelAnimationFrame(scanPreviewRaf);
  scanPreviewRaf = requestAnimationFrame(drawScanPreviewFrame);
  return Boolean(switched);
}

export async function stopClothingScanPreview(restoreRear = true) {
  cancelScanCountdown();
  scanPreviewActive = false;
  scanFrozenUntil = 0;
  if (scanPreviewRaf) {
    cancelAnimationFrame(scanPreviewRaf);
    scanPreviewRaf = 0;
  }
  if (restoreRear && state.inGame) {
    await deps.restoreBattleCamera?.();
  }
}

export async function toggleClothingScanCamera() {
  cancelScanCountdown();
  const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
  const nextFacing = isFront ? "environment" : "user";
  const statusEl = $("cloth-scan-status");
  if (statusEl) statusEl.textContent = nextFacing === "user" ? "切換至前鏡頭…" : "切換至後鏡頭…";
  const ok = await deps.switchCameraFacing?.(nextFacing, { notifySwitch: true });
  updateScanCameraBtnLabel();
  if (statusEl) {
    if (!ok) {
      const errReason = state.lastCameraError ? `（${state.lastCameraError}）` : "";
      statusEl.textContent = `鏡頭切換失敗${errReason}：已保留目前辨人模式，請稍候重試`;
    } else {
      statusEl.textContent = nextFacing === "user"
        ? "前鏡頭自拍模式：按快門將倒數 3 秒擷取"
        : "後鏡頭模式：可由隊友協助拍攝全身";
    }
  }
}

export function setAccessoryScanZone(zone) {
  const valid = ["none", "arm", "head", "chest"].includes(zone) ? zone : "arm";
  state.accessoryScanZone = valid;
  scanGuideMode = valid === "none" ? "person" : scanGuideMode;
  if (state.clothingSig && valid === "none") {
    delete state.clothingSig.acc;
    delete state.clothingSig.accZone;
    state.clothingSig.summary = formatClothingSummary(state.clothingSig);
    persistClothingSigLocal(state.clothingSig);
    syncAiModeUi();
    deps.syncSelf?.(true);
  }
}

function updateScanCameraBtnLabel() {
  const btn = $("btn-cloth-flip-cam");
  if (!btn) return;
  const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
  btn.innerHTML = isFront
    ? `${pxIconHtml("refresh", 13)} 切換後鏡頭`
    : `${pxIconHtml("camera", 13)} 切換前鏡頭自拍`;
}

function refreshClothingSwatchDom() {
  const sum = state.clothingSig?.summary || formatClothingSummary(state.clothingSig);
  if (state.clothingSig) state.clothingSig.summary = sum;
  const dotsHtml = buildClothingSwatchDotsHtml(state.clothingSig);
  if ($("cloth-scan-swatches")) {
    $("cloth-scan-swatches").innerHTML = sum
      ? `<span class="cloth-swatch-chip">${dotsHtml}${pxIconHtml("check", 12)} 已建檔：${escHtml(sum)}</span>`
      : "尚未擷取特徵";
  }
  if ($("clothing-self-summary")) {
    $("clothing-self-summary").innerHTML = sum
      ? `${dotsHtml}已建檔：${escHtml(sum)}`
      : "尚未建檔";
  }
}

export function clearSelfAccessoryFeature() {
  if (!state.clothingSig) return;
  delete state.clothingSig.acc;
  delete state.clothingSig.accZone;
  state.clothingSig.summary = formatClothingSummary(state.clothingSig);
  if (!state.clothingSig.u || state.clothingSig.u.length === 0) {
    state.clothingSig = null;
  }
  persistClothingSigLocal(state.clothingSig);
  refreshClothingSwatchDom();
  syncAiModeUi();
  deps.syncSelf?.(true);
  deps.showToast("已清除配件色塊特徵", 1500);
}

export function captureSelfAccessorySwatch(zoneInput) {
  const now = nowMs();
  if (state.inDungeon) {
    deps.showToast("副本／突圍進行中禁止修改配件特徵", 2000);
    return;
  }
  if (now < (state.shieldLockUntil || 0)) {
    deps.showToast(`戰鬥鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止修改特徵`, 2200);
    return;
  }
  const zone = ["arm", "head", "chest"].includes(zoneInput)
    ? zoneInput
    : (["arm", "head", "chest"].includes(state.accessoryScanZone) ? state.accessoryScanZone : "arm");
  const video = $("cam-video");
  const statusEl = $("cloth-scan-status");
  if (!video || video.readyState < 2 || !video.videoWidth || isCameraInSwitchCooldown(now)) {
    if (statusEl) statusEl.textContent = "相機尚未就緒或正在切換鏡頭，請稍候再試";
    return;
  }

  scanGuideMode = "accessory";
  const sw = extractCenterSwatchBins(video);
  if (!sw) {
    if (statusEl) statusEl.textContent = "配件色塊擷取失敗，請把配件靠近中央綠框再試";
    return;
  }

  const prev = (state.clothingSig && typeof state.clothingSig === "object") ? { ...state.clothingSig } : { u: [], l: [] };
  prev.acc = sw.norm;
  prev.accZone = zone;
  prev.updatedAt = now;
  prev.summary = formatClothingSummary(prev);
  state.clothingSig = prev;
  persistClothingSigLocal(prev);

  refreshClothingSwatchDom();
  if (statusEl) {
    statusEl.textContent = `配件識別已建檔：${ACC_ZONE_LABELS[zone]}（主色：${sw.colorZh}），純數字同步不傳照片`;
  }
  playTone("loot");
  deps.showToast(`已登錄配件特徵：${ACC_ZONE_LABELS[zone]}（${sw.colorZh}）`, 2200);
  deps.syncSelf?.(true);
}

export function syncAiModeUi() {
  const chkIndoor = $("chk-ai");
  const chkOutdoor = $("chk-outdoor-ai");
  const statusEl = $("ai-status");
  const portalEl = $("ai-portal-summary");
  const indoorPanel = $("indoor-cqb-panel");
  const selMatch = $("sel-indoor-match-mode");
  const scanRow = $("clothing-scan-row");
  const summaryEl = $("clothing-self-summary");
  const isIndoor = state.aiMode === "indoor";
  const matchMode = state.indoorMatchMode || "generic";
  const now = nowMs();

  if (chkIndoor) chkIndoor.checked = isIndoor;
  if (chkOutdoor) chkOutdoor.checked = state.aiMode === "outdoor";
  // 手機端在設定頁隨時允許預先調整室內辨人模式與自拍建檔，避免因尚未切換室內模式而消失或重設
  const showIndoorPanel = state.platform !== "pc" || isIndoor;
  indoorPanel?.classList.toggle("hidden", !showIndoorPanel);
  if (selMatch && document.activeElement !== selMatch && selMatch.value !== matchMode) {
    selMatch.value = matchMode;
  }
  scanRow?.classList.toggle("hidden", !(showIndoorPanel && matchMode !== "generic"));
  if (summaryEl) {
    const sum = state.clothingSig?.summary || formatClothingSummary(state.clothingSig);
    const dotsHtml = buildClothingSwatchDotsHtml(state.clothingSig);
    summaryEl.innerHTML = sum ? `${dotsHtml}已建檔：${escHtml(sum)}` : "尚未建檔";
  }

  $("floor-ctrl-wrap")?.classList.add("hidden");
  if ($("hud-floor")) $("hud-floor").textContent = formatFloorLabel(state.floor || 1);
  if ($("scan-floor-val")) $("scan-floor-val").textContent = formatFloorLabel(state.floor || 1);
  if (!isIndoor && state.floor !== 1) state.floor = 1;

  const setFloorWrap = $("settings-floor-ctrl");
  if (setFloorWrap) {
    setFloorWrap.classList.toggle("hidden", !isIndoor);
    if ($("set-floor-val")) $("set-floor-val").textContent = formatFloorLabel(state.floor || 1);
    const maxInp = $("input-set-max-floor");
    const minInp = $("input-set-min-floor");
    if (maxInp && maxInp !== document.activeElement) maxInp.value = String(Math.max(1, state.maxFloor || 1));
    if (minInp && minInp !== document.activeElement) minInp.value = String(Math.max(0, state.minBasement || 0));
    const lockCheck = canManuallyAdjustFloor(now);
    const btnUp = $("btn-set-floor-up");
    const btnDown = $("btn-set-floor-down");
    if (btnUp) btnUp.disabled = !lockCheck.ok;
    if (btnDown) btnDown.disabled = !lockCheck.ok;
    const hintEl = $("set-floor-lock-hint");
    if (hintEl) {
      hintEl.textContent = lockCheck.ok
        ? (now < (state.manualFloorBurstUntil || 0)
          ? `可連續微調中（剩 ${Math.ceil((state.manualFloorBurstUntil - now) / 1000)}s 後鎖定 10 分鐘）`
          : "建築範圍內可校正（戰鬥鎖 30 秒 · 校正冷卻 10 分鐘）")
        : lockCheck.reason;
    }
  }

  if (portalEl) {
    const list = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
    const stairCnt = list.filter((p) => p && p.kind === "stairs").length;
    const doorCnt = list.filter((p) => p && p.kind === "door").length;
    portalEl.textContent = list.length > 0
      ? `門框／樓梯轉換點：門框 ${doorCnt} 處 · 樓梯 ${stairCnt} 處（總計 ${list.length}）`
      : "門框／入口轉換點：尚未掃描";
  }

  const sug = detectEnvironmentSuggestion(false);
  const sugTxt = sug.mode === "indoor" ? `建議：室內（${sug.reason}）` : `建議：室外（${sug.reason}）`;
  const detectNote = state.aiLowLight
    ? " · 低光已降頻容錯（射擊不受阻）"
    : (state.aiDetectFailed ? " · 暫無辨識框（地圖/方位圈兜底）" : "");
  const transTxt = state.floorTransitionDir === "up"
    ? " · 偵測上樓中"
    : (state.floorTransitionDir === "down" ? " · 偵測下樓中" : (state.onStairwell ? " · 樓道中" : ""));

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = `狀態：正在下載純本機人形辨識模型… · ${sugTxt}`;
    } else if (isIndoor) {
      const portalCnt = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals.length : 0;
      const modeNameMap = {
        clothing: "室內穿著特徵模式",
        accessory: "室內配件識別模式",
        clothing_accessory: "室內衣物＋配件雙重模式",
        generic: "室內空間作戰模式",
      };
      const mLabel = modeNameMap[matchMode] || modeNameMap.generic;
      statusEl.textContent = `狀態：${mLabel}（${formatFloorLabel(state.floor || 1)} · 轉換點 ${portalCnt} 處${transTxt}${detectNote}）`;
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = `狀態：室外模式運行中（遮蔽模式${state.coverSystemEnabled ? "開" : "關"} · ${sugTxt}${detectNote}）`;
    } else {
      statusEl.textContent = `狀態：AI 統一判定（${sugTxt}；室內外皆不可隔牆互射${detectNote}）`;
    }
  }
}

export async function setAiVisionMode(targetMode, opts = {}) {
  const mode = (targetMode === "indoor" || targetMode === "outdoor") ? targetMode : "off";
  const now = nowMs();
  const allowInDungeon = Boolean(opts.allowInDungeon);
  const lightweight = Boolean(opts.lightweight);
  const silent = Boolean(opts.silent);
  const sug = detectEnvironmentSuggestion(false);

  if (mode === "indoor" && state.inDungeon && !allowInDungeon) {
    syncAiModeUi();
    if (!silent) deps.showToast("副本進行中請透過 360° 掃描或 AI 統一判定", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && !allowInDungeon && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    if (!silent) deps.showToast(`戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換空間模式`, 2200);
    return false;
  }

  if (mode === "off") {
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiEntryPortals = [];
    state.aiCrowdWarn = false;
    state.aiDetectFailed = false;
    state.aiDetectStatus = "off";
    state.floor = 1;
    resetStairDetectorState(true);
    syncAiModeUi();
    deps.syncSelf(true);
    return true;
  }

  if (mode === "indoor") {
    if (state.coverSystemEnabled) {
      state.coverSystemEnabled = false;
      state.inCover = false;
      state.peeking = false;
      coverDarkStreak = 0;
      if ($("chk-cover-detect")) $("chk-cover-detect").checked = false;
    }
  } else if (mode === "outdoor" && !state.coverUserDisabled) {
    state.coverSystemEnabled = true;
    try { localStorage.setItem(COVER_DETECT_KEY, "1"); } catch (_) {}
    if ($("chk-cover-detect")) $("chk-cover-detect").checked = true;
    state.aiEntryPortals = [];
    resetCoverSampleState();
    resetStairDetectorState(true);
  } else if (mode === "outdoor") {
    state.aiEntryPortals = [];
    resetStairDetectorState(true);
  }

  if (lightweight || isActivePveCombat()) {
    state.aiMode = mode;
    state.aiEnabled = Boolean(aiModel);
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `室內作戰模式已啟用（${formatFloorLabel(state.floor || 1)} · 門框／樓梯轉換點就緒）`
          : `室外模式已啟用（遮蔽模式：${state.coverSystemEnabled ? "已自動開啟" : "已維持手動關閉"}）`,
        2000
      );
    }
    return true;
  }

  if (aiModel) {
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}${sug.mode === "indoor" ? " · AI 判定室內吻合" : ""}）`
          : `戶外 AI 已啟動（遮蔽模式：${state.coverSystemEnabled ? "開" : "關"}）`,
        2200
      );
    }
    return true;
  }

  if (aiLoading) return false;
  aiLoading = true;
  syncAiModeUi();
  try {
    if (!window.tf) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    if (!window.cocoSsd) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    aiLoading = false;
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}）`
          : `戶外 AI 已啟動（遮蔽模式：${state.coverSystemEnabled ? "開" : "關"}）`,
        2200
      );
    }
    return true;
  } catch (_) {
    aiLoading = false;
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiEntryPortals = [];
    state.aiDetectFailed = true;
    state.aiDetectStatus = "no_match";
    state.floor = 1;
    resetStairDetectorState(true);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) deps.showToast("人形 AI 模型載入失敗，射擊改由地圖／方位圈兜底", 2200);
    return false;
  }
}

export function stepPersonAiDetection(now) {
  if (!state.aiEnabled || !aiModel || isActivePveCombat() || aiDetectBusy || scanPreviewActive) {
    if (!state.aiEnabled) {
      state.aiBoxes = [];
      state.aiCrowdWarn = false;
      state.aiDetectFailed = false;
      state.aiDetectStatus = "off";
    }
    return;
  }

  if (isGunAnimBusy(now)) {
    return;
  }

  if (isCameraInSwitchCooldown(now)) {
    state.aiDetectStatus = "switching";
    return;
  }

  const isIndoor = state.aiMode === "indoor";
  const matchMode = state.indoorMatchMode || "generic";
  const wantClothingSig = matchMode === "clothing" || matchMode === "accessory" || matchMode === "clothing_accessory";
  let detectInterval = isIndoor ? 340 : 480;
  if (state.vrMode) detectInterval += 140;
  if (state.aiLowLight) detectInterval += 180;
  if (now - lastAiDetectMs < detectInterval) return;

  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) {
    state.aiDetectFailed = true;
    state.aiDetectStatus = "no_match";
    return;
  }

  lastAiDetectMs = now;
  aiDetectBusy = true;

  const minScore = isIndoor
    ? (state.aiLowLight ? 0.28 : 0.34)
    : (state.aiLowLight ? 0.36 : 0.42);

  aiModel.detect(video, 6, minScore)
    .then((preds) => {
      const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
      const doneNow = nowMs();
      const dtAi = lastAiResultMs > 0 ? clamp((doneNow - lastAiResultMs) / 1000, 0.16, 1.4) : 0.35;
      lastAiResultMs = doneNow;

      const prevBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
      const usedPrev = new Set();
      const nextBoxes = [];

      (preds || []).forEach((p) => {
        if (p.class !== "person") return;
        const x = p.bbox[0] / vw, y = p.bbox[1] / vh, w = p.bbox[2] / vw, h = p.bbox[3] / vh;
        const cx = x + w * 0.5, cy = y + h * 0.5;
        let bestIdx = -1, bestD = 0.26;
        for (let i = 0; i < prevBoxes.length; i++) {
          if (usedPrev.has(i)) continue;
          const d = Math.hypot(cx - prevBoxes[i].cx, cy - prevBoxes[i].cy);
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        let speed = 0;
        if (bestIdx >= 0) {
          usedPrev.add(bestIdx);
          speed = Math.hypot(cx - prevBoxes[bestIdx].cx, cy - prevBoxes[bestIdx].cy) / dtAi;
        }
        const boxObj = { x, y, w, h, cx, cy, speed, score: p.score || 0.5, seenAt: doneNow };
        if (wantClothingSig) boxObj.clothingSig = extractClothingSigFromVideo(video, boxObj);
        nextBoxes.push(boxObj);
      });

      const persistMs = isIndoor ? (state.aiLowLight ? 720 : 520) : 380;
      if (nextBoxes.length === 0 && prevBoxes.length > 0) {
        state.aiBoxes = prevBoxes.filter((b) => doneNow - (b.seenAt || 0) <= persistMs);
      } else {
        state.aiBoxes = nextBoxes;
      }

      state.aiDetectFailed = state.aiBoxes.length === 0;
      state.aiDetectStatus = state.aiBoxes.length > 0
        ? "ok"
        : (state.aiLowLight ? "low_light" : "no_match");

      if (isIndoor) updateEntryPortalsFromBoxes(state.aiBoxes, doneNow);
    })
    .catch(() => {
      state.aiDetectFailed = true;
      state.aiDetectStatus = state.aiLowLight ? "low_light" : "no_match";
    })
    .finally(() => { aiDetectBusy = false; });
}

async function runClothingCaptureNow() {
  const now = nowMs();
  const video = $("cam-video");
  const statusEl = $("cloth-scan-status");
  if (!video || video.readyState < 2 || !video.videoWidth || isCameraInSwitchCooldown(now)) {
    if (statusEl) statusEl.textContent = "相機尚未就緒或正在切換鏡頭，請稍候再試";
    return;
  }

  if (!aiModel) {
    if (statusEl) statusEl.textContent = "正在載入 AI 人形驗證模型…";
    const ok = await setAiVisionMode("indoor", { silent: true });
    if (!ok || !aiModel) {
      if (statusEl) statusEl.textContent = "AI 模型載入失敗，無法進行人形驗證";
      return;
    }
  }

  if (statusEl) statusEl.textContent = "AI 人形驗證與色彩擷取中…";
  try {
    const minScore = state.aiLowLight ? 0.24 : 0.30;
    const preds = await aiModel.detect(video, 6, minScore);
    const persons = (preds || []).filter((p) => p.class === "person");
    if (persons.length === 0) {
      if (statusEl) statusEl.textContent = "畫面未偵測到人形（請稍微拿遠手機讓胸口入框，或補光再試）";
      playTone("empty");
      return;
    }

    const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
    persons.sort((a, b) => {
      const scorePerson = (p) => {
        const area = (p.bbox[2] * p.bbox[3]) / (vw * vh);
        const cx = (p.bbox[0] + p.bbox[2] * 0.5) / vw;
        const centerBonus = Math.max(0.4, 1 - Math.abs(cx - 0.5) * 1.1);
        return area * centerBonus;
      };
      return scorePerson(b) - scorePerson(a);
    });
    const best = persons[0];
    const normBox = { x: best.bbox[0] / vw, y: best.bbox[1] / vh, w: best.bbox[2] / vw, h: best.bbox[3] / vh };

    const extracted = extractClothingSigFromVideo(video, normBox);
    if (!extracted) {
      if (statusEl) statusEl.textContent = "特徵擷取失敗，請微調距離再試";
      return;
    }

    // 保留玩家先前掃描好的配件色塊，避免重拍衣物時把配件洗掉
    const prevAcc = state.clothingSig?.acc;
    const prevAccZone = state.clothingSig?.accZone;
    const sig = {
      u: extracted.u,
      l: extracted.l,
      updatedAt: nowMs(),
    };
    if (Array.isArray(prevAcc) && prevAcc.length > 0 && prevAccZone && prevAccZone !== "none") {
      sig.acc = prevAcc;
      sig.accZone = prevAccZone;
    }
    sig.summary = formatClothingSummary(sig);

    // 定格顯示擷取到的玩家畫面 1.6 秒，確認拍攝成功
    const prevCanvas = $("cloth-scan-canvas");
    if (prevCanvas) {
      const pCtx = prevCanvas.getContext("2d");
      if (pCtx) {
        const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
        pCtx.save();
        pCtx.clearRect(0, 0, prevCanvas.width, prevCanvas.height);
        if (isFront) {
          pCtx.translate(prevCanvas.width, 0);
          pCtx.scale(-1, 1);
        }
        pCtx.drawImage(video, best.bbox[0], best.bbox[1], best.bbox[2], best.bbox[3], 0, 0, prevCanvas.width, prevCanvas.height);
        pCtx.restore();
        scanFrozenUntil = nowMs() + 1600;
      }
    }

    let clashName = "";
    state.enemies.forEach((e) => {
      if (!e || !e.clothingSig || clashName) return;
      const d = distMeters(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng);
      if (d <= 45 && compareClothingSig(sig, e.clothingSig) >= 0.78) {
        clashName = e.codename || "其他玩家";
      }
    });

    state.clothingSig = sig;
    persistClothingSigLocal(sig);
    refreshClothingSwatchDom();
    if (statusEl) {
      statusEl.textContent = clashName
        ? `建檔成功 (${sig.summary})，但與「${clashName}」穿著高度相似（建議加拍配件色塊防撞衫）！`
        : `驗證通過！已儲存本人特徵 (${sig.summary})，純數字同步不傳照片`;
    }
    playTone("loot");
    deps.showToast(`本人穿著特徵已建檔：${sig.summary}`, 2200);
    deps.syncSelf(true);
  } catch (_) {
    if (statusEl) statusEl.textContent = "驗證發生異常，請再試一次";
  }
}

export async function captureSelfClothingFeature(opts = {}) {
  const now = nowMs();
  if (state.inDungeon) {
    deps.showToast("副本／突圍進行中禁止修改穿著特徵", 2000);
    return;
  }
  if (now < (state.shieldLockUntil || 0)) {
    deps.showToast(`戰鬥鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止重拍穿著特徵`, 2200);
    return;
  }
  if (scanCountdownTimer) return;

  scanGuideMode = "person";
  const isFront = Boolean(deps.getCameraMeta?.()?.isFront || state.cameraFacing === "user");
  const wantDelay = opts.immediate ? 0 : (opts.countdownSec != null ? Number(opts.countdownSec) : (isFront ? 3 : 0));

  if (wantDelay > 0) {
    scanCountdownSec = Math.ceil(wantDelay);
    const statusEl = $("cloth-scan-status");
    if (statusEl) statusEl.textContent = `${scanCountdownSec} 秒後自動自拍擷取，請拿穩手機…`;
    playTone("hit");
    scanCountdownTimer = setInterval(() => {
      scanCountdownSec -= 1;
      if (scanCountdownSec > 0) {
        if (statusEl) statusEl.textContent = `${scanCountdownSec} 秒後自動自拍擷取，請拿穩手機…`;
        playTone("hit");
      } else {
        cancelScanCountdown();
        runClothingCaptureNow();
      }
    }, 1000);
    return;
  }

  await runClothingCaptureNow();
}

export function sampleCoverCamera(now) {
  if (!state.coverSystemEnabled || state.aiMode === "indoor" || isCameraInSwitchCooldown(now) || scanPreviewActive) {
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    return;
  }
  const interval = (isActivePveCombat() || state.vrMode) ? 620 : 420;
  if (now - lastCoverSampleMs < interval) return;
  lastCoverSampleMs = now;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !deps.hasCameraStream()) {
    state.inCover = false;
    coverDarkStreak = 0;
    return;
  }
  if (!coverSampleCanvas) {
    coverSampleCanvas = document.createElement("canvas");
    coverSampleCanvas.width = 16; coverSampleCanvas.height = 12;
    coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!coverSampleCtx) return;
  try {
    coverSampleCtx.drawImage(video, 0, 0, 16, 12);
    const data = coverSampleCtx.getImageData(0, 0, 16, 12).data;
    let sum = 0, sumSq = 0, rSum = 0, gSum = 0, bSum = 0;
    const n = 16 * 12;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += lum; sumSq += lum * lum;
      rSum += r; gSum += g; bSum += b;
    }
    const mean = sum / n;
    const stdDev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    const redRatio = rSum / Math.max(1, rSum + gSum + bSum);

    if (coverAmbientMean == null) coverAmbientMean = Math.max(mean, 12);

    const fingerCover = mean < 68 && stdDev < 9.5 && redRatio > 0.46;
    const suddenDrop = coverAmbientMean >= 30 && mean < coverAmbientMean * 0.36 && stdDev < 6.0;
    const flatOccluded = mean < 6 && stdDev < 2.2 && coverAmbientMean >= 20;

    if (fingerCover || suddenDrop || flatOccluded) {
      coverDarkStreak = Math.min(6, coverDarkStreak + 1);
    } else {
      coverDarkStreak = 0;
      coverAmbientMean = coverAmbientMean * 0.90 + mean * 0.10;
    }

    const blocked = coverDarkStreak >= 2;
    const wasInCover = state.inCover;
    if (blocked) {
      state.inCover = true;
      state.peeking = false;
    } else {
      if (wasInCover) state.peekUntil = now + 2600;
      state.inCover = false;
      state.peeking = now < state.peekUntil || state.firing;
    }
  } catch (_) {}
}

// §3.1 手機低功耗混合室內外跨平台清樓判定（免常駐高耗電全幀推論：依建築內外與 PC 探頭 stance 決定可交火性）
export function evaluateHybridBuildingCrossPlatformGuard(selfState, remotePlayer) {
  if (!selfState || !remotePlayer) return { canEngage: true, mode: "open" };
  const selfIndoor = selfState.aiMode === "indoor" || Boolean(selfState.pcInsideBuilding);
  const remotePeeking = remotePlayer.stance === "peek" || Boolean(remotePlayer.peeking);
  const remoteIndoor = Boolean(remotePlayer.inIndoorCqb);
  if (selfIndoor === remoteIndoor) return { canEngage: true, mode: selfIndoor ? "same_indoor" : "same_outdoor" };
  if (remotePeeking) return { canEngage: true, mode: "window_peek_exposure" };
  return { canEngage: false, mode: "building_shell_occluded" };
}

