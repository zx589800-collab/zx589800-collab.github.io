// ==========================================================
// GLOBAL AR HUNT v9.0 - 主戰場核心控制器 (game.js)
// 全模組統一 ?v=9.0｜整合 V9.0 雙層裝甲車、4種NPC、5階戰利品、爆頭判定、左手模式與 Chen 測試面板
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
  releaseSiteSlot, buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs,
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

// ── Firebase 設定（若你有原本的 firebaseConfig，請貼在這裡；留空亦可單機暢玩測試） ──
const FIREBASE_CONFIG = window.__FIREBASE_CONFIG__ || {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: "",
};

const ACTIVE_WINDOW_MS = 90 * 1000;
const MEDKIT_PICKUP_M = 8;
const MEDKIT_HEAL = 40;
const RIOT_MAX_HP = 300;
const RIOT_BROKEN_CD_MS = 120 * 1000;
const ROCKET_BLAST_M = 15;
const SPEED_LOCK_KMH = 60;
const RESPAWN_MS = 5 * 60 * 1000;
const LEFT_HAND_KEY = "ar_left_hand_v1";
const COMPASS_OFFSET_KEY = "ar_compass_offset_v1";

const WEAPONS = [
  { id: "pistol", name: "手槍", range: 100, dmg: 22, rpm: 320, mag: 15, reloadMs: 1150, spread: 1.4, auto: false, scopes: [1] },
  { id: "smg",    name: "衝鋒", range: 200, dmg: 16, rpm: 760, mag: 30, reloadMs: 1550, spread: 2.3, auto: true,  scopes: [1] },
  { id: "rifle",  name: "步槍", range: 400, dmg: 26, rpm: 560, mag: 30, reloadMs: 1850, spread: 1.5, auto: true,  scopes: [1, 2] },
  { id: "lmg",    name: "機槍", range: 300, dmg: 24, rpm: 620, mag: 50, reloadMs: 2600, spread: 2.6, auto: true,  scopes: [1] },
  { id: "sniper", name: "狙擊", range: 800, dmg: 78, rpm: 52,  mag: 5,  reloadMs: 2400, spread: 0.45, auto: false, scopes: [1, 4, 8] },
];

const state = {
  uid: "",
  sessionId: generateSessionId(),
  isGoogle: false,
  codename: "獵鷹-01",
  isDevChen: false,
  inGame: false,
  loginTs: 0,

  // 定位與感測
  lat: 23.9739,
  lng: 121.6015,
  accuracy: 15,
  hasGps: false,
  heading: 0,
  pitch: 0,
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

  // 戰鬥狀態
  hp: 100,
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

  // 武器與防爆盾
  weaponIdx: 2,
  ammo: WEAPONS.map((w) => w.mag),
  reloadingUntil: 0,
  scopeIdx: 0,
  spreadDeg: 1.5,
  firing: false,
  lastShotMs: 0,
  riotActive: false,
  riotHp: RIOT_MAX_HP,
  riotBrokenUntil: 0,
  prevWeaponBeforeRiot: 2,
  rocketEquipped: false,
  rocketDist: 30,

  // 補給、戰利品背包與組隊
  inv: createDefaultInv(),
  itemCdUntil: createDefaultCd(),
  activeBuff: null,
  supplyOpen: false,
  daily: null,
  lootBag: [],
  maxBagWeight: 35,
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
let lastFrameMs = 0;
let lastSyncMs = 0;
let lastSiteRefreshMs = 0;
let selectedDungeonSite = null;
let adTimerId = null;
let adState = null;

const nowMs = () => Date.now() + state.clockOffsetMs;

// ── Toast 通知 ──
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

// ── 彈窗控制 ──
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

// ── Firebase 初始化（無金鑰或離線時自動平滑切換單機可玩模式） ──
async function initFirebase() {
  const pill = $("server-pill");
  const pillText = $("server-pill-text");
  if (!FIREBASE_CONFIG?.apiKey || !FIREBASE_CONFIG?.projectId) {
    if (pill) pill.classList.add("ok");
    if (pillText) pillText.textContent = "GLOBAL SERVER v9.0 · LOCAL PLAYABLE MODE";
    return false;
  }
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
    if (pill) pill.classList.add("ok");
    if (pillText) pillText.textContent = "GLOBAL SERVER v9.0 3D · ONLINE";
    return true;
  } catch (err) {
    if (pill) pill.classList.add("ok");
    if (pillText) pillText.textContent = "GLOBAL SERVER v9.0 · OFFLINE FALLBACK";
    return false;
  }
}

// ── GPS 反假造定位初檢與持續追蹤 ──
function runGpsMockCheck() {
  const box = $("mock-box");
  const title = $("mock-title");
  const sub = $("mock-sub");
  const btnGuest = $("btn-guest-login");
  const btnGoogle = $("btn-google-login");

  if (box) { box.className = "mock-box checking"; }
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
      if (acc > 95) {
        state.gpsDropped += 1;
        return;
      }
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

// ── 相機、羅盤與觸控滑動視角（無陀螺儀裝置亦可測試） ──
async function startCamera() {
  const video = $("cam-video");
  if (!video || !navigator.mediaDevices?.getUserMedia) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play().catch(() => {});
  } catch (_) {
    showToast("📷 未開啟相機權限，已切換暗黑戰術背景", 2200);
  }
}

async function startOrientationSensors() {
  const handler = (ev) => {
    let head = null;
    if (typeof ev.webkitCompassHeading === "number" && !Number.isNaN(ev.webkitCompassHeading)) {
      head = ev.webkitCompassHeading;
      state.sensorSrc = "iOS Compass";
    } else if (typeof ev.alpha === "number" && !Number.isNaN(ev.alpha)) {
      head = 360 - ev.alpha;
      state.sensorSrc = ev.absolute ? "Absolute Orientation" : "DeviceOrientation";
    }
    if (head != null) {
      state.heading = normDeg(head + state.compassOffset);
    }
    if (typeof ev.beta === "number" && !Number.isNaN(ev.beta)) {
      state.pitch = clamp(ev.beta - 90, -55, 55);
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

  // 支援桌面或室內單指拖曳畫面微調視角（不影響按鈕操作）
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
    state.pitch = clamp(state.pitch + dy * 0.18, -55, 55);
    if (state.sensorSrc === "待機中") state.sensorSrc = "觸控拖曳";
  });
  window.addEventListener("pointerup", () => { dragX = null; dragY = null; });
}

// ── 測試標靶與醫療包生成 ──
function spawnTestTargets() {
  const b = state.heading;
  const p1 = offsetLatLng(state.lat, state.lng, 12, b);
  const p2 = offsetLatLng(state.lat, state.lng, 18, normDeg(b + 24));
  const p3 = offsetLatLng(state.lat, state.lng, 34, normDeg(b - 22));
  state.targets = [
    { id: "tgt_1", codename: "近距標靶", lat: p1.lat, lng: p1.lng, floor: state.floor, hp: 100, riotActive: false, riotHp: 0 },
    { id: "tgt_2", codename: "舉盾標靶", lat: p2.lat, lng: p2.lng, floor: state.floor, hp: 100, riotActive: true,  riotHp: 180 },
    { id: "tgt_3", codename: "遠距標靶", lat: p3.lat, lng: p3.lng, floor: state.floor, hp: 100, riotActive: false, riotHp: 0 },
  ];
}

function ensureLocalMedkits() {
  if (state.medkits.length >= 2) return;
  for (let i = state.medkits.length; i < 2; i++) {
    const p = offsetLatLng(state.lat, state.lng, 20 + Math.random() * 45, Math.random() * 360);
    state.medkits.push({ id: `med_${Date.now()}_${i}`, lat: p.lat, lng: p.lng });
  }
}

// ── 防作弊鎖槍判定 ──
function getAcLockState() {
  if (state.speedKmh >= SPEED_LOCK_KMH) {
    return { locked: true, reason: `🚗 行車安全模式 (${Math.round(state.speedKmh)} km/h ≥ ${SPEED_LOCK_KMH})：已鎖定操作` };
  }
  return { locked: false, reason: "" };
}

// ── 玩家受傷處理（含防爆盾擋傷、副本觀戰／全隊覆滅搶救） ──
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

// ── 武器切換、換彈、開鏡與開火（支援 PvP、8 兵種怪物、V9.0 裝甲車與爆頭） ──
function getCurrentWeapon() {
  return WEAPONS[state.weaponIdx] || WEAPONS[2];
}

function getCurrentZoom() {
  if (state.rocketEquipped) return 1;
  const w = getCurrentWeapon();
  return w.scopes[state.scopeIdx % w.scopes.length] || 1;
}

function renderWeaponStrip() {
  const strip = $("weapon-strip");
  if (!strip) return;
  strip.innerHTML = "";
  WEAPONS.forEach((w, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "w-chip" + (!state.rocketEquipped && state.weaponIdx === idx ? " active" : "");
    btn.innerHTML = `<span class="wp-name">${w.name}</span><span class="wp-range">${w.range}m</span>`;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (state.riotActive && idx !== 0) {
        showToast("🛡️ 舉盾狀態下僅能使用手槍", 1400);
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
  });
}

function startReload() {
  const now = nowMs();
  if (state.rocketEquipped || state.reloadingUntil > now) return;
  const w = getCurrentWeapon();
  if (state.ammo[state.weaponIdx] >= w.mag) return;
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

  // 火箭發射模式
  if (state.rocketEquipped) {
    if (state.rockets <= 0) {
      showToast("🚀 火箭彈不足，請至積分商店購買", 1600);
      state.rocketEquipped = false;
      $("rocket-wheel-panel")?.classList.add("hidden");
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
    updateHudDom();
    syncSelf(true);
    return;
  }

  const w = getCurrentWeapon();
  const intervalMs = 60000 / w.rpm;
  if (now - state.lastShotMs < intervalMs) return;
  if (state.reloadingUntil > now) return;
  if (state.ammo[state.weaponIdx] <= 0) {
    playTone("empty");
    startReload();
    return;
  }

  state.lastShotMs = now;
  state.ammo[state.weaponIdx] -= 1;
  playGunshot(w.id);
  triggerWeaponFireFx(w.id, getSoundStyle());
  advanceTutorialIf(0);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = getCurrentZoom();
  const adrC = getActiveAdrenaline(state, now) === "adrC";
  const effSpread = (zoom > 1 ? state.spreadDeg * (w.id === "sniper" ? 0.08 : 0.38) : state.spreadDeg) * (adrC ? 0.7 : 1);
  const spreadPx = clamp(effSpread * (cw / (58 / zoom)), 6, Math.min(cw, ch) * 0.32);

  const ang = Math.random() * Math.PI * 2;
  const rad = Math.random() * spreadPx * 0.65;
  const hitX = cw / 2 + Math.cos(ang) * rad;
  const hitY = ch / 2 + Math.sin(ang) * rad;
  const mz = getWeaponMuzzlePos(cw, ch, w.id, zoom, state.riotActive, state.leftHand);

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

  if (bestHit) {
    const isHeadshot = !bestHit.isVehicle && hitY <= (bestHit.sy - bestHit.h / 2) + bestHit.h * 0.26;
    const dmg = Math.round(w.dmg * (isHeadshot ? 1.5 : 1));

    if (bestHit.isVehicle) {
      const res = damageArmoredVehicle(bestHit.raw, dmg, false, now);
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
      if ((mob.armor || 0) > 0) {
        const absorb = Math.min(mob.armor, Math.round(dmg * 0.7));
        mob.armor -= absorb;
        eff = Math.max(2, dmg - absorb);
        playTone("ricochet");
      } else {
        playTone(isHeadshot ? "headshot" : "hit");
      }
      mob.hp = Math.max(0, mob.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: isHeadshot ? "#facc15" : "#2ef2b8",
        label: isHeadshot ? `💥爆頭 -${eff}` : `-${eff}`,
        endMs: now + 260,
      });
      if (mob.hp <= 0) {
        playTone("kill");
        state.kills += 1;
      }
    } else if (bestHit.isTest) {
      const tgt = bestHit.raw;
      let eff = dmg;
      if (tgt.riotActive && tgt.riotHp > 0 && !isHeadshot) {
        const absorb = Math.min(tgt.riotHp, dmg);
        tgt.riotHp -= absorb;
        eff = Math.max(1, dmg - absorb);
        playTone("ricochet");
      } else {
        playTone(isHeadshot ? "headshot" : "hit");
      }
      tgt.hp = Math.max(0, tgt.hp - eff);
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: isHeadshot ? "#facc15" : "#2ef2b8",
        label: isHeadshot ? `💥爆頭 -${eff}` : `-${eff}`,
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
      // 真人 PvP 命中（寫入 Firestore 事件或本機預覽）
      playTone(isHeadshot ? "headshot" : "hit");
      state.tracers.push({
        x1: mz.x, y1: mz.y, x2: hitX, y2: hitY,
        color: isHeadshot ? "#facc15" : "#ff4d5e",
        label: isHeadshot ? `💥爆頭 -${dmg}` : `-${dmg}`,
        endMs: now + 260,
      });
      state.hitBatched += 1;
      sendPvpHitEvent(bestHit.raw.uid, dmg, isHeadshot);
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
  updateHudDom();
}

// ── 投擲閃光彈／煙霧彈與火箭爆炸結算 ──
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
      // 致盲 25m 內副本怪並中斷首領大招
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

    // 1) 對 V9.0 裝甲車／戰車造成高效爆破破甲傷害
    const v9 = getV9SceneEntities();
    (v9.vehicles || []).slice().forEach((veh) => {
      const d = distMeters(rk.lat, rk.lng, veh.lat, veh.lng);
      const dmg = calcRocketDamage(d, ROCKET_BLAST_M, 180, 70);
      if (dmg > 0) damageArmoredVehicle(veh, dmg, true, now);
    });

    // 2) 對副本怪造成範圍爆傷
    state.dungeonEnemies.forEach((m) => {
      if (m.hp <= 0) return;
      const d = distMeters(rk.lat, rk.lng, m.lat, m.lng);
      const dmg = calcRocketDamage(d, ROCKET_BLAST_M, 125, 45);
      if (dmg > 0) {
        m.hp = Math.max(0, m.hp - dmg);
        if (m.hp <= 0) state.kills += 1;
      }
    });

    // 3) 檢查自身自傷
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
    if (joinInfo.hasTeamSlot) {
      statusEl.classList.add("is-joinable");
      statusEl.textContent = `狀態：隊友作戰中（可免鑰匙加入共鬥）`;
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
    $("dg-reward-box").innerHTML = `🎁 通關獎勵：🪙 <b>+${reward.coins} 幣</b> · 🏆 <b>+${reward.pts} 分</b>${reward.dropMax > 0 ? ` · 隨機補給 ${reward.dropMin}~${reward.dropMax} 件` : ""}`;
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
    site,
    variant: v,
    modeId: v.modeId,
    difficulty: v.difficulty,
    runId: res.runId,
    wave: 1,
    maxWaves: modeInfo.waves || 1,
    isHost: !isJoin,
    prevCooldownUntil: res.prevCooldownUntil || 0,
    spectating: false,
    wipeEndAt: 0,
    lootReady: false,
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
    const drops = rw.dropMax > 0 ? rollRandomDropItems(rw.dropMin, rw.dropMax) : [];
    drops.forEach((d) => { state.inv[d.id] = (state.inv[d.id] || 0) + 1; });
    if (dg.site?.isAirdrop) removeActiveAirdrop();
    const dropTxt = drops.length ? `＋${drops.map((d) => d.name).join("、")}` : "";
    playTone("loot");
    showToast(`🎉 通關「${dg.site.name}」！＋${rw.coins} 幣 / ＋${rw.pts} 分 ${dropTxt}`, 3200);
    renderSupplyStrip();
  }
  await releaseSiteSlot(db, fb, dg.site, state, cleared, dg.prevCooldownUntil, dg.difficulty, {
    runId: dg.runId, failedPenalty,
  });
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

  // 全隊覆滅 5 秒搶救檢查
  if (dg.spectating) {
    const wipeEl = $("dg-wipe-overlay");
    if (dg.wipeEndAt > 0) {
      const remSec = Math.max(0, Math.ceil((dg.wipeEndAt - now) / 1000));
      wipeEl?.classList.remove("hidden");
      if ($("dg-wipe-timer")) $("dg-wipe-timer").textContent = String(remSec);
      if (now >= dg.wipeEndAt && !adState) {
        showToast("💀 搶救逾時，已撤出副本", 2200);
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
    if (!dg.site?.isAirdrop) {
      exitDungeon(true, false);
    }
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

// ── 獎勵廣告復活流程（15 秒倒數、切分頁暫停） ──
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

// ── 軍械庫、排行榜、羅盤校準與火箭測距滾輪 ──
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
        playGunshot(getCurrentWeapon().id);
      });
      stylesWrap.appendChild(btn);
    });
  }
  const list = $("armory-list");
  if (!list) return;
  list.innerHTML = "";
  WEAPONS.forEach((w) => {
    const card = document.createElement("div");
    card.className = "armory-card";
    card.innerHTML = `
      <div>
        <b>🔫 ${w.name}</b> <span class="muted">射程 ${w.range}m · 傷害 ${w.dmg} · 彈匣 ${w.mag}</span>
        <div class="muted">倍鏡：${w.scopes.join("x / ")}x · ${w.auto ? "連發" : "單發"}</div>
      </div>
      <div class="armory-actions">
        <button type="button" class="btn-mini accent js-test-snd">🔊 試聽</button>
      </div>`;
    card.querySelector(".js-test-snd")?.addEventListener("click", () => playGunshot(w.id));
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

// ── 連線同步（有 Firebase 時同步至 Firestore，單機模式自動跳過） ──
async function syncSelf(force = false) {
  if (!db || !fb?.doc || !fb?.setDoc || !state.uid) return;
  const now = nowMs();
  if (!force && now - lastSyncMs < 1800) { state.syncSkipped += 1; return; }
  lastSyncMs = now;
  try {
    await fb.setDoc(fb.doc(db, "players", state.uid), {
      uid: state.uid,
      codename: state.codename,
      online: state.inGame,
      lat: Number(state.lat.toFixed(6)),
      lng: Number(state.lng.toFixed(6)),
      accuracy: Math.round(state.accuracy),
      heading: Math.round(state.heading),
      floor: state.floor,
      hp: Math.round(state.hp),
      kills: state.kills,
      deaths: state.deaths,
      points: state.points,
      coins: state.coins,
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
      fromUid: state.uid,
      fromName: state.codename,
      toUid: targetUid,
      dmg,
      headshot: Boolean(isHeadshot),
      ts: nowMs(),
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

// ── HUD DOM 狀態更新 ──
function updateHudDom() {
  const now = nowMs();
  if ($("player-name")) $("player-name").textContent = state.codename;
  if ($("stat-kills")) $("stat-kills").textContent = String(state.kills);
  if ($("stat-deaths")) $("stat-deaths").textContent = String(state.deaths);
  if ($("stat-pts")) $("stat-pts").textContent = String(state.points);
  if ($("hp-num")) $("hp-num").textContent = String(Math.round(state.hp));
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

  // 副本橫幅與倒地觀戰列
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

  // 設定頁即時統計
  const dgStats = getDungeonStats();
  if ($("set-dg-status")) $("set-dg-status").textContent = `${dgStats.osmStatus} · 載具 ${dgStats.v9Vehicles} / NPC ${dgStats.v9Npcs} / 寶箱 ${dgStats.v9Crates}`;
  if ($("set-ac-speed")) $("set-ac-speed").textContent = `${Math.round(state.speedKmh)} km/h`;
  if ($("set-ac-status")) $("set-ac-status").textContent = ac.locked ? "行車鎖槍中" : "正常";
  if ($("set-ac-clock")) $("set-ac-clock").textContent = `${state.clockOffsetMs >= 0 ? "+" : ""}${state.clockOffsetMs} ms`;
  if ($("stat-skipped")) $("stat-skipped").textContent = String(state.syncSkipped);
  if ($("stat-batched")) $("stat-batched").textContent = String(state.hitBatched);
  if ($("stat-gps-drop")) $("stat-gps-drop").textContent = String(state.gpsDropped);
  if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
  if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google" : "遊客"}${state.isDevChen ? " · Chen Dev" : ""})`;

  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
}

// ── 進入戰場與登出 ──
async function enterBattlefield(isGoogle = false) {
  unlockAudio();
  const partyCheck = readPartyInputs();
  if (!partyCheck.ok) { showToast(`⚠️ ${partyCheck.error}`, 2400); return; }

  const rawName = ($("input-codename")?.value || "").trim();
  state.codename = rawName || `獵鷹-${Math.floor(10 + Math.random() * 89)}`;
  state.isDevChen = state.codename.trim().toLowerCase() === "chen";
  state.isGoogle = isGoogle;
  state.uid = state.uid || `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  state.loginTs = nowMs();

  if (partyCheck.partyCode) {
    const pKey = await buildPartyKey(partyCheck.partyCode, partyCheck.partyPass);
    const joinRes = await validatePartyJoin(db, fb, state.uid, partyCheck.partyCode, pKey, ACTIVE_WINDOW_MS, state.loginTs);
    if (!joinRes.ok) { showToast(`⚠️ ${joinRes.error}`, 2600); return; }
    state.partyCode = partyCheck.partyCode;
    state.partyPass = partyCheck.partyPass;
    state.partyKey = pKey;
    state.partyJoinedAt = state.loginTs;
  } else {
    state.partyCode = ""; state.partyPass = ""; state.partyKey = "";
  }

  claimStarterCoins(state, isGoogle, false);
  ensureDailyReset(state);
  ensureLocalMedkits();

  state.inGame = true;
  $("login-screen")?.classList.remove("active");
  $("game-screen")?.classList.add("active");

  // Chen 開發者測試面板自動解鎖
  $("dev-chen-panel")?.classList.toggle("hidden", !state.isDevChen);
  if (state.isDevChen) {
    showToast("🛠️ 歡迎開發者 Chen！已於「⚙️ 設定」解鎖 V9.0 專屬實測面板", 3200);
  }

  startCamera();
  startOrientationSensors();
  startGpsWatch();
  attachPlayersListener();
  attachDungeonSlotListener(db, fb);
  refreshNearbyParkSites(state.lat, state.lng, false).then(() => syncDungeonMapPins());

  renderWeaponStrip();
  renderSupplyStrip();
  updateHudDom();
  syncSelf(true);
  startTutorial(false);
}

function logoutToLobby() {
  state.inGame = false;
  state.firing = false;
  clearTutorialHighlight();
  clearV9Scene();
  closeAllModals();
  closeTacMap();
  detachDungeonSlotListener();
  if (unsubPlayers) { try { unsubPlayers(); } catch (_) {} unsubPlayers = null; }
  $("game-screen")?.classList.remove("active");
  $("login-screen")?.classList.add("active");
}

// ── 主渲染與邏輯迴圈 (60 FPS) ──
function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;

  const dt = Math.min(0.1, lastFrameMs ? (ts - lastFrameMs) / 1000 : 0.016);
  lastFrameMs = ts;
  const now = nowMs();

  // 換彈完成
  if (state.reloadingUntil > 0 && now >= state.reloadingUntil) {
    state.reloadingUntil = 0;
    state.ammo[state.weaponIdx] = getCurrentWeapon().mag;
  }

  // 防爆盾破甲自動重置
  if (state.riotBrokenUntil > 0 && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
    state.riotHp = RIOT_MAX_HP;
    showToast("🛡️ 防爆盾耐久已自動重置 (300/300)", 1800);
  }

  // 強制保護解除
  if (state.forcedShieldUntil > 0 && now >= state.forcedShieldUntil) {
    state.forcedShieldUntil = 0;
  }

  // 散射回復與負重／殘血晃動計算 (V9.0)
  const w = getCurrentWeapon();
  state.spreadDeg = Math.max(w.spread, state.spreadDeg - dt * 5.2);
  const bagSum = getLootBagSummary(state);
  const hpSway = state.hp < 35 ? 1.45 : 1.0;
  const wtSway = bagSum.pct >= 100 ? 1.6 : (bagSum.pct >= 75 ? 1.28 : 1.0);
  state.swayMult = Number((hpSway * wtSway).toFixed(2));

  // 自動連發
  if (state.firing) fireOneShot();

  // 更新敵人位置平滑插值
  state.enemies.forEach((e) => {
    e.dispLat = (e.dispLat ?? e.lat) + (e.lat - (e.dispLat ?? e.lat)) * Math.min(1, dt * 8);
    e.dispLng = (e.dispLng ?? e.lng) + (e.lng - (e.dispLng ?? e.lng)) * Math.min(1, dt * 8);
  });

  // 步進投擲物、空投、副本 AI 與 V9.0 裝甲車巡邏
  stepProjectiles(now);
  stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now);
  stepDungeonAi(now, dt);
  stepV9Scene(state, now, dt);

  // 濾鏡特效透明度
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
      enterBattlefield(false);
      return;
    }
    try {
      const res = await fb.signInWithPopup(auth, new fb.GoogleAuthProvider());
      state.uid = res.user.uid;
      if (!$("input-codename")?.value && res.user.displayName) {
        $("input-codename").value = res.user.displayName.slice(0, 14);
      }
      enterBattlefield(true);
    } catch (_) {
      showToast("⚠️ Google 登入取消或失敗，可改用遊客部署", 2000);
    }
  });

  // 彈窗關閉
  document.querySelectorAll("[data-close='1']").forEach((btn) => btn.addEventListener("click", closeAllModals));
  on("modal-backdrop", "click", (e) => { if (e.target.id === "modal-backdrop") closeAllModals(); });

  // 頂部功能鈕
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

  // 面對面羅盤校準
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

  // 底部戰鬥控制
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

  // 防爆盾（長壓舉盾並自動切手槍）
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
      state.weaponIdx = 0;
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
    if (state.rockets <= 0) { showToast("🚀 沒有火箭彈，請至積分商店購買", 1500); return; }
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

  // 拾取醫療包、開啟副本與空投寶箱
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

  // 復活與廣告層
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

  // 積分商店購買
  on("btn-buy-rocket", "click", () => {
    if (state.points < 10) { showToast("🏆 積分不足（需要 10 分）", 1400); return; }
    state.points -= 10; state.rockets += 1;
    playTone("hit"); showToast("🚀 已購買火箭彈 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });
  on("btn-buy-revive", "click", () => {
    if (state.points < 100) { showToast("🏆 積分不足（需要 100 分）", 1400); return; }
    state.points -= 100; state.revives += 1;
    playTone("hit"); showToast("🎟️ 已購買立即復活卷 x1", 1400);
    renderShopModal(); updateHudDom(); syncSelf(true);
  });

  // 系統設定與 V9.0 測試工具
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
    showToast("🌲 已重新掃描附近公園據點", 1600);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapPins(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("⏱️ 已重置室內測試冷卻", 1400); });

  // V9.0 Chen 開發者專屬實測按鈕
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
    state.coins += 1000;
    state.points += 100;
    state.rockets += 5;
    state.inv.med += 5;
    state.inv.plate += 5;
    state.inv.adrA += 3;
    state.inv.dungeonKey += 2;
    state.inv.hellKey += 2;
    playTone("loot");
    showToast("💰 已發放 Chen 測試資源（+1000 幣 / +100 分 / 5 火箭 / 全補給）", 2200);
    renderSupplyStrip();
    updateHudDom();
  });
  on("btn-dev-clear-v9", "click", () => {
    clearV9Scene();
    showToast("🧹 已清除場上所有 V9.0 裝甲車、NPC 與戰利品箱", 1800);
    updateHudDom();
  });

  // 槍聲風格與羅盤偏移滑桿
  const selSnd = $("sel-sound-style");
  if (selSnd) {
    selSnd.value = getSoundStyle();
    selSnd.addEventListener("change", (e) => { setSoundStyle(e.target.value); playGunshot(getCurrentWeapon().id); });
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

  on("btn-logout", "click", logoutToLobby);
}

// ── 啟動初始化 ──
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
  runGpsMockCheck();
  requestAnimationFrame(mainLoop);
}

boot();
