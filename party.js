/**
 * GLOBAL AR HUNT V9.0 - Multiplayer Presence, 8-Dir Gear Sync, Squad & Bidirectional PVP
 * Firebase 座標與8方向裝備紙娃娃同步 | 同場人數統計 | PVP雙向真實傷害 | 小隊血甲條渲染
 */
(function (global) {
  "use strict";

  const SYNC_INTERVAL_MS = 150;       // 位置與朝向節流同步（約 6.6Hz，兼顧流暢與 Firebase 額度）
  const STALE_PLAYER_MS = 15000;      // 超過 15 秒未更新視為離線
  const PVP_LOCK_COOLDOWN_MS = 60000; // PVP 交火後鎖定雲端倉庫 60 秒
  const MAX_SYNC_RANGE_M = 350;       // 只渲染與同步 350m 內的玩家

  let db = null;
  let myUid = null;
  let myName = "特勤人員";
  let squadId = "";
  let isConnected = false;

  let lastSyncAt = 0;
  let lastPvpCombatAt = 0;
  let presenceRef = null;
  let playersRef = null;
  let hitsRef = null;

  const remotePlayersMap = new Map(); // uid -> playerObj

  let callbacks = {
    onIncomingPvpHit: null,
    onPlayerCountChange: null
  };

  // =========================================================================
  // 1. 初始化與連線（支援 Firebase Realtime DB，無設定時自動安全降級）
  // =========================================================================
  function init(options = {}) {
    callbacks = Object.assign(callbacks, options);
  }

  function connect(userInfo = {}) {
    disconnect();

    myUid = userInfo.uid || ("guest_" + Math.random().toString(36).slice(2, 9));
    myName = userInfo.displayName || "特勤人員";
    squadId = userInfo.squadId || "";

    if (!global.firebase || !firebase.apps || firebase.apps.length === 0 || !firebase.database) {
      isConnected = false;
      return false;
    }

    try {
      db = firebase.database();
      presenceRef = db.ref(`v9_world/players/${myUid}`);
      playersRef = db.ref("v9_world/players");
      hitsRef = db.ref(`v9_world/pvp_hits/${myUid}`);

      // 斷線自動清除在線節點與殘留受擊封包
      presenceRef.onDisconnect().remove();
      hitsRef.onDisconnect().remove();

      // 監聽全場玩家狀態
      playersRef.on("value", handlePlayersSnapshot);

      // 監聽來自其他玩家的真實 PVP 命中封包（雙向傷害）
      hitsRef.on("child_added", handleIncomingHitSnapshot);

      isConnected = true;
      return true;
    } catch (err) {
      console.warn("[PartySystem] Firebase 連線降級為本機模式:", err);
      isConnected = false;
      return false;
    }
  }

  function disconnect() {
    try {
      if (playersRef) playersRef.off("value", handlePlayersSnapshot);
      if (hitsRef) hitsRef.off("child_added", handleIncomingHitSnapshot);
      if (presenceRef) presenceRef.remove();
    } catch (_) {
      // 忽略已斷線清除錯誤
    }
    remotePlayersMap.clear();
    presenceRef = null;
    playersRef = null;
    hitsRef = null;
    isConnected = false;
    renderSquadBars();
  }

  // =========================================================================
  // 2. 同步自身座標、8方向朝向與真實紙娃娃裝備代碼
  // =========================================================================
  function syncSelfState(playerState, pos, headingDeg, force = false) {
    if (!isConnected || !presenceRef || !playerState || !pos) return;
    const now = Date.now();
    if (!force && now - lastSyncAt < SYNC_INTERVAL_MS) return;
    lastSyncAt = now;

    // 擷取目前手持武器與裝備外觀代碼（讓對方手機即時組裝你的 8 方向紙娃娃）
    const activeSlot = playerState.activeSlot || 0;
    const slotEntry = (playerState.loadout || [])[activeSlot];
    const wMeta = slotEntry && slotEntry.id && global.WeaponDB ? global.WeaponDB.getWeapon(slotEntry.id) : null;
    const stats = slotEntry && slotEntry.id && global.WeaponDB
      ? global.WeaponDB.calcStats(slotEntry.id, slotEntry.attachments || {})
      : null;

    const plateMeta = playerState.armorPlateId && global.ItemDB ? global.ItemDB.getArmor(playerState.armorPlateId) : null;
    const helmMeta = playerState.helmetId && global.ItemDB ? global.ItemDB.getArmor(playerState.helmetId) : null;

    const payload = {
      uid: myUid,
      name: myName,
      sq: squadId || "",
      lat: Number(pos.lat.toFixed(6)),
      lng: Number(pos.lng.toFixed(6)),
      dir: Math.round(global.Utils ? global.Utils.normalizeAngle(headingDeg || 0) : (headingDeg || 0)),
      hp: Math.max(0, Math.round(playerState.hp || 0)),
      mHp: Math.round(playerState.maxHp || 100),
      ar: Math.max(0, Math.round(playerState.armor || 0)),
      mAr: Math.round(playerState.maxArmor || 0),
      hAr: Math.max(0, Math.round(playerState.helmetArmor || 0)),
      bp: playerState.backpackId || "bp_none",
      vest: plateMeta ? plateMeta.visualTag : "none",
      helm: helmMeta ? helmMeta.visualTag : "none",
      wCat: wMeta ? wMeta.cat : "ar",
      vTags: stats && Array.isArray(stats.visualTags) ? stats.visualTags.slice(0, 5) : [],
      sh: Boolean(playerState.shieldRaised),
      dev: Boolean(playerState.devMode),
      ts: now
    };

    presenceRef.set(payload).catch(() => {});
  }

  // =========================================================================
  // 3. 接收遠端玩家快照並轉換為 Renderer 標準 8 方向實體格式
  // =========================================================================
  function handlePlayersSnapshot(snap) {
    const data = snap.val() || {};
    const now = Date.now();
    const prevCount = remotePlayersMap.size;

    remotePlayersMap.clear();

    Object.keys(data).forEach((uid) => {
      if (uid === myUid) return;
      const p = data[uid];
      if (!p || typeof p.lat !== "number" || typeof p.lng !== "number") return;
      if (p.ts && now - p.ts > STALE_PLAYER_MS) return;

      const isAlly = Boolean(squadId && p.sq && p.sq === squadId);

      remotePlayersMap.set(uid, {
        id: uid,
        uid,
        name: p.name || "特勤人員",
        squadId: p.sq || "",
        isAlly,
        faction: isAlly ? "ally" : "pvp",
        lat: p.lat,
        lng: p.lng,
        facing: typeof p.dir === "number" ? p.dir : 0,
        hp: typeof p.hp === "number" ? p.hp : 100,
        maxHp: p.mHp || 100,
        armor: typeof p.ar === "number" ? p.ar : 0,
        maxArmor: p.mAr || 0,
        helmetArmor: typeof p.hAr === "number" ? p.hAr : 0,
        backpackTag: p.bp || "bp_none",
        vestTag: p.vest || "none",
        helmetTag: p.helm || "none",
        weaponCat: p.wCat || "ar",
        visualTags: Array.isArray(p.vTags) ? p.vTags : [],
        shieldRaised: Boolean(p.sh),
        devMode: Boolean(p.dev),
        ts: p.ts || now
      });
    });

    renderSquadBars();

    if (prevCount !== remotePlayersMap.size && typeof callbacks.onPlayerCountChange === "function") {
      callbacks.onPlayerCountChange(remotePlayersMap.size + 1);
    }
  }

  // =========================================================================
  // 4. PVP 雙向真實傷害收發（不分正式帳號或 Chen 測試模式，維持真實互打）
  // =========================================================================
  function sendPvpHit(targetUid, hitResult, myPos) {
    if (!targetUid || !hitResult) return;
    lastPvpCombatAt = Date.now();

    if (!isConnected || !db) return;

    const payload = {
      fromUid: myUid,
      fromName: myName,
      hitPart: hitResult.hitPart || "torso",
      hpDamage: Math.max(0, Math.round(hitResult.hpDamage || 0)),
      armorDamage: Math.max(0, Math.round(hitResult.armorDamage || 0)),
      shieldDamage: Math.max(0, Math.round(hitResult.shieldDamage || 0)),
      cripple: Boolean(hitResult.cripple),
      fromLat: myPos ? myPos.lat : 0,
      fromLng: myPos ? myPos.lng : 0,
      ts: Date.now()
    };

    db.ref(`v9_world/pvp_hits/${targetUid}`).push(payload).catch(() => {});
  }

  function handleIncomingHitSnapshot(snap) {
    const hit = snap.val();
    // 讀完立即刪除，避免重覆結算傷害
    snap.ref.remove().catch(() => {});

    if (!hit || hit.fromUid === myUid) return;
    if (hit.ts && Date.now() - hit.ts > 8000) return; // 丟棄過期延遲封包

    lastPvpCombatAt = Date.now();

    if (typeof callbacks.onIncomingPvpHit === "function") {
      callbacks.onIncomingPvpHit(hit);
    }
  }

  function isInPvpCooldown() {
    return Date.now() - lastPvpCombatAt < PVP_LOCK_COOLDOWN_MS;
  }

  function markPvpCombatNow() {
    lastPvpCombatAt = Date.now();
  }

  // =========================================================================
  // 5. 小隊組隊管理與左上角隊友狀態條 (#squad-bars)
  // =========================================================================
  function createSquad() {
    squadId = String(Math.floor(1000 + Math.random() * 9000));
    if (global.Utils) {
      global.Utils.showTacticalAlert(`📡 已建立小隊頻道：#${squadId}`, "flank-bonus", 2400);
    }
    renderSquadBars();
    return squadId;
  }

  function joinSquad(code) {
    const clean = String(code || "").trim().slice(0, 8);
    if (!clean) return false;
    squadId = clean;
    if (global.Utils) {
      global.Utils.showTacticalAlert(`📡 已加入小隊頻道：#${squadId}`, "flank-bonus", 2000);
    }
    renderSquadBars();
    return true;
  }

  function leaveSquad() {
    squadId = "";
    renderSquadBars();
  }

  function getSquadId() {
    return squadId;
  }

  function renderSquadBars() {
    const el = document.getElementById("squad-bars");
    if (!el) return;

    const allies = [];
    remotePlayersMap.forEach((p) => {
      if (p.isAlly) allies.push(p);
    });

    if (allies.length === 0) {
      el.innerHTML = squadId ? `<span style="color:#22d3ee;">小隊 #${squadId}</span>` : "";
      return;
    }

    el.innerHTML = allies.slice(0, 3).map((a) => {
      const hpPct = Math.max(0, Math.min(100, Math.round((a.hp / Math.max(1, a.maxHp)) * 100)));
      return `<span style="color:#22d3ee;background:rgba(34,211,238,0.14);padding:1px 5px;border-radius:4px;">${a.name.slice(0, 4)} ${hpPct}%</span>`;
    }).join("");
  }

  // =========================================================================
  // 6. 場景查詢介面（供 Renderer 與 DungeonSystem 呼叫）
  // =========================================================================
  function getRemotePlayers(myPos) {
    const list = [];
    const now = Date.now();
    const Utils = global.Utils;

    remotePlayersMap.forEach((p) => {
      if (now - p.ts > STALE_PLAYER_MS) return;
      if (myPos && Utils) {
        const d = Utils.haversineDist(myPos.lat, myPos.lng, p.lat, p.lng);
        if (d > MAX_SYNC_RANGE_M) return;
      }
      list.push(p);
    });

    return list;
  }

  /**
   * 統計同場公園範圍內的玩家總數（含自己，供搜打撤物資動態加碼）
   */
  function getNearbyPlayerCount(myPos, radiusM = 250) {
    if (!myPos || !global.Utils) return 1;
    let count = 1; // 含自己
    const now = Date.now();

    remotePlayersMap.forEach((p) => {
      if (now - p.ts > STALE_PLAYER_MS) return;
      const d = global.Utils.haversineDist(myPos.lat, myPos.lng, p.lat, p.lng);
      if (d <= radiusM) count++;
    });

    return count;
  }

  // 掛載至全域 window.PartySystem 與 window.Party
  const api = {
    init,
    connect,
    disconnect,
    syncSelfState,
    sendPvpHit,
    isInPvpCooldown,
    markPvpCombatNow,
    createSquad,
    joinSquad,
    leaveSquad,
    getSquadId,
    getRemotePlayers,
    getNearbyPlayerCount
  };

  global.PartySystem = api;
  global.Party = api;
})(window);
