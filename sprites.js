// ==========================================================
// GLOBAL AR HUNT v9.0 - Unturned 純無框四方向方塊敵軍、雙層裝甲車與 NPC 模組 (sprites.js)
// 保留 v8.7.8 8種人類戰術敵軍 + 首領 + 殭屍模型 + 四方向渲染 + 本機粒子
// 新增 V9.0：雙層裝甲車/戰車獨立砲塔渲染、4種戰場 NPC 渲染、5階稀有度戰利品箱
// ==========================================================
import { normDeg, diffDeg, bearingDeg } from "./utils.js?v=9.0";

const mobFxCache = new Map();
let lastPruneMs = 0;

const RARITY_COLORS = {
  1: { main: "#d1d5db", glow: "rgba(209, 213, 219, 0.25)", label: "普通" },
  2: { main: "#4ade80", glow: "rgba(74, 222, 128, 0.30)", label: "精良" },
  3: { main: "#60a5fa", glow: "rgba(96, 165, 250, 0.35)", label: "軍規" },
  4: { main: "#c084fc", glow: "rgba(192, 132, 252, 0.42)", label: "機密" },
  5: { main: "#fbbf24", glow: "rgba(251, 191, 36, 0.50)", label: "珍品" },
};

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

// 將世界方位角轉換為相對於玩家的視角方向（"front" | "right" | "left" | "back"）
function resolveViewDirFromWorldAngle(worldDeg, vLat, vLng, playerLat, playerLng) {
  if (typeof worldDeg !== "number" || Number.isNaN(worldDeg)) return "front";
  if (typeof playerLat !== "number" || typeof playerLng !== "number") return "front";
  const toPlayer = bearingDeg(vLat, vLng, playerLat, playerLng);
  const rel = diffDeg(worldDeg, toPlayer);
  if (Math.abs(rel) <= 45) return "front";
  if (Math.abs(rel) >= 135) return "back";
  return rel < 0 ? "right" : "left";
}

// ==========================================================
// 一、人類戰術敵軍四方向模型（front / right / back；left 由鏡像翻轉）
// ==========================================================

// 1. 人類近戰突擊兵 (rusher / flanker)
function drawHumanRusher(ctx, t, hit, isStunned, dir) {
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

  if (dir === "right") {
    drawBlock(ctx, 41 - swing * 0.9, 76, 11, 28, pantS, pantT, pantF, 4);
    drawBlock(ctx, 45 + swing * 0.9, 76, 11, 28, pantF, pantT, pantS, 4);
    drawBlock(ctx, 37, 42 + bob, 22, 35, shirtF, shirtT, shirtS, 5.5);
    drawBlock(ctx, 38, 44 + bob, 20, 24, vestF, vestT, vestS, 6);
    const headY = 17 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    drawBlock(ctx, 37, headY - 1, 24, 8, vestF, vestT, vestS, 5.5);
    drawBlock(ctx, 56, headY + 4, 11, 3.5, "#0f172a", "#1e293b", "#090d16", 4);
    ctx.fillStyle = isStunned ? "#60a5fa" : "#f59e0b";
    ctx.fillRect(54, headY + 9, 6, 5);
    drawBlock(ctx, 45 + swing * 0.6, 46 + bob, 11, 18, shirtF, shirtT, shirtS, 4);
    drawBlock(ctx, 54 + swing * 0.6, 54 + bob, 11, 7, skinF, skinT, skinS, 3);
    drawBlock(ctx, 64 + swing * 0.6, 55 + bob, 17, 4.5, "#cbd5e1", "#f8fafc", "#64748b", 2.5);
    return;
  }

  drawBlock(ctx, 35, 76 + swing * 0.45, 11, 28 - swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 51, 76 - swing * 0.45, 11, 28 + swing * 0.25, pantF, pantT, pantS, 4);
  drawBlock(ctx, 33, 42 + bob, 31, 35, shirtF, shirtT, shirtS, 6);
  drawBlock(ctx, 35, 44 + bob, 27, 25, vestF, vestT, vestS, 6.5);

  if (dir === "back") {
    drawBlock(ctx, 39, 47 + bob, 19, 17, "#1e293b", "#334155", "#0f172a", 4);
    drawBlock(ctx, 21, 45 + bob - swing * 0.5, 10, 24, shirtF, shirtT, shirtS, 4);
    drawBlock(ctx, 66, 44 + bob + swing * 0.5, 10, 24, shirtF, shirtT, shirtS, 4);
    const headY = 17 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 36, headY, 25, 23, skinS, skinF, skinS, 6);
    drawBlock(ctx, 35, headY - 1, 27, 13, vestF, vestT, vestS, 6);
    return;
  }

  ctx.fillStyle = hit ? "#ffffff" : "#0f172a";
  ctx.fillRect(38, 56 + bob, 6, 9);
  ctx.fillRect(46, 56 + bob, 6, 9);
  ctx.fillRect(54, 56 + bob, 6, 9);

  drawBlock(ctx, 21, 45 + bob - swing * 0.5, 10, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 21, 56 + bob - swing * 0.5, 10, 11, skinF, skinT, skinS, 4);
  drawBlock(ctx, 21, 67 + bob - swing * 0.5, 10, 5, vestF, vestT, vestS, 4);

  drawBlock(ctx, 66, 44 + bob + swing * 0.5, 10, 11, shirtF, shirtT, shirtS, 4);
  drawBlock(ctx, 66, 55 + bob + swing * 0.5, 10, 10, skinF, skinT, skinS, 4);
  drawBlock(ctx, 66, 65 + bob + swing * 0.5, 10, 5, vestF, vestT, vestS, 4);
  drawBlock(ctx, 69, 69 + bob + swing * 0.5, 5, 16, "#cbd5e1", "#f8fafc", "#64748b", 3);

  const headY = 17 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 36, headY, 25, 23, skinF, skinT, skinS, 6);
  drawBlock(ctx, 35, headY - 1, 27, 8, vestF, vestT, vestS, 6);
  drawBlock(ctx, 36, headY + 5, 25, 3, "#0f172a", "#1e293b", "#090d16", 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#f59e0b";
  ctx.fillRect(39, headY + 9, 8, 5);
  ctx.fillRect(50, headY + 9, 8, 5);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(47, headY + 10, 3, 3);
}

// 2. 人類遠程步槍兵 (shooter / grunt)
function drawHumanShooter(ctx, t, hit, isStunned, aimProg, blink, dir) {
  const crouch = !isStunned && aimProg > 0 ? Math.min(1, aimProg * 3.5) : 0;
  const isAiming = crouch > 0.25;
  const swing = (isStunned || crouch > 0.1) ? 0 : Math.sin(t * 6.5) * 4;
  const bob = isStunned ? 2 : (crouch > 0 ? crouch * 11 : Math.abs(Math.cos(t * 6.5)) * 2);

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
  const uniF = hit ? "#ffffff" : "#4d7c0f";
  const uniT = hit ? "#ffffff" : "#65a30d";
  const uniS = hit ? "#e2e8f0" : "#365314";
  const gearF = hit ? "#ffffff" : "#334155";
  const gearT = hit ? "#ffffff" : "#475569";
  const gearS = hit ? "#e2e8f0" : "#1e293b";

  if (dir === "right") {
    if (isAiming) {
      drawBlock(ctx, 33, 88, 16, 15, gearS, gearT, gearF, 4);
      drawBlock(ctx, 48, 84, 13, 20, gearF, gearT, gearS, 4);
    } else {
      drawBlock(ctx, 40 - swing * 0.7, 76, 11, 28, gearS, gearT, gearF, 4);
      drawBlock(ctx, 46 + swing * 0.7, 76, 11, 28, gearF, gearT, gearS, 4);
    }
    drawBlock(ctx, 30, 46 + bob, 9, 20, gearS, gearT, gearF, 4);
    drawBlock(ctx, 37, 42 + bob, 22, 35 - crouch * 3, uniF, uniT, uniS, 5.5);
    drawBlock(ctx, 40, 46 + bob, 19, 21 - crouch * 2, gearF, gearT, gearS, 6);

    const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    drawBlock(ctx, 36, headY - 2, 26, 11, uniF, uniT, uniS, 6);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(52, headY + 9, 9, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#fde047" : "#38bdf8");
    ctx.fillRect(54, headY + 10.5, 6, 3);

    const gunY = 48 + bob - crouch * 3;
    drawBlock(ctx, 45, gunY + 2, 14, 10, uniF, uniT, uniS, 3.5);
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

  if (isAiming) {
    drawBlock(ctx, 32, 84, 13, 20, gearF, gearT, gearS, 4);
    drawBlock(ctx, 52, 88, 14, 16, gearF, gearT, gearS, 4);
    drawBlock(ctx, 45, 95, 12, 9, "#1e293b", "#334155", "#0f172a", 3);
  } else {
    drawBlock(ctx, 36, 76 + swing * 0.35, 11, 28, gearF, gearT, gearS, 4);
    drawBlock(ctx, 51, 76 - swing * 0.35, 11, 28, gearF, gearT, gearS, 4);
  }

  drawBlock(ctx, 34, 42 + bob, 30, 35 - crouch * 3, uniF, uniT, uniS, 6);
  drawBlock(ctx, 36, 46 + bob, 26, 22 - crouch * 2, gearF, gearT, gearS, 6.5);

  const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
  if (dir === "back") {
    drawBlock(ctx, 38, 47 + bob, 22, 19 - crouch * 2, "#1e293b", "#334155", "#0f172a", 4.5);
    drawBlock(ctx, 24, 46 + bob - crouch * 2, 10, 20, uniF, uniT, uniS, 4);
    drawBlock(ctx, 64, 46 + bob - crouch * 2, 10, 20, uniF, uniT, uniS, 4);
    drawBlock(ctx, 37, headY, 24, 24, skinS, skinF, skinS, 6);
    drawBlock(ctx, 35, headY - 2, 28, 16, uniF, uniT, uniS, 6.5);
    return;
  }

  drawBlock(ctx, 38, 56 + bob, 7, 9, "#1e293b", "#334155", "#0f172a", 2);
  drawBlock(ctx, 47, 56 + bob, 7, 9, "#1e293b", "#334155", "#0f172a", 2);
  drawBlock(ctx, 37, headY, 24, 24, skinF, skinT, skinS, 6);
  drawBlock(ctx, 35, headY - 2, 28, 10, uniF, uniT, uniS, 6.5);
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(39, headY + 9, 20, 6);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#fde047" : "#38bdf8");
  ctx.fillRect(41, headY + 10.5, 7, 3);
  ctx.fillRect(50, headY + 10.5, 7, 3);

  if (isAiming) {
    const gunY = 46 + bob;
    drawBlock(ctx, 26, 46 + bob, 11, 18, uniF, uniT, uniS, 4);
    drawBlock(ctx, 61, 46 + bob, 11, 18, uniF, uniT, uniS, 4);
    drawBlock(ctx, 35, gunY + 4, 9, 8, gearF, gearT, gearS, 3);
    drawBlock(ctx, 54, gunY + 4, 9, 8, gearF, gearT, gearS, 3);
    drawBlock(ctx, 47, gunY + 11, 6, 11, "#1e293b", "#334155", "#0f172a", 2.5);
    drawBlock(ctx, 43, gunY, 14, 11, "#334155", "#64748b", "#1e293b", 4);
    drawBlock(ctx, 45, gunY - 6.5, 10, 6.5, "#1e293b", "#475569", "#0f172a", 3);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47, gunY - 5, 6, 4);
    ctx.fillStyle = "#fde047";
    ctx.fillRect(49, gunY - 4, 2, 2);
    drawBlock(ctx, 46.5, gunY + 2.5, 7, 7, "#475569", "#94a3b8", "#1e293b", 3.5);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(48, gunY + 4, 4, 4);
    const glow = blink ? 5.5 : 4;
    ctx.fillStyle = "rgba(239, 68, 68, 0.85)";
    ctx.fillRect(50 - glow, gunY + 6 - glow, glow * 2, glow * 2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(48.5, gunY + 4.5, 3, 3);
  } else {
    drawBlock(ctx, 24, 46 + bob, 10, 22, uniF, uniT, uniS, 4);
    drawBlock(ctx, 64, 46 + bob, 10, 22, uniF, uniT, uniS, 4);
    const gunY = 51 + bob;
    drawBlock(ctx, 46, gunY, 38, 7, "#475569", "#64748b", "#1e293b", 3);
    drawBlock(ctx, 56, gunY - 5, 14, 5, "#1e293b", "#334155", "#0f172a", 2.5);
    drawBlock(ctx, 84, gunY + 1.5, 11, 4, "#334155", "#475569", "#0f172a", 2);
    drawBlock(ctx, 62, gunY + 7, 6, 11, "#1e293b", "#334155", "#0f172a", 2);
  }
}

// 3. 人類鎮暴重裝盾兵 (shield)
function drawHumanShield(ctx, t, hit, isStunned, hasArmor, dir) {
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
  const shF = hit ? "#ffffff" : (hasArmor ? "#0284c7" : "#3f3f46");
  const shT = hit ? "#ffffff" : (hasArmor ? "#38bdf8" : "#52525b");
  const shS = hit ? "#e2e8f0" : (hasArmor ? "#0369a1" : "#27272a");

  if (dir === "right") {
    drawBlock(ctx, 39 - swing * 0.5, 76, 12, 28, "#0f172a", "#334155", "#1e293b", 4.5);
    drawBlock(ctx, 47 + swing * 0.5, 76, 12, 28, "#1e293b", "#334155", "#0f172a", 4.5);
    drawBlock(ctx, 36, 40 + bob, 24, 37, swatF, swatT, swatS, 6);
    drawBlock(ctx, 38, 43 + bob, 21, 25, armF, armT, armS, 6.5);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 22, skinF, skinT, skinS, 5.5);
    drawBlock(ctx, 36, headY - 3, 26, 11, swatF, swatT, swatS, 6);
    ctx.fillStyle = isStunned ? "rgba(96, 165, 250, 0.5)" : "rgba(186, 230, 253, 0.45)";
    ctx.fillRect(54, headY + 7, 8, 12);
    drawBlock(ctx, 50, 48 + bob, 14, 10, swatF, swatT, swatS, 4);
    drawBlock(ctx, 64, 30 + bob, 11, 54, shF, shT, shS, 5);
    ctx.fillStyle = hasArmor ? "#e0f2fe" : "#18181b";
    ctx.fillRect(70, 38 + bob, 5, 9);
    return;
  }

  drawBlock(ctx, 38, 76 + swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);
  drawBlock(ctx, 54, 76 - swing * 0.3, 12, 28, "#1e293b", "#334155", "#0f172a", 5);

  if (dir === "back") {
    drawBlock(ctx, 13, 30 + bob, 14, 54, shS, shF, shS, 4);
    drawBlock(ctx, 36, 40 + bob, 32, 37, swatF, swatT, swatS, 7);
    drawBlock(ctx, 39, 44 + bob, 26, 24, armF, armT, armS, 5);
    drawBlock(ctx, 69, 44 + bob - swing * 0.3, 10, 24, swatF, swatT, swatS, 4);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 40, headY, 24, 22, skinS, skinF, skinS, 6);
    drawBlock(ctx, 38, headY - 3, 28, 16, swatF, swatT, swatS, 6.5);
    return;
  }

  drawBlock(ctx, 36, 40 + bob, 32, 37, swatF, swatT, swatS, 7);
  drawBlock(ctx, 38, 43 + bob, 28, 25, armF, armT, armS, 7.5);
  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 40, headY, 24, 22, skinF, skinT, skinS, 6);
  drawBlock(ctx, 38, headY - 3, 28, 10, swatF, swatT, swatS, 6.5);
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(44, headY + 10, 5, 3);
  ctx.fillRect(54, headY + 10, 5, 3);
  ctx.fillStyle = isStunned ? "rgba(96, 165, 250, 0.45)" : "rgba(186, 230, 253, 0.32)";
  ctx.fillRect(40, headY + 7, 24, 13);

  drawBlock(ctx, 69, 44 + bob - swing * 0.3, 10, 24, swatF, swatT, swatS, 4);
  drawBlock(ctx, 73, 62 + bob - swing * 0.3, 6, 17, "#1e293b", "#475569", "#090d16", 3);

  drawBlock(ctx, 13, 30 + bob, 26, 54, shF, shT, shS, 6);
  ctx.fillStyle = hasArmor ? "#e0f2fe" : "#18181b";
  ctx.fillRect(17, 38 + bob, 18, 9);
  ctx.fillStyle = hasArmor ? "#7dd3fc" : "#52525b";
  ctx.fillRect(23, 51 + bob, 6, 25);
}

// 4. 人類遠程狙擊手 (sniper)
function drawHumanSniper(ctx, t, hit, isStunned, aimProg, blink, dir) {
  const crouch = !isStunned && aimProg > 0 ? Math.min(1, aimProg * 3.8) : 0;
  const isAiming = crouch > 0.25;
  const swing = (isStunned || crouch > 0.1) ? 0 : Math.sin(t * 5.8) * 3.5;
  const bob = isStunned ? 2 : (crouch > 0 ? crouch * 13.5 : Math.abs(Math.cos(t * 5.8)) * 2);

  const tanF = hit ? "#ffffff" : "#a16207";
  const tanT = hit ? "#ffffff" : "#ca8a04";
  const tanS = hit ? "#e2e8f0" : "#713f12";
  const cloakF = hit ? "#ffffff" : "#78716c";
  const cloakT = hit ? "#ffffff" : "#a8a29e";
  const cloakS = hit ? "#e2e8f0" : "#44403c";
  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";

  if (dir === "right") {
    if (isAiming) {
      drawBlock(ctx, 31, 89, 17, 14, cloakS, cloakT, cloakF, 4);
      drawBlock(ctx, 48, 86, 14, 18, cloakF, cloakT, cloakS, 4);
    } else {
      drawBlock(ctx, 40 - swing * 0.6, 76, 11, 28, cloakS, cloakT, cloakF, 4);
      drawBlock(ctx, 46 + swing * 0.6, 76, 11, 28, cloakF, cloakT, cloakS, 4);
    }
    drawBlock(ctx, 35, 42 + bob, 24, 35 - crouch * 4, tanF, tanT, tanS, 5.5);
    drawBlock(ctx, 32, 41 + bob, 28, 16, cloakF, cloakT, cloakS, 6);

    const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;
    drawBlock(ctx, 37, headY, 24, 23, cloakF, cloakT, cloakS, 6);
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

  if (isAiming) {
    drawBlock(ctx, 30, 86, 14, 18, cloakF, cloakT, cloakS, 4);
    drawBlock(ctx, 51, 90, 16, 14, cloakF, cloakT, cloakS, 4);
  } else {
    drawBlock(ctx, 36, 76 + swing * 0.3, 11, 28, cloakF, cloakT, cloakS, 4);
    drawBlock(ctx, 51, 76 - swing * 0.3, 11, 28, cloakF, cloakT, cloakS, 4);
  }

  drawBlock(ctx, 33, 42 + bob, 32, 35 - crouch * 4, tanF, tanT, tanS, 6);
  drawBlock(ctx, 31, 41 + bob, 36, 14, cloakF, cloakT, cloakS, 6.5);
  const headY = 16 + bob + (isStunned ? 3 : 0) + crouch * 2;

  if (dir === "back") {
    drawBlock(ctx, 31, 41 + bob, 36, 28 - crouch * 3, cloakF, cloakT, cloakS, 6.5);
    drawBlock(ctx, 36, headY, 26, 23, cloakF, cloakT, cloakS, 6.5);
    return;
  }

  drawBlock(ctx, 36, headY, 26, 23, cloakF, cloakT, cloakS, 6.5);
  drawBlock(ctx, 39, headY + 6, 20, 14, skinF, skinT, skinS, 2);
  ctx.fillStyle = "#44403c";
  ctx.fillRect(39, headY + 13, 20, 7);
  ctx.fillStyle = isStunned ? "#60a5fa" : (isAiming ? "#ef4444" : "#38bdf8");
  ctx.fillRect(42, headY + 8, 6, 4);
  ctx.fillRect(51, headY + 8, 6, 4);

  if (isAiming) {
    const gunY = 45 + bob;
    drawBlock(ctx, 25, 45 + bob, 11, 17, tanF, tanT, tanS, 4);
    drawBlock(ctx, 62, 45 + bob, 11, 17, tanF, tanT, tanS, 4);
    drawBlock(ctx, 37, gunY + 10, 4, 15, "#1e293b", "#334155", "#0f172a", 2);
    drawBlock(ctx, 59, gunY + 10, 4, 15, "#1e293b", "#334155", "#0f172a", 2);
    drawBlock(ctx, 42, gunY, 16, 11, "#b45309", "#d97706", "#78350f", 4.5);
    drawBlock(ctx, 45, gunY + 2, 10, 8, "#334155", "#64748b", "#0f172a", 4);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47.5, gunY + 4, 5, 4.5);
    drawBlock(ctx, 43.5, gunY - 10, 13, 10, "#1e293b", "#475569", "#0f172a", 4);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(45.5, gunY - 8, 9, 6);

    const gx = 50;
    const gy = gunY - 5;
    const rad = 8 + aimProg * 8 + (blink ? 2.5 : 0);
    ctx.fillStyle = "rgba(239, 68, 68, 0.9)";
    ctx.fillRect(gx - rad, gy - 2, rad * 2, 4);
    ctx.fillRect(gx - 2, gy - rad, 4, rad * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(gx - 3.5, gy - 3.5, 7, 7);
  } else {
    drawBlock(ctx, 23, 47 + bob, 10, 18, tanF, tanT, tanS, 4);
    drawBlock(ctx, 64, 46 + bob, 10, 18, tanF, tanT, tanS, 4);
    const gunY = 50 + bob;
    drawBlock(ctx, 38, gunY, 44, 6.5, "#78350f", "#b45309", "#451a03", 3);
    drawBlock(ctx, 82, gunY + 1, 18, 3.8, "#334155", "#64748b", "#0f172a", 2);
    drawBlock(ctx, 48, gunY - 6.5, 24, 6, "#1e293b", "#475569", "#0f172a", 3);
  }
}

// 5. 人類戰地醫護兵 (medic)
function drawHumanMedic(ctx, t, hit, isStunned, isHealing, dir) {
  const swing = isStunned ? 0 : Math.sin(t * 7.2) * 4.5;
  const bob = isStunned ? 2 : Math.abs(Math.cos(t * 7.2)) * 2.5;

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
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

    drawBlock(ctx, 40 - swing * 0.6, 76, 11, 28, "#1e293b", "#475569", "#334155", 4);
    drawBlock(ctx, 46 + swing * 0.6, 76, 11, 28, "#334155", "#475569", "#1e293b", 4);
    drawBlock(ctx, 38, 42 + bob, 21, 35, suitF, suitT, suitS, 5.5);

    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 24, skinF, skinT, skinS, 5.5);
    drawBlock(ctx, 36, headY - 3, 26, 11, whiteF, whiteT, whiteS, 6);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(54, headY - 1, 3.5, 6);

    if (isHealing) {
      drawBlock(ctx, 48, 32 + bob, 10, 18, suitF, suitT, suitS, 4);
      drawBlock(ctx, 48, 22 + bob, 16, 12, whiteF, whiteT, whiteS, 4);
      ctx.fillStyle = "#22c55e";
      ctx.fillRect(54, 24 + bob, 4, 8);
      ctx.fillRect(52, 26 + bob, 8, 4);
    } else {
      drawBlock(ctx, 46, 48 + bob, 12, 16, suitF, suitT, suitS, 4);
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

  drawBlock(ctx, 36, 76 + swing * 0.35, 11, 28, "#334155", "#475569", "#1e293b", 4);
  drawBlock(ctx, 51, 76 - swing * 0.35, 11, 28, "#334155", "#475569", "#1e293b", 4);

  if (dir === "back") {
    drawBlock(ctx, 34, 42 + bob, 30, 35, suitF, suitT, suitS, 6);
    drawBlock(ctx, 22, 46 + bob - swing * 0.35, 10, 22, suitF, suitT, suitS, 4);
    drawBlock(ctx, 65, 46 + bob + swing * 0.35, 10, 22, suitF, suitT, suitS, 4);
    drawBlock(ctx, 31, 42 + bob, 36, 30, whiteF, whiteT, whiteS, 6);
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(46, 49 + bob, 6, 16);
    ctx.fillRect(41, 54 + bob, 16, 6);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 37, headY, 24, 24, skinS, skinF, skinS, 6);
    drawBlock(ctx, 35, headY - 3, 28, 16, whiteF, whiteT, whiteS, 6.5);
    if (isHealing && !isStunned) {
      ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
      ctx.beginPath();
      ctx.arc(50, 56, 40, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  drawBlock(ctx, 27, 41 + bob, 44, 30, whiteF, whiteT, whiteS, 8);
  drawBlock(ctx, 34, 42 + bob, 30, 35, suitF, suitT, suitS, 6);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(42, 48 + bob, 14, 14);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(47, 50 + bob, 4, 10);
  ctx.fillRect(44, 53 + bob, 10, 4);

  const leftY = isHealing ? 34 + bob : 46 + bob - swing * 0.35;
  drawBlock(ctx, 22, leftY, 10, 22, suitF, suitT, suitS, 4);
  if (isHealing) {
    drawBlock(ctx, 17, leftY - 10, 16, 12, whiteF, whiteT, whiteS, 4);
    ctx.fillStyle = "#22c55e";
    ctx.fillRect(23, leftY - 8, 4, 8);
    ctx.fillRect(21, leftY - 6, 8, 4);
  }

  drawBlock(ctx, 65, 46 + bob + swing * 0.35, 10, 22, suitF, suitT, suitS, 4);
  drawBlock(ctx, 60, 56 + bob, 22, 6, "#475569", "#64748b", "#1e293b", 3);

  const headY = 16 + bob + (isStunned ? 3 : 0);
  drawBlock(ctx, 37, headY, 24, 24, skinF, skinT, skinS, 6);
  drawBlock(ctx, 35, headY - 3, 28, 11, whiteF, whiteT, whiteS, 6.5);
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(47, headY - 1, 4, 7);
  ctx.fillRect(45.5, headY + 0.5, 7, 4);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#1e293b";
  ctx.fillRect(42, headY + 11, 5, 3.5);
  ctx.fillRect(52, headY + 11, 5, 3.5);

  if (isHealing && !isStunned) {
    ctx.fillStyle = "rgba(34, 197, 94, 0.2)";
    ctx.beginPath();
    ctx.arc(50, 56, 40, 0, Math.PI * 2);
    ctx.fill();
  }
}

// 6. 人類霰彈破門手 (shotgun / commando)
function drawHumanShotgun(ctx, t, hit, isStunned, aimProg, blink, dir) {
  const isAiming = !isStunned && aimProg > 0.15;
  const swing = isStunned ? 0 : Math.sin(t * 9.5) * (isAiming ? 3 : 6);
  const bob = isStunned ? 3 : Math.abs(Math.cos(t * 9.5)) * 3;

  const armF = hit ? "#ffffff" : "#27272a";
  const armT = hit ? "#ffffff" : "#3f3f46";
  const armS = hit ? "#e2e8f0" : "#18181b";
  const redF = hit ? "#ffffff" : "#991b1b";
  const redT = hit ? "#ffffff" : "#dc2626";
  const redS = hit ? "#e2e8f0" : "#7f1d1d";

  if (dir === "right") {
    drawBlock(ctx, 39 - swing * 0.7, 76, 12, 28, armS, armT, armF, 4);
    drawBlock(ctx, 47 + swing * 0.7, 76, 12, 28, armF, armT, armS, 4);
    drawBlock(ctx, 36, 41 + bob, 24, 36, armF, armT, armS, 6);
    drawBlock(ctx, 41, 41 + bob, 14, 13, redF, redT, redS, 5);
    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 37, headY, 24, 23, armF, armT, armS, 6);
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

  drawBlock(ctx, 35, 76 + swing * 0.4, 12, 28, armF, armT, armS, 4.5);
  drawBlock(ctx, 51, 76 - swing * 0.4, 12, 28, armF, armT, armS, 4.5);
  drawBlock(ctx, 32, 41 + bob, 34, 36, armF, armT, armS, 7);
  drawBlock(ctx, 21, 41 + bob, 12, 13, redF, redT, redS, 5);
  drawBlock(ctx, 65, 41 + bob, 12, 13, redF, redT, redS, 5);
  drawBlock(ctx, 22, 54 + bob, 10, 14, armF, armT, armS, 4);
  drawBlock(ctx, 66, 54 + bob, 10, 14, armF, armT, armS, 4);
  const headY = 16 + bob + (isStunned ? 3 : 0);

  if (dir === "back") {
    drawBlock(ctx, 38, 46 + bob, 22, 22, "#18181b", "#3f3f46", "#09090b", 4);
    drawBlock(ctx, 36, headY, 26, 23, armF, armT, armS, 6);
    return;
  }

  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = "#ef4444";
    ctx.fillRect(36 + i * 6.5, 51 + bob, 4.5, 8);
    ctx.fillStyle = "#facc15";
    ctx.fillRect(36 + i * 6.5, 59 + bob, 4.5, 2.5);
  }
  drawBlock(ctx, 36, headY, 26, 23, armF, armT, armS, 6);
  drawBlock(ctx, 31, headY + 12, 6, 8, "#475569", "#64748b", "#1e293b", 3);
  drawBlock(ctx, 61, headY + 12, 6, 8, "#475569", "#64748b", "#1e293b", 3);
  ctx.fillStyle = isStunned ? "#60a5fa" : "#ef4444";
  ctx.fillRect(40, headY + 8, 7, 5);
  ctx.fillRect(51, headY + 8, 7, 5);

  if (isAiming) {
    const gunY = 50 + bob;
    drawBlock(ctx, 41, gunY + 4, 18, 9, redF, redT, redS, 4);
    drawBlock(ctx, 46.5, gunY + 6, 7, 6, "#334155", "#64748b", "#0f172a", 3);
    drawBlock(ctx, 45.5, gunY - 2, 9, 8, "#475569", "#94a3b8", "#1e293b", 3.5);
    ctx.fillStyle = "#09090b";
    ctx.fillRect(47.5, gunY, 5, 5);
    const glow = blink ? 6.5 : 5;
    ctx.fillStyle = "rgba(251, 146, 60, 0.85)";
    ctx.fillRect(50 - glow, gunY + 2.5 - glow, glow * 2, glow * 2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(48, gunY + 0.5, 4, 4);
  } else {
    drawBlock(ctx, 44, 52 + bob, 40, 8, "#475569", "#94a3b8", "#1e293b", 3.5);
    drawBlock(ctx, 64, 57 + bob, 12, 5, redF, redT, redS, 3);
  }
}

// 7. 人類擲彈兵 (grenadier)
function drawHumanGrenadier(ctx, t, hit, isStunned, throwProg, blink, dir) {
  const throwing = !isStunned && throwProg > 0;
  const swing = (isStunned || throwing) ? 0 : Math.sin(t * 6.2) * 4;
  const bob = isStunned ? 2 : (throwing ? 2 : Math.abs(Math.cos(t * 6.2)) * 2);

  const skinF = hit ? "#ffffff" : "#eab38f";
  const skinT = hit ? "#ffffff" : "#f5c6a5";
  const skinS = hit ? "#e2e8f0" : "#c68b63";
  const suitF = hit ? "#ffffff" : "#475569";
  const suitT = hit ? "#ffffff" : "#64748b";
  const suitS = hit ? "#e2e8f0" : "#1e293b";
  const vestF = hit ? "#ffffff" : "#b45309";
  const vestT = hit ? "#ffffff" : "#f59e0b";
  const vestS = hit ? "#e2e8f0" : "#78350f";

  if (dir === "right") {
    const stance = throwing ? 5 : 0;
    drawBlock(ctx, 38 - stance - swing * 0.5, 76, 11, 28, "#0f172a", "#334155", "#1e293b", 4);
    drawBlock(ctx, 48 + stance + swing * 0.5, 76, 11, 28, "#1e293b", "#334155", "#0f172a", 4);
    drawBlock(ctx, 36, 42 + bob, 24, 35, suitF, suitT, suitS, 5.5);
    drawBlock(ctx, 38, 45 + bob, 22, 24, vestF, vestT, vestS, 6);

    const headY = 16 + bob + (isStunned ? 3 : 0);
    drawBlock(ctx, 38, headY, 22, 23, skinF, skinT, skinS, 5.5);
    drawBlock(ctx, 35, headY - 3, 27, 11, vestF, vestT, vestS, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (throwing ? "#fde047" : "#fb923c");
    ctx.fillRect(54, headY + 9, 6, 4);

    if (throwing) {
      if (throwProg < 0.68) {
        const pull = Math.min(1, throwProg / 0.35);
        const ax = 36 - pull * 16;
        const ay = 36 - pull * 14;
        drawBlock(ctx, ax, ay, 14, 10, suitF, suitT, suitS, 4);
        drawBlock(ctx, ax - 6, ay - 6, 10, 10, blink ? "#ef4444" : "#facc15", "#fef08a", "#b45309", 3);
      } else {
        const whip = (throwProg - 0.68) / 0.32;
        drawBlock(ctx, 52 + whip * 12, 42 + whip * 6, 18, 10, suitF, suitT, suitS, 4);
        drawBlock(ctx, 72 + whip * 18, 34 - whip * 16, 8, 8, "#facc15", "#fef08a", "#b45309", 3);
      }
    } else {
      drawBlock(ctx, 45, 46 + bob + swing * 0.4, 11, 22, suitF, suitT, suitS, 4);
    }
    return;
  }

  const stance = throwing ? 3 : 0;
  drawBlock(ctx, 35 - stance, 76 + swing * 0.3, 11, 28, "#1e293b", "#334155", "#0f172a", 4);
  drawBlock(ctx, 51 + stance, 76 - swing * 0.3, 11, 28, "#1e293b", "#334155", "#0f172a", 4);
  drawBlock(ctx, 33, 42 + bob, 32, 35, suitF, suitT, suitS, 6);
  drawBlock(ctx, 35, 45 + bob, 28, 24, vestF, vestT, vestS, 6.5);
  const leftArmY = throwing ? 42 + bob : 46 + bob - swing * 0.4;
  drawBlock(ctx, throwing ? 18 : 22, leftArmY, 11, throwing ? 14 : 22, suitF, suitT, suitS, 4);

  const headY = 16 + bob + (isStunned ? 3 : 0);
  if (dir === "back") {
    drawBlock(ctx, 39, 48 + bob, 20, 18, "#78350f", "#b45309", "#451a03", 4);
    drawBlock(ctx, 37, headY, 24, 23, skinS, skinF, skinS, 6);
    drawBlock(ctx, 34, headY - 3, 30, 16, vestF, vestT, vestS, 6.5);
  } else {
    for (let i = 0; i < 3; i++) {
      drawBlock(ctx, 37 + i * 8.5, 51 + bob, 6, 8, "#4d7c0f", "#84cc16", "#365314", 2);
    }
    drawBlock(ctx, 37, headY, 24, 23, skinF, skinT, skinS, 6);
    drawBlock(ctx, 34, headY - 3, 30, 11, vestF, vestT, vestS, 6.5);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(39, headY + 8, 20, 6);
    ctx.fillStyle = isStunned ? "#60a5fa" : (throwing ? "#fde047" : "#fb923c");
    ctx.fillRect(41, headY + 9.5, 16, 3);
  }

  if (throwing) {
    if (throwProg < 0.68) {
      const lift = Math.min(1, throwProg / 0.35);
      const armY = 44 - lift * 30;
      drawBlock(ctx, 66, armY, 10, 24, suitF, suitT, suitS, 4);
      const gColF = blink ? "#ef4444" : "#facc15";
      const gColT = blink ? "#fca5a5" : "#fef08a";
      drawBlock(ctx, 66, armY - 10, 11, 11, gColF, gColT, "#b45309", 3.5);
      ctx.fillStyle = "rgba(250, 204, 21, 0.32)";
      ctx.beginPath();
      ctx.arc(71.5, armY - 4.5, 11 + lift * 4, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const whip = (throwProg - 0.68) / 0.32;
      drawBlock(ctx, 66 + whip * 8, 42 + whip * 12, 16, 10, suitF, suitT, suitS, 4);
      drawBlock(ctx, 82 + whip * 12, 34 - whip * 18, 8, 8, "#facc15", "#fef08a", "#b45309", 3);
    }
  } else {
    drawBlock(ctx, 66, 46 + bob + swing * 0.4, 10, 22, suitF, suitT, suitS, 4);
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

  if (dir === "back") {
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
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(42, hoverY + 8, 16, 10);
    ctx.fillStyle = isStunned ? "#60a5fa" : (aimProg > 0 ? "#fde047" : "#ef4444");
    ctx.fillRect(46, hoverY + 10.5, 8, 5);
    drawBlock(ctx, 44, hoverY + 22, 12, 8, "#1e293b", "#334155", "#090d16", 3);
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

  drawBlock(ctx, 29, 74 + swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 53, 74 - swing * 0.4, 16, 32, mainF, mainT, mainS, 7);
  drawBlock(ctx, 25, 34 + bob, 48, 42, mainF, mainT, mainS, 9);
  drawBlock(ctx, 30, 29 + bob, 38, 8, "#1e293b", "#334155", "#0f172a", 8);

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
  drawBlock(ctx, 35, headY, 28, 22, mainF, mainT, mainS, 7);
  drawBlock(ctx, 34, headY - 2, 30, 7, "#1e293b", "#334155", "#0f172a", 7);

  if (dir === "back") {
    drawBlock(ctx, 33, 40 + bob, 32, 30, "#1e293b", "#334155", "#0f172a", 6);
    ctx.fillStyle = coreCol;
    ctx.fillRect(42, 47 + bob, 14, 16);
    drawBlock(ctx, 31, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
  } else {
    ctx.fillStyle = coreCol;
    ctx.fillRect(41, 46 + bob, 16, 16);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(45, 50 + bob, 8, 8);
    drawBlock(ctx, 64, headY - 9, 3, 14, "#64748b", "#94a3b8", "#334155", 2);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(38, headY + 8, 22, 8);
    ctx.fillStyle = isStunned ? "#60a5fa" : (isCharging ? "#fde047" : "#38bdf8");
    ctx.fillRect(40, headY + 10, 18, 4);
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
// 三、V9.0 雙層裝甲車／戰車、4 種戰場 NPC 與 5 階戰利品箱渲染
// ==========================================================
export function drawArmoredVehicle(ctx, vehicle, x, y, w, h, now, playerLat, playerLng) {
  if (!vehicle) return;
  const fx = getMobFx(vehicle, now);
  const hit = now < fx.hitUntil;
  const isTank = vehicle.kind === "tank" || vehicle.isTank;
  const isCharging = Boolean(vehicle.chargeEndAt && now < vehicle.chargeEndAt);
  const recoilOffset = now < (vehicle.recoilUntil || 0) ? 7 : 0;
  const bob = Math.sin(now * 0.012) * 1.4;

  const hullDir = resolveViewDirFromWorldAngle(
    vehicle.heading ?? 0,
    vehicle.dispLat ?? vehicle.lat,
    vehicle.dispLng ?? vehicle.lng,
    playerLat,
    playerLng
  );
  const turretDir = resolveViewDirFromWorldAngle(
    vehicle.turretHeading ?? vehicle.heading ?? 0,
    vehicle.dispLat ?? vehicle.lat,
    vehicle.dispLng ?? vehicle.lng,
    playerLat,
    playerLng
  );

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

  // 接地陰影
  ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
  ctx.beginPath();
  ctx.ellipse(64, 84, 52, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  // 第 1 層：下層車身與履帶/輪組（依 hullDir 切換）
  ctx.save();
  if (hullDir === "left") {
    ctx.translate(128, 0);
    ctx.scale(-1, 1);
  }
  if (hullDir === "right" || hullDir === "left") {
    drawBlock(ctx, 16, 56 + bob, 96, 18, trackF, trackT, trackS, 6);
    const treadStep = Math.floor(now / 80) % 6;
    ctx.fillStyle = "#94a3b8";
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(22 + i * 18 + treadStep, 60 + bob, 8, 8);
    }
    drawBlock(ctx, 18, 40 + bob, 92, 18, bodyF, bodyT, bodyS, 8);
  } else {
    drawBlock(ctx, 16, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 94, 54 + bob, 18, 22, trackF, trackT, trackS, 5);
    drawBlock(ctx, 28, 42 + bob, 72, 24, bodyF, bodyT, bodyS, 10);
    if (hullDir !== "back") {
      ctx.fillStyle = isCharging ? "#fde047" : "#facc15";
      ctx.fillRect(34, 56 + bob, 10, 6);
      ctx.fillRect(84, 56 + bob, 10, 6);
    }
  }
  ctx.restore();

  // 第 2 層：上層獨立旋轉砲塔與主砲管（依 turretDir 切換）
  ctx.save();
  if (turretDir === "left") {
    ctx.translate(128, 0);
    ctx.scale(-1, 1);
  }
  const barrelLen = isTank ? 44 : 30;
  const barrelH = isTank ? 8 : 5.5;
  if (turretDir === "right" || turretDir === "left") {
    drawBlock(ctx, 36, 22 + bob, 52, 18, bodyF, bodyT, bodyS, 7);
    drawBlock(ctx, 88 - recoilOffset, 27 + bob, barrelLen, barrelH, "#475569", "#94a3b8", "#1e293b", 3);
  } else if (turretDir === "back") {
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

export function drawFieldNPC(ctx, npc, x, y, w, h, now) {
  if (!npc) return;
  const role = npc.role || "merchant";
  const bob = Math.sin(now * 0.004) * 2.2;
  const scale = Math.min(w / 96, h / 112);
  const drawW = 96 * scale;
  const drawH = 112 * scale;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  const rolePalette = {
    merchant:      { suitF: "#312e81", suitT: "#4f46e5", suitS: "#1e1b4b", accent: "#facc15", badge: "黑市" },
    wounded_pmc:   { suitF: "#7f1d1d", suitT: "#dc2626", suitS: "#450a0a", accent: "#4ade80", badge: "救援" },
    intel_officer: { suitF: "#0f172a", suitT: "#0284c7", suitS: "#082f49", accent: "#38bdf8", badge: "情報" },
    engineer:      { suitF: "#92400e", suitT: "#f59e0b", suitS: "#451a03", accent: "#fb923c", badge: "工程" },
  };
  const pal = rolePalette[role] || rolePalette.merchant;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);

  // 可互動光圈
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(48, 104, 24 + Math.sin(now * 0.006) * 2, 5.5, 0, 0, Math.PI * 2);
  ctx.stroke();

  drawBlock(ctx, 33, 74, 11, 28, "#1e293b", "#334155", "#0f172a", 4);
  drawBlock(ctx, 50, 74, 11, 28, "#1e293b", "#334155", "#0f172a", 4);
  drawBlock(ctx, 31, 40 + bob, 32, 35, pal.suitF, pal.suitT, pal.suitS, 6);
  drawBlock(ctx, 34, 15 + bob, 24, 23, "#eab38f", "#f5c6a5", "#c68b63", 6);
  drawBlock(ctx, 33, 13 + bob, 26, 8, pal.suitF, pal.suitT, pal.suitS, 6);

  ctx.fillStyle = pal.accent;
  ctx.fillRect(38, 24 + bob, 6, 4);
  ctx.fillRect(49, 24 + bob, 6, 4);

  // 頭頂角色徽章
  ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
  ctx.fillRect(24, -4 + bob, 44, 14);
  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(24, -4 + bob, 44, 14);
  ctx.fillStyle = pal.accent;
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(pal.badge, 46, 6 + bob);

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
// 四、統一渲染入口（viewDir: "front" | "right" | "left" | "back"）
// ==========================================================
export function drawPixelMob(ctx, mob, x, y, w, h, now, viewDir = "front") {
  const kind = mob.isBoss ? "boss" : (mob.kind || "rusher");
  const isZombie = Boolean(mob.isZombie || String(kind).startsWith("zombie"));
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

  const scale = Math.min(w / 100, h / 116);
  const drawW = 100 * scale;
  const drawH = 116 * scale;
  const ox = x + (w - drawW) / 2 + (hit ? fx.hitDir * Math.max(1.5, scale * 3) : 0);
  const oy = y + (h - drawH) / 2;

  const isMirror = viewDir === "left";
  const renderDir = isMirror ? "right" : (viewDir === "back" || viewDir === "right" ? viewDir : "front");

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
    if (mob.isBoss || kind === "zombie_boss") {
      drawZombieBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink);
    } else {
      drawZombieRusher(ctx, t, hit, isStunned);
    }
  } else if (kind === "boss") {
    drawHumanBoss(ctx, t, hit, isStunned, isCharging, enraged, hasArmor, blink, renderDir);
  } else if (kind === "shield") {
    drawHumanShield(ctx, t, hit, isStunned, hasArmor, renderDir);
  } else if (kind === "shooter" || kind === "grunt") {
    drawHumanShooter(ctx, t, hit, isStunned, aimProg, blink, renderDir);
  } else if (kind === "sniper") {
    drawHumanSniper(ctx, t, hit, isStunned, aimProg, blink, renderDir);
  } else if (kind === "medic") {
    drawHumanMedic(ctx, t, hit, isStunned, isHealing, renderDir);
  } else if (kind === "shotgun" || kind === "commando") {
    drawHumanShotgun(ctx, t, hit, isStunned, aimProg, blink, renderDir);
  } else if (kind === "grenadier") {
    drawHumanGrenadier(ctx, t, hit, isStunned, throwProg, blink, renderDir);
  } else if (kind === "drone") {
    drawDrone(ctx, t, hit, isStunned, aimProg, renderDir);
  } else {
    drawHumanRusher(ctx, t, hit, isStunned, renderDir);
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
