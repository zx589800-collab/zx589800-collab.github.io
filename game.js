// ==========================================================
// GLOBAL AR HUNT V11 - 主戰場核心控制器 (game.js)
// 1. 修正啟動階段 flushFunnelQueue 非阻塞化、Google 首登綁定代號補齊 uid、以及自訂對戰房內拾取醫療包／開箱位面隔離
// 2. 全面注入 V11 模組依賴（captureAcLedger / getEffectiveRiotMaxHp / renderWorkbenchWeapons / renderWorkbenchAttachments）
// 3. 串接戰地風雲風格命中／破甲／爆頭／擊殺音效（hit_enemy / armor_hit / armor_break / headshot / headshot_kill / kill）與 47 配件槍口特效透傳
// 4. 完整保留自訂對戰房、VR 雙眼鏡像、360° 掃描、手把頭手分離、任務／勳章／復活針與所有既有戰鬥系統
// ==========================================================
import {
  $, on, generateSessionId, clamp, normDeg, diffDeg, distMeters, bearingDeg,
  offsetLatLng, calcRocketDamage, fmtMMSS, fmtDuration, cardinal, escHtml,
} from "./utils.js?v=9.0";
import {
  unlockAudio, playGunshot, playTone, playReloadStage, isBuiltInSuppressedWeapon, playBlastTinnitus,
} from "./audio.js?v=10.0";
import {
  readPartyInputs, buildPartyKey, validatePartyJoin, applyPartyInviteFromUrl,
  isAllyPlayer, getOnlineAllies, initPartyUi, renderPartyModal, updatePartyHud,
} from "./party.js?v=9.0";
import {
  initTacMap, openTacMap, closeTacMap, isTacMapOpen, showMapAlert, setDungeonMarkers, updateTacMap,
} from "./map.js?v=11.0";
import {
  refreshNearbyBuildings, getBuildingScanStatus, isPointInsideAnyBuilding,
} from "./buildings.js?v=11.0";
import {
  EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_LOOT_M, INTERACT_RANGE_EXTRACT_M, DUNGEON_MODES,
  SKIRMISH_DAILY_MAX, SKIRMISH_MAX_ROUNDS, startSkirmishRun, isSkirmishActive,
  ZOMBIE_DAILY_MAX, ZOMBIE_MAX_ROUNDS, startZombieHordeRun, isZombieHordeActive,
  FIXED_NEST_UNLOCK_KILLS, RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL, NEST_PHASE_META,
  DUNGEON_DOWN_WAIT_MS, DUNGEON_DOWN_MOVE_EXIT_M,
  checkPartyPersonalCooldown, getPersonalCooldownKey,
  getCurrentRandomZombieZone, getZombieZoneDoc, recordZombieZoneKill, recordFixedNestHit,
  checkDungeonFailCondition, getReviveSyringeCandidates,
  initDungeon, getDungeonStats, getTestSiteVariant, setTestSiteVariant, setTestSiteEnabled,
  clearTestSiteCooldown, refreshNearbyParkSites, spawnAirdropNow, removeActiveAirdrop,
  stepAirdropSpawner, getAllDungeonSites, getSiteById, getNextRotationMs, getSiteVariant,
  getRequiredKeyMeta, getSiteStatus, canJoinActiveSlot, tryClaimSiteSlot,
  releaseSiteSlot, attachDungeonSlotListener, detachDungeonSlotListener,
  buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs, rescaleMobsForTeamCount,
  recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  rollRandomDropItems, getModeReward, grantRandomCraftParts, grantExtractionMobKillDrop,
  damageArmoredVehicle, stepV9Scene, openLootCrate,
  clearV9Scene, getV9SceneEntities, getDistanceToLargeParkBoundary,
  getExtractionCycleInfo, getActiveExtractionPoint,
  isNpcSafeModeActive, hasActiveTestVehicle,
  getActiveMissionTracker, abandonActiveMission,
} from "./dungeon.js?v=11.0";
import {
  initCustomRoom, openCustomRoomModal, joinCustomRoom, leaveCustomRoom,
  stepCustomRoom, recordCustomRoomKill, parseCustomRoomInviteFromUrl,
  isCustomRoomActive, isCustomRoomPlaying, isCustomRoomNoExplosives,
  isCustomRoomItemBanned, isCustomRoomWeaponBanned, enforceCustomRoomLegalLoadout,
  isSameCustomRoomPlane, isCustomRoomAlly,
} from "./custom_room.js?v=11.0";
import {
  initMissionsUi, openMissionsModal, ensureMissionsState,
  recordMissionProgress, updateMissionBadgeDom, getMedalMeta, computeMedalPerks,
} from "./missions.js?v=11.0";
import {
  MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, AD_REVIVE_DAILY_MAX,
  PVP_DAILY_POINTS_CAP, REVIVE_SYRINGE_COOLDOWN_MS, REVIVE_SYRINGE_QUOTA_MAX,
  isNoDropHonorItem, refundLegacyReviveTickets, refillReviveSyringeFromBag,
  normalizeQuickSupplies, normalizeInv, ensureDailyReset,
  getActiveAdrenaline, getLootBagSummary, claimStarterCoins,
  initShopUi, openShopModal, renderShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
  useSupplyItem, attachExchangeListeners, detachExchangeListeners,
} from "./shop.js?v=11.0";
import {
  FOV_H_DEG, FOV_H_LANDSCAPE_DEG, CQB_CLOSE_RANGE_M,
  getEffectiveBallisticAim, calcPitchThrowDist, getLauncherRangeMeta,
  calcPitchLauncherDist, calcImpactScatterRadiusM,
  getCrosshairCenter, calcEffectiveSpreadDeg, getMinSpreadPx, calcBulletDropPx,
  getProjectedTargets, drawRadar, renderArFrame,
} from "./renderer.js?v=11.0";
import { setVrRenderOptions } from "./scene3d.js?v=10.0";
import {
  initGamepad, stepGamepad, getGamepadStatus, resetSplitAim, triggerGamepadRumble,
} from "./gamepad.js?v=10.5.1";
import { getWeaponMuzzlePos, triggerWeaponFireFx } from "./weapons_fx.js?v=10.5.5";
import { APPEARANCE_OPTIONS, DEFAULT_APPEARANCE } from "./sprites.js?v=10.0";
import {
  initTutorial, clearTutorialHighlight, startTutorial, finishTutorial, advanceTutorialIf,
} from "./tutorial.js?v=9.0";
import {
  initBagUi, openBagModal, renderBagView, setActiveBagCat, ensureQuickSupplies, ensureApparelState,
} from "./bag_ui.js?v=10.5";
import {
  initArmoryUi, renderArmoryModal, renderWorkbenchWeapons, renderWorkbenchAttachments,
} from "./armory_ui.js?v=10.5";
import {
  applyI18nToDom, t, getContinentLabel,
} from "./i18n.js?v=11.0";
import {
  calcGeoCell, getNeighborGeoCells, resolveGeoRegion, getCountryFlag, guessContinentByCoords,
} from "./geo_region.js?v=11.0";
import {
  initFunnelAnalytics, renderWebViewWarningBanner, trackFunnelStep, flushFunnelQueue,
} from "./analytics.js?v=11.0";

import {
  FIREBASE_CONFIG, ACTIVE_WINDOW_MS, CLOCK_SKEW_GRACE_MS, FORCE_PROTECT_MS,
  HP_REGEN_DELAY_MS, HP_REGEN_PER_SEC, MEDKIT_PICKUP_M, MEDKIT_HEAL, MAX_HP,
  PVP_GUN_DMG_MULT, MAX_ARMOR_HP, RIOT_MAX_HP, RIOT_BROKEN_CD_MS, ROCKET_BLAST_M,
  FRAG_BLAST_M, THROW_MAX_M, THROW_FUSE_MS, FLASH_RADIUS_M, FLASH_BLIND_MS,
  SMOKE_RADIUS_M, SMOKE_DURATION_MS, PUMP_SHELL_RELOAD_MS, GL_SHELL_RELOAD_MS,
  STASH_COMBAT_LOCK_MS, SHIELD_HIT_LOCK_MS, SHIELD_KILL_LOCK_MS, STASH_MAX_WEIGHT,
  STASH_MAX_SLOTS, VEHICLE_SHIELD_MIN_KMH, TELEPORT_VIOLATION_KMH, MAX_AC_VIOLATIONS,
  RESPAWN_MS, DEVICE_LOCK_MS,
  DEVICE_LOCK_KEY, LEFT_HAND_KEY, SWAP_RADIALS_KEY, COVER_DETECT_KEY, HAPTIC_KEY,
  LANG_KEY, COMPASS_OFFSET_KEY, GUEST_UID_KEY, VR_IPD_KEY, AIM_SPLIT_KEY,
  AIM_STICK_KEY, AIM_SENS_KEY, GP_VIB_KEY, INDOOR_MATCH_KEY, KILL_TAUNT_KEY,
  KILL_TAUNT_STICKERS, HELMET_TIERS, DEFAULT_WEAPONS, WEAPON_CATALOG,
  WEAPON_MAP, STARTER_LOADOUT_IDS,
  getTauntStickerMeta, isHeavyWeapon, isLauncherWeapon, isPumpShotgun,
  isShellByShellWeapon, isAttachmentAllowedForWeapon, sanitizeForFirestore,
  state, nowMs, canUseIronSight, getComputedWeaponStats, getSlotWeapon,
  getCurrentWeapon, isWeaponOwned, isModOwned, clampAllSlotAmmo, clearReloadState,
  createVitalsSnapshot, applyVitalsSnapshot, ensureCraftPartsObj,
  migrateLegacyPartsToDetailed, ensureTierBlueprints, getWeaponCraftRecipe,
  getAttachmentCraftRecipe, getCraftPartName, findAvailableBlueprint,
  makeCodenameDocId, makeIntegritySig,
} from "./state.js?v=10.5.3";
import {
  initVisionAi, setCoverUserDisabled, resetCoverSampleState, syncAiModeUi, setAiVisionMode,
  setSpaceFloor, adjustSpaceFloor, manualAdjustSpaceFloor, setSpaceFloorBounds, formatFloorLabel,
  detectEnvironmentSuggestion,
  startSpaceScan360, stepSpaceScan360, stopSpaceScan360, getSpaceScanState,
  applyAutoEnvMode, stepDynamicEnvCheck,
  stepPersonAiDetection, captureSelfClothingFeature, sampleCoverCamera,
  startClothingScanPreview, stopClothingScanPreview, toggleClothingScanCamera,
  captureSelfAccessorySwatch, clearSelfAccessoryFeature, setAccessoryScanZone,
} from "./vision_ai.js?v=11.0";
import {
  initSensors, hasCameraStream, getCameraMeta, refreshGroundElevation, applyOrientationMode,
  runGpsMockCheck, startGpsWatch, startCamera, stopCamera, switchCameraForVr,
  switchCameraFacing, restoreBattleCamera,
  requestIosSensorPermissionsSync, startOrientationSensors,
} from "./sensors.js?v=10.5.3";
import {
  initDevTools, restoreTestVehicleSnapshot, restoreTestVehicleSession,
  captureTestRoadSnapshot, restoreTestRoadSnapshot, exitDevTestMode,
  setupChenTesterPanel,
} from "./dev_tools.js?v=11.0";

// ── V11 新增常數（不刪減 state.js 既有匯入，就地覆蓋規則值） ──
const PVP_MANUAL_RESPAWN_MS = 10 * 1000;
const CUSTOM_ROOM_RESPAWN_MS = 5 * 1000;
const GRENADE_POST_LAND_FUSE_MS = 2000;
const BLAST_BASE_SEC = 2.5;
const GUEST_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;
const VR_HUD_POS_KEY = "ar_vr_hud_pos_v11";
const VR_WIDE_CAM_KEY = "ar_vr_wide_cam_v11";
const RAPID_HAPTIC_TYPES = new Set(["pistol", "smg", "ar", "lmg", "br", "dmr", "shotgun", "sniper"]);
void THROW_FUSE_MS;
void RESPAWN_MS;
void isCustomRoomNoExplosives;

let acLedger = null;
let acLoadingCloud = false;
let pendingCqbInvite = false;
let pendingCustomRoomCode = "";
let pendingCustomRoomPass = "";

let db = null, auth = null, fb = null;
let unsubPlayers = null, unsubSelfSession = null, unsubHitEvents = null;
let handledHitIds = new Set();
let lastFrameMs = 0, lastSyncMs = 0, lastFastSyncMs = 0, lastEnemyPruneMs = 0, lastBldgCheckMs = 0;
let lastGeoCheckMs = 0, lastCountryFetchMs = 0, lastPortalSummaryMs = 0, activeGeoCell = "";
let currentRankScope = "global";
const rankCache = new Map();
let selectedDungeonSite = null, adTimerId = null, adState = null;

// ── V11 360° 周邊環境掃描、快速戰鬥、效能節流與 VR 右眼鏡像狀態 ──
let pendingScanLaunch = null;
let scanQuickBattleMode = "skirmish"; // "skirmish" | "zombie"
let scanFloorVal = 1;
let scanMaxFloorVal = 1;
let scanMinBasementVal = 0;
let lastScanUiMs = 0;
let lastRadarDrawMs = 0;
let lastRadarHeading = -999;
let lastRadarLat = 0;
let lastRadarLng = 0;
let lastHapticMs = 0;
let idleInspectCooldownUntil = 0;
let lastVrMirrorMs = 0;
let lastVrHudHtml = "";
let lastVrModalSig = "";
let lastPvpFloorCheckMs = 0;
let lastNestShieldToastMs = 0;
let lastGodBlockSfxMs = 0;
let lastMobGunSfxMs = 0;
let hudDirty = false;
let lastHudDomMs = 0;
let cachedBagSum = null;
let cachedBagSumMs = 0;

if (typeof state.stashCoins !== "number") state.stashCoins = 0;
if (typeof state.manualRevivePending !== "boolean") state.manualRevivePending = false;
if (typeof state.reviveSyringeCdUntil !== "number") state.reviveSyringeCdUntil = 0;
if (typeof state.vrPreferWideCam !== "boolean") {
  try { state.vrPreferWideCam = localStorage.getItem(VR_WIDE_CAM_KEY) !== "0"; } catch (_) { state.vrPreferWideCam = true; }
}
if (typeof state.vrHudDragMode !== "boolean") state.vrHudDragMode = false;

const isSelfInRandomZombie = () => Boolean(state.inDungeon && state.dungeon?.modeId === "random_zombie");
const getEffectiveRiotMaxHp = () => Math.round(RIOT_MAX_HP * (1 + Math.max(0, Number(state.medalPerks?.riotMaxHpBonus || 0))));
const getSelfFloor = () => (state.aiMode === "indoor" ? Math.round(Number(state.floor || 1)) : 1);

function getCachedBagSummary(now = nowMs(), force = false) {
  if (!force && cachedBagSum && (now - cachedBagSumMs) < 320) return cachedBagSum;
  cachedBagSum = getLootBagSummary(state);
  cachedBagSumMs = now;
  return cachedBagSum;
}

function requestHudUpdate() {
  hudDirty = true;
}

function getActiveFovHNow() {
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const viewW = state.vrMode ? cw * 0.5 : cw;
  return state.vrMode ? 62 : (viewW > ch ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
}

// ── 爆炸核心高傷＋外圈快速衰減傷害公式 ──
function calcShapedBlastDamage(distM, blastR, maxDmg, minDmg) {
  if (distM > blastR) return 0;
  const coreR = Math.min(2.5, blastR * 0.25);
  if (distM <= coreR) return Math.round(maxDmg);
  const t = clamp((distM - coreR) / Math.max(0.1, blastR - coreR), 0, 1);
  return Math.max(1, Math.round(minDmg + (maxDmg - minDmg) * Math.pow(1 - t, 1.7)));
}

// ── 雙向隔牆／室內外／跨樓層阻擋檢查 ──
function isWallBlockedBetweenCoords(fromLat, fromLng, toLat, toLng, fromIndoor, toIndoor, fromFloor = null, toFloor = null) {
  if (Boolean(fromIndoor) !== Boolean(toIndoor)) return true;
  if (fromIndoor && toIndoor && fromFloor != null && toFloor != null) {
    if (Math.round(Number(fromFloor)) !== Math.round(Number(toFloor))) return true;
  }
  if (!Number.isFinite(fromLat) || !Number.isFinite(fromLng) || !Number.isFinite(toLat) || !Number.isFinite(toLng)) return false;
  const d = distMeters(fromLat, fromLng, toLat, toLng);
  if (d < 2.5) return false;
  if (!fromIndoor && !toIndoor) {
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

// ── 防篡改帳本與異常回滾（納入倉庫遊戲幣） ──
function captureAcLedger() {
  const partsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const invSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  acLedger = {
    coins: Math.max(0, Math.floor(Number(state.coins || 0))),
    stashCoins: Math.max(0, Math.floor(Number(state.stashCoins || 0))),
    points: Math.max(0, Math.floor(Number(state.points || 0))),
    techStones: Math.max(0, Math.floor(Number(state.techStones || 0))),
    revives: Math.max(0, Math.floor(Number(state.revives || 0))),
    partsSum, invSum,
    craftPartsCopy: { ...(state.craftParts || {}) }, invCopy: { ...(state.inv || {}) },
  };
}

function recordAntiCheatViolation(reason) {
  state.acViolations += 1;
  showToast(`🚨 防作弊警告 (${state.acViolations}/${MAX_AC_VIOLATIONS})：${reason}`, 3200);
  updateHudDom();
  if (state.acViolations >= MAX_AC_VIOLATIONS) {
    forceKickDuplicateSession(`防作弊系統：${reason}（違規達 ${MAX_AC_VIOLATIONS} 次，已強制踢出）`);
  }
}

function verifyAntiTamperIntegrity() {
  if (!state.inGame || acLoadingCloud || state.devTestMode || !acLedger) return;
  const curCoins = Number(state.coins || 0), curStashCoins = Number(state.stashCoins || 0);
  const curPts = Number(state.points || 0);
  const curStones = Number(state.techStones || 0), curRevives = Number(state.revives || 0);
  const curPartsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const curInvSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);

  const badNum = !Number.isFinite(curCoins) || !Number.isFinite(curStashCoins) || !Number.isFinite(curPts)
    || curCoins < 0 || curStashCoins < 0 || curPts < 0;
  const totalCoinDelta = (curCoins + curStashCoins) - (acLedger.coins + acLedger.stashCoins);
  if (badNum || totalCoinDelta > 12000 || curPts - acLedger.points > 3500 || curStones - acLedger.techStones > 15
      || curRevives - acLedger.revives > 10 || curPartsSum - acLedger.partsSum > 45 || curInvSum - acLedger.invSum > 45) {
    state.coins = acLedger.coins; state.stashCoins = acLedger.stashCoins; state.points = acLedger.points;
    state.techStones = acLedger.techStones; state.revives = acLedger.revives;
    state.craftParts = { ...acLedger.craftPartsCopy }; state.inv = { ...acLedger.invCopy };
    recordAntiCheatViolation("偵測異常數值覆寫，已強制回滾");
    return;
  }
  captureAcLedger();
}

// ── VR 雙眼透視、廣角切鏡、雙眼 HUD 拖曳定位與右眼同步鏡像引擎（100ms 節流降載） ──
function stripCloneIds(node) {
  if (!node) return node;
  if (node.removeAttribute) node.removeAttribute("id");
  node.querySelectorAll?.("[id]").forEach((el) => el.removeAttribute("id"));
  return node;
}

function hideVrRightEyeMirrors() {
  const hudM = $("vr-right-hud-mirror");
  const modM = $("vr-right-modal-mirror");
  if (hudM) { hudM.classList.add("hidden"); hudM.innerHTML = ""; }
  if (modM) { modM.classList.add("hidden"); modM.innerHTML = ""; }
  lastVrHudHtml = "";
  lastVrModalSig = "";
}

function syncVrRightEyeMirrors(now = nowMs(), force = false) {
  if (!state.vrMode || !state.inGame) {
    if (lastVrHudHtml || lastVrModalSig) hideVrRightEyeMirrors();
    return;
  }
  if (!force && now - lastVrMirrorMs < 100) return;
  lastVrMirrorMs = now;

  const hudMirror = $("vr-right-hud-mirror");
  const srcCluster = $("hud-left-cluster");
  const srcToast = $("toast-box");
  if (hudMirror && srcCluster) {
    hudMirror.classList.remove("hidden");
    const toastHtml = srcToast ? srcToast.innerHTML : "";
    const curHudHtml = `${srcCluster.innerHTML}__T__${toastHtml}`;
    if (curHudHtml !== lastVrHudHtml) {
      lastVrHudHtml = curHudHtml;
      const cloned = stripCloneIds(srcCluster.cloneNode(true));
      hudMirror.innerHTML = "";
      hudMirror.appendChild(cloned);
      if (toastHtml) {
        const toastClone = document.createElement("div");
        toastClone.className = "vr-right-toast-clone";
        toastClone.innerHTML = toastHtml;
        hudMirror.appendChild(toastClone);
      }
    }
    const srcRadar = $("radar-canvas");
    const dstRadar = hudMirror.querySelector(".radar-wrap canvas");
    if (srcRadar && dstRadar && srcRadar.width > 0 && srcRadar.height > 0) {
      if (dstRadar.width !== srcRadar.width || dstRadar.height !== srcRadar.height) {
        dstRadar.width = srcRadar.width;
        dstRadar.height = srcRadar.height;
      }
      const dCtx = dstRadar.getContext("2d");
      if (dCtx) {
        dCtx.clearRect(0, 0, dstRadar.width, dstRadar.height);
        dCtx.drawImage(srcRadar, 0, 0);
      }
    }
  }

  const modMirror = $("vr-right-modal-mirror");
  if (!modMirror) return;

  let activeNode = null;
  let bgMode = "modal";
  const gpWheel = $("gp-wheel-overlay");
  const gpBar = $("gp-hud-bar");
  const wipeEl = $("dg-wipe-overlay");
  const deathEl = $("death-overlay");
  const npcEl = $("npc-dialog-box");
  const mapEl = $("map-overlay");
  const bd = $("modal-backdrop");

  if (gpWheel && !gpWheel.classList.contains("hidden")) {
    activeNode = gpWheel.querySelector(".gp-wheel-ring");
    bgMode = "wheel";
  } else if (gpBar && !gpBar.classList.contains("hidden")) {
    activeNode = gpBar;
    bgMode = "clear";
  } else if (wipeEl && !wipeEl.classList.contains("hidden")) {
    activeNode = wipeEl.querySelector(".death-card");
    bgMode = "modal";
  } else if (deathEl && !deathEl.classList.contains("hidden")) {
    activeNode = deathEl.querySelector(".death-card");
    bgMode = "modal";
  } else if (npcEl && !npcEl.classList.contains("hidden")) {
    activeNode = npcEl;
    bgMode = "clear";
  } else if (mapEl && !mapEl.classList.contains("hidden")) {
    activeNode = mapEl;
    bgMode = "clear";
  } else if (bd && !bd.classList.contains("hidden")) {
    activeNode = bd.querySelector(".modal:not(.hidden)");
    bgMode = "modal";
  }

  if (!activeNode) {
    if (lastVrModalSig) {
      modMirror.classList.add("hidden");
      modMirror.innerHTML = "";
      lastVrModalSig = "";
    }
    return;
  }

  modMirror.classList.remove("hidden");
  modMirror.classList.toggle("is-transparent-bg", bgMode === "wheel");
  modMirror.classList.toggle("is-clear-bg", bgMode === "clear");

  const srcBodies = Array.from(activeNode.querySelectorAll(".modal-body:not(.hidden)"));
  const scrollSig = srcBodies.map((b) => Math.round(b.scrollTop)).join(",");
  const srcSelects = Array.from(activeNode.querySelectorAll("select"));
  const srcInputs = Array.from(activeNode.querySelectorAll("input"));
  const formSig = srcSelects.map((s) => s.selectedIndex).join(",")
    + "|" + srcInputs.map((ip) => (ip.type === "checkbox" ? (ip.checked ? "1" : "0") : ip.value)).join(",");
  const htmlSig = `${bgMode}|${activeNode.id || activeNode.className}|${scrollSig}|${formSig}|${activeNode.innerHTML}`;

  if (htmlSig !== lastVrModalSig) {
    lastVrModalSig = htmlSig;
    const cloned = stripCloneIds(activeNode.cloneNode(true));
    modMirror.innerHTML = "";
    modMirror.appendChild(cloned);

    const dstBodies = Array.from(cloned.querySelectorAll(".modal-body:not(.hidden)"));
    for (let i = 0; i < Math.min(srcBodies.length, dstBodies.length); i++) {
      dstBodies[i].scrollTop = srcBodies[i].scrollTop;
    }

    const dstSelects = cloned.querySelectorAll("select");
    for (let i = 0; i < Math.min(srcSelects.length, dstSelects.length); i++) {
      dstSelects[i].selectedIndex = srcSelects[i].selectedIndex;
    }
    const dstInputs = cloned.querySelectorAll("input");
    for (let i = 0; i < Math.min(srcInputs.length, dstInputs.length); i++) {
      if (srcInputs[i].type === "checkbox") dstInputs[i].checked = srcInputs[i].checked;
      else dstInputs[i].value = srcInputs[i].value;
    }
  }

  const srcCanvases = activeNode.querySelectorAll("canvas");
  const dstCanvases = modMirror.querySelectorAll("canvas");
  for (let i = 0; i < Math.min(srcCanvases.length, dstCanvases.length); i++) {
    const sc = srcCanvases[i], dc = dstCanvases[i];
    if (sc.width > 0 && sc.height > 0) {
      if (dc.width !== sc.width || dc.height !== sc.height) {
        dc.width = sc.width;
        dc.height = sc.height;
      }
      const dcCtx = dc.getContext("2d");
      if (dcCtx) {
        dcCtx.clearRect(0, 0, dc.width, dc.height);
        dcCtx.drawImage(sc, 0, 0);
      }
    }
  }
}

function applySavedVrHudPosition() {
  try {
    const raw = localStorage.getItem(VR_HUD_POS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      document.documentElement.style.setProperty("--vr-hud-x", `${p.x}px`);
      document.documentElement.style.setProperty("--vr-hud-y", `${p.y}px`);
    }
  } catch (_) {}
}

function setVrHudDragMode(enabled) {
  state.vrHudDragMode = Boolean(enabled && state.vrMode);
  document.body.classList.toggle("vr-hud-dragging", state.vrHudDragMode);
  $("vr-hud-drag-bar")?.classList.toggle("hidden", !state.vrHudDragMode);
  if (state.vrHudDragMode) {
    closeAllModals();
    showToast("✋ 請直接拖曳調整 HUD 位置（左右眼同步），完成後點「完成」", 2400);
  }
}

function resetVrHudPosition() {
  document.documentElement.style.setProperty("--vr-hud-x", "0px");
  document.documentElement.style.setProperty("--vr-hud-y", "0px");
  try { localStorage.removeItem(VR_HUD_POS_KEY); } catch (_) {}
  showToast("↺ VR 雙眼 HUD 位置已重置", 1500);
}

function bindVrHudDragging() {
  const cluster = $("hud-left-cluster");
  if (!cluster) return;
  let dragging = false, startX = 0, startY = 0, baseX = 0, baseY = 0;

  cluster.addEventListener("pointerdown", (e) => {
    if (!state.vrMode || !state.vrHudDragMode) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const cs = getComputedStyle(document.documentElement);
    baseX = parseFloat(cs.getPropertyValue("--vr-hud-x")) || 0;
    baseY = parseFloat(cs.getPropertyValue("--vr-hud-y")) || 0;
    try { cluster.setPointerCapture(e.pointerId); } catch (_) {}
  });
  cluster.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const maxX = Math.max(40, window.innerWidth * 0.18);
    const maxY = Math.max(60, window.innerHeight * 0.45);
    const nx = clamp(Math.round(baseX + (e.clientX - startX)), -36, maxX);
    const ny = clamp(Math.round(baseY + (e.clientY - startY)), -36, maxY);
    document.documentElement.style.setProperty("--vr-hud-x", `${nx}px`);
    document.documentElement.style.setProperty("--vr-hud-y", `${ny}px`);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    const cs = getComputedStyle(document.documentElement);
    const x = parseFloat(cs.getPropertyValue("--vr-hud-x")) || 0;
    const y = parseFloat(cs.getPropertyValue("--vr-hud-y")) || 0;
    try { localStorage.setItem(VR_HUD_POS_KEY, JSON.stringify({ x, y })); } catch (_) {}
  };
  cluster.addEventListener("pointerup", endDrag);
  cluster.addEventListener("pointercancel", endDrag);
}

async function setVrMode(enabled, userTriggered = false) {
  const onFlag = Boolean(enabled);
  state.vrMode = onFlag;
  document.body.classList.toggle("vr-mode", onFlag);
  $("btn-vr-exit")?.classList.toggle("hidden", !onFlag);
  if (!onFlag) {
    setVrHudDragMode(false);
    hideVrRightEyeMirrors();
  }
  if ($("chk-vr-mode")) $("chk-vr-mode").checked = onFlag;
  setVrRenderOptions({ enabled: onFlag, ipdMm: state.vrIpdMm });

  if (state.inGame) {
    switchCameraForVr(onFlag, state.vrPreferWideCam !== false).catch(() => {});
  }

  if (onFlag) {
    applySavedVrHudPosition();
    closeAllModals();
    closeTacMap();
    if (userTriggered) {
      const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
      if (reqFs && !document.fullscreenElement) {
        try { await reqFs.call(document.documentElement); } catch (_) {}
      }
      try { await screen.orientation?.lock?.("landscape"); } catch (_) {}
      showToast("🥽 VR 雙眼安全區鏡像已啟動（點右上角退出按鈕即可離開 VR）", 3000);
    }
    syncVrRightEyeMirrors(nowMs(), true);
  } else if (userTriggered) {
    try { screen.orientation?.unlock?.(); } catch (_) {}
    showToast("📱 已退出 VR 雙眼透視模式", 1600);
  }
  updateHudDom();
}

// ── 倉庫遊戲幣保險箱（存入／取出／全存；死亡不掉落） ──
function updateStashCoinBankUi() {
  if ($("stash-wallet-coins")) $("stash-wallet-coins").textContent = state.devTestMode ? "∞" : String(Math.max(0, Math.floor(state.coins || 0)));
  if ($("stash-bank-coins")) $("stash-bank-coins").textContent = String(Math.max(0, Math.floor(state.stashCoins || 0)));
}

function isStashBankLocked(now = nowMs()) {
  if (state.inDungeon || isCustomRoomActive(state)) { showToast("🚫 副本、突圍與對戰房進行中禁止存取倉庫遊戲幣", 1800); return true; }
  if (now < (state.stashCombatLockUntil || 0)) {
    showToast(`🔒 倉庫受擊鎖定中（剩 ${fmtMMSS(state.stashCombatLockUntil - now)}）`, 1800);
    return true;
  }
  return false;
}

function depositStashCoins(all = false) {
  if (isStashBankLocked()) return;
  const wallet = Math.max(0, Math.floor(Number(state.coins || 0)));
  const raw = Math.floor(Number($("input-stash-coins")?.value || 0));
  const amt = all ? wallet : raw;
  if (amt <= 0) { showToast("⚠️ 請輸入有效的存入金額", 1400); return; }
  if (!state.devTestMode && amt > wallet) { showToast("🪙 身上遊戲幣不足", 1400); return; }
  if (!state.devTestMode) state.coins = wallet - amt;
  state.stashCoins = Math.max(0, Math.floor(Number(state.stashCoins || 0))) + amt;
  if ($("input-stash-coins")) $("input-stash-coins").value = "";
  captureAcLedger();
  playTone("hit");
  showToast(`🏦 已存入 ${amt} 遊戲幣至倉庫（倉庫餘額 ${state.stashCoins}）`, 1800);
  updateStashCoinBankUi(); updateHudDom(); syncSelf(true);
}

function withdrawStashCoins() {
  if (isStashBankLocked()) return;
  const bank = Math.max(0, Math.floor(Number(state.stashCoins || 0)));
  const amt = Math.floor(Number($("input-stash-coins")?.value || 0));
  if (amt <= 0) { showToast("⚠️ 請輸入有效的領出金額", 1400); return; }
  if (amt > bank) { showToast("🏦 倉庫遊戲幣餘額不足", 1400); return; }
  state.stashCoins = bank - amt;
  if (!state.devTestMode) state.coins = Math.max(0, Math.floor(Number(state.coins || 0))) + amt;
  if ($("input-stash-coins")) $("input-stash-coins").value = "";
  captureAcLedger();
  playTone("hit");
  showToast(`🪙 已從倉庫領出 ${amt} 遊戲幣（倉庫餘額 ${state.stashCoins}）`, 1800);
  updateStashCoinBankUi(); updateHudDom(); syncSelf(true);
}

// ── PvP 死亡機率掉落（10%～30% 身上遊戲幣與包包物品；對戰房與榮譽幣物免掉落） ──
function applyPvpDeathDrop() {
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
    showToast(`💸 PvP 陣亡掉落：-${lostCoins} 遊戲幣、-${lostItems} 件包包物品（倉庫與榮譽幣物免掉落）`, 3200);
  }
  return { lostCoins, lostItems };
}

// ── 副本內「復活針」救援彈窗（所有副本皆可對任意倒地玩家施打；無距離限制；3 分鐘冷卻） ──
function openReviveSyringeModal() {
  const now = nowMs();
  if (!state.inDungeon) { showToast("🚫 復活針僅限副本內使用", 1600); return; }
  const cdLeft = (state.reviveSyringeCdUntil || 0) - now;
  if (cdLeft > 0) { showToast(`⏳ 復活針冷卻中（剩 ${fmtMMSS(cdLeft)}）`, 1600); return; }

  const qs = ensureQuickSupplies(state);
  if (!state.devTestMode && Number(qs.reviveSyringe || 0) <= 0) {
    const moved = refillReviveSyringeFromBag(state, REVIVE_SYRINGE_QUOTA_MAX);
    if (moved <= 0) {
      showToast("🩺 配額與包包皆無復活針，請至積分商店購買", 1800);
      return;
    }
  }

  const listEl = $("revive-syringe-list");
  const statusEl = $("revive-syringe-status");
  const candidates = getReviveSyringeCandidates(state, now);
  if (statusEl) {
    statusEl.textContent = `🩺 全副本通用：可救援任意倒地玩家（不限同隊 · 無距離限制 · 配額剩 ${state.devTestMode ? "∞" : qs.reviveSyringe} 支）`;
  }
  if (listEl) {
    if (candidates.length === 0) {
      listEl.innerHTML = `<div class="muted center-note" style="padding:14px 0;">目前副本內沒有可救援的倒地玩家。</div>`;
    } else {
      listEl.innerHTML = candidates.map((c) => `
        <div class="party-member-card">
          <div class="pm-left">
            <span class="pm-name">${c.isAlly ? "👥 隊友" : "🩺 玩家"} · ${escHtml(c.codename)}</span>
            <span class="pm-sub">樓層 ${formatFloorLabel(c.floor)} · 無距離限制</span>
          </div>
          <button type="button" class="btn-mini gold js-syringe-target" data-uid="${escHtml(c.uid)}" data-name="${escHtml(c.codename)}">💉 救援</button>
        </div>`).join("");
      listEl.querySelectorAll(".js-syringe-target").forEach((btn) => {
        btn.addEventListener("click", () => executeReviveSyringe(btn.dataset.uid, btn.dataset.name));
      });
    }
  }
  openModal("modal-revive-syringe");
}

async function executeReviveSyringe(targetUid, targetName = "玩家") {
  const now = nowMs();
  if (!state.inDungeon || !targetUid) return;
  const qs = ensureQuickSupplies(state);
  if (!state.devTestMode) {
    if (Number(qs.reviveSyringe || 0) <= 0) {
      if (refillReviveSyringeFromBag(state, REVIVE_SYRINGE_QUOTA_MAX) <= 0) {
        showToast("🩺 復活針不足", 1500);
        return;
      }
    }
    qs.reviveSyringe = Math.max(0, Number(qs.reviveSyringe || 0) - 1);
  }
  state.reviveSyringeCdUntil = now + REVIVE_SYRINGE_COOLDOWN_MS;
  state.itemCdUntil.reviveSyringe = state.reviveSyringeCdUntil;
  closeAllModals();

  if (db && fb?.addDoc && fb?.collection) {
    try {
      await fb.addDoc(fb.collection(db, "hit_events"), {
        eventType: "syringe_revive",
        fromUid: state.uid,
        fromName: state.codename,
        toUid: targetUid,
        ts: now,
      });
    } catch (_) {}
  }
  playTone("loot");
  showToast(`💉 已對「${targetName}」施打復活針！（冷卻 3 分鐘）`, 2200);
  renderSupplyStrip(); updateHudDom(); syncSelf(true);
}

// ── 貓 Meme GIF 擊殺嘲諷設定與陣亡展示（附擊殺者配戴勳章） ──
function renderTauntSettingsUi() {
  const grid = $("taunt-sticker-grid");
  const inp = $("input-taunt-text");
  if (inp && inp !== document.activeElement) inp.value = state.killTaunt?.text || "太輕鬆了";
  if (!grid) return;
  const curId = state.killTaunt?.stickerId || KILL_TAUNT_STICKERS[0].id;
  grid.innerHTML = KILL_TAUNT_STICKERS.map((s) => `
    <button type="button" class="taunt-sticker-btn ${s.id === curId ? "active" : ""}" data-sticker-id="${s.id}" data-default-txt="${escHtml(s.label)}">
      <img src="${escHtml(s.gif)}" alt="${escHtml(s.name)}" loading="lazy" style="width:38px;height:38px;object-fit:cover;border-radius:6px;display:block;margin:0 auto 2px;" onerror="this.outerHTML='<span style=&quot;font-size:24px;&quot;>${s.icon}</span>'" />
      <span>${escHtml(s.name)}</span>
    </button>`).join("");
}

function showDeathTauntCard(tauntInfo) {
  const card = $("death-taunt-card");
  if (!card) return;
  if (!tauntInfo) { card.classList.add("hidden"); return; }
  const stMeta = getTauntStickerMeta(tauntInfo.stickerId);
  const stickerEl = $("death-taunt-sticker");
  if (stickerEl) {
    stickerEl.innerHTML = stMeta.gif
      ? `<img src="${escHtml(stMeta.gif)}" alt="${escHtml(stMeta.name || "")}" style="width:62px;height:62px;object-fit:cover;border-radius:8px;display:block;" onerror="this.outerHTML='${stMeta.icon}'" />`
      : stMeta.icon;
  }
  const medalEl = $("death-taunt-medal");
  if (medalEl) {
    const mMeta = tauntInfo.medalId ? getMedalMeta(tauntInfo.medalId) : null;
    if (mMeta) {
      medalEl.textContent = `${mMeta.icon} ${mMeta.name}`;
      medalEl.style.color = mMeta.color || "#fde047";
      medalEl.classList.remove("hidden");
    } else {
      medalEl.textContent = "";
      medalEl.classList.add("hidden");
    }
  }
  if ($("death-taunt-killer")) {
    $("death-taunt-killer").textContent = `${tauntInfo.killerName || "敵方特勤"}${tauntInfo.weaponName ? ` · ${tauntInfo.weaponName}` : ""}`;
  }
  if ($("death-taunt-text")) $("death-taunt-text").textContent = String(tauntInfo.text || stMeta.label).slice(0, 16);
  card.classList.remove("hidden");
}

function isWeaponSilencedNow(w) {
  if (!w) return false;
  if (isBuiltInSuppressedWeapon(w.id)) return true;
  const m = String(state.equippedMods?.[w.id]?.muzzle || "").toLowerCase();
  return Boolean(m && (m.includes("sup") || m.includes("sil")));
}

function getDungeonTeamCount(now = nowMs()) {
  if (!state.partyKey) return 1;
  return Math.max(1, getOnlineAllies(state, ACTIVE_WINDOW_MS, now).length + 1);
}

function isSameExtractionPlane(otherInExt, otherSiteId = "") {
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

const isSameIndoorCqbPlane = (otherInIndoor) => (state.aiMode === "indoor") === Boolean(otherInIndoor);

// ── 連發開火震動 90ms 節流，避免高射速連發觸發大量震動 IPC 導致微卡頓 ──
function triggerHaptic(type) {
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

function getWeaponEquipMs(w, isPostThrow = false) {
  const cat = w?.cat || "ar";
  let baseMs = 800;
  if (cat === "pistol") baseMs = 450;
  else if (cat === "smg" || cat === "shotgun") baseMs = 650;
  else if (isHeavyWeapon(w)) baseMs = 1100;
  return isPostThrow ? Math.round(baseMs * 0.5) : baseMs;
}

function startWeaponEquip(w, isPostThrow = false) {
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

function triggerSupplyAction(itemId) {
  const now = nowMs();
  if (itemId === "reviveSyringe") {
    useSupplyItem("reviveSyringe");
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
    updateHudDom();
  }
}

function applyLanguage(lang) {
  const code = applyI18nToDom(lang);
  state.lang = code;
  try { localStorage.setItem(LANG_KEY, code); } catch (_) {}
}

// ── 裝置鎖定、代號綁定與彈窗管理 ──
function readDeviceLoginLock() {
  try {
    const raw = localStorage.getItem(DEVICE_LOCK_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj.expiresAt !== "number" || nowMs() >= obj.expiresAt) { localStorage.removeItem(DEVICE_LOCK_KEY); return null; }
    return obj;
  } catch (_) { return null; }
}

function saveDeviceLoginLock(isGoogle, uid, codename) {
  try {
    localStorage.setItem(DEVICE_LOCK_KEY, JSON.stringify({
      loginType: isGoogle ? "google" : "guest", uid: String(uid || ""),
      codename: String(codename || ""), normName: makeCodenameDocId(codename), expiresAt: nowMs() + DEVICE_LOCK_MS,
    }));
  } catch (_) {}
}

function checkDeviceLoginLock(isGoogle, uid, codename) {
  const lock = readDeviceLoginLock();
  if (!lock) return { ok: true };
  const rem = fmtMMSS(lock.expiresAt - nowMs());
  const curType = isGoogle ? "google" : "guest";
  const lockTypeLabel = lock.loginType === "google" ? "Google 帳號" : "遊客";
  if (lock.loginType !== curType) return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：目前僅限以「${lockTypeLabel}」登入【${lock.codename}】，不可切換其他登入方式。` };
  if (isGoogle && lock.uid && uid && lock.uid !== uid) return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可切換其他 Google 帳號，請以原帳號【${lock.codename}】登入。` };
  if (lock.normName && lock.normName !== makeCodenameDocId(codename)) return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可更換代號，僅限以【${lock.codename}】登入。` };
  return { ok: true };
}

function refreshLobbyDeviceLockBanner() {
  const lock = readDeviceLoginLock();
  const errBox = $("boot-error-box"), input = $("input-codename");
  if (!lock) return;
  if (input && !input.value.trim()) input.value = lock.codename;
  if (errBox) {
    errBox.classList.remove("hidden");
    errBox.textContent = `🔒 同裝置 1 小時鎖定中（剩 ${fmtMMSS(lock.expiresAt - nowMs())}）：限以「${lock.loginType === "google" ? "Google 帳號" : "遊客"}」登入【${lock.codename}】`;
  }
}

async function verifyAndBindCodename(isGoogle, uid, codename) {
  if (isGoogle && state.boundCodename) {
    const boundId = makeCodenameDocId(state.boundCodename);
    const inputId = makeCodenameDocId(codename);
    const autoRestored = Boolean(boundId && inputId !== boundId);
    if ($("input-codename")) $("input-codename").value = state.boundCodename;
    return { ok: true, codename: state.boundCodename, autoRestored };
  }

  const docId = makeCodenameDocId(codename);
  if (!docId) return { ok: false, error: "請輸入有效的作戰代號" };
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) return { ok: true, codename, autoRestored: false };
  try {
    const nameRef = fb.doc(db, "codenames", docId);
    const snap = await fb.getDoc(nameRef);
    if (snap.exists()) {
      const data = snap.data() || {};
      if (!isGoogle) return { ok: false, error: `🚫 代號【${data.codename || codename}】已被 Google 帳號綁定，遊客無法使用！` };
      if (data.ownerUid && data.ownerUid !== uid) return { ok: false, error: `🚫 代號【${data.codename || codename}】已被其他 Google 帳號綁定，請更換其他代號！` };
      state.boundCodename = data.codename || codename;
      await fb.setDoc(fb.doc(db, "players", uid), { uid, boundCodename: state.boundCodename, isGoogle: true }, { merge: true }).catch(() => {});
      return { ok: true, codename: state.boundCodename, autoRestored: false };
    }
    if (isGoogle) {
      await fb.setDoc(nameRef, { ownerUid: uid, codename, normName: docId, isGoogle: true, boundAt: nowMs() });
      await fb.setDoc(fb.doc(db, "players", uid), { uid, boundCodename: codename, isGoogle: true }, { merge: true }).catch(() => {});
      state.boundCodename = codename;
    }
    return { ok: true, codename, autoRestored: false };
  } catch (err) {
    return { ok: false, error: `⚠️ 無法驗證代號綁定狀態（${err?.code || "連線異常"}），請稍後重試` };
  }
}

function showToast(msg, dur = 2000) {
  const box = $("toast-box");
  if (!box || !msg) return;
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => el.remove(), dur);
}

function showLobbyError(msg) {
  const errBox = $("boot-error-box");
  if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = msg; }
  showToast(msg, 3200);
}

function openModal(id) {
  const bd = $("modal-backdrop");
  if (!bd) return;
  const clothModal = $("modal-clothing-scan");
  if (id !== "modal-clothing-scan" && clothModal && !clothModal.classList.contains("hidden")) {
    stopClothingScanPreview(true);
  }
  bd.style.zIndex = "1200";
  bd.classList.remove("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.toggle("hidden", m.id !== id));
  if (id === "modal-bag") updateStashCoinBankUi();
  if (state.vrMode) syncVrRightEyeMirrors(nowMs(), true);
}

function closeAllModals() {
  if (getSpaceScanState().active) {
    stopSpaceScan360(false);
    pendingScanLaunch = null;
  }
  const clothModal = $("modal-clothing-scan");
  if (clothModal && !clothModal.classList.contains("hidden")) {
    stopClothingScanPreview(true);
  }
  const bd = $("modal-backdrop");
  if (!bd) return;
  bd.classList.add("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
  if (state.vrMode) syncVrRightEyeMirrors(nowMs(), true);
}

function isAnyModalOpen() {
  const bd = $("modal-backdrop");
  const npcBox = $("npc-dialog-box");
  const deathBox = $("death-overlay");
  const wipeBox = $("dg-wipe-overlay");
  return Boolean(
    (bd && !bd.classList.contains("hidden"))
    || (npcBox && !npcBox.classList.contains("hidden"))
    || (deathBox && !deathBox.classList.contains("hidden"))
    || (wipeBox && !wipeBox.classList.contains("hidden"))
    || isTacMapOpen()
  );
}

// ── V11 360° 周邊環境掃描（AI 統一判讀＋快速戰鬥 3 輪／日限 3 次＋全面 - / + 起始樓層與範圍） ──
function getEffectiveScanMode(scanSt = getSpaceScanState()) {
  return scanSt?.suggestion?.mode === "indoor" ? "indoor" : "outdoor";
}

function syncScanFloorBoundsFromInputs() {
  scanMaxFloorVal = clamp(Math.round(Number(scanMaxFloorVal) || 1), 1, 99);
  scanMinBasementVal = clamp(Math.round(Number(scanMinBasementVal) || 0), 0, 10);
  const minAllowed = scanMinBasementVal > 0 ? -scanMinBasementVal : 1;
  if (scanFloorVal === 0) scanFloorVal = 1;
  scanFloorVal = clamp(scanFloorVal, minAllowed, scanMaxFloorVal);
}

function renderSpaceScanUi(scanSt = getSpaceScanState()) {
  syncScanFloorBoundsFromInputs();
  const sug = scanSt.suggestion || detectEnvironmentSuggestion(false);
  const aiLabel = sug.mode === "indoor" ? "🏠 室內" : "🌲 室外";
  const confPct = Math.round(clamp((sug.confidence || 0.6) * 100, 50, 99));

  const isQuick = pendingScanLaunch?.kind === "quick";
  $("scan-quick-mode-row")?.classList.toggle("hidden", !isQuick);
  if (isQuick) {
    const daily = ensureDailyReset(state);
    const skMax = Math.min(3, Number(SKIRMISH_DAILY_MAX || 3));
    const zbMax = Math.min(3, Number(ZOMBIE_DAILY_MAX || 3));
    const skLeft = state.devTestMode ? "∞" : `${Math.max(0, skMax - Number(daily.skirmishCount || 0))}/${skMax}`;
    const zbLeft = state.devTestMode ? "∞" : `${Math.max(0, zbMax - Number(daily.zombieCount || 0))}/${zbMax}`;
    const bSk = $("btn-scan-mode-skirmish"), bZb = $("btn-scan-mode-siege");
    if (bSk) {
      bSk.textContent = `⚡ 遭遇戰·${SKIRMISH_MAX_ROUNDS}輪 (${skLeft})`;
      bSk.style.outline = scanQuickBattleMode === "skirmish" ? "2px solid #facc15" : "none";
    }
    if (bZb) {
      bZb.textContent = `🧟 喪屍圍城·${ZOMBIE_MAX_ROUNDS}輪 (${zbLeft})`;
      bZb.style.outline = scanQuickBattleMode === "zombie" ? "2px solid #4ade80" : "none";
    }
  }

  if ($("scan-deg-text")) {
    $("scan-deg-text").textContent = `${scanSt.accumDeg}° / 360° (${scanSt.pct}%)${scanSt.completed ? " ✅" : ""}`;
  }
  if ($("scan-progress-fill")) {
    $("scan-progress-fill").style.width = `${scanSt.pct}%`;
  }
  if ($("scan-portal-status")) {
    const dCnt = scanSt.doorCount || 0, sCnt = scanSt.stairCount || 0;
    $("scan-portal-status").textContent = (dCnt > 0 || sCnt > 0)
      ? `🚪 已偵測門框 ${dCnt} 處 · 樓梯轉接口 ${sCnt} 處（已去重）`
      : "🚪 門框／樓梯偵測：旋轉鏡頭以標記上下樓轉換點";
  }
  if ($("scan-ai-result")) {
    $("scan-ai-result").textContent = `🤖 AI 統一判讀結果：${aiLabel}（${confPct}% · ${sug.reason || "環境分析中"}）`;
  }

  $("scan-floor-row")?.classList.remove("hidden");
  if ($("scan-floor-val")) $("scan-floor-val").textContent = formatFloorLabel(scanFloorVal);
  if ($("scan-max-floor-val")) $("scan-max-floor-val").textContent = `${scanMaxFloorVal}F`;
  if ($("scan-min-floor-val")) $("scan-min-floor-val").textContent = scanMinBasementVal > 0 ? `B${scanMinBasementVal}F` : "無";
}

function openSpaceScanModal(launchConfig) {
  if (!launchConfig) return;
  if (isCustomRoomActive(state)) {
    showToast("⚔️ 自訂對戰房進行中，請先離開房間再參與副本或快速戰鬥", 2000);
    return;
  }
  if (launchConfig.kind === "quick" || launchConfig.kind === "skirmish" || launchConfig.kind === "zombie") {
    if (state.inDungeon) { showToast("🚫 副本進行中無法啟動快速戰鬥", 1800); return; }
    if (isSkirmishActive()) { showToast("⚡ 遭遇戰進行中", 1600); return; }
    if (isZombieHordeActive()) { showToast("🧟 喪屍圍城進行中", 1600); return; }
    if (launchConfig.kind === "skirmish" || launchConfig.kind === "zombie") {
      scanQuickBattleMode = launchConfig.kind;
    }
  } else if (launchConfig.kind === "dungeon") {
    if (isSkirmishActive()) { showToast("⚡ 請先完成或撤出目前的遭遇戰再進入副本", 2000); return; }
    if (isZombieHordeActive()) { showToast("🧟 請先撤離目前的喪屍圍城再進入副本", 2000); return; }
  }

  pendingScanLaunch = launchConfig;
  scanMaxFloorVal = Math.max(1, Number(state.maxFloor || 1));
  scanMinBasementVal = Math.max(0, Number(state.minBasement || 0));
  scanFloorVal = Number(state.floor || 1) || 1;
  if ($("scan-mode-title")) {
    $("scan-mode-title").textContent = `🔄 360° 環境掃描 · ${launchConfig.title || "作戰準備"}`;
  }
  const st = startSpaceScan360();
  openModal("modal-space-scan");
  renderSpaceScanUi(st);
}

function cancelSpaceScanModal() {
  stopSpaceScan360(false);
  pendingScanLaunch = null;
  closeAllModals();
}

async function confirmSpaceScanAndLaunch() {
  const launch = pendingScanLaunch;
  pendingScanLaunch = null;
  syncScanFloorBoundsFromInputs();
  const scanSt = stopSpaceScan360(true);
  const effMode = getEffectiveScanMode(scanSt);
  closeAllModals();

  setSpaceFloorBounds(scanMaxFloorVal, scanMinBasementVal);
  await applyAutoEnvMode({
    forceMode: effMode,
    floor: effMode === "indoor" ? scanFloorVal : 1,
    lightweight: true,
    silent: false,
  });
  updateHudDom();

  if (!launch) return;
  const resolvedKind = launch.kind === "quick" ? scanQuickBattleMode : launch.kind;
  if (resolvedKind === "skirmish") {
    const res = startSkirmishRun(state);
    if (!res.ok && res.error) showToast(`⚠️ ${res.error}`, 2400);
  } else if (resolvedKind === "zombie") {
    const res = startZombieHordeRun(state);
    if (!res.ok && res.error) showToast(`⚠️ ${res.error}`, 2400);
  } else if (resolvedKind === "dungeon") {
    await enterDungeon(Boolean(launch.useKey), Boolean(launch.isJoin));
  }
}

// ── Firebase 連線、雲端讀寫與多開守衛 ──
async function initFirebase() {
  const pill = $("server-pill"), pillText = $("server-pill-text"), errBox = $("boot-error-box");
  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    ]);
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    auth = authMod.getAuth(app);
    try { db = fsMod.initializeFirestore(app, { experimentalAutoDetectLongPolling: true }); }
    catch (_) { db = fsMod.getFirestore(app); }
    fb = { ...authMod, ...fsMod };
    if (pill) { pill.classList.remove("err"); pill.classList.add("ok"); }
    if (pillText) pillText.textContent = "GLOBAL SERVER V11 · CLOUD ONLINE";
    if (errBox && !readDeviceLoginLock()) errBox.classList.add("hidden");
    if (state.mockChecked && $("btn-google-login")) $("btn-google-login").disabled = false;
    return true;
  } catch (err) {
    if (pill) pill.classList.add("err");
    if (pillText) pillText.textContent = "GLOBAL SERVER V11 · LOCAL FALLBACK";
    if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = `⚠️ 雲端連線失敗（${err?.message || "網路異常"}），已暫時切換本機模式。`; }
    return false;
  }
}

async function loadCloudProfile(uid) {
  state.boundCodename = "";
  if (!db || !fb?.doc || !fb?.getDoc || !uid) return { cloudClaimed: false };
  acLoadingCloud = true;
  try {
    const snap = await fb.getDoc(fb.doc(db, "players", uid));
    if (!snap.exists()) return { cloudClaimed: false };
    const d = snap.data() || {};
    state.boundCodename = String(d.boundCodename || "");
    state.kills = Number(d.kills || 0); state.deaths = Number(d.deaths || 0);
    state.points = Number(d.points || 0); state.coins = Number(d.coins || 0);
    state.stashCoins = Math.max(0, Math.floor(Number(d.stashCoins || 0)));
    state.rockets = typeof d.rockets === "number" ? d.rockets : 1;
    state.revives = Number(d.revives || 0); state.lotteryTicketMonth = String(d.lotteryTicketMonth || "");
    state.hasRiotShield = Boolean(d.hasRiotShield);
    state.maxArmorHp = Number(d.maxArmorHp || MAX_ARMOR_HP);
    state.armorHp = d.armorHp != null ? clamp(Number(d.armorHp), 0, state.maxArmorHp) : state.maxArmorHp;
    state.helmetTier = Number(d.helmetTier || 0); state.helmetHp = Number(d.helmetHp || 0); state.helmetMaxHp = Number(d.helmetMaxHp || 0);
    state.inv = normalizeInv(d.inv);
    if (d.quickThrowables && typeof d.quickThrowables === "object") {
      state.quickThrowables = { flash: Math.max(0, Number(d.quickThrowables.flash || 0)), smoke: Math.max(0, Number(d.quickThrowables.smoke || 0)), frag: Math.max(0, Number(d.quickThrowables.frag || 0)) };
    }
    state.quickSupplies = normalizeQuickSupplies(d.quickSupplies);
    if (d.daily && typeof d.daily === "object") state.daily = d.daily;
    state.bagTier = Math.max(1, Number(d.bagTier || 1)); state.maxBagWeight = Math.max(35, Number(d.maxBagWeight || 35));
    state.lootBag = Array.isArray(d.lootBag) ? d.lootBag : []; state.stash = Array.isArray(d.stash) ? d.stash : [];
    if (d.appearance && typeof d.appearance === "object") state.appearance = { ...DEFAULT_APPEARANCE, ...d.appearance };
    if (Array.isArray(d.ownedApparel)) state.ownedApparel = d.ownedApparel.slice();
    if (d.equippedApparel && typeof d.equippedApparel === "object") state.equippedApparel = { ...d.equippedApparel };
    if (Array.isArray(d.ownedSkins)) state.ownedSkins = d.ownedSkins.slice();
    if (typeof d.equippedSkin === "string") state.equippedSkin = d.equippedSkin;
    if (d.missions && typeof d.missions === "object") state.missions = d.missions;
    if (Array.isArray(d.ownedMedals)) state.ownedMedals = d.ownedMedals.slice();
    if (typeof d.equippedMedal === "string") state.equippedMedal = d.equippedMedal;
    if (d.personalDungeonCd && typeof d.personalDungeonCd === "object") state.personalDungeonCd = { ...d.personalDungeonCd };
    if (d.killTaunt && typeof d.killTaunt === "object" && d.killTaunt.stickerId) {
      const m = getTauntStickerMeta(d.killTaunt.stickerId);
      state.killTaunt = { stickerId: m.id, text: String(d.killTaunt.text || m.label).slice(0, 16) };
      try { localStorage.setItem(KILL_TAUNT_KEY, JSON.stringify(state.killTaunt)); } catch (_) {}
    }
    if (d.clothingSig && typeof d.clothingSig === "object" && (Array.isArray(d.clothingSig.u) || Array.isArray(d.clothingSig.acc))) {
      state.clothingSig = d.clothingSig;
    }
    ensureApparelState(state);
    ensureMissionsState(state, nowMs());
    computeMedalPerks(state);

    if (state.revives > 0) refundLegacyReviveTickets(state, false);

    state.starterClaimed = Boolean(d.starterClaimed);
    state.blueprints = (d.blueprints && typeof d.blueprints === "object") ? { ...d.blueprints } : {};
    state.uniBlueprints = Number(d.uniBlueprints || 0); state.brokenBlueprints = Math.max(0, Number(d.brokenBlueprints || 0));
    state.tierBlueprints = (d.tierBlueprints && typeof d.tierBlueprints === "object")
      ? { t1: Number(d.tierBlueprints.t1 || 0), t2: Number(d.tierBlueprints.t2 || 0), t3: Number(d.tierBlueprints.t3 || 0), t4: Number(d.tierBlueprints.t4 || 0), t5: Number(d.tierBlueprints.t5 || 0) }
      : { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
    state.craftMats = Number(d.craftMats || 0);
    state.parts = (d.parts && typeof d.parts === "object")
      ? { t1: Number(d.parts.t1 || 0), t2: Number(d.parts.t2 || 0), t3: Number(d.parts.t3 || 0), t4: Number(d.parts.t4 || 0) }
      : { t1: Number(d.craftMats || 0), t2: 0, t3: 0, t4: 0 };
    state.craftParts = (d.craftParts && typeof d.craftParts === "object") ? { ...d.craftParts } : {};
    migrateLegacyPartsToDetailed();
    state.techStones = Number(d.techStones || 0);
    if (d.equippedMods && typeof d.equippedMods === "object") state.equippedMods = { ...d.equippedMods };
    if (Array.isArray(d.ownedMods)) state.ownedMods = d.ownedMods.slice();
    if (d.ammoReserve && typeof d.ammoReserve === "object") state.ammoReserve = { ...state.ammoReserve, ...d.ammoReserve };

    if (!d.starterMigratedV92) {
      const LEGACY = new Set(["SN01", "L01"]);
      const cleaned = (Array.isArray(d.ownedWeapons) ? d.ownedWeapons : []).filter((id) => !LEGACY.has(id));
      state.ownedWeapons = Array.from(new Set([...STARTER_LOADOUT_IDS, ...cleaned]));
      state.loadoutIds = STARTER_LOADOUT_IDS.slice();
      state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
      state.starterMigratedV92 = true;
    } else {
      state.starterMigratedV92 = true;
      if (Array.isArray(d.ownedWeapons) && d.ownedWeapons.length > 0) state.ownedWeapons = Array.from(new Set([...STARTER_LOADOUT_IDS, ...d.ownedWeapons]));
      if (Array.isArray(d.loadoutIds) && d.loadoutIds.length === 3) {
        state.loadoutIds = d.loadoutIds.map((id, idx) => (idx === 1 && id == null) ? null : (WEAPON_MAP.has(id) ? id : STARTER_LOADOUT_IDS[idx]));
        if (isHeavyWeapon(WEAPON_MAP.get(state.loadoutIds[0]))) state.loadoutIds[1] = null;
        state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
      }
    }
    clampAllSlotAmmo();
    return { cloudClaimed: state.starterClaimed };
  } catch (_) { return { cloudClaimed: false }; }
  finally { acLoadingCloud = false; captureAcLedger(); }
}

const getLocalSessionStorageKey = (uid) => `ar_active_session_${uid}`;
function detachSessionGuard() { if (unsubSelfSession) { try { unsubSelfSession(); } catch (_) {} unsubSelfSession = null; } }

function forceKickDuplicateSession(reason) {
  if (!state.inGame) return;
  showToast(`🚫 ${reason}`, 4200);
  logoutToLobby(true);
  const errBox = $("boot-error-box");
  if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = `🚫 ${reason}`; }
}

function attachSessionGuard() {
  detachSessionGuard();
  if (!state.uid || !state.sessionId) return;
  try { localStorage.setItem(getLocalSessionStorageKey(state.uid), state.sessionId); } catch (_) {}
  if (!db || !fb?.doc || !fb?.onSnapshot) return;
  try {
    unsubSelfSession = fb.onSnapshot(fb.doc(db, "players", state.uid), (snap) => {
      if (!state.inGame || !snap.exists()) return;
      const d = snap.data() || {};
      if (d.sessionId && d.sessionId !== state.sessionId) forceKickDuplicateSession("偵測到帳號已在其他裝置登入，本裝置已強制登出！");
    }, () => {});
  } catch (_) {}
}

window.addEventListener("storage", (e) => {
  if (!state.inGame || !state.uid) return;
  if (e.key === getLocalSessionStorageKey(state.uid) && e.newValue && e.newValue !== state.sessionId) {
    forceKickDuplicateSession("偵測到同帳號已於其他分頁登入，本分頁已強制登出！");
  }
});

function spawnTestTargets() {
  const b = state.heading;
  const p1 = offsetLatLng(state.lat, state.lng, 12, b);
  const p2 = offsetLatLng(state.lat, state.lng, 18, normDeg(b + 24));
  const p3 = offsetLatLng(state.lat, state.lng, 34, normDeg(b - 22));
  state.targets = [
    { id: "tgt_1", codename: "近距標靶", kind: "grunt",  lat: p1.lat, lng: p1.lng, floor: state.floor, hp: 100, armorHp: 120, helmetTier: 0, helmetHp: 0, riotActive: false, riotHp: 0 },
    { id: "tgt_2", codename: "舉盾標靶", kind: "shield", lat: p2.lat, lng: p2.lng, floor: state.floor, hp: 100, armorHp: 200, helmetTier: 2, helmetHp: 100, riotActive: true, riotHp: 180 },
    { id: "tgt_3", codename: "遠距標靶", kind: "sniper", lat: p3.lat, lng: p3.lng, floor: state.floor, hp: 100, armorHp: 80,  helmetTier: 1, helmetHp: 60,  riotActive: false, riotHp: 0 },
  ];
}

function ensureLocalMedkits() {
  if (state.medkits.length >= 2) return;
  for (let i = state.medkits.length; i < 2; i++) {
    const p = offsetLatLng(state.lat, state.lng, 20 + Math.random() * 45, Math.random() * 360);
    state.medkits.push({ id: `med_${Date.now()}_${i}`, lat: p.lat, lng: p.lng });
  }
}

function getAcLockState() {
  if (state.vehicleShieldOn || (state.speedKmh >= VEHICLE_SHIELD_MIN_KMH && state.speedKmh <= TELEPORT_VIOLATION_KMH)) {
    return { locked: true, reason: `🚗 載具安全保護 (${Math.round(state.speedKmh)} km/h · 40~180)：自動保護已啟動` };
  }
  return { locked: false, reason: "" };
}

const isProtectionActive = (now = nowMs()) => Boolean(state.shieldOn || state.vehicleShieldOn || now < state.forcedShieldUntil);
const isManualUnlockableShield = (now = nowMs()) => Boolean(state.shieldOn && !state.vehicleShieldOn && now >= state.forcedShieldUntil);

// ── 戰鬥傷害、武器切換、換彈、投擲與射擊判定 ──
function applyPlayerDamage(rawDmg, attackerName = "敵方火力", hitZone = "torso", opts = {}) {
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
  if (!opts.isCustomRoomOob && isProtectionActive(now)) return;
  if (opts.isPvp && !inCustomRoom && (isNpcSafeModeActive() || isSelfInRandomZombie())) return;
  if (!opts.isCustomRoomOob && state.inCover && !state.peeking && !opts.isExplosive) return;

  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  const wasFullHpAndArmor = state.hp >= MAX_HP && (state.armorHp ?? 0) >= maxArm;

  if (opts.isPvp && !inCustomRoom) {
    state.stashCombatLockUntil = Math.max(state.stashCombatLockUntil, now + STASH_COMBAT_LOCK_MS);
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  } else if (!inCustomRoom && !opts.fromTestVehicle && !state.dungeon?.site?.isTest) {
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  }

  let dmg = Math.max(1, Math.round(rawDmg));
  if (opts.isCustomRoomOob) {
    dmg = MAX_HP + 50;
  } else if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const blocked = Math.min(state.riotHp, Math.round(dmg * 0.85));
    state.riotHp -= blocked; dmg = Math.max(1, dmg - blocked); triggerHaptic("shield_hit");
    if (state.riotHp <= 0) {
      state.riotHp = 0; state.riotActive = false; state.riotBrokenUntil = now + RIOT_BROKEN_CD_MS;
      playTone("armor_break");
      showToast("💥 防爆盾已破盾！須等 5 分鐘後才自動回復", 2600);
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
        showToast("🪖 頭盔已破碎！後續爆頭將造成真實傷害", 2200);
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
  if (isTacMapOpen()) showMapAlert(`⚠️ 遭受 ${attackerName} 攻擊 (-${dmg} HP)！點此返回戰場`);

  if (state.hp <= 0) {
    let endedQuickLabel = "";
    if (!state.inDungeon && !inCustomRoom && (isSkirmishActive() || isZombieHordeActive())) {
      endedQuickLabel = isZombieHordeActive() ? "喪屍圍城" : "遭遇戰";
      abandonActiveMission(state);
      state.dungeonEnemies = (state.dungeonEnemies || []).filter((m) => m && !m.isSkirmishMob && !m.isZombieHordeMob);
    }

    if (!state.inDungeon && !inCustomRoom && (opts.fromTestVehicle || hasActiveTestVehicle())) { restoreTestVehicleSession(false); return; }
    if (!state.dungeon?.site?.isTest && !inCustomRoom) state.deaths += 1;
    state.firing = false; state.riotActive = false; state.ironSightActive = false;
    state.heldThrowable = null; state.fragEquipped = false; state.rocketEquipped = false;
    clearReloadState();

    if (state.inDungeon && state.dungeon) {
      state.dungeon.spectating = true;
      state.dungeonDownOrigin = { lat: state.lat, lng: state.lng };
      state.dungeon.wipeEndAt = now + DUNGEON_DOWN_WAIT_MS;
      showToast(`💀 你在副本中倒地！等待救援 30 秒（移動超過 ${DUNGEON_DOWN_MOVE_EXIT_M}m 判定退出）`, 3200);
    } else if (inCustomRoom) {
      state.deadUntil = now + CUSTOM_ROOM_RESPAWN_MS;
      state.manualRevivePending = true;
      if (opts.isCustomRoomOob) {
        recordCustomRoomKill("", state.uid);
        state.lastKillerTaunt = null;
        showDeathTauntCard(null);
        showToast("🚨 超出對戰房範圍超過 8 秒判定陣亡！5 秒後請返回範圍內點擊復活", 2800);
      } else {
        if (opts.isPvp && opts.fromUid) recordCustomRoomKill(opts.fromUid, state.uid);
        const killerObj = opts.fromUid ? state.enemies.get(opts.fromUid) : null;
        const kt = killerObj?.killTaunt || { stickerId: KILL_TAUNT_STICKERS[0].id, text: "太輕鬆了" };
        state.lastKillerTaunt = opts.isPvp
          ? {
              killerName: attackerName || killerObj?.codename || "房內對手",
              weaponName: opts.weaponName || "",
              stickerId: kt.stickerId || KILL_TAUNT_STICKERS[0].id,
              text: kt.text || "太輕鬆了",
              medalId: killerObj?.equippedMedal || "",
            }
          : null;
        showDeathTauntCard(state.lastKillerTaunt);
        showToast(`⚔️ 對戰房陣亡（遭 ${attackerName} 擊倒）！5 秒後請手動點擊復活`, 2400);
      }
    } else {
      state.deadUntil = now + PVP_MANUAL_RESPAWN_MS;
      state.manualRevivePending = true;
      if (opts.isPvp) {
        applyPvpDeathDrop();
        if (opts.fromUid) sendPvpKillCreditEvent(opts.fromUid);
        const killerObj = opts.fromUid ? state.enemies.get(opts.fromUid) : null;
        const kt = killerObj?.killTaunt || { stickerId: KILL_TAUNT_STICKERS[0].id, text: "太輕鬆了" };
        state.lastKillerTaunt = {
          killerName: attackerName || killerObj?.codename || "敵方特勤",
          weaponName: opts.weaponName || "",
          stickerId: kt.stickerId || KILL_TAUNT_STICKERS[0].id,
          text: kt.text || "太輕鬆了",
          medalId: killerObj?.equippedMedal || "",
        };
        showDeathTauntCard(state.lastKillerTaunt);
      } else {
        state.lastKillerTaunt = null;
        showDeathTauntCard(null);
      }
      showToast(
        endedQuickLabel
          ? `💀 ${endedQuickLabel}挑戰失敗（遭 ${attackerName} 擊倒）！10 秒後請手動點擊復活`
          : `💀 遭 ${attackerName} 擊倒！10 秒後請手動點擊復活`,
        2600
      );
    }
    updateHudDom(); syncSelf(true);
    return;
  }
  requestHudUpdate();
  syncSelf(false, true);
}

function getCurrentZoom() {
  if (state.rocketEquipped || state.heldThrowable) return 1;
  const w = getCurrentWeapon();
  if (state.ironSightActive) {
    if (canUseIronSight(w)) return 1.12;
    state.ironSightActive = false;
  }
  return w.cat === "shotgun" ? 1 : (w.scopes[state.scopeIdx % w.scopes.length] || 1);
}

function syncDistanceWheelPanel() {
  const w = getCurrentWeapon();
  if (!state.heldThrowable && (state.rocketEquipped || isLauncherWeapon(w))) {
    const meta = getLauncherRangeMeta(w);
    const maxR = Math.min(meta.maxDist, Number(w?.range) || meta.maxDist);
    const aim = getEffectiveBallisticAim(state, getActiveFovHNow());
    state.rocketDist = clamp(calcPitchLauncherDist(aim.effPitch, w), meta.minDist, maxR);
  }
}

function setActiveWheelDist(val) {
  const w = getCurrentWeapon();
  const meta = getLauncherRangeMeta(w);
  const maxD = Math.min(meta.maxDist, Number(w?.range) || meta.maxDist);
  state.rocketDist = clamp(Math.round(Number(val) || meta.midDist), meta.minDist, maxD);
  state.launcherPreviewDist = state.rocketDist;
}

function renderWeaponStrip() {
  const strip = $("weapon-strip");
  if (!strip) return;
  strip.innerHTML = "";
  const slotLabels = ["1", "2", "3"];
  const heavyLock = isHeavyWeapon(getSlotWeapon(0));

  for (let idx = 0; idx < 3; idx++) {
    const w = getSlotWeapon(idx);
    const btn = document.createElement("button");
    btn.type = "button";
    const isLockedSlot = idx === 1 && (heavyLock || !w);
    const isBannedSlot = Boolean(w && isCustomRoomWeaponBanned(state, w));
    btn.className = "w-chip"
      + (!state.rocketEquipped && !state.heldThrowable && state.weaponIdx === idx && !isLockedSlot ? " active" : "")
      + ((isLockedSlot || isBannedSlot) ? " locked" : "");

    if (isLockedSlot) {
      btn.disabled = true;
      btn.innerHTML = `<span class="wp-name">2 重武占用</span><span class="wp-range">單主武</span>`;
    } else {
      const baseName = `${w.id} ${w.name.split(" ")[0]}`.slice(0, 10);
      btn.innerHTML = `<span class="wp-name">${slotLabels[idx]} ${escHtml(baseName)}</span><span class="wp-range">${isBannedSlot ? "🚫禁用" : `${w.range}m`}</span>`;
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (isBannedSlot) { showToast(`🚫 此對戰房已禁用【${w.name}】`, 1500); return; }
        if (state.riotActive && idx !== 2) { showToast("🛡️ 舉盾狀態下僅能使用副武器（手槍／單手榴彈）", 1400); return; }
        const changed = state.weaponIdx !== idx || Boolean(state.heldThrowable) || Boolean(state.rocketEquipped);
        state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
        state.weaponIdx = idx; state.spreadDeg = w.spread;
        if (changed) { startWeaponEquip(w, false); playReloadStage("equip"); }
        syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
      });
    }
    strip.appendChild(btn);
  }
}

function startReload() {
  const now = nowMs();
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
  if (reserve <= 0) { showToast(`⚠️ ${w.ammo.toUpperCase()} 備彈已耗盡，請至商店購買彈藥`, 1600); return; }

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
  advanceTutorialIf(1);
  requestHudUpdate();
}

function equipThrowable(type) {
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  if (isCustomRoomItemBanned(state, type)) {
    showToast(`🚫 此對戰房已禁用${labelMap[type] || "此投擲物"}`, 1600);
    return;
  }
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode && (qt[type] || 0) <= 0) {
    showToast(`${labelMap[type] || "道具"} 配額已空！請開包包「🧰 配額」補充`, 1800);
    return;
  }
  state.heldThrowable = type; state.lastThrowableType = type; state.fragEquipped = type === "frag";
  state.rocketEquipped = false; clearReloadState(); state.scopeIdx = 0; state.ironSightActive = false; state.firing = false;
  state.inspectUntil = 0;
  state.equipMs = 260; state.equipUntil = nowMs() + 260;
  syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
  const hintCtrl = (state.aimSplitEnabled && state.gamepadConnected) ? "推搖桿或調整仰角控距" : "調整鏡頭仰角控距";
  showToast(`${labelMap[type]}已手持：${hintCtrl} (2~30m)，落彈 2 秒引爆`, 1600);
}

function computeThrowSolution(type, now, applyScatter = false) {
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

function computeLauncherSolution(weapon, now, applyScatter = false) {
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

function throwGrenade(type) {
  const now = nowMs();
  const inCustomRoom = isCustomRoomActive(state);
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  if (inCustomRoom && !isCustomRoomPlaying(state)) { showToast("⏳ 對戰房尚未開戰，請等待房主點擊開始對戰", 1500); return false; }
  if (isCustomRoomItemBanned(state, type)) { showToast(`🚫 此對戰房已禁用${labelMap[type] || "此投擲物"}`, 1600); return false; }
  if (isProtectionActive(now)) { showToast("🛡️ 自動保護啟動中，無法投擲", 1400); return false; }
  if (state.inCover && !state.peeking) { showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再投擲", 1500); return false; }
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode) {
    if ((qt[type] || 0) <= 0) { showToast(`${labelMap[type] || "道具"} 配額已空！請開包包「🧰 配額」補充`, 1800); return false; }
    if (!(type === "flash" && state.tutorial.active)) qt[type] = Math.max(0, (qt[type] || 0) - 1);
  }
  if (type === "flash") advanceTutorialIf(3);
  const sol = computeThrowSolution(type, now, true);
  const flightMs = clamp(Math.round(360 + sol.distM * 18), 420, 920);
  const landedAt = now + flightMs;
  const detonateAt = landedAt + GRENADE_POST_LAND_FUSE_MS;
  const myFloor = getSelfFloor();
  const grenObj = {
    id: `gr_${now}_${Math.random().toString(36).slice(2, 6)}`,
    type, ownerUid: state.uid, isRemoteVisual: false,
    fromLat: state.lat, fromLng: state.lng, lat: sol.lat, lng: sol.lng,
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
      if (state.aiMode === "indoor" && Math.round(Number(e.floor ?? 1)) !== myFloor) return;
      if (distMeters(sol.lat, sol.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng) <= 55) {
        sendPvpGrenadeVisualEvent(uid, grenObj);
      }
    });
  }

  playTone("hit"); triggerHaptic("throw");
  showToast(`${labelMap[type]}投出 (${sol.distM}m ±${sol.errM}m · 落彈 2s 引爆)`, 1200);
  requestHudUpdate(); syncSelf(false, true);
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

function fireOneShot() {
  const now = nowMs();
  const ac = getAcLockState();
  const inCustomRoom = isCustomRoomActive(state);
  if (ac.locked) { showToast(ac.reason, 1600); state.firing = false; return; }
  if (inCustomRoom && !isCustomRoomPlaying(state)) { showToast("⏳ 對戰房尚未開戰，請等待房主點擊開始對戰", 1500); state.firing = false; return; }
  if (isProtectionActive(now)) { showToast("🛡️ 自動保護啟動中，無法開火", 1400); state.firing = false; return; }
  if (state.inCover && !state.peeking) { showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再開火", 1500); state.firing = false; return; }
  if (state.manualRevivePending || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) { state.firing = false; return; }
  if (now < (state.actionFx?.endAt || 0) || now < (state.equipUntil || 0)) return;
  state.inspectUntil = 0;

  if (state.heldThrowable) {
    const gType = state.heldThrowable;
    if (throwGrenade(gType)) triggerWeaponFireFx(gType, "tactical");
    state.heldThrowable = null; state.fragEquipped = false; state.firing = false;
    startWeaponEquip(getCurrentWeapon(), true);
    syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    return;
  }

  const w = getCurrentWeapon();
  const selfIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();

  if (state.rocketEquipped || isLauncherWeapon(w)) {
    if (isCustomRoomItemBanned(state, "launcher") || isCustomRoomWeaponBanned(state, w)) {
      showToast("🚫 此對戰房已禁用爆裂重武與榴彈，系統將自動切換合法武器", 1800);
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
    state.lastShotMs = now; state.lastFireAt = now; state.fireSeq = (state.fireSeq || 0) + 1;
    trackFunnelStep("first_shot");

    const lSol = computeLauncherSolution(w, now, true);
    state.rocketDist = lSol.distM; state.launcherPreviewDist = lSol.distM;
    state.launcherLockedName = lSol.targetName; state.launcherTargetDist = lSol.targetDist;
    state.lastFireToLat = Number(lSol.lat.toFixed(6));
    state.lastFireToLng = Number(lSol.lng.toFixed(6));
    state.lastFireToFloor = myFloor;
    state.lastFireSilenced = false;
    state.lastFireWeaponId = String(w.id || "");
    state.lastFireAuto = false;

    const speedMps = lSol.meta.flightSpeedMps || (lSol.meta.isGrenadeLauncher ? 40 : 72);
    const flightMs = clamp(Math.round((lSol.distM / speedMps) * 1000), 300, 3200);
    state.flyingRockets.push({
      fromLat: state.lat, fromLng: state.lng, lat: lSol.lat, lng: lSol.lng,
      fromIndoor: selfIndoor, floor: myFloor,
      startMs: now, detonateAt: now + flightMs, isGl: lSol.meta.isGrenadeLauncher,
    });
    playGunshot(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", { rawWeaponId: w.id, silenced: false });
    triggerHaptic("launcher");
    const fxRes = triggerWeaponFireFx(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", "tactical", {
      rawWeaponId: w.id, reloadType: w.reloadType || "", isPump: w.reloadType === "pump_gl",
      equippedMods: w?.id ? (state.equippedMods?.[w.id] || null) : null,
    });
    if (fxRes?.pumped) setTimeout(() => { if (state.inGame && !state.pumpReloadActive) playReloadStage("pump_rack"); }, 120);
    showToast(`${lSol.meta.icon} 落點 ${lSol.distM}m (±${lSol.errM}m · ${(flightMs / 1000).toFixed(1)}s)`, 1100);
    if (state.rocketEquipped) state.rocketEquipped = false;
    state.firing = false;
    if (state.ammo[state.weaponIdx] === 0) startReload();
    syncDistanceWheelPanel(); renderWeaponStrip(); requestHudUpdate(); syncSelf(false, true);
    return;
  }

  if (isCustomRoomWeaponBanned(state, w)) {
    showToast(`🚫 此對戰房已禁用【${w.name || "此類武器"}】，系統將自動切換合法武器`, 1800);
    state.firing = false;
    enforceCustomRoomLegalLoadout();
    return;
  }

  if (state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1) clearReloadState();
  if (now - state.lastShotMs < 60000 / Math.max(16, w.rpm) || state.reloadingUntil > now) return;
  if ((state.ammo[state.weaponIdx] || 0) <= 0) { playTone("empty"); startReload(); return; }

  state.lastShotMs = now; state.lastFireAt = now; state.fireSeq = (state.fireSeq || 0) + 1;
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
  advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const viewW = state.vrMode ? cw * 0.5 : cw;
  const zoom = getCurrentZoom();
  const activeFovH = state.vrMode ? 62 : (viewW > ch ? FOV_H_LANDSCAPE_DEG : FOV_H_DEG);
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const curMods = w?.id ? (state.equippedMods?.[w.id] || null) : null;
  const minSpreadPx = getMinSpreadPx(w, zoom, Boolean(state.ironSightActive));
  const spreadPx = clamp(calcEffectiveSpreadDeg(state, w, zoom, now) * (viewW / (activeFovH / zoom)), minSpreadPx, Math.min(viewW, ch) * 0.44);
  const mz = getWeaponMuzzlePos(viewW, ch, w.modelId || w.id, zoom, state.riotActive, state.leftHand, Boolean(state.ironSightActive));
  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  const apBoost = now < (state.apAmmoUntil || 0) ? 1.5 : 1;
  const ammoInfo = window.WeaponDB?.getAmmo?.(w.ammo) || { vehicleDmgMult: 0.35 };

  const isShotgun = w.cat === "shotgun";
  const pelletCount = isShotgun ? 8 : 1;
  const basePelletDmg = isShotgun ? Math.max(4, Math.round((w.dmg / pelletCount) * 1.25)) : w.dmg;
  const pvpBatch = new Map();
  let nestHitMob = null, nestHitDmgTotal = 0;
  let playedHitSound = false, blockedNpcSafeTip = false, blockedWallTip = false, blockedCoopPvpTip = false;
  let primaryHitTarget = null;

  for (let pIdx = 0; pIdx < pelletCount; pIdx++) {
    const ang = isShotgun ? ((pIdx / pelletCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55) : (Math.random() * Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * spreadPx;
    const aimX = chPos.x + Math.cos(ang) * rad, aimY = chPos.y + Math.sin(ang) * rad;

    let bestHit = null, bestHitY = aimY, bestDropPx = 0, hitWallTarget = false;
    for (const t of projected) {
      if (t.dead || t.isAlly || t.dist > w.range) continue;
      if ((t.isMob || t.isVehicle) && (t.raw.hp ?? 0) <= 0) continue;

      if (selfIndoor && !t.isTest) {
        const tgtFloor = Math.round(Number(t.raw.floor ?? 1));
        if (tgtFloor !== myFloor) continue;
      }

      const tLat = t.raw.dispLat ?? t.raw.lat;
      const tLng = t.raw.dispLng ?? t.raw.lng;
      const targetIndoor = (!t.isMob && !t.isVehicle && !t.isTest) ? Boolean(t.raw.inIndoorCqb) : selfIndoor;
      const wallBlocked = Boolean(t.wallBlocked)
        || (!t.isMob && !t.isVehicle && !t.isTest && isWallBlockedBetweenCoords(state.lat, state.lng, tLat, tLng, selfIndoor, targetIndoor, myFloor, t.raw.floor ?? 1));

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
        }
      }
    }
    if (!bestHit) {
      if (hitWallTarget) blockedWallTip = true;
      if (!isShotgun || pIdx % 2 === 0) {
        const missDropPx = calcBulletDropPx(w, Math.min(w.range || 150, 260), viewW, ch, zoom, Boolean(state.vrMode), curMods);
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: aimX, y2: aimY + missDropPx, dropPx: missDropPx,
          color: hitWallTarget ? "rgba(148,163,184,0.65)" : "rgba(226,232,240,0.42)",
          label: hitWallTarget && pIdx === 0 ? "🧱牆體阻擋" : "", endMs: now + 180,
        });
      }
      continue;
    }

    if (!primaryHitTarget || bestHit.dist < primaryHitTarget.dist) primaryHitTarget = bestHit;

    const hitX = aimX, hitY = bestHitY;
    const relY = (hitY - (bestHit.sy - bestHit.h / 2)) / Math.max(1, bestHit.h);
    const zone = (bestHit.isVehicle || bestHit.raw?.isNest) ? "torso" : (relY <= 0.26 ? "head" : (relY >= 0.68 ? "limb" : "torso"));
    const dmg = Math.max(1, Math.round(basePelletDmg * (zone === "head" ? (w.headMult || 2.0) : (zone === "limb" ? (w.limbMult || 0.75) : 1.0))));
    const zoneTag = zone === "head" ? "💥爆頭" : (zone === "limb" ? "🦵四肢" : "🎯軀幹");

    if (bestHit.isVehicle) {
      if (!bestHit.raw.isTestEntity) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      const res = damageArmoredVehicle(bestHit.raw, Math.max(1, Math.round(dmg * (ammoInfo.vehicleDmgMult || 0.35) * apBoost)), apBoost > 1, now);
      if (res.hit) {
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: res.armored ? "#38bdf8" : "#fb923c", label: (!isShotgun || pIdx === 0) ? (res.armored ? `🛡️-${res.effDmg}` : `-${res.effDmg}`) : "", endMs: now + 240 });
        if (!playedHitSound) { playTone(res.armored ? "armor_hit" : "hit_enemy"); playedHitSound = true; }
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      if (mob.isNest && mob.invulnerable) {
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: "#c084fc", label: pIdx === 0 ? "🛡️護膜無敵" : "", endMs: now + 240 });
        if (now - lastNestShieldToastMs > 2400) {
          lastNestShieldToastMs = now;
          const need = mob.unlockKills || FIXED_NEST_UNLOCK_KILLS;
          showToast(`🥚 母巢休眠護膜無敵！請先清剿喪屍 (${Math.min(need, Number(state.dungeon?.sharedKills || 0))}/${need}) 破除護膜`, 2200);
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
        ? `🔥核心 -${eff}`
        : (isShotgun ? `-${eff}` : `${zoneTag} -${eff}`);
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, dropPx: bestDropPx, color: mob.isNest && mob.nestPhase === "enraged" ? "#fde047" : (zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8")), label: lbl, endMs: now + 240 });
      if (mob.hp <= 0) {
        if (!state.dungeon?.site?.isTest && !mob.isSkirmishMob && !mob.isZombieHordeMob) {
          state.kills += 1;
          recordMissionProgress(state, mob.isZombie ? "kill_zombie" : "kill_mob", 1);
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
        showToast(`🎯 擊倒 ${tgt.codename}！2 秒後重置標靶`, 1400);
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
        if (isSelfInRandomZombie() || bestHit.raw.inRandomZombie) { blockedCoopPvpTip = true; continue; }
        if (!isSameExtractionPlane(bestHit.raw.inExtraction, bestHit.raw.extractionSiteId)) continue;
        if (isNpcSafeModeActive() || bestHit.raw.npcSafe) { blockedNpcSafeTip = true; continue; }
      }
      if (!isSameIndoorCqbPlane(bestHit.raw.inIndoorCqb)) { blockedWallTip = true; continue; }
      const pvpDmg = Math.max(1, Math.round(dmg * PVP_GUN_DMG_MULT));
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
      const prev = pvpBatch.get(bestHit.raw.uid) || { dmg: 0, head: false, zone, hpEst: Number(bestHit.raw.hp ?? 100) };
      prev.dmg += pvpDmg; if (zone === "head") { prev.head = true; prev.zone = "head"; }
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
    state.lastFireToLat = Number.isFinite(tLat) ? Number(tLat.toFixed(6)) : null;
    state.lastFireToLng = Number.isFinite(tLng) ? Number(tLng.toFixed(6)) : null;
    state.lastFireToFloor = selfIndoor ? Number(primaryHitTarget.raw.floor ?? myFloor) : 1;
  } else {
    const missDist = clamp(Math.min(Number(w.range) || 120, 120), 25, 120);
    const missPt = offsetLatLng(state.lat, state.lng, missDist, effAim.effHeading);
    state.lastFireToLat = Number(missPt.lat.toFixed(6));
    state.lastFireToLng = Number(missPt.lng.toFixed(6));
    state.lastFireToFloor = myFloor;
  }
  state.lastFireSilenced = Boolean(silenced);
  state.lastFireWeaponId = String(w.id || "");
  state.lastFireAuto = Boolean(w.auto);
  syncSelf(false, true);

  if (blockedCoopPvpTip) showToast("☣️ 12H 區域喪屍清剿為合作 PvE 位面，禁止 PvP 互射", 1800);
  else if (blockedNpcSafeTip) showToast("💬 雙方其中一方正處於 NPC 對話或任務保護中，不可互射", 1800);
  else if (blockedWallTip) showToast("🧱 牆體／室內外隔阻，無法隔牆射擊目標", 1600);

  pvpBatch.forEach((info, targetUid) => {
    state.hitBatched += 1;
    if (!inCustomRoom) {
      state.shieldLockUntil = Math.max(state.shieldLockUntil, now + (info.dmg >= info.hpEst ? SHIELD_KILL_LOCK_MS : SHIELD_HIT_LOCK_MS));
    }
    sendPvpHitEvent(targetUid, info.dmg, info.head, info.zone, { weaponName: w.name });
  });

  state.spreadDeg = clamp(state.spreadDeg + w.spread * (w.recoil || 1) * 0.65, w.spread, w.spread * 4.2);
  if (!w.auto) state.firing = false;
  if (state.ammo[state.weaponIdx] === 0) startReload();
  requestHudUpdate();
}

// ── 閃光彈致盲與耳鳴（2.5 秒基準依距離調整；直視增強、背向不增強） ──
function applyFlashEffectToSelf(srcLat, srcLng, now, attackerLabel = "") {
  const d = distMeters(state.lat, state.lng, srcLat, srcLng);
  if (d > FLASH_RADIUS_M) return;
  const relDeg = Math.abs(diffDeg(bearingDeg(state.lat, state.lng, srcLat, srcLng), state.heading));
  const closeness = clamp(1 - (d / FLASH_RADIUS_M) * 0.55, 0.35, 1);

  if (relDeg < 65) {
    const durMs = Math.round(BLAST_BASE_SEC * 1000 * closeness * 1.45);
    state.flashBlindUntil = Math.max(state.flashBlindUntil, now + durMs);
    playBlastTinnitus({ type: "flash", distM: d, maxRadiusM: FLASH_RADIUS_M, baseSec: BLAST_BASE_SEC, directLook: true });
    showToast(attackerLabel ? `⚡ 直視 ${attackerLabel} 的閃光彈，視聽嚴重受阻！` : "⚡ 直視閃光彈，視聽嚴重受阻！", 2000);
  } else if (relDeg < 105) {
    const durMs = Math.round(BLAST_BASE_SEC * 1000 * closeness);
    state.flashBlindUntil = Math.max(state.flashBlindUntil, now + durMs);
    playBlastTinnitus({ type: "flash", distM: d, maxRadiusM: FLASH_RADIUS_M, baseSec: BLAST_BASE_SEC, directLook: false });
    showToast(attackerLabel ? `⚡ 遭 ${attackerLabel} 的閃光彈致盲！` : "⚡ 遭閃光彈致盲！", 1600);
  } else {
    showToast("😎 已背對閃光彈，成功閃避致盲！", 1400);
  }
}

function stepProjectiles(now) {
  const selfIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();
  const inCustomRoom = isCustomRoomActive(state);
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
      recordMissionProgress(state, m.isZombie ? "kill_zombie" : "kill_mob", 1);
      if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, m);
      else if (state.dungeon?.modeId === "zombie" || state.dungeon?.modeId === "random_zombie") {
        recordZombieZoneKill(db, fb, state, m);
      }
    }
  };

  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    const g = state.flyingGrenades[i];
    if (now < g.detonateAt) continue;
    state.flyingGrenades.splice(i, 1);

    const gFloor = Math.round(Number(g.floor ?? myFloor));
    const gIndoor = Boolean(g.fromIndoor);

    if (g.isRemoteVisual) {
      if (g.type === "smoke") {
        state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS });
        playTone("smoke");
      } else if (g.type === "frag") {
        state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 });
        playTone("explosion");
        const dSelf = distMeters(g.lat, g.lng, state.lat, state.lng);
        if (dSelf <= FRAG_BLAST_M * 1.45 && !isWallBlockedBetweenCoords(g.lat, g.lng, state.lat, state.lng, gIndoor, selfIndoor, gFloor, myFloor)) {
          playBlastTinnitus({ type: "frag", distM: dSelf, maxRadiusM: FRAG_BLAST_M * 1.45, baseSec: BLAST_BASE_SEC });
        }
      }
      continue;
    }

    if (g.type === "smoke") {
      state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS }); playTone("smoke");
    } else if (g.type === "frag") {
      state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 }); playTone("explosion"); triggerHaptic("explosion");
      if (!inCustomRoom) {
        const v9 = getV9SceneEntities();
        (v9.vehicles || []).slice().forEach((veh) => {
          if (gIndoor && Math.round(Number(veh.floor ?? 1)) !== gFloor) return;
          const dmg = calcShapedBlastDamage(distMeters(g.lat, g.lng, veh.lat, veh.lng), FRAG_BLAST_M, 85, 22);
          if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
        });
        state.dungeonEnemies.forEach((m) => {
          if (m.hp <= 0) return;
          if (gIndoor && Math.round(Number(m.floor ?? 1)) !== gFloor) return;
          const dmg = calcShapedBlastDamage(distMeters(g.lat, g.lng, m.lat, m.lng), FRAG_BLAST_M, 95, 24);
          applyExplosiveToMob(m, dmg);
        });
      }
      if (inCustomRoom || (!isNpcSafeModeActive() && !isSelfInRandomZombie())) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now) return;
          if (!isSameCustomRoomPlane(state, e)) return;
          const isAlly = inCustomRoom ? isCustomRoomAlly(state, e) : isAllyPlayer(e, state);
          if (isAlly) return;
          if (!inCustomRoom && (e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
          if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          if (isWallBlockedBetweenCoords(g.lat, g.lng, eLat, eLng, gIndoor, Boolean(e.inIndoorCqb), gFloor, e.floor ?? 1)) return;
          const distE = distMeters(g.lat, g.lng, eLat, eLng);
          const dmg = calcShapedBlastDamage(distE, FRAG_BLAST_M, 95, 22);
          if (dmg > 0) {
            if (!inCustomRoom) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
            sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, isFragGrenade: true, weaponName: "破片手榴彈", blastLat: g.lat, blastLng: g.lng });
          }
        });
      }
      const selfD = distMeters(g.lat, g.lng, state.lat, state.lng);
      const selfWallBlocked = isWallBlockedBetweenCoords(g.lat, g.lng, state.lat, state.lng, gIndoor, selfIndoor, gFloor, myFloor);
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
          if (m.hp > 0 && !m.isNest && distMeters(g.lat, g.lng, m.lat, m.lng) <= FLASH_RADIUS_M) {
            m.stunUntil = now + 4500;
            if (m.chargeEndAt) { m.chargeEndAt = 0; showToast("⚡ 閃光彈成功中斷首領大招蓄力！", 2000); }
          }
        });
      }
      if (inCustomRoom || (!isNpcSafeModeActive() && !isSelfInRandomZombie())) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now) return;
          if (!isSameCustomRoomPlane(state, e)) return;
          if (!inCustomRoom && (e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
          if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          if (isWallBlockedBetweenCoords(g.lat, g.lng, eLat, eLng, gIndoor, Boolean(e.inIndoorCqb), gFloor, e.floor ?? 1)) return;
          if (distMeters(g.lat, g.lng, eLat, eLng) <= FLASH_RADIUS_M) sendPvpFlashEvent(uid, g.lat, g.lng);
        });
      }
      if (!isWallBlockedBetweenCoords(g.lat, g.lng, state.lat, state.lng, gIndoor, selfIndoor, gFloor, myFloor)) {
        applyFlashEffectToSelf(g.lat, g.lng, now, "");
      }
    }
  }

  for (let i = state.flyingRockets.length - 1; i >= 0; i--) {
    const rk = state.flyingRockets[i];
    if (now < rk.detonateAt) continue;
    state.flyingRockets.splice(i, 1);
    const rkFloor = Math.round(Number(rk.floor ?? myFloor));
    const rkIndoor = Boolean(rk.fromIndoor);

    state.explosions.push({ lat: rk.lat, lng: rk.lng, startMs: now, endMs: now + 620 }); playTone("explosion"); triggerHaptic("explosion");
    const blastR = rk.isGl ? 10 : ROCKET_BLAST_M, vehMax = rk.isGl ? 110 : 185, mobMax = rk.isGl ? 105 : 130;
    if (!inCustomRoom) {
      const v9 = getV9SceneEntities();
      (v9.vehicles || []).slice().forEach((veh) => {
        if (rkIndoor && Math.round(Number(veh.floor ?? 1)) !== rkFloor) return;
        const dmg = calcShapedBlastDamage(distMeters(rk.lat, rk.lng, veh.lat, veh.lng), blastR, vehMax, 38);
        if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
      });
      state.dungeonEnemies.forEach((m) => {
        if (m.hp <= 0) return;
        if (rkIndoor && Math.round(Number(m.floor ?? 1)) !== rkFloor) return;
        const dmg = calcShapedBlastDamage(distMeters(rk.lat, rk.lng, m.lat, m.lng), blastR, mobMax, 28);
        applyExplosiveToMob(m, dmg);
      });
    }
    if (inCustomRoom || (!isNpcSafeModeActive() && !isSelfInRandomZombie())) {
      state.enemies.forEach((e, uid) => {
        if (!e || (e.deadUntil || 0) > now) return;
        if (!isSameCustomRoomPlane(state, e)) return;
        const isAlly = inCustomRoom ? isCustomRoomAlly(state, e) : isAllyPlayer(e, state);
        if (isAlly) return;
        if (!inCustomRoom && (e.npcSafe || e.inRandomZombie || !isSameExtractionPlane(e.inExtraction, e.extractionSiteId))) return;
        if (!isSameIndoorCqbPlane(e.inIndoorCqb)) return;
        const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
        if (isWallBlockedBetweenCoords(rk.lat, rk.lng, eLat, eLng, rkIndoor, Boolean(e.inIndoorCqb), rkFloor, e.floor ?? 1)) return;
        const dmg = calcShapedBlastDamage(distMeters(rk.lat, rk.lng, eLat, eLng), blastR, mobMax, 24);
        if (dmg > 0) {
          if (!inCustomRoom) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
          sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, blastType: rk.isGl ? "gl" : "rocket", weaponName: rk.isGl ? "40mm 榴彈" : "反裝甲火箭", blastLat: rk.lat, blastLng: rk.lng });
        }
      });
    }
    const selfD = distMeters(rk.lat, rk.lng, state.lat, state.lng);
    if (!isWallBlockedBetweenCoords(rk.lat, rk.lng, state.lat, state.lng, rkIndoor, selfIndoor, rkFloor, myFloor)) {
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
// ==========================================================
// GLOBAL AR HUNT V11 - 主戰場核心控制器 (game.js) [Part 2/2]
// 1. 升級自訂對戰房串接：手把退出鍵直接安全離房、防爆盾與禁槍切換攔截、傳入 renderWeaponStrip 支援自動補配、密碼連結自動加房
// 2. 綁定前鏡頭自拍即時預覽、前後鏡切換、4 種辨人模式切換與配件色塊掃描／清除事件
// 3. 保留小雷達智慧降頻、敵怪同層攻擊、開火精簡封包、HUD 10Hz 節流與 PvP 跨樓層攔截
// ==========================================================

const MELEE_MOB_KIND_SET = new Set(["z_walker", "z_runner", "z_bloater", "z_brute", "wardog", "bomber", "berserker"]);

function playEnemyAttackSfx(mob, now) {
  if (!mob || MELEE_MOB_KIND_SET.has(mob.kind)) return;
  if (now - lastMobGunSfxMs < 180) return;
  lastMobGunSfxMs = now;
  const model = mob.kind === "sniper"
    ? "sniper"
    : (mob.kind === "rusher" || mob.kind === "flanker" ? "smg" : (mob.kind === "heavy_mg" || mob.kind === "juggernaut" ? "lmg" : "rifle"));
  playGunshot(model, { silenced: mob.kind === "stealth" });
}

// ── 副本進出、固定母巢 PvPvE、12H 1.5km 隨機合作 PvE、個人 30 分鐘冷卻與初／高階鑰匙彈窗 ──
function openDungeonSiteModal(site) {
  if (!site) return;
  if (isCustomRoomActive(state)) {
    showToast("⚔️ 自訂對戰房進行中，請先離開房間再參與副本", 1800);
    return;
  }
  selectedDungeonSite = site;
  const now = nowMs(), v = getSiteVariant(site, now), st = getSiteStatus(site, state, now);
  const joinInfo = canJoinActiveSlot(site, state, now);
  const isLargeExt = Boolean(site.isLargePark || v.modeId === "extraction");
  const isZombieSite = Boolean(site.isZombieClearSite);
  const isRandomZombie = Boolean(site.isRandomZombieZone);
  const hasFixedPoly = Boolean(isZombieSite && Array.isArray(site.polygon) && site.polygon.length >= 3);
  const dist = (isLargeExt || hasFixedPoly)
    ? getDistanceToLargeParkBoundary(state.lat, state.lng, site)
    : distMeters(state.lat, state.lng, site.lat, site.lng);
  const openNeedM = isLargeExt
    ? EXTRACTION_ENTRANCE_OPEN_M
    : (isRandomZombie ? (site.radiusM || RANDOM_ZOMBIE_RADIUS_M) : (isZombieSite ? (hasFixedPoly ? 5 : (site.radiusM || 120)) : 5));
  const keyMeta = getRequiredKeyMeta(v.difficulty, v.modeId);
  const reward = getModeReward(v.modeId, v.difficulty, true, Boolean(site.isTest));
  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const extCyc = isLargeExt ? getExtractionCycleInfo(now, site.id) : null;
  const zCloud = (isZombieSite || isRandomZombie) ? getZombieZoneDoc(site.id) : null;
  const nestPhaseKey = zCloud?.nestPhase || "dormant";
  const nestPhaseMeta = NEST_PHASE_META[nestPhaseKey] || NEST_PHASE_META.dormant;

  const pCdKey = getPersonalCooldownKey(v.modeId, site);
  const partyCdInfo = pCdKey ? checkPartyPersonalCooldown(state, v.modeId, site, false, now) : { ok: true, blockedMembers: [] };
  const isPartyOrSelfPersonalCd = Boolean(pCdKey && !partyCdInfo.ok);
  const isCooldownState = st.status === "cooldown" || isPartyOrSelfPersonalCd;

  if ($("dg-modal-title")) $("dg-modal-title").textContent = `${v.icon} ${site.name}`;
  if ($("dg-variant-badge")) $("dg-variant-badge").textContent = `${v.icon} ${v.label}`;
  if ($("dg-rotation-info")) {
    $("dg-rotation-info").textContent = isLargeExt
      ? `24H 開放 · ${extCyc.remainMin}分後轉${extCyc.isHard ? "普通" : "困難"}`
      : (isRandomZombie
        ? `12H 輪替 · 剩 ${fmtDuration(Math.max(0, (site.expiresAt || now) - now))}`
        : (isZombieSite ? `母巢：${nestPhaseMeta.icon} ${nestPhaseMeta.shortLabel}` : `輪替倒數 ${fmtDuration(getNextRotationMs(now))}`));
  }
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;
  if ($("dg-site-meta")) {
    const distLabel = isLargeExt
      ? (dist <= 0.5 ? "園區內部" : `距邊界 ${dist.toFixed(1)}m`)
      : (isRandomZombie
        ? `距中心 ${dist >= 1000 ? `${(dist / 1000).toFixed(2)}km` : `${Math.round(dist)}m`}（半徑 1.5km）`
        : (hasFixedPoly ? (dist <= 0.5 ? "場域內部" : `距邊界 ${dist.toFixed(1)}m`) : `距離 ${dist.toFixed(1)}m`));
    $("dg-site-meta").textContent = `${site.category || "公園"} · ${distLabel} · ${modeInfo.desc}`;
  }

  const statusEl = $("dg-site-status");
  if (statusEl) {
    statusEl.className = "dg-site-status";
    if (joinInfo.hasTeamSlot) { statusEl.classList.add("is-joinable"); statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）"; }
    else if (st.status === "cleared" && isRandomZombie) { statusEl.classList.add("is-cooldown"); statusEl.textContent = "狀態：本 12H 時段已清剿完畢，請等待下個時段輪替"; }
    else if (isPartyOrSelfPersonalCd) {
      statusEl.classList.add("is-cooldown");
      const names = (partyCdInfo.blockedMembers || []).map((c) => `${c.codename}(${fmtMMSS(c.leftMs)})`).join("、");
      statusEl.textContent = `狀態：個人 30 分鐘冷卻中 — ${names}（可使用${keyMeta.name}免等）`;
    } else if (st.status === "cooldown") {
      statusEl.classList.add("is-cooldown");
      statusEl.textContent = `狀態：進出鎖定 4 小時中（剩 ${fmtDuration(st.cooldownLeftMs)}）`;
    } else if (st.status === "active") { statusEl.classList.add("is-active"); statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`; }
    else if (site.isTest) statusEl.textContent = "狀態：測試副本（無獎勵・結束自動回復原狀態）";
    else if (isRandomZombie) {
      const curK = Math.max(0, Number(zCloud?.totalKills || site.totalKills || 0));
      const goalK = Number(site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
      statusEl.textContent = dist <= openNeedM
        ? `狀態：已位於 1.5km 感染區內，可投入合作清剿（全區進度 ${Math.min(curK, goalK)}/${goalK} · 禁 PvP）`
        : `狀態：需進入 1.5km 感染區內才可投入合作清剿`;
    } else if (isZombieSite) {
      const curK = Math.max(0, Number(zCloud?.totalKills || 0));
      const needK = Number(site.unlockKills || FIXED_NEST_UNLOCK_KILLS);
      statusEl.textContent = dist <= openNeedM
        ? `狀態：已進入清剿場域 · 母巢【${nestPhaseMeta.icon}${nestPhaseMeta.label}】（破膜進度 ${Math.min(curK, needK)}/${needK} · 可 PvP）`
        : `狀態：需進入場域${hasFixedPoly ? "邊界 5m 內" : ` ${openNeedM}m 內`}開啟喪屍清剿`;
    } else if (isLargeExt) statusEl.textContent = dist <= openNeedM ? `狀態：可立即突圍 [${extCyc.label}]（禁買賣・結束個人冷卻 30 分）` : `狀態：大型公園突圍 24H 開放 [${extCyc.label}]（走近任一邊界 3m 開啟）`;
    else statusEl.textContent = dist <= openNeedM ? "狀態：已進入 5m 內，可立即挑戰（進出皆鎖 4 小時）" : "狀態：需走近至 5m 內開啟（進出皆鎖 4 小時）";
  }

  if ($("dg-reward-box")) {
    if (site.isTest) $("dg-reward-box").innerHTML = "🧪 <b>測試副本模式</b>：無實際獎勵與寶箱，結束無論成敗<b>自動回復測試前血量、護甲、護盾、彈藥與消耗品</b>。";
    else if (isRandomZombie) $("dg-reward-box").innerHTML = `☣️ <b>12H 區域合作清剿（1.5km 純 PvE · 禁 PvP）</b>：單人／組隊皆可，依<b>擊殺數 × 怪物階級</b>貢獻分配獎勵（最高 +420幣/+60分/零件/藍圖）；結束後個人冷卻 30 分鐘（可用🔑初階鑰匙跳過）。`;
    else if (isZombieSite) $("dg-reward-box").innerHTML = `🧟 <b>固定據點喪屍母巢（PvPvE）</b>：單人／組隊皆可，場內開放 PvP 且禁一鍵撤出！共用進度解鎖母巢 3 型態，擊破領保底獎勵並掉落實體箱爭奪；結束後個人冷卻 30 分鐘（可用🗝️高階鑰匙跳過）。`;
    else if (isLargeExt) $("dg-reward-box").innerHTML = `🌲 <b>突圍規則</b>：單人／組隊皆可，無限回合刷怪（4h普通T1~T4 / 2h困難T5~T7），內含補給與專屬配件掉落，走到撤出口 10m 內安全撤離；結束後個人冷卻 30 分鐘（可用🗝️高階鑰匙跳過）。`;
    else {
      const partName = v.difficulty === "hell" ? "T3~T5 高階細項零件＋T3/T4藍圖" : (v.difficulty === "hard" ? "T2~T4 細項零件＋T2/T3藍圖" : "T1~T3 細項零件＋T1/T2藍圖");
      $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b> · 🪖 頭盔 · 🔩 ${partName}${v.difficulty === "hell" ? " · 💎機率掉祕石" : ""}`;
    }
  }

  const keyRow = $("dg-key-row"), ownedKey = state.inv[keyMeta.keyId] || 0;
  if (keyRow) {
    keyRow.classList.toggle("hidden", !isCooldownState);
    if ($("dg-key-label")) $("dg-key-label").innerHTML = `${keyMeta.icon} 持有${keyMeta.name}：<b id="dg-key-count">${ownedKey}</b> 把`;
    if ($("dg-key-hint")) $("dg-key-hint").textContent = pCdKey ? "組隊免等須冷卻中成員每人消耗 1 把" : "組隊免等須每人消耗 1 把";
  }
  const keyStartBtn = $("btn-dg-start-key");
  if (keyStartBtn) {
    keyStartBtn.classList.toggle("hidden", !isCooldownState);
    keyStartBtn.textContent = `${keyMeta.icon} 消耗 1 把${keyMeta.name}立即開打`;
  }
  const hideStart = isCooldownState || st.status === "cleared" || joinInfo.hasTeamSlot;
  $("btn-dg-join")?.classList.toggle("hidden", !joinInfo.hasTeamSlot);
  $("btn-dg-start")?.classList.toggle("hidden", hideStart);
  openModal("modal-dungeon");
}

async function enterDungeon(useKey = false, isJoin = false) {
  if (!selectedDungeonSite) return;
  if (isCustomRoomActive(state)) { showToast("⚔️ 自訂對戰房進行中無法進入副本", 2000); return; }
  if (isSkirmishActive()) { showToast("⚡ 請先完成或撤出目前的遭遇戰再進入副本", 2000); return; }
  if (isZombieHordeActive()) { showToast("🧟 請先撤離目前的喪屍圍城再進入副本", 2000); return; }
  const site = selectedDungeonSite, now = nowMs(), v = getSiteVariant(site, now);
  const res = isJoin
    ? { ok: true, runId: getSiteStatus(site, state, now).slot?.runId || `join_${now}` }
    : await tryClaimSiteSlot(db, fb, site, v.modeId, v.difficulty, useKey, state);
  if (!res.ok) { showToast(`⚠️ ${res.error}`, 2800); return; }
  if (res.consumedKey && res.consumedKeyId && !state.devTestMode) state.inv[res.consumedKeyId] = Math.max(0, (state.inv[res.consumedKeyId] || 0) - 1);

  state.preDungeonVitals = { hp: state.hp, armorHp: state.armorHp };
  state.testSnapshot = site.isTest ? createVitalsSnapshot() : null;
  state.dungeonDownOrigin = null;
  state.shieldOn = false; state.preRaidLoadoutIds = state.loadoutIds.slice();
  state.raidFoundWeapons = []; state.raidFoundMods = [];

  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const spawnLat = (v.modeId === "extraction" || v.modeId === "zombie" || v.modeId === "random_zombie") ? state.lat : site.lat;
  const spawnLng = (v.modeId === "extraction" || v.modeId === "zombie" || v.modeId === "random_zombie") ? state.lng : site.lng;
  const teamCount = getDungeonTeamCount(now);
  const activeFloor = getSelfFloor();
  const zCloud = (v.modeId === "zombie" || v.modeId === "random_zombie") ? getZombieZoneDoc(site.id) : null;

  state.inDungeon = true;
  state.dungeon = {
    site, variant: v, modeId: v.modeId, difficulty: v.difficulty, runId: res.runId,
    wave: 1, maxWaves: modeInfo.waves || 1, isHost: !isJoin, teamCount,
    prevCooldownUntil: res.prevCooldownUntil || 0, spectating: false, wipeEndAt: 0, lootReady: false,
    sharedKills: Math.max(0, Number(zCloud?.totalKills || 0)),
    sharedScore: Math.max(0, Number(zCloud?.totalScore || 0)),
    myContribScore: Math.max(0, Number(zCloud?.contributors?.[state.uid] || 0)),
    myNestDmg: 0,
    nestSettled: false,
    coopSettled: false,
    nextNestRespawnAt: 0,
  };
  state.dungeonEnemies = buildWaveMobs(v.modeId, v.difficulty, 1, spawnLat, spawnLng, teamCount, activeFloor, now);

  if (!site.isTest) {
    if (v.modeId === "extraction") recordMissionProgress(state, "enter_extraction", 1);
    else if (v.modeId === "zombie") recordMissionProgress(state, "enter_fixed_zombie", 1);
  }

  closeAllModals(); closeTacMap(); playTone("hit");
  const teamTag = teamCount > 1 ? `（${teamCount} 人組隊動態難度）` : "";
  const extraHint = v.modeId === "random_zombie"
    ? "已切換至 1.5km 合作 PvE 位面（禁 PvP），隨時可撤回一般世界！"
    : (v.modeId === "zombie"
      ? "場內開放 PvP，累積清剿破除喪屍母巢護膜！"
      : (site.isTest ? "（測試模式：結束自動回復狀態）" : "副本中禁止買賣，清剿敵軍！"));
  showToast(`${v.icon} 已進入「${site.name}」${v.label}${teamTag}！${extraHint}`, 2800);
  updateHudDom(); syncSelf(true);
}

function settleRaidGearOnExtract() {
  const bag = Array.isArray(state.lootBag) ? state.lootBag : [];
  const remain = [];
  let newWeapons = 0, newMods = 0, dupCoins = 0;

  bag.forEach((it) => {
    if (!it) return;
    if (it.kind === "raidWeapon" && it.weaponId) {
      if (state.ownedWeapons.includes(it.weaponId)) dupCoins += Math.max(80, Number(it.sellCoins || 150));
      else { state.ownedWeapons.push(it.weaponId); newWeapons += 1; }
      return;
    }
    if (it.kind === "raidMod" && it.modId) {
      if (state.ownedMods.includes(it.modId)) dupCoins += Math.max(35, Number(it.sellCoins || 60));
      else { state.ownedMods.push(it.modId); newMods += 1; }
      return;
    }
    remain.push(it);
  });

  state.lootBag = remain;
  if (dupCoins > 0 && !state.devTestMode) state.coins += dupCoins;
  const parts = [];
  if (newWeapons > 0) parts.push(`🔫新槍x${newWeapons}入庫`);
  if (newMods > 0) parts.push(`🔧新配件x${newMods}入庫`);
  if (dupCoins > 0) parts.push(`重複折現+${dupCoins}幣`);
  return parts.join(" · ");
}

async function exitDungeon(cleared = false, failedPenalty = false) {
  if (!state.inDungeon || !state.dungeon) return;
  const dg = state.dungeon, isTest = Boolean(dg.site?.isTest);
  const isCustomSettledZombie = dg.modeId === "random_zombie" || dg.modeId === "zombie";

  if (isTest) {
    if (state.testSnapshot) { applyVitalsSnapshot(state.testSnapshot); state.testSnapshot = null; }
    playTone("loot");
    showToast(`🧪 測試副本「${dg.variant.label}」結束：血甲、護盾、彈藥與消耗品已全數回復（附 5 秒保護）！`, 2800);
  } else if (cleared && !isCustomSettledZombie) {
    if (dg.modeId === "tower") recordMissionProgress(state, "clear_tower", 1);
    else if (dg.modeId === "boss") recordMissionProgress(state, "clear_boss", 1);
    else if (dg.modeId === "airdrop") recordMissionProgress(state, "clear_airdrop", 1);

    if (state.raidFoundWeapons.length > 0) state.ownedWeapons = Array.from(new Set([...state.ownedWeapons, ...state.raidFoundWeapons]));
    if (state.raidFoundMods.length > 0) state.ownedMods = Array.from(new Set([...state.ownedMods, ...state.raidFoundMods]));
    const gearSummary = settleRaidGearOnExtract();
    const rw = getModeReward(dg.modeId, dg.difficulty, dg.isHost, false);
    state.coins += rw.coins; state.points += rw.pts;

    const tb = ensureTierBlueprints();
    const extraPart = Math.random() < Number(state.medalPerks?.extraPartChance || 0) ? 1 : 0;
    let bpTxt = "";
    if (dg.difficulty === "hell") {
      grantRandomCraftParts(state, 5 + extraPart, 5, 3);
      if (Math.random() < 0.45) { tb.t4 += 1; bpTxt = "📜T4藍圖x1"; } else { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
    } else if (dg.difficulty === "hard") {
      grantRandomCraftParts(state, 4 + extraPart, 4, 2);
      if (Math.random() < 0.35) { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; } else { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
    } else {
      grantRandomCraftParts(state, 3 + extraPart, 3, 1);
      if (Math.random() < 0.35) { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; } else { tb.t1 += 1; bpTxt = "📜T1藍圖x1"; }
    }
    const hellStoneRoll = dg.difficulty === "hell" && Math.random() < 0.65 ? (Math.random() < 0.35 ? 2 : 1) : 0;
    state.techStones += hellStoneRoll;
    const hTier = dg.difficulty === "hell" ? 3 : (dg.difficulty === "hard" ? 2 : 1);
    const hMeta = HELMET_TIERS[hTier];
    state.helmetTier = hTier; state.helmetMaxHp = Math.max(state.helmetMaxHp || 0, hMeta.maxHp); state.helmetHp = state.helmetMaxHp;
    if (state.preDungeonVitals) { state.hp = Math.max(state.hp, state.preDungeonVitals.hp); state.armorHp = Math.max(state.armorHp, state.preDungeonVitals.armorHp); }
    if (rw.dropMax > 0) rollRandomDropItems(rw.dropMin, rw.dropMax).forEach((d) => { state.inv[d.id] = (state.inv[d.id] || 0) + 1; });
    if (dg.site?.isAirdrop) removeActiveAirdrop();
    playTone("loot");
    showToast(
      `🎉 ${dg.modeId === "extraction" ? "安全撤離" : "通關"}「${dg.site.name}」！＋${rw.coins}幣 / 🪖${hMeta.name} / ${bpTxt}${gearSummary ? ` / ${gearSummary}` : ""}${hellStoneRoll > 0 ? ` ＋💎祕石x${hellStoneRoll}` : ""}（附 5 秒保護）`,
      3800
    );
    renderSupplyStrip();
  } else if (failedPenalty) {
    if (Array.isArray(state.preRaidLoadoutIds) && state.preRaidLoadoutIds.length === 3) {
      state.loadoutIds = state.preRaidLoadoutIds.slice();
      state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
      clampAllSlotAmmo();
    }
    state.lootBag = (state.lootBag || []).filter((it) => isNoDropHonorItem(it));
  }

  state.raidFoundWeapons = []; state.raidFoundMods = []; state.preRaidLoadoutIds = null; state.preDungeonVitals = null;
  state.dungeonDownOrigin = null;
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, { runId: dg.runId, failedPenalty });
  if (!isTest && state.hp <= 0) { state.hp = MAX_HP; state.armorHp = Math.max(state.armorHp, 100); }

  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + FORCE_PROTECT_MS);
  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  $("boss-warn-banner")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden");
  $("btn-extract-now")?.classList.add("hidden");
  clampAllSlotAmmo();
  captureAcLedger(); renderWeaponStrip(); syncDungeonMapPins(); updateHudDom(); syncSelf(true);
}

// ── Switch 左手 - 鍵一鍵退出分流（對戰房中直接安全退房；嚴格排除大型公園突圍與固定據點喪屍清剿） ──
function handleGamepadExitDungeon() {
  if (isCustomRoomActive(state)) {
    leaveCustomRoom(false);
    return true;
  }
  if (isSkirmishActive() || isZombieHordeActive()) {
    abandonActiveMission(state);
    return true;
  }
  if (state.inDungeon && state.dungeon) {
    const isOpenPvp = Boolean(
      state.dungeon.modeId === "extraction"
      || state.dungeon.site?.isZombieClearSite
    );
    if (isOpenPvp) {
      showToast("🚫 大型公園突圍與固定據點喪屍清剿屬開放 PvP 場域，禁止一鍵撤出！", 2200);
      return true;
    }
    exitDungeon(false, false);
    return true;
  }
  return false;
}

// ── AI 命中率與命中部位計算 ──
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

function stepFieldMobsAi(now, dt) {
  if (state.inDungeon || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  if (state.manualRevivePending || now < (state.deadUntil || 0)) return;
  const isIndoor = state.aiMode === "indoor";
  const myFloor = getSelfFloor();
  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng, floor: myFloor }];

  for (const mob of state.dungeonEnemies) {
    if (!mob || mob.hp <= 0 || mob.isNest || now < (mob.stunUntil || 0)) continue;
    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, null, now, dt, { isIndoor });
    if (isIndoor && Math.round(Number(mob.floor ?? 1)) !== myFloor) continue;
    if (now >= (mob.nextAttackAt || 0) && picked.dist <= (mob.range || 45)) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      mob.lastAttackAt = now;
      playEnemyAttackSfx(mob, now);
      if (Math.random() <= calcMobHitChance(mob, picked.dist)) {
        applyPlayerDamage(mob.dmg || 9, mob.name || "遭遇戰敵軍", resolveMobHitZone(mob), { isPve: true });
      }
    }
  }
}

function stepDungeonAi(now, dt) {
  if (!state.inDungeon || !state.dungeon) { stepFieldMobsAi(now, dt); return; }
  const dg = state.dungeon;
  if (dg.spectating) {
    if (state.dungeonDownOrigin && Number.isFinite(state.dungeonDownOrigin.lat) && Number.isFinite(state.dungeonDownOrigin.lng)) {
      const movedM = distMeters(state.dungeonDownOrigin.lat, state.dungeonDownOrigin.lng, state.lat, state.lng);
      if (movedM > DUNGEON_DOWN_MOVE_EXIT_M) {
        showToast(`🏃 倒地期間移動超過 ${DUNGEON_DOWN_MOVE_EXIT_M}m（${Math.round(movedM)}m），已判定退出副本！`, 2800);
        exitDungeon(false, true);
        return;
      }
    }
    if (!dg.wipeEndAt) dg.wipeEndAt = now + DUNGEON_DOWN_WAIT_MS;
    const failCheck = checkDungeonFailCondition(state, now);
    const remSec = Math.max(0, Math.ceil((dg.wipeEndAt - now) / 1000));
    $("dg-spectate-bar")?.classList.add("hidden");
    $("dg-wipe-overlay")?.classList.remove("hidden");
    if ($("dg-wipe-title")) {
      $("dg-wipe-title").textContent = failCheck.isSolo ? "💀 副本倒地等待救援" : "💀 倒地等待隊友／玩家救援";
    }
    if ($("dg-wipe-timer")) $("dg-wipe-timer").textContent = String(remSec);
    if (now >= dg.wipeEndAt && !adState) {
      showToast("💀 30 秒救援時間結束，已撤出副本並進入整備狀態", 2400);
      exitDungeon(false, true);
    }
    return;
  }

  const curTeamCount = getDungeonTeamCount(now);
  if (curTeamCount > (dg.teamCount || 1)) {
    rescaleMobsForTeamCount(state.dungeonEnemies, dg.teamCount || 1, curTeamCount);
    dg.teamCount = curTeamCount;
    showToast(`👥 隊伍增至 ${curTeamCount} 人，敵軍強度已動態提升！`, 2000);
  }

  const isIndoor = state.aiMode === "indoor";
  const activeFloor = getSelfFloor();
  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0);
  if (aliveMobs.length === 0) {
    if (dg.modeId === "extraction" || dg.modeId === "zombie" || dg.modeId === "random_zombie") return;
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, dg.site.lat, dg.site.lng, dg.teamCount || 1, activeFloor, now);
      showToast(`⚔️ 第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 2200);
      return;
    }
    if (dg.site?.isAirdrop && !dg.lootReady) { dg.lootReady = true; showToast("📦 守衛已肅清！請走近空投箱 5m 內開啟寶箱", 2600); return; }
    if (!dg.site?.isAirdrop) exitDungeon(true, false);
    return;
  }

  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng, floor: activeFloor }];
  let bossCharging = false;
  for (const mob of aliveMobs) {
    if (mob.isNest || now < (mob.stunUntil || 0)) continue;
    if (mob.kind === "medic") {
      const healRes = stepMedicHeal(mob, aliveMobs, now);
      if (healRes?.healed) showToast(`⛑️ 醫護兵為 ${healRes.targetName} 回復 +${healRes.amount} HP`, 1500);
    }
    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, dg.site, now, dt, { isIndoor });

    if (isIndoor && Math.round(Number(mob.floor ?? 1)) !== activeFloor) continue;

    if (mob.isBoss) {
      if (mob.hp / Math.max(1, mob.maxHp) <= 0.35 && !mob.enraged) { mob.enraged = true; showToast("🔥 首領進入狂暴狀態！移速與攻速提升！", 2200); }
      if (Array.isArray(mob.summonMarks) && mob.summonMarks.length > 0 && mob.hp / Math.max(1, mob.maxHp) <= mob.summonMarks[0]) {
        mob.summonMarks.shift();
        state.dungeonEnemies.push(...buildBossSummonMobs(dg.difficulty, mob.lat, mob.lng, dg.teamCount || 1, activeFloor, now));
        showToast("⚠️ 首領召喚了增援部隊！", 2000);
      }
      if (mob.chargeEndAt && now >= mob.chargeEndAt) {
        mob.chargeEndAt = 0; mob.nextUltAt = now + 11000; mob.lastAttackAt = now;
        playTone("explosion");
        applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`, "torso", { isExplosive: true });
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) bossCharging = true;
      else if (now >= (mob.nextUltAt || 0) && picked.dist <= (mob.range || 55)) { mob.chargeEndAt = now + 2200; bossCharging = true; }
    }
    if (!mob.chargeEndAt && now >= (mob.nextAttackAt || 0) && picked.dist <= (mob.range || 45)) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      mob.lastAttackAt = now;
      playEnemyAttackSfx(mob, now);
      if (mob.kind === "jammer") state.spreadDeg = Math.min(12, state.spreadDeg + 2.4);
      if (Math.random() <= calcMobHitChance(mob, picked.dist)) {
        applyPlayerDamage(
          mob.dmg || 10, mob.name,
          resolveMobHitZone(mob),
          { isExplosive: mob.kind === "flamer" || mob.kind === "grenadier" }
        );
      }
    }
  }
  $("boss-warn-banner")?.classList.toggle("hidden", !bossCharging);
}

// ── PvP 面對面 12m 內差 1 層自動防呆偵測（跳出單鍵對齊提示） ──
function stepPvpFloorDesyncCheck(now) {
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
    if (d > 12) return;
    const rel = Math.abs(diffDeg(bearingDeg(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng), state.heading || 0));
    if (rel <= 35 && (hasPersonVisual || d <= 6.5) && d < bestDist) {
      bestDist = d;
      best = { uid, codename: e.codename || "對手", floor: eFloor, dist: d };
    }
  });

  state.pvpFloorDesyncCandidate = best;
}

function startAdFlow(mode = "recover") {
  const daily = ensureDailyReset(state);
  if (mode === "revive" && daily.adReviveCount >= AD_REVIVE_DAILY_MAX) { showToast(`📺 今日次數已用完`, 1800); return; }
  const overlay = $("ad-overlay");
  if (!overlay) return;
  overlay.classList.remove("hidden");
  adState = { mode, total: 15, remain: 15 };
  if ($("ad-card-title")) $("ad-card-title").textContent = "💰 30% 物資保險取回";
  if ($("ad-card-desc")) $("ad-card-desc").textContent = "完整觀看後將依 (個人或全隊戰利品總價值 × 30%) ÷ 組隊人數 撥發補償戰爭信用並安全撤離。";

  if (adTimerId) clearInterval(adTimerId);
  adTimerId = setInterval(() => {
    if (!adState) return;
    $("ad-pause-hint")?.classList.toggle("hidden", !document.hidden);
    if (document.hidden) return;
    adState.remain -= 1;
    if ($("ad-countdown")) $("ad-countdown").textContent = `剩餘 ${Math.max(0, adState.remain)} 秒`;
    if ($("ad-progress-fill")) $("ad-progress-fill").style.width = `${((adState.total - adState.remain) / adState.total) * 100}%`;
    if (adState.remain <= 0) {
      const doneMode = adState.mode;
      clearInterval(adTimerId); adTimerId = null; adState = null; overlay.classList.add("hidden");
      if (doneMode === "recover") {
        if (state.dungeon?.site?.isTest) { showToast("🧪 測試模式不發放保險補償", 1800); exitDungeon(false, true); return; }
        const bagSum = getLootBagSummary(state);
        const teamCount = Math.max(1, (state.partyKey ? getOnlineAllies(state, ACTIVE_WINDOW_MS, nowMs()).length : 0) + 1);
        const share = Math.max(15, Math.round((Math.max(60, bagSum.totalCoins + state.raidFoundWeapons.length * 120) * 0.30) / teamCount));
        state.coins += share; captureAcLedger(); playTone("loot");
        showToast(`💰 已透過廣告保險取回 30% 物資份額：＋${share} 戰爭信用（隊伍 ${teamCount} 人平分）`, 3200);
        exitDungeon(false, true);
      } else { daily.adReviveCount += 1; revivePlayer(50, Math.round(getEffectiveRiotMaxHp() * 0.5)); }
    }
  }, 1000);
}

function cancelAdRevive() { if (adTimerId) { clearInterval(adTimerId); adTimerId = null; } adState = null; $("ad-overlay")?.classList.add("hidden"); }

function revivePlayer(hp = MAX_HP, riotHp = getEffectiveRiotMaxHp()) {
  const now = nowMs();
  state.hp = hp; state.armorHp = Math.max(state.armorHp, 100);
  state.lastDamagedAt = hp < MAX_HP ? now : 0; state.hpRegenActive = false;
  state.lastKillerTaunt = null; showDeathTauntCard(null);
  if (state.hasRiotShield || state.devTestMode) { state.riotHp = riotHp; state.riotBrokenUntil = 0; }
  state.deadUntil = 0;
  state.manualRevivePending = false;
  state.dungeonDownOrigin = null;
  state.customRoomOobUntil = 0;
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + FORCE_PROTECT_MS);
  if (state.inDungeon && state.dungeon) { state.dungeon.spectating = false; state.dungeon.wipeEndAt = 0; }
  $("death-overlay")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden");
  playTone("loot");
  showToast(`✨ 已重返戰場！（${hp} HP · Armor ${state.armorHp} · 5 秒保護）`, 2200);
  updateHudDom(); syncSelf(true);
}

async function sendDevReviveEvent(targetUid, targetName = "玩家") {
  if (!state.devTestMode) { showToast("⚠️ 請先開啟測試權限才能協助他人復活", 1600); return; }
  if (!targetUid) return;
  if (targetUid === state.uid) { revivePlayer(MAX_HP, getEffectiveRiotMaxHp()); return; }
  if (!db || !fb?.addDoc || !fb?.collection) { showToast("⚠️ 雲端未連線，無法發送復活指令", 1600); return; }
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "revive", fromUid: state.uid, fromName: state.codename, toUid: targetUid, ts: nowMs(),
    });
    playTone("loot");
    showToast(`✨ 已向「${targetName}」發送立即復活指令！`, 2000);
  } catch (_) {
    showToast("⚠️ 發送復活指令失敗，請稍後重試", 1800);
  }
}

function syncDungeonMapPins() { setDungeonMarkers(buildDungeonMapMarkers(state, (site) => openDungeonSiteModal(site), nowMs())); }

// ── V11 11km 九宮格地理分區、國家視野資料與全球／五大洲排行 ──
async function updateGeoRegionState(force = false) {
  const newCell = calcGeoCell(state.lat, state.lng);
  const cellChanged = newCell !== state.geoCell;
  state.geoCell = newCell;
  state.geoNeighborCells = getNeighborGeoCells(state.lat, state.lng);
  if (!state.continent) state.continent = guessContinentByCoords(state.lat, state.lng);

  if (force || cellChanged || !state.countryCode || (nowMs() - (state.geoResolvedAt || 0)) > 6 * 60 * 60 * 1000) {
    try {
      const reg = await resolveGeoRegion(state.lat, state.lng, force);
      state.geoCell = reg.geoCell;
      state.geoNeighborCells = reg.neighborCells;
      state.countryCode = reg.countryCode;
      state.countryName = reg.countryName;
      state.continent = reg.continent;
      state.geoResolvedAt = nowMs();
    } catch (_) {}
  }

  if (state.inGame && db && newCell !== activeGeoCell) {
    attachPlayersListener();
    syncSelf(true);
  }
}

async function refreshCountryMapData(force = false) {
  if (!db || !fb?.collection || !fb?.getDocs || !fb?.query || !fb?.where) return;
  const now = nowMs();
  if (!force && now - lastCountryFetchMs < 25000) return;
  lastCountryFetchMs = now;

  if (!state.countryCode || state.countryCode === "GLOBAL") {
    await updateGeoRegionState(false);
  }
  const cc = state.countryCode;
  if (!cc || cc === "GLOBAL") return;

  try {
    const pSnap = await fb.getDocs(fb.query(fb.collection(db, "players"), fb.where("countryCode", "==", cc)));
    const nextMap = new Map();
    pSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || !d.uid || d.uid === state.uid || !d.online) return;
      if (Math.abs(now - (d.lastSeenMs || 0)) > CLOCK_SKEW_GRACE_MS) return;
      nextMap.set(d.uid, d);
    });
    state.countryPlayers = nextMap;

    const dSnap = await fb.getDocs(fb.collection(db, "dungeon_slots"));
    const slots = [];
    dSnap.forEach((docSnap) => {
      const s = docSnap.data();
      if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
      if (s.countryCode && s.countryCode !== cc) return;
      const isAct = s.status === "active" && (!s.expiresAt || now < s.expiresAt);
      const isCd = s.status === "cooldown" && s.cooldownUntil && now < s.cooldownUntil;
      if (isAct || isCd) slots.push(s);
    });
    state.countryDungeonSlots = slots;

    if (isTacMapOpen()) updateTacMap(state, true);
  } catch (_) {}
}

async function loadAndRenderRankModal(scope = "global") {
  currentRankScope = scope || "global";
  const list = $("rank-list");
  const infoEl = $("rank-scope-info");
  document.querySelectorAll("#rank-region-tabs [data-rank-scope]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rankScope === currentRankScope);
  });
  if (infoEl) infoEl.textContent = `${getContinentLabel(currentRankScope)} · ${t("rankLoading")}`;
  if (list) list.innerHTML = `<p class="muted" style="text-align:center;padding:18px 0;">${escHtml(t("rankLoading"))}</p>`;

  const now = nowMs();
  const cached = rankCache.get(currentRankScope);
  let rows = null;

  if (cached && (now - cached.ts) < 60000) {
    rows = cached.rows;
  } else {
    const mapByUid = new Map();
    const putRow = (uid, name, kills, pts, countryCode, continent, self, dead, isGoogle) => {
      if (!uid) return;
      mapByUid.set(uid, {
        uid, name: name || "特勤", kills: Number(kills || 0), pts: Number(pts || 0),
        countryCode: String(countryCode || ""), continent: String(continent || ""),
        self: Boolean(self), dead: Boolean(dead), isGoogle: Boolean(isGoogle),
      });
    };

    if (currentRankScope === "global" || state.continent === currentRankScope) {
      putRow(
        state.uid, state.codename, state.kills, state.points, state.countryCode, state.continent,
        true, state.manualRevivePending || now < (state.deadUntil || 0), Boolean(state.isGoogle || state.boundCodename)
      );
    }
    state.enemies.forEach((e) => {
      if (currentRankScope !== "global" && e.continent && e.continent !== currentRankScope) return;
      putRow(
        e.uid, e.codename, e.kills, e.points, e.countryCode, e.continent,
        false, (e.deadUntil || 0) > now || (e.hp ?? 100) <= 0, Boolean(e.isGoogle || e.boundCodename)
      );
    });

    if (db && fb?.collection && fb?.getDocs) {
      try {
        let q;
        if (currentRankScope === "global" && fb.orderBy && fb.limit) {
          q = fb.query(fb.collection(db, "players"), fb.orderBy("points", "desc"), fb.limit(60));
        } else if (fb.where) {
          q = fb.query(fb.collection(db, "players"), fb.where("continent", "==", currentRankScope));
        } else {
          q = fb.collection(db, "players");
        }
        const snap = await fb.getDocs(q);
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          if (!d || !d.uid) return;
          if (currentRankScope !== "global" && d.continent !== currentRankScope) return;
          const isGoogleAcct = Boolean(d.isGoogle || d.boundCodename);
          if (!isGoogleAcct && d.uid !== state.uid && (!d.lastSeenMs || (now - d.lastSeenMs) > GUEST_EXPIRE_MS)) {
            return;
          }
          putRow(
            d.uid, d.codename, d.kills, d.points, d.countryCode, d.continent,
            d.uid === state.uid,
            Boolean(d.online && ((d.deadUntil || 0) > now || (d.hp ?? 100) <= 0)),
            isGoogleAcct
          );
        });
      } catch (_) {}
    }

    rows = Array.from(mapByUid.values())
      .sort((a, b) => (b.pts - a.pts) || (b.kills - a.kills))
      .slice(0, 30);
    rankCache.set(currentRankScope, { ts: now, rows });
  }

  if (infoEl) {
    const myFlag = getCountryFlag(state.countryCode);
    infoEl.textContent = `${getContinentLabel(currentRankScope)} · Top ${rows.length}（已過濾 30 天未登入遊客 · 本人 ${myFlag} ${state.countryCode || "--"}）`;
  }
  if (!list) return;
  if (!rows.length) {
    list.innerHTML = `<p class="muted" style="text-align:center;padding:18px 0;">${escHtml(t("rankEmpty"))}</p>`;
    return;
  }

  list.innerHTML = rows.map((r, i) => {
    const flag = r.countryCode ? `${getCountryFlag(r.countryCode)} ` : "";
    const deadTag = r.dead ? " 💀倒地" : "";
    const acctBadge = r.isGoogle
      ? `<span style="display:inline-block;padding:1px 5px;margin-left:5px;border-radius:4px;font-size:10px;font-weight:800;background:rgba(56,189,248,0.22);color:#7dd3fc;border:1px solid rgba(56,189,248,0.55);vertical-align:middle;">G</span>`
      : `<span style="display:inline-block;padding:1px 5px;margin-left:5px;border-radius:4px;font-size:10px;font-weight:700;background:rgba(148,163,184,0.16);color:#94a3b8;border:1px solid rgba(148,163,184,0.35);vertical-align:middle;">遊客</span>`;
    const revBtn = state.devTestMode
      ? `<button type="button" class="btn-mini accent js-dev-revive" data-uid="${escHtml(r.uid)}" data-name="${escHtml(r.name)}">✨ 復活</button>`
      : "";
    return `<div class="rank-row"><span>#${i + 1} ${r.self ? "★ " : ""}${flag}${escHtml(r.name)}${acctBadge}${deadTag}</span><span style="display:inline-flex;align-items:center;gap:6px;"><b>${r.pts} 分 · ${r.kills} 殺</b>${revBtn}</span></div>`;
  }).join("");

  if (state.devTestMode) {
    list.querySelectorAll(".js-dev-revive").forEach((btn) => {
      btn.addEventListener("click", () => sendDevReviveEvent(btn.dataset.uid, btn.dataset.name));
    });
  }
}

// ── 玩家即時同步（含自訂對戰房位面 customRoomId / customRoomTeam） ──
async function syncSelf(force = false, fastFire = false) {
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return;
  const now = nowMs();
  const customRoomId = String(state.customRoomId || "");
  const customRoomTeam = String(state.customRoomTeam || "");

  if (fastFire && !force) {
    if (now - lastFastSyncMs < 260) { state.syncSkipped += 1; return; }
    lastFastSyncMs = now;
    const inIndoorCqb = state.aiMode === "indoor";
    const effectiveFloor = inIndoorCqb ? Math.round(Number(state.floor || 1)) : 1;
    const curW = getCurrentWeapon();
    const weaponModel = state.riotActive ? (getSlotWeapon(2)?.modelId || "pistol") : (curW?.modelId || "rifle");
    try {
      await fb.setDoc(fb.doc(db, "players", state.uid), {
        lat: Number(state.lat.toFixed(6)),
        lng: Number(state.lng.toFixed(6)),
        heading: Math.round(state.heading),
        floor: effectiveFloor,
        hp: Math.round(state.hp),
        armorHp: Math.round(state.armorHp),
        riotActive: Boolean(state.riotActive),
        riotHp: Math.round(state.riotHp),
        weaponModel,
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
      state.lastSyncErr = "";
    } catch (err) {
      state.lastSyncErr = String(err?.code || err?.message || "sync_failed").slice(0, 40);
    }
    return;
  }

  verifyAntiTamperIntegrity();
  if (!force && now - lastSyncMs < 2400) { state.syncSkipped += 1; return; }
  lastSyncMs = now;
  lastFastSyncMs = now;
  ensureApparelState(state);
  ensureMissionsState(state, now);
  const npcSafe = isNpcSafeModeActive();
  const inExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const extractionSiteId = inExtraction ? String(state.dungeon?.site?.id || "") : "";
  const inRandomZombie = isSelfInRandomZombie();
  const inIndoorCqb = state.aiMode === "indoor";
  const effectiveFloor = inIndoorCqb ? Math.round(Number(state.floor || 1)) : 1;
  const curW = getCurrentWeapon();
  const weaponModel = state.riotActive ? (getSlotWeapon(2)?.modelId || "pistol") : (curW?.modelId || "rifle");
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

  try {
    const rawPayload = state.devTestMode
      ? {
          uid: state.uid, sessionId: state.sessionId, codename: state.codename,
          isGoogle: Boolean(state.isGoogle), boundCodename: state.boundCodename || "",
          online: state.inGame, spectating,
          lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)), accuracy: Math.round(state.accuracy),
          geoCell, countryCode, countryName, continent,
          groundElev: groundElevVal, heading: Math.round(state.heading), floor: effectiveFloor,
          moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          hp: Math.round(state.hp), armorHp: Math.round(state.armorHp),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), bagTier: state.bagTier,
          riotActive: state.riotActive, riotHp: Math.round(state.riotHp),
          weaponModel, customRoomId, customRoomTeam,
          lastFireAt: state.lastFireAt, fireSeq: state.fireSeq,
          fireToLat, fireToLng, fireToFloor,
          fireSilenced: Boolean(state.lastFireSilenced),
          fireWeaponId: String(state.lastFireWeaponId || ""),
          fireAuto: Boolean(state.lastFireAuto),
          shieldOn: isProtectionActive(now) || npcSafe, npcSafe, inExtraction, extractionSiteId, inRandomZombie, inIndoorCqb,
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking),
          clothingSig: state.clothingSig || null, killTaunt: state.killTaunt || null,
          appearance: state.appearance, equippedSkin: state.equippedSkin || "",
          equippedMedal: state.equippedMedal || "",
          personalDungeonCd: state.personalDungeonCd || {},
          keyCounts,
          lastSeenMs: now,
        }
      : {
          uid: state.uid, sessionId: state.sessionId, codename: state.codename,
          isGoogle: Boolean(state.isGoogle), boundCodename: state.boundCodename || "",
          online: state.inGame, spectating, lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)),
          accuracy: Math.round(state.accuracy), geoCell, countryCode, countryName, continent,
          groundElev: groundElevVal, heading: Math.round(state.heading),
          floor: effectiveFloor, moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          hp: Math.round(state.hp), armorHp: Math.round(state.armorHp), maxArmorHp: Math.round(state.maxArmorHp || MAX_ARMOR_HP),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), helmetMaxHp: Math.round(state.helmetMaxHp),
          hasRiotShield: Boolean(state.hasRiotShield),
          kills: state.kills, deaths: state.deaths, points: Math.max(0, Math.floor(state.points)),
          coins: Math.max(0, Math.floor(state.coins)),
          stashCoins: Math.max(0, Math.floor(state.stashCoins || 0)),
          starterClaimed: state.starterClaimed, starterMigratedV92: true, rockets: state.rockets, revives: 0,
          lotteryTicketMonth: state.lotteryTicketMonth || "", inv: state.inv, keyCounts,
          quickThrowables: state.quickThrowables, quickSupplies: ensureQuickSupplies(state),
          daily: state.daily || null, bagTier: state.bagTier, maxBagWeight: state.maxBagWeight,
          lootBag: state.lootBag.slice(0, 60), stash: state.stash.slice(0, STASH_MAX_SLOTS),
          appearance: state.appearance, ownedApparel: state.ownedApparel, equippedApparel: state.equippedApparel,
          ownedSkins: Array.isArray(state.ownedSkins) ? state.ownedSkins : [],
          equippedSkin: state.equippedSkin || "",
          missions: state.missions || null,
          ownedMedals: Array.isArray(state.ownedMedals) ? state.ownedMedals : [],
          equippedMedal: state.equippedMedal || "",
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
          shieldOn: isProtectionActive(now) || npcSafe, npcSafe, inExtraction, extractionSiteId, inRandomZombie, inIndoorCqb,
          riotActive: state.riotActive, riotHp: Math.round(state.riotHp),
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking), deadUntil: state.deadUntil,
          partyCode: state.partyCode, partyKey: state.partyKey, partyJoinedAt: state.partyJoinedAt,
          partyLeaderUid: state.partyLeaderUid, partyLeaderUpdatedAt: state.partyLeaderUpdatedAt,
          integritySig: makeIntegritySig(), lastSeenMs: now,
        };
    const finalPayload = sanitizeForFirestore(rawPayload);
    if (!state.isGoogle && !state.boundCodename) {
      finalPayload.guestExpireAt = fb?.Timestamp?.fromMillis
        ? fb.Timestamp.fromMillis(now + GUEST_EXPIRE_MS)
        : new Date(now + GUEST_EXPIRE_MS);
    } else {
      finalPayload.guestExpireAt = null;
    }
    await fb.setDoc(fb.doc(db, "players", state.uid), finalPayload, { merge: true });
    state.lastSyncErr = "";
  } catch (err) {
    state.lastSyncErr = String(err?.code || err?.message || "sync_failed").slice(0, 40);
  }
}

async function sendPvpHitEvent(targetUid, dmg, isHeadshot, hitZone = "torso", extra = {}) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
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
      fromCustomRoomId: String(state.customRoomId || ""),
      fromInExtraction, fromExtractionSiteId, fromInRandomZombie: false, fromInIndoorCqb: state.aiMode === "indoor", ts: nowMs(),
    });
  } catch (_) {}
}

async function sendPvpKillCreditEvent(killerUid) {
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
    });
  } catch (_) {}
}

async function sendPvpGrenadeVisualEvent(targetUid, g) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || !g || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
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
    });
  } catch (_) {}
}

async function sendPvpFlashEvent(targetUid, lat, lng) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid || (!isCustomRoomActive(state) && isSelfInRandomZombie())) return;
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "flash", fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      lat, lng, fromFloor: getSelfFloor(),
      fromCustomRoomId: String(state.customRoomId || ""),
      fromInExtraction, fromExtractionSiteId, fromInRandomZombie: false, fromInIndoorCqb: state.aiMode === "indoor", ts: nowMs(),
    });
  } catch (_) {}
}

// ── 11km 九宮格即時地理分區監聽 ──
function attachPlayersListener() {
  if (!db || !fb?.collection || !fb?.onSnapshot) return;
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} unsubPlayers = null; }

  const myCell = state.geoCell || calcGeoCell(state.lat, state.lng);
  const cells = getNeighborGeoCells(state.lat, state.lng);
  activeGeoCell = myCell;
  state.geoCell = myCell;
  state.geoNeighborCells = cells;

  const q = (fb.query && fb.where && cells.length > 0 && cells.length <= 10)
    ? fb.query(fb.collection(db, "players"), fb.where("geoCell", "in", cells))
    : fb.collection(db, "players");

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

function attachHitEventsListener() {
  if (unsubHitEvents) { try { unsubHitEvents(); } catch (_) {} unsubHitEvents = null; }
  if (!db || !fb?.collection || !fb?.query || !fb?.where || !fb?.onSnapshot || !state.uid) return;
  handledHitIds.clear();
  try {
    unsubHitEvents = fb.onSnapshot(fb.query(fb.collection(db, "hit_events"), fb.where("toUid", "==", state.uid)), (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type !== "added" || handledHitIds.has(chg.doc.id)) return;
        handledHitIds.add(chg.doc.id);
        const ev = chg.doc.data() || {};
        if ((ev.ts || 0) < (state.loginTs - CLOCK_SKEW_GRACE_MS)) return;

        if (ev.eventType === "revive") {
          revivePlayer(MAX_HP, getEffectiveRiotMaxHp());
          showToast(`✨ ${ev.fromName || "測試管理員"} 已協助你立即滿血復活！`, 2600);
          return;
        }

        if (ev.eventType === "syringe_revive") {
          if (state.inDungeon && state.dungeon?.spectating) {
            revivePlayer(50, getEffectiveRiotMaxHp());
            showToast(`💉 ${ev.fromName || "玩家"} 對你施打了復活針，已重返副本！`, 2600);
          }
          return;
        }

        if (ev.eventType === "pvp_kill") {
          if (isCustomRoomActive(state)) return;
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
            const allies = state.partyKey ? (getOnlineAllies(state, ACTIVE_WINDOW_MS, nowMs()).length + 1) : 1;
            const medalPvpMult = 1 + Math.max(0, Number(state.medalPerks?.pvpCoinBonus || 0));
            const shareCoins = Math.max(1, Math.round((Number(ev.coins || 30) * medalPvpMult) / allies));
            state.coins = (state.coins || 0) + shareCoins;
            captureAcLedger();
            playTone("kill");
            showToast(
              addPts > 0
                ? `🎯 擊倒 ${ev.fromName || "敵人"}！+${addPts} PvP 分（今日 ${daily.pvpKillPoints}/${PVP_DAILY_POINTS_CAP}）· +${shareCoins} 幣`
                : `🎯 擊倒 ${ev.fromName || "敵人"}！今日 PvP 積分已達上限 (${PVP_DAILY_POINTS_CAP}) · +${shareCoins} 幣`,
              2600
            );
            updateHudDom(); syncSelf(true);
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
        if (selfIndoor && ev.fromFloor != null && Math.round(Number(ev.fromFloor)) !== myFloor) return;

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
          if (isProtectionActive(now)) return;
          const fLat = ev.lat ?? state.lat, fLng = ev.lng ?? state.lng;
          if (isWallBlockedBetweenCoords(fLat, fLng, state.lat, state.lng, Boolean(ev.fromInIndoorCqb), selfIndoor, ev.fromFloor ?? myFloor, myFloor)) return;
          applyFlashEffectToSelf(fLat, fLng, now, ev.fromName || "特勤");
          return;
        }

        if (ev.isExplosive && Number.isFinite(ev.blastLat) && Number.isFinite(ev.blastLng)) {
          if (isWallBlockedBetweenCoords(ev.blastLat, ev.blastLng, state.lat, state.lng, Boolean(ev.fromInIndoorCqb), selfIndoor, ev.fromFloor ?? myFloor, myFloor)) return;
          const dBlast = distMeters(ev.blastLat, ev.blastLng, state.lat, state.lng);
          const bType = ev.blastType || (ev.isFragGrenade ? "frag" : "rocket");
          const maxR = (bType === "frag" ? FRAG_BLAST_M : (bType === "gl" ? 10 : ROCKET_BLAST_M)) * 1.45;
          if (dBlast <= maxR) {
            playBlastTinnitus({ type: bType, distM: dBlast, maxRadiusM: maxR, baseSec: BLAST_BASE_SEC });
          }
        }

        applyPlayerDamage(ev.dmg || 15, ev.fromName || "敵方特勤", ev.hitZone || (ev.headshot ? "head" : "torso"), {
          isPvp: true,
          isExplosive: Boolean(ev.isExplosive),
          isFragGrenade: Boolean(ev.isFragGrenade),
          fromUid: ev.fromUid || "",
          weaponName: ev.weaponName || "",
        });
      });
    }, () => {});
  } catch (_) {}
}

// ── HUD DOM 更新與輪盤配置 ──
function handleToggleShieldButton() {
  const now = nowMs();
  if (state.vehicleShieldOn) { showToast("🚗 載具移動保護中（40~180 km/h），降速後自動解除", 1600); return; }
  if (now < state.forcedShieldUntil) { showToast(`🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s），無法關閉`, 1600); return; }
  if (!state.shieldOn) {
    if (state.inDungeon || isCustomRoomActive(state)) { showToast("🚫 副本與對戰房進行中禁止開啟自動保護裝置", 1800); return; }
    if (now < state.shieldLockUntil) { showToast(`🔒 戰鬥鎖定中，剩餘 ${fmtMMSS(state.shieldLockUntil - now)} 才可開啟自動保護`, 2000); return; }
    state.shieldOn = true; showToast("🛡️ 已開啟自動保護裝置（點射擊鍵可快捷解除）", 1600);
  } else {
    state.shieldOn = false; showToast("⚔️ 已關閉自動保護裝置，恢復作戰", 1400);
  }
  updateHudDom(); syncSelf(true);
}

function syncRadialLayout() {
  const leftSlot = $("slot-radial-left"), rightSlot = $("slot-radial-right");
  const gadWrap = $("radial-gadget-wrap"), supWrap = $("radial-supply-wrap");
  if (!leftSlot || !rightSlot || !gadWrap || !supWrap) return;
  if (state.swapRadials) {
    if (leftSlot.firstElementChild !== supWrap) leftSlot.appendChild(supWrap);
    if (rightSlot.firstElementChild !== gadWrap) rightSlot.appendChild(gadWrap);
  } else {
    if (leftSlot.firstElementChild !== gadWrap) leftSlot.appendChild(gadWrap);
    if (rightSlot.firstElementChild !== supWrap) rightSlot.appendChild(supWrap);
  }
  if (leftSlot.firstElementChild) leftSlot.firstElementChild.dataset.side = state.leftHand ? "right" : "left";
  if (rightSlot.firstElementChild) rightSlot.firstElementChild.dataset.side = state.leftHand ? "left" : "right";
}

function updateMissionTrackerDom(now) {
  const box = $("mission-tracker");
  if (!box) return;
  const mt = (!state.inDungeon && !isCustomRoomActive(state) && !state.tutorial?.active) ? getActiveMissionTracker(state, now) : null;
  if (!mt) { box.classList.add("hidden"); return; }
  box.classList.remove("hidden");
  box.classList.toggle("is-bounty", mt.kind === "bounty");
  box.classList.toggle("is-skirmish", mt.kind === "skirmish");
  if ($("mt-badge")) $("mt-badge").textContent = mt.badge;
  if ($("mt-title")) $("mt-title").textContent = mt.title;
  if ($("mt-hint")) $("mt-hint").textContent = mt.stepHint;
  if ($("mt-reward")) $("mt-reward").textContent = mt.rewardText;
  if ($("mt-dist")) $("mt-dist").textContent = `${mt.arrow} ${mt.dirLabel} ${mt.distM}m`;
  if ($("mt-progress-fill")) $("mt-progress-fill").style.width = `${mt.progressPct}%`;
}

function updateGamepadStatusDom(status = getGamepadStatus()) {
  const el = $("gamepad-status-text");
  if (!el) return;
  if (!status.connected) {
    el.textContent = "🎮 手把狀態：未偵測到手把（配對後按任意鍵即自動啟用，Switch 右手把 + 開任務）";
  } else {
    const modeTag = status.isSplitDual ? "雙分離手把已合併" : (status.isMiniPad ? "單手迷你模式" : "標準手把模式");
    el.textContent = `🎮 已連線：${status.names.join(" + ")}（${modeTag} · + 任務 / - 撤退）`;
  }
}

function updateHudDom() {
  const now = nowMs();
  const inCustomRoom = isCustomRoomActive(state);
  hudDirty = false;
  lastHudDomMs = now;

  if ($("player-name")) {
    const devTag = state.devTestMode ? (state.devGodMode ? " ✨" : " 🛠️") : "";
    const eqMedal = state.equippedMedal ? getMedalMeta(state.equippedMedal) : null;
    const medalPrefix = eqMedal ? `${eqMedal.icon} ` : "";
    $("player-name").textContent = medalPrefix + (state.helmetHp > 0 ? `${state.codename} 🪖` : state.codename) + devTag;
  }

  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  if ($("hp-num")) $("hp-num").textContent = `${Math.round(state.hp)}/${MAX_HP}${state.hpRegenActive ? " 💚" : ""}`;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, MAX_HP)}%`;
  if ($("hud-armor-num")) $("hud-armor-num").textContent = `${Math.round(state.armorHp ?? 0)}/${maxArm}`;
  if ($("hud-armor-fill")) $("hud-armor-fill").style.width = `${clamp(((state.armorHp ?? 0) / Math.max(1, maxArm)) * 100, 0, 100)}%`;

  const covPill = $("hud-cover-pill");
  if (covPill) {
    if (state.aiMode === "indoor") { covPill.className = "cover-pill"; covPill.textContent = `🏠 ${formatFloorLabel(state.floor || 1)}`; }
    else if (state.inCover && !state.peeking) { covPill.className = "cover-pill"; covPill.textContent = "🧱 隱蔽"; }
    else if (state.peeking) { covPill.className = "cover-pill peeking"; covPill.textContent = "👀 露頭"; }
    else covPill.className = "cover-pill hidden";
  }
  $("cover-banner")?.classList.toggle("hidden", !(state.coverSystemEnabled && state.aiMode !== "indoor" && state.inCover && !state.peeking));

  const bagSum = getCachedBagSummary(now);
  const debuffPill = $("hud-debuff-pill");
  if (debuffPill) {
    const debuffs = [];
    if (state.hp > 0 && state.hp < 35) debuffs.push("💓殘血抖動");
    if (now < (state.flashBlindUntil || 0)) debuffs.push("⚡致盲");
    if (now < (state.crippledUntil || 0)) debuffs.push("🦵致殘");
    if (bagSum.pct >= 85) debuffs.push("🏋️超重");
    debuffPill.classList.toggle("hidden", debuffs.length === 0);
    if (debuffs.length > 0) debuffPill.textContent = debuffs.join(" ");
  }

  const bagBtn = $("btn-bag-dock");
  if (bagBtn) {
    bagBtn.classList.remove("wt-green", "wt-yellow", "wt-red");
    bagBtn.classList.add(bagSum.pct >= 85 ? "wt-red" : (bagSum.pct >= 60 ? "wt-yellow" : "wt-green"));
  }
  if ($("hud-weight-pill")) $("hud-weight-pill").textContent = `${Number(bagSum.totalWeight).toFixed(1)}kg · ${bagSum.pct}%`;

  $("floor-ctrl-wrap")?.classList.add("hidden");
  if ($("hud-floor")) $("hud-floor").textContent = formatFloorLabel(state.floor || 1);
  if ($("set-floor-val")) $("set-floor-val").textContent = formatFloorLabel(state.floor || 1);
  if ($("set-max-floor-val")) $("set-max-floor-val").textContent = `${Math.max(1, Number(state.maxFloor || 1))}F`;
  if ($("set-min-floor-val")) {
    const minB = Math.max(0, Number(state.minBasement || 0));
    $("set-min-floor-val").textContent = minB > 0 ? `B${minB}F` : "無";
  }

  if (now - lastPortalSummaryMs >= 750 || lastPortalSummaryMs === 0) {
    lastPortalSummaryMs = now;
    syncAiModeUi();
    $("settings-floor-ctrl")?.classList.remove("hidden");
    if ($("ai-portal-summary")) {
      const portals = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
      const sug = detectEnvironmentSuggestion(false);
      const sugLabel = sug.mode === "indoor" ? "室內" : "室外";
      if (portals.length > 0) {
        const pTxt = portals.map((p) => `${p.label}(${formatFloorLabel(p.floor || state.floor || 1)})`).join("、");
        $("ai-portal-summary").textContent = `AI 統一判定：${sugLabel}（${sug.reason}） · 轉換點：${pTxt}`;
      } else {
        $("ai-portal-summary").textContent = `AI 統一判定：${sugLabel}（${sug.reason}） · 門框／樓梯轉換點待掃描`;
      }
    }
  }

  const floorSyncBtn = $("btn-pvp-floor-sync");
  if (floorSyncBtn) {
    const cand = state.pvpFloorDesyncCandidate;
    if (cand && state.aiMode === "indoor" && !state.inDungeon) {
      floorSyncBtn.classList.remove("hidden");
      floorSyncBtn.textContent = `⚠️ 疑似與「${cand.codename}」同層誤差 · 對齊至 ${formatFloorLabel(cand.floor)}`;
    } else {
      floorSyncBtn.classList.add("hidden");
    }
  }

  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) {
    if (inCustomRoom) {
      const rmCnt = Object.keys(state.customRoom?.players || {}).length || 1;
      $("hud-online").textContent = `⚔️ 房 #${state.customRoomId} (${rmCnt}人)`;
    } else {
      const flag = state.countryCode && state.countryCode !== "GLOBAL" ? `${getCountryFlag(state.countryCode)} ` : "";
      $("hud-online").textContent = `${flag}分區 ${state.enemies.size + 1}`;
    }
  }

  const crBtn = $("btn-custom-room");
  if (crBtn) {
    crBtn.classList.toggle("hidden", Boolean(state.inDungeon));
    crBtn.textContent = inCustomRoom ? `⚔️ 房 #${state.customRoomId}` : "⚔️ 對戰房";
  }

  const skBtn = $("btn-skirmish");
  if (skBtn) {
    const quickActive = isSkirmishActive() || isZombieHordeActive();
    skBtn.classList.toggle("hidden", Boolean(state.inDungeon || inCustomRoom));
    skBtn.classList.remove("exhausted");
    skBtn.disabled = quickActive || Boolean(state.inDungeon || inCustomRoom);
    skBtn.textContent = quickActive ? "⚡ 快速戰鬥中" : "⚡ 快速戰鬥";
  }

  const syrCtxBtn = $("btn-open-revive-syringe");
  if (syrCtxBtn) {
    const hasSyringeTarget = state.inDungeon && !state.dungeon?.spectating && getReviveSyringeCandidates(state, now).length > 0;
    syrCtxBtn.classList.toggle("hidden", !hasSyringeTarget);
  }

  const effRiotMax = getEffectiveRiotMaxHp();
  const hasShieldAccess = (state.hasRiotShield || state.devTestMode) && !isCustomRoomItemBanned(state, "riot");
  $("ctrl-riot-wrap")?.classList.toggle("empty-slot", !hasShieldAccess);
  const riotPill = $("riot-pill");
  if (riotPill && hasShieldAccess) {
    const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
    riotPill.classList.toggle("broken", broken);
    riotPill.textContent = broken ? `💥 破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}` : `🛡️ ${Math.round(state.riotHp)}/${effRiotMax}`;
  }
  $("btn-riot")?.classList.toggle("active", state.riotActive);
  $("controls-grid")?.classList.toggle("left-hand", Boolean(state.leftHand));
  syncRadialLayout();

  const qt = state.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  const qs = ensureQuickSupplies(state);
  const fmtQ = (n) => (state.devTestMode ? "∞" : String(n || 0));
  const adrA = Number(qs.adrA || 0), adrB = Number(qs.adrB || 0), adrC = Number(qs.adrC || 0);
  if ($("radial-supply-cnt")) $("radial-supply-cnt").textContent = fmtQ(qs.med);
  if ($("fan-cnt-plate")) $("fan-cnt-plate").textContent = fmtQ(qs.plate);
  if ($("fan-cnt-sedative")) $("fan-cnt-sedative").textContent = fmtQ(qs.sedative);
  if ($("fan-cnt-apAmmo")) $("fan-cnt-apAmmo").textContent = fmtQ(qs.apAmmo);
  if ($("fan-cnt-adr")) $("fan-cnt-adr").textContent = state.devTestMode ? "∞" : String(adrA + adrB + adrC);
  if ($("fan-cnt-adrA")) $("fan-cnt-adrA").textContent = fmtQ(adrA);
  if ($("fan-cnt-adrB")) $("fan-cnt-adrB").textContent = fmtQ(adrB);
  if ($("fan-cnt-adrC")) $("fan-cnt-adrC").textContent = fmtQ(adrC);
  if ($("fan-cnt-reviveSyringe")) $("fan-cnt-reviveSyringe").textContent = fmtQ(qs.reviveSyringe);

  const activeG = state.heldThrowable || state.lastThrowableType || "flash";
  const gIconMap = { flash: "⚡", smoke: "💨", frag: "💣" }, gLblMap = { flash: "閃光", smoke: "煙霧", frag: "手榴彈" };
  if ($("radial-gadget-icon")) $("radial-gadget-icon").textContent = gIconMap[activeG] || "⚡";
  if ($("radial-gadget-lbl")) $("radial-gadget-lbl").textContent = state.heldThrowable ? (gLblMap[state.heldThrowable] || "道具") : t("lblGadget");
  if ($("radial-gadget-cnt")) $("radial-gadget-cnt").textContent = fmtQ(qt[activeG]);
  $("btn-radial-gadget")?.classList.toggle("frag-armed", Boolean(state.heldThrowable));
  if ($("fan-cnt-smoke")) $("fan-cnt-smoke").textContent = isCustomRoomItemBanned(state, "smoke") ? "🚫" : fmtQ(qt.smoke);
  if ($("fan-cnt-frag")) $("fan-cnt-frag").textContent = isCustomRoomItemBanned(state, "frag") ? "🚫" : fmtQ(qt.frag);
  if ($("fan-cnt-flash")) $("fan-cnt-flash").textContent = isCustomRoomItemBanned(state, "flash") ? "🚫" : fmtQ(qt.flash);

  const shieldActive = isProtectionActive(now), manualUnlock = isManualUnlockableShield(now), npcSafe = isNpcSafeModeActive();
  const btnShieldSet = $("btn-toggle-shield");
  if (btnShieldSet) {
    if (state.vehicleShieldOn) { btnShieldSet.disabled = true; btnShieldSet.textContent = `🚗 載具自動保護中 (${Math.round(state.speedKmh)} km/h)`; }
    else if (now < state.forcedShieldUntil) { btnShieldSet.disabled = true; btnShieldSet.textContent = `🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s）`; }
    else if (state.inDungeon || inCustomRoom) { btnShieldSet.disabled = true; btnShieldSet.textContent = inCustomRoom ? "🔒 自動保護（對戰房中禁止開啟）" : "🔒 自動保護（副本中禁止開啟）"; }
    else if (!state.shieldOn && now < state.shieldLockUntil) { btnShieldSet.disabled = true; btnShieldSet.textContent = `🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`; }
    else { btnShieldSet.disabled = false; btnShieldSet.textContent = state.shieldOn ? "🛡️ 自動保護：已開啟（點此關閉）" : "🛡️ 自動保護：已關閉（點此開啟）"; }
  }
  const shieldBanner = $("shield-banner");
  if (shieldBanner) {
    if (shieldActive) {
      shieldBanner.classList.remove("hidden");
      const forceSec = Math.max(0, Math.ceil((state.forcedShieldUntil - now) / 1000));
      shieldBanner.textContent = manualUnlock
        ? "🛡️ 自動保護啟動中 · 點擊射擊鍵可快捷解除"
        : (forceSec > 0 ? `🛡️ 強制保護啟動中（剩 ${forceSec}s）· 已鎖定開火與投擲` : "🛡️ 載具保護啟動中 · 已鎖定開火與投擲");
    } else if (npcSafe && !inCustomRoom) {
      shieldBanner.classList.remove("hidden");
      shieldBanner.textContent = "💬 NPC 對話／任務進行中 · PvP 免互射保護";
    } else shieldBanner.classList.add("hidden");
  }

  updateMissionTrackerDom(now);
  updateMissionBadgeDom(state);

  const curW = getCurrentWeapon(), isLauncherMode = !state.heldThrowable && (state.rocketEquipped || isLauncherWeapon(curW));
  const btnFire = $("btn-fire");
  if (btnFire) {
    btnFire.classList.toggle("shield-unlock-mode", manualUnlock);
    btnFire.classList.toggle("throw-mode", !manualUnlock && Boolean(state.heldThrowable));
    btnFire.classList.toggle("rocket-mode", !manualUnlock && isLauncherMode);
    if ($("fire-title")) $("fire-title").textContent = manualUnlock ? "🛡️ 解除" : (state.heldThrowable ? "THROW" : (isLauncherMode ? "LAUNCH" : "FIRE"));
    const isPumpCanInterrupt = state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1;
    if ($("fire-sub")) {
      $("fire-sub").textContent = manualUnlock
        ? "點此關閉保護"
        : (state.actionFx?.endAt > now ? (state.actionFx.type === "plate" ? "換板中..." : "注射中...")
          : (state.equipUntil > now ? "切槍中..."
            : (isPumpCanInterrupt ? "點擊可開火"
              : (state.reloadingUntil > now ? "換彈中..."
                : (state.heldThrowable ? `${state.throwPreviewDist}m`
                  : (isLauncherMode ? `${state.launcherPreviewDist}m` : (curW.auto ? "長按連發" : "單發點擊")))))));
    }
  }

  const zoom = getCurrentZoom(), scopeBtn = $("btn-scope"), ironEligible = canUseIronSight(curW);
  if (scopeBtn) {
    if (ironEligible) {
      scopeBtn.textContent = state.ironSightActive ? "🎯 機瞄" : "🎯 1x";
      scopeBtn.disabled = Boolean(state.heldThrowable || state.riotActive);
    } else {
      scopeBtn.textContent = curW.cat === "shotgun" ? "🔍 無鏡" : `🔍 ${zoom}x`;
      scopeBtn.disabled = curW.cat === "shotgun" || curW.scopes.length <= 1 || Boolean(state.heldThrowable);
    }
  }
  $("scope-overlay")?.classList.toggle("hidden", zoom <= 1 || Boolean(state.ironSightActive) || state.vrMode);
  if ($("scope-label")) $("scope-label").textContent = `${zoom}x`;

  const ac = getAcLockState(), acBanner = $("ac-banner");
  if (acBanner) { acBanner.classList.toggle("hidden", !ac.locked); acBanner.classList.toggle("danger", ac.locked); acBanner.textContent = ac.reason; }

  const dgBanner = $("dungeon-banner");
  if (dgBanner) {
    dgBanner.classList.toggle("hidden", !(state.inDungeon && state.dungeon));
    if (state.inDungeon && state.dungeon && $("dg-banner-text")) {
      const dg = state.dungeon;
      const aliveCnt = state.dungeonEnemies.filter((m) => m.hp > 0 && !m.isNest).length;
      const tTag = (dg.teamCount || 1) > 1 ? ` · 👥${dg.teamCount}人` : "";
      if (dg.modeId === "extraction") {
        const cyc = getExtractionCycleInfo(now, dg.site?.id);
        $("dg-banner-text").textContent = `${dg.variant.icon} ${cyc.label}${tTag} · 無限回合 · 場上 ${aliveCnt} 隻${cyc.warnText ? ` · ⏰ ${cyc.warnText}` : ""}`;
      } else if (dg.modeId === "zombie") {
        const nest = state.dungeonEnemies.find((m) => m && m.isNest && m.hp > 0);
        const pMeta = NEST_PHASE_META[nest?.nestPhase || "dormant"] || NEST_PHASE_META.dormant;
        const needK = nest?.unlockKills || FIXED_NEST_UNLOCK_KILLS;
        const curK = Math.min(needK, Number(dg.sharedKills || 0));
        const nestTxt = !nest
          ? "👑 母巢已擊破 · 爭奪戰利品箱"
          : (nest.nestPhase === "dormant"
            ? `${pMeta.icon} 母巢護膜無敵 (${curK}/${needK})`
            : `${pMeta.icon} ${pMeta.label} · 母巢 HP ${Math.round(nest.hp)}/${Math.round(nest.maxHp)}`);
        $("dg-banner-text").textContent = `🧟 ${dg.site?.name || "固定清剿"} [PvPvE] · ${nestTxt}`;
      } else if (dg.modeId === "random_zombie") {
        const goalK = Number(dg.site?.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
        const curK = Math.min(goalK, Number(dg.sharedKills || 0));
        const remTxt = fmtDuration(Math.max(0, (dg.site?.expiresAt || now) - now));
        $("dg-banner-text").textContent = `☣️ 12H 合作清剿 [1.5km 禁PvP] · 進度 ${curK}/${goalK} · 我的貢獻 ${dg.myContribScore || 0} 分 · 剩 ${remTxt}`;
      } else {
        $("dg-banner-text").textContent = `${dg.variant.icon} ${dg.variant.label}${tTag} · 第 ${dg.wave}/${dg.maxWaves === Infinity ? "∞" : dg.maxWaves} 波 · 剩 ${aliveCnt} 隻`;
      }
    }
  }

  const isDeadPvp = !state.inDungeon && (state.manualRevivePending || now < state.deadUntil);
  const isTauntPreview = now < (state.tauntPreviewUntil || 0);
  $("death-overlay")?.classList.toggle("hidden", !isDeadPvp && !isTauntPreview);
  const manBtn = $("btn-manual-revive");
  if (isDeadPvp) {
    const cdLeftMs = Math.max(0, (state.deadUntil || 0) - now);
    const cdSec = Math.ceil(cdLeftMs / 1000);
    if ($("death-timer")) $("death-timer").textContent = cdLeftMs > 0 ? fmtMMSS(cdLeftMs) : "已就緒（請手動點擊復活）";
    if (manBtn) {
      manBtn.disabled = cdLeftMs > 0;
      manBtn.textContent = cdLeftMs > 0 ? `🔄 復活（${cdSec}s）` : "🔄 立即復活";
    }
  } else if (isTauntPreview) {
    if ($("death-timer")) $("death-timer").textContent = "預覽中";
    if (manBtn) { manBtn.disabled = true; manBtn.textContent = "預覽中"; }
  }

  updateStashCoinBankUi();

  const dgStats = getDungeonStats();
  if ($("set-geo-region")) {
    const flag = getCountryFlag(state.countryCode);
    $("set-geo-region").textContent = `${flag} ${state.countryName || state.countryCode || "解析中"} · ${getContinentLabel(state.continent)} · 網格 ${state.geoCell || "--"} (11km九宮格)`;
  }
  if ($("set-dg-status")) $("set-dg-status").textContent = `${dgStats.osmStatus} · ${getBuildingScanStatus()} · 載具 ${dgStats.v9Vehicles} / NPC ${dgStats.v9Npcs} / 寶箱 ${dgStats.v9Crates}`;
  if ($("set-dem-elev")) $("set-dem-elev").textContent = Number.isFinite(state.groundElev) ? `海拔 ${state.groundElev.toFixed(1)} m（背景快取）` : "偵測中…";
  if ($("set-ac-speed")) $("set-ac-speed").textContent = `${Math.round(state.speedKmh)} km/h (${state.moveState})`;
  if ($("set-ac-status")) $("set-ac-status").textContent = state.lastSyncErr ? `同步異常 (${state.lastSyncErr})` : (ac.locked ? "載具保護中 (40~180)" : `正常（違規 ${state.acViolations}/${MAX_AC_VIOLATIONS}）`);
  if ($("set-ac-clock")) $("set-ac-clock").textContent = `${state.clockOffsetMs >= 0 ? "+" : ""}${state.clockOffsetMs} ms`;
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.syncSkipped);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.hitBatched);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google 綁定" : "遊客"}${state.isDevChen ? " · Chen Dev" : ""})`;
  if ($("rng-compass")) $("rng-compass").value = String(Math.round(state.compassOffset));
  if ($("compass-val")) $("compass-val").textContent = `${Math.round(state.compassOffset)}°`;
  updateGamepadStatusDom();
  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
}

// ── 戰場部署、登出與主迴圈 ──
async function enterBattlefield(isGoogle = false) {
  unlockAudio();
  const partyCheck = readPartyInputs();
  if (!partyCheck.ok) { showLobbyError(`⚠️ ${partyCheck.error}`); return; }
  const rawName = ($("input-codename")?.value || "").trim();
  const candidateName = rawName || (readDeviceLoginLock()?.codename || `獵鷹-${Math.floor(10 + Math.random() * 89)}`);

  if (!isGoogle) {
    let guestUid = "";
    if (auth && fb?.signInAnonymously) {
      try {
        if (auth.currentUser && auth.currentUser.isAnonymous) guestUid = auth.currentUser.uid;
        else guestUid = (await fb.signInAnonymously(auth))?.user?.uid || "";
      } catch (err) {
        showToast(`⚠️ 匿名雲端驗證失敗（${err?.code || "連線異常"}），將暫用本機代號`, 2600);
      }
    }
    if (!guestUid) {
      try { guestUid = localStorage.getItem(GUEST_UID_KEY) || ""; } catch (_) {}
      if (!guestUid) guestUid = `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    }
    try { localStorage.setItem(GUEST_UID_KEY, guestUid); } catch (_) {}
    state.uid = guestUid;
  }

  const { cloudClaimed } = await loadCloudProfile(state.uid);
  const effectiveCandidate = (isGoogle && state.boundCodename) ? state.boundCodename : candidateName;

  const lockCheck = checkDeviceLoginLock(isGoogle, state.uid, effectiveCandidate);
  if (!lockCheck.ok) { if (isGoogle && auth && fb?.signOut) try { await fb.signOut(auth); } catch (_) {} showLobbyError(lockCheck.error); return; }

  const nameCheck = await verifyAndBindCodename(isGoogle, state.uid, candidateName);
  if (!nameCheck.ok) { if (isGoogle && auth && fb?.signOut) try { await fb.signOut(auth); } catch (_) {} showLobbyError(nameCheck.error); return; }

  state.codename = nameCheck.codename;
  state.isDevChen = state.codename.trim().toLowerCase() === "chen";
  state.devTestMode = false; state.devGodMode = false; state.devBackupSnapshot = null; state.testVehicleSnapshot = null; state.testRoadSnapshot = null;
  state.customRoomId = ""; state.customRoomTeam = ""; state.customRoom = null; state.customRoomOobUntil = 0;
  state.isGoogle = isGoogle; state.sessionId = generateSessionId(); state.loginTs = nowMs(); state.acViolations = 0;
  state.lastDamagedAt = 0; state.hpRegenActive = false; state.floor = 1; state.ironSightActive = false; state.splitAimSpreadDeg = 0;
  state.manualRevivePending = false; state.deadUntil = 0; state.pvpFloorDesyncCandidate = null; state.dungeonDownOrigin = null;
  state.forcedShieldUntil = state.loginTs + FORCE_PROTECT_MS;
  resetCoverSampleState();

  if (partyCheck.partyCode) {
    const pKey = await buildPartyKey(partyCheck.partyCode, partyCheck.partyPass);
    const joinRes = await validatePartyJoin(db, fb, state.uid, partyCheck.partyCode, pKey, ACTIVE_WINDOW_MS, state.loginTs);
    if (!joinRes.ok) { showLobbyError(`⚠️ ${joinRes.error}`); return; }
    state.partyCode = partyCheck.partyCode; state.partyPass = partyCheck.partyPass; state.partyKey = pKey; state.partyJoinedAt = state.loginTs;
  } else { state.partyCode = ""; state.partyPass = ""; state.partyKey = ""; }

  saveDeviceLoginLock(isGoogle, state.uid, state.codename);
  $("boot-error-box")?.classList.add("hidden");
  claimStarterCoins(state, isGoogle, cloudClaimed);
  ensureDailyReset(state); ensureMissionsState(state, state.loginTs); computeMedalPerks(state);
  ensureCraftPartsObj(); ensureQuickSupplies(state); ensureApparelState(state); ensureLocalMedkits(); clampAllSlotAmmo(); captureAcLedger();
  renderTauntSettingsUi();

  state.inGame = true;
  trackFunnelStep("battle_enter", { isGoogle: Boolean(isGoogle) });
  $("login-screen")?.classList.remove("active"); $("game-screen")?.classList.add("active");
  setupChenTesterPanel();
  if (nameCheck.autoRestored) {
    showToast(`🔑 已自動帶入此 Google 帳號綁定代號【${state.codename}】`, 2600);
  }
  showToast(
    state.isDevChen
      ? "🛠️ 歡迎 Chen！剛上線強制開啟 5 秒自動保護，可於「⚙️ 設定」啟用測試權限"
      : "🛡️ 已部署至戰場！記得點「📋 任務」領取每日簽到 +500 戰爭信用！",
    2800
  );

  await updateGeoRegionState(false);
  syncDistanceWheelPanel(); renderWeaponStrip(); renderSupplyStrip(); syncAiModeUi(); updateHudDom();
  await syncSelf(true);
  attachSessionGuard(); attachExchangeListeners(db, fb);
  startCamera({ vrMode: state.vrMode, preferWide: state.vrMode && state.vrPreferWideCam !== false });
  startOrientationSensors(); startGpsWatch();
  refreshGroundElevation(state.lat, state.lng, true);
  attachPlayersListener(); attachHitEventsListener(); attachDungeonSlotListener(db, fb);
  refreshNearbyParkSites(state.lat, state.lng, false).then(() => syncDungeonMapPins());
  refreshNearbyBuildings(state.lat, state.lng, false);
  lastBldgCheckMs = nowMs();
  lastGeoCheckMs = nowMs();
  startTutorial(false);

  if (pendingCustomRoomCode) {
    const targetCode = pendingCustomRoomCode;
    const targetPass = pendingCustomRoomPass;
    pendingCustomRoomCode = "";
    pendingCustomRoomPass = "";
    setTimeout(() => {
      if (state.inGame && !state.inDungeon) {
        joinCustomRoom(targetCode, targetPass).then((ok) => { if (ok) openCustomRoomModal(); });
      }
    }, 900);
  } else if (pendingCqbInvite) {
    pendingCqbInvite = false;
    setTimeout(() => { if (state.inGame && !state.inDungeon) applyAutoEnvMode({ silent: false }); }, 800);
  }
}

async function logoutToLobby(isKicked = false) {
  await stopClothingScanPreview(false);
  if (isCustomRoomActive(state)) await leaveCustomRoom(isKicked);
  if (state.vrMode) setVrMode(false, false);
  hideVrRightEyeMirrors();
  resetSplitAim(state);
  if (state.devTestMode) exitDevTestMode(true);
  if (state.testVehicleSnapshot) restoreTestVehicleSnapshot("登出取消測試");
  if (state.testRoadSnapshot) restoreTestRoadSnapshot(false);
  state.inGame = false; state.firing = false; state.riotActive = false; state.rocketEquipped = false;
  state.heldThrowable = null; state.fragEquipped = false; state.actionFx = null; state.ironSightActive = false; state.splitAimSpreadDeg = 0;
  state.aiMode = "off"; state.aiEnabled = false; state.aiBoxes = []; state.aiEntryPortals = []; state.aiCrowdWarn = false;
  state.floor = 1; state.hpRegenActive = false; state.tauntPreviewUntil = 0; state.manualRevivePending = false;
  state.pvpFloorDesyncCandidate = null; state.dungeonDownOrigin = null;
  activeGeoCell = "";
  clearReloadState(); syncAiModeUi();
  clearTutorialHighlight(); clearV9Scene(); closeAllModals(); closeTacMap();
  detachSessionGuard(); detachExchangeListeners(); stopCamera();
  try { detachDungeonSlotListener(); } catch (_) {}
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} unsubPlayers = null; }
  if (unsubHitEvents) { try { unsubHitEvents(); } catch (_) {} unsubHitEvents = null; }
  if (!isKicked) await syncSelf(true);
  if (state.isGoogle && auth && fb?.signOut) try { await fb.signOut(auth); } catch (_) {}
  $("game-screen")?.classList.remove("active"); $("login-screen")?.classList.add("active");
  if (!isKicked) { refreshLobbyDeviceLockBanner(); showToast("👋 已安全登出返回大廳", 1600); }
}

function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;
  const dt = Math.min(0.1, lastFrameMs ? (ts - lastFrameMs) / 1000 : 0.016);
  lastFrameMs = ts;
  const now = nowMs();

  if (state.loginTs > 0 && now - state.loginTs >= 180000) trackFunnelStep("stay_3min");

  stepGamepad(state, dt, now);
  stepCustomRoom(now);

  if (getSpaceScanState().active) {
    const scanSt = stepSpaceScan360(now);
    if (now - lastScanUiMs >= 140) {
      lastScanUiMs = now;
      renderSpaceScanUi(scanSt);
    }
  }

  if (state.devTestMode && state.devGodMode) { state.hp = MAX_HP; state.deadUntil = 0; state.manualRevivePending = false; }
  if (state.testVehicleSnapshot && !state.inDungeon && (state.hp <= 0 || state.deadUntil > now)) restoreTestVehicleSnapshot("測試載具戰敗");
  if (state.actionFx && now >= state.actionFx.endAt) state.actionFx = null;

  const canRegenHp = state.hp > 0 && state.hp < MAX_HP
    && !state.manualRevivePending && now >= state.deadUntil && !(state.inDungeon && state.dungeon?.spectating)
    && (now - (state.lastDamagedAt || 0) >= HP_REGEN_DELAY_MS);
  if (canRegenHp) {
    state.hpRegenActive = true;
    state.hp = Math.min(MAX_HP, state.hp + HP_REGEN_PER_SEC * dt);
    if (state.hp >= MAX_HP) { state.hp = MAX_HP; state.hpRegenActive = false; syncSelf(true); }
  } else {
    state.hpRegenActive = false;
  }

  sampleCoverCamera(now);
  stepPersonAiDetection(now);
  stepDynamicEnvCheck(now);
  stepPvpFloorDesyncCheck(now);

  if (state.pendingCompassNudge) {
    const step = clamp(state.pendingCompassNudge, -0.35, 0.35);
    state.compassOffset = Number(clamp(state.compassOffset + step, -180, 180).toFixed(2));
    if (state.smoothHeading != null) state.smoothHeading = normDeg(state.smoothHeading + step);
    state.heading = normDeg(state.heading + step);
    state.pendingCompassNudge = 0;
  }

  const w = getCurrentWeapon();
  if (state.pumpReloadActive && state.reloadingUntil > 0) {
    if (now >= state.pumpNextShellAt) {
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
    }
  } else if (state.reloadingUntil > 0 && now >= state.reloadingUntil) {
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
  }

  const canIdleInspect = !state.firing && !state.heldThrowable && !state.riotActive
    && state.moveState === "idle" && getCurrentZoom() <= 1 && !state.ironSightActive
    && now >= (state.reloadingUntil || 0) && now >= (state.equipUntil || 0) && now >= (state.actionFx?.endAt || 0)
    && !state.manualRevivePending && now >= (state.deadUntil || 0)
    && (now - (state.lastShotMs || 0)) >= 9000 && now >= idleInspectCooldownUntil;
  if (canIdleInspect) {
    idleInspectCooldownUntil = now + 11000;
    if (Math.random() < 0.28) {
      state.inspectStartAt = now;
      state.inspectUntil = now + 2200;
      playReloadStage("inspect");
    }
  }

  const effRiotMax = getEffectiveRiotMaxHp();
  if ((state.hasRiotShield || state.devTestMode) && state.riotHp <= 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0; state.riotHp = effRiotMax;
    showToast(`🛡️ 防爆盾冷卻完畢，耐久已自動回復 (${effRiotMax}/${effRiotMax})`, 2200);
  } else if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) state.riotBrokenUntil = 0;
  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) state.forcedShieldUntil = 0;

  if (state.heldThrowable) {
    const sol = computeThrowSolution(state.heldThrowable, now, false);
    state.throwPreviewDist = sol.distM;
    state.throwLockedName = sol.targetName;
    state.throwTargetDist = sol.targetDist;
  } else if (state.rocketEquipped || isLauncherWeapon(w)) {
    const lSol = computeLauncherSolution(w, now, false);
    state.launcherPreviewDist = lSol.distM;
    state.launcherLockedName = lSol.targetName;
    state.launcherTargetDist = lSol.targetDist;
    state.rocketDist = lSol.distM;
  }

  if (!state.vehicleShieldOn && (state.speedKmh >= 7.5 || now < state.accelRunUntil)) state.moveState = "run";
  else if (!state.vehicleShieldOn && (state.speedKmh >= 1.8 || now < state.movingUntil || now < state.accelMoveUntil)) state.moveState = "walk";
  else state.moveState = "idle";

  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 3.8);
  const targetMoveMult = state.moveState === "run" ? 1.58 : (state.moveState === "walk" ? 1.34 : 1.0);
  state.moveSpreadMult += (targetMoveMult - state.moveSpreadMult) * Math.min(1, dt * 6);

  const bagSum = getCachedBagSummary(now);
  state.swayMult = Number(((state.hp < 35 ? 1.45 : 1) * (bagSum.pct >= 100 ? 1.6 : (bagSum.pct >= 75 ? 1.28 : 1)) * (now < (state.sedativeUntil || 0) ? 0.5 : 1) * (now < (state.crippledUntil || 0) ? 1.35 : 1)).toFixed(2));

  if (state.firing) fireOneShot();
  if (now - lastSyncMs >= 2600) syncSelf(false);
  if (now - lastGeoCheckMs >= 10000) {
    lastGeoCheckMs = now;
    updateGeoRegionState(false);
  }
  if (now - lastBldgCheckMs >= 15000) {
    lastBldgCheckMs = now;
    refreshNearbyBuildings(state.lat, state.lng, false);
  }
  if (now - lastEnemyPruneMs >= 5000) {
    lastEnemyPruneMs = now;
    state.enemies.forEach((e, uid) => {
      if (!e.online || ((now - (e.localReceivedAt || 0)) > ACTIVE_WINDOW_MS && Math.abs(now - (e.lastSeenMs || 0)) > ACTIVE_WINDOW_MS)) {
        state.enemies.delete(uid);
      }
    });
  }

  state.enemies.forEach((e) => {
    e.dispLat = (e.dispLat ?? e.lat) + (e.lat - (e.dispLat ?? e.lat)) * Math.min(1, dt * 8);
    e.dispLng = (e.dispLng ?? e.lng) + (e.lng - (e.dispLng ?? e.lng)) * Math.min(1, dt * 8);
  });

  stepProjectiles(now);
  if (!isCustomRoomActive(state)) {
    stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now);
    stepDungeonAi(now, dt);
    stepV9Scene(state, now, dt);
  }

  if ($("riot-overlay")) $("riot-overlay").style.opacity = state.riotActive ? "1" : "0";
  if ($("hurt-overlay")) $("hurt-overlay").style.opacity = now < state.hurtUntil ? "1" : "0";
  if ($("flash-overlay")) $("flash-overlay").style.opacity = now < state.flashBlindUntil ? String(clamp((state.flashBlindUntil - now) / (BLAST_BASE_SEC * 1000), 0, 1)) : "0";
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= SMOKE_RADIUS_M) ? "0.94" : "0";

  const sites = isCustomRoomActive(state) ? [] : getAllDungeonSites();
  renderArFrame({
    state, now, dt, weapon: w, zoom: getCurrentZoom(), acLock: getAcLockState(),
    isSpectating: Boolean(state.inDungeon && state.dungeon?.spectating),
    medkitPickupM: MEDKIT_PICKUP_M, medkitHeal: MEDKIT_HEAL,
    riotMaxHp: effRiotMax, rocketBlastM: ROCKET_BLAST_M, calcRocketDamage, dungeonSites: sites,
  });

  // 小雷達智慧降頻：開火／換彈中放寬至 320ms；平時轉向／移動達門檻 (>=1.5° 或位移) 最高 110ms 重繪，靜止 250ms 刷新
  const isGunBusy = Boolean(state.firing || (state.reloadingUntil || 0) > now || state.pumpReloadActive);
  const radarElapsed = now - lastRadarDrawMs;
  const headingChanged = Math.abs(diffDeg(state.heading || 0, lastRadarHeading)) >= 1.5;
  const posChanged = Math.abs((state.lat || 0) - lastRadarLat) > 0.00001 || Math.abs((state.lng || 0) - lastRadarLng) > 0.00001;
  const needRadarDraw = isGunBusy
    ? radarElapsed >= 320
    : (radarElapsed >= 250 || ((headingChanged || posChanged) && radarElapsed >= 110));
  if (needRadarDraw) {
    lastRadarDrawMs = now;
    lastRadarHeading = state.heading || 0;
    lastRadarLat = state.lat || 0;
    lastRadarLng = state.lng || 0;
    drawRadar(state, now, ROCKET_BLAST_M, sites, w);
  }
  if (state.vrMode) syncVrRightEyeMirrors(now, false);

  updateSupplyAndBuffTimers(state, now);
  if (isTacMapOpen()) updateTacMap(state, false);
  if (hudDirty && (now - lastHudDomMs >= 100)) updateHudDom();
  if (Math.floor(ts / 250) !== Math.floor((ts - dt * 1000) / 250)) { verifyAntiTamperIntegrity(); updateHudDom(); }
}

// ── 輪盤、手把與 UI 事件綁定 ──
function bindRadialOrigins() {
  const supFan = $("radial-supply-fan"), adrSubFan = $("radial-adr-subfan"), gadFan = $("radial-gadget-fan");
  const closeFans = () => {
    [supFan, adrSubFan, gadFan].forEach((f) => {
      if (!f) return;
      f.classList.add("hidden");
      f.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
    });
  };

  const bindArcControl = (originBtn, fanEl, subFanEl, onShortTap, onSelectItem) => {
    if (!originBtn || !fanEl) return;
    let timer = null, opened = false, activePointerId = null, hoveredItem = null;

    const clearHover = () => {
      fanEl.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
      subFanEl?.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
      hoveredItem = null;
    };

    const pickItemAt = (clientX, clientY) => {
      let best = null, bestD = 44;
      if (subFanEl && !subFanEl.classList.contains("hidden")) {
        subFanEl.querySelectorAll(".fan-item").forEach((el) => {
          const r = el.getBoundingClientRect();
          if (clientX >= r.left - 14 && clientX <= r.right + 14 && clientY >= r.top - 8 && clientY <= r.bottom + 8) {
            const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
            if (d < bestD + 30) { bestD = d; best = el; }
          }
        });
      }
      if (!best) {
        fanEl.querySelectorAll(".fan-item").forEach((el) => {
          const r = el.getBoundingClientRect();
          const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
          if (d < bestD) { bestD = d; best = el; }
        });
      }
      if (best !== hoveredItem) {
        clearHover();
        if (best) {
          best.classList.add("hover-active"); hoveredItem = best;
          if (subFanEl) {
            const isAdrGroup = best.dataset.supply === "adr_group", isAdrSub = best.classList.contains("adr-sub-item");
            if (isAdrGroup || isAdrSub) {
              subFanEl.classList.remove("hidden");
              if (isAdrSub) fanEl.querySelector('[data-supply="adr_group"]')?.classList.add("hover-active");
            } else subFanEl.classList.add("hidden");
          }
        }
      }
    };

    originBtn.addEventListener("contextmenu", (e) => e.preventDefault());
    originBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault(); unlockAudio();
      activePointerId = e.pointerId; opened = false; clearHover();
      originBtn.classList.add("pressing");
      try { originBtn.setPointerCapture(e.pointerId); } catch (_) {}
      (fanEl === supFan ? gadFan : supFan)?.classList.add("hidden");
      adrSubFan?.classList.add("hidden");
      timer = setTimeout(() => { opened = true; fanEl.classList.remove("hidden"); }, 200);
    });
    originBtn.addEventListener("pointermove", (e) => { if (activePointerId === e.pointerId && opened) pickItemAt(e.clientX, e.clientY); });

    const finishGesture = (e, cancelled = false) => {
      if (activePointerId !== null && e?.pointerId !== undefined && e.pointerId !== activePointerId) return;
      if (timer) { clearTimeout(timer); timer = null; }
      originBtn.classList.remove("pressing");
      if (activePointerId !== null) try { originBtn.releasePointerCapture(activePointerId); } catch (_) {}
      const wasOpen = opened, chosen = hoveredItem;
      activePointerId = null; opened = false; closeFans();
      if (cancelled) return;
      if (wasOpen) { if (chosen) onSelectItem(chosen); } else onShortTap();
    };
    originBtn.addEventListener("pointerup", (e) => finishGesture(e, false));
    originBtn.addEventListener("pointercancel", (e) => finishGesture(e, true));
    originBtn.addEventListener("lostpointercapture", (e) => finishGesture(e, true));
  };

  bindArcControl($("btn-radial-supply"), supFan, adrSubFan, () => triggerSupplyAction("med"), (el) => {
    const supId = el.dataset.supply;
    if (supId === "adr_group") {
      const qs = ensureQuickSupplies(state);
      triggerSupplyAction(["adrA", "adrB", "adrC"].find((k) => Number(qs[k] || 0) > 0) || "adrA");
    } else if (supId) triggerSupplyAction(supId);
  });

  bindArcControl($("btn-radial-gadget"), gadFan, null, () => {
    if (state.heldThrowable) {
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    } else equipThrowable(state.lastThrowableType || "flash");
  }, (el) => { if (el.dataset.gadget) equipThrowable(el.dataset.gadget); });
}

function cycleWeaponSlot() {
  if (state.riotActive) { showToast("🛡️ 舉盾狀態下僅能使用副武器", 1300); return; }
  const baseOrder = isHeavyWeapon(getSlotWeapon(0)) ? [0, 2] : [0, 1, 2];
  const order = isCustomRoomActive(state)
    ? baseOrder.filter((idx) => {
        const w = getSlotWeapon(idx);
        return w && !isCustomRoomWeaponBanned(state, w);
      })
    : baseOrder;
  if (order.length === 0) {
    enforceCustomRoomLegalLoadout();
    return;
  }
  const curPos = order.indexOf(state.weaponIdx);
  const nextIdx = order[(curPos + 1) % order.length];
  const w = getSlotWeapon(nextIdx);
  if (!w) return;
  state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
  state.weaponIdx = nextIdx; state.spreadDeg = w.spread;
  startWeaponEquip(w, false); playReloadStage("equip");
  syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
}

function cycleScopeZoom() {
  const now = nowMs();
  if (state.heldThrowable || now < (state.equipUntil || 0) || now < (state.actionFx?.endAt || 0) || now < (state.reloadingUntil || 0)) return;
  const w = getCurrentWeapon();
  if (canUseIronSight(w)) {
    state.ironSightActive = !state.ironSightActive; state.scopeIdx = 0;
    if (state.ironSightActive) resetSplitAim(state);
    playReloadStage(state.ironSightActive ? "scope_in" : "scope_out");
    updateHudDom(); return;
  }
  state.ironSightActive = false;
  if (w.cat === "shotgun" || w.scopes.length <= 1) return;
  state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
  if (state.scopeIdx > 0) resetSplitAim(state);
  playReloadStage(state.scopeIdx > 0 ? "scope_in" : "scope_out");
  updateHudDom();
}

function triggerPrimaryContextInteract() {
  const now = nowMs();
  const actions = [];
  const addBtnAction = (id, fallbackLabel) => {
    const el = $(id);
    if (el && !el.classList.contains("hidden") && !el.disabled) {
      actions.push({ label: (el.textContent || fallbackLabel).trim(), run: () => el.click() });
    }
  };
  addBtnAction("btn-pvp-floor-sync", "⚠️ 對齊樓層誤差");
  if (!isCustomRoomActive(state)) {
    addBtnAction("btn-join-random-zombie", "☣️ 投入區域喪屍清剿");
    addBtnAction("btn-open-revive-syringe", "💉 使用復活針救援");
    addBtnAction("btn-extract-now", "🚪 安全撤離");
    addBtnAction("btn-open-airdrop", "📦 開啟空投寶箱");
    addBtnAction("btn-context-action", "💬 NPC 對話／任務");
    addBtnAction("btn-context-crate", "📦 開啟戰利品箱");
    addBtnAction("btn-pickup-med", "💚 拾取醫療包");

    if (!state.inDungeon && !state.manualRevivePending && now >= state.deadUntil) {
      getAllDungeonSites().forEach((s) => {
        if (s.isRandomZombieZone) return;
        const hasPoly = Boolean(Array.isArray(s.polygon) && s.polygon.length >= 3);
        const d = (s.isLargePark || (s.isZombieClearSite && hasPoly))
          ? getDistanceToLargeParkBoundary(state.lat, state.lng, s)
          : distMeters(state.lat, state.lng, s.lat, s.lng);
        const openMaxD = s.isTest
          ? 999
          : (s.isLargePark ? EXTRACTION_ENTRANCE_OPEN_M : (s.isZombieClearSite ? (hasPoly ? 5 : (s.radiusM || 120)) : 5));
        if (d <= openMaxD) {
          const v = getSiteVariant(s, now);
          actions.push({ label: `${s.icon || v.icon || "🌲"} ${s.name} [${v.shortTag}] (${s.isTest ? "測試" : `${d.toFixed(1)}m`})`, run: () => openDungeonSiteModal(s) });
        }
      });
    }
  }

  if (actions.length === 0) return;
  if (actions.length === 1) { actions[0].run(); return; }

  const modal = $("modal-calib");
  const titleEl = modal?.querySelector(".modal-head h3");
  const list = $("calib-list");
  if (titleEl) titleEl.textContent = `🎮 選擇互動目標 (${actions.length})`;
  if (list) {
    list.innerHTML = actions.map((a, idx) => `<button type="button" class="btn-secondary js-multi-act" data-idx="${idx}">${escHtml(a.label)}</button>`).join("");
    list.querySelectorAll(".js-multi-act").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pick = actions[Number(btn.dataset.idx)];
        closeAllModals();
        if (titleEl) titleEl.textContent = "🧭 選擇你正對準的目標";
        pick?.run();
      });
    });
  }
  openModal("modal-calib");
}

function bindUiEvents() {
  on("sel-lang", "change", (e) => applyLanguage(e.target.value));
  on("btn-recheck-gps", "click", runGpsMockCheck);
  on("btn-guest-login", "click", () => { requestIosSensorPermissionsSync(false); enterBattlefield(false); });
  on("btn-google-login", "click", async () => {
    requestIosSensorPermissionsSync(false);
    if (!auth || !fb?.GoogleAuthProvider || !fb?.signInWithPopup) { showToast("⚠️ 雲端尚未連線完成，請稍候重試", 2200); return; }
    try {
      const res = await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
      state.uid = res.user.uid;
      if (!$("input-codename")?.value && res.user.displayName) $("input-codename").value = res.user.displayName.slice(0, 14);
      enterBattlefield(true);
    } catch (err) { showToast(`⚠️ Google 登入失敗：${err?.code || "已取消"}`, 2200); }
  });

  on("hud-heading", "click", () => requestIosSensorPermissionsSync(true));
  document.querySelectorAll("[data-close='1']").forEach((btn) => btn.addEventListener("click", closeAllModals));
  on("btn-settings-close", "click", closeAllModals);
  on("modal-backdrop", "click", (e) => { if (e.target.id === "modal-backdrop") closeAllModals(); });

  on("btn-custom-room", "click", () => openCustomRoomModal());
  on("btn-custom-room-banner-open", "click", () => openCustomRoomModal());
  on("btn-missions", "click", () => openMissionsModal("daily"));
  on("btn-stash-coin-dep", "click", () => depositStashCoins(false));
  on("btn-stash-coin-wd", "click", withdrawStashCoins);
  on("btn-stash-coin-dep-all", "click", () => depositStashCoins(true));

  on("btn-join-random-zombie", "click", () => {
    const zone = getCurrentRandomZombieZone(state, nowMs());
    if (!zone) { showToast("⚠️ 無法定位本區 12H 喪屍據點，請確認 GPS", 1800); return; }
    openDungeonSiteModal(zone);
  });

  on("btn-open-revive-syringe", "click", openReviveSyringeModal);
  on("btn-pvp-floor-sync", "click", () => {
    const cand = state.pvpFloorDesyncCandidate;
    if (!cand) return;
    setSpaceFloor(cand.floor, true);
    state.pvpFloorDesyncCandidate = null;
    playTone("hit");
    showToast(`🏢 已對齊至 ${formatFloorLabel(cand.floor)}（與「${cand.codename}」同層）`, 2000);
    updateHudDom();
  });

  on("btn-set-floor-up", "click", () => {
    if (state.aiMode === "indoor") manualAdjustSpaceFloor(1);
    else adjustSpaceFloor(1, false);
    updateHudDom();
  });
  on("btn-set-floor-down", "click", () => {
    if (state.aiMode === "indoor") manualAdjustSpaceFloor(-1);
    else adjustSpaceFloor(-1, false);
    updateHudDom();
  });
  on("btn-set-max-floor-up", "click", () => {
    setSpaceFloorBounds(clamp((Number(state.maxFloor || 1)) + 1, 1, 99), Number(state.minBasement || 0));
    updateHudDom();
  });
  on("btn-set-max-floor-down", "click", () => {
    setSpaceFloorBounds(clamp((Number(state.maxFloor || 1)) - 1, 1, 99), Number(state.minBasement || 0));
    updateHudDom();
  });
  on("btn-set-min-floor-up", "click", () => {
    setSpaceFloorBounds(Number(state.maxFloor || 1), clamp((Number(state.minBasement || 0)) + 1, 0, 10));
    updateHudDom();
  });
  on("btn-set-min-floor-down", "click", () => {
    setSpaceFloorBounds(Number(state.maxFloor || 1), clamp((Number(state.minBasement || 0)) - 1, 0, 10));
    updateHudDom();
  });

  on("btn-scan-close-x", "click", cancelSpaceScanModal);
  on("btn-scan-cancel", "click", cancelSpaceScanModal);
  on("btn-scan-confirm", "click", confirmSpaceScanAndLaunch);
  on("btn-scan-mode-skirmish", "click", () => { scanQuickBattleMode = "skirmish"; renderSpaceScanUi(); });
  on("btn-scan-mode-siege", "click", () => { scanQuickBattleMode = "zombie"; renderSpaceScanUi(); });
  on("btn-scan-max-floor-up", "click", () => { scanMaxFloorVal = clamp(scanMaxFloorVal + 1, 1, 99); renderSpaceScanUi(); });
  on("btn-scan-max-floor-down", "click", () => { scanMaxFloorVal = clamp(scanMaxFloorVal - 1, 1, 99); renderSpaceScanUi(); });
  on("btn-scan-min-floor-up", "click", () => { scanMinBasementVal = clamp(scanMinBasementVal + 1, 0, 10); renderSpaceScanUi(); });
  on("btn-scan-min-floor-down", "click", () => { scanMinBasementVal = clamp(scanMinBasementVal - 1, 0, 10); renderSpaceScanUi(); });
  on("btn-scan-floor-up", "click", () => {
    syncScanFloorBoundsFromInputs();
    scanFloorVal = scanFloorVal === -1 ? 1 : clamp(scanFloorVal + 1, scanMinBasementVal > 0 ? -scanMinBasementVal : 1, scanMaxFloorVal);
    renderSpaceScanUi();
  });
  on("btn-scan-floor-down", "click", () => {
    syncScanFloorBoundsFromInputs();
    const minAllowed = scanMinBasementVal > 0 ? -scanMinBasementVal : 1;
    scanFloorVal = scanFloorVal === 1 ? (scanMinBasementVal > 0 ? -1 : 1) : clamp(scanFloorVal - 1, minAllowed, scanMaxFloorVal);
    renderSpaceScanUi();
  });

  bindVrHudDragging();
  on("btn-vr-exit", "click", () => setVrMode(false, true));
  on("btn-vr-hud-drag", "click", () => {
    if (!state.vrMode) { showToast("🥽 請先開啟 VR 雙眼透視模式再拖曳定位", 1800); return; }
    setVrHudDragMode(true);
  });
  on("btn-vr-hud-drag-done", "click", () => setVrHudDragMode(false));
  on("btn-vr-hud-reset", "click", resetVrHudPosition);
  const chkVr = $("chk-vr-mode");
  if (chkVr) { chkVr.checked = state.vrMode; chkVr.addEventListener("change", (e) => setVrMode(Boolean(e.target.checked), true)); }
  const chkVrWide = $("chk-vr-wide-cam");
  if (chkVrWide) {
    chkVrWide.checked = state.vrPreferWideCam !== false;
    chkVrWide.addEventListener("change", (e) => {
      state.vrPreferWideCam = Boolean(e.target.checked);
      try { localStorage.setItem(VR_WIDE_CAM_KEY, state.vrPreferWideCam ? "1" : "0"); } catch (_) {}
      if (state.inGame && state.vrMode) switchCameraForVr(true, state.vrPreferWideCam).catch(() => {});
    });
  }
  const rngIpd = $("rng-vr-ipd");
  if (rngIpd) {
    rngIpd.value = String(state.vrIpdMm);
    if ($("vr-ipd-val")) $("vr-ipd-val").textContent = `${state.vrIpdMm} mm`;
    rngIpd.addEventListener("input", (e) => {
      state.vrIpdMm = clamp(Number(e.target.value) || 64, 52, 76);
      if ($("vr-ipd-val")) $("vr-ipd-val").textContent = `${state.vrIpdMm} mm`;
      setVrRenderOptions({ ipdMm: state.vrIpdMm });
      try { localStorage.setItem(VR_IPD_KEY, String(state.vrIpdMm)); } catch (_) {}
    });
  }
  const chkAimSplit = $("chk-aim-split");
  if (chkAimSplit) {
    chkAimSplit.checked = state.aimSplitEnabled;
    chkAimSplit.addEventListener("change", (e) => {
      state.aimSplitEnabled = Boolean(e.target.checked);
      if (!state.aimSplitEnabled) resetSplitAim(state);
      try { localStorage.setItem(AIM_SPLIT_KEY, state.aimSplitEnabled ? "1" : "0"); } catch (_) {}
      showToast(state.aimSplitEnabled ? "🎯 已開啟手把頭手分離瞄準（按 L3/R3 歸中）" : "🔗 已切回頭手合一瞄準", 1800);
    });
  }
  const selAimStick = $("sel-aim-stick");
  if (selAimStick) {
    selAimStick.value = state.aimStickSide;
    selAimStick.addEventListener("change", (e) => {
      state.aimStickSide = e.target.value === "left" ? "left" : "right";
      try { localStorage.setItem(AIM_STICK_KEY, state.aimStickSide); } catch (_) {}
      showToast(state.aimStickSide === "left" ? "🕹️ 已指派左手搖桿控槍口（右手專心開火）" : "🕹️ 已指派右手搖桿控槍口", 1600);
    });
  }
  const rngSens = $("rng-aim-sens");
  if (rngSens) {
    rngSens.value = String(state.aimSplitSens);
    if ($("aim-sens-val")) $("aim-sens-val").textContent = `${state.aimSplitSens.toFixed(1)}x`;
    rngSens.addEventListener("input", (e) => {
      state.aimSplitSens = clamp(Number(e.target.value) || 1.0, 0.5, 2.0);
      if ($("aim-sens-val")) $("aim-sens-val").textContent = `${state.aimSplitSens.toFixed(1)}x`;
      try { localStorage.setItem(AIM_SENS_KEY, String(state.aimSplitSens)); } catch (_) {}
    });
  }
  const chkGpVib = $("chk-gamepad-vib");
  if (chkGpVib) {
    chkGpVib.checked = state.gamepadVibrate;
    chkGpVib.addEventListener("change", (e) => {
      state.gamepadVibrate = Boolean(e.target.checked);
      try { localStorage.setItem(GP_VIB_KEY, state.gamepadVibrate ? "1" : "0"); } catch (_) {}
      if (state.gamepadVibrate) triggerGamepadRumble("reload", state);
    });
  }

  $("taunt-sticker-grid")?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".taunt-sticker-btn");
    if (!btn) return;
    state.killTaunt = { stickerId: btn.dataset.stickerId || KILL_TAUNT_STICKERS[0].id, text: btn.dataset.defaultTxt || "太輕鬆了" };
    if ($("input-taunt-text")) $("input-taunt-text").value = state.killTaunt.text;
    renderTauntSettingsUi();
  });
  on("btn-taunt-save", "click", () => {
    const txt = ($("input-taunt-text")?.value || "").trim().slice(0, 16) || getTauntStickerMeta(state.killTaunt?.stickerId).label;
    state.killTaunt = { stickerId: state.killTaunt?.stickerId || KILL_TAUNT_STICKERS[0].id, text: txt };
    try { localStorage.setItem(KILL_TAUNT_KEY, JSON.stringify(state.killTaunt)); } catch (_) {}
    renderTauntSettingsUi(); syncSelf(true); playTone("hit");
    showToast(`😈 已儲存貓 Meme 擊殺嘲諷：${getTauntStickerMeta(state.killTaunt.stickerId).name}「${txt}」`, 1800);
  });
  on("btn-taunt-preview", "click", () => {
    const txt = ($("input-taunt-text")?.value || "").trim().slice(0, 16) || getTauntStickerMeta(state.killTaunt?.stickerId).label;
    closeAllModals();
    showDeathTauntCard({
      killerName: state.codename,
      weaponName: getCurrentWeapon()?.shortName || "M4A1",
      stickerId: state.killTaunt?.stickerId || KILL_TAUNT_STICKERS[0].id,
      text: txt,
      medalId: state.equippedMedal || "",
    });
    state.tauntPreviewUntil = nowMs() + 2800; updateHudDom();
  });

  on("btn-ai-apply-suggest", "click", async () => {
    await applyAutoEnvMode({ silent: false });
    updateHudDom();
  });

  const selIndoorMatch = $("sel-indoor-match-mode");
  if (selIndoorMatch) {
    const validMatchModes = new Set(["generic", "clothing", "accessory", "clothing_accessory"]);
    selIndoorMatch.value = validMatchModes.has(state.indoorMatchMode) ? state.indoorMatchMode : "generic";
    selIndoorMatch.addEventListener("change", (e) => {
      const val = e.target.value;
      state.indoorMatchMode = validMatchModes.has(val) ? val : "generic";
      try { localStorage.setItem(INDOOR_MATCH_KEY, state.indoorMatchMode); } catch (_) {}
      syncAiModeUi();
      const tipMap = {
        clothing: "👕 已切換為「衣物特徵模式」（前鏡自拍建檔 · 自動過濾旁人）",
        accessory: "🎗️ 已切換為「配件識別模式」（掃描臂章／頭飾／胸章色塊）",
        clothing_accessory: "🎯 已切換為「衣物＋配件雙重模式」（高精準防撞衫與路人過濾）",
        generic: "🤖 已切換為「通用人形模式」（免拍照即開即打）",
      };
      showToast(tipMap[state.indoorMatchMode] || tipMap.generic, 2200);
    });
  }
  on("btn-open-clothing-scan", "click", () => {
    if ($("cloth-scan-swatches")) {
      $("cloth-scan-swatches").innerHTML = state.clothingSig?.summary
        ? `<span class="cloth-swatch-chip">目前建檔：${escHtml(state.clothingSig.summary)}</span>`
        : "尚未擷取特徵";
    }
    const selAcc = $("sel-acc-zone");
    if (selAcc) {
      selAcc.value = state.clothingSig?.accZone || state.accessoryScanZone || "arm";
    }
    openModal("modal-clothing-scan");
    startClothingScanPreview({ facingMode: "user", guideMode: state.indoorMatchMode === "accessory" ? "accessory" : "person" });
  });
  on("btn-cloth-flip-cam", "click", () => toggleClothingScanCamera());
  on("btn-cloth-capture", "click", () => captureSelfClothingFeature());
  on("sel-acc-zone", "change", (e) => setAccessoryScanZone(e.target.value));
  on("btn-cloth-acc-capture", "click", () => captureSelfAccessorySwatch($("sel-acc-zone")?.value));
  on("btn-cloth-acc-clear", "click", () => clearSelfAccessoryFeature());
  on("btn-cloth-clear", "click", () => {
    if (nowMs() < (state.shieldLockUntil || 0)) { showToast("🔒 戰鬥鎖定中無法清除特徵", 1800); return; }
    state.clothingSig = null;
    if ($("cloth-scan-swatches")) $("cloth-scan-swatches").textContent = "尚未擷取特徵";
    if ($("cloth-scan-status")) $("cloth-scan-status").textContent = "已清除本人衣物與配件特徵";
    syncAiModeUi(); syncSelf(true);
  });

  on("btn-skirmish", "click", () => {
    unlockAudio();
    openSpaceScanModal({ kind: "quick", title: "快速戰鬥（單人）" });
  });
  on("btn-bag-dock", "click", () => openBagModal("bag"));
  document.querySelectorAll(".bag-side-tab").forEach((btn) => btn.addEventListener("click", () => {
    openBagModal(btn.dataset.bagNav);
    if (btn.dataset.bagNav === "stash") updateStashCoinBankUi();
  }));
  document.querySelectorAll("[data-bag-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setActiveBagCat(btn.dataset.bagCat || "all");
      document.querySelectorAll("[data-bag-cat]").forEach((b) => b.classList.toggle("active", b === btn));
      renderBagView();
    });
  });
  document.querySelectorAll(".js-app-cycle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const part = btn.dataset.part, opts = APPEARANCE_OPTIONS[part];
      if (!opts) return;
      state.appearance[part] = ((Number(state.appearance[part]) || 0) + 1) % opts.length;
      renderBagView(); syncSelf(true);
    });
  });

  on("btn-shop", "click", () => {
    if (state.inDungeon || isCustomRoomActive(state)) { showToast("🚫 副本、突圍與對戰房進行中嚴禁購買或販售物品！", 2000); return; }
    openShopModal("coins");
  });
  on("btn-rank", "click", () => { openModal("modal-rank"); loadAndRenderRankModal(currentRankScope); });
  document.querySelectorAll("#rank-region-tabs [data-rank-scope]").forEach((btn) => {
    btn.addEventListener("click", () => loadAndRenderRankModal(btn.dataset.rankScope || "global"));
  });

  on("btn-settings", "click", () => { renderTauntSettingsUi(); syncAiModeUi(); updateHudDom(); openModal("modal-settings"); });
  on("btn-map", "click", () => { syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4); });
  on("radar-wrap", "click", () => {
    if (state.vrMode && state.vrHudDragMode) return;
    syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4);
  });
  on("btn-mt-map", "click", () => { syncDungeonMapPins(); openTacMap(); });
  on("btn-mt-abandon", "click", () => abandonActiveMission(state));
  on("btn-floor-up", "click", () => { if (state.aiMode !== "indoor") return; manualAdjustSpaceFloor(1); updateHudDom(); });
  on("btn-floor-down", "click", () => { if (state.aiMode !== "indoor") return; manualAdjustSpaceFloor(-1); updateHudDom(); });

  const openCalib = () => {
    requestIosSensorPermissionsSync(false);
    const titleEl = $("modal-calib")?.querySelector(".modal-head h3");
    if (titleEl) titleEl.textContent = "🧭 選擇你正對準的目標";
    const list = $("calib-list");
    if (list) {
      const candidates = [
        ...Array.from(state.enemies.values()).filter((e) => isSameCustomRoomPlane(state, e)).map((e) => ({ name: e.codename || "玩家", lat: e.lat, lng: e.lng })),
        ...(!isCustomRoomActive(state) ? state.targets.map((t) => ({ name: t.codename, lat: t.lat, lng: t.lng })) : []),
      ];
      list.innerHTML = candidates.length
        ? candidates.map((c, idx) => `<button type="button" class="btn-secondary js-calib-pick" data-idx="${idx}">🧭 對準「${escHtml(c.name)}」</button>`).join("")
        : `<p class="muted">目前附近沒有可校準的目標（可先開啟單人測試標靶）。</p>`;
      list.querySelectorAll(".js-calib-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          const c = candidates[Number(btn.dataset.idx)];
          if (!c) return;
          state.compassOffset = Math.round(diffDeg(bearingDeg(state.lat, state.lng, c.lat, c.lng), state.heading - state.compassOffset));
          state.smoothHeading = normDeg(state.heading + state.compassOffset);
          localStorage.setItem(COMPASS_OFFSET_KEY, String(state.compassOffset));
          if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
          if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
          showToast(`🧭 已完成校準（偏移 ${state.compassOffset}°）`, 1800); closeAllModals();
        });
      });
    }
    openModal("modal-calib");
  };
  on("btn-calib", "click", openCalib); on("btn-calib-modal", "click", openCalib);

  const fireBtn = $("btn-fire");
  let firePointerId = null;
  const stopFiring = (e) => {
    if (firePointerId !== null && e?.pointerId !== undefined && e.pointerId !== firePointerId) return;
    if (firePointerId !== null) try { fireBtn?.releasePointerCapture(firePointerId); } catch (_) {}
    firePointerId = null; state.firing = false;
  };
  fireBtn?.addEventListener("contextmenu", (e) => e.preventDefault());
  fireBtn?.addEventListener("pointerdown", (e) => {
    e.preventDefault(); unlockAudio();
    if (isManualUnlockableShield(nowMs())) {
      state.shieldOn = false; state.firing = false; playTone("hit");
      showToast("⚔️ 已透過射擊鍵解除自動保護，恢復作戰", 1500);
      updateHudDom(); syncSelf(true); return;
    }
    firePointerId = e.pointerId;
    try { fireBtn.setPointerCapture(e.pointerId); } catch (_) {}
    state.firing = true; fireOneShot();
  });
  fireBtn?.addEventListener("pointerup", stopFiring);
  fireBtn?.addEventListener("pointercancel", stopFiring);
  fireBtn?.addEventListener("lostpointercapture", stopFiring);
  window.addEventListener("pointerup", stopFiring);
  window.addEventListener("pointercancel", stopFiring);
  window.addEventListener("blur", () => { firePointerId = null; state.firing = false; });

  on("btn-reload", "pointerdown", (e) => { e.preventDefault(); startReload(); });
  on("btn-scope", "pointerdown", (e) => { e.preventDefault(); cycleScopeZoom(); });

  const riotBtn = $("btn-riot");
  const startRiot = (e) => {
    e?.preventDefault?.();
    const now = nowMs();
    if (isCustomRoomItemBanned(state, "riot")) {
      showToast("🚫 此對戰房已禁用防爆盾", 1500);
      return;
    }
    if (!state.hasRiotShield && !state.devTestMode) return;
    if (now < state.riotBrokenUntil || state.riotHp <= 0) { showToast(`💥 防爆盾已破盾（剩 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))} 後才回復）`, 1800); return; }
    if (!state.riotActive) {
      state.prevWeaponBeforeRiot = state.weaponIdx; state.weaponIdx = 2;
      state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getSlotWeapon(2), false); syncDistanceWheelPanel();
      state.riotActive = true; renderWeaponStrip(); advanceTutorialIf(2); updateHudDom();
    }
  };
  const endRiot = () => {
    if (!state.riotActive) return;
    state.riotActive = false; state.weaponIdx = state.prevWeaponBeforeRiot;
    startWeaponEquip(getCurrentWeapon(), false); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
  };
  riotBtn?.addEventListener("contextmenu", (e) => e.preventDefault());
  riotBtn?.addEventListener("pointerdown", startRiot); riotBtn?.addEventListener("pointerup", endRiot);
  riotBtn?.addEventListener("pointercancel", endRiot); riotBtn?.addEventListener("pointerleave", endRiot);

  bindRadialOrigins();

  on("btn-pickup-med", "click", () => {
    if (isCustomRoomActive(state)) return;
    const idx = state.medkits.findIndex((m) => distMeters(state.lat, state.lng, m.lat, m.lng) <= MEDKIT_PICKUP_M);
    if (idx < 0) return;
    state.medkits.splice(idx, 1); state.hp = Math.min(MAX_HP, state.hp + MEDKIT_HEAL);
    const daily = ensureDailyReset(state);
    let extra = "";
    if (daily.medCoinCount < MEDKIT_COIN_DAILY_MAX) { daily.medCoinCount += 1; state.coins += MEDKIT_COIN_REWARD; captureAcLedger(); extra = ` · +${MEDKIT_COIN_REWARD} 幣`; }
    recordMissionProgress(state, "pickup_med", 1);
    playTone("hit"); showToast(`💚 已拾取醫療包 +${MEDKIT_HEAL} HP${extra}`, 1800);
    ensureLocalMedkits(); updateHudDom(); syncSelf(true);
  });
  on("btn-context-crate", "click", () => {
    if (isCustomRoomActive(state)) return;
    const target = getV9SceneEntities()?.activeCrateTarget;
    if (target) openLootCrate(target);
  });
  on("btn-extract-now", "click", () => {
    if (!state.inDungeon || state.dungeon?.modeId !== "extraction") return;
    const ex = getActiveExtractionPoint();
    if (!ex) return;
    const ed = distMeters(state.lat, state.lng, ex.lat, ex.lng);
    if (ed > INTERACT_RANGE_EXTRACT_M) { showToast(`🚪 需走近撤出口 ${INTERACT_RANGE_EXTRACT_M}m 內才可撤離（目前 ${ed.toFixed(1)}m）`, 1800); return; }
    exitDungeon(true, false);
  });
  on("btn-near-dungeon", "click", () => { const site = getSiteById($("btn-near-dungeon")?.dataset.siteId); if (site) openDungeonSiteModal(site); });
  on("btn-open-airdrop", "click", () => {
    if (!state.inDungeon || !state.dungeon?.site?.isAirdrop || !state.dungeon.lootReady) return;
    const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
    if (ld > AIRDROP_LOOT_M) { showToast(`📦 需走近至 ${AIRDROP_LOOT_M}m 內才能開箱（目前 ${ld.toFixed(1)}m）`, 1600); return; }
    exitDungeon(true, false);
  });

  on("btn-dg-start", "click", () => openSpaceScanModal({ kind: "dungeon", title: selectedDungeonSite?.name || "副本挑戰", useKey: false, isJoin: false }));
  on("btn-dg-start-key", "click", () => openSpaceScanModal({ kind: "dungeon", title: selectedDungeonSite?.name || "鑰匙副本挑戰", useKey: true, isJoin: false }));
  on("btn-dg-join", "click", () => openSpaceScanModal({ kind: "dungeon", title: selectedDungeonSite?.name || "加入隊友共鬥", useKey: false, isJoin: true }));
  on("btn-dungeon-exit", "click", () => exitDungeon(false, false));

  on("btn-manual-revive", "click", () => {
    const now = nowMs();
    if (now < (state.deadUntil || 0)) {
      showToast(`⏳ 復活冷卻中，剩餘 ${Math.ceil((state.deadUntil - now) / 1000)} 秒`, 1200);
      return;
    }
    revivePlayer(MAX_HP, getEffectiveRiotMaxHp());
  });
  on("btn-dg-wipe-recover", "click", () => startAdFlow("recover"));
  on("btn-ad-skip", "click", cancelAdRevive);
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeAllModals(); startTutorial(true); });
  on("btn-toggle-shield", "click", handleToggleShieldButton);

  const chkCover = $("chk-cover-detect");
  if (chkCover) {
    chkCover.checked = state.coverSystemEnabled;
    chkCover.addEventListener("change", (e) => {
      state.coverSystemEnabled = Boolean(e.target.checked);
      setCoverUserDisabled(!state.coverSystemEnabled);
      try { localStorage.setItem(COVER_DETECT_KEY, state.coverSystemEnabled ? "1" : "0"); } catch (_) {}
      if (!state.coverSystemEnabled) {
        state.inCover = false; state.peeking = false; resetCoverSampleState();
      } else {
        resetCoverSampleState();
        if (state.aiMode === "indoor") {
          const now = nowMs();
          if (now < (state.shieldLockUntil || 0)) {
            state.coverSystemEnabled = false;
            try { localStorage.setItem(COVER_DETECT_KEY, "0"); } catch (_) {}
            e.target.checked = false;
            showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換空間模式`, 2200);
            return;
          }
          setAiVisionMode("off");
          showToast("🧱 已開啟遮蔽物隱蔽偵測（已自動關閉室內空間作戰模式）", 2000);
          updateHudDom(); syncSelf(true); return;
        }
      }
      updateHudDom(); syncSelf(true);
      showToast(state.coverSystemEnabled ? "🧱 已開啟遮蔽物隱蔽偵測（室外將維持開啟）" : "🌙 已手動關閉遮蔽物隱蔽偵測（切回室外不會強制重開）", 1800);
    });
  }

  const chkHaptic = $("chk-haptic");
  if (chkHaptic) {
    chkHaptic.checked = state.hapticEnabled;
    chkHaptic.addEventListener("change", (e) => {
      state.hapticEnabled = Boolean(e.target.checked);
      try { localStorage.setItem(HAPTIC_KEY, state.hapticEnabled ? "1" : "0"); } catch (_) {}
      if (state.hapticEnabled) triggerHaptic("ar");
      showToast(state.hapticEnabled ? "📳 已開啟射擊與戰鬥震動回饋" : "🔇 已關閉震動回饋", 1500);
    });
  }

  const chkAi = $("chk-ai");
  if (chkAi) { chkAi.disabled = false; chkAi.checked = false; chkAi.addEventListener("change", (e) => { setAiVisionMode(e.target.checked ? "indoor" : "off"); updateHudDom(); }); }
  const chkOutdoorAi = $("chk-outdoor-ai");
  if (chkOutdoorAi) { chkOutdoorAi.disabled = false; chkOutdoorAi.checked = false; chkOutdoorAi.addEventListener("change", (e) => { setAiVisionMode(e.target.checked ? "outdoor" : "off"); updateHudDom(); }); }

  on("chk-fullscreen", "change", async (e) => {
    const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    if (e.target.checked) {
      if (!reqFs) { e.target.checked = false; showToast("📱 iPhone Safari 不支援網頁全螢幕，請點底部「分享 → 加入主畫面」開啟全螢幕！", 3400); return; }
      try {
        await reqFs.call(document.documentElement);
        if (state.orientationMode !== "auto") applyOrientationMode(state.orientationMode, false);
      } catch (_) { e.target.checked = false; showToast("📱 此瀏覽器不支援直接切換全螢幕，可「加入主畫面」使用全螢幕", 2600); }
    } else if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
  });
  document.addEventListener("fullscreenchange", () => { if ($("chk-fullscreen")) $("chk-fullscreen").checked = Boolean(document.fullscreenElement); });

  const selOrient = $("sel-orientation-mode");
  if (selOrient) { selOrient.value = state.orientationMode; selOrient.addEventListener("change", (e) => applyOrientationMode(e.target.value, true)); }
  const chkLeft = $("chk-left-hand");
  if (chkLeft) {
    chkLeft.checked = state.leftHand;
    chkLeft.addEventListener("change", (e) => {
      state.leftHand = Boolean(e.target.checked);
      try { localStorage.setItem(LEFT_HAND_KEY, state.leftHand ? "1" : "0"); } catch (_) {}
      updateHudDom(); showToast(state.leftHand ? "🤚 已切換為左手模式（按鈕交換＋鏡像持槍）" : "🤚 已切換為右手模式", 1500);
    });
  }
  const chkSwap = $("chk-swap-radials");
  if (chkSwap) {
    chkSwap.checked = state.swapRadials;
    chkSwap.addEventListener("change", (e) => {
      state.swapRadials = Boolean(e.target.checked);
      try { localStorage.setItem(SWAP_RADIALS_KEY, state.swapRadials ? "1" : "0"); } catch (_) {}
      updateHudDom(); showToast("🔄 已交換戰術用品與道具左右位置", 1400);
    });
  }

  on("chk-targets", "change", (e) => { state.targetsEnabled = Boolean(e.target.checked); if (state.targetsEnabled) spawnTestTargets(); else state.targets = []; });
  on("chk-dg-test", "change", (e) => { setTestSiteEnabled(Boolean(e.target.checked), state.lat, state.lng, state.heading); syncDungeonMapPins(); updateHudDom(); });
  const selVar = $("sel-dg-test-variant");
  if (selVar) { selVar.value = getTestSiteVariant(); selVar.addEventListener("change", (e) => { setTestSiteVariant(e.target.value); syncDungeonMapPins(); }); }
  on("btn-dg-rescan", "click", async () => {
    showToast("🌲 正在掃描附近公園據點與建築輪廓…", 1600);
    await Promise.all([
      refreshNearbyParkSites(state.lat, state.lng, true),
      refreshNearbyBuildings(state.lat, state.lng, true),
      updateGeoRegionState(true),
    ]);
    syncDungeonMapPins(); updateHudDom();
    showToast(`🌲 掃描完成：${getDungeonStats().osmStatus} · ${getBuildingScanStatus()}`, 2600);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapPins(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("⏱️ 已重置室內測試冷卻", 1400); });

  const rngCompass = $("rng-compass");
  if (rngCompass) {
    rngCompass.value = String(state.compassOffset);
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
    rngCompass.addEventListener("input", (e) => {
      state.compassOffset = Number(e.target.value) || 0;
      if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
      try { localStorage.setItem(COMPASS_OFFSET_KEY, String(state.compassOffset)); } catch (_) {}
    });
  }
  on("btn-logout", "click", () => logoutToLobby(false));

  initGamepad({
    getState: () => state, showToast, playTone, isModalOpen: isAnyModalOpen,
    onCloseModals: () => {
      const npcBox = $("npc-dialog-box");
      if (npcBox && !npcBox.classList.contains("hidden")) { $("btn-npc-close")?.click(); return; }
      if (isTacMapOpen()) closeTacMap(); else closeAllModals();
    },
    onFirePress: () => {
      unlockAudio();
      if (isManualUnlockableShield(nowMs())) {
        state.shieldOn = false; state.firing = false; playTone("hit");
        showToast("⚔️ 已透過手把板機解除自動保護，恢復作戰", 1500);
        updateHudDom(); syncSelf(true); return;
      }
      state.firing = true; fireOneShot();
    },
    onFireHold: () => { state.firing = true; },
    onFireRelease: () => { state.firing = false; },
    onReload: startReload, onCycleWeapon: cycleWeaponSlot, onCycleScope: cycleScopeZoom,
    onRiotHoldStart: () => startRiot(null), onRiotHoldEnd: endRiot,
    onQuickFrag: () => equipThrowable("frag"), onEquipThrowable: (type) => equipThrowable(type),
    onCancelThrowable: () => {
      if (!state.heldThrowable) return;
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    },
    onUseSupply: (itemId) => triggerSupplyAction(itemId),
    onInteract: triggerPrimaryContextInteract,
    onFloorDelta: (delta) => {
      if (state.aiMode !== "indoor") return;
      manualAdjustSpaceFloor(delta);
      updateHudDom();
    },
    onToggleMap: () => { if (isTacMapOpen()) closeTacMap(); else { syncDungeonMapPins(); openTacMap(); } },
    onOpenBag: () => openBagModal("bag"),
    onOpenShop: () => {
      if (state.inDungeon || isCustomRoomActive(state)) { showToast("🚫 副本、突圍與對戰房進行中嚴禁購買或販售物品", 1800); return; }
      openShopModal("coins");
    },
    onOpenParty: () => $("btn-party")?.click(),
    onOpenMissions: (tab) => openMissionsModal(tab || "daily"),
    onOpenRank: () => $("btn-rank")?.click(),
    onOpenCalib: openCalib,
    onStartSkirmish: () => { unlockAudio(); openSpaceScanModal({ kind: "quick", title: "快速戰鬥（單人）" }); },
    onOpenSettings: () => { renderTauntSettingsUi(); syncAiModeUi(); updateHudDom(); openModal("modal-settings"); },
    onExitDungeon: handleGamepadExitDungeon,
    onExitVr: () => setVrMode(false, true),
    onStatusChanged: updateGamepadStatusDom,
  });
}

async function boot() {
  initVisionAi({
    showToast, syncSelf, hasCameraStream,
    switchCameraFacing, restoreBattleCamera, getCameraMeta,
    isPveBusy: () => Boolean(state.inDungeon || isSkirmishActive() || isZombieHordeActive()),
  });
  initSensors({ showToast, updateHudDom, recordAntiCheatViolation, syncDungeonMapPins, isAuthReady: () => Boolean(auth) });
  initDevTools({
    getDb: () => db, getFb: () => fb,
    showToast, updateHudDom, syncSelf, syncDistanceWheelPanel, renderWeaponStrip, closeAllModals, captureAcLedger, revivePlayer, sendDevReviveEvent,
  });

  initCustomRoom({
    getDb: () => db,
    getFb: () => fb,
    showToast,
    openModal,
    closeAllModals,
    updateHudDom,
    syncSelf,
    syncDungeonMapPins,
    syncAiModeUi,
    renderWeaponStrip,
    openClothingScan: () => $("btn-open-clothing-scan")?.click(),
    isBusyInPve: () => Boolean(state.inDungeon || isSkirmishActive() || isZombieHordeActive()),
    onOobEliminated: () => applyPlayerDamage(999, "戰場出界", "torso", { isCustomRoomOob: true }),
    onRoomStateChanged: () => { if (isTacMapOpen()) updateTacMap(state, true); },
  });

  initMissionsUi({
    getState: () => state, now: nowMs, openModal, showToast, playTone, updateHudDom, syncSelf, grantRandomCraftParts,
  });

  initBagUi({
    getState: () => state, now: nowMs, MAX_ARMOR_HP, HELMET_TIERS, STASH_MAX_WEIGHT, STASH_MAX_SLOTS,
    ensureCraftPartsObj, ensureTierBlueprints, renderArmoryModal,
    renderWorkbenchWeapons, renderWorkbenchAttachments, openModal,
    onOpenMissions: (tab) => openMissionsModal(tab || "achievements"),
    playTone, showToast, updateHudDom, syncSelf, captureAcLedger,
  });
  initArmoryUi({
    getState: () => state, WEAPON_CATALOG, WEAPON_MAP, DEFAULT_WEAPONS,
    isHeavyWeapon, isWeaponOwned, isModOwned, isAttachmentAllowedForWeapon,
    getComputedWeaponStats, getSlotWeapon, getCurrentWeapon,
    ensureCraftPartsObj, ensureTierBlueprints, getWeaponCraftRecipe, getAttachmentCraftRecipe,
    getCraftPartName, findAvailableBlueprint, startWeaponEquip, syncDistanceWheelPanel,
    renderWeaponStrip, openBagModal, openModal, playTone, playGunshot, showToast, updateHudDom, syncSelf, captureAcLedger,
  });
  initShopUi({
    getState: () => state, getDb: () => db, getFb: () => fb, now: nowMs, RIOT_MAX_HP, fmtMMSS,
    playTone, showToast, openModal, updateHudDom, syncSelf, openReviveSyringeModal,
    captureAcLedger, getEffectiveRiotMaxHp,
    onOpenMissions: (tab) => openMissionsModal(tab || "daily"),
  });
  initPartyUi({
    getState: () => state, now: nowMs, distMeters, activeWindowMs: ACTIVE_WINDOW_MS, openModal, showToast,
    onTransferLeader: (targetUid, targetName) => {
      state.partyLeaderUid = targetUid; state.partyLeaderUpdatedAt = nowMs();
      showToast(`👑 已將隊長交接給 ${targetName}`, 1800); renderPartyModal(state, ACTIVE_WINDOW_MS, nowMs()); syncSelf(true);
    },
    onLeaveParty: () => {
      if (state.inDungeon) return;
      state.partyCode = ""; state.partyPass = ""; state.partyKey = ""; state.partyLeaderUid = "";
      state.forcedShieldUntil = nowMs() + 30000; closeAllModals();
      showToast("🚪 已退出組隊，強制開啟 30 秒被動保護", 2400); updateHudDom(); syncSelf(true);
    },
  });
  initTacMap({
    getState: () => state, now: nowMs, isAlly: (p) => isAllyPlayer(p, state),
    distMeters, bearingDeg, offsetLatLng, showToast,
    onSetRocketDist: (d) => setActiveWheelDist(d),
    onRefreshCountryView: (force) => refreshCountryMapData(force),
  });
  initDungeon({
    getState: () => state, now: nowMs, distMeters, offsetLatLng, fmtMMSS, showToast, playTone, updateHudDom, syncSelf, renderSupplyStrip,
    captureAcLedger, getEffectiveRiotMaxHp,
    onSitesUpdated: syncDungeonMapPins, onPlayerHit: applyPlayerDamage,
    onLootPickup: () => recordMissionProgress(state, "loot_crate", 1),
    onMissionProgress: (key, amt) => recordMissionProgress(state, key, amt),
    onTestVehicleCleared: () => restoreTestVehicleSnapshot("擊毀測試載具"),
    onTestRoadStart: captureTestRoadSnapshot, onTestRoadFinished: (completed) => restoreTestRoadSnapshot(completed),
    onRandomZombieAutoExit: (cleared, msg) => {
      if (msg) showToast(msg, 3200);
      exitDungeon(false, false);
    },
  });
  initTutorial({ getState: () => state, spawnTestTargets, showToast, playTone, updateHudDom, syncSelf });

  applyLanguage(state.lang);
  bindUiEvents();
  syncAiModeUi();
  renderTauntSettingsUi();

  renderWebViewWarningBanner();
  initFunnelAnalytics({ getDb: () => db, getFb: () => fb });
  trackFunnelStep("lobby_open");

  const roomInviteCode = parseCustomRoomInviteFromUrl();
  if (roomInviteCode) {
    pendingCustomRoomCode = roomInviteCode;
    try {
      pendingCustomRoomPass = (new URLSearchParams(window.location.search).get("pw") || "").trim().slice(0, 16);
    } catch (_) {
      pendingCustomRoomPass = "";
    }
    const invBanner = $("lobby-invite-banner");
    if (invBanner) {
      invBanner.classList.remove("hidden");
      invBanner.textContent = `⚔️ 已自動帶入好友的自訂對戰房 #${roomInviteCode}，輸入代號並部署後將自動進房！`;
    }
  } else {
    const inviteInfo = applyPartyInviteFromUrl();
    if (inviteInfo.invited) {
      pendingCqbInvite = Boolean(inviteInfo.isCqb);
      const invBanner = $("lobby-invite-banner");
      if (invBanner) {
        invBanner.classList.remove("hidden");
        invBanner.textContent = inviteInfo.isCqb
          ? `🔗 已自動帶入好友的【室內 CQB 小隊】隊號「${inviteInfo.partyCode}」，輸入代號後點擊部署即可開戰！`
          : `🔗 已自動帶入好友的小隊「${inviteInfo.partyCode}」，輸入代號後點擊部署即可同房！`;
      }
    }
  }

  await initFirebase();
  flushFunnelQueue().catch(() => {});
  refreshLobbyDeviceLockBanner();
  runGpsMockCheck();
  const gpsPassPoll = setInterval(() => {
    if (state.mockChecked) {
      trackFunnelStep("gps_passed");
      clearInterval(gpsPassPoll);
    }
  }, 500);
  setTimeout(() => clearInterval(gpsPassPoll), 15000);

  requestAnimationFrame(mainLoop);
}

boot();
