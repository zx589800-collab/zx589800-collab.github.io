// ==========================================================
// GLOBAL AR HUNT v8.7.2 3D - Unturned 純無框方塊怪物模組 (sprites.js)
// 0 圖片檔 / 0 Firebase 額外流量 / 連續步態 / 本機受擊閃白與破甲粒子
// ==========================================================

// 本機視覺追蹤快取（不碰雲端，自動偵測扣血與破甲）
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
    // 護甲從有到無：本機噴出青綠色方塊破甲碎片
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
          color: i % 2 === 0 ? "#4ade80" : "#86efac",
          born: now,
          dur: 460 + Math.random() * 180,
        });
      }
    }
    fx.prevHp = hp;
    fx.prevArmor = armor;
    fx.lastSeen = now;
  }

  // 每 8 秒清理已消失怪物的快取，避免累積記憶體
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

  // 頂面
  ctx.fillStyle = cTop;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + dx, y + dy);
  ctx.lineTo(x + w + dx, y + dy);
  ctx.lineTo(x + w, y);
  ctx.closePath();
  ctx.fill();

  // 右側面
  ctx.fillStyle = cSide;
  ctx.beginPath();
  ctx.moveTo(x + w, y);
  ctx.lineTo(x + w + dx, y + dy);
  ctx.lineTo(x + w + dx, y + h + dy);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
  ctx.fill();

  // 正面
  ctx.fillStyle = cFront;
  ctx.fillRect(x, y, w, h);
}

function drawRusher(ctx, t, hit, isStunned) {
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

  // 雙腿（高速奔跑交錯）
  drawBlock(ctx, 35, 76 + swing * 0.45, 11, 28 - swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.45, 11, 28 + swing * 0.25, pantF, pantT, pantS, 4);

  // 身體與戰術背心
  drawBlock(ctx, 33, 42 + bob, 31, 35, vestF, vestT, vestS, 6);
  // 胸前斜背帶色塊
  ctx.fillStyle = hit ? "#ffffff" : "#0f172a";
  ctx.fillRect(36, 46 + bob, 25, 5);
  ctx.fillRect(39, 64 + bob, 19, 4);

  // 左臂（向前擺）
  drawBlock(ctx, 21, 45 + bob - swing * 0.5, 10, 26, skinF, skinT, skinS, 4);
  // 右臂 + 方塊戰術刀
  drawBlock(ctx, 66, 44 + bob + swing * 0.5, 10, 25, skinF, skinT, skinS, 4);
  drawBlock(ctx, 69, 63 + bob + swing * 0.5, 5, 17, "#cbd5e1", "#f8fafc", "#64748b", 3);

  // 方塊頭（Unturned 招牌方頭 + 紅光護目鏡）
  const headY = 17 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 36, headY, 25, 23, skinF, skinT, skinS, 6);
  // 頭帶
  drawBlock(ctx, 35, headY + 2, 27, 6, "#991b1b", "#dc2626", "#7f1d1d", 6);
  // 發光眼
  ctx.fillStyle = isStunned ? "#60a5fa" : "#ff4d5e";
  ctx.fillRect(40, headY + 11, 6, 4);
  ctx.fillRect(51, headY + 11, 6, 4);
}

function drawShooter(ctx, t, hit, isStunned, aimWarn) {
  const swing = isStunned ? 0 : Math.sin(t * 6.5) * 4;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 6.5)) * 2;

  const uniF = hit ? "#ffffff" : "#475569";
  const uniT = hit ? "#ffffff" : "#64748b";
  const uniS = hit ? "#e2e8f0" : "#1e293b";
  const gearF = hit ? "#ffffff" : "#1e293b";
  const gearT = hit ? "#ffffff" : "#334155";
  const gearS = hit ? "#e2e8f0" : "#0f172a";

  // 雙腿
  drawBlock(ctx, 36, 76 + swing * 0.35, 11, 28, gearF, gearT, gearS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.35, 11, 28, gearF, gearT, gearS, 4);

  // 軀幹
  drawBlock(ctx, 34, 42 + bob, 30, 35, uniF, uniT, uniS, 6);
  // 彈匣袋
  drawBlock(ctx, 37, 56 + bob, 7, 11, "#334155", "#475569", "#0f172a", 2);
  drawBlock(ctx, 46, 56 + bob, 7, 11, "#334155", "#475569", "#0f172a", 2);

  // 左臂撐槍
  drawBlock(ctx, 24, 46 + bob, 10, 22, uniF, uniT, uniS, 4);

  // 頭盔與戰術面罩
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 37, headY, 24, 24, "#334155", "#475569", "#0f172a", 6);
  drawBlock(ctx, 35, headY - 2, 28, 10, "#1e293b", "#334155", "#0f172a", 6);
  // 單眼戰術瞄具光點
  ctx.fillStyle = isStunned ? "#60a5fa" : (aimWarn ? "#fde047" : "#ef4444");
  ctx.fillRect(42, headY + 11, 14, 4);

  // 右臂 + 舉起的方塊突擊步槍（指向畫面右側／玩家方向）
  drawBlock(ctx, 64, 46 + bob, 10, 22, uniF, uniT, uniS, 4);
  drawBlock(ctx, 48, 51 + bob, 36, 7, "#64748b", "#94a3b8", "#334155", 3);
  drawBlock(ctx, 84, 52.5 + bob, 10, 4, "#334155", "#475569", "#0f172a", 2);
  drawBlock(ctx, 60, 58 + bob, 6, 10, "#1e293b", "#334155", "#0f172a", 2);

  // 即將射擊前搖：槍口紅點警示
  if (aimWarn && !isStunned) {
    ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
    ctx.fillRect(91, 51 + bob, 7, 7);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(93, 53 + bob, 3, 3);
  }
}

function drawShieldMob(ctx, t, hit, isStunned, hasArmor) {
  const swing = isStunned ? 0 : Math.sin(t * 5.2) * 3.5;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 5.2)) * 2;

  const bodyF = hit ? "#ffffff" : "#334155";
  const bodyT = hit ? "#ffffff" : "#475569";
  const bodyS = hit ? "#e2e8f0" : "#0f172a";

  // 厚重雙腿
  drawBlock(ctx, 38, 76 + swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);
  drawBlock(ctx, 54, 76 - swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);

  // 重甲身體
  drawBlock(ctx, 36, 40 + bob, 32, 37, bodyF, bodyT, bodyS, 7);
  // 頭盔
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 40, headY, 24, 22, "#1e293b", "#334155", "#0f172a", 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#facc15";
  ctx.fillRect(45, headY + 10, 14, 4);

  // 右手警棍／副武
  drawBlock(ctx, 69, 44 + bob - swing * 0.3, 10, 24, bodyF, bodyT, bodyS, 4);
  drawBlock(ctx, 73, 62 + bob - swing * 0.3, 6, 16, "#475569", "#64748b", "#1e293b", 3);

  // 左側大型方塊防爆盾（有甲呈現亮綠裝甲，破甲呈現殘破深灰）
  const shF = hit ? "#ffffff" : (hasArmor ? "#16a34a" : "#3f3f46");
  const shT = hit ? "#ffffff" : (hasArmor ? "#4ade80" : "#52525b");
  const shS = hit ? "#e2e8f0" : (hasArmor ? "#14532d" : "#27272a");
  drawBlock(ctx, 13, 30 + bob, 26, 54, shF, shT, shS, 6);
  // 盾牌觀察窗
  ctx.fillStyle = hasArmor ? "#bae6fd" : "#18181b";
  ctx.fillRect(17, 38 + bob, 18, 8);
  // 盾牌中央強化條
  ctx.fillStyle = hasArmor ? "#86efac" : "#52525b";
  ctx.fillRect(23, 50 + bob, 6, 26);
}

function drawBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink) {
  const swing = isStunned ? 0 : Math.sin(t * (enraged ? 7.5 : 5.2)) * 5;
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * (enraged ? 7.5 : 5.2))) * 3;
  const shakeX = isCharging ? Math.sin(t * 55) * 2.5 : 0;

  ctx.save();
  ctx.translate(shakeX, 0);

  const mainF = hit ? "#ffffff" : (isCharging && blink ? "#991b1b" : (enraged ? "#450a0a" : "#18181b"));
  const mainT = hit ? "#ffffff" : (isCharging && blink ? "#dc2626" : (enraged ? "#7f1d1d" : "#27272a"));
  const mainS = hit ? "#e2e8f0" : "#09090b";
  const armF = hit ? "#ffffff" : (hasArmor ? "#15803d" : "#3f3f46");
  const armT = hit ? "#ffffff" : (hasArmor ? "#22c55e" : "#52525b");
  const armS = hit ? "#e2e8f0" : (hasArmor ? "#14532d" : "#27272a");

  // 巨型雙腿
  drawBlock(ctx, 29, 74 + swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 53, 74 - swing * 0.4, 16, 32, mainF, mainT, mainS, 7);

  // 巨型軀幹
  drawBlock(ctx, 25, 34 + bob, 48, 42, mainF, mainT, mainS, 9);

  // 胸口發光能量核心
  const coreCol = isCharging ? (blink ? "#ffffff" : "#fde047") : (hasArmor ? "#4ade80" : (enraged ? "#ef4444" : "#f59e0b"));
  ctx.fillStyle = coreCol;
  ctx.fillRect(41, 46 + bob, 16, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(45, 50 + bob, 8, 8);

  // 超厚重雙肩甲
  drawBlock(ctx, 11, 31 + bob, 17, 17, armF, armT, armS, 7);
  drawBlock(ctx, 70, 31 + bob, 17, 17, armF, armT, armS, 7);

  // 雙重砲臂
  drawBlock(ctx, 13, 48 + bob - swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 72, 48 + bob + swing * 0.45, 13, 28, mainF, mainT, mainS, 6);
  drawBlock(ctx, 14, 72 + bob - swing * 0.45, 11, 10, "#64748b", "#94a3b8", "#334155", 5);
  drawBlock(ctx, 73, 72 + bob + swing * 0.45, 11, 10, "#64748b", "#94a3b8", "#334155", 5);

  // 首領方頭與雙角
  const headY = 11 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 35, headY, 28, 22, mainF, mainT, mainS, 7);
  // 雙角方塊
  drawBlock(ctx, 25, headY - 8, 8, 13, "#dc2626", "#ef4444", "#7f1d1d", 4);
  drawBlock(ctx, 65, headY - 8, 8, 13, "#dc2626", "#ef4444", "#7f1d1d", 4);
  // 怒目雙眼
  ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#ef4444");
  ctx.fillRect(40, headY + 9, 7, 5);
  ctx.fillRect(51, headY + 9, 7, 5);

  ctx.restore();
}

// 保持 drawPixelMob 匯出名稱，無縫相容 renderer.js
export function drawPixelMob(ctx, mob, x, y, w, h, now) {
  const kind = mob.isBoss ? "boss" : (mob.kind || "rusher");
  const isStunned = now < (mob.stunUntil || 0);
  const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
  const hasArmor = (mob.armor || 0) > 0;
  const enraged = Boolean(mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35);
  const aimWarn = kind === "shooter" && mob.nextAttackAt && mob.nextAttackAt > now && (mob.nextAttackAt - now) < 420;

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

  // 腳底接地陰影（增強 AR 懸浮定位感）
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

  // 依怪種繪製純無框 Unturned 方塊模型
  if (kind === "boss") {
    drawBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink);
  } else if (kind === "shield") {
    drawShieldMob(ctx, t, hit, isStunned, hasArmor);
  } else if (kind === "shooter") {
    drawShooter(ctx, t, hit, isStunned, aimWarn);
  } else {
    drawRusher(ctx, t, hit, isStunned);
  }

  // Boss 蓄力進度條（讓玩家抓準舉盾或閃光斷招時機）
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
