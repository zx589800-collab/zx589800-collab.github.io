/**
 * GLOBAL AR HUNT V9.0 - Main Game Engine & Loop Controller
 * 整合：雙重登入與V9.0雲端存檔 | 相機/陀螺儀/GPS | 極簡6鍵HUD與4向輪盤 |
 *      輕量掩體與露頭系統(陀螺儀探頭+開火強制露頭+PVE貼牆鏡頭遮蔽) |
 *      Chen開發者全軍火庫與人形靶實測 | 雙向PVP真實傷害 | 戰敗30%止損廣告
 */
(function (global) {
  "use strict";

  const CLOUD_SAVE_PATH = "v9_users";
  const COVER_SAMPLE_INTERVAL_MS = 300; // 鏡頭遮蔽抽樣頻率 (300ms，極低耗電)
  const LEAN_ANGLE_THRESHOLD_DEG = 20;  // 陀螺儀側傾探頭門檻 (20°)
  const PEEK_EXPOSE_HOLD_MS = 1800;     // 開火後維持「露頭狀態」1.8 秒
  const DODGE_COOLDOWN_MS = 2800;       // 無防爆盾時「戰術側閃」冷卻 2.8 秒
  const DODGE_IFRAME_MS = 550;          // 側閃無敵閃避窗口 0.55 秒

  // =========================================================================
  // 1. 遊戲全域狀態與玩家預設資料 (SAVE_VERSION = "9.0")
  // =========================================================================
  let currentUser = null;
  let isRunning = false;
  let rafId = null;
  let lastFrameTs = 0;

  let gameCanvas = null;
  let gameCtx = null;
  let videoEl = null;

  // 鏡頭 32x32 貼牆遮蔽抽樣離屏畫布
  const coverSampleCanvas = document.createElement("canvas");
  coverSampleCanvas.width = 32;
  coverSampleCanvas.height = 32;
  const coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });
  let lastCoverSampleAt = 0;

  // 輕量掩體與探頭狀態
  const coverState = {
    rollDeg: 0,           // 手機左右側傾角
    isLeaning: false,     // 陀螺儀側傾 >= 20°
    cameraCovered: false, // 鏡頭貼牆／貼樹極暗或極低對比（PVE 斷鎖）
    forcePeekUntil: 0,    // 開火或開鏡強制露頭截止時間
    isPeeking: false      // 綜合判定：只露頭、軀幹與四肢受掩體保護
  };

  // 感測器與 GPS 實時資料（預設座標設於花蓮知卡宣公園方便離線／室內初測）
  const sensor = {
    lat: 23.9522,
    lng: 121.5841,
    heading: 0,
    pitch: 0,
    rawHeading: 0,
    rawPitch: 0,
    gpsReady: false,
    watchId: null
  };

  // 射擊、換彈與側閃計時器
  let isFiringHeld = false;
  let nextFireAt = 0;
  let isReloading = false;
  let reloadTimer = null;
  let dodgeUntil = 0;
  let dodgeCooldownUntil = 0;
  let audioMuted = false;

  // 戰敗止損暫存（觀看廣告後還原 30% 戰利品與團分）
  let pendingDefeatSalvage = null;

  // Chen 開發者模式啟動前之真實存檔快照（關閉測試模式時原樣還原）
  let devRealSnapshot = null;

  // Chen 測試模式：8 方向人形戰術測試靶
  const testDummy = {
    active: false,
    name: "人形測試靶",
    lat: 0,
    lng: 0,
    facing: 180,
    hp: 100,
    maxHp: 100,
    armor: 0,
    maxArmor: 0,
    helmetArmor: 0,
    vestTag: "none",
    helmetTag: "none",
    backpackTag: "bp_small",
    weaponCat: "ar",
    shieldRaised: false,
    shieldHp: 0,
    armorPreset: "none",
    totalDamage: 0,
    decals: []
  };

  let playerState = createDefaultPlayerState();

  function createDefaultPlayerState() {
    return {
      saveVersion: global.SAVE_VERSION || "9.0",
      cr: 5000,
      mp: 30,
      hp: 100,
      maxHp: 100,
      armorPlateId: "plate_lv1",
      armor: 100,
      maxArmor: 100,
      helmetId: "helmet_lv1",
      helmetArmor: 60,
      hasShield: false,
      shieldHp: 300,
      shieldRaised: false,
      backpackId: "bp_small",
      stashLevel: 1,
      activeSlot: 1,
      zoom: 1,
      crippled: false,
      sedativeUntil: 0,
      adrenalineUntil: 0,
      inPvpCombat: false,
      devMode: false,
      loadout: [
        { id: "P07", attachments: {}, magAmmo: 19 }, // 1: 手槍專槽 (舉盾可用)
        { id: "A01", attachments: {}, magAmmo: 30 }, // 2: 主武器 A
        { id: "S01", attachments: {}, magAmmo: 30 }  // 3: 主武器 B
      ],
      ownedWeapons: ["P01", "P07", "A01", "S01"],
      ownedAttachments: ["opt_rds", "opt_2x"],
      weaponConfigs: {},
      ammo: {
        "9mm": 120,
        "556": 120,
        "762": 40,
        "12g": 24,
        "338": 10,
        "rocket": 1
      },
      bag: [
        { id: "med_stim", qty: 2, slots: 1 },
        { id: "sedative", qty: 1, slots: 1 },
        { id: "adrenaline", qty: 1, slots: 1 },
        { id: "armor_plate", qty: 1, slots: 1 }
      ],
      stash: [],
      carryStatus: { weight: 0, maxWeight: 45, pct: 0, state: "light", spreadPenalty: 1.0, speedMult: 1.0 }
    };
  }

  // =========================================================================
  // 2. 啟動入口與所有按鈕事件綁定
  // =========================================================================
  function bootstrap() {
    gameCanvas = document.getElementById("game-canvas");
    videoEl = document.getElementById("ar-camera");
    if (gameCanvas) gameCtx = gameCanvas.getContext("2d");

    if (global.Renderer) global.Renderer.init();

    // 初始化子系統
    if (global.ShopSystem) {
      global.ShopSystem.init({
        getPlayerState: () => playerState,
        onStateChanged: (opts) => {
          recalcCarryAndHud();
          if (opts && opts.syncCloud) saveCloudProfile();
        }
      });
    }

    if (global.DungeonSystem) {
      global.DungeonSystem.init({
        onPlayerHit: handleIncomingPveHit,
        onLootPickup: handleLootPickup,
        onExtractSuccess: handleMissionEnd,
        onConsumeItem: (id, qty) => {
          const ok = global.ShopSystem ? global.ShopSystem.consumeItemFromBag(playerState, id, qty) : false;
          if (ok) recalcCarryAndHud();
          return ok;
        },
        onSpendCR: (cost) => {
          if ((playerState.cr || 0) < cost) return false;
          playerState.cr -= cost;
          recalcCarryAndHud();
          return true;
        },
        onGrantReward: (rew) => {
          playerState.cr += rew.cr || 0;
          playerState.mp += rew.mp || 0;
          recalcCarryAndHud();
        },
        onSellAllLoot: (bonusMult) => {
          const gained = global.ShopSystem ? global.ShopSystem.sellAllLootInBag(playerState, bonusMult) : 0;
          if (gained > 0) recalcCarryAndHud();
          return gained;
        },
        onRepairGear: () => {
          if (playerState.armorPlateId) {
            const ar = global.ItemDB.getArmor(playerState.armorPlateId);
            if (ar) {
              playerState.armor = ar.maxDurability;
              playerState.maxArmor = ar.maxDurability;
            }
          }
          if (playerState.hasShield) playerState.shieldHp = 300;
          recalcCarryAndHud();
        }
      });
    }

    if (global.PartySystem) {
      global.PartySystem.init({
        onIncomingPvpHit: handleIncomingPvpHit,
        onPlayerCountChange: (count) => {
          if (global.DungeonSystem && global.DungeonSystem.state.active) {
            global.DungeonSystem.state.playerCount = Math.max(1, count);
          }
        }
      });
    }

    bindUIEvents();
  }

  function bindUIEvents() {
    // 1. 登入前按鈕
    const btnGoogle = document.getElementById("btn-google-login");
    const btnGuest = document.getElementById("btn-guest-login");
    if (btnGoogle) btnGoogle.addEventListener("click", handleGoogleLogin);
    if (btnGuest) btnGuest.addEventListener("click", handleGuestLogin);

    // 2. 戰術設定與歸正、登出
    const btnSetOpen = document.getElementById("btn-open-settings");
    const btnSetClose = document.getElementById("btn-close-settings");
    const btnRecenter = document.getElementById("btn-recenter-horizon");
    const btnLogout = document.getElementById("btn-logout");
    const btnAudio = document.getElementById("btn-toggle-audio");

    if (btnSetOpen) btnSetOpen.addEventListener("click", () => toggleModal("settings-modal", true));
    if (btnSetClose) btnSetClose.addEventListener("click", () => toggleModal("settings-modal", false));
    if (btnRecenter) {
      btnRecenter.addEventListener("click", () => {
        if (global.Renderer) global.Renderer.recenterView(sensor.rawHeading, sensor.rawPitch);
        toggleModal("settings-modal", false);
      });
    }
    if (btnLogout) btnLogout.addEventListener("click", handleLogout);
    if (btnAudio) {
      btnAudio.addEventListener("click", () => {
        audioMuted = !audioMuted;
        const icon = btnAudio.querySelector("span");
        if (icon) icon.textContent = audioMuted ? "🔇" : "🔊";
      });
    }

    // 3. 點擊左上角雷達：若未在副本中則快速嘗試開啟大型公園搜打撤
    const radarWrap = document.querySelector(".radar-wrap");
    if (radarWrap) {
      radarWrap.style.pointerEvents = "auto";
      radarWrap.addEventListener("click", () => {
        if (!global.DungeonSystem) return;
        if (global.DungeonSystem.state.active) {
          global.Utils.showTacticalAlert("📡 搜打撤行動進行中，請前往撤離點", "", 1600);
          return;
        }
        const count = global.PartySystem ? global.PartySystem.getNearbyPlayerCount(sensor) : 1;
        global.DungeonSystem.startExtractionRaid(sensor.lat, sensor.lng, count);
      });
    }

    // 4. 極簡 6 鍵 HUD：射擊、開鏡、換彈
    const btnFire = document.getElementById("btn-fire");
    if (btnFire) {
      const startFire = (e) => {
        e.preventDefault();
        isFiringHeld = true;
        tryFireCurrentWeapon();
      };
      const stopFire = () => { isFiringHeld = false; };
      btnFire.addEventListener("pointerdown", startFire);
      btnFire.addEventListener("pointerup", stopFire);
      btnFire.addEventListener("pointercancel", stopFire);
      btnFire.addEventListener("pointerleave", stopFire);
    }

    const btnScope = document.getElementById("btn-scope");
    if (btnScope) btnScope.addEventListener("click", cycleScopeZoom);

    const btnReload = document.getElementById("btn-reload");
    if (btnReload) btnReload.addEventListener("click", startReload);

    // 5. 舉盾 / 側閃（固定於戰術補給正下方）
    const btnShieldDodge = document.getElementById("btn-shield-dodge");
    if (btnShieldDodge) btnShieldDodge.addEventListener("click", handleShieldOrDodge);

    // 6. 4 向戰術補給輪盤（點擊切換展開／收合，或長按展開選取）
    const btnSupply = document.getElementById("btn-supply-main");
    const radialMenu = document.getElementById("supply-radial-menu");
    if (btnSupply && radialMenu) {
      btnSupply.addEventListener("click", () => {
        radialMenu.classList.toggle("hidden");
      });
      radialMenu.querySelectorAll(".radial-item").forEach((itemBtn) => {
        itemBtn.addEventListener("click", () => {
          const itemId = itemBtn.getAttribute("data-item");
          useTacticalSupply(itemId);
          radialMenu.classList.add("hidden");
        });
      });
    }

    // 7. 底部 3 格武器快切列
    document.querySelectorAll("#weapon-bar .weapon-slot").forEach((slotBtn) => {
      slotBtn.addEventListener("click", () => {
        const idx = Number(slotBtn.getAttribute("data-slot"));
        switchWeaponSlot(idx);
      });
    });

    // 8. Chen 專屬開發者測試面板控制項
    const btnDevToggle = document.getElementById("btn-dev-toggle");
    const btnSpawnDummy = document.getElementById("btn-dev-spawn-dummy");
    const btnSpawnNpc = document.getElementById("btn-dev-spawn-npc");
    const btnResetDummy = document.getElementById("btn-reset-dummy");

    if (btnDevToggle) btnDevToggle.addEventListener("click", toggleChenDevMode);
    if (btnSpawnDummy) btnSpawnDummy.addEventListener("click", spawnTestDummyInFront);
    if (btnSpawnNpc) {
      btnSpawnNpc.addEventListener("click", () => {
        const sel = document.getElementById("dev-npc-select");
        const role = sel ? sel.value : "merchant";
        if (global.DungeonSystem) {
          global.DungeonSystem.spawnNPCByRole(role, sensor.lat, sensor.lng, sensor.heading);
        }
        toggleModal("settings-modal", false);
      });
    }
    if (btnResetDummy) btnResetDummy.addEventListener("click", resetTestDummyDecals);

    // 9. 結算與戰敗 30% 團分止損廣告按鈕
    const btnAdSalvage = document.getElementById("btn-ad-salvage");
    const btnResultOk = document.getElementById("btn-result-confirm");
    if (btnAdSalvage) btnAdSalvage.addEventListener("click", handleAdSalvageClick);
    if (btnResultOk) {
      btnResultOk.addEventListener("click", () => {
        pendingDefeatSalvage = null;
        toggleModal("result-modal", false);
      });
    }
  }

  // =========================================================================
  // 3. 登入、SAVE_VERSION = "9.0" 雲端存檔與硬體權限啟動
  // =========================================================================
  async function handleGoogleLogin() {
    if (!global.firebase || !firebase.apps || firebase.apps.length === 0 || !firebase.auth) {
      global.Utils.showTacticalAlert("尚未設定 Firebase，請先使用「快速部署 (GUEST)」", "", 2400);
      return;
    }
    try {
      const provider = new firebase.auth.GoogleAuthProvider();
      const res = await firebase.auth().signInWithPopup(provider);
      await enterBattlefield(res.user);
    } catch (err) {
      console.warn("[Auth] Google 登入失敗:", err);
      global.Utils.showTacticalAlert("Google 登入取消或失敗", "", 2000);
    }
  }

  async function handleGuestLogin() {
    const guestUser = {
      uid: "guest_" + Math.random().toString(36).slice(2, 8),
      displayName: "特勤訪客",
      email: "",
      isGuest: true
    };
    await enterBattlefield(guestUser);
  }

  async function enterBattlefield(user) {
    currentUser = user;
    await loadCloudProfile(user);

    // 切換畫面：隱藏登入頁，開啟 AR 實機主戰場
    document.getElementById("pre-login-screen")?.classList.remove("active");
    document.getElementById("game-container")?.classList.add("active");

    const nameEl = document.getElementById("hud-player-name");
    if (nameEl) nameEl.textContent = user.displayName || "特勤人員";

    // 檢查是否為授權開發者帳號 Chen
    const isDev = global.Utils && global.Utils.isDevAccount(user);
    const devPanel = document.getElementById("dev-chen-panel");
    if (devPanel) devPanel.classList.toggle("hidden", !isDev);

    // 啟動相機、陀螺儀與 GPS
    await startHardwareSensors();

    // 連線多人同步系統
    if (global.PartySystem) {
      global.PartySystem.connect({
        uid: user.uid,
        displayName: user.displayName || "特勤人員"
      });
    }

    recalcCarryAndHud();
    startMainLoop();
  }

  function handleLogout() {
    saveCloudProfile();
    stopMainLoop();
    if (global.PartySystem) global.PartySystem.disconnect();
    if (global.DungeonSystem) global.DungeonSystem.endRaid("logout");
    if (sensor.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(sensor.watchId);
      sensor.watchId = null;
    }
    if (global.firebase && firebase.apps && firebase.apps.length > 0 && firebase.auth) {
      firebase.auth().signOut().catch(() => {});
    }
    currentUser = null;
    toggleModal("settings-modal", false);
    document.getElementById("game-container")?.classList.remove("active");
    document.getElementById("pre-login-screen")?.classList.add("active");
  }

  async function loadCloudProfile(user) {
    playerState = createDefaultPlayerState();
    if (!user || user.isGuest) return;
    if (!global.firebase || !firebase.apps || firebase.apps.length === 0 || !firebase.database) return;

    try {
      const snap = await firebase.database().ref(`${CLOUD_SAVE_PATH}/${user.uid}`).once("value");
      const saved = snap.val();
      if (saved && saved.saveVersion === (global.SAVE_VERSION || "9.0")) {
        playerState = Object.assign(createDefaultPlayerState(), saved);
        playerState.devMode = false;
      } else {
        // V9.0 乾淨升級（或新帳號）：寫入乾淨 V9.0 初始架構
        await saveCloudProfile();
      }
    } catch (err) {
      console.warn("[CloudSave] 讀取失敗，改用本機初始狀態:", err);
    }
  }

  async function saveCloudProfile() {
    // 重要防護：Chen 開發者測試模式開啟期間，嚴禁寫入正式雲端存檔
    if (!currentUser || currentUser.isGuest || playerState.devMode) return;
    if (!global.firebase || !firebase.apps || firebase.apps.length === 0 || !firebase.database) return;

    try {
      const copy = Object.assign({}, playerState, {
        saveVersion: global.SAVE_VERSION || "9.0",
        devMode: false,
        inPvpCombat: false,
        updatedAt: Date.now()
      });
      await firebase.database().ref(`${CLOUD_SAVE_PATH}/${currentUser.uid}`).set(copy);
    } catch (_) {
      // 略過離線寫入失敗
    }
  }

  // =========================================================================
  // 4. 相機、陀螺儀（含 iOS 權限與側傾探頭）與 GPS 地理圍欄啟動
  // =========================================================================
  async function startHardwareSensors() {
    // A. 後置實景相機
    if (videoEl && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
        videoEl.srcObject = stream;
        await videoEl.play().catch(() => {});
      } catch (err) {
        console.warn("[Camera] 無法開啟後置鏡頭，改以深色戰術背景運行:", err);
      }
    }

    // B. 陀螺儀（iOS 13+ 需於使用者點擊事件中授權）
    try {
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        await DeviceOrientationEvent.requestPermission().catch(() => {});
      }
    } catch (_) {}

    window.addEventListener("deviceorientation", handleOrientation, true);

    // C. GPS 實時追蹤與大型公園／軍事區掃描
    if (navigator.geolocation) {
      sensor.watchId = navigator.geolocation.watchPosition(
        (pos) => {
          sensor.lat = pos.coords.latitude;
          sensor.lng = pos.coords.longitude;
          sensor.gpsReady = true;
          if (global.MapSystem) {
            global.MapSystem.scanArea(sensor.lat, sensor.lng);
          }
        },
        () => {},
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
      );
    } else if (global.MapSystem) {
      global.MapSystem.scanArea(sensor.lat, sensor.lng);
    }
  }

  function handleOrientation(e) {
    // 1. 羅盤方位角 (Heading 0~360)
    if (typeof e.webkitCompassHeading === "number") {
      sensor.rawHeading = e.webkitCompassHeading;
    } else if (typeof e.alpha === "number") {
      sensor.rawHeading = (360 - e.alpha) % 360;
    }
    sensor.heading = global.Utils ? global.Utils.normalizeAngle(sensor.rawHeading) : sensor.rawHeading;

    // 2. 俯仰角 (Pitch: 豎直持機 90° = 0° 地平線；低頭看地為負；抬頭看天為正)
    if (typeof e.beta === "number") {
      sensor.rawPitch = global.Utils.clamp(e.beta - 90, -70, 70);
      sensor.pitch = sensor.rawPitch;
    }

    // 3. 左右側傾角 (Roll / Gamma：超過 ±20° 觸發戰術探頭 Lean)
    if (typeof e.gamma === "number") {
      coverState.rollDeg = e.gamma;
      coverState.isLeaning = Math.abs(e.gamma) >= LEAN_ANGLE_THRESHOLD_DEG;
    }
  }

  // =========================================================================
  // 5. 輕量掩體與露頭系統（32x32 鏡頭遮蔽抽樣 ＋ 開火強制露頭）
  // =========================================================================
  function updateCoverSystem(now) {
    // A. 每 300ms 抽樣一次相機畫面，判斷是否「整機貼近牆壁／樹幹」
    if (now - lastCoverSampleAt >= COVER_SAMPLE_INTERVAL_MS) {
      lastCoverSampleAt = now;
      if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        try {
          coverSampleCtx.drawImage(videoEl, 0, 0, 32, 32);
          const data = coverSampleCtx.getImageData(0, 0, 32, 32).data;

          let sumLuma = 0;
          let sumDiff = 0;
          let prevLuma = 0;
          const pixels = 32 * 32;

          for (let i = 0; i < data.length; i += 4) {
            const luma = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
            sumLuma += luma;
            if (i > 0) sumDiff += Math.abs(luma - prevLuma);
            prevLuma = luma;
          }

          const avgLuma = sumLuma / pixels;
          const avgDiff = sumDiff / (pixels - 1);

          // 畫面極暗（貼牆）或極低對比模糊（貼近障礙物表面）即判定為鏡頭遮蔽
          coverState.cameraCovered = avgLuma < 26 || avgDiff < 4.5;
        } catch (_) {
          coverState.cameraCovered = false;
        }
      } else {
        coverState.cameraCovered = false;
      }
    }

    // B. 開火或開鏡時強制進入露頭狀態（防止躲在障礙物後無傷盲射）
    if (isFiringHeld || (playerState.zoom && playerState.zoom > 1)) {
      if (coverState.cameraCovered || coverState.isLeaning) {
        coverState.forcePeekUntil = now + PEEK_EXPOSE_HOLD_MS;
      }
    }

    coverState.isPeeking = coverState.isLeaning || now < coverState.forcePeekUntil;
  }

  // =========================================================================
  // 6. 武器操作：切槍、開鏡、換彈、開火與落彈傷害結算
  // =========================================================================
  function getActiveWeaponEntry() {
    return (playerState.loadout || [])[playerState.activeSlot] || null;
  }

  function getActiveWeaponStats() {
    const entry = getActiveWeaponEntry();
    if (!entry || !entry.id || !global.WeaponDB) return null;
    return global.WeaponDB.calcStats(entry.id, entry.attachments || {});
  }

  function switchWeaponSlot(slotIdx) {
    if (slotIdx < 0 || slotIdx > 2) return;
    const targetEntry = playerState.loadout[slotIdx];
    if (!targetEntry || !targetEntry.id) {
      global.Utils.showTacticalAlert("此槽位未裝備武器", "", 1200);
      return;
    }

    // 若切到非手槍（主武 A/B），自動收起防爆盾
    const wMeta = global.WeaponDB.getWeapon(targetEntry.id);
    if (playerState.shieldRaised && wMeta && !wMeta.shieldOk) {
      playerState.shieldRaised = false;
      global.Utils.showTacticalAlert("🛡️ 切換主武器，防爆盾已自動收起", "", 1400);
    }

    cancelReload();
    playerState.activeSlot = slotIdx;
    playerState.zoom = 1;
    if (global.WeaponsFX) global.WeaponsFX.setScopeVisual(1);
    updateWeaponBarAndAmmoHud();
  }

  function cycleScopeZoom() {
    const stats = getActiveWeaponStats();
    const maxZoom = stats && stats.zoom > 1 ? stats.zoom : 2;
    if (playerState.zoom <= 1) {
      playerState.zoom = maxZoom;
    } else if (playerState.zoom < maxZoom) {
      playerState.zoom = maxZoom;
    } else {
      playerState.zoom = 1;
    }

    if (global.WeaponsFX) global.WeaponsFX.setScopeVisual(playerState.zoom);
    const label = document.getElementById("scope-label");
    const btn = document.getElementById("btn-scope");
    if (label) label.textContent = `開鏡 ${playerState.zoom}x`;
    if (btn) btn.classList.toggle("active", playerState.zoom > 1);
  }

  function startReload() {
    if (isReloading) return;
    const entry = getActiveWeaponEntry();
    const stats = getActiveWeaponStats();
    if (!entry || !stats) return;

    const need = stats.mag - (entry.magAmmo || 0);
    if (need <= 0) return;

    const reserve = playerState.devMode ? 999 : ((playerState.ammo && playerState.ammo[stats.ammo]) || 0);
    if (reserve <= 0) {
      global.Utils.showTacticalAlert(`彈藥不足 (${stats.ammo.toUpperCase()})`, "", 1400);
      return;
    }

    isReloading = true;
    const ammoEl = document.getElementById("ammo-counter");
    if (ammoEl) ammoEl.textContent = "換彈中...";

    reloadTimer = setTimeout(() => {
      const loadQty = Math.min(need, reserve);
      entry.magAmmo = (entry.magAmmo || 0) + loadQty;
      if (!playerState.devMode) {
        playerState.ammo[stats.ammo] = Math.max(0, reserve - loadQty);
      }
      isReloading = false;
      updateWeaponBarAndAmmoHud();
    }, Math.round((stats.reload || 2.0) * 1000));
  }

  function cancelReload() {
    if (reloadTimer) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
    isReloading = false;
  }

  function tryFireCurrentWeapon() {
    if (isReloading) return;
    const now = Date.now();
    if (now < nextFireAt) return;

    const entry = getActiveWeaponEntry();
    const stats = getActiveWeaponStats();
    if (!entry || !stats) return;

    if ((entry.magAmmo || 0) <= 0) {
      startReload();
      return;
    }

    // 若貼牆盲射，強制判定為露頭並額外給予散布警示
    if (coverState.cameraCovered) {
      coverState.forcePeekUntil = now + PEEK_EXPOSE_HOLD_MS;
    }

    entry.magAmmo -= 1;
    nextFireAt = now + Math.max(55, Math.round(60000 / Math.max(15, stats.rpm)));

    // 執行落彈點與三段部位判定
    const hits = global.WeaponsFX ? global.WeaponsFX.fireShot(stats, playerState) : [];
    hits.forEach(applyOutgoingHit);

    updateWeaponBarAndAmmoHud();
    if (entry.magAmmo === 0) startReload();
  }

  function applyOutgoingHit(hit) {
    const entity = hit.entity;
    if (!entity) return;

    // 1. Chen 測試模式：人形戰術測試靶（記錄彩色彈孔與即時彈道數據列）
    if (hit.kind === "dummy") {
      if (hit.shieldDamage > 0) {
        entity.shieldHp = Math.max(0, (entity.shieldHp || 0) - hit.shieldDamage);
        if (entity.shieldHp <= 0) entity.shieldRaised = false;
      }
      if (hit.armorDamage > 0) {
        if (hit.hitPart === "head") entity.helmetArmor = Math.max(0, (entity.helmetArmor || 0) - hit.armorDamage);
        else entity.armor = Math.max(0, (entity.armor || 0) - hit.armorDamage);
      }
      entity.totalDamage = (entity.totalDamage || 0) + hit.hpDamage;
      entity.hp = Math.max(1, (entity.hp || 100) - hit.hpDamage); // 標靶保留 1 血方便連續測彈道

      if (entity.decals.length >= 60) entity.decals.shift();
      entity.decals.push({ nx: hit.nx, ny: hit.ny, part: hit.hitPart });

      updateDummyTelemetryBar(hit, entity.totalDamage);
      return;
    }

    // 2. 真人 PVP 雙向真實傷害（經由 Firebase 傳送給對方扣血／扣甲／致殘）
    if (hit.kind === "player") {
      playerState.inPvpCombat = true;
      if (global.PartySystem) {
        global.PartySystem.sendPvpHit(entity.uid, hit, sensor);
      }
      return;
    }

    // 3. 副本敵兵 / 重裝盾兵 / 裝甲車與戰車
    if (hit.kind === "enemy" || hit.kind === "vehicle") {
      if (hit.shieldDamage > 0) {
        entity.shieldHp = Math.max(0, (entity.shieldHp || 0) - hit.shieldDamage);
        if (entity.shieldHp <= 0) entity.shieldRaised = false;
      }
      if (hit.armorDamage > 0) {
        if (hit.hitPart === "head") entity.helmetArmor = Math.max(0, (entity.helmetArmor || 0) - hit.armorDamage);
        else entity.armor = Math.max(0, (entity.armor || 0) - hit.armorDamage);
      }
      entity.hp = Math.max(0, (entity.hp || 0) - hit.hpDamage);

      if (entity.hp <= 0 && global.DungeonSystem) {
        global.DungeonSystem.handleEntityKilled(hit.kind, entity);
      }
    }
  }

  // =========================================================================
  // 7. 舉盾 / 側閃與 4 向戰術補給輪盤
  // =========================================================================
  function handleShieldOrDodge() {
    const now = Date.now();
    // 擁有特勤防爆盾（250 MP 解鎖）且仍有耐久：主動舉盾並強制切手槍
    if (playerState.hasShield && (playerState.shieldHp || 0) > 0) {
      playerState.shieldRaised = !playerState.shieldRaised;
      if (playerState.shieldRaised) {
        if (playerState.activeSlot !== 0) switchWeaponSlot(0);
        global.Utils.showTacticalAlert(`🛡️ 防爆盾展開（耐久 ${Math.round(playerState.shieldHp)}/300）`, "flank-bonus", 1500);
      } else {
        global.Utils.showTacticalAlert("🛡️ 防爆盾已收起", "", 1200);
      }
      updateShieldButtonHud();
      return;
    }

    // 未裝備防爆盾時自動轉為「戰術側閃」（短暫閃避敵火）
    if (now < dodgeCooldownUntil) return;
    dodgeUntil = now + DODGE_IFRAME_MS;
    dodgeCooldownUntil = now + DODGE_COOLDOWN_MS;
    global.Utils.showTacticalAlert("💨 戰術側閃！", "flank-bonus", 900);
  }

  function useTacticalSupply(itemId) {
    const Utils = global.Utils;
    const Shop = global.ShopSystem;
    if (!Shop || !itemId) return;

    if (!playerState.devMode && !Shop.consumeItemFromBag(playerState, itemId, 1)) {
      Utils.showTacticalAlert("背包內沒有此補給品", "", 1500);
      return;
    }

    const now = Date.now();
    if (itemId === "med_stim") {
      playerState.hp = Math.min(playerState.maxHp, (playerState.hp || 0) + 55);
      Utils.showTacticalAlert("🩸 注射戰術急救針：HP +55", "flank-bonus", 1600);
    } else if (itemId === "sedative") {
      playerState.sedativeUntil = now + 45000;
      Utils.showTacticalAlert("🧪 神經鎮靜劑生效：45 秒穩定準心", "flank-bonus", 1800);
    } else if (itemId === "adrenaline") {
      playerState.crippled = false;
      playerState.adrenalineUntil = now + 40000;
      if (global.WeaponsFX) global.WeaponsFX.setCrippledVisual(false);
      Utils.showTacticalAlert("⚡ 戰鬥腎上腺素：解除致殘並無視高負重 40 秒", "flank-bonus", 2000);
    } else if (itemId === "armor_plate") {
      const cap = playerState.maxArmor || 100;
      playerState.armor = Math.min(cap, (playerState.armor || 0) + 100);
      Utils.showTacticalAlert("🛡️ 已更換備用抗彈插板 (+100 耐久)", "flank-bonus", 1600);
    }

    recalcCarryAndHud();
  }

  // =========================================================================
  // 8. 自身受擊結算（含 PVE 貼牆斷鎖、探頭掩體減免、防爆盾正面格擋、PVP 雙向真實傷害）
  // =========================================================================
  function handleIncomingPveHit(evt) {
    const now = Date.now();
    if (now < dodgeUntil) return; // 側閃無敵窗口閃過

    // PVE 專屬：整個人貼牆躲進障礙物且未開火露頭 → 敵火被掩體完全遮蔽
    if (coverState.cameraCovered && !coverState.isPeeking) {
      return;
    }

    // 探頭狀態下（只露頭），敵兵大部分子彈打在掩體上
    if (coverState.isPeeking && Math.random() < 0.60) {
      return;
    }

    // 防爆盾正面扇區格擋
    if (playerState.shieldRaised && (playerState.shieldHp || 0) > 0) {
      const angleDelta = Math.abs(global.Utils.angleDiff(evt.fromBearing, sensor.heading));
      if (angleDelta <= 68) {
        playerState.shieldHp = Math.max(0, playerState.shieldHp - evt.damage);
        if (playerState.shieldHp <= 0) {
          playerState.shieldRaised = false;
          global.Utils.showTacticalAlert("⚠️ 防爆盾已破損！", "", 1800);
        }
        updateShieldButtonHud();
        return;
      }
    }

    applySelfDamage(evt.damage, 0, Boolean(evt.canCripple && Math.random() < 0.35), evt.sourceName || "敵軍");
  }

  function handleIncomingPvpHit(hit) {
    const now = Date.now();
    if (now < dodgeUntil) return;

    // 30 秒出生保護期間免疫 PVP 傷害
    if (global.DungeonSystem && now < global.DungeonSystem.state.spawnProtectionUntil) {
      return;
    }

    playerState.inPvpCombat = true;

    // 探頭露頭機制（防作弊分流）：PVP 不接受純遮鏡頭無敵，僅於探頭時掩護軀幹/四肢，頭部 100% 吃真實爆頭
    if (coverState.isPeeking && (hit.hitPart === "torso" || hit.hitPart === "armor" || hit.hitPart === "limb")) {
      global.Utils.showTacticalAlert("🧱 掩體擋下軀幹射擊，小心露頭爆頭！", "", 1400);
      return;
    }

    if (hit.shieldDamage > 0 && playerState.shieldRaised) {
      playerState.shieldHp = Math.max(0, (playerState.shieldHp || 0) - hit.shieldDamage);
      if (playerState.shieldHp <= 0) playerState.shieldRaised = false;
      updateShieldButtonHud();
      return;
    }

    applySelfDamage(hit.hpDamage || 0, hit.armorDamage || 0, Boolean(hit.cripple), hit.fromName || "敵方玩家");
  }

  function applySelfDamage(hpDmg, explicitArmorDmg, triggerCripple, sourceName) {
    if (global.DungeonSystem) global.DungeonSystem.markDialogUnderAttack();

    let finalHpDmg = hpDmg;
    if (explicitArmorDmg > 0) {
      playerState.armor = Math.max(0, (playerState.armor || 0) - explicitArmorDmg);
    } else if (playerState.armor > 0 && hpDmg > 0) {
      const arMeta = global.ItemDB.getArmor(playerState.armorPlateId || "plate_lv1");
      const absorb = arMeta ? arMeta.absorbRate : 0.6;
      const absorbed = Math.min(playerState.armor, Math.round(hpDmg * absorb));
      playerState.armor = Math.max(0, playerState.armor - absorbed);
      finalHpDmg = Math.max(1, hpDmg - absorbed);
    }

    playerState.hp = Math.max(0, (playerState.hp || 0) - finalHpDmg);
    if (triggerCripple) {
      playerState.crippled = true;
    }

    if (global.WeaponsFX) {
      global.WeaponsFX.triggerDamageVignette(playerState.crippled);
    }

    recalcCarryAndHud();

    if (playerState.hp <= 0) {
      handlePlayerDefeated(sourceName);
    }
  }

  // =========================================================================
  // 9. 拾取、成功撤離與戰敗（30% 團分止損廣告）結算
  // =========================================================================
  function handleLootPickup(itemId, rarity) {
    if (!global.ShopSystem) return;
    if (global.ShopSystem.addItemToBag(playerState, { id: itemId, qty: 1 })) {
      const meta = global.ItemDB.getAnyItem(itemId);
      const name = meta ? global.Utils.getLocalizedName(meta.name) : itemId;
      global.Utils.showTacticalAlert(`📦 拾取物資：${name}`, "flank-bonus", 1800);
      recalcCarryAndHud();
    }
  }

  function handleMissionEnd(info) {
    if (info && info.success) {
      saveCloudProfile();
      showResultModal(
        "🚁 成功撤離！",
        `已安全帶出隨身背包全部戰利品與出戰裝備。<br>目前持有：<strong>${Math.floor(playerState.cr)} CR</strong> ｜ <strong>${Math.floor(playerState.mp)} MP</strong>`,
        false
      );
    } else {
      handlePlayerDefeated("撤離逾時");
    }
  }

  function handlePlayerDefeated(killerName) {
    if (global.DungeonSystem && global.DungeonSystem.state.active) {
      global.DungeonSystem.endRaid("defeated");
    }

    // 暫存隨身背包，供戰敗後點擊「觀看廣告保留 30%」止損
    const lostBag = (playerState.bag || []).slice();
    const keepCount = Math.max(1, Math.ceil(lostBag.length * 0.3));
    pendingDefeatSalvage = lostBag.slice(0, keepCount);

    // 核心保護：1+2 出戰槍槽與雲端倉庫 100% 保留，僅清空本次隨身背包
    playerState.bag = [];
    playerState.hp = playerState.maxHp;
    playerState.crippled = false;
    playerState.shieldRaised = false;
    if (global.WeaponsFX) global.WeaponsFX.setCrippledVisual(false);

    recalcCarryAndHud();
    saveCloudProfile();

    showResultModal(
      "💀 行動失敗（已緊急撤回安全區）",
      `遭到 <strong>${killerName}</strong> 擊倒。<br>出戰槍械槽與雲端倉庫已 100% 保留；隨身背包共遺失 ${lostBag.length} 件物資。`,
      lostBag.length > 0
    );
  }

  function handleAdSalvageClick() {
    if (!pendingDefeatSalvage || pendingDefeatSalvage.length === 0) return;
    const salvageList = pendingDefeatSalvage.slice();
    pendingDefeatSalvage = null;

    const grantSalvage = () => {
      salvageList.forEach((it) => playerState.bag.push(it));
      recalcCarryAndHud();
      saveCloudProfile();
      global.Utils.showTacticalAlert(`📺 止損成功！已救回 ${salvageList.length} 件 (30%) 關鍵物資`, "flank-bonus", 2600);
      toggleModal("result-modal", false);
    };

    if (global.Ads && typeof global.Ads.showRewardedAd === "function") {
      global.Ads.showRewardedAd(grantSalvage);
    } else {
      grantSalvage();
    }
  }

  function showResultModal(title, htmlSummary, showAdBtn) {
    const titleEl = document.getElementById("result-title");
    const sumEl = document.getElementById("result-summary");
    const adBtn = document.getElementById("btn-ad-salvage");
    if (titleEl) titleEl.textContent = title;
    if (sumEl) sumEl.innerHTML = htmlSummary;
    if (adBtn) adBtn.classList.toggle("hidden", !showAdBtn);
    toggleModal("result-modal", true);
  }

  // =========================================================================
  // 10. Chen 專屬開發者測試模式與 8 方向人形戰術測試靶
  // =========================================================================
  function toggleChenDevMode() {
    const btn = document.getElementById("btn-dev-toggle");
    if (!playerState.devMode) {
      devRealSnapshot = JSON.parse(JSON.stringify(playerState));
      playerState.devMode = true;
      playerState.cr = 999999;
      playerState.mp = 9999;
      playerState.hasShield = true;
      playerState.shieldHp = 300;
      playerState.ownedWeapons = global.WeaponDB ? global.WeaponDB.getAllWeaponIds() : playerState.ownedWeapons;
      playerState.ownedAttachments = global.WeaponDB ? global.WeaponDB.getAllAttachmentIds() : playerState.ownedAttachments;
      Object.keys(playerState.ammo).forEach((k) => { playerState.ammo[k] = 999; });

      if (btn) btn.textContent = "關閉測試模式（還原正式存檔）";
      global.Utils.showTacticalAlert("🛠️ Chen 全軍火庫測試模式已啟用（暫停雲端寫入，PVP 維持真實互打）", "flank-bonus", 2800);
    } else {
      if (devRealSnapshot) {
        playerState = devRealSnapshot;
        devRealSnapshot = null;
      }
      playerState.devMode = false;
      testDummy.active = false;
      document.getElementById("dev-ballistic-telemetry")?.classList.add("hidden");

      if (btn) btn.textContent = "啟用全軍火庫測試模式";
      global.Utils.showTacticalAlert("✅ 已還原正式存檔並恢復雲端同步", "", 2000);
    }
    recalcCarryAndHud();
  }

  function spawnTestDummyInFront() {
    const sel = document.getElementById("dev-dummy-armor");
    const preset = sel ? sel.value : "none";
    const pos = global.Utils.offsetLatLng(sensor.lat, sensor.lng, 15, sensor.heading);

    testDummy.active = true;
    testDummy.lat = pos.lat;
    testDummy.lng = pos.lng;
    testDummy.facing = global.Utils.normalizeAngle(sensor.heading + 180); // 面對玩家，可繞行測 8 方向
    testDummy.armorPreset = preset;
    testDummy.hp = 100;
    testDummy.maxHp = 100;
    testDummy.totalDamage = 0;
    testDummy.decals = [];

    if (preset === "none") {
      testDummy.armor = 0; testDummy.maxArmor = 0; testDummy.helmetArmor = 0;
      testDummy.vestTag = "none"; testDummy.helmetTag = "none"; testDummy.shieldRaised = false; testDummy.shieldHp = 0;
    } else if (preset === "lv1") {
      testDummy.armor = 100; testDummy.maxArmor = 100; testDummy.helmetArmor = 0;
      testDummy.vestTag = "vest_lv1"; testDummy.helmetTag = "none"; testDummy.shieldRaised = false; testDummy.shieldHp = 0;
    } else if (preset === "lv2") {
      testDummy.armor = 200; testDummy.maxArmor = 200; testDummy.helmetArmor = 110;
      testDummy.vestTag = "vest_lv2"; testDummy.helmetTag = "helm_lv2"; testDummy.shieldRaised = false; testDummy.shieldHp = 0;
    } else if (preset === "shield") {
      testDummy.armor = 200; testDummy.maxArmor = 200; testDummy.helmetArmor = 60;
      testDummy.vestTag = "vest_lv2"; testDummy.helmetTag = "helm_lv1"; testDummy.shieldRaised = true; testDummy.shieldHp = 300;
    }

    document.getElementById("dev-ballistic-telemetry")?.classList.remove("hidden");
    const tele = document.getElementById("telemetry-text");
    if (tele) tele.textContent = `距離: 15.0m | 模式: ${preset.toUpperCase()} | 可繞行實測 8 方向破防`;

    toggleModal("settings-modal", false);
    global.Utils.showTacticalAlert("🎯 已於前方 15m 放置 8 方向人形測試靶", "flank-bonus", 1800);
  }

  function resetTestDummyDecals() {
    testDummy.decals = [];
    testDummy.totalDamage = 0;
    testDummy.hp = testDummy.maxHp;
    if (testDummy.armorPreset === "lv1") testDummy.armor = 100;
    if (testDummy.armorPreset === "lv2" || testDummy.armorPreset === "shield") testDummy.armor = 200;
    if (testDummy.armorPreset === "shield") {
      testDummy.shieldHp = 300;
      testDummy.shieldRaised = true;
    }
    const tele = document.getElementById("telemetry-text");
    if (tele) tele.textContent = "標靶彈孔與護甲耐久已重置";
  }

  function updateDummyTelemetryBar(hit, totalDmg) {
    const tele = document.getElementById("telemetry-text");
    if (!tele) return;
    const partNames = { head: "頭部爆擊", armor: "抗彈板", torso: "軀幹肉傷", limb: "四肢致殘", shield: "防爆盾跳彈" };
    const partLabel = partNames[hit.hitPart] || hit.hitPart;
    const dmgVal = hit.hitPart === "shield" ? `盾-${hit.shieldDamage}` : hit.hpDamage;
    tele.textContent = `距離: ${hit.dist.toFixed(1)}m [${hit.dirLabel}] | 部位: ${partLabel} | 實傷: ${dmgVal} | 累計: ${totalDmg}`;
  }

  // =========================================================================
  // 11. HUD 更新與主渲染迴圈 (60 FPS)
  // =========================================================================
  function recalcCarryAndHud() {
    playerState.carryStatus = global.Utils.calcTotalCarryWeight(playerState);

    // 血甲條
    const hpPct = Math.max(0, Math.min(100, (playerState.hp / Math.max(1, playerState.maxHp)) * 100));
    const arPct = playerState.maxArmor > 0 ? Math.max(0, Math.min(100, (playerState.armor / playerState.maxArmor) * 100)) : 0;

    const hpFill = document.getElementById("hp-bar-fill");
    const hpText = document.getElementById("hp-text");
    const arFill = document.getElementById("armor-bar-fill");
    const arText = document.getElementById("armor-text");
    if (hpFill) hpFill.style.width = `${hpPct}%`;
    if (hpText) hpText.textContent = `${Math.round(playerState.hp)}/${playerState.maxHp}`;
    if (arFill) arFill.style.width = `${arPct}%`;
    if (arText) arText.textContent = `${Math.round(playerState.armor)}/${playerState.maxArmor}`;

    // 負重徽章與背包格數
    const c = playerState.carryStatus;
    const wBadge = document.getElementById("weight-badge");
    const wPct = document.getElementById("weight-pct");
    const wKg = document.getElementById("weight-kg");
    if (wBadge) {
      wBadge.className = "weight-badge" + (c.state === "overload" ? " overload" : (c.state === "heavy" ? " heavy" : ""));
    }
    if (wPct) wPct.textContent = `負重: ${c.pct}%`;
    if (wKg) wKg.textContent = `(${c.weight} / ${c.maxWeight} kg)`;

    const bp = global.ItemDB.getBackpack(playerState.backpackId || "bp_none");
    const usedSlots = global.ShopSystem ? global.ShopSystem.getUsedBagSlots(playerState) : (playerState.bag || []).length;
    const bagCountEl = document.getElementById("bag-slot-count");
    if (bagCountEl) bagCountEl.textContent = `${usedSlots}/${bp.slots}`;

    updateShieldButtonHud();
    updateWeaponBarAndAmmoHud();
    updateStatusBadgeHud();
  }

  function updateStatusBadgeHud() {
    const badge = document.getElementById("hud-state-badge");
    if (!badge) return;
    const now = Date.now();

    if (playerState.crippled) {
      badge.textContent = "🩹 四肢致殘";
      badge.className = "badge-danger";
    } else if (coverState.isPeeking) {
      badge.textContent = "👀 探頭露頭";
      badge.className = "badge-crippled";
    } else if (coverState.cameraCovered) {
      badge.textContent = "🧱 掩體遮蔽";
      badge.className = "badge-ok";
    } else if (playerState.adrenalineUntil && now < playerState.adrenalineUntil) {
      badge.textContent = "⚡ 腎上腺素";
      badge.className = "badge-ok";
    } else if (playerState.sedativeUntil && now < playerState.sedativeUntil) {
      badge.textContent = "🧪 鎮靜穩定";
      badge.className = "badge-ok";
    } else {
      badge.textContent = global.Utils.t("state_ok");
      badge.className = "badge-ok";
    }
  }

  function updateShieldButtonHud() {
    const btn = document.getElementById("btn-shield-dodge");
    const icon = document.getElementById("shield-dodge-icon");
    const label = document.getElementById("shield-dodge-label");
    if (!btn) return;

    const canShield = playerState.hasShield && (playerState.shieldHp || 0) > 0;
    btn.classList.toggle("active", Boolean(playerState.shieldRaised));
    if (icon) icon.textContent = canShield ? "🛡️" : "💨";
    if (label) label.textContent = canShield ? (playerState.shieldRaised ? "收起防爆盾" : "舉防爆盾") : "戰術側閃";
  }

  function updateWeaponBarAndAmmoHud() {
    for (let i = 0; i < 3; i++) {
      const entry = (playerState.loadout || [])[i];
      const nameEl = document.getElementById(`slot-${i}-name`);
      const slotBtn = document.querySelector(`#weapon-bar .weapon-slot[data-slot="${i}"]`);
      if (slotBtn) slotBtn.classList.toggle("active", i === playerState.activeSlot);
      if (nameEl) {
        const wMeta = entry && entry.id && global.WeaponDB ? global.WeaponDB.getWeapon(entry.id) : null;
        nameEl.textContent = wMeta ? `${wMeta.id} ${global.Utils.getLocalizedName(wMeta.name)}` : "空槽位";
      }
    }

    if (!isReloading) {
      const entry = getActiveWeaponEntry();
      const stats = getActiveWeaponStats();
      const ammoEl = document.getElementById("ammo-counter");
      if (ammoEl && entry && stats) {
        const res = playerState.devMode ? "∞" : ((playerState.ammo && playerState.ammo[stats.ammo]) || 0);
        ammoEl.textContent = `${entry.magAmmo || 0} / ${res}`;
      }
    }
  }

  function toggleModal(id, open) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", !open);
  }

  function startMainLoop() {
    if (isRunning) return;
    isRunning = true;
    lastFrameTs = performance.now();
    rafId = requestAnimationFrame(mainLoop);
  }

  function stopMainLoop() {
    isRunning = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function mainLoop(ts) {
    if (!isRunning) return;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastFrameTs) / 1000));
    lastFrameTs = ts;
    const now = Date.now();

    // 1. 輕量掩體與探頭狀態更新
    updateCoverSystem(now);
    updateStatusBadgeHud();

    // 2. 連發按住開火檢查
    if (isFiringHeld) {
      tryFireCurrentWeapon();
    }

    // 3. 更新副本 AI、裝甲車雙層轉向與近距互動按鈕
    if (global.DungeonSystem) {
      global.DungeonSystem.update(dt, sensor, sensor.heading);
    }

    // 4. 更新手抖、後座力與準心散布
    const activeStats = getActiveWeaponStats();
    if (global.WeaponsFX) {
      global.WeaponsFX.update(dt, playerState, activeStats);
    }

    // 5. 同步自身 8 方向紙娃娃與座標至多人伺服器
    if (global.PartySystem) {
      playerState.inPvpCombat = global.PartySystem.isInPvpCooldown();
      global.PartySystem.syncSelfState(playerState, sensor, sensor.heading);
    }

    // 6. 彙整本幀場景並渲染 8 方向實體 ＋ 75m 戰術雷達 ＋ 槍口火光/彈道
    const dungeonEntities = global.DungeonSystem
      ? global.DungeonSystem.getSceneEntities()
      : { enemies: [], vehicles: [], crates: [], npcs: [], extractions: [] };

    const remotePlayers = global.PartySystem ? global.PartySystem.getRemotePlayers(sensor) : [];

    const scene = {
      camera: {
        lat: sensor.lat,
        lng: sensor.lng,
        heading: sensor.heading,
        pitch: sensor.pitch,
        zoom: playerState.zoom || 1,
        maxRenderDist: 160
      },
      enemies: dungeonEntities.enemies,
      vehicles: dungeonEntities.vehicles,
      crates: dungeonEntities.crates,
      npcs: dungeonEntities.npcs,
      extractions: dungeonEntities.extractions,
      players: remotePlayers,
      dummy: testDummy
    };

    if (global.Renderer) {
      global.Renderer.renderFrame(scene, dt);
    }
    if (global.WeaponsFX && gameCtx) {
      global.WeaponsFX.renderFX(gameCtx);
    }

    rafId = requestAnimationFrame(mainLoop);
  }

  // 頁面載入完成自動啟動
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap);
  } else {
    bootstrap();
  }

  // 掛載除錯與外部存取接口
  global.GameApp = {
    getPlayerState: () => playerState,
    getSensor: () => sensor,
    getCoverState: () => coverState,
    startRaid: () => {
      const count = global.PartySystem ? global.PartySystem.getNearbyPlayerCount(sensor) : 1;
      return global.DungeonSystem && global.DungeonSystem.startExtractionRaid(sensor.lat, sensor.lng, count);
    }
  };
})(window);
