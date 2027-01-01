// ==========================================================
// GLOBAL AR HUNT V12 - 戰術圓形雷達、自訂房位面隔離與邊界圈、喪屍毒霧區顯示、異層灰黑／灰紅、OSM 圖磚快取與物理拋射計算 (radar.js)
// 1. 全版本對齊 V11.5，THROW_META 與發射器圖示全面改為語意像素鍵 (px:*)，零 Emoji 與零外部遊戲名稱
// 2. 喪屍副本邊界圈依重度／輕度感染區自動著色（出界仍維持紅框警示），同步強化 GPS 與實體座標有限性防呆
// 3. 完整保留自訂對戰房位面隔離與邊界圈、FFA/TDM 敵我切換、室內異層灰黑／灰紅置底、OSM 圖磚／建物樓層與完整物理拋射演算法
// ==========================================================
import { $, clamp, toRad, normDeg, distMeters, bearingDeg } from "./utils.js?v=12.0";
import { PARTY_COLORS, isAllyPlayer } from "./party.js?v=12.0";
import {
  SITE_TRIGGER_M, AIRDROP_TRIGGER_M,
  getAllDungeonSites, getSiteVariant, getSiteStatus, getV9SceneEntities,
  getActiveExtractionPoint, isPointInPolygon,
} from "./dungeon.js?v=12.0";
import { getCachedBuildings } from "./buildings.js?v=12.0";

export const RADAR_RANGE_M = 150;
export const RADAR_PLAYER_RANGE_M = 1200;
export const FOV_H_DEG = 58;
export const FOV_H_LANDSCAPE_DEG = 74;
export const FRAG_BLAST_M = 10;

const LAUNCH_HEIGHT_M = 1.6;
const GRAVITY_MPS2 = 9.81;
const RADAR_TILE_ZOOM = 17;
const radarTileCache = new Map();
let radarTagSynced = false;

const SITE_COLORS = {
  airdropNormal: "#f59e0b",
  airdropHard: "#ef4444",
  cooldown: "#64748b",
  active: "#facc15",
  activeSelf: "#38bdf8",
};

const OFF_FLOOR_COLORS = {
  mob: "#4b5563",         // 異層敵方生物／載具／投擲物：灰黑
  mobStroke: "#cbd5e1",
  enemy: "#9e6b73",       // 異層敵對 PvP 玩家：灰紅
  enemyStroke: "#cbd5e1",
  alpha: 0.78,
};

export const CRATE_RADAR_COLORS = {
  1: "#d1d5db",
  2: "#4ade80",
  3: "#60a5fa",
  4: "#c084fc",
  5: "#fbbf24",
};

export const THROW_META = {
  frag:  { icon: "px:frag",  name: "破片手榴彈", color: "#fb923c", blastM: FRAG_BLAST_M, v0: 16.8, errBaseM: 0.8, errRate: 0.04, flightSpeedMps: 18 },
  smoke: { icon: "px:smoke", name: "煙霧彈",     color: "#cbd5e1", blastM: 8,            v0: 16.8, errBaseM: 0.8, errRate: 0.04, flightSpeedMps: 18 },
  flash: { icon: "px:flash", name: "閃光彈",     color: "#fde047", blastM: 8,            v0: 16.8, errBaseM: 0.8, errRate: 0.04, flightSpeedMps: 18 },
};

function isOffFloorEntity(state, ent) {
  if (state?.aiMode !== "indoor") return false;
  const selfFloor = Math.round(Number(state?.floor ?? 1));
  const targetFloor = Math.round(Number(ent?.floor ?? 1));
  return targetFloor !== selfFloor;
}

export function isSameCustomRoomPlane(state, other) {
  const myRoom = String(state?.customRoomId || "");
  const otherRoom = String(other?.customRoomId || "");
  return myRoom === otherRoom;
}

function isCustomRoomAlly(state, other) {
  if (!state?.customRoomId) return isAllyPlayer(other, state);
  const mode = state.customRoom?.mode || "ffa";
  if (mode === "tdm") {
    const myTeam = String(state.customRoomTeam || "");
    const otherTeam = String(other?.customRoomTeam || "");
    return Boolean(myTeam && otherTeam && myTeam === otherTeam);
  }
  return false;
}

export function isSameExtractionPlane(state, other) {
  const selfInExt = Boolean(state?.inDungeon && state.dungeon?.modeId === "extraction");
  const otherInExt = Boolean(other?.inExtraction);
  if (selfInExt !== otherInExt) return false;
  if (selfInExt && otherInExt) {
    const selfId = String(state.dungeon?.site?.id || "");
    const otherId = String(other?.extractionSiteId || "");
    if (selfId && otherId && selfId !== otherId) return false;
  }
  return true;
}

export function isSameIndoorCqbPlane(state, other) {
  const selfIndoor = state?.aiMode === "indoor";
  const otherIndoor = Boolean(other?.inIndoorCqb);
  return selfIndoor === otherIndoor;
}

export function isHiddenByDungeon(state, lat, lng) {
  if (!state?.inDungeon || !state.dungeon?.site) return false;
  const s = state.dungeon.site;
  if (s.isRandomZombieZone) return false;
  if (Array.isArray(s.polygon) && s.polygon.length >= 3) {
    return isPointInPolygon(lat, lng, s.polygon);
  }
  const r = s.isAirdrop ? 65 : Math.max(85, s.radiusM || 80);
  return distMeters(s.centerLat ?? s.lat, s.centerLng ?? s.lng, lat, lng) <= r;
}

// ── 手把頭手分離：將搖桿上下／左右偏移換算為虛擬仰角 (±35°) 與方位角 ──
export function getEffectiveBallisticAim(state, activeFovH = FOV_H_DEG) {
  const basePitch = Number(state?.pitch) || 0;
  const baseHeading = Number(state?.heading) || 0;
  const splitActive = Boolean(state?.aimSplitEnabled && state?.gamepadConnected);
  if (!splitActive) {
    return { effPitch: clamp(basePitch, -55, 45), effHeading: normDeg(baseHeading), splitPitchDelta: 0, splitHeadingDelta: 0 };
  }
  const isAiming = Boolean((state?.scopeIdx || 0) > 0 || state?.ironSightActive);
  const maxOffX = isAiming ? 0.11 : 0.34;
  const maxOffY = isAiming ? 0.09 : 0.26;
  const normX = clamp(Number(state.aimOffsetX || 0), -maxOffX, maxOffX);
  const normY = clamp(Number(state.aimOffsetY || 0), -maxOffY, maxOffY);

  const splitPitchDelta = (-normY / maxOffY) * 35;
  const splitHeadingDelta = normX * (Number(activeFovH) || FOV_H_DEG);
  return {
    effPitch: clamp(basePitch + splitPitchDelta, -55, 45),
    effHeading: normDeg(baseHeading + splitHeadingDelta),
    splitPitchDelta,
    splitHeadingDelta,
  };
}

// ── 連續斜拋物理落地距離（h0 = 1.6m，正向仰角 1.5x 人體工學補償） ──
function calcBallisticRangeM(pitchDeg, v0) {
  const p = clamp(Number(pitchDeg) || 0, -55, 45);
  const effDeg = p > 0 ? Math.min(45, p * 1.5) : p;
  const rad = toRad(effDeg);
  const v = Math.max(8, Number(v0) || 16.8);
  const vy = v * Math.sin(rad);
  const vx = v * Math.cos(rad);
  const tFlight = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * GRAVITY_MPS2 * LAUNCH_HEIGHT_M))) / GRAVITY_MPS2;
  return Math.max(0, vx * tFlight);
}

export function calcPitchThrowDist(pitchDeg) {
  return Math.round(clamp(calcBallisticRangeM(pitchDeg, 16.8), 2, 30));
}

export function getLauncherRangeMeta(weapon) {
  const isGl = Boolean(
    weapon && (
      weapon.ammo === "40mm" ||
      String(weapon.id || "").startsWith("G") ||
      /榴彈|40mm|MGL|M32|M79|GL/i.test(String(weapon.name || ""))
    )
  );
  if (isGl) {
    const maxDist = Math.max(40, Number(weapon?.range) || 150);
    const midDist = Math.round(10 + (maxDist - 10) * 0.42);
    const v0 = Math.sqrt(GRAVITY_MPS2 * Math.max(10, maxDist - LAUNCH_HEIGHT_M));
    return {
      isGrenadeLauncher: true, minDist: 10, maxDist, midDist, blastM: 10,
      v0, errBaseM: 1.5, errRate: 0.05, flightSpeedMps: 42,
      icon: "px:ammo_40mm", label: "40mm 榴彈",
    };
  }
  const maxDist = Math.max(80, Number(weapon?.range) || 300);
  const midDist = Math.round(15 + (maxDist - 15) * 0.45);
  const v0 = Math.sqrt(GRAVITY_MPS2 * Math.max(10, maxDist - LAUNCH_HEIGHT_M));
  return {
    isGrenadeLauncher: false, minDist: 15, maxDist, midDist, blastM: 15,
    v0, errBaseM: 1.2, errRate: 0.035, flightSpeedMps: 75,
    icon: "px:rocket", label: "反裝甲火箭",
  };
}

export function calcPitchLauncherDist(pitchDeg, weapon) {
  const meta = getLauncherRangeMeta(weapon);
  return Math.round(clamp(calcBallisticRangeM(pitchDeg, meta.v0), meta.minDist, meta.maxDist));
}

// ── 計算投擲物／發射器落點散佈半徑 (CEP，單位：公尺) ──
export function calcImpactScatterRadiusM(distM, isThrowable, weapon = null, state = null) {
  const d = Math.max(0, Number(distM) || 0);
  const meta = isThrowable ? THROW_META.frag : getLauncherRangeMeta(weapon);
  const baseErr = (meta.errBaseM || 1.0) + d * (meta.errRate || 0.04);
  const moveState = state?.moveState || "idle";
  const moveMult = moveState === "run" ? 1.55 : (moveState === "walk" ? 1.25 : 1.0);
  const swayMult = clamp(Number(state?.swayMult || 1), 1.0, 1.75);
  return Number((baseErr * moveMult * swayMult).toFixed(2));
}

function resolveVariantColors(v) {
  if (v?.color) return { color: v.color, stroke: v.strokeColor || "#ffffff" };
  const id = v?.id || "";
  if (id === "tower_normal") return { color: "#6366f1", stroke: "#e0e7ff" };
  if (id === "tower_hard") return { color: "#a855f7", stroke: "#f3e8ff" };
  if (id === "tower_hell") return { color: "#dc2626", stroke: "#fef08a" };
  if (id === "boss_normal") return { color: "#ec4899", stroke: "#fce7f3" };
  if (id === "boss_hard") return { color: "#f97316", stroke: "#ffedd5" };
  if (id === "boss_hell") return { color: "#991b1b", stroke: "#fde047" };
  if (id === "extraction_park") return { color: "#10b981", stroke: "#d1fae5" };
  return { color: "#a855f7", stroke: "#ffffff" };
}

function mapRadarRadius(distM, R) {
  return clamp(distM / RADAR_RANGE_M, 0, 1) * R;
}

let radarTileRev = 0;
const radarBgCaches = [null, null]; // [0]=主雷達, [1]=VR 精簡雷達

function getRadarTileImage(z, x, y) {
  const key = `osm_${z}/${x}/${y}`;
  const cached = radarTileCache.get(key);
  if (cached) return cached;
  if (radarTileCache.size >= 48) {
    const oldestKey = radarTileCache.keys().next().value;
    if (oldestKey) radarTileCache.delete(oldestKey);
  }
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.onload = () => { radarTileRev += 1; };
  img.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  radarTileCache.set(key, img);
  return img;
}

function getOrBakeRadarBgCache(lat, lng, R, compact, dpr = 1) {
  const slot = compact ? 1 : 0;
  let cache = radarBgCaches[slot];
  const buildings = getCachedBuildings();
  const bLen = Array.isArray(buildings) ? buildings.length : 0;
  const bFirst = bLen > 0 ? buildings[0] : null;
  const half = Math.ceil(R * 1.15);
  const size = half * 2;
  const safeDpr = clamp(Number(dpr) || 1, 1, 2);

  const movedM = cache && Number.isFinite(cache.lat) && Number.isFinite(cache.lng)
    ? distMeters(cache.lat, cache.lng, lat, lng)
    : Infinity;

  const needBake = !cache
    || cache.size !== size
    || Math.abs((cache.dpr || 1) - safeDpr) > 0.05
    || movedM > 2.2
    || cache.tileRev !== radarTileRev
    || cache.bLen !== bLen
    || cache.bFirst !== bFirst;

  if (!needBake) return cache;

  if (!cache) {
    const cvs = document.createElement("canvas");
    cache = {
      canvas: cvs,
      ctx: cvs.getContext("2d"),
      size: 0,
      half: 0,
      dpr: 1,
      lat: NaN,
      lng: NaN,
      tileRev: -1,
      bLen: -1,
      bFirst: null,
      labels: [],
    };
    radarBgCaches[slot] = cache;
  }

  const physSize = Math.max(64, Math.round(size * safeDpr));
  if (cache.canvas.width !== physSize || cache.canvas.height !== physSize || cache.size !== size) {
    cache.canvas.width = physSize;
    cache.canvas.height = physSize;
    cache.size = size;
    cache.half = half;
    cache.dpr = safeDpr;
  }

  const bctx = cache.ctx;
  bctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
  bctx.clearRect(0, 0, size, size);

  // 1) 北向固定繪製 3x3 OSM 街道圖磚至離屏快取
  const z = RADAR_TILE_ZOOM;
  const n = 1 << z;
  const latRad = toRad(clamp(lat, -85, 85));
  const fx = ((lng + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const px = fx * 256;
  const py = fy * 256;
  const cxTile = Math.floor(fx);
  const cyTile = Math.floor(fy);

  const metersPerTilePx = (156543.03392 * Math.cos(latRad)) / n;
  const drawScale = metersPerTilePx * (R / RADAR_RANGE_M);
  const tileSize = 256 * drawScale;

  bctx.save();
  bctx.translate(half, half);
  bctx.globalAlpha = 0.92;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const tx = ((cxTile + dx) % n + n) % n;
      const ty = cyTile + dy;
      if (ty < 0 || ty >= n) continue;
      const img = getRadarTileImage(z, tx, ty);
      if (img && img.complete && img.naturalWidth > 0) {
        const drawX = ((cxTile + dx) * 256 - px) * drawScale;
        const drawY = (ty * 256 - py) * drawScale;
        bctx.drawImage(img, drawX, drawY, tileSize + 0.6, tileSize + 0.6);
      }
    }
  }
  bctx.restore();

  // 2) 北向固定繪製半徑內 OSM 建築輪廓（§1.4 移除密密麻麻 ~2F 樓層文字，保持乾淨零卡頓）
  if (bLen > 0) {
    const mPerDegLat = 111320;
    const mPerDegLng = 111320 * Math.cos(latRad);
    const pxPerM = R / RADAR_RANGE_M;
    const maxDegLat = (RADAR_RANGE_M + 85) / mPerDegLat;
    const maxDegLng = (RADAR_RANGE_M + 85) / Math.max(1000, mPerDegLng);

    bctx.save();
    bctx.translate(half, half);
    for (let i = 0; i < bLen; i++) {
      const b = buildings[i];
      if (!b || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
      if (Math.abs(b.centerLat - lat) > maxDegLat || Math.abs(b.centerLng - lng) > maxDegLng) continue;

      bctx.beginPath();
      for (let j = 0; j < b.polygon.length; j++) {
        const pt = b.polygon[j];
        const x = (pt[1] - lng) * mPerDegLng * pxPerM;
        const y = -(pt[0] - lat) * mPerDegLat * pxPerM;
        if (j === 0) bctx.moveTo(x, y);
        else bctx.lineTo(x, y);
      }
      bctx.closePath();
      bctx.fillStyle = "rgba(51, 65, 85, 0.24)";
      bctx.fill();
      bctx.strokeStyle = "rgba(100, 116, 139, 0.68)";
      bctx.lineWidth = compact ? 0.65 : 0.85;
      bctx.stroke();
    }
    bctx.restore();
  }

  cache.lat = lat;
  cache.lng = lng;
  cache.tileRev = radarTileRev;
  cache.bLen = bLen;
  cache.bFirst = bFirst;
  cache.labels = [];
  return cache;
}

// ── 單次 GPU 貼圖繪製旋轉底圖（無 ~2F 雜亂文字，轉向零卡頓） ──
function drawRadarCachedMapAndBuildings(ctx, lat, lng, heading, cx, cy, R, compact, dpr = 1) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const cache = getOrBakeRadarBgCache(lat, lng, R, compact, dpr);
  if (!cache) return;

  const theta = -toRad(heading || 0);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(theta);
  ctx.drawImage(cache.canvas, -cache.half, -cache.half, cache.size, cache.size);
  ctx.restore();
  ctx.restore();
}

// ── §1.4 室內 2D 向量建築平面圖模式（自動隱藏街道圖磚，顯示外牆／隔間／門洞／樓梯與樓層標籤） ──
function drawIndoorVectorFloorplanRadar(ctx, state, cx, cy, R, compact) {
  const floorNum = Math.round(Number(state?.floor ?? 1));
  const floorText = floorNum < 0 ? `B${Math.abs(floorNum)}` : `${Math.max(1, floorNum)}F`;
  const heading = Number(state?.heading || 0);
  const theta = -toRad(heading);
  const indoorRangeM = 28;
  const pxPerM = R / indoorRangeM;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();

  // 深藍建築平面圖底色與 5m 格線
  ctx.fillStyle = "#08121e";
  ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(theta);

  const gridStep = 5 * pxPerM;
  ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
  ctx.lineWidth = 0.75;
  for (let gx = -R; gx <= R; gx += gridStep) {
    ctx.beginPath(); ctx.moveTo(gx, -R); ctx.lineTo(gx, R); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-R, gx); ctx.lineTo(R, gx); ctx.stroke();
  }

  // 取得玩家當前所在或最近的 OSM 建物輪廓，若無則建立標準 22m × 18m 室內空間輪廓
  let localPoly = null;
  if (Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    const bldgs = getCachedBuildings();
    const cosLat = Math.max(0.25, Math.cos(toRad(state.lat)));
    let best = null;
    let bestD = 38;
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (!b || b.isElevatedPart || b.isOpenCanopy || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
      const d = distMeters(state.lat, state.lng, b.centerLat, b.centerLng);
      if (d < bestD) { bestD = d; best = b; }
    }
    if (best) {
      localPoly = best.polygon.map((pt) => [
        (pt[1] - state.lng) * 111320 * cosLat * pxPerM,
        -(pt[0] - state.lat) * 111320 * pxPerM,
      ]);
    }
  }
  if (!localPoly) {
    const hw = 11 * pxPerM;
    const hd = 9 * pxPerM;
    localPoly = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
  }

  // 1) 外牆實線與地板底色
  ctx.beginPath();
  for (let i = 0; i < localPoly.length; i++) {
    if (i === 0) ctx.moveTo(localPoly[i][0], localPoly[i][1]);
    else ctx.lineTo(localPoly[i][0], localPoly[i][1]);
  }
  ctx.closePath();
  ctx.fillStyle = "rgba(15, 32, 52, 0.88)";
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 210, 255, 0.92)";
  ctx.lineWidth = compact ? 1.8 : 2.4;
  ctx.stroke();

  // 2) 樓層內部隔間牆、走廊與掩體（依樓層做穩定微調）
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < localPoly.length; i++) {
    if (localPoly[i][0] < minX) minX = localPoly[i][0];
    if (localPoly[i][0] > maxX) maxX = localPoly[i][0];
    if (localPoly[i][1] < minY) minY = localPoly[i][1];
    if (localPoly[i][1] > maxY) maxY = localPoly[i][1];
  }
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const spanX = Math.max(12, maxX - minX);
  const spanY = Math.max(12, maxY - minY);
  const doorGap = Math.max(5, 2.2 * pxPerM);

  ctx.save();
  ctx.clip();
  ctx.strokeStyle = "rgba(100, 176, 224, 0.72)";
  ctx.lineWidth = compact ? 1.1 : 1.5;
  // 水平隔間牆（預留門洞缺口）
  ctx.beginPath();
  ctx.moveTo(minX, midY); ctx.lineTo(midX - doorGap, midY);
  ctx.moveTo(midX + doorGap, midY); ctx.lineTo(maxX, midY);
  // 垂直隔間牆（依樓層偏移位置，預留走廊門洞）
  const splitOff = ((floorNum % 2 === 0) ? 0.14 : -0.14) * spanX;
  ctx.moveTo(midX + splitOff, minY); ctx.lineTo(midX + splitOff, midY - doorGap);
  ctx.moveTo(midX - splitOff, midY + doorGap); ctx.lineTo(midX - splitOff, maxY);
  ctx.stroke();

  // 室內掩體柱／桌體標示
  ctx.fillStyle = "rgba(56, 189, 248, 0.25)";
  const boxS = Math.max(3, 1.4 * pxPerM);
  ctx.fillRect(midX - spanX * 0.24 - boxS * 0.5, midY - spanY * 0.22 - boxS * 0.5, boxS, boxS);
  ctx.fillRect(midX + spanX * 0.22 - boxS * 0.5, midY + spanY * 0.22 - boxS * 0.5, boxS, boxS);

  // 樓梯間圖示（階梯條紋）
  const stX = maxX - spanX * 0.18;
  const stY = minY + spanY * 0.18;
  const stW = Math.max(6, 2.4 * pxPerM);
  ctx.fillStyle = "rgba(250, 204, 21, 0.24)";
  ctx.strokeStyle = "rgba(250, 204, 21, 0.9)";
  ctx.lineWidth = 1;
  ctx.fillRect(stX - stW * 0.5, stY - stW * 0.5, stW, stW);
  ctx.strokeRect(stX - stW * 0.5, stY - stW * 0.5, stW, stW);
  for (let s = 1; s <= 3; s++) {
    const sy = stY - stW * 0.5 + (stW * s) / 4;
    ctx.beginPath(); ctx.moveTo(stX - stW * 0.5, sy); ctx.lineTo(stX + stW * 0.5, sy); ctx.stroke();
  }
  ctx.restore();

  // 3) 360° 掃描標記之真實門框／樓梯出入口 (state.aiEntryPortals)
  const portals = Array.isArray(state?.aiEntryPortals) ? state.aiEntryPortals : [];
  for (let i = 0; i < portals.length; i++) {
    const pt = portals[i];
    if (!pt || !Number.isFinite(pt.bearing)) continue;
    const dM = clamp(Number(pt.distM || 8), 3, indoorRangeM - 3);
    const rad = toRad(pt.bearing - 90);
    const px = Math.cos(rad) * dM * pxPerM;
    const py = Math.sin(rad) * dM * pxPerM;
    const isStair = pt.type === "stairs" || pt.kind === "stairs";
    ctx.fillStyle = isStair ? "#facc15" : "#38bdf8";
    ctx.strokeStyle = "#08121e";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px, py, compact ? 2.6 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();

  // 4) 雷達右上角樓層角標（如 1F / 2F）
  if (!compact) {
    const tagW = 28;
    const tagH = 15;
    const tx = cx + R * 0.42 - tagW * 0.5;
    const ty = cy - R * 0.68 - tagH * 0.5;
    ctx.fillStyle = "rgba(8, 18, 34, 0.88)";
    ctx.strokeStyle = "rgba(56, 189, 248, 0.85)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(tx, ty, tagW, tagH, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#bae6fd";
    ctx.font = "bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(floorText, tx + tagW * 0.5, ty + tagH * 0.5 + 0.5);
  }
  ctx.restore();
}

// ── 共用圓形雷達繪製器（一般左上角雷達與 VR 雙眼圓形雷達共用） ──
export function renderRadarToContext(ctx, cx, cy, R, state, now, rocketBlastM, dungeonSites = null, weapon = null, compact = false, dpr = 1) {
  if (!state) return;
  const inCustomRoom = Boolean(state.customRoomId);
  const hasGps = Number.isFinite(state.lat) && Number.isFinite(state.lng);
  const selfHeading = Number(state.heading) || 0;
  const isIndoorPlan = Boolean(state.aiMode === "indoor" || state.inIndoorRoom);

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(6, 14, 22, 0.84)";
  ctx.fill();
  ctx.restore();

  if (isIndoorPlan) {
    drawIndoorVectorFloorplanRadar(ctx, state, cx, cy, R, compact);
  } else if (hasGps) {
    drawRadarCachedMapAndBuildings(ctx, state.lat, state.lng, selfHeading, cx, cy, R, compact, dpr);
  }

  ctx.save();
  ctx.strokeStyle = "rgba(15, 23, 42, 0.34)";
  ctx.lineWidth = 1;
  [0.33, 0.66, 1].forEach((k) => {
    ctx.beginPath();
    ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.beginPath();
  ctx.moveTo(cx, cy - R);
  ctx.lineTo(cx, cy + R);
  ctx.moveTo(cx - R, cy);
  ctx.lineTo(cx + R, cy);
  ctx.stroke();

  const radarFovH = state.vrMode ? 62 : (window.innerWidth > window.innerHeight ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  ctx.fillStyle = "rgba(16, 185, 129, 0.26)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, -Math.PI / 2 - toRad(radarFovH / 2), -Math.PI / 2 + toRad(radarFovH / 2));
  ctx.closePath();
  ctx.fill();

  const nAng = toRad(-selfHeading - 90);
  const nx = cx + Math.cos(nAng) * (R - (compact ? 7 : 9));
  const ny = cy + Math.sin(nAng) * (R - (compact ? 7 : 9)) + 3;
  ctx.font = compact ? "bold 8px sans-serif" : "bold 9.5px sans-serif";
  ctx.textAlign = "center";
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.strokeText("N", nx, ny);
  ctx.fillStyle = "#0f172a";
  ctx.fillText("N", nx, ny);

  // 自訂對戰房圓形作戰範圍邊界圈（出界自動轉紅）
  if (hasGps && inCustomRoom && state.customRoom && Number.isFinite(state.customRoom.centerLat) && Number.isFinite(state.customRoom.centerLng)) {
    const rm = state.customRoom;
    const maxR = Number(rm.radiusM || 80);
    const d = distMeters(state.lat, state.lng, rm.centerLat, rm.centerLng);
    const a = toRad(bearingDeg(state.lat, state.lng, rm.centerLat, rm.centerLng) - selfHeading - 90);
    const rr = (d / RADAR_RANGE_M) * R;
    const sx = cx + Math.cos(a) * rr;
    const sy = cy + Math.sin(a) * rr;
    const zoneR = (maxR / RADAR_RANGE_M) * R;
    const isOob = Boolean(state.customRoomOobUntil && now < state.customRoomOobUntil);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = isOob ? "rgba(239, 68, 68, 0.12)" : "rgba(56, 189, 248, 0.10)";
    ctx.strokeStyle = isOob ? "rgba(239, 68, 68, 0.95)" : "rgba(56, 189, 248, 0.92)";
    ctx.lineWidth = isOob ? 2.2 : 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(sx, sy, zoneR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  } else if (hasGps && !inCustomRoom && state.guildWarId && state.guildWarState && state.guildWarState.phase !== "ended") {
    const gw = state.guildWarState;
    const drawPt = (lat, lng, col, rad = 3.2) => {
      const dd = distMeters(state.lat, state.lng, lat, lng);
      const aa = toRad(bearingDeg(state.lat, state.lng, lat, lng) - selfHeading - 90);
      const rr = Math.min(R - 4, (dd / RADAR_RANGE_M) * R);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr, rad, 0, Math.PI * 2);
      ctx.fill();
    };
    const dC = distMeters(state.lat, state.lng, gw.centerLat, gw.centerLng);
    const aC = toRad(bearingDeg(state.lat, state.lng, gw.centerLat, gw.centerLng) - selfHeading - 90);
    const sx = cx + Math.cos(aC) * (dC / RADAR_RANGE_M) * R;
    const sy = cy + Math.sin(aC) * (dC / RADAR_RANGE_M) * R;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
    ctx.strokeStyle = "rgba(250, 204, 21, 0.92)";
    ctx.fillStyle = "rgba(250, 204, 21, 0.08)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.arc(sx, sy, ((gw.radiusM || 110) / RADAR_RANGE_M) * R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.setLineDash([]);
    (gw.nodes || []).forEach((nd) => { if (nd) drawPt(nd.lat, nd.lng, nd.captured ? "#4ade80" : "#facc15", 3.4); });
    if (gw.core) drawPt(gw.core.lat, gw.core.lng, gw.core.shieldBroken ? "#ef4444" : "#38bdf8", 4.2);
    (gw.beacons || []).forEach((bc) => { if (bc && now < bc.expiresAt) drawPt(bc.lat, bc.lng, bc.color || "#facc15", 4.5); });
    ctx.restore();
  } else if (hasGps && state.inDungeon && state.dungeon?.site) {
    const s = state.dungeon.site;
    const refLat = s.centerLat ?? s.lat;
    const refLng = s.centerLng ?? s.lng;
    if (Number.isFinite(refLat) && Number.isFinite(refLng)) {
      const maxR = s.isAirdrop ? AIRDROP_TRIGGER_M : (s.radiusM || SITE_TRIGGER_M);
      const d = distMeters(state.lat, state.lng, refLat, refLng);
      const a = toRad(bearingDeg(state.lat, state.lng, refLat, refLng) - selfHeading - 90);
      const rr = (d / RADAR_RANGE_M) * R;
      const sx = cx + Math.cos(a) * rr;
      const sy = cy + Math.sin(a) * rr;
      const zoneR = (maxR / RADAR_RANGE_M) * R;
      const isOob = Boolean(state.dungeon.oobUntil);
      const infSev = state.infectionSeverity || (s.isZombieClearSite ? "heavy" : (s.isRandomZombieZone ? "light" : null));
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.clip();
      if (infSev && !isOob) {
        ctx.fillStyle = infSev === "heavy" ? "rgba(168, 85, 247, 0.12)" : "rgba(132, 204, 22, 0.10)";
        ctx.strokeStyle = infSev === "heavy" ? "rgba(192, 132, 252, 0.92)" : "rgba(132, 204, 22, 0.90)";
      } else {
        ctx.strokeStyle = isOob ? "rgba(220, 38, 38, 0.95)" : "rgba(217, 119, 6, 0.85)";
      }
      ctx.lineWidth = isOob ? 2.0 : 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(sx, sy, zoneR, 0, Math.PI * 2);
      if (infSev && !isOob) ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  const heldThrow = state.heldThrowable || (state.fragEquipped ? "frag" : null);
  const isLauncher = !heldThrow && Boolean(state.rocketEquipped || weapon?.cat === "launcher" || weapon?.ammo === "40mm");
  if (isLauncher || heldThrow) {
    const tMeta = heldThrow ? (THROW_META[heldThrow] || THROW_META.frag) : null;
    const lMeta = isLauncher ? getLauncherRangeMeta(weapon) : null;
    const aim = getEffectiveBallisticAim(state, radarFovH);
    const aimDist = heldThrow
      ? clamp(state.throwPreviewDist ?? calcPitchThrowDist(aim.effPitch), 2, 30)
      : clamp(state.launcherPreviewDist ?? state.rocketDist ?? calcPitchLauncherDist(aim.effPitch, weapon), lMeta.minDist, lMeta.maxDist);
    const aimBlast = heldThrow ? tMeta.blastM : (lMeta?.blastM || rocketBlastM);
    const aimAng = toRad(aim.effHeading - selfHeading - 90);
    const aimR = mapRadarRadius(aimDist, R);
    const rx = cx + Math.cos(aimAng) * aimR;
    const ry = cy + Math.sin(aimAng) * aimR;
    const blastR = Math.max(3.5, (aimBlast / RADAR_RANGE_M) * R);
    const danger = (!heldThrow || heldThrow === "frag") && aimDist <= aimBlast;
    ctx.save();
    ctx.strokeStyle = danger ? "#dc2626" : (tMeta ? tMeta.color : "#ea580c");
    ctx.fillStyle = danger
      ? "rgba(239,68,68,0.32)"
      : (heldThrow === "smoke" ? "rgba(100,116,139,0.3)" : (heldThrow === "flash" ? "rgba(234,179,8,0.32)" : "rgba(249,115,22,0.28)"));
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(rx, ry, blastR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(rx, ry);
    ctx.stroke();
    ctx.restore();
  }

  const dotScale = compact ? 0.78 : 1.0;

  const plotDot = (lat, lng, color, size, strokeCol = "#ffffff", lineW = 1.3, maxDistM = RADAR_RANGE_M, alpha = 1) => {
    if (!hasGps || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > maxDistM) return;
    const a = toRad(bearingDeg(state.lat, state.lng, lat, lng) - selfHeading - 90);
    const r = d <= RADAR_RANGE_M ? (d / RADAR_RANGE_M) * R : (R - 2.8);
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, size * dotScale, 0, Math.PI * 2);
    ctx.fill();
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW * dotScale;
      ctx.stroke();
    }
    ctx.restore();
  };

  const plotEnemyArrow = (lat, lng, color, size, strokeCol = "#ffffff", maxDistM = RADAR_PLAYER_RANGE_M, entityHeading = null, alpha = 1) => {
    if (!hasGps || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > maxDistM) return;
    const bearRad = toRad(bearingDeg(state.lat, state.lng, lat, lng) - selfHeading - 90);
    const inside = d <= RADAR_RANGE_M;
    const r = inside ? (d / RADAR_RANGE_M) * R : (R - 2.8);
    const px = cx + Math.cos(bearRad) * r;
    const py = cy + Math.sin(bearRad) * r;
    const rot = (inside && typeof entityHeading === "number" && !Number.isNaN(entityHeading))
      ? toRad(entityHeading - selfHeading - 90)
      : bearRad;
    const sz = clamp(size + 0.8, 3.8, 5.2) * dotScale;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(sz * 1.25, 0);
    ctx.lineTo(-sz * 0.85, -sz * 0.82);
    ctx.lineTo(-sz * 0.42, 0);
    ctx.lineTo(-sz * 0.85, sz * 0.82);
    ctx.closePath();
    ctx.fill();
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.1 * dotScale;
      ctx.stroke();
    }
    ctx.restore();
  };

  if (hasGps && !inCustomRoom) {
    if (state.inDungeon && state.dungeon?.modeId === "extraction") {
      const ex = getActiveExtractionPoint();
      if (ex && Number.isFinite(ex.lat) && Number.isFinite(ex.lng)) {
        const d = distMeters(state.lat, state.lng, ex.lat, ex.lng);
        const a = toRad(bearingDeg(state.lat, state.lng, ex.lat, ex.lng) - selfHeading - 90);
        const inside = d <= RADAR_RANGE_M;
        const r = inside ? (d / RADAR_RANGE_M) * R : (R - 3.5);
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        const pulse = (Math.sin(now * 0.008) + 1) * 0.5;

        ctx.save();
        ctx.translate(px, py);
        if (inside) {
          ctx.strokeStyle = `rgba(34, 197, 94, ${0.45 + pulse * 0.5})`;
          ctx.lineWidth = 1.4 * dotScale;
          ctx.beginPath();
          ctx.arc(0, 0, (5.5 + pulse * 4.5) * dotScale, 0, Math.PI * 2);
          ctx.stroke();

          ctx.rotate(Math.PI * 0.25);
          const sq = 4 * dotScale;
          ctx.fillStyle = "#22c55e";
          ctx.fillRect(-sq, -sq, sq * 2, sq * 2);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.4 * dotScale;
          ctx.strokeRect(-sq, -sq, sq * 2, sq * 2);
        } else {
          ctx.rotate(a);
          ctx.fillStyle = "#22c55e";
          ctx.beginPath();
          ctx.moveTo(6.2 * dotScale, 0);
          ctx.lineTo(-4.2 * dotScale, -4.2 * dotScale);
          ctx.lineTo(-2.0 * dotScale, 0);
          ctx.lineTo(-4.2 * dotScale, 4.2 * dotScale);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.3 * dotScale;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    const sites = Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites();
    sites.forEach((s) => {
      if (!s) return;
      if (s.isAirdrop) {
        plotDot(s.lat, s.lng, s.difficulty === "hard" ? SITE_COLORS.airdropHard : SITE_COLORS.airdropNormal, 3.4, "#ffffff", 1.3, RADAR_PLAYER_RANGE_M);
        return;
      }
      const v = getSiteVariant(s, now);
      const vc = resolveVariantColors(v);
      const st = getSiteStatus(s, state, now);
      const pLat = s.isLargePark ? (s.centerLat ?? s.lat) : s.lat;
      const pLng = s.isLargePark ? (s.centerLng ?? s.lng) : s.lng;
      if (st.status === "cooldown" || (s.isRandomZombieZone && st.status === "cleared")) {
        plotDot(pLat, pLng, SITE_COLORS.cooldown, 3.0, "#ffffff", 1.1, RADAR_PLAYER_RANGE_M);
      } else if (st.status === "active") {
        plotDot(pLat, pLng, vc.color, 3.6, st.isMine ? SITE_COLORS.activeSelf : SITE_COLORS.active, 1.6, RADAR_PLAYER_RANGE_M);
      } else {
        const isHell = v.difficulty === "hell";
        plotDot(pLat, pLng, vc.color, isHell ? 3.8 : 3.2, "#ffffff", isHell ? 1.5 : 1.2, RADAR_PLAYER_RANGE_M);
      }
    });

    const isTestDg = Boolean(state.inDungeon && state.dungeon?.site?.isTest);
    const v9 = getV9SceneEntities?.();
    if (v9) {
      if (!isTestDg) {
        (v9.crates || []).forEach((c) => {
          if (!c || c.opened) return;
          if (state.inDungeon && !c.isExtractionDrop && !c.isNestLoot && isHiddenByDungeon(state, c.lat, c.lng)) return;
          if (c.isRoadQuestItem) {
            plotDot(c.lat, c.lng, "#f59e0b", Math.floor(now / 300) % 2 === 0 ? 4.4 : 3.2, "#ffffff", 1.6, RADAR_PLAYER_RANGE_M);
          } else if (c.isNestLoot) {
            plotDot(c.lat, c.lng, "#fbbf24", 3.8, "#ef4444", 1.5, RADAR_RANGE_M);
          } else {
            plotDot(c.lat, c.lng, CRATE_RADAR_COLORS[c.tier] || "#f59e0b", 3.0, "#0f172a", 1.1, RADAR_RANGE_M);
          }
        });
      }
      (v9.npcs || []).forEach((n) => {
        if (!n) return;
        if (state.inDungeon && isHiddenByDungeon(state, n.lat, n.lng)) return;
        plotDot(n.lat, n.lng, PARTY_COLORS.npc || "#a855f7", 3.6, "#ffffff", 1.3, RADAR_RANGE_M);
      });
      if (Array.isArray(v9.vehicles)) {
        const offVehs = [];
        const sameVehs = [];
        v9.vehicles.forEach((v) => {
          if (!v || (v.hp ?? 0) <= 0) return;
          if (isOffFloorEntity(state, v)) offVehs.push(v);
          else sameVehs.push(v);
        });
        offVehs.forEach((v) => {
          plotDot(v.dispLat ?? v.lat, v.dispLng ?? v.lng, OFF_FLOOR_COLORS.mob, 4.0, OFF_FLOOR_COLORS.mobStroke, 1.2, RADAR_PLAYER_RANGE_M, OFF_FLOOR_COLORS.alpha);
        });
        sameVehs.forEach((v) => {
          const vCol = (v.isHeli || v.kind === "heli") ? "#38bdf8" : ((v.isHumvee || v.kind === "humvee" || v.kind === "pickup") ? "#eab308" : (PARTY_COLORS.vehicle || "#f97316"));
          plotDot(v.dispLat ?? v.lat, v.dispLng ?? v.lng, vCol, 4.4, "#ffffff", 1.4, RADAR_PLAYER_RANGE_M);
        });
      }
    }

    (state.medkits || []).forEach((m) => {
      if (m) plotDot(m.lat, m.lng, "#10b981", 2.6, "#ffffff", 1.1, RADAR_RANGE_M);
    });
  }

  // 真人玩家：套用自訂對戰房位面隔離＋FFA/TDM 敵我判定，先畫異層（灰紅），再畫同層置頂
  if (hasGps && state.enemies?.forEach) {
    const selfInRz = Boolean(state.inDungeon && state.dungeon?.modeId === "random_zombie");
    const offPlayers = [];
    const samePlayers = [];
    state.enemies.forEach((e) => {
      if (!e || (e.deadUntil || 0) > now) return;
      if (!isSameCustomRoomPlane(state, e)) return;
      const ally = isCustomRoomAlly(state, e);
      if (!inCustomRoom) {
        if (!ally && Boolean(e.inRandomZombie) !== selfInRz) return;
        if (!ally && !isSameExtractionPlane(state, e)) return;
      }
      if (!ally && !isSameIndoorCqbPlane(state, e)) return;
      if (!ally && state.aiMode !== "indoor" && e.inCover && !e.peeking) return;
      const item = { e, ally, offFloor: isOffFloorEntity(state, e) };
      if (item.offFloor) offPlayers.push(item);
      else samePlayers.push(item);
    });

    const drawPlayerItem = ({ e, ally, offFloor }) => {
      const lat = e.dispLat ?? e.lat;
      const lng = e.dispLng ?? e.lng;
      const shielded = Boolean(e.shieldOn || e.npcSafe || (e.riotActive && (e.riotHp || 0) > 0));
      if (ally) {
        plotDot(
          lat, lng,
          PARTY_COLORS.ally,
          offFloor ? 3.5 : 3.8,
          shielded ? PARTY_COLORS.shield : (offFloor ? "#cbd5e1" : "#ffffff"),
          1.4,
          RADAR_PLAYER_RANGE_M,
          offFloor ? 0.68 : 1
        );
      } else if (offFloor) {
        plotEnemyArrow(
          lat, lng,
          OFF_FLOOR_COLORS.enemy,
          3.6,
          shielded ? PARTY_COLORS.shield : OFF_FLOOR_COLORS.enemyStroke,
          RADAR_PLAYER_RANGE_M,
          typeof e.heading === "number" ? e.heading : null,
          OFF_FLOOR_COLORS.alpha
        );
      } else {
        plotEnemyArrow(
          lat, lng,
          shielded ? PARTY_COLORS.shield : PARTY_COLORS.enemy,
          3.8,
          shielded ? PARTY_COLORS.enemy : "#ffffff",
          RADAR_PLAYER_RANGE_M,
          typeof e.heading === "number" ? e.heading : null,
          1
        );
      }
    };
    offPlayers.forEach(drawPlayerItem);
    samePlayers.forEach(drawPlayerItem);
  }

  // 副本與野外敵方生物（自訂對戰房內隱藏）
  if (hasGps && !inCustomRoom && Array.isArray(state.dungeonEnemies)) {
    const offMobs = [];
    const sameMobs = [];
    state.dungeonEnemies.forEach((mob) => {
      if (!mob || (mob.hp ?? 1) <= 0) return;
      if (isOffFloorEntity(state, mob)) offMobs.push(mob);
      else sameMobs.push(mob);
    });
    offMobs.forEach((mob) => {
      const isQuestMob = Boolean(mob.isRoadQuestMob);
      plotDot(
        mob.dispLat ?? mob.lat,
        mob.dispLng ?? mob.lng,
        OFF_FLOOR_COLORS.mob,
        mob.isBoss ? 4.3 : (isQuestMob ? 4.0 : 3.3),
        OFF_FLOOR_COLORS.mobStroke,
        1.2,
        isQuestMob ? RADAR_PLAYER_RANGE_M : RADAR_RANGE_M,
        OFF_FLOOR_COLORS.alpha
      );
    });
    sameMobs.forEach((mob) => {
      const isQuestMob = Boolean(mob.isRoadQuestMob);
      plotDot(
        mob.dispLat ?? mob.lat,
        mob.dispLng ?? mob.lng,
        isQuestMob ? "#facc15" : PARTY_COLORS.dungeon,
        mob.isBoss ? 4.6 : (isQuestMob ? 4.2 : 3.5),
        isQuestMob ? "#dc2626" : "#ffffff",
        1.4,
        isQuestMob ? RADAR_PLAYER_RANGE_M : RADAR_RANGE_M,
        1
      );
    });
  }

  if (hasGps && !inCustomRoom && state.targetsEnabled && Array.isArray(state.targets)) {
    state.targets.forEach((t) => {
      if (!t) return;
      const offFloor = isOffFloorEntity(state, t);
      const sh = Boolean(t.riotActive && (t.riotHp || 0) > 0);
      plotEnemyArrow(
        t.lat, t.lng,
        offFloor ? OFF_FLOOR_COLORS.enemy : (sh ? PARTY_COLORS.shield : "#f59e0b"),
        3.5,
        offFloor ? OFF_FLOOR_COLORS.enemyStroke : "#0f172a",
        RADAR_RANGE_M,
        null,
        offFloor ? OFF_FLOOR_COLORS.alpha : 1
      );
    });
  }

  if (hasGps && Math.floor(now / 150) % 2 === 0) {
    (state.flyingGrenades || []).forEach((g) => {
      if (!g) return;
      const offFloor = g.floor != null && isOffFloorEntity(state, g);
      plotDot(
        g.lat, g.lng,
        offFloor ? OFF_FLOOR_COLORS.mob : (g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#64748b")),
        3.4,
        offFloor ? OFF_FLOOR_COLORS.mobStroke : "#ffffff",
        1.1,
        RADAR_RANGE_M,
        offFloor ? 0.62 : 1
      );
    });
    (state.flyingRockets || []).forEach((rk) => {
      if (!rk) return;
      const offFloor = rk.floor != null && isOffFloorEntity(state, rk);
      plotDot(
        rk.lat, rk.lng,
        offFloor ? OFF_FLOOR_COLORS.mob : "#ea580c",
        3.8,
        offFloor ? OFF_FLOOR_COLORS.mobStroke : "#ffffff",
        1.1,
        RADAR_RANGE_M,
        offFloor ? 0.62 : 1
      );
    });
  }

  ctx.fillStyle = "#22c55e";
  ctx.beginPath();
  ctx.arc(cx, cy, 3.6 * dotScale, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.6 * dotScale;
  ctx.stroke();

  if (compact) {
    ctx.strokeStyle = "rgba(46, 242, 184, 0.72)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawRadar(state, now, rocketBlastM, dungeonSites = null, weapon = null) {
  const rc = $("radar-canvas");
  if (!rc) return;
  if (!radarTagSynced) {
    const tagEl = $("radar-tag");
    if (tagEl) tagEl.textContent = `RADAR ${RADAR_RANGE_M}m · 地圖`;
    radarTagSynced = true;
  }

  const rect = rc.getBoundingClientRect();
  const cssW = Math.max(96, Math.round(rect.width || rc.clientWidth || 116));
  const cssH = Math.max(96, Math.round(rect.height || rc.clientHeight || cssW));
  const maxDpr = state?.platform === "pc" ? 1.5 : 2;
  const dpr = clamp(window.devicePixelRatio || 1, 1, maxDpr);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (rc.width !== targetW || rc.height !== targetH) {
    rc.width = targetW;
    rc.height = targetH;
  }

  const ctx = rc.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  const r = Math.min(cssW, cssH) * 0.5 - 4;
  renderRadarToContext(ctx, cssW * 0.5, cssH * 0.5, r, state, now, rocketBlastM, dungeonSites, weapon, false, dpr);
}
