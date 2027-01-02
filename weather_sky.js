// ==========================================================
// GLOBAL AR HUNT V12 - 全球各縣市即時天氣與晝夜天空同步引擎 (weather_sky.js)
// 1. 串接免費免金鑰 Open-Meteo Weather API（0.05° 網格 15 分鐘快取），即時同步各縣市與國際航點天氣與晝夜
// 2. 程式化天空漸層貼圖（晨／晝／昏／夜＋晴／陰／雨／雷／霧），搭配與地平線同色之 FogExp2 遠景薄霧，營造立體城市氛圍
// 3. 斷網時自動依目標經度推算當地太陽時角與晝夜，確保零報錯降級
// ==========================================================
import { THREE, isScene3DReady, getScene3D, getPcQualityPreset } from "./scene3d.js?v=12.0";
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
  if ((c >= 1 && c <= 3) || cloudCover >= 55) return { kind: "cloudy", label: "多雲陰天" };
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

// 天空漸層色盤（頂端天頂 → 中層過渡 → 地平線薄霧，對齊傍晚冷藍暖橘與白天清朗氛圍）
const SKY_GRADIENTS = {
  day: {
    clear:  { top: "#4b7fb3", mid: "#88b2d6", bot: "#c9d7e3", fog: 0xb8cad8 },
    cloudy: { top: "#5c6d80", mid: "#8190a1", bot: "#aeb8c4", fog: 0x9aa6b3 },
    rain:   { top: "#3b4959", mid: "#586778", bot: "#7c8996", fog: 0x6f7d8b },
    storm:  { top: "#242e3b", mid: "#3b4757", bot: "#576475", fog: 0x4b5766 },
    fog:    { top: "#7e8a96", mid: "#9ea9b5", bot: "#bcc5ce", fog: 0xb0bac4 },
  },
  dawn: {
    clear:  { top: "#3d557d", mid: "#8b7c96", bot: "#d8a484", fog: 0xc29884 },
    cloudy: { top: "#46556e", mid: "#736e7d", bot: "#a68f88", fog: 0x968582 },
    rain:   { top: "#323f52", mid: "#4f5c6e", bot: "#6d7887", fog: 0x626e7d },
    storm:  { top: "#202938", mid: "#343f52", bot: "#4b5566", fog: 0x434d5e },
    fog:    { top: "#6f7785", mid: "#9196a1", bot: "#b2b4bc", fog: 0xa4a8b0 },
  },
  dusk: {
    clear:  { top: "#344666", mid: "#63728f", bot: "#c29c84", fog: 0x9c8b86 },
    cloudy: { top: "#394459", mid: "#5e677a", bot: "#968582", fog: 0x82787b },
    rain:   { top: "#273345", mid: "#424f63", bot: "#626d7d", fog: 0x576273 },
    storm:  { top: "#192230", mid: "#2a364a", bot: "#414c5e", fog: 0x384354 },
    fog:    { top: "#535d6e", mid: "#747d8c", bot: "#959ca8", fog: 0x868e9c },
  },
  night: {
    clear:  { top: "#0b1324", mid: "#15233c", bot: "#283954", fog: 0x1e2c42 },
    cloudy: { top: "#0f1729", mid: "#1b2840", bot: "#2d3b52", fog: 0x243147 },
    rain:   { top: "#090f1c", mid: "#121d30", bot: "#212e42", fog: 0x1a2538 },
    storm:  { top: "#060a12", mid: "#0e1524", bot: "#1a2333", fog: 0x141d2b },
    fog:    { top: "#162030", mid: "#253347", bot: "#37465c", fog: 0x2e3c52 },
  },
};

const skyGradTexCache = new Map();
let lastSkyKey = "";

function getSkyGradientTexture(phase, kind) {
  const key = `${phase}_${kind}`;
  if (skyGradTexCache.has(key)) return skyGradTexCache.get(key);
  const pMap = SKY_GRADIENTS[phase] || SKY_GRADIENTS.day;
  const spec = pMap[kind] || pMap.clear;
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.00, spec.top);
  grad.addColorStop(0.38, spec.mid);
  grad.addColorStop(0.56, spec.bot);
  grad.addColorStop(1.00, spec.bot);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  skyGradTexCache.set(key, tex);
  return tex;
}

const flashColor = new THREE.Color(0xdbeafe);
const fogColorObj = new THREE.Color();

export function resetWeatherSkyVisuals() {
  lastSkyKey = "";
  currentWeather.lightningFlash = 0;
  if (!isScene3DReady()) return;
  const { worldScene, renderer } = getScene3D();
  if (worldScene) {
    worldScene.fog = null;
    worldScene.background = null;
  }
  if (renderer) {
    renderer.toneMappingExposure = 1.08;
  }
}

// ── 依即時天氣與晝夜同步更新 PC 虛擬世界 Three.js 漸層天空與遠景霧效 ──
export function applyWeatherToScene3D(pcModeActive, dt = 0.016) {
  if (!isScene3DReady()) return;
  const { worldScene, renderer } = getScene3D();
  if (!worldScene) return;

  if (!pcModeActive) {
    if (worldScene.background) worldScene.background = null;
    if (worldScene.fog) worldScene.fog = null;
    lastSkyKey = "";
    currentWeather.lightningFlash = 0;
    renderer?.setClearColor?.(0x000000, 0);
    return;
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0.016;
  if (renderer && (!Number.isFinite(renderer.toneMappingExposure) || renderer.toneMappingExposure > 1.5 || renderer.toneMappingExposure < 0.5)) {
    renderer.toneMappingExposure = 1.08;
  }

  const w = getCurrentWeatherState();
  const pMap = SKY_GRADIENTS[w.phase] || SKY_GRADIENTS.day;
  const spec = pMap[w.kind] || pMap.clear;
  const skyKey = `${w.phase}_${w.kind}`;

  if (w.kind === "storm") {
    if (w.lightningFlash > 0) {
      w.lightningFlash = Math.max(0, (Number.isFinite(w.lightningFlash) ? w.lightningFlash : 0) - safeDt * 3.8);
    } else if (Math.random() < safeDt * 0.12) {
      w.lightningFlash = 0.85;
    }
  } else {
    w.lightningFlash = 0;
  }

  const expectedSkyTex = getSkyGradientTexture(w.phase, w.kind);
  if (w.lightningFlash > 0.25) {
    worldScene.background = flashColor;
    lastSkyKey = "__flash__";
  } else if (lastSkyKey !== skyKey || worldScene.background !== expectedSkyTex) {
    worldScene.background = expectedSkyTex;
    lastSkyKey = skyKey;
  }

  fogColorObj.setHex(spec.fog);
  if (w.lightningFlash > 0.1) fogColorObj.lerp(flashColor, Math.min(0.45, w.lightningFlash * 0.45));
  const preset = getPcQualityPreset();
  const baseDens = Number.isFinite(preset?.fogBaseDensity) ? preset.fogBaseDensity : 0.0036;
  const weatherMult = w.kind === "fog" ? 2.1 : (w.kind === "rain" || w.kind === "storm" ? 1.42 : (w.phase === "night" ? 1.15 : 1.0));
  const fogDensity = Math.min(0.015, Math.max(0.001, baseDens * weatherMult));
  if (!worldScene.fog || !(worldScene.fog instanceof THREE.FogExp2) || worldScene.fog === worldScene._uwFog) {
    worldScene.fog = new THREE.FogExp2(fogColorObj.getHex(), fogDensity);
  } else {
    worldScene.fog.color.copy(fogColorObj);
    worldScene.fog.density = fogDensity;
  }

  // 同步柔和黃昏／日間／夜間方向光色溫與入射角（營造低多邊形戰術陰影質感）
  const { worldKeyLight, worldHemiLight } = getScene3D();
  if (worldKeyLight) {
    if (w.phase === "night") {
      worldKeyLight.color.setHex(0x8bb4e8);
      worldKeyLight.intensity = 0.65;
      worldKeyLight.position.set(-45, 72, -32);
    } else if (w.phase === "dusk" || w.phase === "dawn") {
      worldKeyLight.color.setHex(0xffc994);
      worldKeyLight.intensity = 1.32;
      worldKeyLight.position.set(w.phase === "dusk" ? -68 : 68, 42, 34);
    } else {
      worldKeyLight.color.setHex(0xfff6e8);
      worldKeyLight.intensity = w.kind === "cloudy" || w.kind === "rain" ? 1.02 : 1.38;
      worldKeyLight.position.set(52, 82, 42);
    }
  }
  if (worldHemiLight) {
    worldHemiLight.intensity = w.phase === "night" ? 0.58 : (w.phase === "dusk" ? 1.02 : 1.24);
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
