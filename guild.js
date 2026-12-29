// ==========================================================
// GLOBAL AR HUNT V12 - 戰術工會核心、債券金庫、日／週工會任務與工會戰備模組 (guild.js)
// 1. 建立工會需消耗 1 顆「工會之心」（於積分商店以 3,000 榮譽積分購買）
// 2. 債券 (bonds) 為工會專屬金庫資金：透過成員完成日／週工會任務、工會據點戰擊殺與佔領據點每日產出累積
// 3. 單一工會上限佔領 1 座據點 (MAX_GUILD_STRONGHOLDS = 1)；債券僅限會長／副會長用於升級工會 (Lv.1~5)、
//    採購工會戰防禦工事（沙包／護欄／定向機砲／隱蔽地雷）與啟用工會戰專屬 Buff（大世界與對戰房無效）
// 4. 內建 30 筆債券金庫收支稽核紀錄、行動端鍵盤聚焦防重繪紅線、防連點鎖與內聯錯誤提示
// ==========================================================
import { $, clamp, escHtml } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const LOCAL_GUILD_CACHE_KEY = "ar_guild_local_cache_v12";
const LOCAL_GUILD_MISSIONS_KEY = "ar_guild_missions_v12";

export const MAX_GUILD_STRONGHOLDS = 1;
export const MAX_TREASURY_LOGS = 30;
export const GUILD_WAR_KILL_COOLDOWN_MS = 3 * 60 * 1000;
export const GUILD_WAR_KILL_BOND_REWARD = 15;
export const GUILD_WAR_KILL_MATCH_CAP = 150;

export const GUILD_EMBLEM_ICONS = [
  "guild", "shield", "sword", "crown", "skull", "bolt", "flame", "optic",
  "tank", "heli", "fortress", "tower", "boss", "gem", "medal", "sparkle",
];

// ── 工會等級表（Lv.1 → Lv.5）──
export const GUILD_LEVELS = {
  1: { level: 1, maxMembers: 10, upgradeCost: 0,    maxStructures: 6,  reloadBoost: 0.06, dmgReduce: 0.03,  obstacleHpBoost: 0.15, obstacleDmgBoost: 0.10 },
  2: { level: 2, maxMembers: 15, upgradeCost: 500,  maxStructures: 10, reloadBoost: 0.09, dmgReduce: 0.05,  obstacleHpBoost: 0.25, obstacleDmgBoost: 0.15 },
  3: { level: 3, maxMembers: 20, upgradeCost: 1200, maxStructures: 14, reloadBoost: 0.12, dmgReduce: 0.07,  obstacleHpBoost: 0.38, obstacleDmgBoost: 0.22 },
  4: { level: 4, maxMembers: 25, upgradeCost: 2500, maxStructures: 18, reloadBoost: 0.15, dmgReduce: 0.085, obstacleHpBoost: 0.50, obstacleDmgBoost: 0.28 },
  5: { level: 5, maxMembers: 30, upgradeCost: 4500, maxStructures: 24, reloadBoost: 0.18, dmgReduce: 0.10,  obstacleHpBoost: 0.60, obstacleDmgBoost: 0.35 },
};

// ── 工會戰專屬防禦工事採購目錄（消耗工會債券，V12-B 據點戰部署使用）──
export const GUILD_DEFENSE_CATALOG = [
  { id: "sandbag", name: "沙包掩體",   icon: "shield",   cost: 40,  baseHp: 450,  baseDmg: 0,  desc: "基礎輕型掩體，提供蹲伏與探頭遮蔽" },
  { id: "barrier", name: "混凝土防線", icon: "fortress", cost: 85,  baseHp: 950,  baseDmg: 0,  desc: "重型防爆拒馬，耐機槍掃射與破片" },
  { id: "turret",  name: "定向機砲塔", icon: "turret",   cost: 160, baseHp: 600,  baseDmg: 22, desc: "前方 100° 雷射警戒，可防空 90m，側後方為死角且怕煙霧" },
  { id: "mine",    name: "隱蔽戰術雷", icon: "frag",     cost: 90,  baseHp: 120,  baseDmg: 75, desc: "僅近距顯示微弱紅點，踩中引發高爆與緩速" },
];

// ── 工會戰專屬 Buff 啟用方案（僅於 guildWarId 戰場內生效，大世界無效）──
export const GUILD_WAR_BUFF_ITEMS = [
  { id: "reload",      name: "快速換彈整補", icon: "bolt",     cost: 120, desc: "工會戰內全體成員換彈速度提升（依工會等級 +6%～+18%）" },
  { id: "armor",       name: "防彈編隊減傷", icon: "armor",    cost: 150, desc: "工會戰內全體成員受擊減傷（依工會等級 3%～10%）" },
  { id: "obstacleHp",  name: "強化工事裝甲", icon: "fortress", cost: 130, desc: "工會戰內障礙物與機砲塔 HP 提升（依工會等級 +15%～+60%）" },
  { id: "obstacleDmg", name: "機砲火控校準", icon: "turret",   cost: 140, desc: "工會戰內定向機砲與地雷傷害提升（依工會等級 +10%～+35%）" },
];

// ── 工會日／週任務（完成後成員領取，債券直接入工會金庫＋個人貢獻＋少量信用獎勵）──
export const GUILD_DAILY_MISSIONS = [
  { id: "gd_mob",     title: "清除 12 名副本敵軍或喪屍",   icon: "gun",       eventKeys: ["kill_mob", "kill_zombie"], goal: 12, bonds: 35, coinBonus: 80 },
  { id: "gd_dungeon", title: "完成 1 場副本據點或空投",     icon: "tower",     eventKeys: ["clear_tower", "clear_boss", "clear_airdrop", "enter_extraction", "enter_fixed_zombie"], goal: 1, bonds: 45, coinBonus: 100 },
  { id: "gd_supply",  title: "搜刮 3 個物資箱或醫療包",     icon: "box",       eventKeys: ["loot_crate", "pickup_med"], goal: 3, bonds: 25, coinBonus: 60 },
  { id: "gd_pvp",     title: "戰場實戰擊殺 1 名敵對玩家",   icon: "sword",     eventKeys: ["kill_pvp"], goal: 1, bonds: 50, coinBonus: 120 },
];

export const GUILD_WEEKLY_MISSIONS = [
  { id: "gw_mob",     title: "本週累計擊殺 80 名敵軍／喪屍", icon: "skull",     eventKeys: ["kill_mob", "kill_zombie"], goal: 80, bonds: 140, coinBonus: 260 },
  { id: "gw_dungeon", title: "本週完成 6 場據點或喪屍副本",  icon: "biohazard", eventKeys: ["clear_tower", "clear_boss", "clear_airdrop", "enter_extraction", "enter_fixed_zombie"], goal: 6, bonds: 180, coinBonus: 320 },
  { id: "gw_pvp",     title: "本週戰場擊殺 5 名敵對玩家",    icon: "trophy",    eventKeys: ["kill_pvp"], goal: 5, bonds: 160, coinBonus: 300 },
];

let deps = {
  getState: () => null,
  getDb: () => null,
  getFb: () => null,
  now: () => Date.now(),
  showToast: () => {},
  playTone: () => {},
  openModal: () => {},
  closeAllModals: () => {},
  openShopModal: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
  captureAcLedger: () => {},
};

let activeTab = "overview"; // "overview" | "members" | "missions" | "warprep" | "browse" | "create"
let selectedCreateIcon = "guild";
let createJoinMode = "open"; // "open" | "invite"
let publicGuildList = [];
let lastBrowseFetchMs = 0;
let unsubGuild = null;
let subscribedGuildId = "";
let busyAction = false;
let inlineErrorMsg = "";
let confirmLeavePending = false;
let cachedTabsScrollLeft = 0;

function nowMs() {
  return typeof deps.now === "function" ? deps.now() : Date.now();
}

function getDayKey(ts = nowMs()) {
  const d = new Date(ts + TZ_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getWeekKey(ts = nowMs()) {
  const d = new Date(ts + TZ_OFFSET_MS);
  const dayNum = (d.getUTCDay() + 6) % 7;
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dayNum));
  const y = mon.getUTCFullYear();
  const m = String(mon.getUTCMonth() + 1).padStart(2, "0");
  const day = String(mon.getUTCDate()).padStart(2, "0");
  return `${y}-W${m}${day}`;
}

export function getGuildLevelSpec(lv = 1) {
  const n = clamp(Math.floor(Number(lv) || 1), 1, 5);
  return GUILD_LEVELS[n] || GUILD_LEVELS[1];
}

// ── 嚴格限定：僅於工會據點戰 (guildWarId) 進行中生效，大世界與自訂房永遠回傳 0 ──
export function getActiveGuildWarBuffs(st = deps.getState?.()) {
  const zero = { active: false, reloadBoost: 0, dmgReduce: 0, obstacleHpBoost: 0, obstacleDmgBoost: 0 };
  if (!st || !st.guildWarId || !st.guildId || !st.guildData) return zero;
  const spec = getGuildLevelSpec(st.guildData.level || 1);
  const enabled = st.guildData.warBuffs || {};
  return {
    active: true,
    reloadBoost: enabled.reload ? spec.reloadBoost : 0,
    dmgReduce: enabled.armor ? spec.dmgReduce : 0,
    obstacleHpBoost: enabled.obstacleHp ? spec.obstacleHpBoost : 0,
    obstacleDmgBoost: enabled.obstacleDmg ? spec.obstacleDmgBoost : 0,
  };
}

function makeInviteCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function makeGuildId() {
  return `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isGuildInputFocused() {
  const modal = $("modal-guild");
  if (!modal || modal.classList.contains("hidden")) return false;
  const ae = document.activeElement;
  if (!ae || !modal.contains(ae)) return false;
  const tag = String(ae.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function readLocalGuildStore() {
  try {
    const raw = localStorage.getItem(LOCAL_GUILD_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return (parsed && typeof parsed === "object") ? parsed : {};
  } catch (_) {
    return {};
  }
}

function saveLocalGuildDoc(guildDoc) {
  if (!guildDoc?.id) return;
  try {
    const store = readLocalGuildStore();
    store[guildDoc.id] = guildDoc;
    localStorage.setItem(LOCAL_GUILD_CACHE_KEY, JSON.stringify(store));
  } catch (_) {}
}

function deleteLocalGuildDoc(guildId) {
  if (!guildId) return;
  try {
    const store = readLocalGuildStore();
    delete store[guildId];
    localStorage.setItem(LOCAL_GUILD_CACHE_KEY, JSON.stringify(store));
  } catch (_) {}
}

export function ensureGuildMissionState(st = deps.getState?.(), ts = nowMs()) {
  if (!st) return null;
  const dayKey = getDayKey(ts);
  const weekKey = getWeekKey(ts);
  if (!st.guildMissionProgress || typeof st.guildMissionProgress !== "object") {
    try {
      const saved = JSON.parse(localStorage.getItem(LOCAL_GUILD_MISSIONS_KEY) || "null");
      if (saved && typeof saved === "object") st.guildMissionProgress = saved;
    } catch (_) {}
  }
  if (!st.guildMissionProgress || typeof st.guildMissionProgress !== "object") {
    st.guildMissionProgress = {};
  }
  const gp = st.guildMissionProgress;
  if (!gp.daily || gp.daily.key !== dayKey) {
    gp.daily = { key: dayKey, counts: {}, claimed: {} };
  }
  if (!gp.weekly || gp.weekly.key !== weekKey) {
    gp.weekly = { key: weekKey, counts: {}, claimed: {} };
  }
  return gp;
}

function persistGuildMissionLocal(st) {
  if (!st?.guildMissionProgress) return;
  try { localStorage.setItem(LOCAL_GUILD_MISSIONS_KEY, JSON.stringify(st.guildMissionProgress)); } catch (_) {}
}

export function recordGuildMissionProgress(st, eventKey, amount = 1) {
  if (!st || !eventKey || amount <= 0) return;
  const gp = ensureGuildMissionState(st, nowMs());
  if (!gp) return;
  const add = Math.max(1, Math.floor(Number(amount) || 1));
  let changed = false;
  GUILD_DAILY_MISSIONS.forEach((tk) => {
    if (tk.eventKeys.includes(eventKey)) {
      const prev = Number(gp.daily.counts[tk.id] || 0);
      const next = Math.min(tk.goal, prev + add);
      if (next !== prev) { gp.daily.counts[tk.id] = next; changed = true; }
    }
  });
  GUILD_WEEKLY_MISSIONS.forEach((tk) => {
    if (tk.eventKeys.includes(eventKey)) {
      const prev = Number(gp.weekly.counts[tk.id] || 0);
      const next = Math.min(tk.goal, prev + add);
      if (next !== prev) { gp.weekly.counts[tk.id] = next; changed = true; }
    }
  });
  if (changed) {
    persistGuildMissionLocal(st);
    deps.updateHudDom?.();
  }
}

export function hasClaimableGuildReward(st = deps.getState?.()) {
  if (!st || !st.guildId) return false;
  const gp = ensureGuildMissionState(st, nowMs());
  if (!gp) return false;
  for (const tk of GUILD_DAILY_MISSIONS) {
    if (!gp.daily.claimed[tk.id] && Number(gp.daily.counts[tk.id] || 0) >= tk.goal) return true;
  }
  for (const tk of GUILD_WEEKLY_MISSIONS) {
    if (!gp.weekly.claimed[tk.id] && Number(gp.weekly.counts[tk.id] || 0) >= tk.goal) return true;
  }
  const g = st.guildData;
  if (g && g.strongholdSiteId && Number(g.strongholdDailyBonds || 0) > 0 && g.lastStrongholdClaimDay !== getDayKey()) {
    const role = getMyGuildRole(st, g);
    if (role === "leader" || role === "officer") return true;
  }
  return false;
}

function getMyGuildRole(st, gDoc) {
  if (!st?.uid || !gDoc) return "";
  if (gDoc.leaderUid === st.uid) return "leader";
  const m = gDoc.members?.[st.uid];
  return m?.role || "";
}

function syncLocalPlayerGuildFields(st, gDoc) {
  if (!st) return;
  if (!gDoc) {
    st.guildId = "";
    st.guildName = "";
    st.guildIcon = "";
    st.guildRole = "";
    st.guildData = null;
    return;
  }
  const myRole = getMyGuildRole(st, gDoc);
  if (!myRole) {
    st.guildId = "";
    st.guildName = "";
    st.guildIcon = "";
    st.guildRole = "";
    st.guildData = null;
    detachGuildListener();
    deps.syncSelf?.(true);
    return;
  }
  const changed = st.guildId !== gDoc.id || st.guildName !== gDoc.name || st.guildIcon !== gDoc.icon || st.guildRole !== myRole;
  st.guildId = gDoc.id;
  st.guildName = gDoc.name || "";
  st.guildIcon = gDoc.icon || "guild";
  st.guildRole = myRole;
  st.guildData = gDoc;
  saveLocalGuildDoc(gDoc);
  if (changed) deps.syncSelf?.(true);
}

export function detachGuildListener() {
  if (unsubGuild) {
    try { unsubGuild(); } catch (_) {}
    unsubGuild = null;
  }
  subscribedGuildId = "";
}

export function attachGuildListener(guildId) {
  const st = deps.getState?.();
  const gid = String(guildId || st?.guildId || "").trim();
  if (!gid) { detachGuildListener(); return; }
  if (subscribedGuildId === gid && unsubGuild) return;
  detachGuildListener();
  subscribedGuildId = gid;

  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (!db || !fb?.doc || !fb?.onSnapshot) {
    const localDoc = readLocalGuildStore()[gid];
    if (localDoc && st) {
      syncLocalPlayerGuildFields(st, localDoc);
      renderGuildModalIfOpen();
      deps.updateHudDom?.();
    }
    return;
  }

  try {
    unsubGuild = fb.onSnapshot(fb.doc(db, "guilds", gid), (snap) => {
      const curSt = deps.getState?.();
      if (!curSt) return;
      if (!snap.exists()) {
        syncLocalPlayerGuildFields(curSt, null);
        deps.showToast?.("所屬工會已解散或不存在", 2200);
        renderGuildModalIfOpen();
        deps.updateHudDom?.();
        return;
      }
      const d = snap.data() || {};
      d.id = snap.id;
      syncLocalPlayerGuildFields(curSt, d);
      renderGuildModalIfOpen();
      deps.updateHudDom?.();
    }, () => {});
  } catch (_) {}
}

export function initGuildSystem(options = {}) {
  deps = { ...deps, ...options };
}

function renderGuildModalIfOpen() {
  const modal = $("modal-guild");
  if (!modal || modal.classList.contains("hidden")) return;
  if (isGuildInputFocused()) return;
  renderGuildModal();
}

export function openGuildModal(tab = "") {
  const st = deps.getState?.();
  if (!st) return;
  inlineErrorMsg = "";
  confirmLeavePending = false;
  if (st.guildId) {
    attachGuildListener(st.guildId);
    if (!["overview", "strongholds", "members", "missions", "warprep"].includes(tab || activeTab)) {
      activeTab = "overview";
    } else if (tab) {
      activeTab = tab;
    }
    if (activeTab === "strongholds") deps.guildWar?.refreshStrongholds?.(false)?.then?.(() => renderGuildModalIfOpen());
  } else {
    if (!["browse", "create"].includes(tab || activeTab)) {
      activeTab = "browse";
    } else if (tab) {
      activeTab = tab;
    }
    refreshPublicGuildList(false);
  }
  deps.openModal?.("modal-guild");
  renderGuildModal();
}

async function refreshPublicGuildList(force = false) {
  const now = nowMs();
  if (!force && now - lastBrowseFetchMs < 8000 && publicGuildList.length > 0) return;
  lastBrowseFetchMs = now;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  const list = [];
  if (db && fb?.collection && fb?.getDocs) {
    try {
      const q = fb.limit
        ? fb.query(fb.collection(db, "guilds"), fb.limit(30))
        : fb.collection(db, "guilds");
      const snap = await fb.getDocs(q);
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d && d.name) list.push({ ...d, id: docSnap.id });
      });
    } catch (_) {}
  }
  if (list.length === 0) {
    const localMap = readLocalGuildStore();
    Object.values(localMap).forEach((g) => { if (g && g.name) list.push(g); });
  }
  list.sort((a, b) => (Number(b.level || 1) - Number(a.level || 1)) || (Number(b.bonds || 0) - Number(a.bonds || 0)));
  publicGuildList = list;
  renderGuildModalIfOpen();
}

function appendTreasuryLog(prevLogs, entry) {
  const arr = Array.isArray(prevLogs) ? prevLogs.slice(0, MAX_TREASURY_LOGS - 1) : [];
  arr.unshift({
    ts: nowMs(),
    uid: String(entry.uid || ""),
    actor: String(entry.actor || "成員").slice(0, 24),
    delta: Math.round(Number(entry.delta || 0)),
    reason: String(entry.reason || "").slice(0, 48),
  });
  return arr.slice(0, MAX_TREASURY_LOGS);
}

async function saveGuildDocUpdate(guildDoc, fallbackToast = "") {
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  const st = deps.getState?.();
  const clean = { ...guildDoc, updatedAt: nowMs() };
  if (db && fb?.doc && fb?.setDoc) {
    await fb.setDoc(fb.doc(db, "guilds", clean.id), clean);
  } else {
    saveLocalGuildDoc(clean);
  }
  if (st) syncLocalPlayerGuildFields(st, clean);
  if (fallbackToast) deps.showToast?.(fallbackToast, 2000);
  deps.updateHudDom?.();
}

async function handleCreateGuild(nameRaw, mottoRaw) {
  if (busyAction) return;
  const st = deps.getState?.();
  if (!st || !st.uid) return;
  inlineErrorMsg = "";
  const name = String(nameRaw || "").trim();
  const motto = String(mottoRaw || "").trim().slice(0, 48);
  if (name.length < 2 || name.length > 10) {
    inlineErrorMsg = "工會名稱須為 2～10 個字元";
    renderGuildModal();
    return;
  }
  if (st.guildId) {
    inlineErrorMsg = "你目前已有所屬工會，請先退出後再建立新工會";
    renderGuildModal();
    return;
  }
  const hearts = Math.max(0, Math.floor(Number(st.guildHearts || 0)));
  if (!st.devTestMode && hearts < 1) {
    inlineErrorMsg = "缺少「工會之心」！請先前往「商店 → 積分商店」以 3,000 榮譽積分購買";
    renderGuildModal();
    return;
  }

  busyAction = true;
  renderGuildModal();
  try {
    const gid = makeGuildId();
    const now = nowMs();
    const docData = {
      id: gid,
      name,
      icon: selectedCreateIcon || "guild",
      motto: motto || "集結戰友，爭奪全台戰術據點！",
      inviteCode: makeInviteCode(),
      joinMode: createJoinMode === "invite" ? "invite" : "open",
      level: 1,
      bonds: 0,
      leaderUid: st.uid,
      leaderName: st.codename || "會長",
      strongholdSiteId: "",
      strongholdName: "",
      strongholdTier: 0,
      strongholdDailyBonds: 0,
      lastStrongholdClaimDay: "",
      structures: { sandbag: 0, barrier: 0, turret: 0, mine: 0 },
      warBuffs: { reload: false, armor: false, obstacleHp: false, obstacleDmg: false },
      members: {
        [st.uid]: {
          uid: st.uid,
          codename: st.codename || "會長",
          role: "leader",
          joinedAt: now,
          bondsContributed: 0,
        },
      },
      treasuryLogs: [
        { ts: now, uid: st.uid, actor: st.codename || "會長", delta: 0, reason: "消耗工會之心建立工會" },
      ],
      createdAt: now,
      updatedAt: now,
    };

    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    if (db && fb?.doc && fb?.setDoc) {
      await fb.setDoc(fb.doc(db, "guilds", gid), docData);
    } else {
      saveLocalGuildDoc(docData);
    }

    if (!st.devTestMode) {
      st.guildHearts = Math.max(0, hearts - 1);
    }
    syncLocalPlayerGuildFields(st, docData);
    deps.captureAcLedger?.();
    await deps.syncSelf?.(true);
    attachGuildListener(gid);
    activeTab = "overview";
    deps.playTone?.("loot");
    deps.showToast?.(`工會【${name}】創立成功！邀請碼：${docData.inviteCode}`, 2800);
  } catch (err) {
    inlineErrorMsg = `建立工會失敗（${err?.code || err?.message || "連線異常"}），請稍後重試`;
  } finally {
    busyAction = false;
    renderGuildModal();
    deps.updateHudDom?.();
  }
}

async function handleJoinGuild(targetGuild, typedInviteCode = "") {
  if (busyAction) return;
  const st = deps.getState?.();
  if (!st || !st.uid) return;
  inlineErrorMsg = "";
  if (st.guildId) {
    inlineErrorMsg = "你已有所屬工會，請先退出原工會";
    renderGuildModal();
    return;
  }

  busyAction = true;
  renderGuildModal();
  try {
    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    let gDoc = targetGuild || null;

    if (!gDoc && typedInviteCode) {
      const code = String(typedInviteCode || "").trim().toUpperCase();
      if (code.length < 4) {
        inlineErrorMsg = "請輸入正確的 6 碼工會邀請碼";
        return;
      }
      if (db && fb?.collection && fb?.query && fb?.where && fb?.getDocs) {
        const q = fb.query(fb.collection(db, "guilds"), fb.where("inviteCode", "==", code));
        const snap = await fb.getDocs(q);
        snap.forEach((d) => { if (!gDoc) gDoc = { ...d.data(), id: d.id }; });
      }
      if (!gDoc) {
        const localHit = Object.values(readLocalGuildStore()).find((g) => String(g.inviteCode || "").toUpperCase() === code);
        if (localHit) gDoc = localHit;
      }
      if (!gDoc) {
        inlineErrorMsg = `找不到邀請碼「${code}」對應的工會`;
        return;
      }
    }

    if (!gDoc?.id) {
      inlineErrorMsg = "找不到目標工會資料";
      return;
    }

    // 重新抓取最新工會文件防止人數超額
    if (db && fb?.doc && fb?.getDoc) {
      const fresh = await fb.getDoc(fb.doc(db, "guilds", gDoc.id));
      if (!fresh.exists()) {
        inlineErrorMsg = "此工會已解散";
        return;
      }
      gDoc = { ...fresh.data(), id: fresh.id };
    }

    if (gDoc.joinMode === "invite") {
      const code = String(typedInviteCode || "").trim().toUpperCase();
      if (!code || code !== String(gDoc.inviteCode || "").toUpperCase()) {
        inlineErrorMsg = "此工會採「邀請碼加入」，請輸入正確 6 碼邀請碼";
        return;
      }
    }

    const spec = getGuildLevelSpec(gDoc.level || 1);
    const members = { ...(gDoc.members || {}) };
    if (!members[st.uid] && Object.keys(members).length >= spec.maxMembers) {
      inlineErrorMsg = `工會人數已達上限（${spec.maxMembers} 人）`;
      return;
    }

    const now = nowMs();
    members[st.uid] = {
      uid: st.uid,
      codename: st.codename || "成員",
      role: "member",
      joinedAt: now,
      bondsContributed: 0,
    };

    const nextDoc = { ...gDoc, members, updatedAt: now };
    if (db && fb?.doc && fb?.updateDoc) {
      await fb.updateDoc(fb.doc(db, "guilds", gDoc.id), { members, updatedAt: now });
    } else if (db && fb?.doc && fb?.setDoc) {
      await fb.setDoc(fb.doc(db, "guilds", gDoc.id), nextDoc);
    } else {
      saveLocalGuildDoc(nextDoc);
    }

    syncLocalPlayerGuildFields(st, nextDoc);
    await deps.syncSelf?.(true);
    attachGuildListener(gDoc.id);
    activeTab = "overview";
    deps.playTone?.("loot");
    deps.showToast?.(`已加入工會【${gDoc.name}】！`, 2200);
  } catch (err) {
    inlineErrorMsg = `加入工會失敗（${err?.code || err?.message || "權限或連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
    deps.updateHudDom?.();
  }
}

async function handleClaimGuildMission(scope, taskDef) {
  if (busyAction || !taskDef) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !st.guildId || !gDoc) return;
  const gp = ensureGuildMissionState(st, nowMs());
  const bucket = scope === "weekly" ? gp.weekly : gp.daily;
  if (bucket.claimed[taskDef.id]) return;
  if (Number(bucket.counts[taskDef.id] || 0) < taskDef.goal) {
    deps.showToast?.("任務進度尚未達成", 1400);
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  renderGuildModal();
  try {
    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    let latest = gDoc;
    if (db && fb?.doc && fb?.getDoc) {
      const snap = await fb.getDoc(fb.doc(db, "guilds", st.guildId));
      if (snap.exists()) latest = { ...snap.data(), id: snap.id };
    }
    const members = { ...(latest.members || {}) };
    if (members[st.uid]) {
      members[st.uid] = {
        ...members[st.uid],
        codename: st.codename || members[st.uid].codename,
        bondsContributed: Math.max(0, Number(members[st.uid].bondsContributed || 0)) + taskDef.bonds,
      };
    }
    const nextBonds = Math.max(0, Math.floor(Number(latest.bonds || 0))) + taskDef.bonds;
    const nextLogs = appendTreasuryLog(latest.treasuryLogs, {
      uid: st.uid,
      actor: st.codename || "成員",
      delta: taskDef.bonds,
      reason: `完成${scope === "weekly" ? "週" : "日"}工會任務：${taskDef.title.slice(0, 18)}`,
    });

    const nextDoc = { ...latest, bonds: nextBonds, members, treasuryLogs: nextLogs, updatedAt: nowMs() };
    await saveGuildDocUpdate(nextDoc);

    bucket.claimed[taskDef.id] = true;
    persistGuildMissionLocal(st);
    st.coins = Math.max(0, Math.floor(Number(st.coins || 0))) + Number(taskDef.coinBonus || 0);
    deps.captureAcLedger?.();
    await deps.syncSelf?.(true);
    deps.playTone?.("loot");
    deps.showToast?.(`已領取！工會金庫 +${taskDef.bonds} 債券 · 個人獎勵 +${taskDef.coinBonus} 幣`, 2400);
  } catch (err) {
    inlineErrorMsg = `領取工會債券失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
    deps.updateHudDom?.();
  }
}

async function handleClaimStrongholdDailyBonds() {
  if (busyAction) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc || !gDoc.strongholdSiteId) return;
  const role = getMyGuildRole(st, gDoc);
  if (role !== "leader" && role !== "officer") {
    inlineErrorMsg = "僅會長或副會長可結算據點每日債券產出";
    renderGuildModal();
    return;
  }
  const today = getDayKey();
  if (gDoc.lastStrongholdClaimDay === today) {
    deps.showToast?.("今日據點債券已領取完畢", 1600);
    return;
  }
  const reward = Math.max(0, Math.floor(Number(gDoc.strongholdDailyBonds || 0)));
  if (reward <= 0) return;

  busyAction = true;
  inlineErrorMsg = "";
  try {
    const nextDoc = {
      ...gDoc,
      bonds: Math.max(0, Math.floor(Number(gDoc.bonds || 0))) + reward,
      lastStrongholdClaimDay: today,
      treasuryLogs: appendTreasuryLog(gDoc.treasuryLogs, {
        uid: st.uid,
        actor: st.codename || "幹部",
        delta: reward,
        reason: `據點每日產出（${gDoc.strongholdName || "據點"}）`,
      }),
    };
    await saveGuildDocUpdate(nextDoc, `據點每日債券入帳 +${reward} 債券！`);
    deps.playTone?.("loot");
  } catch (err) {
    inlineErrorMsg = `結算據點債券失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleUpgradeGuild() {
  if (busyAction) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  const role = getMyGuildRole(st, gDoc);
  if (role !== "leader" && role !== "officer") {
    inlineErrorMsg = "僅會長或副會長可動用債券升級工會";
    renderGuildModal();
    return;
  }
  const curLv = clamp(Math.floor(Number(gDoc.level || 1)), 1, 5);
  if (curLv >= 5) return;
  const nextSpec = getGuildLevelSpec(curLv + 1);
  const curBonds = Math.max(0, Math.floor(Number(gDoc.bonds || 0)));
  if (!st.devTestMode && curBonds < nextSpec.upgradeCost) {
    inlineErrorMsg = `債券不足（升級至 Lv.${nextSpec.level} 需要 ${nextSpec.upgradeCost} 債券）`;
    renderGuildModal();
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  try {
    const spent = st.devTestMode ? 0 : nextSpec.upgradeCost;
    const nextDoc = {
      ...gDoc,
      level: nextSpec.level,
      bonds: Math.max(0, curBonds - spent),
      treasuryLogs: appendTreasuryLog(gDoc.treasuryLogs, {
        uid: st.uid,
        actor: st.codename || "幹部",
        delta: -spent,
        reason: `工會升級至 Lv.${nextSpec.level}（上限 ${nextSpec.maxMembers} 人）`,
      }),
    };
    await saveGuildDocUpdate(nextDoc, `工會已升級至 Lv.${nextSpec.level}！成員上限提升至 ${nextSpec.maxMembers} 人`);
    deps.playTone?.("loot");
  } catch (err) {
    inlineErrorMsg = `升級工會失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleBuyDefenseStructure(item) {
  if (busyAction || !item) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  const role = getMyGuildRole(st, gDoc);
  if (role !== "leader" && role !== "officer") {
    inlineErrorMsg = "僅會長或副會長可動用債券採購工會戰工事";
    renderGuildModal();
    return;
  }
  const spec = getGuildLevelSpec(gDoc.level || 1);
  const structures = { sandbag: 0, barrier: 0, turret: 0, mine: 0, ...(gDoc.structures || {}) };
  const totalCount = Object.values(structures).reduce((a, b) => a + Math.max(0, Number(b || 0)), 0);
  if (totalCount >= spec.maxStructures) {
    inlineErrorMsg = `工事庫存已達工會 Lv.${spec.level} 上限（${spec.maxStructures} 座），請先升級工會`;
    renderGuildModal();
    return;
  }
  const curBonds = Math.max(0, Math.floor(Number(gDoc.bonds || 0)));
  if (!st.devTestMode && curBonds < item.cost) {
    inlineErrorMsg = `債券不足（採購「${item.name}」需要 ${item.cost} 債券）`;
    renderGuildModal();
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  try {
    const spent = st.devTestMode ? 0 : item.cost;
    structures[item.id] = Math.max(0, Number(structures[item.id] || 0)) + 1;
    const nextDoc = {
      ...gDoc,
      bonds: Math.max(0, curBonds - spent),
      structures,
      treasuryLogs: appendTreasuryLog(gDoc.treasuryLogs, {
        uid: st.uid,
        actor: st.codename || "幹部",
        delta: -spent,
        reason: `採購工會戰工事：${item.name} x1`,
      }),
    };
    await saveGuildDocUpdate(nextDoc, `已採購【${item.name}】x1，將於工會據點戰防禦階段部署`);
    deps.playTone?.("hit");
  } catch (err) {
    inlineErrorMsg = `採購工事失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleEnableWarBuff(buffItem) {
  if (busyAction || !buffItem) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  const role = getMyGuildRole(st, gDoc);
  if (role !== "leader" && role !== "officer") {
    inlineErrorMsg = "僅會長或副會長可動用債券啟用工會戰 Buff";
    renderGuildModal();
    return;
  }
  const warBuffs = { reload: false, armor: false, obstacleHp: false, obstacleDmg: false, ...(gDoc.warBuffs || {}) };
  if (warBuffs[buffItem.id]) {
    deps.showToast?.(`「${buffItem.name}」已處於戰備啟用狀態`, 1500);
    return;
  }
  const curBonds = Math.max(0, Math.floor(Number(gDoc.bonds || 0)));
  if (!st.devTestMode && curBonds < buffItem.cost) {
    inlineErrorMsg = `債券不足（啟用「${buffItem.name}」需要 ${buffItem.cost} 債券）`;
    renderGuildModal();
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  try {
    const spent = st.devTestMode ? 0 : buffItem.cost;
    warBuffs[buffItem.id] = true;
    const nextDoc = {
      ...gDoc,
      bonds: Math.max(0, curBonds - spent),
      warBuffs,
      treasuryLogs: appendTreasuryLog(gDoc.treasuryLogs, {
        uid: st.uid,
        actor: st.codename || "幹部",
        delta: -spent,
        reason: `啟用工會戰 Buff：${buffItem.name}`,
      }),
    };
    await saveGuildDocUpdate(nextDoc, `已啟用【${buffItem.name}】（僅於工會據點戰內自動生效）`);
    deps.playTone?.("loot");
  } catch (err) {
    inlineErrorMsg = `啟用 Buff 失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleMemberAction(action, targetUid) {
  if (busyAction || !targetUid) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  const myRole = getMyGuildRole(st, gDoc);
  const members = { ...(gDoc.members || {}) };
  const target = members[targetUid];
  if (!target || targetUid === st.uid) return;

  if (action === "kick") {
    if (myRole !== "leader" && !(myRole === "officer" && target.role === "member")) {
      inlineErrorMsg = "權限不足，無法移除此成員";
      renderGuildModal();
      return;
    }
  } else if (myRole !== "leader") {
    inlineErrorMsg = "僅會長可調整幹部職位或移交會長";
    renderGuildModal();
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  try {
    let nextLeaderUid = gDoc.leaderUid;
    let nextLeaderName = gDoc.leaderName;
    let toast = "";
    if (action === "promote") {
      members[targetUid] = { ...target, role: "officer" };
      toast = `已任命 ${target.codename} 為副會長`;
    } else if (action === "demote") {
      members[targetUid] = { ...target, role: "member" };
      toast = `已將 ${target.codename} 調整為一般成員`;
    } else if (action === "transfer") {
      members[targetUid] = { ...target, role: "leader" };
      if (members[st.uid]) members[st.uid] = { ...members[st.uid], role: "officer" };
      nextLeaderUid = targetUid;
      nextLeaderName = target.codename || "會長";
      toast = `已將工會會長移交給 ${target.codename}`;
    } else if (action === "kick") {
      delete members[targetUid];
      toast = `已將 ${target.codename} 移出工會`;
    }
    const nextDoc = { ...gDoc, leaderUid: nextLeaderUid, leaderName: nextLeaderName, members };
    await saveGuildDocUpdate(nextDoc, toast);
    deps.playTone?.("hit");
  } catch (err) {
    inlineErrorMsg = `成員操作失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleSaveMotto(newMotto) {
  if (busyAction) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  const role = getMyGuildRole(st, gDoc);
  if (role !== "leader" && role !== "officer") return;
  busyAction = true;
  inlineErrorMsg = "";
  try {
    const nextDoc = { ...gDoc, motto: String(newMotto || "").trim().slice(0, 48) };
    await saveGuildDocUpdate(nextDoc, "已更新工會公告");
    deps.playTone?.("hit");
  } catch (err) {
    inlineErrorMsg = `更新公告失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    renderGuildModal();
  }
}

async function handleLeaveOrDisbandGuild() {
  if (busyAction) return;
  const st = deps.getState?.();
  const gDoc = st?.guildData;
  if (!st?.uid || !gDoc) return;
  if (!confirmLeavePending) {
    confirmLeavePending = true;
    renderGuildModal();
    return;
  }

  const members = { ...(gDoc.members || {}) };
  const memberIds = Object.keys(members);
  const isLeader = gDoc.leaderUid === st.uid;
  if (isLeader && memberIds.length > 1) {
    inlineErrorMsg = "會長尚有其他成員，請先於「成員」分頁移交會長後再退出";
    confirmLeavePending = false;
    renderGuildModal();
    return;
  }

  busyAction = true;
  inlineErrorMsg = "";
  try {
    const db = deps.getDb?.();
    const fb = deps.getFb?.();
    if (isLeader && memberIds.length <= 1) {
      if (db && fb?.doc && fb?.deleteDoc) {
        await fb.deleteDoc(fb.doc(db, "guilds", gDoc.id));
      }
      deleteLocalGuildDoc(gDoc.id);
      detachGuildListener();
      syncLocalPlayerGuildFields(st, null);
      await deps.syncSelf?.(true);
      activeTab = "browse";
      deps.showToast?.("已解散工會", 2000);
    } else {
      delete members[st.uid];
      const nextDoc = { ...gDoc, members, updatedAt: nowMs() };
      if (db && fb?.doc && fb?.updateDoc) {
        await fb.updateDoc(fb.doc(db, "guilds", gDoc.id), { members, updatedAt: nextDoc.updatedAt });
      } else if (db && fb?.doc && fb?.setDoc) {
        await fb.setDoc(fb.doc(db, "guilds", gDoc.id), nextDoc);
      } else {
        saveLocalGuildDoc(nextDoc);
      }
      detachGuildListener();
      syncLocalPlayerGuildFields(st, null);
      await deps.syncSelf?.(true);
      activeTab = "browse";
      deps.showToast?.("已退出工會", 2000);
    }
    deps.playTone?.("hit");
  } catch (err) {
    inlineErrorMsg = `退出工會失敗（${err?.code || err?.message || "連線異常"}）`;
  } finally {
    busyAction = false;
    confirmLeavePending = false;
    renderGuildModal();
    deps.updateHudDom?.();
  }
}

export function renderGuildModal() {
  const tabsEl = $("guild-tabs");
  const bodyEl = $("guild-body");
  const titleEl = $("guild-modal-title");
  const st = deps.getState?.();
  if (!tabsEl || !bodyEl || !st) return;

  cachedTabsScrollLeft = tabsEl.scrollLeft || cachedTabsScrollLeft;
  const inGuild = Boolean(st.guildId && st.guildData);
  const gDoc = st.guildData;

  if (titleEl) {
    titleEl.innerHTML = inGuild
      ? `${pxIconHtml(gDoc.icon || "guild", 16)} ${escHtml(gDoc.name)} <span class="muted" style="font-size:11px;font-weight:700;">Lv.${gDoc.level || 1}</span>`
      : `${pxIconHtml("guild", 16)} 戰術工會系統`;
  }

  const tabs = inGuild
    ? [
        { id: "overview",    icon: "guild",    label: "總覽" },
        { id: "strongholds", icon: "fortress", label: "據點戰" },
        { id: "members",     icon: "party",    label: `成員 (${Object.keys(gDoc.members || {}).length})` },
        { id: "missions",    icon: "bond",     label: "工會任務" },
        { id: "warprep",     icon: "turret",   label: "工會戰備" },
      ]
    : [
        { id: "browse",   icon: "search",      label: "加入工會" },
        { id: "create",   icon: "guild_heart", label: "建立工會" },
      ];

  if (!tabs.some((t) => t.id === activeTab)) activeTab = tabs[0].id;

  tabsEl.innerHTML = tabs.map((t) =>
    `<button type="button" class="style-pill ${activeTab === t.id ? "active" : ""}" data-guild-tab="${t.id}" style="flex-shrink:0;">${pxIconHtml(t.icon, 12)} ${t.label}</button>`
  ).join("");
  tabsEl.scrollLeft = cachedTabsScrollLeft;

  tabsEl.querySelectorAll("[data-guild-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      cachedTabsScrollLeft = tabsEl.scrollLeft;
      activeTab = btn.dataset.guildTab || tabs[0].id;
      inlineErrorMsg = "";
      confirmLeavePending = false;
      if (activeTab === "browse") refreshPublicGuildList(true);
      if (activeTab === "strongholds") deps.guildWar?.refreshStrongholds?.(false)?.then?.(() => renderGuildModalIfOpen());
      renderGuildModal();
    });
  });

  const errHtml = inlineErrorMsg ? `<div class="guild-inline-err">${pxIconHtml("warn", 12)} ${escHtml(inlineErrorMsg)}</div>` : "";

  if (!inGuild) {
    if (activeTab === "create") {
      renderCreateGuildTab(bodyEl, st, errHtml);
    } else {
      renderBrowseGuildTab(bodyEl, st, errHtml);
    }
    return;
  }

  if (activeTab === "strongholds") renderStrongholdsTab(bodyEl, st, gDoc, errHtml);
  else if (activeTab === "members") renderMembersTab(bodyEl, st, gDoc, errHtml);
  else if (activeTab === "missions") renderMissionsTab(bodyEl, st, gDoc, errHtml);
  else if (activeTab === "warprep") renderWarPrepTab(bodyEl, st, gDoc, errHtml);
  else renderOverviewTab(bodyEl, st, gDoc, errHtml);
}

function renderBrowseGuildTab(bodyEl, st, errHtml) {
  const hearts = Math.max(0, Math.floor(Number(st.guildHearts || 0)));
  bodyEl.innerHTML = `
    ${errHtml}
    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("key", 13)} 使用 6 碼邀請碼加入</span>
        <button type="button" id="btn-guild-refresh" class="btn-mini">${pxIconHtml("refresh", 12)} 重新整理</button>
      </div>
      <div style="display:flex;gap:6px;">
        <input id="input-guild-code" type="text" maxlength="8" placeholder="輸入 6 碼邀請碼" style="flex:1;min-width:0;padding:8px 10px;border-radius:9px;background:rgba(7,11,18,0.86);border:1px solid rgba(148,163,184,0.3);color:#f8fafc;font-size:13px;text-transform:uppercase;" />
        <button type="button" id="btn-guild-join-code" class="btn-mini accent" ${busyAction ? "disabled" : ""}>加入</button>
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("guild", 13)} 公開工會招募清單</span>
        <span class="muted" style="font-size:10px;">工會之心：${st.devTestMode ? "∞" : hearts} 顆</span>
      </div>
      <div id="guild-browse-list" class="shop-list">
        ${publicGuildList.length === 0
          ? `<div class="muted center-note" style="padding:12px 0;">尚無公開工會，你可以前往「建立工會」成為全台首位會長！</div>`
          : publicGuildList.map((g) => {
              const spec = getGuildLevelSpec(g.level || 1);
              const cnt = Object.keys(g.members || {}).length;
              const isFull = cnt >= spec.maxMembers;
              const isInv = g.joinMode === "invite";
              const shTxt = g.strongholdName ? ` · 據點：${escHtml(g.strongholdName)}` : "";
              return `
                <div class="shop-item">
                  <div class="shop-item-info">
                    <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                      <b>${pxIconHtml(g.icon || "guild", 14)} ${escHtml(g.name)}</b>
                      <span class="guild-role-chip is-officer">Lv.${g.level || 1}</span>
                      <span class="muted" style="font-size:10.5px;">${cnt}/${spec.maxMembers} 人${shTxt}</span>
                    </div>
                    <div class="muted">${escHtml(g.motto || "戰術小隊集結中")} · 會長：${escHtml(g.leaderName || "特勤")}</div>
                  </div>
                  <button type="button" class="btn-mini ${isFull || isInv ? "" : "accent"} js-join-guild" data-gid="${escHtml(g.id)}" ${(busyAction || isFull || isInv) ? "disabled" : ""}>
                    ${isFull ? "已滿" : (isInv ? "限邀請碼" : "加入")}
                  </button>
                </div>`;
            }).join("")}
      </div>
    </div>
  `;

  bodyEl.querySelector("#btn-guild-refresh")?.addEventListener("click", () => refreshPublicGuildList(true));
  bodyEl.querySelector("#btn-guild-join-code")?.addEventListener("click", () => {
    const code = bodyEl.querySelector("#input-guild-code")?.value || "";
    handleJoinGuild(null, code);
  });
  bodyEl.querySelectorAll(".js-join-guild").forEach((btn) => {
    btn.addEventListener("click", () => {
      const g = publicGuildList.find((x) => x.id === btn.dataset.gid);
      if (g) handleJoinGuild(g, "");
    });
  });
}

function renderCreateGuildTab(bodyEl, st, errHtml) {
  const hearts = Math.max(0, Math.floor(Number(st.guildHearts || 0)));
  const hasHeart = Boolean(st.devTestMode || hearts >= 1);
  bodyEl.innerHTML = `
    ${errHtml}
    <div class="guild-section-card" style="border-color:${hasHeart ? "rgba(74,222,128,0.55)" : "rgba(250,204,21,0.55)"};">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div>
          <div style="font-size:12.5px;font-weight:900;color:#f8fafc;">${pxIconHtml("guild_heart", 14)} 建立資格：工會之心 x1</div>
          <div class="muted" style="font-size:11px;margin-top:2px;">目前持有：<b>${st.devTestMode ? "∞ (測試)" : hearts}</b> 顆 · 於「積分商店」定價 3,000 榮譽積分</div>
        </div>
        ${!hasHeart ? `<button type="button" id="btn-go-buy-heart" class="btn-mini gold">前往購買</button>` : `<span class="guild-role-chip is-leader">資格符合</span>`}
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title"><span>${pxIconHtml("guild", 13)} 設定工會基本資料</span></div>
      <div style="margin-bottom:8px;">
        <div class="muted" style="font-size:11px;margin-bottom:4px;">工會名稱（2～10 字，將顯示於排行榜、AR 頭頂與對戰房）</div>
        <input id="input-guild-name" type="text" maxlength="10" placeholder="例如：花蓮特勤旅" style="width:100%;padding:8px 10px;border-radius:9px;background:rgba(7,11,18,0.86);border:1px solid rgba(148,163,184,0.3);color:#f8fafc;font-size:13px;" />
      </div>
      <div style="margin-bottom:8px;">
        <div class="muted" style="font-size:11px;margin-bottom:4px;">選擇工會像素徽章</div>
        <div class="guild-icon-picker">
          ${GUILD_EMBLEM_ICONS.map((ic) =>
            `<button type="button" class="guild-icon-opt ${selectedCreateIcon === ic ? "active" : ""}" data-gic="${ic}">${pxIconHtml(ic, 16)}</button>`
          ).join("")}
        </div>
      </div>
      <div style="margin-bottom:8px;">
        <div class="muted" style="font-size:11px;margin-bottom:4px;">加入方式</div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="style-pill ${createJoinMode === "open" ? "active" : ""}" data-jmode="open">自由加入</button>
          <button type="button" class="style-pill ${createJoinMode === "invite" ? "active" : ""}" data-jmode="invite">僅限邀請碼</button>
        </div>
      </div>
      <div style="margin-bottom:10px;">
        <div class="muted" style="font-size:11px;margin-bottom:4px;">工會宣言／公告（選填，上限 48 字）</div>
        <input id="input-guild-motto" type="text" maxlength="48" placeholder="例如：週末據點戰準時集合！" style="width:100%;padding:8px 10px;border-radius:9px;background:rgba(7,11,18,0.86);border:1px solid rgba(148,163,184,0.3);color:#f8fafc;font-size:12.5px;" />
      </div>
      <button type="button" id="btn-submit-create-guild" class="btn-mini accent" style="width:100%;padding:9px;font-size:13px;" ${(!hasHeart || busyAction) ? "disabled" : ""}>
        ${pxIconHtml("guild_heart", 14)} ${busyAction ? "建立中…" : "消耗工會之心建立工會"}
      </button>
    </div>
  `;

  bodyEl.querySelector("#btn-go-buy-heart")?.addEventListener("click", () => {
    if (st.inDungeon || st.customRoomId) {
      deps.showToast?.("副本或對戰房進行中無法開啟商店", 1800);
      return;
    }
    deps.openShopModal?.("pts");
  });
  bodyEl.querySelectorAll("[data-gic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedCreateIcon = btn.dataset.gic || "guild";
      bodyEl.querySelectorAll("[data-gic]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });
  bodyEl.querySelectorAll("[data-jmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      createJoinMode = btn.dataset.jmode === "invite" ? "invite" : "open";
      bodyEl.querySelectorAll("[data-jmode]").forEach((b) => b.classList.toggle("active", b === btn));
    });
  });
  bodyEl.querySelector("#btn-submit-create-guild")?.addEventListener("click", () => {
    const nm = bodyEl.querySelector("#input-guild-name")?.value || "";
    const mt = bodyEl.querySelector("#input-guild-motto")?.value || "";
    handleCreateGuild(nm, mt);
  });
}

function renderOverviewTab(bodyEl, st, gDoc, errHtml) {
  const spec = getGuildLevelSpec(gDoc.level || 1);
  const nextSpec = spec.level < 5 ? getGuildLevelSpec(spec.level + 1) : null;
  const myRole = getMyGuildRole(st, gDoc);
  const canManage = myRole === "leader" || myRole === "officer";
  const memberCount = Object.keys(gDoc.members || {}).length;
  const curBonds = Math.max(0, Math.floor(Number(gDoc.bonds || 0)));
  const hasStronghold = Boolean(gDoc.strongholdSiteId);
  const canClaimSh = hasStronghold && canManage && Number(gDoc.strongholdDailyBonds || 0) > 0 && gDoc.lastStrongholdClaimDay !== getDayKey();

  bodyEl.innerHTML = `
    ${errHtml}
    <div class="guild-hero-card">
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        <div class="guild-crest-box">${pxIconHtml(gDoc.icon || "guild", 26)}</div>
        <div style="min-width:0;">
          <div style="font-size:15px;font-weight:900;color:#f8fafc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(gDoc.name)}</div>
          <div class="muted" style="font-size:11px;">會長：${escHtml(gDoc.leaderName || "特勤")} · 邀請碼：<b style="color:#fde047;">${escHtml(gDoc.inviteCode || "------")}</b></div>
        </div>
      </div>
      <button type="button" id="btn-copy-guild-code" class="btn-mini">${pxIconHtml("copy", 12)} 複製碼</button>
    </div>

    <div class="guild-stat-grid">
      <div class="guild-stat-box">
        <div class="gs-lbl">工會金庫債券</div>
        <div class="gs-val" style="color:#fde047;">${pxIconHtml("bond", 13)} ${curBonds}</div>
      </div>
      <div class="guild-stat-box">
        <div class="gs-lbl">工會等級／人數</div>
        <div class="gs-val">Lv.${spec.level} · ${memberCount}/${spec.maxMembers}</div>
      </div>
      <div class="guild-stat-box">
        <div class="gs-lbl">佔領據點 (上限 1)</div>
        <div class="gs-val" style="color:${hasStronghold ? "#4ade80" : "#94a3b8"};">${pxIconHtml("fortress", 12)} ${hasStronghold ? "1/1" : "0/1"}</div>
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("fortress", 13)} 工會據點狀態（單一工會最多佔領 ${MAX_GUILD_STRONGHOLDS} 座）</span>
        ${canClaimSh ? `<button type="button" id="btn-claim-sh-bonds" class="btn-mini gold" ${busyAction ? "disabled" : ""}>領取每日 +${gDoc.strongholdDailyBonds} 債券</button>` : ""}
      </div>
      <div class="muted" style="font-size:11.5px;line-height:1.5;">
        ${hasStronghold
          ? `目前佔領：<b>${escHtml(gDoc.strongholdName)}</b>（每日產出 +${gDoc.strongholdDailyBonds} 債券 · UTC+8 00:00 重置）`
          : `尚未佔領據點。全台火車站／縣市政府／鄉鎮市公所廣場據點爭奪排程將於 V12-B 開放，屆時可率領工會進攻或遷移據點。`}
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("sparkle", 13)} 工會升級與戰時規格</span>
        ${nextSpec && canManage
          ? `<button type="button" id="btn-guild-upgrade" class="btn-mini gold" ${busyAction ? "disabled" : ""}>升至 Lv.${nextSpec.level}（${st.devTestMode ? "測試免費" : `${nextSpec.upgradeCost} 債券`}）</button>`
          : (spec.level >= 5 ? `<span class="guild-role-chip is-leader">已滿級</span>` : `<span class="muted" style="font-size:10px;">限幹部操作</span>`)}
      </div>
      <div class="muted" style="font-size:11px;line-height:1.55;">
        目前 Lv.${spec.level} 規格：成員上限 <b>${spec.maxMembers}</b> 人 · 工事庫存上限 <b>${spec.maxStructures}</b> 座<br/>
        工會戰 Buff 上限：換彈 <b>+${Math.round(spec.reloadBoost * 100)}%</b> · 減傷 <b>${(spec.dmgReduce * 100).toFixed(1).replace(/\.0$/, "")}%</b> · 工事 HP <b>+${Math.round(spec.obstacleHpBoost * 100)}%</b> · 工事傷害 <b>+${Math.round(spec.obstacleDmgBoost * 100)}%</b>
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title"><span>${pxIconHtml("flag", 13)} 工會公告</span></div>
      ${canManage
        ? `<div style="display:flex;gap:6px;">
             <input id="input-edit-motto" type="text" maxlength="48" value="${escHtml(gDoc.motto || "")}" style="flex:1;min-width:0;padding:6px 8px;border-radius:8px;background:rgba(7,11,18,0.86);border:1px solid rgba(148,163,184,0.28);color:#f8fafc;font-size:12px;" />
             <button type="button" id="btn-save-motto" class="btn-mini accent" ${busyAction ? "disabled" : ""}>儲存</button>
           </div>`
        : `<div class="muted" style="font-size:12px;">${escHtml(gDoc.motto || "尚無公告")}</div>`}
    </div>

    <div style="display:flex;justify-content:flex-end;margin-top:8px;">
      <button type="button" id="btn-leave-guild" class="btn-mini danger" ${busyAction ? "disabled" : ""}>
        ${confirmLeavePending ? "再次點擊確認退出／解散" : (myRole === "leader" && memberCount <= 1 ? "解散工會" : "退出工會")}
      </button>
    </div>
  `;

  bodyEl.querySelector("#btn-copy-guild-code")?.addEventListener("click", async () => {
    const code = String(gDoc.inviteCode || "");
    try { await navigator.clipboard.writeText(code); } catch (_) {}
    deps.showToast?.(`已複製工會邀請碼：${code}`, 1600);
  });
  bodyEl.querySelector("#btn-claim-sh-bonds")?.addEventListener("click", handleClaimStrongholdDailyBonds);
  bodyEl.querySelector("#btn-guild-upgrade")?.addEventListener("click", handleUpgradeGuild);
  bodyEl.querySelector("#btn-save-motto")?.addEventListener("click", () => {
    handleSaveMotto(bodyEl.querySelector("#input-edit-motto")?.value || "");
  });
  bodyEl.querySelector("#btn-leave-guild")?.addEventListener("click", handleLeaveOrDisbandGuild);
}

function renderMembersTab(bodyEl, st, gDoc, errHtml) {
  const myRole = getMyGuildRole(st, gDoc);
  const roleRank = { leader: 0, officer: 1, member: 2 };
  const members = Object.values(gDoc.members || {}).sort((a, b) =>
    (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9) || Number(b.bondsContributed || 0) - Number(a.bondsContributed || 0)
  );

  bodyEl.innerHTML = `
    ${errHtml}
    <div class="shop-list">
      ${members.map((m) => {
        const isSelf = m.uid === st.uid;
        const roleLabel = m.role === "leader" ? "會長" : (m.role === "officer" ? "副會長" : "成員");
        const roleCls = m.role === "leader" ? "is-leader" : (m.role === "officer" ? "is-officer" : "");
        const btns = [];
        if (!isSelf && myRole === "leader") {
          if (m.role === "member") btns.push(`<button type="button" class="btn-mini js-m-act" data-act="promote" data-uid="${escHtml(m.uid)}">升副會</button>`);
          if (m.role === "officer") btns.push(`<button type="button" class="btn-mini js-m-act" data-act="demote" data-uid="${escHtml(m.uid)}">降成員</button>`);
          btns.push(`<button type="button" class="btn-mini gold js-m-act" data-act="transfer" data-uid="${escHtml(m.uid)}">移交</button>`);
          btns.push(`<button type="button" class="btn-mini danger js-m-act" data-act="kick" data-uid="${escHtml(m.uid)}">踢除</button>`);
        } else if (!isSelf && myRole === "officer" && m.role === "member") {
          btns.push(`<button type="button" class="btn-mini danger js-m-act" data-act="kick" data-uid="${escHtml(m.uid)}">踢除</button>`);
        }
        return `
          <div class="shop-item">
            <div class="shop-item-info">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                <b>${escHtml(m.codename || "特勤")}${isSelf ? "（你）" : ""}</b>
                <span class="guild-role-chip ${roleCls}">${roleLabel}</span>
              </div>
              <div class="muted">累計貢獻：${pxIconHtml("bond", 11)} ${Math.floor(Number(m.bondsContributed || 0))} 債券</div>
            </div>
            <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">${btns.join("")}</div>
          </div>`;
      }).join("")}
    </div>
  `;

  bodyEl.querySelectorAll(".js-m-act").forEach((btn) => {
    btn.addEventListener("click", () => handleMemberAction(btn.dataset.act, btn.dataset.uid));
  });
}

function renderMissionsTab(bodyEl, st, gDoc, errHtml) {
  const gp = ensureGuildMissionState(st, nowMs());
  const renderList = (scope, list) => list.map((tk) => {
    const cnt = Math.min(tk.goal, Math.floor(Number(gp[scope].counts[tk.id] || 0)));
    const claimed = Boolean(gp[scope].claimed[tk.id]);
    const done = cnt >= tk.goal;
    return `
      <div class="shop-item" style="border-color:${done && !claimed ? "rgba(250,204,21,0.75)" : "rgba(148,163,184,0.22)"};">
        <div class="shop-item-info">
          <b>${pxIconHtml(tk.icon, 13)} ${escHtml(tk.title)}</b>
          <div class="muted">進度：<b>${cnt}/${tk.goal}</b> · 獎勵：工會 +${tk.bonds} 債券 · 個人 +${tk.coinBonus} 幣</div>
        </div>
        <button type="button" class="btn-mini ${claimed ? "" : (done ? "gold" : "")} js-claim-gm" data-scope="${scope}" data-tid="${tk.id}" ${(busyAction || claimed || !done) ? "disabled" : ""}>
          ${claimed ? "已領取" : (done ? "領取債券" : "進行中")}
        </button>
      </div>`;
  }).join("");

  bodyEl.innerHTML = `
    ${errHtml}
    <div class="muted center-note" style="margin-bottom:8px;">
      完成日常戰鬥自動累計進度；領取後 <b>債券直接入工會金庫（目前 ${Math.floor(Number(gDoc.bonds || 0))} 債券）</b>，個人另得戰爭信用與貢獻度。
    </div>
    <div class="guild-section-card">
      <div class="guild-section-title"><span>${pxIconHtml("clock", 13)} 每日工會任務（UTC+8 00:00 重置）</span></div>
      <div class="shop-list">${renderList("daily", GUILD_DAILY_MISSIONS)}</div>
    </div>
    <div class="guild-section-card">
      <div class="guild-section-title"><span>${pxIconHtml("timer", 13)} 每週工會任務（週一 00:00 重置）</span></div>
      <div class="shop-list">${renderList("weekly", GUILD_WEEKLY_MISSIONS)}</div>
    </div>
  `;

  bodyEl.querySelectorAll(".js-claim-gm").forEach((btn) => {
    btn.addEventListener("click", () => {
      const scope = btn.dataset.scope;
      const list = scope === "weekly" ? GUILD_WEEKLY_MISSIONS : GUILD_DAILY_MISSIONS;
      const tk = list.find((x) => x.id === btn.dataset.tid);
      if (tk) handleClaimGuildMission(scope, tk);
    });
  });
}

function renderWarPrepTab(bodyEl, st, gDoc, errHtml) {
  const myRole = getMyGuildRole(st, gDoc);
  const canSpend = myRole === "leader" || myRole === "officer";
  const spec = getGuildLevelSpec(gDoc.level || 1);
  const curBonds = Math.max(0, Math.floor(Number(gDoc.bonds || 0)));
  const structures = { sandbag: 0, barrier: 0, turret: 0, mine: 0, ...(gDoc.structures || {}) };
  const totalStructs = Object.values(structures).reduce((a, b) => a + Math.max(0, Number(b || 0)), 0);
  const warBuffs = { reload: false, armor: false, obstacleHp: false, obstacleDmg: false, ...(gDoc.warBuffs || {}) };
  const logs = Array.isArray(gDoc.treasuryLogs) ? gDoc.treasuryLogs : [];

  bodyEl.innerHTML = `
    ${errHtml}
    <div class="guild-section-card" style="border-color:rgba(250,204,21,0.45);">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <div style="font-size:12.5px;font-weight:900;color:#fde047;">${pxIconHtml("bond", 14)} 金庫可用債券：${curBonds}</div>
          <div class="muted" style="font-size:10.5px;">僅會長／副會長可動用 · 所有 Buff 與工事 <b>僅於工會據點戰內生效（大世界無效）</b></div>
        </div>
        <span class="guild-role-chip ${canSpend ? "is-leader" : ""}">${canSpend ? "可採購" : "僅供檢視"}</span>
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("bolt", 13)} 工會戰專屬 Buff（Lv.${spec.level} 效果）</span>
        <span class="muted" style="font-size:10px;">未進工會戰時無效</span>
      </div>
      <div class="shop-list">
        ${GUILD_WAR_BUFF_ITEMS.map((b) => {
          const on = Boolean(warBuffs[b.id]);
          return `
            <div class="shop-item" style="border-color:${on ? "rgba(74,222,128,0.65)" : "rgba(148,163,184,0.22)"};">
              <div class="shop-item-info">
                <b>${pxIconHtml(b.icon, 13)} ${escHtml(b.name)}</b>
                <div class="muted">${escHtml(b.desc)}</div>
              </div>
              <button type="button" class="btn-mini ${on ? "" : "gold"} js-buy-gbuff" data-bid="${b.id}" ${(busyAction || on || !canSpend) ? "disabled" : ""}>
                ${on ? "已啟用" : (st.devTestMode ? "免費啟用" : `${b.cost} 債券`)}
              </button>
            </div>`;
        }).join("")}
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title">
        <span>${pxIconHtml("turret", 13)} 工會戰防禦工事庫存（${totalStructs}/${spec.maxStructures} 座）</span>
      </div>
      <div class="shop-list">
        ${GUILD_DEFENSE_CATALOG.map((item) => {
          const ownCnt = Math.max(0, Number(structures[item.id] || 0));
          const effHp = Math.round(item.baseHp * (1 + (warBuffs.obstacleHp ? spec.obstacleHpBoost : 0)));
          const effDmg = item.baseDmg > 0 ? Math.round(item.baseDmg * (1 + (warBuffs.obstacleDmg ? spec.obstacleDmgBoost : 0))) : 0;
          return `
            <div class="shop-item">
              <div class="shop-item-info">
                <b>${pxIconHtml(item.icon, 13)} ${escHtml(item.name)}</b> <span class="muted">（庫存 ${ownCnt}）</span>
                <div class="muted">${escHtml(item.desc)} · HP ${effHp}${effDmg ? ` · 傷害 ${effDmg}` : ""}</div>
              </div>
              <button type="button" class="btn-mini accent js-buy-gstruct" data-sid="${item.id}" ${(busyAction || !canSpend || totalStructs >= spec.maxStructures) ? "disabled" : ""}>
                ${st.devTestMode ? "免費 +1" : `${item.cost} 債券`}
              </button>
            </div>`;
        }).join("")}
      </div>
    </div>

    <div class="guild-section-card">
      <div class="guild-section-title"><span>${pxIconHtml("chart", 13)} 債券收支稽核紀錄（最近 ${MAX_TREASURY_LOGS} 筆）</span></div>
      <div>
        ${logs.length === 0
          ? `<div class="muted" style="font-size:11px;">尚無收支紀錄</div>`
          : logs.slice(0, MAX_TREASURY_LOGS).map((lg) => {
              const dt = new Date(Number(lg.ts || 0));
              const hm = `${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
              const dNum = Number(lg.delta || 0);
              const dTxt = dNum > 0 ? `+${dNum}` : (dNum < 0 ? String(dNum) : "0");
              const dCol = dNum > 0 ? "#4ade80" : (dNum < 0 ? "#f87171" : "#94a3b8");
              return `
                <div class="guild-log-row">
                  <div style="min-width:0;">
                    <div style="color:#e2e8f0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(lg.actor || "成員")} · ${escHtml(lg.reason || "")}</div>
                    <div class="muted" style="font-size:9.5px;">${hm}</div>
                  </div>
                  <b style="color:${dCol};flex-shrink:0;">${dTxt} 債券</b>
                </div>`;
            }).join("")}
      </div>
    </div>
  `;

  bodyEl.querySelectorAll(".js-buy-gbuff").forEach((btn) => {
    btn.addEventListener("click", () => {
      const b = GUILD_WAR_BUFF_ITEMS.find((x) => x.id === btn.dataset.bid);
      if (b) handleEnableWarBuff(b);
    });
  });
  bodyEl.querySelectorAll(".js-buy-gstruct").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = GUILD_DEFENSE_CATALOG.find((x) => x.id === btn.dataset.sid);
      if (item) handleBuyDefenseStructure(item);
    });
  });
}

let strongholdTierFilter = 0; // 0=全部, 3=火車站, 2=縣市政府, 1=鄉鎮公所

function renderStrongholdsTab(bodyEl, st, gDoc, errHtml) {
  const gw = deps.guildWar;
  const myRole = getMyGuildRole(st, gDoc);
  const canCmd = myRole === "leader" || myRole === "officer" || Boolean(st.devTestMode);
  const activeWar = gw?.getActiveGuildWar?.() || null;
  const allSites = (gw?.getAllStrongholdRecords?.() || []).slice();
  const tierMeta = {
    3: { label: "火車站", col: "#f59e0b" },
    2: { label: "縣市政府", col: "#38bdf8" },
    1: { label: "鄉鎮公所", col: "#4ade80" },
  };
  const weekendSlots = [
    { id: "sat_09", label: "週六 09:00" }, { id: "sat_14", label: "週六 14:00" },
    { id: "sat_19", label: "週六 19:00" }, { id: "sat_21", label: "週六 21:00" },
    { id: "sun_09", label: "週日 09:00" }, { id: "sun_14", label: "週日 14:00" },
    { id: "sun_19", label: "週日 19:00" }, { id: "sun_21", label: "週日 21:00" },
  ];

  // 若正處於工會據點戰中，置頂顯示即時戰場指揮與工事部署區
  let inWarHtml = "";
  if (activeWar) {
    const structures = { sandbag: 0, barrier: 0, turret: 0, mine: 0, ...(gDoc.structures || {}) };
    inWarHtml = `
      <div class="guild-section-card" style="border-color:rgba(250,204,21,0.75);background:rgba(120,53,15,0.28);">
        <div class="guild-section-title">
          <span style="color:#fde047;">${pxIconHtml("fortress", 13)} 進行中據點戰：${escHtml(activeWar.site.name)}</span>
          <button type="button" id="btn-gw-modal-leave" class="btn-mini danger">撤離戰場</button>
        </div>
        <div class="muted" style="font-size:11px;margin-bottom:8px;">
          陣營：<b>${activeWar.side === "attacker" ? "進攻方" : "防守方"}</b> · 剩餘復活：<b>${activeWar.revivesLeft}/3</b> · 本場擊殺債券：<b>${activeWar.matchBondsEarned}/150</b>
        </div>
        <div class="muted" style="font-size:10.5px;margin-bottom:4px;">指揮官 15 秒 3D 光柱信標（全工會可見）：</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px;">
          <button type="button" class="btn-mini danger js-gw-bcn" data-btype="attack" ${!canCmd ? "disabled" : ""}>集火進攻</button>
          <button type="button" class="btn-mini accent js-gw-bcn" data-btype="defend" ${!canCmd ? "disabled" : ""}>死守防線</button>
          <button type="button" class="btn-mini gold js-gw-bcn" data-btype="rally" ${!canCmd ? "disabled" : ""}>全體集結</button>
        </div>
        <div class="muted" style="font-size:10.5px;margin-bottom:4px;">前方即時部署債券工事（套用工會戰工事 Buff）：</div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;">
          ${GUILD_DEFENSE_CATALOG.map((it) => {
            const stock = st.devTestMode ? "∞" : Math.max(0, Number(structures[it.id] || 0));
            return `<button type="button" class="btn-mini js-gw-deploy" data-skind="${it.id}" ${(!canCmd || (!st.devTestMode && Number(structures[it.id] || 0) <= 0)) ? "disabled" : ""}>
              ${pxIconHtml(it.icon, 12)} ${escHtml(it.name)} (${stock})
            </button>`;
          }).join("")}
        </div>
      </div>`;
  }

  // 依玩家目前 GPS 排序全台 32 處據點（含花蓮、台東、六都與離島）
  const hasPos = Number.isFinite(st.lat) && Number.isFinite(st.lng);
  const filtered = allSites
    .filter((s) => strongholdTierFilter === 0 || s.tier === strongholdTierFilter)
    .map((s) => {
      const dLat = (s.lat - (st.lat || 23.97)) * 111320;
      const dLng = (s.lng - (st.lng || 121.6)) * 111320 * Math.cos(((st.lat || 23.97) * Math.PI) / 180);
      return { ...s, approxDistM: hasPos ? Math.round(Math.hypot(dLat, dLng)) : 999999 };
    })
    .sort((a, b) => a.approxDistM - b.approxDistM);

  const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`);

  bodyEl.innerHTML = `
    ${errHtml}
    ${inWarHtml}
    <div class="muted center-note" style="margin-bottom:8px;">
      單一工會最多佔領 <b>1 座據點</b>（攻佔新據點將自動遷移釋放舊據點）。週末據點戰採「守方開 2 時段 → 攻方選時段 → 15分整備＋45分正式戰」；無主據點可直接率隊攻佔 AI 守軍！
    </div>
    <div class="bag-cat-tabs h-scroll-tabs" style="margin-bottom:8px;flex-wrap:nowrap;overflow-x:auto;">
      <button type="button" class="style-pill ${strongholdTierFilter === 0 ? "active" : ""}" data-sh-tier="0" style="flex-shrink:0;">全部 (${allSites.length})</button>
      <button type="button" class="style-pill ${strongholdTierFilter === 3 ? "active" : ""}" data-sh-tier="3" style="flex-shrink:0;">T3 火車站 (+220)</button>
      <button type="button" class="style-pill ${strongholdTierFilter === 2 ? "active" : ""}" data-sh-tier="2" style="flex-shrink:0;">T2 縣市政府 (+160)</button>
      <button type="button" class="style-pill ${strongholdTierFilter === 1 ? "active" : ""}" data-sh-tier="1" style="flex-shrink:0;">T1 鄉鎮公所 (+110)</button>
    </div>
    <div class="shop-list">
      ${filtered.slice(0, 18).map((s) => {
        const rec = s.record || {};
        const tm = tierMeta[s.tier] || tierMeta[1];
        const ownedBySelf = Boolean(rec.ownerGuildId && rec.ownerGuildId === st.guildId);
        const ownedByOther = Boolean(rec.ownerGuildId && rec.ownerGuildId !== st.guildId);
        const ownerTxt = ownedBySelf
          ? `<span style="color:#4ade80;font-weight:800;">我方佔領中</span>`
          : (ownedByOther
            ? `<span style="color:#f87171;font-weight:800;">佔領：${escHtml(rec.ownerGuildName || "敵對工會")}</span>`
            : `<span style="color:#94a3b8;">無主（AI 守軍駐守）</span>`);
        const slotLabels = (rec.defenderSlots || ["sat_19", "sun_19"])
          .map((sid) => weekendSlots.find((w) => w.id === sid)?.label || sid)
          .join(" / ");
        const schedTxt = rec.scheduledWar
          ? `<div style="color:#fde047;font-size:10.5px;margin-top:2px;">已排程：${escHtml(rec.scheduledWar.challengerGuildName)} · ${escHtml(rec.scheduledWar.slotLabel)}</div>`
          : "";

        let actionHtml = "";
        if (ownedBySelf) {
          actionHtml = `
            <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;">
              <button type="button" class="btn-mini accent js-sh-enter" data-sid="${s.id}" data-side="defender" ${activeWar ? "disabled" : ""}>進入防禦</button>
              ${canCmd ? `<button type="button" class="btn-mini js-sh-slots" data-sid="${s.id}">改週末時段</button>` : ""}
            </div>`;
        } else if (ownedByOther) {
          const firstSlot = (rec.defenderSlots || ["sat_19"])[0] || "sat_19";
          actionHtml = `
            <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-end;">
              ${canCmd ? `<button type="button" class="btn-mini gold js-sh-chal" data-sid="${s.id}" data-slot="${firstSlot}">週末宣戰</button>` : ""}
              <button type="button" class="btn-mini accent js-sh-enter" data-sid="${s.id}" data-side="attacker" ${activeWar ? "disabled" : ""}>立即攻堅</button>
            </div>`;
        } else {
          actionHtml = `<button type="button" class="btn-mini gold js-sh-enter" data-sid="${s.id}" data-side="attacker" ${activeWar ? "disabled" : ""}>攻佔據點</button>`;
        }

        return `
          <div class="shop-item" style="border-color:${ownedBySelf ? "rgba(74,222,128,0.65)" : "rgba(148,163,184,0.24)"};">
            <div class="shop-item-info">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                <b style="color:${tm.col};">[T${s.tier} ${tm.label}]</b>
                <b>${escHtml(s.name)}</b>
                <span class="muted" style="font-size:10px;">${escHtml(s.county)} · ${fmtDist(s.approxDistM)}</span>
              </div>
              <div class="muted" style="font-size:11px;">${ownerTxt} · 每日 +${s.dailyBonds} 債券 · 週末時段：${escHtml(slotLabels)}</div>
              ${schedTxt}
            </div>
            ${actionHtml}
          </div>`;
      }).join("")}
    </div>
  `;

  bodyEl.querySelector("#btn-gw-modal-leave")?.addEventListener("click", () => {
    gw?.leaveGuildWar?.("已手動撤離工會據點戰");
    renderGuildModal();
  });
  bodyEl.querySelectorAll(".js-gw-bcn").forEach((btn) => {
    btn.addEventListener("click", () => { gw?.placeBeacon?.(btn.dataset.btype || "attack"); });
  });
  bodyEl.querySelectorAll(".js-gw-deploy").forEach((btn) => {
    btn.addEventListener("click", () => {
      gw?.deployStructure?.(btn.dataset.skind);
      renderGuildModal();
    });
  });
  bodyEl.querySelectorAll("[data-sh-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      strongholdTierFilter = Number(btn.dataset.shTier || 0);
      renderGuildModal();
    });
  });
  bodyEl.querySelectorAll(".js-sh-enter").forEach((btn) => {
    btn.addEventListener("click", () => {
      gw?.enterWar?.(btn.dataset.sid, { side: btn.dataset.side || "attacker" });
    });
  });
  bodyEl.querySelectorAll(".js-sh-chal").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await gw?.scheduleChallenge?.(btn.dataset.sid, btn.dataset.slot || "sat_19");
      renderGuildModal();
    });
  });
  bodyEl.querySelectorAll(".js-sh-slots").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const presets = [["sat_14", "sun_19"], ["sat_19", "sun_14"], ["sat_21", "sun_21"]];
      const rec = gw?.getStrongholdRecord?.(btn.dataset.sid);
      const cur = (rec?.defenderSlots || []).join(",");
      const nextIdx = (presets.findIndex((p) => p.join(",") === cur) + 1) % presets.length;
      await gw?.setDefenderSlots?.(btn.dataset.sid, presets[nextIdx]);
      renderGuildModal();
    });
  });
}

