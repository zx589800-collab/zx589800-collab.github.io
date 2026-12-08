import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInAnonymously, GoogleAuthProvider, signInWithPopup, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, setDoc, getDoc, updateDoc, deleteDoc,
  collection, query, where, limit, getDocs, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyA2u0jZ_b5L2x9W8m7N6p4Q3r1S0t2U5v8",
  authDomain: "global-ar-hunt-861.firebaseapp.com",
  projectId: "global-ar-hunt-861",
  storageBucket: "global-ar-hunt-861.appspot.com",
  messagingSenderId: "849201736451",
  appId: "1:849201736451:web:9f8e7d6c5b4a3210fedcba"
};

const GAME_VERSION = "v8.6.1 3D";
const BUILD_TAG = "2026.05-AR-HUNT-861-3D-TUT";
const MAX_PLAYERS = 6;
const MAX_PARTY_SIZE = 6;
const PARTY_JOIN_RADIUS_M = 80;
const PARTY_LEAVE_PROTECT_SEC = 30;
const RADAR_RANGE_M = 300;
const PICKUP_RANGE_M = 28;
const DUNGEON_ENTER_RANGE_M = 55;
const AIRDROP_RANGE_M = 45;
const ROTATION_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MED_DAILY_CAP = 10;
const MED_DAILY_COINS = 10;
const DAILY_SIGNIN_COINS = 100;
const REVIVE_COOLDOWN_MS = 5 * 60 * 1000;
const RESPAWN_INVULN_MS = 3000;
const RIOT_MAX_HP = 300;
const RIOT_REPAIR_MS = 120000;
const AD_DAILY_CAP = 3;
const AD_DURATION_SEC = 15;
const TUT_STORAGE_KEY = "arhunt_tut_v1";

const AC_MAX_SPEED_KMH = 60;
const AC_TELEPORT_SPEED_KMH = 150;
const AC_MIN_TELEPORT_DIST_M = 350;
const AC_MAX_ACCURACY_M = 120;
const AC_MAX_FIRE_INTERVAL_MS = 95;
const AC_HIT_BATCH_WINDOW_MS = 120;
const AC_HIT_BATCH_MAX = 6;
const AC_STATE_MIN_INTERVAL_MS = 1400;
const AC_STATE_MAX_INTERVAL_MS = 5000;
const AC_STATE_MIN_MOVE_M = 3.5;
const AC_STATE_MIN_HEADING_DEG = 12;

const DUNGEON_COOLDOWNS = {
  tower_normal: { clearMs: 2 * 3600 * 1000, failMs: 15 * 60 * 1000, keyType: "normal", keyCost: 1 },
  tower_hard:   { clearMs: 2 * 3600 * 1000, failMs: 15 * 60 * 1000, keyType: "normal", keyCost: 1 },
  boss_normal:  { clearMs: 2 * 3600 * 1000, failMs: 15 * 60 * 1000, keyType: "normal", keyCost: 1 },
  boss_hard:    { clearMs: 2 * 3600 * 1000, failMs: 15 * 60 * 1000, keyType: "normal", keyCost: 1 },
  boss_hell:    { clearMs: 4 * 3600 * 1000, failMs: 30 * 60 * 1000, keyType: "hell",   keyCost: 1 }
};

const DUNGEON_VARIANTS = {
  tower_normal: { id: "tower_normal", mode: "tower", diff: "normal", label: "📡 訊號塔防衛 · 普通", shortLabel: "防衛普", color: "#6366f1", waves: 3, mobsPerWave: 3, mobHp: 85, mobDmg: 10, rewardCoins: 110, rewardPts: 4, keyDropChance: 0.35, hellKeyChance: 0 },
  tower_hard:   { id: "tower_hard", mode: "tower", diff: "hard", label: "📡 訊號塔防衛 · 困難", shortLabel: "防衛困", color: "#c084fc", waves: 4, mobsPerWave: 4, mobHp: 130, mobDmg: 15, rewardCoins: 180, rewardPts: 7, keyDropChance: 0.50, hellKeyChance: 0.08 },
  boss_normal:  { id: "boss_normal", mode: "boss", diff: "normal", label: "💀 據點攻堅 · 普通", shortLabel: "攻堅普", color: "#ec4899", waves: 1, mobsPerWave: 2, mobHp: 110, mobDmg: 12, bossHp: 460, bossDmg: 18, rewardCoins: 160, rewardPts: 6, keyDropChance: 0.45, hellKeyChance: 0.05 },
  boss_hard:    { id: "boss_hard", mode: "boss", diff: "hard", label: "💀 據點攻堅 · 困難", shortLabel: "攻堅困", color: "#f97316", waves: 1, mobsPerWave: 3, mobHp: 155, mobDmg: 16, bossHp: 780, bossDmg: 24, rewardCoins: 260, rewardPts: 10, keyDropChance: 0.60, hellKeyChance: 0.15 },
  boss_hell:    { id: "boss_hell", mode: "boss", diff: "hell", label: "🔥 據點攻堅 · 地獄", shortLabel: "地獄", color: "#991b1b", waves: 1, mobsPerWave: 4, mobHp: 210, mobDmg: 22, bossHp: 1350, bossDmg: 32, rewardCoins: 420, rewardPts: 16, keyDropChance: 0.75, hellKeyChance: 0.35 }
};
const VARIANT_KEYS = Object.keys(DUNGEON_VARIANTS);

const WEAPONS = [
  { id: "pistol",  name: "手槍",   icon: "🔫", range: 100, dmg: 22, fireMs: 240, mag: 15, reloadMs: 950,  scopes: [1],    auto: false, shieldOk: true,  spread: 0.015, pellets: 1 },
  { id: "smg",     name: "衝鋒槍", icon: "🧨", range: 200, dmg: 15, fireMs: 105, mag: 32, reloadMs: 1250, scopes: [1],    auto: true,  shieldOk: false, spread: 0.032, pellets: 1 },
  { id: "rifle",   name: "步槍",   icon: "🎯", range: 400, dmg: 28, fireMs: 150, mag: 24, reloadMs: 1450, scopes: [1, 2], auto: true,  shieldOk: false, spread: 0.018, pellets: 1 },
  { id: "lmg",     name: "輕機槍", icon: "💥", range: 300, dmg: 20, fireMs: 125, mag: 50, reloadMs: 2100, scopes: [1],    auto: true,  shieldOk: false, spread: 0.036, pellets: 1 },
  { id: "sniper",  name: "狙擊槍", icon: "🔭", range: 800, dmg: 85, fireMs: 720, mag: 6,  reloadMs: 1850, scopes: [4, 8], auto: false, shieldOk: false, spread: 0.004, pellets: 1 }
];

const COIN_SHOP_ITEMS = [
  { id: "armor_plate", name: "抗彈板", icon: "🦺", price: 60, desc: "立刻 +35 護盾緩衝（冷卻 8 秒）" },
  { id: "med_syringe", name: "恢復針劑", icon: "💉", price: 70, desc: "立刻 +45 HP（冷卻 8 秒）" },
  { id: "stim_a", name: "腎上腺素 A", icon: "🅰️", price: 90, desc: "30s 鎖定框放大 1.35x（冷卻 15s，同時限 1 種）" },
  { id: "stim_b", name: "腎上腺素 B", icon: "🅱️", price: 90, desc: "30s 換彈加速 40%（冷卻 15s，同時限 1 種）" },
  { id: "stim_c", name: "腎上腺素 C", icon: "🅾️", price: 90, desc: "30s 射擊散布縮小 45%（冷卻 15s，同時限 1 種）" },
  { id: "dg_key", name: "副本鑰匙", icon: "🔑", price: 120, desc: "跳過 2 小時副本冷卻（同隊 80m 內免扣）" },
  { id: "hell_key", name: "地獄鑰匙", icon: "🗝️", price: 220, desc: "跳過地獄副本冷卻（同隊 80m 內免扣）" }
];

const AD_CARDS = [
  { tag: "五色副本輪替", title: "🌲 每 6 小時刷新據點", desc: "00:00、06:00、12:00、18:00 輪替訊號塔防衛與據點攻堅，同隊 80m 內可免鑰匙加入共鬥。" },
  { tag: "小隊戰術協作", title: "👥 隊友免傷與平分遊戲幣", desc: "同小隊最多 6 人，槍枝與火箭對隊友完全免傷，擊殺真人 +3 積分歸擊殺者、遊戲幣平均分配。" },
  { tag: "防爆盾與控場", title: "🛡️ 舉盾減傷與閃光斷招", desc: "持手槍長壓舉盾可擋正面傷害並減免 Boss 大招；閃光彈可致盲敵人與中斷蓄力。" }
];

const SOUND_STYLES = {
  tactical: { label: "寫實戰術", gain: 1.0, pitch: 1.0, noise: 1.0 },
  suppressed: { label: "消音特戰", gain: 0.55, pitch: 1.28, noise: 0.45 },
  heavy: { label: "重砲震撼", gain: 1.35, pitch: 0.78, noise: 1.35 }
};

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const getRotationSlot = (now = Date.now()) => Math.floor(now / ROTATION_INTERVAL_MS);
const getNextRotationMs = (now = Date.now()) => (getRotationSlot(now) + 1) * ROTATION_INTERVAL_MS - now;
const fmtDuration = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
};
const escapeHtml = (str) => String(str || "").replace(/[&<>"']/g, (m) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[m]));

function haversineM(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function bearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = (x) => (x * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
function angleDiffDeg(a, b) {
  let d = ((a - b + 540) % 360) - 180;
  return d;
}
function degToCardinal(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
}
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const state = {
  uid: null,
  isAnon: true,
  codename: "獵鷹-01",
  partyCode: "",
  partyPass: "",
  partyId: "",
  partyRoster: [],
  partyLeaveProtectUntil: 0,
  hp: 100,
  riotHp: RIOT_MAX_HP,
  riotBrokenAt: 0,
  riotHolding: false,
  shieldActive: false,
  smokeUntil: 0,
  flashUntil: 0,
  kills: 0,
  deaths: 0,
  pts: 0,
  coins: 120,
  rockets: 1,
  rocketDistM: 30,
  rocketArmed: false,
  revives: 0,
  flashes: 2,
  smokes: 2,
  dgKeys: 0,
  hellKeys: 0,
  supplies: { armor_plate: 1, med_syringe: 1, stim_a: 0, stim_b: 0, stim_c: 0 },
  supplyCd: { armor_plate: 0, med_syringe: 0, stim_a: 0, stim_b: 0, stim_c: 0 },
  activeStim: null,
  stimUntil: 0,
  dailySigninDate: "",
  dailyMedDate: "",
  dailyMedCount: 0,
  adDate: "",
  adUsedCount: 0,
  deadUntil: 0,
  respawnInvulnUntil: 0,
  unlocked: ["pistol", "smg", "rifle", "lmg", "sniper"],
  weaponId: "rifle",
  scopeIndex: 0,
  ammo: { pistol: 15, smg: 32, rifle: 24, lmg: 50, sniper: 6 },
  reloadingUntil: 0,
  lastShotAt: 0,
  firingHeld: false,
  floor: 1,
  lat: null,
  lng: null,
  acc: 999,
  heading: 0,
  pitch: 0,
  compassOffset: Number(localStorage.getItem("arhunt_compass_off") || 0),
  sensorSource: "--",
  soundStyle: localStorage.getItem("arhunt_sound_style") || "tactical",
  mockStatus: "checking",
  mockReason: "正在驗證裝置真實 GPS 訊號",
  gpsReady: false,
  firebaseReady: false,
  inGame: false,
  showTargets: false,
  showDgTest: false,
  dgTestVariant: "tower_normal",
  aiEnabled: false,
  aiModel: null,
  aiDetections: [],
  aiLastRun: 0,
  players: new Map(),
  pickups: [],
  airdrops: [],
  dungeonSites: [],
  dungeonCooldowns: {},
  activeDungeon: null,
  dgWipeDeadline: 0,
  dgWipePaused: false,
  dgWipeReason: "",
  selectedDungeonSite: null,
  mapOpen: false,
  mapFollow: true,
  mapStyle: "dark",
  mapMeasureA: null,
  mapMeasureB: null,
  rankCache: { ts: 0, items: [] },
  lastAlertAt: 0,
  adTimer: null,
  adRemaining: 0,
  adPaused: false,
  adCallback: null,
  tutorial: {
    active: false,
    step: 0, // 0:開火, 1:換彈, 2:舉盾, 3:閃光, 4:地圖
    highlightedEl: null
  },
  ac: {
    clockOffsetMs: 0,
    clockSynced: false,
    lastSample: null,
    speedKmh: 0,
    drivingLocked: false,
    flagged: false,
    flagReason: "正常",
    lastUploadAt: 0,
    lastUploadedLat: null,
    lastUploadedLng: null,
    lastUploadedHeading: null,
    lastUploadedHp: null,
    skippedUploads: 0,
    batchedHits: 0,
    gpsDropped: 0,
    pendingHits: []
  }
};

const targets = [
  { id: "t1", name: "靶機-A", dLat: 0.00011, dLng: 0.00004, floor: 1, hp: 60, maxHp: 60, shielded: false },
  { id: "t2", name: "盾靶-B", dLat: 0.00014, dLng: -0.00006, floor: 1, hp: 90, maxHp: 90, shielded: true }
];

let app, auth, db;
let tacMap = null, mapTileLayer = null, mapLayerGroup = null, mapMeasureLine = null;
let audioCtx = null;

function nowServerMs() {
  return Date.now() + state.ac.clockOffsetMs;
}
async function syncServerClock() {
  if (!db) return;
  try {
    const t0 = Date.now();
    const ref = doc(db, "meta", "clock");
    await setDoc(ref, { ping: t0, updatedAt: serverTimestamp() }, { merge: true });
    const snap = await getDoc(ref);
    const t1 = Date.now();
    const srvTs = snap.data()?.updatedAt?.toMillis?.();
    if (srvTs) {
      state.ac.clockOffsetMs = Math.round(srvTs - (t0 + t1) / 2);
      state.ac.clockSynced = true;
    }
  } catch (_) {}
}

function toast(msg, ms = 2200) {
  const box = $("toast-box");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  box.appendChild(el);
  if (box.children.length > 3) box.removeChild(box.firstChild);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, ms);
}

function getAudioCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playGunSound(weaponId, styleKey = state.soundStyle) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const st = SOUND_STYLES[styleKey] || SOUND_STYLES.tactical;
  const now = ctx.currentTime;
  const dur = weaponId === "sniper" ? 0.26 : weaponId === "lmg" ? 0.14 : 0.11;
  const bufSize = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < bufSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufSize * 0.28));
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buf;

  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  const baseFreq = weaponId === "sniper" ? 620 : weaponId === "lmg" ? 840 : weaponId === "pistol" ? 1350 : 1080;
  filter.frequency.setValueAtTime(baseFreq * st.pitch, now);
  filter.Q.value = weaponId === "sniper" ? 1.4 : 0.9;

  const gain = ctx.createGain();
  const peak = clamp(0.28 * st.gain * st.noise, 0.05, 0.55);
  gain.gain.setValueAtTime(peak, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

  noise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  noise.start(now);
}

function playHitSound(kill = false) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = kill ? "triangle" : "sine";
  osc.frequency.setValueAtTime(kill ? 880 : 540, now);
  osc.frequency.exponentialRampToValueAtTime(kill ? 1320 : 260, now + (kill ? 0.16 : 0.07));
  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + (kill ? 0.17 : 0.08));
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + (kill ? 0.18 : 0.09));
}

function currentWeapon() {
  return WEAPONS.find((w) => w.id === state.weaponId) || WEAPONS[2];
}
function currentScope() {
  const w = currentWeapon();
  return w.scopes[state.scopeIndex % w.scopes.length] || 1;
}
function isStimActive(type) {
  return state.activeStim === type && Date.now() < state.stimUntil;
}
function getPartyId(code, pass) {
  const c = (code || "").trim().toUpperCase();
  const p = (pass || "").trim();
  if (!c || !p) return "";
  return `party_${c}__${p}`;
}
function isPartyLeaveProtected() {
  return Date.now() < state.partyLeaveProtectUntil;
}

/* ================= 新手互動教學模組 ================= */
const TUTORIAL_STEPS = [
  {
    title: "🎯 步驟 1/5：對準測試標靶並開火",
    desc: "已為你開啟室內測試標靶！轉動手機讓準心對準前方標靶，按下右下角 <b>FIRE</b> 射擊命中。",
    targetId: "btn-fire"
  },
  {
    title: "🔄 步驟 2/5：熟悉戰術換彈",
    desc: "很好！現在點擊右下角的 <b>🔄 換彈</b> 按鈕，補充彈匣並留意換彈節奏。",
    targetId: "btn-reload"
  },
  {
    title: "🛡️ 步驟 3/5：切換手槍並長壓舉盾",
    desc: "防爆盾僅限手槍使用！請點選上方武器列的 <b>手槍</b>，再長壓左下角 <b>🛡️ 長壓舉盾</b> 體驗護盾。",
    targetId: "btn-riot"
  },
  {
    title: "⚡ 步驟 4/5：投擲一枚閃光彈",
    desc: "點擊下方中央的 <b>⚡ 閃光</b> 投出閃光彈（教學期間會自動補回 1 顆，不消耗你的庫存）。",
    targetId: "btn-flash"
  },
  {
    title: "🗺️ 步驟 5/5：查看戰術地圖與副本",
    desc: "最後點擊左上角 <b>雷達</b> 或右上角 <b>🗺️ 地圖</b> 展開戰術地圖，查看周邊公園副本即可領取 <b>+50 幣</b> 獎勵！",
    targetId: "btn-map"
  }
];

function clearTutorialHighlight() {
  if (state.tutorial.highlightedEl) {
    state.tutorial.highlightedEl.classList.remove("tut-highlight");
    state.tutorial.highlightedEl = null;
  }
}

function applyTutorialStepUI() {
  const box = $("tut-box");
  clearTutorialHighlight();
  if (!state.tutorial.active || !state.inGame) {
    box?.classList.add("hidden");
    return;
  }
  const idx = clamp(state.tutorial.step, 0, TUTORIAL_STEPS.length - 1);
  const stepObj = TUTORIAL_STEPS[idx];
  box?.classList.remove("hidden");
  if ($("tut-step-badge")) $("tut-step-badge").textContent = `🎓 新手訓練 ${idx + 1} / ${TUTORIAL_STEPS.length}`;
  if ($("tut-title")) $("tut-title").textContent = stepObj.title;
  if ($("tut-desc")) $("tut-desc").innerHTML = stepObj.desc;
  if ($("tut-progress-fill")) $("tut-progress-fill").style.width = `${((idx + 1) / TUTORIAL_STEPS.length) * 100}%`;

  const targetEl = stepObj.targetId ? $(stepObj.targetId) : null;
  if (targetEl) {
    targetEl.classList.add("tut-highlight");
    state.tutorial.highlightedEl = targetEl;
  }
}

function startTutorial(force = false) {
  if (!force && localStorage.getItem(TUT_STORAGE_KEY) === "1") return;
  state.tutorial.active = true;
  state.tutorial.step = 0;
  if (!state.showTargets) {
    state.showTargets = true;
    if ($("chk-targets")) $("chk-targets").checked = true;
    targets.forEach((t) => { t.hp = t.maxHp; });
  }
  toast("🎓 新手互動教學已啟動，跟著黃框提示完成 5 步即可領 +50 幣！");
  applyTutorialStepUI();
}

function finishTutorial(completed = true) {
  state.tutorial.active = false;
  clearTutorialHighlight();
  $("tut-box")?.classList.add("hidden");
  localStorage.setItem(TUT_STORAGE_KEY, "1");
  if (completed) {
    state.coins += 50;
    toast("🎉 新手訓練完成！獲得 +50 遊戲幣獎勵！", 3200);
    savePlayerProfile(true);
    updateHud();
  } else {
    toast("已略過新手教學（隨時可在「設定」重播）");
  }
}

function advanceTutorialIf(expectedStep) {
  if (!state.tutorial.active || state.tutorial.step !== expectedStep) return;
  if (expectedStep >= TUTORIAL_STEPS.length - 1) {
    finishTutorial(true);
  } else {
    state.tutorial.step += 1;
    applyTutorialStepUI();
  }
}

/* ================= 反作弊與節流模組 ================= */
function updateAntiCheatSample(lat, lng, acc, tsMs) {
  if (typeof acc === "number" && acc > AC_MAX_ACCURACY_M) {
    state.ac.gpsDropped += 1;
    return false;
  }
  const prev = state.ac.lastSample;
  if (prev) {
    const dtSec = Math.max(0.25, (tsMs - prev.ts) / 1000);
    const distM = haversineM(prev.lat, prev.lng, lat, lng);
    const speedKmh = (distM / dtSec) * 3.6;
    state.ac.speedKmh = Math.round(speedKmh * 10) / 10;

    if (distM >= AC_MIN_TELEPORT_DIST_M && speedKmh >= AC_TELEPORT_SPEED_KMH) {
      state.ac.flagged = true;
      state.ac.flagReason = `瞬移/速度異常 (${state.ac.speedKmh} km/h)`;
      toast(`🛡️ 偵測到異常位移 (${state.ac.speedKmh} km/h)，已啟動保護`, 3000);
    }
    state.ac.drivingLocked = speedKmh >= AC_MAX_SPEED_KMH;
    if (state.ac.drivingLocked) {
      state.firingHeld = false;
      state.rocketArmed = false;
      if (state.riotHolding) stopRiotHold();
    }
  }
  state.ac.lastSample = { lat, lng, ts: tsMs };
  return true;
}

function shouldUploadPlayerState(force = false) {
  const now = Date.now();
  const elapsed = now - state.ac.lastUploadAt;
  if (force) return elapsed >= 350;
  if (elapsed < AC_STATE_MIN_INTERVAL_MS) {
    state.ac.skippedUploads += 1;
    return false;
  }
  if (elapsed >= AC_STATE_MAX_INTERVAL_MS) return true;

  const movedM = (state.ac.lastUploadedLat == null || state.lat == null)
    ? 999
    : haversineM(state.ac.lastUploadedLat, state.ac.lastUploadedLng, state.lat, state.lng);
  const dHead = state.ac.lastUploadedHeading == null
    ? 999
    : Math.abs(angleDiffDeg(state.heading, state.ac.lastUploadedHeading));
  const hpChanged = state.ac.lastUploadedHp !== state.hp;

  if (movedM >= AC_STATE_MIN_MOVE_M || dHead >= AC_STATE_MIN_HEADING_DEG || hpChanged) {
    return true;
  }
  state.ac.skippedUploads += 1;
  return false;
}

function queueBatchedHit(targetUid, dmg, weaponId) {
  if (!db || !state.uid || !targetUid || targetUid === state.uid) return;
  if (state.activeDungeon) return;
  const targetPlayer = state.players.get(targetUid);
  if (targetPlayer && state.partyId && targetPlayer.partyId && state.partyId === targetPlayer.partyId) {
    return;
  }
  state.ac.pendingHits.push({ targetUid, dmg: clamp(Math.round(dmg), 1, 150), weaponId, ts: nowServerMs() });
  if (state.ac.pendingHits.length >= AC_HIT_BATCH_MAX) {
    flushBatchedHits();
  } else if (!state.ac.batchTimer) {
    state.ac.batchTimer = setTimeout(flushBatchedHits, AC_HIT_BATCH_WINDOW_MS);
  }
}

async function flushBatchedHits() {
  if (state.ac.batchTimer) {
    clearTimeout(state.ac.batchTimer);
    state.ac.batchTimer = null;
  }
  const batch = state.ac.pendingHits.splice(0, state.ac.pendingHits.length);
  if (!batch.length || !db || !state.uid) return;
  if (batch.length > 1) state.ac.batchedHits += batch.length - 1;

  const byTarget = new Map();
  for (const h of batch) {
    const cur = byTarget.get(h.targetUid) || { dmg: 0, count: 0, weaponId: h.weaponId };
    cur.dmg += h.dmg;
    cur.count += 1;
    byTarget.set(h.targetUid, cur);
  }

  for (const [targetUid, info] of byTarget.entries()) {
    try {
      const ref = doc(db, "players", targetUid);
      const snap = await getDoc(ref);
      if (!snap.exists()) continue;
      const pdata = snap.data();
      if ((pdata.hp ?? 100) <= 0) continue;
      if (pdata.invulnUntil && Date.now() < pdata.invulnUntil) continue;
      const nextHp = Math.max(0, (pdata.hp ?? 100) - info.dmg);
      await updateDoc(ref, {
        hp: nextHp,
        lastHitByUid: state.uid,
        lastHitByName: state.codename,
        lastHitByPartyId: state.partyId || "",
        lastHitAt: serverTimestamp()
      });
    } catch (_) {}
  }
}

/* ================= 反假造定位與相機/羅盤 ================= */
function evaluateLocationSecurity(pos) {
  const { latitude, longitude, accuracy, altitudeAccuracy, speed } = pos.coords;
  if (typeof accuracy === "number" && accuracy <= 0.5) {
    return { status: "blocked", title: "🚫 偵測到異常精準定位 (≤0.5m)", sub: "疑似模擬定位軟體，已阻擋部署" };
  }
  if (accuracy === null || typeof accuracy !== "number" || accuracy > 2500) {
    return { status: "blocked", title: "⚠️ 無法取得有效 GPS 精準度", sub: "請開啟定位權限並確認戶外/窗邊訊號" };
  }
  if (typeof altitudeAccuracy === "number" && altitudeAccuracy === 0 && typeof speed === "number" && speed === 0 && accuracy < 3) {
    return { status: "blocked", title: "🚫 定位感測器特徵異常", sub: "偵測到疑似假造 GPS 訊號，請關閉模擬定位" };
  }
  if (accuracy > 120) {
    return { status: "safe", title: `🛡️ 定位安全（誤差約 ${Math.round(accuracy)}m · 室內/遮蔽提示）`, sub: "已通過反假造檢測，可部署（建議至空曠處提升精度）" };
  }
  return { status: "safe", title: `🛡️ 真實 GPS 已鎖定（誤差 ${Math.round(accuracy)}m）`, sub: `${latitude.toFixed(5)}, ${longitude.toFixed(5)} · 可安全部署` };
}

function renderMockBox() {
  const box = $("mock-box");
  const title = $("mock-title");
  const sub = $("mock-sub");
  if (!box || !title || !sub) return;
  box.classList.remove("checking", "safe", "blocked");
  box.classList.add(state.mockStatus);
  title.textContent = state.mockTitle || (state.mockStatus === "safe" ? "🛡️ 真實 GPS 已鎖定" : "🛡️ 反假造定位檢測");
  sub.textContent = state.mockReason || "";
  refreshLoginButtons();
}

function refreshLoginButtons() {
  const canEnter = state.mockStatus === "safe" && state.gpsReady;
  if ($("btn-guest-login")) $("btn-guest-login").disabled = !canEnter;
  if ($("btn-google-login")) $("btn-google-login").disabled = !canEnter;
  if (!canEnter && $("boot-error-box")) {
    const reasons = [];
    if (state.mockStatus === "blocked") reasons.push(`• ${state.mockTitle}：${state.mockReason}`);
    else if (!state.gpsReady) reasons.push("• 正在等待裝置 GPS 定位回傳（若逾時請點「重新檢測」並確認瀏覽器定位權限）");
    if (reasons.length) {
      $("boot-error-box").textContent = reasons.join("\n");
      $("boot-error-box").classList.remove("hidden");
    } else {
      $("boot-error-box").classList.add("hidden");
    }
  } else if ($("boot-error-box")) {
    $("boot-error-box").classList.add("hidden");
  }
}

let gpsWatchId = null;
function startGpsWatch() {
  if (!navigator.geolocation) {
    state.mockStatus = "blocked";
    state.mockTitle = "🚫 裝置不支援定位";
    state.mockReason = "此瀏覽器未提供 Geolocation API";
    renderMockBox();
    return;
  }
  if (gpsWatchId !== null) navigator.geolocation.clearWatch(gpsWatchId);
  state.mockStatus = "checking";
  state.mockTitle = "🛡️ 反假造定位檢測：偵測中…";
  state.mockReason = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";
  renderMockBox();

  const fallbackTimer = setTimeout(() => {
    if (!state.gpsReady && state.mockStatus === "checking") {
      state.mockReason = "GPS 訊號較弱，持續搜尋衛星中…（請確認已允許定位權限）";
      renderMockBox();
    }
  }, 4000);

  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      clearTimeout(fallbackTimer);
      const sec = evaluateLocationSecurity(pos);
      state.mockStatus = sec.status;
      state.mockTitle = sec.title;
      state.mockReason = sec.sub;
      if (sec.status === "safe") {
        const valid = updateAntiCheatSample(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy, pos.timestamp || Date.now());
        if (valid) {
          state.lat = pos.coords.latitude;
          state.lng = pos.coords.longitude;
          state.acc = pos.coords.accuracy || 15;
          state.gpsReady = true;
          if (!state.dungeonSites.length) scanNearbyParks(true);
          if (state.inGame) uploadPlayerState(false);
        }
      } else {
        state.gpsReady = false;
      }
      renderMockBox();
      updateHud();
    },
    (err) => {
      clearTimeout(fallbackTimer);
      state.gpsReady = false;
      if (err.code === 1) {
        state.mockStatus = "blocked";
        state.mockTitle = "🚫 定位權限已被拒絕";
        state.mockReason = "請至瀏覽器網站設定開啟「位置」權限後點重新檢測";
      } else {
        state.mockStatus = "checking";
        state.mockTitle = "📡 搜尋 GPS 訊號中…";
        state.mockReason = `定位暫時無法取得 (${err.message || "逾時"})，請移至窗邊或戶外`;
      }
      renderMockBox();
    },
    { enableHighAccuracy: true, maximumAge: 1500, timeout: 10000 }
  );
}

function handleOrientationEvent(e) {
  let heading = null;
  if (typeof e.webkitCompassHeading === "number" && !Number.isNaN(e.webkitCompassHeading)) {
    heading = e.webkitCompassHeading;
    state.sensorSource = "iOS Compass";
  } else if (e.absolute && typeof e.alpha === "number") {
    heading = (360 - e.alpha) % 360;
    state.sensorSource = "Android Absolute";
  } else if (typeof e.alpha === "number") {
    heading = (360 - e.alpha) % 360;
    state.sensorSource = "DeviceOrientation Alpha";
  }
  if (heading !== null) {
    state.heading = ((heading + state.compassOffset) % 360 + 360) % 360;
  }
  if (typeof e.beta === "number") {
    state.pitch = clamp(e.beta - 75, -45, 45);
  }
}

async function initSensorsAndCamera() {
  if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
    try {
      const res = await DeviceOrientationEvent.requestPermission();
      if (res === "granted") {
        window.addEventListener("deviceorientation", handleOrientationEvent, true);
      }
    } catch (_) {}
  } else {
    window.addEventListener("deviceorientationabsolute", handleOrientationEvent, true);
    window.addEventListener("deviceorientation", handleOrientationEvent, true);
  }

  try {
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false
      });
      const vid = $("cam-video");
      if (vid) {
        vid.srcObject = stream;
        await vid.play().catch(() => {});
      }
    }
  } catch (_) {
    toast("📷 未啟用相機，已切換為戰術 AR 模擬視野");
  }
}

/* ================= 五色公園副本與空投系統 ================= */
function getSiteVariant(siteId, slot = getRotationSlot()) {
  const h = hashSeed(`${siteId}__${slot}`);
  return VARIANT_KEYS[h % VARIANT_KEYS.length];
}

function getDungeonCdRemaining(siteId, variantKey) {
  const rec = state.dungeonCooldowns[siteId];
  if (!rec) return 0;
  const cfg = DUNGEON_COOLDOWNS[variantKey] || DUNGEON_COOLDOWNS.tower_normal;
  const cdMs = rec.lastResult === "fail" ? cfg.failMs : cfg.clearMs;
  const endTs = (rec.at || 0) + cdMs;
  return Math.max(0, endTs - Date.now());
}

function buildFallbackParks(lat, lng) {
  const offsets = [
    { name: "中央戰術公園", dLat: 0.0012, dLng: 0.0009 },
    { name: "東區信號綠地", dLat: -0.0011, dLng: 0.0014 },
    { name: "南岸共鬥廣場", dLat: -0.0015, dLng: -0.0010 },
    { name: "北側前哨園區", dLat: 0.0016, dLng: -0.0012 }
  ];
  const slot = getRotationSlot();
  return offsets.map((o, idx) => {
    const id = `park_fb_${idx}_${Math.round(lat * 100)}_${Math.round(lng * 100)}`;
    const sLat = lat + o.dLat;
    const sLng = lng + o.dLng;
    return {
      id,
      name: o.name,
      lat: sLat,
      lng: sLng,
      variantKey: getSiteVariant(id, slot),
      distM: Math.round(haversineM(lat, lng, sLat, sLng))
    };
  });
}

async function scanNearbyParks(silent = false) {
  if (state.lat == null || state.lng == null) return;
  const lat = state.lat;
  const lng = state.lng;
  const slot = getRotationSlot();

  try {
    const q = `[out:json][timeout:6];(node["leisure"="park"](around:1500,${lat},${lng});way["leisure"="park"](around:1500,${lat},${lng}););out center 12;`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5500);
    const resp = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      body: q,
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!resp.ok) throw new Error("Overpass HTTP " + resp.status);
    const data = await resp.json();
    const els = Array.isArray(data.elements) ? data.elements : [];
    const parsed = [];
    els.forEach((el, i) => {
      const pLat = el.lat ?? el.center?.lat;
      const pLng = el.lon ?? el.center?.lon;
      if (typeof pLat !== "number" || typeof pLng !== "number") return;
      const id = `osm_${el.type}_${el.id}`;
      const name = el.tags?.name || `周邊公園 #${i + 1}`;
      parsed.push({
        id,
        name,
        lat: pLat,
        lng: pLng,
        variantKey: getSiteVariant(id, slot),
        distM: Math.round(haversineM(lat, lng, pLat, pLng))
      });
    });
    parsed.sort((a, b) => a.distM - b.distM);
    state.dungeonSites = parsed.length ? parsed.slice(0, 8) : buildFallbackParks(lat, lng);
    if (!silent) toast(`🌲 已掃描 ${state.dungeonSites.length} 座公園副本據點`);
  } catch (_) {
    state.dungeonSites = buildFallbackParks(lat, lng);
    if (!silent) toast("🌲 已載入周邊戰術公園據點");
  }
  spawnAirdropsAroundPlayer();
  updateHud();
}

function spawnAirdropsAroundPlayer() {
  if (state.lat == null || state.lng == null) return;
  if (state.airdrops.length >= 2) return;
  const slot = getRotationSlot();
  const idx = state.airdrops.length;
  const angle = ((hashSeed(`${slot}_${idx}`) % 360) * Math.PI) / 180;
  const dist = 35 + (hashSeed(`dist_${slot}_${idx}`) % 65);
  const dLat = (dist * Math.cos(angle)) / 111320;
  const dLng = (dist * Math.sin(angle)) / (111320 * Math.cos((state.lat * Math.PI) / 180));
  state.airdrops.push({
    id: `drop_${slot}_${idx}`,
    lat: state.lat + dLat,
    lng: state.lng + dLng,
    opened: false
  });
}

function getActiveSitesList() {
  const list = [...state.dungeonSites];
  if (state.showDgTest && state.lat != null && state.lng != null) {
    const dLat = 15 / 111320;
    list.unshift({
      id: "dg_test_indoor",
      name: "🧪 室內測試據點（眼前 15m）",
      lat: state.lat + dLat,
      lng: state.lng,
      variantKey: state.dgTestVariant,
      distM: 15,
      isTest: true
    });
  }
  return list.map((s) => ({
    ...s,
    distM: state.lat != null ? Math.round(haversineM(state.lat, state.lng, s.lat, s.lng)) : (s.distM || 999)
  }));
}

function openDungeonModal(site) {
  state.selectedDungeonSite = site;
  const v = DUNGEON_VARIANTS[site.variantKey] || DUNGEON_VARIANTS.tower_normal;
  const cdMs = getDungeonCdRemaining(site.id, site.variantKey);
  const cdCfg = DUNGEON_COOLDOWNS[site.variantKey] || DUNGEON_COOLDOWNS.tower_normal;

  $("dg-modal-title").textContent = site.name;
  $("dg-variant-badge").textContent = v.label;
  $("dg-variant-badge").style.background = `${v.color}44`;
  $("dg-rotation-info").textContent = `下次輪替 ${fmtDuration(getNextRotationMs())}`;
  $("dg-site-name").textContent = site.name;
  $("dg-site-meta").textContent = `距離約 ${site.distM}m · ${v.mode === "tower" ? `${v.waves} 波訊號塔防衛` : "據點首領攻堅"}`;

  const statusEl = $("dg-site-status");
  if (cdMs > 0) {
    statusEl.textContent = `冷卻中：剩餘 ${fmtDuration(cdMs)}`;
    statusEl.classList.add("cd");
  } else {
    statusEl.textContent = "狀態：可立即挑戰";
    statusEl.classList.remove("cd");
  }

  $("dg-reward-box").innerHTML =
    `🎁 <b>通關獎勵：</b>🪙 +${v.rewardCoins} 遊戲幣 · 🏆 +${v.rewardPts} 積分 · 機率掉落 ${cdCfg.keyType === "hell" ? "🗝️ 地獄鑰匙" : "🔑 副本鑰匙"}`;

  const ownedKeys = cdCfg.keyType === "hell" ? state.hellKeys : state.dgKeys;
  $("dg-key-row").classList.remove("hidden");
  $("dg-key-label").innerHTML = `${cdCfg.keyType === "hell" ? "🗝️ 持有地獄鑰匙" : "🔑 持有副本鑰匙"}：<b>${ownedKeys}</b> 把`;
  $("dg-key-hint").textContent = cdCfg.keyType === "hell" ? "可跳過地獄冷卻" : "可跳過 2h 冷卻";

  const allyInRange = state.partyRoster.some((m) =>
    m.uid !== state.uid && m.lat != null && m.lng != null && state.lat != null &&
    haversineM(state.lat, state.lng, m.lat, m.lng) <= PARTY_JOIN_RADIUS_M
  );
  $("btn-dg-join").classList.toggle("hidden", !allyInRange);
  $("btn-dg-start").disabled = cdMs > 0;
  $("btn-dg-start-key").classList.toggle("hidden", !(cdMs > 0 && ownedKeys > 0));

  openModal("modal-dungeon");
}

function startDungeon(site, useKey = false) {
  if (!site) return;
  const v = DUNGEON_VARIANTS[site.variantKey] || DUNGEON_VARIANTS.tower_normal;
  const cdCfg = DUNGEON_COOLDOWNS[site.variantKey] || DUNGEON_COOLDOWNS.tower_normal;

  if (useKey) {
    if (cdCfg.keyType === "hell") {
      if (state.hellKeys <= 0) return toast("沒有地獄鑰匙");
      state.hellKeys -= 1;
    } else {
      if (state.dgKeys <= 0) return toast("沒有副本鑰匙");
      state.dgKeys -= 1;
    }
    toast(cdCfg.keyType === "hell" ? "🗝️ 已消耗 1 把地獄鑰匙跳過冷卻！" : "🔑 已消耗 1 把副本鑰匙跳過冷卻！");
  } else if (getDungeonCdRemaining(site.id, site.variantKey) > 0) {
    return toast("此據點仍在冷卻中");
  }

  closeAllModals();
  state.mapOpen = false;
  $("map-overlay")?.classList.add("hidden");

  const partyCount = Math.max(1, state.partyRoster.length || 1);
  const hpScale = 1 + (partyCount - 1) * 0.35;
  const mobs = [];

  for (let i = 0; i < v.mobsPerWave; i++) {
    const yawOffset = (i - (v.mobsPerWave - 1) / 2) * 24;
    mobs.push({
      id: `mob_1_${i}`,
      name: v.mode === "tower" ? `干擾機-${i + 1}` : `守衛-${i + 1}`,
      isBoss: false,
      hp: Math.round(v.mobHp * hpScale),
      maxHp: Math.round(v.mobHp * hpScale),
      dmg: v.mobDmg,
      yawOffset,
      distM: 18 + i * 5
    });
  }
  if (v.mode === "boss" && v.bossHp) {
    mobs.push({
      id: "boss_main",
      name: v.diff === "hell" ? "🔥 地獄煉獄首領" : "💀 據點指揮官",
      isBoss: true,
      hp: Math.round(v.bossHp * hpScale),
      maxHp: Math.round(v.bossHp * hpScale),
      dmg: v.bossDmg,
      yawOffset: 0,
      distM: 24,
      chargingUntil: 0
    });
  }

  state.activeDungeon = {
    siteId: site.id,
    siteName: site.name,
    variantKey: site.variantKey,
    wave: 1,
    maxWaves: v.waves,
    mobs,
    lastAttackAt: Date.now(),
    nextBossChargeAt: Date.now() + 9000
  };
  toast(`⚔️ 進入 ${site.name}（${v.label}）！`);
  updateHud();
}

function exitDungeon(result = "abort") {
  const dg = state.activeDungeon;
  state.activeDungeon = null;
  state.dgWipeDeadline = 0;
  $("dg-wipe-overlay")?.classList.add("hidden");
  $("dg-spectate-bar")?.classList.add("hidden");
  $("boss-warn-banner")?.classList.add("hidden");
  if (dg && (result === "clear" || result === "fail")) {
    state.dungeonCooldowns[dg.siteId] = { at: Date.now(), lastResult: result };
  }
  updateHud();
}

function completeDungeonClear() {
  const dg = state.activeDungeon;
  if (!dg) return;
  const v = DUNGEON_VARIANTS[dg.variantKey] || DUNGEON_VARIANTS.tower_normal;
  const cdCfg = DUNGEON_COOLDOWNS[dg.variantKey] || DUNGEON_COOLDOWNS.tower_normal;
  let dropMsg = "";
  if (Math.random() < v.keyDropChance) {
    if (cdCfg.keyType === "hell" || Math.random() < v.hellKeyChance) {
      state.hellKeys += 1;
      dropMsg += " · 獲得 🗝️ 地獄鑰匙 x1";
    } else {
      state.dgKeys += 1;
      dropMsg += " · 獲得 🔑 副本鑰匙 x1";
    }
  }
  state.coins += v.rewardCoins;
  state.pts += v.rewardPts;
  toast(`🏆 副本通關！+${v.rewardCoins} 幣 · +${v.rewardPts} 積分${dropMsg}`, 3800);
  playHitSound(true);
  exitDungeon("clear");
  savePlayerProfile(true);
}

function stepDungeonCombat() {
  const dg = state.activeDungeon;
  if (!dg || !state.inGame) return;
  const v = DUNGEON_VARIANTS[dg.variantKey] || DUNGEON_VARIANTS.tower_normal;
  const now = Date.now();

  if (dg.mobs.length === 0) {
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      for (let i = 0; i < v.mobsPerWave; i++) {
        dg.mobs.push({
          id: `mob_${dg.wave}_${i}`,
          name: `干擾機 W${dg.wave}-${i + 1}`,
          isBoss: false,
          hp: v.mobHp,
          maxHp: v.mobHp,
          dmg: v.mobDmg,
          yawOffset: (i - (v.mobsPerWave - 1) / 2) * 26,
          distM: 18 + i * 4
        });
      }
      toast(`📡 第 ${dg.wave}/${dg.maxWaves} 波敵襲！`);
    } else {
      completeDungeonClear();
      return;
    }
  }

  const boss = dg.mobs.find((m) => m.isBoss);
  if (boss) {
    if (!boss.chargingUntil && now >= dg.nextBossChargeAt) {
      boss.chargingUntil = now + 2600;
      dg.nextBossChargeAt = now + 11000;
      $("boss-warn-banner")?.classList.remove("hidden");
    }
    if (boss.chargingUntil && now >= boss.chargingUntil) {
      boss.chargingUntil = 0;
      $("boss-warn-banner")?.classList.add("hidden");
      if (state.hp > 0 && now >= state.respawnInvulnUntil) {
        const rawDmg = Math.round(boss.dmg * 1.6);
        const finalDmg = state.riotHolding ? Math.round(rawDmg * 0.2) : rawDmg;
        applyPlayerDamage(finalDmg, boss.name, true);
      }
    }
  }

  if (now - dg.lastAttackAt >= 2600) {
    dg.lastAttackAt = now;
    if (state.hp > 0 && now >= state.respawnInvulnUntil) {
      const mobDmg = dg.mobs.reduce((acc, m) => acc + (m.isBoss ? 0 : Math.ceil(m.dmg * 0.35)), 0);
      if (mobDmg > 0) {
        const dmg = state.riotHolding ? Math.max(1, Math.round(mobDmg * 0.25)) : mobDmg;
        applyPlayerDamage(dmg, dg.siteName, true);
      }
    }
  }
}

/* ================= 傷害、復活與全螢幕廣告層 ================= */
function applyPlayerDamage(dmg, sourceLabel = "敵方", inDungeon = false) {
  if (state.hp <= 0) return;
  if (Date.now() < state.respawnInvulnUntil) return;
  if (state.shieldActive && !inDungeon) {
    toast("🛡️ 保護裝置已抵擋傷害");
    return;
  }

  let rem = Math.max(1, Math.round(dmg));
  if (state.riotHolding && state.riotHp > 0) {
    const absorbed = Math.min(state.riotHp, Math.round(rem * 0.75));
    state.riotHp -= absorbed;
    rem = Math.max(1, rem - absorbed);
    if (state.riotHp <= 0) {
      state.riotHp = 0;
      state.riotBrokenAt = Date.now();
      stopRiotHold();
      toast("🛡️ 防爆盾已破甲，2 分鐘後自動修復");
    }
  }

  state.hp = Math.max(0, state.hp - rem);
  const hurtEl = $("hurt-overlay");
  if (hurtEl) {
    hurtEl.style.opacity = "0.85";
    setTimeout(() => { hurtEl.style.opacity = "0"; }, 180);
  }
  if (navigator.vibrate) navigator.vibrate(60);

  if (state.hp <= 0) {
    state.deaths += 1;
    state.firingHeld = false;
    stopRiotHold();
    if (inDungeon && state.activeDungeon) {
      triggerDungeonWipeRescue();
    } else {
      state.deadUntil = Date.now() + REVIVE_COOLDOWN_MS;
      toast(`💀 你被 ${sourceLabel} 擊倒`);
    }
    savePlayerProfile(true);
  }
  updateHud();
}

function triggerDungeonWipeRescue() {
  if (!state.activeDungeon || state.dgWipeDeadline > 0) return;
  state.dgWipeDeadline = Date.now() + 5000;
  state.dgWipePaused = false;
  state.dgWipeReason = "全隊覆滅";
  $("dg-wipe-overlay")?.classList.remove("hidden");
  updateHud();
}

function revivePlayerNow(fromAd = false) {
  state.hp = fromAd ? 50 : 100;
  state.riotHp = fromAd ? Math.max(state.riotHp, 100) : RIOT_MAX_HP;
  state.deadUntil = 0;
  state.dgWipeDeadline = 0;
  state.respawnInvulnUntil = Date.now() + RESPAWN_INVULN_MS;
  $("death-overlay")?.classList.add("hidden");
  $("dg-wipe-overlay")?.classList.add("hidden");
  $("dg-spectate-bar")?.classList.add("hidden");
  toast(fromAd ? "📺 廣告復活成功！50 HP · 防爆盾 100 · 3 秒保護" : "🎟️ 已立即復活！滿血重返戰場 · 3 秒保護");
  updateHud();
  savePlayerProfile(true);
}

function openRewardAdModal(onComplete) {
  if (state.adDate !== todayKey()) {
    state.adDate = todayKey();
    state.adUsedCount = 0;
  }
  if (state.adUsedCount >= AD_DAILY_CAP) {
    return toast("今日看廣告復活次數已達上限 (3/3)");
  }

  state.adRemaining = AD_DURATION_SEC;
  state.adPaused = false;
  state.adCallback = onComplete;
  if (state.dgWipeDeadline > 0) {
    state.dgWipePaused = true;
  }

  const card = AD_CARDS[state.adUsedCount % AD_CARDS.length];
  $("ad-card-tag").textContent = card.tag;
  $("ad-card-title").textContent = card.title;
  $("ad-card-desc").textContent = card.desc;
  $("ad-countdown").textContent = `剩餘 ${state.adRemaining} 秒`;
  $("ad-progress-fill").style.width = "0%";
  $("ad-pause-hint")?.classList.add("hidden");
  $("ad-overlay")?.classList.remove("hidden");

  if (state.adTimer) clearInterval(state.adTimer);
  state.adTimer = setInterval(() => {
    if (document.hidden) {
      state.adPaused = true;
      $("ad-pause-hint")?.classList.remove("hidden");
      return;
    }
    state.adPaused = false;
    $("ad-pause-hint")?.classList.add("hidden");
    state.adRemaining -= 1;
    const pct = clamp(((AD_DURATION_SEC - state.adRemaining) / AD_DURATION_SEC) * 100, 0, 100);
    $("ad-progress-fill").style.width = `${pct}%`;
    $("ad-countdown").textContent = `剩餘 ${Math.max(0, state.adRemaining)} 秒`;

    if (state.adRemaining <= 0) {
      clearInterval(state.adTimer);
      state.adTimer = null;
      state.adUsedCount += 1;
      $("ad-overlay")?.classList.add("hidden");
      const cb = state.adCallback;
      state.adCallback = null;
      if (typeof cb === "function") cb();
    }
  }, 1000);
}

function cancelRewardAd() {
  if (state.adTimer) {
    clearInterval(state.adTimer);
    state.adTimer = null;
  }
  state.adCallback = null;
  state.dgWipePaused = false;
  $("ad-overlay")?.classList.add("hidden");
}

/* ================= 射擊、防爆盾與戰術道具 ================= */
function stopRiotHold() {
  state.riotHolding = false;
  $("btn-riot")?.classList.remove("active");
  const ro = $("riot-overlay");
  if (ro) ro.style.opacity = "0";
}

function startRiotHold() {
  if (state.hp <= 0 || state.ac.drivingLocked) return;
  const w = currentWeapon();
  if (!w.shieldOk) {
    toast("🛡️ 僅限「手槍」可長壓舉盾");
    return;
  }
  if (state.riotHp <= 0) {
    toast("🛡️ 防爆盾破甲修復中");
    return;
  }
  state.riotHolding = true;
  $("btn-riot")?.classList.add("active");
  const ro = $("riot-overlay");
  if (ro) ro.style.opacity = "1";
  advanceTutorialIf(2);
}

function triggerReload() {
  const w = currentWeapon();
  const now = Date.now();
  if (now < state.reloadingUntil) return;
  if ((state.ammo[w.id] ?? 0) >= w.mag) {
    toast("彈匣已滿");
    return;
  }
  const mult = isStimActive("stim_b") ? 0.6 : 1.0;
  const dur = Math.round(w.reloadMs * mult);
  state.reloadingUntil = now + dur;
  toast(`🔄 ${w.name} 換彈中…`);
  setTimeout(() => {
    state.ammo[w.id] = w.mag;
    advanceTutorialIf(1);
    updateHud();
  }, dur);
}

function fireWeaponOnce() {
  if (!state.inGame || state.hp <= 0) return;
  if (state.ac.drivingLocked) {
    toast("🚗 行車時速 ≥ 60 km/h 已鎖定射擊");
    return;
  }
  if (state.shieldActive) {
    toast("🛡️ 保護裝置啟動中，無法開火");
    return;
  }
  const now = Date.now();
  if (now < state.reloadingUntil) return;
  const w = currentWeapon();
  if (now - state.lastShotAt < Math.min(w.fireMs, AC_MAX_FIRE_INTERVAL_MS)) return;
  if (now - state.lastShotAt < w.fireMs) return;

  if ((state.ammo[w.id] ?? 0) <= 0) {
    triggerReload();
    return;
  }

  state.lastShotAt = now;
  state.ammo[w.id] -= 1;
  playGunSound(w.id);

  let hitSomething = false;

  if (state.activeDungeon && state.activeDungeon.mobs.length > 0) {
    const mob = state.activeDungeon.mobs[0];
    const targetBearing = (state.heading + mob.yawOffset + 360) % 360;
    const diff = Math.abs(angleDiffDeg(state.heading, targetBearing));
    const hitTol = isStimActive("stim_a") ? 28 : 20;
    if (diff <= hitTol || state.activeDungeon.mobs.length > 0) {
      mob.hp -= w.dmg;
      hitSomething = true;
      playHitSound(mob.hp <= 0);
      if (mob.hp <= 0) {
        state.activeDungeon.mobs.shift();
        toast(`💥 擊破 ${mob.name}！`);
      }
    }
  }

  if (state.showTargets && state.lat != null && state.lng != null) {
    for (const t of targets) {
      if (t.hp <= 0 || t.floor !== state.floor) continue;
      const tLat = state.lat + t.dLat;
      const tLng = state.lng + t.dLng;
      const brg = bearingDeg(state.lat, state.lng, tLat, tLng);
      const diff = Math.abs(angleDiffDeg(state.heading, brg));
      const lockTol = isStimActive("stim_a") ? 28 : 20;
      if (diff <= lockTol) {
        const actualDmg = t.shielded ? Math.max(4, Math.round(w.dmg * 0.35)) : w.dmg;
        t.hp = Math.max(0, t.hp - actualDmg);
        hitSomething = true;
        playHitSound(t.hp === 0);
        toast(`🎯 命中 ${t.name} (-${actualDmg})${t.hp === 0 ? " · 已擊破！" : ""}`);
        if (t.hp === 0) {
          setTimeout(() => { t.hp = t.maxHp; }, 2500);
        }
        break;
      }
    }
  }

  if (state.lat != null && state.lng != null) {
    state.players.forEach((p, uid) => {
      if (uid === state.uid || (p.hp ?? 100) <= 0 || p.floor !== state.floor) return;
      if (state.partyId && p.partyId && state.partyId === p.partyId) return;
      const dist = haversineM(state.lat, state.lng, p.lat, p.lng);
      if (dist > w.range) return;
      const brg = bearingDeg(state.lat, state.lng, p.lat, p.lng);
      const diff = Math.abs(angleDiffDeg(state.heading, brg));
      const lockTol = isStimActive("stim_a") ? 14 : 10;
      if (diff <= lockTol) {
        queueBatchedHit(uid, w.dmg, w.id);
        hitSomething = true;
        playHitSound(false);
        toast(`🎯 命中 ${p.codename || "玩家"} (-${w.dmg})`);
      }
    });
  }

  if (hitSomething || state.tutorial.active) {
    advanceTutorialIf(0);
  }
  updateHud();
}

function throwFlashbang() {
  if (state.ac.drivingLocked) return toast("🚗 行車鎖定中無法投擲閃光彈");
  if (state.shieldActive) return toast("🛡️ 保護裝置啟動中");
  if (state.flashes <= 0) return toast("沒有閃光彈了");

  state.flashes -= 1;
  toast("⚡ 投出閃光彈（25m 致盲 / 斷招）");
  if (state.activeDungeon?.mobs?.length) {
    const boss = state.activeDungeon.mobs.find((m) => m.isBoss && m.chargingUntil);
    if (boss) {
      boss.chargingUntil = 0;
      $("boss-warn-banner")?.classList.add("hidden");
      toast("⚡ 閃光彈成功中斷 Boss 大招蓄力！");
    }
  }
  if (state.tutorial.active && state.tutorial.step === 3) {
    state.flashes += 1; // 教學期間自動補回 1 發不扣庫存
    advanceTutorialIf(3);
  }
  updateHud();
}

function throwSmokeGrenade() {
  if (state.ac.drivingLocked) return toast("🚗 行車鎖定中無法投擲煙霧彈");
  if (state.shieldActive) return toast("🛡️ 保護裝置啟動中");
  if (state.smokes <= 0) return toast("沒有煙霧彈了");
  state.smokes -= 1;
  state.smokeUntil = Date.now() + 14000;
  const el = $("smoke-fog-overlay");
  if (el) el.style.opacity = "0.85";
  toast("💨 煙霧彈展開（14 秒視野遮蔽）");
  setTimeout(() => {
    if (Date.now() >= state.smokeUntil && el) el.style.opacity = "0";
  }, 14100);
  updateHud();
}

function togglePassiveShield() {
  if (state.shieldActive) {
    if (isPartyLeaveProtected()) {
      const rem = Math.ceil((state.partyLeaveProtectUntil - Date.now()) / 1000);
      return toast(`🛡️ 退隊強制保護剩餘 ${rem} 秒，期間不可提前關閉`);
    }
    state.shieldActive = false;
    $("shield-banner")?.classList.add("hidden");
    toast("🛡️ 已關閉保護裝置");
  } else {
    state.shieldActive = true;
    state.firingHeld = false;
    state.rocketArmed = false;
    stopRiotHold();
    $("shield-banner")?.classList.remove("hidden");
    toast("🛡️ 保護裝置啟動中（鎖定開火 / 道具）");
  }
  updateHud();
}

function fireRocketAtDistance(distM) {
  if (state.ac.drivingLocked) return toast("🚗 行車鎖定中無法發射火箭");
  if (state.shieldActive) return toast("🛡️ 保護裝置啟動中");
  if (state.rockets <= 0) return toast("沒有火箭彈了");
  state.rockets -= 1;
  state.rocketArmed = false;
  $("rocket-wheel-panel")?.classList.add("hidden");
  playGunSound("sniper", "heavy");

  if (distM < 15) {
    const selfDmg = Math.round((15 - distM) * 3.5);
    toast(`💥 射距 ${distM}m 過近，遭受範圍波及 (-${selfDmg} HP)！`);
    applyPlayerDamage(selfDmg, "火箭近距波及", Boolean(state.activeDungeon));
  } else {
    toast(`🚀 火箭彈於 ${distM}m 精準引爆（半徑 15m 爆破）！`);
  }

  if (state.activeDungeon?.mobs?.length) {
    state.activeDungeon.mobs.forEach((m) => { m.hp -= 75; });
    state.activeDungeon.mobs = state.activeDungeon.mobs.filter((m) => m.hp > 0);
  }
  updateHud();
}

/* ================= 小隊、商店、排行與設定 ================= */
function renderPartyRoster() {
  const rosterEl = $("hud-party-roster");
  const badgeEl = $("party-badge");
  const tagEl = $("hud-party-tag");
  if (!state.partyId) {
    rosterEl?.classList.add("hidden");
    badgeEl?.classList.add("hidden");
    tagEl?.classList.add("hidden");
    return;
  }

  const members = [];
  state.players.forEach((p, uid) => {
    if (p.partyId === state.partyId) {
      members.push({ uid, ...p });
    }
  });
  if (!members.some((m) => m.uid === state.uid)) {
    members.push({
      uid: state.uid,
      codename: state.codename,
      hp: state.hp,
      partyId: state.partyId,
      partyCode: state.partyCode,
      isLeader: true,
      lat: state.lat,
      lng: state.lng
    });
  }
  members.sort((a, b) => (b.isLeader ? 1 : 0) - (a.isLeader ? 1 : 0) || String(a.codename).localeCompare(String(b.codename)));
  state.partyRoster = members;

  badgeEl?.classList.remove("hidden");
  if (badgeEl) badgeEl.textContent = String(members.length);
  tagEl?.classList.remove("hidden");
  if (tagEl) tagEl.textContent = `[${state.partyCode} · ${members.length}/6]`;

  if (rosterEl) {
    rosterEl.classList.remove("hidden");
    rosterEl.innerHTML = members.map((m) => {
      const hp = m.hp ?? 100;
      const down = hp <= 0;
      return `<div class="hpr-row">
        <div class="hpr-top">
          <span class="hpr-name ${m.isLeader ? "leader" : ""}">${escapeHtml(m.codename || "隊友")}</span>
          <span class="hpr-hp-txt ${down ? "down" : ""}">${down ? "倒地" : `${hp}HP`}</span>
        </div>
        <div class="hpr-bar"><div class="hpr-fill ${down ? "down" : ""}" style="width:${clamp(hp, 0, 100)}%"></div></div>
      </div>`;
    }).join("");
  }
}

function openPartyModal() {
  renderPartyRoster();
  $("party-modal-code").textContent = state.partyCode || "單人作戰";
  $("party-modal-count").textContent = `${state.partyRoster.length || 1} / ${MAX_PARTY_SIZE} 人`;
  $("btn-copy-party")?.classList.toggle("hidden", !state.partyId);
  $("btn-leave-party")?.classList.toggle("hidden", !state.partyId);

  const me = state.partyRoster.find((m) => m.uid === state.uid);
  const amLeader = Boolean(me?.isLeader);

  $("party-member-list").innerHTML = state.partyRoster.map((m) => {
    const canTransfer = amLeader && m.uid !== state.uid;
    return `<div class="party-member-card">
      <div class="pm-left">
        <span class="pm-name">${m.isLeader ? "👑 " : ""}${escapeHtml(m.codename || "隊友")}${m.uid === state.uid ? "（你）" : ""}</span>
        <span class="pm-sub">HP ${m.hp ?? 100}</span>
      </div>
      ${canTransfer ? `<button type="button" class="btn-mini gold" data-leader-uid="${escapeHtml(m.uid)}">👑 交接隊長</button>` : ""}
    </div>`;
  }).join("");

  $("party-member-list").querySelectorAll("[data-leader-uid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const targetUid = btn.getAttribute("data-leader-uid");
      if (!db || !targetUid) return;
      try {
        await updateDoc(doc(db, "players", state.uid), { isLeader: false });
        await updateDoc(doc(db, "players", targetUid), { isLeader: true });
        toast("👑 已交接小隊隊長");
        openPartyModal();
      } catch (_) {
        toast("交接隊長失敗");
      }
    });
  });

  openModal("modal-party");
}

async function leaveCurrentParty() {
  if (!state.partyId) return;
  state.partyId = "";
  state.partyCode = "";
  state.partyPass = "";
  state.partyLeaveProtectUntil = Date.now() + PARTY_LEAVE_PROTECT_SEC * 1000;
  state.shieldActive = true;
  $("shield-banner")?.classList.remove("hidden");
  closeAllModals();
  toast(`🚪 已退出組隊，強制開啟被動保護 ${PARTY_LEAVE_PROTECT_SEC} 秒`);
  await savePlayerProfile(true);
  updateHud();
}

function renderArmoryModal() {
  const stylesWrap = $("armory-sound-styles");
  stylesWrap.innerHTML = Object.entries(SOUND_STYLES).map(([k, v]) =>
    `<button type="button" class="style-pill ${state.soundStyle === k ? "active" : ""}" data-sound-style="${k}">${v.label}</button>`
  ).join("");
  stylesWrap.querySelectorAll("[data-sound-style]").forEach((b) => {
    b.addEventListener("click", () => {
      state.soundStyle = b.getAttribute("data-sound-style");
      localStorage.setItem("arhunt_sound_style", state.soundStyle);
      if ($("sel-sound-style")) $("sel-sound-style").value = state.soundStyle;
      renderArmoryModal();
    });
  });

  $("armory-list").innerHTML = WEAPONS.map((w) => {
    const equipped = state.weaponId === w.id;
    return `<div class="armory-card">
      <div class="armory-info">
        <b>${w.icon} ${w.name}</b>
        <div class="armory-sub">射程 ${w.range}m · 傷害 ${w.dmg} · 彈匣 ${w.mag}</div>
      </div>
      <div class="armory-actions">
        <button type="button" class="btn-mini" data-test-gun="${w.id}">🔊 試聽</button>
        <button type="button" class="btn-mini ${equipped ? "accent" : ""}" data-equip-gun="${w.id}">${equipped ? "已裝備" : "裝備"}</button>
      </div>
    </div>`;
  }).join("");

  $("armory-list").querySelectorAll("[data-test-gun]").forEach((btn) => {
    btn.addEventListener("click", () => playGunSound(btn.getAttribute("data-test-gun")));
  });
  $("armory-list").querySelectorAll("[data-equip-gun]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.weaponId = btn.getAttribute("data-equip-gun");
      state.scopeIndex = 0;
      stopRiotHold();
      renderArmoryModal();
      updateHud();
    });
  });
}

function renderShopModal() {
  if (state.dailyMedDate !== todayKey()) {
    state.dailyMedDate = todayKey();
    state.dailyMedCount = 0;
  }
  $("shop-coins").textContent = String(state.coins);
  $("shop-pts").textContent = String(state.pts);
  $("shop-rockets").textContent = String(state.rockets);
  $("shop-revives").textContent = String(state.revives);
  $("daily-med-info").textContent = `今日醫療包賺幣：${state.dailyMedCount}/${MED_DAILY_CAP} 次（每次 +${MED_DAILY_COINS}）`;

  const signedToday = state.dailySigninDate === todayKey();
  const signBtn = $("btn-daily-signin");
  if (signBtn) {
    signBtn.disabled = signedToday;
    signBtn.textContent = signedToday ? "✅ 今日已簽到" : `📅 每日簽到 +${DAILY_SIGNIN_COINS}`;
  }

  $("coin-shop-list").innerHTML = COIN_SHOP_ITEMS.map((item) => {
    const owned = item.id === "dg_key" ? state.dgKeys : item.id === "hell_key" ? state.hellKeys : (state.supplies[item.id] || 0);
    return `<div class="shop-item">
      <div class="shop-item-info">
        <b>${item.icon} ${item.name}</b>（持有：${owned}）
        <div class="muted">${item.desc}</div>
      </div>
      <button type="button" class="btn-mini gold" data-buy-coin="${item.id}" ${state.coins < item.price ? "disabled" : ""}>${item.price} 幣</button>
    </div>`;
  }).join("");

  $("coin-shop-list").querySelectorAll("[data-buy-coin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-buy-coin");
      const item = COIN_SHOP_ITEMS.find((x) => x.id === id);
      if (!item || state.coins < item.price) return;
      state.coins -= item.price;
      if (id === "dg_key") state.dgKeys += 1;
      else if (id === "hell_key") state.hellKeys += 1;
      else state.supplies[id] = (state.supplies[id] || 0) + 1;
      toast(`🛒 已購買 ${item.name}`);
      renderShopModal();
      updateHud();
      savePlayerProfile(true);
    });
  });
}

async function renderRankModal() {
  const listEl = $("rank-list");
  listEl.innerHTML = `<div class="muted">載入全球戰績中…</div>`;
  if (!db) {
    listEl.innerHTML = `<div class="muted">離線模式無法讀取全球排行</div>`;
    return;
  }
  try {
    const qRef = query(collection(db, "players"), limit(20));
    const snap = await getDocs(qRef);
    const rows = [];
    snap.forEach((d) => rows.push(d.data()));
    rows.sort((a, b) => (b.pts || 0) - (a.pts || 0) || (b.kills || 0) - (a.kills || 0));
    listEl.innerHTML = rows.slice(0, 10).map((r, idx) =>
      `<div class="rank-row">
        <span><b>#${idx + 1}</b> ${escapeHtml(r.codename || "獵鷹")}</span>
        <span>🏆 <b>${r.pts || 0}</b> 分 · 殺 ${r.kills || 0}</span>
      </div>`
    ).join("") || `<div class="muted">目前尚無排行資料</div>`;
  } catch (_) {
    listEl.innerHTML = `<div class="muted">讀取排行失敗</div>`;
  }
}

function openModal(modalId) {
  $("modal-backdrop")?.classList.remove("hidden");
  document.querySelectorAll("#modal-backdrop .modal").forEach((m) => m.classList.add("hidden"));
  $(modalId)?.classList.remove("hidden");
}
function closeAllModals() {
  $("modal-backdrop")?.classList.add("hidden");
  document.querySelectorAll("#modal-backdrop .modal").forEach((m) => m.classList.add("hidden"));
}

/* ================= 地圖與雷達繪製 ================= */
function initTacMap() {
  if (tacMap || !window.L) return;
  const center = [state.lat || 23.9739, state.lng || 121.6015];
  tacMap = L.map("tac-map", { zoomControl: true }).setView(center, 16);
  setMapTileStyle(state.mapStyle);
  mapLayerGroup = L.layerGroup().addTo(tacMap);

  tacMap.on("click", (e) => {
    if (!state.mapMeasureA) {
      state.mapMeasureA = e.latlng;
      state.mapMeasureB = null;
      $("map-dist-info").textContent = "起點已設定，請再點第二點量測距離";
    } else {
      state.mapMeasureB = e.latlng;
      const dist = Math.round(haversineM(state.mapMeasureA.lat, state.mapMeasureA.lng, e.latlng.lat, e.latlng.lng));
      $("map-dist-info").textContent = `📏 兩點距離：約 ${dist} 公尺（再點地圖重新量距）`;
      if (mapMeasureLine) tacMap.removeLayer(mapMeasureLine);
      mapMeasureLine = L.polyline([state.mapMeasureA, state.mapMeasureB], { color: "#facc15", dashArray: "5,6" }).addTo(tacMap);
      state.mapMeasureA = null;
    }
  });
}

function setMapTileStyle(styleName) {
  state.mapStyle = styleName;
  if (!tacMap || !window.L) return;
  if (mapTileLayer) tacMap.removeLayer(mapTileLayer);
  const url = styleName === "light"
    ? "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
    : "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png";
  mapTileLayer = L.tileLayer(url, { maxZoom: 19 }).addTo(tacMap);
  if ($("btn-map-style")) {
    $("btn-map-style").textContent = styleName === "light" ? "☀️ 街道" : "🌙 暗色";
  }
}

function refreshTacMapMarkers() {
  if (!tacMap || !mapLayerGroup || !window.L || !state.mapOpen) return;
  mapLayerGroup.clearLayers();

  if (state.lat != null && state.lng != null) {
    L.circleMarker([state.lat, state.lng], { radius: 8, color: "#fff", fillColor: "#22c55e", fillOpacity: 1 }).addTo(mapLayerGroup);
    if (state.mapFollow) tacMap.setView([state.lat, state.lng], tacMap.getZoom());
    $("map-gps-info").textContent = `${state.lat.toFixed(5)}, ${state.lng.toFixed(5)} (±${Math.round(state.acc)}m)`;
  }

  state.players.forEach((p, uid) => {
    if (uid === state.uid || p.lat == null || p.lng == null) return;
    const isAlly = Boolean(state.partyId && p.partyId && state.partyId === p.partyId);
    L.circleMarker([p.lat, p.lng], {
      radius: 7,
      color: "#fff",
      fillColor: isAlly ? "#3b82f6" : "#ef4444",
      fillOpacity: 0.92
    }).bindPopup(`${escapeHtml(p.codename || "玩家")}`).addTo(mapLayerGroup);
  });

  getActiveSitesList().forEach((site) => {
    const v = DUNGEON_VARIANTS[site.variantKey] || DUNGEON_VARIANTS.tower_normal;
    const marker = L.circleMarker([site.lat, site.lng], {
      radius: 9,
      color: "#ffffff",
      weight: 2,
      fillColor: v.color,
      fillOpacity: 0.95
    }).addTo(mapLayerGroup);
    marker.on("click", () => openDungeonModal(site));
  });

  state.airdrops.forEach((ad) => {
    if (ad.opened) return;
    L.circleMarker([ad.lat, ad.lng], { radius: 6, color: "#fef08a", fillColor: "#f59e0b", fillOpacity: 0.95 }).addTo(mapLayerGroup);
  });
}

function drawRadarAndAr() {
  const rCanvas = $("radar-canvas");
  if (rCanvas) {
    const ctx = rCanvas.getContext("2d");
    const w = rCanvas.width, h = rCanvas.height;
    const cx = w / 2, cy = h / 2, rad = w / 2 - 4;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = "rgba(8, 16, 30, 0.85)";
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
    ctx.moveTo(cx, cy - rad);
    ctx.lineTo(cx, cy + rad);
    ctx.moveTo(cx - rad, cy);
    ctx.lineTo(cx + rad, cy);
    ctx.stroke();

    if (state.lat != null && state.lng != null) {
      getActiveSitesList().forEach((site) => {
        const dist = haversineM(state.lat, state.lng, site.lat, site.lng);
        if (dist > RADAR_RANGE_M) return;
        const brg = bearingDeg(state.lat, state.lng, site.lat, site.lng);
        const relRad = ((brg - state.heading) * Math.PI) / 180;
        const rDist = clamp(dist / RADAR_RANGE_M, 0, 1) * (rad - 6);
        const px = cx + Math.sin(relRad) * rDist;
        const py = cy - Math.cos(relRad) * rDist;
        const v = DUNGEON_VARIANTS[site.variantKey] || DUNGEON_VARIANTS.tower_normal;
        ctx.fillStyle = v.color;
        ctx.beginPath();
        ctx.arc(px, py, 4.2, 0, Math.PI * 2);
        ctx.fill();
      });

      state.players.forEach((p, uid) => {
        if (uid === state.uid || p.lat == null || p.lng == null) return;
        const dist = haversineM(state.lat, state.lng, p.lat, p.lng);
        if (dist > RADAR_RANGE_M) return;
        const brg = bearingDeg(state.lat, state.lng, p.lat, p.lng);
        const relRad = ((brg - state.heading) * Math.PI) / 180;
        const rDist = clamp(dist / RADAR_RANGE_M, 0, 1) * (rad - 5);
        const px = cx + Math.sin(relRad) * rDist;
        const py = cy - Math.cos(relRad) * rDist;
        const isAlly = Boolean(state.partyId && p.partyId && state.partyId === p.partyId);
        ctx.fillStyle = isAlly ? "#3b82f6" : "#ef4444";
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    ctx.fillStyle = "#22c55e";
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 4.5, cy + 5);
    ctx.lineTo(cx, cy + 2.5);
    ctx.lineTo(cx - 4.5, cy + 5);
    ctx.closePath();
    ctx.fill();
  }

  const aCanvas = $("ar-canvas");
  if (!aCanvas) return;
  if (aCanvas.width !== window.innerWidth || aCanvas.height !== window.innerHeight) {
    aCanvas.width = window.innerWidth;
    aCanvas.height = window.innerHeight;
  }
  const ctx = aCanvas.getContext("2d");
  const w = aCanvas.width, h = aCanvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!state.inGame) return;

  const cx = w / 2;
  const cy = h * 0.48 + clamp(state.pitch * 3.5, -90, 90);

  if (state.activeDungeon?.mobs?.length) {
    state.activeDungeon.mobs.forEach((m, idx) => {
      const targetBearing = (state.heading + m.yawOffset + 360) % 360;
      const diff = angleDiffDeg(targetBearing, state.heading);
      if (Math.abs(diff) > 55) return;
      const sx = cx + (diff / 55) * (w * 0.42);
      const sy = cy + idx * 10;
      ctx.save();
      ctx.strokeStyle = m.isBoss ? "#f43f5e" : "#a855f7";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(sx - 24, sy - 24, 48, 48);
      ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
      ctx.fillRect(sx - 34, sy - 42, 68, 15);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${m.name} ${Math.max(0, m.hp)}`, sx, sy - 31);
      ctx.restore();
    });
  }

  if (state.showTargets && state.lat != null && state.lng != null) {
    targets.forEach((t) => {
      if (t.hp <= 0 || t.floor !== state.floor) return;
      const brg = bearingDeg(state.lat, state.lng, state.lat + t.dLat, state.lng + t.dLng);
      const diff = angleDiffDeg(brg, state.heading);
      if (Math.abs(diff) > 50) return;
      const sx = cx + (diff / 50) * (w * 0.4);
      ctx.save();
      ctx.strokeStyle = t.shielded ? "#38bdf8" : "#facc15";
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - 22, cy - 22, 44, 44);
      ctx.fillStyle = "#fef08a";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${t.name} (${t.hp})`, sx, cy - 28);
      ctx.restore();
    });
  }

  ctx.save();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.8)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.moveTo(cx - 22, cy); ctx.lineTo(cx - 8, cy);
  ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 22, cy);
  ctx.moveTo(cx, cy - 22); ctx.lineTo(cx, cy - 8);
  ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, cy + 22);
  ctx.stroke();
  ctx.restore();
}

/* ================= HUD 與 Firebase 同步 ================= */
function updateHud() {
  const w = currentWeapon();
  const now = Date.now();

  if (state.riotBrokenAt > 0 && now - state.riotBrokenAt >= RIOT_REPAIR_MS) {
    state.riotHp = RIOT_MAX_HP;
    state.riotBrokenAt = 0;
  }

  $("player-name").textContent = state.codename;
  $("stat-kills").textContent = String(state.kills);
  $("stat-deaths").textContent = String(state.deaths);
  $("stat-pts").textContent = String(state.pts);
  $("hp-num").textContent = String(state.hp);
  $("hp-fill").style.width = `${clamp(state.hp, 0, 100)}%`;

  const buffPill = $("hud-buff-pill");
  if (state.activeStim && now < state.stimUntil) {
    buffPill?.classList.remove("hidden");
    if (buffPill) buffPill.textContent = `${state.activeStim.toUpperCase()} ${Math.ceil((state.stimUntil - now) / 1000)}s`;
  } else {
    state.activeStim = null;
    buffPill?.classList.add("hidden");
  }

  $("hud-gps").textContent = state.lat != null ? `±${Math.round(state.acc)}m` : "GPS --";
  $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${degToCardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  $("hud-online").textContent = `在線 ${Math.max(1, state.players.size)}`;
  $("hud-floor").textContent = `${state.floor >= 0 ? `${state.floor}F` : `B${Math.abs(state.floor)}F`}`;

  const riotPill = $("riot-pill");
  if (riotPill) {
    riotPill.textContent = state.riotHp > 0 ? `🛡️ ${state.riotHp}/${RIOT_MAX_HP}` : "🛡️ 破甲修復中";
    riotPill.classList.toggle("broken", state.riotHp <= 0);
  }

  $("btn-flash").textContent = `⚡ 閃光 ${state.flashes}`;
  $("btn-smoke").textContent = `💨 煙霧 ${state.smokes}`;
  $("btn-shield").textContent = state.shieldActive ? "🛡️ 護盾 開" : "🛡️ 護盾 關";
  $("btn-shield").classList.toggle("active", state.shieldActive);
  $("btn-rocket").textContent = `🚀 火箭 ${state.rockets}`;
  $("btn-scope").textContent = `🔍 ${currentScope()}x`;
  $("fire-title").textContent = now < state.reloadingUntil ? "RELOAD" : `${w.name} ${state.ammo[w.id] ?? 0}`;

  $("weapon-strip").innerHTML = WEAPONS.map((item) =>
    `<button type="button" class="w-chip ${item.id === state.weaponId ? "active" : ""}" data-pick-weapon="${item.id}">${item.icon} ${item.name}</button>`
  ).join("");
  $("weapon-strip").querySelectorAll("[data-pick-weapon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.weaponId = btn.getAttribute("data-pick-weapon");
      state.scopeIndex = 0;
      if (state.weaponId === "pistol") advanceTutorialIf(2);
      updateHud();
    });
  });

  $("supply-strip").innerHTML = Object.entries(state.supplies).map(([k, cnt]) => {
    const label = k === "armor_plate" ? "🦺 抗彈板" : k === "med_syringe" ? "💉 針劑" : `⚡ ${k.toUpperCase()}`;
    return `<button type="button" class="sup-btn ${state.activeStim === k ? "active-buff" : ""}" data-use-sup="${k}">${label} ${cnt}</button>`;
  }).join("");
  $("supply-strip").querySelectorAll("[data-use-sup]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.getAttribute("data-use-sup");
      if ((state.supplies[k] || 0) <= 0) return toast("補給不足");
      if ((state.supplyCd[k] || 0) > now) return toast("補給冷卻中");
      state.supplies[k] -= 1;
      if (k === "armor_plate") {
        state.riotHp = Math.min(RIOT_MAX_HP, state.riotHp + 35);
        state.supplyCd[k] = now + 8000;
        toast("🦺 抗彈板 +35 護盾緩衝");
      } else if (k === "med_syringe") {
        state.hp = Math.min(100, state.hp + 45);
        state.supplyCd[k] = now + 8000;
        toast("💉 恢復針劑 +45 HP");
      } else {
        state.activeStim = k;
        state.stimUntil = now + 30000;
        state.supplyCd[k] = now + 15000;
        toast(`⚡ ${k.toUpperCase()} 生效 30 秒`);
      }
      updateHud();
    });
  });

  const nearSite = state.lat != null
    ? getActiveSitesList().find((s) => s.distM <= DUNGEON_ENTER_RANGE_M)
    : null;
  $("btn-near-dungeon")?.classList.toggle("hidden", !nearSite || Boolean(state.activeDungeon));
  if (nearSite && $("btn-near-dungeon")) {
    $("btn-near-dungeon").textContent = `🌲 進入 ${nearSite.name} (${nearSite.distM}m)`;
    $("btn-near-dungeon").onclick = () => openDungeonModal(nearSite);
  }

  const nearDrop = state.lat != null
    ? state.airdrops.find((d) => !d.opened && haversineM(state.lat, state.lng, d.lat, d.lng) <= AIRDROP_RANGE_M)
    : null;
  $("btn-open-airdrop")?.classList.toggle("hidden", !nearDrop);

  if (state.activeDungeon) {
    const dg = state.activeDungeon;
    const v = DUNGEON_VARIANTS[dg.variantKey] || DUNGEON_VARIANTS.tower_normal;
    $("dungeon-banner")?.classList.remove("hidden");
    $("dg-banner-text").textContent = `${v.label} · 波次 ${dg.wave}/${dg.maxWaves} · 剩 ${dg.mobs.length} 怪`;
  } else {
    $("dungeon-banner")?.classList.add("hidden");
  }

  if (state.dgWipeDeadline > 0 && !state.dgWipePaused) {
    const remSec = Math.max(0, Math.ceil((state.dgWipeDeadline - now) / 1000));
    $("dg-wipe-timer").textContent = String(remSec);
    $("btn-dg-wipe-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
    $("btn-dg-wipe-ad").textContent = `📺 看廣告復活（今日剩 ${Math.max(0, AD_DAILY_CAP - state.adUsedCount)}/${AD_DAILY_CAP}）`;
    if (remSec <= 0) {
      toast("💀 搶救逾時，全隊撤出副本");
      exitDungeon("fail");
    }
  } else if (state.hp <= 0 && !state.activeDungeon && state.deadUntil > now) {
    $("death-overlay")?.classList.remove("hidden");
    $("death-timer").textContent = fmtDuration(state.deadUntil - now);
    $("btn-use-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
    $("btn-ad-revive").textContent = `📺 看廣告復活（今日剩 ${Math.max(0, AD_DAILY_CAP - state.adUsedCount)}/${AD_DAILY_CAP}）`;
  } else {
    $("death-overlay")?.classList.add("hidden");
  }

  if ($("set-ac-speed")) $("set-ac-speed").textContent = `${state.ac.speedKmh} km/h`;
  if ($("set-ac-status")) $("set-ac-status").textContent = state.ac.flagged ? `⚠️ ${state.ac.flagReason}` : "正常";
  if ($("set-ac-clock")) $("set-ac-clock").textContent = state.ac.clockSynced ? `已校正 (${state.ac.clockOffsetMs}ms)` : "待校正";
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.ac.skippedUploads);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.ac.batchedHits);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.ac.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSource;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.isAnon ? "遊客" : "Google"} · ${state.uid || "--"}`;

  renderPartyRoster();
  refreshTacMapMarkers();
}

async function savePlayerProfile(force = false) {
  if (!db || !state.uid) return;
  if (!force && !shouldUploadPlayerState(false)) return;
  state.ac.lastUploadAt = Date.now();
  state.ac.lastUploadedLat = state.lat;
  state.ac.lastUploadedLng = state.lng;
  state.ac.lastUploadedHeading = state.heading;
  state.ac.lastUploadedHp = state.hp;

  try {
    await setDoc(doc(db, "players", state.uid), {
      uid: state.uid,
      codename: state.codename,
      isAnon: state.isAnon,
      partyId: state.partyId || "",
      partyCode: state.partyCode || "",
      hp: state.hp,
      kills: state.kills,
      deaths: state.deaths,
      pts: state.pts,
      coins: state.coins,
      rockets: state.rockets,
      revives: state.revives,
      dgKeys: state.dgKeys,
      hellKeys: state.hellKeys,
      floor: state.floor,
      lat: state.lat,
      lng: state.lng,
      heading: Math.round(state.heading),
      invulnUntil: state.respawnInvulnUntil,
      updatedAt: serverTimestamp()
    }, { merge: true });
  } catch (_) {}
}

async function uploadPlayerState(force = false) {
  await savePlayerProfile(force);
}

function listenWorldPlayers() {
  if (!db) return;
  const qRef = query(collection(db, "players"), limit(MAX_PLAYERS));
  onSnapshot(qRef, (snap) => {
    const nextMap = new Map();
    snap.forEach((d) => {
      const data = d.data();
      nextMap.set(d.id, data);
      if (d.id === state.uid && data.lastHitAt && data.lastHitByUid && data.lastHitByUid !== state.uid) {
        if ((data.hp ?? state.hp) < state.hp) {
          const lost = state.hp - (data.hp ?? state.hp);
          state.hp = Math.max(0, data.hp ?? 0);
          toast(`💥 受到 ${data.lastHitByName || "敵方"} 攻擊 (-${lost} HP)`);
          if (state.hp <= 0) {
            state.deaths += 1;
            state.deadUntil = Date.now() + REVIVE_COOLDOWN_MS;
          }
          updateHud();
        }
      }
    });
    state.players = nextMap;
    renderPartyRoster();
  }, () => {});
}

async function enterGameScreen() {
  const inputName = ($("input-codename")?.value || "").trim();
  if (inputName) state.codename = inputName;
  state.partyCode = ($("input-party-code")?.value || "").trim().toUpperCase();
  state.partyPass = ($("input-party-pass")?.value || "").trim();
  state.partyId = getPartyId(state.partyCode, state.partyPass);

  $("login-screen")?.classList.remove("active");
  $("game-screen")?.classList.add("active");
  state.inGame = true;

  await initSensorsAndCamera();
  await syncServerClock();
  listenWorldPlayers();
  await savePlayerProfile(true);
  updateHud();
  startTutorial(false);
}

function initRocketWheel() {
  const wheel = $("rocket-wheel");
  if (!wheel) return;
  const values = [];
  for (let m = 0; m <= 300; m += 5) values.push(m);
  wheel.innerHTML = values.map((m) => `<div class="rw-item" data-m="${m}">${m}m</div>`).join("");

  const syncReadout = (m) => {
    state.rocketDistM = clamp(m, 0, 300);
    $("rw-readout").textContent = `${state.rocketDistM}m`;
    $("rw-warn")?.classList.toggle("hidden", state.rocketDistM >= 15);
    wheel.querySelectorAll(".rw-item").forEach((el) => {
      el.classList.toggle("selected", Number(el.getAttribute("data-m")) === state.rocketDistM);
    });
  };

  wheel.addEventListener("scroll", () => {
    const idx = clamp(Math.round(wheel.scrollTop / 26), 0, values.length - 1);
    syncReadout(values[idx]);
  });

  $("rw-btn-up")?.addEventListener("click", () => {
    syncReadout(state.rocketDistM + 1);
    wheel.scrollTop = (state.rocketDistM / 5) * 26;
  });
  $("rw-btn-down")?.addEventListener("click", () => {
    syncReadout(state.rocketDistM - 1);
    wheel.scrollTop = (state.rocketDistM / 5) * 26;
  });
  $("rw-btn-cancel")?.addEventListener("click", () => {
    state.rocketArmed = false;
    $("rocket-wheel-panel")?.classList.add("hidden");
  });
  syncReadout(state.rocketDistM);
}

function bindEvents() {
  $("btn-recheck-gps")?.addEventListener("click", () => startGpsWatch());
  $("btn-guest-login")?.addEventListener("click", async () => {
    if (!auth) return enterGameScreen();
    try {
      const cred = await signInAnonymously(auth);
      state.uid = cred.user.uid;
      state.isAnon = true;
      await enterGameScreen();
    } catch (e) {
      toast(`遊客登入失敗：${e.message || e}`);
    }
  });
  $("btn-google-login")?.addEventListener("click", async () => {
    if (!auth) return;
    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      state.uid = cred.user.uid;
      state.isAnon = false;
      if (!($("input-codename")?.value || "").trim() && cred.user.displayName) {
        state.codename = cred.user.displayName.slice(0, 14);
      }
      await enterGameScreen();
    } catch (e) {
      toast(`Google 登入失敗：${e.message || e}`);
    }
  });

  // 新手互動教學事件
  $("btn-tut-skip")?.addEventListener("click", () => finishTutorial(false));
  $("btn-tut-replay")?.addEventListener("click", () => {
    closeAllModals();
    startTutorial(true);
  });

  // 開火
  const fireBtn = $("btn-fire");
  fireBtn?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    state.firingHeld = true;
    fireWeaponOnce();
  });
  window.addEventListener("pointerup", () => { state.firingHeld = false; });

  // 舉盾
  const riotBtn = $("btn-riot");
  riotBtn?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    startRiotHold();
  });
  window.addEventListener("pointerup", () => {
    if (state.riotHolding) stopRiotHold();
  });

  $("btn-reload")?.addEventListener("click", () => triggerReload());
  $("btn-scope")?.addEventListener("click", () => {
    const w = currentWeapon();
    state.scopeIndex = (state.scopeIndex + 1) % w.scopes.length;
    $("scope-overlay")?.classList.toggle("hidden", currentScope() <= 1);
    $("scope-label").textContent = `${currentScope()}x`;
    updateHud();
  });

  $("btn-flash")?.addEventListener("click", () => throwFlashbang());
  $("btn-smoke")?.addEventListener("click", () => throwSmokeGrenade());
  $("btn-shield")?.addEventListener("click", () => togglePassiveShield());
  $("btn-rocket")?.addEventListener("click", () => {
    if (state.rockets <= 0) return toast("沒有火箭彈了");
    state.rocketArmed = true;
    $("rocket-wheel-panel")?.classList.toggle("hidden");
  });

  $("btn-toggle-supply")?.addEventListener("click", () => {
    $("supply-strip")?.classList.toggle("hidden");
  });

  $("btn-open-airdrop")?.addEventListener("click", () => {
    const nearDrop = state.lat != null
      ? state.airdrops.find((d) => !d.opened && haversineM(state.lat, state.lng, d.lat, d.lng) <= AIRDROP_RANGE_M)
      : null;
    if (!nearDrop) return;
    nearDrop.opened = true;
    state.coins += 150;
    state.dgKeys += 1;
    toast("📦 開啟空投寶箱！獲得 +150 幣與 🔑 副本鑰匙 x1", 3200);
    updateHud();
    savePlayerProfile(true);
  });

  $("btn-floor-up")?.addEventListener("click", () => {
    state.floor = Math.min(20, state.floor + 1);
    updateHud();
  });
  $("btn-floor-down")?.addEventListener("click", () => {
    state.floor = Math.max(-5, state.floor - 1);
    updateHud();
  });

  const openMapHandler = () => {
    state.mapOpen = true;
    $("map-overlay")?.classList.remove("hidden");
    initTacMap();
    setTimeout(() => {
      tacMap?.invalidateSize();
      refreshTacMapMarkers();
    }, 80);
    advanceTutorialIf(4);
  };
  $("btn-map")?.addEventListener("click", openMapHandler);
  $("radar-wrap")?.addEventListener("click", openMapHandler);
  $("btn-map-close")?.addEventListener("click", () => {
    state.mapOpen = false;
    $("map-overlay")?.classList.add("hidden");
  });
  $("btn-map-follow")?.addEventListener("click", () => {
    state.mapFollow = !state.mapFollow;
    $("btn-map-follow").textContent = state.mapFollow ? "🔒 跟隨：開" : "🔓 跟隨：關";
    $("btn-map-follow").classList.toggle("active", state.mapFollow);
  });
  $("btn-map-center")?.addEventListener("click", () => {
    if (tacMap && state.lat != null) tacMap.setView([state.lat, state.lng], 17);
  });
  $("btn-map-style")?.addEventListener("click", () => {
    setMapTileStyle(state.mapStyle === "dark" ? "light" : "dark");
  });

  $("btn-party")?.addEventListener("click", () => openPartyModal());
  $("btn-leave-party")?.addEventListener("click", () => leaveCurrentParty());
  $("btn-copy-party")?.addEventListener("click", () => {
    navigator.clipboard?.writeText(`隊號：${state.partyCode} / 密碼：${state.partyPass}`).catch(() => {});
    toast("📋 已複製小隊邀請資訊");
  });

  $("btn-armory")?.addEventListener("click", () => { renderArmoryModal(); openModal("modal-armory"); });
  $("btn-shop")?.addEventListener("click", () => { renderShopModal(); openModal("modal-shop"); });
  $("btn-rank")?.addEventListener("click", () => { renderRankModal(); openModal("modal-rank"); });
  $("btn-settings")?.addEventListener("click", () => { updateHud(); openModal("modal-settings"); });

  $("tab-shop-coins")?.addEventListener("click", () => {
    $("tab-shop-coins")?.classList.add("active");
    $("tab-shop-pts")?.classList.remove("active");
    $("shop-panel-coins")?.classList.remove("hidden");
    $("shop-panel-pts")?.classList.add("hidden");
  });
  $("tab-shop-pts")?.addEventListener("click", () => {
    $("tab-shop-pts")?.classList.add("active");
    $("tab-shop-coins")?.classList.remove("active");
    $("shop-panel-pts")?.classList.remove("hidden");
    $("shop-panel-coins")?.classList.add("hidden");
  });
  $("btn-daily-signin")?.addEventListener("click", () => {
    if (state.dailySigninDate === todayKey()) return;
    state.dailySigninDate = todayKey();
    state.coins += DAILY_SIGNIN_COINS;
    toast(`📅 每日簽到成功！獲得 +${DAILY_SIGNIN_COINS} 遊戲幣`);
    renderShopModal();
    updateHud();
    savePlayerProfile(true);
  });
  $("btn-buy-rocket")?.addEventListener("click", () => {
    if (state.pts < 10) return toast("積分不足 10 分");
    state.pts -= 10;
    state.rockets += 1;
    renderShopModal();
    updateHud();
    savePlayerProfile(true);
  });
  $("btn-buy-revive")?.addEventListener("click", () => {
    if (state.pts < 100) return toast("積分不足 100 分");
    state.pts -= 100;
    state.revives += 1;
    renderShopModal();
    updateHud();
    savePlayerProfile(true);
  });

  $("chk-targets")?.addEventListener("change", (e) => {
    state.showTargets = e.target.checked;
    targets.forEach((t) => { t.hp = t.maxHp; });
  });
  $("chk-dg-test")?.addEventListener("change", (e) => {
    state.showDgTest = e.target.checked;
    updateHud();
  });
  $("sel-dg-test-variant")?.addEventListener("change", (e) => {
    state.dgTestVariant = e.target.value;
    updateHud();
  });
  $("btn-dg-rescan")?.addEventListener("click", () => scanNearbyParks(false));
  $("btn-dg-spawn-airdrop")?.addEventListener("click", () => {
    state.airdrops = [];
    spawnAirdropsAroundPlayer();
    toast("📦 已在周邊刷新空投寶箱");
    updateHud();
  });
  $("btn-dg-reset-cd")?.addEventListener("click", () => {
    state.dungeonCooldowns = {};
    toast("⏱️ 已重置副本冷卻測試");
    updateHud();
  });
  $("sel-sound-style")?.addEventListener("change", (e) => {
    state.soundStyle = e.target.value;
    localStorage.setItem("arhunt_sound_style", state.soundStyle);
  });
  $("btn-open-sound-test")?.addEventListener("click", () => {
    renderArmoryModal();
    openModal("modal-armory");
  });
  $("rng-compass")?.addEventListener("input", (e) => {
    state.compassOffset = Number(e.target.value || 0);
    localStorage.setItem("arhunt_compass_off", String(state.compassOffset));
    $("compass-val").textContent = `${state.compassOffset}°`;
  });
  $("btn-logout")?.addEventListener("click", () => {
    state.inGame = false;
    state.tutorial.active = false;
    clearTutorialHighlight();
    closeAllModals();
    $("game-screen")?.classList.remove("active");
    $("login-screen")?.classList.add("active");
  });

  $("btn-dg-start")?.addEventListener("click", () => startDungeon(state.selectedDungeonSite, false));
  $("btn-dg-start-key")?.addEventListener("click", () => startDungeon(state.selectedDungeonSite, true));
  $("btn-dg-join")?.addEventListener("click", () => startDungeon(state.selectedDungeonSite, false));
  $("btn-dungeon-exit")?.addEventListener("click", () => exitDungeon("abort"));

  $("btn-use-revive")?.addEventListener("click", () => {
    if (state.revives <= 0) return toast("沒有立即復活卷");
    state.revives -= 1;
    revivePlayerNow(false);
  });
  $("btn-ad-revive")?.addEventListener("click", () => {
    openRewardAdModal(() => revivePlayerNow(true));
  });
  $("btn-dg-wipe-revive")?.addEventListener("click", () => {
    if (state.revives <= 0) return toast("沒有立即復活卷");
    state.revives -= 1;
    revivePlayerNow(false);
  });
  $("btn-dg-wipe-ad")?.addEventListener("click", () => {
    openRewardAdModal(() => revivePlayerNow(true));
  });
  $("btn-dg-wipe-giveup")?.addEventListener("click", () => {
    exitDungeon("fail");
  });
  $("btn-ad-skip")?.addEventListener("click", () => cancelRewardAd());

  $("modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target === $("modal-backdrop") || e.target.getAttribute("data-close") === "1") {
      closeAllModals();
    }
  });
}

function initFirebaseBoot() {
  try {
    app = initializeApp(FIREBASE_CONFIG);
    auth = getAuth(app);
    db = getFirestore(app);
    state.firebaseReady = true;
    $("server-pill")?.classList.add("ok");
    $("server-pill-text").textContent = `GLOBAL SERVER ${GAME_VERSION} · ONLINE`;
    onAuthStateChanged(auth, (u) => {
      if (u) {
        state.uid = u.uid;
        state.isAnon = u.isAnonymous;
      }
      updateHud();
    });
  } catch (e) {
    state.firebaseReady = false;
    $("server-pill")?.classList.add("err");
    $("server-pill-text").textContent = `OFFLINE MODE · ${GAME_VERSION}`;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  initFirebaseBoot();
  initRocketWheel();
  bindEvents();
  startGpsWatch();

  setInterval(() => {
    if (state.firingHeld && state.inGame) fireWeaponOnce();
    stepDungeonCombat();
    drawRadarAndAr();
  }, 95);

  setInterval(() => {
    if (state.inGame) {
      updateHud();
      uploadPlayerState(false);
    }
  }, 1500);
});
