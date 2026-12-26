// ==========================================================
// GLOBAL AR HUNT V11.5 - 低多邊形純無框 8 方向方塊角色、玩家走跑動作同步、男女外觀紙娃娃、雙層 8 面載具與 NPC 模組 (sprites.js)
// 1. 版本全面對齊 V11.5，移除未使用之 normDeg 匯入與非本專案第三方名稱字樣
// 2. 修復 2D 備援喪屍渲染判定：完整支援 z_walker／z_runner／z_spitter／z_bloater／z_brute（startsWith("z_")）與喪屍首領判定
// 3. 補齊 2D 備援玩家與紙娃娃防毒面具（gasMaskOn）戰術呼吸器／濾毒罐視覺細節，並加強座標有限性防呆
// 4. 完整保留 8 方向走跑動作、男女體型與髮型、載具／NPC／戰利品箱與全部 10 項匯出介面
// ==========================================================
import { diffDeg, bearingDeg } from "./utils.js?v=11.5";

const mobFxCache = new Map();
let lastPruneMs = 0;

const RARITY_COLORS = {
  1: { main: "#d1d5db", glow: "rgba(209, 213, 219, 0.25)", label: "普通" },
  2: { main: "#4ade80", glow: "rgba(74, 222, 128, 0.30)", label: "精良" },
  3: { main: "#60a5fa", glow: "rgba(96, 165, 250, 0.35)", label: "軍規" },
  4: { main: "#c084fc", glow: "rgba(192, 132, 252, 0.42)", label: "機密" },
  5: { main: "#fbbf24", glow: "rgba(251, 191, 36, 0.50)", label: "珍品" },
};

// ==========================================================
// 0. 角色外觀自訂庫（玩家自訂 + NPC／敵人多樣化共用）
// ==========================================================
export const APPEARANCE_OPTIONS = {
  gender: [
    { id: "male",   label: "男性" },
    { id: "female", label: "女性" },
  ],
  skin: [
    { id: "fair",   label: "白皙", f: "#f3cdb0", t: "#fce0c8", s: "#d8a886" },
    { id: "light",  label: "自然", f: "#eab38f", t: "#f5c6a5", s: "#c68b63" },
    { id: "tan",    label: "小麥", f: "#d4956a", t: "#e5ab82", s: "#ad6f45" },
    { id: "bronze", label: "古銅", f: "#a96d46", t: "#be815a", s: "#814e2e" },
    { id: "deep",   label: "深棕", f: "#75472d", t: "#8c593c", s: "#522f1c" },
  ],
  hair: [
    { id: "crew",     label: "短平頭", f: "#1e293b", t: "#334155", s: "#0f172a", style: "crew" },
    { id: "side",     label: "側分褐", f: "#5c3a21", t: "#784c2b", s: "#3d2514", style: "side" },
    { id: "punk",     label: "龐克金", f: "#ca8a04", t: "#eab308", s: "#854d0e", style: "punk" },
    { id: "long",     label: "長髮黑", f: "#18181b", t: "#27272a", s: "#09090b", style: "long" },
    { id: "silver",   label: "銀白髮", f: "#cbd5e1", t: "#e2e8f0", s: "#94a3b8", style: "side" },
    { id: "bald",     label: "光頭",   f: "none",    t: "none",    s: "none",    style: "bald" },
    { id: "ponytail", label: "高馬尾", f: "#27272a", t: "#3f3f46", s: "#18181b", style: "ponytail" },
    { id: "bob",      label: "鮑伯棕", f: "#78350f", t: "#92400e", s: "#451a03", style: "bob" },
  ],
  shirt: [
    { id: "olive",  label: "軍綠",   f: "#4d7c0f", t: "#65a30d", s: "#365314" },
    { id: "slate",  label: "暗灰",   f: "#334155", t: "#475569", s: "#1e293b" },
    { id: "sand",   label: "沙漠沙", f: "#b45309", t: "#d97706", s: "#78350f" },
    { id: "navy",   label: "海軍藍", f: "#1d4ed8", t: "#2563eb", s: "#1e3a8a" },
    { id: "crimson",label: "緋紅",   f: "#991b1b", t: "#dc2626", s: "#7f1d1d" },
    { id: "teal",   label: "特勤青", f: "#0f766e", t: "#14b8a6", s: "#115e59" },
  ],
  pants: [
    { id: "black",  label: "戰術黑", f: "#1e293b", t: "#334155", s: "#0f172a" },
    { id: "khaki",  label: "卡其棕", f: "#78716c", t: "#a8a29e", s: "#44403c" },
    { id: "camo",   label: "迷彩綠", f: "#365314", t: "#4d7c0f", s: "#1a2e05" },
    { id: "denim",  label: "牛仔藍", f: "#1e3a8a", t: "#1d4ed8", s: "#172554" },
    { id: "ash",    label: "鐵灰",   f: "#3f3f46", t: "#52525b", s: "#27272a" },
  ],
  shoes: [
    { id: "boot_blk", label: "黑軍靴", f: "#0f172a", t: "#1e293b", s: "#020617" },
    { id: "boot_tan", label: "沙漠靴", f: "#92400e", t: "#b45309", s: "#451a03" },
    { id: "boot_brn", label: "棕皮靴", f: "#5c3a21", t: "#784c2b", s: "#3d2514" },
    { id: "boot_gry", label: "灰戰靴", f: "#475569", t: "#64748b", s: "#1e293b" },
  ],
};

export const DEFAULT_APPEARANCE = {
  gender: 0,
  skin: 1,
  hair: 0,
  shirt: 0,
  pants: 0,
  shoes: 0,
};

const MALE_HAIR_POOL = [0, 1, 2, 3, 4, 5];
const FEMALE_HAIR_POOL = [1, 3, 4, 6, 7];

function hashStr(str) {
  let h = 2166136261;
  const s = String(str || "m");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function safeIdx(val, len) {
  const n = Math.floor(Number(val) || 0);
  return ((n % len) + len) % len;
}

export function generateAppearanceFromSeed(seedStr) {
  const h = hashStr(seedStr || "npc");
  const gender = (h >>> 20) % 2;
  const hairPool = gender === 1 ? FEMALE_HAIR_POOL : MALE_HAIR_POOL;
  return {
    gender,
    skin: h % APPEARANCE_OPTIONS.skin.length,
    hair: hairPool[(h >>> 4) % hairPool.length],
    shirt: (h >>> 8) % APPEARANCE_OPTIONS.shirt.length,
    pants: (h >>> 12) % APPEARANCE_OPTIONS.pants.length,
    shoes: (h >>> 16) % APPEARANCE_OPTIONS.shoes.length,
  };
}

function resolveAppearancePalette(app, hit = false) {
  const src = app && typeof app === "object" ? app : DEFAULT_APPEARANCE;
  const gender = APPEARANCE_OPTIONS.gender[safeIdx(src.gender, APPEARANCE_OPTIONS.gender.length)];
  const skin = APPEARANCE_OPTIONS.skin[safeIdx(src.skin, APPEARANCE_OPTIONS.skin.length)];
  const hair = APPEARANCE_OPTIONS.hair[safeIdx(src.hair, APPEARANCE_OPTIONS.hair.length)];
  const shirt = APPEARANCE_OPTIONS.shirt[safeIdx(src.shirt, APPEARANCE_OPTIONS.shirt.length)];
  const pants = APPEARANCE_OPTIONS.pants[safeIdx(src.pants, APPEARANCE_OPTIONS.pants.length)];
  const shoes = APPEARANCE_OPTIONS.shoes[safeIdx(src.shoes, APPEARANCE_OPTIONS.shoes.length)];
  const isFemale = gender.id === "female";

  if (hit) {
    const w = { f: "#ffffff", t: "#ffffff", s: "#e2e8f0" };
    return { gender, isFemale, skin: w, hair: { ...w, style: hair.style }, shirt: w, pants: w, shoes: w };
  }
  return { gender, isFemale, skin, hair, shirt, pants, shoes };
}

function drawFemaleFaceDetail(ctx, x1, x2, eyeY, dir) {
  if (dir === "back" || dir === "back_right") return;
  ctx.fillStyle = "#0f172a";
  if (dir === "right") {
    ctx.fillRect(x1 - 1.5, eyeY - 1.2, 2.5, 1.3);
    ctx.fillStyle = "rgba(244, 114, 182, 0.55)";
    ctx.fillRect(x1 + 1, eyeY + 5.5, 3, 1.5);
    return;
  }
  ctx.fillRect(x1 - 1.5, eyeY - 1.2, 2.2, 1.3);
  ctx.fillRect(x2 + 4.3, eyeY - 1.2, 2.2, 1.3);
  ctx.fillStyle = "rgba(244, 114, 182, 0.55)";
  ctx.fillRect((x1 + x2) * 0.5 + 0.5, eyeY + 6.5, 4.5, 1.6);
}

function drawHairBlock(ctx, hair, x, y, w, dir) {
  if (!hair || hair.style === "bald" || hair.f === "none") return;
  if (hair.style === "punk") {
    drawBlock(ctx, x + w * 0.32, y - 6, w * 0.36, 9, hair.f, hair.t, hair.s, 4);
  } else if (hair.style === "ponytail") {
    drawBlock(ctx, x - 1, y - 2, w + 2, 7, hair.f, hair.t, hair.s, 5.5);
    if (dir === "back" || dir === "back_right") {
      drawBlock(ctx, x + w * 0.32, y + 3, w * 0.36, 19, hair.f, hair.t, hair.s, 4);
      ctx.fillStyle = "#f43f5e";
      ctx.fillRect(x + w * 0.3, y + 3, w * 0.4, 2.6);
    } else if (dir === "right") {
      drawBlock(ctx, x - 7, y + 2, 8, 17, hair.f, hair.t, hair.s, 4);
      ctx.fillStyle = "#f43f5e";
      ctx.fillRect(x - 2, y + 3, 2.6, 4);
    } else {
      drawBlock(ctx, x + w - 3, y + 2, 6, 14, hair.s, hair.f, hair.s, 3);
      drawBlock(ctx, x - 1, y + 4, 4, 9, hair.f, hair.t, hair.s, 3);
      drawBlock(ctx, x + w - 3, y + 4, 4, 9, hair.f, hair.t, hair.s, 3);
    }
  } else if (hair.style === "bob") {
    drawBlock(ctx, x - 1.5, y - 2, w + 3, 8, hair.f, hair.t, hair.s, 5.5);
    if (dir === "back" || dir === "back_right") {
      drawBlock(ctx, x - 1.5, y + 4, w + 3, 14, hair.f, hair.t, hair.s, 5);
    } else if (dir === "right") {
      drawBlock(ctx, x - 2.5, y + 4, 10, 14, hair.f, hair.t, hair.s, 4);
    } else {
      drawBlock(ctx, x - 2, y + 5, 4.5, 12, hair.f, hair.t, hair.s, 3);
      drawBlock(ctx, x + w - 2.5, y + 5, 4.5, 12, hair.f, hair.t, hair.s, 3);
    }
  } else if (hair.style === "long") {
    drawBlock(ctx, x - 1, y - 2, w + 2, 8, hair.f, hair.t, hair.s, 5.5);
    if (dir === "back" || dir === "back_right") {
      drawBlock(ctx, x - 1, y + 4, w + 2, 18, hair.f, hair.t, hair.s, 5);
    } else if (dir === "right") {
      drawBlock(ctx, x - 2, y + 4, 8, 17, hair.f, hair.t, hair.s, 4);
    } else {
      drawBlock(ctx, x - 2, y + 5, 4, 15, hair.f, hair.t, hair.s, 3);
      drawBlock(ctx, x + w - 2, y + 5, 4, 15, hair.f, hair.t, hair.s, 3);
    }
  } else if (hair.style === "side") {
    drawBlock(ctx, x - 1, y - 2, w + 2, 7, hair.f, hair.t, hair.s, 5.5);
    if (dir !== "back") {
      drawBlock(ctx, x - 1, y + 3, w * 0.55, 4, hair.f, hair.t, hair.s, 3);
    }
  } else {
    drawBlock(ctx, x - 1, y - 2, w + 2, 6, hair.f, hair.t, hair.s, 5.5);
  }
}

function getMobFx(mob, now) {
  const id = mob.id || `${mob.kind || "m"}_${mob.name || ""}`;
  let fx = mobFxCache.get(id);
  const hp = Number(mob.hp ?? 0);
  const armor = Number(mob.armor ?? 0);

  if (!fx) {
    fx = {
      prevHp: hp,
      prevArmor: armor,
      hitUntil: 0,
      hitDir: 1,
      seed: hashStr(id) % 1000,
      shards: [],
      heals: [],
      lastSeen: now,
    };
    mobFxCache.set(id, fx);
  } else {
    if (hp < fx.prevHp || armor < fx.prevArmor) {
      fx.hitUntil = now + 150;
      fx.hitDir = Math.random() > 0.5 ? 1 : -1;
    }
    if (hp > fx.prevHp) {
      for (let i = 0; i < 4; i++) {
        fx.heals.push({
          x: 34 + Math.random() * 32,
          y: 34 + Math.random() * 28,
          vy: -(22 + Math.random() * 14),
          born: now,
          dur: 680 + Math.random() * 220,
        });
      }
    }
    if (fx.prevArmor > 0 && armor <= 0) {
      for (let i = 0; i < 8; i++) {
        const ang = (Math.PI * 2 * i) / 8 + (Math.random() - 0.5) * 0.4;
        const spd = 28 + Math.random() * 44;
        fx.shards.push({
          x: 50,
          y: 54,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 24,
          sz: 4.5 + Math.random() * 3.5,
          color: i % 2 === 0 ? "#38bdf8" : "#86efac",
          born: now,
          dur: 460 + Math.random() * 180,
        });
      }
    }
    fx.prevHp = hp;
    fx.prevArmor = armor;
    fx.lastSeen = now;
  }

  if (now - lastPruneMs > 8000) {
    lastPruneMs = now;
    mobFxCache.forEach((v, k) => {
      if (now - v.lastSeen > 15000) mobFxCache.delete(k);
    });
  }
  return fx;
}

// 純無框三面明暗立體方塊（正面 cFront / 頂面 cTop / 右側面 cSide）
function drawBlock(ctx, x, y, w, h, cFront, cTop, cSide, depth = 5) {
  const dx = depth;
  const dy = -depth * 0.55;

  ctx.fillStyle = cTop;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + dx, y + dy);
  ctx.lineTo(x + w + dx, y + dy);
  ctx.lineTo(x + w, y);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = cSide;
  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + w + dx, y + dy);
  ctx.lineTo(x + w + dx, y + h + dy);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = cFront;
  ctx.fillRect(x, y, w, h);
}

// 將世界方位角精準換算為 8 方位視角
export function resolveViewDir8(worldDeg, vLat, vLng, playerLat, playerLng) {
  if (!Number.isFinite(worldDeg)) return "front";
  if (!Number.isFinite(vLat) || !Number.isFinite(vLng)) return "front";
  if (!Number.isFinite(playerLat) || !Number.isFinite(playerLng)) return "front";
  const toPlayer = bearingDeg(vLat, vLng, playerLat, playerLng);
  const rel = diffDeg(worldDeg, toPlayer);
  const abs = Math.abs(rel);
  if (abs <= 22.5) return "front";
  if (abs >= 157.5) return "back";
  if (rel < 0) {
    if (abs <= 67.5) return "front_right";
    if (abs <= 112.5) return "right";
    return "back_right";
  }
  if (abs <= 67.5) return "front_left";
  if (abs <= 112.5) return "left";
  return "back_left";
}

// 將 8 方位正規化為「右側基準（5 種）+ 是否水平鏡像」
function normalizeDir8(viewDir) {
  const d = String(viewDir || "front");
  if (d === "left") return { base: "right", mirror: true, diag: 0 };
  if (d === "front_left") return { base: "front_right", mirror: true, diag: 1 };
  if (d === "back_left") return { base: "back_right", mirror: true, diag: -1 };
  if (d === "front_right") return { base: "front_right", mirror: false, diag: 1 };
  if (d === "back_right") return { base: "back_right", mirror: false, diag: -1 };
  if (d === "right") return { base: "right", mirror: false, diag: 0 };
  if (d === "back") return { base: "back", mirror: false, diag: 0 };
  return { base: "front", mirror: false, diag: 0 };
}

// ==========================================================
// 一、人類戰術敵軍 8 方向模型（套用男女多樣化外觀 pal，45° 斜角具立體偏轉）
// ==========================================================

// 1. 人類近戰突擊兵 (rusher / flanker)
function drawHumanRusher(ctx, t, hit, isStunned, dir, pal) {
  const swing = isStunned ? 0 : Math.sin(t * 11) * 7;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * 11)) * 3.5;
  const fm = pal.isFemale ? 1 : 0;

  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;
  const shirtF = pal.shirt.f, shirtT = pal.shirt.t, shirtS = pal.shirt.s;
  const vestF = hit ? "#ffffff" : "#334155";
  const vestT = hit ? "#ffffff" : "#475569";
  const vestS = hit ? "#e2e8f0" : "#1e293b";
  const pantF = pal.pants.f, pantT = pal.pants.t, pantS = pal.pants.s;
  const shoeF = pal.shoes.f, shoeT = pal.shoes.t, shoeS = pal.shoes.s;

  if (dir === "right") {
    drawBlock(ctx, 41 - swing * 0.9, 76, 11 - fm, 22, pantS, pantT, pantF, 4);
    drawBlock(ctx, 41 - swing * 0.9, 98, 12 - fm, 6, shoeF, shoeT, shoeS, 4);
    drawBlock(ctx, 45 + swing * 0.9, 76, 11 - fm, 22, pantF, pantT, pantS, 4);
    drawBlock(ctx, 45 + swing * 0.9, 98, 12 - fm, 6, shoeF, shoeT, shoeS, 4);
    drawBlock(ctx, 37 + fm, 42 + bob, 22 - fm * 2, 35, shirtF, shirtT, shirtS, 5.5);
    drawBlock(ctx, 38 + fm, 44 + bob, 20 - fm * 2, 24, vestF, vestT, vestS, 6);
    const headY = 17 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    drawHairBlock(ctx, pal.hair, 38, headY, 22, "right");
    drawBlock(ctx, 56, headY + 4, 11, 3.5, "#0f172a", "#1e293b", "#090d16", 4);
    ctx.fillStyle = isStunned ? "#60a5fa" : "#f59e0b";
    ctx.fillRect(54, headY + 9, 6, 5);
    if (fm) drawFemaleFaceDetail(ctx, 54, 54, headY + 9, "right");
    drawBlock(ctx, 45 + swing * 0.6, 46 + bob, 11 - fm * 2, 18, shirtF, shirtT, shirtS, 4);
    drawBlock(ctx, 54 + swing * 0.6, 54 + bob, 11, 7 - fm, skinF, skinT, skinS, 3);
    drawBlock(ctx, 64 + swing * 0.6, 55 + bob, 17, 4.5, "#cbd5e1", "#f8fafc", "#64748b", 2.5);
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 8.5 : 6;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);
  const armW = fm ? 8 : 10;

  drawBlock(ctx, 35 + fm, 76 + swing * 0.45, 11 - fm, 22 - swing * 0.2, pantF, pantT, pantS, 4);
  drawBlock(ctx, 35 + fm, 98 + swing * 0.25, 11 - fm, 6, shoeF, shoeT, shoeS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.45, 11 - fm, 22 + swing * 0.2, pantF, pantT, pantS, 4);
  drawBlock(ctx, 51, 98 - swing * 0.25, 11 - fm, 6, shoeF, shoeT, shoeS, 4);
  drawBlock(ctx, 33 + fm * 2, 42 + bob, 31 - fm * 4, 35, shirtF, shirtT, shirtS, depth);
  drawBlock(ctx, 35 + fm * 2, 44 + bob, 27 - fm * 4, 25, vestF, vestT, vestS, depth + 0.5);

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 39 + shift, 47 + bob, 19, 17, "#1e293b", "#334155", "#0f172a", 4);
    drawBlock(ctx, 21 + fm * 3, 45 + bob - swing * 0.5, armW, 24, shirtF, shirtT, shirtS, 4);
    drawBlock(ctx, 66 - fm, 44 + bob + swing * 0.5, armW, 24, shirtF, shirtT, shirtS, 4);
    const headY = 17 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 36, headY, 25, 23, skinS, skinF, skinS, depth);
    drawHairBlock(ctx, pal.hair, 36, headY, 25, dir);
    return;
  }

  ctx.fillStyle = hit ? "#ffffff" : "#0f172a";
  ctx.fillRect(38 + shift, 56 + bob, 6, 9);
  ctx.fillRect(46 + shift, 56 + bob, 6, 9);
  ctx.fillRect(54 + shift, 56 + bob, 6, 9);

  drawBlock(ctx, 21 + fm * 3, 45 + bob - swing * 0.5, armW, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 21 + fm * 3, 56 + bob - swing * 0.5, armW, 11, skinF, skinT, skinS, 4);
  drawBlock(ctx, 21 + fm * 3, 67 + bob - swing * 0.5, armW, 5, vestF, vestT, vestS, 4);

  drawBlock(ctx, 66 - fm, 44 + bob + swing * 0.5, armW, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 66 - fm, 55 + bob + swing * 0.5, armW, 10, skinF, skinT, skinS, 4);
  drawBlock(ctx, 66 - fm, 65 + bob + swing * 0.5, armW, 5, vestF, vestT, vestS, 4);
  drawBlock(ctx, 69 - fm + shift, 69 + bob + swing * 0.5, 5, 16, "#cbd5e1", "#f8fafc", "#64748b", 3);

  const headY = 17 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 36, headY, 25, 23, skinF, skinT, skinS, depth);
  drawHairBlock(ctx, pal.hair, 36, headY, 25, dir);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#f59e0b";
  ctx.fillRect(39 + shift, headY + 9, 8, 5);
  ctx.fillRect(50 + shift, headY + 9, 8, 5);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(47 + shift, headY + 10, 3, 3);
  if (fm) drawFemaleFaceDetail(ctx, 39 + shift, 52 + shift, headY + 9, dir);
}

// 2. 人類遠程步槍兵 (shooter / grunt)
function drawHumanShooter(ctx, t, hit, isStunned, aimProg, blink, dir, pal) {
  const crouch = !isStunned && aimProg > 0 ? Math.min(1, aimProg * 3.5) : 0;
  const isAiming = crouch > 0.25;
  const swing = (isStunned || crouch > 0.1) ? 0 : Math.sin(t * 6.5) * 4;
  const bob = isStunned ? 2 : (crouch > 0 ? crouch * 11 : Math.abs(Math.cos(t * 6.5)) * 2);
  const fm = pal.isFemale ? 1 : 0;

  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;
  const uniF = pal.shirt.f, uniT = pal.shirt.t, uniS = pal.shirt.s;
  const gearF = pal.pants.f, gearT = pal.pants.t, gearS = pal.pants.s;

  if (dir === "right") {
    if (isAiming) {
      drawBlock(ctx, 33, 88, 16, 15, gearS, gearT, gearF, 4);
      drawBlock(ctx, 48, 84, 13, 20, gearF, gearT, gearS, 4);
    } else {
      drawBlock(ctx, 40 - swing * 0.7, 76, 11 - fm, 28, gearS, gearT, gearF, 4);
      drawBlock(ctx, 46 + swing * 0.7, 76, 11 - fm, 28, gearF, gearT, gearS, 4);
    }
    drawBlock(ctx, 30, 46 + bob, 9, 20, gearS, gearT, gearF, 4);
    drawBlock(ctx, 37 + fm, 42 + bob, 22 - fm * 2, 35 - crouch * 3, uniF, uniT, uniS, 5.5);
    drawBlock(ctx, 40 + fm, 46 + bob, 19 - fm * 2, 21 - crouch * 2, "#334155", "#475569", "#1e293b", 6);

    const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    if (fm) drawHairBlock(ctx, pal.hair, 38, headY, 22, "right");
    drawBlock(ctx, 36, headY - 2, 26, 11, uniF, uniT, uniS, 6);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(52, headY + 9, 9, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#fde047" : "#38bdf8");
    ctx.fillRect(54, headY + 10.5, 6, 3);

    const gunY = 48 + bob - crouch * 3;
    drawBlock(ctx, 45, gunY + 2, 14, 10 - fm, uniF, uniT, uniS, 3.5);
    drawBlock(ctx, 42, gunY, 42, 7, "#475569", "#64748b", "#1e293b", 3);
    drawBlock(ctx, 54, gunY - 5, 14, 5, "#1e293b", "#334155", "#0f172a", 2.5);
    drawBlock(ctx, 84, gunY + 1.5, 12, 4, "#334155", "#475569", "#0f172a", 2);
    drawBlock(ctx, 60, gunY + 7, 6, 11, "#1e293b", "#334155", "#0f172a", 2);
    if (isAiming && !isStunned) {
      ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
      ctx.fillRect(93, gunY, 6, 6);
      ctx.fillStyle = "#fef08a";
      ctx.fillRect(94.5, gunY + 1.5, 3, 3);
    }
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 8.5 : 6;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);
  const armW = fm ? 8 : 10;

  if (isAiming) {
    drawBlock(ctx, 32, 84, 13, 20, gearF, gearT, gearS, 4);
    drawBlock(ctx, 52, 88, 14, 16, gearF, gearT, gearS, 4);
    drawBlock(ctx, 45, 95, 12, 9, "#1e293b", "#334155", "#0f172a", 3);
  } else {
    drawBlock(ctx, 36 + fm, 76 + swing * 0.35, 11 - fm, 28, gearF, gearT, gearS, 4);
    drawBlock(ctx, 51, 76 - swing * 0.35, 11 - fm, 28, gearF, gearT, gearS, 4);
  }

  drawBlock(ctx, 34 + fm * 2, 42 + bob, 30 - fm * 4, 35 - crouch * 3, uniF, uniT, uniS, depth);
  drawBlock(ctx, 36 + fm * 2, 46 + bob, 26 - fm * 4, 22 - crouch * 2, "#334155", "#475569", "#1e293b", depth + 0.5);

  const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 38 + shift, 47 + bob, 22, 19 - crouch * 2, "#1e293b", "#334155", "#0f172a", 4.5);
    drawBlock(ctx, 24 + fm * 3, 46 + bob - crouch * 2, armW, 20, uniF, uniT, uniS, 4);
    drawBlock(ctx, 64 - fm, 46 + bob - crouch * 2, armW, 20, uniF, uniT, uniS, 4);
    drawBlock(ctx, 37, headY, 24, 24, skinS, skinF, skinS, depth);
    if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
    drawBlock(ctx, 35, headY - 2, 28, 16, uniF, uniT, uniS, depth + 0.5);
    return;
  }

  drawBlock(ctx, 38 + shift, 56 + bob, 7, 9, "#1e293b", "#334155", "#0f172a", 2);
  drawBlock(ctx, 47 + shift, 56 + bob, 7, 9, "#1e293b", "#334155", "#0f172a", 2);
  drawBlock(ctx, 37, headY, 24, 24, skinF, skinT, skinS, depth);
  if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
  drawBlock(ctx, 35, headY - 2, 28, 10, uniF, uniT, uniS, depth + 0.5);
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(39 + shift, headY + 9, 20, 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#fde047" : "#38bdf8");
  ctx.fillRect(41 + shift, headY + 10.5, 7, 3);
  ctx.fillRect(50 + shift, headY + 10.5, 7, 3);

  if (isAiming) {
    const gunY = 46 + bob;
    drawBlock(ctx, 26 + fm * 2, 46 + bob, armW + 1, 18, uniF, uniT, uniS, 4);
    drawBlock(ctx, 61 - fm, 46 + bob, armW + 1, 18, uniF, uniT, uniS, 4);
    drawBlock(ctx, 35, gunY + 4, 9, 8, gearF, gearT, gearS, 3);
    drawBlock(ctx, 54, gunY + 4, 9, 8, gearF, gearT, gearS, 3);
    drawBlock(ctx, 47 + shift, gunY + 11, 6, 11, "#1e293b", "#334155", "#0f172a", 2.5);
    drawBlock(ctx, 43 + shift, gunY, 14, 11, "#334155", "#64748b", "#1e293b", 4);
    drawBlock(ctx, 45 + shift, gunY - 6.5, 10, 6.5, "#1e293b", "#475569", "#0f172a", 3);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47 + shift, gunY - 5, 6, 4);
    ctx.fillStyle = "#fde047";
    ctx.fillRect(49 + shift, gunY - 4, 2, 2);
    drawBlock(ctx, 46.5 + shift, gunY + 2.5, 7, 7, "#475569", "#94a3b8", "#1e293b", 3.5);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(48 + shift, gunY + 4, 4, 4);
    const glow = blink ? 5.5 : 4;
    ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
    ctx.fillRect(50 + shift - glow, gunY + 6 - glow, glow * 2, glow * 2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(48.5 + shift, gunY + 4.5, 3, 3);
  } else {
    drawBlock(ctx, 24 + fm * 3, 46 + bob, armW, 22, uniF, uniT, uniS, 4);
    drawBlock(ctx, 64 - fm, 46 + bob, armW, 22, uniF, uniT, uniS, 4);
    const gunY = 51 + bob;
    drawBlock(ctx, 46 + shift, gunY, 38, 7, "#475569", "#64748b", "#1e293b", 3);
    drawBlock(ctx, 56 + shift, gunY - 5, 14, 5, "#1e293b", "#334155", "#0f172a", 2.5);
    drawBlock(ctx, 84 + shift, gunY + 1.5, 11, 4, "#334155", "#475569", "#0f172a", 2);
    drawBlock(ctx, 62 + shift, gunY + 7, 6, 11, "#1e293b", "#334155", "#0f172a", 2);
  }
}

// 3. 人類鎮暴重裝盾兵 (shield)
function drawHumanShield(ctx, t, hit, isStunned, hasArmor, dir, pal) {
  const swing = isStunned ? 0 : Math.sin(t * 5.2) * 3.5;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 5.2)) * 2;
  const fm = pal.isFemale ? 1 : 0;

  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;
  const swatF = hit ? "#ffffff" : "#1e3a8a";
  const swatT = hit ? "#ffffff" : "#2563eb";
  const swatS = hit ? "#e2e8f0" : "#172554";
  const armF = hit ? "#ffffff" : "#334155";
  const armT = hit ? "#ffffff" : "#475569";
  const armS = hit ? "#e2e8f0" : "#1e293b";
  const shF = hit ? "#ffffff" : (hasArmor ? "#0284c7" : "#3f3f46");
  const shT = hit ? "#ffffff" : (hasArmor ? "#38bdf8" : "#52525b");
  const shS = hit ? "#e2e8f0" : (hasArmor ? "#0369a1" : "#27272a");

  if (dir === "right") {
    drawBlock(ctx, 39 - swing * 0.5, 76, 12 - fm, 28, "#0f172a", "#334155", "#1e293b", 4.5);
    drawBlock(ctx, 47 + swing * 0.5, 76, 12 - fm, 28, "#1e293b", "#334155", "#0f172a", 4.5);
    drawBlock(ctx, 36 + fm, 40 + bob, 24 - fm * 2, 37, swatF, swatT, swatS, 6);
    drawBlock(ctx, 38 + fm, 43 + bob, 21 - fm * 2, 25, armF, armT, armS, 6.5);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 22, skinF, skinT, skinS, 5.5);
    if (fm) drawHairBlock(ctx, pal.hair, 38, headY, 22, "right");
    drawBlock(ctx, 36, headY - 3, 26, 11, swatF, swatT, swatS, 6);
    ctx.fillStyle = isStunned ? "rgba(96, 165, 250, 0.5)" : "rgba(186, 230, 253, 0.45)";
    ctx.fillRect(54, headY + 7, 8, 12);
    drawBlock(ctx, 50, 48 + bob, 14, 10 - fm, swatF, swatT, swatS, 4);
    drawBlock(ctx, 64, 30 + bob, 11, 54, shF, shT, shS, 5);
    ctx.fillStyle = hasArmor ? "#e0f2fe" : "#18181b";
    ctx.fillRect(70, 38 + bob, 5, 9);
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 9 : 7;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);

  drawBlock(ctx, 38 + fm, 76 + swing * 0.3, 12 - fm, 28, "#1e293b", "#334155", "#0f172a", 5);
  drawBlock(ctx, 54, 76 - swing * 0.3, 12 - fm, 28, "#1e293b", "#334155", "#0f172a", 5);

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 13, 30 + bob, 14, 54, shS, shF, shS, 4);
    drawBlock(ctx, 36 + fm * 2, 40 + bob, 32 - fm * 4, 37, swatF, swatT, swatS, depth);
    drawBlock(ctx, 39 + shift, 44 + bob, 26 - fm * 2, 24, armF, armT, armS, 5);
    drawBlock(ctx, 69 - fm, 44 + bob - swing * 0.3, 10 - fm, 24, swatF, swatT, swatS, 4);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 40, headY, 24, 22, skinS, skinF, skinS, depth - 1);
    if (fm) drawHairBlock(ctx, pal.hair, 40, headY, 24, dir);
    drawBlock(ctx, 38, headY - 3, 28, 16, swatF, swatT, swatS, depth);
    return;
  }

  drawBlock(ctx, 36 + fm * 2, 40 + bob, 32 - fm * 4, 37, swatF, swatT, swatS, depth);
  drawBlock(ctx, 38 + fm * 2, 43 + bob, 28 - fm * 4, 25, armF, armT, armS, depth + 0.5);
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 40, headY, 24, 22, skinF, skinT, skinS, depth - 1);
  if (fm) drawHairBlock(ctx, pal.hair, 40, headY, 24, dir);
  drawBlock(ctx, 38, headY - 3, 28, 10, swatF, swatT, swatS, depth);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(44 + shift, headY + 10, 5, 3);
  ctx.fillRect(54 + shift, headY + 10, 5, 3);
  if (fm) drawFemaleFaceDetail(ctx, 44 + shift, 54 + shift, headY + 10, dir);
  ctx.fillStyle = isStunned ? "rgba(96, 165, 250, 0.45)" : "rgba(186, 230, 253, 0.32)";
  ctx.fillRect(40 + shift * 0.5, headY + 7, 24, 13);

  drawBlock(ctx, 69 - fm, 44 + bob - swing * 0.3, 10 - fm, 24, swatF, swatT, swatS, 4);
  drawBlock(ctx, 73 - fm, 62 + bob - swing * 0.3, 6, 17, "#1e293b", "#475569", "#090d16", 3);

  drawBlock(ctx, 13 + shift, 30 + bob, 26, 54, shF, shT, shS, 6);
  ctx.fillStyle = hasArmor ? "#e0f2fe" : "#18181b";
  ctx.fillRect(17 + shift, 38 + bob, 18, 9);
  ctx.fillStyle = hasArmor ? "#7dd3fc" : "#52525b";
  ctx.fillRect(23 + shift, 51 + bob, 6, 25);
}

// 4. 人類遠程狙擊手 (sniper)
function drawHumanSniper(ctx, t, hit, isStunned, aimProg, blink, dir, pal) {
  const crouch = !isStunned && aimProg > 0 ? Math.min(1, aimProg * 3.8) : 0;
  const isAiming = crouch > 0.25;
  const swing = (isStunned || crouch > 0.1) ? 0 : Math.sin(t * 5.8) * 3.5;
  const bob = isStunned ? 2 : (crouch > 0 ? crouch * 13.5 : Math.abs(Math.cos(t * 5.8)) * 2);
  const fm = pal.isFemale ? 1 : 0;

  const tanF = pal.shirt.f, tanT = pal.shirt.t, tanS = pal.shirt.s;
  const cloakF = hit ? "#ffffff" : "#78716c";
  const cloakT = hit ? "#ffffff" : "#a8a29e";
  const cloakS = hit ? "#e2e8f0" : "#44403c";
  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;

  if (dir === "right") {
    if (isAiming) {
      drawBlock(ctx, 31, 89, 17, 14, cloakS, cloakT, cloakF, 4);
      drawBlock(ctx, 48, 86, 14, 18, cloakF, cloakT, cloakS, 4);
    } else {
      drawBlock(ctx, 40 - swing * 0.6, 76, 11 - fm, 28, cloakS, cloakT, cloakF, 4);
      drawBlock(ctx, 46 + swing * 0.6, 76, 11 - fm, 28, cloakF, cloakT, cloakS, 4);
    }
    drawBlock(ctx, 35 + fm, 42 + bob, 24 - fm * 2, 35 - crouch * 4, tanF, tanT, tanS, 5.5);
    drawBlock(ctx, 32 + fm, 41 + bob, 28 - fm * 2, 16, cloakF, cloakT, cloakS, 6);

    const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
    drawBlock(ctx, 37, headY, 24, 23, cloakF, cloakT, cloakS, 6);
    if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, "right");
    ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#ef4444" : "#38bdf8");
    ctx.fillRect(54, headY + 8, 6, 4);

    const gunY = 47 + bob - crouch * 4;
    drawBlock(ctx, 38, gunY, 44, 6.5, "#78350f", "#b45309", "#451a03", 3);
    drawBlock(ctx, 82, gunY + 1, 18, 3.8, "#334155", "#64748b", "#0f172a", 2);
    drawBlock(ctx, 48, gunY - 6.5, 24, 6, "#1e293b", "#475569", "#0f172a", 3);
    if (isAiming) {
      drawBlock(ctx, 76, gunY + 6, 3.5, 14, "#1e293b", "#334155", "#0f172a", 2);
      if (!isStunned) {
        ctx.fillStyle = blink ? "rgba(239, 68, 68, 0.9)" : "rgba(250, 204, 21, 0.8)";
        ctx.fillRect(72, gunY - 6, 5, 5);
      }
    }
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 8.5 : 6;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);

  if (isAiming) {
    drawBlock(ctx, 30, 86, 14, 18, cloakF, cloakT, cloakS, 4);
    drawBlock(ctx, 51, 90, 16, 14, cloakF, cloakT, cloakS, 4);
  } else {
    drawBlock(ctx, 36 + fm, 76 + swing * 0.3, 11 - fm, 28, cloakF, cloakT, cloakS, 4);
    drawBlock(ctx, 51, 76 - swing * 0.3, 11 - fm, 28, cloakF, cloakT, cloakS, 4);
  }

  drawBlock(ctx, 33 + fm * 2, 42 + bob, 32 - fm * 4, 35 - crouch * 4, tanF, tanT, tanS, depth);
  drawBlock(ctx, 31 + fm * 2, 41 + bob, 36 - fm * 4, 14, cloakF, cloakT, cloakS, depth + 0.5);
  const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 31 + fm * 2, 41 + bob, 36 - fm * 4, 28 - crouch * 3, cloakF, cloakT, cloakS, depth + 0.5);
    drawBlock(ctx, 36, headY, 26, 23, cloakF, cloakT, cloakS, depth + 0.5);
    if (fm) drawHairBlock(ctx, pal.hair, 36, headY, 26, dir);
    return;
  }

  drawBlock(ctx, 36, headY, 26, 23, cloakF, cloakT, cloakS, depth + 0.5);
  drawBlock(ctx, 39 + shift, headY + 6, 20, 14, skinF, skinT, skinS, 2);
  ctx.fillStyle = "#44403c";
  ctx.fillRect(39 + shift, headY + 13, 20, 7);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#ef4444" : "#38bdf8");
  ctx.fillRect(42 + shift, headY + 8, 6, 4);
  ctx.fillRect(51 + shift, headY + 8, 6, 4);

  if (isAiming) {
    const gunY = 45 + bob;
    drawBlock(ctx, 25 + fm * 2, 45 + bob, 11 - fm * 2, 17, tanF, tanT, tanS, 4);
    drawBlock(ctx, 62 - fm, 45 + bob, 11 - fm * 2, 17, tanF, tanT, tanS, 4);
    drawBlock(ctx, 37, gunY + 10, 4, 15, "#1e293b", "#334155", "#0f172a", 2);
    drawBlock(ctx, 59, gunY + 10, 4, 15, "#1e293b", "#334155", "#0f172a", 2);
    drawBlock(ctx, 42 + shift, gunY, 16, 11, "#b45309", "#d97706", "#78350f", 4.5);
    drawBlock(ctx, 45 + shift, gunY + 2, 10, 8, "#334155", "#64748b", "#0f172a", 4);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47.5 + shift, gunY + 4, 5, 4.5);
    drawBlock(ctx, 43.5 + shift, gunY - 10, 13, 10, "#1e293b", "#475569", "#0f172a", 4);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(45.5 + shift, gunY - 8, 9, 6);

    const gx = 50 + shift;
    const gy = gunY - 5;
    const rad = 8 + aimProg * 8 + (blink ? 2.5 : 0);
    ctx.fillStyle = "rgba(239, 68, 68, 0.9)";
    ctx.fillRect(gx - rad, gy - 2, rad * 2, 4);
    ctx.fillRect(gx - 2, gy - rad, 4, rad * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(gx - 3.5, gy - 3.5, 7, 7);
  } else {
    drawBlock(ctx, 23 + fm * 2, 47 + bob, 10 - fm * 2, 18, tanF, tanT, tanS, 4);
    drawBlock(ctx, 64 - fm, 46 + bob, 10 - fm * 2, 18, tanF, tanT, tanS, 4);
    const gunY = 50 + bob;
    drawBlock(ctx, 38 + shift, gunY, 44, 6.5, "#78350f", "#b45309", "#451a03", 3);
    drawBlock(ctx, 82 + shift, gunY + 1, 18, 3.8, "#334155", "#64748b", "#0f172a", 2);
    drawBlock(ctx, 48 + shift, gunY - 6.5, 24, 6, "#1e293b", "#475569", "#0f172a", 3);
  }
}

// 5. 人類戰地醫護兵 (medic)
function drawHumanMedic(ctx, t, hit, isStunned, isHealing, dir, pal) {
  const swing = isStunned ? 0 : Math.sin(t * 7.2) * 4.5;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 7.2)) * 2.5;
  const fm = pal.isFemale ? 1 : 0;

  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;
  const suitF = hit ? "#ffffff" : "#0f766e";
  const suitT = hit ? "#ffffff" : "#14b8a6";
  const suitS = hit ? "#e2e8f0" : "#115e59";
  const whiteF = hit ? "#ffffff" : "#e2e8f0";
  const whiteT = hit ? "#ffffff" : "#f8fafc";
  const whiteS = hit ? "#cbd5e1" : "#94a3b8";

  if (dir === "right") {
    drawBlock(ctx, 24, 42 + bob, 16, 28, whiteF, whiteT, whiteS, 5);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(28, 50 + bob, 3.5, 10);
    ctx.fillRect(25, 53 + bob, 9.5, 3.5);

    drawBlock(ctx, 40 - swing * 0.6, 76, 11 - fm, 28, pal.pants.s, pal.pants.t, pal.pants.f, 4);
    drawBlock(ctx, 46 + swing * 0.6, 76, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 38 + fm, 42 + bob, 21 - fm * 2, 35, suitF, suitT, suitS, 5.5);

    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 24, skinF, skinT, skinS, 5.5);
    if (fm) drawHairBlock(ctx, pal.hair, 38, headY, 22, "right");
    drawBlock(ctx, 36, headY - 3, 26, 11, whiteF, whiteT, whiteS, 6);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(54, headY - 1, 3.5, 6);

    if (isHealing) {
      drawBlock(ctx, 48, 32 + bob, 10 - fm, 18, suitF, suitT, suitS, 4);
      drawBlock(ctx, 48, 22 + bob, 16, 12, whiteF, whiteT, whiteS, 4);
      ctx.fillStyle = "#22c55e";
      ctx.fillRect(54, 24 + bob, 4, 8);
      ctx.fillRect(52, 26 + bob, 8, 4);
    } else {
      drawBlock(ctx, 46, 48 + bob, 12 - fm, 16, suitF, suitT, suitS, 4);
      drawBlock(ctx, 54, 54 + bob, 22, 6, "#475569", "#64748b", "#1e293b", 3);
    }
    if (isHealing && !isStunned) {
      ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
      ctx.beginPath();
      ctx.arc(50, 56, 40, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 8.5 : 6;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);
  const armW = fm ? 8 : 10;

  drawBlock(ctx, 36 + fm, 76 + swing * 0.35, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);
  drawBlock(ctx, 51, 76 - swing * 0.35, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 34 + fm * 2, 42 + bob, 30 - fm * 4, 35, suitF, suitT, suitS, depth);
    drawBlock(ctx, 22 + fm * 3, 46 + bob - swing * 0.35, armW, 22, suitF, suitT, suitS, 4);
    drawBlock(ctx, 65 - fm, 46 + bob + swing * 0.35, armW, 22, suitF, suitT, suitS, 4);
    drawBlock(ctx, 31 + shift, 42 + bob, 36, 30, whiteF, whiteT, whiteS, depth);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(46 + shift, 49 + bob, 6, 16);
    ctx.fillRect(41 + shift, 54 + bob, 16, 6);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 37, headY, 24, 24, skinS, skinF, skinS, depth);
    if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
    drawBlock(ctx, 35, headY - 3, 28, 16, whiteF, whiteT, whiteS, depth + 0.5);
    if (isHealing && !isStunned) {
      ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
      ctx.beginPath();
      ctx.arc(50, 56, 40, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  drawBlock(ctx, 27, 41 + bob, 44, 30, whiteF, whiteT, whiteS, 8);
  drawBlock(ctx, 34 + fm * 2, 42 + bob, 30 - fm * 4, 35, suitF, suitT, suitS, depth);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(42 + shift, 48 + bob, 14, 14);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(47 + shift, 50 + bob, 4, 10);
  ctx.fillRect(44 + shift, 53 + bob, 10, 4);

  const leftY = isHealing ? 34 + bob : 46 + bob - swing * 0.35;
  drawBlock(ctx, 22 + fm * 3, leftY, armW, 22, suitF, suitT, suitS, 4);
  if (isHealing) {
    drawBlock(ctx, 17 + fm * 2, leftY - 10, 16, 12, whiteF, whiteT, whiteS, 4);
    ctx.fillStyle = "#22c55e";
    ctx.fillRect(23 + fm * 2, leftY - 8, 4, 8);
    ctx.fillRect(21 + fm * 2, leftY - 6, 8, 4);
  }

  drawBlock(ctx, 65 - fm, 46 + bob + swing * 0.35, armW, 22, suitF, suitT, suitS, 4);
  drawBlock(ctx, 60, 56 + bob, 22, 6, "#475569", "#64748b", "#1e293b", 3);

  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 37, headY, 24, 24, skinF, skinT, skinS, depth);
  if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
  drawBlock(ctx, 35, headY - 3, 28, 11, whiteF, whiteT, whiteS, depth + 0.5);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(47 + shift, headY - 1, 4, 7);
  ctx.fillRect(45.5 + shift, headY + 0.5, 7, 4);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#1e293b";
  ctx.fillRect(42 + shift, headY + 11, 5, 3.5);
  ctx.fillRect(52 + shift, headY + 11, 5, 3.5);
  if (fm) drawFemaleFaceDetail(ctx, 42 + shift, 52 + shift, headY + 11, dir);

  if (isHealing && !isStunned) {
    ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
    ctx.beginPath();
    ctx.arc(50, 56, 40, 0, Math.PI * 2);
    ctx.fill();
  }
}

// 6. 人類霰彈破門手 (shotgun / commando)
function drawHumanShotgun(ctx, t, hit, isStunned, aimProg, blink, dir, pal) {
  const isAiming = !isStunned && aimProg > 0.15;
  const swing = isStunned ? 0 : Math.sin(t * 9.5) * (isAiming ? 3 : 6);
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * 9.5)) * 3;
  const fm = pal?.isFemale ? 1 : 0;

  const armF = hit ? "#ffffff" : "#27272a";
  const armT = hit ? "#ffffff" : "#3f3f46";
  const armS = hit ? "#e2e8f0" : "#18181b";
  const redF = hit ? "#ffffff" : "#991b1b";
  const redT = hit ? "#ffffff" : "#dc2626";
  const redS = hit ? "#e2e8f0" : "#7f1d1d";

  if (dir === "right") {
    drawBlock(ctx, 39 - swing * 0.7, 76, 12 - fm, 28, armS, armT, armF, 4);
    drawBlock(ctx, 47 + swing * 0.7, 76, 12 - fm, 28, armF, armT, armS, 4);
    drawBlock(ctx, 36 + fm, 41 + bob, 24 - fm * 2, 36, armF, armT, armS, 6);
    drawBlock(ctx, 41 + fm, 41 + bob, 14 - fm * 2, 13, redF, redT, redS, 5);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 37, headY, 24, 23, armF, armT, armS, 6);
    if (fm && pal?.hair) drawHairBlock(ctx, pal.hair, 37, headY, 24, "right");
    drawBlock(ctx, 56, headY + 12, 8, 8, "#475569", "#64748b", "#1e293b", 3);
    ctx.fillStyle = isStunned ? "#60a5fa" : "#ef4444";
    ctx.fillRect(54, headY + 8, 6, 5);
    drawBlock(ctx, 44, 52 + bob, 40, 8, "#475569", "#94a3b8", "#1e293b", 3.5);
    drawBlock(ctx, 64, 57 + bob, 12, 5, redF, redT, redS, 3);
    if (isAiming) {
      ctx.fillStyle = blink ? "#fb923c" : "#fef08a";
      ctx.fillRect(83, 52 + bob, 7, 8);
    }
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 9 : 7;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);

  drawBlock(ctx, 35 + fm, 76 + swing * 0.4, 12 - fm, 28, armF, armT, armS, 4.5);
  drawBlock(ctx, 51, 76 - swing * 0.4, 12 - fm, 28, armF, armT, armS, 4.5);
  drawBlock(ctx, 32 + fm * 2, 41 + bob, 34 - fm * 4, 36, armF, armT, armS, depth);
  drawBlock(ctx, 21 + fm * 2, 41 + bob, 12 - fm, 13, redF, redT, redS, 5);
  drawBlock(ctx, 65 - fm, 41 + bob, 12 - fm, 13, redF, redT, redS, 5);
  drawBlock(ctx, 22 + fm * 2, 54 + bob, 10 - fm, 14, armF, armT, armS, 4);
  drawBlock(ctx, 66 - fm, 54 + bob, 10 - fm, 14, armF, armT, armS, 4);
  const headY = 16 + bob + (isStunned ? 3 : 0);

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 38 + shift, 46 + bob, 22, 22, "#18181b", "#3f3f46", "#09090b", 4);
    drawBlock(ctx, 36, headY, 26, 23, armF, armT, armS, depth - 1);
    if (fm && pal?.hair) drawHairBlock(ctx, pal.hair, 36, headY, 26, dir);
    return;
  }

  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(36 + shift + i * 6.5, 51 + bob, 4.5, 8);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(36 + shift + i * 6.5, 59 + bob, 4.5, 2.5);
  }
  drawBlock(ctx, 36, headY, 26, 23, armF, armT, armS, depth - 1);
  if (fm && pal?.hair) drawHairBlock(ctx, pal.hair, 36, headY, 26, dir);
  drawBlock(ctx, 31, headY + 12, 6, 8, "#475569", "#64748b", "#1e293b", 3);
  drawBlock(ctx, 61, headY + 12, 6, 8, "#475569", "#64748b", "#1e293b", 3);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#ef4444";
  ctx.fillRect(40 + shift, headY + 8, 7, 5);
  ctx.fillRect(51 + shift, headY + 8, 7, 5);

  if (isAiming) {
    const gunY = 50 + bob;
    drawBlock(ctx, 41 + shift, gunY + 4, 18, 9, redF, redT, redS, 4);
    drawBlock(ctx, 46.5 + shift, gunY + 6, 7, 6, "#334155", "#64748b", "#0f172a", 3);
    drawBlock(ctx, 45.5 + shift, gunY - 2, 9, 8, "#475569", "#94a3b8", "#1e293b", 3.5);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47.5 + shift, gunY, 5, 5);
    const glow = blink ? 6.5 : 5;
    ctx.fillStyle = "rgba(251, 146, 60, 0.85)";
    ctx.fillRect(50 + shift - glow, gunY + 2.5 - glow, glow * 2, glow * 2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(48 + shift, gunY + 0.5, 4, 4);
  } else {
    drawBlock(ctx, 44 + shift, 52 + bob, 40, 8, "#475569", "#94a3b8", "#1e293b", 3.5);
    drawBlock(ctx, 64 + shift, 57 + bob, 12, 5, redF, redT, redS, 3);
  }
}

// 7. 人類擲彈兵 (grenadier)
function drawHumanGrenadier(ctx, t, hit, isStunned, throwProg, blink, dir, pal) {
  const throwing = !isStunned && throwProg > 0;
  const swing = (isStunned || throwing) ? 0 : Math.sin(t * 6.2) * 4;
  const bob = isStunned ? 2 : (throwing ? 2 : Math.abs(Math.cos(t * 6.2)) * 2);
  const fm = pal.isFemale ? 1 : 0;

  const skinF = pal.skin.f, skinT = pal.skin.t, skinS = pal.skin.s;
  const suitF = pal.shirt.f, suitT = pal.shirt.t, suitS = pal.shirt.s;
  const vestF = hit ? "#ffffff" : "#b45309";
  const vestT = hit ? "#ffffff" : "#f59e0b";
  const vestS = hit ? "#e2e8f0" : "#78350f";

  if (dir === "right") {
    const stance = throwing ? 5 : 0;
    drawBlock(ctx, 38 - stance - swing * 0.5, 76, 11 - fm, 28, pal.pants.s, pal.pants.t, pal.pants.f, 4);
    drawBlock(ctx, 48 + stance + swing * 0.5, 76, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 36 + fm, 42 + bob, 24 - fm * 2, 35, suitF, suitT, suitS, 5.5);
    drawBlock(ctx, 38 + fm, 45 + bob, 22 - fm * 2, 24, vestF, vestT, vestS, 6);

    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    if (fm) drawHairBlock(ctx, pal.hair, 38, headY, 22, "right");
    drawBlock(ctx, 35, headY - 3, 27, 11, vestF, vestT, vestS, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (throwing ? "#fde047" : "#fb923c");
    ctx.fillRect(54, headY + 9, 6, 4);

    if (throwing) {
      if (throwProg < 0.68) {
        const pull = Math.min(1, throwProg / 0.35);
        const ax = 36 - pull * 16;
        const ay = 36 - pull * 14;
        drawBlock(ctx, ax, ay, 14, 10 - fm, suitF, suitT, suitS, 4);
        drawBlock(ctx, ax - 6, ay - 6, 10, 10, blink ? "#ef4444" : "#facc15", "#fef08a", "#b45309", 3);
      } else {
        const whip = (throwProg - 0.68) / 0.32;
        drawBlock(ctx, 52 + whip * 12, 42 + whip * 6, 18, 10 - fm, suitF, suitT, suitS, 4);
        drawBlock(ctx, 72 + whip * 18, 34 - whip * 16, 8, 8, "#facc15", "#fef08a", "#b45309", 3);
      }
    } else {
      drawBlock(ctx, 45, 46 + bob + swing * 0.4, 11 - fm * 2, 22, suitF, suitT, suitS, 4);
    }
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 8.5 : 6;
  const shift = dir === "front_right" ? 3 : (dir === "back_right" ? -3 : 0);
  const armW = fm ? 8 : 10;

  const stance = throwing ? 3 : 0;
  drawBlock(ctx, 35 - stance + fm, 76 + swing * 0.3, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);
  drawBlock(ctx, 51 + stance, 76 - swing * 0.3, 11 - fm, 28, pal.pants.f, pal.pants.t, pal.pants.s, 4);
  drawBlock(ctx, 33 + fm * 2, 42 + bob, 32 - fm * 4, 35, suitF, suitT, suitS, depth);
  drawBlock(ctx, 35 + fm * 2, 45 + bob, 28 - fm * 4, 24, vestF, vestT, vestS, depth + 0.5);
  const leftArmY = throwing ? 42 + bob : 46 + bob - swing * 0.4;
  drawBlock(ctx, (throwing ? 18 : 22) + fm * 3, leftArmY, armW + (throwing ? 1 : 0), throwing ? 14 : 22, suitF, suitT, suitS, 4);

  const headY = 16 + bob + (isStunned ? 3 : 0);
  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 39 + shift, 48 + bob, 20, 18, "#78350f", "#b45309", "#451a03", 4);
    drawBlock(ctx, 37, headY, 24, 23, skinS, skinF, skinS, depth);
    if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
    drawBlock(ctx, 34, headY - 3, 30, 16, vestF, vestT, vestS, depth + 0.5);
  } else {
    for (let i = 0; i < 3; i++) {
      drawBlock(ctx, 37 + shift + i * 8.5, 51 + bob, 6, 8, "#4d7c0f", "#84cc16", "#365314", 2);
    }
    drawBlock(ctx, 37, headY, 24, 23, skinF, skinT, skinS, depth);
    if (fm) drawHairBlock(ctx, pal.hair, 37, headY, 24, dir);
    drawBlock(ctx, 34, headY - 3, 30, 11, vestF, vestT, vestS, depth + 0.5);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(39 + shift, headY + 8, 20, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (throwing ? "#fde047" : "#fb923c");
    ctx.fillRect(41 + shift, headY + 9.5, 16, 3);
  }

  if (throwing) {
    if (throwProg < 0.68) {
      const lift = Math.min(1, throwProg / 0.35);
      const armY = 44 - lift * 30;
      drawBlock(ctx, 66 - fm, armY, armW, 24, suitF, suitT, suitS, 4);
      const gColF = blink ? "#ef4444" : "#facc15";
      const gColT = blink ? "#fca5a5" : "#fef08a";
      drawBlock(ctx, 66 - fm, armY - 10, 11, 11, gColF, gColT, "#b45309", 3.5);
      ctx.fillStyle = "rgba(250, 204, 21, 0.32)";
      ctx.beginPath();
      ctx.arc(71.5 - fm, armY - 4.5, 11 + lift * 4, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const whip = (throwProg - 0.68) / 0.32;
      drawBlock(ctx, 66 + whip * 8, 42 + whip * 12, 16, 10 - fm, suitF, suitT, suitS, 4);
      drawBlock(ctx, 82 + whip * 12, 34 - whip * 18, 8, 8, "#facc15", "#fef08a", "#b45309", 3);
    }
  } else {
    drawBlock(ctx, 66 - fm, 46 + bob + swing * 0.4, armW, 22, suitF, suitT, suitS, 4);
  }
}

// 8. 攻擊無人機 (drone)
function drawDrone(ctx, t, hit, isStunned, aimProg, dir) {
  const hoverY = isStunned ? 48 : (26 + Math.sin(t * 5.2) * 6.5);
  const tilt = isStunned ? 0.16 : Math.sin(t * 3.1) * 0.06;

  ctx.save();
  ctx.translate(50, hoverY + 12);
  ctx.rotate(tilt);
  ctx.translate(-50, -(hoverY + 12));

  const bodyF = hit ? "#ffffff" : "#334155";
  const bodyT = hit ? "#ffffff" : "#64748b";
  const bodyS = hit ? "#e2e8f0" : "#0f172a";
  const rotorW = isStunned ? 14 : (10 + Math.abs(Math.sin(t * 48)) * 18);

  drawBlock(ctx, 14, hoverY + 6, 72, 6, "#1e293b", "#475569", "#0f172a", 3);
  drawBlock(ctx, 12, hoverY + 2, 10, 10, bodyF, bodyT, bodyS, 3);
  drawBlock(ctx, 78, hoverY + 2, 10, 10, bodyF, bodyT, bodyS, 3);

  ctx.fillStyle = isStunned ? "#64748b" : "rgba(226, 232, 240, 0.72)";
  ctx.fillRect(17 - rotorW / 2, hoverY - 2, rotorW, 3);
  ctx.fillRect(83 - rotorW / 2, hoverY - 2, rotorW, 3);

  drawBlock(ctx, 32, hoverY, 36, 22, bodyF, bodyT, bodyS, 6);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(35, hoverY + 3, 30, 3);

  if (dir === "back" || dir === "back_right") {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(39, hoverY + 9, 22, 8);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(42, hoverY + 11, 5, 4);
    ctx.fillRect(53, hoverY + 11, 5, 4);
  } else if (dir === "right") {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(58, hoverY + 8, 10, 10);
    ctx.fillStyle = isStunned ? "#60a5fa" : (aimProg > 0 ? "#fde047" : "#ef4444");
    ctx.fillRect(62, hoverY + 10.5, 6, 5);
    drawBlock(ctx, 50, hoverY + 22, 24, 6, "#1e293b", "#334155", "#090d16", 3);
  } else {
    const sh = dir === "front_right" ? 5 : 0;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(42 + sh, hoverY + 8, 16, 10);
    ctx.fillStyle = isStunned ? "#60a5fa" : (aimProg > 0 ? "#fde047" : "#ef4444");
    ctx.fillRect(46 + sh, hoverY + 10.5, 8, 5);
    drawBlock(ctx, 44 + sh, hoverY + 22, 12, 8, "#1e293b", "#334155", "#090d16", 3);
  }

  ctx.restore();
}

// 9. 人類重裝無畏指揮官 (boss)
function drawHumanBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink, dir) {
  const swing = isStunned ? 0 : Math.sin(t * (enraged ? 7.5 : 5.2)) * 5;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * (enraged ? 7.5 : 5.2))) * 3;
  const shakeX = isCharging ? Math.sin(t * 55) * 2.5 : 0;

  ctx.save();
  ctx.translate(shakeX, 0);

  const mainF = hit ? "#ffffff" : (isCharging && blink ? "#991b1b" : (enraged ? "#7f1d1d" : "#334155"));
  const mainT = hit ? "#ffffff" : (isCharging && blink ? "#dc2626" : (enraged ? "#b91c1c" : "#475569"));
  const mainS = hit ? "#e2e8f0" : "#1e293b";
  const armF = hit ? "#ffffff" : (hasArmor ? "#0284c7" : "#475569");
  const armT = hit ? "#ffffff" : (hasArmor ? "#38bdf8" : "#64748b");
  const armS = hit ? "#e2e8f0" : (hasArmor ? "#0369a1" : "#1e293b");
  const coreCol = isCharging ? (blink ? "#ffffff" : "#fde047") : (hasArmor ? "#38bdf8" : (enraged ? "#ef4444" : "#f59e0b"));

  if (dir === "right") {
    drawBlock(ctx, 35 - swing * 0.6, 74, 16, 32, mainS, mainT, mainF, 6);
    drawBlock(ctx, 47 + swing * 0.6, 74, 16, 32, mainF, mainT, mainS, 6);
    drawBlock(ctx, 19, 36 + bob, 15, 34, "#1e293b", "#334155", "#0f172a", 6);
    ctx.fillStyle = coreCol;
    ctx.fillRect(21, 44 + bob, 8, 16);
    drawBlock(ctx, 31, 34 + bob, 36, 42, mainF, mainT, mainS, 8);
    drawBlock(ctx, 40, 31 + bob, 19, 17, armF, armT, armS, 6);
    const headY = 10 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 36, headY, 26, 22, mainF, mainT, mainS, 6.5);
    drawBlock(ctx, 38, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
    ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#38bdf8");
    ctx.fillRect(54, headY + 9, 8, 5);
    drawBlock(ctx, 46, 50 + bob, 38, 12, "#475569", "#94a3b8", "#1e293b", 5);
    drawBlock(ctx, 84, 52 + bob, 12, 8, "#1e293b", "#64748b", "#09090b", 3);
    ctx.restore();
    return;
  }

  const isDiag = dir === "front_right" || dir === "back_right";
  const depth = isDiag ? 11 : 9;
  const shift = dir === "front_right" ? 4 : (dir === "back_right" ? -4 : 0);

  drawBlock(ctx, 29, 74 + swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 53, 74 - swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 25, 34 + bob, 48, 42, mainF, mainT, mainS, depth);
  drawBlock(ctx, 30, 29 + bob, 38, 8, "#1e293b", "#334155", "#0f172a", depth - 1);

  drawBlock(ctx, 11, 31 + bob, 17, 17, armF, armT, armS, 7);
  drawBlock(ctx, 70, 31 + bob, 17, 17, armF, armT, armS, 7);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(13, 36 + bob, 13, 4);
  ctx.fillRect(72, 36 + bob, 13, 4);

  drawBlock(ctx, 13, 48 + bob - swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 72, 48 + bob + swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 14, 72 + bob - swing * 0.45, 11, 11, "#64748b", "#94a3b8", "#1e293b", 5);
  drawBlock(ctx, 73, 72 + bob + swing * 0.45, 11, 11, "#64748b", "#94a3b8", "#1e293b", 5);

  const headY = 10 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 35, headY, 28, 22, mainF, mainT, mainS, depth - 2);
  drawBlock(ctx, 34, headY - 2, 30, 7, "#1e293b", "#334155", "#0f172a", depth - 2);

  if (dir === "back" || dir === "back_right") {
    drawBlock(ctx, 33 + shift, 40 + bob, 32, 30, "#1e293b", "#334155", "#0f172a", 6);
    ctx.fillStyle = coreCol;
    ctx.fillRect(42 + shift, 47 + bob, 14, 16);
    drawBlock(ctx, 31, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
  } else {
    ctx.fillStyle = coreCol;
    ctx.fillRect(41 + shift, 46 + bob, 16, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(45 + shift, 50 + bob, 8, 8);
    drawBlock(ctx, 64, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(38 + shift, headY + 8, 22, 8);
    ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#38bdf8");
    ctx.fillRect(40 + shift, headY + 10, 18, 4);
  }

  ctx.restore();
}

// ==========================================================
// 二、保留殭屍模型（供殭屍副本直接呼叫）
// ==========================================================

function drawZombieRusher(ctx, t, hit, isStunned) {
  const swing = isStunned ? 0 : Math.sin(t * 11) * 7;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * 11)) * 3.5;

  const skinF = hit ? "#ffffff" : "#4d7c0f";
  const skinT = hit ? "#ffffff" : "#65a30d";
  const skinS = hit ? "#e2e8f0" : "#365314";
  const vestF = hit ? "#ffffff" : "#334155";
  const vestT = hit ? "#ffffff" : "#475569";
  const vestS = hit ? "#e2e8f0" : "#1e293b";
  const pantF = hit ? "#ffffff" : "#1e293b";
  const pantT = hit ? "#ffffff" : "#334155";
  const pantS = hit ? "#e2e8f0" : "#0f172a";

  drawBlock(ctx, 35, 76 + swing * 0.45, 11, 28 - swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.45, 11, 28 + swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 33, 42 + bob, 31, 35, vestF, vestT, vestS, 6);
  drawBlock(ctx, 21, 45 + bob - swing * 0.5, 10, 26, skinF, skinT, skinS, 4);
  drawBlock(ctx, 66, 44 + bob + swing * 0.5, 10, 25, skinF, skinT, skinS, 4);

  const headY = 17 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 36, headY, 25, 23, skinF, skinT, skinS, 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#ff4d5e";
  ctx.fillRect(40, headY + 11, 6, 4);
  ctx.fillRect(51, headY + 11, 6, 4);
}

function drawZombieBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink) {
  const swing = isStunned ? 0 : Math.sin(t * (enraged ? 7.5 : 5.2)) * 5;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * (enraged ? 7.5 : 5.2))) * 3;
  const shakeX = isCharging ? Math.sin(t * 55) * 2.5 : 0;

  ctx.save();
  ctx.translate(shakeX, 0);

  const mainF = hit ? "#ffffff" : (isCharging && blink ? "#991b1b" : (enraged ? "#365314" : "#3f6212"));
  const mainT = hit ? "#ffffff" : (isCharging && blink ? "#dc2626" : (enraged ? "#4d7c0f" : "#65a30d"));
  const mainS = hit ? "#e2e8f0" : "#1a2e05";
  const armF = hit ? "#ffffff" : (hasArmor ? "#15803d" : "#3f3f46");
  const armT = hit ? "#ffffff" : (hasArmor ? "#22c55e" : "#52525b");
  const armS = hit ? "#e2e8f0" : (hasArmor ? "#14532d" : "#27272a");

  drawBlock(ctx, 29, 74 + swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 53, 74 - swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 25, 34 + bob, 48, 42, mainF, mainT, mainS, 9);

  const coreCol = isCharging ? (blink ? "#ffffff" : "#fde047") : (hasArmor ? "#4ade80" : "#ef4444");
  ctx.fillStyle = coreCol;
  ctx.fillRect(41, 46 + bob, 16, 16);

  drawBlock(ctx, 11, 31 + bob, 17, 17, armF, armT, armS, 7);
  drawBlock(ctx, 70, 31 + bob, 17, 17, armF, armT, armS, 7);
  drawBlock(ctx, 13, 48 + bob - swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 72, 48 + bob + swing * 0.45, 13, 28, mainF, mainT, mainS, 6);

  const headY = 11 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 35, headY, 28, 22, mainF, mainT, mainS, 7);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#ef4444");
  ctx.fillRect(40, headY + 9, 7, 5);
  ctx.fillRect(51, headY + 9, 7, 5);

  ctx.restore();
}

// ==========================================================
// 三、雙層 8 方向裝甲車／主戰坦克、8 面男女 NPC、真人玩家（含走跑動作）與紙娃娃預覽
// ==========================================================
export function drawArmoredVehicle(ctx, vehicle, x, y, w, h, now, playerLat, playerLng) {
  if (!vehicle) return;
  const fx = getMobFx(vehicle, now);
  const hit = now < fx.hitUntil;
  const isTank = vehicle.kind === "tank" || vehicle.isTank;
  const isCharging = Boolean(vehicle.chargeEndAt && now < vehicle.chargeEndAt);
  const recoilOffset = now < (vehicle.recoilUntil || 0) ? 7 : 0;
  const bob = Math.sin(now * 0.012) * 1.4;

  const hullRaw = resolveViewDir8(
    vehicle.heading ?? 0,
    vehicle.dispLat ?? vehicle.lat,
    vehicle.dispLng ?? vehicle.lng,
    playerLat,
    playerLng
  );
  const turretRaw = resolveViewDir8(
    vehicle.turretHeading ?? vehicle.heading ?? 0,
    vehicle.dispLat ?? vehicle.lat,
    vehicle.dispLng ?? vehicle.lng,
    playerLat,
    playerLng
  );
  const hull = normalizeDir8(hullRaw);
  const turret = normalizeDir8(turretRaw);

  const scale = Math.min(w / 128, h / 96);
  const drawW = 128 * scale;
  const drawH = 96 * scale;
  const ox = x + (w - drawW) / 2 + (hit ? fx.hitDir * 2.5 : 0);
  const oy = y + (h - drawH) / 2;

  const bodyF = hit ? "#ffffff" : (isTank ? "#3f6212" : "#334155");
  const bodyT = hit ? "#ffffff" : (isTank ? "#65a30d" : "#64748b");
  const bodyS = hit ? "#e2e8f0" : (isTank ? "#1a2e05" : "#0f172a");
  const trackF = hit ? "#ffffff" : "#1e293b";
  const trackT = hit ? "#ffffff" : "#475569";
  const trackS = hit ? "#e2e8f0" : "#090d16";

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.ellipse(64, 84, 54, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 第 1 層：下層車身與履帶/輪組（獨立 8 面渲染）
  ctx.save();
  if (hull.mirror) {
    ctx.translate(128, 0);
    ctx.scale(-1, 1);
  }
  const treadStep = Math.floor(now / 80) % 6;
  if (hull.base === "right") {
    drawBlock(ctx, 14, 56 + bob, 100, 18, trackF, trackT, trackS, 6);
    ctx.fillStyle = "#94a3b8";
    for (let i = 0; i < 5; i++) ctx.fillRect(20 + i * 19 + treadStep, 60 + bob, 8, 8);
    drawBlock(ctx, 16, 40 + bob, 96, 18, bodyF, bodyT, bodyS, 8);
  } else if (hull.base === "front_right") {
    drawBlock(ctx, 14, 56 + bob, 20, 18, trackF, trackT, trackS, 8);
    drawBlock(ctx, 36, 58 + bob, 76, 17, trackF, trackT, trackS, 7);
    ctx.fillStyle = "#94a3b8";
    for (let i = 0; i < 4; i++) ctx.fillRect(42 + i * 17 + treadStep * 0.6, 62 + bob, 7, 7);
    drawBlock(ctx, 20, 41 + bob, 86, 20, bodyF, bodyT, bodyS, 11);
    ctx.fillStyle = isCharging ? "#fde047" : "#facc15";
    ctx.fillRect(26, 51 + bob, 9, 5);
    ctx.fillRect(46, 51 + bob, 9, 5);
  } else if (hull.base === "back_right") {
    drawBlock(ctx, 18, 57 + bob, 74, 17, trackF, trackT, trackS, 7);
    drawBlock(ctx, 94, 55 + bob, 18, 18, trackF, trackT, trackS, 6);
    drawBlock(ctx, 20, 41 + bob, 86, 20, bodyF, bodyT, bodyS, 11);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(24, 50 + bob, 8, 4.5);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(36, 45 + bob, 20, 8);
  } else if (hull.base === "back") {
    drawBlock(ctx, 16, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 94, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 28, 42 + bob, 72, 24, bodyF, bodyT, bodyS, 10);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(34, 52 + bob, 10, 5);
    ctx.fillRect(84, 52 + bob, 10, 5);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(50, 48 + bob, 28, 10);
  } else {
    drawBlock(ctx, 16, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 94, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 28, 42 + bob, 72, 24, bodyF, bodyT, bodyS, 10);
    ctx.fillStyle = isCharging ? "#fde047" : "#facc15";
    ctx.fillRect(34, 56 + bob, 10, 6);
    ctx.fillRect(84, 56 + bob, 10, 6);
  }
  ctx.restore();

  // 第 2 層：上層獨立旋轉砲塔與主砲管（獨立 8 面渲染）
  ctx.save();
  if (turret.mirror) {
    ctx.translate(128, 0);
    ctx.scale(-1, 1);
  }
  const barrelLen = isTank ? 44 : 30;
  const barrelH = isTank ? 8 : 5.5;
  if (turret.base === "right") {
    drawBlock(ctx, 36, 22 + bob, 52, 18, bodyF, bodyT, bodyS, 7);
    drawBlock(ctx, 88 - recoilOffset, 27 + bob, barrelLen, barrelH, "#475569", "#94a3b8", "#1e293b", 3);
  } else if (turret.base === "front_right") {
    drawBlock(ctx, 36, 22 + bob, 52, 19, bodyF, bodyT, bodyS, 9);
    ctx.save();
    ctx.translate(76 - recoilOffset * 0.6, 33 + bob);
    ctx.rotate(0.45);
    drawBlock(ctx, 0, -barrelH / 2, barrelLen * 0.9, barrelH, "#475569", "#94a3b8", "#1e293b", 3);
    ctx.restore();
    ctx.fillStyle = isCharging ? "#ef4444" : "#38bdf8";
    ctx.fillRect(58, 27 + bob, 10, 5);
  } else if (turret.base === "back_right") {
    drawBlock(ctx, 36, 22 + bob, 52, 19, bodyF, bodyT, bodyS, 9);
    ctx.save();
    ctx.translate(78 - recoilOffset * 0.6, 25 + bob);
    ctx.rotate(-0.35);
    drawBlock(ctx, 0, -barrelH / 2, barrelLen * 0.8, barrelH, "#475569", "#94a3b8", "#1e293b", 3);
    ctx.restore();
    drawBlock(ctx, 42, 15 + bob, 8, 9, "#64748b", "#cbd5e1", "#334155", 2);
  } else if (turret.base === "back") {
    drawBlock(ctx, 38, 22 + bob, 52, 20, bodyF, bodyT, bodyS, 8);
    drawBlock(ctx, 60, 12 + bob, 8, 12, "#64748b", "#cbd5e1", "#334155", 2);
  } else {
    drawBlock(ctx, 38, 22 + bob, 52, 20, bodyF, bodyT, bodyS, 8);
    drawBlock(ctx, 60, 32 + bob - recoilOffset * 0.5, barrelH, barrelLen * 0.75, "#475569", "#94a3b8", "#1e293b", 3);
    ctx.fillStyle = isCharging ? "#ef4444" : "#38bdf8";
    ctx.fillRect(46, 27 + bob, 10, 5);
  }
  ctx.restore();

  ctx.restore();
}

// 戰場／道路 NPC（8 面視角＋套用男女多樣化人物自訂外觀）
export function drawFieldNPC(ctx, npc, x, y, w, h, now, viewDir = "front") {
  if (!npc) return;
  const role = npc.role || "merchant";
  const bob = Math.sin(now * 0.004) * 2.2;
  const scale = Math.min(w / 96, h / 112);
  const drawW = 96 * scale;
  const drawH = 112 * scale;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  const app = npc.appearance || generateAppearanceFromSeed(npc.id || npc.name || role);
  const pal = resolveAppearancePalette(app, false);
  const fm = pal.isFemale ? 1 : 0;

  const roleAccent = {
    merchant:      { accent: "#facc15", badge: "黑市" },
    wounded_pmc:   { accent: "#4ade80", badge: "救援" },
    intel_officer: { accent: "#38bdf8", badge: "情報" },
    engineer:      { accent: "#fb923c", badge: "工程" },
    road_npc:      { accent: "#c084fc", badge: "委託" },
  };
  const meta = roleAccent[role] || roleAccent.merchant;
  const norm = normalizeDir8(viewDir);
  const shift = norm.base === "front_right" ? 3 : (norm.base === "back_right" ? -3 : 0);

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  ctx.strokeStyle = meta.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(48, 104, 24 + Math.sin(now * 0.006) * 2, 5.5, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  if (norm.mirror) {
    ctx.translate(96, 0);
    ctx.scale(-1, 1);
  }

  if (norm.base === "right") {
    drawBlock(ctx, 41, 74, 11 - fm, 22, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 41, 96, 12 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);
    drawBlock(ctx, 36 + fm, 40 + bob, 22 - fm * 2, 35, pal.shirt.f, pal.shirt.t, pal.shirt.s, 5.5);
    drawBlock(ctx, 36, 15 + bob, 22, 23, pal.skin.f, pal.skin.t, pal.skin.s, 5.5);
    drawHairBlock(ctx, pal.hair, 36, 15 + bob, 22, "right");
    ctx.fillStyle = meta.accent;
    ctx.fillRect(52, 24 + bob, 5, 4);
    if (fm) drawFemaleFaceDetail(ctx, 52, 52, 24 + bob, "right");
  } else {
    const depth = (norm.base === "front_right" || norm.base === "back_right") ? 8 : 6;
    drawBlock(ctx, 33 + fm, 74, 11 - fm, 22, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 33 + fm, 96, 11 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);
    drawBlock(ctx, 50, 74, 11 - fm, 22, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 50, 96, 11 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);
    drawBlock(ctx, 31 + fm * 2, 40 + bob, 32 - fm * 4, 35, pal.shirt.f, pal.shirt.t, pal.shirt.s, depth);
    drawBlock(ctx, 21 + fm * 3, 43 + bob, 9 - fm * 1.5, 23, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
    drawBlock(ctx, 64 - fm * 1.5, 43 + bob, 9 - fm * 1.5, 23, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
    drawBlock(ctx, 34, 15 + bob, 24, 23, norm.base.startsWith("back") ? pal.skin.s : pal.skin.f, pal.skin.t, pal.skin.s, depth);
    drawHairBlock(ctx, pal.hair, 34, 15 + bob, 24, norm.base);

    if (!norm.base.startsWith("back")) {
      ctx.fillStyle = meta.accent;
      ctx.fillRect(38 + shift, 24 + bob, 6, 4);
      ctx.fillRect(49 + shift, 24 + bob, 6, 4);
      if (fm) drawFemaleFaceDetail(ctx, 38 + shift, 49 + shift, 24 + bob, norm.base);
    }
  }
  ctx.restore();

  ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
  ctx.fillRect(24, -4 + bob, 44, 14);
  ctx.strokeStyle = meta.accent;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(24, -4 + bob, 44, 14);
  ctx.fillStyle = meta.accent;
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(meta.badge, 46, 6 + bob);

  ctx.restore();
}

// 真人玩家／隊友 8 面立體人物模型（V11.5：即時同步站立 idle / 走路 walk / 跑步 run 與防毒面具狀態）
function resolvePlayerMoveState(player) {
  if (player.moveState === "run" || player.moveState === "walk" || player.moveState === "idle") {
    return player.moveState;
  }
  const spd = Number(player.speedKmh || 0);
  if (spd >= 7.5) return "run";
  if (spd >= 1.8) return "walk";
  return "idle";
}

export function drawPlayerAvatar(ctx, player, x, y, w, h, now, viewDir = "front", isAlly = false) {
  if (!player) return;
  const seedKey = player.uid || player.codename || "p";
  const app = player.appearance || generateAppearanceFromSeed(seedKey);
  const pal = resolveAppearancePalette(app, false);
  const fm = pal.isFemale ? 1 : 0;

  const moveState = resolvePlayerMoveState(player);
  const isRun = moveState === "run";
  const isWalk = moveState === "walk";
  const phaseOffset = (hashStr(seedKey) % 100) * 0.0628;
  const t = now * 0.001 + phaseOffset;

  const strideFreq = isRun ? 12.5 : (isWalk ? 7.4 : 0);
  const strideSin = strideFreq > 0 ? Math.sin(t * strideFreq) : 0;
  const strideCos = strideFreq > 0 ? Math.cos(t * strideFreq) : 0;

  const legSwing = isRun ? strideSin * 10.5 : (isWalk ? strideSin * 5.6 : 0);
  const armSwing = isRun ? strideSin * 8.5 : (isWalk ? strideSin * 4.4 : 0);
  const bob = isRun
    ? Math.abs(strideCos) * 4.4
    : (isWalk ? Math.abs(strideCos) * 2.2 : Math.sin(t * 3.2) * 1.1);
  const sideLeanRad = isRun ? 0.09 : (isWalk ? 0.03 : 0);

  const norm = normalizeDir8(viewDir);
  const shift = norm.base === "front_right" ? 3 : (norm.base === "back_right" ? -3 : 0);

  const scale = Math.min(w / 96, h / 112);
  const drawW = 96 * scale;
  const drawH = 112 * scale;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  // 地面陰影（跑步時隨跳動略微縮放）
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  ctx.ellipse(48, 104, isRun ? 24 - bob * 0.5 : 22, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // 跑步時腳底輕微揚塵特效
  if (isRun) {
    const dustPhase = (t * 6) % 1;
    ctx.fillStyle = `rgba(226, 232, 240, ${(0.36 * (1 - dustPhase)).toFixed(2)})`;
    const dx = norm.mirror ? 14 : -14;
    ctx.beginPath();
    ctx.arc(48 + dx * (0.4 + dustPhase), 102 - dustPhase * 6, 3 + dustPhase * 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  if (norm.mirror) {
    ctx.translate(96, 0);
    ctx.scale(-1, 1);
  }

  const vestCol = isAlly ? ["#1d4ed8", "#3b82f6", "#1e3a8a"] : ["#334155", "#475569", "#1e293b"];
  if (norm.base === "right") {
    // 側面雙腿前後跨步
    const backLegX = 40 - legSwing * 0.92;
    const frontLegX = 43 + legSwing * 0.92;
    const backLift = Math.max(0, -legSwing * 0.32);
    const frontLift = Math.max(0, legSwing * 0.32);

    drawBlock(ctx, backLegX, 74 - backLift * 0.4, 11 - fm, 22 - backLift * 0.45, pal.pants.s, pal.pants.t, pal.pants.f, 4);
    drawBlock(ctx, backLegX, 96 - backLift * 0.85, 12 - fm, 6, pal.shoes.s, pal.shoes.f, pal.shoes.s, 4);

    drawBlock(ctx, frontLegX, 74 - frontLift * 0.4, 11 - fm, 22 - frontLift * 0.45, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, frontLegX, 96 - frontLift * 0.85, 12 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);

    // 上半身依走跑狀態微微前傾
    ctx.save();
    ctx.translate(47, 74);
    ctx.rotate(sideLeanRad);
    ctx.translate(-47, -74);

    // 後側擺臂
    if (isWalk || isRun) {
      drawBlock(ctx, 41 - armSwing * 0.72, 43 + bob, 8.5 - fm * 1.2, 21, pal.shirt.s, pal.shirt.f, pal.shirt.s, 3.5);
    }

    drawBlock(ctx, 36 + fm, 40 + bob, 22 - fm * 2, 35, pal.shirt.f, pal.shirt.t, pal.shirt.s, 5.5);
    if ((player.armorHp ?? 100) > 0) drawBlock(ctx, 37 + fm, 43 + bob, 20 - fm * 2, 23, vestCol[0], vestCol[1], vestCol[2], 6);
    drawBlock(ctx, 36, 15 + bob, 22, 23, pal.skin.f, pal.skin.t, pal.skin.s, 5.5);
    drawHairBlock(ctx, pal.hair, 36, 15 + bob, 22, "right");
    if ((player.helmetTier || 0) > 0) drawBlock(ctx, 35, 13 + bob, 24, 9, "#334155", "#64748b", "#0f172a", 6);
    if (fm) drawFemaleFaceDetail(ctx, 52, 52, 24 + bob, "right");
    if (player.gasMaskOn) {
      drawBlock(ctx, 53, 27 + bob, 8, 8, "#1e293b", "#334155", "#0f172a", 3.5);
      drawBlock(ctx, 58, 30 + bob, 5, 5, "#4d7c0f", "#65a30d", "#365314", 2.5);
    }

    // 前側擺臂（未舉盾時隨步伐前後擺動）
    if (player.riotActive) {
      drawBlock(ctx, 60, 30 + bob, 10, 50, "#0284c7", "#38bdf8", "#0369a1", 4);
    } else {
      drawBlock(ctx, 42 + armSwing * 0.82, 43 + bob, 9 - fm * 1.5, 21, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
      drawBlock(ctx, 42 + armSwing * 0.82, 64 + bob, 9 - fm * 1.5, 5, pal.skin.f, pal.skin.t, pal.skin.s, 3.5);
    }
    ctx.restore();
  } else {
    const depth = (norm.base === "front_right" || norm.base === "back_right") ? 8 : 6;
    const legLOff = legSwing * 0.45;
    const legROff = -legSwing * 0.45;
    const armLOff = -armSwing * 0.55;
    const armROff = armSwing * 0.55;
    const leanY = isRun ? 2.2 : 0;

    // 雙腿高低交錯跨步
    drawBlock(ctx, 33 + fm, 74 + legLOff, 11 - fm, 22 - legLOff * 0.45, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 33 + fm, 96 + legLOff * 0.55, 11 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);
    drawBlock(ctx, 50, 74 + legROff, 11 - fm, 22 - legROff * 0.45, pal.pants.f, pal.pants.t, pal.pants.s, 4);
    drawBlock(ctx, 50, 96 + legROff * 0.55, 11 - fm, 6, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);

    // 軀幹與防彈背心
    drawBlock(ctx, 31 + fm * 2, 40 + bob + leanY, 32 - fm * 4, 35, pal.shirt.f, pal.shirt.t, pal.shirt.s, depth);
    if ((player.armorHp ?? 100) > 0) drawBlock(ctx, 33 + fm * 2, 43 + bob + leanY, 28 - fm * 4, 23, vestCol[0], vestCol[1], vestCol[2], depth + 0.5);

    // 左右手臂與手掌隨步伐交替擺動
    const armH = 23 - (isRun ? 2 : 0);
    drawBlock(ctx, 21 + fm * 3, 43 + bob + leanY + armLOff, 9 - fm * 1.5, armH, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
    drawBlock(ctx, 21 + fm * 3, 43 + bob + leanY + armLOff + armH, 9 - fm * 1.5, 4.5, pal.skin.f, pal.skin.t, pal.skin.s, 3.5);

    drawBlock(ctx, 64 - fm * 1.5, 43 + bob + leanY + armROff, 9 - fm * 1.5, armH, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
    drawBlock(ctx, 64 - fm * 1.5, 43 + bob + leanY + armROff + armH, 9 - fm * 1.5, 4.5, pal.skin.f, pal.skin.t, pal.skin.s, 3.5);

    // 頭部與頭盔
    const headY = 15 + bob + leanY;
    drawBlock(ctx, 34, headY, 24, 23, norm.base.startsWith("back") ? pal.skin.s : pal.skin.f, pal.skin.t, pal.skin.s, depth);
    drawHairBlock(ctx, pal.hair, 34, headY, 24, norm.base);
    if ((player.helmetTier || 0) > 0) drawBlock(ctx, 33, headY - 2, 26, 9, "#334155", "#64748b", "#0f172a", depth);
    if (!norm.base.startsWith("back")) {
      ctx.fillStyle = isAlly ? "#38bdf8" : "#ef4444";
      ctx.fillRect(38 + shift, headY + 9, 6, 3.5);
      ctx.fillRect(49 + shift, headY + 9, 6, 3.5);
      if (fm) drawFemaleFaceDetail(ctx, 38 + shift, 49 + shift, headY + 9, norm.base);
      if (player.gasMaskOn) {
        drawBlock(ctx, 40 + shift, headY + 13, 12, 8, "#1e293b", "#334155", "#0f172a", 3.5);
        drawBlock(ctx, 49 + shift, headY + 15, 6, 6, "#4d7c0f", "#65a30d", "#365314", 2.5);
      }
      if (player.riotActive) drawBlock(ctx, 14 + shift, 30 + bob + leanY, 24, 50, "#0284c7", "#38bdf8", "#0369a1", 5);
    }
  }
  ctx.restore();
  ctx.restore();
}

// 方塊體素風格背包紙娃娃預覽繪製（顯示性別/膚色/髮型/衣褲鞋 + 頭盔/防彈背心/包包插槽）
export function drawPaperdollPreview(canvas, appearance, equip = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const cw = canvas.width;
  const ch = canvas.height;
  ctx.clearRect(0, 0, cw, ch);

  const pal = resolveAppearancePalette(appearance || DEFAULT_APPEARANCE, false);
  const fm = pal.isFemale ? 1 : 0;
  const scale = Math.min(cw / 96, ch / 120);
  const ox = (cw - 96 * scale) / 2;
  const oy = (ch - 120 * scale) / 2 + 4;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  ctx.ellipse(48, 108, 24, 5.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if ((equip.bagTier || 1) >= 2) {
    const bagC = equip.bagTier >= 4 ? ["#b45309", "#d97706", "#78350f"] : (equip.bagTier === 3 ? ["#365314", "#4d7c0f", "#1a2e05"] : ["#334155", "#475569", "#1e293b"]);
    drawBlock(ctx, 24, 42, 46, 32, bagC[0], bagC[1], bagC[2], 7);
  }

  drawBlock(ctx, 33 + fm, 76, 12 - fm, 22, pal.pants.f, pal.pants.t, pal.pants.s, 4);
  drawBlock(ctx, 33 + fm, 98, 12 - fm, 7, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);
  drawBlock(ctx, 49, 76, 12 - fm, 22, pal.pants.f, pal.pants.t, pal.pants.s, 4);
  drawBlock(ctx, 49, 98, 12 - fm, 7, pal.shoes.f, pal.shoes.t, pal.shoes.s, 4);

  drawBlock(ctx, 31 + fm * 2, 41, 32 - fm * 4, 35, pal.shirt.f, pal.shirt.t, pal.shirt.s, 6);
  drawBlock(ctx, 20 + fm * 3, 42, 10 - fm * 2, 26, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
  drawBlock(ctx, 20 + fm * 3, 68, 10 - fm * 2, 6, pal.skin.f, pal.skin.t, pal.skin.s, 4);
  drawBlock(ctx, 64 - fm, 42, 10 - fm * 2, 26, pal.shirt.f, pal.shirt.t, pal.shirt.s, 4);
  drawBlock(ctx, 64 - fm, 68, 10 - fm * 2, 6, pal.skin.f, pal.skin.t, pal.skin.s, 4);

  if ((equip.armorHp ?? 200) > 0) {
    drawBlock(ctx, 33 + fm * 2, 44, 28 - fm * 4, 25, "#334155", "#475569", "#1e293b", 6.5);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(38 + fm, 52, 18 - fm * 2, 4);
  }

  drawBlock(ctx, 35, 16, 24, 24, pal.skin.f, pal.skin.t, pal.skin.s, 6);
  drawHairBlock(ctx, pal.hair, 35, 16, 24, "front");
  if ((equip.helmetTier || 0) > 0) {
    const hCol = equip.helmetTier >= 3 ? ["#1e3a8a", "#3b82f6", "#172554"] : (equip.helmetTier === 2 ? ["#334155", "#64748b", "#0f172a"] : ["#3f6212", "#65a30d", "#1a2e05"]);
    drawBlock(ctx, 33, 13, 28, 11, hCol[0], hCol[1], hCol[2], 6.5);
  }
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(40, 26, 4.5, 4);
  ctx.fillRect(50, 26, 4.5, 4);
  if (fm) drawFemaleFaceDetail(ctx, 40, 50, 26, "front");
  if (equip.gasMaskOn) {
    drawBlock(ctx, 41, 31, 12, 8, "#1e293b", "#334155", "#0f172a", 3.5);
    drawBlock(ctx, 50, 33, 6, 6, "#4d7c0f", "#65a30d", "#365314", 2.5);
  }

  ctx.restore();
}

export function drawLootCrate(ctx, crate, x, y, w, h, now) {
  if (!crate) return;
  const tier = Math.max(1, Math.min(5, Number(crate.tier || 1)));
  const rc = RARITY_COLORS[tier] || RARITY_COLORS[1];
  const floatY = Math.sin(now * 0.0045) * 3;
  const scale = Math.min(w / 80, h / 80);
  const drawW = 80 * scale;
  const drawH = 80 * scale;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  ctx.fillStyle = rc.glow;
  ctx.beginPath();
  ctx.ellipse(40, 68, 26, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  drawBlock(ctx, 20, 28 + floatY, 36, 34, "#334155", "#64748b", "#0f172a", 7);
  ctx.strokeStyle = rc.main;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(20, 28 + floatY, 36, 34);

  ctx.fillStyle = rc.main;
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`T${tier}·${rc.label}`, 38, 22 + floatY);

  ctx.restore();
}

// ==========================================================
// 四、統一渲染入口（完整支援 8 方位 viewDir + 男女多樣化外觀）
// ==========================================================
export function drawPixelMob(ctx, mob, x, y, w, h, now, viewDir = "front") {
  if (!ctx || !mob) return;
  const rawKind = String(mob.kind || "rusher");
  const kind = mob.isBoss ? "boss" : rawKind;
  const isZombie = Boolean(mob.isZombie || rawKind.startsWith("zombie") || rawKind.startsWith("z_"));
  const isStunned = now < (mob.stunUntil || 0);
  const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
  const hasArmor = (mob.armor || 0) > 0;
  const enraged = Boolean(mob.enraged || (mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35));

  const timeToAtk = (mob.nextAttackAt && mob.nextAttackAt > now) ? (mob.nextAttackAt - now) : Infinity;
  const aimProg = kind === "sniper"
    ? (timeToAtk < 1200 ? 1 - timeToAtk / 1200 : 0)
    : ((kind === "shooter" || kind === "grunt")
      ? (timeToAtk < 850 ? 1 - timeToAtk / 850 : 0)
      : (timeToAtk < 450 ? 1 - timeToAtk / 450 : 0));
  const throwProg = kind === "grenadier" && timeToAtk < 950 ? (1 - timeToAtk / 950) : 0;
  const isHealing = kind === "medic" && now < (mob.healFxUntil || 0);

  const fx = getMobFx(mob, now);
  const hit = now < fx.hitUntil;
  const blink = Math.floor(now / 100) % 2 === 0;
  const t = now * 0.001 + fx.seed * 0.17;

  const app = mob.appearance || generateAppearanceFromSeed(mob.id || `${kind}_${fx.seed}`);
  const pal = resolveAppearancePalette(app, hit);

  const scale = Math.min(w / 100, h / 116);
  const drawW = 100 * scale;
  const drawH = 116 * scale;
  const ox = x + (w - drawW) / 2 + (hit ? fx.hitDir * Math.max(1.5, scale * 3) : 0);
  const oy = y + (h - drawH) / 2;

  const norm = normalizeDir8(viewDir);
  const isMirror = norm.mirror;
  const renderDir = norm.base;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  ctx.fillStyle = kind === "drone" ? "rgba(0, 0, 0, 0.24)" : "rgba(0, 0, 0, 0.38)";
  ctx.beginPath();
  ctx.ellipse(50, 108, mob.isBoss ? 34 : (kind === "drone" ? 18 : 24), 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isCharging) {
    const pulse = 44 + Math.sin(now / 65) * 6;
    ctx.fillStyle = blink ? "rgba(250, 204, 21, 0.24)" : "rgba(239, 68, 68, 0.28)";
    ctx.beginPath();
    ctx.arc(50, 56, pulse, 0, Math.PI * 2);
    ctx.fill();
  } else if (enraged) {
    ctx.fillStyle = "rgba(220, 38, 38, 0.16)";
    ctx.beginPath();
    ctx.arc(50, 56, 40 + Math.sin(now / 140) * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  if (isMirror) {
    ctx.translate(100, 0);
    ctx.scale(-1, 1);
  }

  if (isZombie) {
    if (mob.isBoss || rawKind === "zombie_boss" || rawKind === "z_brute") {
      drawZombieBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink);
    } else {
      drawZombieRusher(ctx, t, hit, isStunned);
    }
  } else if (kind === "boss") {
    drawHumanBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink, renderDir);
  } else if (kind === "shield") {
    drawHumanShield(ctx, t, hit, isStunned, hasArmor, renderDir, pal);
  } else if (kind === "shooter" || kind === "grunt") {
    drawHumanShooter(ctx, t, hit, isStunned, aimProg, blink, renderDir, pal);
  } else if (kind === "sniper") {
    drawHumanSniper(ctx, t, hit, isStunned, aimProg, blink, renderDir, pal);
  } else if (kind === "medic") {
    drawHumanMedic(ctx, t, hit, isStunned, isHealing, renderDir, pal);
  } else if (kind === "shotgun" || kind === "commando") {
    drawHumanShotgun(ctx, t, hit, isStunned, aimProg, blink, renderDir, pal);
  } else if (kind === "grenadier") {
    drawHumanGrenadier(ctx, t, hit, isStunned, throwProg, blink, renderDir, pal);
  } else if (kind === "drone") {
    drawDrone(ctx, t, hit, isStunned, aimProg, renderDir);
  } else {
    drawHumanRusher(ctx, t, hit, isStunned, renderDir, pal);
  }
  ctx.restore();

  if (isCharging) {
    const remRatio = Math.max(0, Math.min(1, (mob.chargeEndAt - now) / 2200));
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(18, 109, 64, 5.5);
    ctx.fillStyle = blink ? "#fde047" : "#ef4444";
    ctx.fillRect(18, 109, 64 * (1 - remRatio), 5.5);
  }

  if (isStunned) {
    for (let i = 0; i < 3; i++) {
      const a = now / 180 + (i * Math.PI * 2) / 3;
      const sx = 50 + Math.cos(a) * 20;
      const sy = 9 + Math.sin(a) * 4.5;
      ctx.fillStyle = i % 2 === 0 ? "#fde047" : "#93c5fd";
      ctx.fillRect(sx - 3, sy - 3, 6, 6);
    }
  }

  for (let i = fx.shards.length - 1; i >= 0; i--) {
    const p = fx.shards[i];
    const age = now - p.born;
    if (age >= p.dur) {
      fx.shards.splice(i, 1);
      continue;
    }
    const sec = age / 1000;
    const px = p.x + p.vx * sec;
    const py = p.y + p.vy * sec + 110 * sec * sec;
    ctx.globalAlpha = Math.max(0, 1 - age / p.dur);
    ctx.fillStyle = p.color;
    ctx.fillRect(px - p.sz / 2, py - p.sz / 2, p.sz, p.sz);
  }

  for (let i = fx.heals.length - 1; i >= 0; i--) {
    const hObj = fx.heals[i];
    const age = now - hObj.born;
    if (age >= hObj.dur) {
      fx.heals.splice(i, 1);
      continue;
    }
    const sec = age / 1000;
    const hx = hObj.x;
    const hy = hObj.y + hObj.vy * sec;
    ctx.globalAlpha = Math.max(0, 1 - age / hObj.dur);
    ctx.fillStyle = "#4ade80";
    ctx.fillRect(hx - 1.5, hy - 5, 3, 10);
    ctx.fillRect(hx - 5, hy - 1.5, 10, 3);
  }
  ctx.globalAlpha = 1;

  ctx.restore();
}
