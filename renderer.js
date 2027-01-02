// ==========================================================
// GLOBAL AR HUNT V12 - AR 渲染、全 9 類真 3D 機瞄、喪屍毒霧／防毒面具疊層、樓道±1層視覺鎖定、像素圖示與去卡頓優化 (renderer.js)
// 1. 全版本對齊 V11.5，全面以像素圖示 (pxIconHtml / pxIconCanvas) 取代 Emoji，DOM 按鈕附帶髒檢查防 60FPS 重建
// 2. WebGL 3D 啟用時關閉假 2D 黑色機瞄圓筒 (drawIronSightAperture 僅留 2D 備援)，全面由全 9 類真 3D 槍械機瞄對齊＋微綠準星點呈現
// 3. 每眼獨立渲染喪屍感染區毒霧與防毒面具護目鏡疊層 (drawGasMaskOverlay，VR 雙眼同步)，準心圓同步反映防毒面具散佈 +20% 並透傳 adsSpeedMult
// 4. 串接 ai_matcher.js V11.5 樓道／近距 ≤18m ±1 層視覺鎖定 (CROSS_FLOOR_VISUAL_MAX_M / crossFloorVisualLock)，同時維持非視線跨層嚴格隱藏
// 5. 完整保留自訂對戰房位面隔離、FFA/TDM 陣營標記、15m 近距 PvP 貼合、喪屍母巢 3 階段、彈道下墜密位線與同幀投影快取
// ==========================================================
import { $, clamp, normDeg, toRad, toDeg, distMeters, bearingDeg, diffDeg, offsetLatLng, escHtml } from "./utils.js?v=12.0";
import { PARTY_COLORS, isAllyPlayer } from "./party.js?v=12.0";
import {
  EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_LOOT_M,
  INTERACT_RANGE_NPC_M, INTERACT_RANGE_CRATE_M, INTERACT_RANGE_EXTRACT_M,
  FIXED_NEST_UNLOCK_KILLS, NEST_PHASE_META,
  getAllDungeonSites, getSiteVariant, canJoinActiveSlot, getV9SceneEntities,
  getDistanceToLargeParkBoundary, getActiveExtractionPoint,
  isPlayerInRandomZombieRange,
} from "./dungeon.js?v=12.0";
import { getMedalMeta } from "./missions.js?v=12.0";
import {
  drawPixelMob, drawArmoredVehicle, drawFieldNPC, drawLootCrate,
  drawPlayerAvatar, resolveViewDir8,
} from "./sprites.js?v=12.0";
import { MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, ensureDailyReset, getActiveAdrenaline } from "./shop.js?v=12.0";
import { drawGasMaskOverlay } from "./action_fx.js?v=12.0";
import { stepAndDrawWeaponFx } from "./weapons_fx.js?v=12.0";
import {
  initScene3D, isScene3DReady, syncWorldCamera,
  geoToWorldPos, projectWorldPointToScreen, setVrRenderOptions, setViewmodelAimOffset,
} from "./scene3d.js?v=12.0";
import { syncCharacters3D } from "./characters_3d.js?v=12.0";
import { syncVehiclesAndCrates3D } from "./vehicles_crates_3d.js?v=12.0";
import { syncProjectilesAndWar3D, getLauncherBallisticProfile } from "./projectiles_3d.js?v=12.0";
import { getActiveGuildWar, isGuildWarActive, getGuildWarBeacons } from "./guild_war.js?v=12.0";
import { syncPcVirtualWorld3D, isLineOfSightBlockedByBuilding3D, isPointInsidePcBuilding3D } from "./pc_world_3d.js?v=12.0";
import { syncPcInteriors3D, getInteriorInteractHint } from "./pc_interiors_3d.js?v=12.0";
import { syncMilitaryZones3D, getMilitaryCombatTargets, getMilitaryLootDrops } from "./military_zones.js?v=12.0";
import { getBuildingLoadMeta, getCachedLanduses, formatBuildingFloorText } from "./buildings.js?v=12.0";
import { drawWeatherOverlay2D } from "./weather_sky.js?v=12.0";
import { setFirstPersonHandTheme } from "./weapons_3d.js?v=12.0";
import {
  RADAR_RANGE_M, RADAR_PLAYER_RANGE_M, FOV_H_DEG, FOV_H_LANDSCAPE_DEG,
  FRAG_BLAST_M, CRATE_RADAR_COLORS, THROW_META,
  isSameCustomRoomPlane, isSameExtractionPlane, isSameIndoorCqbPlane, isHiddenByDungeon,
  getEffectiveBallisticAim, calcPitchThrowDist, getLauncherRangeMeta,
  calcPitchLauncherDist, calcImpactScatterRadiusM,
  drawRadar,
} from "./radar.js?v=12.0";
import {
  INDOOR_PRESENCE_MAX_M, INDOOR_CLOTHING_MAX_M, CROSS_FLOOR_VISUAL_MAX_M,
  compareClothingSig, applyAiVisualMatching,
} from "./ai_matcher.js?v=12.0";
import { pxIconHtml, pxIconCanvas } from "./pixel_icons.js?v=12.0";
import {
  getActivePcVehicleWeapon, getPcVehicleWeapons, getPcVehicleMeta, getPcVehicleSeatMeta,
  ensurePcVehicleMags, canBoardOutdoorVehicle, isPcSeatUsingHandWeapon, isPcCivilianVehicle,
} from "./pc_controls.js?v=12.0";

export {
  RADAR_RANGE_M, RADAR_PLAYER_RANGE_M, FOV_H_DEG, FOV_H_LANDSCAPE_DEG,
  getEffectiveBallisticAim, calcPitchThrowDist, getLauncherRangeMeta,
  calcPitchLauncherDist, calcImpactScatterRadiusM,
  drawRadar, compareClothingSig,
};

export const AR_MAX_RANGE_M = 1000;
export const CQB_CLOSE_RANGE_M = 15; // 近距隱藏假人模型、保留瞄準框與 AI 貼合
export const NPC_AR_VISIBLE_M = 12;
export const NPC_AR_HIDE_M = 15;
export const CRATE_AR_VISIBLE_M = 12;
export const CRATE_AR_HIDE_M = 15;
export const SITE_OPEN_M = 5;
export const FOV_V_DEG = 46;

const GAS_MASK_SPREAD_MULT = 1.20;
const GROUND_FLOOR_OFFSET = -0.5;
const SUBSONIC_WEAPON_IDS = new Set(["S12", "A12", "D07"]);
const MELEE_MOB_KINDS = new Set(["z_walker", "z_runner", "z_bloater", "z_brute", "wardog", "bomber", "berserker"]);

const visibleFieldIds = new Set();
const btnHtmlCache = new Map();
let lastSplitNormX = 0;
let lastSplitNormY = 0;
let vrCamCanvas = null;
let vrCamCtx = null;
let lastVrPreferWide = null;
let compassCanvas = null;
let compassCtx = null;

// 同幀目標投影快取（避免單幀射擊、投擲解算與渲染重複呼叫 3D 投影與 AI 配對）
let projCache = {
  now: -1, cw: 0, ch: 0, zoom: 0, heading: 0, pitch: 0,
  floor: 1, vr: false, roomId: "", stairwell: false,
  altQ: 0, stanceQ: 0, camMode: "", vehKind: "", list: null,
};

// ── 統一計算 PC 高空／水下／第三人稱追尾／車內砲手／側身探頭／蹲跳與自由環顧相機參數 ──
function computeWorldCameraOffsets(state, now = Date.now(), baseZoom = 1) {
  let camOffsetX = 0;
  let camOffsetY = 0;
  let camOffsetZ = 0;
  let camRoll = 0;
  let effHeading = Number(state?.heading || 0);
  let effPitch = Number(state?.pitch || 0);
  let effZoom = baseZoom;
  let fovBoostDeg = 0;

  if (!state || state.platform !== "pc") {
    return { camOffsetX, camOffsetY, camOffsetZ, camRoll, effHeading, effPitch, effZoom, fovBoostDeg };
  }

  // 允許水下下潛或地下室樓層使用負海拔（-12m ~ 80m）
  const altM = (state.swimming || state.underwater || state.pcInsideBuilding)
    ? clamp(Number(state.altitudeM || 0), -12, 80)
    : Math.max(0, Number(state.altitudeM || 0));
  camOffsetY += altM;

  if (state.pcBoarding && now < (state.pcBoarding.endAt || 0)) {
    const bp = clamp(
      (now - (state.pcBoarding.startAt || now)) / Math.max(100, (state.pcBoarding.endAt - state.pcBoarding.startAt) || 600),
      0, 1
    );
    camOffsetY += Math.sin(bp * Math.PI) * 0.65;
    return { camOffsetX, camOffsetY, camOffsetZ, camRoll, effHeading, effPitch, effZoom, fovBoostDeg };
  }

  if (state.pcVehicleKind) {
    const kind = state.pcVehicleKind;
    const isHeliSelf = kind === "heli";
    const isHeavy = kind === "tank" || kind === "ifv" || kind === "apc";
    const velMps = Number(state.pcVehicleVelMps || 0);
    const meta = getPcVehicleMeta(kind);
    const maxSpeedKmh = Math.max(40, Number(meta?.speedKmh || 80));
    const speedRatio = clamp(Math.abs(Number(state.speedKmh || 0)) / maxSpeedKmh, 0, 1.1);

    // Alt 自由環顧視角疊加（鎖定砲塔與機頭，僅偏轉攝影機）
    effHeading = normDeg(effHeading + Number(state.pcFreelookYawOffset || 0));
    effPitch = clamp(effPitch + Number(state.pcFreelookPitchOffset || 0), -72, 72);
    effZoom = Math.max(1, Number(state.pcVehicleZoom || 1));
    if (effZoom <= 1.05) {
      fovBoostDeg = speedRatio * (kind === "motorcycle" ? 11.5 : 8.5);
    }

    if (state.pcCamMode === "third") {
      const hRad = toRad(effHeading);
      const pRad = toRad(clamp(effPitch, isHeliSelf ? -60 : -48, isHeliSelf ? 48 : 38));
      const speedPull = clamp(Math.abs(velMps) * 0.045, 0, isHeliSelf ? 2.2 : 1.35);
      const backDist = (isHeliSelf ? 11.8 : (kind === "motorcycle" ? 5.6 : (isHeavy ? 9.4 : 7.8))) + speedPull;
      const basePivotY = isHeliSelf ? 2.05 : (kind === "motorcycle" ? 0.95 : (isHeavy ? 1.38 : 1.15));
      const cosP = Math.cos(pRad);
      camOffsetX -= Math.sin(hRad) * cosP * backDist;
      camOffsetZ += Math.cos(hRad) * cosP * backDist;
      camOffsetY = Math.max(-0.85, altM + basePivotY - Math.sin(pRad) * backDist * 0.82);
      camRoll = clamp(Number(state.pcVehicleRollTilt || 0) * (180 / Math.PI) * 0.28, -5, 5);
    } else {
      // 各座位獨立第一人稱相機錨點（1 號駕駛座前擋／操縱窗、2 號主砲手／機鼻砲手光學、暴露車頂機槍高位、3~4 號左右側窗／射擊孔／側門）
      const seatNum = Math.max(1, Math.round(Number(state.pcVehicleSeat || 1)));
      const seatMeta = getPcVehicleSeatMeta(kind, seatNum);
      const seatRole = seatMeta?.role || (seatNum === 1 ? "driver" : "passenger");
      const duckOffset = (seatRole === "pintle_gunner" && state.pcTurretDuck) ? -0.46 : 0;
      const hullRad = toRad(Number(state.pcVehicleHullHeading ?? effHeading ?? 0));
      const fwdX = Math.sin(hullRad);
      const fwdZ = -Math.cos(hullRad);
      const rightX = Math.cos(hullRad);
      const rightZ = Math.sin(hullRad);

      if (seatRole === "pintle_gunner") {
        // 暴露車頂／貨斗機槍手獨立高位錨點（俯視車頂砲塔與街道，Ctrl 縮艙下降掩蔽）
        const roofH = isHeavy ? 1.62 : (kind === "pickup" ? 1.28 : 1.38);
        const backOff = kind === "pickup" ? -1.05 : -0.15;
        camOffsetX += fwdX * backOff;
        camOffsetZ += fwdZ * backOff;
        camOffsetY += roofH + duckOffset;
      } else if (seatRole === "chin_gunner" && isHeliSelf) {
        // 直升機 2 號副駕駛／30mm 機鼻砲手獨立前艙／下置機鼻光學視角（無遮擋 360° 掃射）
        const isOptic = Number(state.pcVehicleZoom || 1) > 1.05;
        const fwdOff = isOptic ? 2.10 : 1.55;
        camOffsetX += fwdX * fwdOff;
        camOffsetZ += fwdZ * fwdOff;
        camOffsetY += isOptic ? 0.36 : 0.72;
      } else if (seatRole === "turret_gunner") {
        // 裝甲載具 2 號主砲手獨立砲塔瞄準鏡錨點（與 1 號駕駛前艙完全分離）
        const tRad = toRad(Number(state.pcTurretYaw ?? effHeading ?? 0));
        camOffsetX += Math.sin(tRad) * 0.45;
        camOffsetZ -= Math.cos(tRad) * 0.45;
        camOffsetY += isHeavy ? 1.28 : 1.10;
      } else if (seatRole === "door_gunner" && isHeliSelf) {
        // 直升機 3／4 號左右開放側門射手獨立外望錨點（機身中後段左右側門，朝外側與下方射擊）
        const sideSign = seatMeta?.side || (seatNum === 3 ? -1 : 1);
        camOffsetX += rightX * sideSign * 0.92 - fwdX * 0.58;
        camOffsetZ += rightZ * sideSign * 0.92 - fwdZ * 0.58;
        camOffsetY += 0.80;
      } else if (seatRole === "passenger") {
        // 地面載具 3~4 號後艙射擊孔／側窗乘員與 6 號後艙觀察員獨立錨點（朝車側外望，絕非砲塔視角）
        const sideSign = Number(seatMeta?.side || 0);
        const sideOff = sideSign !== 0 ? (isHeavy ? 1.08 : 0.68) : 0;
        const rearOff = sideSign === 0 ? -1.45 : (isHeavy ? -0.78 : (kind === "pickup" && seatNum === 4 ? -1.25 : -0.52));
        camOffsetX += rightX * sideSign * sideOff + fwdX * rearOff;
        camOffsetZ += rightZ * sideSign * sideOff + fwdZ * rearOff;
        camOffsetY += isHeavy ? 0.90 : (kind === "pickup" && seatNum === 4 ? 1.08 : 0.68);
      } else {
        // 1 號純駕駛座／飛行員座（前擋／裝甲駕駛窗眼位，朝車頭正前方）
        if (isHeliSelf) {
          camOffsetX += fwdX * 0.55;
          camOffsetZ += fwdZ * 0.55;
          camOffsetY += 1.08;
        } else if (isHeavy) {
          camOffsetX += fwdX * 1.38 - rightX * 0.28;
          camOffsetZ += fwdZ * 1.38 - rightZ * 0.28;
          camOffsetY += 0.64;
        } else if (kind === "motorcycle") {
          camOffsetY += 0.36;
        } else {
          camOffsetX += fwdX * 0.32 - rightX * 0.36;
          camOffsetZ += fwdZ * 0.32 - rightZ * 0.36;
          camOffsetY += 0.72;
        }
      }
      camRoll = clamp(Number(state.pcVehicleRollTilt || 0) * (180 / Math.PI) * 0.45, -7, 7);
    }
  } else {
    // 徒步蹲下 (Ctrl)、跳躍 (Space)、左右側身探頭 (Q/E) 與骨折跛行微晃
    const cr = clamp(Number(state.crouchBlend || 0), 0, 1);
    const jOff = Math.max(0, Number(state.jumpOffsetM || 0));
    const lDip = clamp(Number(state.jumpLandDip || 0), 0, 1);
    const leanB = clamp(Number(state.leanBlend || 0), -1, 1);
    const swimBob = (state.swimming && !state.underwater) ? Math.sin(now * 0.0042) * 0.035 : 0;
    const swimEyeDrop = (state.swimming || state.underwater) ? -1.05 + swimBob : 0;
    camOffsetY += jOff - cr * 0.62 - lDip * 0.16 + swimEyeDrop;

    if (Math.abs(leanB) > 0.01) {
      const sideM = Math.abs(leanB) * 0.50;
      const sideBrg = normDeg(effHeading + (leanB > 0 ? 90 : -90));
      const leanPt = offsetLatLng(state.lat, state.lng, sideM, sideBrg);
      if (!isPointInsidePcBuilding3D(leanPt.lat, leanPt.lng, 0.25)) {
        const hRad = toRad(effHeading);
        camOffsetX += Math.cos(hRad) * leanB * 0.50;
        camOffsetZ += Math.sin(hRad) * leanB * 0.50;
      }
      camOffsetY -= Math.abs(leanB) * 0.075;
    }

    // 腿部骨折移動時微微跛行晃動
    let limpRoll = 0;
    if (now < (state.fractureUntil || 0) && state.moveState !== "idle" && !state.swimming && !state.underwater) {
      const phase = now * 0.0085;
      camOffsetY -= Math.abs(Math.sin(phase)) * 0.085;
      limpRoll = Math.sin(phase) * 2.4;
    }
    camRoll = -cr * 1.4 - leanB * 14 + limpRoll;
  }
  return { camOffsetX, camOffsetY, camOffsetZ, camRoll, effHeading, effPitch, effZoom, fovBoostDeg };
}

function iconKey(raw, fallback = "box") {
  const s = String(raw || "").trim();
  if (s.startsWith("px:")) return s.slice(3) || fallback;
  if (/^[a-z0-9_]+$/i.test(s)) return s;
  return fallback;
}

function setBtnHtml(el, html) {
  if (!el) return;
  const id = el.id || "_btn";
  if (btnHtmlCache.get(id) === html) return;
  btnHtmlCache.set(id, html);
  el.innerHTML = html;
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

// ── 室內模式嚴格同樓層顯示：上下層敵方生物一律隱藏 ──
function isMobFloorVisible(state, mob, floorDiff) {
  if (state?.aiMode !== "indoor") return true;
  if (mob?.isNest) return (Number(floorDiff) || 0) === 0;
  return (Number(floorDiff) || 0) === 0;
}

function isPlayerFloorVisible(state, floorDiff) {
  if (state?.aiMode !== "indoor") return true;
  return (Number(floorDiff) || 0) === 0;
}

function drawOutlinedText(ctx, text, x, y, fillStyle, strokeStyle = "rgba(0,0,0,0.86)", lineWidth = 2.6) {
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = strokeStyle;
  ctx.lineJoin = "round";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fillStyle;
  ctx.fillText(text, x, y);
}

// 置中繪製「左側像素圖示 + 文字」外框標籤（適用 Canvas 2D 各種目標／互動提示）
function drawOutlinedIconText(ctx, pxKey, text, cx, y, fillStyle, iconSize = 11, strokeStyle = "rgba(0,0,0,0.86)", lineWidth = 2.6) {
  const txt = String(text || "");
  if (!pxKey) {
    ctx.textAlign = "center";
    drawOutlinedText(ctx, txt, cx, y, fillStyle, strokeStyle, lineWidth);
    return;
  }
  const tw = ctx.measureText(txt).width;
  const gap = 3;
  const totalW = iconSize + gap + tw;
  const leftX = cx - totalW * 0.5;
  const prevBaseline = ctx.textBaseline;
  let iconY = y - iconSize * 0.82;
  if (prevBaseline === "middle") iconY = y - iconSize * 0.5;
  else if (prevBaseline === "top") iconY = y;
  try { pxIconCanvas(ctx, pxKey, Math.round(leftX), Math.round(iconY), iconSize); } catch (_) {}
  ctx.textAlign = "left";
  drawOutlinedText(ctx, txt, leftX + iconSize + gap, y, fillStyle, strokeStyle, lineWidth);
  ctx.textAlign = "center";
}

function dedupeReserveAmmoText(text) {
  const raw = String(text ?? "");
  const parts = raw.split("/");
  if (parts.length <= 2) return raw;
  const cur = parts[0];
  const rest = parts.slice(1).filter((p) => p !== "");
  const uniqueRest = [];
  rest.forEach((p) => {
    if (!uniqueRest.includes(p)) uniqueRest.push(p);
  });
  return [cur, ...uniqueRest].join("/");
}

function getCompassLayerContext(cw, ch, dpr) {
  if (!compassCanvas) {
    compassCanvas = $("ar-compass-canvas");
    if (!compassCanvas) {
      compassCanvas = document.createElement("canvas");
      compassCanvas.id = "ar-compass-canvas";
      compassCanvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2;";
      const c3d = $("ar-3d-canvas");
      if (c3d && c3d.parentNode) {
        c3d.parentNode.insertBefore(compassCanvas, c3d);
      } else {
        $("game-screen")?.appendChild(compassCanvas);
      }
    }
    compassCtx = compassCanvas.getContext("2d");
  }
  const tw = Math.max(2, Math.round(cw * dpr));
  const th = Math.max(2, Math.round(ch * dpr));
  if (compassCanvas.width !== tw || compassCanvas.height !== th) {
    compassCanvas.width = tw;
    compassCanvas.height = th;
  }
  if (compassCtx) {
    compassCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    compassCtx.globalAlpha = 1;
    compassCtx.clearRect(0, 0, cw, ch);
  }
  return compassCtx;
}

function syncVrWideCameraPreference(preferWide) {
  if (lastVrPreferWide === preferWide) return;
  lastVrPreferWide = preferWide;
  if (vrCamCanvas) {
    vrCamCanvas.dataset.preferWide = preferWide ? "1" : "0";
  }
  try {
    window.dispatchEvent(new CustomEvent("vr-camera-preference", {
      detail: { vrMode: preferWide, preferWide },
    }));
  } catch (_) {}
}

function updateVrCameraPassthrough(vrMode, cw, ch, ipdMm = 64) {
  const video = $("cam-video");
  if (!vrCamCanvas) {
    vrCamCanvas = $("vr-cam-canvas");
  }
  syncVrWideCameraPreference(Boolean(vrMode));

  if (!vrMode) {
    if (video) {
      video.style.visibility = "visible";
      video.style.opacity = "1";
    }
    if (vrCamCanvas) {
      vrCamCanvas.classList.add("hidden");
      vrCamCanvas.style.display = "none";
    }
    return;
  }

  if (video) {
    video.style.visibility = "visible";
    video.style.opacity = "0";
  }
  if (!vrCamCanvas) {
    vrCamCanvas = document.createElement("canvas");
    vrCamCanvas.id = "vr-cam-canvas";
    vrCamCanvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;background:#050a14;";
    if (video && video.parentNode) {
      video.parentNode.insertBefore(vrCamCanvas, video.nextSibling);
    } else {
      $("game-screen")?.prepend(vrCamCanvas);
    }
  }
  if (!vrCamCtx) vrCamCtx = vrCamCanvas.getContext("2d");

  vrCamCanvas.classList.remove("hidden");
  vrCamCanvas.style.zIndex = "1";
  vrCamCanvas.style.display = "block";

  const w = Math.max(2, Math.round(cw));
  const h = Math.max(2, Math.round(ch));
  if (vrCamCanvas.width !== w || vrCamCanvas.height !== h) {
    vrCamCanvas.width = w;
    vrCamCanvas.height = h;
  }
  if (!vrCamCtx) return;

  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    vrCamCtx.fillStyle = "#050a14";
    vrCamCtx.fillRect(0, 0, w, h);
    return;
  }

  const eyeW = w * 0.5;
  const drawW = Math.max(2, eyeW);
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const eyeAspect = drawW / h;
  const vidAspect = vw / vh;
  let sx = 0, sy = 0, sw = vw, sh = vh;
  if (vidAspect > eyeAspect) {
    sw = vh * eyeAspect;
    sx = (vw - sw) * 0.5;
  } else {
    sh = vw / eyeAspect;
    sy = (vh - sh) * 0.5;
  }

  void ipdMm;
  vrCamCtx.drawImage(video, sx, sy, sw, sh, 0, 0, drawW, h);
  vrCamCtx.drawImage(video, sx, sy, sw, sh, eyeW, 0, drawW, h);
}

function fmtRemainMMSS(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function getEntityVerticalParams(state, ent) {
  if (state?.aiMode === "indoor") {
    const targetFloor = Math.round(Number(ent?.floor ?? 1));
    const selfFloor = Math.round(Number(state?.floor ?? 1));
    return { floorDiff: targetFloor - selfFloor, elevDiffM: 0 };
  }
  const selfElev = state?.groundElev;
  const targetElev = ent?.groundElev;
  const elevDiffM = (Number.isFinite(selfElev) && Number.isFinite(targetElev))
    ? clamp(targetElev - selfElev, -120, 120)
    : 0;
  return { floorDiff: 0, elevDiffM };
}

function getFloorColorTheme(floorDiff, isMob = false) {
  const d = Number(floorDiff) || 0;
  if (isMob) {
    if (d > 0) return { main: "#334155", stroke: "#f8fafc", text: "#f1f5f9", alpha: 0.96 };
    if (d < 0) return { main: "#64748b", stroke: "#cbd5e1", text: "#94a3b8", alpha: 0.72 };
    return { main: "#090d16", stroke: "#ffffff", text: "#ffffff", alpha: 1.0 };
  }
  if (d > 0) return { main: "#ff5c77", stroke: "#ffe4e6", text: "#fecdd3", alpha: 0.96 };
  if (d < 0) return { main: "#9e6b73", stroke: "#cbd5e1", text: "#d6b8bd", alpha: 0.72 };
  return { main: PARTY_COLORS.enemy, stroke: "#ffffff", text: "#ffffff", alpha: 1.0 };
}

function getActiveFov(cw, ch, vrMode = false) {
  const safeW = Math.max(1, cw || window.innerWidth || 390);
  const safeH = Math.max(1, ch || window.innerHeight || 700);
  const fovH = vrMode ? 62 : (safeW > safeH ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  const aspect = safeW / safeH;
  const fovV = clamp(toDeg(2 * Math.atan(Math.tan(toRad(fovH / 2)) / aspect)), 28, 115);
  return { fovH, fovV };
}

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

export function getBallisticProfile(weapon, equippedMods = null) {
  if (!weapon) return { zeroM: 100, vEff: 560, ticks: [200, 300] };
  const cat = weapon.cat || "";
  const idUp = String(weapon.id || "").toUpperCase();
  if (cat === "launcher" || weapon.ammo === "40mm" || weapon.ammo === "rocket") {
    return { zeroM: 9999, vEff: 9999, ticks: [] };
  }

  let zeroM = 100;
  let vEff = 560;
  let ticks = [200, 300, 400];

  if (SUBSONIC_WEAPON_IDS.has(idUp)) {
    zeroM = 50;
    vEff = 280;
    ticks = [100, 150, 200];
  } else if (cat === "sniper") {
    zeroM = 150;
    vEff = 820;
    ticks = [300, 500, 700, 900];
  } else if (cat === "dmr") {
    zeroM = 150;
    vEff = 680;
    ticks = [250, 400, 600];
  } else if (cat === "ar" || cat === "br" || cat === "lmg") {
    zeroM = 100;
    vEff = cat === "br" ? 610 : 560;
    ticks = [200, 300, 400];
  } else if (cat === "shotgun") {
    zeroM = 35;
    vEff = 240;
    ticks = [];
  } else {
    zeroM = 50;
    vEff = 300;
    ticks = [100, 150];
  }

  if (equippedMods?.barrel) {
    vEff = Math.round(vEff * 1.085);
  }
  return { zeroM, vEff, ticks };
}

export function calcBulletDropPx(weapon, distM, viewW, ch, zoom = 1, vrMode = false, equippedMods = null) {
  const d = Number(distM) || 0;
  if (d <= 0) return 0;
  const prof = getBallisticProfile(weapon, equippedMods);
  if (d <= prof.zeroM || prof.vEff >= 9000) return 0;
  const excess = d - prof.zeroM;
  const dropM = 0.5 * 9.81 * Math.pow(excess / prof.vEff, 2);
  const dropDeg = toDeg(Math.atan2(dropM, Math.max(d, 1)));
  const { fovV } = getActiveFov(viewW, ch, vrMode);
  const effFovV = Math.max(4, fovV / Math.max(1, zoom));
  return clamp((dropDeg / effFovV) * ch, 0, ch * 0.42);
}

export function getMinSpreadPx(weapon, zoom = 1, isIron = false) {
  if (isIron || zoom < 1.8) return 8;
  const cat = weapon?.cat || "";
  if (cat === "sniper") return 2.5;
  if (cat === "dmr") return 3.5;
  if (cat === "ar" || cat === "br" || cat === "lmg") return 4.5;
  return 8;
}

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
    if (effZoom <= 1) { resting = 6.2 + weaponBase * 1.5; bloomWeight = 2.4; }
    else if (effZoom <= 2) { resting = 0.95 + weaponBase * 0.45; bloomWeight = 1.25; }
    else if (effZoom <= 8) { resting = 0.10 + weaponBase * 0.14; bloomWeight = 0.85; }
    else { resting = 0.16 + weaponBase * 0.20; bloomWeight = 0.95; }
  } else if (cat === "dmr") {
    if (effZoom <= 1) { resting = 3.8 + weaponBase * 1.35; bloomWeight = 1.9; }
    else if (effZoom <= 4) { resting = 0.20 + weaponBase * 0.24; bloomWeight = 0.95; }
    else { resting = 0.36 + weaponBase * 0.34; bloomWeight = 1.1; }
  } else if (cat === "ar" || cat === "br") {
    if (effZoom <= 1) { resting = weaponBase * 0.78; bloomWeight = 1.0; }
    else if (effZoom <= 2) { resting = weaponBase * 0.32; bloomWeight = 0.82; }
    else { resting = weaponBase * 0.40; bloomWeight = 0.92; }
  } else if (cat === "shotgun") {
    resting = weaponBase * 1.15; bloomWeight = 1.1;
  } else {
    if (effZoom <= 1) { resting = weaponBase * 0.95; bloomWeight = 1.0; }
    else if (effZoom <= 2) { resting = weaponBase * 0.50; bloomWeight = 0.80; }
    else { resting = weaponBase * 0.68; bloomWeight = 0.92; }
  }

  const crouchSpreadMult = 1 - clamp(Number(state?.crouchBlend || 0), 0, 1) * 0.22;
  const jumpSpreadMult = state?.isJumping ? 1.45 : 1;
  return (resting + (dynamicBloom + splitAimBloom) * bloomWeight) * (isIron ? 0.85 : 1) * (adrC ? 0.7 : 1) * swayPenalty * moveMult * crouchSpreadMult * jumpSpreadMult;
}

function getEntityViewDir8(state, ent) {
  const facing = typeof ent.facing === "number" ? ent.facing : ent.heading;
  if (typeof facing !== "number" || Number.isNaN(facing)) return "front";
  const lat = ent.dispLat ?? ent.lat;
  const lng = ent.dispLng ?? ent.lng;
  return resolveViewDir8(facing, lat, lng, state.lat, state.lng);
}

export function projectGeo(state, lat, lng, floorDiff, cw, ch, zoom, elevDiffM = 0) {
  if (!Number.isFinite(state?.lat) || !Number.isFinite(state?.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { dist: Infinity, dH: 0, dV: 0, sx: -9999, sy: -9999, visible: false };
  }
  const dist = distMeters(state.lat, state.lng, lat, lng);
  const dH = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading);
  const selfAltM = state?.platform === "pc" ? Math.max(0, Number(state.altitudeM || 0)) : 0;
  const vertM = (Number(floorDiff) || 0) * 3.2 + (Number(elevDiffM) || 0);
  const dV = toDeg(Math.atan2(vertM - selfAltM, Math.max(dist, 1))) - state.pitch;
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
    dist, dH, dV,
    sx: cw / 2 + (dH / (fovH / zoom)) * cw,
    sy: ch / 2 - (dV / (fovV / zoom)) * ch,
    visible: Math.abs(dH) < (fovH / zoom) * 0.75,
  };
}

function projectEntityBox3D(state, lat, lng, floorDiff, entityH, widthRatio, cw, ch, minW, maxW, minH, maxH, baseOffsetY = 0, elevDiffM = 0) {
  if (!isScene3DReady()) return null;
  if (!Number.isFinite(state?.lat) || !Number.isFinite(state?.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { visible: false, sx: -9999, sy: -9999, w: minW, h: minH };
  }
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
  const vrMode = Boolean(state?.vrMode);
  const curFloor = Math.round(Number(state?.floor ?? 1));
  const curRoomId = String(state?.customRoomId || "");
  const curStairwell = Boolean(state?.onStairwell || state?.floorTransitionDir || (state?.stairwellGraceUntil || 0) > now);
  const curAltQ = Math.round(Number(state?.altitudeM || 0) * 10);
  const curStanceQ = Math.round((Number(state?.jumpOffsetM || 0) - Number(state?.crouchBlend || 0) * 0.62 - Number(state?.jumpLandDip || 0) * 0.16) * 20);
  const curCamMode = String(state?.pcCamMode || "first");
  const curVehKind = String(state?.pcVehicleKind || "");
  if (
    projCache.list
    && Math.abs(now - projCache.now) <= 10
    && projCache.cw === cw && projCache.ch === ch
    && projCache.zoom === zoom && projCache.vr === vrMode
    && projCache.floor === curFloor
    && projCache.roomId === curRoomId
    && projCache.stairwell === curStairwell
    && projCache.altQ === curAltQ
    && projCache.stanceQ === curStanceQ
    && projCache.camMode === curCamMode
    && projCache.vehKind === curVehKind
    && Math.abs(projCache.heading - (state.heading || 0)) < 0.05
    && Math.abs(projCache.pitch - (state.pitch || 0)) < 0.05
  ) {
    return projCache.list;
  }

  const list = [];
  const viewW = vrMode ? cw * 0.5 : cw;
  const sizeBoost = getActiveAdrenaline(state, now) === "adrA" ? 1.3 : 1;
  const { fovH, fovV } = getActiveFov(viewW, ch, vrMode);
  const inCustomRoom = Boolean(curRoomId);

  if (isScene3DReady()) {
    setVrRenderOptions({ enabled: vrMode, ipdMm: state?.vrIpdMm || 64, parallaxScale: 2.2, convergenceM: 12 });
    const camOff = computeWorldCameraOffsets(state, now, zoom);
    syncWorldCamera({
      heading: camOff.effHeading, pitch: camOff.effPitch, zoom: camOff.effZoom, cw, ch,
      fovHPortrait: FOV_H_DEG + (camOff.fovBoostDeg || 0),
      fovHLandscape: FOV_H_LANDSCAPE_DEG + (camOff.fovBoostDeg || 0),
      vrMode,
      camOffsetX: camOff.camOffsetX, camOffsetY: camOff.camOffsetY,
      camOffsetZ: camOff.camOffsetZ, camRoll: camOff.camRoll,
    });
  }

  // 1) 副本與隨機事件敵軍（自訂對戰房位面隔離：房內完全隱藏野外與副本怪）
  if (!inCustomRoom && Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length > 0) {
    state.dungeonEnemies.forEach((mob) => {
      if (!mob || (mob.hp ?? 0) <= 0) return;
      const mLat = mob.dispLat ?? mob.lat;
      const mLng = mob.dispLng ?? mob.lng;
      const { floorDiff, elevDiffM } = getEntityVerticalParams(state, mob);
      if (!isMobFloorVisible(state, mob, floorDiff)) return;
      const p = projectGeo(state, mLat, mLng, floorDiff, viewW, ch, zoom, elevDiffM);
      if (p.dist > AR_MAX_RANGE_M) return;

      const isNest = Boolean(mob.isNest);
      const isDrone = mob.kind === "drone" || mob.kind === "fpv_drone" || Boolean(mob.isFlying);
      const isLow = mob.kind === "wardog" || Boolean(mob.isLow);
      const bossMult = isNest ? 1.65 : (mob.isBoss ? 1.35 : (mob.kind === "juggernaut" ? 1.25 : ((mob.kind === "heavy_mg" || mob.kind === "flamer") ? 1.12 : 1)));
      const box3d = isNest
        ? projectEntityBox3D(state, mLat, mLng, floorDiff, 2.75 * sizeBoost, 0.85, viewW, ch, 40, 220, 48, 260, 0, elevDiffM)
        : (isDrone
          ? projectEntityBox3D(state, mLat, mLng, floorDiff, 0.85 * sizeBoost, 1.25, viewW, ch, 22, 150, 20, 120, 1.05, elevDiffM)
          : (isLow
            ? projectEntityBox3D(state, mLat, mLng, floorDiff, 0.85 * sizeBoost, 1.15, viewW, ch, 22, 150, 20, 120, 0, elevDiffM)
            : projectEntityBox3D(state, mLat, mLng, floorDiff, 1.84 * bossMult * sizeBoost, 0.54, viewW, ch, 18, 160, 24, 240, 0, elevDiffM)));

      const pcMyEyeAlt = Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55);
      const mobWallBlocked = Boolean(
        state.platform === "pc" && !isDrone
        && isLineOfSightBlockedByBuilding3D(state.lat, state.lng, pcMyEyeAlt, mLat, mLng, isNest ? 1.6 : 1.25)
      );

      if (box3d) {
        if (!box3d.visible) return;
        list.push({ raw: mob, isMob: true, isVehicle: false, isTest: false, isAlly: false, ...p, floorDiff, elevDiffM, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true, aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked: mobWallBlocked, dead: false });
        return;
      }
      if (!p.visible) return;
      const sc = clamp(15 / Math.max(p.dist, 2), 0.14, 1.05) * Math.min(zoom, 2.4) * bossMult;
      const w = clamp((isNest ? 115 : (isDrone || isLow ? 76 : 82)) * sc * sizeBoost, isNest ? 36 : 18, isNest ? 190 : 132);
      const h = clamp((isNest ? 132 : (isDrone || isLow ? 56 : 104)) * sc * sizeBoost, isNest ? 44 : 20, isNest ? 220 : 152);
      list.push({ raw: mob, isMob: true, isVehicle: false, isTest: false, isAlly: false, ...p, floorDiff, elevDiffM, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked: mobWallBlocked, dead: false });
    });
  }

  // 2) 全 7 種巡邏載具（自訂對戰房位面隔離：房內完全隱藏野外載具）
  const v9 = getV9SceneEntities?.();
  if (!inCustomRoom && v9 && Array.isArray(v9.vehicles)) {
    v9.vehicles.forEach((veh) => {
      if (!veh || (veh.hp ?? 0) <= 0) return;
      const vLat = veh.dispLat ?? veh.lat;
      const vLng = veh.dispLng ?? veh.lng;
      const { floorDiff, elevDiffM } = getEntityVerticalParams(state, veh);
      if (state.aiMode === "indoor" && floorDiff !== 0) return;
      const p = projectGeo(state, vLat, vLng, floorDiff, viewW, ch, zoom, elevDiffM);
      if (p.dist > AR_MAX_RANGE_M) return;

      const isHeli = Boolean(veh.isHeli || veh.kind === "heli");
      const isUgv = Boolean(veh.isUgv || veh.kind === "ugv");
      const isHumvee = Boolean(veh.isHumvee || veh.kind === "humvee" || veh.kind === "pickup");
      const vehH = (veh.isTank ? 2.15 : (isHeli ? 2.3 : (isUgv ? 0.95 : (isHumvee ? 1.85 : 1.95)))) * sizeBoost;
      const altY = isHeli ? (Number(veh.altitudeM) || 14) : 0;
      const pcMyEyeAlt = Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55);
      const vehWallBlocked = Boolean(
        state.platform === "pc"
        && isLineOfSightBlockedByBuilding3D(state.lat, state.lng, pcMyEyeAlt, vLat, vLng, altY + 1.4)
      );
      const box3d = projectEntityBox3D(state, vLat, vLng, floorDiff, vehH, isHeli ? 1.75 : (isHumvee ? 1.38 : 1.55), viewW, ch, 30, 260, 22, 190, altY, elevDiffM);
      if (box3d) {
        if (!box3d.visible) return;
        list.push({ raw: veh, isMob: false, isVehicle: true, isTest: false, isAlly: false, ...p, floorDiff: 0, elevDiffM, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true, aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked: vehWallBlocked, dead: false });
        return;
      }
      if (!p.visible) return;
      const sc = clamp(18 / Math.max(p.dist, 3), 0.16, 1.15) * Math.min(zoom, 2.4) * (veh.isTank ? 1.25 : 1.05);
      const w = clamp(128 * sc * sizeBoost, 26, 195);
      const h = clamp(96 * sc * sizeBoost, 20, 146);
      list.push({ raw: veh, isMob: false, isVehicle: true, isTest: false, isAlly: false, ...p, floorDiff: 0, elevDiffM, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked: vehWallBlocked, dead: false });
    });
  }

  // 2.5) PC 路邊停放玩家載具與計程車（實戰可射擊／可破壞殉爆）
  if (state.platform === "pc") {
    const pcMyEyeAlt = Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55);
    const pushParkedVeh = (pv, isTaxiFlag) => {
      if (!pv || pv.wrecked || !Number.isFinite(pv.lat) || !Number.isFinite(pv.lng)) return;
      if (Number(pv.hp ?? 300) <= 0) return;
      const p = projectGeo(state, pv.lat, pv.lng, 0, viewW, ch, zoom, 0);
      if (p.dist > AR_MAX_RANGE_M) return;
      const isHeliP = pv.kind === "heli";
      const altY = isHeliP ? Math.max(0, Number(pv.altitudeM || 0)) : 0;
      const vehH = (pv.kind === "tank" ? 2.15 : (isHeliP ? 2.3 : (pv.kind === "motorcycle" ? 1.25 : 1.75))) * sizeBoost;
      const wallBlocked = isLineOfSightBlockedByBuilding3D(state.lat, state.lng, pcMyEyeAlt, pv.lat, pv.lng, altY + 1.25);
      const box3d = projectEntityBox3D(state, pv.lat, pv.lng, 0, vehH, isHeliP ? 1.75 : 1.48, viewW, ch, 28, 250, 22, 185, altY, 0);
      if (box3d) {
        if (!box3d.visible) return;
        list.push({
          raw: pv, isMob: false, isVehicle: true, isParkedPlayerVehicle: !isTaxiFlag, isParkedTaxi: isTaxiFlag,
          isTest: false, isAlly: false, ...p, floorDiff: 0, elevDiffM: 0,
          sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true,
          aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked, dead: false,
        });
      }
    };
    if (state.pcParkedVehicle && !state.pcVehicleKind) pushParkedVeh(state.pcParkedVehicle, false);
    if (state.pcTaxi && !state.pcVehicleKind) pushParkedVeh(state.pcTaxi, true);
  }

  // 2.6) 全球軍事營區實戰駐軍步兵與雙聯防空機砲陣地（可鎖定瞄準、受擊、擊殺與掉箱，0 Firestore 讀寫）
  if (!inCustomRoom && state.platform === "pc") {
    const milTargets = getMilitaryCombatTargets();
    const pcMyEyeAlt = Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55);
    for (let mi = 0; mi < milTargets.length; mi++) {
      const mt = milTargets[mi];
      if (!mt || (mt.hp ?? 0) <= 0) continue;
      const p = projectGeo(state, mt.lat, mt.lng, 0, viewW, ch, zoom, 0);
      if (p.dist > AR_MAX_RANGE_M) continue;
      const isAa = Boolean(mt.isAaTurret);
      const entH = isAa ? 2.45 : 1.82;
      const entW = isAa ? 1.25 : 0.56;
      let wallBlocked = false;
      try {
        wallBlocked = isLineOfSightBlockedByBuilding3D(state.lat, state.lng, pcMyEyeAlt, mt.lat, mt.lng, isAa ? 1.85 : 1.25);
      } catch (_) {
        wallBlocked = false;
      }
      const box3d = projectEntityBox3D(state, mt.lat, mt.lng, 0, entH * sizeBoost, entW, viewW, ch, isAa ? 26 : 18, 200, isAa ? 26 : 24, 230, 0, 0);
      if (box3d) {
        if (!box3d.visible) continue;
        list.push({
          raw: mt, isMob: true, isVehicle: false, isMilitaryGuard: Boolean(mt.isMilitaryGuard), isAaTurret: isAa,
          isTest: false, isAlly: false, ...p, floorDiff: 0, elevDiffM: 0,
          sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true,
          aiSnapped: false, crossFloorVisualLock: false, cqbCloseRange: false, wallBlocked, dead: false,
        });
      }
    }
  }

  // 3) 真人玩家與測試標靶（獨立位面隔離＋同層優先＋V11.5 樓道／近距 ≤18m ±1 層 AI 視覺鎖定候選）
  const aiActive = Boolean(state.aiEnabled && !state.inDungeon && (state.aiMode === "indoor" || state.aiMode === "outdoor"));
  const isIndoor = state.aiMode === "indoor";
  const selfInRandomZombie = Boolean(state.inDungeon && state.dungeon?.modeId === "random_zombie");
  const isFeatureMatch = Boolean(state.indoorMatchMode && state.indoorMatchMode !== "generic");
  const indoorMaxRange = (isIndoor && isFeatureMatch) ? INDOOR_CLOTHING_MAX_M : INDOOR_PRESENCE_MAX_M;

  const playerEntries = [];
  const pushPlayerBase = (raw, isTest) => {
    if (!raw) return;
    if (!isTest && !isSameCustomRoomPlane(state, raw)) return;
    const isAlly = !isTest && isCustomRoomAlly(state, raw);
    if (!inCustomRoom) {
      if (!isTest && !isAlly && selfInRandomZombie) return;
      if (!isTest && !isAlly && Boolean(raw.inRandomZombie) !== selfInRandomZombie) return;
      if (!isTest && !isAlly && !isSameExtractionPlane(state, raw)) return;
    }
    if (!isTest && !isAlly && !isSameIndoorCqbPlane(state, raw)) return;
    if (!isTest && !isAlly && state.aiMode !== "indoor" && raw.inCover && !raw.peeking) return;

    const lat = isTest ? raw.lat : (raw.dispLat ?? raw.lat);
    const lng = isTest ? raw.lng : (raw.dispLng ?? raw.lng);
    const { floorDiff, elevDiffM } = getEntityVerticalParams(state, raw);
    const p = projectGeo(state, lat, lng, floorDiff, viewW, ch, zoom, elevDiffM);
    if (p.dist > AR_MAX_RANGE_M) return;

    const absFloorDiff = Math.abs(Number(floorDiff) || 0);
    const targetOnStairwell = Boolean(raw.onStairwell || raw.floorTransitionDir);
    const allowCrossFloorVisual = Boolean(
      !isTest && isIndoor && aiActive && absFloorDiff === 1 && p.dist <= CROSS_FLOOR_VISUAL_MAX_M
      && (curStairwell || targetOnStairwell || p.dist <= 15)
    );

    if (!isTest && !isPlayerFloorVisible(state, floorDiff) && !allowCrossFloorVisual) return;

    const mult = isAlly ? 1 : sizeBoost;
    const cqbCloseRange = Boolean(state.platform !== "pc" && !isTest && !isAlly && p.dist <= CQB_CLOSE_RANGE_M);
    const pcPlayerWallBlocked = Boolean(
      state.platform === "pc" && !isTest && !isAlly
      && isLineOfSightBlockedByBuilding3D(
        state.lat, state.lng, Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55),
        lat, lng, Math.max(0, Number(raw.altitudeM || 0)) + (raw.pcVehicleKind ? 1.65 : 1.35)
      )
    );
    const isIndoorCandidate = Boolean(aiActive && isIndoor && !isTest && ((floorDiff === 0 && p.dist <= indoorMaxRange) || allowCrossFloorVisual));
    const box3d = projectEntityBox3D(state, lat, lng, floorDiff, 1.84 * mult, 0.52, viewW, ch, isTest ? 22 : 12, 160, isTest ? 32 : 16, 240, 0, elevDiffM);

    let sx = p.sx, sy = p.sy, w = 0, h = 0, visible = p.visible;
    if (allowCrossFloorVisual && floorDiff !== 0) {
      // ±1 層視覺候選預設不靠 GPS 穿牆顯示，僅於 AI 鏡頭真正辨識到真人並吸附 (aiSnapped) 後才顯現
      sx = box3d?.visible ? box3d.sx : viewW * 0.5;
      sy = box3d?.visible ? box3d.sy : ch * 0.5;
      w = box3d?.visible ? box3d.w : 64 * mult;
      h = box3d?.visible ? box3d.h : 110 * mult;
      visible = false;
    } else if (box3d) {
      if (!box3d.visible && !isIndoorCandidate) return;
      if (box3d.visible) { sx = box3d.sx; sy = box3d.sy; w = box3d.w; h = box3d.h; visible = true; }
      else { sx = viewW * 0.5; sy = ch * 0.5; w = 64 * mult; h = 110 * mult; visible = false; }
    } else {
      if (!p.visible && !isIndoorCandidate) return;
      if (p.visible) {
        const scale = clamp(14 / Math.max(p.dist, 2), 0.08, 1.12) * Math.min(zoom, 2.6);
        w = clamp((isTest ? 84 : 78) * scale, isTest ? 24 : 9, isTest ? 116 : 104) * mult;
        h = clamp((isTest ? 108 : 104) * scale, isTest ? 32 : 12, isTest ? 142 : 132) * mult;
        visible = true;
      } else {
        sx = viewW * 0.5; sy = ch * 0.5; w = 64 * mult; h = 110 * mult; visible = false;
      }
    }

    playerEntries.push({
      raw, isMob: false, isVehicle: false, isTest, isAlly, ...p, floorDiff, elevDiffM,
      gpsDist: p.dist, gpsSx: sx, gpsVisible: visible, visible, sx, sy, w, h,
      aiSnapped: false, crossFloorVisualLock: false, aiWorldPos: null, aiDistM: null, clothingMatchPct: 0,
      cqbCloseRange, wallBlocked: pcPlayerWallBlocked, dead: !isTest && (raw.deadUntil || 0) > now, _mult: mult,
    });
  };

  if (state.enemies?.forEach) state.enemies.forEach((e) => pushPlayerBase(e, false));
  if (!inCustomRoom && state.targetsEnabled && Array.isArray(state.targets)) state.targets.forEach((t) => pushPlayerBase(t, true));

  // 4) 室內／室外 AI 視覺配對（全距離含 15m 內近距與樓道 ±1 層視覺鎖定皆參與貼合）
  applyAiVisualMatching({ state, playerEntries, viewW, ch, fovH, fovV, zoom, now });

  playerEntries.forEach((ent) => {
    if (ent.visible || ent.aiSnapped) list.push(ent);
  });

  projCache = {
    now, cw, ch, zoom, heading: state.heading || 0, pitch: state.pitch || 0,
    floor: curFloor, vr: vrMode, roomId: curRoomId, stairwell: curStairwell,
    altQ: curAltQ, stanceQ: curStanceQ, camMode: curCamMode, vehKind: curVehKind, list,
  };
  return list;
}

// ── 喪屍母巢 3 階段型態 AR 視覺繪製 ──
function drawZombieNestAr(ctx, mob, x, y, w, h, now) {
  const phase = mob.nestPhase || "dormant";
  const cx = x + w * 0.5;
  const cy = y + h * 0.54;
  const rx = w * 0.44;
  const ry = h * 0.44;
  const pulse = 0.5 + 0.5 * Math.sin(now * (phase === "enraged" ? 0.011 : 0.0055));

  ctx.save();
  ctx.fillStyle = phase === "enraged"
    ? "rgba(220, 38, 38, 0.32)"
    : (phase === "awakened" ? "rgba(22, 163, 74, 0.32)" : "rgba(147, 51, 234, 0.28)");
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 0.92, rx * 1.15, ry * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();

  const bodyGrad = ctx.createRadialGradient(cx, cy - ry * 0.2, rx * 0.12, cx, cy, Math.max(rx, ry));
  if (phase === "dormant") {
    bodyGrad.addColorStop(0, "#7e22ce");
    bodyGrad.addColorStop(0.65, "#3b0764");
    bodyGrad.addColorStop(1, "#1e1b4b");
  } else if (phase === "awakened") {
    bodyGrad.addColorStop(0, "#4ade80");
    bodyGrad.addColorStop(0.55, "#166534");
    bodyGrad.addColorStop(1, "#052e16");
  } else {
    bodyGrad.addColorStop(0, "#fef08a");
    bodyGrad.addColorStop(0.35, "#ef4444");
    bodyGrad.addColorStop(0.75, "#7f1d1d");
    bodyGrad.addColorStop(1, "#2a0a0a");
  }
  ctx.fillStyle = bodyGrad;
  ctx.strokeStyle = phase === "enraged" ? "#fca5a5" : (phase === "awakened" ? "#86efac" : "#d8b4fe");
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * (0.94 + pulse * 0.06), ry * (0.96 + pulse * 0.04), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (phase === "enraged") {
    ctx.fillStyle = `rgba(239, 68, 68, ${0.32 + pulse * 0.2})`;
    ctx.beginPath();
    ctx.arc(cx, cy - ry * 0.06, rx * (0.42 + pulse * 0.12), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(254, 240, 138, ${0.76 + pulse * 0.24})`;
    ctx.beginPath();
    ctx.arc(cx, cy - ry * 0.06, rx * (0.26 + pulse * 0.08), 0, Math.PI * 2);
    ctx.fill();
  } else {
    const sporeCol = phase === "awakened" ? "rgba(134, 239, 172, 0.78)" : "rgba(216, 180, 254, 0.65)";
    ctx.fillStyle = sporeCol;
    const offsets = [[-0.28, -0.18, 0.14], [0.26, -0.1, 0.12], [-0.12, 0.22, 0.13], [0.2, 0.2, 0.11]];
    offsets.forEach(([ox, oy, or]) => {
      ctx.beginPath();
      ctx.arc(cx + rx * ox, cy + ry * oy, rx * or * (0.88 + pulse * 0.22), 0, Math.PI * 2);
      ctx.fill();
    });
  }

  ctx.strokeStyle = phase === "dormant"
    ? `rgba(192, 132, 252, ${0.65 + pulse * 0.3})`
    : (phase === "awakened" ? `rgba(74, 222, 128, ${0.45 + pulse * 0.25})` : `rgba(248, 113, 113, ${0.65 + pulse * 0.3})`);
  ctx.lineWidth = phase === "dormant" ? 2.6 : 1.8;
  ctx.setLineDash(phase === "dormant" ? [6, 4] : [3, 5]);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * (1.14 + pulse * 0.06), ry * (1.12 + pulse * 0.05), 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function getCompassRingRadius(viewW, ch, vrMode = false) {
  const minDim = Math.min(viewW, ch);
  return vrMode
    ? clamp(minDim * 0.31, 96, 138)
    : clamp(minDim * 0.34, 122, 168);
}

// ── 放大版準心外圍半透明方位圈（套用自訂房位面隔離＋雙平台同層箭頭／跨層邊緣弧段） ──
function drawCrosshairCompassRing(ctx, cx, cy, state, now, viewW, ch, zoom = 1) {
  if (!state || now < (state.deadUntil || 0)) return;
  if (state.platform === "pc" && state.pcVehicleKind) return;
  if (!Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return;
  const vrMode = Boolean(state.vrMode);
  const ringR = getCompassRingRadius(viewW, ch, vrMode);
  const inCustomRoom = Boolean(state.customRoomId);
  const inDungeon = Boolean(state.inDungeon);
  const isOpenPvpDungeon = Boolean(state.dungeon?.modeId === "extraction" || state.dungeon?.site?.isZombieClearSite);
  const showHostileMobs = !inCustomRoom && (inDungeon || (Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.some((m) => m && m.hp > 0)));
  const showHostilePlayers = inCustomRoom || !inDungeon || isOpenPvpDungeon;
  const isIndoor = state.aiMode === "indoor";

  const sameFloorMarkers = [];
  const offFloorMarkers = [];

  if (showHostileMobs && Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies.forEach((mob) => {
      if (!mob || (mob.hp ?? 0) <= 0) return;
      const floorDiff = isIndoor
        ? (Math.round(Number(mob.floor ?? 1)) - Math.round(Number(state.floor ?? 1)))
        : 0;
      const lat = mob.dispLat ?? mob.lat;
      const lng = mob.dispLng ?? mob.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const dist = distMeters(state.lat, state.lng, lat, lng);
      if (floorDiff === 0) {
        if (dist > 180) return;
        const rel = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading || 0);
        sameFloorMarkers.push({ rel, dist, floorDiff: 0, isMob: true, isNest: Boolean(mob.isNest), nestPhase: mob.nestPhase || "" });
      } else {
        if (dist > 75) return;
        const rel = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading || 0);
        offFloorMarkers.push({ rel, dist, floorDiff, isMob: true, isNest: Boolean(mob.isNest) });
      }
    });
  }

  if (showHostilePlayers && state.enemies && typeof state.enemies.forEach === "function") {
    state.enemies.forEach((e) => {
      if (!e || (e.deadUntil || 0) > now) return;
      if (!isSameCustomRoomPlane(state, e)) return;
      if (isCustomRoomAlly(state, e)) return;
      if (!inCustomRoom) {
        if (e.inRandomZombie) return;
        if (!isSameExtractionPlane(state, e)) return;
      }
      if (!isSameIndoorCqbPlane(state, e)) return;
      const lat = e.dispLat ?? e.lat;
      const lng = e.dispLng ?? e.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const dist = distMeters(state.lat, state.lng, lat, lng);
      const floorDiff = isIndoor
        ? (Math.round(Number(e.floor ?? 1)) - Math.round(Number(state.floor ?? 1)))
        : 0;
      if (floorDiff === 0) {
        if (dist > 260) return;
        const rel = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading || 0);
        sameFloorMarkers.push({ rel, dist, floorDiff: 0, isMob: false, isNest: false });
      } else {
        if (dist > 95) return;
        const rel = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading || 0);
        offFloorMarkers.push({ rel, dist, floorDiff, isMob: false, isNest: false });
      }
    });
  }

  const zoomFade = (state.platform === "pc" && zoom >= 3) ? 0.34 : (zoom >= 6 ? 0.55 : 1.0);

  ctx.save();
  ctx.globalAlpha = zoomFade;
  ctx.strokeStyle = "rgba(226, 232, 240, 0.28)";
  ctx.lineWidth = 1.65;
  ctx.beginPath();
  ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
  ctx.stroke();

  // 先繪製非同樓層敵人的外圍貼邊弧段（敵方生物灰黑色、敵方玩家暗紅色），確保同層箭頭視覺優先
  offFloorMarkers.forEach((mk) => {
    const rad = toRad(mk.rel - 90);
    const arcHalf = clamp(0.16 - (mk.dist / 95) * 0.05, 0.095, 0.17);
    const proximityAlpha = mk.dist <= CQB_CLOSE_RANGE_M ? 0.88 : 0.68;
    const isUp = mk.floorDiff > 0;
    ctx.save();
    ctx.globalAlpha = zoomFade * proximityAlpha;
    ctx.lineCap = "round";
    // 外框底描邊提升對比
    ctx.strokeStyle = mk.isMob ? "rgba(226, 232, 240, 0.42)" : "rgba(254, 205, 211, 0.45)";
    ctx.lineWidth = vrMode ? 6.2 : 7.0;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, rad - arcHalf, rad + arcHalf);
    ctx.stroke();
    // 弧段主體：敵方生物灰黑、敵方玩家暗紅（樓上稍亮、樓下較沉）
    ctx.strokeStyle = mk.isMob
      ? (isUp ? "#334155" : "#1e293b")
      : (isUp ? "#be3a4c" : "#882a3a");
    ctx.lineWidth = vrMode ? 4.0 : 4.6;
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, rad - arcHalf, rad + arcHalf);
    ctx.stroke();
    ctx.restore();
  });

  // 再繪製同樓層敵人的尖銳方向箭頭（覆蓋於弧段之上）
  const arrowOut = vrMode ? 12 : 14;
  const arrowIn = 2;
  const spreadRad = vrMode ? 0.11 : 0.105;

  sameFloorMarkers.forEach((mk) => {
    const rad = toRad(mk.rel - 90);
    const tipR = ringR + (mk.isNest ? arrowOut + 4 : arrowOut);
    const baseR = ringR - arrowIn;
    const theme = mk.isNest
      ? { main: (NEST_PHASE_META[mk.nestPhase]?.color || "#a855f7"), stroke: "#fde047", alpha: 1.0 }
      : getFloorColorTheme(0, mk.isMob);

    const tx = cx + Math.cos(rad) * tipR;
    const ty = cy + Math.sin(rad) * tipR;
    const lx = cx + Math.cos(rad - spreadRad) * baseR;
    const ly = cy + Math.sin(rad - spreadRad) * baseR;
    const rx = cx + Math.cos(rad + spreadRad) * baseR;
    const ry = cy + Math.sin(rad + spreadRad) * baseR;

    ctx.save();
    ctx.globalAlpha = zoomFade * theme.alpha * (mk.dist <= CQB_CLOSE_RANGE_M ? 0.96 : 0.84);
    ctx.fillStyle = theme.main;
    ctx.strokeStyle = theme.stroke;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(lx, ly);
    ctx.lineTo(rx, ry);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  });

  ctx.restore();
}

function drawPhysicalGrenade(ctx, x, y, g, now) {
  const isFrag = g.type === "frag";
  const isFlash = g.type === "flash";
  const blinkOn = Math.floor(now / 140) % 2 === 0;
  const gCol = isFlash ? "#fde047" : (isFrag ? "#ef4444" : "#cbd5e1");

  ctx.save();
  ctx.translate(x, y);

  ctx.fillStyle = isFrag ? "#3f4f38" : (isFlash ? "#475569" : "#64748b");
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  if (isFrag) ctx.ellipse(0, 1, 6.2, 7.6, 0, 0, Math.PI * 2);
  else if (typeof ctx.roundRect === "function") ctx.roundRect(-5, -7, 10, 14, 3);
  else ctx.rect(-5, -7, 10, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-2.5, -10, 5, 3.5);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(2.5, -9);
  ctx.lineTo(6.5, -6);
  ctx.lineTo(5.5, 3);
  ctx.stroke();

  if (blinkOn) {
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath();
    ctx.arc(0, 0, 4.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = blinkOn ? gCol : "#ffffff";
  ctx.beginPath();
  ctx.arc(0, 0, isFrag ? 2.4 : 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawScopeBdcTicks(ctx, cx, cy, weapon, zoom, viewW, ch, vrMode, equippedMods) {
  if (zoom < 1.8 || !weapon) return;
  const prof = getBallisticProfile(weapon, equippedMods);
  if (!prof.ticks || prof.ticks.length === 0) return;
  const maxR = Number(weapon.range) || 400;
  const maxDrawY = ch * 0.34;

  const validTicks = [];
  for (let i = 0; i < prof.ticks.length; i++) {
    const distM = prof.ticks[i];
    if (distM > maxR + 60) continue;
    const dropPx = calcBulletDropPx(weapon, distM, viewW, ch, zoom, vrMode, equippedMods);
    if (dropPx >= 5 && dropPx <= maxDrawY) {
      validTicks.push({ distM, dropPx });
    }
  }
  if (validTicks.length === 0) return;

  const lastDrop = validTicks[validTicks.length - 1].dropPx;
  ctx.save();
  ctx.strokeStyle = "rgba(46, 242, 184, 0.72)";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx, cy + 4);
  ctx.lineTo(cx, cy + lastDrop + 4);
  ctx.stroke();

  ctx.font = "bold 9px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  let prevY = -999;
  validTicks.forEach(({ distM, dropPx }, idx) => {
    const ty = cy + dropPx;
    if (ty - prevY < 11) return;
    prevY = ty;
    const halfW = Math.max(4, 9 - idx * 1.2);
    ctx.strokeStyle = "rgba(253, 224, 71, 0.88)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - halfW, ty);
    ctx.lineTo(cx + halfW, ty);
    ctx.stroke();

    drawOutlinedText(ctx, `${distM}m`, cx + halfW + 4, ty, "rgba(253, 224, 71, 0.94)", "rgba(0,0,0,0.85)", 2.2);
  });

  ctx.textAlign = "center";
  drawOutlinedText(ctx, `ZERO ${prof.zeroM}m`, cx, cy - 22, "rgba(148, 163, 184, 0.92)", "rgba(0,0,0,0.85)", 2.2);
  ctx.restore();
}

// ── 2D 備援機械瞄具（V11.5：僅於無 WebGL 3D 時啟用；3D 模式下全 9 類槍械皆由真 3D 機瞄＋微綠準星點呈現） ──
function drawIronSightAperture(ctx, cx, cy, weapon, state, now, viewW, ch, scene3dReady = false) {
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

  // V11.5：WebGL 3D 啟用時不畫假黑色圓筒，僅保留高對比微綠氚光準星點對齊真 3D 機瞄
  if (scene3dReady || isPistol) {
    ctx.fillStyle = "rgba(34, 197, 94, 0.34)";
    ctx.beginPath();
    ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#4ade80";
    ctx.beginPath();
    ctx.arc(0, 0, 2.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const peepR = clamp(minDim * 0.115, 34, 54);
  const outerRingThick = peepR * 0.72;
  const frontR = peepR * 0.72;

  ctx.fillStyle = "rgba(10, 14, 22, 0.86)";
  ctx.fillRect(-peepR * 1.42, peepR * 0.72, peepR * 2.84, ch * 0.36);

  ctx.strokeStyle = "rgba(10, 14, 22, 0.88)";
  ctx.lineWidth = outerRingThick;
  ctx.beginPath();
  ctx.arc(0, 0, peepR + outerRingThick * 0.44, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "rgba(8, 12, 18, 0.55)";
  ctx.lineWidth = Math.max(4, peepR * 0.16);
  ctx.beginPath();
  ctx.arc(0, 0, peepR * 0.98, 0, Math.PI * 2);
  ctx.stroke();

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

  const postW = Math.max(3.2, peepR * 0.09);
  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.moveTo(-postW * 0.45, 0);
  ctx.lineTo(postW * 0.45, 0);
  ctx.lineTo(postW * 0.75, frontR * 0.92);
  ctx.lineTo(-postW * 0.75, frontR * 0.92);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(241, 245, 249, 0.9)";
  ctx.beginPath();
  ctx.arc(0, frontR * 0.62, Math.max(1.8, peepR * 0.042), 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(34, 197, 94, 0.35)";
  ctx.beginPath();
  ctx.arc(0, 1.2, Math.max(3.6, peepR * 0.085), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4ade80";
  ctx.beginPath();
  ctx.arc(0, 1.2, Math.max(1.8, peepR * 0.044), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function getActionFxStatusText(actionFx) {
  const t = actionFx?.type || "";
  if (t === "plate") return "換板中";
  if (t === "gasmask_on") return "戴面具";
  if (t === "gasmask_off") return "卸面具";
  if (t === "filter_swap") return "換濾毒罐";
  return "注射中";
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
  const vrMode = Boolean(state?.vrMode);
  const dpr = Math.min(window.devicePixelRatio || 1, vrMode ? 1.35 : 1.5);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, cw, ch);

  const viewW = vrMode ? cw * 0.5 : cw;
  const eyeInnerW = Math.max(1, viewW);
  const inCustomRoom = Boolean(state?.customRoomId);

  updateVrCameraPassthrough(vrMode, cw, ch, state?.vrIpdMm || 64);

  const scene3dReady = isScene3DReady() || initScene3D("ar-3d-canvas");

  if (scene3dReady) {
    setVrRenderOptions({ enabled: vrMode, ipdMm: state?.vrIpdMm || 64, parallaxScale: 1.0, convergenceM: 28 });
    const camOff = computeWorldCameraOffsets(state, now, zoom);
    syncWorldCamera({
      heading: camOff.effHeading, pitch: camOff.effPitch, zoom: camOff.effZoom, cw, ch,
      fovHPortrait: FOV_H_DEG + (camOff.fovBoostDeg || 0),
      fovHLandscape: FOV_H_LANDSCAPE_DEG + (camOff.fovBoostDeg || 0),
      vrMode,
      camOffsetX: camOff.camOffsetX, camOffsetY: camOff.camOffsetY,
      camOffsetZ: camOff.camOffsetZ, camRoll: camOff.camRoll,
    });
  }

  const adrAOn = getActiveAdrenaline(state, now) === "adrA";
  const sizeBoost = adrAOn ? 1.3 : 1;
  const safeDt = Number.isFinite(dt) ? clamp(dt, 0.004, 0.1) : 0.016;
  const projectedTargets = getProjectedTargets(state, cw, ch, zoom, now);
  const visibleVehicles = inCustomRoom ? [] : projectedTargets.filter((t) => !t.dead && t.isVehicle);
  const isTestDg = Boolean(state.inDungeon && state.dungeon?.site?.isTest);
  const v9 = getV9SceneEntities?.();
  const isIndoorMode = state.aiMode === "indoor";

  // 1) 撤離點檢查（對戰房內停用）
  const extractBtn = $("btn-extract-now");
  let nearExtract = null;
  if (!inCustomRoom && state.inDungeon && state.dungeon?.modeId === "extraction" && !isSpectating && now >= state.deadUntil) {
    const ex = getActiveExtractionPoint();
    if (ex && Number.isFinite(ex.lat) && Number.isFinite(ex.lng)) {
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
      setBtnHtml(extractBtn, `${pxIconHtml("door", 13)} 安全撤離 (${nearExtract.dist.toFixed(1)}m · ${nearExtract.remTxt})`);
    } else {
      extractBtn.classList.add("hidden");
    }
  }

  // 2) 寶箱與 NPC 可見清單（對戰房／進行中副本或任務時徹底屏蔽無關街道 NPC 與無關寶箱）
  const busyInActivity = Boolean(
    state.inDungeon
    || v9?.roadMission
    || (v9?.bounty && now < (v9.bounty.expiresAt || 0))
    || v9?.skirmish
    || v9?.zombieHorde
  );
  const visibleCrates = [];
  const visibleNpcs = [];
  let nearestNpc = null;
  let nearestCrate = null;
  if (v9) {
    if (!inCustomRoom) {
      if (!isTestDg) {
        (v9.crates || []).forEach((c) => {
          if (!c || c.opened) return;
          // 副本中僅保留本場突圍／母巢戰利品箱；道路委託／遭遇戰／圍城中僅保留委託任務箱，避免無關寶箱干擾
          if (state.inDungeon) {
            if (!c.isExtractionDrop && !c.isNestLoot) return;
          } else if (busyInActivity) {
            if (!c.isRoadQuestItem) return;
          }
          const p = projectGeo(state, c.lat, c.lng, 0, viewW, ch, zoom, 0);
          const interactR = Math.max(INTERACT_RANGE_CRATE_M, 5);
          if (p.dist <= interactR && (!nearestCrate || p.dist < nearestCrate.dist)) {
            const cIcon = c.isNestLoot ? "crown" : (c.isRoadQuestItem ? "optic" : "box");
            const cText = c.isNestLoot
              ? `搶奪母巢戰利品箱 (${p.dist.toFixed(1)}m)`
              : (c.isRoadQuestItem ? `回收任務箱 (${p.dist.toFixed(1)}m)` : `開啟 T${c.tier || 1} 寶箱 (${p.dist.toFixed(1)}m)`);
            nearestCrate = { type: "crate", target: c, dist: p.dist, iconKey: cIcon, label: cText };
          }
          const inRange = (c.isRoadQuestItem || c.isNestLoot) ? p.dist <= 60 : checkHysteresisVisible(c.id, p.dist, CRATE_AR_VISIBLE_M, CRATE_AR_HIDE_M);
          if (!inRange) return;
          const box3d = projectEntityBox3D(state, c.lat, c.lng, 0, 0.72, 1.35, viewW, ch, 26, 120, 22, 96, 0, 0);
          if (box3d) {
            if (box3d.visible) visibleCrates.push({ raw: c, p: { ...p, sx: box3d.sx, sy: box3d.sy, w: box3d.w, h: box3d.h, visible: true }, interactR, dist: p.dist });
          } else if (p.visible) {
            visibleCrates.push({ raw: c, p, interactR, dist: p.dist });
          }
        });
      }

      // 正在進行任意副本、道路委託、載具懸賞、遭遇戰或喪屍圍城時，不跳出任何無關街道 NPC 對話／任務選項
      if (!busyInActivity) {
        (v9.npcs || []).forEach((npc) => {
          if (!npc) return;
          if (state.inDungeon && isHiddenByDungeon(state, npc.lat, npc.lng)) return;
          const p = projectGeo(state, npc.lat, npc.lng, 0, viewW, ch, zoom, 0);
          const interactR = Math.max(INTERACT_RANGE_NPC_M, 5);
          if (p.dist <= interactR && (!nearestNpc || p.dist < nearestNpc.dist)) {
            nearestNpc = {
              type: "npc", target: npc, dist: p.dist, iconKey: "npc",
              label: `與 ${npc.name} 對話 (${p.dist.toFixed(1)}m)`,
            };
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
      }
    }

    v9.activeNpcTarget = nearestNpc ? nearestNpc.target : null;
    v9.activeCrateTarget = nearestCrate ? nearestCrate.target : null;
    v9.activeContext = nearestNpc || nearestCrate || null;
  }

  // 3) 同步 3D 實體（含 V12-C PC 1:1 虛擬世界、遠端 PC 玩家載具／直升機與動態第一人稱膚色／衣袖同步）
  const SKIN_HEX_LIST = [0xf3c6a5, 0xe8b08a, 0xd4946a, 0xa86b43, 0x6f4428];
  const skinIdx = clamp(Math.floor(Number(state.appearance?.skin ?? 1)), 0, SKIN_HEX_LIST.length - 1);
  const shirtId = state.equippedApparel?.shirt || "";
  const shirtItem = (typeof window !== "undefined" && Array.isArray(window.APPAREL_DATA))
    ? window.APPAREL_DATA.find((a) => a && a.id === shirtId)
    : null;
  const sleeveHex = shirtItem?.color ? parseInt(String(shirtItem.color).replace("#", ""), 16) : 0x1e293b;
  setFirstPersonHandTheme(SKIN_HEX_LIST[skinIdx], Number.isFinite(sleeveHex) ? sleeveHex : 0x1e293b);

  let chars3DActive = false;
  let vehCrates3DActive = false;
  let projectiles3DActive = false;
  const activeGuildWar = getActiveGuildWar();
  const vehiclesFor3D = inCustomRoom
    ? []
    : (v9?.vehicles || [])
        .filter((v) => v && (v.hp > 0 || v.crashing || v.wrecked))
        .map((v) => ({ raw: v }));
  // 遠端 PC 玩家載具／高空直升機同步投入 3D 渲染（手機 AR 玩家抬頭即可於真實天空目擊 PC 直升機！）
  if (!inCustomRoom && state.enemies) {
    state.enemies.forEach((e, uid) => {
      if (!e || !e.pcVehicleKind || (e.deadUntil || 0) > now) return;
      if (!isSameCustomRoomPlane(state, e) || !isSameIndoorCqbPlane(e.inIndoorCqb)) return;
      const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
      if (!Number.isFinite(eLat) || !Number.isFinite(eLng)) return;
      if (distMeters(state.lat, state.lng, eLat, eLng) > 650) return;
      vehiclesFor3D.push({
        raw: {
          id: `pcv_${uid}`,
          kind: e.pcVehicleKind,
          isHeli: e.pcVehicleKind === "heli",
          isTank: e.pcVehicleKind === "tank",
          lat: eLat,
          lng: eLng,
          heading: Number(e.heading || 0),
          altitudeM: Math.max(0, Number(e.altitudeM || 0)),
          hp: Math.max(1, Number(e.hp || 100)),
          maxHp: 100,
          armor: Number(e.armorHp || 0),
          floor: Number(e.floor || 1),
          groundElev: e.groundElev,
        },
      });
    });
  }
  // V12：PC 路邊停放自有載具、路邊抵達小黃計程車、以及第三人稱駕駛自身載具 3D 渲染
  if (state.platform === "pc") {
    const pv = state.pcParkedVehicle;
    if (pv && pv.kind && Number.isFinite(pv.lat) && Number.isFinite(pv.lng)) {
      vehiclesFor3D.push({
        raw: {
          id: "pc_self_parked",
          kind: pv.kind,
          isHeli: pv.kind === "heli",
          isTank: pv.kind === "tank",
          isParked: true,
          wrecked: Boolean(pv.wrecked),
          isDescending: Boolean(pv.arriveEndAt && now < pv.arriveEndAt),
          lat: pv.lat,
          lng: pv.lng,
          heading: Number(pv.heading || 0),
          altitudeM: Math.max(0, Number(pv.altitudeM || 0)),
          rotorRpm: pv.wrecked ? 0 : Number(pv.rotorRpm ?? (pv.arriveEndAt && now < pv.arriveEndAt ? 0.9 : 0)),
          wheelSpinRad: Number(pv.wheelSpinRad || 0),
          hp: Math.max(0, Number(pv.hp ?? 300)),
          maxHp: Math.max(1, Number(pv.maxHp || 300)),
          armor: Number(pv.armor || 0),
          floor: 1,
        },
      });
    }
    const tx = state.pcTaxi;
    if (tx && Number.isFinite(tx.lat) && Number.isFinite(tx.lng)) {
      vehiclesFor3D.push({
        raw: {
          id: "pc_roadside_taxi",
          kind: "taxi",
          isTaxi: true,
          isParked: true,
          wrecked: Boolean(tx.wrecked),
          lat: tx.lat,
          lng: tx.lng,
          heading: Number(tx.heading || 0),
          wheelSpinRad: Number(tx.wheelSpinRad || 0),
          altitudeM: 0,
          hp: Math.max(0, Number(tx.hp ?? 320)),
          maxHp: Math.max(1, Number(tx.maxHp || 320)),
          armor: 0,
          floor: 1,
        },
      });
    }
    if (state.pcVehicleKind && state.pcCamMode === "third") {
      const selfSeatNum = Math.max(1, Math.round(Number(state.pcVehicleSeat || 1)));
      const selfSeatMeta = getPcVehicleSeatMeta(state.pcVehicleKind, selfSeatNum);
      vehiclesFor3D.push({
        raw: {
          id: "pc_self_driven",
          kind: state.pcVehicleKind,
          isHeli: state.pcVehicleKind === "heli",
          isTank: state.pcVehicleKind === "tank",
          isSelfVehicle: true,
          isMoving: (state.speedKmh || 0) > 2,
          lat: state.lat,
          lng: state.lng,
          heading: Number(state.pcVehicleHullHeading ?? state.heading ?? 0),
          hullHeading: Number(state.pcVehicleHullHeading ?? state.heading ?? 0),
          turretHeading: Number(state.pcTurretYaw ?? state.heading ?? 0),
          turretPitch: Number(state.pcTurretPitch ?? 0),
          pintleHeading: Number(state.pcPintleYaw ?? state.pcVehicleHullHeading ?? state.heading ?? 0),
          pintlePitch: Number(state.pcPintlePitch ?? 0),
          pintleFlashUntil: Number(state.pcPintleFlashUntil || 0),
          flashHardpoint: String(state.pcVehicleFlashHardpoint || ""),
          wingPodFlashUntil: Number(state.pcWingPodFlashUntil || 0),
          wingPodSide: Number(state.pcWingPodSide || 1),
          seat: selfSeatNum,
          exposedSeat: selfSeatMeta?.exposed ? selfSeatNum : 0,
          exposedRole: selfSeatMeta?.exposed ? (selfSeatMeta?.role || "") : "",
          turretDuck: Boolean(state.pcTurretDuck),
          pitchTilt: Number(state.pcVehiclePitchTilt || 0),
          rollTilt: Number(state.pcVehicleRollTilt || 0),
          steerAngle: Number(state.pcVehicleSteerAngle || 0),
          wheelSpinRad: Number(state.pcVehWheelSpinRad || 0),
          rotorRpm: Number(state.pcHeliRotorRpm ?? 0),
          recoil: Number(state.pcVehicleRecoil || 0),
          recoilUntil: Number(state.pcVehicleFlashUntil || 0),
          altitudeM: Math.max(0, Number(state.altitudeM || 0)),
          hp: Math.max(1, Number(state.pcVehicleHp || 400)),
          maxHp: Math.max(1, Number(state.pcVehicleMaxHp || 400)),
          armor: Number(state.pcVehicleArmor || 0),
          floor: 1,
        },
      });
    }
  }
  // V12：5m 內軍規 3D 空投補給箱與營區戰利品箱動態生成（零額外 Firestore 讀寫）
  const cratesFor3D = visibleCrates.slice();
  if (!inCustomRoom && state.platform === "pc" && Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    const milDrops = getMilitaryLootDrops(state.lat, state.lng, 45);
    for (let di = 0; di < milDrops.length; di++) {
      const md = milDrops[di];
      cratesFor3D.push({
        raw: {
          id: md.id,
          lat: md.lat,
          lng: md.lng,
          tier: md.tier || 4,
          isMilitaryLoot: true,
          floor: 1,
        },
      });
    }
  }
  if (!inCustomRoom && state.hasGps && Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    const addedAirdropIds = new Set();
    const tryAddAirdropCrate = (siteObj, isHardFlag = false) => {
      if (!siteObj || !siteObj.isAirdrop || siteObj.opened) return;
      if (!Number.isFinite(siteObj.lat) || !Number.isFinite(siteObj.lng)) return;
      const aid = String(siteObj.id || `${siteObj.lat.toFixed(5)}_${siteObj.lng.toFixed(5)}`);
      if (addedAirdropIds.has(aid)) return;
      const d = distMeters(state.lat, state.lng, siteObj.lat, siteObj.lng);
      if (d <= AIRDROP_LOOT_M) {
        addedAirdropIds.add(aid);
        cratesFor3D.push({
          raw: {
            id: aid,
            lat: siteObj.lat,
            lng: siteObj.lng,
            isAirdrop: true,
            isHard: Boolean(isHardFlag || siteObj.difficulty === "hard" || siteObj.isHard),
            tier: isHardFlag ? 5 : 4,
            floor: 1,
          },
        });
      }
    };
    if (state.inDungeon && state.dungeon?.site?.isAirdrop && state.dungeon.lootReady) {
      tryAddAirdropCrate(state.dungeon.site, state.dungeon.difficulty === "hard");
    }
    const allSitesForAirdrop = Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites();
    if (Array.isArray(allSitesForAirdrop)) {
      for (let ai = 0; ai < allSitesForAirdrop.length; ai++) {
        const s = allSitesForAirdrop[ai];
        if (s && s.isAirdrop) tryAddAirdropCrate(s, s.difficulty === "hard");
      }
    }
  }
  if (scene3dReady) {
    try {
      syncPcVirtualWorld3D(state, now, safeDt);
    } catch (err) {
      if (!renderArFrame._lastPcWorldErr || (now - renderArFrame._lastPcWorldErr) > 3000) {
        renderArFrame._lastPcWorldErr = now;
        console.warn("[PC 3D] syncPcVirtualWorld3D error:", err);
      }
    }
    try {
      syncPcInteriors3D(state);
    } catch (err) {
      if (!renderArFrame._lastPcIntErr || (now - renderArFrame._lastPcIntErr) > 3000) {
        renderArFrame._lastPcIntErr = now;
        console.warn("[PC 3D] syncPcInteriors3D error:", err);
      }
    }
    try {
      syncMilitaryZones3D(state, now, safeDt);
    } catch (err) {
      if (!renderArFrame._lastPcMilErr || (now - renderArFrame._lastPcMilErr) > 3000) {
        renderArFrame._lastPcMilErr = now;
        console.warn("[PC 3D] syncMilitaryZones3D error:", err);
      }
    }
    try {
      const targetsFor3D = projectedTargets.filter((t) => !t.cqbCloseRange && !t.raw?.isNest && !t.raw?.pcVehicleKind && !t.isMilitaryGuard && !t.isAaTurret);
      chars3DActive = Boolean(syncCharacters3D({ state, targets: targetsFor3D, npcs: visibleNpcs, now, dt: safeDt, sizeBoost }));
    } catch (_) {
      chars3DActive = false;
    }
    try {
      vehCrates3DActive = Boolean(syncVehiclesAndCrates3D({ state, vehicles: vehiclesFor3D, crates: cratesFor3D, now, dt: safeDt, sizeBoost }));
    } catch (_) {
      vehCrates3DActive = false;
    }
    try {
      projectiles3DActive = Boolean(syncProjectilesAndWar3D({ state, vehicles: v9?.vehicles || [], guildWar: activeGuildWar, now, dt: safeDt }));
    } catch (_) {
      projectiles3DActive = false;
    }
  }

  // 4) 更新互動 DOM 按鈕狀態＋收集 VR 精簡互動提示清單（對戰房／進行中副本與任務全面隱藏其他據點入場按鈕）
  const sitesList = inCustomRoom ? [] : (Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites());
  const vrInteractLabels = [];

  if (nearExtract) vrInteractLabels.push(`撤離 (${nearExtract.dist.toFixed(0)}m)`);

  const rzWrap = $("rz-prompt-wrap");
  const rzBtn = $("btn-join-random-zombie");
  if (rzBtn) {
    // 隨時追蹤是否離開 1.5km 隨機喪屍圈：一旦出圈或換區，立即重置關閉紀錄，確保出圈再入內會重新顯示
    const rzInfo = (!inCustomRoom && state.hasGps)
      ? isPlayerInRandomZombieRange(state, now)
      : { inRange: false, zone: null };
    if (!rzInfo.inRange || !rzInfo.zone || rzInfo.zone.status === "cleared") {
      if (state.rzPromptDismissedZoneId) state.rzPromptDismissedZoneId = "";
    } else if (state.rzPromptDismissedZoneId && state.rzPromptDismissedZoneId !== rzInfo.zone.id) {
      state.rzPromptDismissedZoneId = "";
    }

    const canShowRzPrompt = !inCustomRoom && !busyInActivity && !isSpectating && now >= state.deadUntil
      && rzInfo.inRange && rzInfo.zone && rzInfo.zone.status !== "cleared"
      && state.rzPromptDismissedZoneId !== rzInfo.zone.id;

    if (canShowRzPrompt) {
      rzWrap?.classList.remove("hidden");
      rzBtn.classList.remove("hidden");
      rzBtn.classList.toggle("locked", acLock.locked);
      setBtnHtml(rzBtn, `${pxIconHtml("biohazard", 13)} 投入區域喪屍清剿 (${escHtml(rzInfo.zone.progressText)} · 1.5km 輕度感染)`);
      vrInteractLabels.push("區域喪屍清剿");
    } else {
      rzWrap?.classList.add("hidden");
      rzBtn.classList.add("hidden");
    }
  }

  const lootBtn = $("btn-open-airdrop");
  const nearBtn = $("btn-near-dungeon");
  if (lootBtn) {
    if (!inCustomRoom && state.inDungeon && !isSpectating && state.dungeon?.site?.isAirdrop && state.dungeon.lootReady) {
      const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
      lootBtn.classList.remove("hidden");
      lootBtn.classList.toggle("locked", acLock.locked);
      setBtnHtml(
        lootBtn,
        ld <= AIRDROP_LOOT_M
          ? `${pxIconHtml("box", 13)} 開啟空投寶箱（${state.dungeon.difficulty === "hard" ? "300幣紅箱" : "200幣"}）`
          : `${pxIconHtml("box", 13)} 空投箱在 ${ld.toFixed(1)}m 外（需走近 5m）`
      );
      if (ld <= AIRDROP_LOOT_M) vrInteractLabels.push("開啟空投寶箱");
    } else {
      lootBtn.classList.add("hidden");
    }
  }

  if (nearBtn) {
    if (!inCustomRoom && !busyInActivity && !isSpectating && now >= state.deadUntil) {
      let nearest = null;
      const nearbySites = [];
      for (const s of sitesList) {
        if (!s || s.isRandomZombieZone) continue;
        const hasPoly = Boolean(Array.isArray(s.polygon) && s.polygon.length >= 3);
        const d = (s.isLargePark || (s.isZombieClearSite && hasPoly))
          ? getDistanceToLargeParkBoundary(state.lat, state.lng, s)
          : distMeters(state.lat, state.lng, s.lat, s.lng);
        const openMaxD = s.isTest
          ? 999
          : (s.isLargePark
            ? EXTRACTION_ENTRANCE_OPEN_M
            : (s.isZombieClearSite ? (hasPoly ? 5 : (s.radiusM || 120)) : SITE_OPEN_M));
        if (d <= openMaxD) {
          nearbySites.push({ site: s, dist: d, hasPoly });
          if (!nearest || d < nearest.dist) nearest = { site: s, dist: d, hasPoly };
        }
      }
      nearbySites.forEach(({ site: ns }) => {
        vrInteractLabels.push(String(ns.name || "副本據點"));
      });

      if (nearest) {
        const ns = nearest.site;
        const joinInfo = canJoinActiveSlot(ns, state, now);
        const v = getSiteVariant(ns, now);
        const safeName = escHtml(ns.name);
        const safeTag = escHtml(v.shortTag);
        if (joinInfo.hasTeamSlot) {
          nearBtn.className = "dungeon-near-btn is-join" + (acLock.locked ? " locked" : "");
          setBtnHtml(nearBtn, `${pxIconHtml("party", 13)} 加入「${safeName}」共鬥 (${nearest.dist.toFixed(1)}m) · 免鑰匙`);
        } else {
          const cls = ns.isAirdrop ? (ns.difficulty === "hard" ? "airdrop-hard" : "airdrop") : `v-${v.id}`;
          nearBtn.className = `dungeon-near-btn ${cls}` + (acLock.locked ? " locked" : "");
          const zDistTxt = nearest.hasPoly
            ? (nearest.dist <= 0.5 ? "場域內" : `邊界 ${nearest.dist.toFixed(1)}m`)
            : `${nearest.dist.toFixed(1)}m`;
          let btnHtml = "";
          if (ns.isAirdrop) {
            const k = iconKey(ns.icon || v.icon, ns.difficulty === "hard" ? "airdrop_hard" : "airdrop");
            btnHtml = `${pxIconHtml(k, 13)} ${safeName} (${nearest.dist.toFixed(1)}m) · 點擊開啟`;
          } else if (ns.isTest) {
            btnHtml = `${pxIconHtml("sparkle", 13)} ${safeName} [${safeTag}] · 無獎勵測試`;
          } else if (ns.isLargePark) {
            btnHtml = `${pxIconHtml("park", 13)} ${safeName} [${safeTag}] (${nearest.dist <= 0.5 ? "園區內" : `邊界 ${nearest.dist.toFixed(1)}m`}) · 開啟`;
          } else if (ns.isZombieClearSite) {
            btnHtml = `${pxIconHtml(iconKey(v.icon, "biohazard"), 13)} ${safeName} [${safeTag}] (${zDistTxt}) · 開啟`;
          } else {
            btnHtml = `${pxIconHtml(iconKey(v.icon, "tower"), 13)} ${safeName} [${safeTag}] (${nearest.dist.toFixed(1)}m) · 開啟`;
          }
          setBtnHtml(nearBtn, btnHtml);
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
  const canInteract = !inCustomRoom && !isSpectating && now >= state.deadUntil;
  if (nearestNpc && canInteract) vrInteractLabels.push(nearestNpc.label);
  if (nearestCrate && canInteract) vrInteractLabels.push(nearestCrate.label);

  if (crateBtn) {
    if (ctxBtn) {
      if (nearestNpc && canInteract) {
        ctxBtn.classList.remove("hidden");
        ctxBtn.classList.toggle("locked", acLock.locked);
        setBtnHtml(ctxBtn, `${pxIconHtml(nearestNpc.iconKey, 13)} ${escHtml(nearestNpc.label)}`);
      } else {
        ctxBtn.classList.add("hidden");
      }
    }
    if (nearestCrate && canInteract) {
      crateBtn.classList.remove("hidden");
      crateBtn.classList.toggle("locked", acLock.locked);
      setBtnHtml(crateBtn, `${pxIconHtml(nearestCrate.iconKey, 13)} ${escHtml(nearestCrate.label)}`);
    } else {
      crateBtn.classList.add("hidden");
    }
  } else if (ctxBtn) {
    const fallbackCtx = nearestNpc || nearestCrate;
    if (fallbackCtx && canInteract) {
      ctxBtn.classList.remove("hidden");
      ctxBtn.classList.toggle("locked", acLock.locked);
      setBtnHtml(ctxBtn, `${pxIconHtml(fallbackCtx.iconKey, 13)} ${escHtml(fallbackCtx.label)}`);
    } else {
      ctxBtn.classList.add("hidden");
    }
  }

  const projectedMeds = [];
  let nearMed = null;
  if (!inCustomRoom && Array.isArray(state.medkits)) {
    state.medkits.forEach((m) => {
      if (!m) return;
      const p = projectGeo(state, m.lat, m.lng, GROUND_FLOOR_OFFSET * 0.6, viewW, ch, zoom, 0);
      if (p.dist <= medkitPickupM && (!nearMed || p.dist < nearMed.dist)) nearMed = p;
      if (p.visible && p.dist <= 120) projectedMeds.push(p);
    });
  }
  const pickBtn = $("btn-pickup-med");
  if (pickBtn) {
    if (nearMed && !isSpectating && !inCustomRoom) {
      const daily = ensureDailyReset(state);
      const coinTag = daily.medCoinCount < MEDKIT_COIN_DAILY_MAX ? ` · +${MEDKIT_COIN_REWARD}幣` : "";
      pickBtn.classList.remove("hidden");
      pickBtn.classList.toggle("locked", acLock.locked);
      setBtnHtml(pickBtn, `${pxIconHtml("med", 13)} 拾取醫療包 (+${medkitHeal} HP${coinTag} · ${nearMed.dist.toFixed(1)}m)`);
      vrInteractLabels.push("拾取醫療包");
    } else {
      pickBtn.classList.add("hidden");
    }
  }

  // 5) 頭手分離準心與 3D 第一人稱槍口指向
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

  if (scene3dReady) setViewmodelAimOffset(chPos.normX || 0, chPos.normY || 0);

  // 5.5) 放大版半透明敵人方位圈（位於 3D 槍枝正下方圖層）
  const bgCompassCtx = getCompassLayerContext(cw, ch, dpr);
  if (bgCompassCtx) {
    const drawCompassEye = (eyeOffsetX) => {
      bgCompassCtx.save();
      bgCompassCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bgCompassCtx.translate(eyeOffsetX, 0);
      bgCompassCtx.beginPath();
      bgCompassCtx.rect(0, 0, eyeInnerW, ch);
      bgCompassCtx.clip();
      drawCrosshairCompassRing(bgCompassCtx, chPos.x, chPos.y, state, now, eyeInnerW, ch, zoom);
      bgCompassCtx.restore();
    };
    if (vrMode) {
      drawCompassEye(0);
      drawCompassEye(viewW);
    } else {
      drawCompassEye(0);
    }
  }

  const wModelId = weapon?.modelId || weapon?.id || "rifle";
  const heldThrow = state.heldThrowable || (state.fragEquipped ? "frag" : null);
  const isLauncherMode = !heldThrow && Boolean(state.rocketEquipped || weapon?.cat === "launcher" || weapon?.ammo === "40mm");
  const curMods = (!heldThrow && !state.rocketEquipped && weapon?.id) ? (state.equippedMods?.[weapon.id] || null) : null;
  const adsSpeedMult = Number(state.adsSpeedMult || (state.gasMaskOn ? 0.85 : 1.0));

  const activePcVehWeap = (state.platform === "pc" && state.pcVehicleKind) ? getActivePcVehicleWeapon(state) : null;
  const selfVehSeatMeta = (state.platform === "pc" && state.pcVehicleKind)
    ? getPcVehicleSeatMeta(state.pcVehicleKind, Number(state.pcVehicleSeat || 1))
    : null;
  const selfVehSeatRole = selfVehSeatMeta?.role || "";
  const inPcHandSeat = Boolean(state.platform === "pc" && state.pcVehicleKind && isPcSeatUsingHandWeapon(state));
  const inPcUnarmedDriver = Boolean(state.platform === "pc" && state.pcVehicleKind && !inPcHandSeat && !activePcVehWeap);
  let vmVehicleKind = "";
  if (state.platform === "pc" && state.pcVehicleKind && !inPcHandSeat) {
    const vk = state.pcVehicleKind;
    if (vk === "heli") {
      vmVehicleKind = selfVehSeatRole === "chin_gunner" ? "heli_gunner" : "heli_pilot";
    } else if (selfVehSeatRole === "pintle_gunner") {
      vmVehicleKind = "pintle_mg";
    } else if (inPcUnarmedDriver) {
      if (vk === "tank" || vk === "ifv" || vk === "apc") vmVehicleKind = "armored_driver";
      else if (vk === "motorcycle") vmVehicleKind = "motorcycle";
      else vmVehicleKind = "unarmed_driver";
    } else {
      vmVehicleKind = vk;
    }
  }
  const passengerGunLowered = Boolean(inPcHandSeat && isPcCivilianVehicle(state.pcVehicleKind) && Math.abs(Number(state.speedKmh || 0)) > 40);
  try {
    stepAndDrawWeaponFx({
      ctx, cw: viewW, ch, dt, now,
      weaponId: heldThrow || (state.rocketEquipped ? "rocket" : wModelId),
      rawWeaponId: heldThrow || (state.rocketEquipped ? "rocket" : (weapon?.id || wModelId)),
      reloadType: (!heldThrow && !state.rocketEquipped) ? (weapon?.reloadType || "") : "",
      reloadVariant: Number(state.reloadVariant || 1),
      quadLoadActive: Boolean(state.quadLoadActive),
      inspectUntil: state.inspectUntil || 0,
      inspectStartAt: state.inspectStartAt || 0,
      equippedMods: curMods, zoom,
      ironSight: Boolean(state.ironSightActive && !heldThrow && !isLauncherMode && (!state.pcVehicleKind || inPcHandSeat)),
      adsSpeedMult,
      vrMode,
      reloadingUntil: state.reloadingUntil || 0, reloadMs: state.reloadTotalMs || weapon?.reloadMs || 1500, reloadStartAt: state.reloadStartAt || 0,
      pumpReloadActive: Boolean(state.pumpReloadActive), pumpNextShellAt: state.pumpNextShellAt || 0, pumpShellIntervalMs: state.pumpShellIntervalMs || 480,
      equipUntil: state.equipUntil || 0, equipMs: state.equipMs || 600,
      actionFx: state.actionFx || null, riotActive: inPcHandSeat ? false : state.riotActive,
      hidden: now < state.deadUntil || isSpectating
        || Boolean(state.platform === "pc" && ((state.pcVehicleKind && state.pcCamMode === "third") || (state.pcBoarding && now < state.pcBoarding.endAt))),
      swayMult: state.swayMult || 1,
      leftHand: Boolean(state.leftHand),
      isSprinting: Boolean(state.moveState === "run" && !state.pcVehicleKind && !state.isCrouching && !state.isJumping && !state.firing && !state.ironSightActive && zoom <= 1),
      crouchBlend: inPcHandSeat ? 0 : Number(state.crouchBlend || 0),
      jumpOffsetM: Number(state.jumpOffsetM || 0),
      jumpVelMps: Number(state.jumpVelMps || 0),
      jumpLandDip: Number(state.jumpLandDip || 0),
      pcVehicleKind: vmVehicleKind,
      pcVehicleWeaponId: inPcHandSeat ? "" : (activePcVehWeap?.id || ""),
      pcVehicleSteerAngle: Number(state.pcVehicleSteerAngle || 0),
      passengerGunLowered,
      pcVehicleRecoil: (inPcHandSeat || state.pcVehicleFlashHardpoint === "wing_pod" || state.pcVehicleFlashHardpoint === "roof_mg" || state.pcVehicleFlashHardpoint === "bed_mg")
        ? 0
        : Number(state.pcVehicleRecoil || 0),
      pcVehicleFlashActive: Boolean(
        !inPcHandSeat && !inPcUnarmedDriver
        && state.pcVehicleKind
        && now < (state.pcVehicleFlashUntil || 0)
        && state.pcVehicleFlashHardpoint !== "wing_pod"
        && state.pcVehicleFlashHardpoint !== "roof_mg"
        && state.pcVehicleFlashHardpoint !== "bed_mg"
      ),
    });
  } catch (_) {}

  if (vrMode) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const halfW = Math.round(viewW * dpr);
    const fullH = Math.round(ch * dpr);
    if (halfW > 0 && fullH > 0) {
      ctx.drawImage(canvas, 0, 0, halfW, fullH, halfW, 0, halfW, fullH);
    }
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  const { fovH: activeFovH } = getActiveFov(viewW, ch, vrMode);

  // ── 單眼 2D AR 疊層繪製函式 ──
  const drawEyeOverlay = (eyeOffsetX) => {
    const eyeClipX = eyeOffsetX;
    const eyeClipW = eyeInnerW;
    const eyeChX = chPos.x;
    const eyeChY = chPos.y;
    const eyeBaseCx = chPos.baseCx;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.translate(eyeClipX, 0);
    ctx.beginPath();
    ctx.rect(0, 0, eyeClipW, ch);
    ctx.clip();

    // A) AI 偵測框（路人過濾虛線框；已吸附至真人玩家的框由下方 E 段精準繪製）
    if (state.aiEnabled && state.aiBoxes?.length) {
      ctx.save();
      state.aiBoxes.forEach((b) => {
        const bx = b.x * viewW, by = b.y * ch, bw = b.w * viewW, bh = b.h * ch;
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
          ctx.strokeStyle = state.aiCrowdWarn ? "rgba(250, 204, 21, 0.32)" : "rgba(46, 242, 184, 0.28)";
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
      ctx.fillRect(viewW * 0.5 - 114, 92, 228, 20);
      drawOutlinedIconText(ctx, "warn", "現場含路人干擾 · 已收緊 AI 磁吸", viewW * 0.5, 106, "#fde047", 11);
      ctx.restore();
    } else if (state.aiEnabled && isIndoorMode && state.indoorMatchMode && state.indoorMatchMode !== "generic" && !vrMode) {
      const mMetaMap = {
        clothing:           { icon: "shirt", text: "室內衣物特徵辨人 · 自動過濾旁人" },
        accessory:          { icon: "medal", text: "室內配件色塊辨人 · 自動過濾旁人" },
        clothing_accessory: { icon: "optic", text: "衣物＋配件雙重辨人 · 防撞衫過濾" },
      };
      const mm = mMetaMap[state.indoorMatchMode] || mMetaMap.clothing;
      ctx.save();
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
      ctx.fillRect(viewW * 0.5 - 114, 92, 228, 19);
      drawOutlinedIconText(ctx, mm.icon, mm.text, viewW * 0.5, 105, "#67e8f9", 11);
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
        drawOutlinedIconText(ctx, "door", `公園撤離點 (${nearExtract.dist.toFixed(1)}m)`, pEx.sx, pEx.sy - 48, "#86efac", 12);
        drawOutlinedText(ctx, `換點倒數 ${nearExtract.remTxt}`, pEx.sx, pEx.sy - 33, "#dcfce7");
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
        if (!vehCrates3DActive) drawLootCrate(ctx, c, p.sx - cwCrate / 2, p.sy - chCrate / 2, cwCrate, chCrate, now);
        ctx.font = "bold 10.5px sans-serif";
        ctx.textAlign = "center";
        const cCol = c.isNestLoot ? "#fbbf24" : (c.isRoadQuestItem ? "#fde047" : (CRATE_RADAR_COLORS[c.tier] || "#fde68a"));
        const cKey = c.isNestLoot ? "crown" : (c.isRoadQuestItem ? "optic" : "box");
        const cTxt = c.isNestLoot ? "母巢戰利品箱 (PvP 爭奪)" : (c.isRoadQuestItem ? "任務物資箱" : `T${c.tier || 1} 寶箱`);
        drawOutlinedIconText(ctx, cKey, cTxt, p.sx, p.sy - chCrate / 2 - 6, cCol, 11);
        drawOutlinedText(ctx, `${p.dist.toFixed(1)}m`, p.sx, p.sy + chCrate / 2 + 12, "#e2e8f0");
      } catch (_) {} finally { ctx.restore(); }
    });

    visibleNpcs.forEach((npcItem) => {
      const { raw: npc, p, interactR } = npcItem;
      const effD = Math.max(p.dist, 3.2);
      const sc = clamp(14 / effD, 0.34, 1.02) * Math.min(zoom, 2);
      const nw = p.w || clamp(78 * sc, 30, 108);
      const nh = p.h || clamp(98 * sc, 38, 130);
      const nx = p.sx - nw / 2, ny = p.sy - nh / 2;
      ctx.save();
      try {
        if (!chars3DActive || !npcItem._has3DRig) drawFieldNPC(ctx, npc, nx, ny, nw, nh, now, getEntityViewDir8(state, npc));
        ctx.font = "bold 10.5px sans-serif";
        ctx.textAlign = "center";
        drawOutlinedIconText(ctx, "npc", String(npc.name || "NPC"), p.sx, ny - 6, "#e9d5ff", 11);
        drawOutlinedText(ctx, p.dist <= interactR ? `${p.dist.toFixed(1)}m · 可對話` : `${p.dist.toFixed(1)}m`, p.sx, ny + nh + 12, p.dist <= interactR ? "#86efac" : "#cbd5e1");
      } catch (_) {} finally { ctx.restore(); }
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

    // E) 敵軍、喪屍母巢、載具與真人玩家標籤（含對戰房 FFA/TDM 陣營標記與 15m 近距輕量瞄準框）
    projectedTargets.forEach((t) => {
      if (t.dead || !Number.isFinite(t.sx) || !Number.isFinite(t.sy)) return;

      const x = t.sx - t.w / 2, y = t.sy - t.h / 2;
      const fd = isIndoorMode ? (Number(t.floorDiff) || 0) : 0;

      ctx.save();
      try {
        if (t.isVehicle) {
          const veh = t.raw;
          const isParkedPlayerVeh = Boolean(t.isParkedPlayerVehicle || t.isParkedTaxi);
          const vMaxHp = Math.max(1, Number(veh.maxHp || (t.isParkedTaxi ? 320 : 400)));
          const vHp = Math.max(0, Number(veh.hp ?? vMaxHp));
          const isHeli = Boolean(veh.isHeli || veh.kind === "heli");
          const isHumvee = Boolean(veh.isHumvee || veh.kind === "humvee" || veh.kind === "pickup");
          const isCharging = Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
          if (isParkedPlayerVeh) {
            if (t.wallBlocked) return;
            const aimD = Math.hypot(t.sx - eyeChX, (y + t.h * 0.45) - eyeChY);
            const showParkedBar = vHp < vMaxHp || aimD <= Math.max(t.w * 0.75, 48);
            if (!showParkedBar) return;
            const bw = Math.max(46, t.w * 0.72), barY = y - 8;
            ctx.fillStyle = "rgba(0,0,0,0.68)";
            ctx.fillRect(t.sx - bw / 2, barY, bw, 4.8);
            const ratio = clamp(vHp / vMaxHp, 0, 1);
            ctx.fillStyle = ratio <= 0.25 ? "#ef4444" : (ratio <= 0.55 ? "#f59e0b" : "#38bdf8");
            ctx.fillRect(t.sx - bw / 2, barY, bw * ratio, 4.8);
            if ((veh.armor || 0) > 0 && (veh.maxArmor || 0) > 0) {
              ctx.fillStyle = "#60a5fa";
              ctx.fillRect(t.sx - bw / 2, barY - 4.5, bw * clamp(veh.armor / veh.maxArmor, 0, 1), 3.0);
            }
            ctx.font = "bold 10px sans-serif";
            ctx.textAlign = "center";
            drawOutlinedText(ctx, `HP ${Math.round(vHp)}/${Math.round(vMaxHp)}${ratio <= 0.25 ? " [起火]" : ""}`, t.sx, barY - 6, ratio <= 0.25 ? "#fca5a5" : "#bae6fd");
            return;
          }
          if (!vehCrates3DActive) {
            ctx.save();
            try { drawArmoredVehicle(ctx, veh, x, y, t.w, t.h, now, state.lat, state.lng); }
            catch (_) { ctx.fillStyle = isHumvee ? "rgba(234, 179, 8, 0.72)" : "rgba(249, 115, 22, 0.72)"; ctx.fillRect(x, y, t.w, t.h); }
            finally { ctx.restore(); }
          }

          const bw = Math.max(46, t.w * 0.85), barY = y - 10;
          ctx.fillStyle = "rgba(0,0,0,0.78)";
          ctx.fillRect(t.sx - bw / 2, barY, bw, 5.5);
          ctx.fillStyle = isCharging ? "#fde047" : (isHeli ? "#38bdf8" : (isHumvee ? "#eab308" : "#f97316"));
          ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(vHp / vMaxHp, 0, 1), 5.5);
          if ((veh.maxArmor || 0) > 0) {
            ctx.fillStyle = "#38bdf8";
            ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp((veh.armor || 0) / veh.maxArmor, 0, 1), 3.5);
          }

          ctx.font = "bold 10.5px sans-serif";
          ctx.textAlign = "center";
          const vCol = isCharging ? "#fde047" : (isHeli ? "#bae6fd" : (isHumvee ? "#fef08a" : "#fed7aa"));
          const tierTag = veh.tier ? `[T${veh.tier}] ` : "";
          const vKey = isHeli ? "heli" : (veh.kind === "ugv" ? "ugv" : (veh.isTank ? "tank" : (isHumvee ? "vehicle" : "apc")));
          drawOutlinedIconText(ctx, vKey, `${tierTag}${veh.name || "裝甲載具"}${isCharging ? " [蓄力!]" : ""}`, t.sx, barY - ((veh.maxArmor || 0) > 0 ? 8 : 4), vCol, 11);
          drawOutlinedText(ctx, `${Math.round(t.dist)}m · HP ${Math.round(vHp)}`, t.sx, y + t.h + 12, "#e2e8f0");
          return;
        }

        if (t.isMob) {
          const mob = t.raw;

          if (mob.isNest) {
            drawZombieNestAr(ctx, mob, x, y, t.w, t.h, now);
            const pMeta = NEST_PHASE_META[mob.nestPhase] || NEST_PHASE_META.dormant;
            const bw = Math.max(68, t.w * 0.96), barY = y - 12;
            ctx.fillStyle = "rgba(0,0,0,0.82)";
            ctx.fillRect(t.sx - bw / 2, barY, bw, 6.5);
            ctx.fillStyle = pMeta.color;
            ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(mob.hp / Math.max(1, mob.maxHp), 0, 1), 6.5);
            if ((mob.maxArmor || 0) > 0 && mob.nestPhase !== "dormant") {
              ctx.fillStyle = PARTY_COLORS.shield;
              ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp((mob.armor || 0) / mob.maxArmor, 0, 1), 3.8);
            }
            ctx.font = "bold 11px sans-serif";
            ctx.textAlign = "center";
            const nCol = mob.nestPhase === "enraged" ? "#fde047" : (mob.nestPhase === "awakened" ? "#86efac" : "#e9d5ff");
            drawOutlinedIconText(ctx, iconKey(pMeta.icon, "biohazard"), `喪屍母巢 · ${pMeta.label}`, t.sx, barY - 10, nCol, 12);

            const unlockNeed = mob.unlockKills || FIXED_NEST_UNLOCK_KILLS;
            const curKills = Math.min(unlockNeed, Number(state.dungeon?.sharedKills || 0));
            const footTxt = mob.nestPhase === "dormant"
              ? `${Math.round(t.dist)}m · 護膜無敵（清剿 ${curKills}/${unlockNeed} 解鎖）`
              : `${Math.round(t.dist)}m · HP ${Math.round(mob.hp)}/${Math.round(mob.maxHp)}${mob.nestPhase === "enraged" ? " · 易傷+35%" : ""}`;
            drawOutlinedText(ctx, footTxt, t.sx, y + t.h + 14, "#f8fafc");
            return;
          }

          const mobTheme = getFloorColorTheme(fd, true);
          const mobBehindWall = Boolean(
            state.platform === "pc" && !mob.isFlying
            && (t.wallBlocked || isLineOfSightBlockedByBuilding3D(
              state.lat, state.lng, Math.max(0, Number(state.altitudeM || 0)) + (state.pcVehicleKind ? 1.85 : 1.55),
              mob.dispLat ?? mob.lat, mob.dispLng ?? mob.lng, 1.35
            ))
          );
          if (mobBehindWall) return;
          ctx.globalAlpha = mobTheme.alpha;

          const isStunned = now < (mob.stunUntil || 0);
          const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
          const isDashing = now < (mob.dashUntil || 0);
          const isEnraged = Boolean(mob.enraged || (mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35));
          const atkAge = mob.lastAttackAt ? (now - mob.lastAttackAt) : 9999;
          const isFiringNow = !isStunned && atkAge >= 0 && atkAge < 520;
          const timeToAtk = (mob.nextAttackAt && mob.nextAttackAt > now) ? (mob.nextAttackAt - now) : Infinity;
          const isMeleeMob = MELEE_MOB_KINDS.has(mob.kind);
          const isAiming = !isStunned && !isFiringNow && (
            (mob.kind === "sniper" && timeToAtk < 1200)
            || (!isMeleeMob && timeToAtk < 850)
          );
          const isThrowing = !isStunned && mob.kind === "grenadier" && timeToAtk < 950;
          const isHealing = !isStunned && mob.kind === "medic" && now < (mob.healFxUntil || 0);

          if ((!chars3DActive || !t._has3DRig) && !mobBehindWall) {
            ctx.save();
            try { drawPixelMob(ctx, mob, x, y, t.w, t.h, now, getEntityViewDir8(state, mob)); }
            catch (_) { ctx.fillStyle = "rgba(239, 68, 68, 0.72)"; ctx.fillRect(x + t.w * 0.2, y + t.h * 0.1, t.w * 0.6, t.h * 0.85); }
            finally { ctx.restore(); }
          }

          if (isFiringNow && !isMeleeMob) {
            const mx = t.sx;
            const my = y + t.h * 0.36;
            const endX = viewW * 0.5 + (t.sx - viewW * 0.5) * 0.16;
            const endY = ch * 0.86;
            if (atkAge < 220) {
              const pFly = clamp(atkAge / 170, 0, 1);
              const t0 = Math.max(0, pFly - 0.35);
              ctx.save();
              ctx.globalAlpha = clamp(1 - atkAge / 220, 0, 0.92);
              ctx.strokeStyle = mob.kind === "z_spitter" ? "#4ade80" : "#fde047";
              ctx.lineWidth = 2.2;
              ctx.lineCap = "round";
              ctx.beginPath();
              ctx.moveTo(mx + (endX - mx) * t0, my + (endY - my) * t0);
              ctx.lineTo(mx + (endX - mx) * pFly, my + (endY - my) * pFly);
              ctx.stroke();
              if (atkAge < 95) {
                ctx.fillStyle = mob.kind === "z_spitter" ? "#86efac" : "#fb923c";
                ctx.beginPath();
                ctx.arc(mx, my, clamp(t.w * 0.16, 4, 12), 0, Math.PI * 2);
                ctx.fill();
              }
              ctx.restore();
            }
          }

          const mobAimDist = Math.hypot(t.sx - eyeChX, (y + t.h * 0.45) - eyeChY);
          const mobAimed = mobAimDist <= Math.max(t.w * 0.92, 54);
          const mobDamaged = (mob.maxHp > 0 && mob.hp < mob.maxHp) || (mob.maxArmor > 0 && (mob.armor || 0) < mob.maxArmor);
          const showMobHpBar = mobAimed || mobDamaged || Boolean(mob.isBoss || mob.isRoadQuestMob);
          const bw = clamp(t.w * 0.88, 30, 68);
          const barY = isStunned ? y - 14 : y - 8;
          let mobNameY = barY - 2;
          if (showMobHpBar) {
            ctx.fillStyle = "rgba(0,0,0,0.62)";
            ctx.fillRect(t.sx - bw / 2, barY, bw, 3.6);
            ctx.fillStyle = isEnraged ? "#ef4444" : (mob.isBoss ? "#f59e0b" : (mob.isRoadQuestMob ? "#fde047" : "#e2e8f0"));
            ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(mob.hp / Math.max(1, mob.maxHp), 0, 1), 3.6);
            mobNameY = barY - 4;
            if (mob.maxArmor > 0 && (mob.armor || 0) > 0) {
              ctx.fillStyle = PARTY_COLORS.shield;
              ctx.fillRect(t.sx - bw / 2, barY - 4, bw * clamp(mob.armor / mob.maxArmor, 0, 1), 2.6);
              mobNameY = barY - 8;
            }
          }

          ctx.font = "bold 10px sans-serif";
          ctx.textAlign = "center";

          let mobColor = mobTheme.text;
          if (isFiringNow) mobColor = "#fde047";
          else if (mob.isRoadQuestMob || isCharging) mobColor = "#fde047";
          else if (isStunned) mobColor = "#93c5fd";
          else if (isEnraged) mobColor = "#fca5a5";
          else if (isThrowing) mobColor = "#fb923c";
          else if (mob.kind === "jammer") mobColor = "#67e8f9";
          else if (mob.kind === "flamer" || mob.kind === "bomber") mobColor = "#fdba74";
          else if (isAiming) mobColor = "#fde047";
          else if (isHealing) mobColor = "#4ade80";

          let stateTag = "";
          if (isCharging) stateTag = " [蓄力!]";
          else if (isStunned) stateTag = " [暈眩]";
          else if (isFiringNow) stateTag = isMeleeMob ? " [攻擊!]" : " [開火!]";
          else if (isEnraged) stateTag = " [狂暴]";
          else if (isThrowing) stateTag = " [擲彈!]";
          else if (mob.kind === "flamer" && isAiming) stateTag = " [噴火!]";
          else if (mob.kind === "jammer") stateTag = " [干擾]";
          else if (mob.kind === "drone") stateTag = " [浮空]";
          else if (mob.kind === "fpv_drone") stateTag = " [自爆機]";
          else if (mob.kind === "bomber") stateTag = " [爆衝]";
          else if (mob.kind === "wardog") stateTag = " [戰犬]";
          else if (mob.kind === "stealth") stateTag = " [迷彩]";
          else if (isAiming) stateTag = " [瞄準]";
          else if (isHealing) stateTag = " [治療]";
          else if (isDashing) stateTag = " [突進]";

          const tierLabel = mob.tier ? `[T${mob.tier}] ` : "";
          const mobIconKey = mob.isRoadQuestMob ? "optic" : (mob.isSkirmishMob ? "bolt" : (mob.isBoss ? "boss" : (mob.isZombie ? "zombie" : "skull")));
          const questPrefix = mob.isRoadQuestMob ? "任務·" : (mob.isSkirmishMob ? "遭遇·" : "");
          drawOutlinedIconText(ctx, mobIconKey, `${questPrefix}${tierLabel}${mob.name}${stateTag}`, t.sx, mobNameY, mobColor, 10);
          if (showMobHpBar) {
            drawOutlinedText(ctx, `${Math.round(t.dist)}m · HP ${mob.hp}`, t.sx, y + t.h + 12, "#e2e8f0");
          } else {
            drawOutlinedText(ctx, `${Math.round(t.dist)}m`, t.sx, y + t.h + 12, "#cbd5e1");
          }
          return;
        }

        if (t.wallBlocked) {
          // 敵方目標在牆後時不顯示透視外框、名牌或血條；僅隊友保留極簡無框提示
          if (t.isAlly) {
            ctx.globalAlpha = 0.58;
            ctx.font = "bold 10px sans-serif";
            ctx.textAlign = "center";
            const allyPlat = t.raw.platform === "pc" ? "[PC] " : "[AR] ";
            drawOutlinedText(ctx, `[隊] ${allyPlat}${t.raw.codename || "隊友"} · ${Math.round(t.dist)}m`, t.sx, y - 4, "#93c5fd");
          }
          return;
        }

        const pTheme = getFloorColorTheme(fd, false);
        if (!t.isAlly && !t.isTest) ctx.globalAlpha = t.crossFloorVisualLock ? 0.96 : pTheme.alpha;

        const hasShield = Boolean(t.raw.shieldOn || t.raw.npcSafe || (t.raw.riotActive && (t.raw.riotHp || 0) > 0));
        const hasArmor = (t.raw.armorHp || 0) > 0;
        const hasHelmet = (t.raw.helmetHp || 0) > 0;
        const isPlayerFiring = !t.isTest && (now < (t.raw.localFireUntil || 0) || (t.raw.lastFireAt && (now - t.raw.lastFireAt) < 750));

        if (t.isTest) {
          if (!chars3DActive || !t._has3DRig) {
            drawPixelMob(ctx, {
              id: t.raw.id || "test_dummy", kind: (t.raw.riotActive && (t.raw.riotHp || 0) > 0) ? "shield" : (t.raw.kind || "grunt"),
              name: t.raw.codename || "測試標靶", hp: t.raw.hp ?? 100, maxHp: t.raw.maxHp ?? 100,
              armor: t.raw.riotActive ? (t.raw.riotHp || 0) : (t.raw.armorHp || 0), maxArmor: t.raw.riotActive ? 180 : 200, isBoss: false,
            }, x, y, t.w, t.h, now, "front");
          }
          ctx.strokeStyle = "rgba(250, 204, 21, 0.35)";
          ctx.lineWidth = 1;
          const headY = y + t.h * 0.26, legY = y + t.h * 0.68;
          ctx.beginPath();
          ctx.moveTo(x + 2, headY); ctx.lineTo(x + 9, headY);
          ctx.moveTo(x + t.w - 9, headY); ctx.lineTo(x + t.w - 2, headY);
          ctx.moveTo(x + 2, legY); ctx.lineTo(x + 9, legY);
          ctx.moveTo(x + t.w - 9, legY); ctx.lineTo(x + t.w - 2, legY);
          ctx.stroke();
        } else if ((!chars3DActive || !t._has3DRig) && !t.cqbCloseRange) {
          drawPlayerAvatar(ctx, t.raw, x, y, t.w, t.h, now, getEntityViewDir8(state, t.raw), t.isAlly);
        }

        // §3.2 窗戶／天台探頭反光（stance === "peek" 且距離 >= 35m）
        if (!t.isTest && !t.isAlly && t.raw?.stance === "peek" && t.dist >= 35) {
          const gPulse = 0.55 + 0.45 * Math.sin(now * 0.018);
          const gx = t.sx + t.w * 0.08;
          const gy = y + t.h * 0.22;
          const gr = clamp(t.w * 0.24, 6, 18) * gPulse;
          ctx.save();
          ctx.strokeStyle = `rgba(254, 249, 195, ${0.85 * gPulse})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(gx - gr, gy); ctx.lineTo(gx + gr, gy);
          ctx.moveTo(gx, gy - gr); ctx.lineTo(gx, gy + gr);
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(gx, gy, Math.max(2, gr * 0.25), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // §3.6 手機 AR 條件式全息樹幹掩體投影（僅在手機端看到 PC 玩家位於公園／林地內時顯示半透明青綠全息樹幹）
        if (state.platform !== "pc" && !t.isTest && t.raw?.platform === "pc" && t.dist <= 95 && Number.isFinite(t.raw.lat) && Number.isFinite(t.raw.lng)) {
          const lus = getCachedLanduses();
          const inTreeArea = Array.isArray(lus) && lus.some((lu) =>
            (lu.kind === "forest" || lu.kind === "grass")
            && t.raw.lat >= lu.minLat && t.raw.lat <= lu.maxLat
            && t.raw.lng >= lu.minLng && t.raw.lng <= lu.maxLng
          );
          if (inTreeArea) {
            const tw = clamp(t.w * 0.34, 8, 26);
            const th = clamp(t.h * 1.35, 34, 150);
            const tx = x - tw * 0.55;
            const ty = y + t.h - th;
            ctx.save();
            ctx.fillStyle = "rgba(45, 212, 191, 0.18)";
            ctx.strokeStyle = "rgba(94, 234, 212, 0.52)";
            ctx.lineWidth = 1.1;
            ctx.fillRect(tx, ty, tw, th);
            ctx.strokeRect(tx, ty, tw, th);
            ctx.restore();
          }
        }

        const tracerAge = t.raw.localFireTracerAt ? (now - t.raw.localFireTracerAt) : 9999;
        const showAutoBurst = Boolean(t.raw.fireAuto && isPlayerFiring && tracerAge >= 0 && tracerAge < 900);
        const showSingleTracer = tracerAge >= 0 && tracerAge < 200;
        if (!t.isTest && (showSingleTracer || showAutoBurst)) {
          const cycleDur = showAutoBurst ? 155 : 200;
          const elapsed = showAutoBurst ? (tracerAge % cycleDur) : tracerAge;
          const pFly = clamp(elapsed / (cycleDur * 0.72), 0, 1);
          const alpha = clamp(1 - elapsed / cycleDur, 0, 1);
          const mx = t.sx, my = y + t.h * 0.36;

          let endX = viewW * 0.5 + (t.sx - viewW * 0.5) * 0.12;
          let endY = ch * 0.88;
          if (Number.isFinite(t.raw.fireToLat) && Number.isFinite(t.raw.fireToLng)) {
            const toSelfDist = distMeters(state.lat, state.lng, t.raw.fireToLat, t.raw.fireToLng);
            if (toSelfDist > 3.2) {
              const toFloorDiff = isIndoorMode ? (Number(t.raw.fireToFloor ?? t.raw.floor ?? 1) - (state.floor || 1)) : 0;
              const pTo = projectGeo(state, t.raw.fireToLat, t.raw.fireToLng, toFloorDiff, viewW, ch, zoom, (t.elevDiffM || 0) + 1.1);
              if (pTo.sx > -9000) {
                endX = pTo.sx;
                endY = pTo.sy;
              } else {
                const dBear = diffDeg(bearingDeg(state.lat, state.lng, t.raw.fireToLat, t.raw.fireToLng), state.heading);
                endX = viewW * 0.5 + Math.sin(toRad(dBear)) * viewW * 0.75;
                endY = ch * 0.92;
              }
            }
          }

          const t0 = Math.max(0, pFly - 0.30);
          const isSil = Boolean(t.raw.fireSilenced);
          ctx.save();
          ctx.globalAlpha = alpha * (isSil ? 0.52 : 0.88);
          ctx.strokeStyle = t.isAlly ? "#7dd3fc" : (isSil ? "#cbd5e1" : "#fde047");
          ctx.lineWidth = isSil ? 1.3 : 2.0;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(mx + (endX - mx) * t0, my + (endY - my) * t0);
          ctx.lineTo(mx + (endX - mx) * pFly, my + (endY - my) * pFly);
          ctx.stroke();
          if (!isSil && elapsed < 70) {
            ctx.fillStyle = "#fb923c";
            ctx.beginPath();
            ctx.arc(mx, my, clamp(t.w * 0.14, 3.5, 11), 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
        }

        const isTdmRoom = inCustomRoom && state.customRoom?.mode === "tdm";
        const col = t.isAlly
          ? PARTY_COLORS.ally
          : (hasShield ? PARTY_COLORS.shield : (t.aiSnapped ? "#2ef2b8" : pTheme.main));

        // 取消所有突兀外框線，僅保留無框名牌與瞄準／受擊時才顯現的極簡細血條
        const playerAimDist = Math.hypot(t.sx - eyeChX, (y + t.h * 0.45) - eyeChY);
        const playerAimed = playerAimDist <= Math.max(t.w * 0.9, 54);
        const playerDamaged = (t.raw.hp ?? 100) < 100 || now < (t.raw.lastHitAt || 0) + 4500;
        const showPlayerHpBar = Boolean(t.isAlly || t.isTest || playerAimed || playerDamaged);

        let topBarY = y - 6;
        if (showPlayerHpBar) {
          const bw = clamp(t.w * 0.85, 28, 66);
          ctx.fillStyle = "rgba(0,0,0,0.58)";
          ctx.fillRect(t.sx - bw / 2, y - 7, bw, 3.4);
          ctx.fillStyle = t.isAlly ? PARTY_COLORS.ally : pTheme.main;
          ctx.fillRect(t.sx - bw / 2, y - 7, bw * clamp((t.raw.hp ?? 100) / 100, 0, 1), 3.4);
          topBarY = y - 10;
          if (hasArmor) {
            ctx.fillStyle = "#38bdf8";
            ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp((t.raw.armorHp || 0) / 200, 0, 1), 2.5);
            topBarY -= 3.5;
          }
          if (t.raw.riotActive && (t.raw.riotHp || 0) > 0) {
            ctx.fillStyle = PARTY_COLORS.shield;
            ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp(t.raw.riotHp / riotMaxHp, 0, 1), 2.5);
            topBarY -= 3.5;
          }
        }

        const eqMedal = !t.isTest && t.raw.equippedMedal ? getMedalMeta(t.raw.equippedMedal) : null;
        if (eqMedal) {
          const mName = String(eqMedal.name || "");
          ctx.save();
          ctx.globalAlpha = t.isAlly ? 0.96 : pTheme.alpha;
          ctx.font = "bold 9.5px sans-serif";
          const mIcoSz = 10;
          const mW = ctx.measureText(mName).width + mIcoSz + 13;
          const mX = t.sx - mW / 2;
          const mY = topBarY - 26;
          try { pxIconCanvas(ctx, iconKey(eqMedal.icon, "medal"), Math.round(mX + 4), Math.round(mY + 1.5), mIcoSz); } catch (_) {}
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          drawOutlinedText(ctx, mName, mX + 4 + mIcoSz + 3, mY + 6.5, eqMedal.color || "#fde047", "rgba(0,0,0,0.82)", 2.2);
          ctx.restore();
        }

        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        const nameCol = isPlayerFiring ? "#fde047" : (t.isAlly ? "#e0f2fe" : pTheme.text);
        let prefix = "";
        if (isTdmRoom) {
          prefix = t.raw.customRoomTeam === "red" ? "[紅] " : (t.raw.customRoomTeam === "blue" ? "[藍] " : "[房] ");
        } else if (inCustomRoom) {
          prefix = "[FFA] ";
        } else {
          prefix = t.isAlly ? "[隊] " : (t.raw.inExtraction ? "[突圍] " : (t.aiSnapped ? (t.clothingMatchPct > 0 ? "[特徵] " : "[AI] ") : ""));
        }
        const platTag = t.isTest ? "" : (t.raw.platform === "pc" ? "[PC] " : "[AR] ");
        const guildTag = t.raw.guildName ? `[${String(t.raw.guildName).slice(0, 10)}] ` : "";
        const elevTag = !isIndoorMode && Math.abs(t.elevDiffM || 0) >= 2 ? ` [高${t.elevDiffM > 0 ? "+" : ""}${Math.round(t.elevDiffM)}m]` : "";
        const shMark = t.raw.npcSafe ? " [任務保護]" : (hasShield ? " [盾]" : "");
        const helmMark = hasHelmet ? " [盔]" : "";
        const coverMark = t.isAlly && t.raw.inCover && !t.raw.peeking ? " [掩體]" : "";
        const peekMark = t.raw.peeking ? " [探頭]" : "";
        const fireMark = isPlayerFiring ? " [開火]" : "";
        drawOutlinedText(ctx, `${prefix}${platTag}${guildTag}${t.raw.codename || (t.isAlly ? "隊友" : "敵人")}${elevTag}${helmMark}${shMark}${coverMark}${peekMark}${fireMark}`, t.sx, topBarY - 2, nameCol);
        const lockSuffix = t.crossFloorVisualLock
          ? " · 樓道鎖定"
          : (t.clothingMatchPct > 0 ? ` · 特徵 ${t.clothingMatchPct}%` : " · AI鎖定");
        const distLabel = t.aiSnapped && t.aiDistM
          ? `${t.aiDistM.toFixed(1)}m${lockSuffix}`
          : `${Math.round(t.dist)}m${!t.isTest && (t.raw.accuracy || 0) >= 18 ? ` (±${Math.round(t.raw.accuracy)}m)` : ""}`;
        drawOutlinedText(ctx, distLabel, t.sx, y + t.h + 12, col);
      } catch (_) {} finally { ctx.restore(); }
    });

    // F) 飛行與落地實體手榴彈、火箭、爆炸、煙霧與曳光彈道
    ctx.save();
    try {
      const allGrenades = Array.isArray(state.flyingGrenades) ? state.flyingGrenades : [];
      const grenWarnR = getCompassRingRadius(eyeClipW, ch, vrMode) + (vrMode ? 18 : 22);
      allGrenades.forEach((g) => {
        if (!g) return;
        if (isIndoorMode && g.floor != null && Math.round(Number(g.floor)) !== Math.round(Number(state.floor || 1))) return;
        const flightEnd = g.landedAt || g.detonateAt;
        const flyProg = clamp((now - g.startMs) / Math.max(1, flightEnd - g.startMs), 0, 1);
        const startZ = -0.12, endZ = GROUND_FLOOR_OFFSET;
        const arcPeak = clamp(0.55 + ((typeof g.pitch === "number" ? g.pitch : 0) / 35) * 0.95, 0.14, 1.85);
        const curZ = flyProg < 1 ? (startZ + (endZ - startZ) * flyProg + Math.sin(flyProg * Math.PI) * arcPeak) : endZ;
        const curLat = g.fromLat + (g.lat - g.fromLat) * flyProg;
        const curLng = g.fromLng + (g.lng - g.fromLng) * flyProg;
        const pCur = projectGeo(state, curLat, curLng, curZ, viewW, ch, zoom, 0);
        const pEnd = projectGeo(state, g.lat, g.lng, endZ, viewW, ch, zoom, 0);
        const gCol = g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#cbd5e1");
        const gKey = g.type === "flash" ? "flash" : (g.type === "frag" ? "frag" : "smoke");
        const remainSec = Math.max(0, (g.detonateAt - now) / 1000).toFixed(1);

        if (pEnd.visible) {
          ctx.save();
          ctx.strokeStyle = gCol;
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = g.type === "frag" ? 1.8 : 1.4;
          ctx.beginPath();
          ctx.arc(pEnd.sx, pEnd.sy, g.type === "frag" ? 22 : 16, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          ctx.font = "bold 11px sans-serif";
          drawOutlinedIconText(ctx, gKey, `${remainSec}s`, pEnd.sx, pEnd.sy - 22, gCol, 11);
        }
        if (pCur.visible) {
          drawPhysicalGrenade(ctx, pCur.sx, pCur.sy, g, now);
        } else if (g.type === "frag" && pEnd.dist <= FRAG_BLAST_M * 1.4) {
          const relG = diffDeg(bearingDeg(state.lat, state.lng, g.lat, g.lng), state.heading || 0);
          const ang = toRad(relG - 90);
          const wx = eyeChX + Math.cos(ang) * grenWarnR;
          const wy = eyeChY + Math.sin(ang) * grenWarnR;
          ctx.save();
          ctx.font = "bold 11px sans-serif";
          drawOutlinedIconText(ctx, "frag", `${Math.round(pEnd.dist)}m`, wx, wy, "#ef4444", 11);
          ctx.restore();
        }
      });

      if (!projectiles3DActive) {
        (state.flyingRockets || []).forEach((rk) => {
          if (!rk) return;
          const prog = clamp((now - rk.startMs) / Math.max(1, rk.detonateAt - rk.startMs), 0, 1);
          const tp = Math.max(0, prog - 0.14);
          const pCur = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * prog, rk.fromLng + (rk.lng - rk.fromLng) * prog, Math.sin(prog * Math.PI) * 0.9, viewW, ch, zoom, 0);
          const pTail = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * tp, rk.fromLng + (rk.lng - rk.fromLng) * tp, Math.sin(tp * Math.PI) * 0.9, viewW, ch, zoom, 0);
          if (pCur.visible) {
            ctx.save();
            ctx.strokeStyle = "rgba(251, 146, 60, 0.85)"; ctx.lineWidth = 3;
            ctx.beginPath(); ctx.moveTo(pTail.sx, pTail.sy); ctx.lineTo(pCur.sx, pCur.sy); ctx.stroke();
            ctx.fillStyle = "#fff7ed"; ctx.beginPath(); ctx.arc(pCur.sx, pCur.sy, 5, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
          }
        });

        (state.explosions || []).forEach((ex) => {
          if (!ex) return;
          const prog = clamp((now - ex.startMs) / Math.max(1, ex.endMs - ex.startMs), 0, 1);
          const p = projectGeo(state, ex.lat, ex.lng, GROUND_FLOOR_OFFSET * 0.6, viewW, ch, zoom, 0);
          if (!p.visible && p.dist > rocketBlastM) return;
          const cxEx = p.dist < 2 ? viewW / 2 : p.sx, cyEx = p.dist < 2 ? ch / 2 : p.sy;
          const maxR = clamp((24 / Math.max(p.dist, 2)) * 85, 36, 220);
          ctx.save(); ctx.globalAlpha = 1 - prog;
          ctx.fillStyle = "rgba(251, 146, 60, 0.55)"; ctx.beginPath(); ctx.arc(cxEx, cyEx, maxR * prog, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = "#fef08a"; ctx.lineWidth = 4 * (1 - prog); ctx.stroke();
          ctx.restore();
        });
      }

      // V12-B：工會據點戰 AR 節點／核心／指揮官光柱信標文字標記
      if (activeGuildWar && activeGuildWar.phase !== "ended") {
        (activeGuildWar.nodes || []).forEach((nd) => {
          if (!nd) return;
          const p = projectGeo(state, nd.lat, nd.lng, 1.8, viewW, ch, zoom, 0);
          if (!p.visible || p.dist > 260) return;
          const col = nd.captured ? "#4ade80" : "#facc15";
          const stTxt = nd.captured ? "已佔領" : `${Math.round(nd.capturePct || 0)}% · HP ${Math.round(nd.hp)}`;
          drawOutlinedIconText(ctx, "flag", `${nd.label} (${Math.round(p.dist)}m · ${stTxt})`, p.sx, p.sy, col, 11);
        });
        if (activeGuildWar.core) {
          const c = activeGuildWar.core;
          const p = projectGeo(state, c.lat, c.lng, 2.4, viewW, ch, zoom, 0);
          if (p.visible && p.dist <= 300) {
            const col = c.shieldBroken ? "#ef4444" : "#38bdf8";
            const stTxt = c.shieldBroken ? `護盾破除 · ${Math.round(c.capturePct || 0)}%` : "護盾保護中（先奪外圍節點）";
            drawOutlinedIconText(ctx, "fortress", `${c.label} (${Math.round(p.dist)}m · ${stTxt})`, p.sx, p.sy, col, 12);
          }
        }
        getGuildWarBeacons(now).forEach((bc) => {
          const p = projectGeo(state, bc.lat, bc.lng, 5.0, viewW, ch, zoom, 0);
          if (!p.visible || p.dist > 320) return;
          const secLeft = Math.max(1, Math.ceil((bc.expiresAt - now) / 1000));
          drawOutlinedIconText(ctx, "sparkle", `[${bc.label}] ${bc.byName} (${Math.round(p.dist)}m · ${secLeft}s)`, p.sx, p.sy, bc.color || "#facc15", 11);
        });
      }

      // V12-B：標槍 (R05) ／ NLAW (R09) 載具與直升機鎖定框＋進度環 HUD
      const curProf = (isLauncherMode && weapon) ? getLauncherBallisticProfile(weapon.id, weapon.ammo === "40mm") : null;
      if (curProf?.lockCapable) {
        const lProg = clamp(Number(state.launcherLockProgress || 0), 0, 1);
        const lReady = Boolean(state.launcherLockReady);
        const lCol = lReady ? "#ef4444" : (lProg > 0 ? "#facc15" : "rgba(56,189,248,0.72)");
        const boxR = lReady ? 34 : (46 - lProg * 12);
        ctx.save();
        ctx.strokeStyle = lCol;
        ctx.lineWidth = lReady ? 2.6 : 1.8;
        ctx.strokeRect(eyeChX - boxR, eyeChY - boxR, boxR * 2, boxR * 2);
        if (lProg > 0) {
          ctx.beginPath();
          ctx.arc(eyeChX, eyeChY, boxR + 8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lProg);
          ctx.stroke();
        }
        ctx.font = "bold 11px sans-serif";
        ctx.textAlign = "center";
        const lockTitle = lReady
          ? `${curProf.name} 已鎖定【${state.launcherLockTargetName || "載具"}】· 攻頂就緒`
          : (lProg > 0
            ? `鎖定中 ${Math.round(lProg * 100)}% · ${state.launcherLockTargetName || "載具"}`
            : `${curProf.name} 瞄準載具／直升機開始鎖定`);
        drawOutlinedText(ctx, lockTitle, eyeChX, eyeChY - boxR - 14, lCol);
        ctx.restore();
      }

      (state.smokes || []).forEach((s) => {
        if (!s) return;
        const p = projectGeo(state, s.lat, s.lng, GROUND_FLOOR_OFFSET * 0.5, viewW, ch, zoom, 0);
        if (!p.visible || p.dist > 80) return;
        const rad = clamp((14 / Math.max(p.dist, 2)) * 90, 24, 150);
        ctx.fillStyle = "rgba(180, 192, 198, 0.88)";
        for (let i = -2; i <= 2; i++) ctx.fillRect(p.sx + i * rad * 0.25 - rad * 0.25, p.sy - rad * 0.45 + (i % 2) * 10, rad * 0.5, rad * 0.85);
      });

      (state.tracers || []).forEach((tr) => {
        if (!tr) return;
        const totalDur = tr.label ? 240 : 180;
        const remain = Math.max(0, tr.endMs - now);
        const age = clamp(1 - remain / totalDur, 0, 1);
        const arcLift = Math.min(28, Math.max(0, Number(tr.dropPx) || 0) * 0.42);

        const evalPt = (u) => {
          const x = tr.x1 + (tr.x2 - tr.x1) * u;
          const y = tr.y1 + (tr.y2 - tr.y1) * u - Math.sin(u * Math.PI) * arcLift;
          return { x, y };
        };

        ctx.save();
        if (!tr.skipLine && age < 0.46) {
          const flyT = clamp(age / 0.32, 0, 1);
          const headT = 0.16 + flyT * 0.84, tailT = Math.max(0.10, headT - 0.24);
          const p0 = evalPt(tailT);
          const pm = evalPt((tailT + headT) * 0.5);
          const p1 = evalPt(headT);
          const grad = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
          grad.addColorStop(0, "rgba(255, 255, 255, 0)"); grad.addColorStop(0.55, tr.color); grad.addColorStop(1, "#ffffff");
          ctx.globalAlpha = clamp((0.46 - age) / 0.30, 0, 0.92);
          ctx.strokeStyle = grad; ctx.lineWidth = 1.8; ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          if (arcLift > 1) ctx.quadraticCurveTo(pm.x, pm.y, p1.x, p1.y);
          else ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
        if (age >= 0.16 && age < 0.72) {
          const sparkA = clamp(1 - (age - 0.16) / 0.56, 0, 1);
          const spR = 2.5 + (age - 0.16) * 14;
          ctx.globalAlpha = sparkA * 0.92;
          ctx.fillStyle = tr.color; ctx.beginPath(); ctx.arc(tr.x2, tr.y2, 2.6 * sparkA + 1, 0, Math.PI * 2); ctx.fill();
          if (tr.label) {
            ctx.strokeStyle = "#fef08a"; ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(tr.x2 - spR, tr.y2 - spR * 0.5); ctx.lineTo(tr.x2 + spR, tr.y2 + spR * 0.5);
            ctx.moveTo(tr.x2 + spR * 0.7, tr.y2 - spR * 0.8); ctx.lineTo(tr.x2 - spR * 0.7, tr.y2 + spR * 0.8);
            ctx.stroke();
          }
        }
        if (tr.label) {
          ctx.globalAlpha = clamp(remain / 170, 0, 1);
          ctx.font = "bold 11.5px sans-serif"; ctx.textAlign = "center";
          drawOutlinedText(ctx, tr.label, tr.x2, tr.y2 - 8 - age * 14, tr.color);
        }
        ctx.restore();
      });
    } catch (_) {} finally { ctx.restore(); }

    // F.5) V11.5 喪屍感染區毒霧與防毒面具視野疊層（每眼獨立繪製，VR 雙眼同步，位於準心之下）
    const infSeverity = state.infectionSeverity || "none";
    if (state.gasMaskOn || (infSeverity && infSeverity !== "none")) {
      try {
        drawGasMaskOverlay(ctx, eyeClipW, ch, {
          maskOn: Boolean(state.gasMaskOn),
          severity: infSeverity,
          filterPct: Number(state.gasFilterPct ?? 100),
          now,
        });
      } catch (_) {}
    }

    // G) 頭手分離腰射參考點
    if (chPos.splitActive && !chPos.isAiming) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.42)"; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(eyeBaseCx, chPos.baseCy, 3.5, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    // H) 準心、真 3D 機瞄準星點／2D 備援機瞄、倍鏡密位線、投擲／榴彈爆圈與彈藥讀數
    ctx.save();
    try {
      if (heldThrow) {
        const meta = THROW_META[heldThrow] || THROW_META.frag;
        const aim = getEffectiveBallisticAim(state, activeFovH);
        const aimDist = clamp(state.throwPreviewDist ?? calcPitchThrowDist(aim.effPitch), 2, 30);
        const errM = calcImpactScatterRadiusM(aimDist, true, null, state);
        const rangedName = state.throwLockedName || "";
        const rangedDist = Number(state.throwTargetDist || 0);
        const danger = heldThrow === "frag" && aimDist <= FRAG_BLAST_M;
        const distMatch = rangedDist > 0 && Math.abs(aimDist - rangedDist) <= Math.max(2, errM);
        const col = danger ? "#ff4d5e" : (distMatch ? "#4ade80" : meta.color);
        const ringR = clamp((meta.blastM / Math.max(aimDist, 6)) * 78, 16, 74);
        const errR = clamp(ringR * (errM / Math.max(1, meta.blastM)), 4, ringR * 0.92);

        ctx.strokeStyle = col;
        ctx.fillStyle = danger ? "rgba(255,77,94,0.14)" : (distMatch ? "rgba(74,222,128,0.12)" : "rgba(56,189,248,0.10)");
        ctx.setLineDash([5, 4]); ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(eyeChX, eyeChY, ringR, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);

        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.58)"; ctx.lineWidth = 1.1; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.arc(eyeChX, eyeChY, errR, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(eyeChX - 11, eyeChY); ctx.lineTo(eyeChX - 3, eyeChY);
        ctx.moveTo(eyeChX + 3, eyeChY); ctx.lineTo(eyeChX + 11, eyeChY);
        ctx.moveTo(eyeChX, eyeChY - 11); ctx.lineTo(eyeChX, eyeChY - 3);
        ctx.moveTo(eyeChX, eyeChY + 3); ctx.lineTo(eyeChX, eyeChY + 11);
        ctx.stroke();

        ctx.font = "bold 11.5px sans-serif"; ctx.textBaseline = "top";
        const ctrlTag = chPos.splitActive ? "搖桿/仰角" : "仰角";
        const estSelfDmg = danger ? calcRocketDamage(aimDist, FRAG_BLAST_M, 95, 35) : 0;
        const subKey = danger ? "warn" : iconKey(meta.icon, "frag");
        const subTxt = danger
          ? `過近 ${aimDist}m · 預估自傷 -${estSelfDmg} HP`
          : (rangedName && rangedDist > 0
            ? `落點 ${aimDist}m (±${errM}m) · 測距 ${rangedName} ${rangedDist}m`
            : `${meta.name} · ${ctrlTag}落點 ${aimDist}m (±${errM}m)`);
        drawOutlinedIconText(ctx, subKey, subTxt, eyeChX, eyeChY + Math.max(ringR + 14, 38), col, 12);
      } else if (isLauncherMode) {
        const lMeta = getLauncherRangeMeta(weapon);
        const aim = getEffectiveBallisticAim(state, activeFovH);
        const aimDist = clamp(state.launcherPreviewDist ?? state.rocketDist ?? calcPitchLauncherDist(aim.effPitch, weapon), lMeta.minDist, lMeta.maxDist);
        const errM = calcImpactScatterRadiusM(aimDist, false, weapon, state);
        const blastM = lMeta.blastM;
        const rangedName = state.launcherLockedName || "";
        const rangedDist = Number(state.launcherTargetDist || 0);
        const danger = aimDist <= blastM;
        const distMatch = rangedDist > 0 && Math.abs(aimDist - rangedDist) <= Math.max(3, errM);
        const col = danger ? "#ff4d5e" : (distMatch ? "#4ade80" : "#fb923c");
        const ringR = clamp((blastM / Math.max(aimDist, 8)) * 92, 18, 86);
        const errR = clamp(ringR * (errM / Math.max(1, blastM)), 4, ringR * 0.94);

        ctx.strokeStyle = col;
        ctx.fillStyle = danger ? "rgba(255,77,94,0.14)" : (distMatch ? "rgba(74,222,128,0.12)" : "rgba(251,146,60,0.12)");
        ctx.setLineDash([6, 4]); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(eyeChX, eyeChY, ringR, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);

        ctx.save();
        ctx.strokeStyle = "rgba(253, 224, 71, 0.62)"; ctx.lineWidth = 1.2; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.arc(eyeChX, eyeChY, errR, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(eyeChX - 14, eyeChY); ctx.lineTo(eyeChX - 4, eyeChY);
        ctx.moveTo(eyeChX + 4, eyeChY); ctx.lineTo(eyeChX + 14, eyeChY);
        ctx.moveTo(eyeChX, eyeChY - 14); ctx.lineTo(eyeChX, eyeChY - 4);
        ctx.moveTo(eyeChX, eyeChY + 4); ctx.lineTo(eyeChX, eyeChY + 14);
        ctx.stroke();

        ctx.font = "bold 11.5px sans-serif"; ctx.textBaseline = "top";
        const ctrlTag = chPos.splitActive ? "搖桿/仰角" : "仰角";
        const estSelfDmg = danger ? calcRocketDamage(aimDist, blastM, 90, 35) : 0;
        const subKey = danger ? "warn" : iconKey(lMeta.icon, "rocket");
        const subTxt = danger
          ? `過近 ${aimDist}m · 預估誤傷自己 -${estSelfDmg} HP`
          : (rangedName && rangedDist > 0
            ? `落點 ${aimDist}m (±${errM}m) · 測距 ${rangedName} ${rangedDist}m`
            : `${lMeta.label} · ${ctrlTag}落點 ${aimDist}m (±${errM}m)`);
        drawOutlinedIconText(ctx, subKey, subTxt, eyeChX, eyeChY + Math.max(ringR + 18, 44), col, 12);

        const curAmmo = state.ammo[state.weaponIdx] ?? 0;
        const reserveAmmo = state.devTestMode ? "∞" : (lMeta.isGrenadeLauncher ? (state.ammoReserve?.["40mm"] ?? 0) : (state.rockets ?? 0));
        const isReloading = (state.reloadingUntil || 0) > now;
        const isShellReloading = Boolean(state.pumpReloadActive && isReloading);
        const rawAmmoText = isShellReloading
          ? (curAmmo > 0 ? `裝彈 ${curAmmo}/${weapon?.mag || 6}（可開火）` : `裝彈 ${curAmmo}/${weapon?.mag || 6}`)
          : (isReloading ? `裝填 ${((state.reloadingUntil - now) / 1000).toFixed(1)}s` : `${curAmmo}/${reserveAmmo}`);
        const ammoText = dedupeReserveAmmoText(rawAmmoText);
        const ammoX = eyeChX + Math.max(ringR, 26) + 12;
        ctx.font = isReloading ? "800 13px ui-monospace, SFMono-Regular, monospace" : "800 17px ui-monospace, SFMono-Regular, monospace";
        ctx.textAlign = "left"; ctx.textBaseline = "middle";
        drawOutlinedText(ctx, ammoText, ammoX, eyeChY, isShellReloading ? "#fde047" : (isReloading ? "#facc15" : (curAmmo === 0 ? "#ff4d5e" : "#fed7aa")), "rgba(0,0,0,0.78)", 3);
      } else if (state.platform === "pc" && state.pcVehicleKind && activePcVehWeap) {
        // V12 階段二：載具獨立座位準心系統（1 號直升機固定翼掛火箭十字／2 號主砲與 30mm 機鼻砲追蹤 pcTurretYaw／車頂機槍追蹤 pcPintleYaw，徹底解耦）
        const vZoom = Math.max(1, Number(state.pcVehicleZoom || 1));
        const vehFovH = activeFovH / vZoom;
        const pxPerDegX = eyeClipW / Math.max(12, vehFovH);
        const pxPerDegY = ch / Math.max(10, vehFovH * (ch / Math.max(1, eyeClipW)));
        const isHeliPilotRocket = state.pcVehicleKind === "heli" && selfVehSeatRole === "driver" && activePcVehWeap.hardpoint === "wing_pod";
        const isPintleReticle = activePcVehWeap.hardpoint === "roof_mg" || activePcVehWeap.hardpoint === "bed_mg";

        ctx.save();
        if (isHeliPilotRocket) {
          // 直升機 1 號駕駛座：僅繪製固定前向 4 連裝外掛火箭彈預測十字，絕不出現機鼻 30mm 機砲準心
          const noseDelta = diffDeg(Number(state.pcVehicleHullHeading ?? state.heading ?? 0), Number(state.heading || 0));
          const noseX = clamp(eyeChX + noseDelta * pxPerDegX, 28, eyeClipW - 28);
          const noseY = clamp(eyeChY + 3.5 * pxPerDegY, 28, ch - 28);
          ctx.strokeStyle = "rgba(56, 189, 248, 0.88)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(noseX - 18, noseY); ctx.lineTo(noseX - 6, noseY);
          ctx.moveTo(noseX + 6, noseY); ctx.lineTo(noseX + 18, noseY);
          ctx.moveTo(noseX, noseY - 14); ctx.lineTo(noseX, noseY - 5);
          ctx.moveTo(noseX, noseY + 5); ctx.lineTo(noseX, noseY + 14);
          ctx.stroke();
          // 左右翼掛火箭參考括號
          ctx.strokeStyle = "rgba(56, 189, 248, 0.56)";
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(noseX - 28, noseY - 10); ctx.lineTo(noseX - 32, noseY); ctx.lineTo(noseX - 28, noseY + 10);
          ctx.moveTo(noseX + 28, noseY - 10); ctx.lineTo(noseX + 32, noseY); ctx.lineTo(noseX + 28, noseY + 10);
          ctx.stroke();
          ctx.fillStyle = "#38bdf8";
          ctx.beginPath(); ctx.arc(noseX, noseY, 2.2, 0, Math.PI * 2); ctx.fill();
        } else {
          const aimRefYaw = isPintleReticle
            ? Number(state.pcPintleYaw ?? state.heading ?? 0)
            : Number(state.pcTurretYaw ?? state.heading ?? 0);
          const aimRefPitch = isPintleReticle
            ? Number(state.pcPintlePitch ?? state.pitch ?? 0)
            : Number(state.pcTurretPitch ?? state.pitch ?? 0);
          const yawLag = diffDeg(aimRefYaw, Number(state.heading || 0));
          const pitchLag = aimRefPitch - Number(state.pitch || 0);
          const gunX = clamp(eyeChX + yawLag * pxPerDegX, 24, eyeClipW - 24);
          const gunY = clamp(eyeChY - pitchLag * pxPerDegY, 24, ch - 24);
          const dynSpread = clamp(Number(state.pcVehCurrentSpreadDeg || activePcVehWeap.spread || 0.8), 0.12, 8);
          const spreadR = clamp(dynSpread * pxPerDegX, 6, Math.min(eyeClipW, ch) * 0.24);
          const isAligned = Math.hypot(gunX - eyeChX, gunY - eyeChY) <= 10;

          // 1) 外圈空心鼠標期望瞄準圓（淡白半透明；暴露車頂機槍以開放菱框區隔）
          ctx.strokeStyle = isPintleReticle ? "rgba(253, 224, 71, 0.78)" : "rgba(248, 250, 252, 0.72)";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          if (isPintleReticle) {
            ctx.moveTo(eyeChX, eyeChY - 12); ctx.lineTo(eyeChX + 12, eyeChY);
            ctx.lineTo(eyeChX, eyeChY + 12); ctx.lineTo(eyeChX - 12, eyeChY);
            ctx.closePath();
          } else {
            ctx.arc(eyeChX, eyeChY, 13, 0, Math.PI * 2);
          }
          ctx.stroke();

          // 2) 砲管動態散佈圈（隨車速、轉向與連發綻放）
          ctx.strokeStyle = isAligned ? "rgba(46, 242, 184, 0.52)" : "rgba(250, 204, 21, 0.58)";
          ctx.setLineDash([4, 3]);
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(gunX, gunY, spreadR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          // 3) 內實心砲管即時指向十字（對齊時轉翠綠、追隨中為琥珀金）
          const gunCol = state.pcTurretDuck ? "#94a3b8" : (isAligned ? "#2ef2b8" : "#facc15");
          ctx.strokeStyle = gunCol;
          ctx.lineWidth = 2.0;
          const arm = 10;
          ctx.beginPath();
          ctx.moveTo(gunX - arm - 4, gunY); ctx.lineTo(gunX - 3, gunY);
          ctx.moveTo(gunX + 3, gunY); ctx.lineTo(gunX + arm + 4, gunY);
          ctx.moveTo(gunX, gunY - arm - 4); ctx.lineTo(gunX, gunY - 3);
          ctx.moveTo(gunX, gunY + 3); ctx.lineTo(gunX, gunY + arm + 4);
          ctx.stroke();
          ctx.fillStyle = gunCol;
          ctx.beginPath(); ctx.arc(gunX, gunY, 2.2, 0, Math.PI * 2); ctx.fill();

          if (isPintleReticle && state.pcTurretDuck) {
            ctx.font = "800 11.5px sans-serif";
            ctx.textAlign = "center";
            drawOutlinedText(ctx, "縮艙掩蔽中（無法射擊）", eyeChX, eyeChY + 28, "#fde047", "rgba(0,0,0,0.86)", 2.6);
          }

          // 4) 載具光學倍鏡 (Z 鍵 / 直升機 2 號右鍵 2x/4x) 密位刻度線與透明倍率標記
          if (vZoom > 1.05) {
            const grad = ctx.createRadialGradient(eyeChX, eyeChY, Math.min(eyeClipW, ch) * 0.28, eyeChX, eyeChY, Math.max(eyeClipW, ch) * 0.62);
            grad.addColorStop(0, "rgba(0,0,0,0)");
            grad.addColorStop(1, "rgba(2,6,14,0.72)");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, eyeClipW, ch);
            ctx.strokeStyle = "rgba(46, 242, 184, 0.55)";
            ctx.lineWidth = 1.1;
            for (let m = 1; m <= 4; m++) {
              const dy = m * 22;
              const tw = 22 - m * 3;
              ctx.beginPath();
              ctx.moveTo(gunX - tw, gunY + dy); ctx.lineTo(gunX + tw, gunY + dy);
              ctx.stroke();
            }
            ctx.font = "800 12px ui-monospace, SFMono-Regular, monospace";
            ctx.textAlign = "center";
            const opticTag = selfVehSeatRole === "chin_gunner" ? `30MM GUNNER OPTICS ${vZoom}x` : `OPTICS ${vZoom}x`;
            drawOutlinedText(ctx, opticTag, eyeChX, eyeChY - 34, "#7dd3fc", "rgba(0,0,0,0.8)", 2.5);
          }

          if (now < (state.pcRicochetHintUntil || 0)) {
            ctx.font = "900 14px sans-serif";
            ctx.textAlign = "center";
            drawOutlinedText(ctx, "跳彈", gunX, gunY - spreadR - 14, "#f8fafc", "rgba(0,0,0,0.85)", 3);
          }
        }
        ctx.restore();
      } else if (inPcUnarmedDriver) {
        // 1 號純駕駛座（含戰車／步戰車／裝甲車／悍馬／皮卡／民車）：純淨駕駛視野，嚴禁繪製武器準心與假彈藥
      } else {
        const curAmmo = state.ammo[state.weaponIdx] ?? 0;
        const reserveAmmo = state.devTestMode ? "∞" : (state.ammoReserve && weapon?.ammo ? state.ammoReserve[weapon.ammo] : null);
        const isReloading = (state.reloadingUntil || 0) > now;
        const isEquipping = (state.equipUntil || 0) > now;
        const isActioning = (state.actionFx?.endAt || 0) > now;
        const isPumpReloading = Boolean(state.pumpReloadActive && isReloading);
        const showAperture = Boolean(state.ironSightActive) && !isReloading && !isEquipping && !isActioning && !state.riotActive && !passengerGunLowered;

        if (showAperture) {
          drawIronSightAperture(ctx, eyeChX, eyeChY, weapon, state, now, eyeClipW, ch, scene3dReady);
        } else if (!passengerGunLowered) {
          const adrC = getActiveAdrenaline(state, now) === "adrC";
          const maskSpreadMult = state.gasMaskOn ? GAS_MASK_SPREAD_MULT : 1.0;
          const effSpread = calcEffectiveSpreadDeg(state, weapon, zoom, now) * maskSpreadMult;
          const minRad = getMinSpreadPx(weapon, zoom, Boolean(state.ironSightActive));
          const spreadPx = clamp(effSpread * (eyeClipW / (activeFovH / zoom)), minRad, Math.min(eyeClipW, ch) * 0.44);
          const isLowHpShake = chPos.jitterPx > 0;
          const crossCol = isLowHpShake ? "#fca5a5" : (adrC ? "#60a5fa" : "#2ef2b8");

          ctx.save();
          ctx.strokeStyle = isLowHpShake ? "rgba(248, 113, 113, 0.58)" : (adrC ? "rgba(96, 165, 250, 0.55)" : "rgba(46, 242, 184, 0.5)");
          ctx.setLineDash([4, 4]); ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(eyeChX, eyeChY, spreadPx, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
          ctx.strokeStyle = crossCol; ctx.lineWidth = 2;
          const g = Math.min(spreadPx * 0.55, 42);
          ctx.beginPath();
          ctx.moveTo(eyeChX - g - 8, eyeChY); ctx.lineTo(eyeChX - g, eyeChY);
          ctx.moveTo(eyeChX + g, eyeChY); ctx.lineTo(eyeChX + g + 8, eyeChY);
          ctx.moveTo(eyeChX, eyeChY - g - 8); ctx.lineTo(eyeChX, eyeChY - g);
          ctx.moveTo(eyeChX, eyeChY + g); ctx.lineTo(eyeChX, eyeChY + g + 8);
          ctx.stroke();
          ctx.fillStyle = isLowHpShake ? "#ef4444" : crossCol;
          ctx.beginPath(); ctx.arc(eyeChX, eyeChY, 2, 0, Math.PI * 2); ctx.fill();
          ctx.restore();

          if (zoom >= 1.8 && !isReloading && !isEquipping && !isActioning) {
            drawScopeBdcTicks(ctx, eyeChX, eyeChY, weapon, zoom, eyeClipW, ch, vrMode, curMods);
          }
        } else {
          ctx.save();
          ctx.font = "800 12px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, "車速超過 40 km/h，無法探身射擊（可換槍／按 R 換彈）", eyeChX, eyeChY + 28, "#fde047", "rgba(0,0,0,0.86)", 2.8);
          ctx.restore();
        }

        if (!activePcVehWeap || inPcHandSeat) {
          let ammoText = reserveAmmo !== null ? `${curAmmo}/${reserveAmmo}` : String(curAmmo);
          let ammoCol = curAmmo === 0 ? "#ff4d5e" : "#e8f5f2";
          let smallFont = false;
          if (isActioning) { ammoText = getActionFxStatusText(state.actionFx); ammoCol = "#38bdf8"; smallFont = true; }
          else if (isEquipping) { ammoText = `切槍 ${((state.equipUntil - now) / 1000).toFixed(1)}s`; ammoCol = "#7dd3fc"; smallFont = true; }
          else if (isPumpReloading) { ammoText = curAmmo > 0 ? `裝彈 ${curAmmo}/${weapon?.mag || 6}（可開火）` : `裝彈 ${curAmmo}/${weapon?.mag || 6}`; ammoCol = "#fde047"; smallFont = true; }
          else if (isReloading) { ammoText = `換彈 ${((state.reloadingUntil - now) / 1000).toFixed(1)}s`; ammoCol = "#facc15"; smallFont = true; }
          ammoText = dedupeReserveAmmoText(ammoText);

          ctx.font = smallFont ? "800 13px ui-monospace, SFMono-Regular, monospace" : "800 18px ui-monospace, SFMono-Regular, monospace";
          ctx.textAlign = "right"; ctx.textBaseline = "top";
          drawOutlinedText(ctx, ammoText, eyeChX - 28, eyeChY + 26, ammoCol, "rgba(0, 0, 0, 0.78)", 3);
        }
      }
    } catch (_) {} finally { ctx.restore(); }

    // I) PC 模式天氣 2D 覆蓋層、載具砲手監視窗框架、頂部方位羅盤條、車載武器彈藥列與路邊上車提示
    if (state.platform === "pc") {
      drawWeatherOverlay2D(ctx, eyeClipW, ch, now, true);

      // 路邊停放載具、小黃計程車與軍用戰利品箱 3D 浮動提示（屋內或隔牆嚴禁顯示 [F] 上車提示！）
      const drawRoadsideTag = (lat, lng, title, sub, col) => {
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
        const p = projectGeo(state, lat, lng, 0, viewW, ch, zoom, 2.2);
        if (!p.visible || p.dist > 140) return;
        ctx.save();
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        drawOutlinedText(ctx, `${title} (${p.dist.toFixed(1)}m)`, p.sx, p.sy - 14, col);
        if (sub) {
          ctx.font = "bold 10.5px sans-serif";
          drawOutlinedText(ctx, sub, p.sx, p.sy + 2, "#fde047");
        }
        ctx.restore();
      };
      if (state.pcParkedVehicle && !state.pcVehicleKind && !state.pcInsideBuilding) {
        const pv = state.pcParkedVehicle;
        const arriving = pv.arriveEndAt && now < pv.arriveEndAt;
        const canBoard = !pv.wrecked && !arriving && canBoardOutdoorVehicle(state, pv.lat, pv.lng);
        const subTxt = pv.wrecked
          ? "已擊毀殉爆"
          : (arriving ? "正駛向路邊停靠..." : (canBoard ? "按 [F] 上車駕駛" : "走近並無牆遮擋時按 [F] 上車"));
        drawRoadsideTag(pv.lat, pv.lng, pv.name || pv.kind.toUpperCase(), subTxt, pv.wrecked ? "#ff4d5e" : "#38bdf8");
      }
      if (state.pcTaxi && !state.pcVehicleKind && !state.pcInsideBuilding) {
        const tx = state.pcTaxi;
        const arriving = tx.arriveEndAt && now < tx.arriveEndAt;
        const canBoard = !tx.wrecked && !arriving && canBoardOutdoorVehicle(state, tx.lat, tx.lng);
        const subTxt = tx.wrecked
          ? "已擊毀殉爆"
          : (arriving ? "計程車正開往路邊..." : (canBoard ? "按 [F] 上車選目的地" : "走近並無牆遮擋時按 [F] 搭車"));
        drawRoadsideTag(tx.lat, tx.lng, "台灣小黃計程車", subTxt, tx.wrecked ? "#ff4d5e" : "#facc15");
      }
      if (!inCustomRoom && !state.pcInsideBuilding) {
        const milDropsHud = getMilitaryLootDrops(state.lat, state.lng, 28);
        for (let di = 0; di < milDropsHud.length; di++) {
          const md = milDropsHud[di];
          const dd = distMeters(state.lat, state.lng, md.lat, md.lng);
          drawRoadsideTag(md.lat, md.lng, md.label || "軍用戰術補給箱", dd <= 5.5 ? "按 [F] 拾取軍用彈藥與金幣" : "走近 5m 內按 [F] 拾取", "#4ade80");
        }
      }

      // 載具砲手監視窗與飛行 HUD 嚴格分流：
      // - 僅 2 號主砲手 (turret_gunner) / UGV / 直升機 2 號機鼻砲手 (chin_gunner) 繪製圓角砲手觀測框
      // - 1 號駕駛座、車頂暴露機槍手、3~4 號側窗／射擊孔／側門射手維持開闊真實視野（絕不套用砲塔黑框！）
      const showGunnerViewport = Boolean(
        state.pcVehicleKind
        && state.pcCamMode !== "third"
        && (selfVehSeatRole === "turret_gunner" || selfVehSeatRole === "chin_gunner" || state.pcVehicleKind === "ugv")
      );
      const showHeliPilotHud = Boolean(
        state.pcVehicleKind === "heli"
        && state.pcCamMode !== "third"
        && selfVehSeatRole === "driver"
      );
      if (showGunnerViewport || showHeliPilotHud) {
        const isHeli = state.pcVehicleKind === "heli";
        ctx.save();
        const padX = Math.max(18, Math.round(eyeClipW * 0.025));
        const padY = Math.max(14, Math.round(ch * 0.024));
        const rx = padX, ry = padY, rw = eyeClipW - padX * 2, rh = ch - padY * 2;

        if (showGunnerViewport) {
          // 1) 裝甲砲手／機鼻光學圓角監視窗邊框（四週暗角遮罩＋圓角內框線）
          const rCorner = Math.min(54, Math.round(Math.min(eyeClipW, ch) * 0.075));
          ctx.beginPath();
          ctx.rect(0, 0, eyeClipW, ch);
          ctx.moveTo(rx + rCorner, ry);
          ctx.lineTo(rx + rw - rCorner, ry);
          ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rCorner);
          ctx.lineTo(rx + rw, ry + rh - rCorner);
          ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rCorner, ry + rh);
          ctx.lineTo(rx + rCorner, ry + rh);
          ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rCorner);
          ctx.lineTo(rx, ry + rCorner);
          ctx.quadraticCurveTo(rx, ry, rx + rCorner, ry);
          ctx.closePath();
          ctx.fillStyle = isHeli ? "rgba(4, 9, 16, 0.72)" : "rgba(4, 7, 12, 0.88)";
          ctx.fill("evenodd");

          ctx.beginPath();
          ctx.moveTo(rx + rCorner, ry);
          ctx.lineTo(rx + rw - rCorner, ry);
          ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + rCorner);
          ctx.lineTo(rx + rw, ry + rh - rCorner);
          ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - rCorner, ry + rh);
          ctx.lineTo(rx + rCorner, ry + rh);
          ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rCorner);
          ctx.lineTo(rx, ry + rCorner);
          ctx.quadraticCurveTo(rx, ry, rx + rCorner, ry);
          ctx.closePath();
          ctx.strokeStyle = isHeli ? "rgba(56, 189, 248, 0.52)" : "rgba(148, 163, 184, 0.34)";
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }

        // 2) 頂部方位羅盤刻度帶（砲手與直升機駕駛皆顯示精確方位）
        const tapeW = Math.min(340, eyeClipW * 0.42);
        const tapeCx = eyeClipW * 0.5;
        const tapeY = ry + 18;
        ctx.save();
        ctx.beginPath();
        ctx.rect(tapeCx - tapeW * 0.5, tapeY - 12, tapeW, 34);
        ctx.clip();
        const hDeg = ((Number(state.heading || 0) % 360) + 360) % 360;
        const pxPerDeg = 4.2;
        const startDeg = Math.floor((hDeg - 45) / 5) * 5;
        const endDeg = Math.ceil((hDeg + 45) / 5) * 5;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        for (let d = startDeg; d <= endDeg; d += 5) {
          const normD = ((d % 360) + 360) % 360;
          const x = tapeCx + (d - hDeg) * pxPerDeg;
          const isMajor = normD % 15 === 0;
          ctx.strokeStyle = isMajor ? "rgba(241, 245, 249, 0.85)" : "rgba(148, 163, 184, 0.45)";
          ctx.lineWidth = isMajor ? 1.5 : 1;
          ctx.beginPath();
          ctx.moveTo(x, tapeY);
          ctx.lineTo(x, tapeY + (isMajor ? 8 : 4));
          ctx.stroke();
          if (isMajor) {
            const cardMap = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };
            const lbl = cardMap[normD] || String(normD);
            ctx.font = cardMap[normD] ? "800 11px ui-monospace, SFMono-Regular, monospace" : "700 10px ui-monospace, SFMono-Regular, monospace";
            ctx.fillStyle = cardMap[normD] ? "#f8fafc" : "rgba(226, 232, 240, 0.80)";
            ctx.fillText(lbl, x, tapeY + 10);
          }
        }
        ctx.restore();
        ctx.fillStyle = "#f8fafc";
        ctx.beginPath();
        ctx.moveTo(tapeCx, tapeY - 1);
        ctx.lineTo(tapeCx - 5, tapeY - 8);
        ctx.lineTo(tapeCx + 5, tapeY - 8);
        ctx.closePath();
        ctx.fill();

        if (!isHeli && typeof state.pcVehicleHullHeading === "number") {
          const hullDiff = diffDeg(state.pcVehicleHullHeading, hDeg);
          const hx = clamp(tapeCx + hullDiff * pxPerDeg, tapeCx - tapeW * 0.48, tapeCx + tapeW * 0.48);
          ctx.fillStyle = "#4ade80";
          ctx.beginPath();
          ctx.moveTo(hx, tapeY + 23);
          ctx.lineTo(hx - 4.5, tapeY + 29);
          ctx.lineTo(hx + 4.5, tapeY + 29);
          ctx.closePath();
          ctx.fill();
        }

        if (isHeli) {
          // 直升機姿態俯仰水平刻度線
          const hy = ch * 0.5 + clamp(Number(state.pitch || 0), -30, 30) * 2.2;
          ctx.strokeStyle = "rgba(46, 242, 184, 0.52)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(eyeClipW * 0.34, hy); ctx.lineTo(eyeClipW * 0.42, hy);
          ctx.moveTo(eyeClipW * 0.58, hy); ctx.lineTo(eyeClipW * 0.66, hy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // PC 角落極簡 OSM 圖資載入狀態提示（動態貼齊雷達下方，永不重疊小地圖）
      if (!vrMode && now >= (state.deadUntil || 0)) {
        const lm = getBuildingLoadMeta?.();
        if (lm?.shortLabel) {
          ctx.save();
          ctx.font = "700 10.5px ui-monospace, SFMono-Regular, monospace";
          const txt = lm.shortLabel;
          const tw = ctx.measureText(txt).width;
          const radarEl = document.getElementById("radar-wrap");
          const rwRect = radarEl ? radarEl.getBoundingClientRect() : null;
          const px = (rwRect && rwRect.width > 40) ? Math.round(rwRect.left) : 14;
          const py = (rwRect && rwRect.bottom > 40 && rwRect.width > 40)
            ? Math.round(rwRect.bottom + 8)
            : (state.platform === "pc" ? 238 : 186);
          const pw = tw + 14;
          const ph = 18;
          ctx.fillStyle = "rgba(7, 13, 24, 0.48)";
          ctx.fillRect(px, py, pw, ph);
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillStyle = lm.code === "rate_limited"
            ? "#fde68a"
            : (lm.fetching ? "#7dd3fc" : "#cbd5e1");
          drawOutlinedText(ctx, txt, px + 7, py + ph * 0.5, ctx.fillStyle, "rgba(0,0,0,0.82)", 2.2);
          ctx.restore();
        }
      }

      // V12 階段二：水下藍綠濾鏡 ＋ 純透明無框狀態指示（氧氣條／腿部骨折／換位讀條／載具進水警告）
      if (state.underwater) {
        ctx.save();
        ctx.fillStyle = "rgba(8, 56, 76, 0.24)";
        ctx.fillRect(0, 0, eyeClipW, ch);
        ctx.restore();
      }
      if (now >= (state.deadUntil || 0)) {
        const cxMid = eyeClipW * 0.5;
        let statusY = Math.round(ch * 0.72);

        // 1) 載具進水 3.5 秒跳車警告（純透明浮空紅字）
        if (state.pcVehicleKind && (state.pcVehWaterFloodAt || 0) > 0) {
          const remSec = Math.max(0, (3500 - (now - state.pcVehWaterFloodAt)) / 1000);
          const pulse = 0.65 + 0.35 * Math.sin(now * 0.015);
          ctx.save();
          ctx.globalAlpha = pulse;
          ctx.font = "900 15px sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          drawOutlinedText(ctx, `載具進水！請於 ${remSec.toFixed(1)}s 內按 [F] 跳車`, cxMid, statusY, "#ff4d5e", "rgba(0,0,0,0.88)", 3.5);
          ctx.restore();
          statusY -= 26;
        }

        // 2) 載具換位讀條（純透明無框極簡進度條）
        if (state.pcSeatSwap && now < (state.pcSeatSwap.endAt || 0)) {
          const sw = state.pcSeatSwap;
          const pct = clamp((now - sw.startAt) / Math.max(100, sw.endAt - sw.startAt), 0, 1);
          const bw = 156;
          const tSeatNum = Number(sw.targetSeat || sw.toSeat || 1);
          const fallbackRole = getPcVehicleSeatMeta(state.pcVehicleKind, tSeatNum)?.label || "乘員";
          const seatLabel = sw.targetLabel || `${tSeatNum} 號位（${fallbackRole}）`;
          ctx.save();
          ctx.font = "800 12px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, `切換至 ${seatLabel}...`, cxMid, statusY - 10, "#fde047", "rgba(0,0,0,0.85)", 2.8);
          ctx.fillStyle = "rgba(15, 23, 42, 0.38)";
          ctx.fillRect(cxMid - bw * 0.5, statusY, bw, 4);
          ctx.fillStyle = "#facc15";
          ctx.fillRect(cxMid - bw * 0.5, statusY, bw * pct, 4);
          ctx.restore();
          statusY -= 28;
        }

        // 3) 水下氧氣條已統一由 DOM #hud-oxygen-row 呈現（避免與 Canvas 重複堆疊）

        // 4) 腿部骨折狀態指示（純透明浮空紅骨標示＋剩餘秒數，無邊框無底色）
        if (now < (state.fractureUntil || 0)) {
          const fRem = Math.max(1, Math.ceil((state.fractureUntil - now) / 1000));
          ctx.save();
          ctx.font = "800 12.5px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, `腿部骨折 ${fRem}s（蹲下加快痊癒／醫療針即治）`, cxMid, statusY, "#f87171", "rgba(0,0,0,0.88)", 3);
          ctx.restore();
          statusY -= 24;
        }

        // 5) §3.4 & §3.3 防空／反裝甲飛彈鎖定警告（純透明閃紅提示）
        if (now < (state.aaLockWarnUntil || 0)) {
          const pulse = 0.55 + 0.45 * Math.sin(now * 0.022);
          ctx.save();
          ctx.globalAlpha = pulse;
          ctx.font = "900 14.5px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, `防空鎖定警告：${state.aaLockSource || "防空飛彈"}`, cxMid, statusY, "#ff4d5e", "rgba(0,0,0,0.90)", 3.5);
          ctx.restore();
          statusY -= 24;
        }

        // 6) §3.3 全球軍事基地／軍民合用機場實戰入侵警示橫幅（頂部醒目紅底提示）
        if (state.militaryAlertBanner) {
          const pulse = 0.72 + 0.28 * Math.sin(now * 0.014);
          const bTxt = String(state.militaryAlertBanner);
          ctx.save();
          ctx.font = "900 13.5px sans-serif";
          const bw = Math.min(eyeClipW - 36, Math.max(280, ctx.measureText(bTxt).width + 36));
          const bh = 30;
          const bx = cxMid - bw * 0.5;
          const by = 52;
          ctx.fillStyle = `rgba(127, 29, 29, ${(0.82 * pulse).toFixed(2)})`;
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = `rgba(251, 146, 60, ${pulse.toFixed(2)})`;
          ctx.lineWidth = 1.8;
          ctx.strokeRect(bx, by, bw, bh);
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          drawOutlinedText(ctx, bTxt, cxMid, by + bh * 0.5, "#fef08a", "rgba(0,0,0,0.92)", 3);
          ctx.restore();
        } else if (state.militaryZoneName && (state.militaryAlertStage > 0 || state.militaryZoneKind === "civil_terminal")) {
          const stg = Number(state.militaryAlertStage || 0);
          const mCol = state.militaryZoneKind === "civil_terminal"
            ? "#86efac"
            : (stg >= 3 ? "#ff4d5e" : (stg === 2 ? "#fb923c" : "#fde047"));
          const stgTxt = state.militaryZoneKind === "civil_terminal"
            ? "安全區"
            : (stg >= 3 ? "第 3 段全面敵對" : (stg === 2 ? "第 2 段警戒" : "第 1 段警告"));
          ctx.save();
          ctx.font = "800 12px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, `${state.militaryZoneName} · ${stgTxt}`, cxMid, statusY, mCol, "rgba(0,0,0,0.88)", 2.8);
          ctx.restore();
          statusY -= 22;
        }

        // 7) §3.1 建築室內樓層／探頭／手電筒／[F] 進出提示 & §3.5 搭乘隊友載具提示
        if (state.pcPassengerDriverUid) {
          ctx.save();
          ctx.font = "800 12px sans-serif";
          ctx.textAlign = "center";
          drawOutlinedText(ctx, `搭乘隊友載具 · ${state.pcPassengerSeat || 2} 號位（[F] 下車）`, cxMid, statusY, "#7dd3fc", "rgba(0,0,0,0.86)", 2.8);
          ctx.restore();
          statusY -= 22;
        } else if (state.platform === "pc" && !state.pcVehicleKind) {
          const ib = state.pcInsideBuilding;
          if (ib) {
            const flTxt = ib.isRooftop
              ? "頂樓天台"
              : `${formatBuildingFloorText(ib.floor)} / ${formatBuildingFloorText(ib.levels)}`;
            const peekTxt = state.stance === "peek" ? " · 探頭瞄準" : "";
            const flashTxt = state.pcFlashlightOn ? " · 手電筒 ON" : " · [L]手電筒";
            ctx.save();
            ctx.font = "800 11.5px sans-serif";
            ctx.textAlign = "center";
            drawOutlinedText(ctx, `建築室內 ${flTxt}${peekTxt}${flashTxt}`, cxMid, statusY, "#e2e8f0", "rgba(0,0,0,0.86)", 2.6);
            ctx.restore();
            statusY -= 20;
          }
          const hint = getInteriorInteractHint(state);
          if (hint?.label) {
            ctx.save();
            ctx.font = "800 12px sans-serif";
            ctx.textAlign = "center";
            drawOutlinedText(ctx, hint.label, cxMid, statusY, "#fde68a", "rgba(0,0,0,0.86)", 2.8);
            ctx.restore();
          }
        }
      }
    }
    if (vrMode && vrInteractLabels.length > 0) {
      ctx.save();
      const hintTxt = vrInteractLabels.length > 1
        ? `[A] 選擇互動 (${vrInteractLabels.length})`
        : `[A] ${vrInteractLabels[0].slice(0, 14)}`;
      ctx.font = "bold 9px sans-serif"; ctx.textBaseline = "middle";
      const icoSz = 10;
      const tw = Math.min(eyeClipW * 0.68, ctx.measureText(hintTxt).width + icoSz + 18);
      const bx = eyeClipW * 0.5 - tw * 0.5;
      const by = Math.round(ch * 0.78);
      ctx.fillStyle = "rgba(14, 24, 42, 0.86)"; ctx.fillRect(bx, by, tw, 17);
      ctx.strokeStyle = "rgba(250, 204, 21, 0.75)"; ctx.lineWidth = 1.2; ctx.strokeRect(bx, by, tw, 17);
      try { pxIconCanvas(ctx, "gamepad", Math.round(bx + 5), Math.round(by + 3.5), icoSz); } catch (_) {}
      ctx.textAlign = "left";
      ctx.fillStyle = "#fde047"; ctx.fillText(hintTxt, bx + 5 + icoSz + 4, by + 8.5);
      ctx.restore();
    }

    ctx.restore();
  };

  if (vrMode) {
    drawEyeOverlay(0);
    drawEyeOverlay(viewW);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = "rgba(2, 6, 23, 0.96)";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(viewW, 0); ctx.lineTo(viewW, ch); ctx.stroke();
    ctx.restore();
  } else {
    drawEyeOverlay(0);
  }
}
