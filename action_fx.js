// ==========================================================
// action_fx.js v10.0
// 第一人稱戰術動作特效模組（從 weapons_fx.js 拆出瘦身）
// 1. 補抗彈板：雙手托板推進胸甲插槽 + 青色裝甲鎖定微閃
// 2. 針劑施打：針頭朝向畫面底邊往下刺入，露出透明針管與藥液，推桿下壓施打並保留對應邊緣泛光
// ==========================================================

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

const INJECT_THEMES = {
  med:      { liquid: "#4ade80", cap: "#16a34a", glow: "rgba(74, 222, 128, 0.34)", tag: "急救針" },
  sedative: { liquid: "#38bdf8", cap: "#0284c7", glow: "rgba(56, 189, 248, 0.34)", tag: "鎮靜劑" },
  adrA:     { liquid: "#ef4444", cap: "#b91c1c", glow: "rgba(239, 68, 68, 0.36)",  tag: "腎上腺 A" },
  adrB:     { liquid: "#facc15", cap: "#ca8a04", glow: "rgba(250, 204, 21, 0.36)", tag: "腎上腺 B" },
  adrC:     { liquid: "#3b82f6", cap: "#1d4ed8", glow: "rgba(59, 130, 246, 0.36)", tag: "腎上腺 C" },
};

function drawPlateAction(ctx, cw, ch, p) {
  const rise = p < 0.42 ? (1 - Math.pow(1 - p / 0.42, 3)) : 1;
  const insert = p >= 0.48 && p <= 0.78 ? Math.sin(((p - 0.48) / 0.30) * Math.PI * 0.5) : (p > 0.78 ? 1 : 0);
  const out = p > 0.82 ? (p - 0.82) / 0.18 : 0;
  const jolt = (p >= 0.68 && p <= 0.80) ? Math.sin(p * 110) * 3 : 0;

  const pw = Math.min(180, cw * 0.44);
  const ph = pw * 1.12;
  const cx = cw * 0.5 + jolt;
  const cy = ch * 1.15 - rise * (ch * 0.44) + insert * (ch * 0.14) + out * (ch * 0.42);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((1 - rise) * -0.14 + insert * 0.04);

  const hw = pw / 2, hh = ph / 2, cut = pw * 0.2;
  ctx.fillStyle = "#1e293b";
  ctx.beginPath();
  ctx.moveTo(-hw + cut, -hh);
  ctx.lineTo(hw - cut, -hh);
  ctx.lineTo(hw, -hh + cut);
  ctx.lineTo(hw, hh);
  ctx.lineTo(-hw, hh);
  ctx.lineTo(-hw, -hh + cut);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = p >= 0.66 ? "#38bdf8" : "#64748b";
  ctx.lineWidth = p >= 0.66 ? 3.5 : 2;
  ctx.stroke();

  ctx.fillStyle = "#334155";
  ctx.fillRect(-hw * 0.74, -hh * 0.52, pw * 0.74, ph * 0.62);
  ctx.fillStyle = p >= 0.66 ? "#38bdf8" : "#0284c7";
  ctx.fillRect(-hw * 0.62, -hh * 0.25, pw * 0.62, 10);
  ctx.fillStyle = "#e0f2fe";
  ctx.font = "900 13px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText("ARMOR PLATE", 0, hh * 0.16);

  ctx.fillStyle = "#334155";
  ctx.fillRect(-hw - 20, -14, 28, 46);
  ctx.fillRect(hw - 8, -14, 28, 46);
  ctx.fillStyle = "#475569";
  ctx.fillRect(-hw - 12, -8, 22, 32);
  ctx.fillRect(hw - 10, -8, 22, 32);
  ctx.restore();

  if (p >= 0.66 && p <= 0.94) {
    const ga = Math.sin(((p - 0.66) / 0.28) * Math.PI);
    const grad = ctx.createRadialGradient(cw / 2, ch * 0.65, cw * 0.12, cw / 2, ch * 0.65, cw * 0.7);
    grad.addColorStop(0, "rgba(56, 189, 248, 0)");
    grad.addColorStop(1, `rgba(56, 189, 248, ${(ga * 0.34).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
  }
}

function drawInjectAction(ctx, cw, ch, type, p, leftHand) {
  const theme = INJECT_THEMES[type] || INJECT_THEMES.med;
  const dirSign = leftHand ? -1 : 1;

  // 階段：0~0.24 拿出舉起(針頭朝下) → 0.24~0.40 往下刺入畫面底邊 → 0.40~0.82 露出針管下壓推桿施打 → 0.82~1.00 抽出收起
  const bringIn = p < 0.24 ? (1 - Math.pow(1 - p / 0.24, 3)) : 1;
  const stab = p >= 0.24 && p < 0.40
    ? clamp01((p - 0.24) / 0.16)
    : (p >= 0.40 && p < 0.82 ? 1 : (p >= 0.82 ? Math.max(0, 1 - (p - 0.82) / 0.18) : 0));
  const plunge = p >= 0.40 && p <= 0.80 ? clamp01((p - 0.40) / 0.40) : (p > 0.80 ? 1 : 0);
  const exitDrop = p > 0.82 ? Math.pow((p - 0.82) / 0.18, 2) : 0;
  const jabShake = (p >= 0.36 && p <= 0.45) ? Math.sin(p * 180) * 2.5 : 0;

  // 針筒原點在針管中心；針頭朝 +Y（畫面底邊），刺入後針頭沒入底部，露出透明針管與上方推桿
  const sx = cw * (0.5 + dirSign * 0.08) + dirSign * (1 - bringIn) * 90 + jabShake;
  const readyY = ch * 0.72;
  const insertedY = ch - 52; // 針頭延伸到 +96px 沒入畫面底邊，針管(-46~+42)完整露在畫面上方
  const sy = (readyY + (1 - bringIn) * 160) * (1 - stab) + insertedY * stab + exitDrop * 170;
  const rot = dirSign * (-0.14 * (1 - stab) - 0.06 * stab);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(rot);

  // 1. 針頭（朝向畫面底邊 +Y）
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(-2.2, 54, 4.4, 42);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-6, 42, 12, 13);

  // 2. 透明針筒外管（露出在畫面底邊上方）
  ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
  ctx.fillRect(-15, -46, 30, 88);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2.2;
  ctx.strokeRect(-15, -46, 30, 88);

  // 3. 針筒內藥液（隨推桿向下施打從上方往下逐漸清空）
  const maxLiqH = 76;
  const liqH = Math.max(0, maxLiqH * (1 - plunge));
  if (liqH > 1) {
    const liqTop = 38 - liqH;
    ctx.fillStyle = theme.liquid;
    ctx.fillRect(-11.5, liqTop, 23, liqH);
    ctx.fillStyle = "rgba(255, 255, 255, 0.36)";
    ctx.fillRect(-8, liqTop, 5, liqH);
  }

  // 針管刻度線
  ctx.fillStyle = "rgba(226, 232, 240, 0.65)";
  for (let ty = -30; ty <= 24; ty += 14) {
    ctx.fillRect(6, ty, 7, 1.8);
  }

  // 4. 推桿與上方壓帽（由上往下壓）
  const stopperY = -40 + plunge * 72;
  ctx.fillStyle = "#334155";
  ctx.fillRect(-11.5, stopperY, 23, 8);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-4.5, stopperY - 54, 9, 54);
  ctx.fillStyle = theme.cap;
  ctx.fillRect(-18, stopperY - 63, 36, 10);

  // 5. 側邊握持手套（不遮擋透明針管與藥液視窗）
  ctx.fillStyle = "#334155";
  ctx.fillRect(dirSign > 0 ? 14 : -48, -18, 34, 42);
  ctx.fillStyle = "#475569";
  ctx.fillRect(dirSign > 0 ? 11 : -36, -12, 25, 28);
  ctx.restore();

  // 保留：藥液施打時螢幕四邊泛出對應顏色光源
  if (plunge > 0.08 && p < 0.96) {
    const pulse = Math.sin(plunge * Math.PI);
    const grad = ctx.createRadialGradient(cw / 2, ch / 2, cw * 0.18, cw / 2, ch / 2, cw * 0.78);
    grad.addColorStop(0, "rgba(0, 0, 0, 0)");
    grad.addColorStop(1, theme.glow);
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }
}

export function drawFirstPersonActionFx(ctx, cw, ch, actionFx, now, leftHand = false) {
  if (!actionFx || !actionFx.endAt || now >= actionFx.endAt) return 0;
  const dur = Math.max(200, actionFx.endAt - (actionFx.startAt || now));
  const p = clamp01((now - (actionFx.startAt || now)) / dur);

  let hideRatio = 1;
  if (p < 0.14) hideRatio = p / 0.14;
  else if (p > 0.84) hideRatio = (1 - p) / 0.16;

  if (actionFx.type === "plate") {
    drawPlateAction(ctx, cw, ch, p);
  } else {
    drawInjectAction(ctx, cw, ch, actionFx.type, p, leftHand);
  }
  return hideRatio;
}
