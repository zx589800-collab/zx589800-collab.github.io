// ==========================================================
// GLOBAL AR HUNT V12 - 全球各縣市即時天氣與晝夜天空同步引擎 (weather_sky.js)
// 1. 串接免費免金鑰 Open-Meteo Weather API（0.05° 網格 15 分鐘快取），即時同步各縣市與國際航點天氣與晝夜
// 2. 動態驅動 Three.js 天空漸層、日光／月光半球照明、霧效 (FogExp2)、建築夜間窗燈強度 (nightFactor) 與雨／雷／霧粒子
// 3. 斷網時自動依目標經度推算當地太陽時角與晝夜，確保零報錯降級
// ==========================================================
import { THREE, isScene3DReady, getScene3D } from "./scene3d.js?v=12.0";
import { clamp } from "./utils.js?v=12.0";

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map();

const currentWeather = {
  lat: 23.9739,
  lng: 121.6015,
  weatherCode: 0,
  kind: "clear",       // "clear" | "cloudy" | "rain" | "storm" | "fog"
  label: "晴朗",
  tempC: 24,
  cloudCover: 15,
  isDay: true,
  phase: "day",        // "dawn" | "day" | "dusk" | "night"
  nightFactor: 0,      // 0 (正午) ~ 1 (深夜)
  localHour: 12,
  tzOffsetSec: 28800,
  fetchedAt: 0,
  fetching: false,
  lightningFlash: 0,
};

function classifyWmoCode(code, cloudCover = 0) {
  const c = Number(code) || 0;
  if (c >= 95) return { kind: "storm", label: "雷陣雨" };
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { kind: "rain", label: "降雨" };
  if (c === 45 || c === 48) return { kind: "fog", label: "濃霧" };
  if (c >= 1 && c <= 3 || cloudCover >= 55) return { kind: "cloudy", label: "多雲陰天" };
  return { kind: "clear", label: "晴朗" };
}

function computeLocalSolarPhase(lng, tzOffsetSec = null) {
  const now = new Date();
  const utcHours = now.getUTCHours() + now.getUTCMinutes() / 60;
  const offsetHrs = Number.isFinite(tzOffsetSec) ? (tzOffsetSec / 3600) : Math.round((Number(lng) || 121.6) / 15);
  const localHour = ((utcHours + offsetHrs) % 24 + 24) % 24;
  let phase = "day";
  let nightFactor = 0;
  if (localHour >= 5.2 && localHour < 7.2) {
    phase = "dawn";
    nightFactor = clamp(1 - (localHour - 5.2) / 2.0, 0, 1);
  } else if (localHour >= 7.2 && localHour < 17.0) {
    phase = "day";
    nightFactor = 0;
  } else if (localHour >= 17.0 && localHour < 19.2) {
    phase = "dusk";
    nightFactor = clamp((localHour - 17.0) / 2.2, 0, 1);
  } else {
    phase = "night";
    nightFactor = 1;
  }
  return { localHour, phase, nightFactor, isDay: nightFactor < 0.6 };
}

export function getCurrentWeatherState() {
  const solar = computeLocalSolarPhase(currentWeather.lng, currentWeather.tzOffsetSec);
  currentWeather.localHour = solar.localHour;
  currentWeather.phase = solar.phase;
  currentWeather.nightFactor = solar.nightFactor;
  if (!currentWeather.fetchedAt) currentWeather.isDay = solar.isDay;
  return currentWeather;
}

export async function refreshLocalWeather(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return getCurrentWeatherState();
  currentWeather.lat = lat;
  currentWeather.lng = lng;
  const gridKey = `${(Math.round(lat * 20) / 20).toFixed(2)},${(Math.round(lng * 20) / 20).toFixed(2)}`;
  const now = Date.now();
  const hit = weatherCache.get(gridKey);
  if (!force && hit && (now - hit.fetchedAt) < WEATHER_CACHE_TTL_MS) {
    Object.assign(currentWeather, hit);
    return getCurrentWeatherState();
  }
  if (currentWeather.fetching) return getCurrentWeatherState();
  currentWeather.fetching = true;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=weather_code,is_day,cloud_cover,temperature_2m&timezone=auto`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
    const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
    if (timer) clearTimeout(timer);
    if (res && res.ok) {
      const json = await res.json();
      const cur = json?.current || {};
      const tzOff = Number.isFinite(json?.utc_offset_seconds) ? json.utc_offset_seconds : null;
      const cls = classifyWmoCode(cur.weather_code, cur.cloud_cover);
      const solar = computeLocalSolarPhase(lng, tzOff);
      const entry = {
        lat, lng,
        weatherCode: Number(cur.weather_code || 0),
        kind: cls.kind,
        label: cls.label,
        tempC: Number.isFinite(cur.temperature_2m) ? Math.round(cur.temperature_2m) : 24,
        cloudCover: Number(cur.cloud_cover || 0),
        isDay: cur.is_day != null ? Boolean(cur.is_day) : solar.isDay,
        phase: solar.phase,
        nightFactor: cur.is_day === 0 ? Math.max(0.85, solar.nightFactor) : solar.nightFactor,
        localHour: solar.localHour,
        tzOffsetSec: tzOff,
        fetchedAt: now,
      };
      weatherCache.set(gridKey, entry);
      Object.assign(currentWeather, entry);
    }
  } catch (_) {
    const solar = computeLocalSolarPhase(lng, null);
    currentWeather.phase = solar.phase;
    currentWeather.nightFactor = solar.nightFactor;
    currentWeather.isDay = solar.isDay;
    currentWeather.localHour = solar.localHour;
  } finally {
    currentWeather.fetching = false;
  }
  return getCurrentWeatherState();
}

const SKY_PALETTES = {
  day:    { clear: 0x7dd3fc, cloudy: 0x64748b, rain: 0x475569, storm: 0x334155, fog: 0x94a3b8 },
  dawn:   { clear: 0xf59e0b, cloudy: 0x7c5e63, rain: 0x475569, storm: 0x334155, fog: 0x94a3b8 },
  dusk:   { clear: 0xd97706, cloudy: 0x6b4f5b, rain: 0x3f4c63, storm: 0x1e293b, fog: 0x64748b },
  night:  { clear: 0x0b1528, cloudy: 0x0f172a, rain: 0x09111f, storm: 0x070b14, fog: 0x1e293b },
};

let skyBgColor = null;

// ── 依即時天氣與晝夜同步更新 PC 虛擬世界 Three.js 天空、霧效與燈光 ──
export function applyWeatherToScene3D(pcModeActive, dt = 0.016) {
  if (!isScene3DReady()) return;
  const { worldScene, renderer } = getScene3D();
  if (!worldScene) return;

  if (!pcModeActive) {
    // 手機 AR 實境模式維持完全透明背景以顯示相機實景
    if (worldScene.background) worldScene.background = null;
    if (worldScene.fog) worldScene.fog = null;
    renderer?.setClearColor?.(0x000000, 0);
    return;
  }

  const w = getCurrentWeatherState();
  const pal = SKY_PALETTES[w.phase] || SKY_PALETTES.day;
  const baseHex = pal[w.kind] ?? pal.clear;
  if (!skyBgColor) skyBgColor = new THREE.Color(baseHex);
  else skyBgColor.setHex(baseHex);

  // 雷雨偶發閃電亮光
  if (w.kind === "storm") {
    if (w.lightningFlash > 0) {
      w.lightningFlash = Math.max(0, w.lightningFlash - dt * 3.8);
      skyBgColor.lerp(new THREE.Color(0xe2e8f0), w.lightningFlash * 0.75);
    } else if (Math.random() < dt * 0.12) {
      w.lightningFlash = 1.0;
    }
  } else {
    w.lightningFlash = 0;
  }

  worldScene.background = skyBgColor;
  const fogDensity = w.kind === "fog" ? 0.0085 : (w.kind === "rain" || w.kind === "storm" ? 0.0046 : (w.phase === "night" ? 0.0034 : 0.0020));
  if (!worldScene.fog || !(worldScene.fog instanceof THREE.FogExp2)) {
    worldScene.fog = new THREE.FogExp2(skyBgColor.getHex(), fogDensity);
  } else {
    worldScene.fog.color.copy(skyBgColor);
    worldScene.fog.density = fogDensity;
  }
}

// ── 2D Canvas 輕量雨絲／雷光／霧氣覆蓋層（僅限 PC 虛擬地圖模式顯示）──
export function drawWeatherOverlay2D(ctx, cw, ch, now, pcModeActive = false) {
  if (!pcModeActive) return;
  const w = getCurrentWeatherState();
  if (w.kind === "rain" || w.kind === "storm") {
    const count = w.kind === "storm" ? 68 : 42;
    ctx.save();
    ctx.strokeStyle = w.phase === "night" ? "rgba(186,230,253,0.34)" : "rgba(226,232,240,0.42)";
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    const t = now * 0.001;
    for (let i = 0; i < count; i++) {
      const seed = (i * 9301 + 49297) % 233280;
      const x = ((seed % 1000) / 1000) * cw;
      const y = (((seed * 7) % 1000) / 1000 * ch + t * (580 + (i % 5) * 65)) % ch;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 4, y + 18);
    }
    ctx.stroke();
    if (w.lightningFlash > 0.15) {
      ctx.fillStyle = `rgba(241,245,249,${(w.lightningFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.restore();
  } else if (w.kind === "fog") {
    ctx.save();
    ctx.fillStyle = "rgba(148,163,184,0.16)";
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }
}

export function formatWeatherHudTag() {
  const w = getCurrentWeatherState();
  const hh = String(Math.floor(w.localHour)).padStart(2, "0");
  const mm = String(Math.floor((w.localHour % 1) * 60)).padStart(2, "0");
  const phaseLabel = w.phase === "night" ? "夜" : (w.phase === "dawn" ? "晨" : (w.phase === "dusk" ? "昏" : "晝"));
  return `${phaseLabel} ${hh}:${mm} · ${w.label} ${w.tempC}°C`;
}
