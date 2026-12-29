// ==========================================================
// GLOBAL AR HUNT V12 - 共用 DOM 工具、數學／地理座標計算、時間格式化與 8 方向插值工具 (utils.js)
// 1. 版本對齊 V11.5，強化地理距離、座標偏移、爆炸衰減與時間格式化之非有限數值／極端邊界防呆
// 2. 完整保留全部 19 項共用匯出介面，確保全專案模組零相容斷裂
// ==========================================================

export const $ = (id) => (typeof document !== "undefined" ? document.getElementById(id) : null);

export const on = (id, ev, fn, opts) => {
  const el = $(id);
  if (el) el.addEventListener(ev, fn, opts);
};

export const generateSessionId = () =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const toRad = (d) => (d * Math.PI) / 180;
export const toDeg = (r) => (r * 180) / Math.PI;

export const normDeg = (d) => {
  if (!Number.isFinite(d)) return 0;
  return ((d % 360) + 360) % 360;
};

export const diffDeg = (a, b) => {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const d = ((a - b + 540) % 360) - 180;
  return d < -180 ? d + 360 : d;
};

export const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

export const lerpAngle = (fromDeg, toDegVal, t) =>
  normDeg(fromDeg + diffDeg(toDegVal, fromDeg) * clamp(t, 0, 1));

// 將相對角度 (-180~180) 轉為 0~7 的 8 方向索引（0=正面, 順時針每 45° 一格）
export function getDir8Index(relDeg) {
  return Math.round(normDeg(relDeg) / 45) % 8;
}

export function escHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  }[c]));
}

export function distMeters(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) || !Number.isFinite(lng1)
    || !Number.isFinite(lat2) || !Number.isFinite(lng2)
  ) {
    return 0;
  }
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s = clamp(
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2,
    0,
    1
  );
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function bearingDeg(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) || !Number.isFinite(lng1)
    || !Number.isFinite(lat2) || !Number.isFinite(lng2)
  ) {
    return 0;
  }
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return normDeg(toDeg(Math.atan2(y, x)));
}

export function offsetLatLng(lat, lng, distM, bearDeg) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { lat: 0, lng: 0 };
  if (!Number.isFinite(distM) || distM <= 0 || !Number.isFinite(bearDeg)) return { lat, lng };
  const R = 6371000;
  const br = toRad(bearDeg);
  const cosLat = Math.max(1e-6, Math.cos(toRad(lat)));
  return {
    lat: lat + toDeg((distM * Math.cos(br)) / R),
    lng: lng + toDeg((distM * Math.sin(br)) / (R * cosLat)),
  };
}

export function calcRocketDamage(distM, blastM = 15, maxDmg = 90, minSplash = 35) {
  if (!Number.isFinite(distM) || !Number.isFinite(blastM) || blastM <= 0 || distM > blastM) return 0;
  return Math.round(minSplash + (maxDmg - minSplash) * clamp(1 - distM / blastM, 0, 1));
}

export function fmtMMSS(ms) {
  const safe = Number.isFinite(ms) ? ms : 0;
  const s = Math.max(0, Math.ceil(safe / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtDuration(ms) {
  const safe = Number.isFinite(ms) ? ms : 0;
  const s = Math.max(0, Math.ceil(safe / 1000));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h${String(m).padStart(2, "0")}m`;
  }
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function cardinal(deg) {
  return ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(normDeg(deg) / 45) % 8];
}

// V12-C 方案二：帳號資產 100% 共用，但手機 AR 與 PC 模擬排行榜戰績依遊玩平台分開累計
export function addPlatformRankStats(st, deltaPts = 0, deltaKills = 0) {
  if (!st || st.devTestMode) return;
  const dp = Math.max(0, Math.floor(Number(deltaPts) || 0));
  const dk = Math.max(0, Math.floor(Number(deltaKills) || 0));
  if (!dp && !dk) return;
  if (st.platform === "pc") {
    if (dp > 0) st.pcPoints = Math.max(0, Math.floor(Number(st.pcPoints || 0))) + dp;
    if (dk > 0) st.pcKills = Math.max(0, Math.floor(Number(st.pcKills || 0))) + dk;
  } else {
    if (dp > 0) st.mobilePoints = Math.max(0, Math.floor(Number(st.mobilePoints || 0))) + dp;
    if (dk > 0) st.mobileKills = Math.max(0, Math.floor(Number(st.mobileKills || 0))) + dk;
  }
}
