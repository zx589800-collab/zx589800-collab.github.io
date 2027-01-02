// ==========================================================
// GLOBAL AR HUNT V12 - 全域常數、武器目錄、地理分區、防毒面具／樓道狀態與勳章冷卻模組 (state.js)
// 1. 全面對齊 V11.5 模組版本查詢字串，並將標準復活時間常數 (RESPAWN_MS) 調整為 10 秒（配合取消廣告復活規則）
// 2. 補齊 V11.5 喪屍感染區防毒面具狀態 (gasMaskOn / gasFilterPct / infectionSeverity / adsSpeedMult / radialWheelOpen) 與樓道戰鬥鎖定狀態 (combatFloorLockUntil / stairwellGraceUntil / onStairwell)
// 3. 修復 indoorMatchMode 讀取 localStorage 時未保留 accessory / clothing_accessory 模式，以及 getCraftPartName 拼接圖示鍵問題
// 4. KILL_TAUNT_STICKERS 全面改用原創像素圖示鍵 (px:*) 取代 Emoji 備援，並強化 Vitals 快照防毒狀態還原與配件穿甲／消音匯總
// ==========================================================
import { clamp, generateSessionId } from "./utils.js?v=12.0";
import {
  RIOT_BROKEN_RESET_MS, createDefaultInv, createDefaultQuickSupplies, createDefaultCd,
} from "./shop.js?v=12.0";
import { DEFAULT_APPEARANCE } from "./sprites.js?v=12.0";
import { ensureQuickSupplies } from "./bag_ui.js?v=12.0";
import { I18N_DICT, detectBrowserLang, normalizeLang } from "./i18n.js?v=12.0";

function readLs(key, fallback = "") {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

export const I18N = I18N_DICT;

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC1QRkAQxLVimw_xJfeUcgqZRzXiN45xIg",
  authDomain: "ar-ggo.firebaseapp.com",
  projectId: "ar-ggo",
  storageBucket: "ar-ggo.firebasestorage.app",
  messagingSenderId: "706225586807",
  appId: "1:706225586807:web:af7f6e44acd6e60a8afc72",
};

export const ACTIVE_WINDOW_MS = 180 * 1000;
export const CLOCK_SKEW_GRACE_MS = 10 * 60 * 1000;
export const FORCE_PROTECT_MS = 5000;
export const HP_REGEN_DELAY_MS = 5000;
export const HP_REGEN_PER_SEC = 3;
export const MEDKIT_PICKUP_M = 8;
export const MEDKIT_HEAL = 40;
export const MAX_HP = 100;
export const PVP_GUN_DMG_MULT = 0.45;
export const MAX_ARMOR_HP = 200;
export const RIOT_MAX_HP = 300;
export const RIOT_BROKEN_CD_MS = RIOT_BROKEN_RESET_MS;
export const ROCKET_BLAST_M = 15;
export const FRAG_BLAST_M = 10;
export const THROW_MAX_M = 30;
export const THROW_FUSE_MS = 1000;
export const FLASH_RADIUS_M = 18;
export const FLASH_BLIND_MS = 3500;
export const SMOKE_RADIUS_M = 10;
export const SMOKE_DURATION_MS = 15000;
export const PUMP_SHELL_RELOAD_MS = 480;
export const GL_SHELL_RELOAD_MS = 620;
export const STASH_COMBAT_LOCK_MS = 60 * 1000;
export const SHIELD_HIT_LOCK_MS = 2 * 60 * 1000;
export const SHIELD_KILL_LOCK_MS = 5 * 60 * 1000;
export const STASH_MAX_WEIGHT = 200;
export const STASH_MAX_SLOTS = 150;
export const VEHICLE_SHIELD_MIN_KMH = 40;
export const TELEPORT_VIOLATION_KMH = 180;
export const MAX_AC_VIOLATIONS = 3;
export const RESPAWN_MS = 10 * 1000;
export const PC_RESPAWN_MS = 30 * 1000;
export const DEVICE_LOCK_MS = 60 * 60 * 1000;

export const DEVICE_LOCK_KEY = "ar_device_login_lock_v1";
export const LEFT_HAND_KEY = "ar_left_hand_v1";
export const SWAP_RADIALS_KEY = "ar_swap_radials_v1";
export const COVER_DETECT_KEY = "ar_cover_detect_v1";
export const HAPTIC_KEY = "ar_haptic_v1";
export const ORIENTATION_MODE_KEY = "ar_orientation_mode_v1";
export const LANG_KEY = "ar_lang_v1";
export const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";
export const GUEST_UID_KEY = "ar_guest_uid_v1";
export const VR_IPD_KEY = "ar_vr_ipd_v1";
export const AIM_SPLIT_KEY = "ar_aim_split_v1";
export const AIM_STICK_KEY = "ar_aim_stick_v1";
export const AIM_SENS_KEY = "ar_aim_sens_v1";
export const GP_VIB_KEY = "ar_gp_vib_v1";
export const INDOOR_MATCH_KEY = "ar_indoor_match_v1";
export const KILL_TAUNT_KEY = "ar_kill_taunt_v1";

// ── 網路梗貓 Meme GIF 死亡嘲諷貼圖清單（附原創像素圖示備援） ──
export const KILL_TAUNT_STICKERS = [
  { id: "cat_vibe",  icon: "px:sparkle", name: "搖頭貓", label: "太輕鬆了",     gif: "https://media.giphy.com/media/GeimqsH0TLDt4tScGw/giphy.gif" },
  { id: "cat_smug",  icon: "px:crown",   name: "得意貓", label: "晚安瑪卡巴卡", gif: "https://media.giphy.com/media/mlvseq9yvZhba/giphy.gif" },
  { id: "cat_stare", icon: "px:search",  name: "凝視貓", label: "就這實力？",   gif: "https://media.giphy.com/media/VbnUQpnihPSIgIXuZv/giphy.gif" },
  { id: "cat_type",  icon: "px:gamepad", name: "鍵盤貓", label: "手速太慢囉",   gif: "https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif" },
  { id: "cat_kiss",  icon: "px:flame",   name: "飛吻貓", label: "感謝送頭",     gif: "https://media.giphy.com/media/MDJ9IbxxvDUQM/giphy.gif" },
  { id: "cat_shock", icon: "px:bolt",    name: "震驚貓", label: "眉心正中",     gif: "https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif" },
  { id: "cat_dance", icon: "px:trophy",  name: "快樂貓", label: "大吉大利",     gif: "https://media.giphy.com/media/C9x8gX02SnMIoAClXa/giphy.gif" },
  { id: "cat_wave",  icon: "px:skull",   name: "掰掰貓", label: "下去領便當",   gif: "https://media.giphy.com/media/3oriO0OEd9QIDdllqo/giphy.gif" },
];

export const HELMET_TIERS = {
  1: { tier: 1, name: "T1 戰術頭盔", maxHp: 60,  reduce: 0.40 },
  2: { tier: 2, name: "T2 裝甲頭盔", maxHp: 100, reduce: 0.55 },
  3: { tier: 3, name: "T3 特勤防爆盔", maxHp: 150, reduce: 0.70 },
};

const VALID_INDOOR_MODES = new Set(["generic", "clothing", "accessory", "clothing_accessory"]);
const HEAVY_CATS = new Set(["lmg", "sniper", "launcher"]);
const MAG_SHOTGUN_IDS = new Set(["SG05", "SG06", "SG07", "SG08", "SG11"]);
const AUTO_OVERRIDE_IDS = new Set(["P07", "P17", "SG07", "SG08", "SG11"]);
const GL_ID_SET = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);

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

export const DEFAULT_WEAPONS = [
  { id: "A01", cat: "ar",     tier: 1, name: "M4A1 卡賓槍",  shortName: "M4A1",  slot: 0, modelId: "rifle",  range: 420, dmg: 38, rpm: 780, mag: 30, reloadMs: 2200, reloadType: "mag", spread: 1.9, recoil: 1.25, headMult: 2.1, limbMult: 0.75, auto: true,  scopes: [1], ammo: "556", weight: 3.1, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"] },
  { id: "S01", cat: "smg",    tier: 1, name: "MP5A3 衝鋒槍", shortName: "MP5A3", slot: 1, modelId: "smg",    range: 180, dmg: 29, rpm: 800, mag: 30, reloadMs: 2100, reloadType: "mag", spread: 2.8, recoil: 1.25, headMult: 2.0, limbMult: 0.75, auto: true,  scopes: [1], ammo: "9mm", weight: 2.6, attachSlots: ["optic", "muzzle", "grip", "mag", "stock", "laser"] },
  { id: "P01", cat: "pistol", tier: 1, name: "M9A3 貝瑞塔",  shortName: "M9A3",  slot: 2, modelId: "pistol", range: 90,  dmg: 28, rpm: 380, mag: 15, reloadMs: 1500, reloadType: "mag", spread: 2.4, recoil: 1.15, headMult: 2.0, limbMult: 0.75, auto: false, scopes: [1], ammo: "9mm", weight: 0.95, attachSlots: ["optic", "muzzle", "mag", "laser"] },
];

function buildWeaponCatalog() {
  const rawList = (typeof window !== "undefined" && Array.isArray(window.WEAPONS_DATA)) ? window.WEAPONS_DATA : [];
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

export const WEAPON_CATALOG = buildWeaponCatalog();
export const WEAPON_MAP = new Map(WEAPON_CATALOG.map((w) => [w.id, w]));
export const STARTER_LOADOUT_IDS = ["A01", "S01", "P01"].map((id, idx) =>
  WEAPON_MAP.has(id) ? id : DEFAULT_WEAPONS[idx].id
);

export function loadSavedKillTaunt() {
  try {
    const raw = readLs(KILL_TAUNT_KEY, "");
    if (raw) {
      const p = JSON.parse(raw);
      if (p && p.stickerId) {
        const meta = getTauntStickerMeta(p.stickerId);
        return {
          stickerId: meta.id,
          text: String(p.text || "").trim().slice(0, 16) || meta.label,
        };
      }
    }
  } catch (_) {}
  return { stickerId: KILL_TAUNT_STICKERS[0].id, text: KILL_TAUNT_STICKERS[0].label };
}

export function getTauntStickerMeta(id) {
  return KILL_TAUNT_STICKERS.find((s) => s.id === id) || KILL_TAUNT_STICKERS[0];
}

export const isHeavyWeapon = (w) => Boolean(w && HEAVY_CATS.has(w.cat));
export const isLauncherWeapon = (w) => Boolean(w && (w.cat === "launcher" || w.ammo === "40mm"));
export const isPumpShotgun = (w) => Boolean(
  w && (w.reloadType === "pump" || (w.cat === "shotgun" && !w.auto && !MAG_SHOTGUN_IDS.has(String(w.id).toUpperCase())))
);
export const isShellByShellWeapon = (w) => Boolean(
  w && (isPumpShotgun(w) || w.reloadType === "revolver_gl" || w.reloadType === "pump_gl")
);

export function isAttachmentAllowedForWeapon(baseW, slotKey, att) {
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

export function sanitizeForFirestore(val, depth = 0) {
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

const savedIndoorMode = readLs(INDOOR_MATCH_KEY, "generic");

export const state = {
  uid: "", sessionId: generateSessionId(), isGoogle: false, codename: "獵鷹-01", boundCodename: "",
  guildId: "", guildName: "", guildIcon: "", guildRole: "", guildHearts: 0,
  guildData: null, guildMissionProgress: null, guildWarId: "", guildWarBuffs: null,
  isDevChen: false, devTestMode: false, devGodMode: false, devBackupSnapshot: null,
  inGame: false, loginTs: 0,
  lang: normalizeLang(readLs(LANG_KEY, "") || detectBrowserLang()),
  orientationMode: readLs(ORIENTATION_MODE_KEY, "auto") || "auto",

  lat: 23.9739, lng: 121.6015, accuracy: 15, hasGps: false,
  groundElev: null,
  heading: 0, pitch: 0, smoothHeading: null, smoothPitch: null,
  compassOffset: Number(readLs(COMPASS_OFFSET_KEY, "0") || 0) || 0,
  pendingCompassNudge: 0,
  sensorSrc: "待機中",
  cameraFacing: "environment",
  cameraLensType: "main",
  cameraSwitching: false,
  cameraSwitchCoolUntil: 0,
  vrPreferWideCam: false,
  vrHudDragMode: false,

  // 室內樓層、樓道轉場與戰鬥鎖層狀態 (V11.5)
  floor: 1, maxFloor: 1, minBasement: 0,
  floorTransitionDir: "", floorTransitionUntil: 0,
  onStairwell: false, stairwellGraceUntil: 0, combatFloorLockUntil: 0,
  lastManualFloorCalibAt: 0, manualFloorBurstUntil: 0,
  pvpFloorDesyncCandidate: null, pveOffFloorSince: 0,
  lastSyncErr: "",

  // 11km 九宮格地理分區、國家與洲際資訊
  geoCell: "",
  geoNeighborCells: [],
  countryCode: "",
  countryName: "",
  continent: "asia",
  geoResolvedAt: 0,
  mapCountryView: true,
  countryPlayers: new Map(),
  countryDungeonSlots: [],

  // 自訂對戰房位面隔離狀態
  customRoomId: "",
  customRoom: null,
  customRoomTeam: "",
  customRoomOobUntil: 0,

  // 積分造型、任務／成就、勳章與個人 30 分鐘冷卻狀態
  ownedSkins: [],
  equippedSkin: "",
  missions: null,
  ownedMedals: [],
  equippedMedal: "",
  medalPerks: {},
  personalDungeonCd: {},
  dungeonDownOrigin: null,

  // V11.5 喪屍感染區毒霧、防毒面具、濾毒罐與 HUD 輪盤禮讓狀態
  gasMaskOn: false,
  gasFilterPct: 100,
  infectionSeverity: null,
  adsSpeedMult: 1.0,
  radialWheelOpen: false,
  rzPromptDismissedZoneId: "",

  vrMode: false,
  vrIpdMm: clamp(Number(readLs(VR_IPD_KEY, "64") || 64) || 64, 52, 76),
  gamepadConnected: false,
  aimSplitEnabled: readLs(AIM_SPLIT_KEY, "0") === "1",
  aimStickSide: readLs(AIM_STICK_KEY, "right") === "left" ? "left" : "right",
  aimSplitSens: clamp(Number(readLs(AIM_SENS_KEY, "1.0") || 1.0) || 1.0, 0.5, 2.0),
  gamepadVibrate: readLs(GP_VIB_KEY, "1") !== "0",
  aimOffsetX: 0,
  aimOffsetY: 0,
  splitAimSpreadDeg: 0,

  indoorMatchMode: VALID_INDOOR_MODES.has(savedIndoorMode) ? savedIndoorMode : "generic",
  accessoryScanZone: "arm",
  clothingSig: (() => {
    try {
      const raw = localStorage.getItem("ar_clothing_sig_v12");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && (Array.isArray(parsed.u) || Array.isArray(parsed.acc))) {
        return parsed;
      }
    } catch (_) {}
    return null;
  })(),

  killTaunt: loadSavedKillTaunt(),
  lastKillerTaunt: null,
  tauntPreviewUntil: 0,

  speedKmh: 0, moveState: "idle", accelMoveUntil: 0, accelRunUntil: 0,
  vehicleShieldOn: false, acViolations: 0, movingUntil: 0, moveSpreadMult: 1,
  lastGpsLat: null, lastGpsLng: null, lastGpsMs: 0,
  gpsDropped: 0, syncSkipped: 0, hitBatched: 0, clockOffsetMs: 0, mockChecked: false,

  hp: MAX_HP, armorHp: MAX_ARMOR_HP, maxArmorHp: MAX_ARMOR_HP,
  lastDamagedAt: 0, hpRegenActive: false,
  helmetTier: 0, helmetHp: 0, helmetMaxHp: 0, hasRiotShield: false, crippledUntil: 0,
  kills: 0, deaths: 0, points: 0, coins: 0, stashCoins: 0, starterClaimed: false, starterMigratedV92: true,
  mobilePoints: 0, mobileKills: 0, pcPoints: 0, pcKills: 0,
  rockets: 1, revives: 0, lotteryTicketMonth: "",

  quickThrowables: { flash: 2, smoke: 2, frag: 2 },
  quickSupplies: createDefaultQuickSupplies(),
  shieldOn: true, forcedShieldUntil: 0, shieldLockUntil: 0, shieldUnlockFireGuardUntil: 0, deadUntil: 0,
  lastCombatAt: 0, quickBattleCdUntil: Number(readLs("ar_quick_battle_cd_v12", "0")) || 0,
  manualRevivePending: false, reviveSyringeCdUntil: 0,
  coverSystemEnabled: readLs(COVER_DETECT_KEY, "1") !== "0",
  coverUserDisabled: readLs("ar_cover_user_off_v11", "0") === "1",
  hapticEnabled: readLs(HAPTIC_KEY, "1") !== "0",
  inCover: false, peeking: false, peekUntil: 0,
  lean: 0, leanBlend: 0,
  leanMode: readLs("ar_pc_lean_mode_v12_hold", "hold") === "toggle" ? "toggle" : "hold",
  gamepadMode: readLs("ar_gamepad_mode_v12", ""),

  leftHand: readLs(LEFT_HAND_KEY, "0") === "1",
  swapRadials: readLs(SWAP_RADIALS_KEY, "0") === "1",
  swayMult: 1, sedativeUntil: 0, apAmmoUntil: 0,
  appearance: { ...DEFAULT_APPEARANCE },
  ownedApparel: [], equippedApparel: {},
  stash: [], stashCombatLockUntil: 0,

  ownedWeapons: STARTER_LOADOUT_IDS.slice(), loadoutIds: STARTER_LOADOUT_IDS.slice(),
  equippedMods: {}, ownedMods: [],
  ammoReserve: { "9mm": 120, "556": 180, "762": 60, "autocannon": 90, "12g": 36, "338": 20, "40mm": 6 },
  blueprints: {}, uniBlueprints: 0, tierBlueprints: { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 },
  brokenBlueprints: 0, parts: { t1: 0, t2: 0, t3: 0, t4: 0 }, craftParts: {}, craftMats: 0, techStones: 0,
  weaponIdx: 0, ammo: STARTER_LOADOUT_IDS.map((id) => (WEAPON_MAP.get(id)?.mag || 30)),
  reloadingUntil: 0, reloadStartAt: 0, reloadTotalMs: 1500, reloadVariant: 1, quadLoadActive: false,
  inspectStartAt: 0, inspectUntil: 0,
  pumpReloadActive: false, pumpNextShellAt: 0,
  pumpShellIntervalMs: PUMP_SHELL_RELOAD_MS, pumpBaseShellMs: PUMP_SHELL_RELOAD_MS,
  equipUntil: 0, equipMs: 600, actionFx: null, scopeIdx: 0, ironSightActive: false, spreadDeg: 1.9,
  firing: false, lastShotMs: 0, lastFireAt: 0, fireSeq: 0,
  lastFireToLat: null, lastFireToLng: null, lastFireToFloor: 1,
  lastFireSilenced: false, lastFireWeaponId: "", lastFireAuto: false,
  riotActive: false, riotHp: RIOT_MAX_HP, riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 0, rocketEquipped: false, rocketDist: 52,
  launcherPreviewDist: 52, launcherLockedName: "", launcherTargetDist: 0,
  launcherLockTargetId: "", launcherLockTargetName: "", launcherLockProgress: 0, launcherLockReady: false,
  guildWarState: null,
  platform: "mobile", altitudeM: 0,
  stamina: 100, staminaExhaustedUntil: 0, staminaFullAt: 0,
  oxygen: 100, swimming: false, underwater: false, waterDepthM: 0,
  isCrouching: false, crouchBlend: 0,
  isJumping: false, jumpOffsetM: 0, jumpVelMps: 0, jumpLandDip: 0,
  isFalling: false, fallPeakAltM: 0, fractureUntil: 0, fractureCrouchCarry: 0,
  pcCamMode: "first",
  pcFreelookActive: false, pcFreelookYawOffset: 0, pcFreelookPitchOffset: 0,
  pcVehicleKind: "", pcVehicleHp: 0, pcVehicleMaxHp: 0, pcVehicleArmor: 0, pcVehicleMaxArmor: 0,
  pcVehicleSeat: 1, pcTurretDuck: false, pcSeatSwap: null,
  pcVehicleWeaponIdx: 0, pcHeliRocketMag: 4, pcVehicleMags: {}, pcVehicleFireCdUntil: 0,
  pcCoaxFiring: false, pcCoaxFireCdUntil: 0, pcCoaxReloadStartAt: 0, pcCoaxReloadUntil: 0,
  pcVehicleZoom: 1, pcHardpointSide: 0,
  pcTurretYaw: 0, pcTurretPitch: 0, pcTurretYawVel: 0, pcTurretPitchVel: 0,
  pcPintleYaw: 0, pcPintlePitch: 0, pcPintleYawVel: 0, pcPintlePitchVel: 0,
  pcPintleFlashUntil: 0, pcVehicleFlashHardpoint: "", pcWingPodFlashUntil: 0, pcWingPodSide: 1,
  pcVehSpreadBloom: 0, pcVehCurrentSpreadDeg: 0.6,
  pcHeliRotorRpm: 0, pcHeliEngineOn: false,
  pcVehWheelSpinRad: 0, pcVehWaterFloodAt: 0, pcVehWaterWarnUntil: 0,
  pcVehicleRecoil: 0, pcVehicleFlashUntil: 0, pcVehicleReloadStartAt: 0, pcVehicleReloadUntil: 0,
  pcVehicleReloadWeaponId: "", pcVehicleReloadPendingAdd: 0,
  pcVehicleHullHeading: 0, pcVehicleVelMps: 0, pcVehicleVelRightMps: 0,
  pcVehicleVertVelMps: 0, pcVehicleSteerAngle: 0, pcVehiclePitchTilt: 0, pcVehicleRollTilt: 0,
  pcParkedVehicle: null, pcTaxi: null, pcBoarding: null,
  pcRicochetHintUntil: 0,
  pcSavedPosValid: false, pcNeedSpawnPick: false,
  pcWheelMode: "", pcWheelSelectedIdx: -1, pcWheelVecX: 0, pcWheelVecY: 0,
  ownedPcVehicles: [], pcVehicleCdUntil: {},
  transitCdUntil: { taxi: 0, train: 0, flight: 0 },
  weatherHudText: "",
  heldThrowable: null, lastThrowableType: "flash", throwPreviewDist: 17, throwLockedName: "", throwTargetDist: 0,
  fragEquipped: false, fragDist: 15,

  raidFoundWeapons: [], raidFoundMods: [], preRaidLoadoutIds: null, preDungeonVitals: null,
  testSnapshot: null, testVehicleSnapshot: null, testRoadSnapshot: null,

  inv: createDefaultInv(), itemCdUntil: createDefaultCd(), activeBuff: null, supplyOpen: false,
  daily: null, bagTier: 1, maxBagWeight: 35, lootBag: [],
  partyCode: "", partyPass: "", partyKey: "", partyJoinedAt: 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,

  enemies: new Map(), targetsEnabled: false, targets: [], medkits: [], smokes: [],
  flyingGrenades: [], flyingRockets: [], explosions: [], tracers: [],
  flashBlindUntil: 0, hurtUntil: 0,
  aiMode: "off", aiEnabled: false, aiBoxes: [], aiEntryPortals: [], aiCrowdWarn: false,
  inDungeon: false, dungeon: null, dungeonEnemies: [],
  dungeonVehicleUsed: false,
  readyCheck: null,
  pcInsideBuilding: null, pcFlashlightOn: false, stance: "normal", pcPeekAnchor: null,
  militaryAlertStage: 0, militaryZoneName: "", militaryZoneKind: "", militaryAaLockUntil: 0,
  pcPassengerDriverUid: "", pcPassengerSeat: 0,
  aaLockWarnUntil: 0, aaLockSource: "",
  tutorial: { active: false, step: 0, highlightedEl: null },
};

export const nowMs = () => Date.now() + state.clockOffsetMs;

export function canUseIronSight(w) {
  if (!w || state.rocketEquipped || state.heldThrowable || state.riotActive) return false;
  if (w.cat === "sniper" || w.cat === "dmr" || w.cat === "launcher" || isLauncherWeapon(w)) return false;
  return !Array.isArray(w.scopes) || w.scopes.length <= 1;
}

export function getComputedWeaponStats(weaponId) {
  const base = WEAPON_MAP.get(weaponId) || DEFAULT_WEAPONS[0];
  const modsMap = state.equippedMods?.[weaponId] || {};
  const list = (typeof window !== "undefined" && Array.isArray(window.ATTACHMENTS_DATA)) ? window.ATTACHMENTS_DATA : [];
  let dmgMult = 1, spreadMult = 1, recoilMult = 1, reloadMult = 1, magMult = 1, rangeMult = 1;
  let extraZoom = 1, extraWeight = 0, armorPenBonus = 0, silenced = false;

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
    if (att.mods.armorPenBonus) armorPenBonus += Number(att.mods.armorPenBonus || 0);
    if (att.mods.silenced) silenced = true;
    if (att.mods.zoom && att.mods.zoom > extraZoom) extraZoom = att.mods.zoom;
  });

  const medalReloadBonus = Math.max(0, Number(state.medalPerks?.reloadSpeedBonus || 0));
  const guildWarReloadBonus = (state.guildWarId && state.guildWarBuffs?.active)
    ? Math.max(0, Number(state.guildWarBuffs?.reloadBoost || 0))
    : 0;
  const totalReloadMult = Math.max(0.65, 1 - Math.min(0.35, medalReloadBonus + guildWarReloadBonus));
  const maxZoomAllowed = base.cat === "pistol" || base.cat === "shotgun" ? 1 : (base.cat === "lmg" ? 2 : 8);
  const clampedZoom = Math.min(extraZoom, maxZoomAllowed);
  const scopes = clampedZoom > 1 ? Array.from(new Set([1, clampedZoom, ...base.scopes])).sort((a, b) => a - b) : base.scopes.slice();
  return {
    ...base,
    dmg: Math.round(base.dmg * dmgMult), mag: Math.max(1, Math.round(base.mag * magMult)),
    reloadMs: clamp(Math.round(base.reloadMs * reloadMult * totalReloadMult), 650, 5600),
    spread: Number((base.spread * spreadMult).toFixed(2)), recoil: Number((base.recoil * recoilMult).toFixed(2)),
    range: Math.round(base.range * rangeMult), weight: Number(Math.max(0.5, base.weight + extraWeight).toFixed(2)),
    armorPenBonus: Number(clamp(armorPenBonus, 0, 0.5).toFixed(3)),
    silenced,
    scopes,
  };
}

export const getSlotWeapon = (slotIdx) => state.loadoutIds[slotIdx] ? getComputedWeaponStats(state.loadoutIds[slotIdx]) : null;
export const getCurrentWeapon = () => getSlotWeapon(state.weaponIdx) || (state.weaponIdx = 0, getSlotWeapon(0) || DEFAULT_WEAPONS[0]);
export const isWeaponOwned = (id) => state.devTestMode || state.ownedWeapons.includes(id) || state.raidFoundWeapons.includes(id);
export const isModOwned = (id) => state.devTestMode || state.ownedMods.includes(id) || state.raidFoundMods.includes(id);

export function clampAllSlotAmmo() {
  if (!Array.isArray(state.ammo)) state.ammo = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const w = getSlotWeapon(i);
    if (!w) {
      state.ammo[i] = 0;
    } else {
      const maxMag = Math.max(1, Number(w.mag) || 1);
      const cur = Number(state.ammo[i]);
      state.ammo[i] = Number.isFinite(cur) ? clamp(Math.floor(cur), 0, maxMag) : maxMag;
    }
  }
  return state.ammo;
}

export function clearReloadState() {
  state.reloadingUntil = 0;
  state.reloadStartAt = 0;
  state.pumpReloadActive = false;
  state.pumpNextShellAt = 0;
  state.quadLoadActive = false;
}

export function createVitalsSnapshot() {
  return {
    hp: state.hp, armorHp: state.armorHp, maxArmorHp: state.maxArmorHp,
    helmetTier: state.helmetTier, helmetHp: state.helmetHp, helmetMaxHp: state.helmetMaxHp,
    riotHp: state.riotHp, riotBrokenUntil: state.riotBrokenUntil,
    gasMaskOn: Boolean(state.gasMaskOn),
    gasFilterPct: clamp(Number(state.gasFilterPct ?? 100), 0, 100),
    infectionSeverity: state.infectionSeverity || null,
    loadoutIds: state.loadoutIds.slice(),
    ammo: state.ammo.slice(), ammoReserve: { ...state.ammoReserve },
    rockets: state.rockets, inv: { ...state.inv },
    quickThrowables: { ...state.quickThrowables },
    quickSupplies: { ...ensureQuickSupplies(state) },
  };
}

export function applyVitalsSnapshot(snap) {
  if (!snap) return;
  state.hp = snap.hp; state.armorHp = snap.armorHp; state.maxArmorHp = snap.maxArmorHp || MAX_ARMOR_HP;
  state.helmetTier = snap.helmetTier; state.helmetHp = snap.helmetHp; state.helmetMaxHp = snap.helmetMaxHp;
  state.riotHp = snap.riotHp; state.riotBrokenUntil = snap.riotBrokenUntil;
  state.gasMaskOn = Boolean(snap.gasMaskOn);
  state.gasFilterPct = Number.isFinite(Number(snap.gasFilterPct)) ? clamp(Number(snap.gasFilterPct), 0, 100) : 100;
  state.infectionSeverity = snap.infectionSeverity || null;
  state.adsSpeedMult = state.gasMaskOn ? 0.85 : 1.0;

  const nextAmmo = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const curW = getSlotWeapon(i);
    if (!curW) {
      nextAmmo[i] = 0;
      continue;
    }
    const maxMag = Math.max(1, Number(curW.mag) || 1);
    const sameWeapon = !Array.isArray(snap.loadoutIds) || snap.loadoutIds[i] === state.loadoutIds[i];
    if (sameWeapon && Array.isArray(snap.ammo) && Number.isFinite(Number(snap.ammo[i]))) {
      nextAmmo[i] = clamp(Math.floor(Number(snap.ammo[i])), 0, maxMag);
    } else {
      nextAmmo[i] = maxMag;
    }
  }
  state.ammo = nextAmmo;

  state.ammoReserve = { ...snap.ammoReserve };
  state.rockets = snap.rockets; state.inv = { ...snap.inv };
  state.quickThrowables = { ...snap.quickThrowables };
  if (snap.quickSupplies) state.quickSupplies = { ...snap.quickSupplies };
  clampAllSlotAmmo();
}

export function ensureCraftPartsObj() {
  if (!state.craftParts || typeof state.craftParts !== "object") state.craftParts = {};
  (typeof window !== "undefined" && Array.isArray(window.CRAFT_PARTS_DATA) ? window.CRAFT_PARTS_DATA : []).forEach((pt) => {
    state.craftParts[pt.id] = Math.max(0, Math.floor(Number(state.craftParts[pt.id] || 0)));
  });
  return state.craftParts;
}

export function migrateLegacyPartsToDetailed() {
  const cp = ensureCraftPartsObj();
  if (!state.parts || typeof state.parts !== "object") return;
  const mapFirst = { t1: "p1_screw", t2: "p2_carbon", t3: "p3_lens", t4: "p4_ti" };
  Object.keys(mapFirst).forEach((k) => {
    const oldVal = Math.max(0, Math.floor(Number(state.parts[k] || 0)));
    if (oldVal > 0) { cp[mapFirst[k]] = (cp[mapFirst[k]] || 0) + oldVal; state.parts[k] = 0; }
  });
}

export function ensureTierBlueprints() {
  if (!state.tierBlueprints || typeof state.tierBlueprints !== "object") state.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => { state.tierBlueprints[k] = Math.max(0, Math.floor(Number(state.tierBlueprints[k] || 0))); });
  return state.tierBlueprints;
}

export function getWeaponCraftRecipe(w) {
  return (typeof window !== "undefined" && window.ItemDB?.getWeaponPartRecipe)
    ? window.ItemDB.getWeaponPartRecipe(w.tier || 1, isHeavyWeapon(w), w.id)
    : [{ partId: "p1_screw", count: 2 }];
}

export function getAttachmentCraftRecipe(tier, attId = "") {
  return (typeof window !== "undefined" && window.ItemDB?.getAttachmentPartRecipe)
    ? window.ItemDB.getAttachmentPartRecipe(tier || 1, attId)
    : [{ partId: "p1_steel", count: 1 }];
}

export function getCraftPartName(partId) {
  const pt = typeof window !== "undefined" ? window.ItemDB?.getCraftPart?.(partId) : null;
  return pt ? `[T${pt.tier}]${pt.name?.zh || partId}` : partId;
}

export function findAvailableBlueprint(w) {
  const tb = ensureTierBlueprints();
  const tierKey = `t${clamp(w.tier || 1, 1, 5)}`;
  if (Number(state.blueprints?.[w.id] || 0) >= 1) return { ok: true, kind: "specific", label: "專屬設計圖", bonusRate: 0 };
  if ((tb[tierKey] || 0) >= 1) return { ok: true, kind: "tier", key: tierKey, label: `T${w.tier}藍圖`, bonusRate: 0 };
  if (Number(state.uniBlueprints || 0) >= 1) return { ok: true, kind: "uni", label: "通用藍圖", bonusRate: 0 };
  if ((tb.t5 || 0) >= 1) return { ok: true, kind: "t5", key: "t5", label: "T5珍品藍圖", bonusRate: 15 };
  return { ok: false, kind: "none", label: `T${w.tier}藍圖`, bonusRate: 0 };
}

export function makeCodenameDocId(name) {
  const norm = String(name || "").trim().toLowerCase();
  return norm ? encodeURIComponent(norm).replace(/\./g, "%2E").slice(0, 80) : "";
}

export function makeIntegritySig() {
  const raw = `${state.uid}|${Math.floor(state.coins)}|${Math.floor(state.points)}|${Math.floor(state.techStones)}|${state.ownedWeapons.length}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
