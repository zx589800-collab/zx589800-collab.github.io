// ==========================================================
// GLOBAL AR HUNT V12 - 主戰場核心控制器 (game.js)
// 1. 模組歸檔拆分：道路物資／防作弊／地理分區遷至 world_spawner.js?v=12.0、戰鬥／防毒面具／樓道跨層與 PvP 同步遷至 combat_pvp.js?v=12.0、HUD／VR 鏡像／彈窗遷至 hud_ui.js?v=12.0
// 2. 全面取消看廣告復活（統一改為 10 秒手動復活，對戰房 5 秒）；獎勵廣告統一交由 ads.js?v=12.0 (showDungeonSalvageAd) 專供副本死亡領取 30% 純遊戲幣收益
// 3. 完整串接 V11.5 喪屍感染區防毒面具／濾毒罐循環 (stepInfectionAndGasMask / useGasFilterCanister)、都市道路醫療包生成 (stepWorldMedkits) 與全域像素圖示初始化 (hydratePxIcons)
// 4. 全面移除系統 Emoji 與第三方遊戲字樣，保留 100% 既有功能（自訂對戰房、VR 雙眼、360° 掃描、手把、任務／勳章／復活針與所有副本）
// ==========================================================
import {
  $, on, generateSessionId, clamp, normDeg, diffDeg, distMeters, bearingDeg,
  offsetLatLng, calcRocketDamage, fmtMMSS, escHtml, addPlatformRankStats,
} from "./utils.js?v=12.0";
import {
  unlockAudio, playGunshot, playTone, playReloadStage,
  setUnderwaterAudioMuffle, updateVehicleEngineAudio, stopVehicleEngineAudio, suspendAudioEngine,
} from "./audio.js?v=12.0";
import {
  readPartyInputs, buildPartyKey, validatePartyJoin, applyPartyInviteFromUrl,
  isAllyPlayer, initPartyUi, renderPartyModal,
} from "./party.js?v=12.0";
import {
  initTacMap, openTacMap, closeTacMap, toggleTranslucentTacMap, isTacMapOpen, showMapAlert, setDungeonMarkers, updateTacMap,
} from "./map.js?v=12.0";
import {
  refreshNearbyBuildings, getBuildingScanStatus, snapToNearestRoadOutsideBuildings,
  setBuildingsPcMode, isPointInsideAnyBuilding, findNearestBuilding,
} from "./buildings.js?v=12.0";
import {
  EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_LOOT_M, INTERACT_RANGE_EXTRACT_M, DUNGEON_MODES,
  isSkirmishActive, isZombieHordeActive, getCurrentRandomZombieZone, getZombieZoneDoc,
  initDungeon, getDungeonStats, getTestSiteVariant, setTestSiteVariant, setTestSiteEnabled,
  clearTestSiteCooldown, refreshNearbyParkSites, spawnAirdropNow, removeActiveAirdrop,
  stepAirdropSpawner, getAllDungeonSites, getSiteById, getSiteVariant, getSiteStatus,
  tryClaimSiteSlot, releaseSiteSlot, attachDungeonSlotListener, detachDungeonSlotListener,
  buildDungeonMapMarkers, buildWaveMobs, buildMilitaryReinforceMobs, rollRandomDropItems, getModeReward,
  grantRandomCraftParts, stepV9Scene, openLootCrate, clearV9Scene, getV9SceneEntities,
  getDistanceToLargeParkBoundary, getActiveExtractionPoint, abandonActiveMission,
  getDungeonDeathSalvageCoins,
} from "./dungeon.js?v=12.0";
import {
  initCustomRoom, openCustomRoomModal, joinCustomRoom, leaveCustomRoom,
  stepCustomRoom, parseCustomRoomInviteFromUrl, isCustomRoomActive,
  isCustomRoomItemBanned, isCustomRoomWeaponBanned, enforceCustomRoomLegalLoadout,
  isSameCustomRoomPlane,
} from "./custom_room.js?v=12.0";
import {
  initGuildSystem, openGuildModal, attachGuildListener, detachGuildListener,
  hasClaimableGuildReward, ensureGuildMissionState,
} from "./guild.js?v=12.0";
import {
  initMissionsUi, openMissionsModal, ensureMissionsState,
  recordMissionProgress, computeMedalPerks,
} from "./missions.js?v=12.0";
import {
  MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, isNoDropHonorItem,
  refundLegacyReviveTickets, normalizeQuickSupplies, normalizeInv, ensureDailyReset,
  claimStarterCoins, initShopUi, openShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
  attachExchangeListeners, detachExchangeListeners,
} from "./shop.js?v=12.0";
import { drawRadar, renderArFrame } from "./renderer.js?v=12.0";
import { setVrRenderOptions, setPcRenderQuality, resetScene3DVisualState } from "./scene3d.js?v=12.0";
import {
  initGamepad, stepGamepad, resetSplitAim, triggerGamepadRumble,
  getGamepadControlMode, setGamepadControlMode,
} from "./gamepad.js?v=12.0";
import { APPEARANCE_OPTIONS, DEFAULT_APPEARANCE } from "./sprites.js?v=12.0";
import {
  initTutorial, clearTutorialHighlight, startTutorial, finishTutorial, advanceTutorialIf,
} from "./tutorial.js?v=12.0";
import {
  initBagUi, openBagModal, renderBagView, setActiveBagCat, ensureQuickSupplies, ensureApparelState,
} from "./bag_ui.js?v=12.0";
import {
  initArmoryUi, renderArmoryModal, renderWorkbenchWeapons, renderWorkbenchAttachments,
} from "./armory_ui.js?v=12.0";
import { applyI18nToDom } from "./i18n.js?v=12.0";
import {
  initFunnelAnalytics, renderWebViewWarningBanner, trackFunnelStep, flushFunnelQueue,
} from "./analytics.js?v=12.0";
import { showDungeonSalvageAd, cancelActiveAd } from "./ads.js?v=12.0";
import {
  FIREBASE_CONFIG, ACTIVE_WINDOW_MS, FORCE_PROTECT_MS, HP_REGEN_DELAY_MS,
  HP_REGEN_PER_SEC, MEDKIT_PICKUP_M, MEDKIT_HEAL, MAX_HP, MAX_ARMOR_HP,
  RIOT_MAX_HP, ROCKET_BLAST_M, SMOKE_RADIUS_M, PUMP_SHELL_RELOAD_MS,
  GL_SHELL_RELOAD_MS, STASH_MAX_WEIGHT, STASH_MAX_SLOTS, DEVICE_LOCK_MS,
  DEVICE_LOCK_KEY, LEFT_HAND_KEY, SWAP_RADIALS_KEY, COVER_DETECT_KEY, HAPTIC_KEY,
  LANG_KEY, COMPASS_OFFSET_KEY, GUEST_UID_KEY, VR_IPD_KEY, AIM_SPLIT_KEY,
  AIM_STICK_KEY, AIM_SENS_KEY, GP_VIB_KEY, INDOOR_MATCH_KEY, KILL_TAUNT_KEY,
  KILL_TAUNT_STICKERS, HELMET_TIERS, DEFAULT_WEAPONS, WEAPON_CATALOG,
  WEAPON_MAP, STARTER_LOADOUT_IDS,
  getTauntStickerMeta, isHeavyWeapon, isLauncherWeapon, isAttachmentAllowedForWeapon,
  state, nowMs, canUseIronSight, getComputedWeaponStats, getSlotWeapon,
  getCurrentWeapon, isWeaponOwned, isModOwned, clampAllSlotAmmo, clearReloadState,
  createVitalsSnapshot, applyVitalsSnapshot, ensureCraftPartsObj,
  migrateLegacyPartsToDetailed, ensureTierBlueprints, getWeaponCraftRecipe,
  getAttachmentCraftRecipe, getCraftPartName, findAvailableBlueprint, makeCodenameDocId,
} from "./state.js?v=12.0";
import {
  initVisionAi, setCoverUserDisabled, resetCoverSampleState, syncAiModeUi, setAiVisionMode,
  setSpaceFloor, adjustSpaceFloor, manualAdjustSpaceFloor, setSpaceFloorBounds, formatFloorLabel,
  stepSpaceScan360, getSpaceScanState, markManualScanPortal, applyAutoEnvMode, stepDynamicEnvCheck,
  stepPersonAiDetection, captureSelfClothingFeature, sampleCoverCamera,
  startClothingScanPreview, stopClothingScanPreview, toggleClothingScanCamera,
  captureSelfAccessorySwatch, clearSelfAccessoryFeature, setAccessoryScanZone,
} from "./vision_ai.js?v=12.0";
import {
  initSensors, hasCameraStream, getCameraMeta, refreshGroundElevation, applyOrientationMode,
  runGpsMockCheck, startGpsWatch, stopGpsWatch, startCamera, stopCamera, switchCameraForVr,
  switchCameraFacing, restoreBattleCamera,
  requestIosSensorPermissionsSync, startOrientationSensors, stopOrientationSensors,
} from "./sensors.js?v=12.0";
import {
  initDevTools, restoreTestVehicleSnapshot, restoreTestVehicleSession,
  captureTestRoadSnapshot, restoreTestRoadSnapshot, exitDevTestMode,
  setupChenTesterPanel,
} from "./dev_tools.js?v=12.0";
import {
  initWorldSpawner, resetWorldSession, calibrateWorldServerClock, setAcLoadingCloud,
  ensureLocalMedkits, stepWorldMedkits, captureAcLedger, recordAntiCheatViolation,
  verifyAntiTamperIntegrity, getAcLockState, updateGeoRegionState,
  refreshCountryMapData, loadAndRenderRankModal, setRankPlatformFilter, getCurrentRankScope,
} from "./world_spawner.js?v=12.0";
import {
  BLAST_BASE_SEC, initCombatPvp, getLastSyncMs, getSelfFloor, getDungeonTeamCount,
  triggerHaptic, startWeaponEquip, getCurrentZoom, syncDistanceWheelPanel, setActiveWheelDist,
  useGasFilterCanister, stepInfectionAndGasMask, applyPlayerDamage, triggerSupplyAction,
  finishReloadIfReady, startReload, equipThrowable, computeThrowSolution, computeLauncherSolution,
  fireOneShot, firePcVehicleCoaxShot, quickDisableAutoShield, isWeaponAllowedInWater, enforceWaterWeapon,
  stepProjectiles, stepLauncherLockOn, stepDungeonAi, stepPvpFloorDesyncCheck,
  syncSelf, attachPlayersListener, detachPlayersListener,
  attachHitEventsListener, detachHitEventsListener,
} from "./combat_pvp.js?v=12.0";
import {
  initGuildWar, stepGuildWar, leaveGuildWar, enterGuildStrongholdWar,
  deployGuildWarStructure, placeGuildWarBeacon, refreshStrongholdRecords,
  getAllStrongholdRecords, getStrongholdRecord, setDefenderWeekendSlots,
  scheduleStrongholdChallenge, isGuildWarActive, getActiveGuildWar,
} from "./guild_war.js?v=12.0";
import {
  detectDefaultPlatform, PLATFORM_MODE_KEY, VEHICLE_BOARD_RANGE_M, PC_LEAN_MODE_KEY,
  initPcControls, stepPcControls, openPcVehicleModal, releasePcPointerLock, requestPcPointerLock,
  startPcVehicleBoarding, dismountPcVehicle, savePcLastAlivePos, loadPcLastAlivePos,
  clearPcLastAlivePos, ensurePcOutdoorSafePos, openPcSpawnMapModal, applyPcUiPreferences,
  cyclePcVehicleWeapon, requestPcVehicleSeat, togglePcCameraMode, togglePcVehicleOptics,
  triggerPcLean, triggerPcJump, onPcVehicleDestroyed, resetPcInputState,
  findNearbyAllyVehicle, boardAllyVehicle, leaveAllyVehicle, canBoardOutdoorVehicle,
} from "./pc_controls.js?v=12.0";
import {
  enterPcBuildingInterior, exitPcBuildingInterior, stepInteriorFloor,
  getInteriorInteractHint, togglePcFlashlight, clearPcInteriors3D,
  initInteriorSync, detachBuildingSync, publishArFloorBoundsToBuilding,
} from "./pc_interiors_3d.js?v=12.0";
import {
  stepMilitaryZoneLogic, clearMilitaryZones3D, getMilitaryLootDrops, collectMilitaryLootDrop,
} from "./military_zones.js?v=12.0";
import {
  initTransitSystem, openTransitModal, openTaxiDestinationMapModal,
  getNearestTrainStation, getNearestAirport,
} from "./transit.js?v=12.0";
import { refreshLocalWeather, resetWeatherSkyVisuals } from "./weather_sky.js?v=12.0";
import {
  clearPcVirtualWorld3D, checkVehicleTreeCollision3D, forceRebuildPcWorld3D, isLineOfSightBlockedByBuilding3D,
} from "./pc_world_3d.js?v=12.0";
import {
  initHudUi, getSelectedDungeonSite, setScanQuickBattleMode, adjustScanFloorValues,
  getCachedBagSummary, requestHudUpdate, isHudDirty, getLastHudDomMs,
  showToast, showLobbyError, openModal, closeAllModals, isAnyModalOpen,
  hideVrRightEyeMirrors, syncVrRightEyeMirrors, setVrHudDragMode, resetVrHudPosition,
  bindVrHudDragging, setVrMode, updateStashCoinBankUi, depositStashCoins, withdrawStashCoins,
  openReviveSyringeModal, renderTauntSettingsUi, showDeathTauntCard,
  renderSpaceScanUi, openSpaceScanModal, cancelSpaceScanModal, confirmSpaceScanAndLaunch,
  openDungeonSiteModal, renderWeaponStrip, handleToggleShieldButton,
  bindRadialOrigins, updateGamepadStatusDom, updateHudDom,
} from "./hud_ui.js?v=12.0";
import { hydratePxIcons } from "./pixel_icons.js?v=12.0";

const VR_WIDE_CAM_KEY = "ar_vr_wide_cam_v11";

let db = null, auth = null, fb = null;
let unsubSelfSession = null;
let pendingCqbInvite = false;
let pendingCustomRoomCode = "";
let pendingCustomRoomPass = "";

let lastFrameMs = 0;
let lastEnemyPruneMs = 0;
let lastBldgCheckMs = 0;
let lastGeoCheckMs = 0;
let lastScanUiMs = 0;
let lastRadarDrawMs = 0;
let lastRadarHeading = -999;
let lastRadarLat = 0;
let lastRadarLng = 0;
let idleInspectCooldownUntil = 0;

if (typeof state.stashCoins !== "number") state.stashCoins = 0;
if (typeof state.manualRevivePending !== "boolean") state.manualRevivePending = false;
if (typeof state.reviveSyringeCdUntil !== "number") state.reviveSyringeCdUntil = 0;
if (typeof state.gasMaskOn !== "boolean") state.gasMaskOn = false;
if (typeof state.gasFilterPct !== "number") state.gasFilterPct = 100;
if (typeof state.vrPreferWideCam !== "boolean") {
  try { state.vrPreferWideCam = localStorage.getItem(VR_WIDE_CAM_KEY) !== "0"; } catch (_) { state.vrPreferWideCam = true; }
}
if (typeof state.vrHudDragMode !== "boolean") state.vrHudDragMode = false;

const getEffectiveRiotMaxHp = () => Math.round(RIOT_MAX_HP * (1 + Math.max(0, Number(state.medalPerks?.riotMaxHpBonus || 0))));
const isProtectionActive = (now = nowMs()) => Boolean(
  state.shieldOn
  || (state.platform !== "pc" && state.vehicleShieldOn)
  || now < state.forcedShieldUntil
);
const isManualUnlockableShield = (now = nowMs()) => Boolean(
  state.shieldOn
  && !(state.platform !== "pc" && state.vehicleShieldOn)
  && now >= state.forcedShieldUntil
);

function applyLanguage(lang) {
  const code = applyI18nToDom(lang);
  state.lang = code;
  try { localStorage.setItem(LANG_KEY, code); } catch (_) {}
}

// ── 裝置鎖定與代號綁定 ──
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
  if (lock.loginType !== curType) return { ok: false, error: `同裝置 1 小時鎖定中（剩 ${rem}）：目前僅限以「${lockTypeLabel}」登入【${lock.codename}】，不可切換其他登入方式。` };
  if (isGoogle && lock.uid && uid && lock.uid !== uid) return { ok: false, error: `同裝置 1 小時鎖定中（剩 ${rem}）：不可切換其他 Google 帳號，請以原帳號【${lock.codename}】登入。` };
  if (lock.normName && lock.normName !== makeCodenameDocId(codename)) return { ok: false, error: `同裝置 1 小時鎖定中（剩 ${rem}）：不可更換代號，僅限以【${lock.codename}】登入。` };
  return { ok: true };
}

function refreshLobbyDeviceLockBanner() {
  const lock = readDeviceLoginLock();
  const errBox = $("boot-error-box"), input = $("input-codename");
  if (!lock) return;
  if (input && !input.value.trim()) input.value = lock.codename;
  if (errBox) {
    errBox.classList.remove("hidden");
    errBox.textContent = `同裝置 1 小時鎖定中（剩 ${fmtMMSS(lock.expiresAt - nowMs())}）：限以「${lock.loginType === "google" ? "Google 帳號" : "遊客"}」登入【${lock.codename}】`;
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
      if (!isGoogle) return { ok: false, error: `代號【${data.codename || codename}】已被 Google 帳號綁定，遊客無法使用！` };
      if (data.ownerUid && data.ownerUid !== uid) return { ok: false, error: `代號【${data.codename || codename}】已被其他 Google 帳號綁定，請更換其他代號！` };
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
    return { ok: false, error: `無法驗證代號綁定狀態（${err?.code || "連線異常"}），請稍後重試` };
  }
}

// ── Firestore 讀寫配額熔斷警鈴、全域 onSnapshot 退訂註冊表與標準 Timestamp TTL 工具 ──
const activeFirestoreUnsubs = new Map();
let firestoreSubSeq = 0;
const fsQuotaState = {
  bootAt: Date.now(),
  readCalls: [],     // [tsMs, ...]
  readDocs: [],      // [{ ts, count }, ...]
  writeCalls: [],    // [tsMs, ...]
  lastReadWarnAt: 0,
  lastWriteWarnAt: 0,
  totalReads: 0,
  totalReadDocs: 0,
  totalWrites: 0,
};

function pruneQuotaWindow(now) {
  const cutoff = now - 60000;
  while (fsQuotaState.readCalls.length && fsQuotaState.readCalls[0] < cutoff) fsQuotaState.readCalls.shift();
  while (fsQuotaState.readDocs.length && fsQuotaState.readDocs[0].ts < cutoff) fsQuotaState.readDocs.shift();
  while (fsQuotaState.writeCalls.length && fsQuotaState.writeCalls[0] < cutoff) fsQuotaState.writeCalls.shift();
}

function getFirestoreQuotaStats() {
  const now = Date.now();
  pruneQuotaWindow(now);
  const docsIn60s = fsQuotaState.readDocs.reduce((acc, item) => acc + item.count, 0);
  return {
    readsLast60s: fsQuotaState.readCalls.length,
    readDocsLast60s: docsIn60s,
    writesLast60s: fsQuotaState.writeCalls.length,
    totalReads: fsQuotaState.totalReads,
    totalReadDocs: fsQuotaState.totalReadDocs,
    totalWrites: fsQuotaState.totalWrites,
    activeListeners: activeFirestoreUnsubs.size,
  };
}

function recordFirestoreRead(docCount = 1, opName = "read") {
  const now = Date.now();
  pruneQuotaWindow(now);
  const cnt = Math.max(0, Math.round(Number(docCount) || 0));
  fsQuotaState.readCalls.push(now);
  fsQuotaState.totalReads += 1;
  if (cnt > 0) {
    fsQuotaState.readDocs.push({ ts: now, count: cnt });
    fsQuotaState.totalReadDocs += cnt;
  }
  const docsIn60s = fsQuotaState.readDocs.reduce((acc, item) => acc + item.count, 0);
  const pastBootGrace = (now - fsQuotaState.bootAt) >= 15000;
  if (pastBootGrace && (fsQuotaState.readCalls.length > 30 || docsIn60s > 60) && (now - fsQuotaState.lastReadWarnAt) >= 10000) {
    fsQuotaState.lastReadWarnAt = now;
    try {
      console.error(`[Firestore Quota Guard] 高頻讀取警告 (${opName})：60秒內呼叫 ${fsQuotaState.readCalls.length} 次 / 讀取 ${docsIn60s} 檔，目前監聽器 ${activeFirestoreUnsubs.size} 個`);
      console.trace("[Firestore Quota Guard]");
    } catch (_) {}
  }
}

function recordFirestoreWrite(opName = "write", isCritical = false) {
  const now = Date.now();
  pruneQuotaWindow(now);
  fsQuotaState.writeCalls.push(now);
  fsQuotaState.totalWrites += 1;
  const count60s = fsQuotaState.writeCalls.length;
  if (count60s > 10 && (now - fsQuotaState.lastWriteWarnAt) >= 6000) {
    fsQuotaState.lastWriteWarnAt = now;
    try {
      console.error(`[Firestore Quota Guard] 高頻寫入警告 (${opName})：60秒內已寫入 ${count60s} 次（門檻 10 次）`);
      console.trace("[Firestore Quota Guard]");
    } catch (_) {}
  }
  if (!isCritical && count60s > 15 && (state.devTestMode || window.__firestoreQuotaBlockNonEssential)) {
    try {
      console.warn(`[Firestore Quota Guard] 開發模式熔斷已攔截非必要寫入 (${opName})，60秒累計 ${count60s} 次`);
    } catch (_) {}
    return false;
  }
  return true;
}

export function unsubscribeAllFirestoreListeners() {
  activeFirestoreUnsubs.forEach((unsub) => {
    try { if (typeof unsub === "function") unsub(); } catch (_) {}
  });
  activeFirestoreUnsubs.clear();
}

function wrapFirestoreWithQuotaGuard(fsMod) {
  if (!fsMod) return fsMod;
  const wrapped = { ...fsMod };
  wrapped.makeExpireAt = (ttlMs) => {
    const safeMs = Math.max(60000, Number(ttlMs) || 3600000);
    const targetMs = Date.now() + safeMs;
    if (fsMod.Timestamp?.fromMillis) return fsMod.Timestamp.fromMillis(targetMs);
    return new Date(targetMs);
  };
  wrapped.unsubscribeAllListeners = unsubscribeAllFirestoreListeners;
  wrapped.getQuotaStats = getFirestoreQuotaStats;

  if (typeof fsMod.getDoc === "function") {
    wrapped.getDoc = async (...args) => {
      const snap = await fsMod.getDoc(...args);
      recordFirestoreRead(snap?.exists?.() ? 1 : 0, "getDoc");
      return snap;
    };
  }
  if (typeof fsMod.getDocs === "function") {
    wrapped.getDocs = async (...args) => {
      const snap = await fsMod.getDocs(...args);
      recordFirestoreRead(snap?.size ?? 1, "getDocs");
      return snap;
    };
  }
  if (typeof fsMod.setDoc === "function") {
    wrapped.setDoc = async (ref, data, ...rest) => {
      const path = String(ref?.path || "");
      const isCrit = path.startsWith("codenames/") || path.startsWith("guilds/") || path.startsWith("exchange_listings/") || path.startsWith("lottery_pool/") || (data && data.online === false);
      if (!recordFirestoreWrite(`setDoc:${path || "doc"}`, isCrit)) return;
      return fsMod.setDoc(ref, data, ...rest);
    };
  }
  if (typeof fsMod.updateDoc === "function") {
    wrapped.updateDoc = async (ref, data, ...rest) => {
      const path = String(ref?.path || "");
      const isCrit = path.startsWith("guilds/") || path.startsWith("exchange_listings/");
      if (!recordFirestoreWrite(`updateDoc:${path || "doc"}`, isCrit)) return;
      return fsMod.updateDoc(ref, data, ...rest);
    };
  }
  if (typeof fsMod.addDoc === "function") {
    wrapped.addDoc = async (colRef, data, ...rest) => {
      const path = String(colRef?.path || "");
      if (!recordFirestoreWrite(`addDoc:${path || "col"}`, false)) return null;
      return fsMod.addDoc(colRef, data, ...rest);
    };
  }
  if (typeof fsMod.deleteDoc === "function") {
    wrapped.deleteDoc = async (ref, ...rest) => {
      const path = String(ref?.path || "");
      recordFirestoreWrite(`deleteDoc:${path || "doc"}`, true);
      return fsMod.deleteDoc(ref, ...rest);
    };
  }
  if (typeof fsMod.onSnapshot === "function") {
    wrapped.onSnapshot = (target, onNext, onError, ...rest) => {
      const subId = `sub_${++firestoreSubSeq}`;
      const targetLabel = String(target?.path || target?._query?.path?.segments?.join?.("/") || "query");
      const wrappedOnNext = (snap) => {
        try {
          const isLocal = Boolean(snap?.metadata?.fromCache || snap?.metadata?.hasPendingWrites);
          if (!isLocal) {
            const changed = typeof snap?.docChanges === "function" ? snap.docChanges().length : (snap?.exists?.() ? 1 : 0);
            if (changed > 0) recordFirestoreRead(changed, `onSnapshot:${targetLabel}`);
          }
        } catch (_) {}
        return typeof onNext === "function" ? onNext(snap) : undefined;
      };
      const rawUnsub = fsMod.onSnapshot(target, wrappedOnNext, onError, ...rest);
      const managedUnsub = () => {
        activeFirestoreUnsubs.delete(subId);
        try { if (typeof rawUnsub === "function") rawUnsub(); } catch (_) {}
      };
      activeFirestoreUnsubs.set(subId, managedUnsub);
      return managedUnsub;
    };
  }
  if (typeof window !== "undefined") {
    window.__getFirestoreQuotaStats = getFirestoreQuotaStats;
  }
  return wrapped;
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
    fb = { ...authMod, ...wrapFirestoreWithQuotaGuard(fsMod) };
    fsQuotaState.bootAt = Date.now();
    if (pill) { pill.classList.remove("err"); pill.classList.add("ok"); }
    if (pillText) pillText.textContent = "GLOBAL SERVER V12 · CLOUD ONLINE";
    if (errBox && !readDeviceLoginLock()) errBox.classList.add("hidden");
    if (state.mockChecked && $("btn-google-login")) $("btn-google-login").disabled = false;
    return true;
  } catch (err) {
    if (pill) pill.classList.add("err");
    if (pillText) pillText.textContent = "GLOBAL SERVER V12 · LOCAL FALLBACK";
    if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = `雲端連線失敗（${err?.message || "網路異常"}），已暫時切換本機模式。`; }
    return false;
  }
}

async function loadCloudProfile(uid) {
  state.boundCodename = "";
  if (!db || !fb?.doc || !fb?.getDoc || !uid) return { cloudClaimed: false };
  setAcLoadingCloud(true);
  try {
    const snap = await fb.getDoc(fb.doc(db, "players", uid));
    if (!snap.exists()) return { cloudClaimed: false };
    const d = snap.data() || {};
    state._cloudRuleSnap = {
      keys: Object.keys(d).length,
      isGoogle: d.isGoogle ?? null,
      hasGuestExpireAt: d.guestExpireAt != null,
      coins: d.coins ?? null,
      stashCoins: d.stashCoins ?? null,
      points: d.points ?? null,
      bonds: d.bonds ?? null,
      kills: d.kills ?? null,
      deaths: d.deaths ?? null,
      mobilePoints: d.mobilePoints ?? null,
      mobileKills: d.mobileKills ?? null,
      pcPoints: d.pcPoints ?? null,
      pcKills: d.pcKills ?? null,
      guildId: d.guildId ?? null,
      guildRole: d.guildRole ?? null,
      guildHearts: d.guildHearts ?? null,
      pcVehiclesKind: d.pcVehicles == null ? null : (Array.isArray(d.pcVehicles) ? `list(${d.pcVehicles.length})` : typeof d.pcVehicles),
      stashLen: Array.isArray(d.stash) ? d.stash.length : typeof d.stash,
      lootBagLen: Array.isArray(d.lootBag) ? d.lootBag.length : typeof d.lootBag,
    };
    state.boundCodename = String(d.boundCodename || "");
    state.kills = Math.max(0, Math.ceil(Number(d.kills || 0)));
    state.deaths = Math.max(0, Math.ceil(Number(d.deaths || 0)));
    state.points = Math.max(0, Number(d.points || 0)); state.coins = Math.max(0, Number(d.coins || 0));
    const hasSplitRank = (d.mobilePoints != null) || (d.pcPoints != null) || (d.mobileKills != null) || (d.pcKills != null);
    state.mobilePoints = d.mobilePoints != null ? Math.max(0, Math.ceil(Number(d.mobilePoints || 0))) : (!hasSplitRank ? Math.max(0, Math.floor(state.points)) : 0);
    state.mobileKills = d.mobileKills != null ? Math.max(0, Math.ceil(Number(d.mobileKills || 0))) : (!hasSplitRank ? Math.max(0, Math.floor(state.kills)) : 0);
    state.pcPoints = Math.max(0, Math.ceil(Number(d.pcPoints || 0)));
    state.pcKills = Math.max(0, Math.ceil(Number(d.pcKills || 0)));
    state.stashCoins = Math.max(0, Math.floor(Number(d.stashCoins || 0)));
    state.rockets = typeof d.rockets === "number" ? d.rockets : 1;
    state.revives = Number(d.revives || 0); state.lotteryTicketMonth = String(d.lotteryTicketMonth || "");
    state.hasRiotShield = Boolean(d.hasRiotShield);
    state.maxArmorHp = Number(d.maxArmorHp || MAX_ARMOR_HP);
    state.armorHp = d.armorHp != null ? clamp(Number(d.armorHp), 0, state.maxArmorHp) : state.maxArmorHp;
    state.helmetTier = Number(d.helmetTier || 0); state.helmetHp = Number(d.helmetHp || 0); state.helmetMaxHp = Number(d.helmetMaxHp || 0);
    state.gasFilterPct = d.gasFilterPct != null ? clamp(Number(d.gasFilterPct), 0, 100) : 100;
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
    if (typeof d.guildId === "string") state.guildId = d.guildId;
    if (typeof d.guildName === "string") state.guildName = d.guildName;
    if (typeof d.guildIcon === "string") state.guildIcon = d.guildIcon;
    if (typeof d.guildRole === "string") state.guildRole = d.guildRole;
    state.guildHearts = Math.max(0, Math.floor(Number(d.guildHearts || 0)));
    if (d.guildMissionProgress && typeof d.guildMissionProgress === "object") {
      state.guildMissionProgress = d.guildMissionProgress;
    }
    if (Array.isArray(d.ownedPcVehicles)) state.ownedPcVehicles = d.ownedPcVehicles.slice(0, 10);
    // 保留雲端 PC 最後存活座標（若登出時未死亡，下次登入還原於原處）
    state._cloudPcLastPos = null;
    const pcLat = Number(d.pcLastLat);
    const pcLng = Number(d.pcLastLng);
    const wasDeadOnCloud = Number(d.deadUntil || 0) > nowMs() || Number(d.hp ?? 100) <= 0;
    if (!wasDeadOnCloud && Number.isFinite(pcLat) && Number.isFinite(pcLng) && !(pcLat === 0 && pcLng === 0)) {
      state._cloudPcLastPos = { lat: pcLat, lng: pcLng };
    } else if (!wasDeadOnCloud && d.platform === "pc" && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng)) && !(Number(d.lat) === 0 && Number(d.lng) === 0)) {
      state._cloudPcLastPos = { lat: Number(d.lat), lng: Number(d.lng) };
    }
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
    ensureGuildMissionState(state, nowMs());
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
  } catch (err) {
    try { console.warn("[loadCloudProfile] failed:", err); } catch (_) {}
    return { cloudClaimed: false };
  }
  finally { setAcLoadingCloud(false); captureAcLedger(); }
}

const getLocalSessionStorageKey = (uid) => `ar_active_session_${uid}`;
function detachSessionGuard() { if (unsubSelfSession) { try { unsubSelfSession(); } catch (_) {} unsubSelfSession = null; } }

function forceKickDuplicateSession(reason) {
  if (!state.inGame) return;
  showToast(reason, 4200);
  logoutToLobby(true);
  const errBox = $("boot-error-box");
  if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = reason; }
}

function attachSessionGuard(initialSyncOk = true) {
  detachSessionGuard();
  if (!state.uid || !state.sessionId) return;
  try { localStorage.setItem(getLocalSessionStorageKey(state.uid), state.sessionId); } catch (_) {}
  if (!db || !fb?.doc || !fb?.onSnapshot) return;
  let seenOwnSession = Boolean(initialSyncOk);
  let resyncAttempted = false;
  try {
    unsubSelfSession = fb.onSnapshot(fb.doc(db, "players", state.uid), (snap) => {
      if (!state.inGame || !snap.exists()) return;
      // 忽略本機快取與尚未獲伺服器確認的樂觀寫入，避免寫入被拒回滾時把舊 sessionId 誤判為他機登入
      if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
      const d = snap.data() || {};
      if (!d.sessionId) return;
      if (d.sessionId === state.sessionId) {
        seenOwnSession = true;
        return;
      }
      if (state.lastSyncErr) return;
      const remoteSeen = Number(d.lastSeenMs || 0);
      const isNewerOtherDevice = remoteSeen > (state.loginTs + 2500);
      if (!seenOwnSession) {
        if (!isNewerOtherDevice && !resyncAttempted) {
          resyncAttempted = true;
          syncSelf(true);
        }
        return;
      }
      forceKickDuplicateSession("偵測到帳號已在其他裝置登入，本裝置已強制登出！");
    }, () => {});
  } catch (_) {}
}

window.addEventListener("storage", (e) => {
  if (!state.inGame || !state.uid) return;
  if (e.key === getLocalSessionStorageKey(state.uid) && e.newValue && e.newValue !== state.sessionId) {
    forceKickDuplicateSession("偵測到同帳號已於其他分頁登入，本分頁已強制登出！");
  }
});

window.addEventListener("beforeunload", () => {
  try { detachSessionGuard(); } catch (_) {}
  try { detachExchangeListeners(); } catch (_) {}
  try { detachGuildListener(); } catch (_) {}
  try { detachDungeonSlotListener(); } catch (_) {}
  try { detachPlayersListener(); } catch (_) {}
  try { detachHitEventsListener(); } catch (_) {}
  try { detachBuildingSync(false); } catch (_) {}
  try { unsubscribeAllFirestoreListeners(); } catch (_) {}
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

function getActiveActivityBlockReason(st, now = nowMs()) {
  const v9 = getV9SceneEntities?.();
  if (st?.inDungeon) return "目前已在副本作戰中，請先完成或撤離目前副本";
  if (v9?.roadMission) return "目前有進行中的道路委託，請先完成或放棄任務";
  if (v9?.bounty && now < (v9.bounty.expiresAt || 0)) return "目前有進行中的載具懸賞，請先完成或結束懸賞";
  if (v9?.skirmish || isSkirmishActive()) return "請先完成或撤出目前的遭遇戰";
  if (v9?.zombieHorde || isZombieHordeActive()) return "請先撤離目前的喪屍圍城";
  return "";
}

function isAnyMissionOrDungeonActive(st, now = nowMs()) {
  return Boolean(getActiveActivityBlockReason(st, now));
}

let readyCheckTimerId = null;

function closeSquadReadyCheck() {
  if (readyCheckTimerId) {
    clearInterval(readyCheckTimerId);
    readyCheckTimerId = null;
  }
  state.readyCheck = null;
  closeAllModals();
}

function openSquadReadyCheck(site, v, useKey, isJoin, onConfirm) {
  const now = nowMs();
  const allies = [];
  if (state.partyKey && state.enemies) {
    state.enemies.forEach((p) => {
      if (p && p.online && p.partyKey === state.partyKey) allies.push(p);
    });
  }
  const expiresAt = now + 15000;
  state.readyCheck = { siteId: site.id, expiresAt };
  const titleEl = $("ready-check-title");
  const descEl = $("ready-check-desc");
  const timerEl = $("ready-check-timer");
  const listEl = $("ready-check-list");
  if (titleEl) titleEl.textContent = `小隊出擊就緒確認 · ${site.name}`;
  if (descEl) {
    descEl.textContent = `${v.label}（${allies.length + 1} 人 1:1 共享場景 · 單次副本僅限攜入 1 輛載具，損毀不得重叫）`;
  }
  const renderRows = () => {
    if (!listEl) return;
    const selfTag = state.platform === "pc" ? "[PC]" : "[AR]";
    const rows = [
      `<div class="shop-item"><div><b>${selfTag} ${escHtml(state.codename || "自己")}（隊長）</b></div><span class="party-count-chip" style="color:#86efac;">就緒</span></div>`,
      ...allies.map((a) => {
        const pt = a.platform === "pc" ? "[PC]" : "[AR]";
        return `<div class="shop-item"><div><b>${pt} ${escHtml(a.codename || "隊員")}</b></div><span class="party-count-chip" style="color:#fde047;">待確認／自動同步</span></div>`;
      }),
    ];
    listEl.innerHTML = rows.join("");
  };
  renderRows();

  const updateTick = () => {
    const left = Math.max(0, Math.ceil((expiresAt - nowMs()) / 1000));
    if (timerEl) timerEl.textContent = `倒數：${left} 秒（逾時將自動同步出擊）`;
    if (left <= 0) {
      closeSquadReadyCheck();
      onConfirm?.();
    }
  };
  if (readyCheckTimerId) clearInterval(readyCheckTimerId);
  readyCheckTimerId = setInterval(updateTick, 500);
  updateTick();

  const confirmBtn = $("btn-ready-check-confirm");
  const declineBtn = $("btn-ready-check-decline");
  const cancelBtn = $("btn-ready-check-cancel");
  if (confirmBtn) {
    confirmBtn.onclick = () => {
      closeSquadReadyCheck();
      onConfirm?.();
    };
  }
  if (declineBtn) {
    declineBtn.onclick = () => {
      closeSquadReadyCheck();
      showToast("已取消小隊副本出擊", 1600);
    };
  }
  if (cancelBtn) {
    cancelBtn.onclick = () => closeSquadReadyCheck();
  }
  releasePcPointerLock();
  openModal("modal-ready-check");
}

// ── 副本進出、撤離與死亡 30% 純遊戲幣廣告領回 ──
async function enterDungeon(useKey = false, isJoin = false, skipReadyCheck = false) {
  const site = getSelectedDungeonSite();
  if (!site) return;
  if (isCustomRoomActive(state)) { showToast("自訂對戰房進行中無法進入副本", 2000); return; }
  const blockReason = getActiveActivityBlockReason(state, nowMs());
  if (blockReason) { showToast(blockReason, 2000); return; }
  const now = nowMs(), v = getSiteVariant(site, now);
  const teamCountPreview = getDungeonTeamCount(now);
  if (!skipReadyCheck && !isJoin && !site.isTest && teamCountPreview >= 2) {
    openSquadReadyCheck(site, v, useKey, isJoin, () => enterDungeon(useKey, isJoin, true));
    return;
  }
  const res = isJoin
    ? { ok: true, runId: getSiteStatus(site, state, now).slot?.runId || `join_${now}` }
    : await tryClaimSiteSlot(db, fb, site, v.modeId, v.difficulty, useKey, state);
  if (!res.ok) { showToast(res.error, 2800); return; }
  if (res.consumedKey && res.consumedKeyId && !state.devTestMode) state.inv[res.consumedKeyId] = Math.max(0, (state.inv[res.consumedKeyId] || 0) - 1);

  state.preDungeonVitals = { hp: state.hp, armorHp: state.armorHp };
  state.testSnapshot = site.isTest ? createVitalsSnapshot() : null;
  state.dungeonDownOrigin = null;
  state.dungeonVehicleUsed = Boolean(state.pcVehicleKind);
  state.preRaidLoadoutIds = state.loadoutIds.slice();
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
    earnedCoinValue: 0,
  };
  state.dungeonEnemies = buildWaveMobs(v.modeId, v.difficulty, 1, spawnLat, spawnLng, teamCount, activeFloor, now);

  if (!site.isTest) {
    if (v.modeId === "extraction") recordMissionProgress(state, "enter_extraction", 1);
    else if (v.modeId === "zombie") recordMissionProgress(state, "enter_fixed_zombie", 1);
  }

  closeAllModals(); closeTacMap(); playTone("hit");
  const teamTag = teamCount > 1 ? `（${teamCount} 人組隊動態難度）` : "";
  const extraHint = v.modeId === "random_zombie"
    ? "已進入 1.5km 輕度感染合作 PvE 位面（禁 PvP），隨時可撤回一般世界！"
    : (v.modeId === "zombie"
      ? "重度感染區開放 PvP，累積清剿破除喪屍母巢護膜！"
      : (site.isTest ? "（測試模式：結束自動回復狀態）" : "副本中禁止買賣，清剿敵軍！"));
  showToast(`已進入「${site.name}」${v.label}${teamTag}！${extraHint}`, 2800);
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
  if (newWeapons > 0) parts.push(`新槍x${newWeapons}入庫`);
  if (newMods > 0) parts.push(`新配件x${newMods}入庫`);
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
    showToast(`測試副本「${dg.variant.label}」結束：血甲、護盾、彈藥與消耗品已全數回復（附 5 秒保護）！`, 2800);
  } else if (cleared && !isCustomSettledZombie) {
    if (dg.modeId === "tower") recordMissionProgress(state, "clear_tower", 1);
    else if (dg.modeId === "boss") recordMissionProgress(state, "clear_boss", 1);
    else if (dg.modeId === "airdrop") recordMissionProgress(state, "clear_airdrop", 1);

    if (state.raidFoundWeapons.length > 0) state.ownedWeapons = Array.from(new Set([...state.ownedWeapons, ...state.raidFoundWeapons]));
    if (state.raidFoundMods.length > 0) state.ownedMods = Array.from(new Set([...state.ownedMods, ...state.raidFoundMods]));
    const gearSummary = settleRaidGearOnExtract();
    const rw = getModeReward(dg.modeId, dg.difficulty, dg.isHost, false);
    state.coins += rw.coins; state.points += rw.pts;
    addPlatformRankStats(state, rw.pts, 0);

    const tb = ensureTierBlueprints();
    const extraPart = Math.random() < Number(state.medalPerks?.extraPartChance || 0) ? 1 : 0;
    let bpTxt = "";
    if (dg.difficulty === "hell") {
      grantRandomCraftParts(state, 5 + extraPart, 5, 3);
      if (Math.random() < 0.45) { tb.t4 += 1; bpTxt = "T4藍圖x1"; } else { tb.t3 += 1; bpTxt = "T3藍圖x1"; }
    } else if (dg.difficulty === "hard") {
      grantRandomCraftParts(state, 4 + extraPart, 4, 2);
      if (Math.random() < 0.35) { tb.t3 += 1; bpTxt = "T3藍圖x1"; } else { tb.t2 += 1; bpTxt = "T2藍圖x1"; }
    } else {
      grantRandomCraftParts(state, 3 + extraPart, 3, 1);
      if (Math.random() < 0.35) { tb.t2 += 1; bpTxt = "T2藍圖x1"; } else { tb.t1 += 1; bpTxt = "T1藍圖x1"; }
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
      `${dg.modeId === "extraction" ? "安全撤離" : "通關"}「${dg.site.name}」！+${rw.coins}幣 / ${hMeta.name} / ${bpTxt}${gearSummary ? ` / ${gearSummary}` : ""}${hellStoneRoll > 0 ? ` +祕石x${hellStoneRoll}` : ""}（附 5 秒保護）`,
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
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, { runId: dg.runId, failedPenalty, isHost: Boolean(dg.isHost) });
  if (!isTest && state.hp <= 0) { state.hp = MAX_HP; state.armorHp = Math.max(state.armorHp, 100); }

  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + FORCE_PROTECT_MS);
  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  state.dungeonVehicleUsed = false;
  $("boss-warn-banner")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden");
  $("btn-extract-now")?.classList.add("hidden");
  clampAllSlotAmmo();
  captureAcLedger(); renderWeaponStrip(); syncDungeonMapPins(); updateHudDom(); syncSelf(true);
}

// ── V11.5 唯一獎勵廣告入口：副本內死亡觀看廣告領取 30% 純遊戲幣收益 ──
async function startDungeonSalvageAdFlow() {
  if (!state.inDungeon || !state.dungeon?.spectating) return;
  if (state.dungeon?.site?.isTest) {
    showToast("測試模式不發放 30% 收益補償", 1800);
    await exitDungeon(false, true);
    return;
  }
  const salvageCoins = getDungeonDeathSalvageCoins(state, nowMs());
  const res = await showDungeonSalvageAd({ salvageCoins });
  if (res?.completed) {
    if (salvageCoins > 0) {
      state.coins = Math.max(0, Math.floor(Number(state.coins || 0))) + salvageCoins;
      captureAcLedger();
    }
    playTone("loot");
    showToast(`已觀看廣告領取副本 30% 純遊戲幣收益：+${salvageCoins} 遊戲幣`, 3200);
    await exitDungeon(false, true);
  } else if (res?.reason) {
    showToast(res.reason, 2200);
  }
}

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
      showToast("大型公園突圍與固定據點喪屍清剿屬開放 PvP 場域，禁止一鍵撤出！", 2200);
      return true;
    }
    exitDungeon(false, false);
    return true;
  }
  return false;
}

function resetPcVisualSafetyAndOverlay() {
  state.flashBlindUntil = 0;
  state.screenShakeUntil = 0;
  state.screenShakeMag = 0;
  state.hitFlashUntil = 0;
  const flashEl = $("flash-overlay");
  if (flashEl) flashEl.style.opacity = "0";
  try { resetScene3DVisualState(); } catch (_) {}
  try { resetWeatherSkyVisuals(); } catch (_) {}
}

function applyPcRelocatedPosition(lat, lng, reason = "") {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  state.lat = Number(lat);
  state.lng = Number(lng);
  state.pcSavedPosValid = true;
  state.pcVehicleKind = "";
  state.pcParkedVehicle = null;
  state.pcTaxi = null;
  state.pcBoarding = null;
  state.pcInsideBuilding = null;
  state.pcPeekAnchor = null;
  state.pcFlashlightOn = false;
  state.stance = "normal";
  state.swimming = false;
  state.underwater = false;
  state.waterDepthM = 0;
  state.oxygen = 100;
  state.altitudeM = 0;
  try { clearPcInteriors3D(); } catch (_) {}
  try { detachBuildingSync(false); } catch (_) {}
  resetPcVisualSafetyAndOverlay();
  savePcLastAlivePos(state.uid, state.lat, state.lng);
  refreshNearbyBuildings(state.lat, state.lng, true).then(() => {
    const movedSafe = ensurePcOutdoorSafePos(state, false);
    if (!movedSafe) {
      const snapped = snapToNearestRoadOutsideBuildings(state.lat, state.lng, 120);
      if (snapped?.snapped) {
        state.lat = snapped.lat;
        state.lng = snapped.lng;
        savePcLastAlivePos(state.uid, state.lat, state.lng);
      }
    }
    forceRebuildPcWorld3D();
    syncSelf(true);
  });
  refreshNearbyParkSites(state.lat, state.lng, true).then(() => {
    ensureLocalMedkits(false);
    syncDungeonMapPins();
  });
  refreshLocalWeather(state.lat, state.lng, true);
  refreshGroundElevation(state.lat, state.lng, true);
  updateGeoRegionState(true);
  updateHudDom();
  syncSelf(true);
  if (reason) showToast(reason, 2600);
}

function revivePlayer(hp = MAX_HP, riotHp = getEffectiveRiotMaxHp()) {
  const now = nowMs();
  state.hp = hp; state.armorHp = Math.max(state.armorHp, 100);
  state.stamina = 100; state.staminaExhaustedUntil = 0;
  state.lastDamagedAt = hp < MAX_HP ? now : 0; state.hpRegenActive = false;
  state.lastKillerTaunt = null; showDeathTauntCard(null);
  if (state.hasRiotShield || state.devTestMode) { state.riotHp = riotHp; state.riotBrokenUntil = 0; }
  state.deadUntil = 0;
  state.manualRevivePending = false;
  state.dungeonDownOrigin = null;
  state.customRoomOobUntil = 0;
  state.pcInsideBuilding = null;
  state.pcPeekAnchor = null;
  state.pcFlashlightOn = false;
  state.stance = "normal";
  state.swimming = false;
  state.underwater = false;
  state.waterDepthM = 0;
  state.oxygen = 100;
  state.altitudeM = 0;
  state.isFalling = false;
  state.fallPeakAltM = 0;
  state.fractureUntil = 0;
  state.lean = 0;
  state.leanBlend = 0;
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + FORCE_PROTECT_MS);
  if (state.inDungeon && state.dungeon) { state.dungeon.spectating = false; state.dungeon.wipeEndAt = 0; }
  $("death-overlay")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden");
  try { clearPcInteriors3D(); } catch (_) {}
  try { detachBuildingSync(false); } catch (_) {}
  resetPcVisualSafetyAndOverlay();
  if (state.platform === "pc") {
    ensurePcOutdoorSafePos(state, false);
    forceRebuildPcWorld3D();
  }
  playTone("loot");
  showToast(`已重返戰場！（${hp} HP · Armor ${state.armorHp} · 5 秒保護）`, 2200);
  updateHudDom(); syncSelf(true);

  // PC 死亡復活後允許自由於地圖選擇重新降落地點（副本／自訂房除外）
  if (state.platform === "pc" && !state.inDungeon && !isCustomRoomActive(state)) {
    clearPcLastAlivePos(state.uid);
    openPcSpawnMapModal({
      title: "陣亡復活 · 選擇重新降落地點",
      subtitle: "點擊地圖上任意位置作為復活降落點（未死亡前登出將保持於原處）",
      initialLat: state.lat,
      initialLng: state.lng,
      onConfirm: (pt) => applyPcRelocatedPosition(pt.lat, pt.lng, "已空降復活於指定地點！"),
    });
  }
}

async function sendDevReviveEvent(targetUid, targetName = "玩家") {
  if (!state.devTestMode) { showToast("請先開啟測試權限才能協助他人復活", 1600); return; }
  if (!targetUid) return;
  if (targetUid === state.uid) { revivePlayer(MAX_HP, getEffectiveRiotMaxHp()); return; }
  if (!db || !fb?.addDoc || !fb?.collection) { showToast("雲端未連線，無法發送復活指令", 1600); return; }
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "revive", fromUid: state.uid, fromName: state.codename, toUid: targetUid, ts: nowMs(),
      expireAt: fb.makeExpireAt ? fb.makeExpireAt(3600000) : (fb.Timestamp?.fromMillis ? fb.Timestamp.fromMillis(Date.now() + 3600000) : new Date(Date.now() + 3600000)),
    });
    playTone("loot");
    showToast(`已向「${targetName}」發送立即復活指令！`, 2000);
  } catch (_) {
    showToast("發送復活指令失敗，請稍後重試", 1800);
  }
}

function syncDungeonMapPins() {
  setDungeonMarkers(buildDungeonMapMarkers(state, (site) => openDungeonSiteModal(site), nowMs()));
}

// ── 戰場部署、登出與主迴圈 ──
let enteringBattlefield = false;
async function enterBattlefield(isGoogle = false) {
  if (enteringBattlefield || state.inGame) return;
  enteringBattlefield = true;
  try {
    await enterBattlefieldInner(isGoogle);
  } finally {
    enteringBattlefield = false;
  }
}

async function enterBattlefieldInner(isGoogle = false) {
  unlockAudio();
  const partyCheck = readPartyInputs();
  if (!partyCheck.ok) { showLobbyError(partyCheck.error); return; }
  const rawName = ($("input-codename")?.value || "").trim();
  const candidateName = rawName || (readDeviceLoginLock()?.codename || `獵鷹-${Math.floor(10 + Math.random() * 89)}`);

  if (!isGoogle) {
    let guestUid = "";
    if (auth && fb?.signInAnonymously) {
      try {
        if (auth.currentUser && auth.currentUser.isAnonymous) guestUid = auth.currentUser.uid;
        else guestUid = (await fb.signInAnonymously(auth))?.user?.uid || "";
      } catch (err) {
        showToast(`匿名雲端驗證失敗（${err?.code || "連線異常"}），將暫用本機代號`, 2600);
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
  state.gasMaskOn = false; state.infectionSeverity = null; state.combatFloorLockUntil = 0; state.onStairwell = false;
  state.stamina = 100; state.staminaExhaustedUntil = 0;
  state.pcCamMode = "first"; state.pcParkedVehicle = null; state.pcTaxi = null; state.pcBoarding = null;
  state.pcCoaxFiring = false; state.pcVehicleZoom = 1; state.pcVehicleSeat = 1; state.pcSeatSwap = null;
  state.swimming = false; state.underwater = false; state.waterDepthM = 0; state.oxygen = 100;
  state.isFalling = false; state.fallPeakAltM = 0; state.fractureUntil = 0;
  state.lean = 0; state.leanBlend = 0;
  state.pcInsideBuilding = null; state.pcPeekAnchor = null; state.pcFlashlightOn = false; state.stance = "normal";
  resetPcVisualSafetyAndOverlay();
  // V12 階段二 §2.9.3：每次登入一律預設開啟自動保護（僅隔離 PvP、允許 PvE，且僅可透過設定手動關閉）
  state.shieldOn = true;
  state.forcedShieldUntil = state.loginTs + FORCE_PROTECT_MS;
  try {
    state.quickBattleCdUntil = Math.max(0, Number(localStorage.getItem("ar_quick_battle_cd_v12") || 0));
    const savedLeanMode = localStorage.getItem(PC_LEAN_MODE_KEY);
    if (savedLeanMode === "hold" || savedLeanMode === "toggle") state.leanMode = savedLeanMode;
    state.gamepadMode = getGamepadControlMode(state);
  } catch (_) {}
  resetCoverSampleState();
  resetWorldSession();

  if (partyCheck.partyCode) {
    const pKey = await buildPartyKey(partyCheck.partyCode, partyCheck.partyPass);
    const joinRes = await validatePartyJoin(db, fb, state.uid, partyCheck.partyCode, pKey, ACTIVE_WINDOW_MS, state.loginTs);
    if (!joinRes.ok) { showLobbyError(joinRes.error); return; }
    state.partyCode = partyCheck.partyCode; state.partyPass = partyCheck.partyPass; state.partyKey = pKey; state.partyJoinedAt = state.loginTs;
  } else { state.partyCode = ""; state.partyPass = ""; state.partyKey = ""; }

  saveDeviceLoginLock(isGoogle, state.uid, state.codename);
  $("boot-error-box")?.classList.add("hidden");
  claimStarterCoins(state, isGoogle, cloudClaimed);
  ensureDailyReset(state); ensureMissionsState(state, state.loginTs); computeMedalPerks(state);
  ensureCraftPartsObj(); ensureQuickSupplies(state); ensureApparelState(state); clampAllSlotAmmo(); captureAcLedger();
  renderTauntSettingsUi();

  // PC 登入座標決定：優先還原未死亡登出時保留的原座標；若為首次部署、無存活紀錄或舊版誤存於台北車站建物正中央 (25.0478, 121.5170)，自動對齊站前安全路面
  let needPcSpawnPick = false;
  if (state.platform === "pc") {
    const savedPc = state._cloudPcLastPos || loadPcLastAlivePos(state.uid);
    if (savedPc && Number.isFinite(savedPc.lat) && Number.isFinite(savedPc.lng)) {
      const stuckOldStationCenter = Math.hypot(savedPc.lat - 25.0478, savedPc.lng - 121.5170) < 0.00018;
      state.lat = stuckOldStationCenter ? 25.0468 : savedPc.lat;
      state.lng = stuckOldStationCenter ? 121.5171 : savedPc.lng;
      state.pcSavedPosValid = true;
    } else {
      state.lat = 25.0468;
      state.lng = 121.5171;
      state.pcSavedPosValid = false;
      needPcSpawnPick = true;
    }
    state.hasGps = true;
    state.accuracy = 5;
    state.altitudeM = 0;
    state.pcVehicleKind = "";
  }

  state.loggedIn = true;
  state.inGame = true;
  state.deadUntil = 0;
  state.manualRevivePending = false;
  state.pcBoarding = null;
  state.pcInsideBuilding = null;
  state.pcSeatSwap = null;
  state.pcWheelMode = "";
  ensureMainLoopRunning();
  const isPcSession = state.platform === "pc";
  document.body.classList.toggle("pc-mode", isPcSession);
  setBuildingsPcMode(isPcSession);
  setPcRenderQuality(null, isPcSession);
  if (isPcSession) applyPcUiPreferences();
  flushFunnelQueue().catch(() => {});
  trackFunnelStep("battle_enter", { isGoogle: Boolean(isGoogle) });
  $("login-screen")?.classList.remove("active"); $("game-screen")?.classList.add("active");
  // 強制清除登入彈窗殘留焦點與遮罩旗標，確保遊客與 Google 彈窗登入後 WASD 與滑鼠視角立即可控
  try {
    closeAllModals({ keepCursor: true });
    closeTacMap();
    $("npc-dialog-box")?.classList.add("hidden");
    $("death-overlay")?.classList.add("hidden");
    $("dg-wipe-overlay")?.classList.add("hidden");
    $("ad-overlay")?.classList.add("hidden");
    if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === "function") {
      document.activeElement.blur();
    }
    const gsEl = $("game-screen");
    if (gsEl) {
      if (!gsEl.hasAttribute("tabindex")) gsEl.setAttribute("tabindex", "-1");
      gsEl.focus?.({ preventScroll: true });
    }
    window.focus?.();
  } catch (_) {}
  if (isPcSession) {
    resetPcInputState();
    setTimeout(() => {
      if (state.inGame && state.platform === "pc") {
        try {
          const ae = document.activeElement;
          if (ae && ae.closest?.("#login-screen") && typeof ae.blur === "function") ae.blur();
          window.focus?.();
        } catch (_) {}
      }
    }, 150);
  }
  setupChenTesterPanel();
  if (nameCheck.autoRestored) {
    showToast(`已自動帶入此 Google 帳號綁定代號【${state.codename}】`, 2600);
  }
  showToast(
    state.isDevChen
      ? "歡迎 Chen！自動保護已啟動（無法開火・左鍵或點擊保護條快速解除），可於「設定」啟用測試權限"
      : "已部署至戰場！自動保護已啟動（無法開火・左鍵或點擊保護條快速解除）",
    2800
  );

  await updateGeoRegionState(false);
  syncDistanceWheelPanel(); renderWeaponStrip(); renderSupplyStrip(); syncAiModeUi(); updateHudDom();
  const initialSyncOk = Boolean(await syncSelf(true));
  if (!initialSyncOk && state.lastSyncErr) {
    showToast(`雲端同步失敗 (${state.lastSyncErr})，請確認已部署最新 firestore.rules`, 3600);
  }
  calibrateWorldServerClock();
  attachSessionGuard(initialSyncOk);
  initInteriorSync({
    db,
    fb,
    getState: () => state,
    onFloorBoundsChanged: () => {
      if (state.platform === "pc") forceRebuildPcWorld3D();
    },
  });
  if (state.platform !== "pc") {
    startCamera({ vrMode: state.vrMode, preferWide: state.vrMode && state.vrPreferWideCam !== false });
    startOrientationSensors(); startGpsWatch();
  } else {
    refreshLocalWeather(state.lat, state.lng, true);
  }
  refreshGroundElevation(state.lat, state.lng, true);
  attachPlayersListener(); attachHitEventsListener(); attachDungeonSlotListener(db, fb);
  if (state.guildId) attachGuildListener(state.guildId);
  refreshNearbyParkSites(state.lat, state.lng, false).then(() => {
    ensureLocalMedkits(false);
    syncDungeonMapPins();
  });
  refreshNearbyBuildings(state.lat, state.lng, state.platform === "pc").then(() => {
    if (state.platform === "pc" && state.inGame && !state.pcInsideBuilding && !state.pcVehicleKind) {
      if (ensurePcOutdoorSafePos(state, false)) {
        forceRebuildPcWorld3D();
        syncSelf(true);
        showToast("已自動將您移出建築牆體至安全道路位置", 2200);
      }
      setTimeout(() => {
        if (state.platform === "pc" && state.inGame && !state.pcInsideBuilding && !state.pcVehicleKind) {
          if (ensurePcOutdoorSafePos(state, false)) {
            forceRebuildPcWorld3D();
            syncSelf(true);
          }
        }
      }, 1600);
    }
  });
  lastBldgCheckMs = nowMs();
  lastGeoCheckMs = nowMs();
  startTutorial(false);

  if (needPcSpawnPick) {
    openPcSpawnMapModal({
      title: "PC 首次部署 · 選擇降落地點",
      subtitle: "點擊地圖上任意位置部署進場（未死亡登出時將保留您的座標，下次登入直接回到原處）",
      initialLat: state.lat,
      initialLng: state.lng,
      onConfirm: (pt) => applyPcRelocatedPosition(pt.lat, pt.lng, "已部署至所選地點！點擊戰場畫面鎖定滑鼠瞄準"),
    });
  }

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

let mainLoopRafId = 0;
let logoutInProgress = false;
let logoutConfirmUntil = 0;
let logoutConfirmTimer = null;

function ensureMainLoopRunning() {
  if (!mainLoopRafId) {
    lastFrameMs = 0;
    mainLoopRafId = requestAnimationFrame(mainLoop);
  }
}

function stopMainLoop() {
  if (mainLoopRafId) {
    try { cancelAnimationFrame(mainLoopRafId); } catch (_) {}
    mainLoopRafId = 0;
  }
}

function withLogoutTimeout(promise, ms = 2000) {
  return Promise.race([
    Promise.resolve().then(() => promise).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

function resetLogoutButtonUi() {
  logoutConfirmUntil = 0;
  if (logoutConfirmTimer) {
    clearTimeout(logoutConfirmTimer);
    logoutConfirmTimer = null;
  }
  const btn = $("btn-logout");
  if (btn) {
    btn.disabled = false;
    btn.classList.remove("btn-logout-confirming");
    btn.textContent = "登出返回大廳";
  }
}

async function logoutToLobby(isKicked = false) {
  if (logoutInProgress) return;
  logoutInProgress = true;
  const logoutBtn = $("btn-logout");
  if (logoutBtn) {
    logoutBtn.disabled = true;
    logoutBtn.classList.remove("btn-logout-confirming");
    logoutBtn.textContent = "登出中...";
  }
  if (logoutConfirmTimer) {
    clearTimeout(logoutConfirmTimer);
    logoutConfirmTimer = null;
  }
  logoutConfirmUntil = 0;

  try {
    const safeRun = (fn) => { try { fn(); } catch (err) { console.warn("[Logout]", err); } };
    safeRun(() => cancelActiveAd());
    safeRun(() => releasePcPointerLock());
    safeRun(() => { if (document.pointerLockElement) document.exitPointerLock?.(); });
    safeRun(() => stopMainLoop());
    safeRun(() => stopVehicleEngineAudio());
    safeRun(() => setUnderwaterAudioMuffle(false));
    safeRun(() => suspendAudioEngine());
    await withLogoutTimeout(stopClothingScanPreview(false), 900);

    safeRun(() => {
      if (state.platform === "pc" && state.uid) {
        const alive = state.hp > 0 && !state.manualRevivePending && nowMs() >= (state.deadUntil || 0);
        if (alive) {
          if (state.pcInsideBuilding) {
            exitPcBuildingInterior(state, { silent: true });
          } else {
            ensurePcOutdoorSafePos(state, false);
          }
          savePcLastAlivePos(state.uid, state.lat, state.lng);
        } else {
          clearPcLastAlivePos(state.uid);
        }
      }
    });

    if (isCustomRoomActive(state)) {
      await withLogoutTimeout(leaveCustomRoom(isKicked), 1600);
    }
    if (isGuildWarActive(state)) {
      safeRun(() => leaveGuildWar("登出已自動撤離工會據點戰"));
    }
    if (state.vrMode) safeRun(() => setVrMode(false, false));
    safeRun(() => hideVrRightEyeMirrors());
    safeRun(() => resetSplitAim(state));
    if (state.devTestMode) safeRun(() => exitDevTestMode(true));
    if (state.testVehicleSnapshot) safeRun(() => restoreTestVehicleSnapshot("登出取消測試"));
    if (state.testRoadSnapshot) safeRun(() => restoreTestRoadSnapshot(false));

    state.inGame = false;
    state.loggedIn = false;
    state.firing = false; state.pcCoaxFiring = false; state.riotActive = false; state.rocketEquipped = false;
    state.heldThrowable = null; state.fragEquipped = false; state.actionFx = null; state.ironSightActive = false; state.splitAimSpreadDeg = 0;
    state.aiMode = "off"; state.aiEnabled = false; state.aiBoxes = []; state.aiEntryPortals = []; state.aiCrowdWarn = false;
    state.floor = 1; state.hpRegenActive = false; state.tauntPreviewUntil = 0; state.manualRevivePending = false;
    state.pvpFloorDesyncCandidate = null; state.dungeonDownOrigin = null;
    state.gasMaskOn = false; state.infectionSeverity = null; state.combatFloorLockUntil = 0; state.onStairwell = false;
    state.rzPromptDismissedZoneId = "";
    state.pcVehicleKind = ""; state.pcVehicleHp = 0; state.pcVehicleArmor = 0; state.altitudeM = 0;
    state.pcParkedVehicle = null; state.pcTaxi = null; state.pcBoarding = null; state.pcCamMode = "first";
    state.swimming = false; state.underwater = false; state.waterDepthM = 0; state.oxygen = 100;
    state.isFalling = false; state.fallPeakAltM = 0; state.fractureUntil = 0;
    state.lean = 0; state.leanBlend = 0; state.pcVehicleZoom = 1; state.pcSeatSwap = null;
    state.pcInsideBuilding = null; state.pcFlashlightOn = false; state.stance = "normal"; state.pcPeekAnchor = null;
    state.dungeonVehicleUsed = false; state.readyCheck = null;
    state.militaryAlertStage = 0; state.militaryZoneName = ""; state.militaryZoneKind = ""; state.militaryAaLockUntil = 0;
    state.pcPassengerDriverUid = ""; state.pcPassengerSeat = 0; state.aaLockWarnUntil = 0; state.aaLockSource = "";
    state.shieldUnlockFireGuardUntil = 0;
    if (readyCheckTimerId) { clearInterval(readyCheckTimerId); readyCheckTimerId = null; }
    state.stamina = 100; state.staminaExhaustedUntil = 0;
    pendingCustomRoomCode = "";
    pendingCustomRoomPass = "";
    pendingCqbInvite = false;

    safeRun(() => resetPcVisualSafetyAndOverlay());

    safeRun(() => {
      sessionStorage.removeItem("ar_auto_login");
      sessionStorage.removeItem("ar_last_session");
    });

    safeRun(() => document.body.classList.remove("pc-mode", "vr-mode", "is-underwater"));
    safeRun(() => setBuildingsPcMode(false));
    safeRun(() => setPcRenderQuality(null, false));
    safeRun(() => clearPcVirtualWorld3D());
    safeRun(() => clearPcInteriors3D());
    safeRun(() => clearMilitaryZones3D());
    safeRun(() => $("rz-prompt-wrap")?.classList.add("hidden"));
    safeRun(() => $("btn-join-random-zombie")?.classList.add("hidden"));
    safeRun(() => resetWorldSession());
    safeRun(() => clearReloadState());
    safeRun(() => syncAiModeUi());
    safeRun(() => clearTutorialHighlight());
    safeRun(() => clearV9Scene());
    safeRun(() => closeAllModals());
    safeRun(() => closeTacMap());

    // 全面釋放感測器、相機與 Firestore 監聽器
    safeRun(() => stopCamera());
    safeRun(() => stopGpsWatch());
    safeRun(() => stopOrientationSensors());
    safeRun(() => detachSessionGuard());
    safeRun(() => detachExchangeListeners());
    safeRun(() => detachGuildListener());
    safeRun(() => detachDungeonSlotListener());
    safeRun(() => detachPlayersListener());
    safeRun(() => detachHitEventsListener());
    safeRun(() => detachBuildingSync(false));
    safeRun(() => unsubscribeAllFirestoreListeners());

    // 最後一次離線同步與 Firebase Auth 登出均強制 2 秒逾時保護，絕不卡死
    if (!isKicked && state.uid) {
      await withLogoutTimeout(syncSelf(true), 2000);
    }
    if (auth && fb?.signOut) {
      await withLogoutTimeout(fb.signOut(auth), 2000);
    }
  } finally {
    logoutInProgress = false;
    resetLogoutButtonUi();
    try { closeAllModals(); } catch (_) {}
    try { closeTacMap(); } catch (_) {}
    try {
      $("game-screen")?.classList.remove("active");
      $("login-screen")?.classList.add("active");
    } catch (_) {}
    try {
      if (!isKicked) {
        refreshLobbyDeviceLockBanner();
        showToast("已安全登出返回大廳", 1600);
      }
    } catch (_) {}
  }
}

function mainLoop(ts) {
  if (!state.inGame) {
    mainLoopRafId = 0;
    return;
  }
  mainLoopRafId = requestAnimationFrame(mainLoop);
  const dt = Math.min(0.1, lastFrameMs ? (ts - lastFrameMs) / 1000 : 0.016);
  lastFrameMs = ts;
  const now = nowMs();

  if (state.loginTs > 0 && now - state.loginTs >= 180000) trackFunnelStep("stay_3min");

  const safeRun = (fn) => { try { fn(); } catch (_) {} };
  safeRun(() => stepGamepad(state, dt, now));
  safeRun(() => stepCustomRoom(now));

  if (getSpaceScanState().active) {
    safeRun(() => {
      const scanSt = stepSpaceScan360(now);
      if (now - lastScanUiMs >= 50) {
        lastScanUiMs = now;
        renderSpaceScanUi(scanSt);
      }
    });
  }

  if (state.devTestMode && state.devGodMode) { state.hp = MAX_HP; state.deadUntil = 0; state.manualRevivePending = false; }
  if (state.testVehicleSnapshot && !state.inDungeon && (state.hp <= 0 || state.deadUntil > now)) restoreTestVehicleSnapshot("測試載具戰敗");
  if (state.actionFx && now >= state.actionFx.endAt) state.actionFx = null;

  const canRegenHp = state.hp > 0 && state.hp < MAX_HP
    && !state.manualRevivePending && now >= state.deadUntil && !(state.inDungeon && state.dungeon?.spectating)
    && !(state.gasMaskOn && (state.gasFilterPct ?? 100) <= 0)
    && (now - (state.lastDamagedAt || 0) >= HP_REGEN_DELAY_MS);
  if (canRegenHp) {
    state.hpRegenActive = true;
    state.hp = Math.min(MAX_HP, state.hp + HP_REGEN_PER_SEC * dt);
    if (state.hp >= MAX_HP) { state.hp = MAX_HP; state.hpRegenActive = false; syncSelf(true); }
  } else {
    state.hpRegenActive = false;
  }

  safeRun(() => stepInfectionAndGasMask(now, dt));
  safeRun(() => sampleCoverCamera(now));
  safeRun(() => stepPersonAiDetection(now));
  safeRun(() => stepDynamicEnvCheck(now));
  safeRun(() => stepPvpFloorDesyncCheck(now));

  if (state.pendingCompassNudge) {
    const step = clamp(state.pendingCompassNudge, -0.35, 0.35);
    state.compassOffset = Number(clamp(state.compassOffset + step, -180, 180).toFixed(2));
    if (state.smoothHeading != null) state.smoothHeading = normDeg(state.smoothHeading + step);
    state.heading = normDeg(state.heading + step);
    state.pendingCompassNudge = 0;
  }

  safeRun(() => finishReloadIfReady(now));
  const w = getCurrentWeapon();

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
    showToast(`防爆盾冷卻完畢，耐久已自動回復 (${effRiotMax}/${effRiotMax})`, 2200);
  } else if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) state.riotBrokenUntil = 0;
  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) state.forcedShieldUntil = 0;

  safeRun(() => {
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
  });
  safeRun(() => stepPcControls(now, dt));
  safeRun(() => stepLauncherLockOn(now, dt));
  safeRun(() => stepGuildWar(now, dt));

  // V12 階段二：載具程序化引擎音效 ＋ 水下低通悶音濾波 ＋ 快速戰鬥結束 30 秒冷卻追蹤
  safeRun(() => updateVehicleEngineAudio(state));
  safeRun(() => setUnderwaterAudioMuffle(Boolean(state.underwater)));
  const curQuickActive = isSkirmishActive() || isZombieHordeActive();
  if (state._wasQuickBattleActive && !curQuickActive) {
    state.quickBattleCdUntil = now + 30000;
    try { localStorage.setItem("ar_quick_battle_cd_v12", String(state.quickBattleCdUntil)); } catch (_) {}
    requestHudUpdate();
  }
  state._wasQuickBattleActive = curQuickActive;

  if (state.platform !== "pc") {
    if (!state.vehicleShieldOn && (state.speedKmh >= 7.5 || now < state.accelRunUntil)) state.moveState = "run";
    else if (!state.vehicleShieldOn && (state.speedKmh >= 1.8 || now < state.movingUntil || now < state.accelMoveUntil)) state.moveState = "walk";
    else state.moveState = "idle";
  }

  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 3.8);
  const targetMoveMult = state.moveState === "run" ? 1.58 : (state.moveState === "walk" ? 1.34 : 1.0);
  state.moveSpreadMult += (targetMoveMult - state.moveSpreadMult) * Math.min(1, dt * 6);

  const bagSum = getCachedBagSummary(now);
  state.swayMult = Number(((state.hp < 35 ? 1.45 : 1) * (bagSum.pct >= 100 ? 1.6 : (bagSum.pct >= 75 ? 1.28 : 1)) * (now < (state.sedativeUntil || 0) ? 0.5 : 1) * (now < (state.crippledUntil || 0) ? 1.35 : 1)).toFixed(2));

  if (state.firing) safeRun(() => fireOneShot());
  if (state.pcCoaxFiring && state.platform === "pc" && state.pcVehicleKind) safeRun(() => firePcVehicleCoaxShot(now));
  if (!document.hidden && now - getLastSyncMs() >= 4000) syncSelf(false);
  if (now - lastGeoCheckMs >= 10000) {
    lastGeoCheckMs = now;
    updateGeoRegionState(false);
    stepWorldMedkits(now);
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

  safeRun(() => stepProjectiles(now));
  if (!isCustomRoomActive(state)) {
    safeRun(() => stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now));
    safeRun(() => stepDungeonAi(now, dt));
    safeRun(() => stepV9Scene(state, now, dt));
    safeRun(() => stepMilitaryZoneLogic(state, now, dt, {
      onAlertStageChange: (stage, zoneLabel) => {
        playTone("hit");
        if (stage >= 3) showToast(`【軍營警戒：基地入侵中！${zoneLabel} 防空與守軍已交戰】`, 3000);
        else if (stage === 2) showToast(`已闖入【${zoneLabel}】軍事管制區！駐軍即將開火`, 2600);
      },
      onMilitaryGuardShot: (dmg, guardName) => {
        applyPlayerDamage(dmg, guardName || "營區駐軍步兵", "torso", { isPve: true, isExplosive: false });
      },
      onMilitaryAaStrike: (dmg, zoneLabel, isMissile = true) => {
        if (isMissile) playTone("explosion");
        applyPlayerDamage(dmg, isMissile ? `${zoneLabel} 防空飛彈` : (zoneLabel || "營區雙聯防空砲"), "torso", {
          isExplosive: Boolean(isMissile),
          isPve: true,
          vehDmgMult: isMissile ? 1.8 : 1.35,
        });
      },
      isLineOfSightBlocked: (aLat, aLng, aAlt, bLat, bLng, bAlt) => isLineOfSightBlockedByBuilding3D(aLat, aLng, aAlt, bLat, bLng, bAlt),
      onMilitaryReinforce: (zone) => {
        if (!state.inDungeon && Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length < 10) {
          const fresh = buildMilitaryReinforceMobs(zone.centerLat, zone.centerLng, getSelfFloor(), now);
          state.dungeonEnemies.push(...fresh);
          showToast(`營區通訊塔呼叫增援！正規軍反甲／防空小隊（+${fresh.length}）已出動`, 2600);
        }
      },
    }));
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

  const isGunBusy = Boolean(state.firing || (state.reloadingUntil || 0) > now || state.pumpReloadActive);
  const radarElapsed = now - lastRadarDrawMs;
  const headingChanged = Math.abs(diffDeg(state.heading || 0, lastRadarHeading)) >= 0.45;
  const posChanged = Math.abs((state.lat || 0) - lastRadarLat) > 0.000008 || Math.abs((state.lng || 0) - lastRadarLng) > 0.000008;
  const needRadarDraw = isGunBusy
    ? (radarElapsed >= 180 || ((headingChanged || posChanged) && radarElapsed >= 55))
    : (radarElapsed >= 200 || ((headingChanged || posChanged) && radarElapsed >= 30));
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
  if (isHudDirty() && (now - getLastHudDomMs() >= 100)) updateHudDom();
  if (Math.floor(ts / 250) !== Math.floor((ts - dt * 1000) / 250)) { verifyAntiTamperIntegrity(); updateHudDom(); }
}

// ── 快捷操作與事件綁定 ──
function cycleWeaponSlot(dir = 1) {
  if (state.riotActive) { showToast("舉盾狀態下僅能使用副武器", 1300); return; }
  const baseOrder = isHeavyWeapon(getSlotWeapon(0)) ? [0, 2] : [0, 1, 2];
  const inWater = Boolean(state.swimming || state.underwater);
  const order = baseOrder.filter((idx) => {
    const sw = getSlotWeapon(idx);
    if (!sw) return false;
    if (isCustomRoomActive(state) && isCustomRoomWeaponBanned(state, sw)) return false;
    if (inWater && !isWeaponAllowedInWater(sw)) return false;
    return true;
  });
  if (order.length === 0) {
    if (inWater) showToast("水中僅能使用衝鋒槍與手槍", 1500);
    else enforceCustomRoomLegalLoadout();
    return;
  }
  const step = dir < 0 ? -1 : 1;
  const curPos = order.indexOf(state.weaponIdx);
  const nextIdx = curPos < 0 ? order[0] : order[(curPos + step + order.length) % order.length];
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

  // V12 PC 專屬實體互動（下車、搭乘隊友載具、進出建築物與樓梯、拾取營區軍用補給箱、上路邊載具、搭路邊計程車、進車站／進機場）
  if (state.platform === "pc" && now >= (state.deadUntil || 0)) {
    if (state.pcPassengerDriverUid) {
      actions.push({ label: "離開隊友載具", run: () => leaveAllyVehicle(state) });
    } else if (state.pcVehicleKind) {
      actions.push({ label: `下車並停放「${state.pcVehicleKind.toUpperCase()}」於路邊`, run: () => dismountPcVehicle(false) });
    } else {
      const intHint = getInteriorInteractHint(state);
      if (intHint) {
        if (intHint.action === "enter_building" && intHint.building) {
          actions.push({
            label: intHint.label,
            run: () => {
              if (enterPcBuildingInterior(state, intHint.building, 1)) {
                playTone("ok");
                showToast(`已進入建築內部（1F · [L] 手電筒 · 樓梯可上頂樓）`, 2000);
                syncSelf(true);
              }
            },
          });
        } else if (intHint.action === "exit_building") {
          actions.push({
            label: intHint.label,
            run: () => {
              if (exitPcBuildingInterior(state)) {
                playTone("ok");
                showToast("已走出建築回到街道", 1500);
                syncSelf(true);
              }
            },
          });
        } else if (intHint.action === "stairs_up" || intHint.action === "stairs_both") {
          actions.push({
            label: "走樓梯往上一層",
            run: () => {
              const r = stepInteriorFloor(state, +1);
              if (r) {
                playTone("ok");
                showToast(r.isRooftop ? "已抵達建築頂樓天台（靠女兒牆瞄準可探頭）" : `已上樓至 ${r.floor}F`, 1800);
                syncSelf(true);
              }
            },
          });
        }
        if (intHint.action === "stairs_down" || intHint.action === "stairs_both") {
          actions.push({
            label: "走樓梯往下一層",
            run: () => {
              const r = stepInteriorFloor(state, -1);
              if (r) {
                playTone("ok");
                showToast(`已下樓至 ${r.floor}F`, 1600);
                syncSelf(true);
              }
            },
          });
        }
      }
      if (!state.pcInsideBuilding) {
        const nearMilDrops = getMilitaryLootDrops(state.lat, state.lng, 5.5);
        for (let di = 0; di < nearMilDrops.length; di++) {
          const drop = nearMilDrops[di];
          const dd = distMeters(state.lat, state.lng, drop.lat, drop.lng);
          actions.push({
            label: `拾取「${drop.label || "軍用彈藥箱"}」(${dd.toFixed(1)}m)`,
            run: () => {
              const res = collectMilitaryLootDrop(drop.id, state);
              if (res) {
                captureAcLedger();
                showToast(`拾取 ${res.label}！+${res.coins} 幣、+5.56/${res.ammo556}、+7.62/${res.ammo762}${res.ammoAutocannon ? `、+機砲/${res.ammoAutocannon}` : ""}${res.rockets ? `、+火箭/${res.rockets}` : ""}`, 2600);
                updateHudDom();
              }
            },
          });
        }
      }
      const nearAllyVeh = findNearbyAllyVehicle(state, VEHICLE_BOARD_RANGE_M);
      if (nearAllyVeh) {
        actions.push({
          label: `搭乘隊友「${nearAllyVeh.codename}」的載具 (${nearAllyVeh.distM.toFixed(1)}m)`,
          run: () => boardAllyVehicle(state, nearAllyVeh.uid, 2),
        });
      }
      if (state.pcParkedVehicle && !state.pcParkedVehicle.wrecked) {
        const pv = state.pcParkedVehicle;
        if (canBoardOutdoorVehicle(state, pv.lat, pv.lng, VEHICLE_BOARD_RANGE_M)) {
          const d = distMeters(state.lat, state.lng, pv.lat, pv.lng);
          actions.push({ label: `上車駕駛「${pv.name || pv.kind}」(${d.toFixed(1)}m)`, run: () => startPcVehicleBoarding("vehicle") });
        }
      }
      if (state.pcTaxi && !state.pcTaxi.wrecked) {
        const tx = state.pcTaxi;
        if (canBoardOutdoorVehicle(state, tx.lat, tx.lng, VEHICLE_BOARD_RANGE_M)) {
          const d = distMeters(state.lat, state.lng, tx.lat, tx.lng);
          actions.push({ label: `搭上台灣小黃計程車 (${d.toFixed(1)}m · 開啟目的地地圖)`, run: () => startPcVehicleBoarding("taxi") });
        }
      }
      const nearTra = getNearestTrainStation(state.lat, state.lng);
      if (nearTra.inRange) {
        actions.push({ label: `進入「${nearTra.station.name}」購票搭火車 (${Math.round(nearTra.distM)}m)`, run: () => openTransitModal("train") });
      }
      const nearAir = getNearestAirport(state.lat, state.lng);
      if (nearAir.inRange) {
        actions.push({ label: `進入「${nearAir.airport.name}」辦理登機 (${Math.round(nearAir.distM)}m)`, run: () => openTransitModal("flight") });
      }
    }
  }

  addBtnAction("btn-pvp-floor-sync", "對齊樓層誤差");
  if (!isCustomRoomActive(state)) {
    const busyInActivity = isAnyMissionOrDungeonActive(state, now);
    if (!busyInActivity) {
      const rzEl = $("btn-join-random-zombie");
      if (rzEl && !rzEl.classList.contains("hidden") && !rzEl.disabled) {
        addBtnAction("btn-join-random-zombie", "投入區域喪屍清剿");
        const disEl = $("btn-dismiss-random-zombie");
        if (disEl && !disEl.closest(".hidden") && !disEl.disabled) {
          actions.push({ label: "關閉區域喪屍清剿提示 (X)", run: () => disEl.click() });
        }
      }
    }
    addBtnAction("btn-open-revive-syringe", "使用復活針救援");
    addBtnAction("btn-extract-now", "安全撤離");
    addBtnAction("btn-open-airdrop", "開啟空投寶箱");
    if (!busyInActivity) addBtnAction("btn-context-action", "NPC 對話／任務");
    addBtnAction("btn-context-crate", "開啟戰利品箱");
    addBtnAction("btn-pickup-med", "拾取醫療包");

    if (!busyInActivity && !state.manualRevivePending && now >= state.deadUntil) {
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
          actions.push({ label: `${s.name} [${v.shortTag}] (${s.isTest ? "測試" : `${d.toFixed(1)}m`})`, run: () => openDungeonSiteModal(s) });
        }
      });
    }
  }

  if (actions.length === 0) return;
  if (actions.length === 1) { actions[0].run(); return; }

  // 多於一個互動選項時自動釋放滑鼠游標供點選
  releasePcPointerLock();
  const modal = $("modal-calib");
  const titleEl = modal?.querySelector(".modal-head h3");
  const list = $("calib-list");
  if (titleEl) titleEl.textContent = `選擇互動目標 (${actions.length})`;
  if (list) {
    list.innerHTML = actions.map((a, idx) => `<button type="button" class="btn-secondary js-multi-act" data-idx="${idx}">${escHtml(a.label)}</button>`).join("");
    list.querySelectorAll(".js-multi-act").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pick = actions[Number(btn.dataset.idx)];
        closeAllModals();
        if (titleEl) titleEl.textContent = "選擇你正對準的目標";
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
    if (!auth || !fb?.GoogleAuthProvider || !fb?.signInWithPopup) { showToast("雲端尚未連線完成，請稍候重試", 2200); return; }
    try {
      const res = await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
      state.uid = res.user.uid;
      if (!$("input-codename")?.value && res.user.displayName) $("input-codename").value = res.user.displayName.slice(0, 14);
      enterBattlefield(true);
    } catch (err) { showToast(`Google 登入失敗：${err?.code || "已取消"}`, 2200); }
  });

  on("hud-heading", "click", () => requestIosSensorPermissionsSync(true));
  document.querySelectorAll("[data-close='1']").forEach((btn) => btn.addEventListener("click", closeAllModals));
  on("btn-settings-close", "click", closeAllModals);
  on("modal-backdrop", "click", (e) => { if (e.target.id === "modal-backdrop") closeAllModals(); });

  on("hud-filter-wrap", "click", () => useGasFilterCanister());
  on("btn-menu", "click", () => { updateHudDom(); openModal("modal-tactical-menu"); });
  on("btn-guild", "click", () => openGuildModal());
  on("btn-gw-beacon", "click", () => placeGuildWarBeacon("attack"));
  on("btn-pc-vehicle", "click", () => { openModal("modal-pc-vehicle"); openPcVehicleModal(); });
  on("btn-pc-transit", "click", () => { openModal("modal-transit"); openTransitModal("taxi"); });

  // V12-C：大廳遊玩模式切換（手機 AR 實境 vs PC 1:1 虛擬街道）
  const syncLobbyPlatformUi = () => {
    const isPc = state.platform === "pc";
    $("btn-mode-mobile")?.classList.toggle("accent", !isPc);
    $("btn-mode-pc")?.classList.toggle("accent", isPc);
    if ($("lobby-platform-hint")) {
      $("lobby-platform-hint").textContent = isPc
        ? "PC 模式：WASD＋滑鼠 · 30s復活 · 載具＆交通"
        : "手機模式：真實 GPS + AR/VR 鏡頭";
    }
    if (isPc) {
      if ($("btn-guest-login")) $("btn-guest-login").disabled = false;
      if ($("btn-google-login")) $("btn-google-login").disabled = false;
    }
  };
  on("btn-mode-mobile", "click", () => {
    state.platform = "mobile";
    try { localStorage.setItem(PLATFORM_MODE_KEY, "mobile"); } catch (_) {}
    syncLobbyPlatformUi();
  });
  on("btn-mode-pc", "click", () => {
    state.platform = "pc";
    try { localStorage.setItem(PLATFORM_MODE_KEY, "pc"); } catch (_) {}
    syncLobbyPlatformUi();
  });
  state.platform = detectDefaultPlatform();
  syncLobbyPlatformUi();

  document.querySelectorAll("#rank-platform-tabs [data-rank-platform]").forEach((btn) => {
    btn.addEventListener("click", () => setRankPlatformFilter(btn.dataset.rankPlatform || "all"));
  });
  on("btn-gw-panel", "click", () => openGuildModal("strongholds"));
  on("btn-gw-exit", "click", () => leaveGuildWar("已手動撤離工會據點戰"));
  on("btn-custom-room", "click", () => openCustomRoomModal());
  on("btn-custom-room-banner-open", "click", () => openCustomRoomModal());
  on("btn-missions", "click", () => openMissionsModal("daily"));
  on("btn-stash-coin-dep", "click", () => depositStashCoins(false));
  on("btn-stash-coin-wd", "click", withdrawStashCoins);
  on("btn-stash-coin-dep-all", "click", () => depositStashCoins(true));

  on("btn-join-random-zombie", "click", () => {
    const blockReason = getActiveActivityBlockReason(state, nowMs());
    if (blockReason) { showToast(blockReason, 2000); return; }
    const zone = getCurrentRandomZombieZone(state, nowMs());
    if (!zone) { showToast("無法定位本區 12H 喪屍據點，請確認 GPS", 1800); return; }
    openDungeonSiteModal(zone);
  });
  on("btn-dismiss-random-zombie", "click", () => {
    const zone = getCurrentRandomZombieZone(state, nowMs());
    state.rzPromptDismissedZoneId = zone?.id || "__dismissed__";
    $("rz-prompt-wrap")?.classList.add("hidden");
    $("btn-join-random-zombie")?.classList.add("hidden");
    showToast("已關閉區域喪屍提示（離開圈外再進入或重新登入後將重新顯示）", 2200);
  });

  on("btn-open-revive-syringe", "click", openReviveSyringeModal);
  on("btn-pvp-floor-sync", "click", () => {
    const cand = state.pvpFloorDesyncCandidate;
    if (!cand) return;
    setSpaceFloor(cand.floor, true);
    state.pvpFloorDesyncCandidate = null;
    playTone("hit");
    showToast(`已對齊至 ${formatFloorLabel(cand.floor)}（與「${cand.codename}」同層）`, 2000);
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
  const syncArFloorOverrideForCurrentBuilding = () => {
    if (!Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return;
    const bldg = isPointInsideAnyBuilding(state.lat, state.lng) || findNearestBuilding(state.lat, state.lng, 18);
    if (!bldg?.id) return;
    const maxF = clamp(Math.round(Number(state.maxFloor || 1)), 1, 30);
    const minB = clamp(Math.round(Number(state.minBasement || 0)), 0, 5);
    const minF = minB > 0 ? -minB : 1;
    publishArFloorBoundsToBuilding(bldg.id, minF, maxF, state);
  };
  on("btn-set-max-floor-up", "click", () => {
    setSpaceFloorBounds(clamp((Number(state.maxFloor || 1)) + 1, 1, 30), clamp(Number(state.minBasement || 0), 0, 5));
    syncArFloorOverrideForCurrentBuilding();
    updateHudDom();
  });
  on("btn-set-max-floor-down", "click", () => {
    setSpaceFloorBounds(clamp((Number(state.maxFloor || 1)) - 1, 1, 30), clamp(Number(state.minBasement || 0), 0, 5));
    syncArFloorOverrideForCurrentBuilding();
    updateHudDom();
  });
  on("btn-set-min-floor-up", "click", () => {
    setSpaceFloorBounds(clamp(Number(state.maxFloor || 1), 1, 30), clamp((Number(state.minBasement || 0)) + 1, 0, 5));
    syncArFloorOverrideForCurrentBuilding();
    updateHudDom();
  });
  on("btn-set-min-floor-down", "click", () => {
    setSpaceFloorBounds(clamp(Number(state.maxFloor || 1), 1, 30), clamp((Number(state.minBasement || 0)) - 1, 0, 5));
    syncArFloorOverrideForCurrentBuilding();
    updateHudDom();
  });

  on("btn-scan-close-x", "click", cancelSpaceScanModal);
  on("btn-scan-cancel", "click", cancelSpaceScanModal);
  on("btn-scan-confirm", "click", confirmSpaceScanAndLaunch);
  on("btn-scan-mode-skirmish", "click", () => { setScanQuickBattleMode("skirmish"); renderSpaceScanUi(); });
  on("btn-scan-mode-siege", "click", () => { setScanQuickBattleMode("zombie"); renderSpaceScanUi(); });
  on("btn-scan-max-floor-up", "click", () => adjustScanFloorValues("max", 1));
  on("btn-scan-max-floor-down", "click", () => adjustScanFloorValues("max", -1));
  on("btn-scan-min-floor-up", "click", () => adjustScanFloorValues("min", 1));
  on("btn-scan-min-floor-down", "click", () => adjustScanFloorValues("min", -1));
  on("btn-scan-floor-up", "click", () => adjustScanFloorValues("cur", 1));
  on("btn-scan-floor-down", "click", () => adjustScanFloorValues("cur", -1));
  on("btn-scan-mark-portal", "click", () => {
    const st = markManualScanPortal("door");
    renderSpaceScanUi(st);
    showToast(`已手動標記目前方位 (${st.virtualHeading}°) 為門框／出入口`, 1600);
  });

  bindVrHudDragging();
  on("btn-vr-exit", "click", () => setVrMode(false, true));
  on("btn-vr-hud-drag", "click", () => {
    if (!state.vrMode) { showToast("請先開啟 VR 雙眼透視模式再拖曳定位", 1800); return; }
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
      showToast(state.aimSplitEnabled ? "已開啟手把頭手分離瞄準（按 L3/R3 歸中）" : "已切回頭手合一瞄準", 1800);
    });
  }
  const selAimStick = $("sel-aim-stick");
  if (selAimStick) {
    selAimStick.value = state.aimStickSide;
    selAimStick.addEventListener("change", (e) => {
      state.aimStickSide = e.target.value === "left" ? "left" : "right";
      try { localStorage.setItem(AIM_STICK_KEY, state.aimStickSide); } catch (_) {}
      showToast(state.aimStickSide === "left" ? "已指派左手搖桿控槍口（右手專心開火）" : "已指派右手搖桿控槍口", 1600);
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
    showToast(`已儲存擊殺嘲諷：${getTauntStickerMeta(state.killTaunt.stickerId).name}「${txt}」`, 1800);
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
        clothing: "已切換為「衣物特徵模式」（前鏡自拍建檔 · 自動過濾旁人）",
        accessory: "已切換為「配件識別模式」（掃描臂章／頭飾／胸章色塊）",
        clothing_accessory: "已切換為「衣物＋配件雙重模式」（高精準防撞衫與路人過濾）",
        generic: "已切換為「通用人形模式」（免拍照即開即打）",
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
    if (nowMs() < (state.shieldLockUntil || 0)) { showToast("戰鬥鎖定中無法清除特徵", 1800); return; }
    state.clothingSig = null;
    try { localStorage.removeItem("ar_clothing_sig_v12"); } catch (_) {}
    if ($("cloth-scan-swatches")) $("cloth-scan-swatches").textContent = "尚未擷取特徵";
    if ($("cloth-scan-status")) $("cloth-scan-status").textContent = "已清除本人衣物與配件特徵";
    syncAiModeUi(); syncSelf(true);
  });

  on("btn-skirmish", "click", () => {
    unlockAudio();
    const now = nowMs();
    if (now < (state.quickBattleCdUntil || 0)) {
      const rem = Math.ceil((state.quickBattleCdUntil - now) / 1000);
      showToast(`快速戰鬥冷卻中（剩餘 ${rem} 秒）`, 1800);
      return;
    }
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
    if (state.inDungeon || isCustomRoomActive(state)) { showToast("副本、突圍與對戰房進行中嚴禁購買或販售物品！", 2000); return; }
    openShopModal("coins");
  });
  on("btn-rank", "click", () => { openModal("modal-rank"); loadAndRenderRankModal(getCurrentRankScope()); });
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
    if (titleEl) titleEl.textContent = state.platform === "pc" ? "快速校正／卡牆緊急脫困" : "選擇你正對準的目標";
    const list = $("calib-list");
    if (list) {
      const candidates = [
        ...Array.from(state.enemies.values()).filter((e) => isSameCustomRoomPlane(state, e)).map((e) => ({ name: e.codename || "玩家", lat: e.lat, lng: e.lng })),
        ...(!isCustomRoomActive(state) ? state.targets.map((t) => ({ name: t.codename, lat: t.lat, lng: t.lng })) : []),
      ];
      const pcUnstuckHtml = state.platform === "pc"
        ? `<button type="button" class="btn-primary" id="btn-pc-unstuck-reset" style="margin-bottom:8px;">PC 卡牆／白畫面一鍵脫困並重置 3D 場景</button>`
        : "";
      list.innerHTML = pcUnstuckHtml + (candidates.length
        ? candidates.map((c, idx) => `<button type="button" class="btn-secondary js-calib-pick" data-idx="${idx}">對準「${escHtml(c.name)}」</button>`).join("")
        : `<p class="muted">目前附近沒有可校準的目標（可先開啟單人測試標靶）。</p>`);
      const unstuckBtn = $("btn-pc-unstuck-reset");
      if (unstuckBtn) {
        unstuckBtn.addEventListener("click", () => {
          if (state.pcInsideBuilding) {
            exitPcBuildingInterior(state, { silent: true });
          }
          state.pcInsideBuilding = null;
          state.pcPeekAnchor = null;
          state.pcFlashlightOn = false;
          state.stance = "normal";
          state.swimming = false;
          state.underwater = false;
          state.waterDepthM = 0;
          state.altitudeM = 0;
          try { clearPcInteriors3D(); } catch (_) {}
          try { detachBuildingSync(false); } catch (_) {}
          ensurePcOutdoorSafePos(state, true);
          resetPcVisualSafetyAndOverlay();
          forceRebuildPcWorld3D();
          updateHudDom();
          syncSelf(true);
          showToast("已強制脫困至最近安全道路並重置 3D 畫面", 2400);
          closeAllModals();
        });
      }
      list.querySelectorAll(".js-calib-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          const c = candidates[Number(btn.dataset.idx)];
          if (!c) return;
          state.compassOffset = Math.round(diffDeg(bearingDeg(state.lat, state.lng, c.lat, c.lng), state.heading - state.compassOffset));
          state.smoothHeading = normDeg(state.heading + state.compassOffset);
          localStorage.setItem(COMPASS_OFFSET_KEY, String(state.compassOffset));
          if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
          if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
          showToast(`已完成校準（偏移 ${state.compassOffset}°）`, 1800); closeAllModals();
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
    if (state.shieldOn) {
      state.firing = false;
      quickDisableAutoShield("mobile_fire");
      return;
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

  const setRiotShieldHeld = (held) => {
    if (held) {
      const now = nowMs();
      if (state.pcVehicleKind) {
        showToast("載具駕駛中無法舉盾", 1300);
        return;
      }
      if (isCustomRoomItemBanned(state, "riot")) {
        showToast("此對戰房已禁用防爆盾", 1500);
        return;
      }
      if (!state.hasRiotShield && !state.devTestMode) {
        showToast("尚未解鎖防爆盾（可於榮譽積分商店購買）", 1600);
        return;
      }
      if (now < state.riotBrokenUntil || state.riotHp <= 0) {
        showToast(`防爆盾已破盾（剩 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))} 後才回復）`, 1800);
        return;
      }
      if (!state.riotActive) {
        state.prevWeaponBeforeRiot = state.weaponIdx; state.weaponIdx = 2;
        state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
        startWeaponEquip(getSlotWeapon(2), false); syncDistanceWheelPanel();
        state.riotActive = true; renderWeaponStrip(); advanceTutorialIf(2); updateHudDom();
      }
      return;
    }
    if (!state.riotActive) return;
    state.riotActive = false; state.weaponIdx = state.prevWeaponBeforeRiot;
    startWeaponEquip(getCurrentWeapon(), false); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
  };
  window.__setRiotShieldHeldV12 = setRiotShieldHeld;

  const riotBtn = $("btn-riot");
  const startRiot = (e) => { e?.preventDefault?.(); setRiotShieldHeld(true); };
  const endRiot = () => setRiotShieldHeld(false);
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
    playTone("hit"); showToast(`已拾取醫療包 +${MEDKIT_HEAL} HP${extra}`, 1800);
    ensureLocalMedkits(false); updateHudDom(); syncSelf(true);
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
    if (ed > INTERACT_RANGE_EXTRACT_M) { showToast(`需走近撤出口 ${INTERACT_RANGE_EXTRACT_M}m 內才可撤離（目前 ${ed.toFixed(1)}m）`, 1800); return; }
    exitDungeon(true, false);
  });
  on("btn-near-dungeon", "click", () => { const site = getSiteById($("btn-near-dungeon")?.dataset.siteId); if (site) openDungeonSiteModal(site); });
  on("btn-open-airdrop", "click", () => {
    if (!state.inDungeon || !state.dungeon?.site?.isAirdrop || !state.dungeon.lootReady) return;
    const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
    if (ld > AIRDROP_LOOT_M) { showToast(`需走近至 ${AIRDROP_LOOT_M}m 內才能開箱（目前 ${ld.toFixed(1)}m）`, 1600); return; }
    exitDungeon(true, false);
  });

  on("btn-dg-start", "click", () => openSpaceScanModal({ kind: "dungeon", title: getSelectedDungeonSite()?.name || "副本挑戰", useKey: false, isJoin: false }));
  on("btn-dg-start-key", "click", () => openSpaceScanModal({ kind: "dungeon", title: getSelectedDungeonSite()?.name || "鑰匙副本挑戰", useKey: true, isJoin: false }));
  on("btn-dg-join", "click", () => openSpaceScanModal({ kind: "dungeon", title: getSelectedDungeonSite()?.name || "加入隊友共鬥", useKey: false, isJoin: true }));
  on("btn-dungeon-exit", "click", () => exitDungeon(false, false));

  on("btn-manual-revive", "click", () => {
    const now = nowMs();
    if (now < (state.deadUntil || 0)) {
      showToast(`復活冷卻中，剩餘 ${Math.ceil((state.deadUntil - now) / 1000)} 秒`, 1200);
      return;
    }
    revivePlayer(MAX_HP, getEffectiveRiotMaxHp());
  });
  on("btn-dg-wipe-recover", "click", () => startDungeonSalvageAdFlow());
  on("btn-ad-skip", "click", () => cancelActiveAd());
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeAllModals(); startTutorial(true); });
  on("btn-toggle-shield", "click", handleToggleShieldButton);
  on("shield-banner", "click", (ev) => {
    ev?.stopPropagation?.();
    if (state.shieldOn) quickDisableAutoShield("banner");
  });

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
            showToast(`戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換空間模式`, 2200);
            return;
          }
          setAiVisionMode("off");
          showToast("已開啟遮蔽物隱蔽偵測（已自動關閉室內空間作戰模式）", 2000);
          updateHudDom(); syncSelf(true); return;
        }
      }
      updateHudDom(); syncSelf(true);
      showToast(state.coverSystemEnabled ? "已開啟遮蔽物隱蔽偵測（室外將維持開啟）" : "已手動關閉遮蔽物隱蔽偵測（切回室外不會強制重開）", 1800);
    });
  }

  const chkHaptic = $("chk-haptic");
  if (chkHaptic) {
    chkHaptic.checked = state.hapticEnabled;
    chkHaptic.addEventListener("change", (e) => {
      state.hapticEnabled = Boolean(e.target.checked);
      try { localStorage.setItem(HAPTIC_KEY, state.hapticEnabled ? "1" : "0"); } catch (_) {}
      if (state.hapticEnabled) triggerHaptic("ar");
      showToast(state.hapticEnabled ? "已開啟射擊與戰鬥震動回饋" : "已關閉震動回饋", 1500);
    });
  }

  const chkAi = $("chk-ai");
  if (chkAi) { chkAi.disabled = false; chkAi.checked = false; chkAi.addEventListener("change", (e) => { setAiVisionMode(e.target.checked ? "indoor" : "off"); updateHudDom(); }); }
  const chkOutdoorAi = $("chk-outdoor-ai");
  if (chkOutdoorAi) { chkOutdoorAi.disabled = false; chkOutdoorAi.checked = false; chkOutdoorAi.addEventListener("change", (e) => { setAiVisionMode(e.target.checked ? "outdoor" : "off"); updateHudDom(); }); }

  on("chk-fullscreen", "change", async (e) => {
    const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    if (e.target.checked) {
      if (!reqFs) { e.target.checked = false; showToast("iPhone Safari 不支援網頁全螢幕，請點底部「分享 → 加入主畫面」開啟全螢幕！", 3400); return; }
      try {
        await reqFs.call(document.documentElement);
        if (state.orientationMode !== "auto") applyOrientationMode(state.orientationMode, false);
      } catch (_) { e.target.checked = false; showToast("此瀏覽器不支援直接切換全螢幕，可「加入主畫面」使用全螢幕", 2600); }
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
      updateHudDom(); showToast(state.leftHand ? "已切換為左手模式（按鈕交換＋鏡像持槍）" : "已切換為右手模式", 1500);
    });
  }
  const chkSwap = $("chk-swap-radials");
  if (chkSwap) {
    chkSwap.checked = state.swapRadials;
    chkSwap.addEventListener("change", (e) => {
      state.swapRadials = Boolean(e.target.checked);
      try { localStorage.setItem(SWAP_RADIALS_KEY, state.swapRadials ? "1" : "0"); } catch (_) {}
      updateHudDom(); showToast("已交換戰術用品與道具左右位置", 1400);
    });
  }

  on("chk-targets", "change", (e) => { state.targetsEnabled = Boolean(e.target.checked); if (state.targetsEnabled) spawnTestTargets(); else state.targets = []; });
  on("chk-dg-test", "change", (e) => { setTestSiteEnabled(Boolean(e.target.checked), state.lat, state.lng, state.heading); syncDungeonMapPins(); updateHudDom(); });
  const selVar = $("sel-dg-test-variant");
  if (selVar) { selVar.value = getTestSiteVariant(); selVar.addEventListener("change", (e) => { setTestSiteVariant(e.target.value); syncDungeonMapPins(); }); }
  on("btn-dg-rescan", "click", async () => {
    showToast("正在掃描附近公園據點與建築輪廓…", 1600);
    await Promise.all([
      refreshNearbyParkSites(state.lat, state.lng, true),
      refreshNearbyBuildings(state.lat, state.lng, true),
      updateGeoRegionState(true),
    ]);
    ensureLocalMedkits(true);
    syncDungeonMapPins(); updateHudDom();
    showToast(`掃描完成：${getDungeonStats().osmStatus} · ${getBuildingScanStatus()}`, 2600);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapPins(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("已重置室內測試冷卻", 1400); });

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
  const selLeanMode = $("sel-pc-lean-mode");
  if (selLeanMode) {
    try {
      const savedLean = localStorage.getItem(PC_LEAN_MODE_KEY);
      if (savedLean === "hold" || savedLean === "toggle") state.leanMode = savedLean;
    } catch (_) {}
    selLeanMode.value = state.leanMode || "toggle";
    selLeanMode.addEventListener("change", (e) => {
      state.leanMode = e.target.value === "hold" ? "hold" : "toggle";
      state.lean = 0;
      try { localStorage.setItem(PC_LEAN_MODE_KEY, state.leanMode); } catch (_) {}
      showToast(state.leanMode === "hold" ? "側身模式：按住 (Hold)" : "側身模式：切換 (Toggle)", 1400);
    });
  }

  const selGpMode = $("sel-gamepad-mode");
  if (selGpMode) {
    selGpMode.value = getGamepadControlMode(state);
    selGpMode.addEventListener("change", (e) => {
      const m = setGamepadControlMode(e.target.value, state);
      state.gamepadMode = m;
      const lbl = m === "pc" ? "PC 模式（左搖桿移動／右搖桿視角／載具油門）" : (m === "mobile" ? "手機 AR 模式（體感＋搖桿輔助）" : "自動跟隨登入平台");
      showToast(`手把操作模式：${lbl}`, 1800);
    });
  }

  on("btn-logout", "click", (ev) => {
    ev?.stopPropagation?.();
    if (logoutInProgress) return;
    const now = Date.now();
    const btn = $("btn-logout");
    if (now < logoutConfirmUntil) {
      logoutToLobby(false);
      return;
    }
    logoutConfirmUntil = now + 3000;
    if (btn) {
      btn.classList.add("btn-logout-confirming");
      btn.textContent = "再點一次確認登出";
    }
    if (logoutConfirmTimer) clearTimeout(logoutConfirmTimer);
    logoutConfirmTimer = setTimeout(() => {
      if (!logoutInProgress) resetLogoutButtonUi();
    }, 3000);
  });

  initGamepad({
    getState: () => state, showToast, playTone, isModalOpen: isAnyModalOpen,
    onCloseModals: () => {
      const npcBox = $("npc-dialog-box");
      if (npcBox && !npcBox.classList.contains("hidden")) { $("btn-npc-close")?.click(); return; }
      if (isTacMapOpen()) closeTacMap(); else closeAllModals();
    },
    onFirePress: () => {
      unlockAudio();
      if (state.shieldOn) {
        state.firing = false;
        quickDisableAutoShield("gamepad");
        return;
      }
      state.firing = true; fireOneShot();
    },
    onFireHold: () => { if (!state.shieldOn) state.firing = true; },
    onFireRelease: () => { state.firing = false; },
    onCoaxFirePress: () => {
      unlockAudio();
      if (state.shieldOn) {
        state.pcCoaxFiring = false;
        quickDisableAutoShield("gamepad_coax");
        return;
      }
      state.pcCoaxFiring = true; firePcVehicleCoaxShot(nowMs());
    },
    onCoaxFireHold: () => { if (!state.shieldOn) state.pcCoaxFiring = true; },
    onCoaxFireRelease: () => { state.pcCoaxFiring = false; },
    onToggleLean: (dir) => { triggerPcLean(state, dir, false); },
    onJumpPress: () => { triggerPcJump(state); },
    onCycleVehicleWeapon: (dir) => { cyclePcVehicleWeapon(state, dir || 1); },
    onVehicleSeatDelta: (delta) => {
      const curS = Number(state.pcVehicleSeat || 1);
      requestPcVehicleSeat(state, Math.max(1, curS + (delta || 1)), nowMs());
    },
    onToggleVehicleCam: () => { togglePcCameraMode(); },
    onToggleVehicleOptics: () => { togglePcVehicleOptics(state); },
    onExitVehicle: () => { if (state.pcVehicleKind) dismountPcVehicle(false); },
    onReload: startReload, onCycleWeapon: () => cycleWeaponSlot(1), onCycleScope: cycleScopeZoom,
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
    onOpenMenu: () => { updateHudDom(); openModal("modal-tactical-menu"); },
    onOpenGuild: () => openGuildModal(),
    onOpenCustomRoom: () => openCustomRoomModal(),
    onOpenShop: () => {
      if (state.inDungeon || isCustomRoomActive(state)) { showToast("副本、突圍與對戰房進行中嚴禁購買或販售物品", 1800); return; }
      openShopModal("coins");
    },
    onOpenParty: () => $("btn-party")?.click(),
    onOpenMissions: (tab) => openMissionsModal(tab || "daily"),
    onOpenRank: () => $("btn-rank")?.click(),
    onOpenCalib: openCalib,
    onStartSkirmish: () => {
      unlockAudio();
      const now = nowMs();
      if (now < (state.quickBattleCdUntil || 0)) {
        showToast(`快速戰鬥冷卻中（剩餘 ${Math.ceil((state.quickBattleCdUntil - now) / 1000)} 秒）`, 1800);
        return;
      }
      openSpaceScanModal({ kind: "quick", title: "快速戰鬥（單人）" });
    },
    onOpenSettings: () => { renderTauntSettingsUi(); syncAiModeUi(); updateHudDom(); openModal("modal-settings"); },
    onExitDungeon: handleGamepadExitDungeon,
    onExitVr: () => setVrMode(false, true),
    onStatusChanged: updateGamepadStatusDom,
  });
}

async function boot() {
  initWorldSpawner({
    getDb: () => db,
    getFb: () => fb,
    showToast,
    updateHudDom,
    syncSelf,
    attachPlayersListener,
    isTacMapOpen,
    updateTacMap,
    forceKickDuplicateSession,
    sendDevReviveEvent,
  });

  initCombatPvp({
    getDb: () => db,
    getFb: () => fb,
    showToast,
    updateHudDom,
    requestHudUpdate,
    renderWeaponStrip,
    showDeathTauntCard,
    revivePlayer,
    exitDungeon,
    restoreTestVehicleSession,
    isTacMapOpen,
    showMapAlert,
    isProtectionActive,
    getEffectiveRiotMaxHp,
    advanceTutorialIf,
  });

  initHudUi({
    getDb: () => db,
    getFb: () => fb,
    enterDungeon,
    isProtectionActive,
    isManualUnlockableShield,
    getEffectiveRiotMaxHp,
    hasGuildNotification: () => hasClaimableGuildReward(state),
    onModalsClosed: () => detachExchangeListeners(),
    onPcModalsClosed: () => requestPcPointerLock(),
  });

  initGuildWar({
    getDb: () => db,
    getFb: () => fb,
    showToast,
    playTone,
    applyPlayerDamage,
    updateHudDom,
    syncSelf,
    syncDungeonMapPins,
    closeAllModals,
  });

  initPcControls({
    getState: () => state,
    now: nowMs,
    showToast,
    playTone,
    openModal,
    closeAllModals,
    updateHudDom,
    syncSelf,
    captureAcLedger,
    fireShot: fireOneShot,
    fireCoaxShot: () => firePcVehicleCoaxShot(nowMs()),
    quickDisableAutoShield,
    triggerReload: startReload,
    cycleScopeOrIron: cycleScopeZoom,
    cycleWeapon: (dir) => cycleWeaponSlot(dir || 1),
    enforceWaterWeapon: (notify) => enforceWaterWeapon(Boolean(notify)),
    applyFallDamage: (dmg, fractured, dropM) => {
      const now = nowMs();
      if (dmg > 0) {
        applyPlayerDamage(dmg, "高處墜落", "limb", { ignoreArmor: true, isEnvFall: true });
      }
      if (fractured && state.hp > 0) {
        state.fractureUntil = Math.max(state.fractureUntil || 0, now + 45000);
        showToast(`高處墜落 (${dropM.toFixed(1)}m) 導致腿部骨折！45 秒內禁奔跑跳躍（蹲下加速痊癒／恢復針劑即治）`, 3200);
        requestHudUpdate();
      }
    },
    applyEnvDamage: (dmg, reason = "水下溺水", ignoreArmor = true) => {
      if (dmg > 0) {
        applyPlayerDamage(dmg, reason, "torso", { ignoreArmor: Boolean(ignoreArmor), isEnvFall: true });
      }
    },
    onVehicleTreeCheck: (lat, lng, vehKind, speedMps, headingDeg) => {
      const res = checkVehicleTreeCollision3D(lat, lng, vehKind, speedMps, headingDeg);
      if (!res?.hit) return res;
      if (res.treesFelled > 0) playTone("tree_fall");
      if (res.vehDmg > 0 && state.pcVehicleKind) {
        let rem = res.vehDmg;
        if ((state.pcVehicleArmor || 0) > 0) {
          const abs = Math.min(state.pcVehicleArmor, rem);
          state.pcVehicleArmor -= abs;
          rem -= abs;
        }
        if (rem > 0 && (state.pcVehicleHp || 0) > 0) {
          state.pcVehicleHp = Math.max(0, state.pcVehicleHp - rem);
          if (state.pcVehicleHp <= 0) onPcVehicleDestroyed("載具高速撞樹報廢！");
        }
        playTone("armor_hit");
      }
      if (res.riderDmg > 0) {
        applyPlayerDamage(res.riderDmg, "撞擊樹木", "limb", { ignoreArmor: true, isEnvFall: true });
      }
      requestHudUpdate();
      return res;
    },
    selectWeaponSlot: (idx) => {
      const w = getSlotWeapon(idx);
      if (!w || state.riotActive) return;
      if ((state.swimming || state.underwater) && !isWeaponAllowedInWater(w)) {
        showToast("水中僅能使用衝鋒槍與手槍", 1500);
        return;
      }
      state.rocketEquipped = false; state.heldThrowable = null; state.fragEquipped = false;
      state.weaponIdx = idx; state.spreadDeg = w.spread;
      startWeaponEquip(w, false); playReloadStage("equip");
      syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    },
    useSupplyItem: (itemId) => triggerSupplyAction(itemId),
    useGasFilter: () => useGasFilterCanister(),
    equipThrowable: (type) => equipThrowable(type),
    cancelThrowable: () => {
      if (!state.heldThrowable) return;
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    },
    openBagModal: () => openBagModal("bag"),
    openMapModal: () => { if (isTacMapOpen()) closeTacMap(); else { syncDungeonMapPins(); openTacMap(); } },
    toggleQuickMap: () => { syncDungeonMapPins(); toggleTranslucentTacMap(); },
    closeMapModal: () => { if (isTacMapOpen()) closeTacMap(); },
    setRiotHeld: (held) => { window.__setRiotShieldHeldV12?.(Boolean(held)); },
    openTransitModal: (tab) => openTransitModal(tab || "taxi"),
    openTaxiMapPicker: () => openTaxiDestinationMapModal(),
    openGuildModal: () => openGuildModal(),
    openShopPtsTab: () => openShopModal("pts"),
    toggleFlashlight: () => {
      const onNow = togglePcFlashlight(state);
      playTone("ok");
      showToast(onNow ? "戰術手電筒：開啟" : "戰術手電筒：關閉", 1100);
    },
    triggerInteract: triggerPrimaryContextInteract,
  });

  initTransitSystem({
    getState: () => state,
    now: nowMs,
    showToast,
    playTone,
    openModal,
    closeAllModals,
    updateHudDom,
    syncSelf,
    captureAcLedger,
    updateGeoRegionState,
  });

  initGuildSystem({
    getState: () => state,
    getDb: () => db,
    getFb: () => fb,
    now: nowMs,
    showToast,
    playTone,
    openModal,
    closeAllModals,
    openShopModal,
    updateHudDom,
    syncSelf,
    captureAcLedger,
    guildWar: {
      refreshStrongholds: refreshStrongholdRecords,
      getAllStrongholdRecords,
      getStrongholdRecord,
      getActiveGuildWar,
      enterWar: enterGuildStrongholdWar,
      leaveGuildWar,
      deployStructure: deployGuildWarStructure,
      placeBeacon: placeGuildWarBeacon,
      setDefenderSlots: setDefenderWeekendSlots,
      scheduleChallenge: scheduleStrongholdChallenge,
    },
  });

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
    getState: () => state, now: nowMs, openModal, showToast, playTone, updateHudDom, syncSelf, grantRandomCraftParts, captureAcLedger,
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
      showToast(`已將隊長交接給 ${targetName}`, 1800); renderPartyModal(state, ACTIVE_WINDOW_MS, nowMs()); syncSelf(true);
    },
    onLeaveParty: () => {
      if (state.inDungeon) return;
      state.partyCode = ""; state.partyPass = ""; state.partyKey = ""; state.partyLeaderUid = "";
      state.forcedShieldUntil = nowMs() + 30000; closeAllModals();
      showToast("已退出組隊，強制開啟 30 秒被動保護", 2400); updateHudDom(); syncSelf(true);
    },
  });
  initTacMap({
    getState: () => state, now: nowMs, isAlly: (p) => isAllyPlayer(p, state),
    distMeters, bearingDeg, offsetLatLng, showToast,
    onSetRocketDist: (d) => setActiveWheelDist(d),
    onRefreshCountryView: (force) => refreshCountryMapData(force),
    onTacMapClosed: () => { if (state.platform === "pc" && state.inGame && !isAnyModalOpen()) requestPcPointerLock(); },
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

  hydratePxIcons(document);
  applyLanguage(state.lang);
  bindUiEvents();
  syncAiModeUi();
  renderTauntSettingsUi();

  renderWebViewWarningBanner();
  initFunnelAnalytics({ getDb: () => db, getFb: () => fb, getState: () => state });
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
      invBanner.textContent = `已自動帶入好友的自訂對戰房 #${roomInviteCode}，輸入代號並部署後將自動進房！`;
    }
  } else {
    const inviteInfo = applyPartyInviteFromUrl();
    if (inviteInfo.invited) {
      pendingCqbInvite = Boolean(inviteInfo.isCqb);
      const invBanner = $("lobby-invite-banner");
      if (invBanner) {
        invBanner.classList.remove("hidden");
        invBanner.textContent = inviteInfo.isCqb
          ? `已自動帶入好友的【室內 CQB 小隊】隊號「${inviteInfo.partyCode}」，輸入代號後點擊部署即可開戰！`
          : `已自動帶入好友的小隊「${inviteInfo.partyCode}」，輸入代號後點擊部署即可同房！`;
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

  ensureMainLoopRunning();
}

boot();
