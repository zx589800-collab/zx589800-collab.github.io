// ==========================================================
// GLOBAL AR HUNT V11 - 喪屍圍城系統：5 大喪屍規格、波次生成與特殊行為 (zombie_mode.js)
// 1. 內建行屍、狂奔喪屍、毒液噴吐者、自爆毒屍、重裝暴君 5 種喪屍
// 2. 支援無限波次動態難度成長，並與「生化防疫官」造型抗毒被動 (toxinResist) 連動
// 3. 修復自爆毒屍 (z_bloater) 補掛 isSuicide 與近身 4.2m 穩定引爆與爆炸特效
// ==========================================================
import { clamp, normDeg, distMeters, offsetLatLng } from "./utils.js?v=9.0";
import { getEquippedSkinMeta } from "./skins_data.js?v=11.0";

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
};

let zSeq = 1;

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

// ── 喪屍特殊行為：自爆毒屍貼近／死亡毒爆（套用生化防疫官抗毒減傷） ──
export function stepZombieBehaviors(state, now, callbacks = {}) {
  if (!state || !Array.isArray(state.dungeonEnemies) || state.dungeonEnemies.length === 0) return;
  const skinMeta = getEquippedSkinMeta(state);
  const toxinResist = clamp(Number(skinMeta?.perk?.toxinResist || 0), 0, 0.6);

  for (const mob of state.dungeonEnemies) {
    if (!mob || !mob.isZombie || !mob.isBloater || mob.exploded) continue;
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
        callbacks.showToast?.(`☣️ 生化防護服減免毒爆傷害 -${Math.round(toxinResist * 100)}%！`, 1600);
      } else if (proximityTrigger) {
        callbacks.showToast?.("💥 自爆毒屍近身引爆毒霧！", 1600);
      }
    }
  }
}
