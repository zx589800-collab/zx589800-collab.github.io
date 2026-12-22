// ==========================================================
// GLOBAL AR HUNT V11 - 純本機 AI 人形偵測、360° 空間掃描、即時上下樓判定與室外自動遮蔽 (vision_ai.js)
// 1. AI 統一判定室內／戶外：整合 OSM 建物多邊形 + GPS 精度 + 鏡頭天空／天花板／低光視覺特徵
// 2. 新增即時上下樓偵測（DeviceMotion 重力軸步伐加速度 + 階梯橫紋 + 俯仰角 + 樓梯轉換點），嚴格遵守建築樓層上下限
// 3. 室外模式自動開啟遮蔽偵測（保留玩家手動關閉偏好不被覆蓋）；室內暫停不影響回室外自動恢復
// 4. 主畫面隱藏樓層 +/- 按鈕，統一由設定頁校正（含 30 秒戰鬥鎖 + 10 分鐘校正冷卻，含 20 秒連續微調緩衝）
// 5. 完整保留 COCO-SSD 人形模型、HSV 穿著特徵建檔、照片識別與低光容錯
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import { playTone } from "./audio.js?v=10.0";
import { compareClothingSig } from "./ai_matcher.js?v=10.5.3";
import { state, nowMs, COVER_DETECT_KEY } from "./state.js?v=10.5.3";
import { isPointInsideAnyBuilding } from "./buildings.js?v=11.0";

const BIN_NAMES_ZH = ["黑", "灰", "白", "紅", "橘", "黃", "綠", "青", "藍", "紫", "粉", "棕"];
const COVER_USER_OFF_KEY = "ar_cover_user_off_v11";

export const FLOOR_COMBAT_LOCK_MS = 30 * 1000;
export const MANUAL_FLOOR_COOLDOWN_MS = 10 * 60 * 1000;
const MANUAL_FLOOR_BURST_MS = 20 * 1000;
const STAIR_CONFIRM_MS = 3200;
const FLOOR_AUTO_COOLDOWN_MS = 7500;

let deps = {
  showToast: () => {},
  syncSelf: () => {},
  hasCameraStream: () => false,
  isPveBusy: () => false,
};

let aiModel = null;
let aiLoading = false;
let aiDetectBusy = false;
let lastAiDetectMs = 0;
let lastAiResultMs = 0;

let clothSampleCanvas = null;
let clothSampleCtx = null;

let coverSampleCanvas = null;
let coverSampleCtx = null;
let lastCoverSampleMs = 0;
let coverAmbientMean = null;
let coverDarkStreak = 0;

// ── V11 輕量環境、門框與樓梯取樣畫布（24x18，低耗能） ──
let envSampleCanvas = null;
let envSampleCtx = null;
let lastEnvSampleMs = 0;
let lastCamEnvMetrics = {
  skyRatio: 0,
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

// ── V11 即時上下樓慣性感測狀態 ──
let motionListenerBound = false;
const gravEst = { x: 0, y: 9.8, z: 0, ready: false };
let lastVertSampleAt = 0;
let lastVertPeakAt = 0;
let lastVertPeakVal = 0;
let prevVertNegDip = 0;
let recentStepTimes = [];
let stairUpBias = 0;
let stairDownBias = 0;
let stairAccumMs = 0;
let lastStairStepCheckMs = 0;
let floorAutoCooldownUntil = 0;
let lastFloorBoundHintAt = 0;

// ── V11 360° 掃描狀態與副本動態室內外檢測狀態 ──
let spaceScan = {
  active: false,
  accumDeg: 0,
  lastHeading: null,
  startedAt: 0,
  lastSampleAt: 0,
  indoorVotes: 0,
  outdoorVotes: 0,
  doorCandidates: [],
  stairCandidates: [],
  completed: false,
};

let lastDynamicEnvCheckMs = 0;
let dynamicEnvStreakMode = "";
let dynamicEnvStreakCount = 0;

function resetStairDetectorState() {
  recentStepTimes = [];
  stairUpBias = 0;
  stairDownBias = 0;
  stairAccumMs = 0;
  prevVertNegDip = 0;
  lastVertPeakVal = 0;
  state.floorTransitionDir = "";
  state.floorTransitionUntil = 0;
}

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

  const acc = e?.acceleration;
  const lx = (acc && Number.isFinite(acc.x)) ? Number(acc.x) : (gx - gravEst.x);
  const ly = (acc && Number.isFinite(acc.y)) ? Number(acc.y) : (gy - gravEst.y);
  const lz = (acc && Number.isFinite(acc.z)) ? Number(acc.z) : (gz - gravEst.z);

  // 沿重力方向投影垂直加速度（正＝向上施力／煞車，負＝向下失重／踩落）
  const aVert = (lx * gravEst.x + ly * gravEst.y + lz * gravEst.z) / gMag;
  const now = nowMs();
  lastVertSampleAt = now;

  if (aVert < -1.15) {
    prevVertNegDip = Math.min(prevVertNegDip, aVert);
  }
  if (aVert > 1.35 && now - lastVertPeakAt >= 320) {
    lastVertPeakAt = now;
    lastVertPeakVal = aVert;
    recentStepTimes.push(now);
    const cutoff = now - 2400;
    while (recentStepTimes.length > 0 && recentStepTimes[0] < cutoff) {
      recentStepTimes.shift();
    }

    // 判斷單步垂直波形不對稱：
    // 下樓常先有較深負向失重再出現銳利煞車正波峰；上樓則是主動向上蹬踏且落差較緩和
    const dropMag = Math.abs(prevVertNegDip);
    if (dropMag >= 2.05 && aVert >= 2.2) {
      stairDownBias = Math.min(10, stairDownBias + 1.15);
    } else if (aVert >= 1.45 && dropMag <= 1.75) {
      stairUpBias = Math.min(10, stairUpBias + 0.95);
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
  if (typeof state.lastManualFloorCalibAt !== "number") state.lastManualFloorCalibAt = 0;
  if (typeof state.manualFloorBurstUntil !== "number") state.manualFloorBurstUntil = 0;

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

// ── V11 樓層格式化、上下界設定、手動校正防作弊鎖與換層空間重設 ──
export function formatFloorLabel(floor) {
  const n = Math.round(Number(floor) || 1);
  if (n < 0) return `B${Math.abs(n)}F`;
  return `${Math.max(1, n)}F`;
}

export function setSpaceFloorBounds(maxFloorInput, minBasementInput) {
  const rawMax = Math.round(Number(maxFloorInput));
  const rawMinB = Math.round(Number(minBasementInput));
  // 最高 0 或 1 皆視為 1F；最低 0 視為無地下層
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

  // 上下樓換層時重設該層門框，保留樓梯轉接點
  if (prevFloor !== f && state.aiMode === "indoor") {
    resetFloorSpacePortals(f);
  }

  syncAiModeUi();
  if (!silent) deps.showToast(`🏢 目前樓層已設定為 ${formatFloorLabel(f)}`, 1400);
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

// 供設定頁使用的手動樓層校正（套用 30 秒戰鬥鎖 ＋ 10 分鐘校正冷卻；首次點擊後 20 秒內可連續調至正確樓層）
export function manualAdjustSpaceFloor(delta = 1, opts = {}) {
  const now = nowMs();
  if (!opts.bypassLock) {
    const check = canManuallyAdjustFloor(now);
    if (!check.ok) {
      deps.showToast(`🔒 ${check.reason}`, 2000);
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
    deps.showToast(`🏢 已校正為 ${formatFloorLabel(f)}（20 秒內可微調，結束後進入 10 分鐘冷卻）`, 1800);
  }
  syncAiModeUi();
  return { ok: true, floor: f };
}

// ── V11 輕量鏡頭特徵取樣：天空比例、低光旗標、暖色室內光源、落地門框與階梯橫紋 ──
function sampleEnvCameraMetrics(force = false) {
  const now = nowMs();
  if (isCameraInSwitchCooldown(now)) return lastCamEnvMetrics;
  const isIndoor = state.aiMode === "indoor";
  const minInterval = isIndoor
    ? (state.vrMode ? 850 : 650)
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

    let topSum = 0, topCnt = 0, skyPixels = 0;
    let fullSum = 0, warmPixels = 0;
    const midColLums = new Float32Array(W); // y: 4..11
    const botColLums = new Float32Array(W); // y: 12..17
    const rowMidLums = new Float32Array(H); // 偵測樓梯連續水平階梯邊緣
    const colSkyPixels = new Uint8Array(W);

    for (let y = 0; y < H; y++) {
      let rowSum = 0;
      let rowCnt = 0;
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        fullSum += lum;
        if (r > b + 14 && lum > 55 && lum < 235) warmPixels += 1;

        const isBlueSky = b > r + 14 && b > 115 && lum > 95;
        const isBrightOvercastSky = lum > 205 && Math.abs(r - b) < 16 && b >= r - 6;

        if (x >= 4 && x <= W - 5) {
          rowSum += lum;
          rowCnt += 1;
        }
        if (y >= 4 && y <= 11) {
          midColLums[x] += lum / 8;
          if (isBlueSky || isBrightOvercastSky) colSkyPixels[x] += 1;
        } else if (y >= 12 && y <= 17) {
          botColLums[x] += lum / 6;
        }

        if (y < 6) {
          topSum += lum;
          topCnt += 1;
          if (isBlueSky || isBrightOvercastSky) skyPixels += 1;
        }
      }
      rowMidLums[y] = rowCnt > 0 ? rowSum / rowCnt : 0;
    }

    // 落地門框判讀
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

    // 放寬樓梯水平明暗交替偵測（涵蓋畫面 y=6..16，適配室內木階／低對比水泥階）
    let stairTransitions = 0;
    let stairStrength = 0;
    let prevSign = 0;
    for (let y = 6; y < H - 1; y++) {
      const diff = rowMidLums[y + 1] - rowMidLums[y];
      if (Math.abs(diff) >= 5.0) {
        const sign = diff > 0 ? 1 : -1;
        if (prevSign !== 0 && sign !== prevSign) {
          stairTransitions += 1;
          stairStrength += Math.abs(diff);
        }
        prevSign = sign;
      }
    }
    const stairScore = stairTransitions >= 2 ? stairStrength / stairTransitions : 0;

    const total = W * H;
    const fullMean = fullSum / total;
    const lowLight = fullMean < 58;
    state.aiLowLight = lowLight;

    lastCamEnvMetrics = {
      skyRatio: topCnt > 0 ? skyPixels / topCnt : 0,
      topMean: topCnt > 0 ? topSum / topCnt : 110,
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

// ── V11 即時室內 AI 上下樓偵測（融合步伐加速度、階梯橫紋、俯仰角與樓梯轉換點） ──
export function stepFloorTransitionDetection(now = nowMs()) {
  if (!state.inGame || state.aiMode !== "indoor" || isCameraInSwitchCooldown(now)) {
    if (state.floorTransitionDir && now >= (state.floorTransitionUntil || 0)) {
      state.floorTransitionDir = "";
    }
    return;
  }

  const dtMs = lastStairStepCheckMs > 0 ? clamp(now - lastStairStepCheckMs, 40, 1000) : 250;
  if (now - lastStairStepCheckMs < 240) return;
  lastStairStepCheckMs = now;

  // 衰減過期的上下樓傾向值
  const decay = Math.exp(-dtMs / 4500);
  stairUpBias *= decay;
  stairDownBias *= decay;

  const cam = sampleEnvCameraMetrics(false);
  const cutoff = now - 1600;
  const recentSteps = recentStepTimes.filter((t) => t >= cutoff).length;
  const motionActive = recentSteps >= 2 || state.moveState === "walk" || state.moveState === "run";

  const curH = Number.isFinite(state.heading) ? state.heading : 0;
  const nearStairPortal = (Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : []).some(
    (p) => p && p.kind === "stairs" && Math.abs(diffDeg(curH, p.headingDeg ?? curH)) <= 62
  );
  const hasStairVisual = Boolean(cam.valid && cam.stairScore >= 6.8 && cam.stairTransitions >= 2);
  const pitch = Number.isFinite(state.pitch) ? state.pitch : 0;
  const stairPitch = pitch >= -48 && pitch <= 16;

  // 滿足「行進中」且具備（樓梯橫紋／靠近樓梯轉換點／明顯上下樓步伐加速度）之一
  const hasStrongVertStep = (now - lastVertSampleAt < 1200) && lastVertPeakVal >= 1.85 && recentSteps >= 2;
  const onStairs = motionActive && stairPitch && (hasStairVisual || nearStairPortal || hasStrongVertStep);

  if (onStairs) {
    // 結合俯仰角輔助判讀：陡俯視(-19°以下)偏下樓；平視／微俯(-16°~+16°)偏上樓
    if (pitch <= -19) stairDownBias = Math.min(10, stairDownBias + 0.32);
    else if (pitch >= -15) stairUpBias = Math.min(10, stairUpBias + 0.28);

    const inc = hasStairVisual && hasStrongVertStep ? dtMs * 1.25 : dtMs * 0.85;
    stairAccumMs = Math.min(STAIR_CONFIRM_MS + 400, stairAccumMs + inc);

    if (stairAccumMs >= 900) {
      state.floorTransitionDir = stairUpBias >= stairDownBias ? "up" : "down";
      state.floorTransitionUntil = now + 2200;
    }
  } else {
    stairAccumMs = Math.max(0, stairAccumMs - dtMs * 0.75);
    if (state.floorTransitionDir && now >= (state.floorTransitionUntil || 0)) {
      state.floorTransitionDir = "";
    }
  }

  if (stairAccumMs >= STAIR_CONFIRM_MS && now >= floorAutoCooldownUntil) {
    const delta = stairUpBias >= stairDownBias ? 1 : -1;
    const curFloor = Math.round(Number(state.floor || 1));
    const maxFloor = Math.max(1, Number(state.maxFloor) || 1);
    const minBasement = Math.max(0, Number(state.minBasement) || 0);
    const minAllowed = minBasement > 0 ? -minBasement : 1;

    let targetFloor = curFloor + delta;
    if (curFloor === 1 && delta < 0) targetFloor = minBasement > 0 ? -1 : 1;
    else if (curFloor === -1 && delta > 0) targetFloor = 1;
    targetFloor = clamp(targetFloor, minAllowed, maxFloor);

    stairAccumMs = 0;
    stairUpBias = 0;
    stairDownBias = 0;

    if (targetFloor === curFloor) {
      if (now - lastFloorBoundHintAt >= 20000) {
        lastFloorBoundHintAt = now;
        const limitTxt = delta > 0 ? `最高 ${formatFloorLabel(maxFloor)}` : `最低 ${formatFloorLabel(minAllowed)}`;
        deps.showToast(`🪜 偵測到${delta > 0 ? "上樓" : "下樓"}動作，但建築範圍已設為${limitTxt}（可於設定 → AI/羅盤調整）`, 2600);
      }
      floorAutoCooldownUntil = now + 10000;
      return;
    }

    setSpaceFloor(targetFloor, true);
    state.floorTransitionDir = "";
    state.floorTransitionUntil = 0;
    floorAutoCooldownUntil = now + FLOOR_AUTO_COOLDOWN_MS;
    deps.showToast(`🪜 AI 偵測到${delta > 0 ? "上樓" : "下樓"}：已自動切換至 ${formatFloorLabel(targetFloor)}`, 2200);
    deps.syncSelf?.(true);
  }
}

// ── V11 室內／戶外環境 AI 綜合判定（建物位置 + GPS 精度 + 鏡頭天空／室內光特徵） ──
export function detectEnvironmentSuggestion(forceCamSample = false) {
  const acc = Number(state.accuracy || 999);
  const hasGps = Boolean(state.hasGps);
  const inBuilding = Boolean(
    Number.isFinite(state.lat) && Number.isFinite(state.lng) && isPointInsideAnyBuilding(state.lat, state.lng)
  );
  const cam = sampleEnvCameraMetrics(forceCamSample);

  let indoorScore = 0;
  let outdoorScore = 0;
  const reasons = [];

  if (inBuilding) {
    indoorScore += 42;
    reasons.push("位於建物輪廓內");
  }
  if (!hasGps || acc > 26) {
    indoorScore += !hasGps ? 36 : 26;
    reasons.push(!hasGps ? "無戶外 GPS" : `GPS 誤差 ±${Math.round(acc)}m`);
  } else if (acc <= 10 && !inBuilding) {
    outdoorScore += 32;
    reasons.push(`GPS 精準 ±${Math.round(acc)}m`);
  }

  if (cam.valid) {
    if (cam.skyRatio >= 0.24) {
      outdoorScore += 44;
      reasons.push("鏡頭偵測戶外天空");
    } else if (cam.skyRatio <= 0.04) {
      indoorScore += 22;
      if (cam.warmRatio >= 0.25) {
        indoorScore += 16;
        reasons.push("室內天花板與暖色光源");
      } else if (cam.fullMean < 95) {
        indoorScore += 14;
        reasons.push(cam.lowLight ? "室內低光環境" : "室內亮度特徵");
      }
    }
  } else if ((coverAmbientMean ?? 110) < 42) {
    indoorScore += 18;
    reasons.push("環境光線偏暗");
  }

  if (spaceScan.active && (spaceScan.indoorVotes + spaceScan.outdoorVotes) >= 4) {
    if (spaceScan.indoorVotes > spaceScan.outdoorVotes) indoorScore += 18;
    else outdoorScore += 18;
  }

  const mode = indoorScore >= outdoorScore ? "indoor" : "outdoor";
  const diff = Math.abs(indoorScore - outdoorScore);
  const confidence = clamp(0.55 + diff / 110, 0.55, 0.96);
  const reason = reasons.length > 0
    ? reasons.slice(0, 2).join(" · ")
    : (mode === "indoor" ? "室內環境特徵吻合" : "室外開闊環境特徵");

  state.aiEnvSuggestion = {
    mode,
    confidence: Number(confidence.toFixed(2)),
    reason,
    inBuilding,
    skyRatio: Number((cam.skyRatio || 0).toFixed(2)),
    lowLight: Boolean(cam.lowLight),
    updatedAt: nowMs(),
  };
  return state.aiEnvSuggestion;
}

// ── V11 360° 旋轉掃描、門框 55° 去重與樓梯轉接口紀錄 ──
export function startSpaceScan360() {
  spaceScan = {
    active: true,
    accumDeg: 0,
    lastHeading: Number.isFinite(state.heading) ? state.heading : 0,
    startedAt: nowMs(),
    lastSampleAt: 0,
    indoorVotes: 0,
    outdoorVotes: 0,
    doorCandidates: [],
    stairCandidates: [],
    completed: false,
  };
  detectEnvironmentSuggestion(true);
  return getSpaceScanState();
}

export function stepSpaceScan360(now = nowMs()) {
  if (!spaceScan.active) return getSpaceScanState();
  if (isCameraInSwitchCooldown(now)) return getSpaceScanState();

  const curH = Number.isFinite(state.heading) ? state.heading : 0;
  if (spaceScan.lastHeading != null) {
    const delta = Math.abs(diffDeg(curH, spaceScan.lastHeading));
    if (delta >= 0.8 && delta <= 45) {
      spaceScan.accumDeg = clamp(spaceScan.accumDeg + delta, 0, 360);
    }
  }
  spaceScan.lastHeading = curH;

  if (now - spaceScan.lastSampleAt >= 320) {
    spaceScan.lastSampleAt = now;
    const cam = sampleEnvCameraMetrics(true);
    const sug = detectEnvironmentSuggestion(false);
    if (sug.mode === "indoor") spaceScan.indoorVotes += 1;
    else spaceScan.outdoorVotes += 1;

    if (spaceScan.accumDeg >= 15 && cam.valid) {
      if (cam.edgeScore >= 26) {
        const headingDeg = Math.round(normDeg(curH + ((cam.bestDoorX - 0.5) * 52)));
        const exists = spaceScan.doorCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 55);
        if (exists) {
          if (cam.edgeScore > exists.score) {
            exists.score = cam.edgeScore;
            exists.headingDeg = headingDeg;
            exists.x = cam.bestDoorX;
          }
        } else {
          spaceScan.doorCandidates.push({ headingDeg, x: cam.bestDoorX, score: cam.edgeScore });
        }
        spaceScan.doorCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.doorCandidates.length > 3) spaceScan.doorCandidates.length = 3;
      }

      if (cam.stairScore >= 8.5 && sug.mode === "indoor") {
        const headingDeg = Math.round(normDeg(curH));
        const existsStair = spaceScan.stairCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 60);
        if (existsStair) {
          if (cam.stairScore > existsStair.score) {
            existsStair.score = cam.stairScore;
            existsStair.headingDeg = headingDeg;
          }
        } else {
          spaceScan.stairCandidates.push({ headingDeg, score: cam.stairScore });
        }
        spaceScan.stairCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.stairCandidates.length > 2) spaceScan.stairCandidates.length = 2;
      }
    }
  }

  if (spaceScan.accumDeg >= 330 && !spaceScan.completed) {
    spaceScan.completed = true;
    spaceScan.accumDeg = 360;
    commitScanPortalsToState(now);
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
    spaceScan.doorCandidates.slice(0, 2).forEach((c, idx) => {
      portals.push({
        id: `portal_scan_door_${floor}_${idx}`,
        kind: "door",
        label: `門框／入口 ${c.headingDeg}°`,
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
  if (commitPortals) commitScanPortalsToState(nowMs());
  spaceScan.active = false;
  return getSpaceScanState();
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
    suggestion: state.aiEnvSuggestion || detectEnvironmentSuggestion(false),
    portals: Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [],
  };
}

// ── V11 AI 統一判定入口（室外主動開啟遮蔽模式，尊重玩家手動關閉偏好） ──
export async function applyAutoEnvMode(opts = {}) {
  const sug = detectEnvironmentSuggestion(true);
  const target = opts.forceMode || sug.mode;
  const silent = Boolean(opts.silent);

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
      deps.showToast(`🏠 AI 判定室內模式（${formatFloorLabel(state.floor || 1)} · ${sug.reason}）`, 2200);
    }
    return { mode: "indoor", suggestion: sug };
  }

  // 室外：只有玩家未手動關閉遮蔽模式時，才主動開啟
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
    deps.showToast(`🌲 AI 判定室外模式（${sug.reason}${autoCoverMsg}）`, 2200);
  }
  return { mode: "outdoor", suggestion: sug };
}

// ── V11 動態環境監控（即時上下樓偵測全域運行；副本動態室內外維持 3.5 秒節流） ──
export function stepDynamicEnvCheck(now = nowMs()) {
  if (!state.inGame) return;

  // 即時上下樓偵測：無論一般室內 CQB 或副本內皆會執行
  stepFloorTransitionDetection(now);

  if (!isActivePveCombat() || isCameraInSwitchCooldown(now)) return;
  if (now - lastDynamicEnvCheckMs < 3500) return;
  lastDynamicEnvCheckMs = now;

  const sug = detectEnvironmentSuggestion(true);
  if (sug.confidence < 0.68) return;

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
    applyAutoEnvMode({ forceMode: sug.mode, lightweight: true, silent: false });
  }
}

// ── V11 門框／入口轉換點分析（保留掃描結果並去重） ──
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
    let uTotal = 0, lTotal = 0;

    for (let y = 10; y < 60; y++) {
      const isUpper = y >= 10 && y <= 34;
      const isLower = y >= 36 && y <= 59;
      if (!isUpper && !isLower) continue;
      for (let x = 10; x < 38; x++) {
        const idx = (y * 48 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        const bin = classifyHsvBin(h, s, v);
        if (isUpper) { upperBins[bin] += 1; uTotal += 1; }
        else { lowerBins[bin] += 1; lTotal += 1; }
      }
    }
    if (uTotal < 12) return null;

    const uNorm = upperBins.map((c) => Number((c / uTotal).toFixed(3)));
    const lNorm = lTotal >= 12 ? lowerBins.map((c) => Number((c / lTotal).toFixed(3))) : [];
    const topU = uNorm.indexOf(Math.max(...uNorm));
    const topL = lNorm.length ? lNorm.indexOf(Math.max(...lNorm)) : -1;
    const summary = topL >= 0 ? `👕${BIN_NAMES_ZH[topU]} 👖${BIN_NAMES_ZH[topL]}` : `👕${BIN_NAMES_ZH[topU]}`;
    return { u: uNorm, l: lNorm, summary, updatedAt: nowMs() };
  } catch (_) {
    return null;
  }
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
  const now = nowMs();

  if (chkIndoor) chkIndoor.checked = isIndoor;
  if (chkOutdoor) chkOutdoor.checked = state.aiMode === "outdoor";
  indoorPanel?.classList.toggle("hidden", !isIndoor);
  if (selMatch) selMatch.value = state.indoorMatchMode || "generic";
  scanRow?.classList.toggle("hidden", !(isIndoor && state.indoorMatchMode === "clothing"));
  if (summaryEl) {
    summaryEl.textContent = state.clothingSig?.summary ? `已建檔：${state.clothingSig.summary}` : "尚未建檔";
  }

  // 主畫面右上角永遠隱藏手動樓層按鈕，統一收進「⚙️ 設定 → AI/羅盤」
  $("floor-ctrl-wrap")?.classList.add("hidden");
  if ($("hud-floor")) $("hud-floor").textContent = formatFloorLabel(state.floor || 1);
  if ($("scan-floor-val")) $("scan-floor-val").textContent = formatFloorLabel(state.floor || 1);
  if (!isIndoor && state.floor !== 1) state.floor = 1;

  // 同步設定頁的樓層校正區塊（若 DOM 已更新）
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
        : `🔒 ${lockCheck.reason}`;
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
    ? " · 🪜偵測上樓中"
    : (state.floorTransitionDir === "down" ? " · 🪜偵測下樓中" : "");

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = `狀態：正在下載純本機人形辨識模型… · ${sugTxt}`;
    } else if (isIndoor) {
      const portalCnt = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals.length : 0;
      statusEl.textContent = state.indoorMatchMode === "clothing"
        ? `狀態：🏠 室內穿著特徵模式（${formatFloorLabel(state.floor || 1)} · 轉換點 ${portalCnt} 處${transTxt}${detectNote}）`
        : `狀態：🏠 室內空間作戰模式（${formatFloorLabel(state.floor || 1)} · 轉換點 ${portalCnt} 處${transTxt}${detectNote}）`;
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = `狀態：🌲 室外模式運行中（遮蔽模式${state.coverSystemEnabled ? "開" : "關"} · ${sugTxt}${detectNote}）`;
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
    if (!silent) deps.showToast("🚫 副本進行中請透過 360° 掃描或 AI 統一判定", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && !allowInDungeon && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    if (!silent) deps.showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換空間模式`, 2200);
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
    resetStairDetectorState();
    syncAiModeUi();
    deps.syncSelf(true);
    return true;
  }

  if (mode === "indoor") {
    // 室內作戰暫停鏡頭遮蔽偵測，但不改寫玩家的「手動關閉偏好」，以便回室外自動恢復
    if (state.coverSystemEnabled) {
      state.coverSystemEnabled = false;
      state.inCover = false;
      state.peeking = false;
      coverDarkStreak = 0;
      if ($("chk-cover-detect")) $("chk-cover-detect").checked = false;
    }
  } else if (mode === "outdoor" && !state.coverUserDisabled) {
    // 切換為室外時，若玩家未曾手動關閉遮蔽模式，則自動開啟
    state.coverSystemEnabled = true;
    try { localStorage.setItem(COVER_DETECT_KEY, "1"); } catch (_) {}
    if ($("chk-cover-detect")) $("chk-cover-detect").checked = true;
    resetCoverSampleState();
    resetStairDetectorState();
  } else if (mode === "outdoor") {
    resetStairDetectorState();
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
          ? `🏠 室內作戰模式已啟用（${formatFloorLabel(state.floor || 1)} · 門框／樓梯轉換點就緒）`
          : `🌲 室外模式已啟用（遮蔽模式：${state.coverSystemEnabled ? "已自動開啟" : "已維持手動關閉"}）`,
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
          ? `🏠 室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}${sug.mode === "indoor" ? " · AI 判定室內吻合" : ""}）`
          : `🌲 戶外 AI 已啟動（遮蔽模式：${state.coverSystemEnabled ? "開" : "關"}）`,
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
          ? `🏠 室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}）`
          : `🌲 戶外 AI 已啟動（遮蔽模式：${state.coverSystemEnabled ? "開" : "關"}）`,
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
    resetStairDetectorState();
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) deps.showToast("⚠️ 人形 AI 模型載入失敗，射擊改由地圖／方位圈兜底", 2200);
    return false;
  }
}

export function stepPersonAiDetection(now) {
  if (!state.aiEnabled || !aiModel || isActivePveCombat() || aiDetectBusy) {
    if (!state.aiEnabled) {
      state.aiBoxes = [];
      state.aiCrowdWarn = false;
      state.aiDetectFailed = false;
      state.aiDetectStatus = "off";
    }
    return;
  }

  if (isCameraInSwitchCooldown(now)) {
    state.aiDetectStatus = "switching";
    return;
  }

  const isIndoor = state.aiMode === "indoor";
  const wantClothingSig = isIndoor && state.indoorMatchMode === "clothing";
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

export async function captureSelfClothingFeature() {
  const now = nowMs();
  if (state.inDungeon) {
    deps.showToast("🚫 副本／突圍進行中禁止修改穿著特徵", 2000);
    return;
  }
  if (now < (state.shieldLockUntil || 0)) {
    deps.showToast(`🔒 戰鬥鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止重拍穿著特徵`, 2200);
    return;
  }
  const video = $("cam-video");
  const statusEl = $("cloth-scan-status");
  if (!video || video.readyState < 2 || !video.videoWidth || isCameraInSwitchCooldown(now)) {
    if (statusEl) statusEl.textContent = "⚠️ 相機尚未就緒或正在切換鏡頭，請稍候再試";
    return;
  }

  if (!aiModel) {
    if (statusEl) statusEl.textContent = "⏳ 正在載入 AI 人形驗證模型…";
    const ok = await setAiVisionMode("indoor");
    if (!ok || !aiModel) {
      if (statusEl) statusEl.textContent = "⚠️ AI 模型載入失敗，無法進行人形驗證";
      return;
    }
  }

  if (statusEl) statusEl.textContent = "🔍 AI 人形驗證中（低光容錯模式）…";
  try {
    const minScore = state.aiLowLight ? 0.24 : 0.30;
    const preds = await aiModel.detect(video, 6, minScore);
    const persons = (preds || []).filter((p) => p.class === "person");
    if (persons.length === 0) {
      if (statusEl) statusEl.textContent = "❌ 畫面未偵測到人形（可稍微退後或補光再試；不影響開火射擊）";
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

    const sig = extractClothingSigFromVideo(video, normBox);
    if (!sig) {
      if (statusEl) statusEl.textContent = "❌ 特徵擷取失敗，請微調距離再試";
      return;
    }

    const prevCanvas = $("cloth-scan-canvas");
    if (prevCanvas) {
      const pCtx = prevCanvas.getContext("2d");
      if (pCtx) {
        pCtx.clearRect(0, 0, prevCanvas.width, prevCanvas.height);
        pCtx.drawImage(video, best.bbox[0], best.bbox[1], best.bbox[2], best.bbox[3], 0, 0, prevCanvas.width, prevCanvas.height);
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
    if ($("cloth-scan-swatches")) {
      $("cloth-scan-swatches").innerHTML = `<span class="cloth-swatch-chip">✅ 已建檔：${escHtml(sig.summary)}</span>`;
    }
    if ($("clothing-self-summary")) $("clothing-self-summary").textContent = `已建檔：${sig.summary}`;
    if (statusEl) {
      statusEl.textContent = clashName
        ? `⚠️ 建檔成功 (${sig.summary})，但與「${clashName}」穿著高度相似（撞衫提醒）！`
        : `✅ 驗證通過！已儲存本人特徵 (${sig.summary})，純數字同步不傳照片`;
    }
    playTone("loot");
    deps.showToast(`👕 本人穿著特徵已建檔：${sig.summary}`, 2200);
    deps.syncSelf(true);
  } catch (_) {
    if (statusEl) statusEl.textContent = "⚠️ 驗證發生異常，請再試一次";
  }
}

export function sampleCoverCamera(now) {
  if (!state.coverSystemEnabled || state.aiMode === "indoor" || isCameraInSwitchCooldown(now)) {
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
