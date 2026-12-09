/**
 * GLOBAL AR HUNT V9.0 - Core Utilities, i18n, Handedness & 8-Direction Math
 * 多國語言 (zh/en/ja) | 左右手鏡像持久化 | 8方向視角與繞側判定 | GPS 座標運算 | 負重快取
 */
(function (global) {
  "use strict";

  const SAVE_VERSION = "9.0";
  const STORAGE_KEYS = {
    LANG: "gah_v9_lang",
    HAND: "gah_v9_hand",
    AUDIO: "gah_v9_audio"
  };

  // =========================================================================
  // 1. 開發者帳號白名單（Chen 專屬測試模式權限驗證）
  //    可於此填入你的 Firebase UID 或完整 Gmail 以加強防冒用鎖定
  // =========================================================================
  const DEV_WHITELIST = {
    displayNames: ["chen", "陳易廷"],
    emails: [],
    uids: []
  };

  function isDevAccount(user) {
    if (!user) return false;
    const uid = String(user.uid || "").trim();
    const email = String(user.email || "").trim().toLowerCase();
    const name = String(user.displayName || "").trim().toLowerCase();

    if (uid && DEV_WHITELIST.uids.includes(uid)) return true;
    if (email && DEV_WHITELIST.emails.includes(email)) return true;
    if (name && DEV_WHITELIST.displayNames.some((n) => name === n || name.includes("chen"))) {
      return true;
    }
    return false;
  }

  // =========================================================================
  // 2. 三國語言字典 (zh / en / ja)
  // =========================================================================
  const I18N_DICT = {
    zh: {
      handedness_label: "開火習慣 / Handedness",
      hand_right: "右手開火 (Right)",
      hand_left: "左手開火 (Left)",
      brand_sub: "真實世界 AR 戰術搜打撤行動",
      login_pmc: "登入特勤帳號 (Google)",
      login_guest: "快速部署 (GUEST)",
      about: "關於遊戲",
      privacy: "隱私政策",
      armor_plate: "抗彈板",
      settings: "設定",
      audio: "音效",
      tactical_supply: "戰術補給",
      shield_dodge: "舉盾 / 側閃",
      fire: "射擊",
      reload: "換彈",
      tab_loadout: "1. 隨身整裝",
      tab_armory: "2. 軍械工作台",
      tab_stash: "3. 雲端倉庫",
      tab_shop: "4. 補給功勳站",
      settings_title: "⚙️ 戰術設定",
      recenter_view: "羅盤與地平線校準",
      lang_label: "介面語言",
      currency_cr: "戰術信用點 CR",
      currency_mp: "特勤功勳 MP",
      state_ok: "正常",
      state_crippled: "四肢致殘",
      state_adrenaline: "腎上腺素",
      state_sedated: "鎮靜穩定",
      hit_head: "頭部爆擊",
      hit_torso: "軀幹命中",
      hit_armor: "抗彈板吸收",
      hit_limb: "四肢致殘",
      hit_shield: "防爆盾跳彈",
      flank_break: "側背繞盾破防！"
    },
    en: {
      handedness_label: "Fire Handedness",
      hand_right: "Right-Handed",
      hand_left: "Left-Handed",
      brand_sub: "REAL-WORLD AR EXTRACTION MISSION",
      login_pmc: "PMC Account Login (Google)",
      login_guest: "Quick Deploy (GUEST)",
      about: "About",
      privacy: "Privacy",
      armor_plate: "Plate",
      settings: "Settings",
      audio: "Audio",
      tactical_supply: "Supply",
      shield_dodge: "Shield / Dodge",
      fire: "FIRE",
      reload: "Reload",
      tab_loadout: "1. Loadout",
      tab_armory: "2. Armory",
      tab_stash: "3. Cloud Stash",
      tab_shop: "4. Store",
      settings_title: "⚙️ Tactical Settings",
      recenter_view: "Compass & Horizon Recenter",
      lang_label: "Language",
      currency_cr: "Tactical Credits CR",
      currency_mp: "Merit Points MP",
      state_ok: "OK",
      state_crippled: "Crippled",
      state_adrenaline: "Adrenaline",
      state_sedated: "Steady",
      hit_head: "HEADSHOT",
      hit_torso: "TORSO",
      hit_armor: "ARMOR HIT",
      hit_limb: "CRIPPLED",
      hit_shield: "SHIELD BLOCK",
      flank_break: "FLANK SHIELD BYPASS!"
    },
    ja: {
      handedness_label: "射撃の利き手",
      hand_right: "右利き (Right)",
      hand_left: "左利き (Left)",
      brand_sub: "リアルワールド AR 戦術脱出ミッション",
      login_pmc: "特勤アカウントログイン (Google)",
      login_guest: "クイック出撃 (GUEST)",
      about: "ゲーム概要",
      privacy: "プライバシー",
      armor_plate: "防弾板",
      settings: "設定",
      audio: "音声",
      tactical_supply: "戦術補給",
      shield_dodge: "盾 / 回避",
      fire: "射撃",
      reload: "リロード",
      tab_loadout: "1. 装備",
      tab_armory: "2. 武器庫",
      tab_stash: "3. 倉庫",
      tab_shop: "4. 補給所",
      settings_title: "⚙️ 戦術設定",
      recenter_view: "コンパス・水平線補正",
      lang_label: "言語設定",
      currency_cr: "戦術クレジット CR",
      currency_mp: "特勤功績 MP",
      state_ok: "正常",
      state_crippled: "部位損傷",
      state_adrenaline: "アドレナリン",
      state_sedated: "鎮静中",
      hit_head: "ヘッドショット",
      hit_torso: "胴体命中",
      hit_armor: "防弾板吸収",
      hit_limb: "部位損傷",
      hit_shield: "シールド防御",
      flank_break: "側面・背後突破！"
    }
  };

  let currentLang = localStorage.getItem(STORAGE_KEYS.LANG) || "zh";
  if (!I18N_DICT[currentLang]) currentLang = "zh";

  let currentHand = localStorage.getItem(STORAGE_KEYS.HAND) || "right";
  if (currentHand !== "left" && currentHand !== "right") currentHand = "right";

  function t(key) {
    const pack = I18N_DICT[currentLang] || I18N_DICT.zh;
    return pack[key] || I18N_DICT.zh[key] || key;
  }

  function getLocalizedName(nameObj) {
    if (!nameObj) return "";
    if (typeof nameObj === "string") return nameObj;
    return nameObj[currentLang] || nameObj.zh || nameObj.en || "";
  }

  function applyI18n() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });
    document.querySelectorAll(".lang-switch .pill-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-lang") === currentLang);
    });
    const sel = document.getElementById("select-ingame-lang");
    if (sel) sel.value = currentLang;
  }

  function setLang(lang) {
    if (!I18N_DICT[lang]) return;
    currentLang = lang;
    localStorage.setItem(STORAGE_KEYS.LANG, lang);
    applyI18n();
    global.dispatchEvent(new CustomEvent("gah:langchange", { detail: { lang } }));
  }

  function getLang() {
    return currentLang;
  }

  // =========================================================================
  // 3. 左右手開火習慣切換 (body.hand-right / body.hand-left)
  // =========================================================================
  function applyHandedness() {
    document.body.classList.remove("hand-right", "hand-left");
    document.body.classList.add(currentHand === "left" ? "hand-left" : "hand-right");
    document.querySelectorAll(".hand-switch .pill-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-hand") === currentHand);
    });
  }

  function setHand(hand) {
    currentHand = hand === "left" ? "left" : "right";
    localStorage.setItem(STORAGE_KEYS.HAND, currentHand);
    applyHandedness();
    global.dispatchEvent(new CustomEvent("gah:handchange", { detail: { hand: currentHand } }));
  }

  function toggleHand() {
    setHand(currentHand === "left" ? "right" : "left");
    return currentHand;
  }

  function getHand() {
    return currentHand;
  }

  // =========================================================================
  // 4. 角度與 8 方向相對視角引擎（全人物、NPC、測試靶、裝甲車共用）
  //    dirIndex: 0=正面, 1=右前, 2=正右, 3=右後, 4=背面, 5=左後, 6=正左, 7=左前
  // =========================================================================
  const DIR8_LABELS = {
    zh: ["正面", "右前", "右側", "右後", "背面", "左後", "左側", "左前"],
    en: ["FRONT", "FR", "RIGHT", "RR", "REAR", "RL", "LEFT", "FL"],
    ja: ["正面", "右前", "右側面", "右後", "背面", "左後", "左側面", "左前"]
  };

  function normalizeAngle(deg) {
    let a = Number(deg) % 360;
    if (a < 0) a += 360;
    return a;
  }

  function angleDiff(targetDeg, currentDeg) {
    let diff = normalizeAngle(targetDeg) - normalizeAngle(currentDeg);
    if (diff > 180) diff -= 360;
    if (diff < -180) diff += 360;
    return diff;
  }

  /**
   * 計算觀察者看到目標的 8 方向索引與鏡像資訊
   * @param {number} bearingToTarget 玩家指向目標的羅盤方位角 (0~360)
   * @param {number} targetFacingDeg 目標自身面朝的羅盤方位角 (0~360)
   */
  function calcRelativeDir8(bearingToTarget, targetFacingDeg) {
    // 從目標往回看玩家的方位角
    const bearingTargetToViewer = normalizeAngle(bearingToTarget + 180);
    // 玩家位於目標正前方的相對偏移角（0° = 目標正對你，180° = 目標背對你）
    const relAngle = normalizeAngle(bearingTargetToViewer - normalizeAngle(targetFacingDeg));
    const dirIndex = Math.floor((relAngle + 22.5) / 45) % 8;

    // 5 組基礎姿勢 (0~4) ＋ 水平鏡像，維持離屏快取輕量 60FPS
    let basePose = dirIndex;
    let mirror = false;
    if (dirIndex > 4) {
      basePose = 8 - dirIndex;
      mirror = true;
    }

    const isFrontShieldArc = (dirIndex === 0 || dirIndex === 1 || dirIndex === 7);
    const isRearWeakspot = (dirIndex === 3 || dirIndex === 4 || dirIndex === 5);

    return {
      dirIndex,          // 0..7
      basePose,          // 0..4 (供 sprites.js 離屏快取取圖)
      mirror,            // true 時水平翻轉繪製
      relAngle: Math.round(relAngle),
      isFrontShieldArc,  // true = 防爆盾可格擋正面扇區
      isRearWeakspot,    // true = 裝甲車後方引擎弱點 / 人物背襲區
      label: (DIR8_LABELS[currentLang] || DIR8_LABELS.zh)[dirIndex]
    };
  }

  // =========================================================================
  // 5. GPS 距離、方位角與目標座標偏移運算 (Haversine)
  // =========================================================================
  const EARTH_RADIUS_M = 6371000;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function haversineDist(lat1, lng1, lat2, lng2) {
    const dLat = (lat2 - lat1) * DEG2RAD;
    const dLng = (lng2 - lng1) * DEG2RAD;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function calcBearing(lat1, lng1, lat2, lng2) {
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const dLam = (lng2 - lng1) * DEG2RAD;
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    return normalizeAngle(Math.atan2(y, x) * RAD2DEG);
  }

  /**
   * 依距離(公尺)與方位角(度)推算新的 GPS 座標（用於生成 NPC / 測試靶 / 戰車 / 寶箱）
   */
  function offsetLatLng(lat, lng, distMeters, bearingDeg) {
    const brng = normalizeAngle(bearingDeg) * DEG2RAD;
    const dR = distMeters / EARTH_RADIUS_M;
    const phi1 = lat * DEG2RAD;
    const lam1 = lng * DEG2RAD;

    const phi2 = Math.asin(
      Math.sin(phi1) * Math.cos(dR) +
      Math.cos(phi1) * Math.sin(dR) * Math.cos(brng)
    );
    const lam2 = lam1 + Math.atan2(
      Math.sin(brng) * Math.sin(dR) * Math.cos(phi1),
      Math.cos(dR) - Math.sin(phi1) * Math.sin(phi2)
    );

    return {
      lat: phi2 * RAD2DEG,
      lng: lam2 * RAD2DEG
    };
  }

  // =========================================================================
  // 6. 隨身負重快取計算與通用輔助函式
  // =========================================================================
  function calcTotalCarryWeight(playerState) {
    if (!playerState || !global.WeaponDB || !global.ItemDB) {
      return { weight: 0, maxWeight: 35, pct: 0, state: "light", spreadPenalty: 1.0, speedMult: 1.0 };
    }

    let totalKg = 0;

    // 1. 背包本體與上限
    const bp = global.ItemDB.getBackpack(playerState.backpackId || "bp_none");
    totalKg += bp.selfWeight || 0;

    // 2. 出戰槍槽 (1+2 槽) 重量（含實體配件）
    const loadout = playerState.loadout || [];
    loadout.forEach((entry) => {
      if (!entry || !entry.id) return;
      const stats = global.WeaponDB.calcStats(entry.id, entry.attachments || {});
      if (stats) totalKg += stats.weight;
    });

    // 3. 身上護甲與防爆盾
    if (playerState.armorPlateId) {
      const plate = global.ItemDB.getArmor(playerState.armorPlateId);
      if (plate) totalKg += plate.weight;
    }
    if (playerState.helmetId) {
      const helm = global.ItemDB.getArmor(playerState.helmetId);
      if (helm) totalKg += helm.weight;
    }
    if (playerState.hasShield) {
      const shield = global.ItemDB.getArmor("riot_shield");
      if (shield) totalKg += shield.weight;
    }

    // 4. 隨身彈藥
    const ammoBag = playerState.ammo || {};
    Object.keys(ammoBag).forEach((ammoId) => {
      const count = ammoBag[ammoId] || 0;
      if (count <= 0) return;
      const meta = global.WeaponDB.getAmmo(ammoId);
      totalKg += count * (meta.weightPerRound || 0.015);
    });

    // 5. 隨身包包內戰利品、補給品與局內撿到的槍
    const bagItems = playerState.bag || [];
    bagItems.forEach((item) => {
      if (!item) return;
      if (item.kind === "looted_weapon") {
        const stats = global.WeaponDB.calcStats(item.id, item.attachments || {});
        if (stats) totalKg += stats.weight;
      } else {
        const meta = global.ItemDB.getAnyItem(item.id) || global.WeaponDB.getAttachment(item.id);
        const qty = item.qty || 1;
        if (meta && meta.weight) totalKg += meta.weight * qty;
      }
    });

    const adrenalineActive = Boolean(playerState.adrenalineUntil && Date.now() < playerState.adrenalineUntil);
    return global.ItemDB.calcCarryStatus(totalKg, bp.maxWeight, adrenalineActive);
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function lerp(a, b, tVal) {
    return a + (b - a) * tVal;
  }

  function formatTimeMMSS(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  let alertTimer = null;
  function showTacticalAlert(msg, extraClass = "", durationMs = 2600) {
    const el = document.getElementById("tactical-alert-banner");
    if (!el) return;
    el.textContent = msg;
    el.className = "tactical-alert" + (extraClass ? " " + extraClass : "");
    clearTimeout(alertTimer);
    alertTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, durationMs);
  }

  // =========================================================================
  // 7. 頁面載入後自動綁定登入前與設定內的語系／左右手按鈕
  // =========================================================================
  function bindPreLoginControls() {
    applyI18n();
    applyHandedness();

    document.querySelectorAll(".lang-switch .pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => setLang(btn.getAttribute("data-lang")));
    });

    document.querySelectorAll(".hand-switch .pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => setHand(btn.getAttribute("data-hand")));
    });

    const inGameLang = document.getElementById("select-ingame-lang");
    if (inGameLang) {
      inGameLang.addEventListener("change", (e) => setLang(e.target.value));
    }

    const inGameHand = document.getElementById("btn-ingame-hand-toggle");
    if (inGameHand) {
      inGameHand.addEventListener("click", () => {
        const next = toggleHand();
        showTacticalAlert(next === "left" ? t("hand_left") : t("hand_right"), "", 1500);
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindPreLoginControls);
  } else {
    bindPreLoginControls();
  }

  // 掛載至全域 window.Utils
  global.SAVE_VERSION = SAVE_VERSION;
  global.Utils = {
    SAVE_VERSION,
    DEV_WHITELIST,
    isDevAccount,
    t,
    getLocalizedName,
    getLang,
    setLang,
    applyI18n,
    getHand,
    setHand,
    toggleHand,
    applyHandedness,
    normalizeAngle,
    angleDiff,
    calcRelativeDir8,
    haversineDist,
    calcBearing,
    offsetLatLng,
    calcTotalCarryWeight,
    clamp,
    lerp,
    formatTimeMMSS,
    showTacticalAlert
  };
})(window);
