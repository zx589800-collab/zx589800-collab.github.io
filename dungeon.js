// ==========================================================
// GLOBAL AR HUNT V12 - 副本核心排程、公園突圍、重／輕度感染喪屍據點、個人冷卻與死亡 30% 收益計算 (dungeon.js)
// 1. 模組歸檔拆分：純資料遷至 zombie_sites_data.js?v=12.0，街道 NPC／載具／寶箱／遭遇戰遷至 road_events.js?v=12.0，並 100% 維持既有匯出相容
// 2. 新增感染等級判定 getActiveInfectionSeverity（固定據點＝重度 heavy／隨機據點與圍城＝輕度 light）
// 3. 新增副本內收益累積與死亡 30% 遊戲幣廣告領回計算 (recordDungeonEarnedValue / getDungeonDeathSalvageCoins)
// 4. 全面移除 Emoji 改由 px:* 像素圖示鍵呈現，空投改為嚴格鎖定都市鋪裝道路（避開水體／山區／軍事區）
// ==========================================================
import { clamp, normDeg, distMeters, bearingDeg, offsetLatLng, addPlatformRankStats } from "./utils.js?v=12.0";
import { isPointInsideAnyBuilding, snapToNearestRoadOutsideBuildings } from "./buildings.js?v=12.0";
import { isPointInsidePcBuilding3D, pushOutOfPcBuildings3D } from "./pc_world_3d.js?v=12.0";
import {
  FALLBACK_PARKS, isPointInPolygon, getDistanceToLargeParkBoundary,
  getOsmSites, getOsmStatus, getMilitaryZonesCount, isNearMilitaryZone,
  loadOsmCache, refreshNearbyParkSites as refreshOsmSitesRaw,
  applyFixedZombiePolygons, refreshFixedZombiePolygons, refreshPolygonsForViewport,
  pickRoadsidePoint,
} from "./parks_data.js?v=12.0";
import {
  DUNGEON_DROP_POOL, DIFFICULTY_TIER_RANGES,
  createMobFromArchetype, buildWaveMobsCore, buildMilitaryReinforceMobs,
  buildBossSummonMobs, rescaleMobsForTeamCount, recordMobAggro,
  selectMobTarget, stepMedicHeal, stepMobMovement, stepSpecialMobBehaviors,
  serializeMobs, deserializeMobs, rollRandomDropItems,
} from "./mob_ai.js?v=12.0";
import {
  FIXED_NEST_UNLOCK_KILLS, RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL,
  NEST_PHASE_META, getRandomZombieWindowInfo, buildRandomZombieZone,
  resolveNestPhase, createZombieNestMob, calcZombieContributionScore,
  calcCoopClearReward, buildZombieWaveMobs, stepZombieBehaviors,
} from "./zombie_mode.js?v=12.0";
import { DUNGEON_SALVAGE_AD_RATE } from "./ads.js?v=12.0";
import {
  TZ_OFFSET_MS, OPEN_ZOMBIE_CLEAR_SITES, EVENT_SCHEDULES,
  DUNGEON_MODES, DUNGEON_VARIANTS,
} from "./zombie_sites_data.js?v=12.0";
import {
  v9Scene, initRoadEvents, getV9SceneEntities,
  INTERACT_RANGE_NPC_M, INTERACT_RANGE_CRATE_M, INTERACT_RANGE_EXTRACT_M,
  SKIRMISH_DAILY_MAX, SKIRMISH_MAX_ROUNDS, SKIRMISH_DURATION_MS, SKIRMISH_REWARD_COINS,
  ZOMBIE_DAILY_MAX, ZOMBIE_MAX_ROUNDS,
  isNpcSafeModeActive, isSkirmishActive, isZombieHordeActive,
  hasActiveTestVehicle, clearTestVehicles, getActiveExtractionPoint,
  ensureCraftBags, grantRandomCraftParts, addLootBagItem, grantExtractionMobKillDrop,
  getActiveMissionTracker, abandonActiveMission,
  startZombieHordeRun, endZombieHordeRun, stepZombieHordeMode,
  startSkirmishRun, endSkirmishRun, stepSkirmishMode,
  spawnArmoredVehicle, spawnLootCrate, openLootCrate, damageArmoredVehicle,
  spawnRoadNpcEvent, spawnNPCByRole, stepRandomFieldEvents, stepPatrolVehicles,
  openNPCDialog, closeNPCDialog, triggerContextAction, clearV9Scene,
} from "./road_events.js?v=12.0";

export function canSpawnVehicleInDungeon(st) {
  if (!st || !st.inDungeon) return { ok: true, reason: "" };
  if (st.devTestMode) return { ok: true, reason: "" };
  if (st.dungeonVehicleUsed) {
    return { ok: false, reason: "副本規則：單次副本僅允許攜入 1 輛載具，損毀或棄車後不得再次呼叫補充" };
  }
  return { ok: true, reason: "" };
}

export {
  isPointInPolygon, getDistanceToLargeParkBoundary,
  DUNGEON_DROP_POOL, buildBossSummonMobs, buildMilitaryReinforceMobs, rescaleMobsForTeamCount,
  recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  serializeMobs, deserializeMobs, rollRandomDropItems,
  FIXED_NEST_UNLOCK_KILLS, RANDOM_ZOMBIE_RADIUS_M, RANDOM_ZOMBIE_CLEAR_GOAL,
  NEST_PHASE_META, getRandomZombieWindowInfo,
  OPEN_ZOMBIE_CLEAR_SITES, EVENT_SCHEDULES, DUNGEON_MODES, DUNGEON_VARIANTS,
  INTERACT_RANGE_NPC_M, INTERACT_RANGE_CRATE_M, INTERACT_RANGE_EXTRACT_M,
  SKIRMISH_DAILY_MAX, SKIRMISH_MAX_ROUNDS, SKIRMISH_DURATION_MS, SKIRMISH_REWARD_COINS,
  ZOMBIE_DAILY_MAX, ZOMBIE_MAX_ROUNDS,
  isNpcSafeModeActive, isSkirmishActive, isZombieHordeActive,
  hasActiveTestVehicle, clearTestVehicles, getActiveExtractionPoint,
  addLootBagItem, getActiveMissionTracker, abandonActiveMission,
  grantRandomCraftParts, grantExtractionMobKillDrop,
  startZombieHordeRun, endZombieHordeRun, startSkirmishRun, endSkirmishRun,
  spawnArmoredVehicle, spawnLootCrate, openLootCrate, damageArmoredVehicle,
  spawnRoadNpcEvent, spawnNPCByRole, openNPCDialog, closeNPCDialog,
  triggerContextAction, clearV9Scene, getV9SceneEntities,
};

export const SITE_TRIGGER_M = 80;
export const SITE_OPEN_M = 5;
export const EXTRACTION_ENTRANCE_OPEN_M = 3;
export const EXTRACTION_PARK_RADIUS_M = 180;
export const AIRDROP_TRIGGER_M = 50;
export const AIRDROP_LOOT_M = 5;
export const SPAWN_PROTECTION_MS = 30000;
export const REVIVE_SYRINGE_COOLDOWN_MS = 3 * 60 * 1000;

export const PERSONAL_DUNGEON_CD_MS = 30 * 60 * 1000;
export const DUNGEON_DOWN_WAIT_MS = 30 * 1000;
export const DUNGEON_DOWN_MOVE_EXIT_M = 15;

const PERSONAL_CD_STORAGE_KEY = "ar_personal_dg_cd_v11";
const PVE_OFF_FLOOR_FAILSAFE_MS = 18 * 1000;
const MELEE_MIN_DIST_M = 2.8;
const MELEE_HOLD_DIST_M = 3.5;

const ROTATION_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_CYCLE_MS = 6 * 60 * 60 * 1000;
const EXTRACTION_NORMAL_MS = 4 * 60 * 60 * 1000;
const EXTRACTION_EXIT_ROTATE_MS = 10 * 60 * 1000;
const SLOT_EXPIRE_MS = 20 * 60 * 1000;
const SLOT_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const FAIL_COOLDOWN_MS = 4 * 60 * 60 * 1000;

const AIRDROP_MIN_INTERVAL_MS = 3 * 60 * 1000;
const AIRDROP_MAX_INTERVAL_MS = 7 * 60 * 1000;
const AIRDROP_DURATION_MS = 10 * 60 * 1000;

const TEST_SITE_ID = "__test_site_local__";
const TEST_COOLDOWN_KEY = "ar_test_site_cd_v1";
const TEST_VARIANT_KEY = "ar_test_site_variant_v1";

function readStoredVariant() {
  try { return (typeof localStorage !== "undefined" && localStorage.getItem(TEST_VARIANT_KEY)) || "tower_normal"; }
  catch (_) { return "tower_normal"; }
}

let ctx = {
  getState: () => null, now: () => Date.now(), distMeters, offsetLatLng,
  fmtMMSS: (ms) => `${Math.max(0, Math.ceil(ms / 1000))}s`, showToast: () => {},
  onSitesUpdated: () => {}, onSlotUpdated: () => {},
  playTone: null, updateHudDom: null, syncSelf: null, renderSupplyStrip: null,
  onPlayerHit: null, onLootPickup: null, onSellAllLoot: null, onRepairGear: null,
  onTestVehicleFinished: null, onTestVehicleCleared: null,
  onTestRoadStart: null, onTestRoadFinished: null,
  onRandomZombieAutoExit: null,
  onMissionProgress: null,
  captureAcLedger: null,
  getEffectiveRiotMaxHp: null,
};

let activeAirdrop = null, nextAirdropAtMs = 0;
let testSite = null, testVariantId = readStoredVariant();
let slotDocsMap = new Map(), slotUnsub = null, slotSyncTimer = null;
let zombieZoneDocsMap = new Map(), zombieZoneUnsub = null;
let cachedRandomZombieZone = null, cachedRandomZoneSig = "";

function isInTestDungeon(st) { return Boolean(st?.inDungeon && st?.dungeon?.site?.isTest); }

// ── V11.5 副本內累積收益記錄（供副本內死亡看廣告領回 30% 純遊戲幣收益） ──
export function recordDungeonEarnedValue(st, coinsDelta = 0, lootValueDelta = 0) {
  if (!st || !st.inDungeon || !st.dungeon || isInTestDungeon(st)) return;
  const c = Math.max(0, Math.round(Number(coinsDelta || 0)));
  const l = Math.max(0, Math.round(Number(lootValueDelta || 0)));
  st.dungeon.earnedCoins = Math.max(0, Number(st.dungeon.earnedCoins || 0)) + c;
  st.dungeon.earnedLootValue = Math.max(0, Number(st.dungeon.earnedLootValue || 0)) + l;
}

export function getDungeonDeathSalvageCoins(st) {
  if (!st || !st.dungeon || isInTestDungeon(st)) return 0;
  const totalValue = Math.max(0, Number(st.dungeon.earnedCoins || 0))
    + Math.max(0, Number(st.dungeon.earnedLootValue || 0));
  if (totalValue <= 0) return 0;
  return Math.max(1, Math.floor(totalValue * DUNGEON_SALVAGE_AD_RATE));
}

// ── V11.5 喪屍模式感染區強度判定（僅於進入固定喪屍副本＝heavy／隨機喪屍副本與喪屍圍城＝light，其餘回傳 null） ──
export function getActiveInfectionSeverity(playerState = ctx.getState?.()) {
  const st = playerState;
  if (!st) return null;
  if (st.inDungeon && st.dungeon) {
    if (st.dungeon.modeId === "zombie" || st.dungeon.site?.isZombieClearSite) return "heavy";
    if (st.dungeon.modeId === "random_zombie" || st.dungeon.site?.isRandomZombieZone) return "light";
  }
  if (v9Scene.zombieHorde) return v9Scene.zombieHorde.infectionSeverity || "light";
  return null;
}

// ── 個人 30 分鐘冷卻工具（大型突圍／固定喪屍／隨機喪屍專用，防隊長繞過帶入） ──
export function getPersonalCooldownKey(modeId, site = null) {
  if (site?.isLargePark || modeId === "extraction") return "extraction";
  if (site?.isZombieClearSite || modeId === "zombie") return "zombie";
  if (site?.isRandomZombieZone || modeId === "random_zombie") return "random_zombie";
  return "";
}

function readLocalPersonalCd() {
  try {
    const raw = localStorage.getItem(PERSONAL_CD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object") ? parsed : {};
  } catch (_) { return {}; }
}

function writeLocalPersonalCd(cdObj) {
  try { localStorage.setItem(PERSONAL_CD_STORAGE_KEY, JSON.stringify(cdObj || {})); } catch (_) {}
}

export function getPersonalDungeonCooldownLeft(playerState, cdKey, now = ctx.now()) {
  if (!cdKey || playerState?.devTestMode) return 0;
  const fromState = Number(playerState?.personalDungeonCd?.[cdKey] || 0);
  const fromLocal = Number(readLocalPersonalCd()?.[cdKey] || 0);
  const until = Math.max(fromState, fromLocal);
  return Math.max(0, until - now);
}

export function setPersonalDungeonCooldown(playerState, modeId, site = null, now = ctx.now()) {
  if (!playerState || site?.isTest || playerState.devTestMode) return;
  const cdKey = getPersonalCooldownKey(modeId, site);
  if (!cdKey) return;
  const until = now + PERSONAL_DUNGEON_CD_MS;
  if (!playerState.personalDungeonCd || typeof playerState.personalDungeonCd !== "object") {
    playerState.personalDungeonCd = {};
  }
  playerState.personalDungeonCd[cdKey] = until;
  const merged = { ...readLocalPersonalCd(), ...playerState.personalDungeonCd };
  writeLocalPersonalCd(merged);
}

function getOnlinePartyMates(playerState, now = ctx.now()) {
  if (!playerState?.partyKey) return [];
  const mates = [];
  const seen = new Set();
  const pushMate = (m) => {
    if (!m || !m.uid || m.uid === playerState.uid || seen.has(m.uid)) return;
    if (m.online === false) return;
    seen.add(m.uid);
    mates.push(m);
  };
  if (Array.isArray(playerState.partyMembers)) {
    playerState.partyMembers.forEach(pushMate);
  }
  if (playerState.enemies && typeof playerState.enemies.forEach === "function") {
    playerState.enemies.forEach((p) => {
      if (p?.partyKey && p.partyKey === playerState.partyKey) pushMate(p);
    });
  }
  return mates;
}

export function checkPartyPersonalCooldown(playerState, modeId, site, useKey = false, now = ctx.now()) {
  const cdKey = getPersonalCooldownKey(modeId, site);
  const keyMeta = getRequiredKeyMeta(getSiteVariant(site, now)?.difficulty || "normal", modeId);
  if (!cdKey || site?.isTest) return { ok: true, selfOnCd: false, blockedMembers: [], keyMeta };

  const selfLeft = getPersonalDungeonCooldownLeft(playerState, cdKey, now);
  const mates = getOnlinePartyMates(playerState, now);
  const cooledList = [];
  if (selfLeft > 0) {
    cooledList.push({
      uid: playerState.uid,
      codename: "你",
      isSelf: true,
      leftMs: selfLeft,
      hasKey: Boolean(playerState.devTestMode || Number(playerState.inv?.[keyMeta.keyId] || 0) > 0),
    });
  }
  mates.forEach((m) => {
    const mUntil = Number(m?.personalDungeonCd?.[cdKey] || 0);
    const mLeft = Math.max(0, mUntil - now);
    if (mLeft > 0) {
      const mKeyCnt = Number(m?.inv?.[keyMeta.keyId] ?? m?.keyCounts?.[keyMeta.keyId] ?? 0);
      cooledList.push({
        uid: m.uid,
        codename: m.codename || "隊友",
        isSelf: false,
        leftMs: mLeft,
        hasKey: mKeyCnt > 0,
      });
    }
  });

  if (cooledList.length === 0) {
    return { ok: true, selfOnCd: false, blockedMembers: [], keyMeta };
  }

  if (!useKey) {
    const desc = cooledList.map((c) => `${c.codename}(剩 ${ctx.fmtMMSS(c.leftMs)})`).join("、");
    return {
      ok: false,
      selfOnCd: selfLeft > 0,
      blockedMembers: cooledList,
      keyMeta,
      error: `個人冷卻 30 分鐘中：${desc}（組隊時全員皆須冷卻完畢，或冷卻中成員每人消耗 1 把${keyMeta.name}）`,
    };
  }

  const missingKey = cooledList.filter((c) => !c.hasKey);
  if (missingKey.length > 0) {
    const names = missingKey.map((c) => c.codename).join("、");
    return {
      ok: false,
      selfOnCd: selfLeft > 0,
      blockedMembers: cooledList,
      keyMeta,
      error: `組隊免等冷卻須每人持有${keyMeta.name}，以下成員不足：${names}`,
    };
  }

  return {
    ok: true,
    selfOnCd: selfLeft > 0,
    consumeSelfKey: selfLeft > 0 && !playerState.devTestMode,
    cooledMembers: cooledList,
    keyMeta,
  };
}

export function getZombieZoneDoc(zoneId) {
  if (!zoneId) return null;
  return zombieZoneDocsMap.get(zoneId) || zombieZoneDocsMap.get(makeSafeDocId(zoneId)) || null;
}

// ── 取得當期 12H 半徑 1.5km 隨機喪屍據點（輕度感染區 · 0.06° 鄉鎮市區固定網格） ──
export function getCurrentRandomZombieZone(playerState = ctx.getState?.(), now = ctx.now()) {
  const st = playerState;
  if (!st || !Number.isFinite(st.lat) || !Number.isFinite(st.lng)) return null;
  const win = getRandomZombieWindowInfo(now);
  const gx = Math.floor(st.lat / 0.06);
  const gy = Math.floor(st.lng / 0.06);
  const sig = `tw_${gx}_${gy}|${win.windowKey}`;

  if (!cachedRandomZombieZone || cachedRandomZoneSig !== sig) {
    const osm = getOsmSites();
    const parks = osm.length > 0 ? osm : FALLBACK_PARKS;
    const avoidSites = [...parks, ...OPEN_ZOMBIE_CLEAR_SITES];
    cachedRandomZombieZone = {
      ...buildRandomZombieZone(st.lat, st.lng, { now, avoidSites }),
      infectionSeverity: "light",
    };
    cachedRandomZoneSig = sig;
  }

  const cloud = getZombieZoneDoc(cachedRandomZombieZone.id);
  const totalKills = Math.max(0, Number(cloud?.totalKills || 0));
  const clearGoal = Number(cachedRandomZombieZone.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const status = cloud?.status === "cleared" || totalKills >= clearGoal ? "cleared" : "active";

  return {
    ...cachedRandomZombieZone,
    infectionSeverity: "light",
    status,
    totalKills,
    clearGoal,
    totalScore: Math.max(0, Number(cloud?.totalScore || 0)),
    contributors: (cloud?.contributors && typeof cloud.contributors === "object") ? cloud.contributors : {},
    progressText: `進度 ${Math.min(totalKills, clearGoal)}/${clearGoal}`,
  };
}

export function isPlayerInRandomZombieRange(playerState = ctx.getState?.(), now = ctx.now()) {
  const st = playerState;
  if (!st) return { inRange: false, zone: null, distM: Infinity };
  const zone = getCurrentRandomZombieZone(st, now);
  if (!zone) return { inRange: false, zone: null, distM: Infinity };
  const distM = distMeters(st.lat, st.lng, zone.lat, zone.lng);
  return { inRange: distM <= (zone.radiusM || RANDOM_ZOMBIE_RADIUS_M), zone, distM };
}

export function isZombieDungeonMode(playerState) {
  return getActiveInfectionSeverity(playerState) !== "none";
}

export function getReviveSyringeCandidates(playerState, now = ctx.now()) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon) return [];
  const myParty = st.partyKey || "";
  const list = [];
  const seen = new Set();

  const tryPush = (p, isAlly) => {
    if (!p || !p.uid || p.uid === st.uid || seen.has(p.uid)) return;
    const isDown = Boolean(p.spectating || (p.hp != null && p.hp <= 0) || (p.deadUntil && now < p.deadUntil));
    if (!isDown) return;
    seen.add(p.uid);
    list.push({
      uid: p.uid,
      codename: p.codename || "倒地玩家",
      isAlly: Boolean(isAlly),
      floor: p.floor || 1,
    });
  };

  if (Array.isArray(st.partyMembers)) {
    st.partyMembers.forEach((m) => tryPush(m, true));
  }
  if (st.enemies && typeof st.enemies.forEach === "function") {
    st.enemies.forEach((p) => {
      const sameParty = Boolean(myParty && p?.partyKey && p.partyKey === myParty);
      tryPush(p, sameParty);
    });
  }
  return list;
}

export function checkDungeonFailCondition(playerState, now = ctx.now()) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon) return { failed: false, isSolo: true };
  const teamCount = Math.max(1, Math.floor(Number(st.dungeon.teamCount || 1)));
  const selfDown = Boolean(st.hp <= 0 || st.dungeon.spectating || now < (st.deadUntil || 0));
  if (teamCount <= 1) {
    return { failed: selfDown, isSolo: true };
  }
  if (!selfDown) return { failed: false, isSolo: false };
  const mates = Array.isArray(st.partyMembers) ? st.partyMembers.filter((m) => m && m.uid !== st.uid) : [];
  if (mates.length === 0) return { failed: true, isSolo: true };
  const anyMateAlive = mates.some((m) => !m.spectating && (m.hp == null || m.hp > 0) && (!m.deadUntil || now >= m.deadUntil));
  return { failed: !anyMateAlive, isSolo: false };
}

// ── 室內 360° 跨樓層生怪與隨機／固定喪屍道路＋門口通道 ±1 樓出怪控制 ──
function clampFloorToBounds(rawFloor, maxFloor, minBasement) {
  const maxF = Math.max(1, Math.round(Number(maxFloor) || 1));
  const minB = Math.max(0, Math.round(Number(minBasement) || 0));
  const minAllowed = minB > 0 ? -minB : 1;
  let f = Math.round(Number(rawFloor) || 1);
  if (f === 0) f = minB > 0 ? -1 : 1;
  return clamp(f, minAllowed, maxF);
}

function pickAdjacentFloor(curFloor, maxFloor, minBasement, dir) {
  let target = curFloor + dir;
  if (target === 0) target = dir < 0 ? (minBasement > 0 ? -1 : 1) : 1;
  return clampFloorToBounds(target, maxFloor, minBasement);
}

const MOB_BUILDING_CLEAR_M = 1.55;

// ── 檢查座標是否落入建築物內或距離牆體 < marginM（同時比對 3D 碰撞體與 OSM 輪廓，外擴 1.55m）──
function isMobPosBlockedByBuilding(lat, lng, marginM = MOB_BUILDING_CLEAR_M) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (isPointInsidePcBuilding3D(lat, lng, marginM)) return true;
  if (isPointInsideAnyBuilding(lat, lng)) return true;
  if (marginM > 0.2) {
    const dLat = marginM / 111320;
    const dLng = marginM / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    if (
      isPointInsideAnyBuilding(lat + dLat, lng)
      || isPointInsideAnyBuilding(lat - dLat, lng)
      || isPointInsideAnyBuilding(lat, lng + dLng)
      || isPointInsideAnyBuilding(lat, lng - dLng)
    ) {
      return true;
    }
  }
  return false;
}

// ── 確保戶外敵軍／喪屍生成點與重定位點絕不落於封閉建築物內（外推 → 環狀重取樣 → 最近合法道路保底）──
function ensureOutdoorMobSpawnPos(lat, lng, refLat, refLng, maxRoadSnapM = 95) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { lat: Number.isFinite(refLat) ? refLat : 25.0478, lng: Number.isFinite(refLng) ? refLng : 121.5170, relocated: false };
  }
  if (!isMobPosBlockedByBuilding(lat, lng, MOB_BUILDING_CLEAR_M)) {
    return { lat, lng, relocated: false };
  }
  const safeRefLat = Number.isFinite(refLat) ? refLat : lat;
  const safeRefLng = Number.isFinite(refLng) ? refLng : lng;

  // 1) 優先沿建築碰撞體外推
  const pushed = pushOutOfPcBuildings3D(lat, lng, safeRefLat, safeRefLng);
  if (pushed?.pushed && !isMobPosBlockedByBuilding(pushed.lat, pushed.lng, MOB_BUILDING_CLEAR_M)) {
    return { lat: pushed.lat, lng: pushed.lng, relocated: true };
  }

  // 2) 由近到遠環狀探測空地／道路
  const baseBear = bearingDeg(lat, lng, safeRefLat, safeRefLng);
  const rings = [4.5, 9.0, 15.0, 24.0];
  for (let r = 0; r < rings.length; r++) {
    const rad = rings[r];
    for (let k = 0; k < 8; k++) {
      const cand = offsetLatLng(lat, lng, rad, normDeg(baseBear + k * 45));
      if (!isMobPosBlockedByBuilding(cand.lat, cand.lng, MOB_BUILDING_CLEAR_M)) {
        return { lat: cand.lat, lng: cand.lng, relocated: true };
      }
    }
  }

  // 3) 保底吸附至最近合法戶外道路
  const roadSnap = snapToNearestRoadOutsideBuildings(lat, lng, maxRoadSnapM);
  if (roadSnap && Number.isFinite(roadSnap.lat) && !isMobPosBlockedByBuilding(roadSnap.lat, roadSnap.lng, 1.1)) {
    return { lat: roadSnap.lat, lng: roadSnap.lng, relocated: true };
  }
  const refRoad = snapToNearestRoadOutsideBuildings(safeRefLat, safeRefLng, maxRoadSnapM);
  if (refRoad && Number.isFinite(refRoad.lat) && !isMobPosBlockedByBuilding(refRoad.lat, refRoad.lng, 1.1)) {
    return { lat: refRoad.lat, lng: refRoad.lng, relocated: true };
  }
  return { lat: pushed?.pushed ? pushed.lat : lat, lng: pushed?.pushed ? pushed.lng : lng, relocated: Boolean(pushed?.pushed) };
}

// ── 於整個副本多邊形或範圍內均勻隨機取點（嚴格避開建築外擴 1.55m 與貼臉）──
function sampleDungeonAreaPoint(site, fallbackLat, fallbackLng, avoidLat = null, avoidLng = null, minAvoidM = 28) {
  const cLat = Number.isFinite(site?.lat) ? site.lat : fallbackLat;
  const cLng = Number.isFinite(site?.lng) ? site.lng : fallbackLng;
  const hasPoly = Array.isArray(site?.polygon) && site.polygon.length >= 3;
  const baseR = clamp(Number(site?.radiusM || (site?.isLargePark ? 150 : 85)), 40, 260);
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  if (hasPoly) {
    site.polygon.forEach((pt) => {
      const lt = Array.isArray(pt) ? pt[0] : pt.lat;
      const lg = Array.isArray(pt) ? pt[1] : pt.lng;
      if (Number.isFinite(lt) && Number.isFinite(lg)) {
        if (lt < minLat) minLat = lt; if (lt > maxLat) maxLat = lt;
        if (lg < minLng) minLng = lg; if (lg > maxLng) maxLng = lg;
      }
    });
  }

  let bestFallback = null;
  for (let attempt = 0; attempt < 26; attempt++) {
    let pt = null;
    if (hasPoly && Number.isFinite(minLat) && maxLat > minLat && maxLng > minLng) {
      const lt = minLat + Math.random() * (maxLat - minLat);
      const lg = minLng + Math.random() * (maxLng - minLng);
      if (isPointInPolygon(lt, lg, site.polygon)) pt = { lat: lt, lng: lg };
    } else {
      const r = baseR * (0.14 + Math.sqrt(Math.random()) * 0.74);
      pt = offsetLatLng(cLat, cLng, r, Math.random() * 360);
    }
    if (!pt) continue;
    if (isMobPosBlockedByBuilding(pt.lat, pt.lng, MOB_BUILDING_CLEAR_M)) {
      continue;
    }
    bestFallback = pt;
    if (Number.isFinite(avoidLat) && Number.isFinite(avoidLng) && distMeters(avoidLat, avoidLng, pt.lat, pt.lng) < minAvoidM) {
      continue;
    }
    return pt;
  }
  const rawFallback = bestFallback || offsetLatLng(cLat, cLng, clamp(baseR * 0.45, 25, 95), Math.random() * 360);
  return ensureOutdoorMobSpawnPos(rawFallback.lat, rawFallback.lng, avoidLat ?? cLat, avoidLng ?? cLng, 95);
}

function buildZombieSpawnOptions(playerState, siteOrLat, centerLngOrFlag, isRandomZombie = false, maxCount = null) {
  const site = (siteOrLat && typeof siteOrLat === "object") ? siteOrLat : (playerState?.dungeon?.site || null);
  const centerLat = typeof siteOrLat === "number" ? siteOrLat : (site?.lat ?? playerState?.lat);
  const centerLng = typeof centerLngOrFlag === "number" ? centerLngOrFlag : (site?.lng ?? playerState?.lng);
  const isIndoor = playerState?.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(playerState?.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(playerState?.minBasement || 0)));
  const curF = isIndoor ? clampFloorToBounds(playerState?.floor || 1, maxF, minB) : 1;
  const portals = (Array.isArray(playerState?.aiEntryPortals) ? playerState.aiEntryPortals : [])
    .filter((p) => p && (p.kind === "door" || p.kind === "stairs"));
  const canUp = isIndoor && curF < maxF;
  const canDown = isIndoor && ((minB > 0 && curF > -minB) || curF > 1);
  const canUsePortalFloors = isIndoor && portals.length > 0 && (canUp || canDown);

  // 戶外預先建立 3~4 個屍潮集結點（固定據點遍布整個副本範圍；12H 隨機據點落在玩家 55~220m 內且嚴格位於 1.5km 圈內）
  const clusters = [];
  if (!isIndoor) {
    const pLat = Number.isFinite(playerState?.lat) ? playerState.lat : centerLat;
    const pLng = Number.isFinite(playerState?.lng) ? playerState.lng : centerLng;
    const clusterCount = isRandomZombie ? 3 : 4;
    const zoneR = Number(site?.radiusM || RANDOM_ZOMBIE_RADIUS_M);
    const zoneLat = Number.isFinite(site?.lat) ? site.lat : centerLat;
    const zoneLng = Number.isFinite(site?.lng) ? site.lng : centerLng;

    for (let c = 0; c < clusterCount; c++) {
      let cPt = null;
      if (isRandomZombie) {
        const baseBear = normDeg((c * (360 / clusterCount)) + Math.random() * 65);
        for (let t = 0; t < 12; t++) {
          const distM = 58 + Math.random() * 155; // 58m ~ 213m：既不會貼臉也不會過遠
          const bear = normDeg(baseBear + t * 28);
          const cand = pickRoadsidePoint(pLat, pLng, Math.max(52, distM - 25), Math.min(220, distM + 25), bear)
            || offsetLatLng(pLat, pLng, distM, bear);
          if (distMeters(cand.lat, cand.lng, zoneLat, zoneLng) <= Math.max(120, zoneR - 35)
            && distMeters(cand.lat, cand.lng, pLat, pLng) >= 48
            && !isMobPosBlockedByBuilding(cand.lat, cand.lng, MOB_BUILDING_CLEAR_M)) {
            cPt = cand;
            break;
          }
        }
        if (!cPt) {
          // 若玩家位在 1.5km 邊緣，朝向據點中心方向 70~170m 生成屍潮
          const toCenterBear = bearingDeg(pLat, pLng, zoneLat, zoneLng);
          cPt = offsetLatLng(pLat, pLng, 75 + Math.random() * 95, normDeg(toCenterBear + (Math.random() - 0.5) * 90));
        }
      } else {
        cPt = sampleDungeonAreaPoint(site, centerLat, centerLng, pLat, pLng, 26);
      }
      if (cPt) {
        const safeCl = ensureOutdoorMobSpawnPos(cPt.lat, cPt.lng, pLat, pLng, 95);
        clusters.push({ lat: safeCl.lat, lng: safeCl.lng });
      }
    }
  }

  return {
    isZombieHordeMob: false,
    hordeMode: true,
    maxCount: Number.isFinite(maxCount) ? maxCount : null,
    heavyMult: isRandomZombie ? null : { hp: 1.45, armor: 1.50, dmg: 1.35 },
    pickSpawnPos: (_kind, idx) => {
      if (canUsePortalFloors && (idx % 3 === 1 || idx % 3 === 2)) {
        const portal = portals[idx % portals.length];
        const dir = (idx % 3 === 1 && canDown) ? -1 : (canUp ? 1 : -1);
        const targetF = pickAdjacentFloor(curF, maxF, minB, dir);
        const bear = typeof portal?.headingDeg === "number"
          ? normDeg(portal.headingDeg + (Math.random() * 20 - 10))
          : Math.random() * 360;
        const pos = offsetLatLng(centerLat, centerLng, 10 + Math.random() * 8, bear);
        return { lat: pos.lat, lng: pos.lng, floor: targetF };
      }
      if (!isIndoor && clusters.length > 0) {
        const cl = clusters[idx % clusters.length];
        for (let k = 0; k < 8; k++) {
          const scatter = offsetLatLng(cl.lat, cl.lng, 2.5 + Math.random() * 14, Math.random() * 360);
          if (!isMobPosBlockedByBuilding(scatter.lat, scatter.lng, MOB_BUILDING_CLEAR_M)) {
            return { lat: scatter.lat, lng: scatter.lng, floor: 1 };
          }
        }
        const safe = ensureOutdoorMobSpawnPos(cl.lat, cl.lng, playerState?.lat ?? centerLat, playerState?.lng ?? centerLng, 90);
        return { lat: safe.lat, lng: safe.lng, floor: 1 };
      }
      return { floor: curF };
    },
  };
}

function assignIndoorMobFloors(mobs, playerState, opts = null) {
  if (!Array.isArray(mobs) || !playerState) return mobs;
  const isIndoor = playerState.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(playerState.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(playerState.minBasement || 0)));
  const curF = isIndoor ? clampFloorToBounds(playerState.floor || 1, maxF, minB) : 1;

  if (!isIndoor) {
    mobs.forEach((m) => {
      if (!m) return;
      m.floor = 1;
      m.spawnFloor = 1;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
      if (!m.isFlying && Number.isFinite(m.lat) && Number.isFinite(m.lng)
        && isMobPosBlockedByBuilding(m.lat, m.lng, MOB_BUILDING_CLEAR_M)) {
        const safe = ensureOutdoorMobSpawnPos(m.lat, m.lng, playerState.lat, playerState.lng, 95);
        m.lat = safe.lat;
        m.lng = safe.lng;
        m.dispLat = safe.lat;
        m.dispLng = safe.lng;
      }
    });
    return mobs;
  }

  if (opts?.preserveAssignedFloors) {
    mobs.forEach((m) => {
      if (!m) return;
      m.floor = m.isBoss || m.isNest ? curF : clampFloorToBounds(m.floor ?? curF, maxF, minB);
      m.spawnFloor = m.floor;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
    });
    return mobs;
  }

  const canUp = curF < maxF;
  const canDown = (minB > 0 && curF > -minB) || curF > 1;

  mobs.forEach((m, idx) => {
    if (!m) return;
    if (m.isBoss || m.isNest || (!canUp && !canDown)) {
      m.floor = curF;
      m.spawnFloor = curF;
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
      return;
    }
    if (idx % 3 === 1 && canDown) {
      m.floor = pickAdjacentFloor(curF, maxF, minB, -1);
    } else if (idx % 3 === 2 && canUp) {
      m.floor = pickAdjacentFloor(curF, maxF, minB, 1);
    } else {
      m.floor = curF;
    }
    m.floor = clampFloorToBounds(m.floor, maxF, minB);
    m.spawnFloor = m.floor;
    m.floorTransitionDir = "";
    m.floorTransitionUntil = 0;
  });
  return mobs;
}

export function buildWaveMobs(modeId, difficulty, wave, siteLat, siteLng, teamCount = 1, floor = 1, now = ctx.now()) {
  const st = ctx.getState?.();
  const safeFloor = st && st.aiMode === "indoor"
    ? clampFloorToBounds(floor, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const site = st?.dungeon?.site || { lat: siteLat, lng: siteLng };

  if (modeId === "zombie") {
    const spawnOpts = buildZombieSpawnOptions(st, site, siteLng, false, 24);
    const zMobs = buildZombieWaveMobs(wave, site.lat ?? siteLat, site.lng ?? siteLng, safeFloor, now, spawnOpts);
    zMobs.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
    if (wave === 1) {
      const cloud = site?.id ? getZombieZoneDoc(site.id) : null;
      const sharedKills = Math.max(0, Number(cloud?.totalKills || st?.dungeon?.sharedKills || 0));
      let nestLat = site?.lat ?? siteLat;
      let nestLng = site?.lng ?? siteLng;
      if (st?.aiMode !== "indoor" && isMobPosBlockedByBuilding(nestLat, nestLng, MOB_BUILDING_CLEAR_M)) {
        const safeNest = ensureOutdoorMobSpawnPos(nestLat, nestLng, st?.lat ?? nestLat, st?.lng ?? nestLng, 95);
        nestLat = safeNest.lat;
        nestLng = safeNest.lng;
      }
      const nest = createZombieNestMob(nestLat, nestLng, teamCount, safeFloor, now, site?.unlockKills || FIXED_NEST_UNLOCK_KILLS);
      if (cloud && typeof cloud.nestHp === "number" && cloud.nestHp > 0) {
        nest.hp = Math.min(nest.maxHp, Math.round(cloud.nestHp));
      }
      const ph = resolveNestPhase(nest, sharedKills, nest.unlockKills);
      nest.nestPhase = ph.id;
      nest.invulnerable = ph.invulnerable;
      nest.dmgTakenMult = ph.dmgTakenMult;
      zMobs.unshift(nest);
    }
    return assignIndoorMobFloors(zMobs, st, { preserveAssignedFloors: true });
  }

  if (modeId === "random_zombie") {
    const spawnOpts = buildZombieSpawnOptions(st, site, siteLng, true, 24);
    const rMobs = buildZombieWaveMobs(wave, site.lat ?? siteLat, site.lng ?? siteLng, safeFloor, now, spawnOpts);
    rMobs.forEach((m) => { m.isZombieHordeMob = false; m.isRandomZombieMob = true; });
    return assignIndoorMobFloors(rMobs, st, { preserveAssignedFloors: true });
  }

  if (modeId === "extraction") {
    v9Scene.extractionZoneTier = difficulty === "hard" ? 4 : 2;
  }
  const coreMobs = buildWaveMobsCore(modeId, difficulty, wave, siteLat, siteLng, teamCount, safeFloor, now);
  // 戶外副本（突圍／公園據點）將初始敵軍分散部署於整個據點範圍內，並嚴格避開建築外擴 1.55m
  if (st && st.aiMode !== "indoor" && !site?.isTest && Array.isArray(coreMobs)) {
    const squadAnchors = [
      sampleDungeonAreaPoint(site, siteLat, siteLng, st.lat, st.lng, 28),
      sampleDungeonAreaPoint(site, siteLat, siteLng, st.lat, st.lng, 32),
      sampleDungeonAreaPoint(site, siteLat, siteLng, st.lat, st.lng, 36),
    ];
    coreMobs.forEach((m, idx) => {
      if (!m) return;
      const anc = squadAnchors[idx % squadAnchors.length];
      let chosen = null;
      for (let k = 0; k < 8; k++) {
        const cand = offsetLatLng(anc.lat, anc.lng, 3 + Math.random() * 12, Math.random() * 360);
        if (!isMobPosBlockedByBuilding(cand.lat, cand.lng, MOB_BUILDING_CLEAR_M)) {
          chosen = cand;
          break;
        }
      }
      if (!chosen) chosen = ensureOutdoorMobSpawnPos(anc.lat, anc.lng, st.lat, st.lng, 95);
      m.lat = chosen.lat;
      m.lng = chosen.lng;
      m.dispLat = chosen.lat;
      m.dispLng = chosen.lng;
    });
  }
  return assignIndoorMobFloors(coreMobs, st);
}

function findClearSlidePos(fromLat, fromLng, baseBear, stepM, checkBuilding) {
  const offsets = [45, -45, 90, -90, 135, -135, 180];
  for (let i = 0; i < offsets.length; i++) {
    const cand = offsetLatLng(fromLat, fromLng, stepM, normDeg(baseBear + offsets[i]));
    if (!checkBuilding || !isMobPosBlockedByBuilding(cand.lat, cand.lng, MOB_BUILDING_CLEAR_M)) {
      return cand;
    }
  }
  if (checkBuilding) {
    return ensureOutdoorMobSpawnPos(fromLat, fromLng, fromLat, fromLng, 75);
  }
  return offsetLatLng(fromLat, fromLng, stepM, normDeg(baseBear + 90));
}

function stepMobAntiStuckAndFloorClimb(state, now, dt) {
  const mobs = Array.isArray(state?.dungeonEnemies) ? state.dungeonEnemies : [];
  if (mobs.length === 0) {
    state.pveOffFloorSince = 0;
    return;
  }

  const pLat = state.lat;
  const pLng = state.lng;
  const isIndoor = state.aiMode === "indoor";
  const maxF = Math.max(1, Math.round(Number(state.maxFloor || 1)));
  const minB = Math.max(0, Math.round(Number(state.minBasement || 0)));
  const pFloor = isIndoor ? clampFloorToBounds(state.floor || 1, maxF, minB) : 1;
  const portals = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
  const stairPortal = portals.find((p) => p && p.kind === "stairs") || portals[0] || null;
  const alive = [];
  let hasSameFloorAlive = false;

  for (let i = 0; i < mobs.length; i++) {
    const m = mobs[i];
    if (!m || m.hp <= 0) continue;
    alive.push(m);

    if (m.isNest) {
      hasSameFloorAlive = true;
      continue;
    }

    if (isIndoor) {
      m.floor = clampFloorToBounds(m.floor ?? pFloor, maxF, minB);
    } else {
      m.floor = 1;
    }

    const mLat = m.dispLat ?? m.lat;
    const mLng = m.dispLng ?? m.lng;
    const distToPlayer = distMeters(pLat, pLng, mLat, mLng);

    if (m._prevNextAttackAt && m.nextAttackAt > m._prevNextAttackAt + 200) {
      m._meleeRecoverUntil = now + 700;
    }
    m._prevNextAttackAt = m.nextAttackAt || 0;

    if (isIndoor && m.floor !== pFloor) {
      if (!m._climbStartAt) m._climbStartAt = now;
      const dir = pFloor > m.floor ? 1 : -1;
      const climbDelayMs = m.isZombie ? 5500 : 7500;
      const targetBear = stairPortal && typeof stairPortal.headingDeg === "number"
        ? stairPortal.headingDeg
        : bearingDeg(mLat, mLng, pLat, pLng);

      const elapsedClimb = now - m._climbStartAt;
      if (elapsedClimb >= Math.max(1500, climbDelayMs - 3000) || (m._failsafePullAt && now < m._failsafePullAt)) {
        m.floorTransitionDir = dir > 0 ? "up" : "down";
        m.floorTransitionUntil = now + 2600;
      }

      const stepPos = offsetLatLng(mLat, mLng, Math.max(0.8, (m.speedMps || 2.1) * 0.72) * dt, targetBear);
      m.lat = stepPos.lat; m.lng = stepPos.lng;
      m.dispLat = stepPos.lat; m.dispLng = stepPos.lng;

      const failsafeReady = Boolean(m._failsafePullAt && now >= m._failsafePullAt);
      if (failsafeReady || elapsedClimb >= climbDelayMs || distToPlayer <= 8.5) {
        let nextF = failsafeReady ? pFloor : (m.floor + dir);
        if (nextF === 0) nextF = dir > 0 ? 1 : -1;
        m.floor = clampFloorToBounds(nextF, maxF, minB);
        m._climbStartAt = now;
        m._failsafePullAt = 0;

        if (m.floor === pFloor) {
          m.floorTransitionDir = dir > 0 ? "up" : "down";
          m.floorTransitionUntil = now + 2200;
          if (stairPortal && typeof stairPortal.headingDeg === "number") {
            const entryPos = offsetLatLng(pLat, pLng, 7.5 + Math.random() * 4, stairPortal.headingDeg);
            m.lat = entryPos.lat; m.lng = entryPos.lng;
            m.dispLat = entryPos.lat; m.dispLng = entryPos.lng;
          }
        }
      }
      continue;
    }

    hasSameFloorAlive = true;
    m._failsafePullAt = 0;
    if (m.floorTransitionUntil && now >= m.floorTransitionUntil) {
      m.floorTransitionDir = "";
      m.floorTransitionUntil = 0;
    }

    const isMeleeType = Boolean(m.isZombie || m.kind === "rusher" || m.kind === "berserker" || m.kind === "wardog" || m.kind === "bomber");
    if (isMeleeType && m.kind !== "z_spitter") {
      if (m._flankSlotAngle == null) {
        m._flankSlotAngle = ((i % 7) - 3) * 26;
      }
      if (now < (m._meleeRecoverUntil || 0) && m._lastStableLat != null) {
        m.lat = m._lastStableLat; m.lng = m._lastStableLng;
        m.dispLat = m._lastStableLat; m.dispLng = m._lastStableLng;
      }
      m._lastStableLat = m.lat;
      m._lastStableLng = m.lng;
    }

    const checkBldg = !isIndoor && !m.isFlying;
    if (checkBldg && isMobPosBlockedByBuilding(m.lat, m.lng, 0.95)) {
      const safe = ensureOutdoorMobSpawnPos(m.lat, m.lng, pLat, pLng, 85);
      m.lat = safe.lat; m.lng = safe.lng;
      m.dispLat = safe.lat; m.dispLng = safe.lng;
      m._stuckStreak = 0;
    }

    // 脫困保底機制：3.5 秒幾乎無位移且處於射程外（卡牆／卡建築死角）→ 先繞牆，連續兩次卡死則重定位至最近合法戶外道路防卡關
    const needAdvanceDist = Math.max(6.5, (m.range || 14) * 0.85);
    if (!m._stuckCheckAt) {
      m._stuckCheckAt = now;
      m._stuckRefLat = m.lat;
      m._stuckRefLng = m.lng;
      m._stuckStreak = 0;
    } else if (now - m._stuckCheckAt >= 3500) {
      const movedM = distMeters(m._stuckRefLat, m._stuckRefLng, m.lat, m.lng);
      if (movedM < 0.45 && distToPlayer > needAdvanceDist && now >= (m._meleeRecoverUntil || 0)) {
        m._stuckStreak = (m._stuckStreak || 0) + 1;
        const toPlayer = bearingDeg(m.lat, m.lng, pLat, pLng);
        const sideSign = (m._unstuckFlip = -(m._unstuckFlip || 1));
        let escaped;
        if (checkBldg && m._stuckStreak >= 2) {
          const roadPt = snapToNearestRoadOutsideBuildings(m.lat, m.lng, 85);
          escaped = (roadPt && Number.isFinite(roadPt.lat) && !isMobPosBlockedByBuilding(roadPt.lat, roadPt.lng, 1.1))
            ? roadPt
            : ensureOutdoorMobSpawnPos(
                offsetLatLng(m.lat, m.lng, 6.0, normDeg(toPlayer + sideSign * 65)).lat,
                offsetLatLng(m.lat, m.lng, 6.0, normDeg(toPlayer + sideSign * 65)).lng,
                pLat, pLng, 85
              );
          m._stuckStreak = 0;
        } else {
          escaped = checkBldg
            ? findClearSlidePos(m.lat, m.lng, normDeg(toPlayer + sideSign * 45), 2.8, true)
            : offsetLatLng(m.lat, m.lng, 2.0, normDeg(toPlayer + sideSign * 52));
        }
        m.lat = escaped.lat; m.lng = escaped.lng;
        m.dispLat = escaped.lat; m.dispLng = escaped.lng;
      } else {
        m._stuckStreak = 0;
      }
      m._stuckCheckAt = now;
      m._stuckRefLat = m.lat;
      m._stuckRefLng = m.lng;
    }
  }

  if (isIndoor && alive.length > 0 && !hasSameFloorAlive) {
    if (!state.pveOffFloorSince) {
      state.pveOffFloorSince = now;
    } else if (now - state.pveOffFloorSince >= PVE_OFF_FLOOR_FAILSAFE_MS) {
      let triggered = false;
      alive.forEach((m) => {
        if (!m.isNest && !m._failsafePullAt) {
          m._failsafePullAt = now + 3000;
          m.floorTransitionDir = pFloor > m.floor ? "up" : "down";
          m.floorTransitionUntil = now + 3600;
          triggered = true;
        }
      });
      if (triggered) {
        ctx.showToast?.("偵測到敵軍位於其他樓層，正循樓梯向你所在樓層推進", 2400);
      }
    }
  } else {
    state.pveOffFloorSince = 0;
  }

  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i], b = alive[j];
      if (a.isNest || b.isNest) continue;
      if ((a.floor || 1) !== (b.floor || 1)) continue;
      const d = distMeters(a.lat, a.lng, b.lat, b.lng);
      if (d > 0.01 && d < 1.35) {
        const pushBear = bearingDeg(a.lat, a.lng, b.lat, b.lng);
        const pushDist = (1.35 - d) * 0.45;
        const nextB = offsetLatLng(b.lat, b.lng, pushDist, pushBear);
        const nextA = offsetLatLng(a.lat, a.lng, pushDist, normDeg(pushBear + 180));
        b.lat = nextB.lat; b.lng = nextB.lng; b.dispLat = nextB.lat; b.dispLng = nextB.lng;
        a.lat = nextA.lat; a.lng = nextA.lng; a.dispLat = nextA.lat; a.dispLng = nextA.lng;
      }
    }
  }
}

export function getExtractionCycleInfo(now = ctx.now(), siteId = "") {
  const localMs = now + TZ_OFFSET_MS;
  const sid = typeof siteId === "object" ? String(siteId?.id || "") : String(siteId || "");
  const phaseOffsetMs = sid ? (hashSiteSeed(`ext_phase_${sid}`, 0) % 12) * 30 * 60 * 1000 : 0;
  const posInCycle = (((localMs + phaseOffsetMs) % EXTRACTION_CYCLE_MS) + EXTRACTION_CYCLE_MS) % EXTRACTION_CYCLE_MS;
  const isHard = posInCycle >= EXTRACTION_NORMAL_MS;
  const remainMs = isHard ? (EXTRACTION_CYCLE_MS - posInCycle) : (EXTRACTION_NORMAL_MS - posInCycle);
  const remainMin = Math.max(1, Math.ceil(remainMs / 60000));
  const nextLabel = isHard ? "普通 (T1~T4)" : "困難 (T5~T7)";
  return {
    difficulty: isHard ? "hard" : "normal",
    isHard,
    label: isHard ? "困難 (T5~T7)" : "普通 (T1~T4)",
    nextLabel,
    remainMs,
    remainMin,
    warnText: remainMin <= 15 ? `即將在 ${remainMin} 分後更換為${nextLabel}` : "",
  };
}

export function initDungeon(options) {
  ctx = { ...ctx, ...options };
  initRoadEvents({
    getCtx: () => ctx,
    clampFloorToBounds,
    assignIndoorMobFloors,
    getExtractionCycleInfo,
    isInTestDungeon,
    recordDungeonEarnedValue,
  });
  loadOsmCache();
  applyFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES);
  document.getElementById("btn-context-action")?.addEventListener("click", triggerContextAction);
  document.getElementById("btn-npc-close")?.addEventListener("click", closeNPCDialog);
}

export async function refreshNearbyParkSites(lat, lng, force = false) {
  const res = await refreshOsmSitesRaw(lat, lng, force, () => ctx.onSitesUpdated?.());
  refreshFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES, lat, lng, () => ctx.onSitesUpdated?.()).catch(() => {});
  return res;
}

export async function refreshViewportPolygons(centerLat, centerLng) {
  return refreshPolygonsForViewport(centerLat, centerLng, OPEN_ZOMBIE_CLEAR_SITES, () => ctx.onSitesUpdated?.());
}

export function getDungeonStats() {
  return {
    osmCount: getOsmSites().length,
    osmStatus: getOsmStatus(),
    hasAirdrop: Boolean(activeAirdrop),
    testEnabled: Boolean(testSite),
    testVariantId,
    nextRotationMs: getNextRotationMs(ctx.now()),
    v9Vehicles: v9Scene.vehicles.filter((v) => v.hp > 0).length,
    v9Npcs: v9Scene.npcs.length,
    v9Crates: v9Scene.crates.filter((c) => !c.opened).length,
    militaryZonesCount: getMilitaryZonesCount(),
  };
}

export function getTestSiteVariant() { return testVariantId; }

export function setTestSiteVariant(variantId) {
  if (!DUNGEON_VARIANTS.some((v) => v.id === variantId)) return;
  testVariantId = variantId;
  try { localStorage.setItem(TEST_VARIANT_KEY, variantId); } catch (_) {}
  if (testSite) {
    testSite.forcedVariantId = variantId;
    testSite.radiusM = variantId === "extraction_park" ? EXTRACTION_PARK_RADIUS_M : SITE_TRIGGER_M;
  }
}

export function setTestSiteEnabled(enabled, lat, lng, heading = 0) {
  if (enabled) {
    const pos = offsetLatLng(lat, lng, 3, heading);
    testSite = {
      id: TEST_SITE_ID, name: "室內測試據點", category: "測試場地（無獎勵）",
      lat: pos.lat, lng: pos.lng, isTest: true, forcedVariantId: testVariantId,
      radiusM: testVariantId === "extraction_park" ? EXTRACTION_PARK_RADIUS_M : SITE_TRIGGER_M,
    };
  } else {
    testSite = null;
    const st = ctx.getState?.();
    if (st?.inDungeon && st.dungeon?.site?.id === TEST_SITE_ID) {
      st.inDungeon = false; st.dungeon = null; st.dungeonEnemies = [];
    }
  }
}

export function clearTestSiteCooldown() { try { localStorage.removeItem(TEST_COOLDOWN_KEY); } catch (_) {} }
function readTestCooldown() { try { return Number(localStorage.getItem(TEST_COOLDOWN_KEY) || 0); } catch (_) { return 0; } }
function writeTestCooldown(ts) { try { localStorage.setItem(TEST_COOLDOWN_KEY, String(ts)); } catch (_) {} }

export function spawnAirdropNow(lat, lng, force = false) {
  const now = ctx.now();
  const roadPt = pickRoadsidePoint(lat, lng, 35, 95, null, { requireRoad: !force });
  if (!roadPt || (!force && isNearMilitaryZone(roadPt.lat, roadPt.lng))) {
    nextAirdropAtMs = now + 25 * 1000;
    return false;
  }
  const distM = distMeters(lat, lng, roadPt.lat, roadPt.lng);
  const isHard = Math.random() < 0.45;
  activeAirdrop = {
    id: "airdrop_active", name: isHard ? "高價值空投·困難" : "高價值空投·普通",
    category: "街道隨機空投", lat: roadPt.lat, lng: roadPt.lng,
    isAirdrop: true, difficulty: isHard ? "hard" : "normal", expiresAt: now + AIRDROP_DURATION_MS,
  };
  nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
  ctx.onSitesUpdated?.();
  ctx.showToast(
    isHard
      ? `[緊急空投] 困難紅箱已降落於路邊 ${Math.round(distM)}m`
      : `[空投] 高價值空投已降落於路邊 ${Math.round(distM)}m，請開啟地圖查看`,
    2800
  );
  return true;
}

export function removeActiveAirdrop() { activeAirdrop = null; ctx.onSitesUpdated?.(); }

export function stepAirdropSpawner(lat, lng, inDungeon, now = ctx.now()) {
  if (activeAirdrop && now >= activeAirdrop.expiresAt) { activeAirdrop = null; ctx.onSitesUpdated?.(); }
  const st = ctx.getState?.();
  if (inDungeon || st?.customRoomId || activeAirdrop) return;
  if (!nextAirdropAtMs) {
    nextAirdropAtMs = now + AIRDROP_MIN_INTERVAL_MS + Math.random() * (AIRDROP_MAX_INTERVAL_MS - AIRDROP_MIN_INTERVAL_MS);
    return;
  }
  if (now >= nextAirdropAtMs) spawnAirdropNow(lat, lng, false);
}

function hashSiteSeed(siteId, slotIdx) {
  const str = `${siteId}_${slotIdx}`; let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function getDailyRotationInfo(now = ctx.now()) {
  const localMs = now + TZ_OFFSET_MS;
  const dayIdx = Math.floor(localMs / 86400000);
  const dailyOffsetMs = (hashSiteSeed("daily_rot_shift", dayIdx) % 24) * 10 * 60 * 1000;
  const shifted = Math.max(0, localMs - dailyOffsetMs);
  const slotIdx = Math.floor(shifted / ROTATION_MS);
  const remainMs = ROTATION_MS - (shifted % ROTATION_MS);
  return { dayIdx, slotIdx, remainMs };
}

export function getAllDungeonSites(now = ctx.now()) {
  const osm = getOsmSites();
  const base = osm.length > 0 ? osm : FALLBACK_PARKS;
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const largeOnes = base.filter((s) => s.isLargePark);
  const smallOnes = base.filter((s) => !s.isLargePark);

  let activeSmalls = smallOnes.filter((s) => (hashSiteSeed(`${s.id}_open_${dayIdx}`, slotIdx) % 100) < 65);
  if (smallOnes.length > 0 && activeSmalls.length === 0) {
    const sorted = smallOnes.slice().sort((a, b) => hashSiteSeed(`${a.id}_fb_${dayIdx}`, slotIdx) - hashSiteSeed(`${b.id}_fb_${dayIdx}`, slotIdx));
    activeSmalls = sorted.slice(0, Math.min(2, sorted.length));
  }

  applyFixedZombiePolygons(OPEN_ZOMBIE_CLEAR_SITES);
  const list = [...largeOnes, ...activeSmalls, ...OPEN_ZOMBIE_CLEAR_SITES];
  const st = ctx.getState?.();
  const rz = getCurrentRandomZombieZone(st, now);
  if (rz) list.push(rz);
  if (activeAirdrop) list.push(activeAirdrop);
  if (testSite) list.push(testSite);
  return list;
}

export function getSiteById(id) { return getAllDungeonSites().find((s) => s.id === id) || null; }
export function getNextRotationMs(now = ctx.now()) { return getDailyRotationInfo(now).remainMs; }

export function getSiteVariant(site, now = ctx.now()) {
  if (site?.isRandomZombieZone) {
    return DUNGEON_VARIANTS.find((v) => v.id === "random_zombie_coop") || DUNGEON_VARIANTS[DUNGEON_VARIANTS.length - 1];
  }
  if (site?.isZombieClearSite) {
    return DUNGEON_VARIANTS.find((v) => v.id === "zombie_horde") || DUNGEON_VARIANTS[DUNGEON_VARIANTS.length - 2];
  }
  if (site?.isAirdrop) {
    const diff = site.difficulty === "hard" ? "hard" : "normal";
    return DUNGEON_VARIANTS.find((v) => v.id === `airdrop_${diff}`) || DUNGEON_VARIANTS[5];
  }
  if (site?.isTest && site.forcedVariantId) {
    const found = DUNGEON_VARIANTS.find((v) => v.id === site.forcedVariantId);
    if (found) {
      if (found.modeId === "extraction") {
        const cyc = getExtractionCycleInfo(now, site.id);
        return { ...found, difficulty: cyc.difficulty, label: `大型公園突圍·${cyc.isHard ? "困難" : "普通"}` };
      }
      return found;
    }
  }
  if (site?.isLargePark) {
    const base = DUNGEON_VARIANTS.find((v) => v.id === "extraction_park") || DUNGEON_VARIANTS[7];
    const cyc = getExtractionCycleInfo(now, site.id);
    return {
      ...base,
      difficulty: cyc.difficulty,
      label: cyc.isHard ? "大型公園突圍·困難 (T5~T7)" : "大型公園突圍·普通 (T1~T4)",
      shortTag: cyc.isHard ? "突圍·困" : "突圍·普",
      color: cyc.isHard ? "#f97316" : "#10b981",
    };
  }
  const { dayIdx, slotIdx } = getDailyRotationInfo(now);
  const roll = hashSiteSeed(`${site?.id || "site"}_var_${dayIdx}`, slotIdx) % 100;
  let vid = "tower_normal";
  if (roll < 32) vid = "tower_normal";
  else if (roll < 60) vid = "boss_normal";
  else if (roll < 76) vid = "tower_hard";
  else if (roll < 90) vid = "boss_hard";
  else vid = "boss_hell";
  return DUNGEON_VARIANTS.find((v) => v.id === vid) || DUNGEON_VARIANTS[0];
}

export function getRequiredKeyMeta(difficulty, modeId = "") {
  const isHigh = difficulty === "hell" || modeId === "extraction" || modeId === "zombie";
  if (isHigh) {
    return { keyId: "hellKey", name: "高階鑰匙", icon: "px:hell_key", price: 400, cdHours: 4, failMin: 30 };
  }
  return { keyId: "dungeonKey", name: "初階鑰匙", icon: "px:key", price: 150, cdHours: 4, failMin: 30 };
}

export function getCooldownMs() { return SLOT_COOLDOWN_MS; }
export function getFailCooldownMs() { return FAIL_COOLDOWN_MS; }
function makeSafeDocId(siteId) { return String(siteId || "site").replace(/[^a-zA-Z0-9_-]/g, "_"); }

const DUNGEON_TTL_MS = 24 * 60 * 60 * 1000;
const ZOMBIE_ZONE_BATCH_MS = 4000;
const ZOMBIE_ZONE_FLUSH_KILLS = 20;
const HOST_SLOT_BATCH_MS = 4000;

const pendingZombieZones = new Map();
const zombieZoneCloudKills = new Map();
let pendingHostSlot = null;

function makeDungeonExpireAt(fb, ttlMs = DUNGEON_TTL_MS) {
  if (!fb) return null;
  if (typeof fb.makeExpireAt === "function") return fb.makeExpireAt(ttlMs);
  if (fb.Timestamp && typeof fb.Timestamp.fromMillis === "function") {
    return fb.Timestamp.fromMillis(ctx.now() + ttlMs);
  }
  return null;
}

function isDungeonMultiplayerActive(playerState) {
  const st = playerState || ctx.getState?.();
  if (!st) return false;
  if (st.partyKey) return true;
  if (st.enemies && st.enemies.size > 0) return true;
  if (Number(st.dungeon?.teamCount || 1) > 1) return true;
  return false;
}

export async function flushPendingZombieZones(targetSiteId = null) {
  const entries = targetSiteId
    ? (pendingZombieZones.has(targetSiteId) ? [[targetSiteId, pendingZombieZones.get(targetSiteId)]] : [])
    : Array.from(pendingZombieZones.entries());
  for (const [siteId, entry] of entries) {
    if (!entry) continue;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    pendingZombieZones.delete(siteId);
    const { db, fb, docId, payload } = entry;
    if (!db || !fb?.doc || !fb?.setDoc || !payload) continue;
    const expireAt = makeDungeonExpireAt(fb, DUNGEON_TTL_MS);
    const writePayload = expireAt ? { ...payload, expireAt } : { ...payload };
    try {
      await fb.setDoc(fb.doc(db, "zombie_zones", docId), writePayload, { merge: true });
      zombieZoneCloudKills.set(siteId, Math.max(Number(zombieZoneCloudKills.get(siteId) || 0), Number(payload.totalKills || 0)));
    } catch (_) {}
  }
}

export function attachDungeonSlotListener(db, fb) {
  detachDungeonSlotListener();
  if (!db || !fb?.collection || !fb?.onSnapshot) return;
  const cutoff24h = ctx.now() - DUNGEON_TTL_MS;
  const buildRecentQuery = (colName) => {
    const colRef = fb.collection(db, colName);
    if (fb.query && fb.where && fb.limit) {
      return fb.query(colRef, fb.where("updatedAt", ">=", cutoff24h), fb.limit(50));
    }
    if (fb.query && fb.limit) {
      return fb.query(colRef, fb.limit(50));
    }
    return colRef;
  };
  try {
    slotUnsub = fb.onSnapshot(buildRecentQuery("dungeon_slots"), (snap) => {
      const now = ctx.now();
      snap.docChanges().forEach((chg) => {
        const docId = chg.doc.id;
        if (chg.type === "removed") { slotDocsMap.delete(docId); ctx.onSitesUpdated?.(); return; }
        const data = chg.doc.data() || {};
        const siteId = data.siteId || docId;
        slotDocsMap.set(siteId, data);
        ctx.onSitesUpdated?.();
        if (data.status === "active" && data.expiresAt && now < data.expiresAt) ctx.onSlotUpdated?.(siteId, data);
      });
    }, () => {});
  } catch (_) {}

  try {
    zombieZoneUnsub = fb.onSnapshot(buildRecentQuery("zombie_zones"), (snap) => {
      snap.docChanges().forEach((chg) => {
        const docId = chg.doc.id;
        if (chg.type === "removed") {
          zombieZoneDocsMap.delete(docId);
          zombieZoneCloudKills.delete(docId);
          ctx.onSitesUpdated?.();
          return;
        }
        const data = chg.doc.data() || {};
        const zId = data.zoneId || docId;
        zombieZoneDocsMap.set(zId, data);
        zombieZoneCloudKills.set(zId, Math.max(0, Number(data.totalKills || 0)));

        const st = ctx.getState?.();
        if (st?.inDungeon && st.dungeon?.site?.id === zId) {
          st.dungeon.sharedKills = Math.max(Number(st.dungeon.sharedKills || 0), Number(data.totalKills || 0));
          st.dungeon.sharedScore = Math.max(Number(st.dungeon.sharedScore || 0), Number(data.totalScore || 0));
          if (st.dungeon.modeId === "zombie" && typeof data.nestHp === "number") {
            const nest = (st.dungeonEnemies || []).find((m) => m && m.isNest);
            if (nest && data.nestHp < nest.hp) nest.hp = Math.max(0, Math.round(data.nestHp));
          }
        }
        ctx.onSitesUpdated?.();
      });
    }, () => {});
  } catch (_) {}
}

export function detachDungeonSlotListener() {
  if (slotUnsub) { try { slotUnsub(); } catch (_) {} slotUnsub = null; }
  if (zombieZoneUnsub) { try { zombieZoneUnsub(); } catch (_) {} zombieZoneUnsub = null; }
  if (slotSyncTimer) { clearTimeout(slotSyncTimer); slotSyncTimer = null; }
  pendingHostSlot = null;
  pendingZombieZones.forEach((entry) => {
    if (entry?.timer) clearTimeout(entry.timer);
  });
  pendingZombieZones.clear();
  zombieZoneCloudKills.clear();
  slotDocsMap.clear();
  zombieZoneDocsMap.clear();
}

function getRawSlot(site, now = ctx.now()) {
  if (!site || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return null;
  if (site.isTest) {
    const cdUntil = readTestCooldown();
    return cdUntil > now ? { status: "cooldown", cooldownUntil: cdUntil } : null;
  }
  const slot = slotDocsMap.get(site.id) || slotDocsMap.get(makeSafeDocId(site.id)) || null;
  if (!slot) return null;
  if (slot.status === "active" && slot.expiresAt && now >= slot.expiresAt) return null;
  if (slot.status === "cooldown" && slot.cooldownUntil && now >= slot.cooldownUntil) return null;
  return slot;
}

export function getSiteStatus(site, playerState, now = ctx.now()) {
  if (site?.isRandomZombieZone) {
    const cloud = getZombieZoneDoc(site.id);
    const cleared = Boolean(cloud?.status === "cleared" || (cloud?.totalKills || 0) >= (site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL));
    const pLeft = getPersonalDungeonCooldownLeft(playerState, "random_zombie", now);
    if (cleared) {
      return { status: "cleared", isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: 0, slot: cloud };
    }
    if (pLeft > 0) {
      return { status: "cooldown", isPersonalCd: true, isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: pLeft, slot: cloud };
    }
    return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: Math.max(0, (site.expiresAt || 0) - now), cooldownLeftMs: 0, slot: cloud };
  }
  if (site?.isLargePark || site?.isZombieClearSite) {
    const cdKey = site.isLargePark ? "extraction" : "zombie";
    const pLeft = getPersonalDungeonCooldownLeft(playerState, cdKey, now);
    if (pLeft > 0) {
      return { status: "cooldown", isPersonalCd: true, isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: pLeft, slot: null };
    }
    return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot: null };
  }
  const slot = getRawSlot(site, now);
  if (!slot) return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot: null };
  if (slot.status === "active") {
    const isMine = slot.ownerUid === playerState?.uid;
    return { status: "active", isMine, ownerLabel: isMine ? "你的隊伍" : (slot.ownerName || "其他玩家"), expiresLeftMs: Math.max(0, (slot.expiresAt || 0) - now), cooldownLeftMs: 0, slot };
  }
  if (slot.status === "cooldown") {
    const cdLeft = Math.max(0, (slot.cooldownUntil || 0) - now);
    if (cdLeft > 0) return { status: "cooldown", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: cdLeft, slot };
  }
  return { status: "idle", isMine: false, ownerLabel: "", expiresLeftMs: 0, cooldownLeftMs: 0, slot };
}

export function canJoinActiveSlot(site, playerState, now = ctx.now()) {
  if (!site || site.isTest || site.isAirdrop || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return { ok: false, hasTeamSlot: false };
  const slot = getRawSlot(site, now);
  if (!slot || slot.status !== "active" || !slot.ownerUid || slot.ownerUid === playerState?.uid) return { ok: false, hasTeamSlot: false };
  if (!playerState?.partyKey || !slot.partyKey || slot.partyKey !== playerState.partyKey) return { ok: false, hasTeamSlot: false };
  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  const maxJoinD = Math.max(SITE_TRIGGER_M, site.radiusM || SITE_TRIGGER_M);
  if (dist > maxJoinD) return { ok: true, hasTeamSlot: true, slot, error: `需走近至 ${maxJoinD}m 內才可加入共鬥（目前 ${Math.round(dist)}m）` };
  return { ok: true, hasTeamSlot: true, slot };
}

// ── 喪屍據點（固定重度感染 PvPvE / 12H 輕度感染合作 PvE）雲端進度 4s 批次防抖同步與結算 ──
export async function syncZombieZoneProgress(db, fb, site, playerState, patch = {}) {
  if (!site?.id) return;
  const now = ctx.now();
  const isRandom = Boolean(site.isRandomZombieZone);
  const zoneType = isRandom ? "random_zombie" : "fixed_zombie";
  const docId = makeSafeDocId(site.id);
  const prev = getZombieZoneDoc(site.id) || {};

  const totalKills = Math.max(0, Math.round(Number(patch.totalKills ?? prev.totalKills ?? 0)));
  const totalScore = Math.max(0, Math.round(Number(patch.totalScore ?? prev.totalScore ?? 0)));
  const nestHp = Math.max(0, Math.round(Number(patch.nestHp ?? prev.nestHp ?? (isRandom ? 0 : 2200))));
  const status = patch.status || prev.status || "active";
  const nestPhase = patch.nestPhase || prev.nestPhase || "dormant";

  const contributors = { ...(prev.contributors || {}) };
  if (playerState?.uid && patch.myScore != null) {
    contributors[playerState.uid] = Math.max(
      Number(contributors[playerState.uid] || 0),
      Math.round(Number(patch.myScore || 0))
    );
  }

  const payload = {
    zoneId: site.id,
    zoneType,
    status,
    totalKills,
    totalScore,
    nestHp,
    nestPhase,
    contributors,
    windowKey: site.windowKey || "",
    expiresAt: Number(site.expiresAt || 0),
    updatedAt: now,
  };
  zombieZoneDocsMap.set(site.id, payload);

  // 測試據點、離線、或未登入雲端：100% 本機處理，0 寫入
  if (!db || !fb?.doc || !fb?.setDoc || site.isTest || playerState?.devTestMode) return;

  const isMultiplayer = isDungeonMultiplayerActive(playerState);
  const isCleared = status === "cleared";
  const cloudKills = Number(zombieZoneCloudKills.get(site.id) ?? prev.totalKills ?? 0);
  const killsDelta = Math.max(0, totalKills - cloudKills);

  // 單人模式且尚未通關：1~39 殺全數於本機累加（0 寫入）；達 40 殺以上才批次寫入一次，避免 2500 殺通關一次寫爆 rules +50 上限
  if (!isMultiplayer && !isCleared && !patch.immediate && killsDelta < 40) {
    const existing = pendingZombieZones.get(site.id);
    if (existing?.timer) clearTimeout(existing.timer);
    pendingZombieZones.set(site.id, { db, fb, docId, payload, timer: null });
    return;
  }

  // 多人模式、單人滿 40 殺批次、或通關結算：立即寫入（通關 / 單批累積 >= 20 殺 / immediate），其餘採 4 秒防抖批次寫入
  const existing = pendingZombieZones.get(site.id);
  if (existing?.timer) {
    clearTimeout(existing.timer);
    existing.timer = null;
  }
  const entry = { db, fb, docId, payload, timer: null };
  pendingZombieZones.set(site.id, entry);

  if (isCleared || patch.immediate || killsDelta >= ZOMBIE_ZONE_FLUSH_KILLS) {
    await flushPendingZombieZones(site.id);
    return;
  }

  entry.timer = setTimeout(() => {
    flushPendingZombieZones(site.id);
  }, ZOMBIE_ZONE_BATCH_MS);
}

export function recordZombieZoneKill(db, fb, playerState, mob) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon || !mob) return;
  const dg = st.dungeon;
  if (dg.modeId !== "zombie" && dg.modeId !== "random_zombie") return;

  const site = dg.site;
  const addScore = calcZombieContributionScore(mob);
  dg.myContribScore = Number(dg.myContribScore || 0) + addScore;
  dg.sharedKills = Number(dg.sharedKills || 0) + 1;
  dg.sharedScore = Number(dg.sharedScore || 0) + addScore;

  const isRandom = dg.modeId === "random_zombie";
  const clearGoal = Number(site?.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const reachedGoal = isRandom && dg.sharedKills >= clearGoal;
  const nest = !isRandom ? (st.dungeonEnemies || []).find((m) => m && m.isNest) : null;
  const nestPhase = nest ? resolveNestPhase(nest, dg.sharedKills, nest.unlockKills).id : (dg.nestPhase || "dormant");

  syncZombieZoneProgress(db, fb, site, st, {
    totalKills: dg.sharedKills,
    totalScore: dg.sharedScore,
    nestHp: nest ? Math.max(0, Math.round(nest.hp)) : 0,
    nestPhase,
    status: reachedGoal ? "cleared" : "active",
    myScore: dg.myContribScore,
  });

  if (reachedGoal && !dg.coopSettled) {
    settleRandomZombieZoneClear(st, dg);
  }
}

export function recordFixedNestHit(db, fb, playerState, nestMob, dmgDealt) {
  const st = playerState || ctx.getState?.();
  if (!st || !st.inDungeon || !st.dungeon || !nestMob || !nestMob.isNest) return;
  const dg = st.dungeon;
  if (dg.modeId !== "zombie") return;

  const dmg = Math.max(0, Math.round(Number(dmgDealt || 0)));
  if (dmg <= 0) return;
  dg.myNestDmg = Number(dg.myNestDmg || 0) + dmg;
  dg.myContribScore = Number(dg.myContribScore || 0) + Math.max(1, Math.round(dmg * 0.2));
  dg.sharedScore = Number(dg.sharedScore || 0) + Math.max(1, Math.round(dmg * 0.2));

  const ph = resolveNestPhase(nestMob, dg.sharedKills || 0, nestMob.unlockKills || FIXED_NEST_UNLOCK_KILLS);
  const dead = nestMob.hp <= 0;

  syncZombieZoneProgress(db, fb, dg.site, st, {
    totalKills: dg.sharedKills || 0,
    totalScore: dg.sharedScore || 0,
    nestHp: Math.max(0, Math.round(nestMob.hp)),
    nestPhase: ph.id,
    status: dead ? "cleared" : "active",
    myScore: dg.myContribScore,
  });

  if (dead && !dg.nestSettled) {
    settleFixedZombieNestClear(st, dg, nestMob);
  }
}

function settleFixedZombieNestClear(st, dg, nestMob) {
  if (!st || !dg || dg.nestSettled) return;
  dg.nestSettled = true;

  const myDmg = Number(dg.myNestDmg || 0);
  const myScore = Number(dg.myContribScore || 0);
  const totalScore = Math.max(myScore, Number(dg.sharedScore || 0));
  const medalNestBonus = 1 + Math.max(0, Number(st.medalPerks?.nestBonus || 0));

  if (!dg.site?.isTest && !st.devTestMode && (myDmg > 0 || myScore > 0) && st.hp > 0) {
    const rw = calcCoopClearReward(myScore || myDmg, totalScore || Math.max(1, nestMob?.maxHp || 2200), { coins: 320, pts: 45 });
    const finalCoins = Math.round(rw.coins * medalNestBonus);
    const finalPts = Math.round(rw.pts * medalNestBonus);
    ensureCraftBags(st);
    st.coins = (st.coins || 0) + finalCoins;
    st.points = (st.points || 0) + finalPts;
    addPlatformRankStats(st, finalPts, 0);
    const parts = grantRandomCraftParts(st, rw.partsCount, 5, 2);
    recordDungeonEarnedValue(st, finalCoins, 0);
    ctx.captureAcLedger?.();
    ctx.playTone?.("loot");
    ctx.showToast?.(
      `喪屍母巢已擊破！傷害貢獻 ${Math.round(rw.ratio * 100)}% 保底：+${finalCoins}幣 / +${finalPts}分 / ${parts.slice(0, 2).join(" ")}`,
      3800
    );
  } else {
    ctx.playTone?.("explosion");
    ctx.showToast?.("喪屍母巢已擊破！現場掉落高階實體戰利品箱（可 PvP 爭奪）", 3200);
  }

  const dropLat = nestMob?.lat ?? dg.site?.lat ?? st.lat;
  const dropLng = nestMob?.lng ?? dg.site?.lng ?? st.lng;
  spawnLootCrate(dropLat, dropLng, 5, "母巢高階戰利品箱（PvP 爭奪）", { isNestLoot: true });

  dg.nextNestRespawnAt = ctx.now() + 12000;
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function settleRandomZombieZoneClear(st, dg) {
  if (!st || !dg || dg.coopSettled) return;
  dg.coopSettled = true;

  const myScore = Number(dg.myContribScore || 0);
  const totalScore = Math.max(myScore, Number(dg.sharedScore || 0));
  const medalRzBonus = 1 + Math.max(0, Number(st.medalPerks?.randomZombieBonus || 0));

  if (!st.devTestMode && myScore > 0) {
    const rw = calcCoopClearReward(myScore, totalScore, { coins: 420, pts: 60 });
    const finalCoins = Math.round(rw.coins * medalRzBonus);
    const finalPts = Math.round(rw.pts * medalRzBonus);
    ensureCraftBags(st);
    st.coins = (st.coins || 0) + finalCoins;
    st.points = (st.points || 0) + finalPts;
    addPlatformRankStats(st, finalPts, 0);
    const parts = grantRandomCraftParts(st, rw.partsCount, 5, 2);
    const tb = st.tierBlueprints || (st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 });
    if (rw.ratio >= 0.25) tb.t3 = Number(tb.t3 || 0) + 1;
    else tb.t2 = Number(tb.t2 || 0) + 1;
    recordDungeonEarnedValue(st, finalCoins, 0);
    ctx.captureAcLedger?.();
    ctx.onMissionProgress?.("random_zombie_clear", 1);
    ctx.playTone?.("loot");
    ctx.showToast?.(
      `12H 區域喪屍據點清剿完畢！貢獻度 ${Math.round(rw.ratio * 100)}%：+${finalCoins}幣 / +${finalPts}分 / ${parts.slice(0, 2).join(" ")}`,
      4200
    );
  } else {
    ctx.showToast?.("12H 區域喪屍據點已清剿完畢", 3000);
  }

  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  ctx.onRandomZombieAutoExit?.(true, "");
}

function stepFixedZombieNestMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "zombie") return;
  const dg = state.dungeon;
  const site = dg.site;
  if (!site) return;

  const nest = (state.dungeonEnemies || []).find((m) => m && m.isNest);
  if (nest && nest.hp <= 0 && !dg.nestSettled) {
    settleFixedZombieNestClear(state, dg, nest);
  }

  if (dg.nestSettled && dg.nextNestRespawnAt && now >= dg.nextNestRespawnAt) {
    dg.nestSettled = false;
    dg.nextNestRespawnAt = 0;
    dg.sharedKills = 0;
    dg.myNestDmg = 0;
    dg.wave = (dg.wave || 1) + 1;
    const activeFloor = state.aiMode === "indoor"
      ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
      : 1;
    const freshNest = createZombieNestMob(site.lat, site.lng, dg.teamCount || 1, activeFloor, now, site.unlockKills || FIXED_NEST_UNLOCK_KILLS);
    const spawnOpts = buildZombieSpawnOptions(state, site, site.lng, false, 24);
    const waveMobs = buildZombieWaveMobs(dg.wave, site.lat, site.lng, activeFloor, now, spawnOpts);
    waveMobs.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
    state.dungeonEnemies = assignIndoorMobFloors([freshNest, ...waveMobs], state, { preserveAssignedFloors: true });
    ctx.showToast?.(`新一輪喪屍母巢於「${site.name}」孵化中！累積擊殺解鎖護膜`, 2800);
    return;
  }

  const aliveNormal = (state.dungeonEnemies || []).filter((m) => m && m.hp > 0 && !m.isNest).length;
  if (!dg.nestSettled && aliveNormal <= 10) {
    if (!v9Scene.fixedZombieNextWaveAt) {
      v9Scene.fixedZombieNextWaveAt = now + (aliveNormal === 0 ? 1800 : 3500);
    } else if (now >= v9Scene.fixedZombieNextWaveAt) {
      v9Scene.fixedZombieNextWaveAt = 0;
      dg.wave = (dg.wave || 1) + 1;
      const activeFloor = state.aiMode === "indoor"
        ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
        : 1;
      const room = clamp(36 - aliveNormal, 14, 28);
      const spawnOpts = buildZombieSpawnOptions(state, site, site.lng, false, room);
      const nextWave = buildZombieWaveMobs(dg.wave, site.lat, site.lng, activeFloor, now, spawnOpts);
      nextWave.forEach((m) => { m.isZombieHordeMob = false; m.isFixedZombieMob = true; });
      assignIndoorMobFloors(nextWave, state, { preserveAssignedFloors: true });
      state.dungeonEnemies.push(...nextWave);
      ctx.showToast?.(`固定據點第 ${dg.wave} 波大規模護衛屍潮（+${nextWave.length} 隻）於據點各處湧現！`, 2200);
    }
  } else {
    v9Scene.fixedZombieNextWaveAt = 0;
  }
}

function stepRandomZombieCoopMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "random_zombie") return;
  const dg = state.dungeon;
  const site = dg.site;
  if (!site) return;

  if (site.expiresAt && now >= site.expiresAt) {
    if (!dg.coopSettled) {
      dg.coopSettled = true;
      ctx.onRandomZombieAutoExit?.(false, "本時段 12H 區域喪屍據點已逾時結束（未清剿完畢，無額外獎勵）");
    }
    return;
  }

  const cloud = getZombieZoneDoc(site.id);
  const clearGoal = Number(site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL);
  const totalKills = Math.max(Number(dg.sharedKills || 0), Number(cloud?.totalKills || 0));
  dg.sharedKills = totalKills;
  if ((cloud?.status === "cleared" || totalKills >= clearGoal) && !dg.coopSettled) {
    settleRandomZombieZoneClear(state, dg);
    return;
  }

  const distM = distMeters(state.lat, state.lng, site.lat, site.lng);
  if (distM > (site.radiusM || RANDOM_ZOMBIE_RADIUS_M) + 80) {
    ctx.onRandomZombieAutoExit?.(false, "你已離開 1.5km 感染區範圍，已退出合作清剿位面");
    return;
  }

  const aliveCnt = (state.dungeonEnemies || []).filter((m) => m && m.hp > 0).length;
  if (aliveCnt <= 10) {
    if (!v9Scene.randomZombieNextWaveAt) {
      v9Scene.randomZombieNextWaveAt = now + (aliveCnt === 0 ? 1800 : 3000);
    } else if (now >= v9Scene.randomZombieNextWaveAt) {
      v9Scene.randomZombieNextWaveAt = 0;
      dg.wave = (dg.wave || 1) + 1;
      const activeFloor = state.aiMode === "indoor"
        ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
        : 1;
      const room = clamp(36 - aliveCnt, 16, 28);
      const spawnOpts = buildZombieSpawnOptions(state, site, site.lng, true, room);
      const nextWave = buildZombieWaveMobs(dg.wave, site.lat, site.lng, activeFloor, now, spawnOpts);
      nextWave.forEach((m) => { m.isZombieHordeMob = false; m.isRandomZombieMob = true; });
      assignIndoorMobFloors(nextWave, state, { preserveAssignedFloors: true });
      state.dungeonEnemies.push(...nextWave);
      ctx.showToast?.(`區域清剿第 ${dg.wave} 波大屍潮（+${nextWave.length} 隻）逼近中（進度 ${dg.sharedKills}/${clearGoal}）`, 2200);
    }
  } else {
    v9Scene.randomZombieNextWaveAt = 0;
  }
}

export async function tryClaimSiteSlot(db, fb, site, modeId, difficulty, useKey, playerState) {
  const now = ctx.now();
  if (!site) return { ok: false, error: "找不到指定據點" };
  if (playerState?.customRoomId) return { ok: false, error: "[鎖定] 自訂對戰房進行中，請先離開房間再參與副本" };

  if (modeId === "road_npc") {
    spawnRoadNpcEvent(playerState.lat, playerState.lng, playerState.heading || 0, true);
    return { ok: false, error: "已於前方生成「測試道路 NPC 事件」（無獎勵・結束後自動消失並還原狀態）" };
  }

  if (site.isTest) {
    return { ok: true, runId: `test_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };
  }

  if (site.isRandomZombieZone) {
    const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
    const maxR = site.radiusM || RANDOM_ZOMBIE_RADIUS_M;
    if (dist > maxR) {
      return { ok: false, error: `需位於 1.5km 感染區內才可投入區域喪屍清剿（目前距中心 ${Math.round(dist)}m）` };
    }
    const cloud = getZombieZoneDoc(site.id);
    if (cloud?.status === "cleared" || (cloud?.totalKills || 0) >= (site.clearGoal || RANDOM_ZOMBIE_CLEAR_GOAL)) {
      return { ok: false, error: "本時段 12H 區域喪屍據點已清剿完畢，請等待下個時段輪替" };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "random_zombie", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `rz_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  if (site.isZombieClearSite) {
    const hasPoly = Array.isArray(site.polygon) && site.polygon.length >= 3;
    const dist = hasPoly
      ? getDistanceToLargeParkBoundary(playerState.lat, playerState.lng, site)
      : distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
    const maxR = hasPoly ? 5 : (site.radiusM || 120);
    if (dist > maxR) {
      return {
        ok: false,
        error: hasPoly
          ? `需進入「${site.name}」場地邊界 5m 內才可開啟喪屍清剿（目前距邊界 ${dist.toFixed(1)}m）`
          : `需進入「${site.name}」場域範圍 ${maxR}m 內才可開啟喪屍清剿（目前 ${Math.round(dist)}m）`,
      };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "zombie", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `zclear_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  if (site.isLargePark || modeId === "extraction") {
    const dist = getDistanceToLargeParkBoundary(playerState.lat, playerState.lng, site);
    if (dist > EXTRACTION_ENTRANCE_OPEN_M) {
      return { ok: false, error: `需走近公園任一邊界 ${EXTRACTION_ENTRANCE_OPEN_M}m 內才可開啟突圍（目前距邊界 ${dist.toFixed(1)}m）` };
    }
    const cdCheck = checkPartyPersonalCooldown(playerState, "extraction", site, useKey, now);
    if (!cdCheck.ok) return { ok: false, error: cdCheck.error };
    return {
      ok: true,
      runId: `ext_${now}_${Math.random().toString(36).slice(2, 7)}`,
      consumedKey: Boolean(cdCheck.consumeSelfKey),
      consumedKeyId: cdCheck.consumeSelfKey ? cdCheck.keyMeta.keyId : null,
      prevCooldownUntil: 0,
    };
  }

  const dist = distMeters(playerState.lat, playerState.lng, site.lat, site.lng);
  if (dist > SITE_OPEN_M) return { ok: false, error: `需走近至 ${SITE_OPEN_M}m 內才可開啟副本（目前 ${dist.toFixed(1)}m）` };
  if (site.isAirdrop) return { ok: true, runId: `air_${now}_${Math.random().toString(36).slice(2, 7)}`, consumedKey: false, consumedKeyId: null, prevCooldownUntil: 0 };

  const slot = getRawSlot(site, now);
  if (slot && slot.status === "active" && slot.ownerUid !== playerState.uid) {
    return { ok: false, error: `場地正由 ${slot.ownerName || "其他隊伍"} 挑戰中` };
  }

  let consumedKey = false, consumedKeyId = null, prevCooldownUntil = 0;
  if (slot && slot.status === "cooldown" && slot.cooldownUntil > now) {
    prevCooldownUntil = slot.cooldownUntil;
    if (!useKey) return { ok: false, error: `場地已鎖定 4 小時（剩 ${ctx.fmtMMSS(slot.cooldownUntil - now)}）` };
    const keyMeta = getRequiredKeyMeta(difficulty, modeId);
    if (!playerState.devTestMode && Number(playerState.inv?.[keyMeta.keyId] || 0) <= 0) {
      return { ok: false, error: `${keyMeta.name}不足` };
    }
    const mates = getOnlinePartyMates(playerState, now);
    const missingMates = mates.filter((m) => Number(m?.inv?.[keyMeta.keyId] ?? m?.keyCounts?.[keyMeta.keyId] ?? 0) <= 0);
    if (missingMates.length > 0) {
      return {
        ok: false,
        error: `組隊免等冷卻須每人持有${keyMeta.name}，以下隊員不足：${missingMates.map((m) => m.codename || "隊友").join("、")}`,
      };
    }
    consumedKey = !playerState.devTestMode;
    consumedKeyId = keyMeta.keyId;
  }

  const runId = `run_${now}_${Math.random().toString(36).slice(2, 7)}`;
  if (db && fb?.doc && fb?.setDoc) {
    try {
      const expireAt = makeDungeonExpireAt(fb, DUNGEON_TTL_MS);
      const docPayload = {
        siteId: site.id, siteName: site.name, status: "active", runId, mode: modeId, difficulty,
        lat: site.lat, lng: site.lng, countryCode: playerState.countryCode || "",
        ownerUid: playerState.uid, ownerName: playerState.codename || "特勤", partyKey: playerState.partyKey || "",
        wave: 1, maxWaves: DUNGEON_MODES[modeId]?.waves === Infinity ? 999 : (DUNGEON_MODES[modeId]?.waves || 1),
        teamCount: 1, participants: [playerState.uid],
        startedAt: now, expiresAt: now + SLOT_EXPIRE_MS, updatedAt: now,
      };
      if (expireAt) docPayload.expireAt = expireAt;
      await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), docPayload, { merge: true });
    } catch (_) {}
  }
  return { ok: true, runId, consumedKey, consumedKeyId, prevCooldownUntil };
}

export async function syncHostSlotState(db, fb, site, payload) {
  if (!db || !fb?.doc || !fb?.setDoc || !site || site.isTest || site.isAirdrop || site.isLargePark || site.isZombieClearSite || site.isRandomZombieZone) return;
  const st = ctx.getState?.();
  // 單人模式副本進行中不反覆寫入 dungeon_slots，僅由進場/離場寫入一次
  if (!isDungeonMultiplayerActive(st)) return;

  const { immediate, ...cleanPayload } = (payload && typeof payload === "object") ? payload : {};
  const prevWave = pendingHostSlot?.payload?.wave;
  const waveChanged = cleanPayload.wave != null && prevWave != null && cleanPayload.wave !== prevWave;
  pendingHostSlot = { db, fb, site, payload: cleanPayload };

  const doFlush = async () => {
    const job = pendingHostSlot;
    pendingHostSlot = null;
    if (slotSyncTimer) { clearTimeout(slotSyncTimer); slotSyncTimer = null; }
    if (!job?.db || !job?.fb?.doc || !job?.fb?.setDoc || !job?.site) return;
    const expireAt = makeDungeonExpireAt(job.fb, DUNGEON_TTL_MS);
    const writeDoc = {
      siteId: job.site.id, status: "active", ...job.payload, updatedAt: ctx.now(),
    };
    if (expireAt) writeDoc.expireAt = expireAt;
    try {
      await job.fb.setDoc(job.fb.doc(job.db, "dungeon_slots", makeSafeDocId(job.site.id)), writeDoc, { merge: true });
    } catch (_) {}
  };

  if (immediate || waveChanged) {
    await doFlush();
    return;
  }
  if (!slotSyncTimer) {
    slotSyncTimer = setTimeout(() => { doFlush(); }, HOST_SLOT_BATCH_MS);
  }
}

export async function releaseSiteSlot(db, fb, site, playerState, cleared, prevCooldownUntil, difficulty, opts = {}) {
  const now = ctx.now();
  if (!site) return;
  if (slotSyncTimer) { clearTimeout(slotSyncTimer); slotSyncTimer = null; }
  pendingHostSlot = null;

  const modeId = playerState?.dungeon?.modeId || (site.isLargePark ? "extraction" : (site.isZombieClearSite ? "zombie" : (site.isRandomZombieZone ? "random_zombie" : "")));
  const isExtraction = Boolean(site.isLargePark || modeId === "extraction");

  if (!site.isTest && (isExtraction || site.isZombieClearSite || site.isRandomZombieZone)) {
    setPersonalDungeonCooldown(playerState, modeId, site, now);
  }

  if (isExtraction) {
    v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
    v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isExtractionPatrol);
    v9Scene.extractions = [];
    v9Scene.extractionRunId = "";
    v9Scene.extractionLastDiff = "";
    v9Scene.extractionLastWarnMin = -1;
    return;
  }
  if (site.isRandomZombieZone || site.isZombieClearSite) {
    if (site.isRandomZombieZone) v9Scene.randomZombieNextWaveAt = 0;
    const pending = pendingZombieZones.get(site.id);
    if (pending) {
      if (cleared || isDungeonMultiplayerActive(playerState)) {
        await flushPendingZombieZones(site.id);
      } else {
        if (pending.timer) clearTimeout(pending.timer);
        pendingZombieZones.delete(site.id);
      }
    }
    return;
  }
  if (site.isTest) { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v.isTestEntity); writeTestCooldown(0); return; }
  if (site.isAirdrop) return;

  const lockUntil = now + SLOT_COOLDOWN_MS;
  slotDocsMap.set(site.id, { siteId: site.id, status: "cooldown", cooldownUntil: lockUntil, updatedAt: now });
  ctx.onSitesUpdated?.();

  if (!db || !fb?.doc || !fb?.setDoc || opts.isHost === false) return;
  try {
    const expireAt = makeDungeonExpireAt(fb, DUNGEON_TTL_MS);
    const releasePayload = {
      siteId: site.id, status: "cooldown", cooldownUntil: lockUntil,
      clearedRunId: cleared ? (opts.runId || "") : "", failedRunId: !cleared ? (opts.runId || "") : "",
      leaderUid: opts.leaderUid || playerState?.uid || "", participants: opts.participants || [],
      mobs: [], updatedAt: now,
    };
    if (expireAt) releasePayload.expireAt = expireAt;
    await fb.setDoc(fb.doc(db, "dungeon_slots", makeSafeDocId(site.id)), releasePayload, { merge: true });
  } catch (_) {}
}

export function buildDungeonMapMarkers(playerState, onSelectSite, now = ctx.now()) {
  const sites = getAllDungeonSites(now);
  return sites.map((site) => {
    const variant = getSiteVariant(site, now);
    const st = getSiteStatus(site, playerState, now);
    const joinInfo = canJoinActiveSlot(site, playerState, now);
    const zCloud = (site.isZombieClearSite || site.isRandomZombieZone) ? getZombieZoneDoc(site.id) : null;
    const nestPhase = site.isZombieClearSite ? (zCloud?.nestPhase || "dormant") : "";
    const nestPhaseMeta = nestPhase ? (NEST_PHASE_META[nestPhase] || NEST_PHASE_META.dormant) : null;

    return {
      id: site.id, name: site.name, lat: site.lat, lng: site.lng,
      centerLat: site.centerLat ?? site.lat, centerLng: site.centerLng ?? site.lng,
      polygon: site.polygon || null, areaHa: site.areaHa || 0, radiusM: site.radiusM || SITE_TRIGGER_M,
      icon: site.isAirdrop ? (variant.difficulty === "hard" ? "px:airdrop_hard" : "px:airdrop") : variant.icon,
      label: `${site.name} [${variant.shortTag}]`, variantId: variant.id,
      status: joinInfo.hasTeamSlot ? "joinable" : st.status, difficulty: variant.difficulty,
      infectionSeverity: site.infectionSeverity || (site.isZombieClearSite ? "heavy" : (site.isRandomZombieZone ? "light" : "none")),
      isAirdrop: Boolean(site.isAirdrop), isTest: Boolean(site.isTest),
      isSmall: Boolean(site.isSmall), isLargePark: Boolean(site.isLargePark),
      isZombieClearSite: Boolean(site.isZombieClearSite),
      isRandomZombieZone: Boolean(site.isRandomZombieZone),
      nestPhase,
      nestPhaseLabel: nestPhaseMeta ? nestPhaseMeta.label : "",
      progressText: site.isRandomZombieZone ? (site.progressText || "") : "",
      expiresAt: site.expiresAt || 0, site, onClick: () => onSelectSite?.(site),
    };
  });
}

export function getModeReward(modeId, difficulty, isLeader = true, isTest = false) {
  if (isTest) return { coins: 0, pts: 0, dropMin: 0, dropMax: 0 };
  const mode = DUNGEON_MODES[modeId] || DUNGEON_MODES.tower;
  const r = mode.rewards?.[difficulty] || mode.rewards?.normal || { coins: 40, pts: 10, dropMin: 0, dropMax: 0 };
  return { coins: r.coins || 0, pts: isLeader ? (r.pts || 0) : (r.memberPts != null ? r.memberPts : (r.pts || 0)), dropMin: r.dropMin || 0, dropMax: r.dropMax || 0 };
}

function pickPointInsidePark(site, playerLat, playerLng, isTest) {
  if (isTest) return offsetLatLng(playerLat, playerLng, 14 + Math.random() * 10, Math.random() * 360);
  const cLat = site.centerLat ?? site.lat;
  const cLng = site.centerLng ?? site.lng;
  const poly = Array.isArray(site.polygon) && site.polygon.length >= 3 ? site.polygon : null;
  const maxR = clamp(site.radiusM || 140, 45, 220);

  for (let i = 0; i < 24; i++) {
    const pt = offsetLatLng(cLat, cLng, 20 + Math.random() * (maxR * 0.78), Math.random() * 360);
    if (!poly || isPointInPolygon(pt.lat, pt.lng, poly)) {
      if (distMeters(playerLat, playerLng, pt.lat, pt.lng) >= 22 || i > 16) return pt;
    }
  }
  return { lat: cLat, lng: cLng };
}

function rotateExtractionExit(site, playerLat, playerLng, now, isTest, silent = false) {
  const pt = pickPointInsidePark(site, playerLat, playerLng, isTest);
  const ex = { id: `ext_exit_${now.toString(36)}`, lat: pt.lat, lng: pt.lng, expiresAt: now + EXTRACTION_EXIT_ROTATE_MS, label: "公園撤離點" };
  v9Scene.extractions = [ex];
  ctx.onSitesUpdated?.();
  if (!silent) {
    const d = Math.round(distMeters(playerLat, playerLng, ex.lat, ex.lng));
    ctx.showToast?.(`撤出口已更換至公園內新位置（距你 ${d}m，10 分鐘後輪換），請看地圖／雷達`, 3000);
  }
  return ex;
}

function stepExtractionParkMode(state, now) {
  if (!state.inDungeon || state.dungeon?.modeId !== "extraction") return;
  const dg = state.dungeon;
  const isTest = Boolean(dg.site?.isTest);
  const cyc = getExtractionCycleInfo(now, dg.site?.id);
  const teamCount = Math.max(1, Math.floor(Number(dg.teamCount || 1)));
  const extraMembers = teamCount - 1;
  const teamMult = 1 + extraMembers * 0.45;
  const activeFloor = state.aiMode === "indoor"
    ? clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
    : 1;

  if (v9Scene.extractionRunId !== dg.runId) {
    v9Scene.extractionRunId = dg.runId;
    v9Scene.extractionLastDiff = cyc.difficulty;
    v9Scene.extractionLastWarnMin = -1;
    const protMs = isTest ? 6000 : SPAWN_PROTECTION_MS;
    v9Scene.extractionNextAmbushAt = now + protMs + (isTest ? 4000 : 12000);
    v9Scene.extractionNextCrateAt = now + 18000;
    v9Scene.extractionLastAliveCount = state.dungeonEnemies.filter((m) => m.hp > 0).length;
    state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + protMs);
    rotateExtractionExit(dg.site, state.lat, state.lng, now, isTest, true);
    ctx.showToast?.(
      isTest
        ? `[測試] 測試突圍模式 [${cyc.label}]！撤出口每 10 分鐘輪換，靠近 10m 可撤離`
        : `進入大型公園突圍 [${cyc.label}]！無限回合搜刮，每 10 分鐘更換撤出口，30 秒強制保護中`,
      3200
    );
  }

  const curExit = getActiveExtractionPoint();
  if (!curExit || now >= curExit.expiresAt) rotateExtractionExit(dg.site, state.lat, state.lng, now, isTest, false);

  if (cyc.remainMin <= 15) {
    const mark = cyc.remainMin <= 1 ? 1 : (cyc.remainMin <= 5 ? 5 : (cyc.remainMin <= 10 ? 10 : 15));
    if (v9Scene.extractionLastWarnMin !== mark) {
      v9Scene.extractionLastWarnMin = mark;
      ctx.showToast?.(`突圍難度預告：即將在 ${cyc.remainMin} 分後更換為 ${cyc.nextLabel}（不會中斷現有戰鬥）`, 3200);
    }
  } else {
    v9Scene.extractionLastWarnMin = -1;
  }

  if (v9Scene.extractionLastDiff && v9Scene.extractionLastDiff !== cyc.difficulty) {
    v9Scene.extractionLastDiff = cyc.difficulty;
    dg.difficulty = cyc.difficulty;
    dg.variant = {
      ...dg.variant, difficulty: cyc.difficulty,
      label: cyc.isHard ? "大型公園突圍·困難 (T5~T7)" : "大型公園突圍·普通 (T1~T4)",
    };
    ctx.showToast?.(
      cyc.isHard
        ? "突圍難度已無縫切換為【困難 T5~T7】！後續新刷敵軍將全面強化、獎勵大幅提升"
        : "突圍難度已無縫切換為【普通 T1~T4】！後續新刷敵軍恢復普通階級",
      3400
    );
  }

  if (!isTest) {
    const outDist = getDistanceToLargeParkBoundary(state.lat, state.lng, dg.site);
    if (outDist > 12) {
      if (!dg.oobUntil) {
        dg.oobUntil = now + 8000;
        ctx.showToast?.("[警告] 已超出公園突圍邊界！8 秒內返回，否則掉落箱將全數消失", 2600);
      } else if (now >= dg.oobUntil) {
        v9Scene.crates = v9Scene.crates.filter((c) => !c.isExtractionDrop);
        ctx.showToast?.("未於安全區撤出，突圍掉落箱已消失", 2400);
        dg.oobUntil = 0;
      }
    } else if (dg.oobUntil) {
      dg.oobUntil = 0;
    }
  }

  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0).length;
  if (v9Scene.extractionLastAliveCount > 0 && aliveMobs === 0 && !isTest) {
    const tier = clamp((cyc.isHard ? 3 : 1) + (Math.random() < 0.45 ? 1 : 0) + (Math.random() < 0.2 ? 1 : 0), 1, 5);
    const pos = offsetLatLng(state.lat, state.lng, 6, state.heading || 0);
    spawnLootCrate(pos.lat, pos.lng, tier, `突圍清區寶箱 T${tier}`, { isExtractionDrop: true });
    ctx.showToast?.(`區域敵軍已肅清！前方生成 T${tier} 突圍寶箱`, 2400);
  }
  v9Scene.extractionLastAliveCount = aliveMobs;

  if (!isTest && now >= v9Scene.extractionNextCrateAt) {
    v9Scene.extractionNextCrateAt = now + 35000 + Math.random() * 25000;
    const extCrates = v9Scene.crates.filter((c) => !c.opened && c.isExtractionDrop);
    if (extCrates.length < 3) {
      const cPos = offsetLatLng(state.lat, state.lng, 16 + Math.random() * 26, Math.random() * 360);
      const r = Math.random();
      const tier = cyc.isHard ? (r < 0.15 ? 5 : (r < 0.50 ? 4 : 3)) : (r < 0.08 ? 4 : (r < 0.30 ? 3 : (r < 0.70 ? 2 : 1)));
      spawnLootCrate(cPos.lat, cPos.lng, tier, `突圍物資箱 T${tier}`, { isExtractionDrop: true });
    }
  }

  const maxAliveMobs = 8 + Math.min(4, extraMembers);
  if (now >= (state.forcedShieldUntil || 0) && now >= v9Scene.extractionNextAmbushAt) {
    v9Scene.extractionNextAmbushAt = now + (isTest ? 16000 : 18000) + Math.random() * 14000;
    const roll = Math.random();
    const hasVeh = v9Scene.vehicles.some((v) => v.hp > 0);

    if (!hasVeh && roll < (cyc.isHard ? 0.38 : 0.28)) {
      const vehPool = cyc.isHard ? ["heli", "ifv", "tank", "apc"] : ["humvee", "pickup", "ugv", "apc"];
      const vKind = vehPool[Math.floor(Math.random() * vehPool.length)];
      const vAnchor = (!isTest && site) ? sampleDungeonAreaPoint(site, state.lat, state.lng, state.lat, state.lng, 38) : { lat: state.lat, lng: state.lng };
      spawnArmoredVehicle(vKind, vAnchor.lat, vAnchor.lng, Math.random() * 360, vKind === "heli" ? 28 : 16, { isExtractionPatrol: true, isTestEntity: isTest, teamCount });
    } else if (aliveMobs < maxAliveMobs) {
      const extRange = cyc.isHard ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
      const pool = cyc.isHard
        ? ["juggernaut", "stealth", "fpv_drone", "heavy_mg", "flamer", "jammer", "sniper", "commando", "bomber"]
        : ["grunt", "rusher", "drone", "wardog", "bomber", "flanker", "berserker", "medic", "shield"];
      const spawnCnt = Math.min(maxAliveMobs - aliveMobs, 2 + Math.floor(Math.random() * 3) + (teamCount >= 3 ? 1 : 0));
      const sqAnchor = (!isTest && site)
        ? sampleDungeonAreaPoint(site, state.lat, state.lng, state.lat, state.lng, 30)
        : { lat: state.lat, lng: state.lng };
      const newlySpawned = [];
      for (let i = 0; i < spawnCnt; i++) {
        const k = pool[Math.floor(Math.random() * pool.length)];
        const mob = createMobFromArchetype(k, sqAnchor.lat, sqAnchor.lng, extRange, teamMult, activeFloor, now, 200 + i);
        mob.isExtractionMob = true;
        newlySpawned.push(mob);
      }
      assignIndoorMobFloors(newlySpawned, state);
      state.dungeonEnemies.push(...newlySpawned);
      ctx.showToast?.(cyc.isHard ? "[警告] 困難精銳巡邏隊於公園內集結巡邏" : "[警告] 公園巡邏敵軍於據點範圍現蹤", 2000);
    }
  }
}

export function stepV9Scene(state, now = ctx.now(), dt = 0.05) {
  if (!state || !state.inGame) return;

  stepSpecialMobBehaviors(state, now, {
    playTone: ctx.playTone,
    showToast: ctx.showToast,
    onPlayerHit: ctx.onPlayerHit,
  });
  stepZombieBehaviors(state, now, {
    sharedKills: state.dungeon?.sharedKills || 0,
    playTone: ctx.playTone,
    showToast: ctx.showToast,
    onPlayerHit: ctx.onPlayerHit,
  });

  stepMobAntiStuckAndFloorClimb(state, now, dt);
  stepExtractionParkMode(state, now);
  stepFixedZombieNestMode(state, now);
  stepRandomZombieCoopMode(state, now);
  stepZombieHordeMode(state, now);
  stepSkirmishMode(state, now);
  stepRandomFieldEvents(state, now);
  stepPatrolVehicles(state, now, dt);
}
