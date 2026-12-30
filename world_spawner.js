// ==========================================================
// GLOBAL AR HUNT V12 - 都市鋪裝道路物資生成、防篡改帳本整合、地理分區與排行榜模組 (world_spawner.js)
// 1. 自 game.js 拆出世界地圖物資與地理分區邏輯，降低主控體積並消除冗餘
// 2. 醫療包改採都市網格＋已驗證鋪裝道路生成 ({ requireRoad: true })，排除海域／河湖／山區／軍事區，不在登入瞬間於玩家身旁盲刷
// 3. 整合 anticheat.js?v=12.0（防作弊鎖槍／伺服器對時）與防篡改經濟帳本 (captureAcLedger / verifyAntiTamperIntegrity)
// 4. 全面移除系統 Emoji，改採 pixel_icons.js?v=12.0 繪製原創像素圖示
// ==========================================================
import { $, distMeters, escHtml } from "./utils.js?v=12.0";
import {
  CLOCK_SKEW_GRACE_MS, VEHICLE_SHIELD_MIN_KMH, TELEPORT_VIOLATION_KMH,
  MAX_AC_VIOLATIONS, state, nowMs,
} from "./state.js?v=12.0";
import { pickRoadsidePoint, isNearMilitaryZone } from "./parks_data.js?v=12.0";
import {
  calcGeoCell, getNeighborGeoCells, resolveGeoRegion, getCountryFlag, guessContinentByCoords,
} from "./geo_region.js?v=12.0";
import { t, getContinentLabel } from "./i18n.js?v=12.0";
import {
  initAntiCheat, resetAntiCheatSession, getActionLock, calibrateServerTime,
} from "./anticheat.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const GUEST_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;
const MEDKIT_TARGET_COUNT = 2;
const MEDKIT_MIN_DIST_M = 35;
const MEDKIT_MAX_DIST_M = 165;
const MEDKIT_PRUNE_DIST_M = 460;
const MEDKIT_GRID_STEP_DEG = 0.0025; // 約 275m 都市街廓網格
const MEDKIT_RETRY_COOLDOWN_MS = 8000;

let deps = {
  getDb: () => null,
  getFb: () => null,
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
  attachPlayersListener: () => {},
  isTacMapOpen: () => false,
  updateTacMap: () => {},
  forceKickDuplicateSession: () => {},
  sendDevReviveEvent: () => {},
};

let acLedger = null;
let acLoadingCloud = false;
let activeGeoCell = "";
let lastCountryFetchMs = 0;
let currentRankScope = "global";
const rankCache = new Map();

let lastMedkitGridKey = "";
let lastMedkitAttemptMs = 0;

export function initWorldSpawner(options = {}) {
  deps = { ...deps, ...options };
  initAntiCheat({
    getState: () => state,
    distMeters,
    showToast: (msg, dur) => deps.showToast(msg, dur),
    onStrike: (_strikes, reason) => recordAntiCheatViolation(reason),
    onKick: (reason) => deps.forceKickDuplicateSession(reason),
  });
}

export function resetWorldSession() {
  activeGeoCell = "";
  lastMedkitGridKey = "";
  lastMedkitAttemptMs = 0;
  resetAntiCheatSession();
}

export function calibrateWorldServerClock() {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (db && fb && state.uid) {
    calibrateServerTime(db, fb, state.uid).catch(() => {});
  }
}

export function setAcLoadingCloud(flag) {
  acLoadingCloud = Boolean(flag);
}

export function getCurrentRankScope() {
  return currentRankScope;
}

export function getActiveGeoCell() {
  return activeGeoCell;
}

export function setActiveGeoCell(cell) {
  activeGeoCell = String(cell || "");
}

// ── 都市鋪裝道路醫療包生成器（排除水體／山區／軍事區，不在未取得道路資料時於玩家腳邊盲刷） ──
function makeGridKey(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  return `${Math.floor(lat / MEDKIT_GRID_STEP_DEG)}_${Math.floor(lng / MEDKIT_GRID_STEP_DEG)}`;
}

export function ensureLocalMedkits(force = false) {
  if (!Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return;
  const now = nowMs();

  // 清除距離玩家過遠或落入軍事管制區的舊點位
  state.medkits = (state.medkits || []).filter((m) => {
    if (!m || !Number.isFinite(m.lat) || !Number.isFinite(m.lng)) return false;
    if (distMeters(state.lat, state.lng, m.lat, m.lng) > MEDKIT_PRUNE_DIST_M) return false;
    if (isNearMilitaryZone(m.lat, m.lng)) return false;
    return true;
  });

  if (state.medkits.length >= MEDKIT_TARGET_COUNT) return;
  if (!force && now - lastMedkitAttemptMs < MEDKIT_RETRY_COOLDOWN_MS) return;
  lastMedkitAttemptMs = now;
  lastMedkitGridKey = makeGridKey(state.lat, state.lng);

  // 透過都市鋪裝道路節點輪替取點（requireRoad: true 確保無道路快取時不盲刷）
  const baseHeading = (Number(state.heading) || 0) + (Math.floor(now / 600000) * 53) % 360;
  let guard = 0;
  while (state.medkits.length < MEDKIT_TARGET_COUNT && guard < 8) {
    guard += 1;
    const sectorHeading = (baseHeading + guard * 97) % 360;
    const pt = pickRoadsidePoint(
      state.lat, state.lng,
      MEDKIT_MIN_DIST_M, MEDKIT_MAX_DIST_M,
      sectorHeading,
      { requireRoad: true }
    );
    if (!pt || !Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) break;
    if (isNearMilitaryZone(pt.lat, pt.lng)) continue;
    const tooClose = state.medkits.some((m) => distMeters(m.lat, m.lng, pt.lat, pt.lng) < 35);
    if (tooClose) continue;
    state.medkits.push({
      id: `med_${now}_${state.medkits.length}_${guard}`,
      lat: pt.lat,
      lng: pt.lng,
      roadVerified: true,
    });
  }
}

export function stepWorldMedkits(now = nowMs()) {
  if (!state.inGame || !state.hasGps) return;
  const gridKey = makeGridKey(state.lat, state.lng);
  if ((state.medkits || []).length < MEDKIT_TARGET_COUNT || (gridKey && gridKey !== lastMedkitGridKey)) {
    ensureLocalMedkits(false);
  }
  void now;
}

// ── 防篡改帳本與異常回滾（納入倉庫遊戲幣與濾毒罐存量） ──
export function captureAcLedger() {
  const partsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const invSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  acLedger = {
    coins: Math.max(0, Math.floor(Number(state.coins || 0))),
    stashCoins: Math.max(0, Math.floor(Number(state.stashCoins || 0))),
    points: Math.max(0, Math.floor(Number(state.points || 0))),
    techStones: Math.max(0, Math.floor(Number(state.techStones || 0))),
    revives: Math.max(0, Math.floor(Number(state.revives || 0))),
    partsSum,
    invSum,
    craftPartsCopy: { ...(state.craftParts || {}) },
    invCopy: { ...(state.inv || {}) },
  };
}

export function recordAntiCheatViolation(reason) {
  state.acViolations += 1;
  deps.showToast(`[防作弊警告 ${state.acViolations}/${MAX_AC_VIOLATIONS}] ${reason}`, 3200);
  deps.updateHudDom();
  if (state.acViolations >= MAX_AC_VIOLATIONS) {
    deps.forceKickDuplicateSession(`防作弊系統：${reason}（違規達 ${MAX_AC_VIOLATIONS} 次，已強制踢出）`);
  }
}

export function verifyAntiTamperIntegrity() {
  if (!state.inGame || acLoadingCloud || state.devTestMode || !acLedger) return;
  const curCoins = Number(state.coins || 0);
  const curStashCoins = Number(state.stashCoins || 0);
  const curPts = Number(state.points || 0);
  const curStones = Number(state.techStones || 0);
  const curRevives = Number(state.revives || 0);
  const curPartsSum = Object.values(state.craftParts || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);
  const curInvSum = Object.values(state.inv || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0);

  const badNum = !Number.isFinite(curCoins) || !Number.isFinite(curStashCoins) || !Number.isFinite(curPts)
    || curCoins < 0 || curStashCoins < 0 || curPts < 0;
  const totalCoinDelta = (curCoins + curStashCoins) - (acLedger.coins + acLedger.stashCoins);
  if (badNum || totalCoinDelta > 12000 || curPts - acLedger.points > 3500 || curStones - acLedger.techStones > 15
      || curRevives - acLedger.revives > 10 || curPartsSum - acLedger.partsSum > 45 || curInvSum - acLedger.invSum > 45) {
    state.coins = acLedger.coins;
    state.stashCoins = acLedger.stashCoins;
    state.points = acLedger.points;
    state.techStones = acLedger.techStones;
    state.revives = acLedger.revives;
    state.craftParts = { ...acLedger.craftPartsCopy };
    state.inv = { ...acLedger.invCopy };
    recordAntiCheatViolation("偵測異常數值覆寫，已強制回滾");
    return;
  }
  captureAcLedger();
}

export function getAcLockState() {
  const acMod = getActionLock(nowMs());
  if (acMod?.locked && acMod.type === "cheat") {
    return { locked: true, reason: acMod.banner || "[異常定位] 暫時鎖定作戰" };
  }
  // 40~180 km/h 真實乘車安全保護僅適用於手機 GPS 實境模式；PC 虛擬載具駕駛不受此限
  if (state.platform !== "pc") {
    if (state.vehicleShieldOn || (state.speedKmh >= VEHICLE_SHIELD_MIN_KMH && state.speedKmh <= TELEPORT_VIOLATION_KMH)) {
      return { locked: true, reason: `[載具安全保護] ${Math.round(state.speedKmh)} km/h (40~180)：自動保護已啟動` };
    }
    if (acMod?.locked) {
      return { locked: true, reason: acMod.banner || "[載具保護] 自動保護已啟動" };
    }
  }
  return { locked: false, reason: "" };
}

// ── 11km 九宮格地理分區、國家視野與全球／五大洲排行榜 ──
export async function updateGeoRegionState(force = false) {
  const newCell = calcGeoCell(state.lat, state.lng);
  const cellChanged = newCell !== state.geoCell;
  state.geoCell = newCell;
  state.geoNeighborCells = getNeighborGeoCells(state.lat, state.lng);
  if (!state.continent) state.continent = guessContinentByCoords(state.lat, state.lng);

  if (force || cellChanged || !state.countryCode || (nowMs() - (state.geoResolvedAt || 0)) > 6 * 60 * 60 * 1000) {
    try {
      const reg = await resolveGeoRegion(state.lat, state.lng, force);
      state.geoCell = reg.geoCell;
      state.geoNeighborCells = reg.neighborCells;
      state.countryCode = reg.countryCode;
      state.countryName = reg.countryName;
      state.continent = reg.continent;
      state.geoResolvedAt = nowMs();
    } catch (_) {}
  }

  if (state.inGame && deps.getDb() && newCell !== activeGeoCell) {
    deps.attachPlayersListener();
    deps.syncSelf(true);
  }
}

export async function refreshCountryMapData(force = false) {
  const db = deps.getDb();
  const fb = deps.getFb();
  if (!db || !fb?.collection || !fb?.getDocs || !fb?.query || !fb?.where) return;
  const now = nowMs();
  if (!force && now - lastCountryFetchMs < 25000) return;
  lastCountryFetchMs = now;

  if (!state.countryCode || state.countryCode === "GLOBAL") {
    await updateGeoRegionState(false);
  }
  const cc = state.countryCode;
  if (!cc || cc === "GLOBAL") return;

  try {
    const pSnap = await fb.getDocs(fb.query(fb.collection(db, "players"), fb.where("countryCode", "==", cc)));
    const nextMap = new Map();
    pSnap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || !d.uid || d.uid === state.uid || !d.online) return;
      if (Math.abs(now - (d.lastSeenMs || 0)) > CLOCK_SKEW_GRACE_MS) return;
      nextMap.set(d.uid, d);
    });
    state.countryPlayers = nextMap;

    const dSnap = await fb.getDocs(fb.collection(db, "dungeon_slots"));
    const slots = [];
    dSnap.forEach((docSnap) => {
      const s = docSnap.data();
      if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) return;
      if (s.countryCode && s.countryCode !== cc) return;
      const isAct = s.status === "active" && (!s.expiresAt || now < s.expiresAt);
      const isCd = s.status === "cooldown" && s.cooldownUntil && now < s.cooldownUntil;
      if (isAct || isCd) slots.push(s);
    });
    state.countryDungeonSlots = slots;

    if (deps.isTacMapOpen()) deps.updateTacMap(state, true);
  } catch (_) {}
}

let currentRankPlatform = "all"; // "all" | "mobile" | "pc"

export function setRankPlatformFilter(plat) {
  currentRankPlatform = ["mobile", "pc"].includes(plat) ? plat : "all";
  return loadAndRenderRankModal(currentRankScope, currentRankPlatform);
}

export async function loadAndRenderRankModal(scope = "global", platformFilter = null) {
  currentRankScope = scope || "global";
  if (platformFilter !== null) {
    currentRankPlatform = ["mobile", "pc"].includes(platformFilter) ? platformFilter : "all";
  }
  const db = deps.getDb();
  const fb = deps.getFb();
  const list = $("rank-list");
  const infoEl = $("rank-scope-info");
  document.querySelectorAll("#rank-region-tabs [data-rank-scope]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rankScope === currentRankScope);
  });
  document.querySelectorAll("#rank-platform-tabs [data-rank-platform]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rankPlatform === currentRankPlatform);
  });
  if (infoEl) infoEl.textContent = `${getContinentLabel(currentRankScope)} · ${t("rankLoading")}`;
  if (list) list.innerHTML = `<p class="muted" style="text-align:center;padding:18px 0;">${escHtml(t("rankLoading"))}</p>`;

  const now = nowMs();
  const cacheKey = `${currentRankScope}:${currentRankPlatform}`;
  const cached = rankCache.get(cacheKey);
  let allRows = null;

  if (cached && (now - cached.ts) < 60000) {
    allRows = cached.rows;
  } else {
    const mapByUid = new Map();
    const putRow = (uid, name, kills, pts, countryCode, continent, self, dead, isGoogle, guildName = "", guildIcon = "", platform = "mobile", mobilePts = null, mobileKills = null, pcPts = null, pcKills = null) => {
      if (!uid) return;
      const totPts = Math.max(0, Number(pts || 0));
      const totKills = Math.max(0, Number(kills || 0));
      const plat = platform === "pc" ? "pc" : "mobile";
      const hasSplit = (mobilePts != null) || (pcPts != null) || (mobileKills != null) || (pcKills != null);
      const mPts = mobilePts != null ? Math.max(0, Number(mobilePts || 0)) : (!hasSplit && plat !== "pc" ? totPts : 0);
      const mKills = mobileKills != null ? Math.max(0, Number(mobileKills || 0)) : (!hasSplit && plat !== "pc" ? totKills : 0);
      const pPts = Math.max(0, Number(pcPts || 0));
      const pKills = Math.max(0, Number(pcKills || 0));
      mapByUid.set(uid, {
        uid, name: name || "特勤", kills: totKills, pts: totPts,
        mobilePts: mPts, mobileKills: mKills, pcPts: pPts, pcKills: pKills,
        countryCode: String(countryCode || ""), continent: String(continent || ""),
        self: Boolean(self), dead: Boolean(dead), isGoogle: Boolean(isGoogle),
        guildName: String(guildName || "").trim(), guildIcon: String(guildIcon || "").trim(),
        platform: plat,
      });
    };

    if (currentRankScope === "global" || state.continent === currentRankScope) {
      putRow(
        state.uid, state.codename, state.kills, state.points, state.countryCode, state.continent,
        true, state.manualRevivePending || now < (state.deadUntil || 0), Boolean(state.isGoogle || state.boundCodename),
        state.guildName, state.guildIcon, state.platform,
        state.mobilePoints, state.mobileKills, state.pcPoints, state.pcKills
      );
    }
    state.enemies.forEach((e) => {
      if (currentRankScope !== "global" && e.continent && e.continent !== currentRankScope) return;
      putRow(
        e.uid, e.codename, e.kills, e.points, e.countryCode, e.continent,
        false, (e.deadUntil || 0) > now || (e.hp ?? 100) <= 0, Boolean(e.isGoogle || e.boundCodename),
        e.guildName, e.guildIcon, e.platform,
        e.mobilePoints, e.mobileKills, e.pcPoints, e.pcKills
      );
    });

    if (db && fb?.collection && fb?.getDocs) {
      const ingestSnap = (snap) => {
        snap?.forEach?.((docSnap) => {
          const d = docSnap.data();
          if (!d || !d.uid) return;
          if (currentRankScope !== "global" && d.continent !== currentRankScope) return;
          const isGoogleAcct = Boolean(d.isGoogle || d.boundCodename);
          if (!isGoogleAcct && d.uid !== state.uid && (!d.lastSeenMs || (now - d.lastSeenMs) > GUEST_EXPIRE_MS)) {
            return;
          }
          const isLiveOnline = Boolean(d.online && d.lastSeenMs && Math.abs(now - d.lastSeenMs) <= 120000);
          putRow(
            d.uid, d.codename, d.kills, d.points, d.countryCode, d.continent,
            d.uid === state.uid,
            Boolean(isLiveOnline && ((d.deadUntil || 0) > now || (d.hp ?? 100) <= 0)),
            isGoogleAcct, d.guildName, d.guildIcon, d.platform,
            d.mobilePoints, d.mobileKills, d.pcPoints, d.pcKills
          );
        });
      };
      try {
        let q;
        if (currentRankScope === "global" && fb.orderBy && fb.limit) {
          q = fb.query(fb.collection(db, "players"), fb.orderBy("points", "desc"), fb.limit(60));
        } else if (fb.where) {
          q = fb.query(fb.collection(db, "players"), fb.where("continent", "==", currentRankScope));
        } else {
          q = fb.collection(db, "players");
        }
        ingestSnap(await fb.getDocs(q));
      } catch (_) {}

      if (currentRankScope === "global" && fb.orderBy && fb.limit && (currentRankPlatform === "pc" || currentRankPlatform === "mobile")) {
        const orderField = currentRankPlatform === "pc" ? "pcPoints" : "mobilePoints";
        try {
          const pq = fb.query(fb.collection(db, "players"), fb.orderBy(orderField, "desc"), fb.limit(40));
          ingestSnap(await fb.getDocs(pq));
        } catch (_) {}
      }
    }

    allRows = Array.from(mapByUid.values());
    rankCache.set(cacheKey, { ts: now, rows: allRows });
  }

  let rows;
  if (currentRankPlatform === "mobile") {
    rows = allRows
      .filter((r) => r.mobilePts > 0 || r.mobileKills > 0 || (r.pcPts === 0 && r.pcKills === 0 && r.platform === "mobile"))
      .map((r) => ({ ...r, showPts: r.mobilePts, showKills: r.mobileKills }))
      .sort((a, b) => (b.showPts - a.showPts) || (b.showKills - a.showKills))
      .slice(0, 30);
  } else if (currentRankPlatform === "pc") {
    rows = allRows
      .filter((r) => r.pcPts > 0 || r.pcKills > 0 || r.platform === "pc")
      .map((r) => ({ ...r, showPts: r.pcPts, showKills: r.pcKills }))
      .sort((a, b) => (b.showPts - a.showPts) || (b.showKills - a.showKills))
      .slice(0, 30);
  } else {
    rows = allRows
      .map((r) => ({ ...r, showPts: r.pts, showKills: r.kills }))
      .sort((a, b) => (b.showPts - a.showPts) || (b.showKills - a.showKills))
      .slice(0, 30);
  }

  const platLabel = currentRankPlatform === "pc" ? "PC 模擬" : (currentRankPlatform === "mobile" ? "手機實境" : "全平台");
  const modeNote = currentRankPlatform === "all"
    ? "資產與積分全平台共用"
    : "僅計本平台戰績 · 帳號資產共通";
  if (infoEl) {
    const myRegionCode = String(state.countryCode || getCountryFlag(state.countryCode) || "--").toUpperCase();
    infoEl.textContent = `${getContinentLabel(currentRankScope)} · ${platLabel} Top ${rows.length}（${modeNote} · 本人 ${myRegionCode}）`;
  }
  if (!list) return;
  if (!rows.length) {
    list.innerHTML = `<p class="muted" style="text-align:center;padding:18px 0;">${escHtml(t("rankEmpty"))}</p>`;
    return;
  }

  const deadIcon = pxIconHtml("skull", 12);
  const revIcon = pxIconHtml("sparkle", 12);
  list.innerHTML = rows.map((r, i) => {
    const posCls = i === 0 ? " top-1" : (i === 1 ? " top-2" : (i === 2 ? " top-3" : ""));
    const regionTag = r.countryCode
      ? `<span class="rank-region">[${escHtml(getCountryFlag(r.countryCode))}]</span>`
      : "";
    const hasBothPlatforms = r.mobilePts > 0 && r.pcPts > 0;
    const platTag = currentRankPlatform === "pc"
      ? `<span class="rank-acct" style="background:rgba(56,189,248,0.22);color:#7dd3fc;">PC</span>`
      : (currentRankPlatform === "mobile"
        ? `<span class="rank-acct" style="background:rgba(34,197,94,0.18);color:#86efac;">AR</span>`
        : (hasBothPlatforms
          ? `<span class="rank-acct" style="background:rgba(168,85,247,0.22);color:#d8b4fe;">AR+PC</span>`
          : (r.platform === "pc"
            ? `<span class="rank-acct" style="background:rgba(56,189,248,0.22);color:#7dd3fc;">PC</span>`
            : `<span class="rank-acct" style="background:rgba(34,197,94,0.18);color:#86efac;">AR</span>`)));
    const guildTag = r.guildName
      ? `<span class="rank-guild">${pxIconHtml(r.guildIcon || "guild", 10)}${escHtml(r.guildName)}</span>`
      : "";
    const deadTag = r.dead ? `<span class="rank-dead">${deadIcon} 倒地</span>` : "";
    const acctBadge = r.isGoogle
      ? `<span class="rank-acct is-google">G</span>`
      : `<span class="rank-acct is-guest">遊客</span>`;
    const revBtn = (state.devTestMode && r.dead)
      ? `<button type="button" class="btn-mini accent js-dev-revive" data-uid="${escHtml(r.uid)}" data-name="${escHtml(r.name)}">${revIcon} 復活</button>`
      : "";
    return `<div class="rank-row${r.self ? " is-self" : ""}">`
      + `<div class="rank-left">`
      + `<span class="rank-pos${posCls}">#${i + 1}</span>`
      + `${r.self ? `<span style="flex-shrink:0;display:inline-flex;align-items:center;">${revIcon}</span>` : ""}`
      + `${regionTag}`
      + `${platTag}`
      + `${guildTag}`
      + `<span class="rank-name">${escHtml(r.name)}</span>`
      + `${acctBadge}${deadTag}`
      + `</div>`
      + `<div class="rank-right"><b class="rank-score">${Math.floor(r.showPts)} 分 · ${Math.floor(r.showKills)} 殺</b>${revBtn}</div>`
      + `</div>`;
  }).join("");

  if (state.devTestMode) {
    list.querySelectorAll(".js-dev-revive").forEach((btn) => {
      btn.addEventListener("click", () => deps.sendDevReviveEvent(btn.dataset.uid, btn.dataset.name));
    });
  }
}
