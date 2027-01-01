// ==========================================================
// GLOBAL AR HUNT V12 - 敵軍規格、生成、防貼臉走位、同層自爆判定與建築掩護 AI 模組 (mob_ai.js)
// 1. 全版本對齊 V11.5，掉落池圖示改採語意像素鍵 (px:*)，提示文字零 Emoji
// 2. 全體敵軍補齊 lastAttackAt / nextHealAt 初始化與射程下限保護，確保近遠程兵種皆正常攻擊與顯示火光
// 3. 修復 stepSpecialMobBehaviors 室內跨樓層自爆與連鎖殉爆漏洞，並加入座標有限性防呆
// 4. 強化 deserializeMobs：協同隊友端自動從原型表還原飛行／低矮／隱匿／巨無霸／喪屍旗標與外觀種子，不增加同步流量
// ==========================================================
import { clamp, normDeg, diffDeg, distMeters, bearingDeg, offsetLatLng } from "./utils.js?v=12.0";
import { generateAppearanceFromSeed } from "./sprites.js?v=12.0";
import { isPointInPolygon } from "./parks_data.js?v=12.0";
import { computeBuildingRearCoverPoint, isPointInsideAnyBuilding, snapToNearestRoadOutsideBuildings } from "./buildings.js?v=12.0";
import { isPointInsidePcBuilding3D, pushOutOfPcBuildings3D } from "./pc_world_3d.js?v=12.0";

const MIN_MOB_STANDOFF_M = 3.8;
const SUICIDE_STANDOFF_M = 3.2;
const ZOMBIE_MELEE_STANDOFF_M = 2.6;

export const DUNGEON_DROP_POOL = [
  { id: "med",   name: "恢復針劑",     icon: "px:med",   weight: 28 },
  { id: "plate", name: "抗彈板",       icon: "px:plate", weight: 26 },
  { id: "adrA",  name: "腎上腺素 A 型", icon: "px:adr_a", weight: 16 },
  { id: "adrB",  name: "腎上腺素 B 型", icon: "px:adr_b", weight: 15 },
  { id: "adrC",  name: "腎上腺素 C 型", icon: "px:adr_c", weight: 15 },
];

export const ENEMY_TIER_MULT = {
  1: { hp: 0.85, armor: 0.75, dmg: 0.85 },
  2: { hp: 1.00, armor: 1.00, dmg: 1.00 },
  3: { hp: 1.25, armor: 1.25, dmg: 1.15 },
  4: { hp: 1.55, armor: 1.55, dmg: 1.30 },
  5: { hp: 1.90, armor: 1.90, dmg: 1.48 },
  6: { hp: 2.35, armor: 2.30, dmg: 1.68 },
  7: { hp: 2.95, armor: 2.85, dmg: 1.95 },
};

export const DIFFICULTY_TIER_RANGES = {
  normal:            [1, 4],
  hard:              [3, 6],
  hell:              [5, 7],
  extraction_normal: [1, 4],
  extraction_hard:   [5, 7],
};

export const MOB_ARCHETYPES = {
  grunt:      { kind: "grunt",      code: "突擊",   name: "突擊步槍兵",     hp: 90,  armor: 30,  dmg: 11, speedMps: 1.45, range: 65,  attackMs: 1450, riot: false, preferredRange: 24,  minTier: 1, maxTier: 4 },
  rusher:     { kind: "rusher",     code: "衝鋒",   name: "衝鋒突擊手",     hp: 85,  armor: 20,  dmg: 14, speedMps: 2.15, range: 26,  attackMs: 1050, riot: false, preferredRange: 8,   minTier: 1, maxTier: 4 },
  drone:      { kind: "drone",      code: "飛蜂",   name: "偵察無人機",     hp: 62,  armor: 15,  dmg: 10, speedMps: 2.65, range: 55,  attackMs: 1150, riot: false, preferredRange: 22,  minTier: 1, maxTier: 4, isFlying: true },
  flanker:    { kind: "flanker",    code: "側襲",   name: "側翼獵手",       hp: 90,  armor: 30,  dmg: 13, speedMps: 2.0,  range: 35,  attackMs: 1200, riot: false, preferredRange: 14,  minTier: 2, maxTier: 5 },
  medic:      { kind: "medic",      code: "醫護",   name: "戰地醫護兵",     hp: 85,  armor: 35,  dmg: 9,  speedMps: 1.35, range: 40,  attackMs: 1600, riot: false, preferredRange: 22,  minTier: 2, maxTier: 5, nextHealAt: 0 },
  berserker:  { kind: "berserker",  code: "狂戰",   name: "雙持狂戰士",     hp: 105, armor: 25,  dmg: 17, speedMps: 2.35, range: 18,  attackMs: 850,  riot: false, preferredRange: 6,   minTier: 2, maxTier: 5 },
  wardog:     { kind: "wardog",     code: "戰犬",   name: "機械戰犬",       hp: 75,  armor: 35,  dmg: 15, speedMps: 2.75, range: 12,  attackMs: 820,  riot: false, preferredRange: 5,   minTier: 2, maxTier: 5, isLow: true, isZigzag: true },
  bomber:     { kind: "bomber",     code: "爆衝",   name: "爆裂衝鋒兵",     hp: 88,  armor: 15,  dmg: 42, speedMps: 2.35, range: 6,   attackMs: 900,  riot: false, preferredRange: 4,   minTier: 2, maxTier: 5, isSuicide: true, chainBlastM: 8 },
  shield:     { kind: "shield",     code: "盾衛",   name: "重裝盾衛",       hp: 120, armor: 85,  dmg: 10, speedMps: 1.05, range: 22,  attackMs: 1550, riot: true,  preferredRange: 7,   minTier: 3, maxTier: 6 },
  grenadier:  { kind: "grenadier",  code: "擲彈",   name: "擲彈兵",         hp: 90,  armor: 30,  dmg: 18, speedMps: 1.25, range: 55,  attackMs: 2400, riot: false, preferredRange: 30,  minTier: 3, maxTier: 6, splashM: 9 },
  jammer:     { kind: "jammer",     code: "干擾",   name: "電磁干擾兵",     hp: 95,  armor: 45,  dmg: 11, speedMps: 1.35, range: 48,  attackMs: 1750, riot: false, preferredRange: 24,  minTier: 3, maxTier: 6, isJammer: true },
  fpv_drone:  { kind: "fpv_drone",  code: "自爆機", name: "FPV 自殺無人機", hp: 42,  armor: 5,   dmg: 38, speedMps: 3.2,  range: 5.5, attackMs: 800,  riot: false, preferredRange: 3.5, minTier: 2, maxTier: 6, isFlying: true, isSuicide: true, splashM: 6 },
  stealth:    { kind: "stealth",    code: "隱匿",   name: "光學迷彩特勤",   hp: 82,  armor: 25,  dmg: 19, speedMps: 2.1,  range: 42,  attackMs: 1150, riot: false, preferredRange: 14,  minTier: 3, maxTier: 6, isStealth: true },
  flamer:     { kind: "flamer",     code: "噴火",   name: "噴火重裝兵",     hp: 135, armor: 95,  dmg: 20, speedMps: 1.15, range: 20,  attackMs: 1100, riot: false, preferredRange: 8,   minTier: 4, maxTier: 7, isFlamer: true },
  sniper:     { kind: "sniper",     code: "狙擊",   name: "戰術狙擊手",     hp: 78,  armor: 20,  dmg: 22, speedMps: 1.0,  range: 110, attackMs: 2600, riot: false, preferredRange: 52,  minTier: 4, maxTier: 7 },
  heavy_mg:   { kind: "heavy_mg",   code: "重機",   name: "重型機槍兵",     hp: 155, armor: 120, dmg: 13, speedMps: 0.95, range: 68,  attackMs: 780,  riot: false, preferredRange: 28,  minTier: 4, maxTier: 7 },
  commando:   { kind: "commando",   code: "精銳",   name: "精銳突擊兵",     hp: 110, armor: 55,  dmg: 14, speedMps: 1.7,  range: 55,  attackMs: 1300, riot: false, preferredRange: 18,  minTier: 4, maxTier: 7 },
  juggernaut: { kind: "juggernaut", code: "巨無霸", name: "重裝巨無霸",     hp: 260, armor: 240, dmg: 16, speedMps: 0.85, range: 52,  attackMs: 680,  riot: false, preferredRange: 16,  minTier: 5, maxTier: 7, isJuggernaut: true },
  // §3.4 陣營二：游擊武裝反載具／防空兵種
  rpg_trooper:      { kind: "rpg_trooper",      code: "火箭手", name: "游擊火箭手",       hp: 115, armor: 40,  dmg: 32, speedMps: 1.35, range: 95,  attackMs: 3200, riot: false, preferredRange: 38, minTier: 2, maxTier: 6, splashM: 7, antiArmor: true, vehDmgMult: 2.4, faction: "guerrilla" },
  manpads_guerrilla:{ kind: "manpads_guerrilla",code: "游防空", name: "游擊肩射防空兵",   hp: 110, armor: 35,  dmg: 36, speedMps: 1.25, range: 180, attackMs: 3800, riot: false, preferredRange: 48, minTier: 3, maxTier: 6, antiAir: true, lockMs: 2500, maxTargetAltM: 85, faction: "guerrilla" },
  // §3.4 陣營三：正規軍反戰車／防空陣地
  mil_atgm:         { kind: "mil_atgm",         code: "反戰車", name: "正規反戰車飛彈兵", hp: 145, armor: 85,  dmg: 44, speedMps: 1.15, range: 140, attackMs: 3600, riot: false, preferredRange: 55, minTier: 4, maxTier: 7, splashM: 8, antiArmor: true, vehDmgMult: 2.8, lockMs: 2000, faction: "military" },
  mil_manpads:      { kind: "mil_manpads",      code: "軍防空", name: "正規防空飛彈兵",   hp: 140, armor: 80,  dmg: 48, speedMps: 1.2,  range: 220, attackMs: 3400, riot: false, preferredRange: 62, minTier: 4, maxTier: 7, antiAir: true, lockMs: 1800, maxTargetAltM: 120, faction: "military" },
  mil_aa_gun:       { kind: "mil_aa_gun",       code: "高射砲", name: "雙聯高射機砲陣地", hp: 340, armor: 220, dmg: 22, speedMps: 0.0,  range: 210, attackMs: 520,  riot: false, preferredRange: 70, minTier: 5, maxTier: 7, antiAir: true, antiArmor: true, vehDmgMult: 1.9, maxTargetAltM: 120, faction: "military" },
};

function makeDetPrng(seedStr) {
  let h = 2166136261 >>> 0;
  const s = String(seedStr || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    return h / 4294967296;
  };
}

export function rollTierInRange(lo, hi, decay = 0.58) {
  const minT = clamp(Math.round(lo), 1, 7);
  const maxT = clamp(Math.round(hi), minT, 7);
  if (minT === maxT) return minT;
  const weights = [];
  let total = 0;
  for (let t = minT; t <= maxT; t++) {
    const w = Math.pow(decay, t - minT);
    weights.push({ t, w });
    total += w;
  }
  let r = Math.random() * total;
  for (const item of weights) {
    r -= item.w;
    if (r <= 0) return item.t;
  }
  return minT;
}

export function resolveMobIndividualTier(base, diffRange) {
  const bMin = base.minTier || 1;
  const bMax = base.maxTier || 4;
  const dMin = Array.isArray(diffRange) ? diffRange[0] : 1;
  const dMax = Array.isArray(diffRange) ? diffRange[1] : 4;
  const lo = Math.max(bMin, dMin);
  const hi = Math.min(bMax, dMax);
  if (lo <= hi) return rollTierInRange(lo, hi);
  return dMin > bMax ? bMax : bMin;
}

export function getDifficultyRange(modeId, difficulty) {
  if (modeId === "extraction") {
    return difficulty === "hard" ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
  }
  if (difficulty === "hell") return DIFFICULTY_TIER_RANGES.hell;
  if (difficulty === "hard") return DIFFICULTY_TIER_RANGES.hard;
  return DIFFICULTY_TIER_RANGES.normal;
}

function isMobBlocked155(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (isPointInsidePcBuilding3D(lat, lng, 1.55)) return true;
  if (isPointInsideAnyBuilding(lat, lng)) return true;
  return false;
}

function pickClearMobSpawnPos(siteLat, siteLng, minDistM, maxDistM, rnd) {
  for (let t = 0; t < 12; t++) {
    const dist = clamp(minDistM + rnd() * (maxDistM - minDistM), 10, 55);
    const cand = offsetLatLng(siteLat, siteLng, dist, rnd() * 360);
    if (!isMobBlocked155(cand.lat, cand.lng)) return cand;
  }
  const fallback = offsetLatLng(siteLat, siteLng, (minDistM + maxDistM) * 0.5, rnd() * 360);
  const pushed = pushOutOfPcBuildings3D(fallback.lat, fallback.lng, siteLat, siteLng);
  if (pushed?.pushed && !isMobBlocked155(pushed.lat, pushed.lng)) return { lat: pushed.lat, lng: pushed.lng };
  const roadSnap = snapToNearestRoadOutsideBuildings(fallback.lat, fallback.lng, 85);
  if (roadSnap && Number.isFinite(roadSnap.lat)) return { lat: roadSnap.lat, lng: roadSnap.lng };
  return pushed?.pushed ? { lat: pushed.lat, lng: pushed.lng } : fallback;
}

export function createMobFromArchetype(kindKey, siteLat, siteLng, diffRange, teamMult, floor, now, idx = 0, forcedTier = null, detRng = null) {
  const rnd = typeof detRng === "function" ? detRng : Math.random;
  const base = MOB_ARCHETYPES[kindKey] || MOB_ARCHETYPES.grunt;
  const tier = forcedTier != null ? clamp(forcedTier, 1, 7) : resolveMobIndividualTier(base, diffRange);
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[1];
  let pos = base.isFlying
    ? offsetLatLng(siteLat, siteLng, clamp(16 + rnd() * 24, 12, 46), rnd() * 360)
    : pickClearMobSpawnPos(siteLat, siteLng, 16, 40, rnd);
  const maxHp = Math.round(base.hp * tm.hp * teamMult);
  const maxArmor = Math.round(base.armor * tm.armor * teamMult);
  const id = `mob_${now}_${idx}_${Math.floor(rnd() * 46656).toString(36)}`;
  return {
    id, kind: base.kind, code: base.code, name: base.name, tier,
    appearance: generateAppearanceFromSeed(id),
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, floor: floor || 1,
    heading: rnd() * 360, facing: rnd() * 360,
    hp: maxHp, maxHp, armor: maxArmor, maxArmor, dmg: Math.round(base.dmg * tm.dmg),
    speedMps: base.speedMps, range: base.range, attackMs: base.attackMs,
    riot: Boolean(base.riot), riotActive: Boolean(base.riot), preferredRange: base.preferredRange,
    isFlying: Boolean(base.isFlying), isJammer: Boolean(base.isJammer), isFlamer: Boolean(base.isFlamer),
    isLow: Boolean(base.isLow), isZigzag: Boolean(base.isZigzag),
    isSuicide: Boolean(base.isSuicide), chainBlastM: base.chainBlastM || 0,
    isStealth: Boolean(base.isStealth), isJuggernaut: Boolean(base.isJuggernaut),
    antiArmor: Boolean(base.antiArmor), antiAir: Boolean(base.antiAir),
    vehDmgMult: Number(base.vehDmgMult || 1), lockMs: Number(base.lockMs || 0),
    maxTargetAltM: Number(base.maxTargetAltM || 0), faction: base.faction || "",
    nextHealAt: 0,
    strafeDir: rnd() < 0.5 ? 1 : -1,
    nextStrafeAt: now + (base.isZigzag ? 1200 : 2200) + rnd() * 1400,
    nextAttackAt: now + 1200 + rnd() * 1000,
    lastAttackAt: 0, splashM: base.splashM || 0,
    stunUntil: 0, aggroUid: "", aggroUntil: 0, isBoss: false,
  };
}

export function createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now) {
  const isHell = difficulty === "hell";
  const isHard = difficulty === "hard";
  const tier = isHell ? rollTierInRange(6, 7, 0.55) : (isHard ? rollTierInRange(5, 7, 0.55) : rollTierInRange(5, 6, 0.40));
  const tm = ENEMY_TIER_MULT[tier] || ENEMY_TIER_MULT[5];
  const refTm = ENEMY_TIER_MULT[5];
  const scaleHp = tm.hp / refTm.hp;
  const scaleArm = tm.armor / refTm.armor;
  const scaleDmg = tm.dmg / refTm.dmg;

  const pos = pickClearMobSpawnPos(siteLat, siteLng, 22, 32, Math.random);
  const baseHp = isHell ? 2400 : (isHard ? 1450 : 950);
  const baseArm = isHell ? 820 : (isHard ? 460 : 260);
  const maxHp = Math.round(baseHp * scaleHp * teamMult);
  const maxArmor = Math.round(baseArm * scaleArm * teamMult);
  return {
    id: `boss_${now}_${Math.random().toString(36).slice(2, 5)}`,
    kind: "boss", code: isHell ? "獄王" : "首領",
    name: isHell ? "地獄裝甲首領" : (isHard ? "重裝突擊首領" : "據點指揮官"), tier,
    lat: pos.lat, lng: pos.lng, dispLat: pos.lat, dispLng: pos.lng, floor: floor || 1,
    heading: Math.random() * 360, facing: Math.random() * 360,
    hp: maxHp, maxHp, armor: maxArmor, maxArmor,
    dmg: Math.round((isHell ? 24 : (isHard ? 18 : 14)) * scaleDmg),
    ultDmg: Math.round((isHell ? 82 : (isHard ? 58 : 45)) * scaleDmg),
    speedMps: isHell ? 1.55 : 1.3, range: 58, attackMs: isHell ? 1250 : 1500,
    riot: false, riotActive: false, preferredRange: 18, strafeDir: 1,
    nextStrafeAt: now + 2600, nextAttackAt: now + 2200, lastAttackAt: 0, nextUltAt: now + 9000,
    chargeEndAt: 0, enraged: false, summonMarks: isHell ? [0.7, 0.35] : [0.5],
    stunUntil: 0, aggroUid: "", aggroUntil: 0, isBoss: true,
  };
}

export function buildMilitaryReinforceMobs(siteLat, siteLng, floor = 1, now = Date.now()) {
  const kinds = ["commando", "mil_atgm", "mil_manpads", "mil_aa_gun"];
  return kinds.map((k, idx) => {
    const m = createMobFromArchetype(k, siteLat, siteLng, [4, 6], 1.0, floor, now, idx);
    m.isMilitaryGarrison = true;
    return m;
  });
}

export function buildWaveMobsCore(modeId, difficulty, wave, siteLat, siteLng, teamCount = 1, floor = 1, now = Date.now(), seedStr = "") {
  const detRng = seedStr ? makeDetPrng(`${seedStr}_${modeId}_${difficulty}_w${wave}`) : null;
  const rnd = detRng || Math.random;
  const diffRange = getDifficultyRange(modeId, difficulty);
  const extraMembers = Math.max(0, Math.floor(teamCount) - 1);
  const teamMult = 1 + extraMembers * 0.45;
  const extraCount = Math.min(4, extraMembers);
  const mobs = [];

  if (modeId === "boss") {
    mobs.push(createBossMob(difficulty, siteLat, siteLng, teamMult, floor, now));
    const guards = difficulty === "hell"
      ? ["juggernaut", "mil_atgm", "mil_manpads", "stealth", "medic", "fpv_drone"]
      : (difficulty === "hard" ? ["shield", "rpg_trooper", "manpads_guerrilla", "medic", "bomber"] : ["grunt", "rpg_trooper", "drone", "wardog", "shield"]);
    const totalGuards = guards.length + extraCount;
    for (let i = 0; i < totalGuards; i++) {
      mobs.push(createMobFromArchetype(guards[i % guards.length], siteLat, siteLng, diffRange, teamMult, floor, now, i + 1, null, detRng));
    }
    return mobs;
  }

  if (modeId === "extraction") {
    const isHard = difficulty === "hard";
    const extRange = isHard ? DIFFICULTY_TIER_RANGES.extraction_hard : DIFFICULTY_TIER_RANGES.extraction_normal;
    const pool = isHard
      ? ["juggernaut", "mil_atgm", "mil_manpads", "mil_aa_gun", "stealth", "fpv_drone", "heavy_mg", "flamer", "jammer", "sniper", "commando"]
      : ["grunt", "rusher", "rpg_trooper", "manpads_guerrilla", "drone", "wardog", "bomber", "flanker", "medic", "shield"];
    const initCount = (isHard ? 4 : 3) + extraCount;
    for (let i = 0; i < initCount; i++) {
      const k = pool[Math.floor(rnd() * pool.length)];
      const mob = createMobFromArchetype(k, siteLat, siteLng, extRange, teamMult, floor, now, i, null, detRng);
      mob.isExtractionMob = true;
      mobs.push(mob);
    }
    return mobs;
  }

  const pool = modeId === "airdrop"
    ? (difficulty === "hard" ? ["juggernaut", "mil_atgm", "mil_manpads", "stealth", "fpv_drone", "heavy_mg", "medic"] : ["grunt", "rpg_trooper", "wardog", "bomber", "drone", "shield"])
    : (wave === 1 ? ["grunt", "rusher", "rpg_trooper", "drone", "wardog", "bomber"] : ["commando", "mil_atgm", "manpads_guerrilla", "stealth", "fpv_drone", "shield", "juggernaut"]);
  const baseCount = modeId === "airdrop" ? (difficulty === "hard" ? 5 : 3) : (difficulty === "hell" ? 6 : (difficulty === "hard" ? 5 : 4));
  const count = baseCount + extraCount;
  const waveRange = wave > 1 ? [Math.min(diffRange[1], diffRange[0] + 1), diffRange[1]] : diffRange;
  for (let i = 0; i < count; i++) {
    mobs.push(createMobFromArchetype(pool[i % pool.length], siteLat, siteLng, waveRange, teamMult, floor, now, i, null, detRng));
  }
  return mobs;
}

export function buildBossSummonMobs(difficulty, bossLat, bossLng, teamCount = 1, floor = 1, now = Date.now()) {
  const diffRange = getDifficultyRange("boss", difficulty);
  const extraMembers = Math.max(0, Math.floor(teamCount) - 1);
  const teamMult = 1 + extraMembers * 0.35;
  const picks = difficulty === "hell" ? ["fpv_drone", "stealth", "bomber"] : ["wardog", "fpv_drone"];
  if (teamCount >= 3) picks.push(difficulty === "hell" ? "commando" : "bomber");
  return picks.map((k, i) => createMobFromArchetype(k, bossLat, bossLng, diffRange, teamMult, floor, now, 80 + i));
}

export function rescaleMobsForTeamCount(mobs, oldCount, newCount) {
  if (!Array.isArray(mobs) || newCount <= oldCount) return;
  const ratio = (1 + Math.max(0, newCount - 1) * 0.45) / Math.max(1, 1 + Math.max(0, oldCount - 1) * 0.45);
  mobs.forEach((m) => {
    if (!m || m.hp <= 0) return;
    m.maxHp = Math.round((m.maxHp || m.hp) * ratio);
    m.hp = Math.min(m.maxHp, Math.round(m.hp * ratio));
    if (m.maxArmor > 0) {
      m.maxArmor = Math.round(m.maxArmor * ratio);
      m.armor = Math.min(m.maxArmor, Math.round((m.armor || 0) * ratio));
    }
  });
}

export function recordMobAggro(mob, attackerUid, now = Date.now()) {
  if (!mob || !attackerUid) return;
  mob.aggroUid = attackerUid;
  mob.aggroUntil = now + 7000;
}

export function selectMobTarget(mob, aliveTargets, now = Date.now()) {
  if (!mob || !Array.isArray(aliveTargets) || aliveTargets.length === 0) return null;
  const isTargetStealthedUnderwater = (t, d) => {
    const sub = Boolean(t?.underwater || (typeof window !== "undefined" && window.state?.uid === t?.uid && window.state?.underwater));
    if (!sub) return false;
    const alt = Number.isFinite(t?.altitudeM)
      ? Number(t.altitudeM)
      : (typeof window !== "undefined" && window.state?.uid === t?.uid ? Number(window.state?.altitudeM || 0) : 0);
    // 潛入水下超過 1.5m 時，岸上敵軍與直升機索敵半徑大幅縮短至 14m（水下潛行迴避）
    return alt <= -1.5 && d > 14;
  };
  if (mob.aggroUid && now < (mob.aggroUntil || 0)) {
    const aggroTgt = aliveTargets.find((t) => t.uid === mob.aggroUid);
    if (aggroTgt) {
      const ad = distMeters(mob.lat, mob.lng, aggroTgt.lat, aggroTgt.lng);
      if (!isTargetStealthedUnderwater(aggroTgt, ad)) return { target: aggroTgt, dist: ad };
    }
  }
  let best = null;
  let bestDist = Infinity;
  for (const t of aliveTargets) {
    const d = distMeters(mob.lat, mob.lng, t.lat, t.lng);
    if (isTargetStealthedUnderwater(t, d)) continue;
    if (d < bestDist) {
      bestDist = d;
      best = t;
    }
  }
  return best ? { target: best, dist: bestDist } : null;
}

export function stepMedicHeal(mob, allMobs, now = Date.now()) {
  if (!mob || mob.kind !== "medic" || now < (mob.nextHealAt || 0)) return null;
  let target = null;
  let lowestRatio = 0.85;
  for (const m of allMobs) {
    if (!m || m.hp <= 0 || m.id === mob.id) continue;
    const ratio = m.hp / Math.max(1, m.maxHp || 100);
    if (ratio < lowestRatio) {
      lowestRatio = ratio;
      target = m;
    }
  }
  if (!target) return null;
  const rawAmt = Math.round(Math.max(18, (target.maxHp || 100) * 0.16));
  const amount = target.isBoss ? Math.min(180, rawAmt) : rawAmt;
  target.hp = Math.min(target.maxHp || 100, target.hp + amount);
  mob.nextHealAt = now + 6500;
  mob.healFxUntil = now + 1100;
  return { healed: true, targetName: target.name, amount };
}

function isInsideSiteBounds(pos, site, airdropTriggerM = 50, siteTriggerM = 80) {
  if (!site) return true;
  if (Array.isArray(site.polygon) && site.polygon.length >= 3) {
    return isPointInPolygon(pos.lat, pos.lng, site.polygon);
  }
  const maxR = site.isAirdrop ? airdropTriggerM : (site.radiusM || siteTriggerM);
  return distMeters(site.lat, site.lng, pos.lat, pos.lng) <= maxR - 4;
}

// ── 戶外建築後方掩護點解析（室內爬樓梯統一交由 dungeon.js 控制，不在此處覆寫 floor） ──
function resolveNavGoal(mob, tgt, curDist, now, isIndoorMode) {
  if (!isIndoorMode) {
    const lowHp = (mob.hp || 100) < (mob.maxHp || 100) * 0.35;
    if (!mob.isSuicide && !mob.isBloater && !mob.isZombie && lowHp && curDist > 8 && curDist < 36) {
      if (!mob._coverUntil || now > mob._coverUntil) {
        const cover = computeBuildingRearCoverPoint(mob.lat, mob.lng, tgt.lat, tgt.lng, 28);
        const dToCoverTgt = cover ? distMeters(cover.lat, cover.lng, tgt.lat, tgt.lng) : 0;
        if (cover && dToCoverTgt > 6 && dToCoverTgt < 26) {
          mob._coverLat = cover.lat;
          mob._coverLng = cover.lng;
          mob._coverUntil = now + 1800;
        } else {
          mob._coverUntil = now + 2200;
          mob._coverLat = null;
          mob._coverLng = null;
        }
      }
      if (mob._coverUntil && now <= mob._coverUntil && Number.isFinite(mob._coverLat) && Number.isFinite(mob._coverLng)) {
        const dCover = distMeters(mob.lat, mob.lng, mob._coverLat, mob._coverLng);
        if (dCover > 2.2) {
          mob._navMode = "building_cover";
          return { lat: mob._coverLat, lng: mob._coverLng, dist: dCover, usingCover: true };
        }
      }
    }
  }
  mob._navMode = "combat";
  return { lat: tgt.lat, lng: tgt.lng, dist: curDist, usingCover: false };
}

// ── 強化版敵軍移動：支援 opts.isIndoor、射程保底防卡死、近距防左搖右晃 ──
export function stepMobMovement(mob, tgt, dist, site, now, dt, opts = null) {
  if (!mob || !tgt) return;
  if (!Number.isFinite(mob.lat) || !Number.isFinite(mob.lng) || !Number.isFinite(tgt.lat) || !Number.isFinite(tgt.lng)) return;
  const safeDt = clamp(Number(dt) || 0.016, 0.001, 0.12);

  if (!Number.isFinite(mob.nextAttackAt) || mob.nextAttackAt > now + 15000) {
    mob.nextAttackAt = now + Math.min(mob.attackMs || 1500, 1500);
  }
  if (!Number.isFinite(mob.stunUntil) || mob.stunUntil > now + 15000) {
    mob.stunUntil = 0;
  }

  const isIndoorMode = opts && typeof opts.isIndoor === "boolean"
    ? opts.isIndoor
    : (typeof window !== "undefined" && window.state?.aiMode === "indoor");

  const rawDist = Number.isFinite(dist) ? dist : distMeters(mob.lat, mob.lng, tgt.lat, tgt.lng);
  const nav = resolveNavGoal(mob, tgt, rawDist, now, isIndoorMode);
  const curDist = nav.dist;
  const bearToTgt = curDist > 0.15
    ? bearingDeg(mob.lat, mob.lng, nav.lat, nav.lng)
    : normDeg((typeof mob.heading === "number" ? mob.heading : 0));
  const lookBear = rawDist > 0.15
    ? bearingDeg(mob.lat, mob.lng, tgt.lat, tgt.lng)
    : bearToTgt;
  const awayBear = normDeg(bearToTgt + 180);

  const isIndoorOrClose = isIndoorMode || rawDist < 10;

  const isZombie = Boolean(mob.isZombie || String(mob.kind || "").startsWith("z_"));
  const isRangedZombie = isZombie && mob.kind === "z_spitter";
  const isMeleeZombie = isZombie && !isRangedZombie;
  const isSuicideUnit = Boolean(mob.isSuicide || mob.isBloater || mob.kind === "z_bloater" || mob.kind === "z_bomber");

  const minStandoff = isMeleeZombie
    ? ZOMBIE_MELEE_STANDOFF_M
    : (isSuicideUnit ? SUICIDE_STANDOFF_M : MIN_MOB_STANDOFF_M);

  // 保底射程大於最小交戰距離，杜絕近戰或突擊單位永遠被推在射程外無法攻擊
  if (!Number.isFinite(mob.range) || mob.range < minStandoff + 0.8) {
    mob.range = Number((minStandoff + 1.0).toFixed(1));
  }

  const turnRate = mob.riot ? 36 : (mob.isFlying ? 170 : (mob.isZigzag || isMeleeZombie ? 150 : 95));
  const curFacing = typeof mob.heading === "number" ? mob.heading : lookBear;
  const nextFacing = normDeg(curFacing + clamp(diffDeg(lookBear, curFacing), -turnRate * safeDt, turnRate * safeDt));
  mob.heading = nextFacing;
  mob.facing = nextFacing;

  if (now >= (mob.nextStrafeAt || 0)) {
    mob.strafeDir = (mob.strafeDir || 1) * -1;
    mob.nextStrafeAt = now + (
      mob.isZigzag
        ? (isIndoorOrClose ? 1600 + Math.random() * 900 : 1100 + Math.random() * 700)
        : 2200 + Math.random() * 2200
    );
  }

  // 玩家衝近或直接跑過生物身旁時，生物僅停步警戒並面向玩家，絕不依玩家座標瞬移推開（否則會看似跟著玩家滑行）
  if (!nav.usingCover && rawDist < minStandoff) {
    mob.dispLat = mob.lat;
    mob.dispLng = mob.lng;
    return;
  }

  let speed = mob.speedMps || 1.4;
  if (mob.isBoss && mob.enraged) speed *= 1.25;
  let moveBearing = bearToTgt;
  const defaultPref = isRangedZombie ? 15 : (mob.preferredRange || 18);
  const pref = Math.max(minStandoff + 1.2, Math.min(defaultPref, Math.max(minStandoff + 1.2, mob.range - 2)));

  // 遠程單位採用「駐點射擊 (82%)／短暫側移換位 (18%)」節奏，徹底避免黏著玩家移動
  if (!mob._holdUntil || now >= mob._holdUntil) {
    mob._holdingGround = Math.random() < 0.82;
    mob._holdUntil = now + (mob._holdingGround ? 3400 + Math.random() * 2600 : 1100 + Math.random() * 800);
  }

  if (nav.usingCover) {
    moveBearing = bearToTgt;
    speed *= 1.0;
  } else if (isSuicideUnit) {
    moveBearing = bearToTgt;
  } else if (isMeleeZombie) {
    const engageDist = Math.max(minStandoff + 0.3, Math.min(mob.range - 0.5, 3.4));
    if (curDist > engageDist) {
      moveBearing = bearToTgt;
    } else {
      // 已進入近戰咬擊距離：原地站定揮擊，避免繞著玩家打轉
      mob.dispLat = mob.lat;
      mob.dispLng = mob.lng;
      return;
    }
  } else if (mob.isZigzag) {
    if (curDist > 6.5) moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * (isIndoorOrClose ? 18 : 28));
    else if (curDist >= 3.8) { moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 75); speed *= isIndoorOrClose ? 0.32 : 0.48; }
    else {
      mob.dispLat = mob.lat;
      mob.dispLng = mob.lng;
      return;
    }
  } else if (curDist <= Math.max(pref * 1.15, (mob.range || 24) * 0.78)) {
    // 已在有效射程內：大多數時間原地固守架槍，僅偶爾小幅側移換位，讓玩家跑近／跑過／跑遠具真實空間距離感
    if (mob._holdingGround) {
      mob.dispLat = mob.lat;
      mob.dispLng = mob.lng;
      return;
    }
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * 88);
    speed *= isIndoorOrClose ? 0.34 : 0.45;
  } else if (mob.kind === "flanker" || mob.kind === "drone" || mob.isStealth) {
    moveBearing = normDeg(bearToTgt + (mob.strafeDir || 1) * (isIndoorOrClose ? 18 : 28));
  }

  const stepDist = speed * safeDt;
  if (stepDist <= 0.0005) {
    mob.dispLat = mob.lat;
    mob.dispLng = mob.lng;
    return;
  }
  const tryBearings = [
    moveBearing,
    normDeg(bearToTgt - (mob.strafeDir || 1) * 90),
    normDeg(bearToTgt + (mob.strafeDir || 1) * 65),
    bearToTgt,
    site ? bearingDeg(mob.lat, mob.lng, site.centerLat ?? site.lat, site.centerLng ?? site.lng) : awayBear,
  ];

  // 若地面敵軍在 PC 3D 世界或 OSM 輪廓中意外落於建築物內部，優先推出或吸附至最近戶外道路，避免卡牆隱形
  if (!isIndoorMode && !mob.isFlying && (isPointInsidePcBuilding3D(mob.lat, mob.lng, 0.85) || isPointInsideAnyBuilding(mob.lat, mob.lng))) {
    const pushed = pushOutOfPcBuildings3D(mob.lat, mob.lng, tgt.lat, tgt.lng);
    if (pushed.pushed && !isPointInsideAnyBuilding(pushed.lat, pushed.lng)) {
      mob.lat = pushed.lat;
      mob.lng = pushed.lng;
      mob.dispLat = pushed.lat;
      mob.dispLng = pushed.lng;
    } else {
      const roadSnap = snapToNearestRoadOutsideBuildings(mob.lat, mob.lng, 75);
      if (roadSnap && Number.isFinite(roadSnap.lat)) {
        mob.lat = roadSnap.lat;
        mob.lng = roadSnap.lng;
        mob.dispLat = roadSnap.lat;
        mob.dispLng = roadSnap.lng;
      }
    }
  }

  let moved = false;
  for (let i = 0; i < tryBearings.length; i++) {
    const candidate = offsetLatLng(mob.lat, mob.lng, stepDist, tryBearings[i]);
    if (!nav.usingCover && distMeters(candidate.lat, candidate.lng, tgt.lat, tgt.lng) < minStandoff) continue;
    if (!isIndoorMode && !mob.isFlying && !nav.usingCover
      && (isPointInsideAnyBuilding(candidate.lat, candidate.lng) || isPointInsidePcBuilding3D(candidate.lat, candidate.lng, 1.15))) {
      continue;
    }
    if (isInsideSiteBounds(candidate, site)) {
      mob.lat = candidate.lat;
      mob.lng = candidate.lng;
      if (i === 1) mob.strafeDir = (mob.strafeDir || 1) * -1;
      moved = true;
      break;
    }
  }

  if (!moved) {
    mob.strafeDir = (mob.strafeDir || 1) * -1;
    const fallback = offsetLatLng(mob.lat, mob.lng, stepDist * 0.5, lookBear);
    if (
      (nav.usingCover || distMeters(fallback.lat, fallback.lng, tgt.lat, tgt.lng) >= minStandoff)
      && (isIndoorMode || mob.isFlying
        || (!isPointInsideAnyBuilding(fallback.lat, fallback.lng) && !isPointInsidePcBuilding3D(fallback.lat, fallback.lng, 1.15)))
    ) {
      mob.lat = fallback.lat;
      mob.lng = fallback.lng;
    }
  }
  mob.dispLat = mob.lat;
  mob.dispLng = mob.lng;
}

export function stepSpecialMobBehaviors(state, now, hooks = {}) {
  const mobs = state?.dungeonEnemies;
  if (!Array.isArray(mobs) || mobs.length === 0) return;
  const playerAlive = now >= (state.deadUntil || 0) && !(state.inDungeon && state.dungeon?.spectating);
  const playerProtected = Boolean(state.shieldOn || state.vehicleShieldOn || now < (state.forcedShieldUntil || 0));
  const isIndoor = state?.aiMode === "indoor";
  const playerFloor = Math.round(Number(state?.floor ?? 1));
  const hasPlayerCoord = Number.isFinite(state?.lat) && Number.isFinite(state?.lng);

  for (const mob of mobs) {
    if (!mob) continue;
    const mobFloor = Math.round(Number(mob.floor ?? 1));

    if (mob.hp <= 0 && mob.chainBlastM > 0 && !mob._chainBlasted) {
      mob._chainBlasted = true;
      hooks.playTone?.("explosion");
      let hitCount = 0;
      if (Number.isFinite(mob.lat) && Number.isFinite(mob.lng)) {
        mobs.forEach((other) => {
          if (!other || other.id === mob.id || other.hp <= 0) return;
          if (!Number.isFinite(other.lat) || !Number.isFinite(other.lng)) return;
          if (isIndoor && Math.round(Number(other.floor ?? 1)) !== mobFloor) return;
          const d = distMeters(mob.lat, mob.lng, other.lat, other.lng);
          if (d <= mob.chainBlastM) {
            other.hp = Math.max(0, other.hp - 65);
            hitCount += 1;
          }
        });
      }
      if (hitCount > 0) hooks.showToast?.(`爆裂衝鋒兵殉爆！連鎖重創周圍 ${hitCount} 名敵軍！`, 2000);
      continue;
    }

    // 自爆毒屍 (isBloater) 由 zombie_mode.js 的 stepZombieBehaviors 專屬處理；室內嚴格限定同樓層觸發自爆
    if (mob.hp > 0 && mob.isSuicide && !mob.isBloater && playerAlive && !playerProtected && hasPlayerCoord && now >= (mob.stunUntil || 0)) {
      if (!Number.isFinite(mob.lat) || !Number.isFinite(mob.lng)) continue;
      if (isIndoor && mobFloor !== playerFloor) continue;
      const d = distMeters(mob.lat, mob.lng, state.lat, state.lng);
      const triggerR = Math.max(mob.range || 5.5, 4.5);
      if (d <= triggerR) {
        mob.hp = 0;
        mob._chainBlasted = true;
        hooks.playTone?.("explosion");
        hooks.onPlayerHit?.(mob.dmg || 38, `${mob.name}自爆`, "torso", { isExplosive: true, isPve: true });
      }
    }
  }
}

export function serializeMobs(mobs) {
  return (mobs || []).filter((m) => m && m.hp > 0).map((m) => ({
    id: m.id, kind: m.kind, code: m.code, name: m.name, tier: m.tier || 1,
    lat: Number((Number(m.lat) || 0).toFixed(6)),
    lng: Number((Number(m.lng) || 0).toFixed(6)),
    floor: m.floor || 1,
    heading: Math.round(m.heading || 0),
    hp: Math.round(m.hp),
    maxHp: Math.round(m.maxHp || m.hp),
    armor: Math.round(m.armor || 0),
    maxArmor: Math.round(m.maxArmor || 0),
    riot: Boolean(m.riot),
    isBoss: Boolean(m.isBoss),
    enraged: Boolean(m.enraged),
    chargeEndAt: m.chargeEndAt || 0,
    stunUntil: m.stunUntil || 0,
  }));
}

export function deserializeMobs(rawList, prevList = []) {
  const prevMap = new Map((prevList || []).map((m) => [m.id, m]));
  return (rawList || []).map((r) => {
    const prev = prevMap.get(r.id);
    const arch = MOB_ARCHETYPES[r.kind] || null;
    const isZombie = Boolean(prev?.isZombie || String(r.kind || "").startsWith("z_"));
    return {
      ...r,
      appearance: prev?.appearance || (!r.isBoss && !isZombie ? generateAppearanceFromSeed(r.id) : undefined),
      facing: typeof r.heading === "number" ? r.heading : 0,
      riotActive: Boolean(r.riot),
      isFlying: Boolean(prev?.isFlying ?? arch?.isFlying),
      isLow: Boolean(prev?.isLow ?? arch?.isLow),
      isStealth: Boolean(prev?.isStealth ?? arch?.isStealth),
      isJuggernaut: Boolean(prev?.isJuggernaut ?? arch?.isJuggernaut),
      isJammer: Boolean(prev?.isJammer ?? arch?.isJammer),
      isFlamer: Boolean(prev?.isFlamer ?? arch?.isFlamer),
      isSuicide: Boolean(prev?.isSuicide ?? arch?.isSuicide),
      antiArmor: Boolean(prev?.antiArmor ?? arch?.antiArmor ?? r.kind === "z_acid_crusher"),
      antiAir: Boolean(prev?.antiAir ?? arch?.antiAir ?? r.kind === "z_bone_spitter"),
      vehDmgMult: Number(prev?.vehDmgMult ?? arch?.vehDmgMult ?? (r.kind === "z_acid_crusher" ? 2.2 : 1)),
      lockMs: Number(prev?.lockMs ?? arch?.lockMs ?? 0),
      maxTargetAltM: Number(prev?.maxTargetAltM ?? arch?.maxTargetAltM ?? (r.kind === "z_bone_spitter" ? 60 : 0)),
      faction: prev?.faction || arch?.faction || (isZombie ? "zombie" : ""),
      isZombie,
      isBloater: Boolean(prev?.isBloater || r.kind === "z_bloater"),
      lastAttackAt: prev?.lastAttackAt || 0,
      dispLat: prev ? prev.dispLat : r.lat,
      dispLng: prev ? prev.dispLng : r.lng,
    };
  });
}

export function rollRandomDropItems(minCount = 1, maxCount = 2) {
  const totalW = DUNGEON_DROP_POOL.reduce((s, it) => s + it.weight, 0);
  const count = minCount + Math.floor(Math.random() * Math.max(1, maxCount - minCount + 1));
  const out = [];
  for (let i = 0; i < count; i++) {
    let roll = Math.random() * totalW;
    let picked = DUNGEON_DROP_POOL[0];
    for (const item of DUNGEON_DROP_POOL) {
      roll -= item.weight;
      if (roll <= 0) {
        picked = item;
        break;
      }
    }
    out.push({ id: picked.id, name: picked.name, icon: picked.icon });
  }
  return out;
}
