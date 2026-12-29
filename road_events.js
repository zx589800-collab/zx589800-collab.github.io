// ==========================================================
// GLOBAL AR HUNT V12 - 街道隨機 NPC 委託、巡邏載具、寶箱、遭遇戰、單人喪屍圍城與任務追蹤模組 (road_events.js)
// 1. 自 dungeon.js 拆出所有街道隨機事件、巡邏載具、寶箱、NPC 對話、遭遇戰與單人喪屍圍城邏輯
// 2. 路邊隨機 NPC 與野外寶箱改以 { requireRoad: true } 嚴格鎖定都市鋪裝道路（排除海河／山區／軍事區，且不於剛登入時在玩家身旁盲刷）
// 3. 完整串接 V11.5 副本內累積收益記錄 (recordDungeonEarnedValue)，供死亡後看廣告領取 30% 遊戲幣收益計算
// 4. 全面移除 Emoji 改由 pixel_icons.js?v=12.0 繪製原創像素圖示，並維持載具室內同樓層傷害檢核
// ==========================================================
import { clamp, normDeg, diffDeg, lerpAngle, distMeters, bearingDeg, offsetLatLng, escHtml, addPlatformRankStats } from "./utils.js?v=12.0";
import { generateAppearanceFromSeed } from "./sprites.js?v=12.0";
import { isNearMilitaryZone, pickRoadsidePoint } from "./parks_data.js?v=12.0";
import { ENEMY_TIER_MULT, rollTierInRange, createMobFromArchetype } from "./mob_ai.js?v=12.0";
import { buildZombieWaveMobs } from "./zombie_mode.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import {
  JUNK_DROP_TABLE, FALLBACK_LOOT_TABLE, CAT_LABELS_ZH,
  EVENT_SCHEDULES, VEHICLE_TIER_RANGES, VEHICLE_PRESETS,
  isEventScheduleActive,
} from "./zombie_sites_data.js?v=12.0";

export const INTERACT_RANGE_NPC_M = 5;
export const INTERACT_RANGE_CRATE_M = 5;
export const INTERACT_RANGE_EXTRACT_M = 10;

export const SKIRMISH_DAILY_MAX = 3;
export const SKIRMISH_MAX_ROUNDS = 3;
export const SKIRMISH_DURATION_MS = 60 * 1000;
export const SKIRMISH_REWARD_COINS = 80;
export const ZOMBIE_DAILY_MAX = 3;
export const ZOMBIE_MAX_ROUNDS = 3;

const NPC_LIFETIME_MS = 15 * 60 * 1000;
const NPC_SPAWN_MIN_INTERVAL_MS = 4 * 60 * 1000;
const NPC_SPAWN_MAX_INTERVAL_MS = 6 * 60 * 1000;
const NPC_MAX_ACTIVE = 3;
const NPC_SPAWN_MIN_M = 25;
const NPC_SPAWN_MAX_M = 65;
const FIELD_CRATE_INTERVAL_MS = 6 * 60 * 1000;

let nextCrateEventMs = 0;
let nextNpcSpawnMs = 0;
let idSeq = 1;
const nextV9Id = (p) => `${p}_${Date.now().toString(36)}_${idSeq++}`;

let host = {
  getCtx: () => ({}),
  clampFloorToBounds: (f) => Math.max(1, Math.round(Number(f) || 1)),
  assignIndoorMobFloors: (mobs) => mobs,
  getExtractionCycleInfo: () => ({ difficulty: "normal", isHard: false, label: "普通 (T1~T4)", nextLabel: "困難 (T5~T7)", remainMs: 0, remainMin: 60, warnText: "" }),
  isInTestDungeon: (st) => Boolean(st?.inDungeon && st?.dungeon?.site?.isTest),
  recordDungeonEarnedValue: () => {},
};

export function initRoadEvents(bindings = {}) {
  host = { ...host, ...bindings };
}

function getCtx() {
  return host.getCtx?.() || {};
}

function nowMs() {
  const c = getCtx();
  return typeof c.now === "function" ? c.now() : Date.now();
}

export const v9Scene = {
  active: false, timeLeftSec: 300, spawnProtectionUntil: 0,
  bounty: null, activeNpc: null, activeContext: null,
  vehicles: [], npcs: [], crates: [], extractions: [],
  extractionRunId: "", extractionNextAmbushAt: 0, extractionNextCrateAt: 0,
  extractionLastAliveCount: 0, extractionZoneTier: 2,
  extractionLastDiff: "", extractionLastWarnMin: -1,
  roadMission: null,
  skirmish: null,
  zombieHorde: null,
  randomZombieNextWaveAt: 0,
};

export function getV9SceneEntities() { return v9Scene; }
export function isNpcSafeModeActive() { return Boolean(v9Scene.activeNpc || v9Scene.roadMission); }
export function isSkirmishActive() { return Boolean(v9Scene.skirmish); }
export function isZombieHordeActive() { return Boolean(v9Scene.zombieHorde); }
export function getActiveActivityBlockReason(st, now = nowMs()) {
  if (st?.inDungeon) return "目前已在副本作戰中，請先完成或撤離目前副本";
  if (v9Scene.roadMission) return "目前有進行中的道路委託，請先完成或放棄任務";
  if (v9Scene.bounty && now < (v9Scene.bounty.expiresAt || 0)) return "目前有進行中的載具懸賞，請先完成或結束懸賞";
  if (v9Scene.skirmish) return "請先完成或撤出目前的遭遇戰";
  if (v9Scene.zombieHorde) return "請先撤離目前的喪屍圍城";
  return "";
}
export function isAnyMissionOrDungeonActive(st, now = nowMs()) {
  return Boolean(getActiveActivityBlockReason(st, now));
}
export function hasActiveTestVehicle() { return v9Scene.vehicles.some((v) => v && v.isTestEntity && v.hp > 0); }
export function clearTestVehicles() { v9Scene.vehicles = v9Scene.vehicles.filter((v) => !v?.isTestEntity); }
export function getActiveExtractionPoint() {
  return (v9Scene.extractions && v9Scene.extractions.length > 0) ? v9Scene.extractions[0] : null;
}

export function ensureCraftBags(st) {
  if (!st) return;
  if (!st.craftParts || typeof st.craftParts !== "object") st.craftParts = {};
  if (!st.parts || typeof st.parts !== "object") st.parts = { t1: 0, t2: 0, t3: 0, t4: 0 };
  ["t1", "t2", "t3", "t4"].forEach((k) => { st.parts[k] = Math.max(0, Number(st.parts[k] || 0)); });
  if (!st.tierBlueprints || typeof st.tierBlueprints !== "object") st.tierBlueprints = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
  ["t1", "t2", "t3", "t4", "t5"].forEach((k) => { st.tierBlueprints[k] = Math.max(0, Number(st.tierBlueprints[k] || 0)); });
}

export function grantRandomCraftParts(st, count = 2, maxTier = 5, minTier = 1) {
  if (!st) return [];
  ensureCraftBags(st);
  const gained = [];
  for (let i = 0; i < count; i++) {
    const pt = (typeof window !== "undefined" && window.ItemDB?.rollCraftPart)
      ? window.ItemDB.rollCraftPart(maxTier, minTier)
      : { id: "p1_screw", icon: "px:part", tier: 1, name: { zh: "工業螺絲組" } };
    if (!pt) continue;
    const cap = (typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("craftPart", pt.id)) || 20;
    if ((st.craftParts[pt.id] || 0) < cap) {
      st.craftParts[pt.id] = (st.craftParts[pt.id] || 0) + 1;
      gained.push(`[T${pt.tier}]${pt.name?.zh || pt.id}`);
    }
  }
  return gained;
}

export function addLootBagItem(st, item) {
  if (!st || !item) return false;
  if (!Array.isArray(st.lootBag)) st.lootBag = [];
  const isRaidGear = item.kind === "raidWeapon" || item.kind === "raidMod";
  if (isRaidGear) {
    st.lootBag.push({ ...item, count: 1 });
    return true;
  }
  const maxStack = item.kind === "junk"
    ? 10
    : ((typeof window !== "undefined" && window.ItemDB?.getItemStackLimit?.("loot", item.id || item.tier)) || 3);
  const existing = st.lootBag.find((x) => x && x.id === item.id && x.kind !== "raidWeapon" && x.kind !== "raidMod" && (x.count || 1) < maxStack);
  if (existing) {
    existing.count = (existing.count || 1) + 1;
    return true;
  }
  st.lootBag.push({ ...item, count: 1 });
  return true;
}

function rollJunkLootItem() {
  const pick = JUNK_DROP_TABLE[Math.floor(Math.random() * JUNK_DROP_TABLE.length)] || JUNK_DROP_TABLE[0];
  return { ...pick, count: 1 };
}

function grantExtractionSupply(st, isHard = false) {
  if (!st || !window.ItemDB?.rollExtractionSupplyDrop) return null;
  const drop = window.ItemDB.rollExtractionSupplyDrop(isHard);
  if (!drop) return null;
  if (drop.kind === "inv") {
    st.inv = st.inv || {};
    const maxS = window.ItemDB.getItemStackLimit("inv", drop.id) || 15;
    st.inv[drop.id] = Math.min(maxS, Number(st.inv[drop.id] || 0) + drop.count);
  } else if (drop.kind === "ammo") {
    st.ammoReserve = st.ammoReserve || {};
    st.ammoReserve[drop.id] = Math.min(360, Number(st.ammoReserve[drop.id] || 0) + drop.count);
  }
  return drop.label;
}

function rollRaidGearItem(tier = 2, isHard = false) {
  const weapons = Array.isArray(window.WEAPONS_DATA) ? window.WEAPONS_DATA : [];
  const atts = Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : [];
  if (weapons.length === 0) return null;

  const targetTier = clamp(isHard ? Math.max(2, tier) : Math.min(3, tier), 1, 4);
  const wPool = weapons.filter((w) => Number(w.tier || 1) <= targetTier);
  const wPick = (wPool.length ? wPool : weapons)[Math.floor(Math.random() * (wPool.length ? wPool.length : weapons.length))];
  const wName = typeof wPick.name === "object" ? (wPick.name.zh || wPick.id) : String(wPick.name || wPick.id);
  const wCatLabel = CAT_LABELS_ZH[wPick.cat] || "槍械";

  if (atts.length > 0 && Math.random() < 0.72) {
    const aPool = atts.filter((a) => Number(a.tier || 1) <= targetTier);
    const aPick = (aPool.length ? aPool : atts)[Math.floor(Math.random() * (aPool.length ? aPool.length : atts.length))];
    const mName = typeof aPick.name === "object" ? (aPick.name.zh || aPick.id) : String(aPick.name || aPick.id);
    return {
      id: `rmod_${wPick.id}_${aPick.id}_${Date.now().toString(36)}`,
      kind: "raidMod", tier: Number(aPick.tier || 1), icon: "px:wrench",
      weaponId: String(wPick.id), weaponName: wName.split(" ")[0], weaponCatLabel: wCatLabel,
      modId: String(aPick.id), modName: mName, name: `${wName.split(" ")[0]}/${mName}`,
      weight: Number(aPick.weight || 0.28), sellCoins: Math.max(45, Math.round(Number(aPick.tier || 1) * 55)), count: 1,
    };
  }

  return {
    id: `rwp_${wPick.id}_${Date.now().toString(36)}`,
    kind: "raidWeapon", tier: Number(wPick.tier || 1), icon: "px:gun",
    weaponId: String(wPick.id), weaponName: wName.split(" ")[0], weaponCatLabel: wCatLabel,
    name: wName.split(" ")[0], weight: Number(wPick.weight || 2.8),
    sellCoins: Math.max(120, Math.round(Number(wPick.tier || 1) * 140)), count: 1,
  };
}

export function grantExtractionMobKillDrop(st, mob) {
  const ctx = getCtx();
  if (!st || !mob || host.isInTestDungeon(st)) return;
  const tier = clamp(Number(mob.tier || 1), 1, 7);
  const isHard = tier >= 5;
  const coinReward = Math.round(12 + Math.pow(tier, 1.45) * 9 + (mob.isBoss ? 65 : 0));
  const ptsReward = Math.max(1, Math.round(tier * 1.35));
  st.coins = (st.coins || 0) + coinReward;
  st.points = (st.points || 0) + ptsReward;
  addPlatformRankStats(st, ptsReward, 0);
  let lootVal = 0;

  const tags = [`+${coinReward}幣`, `+${ptsReward}分`];
  if (Math.random() < 0.38 + tier * 0.06) {
    const supLbl = grantExtractionSupply(st, isHard);
    if (supLbl) tags.push(supLbl);
  }
  if (Math.random() < 0.22 + tier * 0.07) {
    const maxPartT = clamp(Math.ceil(tier * 0.72), 1, 5);
    const minPartT = isHard ? Math.max(2, maxPartT - 2) : 1;
    const pts = grantRandomCraftParts(st, tier >= 6 ? 2 : 1, maxPartT, minPartT);
    if (pts.length) tags.push(pts[0]);
  }
  if (Math.random() < 0.42) {
    const junk = rollJunkLootItem();
    addLootBagItem(st, junk);
    lootVal += Number(junk.sellCoins || 0);
    tags.push(junk.name);
  }
  host.recordDungeonEarnedValue(st, coinReward, lootVal);
  ctx.captureAcLedger?.();
  ctx.showToast?.(`擊倒 [T${tier}]${mob.name}：${tags.join(" · ")}`, 2200);
}

function getRelativeDirMeta(targetBearing, playerHeading) {
  const rel = diffDeg(targetBearing, playerHeading || 0);
  if (Math.abs(rel) <= 22.5) return { arrow: "↑", label: "前方" };
  if (rel > 22.5 && rel <= 67.5) return { arrow: "↗", label: "右前" };
  if (rel > 67.5 && rel <= 112.5) return { arrow: "→", label: "右側" };
  if (rel > 112.5 && rel <= 157.5) return { arrow: "↘", label: "右後" };
  if (rel < -22.5 && rel >= -67.5) return { arrow: "↖", label: "左前" };
  if (rel < -67.5 && rel >= -112.5) return { arrow: "←", label: "左側" };
  if (rel < -112.5 && rel >= -157.5) return { arrow: "↙", label: "左後" };
  return { arrow: "↓", label: "後方" };
}

function getCardinalZh(deg) {
  const dirs = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
  return dirs[Math.round(normDeg(deg) / 45) % 8];
}

export function getActiveMissionTracker(playerState, now = nowMs()) {
  const ctx = getCtx();
  if (!playerState) return null;

  if (v9Scene.zombieHorde) {
    const zh = v9Scene.zombieHorde;
    const maxR = zh.maxRounds || ZOMBIE_MAX_ROUNDS;
    let nearestZ = null, nearestD = Infinity, aliveCnt = 0;
    for (const m of (playerState.dungeonEnemies || [])) {
      if (!m || !m.isZombieHordeMob || m.hp <= 0) continue;
      aliveCnt += 1;
      const d = distMeters(playerState.lat, playerState.lng, m.dispLat ?? m.lat, m.dispLng ?? m.lng);
      if (d < nearestD) { nearestD = d; nearestZ = m; }
    }
    const bear = nearestZ
      ? bearingDeg(playerState.lat, playerState.lng, nearestZ.dispLat ?? nearestZ.lat, nearestZ.dispLng ?? nearestZ.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);

    return {
      kind: "skirmish",
      icon: "px:zombie",
      badge: `喪屍圍城（單人·輕度感染）· 第 ${zh.wave}/${maxR} 輪`,
      title: `剩餘 ${aliveCnt} 隻喪屍 · 累計擊殺 ${zh.totalKills}`,
      stepHint: nearestZ
        ? `最近目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · ${nearestZ.name}`
        : (zh.wave >= maxR ? "正在結算清剿獎勵…" : `準備迎接第 ${zh.wave + 1}/${maxR} 輪屍潮…`),
      rewardText: `每輪過關：+${45 + zh.wave * 15}幣 / 零件 / 榮譽分（固定 ${maxR} 輪）`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs: 0,
      progressPct: clamp(Math.round(((zh.waveTotal - aliveCnt) / Math.max(1, zh.waveTotal)) * 100), 0, 100),
    };
  }

  if (v9Scene.skirmish) {
    const sk = v9Scene.skirmish;
    const maxR = sk.maxRounds || SKIRMISH_MAX_ROUNDS;
    const remainMs = Math.max(0, sk.expiresAt - now);
    let nearestMob = null, nearestD = Infinity;
    for (const m of (playerState.dungeonEnemies || [])) {
      if (!m || !m.isSkirmishMob || m.hp <= 0) continue;
      const d = distMeters(playerState.lat, playerState.lng, m.dispLat ?? m.lat, m.dispLng ?? m.lng);
      if (d < nearestD) { nearestD = d; nearestMob = m; }
    }
    const bear = nearestMob
      ? bearingDeg(playerState.lat, playerState.lng, nearestMob.dispLat ?? nearestMob.lat, nearestMob.dispLng ?? nearestMob.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);

    return {
      kind: "skirmish",
      icon: "px:bolt",
      badge: `遭遇戰 · 第 ${sk.round}/${maxR} 輪 · 剩 ${ctx.fmtMMSS?.(remainMs) || ""}`,
      title: `本輪清剿 (${sk.done}/${sk.goal}) · 累計 ${sk.totalKills || 0} 殺`,
      stepHint: nearestMob
        ? `目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · [T${nearestMob.tier || 1}] ${nearestMob.name}`
        : "正在確認剩餘目標…",
      rewardText: `通關 ${maxR} 輪：+${sk.rewardCoins}幣 / 補給x1 / 材料x2（每輪 60s）`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs,
      progressPct: clamp(Math.round((sk.done / Math.max(1, sk.goal)) * 100), 0, 100),
    };
  }

  if (v9Scene.roadMission) {
    const rm = v9Scene.roadMission;
    const target = rm.taskType === "collect"
      ? (v9Scene.crates || []).find((c) => c && !c.opened && c.isRoadQuestItem) || null
      : (playerState.dungeonEnemies || []).find((m) => m && m.isRoadQuestMob && m.hp > 0) || null;

    const tLat = target ? (target.dispLat ?? target.lat) : null;
    const tLng = target ? (target.dispLng ?? target.lng) : null;
    const distM = tLat != null ? Math.round(distMeters(playerState.lat, playerState.lng, tLat, tLng)) : 0;
    const bear = tLat != null ? bearingDeg(playerState.lat, playerState.lng, tLat, tLng) : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);
    const isCollect = rm.taskType === "collect";

    const stepHint = target
      ? (isCollect
        ? (distM <= INTERACT_RANGE_CRATE_M
          ? "已抵達物資箱旁！請點擊下方「回收任務物資箱」"
          : `往 ${rel.arrow} ${rel.label}（${cardZh}）走 ${distM}m 回收金標物資箱`)
        : `往 ${rel.arrow} ${rel.label}（${cardZh}）${distM}m 擊倒「任務·道路游擊兵」`)
      : "正在產生下一個任務目標…";

    return {
      kind: "road",
      icon: "px:npc",
      badge: rm.isTest ? "[測試] 測試道路委託（無獎勵・結束還原）" : "道路委託（PvP 免傷）",
      title: isCollect ? `回收任務物資箱 (${rm.done}/${rm.goal})` : `清剿道路游擊兵 (${rm.done}/${rm.goal})`,
      stepHint,
      rewardText: rm.isTest ? "測試演練模式：結束自動回復狀態" : `報酬：+${rm.rewardCoins}幣 / 零件x2`,
      distM,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs: 0,
      progressPct: clamp(Math.round((rm.done / Math.max(1, rm.goal)) * 100), 0, 100),
    };
  }

  if (v9Scene.bounty && now < v9Scene.bounty.expiresAt) {
    const b = v9Scene.bounty;
    let nearestVeh = null, nearestD = Infinity;
    for (const v of (v9Scene.vehicles || [])) {
      if (!v || v.hp <= 0) continue;
      const d = distMeters(playerState.lat, playerState.lng, v.dispLat ?? v.lat, v.dispLng ?? v.lng);
      if (d < nearestD) { nearestD = d; nearestVeh = v; }
    }
    const bear = nearestVeh
      ? bearingDeg(playerState.lat, playerState.lng, nearestVeh.dispLat ?? nearestVeh.lat, nearestVeh.dispLng ?? nearestVeh.lng)
      : (playerState.heading || 0);
    const rel = getRelativeDirMeta(bear, playerState.heading || 0);
    const cardZh = getCardinalZh(bear);
    const remainMs = Math.max(0, b.expiresAt - now);

    return {
      kind: "bounty",
      icon: "px:optic",
      badge: `緊急懸賞 · 剩 ${ctx.fmtMMSS?.(remainMs) || ""}`,
      title: "擊毀敵方巡邏載具",
      stepHint: nearestVeh
        ? `目標在 ${rel.arrow} ${rel.label}（${cardZh}）${Math.round(nearestD)}m · HP ${Math.round(nearestVeh.hp)}`
        : "請警戒周圍尋找敵方巡邏載具",
      rewardText: `報酬：+${b.rewardCoins}幣`,
      distM: Number.isFinite(nearestD) ? Math.round(nearestD) : 0,
      arrow: rel.arrow,
      dirLabel: `${rel.label}·${cardZh}`,
      remainMs,
      progressPct: clamp(Math.round((remainMs / 180000) * 100), 0, 100),
    };
  }

  return null;
}

export function abandonActiveMission(playerState) {
  const ctx = getCtx();
  if (v9Scene.zombieHorde) {
    const zh = v9Scene.zombieHorde;
    const note = zh.countDeducted
      ? "已撤離喪屍圍城（已保留已完成輪數獎勵，附 5 秒保護）"
      : "已撤離喪屍圍城（未扣今日次數，附 5 秒保護）";
    endZombieHordeRun(playerState, note);
    return true;
  }
  if (v9Scene.skirmish) {
    endSkirmishRun(playerState, false, "已撤出遭遇戰（未扣除今日次數，附 5 秒保護）");
    return true;
  }
  if (v9Scene.roadMission) {
    const rm = v9Scene.roadMission;
    const wasTest = Boolean(rm.isTest);
    const npcId = rm.npcId;
    v9Scene.crates = (v9Scene.crates || []).filter((c) => !c?.isRoadQuestItem);
    if (Array.isArray(playerState?.dungeonEnemies)) {
      playerState.dungeonEnemies = playerState.dungeonEnemies.filter((m) => !m?.isRoadQuestMob);
    }
    if (wasTest && npcId) {
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId && !n.isTestEntity);
    }
    v9Scene.roadMission = null;
    if (wasTest) {
      ctx.onTestRoadFinished?.(false);
    } else {
      if (playerState) playerState.forcedShieldUntil = Math.max(playerState.forcedShieldUntil || 0, nowMs() + 5000);
      ctx.showToast?.("已放棄道路委託任務（強制開啟 5 秒自動保護）", 2000);
    }
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return true;
  }
  if (v9Scene.bounty) {
    v9Scene.bounty = null;
    ctx.showToast?.("已放棄巡邏載具緊急懸賞", 1800);
    ctx.updateHudDom?.();
    ctx.syncSelf?.(true);
    return true;
  }
  return false;
}

function grantSkirmishSimpleSupply(st) {
  if (!st) return "";
  const roll = Math.random();
  st.inv = st.inv || {};
  st.ammoReserve = st.ammoReserve || {};
  if (roll < 0.30) {
    const maxS = window.ItemDB?.getItemStackLimit?.("inv", "med") || 15;
    st.inv.med = Math.min(maxS, Number(st.inv.med || 0) + 1);
    return "恢復針劑x1";
  }
  if (roll < 0.60) {
    const maxS = window.ItemDB?.getItemStackLimit?.("inv", "plate") || 15;
    st.inv.plate = Math.min(maxS, Number(st.inv.plate || 0) + 1);
    return "抗彈板x1";
  }
  if (roll < 0.78) {
    const maxS = window.ItemDB?.getItemStackLimit?.("inv", "gasFilter") || 15;
    st.inv.gasFilter = Math.min(maxS, Number(st.inv.gasFilter || 0) + 1);
    return "濾毒罐x1";
  }
  const ammoId = Math.random() < 0.5 ? "556" : "9mm";
  st.ammoReserve[ammoId] = Math.min(360, Number(st.ammoReserve[ammoId] || 0) + 20);
  return ammoId === "556" ? "5.56彈藥x20" : "9mm彈藥x20";
}

// ── 喪屍圍城（快速戰鬥：單人進場、每日上限 3 次、單場固定 3 輪、輕度感染區） ──
export function startZombieHordeRun(playerState) {
  const ctx = getCtx();
  const st = playerState || ctx.getState?.();
  const now = nowMs();
  if (!st) return { ok: false, error: "玩家狀態尚未就緒" };
  if (st.inDungeon || st.customRoomId) return { ok: false, error: "副本／突圍／對戰房進行中無法開啟喪屍圍城" };
  if (v9Scene.zombieHorde) return { ok: false, error: "目前已在喪屍圍城中" };
  if (v9Scene.skirmish) return { ok: false, error: "請先完成或撤出目前的遭遇戰" };
  if (v9Scene.roadMission) return { ok: false, error: "請先完成或放棄目前的道路委託" };
  if (st.manualRevivePending || now < (st.deadUntil || 0)) return { ok: false, error: "重生倒數中無法開啟喪屍圍城" };
  if (now < (st.shieldLockUntil || 0)) return { ok: false, error: `戰鬥冷卻中，請於 ${ctx.fmtMMSS?.(st.shieldLockUntil - now) || ""} 後再試` };

  const used = Number(st.daily?.zombieCount || 0);
  if (!st.devTestMode && used >= ZOMBIE_DAILY_MAX) {
    return { ok: false, error: `今日喪屍圍城已達上限 (${ZOMBIE_DAILY_MAX}/${ZOMBIE_DAILY_MAX})，明日 00:00 重置` };
  }

  if (!Array.isArray(st.dungeonEnemies)) st.dungeonEnemies = [];
  st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isZombieHordeMob);

  const floor = st.aiMode === "indoor"
    ? host.clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const mobs = host.assignIndoorMobFloors(buildZombieWaveMobs(1, st.lat, st.lng, floor, now), st);
  st.dungeonEnemies.push(...mobs);

  v9Scene.zombieHorde = {
    id: nextV9Id("zombie"),
    startedAt: now,
    wave: 1,
    maxRounds: ZOMBIE_MAX_ROUNDS,
    waveTotal: mobs.length,
    totalKills: 0,
    nextWaveAt: 0,
    countDeducted: false,
    forceSolo: true,
    infectionSeverity: "light",
  };
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`喪屍圍城（單人·輕度感染·固定 ${ZOMBIE_MAX_ROUNDS} 輪）開始！第 1/${ZOMBIE_MAX_ROUNDS} 輪 ${mobs.length} 隻喪屍來襲`, 2800);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  return { ok: true };
}

export function endZombieHordeRun(playerState, customMsg = "") {
  const ctx = getCtx();
  const st = playerState || ctx.getState?.();
  const zh = v9Scene.zombieHorde;
  if (!zh) return;

  v9Scene.zombieHorde = null;
  if (st && Array.isArray(st.dungeonEnemies)) {
    st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isZombieHordeMob);
  }
  if (!st) return;

  if (st.hp > 0 && !st.manualRevivePending) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
  }
  ctx.showToast?.(customMsg || `喪屍圍城結束！完成 ${Math.min(zh.wave, zh.maxRounds || ZOMBIE_MAX_ROUNDS)}/${zh.maxRounds || ZOMBIE_MAX_ROUNDS} 輪、擊殺 ${zh.totalKills} 隻喪屍`, 3200);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

export function stepZombieHordeMode(state, now) {
  const ctx = getCtx();
  const zh = v9Scene.zombieHorde;
  if (!zh || !state) return;
  const maxR = zh.maxRounds || ZOMBIE_MAX_ROUNDS;

  if (state.hp <= 0 || state.manualRevivePending || now < (state.deadUntil || 0)) {
    endZombieHordeRun(state, "喪屍圍城挑戰失敗");
    return;
  }

  let aliveCnt = 0;
  let killedNow = 0;
  if (Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies = state.dungeonEnemies.filter((m) => {
      if (m && m.isZombieHordeMob) {
        if (m.hp <= 0) {
          zh.totalKills += 1;
          killedNow += 1;
          if (!state.devTestMode) {
            state.kills += 1;
            addPlatformRankStats(state, 0, 1);
          }
          return false;
        }
        aliveCnt += 1;
      }
      return true;
    });
  }
  if (killedNow > 0) ctx.onMissionProgress?.("kill_zombie", killedNow);

  if (aliveCnt === 0) {
    if (!zh.nextWaveAt) {
      if (!zh.countDeducted) {
        zh.countDeducted = true;
        if (!state.devTestMode) {
          if (!state.daily || typeof state.daily !== "object") state.daily = {};
          state.daily.zombieCount = Number(state.daily.zombieCount || 0) + 1;
        }
      }
      const waveCoins = 45 + zh.wave * 15;
      const wavePts = 6 + zh.wave * 3;
      if (!state.devTestMode) {
        state.coins = (state.coins || 0) + waveCoins;
        state.points = (state.points || 0) + wavePts;
        addPlatformRankStats(state, wavePts, 0);
      }
      const sup = grantSkirmishSimpleSupply(state);
      const parts = grantRandomCraftParts(state, zh.wave >= maxR ? 2 : 1, clamp(Math.ceil(zh.wave / 2) + 1, 1, 5), 1);
      ctx.captureAcLedger?.();
      const tags = [`+${waveCoins}幣`, `+${wavePts}分`, sup, ...parts].filter(Boolean);
      ctx.playTone?.("loot");

      if (zh.wave >= maxR) {
        ctx.renderSupplyStrip?.();
        endZombieHordeRun(state, `喪屍圍城 ${maxR}/${maxR} 輪全數清剿！${tags.join(" · ")}（附 5 秒保護）`);
        return;
      }

      ctx.showToast?.(`守住第 ${zh.wave}/${maxR} 輪屍潮！${tags.join(" · ")}（3 秒後下一輪）`, 3000);
      zh.nextWaveAt = now + 3000;
      ctx.renderSupplyStrip?.();
      ctx.updateHudDom?.();
      ctx.syncSelf?.(true);
    } else if (now >= zh.nextWaveAt) {
      zh.wave += 1;
      zh.nextWaveAt = 0;
      const floor = state.aiMode === "indoor"
        ? host.clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0)
        : 1;
      const nextMobs = host.assignIndoorMobFloors(buildZombieWaveMobs(zh.wave, state.lat, state.lng, floor, now), state);
      zh.waveTotal = nextMobs.length;
      state.dungeonEnemies.push(...nextMobs);
      ctx.playTone?.("npc");
      ctx.showToast?.(`第 ${zh.wave}/${maxR} 輪屍潮來襲！${zh.wave >= maxR ? "最終輪：重裝暴君登場" : `共 ${nextMobs.length} 隻喪屍`}`, 2600);
      ctx.updateHudDom?.();
    }
  }
}

function spawnSkirmishRoundMobs(st, round, now) {
  const pool = round >= 3
    ? ["grunt", "rusher", "flanker", "drone", "wardog"]
    : (round === 2 ? ["grunt", "rusher", "drone", "wardog", "flanker"] : ["grunt", "rusher", "drone", "wardog"]);
  const tierRange = round >= 3 ? [2, 3] : (round === 2 ? [1, 3] : [1, 2]);
  const goal = round >= 3 ? 5 : 4;
  const baseHeading = Number(st.heading || 0);
  const floor = st.aiMode === "indoor"
    ? host.clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const spawned = [];

  for (let i = 0; i < goal; i++) {
    const kind = pool[Math.floor(Math.random() * pool.length)];
    const mob = createMobFromArchetype(kind, st.lat, st.lng, tierRange, 0.92 + (round - 1) * 0.08, floor, now, 500 + round * 20 + i);
    const bear = normDeg(baseHeading + (i - (goal - 1) * 0.5) * 40 + (Math.random() * 18 - 9));
    const dist = 14 + Math.random() * 12;
    const pos = offsetLatLng(st.lat, st.lng, dist, bear);
    mob.lat = pos.lat; mob.lng = pos.lng; mob.dispLat = pos.lat; mob.dispLng = pos.lng;
    mob.dmg = clamp(Math.round((mob.dmg || 12) * (0.42 + (round - 1) * 0.06)), 7, 15);
    mob.attackMs = Math.max(1650, Math.round((mob.attackMs || 1500) * 1.15));
    mob.nextAttackAt = now + 1700 + i * 520 + Math.round(Math.random() * 320);
    mob.isSkirmishMob = true;
    spawned.push(mob);
  }
  host.assignIndoorMobFloors(spawned, st);
  return { spawned, goal };
}

export function startSkirmishRun(playerState) {
  const ctx = getCtx();
  const st = playerState || ctx.getState?.();
  const now = nowMs();
  if (!st) return { ok: false, error: "玩家狀態尚未就緒" };
  if (st.inDungeon || st.customRoomId) return { ok: false, error: "副本／突圍／對戰房進行中無法開啟遭遇戰" };
  if (v9Scene.skirmish) return { ok: false, error: "目前已在遭遇戰中" };
  if (v9Scene.zombieHorde) return { ok: false, error: "請先撤離目前的喪屍圍城" };
  if (v9Scene.roadMission) return { ok: false, error: "請先完成或放棄目前的道路委託" };
  if (st.manualRevivePending || now < (st.deadUntil || 0)) return { ok: false, error: "重生倒數中無法開啟遭遇戰" };
  if (now < (st.shieldLockUntil || 0)) return { ok: false, error: `戰鬥冷卻中，請於 ${ctx.fmtMMSS?.(st.shieldLockUntil - now) || ""} 後再試` };

  const used = Number(st.daily?.skirmishCount || 0);
  if (!st.devTestMode && used >= SKIRMISH_DAILY_MAX) {
    return { ok: false, error: `今日遭遇戰已達上限 (${SKIRMISH_DAILY_MAX}/${SKIRMISH_DAILY_MAX})，明日 00:00 重置` };
  }

  if (!Array.isArray(st.dungeonEnemies)) st.dungeonEnemies = [];
  st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isSkirmishMob);

  const { spawned, goal } = spawnSkirmishRoundMobs(st, 1, now);
  st.dungeonEnemies.push(...spawned);

  v9Scene.skirmish = {
    id: nextV9Id("skirmish"),
    startedAt: now,
    expiresAt: now + SKIRMISH_DURATION_MS,
    round: 1,
    maxRounds: SKIRMISH_MAX_ROUNDS,
    goal,
    done: 0,
    totalKills: 0,
    rewardCoins: SKIRMISH_REWARD_COINS,
    forceSolo: true,
  };
  v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`遭遇戰（單人 · 固定 ${SKIRMISH_MAX_ROUNDS} 輪）開始！第 1/${SKIRMISH_MAX_ROUNDS} 輪 ${goal} 名敵軍（每輪 60 秒）`, 2800);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
  return { ok: true };
}

export function endSkirmishRun(playerState, cleared = false, customMsg = "") {
  const ctx = getCtx();
  const st = playerState || ctx.getState?.();
  const sk = v9Scene.skirmish;
  if (!sk) return;

  v9Scene.skirmish = null;
  if (st && Array.isArray(st.dungeonEnemies)) {
    st.dungeonEnemies = st.dungeonEnemies.filter((m) => !m?.isSkirmishMob);
  }
  if (!st) return;

  if (st.hp > 0 && !st.manualRevivePending) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
  }

  if (cleared) {
    if (!st.devTestMode) {
      if (!st.daily || typeof st.daily !== "object") st.daily = {};
      st.daily.skirmishCount = Number(st.daily.skirmishCount || 0) + 1;
    }
    ensureCraftBags(st);
    const rewardCoins = sk.rewardCoins || SKIRMISH_REWARD_COINS;
    st.coins = (st.coins || 0) + rewardCoins;
    const supTag = grantSkirmishSimpleSupply(st);
    const parts = grantRandomCraftParts(st, 2, 2, 1);
    ctx.captureAcLedger?.();
    const tags = [`+${rewardCoins} 幣`, supTag, ...parts].filter(Boolean);
    ctx.playTone?.("loot");
    ctx.showToast?.(`遭遇戰 ${sk.maxRounds || SKIRMISH_MAX_ROUNDS}/${sk.maxRounds || SKIRMISH_MAX_ROUNDS} 輪清剿完成！${tags.join(" · ")}（附 5 秒保護）`, 3400);
  } else {
    ctx.showToast?.(customMsg || "遭遇戰結束（未扣除今日次數）", 2600);
  }
  ctx.renderSupplyStrip?.();
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

export function stepSkirmishMode(state, now) {
  const ctx = getCtx();
  const sk = v9Scene.skirmish;
  if (!sk || !state) return;
  const maxR = sk.maxRounds || SKIRMISH_MAX_ROUNDS;

  if (state.hp <= 0 || state.manualRevivePending || now < (state.deadUntil || 0)) {
    endSkirmishRun(state, false, "遭遇戰挑戰失敗");
    return;
  }

  if (Array.isArray(state.dungeonEnemies)) {
    let killedNow = 0;
    state.dungeonEnemies = state.dungeonEnemies.filter((m) => {
      if (m && m.isSkirmishMob && m.hp <= 0) { killedNow += 1; return false; }
      return true;
    });
    if (killedNow > 0) {
      ctx.onMissionProgress?.("kill_mob", killedNow);
      sk.done = Math.min(sk.goal, sk.done + killedNow);
      sk.totalKills = (sk.totalKills || 0) + killedNow;
      if (sk.done >= sk.goal) {
        if (sk.round < maxR) {
          sk.round += 1;
          sk.done = 0;
          sk.expiresAt = now + SKIRMISH_DURATION_MS;
          const { spawned, goal } = spawnSkirmishRoundMobs(state, sk.round, now);
          sk.goal = goal;
          state.dungeonEnemies.push(...spawned);
          ctx.playTone?.("npc");
          ctx.showToast?.(`第 ${sk.round - 1}/${maxR} 輪肅清！第 ${sk.round}/${maxR} 輪 ${goal} 名敵軍來襲（已重置 60 秒）`, 2600);
          ctx.updateHudDom?.();
          return;
        }
        endSkirmishRun(state, true);
        return;
      }
      ctx.showToast?.(`遭遇戰 第 ${sk.round}/${maxR} 輪 (${sk.done}/${sk.goal})`, 1400);
      ctx.updateHudDom?.();
    }
  }

  if (now >= sk.expiresAt) {
    endSkirmishRun(state, false, `遭遇戰第 ${sk.round}/${maxR} 輪逾時撤離（未扣除今日次數，附 5 秒保護）`);
  }
}

export function spawnArmoredVehicle(kind = "humvee", playerLat, playerLng, playerHeading = 0, distM = 28, extra = {}) {
  const ctx = getCtx();
  const now = nowMs();
  const validKinds = new Set(["humvee", "pickup", "ugv", "apc", "ifv", "heli", "tank"]);
  const vKey = validKinds.has(kind) ? kind : "humvee";
  const vSpec = VEHICLE_TIER_RANGES[vKey] || VEHICLE_TIER_RANGES.humvee;
  const tier = extra.forcedTier != null ? clamp(extra.forcedTier, 1, 7) : rollTierInRange(vSpec.minTier, vSpec.maxTier, 0.55);
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[3];
  const refTm = ENEMY_TIER_MULT[vSpec.refTier] || ENEMY_TIER_MULT[3];
  const vehTeamMult = 1 + Math.max(0, Math.floor(Number(extra.teamCount || 1)) - 1) * 0.35;
  const hpScale = (tm.hp / refTm.hp) * vehTeamMult;
  const armScale = (tm.armor / refTm.armor) * vehTeamMult;
  const dmgScale = tm.dmg / refTm.dmg;

  const cfg = VEHICLE_PRESETS[vKey] || VEHICLE_PRESETS.humvee;
  const st = ctx.getState?.();
  const pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  const vehFloor = st?.aiMode === "indoor"
    ? host.clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
    : 1;
  const veh = {
    id: nextV9Id(vKey), kind: vKey,
    isTank: vKey === "tank", isHumvee: vKey === "humvee" || vKey === "pickup",
    isPickup: vKey === "pickup", isIfv: vKey === "ifv", isUgv: vKey === "ugv",
    isHeli: vKey === "heli", isFlying: Boolean(cfg.isFlying), isLow: Boolean(cfg.isLow),
    altitudeM: cfg.altitudeM || 0, rapidFire: Boolean(cfg.rapidFire),
    canDeployTroops: Boolean(cfg.canDeployTroops), deployedTroops: false,
    tier, name: cfg.name, icon: cfg.icon,
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, anchorLat: playerLat, anchorLng: playerLng,
    floor: vehFloor,
    heading: normDeg(playerHeading + 90), turretHeading: normDeg(playerHeading + 180),
    orbitDir: Math.random() < 0.5 ? 1 : -1, speedMps: cfg.speedMps,
    aiPhase: "advance", aiPhaseUntil: now + 4500,
    hp: Math.round(cfg.hp * hpScale), maxHp: Math.round(cfg.hp * hpScale),
    armor: Math.round(cfg.armor * armScale), maxArmor: Math.round(cfg.armor * armScale),
    dmg: Math.round(cfg.dmg * dmgScale), range: cfg.range, attackMs: cfg.attackMs,
    nextAttackAt: now + (cfg.rapidFire ? 1600 : 3000), chargeEndAt: 0, recoilUntil: 0,
    rewardCoins: Math.round(cfg.coins * (tm.hp / refTm.hp)),
    rewardPts: extra.isNpcBounty ? 0 : Math.max(5, Math.round(cfg.pts * dmgScale)),
    ...extra,
  };
  v9Scene.vehicles.push(veh); v9Scene.active = true;
  ctx.showToast?.(`[警告] [T${veh.tier}] ${veh.name} 已出現在前方 ${Math.round(distM)}m${veh.isHeli ? " 高空" : ""}`, 2600);
  return veh;
}

export function spawnLootCrate(lat, lng, tier = 2, label = "", extra = {}) {
  const ctx = getCtx();
  const st = ctx.getState?.();
  if ((extra.isTestDrop || host.isInTestDungeon(st)) && !extra.isRoadQuestItem) return null;
  const t = clamp(Math.round(tier), 1, 5);
  const crate = { id: nextV9Id("crate"), lat, lng, tier: t, label: label || `T${t} 戰利品箱`, opened: false, ...extra };
  v9Scene.crates.push(crate);
  return crate;
}

function rollLootForCrate(tier) {
  if (typeof window !== "undefined" && window.ItemDB?.getLootByTier) {
    const pool = window.ItemDB.getLootByTier(tier);
    if (Array.isArray(pool) && pool.length > 0) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      return {
        id: picked.id, tier: picked.tier, icon: picked.icon || "px:box",
        name: picked.name?.zh || picked.id,
        sellCoins: Math.max(20, Math.round((picked.sellCR || 200) / 30)),
        weight: picked.weight || 0.3, count: 1,
      };
    }
  }
  return { ...(FALLBACK_LOOT_TABLE.find((it) => it.tier === tier) || FALLBACK_LOOT_TABLE[0]), count: 1 };
}

export function openLootCrate(crate) {
  const ctx = getCtx();
  if (!crate || crate.opened) return null;
  const st = ctx.getState?.();
  if (!st) return null;
  if (st.customRoomId) { ctx.showToast?.("[鎖定] 自訂對戰房進行中禁止開啟大世界寶箱", 1600); return null; }
  crate.opened = true;

  if (crate.isRoadQuestItem && v9Scene.roadMission) {
    v9Scene.roadMission.done += 1;
    ctx.playTone?.("loot");
    ctx.showToast?.(
      v9Scene.roadMission.isTest
        ? `[測試] 已回收委託物資 (${v9Scene.roadMission.done}/${v9Scene.roadMission.goal})`
        : `已回收道路委託物資 (${v9Scene.roadMission.done}/${v9Scene.roadMission.goal})`,
      2200
    );
    checkRoadMissionComplete(st);
    return null;
  }

  if (crate.isTestDrop || host.isInTestDungeon(st)) {
    ctx.playTone?.("loot"); ctx.showToast?.("[測試] 測試模式不發放實際獎勵", 1800); return null;
  }
  ensureCraftBags(st);

  const tier = clamp(Math.round(crate.tier || 1), 1, 5);
  const loot = rollLootForCrate(tier);
  addLootBagItem(st, loot);
  const bonusCoins = crate.isNestLoot ? 180 : Math.round(15 * tier);
  st.coins = (st.coins || 0) + bonusCoins;
  let earnedLootVal = Number(loot.sellCoins || 25);

  const extraPartBonus = Math.random() < Number(st.medalPerks?.extraPartChance || 0) ? 1 : 0;
  const gainedParts = grantRandomCraftParts(st, (tier >= 4 ? 3 : 2) + extraPartBonus, tier, tier >= 4 ? tier - 1 : 1);
  const tags = [...gainedParts];

  if (Math.random() < 0.55) {
    const junk = rollJunkLootItem();
    addLootBagItem(st, junk);
    earnedLootVal += Number(junk.sellCoins || 0);
    tags.push(junk.name);
  }

  if (crate.isNestLoot || crate.isExtractionDrop || (st.inDungeon && st.dungeon?.modeId === "extraction")) {
    const cyc = host.getExtractionCycleInfo(nowMs(), st.dungeon?.site?.id);
    const isHardRoll = crate.isNestLoot || cyc.isHard;
    const supLbl = grantExtractionSupply(st, isHardRoll);
    if (supLbl) tags.push(supLbl);
    if (Math.random() < (isHardRoll ? 0.55 : 0.32)) {
      const gear = rollRaidGearItem(tier, isHardRoll);
      if (gear) {
        addLootBagItem(st, gear);
        earnedLootVal += Number(gear.sellCoins || 0);
        tags.push(gear.kind === "raidMod" ? `${gear.weaponName}/${gear.modName}` : gear.weaponName);
      }
    }
  }

  if (tier === 2 && Math.random() < 0.30) { st.tierBlueprints.t1 += 1; tags.push("T1藍圖x1"); }
  else if (tier === 3 && Math.random() < 0.40) { st.tierBlueprints.t2 += 1; tags.push("T2藍圖x1"); }
  else if (tier === 4) {
    st.tierBlueprints.t3 += 1; tags.push("T3藍圖x1");
    if (Math.random() < 0.55) { st.techStones = (st.techStones || 0) + 1; tags.push("祕石x1"); }
  } else if (tier === 5) {
    if (Math.random() < 0.25) { st.tierBlueprints.t5 += 1; tags.push("T5珍品藍圖x1"); }
    else { st.tierBlueprints.t4 += 1; tags.push("T4藍圖x1"); }
    const stones = Math.random() < 0.40 ? 2 : 1;
    st.techStones = (st.techStones || 0) + stones; tags.push(`祕石x${stones}`);
  }

  host.recordDungeonEarnedValue(st, bonusCoins, earnedLootVal);
  ctx.playTone?.("loot");
  ctx.showToast?.(
    crate.isNestLoot
      ? `搶得母巢戰利品箱！獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.slice(0, 4).join(" ")}`
      : `獲得 T${loot.tier}【${loot.name}】＋${bonusCoins}幣 ${tags.slice(0, 4).join(" ")}`,
    3200
  );
  ctx.captureAcLedger?.();
  ctx.onLootPickup?.(loot, crate); ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  return loot;
}

export function damageArmoredVehicle(vehicle, rawDmg, isExplosive = false, now = nowMs(), opts = {}) {
  const ctx = getCtx();
  if (!vehicle || vehicle.hp <= 0 || vehicle.crashing || vehicle.wrecked) return { hit: false, destroyed: false };
  const st = ctx.getState?.();
  const medalMobMult = 1 + Math.max(0, Number(st?.medalPerks?.mobDmgBonus || 0));
  const dmg = Math.max(1, Math.round(rawDmg * medalMobMult));
  let effDmg = dmg, armored = false;

  if ((vehicle.armor || 0) > 0 && !opts.ignoreFrontArmor) {
    armored = true;
    const armorMult = (vehicle.isHumvee || vehicle.isPickup) ? 0.85 : (vehicle.isHeli ? 0.72 : 0.45);
    const armorHit = isExplosive ? Math.round(dmg * 1.8) : Math.max(4, Math.round(dmg * armorMult));
    vehicle.armor = Math.max(0, vehicle.armor - armorHit);
    effDmg = isExplosive ? Math.round(dmg * 0.9) : Math.max(2, Math.round(dmg * (vehicle.isHumvee || vehicle.isPickup ? 0.65 : 0.25)));
    if (!isExplosive) ctx.playTone?.("ricochet");
  } else if (opts.ignoreFrontArmor && (vehicle.armor || 0) > 0) {
    // 標槍／NLAW 攻頂穿透：直接擊破頂部薄裝甲並造成全額傷害
    vehicle.armor = Math.max(0, vehicle.armor - Math.round(dmg * 1.6));
  }
  vehicle.hp = Math.max(0, vehicle.hp - effDmg);

  if (vehicle.canDeployTroops && !vehicle.deployedTroops && vehicle.hp > 0 && vehicle.hp <= vehicle.maxHp * 0.5) {
    vehicle.deployedTroops = true;
    if (st && Array.isArray(st.dungeonEnemies)) {
      const activeFloor = st.aiMode === "indoor"
        ? host.clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
        : 1;
      ["rusher", "grunt"].forEach((k, i) => {
        const mob = createMobFromArchetype(k, vehicle.lat, vehicle.lng, [Math.max(1, (vehicle.tier || 2) - 1), vehicle.tier || 3], 1.0, activeFloor, now, 300 + i);
        mob.isExtractionMob = Boolean(vehicle.isExtractionPatrol);
        st.dungeonEnemies.push(mob);
      });
      ctx.showToast?.("武裝皮卡受損！車上放出 2 名增援突擊兵", 2400);
    }
  }

  if (vehicle.hp <= 0) {
    const isTestRun = Boolean(vehicle.isTestEntity || host.isInTestDungeon(st));
    const isHeli = Boolean(vehicle.isHeli || vehicle.kind === "heli");

    // V12-B：直升機歸零進入 2.5 秒尾槳失效旋轉墜毀動畫；地面載具留存 8 秒燃燒殘骸
    if (isHeli) {
      vehicle.crashing = true;
      vehicle.crashStartMs = now;
      vehicle.crashDurMs = 2500;
      vehicle.crashStartAltM = Number(vehicle.altitudeM) || 16;
      vehicle.crashAltM = vehicle.crashStartAltM;
      vehicle.crashImpactDone = false;
      vehicle.despawnAt = now + 2500 + 5500;
    } else {
      vehicle.wrecked = true;
      vehicle.wreckAt = now;
      vehicle.despawnAt = now + 8000;
    }
    if (st && Array.isArray(st.explosions)) {
      st.explosions.push({
        lat: vehicle.dispLat ?? vehicle.lat,
        lng: vehicle.dispLng ?? vehicle.lng,
        altM: isHeli ? (Number(vehicle.altitudeM) || 14) : 1.2,
        scale: isHeli ? 1.45 : 1.6,
        startMs: now,
        endMs: now + 900,
      });
    }
    ctx.playTone?.("explosion");

    if (isTestRun) {
      ctx.showToast?.(`[測試] 已擊毀測試載具【${vehicle.name}】（測試結束，已回復測試前狀態）`, 2400);
      const aliveTestLeft = v9Scene.vehicles.some((v) => v && v.isTestEntity && v.hp > 0 && !v.crashing && !v.wrecked);
      if (vehicle.isTestEntity && !aliveTestLeft) {
        setTimeout(() => {
          v9Scene.vehicles = v9Scene.vehicles.filter((v) => v && !v.isTestEntity);
          ctx.onTestVehicleFinished?.(true, vehicle);
          ctx.onTestVehicleCleared?.(true, vehicle);
        }, isHeli ? 2800 : 1200);
      }
      return { hit: true, armored, effDmg, destroyed: true, rewardCoins: 0, rewardPts: 0, bountyCleared: false };
    }

    ctx.onMissionProgress?.("kill_mob", 1);
    let bountyCleared = false;
    let totalCoins = vehicle.rewardCoins || 140;
    let totalPts = vehicle.isNpcBounty ? 0 : (vehicle.rewardPts || 16);
    if (v9Scene.bounty && v9Scene.bounty.type === "armor" && now <= v9Scene.bounty.expiresAt) {
      bountyCleared = true;
      const npcBonus = 1 + Math.max(0, Number(st?.medalPerks?.npcQuestBonus || 0));
      totalCoins += Math.round((v9Scene.bounty.rewardCoins || 380) * npcBonus);
      totalPts = 0;
      v9Scene.bounty = null;
      ctx.onMissionProgress?.("help_npc", 1);
      if (st) st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, now + 5000);
    }
    const vTier = clamp(Number(vehicle.tier || 3), 1, 7);
    if (st) {
      ensureCraftBags(st);
      st.coins = (st.coins || 0) + totalCoins;
      if (totalPts > 0) {
        st.points = (st.points || 0) + totalPts;
        addPlatformRankStats(st, totalPts, 0);
      }
      if (vTier >= 6) { grantRandomCraftParts(st, 5, 5, 3); st.techStones = (st.techStones || 0) + 2; }
      else if (vTier >= 4) { grantRandomCraftParts(st, 4, 4, 2); st.techStones = (st.techStones || 0) + 1; }
      else { grantRandomCraftParts(st, 2, 3, 1); grantExtractionSupply(st, false); }
      host.recordDungeonEarnedValue(st, totalCoins, 0);
      ctx.captureAcLedger?.();
    }
    const crateTier = clamp(Math.ceil(vTier * 0.72), 2, 5);
    spawnLootCrate(vehicle.lat, vehicle.lng, crateTier, `[T${vTier}]${vehicle.name}殘骸箱`, { isExtractionDrop: Boolean(vehicle.isExtractionPatrol) });
    const ptsText = totalPts > 0 ? ` / ＋${totalPts} 分` : "";
    ctx.showToast?.(
      bountyCleared
        ? `懸賞完成！擊毀 [T${vTier}]${vehicle.name} ＋${totalCoins} 幣，已掉落 T${crateTier} 殘骸箱（附 5 秒保護）`
        : `擊毀 [T${vTier}]${vehicle.name}！＋${totalCoins} 幣${ptsText}，已掉落 T${crateTier} 殘骸箱`,
      3200
    );
    ctx.updateHudDom?.(); ctx.syncSelf?.(true);
    return { hit: true, armored, effDmg, destroyed: true, rewardCoins: totalCoins, rewardPts: totalPts, bountyCleared };
  }
  return { hit: true, armored, effDmg, destroyed: false };
}

function buildNoCrossRoadRoute(startLat, startLng, baseHeading, side, totalDistM, shape) {
  const turnSign = side === "right" ? 90 : -90;
  const legs = shape === "L" ? 2 : (shape === "U" ? 3 : 4);
  const segLen = Math.round(totalDistM / legs);
  const waypoints = [];
  let curLat = startLat, curLng = startLng, curBear = normDeg(baseHeading);
  for (let i = 0; i < legs; i++) {
    const nextP = offsetLatLng(curLat, curLng, segLen, curBear);
    waypoints.push({ lat: nextP.lat, lng: nextP.lng, segLen, bear: curBear });
    curLat = nextP.lat; curLng = nextP.lng; curBear = normDeg(curBear + turnSign);
  }
  return waypoints;
}

export function spawnRoadNpcEvent(playerLat, playerLng, playerHeading = 0, forceTest = false) {
  const ctx = getCtx();
  if (!forceTest && isNearMilitaryZone(playerLat, playerLng)) return null;
  const now = nowMs();
  let side = Math.random() < 0.5 ? "right" : "left";
  let distM = 2.5;
  let npcPos;

  if (forceTest) {
    v9Scene.npcs = (v9Scene.npcs || []).filter((n) => !n.isTestEntity);
    npcPos = offsetLatLng(playerLat, playerLng, distM, normDeg(playerHeading + (side === "right" ? 32 : -32)));
  } else {
    const roadPt = pickRoadsidePoint(playerLat, playerLng, NPC_SPAWN_MIN_M, NPC_SPAWN_MAX_M, playerHeading, { requireRoad: true });
    if (!roadPt) return null;
    npcPos = { lat: roadPt.lat, lng: roadPt.lng };
    side = roadPt.side || side;
    distM = distMeters(playerLat, playerLng, npcPos.lat, npcPos.lng);
    if (isNearMilitaryZone(npcPos.lat, npcPos.lng)) return null;
  }

  const sideLabel = side === "right" ? "右側路邊（免跨路口）" : "左側路邊（免跨路口）";
  const shapes = ["L", "U", "O"];
  const shape = shapes[Math.floor(Math.random() * shapes.length)];
  const shapeLabel = shape === "L" ? "L字形" : (shape === "U" ? "ㄇ字形" : "口字形");
  const totalDistM = Math.round(500 + Math.random() * 300);
  const taskType = Math.random() < 0.5 ? "collect" : "eliminate";
  const npcId = nextV9Id("road_npc");
  const roadNames = ["街頭線人「阿凱」", "流浪快遞員「小梅」", "前線偵察兵「老周」", "民間搜救員「阿傑」"];
  const testNote = forceTest
    ? "\n【測試模式】無正式獎勵；完成或放棄後自動消失並 100% 回復彈藥與狀態"
    : "\n【報酬】＋240 幣 / 隨機零件x2（全程 PvP 免傷）";
  const npc = {
    id: npcId, role: "road_npc", name: (forceTest ? "[測試]" : "") + roadNames[Math.floor(Math.random() * roadNames.length)],
    roleTag: forceTest ? "測試道路委託" : "道路隨機委託",
    isTestEntity: Boolean(forceTest),
    appearance: generateAppearanceFromSeed(npcId),
    lat: npcPos.lat, lng: npcPos.lng, facing: bearingDeg(npcPos.lat, npcPos.lng, playerLat, playerLng),
    completed: false, expiresAt: now + NPC_LIFETIME_MS,
    roadMeta: { side, sideLabel, shape, shapeLabel, totalDistM, taskType },
    greeting: taskType === "collect"
      ? `【目標】依序回收 3 個金色任務物資箱\n【路線】沿${sideLabel}・${shapeLabel}約 ${totalDistM}m（上方追蹤欄即時指路）${testNote}`
      : `【目標】依序清剿 3 名道路游擊兵\n【路線】沿${sideLabel}・${shapeLabel}約 ${totalDistM}m（上方追蹤欄即時指路）${testNote}`,
    options: [
      { icon: "npc", label: `接取委託：${taskType === "collect" ? "回收 3 個物資箱" : "清剿 3 名游擊兵"}${forceTest ? "（測試演練）" : " (+240 幣)"}`, action: "start_road_mission" },
      { icon: "close", label: "暫不接取", action: "close" },
    ],
  };
  v9Scene.npcs.push(npc); v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`雷達偵測到路邊 NPC【${npc.name}】(${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

function startRoadMissionFromNpc(npc, st) {
  const ctx = getCtx();
  const m = npc.roadMeta;
  if (!m || !st) return;
  const isTest = Boolean(npc.isTestEntity);
  if (isTest) ctx.onTestRoadStart?.();

  const waypoints = buildNoCrossRoadRoute(st.lat, st.lng, st.heading || 0, m.side, m.totalDistM, m.shape);
  v9Scene.roadMission = {
    id: nextV9Id("rm"), npcId: npc.id, isTest, side: m.side, shape: m.shape, shapeLabel: m.shapeLabel,
    totalDistM: m.totalDistM, walkedM: 0, lastLat: st.lat, lastLng: st.lng,
    waypoints, wpIdx: 0, taskType: m.taskType, goal: 3, done: 0, rewardCoins: isTest ? 0 : 240, rewardPts: 0,
  };
  npc.completed = true;
  spawnNextRoadMissionTarget(st, v9Scene.roadMission);
  ctx.updateHudDom?.();
  ctx.syncSelf?.(true);
}

function spawnNextRoadMissionTarget(st, rm) {
  const ctx = getCtx();
  if (!rm || rm.done >= rm.goal) return;
  const wp = rm.waypoints[Math.min(rm.wpIdx, rm.waypoints.length - 1)];
  const roadPt = rm.isTest
    ? offsetLatLng(st.lat, st.lng, 5.5, normDeg((st.heading || 0) + (rm.done - 1) * 28))
    : (pickRoadsidePoint(st.lat, st.lng, 22, 42, wp ? wp.bear : (st.heading || 0)) || offsetLatLng(st.lat, st.lng, 28, wp ? wp.bear : (st.heading || 0)));
  const d = Math.round(distMeters(st.lat, st.lng, roadPt.lat, roadPt.lng));
  const bear = bearingDeg(st.lat, st.lng, roadPt.lat, roadPt.lng);
  const rel = getRelativeDirMeta(bear, st.heading || 0);
  const cardZh = getCardinalZh(bear);

  if (rm.taskType === "collect") {
    spawnLootCrate(roadPt.lat, roadPt.lng, 2, "道路委託物資箱", { isRoadQuestItem: true, isTestDrop: Boolean(rm.isTest) });
    ctx.showToast?.(`任務目標 (${rm.done + 1}/${rm.goal})：物資箱位於 ${rel.arrow}${rel.label}(${cardZh}) ${d}m`, 2800);
  } else {
    const now = nowMs();
    const activeFloor = st.aiMode === "indoor"
      ? host.clampFloorToBounds(st.floor || 1, st.maxFloor || 1, st.minBasement || 0)
      : 1;
    const mob = createMobFromArchetype(Math.random() < 0.5 ? "grunt" : "flanker", roadPt.lat, roadPt.lng, [1, 3], 1.0, activeFloor, now, rm.done);
    mob.lat = roadPt.lat; mob.lng = roadPt.lng; mob.dispLat = roadPt.lat; mob.dispLng = roadPt.lng;
    mob.dmg = clamp(Math.round((mob.dmg || 14) * 0.52), 8, 15);
    mob.attackMs = Math.max(1650, Math.round((mob.attackMs || 1500) * 1.12));
    mob.nextAttackAt = now + 2000;
    mob.isRoadQuestMob = true; mob.isTestMob = Boolean(rm.isTest); mob.name = rm.isTest ? "[測試]道路游擊兵" : "道路游擊兵";
    st.dungeonEnemies.push(mob);
    ctx.showToast?.(`任務目標 (${rm.done + 1}/${rm.goal})：游擊兵位於 ${rel.arrow}${rel.label}(${cardZh}) ${d}m`, 2800);
  }
  ctx.updateHudDom?.();
}

function checkRoadMissionComplete(st) {
  const ctx = getCtx();
  const rm = v9Scene.roadMission;
  if (!rm || !st) return;
  if (rm.done >= rm.goal) {
    const wasTest = Boolean(rm.isTest);
    const npcId = rm.npcId;
    v9Scene.roadMission = null;
    if (wasTest) {
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId && !n.isTestEntity);
      v9Scene.crates = (v9Scene.crates || []).filter((c) => !c?.isRoadQuestItem);
      ctx.onTestRoadFinished?.(true);
    } else {
      ensureCraftBags(st);
      const npcBonus = 1 + Math.max(0, Number(st.medalPerks?.npcQuestBonus || 0));
      const finalCoins = Math.round(rm.rewardCoins * npcBonus);
      st.coins = (st.coins || 0) + finalCoins;
      const gained = grantRandomCraftParts(st, 2, 3, 1);
      ctx.captureAcLedger?.();
      st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
      v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npcId);
      ctx.onMissionProgress?.("help_npc", 1);
      ctx.playTone?.("loot");
      ctx.showToast?.(`道路委託完成！＋${finalCoins} 幣 / ${gained.join(" ")}（附 5 秒保護）`, 3200);
    }
    ctx.updateHudDom?.(); ctx.syncSelf?.(true);
  } else {
    rm.wpIdx = Math.min(rm.waypoints.length - 1, rm.wpIdx + 1);
    spawnNextRoadMissionTarget(st, rm);
  }
}

export function spawnNPCByRole(role, playerLat, playerLng, playerHeading = 0, forceClose = true) {
  const ctx = getCtx();
  if (role === "road_npc") return spawnRoadNpcEvent(playerLat, playerLng, playerHeading, forceClose);
  const now = nowMs();

  let evt = null;
  if (role === "merchant") {
    const weekendEvt = EVENT_SCHEDULES.find((e) => e.id === "evt_weekend_night_raid");
    if (weekendEvt && isEventScheduleActive(weekendEvt, now)) evt = weekendEvt;
  }
  if (!evt) {
    evt = EVENT_SCHEDULES.find((e) => e.role === role && isEventScheduleActive(e, now))
      || EVENT_SCHEDULES.find((e) => e.role === role)
      || EVENT_SCHEDULES[0];
  }

  let pos, distM;
  if (forceClose) {
    distM = 2.5;
    pos = offsetLatLng(playerLat, playerLng, distM, playerHeading);
  } else {
    const roadPt = pickRoadsidePoint(playerLat, playerLng, NPC_SPAWN_MIN_M, NPC_SPAWN_MAX_M, playerHeading, { requireRoad: true });
    if (!roadPt) return null;
    pos = { lat: roadPt.lat, lng: roadPt.lng };
    distM = distMeters(playerLat, playerLng, pos.lat, pos.lng);
    if (isNearMilitaryZone(pos.lat, pos.lng)) return null;
  }

  const id = nextV9Id("npc");
  const npc = {
    id, eventId: evt.id, role: evt.role, name: evt.name, roleTag: evt.roleTag,
    appearance: generateAppearanceFromSeed(id), greeting: evt.greeting, options: evt.options,
    lat: pos.lat, lng: pos.lng, facing: bearingDeg(pos.lat, pos.lng, playerLat, playerLng),
    expiresAt: now + NPC_LIFETIME_MS, completed: false,
  };
  v9Scene.npcs.push(npc); v9Scene.active = true;
  ctx.playTone?.("npc");
  ctx.showToast?.(`雷達偵測到路邊 ${npc.name} (${Math.round(distM)}m · 停留 15m)`, 2200);
  return npc;
}

export function stepRandomFieldEvents(state, now) {
  const ctx = getCtx();
  v9Scene.npcs = v9Scene.npcs.filter((n) => n && ((v9Scene.activeNpc && v9Scene.activeNpc.id === n.id) || !n.expiresAt || now < n.expiresAt));
  if (state.inDungeon || state.customRoomId) return;

  const rm = v9Scene.roadMission;
  if (rm) {
    const stepM = distMeters(rm.lastLat, rm.lastLng, state.lat, state.lng);
    if (stepM >= 2 && stepM <= 40) { rm.walkedM += stepM; rm.lastLat = state.lat; rm.lastLng = state.lng; }
    if (rm.taskType === "eliminate") {
      const killedIdx = state.dungeonEnemies.findIndex((m) => m.isRoadQuestMob && m.hp <= 0);
      if (killedIdx >= 0) {
        state.dungeonEnemies.splice(killedIdx, 1); rm.done += 1;
        ctx.onMissionProgress?.("kill_mob", 1);
        ctx.showToast?.(`已擊殺道路游擊兵 (${rm.done}/${rm.goal})`, 2000);
        checkRoadMissionComplete(state);
      }
    }
  }

  const hasActiveActivity = Boolean(
    rm || v9Scene.skirmish || v9Scene.zombieHorde || (v9Scene.bounty && now < (v9Scene.bounty.expiresAt || 0))
  );
  if (!nextNpcSpawnMs) {
    nextNpcSpawnMs = now + 75 * 1000;
  } else if (!hasActiveActivity && now >= nextNpcSpawnMs && v9Scene.npcs.length < NPC_MAX_ACTIVE) {
    nextNpcSpawnMs = now + NPC_SPAWN_MIN_INTERVAL_MS + Math.random() * (NPC_SPAWN_MAX_INTERVAL_MS - NPC_SPAWN_MIN_INTERVAL_MS);
    if (Math.random() < 0.55) spawnRoadNpcEvent(state.lat, state.lng, state.heading || 0, false);
    else {
      const roles = ["merchant", "wounded_pmc", "intel_officer", "engineer"];
      spawnNPCByRole(roles[Math.floor(Math.random() * roles.length)], state.lat, state.lng, state.heading || 0, false);
    }
  }

  if (!nextCrateEventMs) { nextCrateEventMs = now + 90 * 1000; return; }
  if (now < nextCrateEventMs) return;
  nextCrateEventMs = now + FIELD_CRATE_INTERVAL_MS;

  const unopenedCrates = v9Scene.crates.filter((c) => !c.opened && !c.isRoadQuestItem);
  if (unopenedCrates.length < 2) {
    const roadPt = pickRoadsidePoint(state.lat, state.lng, 22, 62, null, { requireRoad: true });
    if (roadPt && !isNearMilitaryZone(roadPt.lat, roadPt.lng)) {
      const r = Math.random();
      spawnLootCrate(roadPt.lat, roadPt.lng, r < 0.65 ? 1 : (r < 0.95 ? 2 : 3));
    }
  }
}

export function stepPatrolVehicles(state, now, dt) {
  const ctx = getCtx();
  if (v9Scene.bounty && now > v9Scene.bounty.expiresAt) {
    v9Scene.bounty = null;
    ctx.showToast?.("巡邏載具緊急懸賞已逾時失效", 2000);
    ctx.updateHudDom?.();
  }
  if (!Array.isArray(v9Scene.vehicles) || v9Scene.vehicles.length === 0) return;
  v9Scene.vehicles = v9Scene.vehicles.filter((v) => v && (v.hp > 0 || (v.despawnAt && now < v.despawnAt)));
  if (v9Scene.vehicles.length === 0) return;

  const isIndoor = state.aiMode === "indoor";
  const myFloor = isIndoor ? host.clampFloorToBounds(state.floor || 1, state.maxFloor || 1, state.minBasement || 0) : 1;
  const playerAlive = !state.manualRevivePending && now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);

  for (const veh of v9Scene.vehicles) {
    if (!veh || veh.hp <= 0) continue;
    const dist = distMeters(veh.lat, veh.lng, state.lat, state.lng);
    const bearToPlayer = bearingDeg(veh.lat, veh.lng, state.lat, state.lng);

    if (!veh.aiPhase || now >= (veh.aiPhaseUntil || 0)) {
      const r = Math.random();
      if (dist > (veh.isHeli ? 58 : 46)) {
        veh.aiPhase = "advance";
      } else if (dist < (veh.isHeli ? 22 : 16)) {
        veh.aiPhase = "reposition";
      } else if (r < 0.34 && !veh.isHeli) {
        veh.aiPhase = "hold";
      } else if (r < 0.68) {
        veh.aiPhase = "flank";
        if (Math.random() < 0.5) veh.orbitDir = -(veh.orbitDir || 1);
      } else {
        veh.aiPhase = "advance";
      }
      veh.aiPhaseUntil = now + (veh.aiPhase === "hold" ? 2600 + Math.random() * 1400 : 4200 + Math.random() * 2800);
    }

    let moveMult = 1.0;
    let targetMoveBear = bearToPlayer;
    if (veh.aiPhase === "hold") {
      moveMult = 0.08;
      targetMoveBear = bearToPlayer;
    } else if (veh.aiPhase === "reposition") {
      moveMult = 1.05;
      targetMoveBear = normDeg(bearToPlayer + 180 + (veh.orbitDir || 1) * 28);
    } else if (veh.aiPhase === "flank") {
      moveMult = 0.92;
      targetMoveBear = normDeg(bearToPlayer + (veh.orbitDir || 1) * 62);
    } else {
      moveMult = dist > 26 ? 1.0 : 0.45;
      targetMoveBear = normDeg(bearToPlayer + (veh.orbitDir || 1) * 18);
    }

    veh.heading = lerpAngle(veh.heading ?? targetMoveBear, targetMoveBear, Math.min(1, dt * (veh.isHeli ? 1.9 : 1.4)));
    const nextPos = offsetLatLng(veh.lat, veh.lng, (veh.speedMps || 2.8) * moveMult * dt, veh.heading);
    veh.lat = nextPos.lat; veh.lng = nextPos.lng; veh.dispLat = veh.lat; veh.dispLng = veh.lng;
    veh.turretHeading = lerpAngle(veh.turretHeading ?? veh.heading, bearToPlayer, Math.min(1, dt * 2.8));

    const sameFloor = !isIndoor || Math.round(Number(veh.floor ?? 1)) === myFloor;
    if (sameFloor && playerAlive && !state.shieldOn && !state.vehicleShieldOn && now >= (state.forcedShieldUntil || 0) && dist <= (veh.range || 80)) {
      if (veh.rapidFire) {
        if (now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 28) {
          veh.recoilUntil = now + 140;
          veh.nextAttackAt = now + (veh.attackMs || 950);
          ctx.playTone?.("hit");
          ctx.onPlayerHit?.(veh.dmg || 11, veh.name || "敵方載具", "torso", { isExplosive: Boolean(veh.isIfv), isPve: true, fromTestVehicle: Boolean(veh.isTestEntity) });
        }
      } else if (veh.chargeEndAt && now >= veh.chargeEndAt) {
        veh.chargeEndAt = 0; veh.recoilUntil = now + 260; veh.nextAttackAt = now + (veh.attackMs || 3800);
        ctx.playTone?.("cannon");
        ctx.onPlayerHit?.(veh.dmg || 20, veh.name || "裝甲載具", "torso", { isExplosive: Boolean(veh.isTank || veh.isHeli), isPve: true, fromTestVehicle: Boolean(veh.isTestEntity) });
      } else if (!veh.chargeEndAt && now >= (veh.nextAttackAt || 0) && Math.abs(diffDeg(veh.turretHeading, bearToPlayer)) <= 24) {
        veh.chargeEndAt = now + (veh.isTank ? 1600 : (veh.isHeli ? 1300 : 1100));
      }
    } else if (veh.chargeEndAt) {
      veh.chargeEndAt = 0;
    }
  }
}

function executeNpcOption(npc, opt) {
  const ctx = getCtx();
  const st = ctx.getState?.();
  if (!st || !opt) return;
  if (opt.action === "close") {
    if (npc.isTestEntity && !v9Scene.roadMission) v9Scene.npcs = (v9Scene.npcs || []).filter((n) => n.id !== npc.id);
    closeNPCDialog();
    return;
  }
  if (opt.action === "start_road_mission") {
    if (npc.completed) { ctx.showToast?.("此道路委託已經接取過了", 1500); closeNPCDialog(); return; }
    startRoadMissionFromNpc(npc, st); closeNPCDialog(); return;
  }
  if (opt.action === "sell_all_loot") {
    if (st.inDungeon || st.customRoomId) { ctx.showToast?.("[鎖定] 副本／突圍／對戰房進行中禁止販售物品", 1800); return; }
    const bag = Array.isArray(st.lootBag) ? st.lootBag : [];
    const isWearable = (it) => Boolean(it && (it.kind === "apparel" || it.kind === "bag" || it.kind === "vest" || ["head", "shirt", "vest", "pants", "shoes", "bag"].includes(it.slot)));
    const sellable = bag.filter((it) => !isWearable(it));
    if (sellable.length === 0) { ctx.showToast?.("背包內目前沒有戰利品可出售", 2000); return; }
    const medalSellMult = 1 + Math.max(0, Number(st.medalPerks?.npcSellBonus || 0));
    const earned = Math.round(sellable.reduce((s, it) => s + Number(it.sellCoins || 25) * Math.max(1, Number(it.count || 1)), 0) * (opt.bonusMult || 1.15) * medalSellMult);
    const totalCnt = sellable.reduce((s, it) => s + Math.max(1, Number(it.count || 1)), 0);
    st.lootBag = bag.filter(isWearable); st.coins = (st.coins || 0) + earned;
    ctx.captureAcLedger?.();
    ctx.playTone?.("loot"); ctx.showToast?.(`已高價出售 ${totalCnt} 件戰利品！獲得 ＋${earned} 戰爭信用`, 2400);
    ctx.onSellAllLoot?.(earned, totalCnt); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "buy_supply") {
    if (st.inDungeon || st.customRoomId) { ctx.showToast?.("[鎖定] 副本／突圍／對戰房進行中禁止購買物品", 1800); return; }
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 85);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.inv = st.inv || {}; st.inv[opt.itemId] = (st.inv[opt.itemId] || 0) + 1;
    ctx.captureAcLedger?.();
    ctx.playTone?.("hit"); ctx.showToast?.(`交易完成！已放入戰術用品（${st.devTestMode ? "測試免費" : `剩餘 ${st.coins} 幣`}）`, 1800);
    ctx.renderSupplyStrip?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); return;
  }
  if (opt.action === "heal_wounded") {
    const reqId = opt.costItem || "med";
    const bagCnt = Number(st.inv?.[reqId] || 0);
    const quickCnt = Number(st.quickSupplies?.[reqId] || 0);
    if (!st.devTestMode && bagCnt + quickCnt <= 0) { ctx.showToast?.("背包與配額皆沒有恢復針劑，請先至商店購買", 1800); return; }
    if (npc.completed) { ctx.showToast?.("這名特勤已經接受過救治了", 1500); closeNPCDialog(); return; }
    if (!st.devTestMode) {
      if (bagCnt > 0) st.inv[reqId] -= 1;
      else st.quickSupplies[reqId] -= 1;
    }
    const npcBonus = 1 + Math.max(0, Number(st.medalPerks?.npcQuestBonus || 0));
    const rewardCoins = Math.round(Number(opt.rewardCoins || 200) * npcBonus);
    st.coins = (st.coins || 0) + rewardCoins;
    ctx.captureAcLedger?.();
    npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
    const cratePos = offsetLatLng(npc.lat, npc.lng, 2.5, st.heading || 0);
    spawnLootCrate(cratePos.lat, cratePos.lng, 5, "灰狼的機密珍品箱");
    ctx.onMissionProgress?.("help_npc", 1);
    ctx.playTone?.("loot"); ctx.showToast?.(`救援成功！＋${rewardCoins} 幣，身旁出現 T5 珍品箱（附 5 秒保護）`, 2800);
    ctx.renderSupplyStrip?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog(); return;
  }
  if (opt.action === "start_armor_bounty") {
    v9Scene.bounty = {
      type: "armor", expiresAt: nowMs() + (opt.durationSec || 180) * 1000,
      rewardCoins: opt.rewardCoins || 380, rewardPts: 0,
    };
    npc.completed = true;
    if (!v9Scene.vehicles.some((v) => v.hp > 0)) {
      spawnArmoredVehicle(Math.random() < 0.5 ? "humvee" : "pickup", st.lat, st.lng, st.heading || 0, 26, { isNpcBounty: true });
    }
    ctx.playTone?.("npc"); ctx.showToast?.(`懸賞啟動！${opt.durationSec || 180} 秒內擊毀巡邏載具即領 ＋${v9Scene.bounty.rewardCoins} 幣`, 2600);
    ctx.updateHudDom?.(); closeNPCDialog(); return;
  }
  if (opt.action === "repair_gear") {
    if (st.customRoomId) { ctx.showToast?.("[鎖定] 自訂對戰房進行中無法使用大世界 NPC 焊補", 1800); return; }
    const cost = st.devTestMode ? 0 : Number(opt.costCoins || 60);
    if (!st.devTestMode && (st.coins || 0) < cost) { ctx.showToast?.(`戰爭信用不足（需要 ${cost} 幣）`, 1600); return; }
    if (!st.devTestMode) st.coins -= cost;
    st.armorHp = st.maxArmorHp || 200;
    if (st.hasRiotShield || st.devTestMode) {
      const effRiotMax = typeof ctx.getEffectiveRiotMaxHp === "function" ? ctx.getEffectiveRiotMaxHp() : 300;
      st.riotHp = effRiotMax;
      st.riotBrokenUntil = 0;
    }
    st.hp = Math.min(100, (st.hp || 100) + 25); npc.completed = true;
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
    ctx.captureAcLedger?.();
    ctx.playTone?.("hit"); ctx.showToast?.("現場焊補完成！防彈衣與防爆盾已補滿並回復 +25 HP（附 5 秒保護）", 2200);
    ctx.onRepairGear?.(); ctx.updateHudDom?.(); ctx.syncSelf?.(true); closeNPCDialog();
  }
}

export function openNPCDialog(npc) {
  const ctx = getCtx();
  const st = ctx.getState?.();
  const now = nowMs();
  if (st?.customRoomId) {
    ctx.showToast?.("[鎖定] 自訂對戰房進行中，無法與大世界 NPC 互動", 1800);
    return;
  }
  const blockReason = getActiveActivityBlockReason(st, now);
  if (blockReason) {
    ctx.showToast?.(`${blockReason}，暫停接取其他 NPC 互動`, 2000);
    return;
  }
  if (st && now < (st.shieldLockUntil || 0)) {
    ctx.showToast?.(`未脫離戰鬥，待冷卻時間結束即可對話（剩 ${ctx.fmtMMSS?.(st.shieldLockUntil - now) || ""}）`, 2400);
    return;
  }
  const box = document.getElementById("npc-dialog-box");
  const roleTag = document.getElementById("npc-role-tag");
  const nameEl = document.getElementById("npc-name");
  const textEl = document.getElementById("npc-text");
  const optsEl = document.getElementById("npc-options");
  if (!box || !optsEl || !npc) return;

  v9Scene.activeNpc = npc;
  box.classList.remove("hidden", "under-attack");
  if (roleTag) roleTag.textContent = npc.roleTag || "特勤 NPC";
  if (nameEl) nameEl.textContent = npc.name;
  if (textEl) {
    textEl.style.whiteSpace = "pre-line";
    textEl.textContent = npc.completed ? "協助已完成，祝你順利撤離！（若仍需交易請直接點選）" : npc.greeting;
  }

  optsEl.innerHTML = "";
  (npc.options || []).forEach((opt) => {
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "npc-opt-btn";
    const ic = opt.icon ? `${pxIconHtml(opt.icon, 12)} ` : "";
    btn.innerHTML = `${ic}${escHtml(opt.label || "")}`;
    btn.addEventListener("click", () => executeNpcOption(npc, opt));
    optsEl.appendChild(btn);
  });
  ctx.syncSelf?.(true);
}

export function closeNPCDialog() {
  const ctx = getCtx();
  const wasActive = Boolean(v9Scene.activeNpc);
  document.getElementById("npc-dialog-box")?.classList.add("hidden");
  v9Scene.activeNpc = null;
  const st = ctx.getState?.();
  if (wasActive && st && !st.inDungeon) {
    st.forcedShieldUntil = Math.max(st.forcedShieldUntil || 0, nowMs() + 5000);
  }
  ctx.syncSelf?.(true);
}

export function triggerContextAction() {
  if (!v9Scene.activeContext) return;
  if (v9Scene.activeContext.type === "npc") openNPCDialog(v9Scene.activeContext.target);
  else if (v9Scene.activeContext.type === "crate") openLootCrate(v9Scene.activeContext.target);
}

export function clearV9Scene() {
  closeNPCDialog();
  v9Scene.active = false; v9Scene.bounty = null; v9Scene.activeContext = null;
  v9Scene.vehicles = []; v9Scene.npcs = []; v9Scene.crates = [];
  v9Scene.extractions = []; v9Scene.extractionRunId = ""; v9Scene.roadMission = null;
  v9Scene.skirmish = null; v9Scene.zombieHorde = null; v9Scene.randomZombieNextWaveAt = 0;
}
