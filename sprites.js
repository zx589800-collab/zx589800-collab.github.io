// ==========================================================
// GLOBAL AR HUNT v8.7.3 3D - Unturned 純無框方塊敵軍模組 (sprites.js)
// 預設：人類戰術傭兵／特勤部隊（保留殭屍模型供未來殭屍副本使用）
// 0 圖片檔 / 0 Firebase 額外流量 / 連續步態 / 本機受擊閃白與破甲粒子
// ==========================================================

const mobFxCache = new Map();
let lastPruneMs = 0;

function hashStr(str) {
  let h = 2166136261;
  const s = String(str || "m");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 1000;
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
      seed: hashStr(id),
      shards: [],
      lastSeen: now,
    };
    mobFxCache.set(id, fx);
  } else {
    if (hp < fx.prevHp || armor < fx.prevArmor) {
      fx.hitUntil = now + 150;
      fx.hitDir = Math.random() > 0.5 ? 1 : -1;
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

// ==========================================================
// 一、人類戰術敵軍模型（預設副本使用）
// ==========================================================

// 1. 人類近戰突擊兵 (rusher)
function drawHumanRusher(ctx, t, hit, isStunned) {
  const swing = isStunned ? 0 : Math.sin(t * 11) * 7;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * 11)) * 3.5;

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
  const shirtF = hit ? "#ffffff" : "#b45309";
  const shirtT = hit ? "#ffffff" : "#d97706";
  const shirtS = hit ? "#e2e8f0" : "#78350f";
  const vestF = hit ? "#ffffff" : "#334155";
  const vestT = hit ? "#ffffff" : "#475569";
  const vestS = hit ? "#e2e8f0" : "#1e293b";
  const pantF = hit ? "#ffffff" : "#1e293b";
  const pantT = hit ? "#ffffff" : "#334155";
  const pantS = hit ? "#e2e8f0" : "#0f172a";

  // 雙腿與戰術靴
  drawBlock(ctx, 35, 76 + swing * 0.45, 11, 28 - swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.45, 11, 28 + swing * 0.25, pantF, pantT, pantS, 4);

  // 沙色作戰服＋深灰防彈背心
  drawBlock(ctx, 33, 42 + bob, 31, 35, shirtF, shirtT, shirtS, 6);
  drawBlock(ctx, 35, 44 + bob, 27, 25, vestF, vestT, vestS, 6.5);
  // 胸前彈匣袋
  ctx.fillStyle = hit ? "#ffffff" : "#0f172a";
  ctx.fillRect(38, 56 + bob, 6, 9);
  ctx.fillRect(46, 56 + bob, 6, 9);
  ctx.fillRect(54, 56 + bob, 6, 9);

  // 左臂（短袖＋手臂＋戰術手套）
  drawBlock(ctx, 21, 45 + bob - swing * 0.5, 10, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 21, 56 + bob - swing * 0.5, 10, 11, skinF, skinT, skinS, 4);
  drawBlock(ctx, 21, 67 + bob - swing * 0.5, 10, 5, vestF, vestT, vestS, 4);

  // 右臂＋戰術手套＋戰術短刀
  drawBlock(ctx, 66, 44 + bob + swing * 0.5, 10, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 66, 55 + bob + swing * 0.5, 10, 10, skinF, skinT, skinS, 4);
  drawBlock(ctx, 66, 65 + bob + swing * 0.5, 10, 5, vestF, vestT, vestS, 4);
  drawBlock(ctx, 69, 69 + bob + swing * 0.5, 5, 16, "#cbd5e1", "#f8fafc", "#64748b", 3);

  // 人類頭部（戰術鴨舌帽＋人臉＋橘色戰術護目鏡）
  const headY = 17 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 36, headY, 25, 23, skinF, skinT, skinS, 6);
  // 戰術帽
  drawBlock(ctx, 35, headY - 1, 27, 8, vestF, vestT, vestS, 6);
  drawBlock(ctx, 36, headY + 5, 25, 3, "#0f172a", "#1e293b", "#090d16", 6);
  // 戰術護目鏡
  ctx.fillStyle = isStunned ? "#60a5fa" : "#f59e0b";
  ctx.fillRect(39, headY + 9, 8, 5);
  ctx.fillRect(50, headY + 9, 8, 5);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(47, headY + 10, 3, 3);
}

// 2. 人類遠程步槍兵 (shooter)
function drawHumanShooter(ctx, t, hit, isStunned, aimWarn) {
  const swing = isStunned ? 0 : Math.sin(t * 6.5) * 4;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 6.5)) * 2;

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
  const uniF = hit ? "#ffffff" : "#4d7c0f";
  const uniT = hit ? "#ffffff" : "#65a30d";
  const uniS = hit ? "#e2e8f0" : "#365314";
  const gearF = hit ? "#ffffff" : "#334155";
  const gearT = hit ? "#ffffff" : "#475569";
  const gearS = hit ? "#e2e8f0" : "#1e293b";

  // 雙腿
  drawBlock(ctx, 36, 76 + swing * 0.35, 11, 28, gearF, gearT, gearS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.35, 11, 28, gearF, gearT, gearS, 4);

  // 軍綠作戰服與戰術胸掛
  drawBlock(ctx, 34, 42 + bob, 30, 35, uniF, uniT, uniS, 6);
  drawBlock(ctx, 36, 46 + bob, 26, 22, gearF, gearT, gearS, 6.5);
  drawBlock(ctx, 38, 56 + bob, 7, 10, "#1e293b", "#334155", "#0f172a", 2);
  drawBlock(ctx, 47, 56 + bob, 7, 10, "#1e293b", "#334155", "#0f172a", 2);

  // 左臂撐槍
  drawBlock(ctx, 24, 46 + bob, 10, 22, uniF, uniT, uniS, 4);

  // 軍綠鋼盔＋正常人臉＋戰術護目鏡
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 37, headY, 24, 24, skinF, skinT, skinS, 6);
  drawBlock(ctx, 35, headY - 2, 28, 10, uniF, uniT, uniS, 6.5);
  // 護目鏡
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(39, headY + 9, 20, 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : (aimWarn ? "#fde047" : "#38bdf8");
  ctx.fillRect(41, headY + 10.5, 7, 3);
  ctx.fillRect(50, headY + 10.5, 7, 3);

  // 右臂＋方塊突擊步槍
  drawBlock(ctx, 64, 46 + bob, 10, 22, uniF, uniT, uniS, 4);
  drawBlock(ctx, 46, 51 + bob, 38, 7, "#475569", "#64748b", "#1e293b", 3);
  // 瞄準鏡與槍管
  drawBlock(ctx, 56, 46 + bob, 14, 5, "#1e293b", "#334155", "#0f172a", 2.5);
  drawBlock(ctx, 84, 52.5 + bob, 11, 4, "#334155", "#475569", "#0f172a", 2);
  drawBlock(ctx, 62, 58 + bob, 6, 11, "#1e293b", "#334155", "#0f172a", 2);

  if (aimWarn && !isStunned) {
    ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
    ctx.fillRect(92, 51 + bob, 7, 7);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(94, 53 + bob, 3, 3);
  }
}

// 3. 人類鎮暴重裝盾兵 (shield)
function drawHumanShield(ctx, t, hit, isStunned, hasArmor) {
  const swing = isStunned ? 0 : Math.sin(t * 5.2) * 3.5;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 5.2)) * 2;

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
  const swatF = hit ? "#ffffff" : "#1e3a8a";
  const swatT = hit ? "#ffffff" : "#2563eb";
  const swatS = hit ? "#e2e8f0" : "#172554";
  const armF = hit ? "#ffffff" : "#334155";
  const armT = hit ? "#ffffff" : "#475569";
  const armS = hit ? "#e2e8f0" : "#1e293b";

  // 雙腿
  drawBlock(ctx, 38, 76 + swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);
  drawBlock(ctx, 54, 76 - swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);

  // 特勤重甲軀幹
  drawBlock(ctx, 36, 40 + bob, 32, 37, swatF, swatT, swatS, 7);
  drawBlock(ctx, 38, 43 + bob, 28, 25, armF, armT, armS, 7.5);

  // 鎮暴頭盔＋人臉＋透明面罩
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 40, headY, 24, 22, skinF, skinT, skinS, 6);
  drawBlock(ctx, 38, headY - 3, 28, 10, swatF, swatT, swatS, 6.5);
  // 眼睛與透明面罩反光
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(44, headY + 10, 5, 3);
  ctx.fillRect(54, headY + 10, 5, 3);
  ctx.fillStyle = isStunned ? "rgba(96, 165, 250, 0.45)" : "rgba(186, 230, 253, 0.32)";
  ctx.fillRect(40, headY + 7, 24, 13);

  // 右手與戰術警棍
  drawBlock(ctx, 69, 44 + bob - swing * 0.3, 10, 24, swatF, swatT, swatS, 4);
  drawBlock(ctx, 73, 62 + bob - swing * 0.3, 6, 17, "#1e293b", "#475569", "#090d16", 3);

  // 左側大型防爆盾（有護甲呈青藍強化防彈玻璃，破甲轉深灰）
  const shF = hit ? "#ffffff" : (hasArmor ? "#0284c7" : "#3f3f46");
  const shT = hit ? "#ffffff" : (hasArmor ? "#38bdf8" : "#52525b");
  const shS = hit ? "#e2e8f0" : (hasArmor ? "#0369a1" : "#27272a");
  drawBlock(ctx, 13, 30 + bob, 26, 54, shF, shT, shS, 6);
  ctx.fillStyle = hasArmor ? "#e0f2fe" : "#18181b";
  ctx.fillRect(17, 38 + bob, 18, 9);
  ctx.fillStyle = hasArmor ? "#7dd3fc" : "#52525b";
  ctx.fillRect(23, 51 + bob, 6, 25);
}

// 4. 人類重裝無畏指揮官 (boss - 無角純科技重裝兵)
function drawHumanBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink) {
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

  // 重型防爆護腿
  drawBlock(ctx, 29, 74 + swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 53, 74 - swing * 0.4, 16, 32, mainF, mainT, mainS, 7);

  // 重型無畏胸甲 (EOD / Juggernaut)
  drawBlock(ctx, 25, 34 + bob, 48, 42, mainF, mainT, mainS, 9);
  // 防爆高領護頸
  drawBlock(ctx, 30, 29 + bob, 38, 8, "#1e293b", "#334155", "#0f172a", 8);

  // 胸口戰術動力核心／彈鼓
  const coreCol = isCharging ? (blink ? "#ffffff" : "#fde047") : (hasArmor ? "#38bdf8" : (enraged ? "#ef4444" : "#f59e0b"));
  ctx.fillStyle = coreCol;
  ctx.fillRect(41, 46 + bob, 16, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(45, 50 + bob, 8, 8);

  // 雙側重裝肩甲（帶指揮官紅金識別條）
  drawBlock(ctx, 11, 31 + bob, 17, 17, armF, armT, armS, 7);
  drawBlock(ctx, 70, 31 + bob, 17, 17, armF, armT, armS, 7);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(13, 36 + bob, 13, 4);
  ctx.fillRect(72, 36 + bob, 13, 4);

  // 雙重機砲手臂
  drawBlock(ctx, 13, 48 + bob - swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 72, 48 + bob + swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 14, 72 + bob - swing * 0.45, 11, 11, "#64748b", "#94a3b8", "#1e293b", 5);
  drawBlock(ctx, 73, 72 + bob + swing * 0.45, 11, 11, "#64748b", "#94a3b8", "#1e293b", 5);

  // 重型防爆頭盔＋通訊天線＋戰術護目鏡（無角）
  const headY = 10 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 35, headY, 28, 22, mainF, mainT, mainS, 7);
  // 頭頂裝甲額板
  drawBlock(ctx, 34, headY - 2, 30, 7, "#1e293b", "#334155", "#0f172a", 7);
  // 側邊戰術通訊天線
  drawBlock(ctx, 64, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
  // 戰術面罩橫條護目鏡
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(38, headY + 8, 22, 8);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#38bdf8");
  ctx.fillRect(40, headY + 10, 18, 4);

  ctx.restore();
}

// ==========================================================
// 二、保留殭屍模型（供未來「殭屍副本」直接呼叫）
// 使用方式：在怪物資料加上 isZombie: true 或 kind: "zombie_rusher" / "zombie_boss"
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
// 三、統一渲染入口（保持 drawPixelMob 名稱無縫相容 renderer.js）
// ==========================================================
export function drawPixelMob(ctx, mob, x, y, w, h, now) {
  const kind = mob.isBoss ? "boss" : (mob.kind || "rusher");
  const isZombie = Boolean(mob.isZombie || String(kind).startsWith("zombie"));
  const isStunned = now < (mob.stunUntil || 0);
  const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
  const hasArmor = (mob.armor || 0) > 0;
  const enraged = Boolean(mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35);
  const aimWarn = (kind === "shooter" || kind === "zombie_shooter") && mob.nextAttackAt && mob.nextAttackAt > now && (mob.nextAttackAt - now) < 420;

  const fx = getMobFx(mob, now);
  const hit = now < fx.hitUntil;
  const blink = Math.floor(now / 100) % 2 === 0;
  const t = now * 0.001 + fx.seed * 0.17;

  const scale = Math.min(w / 100, h / 116);
  const drawW = 100 * scale;
  const drawH = 116 * scale;
  const ox = x + (w - drawW) / 2 + (hit ? fx.hitDir * Math.max(1.5, scale * 3) : 0);
  const oy = y + (h - drawH) / 2;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  // 腳底接地陰影
  ctx.fillStyle = "rgba(0, 0, 0, 0.38)";
  ctx.beginPath();
  ctx.ellipse(50, 108, mob.isBoss ? 34 : 24, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();

  // Boss 蓄力或狂暴光環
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

  // 分流渲染：殭屍副本模型 vs 預設人類戰術敵軍
  if (isZombie) {
    if (mob.isBoss || kind === "zombie_boss") {
      drawZombieBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink);
    } else {
      drawZombieRusher(ctx, t, hit, isStunned);
    }
  } else if (kind === "boss") {
    drawHumanBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink);
  } else if (kind === "shield") {
    drawHumanShield(ctx, t, hit, isStunned, hasArmor);
  } else if (kind === "shooter") {
    drawHumanShooter(ctx, t, hit, isStunned, aimWarn);
  } else {
    drawHumanRusher(ctx, t, hit, isStunned);
  }

  // Boss 蓄力進度條
  if (isCharging) {
    const remRatio = Math.max(0, Math.min(1, (mob.chargeEndAt - now) / 2200));
    ctx.fillStyle = "rgba(0, 0, 0, 0.72)";
    ctx.fillRect(18, 109, 64, 5.5);
    ctx.fillStyle = blink ? "#fde047" : "#ef4444";
    ctx.fillRect(18, 109, 64 * (1 - remRatio), 5.5);
  }

  // 閃光彈暈眩：頭頂 3 顆無框方塊星星繞圈旋轉
  if (isStunned) {
    for (let i = 0; i < 3; i++) {
      const a = now / 180 + (i * Math.PI * 2) / 3;
      const sx = 50 + Math.cos(a) * 20;
      const sy = 9 + Math.sin(a) * 4.5;
      ctx.fillStyle = i % 2 === 0 ? "#fde047" : "#93c5fd";
      ctx.fillRect(sx - 3, sy - 3, 6, 6);
    }
  }

  // 破甲爆裂方塊碎片（純本機粒子）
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
  ctx.globalAlpha = 1;

  ctx.restore();
}
