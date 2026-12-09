/**
 * GLOBAL AR HUNT V9.0 - Extraction Dungeon, Armored Vehicles, NPCs & Event Scheduler
 * 大型公園搜打撤 | 30秒出生保護 | 雙層8方向裝甲車/戰車 | 4種NPC通訊對話框 | EVENT_SCHEDULES 排程
 */
(function (global) {
  "use strict";

  const DEFAULT_RAID_DURATION_SEC = 300; // 預設單場搜打撤 5 分鐘 (300秒)
  const SPAWN_PROTECTION_MS = 30000;     // 30 秒出生保護
  const INTERACT_RANGE_NPC_M = 8;        // NPC 對話觸發距離 8m
  const INTERACT_RANGE_CRATE_M = 10;     // 戰利品箱搜索距離 10m
  const INTERACT_RANGE_EXTRACT_M = 12;   // 撤離點觸發距離 12m

  // =========================================================================
  // 1. 模組化突發事件排程表（日後新增週末/夜間/節日活動，只需在此複製貼上物件）
  //    daysOfWeek: 0=日, 1=一 ... 6=六（空陣列代表每日）
  //    hours: [開始小時, 結束小時]（支援跨夜如 [18, 2]，null 代表全天）
  //    dateRange: { start: "YYYY-MM-DD", end: "YYYY-MM-DD" }（null 代表不限日期）
  // =========================================================================
  const EVENT_SCHEDULES = [
    {
      id: "evt_black_market",
      role: "merchant",
      name: "暗影走私商",
      roleTag: "黑市走私商",
      zone: "any", // "large_park" | "any"
      daysOfWeek: [],
      hours: null,
      dateRange: null,
      chance: 0.55,
      greeting: "特勤，這批軍規物資只在這裡停留幾分鐘。要趁現在把戰利品變現，還是補點高級補給？",
      options: [
        { label: "💰 高價出售背包戰利品 (+15% CR)", action: "sell_all_loot", bonusMult: 1.15 },
        { label: "⚡ 購買戰鬥腎上腺素 x1 (750 CR)", action: "buy_supply", itemId: "adrenaline", costCR: 750 },
        { label: "🧪 購買神經鎮靜劑 x1 (550 CR)", action: "buy_supply", itemId: "sedative", costCR: 550 },
        { label: "✖ 結束通訊", action: "close" }
      ]
    },
    {
      id: "evt_wounded_rescue",
      role: "wounded_pmc",
      name: "負傷特勤「灰狼」",
      roleTag: "負傷特勤",
      zone: "any",
      daysOfWeek: [],
      hours: null,
      dateRange: null,
      chance: 0.50,
      greeting: "咳……我的小隊被巡邏裝甲車伏擊了。如果你有急救針，救我一把，我把藏好的機密座標和技術祕石交給你！",
      options: [
        { label: "💉 交出急救針 x1（換取技術祕石＋隱藏紫金箱）", action: "heal_wounded", costItem: "med_stim" },
        { label: "✖ 暫時離開", action: "close" }
      ]
    },
    {
      id: "evt_bounty_armor",
      role: "intel_officer",
      name: "前線情報官「夜鷹」",
      roleTag: "戰場情報官",
      zone: "large_park",
      daysOfWeek: [],
      hours: null,
      dateRange: null,
      chance: 0.45,
      greeting: "雷達截獲敵方裝甲巡邏隊正進入公園。接下這份 180 秒緊急懸賞，擊毀裝甲載具立刻撥發功勳！",
      options: [
        { label: "🎯 接取懸賞：180秒內擊毀裝甲車 (+2500 CR / +25 MP)", action: "start_armor_bounty", durationSec: 180, rewardCR: 2500, rewardMP: 25 },
        { label: "✖ 拒絕任務", action: "close" }
      ]
    },
    {
      id: "evt_field_engineer",
      role: "engineer",
      name: "戰地工程師「扳手」",
      roleTag: "戰地工程師",
      zone: "any",
      daysOfWeek: [],
      hours: null,
      dateRange: null,
      chance: 0.45,
      greeting: "看你的抗彈板和盾牌磨損不少啊。給我一點工本費，我三秒內幫你現場焊補到滿耐久。",
      options: [
        { label: "🔧 緊急修復抗彈板與防爆盾 (600 CR)", action: "repair_gear", costCR: 600 },
        { label: "✖ 不用，謝謝", action: "close" }
      ]
    },
    {
      id: "evt_weekend_night_raid",
      role: "merchant",
      name: "週末夜行軍火商",
      roleTag: "限時黑市商",
      zone: "large_park",
      daysOfWeek: [0, 6], // 僅限週末六、日
      hours: [18, 2],     // 18:00 ~ 隔日 02:00
      dateRange: null,
      chance: 0.85,
      greeting: "週末夜戰特供！我手邊有剛解密的武器設計圖與技術祕石，手快有手慢無。",
      options: [
        { label: "💎 購買技術祕石 x1 (2800 CR)", action: "buy_supply", itemId: "tech_stone", costCR: 2800 },
        { label: "💰 週末高價收購戰利品 (+25% CR)", action: "sell_all_loot", bonusMult: 1.25 },
        { label: "✖ 結束通訊", action: "close" }
      ]
    }
  ];

  // =========================================================================
  // 2. 副本執行期狀態
  // =========================================================================
  const state = {
    active: false,
    mode: "free",              // "free" | "extraction"
    zoneName: "自由巡邏",
    timeLeftSec: 0,
    spawnProtectionUntil: 0,
    playerCount: 1,            // 同場公園玩家數（越多物資越豐富）
    lastCombatEndAt: 0,        // 用於雲端倉庫 60 秒鎖定判定
    bounty: null,              // { active, targetType, expiresAt, rewardCR, rewardMP }
    activeNpcDialog: null,
    activeContext: null,       // 目前螢幕中央情境鈕目標
    enemies: [],
    vehicles: [],
    crates: [],
    npcs: [],
    extractions: []
  };

  let callbacks = {
    onPlayerHit: null,
    onLootPickup: null,
    onExtractSuccess: null,
    onConsumeItem: null,
    onSpendCR: null,
    onGrantReward: null,
    onSellAllLoot: null,
    onRepairGear: null
  };

  let idSeq = 1;
  function nextId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${idSeq++}`;
  }

  // =========================================================================
  // 3. 初始化與排程條件檢查
  // =========================================================================
  function init(cbMap = {}) {
    callbacks = Object.assign(callbacks, cbMap);

    const btnCtx = document.getElementById("btn-context-action");
    if (btnCtx) {
      btnCtx.addEventListener("click", triggerContextAction);
    }
    const btnNpcClose = document.getElementById("btn-npc-close");
    if (btnNpcClose) {
      btnNpcClose.addEventListener("click", closeNPCDialog);
    }
  }

  function isScheduleActive(evt, isLargePark) {
    if (evt.zone === "large_park" && !isLargePark) return false;

    const now = new Date();
    // 檢查星期
    if (Array.isArray(evt.daysOfWeek) && evt.daysOfWeek.length > 0) {
      if (!evt.daysOfWeek.includes(now.getDay())) return false;
    }
    // 檢查時段（支援跨夜）
    if (Array.isArray(evt.hours) && evt.hours.length === 2) {
      const h = now.getHours();
      const [startH, endH] = evt.hours;
      const inRange = startH <= endH ? (h >= startH && h < endH) : (h >= startH || h < endH);
      if (!inRange) return false;
    }
    // 檢查指定日期區間
    if (evt.dateRange && evt.dateRange.start && evt.dateRange.end) {
      const iso = now.toISOString().slice(0, 10);
      if (iso < evt.dateRange.start || iso > evt.dateRange.end) return false;
    }
    return true;
  }

  // =========================================================================
  // 4. 啟動大型公園搜打撤副本（嚴格遵守軍事區 50~80m 局部裁切）
  // =========================================================================
  function startExtractionRaid(playerLat, playerLng, playerCount = 1) {
    const MapSys = global.MapSystem;
    const Utils = global.Utils;
    if (!Utils) return false;

    if (MapSys && !MapSys.isSafeSpawnZone(playerLat, playerLng)) {
      Utils.showTacticalAlert("🚫 軍事管制緩衝區內禁止開啟副本與生成事件", "", 2800);
      return false;
    }

    const areaStatus = MapSys ? MapSys.getAreaStatus(playerLat, playerLng) : { isLargeExtractionPark: true, activePark: null };
    const isLargePark = Boolean(areaStatus.isLargeExtractionPark);

    clearEntities();
    state.active = true;
    state.mode = "extraction";
    state.playerCount = Math.max(1, playerCount);
    state.zoneName = (areaStatus.activePark && areaStatus.activePark.name) || "大型公園 · 搜打撤";
    state.timeLeftSec = DEFAULT_RAID_DURATION_SEC;
    state.spawnProtectionUntil = Date.now() + SPAWN_PROTECTION_MS;
    state.bounty = null;

    // 1. 生成撤離點（60m ~ 115m 遠的安全公開區域）
    const extractPos = safePoint(playerLat, playerLng, 55, 110);
    if (extractPos) {
      state.extractions.push({
        id: nextId("ext"),
        name: "直升機撤離點 Alpha",
        lat: extractPos.lat,
        lng: extractPos.lng
      });
    }

    // 2. 依同場人數動態決定戰利品箱數量（人越多箱子越多、紫金機率越高）
    const crateCount = Math.min(14, 6 + state.playerCount * 2);
    for (let i = 0; i < crateCount; i++) {
      spawnLootCrateNear(playerLat, playerLng, 15, 85);
    }

    // 3. 生成 8 方向副本敵兵（一般突擊兵 + 重裝舉盾兵）
    const enemyCount = Math.min(10, 4 + state.playerCount);
    for (let i = 0; i < enemyCount; i++) {
      const isHeavyShield = i % 3 === 2;
      spawnEnemyNear(playerLat, playerLng, 20, 75, isHeavyShield);
    }

    // 4. 大型公園必刷一台雙層 8 方向巡邏裝甲車（人多時有機率升級為主戰戰車）
    const vehicleType = state.playerCount >= 3 && Math.random() < 0.45 ? "tank" : "apc";
    spawnVehicleNear(playerLat, playerLng, 35, 85, vehicleType);

    // 5. 依排程表生成突發事件 NPC（最多 2 位）
    let spawnedNpcCount = 0;
    EVENT_SCHEDULES.forEach((evt) => {
      if (spawnedNpcCount >= 2) return;
      if (isScheduleActive(evt, isLargePark) && Math.random() <= evt.chance) {
        if (spawnScheduledNPC(evt, playerLat, playerLng, 18, 65)) {
          spawnedNpcCount++;
        }
      }
    });

    updateDungeonHud();
    Utils.showTacticalAlert(`🛡️ 進入搜打撤：30 秒出生保護啟動（同場 ${state.playerCount} 人物資加碼）`, "flank-bonus", 3200);
    return true;
  }

  function endRaid(reason = "ended") {
    state.active = false;
    state.mode = "free";
    state.bounty = null;
    state.lastCombatEndAt = Date.now();
    closeNPCDialog();
    clearEntities();
    updateDungeonHud();
    return reason;
  }

  function clearEntities() {
    state.enemies = [];
    state.vehicles = [];
    state.crates = [];
    state.npcs = [];
    state.extractions = [];
    state.activeContext = null;
    updateContextButton();
  }

  function safePoint(lat, lng, minR, maxR) {
    if (global.MapSystem) {
      return global.MapSystem.findSafeSpawnPoint(lat, lng, minR, maxR);
    }
    return global.Utils ? global.Utils.offsetLatLng(lat, lng, minR + Math.random() * (maxR - minR), Math.random() * 360) : null;
  }

  // =========================================================================
  // 5. 各類實體生成器（嚴格通過軍事區檢查）
  // =========================================================================
  function spawnLootCrateNear(lat, lng, minR = 15, maxR = 80, forcedRarity = null) {
    const pos = safePoint(lat, lng, minR, maxR);
    if (!pos) return null;

    const rolled = global.ItemDB ? global.ItemDB.rollRandomLoot(state.playerCount) : { id: "L01", tier: 1 };
    const rarity = forcedRarity || rolled.tier || 1;
    const crate = {
      id: nextId("crate"),
      lat: pos.lat,
      lng: pos.lng,
      rarity,
      itemId: rolled.id,
      opened: false
    };
    state.crates.push(crate);
    return crate;
  }

  function spawnEnemyNear(lat, lng, minR = 20, maxR = 75, isHeavyShield = false) {
    const pos = safePoint(lat, lng, minR, maxR);
    if (!pos) return null;

    const enemy = {
      id: nextId("en"),
      name: isHeavyShield ? "重裝盾衛" : "特勤突擊兵",
      faction: isHeavyShield ? "heavy" : "enemy",
      lat: pos.lat,
      lng: pos.lng,
      facing: Math.random() * 360,
      hp: isHeavyShield ? 130 : 100,
      maxHp: isHeavyShield ? 130 : 100,
      armor: isHeavyShield ? 200 : 100,
      maxArmor: isHeavyShield ? 200 : 100,
      helmetArmor: isHeavyShield ? 80 : 40,
      vestTag: isHeavyShield ? "vest_lv2" : "vest_lv1",
      helmetTag: isHeavyShield ? "helm_lv2" : "helm_lv1",
      backpackTag: isHeavyShield ? "bp_medium" : "bp_small",
      weaponCat: isHeavyShield ? "pistol" : (Math.random() < 0.35 ? "smg" : "ar"),
      shieldRaised: isHeavyShield,
      shieldHp: isHeavyShield ? 300 : 0,
      fireCooldown: 1.8 + Math.random() * 1.5,
      patrolAngle: Math.random() * 360,
      rewardCR: isHeavyShield ? 680 : 420,
      rewardMP: isHeavyShield ? 8 : 4
    };
    state.enemies.push(enemy);
    return enemy;
  }

  function spawnVehicleNear(lat, lng, minR = 35, maxR = 85, type = "apc") {
    const pos = safePoint(lat, lng, minR, maxR);
    if (!pos) return null;

    const isTank = type === "tank";
    const veh = {
      id: nextId("veh"),
      type,
      name: isTank ? "主戰戰車 MBT" : "輪式裝甲車 APC",
      lat: pos.lat,
      lng: pos.lng,
      originLat: lat,
      originLng: lng,
      orbitAngle: Math.random() * Math.PI * 2,
      orbitRadiusM: Math.max(32, minR + 12),
      hullFacing: 0,
      turretFacing: 0,
      hp: isTank ? 1800 : 1100,
      maxHp: isTank ? 1800 : 1100,
      fireCooldown: 3.5,
      rewardCR: isTank ? 3200 : 2000,
      rewardMP: isTank ? 30 : 18
    };
    state.vehicles.push(veh);
    return veh;
  }

  function spawnScheduledNPC(evt, lat, lng, minR = 16, maxR = 60) {
    const pos = safePoint(lat, lng, minR, maxR);
    if (!pos) return null;

    const npc = {
      id: nextId("npc"),
      eventId: evt.id,
      role: evt.role,
      name: evt.name,
      roleTag: evt.roleTag,
      greeting: evt.greeting,
      options: evt.options,
      lat: pos.lat,
      lng: pos.lng,
      facing: Math.random() * 360,
      completed: false
    };
    state.npcs.push(npc);
    return npc;
  }

  /**
   * 供 Chen 開發者測試面板一鍵召喚指定 NPC 到面前 6m 實測對話
   */
  function spawnNPCByRole(role, playerLat, playerLng, playerHeading) {
    const Utils = global.Utils;
    if (!Utils) return null;

    const evt = EVENT_SCHEDULES.find((e) => e.role === role) || EVENT_SCHEDULES[0];
    const pos = Utils.offsetLatLng(playerLat, playerLng, 6, playerHeading || 0);
    const npc = {
      id: nextId("dev_npc"),
      eventId: evt.id,
      role: evt.role,
      name: evt.name,
      roleTag: evt.roleTag,
      greeting: evt.greeting,
      options: evt.options,
      lat: pos.lat,
      lng: pos.lng,
      facing: Utils.normalizeAngle((playerHeading || 0) + 180),
      completed: false
    };
    state.npcs.push(npc);
    Utils.showTacticalAlert(`💬 已召喚測試 NPC：${npc.name}`, "flank-bonus", 1800);
    return npc;
  }

  // =========================================================================
  // 6. 每幀更新：倒數計時、敵兵 8 方向 AI、裝甲車雙層轉向、近距互動偵測
  // =========================================================================
  function update(dt, playerPos, playerHeading) {
    const Utils = global.Utils;
    if (!Utils || !playerPos) return;

    const now = Date.now();
    const safeDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
    const inProtection = now < state.spawnProtectionUntil;

    // 1. 副本倒數計時
    if (state.active) {
      state.timeLeftSec = Math.max(0, state.timeLeftSec - safeDt);
      updateDungeonHud();
      if (state.timeLeftSec <= 0) {
        Utils.showTacticalAlert("⏱️ 撤離時間耗盡，未能及時撤離！", "", 3000);
        endRaid("timeout");
        if (typeof callbacks.onExtractSuccess === "function") {
          callbacks.onExtractSuccess({ success: false, reason: "timeout" });
        }
        return;
      }
    }

    // 2. 限時懸賞倒數檢查
    if (state.bounty && state.bounty.active && now > state.bounty.expiresAt) {
      state.bounty.active = false;
      Utils.showTacticalAlert("⏱️ 裝甲車限時懸賞已逾時失效", "", 2200);
    }

    // 3. 更新副本敵兵（緩慢巡邏＋轉向玩家＋射擊）
    state.enemies.forEach((en) => {
      if (en.hp <= 0) return;
      const dist = Utils.haversineDist(playerPos.lat, playerPos.lng, en.lat, en.lng);
      const bearingToPlayer = Utils.calcBearing(en.lat, en.lng, playerPos.lat, playerPos.lng);

      // 重裝盾兵轉身較慢，保留讓玩家繞側破盾的操作空間
      const turnRate = en.shieldRaised ? 28 : 75;
      const diff = Utils.angleDiff(bearingToPlayer, en.facing);
      en.facing = Utils.normalizeAngle(en.facing + Utils.clamp(diff, -turnRate * safeDt, turnRate * safeDt));

      if (!inProtection && dist <= 55) {
        en.fireCooldown -= safeDt;
        if (en.fireCooldown <= 0) {
          en.fireCooldown = en.shieldRaised ? 2.4 : 1.7 + Math.random() * 0.9;
          if (typeof callbacks.onPlayerHit === "function") {
            const rawDmg = en.shieldRaised ? 9 : 13;
            callbacks.onPlayerHit({
              damage: rawDmg,
              fromBearing: Utils.calcBearing(playerPos.lat, playerPos.lng, en.lat, en.lng),
              sourceName: en.name,
              canCripple: Math.random() < 0.22
            });
          }
        }
      }
    });

    // 4. 更新雙層 8 方向裝甲車／戰車（車身沿安全圓周巡邏、砲塔獨立慢速追蹤玩家）
    state.vehicles.forEach((veh) => {
      if (veh.hp <= 0) return;
      const angularSpeed = veh.type === "tank" ? 0.08 : 0.14;
      const nextAngle = veh.orbitAngle + angularSpeed * safeDt;
      const nextPos = Utils.offsetLatLng(veh.originLat, veh.originLng, veh.orbitRadiusM, (nextAngle * 180) / Math.PI);

      // 若下一點逼近軍事緩衝帶，則反向巡邏
      if (!global.MapSystem || global.MapSystem.isSafeSpawnZone(nextPos.lat, nextPos.lng)) {
        veh.hullFacing = Utils.calcBearing(veh.lat, veh.lng, nextPos.lat, nextPos.lng);
        veh.lat = nextPos.lat;
        veh.lng = nextPos.lng;
        veh.orbitAngle = nextAngle;
      } else {
        veh.orbitAngle -= angularSpeed * safeDt * 2;
      }

      // 砲塔獨立轉向瞄準玩家
      const bearingToPlayer = Utils.calcBearing(veh.lat, veh.lng, playerPos.lat, playerPos.lng);
      const tDiff = Utils.angleDiff(bearingToPlayer, veh.turretFacing);
      const turretSpeed = veh.type === "tank" ? 22 : 34;
      veh.turretFacing = Utils.normalizeAngle(veh.turretFacing + Utils.clamp(tDiff, -turretSpeed * safeDt, turretSpeed * safeDt));

      const dist = Utils.haversineDist(playerPos.lat, playerPos.lng, veh.lat, veh.lng);
      if (!inProtection && dist <= 75 && Math.abs(tDiff) < 18) {
        veh.fireCooldown -= safeDt;
        if (veh.fireCooldown <= 0) {
          veh.fireCooldown = veh.type === "tank" ? 4.8 : 3.2;
          if (typeof callbacks.onPlayerHit === "function") {
            callbacks.onPlayerHit({
              damage: veh.type === "tank" ? 32 : 20,
              fromBearing: Utils.calcBearing(playerPos.lat, playerPos.lng, veh.lat, veh.lng),
              sourceName: veh.name,
              canCripple: true
            });
          }
        }
      }
    });

    // 5. NPC 面向靠近的玩家
    state.npcs.forEach((npc) => {
      const dist = Utils.haversineDist(playerPos.lat, playerPos.lng, npc.lat, npc.lng);
      if (dist <= 18) {
        npc.facing = Utils.calcBearing(npc.lat, npc.lng, playerPos.lat, playerPos.lng);
      }
    });

    // 6. 偵測最近可互動目標（撤離點 > NPC > 戰利品箱）
    detectNearestInteractable(playerPos);
  }

  function detectNearestInteractable(playerPos) {
    const Utils = global.Utils;
    let found = null;

    for (let i = 0; i < state.extractions.length; i++) {
      const ex = state.extractions[i];
      if (Utils.haversineDist(playerPos.lat, playerPos.lng, ex.lat, ex.lng) <= INTERACT_RANGE_EXTRACT_M) {
        found = { type: "extraction", target: ex, label: "🚁 立即撤離（帶出全部戰利品）" };
        break;
      }
    }

    if (!found) {
      for (let i = 0; i < state.npcs.length; i++) {
        const npc = state.npcs[i];
        if (Utils.haversineDist(playerPos.lat, playerPos.lng, npc.lat, npc.lng) <= INTERACT_RANGE_NPC_M) {
          found = { type: "npc", target: npc, label: `💬 與 ${npc.name} 對話` };
          break;
        }
      }
    }

    if (!found) {
      for (let i = 0; i < state.crates.length; i++) {
        const cr = state.crates[i];
        if (!cr.opened && Utils.haversineDist(playerPos.lat, playerPos.lng, cr.lat, cr.lng) <= INTERACT_RANGE_CRATE_M) {
          found = { type: "crate", target: cr, label: "📦 搜索戰利品箱" };
          break;
        }
      }
    }

    state.activeContext = found;
    updateContextButton();
  }

  function updateContextButton() {
    const wrap = document.getElementById("context-action-wrap");
    const btn = document.getElementById("btn-context-action");
    if (!wrap || !btn) return;

    if (!state.activeContext || state.activeNpcDialog) {
      wrap.classList.add("hidden");
      return;
    }
    btn.textContent = state.activeContext.label;
    wrap.classList.remove("hidden");
  }

  function triggerContextAction() {
    if (!state.activeContext) return;
    const { type, target } = state.activeContext;

    if (type === "extraction") {
      endRaid("extracted");
      if (typeof callbacks.onExtractSuccess === "function") {
        callbacks.onExtractSuccess({ success: true, reason: "extracted" });
      }
      return;
    }

    if (type === "crate" && !target.opened) {
      target.opened = true;
      if (typeof callbacks.onLootPickup === "function") {
        callbacks.onLootPickup(target.itemId, target.rarity);
      }
      state.activeContext = null;
      updateContextButton();
      return;
    }

    if (type === "npc") {
      openNPCDialog(target);
    }
  }

  // =========================================================================
  // 7. 戰術通訊 NPC 對話框與事件腳本執行器
  // =========================================================================
  function openNPCDialog(npc) {
    const box = document.getElementById("npc-dialog-box");
    const portrait = document.getElementById("npc-portrait-canvas");
    const roleTag = document.getElementById("npc-role-tag");
    const nameEl = document.getElementById("npc-name");
    const textEl = document.getElementById("npc-text");
    const optsEl = document.getElementById("npc-options");
    if (!box || !optsEl) return;

    state.activeNpcDialog = npc;
    box.classList.remove("hidden", "under-attack");

    if (global.Sprites && portrait) {
      global.Sprites.renderNPCPortrait(npc.role, portrait);
    }
    if (roleTag) roleTag.textContent = npc.roleTag || "特勤 NPC";
    if (nameEl) nameEl.textContent = npc.name;
    if (textEl) textEl.textContent = npc.completed ? "交易與協助已完成，祝你順利撤離！" : npc.greeting;

    optsEl.innerHTML = "";
    (npc.options || []).forEach((opt) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "npc-opt-btn";
      btn.textContent = opt.label;
      btn.addEventListener("click", () => executeNPCAction(npc, opt));
      optsEl.appendChild(btn);
    });

    updateContextButton();
  }

  function closeNPCDialog() {
    const box = document.getElementById("npc-dialog-box");
    if (box) box.classList.add("hidden");
    state.activeNpcDialog = null;
    updateContextButton();
  }

  function markDialogUnderAttack() {
    if (!state.activeNpcDialog) return;
    const box = document.getElementById("npc-dialog-box");
    if (box) box.classList.add("under-attack");
    if (global.Utils) {
      global.Utils.showTacticalAlert("⚠️ 警告：對話中遭到攻擊，點擊 ✖ 立即反擊！", "", 1800);
    }
  }

  function executeNPCAction(npc, opt) {
    const Utils = global.Utils;
    if (!opt || opt.action === "close") {
      closeNPCDialog();
      return;
    }

    if (opt.action === "sell_all_loot" && typeof callbacks.onSellAllLoot === "function") {
      const gained = callbacks.onSellAllLoot(opt.bonusMult || 1.15);
      Utils.showTacticalAlert(gained > 0 ? `💰 黑市售出獲得 +${gained} CR` : "背包內沒有可出售的戰利品", "flank-bonus", 2000);
      closeNPCDialog();
      return;
    }

    if (opt.action === "buy_supply" && typeof callbacks.onSpendCR === "function") {
      if (callbacks.onSpendCR(opt.costCR)) {
        if (typeof callbacks.onLootPickup === "function") {
          callbacks.onLootPickup(opt.itemId, 3);
        }
        Utils.showTacticalAlert("🛒 黑市交易完成，物資已放入隨身背包", "flank-bonus", 2000);
      } else {
        Utils.showTacticalAlert("CR 戰術信用點不足", "", 1800);
      }
      return;
    }

    if (opt.action === "heal_wounded") {
      if (npc.completed) {
        Utils.showTacticalAlert("這名特勤已經接受過救治了", "", 1500);
        return;
      }
      if (typeof callbacks.onConsumeItem === "function" && callbacks.onConsumeItem(opt.costItem || "med_stim", 1)) {
        npc.completed = true;
        if (typeof callbacks.onLootPickup === "function") {
          callbacks.onLootPickup("tech_stone", 4);
        }
        spawnLootCrateNear(npc.lat, npc.lng, 12, 26, 5); // 標記附近隱藏金色珍品箱
        Utils.showTacticalAlert("💉 救援成功！獲得技術祕石 x1，雷達已標記隱藏金箱", "flank-bonus", 2800);
        closeNPCDialog();
      } else {
        Utils.showTacticalAlert("背包內沒有戰術急救針", "", 1800);
      }
      return;
    }

    if (opt.action === "start_armor_bounty") {
      state.bounty = {
        active: true,
        targetType: "vehicle",
        expiresAt: Date.now() + (opt.durationSec || 180) * 1000,
        rewardCR: opt.rewardCR || 2500,
        rewardMP: opt.rewardMP || 25
      };
      // 若場上尚無裝甲車，立即安全生成一台
      if (state.vehicles.filter((v) => v.hp > 0).length === 0) {
        spawnVehicleNear(npc.lat, npc.lng, 30, 65, "apc");
      }
      Utils.showTacticalAlert("🎯 懸賞接取成功：180 秒內擊毀巡邏裝甲車！", "flank-bonus", 2600);
      closeNPCDialog();
      return;
    }

    if (opt.action === "repair_gear" && typeof callbacks.onSpendCR === "function" && typeof callbacks.onRepairGear === "function") {
      if (callbacks.onSpendCR(opt.costCR || 600)) {
        callbacks.onRepairGear();
        Utils.showTacticalAlert("🔧 抗彈板與防爆盾已修復至 100% 耐久", "flank-bonus", 2000);
        closeNPCDialog();
      } else {
        Utils.showTacticalAlert("CR 戰術信用點不足", "", 1800);
      }
    }
  }

  // =========================================================================
  // 8. 目標擊殺結算（敵兵／裝甲車擊毀與懸賞結算）
  // =========================================================================
  function handleEntityKilled(kind, entity) {
    const Utils = global.Utils;
    let totalCR = entity.rewardCR || 0;
    let totalMP = entity.rewardMP || 0;

    if (kind === "vehicle" && state.bounty && state.bounty.active && Date.now() <= state.bounty.expiresAt) {
      state.bounty.active = false;
      totalCR += state.bounty.rewardCR;
      totalMP += state.bounty.rewardMP;
      if (Utils) {
        Utils.showTacticalAlert(`🏆 裝甲懸賞達成！+${totalCR} CR / +${totalMP} MP`, "flank-bonus", 3000);
      }
    }

    if (typeof callbacks.onGrantReward === "function" && (totalCR > 0 || totalMP > 0)) {
      callbacks.onGrantReward({ cr: totalCR, mp: totalMP, source: entity.name });
    }

    // 擊毀敵兵或裝甲車原地掉落一個戰利品箱
    if (entity.lat && entity.lng) {
      spawnLootCrateNear(entity.lat, entity.lng, 2, 5, kind === "vehicle" ? 4 : null);
    }
  }

  function updateDungeonHud() {
    const box = document.getElementById("dungeon-timer-box");
    const nameEl = document.getElementById("dungeon-zone-name");
    const cdEl = document.getElementById("dungeon-countdown");
    if (!box) return;

    box.classList.toggle("hidden", !state.active);
    if (nameEl) nameEl.textContent = state.zoneName;
    if (cdEl && global.Utils) {
      cdEl.textContent = global.Utils.formatTimeMMSS(state.timeLeftSec);
    }
  }

  function isStashLocked() {
    if (state.active) return true;
    const cooldownMs = ((global.STASH_CONFIG && global.STASH_CONFIG.combatLockCooldownSec) || 60) * 1000;
    return Date.now() - state.lastCombatEndAt < cooldownMs;
  }

  function getStashLockRemainingSec() {
    if (state.active) return Math.ceil(state.timeLeftSec);
    const cooldownMs = ((global.STASH_CONFIG && global.STASH_CONFIG.combatLockCooldownSec) || 60) * 1000;
    return Math.max(0, Math.ceil((cooldownMs - (Date.now() - state.lastCombatEndAt)) / 1000));
  }

  function getSceneEntities() {
    return {
      enemies: state.enemies,
      vehicles: state.vehicles,
      crates: state.crates,
      npcs: state.npcs,
      extractions: state.extractions
    };
  }

  // 掛載至全域 window.DungeonSystem 與 window.Dungeon
  const api = {
    EVENT_SCHEDULES,
    state,
    init,
    startExtractionRaid,
    endRaid,
    update,
    spawnNPCByRole,
    spawnEnemyNear,
    spawnVehicleNear,
    openNPCDialog,
    closeNPCDialog,
    markDialogUnderAttack,
    handleEntityKilled,
    isStashLocked,
    getStashLockRemainingSec,
    getSceneEntities
  };

  global.DungeonSystem = api;
  global.Dungeon = api;
})(window);
