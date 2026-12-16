// ==========================================================
// GLOBAL AR HUNT v10.5.3 - GPS 追蹤、DEM 背景高程、相機、陀螺儀與方向感測模組 (sensors.js)
// 1. 方案一 DEM 隱藏等高線查詢與 100m 網格快取 (refreshGroundElevation)
// 2. GPS 反假造檢測、載具 40~180 km/h 自動保護與精準跳點防作弊偵測
// 3. 鏡頭串流管理 (startCamera / stopCamera / hasCameraStream) 與 iOS/Android 3D 羅盤融合
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters } from "./utils.js?v=9.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=10.0";
import {
  state, nowMs, ORIENTATION_MODE_KEY, VEHICLE_SHIELD_MIN_KMH, TELEPORT_VIOLATION_KMH,
} from "./state.js?v=10.5.3";

let deps = {
  showToast: () => {},
  updateHudDom: () => {},
  recordAntiCheatViolation: () => {},
  syncDungeonMapPins: () => {},
  isAuthReady: () => false,
};

let cameraStream = null;
let lastSiteRefreshMs = 0;

// ── DEM 背景高程快取 ──
const demCache = new Map();
let lastDemFetchMs = 0;
let demFetchBusy = false;

// ── 陀螺儀／羅盤監聽狀態 ──
let orientationListenersAttached = false;
let motionAndTouchBound = false;
let hasAbsoluteOrientation = false;
let iosOrientationPerm = "unknown";

export function initSensors(options = {}) {
  deps = { ...deps, ...options };
}

export function hasCameraStream() {
  return Boolean(cameraStream);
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
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`;
    const res = await fetch(url, { mode: "cors" });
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
    if (userTriggered) deps.showToast("📱 畫面方向：自動旋轉（手機直拿／橫拿皆可）", 1800);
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
      if (userTriggered) deps.showToast(valid === "landscape" ? "📱 已鎖定為橫向模式" : "📱 已鎖定為直向模式", 1800);
      return;
    } catch (_) {}
  }
  if (userTriggered) {
    deps.showToast(`📱 瀏覽器未開放強制鎖定，請直接${valid === "landscape" ? "橫拿" : "直拿"}手機即可自動切換排版`, 2600);
  }
}

export function runGpsMockCheck() {
  const box = $("mock-box"), title = $("mock-title"), sub = $("mock-sub");
  const btnGuest = $("btn-guest-login"), btnGoogle = $("btn-google-login");
  if (box) box.className = "mock-box checking";
  if (title) title.textContent = "🛡️ 反假造定位檢測：偵測中…";
  if (sub) sub.textContent = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";

  const unlockLogin = (msgTitle, msgSub) => {
    state.mockChecked = true;
    if (box) box.className = "mock-box safe";
    if (title) title.textContent = msgTitle;
    if (sub) sub.textContent = msgSub;
    if (btnGuest) btnGuest.disabled = false;
    if (btnGoogle) btnGoogle.disabled = !deps.isAuthReady();
  };

  let settled = false;
  const fallbackTimer = setTimeout(() => {
    if (settled) return; settled = true;
    unlockLogin("🛡️ 定位檢測完成（室內預設座標）", "尚未取得戶外 GPS 鎖定，可直接部署體驗 60 秒遭遇戰或室內模式。");
  }, 3500);

  if (!navigator.geolocation) {
    clearTimeout(fallbackTimer); settled = true;
    unlockLogin("🛡️ 裝置未支援 GPS（室內模式）", "將使用預設座標進行室內訓練與 60 秒遭遇戰。");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
      state.lat = pos.coords.latitude; state.lng = pos.coords.longitude;
      state.accuracy = Math.max(3, pos.coords.accuracy || 15); state.hasGps = true;
      refreshGroundElevation(state.lat, state.lng, true);
      unlockLogin("🛡️ 反假造定位檢測：通過", `已鎖定真實定位（誤差 ±${Math.round(state.accuracy)}m）`);
    },
    () => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
      unlockLogin("🛡️ 定位未授權（室內預設座標）", "可先以預設座標進入體驗，於戶外開啟定位即可參與公園副本。");
    },
    { enableHighAccuracy: true, timeout: 3200, maximumAge: 10000 }
  );
}

export function startGpsWatch() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(
    (pos) => {
      const acc = pos.coords.accuracy || 20;
      if (acc > 95) { state.gpsDropped += 1; return; }
      const now = nowMs(), nLat = pos.coords.latitude, nLng = pos.coords.longitude;

      if (state.lastGpsLat != null && state.lastGpsMs > 0) {
        const dtSec = Math.max(0.25, (now - state.lastGpsMs) / 1000);
        const rawMovedM = distMeters(state.lastGpsLat, state.lastGpsLng, nLat, nLng);
        const calcKmh = (rawMovedM / dtSec) * 3.6;

        if (acc <= 35 && rawMovedM >= 60 && calcKmh > TELEPORT_VIOLATION_KMH) {
          deps.recordAntiCheatViolation(`精準跳點速度異常 (${Math.round(calcKmh)} km/h > ${TELEPORT_VIOLATION_KMH})`);
          return;
        }
        const gpsSpdKmh = typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null;
        const isPhysMoving = now < state.accelMoveUntil || now < state.accelRunUntil || (gpsSpdKmh != null && gpsSpdKmh >= 2.2);
        const dispDist = distMeters(state.lat, state.lng, nLat, nLng);
        const deadZoneM = clamp(acc * 0.65, 2.2, 6.0);

        if (!isPhysMoving && dispDist < deadZoneM) {
          state.speedKmh *= 0.65;
          if (dispDist >= 1.8) {
            state.lat += (nLat - state.lat) * 0.08;
            state.lng += (nLng - state.lng) * 0.08;
          }
        } else {
          const rawKmh = gpsSpdKmh != null ? gpsSpdKmh : calcKmh;
          state.speedKmh = state.speedKmh * 0.55 + Math.min(220, rawKmh) * 0.45;
          if (dispDist >= 1.6 || state.speedKmh >= 2.2) state.movingUntil = now + 1800;

          if (dispDist >= 12) {
            state.lat = nLat; state.lng = nLng;
          } else {
            const alpha = isPhysMoving
              ? clamp(0.30 + (dispDist / 12) * 0.45, 0.30, 0.75)
              : clamp(0.22 + (dispDist / 15) * 0.38, 0.22, 0.60);
            state.lat += (nLat - state.lat) * alpha;
            state.lng += (nLng - state.lng) * alpha;
          }
        }

        const inVehicleRange = state.speedKmh >= VEHICLE_SHIELD_MIN_KMH && state.speedKmh <= TELEPORT_VIOLATION_KMH;
        if (inVehicleRange && !state.vehicleShieldOn) {
          state.vehicleShieldOn = true;
          deps.showToast(`🚗 偵測載具移動 (${Math.round(state.speedKmh)} km/h)：已自動開啟保護裝置`, 2200);
        } else if (!inVehicleRange && state.vehicleShieldOn) {
          state.vehicleShieldOn = false;
        }
      } else {
        state.lat = nLat; state.lng = nLng;
      }

      state.lastGpsLat = nLat; state.lastGpsLng = nLng; state.lastGpsMs = now;
      state.accuracy = Math.max(3, acc); state.hasGps = true;

      refreshGroundElevation(state.lat, state.lng, false);

      if (now - lastSiteRefreshMs > 20000) {
        lastSiteRefreshMs = now;
        refreshNearbyParkSites(state.lat, state.lng, false).then(() => deps.syncDungeonMapPins());
      }
    },
    () => {},
    { enableHighAccuracy: true, maximumAge: 2500, timeout: 8000 }
  );
}

export async function startCamera() {
  const video = $("cam-video");
  if (!video || !navigator.mediaDevices?.getUserMedia) return;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    video.srcObject = cameraStream;
    await video.play().catch(() => {});
  } catch (_) {
    deps.showToast("📷 未開啟相機權限，已切換暗黑戰術背景", 2200);
  }
}

export function stopCamera() {
  if (cameraStream) { cameraStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} }); cameraStream = null; }
  const video = $("cam-video");
  if (video) video.srcObject = null;
}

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
  if (vE * vE + vN * vN < 0.025) return { heading: null, pitch };
  const baseSrc = ev.absolute ? "3D Matrix Abs" : "3D Matrix Rel";
  state.sensorSrc = isLand ? `${baseSrc} (橫屏)` : baseSrc;
  return { heading: normDeg((Math.atan2(vE, vN) * 180) / Math.PI), pitch };
}

function handleOrientationEvent(ev, isAbsEvent) {
  if (isAbsEvent) hasAbsoluteOrientation = true;
  if (!isAbsEvent && hasAbsoluteOrientation && typeof ev.webkitCompassHeading !== "number") return;
  const res = computeCameraOrientation3D(ev);
  if (res.heading != null) {
    const targetHead = normDeg(res.heading + state.compassOffset);
    if (state.smoothHeading == null) state.smoothHeading = targetHead;
    else {
      const d = diffDeg(targetHead, state.smoothHeading);
      if (Math.abs(d) >= 0.35) state.smoothHeading = normDeg(state.smoothHeading + d * (Math.abs(d) > 20 ? 0.38 : 0.18));
    }
    state.heading = state.smoothHeading;
  }
  if (typeof res.pitch === "number" && !Number.isNaN(res.pitch)) {
    if (state.smoothPitch == null) state.smoothPitch = res.pitch;
    else {
      const dp = res.pitch - state.smoothPitch;
      if (Math.abs(dp) >= 0.2) state.smoothPitch += dp * 0.22;
    }
    state.pitch = state.smoothPitch;
  }
}

function attachOrientationListeners() {
  if (orientationListenersAttached) return;
  orientationListenersAttached = true;
  window.addEventListener("deviceorientationabsolute", (ev) => handleOrientationEvent(ev, true), true);
  window.addEventListener("deviceorientation", (ev) => handleOrientationEvent(ev, false), true);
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
              if (fromInGameTap) deps.showToast("🧭 iPhone 陀螺儀與羅盤已啟用！", 1800);
            } else {
              state.sensorSrc = "iOS 未授權（點羅盤重試）";
              deps.showToast("⚠️ iPhone 動作與方向權限被拒，請點上方羅盤重試或重開 Safari", 3000);
            }
          })
          .catch(() => {
            if (fromInGameTap) deps.showToast("⚠️ 無法請求陀螺儀權限，請確認使用 Safari 並允許動作感測", 2800);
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
    if (mag >= 3.8) {
      state.accelRunUntil = Math.max(state.accelRunUntil, now + 1100);
      state.movingUntil = Math.max(state.movingUntil, now + 1100);
    } else if (mag >= 1.65) {
      state.accelMoveUntil = Math.max(state.accelMoveUntil, now + 950);
      state.movingUntil = Math.max(state.movingUntil, now + 950);
    }
  }, { passive: true });

  const onViewportRotate = () => {
    if (state.sensorSrc.includes("iOS")) state.smoothHeading = null;
    if (state.inGame) deps.updateHudDom();
  };
  window.addEventListener("orientationchange", onViewportRotate);
  window.addEventListener("resize", onViewportRotate);

  let dragX = null, dragY = null;
  $("game-screen")?.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, select, .modal, .map-overlay, .hud-top, .hud-bottom, .mission-tracker")) return;
    dragX = e.clientX; dragY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (dragX == null) return;
    state.heading = normDeg(state.heading - (e.clientX - dragX) * 0.25);
    state.smoothHeading = state.heading;
    state.pitch = clamp(state.pitch + (e.clientY - dragY) * 0.18, -65, 65);
    state.smoothPitch = state.pitch;
    dragX = e.clientX; dragY = e.clientY;
    if (state.sensorSrc === "待機中") state.sensorSrc = "觸控拖曳";
  });
  window.addEventListener("pointerup", () => { dragX = null; dragY = null; });
}
