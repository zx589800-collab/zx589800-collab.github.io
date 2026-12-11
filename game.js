// ==========================================================
// GLOBAL AR HUNT v9.6 - 主戰場核心控制器 (game.js)
// 增量更新：
// 1. 換槍抬槍防秒打鎖定（手槍0.45s/衝鋒霰彈0.65s/步槍射手0.80s/重武1.10s）＋投擲後自動 -50% 時間切回槍械
// 2. 煙霧彈／閃光彈／破片手榴彈統一改為手持＋鏡頭仰俯角控距(2~30m)＋目標鎖定（破片/煙霧方圓1m，閃光前2m）
// 3. 真正扇形圓弧選單（長壓0.2s滑選高亮放開即用）＋底部中央橫向重武距離滑軌＋補抗彈板／打針第一人稱動作特效
// 4. 手動自動保護時射擊鍵改為快捷解除（不誤射；強制/載具保護不可解除）＋修復連發長壓放手卡死 Bug
// ==========================================================
import {
  $, on, generateSessionId, clamp, normDeg, diffDeg, distMeters, bearingDeg,
  offsetLatLng, calcRocketDamage, fmtMMSS, fmtDuration, cardinal, escHtml,
} from "./utils.js?v=9.0";
import {
  SOUND_STYLES, unlockAudio, getSoundStyle, setSoundStyle, playGunshot, playTone,
} from "./audio.js?v=9.0";
import {
  PARTY_MAX_MEMBERS, readPartyInputs, buildPartyKey, validatePartyJoin,
  isAllyPlayer, getOnlineAllies, calcKillCoinSplit, resolvePartyLeader,
  initPartyUi, renderPartyModal, updatePartyHud,
} from "./party.js?v=9.0";
import {
  initTacMap, openTacMap, closeTacMap, isTacMapOpen, showMapAlert, setDungeonMarkers, updateTacMap,
} from "./map.js?v=9.0";
import {
  SITE_TRIGGER_M, EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_TRIGGER_M, AIRDROP_LOOT_M, DUNGEON_MODES,
  initDungeon, getDungeonStats, getTestSiteVariant, setTestSiteVariant, setTestSiteEnabled,
  clearTestSiteCooldown, refreshNearbyParkSites, spawnAirdropNow, removeActiveAirdrop,
  stepAirdropSpawner, getAllDungeonSites, getSiteById, getNextRotationMs, getSiteVariant,
  getRequiredKeyMeta, getSiteStatus, canJoinActiveSlot, tryClaimSiteSlot, syncHostSlotState,
  releaseSiteSlot, attachDungeonSlotListener, detachDungeonSlotListener,
  buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs,
  rescaleMobsForTeamCount, recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  serializeMobs, deserializeMobs, rollRandomDropItems, getModeReward, grantRandomCraftParts,
  spawnArmoredVehicle, spawnLootCrate, damageArmoredVehicle, stepV9Scene,
  spawnNPCByRole, clearV9Scene, getV9SceneEntities,
  isNpcSafeModeActive, hasActiveTestVehicle, clearTestVehicles,
} from "./dungeon.js?v=9.0";
import {
  MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, AD_REVIVE_DAILY_MAX, KILL_COIN_REWARD,
  RIOT_SHIELD_PTS_COST, RIOT_BROKEN_RESET_MS, QUICK_THROWABLE_MAX, THROWABLE_SHOP_ITEMS,
  HONOR_TO_COINS_RATE, BAG_TIERS, getMonthKey,
  createDefaultInv, createDefaultCd, normalizeInv, ensureDailyReset,
  getActiveAdrenaline, getLootBagSummary, claimStarterCoins,
  initShopUi, openShopModal, renderShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
  useSupplyItem, attachExchangeListeners, detachExchangeListeners,
} from "./shop.js?v=9.0";
import {
  RADAR_RANGE_M, calcPitchThrowDist, getCrosshairCenter, calcEffectiveSpreadDeg,
  getProjectedTargets, drawRadar, renderArFrame,
} from "./renderer.js?v=9.0";
import {
  getWeaponMuzzlePos, triggerWeaponFireFx,
} from "./weapons_fx.js?v=9.0";
import {
  APPEARANCE_OPTIONS, DEFAULT_APPEARANCE, drawPaperdollPreview,
} from "./sprites.js?v=9.0";
import {
  initTutorial, clearTutorialHighlight, startTutorial, finishTutorial, advanceTutorialIf,
} from "./tutorial.js?v=9.0";

// ── Firebase 雲端連線設定 (ar-ggo) ──
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC1QRkAQxLVimw_xJfeUcgqZRzXiN45xIg",
  authDomain: "ar-ggo.firebaseapp.com",
  projectId: "ar-ggo",
  storageBucket: "ar-ggo.firebasestorage.app",
  messagingSenderId: "706225586807",
  appId: "1:706225586807:web:af7f6e44acd6e60a8afc72",
};

const ACTIVE_WINDOW_MS = 90 * 1000;
const MEDKIT_PICKUP_M = 8;
const MEDKIT_HEAL = 40;
const MAX_HP = 100;
const MAX_ARMOR_HP = 200;
const RIOT_MAX_HP = 300;
const RIOT_BROKEN_CD_MS = RIOT_BROKEN_RESET_MS;
const ROCKET_BLAST_M = 15;
const FRAG_BLAST_M = 10;
const THROW_MAX_M = 30;
const THROW_FUSE_MS = 1000;
const FLASH_RADIUS_M = 18;
const FLASH_BLIND_MS = 3500;
const SMOKE_RADIUS_M = 10;
const SMOKE_DURATION_MS = 15000;
const STASH_COMBAT_LOCK_MS = 60 * 1000;
const SHIELD_HIT_LOCK_MS = 2 * 60 * 1000;
const SHIELD_KILL_LOCK_MS = 5 * 60 * 1000;
const STASH_MAX_WEIGHT = 200;
const STASH_MAX_SLOTS = 150;
const VEHICLE_SHIELD_MIN_KMH = 40;
const TELEPORT_VIOLATION_KMH = 180;
const MAX_AC_VIOLATIONS = 3;
const RESPAWN_MS = 5 * 60 * 1000;
const DEVICE_LOCK_MS = 60 * 60 * 1000;
const DEVICE_LOCK_KEY = "ar_device_login_lock_v1";
const LEFT_HAND_KEY = "ar_left_hand_v1";
const SWAP_RADIALS_KEY = "ar_swap_radials_v1";
const LANG_KEY = "ar_lang_v1";
const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";
const GUEST_UID_KEY = "ar_guest_uid_v1";

const I18N = {
  zh: {
    brandSub: "全球實境戰術獵殺",
    brandMeta: "組隊共鬥副本 · 雙層裝甲載具 · 突圍與道路 NPC · 交易所",
    lblCodename: "輸入作戰代號 (CODENAME)",
    lblParty: "👥 組隊入隊（選填 · 留空單人）",
    btnGuest: "快速部署至全球戰場（遊客登入）",
    btnGoogle: "G 使用 Google 帳號同步戰績",
  },
  en: {
    brandSub: "Global Tactical AR Breakout",
    brandMeta: "Co-op Raids · Armored Vehicles · Breakout & Road NPCs · Exchange",
    lblCodename: "OPERATOR CODENAME",
    lblParty: "👥 SQUAD (OPTIONAL · BLANK FOR SOLO)",
    btnGuest: "QUICK DEPLOY (GUEST)",
    btnGoogle: "G SIGN IN WITH GOOGLE",
  },
  ja: {
    brandSub: "グローバルARタクティカル戦場",
    brandMeta: "協力レイド · 装甲車両 · 突囲モード＆道路NPC · 取引所",
    lblCodename: "コードネームを入力",
    lblParty: "👥 スクワッド参加（任意・空欄でソロ）",
    btnGuest: "クイック出撃（ゲスト）",
    btnGoogle: "G Googleアカウントで同期",
  },
};

const HEAVY_CATS = new Set(["lmg", "sniper", "launcher"]);
const isHeavyWeapon = (w) => Boolean(w && HEAVY_CATS.has(w.cat));

const CRAFT_BASE_RATE = { 1: 80, 2: 65, 3: 45, 4: 30, 5: 20 };
const STONE_RATE_BONUS = 12;
const STONE_REFUND_RATES = [0.30, 0.45, 0.60, 0.75, 0.85, 0.95];
const REFORGE_COSTS = { 1: 3, 2: 6, 3: 12, 4: 20, 5: 35 };

const MOD_SLOT_LABELS = {
  optic: "瞄準鏡",
  muzzle: "槍口",
  grip: "握把",
  mag: "彈匣",
  stock: "槍托",
  laser: "側軌雷射",
  barrel: "槍管護木",
};

const HELMET_TIERS = {
  1: { tier: 1, name: "T1 戰術頭盔", maxHp: 60,  reduce: 0.40 },
  2: { tier: 2, name: "T2 裝甲頭盔", maxHp: 100, reduce: 0.55 },
  3: { tier: 3, name: "T3 特勤防爆盔", maxHp: 150, reduce: 0.70 },
};

const ARMOR_VEST_TIERS = {
  1: { tier: 1, name: "I 級輕型防彈衣", maxHp: 100 },
  2: { tier: 2, name: "II 級制式防彈衣", maxHp: 200 },
  3: { tier: 3, name: "III 級特勤重甲", maxHp: 300 },
};

const CAT_META = {
  pistol:   { slot: 2, modelId: "pistol",  range: 90,   auto: false, scopes: [1],    label: "副武·手槍" },
  shotgun:  { slot: 1, modelId: "shotgun", range: 65,   auto: false, scopes: [1],    label: "主武·霰彈" },
  smg:      { slot: 1, modelId: "smg",     range: 180,  auto: true,  scopes: [1],    label: "主武·衝鋒" },
  ar:       { slot: 0, modelId: "rifle",   range: 420,  auto: true,  scopes: [1],    label: "主武·突擊" },
  br:       { slot: 0, modelId: "rifle",   range: 520,  auto: true,  scopes: [1],    label: "主武·戰步" },
  lmg:      { slot: 0, modelId: "lmg",     range: 450,  auto: true,  scopes: [1],    label: "重武·機槍" },
  dmr:      { slot: 0, modelId: "sniper",  range: 720,  auto: false, scopes: [1, 2], label: "主武·射手" },
  sniper:   { slot: 0, modelId: "sniper",  range: 1000, auto: false, scopes: [1, 4], label: "重武·狙擊" },
  launcher: { slot: 0, modelId: "rocket",  range: 300,  auto: false, scopes: [1],    label: "重武·爆裂" },
};

const ARMORY_CATS = [
  { id: "all", label: "全部" },
  { id: "pistol", label: "手槍" },
  { id: "smg", label: "衝鋒" },
  { id: "shotgun", label: "霰彈" },
  { id: "ar", label: "突擊" },
  { id: "br", label: "戰步" },
  { id: "lmg", label: "機槍" },
  { id: "dmr", label: "射手" },
  { id: "sniper", label: "狙擊" },
  { id: "launcher", label: "重武" },
];

const TIER_COLORS = {
  1: { color: "#e2e8f0", label: "T1 制式" },
  2: { color: "#60a5fa", label: "T2 精良" },
  3: { color: "#c084fc", label: "T3 特勤" },
  4: { color: "#fbbf24", label: "T4 實驗" },
};

const DEFAULT_WEAPONS = [
  { id: "A01", cat: "ar",     tier: 1, name: "M4A1 卡賓槍",  shortName: "M4A1",  slot: 0, modelId: "rifle",  range: 420, dmg: 38, rpm: 780, mag: 30, reloadMs: 2200, spread: 1.9, recoil: 1.25, headMult: 2.1, limbMult: 0.75, auto: true,  scopes: [1], ammo: "556", weight: 3.1, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"] },
  { id: "S01", cat: "smg",    tier: 1, name: "MP5A3 衝鋒槍", shortName: "MP5A3", slot: 1, modelId: "smg",    range: 180, dmg: 29, rpm: 800, mag: 30, reloadMs: 2100, spread: 2.8, recoil: 1.25, headMult: 2.0, limbMult: 0.75, auto: true,  scopes: [1], ammo: "9mm", weight: 2.6, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser"] },
  { id: "P01", cat: "pistol", tier: 1, name: "M9A3 貝瑞塔",  shortName: "M9A3",  slot: 2, modelId: "pistol", range: 90,  dmg: 28, rpm: 380, mag: 15, reloadMs: 1500, spread: 2.4, recoil: 1.15, headMult: 2.0, limbMult: 0.75, auto: false, scopes: [1], ammo: "9mm", weight: 0.95, attachSlots: ["optic", "muzzle", "mag", "laser"] },
];

const AUTO_OVERRIDE_IDS = new Set(["P07", "SG07", "SG08"]);

function buildWeaponCatalog() {
  const rawList = Array.isArray(window.WEAPONS_DATA) ? window.WEAPONS_DATA : [];
  if (rawList.length === 0) return DEFAULT_WEAPONS.slice();

  return rawList.map((r) => {
    const meta = CAT_META[r.cat] || CAT_META.ar;
    const idStr = String(r.id);
    const upId = idStr.toUpperCase();
    const isGl = upId.startsWith("GL") || r.ammo === "40mm";
    const fullName = typeof r.name === "object" ? (r.name.zh || r.name.en || idStr) : String(r.name || idStr);
    const shortName = fullName.split(" ")[0].slice(0, 6);
    const tier = clamp(Number(r.tier || 1), 1, 4);
    const spreadScale = (r.cat === "ar" || r.cat === "br")
      ? 1.25
      : ((r.cat === "sniper" || r.cat === "dmr") ? 1.40 : (r.cat === "shotgun" ? 1.55 : 1.75));
    const baseSpread = Number((Number(r.spread ?? 1.5) * spreadScale).toFixed(2));
    const ammoType = r.cat === "launcher" ? (isGl ? "40mm" : "rocket") : (r.ammo || "556");
    return {
      id: idStr,
      cat: r.cat || "ar",
      tier,
      name: fullName,
      shortName,
      slot: meta.slot,
      modelId: isGl ? "gl" : meta.modelId,
      range: meta.range,
      dmg: Number(r.dmg || 30),
      rpm: Number(r.rpm || 450),
      mag: Math.max(1, Number(r.mag || 30)),
      reloadMs: clamp(Math.round(Number(r.reload || 2.0) * 1000), 800, 4800),
      spread: baseSpread,
      recoil: Number((Number(r.recoil ?? 1.1) * 1.20).toFixed(2)),
      headMult: Number(r.headMult || 2.0),
      limbMult: Number(r.limbMult || 0.75),
      auto: AUTO_OVERRIDE_IDS.has(idStr) ? true : meta.auto,
      scopes: meta.scopes.slice(),
      ammo: ammoType,
      weight: Number(r.weight || 2.5),
      attachSlots: Array.isArray(r.attachSlots) ? r.attachSlots.slice() : ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"],
    };
  });
}

const WEAPON_CATALOG = buildWeaponCatalog();
const WEAPON_MAP = new Map(WEAPON_CATALOG.map((w) => [w.id, w]));

const STARTER_LOADOUT_IDS = ["A01", "S01", "P01"].map((id, idx) =>
  WEAPON_MAP.has(id) ? id : DEFAULT_WEAPONS[idx].id
);

function isAttachmentAllowedForWeapon(baseW, slotKey, att) {
  if (!baseW || !att) return false;
  const cat = baseW.cat;
  const aid = String(att.id || "").toLowerCase();
  const aname = String(att.name?.zh || att.name?.en || "").toLowerCase();
  const zoom = Number(att.mods?.zoom || 1);

  if (cat === "launcher") {
    return slotKey === "laser" || (slotKey === "optic" && zoom <= 1.5);
  }
  if (cat === "pistol") {
    if (slotKey === "optic" && zoom >= 2) return false;
    if (slotKey === "stock" || slotKey === "grip" || slotKey === "barrel") return false;
  }
  if (cat === "shotgun") {
    if (slotKey === "optic" && zoom >= 2) return false;
    if (slotKey === "mag" && (aid.includes("drum") || aname.includes("彈鼓") || Number(att.mods?.magMult || 1) >= 1.5)) return false;
  }
  if (cat === "lmg") {
    if (slotKey === "optic" && zoom > 2) return false;
  }
  if (cat === "sniper") {
    if (slotKey === "bolt" || slotKey === "action" || aname.includes("槍機") || aid.includes("bolt")) return false;
    if (slotKey === "mag" && (aid.includes("drum") || aname.includes("彈鼓") || Number(att.mods?.magMult || 1) >= 1.6)) return false;
  }
  return true;
}

let armoryFilterCat = "all";
let selectedModWeaponId = STARTER_LOADOUT_IDS[0];
let weaponStonePicks = Object.create(null);
let activeBagCat = "all";
let selectedBagItemKey = null;

let acLedger = null;
let acLoadingCloud = false;

const state = {
  uid: "",
  sessionId: generateSessionId(),
  isGoogle: false,
  codename: "獵鷹-01",
  boundCodename: "",
  isDevChen: false,
  devTestMode: false,
  devGodMode: false,
  devOrigSnapshot: null,
  inGame: false,
  loginTs: 0,
  lang: localStorage.getItem(LANG_KEY) || "zh",

  lat: 23.9739,
  lng: 121.6015,
  accuracy: 15,
  hasGps: false,
  heading: 0,
  pitch: 0,
  smoothHeading: null,
  smoothPitch: null,
  compassOffset: Number(localStorage.getItem(COMPASS_OFFSET_KEY) || 0) || 0,
  sensorSrc: "待機中",
  floor: 1,

  speedKmh: 0,
  vehicleShieldOn: false,
  acViolations: 0,
  movingUntil: 0,
  moveSpreadMult: 1,
  lastGpsLat: null,
  lastGpsLng: null,
  lastGpsMs: 0,
  gpsDropped: 0,
  syncSkipped: 0,
  hitBatched: 0,
  clockOffsetMs: 0,
  mockChecked: false,

  hp: MAX_HP,
  armorHp: MAX_ARMOR_HP,
  maxArmorHp: MAX_ARMOR_HP,
  helmetTier: 0,
  helmetHp: 0,
  helmetMaxHp: 0,
  hasRiotShield: false,
  crippledUntil: 0,
  kills: 0,
  deaths: 0,
  points: 0,
  coins: 0,
  starterClaimed: false,
  starterMigratedV92: true,
  rockets: 1,
  revives: 0,
  lotteryTicketMonth: "",

  quickThrowables: { flash: 2, smoke: 2, frag: 2 },
  shieldOn: false,
  forcedShieldUntil: 0,
  shieldLockUntil: 0,
  deadUntil: 0,

  coverSystemEnabled: true,
  inCover: false,
  peeking: false,
  peekUntil: 0,

  leftHand: localStorage.getItem(LEFT_HAND_KEY) === "1",
  swapRadials: localStorage.getItem(SWAP_RADIALS_KEY) === "1",
  swayMult: 1,
  sedativeUntil: 0,
  apAmmoUntil: 0,

  appearance: { ...DEFAULT_APPEARANCE },
  stash: [],
  stashCombatLockUntil: 0,

  ownedWeapons: STARTER_LOADOUT_IDS.slice(),
  loadoutIds: STARTER_LOADOUT_IDS.slice(),
  equippedMods: {},
  ownedMods: [],
  ammoReserve: { "9mm": 120, "556": 180, "762": 60, "12g": 36, "338": 20, "40mm": 6 },
  blueprints: {},
  uniBlueprints: 0,
  tierBlueprints: { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 },
  brokenBlueprints: 0,
  parts: { t1: 0, t2: 0, t3: 0, t4: 0 },
  craftParts: {},
  craftMats: 0,
  techStones: 0,
  weaponIdx: 0,
  ammo: STARTER_LOADOUT_IDS.map((id) => (WEAPON_MAP.get(id)?.mag || 30)),
  reloadingUntil: 0,
  equipUntil: 0,
  equipMs: 600,
  actionFx: null,
  scopeIdx: 0,
  spreadDeg: 1.9,
  firing: false,
  lastShotMs: 0,
  riotActive: false,
  riotHp: RIOT_MAX_HP,
  riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 0,
  rocketEquipped: false,
  rocketDist: 30,
  heldThrowable: null,
  lastThrowableType: "flash",
  throwPreviewDist: 17,
  throwLockedName: "",
  fragEquipped: false,
  fragDist: 15,

  raidFoundWeapons: [],
  raidFoundMods: [],
  preRaidLoadoutIds: null,
  preDungeonVitals: null,
  testSnapshot: null,
  testVehicleSnapshot: null,

  inv: createDefaultInv(),
  itemCdUntil: createDefaultCd(),
  activeBuff: null,
  supplyOpen: false,
  daily: null,
  bagTier: 1,
  maxBagWeight: 35,
  lootBag: [],
  partyCode: "",
  partyPass: "",
  partyKey: "",
  partyJoinedAt: 0,
  partyLeaderUid: "",
  partyLeaderUpdatedAt: 0,

  enemies: new Map(),
  targetsEnabled: false,
  targets: [],
  medkits: [],
  smokes: [],
  flyingGrenades: [],
  flyingRockets: [],
  explosions: [],
  tracers: [],
  flashBlindUntil: 0,
  hurtUntil: 0,
  aiEnabled: false,
  aiBoxes: [],

  inDungeon: false,
  dungeon: null,
  dungeonEnemies: [],
  tutorial: { active: false, step: 0, highlightedEl: null },
};

let db = null;
let auth = null;
let fb = null;
let unsubPlayers = null;
let unsubSelfSession = null;
let unsubHitEvents = null;
let handledHitIds = new Set();
let cameraStream = null;
let coverSampleCanvas = null;
let coverSampleCtx = null;
let lastCoverSampleMs = 0;
let lastFrameMs = 0;
let lastSyncMs = 0;
let lastSiteRefreshMs = 0;
let selectedDungeonSite = null;
let adTimerId = null;
let adState = null;

let aiModel = null;
let aiLoading = false;
let aiDetectBusy = false;
let lastAiDetectMs = 0;

const nowMs = () => Date.now() + state.clockOffsetMs;

// ── V9.6 換槍時間分級（投擲後切回 -50%） ──
function getWeaponEquipMs(w, isPostThrow = false) {
  const cat = w?.cat || "ar";
  let baseMs = 800;
  if (cat === "pistol") baseMs = 450;
  else if (cat === "smg" || cat === "shotgun") baseMs = 650;
  else if (HEAVY_CATS.has(cat)) baseMs = 1100;
  return isPostThrow ? Math.round(baseMs * 0.5) : baseMs;
}

function startWeaponEquip(w, isPostThrow = false) {
  const now = nowMs();
  const dur = getWeaponEquipMs(w, isPostThrow);
  state.equipMs = dur;
  state.equipUntil = now + dur;
  state.reloadingUntil = 0;
  state.scopeIdx = 0;
  state.firing = false;
}

// ── V9.6 使用戰術用品並觸發第一人稱補抗彈板／打針動作特效 ──
function triggerSupplyAction(itemId) {
  const now = nowMs();
  if (state.actionFx && now < state.actionFx.endAt) return;
  const prevHp = state.hp;
  const prevArm = state.armorHp;
  const prevCnt = Number(state.inv?.[itemId] || 0);
  const prevSed = state.sedativeUntil || 0;
  const prevBuff = state.activeBuff?.endAt || 0;

  useSupplyItem(itemId);

  const used = state.devTestMode
    || Number(state.inv?.[itemId] || 0) < prevCnt
    || state.hp > prevHp
    || state.armorHp > prevArm
    || (state.sedativeUntil || 0) > prevSed
    || (state.activeBuff?.endAt || 0) > prevBuff;

  if (!used) return;
  const animIds = new Set(["plate", "med", "sedative", "adrA", "adrB", "adrC"]);
  if (animIds.has(itemId)) {
    const dur = itemId === "plate" ? 1200 : 1000;
    state.reloadingUntil = 0;
    state.scopeIdx = 0;
    state.firing = false;
    state.actionFx = { type: itemId, startAt: now, endAt: now + dur };
    updateHudDom();
  }
}

function createVitalsSnapshot() {
  return {
    hp: state.hp,
    armorHp: state.armorHp,
    maxArmorHp: state.maxArmorHp,
    helmetTier: state.helmetTier,
    helmetHp: state.helmetHp,
    helmetMaxHp: state.helmetMaxHp,
    riotHp: state.riotHp,
    riotBrokenUntil: state.riotBrokenUntil,
    ammo: state.ammo.slice(),
    ammoReserve: { ...state.ammoReserve },
    rockets: state.rockets,
    inv: { ...state.inv },
    quickThrowables: { ...state.quickThrowables },
  };
}

function applyVitalsSnapshot(snap) {
  if (!snap) return;
  state.hp = snap.hp;
  state.armorHp = snap.armorHp;
  state.maxArmorHp = snap.maxArmorHp || MAX_ARMOR_HP;
  state.helmetTier = snap.helmetTier;
  state.helmetHp = snap.helmetHp;
  state.helmetMaxHp = snap.helmetMaxHp;
  state.riotHp = snap.riotHp;
  state.riotBrokenUntil = snap.riotBrokenUntil;
  state.ammo = snap.ammo.slice();
  state.ammoReserve = { ...snap.ammoReserve };
  state.rockets = snap.rockets;
  state.inv = { ...snap.inv };
  state.quickThrowables = { ...snap.quickThrowables };
}

function restoreTestVehicleSession(won = false) {
  clearTestVehicles();
  if (state.testVehicleSnapshot) {
    applyVitalsSnapshot(state.testVehicleSnapshot);
    state.testVehicleSnapshot = null;
  } else {
    state.hp = MAX_HP;
    state.armorHp = state.maxArmorHp || MAX_ARMOR_HP;
  }
  state.deadUntil = 0;
  state.firing = false;
  state.riotActive = false;
  $("death-overlay")?.classList.add("hidden");
  playTone("loot");
  showToast(
    won
      ? "🧪 測試載具已擊毀：血甲、護盾、彈藥與消耗品已 100% 回復！"
      : "🧪 測試載具演練結束（陣亡）：已立即復活並回復測試前所有狀態！",
    2800
  );
  updateHudDom();
  syncSelf(true);
}

function getQuickThrowableTotal() {
  const qt = state.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  return (Number(qt.flash) || 0) + (Number(qt.smoke) || 0) + (Number(qt.frag) || 0);
}

function isWeaponOwned(id) {
  return state.devTestMode || state.ownedWeapons.includes(id) || state.raidFoundWeapons.includes(id);
}

function isModOwned(id) {
  return state.devTestMode || state.ownedMods.includes(id) || state.raidFoundMods.includes(id);
}

function ensureCraftPartsObj() {
  if (!state.craftParts || typeof state.craftParts !== "object") {
    state.craftParts = {};
  }
  const all = Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : [];
  all.forEach((pt) => {
    state.craftParts[pt.id] = Math.max(0, Math.floor(Number(state.craftParts[pt.id] || 0)));
  });
  return state.craftParts;
}

function migrateLegacyPartsToDetailed() {
  const cp = ensureCraftPartsObj();
  if (!state.parts || typeof state.parts !== "object") return;
  const mapFirst = { t1: "p1_screw", t2: "p2_carbon", t3: "p3_lens", t4: "p4_ti" };
  Object.keys(mapFirst).forEach((k) => {
    const oldVal = Math.max(0, Math.floor(Number(state.parts[k] || 0)));
    if (oldVal > 0) {
      cp[mapFirst[k]] = (cp[mapFirst[k]] || 0) + oldVal;
      state.parts[k] = 0;
    }
  });
}

function ensureTierBlueprints() {
  if (!state.tierBlueprints || typeof state.tierBlueprints !== "object") {
    state.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  }
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => {
    state.tierBlueprints[k] = Math.max(0, Math.floor(Number(state.tierBlueprints[k] || 0)));
  });
  return state.tierBlueprints;
}

function getWeaponCraftRecipe(w) {
  if (window.ItemDB?.getWeaponPartRecipe) {
    return window.ItemDB.getWeaponPartRecipe(w.tier || 1, isHeavyWeapon(w));
  }
  return [{ partId: "p1_screw", count: 2 }];
}

function getAttachmentCraftRecipe(tier) {
  if (window.ItemDB?.getAttachmentPartRecipe) {
    return window.ItemDB.getAttachmentPartRecipe(tier || 1);
  }
  return [{ partId: "p1_steel", count: 1 }];
}

function getCraftPartName(partId) {
  const pt = window.ItemDB?.getCraftPart?.(partId);
  return pt ? `${pt.icon}[T${pt.tier}]${pt.name?.zh || partId}` : partId;
}

function findAvailableBlueprint(w) {
  const tb = ensureTierBlueprints();
  const tierKey = `t${clamp(w.tier || 1, 1, 5)}`;
  if (Number(state.blueprints?.[w.id] || 0) >= 1) {
    return { ok: true, kind: "specific", label: "專屬設計圖", bonusRate: 0 };
  }
  if ((tb[tierKey] || 0) >= 1) {
    return { ok: true, kind: "tier", key: tierKey, label: `T${w.tier}藍圖`, bonusRate: 0 };
  }
  if (Number(state.uniBlueprints || 0) >= 1) {
    return { ok: true, kind: "uni", label: "通用藍圖", bonusRate: 0 };
  }
  if ((tb.t5 || 0) >= 1) {
    return { ok: true, kind: "t5", key: "t5", label: "T5珍品藍圖", bonusRate: 15 };
  }
  return { ok: false, kind: "none", label: `T${w.tier}藍圖`, bonusRate: 0 };
}

function captureAcLedger() {
  const partsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const invSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  acLedger = {
    coins: Math.max(0, Math.floor(Number(state.coins || 0))),
    points: Math.max(0, Math.floor(Number(state.points || 0))),
    techStones: Math.max(0, Math.floor(Number(state.techStones || 0))),
    revives: Math.max(0, Math.floor(Number(state.revives || 0))),
    partsSum,
    invSum,
    craftPartsCopy: { ...(state.craftParts || {}) },
    invCopy: { ...(state.inv || {}) },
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
  const curCoins = Number(state.coins || 0);
  const curPts = Number(state.points || 0);
  const curStones = Number(state.techStones || 0);
  const curRevives = Number(state.revives || 0);
  const curPartsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const curInvSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);

  const badNum = !Number.isFinite(curCoins) || !Number.isFinite(curPts) || curCoins < 0 || curPts < 0;
  const spikeCoins = curCoins - acLedger.coins > 8000;
  const spikePts = curPts - acLedger.points > 400;
  const spikeStones = curStones - acLedger.techStones > 15;
  const spikeRevives = curRevives - acLedger.revives > 10;
  const spikeParts = curPartsSum - acLedger.partsSum > 40;
  const spikeInv = curInvSum - acLedger.invSum > 40;

  if (badNum || spikeCoins || spikePts || spikeStones || spikeRevives || spikeParts || spikeInv) {
    state.coins = acLedger.coins;
    state.points = acLedger.points;
    state.techStones = acLedger.techStones;
    state.revives = acLedger.revives;
    state.craftParts = { ...acLedger.craftPartsCopy };
    state.inv = { ...acLedger.invCopy };
    recordAntiCheatViolation("偵測異常數值覆寫，已強制回滾");
    return;
  }
  captureAcLedger();
}

function makeIntegritySig() {
  const raw = `${state.uid}|${Math.floor(state.coins)}|${Math.floor(state.points)}|${Math.floor(state.techStones)}|${state.ownedWeapons.length}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("腳本載入失敗"));
    document.head.appendChild(s);
  });
}

async function enableIndoorAiMagnet() {
  const statusEl = $("ai-status");
  if (aiModel) {
    state.aiEnabled = true;
    if (statusEl) statusEl.textContent = "狀態：室內作戰 AI 磁吸運行中（建議僅於室內／人少時開啟）";
    return true;
  }
  if (aiLoading) return false;
  aiLoading = true;
  if (statusEl) statusEl.textContent = "狀態：正在下載純本機人形辨識模型（首次約 5~10 秒）…";
  try {
    if (!window.tf) {
      await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    }
    if (!window.cocoSsd) {
      await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    }
    aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    aiLoading = false;
    state.aiEnabled = true;
    if (statusEl) statusEl.textContent = "狀態：室內作戰 AI 磁吸已啟動（僅建議室內／人少時開啟）";
    showToast("🤖 室內作戰人形 AI 磁吸已啟動！", 2000);
    return true;
  } catch (_) {
    aiLoading = false;
    state.aiEnabled = false;
    if ($("chk-ai")) $("chk-ai").checked = false;
    if (statusEl) statusEl.textContent = "狀態：模型下載失敗（請確認網路暢通後重試）";
    showToast("⚠️ 人形 AI 模型載入失敗，請檢查網路連線", 2200);
    return false;
  }
}

function stepIndoorAiDetection(now) {
  if (!state.aiEnabled || !aiModel || state.inDungeon || aiDetectBusy) {
    if (!state.aiEnabled) state.aiBoxes = [];
    return;
  }
  if (now - lastAiDetectMs < 360) return;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) return;

  lastAiDetectMs = now;
  aiDetectBusy = true;
  aiModel.detect(video, 4, 0.46)
    .then((preds) => {
      const vw = video.videoWidth || 1;
      const vh = video.videoHeight || 1;
      state.aiBoxes = (preds || [])
        .filter((p) => p.class === "person")
        .map((p) => ({
          x: p.bbox[0] / vw,
          y: p.bbox[1] / vh,
          w: p.bbox[2] / vw,
          h: p.bbox[3] / vh,
        }));
    })
    .catch(() => {})
    .finally(() => { aiDetectBusy = false; });
}

function applyLanguage(lang) {
  const code = I18N[lang] ? lang : "zh";
  state.lang = code;
  try { localStorage.setItem(LANG_KEY, code); } catch (_) {}
  const t = I18N[code];
  if ($("sel-lang")) $("sel-lang").value = code;
  if ($("ui-brand-sub")) $("ui-brand-sub").textContent = t.brandSub;
  if ($("ui-brand-meta")) $("ui-brand-meta").textContent = t.brandMeta;
  if ($("ui-lbl-codename")) $("ui-lbl-codename").textContent = t.lblCodename;
  if ($("ui-lbl-party")) $("ui-lbl-party").textContent = t.lblParty;
  if ($("btn-guest-login")) $("btn-guest-login").textContent = t.btnGuest;
  if ($("btn-google-login")) $("btn-google-login").textContent = t.btnGoogle;
}

function getComputedWeaponStats(weaponId) {
  const base = WEAPON_MAP.get(weaponId) || DEFAULT_WEAPONS[0];
  const modsMap = state.equippedMods?.[weaponId] || {};
  const list = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];

  let dmgMult = 1;
  let spreadMult = 1;
  let recoilMult = 1;
  let reloadMult = 1;
  let magMult = 1;
  let rangeMult = 1;
  let extraZoom = 1;
  let extraWeight = 0;

  Object.keys(modsMap).forEach((slotKey) => {
    const attId = modsMap[slotKey];
    if (!attId) return;
    const att = list.find((a) => a.id === attId);
    if (!att || !att.mods) return;
    if (!isAttachmentAllowedForWeapon(base, slotKey, att)) return;
    extraWeight += Number(att.weight || 0);
    if (att.mods.dmgMult) dmgMult *= att.mods.dmgMult;
    if (att.mods.spreadMult) spreadMult *= att.mods.spreadMult;
    if (att.mods.recoilMult) recoilMult *= att.mods.recoilMult;
    if (att.mods.reloadMult) reloadMult *= att.mods.reloadMult;
    if (att.mods.magMult) magMult *= att.mods.magMult;
    if (att.mods.rangeMult) rangeMult *= att.mods.rangeMult;
    if (att.mods.zoom && att.mods.zoom > extraZoom) extraZoom = att.mods.zoom;
  });

  const maxZoomAllowed = base.cat === "pistol" || base.cat === "shotgun"
    ? 1
    : (base.cat === "lmg" ? 2 : 8);
  const clampedZoom = Math.min(extraZoom, maxZoomAllowed);
  const scopes = clampedZoom > 1
    ? Array.from(new Set([1, clampedZoom, ...base.scopes])).sort((a, b) => a - b)
    : base.scopes.slice();

  return {
    ...base,
    dmg: Math.round(base.dmg * dmgMult),
    mag: Math.max(1, Math.round(base.mag * magMult)),
    reloadMs: clamp(Math.round(base.reloadMs * reloadMult), 650, 5000),
    spread: Number((base.spread * spreadMult).toFixed(2)),
    recoil: Number((base.recoil * recoilMult).toFixed(2)),
    range: Math.round(base.range * rangeMult),
    weight: Number(Math.max(0.5, base.weight + extraWeight).toFixed(2)),
    scopes,
  };
}

function getSlotWeapon(slotIdx) {
  const id = state.loadoutIds[slotIdx];
  if (!id) return null;
  return getComputedWeaponStats(id);
}

function getCurrentWeapon() {
  const cur = getSlotWeapon(state.weaponIdx);
  if (cur) return cur;
  state.weaponIdx = 0;
  return getSlotWeapon(0) || DEFAULT_WEAPONS[0];
}

function makeCodenameDocId(name) {
  const norm = String(name || "").trim().toLowerCase();
  if (!norm) return "";
  return encodeURIComponent(norm).replace(/\./g, "%2E").slice(0, 80);
}

function readDeviceLoginLock() {
  try {
    const raw = localStorage.getItem(DEVICE_LOCK_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj.expiresAt !== "number" || nowMs() >= obj.expiresAt) {
      localStorage.removeItem(DEVICE_LOCK_KEY);
      return null;
    }
    return obj;
  } catch (_) {
    return null;
  }
}

function saveDeviceLoginLock(isGoogle, uid, codename) {
  try {
    const payload = {
      loginType: isGoogle ? "google" : "guest",
      uid: String(uid || ""),
      codename: String(codename || ""),
      normName: makeCodenameDocId(codename),
      expiresAt: nowMs() + DEVICE_LOCK_MS,
    };
    localStorage.setItem(DEVICE_LOCK_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function checkDeviceLoginLock(isGoogle, uid, codename) {
  const lock = readDeviceLoginLock();
  if (!lock) return { ok: true };

  const rem = fmtMMSS(lock.expiresAt - nowMs());
  const curType = isGoogle ? "google" : "guest";
  const lockTypeLabel = lock.loginType === "google" ? "Google 帳號" : "遊客";

  if (lock.loginType !== curType) {
    return {
      ok: false,
      error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：目前僅限以「${lockTypeLabel}」登入【${lock.codename}】，不可切換其他登入方式。`,
    };
  }
  if (isGoogle && lock.uid && uid && lock.uid !== uid) {
    return {
      ok: false,
      error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可切換其他 Google 帳號，請以原帳號【${lock.codename}】登入。`,
    };
  }
  if (lock.normName && lock.normName !== makeCodenameDocId(codename)) {
    return {
      ok: false,
      error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可更換代號，僅限以【${lock.codename}】登入。`,
    };
  }
  return { ok: true };
}

function refreshLobbyDeviceLockBanner() {
  const lock = readDeviceLoginLock();
  const errBox = $("boot-error-box");
  const input = $("input-codename");
  if (!lock) return;
  if (input && !input.value.trim()) input.value = lock.codename;
  if (errBox) {
    const rem = fmtMMSS(lock.expiresAt - nowMs());
    const typeTxt = lock.loginType === "google" ? "Google 帳號" : "遊客";
    errBox.classList.remove("hidden");
    errBox.textContent = `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：限以「${typeTxt}」登入【${lock.codename}】`;
  }
}

async function verifyAndBindCodename(isGoogle, uid, codename) {
  const docId = makeCodenameDocId(codename);
  if (!docId) return { ok: false, error: "請輸入有效的作戰代號" };
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) return { ok: true, codename };

  try {
    if (isGoogle && state.boundCodename) {
      if (makeCodenameDocId(state.boundCodename) !== docId) {
        if ($("input-codename")) $("input-codename").value = state.boundCodename;
        return {
          ok: false,
          error: `🔒 此 Google 帳號已綁定專屬代號【${state.boundCodename}】，無法更改為其他名字。`,
        };
      }
    }

    const nameRef = fb.doc(db, "codenames", docId);
    const snap = await fb.getDoc(nameRef);
    if (snap.exists()) {
      const data = snap.data() || {};
      if (!isGoogle) {
        return {
          ok: false,
          error: `🚫 代號【${data.codename || codename}】已被 Google 帳號綁定，遊客無法使用！`,
        };
      }
      if (data.ownerUid && data.ownerUid !== uid) {
        return {
          ok: false,
          error: `🚫 代號【${data.codename || codename}】已被其他 Google 帳號綁定，請更換其他代號！`,
        };
      }
      state.boundCodename = data.codename || codename;
      return { ok: true, codename: state.boundCodename };
    }

    if (isGoogle) {
      await fb.setDoc(nameRef, {
        ownerUid: uid,
        codename,
        normName: docId,
        isGoogle: true,
        boundAt: nowMs(),
      });
      state.boundCodename = codename;
    }

    return { ok: true, codename };
  } catch (err) {
    return {
      ok: false,
      error: `⚠️ 無法驗證代號綁定狀態（${err?.code || "連線異常"}），請稍後重試`,
    };
  }
}

function showToast(msg, dur = 2000) {
  const box = $("toast-box");
  if (!box || !msg) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  while (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => { el.remove(); }, dur);
}

function showLobbyError(msg) {
  const errBox = $("boot-error-box");
  if (errBox) {
    errBox.classList.remove("hidden");
    errBox.textContent = msg;
  }
  showToast(msg, 3200);
}

function openModal(id) {
  const bd = $("modal-backdrop");
  if (!bd) return;
  bd.style.zIndex = "1200";
  bd.classList.remove("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.toggle("hidden", m.id !== id));
}

function closeAllModals() {
  const bd = $("modal-backdrop");
  if (!bd) return;
  bd.classList.add("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
}

async function initFirebase() {
  const pill = $("server-pill");
  const pillText = $("server-pill-text");
  const errBox = $("boot-error-box");

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    ]);
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    auth = authMod.getAuth(app);
    db = fsMod.getFirestore(app);
    fb = { ...authMod, ...fsMod };

    if (pill) { pill.classList.remove("err"); pill.classList.add("ok"); }
    if (pillText) pillText.textContent = "GLOBAL SERVER v9.6 3D · CLOUD ONLINE";
    if (errBox && !readDeviceLoginLock()) errBox.classList.add("hidden");
    if (state.mockChecked && $("btn-google-login")) $("btn-google-login").disabled = false;
    return true;
  } catch (err) {
    if (pill) pill.classList.add("err");
    if (pillText) pillText.textContent = "CLOUD CONNECT FAILED · LOCAL FALLBACK";
    if (errBox) {
      errBox.classList.remove("hidden");
      errBox.textContent = `⚠️ 雲端連線失敗（${err?.message || "網路異常"}），已暫時切換本機模式。`;
    }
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
    state.kills = Number(d.kills || 0);
    state.deaths = Number(d.deaths || 0);
    state.points = Number(d.points || 0);
    state.coins = Number(d.coins || 0);
    state.rockets = typeof d.rockets === "number" ? d.rockets : 1;
    state.revives = Number(d.revives || 0);
    state.lotteryTicketMonth = String(d.lotteryTicketMonth || "");
    state.hasRiotShield = Boolean(d.hasRiotShield);
    state.maxArmorHp = Number(d.maxArmorHp || MAX_ARMOR_HP);
    state.armorHp = d.armorHp != null ? clamp(Number(d.armorHp), 0, state.maxArmorHp) : state.maxArmorHp;
    state.helmetTier = Number(d.helmetTier || 0);
    state.helmetHp = Number(d.helmetHp || 0);
    state.helmetMaxHp = Number(d.helmetMaxHp || 0);
    state.inv = normalizeInv(d.inv);
    if (d.quickThrowables && typeof d.quickThrowables === "object") {
      state.quickThrowables = {
        flash: Math.max(0, Number(d.quickThrowables.flash || 0)),
        smoke: Math.max(0, Number(d.quickThrowables.smoke || 0)),
        frag: Math.max(0, Number(d.quickThrowables.frag || 0)),
      };
    }
    if (d.daily && typeof d.daily === "object") state.daily = d.daily;
    state.bagTier = Math.max(1, Number(d.bagTier || 1));
    state.maxBagWeight = Math.max(35, Number(d.maxBagWeight || 35));
    state.lootBag = Array.isArray(d.lootBag) ? d.lootBag : [];
    state.stash = Array.isArray(d.stash) ? d.stash : [];
    if (d.appearance && typeof d.appearance === "object") {
      state.appearance = { ...DEFAULT_APPEARANCE, ...d.appearance };
    }
    state.starterClaimed = Boolean(d.starterClaimed);

    state.blueprints = (d.blueprints && typeof d.blueprints === "object") ? { ...d.blueprints } : {};
    state.uniBlueprints = Number(d.uniBlueprints || 0);
    state.brokenBlueprints = Math.max(0, Number(d.brokenBlueprints || 0));
    state.tierBlueprints = (d.tierBlueprints && typeof d.tierBlueprints === "object")
      ? {
          t1: Number(d.tierBlueprints.t1 || 0),
          t2: Number(d.tierBlueprints.t2 || 0),
          t3: Number(d.tierBlueprints.t3 || 0),
          t4: Number(d.tierBlueprints.t4 || 0),
          t5: Number(d.tierBlueprints.t5 || 0),
        }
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
      const LEGACY_STARTERS = new Set(["SN01", "L01"]);
      const cleanedOwned = (Array.isArray(d.ownedWeapons) ? d.ownedWeapons : [])
        .filter((id) => !LEGACY_STARTERS.has(id));
      state.ownedWeapons = Array.from(new Set([...STARTER_LOADOUT_IDS, ...cleanedOwned]));
      state.loadoutIds = STARTER_LOADOUT_IDS.slice();
      state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
      state.starterMigratedV92 = true;
    } else {
      state.starterMigratedV92 = true;
      if (Array.isArray(d.ownedWeapons) && d.ownedWeapons.length > 0) {
        state.ownedWeapons = Array.from(new Set([...STARTER_LOADOUT_IDS, ...d.ownedWeapons]));
      }
      if (Array.isArray(d.loadoutIds) && d.loadoutIds.length === 3) {
        state.loadoutIds = d.loadoutIds.map((id, idx) => {
          if (idx === 1 && id == null) return null;
          return WEAPON_MAP.has(id) ? id : STARTER_LOADOUT_IDS[idx];
        });
        if (isHeavyWeapon(WEAPON_MAP.get(state.loadoutIds[0]))) state.loadoutIds[1] = null;
        state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
      }
    }
    return { cloudClaimed: state.starterClaimed };
  } catch (_) {
    return { cloudClaimed: false };
  } finally {
    acLoadingCloud = false;
    captureAcLedger();
  }
}

function getLocalSessionStorageKey(uid) {
  return `ar_active_session_${uid}`;
}

function detachSessionGuard() {
  if (unsubSelfSession) {
    try { unsubSelfSession(); } catch (_) {}
    unsubSelfSession = null;
  }
}

function forceKickDuplicateSession(reason) {
  if (!state.inGame) return;
  showToast(`🚫 ${reason}`, 4200);
  logoutToLobby(true);
  const errBox = $("boot-error-box");
  if (errBox) {
    errBox.classList.remove("hidden");
    errBox.textContent = `🚫 ${reason}`;
  }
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
      if (d.sessionId && d.sessionId !== state.sessionId) {
        forceKickDuplicateSession("偵測到帳號已在其他裝置登入，本裝置已強制登出！");
      }
    }, () => {});
  } catch (_) {}
}

window.addEventListener("storage", (e) => {
  if (!state.inGame || !state.uid) return;
  if (e.key === getLocalSessionStorageKey(state.uid) && e.newValue && e.newValue !== state.sessionId) {
    forceKickDuplicateSession("偵測到同帳號已於其他分頁登入，本分頁已強制登出！");
  }
});

function runGpsMockCheck() {
  const box = $("mock-box");
  const title = $("mock-title");
  const sub = $("mock-sub");
  const btnGuest = $("btn-guest-login");
  const btnGoogle = $("btn-google-login");

  if (box) box.className = "mock-box checking";
  if (title) title.textContent = "🛡️ 反假造定位檢測：偵測中…";
  if (sub) sub.textContent = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";

  const unlockLogin = (msgTitle, msgSub) => {
    state.mockChecked = true;
    if (box) box.className = "mock-box safe";
    if (title) title.textContent = msgTitle;
    if (sub) sub.textContent = msgSub;
    if (btnGuest) btnGuest.disabled = false;
    if (btnGoogle) btnGoogle.disabled = !auth;
  };

  let settled = false;
  const fallbackTimer = setTimeout(() => {
    if (settled) return;
    settled = true;
    unlockLogin("🛡️ 定位檢測完成（室內預設座標）", "尚未取得戶外 GPS 鎖定，可直接部署體驗室內測試功能。");
  }, 3500);

  if (!navigator.geolocation) {
    clearTimeout(fallbackTimer);
    settled = true;
    unlockLogin("🛡️ 裝置未支援 GPS（室內模式）", "將使用預設座標進行室內訓練與測試副本。");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      state.lat = pos.coords.latitude;
      state.lng = pos.coords.longitude;
      state.accuracy = Math.max(3, pos.coords.accuracy || 15);
      state.hasGps = true;
      unlockLogin("🛡️ 反假造定位檢測：通過", `已鎖定真實定位（誤差 ±${Math.round(state.accuracy)}m）`);
    },
    () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      unlockLogin("🛡️ 定位未授權（室內預設座標）", "可先以預設座標進入體驗，於戶外開啟定位即可參與公園副本。");
    },
    { enableHighAccuracy: true, timeout: 3200, maximumAge: 10000 }
  );
}

function startGpsWatch() {
  if (!navigator.geolocation) return;
  navigator.geolocation.watchPosition(
    (pos) => {
      const acc = pos.coords.accuracy || 20;
      if (acc > 95) { state.gpsDropped += 1; return; }
      const now = nowMs();
      const nLat = pos.coords.latitude;
      const nLng = pos.coords.longitude;

      if (state.lastGpsLat != null && state.lastGpsMs > 0) {
        const dtSec = Math.max(0.25, (now - state.lastGpsMs) / 1000);
        const movedM = distMeters(state.lastGpsLat, state.lastGpsLng, nLat, nLng);
        const calcKmh = (movedM / dtSec) * 3.6;

        if (acc <= 35 && movedM >= 60 && calcKmh > TELEPORT_VIOLATION_KMH) {
          recordAntiCheatViolation(`精準跳點速度異常 (${Math.round(calcKmh)} km/h > ${TELEPORT_VIOLATION_KMH})`);
          return;
        }

        const rawKmh = typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : calcKmh;
        state.speedKmh = state.speedKmh * 0.55 + Math.min(220, rawKmh) * 0.45;

        if (movedM >= 1.2 || state.speedKmh >= 2.2) {
          state.movingUntil = now + 1800;
        }

        const inVehicleRange = state.speedKmh >= VEHICLE_SHIELD_MIN_KMH && state.speedKmh <= TELEPORT_VIOLATION_KMH;
        if (inVehicleRange && !state.vehicleShieldOn) {
          state.vehicleShieldOn = true;
          showToast(`🚗 偵測載具移動 (${Math.round(state.speedKmh)} km/h)：已自動開啟保護裝置`, 2200);
        } else if (!inVehicleRange && state.vehicleShieldOn) {
          state.vehicleShieldOn = false;
        }
      }

      state.lastGpsLat = nLat;
      state.lastGpsLng = nLng;
      state.lastGpsMs = now;
      state.lat = nLat;
      state.lng = nLng;
      state.accuracy = Math.max(3, acc);
      state.hasGps = true;

      if (now - lastSiteRefreshMs > 20000) {
        lastSiteRefreshMs = now;
        refreshNearbyParkSites(state.lat, state.lng, false).then(() => syncDungeonMapPins());
      }
    },
    () => {},
    { enableHighAccuracy: true, maximumAge: 2500, timeout: 8000 }
  );
}

async function startCamera() {
  const video = $("cam-video");
  if (!video || !navigator.mediaDevices?.getUserMedia) return;
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    video.srcObject = cameraStream;
    await video.play().catch(() => {});
  } catch (_) {
    showToast("📷 未開啟相機權限，已切換暗黑戰術背景", 2200);
  }
}

function stopCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} });
    cameraStream = null;
  }
  const video = $("cam-video");
  if (video) video.srcObject = null;
}

function sampleCoverCamera(now) {
  state.coverSystemEnabled = true;
  if (now - lastCoverSampleMs < 260) return;
  lastCoverSampleMs = now;

  const video = $("cam-video");
  if (!video || video.readyState < 2 || !cameraStream) {
    state.inCover = false;
    return;
  }

  if (!coverSampleCanvas) {
    coverSampleCanvas = document.createElement("canvas");
    coverSampleCanvas.width = 16;
    coverSampleCanvas.height = 12;
    coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!coverSampleCtx) return;

  try {
    coverSampleCtx.drawImage(video, 0, 0, 16, 12);
    const data = coverSampleCtx.getImageData(0, 0, 16, 12).data;
    let sum = 0;
    let sumSq = 0;
    const n = 16 * 12;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sum += lum;
      sumSq += lum * lum;
    }
    const mean = sum / n;
    const variance = Math.max(0, sumSq / n - mean * mean);
    const stdDev = Math.sqrt(variance);

    const blocked = mean < 24 || (mean < 52 && stdDev < 9);
    const wasInCover = state.inCover;

    if (blocked) {
      state.inCover = true;
      state.peeking = false;
    } else {
      if (wasInCover) {
        state.peekUntil = now + 2600;
      }
      state.inCover = false;
      state.peeking = now < state.peekUntil || state.firing;
    }
  } catch (_) {}
}

function computeCameraOrientation3D(ev) {
  const degToRad = Math.PI / 180;
  const betaRad = ((typeof ev.beta === "number" ? ev.beta : 90) * degToRad);
  const gammaRad = ((typeof ev.gamma === "number" ? ev.gamma : 0) * degToRad);

  const vU = -Math.cos(betaRad) * Math.cos(gammaRad);
  const pitch = clamp((Math.asin(clamp(vU, -1, 1)) * 180) / Math.PI, -65, 65);

  if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
    state.sensorSrc = "iOS 3D Compass";
    return { heading: normDeg(ev.webkitCompassHeading), pitch };
  }
  if (typeof ev.alpha !== "number" || Number.isNaN(ev.alpha)) {
    return { heading: null, pitch };
  }

  const alphaRad = ev.alpha * degToRad;
  const cA = Math.cos(alphaRad);
  const sA = Math.sin(alphaRad);
  const sB = Math.sin(betaRad);
  const cG = Math.cos(gammaRad);
  const sG = Math.sin(gammaRad);

  const vE = -cA * sG - sA * sB * cG;
  const vN = -sA * sG + cA * sB * cG;
  const horizMag2 = vE * vE + vN * vN;

  if (horizMag2 < 0.025) {
    return { heading: null, pitch };
  }

  const heading = normDeg((Math.atan2(vE, vN) * 180) / Math.PI);
  state.sensorSrc = ev.absolute ? "3D Matrix Abs" : "3D Matrix Rel";
  return { heading, pitch };
}

let sensorsBound = false;
let hasAbsoluteOrientation = false;
async function startOrientationSensors() {
  if (sensorsBound) return;
  sensorsBound = true;

  const applyOrientation = (ev, isAbsEvent) => {
    if (isAbsEvent) hasAbsoluteOrientation = true;
    if (!isAbsEvent && hasAbsoluteOrientation && typeof ev.webkitCompassHeading !== "number") return;

    const res = computeCameraOrientation3D(ev);
    if (res.heading != null) {
      const targetHead = normDeg(res.heading + state.compassOffset);
      if (state.smoothHeading == null) {
        state.smoothHeading = targetHead;
      } else {
        const d = diffDeg(targetHead, state.smoothHeading);
        if (Math.abs(d) >= 0.35) {
          const factor = Math.abs(d) > 20 ? 0.38 : 0.18;
          state.smoothHeading = normDeg(state.smoothHeading + d * factor);
        }
      }
      state.heading = state.smoothHeading;
    }

    if (typeof res.pitch === "number" && !Number.isNaN(res.pitch)) {
      if (state.smoothPitch == null) {
        state.smoothPitch = res.pitch;
      } else {
        const dp = res.pitch - state.smoothPitch;
        if (Math.abs(dp) >= 0.2) {
          state.smoothPitch += dp * 0.22;
        }
      }
      state.pitch = state.smoothPitch;
    }
  };

  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res === "granted") window.addEventListener("deviceorientation", (ev) => applyOrientation(ev, false), true);
    } else {
      window.addEventListener("deviceorientationabsolute", (ev) => applyOrientation(ev, true), true);
      window.addEventListener("deviceorientation", (ev) => applyOrientation(ev, false), true);
    }
  } catch (_) {}

  window.addEventListener("devicemotion", (ev) => {
    const a = ev.acceleration;
    if (!a) return;
    const mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    if (mag >= 1.65) {
      state.movingUntil = Math.max(state.movingUntil, nowMs() + 900);
    }
  }, { passive: true });

  let dragX = null;
  let dragY = null;
  const gs = $("game-screen");
  gs?.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, select, .modal, .rocket-wheel-panel, .map-overlay, .hud-top, .hud-bottom")) return;
    dragX = e.clientX;
    dragY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (dragX == null) return;
    const dx = e.clientX - dragX;
    const dy = e.clientY - dragY;
    dragX = e.clientX;
    dragY = e.clientY;
    state.heading = normDeg(state.heading - dx * 0.25);
    state.smoothHeading = state.heading;
    state.pitch = clamp(state.pitch + dy * 0.18, -65, 65);
    state.smoothPitch = state.pitch;
    if (state.sensorSrc === "待機中") state.sensorSrc = "觸控拖曳";
  });
  window.addEventListener("pointerup", () => { dragX = null; dragY = null; });
}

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

function isProtectionActive(now = nowMs()) {
  return Boolean(state.shieldOn || state.vehicleShieldOn || now < state.forcedShieldUntil);
}

function isManualUnlockableShield(now = nowMs()) {
  return Boolean(state.shieldOn && !state.vehicleShieldOn && now >= state.forcedShieldUntil);
}

// ── 受擊判定（支援無敵模式、NPC對話/任務免PvP傷害、PvP/PvE脫戰冷卻、測試載具陣亡立即還原） ──
function applyPlayerDamage(rawDmg, attackerName = "敵方火力", hitZone = "torso", opts = {}) {
  const now = nowMs();
  if (!state.inGame || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) return;
  if (state.devTestMode && state.devGodMode) return;
  if (isProtectionActive(now)) return;

  if (opts.isPvp && isNpcSafeModeActive()) return;

  if (state.inCover && !state.peeking && !opts.isExplosive) {
    return;
  }

  if (opts.isPvp) {
    state.stashCombatLockUntil = Math.max(state.stashCombatLockUntil, now + STASH_COMBAT_LOCK_MS);
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  } else if (!opts.fromTestVehicle && !state.dungeon?.site?.isTest) {
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  }

  let dmg = Math.max(1, Math.round(rawDmg));

  if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const blocked = Math.min(state.riotHp, Math.round(dmg * 0.85));
    state.riotHp -= blocked;
    dmg = Math.max(1, dmg - blocked);
    playTone("ricochet");
    if (state.riotHp <= 0) {
      state.riotHp = 0;
      state.riotActive = false;
      state.riotBrokenUntil = now + RIOT_BROKEN_CD_MS;
      showToast("💥 防爆盾已破盾！須等 5 分鐘後才自動回復", 2600);
    }
  } else if (hitZone === "head") {
    if (state.helmetHp > 0 && state.helmetTier > 0) {
      const hMeta = HELMET_TIERS[state.helmetTier] || HELMET_TIERS[1];
      const hAbsorb = Math.min(state.helmetHp, Math.round(dmg * hMeta.reduce));
      state.helmetHp -= hAbsorb;
      dmg = Math.max(1, dmg - hAbsorb);
      playTone("ricochet");
      if (state.helmetHp <= 0) {
        state.helmetHp = 0;
        state.helmetTier = 0;
        showToast("🪖 頭盔已破碎！後續爆頭將造成真實傷害", 2200);
      }
    } else {
      dmg = Math.round(dmg * 2.0);
      playTone("hurt");
    }
  } else if (hitZone === "limb") {
    dmg = Math.max(1, Math.round(dmg * 0.85));
    state.crippledUntil = Math.max(state.crippledUntil || 0, now + 4000);
    playTone("hurt");
  } else {
    if ((state.armorHp || 0) > 0) {
      const armorNeed = Math.round(dmg * 0.7);
      const armorLost = Math.min(state.armorHp, armorNeed);
      state.armorHp -= armorLost;
      const leftoverArmorGap = armorNeed - armorLost;
      dmg = Math.max(1, Math.round(dmg * 0.3) + leftoverArmorGap);
      playTone("ricochet");
    } else {
      playTone("hurt");
    }
  }

  state.hp = Math.max(0, state.hp - dmg);
  state.hurtUntil = now + 260;
  if (isTacMapOpen()) showMapAlert(`⚠️ 遭受 ${attackerName} 攻擊 (-${dmg} HP)！點此返回戰場`);

  if (state.hp <= 0) {
    if (!state.inDungeon && (opts.fromTestVehicle || hasActiveTestVehicle())) {
      restoreTestVehicleSession(false);
      return;
    }

    if (!state.dungeon?.site?.isTest) state.deaths += 1;
    state.firing = false;
    state.riotActive = false;
    state.heldThrowable = null;
    state.fragEquipped = false;
    state.rocketEquipped = false;
    $("rocket-wheel-panel")?.classList.add("hidden");

    if (state.inDungeon && state.dungeon) {
      state.dungeon.spectating = true;
      state.dungeon.wipeEndAt = now + 5000;
      showToast(`💀 你在副本中遭 ${attackerName} 擊倒！進入 5 秒搶救倒數`, 2400);
    } else {
      state.deadUntil = now + RESPAWN_MS;
      showToast(`💀 遭 ${attackerName} 擊倒！等待重生或使用復活卷`, 2600);
    }
  }
  updateHudDom();
  syncSelf(true);
}

function getCurrentZoom() {
  if (state.rocketEquipped || state.heldThrowable) return 1;
  const w = getCurrentWeapon();
  if (w.cat === "shotgun") return 1;
  return w.scopes[state.scopeIdx % w.scopes.length] || 1;
}

// ── V9.6 中央下方重武距離滑軌（僅火箭筒／40mm榴彈顯示；手榴彈已取消滑輪改仰角控距） ──
function syncDistanceWheelPanel() {
  const panel = $("rocket-wheel-panel");
  if (!panel) return;
  const w = getCurrentWeapon();
  const isLauncher = w?.cat === "launcher";
  const show = !state.heldThrowable && Boolean(state.rocketEquipped || isLauncher);
  panel.classList.toggle("hidden", !show);
  if (!show) return;

  if ($("rw-tag")) $("rw-tag").textContent = w?.ammo === "40mm" ? "💥 榴彈" : "🚀 射距";
  setActiveWheelDist(state.rocketDist);
}

function setActiveWheelDist(val) {
  state.rocketDist = clamp(Math.round(Number(val) || 0), 0, RADAR_RANGE_M);
  if ($("rw-readout")) $("rw-readout").textContent = `${state.rocketDist}m`;
  if ($("rw-range")) $("rw-range").value = String(state.rocketDist);
  $("rw-warn")?.classList.toggle("hidden", state.rocketDist > ROCKET_BLAST_M);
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
    btn.className = "w-chip"
      + (!state.rocketEquipped && !state.heldThrowable && state.weaponIdx === idx && !isLockedSlot ? " active" : "")
      + (isLockedSlot ? " locked" : "");

    if (isLockedSlot) {
      btn.disabled = true;
      btn.innerHTML = `<span class="wp-name">2 重武占用</span><span class="wp-range">單主武</span>`;
    } else {
      const baseName = `${w.id} ${w.name.split(" ")[0]}`.slice(0, 10);
      btn.innerHTML = `<span class="wp-name">${slotLabels[idx]} ${escHtml(baseName)}</span><span class="wp-range">${w.range}m</span>`;
      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        if (state.riotActive && idx !== 2) {
          showToast("🛡️ 舉盾狀態下僅能使用副武器（手槍）", 1400);
          return;
        }
        const changed = state.weaponIdx !== idx || Boolean(state.heldThrowable) || Boolean(state.rocketEquipped);
        state.rocketEquipped = false;
        state.heldThrowable = null;
        state.fragEquipped = false;
        state.weaponIdx = idx;
        state.spreadDeg = w.spread;
        if (changed) {
          startWeaponEquip(w, false);
          playTone("reload");
        }
        syncDistanceWheelPanel();
        renderWeaponStrip();
        updateHudDom();
      });
    }
    strip.appendChild(btn);
  }
}

function startReload() {
  const now = nowMs();
  if (state.rocketEquipped || state.heldThrowable || state.reloadingUntil > now) return;
  if (now < (state.equipUntil || 0) || now < (state.actionFx?.endAt || 0)) return;
  const w = getCurrentWeapon();
  const need = w.mag - (state.ammo[state.weaponIdx] || 0);
  if (need <= 0) return;
  const reserve = state.devTestMode
    ? 9999
    : (w.ammo === "rocket" ? Number(state.rockets || 0) : Number(state.ammoReserve?.[w.ammo] || 0));
  if (reserve <= 0) {
    showToast(`⚠️ ${w.ammo.toUpperCase()} 備彈已耗盡，請至商店購買彈藥`, 1600);
    return;
  }
  const adrB = getActiveAdrenaline(state, now) === "adrB";
  const dur = Math.round(w.reloadMs * (adrB ? 0.7 : 1));
  state.reloadingUntil = now + dur;
  playTone("reload");
  advanceTutorialIf(1);
  updateHudDom();
}

// ── V9.6 統一投擲物手持、鏡頭仰俯角控距 (2~30m) 與目標鎖定（破片/煙霧方圓 1m；閃光前 2m） ──
function equipThrowable(type) {
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode && (qt[type] || 0) <= 0) {
    showToast(`${labelMap[type] || "道具"} 快捷欄已空！請開啟包包補充（快捷上限 6 顆）`, 1800);
    return;
  }
  state.heldThrowable = type;
  state.lastThrowableType = type;
  state.fragEquipped = type === "frag";
  state.rocketEquipped = false;
  state.reloadingUntil = 0;
  state.scopeIdx = 0;
  state.firing = false;
  state.equipMs = 260;
  state.equipUntil = nowMs() + 260;
  syncDistanceWheelPanel();
  renderWeaponStrip();
  updateHudDom();
  showToast(`${labelMap[type]}已手持：調整鏡頭仰角控距 (2~30m)，按射擊鍵投出`, 1600);
}

function computeThrowSolution(type, now, applyRandomOffset = false) {
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const projected = getProjectedTargets(state, cw, ch, getCurrentZoom(), now);
  let best = null;
  let bestErr = 95;
  for (const t of projected) {
    if (t.dead || t.isAlly) continue;
    const err = Math.hypot(t.sx - cw / 2, t.sy - ch / 2);
    if (err < bestErr) {
      bestErr = err;
      best = t;
    }
  }

  if (best && best.dist <= THROW_MAX_M) {
    const tLat = best.raw.dispLat ?? best.raw.lat;
    const tLng = best.raw.dispLng ?? best.raw.lng;
    const lockedName = best.raw.name || best.raw.codename || "目標";
    if (type === "flash") {
      const distM = clamp(Math.round(best.dist - 2), 2, THROW_MAX_M);
      const bear = bearingDeg(state.lat, state.lng, tLat, tLng);
      const dest = offsetLatLng(state.lat, state.lng, distM, bear);
      return { distM, lat: dest.lat, lng: dest.lng, lockedName };
    }
    // 破片手榴彈／煙霧彈：指到目標物時直接投擲到目標物方圓 1m 內的地點
    const jitterR = applyRandomOffset ? (Math.random() * 1.0) : 0;
    const dest = jitterR > 0.01 ? offsetLatLng(tLat, tLng, jitterR, Math.random() * 360) : { lat: tLat, lng: tLng };
    return { distM: clamp(Math.round(best.dist), 2, THROW_MAX_M), lat: dest.lat, lng: dest.lng, lockedName };
  }

  const distM = calcPitchThrowDist(state.pitch);
  const dest = offsetLatLng(state.lat, state.lng, distM, state.heading);
  return { distM, lat: dest.lat, lng: dest.lng, lockedName: "" };
}

function throwGrenade(type) {
  const now = nowMs();
  if (isProtectionActive(now)) {
    showToast("🛡️ 自動保護啟動中，無法投擲", 1400);
    return false;
  }
  if (state.inCover && !state.peeking) {
    showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再投擲", 1500);
    return false;
  }

  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  if (!state.devTestMode) {
    if ((qt[type] || 0) <= 0) {
      showToast(`${labelMap[type] || "道具"} 快捷欄已空！請開啟包包補充（快捷上限 6 顆）`, 1800);
      return false;
    }
    if (!(type === "flash" && state.tutorial.active)) {
      qt[type] = Math.max(0, (qt[type] || 0) - 1);
    }
  }
  if (type === "flash") advanceTutorialIf(3);

  const sol = computeThrowSolution(type, now, true);
  state.flyingGrenades.push({
    type,
    fromLat: state.lat,
    fromLng: state.lng,
    lat: sol.lat,
    lng: sol.lng,
    pitch: state.pitch,
    startMs: now,
    detonateAt: now + THROW_FUSE_MS,
  });
  playTone("hit");
  showToast(
    sol.lockedName
      ? `${labelMap[type]}投向 ${sol.lockedName} (${sol.distM}m · 1s引爆)`
      : `${labelMap[type]}投出 (${sol.distM}m · 1s引爆)`,
    1200
  );
  updateHudDom();
  syncSelf(true);
  return true;
}

// ── 開火判定（防切槍秒打、手持三種投擲物投後 -50% 切回槍械、霰彈 8 散射、NPC 保護） ──
function fireOneShot() {
  const now = nowMs();
  const ac = getAcLockState();
  if (ac.locked) { showToast(ac.reason, 1600); state.firing = false; return; }
  if (isProtectionActive(now)) {
    showToast("🛡️ 自動保護啟動中，無法開火", 1400);
    state.firing = false;
    return;
  }
  if (state.inCover && !state.peeking) {
    showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再開火", 1500);
    state.firing = false;
    return;
  }
  if (now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) {
    state.firing = false;
    return;
  }
  if (now < (state.actionFx?.endAt || 0) || now < (state.equipUntil || 0)) {
    return;
  }

  // 手持煙霧彈／閃光彈／破片手榴彈：按射擊投出 → 自動以 -50% 時間切回槍械
  if (state.heldThrowable) {
    const gType = state.heldThrowable;
    const ok = throwGrenade(gType);
    if (ok) triggerWeaponFireFx(gType, getSoundStyle());
    state.heldThrowable = null;
    state.fragEquipped = false;
    state.firing = false;
    startWeaponEquip(getCurrentWeapon(), true);
    syncDistanceWheelPanel();
    renderWeaponStrip();
    updateHudDom();
    return;
  }

  const w = getCurrentWeapon();

  if (state.rocketEquipped || w.cat === "launcher") {
    const intervalMs = 60000 / Math.max(16, w.rpm);
    if (now - state.lastShotMs < intervalMs) return;
    if (!state.devTestMode) {
      if (state.rocketEquipped || w.ammo === "rocket") {
        if (state.rockets <= 0) { showToast("🚀 反裝甲火箭彈不足，請至商店購買", 1600); state.rocketEquipped = false; syncDistanceWheelPanel(); return; }
        state.rockets -= 1;
      } else {
        if ((state.ammo[state.weaponIdx] || 0) <= 0) { playTone("empty"); startReload(); return; }
        state.ammo[state.weaponIdx] -= 1;
      }
    }
    state.lastShotMs = now;
    const dest = offsetLatLng(state.lat, state.lng, state.rocketDist, state.heading);
    const travelMs = clamp(state.rocketDist * 18, 220, 1900);
    state.flyingRockets.push({
      fromLat: state.lat, fromLng: state.lng, lat: dest.lat, lng: dest.lng,
      startMs: now, detonateAt: now + travelMs,
      isGl: w.ammo === "40mm",
    });
    playGunshot("rocket");
    triggerWeaponFireFx(w.ammo === "40mm" ? "gl" : "rocket", getSoundStyle());
    if (state.rocketEquipped) state.rocketEquipped = false;
    state.firing = false;
    syncDistanceWheelPanel();
    renderWeaponStrip();
    updateHudDom();
    syncSelf(true);
    return;
  }

  const intervalMs = 60000 / Math.max(16, w.rpm);
  if (now - state.lastShotMs < intervalMs) return;
  if (state.reloadingUntil > now) return;
  if ((state.ammo[state.weaponIdx] || 0) <= 0) {
    playTone("empty");
    startReload();
    return;
  }

  state.lastShotMs = now;
  state.peekUntil = Math.max(state.peekUntil, now + 1500);
  if (!state.devTestMode) state.ammo[state.weaponIdx] -= 1;
  playGunshot(w.modelId || w.id);
  triggerWeaponFireFx(w.modelId || w.id, getSoundStyle());
  advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = getCurrentZoom();
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const effSpread = calcEffectiveSpreadDeg(state, w, zoom, now);
  const spreadPx = clamp(effSpread * (cw / (58 / zoom)), 8, Math.min(cw, ch) * 0.42);
  const mz = getWeaponMuzzlePos(cw, ch, w.modelId || w.id, zoom, state.riotActive, state.leftHand);

  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  const apBoost = now < (state.apAmmoUntil || 0) ? 1.5 : 1;
  const ammoInfo = window.WeaponDB?.getAmmo?.(w.ammo) || { vehicleDmgMult: 0.35 };

  const isShotgun = w.cat === "shotgun";
  const pelletCount = isShotgun ? 8 : 1;
  const basePelletDmg = isShotgun ? Math.max(4, Math.round((w.dmg / pelletCount) * 1.25)) : w.dmg;
  const pvpBatch = new Map();
  let playedHitSound = false;
  let blockedNpcSafeTip = false;

  for (let pIdx = 0; pIdx < pelletCount; pIdx++) {
    const ang = isShotgun
      ? ((pIdx / pelletCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55)
      : (Math.random() * Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * spreadPx;
    const hitX = chPos.x + Math.cos(ang) * rad;
    const hitY = chPos.y + Math.sin(ang) * rad;

    let bestHit = null;
    for (const t of projected) {
      if (t.dead || t.isAlly || t.dist > w.range) continue;
      if (t.isMob && (t.raw.hp ?? 0) <= 0) continue;
      if (t.isVehicle && (t.raw.hp ?? 0) <= 0) continue;
      const x0 = t.sx - t.w / 2;
      const y0 = t.sy - t.h / 2;
      if (hitX >= x0 && hitX <= x0 + t.w && hitY >= y0 && hitY <= y0 + t.h) {
        if (!bestHit || t.dist < bestHit.dist) bestHit = t;
      }
    }

    if (!bestHit) {
      if (!isShotgun || pIdx % 2 === 0) {
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
          color: "rgba(226,232,240,0.42)", label: "", endMs: now + 150,
        });
      }
      continue;
    }

    const topY = bestHit.sy - bestHit.h / 2;
    const relY = (hitY - topY) / Math.max(1, bestHit.h);
    const zone = bestHit.isVehicle ? "torso" : (relY <= 0.26 ? "head" : (relY >= 0.68 ? "limb" : "torso"));
    const zoneMult = zone === "head" ? (w.headMult || 2.0) : (zone === "limb" ? (w.limbMult || 0.75) : 1.0);
    const dmg = Math.max(1, Math.round(basePelletDmg * zoneMult));
    const zoneTag = zone === "head" ? "💥爆頭" : (zone === "limb" ? "🦵四肢" : "🎯軀幹");

    if (bestHit.isVehicle) {
      if (!bestHit.raw.isTestEntity) {
        state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      }
      const vehDmg = Math.max(1, Math.round(dmg * (ammoInfo.vehicleDmgMult || 0.35) * apBoost));
      const res = damageArmoredVehicle(bestHit.raw, vehDmg, apBoost > 1, now);
      if (res.hit) {
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
          color: res.armored ? "#38bdf8" : "#fb923c",
          label: (!isShotgun || pIdx === 0) ? (res.armored ? `🛡️-${res.effDmg}` : `-${res.effDmg}`) : "",
          endMs: now + 240,
        });
        if (!playedHitSound && !res.armored) { playTone("hit"); playedHitSound = true; }
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      if (!state.dungeon?.site?.isTest) {
        state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      }
      recordMobAggro(mob, state.uid, now);
      let eff = dmg;
      if (zone === "limb") {
        if (!playedHitSound) { playTone("hit"); playedHitSound = true; }
      } else if ((mob.armor || 0) > 0) {
        const armorDmg = Math.round(dmg * apBoost);
        const absorb = Math.min(mob.armor, Math.round(armorDmg * 0.7));
        mob.armor -= absorb;
        eff = Math.max(1, armorDmg - absorb);
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
      } else if (!playedHitSound) {
        playTone(zone === "head" ? "headshot" : "hit");
        playedHitSound = true;
      }
      mob.hp = Math.max(0, mob.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"),
        label: isShotgun ? `-${eff}` : `${zoneTag} -${eff}`,
        endMs: now + 240,
      });
      if (mob.hp <= 0) {
        playTone("kill");
        if (!state.dungeon?.site?.isTest) state.kills += 1;
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      if (zone === "limb") {
        if (!playedHitSound) { playTone("hit"); playedHitSound = true; }
      } else if (tgt.riotActive && tgt.riotHp > 0 && zone !== "head") {
        const absorb = Math.min(tgt.riotHp, Math.round(dmg * apBoost));
        tgt.riotHp -= absorb;
        eff = Math.max(1, dmg - absorb);
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
      } else if (!playedHitSound) {
        playTone(zone === "head" ? "headshot" : "hit");
        playedHitSound = true;
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"),
        label: isShotgun ? `-${eff}` : `${zoneTag} -${eff}`,
        endMs: now + 240,
      });
      if (tgt.hp <= 0 && !tgt._resetting) {
        tgt._resetting = true;
        playTone("kill");
        showToast(`🎯 擊倒 ${tgt.codename}！2 秒後重置標靶`, 1400);
        setTimeout(() => {
          tgt.hp = 100;
          if (tgt.id === "tgt_2") tgt.riotHp = 180;
          tgt._resetting = false;
        }, 2000);
      }
    } else {
      if (isNpcSafeModeActive() || bestHit.raw.npcSafe) {
        blockedNpcSafeTip = true;
        continue;
      }
      if (!playedHitSound) { playTone(zone === "head" ? "headshot" : "hit"); playedHitSound = true; }
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : "#ff4d5e",
        label: isShotgun ? `-${dmg}` : `${zoneTag} -${dmg}`,
        endMs: now + 240,
      });
      const prev = pvpBatch.get(bestHit.raw.uid) || { dmg: 0, head: false, zone, hpEst: Number(bestHit.raw.hp ?? 100) };
      prev.dmg += dmg;
      if (zone === "head") { prev.head = true; prev.zone = "head"; }
      pvpBatch.set(bestHit.raw.uid, prev);
    }
  }

  if (blockedNpcSafeTip) {
    showToast("💬 雙方其中一方正處於 NPC 對話或任務保護中，不可互射", 1800);
  }

  pvpBatch.forEach((info, targetUid) => {
    state.hitBatched += 1;
    if (info.dmg >= info.hpEst) {
      state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_KILL_LOCK_MS);
    } else {
      state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
    }
    sendPvpHitEvent(targetUid, info.dmg, info.head, info.zone);
  });

  state.spreadDeg = clamp(state.spreadDeg + w.spread * (w.recoil || 1) * 0.65, w.spread, w.spread * 4.2);
  if (!w.auto) state.firing = false;
  if (!state.devTestMode && state.ammo[state.weaponIdx] === 0) startReload();
  updateHudDom();
}
function stepProjectiles(now) {
  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    const g = state.flyingGrenades[i];
    if (now < g.detonateAt) continue;
    state.flyingGrenades.splice(i, 1);

    if (g.type === "smoke") {
      state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS });
      playTone("smoke");
    } else if (g.type === "frag") {
      state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 });
      playTone("explosion");

      const v9 = getV9SceneEntities();
      (v9.vehicles || []).slice().forEach((veh) => {
        const d = distMeters(g.lat, g.lng, veh.lat, veh.lng);
        const dmg = calcRocketDamage(d, FRAG_BLAST_M, 85, 30);
        if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
      });

      state.dungeonEnemies.forEach((m) => {
        if (m.hp <= 0) return;
        const d = distMeters(g.lat, g.lng, m.lat, m.lng);
        const dmg = calcRocketDamage(d, FRAG_BLAST_M, 95, 35);
        if (dmg > 0) {
          m.hp = Math.max(0, m.hp - dmg);
          if (m.hp <= 0 && !state.dungeon?.site?.isTest) state.kills += 1;
        }
      });

      const selfD = distMeters(g.lat, g.lng, state.lat, state.lng);
      const selfDmg = calcRocketDamage(selfD, FRAG_BLAST_M, 95, 35);
      if (selfDmg > 0) applyPlayerDamage(selfDmg, "手榴彈爆風", "torso", { isExplosive: true });
    } else {
      playTone("flash");
      state.dungeonEnemies.forEach((m) => {
        if (m.hp > 0 && distMeters(g.lat, g.lng, m.lat, m.lng) <= FLASH_RADIUS_M) {
          m.stunUntil = now + 4500;
          if (m.chargeEndAt) {
            m.chargeEndAt = 0;
            showToast("⚡ 閃光彈成功中斷首領大招蓄力！", 2000);
          }
        }
      });
      const selfD = distMeters(g.lat, g.lng, state.lat, state.lng);
      if (selfD <= FLASH_RADIUS_M) {
        const bearToFlash = bearingDeg(state.lat, state.lng, g.lat, g.lng);
        const facingDiff = Math.abs(diffDeg(bearToFlash, state.heading));
        if (facingDiff < 105) {
          const factor = clamp(1 - (selfD / FLASH_RADIUS_M) * 0.45, 0.45, 1);
          state.flashBlindUntil = Math.max(state.flashBlindUntil, now + Math.round(FLASH_BLIND_MS * factor));
          showToast("⚡ 未背對閃光彈，視線遭強烈致盲！", 1800);
        } else {
          showToast("😎 已背對閃光彈，成功閃避致盲！", 1400);
        }
      }
    }
  }

  for (let i = state.flyingRockets.length - 1; i >= 0; i--) {
    const rk = state.flyingRockets[i];
    if (now < rk.detonateAt) continue;
    state.flyingRockets.splice(i, 1);
    state.explosions.push({ lat: rk.lat, lng: rk.lng, startMs: now, endMs: now + 620 });
    playTone("explosion");

    const blastR = rk.isGl ? 11 : ROCKET_BLAST_M;
    const vehMax = rk.isGl ? 110 : 185;
    const mobMax = rk.isGl ? 105 : 130;

    const v9 = getV9SceneEntities();
    (v9.vehicles || []).slice().forEach((veh) => {
      const d = distMeters(rk.lat, rk.lng, veh.lat, veh.lng);
      const dmg = calcRocketDamage(d, blastR, vehMax, 55);
      if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
    });

    state.dungeonEnemies.forEach((m) => {
      if (m.hp <= 0) return;
      const d = distMeters(rk.lat, rk.lng, m.lat, m.lng);
      const dmg = calcRocketDamage(d, blastR, mobMax, 45);
      if (dmg > 0) {
        m.hp = Math.max(0, m.hp - dmg);
        if (m.hp <= 0 && !state.dungeon?.site?.isTest) state.kills += 1;
      }
    });

    const selfD = distMeters(rk.lat, rk.lng, state.lat, state.lng);
    const selfDmg = calcRocketDamage(selfD, blastR, 90, 35);
    if (selfDmg > 0) applyPlayerDamage(selfDmg, rk.isGl ? "40mm 榴彈爆風" : "火箭爆風", "torso", { isExplosive: true });
  }

  state.smokes = state.smokes.filter((s) => now < s.endAt);
  state.explosions = state.explosions.filter((ex) => now < ex.endMs);
  state.tracers = state.tracers.filter((tr) => now < tr.endMs);
}

// ── 地區副本開戰、波次推進與結算（突圍 24H 入口 3m；中小型進出鎖 4h；測試副本 100% 回復） ──
function openDungeonSiteModal(site) {
  if (!site) return;
  selectedDungeonSite = site;
  const now = nowMs();
  const v = getSiteVariant(site, now);
  const st = getSiteStatus(site, state, now);
  const joinInfo = canJoinActiveSlot(site, state, now);
  const isLargeExt = Boolean(site.isLargePark || v.modeId === "extraction");
  const targetLat = isLargeExt ? (site.entrance?.lat ?? site.lat) : site.lat;
  const targetLng = isLargeExt ? (site.entrance?.lng ?? site.lng) : site.lng;
  const dist = distMeters(state.lat, state.lng, targetLat, targetLng);
  const openNeedM = isLargeExt ? 3 : 5;
  const keyMeta = getRequiredKeyMeta(v.difficulty);
  const reward = getModeReward(v.modeId, v.difficulty, true, Boolean(site.isTest));
  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;

  if ($("dg-modal-title")) $("dg-modal-title").textContent = `${v.icon} ${site.name}`;
  if ($("dg-variant-badge")) $("dg-variant-badge").textContent = `${v.icon} ${v.label}`;
  if ($("dg-rotation-info")) {
    $("dg-rotation-info").textContent = isLargeExt
      ? "24 小時開放·不輪替"
      : `輪替倒數 ${fmtDuration(getNextRotationMs(now))}`;
  }
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;
  if ($("dg-site-meta")) {
    const distLabel = isLargeExt ? `距入口 ${dist.toFixed(1)}m` : `距離 ${dist.toFixed(1)}m`;
    $("dg-site-meta").textContent = `${site.category || "公園"} · ${distLabel} · ${modeInfo.desc}`;
  }

  const statusEl = $("dg-site-status");
  if (statusEl) {
    statusEl.className = "dg-site-status";
    if (joinInfo.hasTeamSlot) {
      statusEl.classList.add("is-joinable");
      statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）";
    } else if (st.status === "cooldown") {
      statusEl.classList.add("is-cooldown");
      statusEl.textContent = `狀態：進出鎖定 4 小時中（剩 ${fmtDuration(st.cooldownLeftMs)}）`;
    } else if (st.status === "active") {
      statusEl.classList.add("is-active");
      statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`;
    } else if (site.isTest) {
      statusEl.textContent = "狀態：測試副本（無獎勵・結束自動回復原狀態）";
    } else if (isLargeExt) {
      statusEl.textContent = dist <= openNeedM
        ? "狀態：已抵達公園入口 3m 內，可立即開啟突圍"
        : "狀態：大型公園突圍 24H 開放（需走近入口 3m 內開啟）";
    } else {
      statusEl.textContent = dist <= openNeedM
        ? "狀態：已進入 5m 內，可立即挑戰（進出皆鎖 4 小時）"
        : "狀態：需走近至 5m 內開啟（進出皆鎖 4 小時）";
    }
  }

  if ($("dg-reward-box")) {
    if (site.isTest) {
      $("dg-reward-box").innerHTML = "🧪 <b>測試副本模式</b>：無實際獎勵與寶箱，結束無論成敗<b>自動回復測試前血量、護甲、護盾、彈藥與消耗品</b>。";
    } else {
      const partName = v.difficulty === "hell" ? "T3~T5 高階細項零件＋T3/T4藍圖" : (v.difficulty === "hard" ? "T2~T4 細項零件＋T2/T3藍圖" : "T1~T3 細項零件＋T1/T2藍圖");
      $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b> · 🪖 頭盔 · 🔩 ${partName}${v.difficulty === "hell" ? " · 💎機率掉祕石" : ""}`;
    }
  }

  const keyRow = $("dg-key-row");
  const ownedKey = state.inv[keyMeta.keyId] || 0;
  if (keyRow) {
    keyRow.classList.toggle("hidden", st.status !== "cooldown");
    if ($("dg-key-label")) $("dg-key-label").innerHTML = `${keyMeta.icon} 持有${keyMeta.name}：<b id="dg-key-count">${ownedKey}</b> 把`;
    if ($("dg-key-hint")) $("dg-key-hint").textContent = "可跳過 4 小時冷卻";
  }

  $("btn-dg-join")?.classList.toggle("hidden", !joinInfo.hasTeamSlot);
  $("btn-dg-start")?.classList.toggle("hidden", st.status === "cooldown" || joinInfo.hasTeamSlot);
  $("btn-dg-start-key")?.classList.toggle("hidden", st.status !== "cooldown");
  openModal("modal-dungeon");
}

async function enterDungeon(useKey = false, isJoin = false) {
  if (!selectedDungeonSite) return;
  const site = selectedDungeonSite;
  const now = nowMs();
  const v = getSiteVariant(site, now);
  const res = isJoin
    ? { ok: true, runId: getSiteStatus(site, state, now).slot?.runId || `join_${now}` }
    : await tryClaimSiteSlot(db, fb, site, v.modeId, v.difficulty, useKey, state);

  if (!res.ok) { showToast(`⚠️ ${res.error}`, 2200); return; }
  if (res.consumedKey && res.consumedKeyId && !state.devTestMode) {
    state.inv[res.consumedKeyId] = Math.max(0, (state.inv[res.consumedKeyId] || 0) - 1);
  }

  state.preDungeonVitals = { hp: state.hp, armorHp: state.armorHp };

  if (site.isTest) {
    state.testSnapshot = createVitalsSnapshot();
  } else {
    state.testSnapshot = null;
  }

  state.shieldOn = false;
  state.preRaidLoadoutIds = state.loadoutIds.slice();
  state.raidFoundWeapons = [];
  state.raidFoundMods = [];

  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const spawnOriginLat = v.modeId === "extraction" ? state.lat : site.lat;
  const spawnOriginLng = v.modeId === "extraction" ? state.lng : site.lng;

  state.inDungeon = true;
  state.dungeon = {
    site, variant: v, modeId: v.modeId, difficulty: v.difficulty,
    runId: res.runId, wave: 1, maxWaves: modeInfo.waves || 1,
    isHost: !isJoin, prevCooldownUntil: res.prevCooldownUntil || 0,
    spectating: false, wipeEndAt: 0, lootReady: false,
  };
  state.dungeonEnemies = buildWaveMobs(v.modeId, v.difficulty, 1, spawnOriginLat, spawnOriginLng, 1, state.floor, now);

  closeAllModals();
  closeTacMap();
  playTone("hit");
  showToast(`${v.icon} 已進入「${site.name}」${v.label}！${site.isTest ? "（測試模式：結束自動回復狀態）" : "清剿敵軍！"}`, 2400);
  updateHudDom();
  syncSelf(true);
}

async function exitDungeon(cleared = false, failedPenalty = false) {
  if (!state.inDungeon || !state.dungeon) return;
  const dg = state.dungeon;
  const isTest = Boolean(dg.site?.isTest);

  if (isTest) {
    if (state.testSnapshot) {
      applyVitalsSnapshot(state.testSnapshot);
      state.testSnapshot = null;
    }
    playTone("loot");
    showToast(`🧪 測試副本「${dg.variant.label}」結束：血甲、護盾、彈藥與消耗品已全數回復！`, 2800);
  } else if (cleared) {
    if (state.raidFoundWeapons.length > 0) {
      state.ownedWeapons = Array.from(new Set([...state.ownedWeapons, ...state.raidFoundWeapons]));
    }
    if (state.raidFoundMods.length > 0) {
      state.ownedMods = Array.from(new Set([...state.ownedMods, ...state.raidFoundMods]));
    }

    const rw = getModeReward(dg.modeId, dg.difficulty, dg.isHost, false);
    state.coins += rw.coins;
    state.points += rw.pts;

    const tb = ensureTierBlueprints();
    let bpTxt = "";
    let gainedParts = [];
    if (dg.difficulty === "hell") {
      gainedParts = grantRandomCraftParts(state, 5, 5, 3);
      if (Math.random() < 0.45) { tb.t4 += 1; bpTxt = "📜T4藍圖x1"; }
      else { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
    } else if (dg.difficulty === "hard") {
      gainedParts = grantRandomCraftParts(state, 4, 4, 2);
      if (Math.random() < 0.35) { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
      else { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
    } else {
      gainedParts = grantRandomCraftParts(state, 3, 3, 1);
      if (Math.random() < 0.35) { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
      else { tb.t1 += 1; bpTxt = "📜T1藍圖x1"; }
    }

    const hellStoneRoll = dg.difficulty === "hell" && Math.random() < 0.65 ? (Math.random() < 0.35 ? 2 : 1) : 0;
    state.techStones += hellStoneRoll;

    const hTier = dg.difficulty === "hell" ? 3 : (dg.difficulty === "hard" ? 2 : 1);
    const hMeta = HELMET_TIERS[hTier];
    state.helmetTier = hTier;
    state.helmetMaxHp = hMeta.maxHp;
    state.helmetHp = hMeta.maxHp;

    if (state.preDungeonVitals) {
      state.hp = Math.max(state.hp, state.preDungeonVitals.hp);
      state.armorHp = Math.max(state.armorHp, state.preDungeonVitals.armorHp);
    }

    const drops = rw.dropMax > 0 ? rollRandomDropItems(rw.dropMin, rw.dropMax) : [];
    drops.forEach((d) => { state.inv[d.id] = (state.inv[d.id] || 0) + 1; });
    if (dg.site?.isAirdrop) removeActiveAirdrop();

    const stoneTxt = hellStoneRoll > 0 ? `＋💎祕石x${hellStoneRoll}` : "";
    playTone("loot");
    showToast(`🎉 通關「${dg.site.name}」！血甲已回復 · ＋${rw.coins}幣 / 🪖${hMeta.name} / ${bpTxt} / ${gainedParts.slice(0, 2).join(" ")} ${stoneTxt}`, 3600);
    renderSupplyStrip();
  } else if (failedPenalty) {
    if (Array.isArray(state.preRaidLoadoutIds) && state.preRaidLoadoutIds.length === 3) {
      state.loadoutIds = state.preRaidLoadoutIds.slice();
      state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
    }
    state.lootBag = [];
  }

  state.raidFoundWeapons = [];
  state.raidFoundMods = [];
  state.preRaidLoadoutIds = null;
  state.preDungeonVitals = null;

  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, {
    runId: dg.runId, failedPenalty,
  });

  if (!isTest && state.hp <= 0) {
    state.hp = MAX_HP;
    state.armorHp = Math.max(state.armorHp, 100);
    state.forcedShieldUntil = nowMs() + 3000;
  }

  state.inDungeon = false;
  state.dungeon = null;
  state.dungeonEnemies = [];
  $("boss-warn-banner")?.classList.add("hidden");
  $("dg-spectate-bar")?.classList.add("hidden");
  $("dg-wipe-overlay")?.classList.add("hidden");
  captureAcLedger();
  renderWeaponStrip();
  syncDungeonMapPins();
  updateHudDom();
  syncSelf(true);
}

function stepDungeonAi(now, dt) {
  if (!state.inDungeon || !state.dungeon) return;
  const dg = state.dungeon;

  if (dg.spectating) {
    const wipeEl = $("dg-wipe-overlay");
    if (dg.wipeEndAt > 0) {
      const remSec = Math.max(0, Math.ceil((dg.wipeEndAt - now) / 1000));
      wipeEl?.classList.remove("hidden");
      if ($("dg-wipe-timer")) $("dg-wipe-timer").textContent = String(remSec);
      if (now >= dg.wipeEndAt && !adState) {
        showToast("💀 搶救逾時，已撤出副本並恢復整備狀態", 2200);
        exitDungeon(false, true);
      }
    }
    return;
  }

  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0);
  if (aliveMobs.length === 0) {
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      const spawnLat = dg.modeId === "extraction" ? state.lat : dg.site.lat;
      const spawnLng = dg.modeId === "extraction" ? state.lng : dg.site.lng;
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, spawnLat, spawnLng, 1, state.floor, now);
      showToast(`⚔️ 第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 2200);
      return;
    }
    if (dg.site?.isAirdrop && !dg.lootReady) {
      dg.lootReady = true;
      showToast("📦 守衛已肅清！請走近空投箱 5m 內開啟寶箱", 2600);
      return;
    }
    if (!dg.site?.isAirdrop) exitDungeon(true, false);
    return;
  }

  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng }];
  let bossCharging = false;

  for (const mob of aliveMobs) {
    if (now < (mob.stunUntil || 0)) continue;
    if (mob.kind === "medic") {
      const healRes = stepMedicHeal(mob, aliveMobs, now);
      if (healRes?.healed) showToast(`⛑️ 醫護兵為 ${healRes.targetName} 回復 +${healRes.amount} HP`, 1500);
    }

    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, dg.site, now, dt);

    if (mob.isBoss) {
      if (mob.hp / Math.max(1, mob.maxHp) <= 0.35 && !mob.enraged) {
        mob.enraged = true;
        showToast("🔥 首領進入狂暴狀態！移速與攻速提升！", 2200);
      }
      if (Array.isArray(mob.summonMarks) && mob.summonMarks.length > 0) {
        const ratio = mob.hp / Math.max(1, mob.maxHp);
        if (ratio <= mob.summonMarks[0]) {
          mob.summonMarks.shift();
          const adds = buildBossSummonMobs(dg.difficulty, mob.lat, mob.lng, 1, state.floor, now);
          state.dungeonEnemies.push(...adds);
          showToast("⚠️ 首領召喚了增援部隊！", 2000);
        }
      }
      if (mob.chargeEndAt && now >= mob.chargeEndAt) {
        mob.chargeEndAt = 0;
        mob.nextUltAt = now + 11000;
        applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`, "torso", { isExplosive: true });
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) {
        bossCharging = true;
      } else if (now >= (mob.nextUltAt || 0) && picked.dist <= mob.range) {
        mob.chargeEndAt = now + 2200;
        bossCharging = true;
      }
    }

    if (!mob.chargeEndAt && now >= (mob.nextAttackAt || 0) && picked.dist <= mob.range) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      const zone = mob.kind === "sniper" ? (Math.random() < 0.35 ? "head" : "torso") : (Math.random() < 0.25 ? "limb" : "torso");
      applyPlayerDamage(mob.dmg || 10, mob.name, zone);
    }
  }

  $("boss-warn-banner")?.classList.toggle("hidden", !bossCharging);
}

function startAdFlow(mode = "revive") {
  const daily = ensureDailyReset(state);
  if (mode === "revive" && daily.adReviveCount >= AD_REVIVE_DAILY_MAX) {
    showToast(`📺 今日廣告復活次數已用完 (${AD_REVIVE_DAILY_MAX}/${AD_REVIVE_DAILY_MAX})`, 1800);
    return;
  }
  const overlay = $("ad-overlay");
  if (!overlay) return;
  overlay.classList.remove("hidden");
  adState = { mode, total: 15, remain: 15 };
  if ($("ad-card-title")) {
    $("ad-card-title").textContent = mode === "recover" ? "💰 30% 物資保險取回" : "🛡️ 戰場補給提示";
  }
  if ($("ad-card-desc")) {
    $("ad-card-desc").textContent = mode === "recover"
      ? "完整觀看後將依 (個人或全隊戰利品總價值 × 30%) ÷ 組隊人數 撥發補償戰爭信用並安全撤離。"
      : "完整觀看後即可立即以 50 HP、Armor 100 與 3 秒被動保護重返戰場。";
  }

  if (adTimerId) clearInterval(adTimerId);
  adTimerId = setInterval(() => {
    if (!adState) return;
    const paused = document.hidden;
    $("ad-pause-hint")?.classList.toggle("hidden", !paused);
    if (paused) return;
    adState.remain -= 1;
    if ($("ad-countdown")) $("ad-countdown").textContent = `剩餘 ${Math.max(0, adState.remain)} 秒`;
    if ($("ad-progress-fill")) $("ad-progress-fill").style.width = `${((adState.total - adState.remain) / adState.total) * 100}%`;
    if (adState.remain <= 0) {
      const doneMode = adState.mode;
      clearInterval(adTimerId);
      adTimerId = null;
      adState = null;
      overlay.classList.add("hidden");
      if (doneMode === "recover") {
        if (state.dungeon?.site?.isTest) {
          showToast("🧪 測試模式不發放保險補償", 1800);
          exitDungeon(false, true);
          return;
        }
        const bagSum = getLootBagSummary(state);
        const allies = state.partyKey ? getOnlineAllies(state, ACTIVE_WINDOW_MS, nowMs()) : [];
        const teamCount = Math.max(1, allies.length + 1);
        const totalTeamValue = Math.max(60, bagSum.totalCoins + (state.raidFoundWeapons.length * 120));
        const share = Math.max(15, Math.round((totalTeamValue * 0.30) / teamCount));
        state.coins += share;
        captureAcLedger();
        playTone("loot");
        showToast(`💰 已透過廣告保險取回 30% 物資份額：＋${share} 戰爭信用（隊伍 ${teamCount} 人平分）`, 3200);
        exitDungeon(false, true);
      } else {
        daily.adReviveCount += 1;
        revivePlayer(50, 100);
      }
    }
  }, 1000);
}

function cancelAdRevive() {
  if (adTimerId) { clearInterval(adTimerId); adTimerId = null; }
  adState = null;
  $("ad-overlay")?.classList.add("hidden");
}

function revivePlayer(hp = MAX_HP, riotHp = RIOT_MAX_HP) {
  const now = nowMs();
  state.hp = hp;
  state.armorHp = Math.max(state.armorHp, 100);
  if (state.hasRiotShield || state.devTestMode) {
    state.riotHp = riotHp;
    state.riotBrokenUntil = 0;
  }
  state.deadUntil = 0;
  state.forcedShieldUntil = now + 3000;
  if (state.inDungeon && state.dungeon) {
    state.dungeon.spectating = false;
    state.dungeon.wipeEndAt = 0;
  }
  $("death-overlay")?.classList.add("hidden");
  $("dg-wipe-overlay")?.classList.add("hidden");
  $("dg-spectate-bar")?.classList.add("hidden");
  playTone("loot");
  showToast(`✨ 已重返戰場！（${hp} HP · Armor ${state.armorHp} · 3 秒保護）`, 2200);
  updateHudDom();
  syncSelf(true);
}

// ==========================================================
// V9.6 Minecraft 風格整合式背包（含 6 格投擲物配置、15 種五級細項零件與月度彩券）
// ==========================================================
function openBagModal(view = "bag") {
  const now = nowMs();
  if (view === "armory") {
    if (state.inDungeon) {
      showToast("🚫 副本與突圍進行中禁止開啟槍械頁面", 2000);
      return;
    }
    renderArmoryModal();
    openModal("modal-armory");
    return;
  }
  if (view === "stash") {
    if (state.inDungeon) {
      showToast("🚫 副本與突圍進行中禁止開啟個人倉庫", 2000);
      return;
    }
  }

  document.querySelectorAll(".bag-side-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.bagNav === view);
  });
  $("bag-view-bag")?.classList.toggle("hidden", view !== "bag");
  $("bag-view-stash")?.classList.toggle("hidden", view !== "stash");
  if ($("bag-modal-title")) {
    $("bag-modal-title").textContent = view === "stash" ? "📦 個人倉庫（死亡不掉落）" : "🎒 戰術背包與角色外觀";
  }

  if (view === "stash") renderStashView(now);
  else renderBagView();
  openModal("modal-bag");
}

function buildBagItemList() {
  const items = [];
  const cp = ensureCraftPartsObj();
  const tb = ensureTierBlueprints();

  const invNames = {
    frag: { name: "破片手榴彈", icon: "💣", sell: 30, cat: "tactical" },
    flash: { name: "戰術閃光彈", icon: "⚡", sell: 22, cat: "tactical" },
    smoke: { name: "戰術煙霧彈", icon: "💨", sell: 22, cat: "tactical" },
    med: { name: "醫療針劑", icon: "💉", sell: 40, cat: "tactical" },
    plate: { name: "抗彈板", icon: "🛡️", sell: 40, cat: "tactical" },
    sedative: { name: "神經鎮靜劑", icon: "🧪", sell: 60, cat: "tactical" },
    apAmmo: { name: "穿甲彈匣", icon: "🔥", sell: 75, cat: "tactical" },
    adrA: { name: "腎上腺素A", icon: "🔴", sell: 50, cat: "tactical" },
    adrB: { name: "腎上腺素B", icon: "🟡", sell: 50, cat: "tactical" },
    adrC: { name: "腎上腺素C", icon: "🔵", sell: 50, cat: "tactical" },
    dungeonKey: { name: "副本鑰匙", icon: "🔑", sell: 75, cat: "tactical" },
    hellKey: { name: "地獄鑰匙", icon: "🗝️", sell: 200, cat: "tactical" },
  };
  Object.keys(invNames).forEach((id) => {
    const cnt = Number(state.inv?.[id] || 0);
    if (cnt > 0) items.push({ key: `inv_${id}`, kind: "inv", id, count: cnt, ...invNames[id] });
  });

  const allParts = Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : [];
  allParts.forEach((pt) => {
    const cnt = Number(cp[pt.id] || 0);
    if (cnt > 0) {
      items.push({
        key: `cp_${pt.id}`,
        kind: "craftPart",
        id: pt.id,
        count: cnt,
        name: `[T${pt.tier}]${pt.name?.zh || pt.id}`,
        icon: pt.icon || "🔩",
        sell: Math.max(8, Math.round(pt.baseCoins * 0.5)),
        cat: "parts",
      });
    }
  });

  ["t1", "t2", "t3", "t4", "t5"].forEach((k, i) => {
    const cnt = Number(tb[k] || 0);
    if (cnt > 0) items.push({ key: `bp_${k}`, kind: "bp", id: k, count: cnt, name: `T${i + 1}藍圖`, icon: "📜", sell: (i + 1) * 35, cat: "blueprint" });
  });
  if ((state.brokenBlueprints || 0) > 0) {
    items.push({ key: "bp_broken", kind: "brokenBp", id: "broken", count: state.brokenBlueprints, name: "破碎藍圖", icon: "🧩", sell: 10, cat: "blueprint" });
  }

  if ((state.techStones || 0) > 0) {
    items.push({ key: "sp_stone", kind: "special", id: "techStones", count: state.techStones, name: "技術祕石", icon: "💎", sell: 0, cat: "special" });
  }
  if ((state.revives || 0) > 0) {
    items.push({ key: "sp_revive", kind: "special", id: "revives", count: state.revives, name: "立即復活卷", icon: "🎟️", sell: 0, cat: "special" });
  }
  if (state.lotteryTicketMonth === getMonthKey()) {
    items.push({ key: "sp_lottery", kind: "special", id: "lottery", count: 1, name: `${state.lotteryTicketMonth}彩券`, icon: "🎰", sell: 0, cat: "special" });
  }

  (state.lootBag || []).forEach((lt, idx) => {
    items.push({
      key: `loot_${idx}`, kind: "loot", id: idx, count: 1,
      name: lt.name || "戰利品", icon: "📦", sell: Number(lt.sellCoins || 25), cat: "tactical", raw: lt,
    });
  });

  return items;
}

function renderQuickThrowableConfig() {
  const bagView = $("bag-view-bag");
  if (!bagView) return;
  let box = $("bag-throwable-config");
  if (!box) {
    box = document.createElement("div");
    box.id = "bag-throwable-config";
    box.className = "stats-box";
    box.style.margin = "0 0 8px 0";
    const catTabs = bagView.querySelector(".bag-cat-tabs");
    if (catTabs) bagView.insertBefore(box, catTabs);
    else bagView.appendChild(box);
  }

  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  const totalEq = getQuickThrowableTotal();
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
      <b>💣 快捷欄投擲配置（0 冷卻）</b>
      <span style="color:#fde047;font-weight:800;">${totalEq} / ${QUICK_THROWABLE_MAX} 顆</span>
    </div>
    <div style="display:flex;flex-direction:column;gap:4px;" id="qt-rows"></div>`;

  const rowsWrap = box.querySelector("#qt-rows");
  THROWABLE_SHOP_ITEMS.forEach((ti) => {
    const bagCnt = Number(state.inv?.[ti.id] || 0);
    const eqCnt = Number(qt[ti.id] || 0);
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;";
    row.innerHTML = `
      <span>${ti.icon} ${ti.name} <span class="muted">(包:${bagCnt})</span></span>
      <span style="display:flex;align-items:center;gap:5px;">
        <button type="button" class="btn-mini js-qt-sub" ${eqCnt <= 0 ? "disabled" : ""}>−</button>
        <b style="min-width:16px;text-align:center;">${eqCnt}</b>
        <button type="button" class="btn-mini gold js-qt-add" ${(bagCnt <= 0 || totalEq >= QUICK_THROWABLE_MAX) ? "disabled" : ""}>+</button>
      </span>`;
    row.querySelector(".js-qt-sub")?.addEventListener("click", () => {
      if ((qt[ti.id] || 0) <= 0) return;
      qt[ti.id] -= 1;
      state.inv[ti.id] = (state.inv[ti.id] || 0) + 1;
      renderBagView();
      updateHudDom();
      syncSelf(true);
    });
    row.querySelector(".js-qt-add")?.addEventListener("click", () => {
      if ((state.inv?.[ti.id] || 0) <= 0 || getQuickThrowableTotal() >= QUICK_THROWABLE_MAX) return;
      state.inv[ti.id] -= 1;
      qt[ti.id] = (qt[ti.id] || 0) + 1;
      renderBagView();
      updateHudDom();
      syncSelf(true);
    });
    rowsWrap?.appendChild(row);
  });
}

function renderBagView() {
  const hMeta = HELMET_TIERS[state.helmetTier];
  if ($("slot-helmet-val")) $("slot-helmet-val").textContent = state.helmetHp > 0 && hMeta ? `T${state.helmetTier} (${Math.round(state.helmetHp)})` : "無";
  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  if ($("slot-vest-val")) $("slot-vest-val").textContent = `${Math.round(state.armorHp)}/${maxArm}`;
  const bagSum = getLootBagSummary(state);
  if ($("slot-pack-val")) $("slot-pack-val").textContent = `T${state.bagTier} · ${bagSum.maxWeight}kg`;

  drawPaperdollPreview($("paperdoll-canvas"), state.appearance, {
    helmetTier: state.helmetHp > 0 ? state.helmetTier : 0,
    armorHp: state.armorHp,
    bagTier: state.bagTier,
  });

  renderQuickThrowableConfig();

  const grid = $("bag-item-grid");
  const actBox = $("bag-item-actions");
  if (!grid) return;
  const all = buildBagItemList();
  const filtered = activeBagCat === "all" ? all : all.filter((it) => it.cat === activeBagCat);

  grid.innerHTML = "";
  if (filtered.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:12px 0;">此分類目前沒有物品</div>`;
    actBox?.classList.add("hidden");
    return;
  }

  filtered.forEach((it) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "bag-item-card" + (selectedBagItemKey === it.key ? " selected" : "");
    card.innerHTML = `<span>${it.icon}</span><b>${escHtml(it.name)}</b><span>x${it.count}</span>`;
    card.addEventListener("click", () => {
      selectedBagItemKey = it.key;
      renderBagView();
      renderBagItemActions(it);
    });
    grid.appendChild(card);
  });

  const sel = filtered.find((it) => it.key === selectedBagItemKey);
  if (sel) renderBagItemActions(sel);
  else actBox?.classList.add("hidden");
}

function renderBagItemActions(it) {
  const actBox = $("bag-item-actions");
  if (!actBox || !it) return;
  actBox.classList.remove("hidden");

  const canDeposit = !state.inDungeon && nowMs() >= state.stashCombatLockUntil && (it.kind === "loot" || it.kind === "inv" || it.kind === "craftPart");
  actBox.innerHTML = `
    <div><b>${it.icon} ${escHtml(it.name)}</b>（持有 x${it.count}）</div>
    <div class="dg-tool-row" style="margin:2px 0 0 0;">
      ${it.sell > 0 ? `<button type="button" class="btn-mini gold js-bag-sell">💰 出售 (+${it.sell}幣)</button>` : ""}
      ${it.kind === "loot" || it.kind === "bp" ? `<button type="button" class="btn-mini js-bag-dismantle">♻️ 分解</button>` : ""}
      ${it.kind === "craftPart" || it.kind === "bp" || it.kind === "brokenBp" ? `<button type="button" class="btn-mini accent js-bag-craft">🔧 前往合成</button>` : ""}
      ${canDeposit ? `<button type="button" class="btn-mini ally js-bag-stash">📦 存入倉庫</button>` : ""}
    </div>`;

  actBox.querySelector(".js-bag-sell")?.addEventListener("click", () => {
    if (it.kind === "loot") {
      state.lootBag.splice(it.id, 1);
    } else if (it.kind === "inv") {
      state.inv[it.id] = Math.max(0, (state.inv[it.id] || 0) - 1);
    } else if (it.kind === "craftPart") {
      state.craftParts[it.id] = Math.max(0, (state.craftParts[it.id] || 0) - 1);
    } else if (it.kind === "bp") {
      state.tierBlueprints[it.id] = Math.max(0, (state.tierBlueprints[it.id] || 0) - 1);
    } else if (it.kind === "brokenBp") {
      state.brokenBlueprints = Math.max(0, state.brokenBlueprints - 1);
    }
    state.coins += it.sell;
    selectedBagItemKey = null;
    playTone("loot");
    showToast(`💰 已出售【${it.name}】＋${it.sell} 幣`, 1500);
    renderBagView();
    updateHudDom();
    syncSelf(true);
  });

  actBox.querySelector(".js-bag-dismantle")?.addEventListener("click", () => {
    if (it.kind === "loot") {
      const tier = clamp(Number(it.raw?.tier || 1), 1, 5);
      state.lootBag.splice(it.id, 1);
      const gained = grantRandomCraftParts(state, 1, tier, tier);
      showToast(`♻️ 已分解為 ${gained.join(" ")}`, 1600);
    } else if (it.kind === "bp") {
      state.tierBlueprints[it.id] = Math.max(0, (state.tierBlueprints[it.id] || 0) - 1);
      state.brokenBlueprints += 2;
      showToast("♻️ 已分解為 🧩 破碎藍圖 x2", 1600);
    }
    selectedBagItemKey = null;
    playTone("reload");
    renderBagView();
    updateHudDom();
    syncSelf(true);
  });

  actBox.querySelector(".js-bag-craft")?.addEventListener("click", () => openBagModal("armory"));

  actBox.querySelector(".js-bag-stash")?.addEventListener("click", () => {
    if (state.stash.length >= STASH_MAX_SLOTS) {
      showToast("📦 個人倉庫格數已滿", 1500);
      return;
    }
    if (it.kind === "loot") {
      const removed = state.lootBag.splice(it.id, 1)[0];
      if (removed) state.stash.push({ kind: "loot", name: removed.name, weight: removed.weight || 0.3, raw: removed });
    } else if (it.kind === "inv") {
      state.inv[it.id] -= 1;
      state.stash.push({ kind: "inv", id: it.id, name: it.name, icon: it.icon, weight: 0.2 });
    } else if (it.kind === "craftPart") {
      state.craftParts[it.id] -= 1;
      state.stash.push({ kind: "craftPart", id: it.id, name: it.name, icon: it.icon, weight: 0.18 });
    }
    selectedBagItemKey = null;
    playTone("hit");
    showToast("📦 已存入個人倉庫（死亡不掉落）", 1500);
    renderBagView();
    updateHudDom();
    syncSelf(true);
  });
}

function renderStashView(now = nowMs()) {
  const lockBanner = $("stash-lock-banner");
  const capEl = $("stash-cap-info");
  const grid = $("stash-item-grid");
  const locked = now < state.stashCombatLockUntil;

  if (lockBanner) {
    if (locked) {
      lockBanner.classList.remove("hidden");
      lockBanner.textContent = `🔒 PvP 戰鬥受擊鎖定中：每中一槍重新計算 1 分鐘（剩 ${fmtMMSS(state.stashCombatLockUntil - now)}）`;
    } else {
      lockBanner.classList.add("hidden");
    }
  }

  const stashW = state.stash.reduce((s, it) => s + Number(it.weight || 0.25), 0);
  if (capEl) {
    capEl.textContent = `可用 ${(STASH_MAX_WEIGHT - stashW).toFixed(1)}kg / ${STASH_MAX_SLOTS - state.stash.length} 格（已存 ${stashW.toFixed(1)}/${STASH_MAX_WEIGHT}kg）`;
  }
  if (!grid) return;
  grid.innerHTML = "";

  if (state.stash.length === 0) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;text-align:center;padding:12px 0;">個人倉庫目前為空（可於包包頁點選物資存入）</div>`;
    return;
  }

  state.stash.forEach((it, idx) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "bag-item-card";
    card.disabled = locked;
    card.innerHTML = `<span>${it.icon || "📦"}</span><b>${escHtml(it.name || "物資")}</b><span>點擊取出</span>`;
    card.addEventListener("click", () => {
      if (nowMs() < state.stashCombatLockUntil) return;
      const item = state.stash.splice(idx, 1)[0];
      if (!item) return;
      if (item.kind === "loot" && item.raw) state.lootBag.push(item.raw);
      else if (item.kind === "inv" && item.id) state.inv[item.id] = (state.inv[item.id] || 0) + 1;
      else if (item.kind === "craftPart" && item.id) {
        ensureCraftPartsObj()[item.id] = (state.craftParts[item.id] || 0) + 1;
      }
      playTone("hit");
      showToast(`🎒 已從倉庫取出【${item.name}】`, 1400);
      renderStashView(nowMs());
      updateHudDom();
      syncSelf(true);
    });
    grid.appendChild(card);
  });
}

// ── 軍械合成工坊（T1~T5 五級細項零件＋每把槍下方獨立「技術祕石 -/+」） ──
function equipWeaponToSlot(w, targetSlot) {
  if (!w) return;
  if (w.cat === "pistol") {
    state.loadoutIds[2] = w.id;
    const comp = getComputedWeaponStats(w.id);
    state.ammo[2] = comp.mag;
    state.weaponIdx = 2;
    state.spreadDeg = comp.spread;
    showToast(`🔫 已裝備副武【${w.name}】`, 1500);
  } else if (isHeavyWeapon(w)) {
    state.loadoutIds[0] = w.id;
    state.loadoutIds[1] = null;
    const comp = getComputedWeaponStats(w.id);
    state.ammo[0] = comp.mag;
    state.ammo[1] = 0;
    state.weaponIdx = 0;
    state.spreadDeg = comp.spread;
    showToast(`⚠️ 重武器【${w.name}】僅能作為單一主武器，已卸除主武 2`, 2200);
  } else {
    const slot = targetSlot === 1 ? 1 : 0;
    if (slot === 1 && isHeavyWeapon(getSlotWeapon(0))) {
      showToast("⚠️ 主武 1 已裝備重武器，請先替換主武 1 才可裝備雙主武", 2000);
      return;
    }
    const other = slot === 0 ? 1 : 0;
    if (state.loadoutIds[other] === w.id) {
      state.loadoutIds[other] = state.loadoutIds[slot];
      state.ammo[other] = state.ammo[slot];
    }
    state.loadoutIds[slot] = w.id;
    const comp = getComputedWeaponStats(w.id);
    state.ammo[slot] = comp.mag;
    state.weaponIdx = slot;
    state.spreadDeg = comp.spread;
    showToast(`🔫 已裝備【${w.name}】至主武 ${slot + 1}`, 1500);
  }

  selectedModWeaponId = w.id;
  state.heldThrowable = null;
  state.fragEquipped = false;
  startWeaponEquip(getCurrentWeapon(), false);
  playTone("reload");
  syncDistanceWheelPanel();
  renderWeaponStrip();
  renderArmoryModal();
  updateHudDom();
  syncSelf(true);
}

function craftWeapon(w) {
  if (!w) return;
  const cp = ensureCraftPartsObj();
  const tb = ensureTierBlueprints();
  const bpInfo = findAvailableBlueprint(w);

  if (!bpInfo.ok) {
    showToast(`📜 缺少 T${w.tier} 藍圖（可通關副本或用破碎藍圖重鑄）`, 2200);
    return;
  }

  const recipe = getWeaponCraftRecipe(w);
  for (const req of recipe) {
    if ((cp[req.partId] || 0) < req.count) {
      showToast(`🔩 ${getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2200);
      return;
    }
  }

  const maxAllowedStones = Math.min(5, Math.max(0, state.techStones || 0));
  const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxAllowedStones);
  if (stonesUsed > 0 && state.techStones < stonesUsed) {
    showToast(`💎 技術祕石不足（現有 ${state.techStones} 顆）`, 2000);
    return;
  }

  if (bpInfo.kind === "specific") state.blueprints[w.id] -= 1;
  else if (bpInfo.kind === "tier") tb[bpInfo.key] -= 1;
  else if (bpInfo.kind === "uni") state.uniBlueprints -= 1;
  else if (bpInfo.kind === "t5") tb.t5 -= 1;

  recipe.forEach((req) => { cp[req.partId] = Math.max(0, (cp[req.partId] || 0) - req.count); });
  state.techStones -= stonesUsed;
  weaponStonePicks[w.id] = 0;

  const baseRate = (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0);
  const finalRate = Math.min(100, baseRate + stonesUsed * STONE_RATE_BONUS);
  const rolled = Math.random() * 100;

  if (rolled < finalRate) {
    if (!state.ownedWeapons.includes(w.id)) state.ownedWeapons.push(w.id);
    playTone("loot");
    showToast(`🔧 合成成功（成功率 ${finalRate}%）！已打造【${w.name}】！`, 2400);
    equipWeaponToSlot(w, w.slot);
  } else {
    const refundRatio = STONE_REFUND_RATES[stonesUsed] ?? 0.30;
    const refundTags = [];
    recipe.forEach((req) => {
      const back = Math.ceil(req.count * refundRatio);
      cp[req.partId] = (cp[req.partId] || 0) + back;
      refundTags.push(`${getCraftPartName(req.partId)}x${back}`);
    });
    const brokenGain = clamp(w.tier || 1, 1, 5);
    state.brokenBlueprints = (state.brokenBlueprints || 0) + brokenGain;
    playTone("hurt");
    showToast(`💥 合成失敗（成功率 ${finalRate}%）！退回 ${refundTags.join("、")}，獲得 🧩破碎藍圖x${brokenGain}`, 3400);
    renderArmoryModal();
    updateHudDom();
    syncSelf(true);
  }
}

function reforgeBlueprint(tier) {
  const cost = REFORGE_COSTS[tier];
  if (!cost) return;
  if ((state.brokenBlueprints || 0) < cost) {
    showToast(`🧩 破碎藍圖不足（重鑄 T${tier} 藍圖需 ${cost} 片，現有 ${state.brokenBlueprints || 0} 片）`, 2000);
    return;
  }
  const tb = ensureTierBlueprints();
  state.brokenBlueprints -= cost;
  tb[`t${tier}`] = (tb[`t${tier}`] || 0) + 1;
  playTone("loot");
  showToast(`✨ 重鑄成功！已消耗 ${cost} 片破碎藍圖合成【T${tier} 藍圖】x1`, 2200);
  renderArmoryModal();
  updateHudDom();
  syncSelf(true);
}

function ensureWeaponModModal() {
  let modal = $("modal-weapon-mod");
  if (modal) return modal;
  const bd = $("modal-backdrop");
  if (!bd) return null;
  modal = document.createElement("div");
  modal.id = "modal-weapon-mod";
  modal.className = "modal hidden";
  modal.innerHTML = `
    <div class="modal-head">
      <h3 id="wmod-title">🛠️ 槍械改裝工坊</h3>
      <button type="button" class="modal-close" id="btn-wmod-back">返回軍械</button>
    </div>
    <div id="wmod-body" class="modal-body"></div>`;
  bd.appendChild(modal);
  modal.querySelector("#btn-wmod-back")?.addEventListener("click", () => {
    renderArmoryModal();
    openModal("modal-armory");
  });
  return modal;
}

function craftAttachment(att) {
  const cp = ensureCraftPartsObj();
  const tier = clamp(Number(att.tier || 1), 1, 5);
  const recipe = getAttachmentCraftRecipe(tier);
  const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

  if (!state.devTestMode) {
    if ((state.coins || 0) < coinCost) {
      showToast(`🪙 戰爭信用不足（合成需 ${coinCost} 幣）`, 1600);
      return false;
    }
    for (const req of recipe) {
      if ((cp[req.partId] || 0) < req.count) {
        showToast(`🔩 ${getCraftPartName(req.partId)} 不足（需 ${req.count}，現有 ${cp[req.partId] || 0}）`, 2000);
        return false;
      }
    }
    state.coins -= coinCost;
    recipe.forEach((req) => { cp[req.partId] = Math.max(0, (cp[req.partId] || 0) - req.count); });
  }
  if (!state.ownedMods.includes(att.id)) state.ownedMods.push(att.id);
  playTone("loot");
  showToast(`🔧 已合成配件【${att.name?.zh || att.id}】（不佔背包格數與重量）`, 1600);
  return true;
}

function openWeaponModModal(weaponId) {
  selectedModWeaponId = weaponId;
  const modal = ensureWeaponModModal();
  if (!modal) return;
  renderWeaponModModal();
  openModal("modal-weapon-mod");
}

function renderWeaponModModal() {
  const body = $("wmod-body");
  const titleEl = $("wmod-title");
  if (!body) return;

  const wId = selectedModWeaponId || getCurrentWeapon().id;
  const baseW = WEAPON_MAP.get(wId) || DEFAULT_WEAPONS[0];
  const compW = getComputedWeaponStats(wId);
  const allAtts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  const cp = ensureCraftPartsObj();

  if (titleEl) titleEl.textContent = `🛠️ 改裝：${baseW.name}`;
  body.innerHTML = "";

  const totalParts = Object.values(cp).reduce((s, v) => s + Number(v || 0), 0);
  const summary = document.createElement("div");
  summary.className = "stats-box";
  summary.style.margin = "0 0 10px 0";
  summary.innerHTML = `
    <div><b>${escHtml(baseW.name)}</b> ${isHeavyWeapon(baseW) ? '<span style="color:#fbbf24;">[重武器·單主武]</span>' : ""}</div>
    <div>射程 <b>${compW.range}m</b> · 傷害 <b>${compW.dmg}</b> · 散布 <b>${compW.spread}°</b> · 彈匣 <b>${compW.mag}</b> · 倍鏡 <b>${compW.scopes.join("x/")}x</b></div>
    <div class="muted">🪙 ${state.devTestMode ? "∞" : state.coins}幣 · 🔩 五級細項零件共 ${totalParts} 件${state.devTestMode ? " · 🛠️測試模式全配件解鎖" : ""}</div>`;
  body.appendChild(summary);

  const curMap = state.equippedMods?.[wId] || {};
  (baseW.attachSlots || []).forEach((slotKey) => {
    const slotTitle = MOD_SLOT_LABELS[slotKey] || slotKey;
    const candidates = allAtts.filter((a) => a.slot === slotKey && isAttachmentAllowedForWeapon(baseW, slotKey, a));
    if (candidates.length === 0) return;

    const sec = document.createElement("div");
    sec.className = "stats-box";
    sec.style.margin = "0 0 8px 0";
    sec.innerHTML = `<div style="font-weight:800;margin-bottom:6px;color:#38bdf8;">插槽：${slotTitle}</div>`;

    candidates.forEach((att) => {
      const owned = isModOwned(att.id);
      const equipped = curMap[slotKey] === att.id;
      const tier = clamp(Number(att.tier || 1), 1, 5);
      const recipe = getAttachmentCraftRecipe(tier);
      const recipeStr = recipe.map((r) => `${getCraftPartName(r.partId)}x${r.count}(有${cp[r.partId] || 0})`).join("＋");
      const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

      const row = document.createElement("div");
      row.className = "armory-card";
      row.style.marginBottom = "6px";
      if (equipped) row.style.borderColor = "rgba(56, 189, 248, 0.8)";

      const modTags = [];
      if (att.mods?.zoom) modTags.push(`倍鏡 ${att.mods.zoom}x`);
      if (att.mods?.rangeMult) modTags.push(`射程×${att.mods.rangeMult}`);
      if (att.mods?.spreadMult) modTags.push(`散布×${att.mods.spreadMult}`);
      if (att.mods?.recoilMult) modTags.push(`後座×${att.mods.recoilMult}`);
      if (att.mods?.magMult) modTags.push(`彈匣×${att.mods.magMult}`);
      if (att.mods?.reloadMult) modTags.push(`換彈×${att.mods.reloadMult}`);
      if (att.mods?.dmgMult) modTags.push(`傷害×${att.mods.dmgMult}`);

      const btnHtml = equipped
        ? `<button type="button" class="btn-mini js-mod-unequip">卸除</button>`
        : (owned
          ? `<button type="button" class="btn-mini accent js-mod-equip">裝上</button>`
          : `<button type="button" class="btn-mini gold js-mod-craft">🔧 合成</button>`);

      row.innerHTML = `
        <div>
          <b>${escHtml(att.name?.zh || att.id)}</b> <span class="muted">T${tier}</span>
          <div class="muted">${modTags.join(" · ") || "戰術強化"}</div>
          ${owned ? "" : `<div class="muted" style="color:#fde68a;">合成：🪙${coinCost}幣 ＋ ${recipeStr}</div>`}
        </div>
        <div class="armory-actions">${btnHtml}</div>`;

      row.querySelector(".js-mod-unequip")?.addEventListener("click", () => {
        const nextMap = { ...(state.equippedMods[wId] || {}) };
        delete nextMap[slotKey];
        state.equippedMods[wId] = nextMap;
        playTone("reload");
        renderWeaponModModal();
        renderWeaponStrip();
        updateHudDom();
        syncSelf(true);
      });

      row.querySelector(".js-mod-equip")?.addEventListener("click", () => {
        if (!isWeaponOwned(wId)) {
          showToast("⚠️ 需先合成此槍械後才能進行裝配", 1600);
          return;
        }
        state.equippedMods[wId] = { ...(state.equippedMods[wId] || {}), [slotKey]: att.id };
        const sIdx = state.loadoutIds.indexOf(wId);
        if (sIdx >= 0) {
          const updated = getComputedWeaponStats(wId);
          state.ammo[sIdx] = Math.min(state.ammo[sIdx] || updated.mag, updated.mag);
          state.spreadDeg = updated.spread;
        }
        playTone("hit");
        showToast(`✅ 已裝配【${att.name?.zh || att.id}】`, 1400);
        renderWeaponModModal();
        renderWeaponStrip();
        updateHudDom();
        syncSelf(true);
      });

      row.querySelector(".js-mod-craft")?.addEventListener("click", () => {
        if (craftAttachment(att)) {
          renderWeaponModModal();
          updateHudDom();
          syncSelf(true);
        }
      });

      sec.appendChild(row);
    });
    body.appendChild(sec);
  });
}

function renderArmoryModal() {
  const stylesWrap = $("armory-sound-styles");
  if (stylesWrap) {
    stylesWrap.innerHTML = "";
    const cur = getSoundStyle();
    SOUND_STYLES.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "style-pill" + (s.id === cur ? " active" : "");
      btn.textContent = s.label;
      btn.addEventListener("click", () => {
        setSoundStyle(s.id);
        if ($("sel-sound-style")) $("sel-sound-style").value = s.id;
        renderArmoryModal();
        playGunshot(getCurrentWeapon().modelId || getCurrentWeapon().id);
      });
      stylesWrap.appendChild(btn);
    });
  }

  const list = $("armory-list");
  if (!list) return;
  list.innerHTML = "";

  const cp = ensureCraftPartsObj();
  const tb = ensureTierBlueprints();
  const ownedCnt = state.devTestMode ? WEAPON_CATALOG.length : state.ownedWeapons.length;
  const uniTag = state.uniBlueprints > 0 ? ` · 通用:${state.uniBlueprints}` : "";

  const tierPartSummary = [1, 2, 3, 4, 5].map((t) => {
    const sum = (window.ItemDB?.getCraftPartsByTier?.(t) || []).reduce((acc, pt) => acc + (cp[pt.id] || 0), 0);
    return `T${t}:<b>${sum}</b>`;
  }).join(" ");

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>🔧 軍械合成工坊（T1~T5 細項零件制）</b>（持有 <b>${ownedCnt}/${WEAPON_CATALOG.length}</b> 把）</div>
    <div>📜 藍圖：T1:<b>${tb.t1}</b> T2:<b>${tb.t2}</b> T3:<b>${tb.t3}</b> T4:<b>${tb.t4}</b> T5:<b>${tb.t5}</b>${uniTag}</div>
    <div>🔩 五級零件：${tierPartSummary} · 🧩 破碎:<b>${state.brokenBlueprints || 0}</b> · 💎 祕石:<b>${state.techStones}</b></div>
    <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2);">
      <div class="muted" style="margin-bottom:4px;">🧩 破碎藍圖重鑄（T5 為萬用藍圖且額外 +15% 成功率）：</div>
      <div class="dg-tool-row" id="reforge-btn-row"></div>
    </div>`;

  const rfRow = resBar.querySelector("#reforge-btn-row");
  [1, 2, 3, 4, 5].forEach((tier) => {
    const cost = REFORGE_COSTS[tier];
    const canReforge = (state.brokenBlueprints || 0) >= cost;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `btn-mini ${canReforge ? "gold" : ""}`;
    btn.textContent = `T${tier}藍圖 (${cost}片)`;
    btn.addEventListener("click", () => reforgeBlueprint(tier));
    rfRow?.appendChild(btn);
  });
  list.appendChild(resBar);

  const bar = document.createElement("div");
  bar.className = "style-pills";
  bar.style.marginBottom = "8px";
  ARMORY_CATS.forEach((c) => {
    const cnt = c.id === "all" ? WEAPON_CATALOG.length : WEAPON_CATALOG.filter((w) => w.cat === c.id).length;
    if (c.id !== "all" && cnt === 0) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (armoryFilterCat === c.id ? " active" : "");
    b.textContent = `${c.label}(${cnt})`;
    b.addEventListener("click", () => { armoryFilterCat = c.id; renderArmoryModal(); });
    bar.appendChild(b);
  });
  list.appendChild(bar);

  const filtered = armoryFilterCat === "all"
    ? WEAPON_CATALOG
    : WEAPON_CATALOG.filter((w) => w.cat === armoryFilterCat);

  const heavyInSlot0 = isHeavyWeapon(getSlotWeapon(0));
  const maxUsableStones = Math.min(5, Math.max(0, state.techStones || 0));

  filtered.forEach((w) => {
    const owned = isWeaponOwned(w.id);
    const inSlot = state.loadoutIds.indexOf(w.id);
    const tc = TIER_COLORS[w.tier] || TIER_COLORS[1];
    const bpInfo = findAvailableBlueprint(w);
    const recipe = getWeaponCraftRecipe(w);
    const stonesUsed = clamp(Number(weaponStonePicks[w.id] || 0), 0, maxUsableStones);
    weaponStonePicks[w.id] = stonesUsed;

    const liveRate = Math.min(100, (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0) + stonesUsed * STONE_RATE_BONUS);
    const refundPct = Math.round((STONE_REFUND_RATES[stonesUsed] ?? 0.30) * 100);
    const partsEnough = recipe.every((r) => (cp[r.partId] || 0) >= r.count);
    const canCraft = bpInfo.ok && partsEnough && state.techStones >= stonesUsed;

    const recipePartsTxt = recipe.map((r) => `${getCraftPartName(r.partId)}x${r.count}(${cp[r.partId] || 0})`).join(" · ");
    const heavyTag = isHeavyWeapon(w) ? " [重武·單主武]" : (w.cat === "pistol" ? " [副武]" : " [主武]");

    let equipHtml = "";
    if (!owned) {
      equipHtml = `<button type="button" class="btn-mini ${canCraft ? "gold" : ""} js-craft-w">🔧 合成</button>`;
    } else if (inSlot >= 0) {
      equipHtml = `<button type="button" class="btn-mini accent" disabled>✅ ${inSlot === 2 ? "副武" : `主${inSlot + 1}`}</button>`;
    } else if (w.cat === "pistol") {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-2">裝副武</button>`;
    } else if (isHeavyWeapon(w)) {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝單主武</button>`;
    } else {
      equipHtml = `<button type="button" class="btn-mini accent js-equip-0">裝主1</button>`
        + (heavyInSlot0 ? "" : `<button type="button" class="btn-mini accent js-equip-1">裝主2</button>`);
    }

    const card = document.createElement("div");
    card.className = "armory-card";
    card.style.flexDirection = "column";
    card.style.alignItems = "stretch";
    if (inSlot >= 0) card.style.borderColor = "rgba(56, 189, 248, 0.78)";

    const stoneRowHtml = !owned ? `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:6px;padding-top:6px;border-top:1px dashed rgba(148,163,184,0.22);font-size:11px;">
        <span>💎 投入技術祕石：<b>${stonesUsed}</b>/${maxUsableStones}（機率 <b>${liveRate}%</b> · 退料 ${refundPct}%）</span>
        <span style="display:flex;gap:4px;">
          <button type="button" class="btn-mini js-wstone-dec" ${stonesUsed <= 0 ? "disabled" : ""}>−1</button>
          <button type="button" class="btn-mini gold js-wstone-inc" ${(maxUsableStones <= 0 || stonesUsed >= maxUsableStones) ? "disabled" : ""}>+1</button>
        </span>
      </div>` : "";

    card.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div>
          <b style="color:${tc.color};">[${tc.label}] ${escHtml(w.name)}</b> <span class="muted">${heavyTag} · ${w.ammo.toUpperCase()}</span>
          <div class="muted">射程 ${w.range}m · 傷 ${w.dmg} · 散布 ${w.spread}° · 彈匣 ${w.mag} · 初始鏡 ${w.scopes[w.scopes.length - 1]}x</div>
          ${owned ? "" : `<div class="muted" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">📜${bpInfo.label}x1 · ${recipePartsTxt}</div>`}
        </div>
        <div class="armory-actions">
          <button type="button" class="btn-mini js-test-snd">🔊</button>
          <button type="button" class="btn-mini gold js-mod-open">改裝</button>
          ${equipHtml}
        </div>
      </div>
      ${stoneRowHtml}`;

    card.querySelector(".js-test-snd")?.addEventListener("click", () => playGunshot(w.modelId || w.id));
    card.querySelector(".js-mod-open")?.addEventListener("click", () => openWeaponModModal(w.id));
    card.querySelector(".js-equip-0")?.addEventListener("click", () => equipWeaponToSlot(w, 0));
    card.querySelector(".js-equip-1")?.addEventListener("click", () => equipWeaponToSlot(w, 1));
    card.querySelector(".js-equip-2")?.addEventListener("click", () => equipWeaponToSlot(w, 2));
    card.querySelector(".js-craft-w")?.addEventListener("click", () => craftWeapon(w));
    card.querySelector(".js-wstone-dec")?.addEventListener("click", () => {
      weaponStonePicks[w.id] = clamp(stonesUsed - 1, 0, maxUsableStones);
      renderArmoryModal();
    });
    card.querySelector(".js-wstone-inc")?.addEventListener("click", () => {
      if (state.techStones <= 0) { showToast("💎 包包內沒有技術祕石", 1400); return; }
      weaponStonePicks[w.id] = clamp(stonesUsed + 1, 0, maxUsableStones);
      renderArmoryModal();
    });
    list.appendChild(card);
  });
}

// ==========================================================
// V9.6 測試載具快照還原 & Chen 完整測試者權限面板
// ==========================================================
const DEV_BAG_PRESETS = [
  { tier: 1, maxWeight: 35, label: "T1 無背包 (35kg)" },
  { tier: 2, maxWeight: 45, label: "T2 輕型包 (45kg)" },
  { tier: 3, maxWeight: 60, label: "T3 行軍包 (60kg)" },
  { tier: 4, maxWeight: 70, label: "T4 重裝囊 (70kg)" },
];

const DEV_ARMOR_PRESETS = [
  { level: 0, maxHp: 0,   label: "無防彈衣 (0)" },
  { level: 1, maxHp: 100, label: "Lv.1 鋼芯甲 (100)" },
  { level: 2, maxHp: 200, label: "Lv.2 陶瓷甲 (200)" },
  { level: 3, maxHp: 300, label: "Lv.3 重裝甲 (300)" },
];

function isNpcInteractionSafe() {
  const v9 = getV9SceneEntities?.();
  return Boolean(v9 && (v9.activeNpc || v9.roadMission));
}

function captureTestVehicleSnapshot() {
  if (state.testVehicleSnapshot) return;
  state.testVehicleSnapshot = {
    ...createVitalsSnapshot(),
    deaths: state.deaths,
  };
}

function restoreTestVehicleSnapshot(reason = "測試載具結束") {
  clearTestVehicles();
  const s = state.testVehicleSnapshot;
  if (!s) return;
  applyVitalsSnapshot(s);
  if (typeof s.deaths === "number") state.deaths = s.deaths;
  state.deadUntil = 0;
  state.firing = false;
  state.riotActive = false;
  state.testVehicleSnapshot = null;
  $("death-overlay")?.classList.add("hidden");
  playTone("loot");
  showToast(`🧪 ${reason}：已立即回復測試前血量、護甲、護盾、彈藥與消耗品！`, 2600);
  updateHudDom();
}

function enterDevTestMode() {
  if (state.devTestMode) return;
  state.devBackupSnapshot = {
    coins: state.coins,
    points: state.points,
    hp: state.hp,
    armorHp: state.armorHp,
    maxArmorHp: state.maxArmorHp || MAX_ARMOR_HP,
    helmetTier: state.helmetTier,
    helmetHp: state.helmetHp,
    helmetMaxHp: state.helmetMaxHp,
    bagTier: state.bagTier,
    maxBagWeight: state.maxBagWeight,
    hasRiotShield: state.hasRiotShield,
    riotHp: state.riotHp,
    riotBrokenUntil: state.riotBrokenUntil,
    ownedWeapons: state.ownedWeapons.slice(),
    loadoutIds: state.loadoutIds.slice(),
    equippedMods: JSON.parse(JSON.stringify(state.equippedMods || {})),
    ownedMods: state.ownedMods.slice(),
    ammo: state.ammo.slice(),
    ammoReserve: { ...state.ammoReserve },
    rockets: state.rockets,
    revives: state.revives,
    inv: { ...state.inv },
    quickThrowables: { ...state.quickThrowables },
    techStones: state.techStones,
    craftParts: { ...ensureCraftPartsObj() },
    tierBlueprints: { ...ensureTierBlueprints() },
    brokenBlueprints: state.brokenBlueprints,
  };
  state.devTestMode = true;
  for (let i = 0; i < 3; i++) {
    const sw = getSlotWeapon(i);
    if (sw) state.ammo[i] = sw.mag;
  }
  state.riotHp = RIOT_MAX_HP;
  state.riotBrokenUntil = 0;
  showToast("🛠️ 測試者模式已開啟：無限信用／無限榮譽、全槍械配件與裝備調整已解鎖", 2400);
}

function exitDevTestMode(silent = false) {
  if (!state.devTestMode) return;
  state.devTestMode = false;
  state.devGodMode = false;
  const b = state.devBackupSnapshot;
  if (b) {
    state.coins = b.coins;
    state.points = b.points;
    state.hp = b.hp;
    state.armorHp = b.armorHp;
    state.maxArmorHp = b.maxArmorHp;
    state.helmetTier = b.helmetTier;
    state.helmetHp = b.helmetHp;
    state.helmetMaxHp = b.helmetMaxHp;
    state.bagTier = b.bagTier;
    state.maxBagWeight = b.maxBagWeight;
    state.hasRiotShield = b.hasRiotShield;
    state.riotHp = b.riotHp;
    state.riotBrokenUntil = b.riotBrokenUntil;
    state.ownedWeapons = b.ownedWeapons.slice();
    state.loadoutIds = b.loadoutIds.slice();
    state.equippedMods = JSON.parse(JSON.stringify(b.equippedMods || {}));
    state.ownedMods = b.ownedMods.slice();
    state.ammo = b.ammo.slice();
    state.ammoReserve = { ...b.ammoReserve };
    state.rockets = b.rockets;
    state.revives = b.revives;
    state.inv = { ...b.inv };
    state.quickThrowables = { ...b.quickThrowables };
    state.techStones = b.techStones;
    state.craftParts = { ...b.craftParts };
    state.tierBlueprints = { ...b.tierBlueprints };
    state.brokenBlueprints = b.brokenBlueprints;
    state.devBackupSnapshot = null;
  }
  state.weaponIdx = 0;
  captureAcLedger();
  if (!silent) showToast("🛠️ 測試者模式已關閉：所有信用、榮譽、裝備等級、血量與護甲已恢復原樣", 2400);
}

function setupChenTesterPanel() {
  const panel = $("dev-chen-panel");
  if (!panel) return;
  panel.classList.toggle("hidden", !state.isDevChen);
  if (!state.isDevChen) return;

  const curArmorLvl = state.maxArmorHp >= 300 ? 3 : (state.maxArmorHp >= 200 ? 2 : (state.maxArmorHp >= 100 ? 1 : 0));

  panel.innerHTML = `
    <div style="color:#fde047;font-weight:800;margin-bottom:4px;">🛠️ Chen 測試者模式（關閉即全數還原原存檔）</div>
    <label class="toggle-row" style="padding:4px 0;">
      <span>開啟全權限（無限信用/榮譽・全槍械・免扣費）</span>
      <input id="chk-chen-test-mode" type="checkbox" ${state.devTestMode ? "checked" : ""} />
    </label>
    ${state.devTestMode ? `
      <label class="toggle-row" style="padding:4px 0;">
        <span>✨ 無敵模式（不受到任何傷害）</span>
        <input id="chk-chen-god-mode" type="checkbox" ${state.devGodMode ? "checked" : ""} />
      </label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0;font-size:11.5px;">
        <label>🎒 背包等級
          <select id="sel-chen-bag" class="mini-select" style="width:100%;margin-top:2px;">
            ${DEV_BAG_PRESETS.map((b) => `<option value="${b.tier}" ${state.bagTier === b.tier ? "selected" : ""}>${b.label}</option>`).join("")}
          </select>
        </label>
        <label>🪖 頭盔等級
          <select id="sel-chen-helmet" class="mini-select" style="width:100%;margin-top:2px;">
            <option value="0" ${state.helmetTier === 0 ? "selected" : ""}>無頭盔</option>
            <option value="1" ${state.helmetTier === 1 ? "selected" : ""}>T1 (60)</option>
            <option value="2" ${state.helmetTier === 2 ? "selected" : ""}>T2 (100)</option>
            <option value="3" ${state.helmetTier === 3 ? "selected" : ""}>T3 (150)</option>
          </select>
        </label>
        <label style="grid-column:1/-1;">🛡️ 防彈衣等級
          <select id="sel-chen-armor" class="mini-select" style="width:100%;margin-top:2px;">
            ${DEV_ARMOR_PRESETS.map((a) => `<option value="${a.level}" ${curArmorLvl === a.level ? "selected" : ""}>${a.label}</option>`).join("")}
          </select>
        </label>
      </div>
    ` : ""}
    <div class="dg-tool-row" style="margin:4px 0 0 0;">
      <button type="button" class="btn-mini accent" id="btn-chen-spawn-apc">🚜 測試裝甲車(敗勝回復)</button>
      <button type="button" class="btn-mini gold" id="btn-chen-spawn-tank">🛡️ 測試主戰坦克(敗勝回復)</button>
    </div>`;

  panel.querySelector("#chk-chen-test-mode")?.addEventListener("change", (e) => {
    if (e.target.checked) enterDevTestMode();
    else exitDevTestMode(false);
    setupChenTesterPanel();
    syncDistanceWheelPanel();
    renderWeaponStrip();
    updateHudDom();
  });

  panel.querySelector("#chk-chen-god-mode")?.addEventListener("change", (e) => {
    state.devGodMode = Boolean(e.target.checked);
    if (state.devGodMode) state.hp = MAX_HP;
    showToast(state.devGodMode ? "✨ 已開啟無敵模式（免疫所有傷害）" : "⚔️ 已關閉無敵模式", 1500);
    updateHudDom();
  });

  panel.querySelector("#sel-chen-bag")?.addEventListener("change", (e) => {
    const pick = DEV_BAG_PRESETS.find((b) => b.tier === Number(e.target.value)) || DEV_BAG_PRESETS[0];
    state.bagTier = pick.tier;
    state.maxBagWeight = pick.maxWeight;
    showToast(`🎒 測試背包已調整為 ${pick.label}`, 1400);
    updateHudDom();
  });

  panel.querySelector("#sel-chen-helmet")?.addEventListener("change", (e) => {
    const t = Number(e.target.value) || 0;
    if (t <= 0) {
      state.helmetTier = 0; state.helmetHp = 0; state.helmetMaxHp = 0;
    } else {
      const hm = HELMET_TIERS[t] || HELMET_TIERS[1];
      state.helmetTier = t; state.helmetMaxHp = hm.maxHp; state.helmetHp = hm.maxHp;
    }
    showToast(`🪖 測試頭盔已調整為 ${t > 0 ? `T${t}` : "無"}`, 1400);
    updateHudDom();
  });

  panel.querySelector("#sel-chen-armor")?.addEventListener("change", (e) => {
    const pick = DEV_ARMOR_PRESETS.find((a) => a.level === Number(e.target.value)) || DEV_ARMOR_PRESETS[2];
    state.maxArmorHp = pick.maxHp || MAX_ARMOR_HP;
    state.armorHp = pick.maxHp;
    showToast(`🛡️ 測試防彈衣已調整為 ${pick.label}`, 1400);
    updateHudDom();
  });

  panel.querySelector("#btn-chen-spawn-apc")?.addEventListener("click", () => {
    captureTestVehicleSnapshot();
    spawnArmoredVehicle("apc", state.lat, state.lng, state.heading, 24, { isTestEntity: true });
    closeAllModals();
  });
  panel.querySelector("#btn-chen-spawn-tank")?.addEventListener("click", () => {
    captureTestVehicleSnapshot();
    spawnArmoredVehicle("tank", state.lat, state.lng, state.heading, 28, { isTestEntity: true });
    closeAllModals();
  });
}

function syncDungeonMapPins() {
  setDungeonMarkers(buildDungeonMapMarkers(state, (site) => {
    openDungeonSiteModal(site);
  }, nowMs()));
}

async function syncSelf(force = false) {
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return;
  verifyAntiTamperIntegrity();
  const now = nowMs();
  if (!force && now - lastSyncMs < 1800) { state.syncSkipped += 1; return; }
  lastSyncMs = now;
  try {
    if (state.devTestMode) {
      await fb.setDoc(fb.doc(db, "players", state.uid), {
        uid: state.uid,
        sessionId: state.sessionId,
        codename: state.codename,
        online: state.inGame,
        lat: Number(state.lat.toFixed(6)),
        lng: Number(state.lng.toFixed(6)),
        accuracy: Math.round(state.accuracy),
        heading: Math.round(state.heading),
        floor: state.floor,
        shieldOn: isProtectionActive(now) || isNpcInteractionSafe(),
        npcSafe: isNpcInteractionSafe(),
        inCover: Boolean(state.inCover),
        peeking: Boolean(state.peeking),
        appearance: state.appearance,
        lastSeenMs: now,
      }, { merge: true });
      return;
    }

    await fb.setDoc(fb.doc(db, "players", state.uid), {
      uid: state.uid,
      sessionId: state.sessionId,
      codename: state.codename,
      boundCodename: state.boundCodename || "",
      online: state.inGame,
      lat: Number(state.lat.toFixed(6)),
      lng: Number(state.lng.toFixed(6)),
      accuracy: Math.round(state.accuracy),
      heading: Math.round(state.heading),
      floor: state.floor,
      hp: Math.round(state.hp),
      armorHp: Math.round(state.armorHp),
      helmetTier: state.helmetTier,
      helmetHp: Math.round(state.helmetHp),
      helmetMaxHp: Math.round(state.helmetMaxHp),
      hasRiotShield: Boolean(state.hasRiotShield),
      kills: state.kills,
      deaths: state.deaths,
      points: Math.max(0, Math.floor(state.points)),
      coins: Math.max(0, Math.floor(state.coins)),
      starterClaimed: state.starterClaimed,
      starterMigratedV92: true,
      rockets: state.rockets,
      revives: state.revives,
      lotteryTicketMonth: state.lotteryTicketMonth || "",
      inv: state.inv,
      quickThrowables: state.quickThrowables,
      daily: state.daily || null,
      bagTier: state.bagTier,
      maxBagWeight: state.maxBagWeight,
      lootBag: state.lootBag.slice(0, 50),
      stash: state.stash.slice(0, STASH_MAX_SLOTS),
      appearance: state.appearance,
      ownedWeapons: state.ownedWeapons,
      loadoutIds: state.loadoutIds,
      equippedMods: state.equippedMods,
      ownedMods: state.ownedMods,
      ammoReserve: state.ammoReserve,
      blueprints: state.blueprints,
      uniBlueprints: state.uniBlueprints,
      tierBlueprints: ensureTierBlueprints(),
      brokenBlueprints: Math.max(0, Number(state.brokenBlueprints || 0)),
      craftParts: ensureCraftPartsObj(),
      parts: state.parts,
      craftMats: state.craftMats,
      techStones: Math.max(0, Math.floor(state.techStones)),
      shieldOn: isProtectionActive(now) || isNpcInteractionSafe(),
      npcSafe: isNpcInteractionSafe(),
      riotActive: state.riotActive,
      riotHp: Math.round(state.riotHp),
      inCover: Boolean(state.inCover),
      peeking: Boolean(state.peeking),
      deadUntil: state.deadUntil,
      partyCode: state.partyCode,
      partyKey: state.partyKey,
      partyJoinedAt: state.partyJoinedAt,
      partyLeaderUid: state.partyLeaderUid,
      partyLeaderUpdatedAt: state.partyLeaderUpdatedAt,
      integritySig: makeIntegritySig(),
      lastSeenMs: now,
    }, { merge: true });
  } catch (_) {}
}

async function sendPvpHitEvent(targetUid, dmg, isHeadshot, hitZone = "torso") {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid) return;
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      dmg, headshot: Boolean(isHeadshot), hitZone, ts: nowMs(),
    });
  } catch (_) {}
}

function attachPlayersListener() {
  if (!db || !fb?.collection || !fb?.onSnapshot) return;
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} }
  unsubPlayers = fb.onSnapshot(fb.collection(db, "players"), (snap) => {
    const now = nowMs();
    snap.docChanges().forEach((chg) => {
      const d = chg.doc.data();
      if (!d || d.uid === state.uid) return;
      if (chg.type === "removed" || !d.online || now - (d.lastSeenMs || 0) > ACTIVE_WINDOW_MS) {
        state.enemies.delete(d.uid);
        return;
      }
      const prev = state.enemies.get(d.uid);
      state.enemies.set(d.uid, { ...d, dispLat: prev?.dispLat ?? d.lat, dispLng: prev?.dispLng ?? d.lng });
    });
  }, () => {});
}

function attachHitEventsListener() {
  if (unsubHitEvents) { try { unsubHitEvents(); } catch (_) {} unsubHitEvents = null; }
  if (!db || !fb?.collection || !fb?.query || !fb?.where || !fb?.onSnapshot || !state.uid) return;
  handledHitIds.clear();
  try {
    const q = fb.query(fb.collection(db, "hit_events"), fb.where("toUid", "==", state.uid));
    unsubHitEvents = fb.onSnapshot(q, (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type !== "added") return;
        const id = chg.doc.id;
        if (handledHitIds.has(id)) return;
        handledHitIds.add(id);
        const ev = chg.doc.data() || {};
        if ((ev.ts || 0) < state.loginTs) return;
        if (isNpcInteractionSafe()) return;
        applyPlayerDamage(ev.dmg || 15, ev.fromName || "敵方特勤", ev.hitZone || (ev.headshot ? "head" : "torso"), { isPvp: true });
      });
    }, () => {});
  } catch (_) {}
}

function handleToggleShieldButton() {
  const now = nowMs();
  if (state.vehicleShieldOn) {
    showToast("🚗 載具移動保護中（40~180 km/h），降速後自動解除", 1600);
    return;
  }
  if (now < state.forcedShieldUntil) {
    showToast(`🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s），無法關閉`, 1600);
    return;
  }
  if (!state.shieldOn) {
    if (state.inDungeon) {
      showToast("🚫 副本進行中禁止開啟自動保護裝置", 1800);
      return;
    }
    if (now < state.shieldLockUntil) {
      showToast(`🔒 戰鬥鎖定中，剩餘 ${fmtMMSS(state.shieldLockUntil - now)} 才可開啟自動保護`, 2000);
      return;
    }
    state.shieldOn = true;
    showToast("🛡️ 已開啟自動保護裝置（點射擊鍵可快捷解除）", 1600);
  } else {
    state.shieldOn = false;
    showToast("⚔️ 已關閉自動保護裝置，恢復作戰", 1400);
  }
  updateHudDom();
  syncSelf(true);
}

// ── V9.6 同步左右扇形節點位置與朝內展開方向（配合左手模式與左右互換） ──
function syncRadialLayout() {
  const leftSlot = $("slot-radial-left");
  const rightSlot = $("slot-radial-right");
  const gadWrap = $("radial-gadget-wrap");
  const supWrap = $("radial-supply-wrap");
  if (!leftSlot || !rightSlot || !gadWrap || !supWrap) return;

  if (state.swapRadials) {
    if (leftSlot.firstElementChild !== supWrap) leftSlot.appendChild(supWrap);
    if (rightSlot.firstElementChild !== gadWrap) rightSlot.appendChild(gadWrap);
  } else {
    if (leftSlot.firstElementChild !== gadWrap) leftSlot.appendChild(gadWrap);
    if (rightSlot.firstElementChild !== supWrap) rightSlot.appendChild(supWrap);
  }

  // 左手模式會透過 CSS order 把左右欄視覺對調，因此扇形展開方向要跟著視覺左右側翻轉
  const leftColSide = state.leftHand ? "right" : "left";
  const rightColSide = state.leftHand ? "left" : "right";
  if (leftSlot.firstElementChild) leftSlot.firstElementChild.dataset.side = leftColSide;
  if (rightSlot.firstElementChild) rightSlot.firstElementChild.dataset.side = rightColSide;
}

function updateHudDom() {
  const now = nowMs();
  if ($("player-name")) {
    const devTag = state.devTestMode ? (state.devGodMode ? " ✨" : " 🛠️") : "";
    $("player-name").textContent = (state.helmetHp > 0 ? `${state.codename} 🪖` : state.codename) + devTag;
  }

  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  if ($("hp-num")) $("hp-num").textContent = `${Math.round(state.hp)}/${MAX_HP}`;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, MAX_HP)}%`;
  if ($("hud-armor-num")) $("hud-armor-num").textContent = `${Math.round(state.armorHp ?? 0)}/${maxArm}`;
  if ($("hud-armor-fill")) $("hud-armor-fill").style.width = `${clamp(((state.armorHp ?? 0) / Math.max(1, maxArm)) * 100, 0, 100)}%`;

  const covPill = $("hud-cover-pill");
  if (covPill) {
    if (state.inCover && !state.peeking) {
      covPill.className = "cover-pill";
      covPill.textContent = "🧱 隱蔽";
    } else if (state.peeking) {
      covPill.className = "cover-pill peeking";
      covPill.textContent = "👀 露頭";
    } else {
      covPill.className = "cover-pill hidden";
    }
  }
  $("cover-banner")?.classList.toggle("hidden", !(state.inCover && !state.peeking));

  const bagSum = getLootBagSummary(state);
  const debuffPill = $("hud-debuff-pill");
  if (debuffPill) {
    const debuffs = [];
    if (state.hp > 0 && state.hp < 35) debuffs.push("💓殘血抖動");
    if (now < (state.flashBlindUntil || 0)) debuffs.push("⚡致盲");
    if (now < (state.crippledUntil || 0)) debuffs.push("🦵致殘");
    if (bagSum.pct >= 85) debuffs.push("🏋️超重");
    if (debuffs.length > 0) {
      debuffPill.classList.remove("hidden");
      debuffPill.textContent = debuffs.join(" ");
    } else {
      debuffPill.classList.add("hidden");
    }
  }

  const bagBtn = $("btn-bag-dock");
  if (bagBtn) {
    bagBtn.classList.remove("wt-green", "wt-yellow", "wt-red");
    bagBtn.classList.add(bagSum.pct >= 85 ? "wt-red" : (bagSum.pct >= 60 ? "wt-yellow" : "wt-green"));
  }
  if ($("hud-weight-pill")) {
    $("hud-weight-pill").textContent = `${Number(bagSum.totalWeight).toFixed(1)}kg · ${bagSum.pct}%`;
  }

  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;
  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;

  const hasShieldAccess = state.hasRiotShield || state.devTestMode;
  $("ctrl-riot-wrap")?.classList.toggle("empty-slot", !hasShieldAccess);

  const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
  const riotPill = $("riot-pill");
  if (riotPill && hasShieldAccess) {
    if (broken) {
      riotPill.classList.add("broken");
      riotPill.textContent = `💥 破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}`;
    } else {
      riotPill.classList.remove("broken");
      riotPill.textContent = `🛡️ ${Math.round(state.riotHp)}/${RIOT_MAX_HP}`;
    }
  }
  $("btn-riot")?.classList.toggle("active", state.riotActive);

  $("controls-grid")?.classList.toggle("left-hand", Boolean(state.leftHand));
  syncRadialLayout();

  const qt = state.quickThrowables || { flash: 0, smoke: 0, frag: 0 };
  if ($("radial-supply-cnt")) $("radial-supply-cnt").textContent = String(state.inv?.med || 0);
  if ($("fan-cnt-plate")) $("fan-cnt-plate").textContent = String(state.inv?.plate || 0);
  if ($("fan-cnt-sedative")) $("fan-cnt-sedative").textContent = String(state.inv?.sedative || 0);
  if ($("fan-cnt-apAmmo")) $("fan-cnt-apAmmo").textContent = String(state.inv?.apAmmo || 0);
  if ($("fan-cnt-adrA")) $("fan-cnt-adrA").textContent = String(state.inv?.adrA || 0);

  const activeG = state.heldThrowable || state.lastThrowableType || "flash";
  const gIconMap = { flash: "⚡", smoke: "💨", frag: "💣" };
  const gLblMap = { flash: "閃光", smoke: "煙霧", frag: "手榴彈" };
  if ($("radial-gadget-icon")) $("radial-gadget-icon").textContent = gIconMap[activeG] || "⚡";
  if ($("radial-gadget-lbl")) $("radial-gadget-lbl").textContent = state.heldThrowable ? (gLblMap[state.heldThrowable] || "道具") : "道具";
  if ($("radial-gadget-cnt")) {
    $("radial-gadget-cnt").textContent = state.devTestMode ? "∞" : String(qt[activeG] || 0);
  }
  $("btn-radial-gadget")?.classList.toggle("frag-armed", Boolean(state.heldThrowable));
  if ($("fan-cnt-smoke")) $("fan-cnt-smoke").textContent = state.devTestMode ? "∞" : String(qt.smoke);
  if ($("fan-cnt-frag")) $("fan-cnt-frag").textContent = state.devTestMode ? "∞" : String(qt.frag);
  if ($("fan-cnt-flash")) $("fan-cnt-flash").textContent = state.devTestMode ? "∞" : String(qt.flash);

  const shieldActive = isProtectionActive(now);
  const manualUnlock = isManualUnlockableShield(now);
  const npcSafe = isNpcInteractionSafe();
  const btnShieldSet = $("btn-toggle-shield");
  if (btnShieldSet) {
    if (state.vehicleShieldOn) {
      btnShieldSet.disabled = true;
      btnShieldSet.textContent = `🚗 載具自動保護中 (${Math.round(state.speedKmh)} km/h)`;
    } else if (now < state.forcedShieldUntil) {
      btnShieldSet.disabled = true;
      btnShieldSet.textContent = `🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s）`;
    } else if (state.inDungeon) {
      btnShieldSet.disabled = true;
      btnShieldSet.textContent = "🔒 自動保護（副本中禁止開啟）";
    } else if (!state.shieldOn && now < state.shieldLockUntil) {
      btnShieldSet.disabled = true;
      btnShieldSet.textContent = `🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`;
    } else {
      btnShieldSet.disabled = false;
      btnShieldSet.textContent = state.shieldOn ? "🛡️ 自動保護：已開啟（點此關閉）" : "🛡️ 自動保護：已關閉（點此開啟）";
    }
  }
  if ($("chk-shield")) $("chk-shield").checked = shieldActive;
  const shieldBanner = $("shield-banner");
  if (shieldBanner) {
    if (shieldActive) {
      shieldBanner.classList.remove("hidden");
      shieldBanner.textContent = manualUnlock
        ? "🛡️ 自動保護啟動中 · 點擊射擊鍵可快捷解除"
        : "🛡️ 強制／載具保護啟動中 · 已鎖定開火與投擲";
    } else if (npcSafe) {
      shieldBanner.classList.remove("hidden");
      shieldBanner.textContent = "💬 NPC 對話／任務進行中 · PvP 免互射保護";
    } else {
      shieldBanner.classList.add("hidden");
    }
  }

  const curW = getCurrentWeapon();
  const isLauncherMode = !state.heldThrowable && (state.rocketEquipped || curW.cat === "launcher");
  const btnFire = $("btn-fire");
  if (btnFire) {
    btnFire.classList.toggle("shield-unlock-mode", manualUnlock);
    btnFire.classList.toggle("throw-mode", !manualUnlock && Boolean(state.heldThrowable));
    btnFire.classList.toggle("rocket-mode", !manualUnlock && isLauncherMode);

    if ($("fire-title")) {
      $("fire-title").textContent = manualUnlock
        ? "🛡️ 解除"
        : (state.heldThrowable ? "THROW" : (isLauncherMode ? "LAUNCH" : "FIRE"));
    }
    if ($("fire-sub")) {
      $("fire-sub").textContent = manualUnlock
        ? "點此關閉保護"
        : (state.actionFx?.endAt > now
          ? (state.actionFx.type === "plate" ? "換板中..." : "注射中...")
          : (state.equipUntil > now
            ? "切槍中..."
            : (state.reloadingUntil > now
              ? "換彈中..."
              : (state.heldThrowable
                ? `${state.throwPreviewDist}m`
                : (isLauncherMode ? `${state.rocketDist}m` : (curW.auto ? "長按連發" : "單發點擊"))))));
    }
  }

  const zoom = getCurrentZoom();
  const scopeBtn = $("btn-scope");
  if (scopeBtn) {
    scopeBtn.textContent = curW.cat === "shotgun" ? "🔍 無鏡" : `🔍 ${zoom}x`;
    scopeBtn.disabled = curW.cat === "shotgun" || curW.scopes.length <= 1 || Boolean(state.heldThrowable);
  }
  $("scope-overlay")?.classList.toggle("hidden", zoom <= 1);
  if ($("scope-label")) $("scope-label").textContent = `${zoom}x`;

  const ac = getAcLockState();
  const acBanner = $("ac-banner");
  if (acBanner) {
    acBanner.classList.toggle("hidden", !ac.locked);
    acBanner.classList.toggle("danger", ac.locked);
    acBanner.textContent = ac.reason;
  }

  const dgBanner = $("dungeon-banner");
  if (dgBanner) {
    if (state.inDungeon && state.dungeon) {
      dgBanner.classList.remove("hidden");
      const aliveCnt = state.dungeonEnemies.filter((m) => m.hp > 0).length;
      if ($("dg-banner-text")) {
        $("dg-banner-text").textContent = `${state.dungeon.variant.icon} ${state.dungeon.variant.label} · 第 ${state.dungeon.wave}/${state.dungeon.maxWaves} 波 · 剩 ${aliveCnt} 隻`;
      }
    } else {
      dgBanner.classList.add("hidden");
    }
  }

  const isDeadPvp = !state.inDungeon && now < state.deadUntil;
  $("death-overlay")?.classList.toggle("hidden", !isDeadPvp);
  if (isDeadPvp && $("death-timer")) $("death-timer").textContent = fmtMMSS(state.deadUntil - now);

  const daily = ensureDailyReset(state);
  const adRem = Math.max(0, AD_REVIVE_DAILY_MAX - daily.adReviveCount);
  if ($("btn-use-revive")) $("btn-use-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
  if ($("btn-ad-revive")) $("btn-ad-revive").textContent = `📺 看廣告復活（今日剩 ${adRem}/${AD_REVIVE_DAILY_MAX}）`;
  if ($("btn-dg-wipe-revive")) $("btn-dg-wipe-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
  if ($("btn-dg-wipe-ad")) $("btn-dg-wipe-ad").textContent = `📺 看廣告復活（今日剩 ${adRem}/${AD_REVIVE_DAILY_MAX}）`;

  const dgStats = getDungeonStats();
  if ($("set-dg-status")) $("set-dg-status").textContent = `${dgStats.osmStatus} · 載具 ${dgStats.v9Vehicles} / NPC ${dgStats.v9Npcs} / 寶箱 ${dgStats.v9Crates}`;
  if ($("set-ac-speed")) $("set-ac-speed").textContent = `${Math.round(state.speedKmh)} km/h`;
  if ($("set-ac-status")) $("set-ac-status").textContent = ac.locked ? "載具保護中 (40~180)" : `正常（違規 ${state.acViolations}/${MAX_AC_VIOLATIONS}）`;
  if ($("set-ac-clock")) $("set-ac-clock").textContent = `${state.clockOffsetMs >= 0 ? "+" : ""}${state.clockOffsetMs} ms`;
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.syncSkipped);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.hitBatched);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google 綁定" : "遊客"}${state.isDevChen ? " · Chen Dev" : ""})`;

  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
}

async function enterBattlefield(isGoogle = false) {
  unlockAudio();
  const partyCheck = readPartyInputs();
  if (!partyCheck.ok) { showLobbyError(`⚠️ ${partyCheck.error}`); return; }

  const rawName = ($("input-codename")?.value || "").trim();
  const candidateName = rawName || (readDeviceLoginLock()?.codename || `獵鷹-${Math.floor(10 + Math.random() * 89)}`);

  if (!isGoogle) {
    let guestUid = "";
    try { guestUid = localStorage.getItem(GUEST_UID_KEY) || ""; } catch (_) {}
    if (!guestUid) {
      guestUid = `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      try { localStorage.setItem(GUEST_UID_KEY, guestUid); } catch (_) {}
    }
    state.uid = guestUid;
  }

  const lockCheck = checkDeviceLoginLock(isGoogle, state.uid, candidateName);
  if (!lockCheck.ok) {
    if (isGoogle && auth && fb?.signOut) { try { await fb.signOut(auth); } catch (_) {} }
    showLobbyError(lockCheck.error);
    return;
  }

  const { cloudClaimed } = await loadCloudProfile(state.uid);

  const nameCheck = await verifyAndBindCodename(isGoogle, state.uid, candidateName);
  if (!nameCheck.ok) {
    if (isGoogle && auth && fb?.signOut) { try { await fb.signOut(auth); } catch (_) {} }
    showLobbyError(nameCheck.error);
    return;
  }

  state.codename = nameCheck.codename;
  state.isDevChen = state.codename.trim().toLowerCase() === "chen";
  state.devTestMode = false;
  state.devGodMode = false;
  state.devBackupSnapshot = null;
  state.testVehicleSnapshot = null;
  state.isGoogle = isGoogle;
  state.sessionId = generateSessionId();
  state.loginTs = nowMs();
  state.acViolations = 0;

  if (partyCheck.partyCode) {
    const pKey = await buildPartyKey(partyCheck.partyCode, partyCheck.partyPass);
    const joinRes = await validatePartyJoin(db, fb, state.uid, partyCheck.partyCode, pKey, ACTIVE_WINDOW_MS, state.loginTs);
    if (!joinRes.ok) { showLobbyError(`⚠️ ${joinRes.error}`); return; }
    state.partyCode = partyCheck.partyCode;
    state.partyPass = partyCheck.partyPass;
    state.partyKey = pKey;
    state.partyJoinedAt = state.loginTs;
  } else {
    state.partyCode = ""; state.partyPass = ""; state.partyKey = "";
  }

  saveDeviceLoginLock(isGoogle, state.uid, state.codename);
  $("boot-error-box")?.classList.add("hidden");

  claimStarterCoins(state, isGoogle, cloudClaimed);
  ensureDailyReset(state);
  ensureCraftPartsObj();
  ensureLocalMedkits();
  captureAcLedger();

  state.inGame = true;
  $("login-screen")?.classList.remove("active");
  $("game-screen")?.classList.add("active");

  setupChenTesterPanel();
  if (state.isDevChen) {
    showToast("🛠️ 歡迎 Chen！可於「⚙️ 設定」開啟完整測試者權限或召喚測試載具", 2800);
  }

  syncDistanceWheelPanel();
  renderWeaponStrip();
  renderSupplyStrip();
  updateHudDom();

  await syncSelf(true);
  attachSessionGuard();
  attachExchangeListeners(db, fb);

  startCamera();
  startOrientationSensors();
  startGpsWatch();
  attachPlayersListener();
  attachHitEventsListener();
  attachDungeonSlotListener(db, fb);
  refreshNearbyParkSites(state.lat, state.lng, false).then(() => syncDungeonMapPins());
  startTutorial(false);
}

async function logoutToLobby(isKicked = false) {
  if (state.devTestMode) exitDevTestMode(true);
  if (state.testVehicleSnapshot) restoreTestVehicleSnapshot("登出取消測試");

  state.inGame = false;
  state.firing = false;
  state.riotActive = false;
  state.rocketEquipped = false;
  state.heldThrowable = null;
  state.fragEquipped = false;
  state.actionFx = null;
  state.aiEnabled = false;
  state.aiBoxes = [];
  if ($("chk-ai")) $("chk-ai").checked = false;
  $("rocket-wheel-panel")?.classList.add("hidden");

  clearTutorialHighlight();
  clearV9Scene();
  closeAllModals();
  closeTacMap();
  detachSessionGuard();
  detachExchangeListeners();
  stopCamera();

  try { detachDungeonSlotListener(); } catch (_) {}
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} unsubPlayers = null; }
  if (unsubHitEvents) { try { unsubHitEvents(); } catch (_) {} unsubHitEvents = null; }

  if (!isKicked) {
    await syncSelf(true);
  }
  if (state.isGoogle && auth && fb?.signOut) {
    try { await fb.signOut(auth); } catch (_) {}
  }

  $("game-screen")?.classList.remove("active");
  $("login-screen")?.classList.add("active");
  if (!isKicked) {
    refreshLobbyDeviceLockBanner();
    showToast("👋 已安全登出返回大廳", 1600);
  }
}

function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;

  const dt = Math.min(0.1, lastFrameMs ? (ts - lastFrameMs) / 1000 : 0.016);
  lastFrameMs = ts;
  const now = nowMs();

  if (state.devTestMode && state.devGodMode) {
    state.hp = MAX_HP;
    state.deadUntil = 0;
  }

  if (state.testVehicleSnapshot && !state.inDungeon && (state.hp <= 0 || state.deadUntil > now)) {
    restoreTestVehicleSnapshot("測試載具戰敗");
  }

  if (state.actionFx && now >= state.actionFx.endAt) {
    state.actionFx = null;
  }

  sampleCoverCamera(now);
  stepIndoorAiDetection(now);

  if (state.reloadingUntil > 0 && now >= state.reloadingUntil) {
    state.reloadingUntil = 0;
    const w = getCurrentWeapon();
    if (state.devTestMode) {
      state.ammo[state.weaponIdx] = w.mag;
    } else if (w.ammo === "rocket") {
      const curInMag = state.ammo[state.weaponIdx] || 0;
      const need = Math.max(0, w.mag - curInMag);
      const take = Math.min(need, Math.max(0, state.rockets || 0));
      state.rockets -= take;
      state.ammo[state.weaponIdx] = curInMag + take;
    } else {
      const curInMag = state.ammo[state.weaponIdx] || 0;
      const need = Math.max(0, w.mag - curInMag);
      const avail = Math.max(0, Number(state.ammoReserve?.[w.ammo] || 0));
      const take = Math.min(need, avail);
      state.ammoReserve[w.ammo] = avail - take;
      state.ammo[state.weaponIdx] = curInMag + take;
    }
  }

  if ((state.hasRiotShield || state.devTestMode) && state.riotHp <= 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
    state.riotHp = RIOT_MAX_HP;
    showToast("🛡️ 防爆盾冷卻完畢，耐久已自動回復 (300/300)", 2200);
  } else if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
  }

  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) {
    state.forcedShieldUntil = 0;
  }

  // 即時更新手持投擲物的鏡頭仰角預估距離與目標鎖定名稱
  if (state.heldThrowable) {
    const sol = computeThrowSolution(state.heldThrowable, now, false);
    state.throwPreviewDist = sol.distM;
    state.throwLockedName = sol.lockedName;
  }

  const w = getCurrentWeapon();
  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 3.8);

  const isMoving = now < state.movingUntil;
  const targetMoveMult = isMoving ? (state.speedKmh >= 8 ? 1.58 : 1.34) : 1.0;
  state.moveSpreadMult = state.moveSpreadMult + (targetMoveMult - state.moveSpreadMult) * Math.min(1, dt * 6);

  const bagSum = getLootBagSummary(state);
  const hpSway = state.hp < 35 ? 1.45 : 1.0;
  const wtSway = bagSum.pct >= 100 ? 1.6 : (bagSum.pct >= 75 ? 1.28 : 1.0);
  const sedMult = now < (state.sedativeUntil || 0) ? 0.5 : 1.0;
  const crippleSway = now < (state.crippledUntil || 0) ? 1.35 : 1.0;
  state.swayMult = Number((hpSway * wtSway * sedMult * crippleSway).toFixed(2));

  if (state.firing) fireOneShot();

  state.enemies.forEach((e) => {
    e.dispLat = (e.dispLat ?? e.lat) + (e.lat - (e.dispLat ?? e.lat)) * Math.min(1, dt * 8);
    e.dispLng = (e.dispLng ?? e.lng) + (e.lng - (e.dispLng ?? e.lng)) * Math.min(1, dt * 8);
  });

  stepProjectiles(now);
  stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now);
  stepDungeonAi(now, dt);
  stepV9Scene(state, now, dt);

  if ($("riot-overlay")) $("riot-overlay").style.opacity = state.riotActive ? "1" : "0";
  if ($("hurt-overlay")) $("hurt-overlay").style.opacity = now < state.hurtUntil ? "1" : "0";
  if ($("flash-overlay")) {
    $("flash-overlay").style.opacity = now < state.flashBlindUntil
      ? String(clamp((state.flashBlindUntil - now) / FLASH_BLIND_MS, 0, 1))
      : "0";
  }
  const inSmoke = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= SMOKE_RADIUS_M);
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = inSmoke ? "0.94" : "0";

  const sites = getAllDungeonSites();
  const acLock = getAcLockState();
  const isSpectating = Boolean(state.inDungeon && state.dungeon?.spectating);

  renderArFrame({
    state, now, dt, weapon: w, zoom: getCurrentZoom(), acLock, isSpectating,
    medkitPickupM: MEDKIT_PICKUP_M, medkitHeal: MEDKIT_HEAL,
    riotMaxHp: RIOT_MAX_HP, rocketBlastM: ROCKET_BLAST_M,
    calcRocketDamage, dungeonSites: sites,
  });
  drawRadar(state, now, ROCKET_BLAST_M, sites);
  updateSupplyAndBuffTimers(state, now);
  if (isTacMapOpen()) updateTacMap(state, false);

  if (Math.floor(ts / 250) !== Math.floor((ts - dt * 1000) / 250)) {
    verifyAntiTamperIntegrity();
    updateHudDom();
  }
}

// ── V9.6 真正扇形圓弧選單（長壓 0.2s 展開，手指滑至選項放大高亮，放開即選） ──
function bindRadialOrigins() {
  const supFan = $("radial-supply-fan");
  const gadFan = $("radial-gadget-fan");

  const closeFans = () => {
    [supFan, gadFan].forEach((f) => {
      if (!f) return;
      f.classList.add("hidden");
      f.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
    });
  };

  const bindArcControl = (originBtn, fanEl, onShortTap, onSelectItem) => {
    if (!originBtn || !fanEl) return;
    let timer = null;
    let opened = false;
    let activePointerId = null;
    let hoveredItem = null;

    const clearHover = () => {
      fanEl.querySelectorAll(".fan-item").forEach((el) => el.classList.remove("hover-active"));
      hoveredItem = null;
    };

    const pickItemAt = (clientX, clientY) => {
      let best = null;
      let bestD = 44; // 手指觸控吸附半徑
      fanEl.querySelectorAll(".fan-item").forEach((el) => {
        const rect = el.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const d = Math.hypot(clientX - cx, clientY - cy);
        if (d < bestD) { bestD = d; best = el; }
      });
      if (best !== hoveredItem) {
        clearHover();
        if (best) {
          best.classList.add("hover-active");
          hoveredItem = best;
        }
      }
    };

    originBtn.addEventListener("contextmenu", (e) => e.preventDefault());
    originBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      unlockAudio();
      activePointerId = e.pointerId;
      opened = false;
      clearHover();
      originBtn.classList.add("pressing");
      try { originBtn.setPointerCapture(e.pointerId); } catch (_) {}

      const otherFan = fanEl === supFan ? gadFan : supFan;
      otherFan?.classList.add("hidden");

      timer = setTimeout(() => {
        opened = true;
        fanEl.classList.remove("hidden");
      }, 200);
    });

    originBtn.addEventListener("pointermove", (e) => {
      if (activePointerId !== e.pointerId || !opened) return;
      pickItemAt(e.clientX, e.clientY);
    });

    const finishGesture = (e, cancelled = false) => {
      if (activePointerId !== null && e?.pointerId !== undefined && e.pointerId !== activePointerId) return;
      if (timer) { clearTimeout(timer); timer = null; }
      originBtn.classList.remove("pressing");
      if (activePointerId !== null) {
        try { originBtn.releasePointerCapture(activePointerId); } catch (_) {}
      }
      const wasOpen = opened;
      const chosen = hoveredItem;
      activePointerId = null;
      opened = false;
      closeFans();

      if (cancelled) return;
      if (wasOpen) {
        if (chosen) onSelectItem(chosen);
      } else {
        onShortTap();
      }
    };

    originBtn.addEventListener("pointerup", (e) => finishGesture(e, false));
    originBtn.addEventListener("pointercancel", (e) => finishGesture(e, true));
    originBtn.addEventListener("lostpointercapture", (e) => finishGesture(e, true));
  };

  // 戰術用品（短按醫療針劑；長按滑選抗彈板／鎮靜／穿甲／腎A）
  bindArcControl(
    $("btn-radial-supply"),
    supFan,
    () => triggerSupplyAction("med"),
    (el) => {
      const supId = el.dataset.supply;
      if (supId) triggerSupplyAction(supId);
    }
  );

  // 戰術道具（短按切換手持預設投擲物或收起；長按滑選煙霧／手榴彈／閃光）
  bindArcControl(
    $("btn-radial-gadget"),
    gadFan,
    () => {
      if (state.heldThrowable) {
        state.heldThrowable = null;
        state.fragEquipped = false;
        startWeaponEquip(getCurrentWeapon(), true);
        syncDistanceWheelPanel();
        renderWeaponStrip();
        updateHudDom();
      } else {
        equipThrowable(state.lastThrowableType || "flash");
      }
    },
    (el) => {
      const gType = el.dataset.gadget;
      if (gType) equipThrowable(gType);
    }
  );
}

function bindUiEvents() {
  on("sel-lang", "change", (e) => applyLanguage(e.target.value));
  on("btn-recheck-gps", "click", runGpsMockCheck);
  on("btn-guest-login", "click", () => enterBattlefield(false));
  on("btn-google-login", "click", async () => {
    if (!auth || !fb?.GoogleAuthProvider || !fb?.signInWithPopup) {
      showToast("⚠️ 雲端尚未連線完成，請稍候重試", 2200);
      return;
    }
    try {
      const res = await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
      state.uid = res.user.uid;
      if (!$("input-codename")?.value && res.user.displayName) {
        $("input-codename").value = res.user.displayName.slice(0, 14);
      }
      enterBattlefield(true);
    } catch (err) {
      showToast(`⚠️ Google 登入失敗：${err?.code || "已取消"}`, 2200);
    }
  });

  document.querySelectorAll("[data-close='1']").forEach((btn) => btn.addEventListener("click", closeAllModals));
  on("modal-backdrop", "click", (e) => { if (e.target.id === "modal-backdrop") closeAllModals(); });

  on("btn-bag-dock", "click", () => openBagModal("bag"));
  document.querySelectorAll(".bag-side-tab").forEach((btn) => {
    btn.addEventListener("click", () => openBagModal(btn.dataset.bagNav));
  });
  document.querySelectorAll("[data-bag-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeBagCat = btn.dataset.bagCat || "all";
      selectedBagItemKey = null;
      document.querySelectorAll("[data-bag-cat]").forEach((b) => b.classList.toggle("active", b === btn));
      renderBagView();
    });
  });
  document.querySelectorAll(".js-app-cycle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const part = btn.dataset.part;
      const opts = APPEARANCE_OPTIONS[part];
      if (!opts) return;
      state.appearance[part] = ((Number(state.appearance[part]) || 0) + 1) % opts.length;
      renderBagView();
      syncSelf(true);
    });
  });

  on("btn-armory", "click", () => openBagModal("armory"));
  on("btn-shop", "click", () => openShopModal("coins"));
  on("btn-rank", "click", () => {
    const list = $("rank-list");
    if (list) {
      const rows = [
        { name: state.codename, kills: state.kills, pts: state.points, self: true },
        ...Array.from(state.enemies.values()).map((e) => ({ name: e.codename || "特勤", kills: e.kills || 0, pts: e.points || 0, self: false })),
      ].sort((a, b) => b.pts - a.pts);
      list.innerHTML = rows.map((r, i) => `
        <div class="rank-row">
          <span>#${i + 1} ${r.self ? "★ " : ""}${escHtml(r.name)}</span>
          <b>${r.pts} 分 · ${r.kills} 殺</b>
        </div>`).join("");
    }
    openModal("modal-rank");
  });
  on("btn-settings", "click", () => { updateHudDom(); openModal("modal-settings"); });
  on("btn-map", "click", () => { syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4); });
  on("radar-wrap", "click", () => { syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4); });
  on("btn-floor-up", "click", () => { state.floor = clamp(state.floor + 1, -5, 99); updateHudDom(); syncSelf(true); });
  on("btn-floor-down", "click", () => { state.floor = clamp(state.floor - 1, -5, 99); updateHudDom(); syncSelf(true); });

  const openCalib = () => {
    const list = $("calib-list");
    if (list) {
      const candidates = [
        ...Array.from(state.enemies.values()).map((e) => ({ name: e.codename || "玩家", lat: e.lat, lng: e.lng })),
        ...state.targets.map((t) => ({ name: t.codename, lat: t.lat, lng: t.lng })),
      ];
      list.innerHTML = candidates.length
        ? candidates.map((c, idx) => `<button type="button" class="btn-secondary js-calib-pick" data-idx="${idx}">🧭 對準「${escHtml(c.name)}」</button>`).join("")
        : `<p class="muted">目前附近沒有可校準的目標（可先開啟單人測試標靶）。</p>`;
      list.querySelectorAll(".js-calib-pick").forEach((btn) => {
        btn.addEventListener("click", () => {
          const c = candidates[Number(btn.dataset.idx)];
          if (!c) return;
          const trueBear = bearingDeg(state.lat, state.lng, c.lat, c.lng);
          state.compassOffset = Math.round(diffDeg(trueBear, state.heading - state.compassOffset));
          state.smoothHeading = normDeg(state.heading + state.compassOffset);
          localStorage.setItem(COMPASS_OFFSET_KEY, String(state.compassOffset));
          if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
          if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
          showToast(`🧭 已完成校準（偏移 ${state.compassOffset}°）`, 1800);
          closeAllModals();
        });
      });
    }
    openModal("modal-calib");
  };
  on("btn-calib", "click", openCalib);
  on("btn-calib-modal", "click", openCalib);

  // ── V9.6 射擊鍵：鎖定觸控 pointerId 杜絕連發卡死 + 手動自動保護快捷解除（不誤射） ──
  const fireBtn = $("btn-fire");
  let firePointerId = null;
  const stopFiring = (e) => {
    if (firePointerId !== null && e?.pointerId !== undefined && e.pointerId !== firePointerId) return;
    if (firePointerId !== null) {
      try { fireBtn?.releasePointerCapture(firePointerId); } catch (_) {}
    }
    firePointerId = null;
    state.firing = false;
  };
  fireBtn?.addEventListener("contextmenu", (e) => e.preventDefault());
  fireBtn?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    unlockAudio();
    const now = nowMs();
    // 手動開啟自動保護時，點一下射擊鍵即快捷解除（該次點擊不誤射）
    if (isManualUnlockableShield(now)) {
      state.shieldOn = false;
      state.firing = false;
      playTone("hit");
      showToast("⚔️ 已透過射擊鍵解除自動保護，恢復作戰", 1500);
      updateHudDom();
      syncSelf(true);
      return;
    }
    firePointerId = e.pointerId;
    try { fireBtn.setPointerCapture(e.pointerId); } catch (_) {}
    state.firing = true;
    fireOneShot();
  });
  fireBtn?.addEventListener("pointerup", stopFiring);
  fireBtn?.addEventListener("pointercancel", stopFiring);
  fireBtn?.addEventListener("lostpointercapture", stopFiring);
  window.addEventListener("pointerup", stopFiring);
  window.addEventListener("pointercancel", stopFiring);
  window.addEventListener("blur", () => { firePointerId = null; state.firing = false; });

  on("btn-reload", "pointerdown", (e) => { e.preventDefault(); startReload(); });
  on("btn-scope", "pointerdown", (e) => {
    e.preventDefault();
    const now = nowMs();
    if (state.heldThrowable || now < (state.equipUntil || 0) || now < (state.actionFx?.endAt || 0)) return;
    const w = getCurrentWeapon();
    if (w.cat === "shotgun" || w.scopes.length <= 1) return;
    state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
    updateHudDom();
  });

  const riotBtn = $("btn-riot");
  const startRiot = (e) => {
    e.preventDefault();
    const now = nowMs();
    if (!state.hasRiotShield && !state.devTestMode) return;
    if (now < state.riotBrokenUntil || state.riotHp <= 0) {
      showToast(`💥 防爆盾已破盾（剩 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))} 後才回復）`, 1800);
      return;
    }
    if (!state.riotActive) {
      state.prevWeaponBeforeRiot = state.weaponIdx;
      state.weaponIdx = 2;
      state.rocketEquipped = false;
      state.heldThrowable = null;
      state.fragEquipped = false;
      startWeaponEquip(getSlotWeapon(2), false);
      syncDistanceWheelPanel();
      state.riotActive = true;
      renderWeaponStrip();
      advanceTutorialIf(2);
      updateHudDom();
    }
  };
  const endRiot = () => {
    if (!state.riotActive) return;
    state.riotActive = false;
    state.weaponIdx = state.prevWeaponBeforeRiot;
    startWeaponEquip(getCurrentWeapon(), false);
    syncDistanceWheelPanel();
    renderWeaponStrip();
    updateHudDom();
  };
  riotBtn?.addEventListener("contextmenu", (e) => e.preventDefault());
  riotBtn?.addEventListener("pointerdown", startRiot);
  riotBtn?.addEventListener("pointerup", endRiot);
  riotBtn?.addEventListener("pointercancel", endRiot);
  riotBtn?.addEventListener("pointerleave", endRiot);

  // 底部中央重武橫向距離滑軌事件
  on("rw-range", "input", (e) => setActiveWheelDist(e.target.value));
  on("rw-btn-up", "click", () => setActiveWheelDist(state.rocketDist + 1));
  on("rw-btn-down", "click", () => setActiveWheelDist(state.rocketDist - 1));
  on("rw-btn-cancel", "click", () => {
    state.rocketEquipped = false;
    $("rocket-wheel-panel")?.classList.add("hidden");
    renderWeaponStrip();
    updateHudDom();
  });

  bindRadialOrigins();

  on("btn-pickup-med", "click", () => {
    const idx = state.medkits.findIndex((m) => distMeters(state.lat, state.lng, m.lat, m.lng) <= MEDKIT_PICKUP_M);
    if (idx < 0) return;
    state.medkits.splice(idx, 1);
    state.hp = Math.min(MAX_HP, state.hp + MEDKIT_HEAL);
    const daily = ensureDailyReset(state);
    let extra = "";
    if (daily.medCoinCount < MEDKIT_COIN_DAILY_MAX) {
      daily.medCoinCount += 1;
      state.coins += MEDKIT_COIN_REWARD;
      extra = ` · +${MEDKIT_COIN_REWARD} 幣`;
    }
    playTone("hit");
    showToast(`💚 已拾取醫療包 +${MEDKIT_HEAL} HP${extra}`, 1800);
    ensureLocalMedkits();
    updateHudDom();
    syncSelf(true);
  });

  on("btn-near-dungeon", "click", () => {
    const id = $("btn-near-dungeon")?.dataset.siteId;
    const site = id ? getSiteById(id) : null;
    if (site) openDungeonSiteModal(site);
  });

  on("btn-open-airdrop", "click", () => {
    if (!state.inDungeon || !state.dungeon?.site?.isAirdrop || !state.dungeon.lootReady) return;
    const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
    if (ld > AIRDROP_LOOT_M) { showToast(`📦 需走近至 ${AIRDROP_LOOT_M}m 內才能開箱（目前 ${ld.toFixed(1)}m）`, 1600); return; }
    exitDungeon(true, false);
  });

  on("btn-dg-start", "click", () => enterDungeon(false, false));
  on("btn-dg-start-key", "click", () => enterDungeon(true, false));
  on("btn-dg-join", "click", () => enterDungeon(false, true));
  on("btn-dungeon-exit", "click", () => exitDungeon(false, false));

  const useReviveTicket = () => {
    if (state.revives <= 0) { showToast("🎟️ 沒有立即復活卷，請至榮譽幣商店購買", 1600); return; }
    state.revives -= 1;
    revivePlayer(MAX_HP, RIOT_MAX_HP);
  };
  on("btn-use-revive", "click", useReviveTicket);
  on("btn-dg-spec-revive", "click", useReviveTicket);
  on("btn-dg-wipe-revive", "click", useReviveTicket);
  on("btn-ad-revive", "click", () => startAdFlow("revive"));
  on("btn-dg-spec-ad", "click", () => startAdFlow("revive"));
  on("btn-dg-wipe-ad", "click", () => startAdFlow("revive"));
  on("btn-dg-wipe-recover", "click", () => startAdFlow("recover"));
  on("btn-ad-skip", "click", cancelAdRevive);
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  on("btn-buy-revive", "click", () => {
    if (!state.devTestMode) {
      if (state.points < 100) { showToast("🏆 榮譽幣不足（需要 100 分）", 1400); return; }
      state.points -= 100;
    }
    state.revives += 1;
    playTone("hit");
    showToast(state.devTestMode ? "🎟️ [測試免費] 已領取立即復活卷 x1" : "🎟️ 已購買立即復活卷 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeAllModals(); startTutorial(true); });

  on("btn-toggle-shield", "click", handleToggleShieldButton);
  on("chk-shield", "change", () => handleToggleShieldButton());

  const chkAi = $("chk-ai");
  if (chkAi) {
    chkAi.disabled = false;
    chkAi.checked = false;
    chkAi.addEventListener("change", (e) => {
      if (e.target.checked) {
        enableIndoorAiMagnet();
      } else {
        state.aiEnabled = false;
        state.aiBoxes = [];
        if ($("ai-status")) {
          $("ai-status").textContent = "狀態：已關閉（僅建議於室內或人少時開啟，戶外人多不建議）";
        }
      }
    });
  }
  if ($("ai-status")) {
    $("ai-status").textContent = "狀態：已關閉（僅建議於室內或人少時開啟，戶外人多不建議）";
  }

  on("chk-fullscreen", "change", (e) => {
    if (e.target.checked) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  });

  const chkLeft = $("chk-left-hand");
  if (chkLeft) {
    chkLeft.checked = state.leftHand;
    chkLeft.addEventListener("change", (e) => {
      state.leftHand = Boolean(e.target.checked);
      try { localStorage.setItem(LEFT_HAND_KEY, state.leftHand ? "1" : "0"); } catch (_) {}
      updateHudDom();
      showToast(state.leftHand ? "🤚 已切換為左手模式（按鈕交換＋鏡像持槍）" : "🤚 已切換為右手模式", 1500);
    });
  }

  const chkSwap = $("chk-swap-radials");
  if (chkSwap) {
    chkSwap.checked = state.swapRadials;
    chkSwap.addEventListener("change", (e) => {
      state.swapRadials = Boolean(e.target.checked);
      try { localStorage.setItem(SWAP_RADIALS_KEY, state.swapRadials ? "1" : "0"); } catch (_) {}
      updateHudDom();
      showToast("🔄 已交換戰術用品與道具左右位置", 1400);
    });
  }

  on("chk-targets", "change", (e) => {
    state.targetsEnabled = Boolean(e.target.checked);
    if (state.targetsEnabled) spawnTestTargets();
    else state.targets = [];
  });

  on("chk-dg-test", "change", (e) => {
    setTestSiteEnabled(Boolean(e.target.checked), state.lat, state.lng, state.heading);
    syncDungeonMapPins();
    updateHudDom();
  });

  const selVar = $("sel-dg-test-variant");
  if (selVar) {
    selVar.value = getTestSiteVariant();
    selVar.addEventListener("change", (e) => {
      setTestSiteVariant(e.target.value);
      syncDungeonMapPins();
    });
  }
  on("btn-dg-rescan", "click", async () => {
    showToast("🌲 正在掃描公園真實面積與多邊形邊界…", 1600);
    await refreshNearbyParkSites(state.lat, state.lng, true);
    syncDungeonMapPins();
    updateHudDom();
    showToast(`🌲 掃描完成：${getDungeonStats().osmStatus}`, 2200);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapPins(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("⏱️ 已重置室內測試冷卻", 1400); });

  const selSnd = $("sel-sound-style");
  if (selSnd) {
    selSnd.value = getSoundStyle();
    selSnd.addEventListener("change", (e) => { setSoundStyle(e.target.value); playGunshot(getCurrentWeapon().modelId || getCurrentWeapon().id); });
  }
  on("btn-open-sound-test", "click", () => openBagModal("armory"));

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
}

async function boot() {
  initShopUi({
    getState: () => state,
    getDb: () => db,
    getFb: () => fb,
    now: nowMs,
    RIOT_MAX_HP,
    fmtMMSS,
    playTone,
    showToast,
    openModal,
    updateHudDom,
    syncSelf,
  });

  initPartyUi({
    getState: () => state,
    now: nowMs,
    distMeters,
    activeWindowMs: ACTIVE_WINDOW_MS,
    openModal,
    showToast,
    onTransferLeader: (targetUid, targetName) => {
      state.partyLeaderUid = targetUid;
      state.partyLeaderUpdatedAt = nowMs();
      showToast(`👑 已將隊長交接給 ${targetName}`, 1800);
      renderPartyModal(state, ACTIVE_WINDOW_MS, nowMs());
      syncSelf(true);
    },
    onLeaveParty: () => {
      if (state.inDungeon) return;
      state.partyCode = "";
      state.partyPass = "";
      state.partyKey = "";
      state.partyLeaderUid = "";
      state.forcedShieldUntil = nowMs() + 30000;
      closeAllModals();
      showToast("🚪 已退出組隊，強制開啟 30 秒被動保護", 2400);
      updateHudDom();
      syncSelf(true);
    },
  });

  initTacMap({
    getState: () => state,
    now: nowMs,
    isAlly: (p) => isAllyPlayer(p, state),
    distMeters,
    bearingDeg,
    offsetLatLng,
    showToast,
    onSetRocketDist: (d) => setActiveWheelDist(d),
  });

  initDungeon({
    getState: () => state,
    now: nowMs,
    distMeters,
    offsetLatLng,
    fmtMMSS,
    showToast,
    playTone,
    updateHudDom,
    syncSelf,
    renderSupplyStrip,
    onSitesUpdated: syncDungeonMapPins,
    onPlayerHit: applyPlayerDamage,
    onTestVehicleCleared: () => restoreTestVehicleSnapshot("擊毀測試載具"),
  });

  initTutorial({
    getState: () => state,
    spawnTestTargets,
    showToast,
    playTone,
    updateHudDom,
    syncSelf,
  });

  applyLanguage(state.lang);
  bindUiEvents();
  await initFirebase();
  refreshLobbyDeviceLockBanner();
  runGpsMockCheck();
  requestAnimationFrame(mainLoop);
}

boot();
