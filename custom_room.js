// ==========================================================
// GLOBAL AR HUNT V11 - 玩家自訂對戰房與獨立位面隔離模組 (custom_room.js)
// 1. 4 碼開房／加房／邀請連結，支援範圍(30/80/150m)、時間(5/10/15分)、擊殺數(5/10/20)、FFA/TDM、禁爆裂物與衣物/配件辨人選配
// 2. 與外界大世界完全隔離 (customRoomId)，房內僅與同房玩家互動；出界 8 秒自動判陣亡
// 3. 進房自動備份血甲、彈藥、消耗品與原辨人設定，退房 100% 還原不損耗大世界物資
// ==========================================================
import { $, clamp, distMeters, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import { playTone } from "./audio.js?v=10.0";
import {
  state, nowMs, MAX_HP, MAX_ARMOR_HP, INDOOR_MATCH_KEY,
  createVitalsSnapshot, applyVitalsSnapshot,
} from "./state.js?v=10.5.3";

export const ROOM_RADIUS_OPTIONS = [30, 80, 150];
export const ROOM_DURATION_OPTIONS = [5, 10, 15];
export const ROOM_KILL_OPTIONS = [5, 10, 20];
export const ROOM_OOB_LIMIT_MS = 8000;
export const ROOM_MAX_PLAYERS = 12;

const MATCH_MODE_LABELS = {
  generic: "通用人形（免拍照）",
  clothing: "衣物特徵過濾",
  accessory: "配件色塊識別",
  clothing_accessory: "衣物＋配件雙重識別",
};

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
  openClothingScan: () => {},
  isBusyInPve: () => false,
  onOobEliminated: () => {},
  onRoomStateChanged: () => {},
};

let roomUnsub = null;
let preRoomSnapshot = null;
let preRoomMatchMode = null;
let lastOobWarnSec = -1;
let lastBannerSyncMs = 0;

// 建房表單記憶值
const formCfg = {
  mode: "ffa",          // "ffa" | "tdm"
  radiusM: 80,          // 30 | 80 | 150
  durationMin: 10,      // 5 | 10 | 15
  killGoal: 10,         // 5 | 10 | 20
  noExplosives: true,   // 禁止爆裂重武與手榴彈
  matchMode: "generic", // "generic" | "clothing" | "accessory" | "clothing_accessory"
};

function ensureRoomStateFields() {
  if (typeof state.customRoomId !== "string") state.customRoomId = "";
  if (typeof state.customRoomTeam !== "string") state.customRoomTeam = "";
  if (state.customRoom === undefined) state.customRoom = null;
  if (typeof state.customRoomOobUntil !== "number") state.customRoomOobUntil = 0;
}

export function initCustomRoom(options = {}) {
  deps = { ...deps, ...options };
  ensureRoomStateFields();
}

export function isCustomRoomActive(st = state) {
  return Boolean(st?.customRoomId);
}

export function isCustomRoomPlaying(st = state) {
  return Boolean(st?.customRoomId && st?.customRoom?.status === "playing");
}

export function isCustomRoomNoExplosives(st = state) {
  return Boolean(st?.customRoomId && st?.customRoom?.noExplosives);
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

function restorePreRoomState() {
  if (preRoomSnapshot) {
    applyVitalsSnapshot(preRoomSnapshot);
    preRoomSnapshot = null;
  }
  if (preRoomMatchMode !== null) {
    state.indoorMatchMode = preRoomMatchMode;
    try { localStorage.setItem(INDOOR_MATCH_KEY, preRoomMatchMode); } catch (_) {}
    preRoomMatchMode = null;
    deps.syncAiModeUi?.();
  }
}

function pickBalancedTeam(playersObj = {}) {
  let redCnt = 0;
  let blueCnt = 0;
  Object.values(playersObj || {}).forEach((p) => {
    if (!p) return;
    if (p.team === "red") redCnt += 1;
    else if (p.team === "blue") blueCnt += 1;
  });
  return redCnt <= blueCnt ? "red" : "blue";
}

function attachRoomListener(code) {
  detachRoomListener();
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.onSnapshot || !code) return;

  roomUnsub = fb.onSnapshot(fb.doc(db, "custom_rooms", code), (snap) => {
    if (!snap.exists()) {
      if (state.customRoomId === code) {
        deps.showToast?.("🚪 房主已解散對戰房，已返回大世界並還原狀態", 2400);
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
        deps.showToast?.("🚪 你已不在對戰房名單中，已返回大世界", 2200);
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

    // 偵測開戰轉換：關閉保護、滿血滿甲、給予 5 秒開局保護並關閉彈窗
    if (prevStatus !== "playing" && data.status === "playing") {
      state.shieldOn = false;
      state.hp = MAX_HP;
      state.armorHp = state.maxArmorHp || MAX_ARMOR_HP;
      state.deadUntil = 0;
      state.manualRevivePending = false;
      state.customRoomOobUntil = 0;
      state.forcedShieldUntil = nowMs() + 5000;
      lastOobWarnSec = -1;
      deps.closeAllModals?.();
      playTone("loot");
      deps.showToast?.(`⚔️ 對戰房 #${code} 開戰！（5 秒開局保護 · 範圍 ${data.radiusM}m · 搶 ${data.killGoal} 殺）`, 2800);
      deps.syncSelf?.(true);
    } else if (prevStatus === "playing" && data.status === "ended") {
      state.firing = false;
      state.customRoomOobUntil = 0;
      state.forcedShieldUntil = nowMs() + 5000;
      playTone("loot");
      const winText = data.winnerLabel ? `🏆 勝者：${data.winnerLabel}` : "🏁 對戰結束";
      deps.showToast?.(`${winText}！可於房間面板查看戰績或再戰一場`, 3400);
      renderCustomRoomModal();
      deps.openModal?.("modal-custom-room");
      deps.syncSelf?.(true);
    } else if (teamChanged) {
      deps.syncSelf?.(true);
    }

    renderCustomRoomModal();
    updateCustomRoomBanner(nowMs());
    deps.updateHudDom?.();
    deps.onRoomStateChanged?.(data);
  }, () => {});
}

export async function createCustomRoom(customOpts = null) {
  ensureRoomStateFields();
  if (deps.isBusyInPve?.() || state.inDungeon) {
    deps.showToast?.("🚫 副本或快速戰鬥進行中，無法建立對戰房", 2000);
    return false;
  }
  if (state.customRoomId) {
    deps.showToast?.(`⚠️ 你已在對戰房 #${state.customRoomId} 中`, 1800);
    return false;
  }
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) {
    deps.showToast?.("⚠️ 雲端尚未連線，無法建立線上對戰房", 2200);
    return false;
  }

  const cfg = { ...formCfg, ...(customOpts || {}) };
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
  const myTeam = cfg.mode === "tdm" ? "red" : "ffa";
  const roomDoc = {
    code,
    hostUid: state.uid,
    hostName: state.codename || "房主",
    status: "lobby",
    mode: cfg.mode === "tdm" ? "tdm" : "ffa",
    radiusM: ROOM_RADIUS_OPTIONS.includes(Number(cfg.radiusM)) ? Number(cfg.radiusM) : 80,
    durationMin: ROOM_DURATION_OPTIONS.includes(Number(cfg.durationMin)) ? Number(cfg.durationMin) : 10,
    killGoal: ROOM_KILL_OPTIONS.includes(Number(cfg.killGoal)) ? Number(cfg.killGoal) : 10,
    noExplosives: Boolean(cfg.noExplosives),
    matchMode: MATCH_MODE_LABELS[cfg.matchMode] ? cfg.matchMode : "generic",
    centerLat: Number((state.lat || 0).toFixed(6)),
    centerLng: Number((state.lng || 0).toFixed(6)),
    startedAt: 0,
    endsAt: 0,
    winnerLabel: "",
    teamScores: { red: 0, blue: 0 },
    players: {
      [state.uid]: {
        uid: state.uid,
        codename: state.codename || "特勤",
        team: myTeam,
        kills: 0,
        deaths: 0,
        joinedAt: now,
        clothingSummary: state.clothingSig?.summary || "",
      },
    },
    createdAt: now,
    updatedAt: now,
  };

  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", code), roomDoc);
  } catch (err) {
    deps.showToast?.(`⚠️ 建立對戰房失敗（${err?.code || "連線異常"}）`, 2200);
    return false;
  }

  preRoomSnapshot = createVitalsSnapshot();
  state.customRoomId = code;
  state.customRoomTeam = myTeam;
  state.customRoom = roomDoc;
  state.customRoomOobUntil = 0;
  applyRoomMatchMode(roomDoc.matchMode);
  attachRoomListener(code);

  playTone("loot");
  deps.showToast?.(`⚔️ 已建立對戰房 #${code}（已與外界完全隔離，退房自動還原狀態）`, 2400);
  deps.syncDungeonMapPins?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  renderCustomRoomModal();
  return true;
}

export async function joinCustomRoom(rawCode) {
  ensureRoomStateFields();
  if (deps.isBusyInPve?.() || state.inDungeon) {
    deps.showToast?.("🚫 副本或快速戰鬥進行中，無法加入對戰房", 2000);
    return false;
  }
  const code = String(rawCode || "").trim().replace(/\D/g, "").slice(0, 4);
  if (code.length !== 4) {
    deps.showToast?.("⚠️ 請輸入正確的 4 碼房號", 1800);
    return false;
  }
  if (state.customRoomId === code) {
    renderCustomRoomModal();
    return true;
  }
  if (state.customRoomId) {
    deps.showToast?.(`⚠️ 請先退出目前的對戰房 #${state.customRoomId}`, 1800);
    return false;
  }

  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.getDoc || !fb?.setDoc) {
    deps.showToast?.("⚠️ 雲端尚未連線，無法加入對戰房", 2200);
    return false;
  }

  try {
    const ref = fb.doc(db, "custom_rooms", code);
    const snap = await fb.getDoc(ref);
    if (!snap.exists()) {
      deps.showToast?.(`❌ 找不到對戰房 #${code}，請確認房號是否正確`, 2200);
      return false;
    }
    const data = snap.data() || {};
    const players = data.players || {};
    if (!players[state.uid] && Object.keys(players).length >= ROOM_MAX_PLAYERS) {
      deps.showToast?.(`🚫 對戰房 #${code} 人數已滿（上限 ${ROOM_MAX_PLAYERS} 人）`, 2000);
      return false;
    }

    const myTeam = data.mode === "tdm" ? pickBalancedTeam(players) : "ffa";
    const now = nowMs();
    const myEntry = {
      uid: state.uid,
      codename: state.codename || "特勤",
      team: myTeam,
      kills: Number(players[state.uid]?.kills || 0),
      deaths: Number(players[state.uid]?.deaths || 0),
      joinedAt: now,
      clothingSummary: state.clothingSig?.summary || "",
    };

    await fb.setDoc(ref, {
      players: { [state.uid]: myEntry },
      updatedAt: now,
    }, { merge: true });

    preRoomSnapshot = createVitalsSnapshot();
    state.customRoomId = code;
    state.customRoomTeam = myTeam;
    state.customRoom = { ...data, players: { ...players, [state.uid]: myEntry } };
    state.customRoomOobUntil = 0;
    applyRoomMatchMode(data.matchMode || "generic");
    attachRoomListener(code);

    playTone("loot");
    deps.showToast?.(`⚔️ 已加入對戰房 #${code}（獨立位面隔離中）`, 2200);
    deps.syncDungeonMapPins?.();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
    renderCustomRoomModal();
    return true;
  } catch (err) {
    deps.showToast?.(`⚠️ 加入對戰房失敗（${err?.code || "連線異常"}）`, 2200);
    return false;
  }
}

export async function switchMyRoomTeam(targetTeam) {
  if (!state.customRoomId || !state.customRoom || state.customRoom.mode !== "tdm") return;
  if (state.customRoom.status === "playing") {
    deps.showToast?.("🚫 對戰進行中無法更換陣營", 1600);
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
  if (!state.customRoomId || !rm) return;
  if (rm.hostUid !== state.uid) {
    deps.showToast?.("⚠️ 僅房主可點擊開始對戰", 1600);
    return;
  }
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;

  const now = nowMs();
  const durMs = Math.max(1, Number(rm.durationMin || 10)) * 60 * 1000;
  const resetPlayers = {};
  Object.entries(rm.players || {}).forEach(([uid, p]) => {
    if (!p) return;
    resetPlayers[uid] = { ...p, kills: 0, deaths: 0 };
  });

  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), {
      status: "playing",
      startedAt: now,
      endsAt: now + durMs,
      winnerLabel: "",
      teamScores: { red: 0, blue: 0 },
      players: resetPlayers,
      updatedAt: now,
    }, { merge: true });
  } catch (err) {
    deps.showToast?.(`⚠️ 開始對戰失敗（${err?.code || "連線異常"}）`, 2000);
  }
}

export async function restartCustomRoomLobby() {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || rm.hostUid !== state.uid) return;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;
  try {
    await fb.setDoc(fb.doc(db, "custom_rooms", state.customRoomId), {
      status: "lobby",
      startedAt: 0,
      endsAt: 0,
      winnerLabel: "",
      updatedAt: nowMs(),
    }, { merge: true });
  } catch (_) {}
}

export async function leaveCustomRoom(silentRemote = false) {
  ensureRoomStateFields();
  const code = state.customRoomId;
  const rm = state.customRoom;
  detachRoomListener();

  if (code && !silentRemote) {
    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      try {
        const players = { ...(rm?.players || {}) };
        delete players[state.uid];
        const remainUids = Object.keys(players);
        if (remainUids.length === 0 && fb.deleteDoc) {
          await fb.deleteDoc(fb.doc(db, "custom_rooms", code));
        } else {
          const nextHostUid = (rm?.hostUid === state.uid && remainUids.length > 0) ? remainUids[0] : (rm?.hostUid || "");
          const nextHostName = players[nextHostUid]?.codename || rm?.hostName || "房主";
          await fb.setDoc(fb.doc(db, "custom_rooms", code), {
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

  restorePreRoomState();
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + 5000);
  $("custom-room-banner")?.classList.add("hidden");

  if (!silentRemote && code) {
    deps.showToast?.(`🚪 已離開對戰房 #${code}（戰前狀態已還原 · 附 5 秒保護）`, 2200);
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
    if (r > b) return `🔴 紅隊勝出 (${r} : ${b})`;
    if (b > r) return `🔵 藍隊勝出 (${b} : ${r})`;
    return `🤝 紅藍平手 (${r} : ${b})`;
  }
  const sorted = Object.values(rm.players || {}).sort((a, b) => (b.kills || 0) - (a.kills || 0) || (a.deaths || 0) - (b.deaths || 0));
  if (!sorted.length) return "平手";
  const top = sorted[0];
  return `👑 ${top.codename || "特勤"} (${top.kills || 0} 殺)`;
}

export async function recordCustomRoomKill(killerUid, victimUid) {
  const rm = state.customRoom;
  if (!state.customRoomId || !rm || rm.status !== "playing") return;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.setDoc) return;

  const players = { ...(rm.players || {}) };
  const teamScores = { red: Number(rm.teamScores?.red || 0), blue: Number(rm.teamScores?.blue || 0) };

  if (victimUid && players[victimUid]) {
    players[victimUid] = { ...players[victimUid], deaths: Number(players[victimUid].deaths || 0) + 1 };
  }
  if (killerUid && killerUid !== victimUid && players[killerUid]) {
    const nextK = Number(players[killerUid].kills || 0) + 1;
    players[killerUid] = { ...players[killerUid], kills: nextK };
    if (rm.mode === "tdm") {
      const kt = players[killerUid].team === "blue" ? "blue" : "red";
      teamScores[kt] += 1;
    }
  }

  const goal = Math.max(1, Number(rm.killGoal || 10));
  let reachedGoal = false;
  if (rm.mode === "tdm") {
    reachedGoal = teamScores.red >= goal || teamScores.blue >= goal;
  } else if (killerUid && players[killerUid]) {
    reachedGoal = Number(players[killerUid].kills || 0) >= goal;
  }

  const nextRoom = { ...rm, players, teamScores };
  const patch = {
    players,
    teamScores,
    updatedAt: nowMs(),
  };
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

  // 1) 檢查時間到（由房主結算，若房主斷線 5 秒後由任一房員兜底結算）
  if (rm.status === "playing" && rm.endsAt > 0 && now >= rm.endsAt) {
    const isHost = rm.hostUid === state.uid;
    if (isHost || now >= rm.endsAt + 4000) {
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

  // 2) 出界 8 秒自動判陣亡（僅對戰進行中且存活時判定）
  const alive = !state.manualRevivePending && now >= (state.deadUntil || 0) && state.hp > 0;
  if (rm.status === "playing" && alive && Number.isFinite(rm.centerLat) && Number.isFinite(rm.centerLng)) {
    const maxR = Number(rm.radiusM || 80);
    const d = distMeters(state.lat, state.lng, rm.centerLat, rm.centerLng);
    if (d > maxR + 2) {
      if (!state.customRoomOobUntil) {
        state.customRoomOobUntil = now + ROOM_OOB_LIMIT_MS;
        lastOobWarnSec = 8;
        playTone("empty");
        deps.showToast?.(`⚠️ 已超出對戰房範圍 (${Math.round(d)}m/${maxR}m)！8 秒內返回否則判定陣亡！`, 2400);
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
      deps.showToast?.("✅ 已返回對戰房作戰範圍內", 1400);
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
    return;
  }
  bar.classList.remove("hidden");

  const modeTag = rm.mode === "tdm" ? "紅藍死鬥" : "個人大亂鬥";
  const myRec = rm.players?.[state.uid];
  const myK = Number(myRec?.kills || 0);
  const oobLeft = state.customRoomOobUntil > now ? Math.ceil((state.customRoomOobUntil - now) / 1000) : 0;

  if (oobLeft > 0) {
    bar.style.borderColor = "rgba(239, 68, 68, 0.9)";
    txt.textContent = `🚨 出界警告！${oobLeft} 秒內返回 ${rm.radiusM}m 戰場內，否則判定陣亡！`;
    return;
  }

  bar.style.borderColor = "rgba(56, 189, 248, 0.65)";
  if (rm.status === "lobby") {
    const cnt = Object.keys(rm.players || {}).length;
    txt.textContent = `⚔️ 房 #${rm.code} [${modeTag} · ${rm.radiusM}m · 搶${rm.killGoal}殺] · 等待開戰 (${cnt}人 · 已隔離外界)`;
  } else if (rm.status === "playing") {
    const remMs = Math.max(0, Number(rm.endsAt || 0) - now);
    const scoreTxt = rm.mode === "tdm"
      ? `🔴${rm.teamScores?.red || 0} : ${rm.teamScores?.blue || 0}🔵`
      : `我 ${myK}/${rm.killGoal}殺`;
    txt.textContent = `⚔️ 房 #${rm.code} · ${scoreTxt} · 剩 ${fmtMMSS(remMs)} · ${rm.radiusM}m${rm.noExplosives ? " · 禁爆" : ""}`;
  } else {
    txt.textContent = `🏁 房 #${rm.code} 已結束 · ${rm.winnerLabel || "結算中"}`;
  }
}

export function copyCustomRoomInvite() {
  if (!state.customRoomId) return;
  const url = `${window.location.origin}${window.location.pathname}?room=${state.customRoomId}`;
  const shareText = `來打 GLOBAL AR HUNT 自訂對戰房！房號：${state.customRoomId}\n${url}`;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(shareText)
      .then(() => deps.showToast?.(`🔗 已複製房號 #${state.customRoomId} 邀請連結！`, 2000))
      .catch(() => deps.showToast?.(`房號：${state.customRoomId}`, 2200));
  } else {
    deps.showToast?.(`房號：${state.customRoomId}`, 2200);
  }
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

  // 狀態 A：尚未進房 → 顯示「建立對戰房」與「輸入 4 碼加入」
  if (!state.customRoomId || !state.customRoom) {
    const pillRow = (key, opts, fmt) => opts.map((val) => {
      const act = formCfg[key] === val ? "active" : "";
      return `<button type="button" class="style-pill ${act} js-cr-opt" data-key="${key}" data-val="${val}">${fmt(val)}</button>`;
    }).join("");

    body.innerHTML = `
      <div class="stats-box" style="margin-top:0;">
        <div style="font-weight:800;margin-bottom:6px;">🔑 輸入 4 碼房號加入好友對戰</div>
        <div class="dg-tool-row" style="gap:6px;">
          <input id="input-cr-join-code" class="text-input compact-input" type="tel" maxlength="4" placeholder="輸入 4 碼房號（例：4829）" style="flex:1;letter-spacing:3px;font-weight:800;text-align:center;" />
          <button id="btn-cr-join" type="button" class="btn-mini ally" style="padding:8px 14px;">🚪 加入</button>
        </div>
      </div>

      <div class="stats-box" style="margin-top:8px;">
        <div style="font-weight:800;margin-bottom:8px;">⚔️ 建立自訂對戰房（與外界完全隔離）</div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">對戰模式</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("mode", ["ffa", "tdm"], (v) => (v === "tdm" ? "🔴🔵 紅藍組隊死鬥" : "🔫 個人大亂鬥 (FFA)"))}
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">戰場範圍（以你目前位置為圓心 · 出界 8 秒判陣亡）</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("radiusM", ROOM_RADIUS_OPTIONS, (v) => (v === 30 ? "30m 室內CQB" : (v === 80 ? "80m 鄰里公園" : "150m 大型場地")))}
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">對戰時間</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("durationMin", ROOM_DURATION_OPTIONS, (v) => `${v} 分鐘`)}
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">勝利擊殺數</div>
          <div class="bag-cat-tabs" style="margin:0;">
            ${pillRow("killGoal", ROOM_KILL_OPTIONS, (v) => `搶 ${v} 殺`)}
          </div>
        </div>

        <div style="margin-bottom:8px;">
          <div class="muted" style="font-size:11px;margin-bottom:4px;">辨人模式（房內統一套用）</div>
          <select id="sel-cr-match-mode" class="mini-select" style="width:100%;padding:6px 8px;">
            <option value="generic" ${formCfg.matchMode === "generic" ? "selected" : ""}>通用人形模式（熟人免拍照）</option>
            <option value="clothing" ${formCfg.matchMode === "clothing" ? "selected" : ""}>衣物特徵過濾（自拍衣物防路人）</option>
            <option value="accessory" ${formCfg.matchMode === "accessory" ? "selected" : ""}>配件色塊識別（臂章／頭飾／胸章）</option>
            <option value="clothing_accessory" ${formCfg.matchMode === "clothing_accessory" ? "selected" : ""}>衣物＋配件雙重識別（高精準防撞衫）</option>
          </select>
        </div>

        <label class="toggle-row" style="border-bottom:none;padding:4px 0 8px;">
          <span>🚫 禁止爆裂重武與手榴彈（室內房推薦）</span>
          <input id="chk-cr-no-exp" type="checkbox" ${formCfg.noExplosives ? "checked" : ""} />
        </label>

        <button id="btn-cr-create" type="button" class="btn-primary" style="width:100%;">⚔️ 建立對戰房並產生房號</button>
      </div>
      <div class="muted small-note" style="margin-top:6px;">
        • 進房後與大世界完全隔離（外界玩家、野外怪與副本皆隱藏且互不影響）；離開房間自動 100% 還原進房前血甲、彈藥與消耗品。
      </div>
    `;

    body.querySelectorAll(".js-cr-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.key;
        const raw = btn.dataset.val;
        formCfg[k] = (k === "radiusM" || k === "durationMin" || k === "killGoal") ? Number(raw) : raw;
        renderCustomRoomModal();
      });
    });
    $("sel-cr-match-mode")?.addEventListener("change", (e) => { formCfg.matchMode = e.target.value; });
    $("chk-cr-no-exp")?.addEventListener("change", (e) => { formCfg.noExplosives = Boolean(e.target.checked); });
    $("btn-cr-create")?.addEventListener("click", () => createCustomRoom());
    $("btn-cr-join")?.addEventListener("click", () => joinCustomRoom($("input-cr-join-code")?.value));
    return;
  }

  // 狀態 B：已在對戰房內（大廳 / 對戰中 / 結算）
  const rm = state.customRoom;
  const isHost = rm.hostUid === state.uid;
  const isTdm = rm.mode === "tdm";
  const players = Object.values(rm.players || {}).sort((a, b) => (b.kills || 0) - (a.kills || 0) || (a.deaths || 0) - (b.deaths || 0));
  const needScan = rm.matchMode && rm.matchMode !== "generic";

  const statusBadge = rm.status === "playing"
    ? `<span style="color:#4ade80;font-weight:800;">🔥 對戰進行中</span>`
    : (rm.status === "ended"
      ? `<span style="color:#fde047;font-weight:800;">🏁 ${escHtml(rm.winnerLabel || "對戰結束")}</span>`
      : `<span style="color:#38bdf8;font-weight:800;">⏳ 等待開戰</span>`);

  const tdmScoreHtml = isTdm
    ? `<div style="display:flex;justify-content:center;gap:16px;font-size:15px;font-weight:900;margin:6px 0;">
         <span style="color:#f87171;">🔴 紅隊 ${rm.teamScores?.red || 0}</span>
         <span>:</span>
         <span style="color:#60a5fa;">🔵 藍隊 ${rm.teamScores?.blue || 0}</span>
       </div>`
    : "";

  const teamPickHtml = (isTdm && rm.status !== "playing")
    ? `<div class="dg-tool-row" style="margin:6px 0;">
         <button id="btn-cr-team-red" type="button" class="btn-mini ${state.customRoomTeam === "red" ? "danger" : ""}" style="flex:1;">🔴 加入紅隊</button>
         <button id="btn-cr-team-blue" type="button" class="btn-mini ${state.customRoomTeam === "blue" ? "ally" : ""}" style="flex:1;">🔵 加入藍隊</button>
       </div>`
    : "";

  const scanBtnHtml = needScan
    ? `<button id="btn-cr-open-scan" type="button" class="btn-mini gold" style="width:100%;margin-top:6px;">🤳 拍攝衣物／配件特徵（目前：${escHtml(state.clothingSig?.summary || "尚未建檔")}）</button>`
    : "";

  const rosterHtml = players.map((p, idx) => {
    const tBadge = isTdm ? (p.team === "blue" ? "🔵" : "🔴") : `#${idx + 1}`;
    const hostMark = p.uid === rm.hostUid ? " 👑" : "";
    const selfMark = p.uid === state.uid ? " (你)" : "";
    return `
      <div class="party-member-card" style="padding:6px 8px;">
        <div class="pm-left">
          <span class="pm-name">${tBadge} ${escHtml(p.codename || "特勤")}${hostMark}${selfMark}</span>
          <span class="pm-sub">${p.clothingSummary ? escHtml(p.clothingSummary) : "獨立位面同步中"}</span>
        </div>
        <b style="font-size:12px;">${p.kills || 0} 殺 / ${p.deaths || 0} 死</b>
      </div>`;
  }).join("");

  let actionBtns = "";
  if (rm.status === "lobby") {
    actionBtns = isHost
      ? `<button id="btn-cr-start" type="button" class="btn-primary" style="flex:2;">🚀 開始對戰</button>`
      : `<button type="button" class="btn-secondary" style="flex:2;" disabled>⏳ 等待房主開戰…</button>`;
  } else if (rm.status === "ended") {
    actionBtns = isHost
      ? `<button id="btn-cr-restart" type="button" class="btn-primary" style="flex:2;">🔄 返回大廳再戰</button>`
      : `<button type="button" class="btn-secondary" style="flex:2;" disabled>等待房主重開…</button>`;
  }

  body.innerHTML = `
    <div class="party-summary-card" style="margin-bottom:8px;">
      <div>
        <div class="muted">對戰房號（獨立位面隔離中）</div>
        <div class="party-code-title"><b>#${escHtml(rm.code)}</b> ${statusBadge}</div>
      </div>
      <button id="btn-cr-copy-invite" type="button" class="btn-mini ally">🔗 複製邀請</button>
    </div>

    <div class="stats-box" style="margin:0 0 8px 0;font-size:11.5px;">
      <div>規則：<b>${isTdm ? "紅藍組隊死鬥" : "個人大亂鬥"}</b> · 範圍 <b>${rm.radiusM}m</b> · <b>${rm.durationMin} 分鐘</b> · 搶 <b>${rm.killGoal} 殺</b></div>
      <div>辨人：<b>${escHtml(MATCH_MODE_LABELS[rm.matchMode] || "通用人形")}</b> · ${rm.noExplosives ? "🚫 禁止爆裂重武與手榴彈" : "💥 開放全武器與投擲物"}</div>
      ${tdmScoreHtml}
      ${teamPickHtml}
      ${scanBtnHtml}
    </div>

    <div class="muted" style="font-size:11px;margin-bottom:4px;">👥 房內戰士與戰績 (${players.length}/${ROOM_MAX_PLAYERS})：</div>
    <div class="party-member-list" style="max-height:210px;overflow-y:auto;margin-bottom:10px;">
      ${rosterHtml}
    </div>

    <div class="dg-tool-row" style="gap:8px;">
      ${actionBtns}
      <button id="btn-cr-leave" type="button" class="btn-danger" style="flex:1;">🚪 離開房間</button>
    </div>
  `;

  $("btn-cr-copy-invite")?.addEventListener("click", copyCustomRoomInvite);
  $("btn-cr-team-red")?.addEventListener("click", () => switchMyRoomTeam("red"));
  $("btn-cr-team-blue")?.addEventListener("click", () => switchMyRoomTeam("blue"));
  $("btn-cr-open-scan")?.addEventListener("click", () => deps.openClothingScan?.());
  $("btn-cr-start")?.addEventListener("click", startCustomRoomMatch);
  $("btn-cr-restart")?.addEventListener("click", restartCustomRoomLobby);
  $("btn-cr-leave")?.addEventListener("click", () => leaveCustomRoom(false));
}
