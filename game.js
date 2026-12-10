// ==========================================================
// GLOBAL AR HUNT v9.2 - 主戰場核心控制器 (game.js)
// 基於 v9.1.1 純增量更新：
// 1. 版本號全面升級至 v9.2，移除登入頁 (75 槍) 字樣
// 2. 左上雙條校正為純淨 HP (100/100) 與 Armor (200/200)，並精簡右上負重顯示防窄螢幕裁切
// 3. 新增舊存檔一次性遷移，清理舊版預設送出的狙擊槍／機槍，確保初始僅配發步槍/衝鋒槍/手槍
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
  SITE_TRIGGER_M, AIRDROP_TRIGGER_M, AIRDROP_LOOT_M, DUNGEON_MODES,
  initDungeon, getDungeonStats, getTestSiteVariant, setTestSiteVariant, setTestSiteEnabled,
  clearTestSiteCooldown, refreshNearbyParkSites, spawnAirdropNow, removeActiveAirdrop,
  stepAirdropSpawner, getAllDungeonSites, getSiteById, getNextRotationMs, getSiteVariant,
  getRequiredKeyMeta, getSiteStatus, canJoinActiveSlot, tryClaimSiteSlot, syncHostSlotState,
  releaseSiteSlot, attachDungeonSlotListener, detachDungeonSlotListener,
  buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs,
  rescaleMobsForTeamCount, recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  serializeMobs, deserializeMobs, rollRandomDropItems, getModeReward,
  spawnArmoredVehicle, spawnLootCrate, damageArmoredVehicle, stepV9Scene,
  spawnNPCByRole, clearV9Scene, getV9SceneEntities,
} from "./dungeon.js?v=9.0";
import {
  MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, AD_REVIVE_DAILY_MAX, KILL_COIN_REWARD,
  RIOT_SHIELD_PTS_COST, RIOT_BROKEN_RESET_MS,
  createDefaultInv, createDefaultCd, normalizeInv, ensureDailyReset,
  getActiveAdrenaline, getLootBagSummary, claimStarterCoins,
  initShopUi, openShopModal, renderShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
} from "./shop.js?v=9.0";
import {
  RADAR_RANGE_M, getProjectedTargets, drawRadar, renderArFrame,
} from "./renderer.js?v=9.0";
import {
  getWeaponMuzzlePos, triggerWeaponFireFx,
} from "./weapons_fx.js?v=9.0";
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
const SPEED_LOCK_KMH = 60;
const RESPAWN_MS = 5 * 60 * 1000;
const DEVICE_LOCK_MS = 60 * 60 * 1000;
const DEVICE_LOCK_KEY = "ar_device_login_lock_v1";
const LEFT_HAND_KEY = "ar_left_hand_v1";
const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";
const GUEST_UID_KEY = "ar_guest_uid_v1";

// 重武器分類（裝備後僅能作為單一主武器，無法再裝備第二把主武器）
const HEAVY_CATS = new Set(["lmg", "sniper", "launcher"]);
const isHeavyWeapon = (w) => Boolean(w && HEAVY_CATS.has(w.cat));

// 合成成功率、技術祕石加成、失敗退料比例與破碎藍圖重鑄表
const CRAFT_BASE_RATE = { 1: 80, 2: 65, 3: 45, 4: 30, 5: 20 };
const STONE_RATE_BONUS = 12; // 每顆技術祕石 +12% 成功率
const STONE_REFUND_RATES = [0.30, 0.45, 0.60, 0.75, 0.85, 0.95]; // 投入 0~5 顆祕石失敗時零件退回比例
const REFORGE_COSTS = { 1: 3, 2: 6, 3: 12, 4: 20, 5: 35 }; // 破碎藍圖重鑄 T1~T5 藍圖需求片數

// 四階合成零件名稱（低級 → 軍規）
const PART_LABELS = {
  t1: "低級零件",
  t2: "中級零件",
  t3: "高級零件",
  t4: "軍規零件",
};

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

const CAT_META = {
  pistol:   { slot: 2, modelId: "pistol",  range: 100, auto: false, scopes: [1],       label: "副武·手槍" },
  smg:      { slot: 1, modelId: "smg",     range: 200, auto: true,  scopes: [1],       label: "主武·衝鋒" },
  shotgun:  { slot: 1, modelId: "shotgun", range: 85,  auto: false, scopes: [1],       label: "主武·霰彈" },
  ar:       { slot: 0, modelId: "rifle",   range: 400, auto: true,  scopes: [1, 2],    label: "主武·突擊" },
  br:       { slot: 0, modelId: "rifle",   range: 460, auto: true,  scopes: [1, 2],    label: "主武·戰步" },
  dmr:      { slot: 0, modelId: "sniper",  range: 620, auto: false, scopes: [1, 4],    label: "主武·射手" },
  lmg:      { slot: 0, modelId: "lmg",     range: 340, auto: true,  scopes: [1, 2],    label: "重武·機槍" },
  sniper:   { slot: 0, modelId: "sniper",  range: 800, auto: false, scopes: [1, 4, 8], label: "重武·狙擊" },
  launcher: { slot: 0, modelId: "rocket",  range: 300, auto: false, scopes: [1],       label: "重武·火箭" },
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

// 新手基礎槍械：僅 步槍(A01)、衝鋒槍(S01)、手槍(P01)
const DEFAULT_WEAPONS = [
  { id: "A01", cat: "ar",     tier: 1, name: "M4A1 卡賓槍",  shortName: "M4A1",  slot: 0, modelId: "rifle",  range: 400, dmg: 38, rpm: 780, mag: 30, reloadMs: 2200, spread: 2.6, recoil: 1.35, headMult: 2.1, limbMult: 0.75, auto: true,  scopes: [1, 2], ammo: "556", weight: 3.1, craftBp: 1, partKey: "t1", craftParts: 4, craftStone: 0, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"] },
  { id: "S01", cat: "smg",    tier: 1, name: "MP5A3 衝鋒槍", shortName: "MP5A3", slot: 1, modelId: "smg",    range: 200, dmg: 29, rpm: 800, mag: 30, reloadMs: 2100, spread: 3.0, recoil: 1.25, headMult: 2.0, limbMult: 0.75, auto: true,  scopes: [1],    ammo: "9mm", weight: 2.6, craftBp: 1, partKey: "t1", craftParts: 4, craftStone: 0, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser"] },
  { id: "P01", cat: "pistol", tier: 1, name: "M9A3 貝瑞塔",  shortName: "M9A3",  slot: 2, modelId: "pistol", range: 100, dmg: 28, rpm: 380, mag: 15, reloadMs: 1500, spread: 2.5, recoil: 1.15, headMult: 2.0, limbMult: 0.75, auto: false, scopes: [1],    ammo: "9mm", weight: 0.95, craftBp: 1, partKey: "t1", craftParts: 3, craftStone: 0, attachSlots: ["optic", "muzzle", "mag", "laser"] },
];

const AUTO_OVERRIDE_IDS = new Set(["P07", "SG07", "SG08"]);

function buildWeaponCatalog() {
  const rawList = Array.isArray(window.WEAPONS_DATA) ? window.WEAPONS_DATA : [];
  if (rawList.length === 0) return DEFAULT_WEAPONS.slice();

  return rawList.map((r) => {
    const meta = CAT_META[r.cat] || CAT_META.ar;
    const fullName = typeof r.name === "object" ? (r.name.zh || r.name.en || r.id) : String(r.name || r.id);
    const shortName = fullName.split(" ")[0].slice(0, 6);
    const tier = clamp(Number(r.tier || 1), 1, 4);
    const partKey = `t${tier}`;
    const craftParts = tier * 3 + (HEAVY_CATS.has(r.cat) ? 3 : 1);
    const craftStone = Math.max(0, Number(r.craftStone || 0));
    const spreadScale = (r.cat === "sniper" || r.cat === "dmr") ? 1.45 : (r.cat === "shotgun" ? 1.35 : 1.85);
    const baseSpread = Number((Number(r.spread ?? 1.5) * spreadScale).toFixed(2));
    return {
      id: String(r.id),
      cat: r.cat || "ar",
      tier,
      name: fullName,
      shortName,
      slot: meta.slot,
      modelId: meta.modelId,
      range: meta.range,
      dmg: Number(r.dmg || 30),
      rpm: Number(r.rpm || 450),
      mag: Math.max(1, Number(r.mag || 30)),
      reloadMs: clamp(Math.round(Number(r.reload || 2.0) * 1000), 800, 4800),
      spread: baseSpread,
      recoil: Number((Number(r.recoil ?? 1.1) * 1.25).toFixed(2)),
      headMult: Number(r.headMult || 2.0),
      limbMult: Number(r.limbMult || 0.75),
      auto: AUTO_OVERRIDE_IDS.has(r.id) ? true : meta.auto,
      scopes: meta.scopes.slice(),
      ammo: r.ammo || "556",
      weight: Number(r.weight || 2.5),
      craftBp: 1,
      partKey,
      craftParts,
      craftStone,
      attachSlots: Array.isArray(r.attachSlots) ? r.attachSlots.slice() : ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"],
    };
  });
}

const WEAPON_CATALOG = buildWeaponCatalog();
const WEAPON_MAP = new Map(WEAPON_CATALOG.map((w) => [w.id, w]));

// 新手 3 格配裝：主1 步槍(A01) / 主2 衝鋒槍(S01) / 副武 手槍(P01)
const STARTER_LOADOUT_IDS = ["A01", "S01", "P01"].map((id, idx) =>
  WEAPON_MAP.has(id) ? id : DEFAULT_WEAPONS[idx].id
);

let armoryFilterCat = "all";
let selectedModWeaponId = STARTER_LOADOUT_IDS[0];
let selectedCraftStones = 0; // 本次合成投入的技術祕石數量 (0~5)

const state = {
  uid: "",
  sessionId: generateSessionId(),
  isGoogle: false,
  codename: "獵鷹-01",
  boundCodename: "",
  isDevChen: false,
  devTestMode: false, // Chen 專屬單一開關：開啟後全槍械 + 無限彈藥 + 全配件
  inGame: false,
  loginTs: 0,

  // 定位與感測（3D 旋轉矩陣平滑值）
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

  // 防作弊與連線統計
  speedKmh: 0,
  lastGpsLat: null,
  lastGpsLng: null,
  lastGpsMs: 0,
  gpsDropped: 0,
  syncSkipped: 0,
  hitBatched: 0,
  clockOffsetMs: 0,
  mockChecked: false,

  // 戰鬥狀態：基礎 HP 100、基礎防彈衣 200 護值、副本頭盔、250分永久防彈盾牌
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
  flashes: 2,
  smokesLeft: 2,
  shieldOn: false,
  forcedShieldUntil: 0,
  deadUntil: 0,
  peeking: false,
  leftHand: localStorage.getItem(LEFT_HAND_KEY) === "1",
  swayMult: 1,
  sedativeUntil: 0,
  apAmmoUntil: 0,

  // 軍械合成工坊、分級零件、分級藍圖、破碎藍圖、7 大配件改裝、3 格攜帶與真實備彈
  ownedWeapons: STARTER_LOADOUT_IDS.slice(),
  loadoutIds: STARTER_LOADOUT_IDS.slice(),
  equippedMods: {},
  ownedMods: [],
  ammoReserve: { "9mm": 120, "556": 180, "762": 60, "12g": 36, "338": 20 },
  blueprints: {},
  uniBlueprints: 0,
  tierBlueprints: { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 },
  brokenBlueprints: 0,
  parts: { t1: 0, t2: 0, t3: 0, t4: 0 },
  craftMats: 0,
  techStones: 0,
  weaponIdx: 0,
  ammo: STARTER_LOADOUT_IDS.map((id) => (WEAPON_MAP.get(id)?.mag || 30)),
  reloadingUntil: 0,
  scopeIdx: 0,
  spreadDeg: 2.6,
  firing: false,
  lastShotMs: 0,
  riotActive: false,
  riotHp: RIOT_MAX_HP,
  riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 0,
  rocketEquipped: false,
  rocketDist: 30,

  // 補給、四階戰術背包、戰利品與組隊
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

  // 場景實體與特效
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

  // 副本與教學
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
let lastFrameMs = 0;
let lastSyncMs = 0;
let lastSiteRefreshMs = 0;
let selectedDungeonSite = null;
let adTimerId = null;
let adState = null;

const nowMs = () => Date.now() + state.clockOffsetMs;

function isWeaponOwned(id) {
  return state.devTestMode || state.ownedWeapons.includes(id);
}

function isModOwned(id) {
  return state.devTestMode || state.ownedMods.includes(id);
}

function ensurePartsObj() {
  if (!state.parts || typeof state.parts !== "object") {
    state.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
  }
  ["t1", "t2", "t3", "t4"].forEach((k) => {
    state.parts[k] = Math.max(0, Number(state.parts[k] || 0));
  });
  return state.parts;
}

function ensureTierBlueprints() {
  if (!state.tierBlueprints || typeof state.tierBlueprints !== "object") {
    state.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  }
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => {
    state.tierBlueprints[k] = Math.max(0, Number(state.tierBlueprints[k] || 0));
  });
  return state.tierBlueprints;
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

// ── 計算含 7 大配件改裝插槽後的槍枝最終屬性 ──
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
    extraWeight += Number(att.weight || 0);
    if (att.mods.dmgMult) dmgMult *= att.mods.dmgMult;
    if (att.mods.spreadMult) spreadMult *= att.mods.spreadMult;
    if (att.mods.recoilMult) recoilMult *= att.mods.recoilMult;
    if (att.mods.reloadMult) reloadMult *= att.mods.reloadMult;
    if (att.mods.magMult) magMult *= att.mods.magMult;
    if (att.mods.rangeMult) rangeMult *= att.mods.rangeMult;
    if (att.mods.zoom && att.mods.zoom > extraZoom) extraZoom = att.mods.zoom;
  });

  const scopes = extraZoom > 1
    ? Array.from(new Set([1, extraZoom, ...base.scopes])).sort((a, b) => a - b)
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

// ── 代號正規化與同裝置 1 小時鎖定 ──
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
    if (pillText) pillText.textContent = "GLOBAL SERVER v9.2 3D · CLOUD ONLINE";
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
    state.hasRiotShield = Boolean(d.hasRiotShield);
    state.armorHp = d.armorHp != null ? clamp(Number(d.armorHp), 0, MAX_ARMOR_HP) : MAX_ARMOR_HP;
    state.helmetTier = Number(d.helmetTier || 0);
    state.helmetHp = Number(d.helmetHp || 0);
    state.helmetMaxHp = Number(d.helmetMaxHp || 0);
    state.inv = normalizeInv(d.inv);
    if (d.daily && typeof d.daily === "object") state.daily = d.daily;
    state.bagTier = Math.max(1, Number(d.bagTier || 1));
    state.maxBagWeight = Math.max(35, Number(d.maxBagWeight || 35));
    state.lootBag = Array.isArray(d.lootBag) ? d.lootBag : [];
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
    state.techStones = Number(d.techStones || 0);
    if (d.equippedMods && typeof d.equippedMods === "object") state.equippedMods = { ...d.equippedMods };
    if (Array.isArray(d.ownedMods)) state.ownedMods = d.ownedMods.slice();
    if (d.ammoReserve && typeof d.ammoReserve === "object") state.ammoReserve = { ...state.ammoReserve, ...d.ammoReserve };

    // v9.2 一次性清理舊存檔中預設送出的狙擊槍／機槍，確保初始僅配發步槍/衝鋒槍/手槍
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
    errBox.textContent = `🚫 ${reason}\n為防止多裝置重複登入，舊裝置已自動中斷連線。`;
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
        const rawKmh = typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : calcKmh;
        state.speedKmh = state.speedKmh * 0.55 + Math.min(180, rawKmh) * 0.45;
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

// ── 3D 旋轉矩陣後置鏡頭投影（徹底解決上下擺動鏡頭導致目標左右漂移） ──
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

  let dragX = null;
  let dragY = null;
  const gs = $("game-screen");
  gs?.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, select, .modal, .rocket-wheel-panel, .map-overlay, .supply-dock, .hud-top, .hud-bottom")) return;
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
  if (state.speedKmh >= SPEED_LOCK_KMH) {
    return { locked: true, reason: `🚗 行車安全模式 (${Math.round(state.speedKmh)} km/h ≥ ${SPEED_LOCK_KMH})：已鎖定操作` };
  }
  return { locked: false, reason: "" };
}

function applyPlayerDamage(rawDmg, attackerName = "敵方火力", hitZone = "torso") {
  const now = nowMs();
  if (!state.inGame || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) return;
  if (state.shieldOn || now < state.forcedShieldUntil) return;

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
    state.deaths += 1;
    state.firing = false;
    state.riotActive = false;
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

// ── 2 主武器 + 1 副武器切換（重武器占用雙主武欄位） ──
function getCurrentZoom() {
  if (state.rocketEquipped) return 1;
  const w = getCurrentWeapon();
  return w.scopes[state.scopeIdx % w.scopes.length] || 1;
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
      + (!state.rocketEquipped && state.weaponIdx === idx && !isLockedSlot ? " active" : "")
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
        state.rocketEquipped = false;
        $("rocket-wheel-panel")?.classList.add("hidden");
        state.weaponIdx = idx;
        state.scopeIdx = 0;
        state.reloadingUntil = 0;
        state.spreadDeg = w.spread;
        renderWeaponStrip();
        updateHudDom();
      });
    }
    strip.appendChild(btn);
  }
}

function startReload() {
  const now = nowMs();
  if (state.rocketEquipped || state.reloadingUntil > now) return;
  const w = getCurrentWeapon();
  const need = w.mag - (state.ammo[state.weaponIdx] || 0);
  if (need <= 0) return;
  const reserve = state.devTestMode ? 9999 : Number(state.ammoReserve?.[w.ammo] || 0);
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

function fireOneShot() {
  const now = nowMs();
  const ac = getAcLockState();
  if (ac.locked) { showToast(ac.reason, 1600); state.firing = false; return; }
  if (state.shieldOn || now < state.forcedShieldUntil) {
    showToast("🛡️ 保護裝置啟動中，無法開火", 1400);
    state.firing = false;
    return;
  }
  if (now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) {
    state.firing = false;
    return;
  }

  if (state.rocketEquipped) {
    if (!state.devTestMode && state.rockets <= 0) {
      showToast("🚀 火箭彈不足", 1600);
      state.rocketEquipped = false;
      $("rocket-wheel-panel")?.classList.add("hidden");
      renderWeaponStrip();
      updateHudDom();
      return;
    }
    if (!state.devTestMode) state.rockets -= 1;
    const dest = offsetLatLng(state.lat, state.lng, state.rocketDist, state.heading);
    const travelMs = clamp(state.rocketDist * 18, 220, 1900);
    state.flyingRockets.push({
      fromLat: state.lat, fromLng: state.lng, lat: dest.lat, lng: dest.lng,
      startMs: now, detonateAt: now + travelMs,
    });
    playGunshot("rocket");
    triggerWeaponFireFx("rocket", getSoundStyle());
    state.rocketEquipped = false;
    $("rocket-wheel-panel")?.classList.add("hidden");
    state.firing = false;
    renderWeaponStrip();
    updateHudDom();
    syncSelf(true);
    return;
  }

  const w = getCurrentWeapon();
  const intervalMs = 60000 / Math.max(16, w.rpm);
  if (now - state.lastShotMs < intervalMs) return;
  if (state.reloadingUntil > now) return;
  if ((state.ammo[state.weaponIdx] || 0) <= 0) {
    playTone("empty");
    startReload();
    return;
  }

  state.lastShotMs = now;
  if (!state.devTestMode) state.ammo[state.weaponIdx] -= 1;
  playGunshot(w.modelId || w.id);
  triggerWeaponFireFx(w.modelId || w.id, getSoundStyle());
  advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = getCurrentZoom();
  const adrC = getActiveAdrenaline(state, now) === "adrC";
  const swayPenalty = Math.max(1, state.swayMult || 1);
  const effSpread = (zoom > 1 ? state.spreadDeg * (w.modelId === "sniper" ? 0.14 : 0.48) : state.spreadDeg) * (adrC ? 0.7 : 1) * swayPenalty;
  const spreadPx = clamp(effSpread * (cw / (58 / zoom)), 9, Math.min(cw, ch) * 0.36);

  const ang = Math.random() * Math.PI * 2;
  const rad = Math.sqrt(Math.random()) * spreadPx;
  const hitX = cw / 2 + Math.cos(ang) * rad;
  const hitY = ch / 2 + Math.sin(ang) * rad;
  const mz = getWeaponMuzzlePos(cw, ch, w.modelId || w.id, zoom, state.riotActive, state.leftHand);

  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  let bestHit = null;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.dist > w.range) continue;
    const x0 = t.sx - t.w / 2;
    const y0 = t.sy - t.h / 2;
    if (hitX >= x0 && hitX <= x0 + t.w && hitY >= y0 && hitY <= y0 + t.h) {
      if (!bestHit || t.dist < bestHit.dist) bestHit = t;
    }
  }

  const apBoost = now < (state.apAmmoUntil || 0) ? 1.5 : 1;
  const ammoInfo = window.WeaponDB?.getAmmo?.(w.ammo) || { vehicleDmgMult: 0.35 };
  const isLauncher = w.cat === "launcher";

  if (bestHit) {
    const topY = bestHit.sy - bestHit.h / 2;
    const relY = (hitY - topY) / Math.max(1, bestHit.h);
    const zone = bestHit.isVehicle ? "torso" : (relY <= 0.26 ? "head" : (relY >= 0.68 ? "limb" : "torso"));
    const zoneMult = zone === "head" ? (w.headMult || 2.0) : (zone === "limb" ? (w.limbMult || 0.75) : 1.0);
    const dmg = Math.max(1, Math.round(w.dmg * zoneMult));
    const zoneTag = zone === "head" ? "💥爆頭" : (zone === "limb" ? "🦵四肢" : "🎯軀幹");

    if (bestHit.isVehicle) {
      const vehDmg = Math.max(2, Math.round(dmg * (isLauncher ? 1.6 : (ammoInfo.vehicleDmgMult || 0.35)) * apBoost));
      const res = damageArmoredVehicle(bestHit.raw, vehDmg, isLauncher || apBoost > 1, now);
      if (res.hit) {
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
          color: res.armored ? "#38bdf8" : "#fb923c",
          label: res.armored ? `🛡️-${res.effDmg}` : `-${res.effDmg}`,
          endMs: now + 260,
        });
        if (!res.armored) playTone("hit");
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      recordMobAggro(mob, state.uid, now);
      let eff = dmg;
      if (zone === "limb") {
        playTone("hit");
      } else if ((mob.armor || 0) > 0) {
        const armorDmg = Math.round(dmg * apBoost);
        const absorb = Math.min(mob.armor, Math.round(armorDmg * 0.7));
        mob.armor -= absorb;
        eff = Math.max(2, armorDmg - absorb);
        playTone("ricochet");
      } else {
        playTone(zone === "head" ? "headshot" : "hit");
      }
      mob.hp = Math.max(0, mob.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"),
        label: `${zoneTag} -${eff}`,
        endMs: now + 260,
      });
      if (mob.hp <= 0) {
        playTone("kill");
        state.kills += 1;
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      if (zone === "limb") {
        playTone("hit");
      } else if (tgt.riotActive && tgt.riotHp > 0 && zone !== "head") {
        const absorb = Math.min(tgt.riotHp, Math.round(dmg * apBoost));
        tgt.riotHp -= absorb;
        eff = Math.max(1, dmg - absorb);
        playTone("ricochet");
      } else {
        playTone(zone === "head" ? "headshot" : "hit");
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"),
        label: `${zoneTag} -${eff}`,
        endMs: now + 260,
      });
      if (tgt.hp <= 0) {
        playTone("kill");
        showToast(`🎯 擊倒 ${tgt.codename}！2 秒後重置標靶`, 1400);
        setTimeout(() => {
          tgt.hp = 100;
          if (tgt.id === "tgt_2") tgt.riotHp = 180;
        }, 2000);
      }
    } else {
      playTone(zone === "head" ? "headshot" : "hit");
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : "#ff4d5e",
        label: `${zoneTag} -${dmg}`,
        endMs: now + 260,
      });
      state.hitBatched += 1;
      sendPvpHitEvent(bestHit.raw.uid, dmg, zone === "head", zone);
    }
  } else {
    state.tracers.push({
      x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
      color: "rgba(226,232,240,0.45)", label: "", endMs: now + 150,
    });
  }

  state.spreadDeg = clamp(state.spreadDeg + w.spread * (w.recoil || 1) * 0.65, w.spread, w.spread * 4.2);
  if (!w.auto) state.firing = false;
  if (!state.devTestMode && state.ammo[state.weaponIdx] === 0) startReload();
  updateHudDom();
}

function throwGrenade(type) {
  const now = nowMs();
  if (state.shieldOn || now < state.forcedShieldUntil) { showToast("🛡️ 保護裝置啟動中，無法投擲", 1400); return; }
  if (type === "flash") {
    if (!state.devTestMode && state.flashes <= 0) { showToast("⚡ 閃光彈已用完", 1300); return; }
    if (!state.tutorial.active && !state.devTestMode) state.flashes -= 1;
    advanceTutorialIf(3);
  } else {
    if (!state.devTestMode && state.smokesLeft <= 0) { showToast("💨 煙霧彈已用完", 1300); return; }
    if (!state.devTestMode) state.smokesLeft -= 1;
  }
  const dest = offsetLatLng(state.lat, state.lng, 18, state.heading);
  state.flyingGrenades.push({
    type, fromLat: state.lat, fromLng: state.lng, lat: dest.lat, lng: dest.lng,
    startMs: now, detonateAt: now + 1200,
  });
  playTone("hit");
  updateHudDom();
}

function stepProjectiles(now) {
  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    const g = state.flyingGrenades[i];
    if (now < g.detonateAt) continue;
    state.flyingGrenades.splice(i, 1);
    if (g.type === "smoke") {
      state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + 14000 });
      playTone("smoke");
    } else {
      playTone("flash");
      state.dungeonEnemies.forEach((m) => {
        if (m.hp > 0 && distMeters(g.lat, g.lng, m.lat, m.lng) <= 25) {
          m.stunUntil = now + 4500;
          if (m.chargeEndAt) {
            m.chargeEndAt = 0;
            showToast("⚡ 閃光彈成功中斷首領大招蓄力！", 2000);
          }
        }
      });
      if (distMeters(g.lat, g.lng, state.lat, state.lng) <= 12) {
        state.flashBlindUntil = now + 2200;
      }
    }
  }

  for (let i = state.flyingRockets.length - 1; i >= 0; i--) {
    const rk = state.flyingRockets[i];
    if (now < rk.detonateAt) continue;
    state.flyingRockets.splice(i, 1);
    state.explosions.push({ lat: rk.lat, lng: rk.lng, startMs: now, endMs: now + 620 });
    playTone("explosion");

    const v9 = getV9SceneEntities();
    (v9.vehicles || []).slice().forEach((veh) => {
      const d = distMeters(rk.lat, rk.lng, veh.lat, veh.lng);
      const dmg = calcRocketDamage(d, ROCKET_BLAST_M, 180, 70);
      if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
    });

    state.dungeonEnemies.forEach((m) => {
      if (m.hp <= 0) return;
      const d = distMeters(rk.lat, rk.lng, m.lat, m.lng);
      const dmg = calcRocketDamage(d, ROCKET_BLAST_M, 125, 45);
      if (dmg > 0) {
        m.hp = Math.max(0, m.hp - dmg);
        if (m.hp <= 0) state.kills += 1;
      }
    });

    const selfD = distMeters(rk.lat, rk.lng, state.lat, state.lng);
    const selfDmg = calcRocketDamage(selfD, ROCKET_BLAST_M, 90, 35);
    if (selfDmg > 0) applyPlayerDamage(selfDmg, "火箭爆風", "torso");
  }

  state.smokes = state.smokes.filter((s) => now < s.endAt);
  state.explosions = state.explosions.filter((ex) => now < ex.endMs);
  state.tracers = state.tracers.filter((tr) => now < tr.endMs);
}

// ── 地區副本開戰、波次推進與結算（掉落分級藍圖、分級零件、祕石與副本頭盔） ──
function openDungeonSiteModal(site) {
  if (!site) return;
  selectedDungeonSite = site;
  const now = nowMs();
  const v = getSiteVariant(site, now);
  const st = getSiteStatus(site, state, now);
  const joinInfo = canJoinActiveSlot(site, state, now);
  const dist = Math.round(distMeters(state.lat, state.lng, site.lat, site.lng));
  const keyMeta = getRequiredKeyMeta(v.difficulty);
  const reward = getModeReward(v.modeId, v.difficulty, true);
  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;

  if ($("dg-modal-title")) $("dg-modal-title").textContent = `${v.icon} ${site.name}`;
  if ($("dg-variant-badge")) $("dg-variant-badge").textContent = `${v.icon} ${v.label}`;
  if ($("dg-rotation-info")) $("dg-rotation-info").textContent = `輪替倒數 ${fmtDuration(getNextRotationMs(now))}`;
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;
  if ($("dg-site-meta")) $("dg-site-meta").textContent = `${site.category || "公園"} · 距離 ${dist}m · ${modeInfo.desc}`;

  const statusEl = $("dg-site-status");
  if (statusEl) {
    statusEl.className = "dg-site-status";
    if (joinInfo.hasTeamSlot) {
      statusEl.classList.add("is-joinable");
      statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）";
    } else if (st.status === "cooldown") {
      statusEl.classList.add("is-cooldown");
      statusEl.textContent = `狀態：冷卻中（剩 ${fmtDuration(st.cooldownLeftMs)}）`;
    } else if (st.status === "active") {
      statusEl.classList.add("is-active");
      statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`;
    } else {
      statusEl.textContent = "狀態：可立即挑戰";
    }
  }

  if ($("dg-reward-box")) {
    const partName = v.difficulty === "hell" ? "高級／軍規零件＋T3/T4藍圖" : (v.difficulty === "hard" ? "中級／高級零件＋T2/T3藍圖" : "低級／中級零件＋T1/T2藍圖");
    $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b> · 🪖 頭盔 · 🔩 ${partName}${v.difficulty === "hell" ? " · 💎機率掉祕石" : ""}`;
  }

  const keyRow = $("dg-key-row");
  const ownedKey = state.inv[keyMeta.keyId] || 0;
  if (keyRow) {
    keyRow.classList.toggle("hidden", st.status !== "cooldown");
    if ($("dg-key-label")) $("dg-key-label").innerHTML = `${keyMeta.icon} 持有${keyMeta.name}：<b id="dg-key-count">${ownedKey}</b> 把`;
    if ($("dg-key-hint")) $("dg-key-hint").textContent = `可跳過 ${keyMeta.cdHours} 小時冷卻`;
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
  if (res.consumedKey && res.consumedKeyId) {
    state.inv[res.consumedKeyId] = Math.max(0, (state.inv[res.consumedKeyId] || 0) - 1);
  }

  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  state.inDungeon = true;
  state.dungeon = {
    site, variant: v, modeId: v.modeId, difficulty: v.difficulty,
    runId: res.runId, wave: 1, maxWaves: modeInfo.waves || 1,
    isHost: !isJoin, prevCooldownUntil: res.prevCooldownUntil || 0,
    spectating: false, wipeEndAt: 0, lootReady: false,
  };
  state.dungeonEnemies = buildWaveMobs(v.modeId, v.difficulty, 1, site.lat, site.lng, 1, state.floor, now);

  closeAllModals();
  closeTacMap();
  playTone("hit");
  showToast(`${v.icon} 已進入「${site.name}」${v.label}！清剿敵軍！`, 2400);
  updateHudDom();
  syncSelf(true);
}

async function exitDungeon(cleared = false, failedPenalty = false) {
  if (!state.inDungeon || !state.dungeon) return;
  const dg = state.dungeon;
  if (cleared) {
    const rw = getModeReward(dg.modeId, dg.difficulty, dg.isHost);
    state.coins += rw.coins;
    state.points += rw.pts;

    const p = ensurePartsObj();
    const tb = ensureTierBlueprints();
    let partTxt = "";
    let bpTxt = "";
    if (dg.difficulty === "hell") {
      p.t3 += 4;
      p.t4 += 3;
      const gotT4 = Math.random() < 0.45;
      if (gotT4) { tb.t4 += 1; bpTxt = "📜T4藍圖x1"; }
      else { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
      partTxt = "🔩高級x4＋軍規x3";
    } else if (dg.difficulty === "hard") {
      p.t2 += 4;
      p.t3 += 2;
      const gotT3 = Math.random() < 0.35;
      if (gotT3) { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
      else { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
      partTxt = "🔩中級x4＋高級x2";
    } else {
      p.t1 += 4;
      p.t2 += 2;
      const gotT2 = Math.random() < 0.35;
      if (gotT2) { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
      else { tb.t1 += 1; bpTxt = "📜T1藍圖x1"; }
      partTxt = "🔩低級x4＋中級x2";
    }

    const hellStoneRoll = dg.difficulty === "hell" && Math.random() < 0.65 ? (Math.random() < 0.35 ? 2 : 1) : 0;
    state.techStones += hellStoneRoll;

    const hTier = dg.difficulty === "hell" ? 3 : (dg.difficulty === "hard" ? 2 : 1);
    const hMeta = HELMET_TIERS[hTier];
    state.helmetTier = hTier;
    state.helmetMaxHp = hMeta.maxHp;
    state.helmetHp = hMeta.maxHp;

    const drops = rw.dropMax > 0 ? rollRandomDropItems(rw.dropMin, rw.dropMax) : [];
    drops.forEach((d) => { state.inv[d.id] = (state.inv[d.id] || 0) + 1; });
    if (dg.site?.isAirdrop) removeActiveAirdrop();

    const stoneTxt = hellStoneRoll > 0 ? `＋💎祕石x${hellStoneRoll}` : "";
    playTone("loot");
    showToast(`🎉 通關「${dg.site.name}」！＋${rw.coins}幣 / 🪖${hMeta.name} / ${bpTxt} / ${partTxt} ${stoneTxt}`, 3600);
    renderSupplyStrip();
  }
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, {
    runId: dg.runId, failedPenalty,
  });

  if (state.hp <= 0) {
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
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, dg.site.lat, dg.site.lng, 1, state.floor, now);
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
        applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`, "torso");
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

function startAdRevive() {
  const daily = ensureDailyReset(state);
  if (daily.adReviveCount >= AD_REVIVE_DAILY_MAX) {
    showToast(`📺 今日廣告復活次數已用完 (${AD_REVIVE_DAILY_MAX}/${AD_REVIVE_DAILY_MAX})`, 1800);
    return;
  }
  const overlay = $("ad-overlay");
  if (!overlay) return;
  overlay.classList.remove("hidden");
  adState = { total: 15, remain: 15 };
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
      clearInterval(adTimerId);
      adTimerId = null;
      adState = null;
      overlay.classList.add("hidden");
      daily.adReviveCount += 1;
      revivePlayer(50, 100);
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
  if (state.hasRiotShield) {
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

// ── 軍械合成工坊（設計圖 + 分級零件 + 技術祕石機率加成／失敗退料＋破碎藍圖重鑄） ──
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
  state.scopeIdx = 0;
  state.reloadingUntil = 0;
  playTone("reload");
  renderWeaponStrip();
  renderArmoryModal();
  updateHudDom();
  syncSelf(true);
}

function craftWeapon(w) {
  if (!w) return;
  const p = ensurePartsObj();
  const tb = ensureTierBlueprints();
  const bpInfo = findAvailableBlueprint(w);

  if (!bpInfo.ok) {
    showToast(`📜 缺少 T${w.tier} 藍圖（可通關副本或用破碎藍圖重鑄）`, 2200);
    return;
  }

  const partLabel = PART_LABELS[w.partKey] || "低級零件";
  if ((p[w.partKey] || 0) < w.craftParts) {
    showToast(`🔩 ${partLabel}不足（需 ${w.craftParts}，現有 ${p[w.partKey] || 0}）`, 2000);
    return;
  }

  const stonesUsed = clamp(selectedCraftStones, 0, 5);
  if (stonesUsed > 0 && state.techStones < stonesUsed) {
    showToast(`💎 技術祕石不足（設定投入 ${stonesUsed} 顆，現有 ${state.techStones} 顆）`, 2200);
    return;
  }

  // 扣除藍圖、零件與本次投入的技術祕石
  if (bpInfo.kind === "specific") state.blueprints[w.id] -= 1;
  else if (bpInfo.kind === "tier") tb[bpInfo.key] -= 1;
  else if (bpInfo.kind === "uni") state.uniBlueprints -= 1;
  else if (bpInfo.kind === "t5") tb.t5 -= 1;

  p[w.partKey] -= w.craftParts;
  state.techStones -= stonesUsed;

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
    const refundParts = Math.ceil(w.craftParts * refundRatio);
    const brokenGain = clamp(w.tier || 1, 1, 5);
    p[w.partKey] += refundParts;
    state.brokenBlueprints = (state.brokenBlueprints || 0) + brokenGain;
    playTone("hurt");
    showToast(`💥 合成失敗（成功率 ${finalRate}%）！退回 🔩${partLabel}x${refundParts}，獲得 🧩破碎藍圖x${brokenGain}`, 3200);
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

// ── 獨立槍械改裝介面（每把槍後方的「改裝」按鈕點擊開啟；瞄準具與配件皆以遊戲幣＋零件合成） ──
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
  const p = ensurePartsObj();
  const tier = clamp(Number(att.tier || 1), 1, 4);
  const partKey = `t${tier}`;
  const partsNeed = tier * 2;
  const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

  if ((state.coins || 0) < coinCost) {
    showToast(`🪙 遊戲幣不足（合成需 ${coinCost} 幣）`, 1600);
    return false;
  }
  if ((p[partKey] || 0) < partsNeed) {
    showToast(`🔩 ${PART_LABELS[partKey]}不足（合成需 ${partsNeed}，現有 ${p[partKey] || 0}）`, 1800);
    return false;
  }
  state.coins -= coinCost;
  p[partKey] -= partsNeed;
  if (!state.ownedMods.includes(att.id)) state.ownedMods.push(att.id);
  playTone("loot");
  showToast(`🔧 已合成配件【${att.name?.zh || att.id}】！`, 1600);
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
  const p = ensurePartsObj();

  if (titleEl) titleEl.textContent = `🛠️ 改裝：${baseW.name}`;
  body.innerHTML = "";

  const summary = document.createElement("div");
  summary.className = "stats-box";
  summary.style.margin = "0 0 10px 0";
  summary.innerHTML = `
    <div><b>${escHtml(baseW.name)}</b> ${isHeavyWeapon(baseW) ? '<span style="color:#fbbf24;">[重武器·單主武]</span>' : ""}</div>
    <div>傷害 <b>${compW.dmg}</b> · 散布 <b>${compW.spread}°</b> · 後座 <b>${compW.recoil}</b> · 彈匣 <b>${compW.mag}</b> · 倍鏡 <b>${compW.scopes.join("x/")}x</b></div>
    <div class="muted">🪙 ${state.coins}幣 · 🔩低:${p.t1} 中:${p.t2} 高:${p.t3} 軍:${p.t4}${state.devTestMode ? " · 🛠️測試模式全配件解鎖" : ""}</div>`;
  body.appendChild(summary);

  const curMap = state.equippedMods?.[wId] || {};
  (baseW.attachSlots || []).forEach((slotKey) => {
    const slotTitle = MOD_SLOT_LABELS[slotKey] || slotKey;
    const candidates = allAtts.filter((a) => a.slot === slotKey);
    if (candidates.length === 0) return;

    const sec = document.createElement("div");
    sec.className = "stats-box";
    sec.style.margin = "0 0 8px 0";
    sec.innerHTML = `<div style="font-weight:800;margin-bottom:6px;color:#38bdf8;">插槽：${slotTitle}</div>`;

    candidates.forEach((att) => {
      const owned = isModOwned(att.id);
      const equipped = curMap[slotKey] === att.id;
      const tier = clamp(Number(att.tier || 1), 1, 4);
      const partKey = `t${tier}`;
      const partsNeed = tier * 2;
      const coinCost = Math.max(60, Math.round((att.priceCR || 600) / 10));

      const row = document.createElement("div");
      row.className = "armory-card";
      row.style.marginBottom = "6px";
      if (equipped) row.style.borderColor = "rgba(56, 189, 248, 0.8)";

      const modTags = [];
      if (att.mods?.zoom) modTags.push(`倍鏡 ${att.mods.zoom}x`);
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
          ${owned ? "" : `<div class="muted" style="color:#fde68a;">合成：🪙${coinCost}幣 ＋ 🔩${PART_LABELS[partKey]}x${partsNeed}</div>`}
        </div>
        <div class="armory-actions">${btnHtml}</div>`;

      row.querySelector(".js-mod-unequip")?.addEventListener("click", () => {
        const nextMap = { ...(state.equippedMods[wId] || {}) };
        delete nextMap[slotKey];
        state.equippedMods[wId] = nextMap;
        playTone("reload");
        renderWeaponModModal();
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

  const p = ensurePartsObj();
  const tb = ensureTierBlueprints();
  const ownedCnt = state.devTestMode ? WEAPON_CATALOG.length : state.ownedWeapons.length;
  const stonesUsed = clamp(selectedCraftStones, 0, 5);
  const refundPct = Math.round((STONE_REFUND_RATES[stonesUsed] ?? 0.30) * 100);
  const uniTag = state.uniBlueprints > 0 ? ` · 通用:${state.uniBlueprints}` : "";

  // 1) 合成資源、技術祕石投入控制與破碎藍圖重鑄區
  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>🔧 軍械合成工坊</b>（持有 <b>${ownedCnt}/${WEAPON_CATALOG.length}</b> 把）</div>
    <div>📜 藍圖：T1:<b>${tb.t1}</b> T2:<b>${tb.t2}</b> T3:<b>${tb.t3}</b> T4:<b>${tb.t4}</b> T5:<b>${tb.t5}</b>${uniTag}</div>
    <div>🔩 零件：低:<b>${p.t1}</b> 中:<b>${p.t2}</b> 高:<b>${p.t3}</b> 軍:<b>${p.t4}</b> · 🧩 破碎藍圖:<b>${state.brokenBlueprints || 0}</b> · 💎 祕石:<b>${state.techStones}</b></div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2);">
      <span style="font-size:12px;">💎 投入祕石：<b>${stonesUsed}</b> 顆（機率 <b>+${stonesUsed * STONE_RATE_BONUS}%</b> · 失敗退料 <b>${refundPct}%</b>）</span>
      <span style="display:flex;gap:4px;">
        <button type="button" class="btn-mini" id="btn-stone-dec">−</button>
        <button type="button" class="btn-mini gold" id="btn-stone-inc">+</button>
      </span>
    </div>
    <div style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(148,163,184,0.2);">
      <div class="muted" style="margin-bottom:4px;">🧩 破碎藍圖重鑄（T5 為萬用藍圖且額外 +15% 成功率）：</div>
      <div class="dg-tool-row" id="reforge-btn-row"></div>
    </div>`;

  resBar.querySelector("#btn-stone-dec")?.addEventListener("click", () => {
    selectedCraftStones = clamp(selectedCraftStones - 1, 0, 5);
    renderArmoryModal();
  });
  resBar.querySelector("#btn-stone-inc")?.addEventListener("click", () => {
    selectedCraftStones = clamp(selectedCraftStones + 1, 0, 5);
    renderArmoryModal();
  });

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

  // 2) 9 大類篩選列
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

  filtered.forEach((w) => {
    const owned = isWeaponOwned(w.id);
    const inSlot = state.loadoutIds.indexOf(w.id);
    const tc = TIER_COLORS[w.tier] || TIER_COLORS[1];
    const bpInfo = findAvailableBlueprint(w);
    const liveRate = Math.min(100, (CRAFT_BASE_RATE[w.tier] || 45) + (bpInfo.bonusRate || 0) + stonesUsed * STONE_RATE_BONUS);
    const canCraft = bpInfo.ok
      && (p[w.partKey] || 0) >= w.craftParts
      && state.techStones >= stonesUsed;

    const recipeText = `合成：📜${bpInfo.label}x1 · 🔩${PART_LABELS[w.partKey]}x${w.craftParts} · 成功率 ${liveRate}%`;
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
    if (inSlot >= 0) card.style.borderColor = "rgba(56, 189, 248, 0.78)";

    card.innerHTML = `
      <div>
        <b style="color:${tc.color};">[${tc.label}] ${escHtml(w.name)}</b> <span class="muted">${heavyTag} · ${w.ammo.toUpperCase()}</span>
        <div class="muted">傷 ${w.dmg} (頭x${w.headMult}/肢x${w.limbMult}) · 散布 ${w.spread}° · 彈匣 ${w.mag}</div>
        ${owned ? "" : `<div class="muted" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">${recipeText}</div>`}
      </div>
      <div class="armory-actions">
        <button type="button" class="btn-mini js-test-snd">🔊</button>
        <button type="button" class="btn-mini gold js-mod-open">改裝</button>
        ${equipHtml}
      </div>`;

    card.querySelector(".js-test-snd")?.addEventListener("click", () => playGunshot(w.modelId || w.id));
    card.querySelector(".js-mod-open")?.addEventListener("click", () => openWeaponModModal(w.id));
    card.querySelector(".js-equip-0")?.addEventListener("click", () => equipWeaponToSlot(w, 0));
    card.querySelector(".js-equip-1")?.addEventListener("click", () => equipWeaponToSlot(w, 1));
    card.querySelector(".js-equip-2")?.addEventListener("click", () => equipWeaponToSlot(w, 2));
    card.querySelector(".js-craft-w")?.addEventListener("click", () => craftWeapon(w));
    list.appendChild(card);
  });
}

// ── Chen 專屬單一開關測試面板 ──
function setupChenTesterPanel() {
  const panel = $("dev-chen-panel");
  if (!panel) return;
  panel.classList.toggle("hidden", !state.isDevChen);
  if (!state.isDevChen) return;

  panel.innerHTML = `
    <div style="color:#fde047;font-weight:800;margin-bottom:4px;">🛠️ Chen 測試者模式</div>
    <label class="toggle-row" style="padding:4px 0 0 0;">
      <span>開啟全槍械・無限彈藥・全配件</span>
      <input id="chk-chen-test-mode" type="checkbox" ${state.devTestMode ? "checked" : ""} />
    </label>`;

  panel.querySelector("#chk-chen-test-mode")?.addEventListener("change", (e) => {
    state.devTestMode = Boolean(e.target.checked);
    if (state.devTestMode) {
      for (let i = 0; i < 3; i++) {
        const sw = getSlotWeapon(i);
        if (sw) state.ammo[i] = sw.mag;
      }
      showToast("🛠️ 測試模式已開啟：全槍械、無限彈藥與全配件已解鎖", 2200);
    } else {
      state.loadoutIds = state.loadoutIds.map((id, idx) => {
        if (idx === 1 && id == null) return null;
        if (id && state.ownedWeapons.includes(id)) return id;
        return STARTER_LOADOUT_IDS[idx];
      });
      if (isHeavyWeapon(WEAPON_MAP.get(state.loadoutIds[0]))) state.loadoutIds[1] = null;
      state.weaponIdx = 0;
      showToast("🛠️ 測試模式已關閉，已還原正式存檔狀態", 1800);
    }
    renderWeaponStrip();
    updateHudDom();
  });
}

function initRocketWheel() {
  const wheel = $("rocket-wheel");
  if (!wheel) return;
  wheel.innerHTML = "";
  for (let d = 0; d <= RADAR_RANGE_M; d += 5) {
    const item = document.createElement("div");
    item.className = "rw-item" + (d === state.rocketDist ? " selected" : "");
    item.textContent = `${d}m`;
    item.dataset.dist = String(d);
    item.addEventListener("click", () => setRocketDist(d));
    wheel.appendChild(item);
  }
  setRocketDist(state.rocketDist);
}

function setRocketDist(val) {
  state.rocketDist = clamp(Math.round(val), 0, RADAR_RANGE_M);
  if ($("rw-readout")) $("rw-readout").textContent = `${state.rocketDist}m`;
  $("rw-warn")?.classList.toggle("hidden", state.rocketDist > ROCKET_BLAST_M);
  $("rocket-wheel")?.querySelectorAll(".rw-item").forEach((el) => {
    el.classList.toggle("selected", Number(el.dataset.dist) === Math.round(state.rocketDist / 5) * 5);
  });
}

function syncDungeonMapPins() {
  setDungeonMarkers(buildDungeonMapMarkers(state, (site) => {
    openDungeonSiteModal(site);
  }, nowMs()));
}

async function syncSelf(force = false) {
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return;
  const now = nowMs();
  if (!force && now - lastSyncMs < 1800) { state.syncSkipped += 1; return; }
  lastSyncMs = now;
  try {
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
      points: state.points,
      coins: state.coins,
      starterClaimed: state.starterClaimed,
      starterMigratedV92: true,
      rockets: state.rockets,
      revives: state.revives,
      inv: state.inv,
      daily: state.daily || null,
      bagTier: state.bagTier,
      maxBagWeight: state.maxBagWeight,
      lootBag: state.lootBag.slice(0, 50),
      ownedWeapons: state.ownedWeapons,
      loadoutIds: state.loadoutIds,
      equippedMods: state.equippedMods,
      ownedMods: state.ownedMods,
      ammoReserve: state.ammoReserve,
      blueprints: state.blueprints,
      uniBlueprints: state.uniBlueprints,
      tierBlueprints: ensureTierBlueprints(),
      brokenBlueprints: Math.max(0, Number(state.brokenBlueprints || 0)),
      parts: ensurePartsObj(),
      craftMats: state.craftMats,
      techStones: state.techStones,
      shieldOn: state.shieldOn || now < state.forcedShieldUntil,
      riotActive: state.riotActive,
      riotHp: Math.round(state.riotHp),
      peeking: state.peeking,
      deadUntil: state.deadUntil,
      partyCode: state.partyCode,
      partyKey: state.partyKey,
      partyJoinedAt: state.partyJoinedAt,
      partyLeaderUid: state.partyLeaderUid,
      partyLeaderUpdatedAt: state.partyLeaderUpdatedAt,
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
        applyPlayerDamage(ev.dmg || 15, ev.fromName || "敵方特勤", ev.hitZone || (ev.headshot ? "head" : "torso"));
      });
    }, () => {});
  } catch (_) {}
}

function updateHudDom() {
  const now = nowMs();
  if ($("player-name")) {
    $("player-name").textContent = state.helmetHp > 0 ? `${state.codename} 🪖` : state.codename;
  }
  if ($("stat-kills")) $("stat-kills").textContent = String(state.kills);
  if ($("stat-deaths")) $("stat-deaths").textContent = String(state.deaths);
  if ($("stat-pts")) $("stat-pts").textContent = String(state.points);

  // 左上雙條：HP 與 Armor 獨立乾淨顯示
  if ($("hp-num")) $("hp-num").textContent = `${Math.round(state.hp)}/${MAX_HP}`;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, MAX_HP)}%`;
  if ($("hud-armor-num")) $("hud-armor-num").textContent = `${Math.round(state.armorHp ?? 0)}/${MAX_ARMOR_HP}`;
  if ($("hud-armor-fill")) $("hud-armor-fill").style.width = `${clamp(((state.armorHp ?? 0) / MAX_ARMOR_HP) * 100, 0, 100)}%`;

  const bagSum = getLootBagSummary(state);
  if ($("hud-weight-pill")) {
    $("hud-weight-pill").textContent = `負重 ${bagSum.pct}% (${Number(bagSum.totalWeight).toFixed(1)}/${bagSum.maxWeight}kg)`;
  }

  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;
  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;

  const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
  const riotPill = $("riot-pill");
  if (riotPill) {
    if (!state.hasRiotShield && !state.devTestMode) {
      riotPill.classList.remove("broken");
      riotPill.textContent = "🛡️ 未解鎖(250分)";
    } else if (broken) {
      riotPill.classList.add("broken");
      riotPill.textContent = `💥 破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}`;
    } else {
      riotPill.classList.remove("broken");
      riotPill.textContent = `🛡️ ${Math.round(state.riotHp)}/${RIOT_MAX_HP}`;
    }
  }
  $("btn-riot")?.classList.toggle("active", state.riotActive);
  $("btn-flash") && ($("btn-flash").textContent = `⚡ 閃光 ${state.devTestMode ? "∞" : state.flashes}`);
  $("btn-smoke") && ($("btn-smoke").textContent = `💨 煙霧 ${state.devTestMode ? "∞" : state.smokesLeft}`);
  const shieldActive = state.shieldOn || now < state.forcedShieldUntil;
  const btnShield = $("btn-shield");
  if (btnShield) {
    btnShield.classList.toggle("active", shieldActive);
    btnShield.textContent = shieldActive ? "🛡️ 護盾 開" : "🛡️ 護盾 關";
  }
  $("shield-banner")?.classList.toggle("hidden", !shieldActive);

  const btnRocket = $("btn-rocket");
  if (btnRocket) {
    btnRocket.classList.toggle("armed", state.rocketEquipped);
    btnRocket.textContent = `🚀 火箭 ${state.devTestMode ? "∞" : state.rockets}`;
  }
  const btnFire = $("btn-fire");
  if (btnFire) {
    btnFire.classList.toggle("rocket-mode", state.rocketEquipped);
    if ($("fire-title")) $("fire-title").textContent = state.rocketEquipped ? "LAUNCH" : "FIRE";
    if ($("fire-sub")) {
      $("fire-sub").textContent = state.reloadingUntil > now
        ? "換彈中..."
        : (state.rocketEquipped ? `${state.rocketDist}m` : (getCurrentWeapon().auto ? "長按連發" : "單發點擊"));
    }
  }

  const zoom = getCurrentZoom();
  if ($("btn-scope")) $("btn-scope").textContent = `🔍 ${zoom}x`;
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
  if ($("set-ac-status")) $("set-ac-status").textContent = ac.locked ? "行車鎖槍中" : "正常（3D 矩陣防漂移＋1h鎖定）";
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
  state.isGoogle = isGoogle;
  state.sessionId = generateSessionId();
  state.loginTs = nowMs();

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
  ensureLocalMedkits();

  state.inGame = true;
  $("login-screen")?.classList.remove("active");
  $("game-screen")?.classList.add("active");

  setupChenTesterPanel();
  if (state.isDevChen) {
    showToast("🛠️ 歡迎 Chen！可於「⚙️ 設定」一鍵開啟／關閉測試者模式", 2800);
  }

  renderWeaponStrip();
  renderSupplyStrip();
  updateHudDom();

  await syncSelf(true);
  attachSessionGuard();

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
  state.inGame = false;
  state.firing = false;
  state.riotActive = false;
  state.rocketEquipped = false;
  state.devTestMode = false;
  $("rocket-wheel-panel")?.classList.add("hidden");

  clearTutorialHighlight();
  clearV9Scene();
  closeAllModals();
  closeTacMap();
  detachSessionGuard();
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

  if (state.reloadingUntil > 0 && now >= state.reloadingUntil) {
    state.reloadingUntil = 0;
    const w = getCurrentWeapon();
    if (state.devTestMode) {
      state.ammo[state.weaponIdx] = w.mag;
    } else {
      const curInMag = state.ammo[state.weaponIdx] || 0;
      const need = Math.max(0, w.mag - curInMag);
      const avail = Math.max(0, Number(state.ammoReserve?.[w.ammo] || 0));
      const take = Math.min(need, avail);
      state.ammoReserve[w.ammo] = avail - take;
      state.ammo[state.weaponIdx] = curInMag + take;
    }
  }

  if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
    if (state.hasRiotShield || state.devTestMode) {
      state.riotHp = RIOT_MAX_HP;
      showToast("🛡️ 防爆盾破盾冷卻已滿 5 分鐘，耐久已回復 (300/300)", 2200);
    }
  }

  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) {
    state.forcedShieldUntil = 0;
  }

  const w = getCurrentWeapon();
  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 3.8);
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
  if ($("flash-overlay")) $("flash-overlay").style.opacity = now < state.flashBlindUntil ? String(clamp((state.flashBlindUntil - now) / 2200, 0, 1)) : "0";
  const inSmoke = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= 12);
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = inSmoke ? "0.88" : "0";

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
    updateHudDom();
  }
}

function bindUiEvents() {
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

  on("btn-armory", "click", () => { renderArmoryModal(); openModal("modal-armory"); });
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

  const fireBtn = $("btn-fire");
  fireBtn?.addEventListener("pointerdown", (e) => { e.preventDefault(); unlockAudio(); state.firing = true; fireOneShot(); });
  window.addEventListener("pointerup", () => { state.firing = false; });
  on("btn-reload", "pointerdown", (e) => { e.preventDefault(); startReload(); });
  on("btn-scope", "pointerdown", (e) => {
    e.preventDefault();
    const w = getCurrentWeapon();
    state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
    updateHudDom();
  });

  const riotBtn = $("btn-riot");
  const startRiot = (e) => {
    e.preventDefault();
    const now = nowMs();
    if (!state.hasRiotShield && !state.devTestMode) {
      showToast("🛡️ 尚未解鎖「特勤防爆盾牌」（請至積分商店以 250 分永久解鎖）", 2200);
      return;
    }
    if (now < state.riotBrokenUntil || state.riotHp <= 0) {
      showToast(`💥 防爆盾已破盾（剩 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))} 後才回復）`, 1800);
      return;
    }
    if (!state.riotActive) {
      state.prevWeaponBeforeRiot = state.weaponIdx;
      state.weaponIdx = 2;
      state.rocketEquipped = false;
      $("rocket-wheel-panel")?.classList.add("hidden");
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
    renderWeaponStrip();
    updateHudDom();
  };
  riotBtn?.addEventListener("pointerdown", startRiot);
  riotBtn?.addEventListener("pointerup", endRiot);
  riotBtn?.addEventListener("pointercancel", endRiot);
  riotBtn?.addEventListener("pointerleave", endRiot);

  on("btn-flash", "click", () => throwGrenade("flash"));
  on("btn-smoke", "click", () => throwGrenade("smoke"));
  on("btn-shield", "click", () => {
    const now = nowMs();
    if (now < state.forcedShieldUntil) {
      showToast(`🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s）`, 1400);
      return;
    }
    state.shieldOn = !state.shieldOn;
    updateHudDom();
    syncSelf(true);
  });
  on("btn-rocket", "click", () => {
    if (!state.devTestMode && state.rockets <= 0) { showToast("🚀 目前沒有火箭彈（副本、空投或商店取得）", 1500); return; }
    state.rocketEquipped = !state.rocketEquipped;
    $("rocket-wheel-panel")?.classList.toggle("hidden", !state.rocketEquipped);
    renderWeaponStrip();
    updateHudDom();
  });
  on("rw-btn-up", "click", () => setRocketDist(state.rocketDist + 1));
  on("rw-btn-down", "click", () => setRocketDist(state.rocketDist - 1));
  on("rw-btn-cancel", "click", () => {
    state.rocketEquipped = false;
    $("rocket-wheel-panel")?.classList.add("hidden");
    renderWeaponStrip();
    updateHudDom();
  });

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
    if (state.revives <= 0) { showToast("🎟️ 沒有立即復活卷，請至積分商店購買", 1600); return; }
    state.revives -= 1;
    revivePlayer(MAX_HP, RIOT_MAX_HP);
  };
  on("btn-use-revive", "click", useReviveTicket);
  on("btn-dg-spec-revive", "click", useReviveTicket);
  on("btn-dg-wipe-revive", "click", useReviveTicket);
  on("btn-ad-revive", "click", startAdRevive);
  on("btn-dg-spec-ad", "click", startAdRevive);
  on("btn-dg-wipe-ad", "click", startAdRevive);
  on("btn-ad-skip", "click", cancelAdRevive);
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  on("btn-buy-revive", "click", () => {
    if (state.points < 100) { showToast("🏆 積分不足（需要 100 分）", 1400); return; }
    state.points -= 100; state.revives += 1;
    playTone("hit"); showToast("🎟️ 已購買立即復活卷 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeAllModals(); startTutorial(true); });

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
      showToast(state.leftHand ? "🤚 已切換為左手鏡像持槍" : "🤚 已切換為右手持槍", 1500);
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
    await refreshNearbyParkSites(state.lat, state.lng, true);
    syncDungeonMapPins();
    updateHudDom();
    showToast("🌲 已重新掃描附近公園與小型據點", 1600);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapPins(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("⏱️ 已重置室內測試冷卻", 1400); });

  const selSnd = $("sel-sound-style");
  if (selSnd) {
    selSnd.value = getSoundStyle();
    selSnd.addEventListener("change", (e) => { setSoundStyle(e.target.value); playGunshot(getCurrentWeapon().modelId || getCurrentWeapon().id); });
  }
  on("btn-open-sound-test", "click", () => { renderArmoryModal(); openModal("modal-armory"); });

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
    onSetRocketDist: setRocketDist,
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
  });

  initTutorial({
    getState: () => state,
    spawnTestTargets,
    showToast,
    playTone,
    updateHudDom,
    syncSelf,
  });

  initRocketWheel();
  bindUiEvents();
  await initFirebase();
  refreshLobbyDeviceLockBanner();
  runGpsMockCheck();
  requestAnimationFrame(mainLoop);
}

boot();
