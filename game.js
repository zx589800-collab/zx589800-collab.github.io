// ==========================================================
// GLOBAL AR HUNT v9.1.0 - 主戰場核心控制器 (game.js)
// 基於 v9.0.5 純增量升級：
// 1. 3D 傾斜補償羅盤＋平滑濾波（解決鏡頭上下晃動目標左右飄、對齊真實地平線）
// 2. 2 主武器＋1 副武器（3 格攜帶系統）＋ 7 大實體配件改裝插槽 (WeaponDB.calcStats)
// 3. 6 大彈藥真實備彈消耗與負重計算
// 4. 頭／軀幹／四肢三段部位傷害判定（命中腿部致殘減速）
// 5. 穿戴式防彈衣減傷系統（T1~T4）＋ 積分商店（復活卷 / 技術祕石 / 防彈盾牌）
// 完整保留：ar-ggo Firebase、同裝置 1 小時鎖定、Google 專屬代號綁定、75 槍合成工坊、Chen 面板
// ==========================================================
import {
  $, on, generateSessionId, clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg,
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
const RIOT_MAX_HP = 300;
const RIOT_BROKEN_CD_MS = 120 * 1000;
const ROCKET_BLAST_M = 15;
const SPEED_LOCK_KMH = 60;
const RESPAWN_MS = 5 * 60 * 1000;
const DEVICE_LOCK_MS = 60 * 60 * 1000;
const DEVICE_LOCK_KEY = "ar_device_login_lock_v1";
const LEFT_HAND_KEY = "ar_left_hand_v1";
const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";
const GUEST_UID_KEY = "ar_guest_uid_v1";
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

// ── 防彈衣 4 階屬性定義（供 shop.js 與實戰減傷共用） ──
const VEST_TIERS = {
  0: { tier: 0, name: "無防彈衣", maxHp: 0, reduce: 0 },
  1: { tier: 1, name: "T1 輕型防彈背心", maxHp: 60,  reduce: 0.25 },
  2: { tier: 2, name: "T2 警用凱夫拉衣", maxHp: 110, reduce: 0.38 },
  3: { tier: 3, name: "T3 軍規陶瓷插板衣", maxHp: 170, reduce: 0.50 },
  4: { tier: 4, name: "T4 泰坦重型裝甲衣", maxHp: 240, reduce: 0.62 },
};

// ── 9 大類對應模型、有效射程、開火模式與主/副武區分 ──
const CAT_META = {
  pistol:   { slotType: "sidearm", modelId: "pistol",  range: 100, auto: false, scopes: [1],       label: "手槍" },
  smg:      { slotType: "primary", modelId: "smg",     range: 200, auto: true,  scopes: [1],       label: "衝鋒槍" },
  shotgun:  { slotType: "primary", modelId: "shotgun", range: 85,  auto: false, scopes: [1],       label: "霰彈槍" },
  ar:       { slotType: "primary", modelId: "rifle",   range: 400, auto: true,  scopes: [1, 2],    label: "突擊步槍" },
  br:       { slotType: "primary", modelId: "rifle",   range: 460, auto: true,  scopes: [1, 2],    label: "戰鬥步槍" },
  lmg:      { slotType: "primary", modelId: "lmg",     range: 340, auto: true,  scopes: [1, 2],    label: "輕機槍" },
  launcher: { slotType: "primary", modelId: "rocket",  range: 300, auto: false, scopes: [1],       label: "反裝甲" },
  dmr:      { slotType: "primary", modelId: "sniper",  range: 620, auto: false, scopes: [1, 4],    label: "精準射手" },
  sniper:   { slotType: "primary", modelId: "sniper",  range: 800, auto: false, scopes: [1, 4, 8], label: "狙擊步槍" },
};

const ATT_SLOT_NAMES = {
  optic: "瞄鏡", muzzle: "槍口", grip: "握把", mag: "彈匣",
  stock: "槍托", laser: "雷射", barrel: "槍管",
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
  { id: "A01",  cat: "ar",     tier: 1, name: "M4A1 卡賓槍",  shortName: "M4A1",  slotType: "primary", modelId: "rifle",  range: 400, dmg: 38, rpm: 780, mag: 30, reloadMs: 2200, spread: 1.5, headMult: 2.1, limbMult: 0.75, auto: true,  scopes: [1, 2], ammo: "556", weight: 3.1, craftBp: 1, craftMats: 3, craftStone: 0, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"] },
  { id: "SN01", cat: "sniper", tier: 1, name: "M700 雷明頓",  shortName: "M700",  slotType: "primary", modelId: "sniper", range: 800, dmg: 98, rpm: 45,  mag: 5,  reloadMs: 3000, spread: 0.5, headMult: 2.4, limbMult: 0.75, auto: false, scopes: [1, 4, 8], ammo: "762", weight: 4.1, craftBp: 1, craftMats: 3, craftStone: 0, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "barrel"] },
  { id: "P01",  cat: "pistol", tier: 1, name: "M9A3 貝瑞塔",  shortName: "M9A3",  slotType: "sidearm", modelId: "pistol", range: 100, dmg: 28, rpm: 380, mag: 15, reloadMs: 1500, spread: 1.6, headMult: 2.0, limbMult: 0.75, auto: false, scopes: [1], ammo: "9mm", weight: 0.95, craftBp: 1, craftMats: 3, craftStone: 0, attachSlots: ["optic", "muzzle", "mag", "laser"] },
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
    const craftStone = Math.max(0, Number(r.craftStone || 0));
    const craftMats = tier * 3 + (r.cat === "launcher" ? 4 : 0);
    return {
      id: String(r.id),
      cat: r.cat || "ar",
      tier,
      name: fullName,
      shortName,
      slotType: meta.slotType,
      modelId: meta.modelId,
      range: meta.range,
      dmg: Number(r.dmg || 30),
      rpm: Number(r.rpm || 450),
      mag: Math.max(1, Number(r.mag || 30)),
      reloadMs: clamp(Math.round(Number(r.reload || 2.0) * 1000), 800, 4800),
      spread: Number(r.spread ?? 1.5),
      headMult: Number(r.headMult || 2.0),
      limbMult: Number(r.limbMult || 0.75),
      auto: AUTO_OVERRIDE_IDS.has(r.id) ? true : meta.auto,
      scopes: meta.scopes.slice(),
      ammo: r.ammo || "556",
      weight: Number(r.weight || 2.5),
      craftBp: 1,
      craftMats,
      craftStone,
      attachSlots: Array.isArray(r.attachSlots) ? r.attachSlots.slice() : ["optic", "muzzle", "mag"],
    };
  });
}

const WEAPON_CATALOG = buildWeaponCatalog();
const WEAPON_MAP = new Map(WEAPON_CATALOG.map((w) => [w.id, w]));

// 2 主武器＋1 副武器預設配裝：[主武1, 主武2, 副武(手槍)]
const STARTER_LOADOUT_IDS = ["A01", "SN01", "P01"].map((id, idx) =>
  WEAPON_MAP.has(id) ? id : DEFAULT_WEAPONS[idx].id
);

const DEFAULT_AMMO_RESERVE = {
  "9mm": 90,
  "556": 120,
  "762": 60,
  "12g": 24,
  "338": 20,
  "rocket": 2,
};

let armoryFilterCat = "all";
let moddingWeaponId = null;

const state = {
  uid: "",
  sessionId: generateSessionId(),
  isGoogle: false,
  codename: "獵鷹-01",
  boundCodename: "",
  isDevChen: false,
  inGame: false,
  loginTs: 0,

  // 定位與 3D 傾斜補償感測
  lat: 23.9739,
  lng: 121.6015,
  accuracy: 15,
  hasGps: false,
  heading: 0,
  pitch: 0,
  targetHeading: 0,
  targetPitch: 0,
  hasSensorHeading: false,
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

  // 戰鬥狀態與防彈衣 (T1~T4)
  hp: 100,
  vestTier: 1,
  vestHp: 60,
  vestMaxHp: 60,
  kills: 0,
  deaths: 0,
  points: 0,
  coins: 0,
  starterClaimed: false,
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

  // 75 槍合成工坊、7 大實體配件插槽、2 主 1 副攜帶系統與 6 大真實備彈
  ownedWeapons: STARTER_LOADOUT_IDS.slice(),
  loadoutIds: STARTER_LOADOUT_IDS.slice(), // [主武1, 主武2, 副武]
  ownedAttachments: ["opt_rds", "muz_fh"],
  weaponAttachments: {},                   // { A01: { optic: "opt_rds", ... } }
  ammoReserve: { ...DEFAULT_AMMO_RESERVE },
  blueprints: {},
  uniBlueprints: 0,
  craftMats: 0,
  techStones: 0,
  weaponIdx: 0,                            // 0=主武1, 1=主武2, 2=副武(手槍)
  ammo: STARTER_LOADOUT_IDS.map((id) => (WEAPON_MAP.get(id)?.mag || 30)),
  reloadingUntil: 0,
  scopeIdx: 0,
  spreadDeg: 1.5,
  firing: false,
  lastShotMs: 0,
  riotActive: false,
  riotHp: RIOT_MAX_HP,
  riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 0,
  rocketEquipped: false,
  rocketDist: 30,

  // 補給、V9.0 四階戰術背包、戰利品與組隊
  inv: createDefaultInv(),
  itemCdUntil: createDefaultCd(),
  activeBuff: null,
  supplyOpen: false,
  daily: null,
  bagTier: 1,
  maxBagWeight: 25,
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

// ── 取得裝配 7 大配件後的即時實戰武器數據 ──
function getEffectiveWeapon(weaponId) {
  const base = WEAPON_MAP.get(weaponId) || DEFAULT_WEAPONS[0];
  const equipped = state.weaponAttachments[base.id] || {};
  const calc = window.WeaponDB?.calcStats?.(base.id, equipped);
  if (!calc) return base;

  const scopes = base.scopes.slice();
  if (calc.zoom > 1 && !scopes.includes(calc.zoom)) {
    scopes.push(calc.zoom);
    scopes.sort((a, b) => a - b);
  }
  return {
    ...base,
    dmg: calc.dmg,
    mag: calc.mag,
    reloadMs: clamp(Math.round(calc.reload * 1000), 650, 4800),
    spread: calc.spread,
    range: Math.round(base.range * (calc.rangeMult || 1)),
    armorPen: calc.armorPen,
    vehicleDmgMult: calc.vehicleDmgMult,
    weight: calc.weight,
    silenced: calc.silenced,
    scopes,
  };
}

function getSlotWeapon(slotIdx) {
  const id = state.loadoutIds[slotIdx];
  return getEffectiveWeapon(id || STARTER_LOADOUT_IDS[slotIdx] || "A01");
}

function getCurrentWeapon() {
  return getSlotWeapon(state.weaponIdx);
}

// ── 計算裝備＋備彈總重量（與戰利品合計負重） ──
function calcCarriedEquipWeight() {
  let wt = 0;
  state.loadoutIds.forEach((id) => {
    const w = getEffectiveWeapon(id);
    if (w) wt += Number(w.weight || 2.0);
  });
  const ammoDb = window.AMMO_DATA || {};
  Object.keys(state.ammoReserve || {}).forEach((k) => {
    const cnt = Number(state.ammoReserve[k] || 0);
    const per = Number(ammoDb[k]?.weightPerRound || 0.018);
    wt += cnt * per;
  });
  return Number(wt.toFixed(2));
}

// ── 代號正規化 & 同裝置 1 小時鎖定 & Google 專屬代號綁定 ──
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
    localStorage.setItem(DEVICE_LOCK_KEY, JSON.stringify({
      loginType: isGoogle ? "google" : "guest",
      uid: String(uid || ""),
      codename: String(codename || ""),
      normName: makeCodenameDocId(codename),
      expiresAt: nowMs() + DEVICE_LOCK_MS,
    }));
  } catch (_) {}
}

function checkDeviceLoginLock(isGoogle, uid, codename) {
  const lock = readDeviceLoginLock();
  if (!lock) return { ok: true };
  const rem = fmtMMSS(lock.expiresAt - nowMs());
  const curType = isGoogle ? "google" : "guest";
  const lockTypeLabel = lock.loginType === "google" ? "Google 帳號" : "遊客";

  if (lock.loginType !== curType) {
    return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：目前僅限以「${lockTypeLabel}」登入【${lock.codename}】，不可切換其他登入方式。` };
  }
  if (isGoogle && lock.uid && uid && lock.uid !== uid) {
    return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可切換其他 Google 帳號，請以原帳號【${lock.codename}】登入。` };
  }
  if (lock.normName && lock.normName !== makeCodenameDocId(codename)) {
    return { ok: false, error: `🔒 同裝置 1 小時鎖定中（剩 ${rem}）：不可更換代號，僅限以【${lock.codename}】登入。` };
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
    if (isGoogle && state.boundCodename && makeCodenameDocId(state.boundCodename) !== docId) {
      if ($("input-codename")) $("input-codename").value = state.boundCodename;
      return { ok: false, error: `🔒 此 Google 帳號已綁定專屬代號【${state.boundCodename}】，無法更改為其他名字。` };
    }
    const nameRef = fb.doc(db, "codenames", docId);
    const snap = await fb.getDoc(nameRef);
    if (snap.exists()) {
      const data = snap.data() || {};
      if (!isGoogle) return { ok: false, error: `🚫 代號【${data.codename || codename}】已被 Google 帳號綁定，遊客無法使用！` };
      if (data.ownerUid && data.ownerUid !== uid) return { ok: false, error: `🚫 代號【${data.codename || codename}】已被其他 Google 帳號綁定，請更換其他代號！` };
      state.boundCodename = data.codename || codename;
      return { ok: true, codename: state.boundCodename };
    }
    if (isGoogle) {
      await fb.setDoc(nameRef, { ownerUid: uid, codename, normName: docId, isGoogle: true, boundAt: nowMs() });
      state.boundCodename = codename;
    }
    return { ok: true, codename };
  } catch (err) {
    return { ok: false, error: `⚠️ 無法驗證代號綁定狀態（${err?.code || "連線異常"}），請稍後重試` };
  }
}

// ── Toast & 彈窗控制 ──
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
  if (errBox) { errBox.classList.remove("hidden"); errBox.textContent = msg; }
  showToast(msg, 3200);
}

function openModal(id) {
  const bd = $("modal-backdrop");
  if (!bd) return;
  bd.classList.remove("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.toggle("hidden", m.id !== id));
}

function closeAllModals() {
  const bd = $("modal-backdrop");
  if (!bd) return;
  bd.classList.add("hidden");
  bd.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
}

// ── Firebase 雲端初始化與存讀檔 ──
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
    if (pillText) pillText.textContent = `GLOBAL SERVER v9.1 · CLOUD ONLINE (${WEAPON_CATALOG.length} 槍)`;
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
    state.inv = normalizeInv(d.inv);
    if (d.daily && typeof d.daily === "object") state.daily = d.daily;
    state.bagTier = Math.max(1, Number(d.bagTier || 1));
    state.maxBagWeight = Math.max(25, Number(d.maxBagWeight || 25));
    state.lootBag = Array.isArray(d.lootBag) ? d.lootBag : [];
    state.starterClaimed = Boolean(d.starterClaimed);

    state.vestTier = clamp(Number(d.vestTier ?? 1), 0, 4);
    const vMeta = VEST_TIERS[state.vestTier] || VEST_TIERS[1];
    state.vestMaxHp = vMeta.maxHp;
    state.vestHp = typeof d.vestHp === "number" ? clamp(d.vestHp, 0, vMeta.maxHp) : vMeta.maxHp;

    state.blueprints = (d.blueprints && typeof d.blueprints === "object") ? { ...d.blueprints } : {};
    state.uniBlueprints = Number(d.uniBlueprints || 0);
    state.craftMats = Number(d.craftMats || 0);
    state.techStones = Number(d.techStones || 0);

    if (d.ammoReserve && typeof d.ammoReserve === "object") {
      state.ammoReserve = { ...DEFAULT_AMMO_RESERVE, ...d.ammoReserve };
    }
    if (Array.isArray(d.ownedAttachments) && d.ownedAttachments.length > 0) {
      state.ownedAttachments = Array.from(new Set(["opt_rds", "muz_fh", ...d.ownedAttachments]));
    }
    if (d.weaponAttachments && typeof d.weaponAttachments === "object") {
      state.weaponAttachments = { ...d.weaponAttachments };
    }
    if (Array.isArray(d.ownedWeapons) && d.ownedWeapons.length > 0) {
      state.ownedWeapons = Array.from(new Set([...STARTER_LOADOUT_IDS, ...d.ownedWeapons]));
    }
    if (Array.isArray(d.loadoutIds) && d.loadoutIds.length === 3) {
      state.loadoutIds = d.loadoutIds.map((id, idx) => (WEAPON_MAP.has(id) ? id : STARTER_LOADOUT_IDS[idx]));
      state.ammo = state.loadoutIds.map((id) => getEffectiveWeapon(id).mag);
    }
    return { cloudClaimed: state.starterClaimed };
  } catch (_) {
    return { cloudClaimed: false };
  }
}

// ── 防跨裝置同時在線守衛 ──
function getLocalSessionStorageKey(uid) { return `ar_active_session_${uid}`; }

function detachSessionGuard() {
  if (unsubSelfSession) { try { unsubSelfSession(); } catch (_) {} unsubSelfSession = null; }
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

// ── GPS 檢測與持續追蹤 ──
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

// ── 相機與 3D 傾斜補償羅盤（解決上下晃動目標左右飄） ──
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

// 依 W3C Z-X'-Y'' 旋轉矩陣計算後鏡頭光軸 (-Z) 在世界 ENU 座標中的真實方位角與地平線仰角
function computeTiltCompensatedPose(alphaDeg, betaDeg, gammaDeg) {
  const a = alphaDeg * DEG2RAD;
  const b = betaDeg * DEG2RAD;
  const g = gammaDeg * DEG2RAD;

  const cA = Math.cos(a), sA = Math.sin(a);
  const cB = Math.cos(b), sB = Math.sin(b);
  const cG = Math.cos(g), sG = Math.sin(g);

  // 後鏡頭指向裝置 -Z 軸：世界座標分量 (East, North, Up)
  const vx = -cA * sG - sA * sB * cG;
  const vy = -sA * sG + cA * sB * cG;
  const vz = -cB * cG;

  const horiz = Math.hypot(vx, vy);
  const heading = horiz > 0.08 ? normDeg(Math.atan2(vx, vy) * RAD2DEG) : null;
  const pitch = clamp(Math.asin(clamp(vz, -1, 1)) * RAD2DEG, -60, 60);
  return { heading, pitch };
}

let sensorsBound = false;
async function startOrientationSensors() {
  if (sensorsBound) return;
  sensorsBound = true;

  const handler = (ev) => {
    const hasBeta = typeof ev.beta === "number" && !Number.isNaN(ev.beta);
    const hasGamma = typeof ev.gamma === "number" && !Number.isNaN(ev.gamma);
    const hasAlpha = typeof ev.alpha === "number" && !Number.isNaN(ev.alpha);

    if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
      state.targetHeading = normDeg(ev.webkitCompassHeading + state.compassOffset);
      state.hasSensorHeading = true;
      state.sensorSrc = "iOS 3D Compass";
      if (hasBeta && hasGamma) {
        const pose = computeTiltCompensatedPose(0, ev.beta, ev.gamma);
        state.targetPitch = pose.pitch;
      }
      return;
    }

    if (hasAlpha && hasBeta && hasGamma) {
      const pose = computeTiltCompensatedPose(ev.alpha, ev.beta, ev.gamma);
      if (pose.heading != null) {
        state.targetHeading = normDeg(pose.heading + state.compassOffset);
        state.hasSensorHeading = true;
      }
      state.targetPitch = pose.pitch;
      state.sensorSrc = ev.absolute ? "3D Absolute Compass" : "3D Tilt Compass";
    }
  };

  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res === "granted") window.addEventListener("deviceorientation", handler, true);
    } else {
      window.addEventListener("deviceorientationabsolute", handler, true);
      window.addEventListener("deviceorientation", handler, true);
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
    state.targetHeading = normDeg(state.targetHeading - dx * 0.25);
    state.targetPitch = clamp(state.targetPitch + dy * 0.18, -60, 60);
    state.heading = state.targetHeading;
    state.pitch = state.targetPitch;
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
    { id: "tgt_1", kind: "grunt",  codename: "近距標靶", name: "近距標靶", lat: p1.lat, lng: p1.lng, floor: state.floor, hp: 100, maxHp: 100, armor: 0,   maxArmor: 0,   riotActive: false, riotHp: 0, facing: normDeg(b + 180) },
    { id: "tgt_2", kind: "shield", codename: "舉盾標靶", name: "舉盾標靶", lat: p2.lat, lng: p2.lng, floor: state.floor, hp: 100, maxHp: 100, armor: 180, maxArmor: 180, riotActive: true,  riotHp: 180, facing: normDeg(b + 180) },
    { id: "tgt_3", kind: "sniper", codename: "遠距標靶", name: "遠距標靶", lat: p3.lat, lng: p3.lng, floor: state.floor, hp: 100, maxHp: 100, armor: 40,  maxArmor: 40,  riotActive: false, riotHp: 0, facing: normDeg(b + 180) },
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

// ── 玩家受傷處理（順序：防爆盾擋傷 → 穿戴式防彈衣減傷 → 扣 HP） ──
function applyPlayerDamage(rawDmg, attackerName = "敵方火力") {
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
      showToast("💥 防爆盾已破甲！需等 2 分鐘自動重置", 2200);
    }
  } else {
    playTone("hurt");
  }

  // 防彈衣減傷吸收
  if (state.vestHp > 0 && state.vestTier > 0) {
    const vMeta = VEST_TIERS[state.vestTier] || VEST_TIERS[1];
    const absorb = Math.min(state.vestHp, Math.round(dmg * vMeta.reduce));
    state.vestHp = Math.max(0, state.vestHp - absorb);
    dmg = Math.max(1, dmg - absorb);
    if (state.vestHp <= 0) {
      showToast("🦺 防彈衣耐久歸零！請至商店修復或更換", 2200);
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

// ── 2 主武＋1 副武快捷列、真實備彈換彈、開鏡與三段部位開火 ──
function getCurrentZoom() {
  if (state.rocketEquipped) return 1;
  const w = getCurrentWeapon();
  return w.scopes[state.scopeIdx % w.scopes.length] || 1;
}

function renderWeaponStrip() {
  const strip = $("weapon-strip");
  if (!strip) return;
  strip.innerHTML = "";
  const slotLabels = ["主1", "主2", "副武"];
  for (let idx = 0; idx < 3; idx++) {
    const w = getSlotWeapon(idx);
    const curMag = state.ammo[idx] ?? w.mag;
    const resAmmo = Number(state.ammoReserve[w.ammo] || 0);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "w-chip" + (!state.rocketEquipped && state.weaponIdx === idx ? " active" : "");
    btn.innerHTML = `<span class="wp-name">[${slotLabels[idx]}] ${escHtml(w.shortName || w.name)}</span><span class="wp-range">${curMag}/${resAmmo} · ${w.range}m</span>`;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (state.riotActive && idx !== 2) {
        showToast("🛡️ 舉盾狀態下僅能使用副武手槍", 1400);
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
    strip.appendChild(btn);
  }
}

function startReload() {
  const now = nowMs();
  if (state.rocketEquipped || state.reloadingUntil > now) return;
  const w = getCurrentWeapon();
  if ((state.ammo[state.weaponIdx] || 0) >= w.mag) return;
  const resAmmo = Number(state.ammoReserve[w.ammo] || 0);
  if (resAmmo <= 0) {
    playTone("empty");
    showToast(`🚫 缺少 ${w.ammo} 備彈！請至遊戲幣商店購買彈藥`, 1800);
    return;
  }
  const adrB = getActiveAdrenaline(state, now) === "adrB";
  const dur = Math.round(w.reloadMs * (adrB ? 0.7 : 1));
  state.reloadingUntil = now + dur;
  playTone("reload");
  advanceTutorialIf(1);
  updateHudDom();
}

function finishReload() {
  const w = getCurrentWeapon();
  const need = Math.max(0, w.mag - (state.ammo[state.weaponIdx] || 0));
  const avail = Math.max(0, Number(state.ammoReserve[w.ammo] || 0));
  const load = Math.min(need, avail);
  state.ammo[state.weaponIdx] = (state.ammo[state.weaponIdx] || 0) + load;
  state.ammoReserve[w.ammo] = avail - load;
  renderWeaponStrip();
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
    if (state.rockets <= 0) {
      showToast("🚀 火箭彈不足", 1600);
      state.rocketEquipped = false;
      $("rocket-wheel-panel")?.classList.add("hidden");
      renderWeaponStrip();
      updateHudDom();
      return;
    }
    state.rockets -= 1;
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
  state.ammo[state.weaponIdx] -= 1;
  playGunshot(w.modelId || w.id, w.silenced ? "suppressed" : null);
  triggerWeaponFireFx(w.modelId || w.id, w.silenced ? "suppressed" : getSoundStyle());
  advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = getCurrentZoom();
  const adrC = getActiveAdrenaline(state, now) === "adrC";
  const effSpread = (zoom > 1 ? state.spreadDeg * (w.modelId === "sniper" ? 0.08 : 0.38) : state.spreadDeg) * (adrC ? 0.7 : 1);
  const spreadPx = clamp(effSpread * (cw / (58 / zoom)), 6, Math.min(cw, ch) * 0.32);

  const ang = Math.random() * Math.PI * 2;
  const rad = Math.random() * spreadPx * 0.65;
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
    // 三段部位判定：上 22% 爆頭 / 中 42% 軀幹 / 下 36% 四肢（致殘）
    const relY = (hitY - (bestHit.sy - bestHit.h / 2)) / Math.max(1, bestHit.h);
    let zone = "torso";
    let zoneMult = 1.0;
    if (!bestHit.isVehicle) {
      if (relY <= 0.22) { zone = "head"; zoneMult = w.headMult || 2.0; }
      else if (relY >= 0.64) { zone = "limb"; zoneMult = w.limbMult || 0.75; }
    }
    const dmg = Math.max(1, Math.round(w.dmg * zoneMult));
    const zoneTag = zone === "head" ? "💥爆頭" : (zone === "limb" ? "🦵致殘" : "🎯軀幹");
    const zoneCol = zone === "head" ? "#facc15" : (zone === "limb" ? "#38bdf8" : "#2ef2b8");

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
      if (zone === "limb") mob.crippleUntil = now + 3500;
      let eff = dmg;
      if ((mob.armor || 0) > 0 && zone !== "head") {
        const armorDmg = Math.round(dmg * apBoost);
        const absorb = Math.min(mob.armor, Math.round(armorDmg * 0.65));
        mob.armor -= absorb;
        eff = Math.max(2, armorDmg - absorb);
        playTone("ricochet");
      } else {
        playTone(zone === "head" ? "headshot" : "hit");
      }
      mob.hp = Math.max(0, mob.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zoneCol, label: `${zoneTag} -${eff}`, endMs: now + 280,
      });
      if (mob.hp <= 0) { playTone("kill"); state.kills += 1; }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      if (tgt.riotActive && tgt.riotHp > 0 && zone !== "head") {
        const absorb = Math.min(tgt.riotHp, Math.round(dmg * apBoost));
        tgt.riotHp -= absorb;
        tgt.armor = tgt.riotHp;
        eff = Math.max(1, dmg - absorb);
        playTone("ricochet");
      } else {
        playTone(zone === "head" ? "headshot" : "hit");
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zoneCol, label: `${zoneTag} -${eff}`, endMs: now + 280,
      });
      if (tgt.hp <= 0) {
        playTone("kill");
        showToast(`🎯 擊倒 ${tgt.codename}（${zoneTag}）！2 秒後重置標靶`, 1400);
        setTimeout(() => {
          tgt.hp = 100;
          if (tgt.id === "tgt_2") { tgt.riotHp = 180; tgt.armor = 180; }
        }, 2000);
      }
    } else {
      playTone(zone === "head" ? "headshot" : "hit");
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: zone === "head" ? "#facc15" : "#ff4d5e",
        label: `${zoneTag} -${dmg}`, endMs: now + 280,
      });
      state.hitBatched += 1;
      sendPvpHitEvent(bestHit.raw.uid, dmg, zone === "head");
    }
  } else {
    state.tracers.push({
      x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
      color: "rgba(226,232,240,0.45)", label: "", endMs: now + 150,
    });
  }

  state.spreadDeg = clamp(state.spreadDeg + w.spread * 0.35, w.spread, w.spread * 2.8);
  if (!w.auto) state.firing = false;
  if (state.ammo[state.weaponIdx] === 0) startReload();
  renderWeaponStrip();
  updateHudDom();
}

function throwGrenade(type) {
  const now = nowMs();
  if (state.shieldOn || now < state.forcedShieldUntil) { showToast("🛡️ 保護裝置啟動中，無法投擲", 1400); return; }
  if (type === "flash") {
    if (state.flashes <= 0) { showToast("⚡ 閃光彈已用完", 1300); return; }
    if (!state.tutorial.active) state.flashes -= 1;
    advanceTutorialIf(3);
  } else {
    if (state.smokesLeft <= 0) { showToast("💨 煙霧彈已用完", 1300); return; }
    state.smokesLeft -= 1;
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
      if (distMeters(g.lat, g.lng, state.lat, state.lng) <= 12) state.flashBlindUntil = now + 2200;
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
      if (dmg > 0) { m.hp = Math.max(0, m.hp - dmg); if (m.hp <= 0) state.kills += 1; }
    });

    const selfD = distMeters(rk.lat, rk.lng, state.lat, state.lng);
    const selfDmg = calcRocketDamage(selfD, ROCKET_BLAST_M, 90, 35);
    if (selfDmg > 0) applyPlayerDamage(selfDmg, "火箭爆風");
  }

  state.smokes = state.smokes.filter((s) => now < s.endAt);
  state.explosions = state.explosions.filter((ex) => now < ex.endMs);
  state.tracers = state.tracers.filter((tr) => now < tr.endMs);
}

// ── 地區副本開戰、波次推進與結算 ──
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
    if (joinInfo.hasTeamSlot) { statusEl.classList.add("is-joinable"); statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）"; }
    else if (st.status === "cooldown") { statusEl.classList.add("is-cooldown"); statusEl.textContent = `狀態：冷卻中（剩 ${fmtDuration(st.cooldownLeftMs)}）`; }
    else if (st.status === "active") { statusEl.classList.add("is-active"); statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`; }
    else statusEl.textContent = "狀態：可立即挑戰";
  }

  if ($("dg-reward-box")) {
    $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b> · 🔩 合成材料與設計圖${reward.dropMax > 0 ? ` · 補給 ${reward.dropMin}~${reward.dropMax} 件` : ""}`;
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

    const matGain = dg.difficulty === "hell" ? 8 : (dg.difficulty === "hard" ? 5 : 3);
    const stoneGain = dg.difficulty === "hell" ? 3 : (dg.difficulty === "hard" ? 1 : 0);
    state.craftMats += matGain;
    state.techStones += stoneGain;
    state.uniBlueprints += 1;

    const drops = rw.dropMax > 0 ? rollRandomDropItems(rw.dropMin, rw.dropMax) : [];
    drops.forEach((d) => { state.inv[d.id] = (state.inv[d.id] || 0) + 1; });
    if (dg.site?.isAirdrop) removeActiveAirdrop();
    const stoneTxt = stoneGain > 0 ? `＋💎${stoneGain}` : "";
    playTone("loot");
    showToast(`🎉 通關「${dg.site.name}」！＋${rw.coins}幣 / 📜設計圖x1 / 🔩材料x${matGain} ${stoneTxt}`, 3400);
    renderSupplyStrip();
  }
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, {
    runId: dg.runId, failedPenalty,
  });

  if (state.hp <= 0) {
    state.hp = 100;
    state.riotHp = Math.max(state.riotHp, 100);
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
    const effDt = now < (mob.crippleUntil || 0) ? dt * 0.55 : dt;
    stepMobMovement(mob, picked.target, picked.dist, dg.site, now, effDt);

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
        applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`);
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) {
        bossCharging = true;
      } else if (now >= (mob.nextUltAt || 0) && picked.dist <= mob.range) {
        mob.chargeEndAt = now + 2200;
        bossCharging = true;
      }
    }

    if (!mob.chargeEndAt && now >= (mob.nextAttackAt || 0) && picked.dist <= mob.range) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      applyPlayerDamage(mob.dmg || 10, mob.name);
    }
  }

  $("boss-warn-banner")?.classList.toggle("hidden", !bossCharging);
}

// ── 獎勵廣告復活流程 ──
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

function revivePlayer(hp = 100, riotHp = RIOT_MAX_HP) {
  const now = nowMs();
  state.hp = hp;
  state.riotHp = riotHp;
  state.riotBrokenUntil = 0;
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
  showToast(`✨ 已重返戰場！（${hp} HP · 3 秒保護）`, 2200);
  updateHudDom();
  syncSelf(true);
}

// ── 75 槍軍械合成工坊 ＋ 7 大實體配件改裝插槽 ──
function craftWeapon(w) {
  if (!w) return;
  const specBp = Number(state.blueprints[w.id] || 0);
  const hasBp = specBp >= w.craftBp || state.uniBlueprints >= w.craftBp;
  if (!hasBp) {
    showToast(`📜 缺少「${w.shortName}設計圖」或通用設計圖（通關副本／開箱獲得）`, 2200);
    return;
  }
  if (state.craftMats < w.craftMats) {
    showToast(`🔩 軍規合成材料不足（需 ${w.craftMats}，現有 ${state.craftMats}）`, 2000);
    return;
  }
  if (state.techStones < w.craftStone) {
    showToast(`💎 技術祕石不足（需 ${w.craftStone}，現有 ${state.techStones}）`, 2000);
    return;
  }

  if (specBp >= w.craftBp) state.blueprints[w.id] = specBp - w.craftBp;
  else state.uniBlueprints -= w.craftBp;

  state.craftMats -= w.craftMats;
  state.techStones -= w.craftStone;

  if (!state.ownedWeapons.includes(w.id)) state.ownedWeapons.push(w.id);
  const targetSlot = w.slotType === "sidearm" ? 2 : 0;
  equipWeaponToSlot(w.id, targetSlot);
  playTone("loot");
  showToast(`🔧 合成成功！已打造並裝備【${w.name}】！`, 2200);
}

function equipWeaponToSlot(weaponId, slotIdx) {
  const w = getEffectiveWeapon(weaponId);
  if (!w) return;
  if (slotIdx === 2 && w.slotType !== "sidearm") {
    showToast("副武插槽僅限裝備手槍", 1500);
    return;
  }
  if (slotIdx !== 2 && w.slotType === "sidearm") {
    showToast("手槍請裝備至副武插槽", 1500);
    return;
  }
  state.loadoutIds[slotIdx] = w.id;
  state.ammo[slotIdx] = w.mag;
  state.weaponIdx = slotIdx;
  state.scopeIdx = 0;
  state.reloadingUntil = 0;
  state.spreadDeg = w.spread;
  playTone("reload");
  renderWeaponStrip();
  renderArmoryModal();
  updateHudDom();
  syncSelf(true);
}

function renderWeaponModPanel(container, baseW) {
  const effW = getEffectiveWeapon(baseW.id);
  const eqMap = state.weaponAttachments[baseW.id] || {};
  const allAtts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];

  const box = document.createElement("div");
  box.className = "stats-box";
  box.style.borderColor = "rgba(56, 189, 248, 0.75)";
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <b>⚙️ 改裝插槽：${escHtml(baseW.name)}</b>
      <button type="button" class="btn-mini js-close-mod">返回清單</button>
    </div>
    <div class="muted" style="margin-bottom:8px;">
      實戰數值：傷 <b>${effW.dmg}</b> · 彈匣 <b>${effW.mag}</b> · 換彈 <b>${(effW.reloadMs / 1000).toFixed(2)}s</b> · 散佈 <b>${effW.spread}°</b> · 射程 <b>${effW.range}m</b> · 重 <b>${effW.weight}kg</b>${effW.silenced ? " · 🔇消音" : ""}
    </div>`;
  box.querySelector(".js-close-mod")?.addEventListener("click", () => {
    moddingWeaponId = null;
    renderArmoryModal();
  });

  (baseW.attachSlots || []).forEach((slot) => {
    const curAttId = eqMap[slot] || "";
    const candidates = allAtts.filter((a) => a.slot === slot);
    const row = document.createElement("div");
    row.className = "shop-item";
    row.style.marginBottom = "6px";

    const optsHtml = `<option value="">— 未安裝 —</option>` + candidates.map((a) => {
      const owned = state.ownedAttachments.includes(a.id);
      const priceCoins = Math.max(40, Math.round((a.priceCR || 600) / 10));
      const tag = owned ? "（已擁有）" : `（${priceCoins} 幣解鎖）`;
      return `<option value="${a.id}" ${curAttId === a.id ? "selected" : ""}>T${a.tier} ${escHtml(a.name?.zh || a.id)} ${tag}</option>`;
    }).join("");

    row.innerHTML = `
      <div class="shop-item-info">
        <b>🔩 ${ATT_SLOT_NAMES[slot] || slot}</b>
      </div>
      <select class="mini-select js-att-sel" data-slot="${slot}">${optsHtml}</select>`;

    row.querySelector(".js-att-sel")?.addEventListener("change", (e) => {
      const pickedId = e.target.value;
      if (!state.weaponAttachments[baseW.id]) state.weaponAttachments[baseW.id] = {};
      if (!pickedId) {
        delete state.weaponAttachments[baseW.id][slot];
        playTone("reload");
        renderArmoryModal();
        renderWeaponStrip();
        syncSelf(true);
        return;
      }
      const att = allAtts.find((a) => a.id === pickedId);
      if (!att) return;
      if (!state.ownedAttachments.includes(att.id)) {
        const priceCoins = Math.max(40, Math.round((att.priceCR || 600) / 10));
        if (state.coins < priceCoins) {
          showToast(`🪙 遊戲幣不足（購買此配件需 ${priceCoins} 幣）`, 1800);
          renderArmoryModal();
          return;
        }
        state.coins -= priceCoins;
        state.ownedAttachments.push(att.id);
        showToast(`✅ 已購買並安裝【${att.name?.zh || att.id}】`, 1600);
      }
      state.weaponAttachments[baseW.id][slot] = att.id;
      const newEff = getEffectiveWeapon(baseW.id);
      const lIdx = state.loadoutIds.indexOf(baseW.id);
      if (lIdx >= 0) state.ammo[lIdx] = Math.min(state.ammo[lIdx], newEff.mag);
      playTone("reload");
      renderArmoryModal();
      renderWeaponStrip();
      updateHudDom();
      syncSelf(true);
    });
    box.appendChild(row);
  });

  container.appendChild(box);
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

  if (moddingWeaponId && WEAPON_MAP.has(moddingWeaponId)) {
    renderWeaponModPanel(list, WEAPON_MAP.get(moddingWeaponId));
    return;
  }

  const resBar = document.createElement("div");
  resBar.className = "stats-box";
  resBar.style.margin = "0 0 8px 0";
  resBar.innerHTML = `
    <div><b>🔧 75 槍合成工坊（2 主武＋1 副武）</b> · 已擁有 <b>${state.ownedWeapons.length}/${WEAPON_CATALOG.length}</b> 把</div>
    <div>📜 通用設計圖：<b>${state.uniBlueprints}</b> · 🔩 軍規材料：<b>${state.craftMats}</b> · 💎 技術祕石：<b>${state.techStones}</b></div>`;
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

  filtered.forEach((baseW) => {
    const w = getEffectiveWeapon(baseW.id);
    const owned = state.ownedWeapons.includes(w.id);
    const slotIdx = state.loadoutIds.indexOf(w.id);
    const tc = TIER_COLORS[w.tier] || TIER_COLORS[1];
    const specBp = Number(state.blueprints[w.id] || 0);
    const canCraft = (specBp >= w.craftBp || state.uniBlueprints >= w.craftBp)
      && state.craftMats >= w.craftMats
      && state.techStones >= w.craftStone;

    const modCount = Object.keys(state.weaponAttachments[w.id] || {}).length;
    const recipeText = `合成需求：📜設計圖x${w.craftBp}${specBp > 0 ? `(專屬:${specBp})` : ""} · 🔩材料x${w.craftMats}${w.craftStone > 0 ? ` · 💎祕石x${w.craftStone}` : ""}`;

    let actionHtml = "";
    if (!owned) {
      actionHtml = `<button type="button" class="btn-mini ${canCraft ? "gold" : ""} js-craft-w">🔧 合成</button>`;
    } else if (w.slotType === "sidearm") {
      actionHtml = `
        <button type="button" class="btn-mini js-mod-w">⚙️ 改裝(${modCount})</button>
        ${slotIdx === 2 ? `<button type="button" class="btn-mini accent" disabled>副武中</button>` : `<button type="button" class="btn-mini accent js-eq-2">裝副武</button>`}`;
    } else {
      actionHtml = `
        <button type="button" class="btn-mini js-mod-w">⚙️(${modCount})</button>
        <button type="button" class="btn-mini ${slotIdx === 0 ? "accent" : ""} js-eq-0">${slotIdx === 0 ? "✓主1" : "主1"}</button>
        <button type="button" class="btn-mini ${slotIdx === 1 ? "accent" : ""} js-eq-1">${slotIdx === 1 ? "✓主2" : "主2"}</button>`;
    }

    const card = document.createElement("div");
    card.className = "armory-card";
    if (slotIdx >= 0) card.style.borderColor = "rgba(56, 189, 248, 0.78)";

    card.innerHTML = `
      <div>
        <b style="color:${tc.color};">[${tc.label}] ${escHtml(w.name)}</b> <span class="muted">${w.ammo}</span>
        <div class="muted">傷 ${w.dmg} (爆頭x${w.headMult}) · 射速 ${w.rpm} · 彈匣 ${w.mag} · ${w.range}m</div>
        ${owned ? "" : `<div class="muted" style="color:${canCraft ? "#fde68a" : "#94a3b8"};">${recipeText}</div>`}
      </div>
      <div class="armory-actions">
        <button type="button" class="btn-mini js-test-snd">🔊</button>
        ${actionHtml}
      </div>`;

    card.querySelector(".js-test-snd")?.addEventListener("click", () => playGunshot(w.modelId || w.id));
    card.querySelector(".js-craft-w")?.addEventListener("click", () => craftWeapon(baseW));
    card.querySelector(".js-mod-w")?.addEventListener("click", () => { moddingWeaponId = w.id; renderArmoryModal(); });
    card.querySelector(".js-eq-0")?.addEventListener("click", () => equipWeaponToSlot(w.id, 0));
    card.querySelector(".js-eq-1")?.addEventListener("click", () => equipWeaponToSlot(w.id, 1));
    card.querySelector(".js-eq-2")?.addEventListener("click", () => equipWeaponToSlot(w.id, 2));
    list.appendChild(card);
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
    closeTacMap();
    openDungeonSiteModal(site);
  }, nowMs()));
}

// ── 雲端同步 ──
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
      vestTier: state.vestTier,
      vestHp: Math.round(state.vestHp),
      kills: state.kills,
      deaths: state.deaths,
      points: state.points,
      coins: state.coins,
      starterClaimed: state.starterClaimed,
      rockets: state.rockets,
      revives: state.revives,
      inv: state.inv,
      daily: state.daily || null,
      bagTier: state.bagTier,
      maxBagWeight: state.maxBagWeight,
      lootBag: state.lootBag.slice(0, 50),
      ownedWeapons: state.ownedWeapons,
      loadoutIds: state.loadoutIds,
      ownedAttachments: state.ownedAttachments,
      weaponAttachments: state.weaponAttachments,
      ammoReserve: state.ammoReserve,
      blueprints: state.blueprints,
      uniBlueprints: state.uniBlueprints,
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

async function sendPvpHitEvent(targetUid, dmg, isHeadshot) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid) return;
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      dmg, headshot: Boolean(isHeadshot), ts: nowMs(),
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
        applyPlayerDamage(ev.dmg || 15, ev.fromName || "敵方特勤");
      });
    }, () => {});
  } catch (_) {}
}

// ── HUD DOM 狀態更新 ──
function updateHudDom() {
  const now = nowMs();
  if ($("player-name")) $("player-name").textContent = state.codename;
  if ($("stat-kills")) $("stat-kills").textContent = String(state.kills);
  if ($("stat-deaths")) $("stat-deaths").textContent = String(state.deaths);
  if ($("stat-pts")) $("stat-pts").textContent = String(state.points);
  if ($("hp-num")) $("hp-num").textContent = state.vestTier > 0 ? `${Math.round(state.hp)}·甲${Math.round(state.vestHp)}` : String(Math.round(state.hp));
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, 100)}%`;
  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;
  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;

  const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
  const riotPill = $("riot-pill");
  if (riotPill) {
    riotPill.classList.toggle("broken", broken);
    riotPill.textContent = broken ? `💥 破甲 ${fmtMMSS(state.riotBrokenUntil - now)}` : `🛡️ ${Math.round(state.riotHp)}/${RIOT_MAX_HP}`;
  }
  $("btn-riot")?.classList.toggle("active", state.riotActive);
  $("btn-flash") && ($("btn-flash").textContent = `⚡ 閃光 ${state.flashes}`);
  $("btn-smoke") && ($("btn-smoke").textContent = `💨 煙霧 ${state.smokesLeft}`);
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
    btnRocket.textContent = `🚀 火箭 ${state.rockets}`;
  }
  const btnFire = $("btn-fire");
  if (btnFire) {
    btnFire.classList.toggle("rocket-mode", state.rocketEquipped);
    if ($("fire-title")) $("fire-title").textContent = state.rocketEquipped ? "LAUNCH" : "FIRE";
    if ($("fire-sub")) $("fire-sub").textContent = state.rocketEquipped ? `${state.rocketDist}m` : (getCurrentWeapon().auto ? "長按連發" : "單發點擊");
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
  if ($("set-ac-status")) $("set-ac-status").textContent = ac.locked ? "行車鎖槍中" : "正常（同裝置 1h 鎖定＋專屬代號啟用）";
  if ($("set-ac-clock")) $("set-ac-clock").textContent = `${state.clockOffsetMs >= 0 ? "+" : ""}${state.clockOffsetMs} ms`;
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.syncSkipped);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.hitBatched);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google 綁定" : "遊客"}${state.isDevChen ? " · Chen Dev" : ""})`;

  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
}

// ── 進入戰場與登出 ──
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

  $("dev-chen-panel")?.classList.toggle("hidden", !state.isDevChen);
  if (state.isDevChen) {
    showToast(`🛠️ 歡迎開發者 Chen！已載入 v9.1（3D傾斜羅盤 / 75槍改裝 / 2主1副 / 防彈衣）`, 3200);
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

  if (!isKicked) await syncSelf(true);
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

// ── 主渲染與邏輯迴圈 (60 FPS) ──
function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;

  const dt = Math.min(0.1, lastFrameMs ? (ts - lastFrameMs) / 1000 : 0.016);
  lastFrameMs = ts;
  const now = nowMs();

  // 3D 羅盤平滑低通濾波（防止手部微震造成目標左右跳動）
  if (state.hasSensorHeading) {
    const smooth = Math.min(1, dt * 12);
    state.heading = lerpAngle(state.heading, state.targetHeading, smooth);
    state.pitch = state.pitch + (state.targetPitch - state.pitch) * smooth;
  }

  if (state.reloadingUntil > 0 && now >= state.reloadingUntil) {
    state.reloadingUntil = 0;
    finishReload();
  }

  if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
    state.riotHp = RIOT_MAX_HP;
    showToast("🛡️ 防爆盾耐久已自動重置 (300/300)", 1800);
  }

  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) {
    state.forcedShieldUntil = 0;
  }

  const w = getCurrentWeapon();
  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 5.2);
  const bagSum = getLootBagSummary(state);
  const totalWt = bagSum.totalWeight + calcCarriedEquipWeight();
  const totalPct = Math.round((totalWt / Math.max(1, bagSum.maxWeight)) * 100);
  const hpSway = state.hp < 35 ? 1.45 : 1.0;
  const wtSway = totalPct >= 100 ? 1.6 : (totalPct >= 75 ? 1.28 : 1.0);
  const sedMult = now < (state.sedativeUntil || 0) ? 0.5 : 1.0;
  state.swayMult = Number((hpSway * wtSway * sedMult).toFixed(2));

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

// ── 事件綁定與啟動 ──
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

  on("btn-armory", "click", () => { moddingWeaponId = null; renderArmoryModal(); openModal("modal-armory"); });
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

  // 防爆盾（長壓自動切換至副武手槍：slot 2）
  const riotBtn = $("btn-riot");
  const startRiot = (e) => {
    e.preventDefault();
    const now = nowMs();
    if (now < state.riotBrokenUntil || state.riotHp <= 0) {
      showToast(`💥 防爆盾已破甲（剩 ${fmtMMSS(state.riotBrokenUntil - now)}）`, 1500);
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
    if (state.rockets <= 0) { showToast("🚀 目前沒有火箭彈（副本或空投取得）", 1500); return; }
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
    state.hp = Math.min(100, state.hp + MEDKIT_HEAL);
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
    revivePlayer(100, RIOT_MAX_HP);
  };
  on("btn-use-revive", "click", useReviveTicket);
  on("btn-dg-spec-revive", "click", useReviveTicket);
  on("btn-dg-wipe-revive", "click", useReviveTicket);
  on("btn-ad-revive", "click", startAdRevive);
  on("btn-dg-spec-ad", "click", startAdRevive);
  on("btn-dg-wipe-ad", "click", startAdRevive);
  on("btn-ad-skip", "click", cancelAdRevive);
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  // 積分商店 3 大商品：立即復活卷(100分) / 技術祕石(30分) / 防彈盾牌套件(50分)
  on("btn-buy-revive", "click", () => {
    if (state.points < 100) { showToast("🏆 積分不足（需要 100 分）", 1400); return; }
    state.points -= 100; state.revives += 1;
    playTone("hit"); showToast("🎟️ 已購買立即復活卷 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });
  on("btn-buy-stone", "click", () => {
    if (state.points < 30) { showToast("🏆 積分不足（需要 30 分）", 1400); return; }
    state.points -= 30; state.techStones += 1;
    playTone("loot"); showToast(`💎 已兌換技術祕石 x1（現有 ${state.techStones}）`, 1600);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });
  on("btn-buy-shield-kit", "click", () => {
    if (state.points < 50) { showToast("🏆 積分不足（需要 50 分）", 1400); return; }
    state.points -= 50;
    state.riotHp = RIOT_MAX_HP;
    state.riotBrokenUntil = 0;
    state.inv.plate = (state.inv.plate || 0) + 2;
    playTone("loot");
    showToast("🛡️ 已換裝全新防彈盾牌（300/300 滿值＋附贈抗彈板 x2）！", 2000);
    renderShopModal(); renderSupplyStrip(); updateHudDom(); syncSelf(true);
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

  on("btn-dev-spawn-npc", "click", () => {
    const role = $("dev-npc-select")?.value || "merchant";
    spawnNPCByRole(role, state.lat, state.lng, state.heading);
    closeAllModals();
  });
  on("btn-dev-spawn-apc", "click", () => {
    spawnArmoredVehicle("apc", state.lat, state.lng, state.heading, 24);
    closeAllModals();
  });
  on("btn-dev-spawn-tank", "click", () => {
    spawnArmoredVehicle("tank", state.lat, state.lng, state.heading, 28);
    closeAllModals();
  });
  on("btn-dev-spawn-crate", "click", () => {
    const p = offsetLatLng(state.lat, state.lng, 5, state.heading);
    spawnLootCrate(p.lat, p.lng, 5, "Chen 測試珍品箱");
    showToast("📦 已於前方 5m 放置 T5 珍品戰利品箱", 1800);
    closeAllModals();
  });
  on("btn-dev-grant-res", "click", () => {
    state.coins += 3000;
    state.points += 300;
    state.rockets += 5;
    state.inv.med += 5;
    state.inv.plate += 5;
    state.inv.adrA += 3;
    state.inv.dungeonKey += 2;
    state.inv.hellKey += 2;
    state.uniBlueprints += 20;
    state.craftMats += 150;
    state.techStones += 40;
    Object.keys(state.ammoReserve).forEach((k) => { state.ammoReserve[k] += 120; });
    playTone("loot");
    showToast("💰 已發放 Chen 測試物資（含全口徑彈藥 / 設計圖 / 材料 / 祕石 / 積分）！", 2600);
    renderWeaponStrip();
    renderSupplyStrip();
    updateHudDom();
    syncSelf(true);
  });
  on("btn-dev-clear-v9", "click", () => {
    clearV9Scene();
    showToast("🧹 已清除場上所有 V9.0 裝甲車、NPC 與戰利品箱", 1800);
    updateHudDom();
  });

  const selSnd = $("sel-sound-style");
  if (selSnd) {
    selSnd.value = getSoundStyle();
    selSnd.addEventListener("change", (e) => { setSoundStyle(e.target.value); playGunshot(getCurrentWeapon().modelId || getCurrentWeapon().id); });
  }
  on("btn-open-sound-test", "click", () => { moddingWeaponId = null; renderArmoryModal(); openModal("modal-armory"); });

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

// ── 啟動初始化 ──
async function boot() {
  initShopUi({
    getState: () => state,
    now: nowMs,
    RIOT_MAX_HP,
    VEST_TIERS,
    calcCarriedEquipWeight,
    fmtMMSS,
    playTone,
    showToast,
    openModal,
    updateHudDom,
    renderWeaponStrip,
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
