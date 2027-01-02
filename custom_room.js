// ==========================================================
// GLOBAL AR HUNT V11.5 - 玩家自訂對戰房與獨立位面隔離模組 (custom_room.js)
// 1. 支援 4 碼開房／加房、選填密碼、- [數字] + 自訂時間與擊殺數、8 項多選禁用按鈕與內聯錯誤提示
// 2. 等候大廳（準備／未準備）與勝利結算共用個人頭像卡（含角色頭像、預留工會圖案／名稱、勳章與自動置中）
// 3. 全面移除 Emoji 改由 pixel_icons.js?v=12.0 繪製像素圖示，橫幅更新加入字串快取減少每 250ms DOM 重繪
// 4. 開戰自動補配合法武器並隔離感染區防毒面具狀態，退房 100% 還原戰前狀態；保留行動端鍵盤聚焦不重繪保護
// ==========================================================
import { $, clamp, distMeters, fmtMMSS, escHtml } from "./utils.js?v=12.0";
import { playTone } from "./audio.js?v=12.0";
import { getMedalMeta } from "./missions.js?v=12.0";
import { APPEARANCE_OPTIONS, DEFAULT_APPEARANCE, drawPixelAnimeFace } from "./sprites.js?v=12.0";
import {
  state, nowMs, MAX_HP, MAX_ARMOR_HP, INDOOR_MATCH_KEY,
  WEAPON_MAP, isHeavyWeapon, isLauncherWeapon, getComputedWeaponStats,
  clampAllSlotAmmo, createVitalsSnapshot, applyVitalsSnapshot,
} from "./state.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

export const ROOM_RADIUS_OPTIONS = [30, 80, 150];
export const ROOM_OOB_LIMIT_MS = 8000;
export const ROOM_MAX_PLAYERS = 12;

export const ROOM_BAN_ITEMS = [
  { key: "frag",     icon: "frag",     label: "破片手榴彈" },
  { key: "flash",    icon: "flash",    label: "閃光彈" },
  { key: "smoke",    icon: "smoke",    label: "煙霧彈" },
  { key: "launcher", icon: "rocket",   label: "爆裂重武/榴彈" },
  { key: "sniper",   icon: "optic",    label: "狙擊槍" },
  { key: "shotgun",  icon: "ammo_12g", label: "霰彈槍" },
  { key: "lmg",      icon: "gun",      label: "輕機槍" },
  { key: "riot",     icon: "shield",   label: "防爆盾" },
  { key: "no_pc_nerf", icon: "sword",  label: "取消PC對手機-30%（同傷競技）" },
];

const MATCH_MODE_LABELS = {
  generic: "通用人形（免拍照）",
  clothing: "衣物特徵過濾",
  accessory: "配件色塊識別",
  clothing_accessory: "衣物＋配件雙重識別",
};

function resolveIconKey(rawIcon, fallback = "medal") {
  const s = String(rawIcon || "").trim();
  return /^(px:)?[a-z0-9_]+$/i.test(s) ? s : fallback;
}

let deps = {
  getDb: () => null,
  getFb: () => null,
  showToast: () => {},
  openModal: () => {},
  closeAllModals: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
  syncDungeonMapPins: () => {},
  syncAiModeUi: () => {},
  renderWeaponStrip: () => {},
  openClothingScan: () => {},
  isBusyInPve: () => false,
  onOobEliminated: () => {},
  onRoomStateChanged: () => {},
};

let roomUnsub = null;
let preRoomSnapshot = null;
let preRoomLoadoutIds = null;
let preRoomWeaponIdx = 0;
let preRoomMatchMode = null;
let lastOobWarnSec = -1;
let lastBannerSyncMs = 0;
let lastBannerHtml = "";
let lastEndRoomSentMs = 0;
let lastEndRoomCode = "";
let inlineStatusMsg = "";
let inlineStatusIsErr = false;
let busyRequest = false;
let resizeBound = false;
let lastRenderedLandscape = null;

// 建房與加房表單記憶值
const formCfg = {
  mode: "ffa",          // "ffa" | "tdm"
  radiusM: 80,          // 30 | 80 | 150
  durationMin: 10,      // 1 ~ 60
  killGoal: 10,         // 1 ~ 200
  password: "",         // 選填密碼（留空＝公開房）
  joinCode: "",
  joinPass: "",
  bannedItems: ["frag", "launcher"], // 預設禁用破片手榴彈與爆裂重武（可自由複選）
  matchMode: "generic", // "generic" | "clothing" | "accessory" | "clothing_accessory"
};

function ensureRoomStateFields() {
  if (typeof state.customRoomId !== "string") state.customRoomId = "";
  if (typeof state.customRoomTeam !== "string") state.customRoomTeam = "";
  if (state.customRoom === undefined) state.customRoom = null;
  if (typeof state.customRoomOobUntil !== "number") state.customRoomOobUntil = 0;
}

function setInlineMsg(msg = "", isErr = false) {
  inlineStatusMsg = String(msg || "");
  inlineStatusIsErr = Boolean(isErr);
  const el = $("cr-inline-msg");
  if (!el) return;
  if (!inlineStatusMsg) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.classList.remove("hidden");
  el.style.color = inlineStatusIsErr ? "#fca5a5" : "#86efac";
  el.style.borderColor = inlineStatusIsErr ? "rgba(239,68,68,0.65)" : "rgba(74,222,128,0.55)";
  el.textContent = inlineStatusMsg;
}

export function initCustomRoom(options = {}) {
  deps = { ...deps, ...options };
  ensureRoomStateFields();
  if (!resizeBound && typeof window !== "undefined") {
    resizeBound = true;
    const onResize = () => {
      const m = $("modal-custom-room");
      if (!m || m.classList.contains("hidden")) return;
      // 鍵盤彈出或正在輸入框打字時不重繪，避免搶走焦點與關閉鍵盤
      const act = document.activeElement;
      if (act && m.contains(act) && /^(INPUT|TEXTAREA|SELECT)$/i.test(act.tagName)) return;
      // 僅在進房後且直／橫向真的切換時才重排（藍紅上／下、左／右）
      const isLand = window.innerWidth > window.innerHeight;
      if (!state.customRoomId || isLand === lastRenderedLandscape) return;
      lastRenderedLandscape = isLand;
      renderCustomRoomModal();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
  }
}

export function isCustomRoomActive(st = state) {
  return Boolean(st?.customRoomId);
}

export function isCustomRoomPlaying(st = state) {
  return Boolean(st?.customRoomId && st?.customRoom?.status === "playing");
}

export function isCustomRoomLoadoutLocked(st = state) {
  return Boolean(st?.customRoomId);
}

export function getCustomRoomBannedList(st = state) {
  if (!st?.customRoomId || !st.customRoom) return [];
  if (Array.isArray(st.customRoom.bannedItems)) return st.customRoom.bannedItems;
  if (st.customRoom.noExplosives) return ["frag", "launcher"];
  return [];
}

export function isCustomRoomItemBanned(st = state, itemKey = "") {
  if (!st?.customRoomId || !itemKey) return false;
  return getCustomRoomBannedList(st).includes(itemKey);
}

export function isCustomRoomWeaponBanned(st = state, weapon = null) {
  if (!st?.customRoomId || !weapon) return false;
  const banned = getCustomRoomBannedList(st);
  if (banned.length === 0) return false;
  if (banned.includes("launcher") && isLauncherWeapon(weapon)) return true;
  const cat = String(weapon.cat || "").toLowerCase();
  if (banned.includes("sniper") && cat === "sniper") return true;
  if (banned.includes("shotgun") && cat === "shotgun") return true;
  if (banned.includes("lmg") && cat === "lmg") return true;
  return false;
}

export function isCustomRoomNoExplosives(st = state) {
  return isCustomRoomItemBanned(st, "launcher") || isCustomRoomItemBanned(st, "frag");
}

export function isSameCustomRoomPlane(st = state, other = null) {
  const myRoom = String(st?.customRoomId || "");
  const otherRoom = String(other?.customRoomId || "");
  return myRoom === otherRoom;
}

export function isCustomRoomAlly(st = state, other = null) {
  if (!st?.customRoomId) return false;
  if ((st.customRoom?.mode || "ffa") !== "tdm") return false;
  const myTeam = String(st.customRoomTeam || "");
  const otherTeam = String(other?.customRoomTeam || "");
  return Boolean(myTeam && otherTeam && myTeam === otherTeam);
}

export function parseCustomRoomInviteFromUrl() {
  try {
    const qs = new URLSearchParams(window.location.search);
    const raw = (qs.get("room") || qs.get("croom") || "").trim().replace(/\D/g, "").slice(0, 4);
    const pw = (qs.get("pw") || "").trim().slice(0, 16);
    if (pw) formCfg.joinPass = pw;
    return raw.length === 4 ? raw : "";
  } catch (_) {
    return "";
  }
}

function genRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function detachRoomListener() {
  if (roomUnsub) {
    try { roomUnsub(); } catch (_) {}
    roomUnsub = null;
  }
}

function applyRoomMatchMode(mode) {
  const valid = ["generic", "clothing", "accessory", "clothing_accessory"].includes(mode) ? mode : "generic";
  if (preRoomMatchMode === null) {
    preRoomMatchMode = state.indoorMatchMode || "generic";
  }
  state.indoorMatchMode = valid;
  try { localStorage.setItem(INDOOR_MATCH_KEY, valid); } catch (_) {}
  deps.syncAiModeUi?.();
}

function applyMatchStartLocalSetup(code, data, isMidJoin = false) {
  enforceCustomRoomLegalLoadout();
  state.shieldOn = false;
  state.gasMaskOn = false;
  state.infectionSeverity = null;
  state.hp = MAX_HP;
  state.armorHp = state.maxArmorHp || MAX_ARMOR_HP;
  state.deadUntil = 0;
  state.manualRevivePending = false;
  state.customRoomOobUntil = 0;
  state.forcedShieldUntil = nowMs() + 5000;
  lastOobWarnSec = -1;
  lastEndRoomSentMs = 0;
  lastEndRoomCode = "";
  deps.closeAllModals?.();
  playTone("loot");
  const prefix = isMidJoin ? `[開戰] 已中途加入開戰房 #${code}` : `[開戰] 對戰房 #${code} 開戰`;
  deps.showToast?.(`${prefix}（5 秒開局保護 · 範圍 ${data.radiusM}m · 搶 ${data.killGoal} 殺）`, 2800);
}

function restorePreRoomState() {
  if (preRoomSnapshot) {
    applyVitalsSnapshot(preRoomSnapshot);
    preRoomSnapshot = null;
  }
  if (Array.isArray(preRoomLoadoutIds) && preRoomLoadoutIds.length === 3) {
    state.loadoutIds = preRoomLoadoutIds.slice();
    state.weaponIdx = clamp(preRoomWeaponIdx || 0, 0, 2);
    state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
    clampAllSlotAmmo();
    preRoomLoadoutIds = null;
    deps.renderWeaponStrip?.();
  }
  if (preRoomMatchMode !== null) {
    state.indoorMatchMode = preRoomMatchMode;
    try { localStorage.setItem(INDOOR_MATCH_KEY, preRoomMatchMode); } catch (_) {}
    preRoomMatchMode = null;
    deps.syncAiModeUi?.();
  }
}

// ── 開戰自動檢查武器合法性：若身上武器全數（或部分）為禁用武器，自動從玩家已擁有武器庫補配 ──
export function enforceCustomRoomLegalLoadout() {
  if (!state.customRoomId || !state.customRoom) return false;
  const banned = getCustomRoomBannedList(state);
  if (banned.length === 0) return false;

  if (banned.includes("riot") && state.riotActive) {
    state.riotActive = false;
  }
  if (state.heldThrowable && banned.includes(state.heldThrowable)) {
    state.heldThrowable = null;
    state.fragEquipped = false;
  }

  const ownedIds = Array.isArray(state.ownedWeapons) ? state.ownedWeapons : [];
  const legalOwned = ownedIds
    .map((id) => WEAPON_MAP.get(id))
    .filter((w) => w && !isCustomRoomWeaponBanned(state, w));

  const legalPrimaries = legalOwned.filter((w) => w.cat !== "pistol");
  const legalPistols = legalOwned.filter((w) => w.cat === "pistol");

  const nextLoadout = (Array.isArray(state.loadoutIds) ? state.loadoutIds : [null, null, null]).slice(0, 3);
  let changed = false;

  for (let i = 0; i < 3; i++) {
    const id = nextLoadout[i];
    if (!id) continue;
    const w = WEAPON_MAP.get(id);
    if (w && isCustomRoomWeaponBanned(state, w)) {
      changed = true;
      const pool = i === 2 ? (legalPistols.length ? legalPistols : legalOwned) : (legalPrimaries.length ? legalPrimaries : legalOwned);
      const pick = pool.find((cand) => !nextLoadout.includes(cand.id)) || pool[0] || null;
      nextLoadout[i] = pick ? pick.id : null;
    }
  }

  // 若重武占格規則導致第 2 格衝突，清理第 2 格
  if (nextLoadout[0] && isHeavyWeapon(WEAPON_MAP.get(nextLoadout[0]))) {
    nextLoadout[1] = null;
  }

  // 保底：確保至少有一把合法武器在身上
  if (!nextLoadout.some(Boolean) && legalOwned.length > 0) {
    nextLoadout[0] = legalOwned[0].id;
    changed = true;
  }

  if (changed) {
    state.loadoutIds = nextLoadout;
    state.ammo = state.loadoutIds.map((id) => (id ? (getComputedWeaponStats(id)?.mag || 30) : 0));
    clampAllSlotAmmo();
    const curW = state.loadoutIds[state.weaponIdx] ? WEAPON_MAP.get(state.loadoutIds[state.weaponIdx]) : null;
    if (!curW || isCustomRoomWeaponBanned(state, curW)) {
      const validIdx = state.loadoutIds.findIndex((id) => Boolean(id));
      state.weaponIdx = validIdx >= 0 ? validIdx : 0;
    }
    deps.renderWeaponStrip?.();
    deps.showToast?.("偵測到禁用武器，系統已自動從你的武器庫補配合法裝備", 2600);
  }
  return changed;
}

function buildSelfPlayerRecord(team, existing = null) {
  return {
    uid: state.uid,
    codename: state.codename || "特勤",
    team,
    ready: Boolean(existing?.ready),
    kills: Number(existing?.kills || 0),
    deaths: Number(existing?.deaths || 0),
    joinedAt: Number(existing?.joinedAt || nowMs()),
    clothingSummary: state.clothingSig?.summary || "",
    equippedMedal: state.equippedMedal || "",
    guildName: state.guildName || "",
    guildIcon: state.guildIcon || "",
    appearance: state.appearance ? { ...DEFAULT_APPEARANCE, ...state.appearance } : { ...DEFAULT_APPEARANCE },
  };
}

function pickBalancedTeam(playersObj = {}) {
  let redCnt = 0;
  let blueCnt = 0;
  Object.values(playersObj || {}).forEach((p) => {
    if (!p) return;
    if (p.team === "red") redCnt += 1;
    else if (p.team === "blue") blueCnt += 1;
  });
  return blueCnt <= redCnt ? "blue" : "red";
}

function attachRoomListener(code) {
  detachRoomListener();
  lastEndRoomSentMs = 0;
  lastEndRoomCode = "";
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.onSnapshot || !code) return;

  roomUnsub = fb.onSnapshot(fb.doc(db, "custom_rooms", code), (snap) => {
    if (!snap.exists()) {
      if (state.customRoomId === code) {
        deps.showToast?.("房主已解散對戰房，已返回大世界並還原狀態", 2400);
        leaveCustomRoom(true);
      }
      return;
    }

    const prevStatus = state.customRoom?.status || "";
    const data = snap.data() || {};
    state.customRoom = data;

    const myRec = data.players?.[state.uid];
    if (!myRec) {
      if (state.customRoomId === code) {
        deps.showToast?.("你已不在對戰房名單中，已返回大世界", 2200);
        leaveCustomRoom(true);
      }
      return;
    }

    const nextTeam = data.mode === "tdm" ? (myRec.team === "blue" ? "blue" : "red") : "ffa";
    const teamChanged = state.customRoomTeam !== nextTeam;
    state.customRoomTeam = nextTeam;

    if (data.matchMode && state.indoorMatchMode !== data.matchMode) {
      applyRoomMatchMode(data.matchMode);
    }

    let openEndedModal = false;

    // 偵測開戰轉換：檢查並補配合法武器、滿血滿甲、給予 5 秒開局保護並關閉彈窗
    if (prevStatus !== "playing" && data.status === "playing") {
      applyMatchStartLocalSetup(code, data, false);
      deps.syncSelf?.(true);
    } else if (prevStatus === "playing" && data.status === "ended") {
      state.firing = false;
      state.customRoomOobUntil = 0;
      state.forcedShieldUntil = nowMs() + 5000;
      lastEndRoomSentMs = 0;
      lastEndRoomCode = "";
      playTone("loot");
      const winText = data.winnerLabel ? `[結算] ${data.winnerLabel}` : "[結算] 對戰結束";
      deps.showToast?.(`${winText}！已開啟戰績結算面板`, 3400);
      openEndedModal = true;
      deps.syncSelf?.(true);
    } else if (teamChanged) {
      deps.syncSelf?.(true);
    }

    renderCustomRoomModal();
    if (openEndedModal) {
      deps.openModal?.("modal-custom-room");
    }
    updateCustomRoomBanner(nowMs());
    deps.updateHudDom?.();
    deps.onRoomStateChanged?.(data);
  }, () => {});
}

export async function createCustomRoom(customOpts = null) {
  ensureRoomStateFields();
  if (busyRequest) return false;
  if (deps.isBusyInPve?.() || state.inDungeon) {
    setInlineMsg("[鎖定] 副本或快速戰鬥進行中，無法建立對戰房", true);
    deps.showToast?.("[鎖定] 副本或快速戰鬥進行中，無法建立對戰房", 2000);
    return false;
  }
  if (state.customRoomId) {
    setInlineMsg(`你已在對戰房 #${state.customRoomId} 中`, true);
    return false;
  }
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) {
    setInlineMsg("雲端尚未連線，無法建立線上對戰房", true);
    return false;
  }

  busyRequest = true;
  setInlineMsg("正在建立自訂對戰房…", false);
  try {
    const cfg = { ...formCfg, ...(customOpts || {}) };
    const durationMin = clamp(Math.round(Number(cfg.durationMin) || 10), 1, 60);
    const killGoal = clamp(Math.round(Number(cfg.killGoal) || 10), 1, 200);
    const password = String(cfg.password || "").trim().slice(0, 16);
    const bannedItems = Array.isArray(cfg.bannedItems) ? Array.from(new Set(cfg.bannedItems)) : [];

    let code = "";
    for (let i = 0; i < 6; i++) {
      const cand = genRoomCode();
      try {
        const snap = await fb.getDoc(fb.doc(db, "custom_rooms", cand));
        if (!snap.exists()) { code = cand; break; }
        const old = snap.data() || {};
        if (old.updatedAt && (nowMs() - old.updatedAt) > 2 * 60 * 60 * 1000) { code = cand; break; }
      } catch (_) {}
    }
    if (!code) code = genRoomCode();

    const now = nowMs();
    const myTeam = cfg.mode === "tdm" ? "blue" : "ffa";
    const roomDoc = {
      code,
      hostUid: state.uid,
      hostName: state.codename || "房主",
      password,
      status: "lobby",
      mode: cfg.mode === "tdm" ? "tdm" : "ffa",
      radiusM: ROOM_RADIUS_OPTIONS.includes(Number(cfg.radiusM)) ? Number(cfg.radiusM) : 80,
      durationMin,
      killGoal,
      bannedItems,
      noExplosives: bannedItems.includes("frag") || bannedItems.includes("launcher"),
      matchMode: MATCH_MODE_LABELS[cfg.matchMode] ? cfg.matchMode : "generic",
      centerLat: Number((state.lat || 0).toFixed(6)),
      centerLng: Number((state.lng || 0).toFixed(6)),
      startedAt: 0,
      endsAt: 0,
      winnerLabel: "",
      teamScores: { red: 0, blue: 0 },
      players: {
        [state.uid]: buildSelfPlayerRecord(myTeam, { ready: true, joinedAt: now }),
      },
      createdAt: now,
      updatedAt: now,
      expireAt: typeof fb?.makeExpireAt === "function"
        ? fb.makeExpireAt(24 * 60 * 60 * 1000)
        : (fb?.Timestamp?.fromMillis ? fb.Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000) : new Date(Date.now() + 24 * 60 * 60 * 1000)),
    };

    await fb.setDoc(fb.doc(db, "custom_rooms", code), roomDoc);

    preRoomSnapshot = createVitalsSnapshot();
    preRoomLoadoutIds = Array.isArray(state.loadoutIds) ? state.loadoutIds.slice() : null;
    preRoomWeaponIdx = Number(state.weaponIdx || 0);
    state.customRoomId = code;
    state.customRoomTeam = myTeam;
    state.customRoom = roomDoc;
    state.customRoomOobUntil = 0;
    applyRoomMatchMode(roomDoc.matchMode);
    attachRoomListener(code);

    setInlineMsg("", false);
    playTone("loot");
    deps.showToast?.(`已建立對戰房 #${code}${password ? "（已設密碼）" : "（公開房）"}`, 2400);
    deps.syncDungeonMapPins?.();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
    renderCustomRoomModal();
    return true;
  } catch (err) {
    const errMsg = `建立失敗（${err?.code || err?.message || "請確認 Firestore 規則已發布 custom_rooms"}）`;
    setInlineMsg(errMsg, true);
    deps.showToast?.(errMsg, 3200);
    return false;
  } finally {
    busyRequest = false;
  }
}

export async function joinCustomRoom(rawCode, rawPass = "") {
  ensureRoomStateFields();
  if (busyRequest) return false;
  if (deps.isBusyInPve?.() || state.inDungeon) {
    setInlineMsg("[鎖定] 副本或快速戰鬥進行中，無法加入對戰房", true);
    return false;
  }
  const code = String(rawCode || "").trim().replace(/\D/g, "").slice(0, 4);
  const inputPass = String(rawPass || "").trim().slice(0, 16);
  if (code.length !== 4) {
    setInlineMsg("請輸入正確的 4 碼房號", true);
    return false;
  }
  if (state.customRoomId === code) {
    renderCustomRoomModal();
    return true;
  }
  if (state.customRoomId) {
    setInlineMsg(`請先退出目前的對戰房 #${state.customRoomId}`, true);
    return false;
  }

  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) {
    setInlineMsg("雲端尚未連線，無法加入對戰房", true);
    return false;
  }

  busyRequest = true;
  setInlineMsg(`正在搜尋對戰房 #${code}…`, false);
  try {
    const ref = fb.doc(db, "custom_rooms", code);
    const snap = await fb.getDoc(ref);
    if (!snap.exists()) {
      setInlineMsg(`找不到對戰房 #${code}，請確認房號是否正確`, true);
      return false;
    }
    const data = snap.data() || {};
    const roomPass = String(data.password || "").trim();
    if (roomPass && roomPass !== inputPass) {
      setInlineMsg("[鎖定] 房間密碼錯誤，請輸入正確密碼後再加入", true);
      return false;
    }

    const players = data.players || {};
    if (!players[state.uid] && Object.keys(players).length >= ROOM_MAX_PLAYERS) {
      setInlineMsg(`對戰房 #${code} 人數已滿（上限 ${ROOM_MAX_PLAYERS} 人）`, true);
      return false;
    }

    const myTeam = data.mode === "tdm" ? pickBalancedTeam(players) : "ffa";
    const now = nowMs();
    const myEntry = buildSelfPlayerRecord(myTeam, {
      ...(players[state.uid] || {}),
      ready: false,
      joinedAt: now,
    });

    await fb.setDoc(ref, {
      players: { [state.uid]: myEntry },
      updatedAt: now,
    }, { merge: true });

    preRoomSnapshot = createVitalsSnapshot();
    preRoomLoadoutIds = Array.isArray(state.loadoutIds) ? state.loadoutIds.slice() : null;
    preRoomWeaponIdx = Number(state.weaponIdx || 0);
    state.customRoomId = code;
    state.customRoomTeam = myTeam;
    state.customRoom = { ...data, players: { ...players, [state.uid]: myEntry } };
    state.customRoomOobUntil = 0;
    applyRoomMatchMode(data.matchMode || "generic");
    attachRoomListener(code);

    setInlineMsg("", false);
    if (data.status === "playing") {
      // 中途加入已開戰房間：立即執行禁裝補槍、補滿血甲與 5 秒開局保護
      applyMatchStartLocalSetup(code, data, true);
    } else {
      playTone("loot");
      deps.showToast?.(`已加入對戰房 #${code}（獨立位面隔離中）`, 2200);
    }
    deps.syncDungeonMapPins?.();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
    if (data.status !== "playing") {
      renderCustomRoomModal();
    }
    return true;
  } catch (err) {
    const errMsg = `加入失敗（${err?.code || err?.message || "連線異常"}）`;
    setInlineMsg(errMsg, true);
    deps.showToast?.(errMsg, 3200);
    return false;
  } finally {
    busyRequest = false;
  }
}

export async function toggleMyRoomReady() {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || rm.status !== "lobby") return;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;
  const curReady = Boolean(rm.players?.[state.uid]?.ready);
  const nextReady = !curReady;
  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), {
      players: { [state.uid]: { ready: nextReady } },
      updatedAt: nowMs(),
    }, { merge: true });
    playTone("hit");
  } catch (_) {}
}

export async function switchMyRoomTeam(targetTeam) {
  if (!state.customRoomId || !state.customRoom || state.customRoom.mode !== "tdm") return;
  if (state.customRoom.status === "playing") {
    deps.showToast?.("[鎖定] 對戰進行中無法更換陣營", 1600);
    return;
  }
  const team = targetTeam === "blue" ? "blue" : "red";
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;
  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), {
      players: { [state.uid]: { team } },
      updatedAt: nowMs(),
    }, { merge: true });
    state.customRoomTeam = team;
    playTone("hit");
    deps.syncSelf?.(true);
  } catch (_) {}
}

export async function startCustomRoomMatch() {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || busyRequest) return;
  if (rm.hostUid !== state.uid) {
    setInlineMsg("僅房主可點擊開始對戰", true);
    return;
  }
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;

  busyRequest = true;
  lastEndRoomSentMs = 0;
  lastEndRoomCode = "";
  const now = nowMs();
  const durMs = Math.max(1, Number(rm.durationMin || 10)) * 60 * 1000;
  const resetPlayers = {};
  Object.entries(rm.players || {}).forEach(([uid, p]) => {
    if (!p) return;
    resetPlayers[uid] = { ...p, kills: 0, deaths: 0 };
  });

  const expStart = typeof fb?.makeExpireAt === "function"
    ? fb.makeExpireAt(24 * 60 * 60 * 1000)
    : (fb?.Timestamp?.fromMillis ? fb.Timestamp.fromMillis(now + 24 * 60 * 60 * 1000) : null);
  try {
    const startPayload = {
      status: "playing",
      startedAt: now,
      endsAt: now + durMs,
      winnerLabel: "",
      teamScores: { red: 0, blue: 0 },
      players: resetPlayers,
      updatedAt: now,
    };
    if (expStart) startPayload.expireAt = expStart;
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), startPayload, { merge: true });
  } catch (err) {
    setInlineMsg(`開始對戰失敗（${err?.code || "連線異常"}）`, true);
  } finally {
    busyRequest = false;
  }
}

export async function restartCustomRoomLobby() {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || rm.hostUid !== state.uid || busyRequest) return;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;

  busyRequest = true;
  lastEndRoomSentMs = 0;
  lastEndRoomCode = "";
  const resetPlayers = {};
  Object.entries(rm.players || {}).forEach(([uid, p]) => {
    if (!p) return;
    resetPlayers[uid] = { ...p, ready: uid === rm.hostUid };
  });
  const nowRestart = nowMs();
  const expRestart = typeof fb?.makeExpireAt === "function"
    ? fb.makeExpireAt(24 * 60 * 60 * 1000)
    : (fb?.Timestamp?.fromMillis ? fb.Timestamp.fromMillis(nowRestart + 24 * 60 * 60 * 1000) : null);
  try {
    const restartPayload = {
      status: "lobby",
      startedAt: 0,
      endsAt: 0,
      winnerLabel: "",
      players: resetPlayers,
      updatedAt: nowRestart,
    };
    if (expRestart) restartPayload.expireAt = expRestart;
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), restartPayload, { merge: true });
  } catch (_) {
  } finally {
    busyRequest = false;
  }
}

export async function leaveCustomRoom(silentRemote = false) {
  ensureRoomStateFields();
  const code = state.customRoomId;
  const rm = state.customRoom;
  detachRoomListener();

  if (code && !silentRemote && rm) {
    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      try {
        const players = { ...(rm.players || {}) };
        delete players[state.uid];
        const remainUids = Object.keys(players);
        if (remainUids.length === 0 && fb.deleteDoc) {
          await fb.deleteDoc(fb.doc(db, "custom_rooms", code));
        } else {
          const nextHostUid = (rm.hostUid === state.uid && remainUids.length > 0) ? remainUids[0] : (rm.hostUid || "");
          const nextHostName = players[nextHostUid]?.codename || rm.hostName || "房主";
          await fb.setDoc(fb.doc(db, "custom_rooms", code), {
            ...rm,
            hostUid: nextHostUid,
            hostName: nextHostName,
            players,
            updatedAt: nowMs(),
          }, { merge: false });
        }
      } catch (_) {}
    }
  }

  state.customRoomId = "";
  state.customRoomTeam = "";
  state.customRoom = null;
  state.customRoomOobUntil = 0;
  lastOobWarnSec = -1;
  lastBannerHtml = "";
  lastEndRoomSentMs = 0;
  lastEndRoomCode = "";
  setInlineMsg("", false);

  restorePreRoomState();
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + 5000);
  $("custom-room-banner")?.classList.add("hidden");

  if (!silentRemote && code) {
    deps.showToast?.(`已離開對戰房 #${code}（戰前配裝與狀態已還原 · 附 5 秒保護）`, 2200);
  }
  deps.syncDungeonMapPins?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  renderCustomRoomModal();
  deps.onRoomStateChanged?.(null);
}

function resolveWinnerLabel(rm) {
  if (!rm) return "平手";
  if (rm.mode === "tdm") {
    const r = Number(rm.teamScores?.red || 0);
    const b = Number(rm.teamScores?.blue || 0);
    if (b > r) return `藍隊勝出 (${b} : ${r})`;
    if (r > b) return `紅隊勝出 (${r} : ${b})`;
    return `藍紅平手 (${b} : ${r})`;
  }
  const sorted = Object.values(rm.players || {}).sort((a, b) => (b.kills || 0) - (a.kills || 0) || (a.deaths || 0) - (b.deaths || 0));
  if (!sorted.length) return "平手";
  const top = sorted[0];
  return `冠軍 ${top.codename || "特勤"} (${top.kills || 0} 殺)`;
}

export async function recordCustomRoomKill(killerUid, victimUid) {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || rm.status !== "playing") return;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;

  const canInc = typeof fb.increment === "function";
  const nextPlayersLocal = { ...(rm.players || {}) };
  const nextTeamScoresLocal = { red: Number(rm.teamScores?.red || 0), blue: Number(rm.teamScores?.blue || 0) };
  const playersPatch = {};
  const teamScoresPatch = {};

  if (victimUid && nextPlayersLocal[victimUid]) {
    const nextD = Number(nextPlayersLocal[victimUid].deaths || 0) + 1;
    nextPlayersLocal[victimUid] = { ...nextPlayersLocal[victimUid], deaths: nextD };
    playersPatch[victimUid] = { deaths: canInc ? fb.increment(1) : nextD };
  }
  if (killerUid && killerUid !== victimUid && nextPlayersLocal[killerUid]) {
    const nextK = Number(nextPlayersLocal[killerUid].kills || 0) + 1;
    nextPlayersLocal[killerUid] = { ...nextPlayersLocal[killerUid], kills: nextK };
    playersPatch[killerUid] = {
      ...(playersPatch[killerUid] || {}),
      kills: canInc ? fb.increment(1) : nextK,
    };
    if (rm.mode === "tdm") {
      const kt = nextPlayersLocal[killerUid].team === "blue" ? "blue" : "red";
      nextTeamScoresLocal[kt] += 1;
      teamScoresPatch[kt] = canInc ? fb.increment(1) : nextTeamScoresLocal[kt];
    }
  }

  const goal = Math.max(1, Number(rm.killGoal || 10));
  let reachedGoal = false;
  if (rm.mode === "tdm") {
    reachedGoal = nextTeamScoresLocal.red >= goal || nextTeamScoresLocal.blue >= goal;
  } else if (killerUid && nextPlayersLocal[killerUid]) {
    reachedGoal = Number(nextPlayersLocal[killerUid].kills || 0) >= goal;
  }

  const nextRoom = { ...rm, players: nextPlayersLocal, teamScores: nextTeamScoresLocal };
  const patch = { updatedAt: nowMs() };
  if (Object.keys(playersPatch).length > 0) patch.players = playersPatch;
  if (Object.keys(teamScoresPatch).length > 0) patch.teamScores = teamScoresPatch;
  if (reachedGoal) {
    patch.status = "ended";
    patch.winnerLabel = resolveWinnerLabel(nextRoom);
  }

  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), patch, { merge: true });
  } catch (_) {}
}

export function stepCustomRoom(now = nowMs()) {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm) {
    $("custom-room-banner")?.classList.add("hidden");
    return;
  }

  if (rm.status === "playing" && rm.endsAt > 0 && now >= rm.endsAt) {
    const isHost = rm.hostUid === state.uid;
    const canTriggerEnd = isHost || now >= rm.endsAt + 4000;
    if (canTriggerEnd && (lastEndRoomCode !== state.customRoomId || now - lastEndRoomSentMs >= 3000)) {
      lastEndRoomCode = state.customRoomId;
      lastEndRoomSentMs = now;
      const db = deps.getDb?.();
      const fb = deps.getFb?.();
      if (db && fb?.doc && fb?.setDoc) {
        fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), {
          status: "ended",
          winnerLabel: resolveWinnerLabel(rm),
          updatedAt: now,
        }, { merge: true }).catch(() => {});
      }
    }
  }

  const alive = !state.manualRevivePending && now >= (state.deadUntil || 0) && state.hp > 0;
  if (rm.status === "playing" && alive && Number.isFinite(rm.centerLat) && Number.isFinite(rm.centerLng)) {
    const maxR = Number(rm.radiusM || 80);
    const d = distMeters(state.lat, state.lng, rm.centerLat, rm.centerLng);
    if (d > maxR + 2) {
      if (!state.customRoomOobUntil) {
        state.customRoomOobUntil = now + ROOM_OOB_LIMIT_MS;
        lastOobWarnSec = 8;
        playTone("empty");
        deps.showToast?.(`[出界警告] 已超出對戰房範圍 (${Math.round(d)}m/${maxR}m)，8 秒內返回否則判定陣亡`, 2400);
      } else {
        const remSec = Math.max(0, Math.ceil((state.customRoomOobUntil - now) / 1000));
        if (remSec > 0 && remSec <= 5 && remSec !== lastOobWarnSec) {
          lastOobWarnSec = remSec;
          playTone("empty");
        }
        if (now >= state.customRoomOobUntil) {
          state.customRoomOobUntil = 0;
          lastOobWarnSec = -1;
          deps.onOobEliminated?.();
        }
      }
    } else if (state.customRoomOobUntil) {
      state.customRoomOobUntil = 0;
      lastOobWarnSec = -1;
      deps.showToast?.("已返回對戰房作戰範圍內", 1400);
    }
  } else if (state.customRoomOobUntil) {
    state.customRoomOobUntil = 0;
    lastOobWarnSec = -1;
  }

  if (now - lastBannerSyncMs >= 250) {
    lastBannerSyncMs = now;
    updateCustomRoomBanner(now);
  }
}

export function updateCustomRoomBanner(now = nowMs()) {
  const bar = $("custom-room-banner");
  const txt = $("custom-room-banner-text");
  if (!bar || !txt) return;
  const rm = state.customRoom;
  if (!state.customRoomId || !rm) {
    bar.classList.add("hidden");
    lastBannerHtml = "";
    return;
  }
  bar.classList.remove("hidden");

  const modeTag = rm.mode === "tdm" ? "紅藍死鬥" : "個人大亂鬥";
  const myRec = rm.players?.[state.uid];
  const myK = Number(myRec?.kills || 0);
  const oobLeft = state.customRoomOobUntil > now ? Math.ceil((state.customRoomOobUntil - now) / 1000) : 0;

  let nextHtml = "";
  if (oobLeft > 0) {
    bar.style.borderColor = "rgba(239, 68, 68, 0.9)";
    nextHtml = `${pxIconHtml("warn", 12)} 出界警告！${oobLeft} 秒內返回 ${rm.radiusM}m 戰場內，否則判定陣亡！`;
  } else {
    bar.style.borderColor = "rgba(56, 189, 248, 0.65)";
    if (rm.status === "lobby") {
      const cnt = Object.keys(rm.players || {}).length;
      nextHtml = `${pxIconHtml("sword", 12)} 房 #${escHtml(rm.code)} [${modeTag} · ${rm.radiusM}m · 搶${rm.killGoal}殺] · 等候中 (${cnt}人 · 已隔離外界)`;
    } else if (rm.status === "playing") {
      const remMs = Math.max(0, Number(rm.endsAt || 0) - now);
      const scoreHtml = rm.mode === "tdm"
        ? `${pxIconHtml("team_blue", 11)} ${rm.teamScores?.blue || 0} : ${rm.teamScores?.red || 0} ${pxIconHtml("team_red", 11)}`
        : `我 ${myK}/${rm.killGoal}殺`;
      nextHtml = `${pxIconHtml("sword", 12)} 房 #${escHtml(rm.code)} · ${scoreHtml} · 剩 ${escHtml(fmtMMSS(remMs))} · ${rm.radiusM}m`;
    } else {
      nextHtml = `${pxIconHtml("flag", 12)} 房 #${escHtml(rm.code)} 已結束 · ${escHtml(rm.winnerLabel || "結算中")}`;
    }
  }

  if (nextHtml !== lastBannerHtml) {
    lastBannerHtml = nextHtml;
    txt.innerHTML = nextHtml;
  }
}

export function copyCustomRoomInvite() {
  if (!state.customRoomId) return;
  const pw = String(state.customRoom?.password || "").trim();
  const pwQuery = pw ? `&pw=${encodeURIComponent(pw)}` : "";
  const url = `${window.location.origin}${window.location.pathname}?room=${state.customRoomId}${pwQuery}`;
  const shareText = `來打 GLOBAL AR HUNT 自訂對戰房！房號：${state.customRoomId}${pw ? `（密碼：${pw}）` : ""}\n${url}`;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(shareText)
      .then(() => deps.showToast?.(`已複製房號 #${state.customRoomId} 邀請連結`, 2000))
      .catch(() => deps.showToast?.(`房號：${state.customRoomId}`, 2200));
  } else {
    deps.showToast?.(`房號：${state.customRoomId}`, 2200);
  }
}

// ── 繪製角色頭像（同步像素動漫五官／髮色／性別／表情／陣營色） ──
function drawPlayerPortraitCanvas(canvas, appearance = null, team = "ffa") {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width || 40;
  const h = canvas.height || 40;
  const app = { ...DEFAULT_APPEARANCE, ...(appearance || {}) };

  const skinList = APPEARANCE_OPTIONS?.skin || [];
  const hairColList = APPEARANCE_OPTIONS?.hairColor || [];
  const skinItem = skinList[Math.abs(Number(app.skin ?? 1)) % Math.max(1, skinList.length)];
  const hairColItem = hairColList[Math.abs(Number(app.hairColor ?? 0)) % Math.max(1, hairColList.length)];
  const skinCol = skinItem?.f || "#ecc0a0";
  const hairCol = hairColItem?.f || "#1a1f2c";
  const isFemale = Number(app.gender || 0) === 1;
  const vestCol = team === "blue" ? "#1d4ed8" : (team === "red" ? "#b91c1c" : "#334155");
  const bgCol = team === "blue" ? "#0c1e3a" : (team === "red" ? "#341016" : "#0f172a");

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, w, h);

  // 肩膀與戰術背心
  ctx.fillStyle = vestCol;
  const shW = isFemale ? w * 0.64 : w * 0.76;
  ctx.fillRect(Math.round((w - shW) * 0.5), Math.round(h * 0.74), Math.round(shW), Math.round(h * 0.26));

  // 脖子
  ctx.fillStyle = skinCol;
  ctx.fillRect(Math.round(w * 0.42), Math.round(h * 0.64), Math.round(w * 0.16), Math.round(h * 0.12));

  // 後髮剪影（女角或長髮型）
  const hairIdx = Math.abs(Number(app.hair ?? 2)) % Math.max(1, (APPEARANCE_OPTIONS?.hair || []).length);
  const hairStyle = APPEARANCE_OPTIONS?.hair?.[hairIdx]?.style || "textured";
  if (hairStyle === "long_str" || hairStyle === "bob" || hairStyle === "ponytail" || hairStyle === "wolf_m" || hairStyle === "wolf_f") {
    ctx.fillStyle = hairColItem?.s || hairCol;
    ctx.fillRect(Math.round(w * 0.18), Math.round(h * 0.24), Math.round(w * 0.64), Math.round(h * 0.50));
  }

  // 像素動漫臉部（32x32 映射）
  const faceSz = Math.round(Math.min(w, h) * 0.50);
  const fx = Math.round((w - faceSz) * 0.5);
  const fy = Math.round(h * 0.20);
  ctx.save();
  ctx.translate(fx, fy);
  drawPixelAnimeFace(ctx, faceSz, faceSz, {
    isFemale,
    skin: app.skin ?? 1,
    hairColor: app.hairColor ?? 0,
    expression: app.expression ?? 0,
  });
  ctx.restore();

  // 頂部髮冠
  ctx.fillStyle = hairCol;
  ctx.fillRect(fx - 2, Math.max(0, fy - Math.round(faceSz * 0.24)), faceSz + 4, Math.round(faceSz * 0.34));
  ctx.restore();
}

// ── 共用個人頭像顯示卡（等候大廳＆勝利結算共用：頭像＋預留工會圖案＋工會名／勳章／名字自動置中） ──
function buildPlayerCardHtml(p, rm, isLobby) {
  const isHost = p.uid === rm.hostUid;
  const isSelf = p.uid === state.uid;
  const medal = p.equippedMedal ? getMedalMeta(p.equippedMedal) : null;
  const guildName = String(p.guildName || "").trim();
  const guildIcon = String(p.guildIcon || "").trim();

  const teamBorder = rm.mode === "tdm"
    ? (p.team === "blue" ? "rgba(59,130,246,0.55)" : "rgba(239,68,68,0.55)")
    : "rgba(148,163,184,0.28)";

  const guildBadgeHtml = guildIcon
    ? (/^(px:)?[a-z0-9_]+$/i.test(guildIcon) ? pxIconHtml(guildIcon, 10) : escHtml(guildIcon.slice(0, 2)))
    : pxIconHtml("guild", 10);

  const guildLine = guildName
    ? `<div style="font-size:10px;color:#93c5fd;font-weight:700;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pxIconHtml(guildIcon || "guild", 10)} ${escHtml(guildName)}</div>`
    : "";
  const medalLine = medal
    ? `<div style="font-size:10px;color:${medal.color || "#fde047"};font-weight:800;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pxIconHtml(resolveIconKey(medal.icon, "medal"), 10, { color: medal.color })} ${escHtml(medal.name)}</div>`
    : "";
  const nameLine = `<div style="font-size:12px;color:#f8fafc;font-weight:800;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(p.codename || "特勤")}${isHost ? ` ${pxIconHtml("crown", 11)}` : ""}${isSelf ? " (你)" : ""}</div>`;

  const rightHtml = isLobby
    ? (p.ready
      ? `<span style="padding:3px 7px;border-radius:6px;font-size:10.5px;font-weight:800;background:rgba(34,197,94,0.2);color:#4ade80;border:1px solid rgba(74,222,128,0.5);white-space:nowrap;">${pxIconHtml("check", 10)} 已準備</span>`
      : `<span style="padding:3px 7px;border-radius:6px;font-size:10.5px;font-weight:700;background:rgba(148,163,184,0.16);color:#cbd5e1;border:1px solid rgba(148,163,184,0.35);white-space:nowrap;">${pxIconHtml("clock", 10)} 未準備</span>`)
    : `<div style="text-align:right;white-space:nowrap;"><b style="font-size:12.5px;color:#fde047;">${p.kills || 0}</b><span class="muted" style="font-size:11px;"> / ${p.deaths || 0}</span></div>`;

  return `
    <div style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:rgba(15,23,42,0.72);border:1px solid ${teamBorder};margin-bottom:5px;">
      <div style="position:relative;width:40px;height:40px;flex-shrink:0;">
        <canvas class="js-cr-avatar" data-uid="${escHtml(p.uid)}" width="40" height="40" style="width:40px;height:40px;border-radius:8px;border:1.5px solid ${teamBorder};display:block;"></canvas>
        <span title="${escHtml(guildName || "尚未加入工會")}" style="position:absolute;right:-4px;bottom:-4px;width:16px;height:16px;border-radius:50%;background:rgba(7,11,18,0.9);border:1px solid rgba(148,163,184,0.45);display:flex;align-items:center;justify-content:center;font-size:9px;color:#94a3b8;">${guildBadgeHtml}</span>
      </div>
      <div style="flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;min-height:40px;">
        ${guildLine}
        ${medalLine}
        ${nameLine}
      </div>
      <div style="flex-shrink:0;">${rightHtml}</div>
    </div>`;
}

export function openCustomRoomModal() {
  ensureRoomStateFields();
  renderCustomRoomModal();
  deps.openModal?.("modal-custom-room");
}

export function renderCustomRoomModal() {
  const body = $("custom-room-body");
  if (!body) return;
  ensureRoomStateFields();
  lastRenderedLandscape = window.innerWidth > window.innerHeight;

  const inlineBannerHtml = `<div id="cr-inline-msg" class="stats-box ${inlineStatusMsg ? "" : "hidden"}" style="margin:0 0 8px 0;padding:6px 8px;font-size:11.5px;font-weight:700;color:${inlineStatusIsErr ? "#fca5a5" : "#86efac"};border-color:${inlineStatusIsErr ? "rgba(239,68,68,0.65)" : "rgba(74,222,128,0.55)"};">${escHtml(inlineStatusMsg)}</div>`;

  // ── 狀態 A：尚未進房（輸入 4 碼＋密碼加入 ／ 建立自訂對戰房） ──
  if (!state.customRoomId || !state.customRoom) {
    const pillRow = (key, opts, fmt) => opts.map((val) => {
      const act = formCfg[key] === val ? "active" : "";
      return `<button type="button" class="style-pill ${act} js-cr-opt" data-key="${key}" data-val="${val}">${fmt(val)}</button>`;
    }).join("");

    const banBtnsHtml = ROOM_BAN_ITEMS.map((item) => {
      const banned = formCfg.bannedItems.includes(item.key);
      return `<button type="button" class="style-pill ${banned ? "active" : ""} js-cr-ban" data-ban="${item.key}" style="${banned ? "border-color:#ef4444;background:rgba(239,68,68,0.22);color:#fecaca;" : ""}">${pxIconHtml(item.icon, 12)} ${escHtml(item.label)}</button>`;
    }).join("");

    body.innerHTML = `
      ${inlineBannerHtml}
      <div class="stats-box" style="margin-top:0;">
        <div style="font-weight:800;margin-bottom:6px;">${pxIconHtml("key", 13)} 輸入 4 碼房號加入好友對戰</div>
        <div class="dg-tool-row" style="gap:6px;flex-wrap:wrap;">
          <input id="input-cr-join-code" class="text-input compact-input" type="tel" maxlength="4" value="${escHtml(formCfg.joinCode)}" placeholder="4 碼房號" style="flex:1;min-width:95px;letter-spacing:2px;font-weight:800;text-align:center;" />
          <input id="input-cr-join-pass" class="text-input compact-input" type="text" maxlength="16" value="${escHtml(formCfg.joinPass)}" placeholder="密碼（公開房留空）" style="flex:1.2;min-width:110px;" />
          <button id="btn-cr-join" type="button" class="btn-mini ally" style="padding:8px 14px;">${pxIconHtml("door", 12)} 加入</button>
        </div>
      </div>

      <div class="stats-box" style="margin-top:8px;">
        <div style="font-weight:800;margin-bottom:8px;">${pxIconHtml("sword", 13)} 建立自訂對戰房（與外界完全隔離）</div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">對戰模式</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("mode", ["ffa", "tdm"], (v) => (v === "tdm"
              ? `${pxIconHtml("team_blue", 11)}${pxIconHtml("team_red", 11)} 紅藍組隊死鬥（團隊總殺）`
              : `${pxIconHtml("gun", 12)} 個人大亂鬥（個人擊殺）`))}
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">戰場範圍（以目前位置為圓心 · 出界 8 秒判陣亡）</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("radiusM", ROOM_RADIUS_OPTIONS, (v) => (v === 30 ? "30m 室內CQB" : (v === 80 ? "80m 鄰里公園" : "150m 大型場地")))}
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <span class="muted" style="font-size:11.5px;">${pxIconHtml("timer", 12)} 對戰時間（分鐘）</span>
          <div style="display:inline-flex;align-items:center;gap:6px;">
            <button id="btn-cr-dur-dec" type="button" class="btn-mini" style="min-width:34px;font-size:15px;">−</button>
            <input id="input-cr-dur" class="text-input compact-input" type="number" min="1" max="60" value="${formCfg.durationMin}" style="width:62px;text-align:center;font-weight:800;padding:5px 4px;" />
            <button id="btn-cr-dur-inc" type="button" class="btn-mini" style="min-width:34px;font-size:15px;">+</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <span class="muted" style="font-size:11.5px;">${pxIconHtml("optic", 12)} 勝利擊殺數（${formCfg.mode === "tdm" ? "團隊總殺" : "個人擊殺"}）</span>
          <div style="display:inline-flex;align-items:center;gap:6px;">
            <button id="btn-cr-kill-dec" type="button" class="btn-mini" style="min-width:34px;font-size:15px;">−</button>
            <input id="input-cr-kill" class="text-input compact-input" type="number" min="1" max="200" value="${formCfg.killGoal}" style="width:62px;text-align:center;font-weight:800;padding:5px 4px;" />
            <button id="btn-cr-kill-inc" type="button" class="btn-mini" style="min-width:34px;font-size:15px;">+</button>
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">${pxIconHtml("lock", 11)} 房間密碼（選填 · 留空則任何人憑房號皆可進入）</div>
          <input id="input-cr-pass" class="text-input compact-input" type="text" maxlength="16" value="${escHtml(formCfg.password)}" placeholder="留空為公開房，輸入則設為密碼房" />
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">${pxIconHtml("search", 11)} 辨人模式（房內統一套用）</div>
          <select id="sel-cr-match-mode" class="mini-select" style="width:100%;padding:6px 8px;">
            <option value="generic" ${formCfg.matchMode === "generic" ? "selected" : ""}>通用人形模式（熟人免拍照）</option>
            <option value="clothing" ${formCfg.matchMode === "clothing" ? "selected" : ""}>衣物特徵過濾（自拍衣物防路人）</option>
            <option value="accessory" ${formCfg.matchMode === "accessory" ? "selected" : ""}>配件色塊識別（臂章／頭飾／胸章）</option>
            <option value="clothing_accessory" ${formCfg.matchMode === "clothing_accessory" ? "selected" : ""}>衣物＋配件雙重識別（高精準防撞衫）</option>
          </select>
        </div>

        <div style="margin-bottom:10px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">${pxIconHtml("ban", 11)} 禁用武器與物品（可複選 · 亮紅為禁用）</div>
          <div class="bag-cat-tabs" style="margin:0;flex-wrap:wrap;gap:5px;">
            ${banBtnsHtml}
          </div>
        </div>

        <button id="btn-cr-create" type="button" class="btn-primary" style="width:100%;">${pxIconHtml("sword", 13)} 建立對戰房並進入等候室</button>
      </div>
      <div class="muted small-note" style="margin-top:6px;">
        • 對戰房內不可更換槍械與配件；若開戰時身上全為禁用武器，系統將自動從你已擁有的武器庫補配。退房 100% 還原狀態。
      </div>
    `;

    body.querySelectorAll(".js-cr-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.key;
        const raw = btn.dataset.val;
        formCfg[k] = k === "radiusM" ? Number(raw) : raw;
        renderCustomRoomModal();
      });
    });
    body.querySelectorAll(".js-cr-ban").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.ban;
        const idx = formCfg.bannedItems.indexOf(key);
        if (idx >= 0) formCfg.bannedItems.splice(idx, 1);
        else formCfg.bannedItems.push(key);
        renderCustomRoomModal();
      });
    });

    const syncDur = (v) => {
      formCfg.durationMin = clamp(Math.round(Number(v) || 1), 1, 60);
      if ($("input-cr-dur")) $("input-cr-dur").value = String(formCfg.durationMin);
    };
    const syncKill = (v) => {
      formCfg.killGoal = clamp(Math.round(Number(v) || 1), 1, 200);
      if ($("input-cr-kill")) $("input-cr-kill").value = String(formCfg.killGoal);
    };
    $("btn-cr-dur-dec")?.addEventListener("click", () => syncDur(formCfg.durationMin - 1));
    $("btn-cr-dur-inc")?.addEventListener("click", () => syncDur(formCfg.durationMin + 1));
    $("input-cr-dur")?.addEventListener("change", (e) => syncDur(e.target.value));
    $("btn-cr-kill-dec")?.addEventListener("click", () => syncKill(formCfg.killGoal - 1));
    $("btn-cr-kill-inc")?.addEventListener("click", () => syncKill(formCfg.killGoal + 1));
    $("input-cr-kill")?.addEventListener("change", (e) => syncKill(e.target.value));
    $("input-cr-pass")?.addEventListener("input", (e) => { formCfg.password = e.target.value; });
    $("input-cr-join-code")?.addEventListener("input", (e) => { formCfg.joinCode = e.target.value; });
    $("input-cr-join-pass")?.addEventListener("input", (e) => { formCfg.joinPass = e.target.value; });
    $("sel-cr-match-mode")?.addEventListener("change", (e) => { formCfg.matchMode = e.target.value; });
    $("btn-cr-create")?.addEventListener("click", () => createCustomRoom());
    $("btn-cr-join")?.addEventListener("click", () => joinCustomRoom($("input-cr-join-code")?.value, $("input-cr-join-pass")?.value));
    return;
  }

  // ── 狀態 B：已在對戰房內（等候大廳 / 對戰中 / 勝利結算） ──
  const rm = state.customRoom;
  const isHost = rm.hostUid === state.uid;
  const isTdm = rm.mode === "tdm";
  const isLobby = rm.status === "lobby";
  const isLandscape = window.innerWidth > window.innerHeight;
  const players = Object.values(rm.players || {}).sort((a, b) => (b.kills || 0) - (a.kills || 0) || (a.deaths || 0) - (b.deaths || 0));
  const myRec = rm.players?.[state.uid];
  const myReady = Boolean(myRec?.ready);
  const readyCnt = players.filter((p) => p && p.ready).length;
  const needScan = rm.matchMode && rm.matchMode !== "generic";
  const bannedList = getCustomRoomBannedList(state);
  const banLabels = bannedList.map((k) => ROOM_BAN_ITEMS.find((it) => it.key === k)?.label || k);

  const statusBadge = rm.status === "playing"
    ? `<span style="color:#4ade80;font-weight:800;">${pxIconHtml("fire", 12)} 對戰進行中</span>`
    : (rm.status === "ended"
      ? `<span style="color:#fde047;font-weight:800;">${pxIconHtml("trophy", 12)} ${escHtml(rm.winnerLabel || "對戰結束")}</span>`
      : `<span style="color:#38bdf8;font-weight:800;">${pxIconHtml("clock", 12)} 等候準備 (${readyCnt}/${players.length})</span>`);

  const tdmScoreHtml = (isTdm && !isLobby)
    ? `<div style="display:flex;justify-content:center;gap:16px;font-size:15px;font-weight:900;margin:6px 0;">
         <span style="color:#60a5fa;">${pxIconHtml("team_blue", 12)} 藍隊 ${rm.teamScores?.blue || 0}</span>
         <span>:</span>
         <span style="color:#f87171;">${pxIconHtml("team_red", 12)} 紅隊 ${rm.teamScores?.red || 0}</span>
       </div>`
    : "";

  const teamPickHtml = (isTdm && isLobby)
    ? `<div class="dg-tool-row" style="margin:6px 0;">
         <button id="btn-cr-team-blue" type="button" class="btn-mini ${state.customRoomTeam === "blue" ? "ally" : ""}" style="flex:1;">${pxIconHtml("team_blue", 11)} 加入藍隊</button>
         <button id="btn-cr-team-red" type="button" class="btn-mini ${state.customRoomTeam === "red" ? "danger" : ""}" style="flex:1;">${pxIconHtml("team_red", 11)} 加入紅隊</button>
       </div>`
    : "";

  const scanBtnHtml = needScan
    ? `<button id="btn-cr-open-scan" type="button" class="btn-mini gold" style="width:100%;margin-top:6px;">${pxIconHtml("camera", 12)} 拍攝衣物／配件特徵（目前：${escHtml(state.clothingSig?.summary || "尚未建檔")}）</button>`
    : "";

  let rosterLayoutHtml = "";
  if (isTdm) {
    const blueList = players.filter((p) => p.team === "blue");
    const redList = players.filter((p) => p.team !== "blue");
    const blueHtml = blueList.length
      ? blueList.map((p) => buildPlayerCardHtml(p, rm, isLobby)).join("")
      : `<div class="muted center-note" style="padding:10px 0;font-size:11px;">藍隊尚無成員</div>`;
    const redHtml = redList.length
      ? redList.map((p) => buildPlayerCardHtml(p, rm, isLobby)).join("")
      : `<div class="muted center-note" style="padding:10px 0;font-size:11px;">紅隊尚無成員</div>`;

    // 直向：上藍下紅；橫向：左藍右紅
    const gridStyle = isLandscape
      ? "display:grid;grid-template-columns:1fr 1fr;gap:8px;max-height:230px;overflow-y:auto;margin-bottom:10px;"
      : "display:flex;flex-direction:column;gap:8px;max-height:250px;overflow-y:auto;margin-bottom:10px;";

    rosterLayoutHtml = `
      <div style="${gridStyle}">
        <div style="padding:6px;border-radius:8px;background:rgba(30,58,138,0.22);border:1px solid rgba(59,130,246,0.4);">
          <div style="font-size:11px;font-weight:800;color:#93c5fd;margin-bottom:4px;">${pxIconHtml("team_blue", 11)} 藍隊 (${blueList.length})</div>
          ${blueHtml}
        </div>
        <div style="padding:6px;border-radius:8px;background:rgba(127,29,29,0.22);border:1px solid rgba(239,68,68,0.4);">
          <div style="font-size:11px;font-weight:800;color:#fca5a5;margin-bottom:4px;">${pxIconHtml("team_red", 11)} 紅隊 (${redList.length})</div>
          ${redHtml}
        </div>
      </div>`;
  } else {
    rosterLayoutHtml = `
      <div style="max-height:240px;overflow-y:auto;margin-bottom:10px;">
        ${players.map((p) => buildPlayerCardHtml(p, rm, isLobby)).join("")}
      </div>`;
  }

  let actionBtns = "";
  if (isLobby) {
    const readyBtn = `<button id="btn-cr-ready" type="button" class="${myReady ? "btn-secondary" : "btn-gold"}" style="flex:1;">${myReady ? `${pxIconHtml("clock", 12)} 取消準備` : `${pxIconHtml("check", 12)} 我準備好了`}</button>`;
    const startBtn = isHost
      ? `<button id="btn-cr-start" type="button" class="btn-primary" style="flex:1.4;">${pxIconHtml("sword", 12)} 開始對戰</button>`
      : "";
    actionBtns = `${readyBtn}${startBtn}`;
  } else if (rm.status === "ended") {
    actionBtns = isHost
      ? `<button id="btn-cr-restart" type="button" class="btn-primary" style="flex:1.6;">${pxIconHtml("refresh", 12)} 返回等候室再戰</button>`
      : `<button type="button" class="btn-secondary" style="flex:1.6;" disabled>等待房主重開…</button>`;
  }

  body.innerHTML = `
    ${inlineBannerHtml}
    <div class="party-summary-card" style="margin-bottom:8px;">
      <div>
        <div class="muted">對戰房號 ${rm.password ? `${pxIconHtml("lock", 11)} 密碼房` : `${pxIconHtml("globe", 11)} 公開房`}（獨立位面）</div>
        <div class="party-code-title"><b>#${escHtml(rm.code)}</b> ${statusBadge}</div>
      </div>
      <button id="btn-cr-copy-invite" type="button" class="btn-mini ally">${pxIconHtml("link", 11)} 複製邀請</button>
    </div>

    <div class="stats-box" style="margin:0 0 8px 0;font-size:11.5px;">
      <div>規則：<b>${isTdm ? "紅藍組隊死鬥" : "個人大亂鬥"}</b> · 範圍 <b>${rm.radiusM}m</b> · <b>${rm.durationMin} 分鐘</b> · 搶 <b>${rm.killGoal} 殺</b></div>
      <div>辨人：<b>${escHtml(MATCH_MODE_LABELS[rm.matchMode] || "通用人形")}</b> · ${pxIconHtml("lock", 11)} 房內禁止更換槍械與配件</div>
      <div>禁用：<b>${banLabels.length ? escHtml(banLabels.join("、")) : "無禁用（全武器開放）"}</b></div>
      ${tdmScoreHtml}
      ${teamPickHtml}
      ${scanBtnHtml}
    </div>

    <div class="muted" style="font-size:11px;margin-bottom:4px;">${pxIconHtml("party", 12)} ${isLobby ? "等候室成員" : "戰績排名（擊殺 / 死亡）"} (${players.length}/${ROOM_MAX_PLAYERS})：</div>
    ${rosterLayoutHtml}

    <div class="dg-tool-row" style="gap:6px;flex-wrap:wrap;">
      ${actionBtns}
      <button id="btn-cr-leave" type="button" class="btn-danger" style="flex:1;">${pxIconHtml("door", 12)} 退出房間</button>
    </div>
  `;

  // 繪製所有玩家的角色頭像
  body.querySelectorAll(".js-cr-avatar").forEach((cv) => {
    const p = rm.players?.[cv.dataset.uid];
    if (p) drawPlayerPortraitCanvas(cv, p.appearance, p.team || "ffa");
  });

  $("btn-cr-copy-invite")?.addEventListener("click", copyCustomRoomInvite);
  $("btn-cr-team-blue")?.addEventListener("click", () => switchMyRoomTeam("blue"));
  $("btn-cr-team-red")?.addEventListener("click", () => switchMyRoomTeam("red"));
  $("btn-cr-open-scan")?.addEventListener("click", () => deps.openClothingScan?.());
  $("btn-cr-ready")?.addEventListener("click", toggleMyRoomReady);
  $("btn-cr-start")?.addEventListener("click", startCustomRoomMatch);
  $("btn-cr-restart")?.addEventListener("click", restartCustomRoomLobby);
  $("btn-cr-leave")?.addEventListener("click", () => leaveCustomRoom(false));
}
