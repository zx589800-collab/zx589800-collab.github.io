// ==========================================================
// GLOBAL AR HUNT v10.5.3 - AR 渲染、景深中空覘孔、VR 雙眼 HUD 與 AI 視覺引擎 (renderer.js 上半部)
// 1. 新增經典 FPS 景深模糊中空覘孔（Ghost Ring）與手槍三點式缺口照門，機瞄時自動隱藏十字準心
// 2. 頭手分離支援開瞄準（機瞄／倍鏡）小幅度搖桿微調（±11% 水平 / ±9% 垂直）與甩槍動態擴圈
// 3. 彈道維持「自然短曳光」：高速短尾光束飛掠＋彈著點火花與上浮傷害字
// 4. VR 雙眼 HUD：左上角圓形雷達、左下角血甲與隊友名冊（左手自動鏡像）＋底部多目標互動提示
// ==========================================================
import { $, clamp, toRad, toDeg, distMeters, bearingDeg, diffDeg } from "./utils.js?v=9.0";
import { PARTY_COLORS, isAllyPlayer, getOnlineAllies } from "./party.js?v=9.0";
import {
  SITE_TRIGGER_M, EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_TRIGGER_M, AIRDROP_LOOT_M,
  INTERACT_RANGE_NPC_M, INTERACT_RANGE_CRATE_M, INTERACT_RANGE_EXTRACT_M,
  getAllDungeonSites, getSiteVariant, getSiteStatus, canJoinActiveSlot, getV9SceneEntities,
  getDistanceToLargeParkBoundary, getActiveExtractionPoint, isPointInPolygon,
} from "./dungeon.js?v=10.0";
import {
  drawPixelMob, drawArmoredVehicle, drawFieldNPC, drawLootCrate,
  drawPlayerAvatar, resolveViewDir8,
} from "./sprites.js?v=10.0";
import { MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, ensureDailyReset, getActiveAdrenaline } from "./shop.js?v=9.0";
import { stepAndDrawWeaponFx } from "./weapons_fx.js?v=10.0";
import {
  THREE, initScene3D, isScene3DReady, getScene3D, syncWorldCamera,
  geoToWorldPos, projectWorldPointToScreen, setVrRenderOptions, setViewmodelAimOffset,
} from "./scene3d.js?v=10.0";
import { syncCharacters3D } from "./characters_3d.js?v=10.0";
import { syncVehiclesAndCrates3D } from "./vehicles_crates_3d.js?v=10.0";

export const RADAR_RANGE_M = 150;
export const RADAR_PLAYER_RANGE_M = 1200;
export const AR_MAX_RANGE_M = 1000;
export const NPC_AR_VISIBLE_M = 12;
export const NPC_AR_HIDE_M = 15;
export const CRATE_AR_VISIBLE_M = 12;
export const CRATE_AR_HIDE_M = 15;
export const SITE_OPEN_M = 5;
export const FOV_H_DEG = 58;
export const FOV_V_DEG = 46;
export const FOV_H_LANDSCAPE_DEG = 74;
const FRAG_BLAST_M = 10;
const GROUND_FLOOR_OFFSET = -0.5;
const RADAR_TILE_ZOOM = 17;
const AI_GRACE_MS = 600;
const INDOOR_AI_GRACE_MS = 750;
const INDOOR_PRESENCE_MAX_M = 55;
const INDOOR_CLOTHING_MAX_M = 40;
const INDOOR_CLOTHING_MIN_SIM = 0.60;
const INDOOR_WALL_CHECK_MAX_M = 55;
const ASSUMED_HUMAN_HEIGHT_M = 1.72;
const VR_PARTY_ACTIVE_MS = 180 * 1000;

const _rayVec = new THREE.Vector3();
const aiTrackMemory = new Map();
let lastSplitNormX = 0;
let lastSplitNormY = 0;

function fmtRemainMMSS(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function isSameExtractionPlane(state, other) {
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

function isSameIndoorCqbPlane(state, other) {
  const selfIndoor = state?.aiMode === "indoor";
  const otherIndoor = Boolean(other?.inIndoorCqb);
  return selfIndoor === otherIndoor;
}

// ── 方案一：戶外套用隱藏 DEM 高程差，樓層差僅在室內 CQB 模式生效 ──
function getEntityVerticalParams(state, ent) {
  if (state?.aiMode === "indoor") {
    const targetFloor = Number(ent?.floor ?? 1);
    const selfFloor = Number(state?.floor ?? 1);
    return { floorDiff: targetFloor - selfFloor, elevDiffM: 0 };
  }
  const selfElev = state?.groundElev;
  const targetElev = ent?.groundElev;
  const elevDiffM = (Number.isFinite(selfElev) && Number.isFinite(targetElev))
    ? clamp(targetElev - selfElev, -120, 120)
    : 0;
  return { floorDiff: 0, elevDiffM };
}

// ── v10.5 本機 HSV 穿著特徵比對（上衣 60% + 下半身 40%，回傳 0~1 相似度） ──
export function compareClothingSig(sigA, sigB) {
  if (!sigA || !sigB || !Array.isArray(sigA.u) || !Array.isArray(sigB.u)) return 0;
  const histSim = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b)) return 0;
    const len = Math.min(a.length, b.length);
    if (len === 0) return 0;
    let sumMin = 0;
    for (let i = 0; i < len; i++) {
      sumMin += Math.min(Math.max(0, Number(a[i]) || 0), Math.max(0, Number(b[i]) || 0));
    }
    return clamp(sumMin, 0, 1);
  };
  const uSim = histSim(sigA.u, sigB.u);
  const hasLower = Array.isArray(sigA.l) && sigA.l.length > 0 && Array.isArray(sigB.l) && sigB.l.length > 0;
  if (!hasLower) return uSim;
  const lSim = histSim(sigA.l, sigB.l);
  return clamp(uSim * 0.62 + lSim * 0.38, 0, 1);
}

function isHiddenByDungeon(state, lat, lng) {
  if (!state?.inDungeon || !state.dungeon?.site) return false;
  const s = state.dungeon.site;
  if (Array.isArray(s.polygon) && s.polygon.length >= 3) {
    return isPointInPolygon(lat, lng, s.polygon);
  }
  const r = s.isAirdrop ? 65 : Math.max(85, s.radiusM || 80);
  return distMeters(s.centerLat ?? s.lat, s.centerLng ?? s.lng, lat, lng) <= r;
}

function getActiveFov(cw, ch, vrMode = false) {
  const safeW = Math.max(1, cw || window.innerWidth || 390);
  const safeH = Math.max(1, ch || window.innerHeight || 700);
  const fovH = vrMode ? 62 : (safeW > safeH ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  const aspect = safeW / safeH;
  const fovV = clamp(toDeg(2 * Math.atan(Math.tan(toRad(fovH / 2)) / aspect)), 28, 115);
  return { fovH, fovV };
}

function estimateVisualDistM(boxHFrac, fovVDeg, zoom) {
  const hFrac = clamp(Number(boxHFrac) || 0.2, 0.04, 0.96);
  const effFovV = isScene3DReady() && getScene3D()?.worldCamera?.fov
    ? getScene3D().worldCamera.fov
    : clamp(fovVDeg / Math.max(1, zoom), 10, 115);
  const tanHalf = Math.max(0.08, Math.tan(toRad(effFovV * 0.5)));
  return clamp(ASSUMED_HUMAN_HEIGHT_M / (2 * tanHalf * hFrac), 1.8, 55);
}

function unprojectPersonFoot3D(footPxX, footPxY, cw, ch, distM) {
  if (!isScene3DReady() || !cw || !ch) return null;
  const cam = getScene3D()?.worldCamera;
  if (!cam) return null;
  const ndcX = (footPxX / cw) * 2 - 1;
  const ndcY = -(footPxY / ch) * 2 + 1;
  _rayVec.set(ndcX, ndcY, 0.5).unproject(cam);
  if (_rayVec.lengthSq() < 1e-6) return null;
  _rayVec.normalize().multiplyScalar(clamp(distM, 1.8, 60));
  return { x: _rayVec.x, y: _rayVec.y, z: _rayVec.z };
}

function projectWorldFootToBox(worldPos, cw, ch, mult = 1) {
  if (!worldPos || !isScene3DReady()) return null;
  const top = projectWorldPointToScreen(worldPos.x, worldPos.y + ASSUMED_HUMAN_HEIGHT_M * mult, worldPos.z, cw, ch);
  const bot = projectWorldPointToScreen(worldPos.x, worldPos.y, worldPos.z, cw, ch);
  if (!top || !bot || !top.inFront || !bot.inFront) return null;
  const h = clamp(Math.abs(bot.y - top.y), 24, 280);
  const w = clamp(h * 0.50, 16, 175);
  const sx = (top.x + bot.x) * 0.5;
  const sy = (top.y + bot.y) * 0.5;
  const visible = sx >= -w && sx <= cw + w && sy >= -h && sy <= ch + h;
  return { visible, sx, sy, w, h };
}

const visibleFieldIds = new Set();
const radarTileCache = new Map();
let radarTagSynced = false;

const SITE_COLORS = {
  airdropNormal: "#f59e0b",
  airdropHard: "#ef4444",
  cooldown: "#64748b",
  active: "#facc15",
  activeSelf: "#38bdf8",
};

const CRATE_RADAR_COLORS = {
  1: "#d1d5db",
  2: "#4ade80",
  3: "#60a5fa",
  4: "#c084fc",
  5: "#fbbf24",
};

const THROW_META = {
  frag:  { icon: "💣", name: "破片手榴彈", color: "#fb923c", blastM: FRAG_BLAST_M },
  smoke: { icon: "💨", name: "煙霧彈",     color: "#cbd5e1", blastM: 8 },
  flash: { icon: "⚡", name: "閃光彈",     color: "#fde047", blastM: 8 },
};

function checkHysteresisVisible(id, dist, showM, hideM) {
  const wasIn = visibleFieldIds.has(id);
  if (wasIn) {
    if (dist > hideM) {
      visibleFieldIds.delete(id);
      return false;
    }
    return true;
  }
  if (dist <= showM) {
    visibleFieldIds.add(id);
    return true;
  }
  return false;
}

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
  img.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
  radarTileCache.set(key, img);
  return img;
}

function drawRadarStreetTiles(ctx, lat, lng, heading, cx, cy, R) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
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

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-toRad(heading || 0));
  ctx.globalAlpha = 0.92;

  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const tx = ((cxTile + dx) % n + n) % n;
      const ty = cyTile + dy;
      if (ty < 0 || ty >= n) continue;
      const img = getRadarTileImage(z, tx, ty);
      if (img && img.complete && img.naturalWidth > 0) {
        const drawX = ((cxTile + dx) * 256 - px) * drawScale;
        const drawY = (ty * 256 - py) * drawScale;
        ctx.drawImage(img, drawX, drawY, tileSize + 0.6, tileSize + 0.6);
      }
    }
  }
  ctx.restore();
}

export function calcPitchThrowDist(pitchDeg) {
  const p = clamp(Number(pitchDeg) || 0, -45, 35);
  if (p <= 0) return Math.round(clamp(17 + (p / 45) * 15, 2, 17));
  return Math.round(clamp(17 + (p / 35) * 13, 17, 30));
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
    const maxDist = Math.min(120, Math.max(30, Number(weapon?.range) || 120));
    const midDist = Math.round(10 + (maxDist - 10) * 0.42);
    return { isGrenadeLauncher: true, minDist: 10, maxDist, midDist, blastM: 10, icon: "💥", label: "40mm 榴彈" };
  }
  return { isGrenadeLauncher: false, minDist: 15, maxDist: 300, midDist: 110, blastM: 15, icon: "🚀", label: "反裝甲火箭" };
}

export function calcPitchLauncherDist(pitchDeg, weapon) {
  const meta = getLauncherRangeMeta(weapon);
  const p = clamp(Number(pitchDeg) || 0, -45, 35);
  if (p <= 0) {
    return Math.round(clamp(meta.midDist + (p / 45) * (meta.midDist - meta.minDist), meta.minDist, meta.midDist));
  }
  return Math.round(clamp(meta.midDist + (p / 35) * (meta.maxDist - meta.midDist), meta.midDist, meta.maxDist));
}

// ── v10.5.3 準心中心計算（對齊 VR 單眼寬度 ＋ 手把頭手分離偏移 ＋ 開瞄準小幅度微調 ＋ 殘血抖動） ──
export function getCrosshairCenter(state, cw, ch, now) {
  const viewW = state?.vrMode ? cw * 0.5 : cw;
  const baseCx = viewW / 2;
  const baseCy = ch / 2;

  const isAiming = Boolean((state?.scopeIdx || 0) > 0 || state?.ironSightActive);
  const splitActive = Boolean(state?.aimSplitEnabled && state?.gamepadConnected);
  const maxOffX = isAiming ? 0.11 : 0.34;
  const maxOffY = isAiming ? 0.09 : 0.26;
  const normX = splitActive ? clamp(Number(state.aimOffsetX || 0), -maxOffX, maxOffX) : 0;
  const normY = splitActive ? clamp(Number(state.aimOffsetY || 0), -maxOffY, maxOffY) : 0;

  const cx = baseCx + normX * viewW;
  const cy = baseCy + normY * ch;
  const hp = Number(state?.hp ?? 100);
  if (hp >= 35 || hp <= 0) {
    return { x: cx, y: cy, jitterPx: 0, splitActive, isAiming, normX, normY, baseCx, baseCy };
  }

  const sedActive = now < (state?.sedativeUntil || 0);
  const severity = clamp((35 - hp) / 35, 0.15, 1);
  const amp = (4.5 + severity * 11.5) * (sedActive ? 0.25 : 1);
  const t = now * 0.001;
  const jx = (Math.sin(t * 7.3) * 0.65 + Math.cos(t * 17.1) * 0.35) * amp;
  const jy = (Math.cos(t * 5.9) * 0.65 + Math.sin(t * 14.7) * 0.35) * amp;
  return { x: cx + jx, y: cy + jy, jitterPx: amp, splitActive, isAiming, normX, normY, baseCx, baseCy };
}

// ── v10.5.3 散佈計算（機械瞄準微幅縮圈 15% ＋ 頭手分離移動槍口動態擴圈） ──
export function calcEffectiveSpreadDeg(state, weapon, zoom, now) {
  const cat = weapon?.cat || "";
  const wModelId = weapon?.modelId || weapon?.id || "rifle";
  const weaponBase = Math.max(0.15, Number(weapon?.spread ?? 2.0));
  const curSpread = Math.max(weaponBase, Number(state?.spreadDeg ?? weaponBase));
  const dynamicBloom = Math.max(0, curSpread - weaponBase);
  const splitAimBloom = Math.max(0, Number(state?.splitAimSpreadDeg || 0));

  const isIron = Boolean(state?.ironSightActive);
  const effZoom = isIron ? 1 : zoom;

  const adrC = getActiveAdrenaline(state, now) === "adrC";
  const swayPenalty = Math.max(1, Number(state?.swayMult || 1));
  const moveMult = Math.max(1, Number(state?.moveSpreadMult || 1));

  let resting = weaponBase;
  let bloomWeight = 1.0;

  if (cat === "sniper" || (wModelId === "sniper" && cat !== "dmr")) {
    if (effZoom <= 1) {
      resting = 6.2 + weaponBase * 1.5;
      bloomWeight = 2.4;
    } else if (effZoom <= 2) {
      resting = 1.85 + weaponBase * 0.85;
      bloomWeight = 1.35;
    } else if (effZoom <= 8) {
      resting = 0.22 + weaponBase * 0.34;
      bloomWeight = 0.95;
    } else {
      resting = 0.38 + weaponBase * 0.45;
      bloomWeight = 1.1;
    }
  } else if (cat === "dmr") {
    if (effZoom <= 1) {
      resting = 3.8 + weaponBase * 1.35;
      bloomWeight = 1.9;
    } else if (effZoom <= 4) {
      resting = 0.34 + weaponBase * 0.40;
      bloomWeight = 1.0;
    } else {
      resting = 0.62 + weaponBase * 0.56;
      bloomWeight = 1.15;
    }
  } else if (cat === "ar" || cat === "br") {
    if (effZoom <= 1) {
      resting = weaponBase * 0.78;
      bloomWeight = 1.0;
    } else if (effZoom <= 2) {
      resting = weaponBase * 0.44;
      bloomWeight = 0.78;
    } else {
      resting = weaponBase * 0.58;
      bloomWeight = 0.90;
    }
  } else if (cat === "shotgun") {
    resting = weaponBase * 1.15;
    bloomWeight = 1.1;
  } else {
    if (effZoom <= 1) {
      resting = weaponBase * 0.95;
      bloomWeight = 1.0;
    } else if (effZoom <= 2) {
      resting = weaponBase * 0.50;
      bloomWeight = 0.80;
    } else {
      resting = weaponBase * 0.68;
      bloomWeight = 0.92;
    }
  }

  return (resting + (dynamicBloom + splitAimBloom) * bloomWeight) * (isIron ? 0.85 : 1) * (adrC ? 0.7 : 1) * swayPenalty * moveMult;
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

function getEntityViewDir8(state, ent) {
  const facing = typeof ent.facing === "number" ? ent.facing : ent.heading;
  if (typeof facing !== "number" || Number.isNaN(facing)) return "front";
  const lat = ent.dispLat ?? ent.lat;
  const lng = ent.dispLng ?? ent.lng;
  return resolveViewDir8(facing, lat, lng, state.lat, state.lng);
}

export function projectGeo(state, lat, lng, floorDiff, cw, ch, zoom, elevDiffM = 0) {
  const dist = distMeters(state.lat, state.lng, lat, lng);
  const dH = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading);
  const vertM = (Number(floorDiff) || 0) * 3.2 + (Number(elevDiffM) || 0);
  const dV = toDeg(Math.atan2(vertM, Math.max(dist, 1))) - state.pitch;
  const { fovH, fovV } = getActiveFov(cw, ch, Boolean(state?.vrMode));

  if (isScene3DReady()) {
    const wp = geoToWorldPos(state.lat, state.lng, lat, lng, floorDiff, elevDiffM);
    const sc = projectWorldPointToScreen(wp.x, vertM, wp.z, cw, ch);
    if (sc && sc.inFront) {
      const visible = sc.x >= -cw * 0.25 && sc.x <= cw * 1.25 && sc.y >= -ch * 0.3 && sc.y <= ch * 1.3;
      return { dist, dH, dV, sx: sc.x, sy: sc.y, visible };
    }
    return { dist, dH, dV, sx: -9999, sy: -9999, visible: false };
  }

  return {
    dist,
    dH,
    dV,
    sx: cw / 2 + (dH / (fovH / zoom)) * cw,
    sy: ch / 2 - (dV / (fovV / zoom)) * ch,
    visible: Math.abs(dH) < (fovH / zoom) * 0.75,
  };
}

function projectEntityBox3D(state, lat, lng, floorDiff, entityH, widthRatio, cw, ch, minW, maxW, minH, maxH, baseOffsetY = 0, elevDiffM = 0) {
  if (!isScene3DReady()) return null;
  const wp = geoToWorldPos(state.lat, state.lng, lat, lng, floorDiff, elevDiffM);
  const top = projectWorldPointToScreen(wp.x, wp.y + baseOffsetY + entityH, wp.z, cw, ch);
  const bot = projectWorldPointToScreen(wp.x, wp.y + baseOffsetY, wp.z, cw, ch);
  if (!top || !bot || !top.inFront || !bot.inFront) {
    return { visible: false, sx: -9999, sy: -9999, w: minW, h: minH };
  }
  const rawH = Math.abs(bot.y - top.y);
  const h = clamp(rawH, minH, maxH);
  const w = clamp(h * widthRatio, minW, maxW);
  const sx = (top.x + bot.x) * 0.5;
  const sy = (top.y + bot.y) * 0.5;
  const visible = sx >= -w && sx <= cw + w && sy >= -h && sy <= ch + h;
  return { visible, sx, sy, w, h };
}

export function getProjectedTargets(state, cw, ch, zoom, now) {
  const list = [];
  const vrMode = Boolean(state?.vrMode);
  const viewW = vrMode ? cw * 0.5 : cw;
  const sizeBoost = getActiveAdrenaline(state, now) === "adrA" ? 1.3 : 1;
  const { fovH, fovV } = getActiveFov(viewW, ch, vrMode);

  if (isScene3DReady()) {
    setVrRenderOptions({ enabled: vrMode, ipdMm: state?.vrIpdMm || 64 });
    syncWorldCamera({
      heading: state.heading,
      pitch: state.pitch,
      zoom,
      cw,
      ch,
      fovHPortrait: FOV_H_DEG,
      fovHLandscape: FOV_H_LANDSCAPE_DEG,
      vrMode,
    });
  }

  // 1) 副本與隨機事件敵軍
  if (Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length > 0) {
    state.dungeonEnemies.forEach((mob) => {
      if (!mob || (mob.hp ?? 0) <= 0) return;
      const mLat = mob.dispLat ?? mob.lat;
      const mLng = mob.dispLng ?? mob.lng;
      const { floorDiff, elevDiffM } = getEntityVerticalParams(state, mob);
      const p = projectGeo(state, mLat, mLng, floorDiff, viewW, ch, zoom, elevDiffM);
      if (p.dist > AR_MAX_RANGE_M) return;

      const isDrone = mob.kind === "drone" || mob.kind === "fpv_drone" || Boolean(mob.isFlying);
      const isLow = mob.kind === "wardog" || Boolean(mob.isLow);
      const bossMult = mob.isBoss ? 1.35 : (mob.kind === "juggernaut" ? 1.25 : ((mob.kind === "heavy_mg" || mob.kind === "flamer") ? 1.12 : 1));
      const box3d = isDrone
        ? projectEntityBox3D(state, mLat, mLng, floorDiff, 0.85 * sizeBoost, 1.25, viewW, ch, 22, 150, 20, 120, 1.05, elevDiffM)
        : (isLow
          ? projectEntityBox3D(state, mLat, mLng, floorDiff, 0.85 * sizeBoost, 1.15, viewW, ch, 22, 150, 20, 120, 0, elevDiffM)
          : projectEntityBox3D(state, mLat, mLng, floorDiff, 1.84 * bossMult * sizeBoost, 0.54, viewW, ch, 18, 160, 24, 240, 0, elevDiffM));

      if (box3d) {
        if (!box3d.visible) return;
        list.push({ raw: mob, isMob: true, isVehicle: false, isTest: false, isAlly: false, ...p, elevDiffM, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true, aiSnapped: false, wallBlocked: false, dead: false });
        return;
      }
      if (!p.visible) return;
      const sc = clamp(15 / Math.max(p.dist, 2), 0.14, 1.05) * Math.min(zoom, 2.4) * bossMult;
      const w = clamp((isDrone || isLow ? 76 : 82) * sc * sizeBoost, 18, 132);
      const h = clamp((isDrone || isLow ? 56 : 104) * sc * sizeBoost, 20, 152);
      list.push({ raw: mob, isMob: true, isVehicle: false, isTest: false, isAlly: false, ...p, elevDiffM, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, wallBlocked: false, dead: false });
    });
  }

  // 2) 全 7 種巡邏載具
  const v9 = getV9SceneEntities?.();
  if (v9 && Array.isArray(v9.vehicles)) {
    v9.vehicles.forEach((veh) => {
      if (!veh || (veh.hp ?? 0) <= 0) return;
      const vLat = veh.dispLat ?? veh.lat;
      const vLng = veh.dispLng ?? veh.lng;
      const { floorDiff, elevDiffM } = getEntityVerticalParams(state, veh);
      const p = projectGeo(state, vLat, vLng, floorDiff, viewW, ch, zoom, elevDiffM);
      if (p.dist > AR_MAX_RANGE_M) return;

      const isHeli = Boolean(veh.isHeli || veh.kind === "heli");
      const isUgv = Boolean(veh.isUgv || veh.kind === "ugv");
      const isHumvee = Boolean(veh.isHumvee || veh.kind === "humvee" || veh.kind === "pickup");
      const vehH = (veh.isTank ? 2.15 : (isHeli ? 2.3 : (isUgv ? 0.95 : (isHumvee ? 1.85 : 1.95)))) * sizeBoost;
      const altY = isHeli ? (Number(veh.altitudeM) || 14) : 0;
      const box3d = projectEntityBox3D(state, vLat, vLng, floorDiff, vehH, isHeli ? 1.75 : (isHumvee ? 1.38 : 1.55), viewW, ch, 30, 260, 22, 190, altY, elevDiffM);
      if (box3d) {
        if (!box3d.visible) return;
        list.push({ raw: veh, isMob: false, isVehicle: true, isTest: false, isAlly: false, ...p, elevDiffM, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true, aiSnapped: false, wallBlocked: false, dead: false });
        return;
      }
      if (!p.visible) return;
      const sc = clamp(18 / Math.max(p.dist, 3), 0.16, 1.15) * Math.min(zoom, 2.4) * (veh.isTank ? 1.25 : 1.05);
      const w = clamp(128 * sc * sizeBoost, 26, 195);
      const h = clamp(96 * sc * sizeBoost, 20, 146);
      list.push({ raw: veh, isMob: false, isVehicle: true, isTest: false, isAlly: false, ...p, elevDiffM, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, wallBlocked: false, dead: false });
    });
  }

  // 3) 真人玩家與測試標靶（突圍隔離＋室內 CQB 隔離＋方案一 DEM 高程差）
  const aiActive = Boolean(state.aiEnabled && !state.inDungeon && (state.aiMode === "indoor" || state.aiMode === "outdoor"));
  const isIndoor = state.aiMode === "indoor";
  const isOutdoor = state.aiMode === "outdoor";
  const useClothingMatch = Boolean(isIndoor && state.indoorMatchMode === "clothing");
  const indoorMaxRange = useClothingMatch ? INDOOR_CLOTHING_MAX_M : INDOOR_PRESENCE_MAX_M;

  const playerEntries = [];
  const pushPlayerBase = (raw, isTest) => {
    if (!raw) return;
    const isAlly = !isTest && isAllyPlayer(raw, state);
    if (!isTest && !isAlly && !isSameExtractionPlane(state, raw)) return;
    if (!isTest && !isAlly && !isSameIndoorCqbPlane(state, raw)) return;
    if (!isTest && !isAlly && state.aiMode !== "indoor" && raw.inCover && !raw.peeking) return;

    const lat = isTest ? raw.lat : (raw.dispLat ?? raw.lat);
    const lng = isTest ? raw.lng : (raw.dispLng ?? raw.lng);
    const { floorDiff, elevDiffM } = getEntityVerticalParams(state, raw);
    const p = projectGeo(state, lat, lng, floorDiff, viewW, ch, zoom, elevDiffM);
    if (p.dist > AR_MAX_RANGE_M) return;

    const mult = isAlly ? 1 : sizeBoost;
    const isIndoorCandidate = Boolean(aiActive && isIndoor && !isTest && floorDiff === 0 && p.dist <= indoorMaxRange);
    const box3d = projectEntityBox3D(state, lat, lng, floorDiff, 1.84 * mult, 0.52, viewW, ch, isTest ? 22 : 12, 160, isTest ? 32 : 16, 240, 0, elevDiffM);

    let sx = p.sx;
    let sy = p.sy;
    let w = 0;
    let h = 0;
    let visible = p.visible;

    if (box3d) {
      if (!box3d.visible && !isIndoorCandidate) return;
      if (box3d.visible) {
        sx = box3d.sx;
        sy = box3d.sy;
        w = box3d.w;
        h = box3d.h;
        visible = true;
      } else {
        sx = viewW * 0.5;
        sy = ch * 0.5;
        w = 64 * mult;
        h = 110 * mult;
        visible = false;
      }
    } else {
      if (!p.visible && !isIndoorCandidate) return;
      if (p.visible) {
        const scale = clamp(14 / Math.max(p.dist, 2), 0.08, 1.12) * Math.min(zoom, 2.6);
        w = clamp((isTest ? 84 : 78) * scale, isTest ? 24 : 9, isTest ? 116 : 104) * mult;
        h = clamp((isTest ? 108 : 104) * scale, isTest ? 32 : 12, isTest ? 142 : 132) * mult;
        visible = true;
      } else {
        sx = viewW * 0.5;
        sy = ch * 0.5;
        w = 64 * mult;
        h = 110 * mult;
        visible = false;
      }
    }

    const entry = {
      raw,
      isMob: false,
      isVehicle: false,
      isTest,
      isAlly,
      ...p,
      elevDiffM,
      gpsDist: p.dist,
      gpsSx: sx,
      gpsVisible: visible,
      visible,
      sx,
      sy,
      w,
      h,
      aiSnapped: false,
      aiWorldPos: null,
      aiDistM: null,
      clothingMatchPct: 0,
      wallBlocked: false,
      dead: !isTest && (raw.deadUntil || 0) > now,
      _mult: mult,
    };
    playerEntries.push(entry);
  };

  state.enemies.forEach((e) => pushPlayerBase(e, false));
  if (state.targetsEnabled) state.targets.forEach((t) => pushPlayerBase(t, true));

  // 4) 室內（通用人形／HSV 穿著特徵雙模式）與室外 AI 視覺配對引擎
  if (aiActive) {
    const realPlayers = playerEntries.filter((e) => !e.isTest && !e.dead);
    const aiBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
    aiBoxes.forEach((b) => { b._matchedUid = ""; b._matchSim = 0; b._isAlly = false; b._filteredBystander = false; });

    const crowdDetected = aiBoxes.length > realPlayers.length && aiBoxes.length > 0;
    state.aiCrowdWarn = crowdDetected && !useClothingMatch;

    const pairs = [];

    if (isIndoor) {
      realPlayers.forEach((ent, pIdx) => {
        if ((ent.raw.floor || 1) !== state.floor || ent.gpsDist > indoorMaxRange) return;
        const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";
        const prevMem = aiTrackMemory.get(ent.raw.uid);
        const hasMem = Boolean(prevMem && (now - prevMem.lastSeenAt) <= 1500);
        const memProj = (hasMem && prevMem.worldPos) ? projectWorldFootToBox(prevMem.worldPos, viewW, ch, ent._mult) : null;
        const refX = memProj ? memProj.sx : (hasMem ? prevMem.sx : viewW * 0.5);
        const refY = memProj ? memProj.sy : (hasMem ? prevMem.sy : ch * 0.5);

        aiBoxes.forEach((b, bIdx) => {
          const bx = (b.x + b.w * 0.5) * viewW;
          const by = (b.y + b.h * 0.5) * ch;
          const estDist = estimateVisualDistM(b.h, fovV, zoom);
          const boxMoving = (b.speed || 0) >= 0.065;

          let clothSim = 0;
          if (useClothingMatch) {
            if (!ent.raw.clothingSig || !b.clothingSig) return;
            clothSim = compareClothingSig(b.clothingSig, ent.raw.clothingSig);
            if (clothSim < INDOOR_CLOTHING_MIN_SIM) return;
          }

          let score = hasMem
            ? Math.hypot(bx - refX, by - refY) * 0.72
            : Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.30 + (ent.gpsVisible ? Math.hypot(bx - ent.gpsSx, by - ent.sy) * 0.10 : 30);

          if (useClothingMatch) {
            score -= clothSim * 180;
          } else {
            if (playerMoving !== boxMoving) score += crowdDetected ? 48 : 16;
            else if (playerMoving && boxMoving) score -= 22;
            score -= clamp(b.h * 45, 0, 36);
          }

          pairs.push({ pIdx, bIdx, score, bx, by, bw: b.w * viewW, bh: b.h * ch, estDist, box: b, clothSim });
        });
      });
    } else if (isOutdoor) {
      const maxPxDist = crowdDetected ? 88 : 140;
      const maxAzDeg = 12;

      realPlayers.forEach((ent, pIdx) => {
        if (!ent.gpsVisible || ent.gpsDist < 2.5 || ent.gpsDist > 45 * Math.sqrt(zoom)) return;
        const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";

        aiBoxes.forEach((b, bIdx) => {
          const bx = (b.x + b.w * 0.5) * viewW;
          const by = (b.y + b.h * 0.5) * ch;
          const dd = Math.hypot(bx - ent.gpsSx, by - ent.sy);
          if (dd > maxPxDist) return;

          const azErrDeg = Math.abs(((bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom));
          if (azErrDeg > maxAzDeg) return;

          const estDist = estimateVisualDistM(b.h, fovV, zoom);
          const gpsTolM = Math.max(8, (Number(ent.raw.accuracy) || 15) * 0.65 + (Number(state.accuracy) || 15) * 0.5 + 6);
          if (Math.abs(estDist - ent.gpsDist) > gpsTolM) return;

          const boxMoving = (b.speed || 0) >= 0.065;
          let motionPenalty = 0;
          if (playerMoving !== boxMoving) motionPenalty = crowdDetected ? 58 : 26;
          else if (playerMoving && boxMoving) motionPenalty = -16;

          const distPenalty = Math.abs(estDist - ent.gpsDist) * 2.4;
          pairs.push({ pIdx, bIdx, score: dd + motionPenalty + distPenalty, bx, by, bw: b.w * viewW, bh: b.h * ch, estDist, box: b, clothSim: 0 });
        });
      });
    }

    pairs.sort((a, b) => a.score - b.score);
    const usedPlayers = new Set();
    const usedBoxes = new Set();

    for (const pair of pairs) {
      if (usedPlayers.has(pair.pIdx) || usedBoxes.has(pair.bIdx)) continue;
      usedPlayers.add(pair.pIdx);
      usedBoxes.add(pair.bIdx);

      const ent = realPlayers[pair.pIdx];
      pair.box._matchedUid = ent.raw.uid || "";
      pair.box._matchSim = pair.clothSim || 0;
      pair.box._isAlly = Boolean(ent.isAlly);

      const prevMem = aiTrackMemory.get(ent.raw.uid);
      const boxSeenAt = pair.box.seenAt || 0;
      const isNewDetection = !prevMem || !prevMem.worldPos || (boxSeenAt > 0 && boxSeenAt !== prevMem.boxSeenAt);

      let worldPos = prevMem?.worldPos || null;
      let dist = prevMem?.dist ?? (isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65));

      if (isNewDetection) {
        const isEdgeClipped = pair.box.y <= 0.04 || (pair.box.y + pair.box.h) >= 0.94;
        const rawDist = isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65);

        if (prevMem && (now - prevMem.lastSeenAt) <= 1500) {
          if (isEdgeClipped) {
            dist = prevMem.dist;
          } else {
            const dDiff = rawDist - prevMem.dist;
            if (Math.abs(dDiff) >= 0.35) {
              dist = prevMem.dist + clamp(dDiff, -1.2, 1.2) * 0.22;
            } else {
              dist = prevMem.dist;
            }
          }
        } else {
          dist = rawDist;
        }

        const footX = pair.bx;
        const footY = clamp(pair.by + pair.bh * 0.5, ch * 0.18, ch * 0.99);
        const rawWorldPos = unprojectPersonFoot3D(footX, footY, viewW, ch, dist);

        if (rawWorldPos && prevMem?.worldPos && (now - prevMem.lastSeenAt) <= 1200) {
          const d3d = Math.hypot(rawWorldPos.x - prevMem.worldPos.x, rawWorldPos.z - prevMem.worldPos.z);
          if (d3d < 4.5) {
            worldPos = {
              x: prevMem.worldPos.x + (rawWorldPos.x - prevMem.worldPos.x) * 0.48,
              y: prevMem.worldPos.y + (rawWorldPos.y - prevMem.worldPos.y) * 0.35,
              z: prevMem.worldPos.z + (rawWorldPos.z - prevMem.worldPos.z) * 0.48,
            };
          } else {
            worldPos = rawWorldPos;
          }
        } else {
          worldPos = rawWorldPos;
        }
      }

      const proj = projectWorldFootToBox(worldPos, viewW, ch, ent._mult);
      const sx = proj ? proj.sx : pair.bx;
      const sy = proj ? proj.sy : pair.by;
      const w = proj ? proj.w : clamp(pair.bw * 0.78, 18, 175) * ent._mult;
      const h = proj ? proj.h : clamp(pair.bh * 0.92, 26, 280) * ent._mult;

      ent.visible = proj ? proj.visible : true;
      ent.aiSnapped = true;
      ent.wallBlocked = false;
      ent.aiDistM = dist;
      ent.dist = dist;
      ent.clothingMatchPct = pair.clothSim > 0 ? Math.round(pair.clothSim * 100) : 0;
      ent.sx = sx;
      ent.sy = sy;
      ent.w = w;
      ent.h = h;
      ent.aiWorldPos = worldPos;

      aiTrackMemory.set(ent.raw.uid, {
        sx, sy, w, h, dist, aiDistM: dist,
        clothingMatchPct: ent.clothingMatchPct,
        worldPos, boxSeenAt, lastSeenAt: now,
      });

      if (isOutdoor && isNewDetection && !crowdDetected && ent.gpsDist >= 6) {
        const errDeg = ((pair.bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom);
        if (Math.abs(errDeg) >= 1.2 && Math.abs(errDeg) <= 18) {
          state.pendingCompassNudge = -errDeg * 0.04;
        }
      }
    }

    if (useClothingMatch) {
      aiBoxes.forEach((b, bIdx) => {
        if (!usedBoxes.has(bIdx)) b._filteredBystander = true;
      });
    }

    const graceMs = isIndoor ? INDOOR_AI_GRACE_MS : AI_GRACE_MS;
    realPlayers.forEach((ent, pIdx) => {
      if (usedPlayers.has(pIdx)) return;
      const mem = aiTrackMemory.get(ent.raw.uid);
      if (mem && (now - mem.lastSeenAt) <= graceMs) {
        const proj = projectWorldFootToBox(mem.worldPos, viewW, ch, ent._mult);
        ent.visible = proj ? proj.visible : true;
        ent.aiSnapped = true;
        ent.wallBlocked = false;
        ent.sx = proj ? proj.sx : mem.sx;
        ent.sy = proj ? proj.sy : mem.sy;
        ent.w = proj ? proj.w : mem.w;
        ent.h = proj ? proj.h : mem.h;
        ent.dist = mem.dist;
        ent.aiDistM = mem.aiDistM;
        ent.clothingMatchPct = mem.clothingMatchPct || 0;
        ent.aiWorldPos = mem.worldPos;
      } else {
        aiTrackMemory.delete(ent.raw.uid);
        if (isIndoor && !ent.isAlly && ent.gpsDist <= INDOOR_WALL_CHECK_MAX_M) {
          ent.wallBlocked = true;
        }
      }
    });
  } else {
    state.aiCrowdWarn = false;
    if (aiTrackMemory.size > 0) aiTrackMemory.clear();
  }

  playerEntries.forEach((ent) => {
    if (ent.visible || ent.aiSnapped) list.push(ent);
  });

  return list;
}

function mapRadarRadius(distM, R) {
  return clamp(distM / RADAR_RANGE_M, 0, 1) * R;
}
// ====== 上半部結束（請接續貼上下半部） ======
// ── 共用圓形雷達繪製器（一般左上角雷達與 VR 雙眼圓形雷達共用） ──
function renderRadarToContext(ctx, cx, cy, R, state, now, rocketBlastM, dungeonSites = null, weapon = null, compact = false) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(6, 14, 22, 0.84)";
  ctx.fill();
  ctx.restore();

  drawRadarStreetTiles(ctx, state.lat, state.lng, state.heading, cx, cy, R);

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

  const radarFovH = state?.vrMode ? 62 : (window.innerWidth > window.innerHeight ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  ctx.fillStyle = "rgba(16, 185, 129, 0.26)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, -Math.PI / 2 - toRad(radarFovH / 2), -Math.PI / 2 + toRad(radarFovH / 2));
  ctx.closePath();
  ctx.fill();

  const nAng = toRad(-state.heading - 90);
  const nx = cx + Math.cos(nAng) * (R - (compact ? 7 : 9));
  const ny = cy + Math.sin(nAng) * (R - (compact ? 7 : 9)) + 3;
  ctx.font = compact ? "bold 8px sans-serif" : "bold 9.5px sans-serif";
  ctx.textAlign = "center";
  ctx.lineWidth = 2.4;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.strokeText("N", nx, ny);
  ctx.fillStyle = "#0f172a";
  ctx.fillText("N", nx, ny);

  if (state.inDungeon && state.dungeon?.site) {
    const s = state.dungeon.site;
    const refLat = s.centerLat ?? s.lat;
    const refLng = s.centerLng ?? s.lng;
    const maxR = s.isAirdrop ? AIRDROP_TRIGGER_M : (s.radiusM || SITE_TRIGGER_M);
    const d = distMeters(state.lat, state.lng, refLat, refLng);
    const a = toRad(bearingDeg(state.lat, state.lng, refLat, refLng) - state.heading - 90);
    const rr = (d / RADAR_RANGE_M) * R;
    const sx = cx + Math.cos(a) * rr;
    const sy = cy + Math.sin(a) * rr;
    const zoneR = (maxR / RADAR_RANGE_M) * R;
    const isOob = Boolean(state.dungeon.oobUntil);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = isOob ? "rgba(220, 38, 38, 0.95)" : "rgba(217, 119, 6, 0.85)";
    ctx.lineWidth = isOob ? 2.0 : 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(sx, sy, zoneR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const heldThrow = state.heldThrowable || (state.fragEquipped ? "frag" : null);
  const isLauncher = !heldThrow && Boolean(state.rocketEquipped || weapon?.cat === "launcher" || weapon?.ammo === "40mm");
  if (isLauncher || heldThrow) {
    const tMeta = heldThrow ? (THROW_META[heldThrow] || THROW_META.frag) : null;
    const lMeta = isLauncher ? getLauncherRangeMeta(weapon) : null;
    const aimDist = heldThrow
      ? clamp(state.throwPreviewDist ?? calcPitchThrowDist(state.pitch), 2, 30)
      : clamp(state.launcherPreviewDist ?? state.rocketDist ?? calcPitchLauncherDist(state.pitch, weapon), lMeta.minDist, lMeta.maxDist);
    const aimBlast = heldThrow ? tMeta.blastM : (lMeta?.blastM || rocketBlastM);
    const ry = cy - mapRadarRadius(aimDist, R);
    const blastR = Math.max(3.5, (aimBlast / RADAR_RANGE_M) * R);
    const danger = (!heldThrow || heldThrow === "frag") && aimDist <= aimBlast;
    ctx.save();
    ctx.strokeStyle = danger ? "#dc2626" : (tMeta ? tMeta.color : "#ea580c");
    ctx.fillStyle = danger
      ? "rgba(239,68,68,0.32)"
      : (heldThrow === "smoke" ? "rgba(100,116,139,0.3)" : (heldThrow === "flash" ? "rgba(234,179,8,0.32)" : "rgba(249,115,22,0.28)"));
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(cx, ry, blastR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, ry);
    ctx.stroke();
    ctx.restore();
  }

  const dotScale = compact ? 0.78 : 1.0;

  const plotDot = (lat, lng, color, size, strokeCol = "#ffffff", lineW = 1.3, maxDistM = RADAR_RANGE_M) => {
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > maxDistM) return;
    const a = toRad(bearingDeg(state.lat, state.lng, lat, lng) - state.heading - 90);
    const r = d <= RADAR_RANGE_M ? (d / RADAR_RANGE_M) * R : (R - 2.8);
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, size * dotScale, 0, Math.PI * 2);
    ctx.fill();
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW * dotScale;
      ctx.stroke();
    }
  };

  const plotEnemyArrow = (lat, lng, color, size, strokeCol = "#ffffff", maxDistM = RADAR_PLAYER_RANGE_M, entityHeading = null) => {
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > maxDistM) return;
    const bearRad = toRad(bearingDeg(state.lat, state.lng, lat, lng) - state.heading - 90);
    const inside = d <= RADAR_RANGE_M;
    const r = inside ? (d / RADAR_RANGE_M) * R : (R - 2.8);
    const px = cx + Math.cos(bearRad) * r;
    const py = cy + Math.sin(bearRad) * r;
    const rot = (inside && typeof entityHeading === "number" && !Number.isNaN(entityHeading))
      ? toRad(entityHeading - state.heading - 90)
      : bearRad;
    const sz = clamp(size + 0.8, 3.8, 5.2) * dotScale;

    ctx.save();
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

  if (state.inDungeon && state.dungeon?.modeId === "extraction") {
    const ex = getActiveExtractionPoint();
    if (ex) {
      const d = distMeters(state.lat, state.lng, ex.lat, ex.lng);
      const a = toRad(bearingDeg(state.lat, state.lng, ex.lat, ex.lng) - state.heading - 90);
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
    if (s.isAirdrop) {
      plotDot(s.lat, s.lng, s.difficulty === "hard" ? SITE_COLORS.airdropHard : SITE_COLORS.airdropNormal, 3.4, "#ffffff", 1.3, RADAR_PLAYER_RANGE_M);
      return;
    }
    const v = getSiteVariant(s, now);
    const vc = resolveVariantColors(v);
    const st = getSiteStatus(s, state, now);
    const pLat = s.isLargePark ? (s.centerLat ?? s.lat) : s.lat;
    const pLng = s.isLargePark ? (s.centerLng ?? s.lng) : s.lng;
    if (st.status === "cooldown") {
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
        if (state.inDungeon && !c.isExtractionDrop && isHiddenByDungeon(state, c.lat, c.lng)) return;
        if (c.isRoadQuestItem) {
          plotDot(c.lat, c.lng, "#f59e0b", Math.floor(now / 300) % 2 === 0 ? 4.4 : 3.2, "#ffffff", 1.6, RADAR_PLAYER_RANGE_M);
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
    (v9.vehicles || []).forEach((v) => {
      if (!v || (v.hp ?? 0) <= 0) return;
      const vCol = (v.isHeli || v.kind === "heli") ? "#38bdf8" : ((v.isHumvee || v.kind === "humvee" || v.kind === "pickup") ? "#eab308" : (PARTY_COLORS.vehicle || "#f97316"));
      plotDot(v.dispLat ?? v.lat, v.dispLng ?? v.lng, vCol, 4.4, "#ffffff", 1.4, RADAR_PLAYER_RANGE_M);
    });
  }

  state.medkits.forEach((m) => plotDot(m.lat, m.lng, "#10b981", 2.6, "#ffffff", 1.1, RADAR_RANGE_M));

  state.enemies.forEach((e) => {
    if ((e.deadUntil || 0) > now) return;
    const ally = isAllyPlayer(e, state);
    if (!ally && !isSameExtractionPlane(state, e)) return;
    if (!ally && !isSameIndoorCqbPlane(state, e)) return;
    if (!ally && state.aiMode !== "indoor" && e.inCover && !e.peeking) return;
    const lat = e.dispLat ?? e.lat;
    const lng = e.dispLng ?? e.lng;
    const shielded = Boolean(e.shieldOn || e.npcSafe || (e.riotActive && (e.riotHp || 0) > 0));
    if (ally) {
      plotDot(lat, lng, PARTY_COLORS.ally, 3.8, shielded ? PARTY_COLORS.shield : "#ffffff", 1.4, RADAR_PLAYER_RANGE_M);
    } else {
      plotEnemyArrow(
        lat, lng,
        shielded ? PARTY_COLORS.shield : PARTY_COLORS.enemy,
        3.8,
        shielded ? PARTY_COLORS.enemy : "#ffffff",
        RADAR_PLAYER_RANGE_M,
        typeof e.heading === "number" ? e.heading : null
      );
    }
  });

  if (Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies.forEach((mob) => {
      if ((mob.hp ?? 1) <= 0) return;
      const isQuestMob = Boolean(mob.isRoadQuestMob);
      plotDot(
        mob.dispLat ?? mob.lat,
        mob.dispLng ?? mob.lng,
        isQuestMob ? "#facc15" : PARTY_COLORS.dungeon,
        mob.isBoss ? 4.6 : (isQuestMob ? 4.2 : 3.5),
        isQuestMob ? "#dc2626" : "#ffffff",
        1.4,
        isQuestMob ? RADAR_PLAYER_RANGE_M : RADAR_RANGE_M
      );
    });
  }
  if (state.targetsEnabled) {
    state.targets.forEach((t) => {
      const sh = Boolean(t.riotActive && (t.riotHp || 0) > 0);
      plotEnemyArrow(t.lat, t.lng, sh ? PARTY_COLORS.shield : "#f59e0b", 3.5, "#0f172a", RADAR_RANGE_M, null);
    });
  }
  if (Math.floor(now / 150) % 2 === 0) {
    state.flyingGrenades.forEach((g) => plotDot(g.lat, g.lng, g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#64748b"), 3.4, "#ffffff", 1.1, RADAR_RANGE_M));
    state.flyingRockets.forEach((rk) => plotDot(rk.lat, rk.lng, "#ea580c", 3.8, "#ffffff", 1.1, RADAR_RANGE_M));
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

  const ctx = rc.getContext("2d");
  const W = rc.width;
  const H = rc.height;
  ctx.clearRect(0, 0, W, H);
  renderRadarToContext(ctx, W / 2, H / 2, W / 2 - 4, state, now, rocketBlastM, dungeonSites, weapon, false);
}

// ── v10.5.2 VR 雙眼專用：左下角（左手模式鏡像至右下角）精簡自身血甲條＋組隊隊友血量名冊 ──
function drawVrVitalsAndParty(ctx, viewW, ch, state, now) {
  const isLeftHand = Boolean(state.leftHand);
  const padX = Math.max(10, Math.round(viewW * 0.04));
  const padBot = 10;
  const panelW = clamp(Math.round(viewW * 0.44), 104, 146);
  const px = isLeftHand ? (viewW - padX - panelW) : padX;

  const allies = state.partyKey ? getOnlineAllies(state, VR_PARTY_ACTIVE_MS, now) : [];
  const partyRows = allies
    .slice()
    .sort((a, b) => {
      const aL = a.uid === state.partyLeaderUid ? 1 : 0;
      const bL = b.uid === state.partyLeaderUid ? 1 : 0;
      return bL - aL;
    })
    .slice(0, 5);

  const selfBoxH = 38;
  const rowH = 15;
  const partyBoxH = partyRows.length > 0 ? (partyRows.length * rowH + 8) : 0;
  const selfY = ch - padBot - selfBoxH;

  ctx.save();
  ctx.textBaseline = "middle";

  // 1) 自身精簡 HP / 護甲條（含數值）
  ctx.fillStyle = "rgba(7, 13, 24, 0.72)";
  ctx.fillRect(px, selfY, panelW, selfBoxH);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.34)";
  ctx.lineWidth = 1;
  ctx.strokeRect(px, selfY, panelW, selfBoxH);

  const hpVal = clamp(Math.round(state.hp ?? 100), 0, 100);
  const maxArm = Math.max(1, Math.round(state.maxArmorHp || 200));
  const armVal = clamp(Math.round(state.armorHp ?? 0), 0, maxArm);
  const innerX = px + 6;
  const barX = innerX + 24;
  const barW = Math.max(30, panelW - 62);

  // HP 列
  ctx.font = "bold 8.5px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "left";
  ctx.fillStyle = "#e2e8f0";
  ctx.fillText("HP", innerX, selfY + 11);
  ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
  ctx.fillRect(barX, selfY + 8, barW, 5.5);
  ctx.fillStyle = hpVal <= 35 ? "#ef4444" : "#22c55e";
  ctx.fillRect(barX, selfY + 8, barW * (hpVal / 100), 5.5);
  ctx.textAlign = "right";
  ctx.fillStyle = hpVal <= 35 ? "#fca5a5" : "#86efac";
  ctx.fillText(`${hpVal}`, px + panelW - 5, selfY + 11);

  // Armor 列
  ctx.textAlign = "left";
  ctx.fillStyle = "#e2e8f0";
  ctx.fillText("ARM", innerX, selfY + 27);
  ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
  ctx.fillRect(barX, selfY + 24, barW, 5.5);
  ctx.fillStyle = "#38bdf8";
  ctx.fillRect(barX, selfY + 24, barW * clamp(armVal / maxArm, 0, 1), 5.5);
  ctx.textAlign = "right";
  ctx.fillStyle = "#7dd3fc";
  ctx.fillText(`${armVal}`, px + panelW - 5, selfY + 27);

  // 2) 組隊隊友精簡血條與名稱（緊貼於自身血甲條正上方）
  if (partyRows.length > 0) {
    const py = selfY - partyBoxH - 4;
    ctx.fillStyle = "rgba(7, 13, 24, 0.66)";
    ctx.fillRect(px, py, panelW, partyBoxH);
    ctx.strokeStyle = "rgba(96, 165, 250, 0.42)";
    ctx.lineWidth = 1;
    ctx.strokeRect(px, py, panelW, partyBoxH);

    partyRows.forEach((m, idx) => {
      const ry = py + 4 + idx * rowH;
      const isDown = (m.deadUntil || 0) > now || (m.hp ?? 100) <= 0;
      const mHp = isDown ? 0 : clamp(Math.round(m.hp ?? 100), 0, 100);
      const isLeader = m.uid === state.partyLeaderUid;
      const nameTxt = `${isLeader ? "👑" : ""}${String(m.codename || "隊友").slice(0, 6)}`;

      ctx.font = "bold 8px sans-serif";
      ctx.textAlign = "left";
      ctx.fillStyle = isDown ? "#fca5a5" : "#dbeafe";
      ctx.fillText(nameTxt, px + 5, ry + 5);

      ctx.font = "bold 8px ui-monospace, SFMono-Regular, monospace";
      ctx.textAlign = "right";
      ctx.fillStyle = isDown ? "#f87171" : "#93c5fd";
      ctx.fillText(isDown ? "倒地" : `${mHp}`, px + panelW - 5, ry + 5);

      ctx.fillStyle = "rgba(30, 41, 59, 0.9)";
      ctx.fillRect(px + 5, ry + 10.5, panelW - 10, 2.8);
      ctx.fillStyle = isDown ? "#ef4444" : "#3b82f6";
      ctx.fillRect(px + 5, ry + 10.5, (panelW - 10) * (mHp / 100), 2.8);
    });
  }

  ctx.restore();
}

// ── v10.5.3 經典 FPS 機械瞄具（景深模糊後照門＋清晰中空覘孔＋中央準星立柱與微光點） ──
function drawIronSightAperture(ctx, cx, cy, weapon, state, now, viewW, ch) {
  const shotAge = now - (state.lastShotMs || 0);
  const recKick = (shotAge >= 0 && shotAge < 130)
    ? Math.sin((1 - shotAge / 130) * Math.PI * 0.5)
    : 0;

  const isPistol = weapon?.cat === "pistol";
  const minDim = Math.min(viewW, ch);
  const scale = 1 + recKick * 0.045;
  const sx = cx;
  const sy = cy - recKick * 7.5;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.scale(scale, scale);

  if (isPistol) {
    // 手槍：經典三點式缺口照門（左右照門塊＋中央準星柱與三點微光）
    const wRear = clamp(minDim * 0.17, 46, 78);
    const hRear = clamp(minDim * 0.075, 22, 34);
    const gap = clamp(minDim * 0.038, 12, 18);

    ctx.fillStyle = "rgba(15, 23, 34, 0.92)";
    ctx.shadowColor = "rgba(0, 0, 0, 0.88)";
    ctx.shadowBlur = 10;
    ctx.fillRect(-wRear - gap * 0.5, -hRear * 0.15, wRear, hRear * 1.45);
    ctx.fillRect(gap * 0.5, -hRear * 0.15, wRear, hRear * 1.45);
    ctx.fillRect(-wRear - gap * 0.5, hRear * 0.55, wRear * 2 + gap, ch * 0.25);

    ctx.shadowBlur = 0;
    ctx.fillStyle = "#111827";
    const postW = Math.max(4, gap * 0.34);
    ctx.fillRect(-postW * 0.5, -2, postW, hRear * 0.9);

    ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
    ctx.beginPath();
    ctx.arc(-gap * 0.5 - wRear * 0.22, hRear * 0.28, 2.8, 0, Math.PI * 2);
    ctx.arc(gap * 0.5 + wRear * 0.22, hRear * 0.28, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#4ade80";
    ctx.shadowColor = "#22c55e";
    ctx.shadowBlur = 6;
    ctx.beginPath();
    ctx.arc(0, 2, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // 步槍／衝鋒槍／霰彈槍／輕機槍：經典中空圓形覘孔（Ghost Ring＋準星護環＋中央立柱）
  const peepR = clamp(minDim * 0.115, 34, 54);
  const outerRingThick = peepR * 0.72;
  const frontR = peepR * 0.72;

  // 1) 外層帶景深模糊的黑色後照門本體與圓形覘孔框（中空完全透視）
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
  ctx.shadowBlur = 16;

  ctx.fillStyle = "rgba(10, 14, 22, 0.86)";
  ctx.beginPath();
  ctx.rect(-peepR * 1.42, peepR * 0.72, peepR * 2.84, ch * 0.36);
  ctx.fill();

  ctx.strokeStyle = "rgba(10, 14, 22, 0.88)";
  ctx.lineWidth = outerRingThick;
  ctx.beginPath();
  ctx.arc(0, 0, peepR + outerRingThick * 0.44, 0, Math.PI * 2);
  ctx.stroke();

  ctx.shadowBlur = 0;
  const innerGrad = ctx.createRadialGradient(0, 0, peepR * 0.65, 0, 0, peepR * 1.08);
  innerGrad.addColorStop(0, "rgba(0, 0, 0, 0)");
  innerGrad.addColorStop(0.75, "rgba(8, 12, 18, 0.18)");
  innerGrad.addColorStop(1, "rgba(8, 12, 18, 0.78)");
  ctx.fillStyle = innerGrad;
  ctx.beginPath();
  ctx.arc(0, 0, peepR * 1.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2) 前方清晰圓形準星護環（Front Hood）
  ctx.strokeStyle = "#111827";
  ctx.lineWidth = Math.max(3, peepR * 0.085);
  ctx.beginPath();
  ctx.arc(0, 0, frontR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.moveTo(-frontR * 0.42, frontR * 0.76);
  ctx.lineTo(frontR * 0.42, frontR * 0.76);
  ctx.lineTo(frontR * 0.56, peepR * 1.15);
  ctx.lineTo(-frontR * 0.56, peepR * 1.15);
  ctx.closePath();
  ctx.fill();

  // 3) 中央清晰立柱準星（尖端精準對齊畫面中心 (0, 0)）
  const postW = Math.max(3.2, peepR * 0.09);
  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.moveTo(-postW * 0.45, 0);
  ctx.lineTo(postW * 0.45, 0);
  ctx.lineTo(postW * 0.75, frontR * 0.92);
  ctx.lineTo(-postW * 0.75, frontR * 0.92);
  ctx.closePath();
  ctx.fill();

  // 準星立柱下方白色微光點＋尖端微光準星點
  ctx.fillStyle = "rgba(241, 245, 249, 0.9)";
  ctx.beginPath();
  ctx.arc(0, frontR * 0.62, Math.max(1.8, peepR * 0.042), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#4ade80";
  ctx.shadowColor = "#22c55e";
  ctx.shadowBlur = 5;
  ctx.beginPath();
  ctx.arc(0, 1.2, Math.max(1.8, peepR * 0.044), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function renderArFrame({
  state, now, dt, weapon, zoom, acLock, isSpectating,
  medkitPickupM, medkitHeal, riotMaxHp, rocketBlastM, calcRocketDamage,
  dungeonSites = null,
}) {
  const canvas = $("ar-canvas");
  if (!canvas) return;
  const cw = canvas.clientWidth || window.innerWidth;
  const ch = canvas.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, cw, ch);

  const vrMode = Boolean(state?.vrMode);
  const viewW = vrMode ? cw * 0.5 : cw;
  const scene3dReady = isScene3DReady() || initScene3D("ar-3d-canvas");

  if (scene3dReady) {
    setVrRenderOptions({ enabled: vrMode, ipdMm: state?.vrIpdMm || 64 });
    syncWorldCamera({
      heading: state.heading,
      pitch: state.pitch,
      zoom,
      cw,
      ch,
      fovHPortrait: FOV_H_DEG,
      fovHLandscape: FOV_H_LANDSCAPE_DEG,
      vrMode,
    });
  }

  const adrAOn = getActiveAdrenaline(state, now) === "adrA";
  const sizeBoost = adrAOn ? 1.3 : 1;
  const safeDt = Number.isFinite(dt) ? clamp(dt, 0.004, 0.1) : 0.016;
  const projectedTargets = getProjectedTargets(state, cw, ch, zoom, now);
  const visibleVehicles = projectedTargets.filter((t) => !t.dead && t.isVehicle);
  const isTestDg = Boolean(state.inDungeon && state.dungeon?.site?.isTest);
  const v9 = getV9SceneEntities?.();
  const isIndoorMode = state.aiMode === "indoor";

  // 1) 撤離點檢查（DOM 按鈕每幀更新一次）
  const extractBtn = $("btn-extract-now");
  let nearExtract = null;
  if (state.inDungeon && state.dungeon?.modeId === "extraction" && !isSpectating && now >= state.deadUntil) {
    const ex = getActiveExtractionPoint();
    if (ex) {
      const ed = distMeters(state.lat, state.lng, ex.lat, ex.lng);
      if (ed <= INTERACT_RANGE_EXTRACT_M) {
        nearExtract = { ex, dist: ed, remTxt: fmtRemainMMSS((ex.expiresAt || now) - now) };
      }
    }
  }
  if (extractBtn) {
    if (nearExtract) {
      extractBtn.classList.remove("hidden");
      extractBtn.classList.toggle("locked", acLock.locked);
      extractBtn.textContent = `🚪 安全撤離 (${nearExtract.dist.toFixed(1)}m · ${nearExtract.remTxt})`;
    } else {
      extractBtn.classList.add("hidden");
    }
  }

  // 2) 寶箱與 NPC 可見清單
  const visibleCrates = [];
  const visibleNpcs = [];
  let nearestNpc = null;
  let nearestCrate = null;
  if (v9) {
    if (!isTestDg) {
      (v9.crates || []).forEach((c) => {
        if (!c || c.opened) return;
        if (state.inDungeon && !c.isExtractionDrop && isHiddenByDungeon(state, c.lat, c.lng)) return;
        const p = projectGeo(state, c.lat, c.lng, 0, viewW, ch, zoom, 0);
        const interactR = Math.max(INTERACT_RANGE_CRATE_M, 5);
        if (p.dist <= interactR && (!nearestCrate || p.dist < nearestCrate.dist)) {
          nearestCrate = {
            type: "crate",
            target: c,
            dist: p.dist,
            label: c.isRoadQuestItem
              ? `🎯 回收任務箱 (${p.dist.toFixed(1)}m)`
              : `📦 開啟 T${c.tier || 1} 寶箱 (${p.dist.toFixed(1)}m)`,
          };
        }
        const inRange = c.isRoadQuestItem
          ? p.dist <= 45
          : checkHysteresisVisible(c.id, p.dist, CRATE_AR_VISIBLE_M, CRATE_AR_HIDE_M);
        if (!inRange) return;
        const box3d = projectEntityBox3D(state, c.lat, c.lng, 0, 0.72, 1.35, viewW, ch, 26, 120, 22, 96, 0, 0);
        if (box3d) {
          if (box3d.visible) visibleCrates.push({ raw: c, p: { ...p, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true }, interactR, dist: p.dist });
        } else if (p.visible) {
          visibleCrates.push({ raw: c, p, interactR, dist: p.dist });
        }
      });
    }

    (v9.npcs || []).forEach((npc) => {
      if (!npc) return;
      if (state.inDungeon && isHiddenByDungeon(state, npc.lat, npc.lng)) return;
      const p = projectGeo(state, npc.lat, npc.lng, 0, viewW, ch, zoom, 0);
      const interactR = Math.max(INTERACT_RANGE_NPC_M, 5);
      if (p.dist <= interactR && (!nearestNpc || p.dist < nearestNpc.dist)) {
        nearestNpc = { type: "npc", target: npc, dist: p.dist, label: `💬 與 ${npc.name} 對話 (${p.dist.toFixed(1)}m)` };
      }
      const inRange = checkHysteresisVisible(npc.id, p.dist, NPC_AR_VISIBLE_M, NPC_AR_HIDE_M);
      if (!inRange) return;
      const box3d = projectEntityBox3D(state, npc.lat, npc.lng, 0, 1.84, 0.52, viewW, ch, 26, 140, 36, 220, 0, 0);
      if (box3d) {
        if (box3d.visible) visibleNpcs.push({ raw: npc, p: { ...p, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true }, interactR, dist: p.dist });
      } else if (p.visible) {
        visibleNpcs.push({ raw: npc, p, interactR, dist: p.dist });
      }
    });

    v9.activeNpcTarget = nearestNpc ? nearestNpc.target : null;
    v9.activeCrateTarget = nearestCrate ? nearestCrate.target : null;
    v9.activeContext = nearestNpc || nearestCrate || null;
  }

  // 3) 同步 3D 實體（世界層只同步一次，scene3d.js 自動處理單屏／VR 雙眼渲染）
  let chars3DActive = false;
  let vehCrates3DActive = false;
  if (scene3dReady) {
    try {
      chars3DActive = Boolean(syncCharacters3D({
        state,
        targets: projectedTargets,
        npcs: visibleNpcs,
        now,
        dt: safeDt,
        sizeBoost,
      }));
      vehCrates3DActive = Boolean(syncVehiclesAndCrates3D({
        state,
        vehicles: visibleVehicles,
        crates: visibleCrates,
        now,
        dt: safeDt,
        sizeBoost,
      }));
    } catch (_) {
      chars3DActive = false;
      vehCrates3DActive = false;
    }
  }

  // 4) 更新互動 DOM 按鈕狀態＋收集 VR 精簡互動提示清單
  const sitesList = Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites();
  const vrInteractLabels = [];

  if (nearExtract) vrInteractLabels.push(`🚪 撤離 (${nearExtract.dist.toFixed(0)}m)`);

  const lootBtn = $("btn-open-airdrop");
  const nearBtn = $("btn-near-dungeon");
  if (lootBtn) {
    if (state.inDungeon && !isSpectating && state.dungeon?.site?.isAirdrop && state.dungeon.lootReady) {
      const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
      lootBtn.classList.remove("hidden");
      lootBtn.classList.toggle("locked", acLock.locked);
      lootBtn.textContent = ld <= AIRDROP_LOOT_M
        ? `📦 開啟空投寶箱（${state.dungeon.difficulty === "hard" ? "300幣紅箱" : "200幣"}）`
        : `📦 空投箱在 ${ld.toFixed(1)}m 外（需走近 5m）`;
      if (ld <= AIRDROP_LOOT_M) vrInteractLabels.push("📦 開啟空投寶箱");
    } else {
      lootBtn.classList.add("hidden");
    }
  }

  if (nearBtn) {
    if (!state.inDungeon && now >= state.deadUntil) {
      let nearest = null;
      const nearbySites = [];
      for (const s of sitesList) {
        const d = s.isLargePark
          ? getDistanceToLargeParkBoundary(state.lat, state.lng, s)
          : distMeters(state.lat, state.lng, s.lat, s.lng);
        const openMaxD = s.isTest ? 999 : (s.isLargePark ? EXTRACTION_ENTRANCE_OPEN_M : SITE_OPEN_M);
        if (d <= openMaxD) {
          nearbySites.push({ site: s, dist: d });
          if (!nearest || d < nearest.dist) nearest = { site: s, dist: d };
        }
      }
      nearbySites.forEach(({ site: ns }) => {
        const v = getSiteVariant(ns, now);
        vrInteractLabels.push(`${ns.icon || v.icon || "🌲"} ${ns.name}`);
      });

      if (nearest) {
        const ns = nearest.site;
        const joinInfo = canJoinActiveSlot(ns, state, now);
        const v = getSiteVariant(ns, now);
        const icon = ns.icon || v.icon || "📦";
        if (joinInfo.hasTeamSlot) {
          nearBtn.className = "dungeon-near-btn is-join" + (acLock.locked ? " locked" : "");
          nearBtn.textContent = `👥 加入「${ns.name}」共鬥 (${nearest.dist.toFixed(1)}m) · 免鑰匙`;
        } else {
          const cls = ns.isAirdrop
            ? (ns.difficulty === "hard" ? "airdrop-hard" : "airdrop")
            : `v-${v.id}`;
          nearBtn.className = `dungeon-near-btn ${cls}` + (acLock.locked ? " locked" : "");
          nearBtn.textContent = ns.isAirdrop
            ? `${icon} ${ns.name} (${nearest.dist.toFixed(1)}m) · 點擊開啟`
            : (ns.isTest
              ? `🧪 ${ns.name} [${v.shortTag}] · 無獎勵測試`
              : (ns.isLargePark
                ? `🌲 ${ns.name} [${v.shortTag}] (${nearest.dist <= 0.5 ? "園區內" : `邊界 ${nearest.dist.toFixed(1)}m`}) · 開啟`
                : `${v.icon} ${ns.name} [${v.shortTag}] (${nearest.dist.toFixed(1)}m) · 開啟`));
        }
        nearBtn.dataset.siteId = ns.id;
      } else {
        nearBtn.className = "dungeon-near-btn hidden";
        nearBtn.dataset.siteId = "";
      }
    } else {
      nearBtn.className = "dungeon-near-btn hidden";
      nearBtn.dataset.siteId = "";
    }
  }

  const ctxBtn = $("btn-context-action");
  const crateBtn = $("btn-context-crate");
  const canInteract = !isSpectating && now >= state.deadUntil;
  if (nearestNpc && canInteract) vrInteractLabels.push(nearestNpc.label);
  if (nearestCrate && canInteract) vrInteractLabels.push(nearestCrate.label);

  if (crateBtn) {
    if (ctxBtn) {
      if (nearestNpc && canInteract) {
        ctxBtn.classList.remove("hidden");
        ctxBtn.classList.toggle("locked", acLock.locked);
        ctxBtn.textContent = nearestNpc.label;
      } else {
        ctxBtn.classList.add("hidden");
      }
    }
    if (nearestCrate && canInteract) {
      crateBtn.classList.remove("hidden");
      crateBtn.classList.toggle("locked", acLock.locked);
      crateBtn.textContent = nearestCrate.label;
    } else {
      crateBtn.classList.add("hidden");
    }
  } else if (ctxBtn) {
    const fallbackCtx = nearestNpc || nearestCrate;
    if (fallbackCtx && canInteract) {
      ctxBtn.classList.remove("hidden");
      ctxBtn.classList.toggle("locked", acLock.locked);
      ctxBtn.textContent = fallbackCtx.label;
    } else {
      ctxBtn.classList.add("hidden");
    }
  }

  // 醫療包投影與拾取按鈕
  const projectedMeds = [];
  let nearMed = null;
  state.medkits.forEach((m) => {
    const p = projectGeo(state, m.lat, m.lng, GROUND_FLOOR_OFFSET * 0.6, viewW, ch, zoom, 0);
    if (p.dist <= medkitPickupM && (!nearMed || p.dist < nearMed.dist)) nearMed = p;
    if (p.visible && p.dist <= 120) projectedMeds.push(p);
  });
  const pickBtn = $("btn-pickup-med");
  if (pickBtn) {
    if (nearMed && !isSpectating) {
      const daily = ensureDailyReset(state);
      const coinTag = daily.medCoinCount < MEDKIT_COIN_DAILY_MAX ? ` · +${MEDKIT_COIN_REWARD}幣` : "";
      pickBtn.classList.remove("hidden");
      pickBtn.classList.toggle("locked", acLock.locked);
      pickBtn.textContent = `＋ 拾取醫療包 (+${medkitHeal} HP${coinTag} · ${nearMed.dist.toFixed(1)}m)`;
      vrInteractLabels.push("💚 拾取醫療包");
    } else {
      pickBtn.classList.add("hidden");
    }
  }

  // 5) 計算頭手分離準心、動態甩槍散射擴圈並驅動 3D 第一人稱槍口指向
  const chPos = getCrosshairCenter(state, cw, ch, now);
  if (chPos.splitActive) {
    const dMove = Math.hypot((chPos.normX || 0) - lastSplitNormX, (chPos.normY || 0) - lastSplitNormY);
    const moveVel = dMove / safeDt;
    const targetSplitSpread = clamp(moveVel * (chPos.isAiming ? 2.4 : 4.2), 0, chPos.isAiming ? 2.6 : 5.2);
    const curSplit = Number(state.splitAimSpreadDeg || 0);
    const rate = targetSplitSpread > curSplit ? 14 : 7.5;
    state.splitAimSpreadDeg = curSplit + (targetSplitSpread - curSplit) * Math.min(1, safeDt * rate);
    if (state.splitAimSpreadDeg < 0.02) state.splitAimSpreadDeg = 0;
  } else {
    state.splitAimSpreadDeg = Math.max(0, (Number(state.splitAimSpreadDeg || 0)) - safeDt * 12);
  }
  lastSplitNormX = chPos.normX || 0;
  lastSplitNormY = chPos.normY || 0;

  if (scene3dReady) {
    setViewmodelAimOffset(chPos.normX || 0, chPos.normY || 0);
  }

  const wModelId = weapon?.modelId || weapon?.id || "rifle";
  const heldThrow = state.heldThrowable || (state.fragEquipped ? "frag" : null);
  const isLauncherMode = !heldThrow && Boolean(state.rocketEquipped || weapon?.cat === "launcher" || weapon?.ammo === "40mm");
  const curMods = (!heldThrow && !state.rocketEquipped && weapon?.id) ? (state.equippedMods?.[weapon.id] || null) : null;

  // 第一人稱 3D 武器動畫每幀只步進一次（VR 雙眼由 scene3d.js 自動立體渲染；支援機械瞄準舉槍）
  try {
    stepAndDrawWeaponFx({
      ctx, cw: viewW, ch, dt, now,
      weaponId: heldThrow || (state.rocketEquipped ? "rocket" : wModelId),
      rawWeaponId: heldThrow || (state.rocketEquipped ? "rocket" : (weapon?.id || wModelId)),
      reloadType: (!heldThrow && !state.rocketEquipped) ? (weapon?.reloadType || "") : "",
      equippedMods: curMods,
      zoom,
      ironSight: Boolean(state.ironSightActive && !heldThrow && !isLauncherMode),
      reloadingUntil: state.reloadingUntil || 0,
      reloadMs: state.reloadTotalMs || weapon?.reloadMs || 1500,
      reloadStartAt: state.reloadStartAt || 0,
      pumpReloadActive: Boolean(state.pumpReloadActive),
      pumpNextShellAt: state.pumpNextShellAt || 0,
      pumpShellIntervalMs: state.pumpShellIntervalMs || 480,
      equipUntil: state.equipUntil || 0,
      equipMs: state.equipMs || 600,
      actionFx: state.actionFx || null,
      riotActive: state.riotActive,
      hidden: now < state.deadUntil || isSpectating,
      swayMult: state.swayMult || 1,
      leftHand: Boolean(state.leftHand),
    });
  } catch (_) {}

  const { fovH: activeFovH } = getActiveFov(viewW, ch, vrMode);

  // ── 單眼 2D AR 疊層繪製函式（一般模式執行一次；VR 模式左右眼各執行一次） ──
  const drawEyeOverlay = (eyeOffsetX) => {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(eyeOffsetX, 0);
    ctx.beginPath();
    ctx.rect(0, 0, viewW, ch);
    ctx.clip();

    // A) AI 偵測框（含穿著特徵模式之路人過濾標示）
    if (state.aiEnabled && state.aiBoxes?.length) {
      ctx.save();
      state.aiBoxes.forEach((b) => {
        const bx = b.x * viewW;
        const by = b.y * ch;
        const bw = b.w * viewW;
        const bh = b.h * ch;
        if (b._filteredBystander) {
          ctx.strokeStyle = "rgba(148, 163, 184, 0.42)";
          ctx.setLineDash([3, 4]);
          ctx.lineWidth = 1.2;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.setLineDash([]);
          ctx.font = "bold 9.5px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "rgba(203, 213, 225, 0.78)";
          ctx.fillText("路人·已過濾", bx + bw * 0.5, Math.max(14, by - 4));
        } else {
          ctx.strokeStyle = state.aiCrowdWarn ? "rgba(250, 204, 21, 0.35)" : "rgba(46, 242, 184, 0.30)";
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, bw, bh);
        }
      });
      ctx.restore();
    }

    if (state.aiEnabled && state.aiCrowdWarn) {
      ctx.save();
      ctx.font = "bold 10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
      ctx.fillRect(viewW * 0.5 - 108, 92, 216, 20);
      ctx.fillStyle = "#fde047";
      ctx.fillText("⚠️ 現場含路人干擾 · 已收緊 AI 磁吸", viewW * 0.5, 106);
      ctx.restore();
    } else if (state.aiEnabled && isIndoorMode && state.indoorMatchMode === "clothing" && !vrMode) {
      ctx.save();
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
      ctx.fillRect(viewW * 0.5 - 104, 92, 208, 19);
      ctx.fillStyle = "#67e8f9";
      ctx.fillText("👕 室內穿著特徵辨人 · 自動過濾旁人", viewW * 0.5, 105);
      ctx.restore();
    }

    // B) 撤離點光柱
    if (nearExtract) {
      const pEx = projectGeo(state, nearExtract.ex.lat, nearExtract.ex.lng, 0, viewW, ch, zoom, 0);
      if (pEx.visible) {
        const pulse = (Math.sin(now * 0.007) + 1) * 0.5;
        const beamW = clamp((10 / Math.max(nearExtract.dist, 1.5)) * 28, 22, 74);
        ctx.save();
        const grad = ctx.createLinearGradient(pEx.sx, pEx.sy - 140, pEx.sx, pEx.sy + 32);
        grad.addColorStop(0, "rgba(34, 197, 94, 0)");
        grad.addColorStop(0.5, `rgba(34, 197, 94, ${0.26 + pulse * 0.16})`);
        grad.addColorStop(1, "rgba(74, 222, 128, 0.55)");
        ctx.fillStyle = grad;
        ctx.fillRect(pEx.sx - beamW / 2, pEx.sy - 140, beamW, 172);
        ctx.strokeStyle = "#4ade80";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(pEx.sx, pEx.sy + 26, beamW * 0.72, beamW * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.font = "bold 11.5px sans-serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(0,0,0,0.92)";
        ctx.shadowBlur = 4;
        ctx.fillStyle = "#86efac";
        ctx.fillText(`🚪 公園撤離點 (${nearExtract.dist.toFixed(1)}m)`, pEx.sx, pEx.sy - 48);
        ctx.fillStyle = "#dcfce7";
        ctx.fillText(`換點倒數 ${nearExtract.remTxt}`, pEx.sx, pEx.sy - 33);
        ctx.restore();
      }
    }

    // C) 寶箱與 NPC 標籤
    visibleCrates.forEach(({ raw: c, p }) => {
      const effD = Math.max(p.dist, 3.2);
      const sc = clamp(12 / effD, 0.30, 1.05) * Math.min(zoom, 2);
      const cwCrate = p.w || clamp(68 * sc, 26, 94);
      const chCrate = p.h || clamp(68 * sc, 26, 94);
      ctx.save();
      try {
        if (!vehCrates3DActive) {
          drawLootCrate(ctx, c, p.sx - cwCrate / 2, p.sy - chCrate / 2, cwCrate, chCrate, now);
        }
        ctx.font = "bold 10.5px sans-serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(0,0,0,0.92)";
        ctx.shadowBlur = 3;
        ctx.fillStyle = c.isRoadQuestItem ? "#fde047" : (CRATE_RADAR_COLORS[c.tier] || "#fde68a");
        ctx.fillText(c.isRoadQuestItem ? "🎯 任務物資箱" : `📦 T${c.tier || 1} 寶箱`, p.sx, p.sy - chCrate / 2 - 6);
        ctx.fillStyle = "#e2e8f0";
        ctx.fillText(`${p.dist.toFixed(1)}m`, p.sx, p.sy + chCrate / 2 + 12);
      } catch (_) {} finally {
        ctx.restore();
      }
    });

    visibleNpcs.forEach(({ raw: npc, p, interactR }) => {
      const effD = Math.max(p.dist, 3.2);
      const sc = clamp(14 / effD, 0.34, 1.02) * Math.min(zoom, 2);
      const nw = p.w || clamp(78 * sc, 30, 108);
      const nh = p.h || clamp(98 * sc, 38, 130);
      const nx = p.sx - nw / 2;
      const ny = p.sy - nh / 2;
      ctx.save();
      try {
        if (!chars3DActive) {
          const npcDir8 = getEntityViewDir8(state, npc);
          drawFieldNPC(ctx, npc, nx, ny, nw, nh, now, npcDir8);
        }
        ctx.font = "bold 10.5px sans-serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(0,0,0,0.92)";
        ctx.shadowBlur = 3;
        ctx.fillStyle = "#e9d5ff";
        ctx.fillText(`💬 ${npc.name}`, p.sx, ny - 6);
        ctx.fillStyle = p.dist <= interactR ? "#86efac" : "#cbd5e1";
        ctx.fillText(p.dist <= interactR ? `${p.dist.toFixed(1)}m · 可對話` : `${p.dist.toFixed(1)}m`, p.sx, ny + nh + 12);
      } catch (_) {} finally {
        ctx.restore();
      }
    });

    // D) 醫療包標記
    projectedMeds.forEach((p) => {
      const sz = clamp((10 / Math.max(p.dist, 1.5)) * 16, 7, 28);
      ctx.save();
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 1.6;
      ctx.strokeRect(p.sx - sz / 2, p.sy - sz / 2, sz, sz);
      ctx.strokeRect(p.sx - sz / 2 + sz * 0.22, p.sy - sz / 2 - sz * 0.22, sz, sz);
      ctx.fillStyle = "#34d399";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`MED ${Math.round(p.dist)}m`, p.sx, p.sy + sz / 2 + 12);
      ctx.restore();
    });

    // E) 敵軍、載具與真人玩家標籤與血甲條
    projectedTargets.forEach((t) => {
      if (t.dead || !Number.isFinite(t.sx) || !Number.isFinite(t.sy)) return;
      const x = t.sx - t.w / 2;
      const y = t.sy - t.h / 2;

      ctx.save();
      try {
        if (t.isVehicle) {
          const veh = t.raw;
          const isHeli = Boolean(veh.isHeli || veh.kind === "heli");
          const isHumvee = Boolean(veh.isHumvee || veh.kind === "humvee" || veh.kind === "pickup");
          const isCharging = Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
          if (!vehCrates3DActive) {
            ctx.save();
            try {
              drawArmoredVehicle(ctx, veh, x, y, t.w, t.h, now, state.lat, state.lng);
            } catch (_) {
              ctx.fillStyle = isHumvee ? "rgba(234, 179, 8, 0.72)" : "rgba(249, 115, 22, 0.72)";
              ctx.fillRect(x, y, t.w, t.h);
            } finally {
              ctx.restore();
            }
          }

          const bw = Math.max(46, t.w * 0.85);
          const barY = y - 10;
          ctx.fillStyle = "rgba(0,0,0,0.78)";
          ctx.fillRect(t.sx - bw / 2, barY, bw, 5.5);
          ctx.fillStyle = isCharging ? "#fde047" : (isHeli ? "#38bdf8" : (isHumvee ? "#eab308" : "#f97316"));
          ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(veh.hp / Math.max(1, veh.maxHp || 1), 0, 1), 5.5);
          if ((veh.maxArmor || 0) > 0) {
            ctx.fillStyle = "#38bdf8";
            ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp((veh.armor || 0) / veh.maxArmor, 0, 1), 3.5);
          }

          ctx.font = "bold 10.5px sans-serif";
          ctx.textAlign = "center";
          ctx.shadowColor = "rgba(0,0,0,0.92)";
          ctx.shadowBlur = 3;
          ctx.fillStyle = isCharging ? "#fde047" : (isHeli ? "#bae6fd" : (isHumvee ? "#fef08a" : "#fed7aa"));
          const tierTag = veh.tier ? `[T${veh.tier}] ` : "";
          const vIcon = isHeli ? "🚁" : (veh.kind === "pickup" ? "🛻" : (veh.kind === "ugv" ? "🤖" : (isHumvee ? "🚙" : "🚜")));
          ctx.fillText(`${vIcon} ${tierTag}${veh.name || "裝甲載具"}${isCharging ? " ⚡蓄力!" : ""}`, t.sx, barY - ((veh.maxArmor || 0) > 0 ? 8 : 4));
          ctx.fillStyle = "#e2e8f0";
          ctx.fillText(`${Math.round(t.dist)}m · HP ${Math.round(veh.hp)}`, t.sx, y + t.h + 12);
          return;
        }

        if (t.isMob) {
          const mob = t.raw;
          const isStunned = now < (mob.stunUntil || 0);
          const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
          const isDashing = now < (mob.dashUntil || 0);
          const isEnraged = Boolean(mob.enraged || (mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35));
          const timeToAtk = (mob.nextAttackAt && mob.nextAttackAt > now) ? (mob.nextAttackAt - now) : Infinity;
          const isAiming = !isStunned && (
            (mob.kind === "sniper" && timeToAtk < 1200)
            || (["shooter", "grunt", "heavy_mg", "juggernaut", "flamer", "jammer", "berserker", "drone", "commando", "stealth", "wardog"].includes(mob.kind) && timeToAtk < 850)
          );
          const isThrowing = !isStunned && mob.kind === "grenadier" && timeToAtk < 950;
          const isHealing = !isStunned && mob.kind === "medic" && now < (mob.healFxUntil || 0);

          if (!chars3DActive) {
            const viewDir8 = getEntityViewDir8(state, mob);
            ctx.save();
            try {
              drawPixelMob(ctx, mob, x, y, t.w, t.h, now, viewDir8);
            } catch (_) {
              ctx.fillStyle = "rgba(239, 68, 68, 0.72)";
              ctx.fillRect(x + t.w * 0.2, y + t.h * 0.1, t.w * 0.6, t.h * 0.85);
              ctx.strokeStyle = "#fef08a";
              ctx.lineWidth = 2;
              ctx.strokeRect(x, y, t.w, t.h);
            } finally {
              ctx.restore();
            }
          }

          const bw = Math.max(34, t.w);
          const barY = isStunned ? y - 16 : y - 9;
          ctx.fillStyle = "rgba(0,0,0,0.75)";
          ctx.fillRect(t.sx - bw / 2, barY, bw, 5);
          ctx.fillStyle = isEnraged ? "#ef4444" : (mob.isBoss ? "#f59e0b" : (mob.isRoadQuestMob ? "#fde047" : "#e2e8f0"));
          ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(mob.hp / Math.max(1, mob.maxHp), 0, 1), 5);
          if (mob.maxArmor > 0) {
            ctx.fillStyle = PARTY_COLORS.shield;
            ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp(mob.armor / mob.maxArmor, 0, 1), 3.5);
          }

          ctx.font = "bold 10px sans-serif";
          ctx.textAlign = "center";
          ctx.shadowColor = "rgba(0,0,0,0.92)";
          ctx.shadowBlur = 3;
          ctx.fillStyle = mob.isRoadQuestMob
            ? "#fde047"
            : (isCharging ? "#fde047"
              : (isStunned ? "#93c5fd"
                : (isEnraged ? "#fca5a5"
                  : (isThrowing ? "#fb923c"
                    : (mob.kind === "jammer" ? "#67e8f9"
                      : (mob.kind === "flamer" || mob.kind === "bomber" ? "#fdba74"
                        : (isAiming ? "#fde047"
                          : (isHealing ? "#4ade80" : "#ffffff"))))))));
          const stateTag = isCharging
            ? " ⚡蓄力中!"
            : (isStunned ? " 💫暈眩"
              : (isEnraged ? " 🔥狂暴"
                : (isThrowing ? " 💣擲彈!"
                  : (mob.kind === "flamer" && isAiming ? " 🔥噴火!"
                    : (mob.kind === "jammer" ? " 📡干擾"
                      : (mob.kind === "drone" ? " 🛸浮空"
                        : (mob.kind === "fpv_drone" ? " 💥自爆機"
                          : (mob.kind === "bomber" ? " 💣爆衝"
                            : (mob.kind === "wardog" ? " 🐕戰犬"
                              : (mob.kind === "stealth" ? " 👻迷彩"
                                : (isAiming ? " 🎯瞄準"
                                  : (isHealing ? " ⛑️治療"
                                    : (isDashing ? " 💨突進" : "")))))))))))));
          const tierLabel = mob.tier ? `[T${mob.tier}] ` : "";
          const questPrefix = mob.isRoadQuestMob ? "🎯任務·" : (mob.isSkirmishMob ? "⚡遭遇·" : "⬛ ");
          ctx.fillText(`${questPrefix}${tierLabel}${mob.name}${stateTag}`, t.sx, barY - (mob.maxArmor > 0 ? 8 : 4));
          ctx.fillStyle = "#e2e8f0";
          ctx.fillText(`${Math.round(t.dist)}m · HP ${mob.hp}`, t.sx, y + t.h + 12);
          return;
        }

        if (t.wallBlocked) {
          ctx.globalAlpha = 0.55;
          ctx.strokeStyle = "#94a3b8";
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(x, y, t.w, t.h);
          ctx.setLineDash([]);
          ctx.font = "bold 10px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#cbd5e1";
          ctx.fillText(`🧱 ${t.raw.codename || "敵人"} · 牆後遮蔽`, t.sx, y - 6);
          ctx.fillStyle = "#94a3b8";
          ctx.fillText(`${Math.round(t.dist)}m · 不可射擊`, t.sx, y + t.h + 12);
          return;
        }

        const hasShield = Boolean(t.raw.shieldOn || t.raw.npcSafe || (t.raw.riotActive && (t.raw.riotHp || 0) > 0));
        const hasArmor = (t.raw.armorHp || 0) > 0;
        const hasHelmet = (t.raw.helmetHp || 0) > 0;
        const isPlayerFiring = !t.isTest && (now < (t.raw.localFireUntil || 0) || (t.raw.lastFireAt && (now - t.raw.lastFireAt) < 750));

        if (t.isTest) {
          if (!chars3DActive) {
            const mockMob = {
              id: t.raw.id || "test_dummy",
              kind: (t.raw.riotActive && (t.raw.riotHp || 0) > 0) ? "shield" : (t.raw.kind || "grunt"),
              name: t.raw.codename || "測試標靶",
              hp: t.raw.hp ?? 100,
              maxHp: t.raw.maxHp ?? 100,
              armor: t.raw.riotActive ? (t.raw.riotHp || 0) : (t.raw.armorHp || 0),
              maxArmor: t.raw.riotActive ? 180 : 200,
              isBoss: false,
            };
            drawPixelMob(ctx, mockMob, x, y, t.w, t.h, now, "front");
          }
          ctx.strokeStyle = "rgba(250, 204, 21, 0.35)";
          ctx.lineWidth = 1;
          const headY = y + t.h * 0.26;
          const legY = y + t.h * 0.68;
          ctx.beginPath();
          ctx.moveTo(x + 2, headY); ctx.lineTo(x + 9, headY);
          ctx.moveTo(x + t.w - 9, headY); ctx.lineTo(x + t.w - 2, headY);
          ctx.moveTo(x + 2, legY); ctx.lineTo(x + 9, legY);
          ctx.moveTo(x + t.w - 9, legY); ctx.lineTo(x + t.w - 2, legY);
          ctx.stroke();
        } else if (!chars3DActive) {
          const pDir8 = getEntityViewDir8(state, t.raw);
          drawPlayerAvatar(ctx, t.raw, x, y, t.w, t.h, now, pDir8, t.isAlly);
        }

        if (!t.isTest && t.raw.localFireTracerAt && (now - t.raw.localFireTracerAt) < 180) {
          const elapsed = now - t.raw.localFireTracerAt;
          const pFly = clamp(elapsed / 120, 0, 1);
          const alpha = clamp(1 - elapsed / 180, 0, 1);
          const mx = t.sx;
          const my = y + t.h * 0.36;
          const endX = viewW * 0.5 + (t.sx - viewW * 0.5) * 0.12;
          const endY = ch * 0.88;
          const t0 = Math.max(0, pFly - 0.28);
          ctx.save();
          ctx.globalAlpha = alpha * 0.85;
          ctx.strokeStyle = t.isAlly ? "#7dd3fc" : "#fde047";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(mx + (endX - mx) * t0, my + (endY - my) * t0);
          ctx.lineTo(mx + (endX - mx) * pFly, my + (endY - my) * pFly);
          ctx.stroke();
          if (elapsed < 75) {
            ctx.fillStyle = "#fb923c";
            ctx.beginPath();
            ctx.arc(mx, my, clamp(t.w * 0.14, 3.5, 11), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        const col = t.isAlly
          ? PARTY_COLORS.ally
          : (hasShield ? PARTY_COLORS.shield : (t.aiSnapped ? "#2ef2b8" : PARTY_COLORS.enemy));
        const cLen = Math.max(4, Math.min(14, t.w * 0.28));
        ctx.strokeStyle = col;
        ctx.lineWidth = (t.aiSnapped || (!t.isAlly && adrAOn) || t.isAlly) ? 2.2 : 1.6;
        ctx.beginPath();
        ctx.moveTo(x, y + cLen); ctx.lineTo(x, y); ctx.lineTo(x + cLen, y);
        ctx.moveTo(x + t.w - cLen, y); ctx.lineTo(x + t.w, y); ctx.lineTo(x + t.w, y + cLen);
        ctx.moveTo(x, y + t.h - cLen); ctx.lineTo(x, y + t.h); ctx.lineTo(x + cLen, y + t.h);
        ctx.moveTo(x + t.w - cLen, y + t.h); ctx.lineTo(x + t.w, y + t.h); ctx.lineTo(x + t.w, y + t.h - cLen);
        ctx.stroke();

        if (t.isAlly && hasShield) {
          ctx.strokeStyle = PARTY_COLORS.shield;
          ctx.lineWidth = 1.4;
          ctx.setLineDash([4, 3]);
          ctx.strokeRect(x - 3, y - 3, t.w + 6, t.h + 6);
          ctx.setLineDash([]);
        } else if (t.aiSnapped) {
          ctx.strokeStyle = t.isAlly ? PARTY_COLORS.ally : "#2ef2b8";
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(x - 2, y - 2, t.w + 4, t.h + 4);
          ctx.setLineDash([]);
        }

        const bw = Math.max(26, t.w);
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(t.sx - bw / 2, y - 7, bw, 4);
        ctx.fillStyle = t.isAlly ? PARTY_COLORS.ally : PARTY_COLORS.enemy;
        ctx.fillRect(t.sx - bw / 2, y - 7, bw * clamp((t.raw.hp ?? 100) / 100, 0, 1), 4);

        let topBarY = y - 11;
        if (hasArmor) {
          ctx.fillStyle = "#38bdf8";
          ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp((t.raw.armorHp || 0) / 200, 0, 1), 3);
          topBarY -= 4;
        }
        if (t.raw.riotActive && (t.raw.riotHp || 0) > 0) {
          ctx.fillStyle = PARTY_COLORS.shield;
          ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp(t.raw.riotHp / riotMaxHp, 0, 1), 3);
          topBarY -= 4;
        }

        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = isPlayerFiring ? "#fde047" : (t.isAlly ? "#e0f2fe" : "#fff");
        const prefix = t.isAlly ? "[隊] " : (t.raw.inExtraction ? "🌲 " : (t.aiSnapped ? (t.clothingMatchPct > 0 ? "👕 " : "🤖 ") : ""));
        const floorTag = isIndoorMode ? ` [${t.raw.floor || 1}F]` : (Math.abs(t.elevDiffM || 0) >= 2 ? ` [⛰️${t.elevDiffM > 0 ? "+" : ""}${Math.round(t.elevDiffM)}m]` : "");
        const shMark = t.raw.npcSafe ? " 💬任務保護" : (hasShield ? " 🛡️" : "");
        const helmMark = hasHelmet ? " 🪖" : "";
        const coverMark = t.isAlly && t.raw.inCover && !t.raw.peeking ? " 🧱" : "";
        const peekMark = t.raw.peeking ? " 👀" : "";
        const fireMark = isPlayerFiring ? " 🔥開火" : "";
        ctx.fillText(`${prefix}${t.raw.codename || (t.isAlly ? "隊友" : "敵人")}${floorTag}${helmMark}${shMark}${coverMark}${peekMark}${fireMark}`, t.sx, topBarY - 2);
        const distLabel = t.aiSnapped && t.aiDistM
          ? `${t.aiDistM.toFixed(1)}m · ${t.clothingMatchPct > 0 ? `穿著 ${t.clothingMatchPct}%` : "AI鎖定"}`
          : `${Math.round(t.dist)}m${!t.isTest && (t.raw.accuracy || 0) >= 18 ? ` (±${Math.round(t.raw.accuracy)}m)` : ""}`;
        ctx.fillStyle = col;
        ctx.fillText(distLabel, t.sx, y + t.h + 12);
      } catch (_) {} finally {
        ctx.restore();
      }
    });

    // F) 飛行投擲物、火箭、爆炸、煙霧與「自然短曳光」彈道
    ctx.save();
    try {
      state.flyingGrenades.forEach((g) => {
        const prog = clamp((now - g.startMs) / Math.max(1, g.detonateAt - g.startMs), 0, 1);
        const startZ = -0.12;
        const endZ = GROUND_FLOOR_OFFSET;
        const throwPitch = typeof g.pitch === "number" ? g.pitch : 0;
        const arcPeak = clamp(0.55 + (throwPitch / 35) * 0.95, 0.14, 1.85);
        const curZ = startZ + (endZ - startZ) * prog + Math.sin(prog * Math.PI) * arcPeak;

        const pCur = projectGeo(state, g.fromLat + (g.lat - g.fromLat) * prog, g.fromLng + (g.lng - g.fromLng) * prog, curZ, viewW, ch, zoom, 0);
        const pEnd = projectGeo(state, g.lat, g.lng, endZ, viewW, ch, zoom, 0);
        const gCol = g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#cbd5e1");
        const gIcon = g.type === "flash" ? "⚡" : (g.type === "frag" ? "💣" : "💨");
        if (pEnd.visible) {
          ctx.save();
          ctx.strokeStyle = gCol;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(pEnd.sx, pEnd.sy, g.type === "frag" ? 20 : 16, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          ctx.fillStyle = gCol;
          ctx.font = "bold 11px sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(`${gIcon} ${((g.detonateAt - now) / 1000).toFixed(1)}s`, pEnd.sx, pEnd.sy - 20);
        }
        if (pCur.visible) {
          ctx.fillStyle = gCol;
          ctx.beginPath();
          ctx.arc(pCur.sx, pCur.sy, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      state.flyingRockets.forEach((rk) => {
        const prog = clamp((now - rk.startMs) / Math.max(1, rk.detonateAt - rk.startMs), 0, 1);
        const tp = Math.max(0, prog - 0.14);
        const pCur = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * prog, rk.fromLng + (rk.lng - rk.fromLng) * prog, Math.sin(prog * Math.PI) * 0.9, viewW, ch, zoom, 0);
        const pTail = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * tp, rk.fromLng + (rk.lng - rk.fromLng) * tp, Math.sin(tp * Math.PI) * 0.9, viewW, ch, zoom, 0);
        if (pCur.visible) {
          ctx.save();
          ctx.strokeStyle = "rgba(251, 146, 60, 0.85)";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(pTail.sx, pTail.sy);
          ctx.lineTo(pCur.sx, pCur.sy);
          ctx.stroke();
          ctx.fillStyle = "#fff7ed";
          ctx.beginPath();
          ctx.arc(pCur.sx, pCur.sy, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      });

      state.explosions.forEach((ex) => {
        const prog = clamp((now - ex.startMs) / Math.max(1, ex.endMs - ex.startMs), 0, 1);
        const p = projectGeo(state, ex.lat, ex.lng, GROUND_FLOOR_OFFSET * 0.6, viewW, ch, zoom, 0);
        if (!p.visible && p.dist > rocketBlastM) return;
        const cxEx = p.dist < 2 ? viewW / 2 : p.sx;
        const cyEx = p.dist < 2 ? ch / 2 : p.sy;
        const maxR = clamp((24 / Math.max(p.dist, 2)) * 85, 36, 220);
        ctx.save();
        ctx.globalAlpha = 1 - prog;
        ctx.fillStyle = "rgba(251, 146, 60, 0.55)";
        ctx.beginPath();
        ctx.arc(cxEx, cyEx, maxR * prog, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fef08a";
        ctx.lineWidth = 4 * (1 - prog);
        ctx.stroke();
        ctx.restore();
      });

      state.smokes.forEach((s) => {
        const p = projectGeo(state, s.lat, s.lng, GROUND_FLOOR_OFFSET * 0.5, viewW, ch, zoom, 0);
        if (!p.visible || p.dist > 80) return;
        const rad = clamp((14 / Math.max(p.dist, 2)) * 90, 24, 150);
        ctx.fillStyle = "rgba(180, 192, 198, 0.88)";
        for (let i = -2; i <= 2; i++) {
          ctx.fillRect(p.sx + i * rad * 0.25 - rad * 0.25, p.sy - rad * 0.45 + (i % 2) * 10, rad * 0.5, rad * 0.85);
        }
      });

      state.tracers.forEach((tr) => {
        const totalDur = tr.label ? 240 : 180;
        const remain = Math.max(0, tr.endMs - now);
        const age = clamp(1 - remain / totalDur, 0, 1);

        ctx.save();
        if (age < 0.46) {
          const flyT = clamp(age / 0.32, 0, 1);
          const headT = 0.16 + flyT * 0.84;
          const tailT = Math.max(0.10, headT - 0.24);
          const sx = tr.x1 + (tr.x2 - tr.x1) * tailT;
          const sy = tr.y1 + (tr.y2 - tr.y1) * tailT;
          const ex = tr.x1 + (tr.x2 - tr.x1) * headT;
          const ey = tr.y1 + (tr.y2 - tr.y1) * headT;

          const grad = ctx.createLinearGradient(sx, sy, ex, ey);
          grad.addColorStop(0, "rgba(255, 255, 255, 0)");
          grad.addColorStop(0.55, tr.color);
          grad.addColorStop(1, "#ffffff");
          ctx.globalAlpha = clamp((0.46 - age) / 0.30, 0, 0.92);
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.8;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }

        if (age >= 0.16 && age < 0.72) {
          const sparkA = clamp(1 - (age - 0.16) / 0.56, 0, 1);
          const spR = 2.5 + (age - 0.16) * 14;
          ctx.globalAlpha = sparkA * 0.92;
          ctx.fillStyle = tr.color;
          ctx.beginPath();
          ctx.arc(tr.x2, tr.y2, 2.6 * sparkA + 1, 0, Math.PI * 2);
          ctx.fill();
          if (tr.label) {
            ctx.strokeStyle = "#fef08a";
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(tr.x2 - spR, tr.y2 - spR * 0.5); ctx.lineTo(tr.x2 + spR, tr.y2 + spR * 0.5);
            ctx.moveTo(tr.x2 + spR * 0.7, tr.y2 - spR * 0.8); ctx.lineTo(tr.x2 - spR * 0.7, tr.y2 + spR * 0.8);
            ctx.stroke();
          }
        }

        if (tr.label) {
          ctx.globalAlpha = clamp(remain / 170, 0, 1);
          ctx.font = "bold 11.5px sans-serif";
          ctx.textAlign = "center";
          ctx.shadowColor = "rgba(0, 0, 0, 0.9)";
          ctx.shadowBlur = 3;
          ctx.fillStyle = tr.color;
          ctx.fillText(tr.label, tr.x2, tr.y2 - 8 - age * 14);
        }
        ctx.restore();
      });
    } catch (_) {} finally {
      ctx.restore();
    }

    // G) 頭手分離僅保留腰射時的頭部中心微小參考點（開瞄準時自動隱藏避免干擾覘孔）
    if (chPos.splitActive && !chPos.isAiming) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.42)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(chPos.baseCx, chPos.baseCy, 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // H) 準心、中空景深覘孔、投擲／榴彈爆圈與彈藥讀數
    ctx.save();
    try {
      if (heldThrow) {
        const meta = THROW_META[heldThrow] || THROW_META.frag;
        const aimDist = clamp(state.throwPreviewDist ?? calcPitchThrowDist(state.pitch), 2, 30);
        const lockedLabel = state.throwLockedName || "";
        const danger = heldThrow === "frag" && aimDist <= FRAG_BLAST_M;
        const col = danger ? "#ff4d5e" : meta.color;
        const ringR = clamp((meta.blastM / Math.max(aimDist, 6)) * 78, 16, 74);

        ctx.strokeStyle = col;
        ctx.fillStyle = danger ? "rgba(255,77,94,0.14)" : "rgba(56,189,248,0.10)";
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(chPos.x, chPos.y, ringR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.moveTo(chPos.x - 11, chPos.y); ctx.lineTo(chPos.x - 3, chPos.y);
        ctx.moveTo(chPos.x + 3, chPos.y); ctx.lineTo(chPos.x + 11, chPos.y);
        ctx.moveTo(chPos.x, chPos.y - 11); ctx.lineTo(chPos.x, chPos.y - 3);
        ctx.moveTo(chPos.x, chPos.y + 3); ctx.lineTo(chPos.x, chPos.y + 11);
        ctx.stroke();

        ctx.font = "bold 11.5px sans-serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(0,0,0,0.9)";
        ctx.shadowBlur = 4;
        ctx.fillStyle = col;
        const estSelfDmg = danger ? calcRocketDamage(aimDist, FRAG_BLAST_M, 95, 35) : 0;
        const subTxt = danger
          ? `⚠️ 過近 ${aimDist}m · 預估自傷 -${estSelfDmg} HP`
          : (lockedLabel
            ? `🎯 鎖定 ${lockedLabel} · ${aimDist}m（${heldThrow === "flash" ? "前方2m" : "方圓1m"}）`
            : `${meta.icon} ${meta.name} · 仰角預估 ${aimDist}m（按射擊投出）`);
        ctx.fillText(subTxt, chPos.x, chPos.y + ringR + 18);
      } else if (isLauncherMode) {
        const lMeta = getLauncherRangeMeta(weapon);
        const aimDist = clamp(state.launcherPreviewDist ?? state.rocketDist ?? calcPitchLauncherDist(state.pitch, weapon), lMeta.minDist, lMeta.maxDist);
        const blastM = lMeta.blastM;
        const lockedLabel = state.launcherLockedName || "";
        const danger = aimDist <= blastM;
        const col = danger ? "#ff4d5e" : (lockedLabel ? "#fde047" : "#fb923c");
        const ringR = clamp((blastM / Math.max(aimDist, 8)) * 92, 18, 86);

        ctx.strokeStyle = col;
        ctx.fillStyle = danger ? "rgba(255,77,94,0.14)" : (lockedLabel ? "rgba(253,224,71,0.12)" : "rgba(251,146,60,0.12)");
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(chPos.x, chPos.y, ringR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(chPos.x - 14, chPos.y); ctx.lineTo(chPos.x - 4, chPos.y);
        ctx.moveTo(chPos.x + 4, chPos.y); ctx.lineTo(chPos.x + 14, chPos.y);
        ctx.moveTo(chPos.x, chPos.y - 14); ctx.lineTo(chPos.x, chPos.y - 4);
        ctx.moveTo(chPos.x, chPos.y + 4); ctx.lineTo(chPos.x, chPos.y + 14);
        ctx.stroke();

        ctx.font = "bold 11.5px sans-serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(0,0,0,0.9)";
        ctx.shadowBlur = 4;
        ctx.fillStyle = col;
        const estSelfDmg = danger ? calcRocketDamage(aimDist, blastM, 90, 35) : 0;
        const subTxt = danger
          ? `⚠️ 過近 ${aimDist}m · 預估誤傷自己 -${estSelfDmg} HP`
          : (lockedLabel
            ? `🎯 鎖定 ${lockedLabel} · ${aimDist}m（爆傷 ${blastM}m）`
            : `${lMeta.icon} ${lMeta.label} · 仰角預估 ${aimDist}m（${lMeta.minDist}~${lMeta.maxDist}m）`);
        ctx.fillText(subTxt, chPos.x, chPos.y + ringR + 18);

        const curAmmo = state.ammo[state.weaponIdx] ?? 0;
        const reserveAmmo = state.devTestMode
          ? "∞"
          : (lMeta.isGrenadeLauncher ? (state.ammoReserve?.["40mm"] ?? 0) : (state.rockets ?? 0));
        const isReloading = (state.reloadingUntil || 0) > now;
        const isShellReloading = Boolean(state.pumpReloadActive && isReloading);
        const ammoText = isShellReloading
          ? (curAmmo > 0 ? `裝彈 ${curAmmo}/${weapon?.mag || 6}（可開火）` : `裝彈 ${curAmmo}/${weapon?.mag || 6}`)
          : (isReloading
            ? `裝填 ${((state.reloadingUntil - now) / 1000).toFixed(1)}s`
            : `${curAmmo}/${reserveAmmo}`);
        ctx.font = isReloading ? "800 13px ui-monospace, SFMono-Regular, monospace" : "800 17px ui-monospace, SFMono-Regular, monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
        ctx.strokeText(ammoText, chPos.x - 28, chPos.y + 26);
        ctx.fillStyle = isShellReloading ? "#fde047" : (isReloading ? "#facc15" : (curAmmo === 0 ? "#ff4d5e" : "#fed7aa"));
        ctx.fillText(ammoText, chPos.x - 28, chPos.y + 26);
      } else {
        const curAmmo = state.ammo[state.weaponIdx] ?? 0;
        const reserveAmmo = state.devTestMode
          ? "∞"
          : (state.ammoReserve && weapon?.ammo ? state.ammoReserve[weapon.ammo] : null);
        const isReloading = (state.reloadingUntil || 0) > now;
        const isEquipping = (state.equipUntil || 0) > now;
        const isActioning = (state.actionFx?.endAt || 0) > now;
        const isPumpReloading = Boolean(state.pumpReloadActive && isReloading);
        const isIron = Boolean(state.ironSightActive);
        const showAperture = isIron && !isReloading && !isEquipping && !isActioning && !state.riotActive;

        if (showAperture) {
          drawIronSightAperture(ctx, chPos.x, chPos.y, weapon, state, now, viewW, ch);
        } else {
          const adrC = getActiveAdrenaline(state, now) === "adrC";
          const effSpread = calcEffectiveSpreadDeg(state, weapon, zoom, now);
          const spreadPx = clamp(effSpread * (viewW / (activeFovH / zoom)), 8, Math.min(viewW, ch) * 0.44);
          const isLowHpShake = chPos.jitterPx > 0;
          const crossCol = isLowHpShake ? "#fca5a5" : (adrC ? "#60a5fa" : "#2ef2b8");

          ctx.save();
          ctx.strokeStyle = isLowHpShake
            ? "rgba(248, 113, 113, 0.58)"
            : (adrC ? "rgba(96, 165, 250, 0.55)" : "rgba(46, 242, 184, 0.5)");
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(chPos.x, chPos.y, spreadPx, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.strokeStyle = crossCol;
          ctx.lineWidth = 2;
          const g = Math.min(spreadPx * 0.55, 42);
          ctx.beginPath();
          ctx.moveTo(chPos.x - g - 8, chPos.y); ctx.lineTo(chPos.x - g, chPos.y);
          ctx.moveTo(chPos.x + g, chPos.y); ctx.lineTo(chPos.x + g + 8, chPos.y);
          ctx.moveTo(chPos.x, chPos.y - g - 8); ctx.lineTo(chPos.x, chPos.y - g);
          ctx.moveTo(chPos.x, chPos.y + g); ctx.lineTo(chPos.x, chPos.y + g + 8);
          ctx.stroke();
          ctx.fillStyle = isLowHpShake ? "#ef4444" : crossCol;
          ctx.beginPath();
          ctx.arc(chPos.x, chPos.y, 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        let ammoText = reserveAmmo !== null ? `${curAmmo}/${reserveAmmo}` : String(curAmmo);
        let ammoCol = curAmmo === 0 ? "#ff4d5e" : "#e8f5f2";
        let smallFont = false;

        if (isActioning) {
          ammoText = state.actionFx.type === "plate" ? "🛡️ 換板中" : "💉 注射中";
          ammoCol = "#38bdf8";
          smallFont = true;
        } else if (isEquipping) {
          ammoText = `切槍 ${((state.equipUntil - now) / 1000).toFixed(1)}s`;
          ammoCol = "#7dd3fc";
          smallFont = true;
        } else if (isPumpReloading) {
          ammoText = curAmmo > 0 ? `裝彈 ${curAmmo}/${weapon?.mag || 6}（可開火）` : `裝彈 ${curAmmo}/${weapon?.mag || 6}`;
          ammoCol = "#fde047";
          smallFont = true;
        } else if (isReloading) {
          ammoText = `換彈 ${((state.reloadingUntil - now) / 1000).toFixed(1)}s`;
          ammoCol = "#facc15";
          smallFont = true;
        }

        ctx.font = smallFont ? "800 13px ui-monospace, SFMono-Regular, monospace" : "800 18px ui-monospace, SFMono-Regular, monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
        ctx.shadowBlur = 4;
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
        ctx.strokeText(ammoText, chPos.x - 28, chPos.y + 26);
        ctx.fillStyle = ammoCol;
        ctx.fillText(ammoText, chPos.x - 28, chPos.y + 26);
      }
    } catch (_) {} finally {
      ctx.restore();
    }

    // I) VR 雙眼專屬 HUD：左上角圓形雷達＋左下角血甲與隊友名冊（左手模式自動鏡像至右上／右下）＋互動提示
    if (vrMode) {
      const isLeftHand = Boolean(state.leftHand);
      const rRad = clamp(Math.round(Math.min(viewW, ch) * 0.115), 27, 40);
      const rPad = Math.max(10, Math.round(viewW * 0.04));
      const rCx = isLeftHand ? (viewW - rPad - rRad) : (rPad + rRad);
      const rCy = 12 + rRad;

      renderRadarToContext(ctx, rCx, rCy, rRad, state, now, rocketBlastM, sitesList, weapon, true);

      // 雷達下方方位度數膠囊
      ctx.save();
      ctx.font = "bold 8.5px ui-monospace, SFMono-Regular, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const hdgTxt = `${String(Math.round(state.heading || 0)).padStart(3, "0")}°${chPos.splitActive ? " · 🎯" : ""}`;
      const pillW = Math.max(46, ctx.measureText(hdgTxt).width + 10);
      ctx.fillStyle = "rgba(7, 13, 24, 0.78)";
      ctx.fillRect(rCx - pillW / 2, rCy + rRad + 3, pillW, 13);
      ctx.strokeStyle = "rgba(46, 242, 184, 0.45)";
      ctx.lineWidth = 1;
      ctx.strokeRect(rCx - pillW / 2, rCy + rRad + 3, pillW, 13);
      ctx.fillStyle = "#a7f3d0";
      ctx.fillText(hdgTxt, rCx, rCy + rRad + 9.5);
      ctx.restore();

      // 左下角（或左手模式右下角）自身血甲條與隊友名冊
      drawVrVitalsAndParty(ctx, viewW, ch, state, now);

      // VR 底部中央精簡互動提示（多目標時自動標示數量，按手把 A 鍵開啟選擇清單）
      if (vrInteractLabels.length > 0) {
        ctx.save();
        const hintTxt = vrInteractLabels.length > 1
          ? `🎮 [A] 選擇互動 (${vrInteractLabels.length})`
          : `🎮 [A] ${vrInteractLabels[0].slice(0, 14)}`;
        ctx.font = "bold 9.5px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const tw = Math.min(viewW - 24, ctx.measureText(hintTxt).width + 16);
        const bx = viewW * 0.5 - tw * 0.5;
        const by = ch - 26;
        ctx.fillStyle = "rgba(14, 24, 42, 0.86)";
        ctx.fillRect(bx, by, tw, 18);
        ctx.strokeStyle = "rgba(250, 204, 21, 0.75)";
        ctx.lineWidth = 1.2;
        ctx.strokeRect(bx, by, tw, 18);
        ctx.fillStyle = "#fde047";
        ctx.fillText(hintTxt, viewW * 0.5, by + 9);
        ctx.restore();
      }
    }

    ctx.restore();
  };

  if (vrMode) {
    drawEyeOverlay(0);
    drawEyeOverlay(viewW);
    // 雙眼中央分隔線
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = "rgba(2, 6, 23, 0.92)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(viewW, 0);
    ctx.lineTo(viewW, ch);
    ctx.stroke();
    ctx.restore();
  } else {
    drawEyeOverlay(0);
  }
}
