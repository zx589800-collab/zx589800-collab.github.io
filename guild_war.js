// ==========================================================
// GLOBAL AR HUNT V12 - 週末排程工會據點戰、獨立位面、工事部署、兩階段佔領與戰術信標模組 (guild_war.js)
// 1. 支援「無主據點 AI 守軍攻佔戰」與「已佔領據點週末排程宣戰（守方開 2 時段、攻方選時段、15 分整備＋45 分正式戰）」
// 2. 完整實作單一工會上限 1 座據點遷移、獨立位面隔離 (state.guildWarId)、戰前配裝快照還原與工會戰專屬 Buff 啟用
// 3. 兩階段佔領（外圍節點 2~3 座 → 破除主核心護盾 → 攻佔主核心）、有限 3 次復活＋實體走回集結點 3 秒復活條
// 4. 支援部署債券採購之沙包／混凝土／100°防空定向機砲（怕煙霧致盲、側後方為死角）／隱蔽地雷、15 秒指揮官光柱信標與反刷分擊殺債券
// ==========================================================
import { $, clamp, distMeters, bearingDeg, diffDeg, offsetLatLng, fmtMMSS } from "./utils.js?v=12.0";
import {
  TAIWAN_GUILD_STRONGHOLDS, STRONGHOLD_TIERS, WEEKEND_WAR_SLOTS,
  getStrongholdById, buildStrongholdBattleLayout,
} from "./guild_strongholds_data.js?v=12.0";
import {
  GUILD_DEFENSE_CATALOG, GUILD_WAR_KILL_COOLDOWN_MS, GUILD_WAR_KILL_BOND_REWARD,
  GUILD_WAR_KILL_MATCH_CAP, getActiveGuildWarBuffs, getGuildLevelSpec,
} from "./guild.js?v=12.0";
import { createMobFromArchetype } from "./mob_ai.js?v=12.0";
import {
  state, nowMs, MAX_HP, createVitalsSnapshot, applyVitalsSnapshot, clearReloadState,
} from "./state.js?v=12.0";

const LOCAL_STRONGHOLDS_KEY = "ar_guild_strongholds_v12";
export const GUILD_WAR_PREP_MS = 15 * 60 * 1000;
export const GUILD_WAR_BATTLE_MS = 45 * 60 * 1000;
export const GUILD_WAR_MAX_REVIVES = 3;
export const GUILD_WAR_RALLY_TOLERANCE_M = 20;
export const GUILD_WAR_RALLY_HOLD_MS = 3000;
export const GUILD_WAR_NODE_CAPTURE_M = 20;
export const GUILD_WAR_BEACON_DURATION_MS = 15 * 1000;
export const TURRET_RANGE_M = 90;
export const TURRET_HALF_ARC_DEG = 50; // 前方 100° 扇形警戒區
export const TURRET_SMOKE_BLIND_M = 12;
export const MINE_TRIGGER_M = 3.5;

let deps = {
  getDb: () => null,
  getFb: () => null,
  showToast: () => {},
  playTone: () => {},
  applyPlayerDamage: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
  syncDungeonMapPins: () => {},
  closeAllModals: () => {},
  onGuildWarStateChanged: () => {},
};

const strongholdRecords = new Map(); // siteId -> Firestore / local record
let lastStrongholdsFetchMs = 0;
let activeWar = null;
let preWarSnapshot = null;
let lastTurretStepMs = 0;

export function initGuildWar(options = {}) {
  deps = { ...deps, ...options };
  loadLocalStrongholds();
}

function loadLocalStrongholds() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_STRONGHOLDS_KEY) || "{}");
    if (raw && typeof raw === "object") {
      Object.entries(raw).forEach(([id, rec]) => {
        if (rec && typeof rec === "object") strongholdRecords.set(id, rec);
      });
    }
  } catch (_) {}
}

function saveLocalStrongholds() {
  try {
    const obj = {};
    strongholdRecords.forEach((v, k) => { obj[k] = v; });
    localStorage.setItem(LOCAL_STRONGHOLDS_KEY, JSON.stringify(obj));
  } catch (_) {}
}

export function getStrongholdRecord(siteId) {
  const base = getStrongholdById(siteId);
  if (!base) return null;
  const rec = strongholdRecords.get(siteId) || {};
  return {
    siteId: base.id,
    name: base.name,
    county: base.county,
    tier: base.tier,
    dailyBonds: base.dailyBonds,
    ownerGuildId: String(rec.ownerGuildId || ""),
    ownerGuildName: String(rec.ownerGuildName || ""),
    ownerGuildIcon: String(rec.ownerGuildIcon || ""),
    defenderSlots: Array.isArray(rec.defenderSlots) ? rec.defenderSlots.slice(0, 2) : ["sat_19", "sun_19"],
    scheduledWar: rec.scheduledWar || null, // { warId, challengerGuildId, challengerGuildName, slotId, slotLabel, scheduledAt }
    updatedAt: Number(rec.updatedAt || 0),
  };
}

export function getAllStrongholdRecords() {
  return TAIWAN_GUILD_STRONGHOLDS.map((s) => ({
    ...s,
    record: getStrongholdRecord(s.id),
  }));
}

export async function refreshStrongholdRecords(force = false) {
  const now = nowMs();
  if (!force && now - lastStrongholdsFetchMs < 15000 && strongholdRecords.size > 0) {
    return getAllStrongholdRecords();
  }
  lastStrongholdsFetchMs = now;
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (db && fb?.collection && fb?.getDocs) {
    try {
      const snap = await fb.getDocs(fb.collection(db, "guild_strongholds"));
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        if (d) strongholdRecords.set(docSnap.id, { ...d, siteId: docSnap.id });
      });
      saveLocalStrongholds();
    } catch (_) {}
  }
  return getAllStrongholdRecords();
}

async function persistStrongholdRecord(siteId, rec) {
  const clean = { ...rec, siteId, updatedAt: nowMs() };
  strongholdRecords.set(siteId, clean);
  saveLocalStrongholds();
  const db = deps.getDb?.();
  const fb = deps.getFb?.();
  if (db && fb?.doc && fb?.setDoc) {
    try {
      await fb.setDoc(fb.doc(db, "guild_strongholds", siteId), clean, { merge: true });
    } catch (_) {}
  }
}

export function isGuildWarActive(st = state) {
  return Boolean(st?.guildWarId && activeWar && activeWar.warId === st.guildWarId);
}

export function isSameGuildWarPlane(selfSt, other) {
  const a = String(selfSt?.guildWarId || "");
  const b = String(other?.guildWarId || "");
  return a === b;
}

export function getActiveGuildWar() {
  return activeWar;
}

export function getGuildWarShootableObjects() {
  if (!isGuildWarActive()) return [];
  const out = [];
  const mySide = activeWar.side;
  // 敵方防禦工事
  (activeWar.structures || []).forEach((s) => {
    if (s && s.hp > 0 && s.ownerSide !== mySide) {
      out.push({ kind: "gw_structure", id: s.id, name: s.name, raw: s, lat: s.lat, lng: s.lng, hp: s.hp, maxHp: s.maxHp });
    }
  });
  // 攻方可射擊外圍節點與破盾後的主核心
  if (mySide === "attacker") {
    (activeWar.nodes || []).forEach((n) => {
      if (n && !n.captured && n.hp > 0) {
        out.push({ kind: "gw_node", id: n.id, name: n.label, raw: n, lat: n.lat, lng: n.lng, hp: n.hp, maxHp: n.maxHp });
      }
    });
    if (activeWar.core && activeWar.core.shieldBroken && !activeWar.core.captured && activeWar.core.hp > 0) {
      const c = activeWar.core;
      out.push({ kind: "gw_core", id: c.id, name: c.label, raw: c, lat: c.lat, lng: c.lng, hp: c.hp, maxHp: c.maxHp });
    }
  }
  return out;
}

export function getGuildWarBeacons(now = nowMs()) {
  if (!isGuildWarActive()) return [];
  activeWar.beacons = (activeWar.beacons || []).filter((b) => now < b.expiresAt);
  return activeWar.beacons;
}

// ── 守方設定週末 2 個可開戰時段（週六／週日 09:00~22:00）──
export async function setDefenderWeekendSlots(siteId, slotIds = []) {
  if (!state.guildId || (state.guildRole !== "leader" && state.guildRole !== "officer")) {
    deps.showToast?.("僅佔領工會之會長或副會長可設定週末防禦時段", 2000);
    return false;
  }
  const rec = getStrongholdRecord(siteId);
  if (!rec || rec.ownerGuildId !== state.guildId) {
    deps.showToast?.("此據點目前不屬於你的工會", 1800);
    return false;
  }
  const validSet = new Set(WEEKEND_WAR_SLOTS.map((s) => s.id));
  const picked = Array.from(new Set((slotIds || []).filter((id) => validSet.has(id)))).slice(0, 2);
  if (picked.length < 2) {
    deps.showToast?.("請選擇 2 個週末防禦時段（週六／週日 09:00～22:00）", 2000);
    return false;
  }
  await persistStrongholdRecord(siteId, { ...rec, defenderSlots: picked });
  deps.playTone?.("hit");
  deps.showToast?.("已更新週末據點防禦時段！", 1800);
  return true;
}

// ── 攻方挑選守方週末時段並排程宣戰 ──
export async function scheduleStrongholdChallenge(siteId, slotId) {
  if (!state.guildId || (state.guildRole !== "leader" && state.guildRole !== "officer")) {
    deps.showToast?.("僅會長或副會長可發起據點戰宣戰", 2000);
    return false;
  }
  const rec = getStrongholdRecord(siteId);
  const site = getStrongholdById(siteId);
  if (!rec || !site) return false;
  if (rec.ownerGuildId === state.guildId) {
    deps.showToast?.("此據點已由我方工會佔領", 1600);
    return false;
  }
  const slotMeta = WEEKEND_WAR_SLOTS.find((s) => s.id === slotId);
  if (!slotMeta || !(rec.defenderSlots || []).includes(slotId)) {
    deps.showToast?.("請選擇守方開放的週末時段", 1800);
    return false;
  }
  const computeNextWeekendSlotMs = (slot, baseMs) => {
    const tzOffsetMs = 8 * 60 * 60 * 1000;
    const minLeadMs = 11 * 60 * 1000;
    const maxLeadMs = 7 * 24 * 60 * 60 * 1000 - 60 * 1000;
    const localNow = new Date(baseMs + tzOffsetMs);
    const targetDay = Number(slot.day ?? 6);
    const targetHour = Number(slot.hour ?? 21);
    const d = new Date(localNow.getTime());
    const deltaDays = (targetDay - d.getUTCDay() + 7) % 7;
    d.setUTCDate(d.getUTCDate() + deltaDays);
    d.setUTCHours(targetHour, 0, 0, 0);
    let ts = d.getTime() - tzOffsetMs;
    if (ts < baseMs + minLeadMs) ts += 7 * 24 * 60 * 60 * 1000;
    return Math.min(baseMs + maxLeadMs, Math.max(baseMs + minLeadMs, ts));
  };
  const now = nowMs();
  const warId = `gw_${siteId}_${now.toString(36)}`;
  const scheduledWar = {
    warId,
    challengerGuildId: state.guildId,
    challengerGuildName: state.guildName || "進攻工會",
    challengerGuildIcon: state.guildIcon || "guild",
    slotId: slotMeta.id,
    slotLabel: slotMeta.label,
    scheduledAt: computeNextWeekendSlotMs(slotMeta, now),
  };
  await persistStrongholdRecord(siteId, { ...rec, scheduledWar });
  deps.playTone?.("loot");
  deps.showToast?.(`已對【${site.name}】鎖定 ${slotMeta.label} 週末據點戰！`, 2600);
  return true;
}

// ── 進入工會據點戰獨立位面（支援無主 AI 守軍立即攻堅、已排程據點戰開打與守方演練）──
export function enterGuildStrongholdWar(siteId, opts = {}) {
  if (!state.guildId || !state.guildData) {
    deps.showToast?.("請先加入或建立工會才能參與工會據點戰", 2000);
    return false;
  }
  if (state.inDungeon || state.customRoomId || isGuildWarActive()) {
    deps.showToast?.("目前已在副本、對戰房或工會戰中，請先結束目前行動", 2200);
    return false;
  }
  const site = getStrongholdById(siteId);
  const rec = getStrongholdRecord(siteId);
  if (!site || !rec) return false;

  const isOwnedBySelf = rec.ownerGuildId === state.guildId;
  const side = opts.side || (isOwnedBySelf ? "defender" : "attacker");
  const distToSite = distMeters(state.lat, state.lng, site.lat, site.lng);
  const useLocalCenter = Boolean(opts.practiceLocal || state.devTestMode || distToSite > 260);
  const layout = buildStrongholdBattleLayout(
    site,
    useLocalCenter ? state.lat : site.lat,
    useLocalCenter ? state.lng : site.lng
  );
  if (!layout) return false;

  const now = nowMs();
  const warId = rec.scheduledWar?.warId || `gw_${site.id}_${now.toString(36)}`;
  preWarSnapshot = createVitalsSnapshot();
  clearReloadState();

  state.guildWarId = warId;
  state.guildWarBuffs = getActiveGuildWarBuffs(state);

  const isUnowned = !rec.ownerGuildId;
  const startInBattle = Boolean(isUnowned || opts.skipPrep || state.devTestMode);
  const defenderHpBoost = (side === "defender" && state.guildWarBuffs?.active) ? (state.guildWarBuffs.obstacleHpBoost || 0) : 0;

  const structures = layout.presetStructures.map((s) => ({
    ...s,
    maxHp: Math.round(s.maxHp * (1 + defenderHpBoost)),
    hp: Math.round(s.hp * (1 + defenderHpBoost)),
  }));

  // 無主據點或守方人數不足時自動補滿 AI 守軍（單人／小隊也能流暢開打）
  const aiGuards = [];
  if (side === "attacker") {
    const guardCount = site.tier === 3 ? 6 : (site.tier === 2 ? 5 : 4);
    const guardKinds = ["grunt", "shield", "sniper", "rusher", "flanker", "heavy"];
    for (let i = 0; i < guardCount; i++) {
      const ang = (i / guardCount) * 360 + 25;
      const p = offsetLatLng(layout.centerLat, layout.centerLng, 16 + (i % 3) * 12, ang);
      const mob = createMobFromArchetype(guardKinds[i % guardKinds.length], p.lat, p.lng, [site.tier, site.tier + 1], 1.0, 1, now, 800 + i);
      mob.id = `gw_guard_${i}_${now}`;
      mob.name = `${isUnowned ? "據點守軍" : `${rec.ownerGuildName}守衛`}·${mob.name}`;
      mob.isGuildWarGuard = true;
      aiGuards.push(mob);
      state.dungeonEnemies.push(mob);
    }
  }

  activeWar = {
    warId,
    site,
    record: rec,
    side,
    isUnowned,
    isLocalPractice: useLocalCenter && distToSite > 260,
    phase: startInBattle ? "battle" : "prep",
    startedAt: now,
    prepEndsAt: startInBattle ? now : (now + GUILD_WAR_PREP_MS),
    battleEndsAt: (startInBattle ? now : (now + GUILD_WAR_PREP_MS)) + GUILD_WAR_BATTLE_MS,
    centerLat: layout.centerLat,
    centerLng: layout.centerLng,
    radiusM: layout.radiusM,
    nodes: layout.nodes,
    core: layout.core,
    attackerRally: layout.attackerRally,
    structures,
    beacons: [],
    revivesLeft: GUILD_WAR_MAX_REVIVES,
    downed: false,
    rallyHoldMs: 0,
    killCooldowns: {},
    matchBondsEarned: 0,
    attackerCap: Math.max(5, Math.ceil((Object.keys(state.guildData.members || {}).length || 4) * 1.35)),
  };

  state.guildWarState = activeWar;
  deps.closeAllModals?.();
  deps.playTone?.("loot");
  const buffHint = state.guildWarBuffs?.active
    ? ` · 工會戰 Buff 已啟動（換彈+${Math.round(state.guildWarBuffs.reloadBoost * 100)}%、減傷${Math.round(state.guildWarBuffs.dmgReduce * 100)}%）`
    : "";
  deps.showToast?.(
    `已進入【${site.name}】工會據點戰（${side === "attacker" ? "進攻方" : "防守方"}）${buffHint}`,
    3000
  );
  deps.syncDungeonMapPins?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  deps.onGuildWarStateChanged?.(activeWar);
  return true;
}

// ── 幹部部署工會戰防禦工事（消耗工會金庫庫存，套用工事 HP／傷害 Buff）──
export function deployGuildWarStructure(kindId) {
  if (!isGuildWarActive()) {
    deps.showToast?.("請先進入工會據點戰戰場才能部署防禦工事", 1800);
    return false;
  }
  const role = state.guildRole;
  if (role !== "leader" && role !== "officer" && !state.devTestMode) {
    deps.showToast?.("僅會長或副會長可部署工會防禦工事", 1800);
    return false;
  }
  const item = GUILD_DEFENSE_CATALOG.find((x) => x.id === kindId);
  if (!item) return false;
  const spec = getGuildLevelSpec(state.guildData?.level || 1);
  if ((activeWar.structures || []).length >= spec.maxStructures) {
    deps.showToast?.(`戰場工事數量已達工會 Lv.${spec.level} 上限（${spec.maxStructures} 座）`, 1800);
    return false;
  }
  const stock = Math.max(0, Number(state.guildData?.structures?.[kindId] || 0));
  if (!state.devTestMode && stock <= 0) {
    deps.showToast?.(`工會倉庫無「${item.name}」庫存，請先於「工會 → 工會戰備」以債券採購`, 2200);
    return false;
  }
  if (!state.devTestMode && state.guildData?.structures) {
    state.guildData.structures[kindId] = Math.max(0, stock - 1);
  }
  const buffs = getActiveGuildWarBuffs(state);
  const effHp = Math.round(item.baseHp * (1 + (buffs.obstacleHpBoost || 0)));
  const effDmg = item.baseDmg > 0 ? Math.round(item.baseDmg * (1 + (buffs.obstacleDmgBoost || 0))) : 0;
  const pos = offsetLatLng(state.lat, state.lng, 4.5, state.heading);
  activeWar.structures.push({
    id: `gws_${kindId}_${Date.now().toString(36)}`,
    kind: kindId,
    name: item.name,
    lat: pos.lat,
    lng: pos.lng,
    heading: Math.round(state.heading),
    ownerSide: activeWar.side,
    hp: effHp,
    maxHp: effHp,
    baseDmg: effDmg,
    lastFireAt: 0,
    blindedUntil: 0,
  });
  deps.playTone?.("hit");
  deps.showToast?.(`已於前方部署【${item.name}】（HP ${effHp}${effDmg ? ` · 傷害 ${effDmg}` : ""}）`, 2000);
  deps.syncDungeonMapPins?.();
  return true;
}

// ── 指揮官戰術光柱信標（15 秒，AR 3D／大地圖／雷達同步可見）──
export function placeGuildWarBeacon(type = "attack") {
  if (!isGuildWarActive()) return false;
  const role = state.guildRole;
  if (role !== "leader" && role !== "officer" && !state.devTestMode) {
    deps.showToast?.("僅會長或副會長可投放戰術指揮信標", 1800);
    return false;
  }
  const labels = { attack: "集火進攻", defend: "死守防線", rally: "全體集結" };
  const colors = { attack: "#ef4444", defend: "#38bdf8", rally: "#facc15" };
  const now = nowMs();
  const pos = offsetLatLng(state.lat, state.lng, 12, state.heading);
  activeWar.beacons = (activeWar.beacons || []).filter((b) => now < b.expiresAt).slice(-2);
  activeWar.beacons.push({
    id: `bcn_${now.toString(36)}`,
    type,
    label: labels[type] || "戰術信標",
    color: colors[type] || "#facc15",
    lat: pos.lat,
    lng: pos.lng,
    byName: state.codename || "指揮官",
    expiresAt: now + GUILD_WAR_BEACON_DURATION_MS,
  });
  deps.playTone?.("hit");
  deps.showToast?.(`已投放 15 秒指揮官光柱信標：【${labels[type] || "戰術信標"}】`, 1800);
  deps.syncDungeonMapPins?.();
  return true;
}

// ── 對工會戰工事／外圍節點／主核心造成槍彈或爆裂傷害 ──
export function damageGuildWarObject(target, rawDmg, isExplosive = false, now = nowMs()) {
  if (!isGuildWarActive() || !target?.raw) return { hit: false, destroyed: false };
  const obj = target.raw;
  if (obj.hp <= 0) return { hit: false, destroyed: false };
  const dmg = Math.max(1, Math.round(rawDmg * (isExplosive ? 1.55 : 1.0)));
  obj.hp = Math.max(0, obj.hp - dmg);
  let destroyed = false;

  if (obj.hp <= 0) {
    destroyed = true;
    deps.playTone?.("explosion");
    if (target.kind === "gw_structure") {
      activeWar.structures = (activeWar.structures || []).filter((s) => s.id !== obj.id);
      deps.showToast?.(`已摧毀敵方工事【${obj.name}】！`, 1800);
    } else if (target.kind === "gw_node") {
      obj.captured = true;
      obj.capturePct = 100;
      deps.showToast?.(`外圍節點【${obj.label}】已被摧毀佔領！`, 2200);
      checkOuterNodesShieldBreak();
    } else if (target.kind === "gw_core") {
      obj.captured = true;
      obj.capturePct = 100;
      finishGuildWarVictory(true);
    }
    deps.syncDungeonMapPins?.();
  }
  return { hit: true, destroyed, dmg };
}

function checkOuterNodesShieldBreak() {
  if (!activeWar || !activeWar.core || activeWar.core.shieldBroken) return;
  const allDone = (activeWar.nodes || []).every((n) => n.captured || n.hp <= 0);
  if (allDone) {
    activeWar.core.shieldBroken = true;
    deps.playTone?.("loot");
    deps.showToast?.(`所有外圍節點已失守！【${activeWar.core.label}】主核心護盾已破除，全力攻佔主核心！`, 3400);
  }
}

// ── 工會戰擊殺發放債券（防刷分：對同目標 3 分鐘冷卻、單場上限 150 債券）──
export function recordGuildWarKill(victimUid) {
  if (!isGuildWarActive() || !victimUid) return 0;
  const now = nowMs();
  const lastAt = Number(activeWar.killCooldowns[victimUid] || 0);
  if (now - lastAt < GUILD_WAR_KILL_COOLDOWN_MS) return 0;
  if (activeWar.matchBondsEarned >= GUILD_WAR_KILL_MATCH_CAP) return 0;
  const add = Math.min(GUILD_WAR_KILL_BOND_REWARD, GUILD_WAR_KILL_MATCH_CAP - activeWar.matchBondsEarned);
  activeWar.killCooldowns[victimUid] = now;
  activeWar.matchBondsEarned += add;
  if (state.guildData) {
    state.guildData.bonds = Math.max(0, Math.floor(Number(state.guildData.bonds || 0))) + add;
  }
  deps.showToast?.(`工會戰擊殺！工會金庫 +${add} 債券（本場 ${activeWar.matchBondsEarned}/${GUILD_WAR_KILL_MATCH_CAP}）`, 2000);
  return add;
}

// ── 玩家於工會戰內倒地（有限 3 次復活，須實體走回集結點／已佔領節點 20m 內讀條 3 秒）──
export function handlePlayerDownedInGuildWar() {
  if (!isGuildWarActive()) return false;
  if (activeWar.revivesLeft <= 0) {
    deps.showToast?.("本場工會戰個人復活次數（3/3）已耗盡！請觀戰或撤離據點戰", 3200);
    activeWar.downed = true;
    state.hp = 0;
    return true;
  }
  activeWar.downed = true;
  activeWar.rallyHoldMs = 0;
  state.hp = 0;
  deps.showToast?.(
    `你在工會戰倒地！（剩餘復活 ${activeWar.revivesLeft}/${GUILD_WAR_MAX_REVIVES} 次）請移動回集結點或已佔領節點 ${GUILD_WAR_RALLY_TOLERANCE_M}m 內讀條 3 秒重返戰場`,
    3600
  );
  deps.updateHudDom?.();
  return true;
}

// ── 勝利結算：轉移據點歸屬＋單一工會上限 1 座遷移＋發放戰利債券 ──
async function finishGuildWarVictory(attackerWon) {
  if (!activeWar || activeWar.phase === "ended") return;
  activeWar.phase = "ended";
  const site = activeWar.site;
  const prevRec = activeWar.record;
  const winBonus = site.tier === 3 ? 180 : (site.tier === 2 ? 130 : 90);

  if (attackerWon && activeWar.side === "attacker" && state.guildId && state.guildData) {
    // 單一工會最多佔領 1 座據點：若原已佔領其他據點，先釋放舊據點完成遷移
    const oldSiteId = String(state.guildData.strongholdSiteId || "");
    if (oldSiteId && oldSiteId !== site.id) {
      const oldRec = getStrongholdRecord(oldSiteId);
      if (oldRec && oldRec.ownerGuildId === state.guildId) {
        await persistStrongholdRecord(oldSiteId, {
          ...oldRec,
          ownerGuildId: "",
          ownerGuildName: "",
          ownerGuildIcon: "",
          scheduledWar: null,
        });
      }
    }
    await persistStrongholdRecord(site.id, {
      ...prevRec,
      ownerGuildId: state.guildId,
      ownerGuildName: state.guildName || "勝利工會",
      ownerGuildIcon: state.guildIcon || "guild",
      scheduledWar: null,
    });
    // 更新工會文件佔領欄位與勝利債券（實際 Firestore 寫入容錯）
    state.guildData.strongholdSiteId = site.id;
    state.guildData.strongholdName = site.name;
    state.guildData.strongholdTier = site.tier;
    state.guildData.strongholdDailyBonds = site.dailyBonds;
    state.guildData.bonds = Math.max(0, Math.floor(Number(state.guildData.bonds || 0))) + winBonus;
    deps.playTone?.("loot");
    deps.showToast?.(
      `據點攻佔成功！【${site.name}】現歸屬【${state.guildName}】（每日產出 +${site.dailyBonds} 債券 · 勝利獎金 +${winBonus} 債券）`,
      4200
    );
  } else {
    deps.showToast?.(attackerWon ? "進攻方成功攻佔據點！" : "防守方成功守住據點！", 3200);
  }

  leaveGuildWar("據點戰已結算完畢");
}

export function leaveGuildWar(reason = "已撤離工會據點戰") {
  if (!activeWar && !state.guildWarId) return;
  // 清除工會戰暫時生成的 AI 守軍
  state.dungeonEnemies = (state.dungeonEnemies || []).filter((m) => m && !m.isGuildWarGuard);
  if (preWarSnapshot) {
    applyVitalsSnapshot(preWarSnapshot);
    preWarSnapshot = null;
  }
  state.guildWarId = "";
  state.guildWarBuffs = null;
  state.guildWarState = null;
  activeWar = null;
  deps.showToast?.(reason, 2200);
  deps.syncDungeonMapPins?.();
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  deps.onGuildWarStateChanged?.(null);
}

// ── 每幀更新工會據點戰（節點佔領、機砲／地雷判定、集結點復活讀條、倒數與橫幅）──
export function stepGuildWar(now = nowMs(), dt = 0.016) {
  if (!isGuildWarActive()) {
    $("guild-war-banner")?.classList.add("hidden");
    return;
  }
  const war = activeWar;

  // 1) 階段切換：15 分整備 → 45 分正式戰 → 時間到防守方獲勝
  if (war.phase === "prep" && now >= war.prepEndsAt) {
    war.phase = "battle";
    deps.playTone?.("loot");
    deps.showToast?.("15 分整備結束！工會據點戰正式開打！", 2600);
  }
  if (war.phase === "battle" && now >= war.battleEndsAt) {
    finishGuildWarVictory(false);
    return;
  }

  // 2) 清理過期 15 秒指揮官信標
  war.beacons = (war.beacons || []).filter((b) => now < b.expiresAt);

  // 3) 倒地復活：實體移動回集結點或已佔領節點 20m 內讀條 3 秒
  if (war.downed) {
    if (war.revivesLeft > 0) {
      const rallyPoints = war.side === "attacker"
        ? [war.attackerRally, ...(war.nodes || []).filter((n) => n.captured)]
        : [war.core];
      const nearRally = rallyPoints.some((rp) => rp && distMeters(state.lat, state.lng, rp.lat, rp.lng) <= GUILD_WAR_RALLY_TOLERANCE_M);
      if (nearRally) {
        war.rallyHoldMs = Math.min(GUILD_WAR_RALLY_HOLD_MS, (war.rallyHoldMs || 0) + dt * 1000);
        if (war.rallyHoldMs >= GUILD_WAR_RALLY_HOLD_MS) {
          war.downed = false;
          war.rallyHoldMs = 0;
          war.revivesLeft -= 1;
          state.hp = MAX_HP;
          state.armorHp = state.maxArmorHp || 200;
          deps.playTone?.("loot");
          deps.showToast?.(`集結點復活完成！剩餘復活次數：${war.revivesLeft}/${GUILD_WAR_MAX_REVIVES}`, 2200);
        }
      } else {
        war.rallyHoldMs = Math.max(0, (war.rallyHoldMs || 0) - dt * 600);
      }
    }
    updateGuildWarBannerDom(now);
    return;
  }

  // 4) 正式戰鬥期間：兩階段佔領進度
  if (war.phase === "battle" && war.side === "attacker") {
    let anyCaptured = false;
    (war.nodes || []).forEach((n) => {
      if (n.captured) return;
      const d = distMeters(state.lat, state.lng, n.lat, n.lng);
      if (d <= GUILD_WAR_NODE_CAPTURE_M) {
        n.capturePct = clamp((n.capturePct || 0) + dt * 14, 0, 100);
        if (n.capturePct >= 100) {
          n.captured = true;
          n.hp = 0;
          anyCaptured = true;
          deps.playTone?.("loot");
          deps.showToast?.(`已佔領【${n.label}】！`, 2000);
        }
      }
    });
    if (anyCaptured) checkOuterNodesShieldBreak();

    if (war.core && war.core.shieldBroken && !war.core.captured) {
      const cd = distMeters(state.lat, state.lng, war.core.lat, war.core.lng);
      if (cd <= GUILD_WAR_NODE_CAPTURE_M) {
        war.core.capturePct = clamp((war.core.capturePct || 0) + dt * 12, 0, 100);
        if (war.core.capturePct >= 100) {
          war.core.captured = true;
          war.core.hp = 0;
          finishGuildWarVictory(true);
          return;
        }
      }
    }
  }

  // 5) 敵方定向機砲塔（前方 100° 扇形、防空 90m、煙霧致盲）與隱蔽地雷（3.5m 觸發）
  if (war.phase === "battle" && now - lastTurretStepMs >= 260) {
    lastTurretStepMs = now;
    const smokes = Array.isArray(state.smokes) ? state.smokes : [];
    for (let i = war.structures.length - 1; i >= 0; i--) {
      const s = war.structures[i];
      if (!s || s.hp <= 0 || s.ownerSide === war.side) continue;
      const d = distMeters(state.lat, state.lng, s.lat, s.lng);

      if (s.kind === "mine") {
        if (d <= MINE_TRIGGER_M) {
          war.structures.splice(i, 1);
          state.explosions.push({ lat: s.lat, lng: s.lng, startMs: now, endMs: now + 620, scale: 1.1 });
          deps.playTone?.("explosion");
          state.crippledUntil = Math.max(state.crippledUntil || 0, now + 4000);
          deps.applyPlayerDamage?.(s.baseDmg || 70, "隱蔽戰術地雷", "limb", { isExplosive: true });
        }
        continue;
      }

      if (s.kind === "turret" && d <= TURRET_RANGE_M) {
        const blindedBySmoke = smokes.some((sm) => sm && now < sm.endAt && distMeters(s.lat, s.lng, sm.lat, sm.lng) <= TURRET_SMOKE_BLIND_M);
        if (blindedBySmoke) {
          s.blindedUntil = now + 1500;
          continue;
        }
        if (now < (s.blindedUntil || 0)) continue;
        const brgToPlayer = bearingDeg(s.lat, s.lng, state.lat, state.lng);
        const arcDiff = Math.abs(diffDeg(brgToPlayer, s.heading || 0));
        // 僅前方 100° (±50°) 內開火，側後方屬於完全死角可繞背摧毀！
        if (arcDiff <= TURRET_HALF_ARC_DEG && now - (s.lastFireAt || 0) >= 1150) {
          s.lastFireAt = now;
          deps.playTone?.("hit");
          deps.applyPlayerDamage?.(s.baseDmg || 20, s.name || "定向機砲塔", "torso", { isTurret: true });
        }
      }
    }
  }

  updateGuildWarBannerDom(now);
}

function updateGuildWarBannerDom(now) {
  const banner = $("guild-war-banner");
  const txtEl = $("guild-war-banner-text");
  if (!banner || !txtEl) return;
  if (!isGuildWarActive()) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  const war = activeWar;
  const remMs = Math.max(0, (war.phase === "prep" ? war.prepEndsAt : war.battleEndsAt) - now);
  const capNodes = (war.nodes || []).filter((n) => n.captured).length;
  const totalNodes = (war.nodes || []).length;
  if (war.downed) {
    const pct = Math.round(((war.rallyHoldMs || 0) / GUILD_WAR_RALLY_HOLD_MS) * 100);
    txtEl.textContent = war.revivesLeft > 0
      ? `工會戰倒地 · 回集結點復活 ${pct}%（剩 ${war.revivesLeft} 次）`
      : `工會戰倒地 · 復活次數已用盡`;
    return;
  }
  const phaseTxt = war.phase === "prep"
    ? `整備 ${fmtMMSS(remMs)}`
    : (war.core?.shieldBroken
      ? `破盾攻心 ${Math.round(war.core.capturePct || 0)}% · ${fmtMMSS(remMs)}`
      : `外圍節點 ${capNodes}/${totalNodes} · ${fmtMMSS(remMs)}`);
  txtEl.textContent = `${war.site.name} · ${phaseTxt}`;
}
