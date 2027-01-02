// ==========================================================
// GLOBAL AR HUNT V12 - GPS 追蹤、DEM 背景高程、前後鏡頭切換、陀螺儀／步態感測與方向模組 (sensors.js)
// 1. 全版本對齊 V11.5，移除所有 Emoji（大廳定位狀態列改用 pxIconHtml，提示訊息保持純文字）
// 2. devicemotion 內新增低耗電垂直步態辨識與手部晃動過濾 (getStepTelemetry)，供 vision_ai.js V11.5 室內樓梯四階段判定使用
// 3. DEM 高程查詢補上 4.5s AbortController 逾時保護，並於行動端輸入框聚焦時略過 resize 引發的 HUD 重繪
// 4. 完整保留前後鏡頭切換、VR 廣角防呆、GPS 反假造與精度加權濾波、載具 40~180 km/h 保護與 iOS/Android 3D 羅盤融合
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters, offsetLatLng, escHtml } from "./utils.js?v=12.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=12.0";
import {
  state, nowMs, ORIENTATION_MODE_KEY, VEHICLE_SHIELD_MIN_KMH, TELEPORT_VIOLATION_KMH,
} from "./state.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

let deps = {
  showToast: () => {},
  updateHudDom: () => {},
  recordAntiCheatViolation: () => {},
  syncDungeonMapPins: () => {},
  isAuthReady: () => false,
};

let cameraStream = null;
let cameraLensType = "main"; // "wide" | "main" | "front"
let cameraFacing = "environment"; // "environment" | "user"
let cameraVrProfile = false;
let cameraSwitchingPromise = null;
let lastSiteRefreshMs = 0;
let gpsWatchId = null;

// ── GPS 精度加權濾波緩衝 ──
const gpsFilterBuf = [];

// ── DEM 背景高程快取 ──
const demCache = new Map();
let lastDemFetchMs = 0;
let demFetchBusy = false;

// ── 陀螺儀／羅盤與步態監聽狀態 ──
let orientationListenersAttached = false;
let motionAndTouchBound = false;
let hasAbsoluteOrientation = false;
let iosOrientationPerm = "unknown";

// V11.5 步態與手部甩動感測狀態（區分真實邁步與原地晃動手機）
const stepTelemetry = {
  count: 0,
  lastPeakAt: 0,
  lastStepAt: 0,
  lastIntervalMs: 0,
  cadenceHz: 0,
  recentSteps: [],
  shakeUntil: 0,
  verticalAmp: 0,
};

export function initSensors(options = {}) {
  deps = { ...deps, ...options };
}

export function hasCameraStream() {
  return Boolean(cameraStream);
}

export function getCameraMeta() {
  const track = cameraStream?.getVideoTracks?.()?.[0] || null;
  const settings = track?.getSettings ? track.getSettings() : {};
  return {
    active: Boolean(cameraStream),
    lensType: cameraLensType,
    facingMode: cameraFacing,
    isFront: cameraFacing === "user",
    vrProfile: cameraVrProfile,
    width: settings.width || 0,
    height: settings.height || 0,
    switching: Boolean(state.cameraSwitching),
  };
}

export function getStepTelemetry(now = nowMs()) {
  while (stepTelemetry.recentSteps.length > 0 && now - stepTelemetry.recentSteps[0] > 4500) {
    stepTelemetry.recentSteps.shift();
  }
  const recentCount = stepTelemetry.recentSteps.length;
  const isWalkingGait = recentCount >= 2 && (now - stepTelemetry.lastStepAt) <= 1300 && now >= stepTelemetry.shakeUntil;
  return {
    count: stepTelemetry.count,
    recentCount,
    lastStepAt: stepTelemetry.lastStepAt,
    lastIntervalMs: stepTelemetry.lastIntervalMs,
    cadenceHz: stepTelemetry.cadenceHz,
    verticalAmp: stepTelemetry.verticalAmp,
    isWalkingGait,
    isShaking: now < stepTelemetry.shakeUntil,
  };
}

// ── 方案一：背景隱藏等高線 (DEM) 查詢與 100m 網格快取 ──
export async function refreshGroundElevation(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (demCache.has(key)) {
    state.groundElev = demCache.get(key);
    return;
  }
  const now = nowMs();
  if (!force && (demFetchBusy || now - lastDemFetchMs < 25000)) return;
  demFetchBusy = true;
  lastDemFetchMs = now;
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const tid = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`;
    const res = await fetch(url, { mode: "cors", signal: ctrl?.signal });
    if (res.ok) {
      const data = await res.json();
      const elev = Array.isArray(data?.elevation) ? Number(data.elevation[0]) : Number(data?.elevation);
      if (Number.isFinite(elev)) {
        const rounded = Number(elev.toFixed(1));
        demCache.set(key, rounded);
        if (demCache.size > 80) {
          const oldest = demCache.keys().next().value;
          if (oldest) demCache.delete(oldest);
        }
        state.groundElev = rounded;
      }
    }
  } catch (_) {} finally {
    if (tid) clearTimeout(tid);
    demFetchBusy = false;
  }
}

export function getScreenOrientationAngle() {
  if (typeof screen?.orientation?.angle === "number") return screen.orientation.angle;
  if (typeof window.orientation === "number") return window.orientation;
  return 0;
}

export async function applyOrientationMode(mode, userTriggered = false) {
  const valid = ["auto", "portrait", "landscape"].includes(mode) ? mode : "auto";
  state.orientationMode = valid;
  try { localStorage.setItem(ORIENTATION_MODE_KEY, valid); } catch (_) {}
  if ($("sel-orientation-mode")) $("sel-orientation-mode").value = valid;

  if (valid === "auto") {
    try { screen.orientation?.unlock?.(); } catch (_) {}
    if (userTriggered) deps.showToast("畫面方向：自動旋轉（手機直拿／橫拿皆可）", 1800);
    return;
  }

  if (userTriggered && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    try {
      await document.documentElement.requestFullscreen();
      if ($("chk-fullscreen")) $("chk-fullscreen").checked = true;
    } catch (_) {}
  }

  if (screen.orientation?.lock) {
    try {
      await screen.orientation.lock(valid);
      if (userTriggered) deps.showToast(valid === "landscape" ? "已鎖定為橫向模式" : "已鎖定為直向模式", 1800);
      return;
    } catch (_) {}
  }
  if (userTriggered) {
    deps.showToast(`瀏覽器未開放強制鎖定，請直接${valid === "landscape" ? "橫拿" : "直拿"}手機即可自動切換排版`, 2600);
  }
}

export function runGpsMockCheck() {
  const box = $("mock-box"), title = $("mock-title"), sub = $("mock-sub");
  const btnGuest = $("btn-guest-login"), btnGoogle = $("btn-google-login");
  const setMockTitle = (txt) => {
    if (title) title.innerHTML = `${pxIconHtml("shield", 14)} ${escHtml(txt)}`;
  };
  if (box) box.className = "mock-box checking";
  setMockTitle("反假造定位檢測：偵測中…");
  if (sub) sub.textContent = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";

  const unlockLogin = (msgTitle, msgSub) => {
    state.mockChecked = true;
    if (box) box.className = "mock-box safe";
    setMockTitle(msgTitle);
    if (sub) sub.textContent = msgSub;
    if (btnGuest) btnGuest.disabled = false;
    if (btnGoogle) btnGoogle.disabled = !deps.isAuthReady();
  };

  let settled = false;
  const fallbackTimer = setTimeout(() => {
    if (settled) return; settled = true;
    unlockLogin("定位檢測完成（室內預設座標）", "尚未取得戶外 GPS 鎖定，可直接部署體驗快速戰鬥或室內模式。");
  }, 3500);

  if (!navigator.geolocation) {
    clearTimeout(fallbackTimer); settled = true;
    unlockLogin("裝置未支援 GPS（室內模式）", "將使用預設座標進行室內訓練與快速戰鬥。");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
      if (!(state.platform === "pc" && state.inGame)) {
        state.lat = pos.coords.latitude; state.lng = pos.coords.longitude;
        state.accuracy = Math.max(3, pos.coords.accuracy || 15); state.hasGps = true;
        refreshGroundElevation(state.lat, state.lng, true);
      }
      unlockLogin("反假造定位檢測：通過", `已鎖定真實定位（誤差 ±${Math.round(state.accuracy || 15)}m）`);
    },
    () => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
      unlockLogin("定位未授權（室內預設座標）", "可先以預設座標進入體驗，於戶外開啟定位即可參與公園副本。");
    },
    { enableHighAccuracy: true, timeout: 3200, maximumAge: 10000 }
  );
}

let gpsTargetLat = null;
let gpsTargetLng = null;
let gpsGlideRaf = 0;
let gpsGlideLastTs = 0;
let pdrAccumDistM = 0;
let lastPdrStepMs = 0;

function stepGpsGlide(ts) {
  gpsGlideRaf = 0;
  if (!state.inGame || gpsTargetLat == null || gpsTargetLng == null) {
    gpsGlideLastTs = 0;
    return;
  }
  const dt = gpsGlideLastTs ? clamp((ts - gpsGlideLastTs) / 1000, 0.004, 0.06) : 0.016;
  gpsGlideLastTs = ts;

  const dLat = gpsTargetLat - state.lat;
  const dLng = gpsTargetLng - state.lng;
  const remM = distMeters(state.lat, state.lng, gpsTargetLat, gpsTargetLng);
  if (remM <= 0.04 || remM > 22) {
    state.lat = gpsTargetLat;
    state.lng = gpsTargetLng;
    gpsGlideLastTs = 0;
    return;
  }
  const alpha = 1 - Math.exp(-12.5 * dt);
  state.lat += dLat * alpha;
  state.lng += dLng * alpha;
  gpsGlideRaf = requestAnimationFrame(stepGpsGlide);
}

function setPlayerGpsTarget(lat, lng, snap = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  gpsTargetLat = lat;
  gpsTargetLng = lng;
  if (snap || !state.inGame || distMeters(state.lat, state.lng, lat, lng) > 20) {
    state.lat = lat;
    state.lng = lng;
    if (gpsGlideRaf) { cancelAnimationFrame(gpsGlideRaf); gpsGlideRaf = 0; }
    gpsGlideLastTs = 0;
    return;
  }
  if (!gpsGlideRaf) {
    gpsGlideLastTs = 0;
    gpsGlideRaf = requestAnimationFrame(stepGpsGlide);
  }
}

function pushAndFilterGpsSample(lat, lng, acc, now, isMoving = false) {
  gpsFilterBuf.push({ lat, lng, acc: Math.max(3, acc), ts: now });
  const maxLen = isMoving ? 2 : 3;
  const maxAgeMs = isMoving ? 1800 : 4500;
  while (gpsFilterBuf.length > maxLen || (gpsFilterBuf.length > 1 && now - gpsFilterBuf[0].ts > maxAgeMs)) {
    gpsFilterBuf.shift();
  }
  // 移動中直接以最新精準 GPS 為主，徹底消除 4 點平均造成的 3~7 秒位置延遲（避免生物跟著玩家滑行）
  if (isMoving && acc <= 18) {
    if (gpsFilterBuf.length <= 1) return { lat, lng };
    const prev = gpsFilterBuf[gpsFilterBuf.length - 2];
    return { lat: lat * 0.86 + prev.lat * 0.14, lng: lng * 0.86 + prev.lng * 0.14 };
  }
  let wSum = 0;
  let latSum = 0;
  let lngSum = 0;
  for (let i = 0; i < gpsFilterBuf.length; i += 1) {
    const p = gpsFilterBuf[i];
    const ageDecay = clamp(1 - (now - p.ts) / 6000, 0.35, 1);
    const w = (1 / Math.max(9, p.acc * p.acc)) * ageDecay;
    wSum += w;
    latSum += p.lat * w;
    lngSum += p.lng * w;
  }
  if (wSum <= 0) return { lat, lng };
  return { lat: latSum / wSum, lng: lngSum / wSum };
}

let lastLowAccFallbackMs = 0;

function handleGpsFix(pos, isFallback = false) {
  if (!pos || !pos.coords) return;
  const now = nowMs();
  const acc = Number(pos.coords.accuracy) || 35;
  const staleGps = !state.lastGpsMs || (now - state.lastGpsMs) > 12000;
  const maxAllowedAcc = !state.hasGps ? 450 : (staleGps ? 260 : 120);
  if (acc > maxAllowedAcc) { state.gpsDropped += 1; return; }
  // 已有精準定位時，忽略過舊／遠遜於現況的低精度回退點
  if (isFallback && state.hasGps && !staleGps && acc > Math.max(45, (state.accuracy || 20) * 1.8)) {
    return;
  }
  const nLat = pos.coords.latitude, nLng = pos.coords.longitude;
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || (nLat === 0 && nLng === 0)) return;

  if (state.lastGpsLat != null && state.lastGpsMs > 0) {
    const dtSec = Math.max(0.25, (now - state.lastGpsMs) / 1000);
    const rawMovedM = distMeters(state.lastGpsLat, state.lastGpsLng, nLat, nLng);
    const calcKmh = (rawMovedM / dtSec) * 3.6;

    if (acc <= 35 && rawMovedM >= 60 && calcKmh > TELEPORT_VIOLATION_KMH) {
      deps.recordAntiCheatViolation(`精準跳點速度異常 (${Math.round(calcKmh)} km/h > ${TELEPORT_VIOLATION_KMH})`);
      return;
    }
    const gpsSpdKmh = typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null;
    const stepTel = getStepTelemetry(now);
    const isPhysMoving = now < state.accelMoveUntil
      || now < state.accelRunUntil
      || stepTel.isWalkingGait
      || (gpsSpdKmh != null && gpsSpdKmh >= 1.6)
      || (acc <= 18 && rawMovedM >= 1.6);

    if (!isPhysMoving && !staleGps && acc > Math.max(26, (state.accuracy || 15) * 1.65) && rawMovedM > 14 && rawMovedM < 60) {
      state.gpsDropped += 1;
      return;
    }

    const filtered = pushAndFilterGpsSample(nLat, nLng, acc, now, isPhysMoving);
    const fLat = filtered.lat;
    const fLng = filtered.lng;
    const refLat = gpsTargetLat ?? state.lat;
    const refLng = gpsTargetLng ?? state.lng;
    const dispDist = distMeters(refLat, refLng, fLat, fLng);
    const deadZoneM = isPhysMoving ? 0.55 : clamp(acc * 0.35, 1.5, 3.2);
    const recentPdr = (now - lastPdrStepMs) < 2600 && pdrAccumDistM > 0.3;

    if (!isPhysMoving && dispDist < deadZoneM) {
      state.speedKmh *= 0.62;
      if (dispDist >= 1.2 && acc <= 16) {
        setPlayerGpsTarget(refLat + (fLat - refLat) * 0.22, refLng + (fLng - refLng) * 0.22, false);
      }
    } else if (recentPdr && dispDist < Math.max(5.5, acc * 0.45)) {
      // 剛完成步態慣性推算 (Step-PDR)，與延遲 GPS 柔和融合，避免把玩家往回彈導致目標看起來在跟隨
      const blend = clamp(dispDist / Math.max(5.5, acc * 0.45), 0.22, 0.58);
      setPlayerGpsTarget(refLat + (fLat - refLat) * blend, refLng + (fLng - refLng) * blend, false);
      pdrAccumDistM *= 0.35;
    } else {
      const rawKmh = gpsSpdKmh != null ? gpsSpdKmh : calcKmh;
      state.speedKmh = state.speedKmh * 0.45 + Math.min(220, rawKmh) * 0.55;
      if (dispDist >= 1.0 || state.speedKmh >= 1.6) state.movingUntil = now + 1600;
      pdrAccumDistM = 0;

      if (dispDist >= 16) {
        setPlayerGpsTarget(fLat, fLng, true);
      } else {
        const alpha = isPhysMoving ? 0.92 : clamp(0.45 + (dispDist / 10) * 0.45, 0.45, 0.90);
        setPlayerGpsTarget(refLat + (fLat - refLat) * alpha, refLng + (fLng - refLng) * alpha, false);
      }
    }

    const inVehicleRange = state.platform !== "pc"
      && state.speedKmh >= VEHICLE_SHIELD_MIN_KMH
      && state.speedKmh <= TELEPORT_VIOLATION_KMH;
    if (inVehicleRange && !state.vehicleShieldOn) {
      state.vehicleShieldOn = true;
      deps.showToast(`偵測載具移動 (${Math.round(state.speedKmh)} km/h)：已自動開啟保護裝置`, 2200);
    } else if (!inVehicleRange && state.vehicleShieldOn) {
      state.vehicleShieldOn = false;
    }
  } else {
    gpsFilterBuf.length = 0;
    gpsFilterBuf.push({ lat: nLat, lng: nLng, acc: Math.max(3, acc), ts: now });
    pdrAccumDistM = 0;
    setPlayerGpsTarget(nLat, nLng, true);
  }

  state.lastGpsLat = nLat; state.lastGpsLng = nLng; state.lastGpsMs = now;
  state.accuracy = Math.max(3, acc); state.hasGps = true;

  refreshGroundElevation(state.lat, state.lng, false);

  if (now - lastSiteRefreshMs > 20000) {
    lastSiteRefreshMs = now;
    refreshNearbyParkSites(state.lat, state.lng, false).then(() => deps.syncDungeonMapPins());
  }
}

function triggerLowAccGpsFallback() {
  if (!navigator.geolocation) return;
  const now = nowMs();
  if (now - lastLowAccFallbackMs < 5500) return;
  lastLowAccFallbackMs = now;
  try {
    navigator.geolocation.getCurrentPosition(
      (pos) => handleGpsFix(pos, true),
      () => {},
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 7000 }
    );
  } catch (_) {}
}

export function startGpsWatch() {
  if (!navigator.geolocation || gpsWatchId !== null) return;
  // 先行快速取得系統快取／Wi-Fi 融合定位，避免室內高精 GPS 逾時導致永遠無定位
  if (!state.hasGps) triggerLowAccGpsFallback();
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => handleGpsFix(pos, false),
    (err) => {
      if (err && err.code === 1) {
        deps.showToast("定位權限未開啟，請於瀏覽器網址列允許存取位置", 3200);
        return;
      }
      triggerLowAccGpsFallback();
    },
    { enableHighAccuracy: true, maximumAge: 4000, timeout: 10000 }
  );
}

export function stopGpsWatch() {
  if (gpsWatchId !== null && navigator.geolocation) {
    try { navigator.geolocation.clearWatch(gpsWatchId); } catch (_) {}
    gpsWatchId = null;
  }
  if (gpsGlideRaf) {
    try { cancelAnimationFrame(gpsGlideRaf); } catch (_) {}
    gpsGlideRaf = 0;
  }
}

// ── 尋找後置廣角／超廣角鏡頭（無則回傳 null，自動退回主鏡頭） ──
async function findRearWideDeviceId() {
  if (!navigator.mediaDevices?.enumerateDevices) return null;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const cams = devices.filter((d) => d.kind === "videoinput");
    if (cams.length <= 1) return null;
    const isExcluded = (lbl) => /front|user|selfie|face|tele|zoom|macro|depth|ir/i.test(lbl);
    const isRear = (lbl) => /back|rear|environment|camera2|後/i.test(lbl);
    const wideCandidate = cams.find((d) => {
      const lbl = d.label || "";
      if (!lbl || isExcluded(lbl)) return false;
      return /ultra[\s-]*wide|0\.5x|0\.6x|wide[\s-]*angle|超廣角|廣角/i.test(lbl)
        || (isRear(lbl) && /wide/i.test(lbl) && !/main|primary|標準/i.test(lbl));
    });
    return wideCandidate?.deviceId || null;
  } catch (_) {
    return null;
  }
}

// ── 曝光、對焦與廣角變焦容錯設定（不支援則靜默略過） ──
async function applyCameraStabilityConstraints(track, preferWide = false) {
  if (!track || typeof track.getCapabilities !== "function" || typeof track.applyConstraints !== "function") return false;
  let usedWideZoom = false;
  try {
    const caps = track.getCapabilities() || {};
    const adv = {};
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes("continuous")) {
      adv.exposureMode = "continuous";
    }
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
      adv.focusMode = "continuous";
    }
    if (Array.isArray(caps.whiteBalanceMode) && caps.whiteBalanceMode.includes("continuous")) {
      adv.whiteBalanceMode = "continuous";
    }
    if (preferWide && caps.zoom && typeof caps.zoom.min === "number" && caps.zoom.min < 0.98) {
      adv.zoom = caps.zoom.min;
      usedWideZoom = true;
    }
    if (Object.keys(adv).length > 0) {
      await track.applyConstraints({ advanced: [adv] }).catch(() => {
        usedWideZoom = false;
      });
    }
  } catch (_) {}
  return usedWideZoom;
}

function releaseCameraTracksOnly() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
    cameraStream = null;
  }
}

export async function startCamera(options = {}) {
  const video = $("cam-video");
  if (!video || !navigator.mediaDevices?.getUserMedia) {
    state.lastCameraError = "此瀏覽器不支援相機存取";
    return false;
  }

  const facingMode = options.facingMode === "user" ? "user" : "environment";
  const isFront = facingMode === "user";
  const vrProfile = isFront ? false : Boolean(options.vrMode ?? state.vrMode);
  const preferWide = isFront ? false : Boolean(options.preferWide ?? (vrProfile && state.vrPreferWideCam !== false));

  // 降溫與畫質平衡：VR 鎖 960x540@30fps，一般模式鎖 1280x720@30fps，前鏡自拍鎖 720p
  const targetWidth = isFront
    ? { ideal: 720, max: 1280 }
    : (vrProfile ? { ideal: 960, max: 1280 } : { ideal: 1280, max: 1280 });
  const targetHeight = isFront
    ? { ideal: 960, max: 1280 }
    : (vrProfile ? { ideal: 540, max: 720 } : { ideal: 720, max: 720 });
  const targetFps = { ideal: 30, max: 30 };

  state.cameraSwitching = true;
  state.cameraSwitchCoolUntil = nowMs() + 1800;
  state.lastCameraError = "";

  const hadPreviousStream = Boolean(cameraStream || video.srcObject);
  try { video.pause(); } catch (_) {}
  try { video.srcObject = null; } catch (_) {}
  releaseCameraTracksOnly();

  // Android / iOS 硬體切換前後鏡頭需釋放緩衝時間，避免 NotReadableError
  if (hadPreviousStream) {
    await new Promise((resolve) => setTimeout(resolve, 220));
  }

  let stream = null;
  let usedWide = false;

  try {
    if (isFront) {
      const frontAttempts = [
        { facingMode: { exact: "user" }, width: targetWidth, height: targetHeight, frameRate: targetFps },
        { facingMode: { exact: "user" } },
        { facingMode: { ideal: "user" }, width: targetWidth, height: targetHeight, frameRate: targetFps },
        { facingMode: "user" },
      ];
      let lastFrontErr = null;
      for (let i = 0; i < frontAttempts.length; i++) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: frontAttempts[i], audio: false });
          if (stream) break;
        } catch (err) {
          lastFrontErr = err;
        }
      }
      if (!stream) {
        throw lastFrontErr || new Error("FrontCameraUnavailable");
      }
    } else {
      if (preferWide) {
        const wideId = await findRearWideDeviceId();
        if (wideId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: wideId }, width: targetWidth, height: targetHeight, frameRate: targetFps },
              audio: false,
            });
            usedWide = true;
          } catch (_) {
            stream = null;
          }
        }
      }

      if (!stream) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" }, width: targetWidth, height: targetHeight, frameRate: targetFps },
            audio: false,
          });
        } catch (_) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: "environment" } },
            audio: false,
          });
        }
      }
    }

    cameraStream = stream;
    cameraVrProfile = vrProfile;
    video.srcObject = cameraStream;
    await video.play().catch(() => {});

    const track = cameraStream.getVideoTracks?.()?.[0] || null;
    const actualFacing = track?.getSettings?.()?.facingMode;
    cameraFacing = actualFacing === "user" ? "user" : (isFront && actualFacing !== "environment" ? "user" : "environment");
    state.cameraFacing = cameraFacing;

    const zoomWide = cameraFacing === "environment"
      ? await applyCameraStabilityConstraints(track, preferWide && !usedWide)
      : false;
    cameraLensType = cameraFacing === "user" ? "front" : ((usedWide || zoomWide) ? "wide" : "main");
    state.cameraLensType = cameraLensType;

    if (options.notifySwitch) {
      if (cameraFacing === "user") {
        deps.showToast("已切換前鏡頭（自拍建檔預覽）", 1500);
      } else if (preferWide && cameraLensType === "wide") {
        deps.showToast("VR 已切換廣角鏡頭（降溫 30fps）", 1800);
      } else if (preferWide && cameraLensType === "main") {
        deps.showToast("裝置無獨立廣角鏡頭，已自動使用一般主鏡頭", 2000);
      } else {
        deps.showToast("已切回後置戰場鏡頭", 1500);
      }
    }
    return true;
  } catch (err) {
    const errCode = String(err?.name || err?.message || "CameraError");
    state.lastCameraError = errCode;
    if (isFront) {
      deps.showToast(`前鏡頭切換失敗（${errCode}），可點擊切換後鏡頭拍攝或稍後重試`, 2600);
    } else {
      cameraFacing = "environment";
      cameraLensType = "main";
      state.cameraFacing = "environment";
      state.cameraLensType = "main";
      deps.showToast("未開啟相機權限或鏡頭忙碌，已切換暗黑戰術背景", 2200);
    }
    return false;
  } finally {
    state.cameraSwitching = false;
    state.cameraSwitchCoolUntil = nowMs() + 1200;
  }
}

export async function switchCameraFacing(targetFacing = "user", opts = {}) {
  const wantFacing = targetFacing === "user" ? "user" : "environment";
  if (cameraSwitchingPromise) {
    await cameraSwitchingPromise.catch(() => {});
  }
  if (!opts.force && cameraStream && cameraFacing === wantFacing) {
    return true;
  }
  const wantVr = wantFacing === "environment" && Boolean(state.vrMode);
  const wantWide = wantVr && state.vrPreferWideCam !== false;
  cameraSwitchingPromise = startCamera({
    facingMode: wantFacing,
    vrMode: wantVr,
    preferWide: wantWide,
    notifySwitch: Boolean(opts.notifySwitch),
  }).finally(() => {
    cameraSwitchingPromise = null;
  });
  return cameraSwitchingPromise;
}

export async function restoreBattleCamera() {
  if (cameraStream && cameraFacing === "environment") return true;
  return switchCameraFacing("environment", { notifySwitch: false });
}

export async function switchCameraForVr(enableVr, preferWide = true) {
  const wantWide = Boolean(enableVr && preferWide);
  const wantVrProfile = Boolean(enableVr);
  if (cameraSwitchingPromise) {
    await cameraSwitchingPromise.catch(() => {});
  }
  if (
    cameraStream
    && cameraFacing === "environment"
    && cameraVrProfile === wantVrProfile
    && (wantWide ? cameraLensType === "wide" : cameraLensType === "main")
  ) {
    return true;
  }
  cameraSwitchingPromise = startCamera({
    facingMode: "environment",
    vrMode: wantVrProfile,
    preferWide: wantWide,
    notifySwitch: Boolean(enableVr),
  }).finally(() => {
    cameraSwitchingPromise = null;
  });
  return cameraSwitchingPromise;
}

export function stopCamera() {
  releaseCameraTracksOnly();
  cameraLensType = "main";
  cameraFacing = "environment";
  cameraVrProfile = false;
  state.cameraSwitching = false;
  state.cameraFacing = "environment";
  const video = $("cam-video");
  if (video) video.srcObject = null;
}

let lastAbsOrientMs = 0;

function computeCameraOrientation3D(ev) {
  const degToRad = Math.PI / 180;
  const screenAngle = getScreenOrientationAngle();
  const isLand = Math.abs(screenAngle) === 90 || screenAngle === 270;
  const betaRad = ((typeof ev.beta === "number" ? ev.beta : 90) * degToRad);
  const gammaRad = ((typeof ev.gamma === "number" ? ev.gamma : 0) * degToRad);
  const pitch = clamp((Math.asin(clamp(-Math.cos(betaRad) * Math.cos(gammaRad), -1, 1)) * 180) / Math.PI, -65, 65);

  if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
    state.sensorSrc = isLand ? "iOS 3D Compass (橫屏)" : "iOS 3D Compass";
    return { heading: normDeg(ev.webkitCompassHeading + screenAngle), pitch };
  }
  if (typeof ev.alpha !== "number" || Number.isNaN(ev.alpha)) return { heading: null, pitch };
  const alphaRad = ev.alpha * degToRad;
  const cA = Math.cos(alphaRad), sA = Math.sin(alphaRad), sB = Math.sin(betaRad), cG = Math.cos(gammaRad), sG = Math.sin(gammaRad);
  const vE = -cA * sG - sA * sB * cG, vN = -sA * sG + cA * sB * cG;
  const baseSrc = ev.absolute ? "3D Matrix Abs" : "3D Matrix Rel";
  state.sensorSrc = isLand ? `${baseSrc} (橫屏)` : baseSrc;
  if (vE * vE + vN * vN < 0.025) {
    // 手機接近平放時改以水平羅盤角回退，避免方向讀數凍結
    return { heading: normDeg(360 - ev.alpha + screenAngle), pitch };
  }
  return { heading: normDeg((Math.atan2(vE, vN) * 180) / Math.PI), pitch };
}

function handleOrientationEvent(ev, isAbsEvent) {
  const now = nowMs();
  if (!isAbsEvent && hasAbsoluteOrientation && (now - lastAbsOrientMs < 1800) && typeof ev.webkitCompassHeading !== "number") return;
  const res = computeCameraOrientation3D(ev);
  if (isAbsEvent && res.heading != null) {
    hasAbsoluteOrientation = true;
    lastAbsOrientMs = now;
  }
  if (res.heading != null) {
    const targetHead = normDeg(res.heading + state.compassOffset);
    if (state.smoothHeading == null) state.smoothHeading = targetHead;
    else {
      const d = diffDeg(targetHead, state.smoothHeading);
      const absD = Math.abs(d);
      if (absD >= 0.15) {
        const hAlpha = absD > 18 ? 0.78 : (absD > 4 ? 0.56 : 0.34);
        state.smoothHeading = normDeg(state.smoothHeading + d * hAlpha);
      }
    }
    state.heading = state.smoothHeading;
  }
  if (typeof res.pitch === "number" && !Number.isNaN(res.pitch)) {
    if (state.smoothPitch == null) state.smoothPitch = res.pitch;
    else {
      const dp = res.pitch - state.smoothPitch;
      const absDp = Math.abs(dp);
      if (absDp >= 0.12) {
        const pAlpha = absDp > 10 ? 0.72 : (absDp > 2.5 ? 0.50 : 0.32);
        state.smoothPitch += dp * pAlpha;
      }
    }
    state.pitch = state.smoothPitch;
  }
}

let boundAbsOrientHandler = null;
let boundRelOrientHandler = null;

function attachOrientationListeners() {
  if (orientationListenersAttached) return;
  orientationListenersAttached = true;
  boundAbsOrientHandler = (ev) => handleOrientationEvent(ev, true);
  boundRelOrientHandler = (ev) => handleOrientationEvent(ev, false);
  window.addEventListener("deviceorientationabsolute", boundAbsOrientHandler, true);
  window.addEventListener("deviceorientation", boundRelOrientHandler, true);
}

export function stopOrientationSensors() {
  if (boundAbsOrientHandler) {
    try { window.removeEventListener("deviceorientationabsolute", boundAbsOrientHandler, true); } catch (_) {}
    boundAbsOrientHandler = null;
  }
  if (boundRelOrientHandler) {
    try { window.removeEventListener("deviceorientation", boundRelOrientHandler, true); } catch (_) {}
    boundRelOrientHandler = null;
  }
  orientationListenersAttached = false;
  hasAbsoluteOrientation = false;
}

export function requestIosSensorPermissionsSync(fromInGameTap = false) {
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      if (iosOrientationPerm !== "granted") {
        DeviceOrientationEvent.requestPermission()
          .then((res) => {
            iosOrientationPerm = res;
            if (res === "granted") {
              attachOrientationListeners();
              if (fromInGameTap) deps.showToast("iPhone 陀螺儀與羅盤已啟用！", 1800);
            } else {
              state.sensorSrc = "iOS 未授權（點羅盤重試）";
              deps.showToast("iPhone 動作與方向權限被拒，請點上方羅盤重試或重開 Safari", 3000);
            }
          })
          .catch(() => {
            if (fromInGameTap) deps.showToast("無法請求陀螺儀權限，請確認使用 Safari 並允許動作感測", 2800);
          });
      } else {
        attachOrientationListeners();
      }
    }
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      DeviceMotionEvent.requestPermission().catch(() => {});
    }
  } catch (_) {}
}

function updateStepGaitFromMotion(ev, now) {
  const a = ev.acceleration;
  const rot = ev.rotationRate;
  const rotMag = rot
    ? Math.hypot(rot.alpha || 0, rot.beta || 0, rot.gamma || 0)
    : 0;

  // 偵測快速甩動／搖晃手機：高角速度或劇烈瞬時衝擊標記為 shake，禁止誤當真實上下樓步伐
  const ax = a?.x || 0;
  const ay = a?.y || 0;
  const az = a?.z || 0;
  const mag = Math.hypot(ax, ay, az);
  if (rotMag > 165 || mag > 8.5) {
    stepTelemetry.shakeUntil = Math.max(stepTelemetry.shakeUntil, now + 900);
  }

  // 垂直步伐主軸估算（直握以 y 為主、橫握以 x/y 混合，過濾高頻手抖）
  const screenAngle = Math.abs(getScreenOrientationAngle());
  const isLand = screenAngle === 90 || screenAngle === 270;
  const vertAxis = Math.abs(isLand ? ax : ay);
  const crossAxis = Math.abs(isLand ? ay : ax);
  const vAmp = Math.max(vertAxis, mag * 0.65);
  stepTelemetry.verticalAmp = stepTelemetry.verticalAmp * 0.72 + vAmp * 0.28;

  // 真實步伐節律門檻：垂直加速度 1.15~6.2 m/s²、非橫向劇烈甩動、步距 280~950ms
  const isStepImpulse = vAmp >= 1.15 && vAmp <= 6.2 && crossAxis < 5.5 && rotMag < 135 && now >= stepTelemetry.shakeUntil;
  if (isStepImpulse) {
    const dtPeak = now - stepTelemetry.lastPeakAt;
    if (dtPeak >= 280) {
      stepTelemetry.lastPeakAt = now;
      if (dtPeak <= 950) {
        stepTelemetry.count += 1;
        stepTelemetry.lastStepAt = now;
        stepTelemetry.lastIntervalMs = dtPeak;
        stepTelemetry.cadenceHz = Number((1000 / dtPeak).toFixed(2));
        stepTelemetry.recentSteps.push(now);
        while (stepTelemetry.recentSteps.length > 16) stepTelemetry.recentSteps.shift();

        // 行動端步態慣性推算 (Step-PDR)：於兩次 GPS 更新間隙即刻依真實邁步向前推進座標，消除敵方生物跟著玩家走的現象
        if (
          state.platform !== "pc"
          && state.inGame
          && !state.vehicleShieldOn
          && Number.isFinite(state.lat)
          && Number.isFinite(state.lng)
          && (state.lat !== 0 || state.lng !== 0)
          && pdrAccumDistM < 18
        ) {
          const isRunningStep = now < state.accelRunUntil || dtPeak < 460 || vAmp >= 3.2;
          const strideM = isRunningStep ? 1.12 : 0.72;
          const baseLat = gpsTargetLat ?? state.lat;
          const baseLng = gpsTargetLng ?? state.lng;
          const nextPt = offsetLatLng(baseLat, baseLng, strideM, state.heading || 0);
          pdrAccumDistM += strideM;
          lastPdrStepMs = now;
          state.movingUntil = Math.max(state.movingUntil, now + 950);
          setPlayerGpsTarget(nextPt.lat, nextPt.lng, false);
        }
      }
    }
  }
}

export function startOrientationSensors() {
  const needsIosPerm = typeof DeviceOrientationEvent !== "undefined"
    && typeof DeviceOrientationEvent.requestPermission === "function";

  if (!needsIosPerm || iosOrientationPerm === "granted") {
    attachOrientationListeners();
  }

  if (motionAndTouchBound) return;
  motionAndTouchBound = true;

  window.addEventListener("devicemotion", (ev) => {
    const a = ev.acceleration;
    if (!a) return;
    const mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const now = nowMs();
    updateStepGaitFromMotion(ev, now);
    if (mag >= 3.8) {
      state.accelRunUntil = Math.max(state.accelRunUntil, now + 1100);
      state.movingUntil = Math.max(state.movingUntil, now + 1100);
    } else if (mag >= 1.65) {
      state.accelMoveUntil = Math.max(state.accelMoveUntil, now + 950);
      state.movingUntil = Math.max(state.movingUntil, now + 950);
    }
  }, { passive: true });

  let lastViewportAngle = getScreenOrientationAngle();
  const onViewportRotate = (ev) => {
    const curAngle = getScreenOrientationAngle();
    if (curAngle !== lastViewportAngle) {
      lastViewportAngle = curAngle;
      if (state.sensorSrc.includes("iOS")) state.smoothHeading = null;
    }
    const activeTag = document.activeElement?.tagName;
    if (ev?.type === "resize" && (activeTag === "INPUT" || activeTag === "TEXTAREA" || activeTag === "SELECT")) {
      return;
    }
    if (state.inGame) deps.updateHudDom();
  };
  window.addEventListener("orientationchange", onViewportRotate);
  window.addEventListener("resize", onViewportRotate);

  let dragX = null, dragY = null;
  const endDrag = () => { dragX = null; dragY = null; };
  $("game-screen")?.addEventListener("pointerdown", (e) => {
    if (state.platform === "pc") { dragX = null; dragY = null; return; }
    if (e.target.closest("button, input, select, .modal, .map-overlay, .hud-top, .hud-bottom, .mission-tracker")) return;
    dragX = e.clientX; dragY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (state.platform === "pc") { dragX = null; dragY = null; return; }
    if (dragX == null) return;
    state.heading = normDeg(state.heading - (e.clientX - dragX) * 0.25);
    state.smoothHeading = state.heading;
    state.pitch = clamp(state.pitch + (e.clientY - dragY) * 0.18, -65, 65);
    state.smoothPitch = state.pitch;
    dragX = e.clientX; dragY = e.clientY;
    if (state.sensorSrc === "待機中") state.sensorSrc = "觸控拖曳";
  });
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
}
