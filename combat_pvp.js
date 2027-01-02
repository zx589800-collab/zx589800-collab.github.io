// ==========================================================
// GLOBAL AR HUNT V12 - 戰鬥射擊、防毒面具感染區、樓道跨層同步、投擲物與 PvP 同步引擎 (combat_pvp.js)
// 1. 自 game.js 拆出完整戰鬥、傷害、投擲／火箭彈道、AI 行為與 Firestore 玩家／命中事件同步
// 2. 新增 V11.5 喪屍感染區防毒系統：自動穿脫面具 (gasmask_on/off)、更換濾毒罐 (filter_swap)、重／輕度耗盡扣血、面具瞄準懲罰 (散佈 +20% / 開鏡 -15%)
// 3. 新增樓道戰鬥與異層同層視覺補償：開火／受擊鎖定樓層 6 秒 (combatFloorLockUntil)，18m 內 AI 鎖定或樓道狀態允許 ±1 樓命中並觸發首槍樓層同步 (visualFloorSync)
// 4. 全面對齊 V11.5 版本號與無 Emoji、無第三方遊戲字樣規範
// ==========================================================
import {
  $, clamp, normDeg, diffDeg, distMeters, bearingDeg, offsetLatLng, fmtMMSS, addPlatformRankStats,
} from "./utils.js?v=12.0";
import {
  playGunshot, playTone, playReloadStage, playGasMaskCue,
  isBuiltInSuppressedWeapon, playBlastTinnitus,
} from "./audio.js?v=12.0";
import { isAllyPlayer, getOnlineAllies } from "./party.js?v=12.0";
import { isPointInsideAnyBuilding } from "./buildings.js?v=12.0";
import {
  FIXED_NEST_UNLOCK_KILLS, DUNGEON_DOWN_WAIT_MS, DUNGEON_DOWN_MOVE_EXIT_M,
  isSkirmishActive, isZombieHordeActive, getActiveInfectionSeverity,
  recordZombieZoneKill, recordFixedNestHit, checkDungeonFailCondition,
  buildWaveMobs, buildBossSummonMobs, rescaleMobsForTeamCount,
  recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  grantExtractionMobKillDrop, damageArmoredVehicle, getV9SceneEntities,
  isNpcSafeModeActive, hasActiveTestVehicle, abandonActiveMission,
  recordDungeonEarnedValue,
} from "./dungeon.js?v=12.0";
import {
  isCustomRoomActive, isCustomRoomPlaying, isCustomRoomItemBanned,
  isCustomRoomWeaponBanned, enforceCustomRoomLegalLoadout,
  isSameCustomRoomPlane, isCustomRoomAlly, recordCustomRoomKill,
} from "./custom_room.js?v=12.0";
import { recordMissionProgress } from "./missions.js?v=12.0";
import {
  PVP_DAILY_POINTS_CAP, isNoDropHonorItem, ensureDailyReset,
  getActiveAdrenaline, renderSupplyStrip, useSupplyItem,
} from "./shop.js?v=12.0";
import {
  FOV_H_DEG, FOV_H_LANDSCAPE_DEG, getEffectiveBallisticAim,
  calcPitchThrowDist, getLauncherRangeMeta, calcPitchLauncherDist,
  calcImpactScatterRadiusM, getCrosshairCenter, calcEffectiveSpreadDeg,
  getMinSpreadPx, calcBulletDropPx, getProjectedTargets,
} from "./renderer.js?v=12.0";
import { triggerGamepadRumble } from "./gamepad.js?v=12.0";
import { getWeaponMuzzlePos, triggerWeaponFireFx } from "./weapons_fx.js?v=12.0";
import { ensureQuickSupplies, ensureApparelState } from "./bag_ui.js?v=12.0";
import { calcGeoCell, getNeighborGeoCells, guessContinentByCoords } from "./geo_region.js?v=12.0";
import { trackFunnelStep } from "./analytics.js?v=12.0";
import { isAdPlaying } from "./ads.js?v=12.0";
import { CROSS_FLOOR_VISUAL_MAX_M } from "./ai_matcher.js?v=12.0";
import { setSpaceFloor } from "./vision_ai.js?v=12.0";
import {
  ACTIVE_WINDOW_MS, CLOCK_SKEW_GRACE_MS, MAX_HP, PVP_GUN_DMG_MULT,
  MAX_ARMOR_HP, RIOT_BROKEN_CD_MS, ROCKET_BLAST_M, FRAG_BLAST_M,
  THROW_MAX_M, FLASH_RADIUS_M, SMOKE_DURATION_MS, PC_RESPAWN_MS,
  PUMP_SHELL_RELOAD_MS, GL_SHELL_RELOAD_MS, STASH_COMBAT_LOCK_MS,
  SHIELD_HIT_LOCK_MS, SHIELD_KILL_LOCK_MS, STASH_MAX_SLOTS,
  KILL_TAUNT_STICKERS, HELMET_TIERS,
  isHeavyWeapon, isLauncherWeapon, isPumpShotgun, isShellByShellWeapon,
  sanitizeForFirestore, state, nowMs, canUseIronSight, getSlotWeapon,
  getCurrentWeapon, clampAllSlotAmmo, clearReloadState,
  ensureCraftPartsObj, ensureTierBlueprints, makeIntegritySig,
} from "./state.js?v=12.0";
import {
  captureAcLedger, verifyAntiTamperIntegrity, getAcLockState, setActiveGeoCell,
} from "./world_spawner.js?v=12.0";
import {
  getLauncherBallisticProfile, spawnExplosion3D, spawnVehicleTracer3D,
  spawnTankMuzzleBlast3D, spawnRicochetFx3D, spawnUnderwaterBubbleTracer3D,
  spawnSurfaceImpactFx3D,
} from "./projectiles_3d.js?v=12.0";
import {
  isGuildWarActive, getGuildWarShootableObjects, damageGuildWarObject,
  handlePlayerDownedInGuildWar, recordGuildWarKill,
} from "./guild_war.js?v=12.0";
import {
  isLineOfSightBlockedByBuilding3D, raycastBuilding3DHit,
  isPointInsidePcBuilding3D, damageDestructiblesInRadius3D,
} from "./pc_world_3d.js?v=12.0";
import { raycastInteriorWall3D } from "./pc_interiors_3d.js?v=12.0";
import {
  onPcVehicleDestroyed, getActivePcVehicleWeapon, getPcVehicleWeapons,
  getPcVehiclePrimaryWeapons, getPcVehicleCoaxWeapon, isPcOccupantPenetrable,
  getPcVehicleSeatMeta, computePcVehicleDynamicSpread, ensurePcVehicleMags,
  isPcCivilianVehicle, isPcSeatUsingHandWeapon, damagePcParkedVehicle, getVehicleDamageScale,
} from "./pc_controls.js?v=12.0";
import { damageMilitaryStructuresInRadius, damageMilitaryEntity } from "./military_zones.js?v=12.0";

function raycastAnySolidWallCCD(lat1, lng1, alt1, lat2, lng2, alt2) {
  const extHit = raycastBuilding3DHit(lat1, lng1, alt1, lat2, lng2, alt2);
  const intHit = state?.pcInsideBuilding ? raycastInteriorWall3D(state, lat1, lng1, alt1, lat2, lng2, alt2) : null;
  if (extHit && intHit) return (extHit.t <= intHit.t) ? extHit : intHit;
  return intHit || extHit || null;
}

function evalRocketAltAtProg(rk, prog) {
  const startAlt = Number.isFinite(rk.fromAltM) ? rk.fromAltM : 1.45;
  const endAlt = Number.isFinite(rk.targetAltM) ? rk.targetAltM : 0.8;
  if (rk.mode === "tank_shell" || rk.projectileType === "tank_shell") {
    return startAlt + (endAlt - startAlt) * prog + Math.sin(prog * Math.PI) * 0.32;
  }
  if (rk.mode === "javelin") {
    const apexY = Math.max(startAlt, endAlt) + (rk.apexM || 28);
    if (prog < 0.42) {
      const t = prog / 0.42;
      return startAlt + (apexY - startAlt) * (1 - Math.pow(1 - t, 2.2));
    }
    const t = (prog - 0.42) / 0.58;
    return apexY + (endAlt - apexY) * Math.pow(t, 1.85);
  }
  if (rk.mode === "nlaw") {
    return startAlt + (endAlt - startAlt) * prog + Math.sin(prog * Math.PI) * (rk.apexM || 7.5);
  }
  const downward = startAlt > endAlt + 6;
  const arcH = downward ? Math.min(1.6, (rk.apexM || 3.0) * 0.25) : (rk.apexM || (rk.isGl ? 8.5 : 5.0));
  return startAlt + (endAlt - startAlt) * prog + Math.sin(prog * Math.PI) * arcH;
}

function isBlastBlockedBySolidWall(blastLat, blastLng, blastAltM, tgtLat, tgtLng, tgtAltM, blastIndoor, tgtIndoor, blastFloor, tgtFloor) {
  if (!Number.isFinite(blastLat) || !Number.isFinite(tgtLat)) return false;
  if (isWallBlockedBetweenCoords(blastLat, blastLng, tgtLat, tgtLng, blastIndoor, tgtIndoor, blastFloor, tgtFloor)) return true;
  if (distMeters(blastLat, blastLng, tgtLat, tgtLng) <= 1.2) return false;
  return Boolean(raycastAnySolidWallCCD(blastLat, blastLng, Math.max(0.45, Number(blastAltM) || 0.7), tgtLat, tgtLng, Math.max(0.6, Number(tgtAltM) || 1.1)));
}

export const PVP_MANUAL_RESPAWN_MS = 10 * 1000;
export const CUSTOM_ROOM_RESPAWN_MS = 5 * 1000;
export const GRENADE_POST_LAND_FUSE_MS = 2000;
export const BLAST_BASE_SEC = 2.5;
export const COMBAT_FLOOR_LOCK_MS = 6000;

const GUEST_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;
const RAPID_HAPTIC_TYPES = new Set(["pistol", "smg", "ar", "lmg", "br", "dmr", "shotgun", "sniper"]);
const MELEE_MOB_KIND_SET = new Set(["z_walker", "z_runner", "z_bloater", "z_brute", "wardog", "bomber", "berserker"]);

// 防毒面具感染區參數（重度 ~90s / -6 HP/s；輕度 ~180s / -3 HP/s）
const FILTER_DRAIN_PER_SEC = { heavy: 100 / 90, light: 100 / 180 };
const TOXIC_DMG_PER_SEC = { heavy: 6, light: 3 };
export const GAS_MASK_SPREAD_MULT = 1.20;
export const GAS_MASK_ADS_SPEED_MULT = 0.85;

let deps = {
  getDb: () => null,
  getFb: () => null,
  showToast: () => {},
  updateHudDom: () => {},
  requestHudUpdate: () => {},
  renderWeaponStrip: () => {},
  showDeathTauntCard: () => {},
  revivePlayer: () => {},
  exitDungeon: () => {},
  restoreTestVehicleSession: () => {},
  isTacMapOpen: () => false,
  showMapAlert: () => {},
  isProtectionActive: () => false,
  getEffectiveRiotMaxHp: () => 300,
  advanceTutorialIf: () => {},
};

let unsubPlayers = null;
let unsubHitEvents = null;
let handledHitIds = new Set();

let lastSyncMs = 0;
let lastFastSyncMs = 0;
let lastSyncedSig = "";
let lastKeepaliveMs = 0;
let lastHapticMs = 0;
let lastPvpFloorCheckMs = 0;
let lastNestShieldToastMs = 0;
let lastGodBlockSfxMs = 0;
let lastMobGunSfxMs = 0;
let lastFilterWarnMs = 0;
let lastToxicCoughMs = 0;
let toxicDmgAccum = 0;

export function initCombatPvp(options = {}) {
  deps = { ...deps, ...options };
}

export function getLastSyncMs() {
  return lastSyncMs;
}

export function isSelfInRandomZombie() {
  return Boolean(state.inDungeon && state.dungeon?.modeId === "random_zombie");
}

export function getSelfFloor() {
  return state.aiMode === "indoor" ? Math.round(Number(state.floor || 1)) : 1;
}

export function getActiveFovHNow() {
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const viewW = state.vrMode ? cw * 0.5 : cw;
  return state.vrMode ? 62 : (viewW > ch ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
}

export function isWeaponSilencedNow(w) {
  if (!w) return false;
  if (isBuiltInSuppressedWeapon(w.id)) return true;
  const m = String(state.equippedMods?.[w.id]?.muzzle || "").toLowerCase();
  return Boolean(m && (m.includes("sup") || m.includes("sil")));
}

export function getDungeonTeamCount(now = nowMs()) {
  if (!state.partyKey) return 1;
  return Math.max(1, getOnlineAllies(state, ACTIVE_WINDOW_MS, now).length + 1);
}

export function isSameExtractionPlane(otherInExt, otherSiteId = "") {
  const selfInExt = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const targetInExt = Boolean(otherInExt);
  if (selfInExt !== targetInExt) return false;
  if (selfInExt && targetInExt) {
    const selfId = String(state.dungeon?.site?.id || "");
    const targetId = String(otherSiteId || "");
    if (selfId && targetId && selfId !== targetId) return false;
  }
  return true;
}

export function isSameIndoorCqbPlane(otherInIndoor) {
  return (state.aiMode === "indoor") === Boolean(otherInIndoor);
}

// ── V12 階段二：水中武器限制（僅允許衝鋒槍 SMG 與手槍，不含 40mm 榴彈手槍） ──
export function isWeaponAllowedInWater(w) {
  if (!w) return false;
  if (w.cat === "smg") return true;
  if (w.cat === "pistol" && w.ammo !== "40mm") return true;
  return false;
}

export function enforceWaterWeapon(notify = false) {
  const inWater = Boolean(state.swimming || state.underwater);
  if (!inWater) {
    state._waterHolstered = false;
    return true;
  }
  const curW = getCurrentWeapon();
  if (isWeaponAllowedInWater(curW)) {
    state._waterHolstered = false;
    return true;
  }
  const slots = Array.isArray(state.loadoutIds) ? state.loadoutIds : [];
  for (let i = 0; i < slots.length; i++) {
    const sw = getSlotWeapon(i);
    if (isWeaponAllowedInWater(sw)) {
      state.weaponIdx = i;
      state._waterHolstered = false;
      startWeaponEquip(sw, false);
      deps.renderWeaponStrip?.();
      deps.requestHudUpdate?.();
      if (notify) deps.showToast(`水中僅能使用衝鋒槍與手槍，已自動切換至 ${sw.name}`, 1800);
      return true;
    }
  }
  state._waterHolstered = true;
  state.firing = false;
  if (notify) deps.showToast("水中僅能使用衝鋒槍與手槍（目前無合法武器）", 1800);
  return false;
}

// ── V12 階段二：載具彈藥統一儲備存取（rockets / autocannon / 762） ──
function getVehicleAmmoReserve(ammoKey) {
  if (state.devTestMode) return 9999;
  if (ammoKey === "rockets") return Math.max(0, Math.floor(Number(state.rockets || 0)));
  if (ammoKey === "autocannon") return Math.max(0, Math.floor(Number(state.ammoReserve?.autocannon || 0)));
  return Math.max(0, Math.floor(Number(state.ammoReserve?.["762"] || 0)));
}

function consumeVehicleAmmoReserve(ammoKey, take) {
  if (state.devTestMode || take <= 0) return;
  if (ammoKey === "rockets") {
    state.rockets = Math.max(0, Math.floor(Number(state.rockets || 0)) - take);
  } else if (ammoKey === "autocannon") {
    if (!state.ammoReserve) state.ammoReserve = {};
    state.ammoReserve.autocannon = Math.max(0, Math.floor(Number(state.ammoReserve.autocannon || 0)) - take);
  } else {
    if (!state.ammoReserve) state.ammoReserve = {};
    state.ammoReserve["762"] = Math.max(0, Math.floor(Number(state.ammoReserve["762"] || 0)) - take);
  }
}

// ── V12 階段二：重型裝甲正面傾斜裝甲跳彈物理判定 ──
const HEAVY_ARMOR_KINDS = new Set(["tank", "ifv", "apc"]);

function computeArmorRicochet(shotHeadingDeg, targetHullHeadingDeg, targetKind, projType = "bullet") {
  if (!HEAVY_ARMOR_KINDS.has(String(targetKind || ""))) return { ricochet: false, deflectYaw: shotHeadingDeg };
  if (projType !== "tank_shell" && projType !== "autocannon" && projType !== "bullet") {
    return { ricochet: false, deflectYaw: shotHeadingDeg };
  }
  const incomingFrom = normDeg(Number(shotHeadingDeg || 0) + 180);
  const relFront = Math.abs(diffDeg(incomingFrom, Number(targetHullHeadingDeg || 0)));
  // 正面斜裝甲大角度擦撞區（58°~95°）：小口徑必跳，機砲高機率跳，坦克主砲極大傾角 (>72°) 亦可能跳彈
  const minAngle = projType === "tank_shell" ? 72 : (projType === "autocannon" ? 64 : 55);
  if (relFront >= minAngle && relFront <= 96) {
    const chance = projType === "tank_shell" ? 0.65 : (projType === "autocannon" ? 0.78 : 0.92);
    if (Math.random() <= chance) {
      const sideSign = diffDeg(incomingFrom, Number(targetHullHeadingDeg || 0)) >= 0 ? 1 : -1;
      return {
        ricochet: true,
        deflectYaw: normDeg(Number(shotHeadingDeg || 0) + sideSign * (28 + Math.random() * 24)),
      };
    }
  }
  return { ricochet: false, deflectYaw: shotHeadingDeg };
}

// ── V12 階段二：多掛載點武器槍口世界座標計算（直升機機鼻機砲／左右機翼火箭巢精準分離）──
function computeVehicleHardpointOrigin(vw, fireYawDeg) {
  const kind = String(state.pcVehicleKind || "");
  const isHeli = kind === "heli";
  const baseAlt = Math.max(0, Number(state.altitudeM || 0));
  const hullYaw = normDeg(Number(state.pcVehicleHullHeading ?? fireYawDeg ?? state.heading ?? 0));
  const hp = vw?.hardpoint || (isHeli ? "nose_gun" : "main_barrel");
  let fwdM = isHeli ? 2.95 : 2.6;
  let rightM = 0;
  let altAdd = isHeli ? 0.55 : 1.95;
  let axisYaw = fireYawDeg;

  if (hp === "main_barrel") {
    fwdM = kind === "tank" ? 4.4 : 3.2;
    altAdd = kind === "tank" ? 2.15 : 2.05;
  } else if (hp === "coax_port") {
    fwdM = kind === "tank" ? 2.7 : 2.3;
    rightM = 0.42;
    altAdd = kind === "tank" ? 2.12 : 2.02;
  } else if (hp === "roof_mg") {
    fwdM = 1.4;
    rightM = 0.15;
    altAdd = 2.35;
  } else if (hp === "bed_mg") {
    fwdM = -0.5;
    rightM = 0;
    altAdd = 2.15;
  } else if (hp === "nose_gun") {
    // 機首下方 30mm 機砲砲塔（駕駛艙正下方、機頭前緣）
    fwdM = 3.05;
    rightM = 0;
    altAdd = 0.45;
    axisYaw = hullYaw;
  } else if (hp === "wing_pod" || hp === "side_pod") {
    // 兩側短翼火箭掛載巢：左右交替發射，絕不從機頭機砲射出
    const side = (state.pcHardpointSide || 1) >= 0 ? 1 : -1;
    state.pcHardpointSide = -side;
    fwdM = isHeli ? 1.05 : 1.1;
    rightM = side * (isHeli ? 2.15 : 1.35);
    altAdd = isHeli ? 0.92 : 1.95;
    axisYaw = isHeli ? hullYaw : fireYawDeg;
  }

  let pt = offsetLatLng(state.lat, state.lng, fwdM, axisYaw);
  if (Math.abs(rightM) > 0.01) {
    pt = offsetLatLng(pt.lat, pt.lng, Math.abs(rightM), normDeg(axisYaw + (rightM >= 0 ? 90 : -90)));
  }
  return { lat: pt.lat, lng: pt.lng, altM: baseAlt + altAdd };
}

// ── V12 階段二：側身探頭 (Peeking) 實際射線起點（防牆後盲打） ──
function getLeanShotOrigin() {
  const leanVal = clamp(Number(state.leanBlend || 0), -1, 1);
  if (state.platform !== "pc" || state.pcVehicleKind || Math.abs(leanVal) < 0.05) {
    return { lat: state.lat, lng: state.lng };
  }
  const lateralM = Math.abs(leanVal) * 0.45;
  const sideBrg = normDeg((state.heading || 0) + (leanVal > 0 ? 90 : -90));
  const cand = offsetLatLng(state.lat, state.lng, lateralM, sideBrg);
  if (isPointInsidePcBuilding3D(cand.lat, cand.lng, 0.28)) {
    return { lat: state.lat, lng: state.lng };
  }
  return cand;
}

// ── 樓道／近距視覺跨層開火許可判定 ──
function canCrossFloorVisualHit(targetEnt, myFloor, now) {
  if (!targetEnt || !targetEnt.raw) return false;
  const tgtFloor = Math.round(Number(targetEnt.raw.floor ?? 1));
  if (tgtFloor === myFloor) return true;
  if (Math.abs(tgtFloor - myFloor) !== 1) return false;
  if (state.onStairwell || now < (state.stairwellGraceUntil || 0)) return true;
  if (targetEnt.aiSnapped && targetEnt.crossFloorVisualLock && targetEnt.dist <= CROSS_FLOOR_VISUAL_MAX_M) return true;
  return false;
}

// ── 爆炸核心高傷＋外圈快速衰減傷害公式 ──
export function calcShapedBlastDamage(distM, blastR, maxDmg, minDmg) {
  if (distM > blastR) return 0;
  const coreR = Math.min(2.5, blastR * 0.25);
  if (distM <= coreR) return Math.round(maxDmg);
  const t = clamp((distM - coreR) / Math.max(0.1, blastR - coreR), 0, 1);
  return Math.max(1, Math.round(minDmg + (maxDmg - minDmg) * Math.pow(1 - t, 1.7)));
}

// ── 雙向隔牆／室內外／跨樓層阻擋檢查 ──
export function isWallBlockedBetweenCoords(fromLat, fromLng, toLat, toLng, fromIndoor, toIndoor, fromFloor = null, toFloor = null, allowAdjacentFloor = false) {
  if (Boolean(fromIndoor) !== Boolean(toIndoor)) return true;
  if (fromIndoor && toIndoor && fromFloor != null && toFloor != null) {
    const fDiff = Math.abs(Math.round(Number(fromFloor)) - Math.round(Number(toFloor)));
    if (fDiff > (allowAdjacentFloor ? 1 : 0)) return true;
  }
  if (!Number.isFinite(fromLat) || !Number.isFinite(fromLng) || !Number.isFinite(toLat) || !Number.isFinite(toLng)) return false;
  const d = distMeters(fromLat, fromLng, toLat, toLng);
  if (d < 2.5) return false;
  if (!fromIndoor && !toIndoor) {
    if (state.platform === "pc" && isLineOfSightBlockedByBuilding3D(fromLat, fromLng, Number(state.altitudeM || 0) + 1.5, toLat, toLng, 1.5)) {
      return true;
    }
    const steps = clamp(Math.ceil(d / 6), 2, 12);
    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const lat = fromLat + (toLat - fromLat) * u;
      const lng = fromLng + (toLng - fromLng) * u;
      if (isPointInsideAnyBuilding(lat, lng)) return true;
    }
  }
  return false;
}

// ── 連發開火震動 90ms 節流 ──
export function triggerHaptic(type) {
  const now = nowMs();
  if (RAPID_HAPTIC_TYPES.has(type)) {
    if (now - lastHapticMs < 90) return;
    lastHapticMs = now;
  }
  if (state.gamepadConnected) {
    const rumbleType = (type === "headshot" || type === "kill")
      ? "headshot"
      : (type === "hurt" || type === "shield_hit"
        ? "hit"
        : (type === "launcher" || type === "explosion"
          ? "explosion"
          : (type === "reload_done" ? "reload" : "fire")));
    triggerGamepadRumble(rumbleType, state);
  }
  if (!state.hapticEnabled || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  const patterns = {
    pistol: [15], smg: [15], ar: [22], lmg: [22], br: [35], dmr: [35],
    shotgun: [55, 20, 25], sniper: [55, 20, 25],
    launcher: [85, 30, 60], explosion: [85, 30, 60],
    hurt: [40, 25, 40], shield_hit: [35, 20, 35],
    reload_done: [15, 28, 15], headshot: [15, 28, 15], kill: [20, 25, 20], throw: [18],
  };
  try { navigator.vibrate(patterns[type] || [18]); } catch (_) {}
}

export function getWeaponEquipMs(w, isPostThrow = false) {
  const cat = w?.cat || "ar";
  let baseMs = 800;
  if (cat === "pistol") baseMs = 450;
  else if (cat === "smg" || cat === "shotgun") baseMs = 650;
  else if (isHeavyWeapon(w)) baseMs = 1100;
  return isPostThrow ? Math.round(baseMs * 0.5) : baseMs;
}

export function startWeaponEquip(w, isPostThrow = false) {
  const now = nowMs();
  const dur = getWeaponEquipMs(w, isPostThrow);
  state.equipMs = dur;
  state.equipUntil = now + dur;
  state.inspectUntil = 0;
  clearReloadState();
  clampAllSlotAmmo();
  state.scopeIdx = 0;
  state.ironSightActive = false;
  state.firing = false;
}

export function getCurrentZoom() {
  if (state.rocketEquipped || state.heldThrowable) return 1;
  const w = getCurrentWeapon();
  if (state.ironSightActive) {
    if (canUseIronSight(w)) return 1.12;
    state.ironSightActive = false;
  }
  return w.cat === "shotgun" ? 1 : (w.scopes[state.scopeIdx % w.scopes.length] || 1);
}

export function syncDistanceWheelPanel() {
  const w = getCurrentWeapon();
  if (!state.heldThrowable && (state.rocketEquipped || isLauncherWeapon(w))) {
    const meta = getLauncherRangeMeta(w);
    const maxR = Math.min(meta.maxDist, Number(w?.range) || meta.maxDist);
    const aim = getEffectiveBallisticAim(state, getActiveFovHNow());
    state.rocketDist = clamp(calcPitchLauncherDist(aim.effPitch, w), meta.minDist, maxR);
  }
}

export function setActiveWheelDist(val) {
  const w = getCurrentWeapon();
  const meta = getLauncherRangeMeta(w);
  const maxD = Math.min(meta.maxDist, Number(w?.range) || meta.maxDist);
  state.rocketDist = clamp(Math.round(Number(val) || meta.midDist), meta.minDist, maxD);
  state.launcherPreviewDist = state.rocketDist;
}

// ── V11.5 喪屍感染區：防毒面具自動穿脫、濾毒罐消耗、更換動作與毒霧扣血 ──
export function useGasFilterCanister(now = nowMs()) {
  if (state.actionFx && now < state.actionFx.endAt) return false;
  const qs = ensureQuickSupplies(state);
  const hasQuick = Number(qs.gasFilter || 0) > 0;
  const hasInv = Number(state.inv?.gasFilter || 0) > 0;
  if (!state.devTestMode && !hasQuick && !hasInv) {
    deps.showToast("濾毒罐已用盡！請至商店購買（40 遊戲幣）", 2000);
    return false;
  }
  if (!state.devTestMode) {
    if (hasQuick) qs.gasFilter = Math.max(0, Number(qs.gasFilter || 0) - 1);
    else state.inv.gasFilter = Math.max(0, Number(state.inv.gasFilter || 0) - 1);
  }
  clearReloadState();
  state.scopeIdx = 0;
  state.ironSightActive = false;
  state.firing = false;
  state.inspectUntil = 0;
  state.actionFx = { type: "filter_swap", startAt: now, endAt: now + 1100 };
  state.gasFilterPct = 100;
  toxicDmgAccum = 0;
  playGasMaskCue("filter_swap");
  captureAcLedger();
  deps.showToast("已更換全新濾毒罐（100%）", 1600);
  renderSupplyStrip();
  deps.updateHudDom();
  syncSelf(false, true);
  return true;
}

export function stepInfectionAndGasMask(now, dt) {
  const inCustomRoom = isCustomRoomActive(state);
  const rawSev = inCustomRoom ? null : getActiveInfectionSeverity(state, now);
  const sev = (rawSev === "heavy" || rawSev === "light") ? rawSev : null;
  state.infectionSeverity = sev;
  const alive = !state.manualRevivePending && now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);

  // 進入感染區自動戴上防毒面具（觸發第一人稱戴面具動畫）
  if (sev && !state.gasMaskOn && alive) {
    state.gasMaskOn = true;
    state.adsSpeedMult = GAS_MASK_ADS_SPEED_MULT;
    if (typeof state.gasFilterPct !== "number" || !Number.isFinite(state.gasFilterPct)) state.gasFilterPct = 100;
    clearReloadState();
    state.scopeIdx = 0;
    state.ironSightActive = false;
    state.firing = false;
    state.actionFx = { type: "gasmask_on", startAt: now, endAt: now + 850 };
    playGasMaskCue("gasmask_on");
    const label = sev === "heavy" ? "重度感染區（毒霧濃密 · 濾毒罐消耗加速）" : "輕度感染區";
    deps.showToast(`已進入${label}，自動配戴防毒面具（散佈 +20% / 開鏡 -15%）`, 2600);
    deps.requestHudUpdate();
    syncSelf(false, true);
  } else if (!sev && state.gasMaskOn) {
    // 離開感染區自動脫下面具
    state.gasMaskOn = false;
    state.adsSpeedMult = 1.0;
    toxicDmgAccum = 0;
    if (alive) {
      state.actionFx = { type: "gasmask_off", startAt: now, endAt: now + 750 };
      playGasMaskCue("gasmask_off");
      deps.showToast("已離開感染區，卸下防毒面具", 1600);
    }
    deps.requestHudUpdate();
    syncSelf(false, true);
  }

  state.adsSpeedMult = state.gasMaskOn ? GAS_MASK_ADS_SPEED_MULT : 1.0;

  if (!sev || !state.gasMaskOn || !alive) {
    toxicDmgAccum = 0;
    return;
  }

  // 測試模式維持滿罐
  if (state.devTestMode) {
    state.gasFilterPct = 100;
    toxicDmgAccum = 0;
    return;
  }

  const drainRate = FILTER_DRAIN_PER_SEC[sev] || FILTER_DRAIN_PER_SEC.light;
  if ((state.gasFilterPct || 0) > 0) {
    state.gasFilterPct = Math.max(0, Number(state.gasFilterPct || 0) - drainRate * dt);
    toxicDmgAccum = 0;
    if (state.gasFilterPct <= 20 && state.gasFilterPct > 0 && now - lastFilterWarnMs >= 12000) {
      lastFilterWarnMs = now;
      playGasMaskCue("filter_warn");
      deps.showToast(`濾毒罐剩餘 ${Math.ceil(state.gasFilterPct)}%，請儘快更換濾毒罐！`, 2200);
    }
    return;
  }

  // 濾毒罐耗盡：持續吸入毒霧扣血（無視護甲）
  const dps = TOXIC_DMG_PER_SEC[sev] || TOXIC_DMG_PER_SEC.light;
  toxicDmgAccum += dps * dt;
  if (now - lastToxicCoughMs >= 2200) {
    lastToxicCoughMs = now;
    playGasMaskCue("toxic_cough");
    deps.showToast(`濾毒罐已耗盡！毒霧持續侵蝕 (-${dps} HP/秒)，請立即更換濾毒罐`, 2000);
  }
  if (toxicDmgAccum >= 1) {
    const tickDmg = Math.floor(toxicDmgAccum);
    toxicDmgAccum -= tickDmg;
    applyPlayerDamage(tickDmg, sev === "heavy" ? "重度毒霧" : "輕度毒霧", "torso", { isToxicGas: true, isPve: true });
  }
}

// ── PvP 死亡機率掉落（10%～30% 身上遊戲幣與包包物品；對戰房與榮譽幣物免掉落） ──
export function applyPvpDeathDrop() {
  if (state.devTestMode || state.inDungeon || isCustomRoomActive(state)) return { lostCoins: 0, lostItems: 0 };
  const dropRate = 0.10 + Math.random() * 0.20;
  const wallet = Math.max(0, Math.floor(Number(state.coins || 0)));
  const lostCoins = wallet > 0 ? Math.floor(wallet * dropRate) : 0;
  if (lostCoins > 0) state.coins = Math.max(0, wallet - lostCoins);

  let lostItems = 0;
  if (Array.isArray(state.lootBag) && state.lootBag.length > 0) {
    const droppableIdx = [];
    state.lootBag.forEach((it, idx) => {
      if (!it || isNoDropHonorItem(it)) return;
      if (it.kind === "apparel" || it.kind === "bag" || it.kind === "vest") return;
      droppableIdx.push(idx);
    });
    if (droppableIdx.length > 0) {
      const targetLoss = Math.max(1, Math.round(droppableIdx.length * dropRate));
      const picked = droppableIdx.sort(() => Math.random() - 0.5).slice(0, targetLoss);
      picked.sort((a, b) => b - a).forEach((idx) => {
        const entry = state.lootBag[idx];
        if (!entry) return;
        if ((entry.count || 1) > 1) {
          const dropQty = Math.max(1, Math.round(entry.count * dropRate));
          entry.count = Math.max(0, entry.count - dropQty);
          lostItems += dropQty;
          if (entry.count <= 0) state.lootBag.splice(idx, 1);
        } else {
          state.lootBag.splice(idx, 1);
          lostItems += 1;
        }
      });
    }
  }
  captureAcLedger();
  if (lostCoins > 0 || lostItems > 0) {
    deps.showToast(`PvP 陣亡掉落：-${lostCoins} 遊戲幣、-${lostItems} 件包包物品（倉庫與榮譽幣物免掉落）`, 3200);
  }
  return { lostCoins, lostItems };
}

// ── 玩家傷害計算（含樓道戰鬥 6 秒鎖樓層、毒霧／墜落／溺水無視護甲、開放載具乘員穿甲與手動 PvP 保護） ──
export function applyPlayerDamage(rawDmg, attackerName = "敵方火力", hitZone = "torso", opts = {}) {
  const now = nowMs();
  if (!state.inGame || state.manualRevivePending || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) return;
  const inCustomRoom = isCustomRoomActive(state);
  if (opts.isPvp && inCustomRoom && !isCustomRoomPlaying(state)) return;

  if (!opts.isCustomRoomOob && state.devTestMode && state.devGodMode) {
    if (now - lastGodBlockSfxMs >= 420) {
      lastGodBlockSfxMs = now;
      playTone("ricochet");
    }
    return;
  }
  // V12 階段二 §2.9.3：手動自動保護 (state.shieldOn) 僅隔離 PvP 互傷，允許正常進行 PvE 副本與環境探索；
  // 手機高速載具保護 (vehicleShieldOn) 仍維持原本完全保護行為。
  if (!opts.isCustomRoomOob && !opts.isToxicGas && !opts.isEnvFall) {
    if (state.vehicleShieldOn) return;
    if (opts.isPvp && !inCustomRoom && state.shieldOn) return;
  }
  if (opts.isPvp && !inCustomRoom && (isNpcSafeModeActive() || isSelfInRandomZombie())) return;
  if (!opts.isCustomRoomOob && !opts.isToxicGas && !opts.isEnvFall && state.inCover && !state.peeking && !opts.isExplosive) return;

  // 任何戰鬥受擊（非毒霧／非環境墜落溺水）皆觸發 6 秒樓層鎖定與 12 秒戰鬥載具呼叫鎖定
  if (!opts.isToxicGas && !opts.isCustomRoomOob && !opts.isEnvFall) {
    state.combatFloorLockUntil = Math.max(state.combatFloorLockUntil || 0, now + COMBAT_FLOOR_LOCK_MS);
    state.lastCombatAt = now;
  }

  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  const wasFullHpAndArmor = state.hp >= MAX_HP && (state.armorHp ?? 0) >= maxArm;

  if (opts.isPvp && !inCustomRoom) {
    state.stashCombatLockUntil = Math.max(state.stashCombatLockUntil, now + STASH_COMBAT_LOCK_MS);
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  } else if (!inCustomRoom && !opts.fromTestVehicle && !state.dungeon?.site?.isTest && !opts.isToxicGas && !opts.isEnvFall) {
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  }

  let dmg = Math.max(1, Math.round(rawDmg));
  // V12-B：工會戰專屬減傷 Buff（嚴格限定僅於 guildWarId 內生效，大世界無效）
  if (!opts.isCustomRoomOob && !opts.isToxicGas && !opts.isEnvFall && state.guildWarId && state.guildWarBuffs?.active) {
    const gRed = clamp(Number(state.guildWarBuffs.dmgReduce || 0), 0, 0.25);
    if (gRed > 0) dmg = Math.max(1, Math.round(dmg * (1 - gRed)));
  }

  // V12 階段二/三：PC 載具外甲吸收、開放車款乘員貫穿與暴露頂部機槍手受擊判定（Ctrl 縮艙減傷 80%）
  if (!opts.isCustomRoomOob && !opts.isToxicGas && !opts.ignoreArmor && state.platform === "pc" && state.pcVehicleKind && (state.pcVehicleHp > 0 || state.pcVehicleArmor > 0)) {
    const seatMeta = getPcVehicleSeatMeta(state.pcVehicleKind, state.pcVehicleSeat || 1);
    const openPen = !opts.isExplosive && isPcOccupantPenetrable(state.pcVehicleKind);
    const exposedGunner = !opts.isExplosive && Boolean(seatMeta?.exposed)
      && (seatMeta?.role === "pintle_gunner" || seatMeta?.role === "gunner" || seatMeta?.role === "door_gunner");
    if (exposedGunner) {
      if (seatMeta?.role === "pintle_gunner" && state.pcTurretDuck) {
        // 縮回裝甲艙內：80% 轉由車體吸收，僅 20% 擦傷
        const absorbed = Math.round(dmg * 0.8);
        if ((state.pcVehicleArmor || 0) > 0) state.pcVehicleArmor = Math.max(0, state.pcVehicleArmor - absorbed);
        else state.pcVehicleHp = Math.max(1, (state.pcVehicleHp || 1) - absorbed);
        dmg = Math.max(1, dmg - absorbed);
      }
      // 未縮艙或側門暴露射手：子彈直接命中乘員（防彈衣／頭盔仍生效）
    } else if (openPen && state.pcVehicleKind === "motorcycle") {
      // 機車完全開放：子彈 100% 繞過載具外甲直接傷及騎士（防彈衣／頭盔仍生效）
    } else if (openPen && (state.pcVehicleKind === "car" || state.pcVehicleKind === "pickup")) {
      // 轎車／皮卡無防彈裝甲：75% 穿透至乘員，25% 損耗車體結構
      const vehShare = Math.max(1, Math.round(dmg * 0.25));
      const occShare = Math.max(1, dmg - vehShare);
      if ((state.pcVehicleHp || 0) > 0) {
        state.pcVehicleHp = Math.max(0, state.pcVehicleHp - vehShare);
        const vMax = Math.max(1, Number(state.pcVehicleMaxHp || 400));
        if (state.pcVehicleHp > 0 && state.pcVehicleHp / vMax <= 0.25 && !state._pcVehSmokeWarned) {
          state._pcVehSmokeWarned = true;
          deps.showToast?.("載具起火冒黑煙！HP 低於 25%，請儘快棄車！", 2200);
        }
        if (state.pcVehicleHp <= 0) {
          spawnExplosion3D(state, state.lat, state.lng, Math.max(0.6, state.altitudeM || 0) + 1.0, 1.35);
          playTone("explosion");
          onPcVehicleDestroyed();
          dmg = Math.max(dmg, 55);
        }
      }
      if (state.pcVehicleHp > 0) dmg = occShare;
    } else {
      let rem = Math.max(1, Math.round(dmg * Number(opts.vehDmgMult || 1)));
      if ((state.pcVehicleArmor || 0) > 0) {
        const absA = Math.min(state.pcVehicleArmor, rem);
        state.pcVehicleArmor -= absA;
        rem -= absA;
      }
      if (rem > 0 && (state.pcVehicleHp || 0) > 0) {
        const absH = Math.min(state.pcVehicleHp, rem);
        state.pcVehicleHp -= absH;
        rem -= absH;
      }
      const vMax = Math.max(1, Number(state.pcVehicleMaxHp || 400));
      if (state.pcVehicleHp > 0 && state.pcVehicleHp / vMax <= 0.25 && !state._pcVehSmokeWarned) {
        state._pcVehSmokeWarned = true;
        deps.showToast?.("載具起火冒黑煙！HP 低於 25%，即將殉爆！", 2200);
      }
      if (state.pcVehicleHp <= 0) {
        spawnExplosion3D(state, state.lat, state.lng, Math.max(0.6, state.altitudeM || 0) + 1.0, 1.45);
        playTone("explosion");
        onPcVehicleDestroyed();
        dmg = Math.max(55, Math.round(rem * 0.85));
      } else {
        playTone("armor_hit");
        state.lastDamagedAt = now;
        state.hurtUntil = now + 200;
        deps.updateHudDom?.();
        return;
      }
    }
  }
  if (opts.isCustomRoomOob) {
    dmg = MAX_HP + 50;
  } else if (opts.isToxicGas || opts.ignoreArmor) {
    // 毒霧、高處墜落與溺水直接穿透防彈衣、頭盔與防爆盾
    dmg = Math.max(1, Math.round(rawDmg));
    if (opts.ignoreArmor && !opts.isToxicGas) {
      playTone("hurt");
      triggerHaptic("hurt");
    }
  } else if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const blocked = Math.min(state.riotHp, Math.round(dmg * 0.85));
    state.riotHp -= blocked; dmg = Math.max(1, dmg - blocked); triggerHaptic("shield_hit");
    if (state.riotHp <= 0) {
      state.riotHp = 0; state.riotActive = false; state.riotBrokenUntil = now + RIOT_BROKEN_CD_MS;
      playTone("armor_break");
      deps.showToast("防爆盾已破盾！須等 5 分鐘後才自動回復", 2600);
    } else {
      playTone("ricochet");
    }
  } else if (hitZone === "head") {
    if (state.helmetHp > 0 && state.helmetTier > 0) {
      const hMeta = HELMET_TIERS[state.helmetTier] || HELMET_TIERS[1];
      const hAbsorb = Math.min(state.helmetHp, Math.round(dmg * hMeta.reduce));
      state.helmetHp -= hAbsorb; dmg = Math.max(1, dmg - hAbsorb); triggerHaptic("shield_hit");
      if (state.helmetHp <= 0) {
        state.helmetHp = 0; state.helmetTier = 0;
        playTone("armor_break");
        deps.showToast("頭盔已破碎！後續爆頭將造成真實傷害", 2200);
      } else {
        playTone("armor_hit");
      }
    } else {
      if (!opts.isPvp) dmg = Math.round(dmg * 2.0);
      playTone("hurt"); triggerHaptic("hurt");
    }
  } else if (hitZone === "limb") {
    if (!opts.isPvp) dmg = Math.max(1, Math.round(dmg * 0.85));
    state.crippledUntil = Math.max(state.crippledUntil || 0, now + 4000); playTone("hurt"); triggerHaptic("hurt");
  } else if ((state.armorHp || 0) > 0) {
    const prevArmor = state.armorHp;
    const armorNeed = Math.round(dmg * 0.7);
    const armorLost = Math.min(state.armorHp, armorNeed);
    state.armorHp -= armorLost;
    dmg = Math.max(1, Math.round(dmg * 0.3) + (armorNeed - armorLost));
    playTone(prevArmor > 0 && state.armorHp <= 0 ? "armor_break" : "armor_hit");
    triggerHaptic("shield_hit");
  } else {
    playTone("hurt"); triggerHaptic("hurt");
  }

  if (opts.isPvp && opts.isFragGrenade && wasFullHpAndArmor && state.hp - dmg <= 0) {
    dmg = Math.max(1, state.hp - 1);
  }

  state.hp = Math.max(0, state.hp - dmg);
  state.lastDamagedAt = now;
  state.hpRegenActive = false;
  state.hurtUntil = now + 260;
  if (deps.isTacMapOpen()) deps.showMapAlert(`遭受 ${attackerName} 攻擊 (-${dmg} HP)！點此返回戰場`);

  if (state.hp <= 0) {
    let endedQuickLabel = "";
    if (!state.inDungeon && !inCustomRoom && (isSkirmishActive() || isZombieHordeActive())) {
      endedQuickLabel = isZombieHordeActive() ? "喪屍圍城" : "遭遇戰";
      abandonActiveMission(state);
      state.dungeonEnemies = (state.dungeonEnemies || []).filter((m) => m && !m.isSkirmishMob && !m.isZombieHordeMob);
    }

    if (!state.inDungeon && !inCustomRoom && (opts.fromTestVehicle || hasActiveTestVehicle())) {
      deps.restoreTestVehicleSession(false);
      return;
    }
    if (!state.dungeon?.site?.isTest && !inCustomRoom) state.deaths += 1;
    state.firing = false; state.riotActive = false; state.ironSightActive = false;
    state.heldThrowable = null; state.fragEquipped = false; state.rocketEquipped = false;
    clearReloadState();

    if (isGuildWarActive(state)) {
      handlePlayerDownedInGuildWar();
      deps.updateHudDom(); syncSelf(true);
      return;
    }

    if (state.inDungeon && state.dungeon) {
      state.dungeon.spectating = true;
      state.dungeonDownOrigin = { lat: state.lat, lng: state.lng };
      state.dungeon.wipeEndAt = now + DUNGEON_DOWN_WAIT_MS;
      deps.showToast(`你在副本中倒地！等待救援 30 秒（移動超過 ${DUNGEON_DOWN_MOVE_EXIT_M}m 判定退出）`, 3200);
    } else if (inCustomRoom) {
      state.deadUntil = now + CUSTOM_ROOM_RESPAWN_MS;
      state.manualRevivePending = true;
      if (opts.isCustomRoomOob) {
        recordCustomRoomKill("", state.uid);
        state.lastKillerTaunt = null;
        deps.showDeathTauntCard(null);
        deps.showToast("超出對戰房範圍超過 8 秒判定陣亡！5 秒後請返回範圍內點擊復活", 2800);
      } else {
        if (opts.isPvp && opts.fromUid) recordCustomRoomKill(opts.fromUid, state.uid);
        const killerObj = opts.fromUid ? state.enemies.get(opts.fromUid) : null;
        const kt = killerObj?.killTaunt || { stickerId: KILL_TAUNT_STICKERS[0].id, text: "太輕鬆了" };
        state.lastKillerTaunt = opts.isPvp
          ? {
              killerName: attackerName || killerObj?.codename || "房內對手",
              guildName: killerObj?.guildName || "",
              guildIcon: killerObj?.guildIcon || "",
              weaponName: opts.weaponName || "",
              stickerId: kt.stickerId || KILL_TAUNT_STICKERS[0].id,
              text: kt.text || "太輕鬆了",
              medalId: killerObj?.equippedMedal || "",
            }
          : null;
        deps.showDeathTauntCard(state.lastKillerTaunt);
        deps.showToast(`對戰房陣亡（遭 ${attackerName} 擊倒）！5 秒後請手動點擊復活`, 2400);
      }
    } else {
      const respawnDurMs = state.platform === "pc" ? PC_RESPAWN_MS : PVP_MANUAL_RESPAWN_MS;
      const respawnSec = Math.round(respawnDurMs / 1000);
      state.deadUntil = now + respawnDurMs;
      state.manualRevivePending = true;
      if (opts.isPvp) {
        applyPvpDeathDrop();
        if (opts.fromUid) sendPvpKillCreditEvent(opts.fromUid);
        const killerObj = opts.fromUid ? state.enemies.get(opts.fromUid) : null;
        const kt = killerObj?.killTaunt || { stickerId: KILL_TAUNT_STICKERS[0].id, text: "太輕鬆了" };
        state.lastKillerTaunt = {
          killerName: attackerName || killerObj?.codename || "敵方特勤",
          guildName: killerObj?.guildName || "",
          guildIcon: killerObj?.guildIcon || "",
          weaponName: opts.weaponName || "",
          stickerId: kt.stickerId || KILL_TAUNT_STICKERS[0].id,
          text: kt.text || "太輕鬆了",
          medalId: killerObj?.equippedMedal || "",
        };
        deps.showDeathTauntCard(state.lastKillerTaunt);
      } else {
        state.lastKillerTaunt = null;
        deps.showDeathTauntCard(null);
      }
      deps.showToast(
        endedQuickLabel
          ? `${endedQuickLabel}挑戰失敗（遭 ${attackerName} 擊倒）！${respawnSec} 秒後請手動點擊復活`
          : `遭 ${attackerName} 擊倒！${respawnSec} 秒後請手動點擊復活`,
        2600
      );
    }
    deps.updateHudDom(); syncSelf(true);
    return;
  }
  deps.requestHudUpdate();
  syncSelf(false, true);
}

// ── 戰術補給動作（整合濾毒罐更換動畫） ──
export function triggerSupplyAction(itemId) {
  const now = nowMs();
  if (itemId === "reviveSyringe") {
    useSupplyItem("reviveSyringe");
    return;
  }
  if (itemId === "gasFilter") {
    useGasFilterCanister(now);
    return;
  }
  if (state.actionFx && now < state.actionFx.endAt) return;
  const qs = ensureQuickSupplies(state);
  const prevHp = state.hp, prevArm = state.armorHp;
  const prevCnt = Number(qs[itemId] || 0);
  const prevSed = state.sedativeUntil || 0;
  const prevBuff = state.activeBuff?.endAt || 0;

  useSupplyItem(itemId);

  const used = state.devTestMode || Number(qs[itemId] || 0) < prevCnt
    || state.hp > prevHp || state.armorHp > prevArm
    || (state.sedativeUntil || 0) > prevSed || (state.activeBuff?.endAt || 0) > prevBuff;

  if (!used) return;
  const animIds = new Set(["plate", "med", "sedative", "adrA", "adrB", "adrC"]);
  if (animIds.has(itemId)) {
    const dur = itemId === "plate" ? 1200 : 1000;
    clearReloadState();
    state.scopeIdx = 0;
    state.ironSightActive = false;
    state.firing = false;
    state.actionFx = { type: itemId, startAt: now, endAt: now + dur };
    deps.updateHudDom();
  }
}

// ── V11.5 統一換彈結算（主迴圈、開火與換彈前共用，徹底杜絕換彈尾聲按射擊誤判彈匣為 0 重複換彈） ──
export function finishReloadIfReady(now = nowMs()) {
  // PC 載具同軸機槍獨立裝填結算（不干擾主砲／機砲運作）
  if (state.platform === "pc" && state.pcVehicleKind && (state.pcCoaxReloadUntil || 0) > 0 && now >= state.pcCoaxReloadUntil) {
    const coax = getPcVehicleCoaxWeapon(state.pcVehicleKind, state.pcVehicleSeat || 1);
    state.pcCoaxReloadStartAt = 0;
    state.pcCoaxReloadUntil = 0;
    if (coax) {
      const mags = ensurePcVehicleMags(state, state.pcVehicleKind);
      const maxMag = Math.max(1, Number(coax.mag || 120));
      const curMag = clamp(Math.floor(Number(mags[coax.id] ?? 0)), 0, maxMag);
      const need = Math.max(0, maxMag - curMag);
      if (need > 0) {
        const avail = getVehicleAmmoReserve(coax.ammoKey);
        const take = Math.min(need, avail);
        consumeVehicleAmmoReserve(coax.ammoKey, take);
        mags[coax.id] = curMag + take;
      }
      playReloadStage("mag_in");
      deps.requestHudUpdate();
    }
  }

  // PC 載具主武裝計時裝填結算（所有載具機砲／重機槍／主砲／火箭彈皆須走完裝填倒數才補入彈匣）
  if (state.platform === "pc" && state.pcVehicleKind && (state.pcVehicleReloadUntil || 0) > 0) {
    if (now < state.pcVehicleReloadUntil) return false;
    const vWeaps = getPcVehicleWeapons(state.pcVehicleKind);
    const targetId = state.pcVehicleReloadWeaponId || getActivePcVehicleWeapon(state)?.id || "";
    const vw = vWeaps.find((w) => w.id === targetId) || getActivePcVehicleWeapon(state);
    state.pcVehicleReloadStartAt = 0;
    state.pcVehicleReloadUntil = 0;
    state.pcVehicleReloadWeaponId = "";
    state.pcVehicleReloadPendingAdd = 0;
    if (vw) {
      const mags = ensurePcVehicleMags(state, state.pcVehicleKind);
      const maxMag = Math.max(1, Number(vw.mag || 30));
      const curMag = clamp(Math.floor(Number(mags[vw.id] ?? 0)), 0, maxMag);
      const need = Math.max(0, maxMag - curMag);
      if (need > 0) {
        const avail = getVehicleAmmoReserve(vw.ammoKey);
        const take = Math.min(need, avail);
        consumeVehicleAmmoReserve(vw.ammoKey, take);
        mags[vw.id] = curMag + take;
        if (vw.id === "heli_rockets") state.pcHeliRocketMag = mags[vw.id];
      }
      playReloadStage(vw.ammoKey === "rockets" ? "gl_close" : "mag_in");
      triggerHaptic("reload_done");
      deps.showToast(`${vw.name} 裝填完成 (${mags[vw.id]}/${maxMag})`, 1400);
      deps.requestHudUpdate();
      return true;
    }
  }

  if (!state.reloadingUntil || state.reloadingUntil <= 0) return false;
  const w = getCurrentWeapon();
  if (!w) return false;

  if (state.pumpReloadActive) {
    if (now < (state.pumpNextShellAt || 0)) return false;
    const cur = state.ammo[state.weaponIdx] || 0;
    const avail = state.devTestMode ? 9999 : Math.max(0, Number(state.ammoReserve?.[w.ammo] || 0));
    const isGlShell = w.reloadType === "revolver_gl" || w.reloadType === "pump_gl";
    const wasQuad = Boolean(state.quadLoadActive);
    const batch = wasQuad ? Math.min(4, w.mag - cur, avail) : 1;
    if (batch > 0 && cur < w.mag && avail > 0) {
      state.ammo[state.weaponIdx] = cur + batch;
      if (!state.devTestMode) state.ammoReserve[w.ammo] = avail - batch;
      if (!wasQuad) playReloadStage(isGlShell ? "gl_shell_in" : "shell_in");
    }
    state.quadLoadActive = false;
    const singleInterval = Math.max(180, state.pumpBaseShellMs || (isGlShell ? GL_SHELL_RELOAD_MS : PUMP_SHELL_RELOAD_MS));
    if (wasQuad) state.pumpShellIntervalMs = singleInterval;

    const nextCur = state.ammo[state.weaponIdx] || 0;
    const nextAvail = state.devTestMode ? 9999 : Math.max(0, Number(state.ammoReserve?.[w.ammo] || 0));
    if (nextCur >= w.mag || nextAvail <= 0) {
      clearReloadState();
      playReloadStage(w.reloadType === "revolver_gl" ? "gl_close" : "pump_rack");
      triggerHaptic("reload_done");
    } else {
      state.pumpNextShellAt = now + state.pumpShellIntervalMs;
      state.reloadingUntil = now + state.pumpShellIntervalMs * Math.min(w.mag - nextCur, nextAvail);
    }
    deps.requestHudUpdate();
    return true;
  }

  if (now < state.reloadingUntil) return false;
  clearReloadState();
  triggerHaptic("reload_done");
  if (state.devTestMode) {
    state.ammo[state.weaponIdx] = w.mag;
  } else if (w.ammo === "rocket") {
    const cur = state.ammo[state.weaponIdx] || 0;
    const take = Math.min(Math.max(0, w.mag - cur), Math.max(0, state.rockets || 0));
    state.rockets -= take; state.ammo[state.weaponIdx] = cur + take;
  } else {
    const cur = state.ammo[state.weaponIdx] || 0;
    const avail = Math.max(0, Number(state.ammoReserve?.[w.ammo] || 0));
    const take = Math.min(Math.max(0, w.mag - cur), avail);
    state.ammoReserve[w.ammo] = avail - take; state.ammo[state.weaponIdx] = cur + take;
  }
  deps.requestHudUpdate();
  return true;
}

export function startReload() {
  const now = nowMs();
  // PC 武裝載具武裝計時裝填；乘員持槍座位 (allowHandWeapon) 直接走真實個人武器換彈（任意車速皆可按 R 換彈）
  if (state.platform === "pc" && state.pcVehicleKind && !isPcSeatUsingHandWeapon(state)) {
    finishReloadIfReady(now);
    const mags = ensurePcVehicleMags(state, state.pcVehicleKind);
    // 若有同軸機槍且未滿彈匣，按 R 時一併觸發同軸機槍獨立裝填
    const coax = getPcVehicleCoaxWeapon(state.pcVehicleKind, state.pcVehicleSeat || 1);
    if (coax && (state.pcCoaxReloadUntil || 0) <= now) {
      const cMax = Math.max(1, Number(coax.mag || 120));
      const cCur = clamp(Math.floor(Number(mags[coax.id] ?? 0)), 0, cMax);
      if (cCur < cMax && getVehicleAmmoReserve(coax.ammoKey) > 0) {
        state.pcCoaxReloadStartAt = now;
        state.pcCoaxReloadUntil = now + Math.max(1500, Number(coax.reloadMs || 3800));
      }
    }
    if ((state.pcVehicleReloadUntil || 0) > now) return;
    const vw = getActivePcVehicleWeapon(state);
    if (!vw) return;
    const maxMag = Math.max(1, Number(vw.mag || 30));
    const curMag = clamp(Math.floor(Number(mags[vw.id] ?? 0)), 0, maxMag);
    const need = maxMag - curMag;
    if (need <= 0) {
      deps.showToast(`${vw.name} 彈匣已滿 (${curMag}/${maxMag})`, 1200);
      return;
    }
    const avail = getVehicleAmmoReserve(vw.ammoKey);
    if (avail <= 0) {
      playTone("empty");
      deps.showToast(`${vw.name} ${vw.ammoLabel}儲備已耗盡！請至商店購買彈藥`, 1700);
      return;
    }
    const reloadMs = Math.max(1200, Number(vw.reloadMs || 2600));
    state.firing = false;
    state.pcVehicleReloadStartAt = now;
    state.pcVehicleReloadUntil = now + reloadMs;
    state.pcVehicleReloadWeaponId = vw.id;
    state.pcVehicleReloadPendingAdd = Math.min(need, avail);
    playReloadStage(vw.ammoKey === "rockets" ? "gl_open" : "mag_out");
    deps.showToast(`${vw.name} 裝填中… (${(reloadMs / 1000).toFixed(1)} 秒)`, Math.min(reloadMs, 2200));
    deps.requestHudUpdate();
    return;
  }
  finishReloadIfReady(now);
  if (state.heldThrowable || state.reloadingUntil > now) return;
  if (now < (state.equipUntil || 0) || now < (state.actionFx?.endAt || 0)) return;
  const w = getCurrentWeapon();
  clampAllSlotAmmo();
  const curAmmo = state.ammo[state.weaponIdx] || 0;
  const need = w.mag - curAmmo;
  if (need <= 0) return;
  const reserve = state.devTestMode
    ? 9999
    : (w.ammo === "rocket" ? Number(state.rockets || 0) : Number(state.ammoReserve?.[w.ammo] || 0));
  if (reserve <= 0) { deps.showToast(`${w.ammo.toUpperCase()} 備彈已耗盡，請至商店購買彈藥`, 1600); return; }

  if (state.scopeIdx !== 0 || state.ironSightActive) {
    state.scopeIdx = 0; state.ironSightActive = false; playReloadStage("scope_out");
  }
  state.firing = false;
  state.inspectUntil = 0;

  const adrB = getActiveAdrenaline(state, now) === "adrB";
  state.reloadStartAt = now;

  if (isShellByShellWeapon(w)) {
    const isGlShell = w.reloadType === "revolver_gl" || w.reloadType === "pump_gl";
    const shellMs = Math.round((isGlShell ? GL_SHELL_RELOAD_MS : PUMP_SHELL_RELOAD_MS) * (adrB ? 0.7 : 1));
    const canQuad = !isGlShell && need >= 4 && reserve >= 4 && Math.random() < 0.38;
    state.quadLoadActive = canQuad;
    state.reloadVariant = canQuad ? 2 : 1;
    state.pumpBaseShellMs = shellMs;
    const quadDurMs = Math.round(shellMs * 1.45);
    const remainAfterQuad = Math.max(0, Math.min(need, reserve) - 4);
    const totalMs = canQuad
      ? quadDurMs + remainAfterQuad * shellMs
      : shellMs * Math.min(need, reserve);
    state.pumpReloadActive = true;
    state.pumpShellIntervalMs = canQuad ? quadDurMs : shellMs;
    state.pumpNextShellAt = now + state.pumpShellIntervalMs;
    state.reloadTotalMs = totalMs;
    state.reloadingUntil = now + totalMs;
    playReloadStage(canQuad ? "shell_quad_in" : (w.reloadType === "revolver_gl" ? "gl_open" : "pump_start"));
  } else {
    state.quadLoadActive = false;
    const r = Math.random();
    state.reloadVariant = r < 0.40 ? 1 : (r < 0.70 ? 2 : 3);
    const totalMs = Math.round(w.reloadMs * (adrB ? 0.7 : 1));
    state.pumpReloadActive = false; state.pumpNextShellAt = 0;
    state.reloadTotalMs = totalMs; state.reloadingUntil = now + totalMs;
  }
  deps.advanceTutorialIf(1);
  deps.requestHudUpdate();
}

export function equipThrowable(type) {
  if (state.platform === "pc" && state.pcVehicleKind) {
    deps.showToast("載具駕駛中無法使用投擲物，僅可使用 [V] 道具補給", 1700);
    return;
  }
  if (state.swimming || state.underwater) {
    deps.showToast("水中無法使用投擲物（僅能使用衝鋒槍與手槍）", 1600);
    return;
  }
  const labelMap = { flash: "閃光彈", smoke: "煙霧彈", frag: "破片手榴彈" };
  if (isCustomRoomItemBanned(state, type)) {
    deps.showToast(`此對戰房已禁用${labelMap[type] || "此投擲物"}`, 1600);
    return;
  }
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode && (qt[type] || 0) <= 0) {
    deps.showToast(`${labelMap[type] || "道具"}配額已空！請開包包「配額」補充`, 1800);
    return;
  }
  state.heldThrowable = type; state.lastThrowableType = type; state.fragEquipped = type === "frag";
  state.rocketEquipped = false; clearReloadState(); state.scopeIdx = 0; state.ironSightActive = false; state.firing = false;
  state.inspectUntil = 0;
  state.equipMs = 260; state.equipUntil = nowMs() + 260;
  syncDistanceWheelPanel(); deps.renderWeaponStrip(); deps.updateHudDom();
  const hintCtrl = (state.aimSplitEnabled && state.gamepadConnected) ? "推搖桿或調整仰角控距" : "調整鏡頭仰角控距";
  deps.showToast(`${labelMap[type]}已手持：${hintCtrl} (2~30m)，落彈 2 秒引爆`, 1600);
}

export function computeThrowSolution(type, now, applyScatter = false) {
  void type;
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const activeFovH = getActiveFovHNow();
  const aim = getEffectiveBallisticAim(state, activeFovH);
  const distM = clamp(calcPitchThrowDist(aim.effPitch), 2, THROW_MAX_M);
  const errM = calcImpactScatterRadiusM(distM, true, null, state);

  let dest = offsetLatLng(state.lat, state.lng, distM, aim.effHeading);
  if (applyScatter && errM > 0.05) {
    dest = offsetLatLng(dest.lat, dest.lng, Math.sqrt(Math.random()) * errM, Math.random() * 360);
  }

  const chPos = getCrosshairCenter(state, cw, ch, now);
  const projected = getProjectedTargets(state, cw, ch, getCurrentZoom(), now);
  let best = null, bestErr = 95;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.wallBlocked || t.dist > THROW_MAX_M + 10) continue;
    const err = Math.hypot(t.sx - chPos.x, t.sy - chPos.y);
    if (err < bestErr) { bestErr = err; best = t; }
  }
  const targetName = best ? (best.raw.name || best.raw.codename || "目標") : "";
  const targetDist = best ? Math.round(best.dist) : 0;

  return { distM, errM, lat: dest.lat, lng: dest.lng, effPitch: aim.effPitch, targetName, targetDist };
}

export function computeLauncherSolution(weapon, now, applyScatter = false) {
  const meta = getLauncherRangeMeta(weapon);
  const effMaxDist = Math.min(meta.maxDist, Number(weapon?.range) || meta.maxDist);
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const activeFovH = getActiveFovHNow();
  const aim = getEffectiveBallisticAim(state, activeFovH);
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const projected = getProjectedTargets(state, cw, ch, getCurrentZoom(), now);

  let best = null, bestErr = 98;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.wallBlocked || t.dist > effMaxDist + 20) continue;
    const err = Math.hypot(t.sx - chPos.x, t.sy - chPos.y);
    if (err < bestErr) { bestErr = err; best = t; }
  }
  const targetName = best ? (best.raw.name || best.raw.codename || "目標") : "";
  const targetDist = best ? Math.round(best.dist) : 0;

  const isAirTarget = Boolean(best && best.isVehicle && best.raw?.isFlying && best.dist > 0);
  const distM = isAirTarget
    ? clamp(Math.round(best.dist), meta.minDist, effMaxDist)
    : clamp(calcPitchLauncherDist(aim.effPitch, weapon), meta.minDist, effMaxDist);
  const errM = isAirTarget
    ? Math.max(2, Math.round(calcImpactScatterRadiusM(distM, false, weapon, state) * 0.5))
    : calcImpactScatterRadiusM(distM, false, weapon, state);

  let dest = (isAirTarget && Number.isFinite(best.raw.lat) && Number.isFinite(best.raw.lng))
    ? { lat: best.raw.lat, lng: best.raw.lng }
    : offsetLatLng(state.lat, state.lng, distM, aim.effHeading);
  if (applyScatter && errM > 0.05) {
    dest = offsetLatLng(dest.lat, dest.lng, Math.sqrt(Math.random()) * errM, Math.random() * 360);
  }

  return { distM, errM, lat: dest.lat, lng: dest.lng, effPitch: aim.effPitch, targetName, targetDist, meta, isAirTarget };
}

export function throwGrenade(type) {
  const now = nowMs();
  const inCustomRoom = isCustomRoomActive(state);
  const labelMap = { flash: "閃光彈", smoke: "煙霧彈", frag: "破片手榴彈" };
  if (inCustomRoom && !isCustomRoomPlaying(state)) { deps.showToast("對戰房尚未開戰，請等待房主點擊開始對戰", 1500); return false; }
  if (isCustomRoomItemBanned(state, type)) { deps.showToast(`此對戰房已禁用${labelMap[type] || "此投擲物"}`, 1600); return false; }
  if (state.shieldOn) { deps.showToast("自動保護啟動中，無法使用投擲物（左鍵或設定解除後可作戰）", 1500); return false; }
  if (now < (state.shieldUnlockFireGuardUntil || 0)) return false;
  if (state.vehicleShieldOn) { deps.showToast("高速移動保護中，無法投擲", 1400); return false; }
  if (state.swimming || state.underwater) { deps.showToast("水中無法使用投擲物", 1400); return false; }
  if (state.inCover && !state.peeking) { deps.showToast("遮蔽物隱蔽中，請伸出手機露頭後再投擲", 1500); return false; }
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode) {
    if ((qt[type] || 0) <= 0) { deps.showToast(`${labelMap[type] || "道具"}配額已空！請開包包「配額」補充`, 1800); return false; }
    if (!(type === "flash" && state.tutorial.active)) qt[type] = Math.max(0, (qt[type] || 0) - 1);
  }
  if (type === "flash") deps.advanceTutorialIf(3);
  state.combatFloorLockUntil = Math.max(state.combatFloorLockUntil || 0, now + COMBAT_FLOOR_LOCK_MS);
  state.lastCombatAt = now;
  const sol = computeThrowSolution(type, now, true);
  const flightMs = clamp(Math.round(360 + sol.distM * 18), 420, 920);
  const landedAt = now + flightMs;
  const detonateAt = landedAt + GRENADE_POST_LAND_FUSE_MS;
  const myFloor = getSelfFloor();
  const baseThrowAlt = Math.max(0.2, Number(state.altitudeM || 0)) + (state.isCrouching ? 1.05 : 1.45);
  const grenObj = {
    id: `gr_${now}_${Math.random().toString(36).slice(2, 6)}`,
    type, ownerUid: state.uid, isRemoteVisual: false,
    fromLat: state.lat, fromLng: state.lng, lat: sol.lat, lng: sol.lng,
    fromAltM: baseThrowAlt,
    prevLat: state.lat, prevLng: state.lng, prevAltM: baseThrowAlt,
    apexM: clamp(1.2 + sol.distM * 0.14, 1.4, 5.2),
    bounces: 0,
    stopped: false,
    fromIndoor: state.aiMode === "indoor",
    floor: myFloor,
    pitch: sol.effPitch, startMs: now, landedAt, detonateAt,
  };
  state.flyingGrenades.push(grenObj);

  if (inCustomRoom || (!isNpcSafeModeActive() && !isSelfInRandomZombie())) {
    state.enemies.forEach((e, uid) => {
      if (!e || (e.deadUntil || 0) > now) return;
      if (!isSameCustomRoomPlane(state, e)) return;
      if (!inCustomRoom && (e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
      if (state.aiMode === "indoor" && Math.abs(Math.round(Number(e.floor ?? 1)) - myFloor) > 1) return;
      if (distMeters(sol.lat, sol.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng) <= 55) {
        sendPvpGrenadeVisualEvent(uid, grenObj);
      }
    });
  }

  playTone("hit"); triggerHaptic("throw");
  deps.showToast(`${labelMap[type]}投出 (${sol.distM}m ±${sol.errM}m · 落彈 2s 引爆)`, 1200);
  deps.requestHudUpdate(); syncSelf(false, true);
  return true;
}

function getMedalMobDmgMult(mob) {
  if (!mob) return 1;
  const mp = state.medalPerks || {};
  let mult = 1;
  if (mob.isZombie) mult += Math.max(0, Number(mp.zombieDmgBonus || 0));
  else mult += Math.max(0, Number(mp.mobDmgBonus || 0));
  if (mob.isBoss) mult += Math.max(0, Number(mp.bossDmgBonus || 0));
  return mult;
}

// ── V12 階段二：PC 載具雙火控統一射擊核心（主武器 LMB 與同軸機槍 RMB 獨立冷卻／裝填／多掛點視差收束／砲彈火箭分流／跳彈）──
function executePcVehicleShot(vw, isCoax, now) {
  if (!vw || !state.pcVehicleKind) {
    if (!isCoax) state.firing = false;
    return;
  }

  const mags = ensurePcVehicleMags(state, state.pcVehicleKind);
  const maxMag = Math.max(1, Number(vw.mag || 30));
  const curMag = clamp(Math.floor(Number(mags[vw.id] ?? 0)), 0, maxMag);

  if (curMag <= 0) {
    const avail = getVehicleAmmoReserve(vw.ammoKey);
    if (avail > 0) {
      if (isCoax) {
        if ((state.pcCoaxReloadUntil || 0) <= now) {
          state.pcCoaxReloadStartAt = now;
          state.pcCoaxReloadUntil = now + Math.max(1500, Number(vw.reloadMs || 3800));
          playReloadStage("mag_out");
          deps.requestHudUpdate();
        }
      } else {
        startReload();
      }
    } else {
      playTone("empty");
      const allW = getPcVehiclePrimaryWeapons(state.pcVehicleKind, state.pcVehicleSeat || 1);
      deps.showToast(
        allW.length > 1
          ? `${vw.name} ${vw.ammoLabel}已耗盡！請按 [Tab/滾輪] 切換武器或至商店購買`
          : `${vw.name} ${vw.ammoLabel}已耗盡！請至商店購買彈藥`,
        1800
      );
    }
    if (!isCoax) state.firing = false;
    return;
  }

  const isHeliVeh = state.pcVehicleKind === "heli";
  const isHeliRocket = isHeliVeh && (vw.hardpoint === "wing_pod" || vw.type === "heli_rocket" || vw.type === "rocket_missile" || vw.id === "heli_rockets");
  const isRoofPintle = vw.hardpoint === "roof_mg" || vw.hardpoint === "bed_mg";
  if (isRoofPintle && state.pcTurretDuck) {
    if (!isCoax) state.firing = false;
    return;
  }

  mags[vw.id] = Math.max(0, curMag - 1);
  if (vw.id === "heli_rockets") state.pcHeliRocketMag = mags[vw.id];

  const cdMs = Math.round(60000 / Math.max(12, vw.rpm || 60));
  if (isCoax) {
    state.pcCoaxFireCdUntil = now + cdMs;
  } else {
    state.pcVehicleFireCdUntil = now + cdMs;
  }
  state.lastShotMs = now;
  state.lastFireAt = now;
  state.lastCombatAt = now;
  state.fireSeq = (state.fireSeq || 0) + 1;
  // 嚴格分離各武器掛點火光與後座：
  // - 直升機外掛火箭巢 (wing_pod)：僅觸發對應左/右短翼火箭巢火光與尾煙，絕不觸發機鼻 30mm 機砲火光或砲管後座！
  // - 車頂／貨斗獨立機槍架 (roof_mg / bed_mg)：僅觸發獨立機槍槍口火光，絕不觸發主砲砲管火光！
  if (!isCoax) {
    if (isHeliRocket) {
      state.pcVehicleFlashHardpoint = "wing_pod";
      state.pcWingPodSide = (state.pcHardpointSide || 1) >= 0 ? 1 : -1;
      state.pcWingPodFlashUntil = now + 185;
    } else if (isRoofPintle) {
      state.pcVehicleFlashHardpoint = vw.hardpoint;
      state.pcPintleFlashUntil = now + 72;
    } else {
      state.pcVehicleFlashHardpoint = vw.hardpoint || (isHeliVeh ? "nose_gun" : "main_barrel");
      state.pcVehicleRecoil = Math.min(1, (state.pcVehicleRecoil || 0) + (vw.recoil || 0.45));
      state.pcVehicleFlashUntil = now + (vw.type === "bullet" ? 65 : 150);
    }
  }
  // 連續射擊散佈擴張（Bloom）
  const bloomStep = vw.type === "bullet" ? (vw.ammoKey === "autocannon" ? 0.065 : 0.042) : 0.025;
  state.pcVehSpreadBloom = clamp((state.pcVehSpreadBloom || 0) + bloomStep, 0, 0.72);
  trackFunnelStep("first_shot");

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = Math.max(1, Number(state.pcVehicleZoom || 1));
  const activeFovH = getActiveFovHNow() / zoom;
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  const db = deps.getDb();
  const fb = deps.getFb();
  const inCustomRoom = isCustomRoomActive(state);
  const myFloor = getSelfFloor();

  // 實彈發射方向：
  // - 直升機外掛火箭固定隨機身機鼻指向
  // - 車頂／貨斗獨立機槍架隨 pcPintleYaw / pcPintlePitch 指向（與主砲塔完全解耦）
  // - 其餘主武裝隨主砲塔 pcTurretYaw / pcTurretPitch 指向
  const fireYawDeg = isHeliRocket
    ? normDeg(Number(state.pcVehicleHullHeading ?? state.heading ?? 0))
    : (isRoofPintle
      ? normDeg(Number(state.pcPintleYaw ?? state.heading ?? 0))
      : normDeg(Number(state.pcTurretYaw ?? state.heading ?? 0)));
  const firePitchDeg = isHeliRocket
    ? clamp(Number(state.pitch || 0) - 2, -55, 25)
    : (isRoofPintle
      ? clamp(Number(state.pcPintlePitch ?? state.pitch ?? 0), -15, 60)
      : clamp(Number(state.pcTurretPitch ?? state.pitch ?? 0), -55, 65));

  // 將砲塔與玩家視角間之實際角差投影到螢幕準心基準點（雙準心實砲指向！）
  const yawDelta = diffDeg(fireYawDeg, Number(state.heading || 0));
  const pitchDelta = firePitchDeg - Number(state.pitch || 0);
  const pxPerDegX = cw / Math.max(12, activeFovH);
  const pxPerDegY = ch / Math.max(10, activeFovH * (ch / Math.max(1, cw)));
  const gunCenterX = chPos.x + yawDelta * pxPerDegX;
  const gunCenterY = chPos.y - pitchDelta * pxPerDegY;

  const dynSpreadDeg = computePcVehicleDynamicSpread(state, vw);
  state.pcVehCurrentSpreadDeg = dynSpreadDeg;
  const muzzleOrigin = computeVehicleHardpointOrigin(vw, fireYawDeg);

  // 打空自動進入裝填倒數
  const autoReloadIfEmpty = () => {
    if (mags[vw.id] > 0) return;
    const avail = getVehicleAmmoReserve(vw.ammoKey);
    if (avail <= 0) return;
    if (isCoax) {
      if ((state.pcCoaxReloadUntil || 0) <= now) {
        state.pcCoaxReloadStartAt = now;
        state.pcCoaxReloadUntil = now + Math.max(1500, Number(vw.reloadMs || 3800));
        playReloadStage("mag_out");
      }
    } else {
      startReload();
    }
  };

  // A) 主砲砲彈 (tank_shell) 與火箭彈／反甲飛彈 (rocket_missile) 分流拋射
  if (vw.type === "rocket" || vw.type === "heli_rocket" || vw.type === "rocket_missile" || vw.type === "tank_shell") {
    const isTankShell = vw.type === "tank_shell" || vw.projectileType === "tank_shell" || vw.id === "tank_cannon";
    const fromAltM = muzzleOrigin.altM;
    let bestTgt = null, bestErr = 110;
    for (const t of projected) {
      if (t.dead || t.isAlly || t.wallBlocked || t.dist > vw.range) continue;
      if ((t.isMob || t.isVehicle) && (t.raw.hp ?? 0) <= 0) continue;
      const tLatCheck = t.raw?.dispLat ?? t.raw?.lat;
      const tLngCheck = t.raw?.dispLng ?? t.raw?.lng;
      const tAltCheck = t.isVehicle && (t.raw?.isHeli || t.raw?.kind === "heli") ? (Number(t.raw.altitudeM) || 14) : 1.3;
      if (isLineOfSightBlockedByBuilding3D(muzzleOrigin.lat, muzzleOrigin.lng, fromAltM, tLatCheck, tLngCheck, tAltCheck)) continue;
      const err = Math.hypot(t.sx - gunCenterX, t.sy - gunCenterY);
      if (err < bestErr) { bestErr = err; bestTgt = t; }
    }

    let fireLat, fireLng, fireDistM, targetAltM;
    const scatterYaw = fireYawDeg + (Math.random() - 0.5) * dynSpreadDeg * 0.9;
    const scatterPitch = firePitchDeg + (Math.random() - 0.5) * dynSpreadDeg * 0.7;
    if (bestTgt && bestTgt.raw && Number.isFinite(bestTgt.raw.dispLat ?? bestTgt.raw.lat)) {
      fireLat = bestTgt.raw.dispLat ?? bestTgt.raw.lat;
      fireLng = bestTgt.raw.dispLng ?? bestTgt.raw.lng;
      fireDistM = Math.max(10, Math.round(distMeters(muzzleOrigin.lat, muzzleOrigin.lng, fireLat, fireLng)));
      targetAltM = bestTgt.isVehicle && (bestTgt.raw.isHeli || bestTgt.raw.kind === "heli")
        ? (Number(bestTgt.raw.altitudeM) || 14)
        : 1.3;
      // 動態散佈略微偏移落點（停穩時幾乎零偏）
      if (dynSpreadDeg > 0.35) {
        const missOffM = fireDistM * Math.tan((dynSpreadDeg * Math.PI) / 180) * 0.38 * Math.random();
        const offPt = offsetLatLng(fireLat, fireLng, missOffM, Math.random() * 360);
        fireLat = offPt.lat;
        fireLng = offPt.lng;
      }
    } else {
      const eyeAlt = fromAltM;
      if (scatterPitch < -1.0) {
        fireDistM = clamp(Math.round(eyeAlt / Math.tan((-scatterPitch * Math.PI) / 180)), 12, vw.range);
      } else {
        fireDistM = clamp(Math.round(165 + Math.max(0, scatterPitch) * 3.8), 45, vw.range);
      }
      const pt = offsetLatLng(muzzleOrigin.lat, muzzleOrigin.lng, fireDistM, scatterYaw);
      fireLat = pt.lat;
      fireLng = pt.lng;
      targetAltM = 0.75;
    }

    // 實心 3D 建築物阻擋：砲彈／火箭沿彈道撞擊牆體直接提前引爆
    const wallHit = raycastBuilding3DHit(muzzleOrigin.lat, muzzleOrigin.lng, fromAltM, fireLat, fireLng, targetAltM);
    if (wallHit) {
      fireLat = wallHit.lat;
      fireLng = wallHit.lng;
      targetAltM = Math.max(0.8, wallHit.altM);
      fireDistM = Math.max(4, Math.round(wallHit.distM));
      bestTgt = null;
    }

    const speedMps = isTankShell ? 295 : 86;
    const flightMs = clamp(Math.round((fireDistM / speedMps) * 1000), isTankShell ? 65 : 160, isTankShell ? 1400 : 3400);
    state.flyingRockets.push({
      id: `vrk_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      weaponId: vw.id,
      mode: isTankShell ? "tank_shell" : "rocket_missile",
      projectileType: isTankShell ? "tank_shell" : "rocket_missile",
      shotHeading: fireYawDeg,
      apexM: isTankShell ? 0.35 : (isHeliVeh ? 1.15 : 2.6),
      vehDmgMult: isTankShell ? 1.65 : 1.35,
      ignoreFrontArmor: false,
      lockedVehicleId: (!isTankShell && bestTgt?.isVehicle) ? (bestTgt.raw.id || "") : "",
      fromAltM,
      targetAltM,
      fromLat: muzzleOrigin.lat,
      fromLng: muzzleOrigin.lng,
      lat: fireLat,
      lng: fireLng,
      prevLat: muzzleOrigin.lat,
      prevLng: muzzleOrigin.lng,
      prevAltM: fromAltM,
      fromIndoor: false,
      floor: myFloor,
      startMs: now,
      detonateAt: now + flightMs,
      isGl: false,
      customDmg: vw.dmg,
      customBlastM: vw.blastM || (isTankShell ? 10 : 8.5),
    });

    state.lastFireToLat = Number(fireLat.toFixed(6));
    state.lastFireToLng = Number(fireLng.toFixed(6));
    state.lastFireToFloor = myFloor;
    state.lastFireSilenced = false;
    state.lastFireWeaponId = vw.id;
    state.lastFireAuto = false;
    if (isTankShell) {
      playTone("cannon");
      spawnTankMuzzleBlast3D(state, muzzleOrigin.lat, muzzleOrigin.lng, fromAltM, fireYawDeg);
    } else {
      playGunshot("rocket", { rawWeaponId: "R02", silenced: false });
      spawnSurfaceImpactFx3D(state, muzzleOrigin.lat, muzzleOrigin.lng, fromAltM, "missile_ignition");
    }
    triggerHaptic("launcher");
    if (!isCoax) state.firing = false;
    autoReloadIfEmpty();
    syncSelf(false, true);
    deps.requestHudUpdate();
    return;
  }

  // B) 車載機砲／同軸機槍／重機槍連射
  autoReloadIfEmpty();
  playGunshot(vw.ammoKey === "autocannon" ? "dmr" : "lmg", { rawWeaponId: vw.ammoKey === "autocannon" ? "L05" : "L02", silenced: false });
  triggerHaptic("lmg");

  const spreadPx = clamp(dynSpreadDeg * pxPerDegX, 3.5, Math.min(cw, ch) * 0.25);
  const ang = Math.random() * Math.PI * 2;
  const rad = Math.sqrt(Math.random()) * spreadPx;
  const aimX = gunCenterX + Math.cos(ang) * rad;
  const aimY = gunCenterY + Math.sin(ang) * rad;
  const isThirdCam = state.pcCamMode === "third";
  const mzX = isThirdCam ? gunCenterX : (isCoax ? gunCenterX + cw * 0.024 : gunCenterX);
  const mzY = isThirdCam ? (isHeliVeh ? ch * 0.56 : ch * 0.62) : ch * 0.87;

  const vehMuzzlePos = { lat: muzzleOrigin.lat, lng: muzzleOrigin.lng };
  const vehMuzzleAltM = muzzleOrigin.altM;
  const pitchRad = clamp(firePitchDeg, -70, 70) * (Math.PI / 180);
  const isAutocannon = vw.ammoKey === "autocannon";
  const tracerCol = (isHeliVeh && isAutocannon)
    ? ((state.fireSeq % 2 === 0) ? 0xfef08a : 0xffffff)
    : (isAutocannon ? 0xfb923c : 0xfef08a);

  let bestHit = null;
  let vehHitWall = false;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.dist > vw.range) continue;
    if ((t.isMob || t.isVehicle) && (t.raw.hp ?? 0) <= 0) continue;
    const x0 = t.sx - t.w * 0.52, y0 = t.sy - t.h * 0.52;
    if (aimX >= x0 && aimX <= x0 + t.w * 1.04 && aimY >= y0 && aimY <= y0 + t.h * 1.04) {
      const tLatCheck = t.raw?.dispLat ?? t.raw?.lat;
      const tLngCheck = t.raw?.dispLng ?? t.raw?.lng;
      const tAltCheck = Math.max(0.4, Number(t.raw?.altitudeM || 0) + (t.isVehicle ? 1.5 : 1.25));
      if (t.wallBlocked || isLineOfSightBlockedByBuilding3D(vehMuzzlePos.lat, vehMuzzlePos.lng, vehMuzzleAltM, tLatCheck, tLngCheck, tAltCheck)) {
        vehHitWall = true;
        continue;
      }
      if (!bestHit || t.dist < bestHit.dist) bestHit = t;
    }
  }

  if (!bestHit) {
    if (isGuildWarActive(state)) {
      const gwObjs = getGuildWarShootableObjects();
      let bestGw = null, bestGwDist = Infinity;
      for (let gIdx = 0; gIdx < gwObjs.length; gIdx++) {
        const go = gwObjs[gIdx];
        const d = distMeters(vehMuzzlePos.lat, vehMuzzlePos.lng, go.lat, go.lng);
        if (d > vw.range) continue;
        const bear = bearingDeg(vehMuzzlePos.lat, vehMuzzlePos.lng, go.lat, go.lng);
        if (Math.abs(diffDeg(bear, fireYawDeg)) <= 6.5 && d < bestGwDist) {
          if (!isLineOfSightBlockedByBuilding3D(vehMuzzlePos.lat, vehMuzzlePos.lng, vehMuzzleAltM, go.lat, go.lng, 1.4)) {
            bestGw = go; bestGwDist = d;
          }
        }
      }
      if (bestGw) {
        const gwRes = damageGuildWarObject(bestGw, vw.dmg, isAutocannon, now);
        if (gwRes?.hit) {
          playTone(gwRes.destroyed ? "explosion" : "armor_hit");
          state.tracers.push({ x1: mzX, y1: mzY, x2: gunCenterX, y2: gunCenterY, dropPx: 0, color: "#fb923c", label: `${bestGw.name || "工事"} -${gwRes.dmg}`, skipLine: true, endMs: now + 220 });
        }
      }
    }
    let missDistM = Math.min(vw.range, 165);
    let hitGround = false;
    if (pitchRad < -0.025 && vehMuzzleAltM > 0.35) {
      const groundDist = (vehMuzzleAltM - 0.18) / Math.tan(-pitchRad);
      if (Number.isFinite(groundDist) && groundDist > 2 && groundDist <= vw.range) {
        missDistM = groundDist;
        hitGround = true;
      }
    }
    let missPt = offsetLatLng(vehMuzzlePos.lat, vehMuzzlePos.lng, missDistM, fireYawDeg);
    let missAltM = hitGround ? 0.2 : Math.max(0.25, vehMuzzleAltM + Math.tan(pitchRad) * missDistM);
    const wallStop = raycastBuilding3DHit(vehMuzzlePos.lat, vehMuzzlePos.lng, vehMuzzleAltM, missPt.lat, missPt.lng, missAltM);
    if (wallStop) {
      missPt = { lat: wallStop.lat, lng: wallStop.lng };
      missAltM = Math.max(0.3, wallStop.altM);
      spawnSurfaceImpactFx3D(state, missPt.lat, missPt.lng, missAltM, "concrete");
    } else if (hitGround || missAltM <= 0.45) {
      spawnSurfaceImpactFx3D(state, missPt.lat, missPt.lng, 0.22, "dirt");
    }
    // 機砲／重機槍破壞路燈與樹木（§2.6）
    const destRes = damageDestructiblesInRadius3D(missPt.lat, missPt.lng, isAutocannon ? 4.2 : 2.2, vw.dmg, isAutocannon ? "autocannon" : "bullet", fireYawDeg);
    if (destRes?.treesFelled > 0) playTone("tree_fall");
    spawnVehicleTracer3D(state, vehMuzzlePos.lat, vehMuzzlePos.lng, vehMuzzleAltM, missPt.lat, missPt.lng, missAltM, tracerCol, isAutocannon ? 320 : 265);
    if (vehHitWall) {
      state.tracers.push({ x1: mzX, y1: mzY, x2: aimX, y2: aimY, dropPx: 0, color: "rgba(148,163,184,0.7)", label: "牆體阻擋", skipLine: true, endMs: now + 200 });
    }
    state.lastFireToLat = Number(missPt.lat.toFixed(6));
    state.lastFireToLng = Number(missPt.lng.toFixed(6));
    state.lastFireToFloor = myFloor;
  } else {
    const hitX = bestHit.sx;
    const hitY = bestHit.sy;
    const dmg = vw.dmg;
    const tLat = bestHit.raw.dispLat ?? bestHit.raw.lat;
    const tLng = bestHit.raw.dispLng ?? bestHit.raw.lng;
    const tAltM = Math.max(0.4, Number(bestHit.raw.altitudeM || 0) + (bestHit.isVehicle ? 1.5 : 1.1));
    if (Number.isFinite(tLat) && Number.isFinite(tLng)) {
      spawnVehicleTracer3D(state, vehMuzzlePos.lat, vehMuzzlePos.lng, vehMuzzleAltM, tLat, tLng, tAltM, tracerCol, isAutocannon ? 320 : 265);
    }
    state.lastFireToLat = Number.isFinite(tLat) ? Number(tLat.toFixed(6)) : null;
    state.lastFireToLng = Number.isFinite(tLng) ? Number(tLng.toFixed(6)) : null;
    state.lastFireToFloor = myFloor;

    if (bestHit.isParkedPlayerVehicle || bestHit.isParkedTaxi) {
      const pType = bestHit.isParkedTaxi ? "taxi" : "vehicle";
      const res = damagePcParkedVehicle(state, pType, dmg, isAutocannon ? "autocannon" : "bullet", now);
      if (res?.hit) {
        if (Number.isFinite(res.lat) && Number.isFinite(res.lng)) {
          spawnSurfaceImpactFx3D(state, res.lat, res.lng, 1.35, "concrete");
        }
        playTone(res.destroyed ? "explosion" : "armor_hit");
        state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: res.destroyed ? "#ff4d5e" : "#fb923c", label: res.destroyed ? "載具殉爆!" : `載具 -${res.dmg}`, skipLine: true, endMs: now + 260 });
        if (res.destroyed && Number.isFinite(res.lat) && Number.isFinite(res.lng)) {
          spawnExplosion3D(state, res.lat, res.lng, 1.2, 1.45);
          state.explosions.push({ lat: res.lat, lng: res.lng, altM: 1.2, scale: 1.45, startMs: now, endMs: now + 700 });
        }
      }
    } else if (bestHit.isMilitaryGuard || bestHit.isAaTurret) {
      const mRes = damageMilitaryEntity(bestHit.raw.id, dmg, isAutocannon ? "autocannon" : "bullet", state, now, grantMilitarySabotageReward);
      if (mRes?.hit) {
        playTone(mRes.killed ? "kill" : (mRes.isAaTurret ? "armor_hit" : "hit_enemy"));
        state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: mRes.killed ? "#facc15" : "#fb923c", label: mRes.killed ? "擊毀!" : `-${mRes.dmg}`, skipLine: true, endMs: now + 240 });
      }
    } else if (bestHit.isVehicle) {
      const veh = bestHit.raw;
      const rico = computeArmorRicochet(fireYawDeg, veh.heading ?? veh.yawDeg ?? 0, veh.kind || "", isAutocannon ? "autocannon" : "bullet");
      if (rico.ricochet) {
        playTone("ricochet");
        if (Number.isFinite(tLat) && Number.isFinite(tLng)) {
          spawnRicochetFx3D(state, tLat, tLng, tAltM, rico.deflectYaw, 26);
        }
        state.pcRicochetHintUntil = now + 950;
        state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: "#e2e8f0", label: "跳彈", skipLine: true, endMs: now + 260 });
      } else {
        if (!veh.isTestEntity) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
        const res = damageArmoredVehicle(veh, Math.max(1, Math.round(dmg * (isAutocannon ? 1.05 : 0.72))), isAutocannon, now);
        if (res?.hit) {
          playTone(res.destroyed ? "kill" : (res.armored ? "armor_hit" : "hit_enemy"));
          state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: res.armored ? "#38bdf8" : "#fb923c", label: `載具 -${res.effDmg}`, skipLine: true, endMs: now + 230 });
          if (res.destroyed && !veh.isTestEntity) {
            state.kills += 1;
            addPlatformRankStats(state, 0, 1);
            recordMissionProgress(state, "kill_mob", 1);
            deps.showToast(`擊毀敵軍載具【${veh.name || "裝甲車"}】！`, 2000);
          }
        }
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      const eff = Math.max(1, Math.round(dmg * getMedalMobDmgMult(mob)));
      if ((mob.armor || 0) > 0) {
        mob.armor = Math.max(0, mob.armor - Math.round(eff * 0.65));
      }
      mob.hp = Math.max(0, mob.hp - eff);
      playTone(mob.hp <= 0 ? "kill" : "hit_enemy");
      state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: "#facc15", label: `-${eff}`, skipLine: true, endMs: now + 230 });
      if (mob.isNest) recordFixedNestHit(db, fb, state, mob, eff);
      if (mob.hp <= 0 && !state.dungeon?.site?.isTest && !mob.isSkirmishMob && !mob.isZombieHordeMob) {
        state.kills += 1;
        addPlatformRankStats(state, 0, 1);
        recordMissionProgress(state, mob.isZombie ? "kill_zombie" : "kill_mob", 1);
        if (state.inDungeon) recordDungeonEarnedValue(state, mob.isBoss ? 80 : 12);
        if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, mob);
        else if (!mob.isNest && (state.dungeon?.modeId === "zombie" || state.dungeon?.modeId === "random_zombie")) {
          recordZombieZoneKill(db, fb, state, mob);
        }
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      tgt.hp = Math.max(0, tgt.hp - dmg);
      playTone(tgt.hp <= 0 ? "kill" : "hit_enemy");
      state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: "#2ef2b8", label: `-${dmg}`, skipLine: true, endMs: now + 230 });
      if (tgt.hp <= 0 && !tgt._resetting) {
        tgt._resetting = true;
        setTimeout(() => { tgt.hp = 100; tgt._resetting = false; }, 2000);
      }
    } else if (bestHit.raw?.uid) {
      if (!inCustomRoom && (state.shieldOn || bestHit.raw.shieldOn)) {
        deps.showToast("自動保護啟動中，無法攻擊或傷害其他玩家（請手動關閉保護）", 1700);
      } else if (!bestHit.raw.inIndoorCqb && !isSelfInRandomZombie() && !bestHit.raw.inRandomZombie && !isNpcSafeModeActive() && !bestHit.raw.npcSafe) {
        const rico = bestHit.raw.pcVehicleKind
          ? computeArmorRicochet(fireYawDeg, bestHit.raw.heading ?? 0, bestHit.raw.pcVehicleKind, isAutocannon ? "autocannon" : "bullet")
          : { ricochet: false };
        if (rico.ricochet) {
          playTone("ricochet");
          if (Number.isFinite(tLat) && Number.isFinite(tLng)) spawnRicochetFx3D(state, tLat, tLng, tAltM, rico.deflectYaw, 26);
          state.pcRicochetHintUntil = now + 950;
          state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: "#e2e8f0", label: "跳彈", skipLine: true, endMs: now + 260 });
        } else {
          const applyPcNerf = !(inCustomRoom && isCustomRoomItemBanned(state, "no_pc_nerf"));
          const platMult = (bestHit.raw.platform !== "pc" && applyPcNerf) ? 0.70 : 1.0; // PC 對手機 -30%（自訂房可取消）
          const pvpDmg = Math.max(1, Math.round(dmg * PVP_GUN_DMG_MULT * platMult));
          playTone("hit_enemy");
          state.tracers.push({ x1: mzX, y1: mzY, x2: hitX, y2: hitY, dropPx: 0, color: "#ff4d5e", label: `-${pvpDmg}`, skipLine: true, endMs: now + 230 });
          if (!inCustomRoom) {
            state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
          }
          sendPvpHitEvent(bestHit.raw.uid, pvpDmg, false, "torso", { weaponName: vw.name, visualFloorSync: false });
        }
      }
    }
  }

  state.lastFireSilenced = false;
  state.lastFireWeaponId = vw.id;
  state.lastFireAuto = Boolean(vw.auto);
  if (!isCoax && !vw.auto) state.firing = false;
  syncSelf(false, true);
  deps.requestHudUpdate();
}

function grantMilitarySabotageReward(rw) {
  if (!rw || state.devTestMode) return;
  const coins = Math.max(0, Math.round(Number(rw.coins || 0)));
  if (coins > 0) state.coins = (state.coins || 0) + coins;
  if (rw.partsT3 > 0) {
    if (!state.parts) state.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
    state.parts.t3 = (state.parts.t3 || 0) + rw.partsT3;
  }
  if (rw.partsT4 > 0) {
    if (!state.parts) state.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
    state.parts.t4 = (state.parts.t4 || 0) + rw.partsT4;
  }
  if (rw.ammoAutocannon > 0) {
    if (!state.ammoReserve) state.ammoReserve = {};
    state.ammoReserve.autocannon = (state.ammoReserve.autocannon || 0) + rw.ammoAutocannon;
  }
  if (rw.rockets > 0) {
    state.rockets = (state.rockets || 0) + rw.rockets;
  }
  captureAcLedger();
  playTone("loot");
  deps.showToast?.(`${rw.label}！獲得 +${coins} 幣與戰術彈藥補給（軍事設施零榮譽積分）`, 2800);
  deps.updateHudDom?.();
}

export function quickDisableAutoShield(source = "lmb") {
  const now = nowMs();
  if (!state.shieldOn) return false;
  if (state.vehicleShieldOn) {
    deps.showToast?.("高速移動保護中，降速後自動解除", 1500);
    return false;
  }
  if (now < (state.forcedShieldUntil || 0)) {
    deps.showToast?.(`強制保護啟動中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s），暫無法解除`, 1500);
    return false;
  }
  state.shieldOn = false;
  state.firing = false;
  state.pcCoaxFiring = false;
  // 0.35 秒防誤射緩衝，確保解除保護那一擊絕不擊發
  state.shieldUnlockFireGuardUntil = now + 350;
  playTone("ok");
  deps.showToast?.("已解除自動保護，可開始作戰", 1800);
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return true;
}

function firePcVehicleWeapon(now) {
  if (state.shieldOn || now < (state.shieldUnlockFireGuardUntil || 0) || now < (state.forcedShieldUntil || 0)) {
    state.firing = false;
    return;
  }
  finishReloadIfReady(now);
  if (now < (state.pcVehicleFireCdUntil || 0) || now < (state.pcVehicleReloadUntil || 0)) return;
  if (state.pcTurretDuck) {
    deps.showToast?.("縮艙掩蔽中無法開火，放開 Ctrl 即可探頭射擊", 1400);
    state.firing = false;
    return;
  }
  const vw = getActivePcVehicleWeapon(state);
  if (!vw) { state.firing = false; return; }
  executePcVehicleShot(vw, false, now);
}

export function firePcVehicleCoaxShot(now = nowMs()) {
  if (state.platform !== "pc" || !state.pcVehicleKind) return;
  if (state.shieldOn || now < (state.shieldUnlockFireGuardUntil || 0) || now < (state.forcedShieldUntil || 0)) {
    state.pcCoaxFiring = false;
    return;
  }
  if (state.manualRevivePending || now < (state.deadUntil || 0)) return;
  finishReloadIfReady(now);
  if (now < (state.pcCoaxFireCdUntil || 0) || now < (state.pcCoaxReloadUntil || 0)) return;
  const coax = getPcVehicleCoaxWeapon(state.pcVehicleKind, state.pcVehicleSeat || 1);
  if (!coax) return;
  executePcVehicleShot(coax, true, now);
}

export function fireOneShot() {
  const now = nowMs();
  if (state.shieldOn || now < (state.shieldUnlockFireGuardUntil || 0) || now < (state.forcedShieldUntil || 0)) {
    state.firing = false;
    return;
  }
  finishReloadIfReady(now);
  const ac = getAcLockState();
  const inCustomRoom = isCustomRoomActive(state);
  if (ac.locked) { deps.showToast(ac.reason, 1600); state.firing = false; return; }
  if (inCustomRoom && !isCustomRoomPlaying(state)) { deps.showToast("對戰房尚未開戰，請等待房主點擊開始對戰", 1500); state.firing = false; return; }
  if (state.vehicleShieldOn) { deps.showToast("高速移動保護中，無法開火", 1400); state.firing = false; return; }
  if (state.inCover && !state.peeking) { deps.showToast("遮蔽物隱蔽中，請伸出手機露頭後再開火", 1500); state.firing = false; return; }
  if (state.manualRevivePending || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) { state.firing = false; return; }
  if (now < (state.actionFx?.endAt || 0) || now < (state.equipUntil || 0)) return;
  state.inspectUntil = 0;

  if (state.heldThrowable) {
    const gType = state.heldThrowable;
    if (throwGrenade(gType)) triggerWeaponFireFx(gType, "tactical");
    state.heldThrowable = null; state.fragEquipped = false; state.firing = false;
    startWeaponEquip(getCurrentWeapon(), true);
    syncDistanceWheelPanel(); deps.renderWeaponStrip(); deps.updateHudDom();
    return;
  }

  // §3.5 搭乘隊友民用載具乘客時，車速 > 40 km/h 禁止從車窗探身開火
  if (state.platform === "pc" && state.pcPassengerDriverUid) {
    const drv = state.enemies?.get?.(state.pcPassengerDriverUid);
    const drvKind = drv?.pcVehicleKind || "";
    const seatMeta = getPcVehicleSeatMeta(drvKind, state.pcPassengerSeat || 2);
    if (!seatMeta?.allowHandWeapon) {
      deps.showToast("此乘員座位封閉於車艙內，無法使用隨身武器", 1500);
      state.firing = false;
      return;
    }
    if ((drvKind === "car" || drvKind === "motorcycle") && Number(state.speedKmh || 0) > 40) {
      deps.showToast("民用載具時速超過 40 km/h 無法穩定探窗射擊！", 1600);
      state.firing = false;
      return;
    }
  }

  // V12：PC 載具開火分流（乘員持槍座位使用真實個人武器、<=40 km/h 才可探窗射擊、車內禁重型發射器；其餘走車載武裝系統）
  if (state.platform === "pc" && state.pcVehicleKind) {
    const seatNum = Math.max(1, Math.round(Number(state.pcVehicleSeat || 1)));
    const sMeta = getPcVehicleSeatMeta(state.pcVehicleKind, seatNum);
    if (sMeta?.allowHandWeapon) {
      if (isPcCivilianVehicle(state.pcVehicleKind) && Math.abs(Number(state.speedKmh || 0)) > 40) {
        deps.showToast("車速超過 40 km/h，無法探身射擊", 1500);
        state.firing = false;
        return;
      }
      const curVehW = getCurrentWeapon();
      if (state.rocketEquipped || isLauncherWeapon(curVehW)) {
        state.rocketEquipped = false;
        state.firing = false;
        const fallbackIdx = [2, 1, 0].find((idx) => {
          const sw = getSlotWeapon(idx);
          return sw && !isLauncherWeapon(sw);
        });
        if (fallbackIdx != null && fallbackIdx !== state.weaponIdx) {
          state.weaponIdx = fallbackIdx;
          const sw = getSlotWeapon(fallbackIdx);
          if (sw) startWeaponEquip(sw, false);
          deps.renderWeaponStrip?.();
          deps.requestHudUpdate?.();
        }
        deps.showToast("車內無法使用重型火箭筒，已自動切換個人輕武器", 1700);
        return;
      }
      // 左右側窗／射擊孔／直升機側門乘員位：嚴格限制向車體／機身外側射界，禁止穿過自家車體內側盲射
      const sideSign = Number(sMeta?.side || 0);
      if (sideSign !== 0 && Number.isFinite(state.pcVehicleHullHeading)) {
        const relYaw = diffDeg(Number(state.heading || 0), Number(state.pcVehicleHullHeading || 0));
        let blockedArc = false;
        if (state.pcVehicleKind === "car") {
          blockedArc = sideSign > 0
            ? (relYaw < -65 || relYaw > 155)
            : (relYaw > 65 || relYaw < -155);
        } else {
          // 裝甲射擊孔／悍馬／皮卡／直升機左右側門：左側位不可向右穿過車身 (+25°~+155°)，右側位不可向左穿過車身 (-155°~-25°)
          blockedArc = sideSign < 0
            ? (relYaw > 25 && relYaw < 155)
            : (relYaw < -25 && relYaw > -155);
        }
        if (blockedArc) {
          deps.showToast("射界受車體／機身遮擋，請朝外側窗口瞄準", 1300);
          state.firing = false;
          return;
        }
      }
    } else {
      firePcVehicleWeapon(now);
      return;
    }
  }

  const w = getCurrentWeapon();
  if ((state.swimming || state.underwater) && !isWeaponAllowedInWater(w)) {
    deps.showToast("水中僅能使用衝鋒槍與手槍", 1500);
    state.firing = false;
    return;
  }
  const selfIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();
  const db = deps.getDb();
  const fb = deps.getFb();

  if (state.rocketEquipped || isLauncherWeapon(w)) {
    if (isCustomRoomItemBanned(state, "launcher") || isCustomRoomWeaponBanned(state, w)) {
      deps.showToast("此對戰房已禁用爆裂重武與榴彈，系統將自動切換合法武器", 1800);
      state.firing = false;
      state.rocketEquipped = false;
      enforceCustomRoomLegalLoadout();
      return;
    }
    if (state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1) {
      clearReloadState();
      if (w.reloadType === "revolver_gl") playReloadStage("gl_close");
    }
    if (now - state.lastShotMs < 60000 / Math.max(16, w.rpm) || state.reloadingUntil > now) return;
    if ((state.ammo[state.weaponIdx] || 0) <= 0) { playTone("empty"); startReload(); state.firing = false; return; }
    state.ammo[state.weaponIdx] -= 1;
    state.lastShotMs = now; state.lastFireAt = now; state.lastCombatAt = now; state.fireSeq = (state.fireSeq || 0) + 1;
    state.combatFloorLockUntil = Math.max(state.combatFloorLockUntil || 0, now + COMBAT_FLOOR_LOCK_MS);
    trackFunnelStep("first_shot");

    const lSol = computeLauncherSolution(w, now, true);
    const prof = getLauncherBallisticProfile(w.id, lSol.meta.isGrenadeLauncher);
    const isLockedFire = Boolean(prof.lockCapable && state.launcherLockReady && state.launcherLockTargetId);
    let lockedVeh = null;
    if (isLockedFire) {
      const v9 = getV9SceneEntities?.();
      lockedVeh = (v9?.vehicles || []).find((v) => v && v.id === state.launcherLockTargetId && v.hp > 0 && !v.crashing && !v.wrecked) || null;
    }

    const fireLat = lockedVeh ? (lockedVeh.dispLat ?? lockedVeh.lat) : lSol.lat;
    const fireLng = lockedVeh ? (lockedVeh.dispLng ?? lockedVeh.lng) : lSol.lng;
    const fireDistM = lockedVeh ? Math.max(8, Math.round(distMeters(state.lat, state.lng, fireLat, fireLng))) : lSol.distM;
    const targetAltM = lockedVeh
      ? ((lockedVeh.isHeli || lockedVeh.kind === "heli") ? (Number(lockedVeh.altitudeM) || 15) : 1.35)
      : 0.7;

    state.rocketDist = fireDistM; state.launcherPreviewDist = fireDistM;
    state.launcherLockedName = lockedVeh ? (lockedVeh.name || state.launcherLockTargetName) : lSol.targetName;
    state.launcherTargetDist = lockedVeh ? fireDistM : lSol.targetDist;
    state.lastFireToLat = Number(fireLat.toFixed(6));
    state.lastFireToLng = Number(fireLng.toFixed(6));
    state.lastFireToFloor = myFloor;
    state.lastFireSilenced = false;
    state.lastFireWeaponId = String(w.id || "");
    state.lastFireAuto = false;

    const speedMps = prof.speedMps || lSol.meta.flightSpeedMps || (lSol.meta.isGrenadeLauncher ? 42 : 72);
    const javelinExtraMs = prof.mode === "javelin" ? 450 : 0;
    const flightMs = clamp(Math.round((fireDistM / speedMps) * 1000) + javelinExtraMs, 340, 4200);
    const launchFromAlt = Math.max(0.2, Number(state.altitudeM || 0)) + (state.isCrouching ? 1.05 : 1.50);
    const launchOrigin = getLeanShotOrigin();
    state.flyingRockets.push({
      id: `rk_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      weaponId: String(w.id || ""),
      mode: prof.mode,
      apexM: prof.apexM,
      vehDmgMult: prof.vehDmgMult || 1.0,
      ignoreFrontArmor: Boolean(prof.ignoreFrontArmor && (lockedVeh || prof.mode === "javelin" || prof.mode === "nlaw")),
      lockedVehicleId: lockedVeh ? lockedVeh.id : "",
      fromAltM: launchFromAlt,
      targetAltM,
      fromLat: launchOrigin.lat, fromLng: launchOrigin.lng, lat: fireLat, lng: fireLng,
      prevLat: launchOrigin.lat, prevLng: launchOrigin.lng, prevAltM: launchFromAlt,
      fromIndoor: selfIndoor, floor: myFloor,
      startMs: now, detonateAt: now + flightMs, isGl: lSol.meta.isGrenadeLauncher,
    });
    // 發射後重置鎖定讀條
    state.launcherLockProgress = 0;
    state.launcherLockReady = false;
    state.launcherLockTargetId = "";
    state.launcherLockTargetName = "";

    playGunshot(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", { rawWeaponId: w.id, silenced: false });
    triggerHaptic("launcher");
    const fxRes = triggerWeaponFireFx(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", "tactical", {
      rawWeaponId: w.id, reloadType: w.reloadType || "", isPump: w.reloadType === "pump_gl",
      equippedMods: w?.id ? (state.equippedMods?.[w.id] || null) : null,
    });
    if (fxRes?.pumped) setTimeout(() => { if (state.inGame && !state.pumpReloadActive) playReloadStage("pump_rack"); }, 120);
    const launchLbl = lockedVeh
      ? `${prof.name} 攻頂追蹤【${lockedVeh.name || "敵軍載具"}】`
      : (lSol.meta.isGrenadeLauncher ? "40mm 榴彈" : prof.name);
    deps.showToast(`${launchLbl} · ${fireDistM}m (${(flightMs / 1000).toFixed(1)}s)`, 1250);
    if (state.rocketEquipped) state.rocketEquipped = false;
    state.firing = false;
    if (state.ammo[state.weaponIdx] === 0) startReload();
    syncDistanceWheelPanel(); deps.renderWeaponStrip(); deps.requestHudUpdate(); syncSelf(false, true);
    return;
  }

  if (isCustomRoomWeaponBanned(state, w)) {
    deps.showToast(`此對戰房已禁用【${w.name || "此類武器"}】，系統將自動切換合法武器`, 1800);
    state.firing = false;
    enforceCustomRoomLegalLoadout();
    return;
  }

  if (state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1) clearReloadState();
  if (now - state.lastShotMs < 60000 / Math.max(16, w.rpm) || state.reloadingUntil > now) return;
  if ((state.ammo[state.weaponIdx] || 0) <= 0) { playTone("empty"); startReload(); return; }

  state.lastShotMs = now; state.lastFireAt = now; state.lastCombatAt = now; state.fireSeq = (state.fireSeq || 0) + 1;
  state.combatFloorLockUntil = Math.max(state.combatFloorLockUntil || 0, now + COMBAT_FLOOR_LOCK_MS);
  state.peekUntil = Math.max(state.peekUntil, now + 1500);
  state.ammo[state.weaponIdx] -= 1;
  trackFunnelStep("first_shot");

  const isPump = isPumpShotgun(w);
  const silenced = isWeaponSilencedNow(w);
  playGunshot(w.modelId || w.id, { rawWeaponId: w.id, silenced });
  triggerHaptic(w.cat || "ar");

  const fxRes = triggerWeaponFireFx(w.modelId || w.id, silenced ? "suppressed" : "tactical", {
    rawWeaponId: w.id, reloadType: w.reloadType || "", isAuto: Boolean(w.auto), isPump, silenced,
    equippedMods: w?.id ? (state.equippedMods?.[w.id] || null) : null,
  });
  if (fxRes?.pumped) setTimeout(() => { if (state.inGame && !state.pumpReloadActive) playReloadStage("pump_rack"); }, 115);
  else if (w.cat === "sniper" && !w.auto) setTimeout(() => { if (state.inGame && state.reloadingUntil <= nowMs()) playReloadStage("bolt_rack"); }, 180);
  deps.advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const viewW = state.vrMode ? cw * 0.5 : cw;
  const zoom = getCurrentZoom();
  const activeFovH = state.vrMode ? 62 : (viewW > ch ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const curMods = w?.id ? (state.equippedMods?.[w.id] || null) : null;
  const minSpreadPx = getMinSpreadPx(w, zoom, Boolean(state.ironSightActive));
  const maskSpreadMult = state.gasMaskOn ? GAS_MASK_SPREAD_MULT : 1.0;
  const spreadPx = clamp(
    calcEffectiveSpreadDeg(state, w, zoom, now) * maskSpreadMult * (viewW / (activeFovH / zoom)),
    minSpreadPx,
    Math.min(viewW, ch) * 0.44
  );
  const mz = getWeaponMuzzlePos(viewW, ch, w.modelId || w.id, zoom, state.riotActive, state.leftHand, Boolean(state.ironSightActive));
  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  const apBoost = now < (state.apAmmoUntil || 0) ? 1.5 : 1;
  const ammoInfo = window.WeaponDB?.getAmmo?.(w.ammo) || { vehicleDmgMult: 0.35 };
  const shotOrigin = getLeanShotOrigin();
  const effWeaponRange = state.underwater ? Math.min(Number(w.range) || 90, 32) : (Number(w.range) || 120);

  const isShotgun = w.cat === "shotgun";
  const pelletCount = isShotgun ? 8 : 1;
  const basePelletDmg = isShotgun ? Math.max(4, Math.round((w.dmg / pelletCount) * 1.25)) : w.dmg;
  const pvpBatch = new Map();
  let nestHitMob = null, nestHitDmgTotal = 0;
  let playedHitSound = false, blockedNpcSafeTip = false, blockedWallTip = false, blockedCoopPvpTip = false, blockedShieldPvpTip = false;
  let primaryHitTarget = null;

  for (let pIdx = 0; pIdx < pelletCount; pIdx++) {
    const ang = isShotgun ? ((pIdx / pelletCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55) : (Math.random() * Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * spreadPx;
    const aimX = chPos.x + Math.cos(ang) * rad, aimY = chPos.y + Math.sin(ang) * rad;

    let bestHit = null, bestHitY = aimY, bestDropPx = 0, hitWallTarget = false, bestIsCrossFloorSync = false;
    for (const t of projected) {
      if (t.dead || t.isAlly || t.dist > effWeaponRange) continue;
      if ((t.isMob || t.isVehicle) && (t.raw.hp ?? 0) <= 0) continue;

      let allowAdjacent = false;
      if (selfIndoor && !t.isTest) {
        const tgtFloor = Math.round(Number(t.raw.floor ?? 1));
        if (tgtFloor !== myFloor) {
          if (canCrossFloorVisualHit(t, myFloor, now)) allowAdjacent = true;
          else continue;
        }
      }

      const tLat = t.raw.dispLat ?? t.raw.lat;
      const tLng = t.raw.dispLng ?? t.raw.lng;
      const targetIndoor = (!t.isMob && !t.isVehicle && !t.isTest) ? Boolean(t.raw.inIndoorCqb) : selfIndoor;
      const pcMyEyeAlt = (state.underwater ? Number(state.altitudeM || -1.5) : Math.max(0, Number(state.altitudeM || 0))) + (state.isCrouching ? 1.05 : 1.55);
      const pcTgtAlt = Math.max(0.4, Number(t.raw?.altitudeM || 0) + (t.isVehicle ? 1.55 : (t.raw?.isNest ? 1.6 : 1.25)));
      const pc3dBlocked = Boolean(
        state.platform === "pc" && !selfIndoor && !t.raw?.isFlying
        && isLineOfSightBlockedByBuilding3D(shotOrigin.lat, shotOrigin.lng, pcMyEyeAlt, tLat, tLng, pcTgtAlt)
      );
      const wallBlocked = Boolean(t.wallBlocked)
        || pc3dBlocked
        || (!t.isMob && !t.isVehicle && !t.isTest && isWallBlockedBetweenCoords(shotOrigin.lat, shotOrigin.lng, tLat, tLng, selfIndoor, targetIndoor, myFloor, t.raw.floor ?? 1, allowAdjacent));

      const dropPx = calcBulletDropPx(w, t.dist, viewW, ch, zoom, Boolean(state.vrMode), curMods);
      const hitYAtDist = aimY + dropPx;
      const hitPadX = t.cqbCloseRange ? Math.max(14, t.w * 0.25) : 0;
      const x0 = t.sx - t.w / 2 - hitPadX, y0 = t.sy - t.h / 2;
      const hitBoxW = t.w + hitPadX * 2;
      if (aimX >= x0 && aimX <= x0 + hitBoxW && hitYAtDist >= y0 && hitYAtDist <= y0 + t.h) {
        if (wallBlocked) { hitWallTarget = true; continue; }
        if (!bestHit || t.dist < bestHit.dist) {
          bestHit = t;
          bestHitY = hitYAtDist;
          bestDropPx = dropPx;
          bestIsCrossFloorSync = allowAdjacent;
        }
      }
    }
    if (!bestHit) {
      if (isGuildWarActive(state)) {
        const aim = getEffectiveBallisticAim(state, getActiveFovHNow());
        const gwObjs = getGuildWarShootableObjects();
        let bestGw = null, bestGwDist = Infinity;
        for (let gIdx = 0; gIdx < gwObjs.length; gIdx++) {
          const go = gwObjs[gIdx];
          const gd = distMeters(state.lat, state.lng, go.lat, go.lng);
          if (gd > (w.range || 180)) continue;
          const gBrg = bearingDeg(state.lat, state.lng, go.lat, go.lng);
          const gErr = Math.abs(diffDeg(gBrg, aim.effHeading));
          if (gErr <= 8.5 && gd < bestGwDist) {
            bestGw = go; bestGwDist = gd;
          }
        }
        if (bestGw) {
          const gwRes = damageGuildWarObject(bestGw, Math.max(1, Math.round(basePelletDmg * apBoost)), false, now);
          if (gwRes.hit) {
            state.tracers.push({ x1: mz.x, y1: mz.y, x2: aimX, y2: aimY, dropPx: 0, color: "#facc15", label: (!isShotgun || pIdx === 0) ? `${bestGw.name} -${gwRes.dmg}` : "", endMs: now + 240 });
            if (!playedHitSound) { playTone(gwRes.destroyed ? "explosion" : "armor_hit"); playedHitSound = true; }
            continue;
          }
        }
      }
      if (hitWallTarget) blockedWallTip = true;
      if (pIdx === 0 && state.platform === "pc") {
        const effAimMiss = getEffectiveBallisticAim(state, activeFovH);
        const myAltMiss = (state.underwater ? Number(state.altitudeM || -1.5) : Math.max(0, Number(state.altitudeM || 0))) + (state.isCrouching ? 1.05 : 1.5);
        const maxMissD = state.underwater ? 28 : Math.min(effWeaponRange, 110);
        const missEnd = offsetLatLng(shotOrigin.lat, shotOrigin.lng, maxMissD, effAimMiss.effHeading);
        const missPitchRad = clamp(Number(effAimMiss.effPitch || 0), -70, 70) * (Math.PI / 180);
        const missEndAlt = myAltMiss + Math.tan(missPitchRad) * maxMissD;
        if (state.underwater) {
          spawnUnderwaterBubbleTracer3D(state, shotOrigin.lat, shotOrigin.lng, myAltMiss, missEnd.lat, missEnd.lng, Math.min(-0.1, missEndAlt));
        } else {
          const wallImpact = raycastBuilding3DHit(shotOrigin.lat, shotOrigin.lng, myAltMiss, missEnd.lat, missEnd.lng, missEndAlt);
          if (wallImpact) {
            spawnSurfaceImpactFx3D(state, wallImpact.lat, wallImpact.lng, Math.max(0.3, wallImpact.altM), "concrete");
          }
          // 射擊可破壞路燈（命中光球或燈柱半徑內立即熄滅）
          damageDestructiblesInRadius3D(wallImpact ? wallImpact.lat : missEnd.lat, wallImpact ? wallImpact.lng : missEnd.lng, 2.0, basePelletDmg, "bullet", effAimMiss.effHeading);
        }
      }
      if (!isShotgun || pIdx % 2 === 0) {
        const missDropPx = calcBulletDropPx(w, Math.min(effWeaponRange, 260), viewW, ch, zoom, Boolean(state.vrMode), curMods);
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: aimX, y2: aimY + missDropPx, dropPx: missDropPx,
          color: hitWallTarget ? "rgba(148,163,184,0.65)" : (state.underwater ? "rgba(125,211,252,0.55)" : "rgba(226,232,240,0.42)"),
          label: hitWallTarget && pIdx === 0 ? "牆體阻擋" : "", endMs: now + 180,
        });
      }
      continue;
    }

    if (!primaryHitTarget || bestHit.dist < primaryHitTarget.dist) primaryHitTarget = bestHit;

    const hitX = aimX, hitY = bestHitY;
    const relY = (hitY - (bestHit.sy - bestHit.h / 2)) / Math.max(1, bestHit.h);
    const zone = (bestHit.isVehicle || bestHit.raw?.isNest) ? "torso" : (relY <= 0.26 ? "head" : (relY >= 0.68 ? "limb" : "torso"));
    const dmg = Math.max(1, Math.round(basePelletDmg * (zone === "head" ? (w.headMult || 2.0) : (zone === "limb" ? (w.limbMult || 0.75) : 1.0))));
    const zoneTag = zone === "head" ? "爆頭" : (zone === "limb" ? "四肢" : "命中");

    if (bestHit.isParkedPlayerVehicle || bestHit.isParkedTaxi) {
      const pType = bestHit.isParkedTaxi ? "taxi" : "vehicle";
      const res = damagePcParkedVehicle(state, pType, Math.max(1, Math.round(dmg * apBoost)), "bullet", now);
      if (res?.hit) {
        if (state.platform === "pc" && Number.isFinite(res.lat) && Number.isFinite(res.lng)) {
          spawnSurfaceImpactFx3D(state, res.lat, res.lng, 1.25, "concrete");
        }
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: res.destroyed ? "#ff4d5e" : "#fb923c", label: (!isShotgun || pIdx === 0) ? (res.destroyed ? "載具殉爆!" : `載具 -${res.dmg}`) : "", endMs: now + 260 });
        if (!playedHitSound) { playTone(res.destroyed ? "explosion" : "armor_hit"); playedHitSound = true; }
        if (res.destroyed && Number.isFinite(res.lat) && Number.isFinite(res.lng)) {
          spawnExplosion3D(state, res.lat, res.lng, 1.15, 1.45);
          state.explosions.push({ lat: res.lat, lng: res.lng, altM: 1.15, scale: 1.45, startMs: now, endMs: now + 700 });
          const selfD = distMeters(res.lat, res.lng, state.lat, state.lng);
          const splashD = calcShapedBlastDamage(selfD, 9.5, 65, 15);
          if (splashD > 0) applyPlayerDamage(splashD, "載具殉爆波及", "torso", { isExplosive: true });
        }
      }
    } else if (bestHit.isMilitaryGuard || bestHit.isAaTurret) {
      const mRes = damageMilitaryEntity(bestHit.raw.id, Math.max(1, Math.round(dmg * apBoost)), "bullet", state, now, grantMilitarySabotageReward);
      if (mRes?.hit) {
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: mRes.killed ? "#facc15" : (mRes.isAaTurret ? "#38bdf8" : "#2ef2b8"), label: (!isShotgun || pIdx === 0) ? (mRes.killed ? `${zoneTag} 擊殺!` : `${zoneTag} -${mRes.dmg}`) : "", endMs: now + 240 });
        if (!playedHitSound) {
          if (mRes.killed) playTone(zone === "head" ? "headshot_kill" : "kill");
          else if (mRes.isAaTurret) playTone("armor_hit");
          else if (zone === "head") playTone("headshot");
          else playTone("hit_enemy");
          playedHitSound = true;
        }
      }
    } else if (bestHit.isVehicle) {
      if (!bestHit.raw.isTestEntity) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      const res = damageArmoredVehicle(bestHit.raw, Math.max(1, Math.round(dmg * (ammoInfo.vehicleDmgMult || 0.35) * apBoost)), apBoost > 1, now);
      if (res.hit) {
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: res.armored ? "#38bdf8" : "#fb923c", label: (!isShotgun || pIdx === 0) ? (res.armored ? `裝甲-${res.effDmg}` : `-${res.effDmg}`) : "", endMs: now + 240 });
        if (!playedHitSound) { playTone(res.armored ? "armor_hit" : "hit_enemy"); playedHitSound = true; }
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      if (mob.isNest && mob.invulnerable) {
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: "#c084fc", label: pIdx === 0 ? "護膜無敵" : "", endMs: now + 240 });
        if (now - lastNestShieldToastMs > 2400) {
          lastNestShieldToastMs = now;
          const need = mob.unlockKills || FIXED_NEST_UNLOCK_KILLS;
          deps.showToast(`母巢休眠護膜無敵！請先清剿喪屍 (${Math.min(need, Number(state.dungeon?.sharedKills || 0))}/${need}) 破除護膜`, 2200);
        }
        continue;
      }

      if (!state.dungeon?.site?.isTest && !mob.isSkirmishMob && !mob.isZombieHordeMob) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      recordMobAggro(mob, state.uid, now);
      const nestMult = mob.isNest ? (Number(mob.dmgTakenMult) || 1) : 1;
      const medalMult = getMedalMobDmgMult(mob);
      const scaledDmg = Math.max(1, Math.round(dmg * nestMult * medalMult));
      let eff = scaledDmg;
      let brokeArmor = false;
      let hitArmor = false;
      if (zone !== "limb" && (mob.armor || 0) > 0) {
        const prevMobArmor = mob.armor || 0;
        const armorDmg = Math.round(scaledDmg * apBoost), absorb = Math.min(mob.armor, Math.round(armorDmg * 0.7));
        mob.armor -= absorb; eff = Math.max(1, armorDmg - absorb);
        hitArmor = true;
        brokeArmor = prevMobArmor > 0 && mob.armor <= 0;
      }
      mob.hp = Math.max(0, mob.hp - eff);
      if (mob.hp <= 0) {
        playTone(zone === "head" ? "headshot_kill" : "kill");
        triggerHaptic(zone === "head" ? "headshot" : "kill");
        playedHitSound = true;
      } else if (!playedHitSound) {
        if (brokeArmor) playTone("armor_break");
        else if (hitArmor) playTone("armor_hit");
        else if (zone === "head") { playTone("headshot"); triggerHaptic("headshot"); }
        else playTone("hit_enemy");
        playedHitSound = true;
      }
      if (mob.isNest) {
        nestHitMob = mob;
        nestHitDmgTotal += eff;
      }
      const lbl = mob.isNest && mob.nestPhase === "enraged"
        ? `核心 -${eff}`
        : (isShotgun ? `-${eff}` : `${zoneTag} -${eff}`);
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: mob.isNest && mob.nestPhase === "enraged" ? "#fde047" : (zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8")), label: lbl, endMs: now + 240 });
      if (mob.hp <= 0) {
        if (!state.dungeon?.site?.isTest && !mob.isSkirmishMob && !mob.isZombieHordeMob) {
          state.kills += 1;
          addPlatformRankStats(state, 0, 1);
          recordMissionProgress(state, mob.isZombie ? "kill_zombie" : "kill_mob", 1);
          if (state.inDungeon) recordDungeonEarnedValue(state, mob.isBoss ? 80 : 12);
          if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, mob);
          else if (!mob.isNest && (state.dungeon?.modeId === "zombie" || state.dungeon?.modeId === "random_zombie")) {
            recordZombieZoneKill(db, fb, state, mob);
          }
        }
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      let hitShield = false;
      let brokeShield = false;
      if (zone !== "limb" && tgt.riotActive && tgt.riotHp > 0 && zone !== "head") {
        const prevRiot = tgt.riotHp || 0;
        const absorb = Math.min(tgt.riotHp, Math.round(dmg * apBoost));
        tgt.riotHp -= absorb; eff = Math.max(1, dmg - absorb);
        hitShield = true;
        brokeShield = prevRiot > 0 && tgt.riotHp <= 0;
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      if (tgt.hp <= 0 && !tgt._resetting) {
        tgt._resetting = true;
        playTone(zone === "head" ? "headshot_kill" : "kill");
        triggerHaptic(zone === "head" ? "headshot" : "kill");
        playedHitSound = true;
        deps.showToast(`擊倒 ${tgt.codename}！2 秒後重置標靶`, 1400);
        setTimeout(() => { tgt.hp = 100; if (tgt.id === "tgt_2") tgt.riotHp = 180; tgt._resetting = false; }, 2000);
      } else if (!playedHitSound) {
        if (brokeShield) playTone("armor_break");
        else if (hitShield) playTone("armor_hit");
        else if (zone === "head") { playTone("headshot"); triggerHaptic("headshot"); }
        else playTone("hit_enemy");
        playedHitSound = true;
      }
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"), label: isShotgun ? `-${eff}` : `${zoneTag} -${eff}`, endMs: now + 240 });
    } else {
      if (!isSameCustomRoomPlane(state, bestHit.raw)) continue;
      if (inCustomRoom && isCustomRoomAlly(state, bestHit.raw)) continue;
      if (!inCustomRoom) {
        if (state.shieldOn || bestHit.raw.shieldOn) { blockedShieldPvpTip = true; continue; }
        if (isSelfInRandomZombie() || bestHit.raw.inRandomZombie) { blockedCoopPvpTip = true; continue; }
        if (!isSameExtractionPlane(bestHit.raw.inExtraction, bestHit.raw.extractionSiteId)) continue;
        if (isNpcSafeModeActive() || bestHit.raw.npcSafe) { blockedNpcSafeTip = true; continue; }
      }
      if (!isSameIndoorCqbPlane(bestHit.raw.inIndoorCqb)) { blockedWallTip = true; continue; }
      if (state.platform === "pc" && bestHit.raw.inIndoorCqb) { blockedWallTip = true; continue; }
      let platMult = 1.0;
      const applyPcNerf = !(inCustomRoom && isCustomRoomItemBanned(state, "no_pc_nerf"));
      if (state.platform === "pc" && bestHit.raw.platform !== "pc" && applyPcNerf) {
        platMult *= 0.70; // V12-C：PC 端對手機實境玩家傷害 -30%（自訂房可關閉）
      } else if (state.platform !== "pc" && bestHit.raw.platform === "pc" && bestHit.raw.pcVehicleKind) {
        if (apBoost > 1 || isHeavyWeapon(w) || isLauncherWeapon(w)) platMult *= 1.30; // 手機反裝甲對 PC 載具 +30%
      }
      // 敵對玩家載具輕／重裝甲分級縮放（重甲載具受輕武器僅刮漆傷，輕型民用車受全額有效傷害）
      const vehArmScale = bestHit.raw.pcVehicleKind
        ? getVehicleDamageScale(bestHit.raw.pcVehicleKind, apBoost > 1 ? "autocannon" : "bullet")
        : 1.0;
      const pvpDmg = Math.max(1, Math.round(dmg * PVP_GUN_DMG_MULT * platMult * vehArmScale));
      if (!playedHitSound) {
        const tgtHasRiot = Boolean(bestHit.raw.riotActive && (bestHit.raw.riotHp || 0) > 0);
        const tgtHasHelmet = zone === "head" && (bestHit.raw.helmetHp || 0) > 0;
        const tgtHasArmor = zone === "torso" && (bestHit.raw.armorHp || 0) > 0;
        if (tgtHasRiot) {
          playTone("armor_hit");
        } else if (zone === "head") {
          playTone(tgtHasHelmet ? "armor_hit" : "headshot");
          triggerHaptic("headshot");
        } else {
          playTone(tgtHasArmor ? "armor_hit" : "hit_enemy");
        }
        playedHitSound = true;
      }
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: zone === "head" ? "#facc15" : "#ff4d5e", label: isShotgun ? `-${pvpDmg}` : `${zoneTag} -${pvpDmg}`, endMs: now + 240 });
      const prev = pvpBatch.get(bestHit.raw.uid) || { dmg: 0, head: false, zone, hpEst: Number(bestHit.raw.hp ?? 100), visualFloorSync: false };
      prev.dmg += pvpDmg;
      if (zone === "head") { prev.head = true; prev.zone = "head"; }
      if (bestIsCrossFloorSync) prev.visualFloorSync = true;
      pvpBatch.set(bestHit.raw.uid, prev);
    }
  }

  if (nestHitMob && nestHitDmgTotal > 0) {
    recordFixedNestHit(db, fb, state, nestHitMob, nestHitDmgTotal);
  }

  const effAim = getEffectiveBallisticAim(state, activeFovH);
  if (primaryHitTarget && primaryHitTarget.raw) {
    const tLat = primaryHitTarget.raw.dispLat ?? primaryHitTarget.raw.lat;
    const tLng = primaryHitTarget.raw.dispLng ?? primaryHitTarget.raw.lng;
    if (state.underwater && Number.isFinite(tLat) && Number.isFinite(tLng)) {
      spawnUnderwaterBubbleTracer3D(state, shotOrigin.lat, shotOrigin.lng, Number(state.altitudeM || -1.5) + 1.1, tLat, tLng, Number(primaryHitTarget.raw.altitudeM || -1.0) + 1.0);
    }
    state.lastFireToLat = Number.isFinite(tLat) ? Number(tLat.toFixed(6)) : null;
    state.lastFireToLng = Number.isFinite(tLng) ? Number(tLng.toFixed(6)) : null;
    state.lastFireToFloor = selfIndoor ? Number(primaryHitTarget.raw.floor ?? myFloor) : 1;
  } else {
    const missDist = clamp(Math.min(effWeaponRange, 120), 25, 120);
    const missPt = offsetLatLng(shotOrigin.lat, shotOrigin.lng, missDist, effAim.effHeading);
    state.lastFireToLat = Number(missPt.lat.toFixed(6));
    state.lastFireToLng = Number(missPt.lng.toFixed(6));
    state.lastFireToFloor = myFloor;
  }
  state.lastFireSilenced = Boolean(silenced);
  state.lastFireWeaponId = String(w.id || "");
  state.lastFireAuto = Boolean(w.auto);
  syncSelf(false, true);

  if (blockedShieldPvpTip) deps.showToast("自動保護啟動中，無法攻擊或傷害其他玩家（請手動關閉保護）", 1900);
  else if (blockedCoopPvpTip) deps.showToast("12H 區域喪屍清剿為合作 PvE 位面，禁止 PvP 互射", 1800);
  else if (blockedNpcSafeTip) deps.showToast("雙方其中一方正處於 NPC 對話或任務保護中，不可互射", 1800);
  else if (blockedWallTip) deps.showToast("牆體／室內外隔阻，無法隔牆射擊目標", 1600);

  pvpBatch.forEach((info, targetUid) => {
    state.hitBatched += 1;
    if (!inCustomRoom) {
      state.shieldLockUntil = Math.max(state.shieldLockUntil, now + (info.dmg >= info.hpEst ? SHIELD_KILL_LOCK_MS : SHIELD_HIT_LOCK_MS));
    }
    sendPvpHitEvent(targetUid, info.dmg, info.head, info.zone, {
      weaponName: w.name,
      visualFloorSync: Boolean(info.visualFloorSync),
    });
  });

  state.spreadDeg = clamp(state.spreadDeg + w.spread * (w.recoil || 1) * 0.65, w.spread, w.spread * 4.2);
  if (!w.auto) state.firing = false;
  if (state.ammo[state.weaponIdx] === 0) startReload();
  deps.requestHudUpdate();
}

// ── 閃光彈致盲與耳鳴 ──
export function applyFlashEffectToSelf(srcLat, srcLng, now, attackerLabel = "") {
  const d = distMeters(state.lat, state.lng, srcLat, srcLng);
  if (d > FLASH_RADIUS_M) return;
  const relDeg = Math.abs(diffDeg(bearingDeg(state.lat, state.lng, srcLat, srcLng), state.heading));
  const closeness = clamp(1 - (d / FLASH_RADIUS_M) * 0.55, 0.35, 1);

  if (relDeg < 65) {
    const durMs = Math.round(BLAST_BASE_SEC * 1000 * closeness * 1.45);
    state.flashBlindUntil = Math.max(state.flashBlindUntil, now + durMs);
    playBlastTinnitus({ type: "flash", distM: d, maxRadiusM: FLASH_RADIUS_M, baseSec: BLAST_BASE_SEC, directLook: true });
    deps.showToast(attackerLabel ? `直視 ${attackerLabel} 的閃光彈，視聽嚴重受阻！` : "直視閃光彈，視聽嚴重受阻！", 2000);
  } else if (relDeg < 105) {
    const durMs = Math.round(BLAST_BASE_SEC * 1000 * closeness);
    state.flashBlindUntil = Math.max(state.flashBlindUntil, now + durMs);
    playBlastTinnitus({ type: "flash", distM: d, maxRadiusM: FLASH_RADIUS_M, baseSec: BLAST_BASE_SEC, directLook: false });
    deps.showToast(attackerLabel ? `遭 ${attackerLabel} 的閃光彈致盲！` : "遭閃光彈致盲！", 1600);
  } else {
    deps.showToast("已背對閃光彈，成功閃避致盲！", 1400);
  }
}

export function stepProjectiles(now) {
  const selfIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();
  const inCustomRoom = isCustomRoomActive(state);
  const db = deps.getDb();
  const fb = deps.getFb();

  const applyExplosiveToMob = (m, rawDmg) => {
    if (!m || m.hp <= 0 || rawDmg <= 0) return;
    if (m.isNest && m.invulnerable) return;
    const nestMult = m.isNest ? (Number(m.dmgTakenMult) || 1) : 1;
    const eff = Math.max(1, Math.round(rawDmg * nestMult * getMedalMobDmgMult(m)));
    m.hp = Math.max(0, m.hp - eff);
    if (m.isNest) {
      recordFixedNestHit(db, fb, state, m, eff);
    } else if (m.hp <= 0 && !state.dungeon?.site?.isTest && !m.isSkirmishMob && !m.isZombieHordeMob) {
      state.kills += 1;
      addPlatformRankStats(state, 0, 1);
      recordMissionProgress(state, m.isZombie ? "kill_zombie" : "kill_mob", 1);
      if (state.inDungeon) recordDungeonEarnedValue(state, m.isBoss ? 80 : 12);
      if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, m);
      else if (state.dungeon?.modeId === "zombie" || state.dungeon?.modeId === "random_zombie") {
        recordZombieZoneKill(db, fb, state, m);
      }
    }
  };

  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    const g = state.flyingGrenades[i];
    // ── 投擲物逐幀 CCD 連續碰撞防穿牆（命中實心建築外牆／室內隔間牆即沿法線物理彈回）──
    if (!g.isRemoteVisual && !g.stopped && Number.isFinite(g.fromLat) && Number.isFinite(g.lat) && now <= (g.landedAt || g.detonateAt)) {
      const flightSpan = Math.max(1, (g.landedAt || g.detonateAt) - g.startMs);
      const u = clamp((now - g.startMs) / flightSpan, 0, 1);
      const curLat = g.fromLat + (g.lat - g.fromLat) * u;
      const curLng = g.fromLng + (g.lng - g.fromLng) * u;
      const baseAlt = Number.isFinite(g.fromAltM) ? g.fromAltM : 1.35;
      const apexM = Number.isFinite(g.apexM) ? g.apexM : 2.2;
      const curAltM = Math.max(0.22, baseAlt * (1 - u) + 0.25 * u + Math.sin(u * Math.PI) * apexM);
      const prevLat = Number.isFinite(g.prevLat) ? g.prevLat : g.fromLat;
      const prevLng = Number.isFinite(g.prevLng) ? g.prevLng : g.fromLng;
      const prevAlt = Number.isFinite(g.prevAltM) ? g.prevAltM : baseAlt;

      const wallHit = raycastAnySolidWallCCD(prevLat, prevLng, prevAlt, curLat, curLng, curAltM);
      if (wallHit) {
        const cosLat = Math.max(0.2, Math.cos((wallHit.lat * Math.PI) / 180));
        const remE = (g.lat - wallHit.lat) * 0; // placeholder overridden below
        void remE;
        const vecE = (g.lat - g.fromLat) * 0 + (g.lng - wallHit.lng) * 111320 * cosLat;
        const vecN = (g.lat - wallHit.lat) * 111320;
        const remDist = Math.hypot(vecE, vecN);
        const nE = Number.isFinite(wallHit.normalE) ? wallHit.normalE : 0;
        const nN = Number.isFinite(wallHit.normalN) ? wallHit.normalN : 0;
        // 退回牆面外 0.35m 避免嵌入碰撞體
        const safeLat = wallHit.lat + (nN * 0.35) / 111320;
        const safeLng = wallHit.lng + (nE * 0.35) / (111320 * cosLat);
        g.bounces = (g.bounces || 0) + 1;
        playTone("hit");
        if (g.bounces >= 2 || remDist < 1.2 || wallHit.isRoof) {
          g.fromLat = safeLat;
          g.fromLng = safeLng;
          g.lat = safeLat;
          g.lng = safeLng;
          g.fromAltM = Math.max(0.25, wallHit.altM);
          g.prevLat = safeLat;
          g.prevLng = safeLng;
          g.prevAltM = Math.max(0.25, wallHit.altM);
          g.landedAt = now;
          g.stopped = true;
        } else {
          // 沿牆面法線物理反彈（恢復係數 0.42）
          const dot = vecE * nE + vecN * nN;
          const reflE = (vecE - 2 * dot * nE) * 0.42;
          const reflN = (vecN - 2 * dot * nN) * 0.42;
          const newLat = safeLat + reflN / 111320;
          const newLng = safeLng + reflE / (111320 * cosLat);
          g.fromLat = safeLat;
          g.fromLng = safeLng;
          g.lat = newLat;
          g.lng = newLng;
          g.fromAltM = Math.max(0.35, wallHit.altM);
          g.apexM = Math.max(0.35, apexM * 0.38);
          g.startMs = now;
          g.landedAt = Math.min(g.detonateAt - 120, now + Math.max(160, Math.round((g.landedAt - now) * 0.55)));
          g.prevLat = safeLat;
          g.prevLng = safeLng;
          g.prevAltM = g.fromAltM;
        }
      } else {
        g.prevLat = curLat;
        g.prevLng = curLng;
        g.prevAltM = curAltM;
      }
    }

    if (now < g.detonateAt) continue;
    state.flyingGrenades.splice(i, 1);

    const gFloor = Math.round(Number(g.floor ?? myFloor));
    const gIndoor = Boolean(g.fromIndoor);
    const gBlastAlt = Math.max(0.45, Number(g.prevAltM || 0.55));

    if (g.isRemoteVisual) {
      if (g.type === "smoke") {
        state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS });
        playTone("smoke");
      } else if (g.type === "frag") {
        state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 });
        playTone("explosion");
        const dSelf = distMeters(g.lat, g.lng, state.lat, state.lng);
        if (dSelf <= FRAG_BLAST_M * 1.45 && !isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, state.lat, state.lng, (state.altitudeM || 0) + 1.2, gIndoor, selfIndoor, gFloor, myFloor)) {
          playBlastTinnitus({ type: "frag", distM: dSelf, maxRadiusM: FRAG_BLAST_M * 1.45, baseSec: BLAST_BASE_SEC });
        }
      }
      continue;
    }

    if (g.type === "smoke") {
      state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS }); playTone("smoke");
    } else if (g.type === "frag") {
      state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 }); playTone("explosion"); triggerHaptic("explosion");
      if (state.platform === "pc") {
        spawnExplosion3D(state, g.lat, g.lng, gBlastAlt, 0.85);
        const fDest = damageDestructiblesInRadius3D(g.lat, g.lng, FRAG_BLAST_M * 0.8, 95, "frag", bearingDeg(g.fromLat, g.fromLng, g.lat, g.lng));
        if (fDest?.treesFelled > 0) playTone("tree_fall");
        if (!inCustomRoom) {
          damageMilitaryStructuresInRadius(g.lat, g.lng, FRAG_BLAST_M * 0.9, 95, "explosive", grantMilitarySabotageReward, state);
        }
        // 破片手榴彈波及路邊停放玩家載具與計程車
        [
          { type: "vehicle", obj: state.pcParkedVehicle },
          { type: "taxi", obj: state.pcTaxi },
        ].forEach(({ type, obj }) => {
          if (!obj || obj.wrecked || !Number.isFinite(obj.lat) || !Number.isFinite(obj.lng)) return;
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, obj.lat, obj.lng, 1.25, gIndoor, false, gFloor, 1)) return;
          const pDmg = calcShapedBlastDamage(distMeters(g.lat, g.lng, obj.lat, obj.lng), FRAG_BLAST_M, 120, 30);
          if (pDmg > 0) {
            const r = damagePcParkedVehicle(state, type, pDmg, "explosive", now);
            if (r?.destroyed && Number.isFinite(r.lat) && Number.isFinite(r.lng)) {
              spawnExplosion3D(state, r.lat, r.lng, 1.2, 1.4);
              state.explosions.push({ lat: r.lat, lng: r.lng, altM: 1.2, scale: 1.4, startMs: now, endMs: now + 700 });
            }
          }
        });
      }
      if (!inCustomRoom) {
        const v9 = getV9SceneEntities();
        (v9.vehicles || []).slice().forEach((veh) => {
          if (gIndoor && Math.round(Number(veh.floor ?? 1)) !== gFloor) return;
          const vLat = veh.dispLat ?? veh.lat, vLng = veh.dispLng ?? veh.lng;
          const vAlt = (veh.isHeli || veh.kind === "heli") ? (Number(veh.altitudeM) || 14) : 1.4;
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, vLat, vLng, vAlt, gIndoor, false, gFloor, veh.floor ?? 1)) return;
          const dmg = calcShapedBlastDamage(distMeters(g.lat, g.lng, vLat, vLng), FRAG_BLAST_M, 85, 22);
          if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
        });
        state.dungeonEnemies.forEach((m) => {
          if (m.hp <= 0) return;
          if (gIndoor && Math.round(Number(m.floor ?? 1)) !== gFloor) return;
          const mLat = m.dispLat ?? m.lat, mLng = m.dispLng ?? m.lng;
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, mLat, mLng, 1.1, gIndoor, false, gFloor, m.floor ?? 1)) return;
          const dmg = calcShapedBlastDamage(distMeters(g.lat, g.lng, mLat, mLng), FRAG_BLAST_M, 95, 24);
          applyExplosiveToMob(m, dmg);
        });
      }
      if (inCustomRoom || (!state.shieldOn && !isNpcSafeModeActive() && !isSelfInRandomZombie())) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now) return;
          if (!isSameCustomRoomPlane(state, e)) return;
          const isAlly = inCustomRoom ? isCustomRoomAlly(state, e) : isAllyPlayer(e, state);
          if (isAlly) return;
          if (!inCustomRoom && (e.shieldOn || e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
          if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          const eAlt = Math.max(0.6, Number(e.altitudeM || 0) + 1.15);
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, eLat, eLng, eAlt, gIndoor, Boolean(e.inIndoorCqb), gFloor, e.floor ?? 1)) return;
          const distE = distMeters(g.lat, g.lng, eLat, eLng);
          const dmg = calcShapedBlastDamage(distE, FRAG_BLAST_M, 95, 22);
          if (dmg > 0) {
            if (!inCustomRoom) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
            sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, isFragGrenade: true, weaponName: "破片手榴彈", blastLat: g.lat, blastLng: g.lng });
          }
        });
      }
      const selfD = distMeters(g.lat, g.lng, state.lat, state.lng);
      const selfWallBlocked = isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, state.lat, state.lng, (state.altitudeM || 0) + 1.15, gIndoor, selfIndoor, gFloor, myFloor);
      if (!selfWallBlocked) {
        if (selfD <= FRAG_BLAST_M * 1.45) {
          playBlastTinnitus({ type: "frag", distM: selfD, maxRadiusM: FRAG_BLAST_M * 1.45, baseSec: BLAST_BASE_SEC });
        }
        const selfDmg = calcShapedBlastDamage(selfD, FRAG_BLAST_M, 95, 22);
        if (selfDmg > 0) applyPlayerDamage(selfDmg, "手榴彈爆風", "torso", { isExplosive: true, isFragGrenade: true });
      }
    } else {
      playTone("flash");
      if (!inCustomRoom) {
        state.dungeonEnemies.forEach((m) => {
          if (gIndoor && Math.round(Number(m.floor ?? 1)) !== gFloor) return;
          const mLat = m.dispLat ?? m.lat, mLng = m.dispLng ?? m.lng;
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, mLat, mLng, 1.35, gIndoor, false, gFloor, m.floor ?? 1)) return;
          if (m.hp > 0 && !m.isNest && distMeters(g.lat, g.lng, mLat, mLng) <= FLASH_RADIUS_M) {
            m.stunUntil = now + 4500;
            if (m.chargeEndAt) { m.chargeEndAt = 0; deps.showToast("閃光彈成功中斷首領大招蓄力！", 2000); }
          }
        });
      }
      if (inCustomRoom || (!state.shieldOn && !isNpcSafeModeActive() && !isSelfInRandomZombie())) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now) return;
          if (!isSameCustomRoomPlane(state, e)) return;
          if (!inCustomRoom && (e.shieldOn || e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
          if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          const eAlt = Math.max(0.6, Number(e.altitudeM || 0) + 1.35);
          if (isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, eLat, eLng, eAlt, gIndoor, Boolean(e.inIndoorCqb), gFloor, e.floor ?? 1)) return;
          if (distMeters(g.lat, g.lng, eLat, eLng) <= FLASH_RADIUS_M) sendPvpFlashEvent(uid, g.lat, g.lng);
        });
      }
      if (!isBlastBlockedBySolidWall(g.lat, g.lng, gBlastAlt, state.lat, state.lng, (state.altitudeM || 0) + 1.35, gIndoor, selfIndoor, gFloor, myFloor)) {
        applyFlashEffectToSelf(g.lat, g.lng, now, "");
      }
    }
  }

  for (let i = state.flyingRockets.length - 1; i >= 0; i--) {
    const rk = state.flyingRockets[i];
    const rkFloor = Math.round(Number(rk.floor ?? myFloor));
    const rkIndoor = Boolean(rk.fromIndoor);
    const v9Live = getV9SceneEntities?.();

    // 若為標槍／NLAW 追蹤彈，飛行途中持續追隨目標載具最新位置
    if (rk.lockedVehicleId && v9Live?.vehicles) {
      const lv = v9Live.vehicles.find((v) => v && v.id === rk.lockedVehicleId && (v.hp > 0 || v.crashing));
      if (lv) {
        rk.lat = lv.dispLat ?? lv.lat;
        rk.lng = lv.dispLng ?? lv.lng;
        rk.targetAltM = (lv.isHeli || lv.kind === "heli") ? (Number(lv.crashAltM ?? lv.altitudeM) || 14) : 1.35;
      }
    }

    const prog = clamp((now - rk.startMs) / Math.max(1, rk.detonateAt - rk.startMs), 0, 1);
    const curLat = rk.fromLat + (rk.lat - rk.fromLat) * prog;
    const curLng = rk.fromLng + (rk.lng - rk.fromLng) * prog;
    const curAltM = evalRocketAltAtProg(rk, prog);
    const prevLat = Number.isFinite(rk.prevLat) ? rk.prevLat : rk.fromLat;
    const prevLng = Number.isFinite(rk.prevLng) ? rk.prevLng : rk.fromLng;
    const prevAltM = Number.isFinite(rk.prevAltM) ? rk.prevAltM : (Number.isFinite(rk.fromAltM) ? rk.fromAltM : 1.45);

    // ── 重武彈道逐幀 CCD 連續防穿牆（火箭筒／坦克砲彈／直升機與步戰車飛彈／40mm 榴彈撞牆立即提前引爆）──
    let wallDetonated = false;
    if (prog >= 0.025 && prog < 0.995) {
      const ccdWall = raycastAnySolidWallCCD(prevLat, prevLng, prevAltM, curLat, curLng, curAltM);
      if (ccdWall) {
        rk.lat = ccdWall.lat;
        rk.lng = ccdWall.lng;
        rk.targetAltM = Math.max(0.4, ccdWall.altM);
        rk.detonateAt = now;
        wallDetonated = true;
      }
    }
    rk.prevLat = curLat;
    rk.prevLng = curLng;
    rk.prevAltM = curAltM;

    // 飛行途中真實載具 3D 實物命中檢測（未鎖定火箭／坦克砲彈直射命中裝甲車／坦克／直升機／玩家停放載具立即引爆！）
    let directHitVehicle = null;
    let directHitParkedType = "";
    if (!wallDetonated && prog >= 0.08 && prog < 0.98 && !rk.lockedVehicleId) {
      if (!inCustomRoom && v9Live?.vehicles?.length) {
        for (const veh of v9Live.vehicles) {
          if (!veh || veh.hp <= 0 || veh.crashing || veh.wrecked) continue;
          if (rkIndoor && Math.round(Number(veh.floor ?? 1)) !== rkFloor) continue;
          const vLat = veh.dispLat ?? veh.lat, vLng = veh.dispLng ?? veh.lng;
          const vAlt = (veh.isHeli || veh.kind === "heli") ? (Number(veh.altitudeM) || 14) : 1.4;
          const horizD = distMeters(curLat, curLng, vLat, vLng);
          const vertD = Math.abs(curAltM - vAlt);
          const hitR = (veh.isTank || veh.isHeli) ? 4.8 : 3.6;
          if (horizD <= hitR && vertD <= 4.2) {
            directHitVehicle = veh;
            rk.lat = vLat;
            rk.lng = vLng;
            rk.targetAltM = vAlt;
            break;
          }
        }
      }
      if (!directHitVehicle && state.platform === "pc") {
        const parkedCands = [
          { type: "vehicle", obj: state.pcParkedVehicle },
          { type: "taxi", obj: state.pcTaxi },
        ];
        for (const cand of parkedCands) {
          const pv = cand.obj;
          if (!pv || pv.wrecked || !Number.isFinite(pv.lat) || !Number.isFinite(pv.lng)) continue;
          const vAlt = pv.kind === "heli" ? Math.max(1.5, Number(pv.altitudeM || 0) + 1.4) : 1.35;
          if (distMeters(curLat, curLng, pv.lat, pv.lng) <= 3.8 && Math.abs(curAltM - vAlt) <= 3.5) {
            directHitParkedType = cand.type;
            rk.lat = pv.lat;
            rk.lng = pv.lng;
            rk.targetAltM = vAlt;
            break;
          }
        }
      }
    }

    if (!wallDetonated && !directHitVehicle && !directHitParkedType && now < rk.detonateAt) continue;
    state.flyingRockets.splice(i, 1);

    const isTankShell = rk.mode === "tank_shell" || rk.projectileType === "tank_shell";
    const expAlt = Math.max(0.45, Number(rk.targetAltM || 1.0));
    const expScale = rk.isGl ? 0.92 : (rk.mode === "javelin" ? 1.75 : (isTankShell ? 1.55 : 1.45));
    const shotHeading = Number.isFinite(rk.shotHeading) ? rk.shotHeading : bearingDeg(rk.fromLat, rk.fromLng, rk.lat, rk.lng);

    // 坦克穿甲主砲正面斜裝甲大角度擦撞跳彈檢查（§2.4.2）
    if (isTankShell && directHitVehicle) {
      const rico = computeArmorRicochet(shotHeading, directHitVehicle.heading ?? directHitVehicle.yawDeg ?? 0, directHitVehicle.kind || "", "tank_shell");
      if (rico.ricochet) {
        playTone("ricochet");
        spawnRicochetFx3D(state, rk.lat, rk.lng, expAlt, rico.deflectYaw, 30);
        state.pcRicochetHintUntil = now + 1100;
        deps.showToast("砲彈擊中正面傾斜裝甲產生跳彈！", 1400);
        continue;
      }
    }

    state.explosions.push({ lat: rk.lat, lng: rk.lng, altM: expAlt, scale: expScale, startMs: now, endMs: now + 720 });
    spawnExplosion3D(state, rk.lat, rk.lng, expAlt, expScale);
    playTone("explosion"); triggerHaptic("explosion");

    const blastR = Number(rk.customBlastM) > 0 ? Number(rk.customBlastM) : (rk.isGl ? 10 : ROCKET_BLAST_M);
    const vehMult = Number(rk.vehDmgMult || 1.0);
    const baseRkDmg = Number(rk.customDmg) > 0 ? Number(rk.customDmg) : (rk.isGl ? 115 : 220);
    const vehMax = Math.round(baseRkDmg * vehMult);
    const mobMax = Number(rk.customDmg) > 0 ? Math.round(Number(rk.customDmg) * 0.72) : (rk.isGl ? 105 : 135);

    if (state.platform === "pc") {
      const destType = isTankShell ? "tank_shell" : (rk.isGl ? "gl" : "rocket");
      const rDest = damageDestructiblesInRadius3D(rk.lat, rk.lng, Math.max(5.5, blastR * 0.75), baseRkDmg, destType, shotHeading);
      if (rDest?.treesFelled > 0) playTone("tree_fall");
      if (!inCustomRoom) {
        damageMilitaryStructuresInRadius(rk.lat, rk.lng, Math.max(5.5, blastR * 0.8), baseRkDmg, destType, grantMilitarySabotageReward, state);
      }
      // 火箭／砲彈／榴彈直射與爆風傷害路邊停放玩家載具與計程車
      [
        { type: "vehicle", obj: state.pcParkedVehicle },
        { type: "taxi", obj: state.pcTaxi },
      ].forEach(({ type, obj }) => {
        if (!obj || obj.wrecked || !Number.isFinite(obj.lat) || !Number.isFinite(obj.lng)) return;
        const isDirP = directHitParkedType === type;
        if (!isDirP && isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, obj.lat, obj.lng, 1.3, rkIndoor, false, rkFloor, 1)) return;
        const dP = isDirP ? 0 : distMeters(rk.lat, rk.lng, obj.lat, obj.lng);
        const dmgP = isDirP ? vehMax : calcShapedBlastDamage(dP, blastR, vehMax, 45);
        if (dmgP > 0) {
          const rP = damagePcParkedVehicle(state, type, dmgP, isTankShell ? "tank_shell" : (rk.isGl ? "explosive" : "rocket"), now);
          if (rP?.destroyed && Number.isFinite(rP.lat) && Number.isFinite(rP.lng)) {
            spawnExplosion3D(state, rP.lat, rP.lng, 1.3, 1.55);
            state.explosions.push({ lat: rP.lat, lng: rP.lng, altM: 1.3, scale: 1.55, startMs: now, endMs: now + 760 });
          }
        }
      });
    }

    if (!inCustomRoom) {
      const v9 = getV9SceneEntities();
      (v9.vehicles || []).slice().forEach((veh) => {
        if (!veh || veh.hp <= 0 || veh.crashing || veh.wrecked) return;
        if (rkIndoor && Math.round(Number(veh.floor ?? 1)) !== rkFloor) return;
        const isDirect = Boolean((directHitVehicle && directHitVehicle.id === veh.id) || (!wallDetonated && rk.lockedVehicleId && rk.lockedVehicleId === veh.id));
        const vLat = veh.dispLat ?? veh.lat, vLng = veh.dispLng ?? veh.lng;
        const vAlt = (veh.isHeli || veh.kind === "heli") ? (Number(veh.altitudeM) || 14) : 1.4;
        if (!isDirect && isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, vLat, vLng, vAlt, rkIndoor, false, rkFloor, veh.floor ?? 1)) return;
        const dVeh = isDirect ? 0 : distMeters(rk.lat, rk.lng, vLat, vLng);
        const dmg = isDirect ? vehMax : calcShapedBlastDamage(dVeh, blastR, vehMax, 45);
        if (dmg > 0) {
          damageArmoredVehicle(veh, dmg, true, now, { ignoreFrontArmor: Boolean(rk.ignoreFrontArmor && isDirect) });
        }
      });
      // 工會戰工事／外圍節點／主核心爆裂傷害（含牆體遮擋判定）
      if (isGuildWarActive(state)) {
        getGuildWarShootableObjects().forEach((gwObj) => {
          if (isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, gwObj.lat, gwObj.lng, 1.3, rkIndoor, false, rkFloor, 1)) return;
          const dGw = distMeters(rk.lat, rk.lng, gwObj.lat, gwObj.lng);
          const dmgGw = calcShapedBlastDamage(dGw, blastR, vehMax, 45);
          if (dmgGw > 0) damageGuildWarObject(gwObj, dmgGw, true, now);
        });
      }
      state.dungeonEnemies.forEach((m) => {
        if (m.hp <= 0) return;
        if (rkIndoor && Math.round(Number(m.floor ?? 1)) !== rkFloor) return;
        const mLat = m.dispLat ?? m.lat, mLng = m.dispLng ?? m.lng;
        if (isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, mLat, mLng, 1.15, rkIndoor, false, rkFloor, m.floor ?? 1)) return;
        const dmg = calcShapedBlastDamage(distMeters(rk.lat, rk.lng, mLat, mLng), blastR, mobMax, 28);
        applyExplosiveToMob(m, dmg);
      });
    }
    if (inCustomRoom || (!state.shieldOn && !isNpcSafeModeActive() && !isSelfInRandomZombie())) {
      const applyPcNerf = !(inCustomRoom && isCustomRoomItemBanned(state, "no_pc_nerf"));
      state.enemies.forEach((e, uid) => {
        if (!e || (e.deadUntil || 0) > now) return;
        if (!isSameCustomRoomPlane(state, e)) return;
        const isAlly = inCustomRoom ? isCustomRoomAlly(state, e) : isAllyPlayer(e, state);
        if (isAlly) return;
        if (!inCustomRoom && (e.shieldOn || e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
        if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
        const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
        const eAlt = Math.max(0.6, Number(e.altitudeM || 0) + 1.15);
        if (isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, eLat, eLng, eAlt, rkIndoor, Boolean(e.inIndoorCqb), rkFloor, e.floor ?? 1)) return;
        if (state.platform === "pc" && e.inIndoorCqb) return;
        let dmg = calcShapedBlastDamage(distMeters(rk.lat, rk.lng, eLat, eLng), blastR, mobMax, 24);
        if (state.platform === "pc" && e.platform !== "pc" && applyPcNerf) dmg = Math.max(1, Math.round(dmg * 0.70));
        else if (state.platform !== "pc" && e.platform === "pc" && e.pcVehicleKind) dmg = Math.round(dmg * 1.30);
        if (dmg > 0) {
          if (!inCustomRoom) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
          sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, blastType: rk.isGl ? "gl" : (isTankShell ? "tank_shell" : "rocket"), weaponName: rk.isGl ? "40mm 榴彈" : (isTankShell ? "120mm 主砲" : "反裝甲火箭"), blastLat: rk.lat, blastLng: rk.lng });
        }
      });
    }
    const selfD = distMeters(rk.lat, rk.lng, state.lat, state.lng);
    if (!isBlastBlockedBySolidWall(rk.lat, rk.lng, expAlt, state.lat, state.lng, (state.altitudeM || 0) + 1.15, rkIndoor, selfIndoor, rkFloor, myFloor)) {
      if (selfD <= blastR * 1.45) {
        playBlastTinnitus({ type: rk.isGl ? "gl" : "rocket", distM: selfD, maxRadiusM: blastR * 1.45, baseSec: BLAST_BASE_SEC });
      }
      const selfDmg = calcShapedBlastDamage(selfD, blastR, 90, 22);
      if (selfDmg > 0) applyPlayerDamage(selfDmg, rk.isGl ? "40mm 榴彈爆風" : "火箭爆風", "torso", { isExplosive: true });
    }
  }
  state.smokes = state.smokes.filter((s) => now < s.endAt);
  state.explosions = state.explosions.filter((ex) => now < ex.endMs);
  state.tracers = state.tracers.filter((tr) => now < tr.endMs);
}

// ── V12-B：標槍 (R05, 2.2s) 與 NLAW (R09, 1.1s) 載具／直升機即時鎖定讀條 ──
let lastLockBeepMs = 0;
export function stepLauncherLockOn(now = nowMs(), dt = 0.016) {
  const w = getCurrentWeapon();
  const isLauncher = Boolean(!state.heldThrowable && (state.rocketEquipped || isLauncherWeapon(w)));
  const prof = isLauncher ? getLauncherBallisticProfile(w?.id, w?.ammo === "40mm") : null;
  if (!isLauncher || !prof?.lockCapable || state.reloadingUntil > now) {
    state.launcherLockProgress = 0;
    state.launcherLockReady = false;
    state.launcherLockTargetId = "";
    state.launcherLockTargetName = "";
    return;
  }

  const v9 = getV9SceneEntities?.();
  const vehicles = (v9?.vehicles || []).filter((v) => v && v.hp > 0 && !v.crashing && !v.wrecked);
  if (vehicles.length === 0) {
    state.launcherLockProgress = Math.max(0, (state.launcherLockProgress || 0) - dt * 1.6);
    if (state.launcherLockProgress <= 0) {
      state.launcherLockReady = false;
      state.launcherLockTargetId = "";
      state.launcherLockTargetName = "";
    }
    return;
  }

  const aim = getEffectiveBallisticAim(state, getActiveFovHNow());
  let bestVeh = null;
  let bestScore = Infinity;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const vLat = v.dispLat ?? v.lat, vLng = v.dispLng ?? v.lng;
    const d = distMeters(state.lat, state.lng, vLat, vLng);
    if (d < 8 || d > (prof.maxLockDistM || 260)) continue;
    const brg = bearingDeg(state.lat, state.lng, vLat, vLng);
    const hDiff = Math.abs(diffDeg(brg, aim.effHeading));
    const vAlt = (v.isHeli || v.kind === "heli") ? (Number(v.altitudeM) || 14) : 1.4;
    const targetPitch = Math.atan2(vAlt - 1.55, Math.max(1, d)) * (180 / Math.PI);
    const vDiff = Math.abs(targetPitch - aim.effPitch);
    const angErr = Math.hypot(hDiff, vDiff);
    if (angErr <= (prof.lockConeDeg || 16) && angErr < bestScore) {
      bestScore = angErr;
      bestVeh = v;
    }
  }

  if (!bestVeh) {
    state.launcherLockProgress = Math.max(0, (state.launcherLockProgress || 0) - dt * 1.4);
    if (state.launcherLockProgress <= 0) {
      state.launcherLockReady = false;
      state.launcherLockTargetId = "";
      state.launcherLockTargetName = "";
    }
    return;
  }

  if (state.launcherLockTargetId && state.launcherLockTargetId !== bestVeh.id) {
    state.launcherLockProgress = 0;
    state.launcherLockReady = false;
  }
  state.launcherLockTargetId = bestVeh.id;
  state.launcherLockTargetName = bestVeh.name || "敵軍載具";
  const wasReady = Boolean(state.launcherLockReady);
  const inc = (dt * 1000) / Math.max(400, prof.lockTimeMs || 1800);
  state.launcherLockProgress = clamp((state.launcherLockProgress || 0) + inc, 0, 1);
  state.launcherLockReady = state.launcherLockProgress >= 1;

  if (state.launcherLockReady && !wasReady) {
    playTone("loot");
    lastLockBeepMs = now;
  } else if (!state.launcherLockReady && now - lastLockBeepMs >= 320) {
    playTone("hit");
    lastLockBeepMs = now;
  }
}

// ── AI 敵怪命中率與行為 ──
function playEnemyAttackSfx(mob, now) {
  if (!mob || MELEE_MOB_KIND_SET.has(mob.kind)) return;
  if (now - lastMobGunSfxMs < 180) return;
  lastMobGunSfxMs = now;
  const model = mob.kind === "sniper"
    ? "sniper"
    : (mob.kind === "rusher" || mob.kind === "flanker" ? "smg" : (mob.kind === "heavy_mg" || mob.kind === "juggernaut" ? "lmg" : "rifle"));
  playGunshot(model, { silenced: mob.kind === "stealth" });
}

function calcMobHitChance(mob, distM) {
  const kind = mob?.kind || "grunt";
  let base = mob?.isSkirmishMob ? 0.58 : 0.65;
  if (mob?.isBoss || kind === "sniper") base = 0.78;
  else if (kind === "heavy_mg" || kind === "juggernaut" || kind === "flamer") base = 0.72;
  const distDrop = kind === "sniper"
    ? clamp((distM - 25) / 100, 0, 0.12)
    : clamp((distM - 12) / 55, 0, 0.22);
  const moveEvasion = state.moveState === "run" ? 0.16 : (state.moveState === "walk" ? 0.08 : 0);
  return clamp(base - distDrop - moveEvasion, 0.28, 0.85);
}

function resolveMobHitZone(mob) {
  const kind = mob?.kind || "grunt";
  if (kind === "sniper") return Math.random() < 0.28 ? "head" : "torso";
  if (mob?.isBoss || kind === "juggernaut" || kind === "heavy_mg" || kind === "wardog") {
    return Math.random() < 0.12 ? "limb" : "torso";
  }
  return "torso";
}

export function stepFieldMobsAi(now, dt) {
  if (state.inDungeon || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  if (state.manualRevivePending || now < (state.deadUntil || 0)) return;
  const isIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();
  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng, floor: myFloor }];
  const playerAltM = Math.max(0, Number(state.altitudeM || 0));
  const playerAirborne = state.pcVehicleKind === "heli" && playerAltM >= 6;

  for (const mob of state.dungeonEnemies) {
    if (!mob || mob.hp <= 0 || mob.isNest || now < (mob.stunUntil || 0)) continue;
    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, null, now, dt, { isIndoor });
    if (isIndoor && Math.round(Number(mob.floor ?? 1)) !== myFloor) continue;
    if (playerAirborne && (!mob.antiAir || playerAltM > (mob.maxTargetAltM || 65))) continue;
    if (now >= (mob.nextAttackAt || 0) && picked.dist <= (mob.range || 45)) {
      if (state.platform === "pc" && !isIndoor && !mob.isFlying && !mob.antiAir) {
        const myEyeAlt = playerAltM + (state.pcVehicleKind ? 1.85 : 1.55);
        if (isLineOfSightBlockedByBuilding3D(mob.lat, mob.lng, 1.35, state.lat, state.lng, myEyeAlt)) continue;
      }
      // §3.4 防空／反裝甲飛彈鎖定預警
      if (mob.lockMs > 0 && (playerAirborne || (mob.antiArmor && state.pcVehicleKind))) {
        if (!mob._lockReadyAt) {
          mob._lockReadyAt = now + mob.lockMs;
          state.aaLockWarnUntil = Math.max(state.aaLockWarnUntil || 0, mob._lockReadyAt);
          state.aaLockSource = mob.name || "敵方飛彈鎖定";
          playTone("hit");
          continue;
        }
        if (now < mob._lockReadyAt) {
          state.aaLockWarnUntil = Math.max(state.aaLockWarnUntil || 0, mob._lockReadyAt);
          state.aaLockSource = mob.name || "敵方飛彈鎖定";
          continue;
        }
        mob._lockReadyAt = 0;
      }
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      mob.lastAttackAt = now;
      playEnemyAttackSfx(mob, now);
      if (Math.random() <= calcMobHitChance(mob, picked.dist)) {
        applyPlayerDamage(mob.dmg || 9, mob.name || "遭遇戰敵軍", resolveMobHitZone(mob), {
          isPve: true,
          isExplosive: Boolean(mob.splashM > 0 || mob.antiAir && mob.lockMs > 0),
          vehDmgMult: Number(mob.vehDmgMult || 1),
        });
      }
    }
  }
}

export function stepDungeonAi(now, dt) {
  if (!state.inDungeon || !state.dungeon) { stepFieldMobsAi(now, dt); return; }
  const dg = state.dungeon;
  if (dg.spectating) {
    if (state.dungeonDownOrigin && Number.isFinite(state.dungeonDownOrigin.lat) && Number.isFinite(state.dungeonDownOrigin.lng)) {
      const movedM = distMeters(state.dungeonDownOrigin.lat, state.dungeonDownOrigin.lng, state.lat, state.lng);
      if (movedM > DUNGEON_DOWN_MOVE_EXIT_M) {
        deps.showToast(`倒地期間移動超過 ${DUNGEON_DOWN_MOVE_EXIT_M}m（${Math.round(movedM)}m），已判定退出副本！`, 2800);
        deps.exitDungeon(false, true);
        return;
      }
    }
    if (!dg.wipeEndAt) dg.wipeEndAt = now + DUNGEON_DOWN_WAIT_MS;
    const failCheck = checkDungeonFailCondition(state, now);
    const remSec = Math.max(0, Math.ceil((dg.wipeEndAt - now) / 1000));
    $("dg-spectate-bar")?.classList.add("hidden");
    $("dg-wipe-overlay")?.classList.remove("hidden");
    if ($("dg-wipe-title")) {
      $("dg-wipe-title").textContent = failCheck.isSolo ? "副本倒地等待救援" : "倒地等待隊友／玩家救援";
    }
    if ($("dg-wipe-timer")) $("dg-wipe-timer").textContent = String(remSec);
    if (now >= dg.wipeEndAt && !isAdPlaying()) {
      deps.showToast("30 秒救援時間結束，已撤出副本並進入整備狀態", 2400);
      deps.exitDungeon(false, true);
    }
    return;
  }

  const curTeamCount = getDungeonTeamCount(now);
  if (curTeamCount > (dg.teamCount || 1)) {
    rescaleMobsForTeamCount(state.dungeonEnemies, dg.teamCount || 1, curTeamCount);
    dg.teamCount = curTeamCount;
    deps.showToast(`隊伍增至 ${curTeamCount} 人，敵軍強度已動態提升！`, 2000);
  }

  const isIndoor = state.aiMode === "indoor";
  const activeFloor = getSelfFloor();
  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0);
  if (aliveMobs.length === 0) {
    if (dg.modeId === "extraction" || dg.modeId === "zombie" || dg.modeId === "random_zombie") return;
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, dg.site.lat, dg.site.lng, dg.teamCount || 1, activeFloor, now);
      deps.showToast(`第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 2200);
      return;
    }
    if (dg.site?.isAirdrop && !dg.lootReady) { dg.lootReady = true; deps.showToast("守衛已肅清！請走近空投箱 5m 內開啟寶箱", 2600); return; }
    if (!dg.site?.isAirdrop) deps.exitDungeon(true, false);
    return;
  }

  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng, floor: activeFloor }];
  const playerAltM = Math.max(0, Number(state.altitudeM || 0));
  const playerAirborne = state.pcVehicleKind === "heli" && playerAltM >= 6;
  let bossCharging = false;
  for (const mob of aliveMobs) {
    if (mob.isNest || now < (mob.stunUntil || 0)) continue;
    if (mob.kind === "medic") {
      const healRes = stepMedicHeal(mob, aliveMobs, now);
      if (healRes?.healed) deps.showToast(`醫護兵為 ${healRes.targetName} 回復 +${healRes.amount} HP`, 1500);
    }
    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, dg.site, now, dt, { isIndoor });

    if (isIndoor && Math.round(Number(mob.floor ?? 1)) !== activeFloor) continue;
    if (playerAirborne && (!mob.antiAir || playerAltM > (mob.maxTargetAltM || 65))) continue;

    const pcMobBlocked = Boolean(
      state.platform === "pc" && !isIndoor && !mob.isFlying && !mob.antiAir
      && isLineOfSightBlockedByBuilding3D(
        mob.lat, mob.lng, 1.35,
        state.lat, state.lng, playerAltM + (state.pcVehicleKind ? 1.85 : 1.55)
      )
    );

    if (mob.isBoss) {
      if (mob.hp / Math.max(1, mob.maxHp) <= 0.35 && !mob.enraged) { mob.enraged = true; deps.showToast("首領進入狂暴狀態！移速與攻速提升！", 2200); }
      if (Array.isArray(mob.summonMarks) && mob.summonMarks.length > 0 && mob.hp / Math.max(1, mob.maxHp) <= mob.summonMarks[0]) {
        mob.summonMarks.shift();
        state.dungeonEnemies.push(...buildBossSummonMobs(dg.difficulty, mob.lat, mob.lng, dg.teamCount || 1, activeFloor, now));
        deps.showToast("首領召喚了增援部隊！", 2000);
      }
      if (mob.chargeEndAt && now >= mob.chargeEndAt) {
        mob.chargeEndAt = 0; mob.nextUltAt = now + 11000; mob.lastAttackAt = now;
        playTone("explosion");
        if (!pcMobBlocked) applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`, "torso", { isExplosive: true });
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) bossCharging = true;
      else if (!pcMobBlocked && now >= (mob.nextUltAt || 0) && picked.dist <= (mob.range || 55)) { mob.chargeEndAt = now + 2200; bossCharging = true; }
    }
    if (!pcMobBlocked && !mob.chargeEndAt && now >= (mob.nextAttackAt || 0) && picked.dist <= (mob.range || 45)) {
      if (mob.lockMs > 0 && (playerAirborne || (mob.antiArmor && state.pcVehicleKind))) {
        if (!mob._lockReadyAt) {
          mob._lockReadyAt = now + mob.lockMs;
          state.aaLockWarnUntil = Math.max(state.aaLockWarnUntil || 0, mob._lockReadyAt);
          state.aaLockSource = mob.name || "敵方飛彈鎖定";
          playTone("hit");
          continue;
        }
        if (now < mob._lockReadyAt) {
          state.aaLockWarnUntil = Math.max(state.aaLockWarnUntil || 0, mob._lockReadyAt);
          state.aaLockSource = mob.name || "敵方飛彈鎖定";
          continue;
        }
        mob._lockReadyAt = 0;
      }
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      mob.lastAttackAt = now;
      playEnemyAttackSfx(mob, now);
      if (mob.kind === "jammer") state.spreadDeg = Math.min(12, state.spreadDeg + 2.4);
      if (Math.random() <= calcMobHitChance(mob, picked.dist)) {
        applyPlayerDamage(
          mob.dmg || 10, mob.name,
          resolveMobHitZone(mob),
          {
            isExplosive: Boolean(mob.kind === "flamer" || mob.kind === "grenadier" || mob.splashM > 0 || (mob.antiAir && mob.lockMs > 0)),
            vehDmgMult: Number(mob.vehDmgMult || 1),
          }
        );
      }
    }
  }
  $("boss-warn-banner")?.classList.toggle("hidden", !bossCharging);
}

// ── PvP 面對面 18m 內差 1 層自動防呆偵測 ──
export function stepPvpFloorDesyncCheck(now) {
  if (now - lastPvpFloorCheckMs < 900) return;
  lastPvpFloorCheckMs = now;

  if (!state.inGame || state.inDungeon || state.aiMode !== "indoor" || state.manualRevivePending || now < (state.deadUntil || 0)) {
    state.pvpFloorDesyncCandidate = null;
    return;
  }

  const myFloor = getSelfFloor();
  const hasPersonVisual = Array.isArray(state.aiBoxes) && state.aiBoxes.some((b) => b && !b._filteredBystander);
  let best = null;
  let bestDist = Infinity;

  state.enemies.forEach((e, uid) => {
    if (!e || !e.online || (e.deadUntil || 0) > now || !e.inIndoorCqb) return;
    if (!isSameCustomRoomPlane(state, e)) return;
    const eFloor = Math.round(Number(e.floor || 1));
    if (Math.abs(eFloor - myFloor) !== 1) return;
    const d = distMeters(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng);
    if (d > CROSS_FLOOR_VISUAL_MAX_M) return;
    const rel = Math.abs(diffDeg(bearingDeg(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng), state.heading || 0));
    if (rel <= 35 && (hasPersonVisual || d <= 6.5) && d < bestDist) {
      bestDist = d;
      best = { uid, codename: e.codename || "對手", floor: eFloor, dist: d };
    }
  });

  state.pvpFloorDesyncCandidate = best;
}

// ── 玩家即時同步與 PvP 封包收發（單人零寫入開火、差異節流、背景暫停與標準 Timestamp TTL） ──
function hasActiveMultiplayerPeer() {
  return Boolean(
    (state.enemies && state.enemies.size > 0)
    || isCustomRoomActive(state)
    || isGuildWarActive(state)
    || state.partyKey
  );
}

function makeHitExpireAt(fb) {
  const ttlMs = 60 * 60 * 1000;
  if (typeof fb?.makeExpireAt === "function") return fb.makeExpireAt(ttlMs);
  if (fb?.Timestamp?.fromMillis) return fb.Timestamp.fromMillis(Date.now() + ttlMs);
  return new Date(Date.now() + ttlMs);
}

function buildSyncStateSig(effectiveFloor, weaponModel, npcSafe, inExtraction, inRandomZombie, inIndoorCqb) {
  const latQ = Number.isFinite(state.lat) ? state.lat.toFixed(5) : "0";
  const lngQ = Number.isFinite(state.lng) ? state.lng.toFixed(5) : "0";
  const altQ = Number(clamp(Number(state.altitudeM || 0), -12, 80).toFixed(1));
  const bagLen = Array.isArray(state.lootBag) ? state.lootBag.length : 0;
  const stashLen = Array.isArray(state.stash) ? state.stash.length : 0;
  const invKeys = state.inv ? `${state.inv.medkit || 0},${state.inv.armorPlate || 0},${state.inv.gasFilter || 0},${state.inv.reviveSyringe || 0},${state.inv.dungeonKey || 0},${state.inv.hellKey || 0}` : "";
  const ammoKeys = state.ammoReserve ? `${state.ammoReserve["9mm"] || 0},${state.ammoReserve["556"] || 0},${state.ammoReserve["762"] || 0},${state.ammoReserve["12g"] || 0},${state.ammoReserve["308"] || 0},${state.ammoReserve["40mm"] || 0},${state.ammoReserve.autocannon || 0}` : "";
  return [
    state.inGame ? 1 : 0, latQ, lngQ, altQ, effectiveFloor,
    Math.round(state.hp), Math.round(state.armorHp), Math.round(state.helmetHp),
    state.riotActive ? 1 : 0, Math.round(state.riotHp),
    state.gasMaskOn ? 1 : 0, Math.round(state.gasFilterPct ?? 100),
    weaponModel, Math.floor(state.coins || 0), Math.floor(state.stashCoins || 0),
    Math.floor(state.points || 0), state.kills || 0, state.deaths || 0,
    (state.shieldOn || state.vehicleShieldOn || npcSafe) ? 1 : 0,
    state.pcVehicleKind || "", state.stance || "", Math.round(state.lean || 0),
    state.customRoomId || "", state.guildId || "", state.guildWarId || "",
    state.partyCode || "", state.deadUntil || 0, state.moveState || "",
    inExtraction ? 1 : 0, inRandomZombie ? 1 : 0, inIndoorCqb ? 1 : 0,
    bagLen, stashLen, invKeys, ammoKeys,
    (state.ownedWeapons || []).length, (state.ownedMods || []).length,
    (state.ownedPcVehicles || []).length, state.rockets || 0,
  ].join("|");
}

let syncPermDeniedUntilMs = 0;

function handleSyncWriteError(err, now) {
  const code = String(err?.code || "");
  const msg = String(err?.message || "");
  state.lastSyncErr = String(code || msg || "sync_failed").slice(0, 64);
  if (code === "permission-denied" || /permission[- ]denied|insufficient permissions/i.test(msg)) {
    syncPermDeniedUntilMs = now + 45000;
    lastSyncMs = now;
  }
}

export async function syncSelf(force = false, fastFire = false) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return false;
  const now = nowMs();
  if (!force && syncPermDeniedUntilMs > now) {
    // 權限拒絕退避期間必須推進 lastSyncMs，避免 mainLoop 每幀(60fps)重複呼叫導致 syncSkipped 數字暴衝
    lastSyncMs = now;
    return false;
  }
  const customRoomId = String(state.customRoomId || "");
  const customRoomTeam = String(state.customRoomTeam || "");
  const isTabHidden = typeof document !== "undefined" && Boolean(document.hidden);

  if (fastFire && !force) {
    // 單人模式（附近無其他真人玩家、非自訂房／工會戰／組隊）或網頁背景時，開火／換彈 100% 本地結算、0 寫入！
    if (isTabHidden || !hasActiveMultiplayerPeer()) {
      state.syncSkipped += 1;
      return false;
    }
    if (now - lastFastSyncMs < 500) { state.syncSkipped += 1; return false; }
    lastFastSyncMs = now;
    const inIndoorCqb = state.aiMode === "indoor";
    const effectiveFloor = inIndoorCqb ? Math.round(Number(state.floor || 1)) : 1;
    const curW = getCurrentWeapon();
    const weaponModel = state.riotActive ? (getSlotWeapon(2)?.modelId || "pistol") : (curW?.modelId || "rifle");
    const headingInt = ((Math.round(Number(state.heading || 0)) % 360) + 360) % 360;
    const leanInt = Math.round(clamp(Number(state.lean || 0), -1, 1));
    try {
      await fb.setDoc(fb.doc(db, "players", state.uid), {
        lat: Number(state.lat.toFixed(6)),
        lng: Number(state.lng.toFixed(6)),
        heading: headingInt,
        lean: leanInt,
        stance: String(state.stance || (state.isCrouching ? "crouch" : "normal")).slice(0, 12),
        pcPassengerDriverUid: String(state.pcPassengerDriverUid || "").slice(0, 48),
        pcPassengerSeat: Math.round(Number(state.pcPassengerSeat || 0)),
        floor: effectiveFloor,
        hp: Math.round(clamp(Number(state.hp || 0), 0, 100)),
        armorHp: Math.round(state.armorHp),
        riotActive: Boolean(state.riotActive),
        riotHp: Math.round(clamp(Number(state.riotHp || 0), 0, 450)),
        gasMaskOn: Boolean(state.gasMaskOn),
        gasFilterPct: Math.round(clamp(Number(state.gasFilterPct ?? 100), 0, 100)),
        onStairwell: Boolean(state.onStairwell),
        weaponModel,
        platform: state.platform === "pc" ? "pc" : "mobile",
        altitudeM: Number(clamp(Number(state.altitudeM || 0), -12, 250).toFixed(1)),
        pcVehicleKind: String(state.pcVehicleKind || "").slice(0, 16),
        customRoomId,
        customRoomTeam,
        lastFireAt: state.lastFireAt,
        fireSeq: state.fireSeq,
        fireToLat: Number.isFinite(state.lastFireToLat) ? state.lastFireToLat : null,
        fireToLng: Number.isFinite(state.lastFireToLng) ? state.lastFireToLng : null,
        fireToFloor: Number.isFinite(state.lastFireToFloor) ? state.lastFireToFloor : effectiveFloor,
        fireSilenced: Boolean(state.lastFireSilenced),
        fireWeaponId: String(state.lastFireWeaponId || ""),
        fireAuto: Boolean(state.lastFireAuto),
        lastSeenMs: now,
      }, { merge: true });
      lastKeepaliveMs = now;
      syncPermDeniedUntilMs = 0;
      state.lastSyncErr = "";
      return true;
    } catch (err) {
      handleSyncWriteError(err, now);
      return false;
    }
  }

  verifyAntiTamperIntegrity();
  if (!force) {
    if (isTabHidden) { lastSyncMs = now; return false; }
    if (now - lastSyncMs < 4000) { state.syncSkipped += 1; return false; }
  }

  const npcSafe = isNpcSafeModeActive();
  const inExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const inRandomZombie = isSelfInRandomZombie();
  const inIndoorCqb = state.aiMode === "indoor";
  const effectiveFloor = inIndoorCqb ? Math.round(Number(state.floor || 1)) : 1;
  const curW = getCurrentWeapon();
  const weaponModel = state.riotActive ? (getSlotWeapon(2)?.modelId || "pistol") : (curW?.modelId || "rifle");
  const syncSig = buildSyncStateSig(effectiveFloor, weaponModel, npcSafe, inExtraction, inRandomZombie, inIndoorCqb);

  if (!force && lastSyncedSig && syncSig === lastSyncedSig) {
    lastSyncMs = now;
    // 角色靜止且血量／裝備／座標無任何變化：單人直接跳過寫入；多人狀態每 90 秒送 1 次極輕量保活心跳（安全低於 180 秒離線門檻）
    if (!hasActiveMultiplayerPeer() || (now - lastKeepaliveMs) < 90000) {
      state.syncSkipped += 1;
      return false;
    }
    lastKeepaliveMs = now;
    try {
      await fb.setDoc(fb.doc(db, "players", state.uid), { online: Boolean(state.inGame), lastSeenMs: now }, { merge: true });
      syncPermDeniedUntilMs = 0;
      state.lastSyncErr = "";
      return true;
    } catch (err) {
      handleSyncWriteError(err, now);
      return false;
    }
  }

  lastSyncMs = now;
  lastFastSyncMs = now;
  ensureApparelState(state);
  const extractionSiteId = inExtraction ? String(state.dungeon?.site?.id || "") : "";
  const groundElevVal = Number.isFinite(state.groundElev) ? Number(state.groundElev) : null;
  const fireToLat = Number.isFinite(state.lastFireToLat) ? state.lastFireToLat : null;
  const fireToLng = Number.isFinite(state.lastFireToLng) ? state.lastFireToLng : null;
  const fireToFloor = Number.isFinite(state.lastFireToFloor) ? state.lastFireToFloor : effectiveFloor;
  const geoCell = state.geoCell || calcGeoCell(state.lat, state.lng);
  const countryCode = state.countryCode || "GLOBAL";
  const countryName = state.countryName || "Global";
  const continent = state.continent || guessContinentByCoords(state.lat, state.lng);
  const spectating = Boolean(state.inDungeon && state.dungeon?.spectating);
  const keyCounts = {
    dungeonKey: Math.max(0, Number(state.inv?.dungeonKey || 0)),
    hellKey: Math.max(0, Number(state.inv?.hellKey || 0)),
  };
  const platformVal = state.platform === "pc" ? "pc" : "mobile";
  const altitudeMVal = Number(clamp(Number(state.altitudeM || 0), -12, 250).toFixed(1));
  const headingVal = ((Math.round(Number(state.heading || 0)) % 360) + 360) % 360;
  const leanVal = Math.round(clamp(Number(state.lean || 0), -1, 1));
  const stanceVal = String(state.stance || (state.isCrouching ? "crouch" : "normal")).slice(0, 12);
  const pcPassengerDriverUidVal = String(state.pcPassengerDriverUid || "").slice(0, 48);
  const pcPassengerSeatVal = Math.round(Number(state.pcPassengerSeat || 0));
  const pcVehicleKindVal = String(state.pcVehicleKind || "").slice(0, 16);
  const ownedPcVehiclesVal = Array.isArray(state.ownedPcVehicles) ? state.ownedPcVehicles.slice(0, 12) : [];
  const safeGuildId = String(state.guildId || "").slice(0, 40);
  const rawGuildRole = safeGuildId ? String(state.guildRole || "").slice(0, 24) : "";
  const safeGuildRole = (!safeGuildId)
    ? ""
    : (["", "leader", "officer", "member"].includes(rawGuildRole) ? rawGuildRole : rawGuildRole);
  const safeHp = Math.round(clamp(Number(state.hp || 0), 0, 100));
  const safeRiotHp = Math.round(clamp(Number(state.riotHp || 0), 0, 450));
  const safeCodename = String(state.codename || "").slice(0, 40);
  const safeBoundCodename = String(state.boundCodename || "").slice(0, 40);
  const safeGuildName = safeGuildId ? String(state.guildName || "").slice(0, 40) : "";
  const safeGuildIcon = safeGuildId ? String(state.guildIcon || "").slice(0, 40) : "";
  const safeEquippedSkin = String(state.equippedSkin || "").slice(0, 64);
  const safeEquippedMedal = String(state.equippedMedal || "").slice(0, 64);
  const safeAppearance = (state.appearance && typeof state.appearance === "object")
    ? {
        gender: Number(state.appearance.gender || 0),
        skin: Number(state.appearance.skin || 0),
        hair: Number(state.appearance.hair || 0),
        hairColor: Number(state.appearance.hairColor || 0),
        expression: Number(state.appearance.expression || 0),
        shirt: Number(state.appearance.shirt || 0),
        pants: Number(state.appearance.pants || 0),
        shoes: Number(state.appearance.shoes || 0),
      }
    : null;
  let finalPayload = null;

  try {
    const cleanGuildMissions = (state.guildMissionProgress && typeof state.guildMissionProgress === "object")
      ? {
          daily: {
            key: String(state.guildMissionProgress.daily?.key || "").slice(0, 24),
            counts: (state.guildMissionProgress.daily?.counts && typeof state.guildMissionProgress.daily?.counts === "object") ? state.guildMissionProgress.daily.counts : {},
            claimed: (state.guildMissionProgress.daily?.claimed && typeof state.guildMissionProgress.daily?.claimed === "object") ? state.guildMissionProgress.daily.claimed : {},
          },
          weekly: {
            key: String(state.guildMissionProgress.weekly?.key || "").slice(0, 24),
            counts: (state.guildMissionProgress.weekly?.counts && typeof state.guildMissionProgress.weekly?.counts === "object") ? state.guildMissionProgress.weekly.counts : {},
            claimed: (state.guildMissionProgress.weekly?.claimed && typeof state.guildMissionProgress.weekly?.claimed === "object") ? state.guildMissionProgress.weekly.claimed : {},
          },
        }
      : null;

    const rawPayload = state.devTestMode
      ? {
          uid: state.uid, sessionId: state.sessionId, codename: safeCodename,
          isGoogle: Boolean(state.isGoogle), boundCodename: safeBoundCodename,
          online: state.inGame, spectating,
          platform: platformVal, altitudeM: altitudeMVal, pcVehicleKind: pcVehicleKindVal,
          stance: stanceVal, pcPassengerDriverUid: pcPassengerDriverUidVal, pcPassengerSeat: pcPassengerSeatVal,
          lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)), accuracy: Math.round(state.accuracy),
          geoCell, countryCode, countryName, continent,
          groundElev: groundElevVal, heading: headingVal, lean: leanVal, floor: effectiveFloor,
          moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          isCrouching: Boolean(state.isCrouching), isJumping: Boolean(state.isJumping),
          jumpOffsetM: Number(Math.max(0, Number(state.jumpOffsetM || 0)).toFixed(2)),
          hp: safeHp, armorHp: Math.round(state.armorHp),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), bagTier: state.bagTier,
          riotActive: state.riotActive, riotHp: safeRiotHp,
          gasMaskOn: Boolean(state.gasMaskOn),
          gasFilterPct: Math.round(clamp(Number(state.gasFilterPct ?? 100), 0, 100)),
          onStairwell: Boolean(state.onStairwell),
          weaponModel, customRoomId, customRoomTeam,
          lastFireAt: state.lastFireAt, fireSeq: state.fireSeq,
          fireToLat, fireToLng, fireToFloor,
          fireSilenced: Boolean(state.lastFireSilenced),
          fireWeaponId: String(state.lastFireWeaponId || ""),
          fireAuto: Boolean(state.lastFireAuto),
          shieldOn: Boolean(state.shieldOn || state.vehicleShieldOn || npcSafe), npcSafe, inExtraction, extractionSiteId, inRandomZombie, inIndoorCqb,
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking),
          clothingSig: state.clothingSig || null, killTaunt: state.killTaunt || null,
          appearance: safeAppearance, equippedSkin: safeEquippedSkin,
          equippedMedal: safeEquippedMedal,
          guildId: safeGuildId, guildName: safeGuildName,
          guildIcon: safeGuildIcon, guildRole: safeGuildRole,
          guildWarId: state.guildWarId || "",
          personalDungeonCd: state.personalDungeonCd || {},
          keyCounts,
          lastSeenMs: now,
        }
      : {
          uid: state.uid, sessionId: state.sessionId, codename: safeCodename,
          isGoogle: Boolean(state.isGoogle), boundCodename: safeBoundCodename,
          online: state.inGame, spectating,
          platform: platformVal, altitudeM: altitudeMVal, pcVehicleKind: pcVehicleKindVal,
          stance: stanceVal, pcPassengerDriverUid: pcPassengerDriverUidVal, pcPassengerSeat: pcPassengerSeatVal,
          ownedPcVehicles: ownedPcVehiclesVal,
          ...(platformVal === "pc" && state.hp > 0 && now >= (state.deadUntil || 0) && !state.manualRevivePending
            ? { pcLastLat: Number(state.lat.toFixed(6)), pcLastLng: Number(state.lng.toFixed(6)) }
            : {}),
          lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)),
          accuracy: Math.round(state.accuracy), geoCell, countryCode, countryName, continent,
          groundElev: groundElevVal, heading: headingVal, lean: leanVal,
          floor: effectiveFloor, moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          isCrouching: Boolean(state.isCrouching), isJumping: Boolean(state.isJumping),
          jumpOffsetM: Number(Math.max(0, Number(state.jumpOffsetM || 0)).toFixed(2)),
          hp: safeHp, armorHp: Math.round(state.armorHp), maxArmorHp: Math.round(state.maxArmorHp || MAX_ARMOR_HP),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), helmetMaxHp: Math.round(state.helmetMaxHp),
          hasRiotShield: Boolean(state.hasRiotShield),
          kills: Math.max(0, Math.ceil(Number(state.kills || 0))),
          deaths: Math.max(0, Math.ceil(Number(state.deaths || 0))),
          points: Math.max(0, Math.floor(Number(state.points || 0))),
          mobilePoints: Math.max(0, Math.ceil(Number(state.mobilePoints || 0))),
          mobileKills: Math.max(0, Math.ceil(Number(state.mobileKills || 0))),
          pcPoints: Math.max(0, Math.ceil(Number(state.pcPoints || 0))),
          pcKills: Math.max(0, Math.ceil(Number(state.pcKills || 0))),
          coins: Math.max(0, Math.floor(Number(state.coins || 0))),
          stashCoins: Math.max(0, Math.floor(Number(state.stashCoins || 0))),
          starterClaimed: state.starterClaimed, starterMigratedV92: true, rockets: state.rockets, revives: 0,
          lotteryTicketMonth: state.lotteryTicketMonth || "", inv: state.inv, keyCounts,
          quickThrowables: state.quickThrowables, quickSupplies: ensureQuickSupplies(state),
          gasMaskOn: Boolean(state.gasMaskOn),
          gasFilterPct: Math.round(clamp(Number(state.gasFilterPct ?? 100), 0, 100)),
          onStairwell: Boolean(state.onStairwell),
          daily: state.daily || null, bagTier: state.bagTier, maxBagWeight: state.maxBagWeight,
          lootBag: state.lootBag.slice(0, 60), stash: state.stash.slice(0, STASH_MAX_SLOTS),
          appearance: safeAppearance, ownedApparel: state.ownedApparel, equippedApparel: state.equippedApparel,
          ownedSkins: Array.isArray(state.ownedSkins) ? state.ownedSkins : [],
          equippedSkin: safeEquippedSkin,
          missions: state.missions || null,
          ownedMedals: Array.isArray(state.ownedMedals) ? state.ownedMedals : [],
          equippedMedal: safeEquippedMedal,
          guildId: safeGuildId, guildName: safeGuildName,
          guildIcon: safeGuildIcon, guildRole: safeGuildRole,
          guildHearts: Math.max(0, Math.floor(Number(state.guildHearts || 0))),
          guildMissionProgress: cleanGuildMissions,
          guildWarId: state.guildWarId || "",
          personalDungeonCd: state.personalDungeonCd || {},
          clothingSig: state.clothingSig || null, killTaunt: state.killTaunt || null,
          ownedWeapons: state.ownedWeapons, loadoutIds: state.loadoutIds, equippedMods: state.equippedMods, ownedMods: state.ownedMods,
          ammoReserve: state.ammoReserve, blueprints: state.blueprints, uniBlueprints: state.uniBlueprints,
          tierBlueprints: ensureTierBlueprints(), brokenBlueprints: Math.max(0, Number(state.brokenBlueprints || 0)),
          craftParts: ensureCraftPartsObj(), parts: state.parts, craftMats: state.craftMats,
          techStones: Math.max(0, Math.floor(state.techStones)),
          weaponModel, customRoomId, customRoomTeam,
          lastFireAt: state.lastFireAt, fireSeq: state.fireSeq,
          fireToLat, fireToLng, fireToFloor,
          fireSilenced: Boolean(state.lastFireSilenced),
          fireWeaponId: String(state.lastFireWeaponId || ""),
          fireAuto: Boolean(state.lastFireAuto),
          shieldOn: Boolean(state.shieldOn || state.vehicleShieldOn || npcSafe), npcSafe, inExtraction, extractionSiteId, inRandomZombie, inIndoorCqb,
          riotActive: state.riotActive, riotHp: safeRiotHp,
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking), deadUntil: state.deadUntil,
          partyCode: state.partyCode, partyKey: state.partyKey, partyJoinedAt: state.partyJoinedAt,
          partyLeaderUid: state.partyLeaderUid, partyLeaderUpdatedAt: state.partyLeaderUpdatedAt,
          integritySig: makeIntegritySig(), lastSeenMs: now,
        };
    finalPayload = sanitizeForFirestore(rawPayload);
    if (!state.isGoogle) {
      // 使用 29 天 TTL（安全低於規則 31 天上限，避免未校時手機時鐘略快導致被拒）
      const safeGuestTtlMs = 29 * 24 * 60 * 60 * 1000;
      finalPayload.guestExpireAt = fb?.Timestamp?.fromMillis
        ? fb.Timestamp.fromMillis(Date.now() + safeGuestTtlMs)
        : new Date(Date.now() + safeGuestTtlMs);
    } else {
      finalPayload.guestExpireAt = null;
    }
    await fb.setDoc(fb.doc(db, "players", state.uid), finalPayload, { merge: true });
    lastSyncedSig = state.inGame ? syncSig : "";
    lastKeepaliveMs = now;
    syncPermDeniedUntilMs = 0;
    state.lastSyncErr = "";
    return true;
  } catch (err) {
    handleSyncWriteError(err, now);
    try {
      console.warn("[syncSelf] write failed:", err?.code, err?.message);
      if (String(err?.code || "") === "permission-denied" && finalPayload) {
        console.warn("[syncSelf] rule-check diff:", {
          cloud: state._cloudRuleSnap || null,
          next: {
            keys: Object.keys(finalPayload).length,
            isGoogle: finalPayload.isGoogle,
            guestExpireAt: finalPayload.guestExpireAt,
            hp: finalPayload.hp,
            riotHp: finalPayload.riotHp,
            altitudeM: finalPayload.altitudeM,
            platform: finalPayload.platform,
            coins: finalPayload.coins,
            stashCoins: finalPayload.stashCoins,
            points: finalPayload.points,
            kills: finalPayload.kills,
            deaths: finalPayload.deaths,
            mobilePoints: finalPayload.mobilePoints,
            mobileKills: finalPayload.mobileKills,
            pcPoints: finalPayload.pcPoints,
            pcKills: finalPayload.pcKills,
            guildId: finalPayload.guildId,
            guildRole: finalPayload.guildRole,
            guildHearts: finalPayload.guildHearts,
            stashLen: Array.isArray(finalPayload.stash) ? finalPayload.stash.length : null,
            lootBagLen: Array.isArray(finalPayload.lootBag) ? finalPayload.lootBag.length : null,
          },
        });
      }
    } catch (_) {}
    return false;
  }
}

export async function sendPvpHitEvent(targetUid, dmg, isHeadshot, hitZone = "torso", extra = {}) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || targetUid === state.uid || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
  if (!state.enemies?.has?.(targetUid) && !isCustomRoomActive(state)) return;
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "damage", fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      dmg, headshot: Boolean(isHeadshot), hitZone,
      weaponName: String(extra.weaponName || "").slice(0, 24),
      isExplosive: Boolean(extra.isExplosive),
      isFragGrenade: Boolean(extra.isFragGrenade),
      blastType: String(extra.blastType || (extra.isFragGrenade ? "frag" : "")),
      blastLat: Number.isFinite(extra.blastLat) ? extra.blastLat : null,
      blastLng: Number.isFinite(extra.blastLng) ? extra.blastLng : null,
      fromFloor: getSelfFloor(),
      visualFloorSync: Boolean(extra.visualFloorSync),
      fromCustomRoomId: String(state.customRoomId || ""),
      fromInExtraction, fromExtractionSiteId, fromInRandomZombie: false, fromInIndoorCqb: state.aiMode === "indoor", ts: nowMs(),
      expireAt: makeHitExpireAt(fb),
    });
  } catch (_) {}
}

export async function sendPvpKillCreditEvent(killerUid) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.addDoc || !fb?.collection || !killerUid || killerUid === state.uid || isCustomRoomActive(state)) return;
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "pvp_kill",
      fromUid: state.uid,
      fromName: state.codename,
      toUid: killerUid,
      pts: 3,
      coins: 30,
      ts: nowMs(),
      expireAt: makeHitExpireAt(fb),
    });
  } catch (_) {}
}

export async function sendPvpGrenadeVisualEvent(targetUid, g) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || targetUid === state.uid || !g || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
  if (!state.enemies?.has?.(targetUid) && !isCustomRoomActive(state)) return;
  const now = nowMs();
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  const flightRemainMs = Math.max(0, Math.round((g.landedAt || now) - now));
  const detonateRemainMs = Math.max(200, Math.round((g.detonateAt || (now + 2000)) - now));
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "grenade_throw",
      fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      gType: g.type, fromLat: g.fromLat, fromLng: g.fromLng, lat: g.lat, lng: g.lng,
      fromFloor: Number(g.floor ?? getSelfFloor()),
      fromCustomRoomId: String(state.customRoomId || ""),
      pitch: g.pitch || 0,
      flightRemainMs, detonateRemainMs,
      startMs: g.startMs, landedAt: g.landedAt, detonateAt: g.detonateAt,
      fromInExtraction, fromExtractionSiteId, fromInRandomZombie: false, fromInIndoorCqb: state.aiMode === "indoor", ts: now,
      expireAt: makeHitExpireAt(fb),
    });
  } catch (_) {}
}

export async function sendPvpFlashEvent(targetUid, lat, lng) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || targetUid === state.uid || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
  if (!state.enemies?.has?.(targetUid) && !isCustomRoomActive(state)) return;
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "flash", fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      lat, lng, fromFloor: getSelfFloor(),
      fromCustomRoomId: String(state.customRoomId || ""),
      fromInExtraction, fromExtractionSiteId, fromInRandomZombie: false, fromInIndoorCqb: state.aiMode === "indoor", ts: nowMs(),
      expireAt: makeHitExpireAt(fb),
    });
  } catch (_) {}
}

export function detachPlayersListener() {
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} unsubPlayers = null; }
  syncPermDeniedUntilMs = 0;
}

export function detachHitEventsListener() {
  if (unsubHitEvents) { try { unsubHitEvents(); } catch (_) {} unsubHitEvents = null; }
}

export function attachPlayersListener() {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.collection || !fb?.onSnapshot) return;
  detachPlayersListener();

  const myCell = state.geoCell || calcGeoCell(state.lat, state.lng);
  const cells = getNeighborGeoCells(state.lat, state.lng);
  setActiveGeoCell(myCell);
  state.geoCell = myCell;
  state.geoNeighborCells = cells;

  const playersCol = fb.collection(db, "players");
  const q = (fb.query && fb.where && cells.length > 0 && cells.length <= 10)
    ? (fb.limit
      ? fb.query(playersCol, fb.where("geoCell", "in", cells), fb.limit(50))
      : fb.query(playersCol, fb.where("geoCell", "in", cells)))
    : (fb.query && fb.limit ? fb.query(playersCol, fb.limit(50)) : playersCol);

  unsubPlayers = fb.onSnapshot(q, (snap) => {
    const now = nowMs();
    snap.docChanges().forEach((chg) => {
      const d = chg.doc.data();
      if (!d || d.uid === state.uid) return;
      if (chg.type === "removed" || !d.online || Math.abs(now - (d.lastSeenMs || 0)) > CLOCK_SKEW_GRACE_MS) {
        state.enemies.delete(d.uid); return;
      }
      const prev = state.enemies.get(d.uid);
      const firedNow = Boolean(prev && d.fireSeq && d.fireSeq !== prev.fireSeq);
      const fireDur = d.fireAuto ? 900 : 480;
      let localFireAudioAt = prev?.localFireAudioAt || 0;

      if (firedNow && state.inGame && (d.deadUntil || 0) <= now) {
        const sameRoom = isSameCustomRoomPlane(state, d);
        const samePlane = sameRoom
          && isSameIndoorCqbPlane(d.inIndoorCqb)
          && (isCustomRoomActive(state) || (isSameExtractionPlane(d.inExtraction, d.extractionSiteId) && (isSelfInRandomZombie() === Boolean(d.inRandomZombie))));
        if (samePlane && (now - localFireAudioAt) >= 220) {
          const dist = distMeters(state.lat, state.lng, d.lat ?? state.lat, d.lng ?? state.lng);
          const audibleR = d.fireSilenced ? 35 : 120;
          if (dist <= audibleR) {
            localFireAudioAt = now;
            playGunshot(d.weaponModel || "rifle", {
              rawWeaponId: d.fireWeaponId || "",
              silenced: Boolean(d.fireSilenced),
            });
          }
        }
      }

      state.enemies.set(d.uid, {
        ...d, dispLat: prev?.dispLat ?? d.lat, dispLng: prev?.dispLng ?? d.lng,
        localReceivedAt: now,
        localFireUntil: firedNow ? (now + fireDur) : (prev?.localFireUntil || 0),
        localFireTracerAt: firedNow ? now : (prev?.localFireTracerAt || 0),
        localFireAudioAt,
      });
    });
  }, () => {});
}

export function attachHitEventsListener(skipTimeFilter = false) {
  detachHitEventsListener();
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.collection || !fb?.query || !fb?.where || !fb?.onSnapshot || !state.uid) return;
  handledHitIds.clear();
  const minTs = Math.max(0, (state.loginTs || nowMs()) - 60000);
  const hitCol = fb.collection(db, "hit_events");
  const hitQuery = skipTimeFilter
    ? (fb.limit
      ? fb.query(hitCol, fb.where("toUid", "==", state.uid), fb.limit(30))
      : fb.query(hitCol, fb.where("toUid", "==", state.uid)))
    : (fb.limit
      ? fb.query(hitCol, fb.where("toUid", "==", state.uid), fb.where("ts", ">=", minTs), fb.limit(50))
      : fb.query(hitCol, fb.where("toUid", "==", state.uid), fb.where("ts", ">=", minTs)));
  try {
    unsubHitEvents = fb.onSnapshot(hitQuery, (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type !== "added" || handledHitIds.has(chg.doc.id)) return;
        handledHitIds.add(chg.doc.id);
        const ev = chg.doc.data() || {};
        if ((ev.ts || 0) < (state.loginTs - CLOCK_SKEW_GRACE_MS)) return;

        if (ev.eventType === "revive") {
          deps.revivePlayer(MAX_HP, deps.getEffectiveRiotMaxHp());
          deps.showToast(`${ev.fromName || "測試管理員"} 已協助你立即滿血復活！`, 2600);
          return;
        }

        if (ev.eventType === "syringe_revive") {
          if (state.inDungeon && state.dungeon?.spectating) {
            deps.revivePlayer(50, deps.getEffectiveRiotMaxHp());
            deps.showToast(`${ev.fromName || "玩家"} 對你施打了復活針，已重返副本！`, 2600);
          }
          return;
        }

        if (ev.eventType === "pvp_kill") {
          if (isCustomRoomActive(state)) return;
          if (isGuildWarActive(state)) {
            recordGuildWarKill(ev.fromUid);
            playTone("kill");
            deps.updateHudDom(); syncSelf(true);
            return;
          }
          const daily = ensureDailyReset(state);
          const curPvpPts = Math.max(0, Number(daily.pvpKillPoints || 0));
          const addPts = Math.max(0, Math.min(Number(ev.pts || 3), PVP_DAILY_POINTS_CAP - curPvpPts));
          if (!state.devTestMode) {
            state.kills += 1;
            recordMissionProgress(state, "kill_pvp", 1);
            if (addPts > 0) {
              daily.pvpKillPoints = curPvpPts + addPts;
              state.points = (state.points || 0) + addPts;
            }
            addPlatformRankStats(state, addPts, 1);
            const allies = state.partyKey ? (getOnlineAllies(state, ACTIVE_WINDOW_MS, nowMs()).length + 1) : 1;
            const medalPvpMult = 1 + Math.max(0, Number(state.medalPerks?.pvpCoinBonus || 0));
            const shareCoins = Math.max(1, Math.round((Number(ev.coins || 30) * medalPvpMult) / allies));
            state.coins = (state.coins || 0) + shareCoins;
            captureAcLedger();
            playTone("kill");
            deps.showToast(
              addPts > 0
                ? `擊倒 ${ev.fromName || "敵人"}！+${addPts} PvP 分（今日 ${daily.pvpKillPoints}/${PVP_DAILY_POINTS_CAP}）· +${shareCoins} 幣`
                : `擊倒 ${ev.fromName || "敵人"}！今日 PvP 積分已達上限 (${PVP_DAILY_POINTS_CAP}) · +${shareCoins} 幣`,
              2600
            );
            deps.updateHudDom(); syncSelf(true);
          }
          return;
        }

        // 嚴格獨立位面隔離：房內與外界完全互不收發傷害、閃光彈與投擲物視覺
        const myRoom = String(state.customRoomId || "");
        const evRoom = String(ev.fromCustomRoomId || "");
        if (myRoom !== evRoom) return;

        if (!myRoom) {
          if (isNpcSafeModeActive() || isSelfInRandomZombie() || ev.fromInRandomZombie) return;
          if (!isSameExtractionPlane(ev.fromInExtraction, ev.fromExtractionSiteId)) return;
        }

        const selfIndoor = state.aiMode === "indoor";
        const myFloor = getSelfFloor();
        if (!isSameIndoorCqbPlane(ev.fromInIndoorCqb)) return;

        let syncedFromVisualHit = false;
        if (selfIndoor && ev.fromFloor != null) {
          const evFloor = Math.round(Number(ev.fromFloor));
          const diff = Math.abs(evFloor - myFloor);
          if (diff > 1) return;
          if (diff === 1) {
            const allowSync = Boolean(ev.visualFloorSync) || state.onStairwell || nowMs() < (state.stairwellGraceUntil || 0);
            if (!allowSync) return;
            // 率先開火命中者同步樓層至同層並鎖定 6 秒防震盪
            setSpaceFloor(evFloor, false);
            state.combatFloorLockUntil = Math.max(state.combatFloorLockUntil || 0, nowMs() + COMBAT_FLOOR_LOCK_MS);
            syncedFromVisualHit = true;
          }
        }

        if (ev.eventType === "grenade_throw") {
          const now = nowMs();
          const hasRel = Number.isFinite(ev.detonateRemainMs) && ev.detonateRemainMs > 0;
          const detMs = hasRel
            ? now + clamp(Number(ev.detonateRemainMs), 250, 4000)
            : Number(ev.detonateAt || 0);
          const landMs = hasRel
            ? now + clamp(Number(ev.flightRemainMs || 450), 80, 1200)
            : Number(ev.landedAt || now + 500);
          if (detMs > now) {
            state.flyingGrenades.push({
              id: `rem_${chg.doc.id}`,
              type: ev.gType || "frag",
              ownerUid: ev.fromUid || "",
              isRemoteVisual: true,
              fromLat: Number(ev.fromLat ?? state.lat),
              fromLng: Number(ev.fromLng ?? state.lng),
              lat: Number(ev.lat ?? state.lat),
              lng: Number(ev.lng ?? state.lng),
              fromIndoor: Boolean(ev.fromInIndoorCqb),
              floor: Number(ev.fromFloor ?? myFloor),
              pitch: Number(ev.pitch || 0),
              startMs: now,
              landedAt: Math.min(landMs, detMs),
              detonateAt: detMs,
            });
          }
          return;
        }

        if (ev.eventType === "flash") {
          const now = nowMs();
          if (deps.isProtectionActive(now)) return;
          const fLat = ev.lat ?? state.lat, fLng = ev.lng ?? state.lng;
          if (isWallBlockedBetweenCoords(fLat, fLng, state.lat, state.lng, Boolean(ev.fromInIndoorCqb), selfIndoor, ev.fromFloor ?? myFloor, getSelfFloor())) return;
          applyFlashEffectToSelf(fLat, fLng, now, ev.fromName || "特勤");
          return;
        }

        if (ev.isExplosive && Number.isFinite(ev.blastLat) && Number.isFinite(ev.blastLng)) {
          if (isWallBlockedBetweenCoords(ev.blastLat, ev.blastLng, state.lat, state.lng, Boolean(ev.fromInIndoorCqb), selfIndoor, ev.fromFloor ?? myFloor, getSelfFloor())) return;
          const dBlast = distMeters(ev.blastLat, ev.blastLng, state.lat, state.lng);
          const bType = ev.blastType || (ev.isFragGrenade ? "frag" : "rocket");
          const maxR = (bType === "frag" ? FRAG_BLAST_M : (bType === "gl" ? 10 : ROCKET_BLAST_M)) * 1.45;
          if (dBlast <= maxR) {
            playBlastTinnitus({ type: bType, distM: dBlast, maxRadiusM: maxR, baseSec: BLAST_BASE_SEC });
          }
        }

        if (syncedFromVisualHit) {
          deps.showToast("已依現場接戰視覺自動對齊同樓層", 1600);
        }

        applyPlayerDamage(ev.dmg || 15, ev.fromName || "敵方特勤", ev.hitZone || (ev.headshot ? "head" : "torso"), {
          isPvp: true,
          isExplosive: Boolean(ev.isExplosive),
          isFragGrenade: Boolean(ev.isFragGrenade),
          fromUid: ev.fromUid || "",
          weaponName: ev.weaponName || "",
        });
      });
    }, (err) => {
      if (!skipTimeFilter && (err?.code === "failed-precondition" || String(err?.message || "").includes("index"))) {
        console.warn("[hit_events] 尚未建立 (toUid, ts) 複合索引，暫退回無時間濾網查詢", err?.message || err);
        attachHitEventsListener(true);
      }
    });
  } catch (_) {}
}
