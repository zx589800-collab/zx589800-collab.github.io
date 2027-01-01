// ==========================================================
// GLOBAL AR HUNT V12 - 喪屍模式：5 大喪屍、母巢 3 型態、輕／重度感染區定義、同層防穿牆毒爆與鄉鎮 12H 1.5km 固定隨機據點 (zombie_mode.js)
// 1. 補齊 V11.5 輕／重度感染區規格 (ZOMBIE_INFECTION_LEVELS)：12H 隨機據點／喪屍潮為輕度 (180秒濾毒罐、-3 HP/s)，26 處固定據點為重度 (90秒濾毒罐、-6 HP/s)
// 2. 母巢階段圖示全面改為原創像素鍵值 (px:shield / px:biohazard / px:flame)，通知文字移除 Emoji 維持純淨繁中
// 3. 保留 0.06° 鄉鎮市區固定地理格 12H 隨機據點、室內嚴格同樓層毒爆／毒霧封堵與道路／門口 ±1 樓座標接口
// ==========================================================
import { clamp, normDeg, distMeters, offsetLatLng } from "./utils.js?v=12.0";
import { getEquippedSkinMeta } from "./skins_data.js?v=12.0";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;
const TOWNSHIP_GRID_DEG = 0.06; // 約 6.6km x 6.0km，對應台灣各市（區）／鄉鎮尺度

export const FIXED_NEST_UNLOCK_KILLS = 80;        // 固定據點累積擊殺 80 隻解鎖母巢護膜
export const RANDOM_ZOMBIE_RADIUS_M = 1500;       // 12H 隨機喪屍據點半徑 1.5 公里
export const RANDOM_ZOMBIE_CLEAR_GOAL = 2500;     // 12H 隨機據點合作清剿目標擊殺數（千隻以上、萬隻以內平衡點）
export const RANDOM_ZOMBIE_AVOID_SITE_M = 300;    // 隨機中心點與公園／固定據點最小避讓距離

export const ZOMBIE_INFECTION_LEVELS = {
  light: {
    id: "light",
    label: "輕度感染區",
    filterDurationSec: 180,
    filterDrainPctPerSec: 100 / 180,
    unmaskedDps: 3,
    fogColor: "#22c55e",
  },
  heavy: {
    id: "heavy",
    label: "重度感染區",
    filterDurationSec: 90,
    filterDrainPctPerSec: 100 / 90,
    unmaskedDps: 6,
    fogColor: "#a855f7",
  },
};

export const NEST_PHASE_META = {
  dormant: {
    id: "dormant",
    icon: "px:shield",
    label: "休眠孵化期",
    shortLabel: "護膜無敵",
    color: "#a855f7",
    invulnerable: true,
    dmgTakenMult: 0,
    toxicIntervalMs: 0,
    summonIntervalMs: 0,
  },
  awakened: {
    id: "awakened",
    icon: "px:biohazard",
    label: "覺醒防禦期",
    shortLabel: "覺醒毒霧",
    color: "#22c55e",
    invulnerable: false,
    dmgTakenMult: 1.0,
    toxicIntervalMs: 12000,
    summonIntervalMs: 13000,
  },
  enraged: {
    id: "enraged",
    icon: "px:flame",
    label: "狂暴核心暴露期",
    shortLabel: "核心外露",
    color: "#ef4444",
    invulnerable: false,
    dmgTakenMult: 1.35,
    toxicIntervalMs: 8500,
    summonIntervalMs: 9500,
  },
};

export const ZOMBIE_ARCHETYPES = {
  z_walker: {
    kind: "z_walker", name: "感染行屍", hp: 115, armor: 10, dmg: 12,
    range: 4.5, preferredRange: 3.2, attackMs: 1400, speedMps: 1.25, minWave: 1,
  },
  z_runner: {
    kind: "z_runner", name: "狂奔喪屍", hp: 92, armor: 0, dmg: 14,
    range: 4.2, preferredRange: 3.0, attackMs: 1100, speedMps: 2.65, minWave: 1,
  },
  z_spitter: {
    kind: "z_spitter", name: "毒液噴吐者", hp: 108, armor: 15, dmg: 16,
    range: 28, preferredRange: 17, attackMs: 2250, speedMps: 1.35, minWave: 2, isToxic: true,
  },
  z_bloater: {
    kind: "z_bloater", name: "自爆毒屍", hp: 185, armor: 40, dmg: 34,
    range: 5.0, preferredRange: 2.5, attackMs: 1550, speedMps: 1.55, minWave: 2,
    isToxic: true, isBloater: true, isSuicide: true,
  },
  z_brute: {
    kind: "z_brute", name: "重裝暴君", hp: 560, armor: 260, dmg: 32,
    range: 5.5, preferredRange: 3.6, attackMs: 1700, speedMps: 1.75, minWave: 3, isBoss: true,
  },
  z_acid_crusher: {
    kind: "z_acid_crusher", name: "酸液碎甲巨屍", hp: 420, armor: 180, dmg: 28,
    range: 22, preferredRange: 11, attackMs: 2100, speedMps: 1.65, minWave: 2,
    isToxic: true, antiArmor: true, vehDmgMult: 2.2, faction: "zombie",
  },
  z_bone_spitter: {
    kind: "z_bone_spitter", name: "骨刺防空吐射屍", hp: 210, armor: 65, dmg: 24,
    range: 85, preferredRange: 34, attackMs: 2200, speedMps: 1.3, minWave: 2,
    isToxic: true, antiAir: true, maxTargetAltM: 60, faction: "zombie",
  },
  z_nest: {
    kind: "z_nest", name: "喪屍母巢", hp: 7500, armor: 2400, dmg: 36,
    range: 55, preferredRange: 0, attackMs: 2800, speedMps: 0, minWave: 1,
    isBoss: true, isNest: true, isToxic: true,
  },
};

let zSeq = 1;

function hashStr(str) {
  const s = String(str || "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ── 12H 隨機喪屍據點時段資訊（00:00~12:00 / 12:00~00:00，台灣時區 UTC+8） ──
export function getRandomZombieWindowInfo(now = Date.now()) {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const localMs = safeNow + TZ_OFFSET_MS;
  const dayIdx = Math.floor(localMs / 86400000);
  const posInDay = ((localMs % 86400000) + 86400000) % 86400000;
  const slotIdx = posInDay < HALF_DAY_MS ? 0 : 1;
  const d = new Date(localMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  const windowKey = `${y}${m}${day}_${slotIdx}`;

  const startLocalMs = dayIdx * 86400000 + slotIdx * HALF_DAY_MS;
  const endLocalMs = startLocalMs + HALF_DAY_MS;
  const startAt = startLocalMs - TZ_OFFSET_MS;
  const expiresAt = endLocalMs - TZ_OFFSET_MS;
  const remainMs = Math.max(0, expiresAt - safeNow);
  const label = slotIdx === 0 ? "00:00–12:00" : "12:00–00:00";

  return { windowKey, dayIdx, slotIdx, startAt, expiresAt, remainMs, label };
}

function getTownshipGridInfo(lat, lng) {
  const safeLat = Number.isFinite(lat) ? lat : 23.9739;
  const safeLng = Number.isFinite(lng) ? lng : 121.6015;
  const gx = Math.floor(safeLat / TOWNSHIP_GRID_DEG);
  const gy = Math.floor(safeLng / TOWNSHIP_GRID_DEG);
  const centerLat = (gx + 0.5) * TOWNSHIP_GRID_DEG;
  const centerLng = (gy + 0.5) * TOWNSHIP_GRID_DEG;
  return { gx, gy, key: `tw_${gx}_${gy}`, centerLat, centerLng };
}

// ── 依「市（區）／鄉鎮固定地理格＋12H 時段」隨機生成 1.5km 據點（絕不以玩家座標為中心） ──
export function buildRandomZombieZone(playerLat, playerLng, opts = {}) {
  const now = Number(opts.now || Date.now());
  const win = getRandomZombieWindowInfo(now);
  const grid = getTownshipGridInfo(playerLat, playerLng);
  const seed = hashStr(`rz_v11_5_township_${grid.key}_${win.windowKey}`);
  const avoidSites = Array.isArray(opts.avoidSites) ? opts.avoidSites : [];

  const isTooCloseToAvoid = (lat, lng) => {
    for (let i = 0; i < avoidSites.length; i++) {
      const s = avoidSites[i];
      if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
      if (distMeters(lat, lng, s.lat, s.lng) < RANDOM_ZOMBIE_AVOID_SITE_M) return true;
    }
    return false;
  };

  let pickedLat = grid.centerLat;
  let pickedLng = grid.centerLng;

  // 從該鄉鎮市區固定格中心隨機偏移 250m~2100m（避開公園／固定據點中心 300m），完全不依賴玩家位置
  for (let attempt = 0; attempt < 16; attempt++) {
    const h = hashStr(`${seed}_try_${attempt}`);
    const bear = h % 360;
    const distM = 250 + ((h >>> 9) % 1850);
    const pt = offsetLatLng(grid.centerLat, grid.centerLng, distM, bear);
    if (!isTooCloseToAvoid(pt.lat, pt.lng)) {
      pickedLat = pt.lat;
      pickedLng = pt.lng;
      break;
    }
  }

  const zoneDocId = `rz_${grid.key}_${win.windowKey}`;
  return {
    id: zoneDocId,
    zoneId: zoneDocId,
    zoneType: "random_zombie",
    infectionSeverity: "light",
    townshipKey: grid.key,
    name: `區域喪屍清剿 (${win.label})`,
    category: "12H 輕度感染 · 1.5km 合作 PvE（禁 PvP）",
    lat: Number(pickedLat.toFixed(6)),
    lng: Number(pickedLng.toFixed(6)),
    radiusM: RANDOM_ZOMBIE_RADIUS_M,
    clearGoal: RANDOM_ZOMBIE_CLEAR_GOAL,
    windowKey: win.windowKey,
    windowLabel: win.label,
    startAt: win.startAt,
    expiresAt: win.expiresAt,
    isRandomZombieZone: true,
    hasBuildingAnchor: false,
  };
}

// ── 喪屍母巢階段判斷與建立 ──
export function resolveNestPhase(nest, totalKills = 0, unlockKills = FIXED_NEST_UNLOCK_KILLS) {
  if (!nest) return NEST_PHASE_META.dormant;
  if (totalKills < unlockKills) return NEST_PHASE_META.dormant;
  const ratio = nest.maxHp > 0 ? (nest.hp / nest.maxHp) : 0;
  if (ratio <= 0.35) return NEST_PHASE_META.enraged;
  return NEST_PHASE_META.awakened;
}

export function createZombieNestMob(siteLat, siteLng, teamCount = 1, floor = 1, now = Date.now(), unlockKills = FIXED_NEST_UNLOCK_KILLS) {
  const cfg = ZOMBIE_ARCHETYPES.z_nest;
  const scale = 1 + Math.max(0, Math.floor(Number(teamCount || 1)) - 1) * 0.35;
  const maxHp = Math.round(cfg.hp * scale);
  const maxArmor = Math.round(cfg.armor * scale);
  const safeLat = Number.isFinite(siteLat) ? siteLat : 23.9739;
  const safeLng = Number.isFinite(siteLng) ? siteLng : 121.6015;
  const safeFloor = Number.isFinite(floor) ? Math.round(floor) : 1;

  return {
    id: `znest_${Date.now().toString(36)}_${zSeq++}`,
    kind: "z_nest",
    isZombie: true,
    isZombieHordeMob: false,
    isNest: true,
    isBoss: true,
    isToxic: true,
    tier: 6,
    name: cfg.name,
    nestPhase: "dormant",
    unlockKills,
    lat: safeLat,
    lng: safeLng,
    dispLat: safeLat,
    dispLng: safeLng,
    floor: safeFloor,
    heading: 0,
    facing: 0,
    hp: maxHp,
    maxHp,
    armor: maxArmor,
    maxArmor,
    dmg: cfg.dmg,
    range: cfg.range,
    preferredRange: 0,
    attackMs: cfg.attackMs,
    speedMps: 0,
    nextAttackAt: now + 3500,
    lastAttackAt: 0,
    nextToxicAt: now + 10000,
    nextSummonAt: now + 12000,
    stunUntil: 0,
    exploded: false,
  };
}

// ── 貢獻計分與合作清剿獎勵分配（依擊殺數 × 怪物階級 / 傷害貢獻比例） ──
export function calcZombieContributionScore(mob) {
  if (!mob) return 10;
  const tier = clamp(Number(mob.tier || 1), 1, 7);
  if (mob.isNest) return 120;
  if (mob.isBoss) return tier * 30;
  if (mob.isBloater || mob.isToxic) return tier * 15;
  return tier * 10;
}

export function calcCoopClearReward(myScore, totalScore, basePool = { coins: 420, pts: 60 }) {
  const mine = Math.max(0, Number(myScore || 0));
  const total = Math.max(mine, Number(totalScore || 0));
  if (mine <= 0 || total <= 0) return { ratio: 0, coins: 0, pts: 0, partsCount: 0 };
  const ratio = clamp(mine / total, 0.05, 1.0);
  const coins = Math.max(45, Math.round((basePool.coins || 420) * (0.25 + ratio * 0.75)));
  const pts = Math.max(8, Math.round((basePool.pts || 60) * (0.25 + ratio * 0.75)));
  const partsCount = ratio >= 0.35 ? 4 : (ratio >= 0.15 ? 3 : 2);
  return { ratio, coins, pts, partsCount };
}

export function createZombieMob(kind, centerLat, centerLng, wave = 1, floor = 1, now = Date.now(), idx = 0, opts = null) {
  const cfg = ZOMBIE_ARCHETYPES[kind] || ZOMBIE_ARCHETYPES.z_walker;
  const waveScale = 1 + Math.max(0, wave - 1) * 0.16;
  const tier = clamp(Math.ceil(wave / 2) + (cfg.isBoss ? 1 : 0), 1, 7);
  const bear = normDeg(Math.random() * 360);
  const dist = cfg.kind === "z_spitter" ? (16 + Math.random() * 10) : (14 + Math.random() * 14);
  const safeLat = Number.isFinite(centerLat) ? centerLat : 23.9739;
  const safeLng = Number.isFinite(centerLng) ? centerLng : 121.6015;
  const pos = (opts?.fixedPos && Number.isFinite(opts.fixedPos.lat) && Number.isFinite(opts.fixedPos.lng))
    ? { lat: opts.fixedPos.lat, lng: opts.fixedPos.lng }
    : offsetLatLng(safeLat, safeLng, dist, bear);
  const spawnFloor = Number.isFinite(opts?.floor) ? Math.round(opts.floor) : (Number.isFinite(floor) ? Math.round(floor) : 1);

  const hm = opts?.heavyMult || null;
  const maxHp = Math.round(cfg.hp * waveScale * (hm?.hp || 1));
  const maxArmor = Math.round((cfg.armor || 0) * waveScale * (hm?.armor || 1));
  const dmg = Math.round(cfg.dmg * (1 + Math.max(0, wave - 1) * 0.10) * (hm?.dmg || 1));

  return {
    id: `zmb_${Date.now().toString(36)}_${zSeq++}_${idx}`,
    kind: cfg.kind,
    isZombie: true,
    isZombieHordeMob: opts && typeof opts.isZombieHordeMob === "boolean" ? opts.isZombieHordeMob : true,
    isToxic: Boolean(cfg.isToxic),
    isBloater: Boolean(cfg.isBloater),
    isSuicide: Boolean(cfg.isSuicide || cfg.isBloater),
    isBoss: Boolean(cfg.isBoss),
    antiArmor: Boolean(cfg.antiArmor),
    antiAir: Boolean(cfg.antiAir),
    vehDmgMult: Number(cfg.vehDmgMult || 1),
    maxTargetAltM: Number(cfg.maxTargetAltM || 0),
    faction: cfg.faction || "zombie",
    tier,
    name: cfg.name,
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    floor: spawnFloor,
    heading: normDeg(bear + 180),
    facing: normDeg(bear + 180),
    hp: maxHp,
    maxHp,
    armor: maxArmor,
    maxArmor,
    dmg,
    range: cfg.range,
    preferredRange: cfg.preferredRange || 3.2,
    attackMs: cfg.attackMs,
    speedMps: cfg.speedMps,
    nextAttackAt: now + 1500 + (idx % 8) * 260,
    lastAttackAt: 0,
    stunUntil: 0,
    exploded: false,
  };
}

export function buildZombieWaveMobs(wave, centerLat, centerLng, floor = 1, now = Date.now(), opts = null) {
  const w = Math.max(1, Math.floor(wave));
  const isDungeonHorde = Boolean(opts?.hordeMode);
  let count = isDungeonHorde
    ? clamp(16 + w * 2, 18, 32)
    : clamp(8 + w * 2, 10, 18);
  if (Number.isFinite(opts?.maxCount) && opts.maxCount > 0) {
    count = Math.min(count, Math.max(6, Math.floor(opts.maxCount)));
  }

  const pool = isDungeonHorde
    ? ["z_walker", "z_walker", "z_runner", "z_runner", "z_spitter", "z_bloater", "z_acid_crusher", "z_bone_spitter"]
    : ["z_walker", "z_walker", "z_runner"];
  if (!isDungeonHorde && w >= 2) pool.push("z_spitter", "z_bloater", "z_acid_crusher", "z_bone_spitter");
  if (w >= 3) pool.push("z_runner", "z_spitter", "z_bloater", "z_acid_crusher", "z_bone_spitter");

  const makeOne = (kind, idx) => {
    const custom = typeof opts?.pickSpawnPos === "function" ? opts.pickSpawnPos(kind, idx) : null;
    return createZombieMob(kind, centerLat, centerLng, w, floor, now, idx, {
      fixedPos: custom && Number.isFinite(custom.lat) && Number.isFinite(custom.lng) ? custom : null,
      floor: custom && Number.isFinite(custom.floor) ? custom.floor : floor,
      isZombieHordeMob: opts?.isZombieHordeMob,
      heavyMult: opts?.heavyMult || null,
    });
  };

  const list = [];
  if (isDungeonHorde) {
    const bruteCount = opts?.heavyMult ? clamp(1 + Math.floor(w / 2), 1, 3) : (w % 2 === 0 ? 2 : 1);
    for (let b = 0; b < bruteCount && list.length < count; b++) {
      list.push(makeOne("z_brute", list.length));
    }
  } else if (w % 3 === 0) {
    list.push(makeOne("z_brute", 0));
  }
  while (list.length < count) {
    const kind = pool[Math.floor(Math.random() * pool.length)];
    list.push(makeOne(kind, list.length));
  }
  return list;
}

// ── 喪屍與喪屍母巢特殊行為（室內嚴格同樓層才觸發毒爆與毒霧） ──
export function stepZombieBehaviors(state, now, callbacks = {}) {
  if (!state || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  const skinMeta = getEquippedSkinMeta(state);
  const skinResist = Number(skinMeta?.perk?.toxinResist || 0);
  const medalResist = Number(state.medalPerks?.toxinResist || 0);
  const toxinResist = clamp(skinResist + medalResist, 0, 0.75);
  const sharedKills = Number(callbacks.sharedKills ?? state.dungeon?.sharedKills ?? 0);
  const isIndoor = state.aiMode === "indoor";
  const playerFloor = Math.round(Number(state.floor || 1));
  const playerPosOk = Number.isFinite(state.lat) && Number.isFinite(state.lng);
  const spawnList = [];

  for (const mob of state.dungeonEnemies) {
    if (!mob || !mob.isZombie) continue;
    const mobFloor = Math.round(Number(mob.floor ?? 1));
    const sameFloor = !isIndoor || mobFloor === playerFloor;

    // A) 喪屍母巢 3 階段狀態機與毒霧／增援技能
    if (mob.isNest && mob.hp > 0) {
      const nextMeta = resolveNestPhase(mob, sharedKills, mob.unlockKills || FIXED_NEST_UNLOCK_KILLS);
      const prevPhase = mob.nestPhase || "dormant";
      mob.nestPhase = nextMeta.id;
      mob.invulnerable = nextMeta.invulnerable;
      mob.dmgTakenMult = nextMeta.dmgTakenMult;

      if (prevPhase !== nextMeta.id) {
        if (nextMeta.id === "awakened") {
          callbacks.playTone?.("npc");
          callbacks.showToast?.("喪屍母巢護膜已破裂！進入【覺醒防禦期】，可開始集火母巢！", 3200);
        } else if (nextMeta.id === "enraged") {
          callbacks.playTone?.("explosion");
          callbacks.showToast?.("喪屍母巢進入【狂暴核心暴露期】！弱點外露（傷害 +35%），小心高頻毒霧！", 3200);
        }
      }

      if (nextMeta.id !== "dormant") {
        const mobLat = mob.dispLat ?? mob.lat;
        const mobLng = mob.dispLng ?? mob.lng;
        const mobPosOk = Number.isFinite(mobLat) && Number.isFinite(mobLng);
        const dist = (playerPosOk && mobPosOk) ? distMeters(state.lat, state.lng, mobLat, mobLng) : Infinity;

        if (now >= (mob.nextToxicAt || 0)) {
          mob.nextToxicAt = now + nextMeta.toxicIntervalMs;
          if (mobPosOk && Array.isArray(state.smokes)) {
            state.smokes.push({ lat: mobLat, lng: mobLng, endAt: now + 6500 });
          }
          if (sameFloor && dist <= (mob.range || 55) && now >= (state.deadUntil || 0)) {
            const raw = nextMeta.id === "enraged" ? 36 : 24;
            const finalDmg = Math.max(1, Math.round(raw * (1 - toxinResist)));
            callbacks.onPlayerHit?.(finalDmg, "喪屍母巢防空毒孢", "torso", { isExplosive: true, isPve: true });
            callbacks.showToast?.(
              toxinResist > 0
                ? `母巢噴發防空劇毒孢子！抗毒減傷 -${Math.round(toxinResist * 100)}%`
                : "喪屍母巢噴發防空劇毒孢子霧！",
              1800
            );
          }
        }

        const aliveNormal = state.dungeonEnemies.filter((m) => m && m.hp > 0 && !m.isNest).length;
        if (mobPosOk && now >= (mob.nextSummonAt || 0) && aliveNormal < 26) {
          mob.nextSummonAt = now + nextMeta.summonIntervalMs;
          const cnt = Math.min(28 - aliveNormal, nextMeta.id === "enraged" ? 8 : 5);
          const kinds = ["z_runner", "z_bloater", "z_spitter", "z_walker", "z_brute"];
          for (let i = 0; i < cnt; i++) {
            const k = (nextMeta.id === "enraged" && i === 0) ? "z_brute" : kinds[i % 4];
            const pos = offsetLatLng(mobLat, mobLng, 18 + Math.random() * 44, Math.random() * 360);
            const add = createZombieMob(k, mobLat, mobLng, nextMeta.id === "enraged" ? 5 : 3, mobFloor, now, i, {
              fixedPos: pos,
              isZombieHordeMob: false,
              heavyMult: { hp: 1.45, armor: 1.50, dmg: 1.35 },
            });
            spawnList.push(add);
          }
        }
      }
      continue;
    }

    // B) 自爆毒屍貼近／死亡毒爆（室內嚴格限定同樓層）
    if (!mob.isBloater || mob.exploded) continue;
    const mobLat = mob.dispLat ?? mob.lat;
    const mobLng = mob.dispLng ?? mob.lng;
    const mobPosOk = Number.isFinite(mobLat) && Number.isFinite(mobLng);
    const dist = (playerPosOk && mobPosOk) ? distMeters(state.lat, state.lng, mobLat, mobLng) : Infinity;
    const proximityTrigger = sameFloor && mob.hp > 0 && now >= (mob.stunUntil || 0) && dist <= 4.2;
    const shouldExplode = mob.hp <= 0 || proximityTrigger;
    if (!shouldExplode) continue;

    mob.exploded = true;
    mob.hp = 0;
    callbacks.playTone?.("explosion");

    if (mobPosOk && Array.isArray(state.explosions)) {
      state.explosions.push({ lat: mobLat, lng: mobLng, startMs: now, endMs: now + 560 });
    }

    if (sameFloor && dist <= 9.5 && now >= (state.deadUntil || 0)) {
      const raw = Math.round((mob.dmg || 28) * clamp(1 - dist / 11, 0.35, 1));
      const finalDmg = Math.max(1, Math.round(raw * (1 - toxinResist)));
      callbacks.onPlayerHit?.(finalDmg, "自爆毒屍毒爆", "torso", { isExplosive: true, isPve: true });
      if (toxinResist > 0) {
        callbacks.showToast?.(`抗毒防護減免毒爆傷害 -${Math.round(toxinResist * 100)}%！`, 1600);
      } else if (proximityTrigger) {
        callbacks.showToast?.("自爆毒屍近身引爆毒霧！", 1600);
      }
    }
  }

  if (spawnList.length > 0) {
    state.dungeonEnemies.push(...spawnList);
  }
}
