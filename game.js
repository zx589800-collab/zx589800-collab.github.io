// ==========================================================
// GLOBAL AR HUNT v10.5.2 - 主戰場核心控制器 (game.js 總串接覆蓋版 - 上半部)
// 1. 方案一 DEM 隱藏高程快取：戶外自動查詢地表高程並鎖定 1F，樓層控制僅於室內空間作戰模式解鎖
// 2. 室內雙模式（通用人形 vs. 自拍穿著特徵）：純本機抽取 HSV 直方圖（不上傳照片）、強制 AI 人形驗證與撞衫提醒
// 3. VR 雙眼 SBS 透視＋藍牙手把／雙分離 Joy-Con＋頭手分離甩槍擴圈＋多目標／多副本／NPC 任務搖桿選擇器
// 4. 機械瞄準系統（ar/br/smg/lmg/shotgun/pistol 無倍鏡時啟用；狙擊/射手/火箭/榴彈維持原版）＋60 秒遭遇戰＋擊殺嘲諷
// ==========================================================
import {
  $, on, generateSessionId, clamp, normDeg, diffDeg, distMeters, bearingDeg,
  offsetLatLng, calcRocketDamage, fmtMMSS, fmtDuration, cardinal, escHtml,
} from "./utils.js?v=9.0";
import {
  unlockAudio, playGunshot, playTone, playReloadStage, isBuiltInSuppressedWeapon,
} from "./audio.js?v=10.0";
import {
  readPartyInputs, buildPartyKey, validatePartyJoin, applyPartyInviteFromUrl,
  isAllyPlayer, getOnlineAllies, initPartyUi, renderPartyModal, updatePartyHud,
} from "./party.js?v=9.0";
import {
  initTacMap, openTacMap, closeTacMap, isTacMapOpen, showMapAlert, setDungeonMarkers, updateTacMap,
} from "./map.js?v=10.5";
import {
  EXTRACTION_ENTRANCE_OPEN_M, AIRDROP_LOOT_M, INTERACT_RANGE_EXTRACT_M, DUNGEON_MODES,
  SKIRMISH_DAILY_MAX, startSkirmishRun, isSkirmishActive,
  initDungeon, getDungeonStats, getTestSiteVariant, setTestSiteVariant, setTestSiteEnabled,
  clearTestSiteCooldown, refreshNearbyParkSites, spawnAirdropNow, removeActiveAirdrop,
  stepAirdropSpawner, getAllDungeonSites, getSiteById, getNextRotationMs, getSiteVariant,
  getRequiredKeyMeta, getSiteStatus, canJoinActiveSlot, tryClaimSiteSlot,
  releaseSiteSlot, attachDungeonSlotListener, detachDungeonSlotListener,
  buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs, rescaleMobsForTeamCount,
  recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  rollRandomDropItems, getModeReward, grantRandomCraftParts, grantExtractionMobKillDrop,
  spawnArmoredVehicle, damageArmoredVehicle, stepV9Scene, openLootCrate,
  clearV9Scene, getV9SceneEntities, getDistanceToLargeParkBoundary,
  getExtractionCycleInfo, getActiveExtractionPoint,
  isNpcSafeModeActive, hasActiveTestVehicle, clearTestVehicles,
  getActiveMissionTracker, abandonActiveMission,
} from "./dungeon.js?v=10.0";
import {
  MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, AD_REVIVE_DAILY_MAX,
  RIOT_BROKEN_RESET_MS, createDefaultInv, createDefaultQuickSupplies, normalizeQuickSupplies,
  createDefaultCd, normalizeInv, ensureDailyReset,
  getActiveAdrenaline, getLootBagSummary, claimStarterCoins,
  initShopUi, openShopModal, renderShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
  useSupplyItem, attachExchangeListeners, detachExchangeListeners,
} from "./shop.js?v=9.0";
import {
  RADAR_RANGE_M, calcPitchThrowDist, getLauncherRangeMeta, calcPitchLauncherDist,
  getCrosshairCenter, calcEffectiveSpreadDeg, getProjectedTargets, drawRadar, renderArFrame,
  compareClothingSig,
} from "./renderer.js?v=10.0";
import {
  setVrRenderOptions,
} from "./scene3d.js?v=10.0";
import {
  initGamepad, stepGamepad, getGamepadStatus, resetSplitAim, triggerGamepadRumble,
} from "./gamepad.js?v=10.5.1";
import {
  getWeaponMuzzlePos, triggerWeaponFireFx,
} from "./weapons_fx.js?v=10.0";
import {
  APPEARANCE_OPTIONS, DEFAULT_APPEARANCE,
} from "./sprites.js?v=10.0";
import {
  initTutorial, clearTutorialHighlight, startTutorial, finishTutorial, advanceTutorialIf,
} from "./tutorial.js?v=9.0";
import {
  initBagUi, openBagModal, renderBagView, setActiveBagCat, ensureQuickSupplies, ensureApparelState,
} from "./bag_ui.js?v=10.5";
import {
  initArmoryUi, renderArmoryModal,
} from "./armory_ui.js?v=10.5";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC1QRkAQxLVimw_xJfeUcgqZRzXiN45xIg",
  authDomain: "ar-ggo.firebaseapp.com",
  projectId: "ar-ggo",
  storageBucket: "ar-ggo.firebasestorage.app",
  messagingSenderId: "706225586807",
  appId: "1:706225586807:web:af7f6e44acd6e60a8afc72",
};

const ACTIVE_WINDOW_MS = 180 * 1000;
const CLOCK_SKEW_GRACE_MS = 10 * 60 * 1000;
const FORCE_PROTECT_MS = 5000;
const HP_REGEN_DELAY_MS = 5000;
const HP_REGEN_PER_SEC = 3;
const MEDKIT_PICKUP_M = 8;
const MEDKIT_HEAL = 40;
const MAX_HP = 100;
const PVP_GUN_DMG_MULT = 0.45;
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
const PUMP_SHELL_RELOAD_MS = 480;
const GL_SHELL_RELOAD_MS = 620;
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
const COVER_DETECT_KEY = "ar_cover_detect_v1";
const HAPTIC_KEY = "ar_haptic_v1";
const ORIENTATION_MODE_KEY = "ar_orientation_mode_v1";
const LANG_KEY = "ar_lang_v1";
const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";
const GUEST_UID_KEY = "ar_guest_uid_v1";
const VR_IPD_KEY = "ar_vr_ipd_v1";
const AIM_SPLIT_KEY = "ar_aim_split_v1";
const AIM_STICK_KEY = "ar_aim_stick_v1";
const AIM_SENS_KEY = "ar_aim_sens_v1";
const GP_VIB_KEY = "ar_gp_vib_v1";
const INDOOR_MATCH_KEY = "ar_indoor_match_v1";
const KILL_TAUNT_KEY = "ar_kill_taunt_v1";

// ── v10.5 內建 10 款 PvP 擊殺嘲諷貼圖 ──
const KILL_TAUNT_STICKERS = [
  { id: "cool",    icon: "😎", label: "太輕鬆了" },
  { id: "skull",   icon: "💀", label: "晚安瑪卡巴卡" },
  { id: "target",  icon: "🎯", label: "眉心正中" },
  { id: "clown",   icon: "🤡", label: "小丑竟是你" },
  { id: "salute",  icon: "🫡", label: "感謝送頭" },
  { id: "fire",    icon: "🔥", label: "火力碾壓" },
  { id: "ghost",   icon: "👻", label: "背後有人" },
  { id: "bomb",    icon: "💣", label: "藝術即爆炸" },
  { id: "chicken", icon: "🐔", label: "大吉大利" },
  { id: "tea",     icon: "☕", label: "喝杯茶冷靜" },
];

function loadSavedKillTaunt() {
  try {
    const raw = localStorage.getItem(KILL_TAUNT_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.stickerId) {
        return {
          stickerId: String(p.stickerId),
          text: String(p.text || "").trim().slice(0, 16) || "太輕鬆了",
        };
      }
    }
  } catch (_) {}
  return { stickerId: "cool", text: "太輕鬆了" };
}

function getTauntStickerMeta(id) {
  return KILL_TAUNT_STICKERS.find((s) => s.id === id) || KILL_TAUNT_STICKERS[0];
}

const I18N = {
  zh: {
    brandSub: "全球實境戰術獵殺",
    brandMeta: "VR 雙眼透視 · 手把頭手分離 · 室內 CQB 辨人 · 60 秒遭遇戰",
    lblCodename: "輸入作戰代號 (CODENAME)",
    lblParty: "👥 組隊入隊（選填 · 留空單人）",
    btnGuest: "快速部署至全球戰場（遊客登入）",
    btnGoogle: "G 使用 Google 帳號同步戰績",
  },
  en: {
    brandSub: "Global Tactical AR/VR Hunt",
    brandMeta: "VR Passthrough · Split-Aim Gamepad · Indoor CQB · 60s Skirmish",
    lblCodename: "OPERATOR CODENAME",
    lblParty: "👥 SQUAD (OPTIONAL · BLANK FOR SOLO)",
    btnGuest: "QUICK DEPLOY (GUEST)",
    btnGoogle: "G SIGN IN WITH GOOGLE",
  },
  ja: {
    brandSub: "グローバルAR/VRタクティカル戦場",
    brandMeta: "VR両眼透視 · ゲームパッド分離照準 · 室内CQB · 60秒遭遇戦",
    lblCodename: "コードネームを入力",
    lblParty: "👥 スクワッド参加（任意・空欄でソロ）",
    btnGuest: "クイック出撃（ゲスト）",
    btnGoogle: "G Googleアカウントで同期",
  },
};

const HEAVY_CATS = new Set(["lmg", "sniper", "launcher"]);
const MAG_SHOTGUN_IDS = new Set(["SG05", "SG06", "SG07", "SG08", "SG11"]);
const isHeavyWeapon = (w) => Boolean(w && HEAVY_CATS.has(w.cat));
const isLauncherWeapon = (w) => Boolean(w && (w.cat === "launcher" || w.ammo === "40mm"));
const isPumpShotgun = (w) => Boolean(
  w && (w.reloadType === "pump" || (w.cat === "shotgun" && !w.auto && !MAG_SHOTGUN_IDS.has(String(w.id).toUpperCase())))
);
const isShellByShellWeapon = (w) => Boolean(
  w && (isPumpShotgun(w) || w.reloadType === "revolver_gl" || w.reloadType === "pump_gl")
);

// ── v10.5 機械瞄準資格判斷（排除狙擊、射手、火箭筒、40mm 榴彈與已裝高倍鏡槍械） ──
function canUseIronSight(w) {
  if (!w || state.rocketEquipped || state.heldThrowable || state.riotActive) return false;
  if (w.cat === "sniper" || w.cat === "dmr" || w.cat === "launcher" || isLauncherWeapon(w)) return false;
  return !Array.isArray(w.scopes) || w.scopes.length <= 1;
}

const HELMET_TIERS = {
  1: { tier: 1, name: "T1 戰術頭盔", maxHp: 60,  reduce: 0.40 },
  2: { tier: 2, name: "T2 裝甲頭盔", maxHp: 100, reduce: 0.55 },
  3: { tier: 3, name: "T3 特勤防爆盔", maxHp: 150, reduce: 0.70 },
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

const DEFAULT_WEAPONS = [
  { id: "A01", cat: "ar",     tier: 1, name: "M4A1 卡賓槍",  shortName: "M4A1",  slot: 0, modelId: "rifle",  range: 420, dmg: 38, rpm: 780, mag: 30, reloadMs: 2200, reloadType: "mag", spread: 1.9, recoil: 1.25, headMult: 2.1, limbMult: 0.75, auto: true,  scopes: [1], ammo: "556", weight: 3.1, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"] },
  { id: "S01", cat: "smg",    tier: 1, name: "MP5A3 衝鋒槍", shortName: "MP5A3", slot: 1, modelId: "smg",    range: 180, dmg: 29, rpm: 800, mag: 30, reloadMs: 2100, reloadType: "mag", spread: 2.8, recoil: 1.25, headMult: 2.0, limbMult: 0.75, auto: true,  scopes: [1], ammo: "9mm", weight: 2.6, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser"] },
  { id: "P01", cat: "pistol", tier: 1, name: "M9A3 貝瑞塔",  shortName: "M9A3",  slot: 2, modelId: "pistol", range: 90,  dmg: 28, rpm: 380, mag: 15, reloadMs: 1500, reloadType: "mag", spread: 2.4, recoil: 1.15, headMult: 2.0, limbMult: 0.75, auto: false, scopes: [1], ammo: "9mm", weight: 0.95, attachSlots: ["optic", "muzzle", "mag", "laser"] },
];

const AUTO_OVERRIDE_IDS = new Set(["P07", "P17", "SG07", "SG08", "SG11"]);
const GL_ID_SET = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);

function buildWeaponCatalog() {
  const rawList = Array.isArray(window.WEAPONS_DATA) ? window.WEAPONS_DATA : [];
  if (rawList.length === 0) return DEFAULT_WEAPONS.slice();
  return rawList.map((r) => {
    const meta = CAT_META[r.cat] || CAT_META.ar;
    const idStr = String(r.id);
    const upId = idStr.toUpperCase();
    const isGl = r.ammo === "40mm" || GL_ID_SET.has(upId) || upId.startsWith("GL");
    const fullName = typeof r.name === "object" ? (r.name.zh || r.name.en || idStr) : String(r.name || idStr);
    const shortName = fullName.split(" ")[0].slice(0, 6);
    const tier = clamp(Number(r.tier || 1), 1, 5);
    const spreadScale = (r.cat === "ar" || r.cat === "br")
      ? 1.25 : ((r.cat === "sniper" || r.cat === "dmr") ? 1.40 : (r.cat === "shotgun" ? 1.55 : 1.75));
    const baseSpread = Number((Number(r.spread ?? 1.5) * spreadScale).toFixed(2));
    const ammoType = r.cat === "launcher" ? (isGl ? "40mm" : "rocket") : (r.ammo || "556");
    const range = Number(r.range) || (r.cat === "launcher" ? (isGl ? 120 : 300) : meta.range);
    return {
      id: idStr, cat: r.cat || "ar", tier, name: fullName, shortName,
      slot: meta.slot, modelId: isGl ? "gl" : meta.modelId, range,
      dmg: Number(r.dmg || 30), rpm: Number(r.rpm || 450), mag: Math.max(1, Number(r.mag || 30)),
      reloadMs: clamp(Math.round(Number(r.reload || 2.0) * 1000), 800, 5600),
      reloadType: r.reloadType || "mag",
      spread: baseSpread, recoil: Number((Number(r.recoil ?? 1.1) * 1.20).toFixed(2)),
      headMult: Number(r.headMult || 2.0), limbMult: Number(r.limbMult || 0.75),
      auto: AUTO_OVERRIDE_IDS.has(idStr) ? true : meta.auto, scopes: meta.scopes.slice(),
      ammo: ammoType, weight: Number(r.weight || 2.5),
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
  if (cat === "launcher" || (cat === "pistol" && baseW.ammo === "40mm")) {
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
  if (cat === "lmg" && slotKey === "optic" && zoom > 2) return false;
  if (cat === "sniper") {
    if (slotKey === "bolt" || slotKey === "action" || aname.includes("槍機") || aid.includes("bolt")) return false;
    if (slotKey === "mag" && (aid.includes("drum") || aname.includes("彈鼓") || Number(att.mods?.magMult || 1) >= 1.6)) return false;
  }
  return true;
}

function sanitizeForFirestore(val, depth = 0) {
  if (depth > 8) return null;
  if (val === undefined || val === null) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "boolean" || typeof val === "string") return val;
  if (Array.isArray(val)) {
    return val.filter((v) => v !== undefined).map((v) => sanitizeForFirestore(v, depth + 1));
  }
  if (typeof val === "object") {
    const out = {};
    Object.keys(val).forEach((k) => {
      const v = val[k];
      if (v !== undefined && typeof v !== "function") {
        out[k] = sanitizeForFirestore(v, depth + 1);
      }
    });
    return out;
  }
  return null;
}

let acLedger = null;
let acLoadingCloud = false;
let pendingCqbInvite = false;

const state = {
  uid: "", sessionId: generateSessionId(), isGoogle: false, codename: "獵鷹-01", boundCodename: "",
  isDevChen: false, devTestMode: false, devGodMode: false, devBackupSnapshot: null,
  inGame: false, loginTs: 0, lang: localStorage.getItem(LANG_KEY) || "zh",
  orientationMode: localStorage.getItem(ORIENTATION_MODE_KEY) || "auto",

  lat: 23.9739, lng: 121.6015, accuracy: 15, hasGps: false,
  groundElev: null,
  heading: 0, pitch: 0, smoothHeading: null, smoothPitch: null,
  compassOffset: Number(localStorage.getItem(COMPASS_OFFSET_KEY) || 0) || 0,
  pendingCompassNudge: 0,
  sensorSrc: "待機中", floor: 1, lastSyncErr: "",

  // v10.5.2 VR 雙眼透視＋藍牙手把與頭手分離瞄準
  vrMode: false,
  vrIpdMm: clamp(Number(localStorage.getItem(VR_IPD_KEY) || 64) || 64, 52, 76),
  gamepadConnected: false,
  aimSplitEnabled: localStorage.getItem(AIM_SPLIT_KEY) === "1",
  aimStickSide: localStorage.getItem(AIM_STICK_KEY) === "left" ? "left" : "right",
  aimSplitSens: clamp(Number(localStorage.getItem(AIM_SENS_KEY) || 1.0) || 1.0, 0.5, 2.0),
  gamepadVibrate: localStorage.getItem(GP_VIB_KEY) !== "0",
  aimOffsetX: 0,
  aimOffsetY: 0,
  splitAimSpreadDeg: 0,

  // v10.5 室內雙模式與穿著特徵
  indoorMatchMode: localStorage.getItem(INDOOR_MATCH_KEY) === "clothing" ? "clothing" : "generic",
  clothingSig: null,

  // v10.5 PvP 擊殺嘲諷貼圖與文字
  killTaunt: loadSavedKillTaunt(),
  lastKillerTaunt: null,

  speedKmh: 0, moveState: "idle", accelMoveUntil: 0, accelRunUntil: 0,
  vehicleShieldOn: false, acViolations: 0, movingUntil: 0, moveSpreadMult: 1,
  lastGpsLat: null, lastGpsLng: null, lastGpsMs: 0,
  gpsDropped: 0, syncSkipped: 0, hitBatched: 0, clockOffsetMs: 0, mockChecked: false,

  hp: MAX_HP, armorHp: MAX_ARMOR_HP, maxArmorHp: MAX_ARMOR_HP,
  lastDamagedAt: 0, hpRegenActive: false,
  helmetTier: 0, helmetHp: 0, helmetMaxHp: 0, hasRiotShield: false, crippledUntil: 0,
  kills: 0, deaths: 0, points: 0, coins: 0, starterClaimed: false, starterMigratedV92: true,
  rockets: 1, revives: 0, lotteryTicketMonth: "",

  quickThrowables: { flash: 2, smoke: 2, frag: 2 },
  quickSupplies: createDefaultQuickSupplies(),
  shieldOn: false, forcedShieldUntil: 0, shieldLockUntil: 0, deadUntil: 0,
  coverSystemEnabled: localStorage.getItem(COVER_DETECT_KEY) !== "0",
  hapticEnabled: localStorage.getItem(HAPTIC_KEY) !== "0",
  inCover: false, peeking: false, peekUntil: 0,

  leftHand: localStorage.getItem(LEFT_HAND_KEY) === "1",
  swapRadials: localStorage.getItem(SWAP_RADIALS_KEY) === "1",
  swayMult: 1, sedativeUntil: 0, apAmmoUntil: 0,
  appearance: { ...DEFAULT_APPEARANCE },
  ownedApparel: [], equippedApparel: {},
  stash: [], stashCombatLockUntil: 0,

  ownedWeapons: STARTER_LOADOUT_IDS.slice(), loadoutIds: STARTER_LOADOUT_IDS.slice(),
  equippedMods: {}, ownedMods: [],
  ammoReserve: { "9mm": 120, "556": 180, "762": 60, "12g": 36, "338": 20, "40mm": 6 },
  blueprints: {}, uniBlueprints: 0, tierBlueprints: { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 },
  brokenBlueprints: 0, parts: { t1: 0, t2: 0, t3: 0, t4: 0 }, craftParts: {}, craftMats: 0, techStones: 0,
  weaponIdx: 0, ammo: STARTER_LOADOUT_IDS.map((id) => (WEAPON_MAP.get(id)?.mag || 30)),
  reloadingUntil: 0, reloadStartAt: 0, reloadTotalMs: 1500,
  pumpReloadActive: false, pumpNextShellAt: 0, pumpShellIntervalMs: PUMP_SHELL_RELOAD_MS,
  equipUntil: 0, equipMs: 600, actionFx: null, scopeIdx: 0, ironSightActive: false, spreadDeg: 1.9,
  firing: false, lastShotMs: 0, lastFireAt: 0, fireSeq: 0,
  riotActive: false, riotHp: RIOT_MAX_HP, riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 0, rocketEquipped: false, rocketDist: 52,
  launcherPreviewDist: 52, launcherLockedName: "",
  heldThrowable: null, lastThrowableType: "flash", throwPreviewDist: 17, throwLockedName: "",
  fragEquipped: false, fragDist: 15,

  raidFoundWeapons: [], raidFoundMods: [], preRaidLoadoutIds: null, preDungeonVitals: null,
  testSnapshot: null, testVehicleSnapshot: null, testRoadSnapshot: null,

  inv: createDefaultInv(), itemCdUntil: createDefaultCd(), activeBuff: null, supplyOpen: false,
  daily: null, bagTier: 1, maxBagWeight: 35, lootBag: [],
  partyCode: "", partyPass: "", partyKey: "", partyJoinedAt: 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,

  enemies: new Map(), targetsEnabled: false, targets: [], medkits: [], smokes: [],
  flyingGrenades: [], flyingRockets: [], explosions: [], tracers: [],
  flashBlindUntil: 0, hurtUntil: 0,
  aiMode: "off", aiEnabled: false, aiBoxes: [], aiCrowdWarn: false,
  inDungeon: false, dungeon: null, dungeonEnemies: [],
  tutorial: { active: false, step: 0, highlightedEl: null },
};

let db = null, auth = null, fb = null;
let unsubPlayers = null, unsubSelfSession = null, unsubHitEvents = null;
let handledHitIds = new Set(), cameraStream = null, coverSampleCanvas = null, coverSampleCtx = null;
let lastCoverSampleMs = 0, coverAmbientMean = null, coverDarkStreak = 0;
let lastFrameMs = 0, lastSyncMs = 0, lastSiteRefreshMs = 0, lastEnemyPruneMs = 0;
let selectedDungeonSite = null, adTimerId = null, adState = null;
let aiModel = null, aiLoading = false, aiDetectBusy = false, lastAiDetectMs = 0, lastAiResultMs = 0;

// ── 方案一：背景隱藏等高線 (DEM) 查詢與 100m 網格快取 ──
const demCache = new Map();
let lastDemFetchMs = 0;
let demFetchBusy = false;

async function refreshGroundElevation(lat, lng, force = false) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (demCache.has(key)) {
    state.groundElev = demCache.get(key);
    return;
  }
  const now = nowMs();
  if (!force && (demFetchBusy || now - lastDemFetchMs < 25000)) return;
  demFetchBusy = true;
  lastDemFetchMs = now;
  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}`;
    const res = await fetch(url, { mode: "cors" });
    if (res.ok) {
      const data = await res.json();
      const elev = Array.isArray(data?.elevation) ? Number(data.elevation[0]) : Number(data?.elevation);
      if (Number.isFinite(elev)) {
        const rounded = Number(elev.toFixed(1));
        demCache.set(key, rounded);
        if (demCache.size > 80) {
          const oldest = demCache.keys().next().value;
          if (oldest) demCache.delete(oldest);
        }
        state.groundElev = rounded;
      }
    }
  } catch (_) {} finally {
    demFetchBusy = false;
  }
}

// ── v10.5 本機穿著特徵 HSV 色彩直方圖抽取（約 0.2KB，絕不上傳照片） ──
let clothSampleCanvas = null;
let clothSampleCtx = null;

function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max <= 1e-5 ? 0 : d / max;
  return { h, s, v: max };
}

function classifyHsvBin(h, s, v) {
  if (v < 0.22) return 0;
  if (s < 0.18) return v > 0.72 ? 2 : 1;
  if (h < 15 || h >= 342) return v < 0.55 ? 11 : 3;
  if (h < 38) return v < 0.52 ? 11 : 4;
  if (h < 68) return 5;
  if (h < 155) return 6;
  if (h < 195) return 7;
  if (h < 258) return 8;
  if (h < 308) return 9;
  return 10;
}

const BIN_NAMES_ZH = ["黑", "灰", "白", "紅", "橘", "黃", "綠", "青", "藍", "紫", "粉", "棕"];

function extractClothingSigFromVideo(video, normBox) {
  if (!video || !normBox || !video.videoWidth || !video.videoHeight) return null;
  if (!clothSampleCanvas) {
    clothSampleCanvas = document.createElement("canvas");
    clothSampleCanvas.width = 48;
    clothSampleCanvas.height = 64;
    clothSampleCtx = clothSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!clothSampleCtx) return null;

  const vw = video.videoWidth, vh = video.videoHeight;
  const sx = clamp(Math.floor(normBox.x * vw), 0, vw - 2);
  const sy = clamp(Math.floor(normBox.y * vh), 0, vh - 2);
  const sw = clamp(Math.floor(normBox.w * vw), 2, vw - sx);
  const sh = clamp(Math.floor(normBox.h * vh), 2, vh - sy);

  try {
    clothSampleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, 48, 64);
    const data = clothSampleCtx.getImageData(0, 0, 48, 64).data;
    const upperBins = new Array(12).fill(0);
    const lowerBins = new Array(12).fill(0);
    let uTotal = 0, lTotal = 0;

    for (let y = 12; y < 58; y++) {
      const isUpper = y >= 12 && y <= 34;
      const isLower = y >= 36 && y <= 57;
      if (!isUpper && !isLower) continue;
      for (let x = 12; x < 36; x++) {
        const idx = (y * 48 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        const bin = classifyHsvBin(h, s, v);
        if (isUpper) { upperBins[bin] += 1; uTotal += 1; }
        else { lowerBins[bin] += 1; lTotal += 1; }
      }
    }
    if (uTotal < 20) return null;

    const uNorm = upperBins.map((c) => Number((c / uTotal).toFixed(3)));
    const lNorm = lTotal >= 20 ? lowerBins.map((c) => Number((c / lTotal).toFixed(3))) : [];
    const topU = uNorm.indexOf(Math.max(...uNorm));
    const topL = lNorm.length ? lNorm.indexOf(Math.max(...lNorm)) : -1;
    const summary = topL >= 0 ? `👕${BIN_NAMES_ZH[topU]} 👖${BIN_NAMES_ZH[topL]}` : `👕${BIN_NAMES_ZH[topU]}`;

    return { u: uNorm, l: lNorm, summary, updatedAt: nowMs() };
  } catch (_) {
    return null;
  }
}

async function captureSelfClothingFeature() {
  const now = nowMs();
  if (state.inDungeon) {
    showToast("🚫 副本／突圍進行中禁止修改穿著特徵", 2000);
    return;
  }
  if (now < (state.shieldLockUntil || 0)) {
    showToast(`🔒 戰鬥鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止重拍穿著特徵`, 2200);
    return;
  }
  const video = $("cam-video");
  const statusEl = $("cloth-scan-status");
  if (!video || video.readyState < 2 || !video.videoWidth) {
    if (statusEl) statusEl.textContent = "⚠️ 相機尚未就緒，請確認鏡頭權限";
    return;
  }

  if (!aiModel) {
    if (statusEl) statusEl.textContent = "⏳ 正在載入 AI 人形驗證模型…";
    const ok = await setAiVisionMode("indoor");
    if (!ok || !aiModel) {
      if (statusEl) statusEl.textContent = "⚠️ AI 模型載入失敗，無法進行人形驗證";
      return;
    }
  }

  if (statusEl) statusEl.textContent = "🔍 AI 人形驗證中…";
  try {
    const preds = await aiModel.detect(video, 5, 0.45);
    const persons = (preds || []).filter((p) => p.class === "person");
    if (persons.length === 0) {
      if (statusEl) statusEl.textContent = "❌ 畫面未偵測到清晰人形（禁止拍白牆／空景），請重新對準本人";
      playTone("empty");
      return;
    }

    persons.sort((a, b) => (b.bbox[2] * b.bbox[3]) - (a.bbox[2] * a.bbox[3]));
    const best = persons[0];
    const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
    const normBox = {
      x: best.bbox[0] / vw, y: best.bbox[1] / vh,
      w: best.bbox[2] / vw, h: best.bbox[3] / vh,
    };

    const sig = extractClothingSigFromVideo(video, normBox);
    if (!sig) {
      if (statusEl) statusEl.textContent = "❌ 特徵擷取失敗，請調整光線與距離再試";
      return;
    }

    const prevCanvas = $("cloth-scan-canvas");
    if (prevCanvas) {
      const pCtx = prevCanvas.getContext("2d");
      if (pCtx) {
        pCtx.clearRect(0, 0, prevCanvas.width, prevCanvas.height);
        pCtx.drawImage(video, best.bbox[0], best.bbox[1], best.bbox[2], best.bbox[3], 0, 0, prevCanvas.width, prevCanvas.height);
      }
    }

    let clashName = "";
    state.enemies.forEach((e) => {
      if (!e || !e.clothingSig || clashName) return;
      const d = distMeters(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng);
      if (d <= 45 && compareClothingSig(sig, e.clothingSig) >= 0.78) {
        clashName = e.codename || "其他玩家";
      }
    });

    state.clothingSig = sig;
    if ($("cloth-scan-swatches")) {
      $("cloth-scan-swatches").innerHTML = `<span class="cloth-swatch-chip">✅ 已建檔：${escHtml(sig.summary)}</span>`;
    }
    if ($("clothing-self-summary")) $("clothing-self-summary").textContent = `已建檔：${sig.summary}`;
    if (statusEl) {
      statusEl.textContent = clashName
        ? `⚠️ 建檔成功 (${sig.summary})，但與「${clashName}」穿著高度相似（撞衫提醒）！`
        : `✅ 驗證通過！已儲存本人特徵 (${sig.summary})，純數字同步不傳照片`;
    }
    playTone("loot");
    showToast(`👕 本人穿著特徵已建檔：${sig.summary}`, 2200);
    syncSelf(true);
  } catch (_) {
    if (statusEl) statusEl.textContent = "⚠️ 驗證發生異常，請再試一次";
  }
}

// ── v10.5 VR 雙眼透視切換 ──
async function setVrMode(enabled, userTriggered = false) {
  const onFlag = Boolean(enabled);
  state.vrMode = onFlag;
  document.body.classList.toggle("vr-mode", onFlag);
  $("btn-vr-exit")?.classList.toggle("hidden", !onFlag);
  if ($("chk-vr-mode")) $("chk-vr-mode").checked = onFlag;
  setVrRenderOptions({ enabled: onFlag, ipdMm: state.vrIpdMm });

  if (onFlag) {
    closeAllModals();
    closeTacMap();
    if (userTriggered) {
      const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
      if (reqFs && !document.fullscreenElement) {
        try { await reqFs.call(document.documentElement); } catch (_) {}
      }
      try { await screen.orientation?.lock?.("landscape"); } catch (_) {}
      showToast("🥽 VR 雙眼透視模式已啟動（請將手機橫放進 VR 眼鏡，按手把 Start 或右上角退出）", 3000);
    }
  } else if (userTriggered) {
    try { screen.orientation?.unlock?.(); } catch (_) {}
    showToast("📱 已退出 VR 雙眼透視模式", 1600);
  }
  updateHudDom();
}

// ── v10.5 擊殺嘲諷設定與倒地彈窗渲染 ──
function renderTauntSettingsUi() {
  const grid = $("taunt-sticker-grid");
  const inp = $("input-taunt-text");
  if (inp && inp !== document.activeElement) inp.value = state.killTaunt?.text || "太輕鬆了";
  if (!grid) return;
  const curId = state.killTaunt?.stickerId || "cool";
  grid.innerHTML = KILL_TAUNT_STICKERS.map((s) => `
    <button type="button" class="taunt-sticker-btn ${s.id === curId ? "active" : ""}" data-sticker-id="${s.id}" data-default-txt="${escHtml(s.label)}">
      ${s.icon}<span>${escHtml(s.label.slice(0, 4))}</span>
    </button>`).join("");
}

function showDeathTauntCard(tauntInfo) {
  const card = $("death-taunt-card");
  if (!card) return;
  if (!tauntInfo) {
    card.classList.add("hidden");
    return;
  }
  const stMeta = getTauntStickerMeta(tauntInfo.stickerId);
  if ($("death-taunt-sticker")) $("death-taunt-sticker").textContent = stMeta.icon;
  if ($("death-taunt-killer")) {
    $("death-taunt-killer").textContent = `${tauntInfo.killerName || "敵方特勤"}${tauntInfo.weaponName ? ` · ${tauntInfo.weaponName}` : ""}`;
  }
  if ($("death-taunt-text")) {
    $("death-taunt-text").textContent = String(tauntInfo.text || stMeta.label).slice(0, 16);
  }
  card.classList.remove("hidden");
}

const nowMs = () => Date.now() + state.clockOffsetMs;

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

function isSameIndoorCqbPlane(otherInIndoor) {
  return (state.aiMode === "indoor") === Boolean(otherInIndoor);
}

function triggerHaptic(type) {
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

function getScreenOrientationAngle() {
  if (typeof screen?.orientation?.angle === "number") return screen.orientation.angle;
  if (typeof window.orientation === "number") return window.orientation;
  return 0;
}

async function applyOrientationMode(mode, userTriggered = false) {
  const valid = ["auto", "portrait", "landscape"].includes(mode) ? mode : "auto";
  state.orientationMode = valid;
  try { localStorage.setItem(ORIENTATION_MODE_KEY, valid); } catch (_) {}
  if ($("sel-orientation-mode")) $("sel-orientation-mode").value = valid;

  if (valid === "auto") {
    try { screen.orientation?.unlock?.(); } catch (_) {}
    if (userTriggered) showToast("📱 畫面方向：自動旋轉（手機直拿／橫拿皆可）", 1800);
    return;
  }

  if (userTriggered && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    try {
      await document.documentElement.requestFullscreen();
      if ($("chk-fullscreen")) $("chk-fullscreen").checked = true;
    } catch (_) {}
  }

  if (screen.orientation?.lock) {
    try {
      await screen.orientation.lock(valid);
      if (userTriggered) showToast(valid === "landscape" ? "📱 已鎖定為橫向模式" : "📱 已鎖定為直向模式", 1800);
      return;
    } catch (_) {}
  }
  if (userTriggered) {
    showToast(`📱 瀏覽器未開放強制鎖定，請直接${valid === "landscape" ? "橫拿" : "直拿"}手機即可自動切換排版`, 2600);
  }
}

function clearReloadState() {
  state.reloadingUntil = 0;
  state.reloadStartAt = 0;
  state.pumpReloadActive = false;
  state.pumpNextShellAt = 0;
}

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
  clearReloadState();
  state.scopeIdx = 0;
  state.ironSightActive = false;
  state.firing = false;
}

function triggerSupplyAction(itemId) {
  const now = nowMs();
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

function createVitalsSnapshot() {
  return {
    hp: state.hp, armorHp: state.armorHp, maxArmorHp: state.maxArmorHp,
    helmetTier: state.helmetTier, helmetHp: state.helmetHp, helmetMaxHp: state.helmetMaxHp,
    riotHp: state.riotHp, riotBrokenUntil: state.riotBrokenUntil,
    ammo: state.ammo.slice(), ammoReserve: { ...state.ammoReserve },
    rockets: state.rockets, inv: { ...state.inv },
    quickThrowables: { ...state.quickThrowables },
    quickSupplies: { ...ensureQuickSupplies(state) },
  };
}

function applyVitalsSnapshot(snap) {
  if (!snap) return;
  state.hp = snap.hp; state.armorHp = snap.armorHp; state.maxArmorHp = snap.maxArmorHp || MAX_ARMOR_HP;
  state.helmetTier = snap.helmetTier; state.helmetHp = snap.helmetHp; state.helmetMaxHp = snap.helmetMaxHp;
  state.riotHp = snap.riotHp; state.riotBrokenUntil = snap.riotBrokenUntil;
  state.ammo = snap.ammo.slice(); state.ammoReserve = { ...snap.ammoReserve };
  state.rockets = snap.rockets; state.inv = { ...snap.inv };
  state.quickThrowables = { ...snap.quickThrowables };
  if (snap.quickSupplies) state.quickSupplies = { ...snap.quickSupplies };
}

function restoreTestVehicleSession(won = false) {
  clearTestVehicles();
  if (state.testVehicleSnapshot) { applyVitalsSnapshot(state.testVehicleSnapshot); state.testVehicleSnapshot = null; }
  else { state.hp = MAX_HP; state.armorHp = state.maxArmorHp || MAX_ARMOR_HP; }
  state.deadUntil = 0; state.firing = false; state.riotActive = false; state.ironSightActive = false;
  state.lastDamagedAt = 0; state.hpRegenActive = false;
  $("death-overlay")?.classList.add("hidden");
  playTone("loot");
  showToast(won ? "🧪 測試載具已擊毀：血甲、護盾、彈藥與消耗品已 100% 回復！" : "🧪 測試載具演練結束（陣亡）：已立即復活並回復測試前所有狀態！", 2800);
  updateHudDom(); syncSelf(true);
}

function captureTestRoadSnapshot() {
  if (!state.testRoadSnapshot) {
    state.testRoadSnapshot = {
      ...createVitalsSnapshot(),
      coins: state.coins, points: state.points, kills: state.kills, deaths: state.deaths,
    };
  }
}

function restoreTestRoadSnapshot(completed = true) {
  const s = state.testRoadSnapshot;
  if (s) {
    applyVitalsSnapshot(s);
    state.coins = s.coins; state.points = s.points; state.kills = s.kills; state.deaths = s.deaths;
    state.testRoadSnapshot = null;
  }
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + FORCE_PROTECT_MS);
  state.lastDamagedAt = 0; state.hpRegenActive = false;
  playTone("loot");
  showToast(
    completed
      ? "🧪 測試道路委託完成：已移除測試 NPC 並 100% 回復彈藥、道具與血甲（附 5 秒保護）！"
      : "🧪 測試道路委託已結束：已移除測試 NPC 並回復所有測試前狀態！",
    2800
  );
  updateHudDom(); syncSelf(true);
}

const isWeaponOwned = (id) => state.devTestMode || state.ownedWeapons.includes(id) || state.raidFoundWeapons.includes(id);
const isModOwned = (id) => state.devTestMode || state.ownedMods.includes(id) || state.raidFoundMods.includes(id);

function ensureCraftPartsObj() {
  if (!state.craftParts || typeof state.craftParts !== "object") state.craftParts = {};
  (Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : []).forEach((pt) => {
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
    if (oldVal > 0) { cp[mapFirst[k]] = (cp[mapFirst[k]] || 0) + oldVal; state.parts[k] = 0; }
  });
}

function ensureTierBlueprints() {
  if (!state.tierBlueprints || typeof state.tierBlueprints !== "object") state.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => { state.tierBlueprints[k] = Math.max(0, Math.floor(Number(state.tierBlueprints[k] || 0))); });
  return state.tierBlueprints;
}

function getWeaponCraftRecipe(w) {
  return window.ItemDB?.getWeaponPartRecipe
    ? window.ItemDB.getWeaponPartRecipe(w.tier || 1, isHeavyWeapon(w), w.id)
    : [{ partId: "p1_screw", count: 2 }];
}

function getAttachmentCraftRecipe(tier, attId = "") {
  return window.ItemDB?.getAttachmentPartRecipe
    ? window.ItemDB.getAttachmentPartRecipe(tier || 1, attId)
    : [{ partId: "p1_steel", count: 1 }];
}

function getCraftPartName(partId) {
  const pt = window.ItemDB?.getCraftPart?.(partId);
  return pt ? `${pt.icon}[T${pt.tier}]${pt.name?.zh || partId}` : partId;
}

function findAvailableBlueprint(w) {
  const tb = ensureTierBlueprints();
  const tierKey = `t${clamp(w.tier || 1, 1, 5)}`;
  if (Number(state.blueprints?.[w.id] || 0) >= 1) return { ok: true, kind: "specific", label: "專屬設計圖", bonusRate: 0 };
  if ((tb[tierKey] || 0) >= 1) return { ok: true, kind: "tier", key: tierKey, label: `T${w.tier}藍圖`, bonusRate: 0 };
  if (Number(state.uniBlueprints || 0) >= 1) return { ok: true, kind: "uni", label: "通用藍圖", bonusRate: 0 };
  if ((tb.t5 || 0) >= 1) return { ok: true, kind: "t5", key: "t5", label: "T5珍品藍圖", bonusRate: 15 };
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
  const curCoins = Number(state.coins || 0), curPts = Number(state.points || 0);
  const curStones = Number(state.techStones || 0), curRevives = Number(state.revives || 0);
  const curPartsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const curInvSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);

  const badNum = !Number.isFinite(curCoins) || !Number.isFinite(curPts) || curCoins < 0 || curPts < 0;
  if (badNum || curCoins - acLedger.coins > 12000 || curPts - acLedger.points > 400 || curStones - acLedger.techStones > 15
      || curRevives - acLedger.revives > 10 || curPartsSum - acLedger.partsSum > 45 || curInvSum - acLedger.invSum > 45) {
    state.coins = acLedger.coins; state.points = acLedger.points;
    state.techStones = acLedger.techStones; state.revives = acLedger.revives;
    state.craftParts = { ...acLedger.craftPartsCopy }; state.inv = { ...acLedger.invCopy };
    recordAntiCheatViolation("偵測異常數值覆寫，已強制回滾");
    return;
  }
  captureAcLedger();
}

function makeIntegritySig() {
  const raw = `${state.uid}|${Math.floor(state.coins)}|${Math.floor(state.points)}|${Math.floor(state.techStones)}|${state.ownedWeapons.length}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src; s.async = true; s.onload = () => resolve(); s.onerror = () => reject(new Error("腳本載入失敗"));
    document.head.appendChild(s);
  });
}

function syncAiModeUi() {
  const chkIndoor = $("chk-ai");
  const chkOutdoor = $("chk-outdoor-ai");
  const statusEl = $("ai-status");
  const indoorPanel = $("indoor-cqb-panel");
  const selMatch = $("sel-indoor-match-mode");
  const scanRow = $("clothing-scan-row");
  const summaryEl = $("clothing-self-summary");
  const isIndoor = state.aiMode === "indoor";

  if (chkIndoor) chkIndoor.checked = isIndoor;
  if (chkOutdoor) chkOutdoor.checked = state.aiMode === "outdoor";
  indoorPanel?.classList.toggle("hidden", !isIndoor);
  if (selMatch) selMatch.value = state.indoorMatchMode || "generic";
  scanRow?.classList.toggle("hidden", !(isIndoor && state.indoorMatchMode === "clothing"));
  if (summaryEl) {
    summaryEl.textContent = state.clothingSig?.summary ? `已建檔：${state.clothingSig.summary}` : "尚未建檔";
  }

  $("floor-ctrl-wrap")?.classList.toggle("hidden", !isIndoor);
  if (!isIndoor && state.floor !== 1) state.floor = 1;

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = "狀態：正在下載純本機人形辨識模型（首次約 5~10 秒）…";
    } else if (isIndoor) {
      statusEl.textContent = state.indoorMatchMode === "clothing"
        ? "狀態：🏠 室內穿著特徵模式（<60% 自動過濾路人＋解鎖樓層 +-＋室內外隔離）"
        : "狀態：🏠 室內通用人形模式（免拍照＋防穿牆＋解鎖樓層 +-＋室內外隔離）";
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = "狀態：🌲 戶外 AI 貼合運行中（5~45m 3D 模型自動貼合＋隱藏 DEM 高程）";
    } else {
      statusEl.textContent = "狀態：已關閉（室內模式才開放樓層 +-；戶外自動套用隱藏 DEM 高程）";
    }
  }
}

async function setAiVisionMode(targetMode) {
  const mode = (targetMode === "indoor" || targetMode === "outdoor") ? targetMode : "off";
  const now = nowMs();

  if (mode === "indoor" && state.inDungeon) {
    syncAiModeUi();
    showToast("🚫 副本與突圍進行中禁止開啟室內空間作戰模式", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換室內空間作戰模式`, 2200);
    return false;
  }

  if (mode === "off") {
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiCrowdWarn = false;
    state.floor = 1;
    syncAiModeUi();
    syncSelf(true);
    return true;
  }

  if (mode === "indoor" && state.coverSystemEnabled) {
    state.coverSystemEnabled = false;
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    try { localStorage.setItem(COVER_DETECT_KEY, "0"); } catch (_) {}
    if ($("chk-cover-detect")) $("chk-cover-detect").checked = false;
  }

  if (aiModel) {
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    syncAiModeUi();
    syncSelf(true);
    showToast(
      mode === "indoor"
        ? "🏠 室內空間作戰已啟動（已解鎖樓層 +- 與雙模式辨人）"
        : "🌲 戶外 AI 真人模型貼合已啟動（5~45m 自動貼合 3D 角色）",
      2200
    );
    return true;
  }

  if (aiLoading) return false;
  aiLoading = true;
  syncAiModeUi();
  try {
    if (!window.tf) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    if (!window.cocoSsd) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    aiLoading = false;
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    syncAiModeUi();
    syncSelf(true);
    showToast(
      mode === "indoor"
        ? "🏠 室內空間作戰已啟動（已解鎖樓層 +- 與雙模式辨人）"
        : "🌲 戶外 AI 真人模型貼合已啟動（5~45m 自動貼合 3D 角色）",
      2200
    );
    return true;
  } catch (_) {
    aiLoading = false;
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.floor = 1;
    syncAiModeUi();
    syncSelf(true);
    showToast("⚠️ 人形 AI 模型載入失敗，請檢查網路連線", 2200);
    return false;
  }
}

function stepPersonAiDetection(now) {
  if (!state.aiEnabled || !aiModel || state.inDungeon || aiDetectBusy) {
    if (!state.aiEnabled) { state.aiBoxes = []; state.aiCrowdWarn = false; }
    return;
  }
  const isIndoor = state.aiMode === "indoor";
  const wantClothingSig = isIndoor && state.indoorMatchMode === "clothing";
  const detectInterval = isIndoor ? 160 : 220;
  if (now - lastAiDetectMs < detectInterval) return;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) return;
  lastAiDetectMs = now;
  aiDetectBusy = true;

  const minScore = isIndoor ? 0.36 : 0.44;
  aiModel.detect(video, 6, minScore)
    .then((preds) => {
      const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
      const doneNow = nowMs();
      const dtAi = lastAiResultMs > 0 ? clamp((doneNow - lastAiResultMs) / 1000, 0.12, 1.0) : 0.25;
      lastAiResultMs = doneNow;

      const prevBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
      const usedPrev = new Set();
      const nextBoxes = [];

      (preds || []).forEach((p) => {
        if (p.class !== "person") return;
        const x = p.bbox[0] / vw, y = p.bbox[1] / vh, w = p.bbox[2] / vw, h = p.bbox[3] / vh;
        const cx = x + w * 0.5, cy = y + h * 0.5;
        let bestIdx = -1, bestD = 0.22;
        for (let i = 0; i < prevBoxes.length; i++) {
          if (usedPrev.has(i)) continue;
          const d = Math.hypot(cx - prevBoxes[i].cx, cy - prevBoxes[i].cy);
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        let speed = 0;
        if (bestIdx >= 0) {
          usedPrev.add(bestIdx);
          speed = Math.hypot(cx - prevBoxes[bestIdx].cx, cy - prevBoxes[bestIdx].cy) / dtAi;
        }
        const boxObj = { x, y, w, h, cx, cy, speed, score: p.score || 0.5, seenAt: doneNow };
        if (wantClothingSig) {
          boxObj.clothingSig = extractClothingSigFromVideo(video, boxObj);
        }
        nextBoxes.push(boxObj);
      });

      if (isIndoor && nextBoxes.length === 0 && prevBoxes.length > 0) {
        state.aiBoxes = prevBoxes.filter((b) => doneNow - (b.seenAt || 0) <= 450);
      } else {
        state.aiBoxes = nextBoxes;
      }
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
  let dmgMult = 1, spreadMult = 1, recoilMult = 1, reloadMult = 1, magMult = 1, rangeMult = 1, extraZoom = 1, extraWeight = 0;

  Object.keys(modsMap).forEach((slotKey) => {
    const attId = modsMap[slotKey];
    if (!attId) return;
    const att = list.find((a) => a.id === attId);
    if (!att || !att.mods || !isAttachmentAllowedForWeapon(base, slotKey, att)) return;
    extraWeight += Number(att.weight || 0);
    if (att.mods.dmgMult) dmgMult *= att.mods.dmgMult;
    if (att.mods.spreadMult) spreadMult *= att.mods.spreadMult;
    if (att.mods.recoilMult) recoilMult *= att.mods.recoilMult;
    if (att.mods.reloadMult) reloadMult *= att.mods.reloadMult;
    if (att.mods.magMult) magMult *= att.mods.magMult;
    if (att.mods.rangeMult) rangeMult *= att.mods.rangeMult;
    if (att.mods.zoom && att.mods.zoom > extraZoom) extraZoom = att.mods.zoom;
  });

  const maxZoomAllowed = base.cat === "pistol" || base.cat === "shotgun" ? 1 : (base.cat === "lmg" ? 2 : 8);
  const clampedZoom = Math.min(extraZoom, maxZoomAllowed);
  const scopes = clampedZoom > 1 ? Array.from(new Set([1, clampedZoom, ...base.scopes])).sort((a, b) => a - b) : base.scopes.slice();
  return {
    ...base,
    dmg: Math.round(base.dmg * dmgMult), mag: Math.max(1, Math.round(base.mag * magMult)),
    reloadMs: clamp(Math.round(base.reloadMs * reloadMult), 650, 5600),
    spread: Number((base.spread * spreadMult).toFixed(2)), recoil: Number((base.recoil * recoilMult).toFixed(2)),
    range: Math.round(base.range * rangeMult), weight: Number(Math.max(0.5, base.weight + extraWeight).toFixed(2)), scopes,
  };
}

const getSlotWeapon = (slotIdx) => state.loadoutIds[slotIdx] ? getComputedWeaponStats(state.loadoutIds[slotIdx]) : null;
const getCurrentWeapon = () => getSlotWeapon(state.weaponIdx) || (state.weaponIdx = 0, getSlotWeapon(0) || DEFAULT_WEAPONS[0]);

function makeCodenameDocId(name) {
  const norm = String(name || "").trim().toLowerCase();
  return norm ? encodeURIComponent(norm).replace(/\./g, "%2E").slice(0, 80) : "";
}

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

function isAnyModalOpen() {
  const bd = $("modal-backdrop");
  const npcBox = $("npc-dialog-box");
  return Boolean(
    (bd && !bd.classList.contains("hidden"))
    || (npcBox && !npcBox.classList.contains("hidden"))
    || isTacMapOpen()
  );
}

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
    try {
      db = fsMod.initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    } catch (_) {
      db = fsMod.getFirestore(app);
    }
    fb = { ...authMod, ...fsMod };
    if (pill) { pill.classList.remove("err"); pill.classList.add("ok"); }
    if (pillText) pillText.textContent = "GLOBAL SERVER v10.5.2 3D · CLOUD ONLINE";
    if (errBox && !readDeviceLoginLock()) errBox.classList.add("hidden");
    if (state.mockChecked && $("btn-google-login")) $("btn-google-login").disabled = false;
    return true;
  } catch (err) {
    if (pill) pill.classList.add("err");
    if (pillText) pillText.textContent = "CLOUD CONNECT FAILED · LOCAL FALLBACK";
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
    if (d.killTaunt && typeof d.killTaunt === "object" && d.killTaunt.stickerId) {
      state.killTaunt = {
        stickerId: String(d.killTaunt.stickerId),
        text: String(d.killTaunt.text || "太輕鬆了").slice(0, 16),
      };
      try { localStorage.setItem(KILL_TAUNT_KEY, JSON.stringify(state.killTaunt)); } catch (_) {}
    }
    if (d.clothingSig && typeof d.clothingSig === "object" && Array.isArray(d.clothingSig.u)) {
      state.clothingSig = d.clothingSig;
    }
    ensureApparelState(state);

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

function runGpsMockCheck() {
  const box = $("mock-box"), title = $("mock-title"), sub = $("mock-sub");
  const btnGuest = $("btn-guest-login"), btnGoogle = $("btn-google-login");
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
    if (settled) return; settled = true;
    unlockLogin("🛡️ 定位檢測完成（室內預設座標）", "尚未取得戶外 GPS 鎖定，可直接部署體驗 60 秒遭遇戰或室內模式。");
  }, 3500);

  if (!navigator.geolocation) {
    clearTimeout(fallbackTimer); settled = true;
    unlockLogin("🛡️ 裝置未支援 GPS（室內模式）", "將使用預設座標進行室內訓練與 60 秒遭遇戰。");
    return;
  }

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
      state.lat = pos.coords.latitude; state.lng = pos.coords.longitude;
      state.accuracy = Math.max(3, pos.coords.accuracy || 15); state.hasGps = true;
      refreshGroundElevation(state.lat, state.lng, true);
      unlockLogin("🛡️ 反假造定位檢測：通過", `已鎖定真實定位（誤差 ±${Math.round(state.accuracy)}m）`);
    },
    () => {
      if (settled) return; settled = true; clearTimeout(fallbackTimer);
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
      const now = nowMs(), nLat = pos.coords.latitude, nLng = pos.coords.longitude;

      if (state.lastGpsLat != null && state.lastGpsMs > 0) {
        const dtSec = Math.max(0.25, (now - state.lastGpsMs) / 1000);
        const rawMovedM = distMeters(state.lastGpsLat, state.lastGpsLng, nLat, nLng);
        const calcKmh = (rawMovedM / dtSec) * 3.6;

        if (acc <= 35 && rawMovedM >= 60 && calcKmh > TELEPORT_VIOLATION_KMH) {
          recordAntiCheatViolation(`精準跳點速度異常 (${Math.round(calcKmh)} km/h > ${TELEPORT_VIOLATION_KMH})`);
          return;
        }
        const gpsSpdKmh = typeof pos.coords.speed === "number" && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null;
        const isPhysMoving = now < state.accelMoveUntil || now < state.accelRunUntil || (gpsSpdKmh != null && gpsSpdKmh >= 2.2);
        const dispDist = distMeters(state.lat, state.lng, nLat, nLng);
        const deadZoneM = clamp(acc * 0.65, 2.2, 6.0);

        if (!isPhysMoving && dispDist < deadZoneM) {
          state.speedKmh *= 0.65;
          if (dispDist >= 1.8) {
            state.lat += (nLat - state.lat) * 0.08;
            state.lng += (nLng - state.lng) * 0.08;
          }
        } else {
          const rawKmh = gpsSpdKmh != null ? gpsSpdKmh : calcKmh;
          state.speedKmh = state.speedKmh * 0.55 + Math.min(220, rawKmh) * 0.45;
          if (dispDist >= 1.6 || state.speedKmh >= 2.2) state.movingUntil = now + 1800;

          if (dispDist >= 12) {
            state.lat = nLat; state.lng = nLng;
          } else {
            const alpha = isPhysMoving
              ? clamp(0.30 + (dispDist / 12) * 0.45, 0.30, 0.75)
              : clamp(0.22 + (dispDist / 15) * 0.38, 0.22, 0.60);
            state.lat += (nLat - state.lat) * alpha;
            state.lng += (nLng - state.lng) * alpha;
          }
        }

        const inVehicleRange = state.speedKmh >= VEHICLE_SHIELD_MIN_KMH && state.speedKmh <= TELEPORT_VIOLATION_KMH;
        if (inVehicleRange && !state.vehicleShieldOn) {
          state.vehicleShieldOn = true;
          showToast(`🚗 偵測載具移動 (${Math.round(state.speedKmh)} km/h)：已自動開啟保護裝置`, 2200);
        } else if (!inVehicleRange && state.vehicleShieldOn) {
          state.vehicleShieldOn = false;
        }
      } else {
        state.lat = nLat; state.lng = nLng;
      }

      state.lastGpsLat = nLat; state.lastGpsLng = nLng; state.lastGpsMs = now;
      state.accuracy = Math.max(3, acc); state.hasGps = true;

      refreshGroundElevation(state.lat, state.lng, false);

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
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    video.srcObject = cameraStream;
    await video.play().catch(() => {});
  } catch (_) {
    showToast("📷 未開啟相機權限，已切換暗黑戰術背景", 2200);
  }
}

function stopCamera() {
  if (cameraStream) { cameraStream.getTracks().forEach((t) => { try { t.stop(); } catch (_) {} }); cameraStream = null; }
  const video = $("cam-video");
  if (video) video.srcObject = null;
}

function sampleCoverCamera(now) {
  if (!state.coverSystemEnabled || state.aiMode === "indoor") {
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    return;
  }
  if (now - lastCoverSampleMs < 260) return;
  lastCoverSampleMs = now;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !cameraStream) {
    state.inCover = false;
    coverDarkStreak = 0;
    return;
  }
  if (!coverSampleCanvas) {
    coverSampleCanvas = document.createElement("canvas");
    coverSampleCanvas.width = 16; coverSampleCanvas.height = 12;
    coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!coverSampleCtx) return;
  try {
    coverSampleCtx.drawImage(video, 0, 0, 16, 12);
    const data = coverSampleCtx.getImageData(0, 0, 16, 12).data;
    let sum = 0, sumSq = 0, rSum = 0, gSum = 0, bSum = 0;
    const n = 16 * 12;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += lum; sumSq += lum * lum;
      rSum += r; gSum += g; bSum += b;
    }
    const mean = sum / n;
    const stdDev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    const redRatio = rSum / Math.max(1, rSum + gSum + bSum);

    if (coverAmbientMean == null) coverAmbientMean = Math.max(mean, 12);

    const fingerCover = mean < 68 && stdDev < 9.5 && redRatio > 0.46;
    const suddenDrop = coverAmbientMean >= 26 && mean < coverAmbientMean * 0.38 && stdDev < 6.5;
    const flatOccluded = mean < 6 && stdDev < 2.2 && coverAmbientMean >= 18;

    const rawBlocked = fingerCover || suddenDrop || flatOccluded;
    if (rawBlocked) {
      coverDarkStreak = Math.min(6, coverDarkStreak + 1);
    } else {
      coverDarkStreak = 0;
      coverAmbientMean = coverAmbientMean * 0.90 + mean * 0.10;
    }

    const blocked = coverDarkStreak >= 2;
    const wasInCover = state.inCover;
    if (blocked) {
      state.inCover = true;
      state.peeking = false;
    } else {
      if (wasInCover) state.peekUntil = now + 2600;
      state.inCover = false;
      state.peeking = now < state.peekUntil || state.firing;
    }
  } catch (_) {}
}

function computeCameraOrientation3D(ev) {
  const degToRad = Math.PI / 180;
  const screenAngle = getScreenOrientationAngle();
  const isLand = Math.abs(screenAngle) === 90 || screenAngle === 270;
  const betaRad = ((typeof ev.beta === "number" ? ev.beta : 90) * degToRad);
  const gammaRad = ((typeof ev.gamma === "number" ? ev.gamma : 0) * degToRad);
  const pitch = clamp((Math.asin(clamp(-Math.cos(betaRad) * Math.cos(gammaRad), -1, 1)) * 180) / Math.PI, -65, 65);

  if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
    state.sensorSrc = isLand ? "iOS 3D Compass (橫屏)" : "iOS 3D Compass";
    return { heading: normDeg(ev.webkitCompassHeading + screenAngle), pitch };
  }
  if (typeof ev.alpha !== "number" || Number.isNaN(ev.alpha)) return { heading: null, pitch };
  const alphaRad = ev.alpha * degToRad;
  const cA = Math.cos(alphaRad), sA = Math.sin(alphaRad), sB = Math.sin(betaRad), cG = Math.cos(gammaRad), sG = Math.sin(gammaRad);
  const vE = -cA * sG - sA * sB * cG, vN = -sA * sG + cA * sB * cG;
  if (vE * vE + vN * vN < 0.025) return { heading: null, pitch };
  const baseSrc = ev.absolute ? "3D Matrix Abs" : "3D Matrix Rel";
  state.sensorSrc = isLand ? `${baseSrc} (橫屏)` : baseSrc;
  return { heading: normDeg((Math.atan2(vE, vN) * 180) / Math.PI), pitch };
}

let orientationListenersAttached = false;
let motionAndTouchBound = false;
let hasAbsoluteOrientation = false;
let iosOrientationPerm = "unknown";

function handleOrientationEvent(ev, isAbsEvent) {
  if (isAbsEvent) hasAbsoluteOrientation = true;
  if (!isAbsEvent && hasAbsoluteOrientation && typeof ev.webkitCompassHeading !== "number") return;
  const res = computeCameraOrientation3D(ev);
  if (res.heading != null) {
    const targetHead = normDeg(res.heading + state.compassOffset);
    if (state.smoothHeading == null) state.smoothHeading = targetHead;
    else {
      const d = diffDeg(targetHead, state.smoothHeading);
      if (Math.abs(d) >= 0.35) state.smoothHeading = normDeg(state.smoothHeading + d * (Math.abs(d) > 20 ? 0.38 : 0.18));
    }
    state.heading = state.smoothHeading;
  }
  if (typeof res.pitch === "number" && !Number.isNaN(res.pitch)) {
    if (state.smoothPitch == null) state.smoothPitch = res.pitch;
    else {
      const dp = res.pitch - state.smoothPitch;
      if (Math.abs(dp) >= 0.2) state.smoothPitch += dp * 0.22;
    }
    state.pitch = state.smoothPitch;
  }
}

function attachOrientationListeners() {
  if (orientationListenersAttached) return;
  orientationListenersAttached = true;
  window.addEventListener("deviceorientationabsolute", (ev) => handleOrientationEvent(ev, true), true);
  window.addEventListener("deviceorientation", (ev) => handleOrientationEvent(ev, false), true);
}

function requestIosSensorPermissionsSync(fromInGameTap = false) {
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      if (iosOrientationPerm !== "granted") {
        DeviceOrientationEvent.requestPermission()
          .then((res) => {
            iosOrientationPerm = res;
            if (res === "granted") {
              attachOrientationListeners();
              if (fromInGameTap) showToast("🧭 iPhone 陀螺儀與羅盤已啟用！", 1800);
            } else {
              state.sensorSrc = "iOS 未授權（點羅盤重試）";
              showToast("⚠️ iPhone 動作與方向權限被拒，請點上方羅盤重試或重開 Safari", 3000);
            }
          })
          .catch(() => {
            if (fromInGameTap) showToast("⚠️ 無法請求陀螺儀權限，請確認使用 Safari 並允許動作感測", 2800);
          });
      } else {
        attachOrientationListeners();
      }
    }
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      DeviceMotionEvent.requestPermission().catch(() => {});
    }
  } catch (_) {}
}

function startOrientationSensors() {
  const needsIosPerm = typeof DeviceOrientationEvent !== "undefined"
    && typeof DeviceOrientationEvent.requestPermission === "function";

  if (!needsIosPerm || iosOrientationPerm === "granted") {
    attachOrientationListeners();
  }

  if (motionAndTouchBound) return;
  motionAndTouchBound = true;

  window.addEventListener("devicemotion", (ev) => {
    const a = ev.acceleration;
    if (!a) return;
    const mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const now = nowMs();
    if (mag >= 3.8) {
      state.accelRunUntil = Math.max(state.accelRunUntil, now + 1100);
      state.movingUntil = Math.max(state.movingUntil, now + 1100);
    } else if (mag >= 1.65) {
      state.accelMoveUntil = Math.max(state.accelMoveUntil, now + 950);
      state.movingUntil = Math.max(state.movingUntil, now + 950);
    }
  }, { passive: true });

  const onViewportRotate = () => {
    if (state.sensorSrc.includes("iOS")) state.smoothHeading = null;
    if (state.inGame) updateHudDom();
  };
  window.addEventListener("orientationchange", onViewportRotate);
  window.addEventListener("resize", onViewportRotate);

  let dragX = null, dragY = null;
  $("game-screen")?.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, select, .modal, .map-overlay, .hud-top, .hud-bottom, .mission-tracker")) return;
    dragX = e.clientX; dragY = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (dragX == null) return;
    state.heading = normDeg(state.heading - (e.clientX - dragX) * 0.25);
    state.smoothHeading = state.heading;
    state.pitch = clamp(state.pitch + (e.clientY - dragY) * 0.18, -65, 65);
    state.smoothPitch = state.pitch;
    dragX = e.clientX; dragY = e.clientY;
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

const isProtectionActive = (now = nowMs()) => Boolean(state.shieldOn || state.vehicleShieldOn || now < state.forcedShieldUntil);
const isManualUnlockableShield = (now = nowMs()) => Boolean(state.shieldOn && !state.vehicleShieldOn && now >= state.forcedShieldUntil);

function applyPlayerDamage(rawDmg, attackerName = "敵方火力", hitZone = "torso", opts = {}) {
  const now = nowMs();
  if (!state.inGame || now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) return;
  if ((state.devTestMode && state.devGodMode) || isProtectionActive(now)) return;
  if (opts.isPvp && isNpcSafeModeActive()) return;
  if (state.inCover && !state.peeking && !opts.isExplosive) return;

  if (opts.isPvp) {
    state.stashCombatLockUntil = Math.max(state.stashCombatLockUntil, now + STASH_COMBAT_LOCK_MS);
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  } else if (!opts.fromTestVehicle && !state.dungeon?.site?.isTest) {
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
  }

  let dmg = Math.max(1, Math.round(rawDmg));
  if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const blocked = Math.min(state.riotHp, Math.round(dmg * 0.85));
    state.riotHp -= blocked; dmg = Math.max(1, dmg - blocked); playTone("ricochet"); triggerHaptic("shield_hit");
    if (state.riotHp <= 0) {
      state.riotHp = 0; state.riotActive = false; state.riotBrokenUntil = now + RIOT_BROKEN_CD_MS;
      showToast("💥 防爆盾已破盾！須等 5 分鐘後才自動回復", 2600);
    }
  } else if (hitZone === "head") {
    if (state.helmetHp > 0 && state.helmetTier > 0) {
      const hMeta = HELMET_TIERS[state.helmetTier] || HELMET_TIERS[1];
      const hAbsorb = Math.min(state.helmetHp, Math.round(dmg * hMeta.reduce));
      state.helmetHp -= hAbsorb; dmg = Math.max(1, dmg - hAbsorb); playTone("ricochet"); triggerHaptic("shield_hit");
      if (state.helmetHp <= 0) { state.helmetHp = 0; state.helmetTier = 0; showToast("🪖 頭盔已破碎！後續爆頭將造成真實傷害", 2200); }
    } else {
      if (!opts.isPvp) dmg = Math.round(dmg * 2.0);
      playTone("hurt"); triggerHaptic("hurt");
    }
  } else if (hitZone === "limb") {
    if (!opts.isPvp) dmg = Math.max(1, Math.round(dmg * 0.85));
    state.crippledUntil = Math.max(state.crippledUntil || 0, now + 4000); playTone("hurt"); triggerHaptic("hurt");
  } else if ((state.armorHp || 0) > 0) {
    const armorNeed = Math.round(dmg * 0.7);
    const armorLost = Math.min(state.armorHp, armorNeed);
    state.armorHp -= armorLost;
    dmg = Math.max(1, Math.round(dmg * 0.3) + (armorNeed - armorLost));
    playTone("ricochet"); triggerHaptic("shield_hit");
  } else {
    playTone("hurt"); triggerHaptic("hurt");
  }

  state.hp = Math.max(0, state.hp - dmg);
  state.lastDamagedAt = now;
  state.hpRegenActive = false;
  state.hurtUntil = now + 260;
  if (isTacMapOpen()) showMapAlert(`⚠️ 遭受 ${attackerName} 攻擊 (-${dmg} HP)！點此返回戰場`);

  if (state.hp <= 0) {
    if (!state.inDungeon && (opts.fromTestVehicle || hasActiveTestVehicle())) { restoreTestVehicleSession(false); return; }
    if (!state.dungeon?.site?.isTest) state.deaths += 1;
    state.firing = false; state.riotActive = false; state.ironSightActive = false;
    state.heldThrowable = null; state.fragEquipped = false; state.rocketEquipped = false;
    clearReloadState();
    if (state.inDungeon && state.dungeon) {
      state.dungeon.spectating = true; state.dungeon.wipeEndAt = now + 5000;
      showToast(`💀 你在副本中遭 ${attackerName} 擊倒！進入 5 秒搶救倒數`, 2400);
    } else {
      state.deadUntil = now + RESPAWN_MS;
      if (opts.isPvp) {
        const killerObj = opts.fromUid ? state.enemies.get(opts.fromUid) : null;
        const kt = killerObj?.killTaunt || { stickerId: "cool", text: "太輕鬆了" };
        state.lastKillerTaunt = {
          killerName: attackerName || killerObj?.codename || "敵方特勤",
          weaponName: opts.weaponName || "",
          stickerId: kt.stickerId || "cool",
          text: kt.text || "太輕鬆了",
        };
        showDeathTauntCard(state.lastKillerTaunt);
      } else {
        state.lastKillerTaunt = null;
        showDeathTauntCard(null);
      }
      showToast(`💀 遭 ${attackerName} 擊倒！等待重生或使用復活卷`, 2600);
    }
  }
  updateHudDom(); syncSelf(true);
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
    const maxR = Number(w?.range) || 120;
    state.rocketDist = clamp(calcPitchLauncherDist(state.pitch, w), 10, maxR);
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
  const curAmmo = state.ammo[state.weaponIdx] || 0;
  const need = w.mag - curAmmo;
  if (need <= 0) return;
  const reserve = state.devTestMode
    ? 9999
    : (w.ammo === "rocket" ? Number(state.rockets || 0) : Number(state.ammoReserve?.[w.ammo] || 0));
  if (reserve <= 0) { showToast(`⚠️ ${w.ammo.toUpperCase()} 備彈已耗盡，請至商店購買彈藥`, 1600); return; }

  if (state.scopeIdx !== 0 || state.ironSightActive) {
    state.scopeIdx = 0;
    state.ironSightActive = false;
    playReloadStage("scope_out");
  }
  state.firing = false;

  const adrB = getActiveAdrenaline(state, now) === "adrB";
  state.reloadStartAt = now;

  if (isShellByShellWeapon(w)) {
    const isGlShell = w.reloadType === "revolver_gl" || w.reloadType === "pump_gl";
    const baseInterval = isGlShell ? GL_SHELL_RELOAD_MS : PUMP_SHELL_RELOAD_MS;
    const shellMs = Math.round(baseInterval * (adrB ? 0.7 : 1));
    const shellsToLoad = Math.min(need, reserve);
    const totalMs = shellMs * shellsToLoad;
    state.pumpReloadActive = true;
    state.pumpShellIntervalMs = shellMs;
    state.pumpNextShellAt = now + shellMs;
    state.reloadTotalMs = totalMs;
    state.reloadingUntil = now + totalMs;
    playReloadStage(w.reloadType === "revolver_gl" ? "gl_open" : "pump_start");
  } else {
    const totalMs = Math.round(w.reloadMs * (adrB ? 0.7 : 1));
    state.pumpReloadActive = false;
    state.pumpNextShellAt = 0;
    state.reloadTotalMs = totalMs;
    state.reloadingUntil = now + totalMs;
  }
  advanceTutorialIf(1);
  updateHudDom();
}

function equipThrowable(type) {
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  if (!state.devTestMode && (qt[type] || 0) <= 0) {
    showToast(`${labelMap[type] || "道具"} 配額已空！請開包包「🧰 配額」補充`, 1800);
    return;
  }
  state.heldThrowable = type; state.lastThrowableType = type; state.fragEquipped = type === "frag";
  state.rocketEquipped = false; clearReloadState(); state.scopeIdx = 0; state.ironSightActive = false; state.firing = false;
  state.equipMs = 260; state.equipUntil = nowMs() + 260;
  syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
  showToast(`${labelMap[type]}已手持：調整鏡頭仰角控距 (2~30m)，按射擊鍵投出`, 1600);
}

function computeThrowSolution(type, now, applyRandomOffset = false) {
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const projected = getProjectedTargets(state, cw, ch, getCurrentZoom(), now);
  let best = null, bestErr = 95;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.wallBlocked) continue;
    const err = Math.hypot(t.sx - chPos.x, t.sy - chPos.y);
    if (err < bestErr) { bestErr = err; best = t; }
  }
  if (best && best.dist <= THROW_MAX_M) {
    const tLat = best.raw.dispLat ?? best.raw.lat, tLng = best.raw.dispLng ?? best.raw.lng;
    const lockedName = best.raw.name || best.raw.codename || "目標";
    if (type === "flash") {
      const distM = clamp(Math.round(best.dist - 2), 2, THROW_MAX_M);
      const dest = offsetLatLng(state.lat, state.lng, distM, bearingDeg(state.lat, state.lng, tLat, tLng));
      return { distM, lat: dest.lat, lng: dest.lng, lockedName };
    }
    const jitterR = applyRandomOffset ? Math.random() : 0;
    const dest = jitterR > 0.01 ? offsetLatLng(tLat, tLng, jitterR, Math.random() * 360) : { lat: tLat, lng: tLng };
    return { distM: clamp(Math.round(best.dist), 2, THROW_MAX_M), lat: dest.lat, lng: dest.lng, lockedName };
  }
  const distM = calcPitchThrowDist(state.pitch);
  const dest = offsetLatLng(state.lat, state.lng, distM, state.heading);
  return { distM, lat: dest.lat, lng: dest.lng, lockedName: "" };
}

function computeLauncherSolution(weapon, now) {
  const meta = getLauncherRangeMeta(weapon);
  const effMaxDist = Math.min(meta.maxDist, Number(weapon?.range) || meta.maxDist);
  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const projected = getProjectedTargets(state, cw, ch, getCurrentZoom(), now);
  let best = null, bestErr = 98;
  for (const t of projected) {
    if (t.dead || t.isAlly || t.wallBlocked) continue;
    if (t.dist > effMaxDist) continue;
    const err = Math.hypot(t.sx - chPos.x, t.sy - chPos.y);
    if (err < bestErr) { bestErr = err; best = t; }
  }
  if (best) {
    const tLat = best.raw.dispLat ?? best.raw.lat, tLng = best.raw.dispLng ?? best.raw.lng;
    const lockedName = best.raw.name || best.raw.codename || "目標";
    return {
      distM: clamp(Math.round(best.dist), meta.minDist, effMaxDist),
      lat: tLat, lng: tLng, lockedName, meta,
    };
  }
  const distM = clamp(calcPitchLauncherDist(state.pitch, weapon), meta.minDist, effMaxDist);
  const dest = offsetLatLng(state.lat, state.lng, distM, state.heading);
  return { distM, lat: dest.lat, lng: dest.lng, lockedName: "", meta };
}

function throwGrenade(type) {
  const now = nowMs();
  if (isProtectionActive(now)) { showToast("🛡️ 自動保護啟動中，無法投擲", 1400); return false; }
  if (state.inCover && !state.peeking) { showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再投擲", 1500); return false; }
  const qt = state.quickThrowables || (state.quickThrowables = { flash: 0, smoke: 0, frag: 0 });
  const labelMap = { flash: "⚡ 閃光彈", smoke: "💨 煙霧彈", frag: "💣 破片手榴彈" };
  if (!state.devTestMode) {
    if ((qt[type] || 0) <= 0) { showToast(`${labelMap[type] || "道具"} 配額已空！請開包包「🧰 配額」補充`, 1800); return false; }
    if (!(type === "flash" && state.tutorial.active)) qt[type] = Math.max(0, (qt[type] || 0) - 1);
  }
  if (type === "flash") advanceTutorialIf(3);
  const sol = computeThrowSolution(type, now, true);
  state.flyingGrenades.push({
    type, fromLat: state.lat, fromLng: state.lng, lat: sol.lat, lng: sol.lng,
    pitch: state.pitch, startMs: now, detonateAt: now + THROW_FUSE_MS,
  });
  playTone("hit"); triggerHaptic("throw");
  showToast(sol.lockedName ? `${labelMap[type]}投向 ${sol.lockedName} (${sol.distM}m · 1s引爆)` : `${labelMap[type]}投出 (${sol.distM}m · 1s引爆)`, 1200);
  updateHudDom(); syncSelf(true);
  return true;
}

function fireOneShot() {
  const now = nowMs();
  const ac = getAcLockState();
  if (ac.locked) { showToast(ac.reason, 1600); state.firing = false; return; }
  if (isProtectionActive(now)) { showToast("🛡️ 自動保護啟動中，無法開火", 1400); state.firing = false; return; }
  if (state.inCover && !state.peeking) { showToast("🧱 遮蔽物隱蔽中，請伸出手機露頭後再開火", 1500); state.firing = false; return; }
  if (now < state.deadUntil || (state.inDungeon && state.dungeon?.spectating)) { state.firing = false; return; }
  if (now < (state.actionFx?.endAt || 0) || now < (state.equipUntil || 0)) return;

  if (state.heldThrowable) {
    const gType = state.heldThrowable;
    if (throwGrenade(gType)) triggerWeaponFireFx(gType, "tactical");
    state.heldThrowable = null; state.fragEquipped = false; state.firing = false;
    startWeaponEquip(getCurrentWeapon(), true);
    syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    return;
  }

  const w = getCurrentWeapon();
  if (state.rocketEquipped || isLauncherWeapon(w)) {
    if (state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1) {
      clearReloadState();
      if (w.reloadType === "revolver_gl") playReloadStage("gl_close");
    }
    if (now - state.lastShotMs < 60000 / Math.max(16, w.rpm) || state.reloadingUntil > now) return;
    if ((state.ammo[state.weaponIdx] || 0) <= 0) {
      playTone("empty");
      startReload();
      state.firing = false;
      return;
    }
    state.ammo[state.weaponIdx] -= 1;
    state.lastShotMs = now;
    state.lastFireAt = now;
    state.fireSeq = (state.fireSeq || 0) + 1;

    const lSol = computeLauncherSolution(w, now);
    state.rocketDist = lSol.distM;
    state.launcherPreviewDist = lSol.distM;
    state.launcherLockedName = lSol.lockedName;

    state.flyingRockets.push({
      fromLat: state.lat, fromLng: state.lng, lat: lSol.lat, lng: lSol.lng,
      startMs: now, detonateAt: now + clamp(lSol.distM * 16, 220, 1900),
      isGl: lSol.meta.isGrenadeLauncher,
    });
    playGunshot(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", { rawWeaponId: w.id, silenced: false });
    triggerHaptic("launcher");
    const fxRes = triggerWeaponFireFx(lSol.meta.isGrenadeLauncher ? "gl" : "rocket", "tactical", {
      rawWeaponId: w.id,
      reloadType: w.reloadType || "",
      isPump: w.reloadType === "pump_gl",
    });
    if (fxRes?.pumped) {
      setTimeout(() => {
        if (state.inGame && !state.pumpReloadActive) playReloadStage("pump_rack");
      }, 120);
    }
    if (lSol.lockedName) {
      showToast(`${lSol.meta.icon} 鎖定 ${lSol.lockedName} 落彈 (${lSol.distM}m)`, 1100);
    }
    if (state.rocketEquipped) state.rocketEquipped = false;
    state.firing = false;
    if (state.ammo[state.weaponIdx] === 0) startReload();
    syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom(); syncSelf(true);
    return;
  }

  if (state.pumpReloadActive && state.reloadingUntil > now && (state.ammo[state.weaponIdx] || 0) >= 1) {
    clearReloadState();
  }

  if (now - state.lastShotMs < 60000 / Math.max(16, w.rpm) || state.reloadingUntil > now) return;
  if ((state.ammo[state.weaponIdx] || 0) <= 0) { playTone("empty"); startReload(); return; }

  state.lastShotMs = now;
  state.lastFireAt = now;
  state.fireSeq = (state.fireSeq || 0) + 1;
  state.peekUntil = Math.max(state.peekUntil, now + 1500);
  state.ammo[state.weaponIdx] -= 1;

  const isPump = isPumpShotgun(w);
  const silenced = isWeaponSilencedNow(w);
  playGunshot(w.modelId || w.id, { rawWeaponId: w.id, silenced });
  triggerHaptic(w.cat || "ar");

  const fxRes = triggerWeaponFireFx(w.modelId || w.id, silenced ? "suppressed" : "tactical", {
    rawWeaponId: w.id,
    reloadType: w.reloadType || "",
    isAuto: Boolean(w.auto),
    isPump,
    silenced,
  });
  if (fxRes?.pumped) {
    setTimeout(() => {
      if (state.inGame && !state.pumpReloadActive) playReloadStage("pump_rack");
    }, 115);
  } else if (w.cat === "sniper" && !w.auto) {
    setTimeout(() => {
      if (state.inGame && state.reloadingUntil <= nowMs()) playReloadStage("bolt_rack");
    }, 180);
  }
  advanceTutorialIf(0);

  syncSelf(false, true);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const viewW = state.vrMode ? cw * 0.5 : cw;
  const zoom = getCurrentZoom();
  const activeFovH = state.vrMode ? 62 : (viewW > ch ? 74 : 58);
  const chPos = getCrosshairCenter(state, cw, ch, now);
  const spreadPx = clamp(calcEffectiveSpreadDeg(state, w, zoom, now) * (viewW / (activeFovH / zoom)), 10, Math.min(viewW, ch) * 0.44);
  const mz = getWeaponMuzzlePos(viewW, ch, w.modelId || w.id, zoom, state.riotActive, state.leftHand, Boolean(state.ironSightActive));
  const projected = getProjectedTargets(state, cw, ch, zoom, now);
  const apBoost = now < (state.apAmmoUntil || 0) ? 1.5 : 1;
  const ammoInfo = window.WeaponDB?.getAmmo?.(w.ammo) || { vehicleDmgMult: 0.35 };

  const isShotgun = w.cat === "shotgun";
  const pelletCount = isShotgun ? 8 : 1;
  const basePelletDmg = isShotgun ? Math.max(4, Math.round((w.dmg / pelletCount) * 1.25)) : w.dmg;
  const pvpBatch = new Map();
  let playedHitSound = false, blockedNpcSafeTip = false, blockedWallTip = false;

  for (let pIdx = 0; pIdx < pelletCount; pIdx++) {
    const ang = isShotgun ? ((pIdx / pelletCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.55) : (Math.random() * Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * spreadPx;
    const hitX = chPos.x + Math.cos(ang) * rad, hitY = chPos.y + Math.sin(ang) * rad;

    let bestHit = null;
    let hitWallTarget = false;
    for (const t of projected) {
      if (t.dead || t.isAlly || t.dist > w.range) continue;
      if ((t.isMob || t.isVehicle) && (t.raw.hp ?? 0) <= 0) continue;
      const x0 = t.sx - t.w / 2, y0 = t.sy - t.h / 2;
      if (hitX >= x0 && hitX <= x0 + t.w && hitY >= y0 && hitY <= y0 + t.h) {
        if (t.wallBlocked) { hitWallTarget = true; continue; }
        if (!bestHit || t.dist < bestHit.dist) bestHit = t;
      }
    }
    if (!bestHit) {
      if (hitWallTarget) blockedWallTip = true;
      if (!isShotgun || pIdx % 2 === 0) {
        state.tracers.push({
          x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
          color: hitWallTarget ? "rgba(148,163,184,0.65)" : "rgba(226,232,240,0.42)",
          label: hitWallTarget && pIdx === 0 ? "🧱牆體阻擋" : "",
          endMs: now + 180,
        });
      }
      continue;
    }

    const relY = (hitY - (bestHit.sy - bestHit.h / 2)) / Math.max(1, bestHit.h);
    const zone = bestHit.isVehicle ? "torso" : (relY <= 0.26 ? "head" : (relY >= 0.68 ? "limb" : "torso"));
    const dmg = Math.max(1, Math.round(basePelletDmg * (zone === "head" ? (w.headMult || 2.0) : (zone === "limb" ? (w.limbMult || 0.75) : 1.0))));
    const zoneTag = zone === "head" ? "💥爆頭" : (zone === "limb" ? "🦵四肢" : "🎯軀幹");

    if (bestHit.isVehicle) {
      if (!bestHit.raw.isTestEntity) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      const res = damageArmoredVehicle(bestHit.raw, Math.max(1, Math.round(dmg * (ammoInfo.vehicleDmgMult || 0.35) * apBoost)), apBoost > 1, now);
      if (res.hit) {
        state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, color: res.armored ? "#38bdf8" : "#fb923c", label: (!isShotgun || pIdx === 0) ? (res.armored ? `🛡️-${res.effDmg}` : `-${res.effDmg}`) : "", endMs: now + 240 });
        if (!playedHitSound && !res.armored) { playTone("hit"); playedHitSound = true; }
      }
    } else if (bestHit.isMob) {
      const mob = bestHit.raw;
      if (!state.dungeon?.site?.isTest && !mob.isSkirmishMob) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
      recordMobAggro(mob, state.uid, now);
      let eff = dmg;
      if (zone !== "limb" && (mob.armor || 0) > 0) {
        const armorDmg = Math.round(dmg * apBoost), absorb = Math.min(mob.armor, Math.round(armorDmg * 0.7));
        mob.armor -= absorb; eff = Math.max(1, armorDmg - absorb);
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
      } else if (!playedHitSound) {
        playTone(zone === "head" ? "headshot" : "hit");
        if (zone === "head") triggerHaptic("headshot");
        playedHitSound = true;
      }
      mob.hp = Math.max(0, mob.hp - eff);
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"), label: isShotgun ? `-${eff}` : `${zoneTag} -${eff}`, endMs: now + 240 });
      if (mob.hp <= 0) {
        playTone("kill"); triggerHaptic("kill");
        if (!state.dungeon?.site?.isTest && !mob.isSkirmishMob) {
          state.kills += 1;
          if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, mob);
        }
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      if (zone !== "limb" && tgt.riotActive && tgt.riotHp > 0 && zone !== "head") {
        const absorb = Math.min(tgt.riotHp, Math.round(dmg * apBoost));
        tgt.riotHp -= absorb; eff = Math.max(1, dmg - absorb);
        if (!playedHitSound) { playTone("ricochet"); playedHitSound = true; }
      } else if (!playedHitSound) {
        playTone(zone === "head" ? "headshot" : "hit");
        if (zone === "head") triggerHaptic("headshot");
        playedHitSound = true;
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, color: zone === "head" ? "#facc15" : (zone === "limb" ? "#fb923c" : "#2ef2b8"), label: isShotgun ? `-${eff}` : `${zoneTag} -${eff}`, endMs: now + 240 });
      if (tgt.hp <= 0 && !tgt._resetting) {
        tgt._resetting = true; playTone("kill"); triggerHaptic("kill");
        showToast(`🎯 擊倒 ${tgt.codename}！2 秒後重置標靶`, 1400);
        setTimeout(() => { tgt.hp = 100; if (tgt.id === "tgt_2") tgt.riotHp = 180; tgt._resetting = false; }, 2000);
      }
    } else {
      if (!isSameExtractionPlane(bestHit.raw.inExtraction, bestHit.raw.extractionSiteId)) continue;
      if (!isSameIndoorCqbPlane(bestHit.raw.inIndoorCqb)) continue;
      if (isNpcSafeModeActive() || bestHit.raw.npcSafe) { blockedNpcSafeTip = true; continue; }
      const pvpDmg = Math.max(1, Math.round(dmg * PVP_GUN_DMG_MULT));
      if (!playedHitSound) {
        playTone(zone === "head" ? "headshot" : "hit");
        if (zone === "head") triggerHaptic("headshot");
        playedHitSound = true;
      }
      state.tracers.push({ x1: mz.x, y1: mz.y, x2: hitX, y2: hitY, color: zone === "head" ? "#facc15" : "#ff4d5e", label: isShotgun ? `-${pvpDmg}` : `${zoneTag} -${pvpDmg}`, endMs: now + 240 });
      const prev = pvpBatch.get(bestHit.raw.uid) || { dmg: 0, head: false, zone, hpEst: Number(bestHit.raw.hp ?? 100) };
      prev.dmg += pvpDmg; if (zone === "head") { prev.head = true; prev.zone = "head"; }
      pvpBatch.set(bestHit.raw.uid, prev);
    }
  }

  if (blockedNpcSafeTip) showToast("💬 雙方其中一方正處於 NPC 對話或任務保護中，不可互射", 1800);
  else if (blockedWallTip) showToast("🧱 目標位於隔間／牆後（AI 未見實人），無法穿透射擊", 1600);

  pvpBatch.forEach((info, targetUid) => {
    state.hitBatched += 1;
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + (info.dmg >= info.hpEst ? SHIELD_KILL_LOCK_MS : SHIELD_HIT_LOCK_MS));
    sendPvpHitEvent(targetUid, info.dmg, info.head, info.zone, { weaponName: w.name });
  });

  state.spreadDeg = clamp(state.spreadDeg + w.spread * (w.recoil || 1) * 0.65, w.spread, w.spread * 4.2);
  if (!w.auto) state.firing = false;
  if (state.ammo[state.weaponIdx] === 0) startReload();
  updateHudDom();
}
// ====== 上半部結束（請接續貼上下半部） ======
function stepProjectiles(now) {
  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    const g = state.flyingGrenades[i];
    if (now < g.detonateAt) continue;
    state.flyingGrenades.splice(i, 1);
    if (g.type === "smoke") {
      state.smokes.push({ lat: g.lat, lng: g.lng, endAt: now + SMOKE_DURATION_MS }); playTone("smoke");
    } else if (g.type === "frag") {
      state.explosions.push({ lat: g.lat, lng: g.lng, startMs: now, endMs: now + 540 }); playTone("explosion"); triggerHaptic("explosion");
      const v9 = getV9SceneEntities();
      (v9.vehicles || []).slice().forEach((veh) => {
        const dmg = calcRocketDamage(distMeters(g.lat, g.lng, veh.lat, veh.lng), FRAG_BLAST_M, 85, 30);
        if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
      });
      state.dungeonEnemies.forEach((m) => {
        if (m.hp <= 0) return;
        const dmg = calcRocketDamage(distMeters(g.lat, g.lng, m.lat, m.lng), FRAG_BLAST_M, 95, 35);
        if (dmg > 0) {
          m.hp = Math.max(0, m.hp - dmg);
          if (m.hp <= 0 && !state.dungeon?.site?.isTest && !m.isSkirmishMob) {
            state.kills += 1;
            if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, m);
          }
        }
      });
      if (!isNpcSafeModeActive()) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now || e.npcSafe || isAllyPlayer(e, state)) return;
          if (!isSameExtractionPlane(e.inExtraction, e.extractionSiteId) || !isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          const dmg = calcRocketDamage(distMeters(g.lat, g.lng, eLat, eLng), FRAG_BLAST_M, 95, 35);
          if (dmg > 0) {
            state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
            sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, weaponName: "破片手榴彈" });
          }
        });
      }
      const selfDmg = calcRocketDamage(distMeters(g.lat, g.lng, state.lat, state.lng), FRAG_BLAST_M, 95, 35);
      if (selfDmg > 0) applyPlayerDamage(selfDmg, "手榴彈爆風", "torso", { isExplosive: true });
    } else {
      playTone("flash");
      state.dungeonEnemies.forEach((m) => {
        if (m.hp > 0 && distMeters(g.lat, g.lng, m.lat, m.lng) <= FLASH_RADIUS_M) {
          m.stunUntil = now + 4500;
          if (m.chargeEndAt) { m.chargeEndAt = 0; showToast("⚡ 閃光彈成功中斷首領大招蓄力！", 2000); }
        }
      });
      if (!isNpcSafeModeActive()) {
        state.enemies.forEach((e, uid) => {
          if (!e || (e.deadUntil || 0) > now || e.npcSafe) return;
          if (!isSameExtractionPlane(e.inExtraction, e.extractionSiteId) || !isSameIndoorCqbPlane(e.inIndoorCqb)) return;
          const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
          if (distMeters(g.lat, g.lng, eLat, eLng) <= FLASH_RADIUS_M) {
            sendPvpFlashEvent(uid, g.lat, g.lng);
          }
        });
      }
      const selfD = distMeters(g.lat, g.lng, state.lat, state.lng);
      if (selfD <= FLASH_RADIUS_M) {
        if (Math.abs(diffDeg(bearingDeg(state.lat, state.lng, g.lat, g.lng), state.heading)) < 105) {
          const factor = clamp(1 - (selfD / FLASH_RADIUS_M) * 0.45, 0.45, 1);
          state.flashBlindUntil = Math.max(state.flashBlindUntil, now + Math.round(FLASH_BLIND_MS * factor));
          showToast("⚡ 未背對閃光彈，視線遭強烈致盲！", 1800);
        } else showToast("😎 已背對閃光彈，成功閃避致盲！", 1400);
      }
    }
  }

  for (let i = state.flyingRockets.length - 1; i >= 0; i--) {
    const rk = state.flyingRockets[i];
    if (now < rk.detonateAt) continue;
    state.flyingRockets.splice(i, 1);
    state.explosions.push({ lat: rk.lat, lng: rk.lng, startMs: now, endMs: now + 620 }); playTone("explosion"); triggerHaptic("explosion");
    const blastR = rk.isGl ? 10 : ROCKET_BLAST_M, vehMax = rk.isGl ? 110 : 185, mobMax = rk.isGl ? 105 : 130;
    const v9 = getV9SceneEntities();
    (v9.vehicles || []).slice().forEach((veh) => {
      const dmg = calcRocketDamage(distMeters(rk.lat, rk.lng, veh.lat, veh.lng), blastR, vehMax, 55);
      if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
    });
    state.dungeonEnemies.forEach((m) => {
      if (m.hp <= 0) return;
      const dmg = calcRocketDamage(distMeters(rk.lat, rk.lng, m.lat, m.lng), blastR, mobMax, 45);
      if (dmg > 0) {
        m.hp = Math.max(0, m.hp - dmg);
        if (m.hp <= 0 && !state.dungeon?.site?.isTest && !m.isSkirmishMob) {
          state.kills += 1;
          if (state.dungeon?.modeId === "extraction") grantExtractionMobKillDrop(state, m);
        }
      }
    });
    if (!isNpcSafeModeActive()) {
      state.enemies.forEach((e, uid) => {
        if (!e || (e.deadUntil || 0) > now || e.npcSafe || isAllyPlayer(e, state)) return;
        if (!isSameExtractionPlane(e.inExtraction, e.extractionSiteId) || !isSameIndoorCqbPlane(e.inIndoorCqb)) return;
        const eLat = e.dispLat ?? e.lat, eLng = e.dispLng ?? e.lng;
        const dmg = calcRocketDamage(distMeters(rk.lat, rk.lng, eLat, eLng), blastR, mobMax, 45);
        if (dmg > 0) {
          state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
          sendPvpHitEvent(uid, dmg, false, "torso", { isExplosive: true, weaponName: rk.isGl ? "40mm 榴彈" : "反裝甲火箭" });
        }
      });
    }
    const selfDmg = calcRocketDamage(distMeters(rk.lat, rk.lng, state.lat, state.lng), blastR, 90, 35);
    if (selfDmg > 0) applyPlayerDamage(selfDmg, rk.isGl ? "40mm 榴彈爆風" : "火箭爆風", "torso", { isExplosive: true });
  }
  state.smokes = state.smokes.filter((s) => now < s.endAt);
  state.explosions = state.explosions.filter((ex) => now < ex.endMs);
  state.tracers = state.tracers.filter((tr) => now < tr.endMs);
}

function openDungeonSiteModal(site) {
  if (!site) return;
  selectedDungeonSite = site;
  const now = nowMs(), v = getSiteVariant(site, now), st = getSiteStatus(site, state, now);
  const joinInfo = canJoinActiveSlot(site, state, now);
  const isLargeExt = Boolean(site.isLargePark || v.modeId === "extraction");
  const dist = isLargeExt ? getDistanceToLargeParkBoundary(state.lat, state.lng, site) : distMeters(state.lat, state.lng, site.lat, site.lng);
  const openNeedM = isLargeExt ? EXTRACTION_ENTRANCE_OPEN_M : 5;
  const keyMeta = getRequiredKeyMeta(v.difficulty);
  const reward = getModeReward(v.modeId, v.difficulty, true, Boolean(site.isTest));
  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const extCyc = isLargeExt ? getExtractionCycleInfo(now, site.id) : null;

  if ($("dg-modal-title")) $("dg-modal-title").textContent = `${v.icon} ${site.name}`;
  if ($("dg-variant-badge")) $("dg-variant-badge").textContent = `${v.icon} ${v.label}`;
  if ($("dg-rotation-info")) {
    $("dg-rotation-info").textContent = isLargeExt
      ? `24H 開放 · ${extCyc.remainMin}分後轉${extCyc.isHard ? "普通" : "困難"}`
      : `輪替倒數 ${fmtDuration(getNextRotationMs(now))}`;
  }
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;
  if ($("dg-site-meta")) {
    const distLabel = isLargeExt ? (dist <= 0.5 ? "園區內部" : `距邊界 ${dist.toFixed(1)}m`) : `距離 ${dist.toFixed(1)}m`;
    $("dg-site-meta").textContent = `${site.category || "公園"} · ${distLabel} · ${modeInfo.desc}`;
  }

  const statusEl = $("dg-site-status");
  if (statusEl) {
    statusEl.className = "dg-site-status";
    if (joinInfo.hasTeamSlot) { statusEl.classList.add("is-joinable"); statusEl.textContent = "狀態：隊友作戰中（可免鑰匙加入共鬥）"; }
    else if (st.status === "cooldown") { statusEl.classList.add("is-cooldown"); statusEl.textContent = `狀態：進出鎖定 4 小時中（剩 ${fmtDuration(st.cooldownLeftMs)}）`; }
    else if (st.status === "active") { statusEl.classList.add("is-active"); statusEl.textContent = `狀態：${st.ownerLabel} 挑戰中`; }
    else if (site.isTest) statusEl.textContent = "狀態：測試副本（無獎勵・結束自動回復原狀態）";
    else if (isLargeExt) statusEl.textContent = dist <= openNeedM ? `狀態：可立即突圍 [${extCyc.label}]（禁買賣・每10分換撤出口）` : `狀態：大型公園突圍 24H 開放 [${extCyc.label}]（走近任一邊界 3m 開啟）`;
    else statusEl.textContent = dist <= openNeedM ? "狀態：已進入 5m 內，可立即挑戰（進出皆鎖 4 小時）" : "狀態：需走近至 5m 內開啟（進出皆鎖 4 小時）";
  }

  if ($("dg-reward-box")) {
    if (site.isTest) $("dg-reward-box").innerHTML = "🧪 <b>測試副本模式</b>：無實際獎勵與寶箱，結束無論成敗<b>自動回復測試前血量、護甲、護盾、彈藥與消耗品</b>。";
    else if (isLargeExt) {
      $("dg-reward-box").innerHTML = `🌲 <b>突圍規則</b>：無限回合刷怪（4h普通T1~T4 / 2h困難T5~T7），內含補給與專屬配件掉落，<b>嚴禁買賣</b>，走到公園內撤出口 10m 內即可安全撤離！`;
    } else {
      const partName = v.difficulty === "hell" ? "T3~T5 高階細項零件＋T3/T4藍圖" : (v.difficulty === "hard" ? "T2~T4 細項零件＋T2/T3藍圖" : "T1~T3 細項零件＋T1/T2藍圖");
      $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b> · 🪖 頭盔 · 🔩 ${partName}${v.difficulty === "hell" ? " · 💎機率掉祕石" : ""}`;
    }
  }

  const keyRow = $("dg-key-row"), ownedKey = state.inv[keyMeta.keyId] || 0;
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
  if (isSkirmishActive()) {
    showToast("⚡ 請先完成或撤出目前的 60 秒遭遇戰再進入副本", 2000);
    return;
  }
  const site = selectedDungeonSite, now = nowMs(), v = getSiteVariant(site, now);
  const res = isJoin
    ? { ok: true, runId: getSiteStatus(site, state, now).slot?.runId || `join_${now}` }
    : await tryClaimSiteSlot(db, fb, site, v.modeId, v.difficulty, useKey, state);
  if (!res.ok) { showToast(`⚠️ ${res.error}`, 2400); return; }
  if (res.consumedKey && res.consumedKeyId && !state.devTestMode) state.inv[res.consumedKeyId] = Math.max(0, (state.inv[res.consumedKeyId] || 0) - 1);

  if (state.aiMode === "indoor") {
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.floor = 1;
    syncAiModeUi();
  }

  state.preDungeonVitals = { hp: state.hp, armorHp: state.armorHp };
  state.testSnapshot = site.isTest ? createVitalsSnapshot() : null;
  state.shieldOn = false; state.preRaidLoadoutIds = state.loadoutIds.slice();
  state.raidFoundWeapons = []; state.raidFoundMods = [];

  const modeInfo = DUNGEON_MODES[v.modeId] || DUNGEON_MODES.tower;
  const spawnLat = v.modeId === "extraction" ? state.lat : site.lat;
  const spawnLng = v.modeId === "extraction" ? state.lng : site.lng;
  const teamCount = getDungeonTeamCount(now);

  state.inDungeon = true;
  state.dungeon = {
    site, variant: v, modeId: v.modeId, difficulty: v.difficulty, runId: res.runId,
    wave: 1, maxWaves: modeInfo.waves || 1, isHost: !isJoin, teamCount,
    prevCooldownUntil: res.prevCooldownUntil || 0, spectating: false, wipeEndAt: 0, lootReady: false,
  };
  state.dungeonEnemies = buildWaveMobs(v.modeId, v.difficulty, 1, spawnLat, spawnLng, teamCount, 1, now);

  closeAllModals(); closeTacMap(); playTone("hit");
  const teamTag = teamCount > 1 ? `（${teamCount} 人組隊動態難度）` : "";
  showToast(`${v.icon} 已進入「${site.name}」${v.label}${teamTag}！${site.isTest ? "（測試模式：結束自動回復狀態）" : "副本中禁止買賣，清剿敵軍！"}`, 2400);
  updateHudDom(); syncSelf(true);
}

function settleRaidGearOnExtract() {
  const bag = Array.isArray(state.lootBag) ? state.lootBag : [];
  const remain = [];
  let newWeapons = 0, newMods = 0, dupCoins = 0;

  bag.forEach((it) => {
    if (!it) return;
    if (it.kind === "raidWeapon" && it.weaponId) {
      if (state.ownedWeapons.includes(it.weaponId)) {
        dupCoins += Math.max(80, Number(it.sellCoins || 150));
      } else {
        state.ownedWeapons.push(it.weaponId);
        newWeapons += 1;
      }
      return;
    }
    if (it.kind === "raidMod" && it.modId) {
      if (state.ownedMods.includes(it.modId)) {
        dupCoins += Math.max(35, Number(it.sellCoins || 60));
      } else {
        state.ownedMods.push(it.modId);
        newMods += 1;
      }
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

  if (isTest) {
    if (state.testSnapshot) { applyVitalsSnapshot(state.testSnapshot); state.testSnapshot = null; }
    playTone("loot");
    showToast(`🧪 測試副本「${dg.variant.label}」結束：血甲、護盾、彈藥與消耗品已全數回復（附 5 秒保護）！`, 2800);
  } else if (cleared) {
    if (state.raidFoundWeapons.length > 0) state.ownedWeapons = Array.from(new Set([...state.ownedWeapons, ...state.raidFoundWeapons]));
    if (state.raidFoundMods.length > 0) state.ownedMods = Array.from(new Set([...state.ownedMods, ...state.raidFoundMods]));
    const gearSummary = settleRaidGearOnExtract();

    const rw = getModeReward(dg.modeId, dg.difficulty, dg.isHost, false);
    state.coins += rw.coins; state.points += rw.pts;

    const tb = ensureTierBlueprints();
    let bpTxt = "";
    if (dg.difficulty === "hell") {
      grantRandomCraftParts(state, 5, 5, 3);
      if (Math.random() < 0.45) { tb.t4 += 1; bpTxt = "📜T4藍圖x1"; } else { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; }
    } else if (dg.difficulty === "hard") {
      grantRandomCraftParts(state, 4, 4, 2);
      if (Math.random() < 0.35) { tb.t3 += 1; bpTxt = "📜T3藍圖x1"; } else { tb.t2 += 1; bpTxt = "📜T2藍圖x1"; }
    } else {
      grantRandomCraftParts(state, 3, 3, 1);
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
    }
    state.lootBag = [];
  }

  state.raidFoundWeapons = []; state.raidFoundMods = []; state.preRaidLoadoutIds = null; state.preDungeonVitals = null;
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, { runId: dg.runId, failedPenalty });
  if (!isTest && state.hp <= 0) { state.hp = MAX_HP; state.armorHp = Math.max(state.armorHp, 100); }

  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + FORCE_PROTECT_MS);

  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  $("boss-warn-banner")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden");
  $("btn-extract-now")?.classList.add("hidden");
  captureAcLedger(); renderWeaponStrip(); syncDungeonMapPins(); updateHudDom(); syncSelf(true);
}

// ── v10.5 野外個人遭遇戰（60 秒遭遇戰）與道路委託游擊兵 AI 驅動 ──
function stepFieldMobsAi(now, dt) {
  if (state.inDungeon || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  if (now < (state.deadUntil || 0)) return;
  const aliveTargets = [{ uid: state.uid, lat: state.lat, lng: state.lng }];

  for (const mob of state.dungeonEnemies) {
    if (!mob || mob.hp <= 0 || now < (mob.stunUntil || 0)) continue;
    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    stepMobMovement(mob, picked.target, picked.dist, null, now, dt);
    if (now >= (mob.nextAttackAt || 0) && picked.dist <= (mob.range || 45)) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      applyPlayerDamage(
        mob.dmg || 9,
        mob.name || "遭遇戰敵軍",
        Math.random() < 0.25 ? "limb" : "torso",
        { isPve: true }
      );
    }
  }
}

function stepDungeonAi(now, dt) {
  if (!state.inDungeon || !state.dungeon) {
    stepFieldMobsAi(now, dt);
    return;
  }
  const dg = state.dungeon;
  if (dg.spectating) {
    if (dg.wipeEndAt > 0) {
      $("dg-wipe-overlay")?.classList.remove("hidden");
      if ($("dg-wipe-timer")) $("dg-wipe-timer").textContent = String(Math.max(0, Math.ceil((dg.wipeEndAt - now) / 1000)));
      if (now >= dg.wipeEndAt && !adState) { showToast("💀 搶救逾時，已撤出副本並恢復整備狀態", 2200); exitDungeon(false, true); }
    }
    return;
  }

  const curTeamCount = getDungeonTeamCount(now);
  if (curTeamCount > (dg.teamCount || 1)) {
    rescaleMobsForTeamCount(state.dungeonEnemies, dg.teamCount || 1, curTeamCount);
    dg.teamCount = curTeamCount;
    showToast(`👥 隊伍增至 ${curTeamCount} 人，敵軍強度已動態提升！`, 2000);
  }

  const aliveMobs = state.dungeonEnemies.filter((m) => m.hp > 0);
  if (aliveMobs.length === 0) {
    if (dg.modeId === "extraction") return;
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, dg.site.lat, dg.site.lng, dg.teamCount || 1, 1, now);
      showToast(`⚔️ 第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 2200);
      return;
    }
    if (dg.site?.isAirdrop && !dg.lootReady) { dg.lootReady = true; showToast("📦 守衛已肅清！請走近空投箱 5m 內開啟寶箱", 2600); return; }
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
      if (mob.hp / Math.max(1, mob.maxHp) <= 0.35 && !mob.enraged) { mob.enraged = true; showToast("🔥 首領進入狂暴狀態！移速與攻速提升！", 2200); }
      if (Array.isArray(mob.summonMarks) && mob.summonMarks.length > 0 && mob.hp / Math.max(1, mob.maxHp) <= mob.summonMarks[0]) {
        mob.summonMarks.shift();
        state.dungeonEnemies.push(...buildBossSummonMobs(dg.difficulty, mob.lat, mob.lng, dg.teamCount || 1, 1, now));
        showToast("⚠️ 首領召喚了增援部隊！", 2000);
      }
      if (mob.chargeEndAt && now >= mob.chargeEndAt) {
        mob.chargeEndAt = 0; mob.nextUltAt = now + 11000;
        applyPlayerDamage(mob.ultDmg || 55, `${mob.name}大招`, "torso", { isExplosive: true });
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) bossCharging = true;
      else if (now >= (mob.nextUltAt || 0) && picked.dist <= mob.range) { mob.chargeEndAt = now + 2200; bossCharging = true; }
    }
    if (!mob.chargeEndAt && now >= (mob.nextAttackAt || 0) && picked.dist <= mob.range) {
      mob.nextAttackAt = now + (mob.attackMs || 1500);
      if (mob.kind === "jammer") state.spreadDeg = Math.min(12, state.spreadDeg + 2.4);
      applyPlayerDamage(
        mob.dmg || 10,
        mob.name,
        mob.kind === "sniper" ? (Math.random() < 0.35 ? "head" : "torso") : (Math.random() < 0.25 ? "limb" : "torso"),
        { isExplosive: mob.kind === "flamer" || mob.kind === "grenadier" }
      );
    }
  }
  $("boss-warn-banner")?.classList.toggle("hidden", !bossCharging);
}

function startAdFlow(mode = "revive") {
  const daily = ensureDailyReset(state);
  if (mode === "revive" && daily.adReviveCount >= AD_REVIVE_DAILY_MAX) { showToast(`📺 今日廣告復活次數已用完 (${AD_REVIVE_DAILY_MAX}/${AD_REVIVE_DAILY_MAX})`, 1800); return; }
  const overlay = $("ad-overlay");
  if (!overlay) return;
  overlay.classList.remove("hidden");
  adState = { mode, total: 15, remain: 15 };
  if ($("ad-card-title")) $("ad-card-title").textContent = mode === "recover" ? "💰 30% 物資保險取回" : "🛡️ 戰場補給提示";
  if ($("ad-card-desc")) $("ad-card-desc").textContent = mode === "recover"
    ? "完整觀看後將依 (個人或全隊戰利品總價值 × 30%) ÷ 組隊人數 撥發補償戰爭信用並安全撤離。"
    : "完整觀看後即可立即以 50 HP、Armor 100 與 5 秒強制保護重返戰場。";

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
      } else { daily.adReviveCount += 1; revivePlayer(50, 100); }
    }
  }, 1000);
}

function cancelAdRevive() { if (adTimerId) { clearInterval(adTimerId); adTimerId = null; } adState = null; $("ad-overlay")?.classList.add("hidden"); }

function revivePlayer(hp = MAX_HP, riotHp = RIOT_MAX_HP) {
  const now = nowMs();
  state.hp = hp; state.armorHp = Math.max(state.armorHp, 100);
  state.lastDamagedAt = hp < MAX_HP ? now : 0;
  state.hpRegenActive = false;
  state.lastKillerTaunt = null;
  showDeathTauntCard(null);
  if (state.hasRiotShield || state.devTestMode) { state.riotHp = riotHp; state.riotBrokenUntil = 0; }
  state.deadUntil = 0;
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, now + FORCE_PROTECT_MS);
  if (state.inDungeon && state.dungeon) { state.dungeon.spectating = false; state.dungeon.wipeEndAt = 0; }
  $("death-overlay")?.classList.add("hidden"); $("dg-wipe-overlay")?.classList.add("hidden"); $("dg-spectate-bar")?.classList.add("hidden");
  playTone("loot");
  showToast(`✨ 已重返戰場！（${hp} HP · Armor ${state.armorHp} · 5 秒保護）`, 2200);
  updateHudDom(); syncSelf(true);
}

const DEV_BAG_PRESETS = [
  { tier: 1, maxWeight: 35, label: "T1 基礎腰包 (35kg)" }, { tier: 2, maxWeight: 50, label: "T2 突擊包 (50kg)" },
  { tier: 3, maxWeight: 68, label: "T3 行軍包 (68kg)" }, { tier: 4, maxWeight: 88, label: "T4 遠征囊 (88kg)" },
  { tier: 5, maxWeight: 105, label: "T5 外骨骼囊 (105kg)" },
];
const DEV_ARMOR_PRESETS = [
  { level: 0, maxHp: 0, label: "無防彈衣 (0)" }, { level: 1, maxHp: 140, label: "T1 戰術外套 (140)" },
  { level: 2, maxHp: 200, label: "T2 克維拉背心 (200)" }, { level: 3, maxHp: 330, label: "T4 防爆重甲 (330)" },
  { level: 4, maxHp: 420, label: "T5 外骨骼重甲 (420)" },
];

function captureTestVehicleSnapshot() {
  if (!state.testVehicleSnapshot) state.testVehicleSnapshot = { ...createVitalsSnapshot(), deaths: state.deaths };
}

function restoreTestVehicleSnapshot(reason = "測試載具結束") {
  clearTestVehicles();
  const s = state.testVehicleSnapshot;
  if (!s) return;
  applyVitalsSnapshot(s);
  if (typeof s.deaths === "number") state.deaths = s.deaths;
  state.deadUntil = 0; state.firing = false; state.riotActive = false; state.ironSightActive = false; state.testVehicleSnapshot = null;
  state.lastDamagedAt = 0; state.hpRegenActive = false;
  $("death-overlay")?.classList.add("hidden"); playTone("loot");
  showToast(`🧪 ${reason}：已立即回復測試前血量、護甲、護盾、彈藥與消耗品！`, 2600);
  updateHudDom();
}

function enterDevTestMode() {
  if (state.devTestMode) return;
  ensureApparelState(state);
  state.devBackupSnapshot = {
    coins: state.coins, points: state.points, ...createVitalsSnapshot(),
    bagTier: state.bagTier, maxBagWeight: state.maxBagWeight, hasRiotShield: state.hasRiotShield,
    ownedWeapons: state.ownedWeapons.slice(), loadoutIds: state.loadoutIds.slice(),
    equippedMods: JSON.parse(JSON.stringify(state.equippedMods || {})), ownedMods: state.ownedMods.slice(),
    ownedApparel: state.ownedApparel.slice(), equippedApparel: { ...state.equippedApparel },
    appearance: JSON.parse(JSON.stringify(state.appearance || DEFAULT_APPEARANCE)),
    revives: state.revives, techStones: state.techStones,
    craftParts: { ...ensureCraftPartsObj() }, tierBlueprints: { ...ensureTierBlueprints() }, brokenBlueprints: state.brokenBlueprints,
  };
  state.devTestMode = true;
  for (let i = 0; i < 3; i++) { const sw = getSlotWeapon(i); if (sw) state.ammo[i] = sw.mag; }
  state.riotHp = RIOT_MAX_HP; state.riotBrokenUntil = 0;
  showToast("🛠️ 測試者模式已開啟：備彈無限、全槍械配件與全服飾防具已解鎖", 2400);
}

function exitDevTestMode(silent = false) {
  if (!state.devTestMode) return;
  state.devTestMode = false; state.devGodMode = false;
  clearReloadState();
  const b = state.devBackupSnapshot;
  if (b) {
    state.coins = b.coins; state.points = b.points; applyVitalsSnapshot(b);
    state.bagTier = b.bagTier; state.maxBagWeight = b.maxBagWeight; state.hasRiotShield = b.hasRiotShield;
    state.ownedWeapons = b.ownedWeapons.slice(); state.loadoutIds = b.loadoutIds.slice();
    state.equippedMods = JSON.parse(JSON.stringify(b.equippedMods || {})); state.ownedMods = b.ownedMods.slice();
    if (Array.isArray(b.ownedApparel)) state.ownedApparel = b.ownedApparel.slice();
    if (b.equippedApparel) state.equippedApparel = { ...b.equippedApparel };
    if (b.appearance) state.appearance = JSON.parse(JSON.stringify(b.appearance));
    state.revives = b.revives; state.techStones = b.techStones;
    state.craftParts = { ...b.craftParts }; state.tierBlueprints = { ...b.tierBlueprints }; state.brokenBlueprints = b.brokenBlueprints;
    state.devBackupSnapshot = null;
  }
  state.weaponIdx = 0; state.ironSightActive = false; captureAcLedger();
  if (!silent) showToast("🛠️ 測試者模式已關閉：所有信用、榮譽、服飾與裝備已恢復原樣", 2400);
}

function setupChenTesterPanel() {
  const panel = $("dev-chen-panel");
  if (!panel) return;
  panel.classList.toggle("hidden", !state.isDevChen);
  if (!state.isDevChen) return;
  const curArmorLvl = state.maxArmorHp >= 420 ? 4 : (state.maxArmorHp >= 330 ? 3 : (state.maxArmorHp >= 200 ? 2 : (state.maxArmorHp >= 140 ? 1 : 0)));

  panel.innerHTML = `
    <div style="color:#fde047;font-weight:800;margin-bottom:4px;">🛠️ Chen 測試者模式（關閉即全數還原原存檔）</div>
    <label class="toggle-row" style="padding:4px 0;"><span>開啟全權限（無限備彈/全槍械配件與全服飾解鎖）</span><input id="chk-chen-test-mode" type="checkbox" ${state.devTestMode ? "checked" : ""} /></label>
    ${state.devTestMode ? `
      <label class="toggle-row" style="padding:4px 0;"><span>✨ 無敵模式（不受到任何傷害）</span><input id="chk-chen-god-mode" type="checkbox" ${state.devGodMode ? "checked" : ""} /></label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0;font-size:11.5px;">
        <label>🎒 背包等級<select id="sel-chen-bag" class="mini-select" style="width:100%;margin-top:2px;">${DEV_BAG_PRESETS.map((b) => `<option value="${b.tier}" ${state.bagTier === b.tier ? "selected" : ""}>${b.label}</option>`).join("")}</select></label>
        <label>🪖 頭盔等級<select id="sel-chen-helmet" class="mini-select" style="width:100%;margin-top:2px;"><option value="0" ${state.helmetTier === 0 ? "selected" : ""}>無頭盔</option><option value="1" ${state.helmetTier === 1 ? "selected" : ""}>T1 (60)</option><option value="2" ${state.helmetTier === 2 ? "selected" : ""}>T2 (100)</option><option value="3" ${state.helmetTier === 3 ? "selected" : ""}>T3 (150)</option></select></label>
        <label style="grid-column:1/-1;">🛡️ 防彈衣等級<select id="sel-chen-armor" class="mini-select" style="width:100%;margin-top:2px;">${DEV_ARMOR_PRESETS.map((a) => `<option value="${a.level}" ${curArmorLvl === a.level ? "selected" : ""}>${a.label}</option>`).join("")}</select></label>
      </div>` : ""}
    <div class="dg-tool-row" style="margin:4px 0 0 0;">
      <button type="button" class="btn-mini" id="btn-chen-spawn-pickup">🛻 武裝皮卡</button>
      <button type="button" class="btn-mini" id="btn-chen-spawn-ugv">🤖 無人戰車</button>
      <button type="button" class="btn-mini" id="btn-chen-spawn-humvee">🚙 悍馬車</button>
      <button type="button" class="btn-mini accent" id="btn-chen-spawn-apc">🚜 裝甲車</button>
      <button type="button" class="btn-mini accent" id="btn-chen-spawn-ifv">🚜 機砲步戰車</button>
      <button type="button" class="btn-mini gold" id="btn-chen-spawn-tank">🛡️ 主戰坦克</button>
      <button type="button" class="btn-mini gold" id="btn-chen-spawn-heli">🚁 武裝直升機</button>
    </div>`;

  panel.querySelector("#chk-chen-test-mode")?.addEventListener("change", (e) => {
    if (e.target.checked) enterDevTestMode(); else exitDevTestMode(false);
    setupChenTesterPanel(); syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
  });
  panel.querySelector("#chk-chen-god-mode")?.addEventListener("change", (e) => {
    state.devGodMode = Boolean(e.target.checked); if (state.devGodMode) state.hp = MAX_HP;
    showToast(state.devGodMode ? "✨ 已開啟無敵模式（免疫所有傷害）" : "⚔️ 已關閉無敵模式", 1500); updateHudDom();
  });
  panel.querySelector("#sel-chen-bag")?.addEventListener("change", (e) => {
    const pick = DEV_BAG_PRESETS.find((b) => b.tier === Number(e.target.value)) || DEV_BAG_PRESETS[0];
    state.bagTier = pick.tier; state.maxBagWeight = pick.maxWeight; showToast(`🎒 測試背包已調整為 ${pick.label}`, 1400); updateHudDom();
  });
  panel.querySelector("#sel-chen-helmet")?.addEventListener("change", (e) => {
    const t = Number(e.target.value) || 0;
    if (t <= 0) { state.helmetTier = 0; state.helmetHp = 0; state.helmetMaxHp = 0; }
    else { const hm = HELMET_TIERS[t] || HELMET_TIERS[1]; state.helmetTier = t; state.helmetMaxHp = hm.maxHp; state.helmetHp = hm.maxHp; }
    showToast(`🪖 測試頭盔已調整為 ${t > 0 ? `T${t}` : "無"}`, 1400); updateHudDom();
  });
  panel.querySelector("#sel-chen-armor")?.addEventListener("change", (e) => {
    const pick = DEV_ARMOR_PRESETS.find((a) => a.level === Number(e.target.value)) || DEV_ARMOR_PRESETS[2];
    state.maxArmorHp = pick.maxHp || MAX_ARMOR_HP; state.armorHp = pick.maxHp; showToast(`🛡️ 測試防彈衣已調整為 ${pick.label}`, 1400); updateHudDom();
  });

  const bindSpawnVeh = (btnId, kind, distM) => {
    panel.querySelector(btnId)?.addEventListener("click", () => {
      captureTestVehicleSnapshot();
      spawnArmoredVehicle(kind, state.lat, state.lng, state.heading, distM, { isTestEntity: true });
      closeAllModals();
    });
  };
  bindSpawnVeh("#btn-chen-spawn-pickup", "pickup", 22);
  bindSpawnVeh("#btn-chen-spawn-ugv", "ugv", 20);
  bindSpawnVeh("#btn-chen-spawn-humvee", "humvee", 22);
  bindSpawnVeh("#btn-chen-spawn-apc", "apc", 24);
  bindSpawnVeh("#btn-chen-spawn-ifv", "ifv", 26);
  bindSpawnVeh("#btn-chen-spawn-tank", "tank", 28);
  bindSpawnVeh("#btn-chen-spawn-heli", "heli", 32);
}

function syncDungeonMapPins() { setDungeonMarkers(buildDungeonMapMarkers(state, (site) => openDungeonSiteModal(site), nowMs())); }

async function syncSelf(force = false, fastFire = false) {
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return;
  verifyAntiTamperIntegrity();
  const now = nowMs();
  const minInterval = fastFire ? 350 : 1800;
  if (!force && now - lastSyncMs < minInterval) { state.syncSkipped += 1; return; }
  lastSyncMs = now;
  ensureApparelState(state);
  const npcSafe = isNpcSafeModeActive();
  const inExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const extractionSiteId = inExtraction ? String(state.dungeon?.site?.id || "") : "";
  const inIndoorCqb = state.aiMode === "indoor";
  const effectiveFloor = inIndoorCqb ? state.floor : 1;
  const curW = getCurrentWeapon();
  const weaponModel = state.riotActive ? (getSlotWeapon(2)?.modelId || "pistol") : (curW?.modelId || "rifle");
  const groundElevVal = Number.isFinite(state.groundElev) ? Number(state.groundElev) : null;

  try {
    const rawPayload = state.devTestMode
      ? {
          uid: state.uid, sessionId: state.sessionId, codename: state.codename, online: state.inGame,
          lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)), accuracy: Math.round(state.accuracy),
          groundElev: groundElevVal,
          heading: Math.round(state.heading), floor: effectiveFloor, moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          hp: Math.round(state.hp), armorHp: Math.round(state.armorHp),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), bagTier: state.bagTier,
          riotActive: state.riotActive, riotHp: Math.round(state.riotHp),
          weaponModel, lastFireAt: state.lastFireAt, fireSeq: state.fireSeq,
          shieldOn: isProtectionActive(now) || npcSafe, npcSafe, inExtraction, extractionSiteId, inIndoorCqb,
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking),
          clothingSig: state.clothingSig || null,
          killTaunt: state.killTaunt || null,
          appearance: state.appearance, lastSeenMs: now,
        }
      : {
          uid: state.uid, sessionId: state.sessionId, codename: state.codename, boundCodename: state.boundCodename || "",
          online: state.inGame, lat: Number(state.lat.toFixed(6)), lng: Number(state.lng.toFixed(6)),
          accuracy: Math.round(state.accuracy), groundElev: groundElevVal,
          heading: Math.round(state.heading), floor: effectiveFloor,
          moveState: state.moveState, speedKmh: Math.round(state.speedKmh),
          hp: Math.round(state.hp), armorHp: Math.round(state.armorHp), maxArmorHp: Math.round(state.maxArmorHp || MAX_ARMOR_HP),
          helmetTier: state.helmetTier, helmetHp: Math.round(state.helmetHp), helmetMaxHp: Math.round(state.helmetMaxHp),
          hasRiotShield: Boolean(state.hasRiotShield),
          kills: state.kills, deaths: state.deaths, points: Math.max(0, Math.floor(state.points)), coins: Math.max(0, Math.floor(state.coins)),
          starterClaimed: state.starterClaimed, starterMigratedV92: true, rockets: state.rockets, revives: state.revives,
          lotteryTicketMonth: state.lotteryTicketMonth || "", inv: state.inv,
          quickThrowables: state.quickThrowables, quickSupplies: ensureQuickSupplies(state),
          daily: state.daily || null, bagTier: state.bagTier, maxBagWeight: state.maxBagWeight,
          lootBag: state.lootBag.slice(0, 60), stash: state.stash.slice(0, STASH_MAX_SLOTS),
          appearance: state.appearance, ownedApparel: state.ownedApparel, equippedApparel: state.equippedApparel,
          clothingSig: state.clothingSig || null,
          killTaunt: state.killTaunt || null,
          ownedWeapons: state.ownedWeapons, loadoutIds: state.loadoutIds, equippedMods: state.equippedMods, ownedMods: state.ownedMods,
          ammoReserve: state.ammoReserve, blueprints: state.blueprints, uniBlueprints: state.uniBlueprints,
          tierBlueprints: ensureTierBlueprints(), brokenBlueprints: Math.max(0, Number(state.brokenBlueprints || 0)),
          craftParts: ensureCraftPartsObj(), parts: state.parts, craftMats: state.craftMats,
          techStones: Math.max(0, Math.floor(state.techStones)),
          weaponModel, lastFireAt: state.lastFireAt, fireSeq: state.fireSeq,
          shieldOn: isProtectionActive(now) || npcSafe, npcSafe, inExtraction, extractionSiteId, inIndoorCqb,
          riotActive: state.riotActive, riotHp: Math.round(state.riotHp),
          inCover: Boolean(state.inCover), peeking: Boolean(state.peeking), deadUntil: state.deadUntil,
          partyCode: state.partyCode, partyKey: state.partyKey, partyJoinedAt: state.partyJoinedAt,
          partyLeaderUid: state.partyLeaderUid, partyLeaderUpdatedAt: state.partyLeaderUpdatedAt,
          integritySig: makeIntegritySig(), lastSeenMs: now,
        };
    await fb.setDoc(fb.doc(db, "players", state.uid), sanitizeForFirestore(rawPayload), { merge: true });
    state.lastSyncErr = "";
  } catch (err) {
    state.lastSyncErr = String(err?.code || err?.message || "sync_failed").slice(0, 40);
  }
}

async function sendPvpHitEvent(targetUid, dmg, isHeadshot, hitZone = "torso", extra = {}) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid) return;
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  const fromInIndoorCqb = state.aiMode === "indoor";
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "damage",
      fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      dmg, headshot: Boolean(isHeadshot), hitZone,
      weaponName: String(extra.weaponName || "").slice(0, 24),
      isExplosive: Boolean(extra.isExplosive),
      fromInExtraction, fromExtractionSiteId, fromInIndoorCqb, ts: nowMs(),
    });
  } catch (_) {}
}

async function sendPvpFlashEvent(targetUid, lat, lng) {
  if (!db || !fb?.addDoc || !fb?.collection || !targetUid) return;
  const fromInExtraction = Boolean(state.inDungeon && state.dungeon?.modeId === "extraction");
  const fromExtractionSiteId = fromInExtraction ? String(state.dungeon?.site?.id || "") : "";
  const fromInIndoorCqb = state.aiMode === "indoor";
  try {
    await fb.addDoc(fb.collection(db, "hit_events"), {
      eventType: "flash",
      fromUid: state.uid, fromName: state.codename, toUid: targetUid,
      lat, lng,
      fromInExtraction, fromExtractionSiteId, fromInIndoorCqb, ts: nowMs(),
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
      const seenAge = Math.abs(now - (d.lastSeenMs || 0));
      if (chg.type === "removed" || !d.online || seenAge > CLOCK_SKEW_GRACE_MS) {
        state.enemies.delete(d.uid);
        return;
      }
      const prev = state.enemies.get(d.uid);
      const firedNow = prev && d.fireSeq && d.fireSeq !== prev.fireSeq;
      state.enemies.set(d.uid, {
        ...d,
        dispLat: prev?.dispLat ?? d.lat,
        dispLng: prev?.dispLng ?? d.lng,
        localReceivedAt: now,
        localFireUntil: firedNow ? (now + 750) : (prev?.localFireUntil || 0),
        localFireTracerAt: firedNow ? now : (prev?.localFireTracerAt || 0),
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
        if ((ev.ts || 0) < (state.loginTs - CLOCK_SKEW_GRACE_MS) || isNpcSafeModeActive()) return;
        if (!isSameExtractionPlane(ev.fromInExtraction, ev.fromExtractionSiteId)) return;
        if (!isSameIndoorCqbPlane(ev.fromInIndoorCqb)) return;

        if (ev.eventType === "flash") {
          const now = nowMs();
          if (isProtectionActive(now)) return;
          const d = distMeters(state.lat, state.lng, ev.lat ?? state.lat, ev.lng ?? state.lng);
          if (d <= FLASH_RADIUS_M) {
            playTone("flash");
            if (Math.abs(diffDeg(bearingDeg(state.lat, state.lng, ev.lat ?? state.lat, ev.lng ?? state.lng), state.heading)) < 105) {
              const factor = clamp(1 - (d / FLASH_RADIUS_M) * 0.45, 0.45, 1);
              state.flashBlindUntil = Math.max(state.flashBlindUntil, now + Math.round(FLASH_BLIND_MS * factor));
              showToast(`⚡ 遭 ${ev.fromName || "特勤"} 的閃光彈致盲！`, 1800);
            } else {
              showToast("😎 已背對閃光彈，成功閃避致盲！", 1400);
            }
          }
          return;
        }

        applyPlayerDamage(
          ev.dmg || 15,
          ev.fromName || "敵方特勤",
          ev.hitZone || (ev.headshot ? "head" : "torso"),
          {
            isPvp: true,
            isExplosive: Boolean(ev.isExplosive),
            fromUid: ev.fromUid || "",
            weaponName: ev.weaponName || "",
          }
        );
      });
    }, () => {});
  } catch (_) {}
}

function handleToggleShieldButton() {
  const now = nowMs();
  if (state.vehicleShieldOn) { showToast("🚗 載具移動保護中（40~180 km/h），降速後自動解除", 1600); return; }
  if (now < state.forcedShieldUntil) { showToast(`🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s），無法關閉`, 1600); return; }
  if (!state.shieldOn) {
    if (state.inDungeon) { showToast("🚫 副本進行中禁止開啟自動保護裝置", 1800); return; }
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
  const mt = (!state.inDungeon && !state.tutorial?.active) ? getActiveMissionTracker(state, now) : null;
  if (!mt) {
    box.classList.add("hidden");
    return;
  }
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
    el.textContent = "🎮 手把狀態：未偵測到手把（配對後按任意鍵即自動啟用，支援雙分離 Joy-Con 自動合併）";
  } else {
    const modeTag = status.isSplitDual
      ? "雙分離手把已合併"
      : (status.isMiniPad ? "單手迷你模式" : "標準手把模式");
    el.textContent = `🎮 已連線：${status.names.join(" + ")}（${modeTag}）`;
  }
}

function updateHudDom() {
  const now = nowMs();
  if ($("player-name")) {
    const devTag = state.devTestMode ? (state.devGodMode ? " ✨" : " 🛠️") : "";
    $("player-name").textContent = (state.helmetHp > 0 ? `${state.codename} 🪖` : state.codename) + devTag;
  }

  const maxArm = state.maxArmorHp || MAX_ARMOR_HP;
  if ($("hp-num")) $("hp-num").textContent = `${Math.round(state.hp)}/${MAX_HP}${state.hpRegenActive ? " 💚" : ""}`;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, MAX_HP)}%`;
  if ($("hud-armor-num")) $("hud-armor-num").textContent = `${Math.round(state.armorHp ?? 0)}/${maxArm}`;
  if ($("hud-armor-fill")) $("hud-armor-fill").style.width = `${clamp(((state.armorHp ?? 0) / Math.max(1, maxArm)) * 100, 0, 100)}%`;

  const covPill = $("hud-cover-pill");
  if (covPill) {
    if (state.aiMode === "indoor") { covPill.className = "cover-pill"; covPill.textContent = "🏠 室內CQB"; }
    else if (state.inCover && !state.peeking) { covPill.className = "cover-pill"; covPill.textContent = "🧱 隱蔽"; }
    else if (state.peeking) { covPill.className = "cover-pill peeking"; covPill.textContent = "👀 露頭"; }
    else covPill.className = "cover-pill hidden";
  }
  $("cover-banner")?.classList.toggle("hidden", !(state.coverSystemEnabled && state.aiMode !== "indoor" && state.inCover && !state.peeking));

  const bagSum = getLootBagSummary(state);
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

  $("floor-ctrl-wrap")?.classList.toggle("hidden", state.aiMode !== "indoor");
  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;

  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS 室內";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;

  const daily = ensureDailyReset(state);
  const skRem = Math.max(0, SKIRMISH_DAILY_MAX - Number(daily.skirmishCount || 0));
  const skBtn = $("btn-skirmish");
  if (skBtn) {
    const skBusy = isSkirmishActive() || state.inDungeon;
    skBtn.classList.toggle("hidden", Boolean(state.inDungeon));
    skBtn.classList.toggle("exhausted", !state.devTestMode && skRem <= 0);
    skBtn.disabled = skBusy || (!state.devTestMode && skRem <= 0);
    skBtn.textContent = isSkirmishActive()
      ? "⚡ 遭遇戰進行中"
      : `⚡ 遭遇戰 (${state.devTestMode ? "∞" : `${skRem}/${SKIRMISH_DAILY_MAX}`})`;
  }

  const hasShieldAccess = state.hasRiotShield || state.devTestMode;
  $("ctrl-riot-wrap")?.classList.toggle("empty-slot", !hasShieldAccess);
  const riotPill = $("riot-pill");
  if (riotPill && hasShieldAccess) {
    const broken = now < state.riotBrokenUntil || state.riotHp <= 0;
    riotPill.classList.toggle("broken", broken);
    riotPill.textContent = broken ? `💥 破盾 ${fmtMMSS(Math.max(0, state.riotBrokenUntil - now))}` : `🛡️ ${Math.round(state.riotHp)}/${RIOT_MAX_HP}`;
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

  const activeG = state.heldThrowable || state.lastThrowableType || "flash";
  const gIconMap = { flash: "⚡", smoke: "💨", frag: "💣" }, gLblMap = { flash: "閃光", smoke: "煙霧", frag: "手榴彈" };
  if ($("radial-gadget-icon")) $("radial-gadget-icon").textContent = gIconMap[activeG] || "⚡";
  if ($("radial-gadget-lbl")) $("radial-gadget-lbl").textContent = state.heldThrowable ? (gLblMap[state.heldThrowable] || "道具") : "道具";
  if ($("radial-gadget-cnt")) $("radial-gadget-cnt").textContent = fmtQ(qt[activeG]);
  $("btn-radial-gadget")?.classList.toggle("frag-armed", Boolean(state.heldThrowable));
  if ($("fan-cnt-smoke")) $("fan-cnt-smoke").textContent = fmtQ(qt.smoke);
  if ($("fan-cnt-frag")) $("fan-cnt-frag").textContent = fmtQ(qt.frag);
  if ($("fan-cnt-flash")) $("fan-cnt-flash").textContent = fmtQ(qt.flash);

  const shieldActive = isProtectionActive(now), manualUnlock = isManualUnlockableShield(now), npcSafe = isNpcSafeModeActive();
  const btnShieldSet = $("btn-toggle-shield");
  if (btnShieldSet) {
    if (state.vehicleShieldOn) { btnShieldSet.disabled = true; btnShieldSet.textContent = `🚗 載具自動保護中 (${Math.round(state.speedKmh)} km/h)`; }
    else if (now < state.forcedShieldUntil) { btnShieldSet.disabled = true; btnShieldSet.textContent = `🛡️ 強制保護中（剩 ${Math.ceil((state.forcedShieldUntil - now) / 1000)}s）`; }
    else if (state.inDungeon) { btnShieldSet.disabled = true; btnShieldSet.textContent = "🔒 自動保護（副本中禁止開啟）"; }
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
    } else if (npcSafe) {
      shieldBanner.classList.remove("hidden");
      shieldBanner.textContent = "💬 NPC 對話／任務進行中 · PvP 免互射保護";
    } else shieldBanner.classList.add("hidden");
  }

  updateMissionTrackerDom(now);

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
        : (state.actionFx?.endAt > now
          ? (state.actionFx.type === "plate" ? "換板中..." : "注射中...")
          : (state.equipUntil > now
            ? "切槍中..."
            : (isPumpCanInterrupt
              ? "點擊可開火"
              : (state.reloadingUntil > now
                ? "換彈中..."
                : (state.heldThrowable
                  ? `${state.throwPreviewDist}m`
                  : (isLauncherMode
                    ? `${state.launcherPreviewDist}m`
                    : (curW.auto ? "長按連發" : "單發點擊")))))));
    }
  }

  // ── v10.5 瞄準鏡／機械瞄準按鈕與黑框顯示（狙擊/射手/火箭/榴彈維持原版） ──
  const zoom = getCurrentZoom(), scopeBtn = $("btn-scope");
  const ironEligible = canUseIronSight(curW);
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
      const aliveCnt = state.dungeonEnemies.filter((m) => m.hp > 0).length;
      const tTag = (state.dungeon.teamCount || 1) > 1 ? ` · 👥${state.dungeon.teamCount}人` : "";
      if (state.dungeon.modeId === "extraction") {
        const cyc = getExtractionCycleInfo(now, state.dungeon.site?.id);
        const warnPart = cyc.warnText ? ` · ⏰ ${cyc.warnText}` : "";
        $("dg-banner-text").textContent = `${state.dungeon.variant.icon} ${cyc.label}${tTag} · 無限回合 · 場上 ${aliveCnt} 隻${warnPart}`;
      } else {
        $("dg-banner-text").textContent = `${state.dungeon.variant.icon} ${state.dungeon.variant.label}${tTag} · 第 ${state.dungeon.wave}/${state.dungeon.maxWaves} 波 · 剩 ${aliveCnt} 隻`;
      }
    }
  }

  const isDeadPvp = !state.inDungeon && now < state.deadUntil;
  const isTauntPreview = now < (state.tauntPreviewUntil || 0);
  $("death-overlay")?.classList.toggle("hidden", !isDeadPvp && !isTauntPreview);
  if (isDeadPvp && $("death-timer")) $("death-timer").textContent = fmtMMSS(state.deadUntil - now);
  else if (isTauntPreview && $("death-timer")) $("death-timer").textContent = "預覽中";

  const adRem = Math.max(0, AD_REVIVE_DAILY_MAX - daily.adReviveCount);
  if ($("btn-use-revive")) $("btn-use-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
  if ($("btn-ad-revive")) $("btn-ad-revive").textContent = `📺 看廣告復活（今日剩 ${adRem}/${AD_REVIVE_DAILY_MAX}）`;
  if ($("btn-dg-wipe-revive")) $("btn-dg-wipe-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
  if ($("btn-dg-wipe-ad")) $("btn-dg-wipe-ad").textContent = `📺 看廣告復活（今日剩 ${adRem}/${AD_REVIVE_DAILY_MAX}）`;

  const dgStats = getDungeonStats();
  if ($("set-dg-status")) $("set-dg-status").textContent = `${dgStats.osmStatus} · 載具 ${dgStats.v9Vehicles} / NPC ${dgStats.v9Npcs} / 寶箱 ${dgStats.v9Crates}`;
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
        if (auth.currentUser && auth.currentUser.isAnonymous) {
          guestUid = auth.currentUser.uid;
        } else {
          const cred = await fb.signInAnonymously(auth);
          guestUid = cred?.user?.uid || "";
        }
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
  const lockCheck = checkDeviceLoginLock(isGoogle, state.uid, candidateName);
  if (!lockCheck.ok) { if (isGoogle && auth && fb?.signOut) try { await fb.signOut(auth); } catch (_) {} showLobbyError(lockCheck.error); return; }

  const { cloudClaimed } = await loadCloudProfile(state.uid);
  const nameCheck = await verifyAndBindCodename(isGoogle, state.uid, candidateName);
  if (!nameCheck.ok) { if (isGoogle && auth && fb?.signOut) try { await fb.signOut(auth); } catch (_) {} showLobbyError(nameCheck.error); return; }

  state.codename = nameCheck.codename;
  state.isDevChen = state.codename.trim().toLowerCase() === "chen";
  state.devTestMode = false; state.devGodMode = false; state.devBackupSnapshot = null; state.testVehicleSnapshot = null; state.testRoadSnapshot = null;
  state.isGoogle = isGoogle; state.sessionId = generateSessionId(); state.loginTs = nowMs(); state.acViolations = 0;
  state.lastDamagedAt = 0; state.hpRegenActive = false; state.floor = 1; state.ironSightActive = false; state.splitAimSpreadDeg = 0;
  state.forcedShieldUntil = state.loginTs + FORCE_PROTECT_MS;
  coverAmbientMean = null; coverDarkStreak = 0;

  if (partyCheck.partyCode) {
    const pKey = await buildPartyKey(partyCheck.partyCode, partyCheck.partyPass);
    const joinRes = await validatePartyJoin(db, fb, state.uid, partyCheck.partyCode, pKey, ACTIVE_WINDOW_MS, state.loginTs);
    if (!joinRes.ok) { showLobbyError(`⚠️ ${joinRes.error}`); return; }
    state.partyCode = partyCheck.partyCode; state.partyPass = partyCheck.partyPass; state.partyKey = pKey; state.partyJoinedAt = state.loginTs;
  } else { state.partyCode = ""; state.partyPass = ""; state.partyKey = ""; }

  saveDeviceLoginLock(isGoogle, state.uid, state.codename);
  $("boot-error-box")?.classList.add("hidden");
  claimStarterCoins(state, isGoogle, cloudClaimed);
  ensureDailyReset(state); ensureCraftPartsObj(); ensureQuickSupplies(state); ensureApparelState(state); ensureLocalMedkits(); captureAcLedger();
  renderTauntSettingsUi();

  state.inGame = true;
  $("login-screen")?.classList.remove("active"); $("game-screen")?.classList.add("active");
  setupChenTesterPanel();
  showToast(
    state.isDevChen
      ? "🛠️ 歡迎 Chen！剛上線強制開啟 5 秒自動保護，可於「⚙️ 設定」啟用測試權限"
      : "🛡️ 已部署至戰場！剛上線強制開啟 5 秒自動保護（隨時可按右上角「⚡ 遭遇戰」開打）",
    2800
  );

  syncDistanceWheelPanel(); renderWeaponStrip(); renderSupplyStrip(); syncAiModeUi(); updateHudDom();
  await syncSelf(true);
  attachSessionGuard(); attachExchangeListeners(db, fb);
  startCamera(); startOrientationSensors(); startGpsWatch();
  refreshGroundElevation(state.lat, state.lng, true);
  attachPlayersListener(); attachHitEventsListener(); attachDungeonSlotListener(db, fb);
  refreshNearbyParkSites(state.lat, state.lng, false).then(() => syncDungeonMapPins());
  startTutorial(false);

  if (pendingCqbInvite) {
    pendingCqbInvite = false;
    setTimeout(() => { if (state.inGame && !state.inDungeon) setAiVisionMode("indoor"); }, 800);
  }
}

async function logoutToLobby(isKicked = false) {
  if (state.vrMode) setVrMode(false, false);
  resetSplitAim(state);
  if (state.devTestMode) exitDevTestMode(true);
  if (state.testVehicleSnapshot) restoreTestVehicleSnapshot("登出取消測試");
  if (state.testRoadSnapshot) restoreTestRoadSnapshot(false);
  state.inGame = false; state.firing = false; state.riotActive = false; state.rocketEquipped = false;
  state.heldThrowable = null; state.fragEquipped = false; state.actionFx = null; state.ironSightActive = false; state.splitAimSpreadDeg = 0;
  state.aiMode = "off"; state.aiEnabled = false; state.aiBoxes = []; state.aiCrowdWarn = false;
  state.floor = 1; state.hpRegenActive = false; state.tauntPreviewUntil = 0;
  clearReloadState();
  syncAiModeUi();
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

  stepGamepad(state, dt, now);

  if (state.devTestMode && state.devGodMode) { state.hp = MAX_HP; state.deadUntil = 0; }
  if (state.testVehicleSnapshot && !state.inDungeon && (state.hp <= 0 || state.deadUntil > now)) restoreTestVehicleSnapshot("測試載具戰敗");
  if (state.actionFx && now >= state.actionFx.endAt) state.actionFx = null;

  const canRegenHp = state.hp > 0 && state.hp < MAX_HP
    && now >= state.deadUntil
    && !(state.inDungeon && state.dungeon?.spectating)
    && (now - (state.lastDamagedAt || 0) >= HP_REGEN_DELAY_MS);
  if (canRegenHp) {
    state.hpRegenActive = true;
    state.hp = Math.min(MAX_HP, state.hp + HP_REGEN_PER_SEC * dt);
    if (state.hp >= MAX_HP) {
      state.hp = MAX_HP;
      state.hpRegenActive = false;
      syncSelf(true);
    }
  } else {
    state.hpRegenActive = false;
  }

  sampleCoverCamera(now); stepPersonAiDetection(now);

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
      if (cur < w.mag && avail > 0) {
        state.ammo[state.weaponIdx] = cur + 1;
        if (!state.devTestMode) state.ammoReserve[w.ammo] = avail - 1;
        playReloadStage(isGlShell ? "gl_shell_in" : "shell_in");
      }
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

  if ((state.hasRiotShield || state.devTestMode) && state.riotHp <= 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0; state.riotHp = RIOT_MAX_HP;
    showToast("🛡️ 防爆盾冷卻完畢，耐久已自動回復 (300/300)", 2200);
  } else if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) state.riotBrokenUntil = 0;
  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) state.forcedShieldUntil = 0;

  if (state.heldThrowable) {
    const sol = computeThrowSolution(state.heldThrowable, now, false);
    state.throwPreviewDist = sol.distM; state.throwLockedName = sol.lockedName;
  } else if (state.rocketEquipped || isLauncherWeapon(w)) {
    const lSol = computeLauncherSolution(w, now);
    state.launcherPreviewDist = lSol.distM;
    state.launcherLockedName = lSol.lockedName;
    state.rocketDist = lSol.distM;
  }

  if (!state.vehicleShieldOn && (state.speedKmh >= 7.5 || now < state.accelRunUntil)) state.moveState = "run";
  else if (!state.vehicleShieldOn && (state.speedKmh >= 1.8 || now < state.movingUntil || now < state.accelMoveUntil)) state.moveState = "walk";
  else state.moveState = "idle";

  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 3.8);
  const targetMoveMult = state.moveState === "run" ? 1.58 : (state.moveState === "walk" ? 1.34 : 1.0);
  state.moveSpreadMult += (targetMoveMult - state.moveSpreadMult) * Math.min(1, dt * 6);

  const bagSum = getLootBagSummary(state);
  state.swayMult = Number(((state.hp < 35 ? 1.45 : 1) * (bagSum.pct >= 100 ? 1.6 : (bagSum.pct >= 75 ? 1.28 : 1)) * (now < (state.sedativeUntil || 0) ? 0.5 : 1) * (now < (state.crippledUntil || 0) ? 1.35 : 1)).toFixed(2));

  if (state.firing) fireOneShot();

  if (now - lastSyncMs >= 2500) syncSelf(false);
  if (now - lastEnemyPruneMs >= 5000) {
    lastEnemyPruneMs = now;
    state.enemies.forEach((e, uid) => {
      const localAge = now - (e.localReceivedAt || 0);
      const clockAge = Math.abs(now - (e.lastSeenMs || 0));
      if (!e.online || (localAge > ACTIVE_WINDOW_MS && clockAge > ACTIVE_WINDOW_MS)) {
        state.enemies.delete(uid);
      }
    });
  }

  state.enemies.forEach((e) => {
    e.dispLat = (e.dispLat ?? e.lat) + (e.lat - (e.dispLat ?? e.lat)) * Math.min(1, dt * 8);
    e.dispLng = (e.dispLng ?? e.lng) + (e.lng - (e.dispLng ?? e.lng)) * Math.min(1, dt * 8);
  });

  stepProjectiles(now); stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now);
  stepDungeonAi(now, dt); stepV9Scene(state, now, dt);

  if ($("riot-overlay")) $("riot-overlay").style.opacity = state.riotActive ? "1" : "0";
  if ($("hurt-overlay")) $("hurt-overlay").style.opacity = now < state.hurtUntil ? "1" : "0";
  if ($("flash-overlay")) $("flash-overlay").style.opacity = now < state.flashBlindUntil ? String(clamp((state.flashBlindUntil - now) / FLASH_BLIND_MS, 0, 1)) : "0";
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= SMOKE_RADIUS_M) ? "0.94" : "0";

  const sites = getAllDungeonSites();
  renderArFrame({
    state, now, dt, weapon: w, zoom: getCurrentZoom(), acLock: getAcLockState(),
    isSpectating: Boolean(state.inDungeon && state.dungeon?.spectating),
    medkitPickupM: MEDKIT_PICKUP_M, medkitHeal: MEDKIT_HEAL,
    riotMaxHp: RIOT_MAX_HP, rocketBlastM: ROCKET_BLAST_M, calcRocketDamage, dungeonSites: sites,
  });
  if (!state.vrMode) drawRadar(state, now, ROCKET_BLAST_M, sites, w);
  updateSupplyAndBuffTimers(state, now);
  if (isTacMapOpen()) updateTacMap(state, false);

  if (Math.floor(ts / 250) !== Math.floor((ts - dt * 1000) / 250)) { verifyAntiTamperIntegrity(); updateHudDom(); }
}

function bindRadialOrigins() {
  const supFan = $("radial-supply-fan");
  const adrSubFan = $("radial-adr-subfan");
  const gadFan = $("radial-gadget-fan");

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
          best.classList.add("hover-active");
          hoveredItem = best;
          if (subFanEl) {
            const isAdrGroup = best.dataset.supply === "adr_group";
            const isAdrSub = best.classList.contains("adr-sub-item");
            if (isAdrGroup || isAdrSub) {
              subFanEl.classList.remove("hidden");
              if (isAdrSub) fanEl.querySelector('[data-supply="adr_group"]')?.classList.add("hover-active");
            } else {
              subFanEl.classList.add("hidden");
            }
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

    originBtn.addEventListener("pointermove", (e) => {
      if (activePointerId !== e.pointerId || !opened) return;
      pickItemAt(e.clientX, e.clientY);
    });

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
      const pick = ["adrA", "adrB", "adrC"].find((k) => Number(qs[k] || 0) > 0) || "adrA";
      triggerSupplyAction(pick);
    } else if (supId) triggerSupplyAction(supId);
  });

  bindArcControl($("btn-radial-gadget"), gadFan, null, () => {
    if (state.heldThrowable) {
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true);
      syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    } else equipThrowable(state.lastThrowableType || "flash");
  }, (el) => { if (el.dataset.gadget) equipThrowable(el.dataset.gadget); });
}

// ── 供手把與觸控共用的快捷操作函式 ──
function cycleWeaponSlot() {
  if (state.riotActive) { showToast("🛡️ 舉盾狀態下僅能使用副武器", 1300); return; }
  const heavyLock = isHeavyWeapon(getSlotWeapon(0));
  const order = heavyLock ? [0, 2] : [0, 1, 2];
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
    state.ironSightActive = !state.ironSightActive;
    state.scopeIdx = 0;
    if (state.ironSightActive) resetSplitAim(state);
    playReloadStage(state.ironSightActive ? "scope_in" : "scope_out");
    updateHudDom();
    return;
  }
  state.ironSightActive = false;
  if (w.cat === "shotgun" || w.scopes.length <= 1) return;
  state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
  if (state.scopeIdx > 0) resetSplitAim(state);
  playReloadStage(state.scopeIdx > 0 ? "scope_in" : "scope_out");
  updateHudDom();
}

// ── v10.5.2 智慧多目標互動分流（1 個目標直接執行；2 個以上彈出清單供搖桿選擇） ──
function triggerPrimaryContextInteract() {
  const now = nowMs();
  const actions = [];

  const addBtnAction = (id, fallbackLabel) => {
    const el = $(id);
    if (el && !el.classList.contains("hidden") && !el.disabled) {
      actions.push({ label: (el.textContent || fallbackLabel).trim(), run: () => el.click() });
    }
  };

  addBtnAction("btn-extract-now", "🚪 安全撤離");
  addBtnAction("btn-open-airdrop", "📦 開啟空投寶箱");
  addBtnAction("btn-context-action", "💬 NPC 對話／任務");
  addBtnAction("btn-context-crate", "📦 開啟戰利品箱");
  addBtnAction("btn-pickup-med", "💚 拾取醫療包");

  if (!state.inDungeon && now >= state.deadUntil) {
    const sites = getAllDungeonSites();
    sites.forEach((s) => {
      const d = s.isLargePark
        ? getDistanceToLargeParkBoundary(state.lat, state.lng, s)
        : distMeters(state.lat, state.lng, s.lat, s.lng);
      const openMaxD = s.isTest ? 999 : (s.isLargePark ? EXTRACTION_ENTRANCE_OPEN_M : 5);
      if (d <= openMaxD) {
        const v = getSiteVariant(s, now);
        const icon = s.icon || v.icon || "🌲";
        const distTxt = s.isTest ? "測試" : `${d.toFixed(1)}m`;
        actions.push({
          label: `${icon} ${s.name} [${v.shortTag}] (${distTxt})`,
          run: () => openDungeonSiteModal(s),
        });
      }
    });
  }

  if (actions.length === 0) return;
  if (actions.length === 1) {
    actions[0].run();
    return;
  }

  const modal = $("modal-calib");
  const titleEl = modal?.querySelector(".modal-head h3");
  const list = $("calib-list");
  if (titleEl) titleEl.textContent = `🎮 選擇互動目標 (${actions.length})`;
  if (list) {
    list.innerHTML = actions
      .map((a, idx) => `<button type="button" class="btn-secondary js-multi-act" data-idx="${idx}">${escHtml(a.label)}</button>`)
      .join("");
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

  on("btn-guest-login", "click", () => {
    requestIosSensorPermissionsSync(false);
    enterBattlefield(false);
  });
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

  // ── v10.5 VR 雙眼模式與藍牙手把／頭手分離控制綁定 ──
  on("btn-vr-exit", "click", () => setVrMode(false, true));
  const chkVr = $("chk-vr-mode");
  if (chkVr) {
    chkVr.checked = state.vrMode;
    chkVr.addEventListener("change", (e) => setVrMode(Boolean(e.target.checked), true));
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

  // ── v10.5 擊殺嘲諷貼圖與文字設定綁定 ──
  $("taunt-sticker-grid")?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".taunt-sticker-btn");
    if (!btn) return;
    const sid = btn.dataset.stickerId || "cool";
    const defTxt = btn.dataset.defaultTxt || "太輕鬆了";
    state.killTaunt = { stickerId: sid, text: defTxt };
    if ($("input-taunt-text")) $("input-taunt-text").value = defTxt;
    renderTauntSettingsUi();
  });
  on("btn-taunt-save", "click", () => {
    const txt = ($("input-taunt-text")?.value || "").trim().slice(0, 16) || getTauntStickerMeta(state.killTaunt?.stickerId).label;
    state.killTaunt = { stickerId: state.killTaunt?.stickerId || "cool", text: txt };
    try { localStorage.setItem(KILL_TAUNT_KEY, JSON.stringify(state.killTaunt)); } catch (_) {}
    renderTauntSettingsUi();
    syncSelf(true);
    playTone("hit");
    showToast(`😈 已儲存擊殺嘲諷：${getTauntStickerMeta(state.killTaunt.stickerId).icon}「${txt}」`, 1800);
  });
  on("btn-taunt-preview", "click", () => {
    const txt = ($("input-taunt-text")?.value || "").trim().slice(0, 16) || getTauntStickerMeta(state.killTaunt?.stickerId).label;
    closeAllModals();
    showDeathTauntCard({
      killerName: state.codename,
      weaponName: getCurrentWeapon()?.shortName || "M4A1",
      stickerId: state.killTaunt?.stickerId || "cool",
      text: txt,
    });
    state.tauntPreviewUntil = nowMs() + 2600;
    updateHudDom();
  });

  // ── v10.5 室內雙模式與穿著特徵掃描彈窗 ──
  const selIndoorMatch = $("sel-indoor-match-mode");
  if (selIndoorMatch) {
    selIndoorMatch.value = state.indoorMatchMode;
    selIndoorMatch.addEventListener("change", (e) => {
      state.indoorMatchMode = e.target.value === "clothing" ? "clothing" : "generic";
      try { localStorage.setItem(INDOOR_MATCH_KEY, state.indoorMatchMode); } catch (_) {}
      syncAiModeUi();
      showToast(
        state.indoorMatchMode === "clothing"
          ? "👕 已切換為室內「穿著特徵模式」（請先拍攝本人特徵，自動過濾 <60% 旁人）"
          : "🤖 已切換為室內「通用人形模式」（免拍照即開即打）",
        2200
      );
    });
  }
  on("btn-open-clothing-scan", "click", () => {
    if ($("cloth-scan-swatches")) {
      $("cloth-scan-swatches").innerHTML = state.clothingSig?.summary
        ? `<span class="cloth-swatch-chip">目前建檔：${escHtml(state.clothingSig.summary)}</span>`
        : "尚未擷取特徵";
    }
    if ($("cloth-scan-status")) $("cloth-scan-status").textContent = "請對準本人人形後點擊下方快門";
    openModal("modal-clothing-scan");
  });
  on("btn-cloth-capture", "click", captureSelfClothingFeature);
  on("btn-cloth-clear", "click", () => {
    if (nowMs() < (state.shieldLockUntil || 0)) {
      showToast("🔒 戰鬥鎖定中無法清除穿著特徵", 1800);
      return;
    }
    state.clothingSig = null;
    if ($("cloth-scan-swatches")) $("cloth-scan-swatches").textContent = "尚未擷取特徵";
    if ($("cloth-scan-status")) $("cloth-scan-status").textContent = "已清除本人穿著特徵";
    syncAiModeUi();
    syncSelf(true);
  });

  // ── v10.5 每日 3 次 60 秒遭遇戰快捷鈕 ──
  on("btn-skirmish", "click", () => {
    unlockAudio();
    const res = startSkirmishRun(state);
    if (!res.ok && res.error) showToast(`⚠️ ${res.error}`, 2400);
  });

  on("btn-bag-dock", "click", () => openBagModal("bag"));
  document.querySelectorAll(".bag-side-tab").forEach((btn) => btn.addEventListener("click", () => openBagModal(btn.dataset.bagNav)));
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
    if (state.inDungeon) { showToast("🚫 副本與突圍進行中嚴禁購買或販售物品，請先撤離！", 2000); return; }
    openShopModal("coins");
  });

  on("btn-rank", "click", () => {
    const list = $("rank-list");
    if (list) {
      const rows = [
        { name: state.codename, kills: state.kills, pts: state.points, self: true },
        ...Array.from(state.enemies.values()).map((e) => ({ name: e.codename || "特勤", kills: e.kills || 0, pts: e.points || 0, self: false })),
      ].sort((a, b) => b.pts - a.pts);
      list.innerHTML = rows.map((r, i) => `<div class="rank-row"><span>#${i + 1} ${r.self ? "★ " : ""}${escHtml(r.name)}</span><b>${r.pts} 分 · ${r.kills} 殺</b></div>`).join("");
    }
    openModal("modal-rank");
  });
  on("btn-settings", "click", () => { renderTauntSettingsUi(); syncAiModeUi(); updateHudDom(); openModal("modal-settings"); });
  on("btn-map", "click", () => { syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4); });
  on("radar-wrap", "click", () => { syncDungeonMapPins(); openTacMap(); advanceTutorialIf(4); });
  on("btn-mt-map", "click", () => { syncDungeonMapPins(); openTacMap(); });
  on("btn-mt-abandon", "click", () => { abandonActiveMission(state); });

  on("btn-floor-up", "click", () => {
    if (state.aiMode !== "indoor") return;
    state.floor = clamp(state.floor + 1, -5, 99);
    updateHudDom(); syncSelf(true);
  });
  on("btn-floor-down", "click", () => {
    if (state.aiMode !== "indoor") return;
    state.floor = clamp(state.floor - 1, -5, 99);
    updateHudDom(); syncSelf(true);
  });

  const openCalib = () => {
    requestIosSensorPermissionsSync(false);
    const titleEl = $("modal-calib")?.querySelector(".modal-head h3");
    if (titleEl) titleEl.textContent = "🧭 選擇你正對準的目標";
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
    const idx = state.medkits.findIndex((m) => distMeters(state.lat, state.lng, m.lat, m.lng) <= MEDKIT_PICKUP_M);
    if (idx < 0) return;
    state.medkits.splice(idx, 1); state.hp = Math.min(MAX_HP, state.hp + MEDKIT_HEAL);
    const daily = ensureDailyReset(state);
    let extra = "";
    if (daily.medCoinCount < MEDKIT_COIN_DAILY_MAX) { daily.medCoinCount += 1; state.coins += MEDKIT_COIN_REWARD; extra = ` · +${MEDKIT_COIN_REWARD} 幣`; }
    playTone("hit"); showToast(`💚 已拾取醫療包 +${MEDKIT_HEAL} HP${extra}`, 1800);
    ensureLocalMedkits(); updateHudDom(); syncSelf(true);
  });

  on("btn-context-crate", "click", () => {
    const target = getV9SceneEntities()?.activeCrateTarget;
    if (target) openLootCrate(target);
  });
  on("btn-extract-now", "click", () => {
    if (!state.inDungeon || state.dungeon?.modeId !== "extraction") return;
    const ex = getActiveExtractionPoint();
    if (!ex) return;
    const ed = distMeters(state.lat, state.lng, ex.lat, ex.lng);
    if (ed > INTERACT_RANGE_EXTRACT_M) {
      showToast(`🚪 需走近撤出口 ${INTERACT_RANGE_EXTRACT_M}m 內才可撤離（目前 ${ed.toFixed(1)}m）`, 1800);
      return;
    }
    exitDungeon(true, false);
  });

  on("btn-near-dungeon", "click", () => { const site = getSiteById($("btn-near-dungeon")?.dataset.siteId); if (site) openDungeonSiteModal(site); });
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
    state.revives -= 1; revivePlayer(MAX_HP, RIOT_MAX_HP);
  };
  on("btn-use-revive", "click", useReviveTicket); on("btn-dg-spec-revive", "click", useReviveTicket); on("btn-dg-wipe-revive", "click", useReviveTicket);
  on("btn-ad-revive", "click", () => startAdFlow("revive")); on("btn-dg-spec-ad", "click", () => startAdFlow("revive")); on("btn-dg-wipe-ad", "click", () => startAdFlow("revive"));
  on("btn-dg-wipe-recover", "click", () => startAdFlow("recover")); on("btn-ad-skip", "click", cancelAdRevive);
  on("btn-dg-wipe-giveup", "click", () => exitDungeon(false, true));

  on("btn-buy-revive", "click", () => {
    if (state.inDungeon) { showToast("🚫 副本與突圍進行中禁止購買物品", 1800); return; }
    if (!state.devTestMode) { if (state.points < 100) { showToast("🏆 榮譽幣不足（需要 100 分）", 1400); return; } state.points -= 100; }
    state.revives += 1; playTone("hit");
    showToast(state.devTestMode ? "🎟️ [測試免費] 已領取立即復活卷 x1" : "🎟️ 已購買立即復活卷 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeAllModals(); startTutorial(true); });
  on("btn-toggle-shield", "click", handleToggleShieldButton);

  const chkCover = $("chk-cover-detect");
  if (chkCover) {
    chkCover.checked = state.coverSystemEnabled;
    chkCover.addEventListener("change", (e) => {
      state.coverSystemEnabled = Boolean(e.target.checked);
      try { localStorage.setItem(COVER_DETECT_KEY, state.coverSystemEnabled ? "1" : "0"); } catch (_) {}
      if (!state.coverSystemEnabled) {
        state.inCover = false; state.peeking = false; coverDarkStreak = 0;
      } else {
        coverAmbientMean = null; coverDarkStreak = 0;
        if (state.aiMode === "indoor") {
          const now = nowMs();
          if (now < (state.shieldLockUntil || 0)) {
            state.coverSystemEnabled = false;
            try { localStorage.setItem(COVER_DETECT_KEY, "0"); } catch (_) {}
            e.target.checked = false;
            showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換室內空間作戰模式`, 2200);
            return;
          }
          setAiVisionMode("off");
          showToast("🧱 已開啟遮蔽物隱蔽偵測（已自動關閉室內空間作戰模式）", 2000);
          updateHudDom(); syncSelf(true);
          return;
        }
      }
      updateHudDom(); syncSelf(true);
      showToast(state.coverSystemEnabled ? "🧱 已開啟遮蔽物隱蔽偵測" : "🌙 已關閉遮蔽物隱蔽偵測（暗房／夜戰模式）", 1600);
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
  if (chkAi) {
    chkAi.disabled = false; chkAi.checked = false;
    chkAi.addEventListener("change", (e) => {
      setAiVisionMode(e.target.checked ? "indoor" : "off");
      updateHudDom();
    });
  }

  const chkOutdoorAi = $("chk-outdoor-ai");
  if (chkOutdoorAi) {
    chkOutdoorAi.disabled = false; chkOutdoorAi.checked = false;
    chkOutdoorAi.addEventListener("change", (e) => {
      setAiVisionMode(e.target.checked ? "outdoor" : "off");
      updateHudDom();
    });
  }

  on("chk-fullscreen", "change", async (e) => {
    const reqFs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    if (e.target.checked) {
      if (!reqFs) {
        e.target.checked = false;
        showToast("📱 iPhone Safari 不支援網頁全螢幕，請點底部「分享 → 加入主畫面」開啟全螢幕！", 3400);
        return;
      }
      try {
        await reqFs.call(document.documentElement);
        if (state.orientationMode !== "auto") applyOrientationMode(state.orientationMode, false);
      } catch (_) {
        e.target.checked = false;
        showToast("📱 此瀏覽器不支援直接切換全螢幕，可「加入主畫面」使用全螢幕", 2600);
      }
    } else if (document.fullscreenElement || document.webkitFullscreenElement) {
      (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    }
  });
  document.addEventListener("fullscreenchange", () => {
    if ($("chk-fullscreen")) $("chk-fullscreen").checked = Boolean(document.fullscreenElement);
  });

  const selOrient = $("sel-orientation-mode");
  if (selOrient) {
    selOrient.value = state.orientationMode;
    selOrient.addEventListener("change", (e) => applyOrientationMode(e.target.value, true));
  }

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
    showToast("🌲 第 1 段掃描 2km 中小型公園與活動中心…", 1600);
    await refreshNearbyParkSites(state.lat, state.lng, true);
    syncDungeonMapPins(); updateHudDom();
    showToast(`🌲 掃描完成：${getDungeonStats().osmStatus}`, 2200);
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

  // ── 綁定藍牙手把戰鬥、雙輪盤與全介面／NPC 對話框導航回呼 (v10.5.2) ──
  initGamepad({
    getState: () => state,
    showToast,
    playTone,
    isModalOpen: isAnyModalOpen,
    onCloseModals: () => {
      const npcBox = $("npc-dialog-box");
      if (npcBox && !npcBox.classList.contains("hidden")) { $("btn-npc-close")?.click(); return; }
      if (isTacMapOpen()) closeTacMap();
      else closeAllModals();
    },
    onFirePress: () => {
      unlockAudio();
      if (isManualUnlockableShield(nowMs())) {
        state.shieldOn = false; state.firing = false; playTone("hit");
        showToast("⚔️ 已透過手把板機解除自動保護，恢復作戰", 1500);
        updateHudDom(); syncSelf(true);
        return;
      }
      state.firing = true;
      fireOneShot();
    },
    onFireHold: () => { state.firing = true; },
    onFireRelease: () => { state.firing = false; },
    onReload: startReload,
    onCycleWeapon: cycleWeaponSlot,
    onCycleScope: cycleScopeZoom,
    onRiotHoldStart: () => startRiot(null),
    onRiotHoldEnd: endRiot,
    onQuickFrag: () => equipThrowable("frag"),
    onEquipThrowable: (type) => equipThrowable(type),
    onCancelThrowable: () => {
      if (!state.heldThrowable) return;
      state.heldThrowable = null; state.fragEquipped = false;
      startWeaponEquip(getCurrentWeapon(), true);
      syncDistanceWheelPanel(); renderWeaponStrip(); updateHudDom();
    },
    onUseSupply: (itemId) => triggerSupplyAction(itemId),
    onInteract: triggerPrimaryContextInteract,
    onFloorDelta: (delta) => {
      if (state.aiMode !== "indoor") return;
      state.floor = clamp(state.floor + delta, -5, 99);
      showToast(`🏢 室內樓層切換至 ${state.floor}F`, 1000);
      updateHudDom(); syncSelf(true);
    },
    onToggleMap: () => {
      if (isTacMapOpen()) closeTacMap();
      else { syncDungeonMapPins(); openTacMap(); }
    },
    onOpenBag: () => openBagModal("bag"),
    onOpenShop: () => {
      if (state.inDungeon) { showToast("🚫 副本與突圍進行中嚴禁購買或販售物品", 1800); return; }
      openShopModal("coins");
    },
    onOpenParty: () => $("btn-party")?.click(),
    onOpenRank: () => $("btn-rank")?.click(),
    onOpenCalib: openCalib,
    onStartSkirmish: () => {
      unlockAudio();
      const res = startSkirmishRun(state);
      if (!res.ok && res.error) showToast(`⚠️ ${res.error}`, 2200);
    },
    onOpenSettings: () => { renderTauntSettingsUi(); syncAiModeUi(); updateHudDom(); openModal("modal-settings"); },
    onExitVr: () => setVrMode(false, true),
    onStatusChanged: updateGamepadStatusDom,
  });
}

async function boot() {
  initBagUi({
    getState: () => state, now: nowMs, MAX_ARMOR_HP, HELMET_TIERS, STASH_MAX_WEIGHT, STASH_MAX_SLOTS,
    ensureCraftPartsObj, ensureTierBlueprints, renderArmoryModal, openModal, playTone, showToast, updateHudDom, syncSelf,
  });

  initArmoryUi({
    getState: () => state, WEAPON_CATALOG, WEAPON_MAP, DEFAULT_WEAPONS,
    isHeavyWeapon, isWeaponOwned, isModOwned, isAttachmentAllowedForWeapon,
    getComputedWeaponStats, getSlotWeapon, getCurrentWeapon,
    ensureCraftPartsObj, ensureTierBlueprints, getWeaponCraftRecipe, getAttachmentCraftRecipe,
    getCraftPartName, findAvailableBlueprint, startWeaponEquip, syncDistanceWheelPanel,
    renderWeaponStrip, openBagModal, openModal, playTone, playGunshot, showToast, updateHudDom, syncSelf,
  });

  initShopUi({ getState: () => state, getDb: () => db, getFb: () => fb, now: nowMs, RIOT_MAX_HP, fmtMMSS, playTone, showToast, openModal, updateHudDom, syncSelf });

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

  initTacMap({ getState: () => state, now: nowMs, isAlly: (p) => isAllyPlayer(p, state), distMeters, bearingDeg, offsetLatLng, showToast, onSetRocketDist: (d) => setActiveWheelDist(d) });

  initDungeon({
    getState: () => state, now: nowMs, distMeters, offsetLatLng, fmtMMSS, showToast, playTone, updateHudDom, syncSelf, renderSupplyStrip,
    onSitesUpdated: syncDungeonMapPins,
    onPlayerHit: applyPlayerDamage,
    onTestVehicleCleared: () => restoreTestVehicleSnapshot("擊毀測試載具"),
    onTestRoadStart: captureTestRoadSnapshot,
    onTestRoadFinished: (completed) => restoreTestRoadSnapshot(completed),
  });

  initTutorial({ getState: () => state, spawnTestTargets, showToast, playTone, updateHudDom, syncSelf });

  applyLanguage(state.lang);
  bindUiEvents();
  syncAiModeUi();
  renderTauntSettingsUi();

  // v10.5 檢查網址是否帶有好友的一鍵組隊邀請連結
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

  await initFirebase(); refreshLobbyDeviceLockBanner(); runGpsMockCheck();
  requestAnimationFrame(mainLoop);
}

boot();
