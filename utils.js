// ==========================================================
// utils.js v9.0
// 共用 DOM 工具、數學／地理座標計算、時間格式化與 V9.0 8方向／插值工具
// ==========================================================

export const $ = (id) => document.getElementById(id);
export const on = (id, ev, fn, opts) => {
  const el = $(id);
  if (el) el.addEventListener(ev, fn, opts);
};

export const generateSessionId = () =>
  `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const toRad = (d) => (d * Math.PI) / 180;
export const toDeg = (r) => (r * 180) / Math.PI;
export const normDeg = (d) => ((d % 360) + 360) % 360;
export const diffDeg = (a, b) => {
  const d = ((a - b + 540) % 360) - 180;
  return d < -180 ? d + 360 : d;
};

export const lerp = (a, b, t) => a + (b - a) * clamp(t, 0, 1);

export const lerpAngle = (fromDeg, toDegVal, t) =>
  normDeg(fromDeg + diffDeg(toDegVal, fromDeg) * clamp(t, 0, 1));

// V9.0：將相對角度 (-180~180) 轉為 0~7 的 8 方向索引（0=正面, 順時針每 45° 一格）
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
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function bearingDeg(lat1, lng1, lat2, lng2) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return normDeg(toDeg(Math.atan2(y, x)));
}

export function offsetLatLng(lat, lng, distM, bearDeg) {
  if (distM <= 0) return { lat, lng };
  const R = 6371000;
  const br = toRad(bearDeg);
  return {
    lat: lat + toDeg((distM * Math.cos(br)) / R),
    lng: lng + toDeg((distM * Math.sin(br)) / (R * Math.cos(toRad(lat)))),
  };
}

export function calcRocketDamage(distM, blastM = 15, maxDmg = 90, minSplash = 35) {
  if (distM > blastM) return 0;
  return Math.round(minSplash + (maxDmg - minSplash) * clamp(1 - distM / blastM, 0, 1));
}

export function fmtMMSS(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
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
