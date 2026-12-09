// ==========================================================
// GLOBAL AR HUNT v9.0 (Based on v8.7.8 3D 完整無損升級版)
// 完整保留：全螢幕 / 音效風格 / 新手教學 / 300m地圖 / 三種副本 / 火箭滾輪 / 防作弊 / 小隊
// V9.0 新增：8方向朝向搭便車同步 / 陀螺儀探頭+開火強制露頭+PVE貼牆遮蔽 / WeaponDB&ItemDB橋接 / Chen測試模式
// ==========================================================
import {
  $, on, generateSessionId, clamp, toRad, toDeg, normDeg, diffDeg,
  distMeters, bearingDeg, offsetLatLng, calcRocketDamage, fmtMMSS, fmtDuration, cardinal,
} from "./utils.js?v=8.7.0";

import {
  SOUND_STYLES, getInitialSoundStyle, saveSoundStyle, initAudio, ensureAudio, playGunSound, playTone,
} from "./audio.js?v=8.7.0";

import {
  initTutorial, clearTutorialHighlight, startTutorial, finishTutorial, advanceTutorialIf,
} from "./tutorial.js?v=8.7.0";

import {
  FOV_H_DEG, getProjectedTargets, drawRadar, renderArFrame,
} from "./renderer.js?v=8.7.8";

import {
  initTacMap, openTacMap, closeTacMap, isTacMapOpen, updateTacMap, showMapAlert, setDungeonMarkers,
} from "./map.js?v=8.4";

import {
  STARTER_COINS, MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, KILL_COIN_REWARD,
  AD_REVIVE_DAILY_MAX, ADRENALINE_COOLDOWN_MS, createDefaultInv, createDefaultCd, normalizeInv,
  ensureDailyReset, getActiveAdrenaline, claimStarterCoins, initShopUi,
  openShopModal, renderShopModal, renderSupplyStrip, updateSupplyAndBuffTimers,
} from "./shop.js?v=8.7.0";

import {
  initAntiCheat, resetAntiCheatSession, grantGpsExemption, serverNow,
  calibrateServerTime, evaluateGpsSample, getActionLock, validateIncomingHit,
  getAntiCheatStats,
} from "./anticheat.js?v=8.6";

import {
  PARTY_COLORS, readPartyInputs, buildPartyKey, validatePartyJoin,
  isAllyPlayer, isAllyUid, getOnlineAllies, calcKillCoinSplit,
  resolvePartyLeader, initPartyUi, updatePartyHud,
} from "./party.js?v=8.6.1";

import {
  SITE_TRIGGER_M, AIRDROP_TRIGGER_M, AIRDROP_LOOT_M,
  DUNGEON_MODES, initDungeon, getDungeonStats, refreshNearbyParkSites,
  setTestSiteEnabled, setTestSiteVariant, getTestSiteVariant, clearTestSiteCooldown,
  spawnAirdropNow, removeActiveAirdrop, stepAirdropSpawner,
  getAllDungeonSites, getSiteById, getSiteVariant, getNextRotationMs, getRequiredKeyMeta,
  getFailCooldownMs, attachDungeonSlotListener, detachDungeonSlotListener,
  getSiteStatus, canJoinActiveSlot, tryClaimSiteSlot, syncHostSlotState, releaseSiteSlot,
  buildDungeonMapMarkers, buildWaveMobs, buildBossSummonMobs,
  rescaleMobsForTeamCount, recordMobAggro, selectMobTarget, stepMedicHeal, stepMobMovement,
  serializeMobs, deserializeMobs, rollRandomDropItems, getModeReward,
} from "./dungeon.js?v=8.7.8";

import { showRewardedReviveAd, cancelActiveAd, isAdPlaying } from "./ads.js?v=8.5.6";
import { triggerWeaponFireFx, getWeaponMuzzlePos } from "./weapons_fx.js?v=8.7.1";

const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC1QRkAQxLVimw_xJfeUcgqZRzXiN45xIg",
  authDomain: "ar-ggo.firebaseapp.com",
  projectId: "ar-ggo",
  storageBucket: "ar-ggo.firebasestorage.app",
  messagingSenderId: "706225586807",
  appId: "1:706225586807:web:af7f6e44acd6e60a8afc72",
};

const VERSION = "v9.0 3D";
const RESPAWN_MS = 5 * 60 * 1000;
const REVIVE_SHIELD_MS = 3000;
const LEAVE_PARTY_SHIELD_MS = 30 * 1000;
const DUNGEON_OOB_MS = 10 * 1000;
const DUNGEON_WIPE_MS = 5 * 1000;
const HOST_SYNC_MS = 1200;
const HOST_TIMEOUT_MS = 18 * 1000;
const MOB_HIT_FLUSH_MS = 280;
const SHIELD_HIT_LOCK_MS = 3 * 60 * 1000;
const SHIELD_KILL_LOCK_MS = 5 * 60 * 1000;
const RIOT_MAX_HP = 300;
const RIOT_RESET_MS = 2 * 60 * 1000;
const GRENADE_MAX = 2;
const GRENADE_RANGE_M = 25;
const GRENADE_FUSE_MS = 1000;
const GRENADE_RESPAWN_MS = 2 * 60 * 1000;
const SMOKE_DURATION_MS = 14000;
const ROCKET_COST = 10;
const REVIVE_COST = 100;
const ROCKET_BLAST_M = 15;
const ROCKET_MIN_M = 0;
const ROCKET_MAX_M = 300;
const ROCKET_WHEEL_STEP = 5;
const ROCKET_ITEM_H = 26;
const MEDKIT_PICKUP_M = 5;
const MEDKIT_HEAL = 40;
const ACTIVE_WINDOW_MS = 90000;
const SYNC_MOVE_MS = 4000;
const SYNC_IDLE_MS = 18000;
const BURST_FLUSH_MS = 320;
const RANK_CACHE_MS = 60000;
const SESSION_STORAGE_KEY = "ar_active_session";
const DEVICE_LOCK_KEY = "ar_device_login_lock_v1";
const DEVICE_LOCK_MS = 60 * 60 * 1000;

// ── V9.0 輕量掩體與探頭常數 ──
const COVER_SAMPLE_MS = 300;          // 鏡頭 32x32 抽樣間隔（極低耗電）
const LEAN_ROLL_DEG = 20;             // 手機左右側傾 >= 20° 進入探頭
const PEEK_EXPOSE_MS = 1800;          // 開火／開鏡強制露頭持續 1.8 秒
const DEV_CODENAMES = ["chen", "陳易廷"];

const WEAPONS = [
  { id: "pistol", name: "手槍", range: 100, mag: 15, reloadMs: 1000, fireMs: 220, auto: false, minDmg: 1, maxDmg: 30, scopes: [1], baseSpread: 1.6, perShot: 1.9, maxSpread: 6.2, recover: 16 },
  { id: "smg", name: "衝鋒槍", range: 200, mag: 35, reloadMs: 1500, fireMs: 70, auto: true, minDmg: 1, maxDmg: 30, scopes: [1], baseSpread: 4.2, perShot: 1.65, maxSpread: 16.5, recover: 14.5 },
  { id: "rifle", name: "步槍", range: 400, mag: 30, reloadMs: 2000, fireMs: 135, auto: true, minDmg: 25, maxDmg: 70, scopes: [1, 2], baseSpread: 2.4, perShot: 1.75, maxSpread: 12.5, recover: 10.5 },
  { id: "lmg", name: "輕機槍", range: 300, mag: 50, reloadMs: 3000, fireMs: 120, auto: true, minDmg: 25, maxDmg: 70, scopes: [1], baseSpread: 3.6, perShot: 1.4, maxSpread: 14.5, recover: 9.5 },
  { id: "sniper", name: "狙擊槍", range: 800, mag: 5, reloadMs: 4000, fireMs: 900, auto: false, minDmg: 65, maxDmg: 100, scopes: [1, 4, 8], baseSpread: 5.2, perShot: 5.5, maxSpread: 13.5, recover: 8 },
];

function reportBootError(msg) {
  const box = $("boot-error-box");
  if (!box) return;
  box.textContent = `⚠️ ${msg}`;
  box.classList.remove("hidden");
}
function clearBootError() {
  const box = $("boot-error-box");
  if (!box) return;
  box.textContent = "";
  box.classList.add("hidden");
}

window.addEventListener("error", (e) => reportBootError(`偵測到程式錯誤：${e.message || "未知錯誤"} (第 ${e.lineno || "?"} 行)`));
window.addEventListener("unhandledrejection", (e) => reportBootError(`偵測到程式錯誤：${e.reason?.message || String(e.reason || "Promise 錯誤")}`));

const state = {
  inGame: false, mockPassed: false, fbReady: false, fb: null, db: null, auth: null,
  uid: null, sessionId: generateSessionId(), isGoogle: false, codename: "獵鷹-01",
  partyCode: "", partyPass: "", partyKey: "",
  partyJoinedAt: 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,
  inDungeon: false, dungeon: null, dungeonEnemies: [], selectedSiteId: null, lastClaimedRunId: "",
  tutorial: { active: false, step: 0, highlightedEl: null },
  hp: 100, kills: 0, deaths: 0, points: 0, coins: 0, starterClaimed: false, cheatFlags: 0,
  inv: createDefaultInv(), itemCdUntil: createDefaultCd(), activeBuff: null, daily: null, supplyOpen: false,
  rockets: 0, revives: 0, floor: 1, deadUntil: 0,
  shieldOn: false, shieldLockUntil: 0, reviveShieldUntil: 0, leaveShieldUntil: 0,
  riotActive: false, riotHp: RIOT_MAX_HP, riotBrokenUntil: 0, riotPointerId: null,
  prevWeaponIdx: 2, weaponIdx: 2, ammo: WEAPONS.map((w) => w.mag), reloadingUntil: 0,
  scopeIdx: 0, spreadDeg: WEAPONS[2].baseSpread, firing: false, firePointerId: null, lastFireMs: 0,
  rocketEquipped: false, rocketDist: 30, wheelSyncGuardUntil: 0,
  soundStyle: getInitialSoundStyle(),
  flashCount: GRENADE_MAX, smokeCount: GRENADE_MAX, flashRespawnAt: 0, smokeRespawnAt: 0,
  lat: 23.9769, lng: 121.6044, accuracy: 999, hasGps: false, lastGpsSample: null,
  heading: 0, pitch: 0, roll: 0, compassOffset: Number(localStorage.getItem("ar_compass_offset") || 0),
  sensorSrc: "待啟動", hasAbsOrient: false, sensorsBound: false,
  // V9.0 輕量掩體／探頭／開發者測試擴充欄位（不影響既有存檔相容）
  cover: { isLeaning: false, cameraCovered: false, forcePeekUntil: 0, isPeeking: false, lastSampleMs: 0 },
  devMode: false,
  enemies: new Map(), targetsEnabled: false, targets: [], medkits: [],
  flyingGrenades: [], flyingRockets: [], explosions: [], smokes: [], tracers: [],
  flashAlpha: 0, hurtAlpha: 0, smokeFogAlpha: 0,
  lastSyncMs: 0, lastSyncLat: null, lastSyncLng: null, lastPartyHudMs: 0,
  stats: { skipped: 0, batched: 0, gpsDrop: 0 },
  burstQueue: new Map(), burstTimer: null,
  mobHitQueue: new Map(), mobHitTimer: null,
  unsubs: [],
  rankCache: { ts: 0, rows: [] },
  aiEnabled: false, aiModel: null, aiLoading: false, aiBoxes: [], lastAiMs: 0,
  loginTs: 0,
};

// ── V9.0 鏡頭 32x32 貼牆遮蔽抽樣畫布（PVE 專屬斷鎖，PVP 不套用遮鏡頭無敵） ──
const coverSampleCanvas = document.createElement("canvas");
coverSampleCanvas.width = 32;
coverSampleCanvas.height = 32;
const coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });

function updateCoverSystem(now) {
  const cv = state.cover;
  // 1. 每 300ms 抽樣一次相機畫面，判斷是否整機貼近障礙物（極暗或極低對比）
  if (now - cv.lastSampleMs >= COVER_SAMPLE_MS) {
    cv.lastSampleMs = now;
    const video = $("cam-video");
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      try {
        coverSampleCtx.drawImage(video, 0, 0, 32, 32);
        const data = coverSampleCtx.getImageData(0, 0, 32, 32).data;
        let sumLuma = 0, sumDiff = 0, prevLuma = 0;
        const pixels = 32 * 32;
        for (let i = 0; i < data.length; i += 4) {
          const luma = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          sumLuma += luma;
          if (i > 0) sumDiff += Math.abs(luma - prevLuma);
          prevLuma = luma;
        }
        cv.cameraCovered = (sumLuma / pixels) < 26 || (sumDiff / (pixels - 1)) < 4.5;
      } catch (_) {
        cv.cameraCovered = false;
      }
    } else {
      cv.cameraCovered = false;
    }
  }
  // 2. 開火或開鏡時強制維持露頭狀態 1.8 秒，杜絕躲障礙物後無傷盲射
  const isScoped = !state.rocketEquipped && currentZoom() > 1;
  if ((state.firing || isScoped) && (cv.cameraCovered || cv.isLeaning)) {
    cv.forcePeekUntil = now + PEEK_EXPOSE_MS;
  }
  cv.isPeeking = cv.isLeaning || now < cv.forcePeekUntil;
}

function isChenDevAccount() {
  const name = String(state.codename || "").trim().toLowerCase();
  return DEV_CODENAMES.some((k) => name === k || name.includes("chen"));
}

function showToast(text, duration = 2000) {
  const box = $("toast-box");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), duration);
}
function isDungeonSpectating() {
  return Boolean(state.inDungeon && state.dungeon?.spectating);
}

// ── 全螢幕切換 ──
function isFullscreenNow() {
  return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
}
async function toggleFullscreenMode(enable) {
  const chk = $("chk-fullscreen");
  try {
    if (enable) {
      if (!isFullscreenNow()) {
        const root = document.documentElement;
        if (root.requestFullscreen) {
          await root.requestFullscreen({ navigationUI: "hide" }).catch(() => root.requestFullscreen());
        } else if (root.webkitRequestFullscreen) {
          root.webkitRequestFullscreen();
        } else {
          showToast("ℹ️ 目前瀏覽器不支援全螢幕 API，可將網頁「加到主畫面」全螢幕遊玩", 2600);
          if (chk) chk.checked = false;
          return;
        }
      }
      showToast("🖥️ 已切換至全螢幕模式", 1400);
    } else if (isFullscreenNow()) {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      showToast("已退出全螢幕模式", 1400);
    }
  } catch (_) {
    showToast("⚠️ 無法切換全螢幕，請確認瀏覽器權限或改用「加到主畫面」", 2400);
  } finally {
    if (chk) chk.checked = isFullscreenNow();
  }
}

// ── 槍聲風格設定 ──
function setSoundStyle(styleId) {
  if (!saveSoundStyle(styleId)) return;
  state.soundStyle = styleId;
  if ($("sel-sound-style")) $("sel-sound-style").value = styleId;
  renderArmoryStylePills();
}
function renderArmoryStylePills() {
  const wrap = $("armory-sound-styles");
  if (!wrap) return;
  wrap.innerHTML = "";
  SOUND_STYLES.forEach((s) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "style-pill" + (state.soundStyle === s.id ? " active" : "");
    b.textContent = s.label;
    b.addEventListener("click", () => { setSoundStyle(s.id); playGunSound(WEAPONS[state.weaponIdx].id, s.id); });
    wrap.appendChild(b);
  });
}

// ── 小隊管理：交接隊長與退出組隊 ──
function adoptLatestPartyLeader(now = serverNow()) {
  if (!state.inGame || !state.partyKey) return;
  const { leaderUid, leaderUpdatedAt } = resolvePartyLeader(state, ACTIVE_WINDOW_MS, now);
  if (leaderUid && leaderUpdatedAt > (state.partyLeaderUpdatedAt || 0)) {
    const prevLeader = state.partyLeaderUid;
    state.partyLeaderUid = leaderUid;
    state.partyLeaderUpdatedAt = leaderUpdatedAt;
    if (leaderUid === state.uid && prevLeader !== state.uid) {
      showToast("👑 你已接任小隊隊長！", 2200);
    }
    syncSelf(true);
  }
}
function handleTransferPartyLeader(targetUid, targetName) {
  if (!state.inGame || !state.partyKey || !targetUid || targetUid === state.uid) return;
  const now = serverNow();
  const { leaderUid } = resolvePartyLeader(state, ACTIVE_WINDOW_MS, now);
  if (leaderUid !== state.uid) {
    showToast("⚠️ 只有現任隊長可以交接隊長", 1600);
    updatePartyHud(state, ACTIVE_WINDOW_MS, now);
    return;
  }
  const ally = state.enemies.get(targetUid);
  if (!ally || !isAllyPlayer(ally, state)) {
    showToast("⚠️ 找不到該名在線隊員", 1600);
    return;
  }
  state.partyLeaderUid = targetUid;
  state.partyLeaderUpdatedAt = now;
  playTone("hit");
  showToast(`👑 已將隊長交接給 ${targetName || ally.codename || "隊員"}！`, 2200);
  updateHudDom();
  syncSelf(true);
}
function handleLeaveParty() {
  if (!state.inGame || !state.partyKey) return;
  const now = serverNow();
  if (state.inDungeon) { showToast("🔒 副本進行中無法退出組隊", 1800); return; }
  if (now < state.deadUntil) { showToast("💀 陣亡期間無法退出組隊", 1600); return; }

  const oldCode = state.partyCode;
  state.partyCode = ""; state.partyPass = ""; state.partyKey = "";
  state.partyJoinedAt = 0; state.partyLeaderUid = ""; state.partyLeaderUpdatedAt = 0;
  state.firing = false; state.rocketEquipped = false;
  state.shieldOn = true; state.leaveShieldUntil = now + LEAVE_PARTY_SHIELD_MS;

  closeModals(); playTone("hit");
  updateWeaponStrip(); updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
  showToast(`🚪 已退出小隊「${oldCode}」！強制開啟被動保護 30 秒`, 2800);
}

// ── 復活處理（PvP 與副本共用） ──
function applyPvpRevive(hpVal, riotHpVal = null, toastText = "") {
  const now = serverNow();
  state.deadUntil = 0;
  state.hp = clamp(hpVal, 1, 100);
  if (typeof riotHpVal === "number") {
    state.riotHp = clamp(riotHpVal, 0, RIOT_MAX_HP);
    state.riotBrokenUntil = 0;
  }
  state.firing = false; state.rocketEquipped = false;
  state.shieldOn = true; state.reviveShieldUntil = now + REVIVE_SHIELD_MS;
  playTone("hit"); updateWeaponStrip(); updateHudDom(); syncSelf(true);
  if (toastText) showToast(toastText, 2400);
}
function applyDungeonRevive(hpVal, riotHpVal = null, toastText = "") {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg) return;
  const now = serverNow();
  dg.spectating = false; dg.watchingAd = false;
  state.hp = clamp(hpVal, 1, 100);
  if (typeof riotHpVal === "number") {
    state.riotHp = clamp(riotHpVal, 0, RIOT_MAX_HP);
    state.riotBrokenUntil = 0;
  }
  state.firing = false; state.rocketEquipped = false;
  state.shieldOn = false; state.reviveShieldUntil = now + REVIVE_SHIELD_MS;

  if (dg.isHost) {
    const me = dg.members?.get(state.uid);
    if (me) { me.alive = true; me.watchingAd = false; me.lastSeen = now; }
    evaluateHostWipeState(now, true);
  } else if (dg.hostUid) {
    sendHitDoc(dg.hostUid, 0, "__DG_STATE__", { runId: dg.runId, dgState: "alive" });
  }
  playTone("hit"); updateWeaponStrip(); updateHudDom(); syncSelf(true);
  if (toastText) showToast(toastText, 2400);
}
function handleDungeonTicketRevive() {
  if (!isDungeonSpectating() || isAdPlaying()) return;
  if (state.revives <= 0) { showToast("🎟️ 沒有立即復活卷，請至積分商店購買"); return; }
  state.revives -= 1;
  applyDungeonRevive(100, null, "🎟️ 復活成功！滿血重返副本 · 3 秒無敵保護");
}
async function handleDungeonAdRevive() {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || !dg.spectating || isAdPlaying()) return;
  const daily = ensureDailyReset(state);
  if ((daily.adReviveCount || 0) >= AD_REVIVE_DAILY_MAX) {
    showToast(`📺 今日廣告復活次數已用完 (${AD_REVIVE_DAILY_MAX}/${AD_REVIVE_DAILY_MAX})`, 1800);
    updateHudDom(); return;
  }
  const targetRunId = dg.runId;
  const now = serverNow();
  dg.watchingAd = true;
  if (dg.isHost) {
    const me = dg.members?.get(state.uid);
    if (me) { me.watchingAd = true; me.lastSeen = now; }
    evaluateHostWipeState(now, true);
  } else if (dg.hostUid) {
    sendHitDoc(dg.hostUid, 0, "__DG_STATE__", { runId: dg.runId, dgState: "ad" });
  }
  updateHudDom();

  const res = await showRewardedReviveAd();
  if (!state.inGame) return;
  if (!state.inDungeon || !state.dungeon || state.dungeon.runId !== targetRunId) {
    if (res.completed) showToast("ℹ️ 副本已結束，未扣除今日廣告復活次數", 2000);
    updateHudDom(); return;
  }
  if (!res.completed) {
    state.dungeon.watchingAd = false;
    const tNow = serverNow();
    if (state.dungeon.isHost) {
      const me = state.dungeon.members?.get(state.uid);
      if (me) { me.watchingAd = false; me.lastSeen = tNow; }
      evaluateHostWipeState(tNow, true);
    } else if (state.dungeon.hostUid) {
      sendHitDoc(state.dungeon.hostUid, 0, "__DG_STATE__", { runId: targetRunId, dgState: "dead" });
    }
    showToast(`📺 ${res.reason || "未看完廣告，取消復活"}`, 1800);
    updateHudDom(); return;
  }
  const freshDaily = ensureDailyReset(state);
  freshDaily.adReviveCount = (freshDaily.adReviveCount || 0) + 1;
  const remain = Math.max(0, AD_REVIVE_DAILY_MAX - freshDaily.adReviveCount);
  applyDungeonRevive(50, 100, `📺 廣告復活成功！50 HP · 防爆盾 100 · 3 秒無敵（今日剩 ${remain}/${AD_REVIVE_DAILY_MAX}）`);
}
async function handleAdReviveClick() {
  const now = serverNow();
  if (!state.inGame || now >= state.deadUntil || isAdPlaying()) return;
  const daily = ensureDailyReset(state);
  if ((daily.adReviveCount || 0) >= AD_REVIVE_DAILY_MAX) {
    showToast(`📺 今日廣告復活次數已用完 (${AD_REVIVE_DAILY_MAX}/${AD_REVIVE_DAILY_MAX})`, 1800);
    updateHudDom(); return;
  }
  updateHudDom();
  const res = await showRewardedReviveAd();
  if (!state.inGame) return;
  if (!res.completed) { showToast(`📺 ${res.reason || "未看完廣告，取消復活"}`, 1800); updateHudDom(); return; }
  if (serverNow() >= state.deadUntil) { showToast("✅ 倒數已結束，已自動滿血重生（未扣除廣告次數）", 2000); updateHudDom(); return; }
  const freshDaily = ensureDailyReset(state);
  freshDaily.adReviveCount = (freshDaily.adReviveCount || 0) + 1;
  const remain = Math.max(0, AD_REVIVE_DAILY_MAX - freshDaily.adReviveCount);
  applyPvpRevive(50, 100, `📺 廣告復活成功！50 HP · 防爆盾 100 · 強制保護 3 秒（今日剩 ${remain}/${AD_REVIVE_DAILY_MAX}）`);
}

// ── 測試副本狀態快照與還原 ──
function captureTestSnapshot() {
  return {
    hp: state.hp, riotHp: state.riotHp, riotBrokenUntil: state.riotBrokenUntil,
    inv: { ...state.inv }, itemCdUntil: { ...state.itemCdUntil },
    activeBuff: state.activeBuff ? { ...state.activeBuff } : null,
    rockets: state.rockets, flashCount: state.flashCount, flashRespawnAt: state.flashRespawnAt,
    smokeCount: state.smokeCount, smokeRespawnAt: state.smokeRespawnAt, ammo: [...state.ammo],
  };
}
function restoreTestSnapshot(snap) {
  if (!snap) return;
  state.hp = snap.hp; state.riotHp = snap.riotHp; state.riotBrokenUntil = snap.riotBrokenUntil;
  state.inv = normalizeInv(snap.inv);
  state.itemCdUntil = { ...createDefaultCd(), ...snap.itemCdUntil };
  state.activeBuff = snap.activeBuff ? { ...snap.activeBuff } : null;
  state.rockets = snap.rockets;
  state.flashCount = snap.flashCount; state.flashRespawnAt = snap.flashRespawnAt;
  state.smokeCount = snap.smokeCount; state.smokeRespawnAt = snap.smokeRespawnAt;
  if (Array.isArray(snap.ammo) && snap.ammo.length === WEAPONS.length) state.ammo = [...snap.ammo];
  state.reloadingUntil = 0; state.rocketEquipped = false;
  renderSupplyStrip(); updateWeaponStrip();
}

// ── 火箭滾輪測距器 ──
function initRocketWheel() {
  const wheel = $("rocket-wheel");
  if (!wheel) return;
  wheel.innerHTML = "";
  for (let d = ROCKET_MAX_M; d >= ROCKET_MIN_M; d -= ROCKET_WHEEL_STEP) {
    const item = document.createElement("div");
    item.className = "rw-item" + (d <= ROCKET_BLAST_M ? " danger" : "");
    item.dataset.dist = String(d);
    item.textContent = `${d}m`;
    item.addEventListener("click", () => setRocketDist(d, true));
    wheel.appendChild(item);
  }
  let lastSnapped = -1;
  wheel.addEventListener("scroll", () => {
    if (Date.now() < state.wheelSyncGuardUntil) return;
    const totalSteps = (ROCKET_MAX_M - ROCKET_MIN_M) / ROCKET_WHEEL_STEP;
    const dist = ROCKET_MAX_M - clamp(Math.round(wheel.scrollTop / ROCKET_ITEM_H), 0, totalSteps) * ROCKET_WHEEL_STEP;
    if (dist !== lastSnapped) {
      lastSnapped = dist; state.rocketDist = dist; updateRocketWheelVisual(); playTone("tick");
    }
  }, { passive: true });
  wheel.addEventListener("wheel", (e) => {
    e.preventDefault();
    setRocketDist(state.rocketDist + (e.deltaY < 0 ? ROCKET_WHEEL_STEP : -ROCKET_WHEEL_STEP), true);
  }, { passive: false });
  setRocketDist(state.rocketDist, true);
}
function setRocketDist(val, syncScroll = true) {
  state.rocketDist = clamp(Math.round(val), ROCKET_MIN_M, ROCKET_MAX_M);
  updateRocketWheelVisual();
  if (syncScroll) {
    const wheel = $("rocket-wheel");
    if (wheel) {
      state.wheelSyncGuardUntil = Date.now() + 180;
      wheel.scrollTo({ top: ((ROCKET_MAX_M - state.rocketDist) / ROCKET_WHEEL_STEP) * ROCKET_ITEM_H, behavior: "auto" });
    }
  }
}
function updateRocketWheelVisual() {
  const isDanger = state.rocketDist <= ROCKET_BLAST_M;
  $("rocket-wheel-panel")?.classList.toggle("danger", isDanger);
  if ($("rw-readout")) $("rw-readout").textContent = `${state.rocketDist}m`;
  $("rw-warn")?.classList.toggle("hidden", !isDanger);
  const wheel = $("rocket-wheel");
  if (wheel) {
    const nearest = Math.round(state.rocketDist / ROCKET_WHEEL_STEP) * ROCKET_WHEEL_STEP;
    wheel.querySelectorAll(".rw-item").forEach((el) => el.classList.toggle("selected", Number(el.dataset.dist) === nearest));
  }
  if (state.rocketEquipped && $("fire-sub")) {
    $("fire-sub").textContent = isDanger ? `⚠️ ${state.rocketDist}m 自傷` : `發射 (${state.rocketDist}m)`;
  }
}
function toggleRocketEquip(forceOff = false) {
  const now = serverNow();
  if (forceOff || state.rocketEquipped) { state.rocketEquipped = false; updateWeaponStrip(); updateHudDom(); return; }
  if (now < state.deadUntil || isDungeonSpectating()) return;
  const ac = getActionLock(now);
  if (ac.locked) { showToast(ac.toast, 1200); return; }
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟時無法裝備火箭"); return; }
  if (state.riotActive) { showToast("🛡️ 舉盾時僅限使用手槍"); return; }
  if (state.rockets <= 0) { showToast("🚀 沒有火箭彈，請至積分商店購買"); return; }
  state.rocketEquipped = true; state.firing = false; state.scopeIdx = 0;
  updateWeaponStrip(); updateHudDom(); setRocketDist(state.rocketDist, true);
  showToast("🚀 已拿取火箭筒！滑動右側滾輪或點地圖設距", 2000);
}

// ── 1. 反假造定位與同裝置 1 小時鎖定 ──
let mockTimer = null;
function getDeviceLoginLock(now = serverNow()) {
  try {
    const raw = localStorage.getItem(DEVICE_LOCK_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.lockUntil || now >= data.lockUntil) { localStorage.removeItem(DEVICE_LOCK_KEY); return null; }
    return data;
  } catch (_) { return null; }
}
function saveDeviceLoginLock(method, codename, uid, now = serverNow()) {
  try {
    const existing = getDeviceLoginLock(now);
    if (existing && existing.method === method && existing.codename === codename) return;
    localStorage.setItem(DEVICE_LOCK_KEY, JSON.stringify({ method, codename, uid, lockUntil: now + DEVICE_LOCK_MS }));
  } catch (_) {}
}
function refreshDeviceLockUi() {
  const ok = state.mockPassed && state.fbReady;
  const lock = getDeviceLoginLock();
  const nameInput = $("input-codename"), guestBtn = $("btn-guest-login"), googleBtn = $("btn-google-login");
  if (!lock) {
    if (nameInput) { nameInput.readOnly = false; nameInput.style.opacity = "1"; }
    if (guestBtn) { guestBtn.disabled = !ok; guestBtn.textContent = "快速部署至全球戰場（遊客登入）"; }
    if (googleBtn) { googleBtn.disabled = !ok; googleBtn.textContent = "G 使用 Google 帳號同步戰績"; }
    return;
  }
  const leftStr = fmtMMSS(lock.lockUntil - serverNow());
  if (nameInput) { nameInput.value = lock.codename; nameInput.readOnly = true; nameInput.style.opacity = "0.7"; }
  if (guestBtn) {
    guestBtn.disabled = !ok || lock.method !== "guest";
    guestBtn.textContent = lock.method === "guest" ? `繼續以「${lock.codename}」遊客部署（鎖定 ${leftStr}）` : `🔒 遊客登入已鎖定（剩 ${leftStr}）`;
  }
  if (googleBtn) {
    googleBtn.disabled = !ok || lock.method !== "google";
    googleBtn.textContent = lock.method === "google" ? `G 繼續以「${lock.codename}」Google 部署（鎖定 ${leftStr}）` : `🔒 Google 登入已鎖定（剩 ${leftStr}）`;
  }
}
function finishMockCheck(passed, title, sub) {
  if (mockTimer) { clearTimeout(mockTimer); mockTimer = null; }
  const box = $("mock-box");
  if (box) {
    box.classList.remove("checking", "safe", "blocked");
    box.classList.add(passed ? "safe" : "blocked");
  }
  if ($("mock-title")) $("mock-title").textContent = title;
  if ($("mock-sub")) $("mock-sub").textContent = sub;
  state.mockPassed = passed;
  refreshDeviceLockUi();
}
function runAntiMockGpsCheck() {
  try {
    if (mockTimer) clearTimeout(mockTimer);
    state.mockPassed = false; refreshDeviceLockUi();
    const box = $("mock-box");
    if (box) { box.classList.remove("safe", "blocked"); box.classList.add("checking"); }
    if ($("mock-title")) $("mock-title").textContent = "🛡️ 反假造定位檢測：偵測中…";
    if ($("mock-sub")) $("mock-sub").textContent = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";
    mockTimer = setTimeout(() => finishMockCheck(true, "✅ 定位檢測通過（室內備援）", "GPS 訊號較弱，已允許部署並持續於背景修正"), 4000);
    if (!navigator.geolocation) { finishMockCheck(true, "✅ 定位檢測通過（無 GPS 模組）", "瀏覽器未提供定位介面，改用預設測試座標"); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { accuracy: acc, latitude: lat, longitude: lng } = pos.coords;
        if (acc === 0) { finishMockCheck(false, "⛔ 偵測到異常定位 (accuracy=0)", "請關閉模擬定位軟體後點「重新檢測」"); return; }
        const now = Date.now();
        if (state.lastGpsSample) {
          const dt = (now - state.lastGpsSample.ts) / 1000;
          const dm = distMeters(state.lastGpsSample.lat, state.lastGpsSample.lng, lat, lng);
          if (dt > 0.4 && dm >= 60 && (dm / dt) * 3.6 > 180 && acc <= 25) {
            finishMockCheck(false, "⛔ 偵測到異常高速瞬移定位", "疑似假造 GPS，請關閉後重新檢測"); return;
          }
        }
        state.lastGpsSample = { lat, lng, ts: now };
        state.lat = lat; state.lng = lng; state.accuracy = acc; state.hasGps = true;
        finishMockCheck(true, `✅ 反假造定位通過 (±${Math.round(acc)}m)`, "裝置真實訊號驗證完成，可以部署");
      },
      () => finishMockCheck(true, "✅ 定位檢測通過（待授權/室內）", "尚未取得衛星鎖定，進場後將持續嘗試定位"),
      { enableHighAccuracy: true, timeout: 3600, maximumAge: 5000 }
    );
  } catch (err) {
    reportBootError(`反假造定位例外：${err.message}`);
    finishMockCheck(true, "✅ 定位檢測通過（安全降級）", "已啟用防呆模式");
  }
}

// ── 2. Firebase 載入 ──
async function initFirebase() {
  const pill = $("server-pill"), txt = $("server-pill-text");
  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    ]);
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    state.auth = authMod.getAuth(app);
    state.db = fsMod.getFirestore(app);
    state.fb = { ...authMod, ...fsMod };
    state.fbReady = true;
    pill?.classList.add("ok");
    if (txt) txt.textContent = `GLOBAL SERVER ${VERSION} · ONLINE`;
    refreshDeviceLockUi();
  } catch (err) {
    pill?.classList.add("err");
    if (txt) txt.textContent = `GLOBAL SERVER ${VERSION} · OFFLINE`;
    reportBootError(`Firebase 載入失敗：${err.message}`);
  }
}

// ── 3. 感測器（含 V9.0 陀螺儀左右側傾探頭感測） ──
function computeCompassFromEuler(alpha, beta, gamma) {
  const _x = toRad(beta || 0), _y = toRad(gamma || 0), _z = toRad(alpha || 0);
  const cX = Math.cos(_x), sX = Math.sin(_x), cY = Math.cos(_y), sY = Math.sin(_y), cZ = Math.cos(_z), sZ = Math.sin(_z);
  const Vx = -cZ * sY - sZ * sX * cY, Vy = -sZ * sY + cZ * sX * cY, Vz = -cX * cY;
  let heading = toDeg(Math.atan2(Vx, Vy));
  if (heading < 0) heading += 360;
  return { heading, pitch: toDeg(Math.asin(clamp(Vz, -1, 1))) };
}
function handleOrientation(e, isAbs) {
  if (!isAbs && state.hasAbsOrient) return;
  let h = null, p = 0;
  if (typeof e.webkitCompassHeading === "number") {
    h = e.webkitCompassHeading; p = clamp((e.beta || 90) - 90, -75, 75); state.sensorSrc = "iOS Compass";
  } else if (typeof e.alpha === "number") {
    if (isAbs) state.hasAbsOrient = true;
    const res = computeCompassFromEuler(e.alpha, e.beta, e.gamma);
    h = res.heading; p = clamp(res.pitch, -75, 75); state.sensorSrc = isAbs ? "Absolute 3D" : "Relative 3D";
  }
  if (typeof e.gamma === "number" && !Number.isNaN(e.gamma)) {
    state.roll = state.roll + (e.gamma - state.roll) * 0.25;
    state.cover.isLeaning = Math.abs(state.roll) >= LEAN_ROLL_DEG;
  }
  if (h === null || Number.isNaN(h)) return;
  state.heading = normDeg(state.heading + diffDeg(normDeg(h + state.compassOffset), state.heading) * 0.22);
  state.pitch = state.pitch + (p - state.pitch) * 0.22;
}
async function startSensorsAndCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    const video = $("cam-video"); if (video) video.srcObject = stream;
  } catch (_) { showToast("⚠️ 無法開啟後置鏡頭，改為黑底戰術模式"); }
  if (state.sensorsBound) return;
  state.sensorsBound = true;
  try {
    if (typeof DeviceOrientationEvent?.requestPermission === "function") await DeviceOrientationEvent.requestPermission().catch(() => {});
    window.addEventListener("deviceorientationabsolute", (e) => handleOrientation(e, true), true);
    window.addEventListener("deviceorientation", (e) => handleOrientation(e, false), true);
  } catch (_) {}

  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      (pos) => {
        if (state.inGame) {
          const check = evaluateGpsSample(pos);
          if (!check.accept) { state.stats.gpsDrop++; return; }
        }
        const { latitude: lat, longitude: lng, accuracy: acc } = pos.coords;
        if (acc === 0) return;
        if (state.hasGps) {
          const rejectLimit = state.accuracy <= 18 ? 35 : 80;
          if (acc > rejectLimit) { state.stats.gpsDrop++; return; }
          const dm = distMeters(state.lat, state.lng, lat, lng);
          if (dm < 1.2 && acc > 12) return;
          const wNew = 1 / Math.max(acc, 4), wOld = 1 / Math.max(state.accuracy, 4);
          const ratio = clamp(wNew / (wNew + wOld), 0.18, 0.72);
          state.lat += (lat - state.lat) * ratio;
          state.lng += (lng - state.lng) * ratio;
          state.accuracy = state.accuracy * (1 - ratio) + acc * ratio;
        } else {
          state.lat = lat; state.lng = lng; state.accuracy = acc; state.hasGps = true;
          spawnMedkits();
        }
        if (state.inGame && !state.inDungeon) refreshNearbyParkSites(state.lat, state.lng, false);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
  }
}

// ── 4. 雲端同步與通訊通道（搭便車附帶 V9.0 8方向朝向 dir 與探頭 peeking，零額外讀寫） ──
async function syncSelf(force = false, includeServerClock = false) {
  if (!state.inGame || !state.db || !state.uid) return;
  if (!force && document.hidden) { state.stats.skipped++; return; }
  const now = serverNow();
  const elapsed = now - state.lastSyncMs;
  const moved = state.lastSyncLat == null ? 999 : distMeters(state.lastSyncLat, state.lastSyncLng, state.lat, state.lng);
  if (!force) {
    if (moved > 2 && elapsed < SYNC_MOVE_MS) { state.stats.skipped++; return; }
    if (moved <= 2 && elapsed < SYNC_IDLE_MS) { state.stats.skipped++; return; }
  }
  state.lastSyncMs = now; state.lastSyncLat = state.lat; state.lastSyncLng = state.lng;

  const snap = (state.inDungeon && state.dungeon?.isTest) ? state.dungeon.testSnapshot : null;
  const { doc, setDoc, serverTimestamp } = state.fb;
  const payload = {
    uid: state.uid, sessionId: state.sessionId, codename: state.codename,
    partyCode: state.partyCode || "", partyKey: state.partyKey || "",
    partyJoinedAt: state.partyJoinedAt || 0,
    partyLeaderUid: state.partyLeaderUid || "",
    partyLeaderUpdatedAt: state.partyLeaderUpdatedAt || 0,
    inDungeon: Boolean(state.inDungeon),
    lat: state.lat, lng: state.lng, accuracy: Math.round(state.accuracy), floor: state.floor,
    heading: Math.round(state.heading), // V9.0 8方向朝向搭便車同步
    peeking: Boolean(state.cover.isPeeking), // V9.0 探頭露頭狀態同步
    hp: snap ? snap.hp : state.hp,
    kills: state.kills, deaths: state.deaths, points: state.points,
    coins: state.coins, starterClaimed: state.starterClaimed, cheatFlags: state.cheatFlags,
    inv: snap ? snap.inv : state.inv,
    daily: ensureDailyReset(state),
    rockets: snap ? snap.rockets : state.rockets,
    revives: state.revives,
    shieldOn: state.shieldOn, shieldLockUntil: state.shieldLockUntil,
    riotActive: state.riotActive,
    riotHp: snap ? snap.riotHp : state.riotHp,
    riotBrokenUntil: snap ? snap.riotBrokenUntil : state.riotBrokenUntil,
    deadUntil: state.deadUntil, online: true, lastSeenMs: now,
  };
  if (includeServerClock && serverTimestamp) payload.serverClock = serverTimestamp();
  try { await setDoc(doc(state.db, "players", state.uid), payload, { merge: true }); } catch (_) {}
}

function attachListeners() {
  detachListeners();
  const { collection, query, where, onSnapshot, deleteDoc, doc } = state.fb;
  const cutoff = serverNow() - ACTIVE_WINDOW_MS;

  const selfRef = doc(state.db, "players", state.uid);
  state.unsubs.push(onSnapshot(selfRef, (snap) => {
    if (!state.inGame || !snap.exists() || snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
    const d = snap.data();
    if (d?.sessionId && d.sessionId !== state.sessionId) {
      logoutGame(true, "此帳號已在其他裝置登入，你已被強制登出。");
    }
  }, () => {}));

  const qPlayers = query(collection(state.db, "players"), where("lastSeenMs", ">=", cutoff));
  state.unsubs.push(onSnapshot(qPlayers, (snap) => {
    const now = serverNow();
    snap.docChanges().forEach((chg) => {
      const d = chg.doc.data();
      if (!d?.uid || d.uid === state.uid) return;
      if (chg.type === "removed" || !d.online || now - (d.lastSeenMs || 0) > ACTIVE_WINDOW_MS) {
        state.enemies.delete(d.uid); return;
      }
      const prev = state.enemies.get(d.uid);
      state.enemies.set(d.uid, { ...d, dispLat: prev ? prev.dispLat : d.lat, dispLng: prev ? prev.dispLng : d.lng });
    });
    adoptLatestPartyLeader(now);
    updatePartyHud(state, ACTIVE_WINDOW_MS, now);
  }, () => {}));

  const inboxRef = collection(state.db, "players", state.uid, "inbox");
  state.unsubs.push(onSnapshot(inboxRef, (snap) => {
    snap.docChanges().forEach((chg) => {
      if (chg.type !== "added") return;
      const d = chg.doc.data();
      if (validateIncomingHit(d, state, WEAPONS)) applyIncomingHit(d);
      deleteDoc(doc(state.db, "players", state.uid, "inbox", chg.doc.id)).catch(() => {});
    });
  }, () => {}));

  const qEvents = query(collection(state.db, "events"), where("ts", ">=", state.loginTs - 18000));
  state.unsubs.push(onSnapshot(qEvents, (snap) => {
    snap.docChanges().forEach((chg) => {
      if (chg.type !== "added") return;
      const ev = chg.doc.data();
      if (!ev || ev.from === state.uid) return;
      handleRemoteEvent(ev);
    });
  }, () => {}));

  attachDungeonSlotListener(state.db, state.fb);
}
function detachListeners() {
  state.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubs = [];
  detachDungeonSlotListener();
}

function queueHitToEnemy(targetUid, dmg, weaponName, isBurst, isLethal, extra = null) {
  if (!state.db) return;
  if (!isBurst || isLethal || extra) { sendHitDoc(targetUid, dmg, weaponName, extra); return; }
  const prev = state.burstQueue.get(targetUid) || { dmg: 0, weaponName, count: 0 };
  prev.dmg += dmg; prev.count += 1;
  state.burstQueue.set(targetUid, prev);
  if (prev.count > 1) state.stats.batched++;
  if (!state.burstTimer) state.burstTimer = setTimeout(flushBurstQueue, BURST_FLUSH_MS);
}
function flushBurstQueue() {
  if (state.burstTimer) { clearTimeout(state.burstTimer); state.burstTimer = null; }
  state.burstQueue.forEach((v, targetUid) => sendHitDoc(targetUid, v.dmg, v.weaponName));
  state.burstQueue.clear();
}
function queueMobHitToHost(mobId, dmg, immediate = false) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || dg.isHost || !dg.hostUid || !mobId) return;
  const d = Math.round(clamp(dmg, 1, 350));
  if (immediate) { sendHitDoc(dg.hostUid, d, "__MOB_HIT__", { runId: dg.runId, mobId }); return; }
  const prev = state.mobHitQueue.get(mobId) || { dmg: 0, count: 0 };
  if (prev.dmg + d > 350) {
    sendHitDoc(dg.hostUid, prev.dmg, "__MOB_HIT__", { runId: dg.runId, mobId });
    state.mobHitQueue.set(mobId, { dmg: d, count: 1 });
  } else {
    prev.dmg += d; prev.count += 1;
    state.mobHitQueue.set(mobId, prev);
    if (prev.count > 1) state.stats.batched++;
  }
  if (!state.mobHitTimer) state.mobHitTimer = setTimeout(flushMobHitQueue, MOB_HIT_FLUSH_MS);
}
function flushMobHitQueue() {
  if (state.mobHitTimer) { clearTimeout(state.mobHitTimer); state.mobHitTimer = null; }
  const dg = state.dungeon;
  if (state.inDungeon && dg && !dg.isHost && dg.hostUid) {
    state.mobHitQueue.forEach((v, mobId) => {
      if (v.dmg > 0) sendHitDoc(dg.hostUid, Math.min(350, v.dmg), "__MOB_HIT__", { runId: dg.runId, mobId });
    });
  }
  state.mobHitQueue.clear();
}
async function sendHitDoc(targetUid, dmg, weaponName, extra = null) {
  try {
    const { collection, addDoc } = state.fb;
    const docData = {
      from: state.uid, fromName: state.codename, partyKey: state.partyKey || "",
      dmg: Math.round(clamp(dmg, 0, 350)), weaponName, ts: serverNow(),
    };
    if (extra && typeof extra === "object") Object.assign(docData, extra);
    await addDoc(collection(state.db, "players", targetUid, "inbox"), docData);
  } catch (_) {}
}
async function broadcastEvent(payload) {
  try {
    const { collection, addDoc } = state.fb;
    await addDoc(collection(state.db, "events"), {
      ...payload, from: state.uid, fromName: state.codename, partyKey: state.partyKey || "", ts: serverNow(),
    });
  } catch (_) {}
}
// ================= PART 1 END (請接續貼上 PART 2) =================
// ================= PART 2 START =================

// ── 5. 收件匣與傷害結算（含 V9.0 PVE貼牆斷鎖 與 PVP探頭露頭判定） ──
function handleCoopInboxEvent(hit) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg) return;
  if (hit.runId && dg.runId && hit.runId !== dg.runId) return;
  const now = serverNow();

  if (hit.weaponName === "__MOB_ATK__") {
    if (dg.isHost || hit.from !== dg.hostUid || dg.spectating) return;
    if (hit.isSplash) {
      state.explosions.push({ lat: Number(hit.lat || state.lat), lng: Number(hit.lng || state.lng), startMs: now, endMs: now + 460 });
      playTone("boom");
    }
    let finalDmg = Number(hit.dmg || 0);
    if (hit.isUlt && state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
      finalDmg = Math.max(1, Math.round(finalDmg * 0.2));
    }
    applyIncomingHit({
      from: hit.from,
      fromName: hit.mobName || "副本敵軍",
      dmg: finalDmg,
      weaponName: hit.isUlt ? "首領重擊" : (hit.isSplash ? "敵軍手榴彈" : "副本武器"),
      isMob: true,
    });
    return;
  }
  if (!dg.isHost) return;

  if (hit.weaponName === "__DG_JOIN__") {
    const uid = hit.from, name = hit.fromName || "隊友", existed = dg.members.has(uid);
    dg.members.set(uid, { uid, name, alive: true, watchingAd: false, lastSeen: now });
    const newCount = dg.members.size;
    if (!existed && newCount > dg.teamCount) {
      rescaleMobsForTeamCount(state.dungeonEnemies, dg.teamCount, newCount);
      dg.teamCount = newCount;
      showToast(`👥 ${name} 加入共鬥！（目前 ${newCount} 人，怪物強度同步提升）`, 2200);
    } else if (!existed) {
      showToast(`👥 ${name} 加入共鬥！`, 1800);
    }
    evaluateHostWipeState(now, true);
    return;
  }
  if (hit.weaponName === "__DG_LEAVE__") {
    if (dg.members.delete(hit.from)) { showToast(`🚪 ${hit.fromName || "隊友"} 已離開副本`, 1600); evaluateHostWipeState(now, true); }
    return;
  }
  if (hit.weaponName === "__DG_STATE__") {
    let m = dg.members.get(hit.from);
    if (!m) { m = { uid: hit.from, name: hit.fromName || "隊友", alive: true, watchingAd: false, lastSeen: now }; dg.members.set(hit.from, m); }
    m.lastSeen = now;
    if (hit.dgState === "dead") { m.alive = false; m.watchingAd = false; showToast(`💀 隊友 ${m.name} 倒地觀戰中！`, 1800); }
    else if (hit.dgState === "ad") { m.alive = false; m.watchingAd = true; showToast(`📺 隊友 ${m.name} 正在看廣告復活（倒數暫停）`, 2000); }
    else if (hit.dgState === "alive") { m.alive = true; m.watchingAd = false; showToast(`✨ 隊友 ${m.name} 已復活重返戰鬥！`, 1800); }
    evaluateHostWipeState(now, true);
    return;
  }
  if (hit.weaponName === "__MOB_HIT__") {
    const mob = state.dungeonEnemies.find((x) => x.id === hit.mobId);
    if (!mob || mob.hp <= 0) return;
    if (damageDungeonMob(mob, Number(hit.dmg || 0), hit.from).killed) dg.forceSync = true;
    return;
  }
  if (hit.weaponName === "__MOB_STUN__") {
    const slat = Number(hit.lat), slng = Number(hit.lng);
    if (!Number.isFinite(slat) || !Number.isFinite(slng)) return;
    let stunnedAny = false;
    state.dungeonEnemies.forEach((mob) => {
      if (mob.hp > 0 && distMeters(slat, slng, mob.lat, mob.lng) <= GRENADE_RANGE_M && now >= (mob.stunUntil || 0)) {
        mob.stunUntil = now + 4000; mob.chargeEndAt = 0; mob.dashUntil = 0; stunnedAny = true;
      }
    });
    if (stunnedAny) { showToast(`⚡ 隊友 ${hit.fromName || "隊員"} 閃光彈暈眩敵軍 4 秒！`, 1800); dg.forceSync = true; }
  }
}

function applyIncomingHit(hit) {
  const now = serverNow();
  if (["__DG_JOIN__", "__DG_LEAVE__", "__DG_STATE__", "__MOB_HIT__", "__MOB_STUN__", "__MOB_ATK__"].includes(hit.weaponName)) {
    handleCoopInboxEvent(hit); return;
  }
  if (hit.weaponName === "__KILL_CONFIRM__") {
    state.kills += 1; state.points += 3;
    const allies = getOnlineAllies(state, ACTIVE_WINDOW_MS, now);
    const teamCount = 1 + allies.length;
    const share = calcKillCoinSplit(KILL_COIN_REWARD, teamCount);
    state.coins += share;
    allies.forEach((a) => { if (share > 0) sendHitDoc(a.uid, share, "__PARTY_COIN__"); });
    if (now >= state.leaveShieldUntil) { state.shieldOn = false; state.reviveShieldUntil = 0; }
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_KILL_LOCK_MS);
    showToast(allies.length > 0 ? `🎯 擊殺確認！積分 +3 · 🪙 +${share} 幣（${teamCount}人平分）` : `🎯 擊殺確認！積分 +3 · 🪙 +${share} 幣`, 2600);
    updateHudDom(); syncSelf(true); return;
  }
  if (hit.weaponName === "__PARTY_COIN__") {
    if (!state.partyKey) return;
    const fromAlly = (hit.partyKey && hit.partyKey === state.partyKey) || isAllyUid(hit.from, state);
    if (!fromAlly) return;
    const share = clamp(Math.round(Number(hit.dmg || 0)), 0, KILL_COIN_REWARD);
    if (share <= 0) return;
    state.coins += share;
    showToast(`🪙 隊友 ${hit.fromName || "隊員"} 擊殺平分 +${share} 遊戲幣`, 2400);
    updateHudDom(); syncSelf(true); return;
  }
  if (!hit.isSelf && !hit.isMob && state.inDungeon) return;
  if (!hit.isSelf && !hit.isMob && state.partyKey) {
    if ((hit.partyKey && hit.partyKey === state.partyKey) || isAllyUid(hit.from, state)) return;
  }
  if (now < state.deadUntil || isDungeonSpectating()) return;
  if (hit.isMob && now < state.reviveShieldUntil) return;
  if (state.shieldOn && !hit.isMob) { showToast(`🛡️ 保護裝置抵擋了 ${hit.fromName || "敵人"} 的攻擊`); return; }

  // V9.0 PVE 貼牆鏡頭遮蔽：整機貼近牆壁/樹幹且未探頭開火時，免疫一般副本槍火
  if (hit.isMob && state.cover.cameraCovered && !state.cover.isPeeking && hit.weaponName === "副本武器") {
    return;
  }
  // V9.0 探頭狀態下（只露頭）：軀幹射擊由掩體擋下，僅露頭位置吃暴擊傷害
  if (!hit.isSelf && state.cover.isPeeking && hit.hitPart && hit.hitPart !== "head") {
    showToast("🧱 掩體擋下軀幹射擊，小心露頭爆頭！", 1200);
    return;
  }

  let dmg = Number(hit.dmg || 0);
  if (dmg <= 0) return;
  if (!hit.isSelf && !hit.isMob) state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);

  if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const absorbed = Math.min(state.riotHp, dmg);
    state.riotHp -= absorbed; dmg -= absorbed;
    if (state.riotHp <= 0) {
      state.riotHp = 0; state.riotBrokenUntil = now + RIOT_RESET_MS;
      releaseRiotShield(); showToast("💥 防爆盾破甲！2 分鐘後重置"); playTone("boom");
    } else {
      showToast(`🛡️ 防爆盾吸收 ${absorbed} 傷害（剩 ${state.riotHp}）`, 1000);
    }
  }
  if (dmg > 0) {
    state.hp = Math.max(0, state.hp - dmg);
    state.hurtAlpha = 0.85;
    if (!hit.isMob && isTacMapOpen() && state.hp > 0) showMapAlert(`⚠️ 遭 ${hit.fromName || "敵人"} 攻擊 (-${dmg} HP)！點此立即返回戰場`);
    if (hit.isSelf && state.hp > 0) showToast(`💥 火箭過近誤傷自己 -${dmg} HP！`, 1800);
    if (state.hp <= 0) {
      if (state.inDungeon && state.dungeon) {
        if (state.dungeon.isTest) {
          failDungeonRun("💀 測試副本陣亡！已退出並還原進場前血量、護盾與道具", false);
          return;
        }
        enterDungeonSpectate(now);
        return;
      }
      state.deaths += 1; state.deadUntil = now + RESPAWN_MS;
      state.shieldOn = false; state.reviveShieldUntil = 0; state.leaveShieldUntil = 0; state.rocketEquipped = false;
      if (state.activeBuff) { state.itemCdUntil[state.activeBuff.id] = now + ADRENALINE_COOLDOWN_MS; state.activeBuff = null; }
      releaseRiotShield(); closeTacMap();
      showToast(hit.isSelf ? "💀 你被自己的火箭炸倒了！" : `💀 你被 ${hit.fromName || "敵人"} 擊倒！`);
      if (!hit.isSelf && hit.from && hit.from !== state.uid) sendHitDoc(hit.from, 0, "__KILL_CONFIRM__");
    }
  }
  updateHudDom(); syncSelf(true);
}

// ── 6. 地區副本與組隊共鬥 ──
function syncDungeonMapMarkers() {
  if (!state.inGame) return;
  setDungeonMarkers(buildDungeonMapMarkers(state, (site) => { closeTacMap(); openDungeonModal(site.id); }, serverNow()));
}
function enterDungeonSpectate(now = serverNow()) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || dg.spectating) return;
  dg.spectating = true; dg.watchingAd = false;
  state.hp = 0; state.firing = false; state.rocketEquipped = false; state.supplyOpen = false;
  releaseRiotShield(); closeTacMap(); closeModals();
  if (dg.isHost) {
    const me = dg.members?.get(state.uid);
    if (me) { me.alive = false; me.watchingAd = false; me.lastSeen = now; }
    evaluateHostWipeState(now, true);
  } else if (dg.hostUid) {
    sendHitDoc(dg.hostUid, 0, "__DG_STATE__", { runId: dg.runId, dgState: "dead" });
  }
  showToast("💀 你已倒地！可觀戰或使用復活卷／看廣告復活", 2400);
  updateHudDom(); syncSelf(true);
}
function evaluateHostWipeState(now = serverNow(), pushNow = false) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || !dg.isHost) return;
  const members = [...(dg.members?.values() || [])];
  const anyAlive = members.some((m) => m.alive);
  const adWatcher = members.find((m) => m.watchingAd);
  if (anyAlive) { dg.wipeDeadline = 0; dg.wipePausedBy = ""; }
  else if (adWatcher) { dg.wipeDeadline = 0; dg.wipePausedBy = adWatcher.name || "隊友"; }
  else { dg.wipePausedBy = ""; if (!dg.wipeDeadline) dg.wipeDeadline = now + DUNGEON_WIPE_MS; }
  if (pushNow) { dg.forceSync = true; pushHostSlotSync(now); }
}
function pushHostSlotSync(now = serverNow()) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || !dg.isHost || dg.isTest || dg.site?.isAirdrop) return;
  dg.lastSyncMs = now; dg.forceSync = false;
  syncHostSlotState(state.db, state.fb, dg.site, {
    runId: dg.runId, wave: dg.wave, maxWaves: dg.maxWaves, teamCount: dg.teamCount,
    participants: [...(dg.members?.keys() || [state.uid])],
    mobs: serializeMobs(state.dungeonEnemies),
    wipeDeadline: dg.wipeDeadline || 0, wipePausedBy: dg.wipePausedBy || "",
  });
}
function handleDungeonSlotUpdate(siteId, slot) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || dg.isHost || dg.site?.id !== siteId) return;
  const now = serverNow();
  if (!slot) { exitCoopMemberLocal("ℹ️ 副本場地已關閉，已返回戰場"); return; }
  if (slot.clearedRunId && slot.clearedRunId === dg.runId) { settleCoopMemberVictory(slot); return; }
  if (slot.failedRunId && slot.failedRunId === dg.runId) {
    exitCoopMemberLocal(slot.failReason || `💀 副本挑戰失敗，全隊撤出（據點冷卻 ${Math.round(getFailCooldownMs(dg.difficulty) / 60000)} 分鐘）`);
    return;
  }
  if (slot.status !== "active" || (slot.runId && slot.runId !== dg.runId)) { exitCoopMemberLocal("ℹ️ 本場共鬥副本已結束"); return; }
  dg.lastHostUpdateMs = now;
  if (typeof slot.wave === "number" && slot.wave !== dg.wave) { dg.wave = slot.wave; showToast(`📡 第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 1800); }
  dg.teamCount = Math.max(1, Number(slot.teamCount || dg.teamCount));
  dg.wipeDeadline = Number(slot.wipeDeadline || 0);
  dg.wipePausedBy = String(slot.wipePausedBy || "");
  if (Array.isArray(slot.mobs)) state.dungeonEnemies = deserializeMobs(slot.mobs, state.dungeonEnemies);
}
function settleCoopMemberVictory(slot) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg) return;
  const { runId, modeId, difficulty } = dg;
  cancelActiveAd(); flushMobHitQueue();
  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  if (state.hp <= 0) state.hp = 10;
  $("boss-warn-banner")?.classList.add("hidden");
  if (state.lastClaimedRunId !== runId) {
    state.lastClaimedRunId = runId;
    const rew = getModeReward(modeId, difficulty, slot.leaderUid === state.uid);
    state.coins += rew.coins;
    if (rew.pts > 0) state.points += rew.pts;
    let drops = [];
    if (rew.dropMax > 0) {
      drops = rollRandomDropItems(rew.dropMin, rew.dropMax);
      drops.forEach((it) => { state.inv[it.id] = (state.inv[it.id] || 0) + 1; });
    }
    renderSupplyStrip();
    const ptStr = rew.pts > 0 ? ` · 🏆 +${rew.pts} 分` : "";
    const dropStr = drops.length > 0 ? ` · 獲得 ${drops.map((x) => `${x.icon}${x.name}`).join("、")}` : "";
    showToast(`🎉 共鬥通關！🪙 +${rew.coins} 幣${ptStr}${dropStr}`, 3400);
    playTone("hit");
  }
  updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
}
function exitCoopMemberLocal(reasonText = "", notifyHost = false) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg) return;
  if (notifyHost && !dg.isHost && dg.hostUid) sendHitDoc(dg.hostUid, 0, "__DG_LEAVE__", { runId: dg.runId });
  cancelActiveAd(); flushMobHitQueue();
  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  if (state.hp <= 0) state.hp = 10;
  state.firing = false; state.rocketEquipped = false;
  releaseRiotShield(); $("boss-warn-banner")?.classList.add("hidden");
  if (reasonText) showToast(reasonText, 2600);
  updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
}

function openDungeonModal(siteId) {
  const site = getSiteById(siteId);
  if (!site) return;
  state.selectedSiteId = site.id;
  const now = serverNow();
  const variant = getSiteVariant(site, now);
  const vClass = site.isAirdrop ? "v-airdrop" : `v-${variant.id}`;
  const isHell = !site.isAirdrop && variant.difficulty === "hell";
  const isTest = Boolean(site.isTest);
  const dist = Math.round(distMeters(state.lat, state.lng, site.lat, site.lng));

  if ($("dg-site-card")) $("dg-site-card").className = `dg-site-card ${vClass}`;
  if ($("dg-variant-badge")) { $("dg-variant-badge").className = `dg-variant-badge ${vClass}`; $("dg-variant-badge").textContent = `${variant.icon} ${variant.label}`; }
  if ($("dg-rotation-info")) {
    $("dg-rotation-info").textContent = site.isAirdrop ? `限時 ${Math.max(1, Math.ceil(((site.expiresAt || 0) - now) / 60000))}m` : (isTest ? "免冷卻·測試" : `輪替 ${fmtDuration(getNextRotationMs(now))}`);
  }
  if ($("dg-modal-title")) $("dg-modal-title").textContent = site.isAirdrop ? `${site.icon} 高價值空投事件` : (isTest ? "🧪 室內測試副本" : `${variant.icon} 地區副本據點`);
  if ($("dg-site-name")) $("dg-site-name").textContent = site.name;

  const stBox = $("dg-site-status"), keyRow = $("dg-key-row"), joinBtn = $("btn-dg-join"), startBtn = $("btn-dg-start"), keyBtn = $("btn-dg-start-key");
  joinBtn?.classList.add("hidden"); startBtn?.classList.remove("hidden");

  if (site.isAirdrop) {
    const remMin = Math.max(1, Math.ceil(((site.expiresAt || 0) - now) / 60000));
    if ($("dg-site-meta")) $("dg-site-meta").textContent = `${site.category} · 距離 ${dist}m · 剩餘 ${remMin} 分鐘`;
    keyRow?.classList.add("hidden"); keyBtn?.classList.add("hidden");
    if (stBox) { stBox.className = "dg-site-status"; stBox.textContent = dist <= AIRDROP_TRIGGER_M ? "✅ 可直接開戰清守衛" : `⚠️ 需走近至 ${AIRDROP_TRIGGER_M}m 內（目前 ${dist}m）`; }
    if (startBtn) { startBtn.className = "btn-primary"; startBtn.disabled = dist > AIRDROP_TRIGGER_M; startBtn.textContent = variant.difficulty === "hard" ? "🔥 挑戰紅箱守衛（困難）" : "📦 挑戰空投守衛（普通）"; }
    renderDungeonRewardPreview(variant, false); openModal("modal-dungeon"); return;
  }

  const inPvpLock = now < (state.shieldLockUntil || 0);
  if (isTest) {
    if ($("dg-site-meta")) $("dg-site-meta").textContent = `測試據點 · 距離 ${dist}m · 無冷卻 · 不計獎勵 · 結束還原狀態與道具`;
    keyRow?.classList.add("hidden"); keyBtn?.classList.add("hidden");
    if (stBox) { stBox.className = "dg-site-status"; stBox.textContent = inPvpLock ? `🔒 PvP 交戰鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}）` : "✅ 測試模式：免冷卻、免鑰匙，可隨時反覆練習"; }
    if (startBtn) { startBtn.className = isHell ? "btn-hell" : "btn-primary"; startBtn.disabled = inPvpLock; startBtn.textContent = isHell ? "🔥 開始測試地獄副本（不計獎勵）" : "🧪 開始測試副本（不計獎勵）"; }
    renderDungeonRewardPreview(variant, true); openModal("modal-dungeon"); return;
  }

  const keyMeta = getRequiredKeyMeta(variant.difficulty);
  const ownedKeys = Number(state.inv?.[keyMeta.keyId] || 0);
  if ($("dg-site-meta")) $("dg-site-meta").textContent = `${site.category} · 距離 ${dist}m · 限 1 隊 · 通關冷卻 ${keyMeta.cdHours}h / 失敗 ${keyMeta.failMin}m`;
  if ($("dg-key-label")) $("dg-key-label").innerHTML = `${keyMeta.icon} 持有${keyMeta.name}：<b id="dg-key-count">${ownedKeys}</b> 把`;
  if ($("dg-key-hint")) $("dg-key-hint").textContent = `可跳過通關 ${keyMeta.cdHours}h / 失敗 ${keyMeta.failMin}m 冷卻`;
  keyRow?.classList.toggle("is-hell", isHell);

  const joinInfo = canJoinActiveSlot(site, state, now);
  if (joinInfo.hasTeamSlot) {
    const curN = Math.max(1, Number(joinInfo.slot?.teamCount || 1));
    if (stBox) {
      stBox.className = "dg-site-status is-joinable";
      stBox.textContent = joinInfo.ok ? `👥 隊長 ${joinInfo.slot?.ownerName || "隊友"} 正在挑戰（目前 ${curN} 人 · 第 ${joinInfo.slot?.wave || 1} 波）` : `⚠️ ${joinInfo.error}`;
    }
    keyRow?.classList.add("hidden"); keyBtn?.classList.add("hidden"); startBtn?.classList.add("hidden");
    if (joinBtn) { joinBtn.classList.remove("hidden"); joinBtn.disabled = !joinInfo.ok; joinBtn.textContent = `👥 加入 ${joinInfo.slot?.ownerName || "隊友"} 共鬥（免扣鑰匙）`; }
    renderDungeonRewardPreview(variant, false); openModal("modal-dungeon"); return;
  }

  const slotSt = getSiteStatus(site, state, now);
  const tooFar = dist > SITE_TRIGGER_M;
  if (slotSt.status === "active" && !slotSt.isMine) {
    if (stBox) { stBox.className = "dg-site-status is-active"; stBox.textContent = `🔒 ${slotSt.ownerLabel} 正在挑戰此場地（${fmtMMSS(slotSt.expiresLeftMs)} 後超時釋放）`; }
    keyRow?.classList.add("hidden"); keyBtn?.classList.add("hidden");
    if (startBtn) { startBtn.className = "btn-primary"; startBtn.disabled = true; startBtn.textContent = "場地已被佔用"; }
  } else if (slotSt.status === "cooldown") {
    if (stBox) { stBox.className = "dg-site-status is-cooldown"; stBox.textContent = `⏳ 場地冷卻中（剩 ${fmtDuration(slotSt.cooldownLeftMs)}）`; }
    keyRow?.classList.remove("hidden");
    if (keyBtn) {
      keyBtn.className = isHell ? "btn-hell" : "btn-gold";
      keyBtn.disabled = inPvpLock || tooFar || ownedKeys <= 0;
      keyBtn.textContent = ownedKeys > 0 ? `${keyMeta.icon} 消耗 1 把${keyMeta.name}立即開打（剩 ${ownedKeys} 把）` : `${keyMeta.icon} ${keyMeta.name}不足（商店 ${keyMeta.price} 幣購買）`;
    }
    if (startBtn) { startBtn.className = "btn-primary"; startBtn.disabled = true; startBtn.textContent = "場地冷卻中"; }
  } else {
    if (stBox) { stBox.className = "dg-site-status"; stBox.textContent = inPvpLock ? `🔒 PvP 交戰鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}）` : (tooFar ? `⚠️ 需走近至 ${SITE_TRIGGER_M}m 內（目前 ${dist}m）` : "✅ 場地空閒，可立即開啟"); }
    keyRow?.classList.add("hidden"); keyBtn?.classList.add("hidden");
    if (startBtn) { startBtn.className = isHell ? "btn-hell" : "btn-primary"; startBtn.disabled = inPvpLock || tooFar; startBtn.textContent = isHell ? "🔥 開始挑戰地獄副本" : "開始挑戰副本"; }
  }
  renderDungeonRewardPreview(variant, false); openModal("modal-dungeon");
}

function renderDungeonRewardPreview(variant, isTest = false) {
  const box = $("dg-reward-box");
  if (!box || !variant) return;
  const mode = DUNGEON_MODES[variant.modeId];
  const bossTip = variant.difficulty === "hell" ? `<div class="muted">⚠️ 地獄首領：3,000 HP + 1,000 甲｜大招 95 傷（必舉盾或閃光斷招）</div>` : "";
  if (isTest) {
    box.innerHTML = `<div><b>🧪 測試模式（無獎勵／免懲罰）</b>：通關與清怪<b>不會獲得</b>任何遊戲幣、積分或補給物資。</div><div class="muted">無論通關、死亡或撤退，結束後自動還原進場前的<b>血量、防爆盾與所有消耗道具</b>。</div>${bossTip}`;
    return;
  }
  const rew = getModeReward(variant.modeId, variant.difficulty, true);
  const rRaw = mode?.rewards?.[variant.difficulty] || mode?.rewards?.normal;
  const dropText = rew.dropMax > 0 ? `清怪與通關隨機掉落 <b>${rew.dropMin}～${rew.dropMax}</b> 件補給道具` : (variant.modeId === "boss" ? `隊員通關另得 <b>+${rRaw?.memberPts || 0}</b> 積分` : "無額外道具掉落");
  const ptsText = rew.pts > 0 ? ` · 隊長/單人 <b>+${rew.pts}</b> 積分` : "";
  box.innerHTML = `<div><b>${variant.icon} ${mode.name}（${variant.diffName}）</b>：通關每人 <b>+${rew.coins}</b> 遊戲幣${ptsText}</div><div class="muted">${dropText} · ${mode.desc}</div>${bossTip}`;
}

async function startDungeonRun(useKey = false) {
  const site = getSiteById(state.selectedSiteId);
  if (!site) return;
  const now = serverNow(), variant = getSiteVariant(site, now);
  const { modeId, difficulty } = variant, isTest = Boolean(site.isTest);
  const claim = await tryClaimSiteSlot(state.db, state.fb, site, modeId, difficulty, isTest ? false : useKey, state);
  if (!claim.ok) { showToast(`⚠️ ${claim.error}`, 2400); return; }

  if (!isTest && claim.consumedKey) {
    const keyMeta = getRequiredKeyMeta(difficulty);
    const kId = claim.consumedKeyId || keyMeta.keyId;
    state.inv[kId] = Math.max(0, (state.inv[kId] || 0) - 1);
    renderSupplyStrip(); showToast(`${keyMeta.icon} 已消耗 1 把${keyMeta.name}跳過冷卻！`, 1800);
  }
  const startNow = serverNow(), mode = DUNGEON_MODES[modeId];
  const testSnapshot = isTest ? captureTestSnapshot() : null;
  const members = new Map([[state.uid, { uid: state.uid, name: state.codename, alive: true, watchingAd: false, lastSeen: startNow }]]);

  state.inDungeon = true; state.shieldOn = false; state.reviveShieldUntil = 0; state.leaveShieldUntil = 0; state.rocketEquipped = false;
  state.dungeon = {
    isHost: true, hostUid: state.uid, runId: claim.runId, site, isTest, testSnapshot, variant, modeId, difficulty,
    wave: 1, maxWaves: mode.waves, teamCount: 1, members,
    consumedKey: isTest ? false : claim.consumedKey, prevCooldownUntil: isTest ? 0 : claim.prevCooldownUntil,
    lootReady: false, dropsEarned: 0, oobUntil: 0, spectating: false, watchingAd: false,
    wipeDeadline: 0, wipePausedBy: "", lastSyncMs: 0, forceSync: true,
  };
  state.dungeonEnemies = buildWaveMobs(modeId, difficulty, 1, site.lat, site.lng, 1, state.floor, startNow);
  pushHostSlotSync(startNow); closeModals(); closeTacMap();
  updateWeaponStrip(); updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
  showToast(isTest ? `🧪 進入測試「${variant.label}」（免懲罰·不計獎勵·結束全還原）` : `${variant.icon} 進入「${site.name}」${variant.label}！（同隊 80m 內可隨時加入共鬥）`, 2600);
}

async function joinCoopDungeon() {
  const site = getSiteById(state.selectedSiteId);
  if (!site) return;
  const now = serverNow(), check = canJoinActiveSlot(site, state, now);
  if (!check.ok || !check.slot) { showToast(`⚠️ ${check.error || "目前無法加入此共鬥場地"}`, 2200); return; }
  const slot = check.slot, variant = getSiteVariant(site, now);
  const modeId = slot.mode || variant.modeId, difficulty = slot.difficulty || variant.difficulty;
  const mode = DUNGEON_MODES[modeId] || DUNGEON_MODES.tower;

  state.inDungeon = true; state.shieldOn = false; state.reviveShieldUntil = 0; state.leaveShieldUntil = 0; state.rocketEquipped = false;
  state.dungeon = {
    isHost: false, hostUid: slot.ownerUid, hostName: slot.ownerName || "隊長", runId: slot.runId || "",
    site, isTest: false, testSnapshot: null, variant, modeId, difficulty,
    wave: Number(slot.wave || 1), maxWaves: Number(slot.maxWaves || mode.waves),
    teamCount: Math.max(2, Number(slot.teamCount || 1) + 1),
    lootReady: false, dropsEarned: 0, oobUntil: 0, spectating: false, watchingAd: false,
    wipeDeadline: Number(slot.wipeDeadline || 0), wipePausedBy: String(slot.wipePausedBy || ""), lastHostUpdateMs: now,
  };
  state.dungeonEnemies = deserializeMobs(slot.mobs || [], []);
  await sendHitDoc(slot.ownerUid, 0, "__DG_JOIN__", { runId: slot.runId || "" });
  closeModals(); closeTacMap(); updateWeaponStrip(); updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
  showToast(`👥 已加入 ${slot.ownerName || "隊長"} 的「${site.name}」共鬥副本！`, 2400);
}

async function finishDungeonRun(cleared, reasonText = "", applyFailPenalty = false) {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg) return;
  if (!dg.isHost) { exitCoopMemberLocal(reasonText, true); return; }

  const site = dg.site, isTest = Boolean(dg.isTest || site?.isTest), snap = dg.testSnapshot;
  const wasHardAirdrop = site.isAirdrop && dg.difficulty === "hard";
  const participants = [...(dg.members?.keys() || [state.uid])];
  const failedPenalty = !cleared && !isTest && !site.isAirdrop && applyFailPenalty;
  const cdMin = Math.round(getFailCooldownMs(dg.difficulty) / 60000);
  const finalFailMsg = failedPenalty ? `${reasonText || "💀 副本挑戰失敗"}（據點冷卻 ${cdMin} 分鐘，可用鑰匙跳過）` : reasonText;

  cancelActiveAd();
  state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
  $("boss-warn-banner")?.classList.add("hidden");

  if (!site.isAirdrop) {
    await releaseSiteSlot(state.db, state.fb, site, state, isTest ? false : cleared, dg.prevCooldownUntil, dg.difficulty, {
      runId: dg.runId, participants, leaderUid: state.uid, failedPenalty, failReason: finalFailMsg,
    });
  } else {
    removeActiveAirdrop();
  }

  if (isTest) {
    restoreTestSnapshot(snap);
    if (cleared) { showToast("🧪 測試副本通關！（不計獎勵，已還原血量、護盾與消耗道具）", 3200); playTone("hit"); }
    else if (reasonText) showToast(reasonText, 2600);
    updateHudDom(); syncDungeonMapMarkers(); syncSelf(true); return;
  }

  if (!cleared && state.hp <= 0) state.hp = 10;
  if (cleared && state.lastClaimedRunId !== dg.runId) {
    state.lastClaimedRunId = dg.runId;
    const rew = getModeReward(dg.modeId, dg.difficulty, true);
    state.coins += rew.coins;
    if (rew.pts > 0) state.points += rew.pts;
    let extraDrops = [];
    if (rew.dropMax > 0) {
      const remain = Math.max(0, rew.dropMax - (dg.dropsEarned || 0));
      if (remain > 0) {
        extraDrops = rollRandomDropItems(Math.min(rew.dropMin, remain), remain);
        extraDrops.forEach((it) => { state.inv[it.id] = (state.inv[it.id] || 0) + 1; });
      }
    }
    renderSupplyStrip();
    const ptStr = rew.pts > 0 ? ` · 🏆 +${rew.pts} 分` : "";
    const dropStr = extraDrops.length > 0 ? ` · 獲得 ${extraDrops.map((x) => `${x.icon}${x.name}`).join("、")}` : "";
    const cdStr = !site.isAirdrop ? `（場地冷卻 ${dg.difficulty === "hell" ? 4 : 2} 小時）` : (wasHardAirdrop ? "（紅箱通關）" : "");
    showToast(`🎉 副本通關！🪙 +${rew.coins} 幣${ptStr}${dropStr}${cdStr}`, 3400);
    playTone("hit");
  } else if (!cleared && finalFailMsg) {
    showToast(finalFailMsg, 2800);
  }
  updateHudDom(); syncDungeonMapMarkers(); syncSelf(true);
}
function failDungeonRun(msg, applyFailPenalty = true) {
  if (!state.dungeon?.isTest && state.hp <= 0) state.hp = 10;
  state.firing = false; state.rocketEquipped = false;
  releaseRiotShield(); closeTacMap();
  finishDungeonRun(false, msg, applyFailPenalty);
}
function openAirdropChest() {
  const dg = state.dungeon;
  if (!state.inDungeon || !dg || !dg.site?.isAirdrop || !dg.lootReady || dg.spectating) return;
  const dist = distMeters(state.lat, state.lng, dg.site.lat, dg.site.lng);
  if (dist > AIRDROP_LOOT_M) { showToast(`📦 需走近至 ${AIRDROP_LOOT_M}m 內開箱（目前 ${dist.toFixed(1)}m）`, 1600); return; }
  finishDungeonRun(true);
}
function getAliveDungeonTargets(dg) {
  const list = [], maxR = dg.site?.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
  if (!dg.spectating && state.hp > 0) list.push({ uid: state.uid, isSelf: true, lat: state.lat, lng: state.lng, name: state.codename });
  dg.members?.forEach((m, uid) => {
    if (uid === state.uid || !m.alive) return;
    const p = state.enemies.get(uid); if (!p) return;
    const lat = p.dispLat ?? p.lat, lng = p.dispLng ?? p.lng;
    if (distMeters(dg.site.lat, dg.site.lng, lat, lng) <= maxR + 20) list.push({ uid, isSelf: false, lat, lng, name: p.codename || m.name });
  });
  return list;
}
function stepDungeonAi(now, dt) {
  if (!state.inDungeon || !state.dungeon) return;
  const dg = state.dungeon;
  const maxRadius = dg.site?.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
  const playerSiteDist = distMeters(state.lat, state.lng, dg.site.lat, dg.site.lng);
  if (playerSiteDist > maxRadius) {
    if (!dg.oobUntil) {
      dg.oobUntil = now + DUNGEON_OOB_MS;
      showToast(`⚠️ 超出副本範圍 (${Math.round(playerSiteDist)}m/${maxRadius}m)！請於 10 秒內返回`, 2200);
    } else if (now >= dg.oobUntil) {
      failDungeonRun(dg.isTest ? "⚠️ 超出測試副本範圍逾時，已自動撤退並還原血量、護盾與道具" : `⚠️ 超出副本範圍（>${maxRadius}m）逾時，已自動撤退`, true);
      return;
    }
  } else if (dg.oobUntil) {
    dg.oobUntil = 0; showToast("✅ 已返回副本作戰範圍", 1400);
  }

  if (!dg.isHost) {
    let anyCharging = false;
    state.dungeonEnemies.forEach((mob) => {
      mob.dispLat = (mob.dispLat ?? mob.lat) + (mob.lat - (mob.dispLat ?? mob.lat)) * Math.min(1, dt * 5.2);
      mob.dispLng = (mob.dispLng ?? mob.lng) + (mob.lng - (mob.dispLng ?? mob.lng)) * Math.min(1, dt * 5.2);
      if (mob.isBoss && mob.chargeEndAt && now < mob.chargeEndAt) anyCharging = true;
    });
    $("boss-warn-banner")?.classList.toggle("hidden", !anyCharging);
    if (!dg.wipePausedBy && !isAdPlaying() && now - (dg.lastHostUpdateMs || now) > HOST_TIMEOUT_MS) {
      exitCoopMemberLocal("⚠️ 隊長已離線或逾時未同步，已安全退出副本", false);
    }
    return;
  }

  evaluateHostWipeState(now, false);
  if (dg.wipeDeadline && now >= dg.wipeDeadline) {
    failDungeonRun(dg.isTest ? "💀 測試副本陣亡！已退出並還原進場前血量、護盾與道具" : "💀 全隊覆滅！5 秒無人復活，全隊撤出副本", true);
    return;
  }

  const aliveTargets = getAliveDungeonTargets(dg);
  let anyUltCharging = false;
  for (let i = state.dungeonEnemies.length - 1; i >= 0; i--) {
    if (!state.inDungeon || !state.dungeon) return;
    const mob = state.dungeonEnemies[i];
    if (!mob || mob.hp <= 0) { if (mob) { state.dungeonEnemies.splice(i, 1); dg.forceSync = true; } continue; }
    if (state.flashAlpha > 0.65 && distMeters(state.lat, state.lng, mob.lat, mob.lng) <= GRENADE_RANGE_M && now >= (mob.stunUntil || 0)) {
      mob.stunUntil = now + 4000; mob.chargeEndAt = 0; mob.dashUntil = 0; dg.forceSync = true;
      if (mob.isBoss) showToast("⚡ 閃光彈命中首領！大招中斷並暈眩 4 秒！", 2000);
    }
    if (now < (mob.stunUntil || 0) || aliveTargets.length === 0) continue;

    if (mob.kind === "medic") {
      const healRes = stepMedicHeal(mob, state.dungeonEnemies, now);
      if (healRes?.healed) {
        dg.forceSync = true;
        showToast(`⛑️ ${mob.name} 替 ${healRes.targetName} 回復 +${healRes.amount} HP！`, 1500);
      }
    }

    const picked = selectMobTarget(mob, aliveTargets, now);
    if (!picked) continue;
    const tgt = picked.target;
    const d = picked.dist;

    if (mob.isBoss) {
      if (mob.chargeEndAt && now >= mob.chargeEndAt) {
        mob.chargeEndAt = 0;
        mob.nextUltAt = now + (mob.enraged ? 11000 : 15000);
        dg.forceSync = true;
        const rawUlt = mob.ultDmg || 45;
        aliveTargets.forEach((pt) => {
          if (distMeters(mob.lat, mob.lng, pt.lat, pt.lng) > mob.range + 15) return;
          if (pt.isSelf) {
            const finalUlt = state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil ? Math.max(1, Math.round(rawUlt * 0.2)) : rawUlt;
            applyIncomingHit({ from: mob.id, fromName: mob.name, dmg: finalUlt, weaponName: "首領重擊", isMob: true });
          } else {
            sendHitDoc(pt.uid, rawUlt, "__MOB_ATK__", { runId: dg.runId, mobName: mob.name, isUlt: true });
          }
        });
        if (!state.inDungeon || !state.dungeon) return;
      } else if (mob.chargeEndAt && now < mob.chargeEndAt) {
        anyUltCharging = true; continue;
      } else if (d <= mob.range + 10 && now >= (mob.nextUltAt || 0)) {
        mob.chargeEndAt = now + 2200; anyUltCharging = true; dg.forceSync = true; continue;
      }
    }

    stepMobMovement(mob, tgt, d, dg.site, now, dt);

    if (d <= mob.range && now >= (mob.nextAttackAt || 0)) {
      const atkCd = mob.isBoss && mob.enraged ? Math.round(mob.attackMs * 0.72) : mob.attackMs;
      mob.nextAttackAt = now + atkCd;

      if (mob.kind === "grenadier") {
        const blastLat = tgt.lat, blastLng = tgt.lng, splashR = mob.splashM || 9;
        state.explosions.push({ lat: blastLat, lng: blastLng, startMs: now, endMs: now + 460 });
        playTone("boom");
        aliveTargets.forEach((pt) => {
          if (distMeters(blastLat, blastLng, pt.lat, pt.lng) > splashR) return;
          if (pt.isSelf) {
            applyIncomingHit({ from: mob.id, fromName: mob.name, dmg: mob.dmg, weaponName: "敵軍手榴彈", isMob: true });
          } else {
            sendHitDoc(pt.uid, mob.dmg, "__MOB_ATK__", {
              runId: dg.runId, mobName: mob.name, isUlt: false, isSplash: true, lat: blastLat, lng: blastLng,
            });
          }
        });
        if (!state.inDungeon || !state.dungeon) return;
      } else if (tgt.isSelf) {
        applyIncomingHit({ from: mob.id, fromName: mob.name, dmg: mob.dmg, weaponName: "副本武器", isMob: true });
        if (!state.inDungeon || !state.dungeon) return;
      } else {
        sendHitDoc(tgt.uid, mob.dmg, "__MOB_ATK__", { runId: dg.runId, mobName: mob.name, isUlt: false });
      }
    }
  }

  if (!state.inDungeon || !state.dungeon) return;
  $("boss-warn-banner")?.classList.toggle("hidden", !anyUltCharging);

  if (state.dungeonEnemies.length === 0 && !dg.lootReady) {
    if (dg.wave < dg.maxWaves) {
      dg.wave += 1;
      state.dungeonEnemies = buildWaveMobs(dg.modeId, dg.difficulty, dg.wave, dg.site.lat, dg.site.lng, dg.teamCount, state.floor, now);
      dg.forceSync = true;
      showToast(`📡 第 ${dg.wave}/${dg.maxWaves} 波敵軍來襲！`, 2000);
    } else if (dg.modeId === "airdrop") {
      dg.lootReady = true; showToast("📦 守衛已清除！請走近 5m 內開啟空投寶箱", 2600);
    } else { finishDungeonRun(true); return; }
  }
  if (!dg.isTest && !dg.site?.isAirdrop && (dg.forceSync || now - (dg.lastSyncMs || 0) >= HOST_SYNC_MS)) pushHostSlotSync(now);
}

function damageDungeonMob(mob, dmg, attackerUid = state.uid) {
  if (!mob || mob.hp <= 0) return { shielded: false, killed: false };
  const now = serverNow();
  recordMobAggro(mob, attackerUid, now);

  let shielded = false, rem = dmg;
  if (mob.armor > 0) {
    const ab = Math.min(mob.armor, rem); mob.armor -= ab; rem -= ab; shielded = true;
    if (mob.armor <= 0) showToast(`💥 ${mob.name} 護甲擊破！`, 1100);
  }
  let killed = false;
  if (rem > 0) {
    mob.hp = Math.max(0, mob.hp - rem);
    const dg = state.dungeon;
    if (mob.hp <= 0) {
      killed = true;
      if (dg) dg.forceSync = true;
      if (dg && !dg.isTest && (dg.modeId === "tower" || dg.modeId === "airdrop")) {
        const rew = getModeReward(dg.modeId, dg.difficulty, true);
        if ((dg.dropsEarned || 0) < rew.dropMax && Math.random() < (dg.difficulty === "hard" ? 0.35 : 0.22)) {
          const picked = rollRandomDropItems(1, 1)[0];
          if (picked) {
            state.inv[picked.id] = (state.inv[picked.id] || 0) + 1;
            dg.dropsEarned = (dg.dropsEarned || 0) + 1;
            renderSupplyStrip(); showToast(`🎁 擊殺掉落 ${picked.icon}${picked.name}！`, 1600);
          }
        }
      }
    } else if (mob.isBoss && dg) {
      const ratio = mob.hp / Math.max(1, mob.maxHp);
      if (!mob.enraged && ratio <= 0.35) {
        mob.enraged = true;
        dg.forceSync = true;
        showToast(`🔥 ${mob.name} 進入狂暴階段！移速與火力全面提升！`, 2400);
      }
      if (Array.isArray(mob.summonMarks)) {
        while (mob.summonMarks.length > 0 && ratio <= mob.summonMarks[0]) {
          mob.summonMarks.shift();
          state.dungeonEnemies.push(...buildBossSummonMobs(dg.difficulty, mob.lat, mob.lng, dg.teamCount, state.floor, now));
          dg.forceSync = true; showToast("⚠️ 首領召喚了增援部隊！", 1800);
        }
      }
    }
  }
  return { shielded, killed };
}

// ── 7. 投擲物與火箭 ──
function throwGrenade(type) {
  const now = serverNow(), ac = getActionLock(now);
  if (ac.locked) { showToast(ac.toast, 1200); return; }
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟時無法使用戰術裝備"); return; }
  if (now < state.deadUntil || isDungeonSpectating()) return;
  if (type === "flash") {
    if (state.flashCount <= 0) { showToast("⚡ 閃光彈冷卻中"); return; }
    state.flashCount -= 1; if (state.flashCount === 0) state.flashRespawnAt = now + GRENADE_RESPAWN_MS;
  } else if (type === "smoke") {
    if (state.smokeCount <= 0) { showToast("💨 煙霧彈冷卻中"); return; }
    state.smokeCount -= 1; if (state.smokeCount === 0) state.smokeRespawnAt = now + GRENADE_RESPAWN_MS;
  }
  const dest = offsetLatLng(state.lat, state.lng, clamp(16 + state.pitch * 0.2, 8, GRENADE_RANGE_M), state.heading);
  const detonateAt = now + GRENADE_FUSE_MS;
  state.flyingGrenades.push({ type, fromLat: state.lat, fromLng: state.lng, lat: dest.lat, lng: dest.lng, startMs: now, detonateAt, mine: true });
  playTone("throw");
  showToast(type === "flash" ? "⚡ 閃光彈投出！1 秒後引爆" : "💨 煙霧彈投出！1 秒後展開", 1000);
  broadcastEvent({ type, lat: dest.lat, lng: dest.lng, fromLat: state.lat, fromLng: state.lng, detonateAt });
  if (type === "flash" && state.tutorial.active && state.tutorial.step === 3) {
    state.flashCount = Math.min(GRENADE_MAX, state.flashCount + 1); state.flashRespawnAt = 0; advanceTutorialIf(3);
  }
  updateHudDom();
}
function launchEquippedRocket() {
  const now = serverNow(), ac = getActionLock(now);
  if (ac.locked) { showToast(ac.toast, 1200); return; }
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟時無法發射火箭"); return; }
  if (now < state.deadUntil || isDungeonSpectating()) return;
  if (state.rockets <= 0) { state.rocketEquipped = false; showToast("🚀 沒有火箭彈，請至積分商店購買"); updateHudDom(); return; }
  state.rockets -= 1;
  const dist = state.rocketDist, dest = offsetLatLng(state.lat, state.lng, dist, state.heading);
  const detonateAt = now + (dist <= 2 ? 120 : clamp(Math.round((dist / 180) * 1000), 180, 950));
  playGunSound("rocket_launch");
  triggerWeaponFireFx("rocket", state.soundStyle);
  state.flyingRockets.push({ from: state.uid, fromName: state.codename, partyKey: state.partyKey || "", fromLat: state.lat, fromLng: state.lng, lat: dest.lat, lng: dest.lng, startMs: now, detonateAt, mine: true, fromAlly: false });
  showToast(dist <= ROCKET_BLAST_M ? `⚠️ 火箭近距發射 (${dist}m)！` : `🚀 火箭發射！目標 ${dist}m`, 1100);
  broadcastEvent({ type: "rocket", lat: dest.lat, lng: dest.lng, fromLat: state.lat, fromLng: state.lng, detonateAt });
  if (state.rockets <= 0) state.rocketEquipped = false;
  updateWeaponStrip(); updateHudDom(); syncSelf(true);
}
function detonateRocket(rk) {
  const now = serverNow(), d = distMeters(state.lat, state.lng, rk.lat, rk.lng);
  state.explosions.push({ lat: rk.lat, lng: rk.lng, startMs: now, endMs: now + 520 });
  if (d <= 260) playGunSound("rocket_boom");
  if (rk.mine && state.targetsEnabled) {
    state.targets.forEach((t) => { const td = distMeters(rk.lat, rk.lng, t.lat, t.lng); if (td <= ROCKET_BLAST_M) damageTestTarget(t, calcRocketDamage(td)); });
  }
  if (rk.mine && state.inDungeon && Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies.forEach((mob) => {
      const md = distMeters(rk.lat, rk.lng, mob.dispLat ?? mob.lat, mob.dispLng ?? mob.lng);
      if (md <= ROCKET_BLAST_M) {
        const rd = calcRocketDamage(md);
        if (state.dungeon?.isHost) damageDungeonMob(mob, rd, state.uid); else queueMobHitToHost(mob.id, rd, true);
      }
    });
  }
  const isAllyRocket = !rk.mine && Boolean(rk.fromAlly || (state.partyKey && rk.partyKey && rk.partyKey === state.partyKey) || isAllyUid(rk.from, state));
  if (isAllyRocket || d > ROCKET_BLAST_M) return;
  applyIncomingHit({ from: rk.from, fromName: rk.mine ? "自己（火箭誤傷）" : (rk.fromName || "敵人"), partyKey: rk.partyKey || "", dmg: calcRocketDamage(d), weaponName: "火箭彈", isSelf: rk.mine });
}
function handleRemoteEvent(ev) {
  const now = serverNow();
  if (ev.type === "rocket") {
    const detAt = ev.detonateAt || now;
    const fromAlly = Boolean((state.partyKey && ev.partyKey && ev.partyKey === state.partyKey) || isAllyUid(ev.from, state));
    if (detAt > now) {
      state.flyingRockets.push({ from: ev.from, fromName: ev.fromName, partyKey: ev.partyKey || "", fromLat: ev.fromLat || ev.lat, fromLng: ev.fromLng || ev.lng, lat: ev.lat, lng: ev.lng, startMs: ev.ts || now, detonateAt: detAt, mine: false, fromAlly });
      if (!fromAlly && !state.inDungeon && distMeters(state.lat, state.lng, ev.lat, ev.lng) <= ROCKET_BLAST_M + 8) {
        showToast("⚠️ 火箭彈來襲！快閃避！", 900); showMapAlert("⚠️ 火箭彈來襲！點此返回戰場閃避！");
      }
    } else {
      detonateRocket({ from: ev.from, fromName: ev.fromName, partyKey: ev.partyKey || "", lat: ev.lat, lng: ev.lng, mine: false, fromAlly });
    }
    return;
  }
  if (ev.type === "flash" || ev.type === "smoke") {
    const d = distMeters(state.lat, state.lng, ev.lat, ev.lng), detAt = ev.detonateAt || (ev.ts + GRENADE_FUSE_MS);
    if (detAt > now) {
      state.flyingGrenades.push({ type: ev.type, fromLat: ev.fromLat || ev.lat, fromLng: ev.fromLng || ev.lng, lat: ev.lat, lng: ev.lng, startMs: ev.ts || now, detonateAt: detAt, mine: false });
      if (ev.type === "flash" && d <= GRENADE_RANGE_M) showToast("⚠️ 閃光彈飛入！快背對！", 1100);
    } else if (ev.type === "smoke" && now - detAt < SMOKE_DURATION_MS) {
      state.smokes.push({ lat: ev.lat, lng: ev.lng, endMs: detAt + SMOKE_DURATION_MS });
    }
  }
}
function detonateGrenade(g) {
  const now = serverNow(), d = distMeters(state.lat, state.lng, g.lat, g.lng);
  if (g.type === "smoke") {
    state.smokes.push({ lat: g.lat, lng: g.lng, endMs: now + SMOKE_DURATION_MS });
    if (d <= 40) playTone("throw");
  } else if (g.type === "flash") {
    if (g.mine && state.inDungeon && state.dungeon && !state.dungeon.isHost && state.dungeon.hostUid) {
      sendHitDoc(state.dungeon.hostUid, 0, "__MOB_STUN__", { runId: state.dungeon.runId, lat: g.lat, lng: g.lng });
    }
    if (d <= GRENADE_RANGE_M) {
      if (Math.abs(diffDeg(bearingDeg(state.lat, state.lng, g.lat, g.lng), state.heading)) <= 90) {
        state.flashAlpha = 1; playTone("flash"); showToast("⚡ 遭到閃光致盲！", 1500);
      } else showToast("😎 成功背對閃避閃光彈！", 1200);
    }
  }
}

// ── 8. 槍械與護盾（含 V9.0 三段部位判定：頭部爆擊 / 軀幹 / 腿部致殘） ──
function selectWeapon(idx) {
  if (state.riotActive && idx !== 0) { showToast("🛡️ 舉盾時僅限使用手槍"); return; }
  state.rocketEquipped = false; state.weaponIdx = idx; state.scopeIdx = 0; state.reloadingUntil = 0;
  state.spreadDeg = WEAPONS[idx].baseSpread;
  updateWeaponStrip(); updateHudDom();
}
function startReload() {
  if (state.rocketEquipped || isDungeonSpectating()) return;
  const now = serverNow(), w = WEAPONS[state.weaponIdx];
  if (state.reloadingUntil > now) return;
  if (state.ammo[state.weaponIdx] >= w.mag) { if (state.tutorial.active && state.tutorial.step === 1) advanceTutorialIf(1); return; }
  const boosted = getActiveAdrenaline(state, now) === "adrB";
  const durMs = Math.round(w.reloadMs * (boosted ? 0.7 : 1));
  state.reloadingUntil = now + durMs;
  showToast(`🔄 ${w.name} 換彈中 (${(durMs / 1000).toFixed(1)}s${boosted ? " ⚡B型" : ""})`, durMs);
  advanceTutorialIf(1);
}
function cycleScope() {
  if (state.rocketEquipped) { showToast("火箭筒無法切換倍鏡", 900); return; }
  const w = WEAPONS[state.weaponIdx];
  if (w.scopes.length <= 1) { showToast(`${w.name} 無倍鏡可切換`, 900); return; }
  state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
  updateHudDom();
}
function currentZoom() { return state.rocketEquipped ? 1 : (WEAPONS[state.weaponIdx].scopes[state.scopeIdx] || 1); }

function evalHitBodyPart(impactY, targetSy, targetH) {
  const h = Math.max(22, targetH);
  const topY = targetSy - h * 0.5;
  const ratio = (impactY - topY) / h;
  if (ratio <= 0.28) return { part: "head", mult: 2.0, tag: "爆頭 " };
  if (ratio >= 0.72) return { part: "limb", mult: 0.75, tag: "致殘 " };
  return { part: "torso", mult: 1.0, tag: "" };
}

function tryFireShot() {
  const now = serverNow();
  if (!state.inGame || now < state.deadUntil || isDungeonSpectating()) { state.firing = false; return; }
  const ac = getActionLock(now);
  if (ac.locked) { showToast(ac.toast, 1000); state.firing = false; return; }
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟中，已鎖定開火", 900); state.firing = false; return; }
  if (state.rocketEquipped) { state.firing = false; launchEquippedRocket(); return; }

  const w = WEAPONS[state.weaponIdx];
  if (now - state.lastFireMs < w.fireMs || state.reloadingUntil > now) return;
  if (state.ammo[state.weaponIdx] <= 0) { startReload(); state.firing = false; return; }

  // V9.0 貼牆開火強制露頭 1.8 秒
  if (state.cover.cameraCovered) {
    state.cover.forcePeekUntil = now + PEEK_EXPOSE_MS;
  }

  state.lastFireMs = now;
  state.ammo[state.weaponIdx] -= 1;
  playGunSound(w.id);
  triggerWeaponFireFx(w.id, state.soundStyle);

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth, ch = canvas?.clientHeight || window.innerHeight;
  const zoom = currentZoom();
  const adrC = getActiveAdrenaline(state, now) === "adrC";
  const blindPenalty = state.cover.cameraCovered ? 1.35 : 1.0; // 貼牆盲射散布懲罰
  const effectiveSpread = (zoom > 1 ? state.spreadDeg * (w.id === "sniper" ? 0.08 : 0.38) : state.spreadDeg) * (adrC ? 0.7 : 1) * blindPenalty;
  const spreadPx = effectiveSpread * (cw / (FOV_H_DEG / zoom));
  const r = Math.sqrt(Math.random()) * spreadPx, theta = Math.random() * Math.PI * 2;
  const impactX = cw / 2 + Math.cos(theta) * r, impactY = ch / 2 + Math.sin(theta) * r;
  state.spreadDeg = Math.min(w.maxSpread, state.spreadDeg + w.perShot);

  let hitColor = "#facc15", hitLabel = "MISS";
  for (const t of getProjectedTargets(state, cw, ch, zoom, now)) {
    if (t.dist > w.range || t.dead) continue;
    if (Math.abs(impactX - t.sx) <= Math.max(t.w, 16) / 2 && Math.abs(impactY - t.sy) <= Math.max(t.h, 22) / 2) {
      if (t.isAlly) { hitColor = PARTY_COLORS.ally; hitLabel = "隊友免傷"; break; }
      const partInfo = evalHitBodyPart(impactY, t.sy, t.h);
      const baseDmg = w.minDmg + (w.maxDmg - w.minDmg) * (1 - clamp(t.dist / w.range, 0, 1));
      const dmg = Math.max(1, Math.round(baseDmg * partInfo.mult));

      if (t.isMob) {
        if (state.dungeon?.isHost) {
          const res = damageDungeonMob(t.raw, dmg, state.uid);
          hitColor = res.shielded ? PARTY_COLORS.shield : (partInfo.part === "head" ? "#fbbf24" : "#e2e8f0");
          hitLabel = res.killed ? "💀 擊殺" : (res.shielded ? `🛡️ -${dmg}` : `${partInfo.tag}-${dmg}`);
        } else {
          const hasArmor = (t.raw.armor || 0) > 0;
          hitColor = hasArmor ? PARTY_COLORS.shield : (partInfo.part === "head" ? "#fbbf24" : "#e2e8f0");
          hitLabel = hasArmor ? `🛡️ -${dmg}` : `${partInfo.tag}-${dmg}`;
          queueMobHitToHost(t.raw.id, dmg, !w.auto);
        }
      } else if (state.inDungeon) {
        hitColor = PARTY_COLORS.shield; hitLabel = "副本禁PvP";
      } else if (t.isTest) {
        const res = damageTestTarget(t.raw, dmg);
        hitColor = res.shielded ? PARTY_COLORS.shield : (partInfo.part === "head" ? "#fbbf24" : PARTY_COLORS.enemy);
        hitLabel = res.shielded ? `🛡️ -${dmg}` : `${partInfo.tag}-${dmg}`;
      } else if (t.raw.shieldOn) {
        hitColor = PARTY_COLORS.shield; hitLabel = "🛡️ 免疫";
      } else {
        // 若對手正在探頭露頭，僅打中頭部有效
        if (t.raw.peeking && partInfo.part !== "head") {
          hitColor = PARTY_COLORS.shield; hitLabel = "🧱 掩體擋下";
          break;
        }
        const shielded = Boolean(t.raw.riotActive && (t.raw.riotHp || 0) > 0);
        hitColor = shielded ? PARTY_COLORS.shield : (partInfo.part === "head" ? "#fbbf24" : PARTY_COLORS.enemy);
        hitLabel = shielded ? `🛡️ -${dmg}` : `${partInfo.tag}-${dmg}`;
        state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
        queueHitToEnemy(
          t.raw.uid, dmg, w.name, w.auto,
          (t.raw.hp || 100) <= dmg && !shielded,
          partInfo.part !== "torso" ? { hitPart: partInfo.part } : null
        );
      }
      playTone("hit"); break;
    }
  }
  const muzzle = getWeaponMuzzlePos(cw, ch, w.id, zoom, state.riotActive);
  state.tracers.push({ x1: muzzle.x, y1: muzzle.y, x2: impactX, y2: impactY, color: hitColor, label: hitLabel, endMs: now + 220 });
  if (state.tutorial.active && state.tutorial.step === 0) advanceTutorialIf(0);
  if (state.ammo[state.weaponIdx] === 0) startReload();
  updateHudDom();
}

function holdRiotShield(pointerId) {
  const now = serverNow();
  if (now < state.deadUntil || isDungeonSpectating()) return;
  if (now < state.riotBrokenUntil) { showToast(`🛡️ 防爆盾重置中（剩 ${fmtMMSS(state.riotBrokenUntil - now)}）`, 1000); return; }
  if (state.riotActive) return;
  state.rocketEquipped = false; state.riotPointerId = pointerId; state.riotActive = true; state.prevWeaponIdx = state.weaponIdx;
  if (state.weaponIdx !== 0) { state.weaponIdx = 0; state.scopeIdx = 0; state.spreadDeg = WEAPONS[0].baseSpread; }
  advanceTutorialIf(2);
  updateWeaponStrip(); updateHudDom(); syncSelf(true);
}
function releaseRiotShield() {
  if (!state.riotActive) return;
  state.riotActive = false; state.riotPointerId = null;
  if (state.prevWeaponIdx !== 0) { state.weaponIdx = state.prevWeaponIdx; state.spreadDeg = WEAPONS[state.weaponIdx].baseSpread; }
  updateWeaponStrip(); updateHudDom(); syncSelf(true);
}
function toggleProtectionShield() {
  const now = serverNow();
  if (now < state.deadUntil || isDungeonSpectating()) return;
  if (now < state.leaveShieldUntil) { showToast(`🛡️ 退隊強制保護中（剩 ${Math.max(1, Math.ceil((state.leaveShieldUntil - now) / 1000))}s）`, 1100); return; }
  if (now < state.reviveShieldUntil) { showToast(`🛡️ 復活保護中（剩 ${Math.max(1, Math.ceil((state.reviveShieldUntil - now) / 1000))}s）`, 1000); return; }
  if (state.inDungeon) { showToast("🛡️ 副本進行中無法開啟保護裝置", 1200); return; }
  if (!state.shieldOn && now < state.shieldLockUntil) { showToast(`🔒 保護裝置鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`, 1400); return; }
  state.shieldOn = !state.shieldOn;
  if (state.shieldOn) { state.firing = false; state.rocketEquipped = false; }
  updateWeaponStrip(); updateHudDom(); syncSelf(true);
}

// ── 9. 標靶、醫療包與本機 AI ──
function spawnTestTargets() {
  state.targets = [
    { id: "t1", codename: "標靶-近", dist: 18, bear: state.heading, riot: false },
    { id: "t2", codename: "標靶-盾", dist: 36, bear: normDeg(state.heading + 18), riot: true },
    { id: "t3", codename: "標靶-遠", dist: 95, bear: normDeg(state.heading - 20), riot: false },
  ].map((c) => {
    const p = offsetLatLng(state.lat, state.lng, c.dist, c.bear);
    return { ...c, lat: p.lat, lng: p.lng, heading: normDeg(c.bear + 180), hp: 100, riotActive: c.riot, riotHp: c.riot ? 300 : 0, floor: state.floor };
  });
}
function damageTestTarget(t, dmg) {
  let shielded = false;
  if (t.riotActive && t.riotHp > 0) {
    const ab = Math.min(t.riotHp, dmg); t.riotHp -= ab; dmg -= ab; shielded = true;
    if (t.riotHp <= 0) { t.riotActive = false; showToast(`💥 ${t.codename} 破盾！`, 1100); }
  }
  if (dmg > 0) {
    t.hp -= dmg;
    if (t.hp <= 0) { showToast(`🎯 擊倒 ${t.codename}（測試不計分/幣）`, 1200); t.hp = 100; if (t.riot) { t.riotActive = true; t.riotHp = 300; } }
  }
  return { shielded };
}
function spawnMedkits() {
  state.medkits = [
    offsetLatLng(state.lat, state.lng, 4.2, normDeg(state.heading + 22)),
    offsetLatLng(state.lat, state.lng, 28, normDeg(state.heading - 50)),
  ].map((p, i) => ({ id: `med_${i}`, lat: p.lat, lng: p.lng }));
}
function pickupNearestMedkit() {
  if (isDungeonSpectating()) return;
  const ac = getActionLock(serverNow());
  if (ac.locked) { showToast(ac.toast, 1200); return; }
  const idx = state.medkits.findIndex((m) => distMeters(state.lat, state.lng, m.lat, m.lng) <= MEDKIT_PICKUP_M);
  if (idx === -1) return;
  state.hp = Math.min(100, state.hp + MEDKIT_HEAL);
  const respawn = offsetLatLng(state.lat, state.lng, 18 + Math.random() * 25, Math.random() * 360);
  state.medkits[idx] = { id: `med_${Date.now()}`, lat: respawn.lat, lng: respawn.lng };
  const daily = ensureDailyReset(state);
  if (daily.medCoinCount < MEDKIT_COIN_DAILY_MAX) {
    daily.medCoinCount += 1; state.coins += MEDKIT_COIN_REWARD;
    showToast(`💚 +${MEDKIT_HEAL} HP · 🪙 +${MEDKIT_COIN_REWARD} 幣 (${daily.medCoinCount}/${MEDKIT_COIN_DAILY_MAX})`, 1800);
  } else showToast(`💚 回復 +${MEDKIT_HEAL} HP（今日撿包賺幣已達上限）`, 1600);
  playTone("hit"); updateHudDom(); syncSelf(true);
}
async function toggleAiMagnet(enabled) {
  state.aiEnabled = enabled;
  const st = $("ai-status");
  if (!enabled) { state.aiBoxes = []; if (st) st.textContent = "狀態：已關閉（預設省電）"; return; }
  if (state.aiModel) { if (st) st.textContent = "狀態：運作中（約 4.5 FPS · 純本機運算）"; return; }
  if (state.aiLoading) return;
  state.aiLoading = true;
  if (st) st.textContent = "狀態：正在載入輕量模型…";
  try {
    await loadScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    await loadScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    state.aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    if (st) st.textContent = "狀態：運作中（約 4.5 FPS · 純本機運算）";
    showToast("🤖 人形 AI 磁吸已啟用");
  } catch (err) {
    state.aiEnabled = false; if ($("chk-ai")) $("chk-ai").checked = false;
    if (st) st.textContent = `狀態：載入失敗 (${err.message})`;
  } finally { state.aiLoading = false; }
}
function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) { res(); return; }
    const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("腳本下載失敗"));
    document.head.appendChild(s);
  });
}
async function stepAiDetect(now) {
  if (!state.aiEnabled || !state.aiModel || now - state.lastAiMs < 220) return;
  const video = $("cam-video"); if (!video || video.readyState < 2 || !video.videoWidth) return;
  state.lastAiMs = now;
  try {
    const preds = await state.aiModel.detect(video);
    state.aiBoxes = preds.filter((p) => p.class === "person" && p.score >= 0.48)
      .map((p) => ({ x: p.bbox[0] / video.videoWidth, y: p.bbox[1] / video.videoHeight, w: p.bbox[2] / video.videoWidth, h: p.bbox[3] / video.videoHeight }));
  } catch (_) {}
}

// ── 10. 主迴圈 ──
let lastFrameMs = performance.now();
function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;
  const dt = Math.min((ts - lastFrameMs) / 1000, 0.1);
  lastFrameMs = ts;
  const now = serverNow(), w = WEAPONS[state.weaponIdx];

  updateCoverSystem(now);

  if (state.reloadingUntil && now >= state.reloadingUntil) { state.reloadingUntil = 0; state.ammo[state.weaponIdx] = w.mag; }
  if (state.flashCount === 0 && state.flashRespawnAt && now >= state.flashRespawnAt) { state.flashCount = GRENADE_MAX; state.flashRespawnAt = 0; showToast("⚡ 閃光彈已補充"); }
  if (state.smokeCount === 0 && state.smokeRespawnAt && now >= state.smokeRespawnAt) { state.smokeCount = GRENADE_MAX; state.smokeRespawnAt = 0; showToast("💨 煙霧彈已補充"); }
  if (state.riotBrokenUntil && now >= state.riotBrokenUntil) { state.riotBrokenUntil = 0; state.riotHp = RIOT_MAX_HP; showToast("🛡️ 防爆盾已重置完成 (300/300)"); }
  if (state.deadUntil && now >= state.deadUntil) { state.deadUntil = 0; state.hp = 100; syncSelf(true); }

  if (state.reviveShieldUntil && now >= state.reviveShieldUntil) {
    state.reviveShieldUntil = 0;
    if (now >= state.leaveShieldUntil && state.shieldOn) state.shieldOn = false;
    showToast("🛡️ 復活 3 秒保護結束，已自動解除", 1200);
    updateHudDom(); syncSelf(true);
  }
  if (state.leaveShieldUntil && now >= state.leaveShieldUntil) {
    state.leaveShieldUntil = 0;
    if (now >= state.reviveShieldUntil && state.shieldOn) state.shieldOn = false;
    showToast("🛡️ 退隊 30 秒保護結束，已自動解除", 1400);
    updateHudDom(); syncSelf(true);
  }

  stepAirdropSpawner(state.lat, state.lng, state.inDungeon, now);
  stepDungeonAi(now, dt);

  state.enemies.forEach((e) => {
    e.dispLat += (e.lat - e.dispLat) * Math.min(1, dt * 3.5);
    e.dispLng += (e.lng - e.dispLng) * Math.min(1, dt * 3.5);
  });
  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) if (now >= state.flyingGrenades[i].detonateAt) detonateGrenade(state.flyingGrenades.splice(i, 1)[0]);
  for (let i = state.flyingRockets.length - 1; i >= 0; i--) if (now >= state.flyingRockets[i].detonateAt) detonateRocket(state.flyingRockets.splice(i, 1)[0]);
  state.explosions = state.explosions.filter((ex) => ex.endMs > now);
  state.smokes = state.smokes.filter((s) => s.endMs > now);
  state.tracers = state.tracers.filter((tr) => tr.endMs > now);

  state.flashAlpha = Math.max(0, state.flashAlpha - dt * 0.42);
  state.hurtAlpha = Math.max(0, state.hurtAlpha - dt * 1.8);
  const inSmoke = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= 12);
  state.smokeFogAlpha += ((inSmoke ? 1 : 0) - state.smokeFogAlpha) * Math.min(1, dt * 4);
  if ($("hurt-overlay")) $("hurt-overlay").style.opacity = state.hurtAlpha.toFixed(2);

  if (isTacMapOpen()) { updateTacMap(state, false); updateLiveTimers(now); syncSelf(false); return; }

  const acLock = getActionLock(now);
  const spec = isDungeonSpectating();
  if (state.firing && !acLock.locked && !state.rocketEquipped && !spec && w.auto) tryFireShot();
  state.spreadDeg = Math.max(w.baseSpread, state.spreadDeg - w.recover * dt);
  if ($("flash-overlay")) $("flash-overlay").style.opacity = state.flashAlpha.toFixed(2);
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = state.smokeFogAlpha.toFixed(2);
  if ($("riot-overlay")) $("riot-overlay").style.opacity = state.riotActive ? "1" : "0";

  const dungeonSites = getAllDungeonSites();
  renderArFrame({
    state, now, dt, weapon: w, zoom: currentZoom(), acLock, isSpectating: spec,
    medkitPickupM: MEDKIT_PICKUP_M, medkitHeal: MEDKIT_HEAL,
    riotMaxHp: RIOT_MAX_HP, rocketBlastM: ROCKET_BLAST_M, calcRocketDamage,
    dungeonSites,
  });
  drawRadar(state, now, ROCKET_BLAST_M, dungeonSites);
  updateLiveTimers(now);
  stepAiDetect(now);
  syncSelf(false);
}

// ── 11. HUD 更新與彈窗 ──
function updateWeaponStrip() {
  const wrap = $("weapon-strip"); if (!wrap) return;
  wrap.innerHTML = "";
  WEAPONS.forEach((w, i) => {
    const btn = document.createElement("button"); btn.type = "button";
    btn.className = "w-chip" + (!state.rocketEquipped && i === state.weaponIdx ? " active" : "") + (state.riotActive && i !== 0 ? " locked" : "");
    btn.innerHTML = `<span class="wp-name">${w.name}</span><span class="wp-range">${w.range}m</span>`;
    btn.addEventListener("click", () => selectWeapon(i));
    wrap.appendChild(btn);
  });
}
function updateReviveButtonsUi() {
  const daily = ensureDailyReset(state);
  const left = Math.max(0, AD_REVIVE_DAILY_MAX - (daily.adReviveCount || 0));
  const playing = isAdPlaying();
  const applyAdBtn = (el, shortMode = false) => {
    if (!el) return;
    if (playing) { el.disabled = true; el.textContent = shortMode ? "📺 播放中…" : "📺 廣告播放中…"; }
    else if (left <= 0) { el.disabled = true; el.textContent = shortMode ? `📺 已用完 (0/${AD_REVIVE_DAILY_MAX})` : `📺 今日廣告復活已用完 (0/${AD_REVIVE_DAILY_MAX})`; }
    else { el.disabled = false; el.textContent = shortMode ? `📺 廣告復活 (${left}/${AD_REVIVE_DAILY_MAX})` : `📺 看廣告復活（今日剩 ${left}/${AD_REVIVE_DAILY_MAX}）`; }
  };
  applyAdBtn($("btn-ad-revive"), false);
  applyAdBtn($("btn-dg-wipe-ad"), false);
  applyAdBtn($("btn-dg-spec-ad"), true);
  if ($("btn-use-revive")) $("btn-use-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
  if ($("btn-dg-wipe-revive")) { $("btn-dg-wipe-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`; $("btn-dg-wipe-revive").disabled = playing || state.revives <= 0; }
  if ($("btn-dg-spec-revive")) { $("btn-dg-spec-revive").textContent = `🎟️ 復活卷 (${state.revives})`; $("btn-dg-spec-revive").disabled = playing || state.revives <= 0; }
}
function updateHudDom() {
  const now = serverNow(), spec = isDungeonSpectating();
  if ($("player-name")) $("player-name").textContent = state.codename;
  if ($("stat-kills")) $("stat-kills").textContent = state.kills;
  if ($("stat-deaths")) $("stat-deaths").textContent = state.deaths;
  if ($("stat-pts")) $("stat-pts").textContent = state.points;
  if ($("hp-num")) $("hp-num").textContent = state.hp;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, 100)}%`;
  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;

  $("btn-toggle-supply")?.classList.toggle("hidden", spec);
  if (spec) $("supply-strip")?.classList.add("hidden");

  const w = WEAPONS[state.weaponIdx], zoom = currentZoom();
  if ($("btn-scope")) $("btn-scope").textContent = `🔍 ${zoom}x`;
  if ($("fire-title")) $("fire-title").textContent = state.rocketEquipped ? "LAUNCH" : "FIRE";
  if ($("fire-sub")) {
    $("fire-sub").textContent = state.rocketEquipped
      ? (state.rocketDist <= ROCKET_BLAST_M ? `⚠️ ${state.rocketDist}m 自傷` : `發射 (${state.rocketDist}m)`)
      : (w.auto ? "長按連發" : "單發點擊");
  }
  $("btn-fire")?.classList.toggle("rocket-mode", state.rocketEquipped);
  $("rocket-wheel-panel")?.classList.toggle("hidden", !state.rocketEquipped);
  $("scope-overlay")?.classList.toggle("hidden", zoom <= 1);
  if ($("scope-label")) $("scope-label").textContent = `${zoom}x`;
  $("btn-riot")?.classList.toggle("active", state.riotActive);
  const rkBtn = $("btn-rocket");
  if (rkBtn) {
    rkBtn.classList.toggle("armed", state.rocketEquipped);
    rkBtn.textContent = state.rocketEquipped ? `🚀 裝備中 ${state.rockets}` : `🚀 火箭 ${state.rockets}`;
  }
  updateReviveButtonsUi();
  state.lastPartyHudMs = now;
  updatePartyHud(state, ACTIVE_WINDOW_MS, now);
  updateLiveTimers(now);
}

function updateLiveTimers(now) {
  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS --";
  if ($("hud-heading")) {
    const coverTag = state.cover.isPeeking ? " · 👀探頭" : (state.cover.cameraCovered ? " · 🧱掩體" : "");
    $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}°${cardinal(state.heading)} · ${Math.round(state.pitch)}°${coverTag}`;
  }
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;
  if (state.partyKey && now - (state.lastPartyHudMs || 0) >= 500) {
    state.lastPartyHudMs = now;
    updatePartyHud(state, ACTIVE_WINDOW_MS, now);
  }

  const dg = state.dungeon, spec = isDungeonSpectating();
  const dgBar = $("dungeon-banner");
  if (dgBar) {
    if (state.inDungeon && dg) {
      const v = dg.variant, vClass = dg.site?.isAirdrop ? "v-airdrop" : `v-${v.id}`;
      dgBar.className = `dungeon-banner ${vClass}`;
      if (dg.oobUntil && now < dg.oobUntil) {
        const remSec = Math.max(1, Math.ceil((dg.oobUntil - now) / 1000));
        const maxR = dg.site?.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
        const curD = Math.round(distMeters(state.lat, state.lng, dg.site.lat, dg.site.lng));
        if ($("dg-banner-text")) $("dg-banner-text").textContent = `⚠️ 超出副本範圍 (${curD}m)！請於 ${remSec}s 內返回 ${maxR}m 內`;
        dgBar.style.background = "rgba(185, 28, 28, 0.95)"; dgBar.style.borderColor = "#fde047"; dgBar.style.color = "#ffffff";
      } else {
        const remTxt = dg.lootReady ? "靠近 5m 開箱" : `剩 ${state.dungeonEnemies.length} 敵`;
        const teamTxt = dg.teamCount > 1 ? ` · 👥${dg.teamCount}人` : "";
        if ($("dg-banner-text")) $("dg-banner-text").textContent = `${dg.isTest ? "🧪 測試·" : `${v.icon} `}${dg.site.name} [${v.shortTag}] · ${dg.wave}/${dg.maxWaves} 波 · ${remTxt}${teamTxt}${dg.isTest ? "（免懲罰·全還原）" : ""}`;
        dgBar.style.background = ""; dgBar.style.borderColor = ""; dgBar.style.color = "";
      }
    } else {
      dgBar.className = "dungeon-banner hidden";
      dgBar.style.background = ""; dgBar.style.borderColor = ""; dgBar.style.color = "";
    }
  }

  const wipeOv = $("dg-wipe-overlay"), specBar = $("dg-spectate-bar");
  const isTeamWiped = Boolean(state.inDungeon && dg && (dg.wipeDeadline > 0 || dg.wipePausedBy));
  if (wipeOv) {
    wipeOv.classList.toggle("hidden", !isTeamWiped || isAdPlaying());
    if (isTeamWiped) {
      wipeOv.querySelector(".dg-wipe-card")?.classList.toggle("is-paused", Boolean(dg.wipePausedBy));
      if (dg.wipePausedBy) {
        if ($("dg-wipe-title")) $("dg-wipe-title").textContent = "📺 倒數暫停中";
        if ($("dg-wipe-sub")) $("dg-wipe-sub").innerHTML = `<b>${dg.wipePausedBy}</b> 正在觀看廣告復活…`;
      } else {
        const remS = Math.max(0, Math.ceil((dg.wipeDeadline - now) / 1000));
        if ($("dg-wipe-title")) $("dg-wipe-title").textContent = "💀 全隊覆滅！";
        if ($("dg-wipe-sub")) $("dg-wipe-sub").innerHTML = `搶救倒數：<b id="dg-wipe-timer" class="wipe-sec">${remS}</b> 秒`;
      }
      if ($("dg-wipe-note")) {
        $("dg-wipe-note").textContent = dg.isTest
          ? "測試模式：逾時將自動退出並還原進場前血量、護盾與道具（無冷卻懲罰）"
          : `任一人點擊看廣告復活將暫停倒數；復活享 3 秒無敵，逾時全隊撤出（冷卻 ${Math.round(getFailCooldownMs(dg.difficulty) / 60000)} 分鐘）`;
      }
      updateReviveButtonsUi();
    }
  }
  if (specBar) {
    const showSpec = Boolean(spec && !isTeamWiped && !isAdPlaying());
    specBar.classList.toggle("hidden", !showSpec);
    if (showSpec) {
      if ($("dg-spec-text")) $("dg-spec-text").textContent = dg.isHost ? "👁️ 隊長觀戰中（敵軍同步維持運作）· 可隨時復活" : "👁️ 倒地觀戰中 · 隊友持續作戰（可隨時復活）";
      updateReviveButtonsUi();
    }
  }

  const shBanner = $("shield-banner");
  if (shBanner) {
    shBanner.classList.toggle("hidden", !state.shieldOn || state.inDungeon);
    if (state.shieldOn && !state.inDungeon) {
      if (now < state.leaveShieldUntil) shBanner.textContent = `🛡️ 退隊強制保護中（剩 ${Math.max(1, Math.ceil((state.leaveShieldUntil - now) / 1000))}s）· 結束後自動解除`;
      else if (now < state.reviveShieldUntil) shBanner.textContent = `🛡️ 復活強制保護中（剩 ${Math.max(1, Math.ceil((state.reviveShieldUntil - now) / 1000))}s）· 結束後自動解除`;
      else shBanner.textContent = "🛡️ 保護裝置啟動中 · 已鎖定開火 / 煙霧 / 閃光 / 火箭";
    }
  }

  const ac = getActionLock(now), acBar = $("ac-banner");
  if (acBar) {
    if (ac.locked) { acBar.textContent = ac.banner; acBar.className = `ac-banner ${ac.type}`; }
    else acBar.className = "ac-banner hidden";
  }
  $("btn-fire")?.classList.toggle("locked", state.shieldOn || ac.locked || spec);
  $("btn-flash")?.classList.toggle("locked", state.shieldOn || ac.locked || spec || state.flashCount <= 0);
  $("btn-smoke")?.classList.toggle("locked", state.shieldOn || ac.locked || spec || state.smokeCount <= 0);
  $("btn-rocket")?.classList.toggle("locked", state.shieldOn || ac.locked || spec || state.riotActive || state.rockets <= 0);

  if ($("btn-flash")) $("btn-flash").textContent = state.flashCount > 0 ? `⚡ 閃光 ${state.flashCount}` : `⚡ ${fmtMMSS(state.flashRespawnAt - now)}`;
  if ($("btn-smoke")) $("btn-smoke").textContent = state.smokeCount > 0 ? `💨 煙霧 ${state.smokeCount}` : `💨 ${fmtMMSS(state.smokeRespawnAt - now)}`;

  const shBtn = $("btn-shield");
  if (shBtn) {
    if (now < state.leaveShieldUntil) { shBtn.textContent = `🛡️ 退隊 ${Math.max(1, Math.ceil((state.leaveShieldUntil - now) / 1000))}s`; shBtn.classList.add("active", "locked"); }
    else if (now < state.reviveShieldUntil) { shBtn.textContent = `${state.inDungeon ? "🛡️ 無敵" : "🛡️ 復活"} ${Math.max(1, Math.ceil((state.reviveShieldUntil - now) / 1000))}s`; shBtn.classList.add("active", "locked"); }
    else if (state.inDungeon) { shBtn.textContent = "🛡️ 副本中"; shBtn.classList.remove("active"); shBtn.classList.add("locked"); }
    else if (state.shieldOn) { shBtn.textContent = "🛡️ 護盾 開"; shBtn.classList.add("active"); shBtn.classList.remove("locked"); }
    else if (now < state.shieldLockUntil) { shBtn.textContent = `🔒 ${fmtMMSS(state.shieldLockUntil - now)}`; shBtn.classList.remove("active"); shBtn.classList.add("locked"); }
    else { shBtn.textContent = "🛡️ 護盾 關"; shBtn.classList.remove("active", "locked"); }
  }
  const logoutBtn = $("btn-logout");
  if (logoutBtn) {
    const locked = now < state.shieldLockUntil;
    logoutBtn.textContent = locked ? `🔒 無法登出（剩 ${fmtMMSS(state.shieldLockUntil - now)}）` : "登出返回大廳";
    logoutBtn.style.opacity = locked ? "0.45" : "1";
  }
  const rp = $("riot-pill");
  if (rp) {
    if (now < state.riotBrokenUntil) { rp.textContent = `⏳ ${fmtMMSS(state.riotBrokenUntil - now)}`; rp.classList.add("broken"); $("btn-riot")?.classList.add("locked"); }
    else { rp.textContent = `🛡️ ${state.riotHp}/${RIOT_MAX_HP}`; rp.classList.remove("broken"); $("btn-riot")?.classList.toggle("locked", spec); }
  }
  const deathOv = $("death-overlay");
  if (deathOv) {
    const dead = now < state.deadUntil;
    deathOv.classList.toggle("hidden", !dead);
    if (dead) { if ($("death-timer")) $("death-timer").textContent = fmtMMSS(state.deadUntil - now); updateReviveButtonsUi(); }
  }
  updateSupplyAndBuffTimers(state, now);
}

function openModal(id) {
  $("modal-backdrop")?.classList.remove("hidden");
  document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
  $(id)?.classList.remove("hidden");
}
function closeModals() {
  $("modal-backdrop")?.classList.add("hidden");
  document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
}
function renderArmory() {
  renderArmoryStylePills();
  const el = $("armory-list"); if (!el) return;
  el.innerHTML = "";
  WEAPONS.forEach((w) => {
    const row = document.createElement("div"); row.className = "armory-card";
    const sz = clamp(w.maxSpread * 2.0, 12, 34);
    row.innerHTML = `
      <div>
        <b>${w.name}</b>（${w.range}m · ${w.auto ? "連發" : "單發"} · 彈匣 ${w.mag}）
        <div class="muted">射速 ${(1000 / w.fireMs).toFixed(1)} 發/秒 · 換彈 ${(w.reloadMs / 1000).toFixed(1)}s · 傷害 ${w.minDmg}~${w.maxDmg}</div>
        <div class="muted">散佈 ±${w.baseSpread}° → 最大 ±${w.maxSpread}°</div>
      </div>
      <div class="armory-actions">
        <button type="button" class="btn-mini js-test-snd">🔊 試聽</button>
        <div class="spread-preview"><div class="spread-circle" style="width:${sz}px;height:${sz}px"></div></div>
      </div>`;
    row.querySelector(".js-test-snd")?.addEventListener("click", () => {
      playGunSound(w.id);
      if (w.auto) { setTimeout(() => playGunSound(w.id), w.fireMs); setTimeout(() => playGunSound(w.id), w.fireMs * 2); }
    });
    el.appendChild(row);
  });
  const rkRow = document.createElement("div"); rkRow.className = "armory-card";
  rkRow.innerHTML = `<div><b>🚀 火箭筒</b>（0～300m 滾輪測距）<div class="muted">爆傷半徑 15m · 傷害 35～90（隊友免傷，會誤傷自己）</div></div><div class="armory-actions"><button type="button" class="btn-mini js-test-rk">🔊 試聽</button></div>`;
  rkRow.querySelector(".js-test-rk")?.addEventListener("click", () => { playGunSound("rocket_launch"); setTimeout(() => playGunSound("rocket_boom"), 420); });
  el.appendChild(rkRow);
}
async function renderLeaderboard() {
  const el = $("rank-list"); if (!el) return;
  const now = serverNow();
  if (now - state.rankCache.ts > RANK_CACHE_MS && state.db) {
    el.innerHTML = "<div class='muted'>載入中…</div>";
    try {
      const { collection, query, orderBy, limit, getDocs } = state.fb;
      const snap = await getDocs(query(collection(state.db, "players"), orderBy("kills", "desc"), limit(15)));
      state.rankCache = { ts: now, rows: snap.docs.map((d) => d.data()) };
    } catch (_) { el.innerHTML = "<div class='muted'>讀取排行失敗</div>"; return; }
  }
  el.innerHTML = state.rankCache.rows.map((r, i) => `
    <div class="rank-row"><span><b>#${i + 1}</b> ${r.codename || "玩家"}</span><span class="mono-green">殺 ${r.kills || 0} / 死 ${r.deaths || 0} / ${r.points || 0}pt</span></div>`).join("") || "<div class='muted'>尚無戰績資料</div>";
}
function openFaceCalib() {
  const cands = [...state.enemies.values()];
  if (state.targetsEnabled) state.targets.forEach((t) => cands.push(t));
  if (cands.length === 0) { showToast("場上沒有其他玩家可對準校準"); return; }
  const applyTo = (t) => {
    state.compassOffset = Math.round(diffDeg(bearingDeg(state.lat, state.lng, t.lat, t.lng), normDeg(state.heading - state.compassOffset)));
    localStorage.setItem("ar_compass_offset", String(state.compassOffset));
    if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
    closeModals(); showToast(`🧭 已對準 ${t.codename} 完成校準 (${state.compassOffset}°)`);
  };
  if (cands.length === 1) { applyTo(cands[0]); return; }
  const list = $("calib-list"); if (!list) return;
  list.innerHTML = "";
  cands.forEach((t) => {
    const b = document.createElement("button"); b.type = "button"; b.className = "btn-secondary small-btn";
    b.textContent = `${isAllyPlayer(t, state) ? "[隊] " : ""}${t.codename || "玩家"} (${Math.round(distMeters(state.lat, state.lng, t.lat, t.lng))}m)`;
    b.addEventListener("click", () => applyTo(t)); list.appendChild(b);
  });
  openModal("modal-calib");
}

// ── 12. 登入 / 登出 ──
async function enterBattle(useGoogle) {
  if (!state.fbReady || !state.mockPassed) return;
  clearBootError();
  const pInput = readPartyInputs();
  if (!pInput.ok) { reportBootError(pInput.error); return; }

  const method = useGoogle ? "google" : "guest";
  const inputName = ($("input-codename")?.value || "").trim();
  const devLock = getDeviceLoginLock(serverNow());
  if (devLock) {
    const leftStr = fmtMMSS(devLock.lockUntil - serverNow());
    if (devLock.method !== method) {
      reportBootError(`🔒 同裝置鎖定中：${leftStr} 內僅限使用「${devLock.method === "guest" ? "遊客登入" : "Google 登入"}」。`);
      refreshDeviceLockUi(); return;
    }
    if (inputName && inputName !== devLock.codename) {
      reportBootError(`🔒 同裝置鎖定中：${leftStr} 內不可更換代號（綁定「${devLock.codename}」）。`);
      refreshDeviceLockUi(); return;
    }
  }

  ensureAudio();
  state.codename = devLock ? devLock.codename : (inputName || `獵鷹-${Math.floor(10 + Math.random() * 89)}`);

  try {
    const cred = useGoogle ? await state.fb.signInWithPopup(state.auth, new state.fb.GoogleAuthProvider()) : await state.fb.signInAnonymously(state.auth);
    const uid = cred.user.uid, now = serverNow();
    let partyKey = "", joinedCount = 1;
    if (pInput.partyCode) {
      partyKey = await buildPartyKey(pInput.partyCode, pInput.partyPass);
      const check = await validatePartyJoin(state.db, state.fb, uid, pInput.partyCode, partyKey, ACTIVE_WINDOW_MS, now);
      if (!check.ok) { reportBootError(check.error); return; }
      joinedCount = check.currentCount;
    }

    Object.assign(state, {
      isGoogle: useGoogle, uid, sessionId: generateSessionId(), loginTs: now,
      partyCode: pInput.partyCode, partyPass: pInput.partyPass, partyKey,
      partyJoinedAt: partyKey ? now : 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,
      inDungeon: false, dungeon: null, dungeonEnemies: [],
      kills: 0, deaths: 0, points: 0, coins: 0, starterClaimed: false, cheatFlags: 0,
      inv: createDefaultInv(), itemCdUntil: createDefaultCd(), activeBuff: null, daily: null, supplyOpen: false,
      rockets: 0, revives: 0, shieldLockUntil: 0, reviveShieldUntil: 0, leaveShieldUntil: 0, riotBrokenUntil: 0, riotHp: RIOT_MAX_HP, deadUntil: 0, hp: 100,
    });

    let tookOver = false, cloudClaimed = false;
    const snap = await state.fb.getDoc(state.fb.doc(state.db, "players", state.uid));
    if (snap.exists()) {
      const d = snap.data();
      if (d.online && state.loginTs - (d.lastSeenMs || 0) < ACTIVE_WINDOW_MS && d.sessionId) tookOver = true;
      state.kills = d.kills || 0; state.deaths = d.deaths || 0; state.points = d.points || 0;
      state.coins = Math.max(0, Number(d.coins || 0)); state.cheatFlags = Math.max(0, Number(d.cheatFlags || 0));
      cloudClaimed = Boolean(d.starterClaimed); state.inv = normalizeInv(d.inv); state.daily = d.daily || null;
      state.rockets = d.rockets || 0; state.revives = d.revives || 0;
      state.shieldLockUntil = d.shieldLockUntil || 0; state.riotBrokenUntil = d.riotBrokenUntil || 0;
      state.riotHp = d.riotBrokenUntil > state.loginTs ? 0 : (d.riotHp ?? RIOT_MAX_HP);
      state.deadUntil = d.deadUntil || 0; state.hp = d.deadUntil > state.loginTs ? 0 : (d.hp ?? 100);
    }

    ensureDailyReset(state);
    const gotStarter = claimStarterCoins(state, state.isGoogle, cloudClaimed);
    resetAntiCheatSession();
    try { localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ uid: state.uid, sessionId: state.sessionId, ts: state.loginTs })); } catch (_) {}
    saveDeviceLoginLock(method, state.codename, state.uid, state.loginTs);

    $("login-screen")?.classList.remove("active");
    $("game-screen")?.classList.add("active");
    state.inGame = true; state.rocketEquipped = false;
    closeTacMap(); spawnMedkits(); updateWeaponStrip(); renderSupplyStrip(); updateHudDom();

    await syncSelf(true, true);
    await calibrateServerTime(state.db, state.fb, state.uid);
    state.loginTs = serverNow();
    if (state.partyKey) state.partyJoinedAt = state.loginTs;
    ensureDailyReset(state);

    attachListeners(); syncDungeonMapMarkers(); refreshNearbyParkSites(state.lat, state.lng, false);
    if (isChenDevAccount()) showToast("🛠️ 歡迎開發者 Chen，V9.0 掩體／探頭／部位判定已就緒", 2400);
    if (state.partyCode) showToast(`👥 已加入小隊「${state.partyCode}」（目前 ${joinedCount}/6 人）`, 2600);
    if (gotStarter) showToast(`🎁 新用戶歡迎禮：獲得 ${STARTER_COINS} 遊戲幣！`, 3000);
    if (tookOver) showToast("⚠️ 已接管其他裝置的在線連線", 2600);
    await startSensorsAndCamera();
    startTutorial(false);
  } catch (err) {
    reportBootError(`登入失敗：${err.message}`);
  }
}

async function logoutGame(kicked = false, reason = "") {
  const now = serverNow();
  if (!kicked && now < state.shieldLockUntil) { showToast(`🔒 保護裝置鎖定中，無法登出（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`, 1800); return; }
  state.tutorial.active = false; clearTutorialHighlight(); $("tut-box")?.classList.add("hidden");
  cancelActiveAd();
  if (state.inDungeon && state.dungeon) {
    const dg = state.dungeon;
    if (dg.isTest && dg.testSnapshot) restoreTestSnapshot(dg.testSnapshot);
    else if (!dg.isHost && dg.hostUid) await sendHitDoc(dg.hostUid, 0, "__DG_LEAVE__", { runId: dg.runId });
    else if (dg.isHost) {
      await releaseSiteSlot(state.db, state.fb, dg.site, state, false, dg.prevCooldownUntil, dg.difficulty, {
        runId: dg.runId, failedPenalty: !dg.isTest && !dg.site?.isAirdrop, failReason: "⚠️ 隊長離線，副本已結束",
      });
    }
    state.inDungeon = false; state.dungeon = null; state.dungeonEnemies = [];
    if (state.hp <= 0) state.hp = 10;
  }
  flushBurstQueue(); flushMobHitQueue(); detachListeners(); closeTacMap();
  if (!kicked && state.db && state.uid) {
    try {
      await state.fb.setDoc(state.fb.doc(state.db, "players", state.uid), {
        online: false, inDungeon: false, partyCode: "", partyKey: "", partyJoinedAt: 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,
        hp: state.hp, riotHp: state.riotHp, riotBrokenUntil: state.riotBrokenUntil, inv: state.inv, rockets: state.rockets,
      }, { merge: true });
    } catch (_) {}
  }
  const video = $("cam-video");
  if (video?.srcObject) { video.srcObject.getTracks().forEach((tr) => tr.stop()); video.srcObject = null; }
  Object.assign(state, {
    inGame: false, firing: false, riotActive: false, rocketEquipped: false,
    shieldOn: false, reviveShieldUntil: 0, leaveShieldUntil: 0, activeBuff: null,
    partyCode: "", partyPass: "", partyKey: "", partyJoinedAt: 0, partyLeaderUid: "", partyLeaderUpdatedAt: 0,
  });
  state.enemies.clear();
  closeModals();
  $("game-screen")?.classList.remove("active");
  $("login-screen")?.classList.add("active");
  refreshDeviceLockUi();
  if (kicked && reason) reportBootError(reason);
}

// ── 13. 事件綁定與啟動 ──
function bindUiEvents() {
  on("btn-recheck-gps", "click", runAntiMockGpsCheck);
  on("btn-guest-login", "click", () => enterBattle(false));
  on("btn-google-login", "click", () => enterBattle(true));

  const openMapAndTut = () => { state.firing = false; openTacMap(); advanceTutorialIf(4); };
  on("radar-wrap", "click", openMapAndTut);
  on("radar-tag", "click", openMapAndTut);
  on("btn-map", "click", openMapAndTut);

  on("btn-tut-skip", "click", () => finishTutorial(false));
  on("btn-tut-replay", "click", () => { closeModals(); startTutorial(true); });

  on("btn-floor-down", "click", () => { state.floor = Math.max(-5, state.floor - 1); updateHudDom(); syncSelf(true); });
  on("btn-floor-up", "click", () => { state.floor = Math.min(99, state.floor + 1); updateHudDom(); syncSelf(true); });
  on("btn-calib", "click", openFaceCalib);
  on("btn-calib-modal", "click", openFaceCalib);
  on("btn-pickup-med", "click", pickupNearestMedkit);

  on("btn-near-dungeon", "click", () => { const sid = $("btn-near-dungeon")?.dataset?.siteId; if (sid) openDungeonModal(sid); });
  on("btn-open-airdrop", "click", openAirdropChest);
  on("btn-dungeon-exit", "click", () => {
    if (!state.inDungeon) return;
    if (!state.dungeon?.isHost) { exitCoopMemberLocal("🏳️ 已撤退離開共鬥副本", true); return; }
    failDungeonRun(state.dungeon?.isTest ? "🏳️ 已退出測試副本（已還原血量、護盾與消耗道具）" : "🏳️ 隊長已撤退離開副本", true);
  });
  on("btn-dg-join", "click", joinCoopDungeon);
  on("btn-dg-start", "click", () => startDungeonRun(false));
  on("btn-dg-start-key", "click", () => startDungeonRun(true));
  on("btn-dg-spec-revive", "click", handleDungeonTicketRevive);
  on("btn-dg-spec-ad", "click", handleDungeonAdRevive);
  on("btn-dg-wipe-revive", "click", handleDungeonTicketRevive);
  on("btn-dg-wipe-ad", "click", handleDungeonAdRevive);
  on("btn-dg-wipe-giveup", "click", () => {
    if (!state.inDungeon || !state.dungeon) return;
    if (!state.dungeon.isHost) { exitCoopMemberLocal("🏳️ 已放棄並離開共鬥副本", true); return; }
    failDungeonRun(state.dungeon.isTest ? "🏳️ 已放棄測試副本（已還原血量、護盾與消耗道具）" : "💀 已放棄搶救，全隊撤出副本", true);
  });

  on("chk-dg-test", "change", (e) => {
    setTestSiteEnabled(e.target.checked, state.lat, state.lng, state.heading);
    syncDungeonMapMarkers();
    if ($("set-dg-status")) $("set-dg-status").textContent = getDungeonStats().osmStatus;
    if (e.target.checked) showToast("🧪 已在眼前 15m 生成測試據點（免冷卻·不計獎勵）");
  });
  on("sel-dg-test-variant", "change", (e) => {
    setTestSiteVariant(e.target.value); syncDungeonMapMarkers();
    showToast(`🎛️ 測試據點已切換為「${e.target.selectedOptions?.[0]?.text || e.target.value}」`, 1600);
  });
  on("btn-dg-rescan", "click", async () => {
    showToast("🌲 正在掃描附近公園與園區…", 1400);
    await refreshNearbyParkSites(state.lat, state.lng, true);
    syncDungeonMapMarkers();
    if ($("set-dg-status")) $("set-dg-status").textContent = getDungeonStats().osmStatus;
    showToast(`🌲 ${getDungeonStats().osmStatus}`, 2000);
  });
  on("btn-dg-spawn-airdrop", "click", () => { spawnAirdropNow(state.lat, state.lng); syncDungeonMapMarkers(); });
  on("btn-dg-reset-cd", "click", () => { clearTestSiteCooldown(); showToast("⏱️ 測試據點已改為永久免冷卻", 1400); });

  on("btn-flash", "click", () => throwGrenade("flash"));
  on("btn-smoke", "click", () => throwGrenade("smoke"));
  on("btn-shield", "click", toggleProtectionShield);
  on("btn-rocket", "click", () => toggleRocketEquip(false));
  on("btn-reload", "click", startReload);
  on("btn-scope", "click", cycleScope);
  on("rw-btn-up", "click", () => { setRocketDist(state.rocketDist + 1, true); playTone("tick"); });
  on("rw-btn-down", "click", () => { setRocketDist(state.rocketDist - 1, true); playTone("tick"); });
  on("rw-btn-cancel", "click", () => toggleRocketEquip(true));

  on("btn-riot", "pointerdown", (e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); holdRiotShield(e.pointerId); });
  const endRiot = (e) => { if (state.riotPointerId === e.pointerId) releaseRiotShield(); };
  on("btn-riot", "pointerup", endRiot); on("btn-riot", "pointercancel", endRiot);

  on("btn-fire", "pointerdown", (e) => {
    e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId);
    state.firePointerId = e.pointerId; state.firing = true;
    $("btn-fire")?.classList.add("firing"); tryFireShot();
  });
  const endFire = (e) => {
    if (state.firePointerId === e.pointerId) {
      state.firing = false; state.firePointerId = null; $("btn-fire")?.classList.remove("firing");
      flushBurstQueue(); flushMobHitQueue();
    }
  };
  on("btn-fire", "pointerup", endFire); on("btn-fire", "pointercancel", endFire);

  on("btn-armory", "click", () => { renderArmory(); openModal("modal-armory"); });
  on("btn-open-sound-test", "click", () => { renderArmory(); openModal("modal-armory"); });
  on("sel-sound-style", "change", (e) => { setSoundStyle(e.target.value); playGunSound(WEAPONS[state.weaponIdx].id, e.target.value); });
  on("btn-shop", "click", () => {
    if (state.inDungeon && state.dungeon?.isTest) { showToast("🧪 測試副本中暫時鎖定商店（結束後自動歸還道具）", 1800); return; }
    openShopModal();
  });
  on("btn-rank", "click", () => { openModal("modal-rank"); renderLeaderboard(); });
  on("btn-settings", "click", () => {
    const ac = getAntiCheatStats(), dg = getDungeonStats();
    if ($("chk-fullscreen")) $("chk-fullscreen").checked = isFullscreenNow();
    if ($("set-dg-status")) $("set-dg-status").textContent = `${dg.osmStatus} · 輪替剩 ${fmtDuration(dg.nextRotationMs)}`;
    if ($("sel-dg-test-variant")) $("sel-dg-test-variant").value = getTestSiteVariant();
    if ($("set-ac-speed")) $("set-ac-speed").textContent = `${ac.speedKmh} km/h${ac.isDriving ? " (行車鎖槍)" : ""}`;
    if ($("set-ac-status")) $("set-ac-status").textContent = `違規 ${ac.strikes}/${ac.maxStrikes} · 累計 ${state.cheatFlags} · 攔截異常 ${ac.droppedHits}`;
    if ($("set-ac-clock")) $("set-ac-clock").textContent = ac.timeCalibrated ? `已校正（偏差 ${ac.offsetSec}s）` : "尚未取得";
    if ($("stat-skipped")) $("stat-skipped").textContent = state.stats.skipped;
    if ($("stat-batched")) $("stat-batched").textContent = state.stats.batched;
    if ($("stat-gps-drop")) $("stat-gps-drop").textContent = state.stats.gpsDrop;
    if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
    if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google" : "遊客"}${state.partyCode ? ` · 小隊 ${state.partyCode}` : " · 單人"})`;
    if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
    if ($("sel-sound-style")) $("sel-sound-style").value = state.soundStyle;
    openModal("modal-settings");
  });

  on("chk-fullscreen", "change", (e) => toggleFullscreenMode(e.target.checked));
  const syncFsCheckbox = () => { if ($("chk-fullscreen")) $("chk-fullscreen").checked = isFullscreenNow(); };
  document.addEventListener("fullscreenchange", syncFsCheckbox);
  document.addEventListener("webkitfullscreenchange", syncFsCheckbox);

  on("modal-backdrop", "click", (e) => { if (e.target.id === "modal-backdrop" || e.target.dataset?.close === "1") closeModals(); });
  on("btn-buy-rocket", "click", () => {
    if (state.points < ROCKET_COST) { showToast("積分不足"); return; }
    state.points -= ROCKET_COST; state.rockets += 1; playTone("hit");
    renderShopModal(); updateHudDom(); syncSelf(true);
  });
  on("btn-buy-revive", "click", () => {
    if (state.points < REVIVE_COST) { showToast("積分不足"); return; }
    state.points -= REVIVE_COST; state.revives += 1; playTone("hit");
    renderShopModal(); updateHudDom(); syncSelf(true);
  });
  on("btn-use-revive", "click", () => {
    if (state.revives <= 0) { showToast("沒有復活卷"); return; }
    state.revives -= 1;
    applyPvpRevive(100, null, "🎟️ 已使用立即復活卷！滿血復活 · 強制保護 3 秒");
  });
  on("btn-ad-revive", "click", handleAdReviveClick);

  on("chk-targets", "change", (e) => { state.targetsEnabled = e.target.checked; if (state.targetsEnabled) spawnTestTargets(); });
  on("chk-ai", "change", (e) => toggleAiMagnet(e.target.checked));
  on("rng-compass", "input", (e) => {
    state.compassOffset = Number(e.target.value);
    localStorage.setItem("ar_compass_offset", String(state.compassOffset));
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
  });
  on("btn-logout", "click", () => logoutGame(false));

  window.addEventListener("storage", (e) => {
    if (e.key !== SESSION_STORAGE_KEY || !e.newValue || !state.inGame) return;
    try {
      const data = JSON.parse(e.newValue);
      if (data.uid === state.uid && data.sessionId !== state.sessionId) logoutGame(true, "此帳號已在另一個瀏覽器分頁登入，本分頁已強制登出。");
    } catch (_) {}
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { flushBurstQueue(); flushMobHitQueue(); }
    else if (state.inGame) grantGpsExemption();
  });
  window.addEventListener("beforeunload", (e) => {
    if (state.inGame && serverNow() < state.shieldLockUntil) { e.preventDefault(); e.returnValue = ""; }
  });
}

try {
  initAudio(() => state.soundStyle);
  initTutorial({ getState: () => state, spawnTestTargets, showToast, playTone, updateHudDom, syncSelf });
  initAntiCheat({
    getState: () => state, distMeters, showToast,
    onStrike: () => { updateHudDom(); syncSelf(true); },
    onKick: (reason) => { syncSelf(true); logoutGame(true, reason); },
  });
  initRocketWheel();
  initTacMap({
    getState: () => state, now: serverNow, isAlly: (p) => isAllyPlayer(p, state),
    distMeters, bearingDeg, offsetLatLng, showToast, onSetRocketDist: (d) => setRocketDist(d, true),
  });
  initShopUi({ getState: () => state, now: serverNow, showToast, playTone, syncSelf, openModal, updateHudDom, fmtMMSS, RIOT_MAX_HP });
  initPartyUi({
    getState: () => state, now: serverNow, activeWindowMs: ACTIVE_WINDOW_MS,
    distMeters, showToast, openModal, onLeaveParty: handleLeaveParty, onTransferLeader: handleTransferPartyLeader,
  });
  initDungeon({
    getState: () => state, now: serverNow, distMeters, offsetLatLng, fmtMMSS: fmtDuration, showToast,
    onSitesUpdated: () => syncDungeonMapMarkers(),
    onSlotUpdated: (sid, slot) => handleDungeonSlotUpdate(sid, slot),
  });
  bindUiEvents();
  refreshDeviceLockUi();
  runAntiMockGpsCheck();
  initFirebase();
  requestAnimationFrame(mainLoop);
  setInterval(() => { if (!state.inGame) refreshDeviceLockUi(); }, 1000);
} catch (err) {
  reportBootError(`啟動失敗：${err.message}`);
}
