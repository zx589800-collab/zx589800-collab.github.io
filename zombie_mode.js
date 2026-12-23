// ==========================================================
// GLOBAL AR HUNT V11 - 喪屍模式：5 大喪屍、固定據點母巢 3 型態與 12H 1.5km 隨機合作據點 (zombie_mode.js)
// 1. 內建行屍、狂奔喪屍、毒液噴吐者、自爆毒屍、重裝暴君 5 種喪屍 ＋ 喪屍母巢 (z_nest)
// 2. 喪屍母巢 3 階段型態：休眠孵化期（無敵護膜）→ 覺醒防禦期（毒霧＋增援）→ 狂暴核心暴露期（<35% 弱點增傷）
// 3. 12H 隨機喪屍據點（00:00~12:00 / 12:00~00:00）：半徑 1.5km、同區共識種子優先選 OSM 建物密集點、避開公園中心 300m
// 4. 支援貢獻分（擊殺數 × 怪物階級）比例分配、生化防疫官與勳章抗毒減傷 (toxinResist)
// ==========================================================
import { clamp, normDeg, distMeters, offsetLatLng } from "./utils.js?v=9.0";
import { getEquippedSkinMeta } from "./skins_data.js?v=11.0";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const HALF_DAY_MS = 12 * 60 * 60 * 1000;

export const FIXED_NEST_UNLOCK_KILLS = 12;        // 固定據點累積擊殺 12 隻解鎖母巢護膜
export const RANDOM_ZOMBIE_RADIUS_M = 1500;       // 12H 隨機喪屍據點半徑 1.5 公里
export const RANDOM_ZOMBIE_CLEAR_GOAL = 30;       // 12H 隨機據點合作清剿目標擊殺數
export const RANDOM_ZOMBIE_AVOID_SITE_M = 300;    // 隨機中心點與公園／固定據點最小避讓距離

export const NEST_PHASE_META = {
  dormant: {
    id: "dormant",
    icon: "🥚",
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
    icon: "🦠",
    label: "覺醒防禦期",
    shortLabel: "覺醒毒霧",
    color: "#22c55e",
    invulnerable: false,
    dmgTakenMult: 1.0,
    toxicIntervalMs: 14000,
    summonIntervalMs: 16000,
  },
  enraged: {
    id: "enraged",
    icon: "🔥",
    label: "狂暴核心暴露期",
    shortLabel: "核心外露",
    color: "#ef4444",
    invulnerable: false,
    dmgTakenMult: 1.35,
    toxicIntervalMs: 9500,
    summonIntervalMs: 11500,
  },
};

export const ZOMBIE_ARCHETYPES = {
  z_walker: {
    kind: "z_walker", name: "感染行屍", hp: 95, armor: 0, dmg: 10,
    range: 4.2, preferredRange: 3.2, attackMs: 1450, speedMps: 1.9, minWave: 1,
  },
  z_runner: {
    kind: "z_runner", name: "狂奔喪屍", hp: 75, armor: 0, dmg: 12,
    range: 4.0, preferredRange: 3.0, attackMs: 1150, speedMps: 4.1, minWave: 1,
  },
  z_spitter: {
    kind: "z_spitter", name: "毒液噴吐者", hp: 85, armor: 0, dmg: 13,
    range: 22, preferredRange: 15, attackMs: 2400, speedMps: 2.1, minWave: 2, isToxic: true,
  },
  z_bloater: {
    kind: "z_bloater", name: "自爆毒屍", hp: 130, armor: 20, dmg: 28,
    range: 4.8, preferredRange: 2.5, attackMs: 1600, speedMps: 2.5, minWave: 2,
    isToxic: true, isBloater: true, isSuicide: true,
  },
  z_brute: {
    kind: "z_brute", name: "重裝暴君", hp: 360, armor: 140, dmg: 24,
    range: 5.2, preferredRange: 3.6, attackMs: 1800, speedMps: 2.6, minWave: 3, isBoss: true,
  },
  z_nest: {
    kind: "z_nest", name: "喪屍母巢", hp: 2200, armor: 650, dmg: 22,
    range: 28, preferredRange: 0, attackMs: 3200, speedMps: 0, minWave: 1,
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
  const localMs = now + TZ_OFFSET_MS;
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
  const remainMs = Math.max(0, expiresAt - now);
  const label = slotIdx === 0 ? "00:00–12:00" : "12:00–00:00";

  return { windowKey, dayIdx, slotIdx, startAt, expiresAt, remainMs, label };
}

// ── 依地區代碼＋12H 時段產生共識 1.5km 隨機喪屍據點（優先取 OSM 建物密集街道點，避開公園中心 300m） ──
export function buildRandomZombieZone(playerLat, playerLng, opts = {}) {
  const now = Number(opts.now || Date.now());
  const win = getRandomZombieWindowInfo(now);
  const regionKey = String(opts.geoCell || opts.regionName || "default_zone");
  const seed = hashStr(`rz_v11_${regionKey}_${win.windowKey}`);
  const avoidSites = Array.isArray(opts.avoidSites) ? opts.avoidSites : [];
  const buildings = Array.isArray(opts.buildings) ? opts.buildings : [];

  const isTooCloseToAvoid = (lat, lng) => {
    for (let i = 0; i < avoidSites.length; i++) {
      const s = avoidSites[i];
      if (!s || !Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
      if (distMeters(lat, lng, s.lat, s.lng) < RANDOM_ZOMBIE_AVOID_SITE_M) return true;
    }
    return false;
  };

  let anchorLat = Number.isFinite(opts.cellCenterLat) ? opts.cellCenterLat : playerLat;
  let anchorLng = Number.isFinite(opts.cellCenterLng) ? opts.cellCenterLng : playerLng;
  if (!Number.isFinite(opts.cellCenterLat) && Number.isFinite(playerLat) && Number.isFinite(playerLng)) {
    anchorLat = Math.floor(playerLat * 10) / 10 + 0.05;
    anchorLng = Math.floor(playerLng * 10) / 10 + 0.05;
  }

  let pickedLat = anchorLat;
  let pickedLng = anchorLng;
  let pickedFromBuildings = false;

  // 優先從已掃描的 OSM 建物群中挑出非郊區、且避開公園中心的建物點
  if (buildings.length > 0) {
    const candidates = [];
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const bLat = Number(b?.centerLat ?? b?.lat);
      const bLng = Number(b?.centerLng ?? b?.lng);
      if (!Number.isFinite(bLat) || !Number.isFinite(bLng)) continue;
      if (distMeters(playerLat, playerLng, bLat, bLng) > RANDOM_ZOMBIE_RADIUS_M * 0.85) continue;
      if (isTooCloseToAvoid(bLat, bLng)) continue;
      candidates.push({ lat: bLat, lng: bLng });
    }
    if (candidates.length > 0) {
      const pick = candidates[seed % candidates.length];
      pickedLat = pick.lat;
      pickedLng = pick.lng;
      pickedFromBuildings = true;
    }
  }

  // 若尚無 OSM 建物快取，以固定種子在附近 320m~740m 內選點（維持半徑 1.5km 內並避開公園中心）
  if (!pickedFromBuildings && Number.isFinite(playerLat) && Number.isFinite(playerLng)) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const h = hashStr(`${seed}_try_${attempt}`);
      const bear = h % 360;
      const distM = 320 + ((h >>> 9) % 420);
      const pt = offsetLatLng(playerLat, playerLng, distM, bear);
      if (!isTooCloseToAvoid(pt.lat, pt.lng)) {
        pickedLat = pt.lat;
        pickedLng = pt.lng;
        break;
      }
    }
  }

  const zoneDocId = `rz_${regionKey.replace(/[^a-zA-Z0-9_-]/g, "_")}_${win.windowKey}`;
  return {
    id: zoneDocId,
    zoneId: zoneDocId,
    zoneType: "random_zombie",
    name: `區域喪屍清剿 (${win.label})`,
    category: "12H 隨機據點 · 1.5km 合作 PvE（禁 PvP）",
    lat: Number(pickedLat.toFixed(6)),
    lng: Number(pickedLng.toFixed(6)),
    radiusM: RANDOM_ZOMBIE_RADIUS_M,
    clearGoal: RANDOM_ZOMBIE_CLEAR_GOAL,
    windowKey: win.windowKey,
    windowLabel: win.label,
    startAt: win.startAt,
    expiresAt: win.expiresAt,
    isRandomZombieZone: true,
    hasBuildingAnchor: pickedFromBuildings,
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
    lat: siteLat,
    lng: siteLng,
    dispLat: siteLat,
    dispLng: siteLng,
    floor,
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

export function createZombieMob(kind, centerLat, centerLng, wave = 1, floor = 1, now = Date.now(), idx = 0) {
  const cfg = ZOMBIE_ARCHETYPES[kind] || ZOMBIE_ARCHETYPES.z_walker;
  const waveScale = 1 + Math.max(0, wave - 1) * 0.16;
  const tier = clamp(Math.ceil(wave / 2) + (cfg.isBoss ? 1 : 0), 1, 7);
  const bear = normDeg(Math.random() * 360);
  const dist = cfg.kind === "z_spitter" ? (16 + Math.random() * 10) : (14 + Math.random() * 14);
  const pos = offsetLatLng(centerLat, centerLng, dist, bear);

  const maxHp = Math.round(cfg.hp * waveScale);
  const maxArmor = Math.round((cfg.armor || 0) * waveScale);
  const dmg = Math.round(cfg.dmg * (1 + Math.max(0, wave - 1) * 0.10));

  return {
    id: `zmb_${Date.now().toString(36)}_${zSeq++}_${idx}`,
    kind: cfg.kind,
    isZombie: true,
    isZombieHordeMob: true,
    isToxic: Boolean(cfg.isToxic),
    isBloater: Boolean(cfg.isBloater),
    isSuicide: Boolean(cfg.isSuicide || cfg.isBloater),
    isBoss: Boolean(cfg.isBoss),
    tier,
    name: cfg.name,
    lat: pos.lat,
    lng: pos.lng,
    dispLat: pos.lat,
    dispLng: pos.lng,
    floor,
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
    nextAttackAt: now + 1500 + idx * 350,
    stunUntil: 0,
    exploded: false,
  };
}

export function buildZombieWaveMobs(wave, centerLat, centerLng, floor = 1, now = Date.now()) {
  const w = Math.max(1, Math.floor(wave));
  const count = clamp(4 + w, 5, 10);
  const pool = ["z_walker", "z_walker", "z_runner"];
  if (w >= 2) pool.push("z_spitter", "z_bloater");
  if (w >= 4) pool.push("z_runner", "z_spitter");

  const list = [];
  if (w % 3 === 0) {
    list.push(createZombieMob("z_brute", centerLat, centerLng, w, floor, now, 0));
  }
  while (list.length < count) {
    const kind = pool[Math.floor(Math.random() * pool.length)];
    list.push(createZombieMob(kind, centerLat, centerLng, w, floor, now, list.length));
  }
  return list;
}

// ── 喪屍與喪屍母巢特殊行為（自爆毒屍毒爆 ＋ 母巢 3 階段切換／毒霧脈衝／增援召喚） ──
export function stepZombieBehaviors(state, now, callbacks = {}) {
  if (!state || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  const skinMeta = getEquippedSkinMeta(state);
  const skinResist = Number(skinMeta?.perk?.toxinResist || 0);
  const medalResist = Number(state.medalPerks?.toxinResist || 0);
  const toxinResist = clamp(skinResist + medalResist, 0, 0.75);
  const sharedKills = Number(callbacks.sharedKills ?? state.dungeon?.sharedKills ?? 0);
  const spawnList = [];

  for (const mob of state.dungeonEnemies) {
    if (!mob || !mob.isZombie) continue;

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
          callbacks.showToast?.("🦠 喪屍母巢護膜已破裂！進入【覺醒防禦期】，可開始集火母巢！", 3200);
        } else if (nextMeta.id === "enraged") {
          callbacks.playTone?.("explosion");
          callbacks.showToast?.("🔥 喪屍母巢進入【狂暴核心暴露期】！弱點外露（傷害 +35%），小心高頻毒霧！", 3200);
        }
      }

      if (nextMeta.id !== "dormant") {
        const mobLat = mob.dispLat ?? mob.lat;
        const mobLng = mob.dispLng ?? mob.lng;
        const dist = distMeters(state.lat, state.lng, mobLat, mobLng);

        // 定時釋放毒霧脈衝
        if (now >= (mob.nextToxicAt || 0)) {
          mob.nextToxicAt = now + nextMeta.toxicIntervalMs;
          if (Array.isArray(state.smokes)) {
            state.smokes.push({ lat: mobLat, lng: mobLng, endAt: now + 6500 });
          }
          if (dist <= 24 && now >= (state.deadUntil || 0)) {
            const raw = nextMeta.id === "enraged" ? 20 : 14;
            const finalDmg = Math.max(1, Math.round(raw * (1 - toxinResist)));
            callbacks.onPlayerHit?.(finalDmg, "喪屍母巢毒霧", "torso", { isExplosive: true, isPve: true });
            callbacks.showToast?.(
              toxinResist > 0
                ? `☣️ 母巢釋放毒霧！抗毒減傷 -${Math.round(toxinResist * 100)}%`
                : "☣️ 喪屍母巢噴發劇毒孢子霧！",
              1800
            );
          }
        }

        // 定時孵化狂奔喪屍增援（控制場上總數上限避免卡頓）
        const aliveNormal = state.dungeonEnemies.filter((m) => m && m.hp > 0 && !m.isNest).length;
        if (now >= (mob.nextSummonAt || 0) && aliveNormal < 7) {
          mob.nextSummonAt = now + nextMeta.summonIntervalMs;
          const cnt = nextMeta.id === "enraged" ? 2 : 1;
          for (let i = 0; i < cnt; i++) {
            const k = nextMeta.id === "enraged" && i === 1 ? "z_bloater" : "z_runner";
            const add = createZombieMob(k, mobLat, mobLng, nextMeta.id === "enraged" ? 4 : 2, mob.floor || 1, now, i);
            add.isZombieHordeMob = false;
            spawnList.push(add);
          }
        }
      }
      continue;
    }

    // B) 自爆毒屍貼近／死亡毒爆
    if (!mob.isBloater || mob.exploded) continue;
    const mobLat = mob.dispLat ?? mob.lat;
    const mobLng = mob.dispLng ?? mob.lng;
    const dist = distMeters(state.lat, state.lng, mobLat, mobLng);
    const proximityTrigger = mob.hp > 0 && now >= (mob.stunUntil || 0) && dist <= 4.2;
    const shouldExplode = mob.hp <= 0 || proximityTrigger;
    if (!shouldExplode) continue;

    mob.exploded = true;
    mob.hp = 0;
    callbacks.playTone?.("explosion");

    if (Array.isArray(state.explosions)) {
      state.explosions.push({ lat: mobLat, lng: mobLng, startMs: now, endMs: now + 560 });
    }

    if (dist <= 9.5 && now >= (state.deadUntil || 0)) {
      const raw = Math.round((mob.dmg || 28) * clamp(1 - dist / 11, 0.35, 1));
      const finalDmg = Math.max(1, Math.round(raw * (1 - toxinResist)));
      callbacks.onPlayerHit?.(finalDmg, "自爆毒屍毒爆", "torso", { isExplosive: true, isPve: true });
      if (toxinResist > 0) {
        callbacks.showToast?.(`☣️ 抗毒防護減免毒爆傷害 -${Math.round(toxinResist * 100)}%！`, 1600);
      } else if (proximityTrigger) {
        callbacks.showToast?.("💥 自爆毒屍近身引爆毒霧！", 1600);
      }
    }
  }

  if (spawnList.length > 0) {
    state.dungeonEnemies.push(...spawnList);
  }
}
