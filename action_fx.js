// ==========================================================
// GLOBAL AR HUNT V11.5 - 第一人稱戰術動作與防毒面具視覺模組 (action_fx.js)
// 1. 保留補抗彈板 (plate) 與各類針劑施打 (med / sedative / adrA / adrB / adrC / reviveSyringe) 第一人稱動作
// 2. 新增防毒面具穿戴 (gasmask_on)、卸除 (gasmask_off) 與旋轉換濾毒罐 (filter_swap) 第一人稱像素風格動作
// 3. 新增輕量防毒面具邊框與輕／重度感染區毒霧渲染 (drawGasMaskOverlay)，零 shadowBlur 維持手機低耗電
// ==========================================================

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

const INJECT_THEMES = {
  med:           { liquid: "#4ade80", cap: "#16a34a", glow: "rgba(74, 222, 128, 0.34)" },
  sedative:      { liquid: "#38bdf8", cap: "#0284c7", glow: "rgba(56, 189, 248, 0.34)" },
  adrA:          { liquid: "#ef4444", cap: "#b91c1c", glow: "rgba(239, 68, 68, 0.36)" },
  adrB:          { liquid: "#facc15", cap: "#ca8a04", glow: "rgba(250, 204, 21, 0.36)" },
  adrC:          { liquid: "#3b82f6", cap: "#1d4ed8", glow: "rgba(59, 130, 246, 0.36)" },
  reviveSyringe: { liquid: "#2ef2b8", cap: "#0d9488", glow: "rgba(46, 242, 184, 0.36)" },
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

  const sx = cw * (0.5 + dirSign * 0.08) + dirSign * (1 - bringIn) * 90 + jabShake;
  const readyY = ch * 0.72;
  const insertedY = ch - 52;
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

  // 2. 透明針筒外管
  ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
  ctx.fillRect(-15, -46, 30, 88);
  ctx.strokeStyle = "#e2e8f0";
  ctx.lineWidth = 2.2;
  ctx.strokeRect(-15, -46, 30, 88);

  // 3. 針筒內藥液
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

  // 4. 推桿與上方壓帽
  const stopperY = -40 + plunge * 72;
  ctx.fillStyle = "#334155";
  ctx.fillRect(-11.5, stopperY, 23, 8);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-4.5, stopperY - 54, 9, 54);
  ctx.fillStyle = theme.cap;
  ctx.fillRect(-18, stopperY - 63, 36, 10);

  // 5. 側邊握持手套
  ctx.fillStyle = "#334155";
  ctx.fillRect(dirSign > 0 ? 14 : -48, -18, 34, 42);
  ctx.fillStyle = "#475569";
  ctx.fillRect(dirSign > 0 ? 11 : -36, -12, 25, 28);
  ctx.restore();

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

// ── V11.5：第一人稱防毒面具穿戴／卸除動作（像素硬邊戰術風格） ──
function drawGasMaskAction(ctx, cw, ch, p, isPuttingOn = true) {
  // 穿戴：由底部抬起放大貼合鏡頭；卸除：從鏡頭拉離降回下方
  const t = isPuttingOn ? p : (1 - p);
  const lift = t < 0.55
    ? (1 - Math.pow(1 - t / 0.55, 3))
    : 1;
  const seal = t >= 0.55 ? clamp01((t - 0.55) / 0.35) : 0;
  const sealShake = (isPuttingOn && p >= 0.68 && p <= 0.84) ? Math.sin(p * 140) * 2.5 : 0;

  const baseW = Math.min(cw * 0.86, 360);
  const scale = 0.72 + lift * 0.42 + seal * 0.52;
  const cx = cw * 0.5 + sealShake;
  const cy = ch * (1.28 - lift * 0.76 - seal * 0.04);
  const alpha = isPuttingOn
    ? (p > 0.86 ? clamp01(1 - (p - 0.86) / 0.14) : 1)
    : (p < 0.14 ? clamp01(p / 0.14) : 1);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  const mw = baseW * 0.54;
  const mh = mw * 0.72;

  // 外圈防毒橡膠本體（硬邊八角像素輪廓）
  ctx.fillStyle = "#111827";
  ctx.fillRect(-mw * 0.52, -mh * 0.48, mw * 1.04, mh * 0.92);
  ctx.fillStyle = "#1f2937";
  ctx.fillRect(-mw * 0.46, -mh * 0.54, mw * 0.92, mh * 1.04);
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 3;
  ctx.strokeRect(-mw * 0.48, -mh * 0.50, mw * 0.96, mh * 0.96);

  // 雙眼透明戰術護目鏡框（透視暗青玻璃＋反光斜條）
  const eyeW = mw * 0.34;
  const eyeH = mh * 0.38;
  const eyeY = -mh * 0.16;
  [-mw * 0.22, mw * 0.22].forEach((ex) => {
    ctx.fillStyle = "rgba(46, 242, 184, 0.16)";
    ctx.fillRect(ex - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH);
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 3;
    ctx.strokeRect(ex - eyeW * 0.5, eyeY - eyeH * 0.5, eyeW, eyeH);
    ctx.fillStyle = "rgba(226, 232, 240, 0.28)";
    ctx.fillRect(ex - eyeW * 0.35, eyeY - eyeH * 0.34, eyeW * 0.22, eyeH * 0.62);
  });

  // 中央氣密口鼻罩與呼氣閥
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(-mw * 0.18, mh * 0.08, mw * 0.36, mh * 0.40);
  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-mw * 0.18, mh * 0.08, mw * 0.36, mh * 0.40);
  ctx.fillStyle = "#334155";
  ctx.fillRect(-mw * 0.09, mh * 0.20, mw * 0.18, mh * 0.18);

  // 側掛濾毒罐（左／右軍規濾芯＋青綠識別環）
  const canW = mw * 0.22;
  const canH = mh * 0.32;
  [-mw * 0.46, mw * 0.24].forEach((fx) => {
    ctx.fillStyle = "#334155";
    ctx.fillRect(fx, mh * 0.14, canW, canH);
    ctx.fillStyle = "#22c55e";
    ctx.fillRect(fx + 2, mh * 0.20, canW - 4, 6);
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 2;
    ctx.strokeRect(fx, mh * 0.14, canW, canH);
  });

  // 雙手拉帶戰術手套
  ctx.fillStyle = "#334155";
  ctx.fillRect(-mw * 0.72, -mh * 0.12, mw * 0.22, mh * 0.44);
  ctx.fillRect(mw * 0.50, -mh * 0.12, mw * 0.22, mh * 0.44);
  ctx.fillStyle = "#475569";
  ctx.fillRect(-mw * 0.66, -mh * 0.04, mw * 0.16, mh * 0.28);
  ctx.fillRect(mw * 0.50, -mh * 0.04, mw * 0.16, mh * 0.28);
  ctx.restore();

  // 貼合氣密瞬間淡青綠鎖定微閃
  if (isPuttingOn && p >= 0.62 && p <= 0.96) {
    const ga = Math.sin(((p - 0.62) / 0.34) * Math.PI);
    const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, cw * 0.16, cw * 0.5, ch * 0.5, cw * 0.75);
    grad.addColorStop(0, "rgba(34, 197, 94, 0)");
    grad.addColorStop(1, `rgba(34, 197, 94, ${(ga * 0.28).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
  }
}

// ── V11.5：第一人稱旋轉更換濾毒罐動作（0~0.38 旋下舊罐拋棄 → 0.42~0.88 新罐旋入鎖緊 → 0.88~1.00 收手） ──
function drawFilterSwapAction(ctx, cw, ch, p, leftHand = false) {
  const sideSign = leftHand ? 1 : -1;
  const anchorX = cw * (0.5 + sideSign * 0.22);
  const anchorY = ch * 0.74;

  const isOldPhase = p < 0.42;
  let cx = anchorX;
  let cy = anchorY;
  let rot = 0;
  let alpha = 1;
  let bandCol = "#22c55e";
  let label = "FILTER OK";

  if (isOldPhase) {
    const t = clamp01(p / 0.42);
    const twist = t < 0.55 ? (t / 0.55) : 1;
    const drop = t >= 0.55 ? Math.pow((t - 0.55) / 0.45, 2) : 0;
    cx = anchorX + sideSign * drop * 44;
    cy = anchorY + drop * (ch * 0.34);
    rot = -sideSign * twist * 1.15;
    alpha = 1 - drop * 0.85;
    bandCol = "#ef4444";
    label = "DEPLETED";
  } else {
    const t = clamp01((p - 0.42) / 0.58);
    const rise = t < 0.36 ? (1 - Math.pow(1 - t / 0.36, 3)) : 1;
    const lockTwist = t >= 0.36 && t < 0.78 ? clamp01((t - 0.36) / 0.42) : (t >= 0.78 ? 1 : 0);
    const exit = t > 0.82 ? (t - 0.82) / 0.18 : 0;
    const snapJolt = (t >= 0.74 && t <= 0.84) ? Math.sin(t * 160) * 2.5 : 0;
    cx = anchorX + sideSign * ((1 - rise) * 40 + exit * 35) + snapJolt;
    cy = anchorY + (1 - rise) * (ch * 0.28) + exit * (ch * 0.26);
    rot = sideSign * ((1 - lockTwist) * -0.95);
    alpha = 1 - exit * 0.9;
    bandCol = lockTwist >= 0.9 ? "#2ef2b8" : "#4ade80";
    label = lockTwist >= 0.9 ? "SEALED" : "NEW FILTER";
  }

  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(cx, cy);
  ctx.rotate(rot);

  // 濾毒罐金屬圓筒主體（像素硬邊質感）
  ctx.fillStyle = "#1e293b";
  ctx.fillRect(-34, -26, 68, 54);
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-34, -26, 68, 54);

  // 頂部螺紋接頭
  ctx.fillStyle = "#475569";
  ctx.fillRect(-16, -38, 32, 12);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-14, -35, 28, 3);
  ctx.fillRect(-14, -30, 28, 3);

  // 罐身識別色帶與進氣網格
  ctx.fillStyle = bandCol;
  ctx.fillRect(-31, -14, 62, 10);
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(-24, 4, 48, 16);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "900 9px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.fillText(label, 0, 15);

  // 戰術手套握持側面
  ctx.fillStyle = "#334155";
  ctx.fillRect(sideSign < 0 ? -56 : 24, -12, 32, 46);
  ctx.fillStyle = "#475569";
  ctx.fillRect(sideSign < 0 ? -48 : 26, -6, 22, 30);
  ctx.restore();

  // 新濾毒罐鎖緊瞬間的清新氣密光暈
  if (!isOldPhase && p >= 0.78 && p <= 0.98) {
    const ga = Math.sin(((p - 0.78) / 0.20) * Math.PI);
    const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, cw * 0.16, cw * 0.5, ch * 0.5, cw * 0.74);
    grad.addColorStop(0, "rgba(46, 242, 184, 0)");
    grad.addColorStop(1, `rgba(46, 242, 184, ${(ga * 0.30).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
  }
}

// ── V11.5：防毒面具視野邊框與輕／重度感染區毒霧疊層（每眼視口皆可獨立呼叫，VR 雙眼同步） ──
export function drawGasMaskOverlay(ctx, cw, ch, opts = {}) {
  const {
    maskOn = false,
    severity = "none", // "none" | "light" | "heavy"
    filterPct = 100,
    now = 0,
  } = opts;
  if (!maskOn && severity === "none") return;

  ctx.save();

  // 1) 感染區毒霧氛圍（輕度：淡黃綠邊緣微霧；重度：濃黃綠深霧＋視野縮減）
  if (severity === "light" || severity === "heavy") {
    const isHeavy = severity === "heavy";
    const breathe = 0.5 + 0.5 * Math.sin(now * (isHeavy ? 0.0028 : 0.0018));
    const innerR = Math.min(cw, ch) * (isHeavy ? 0.16 : 0.26);
    const outerR = Math.max(cw, ch) * (isHeavy ? 0.68 : 0.78);
    const fogAlpha = isHeavy ? (0.34 + breathe * 0.10) : (0.17 + breathe * 0.06);

    const fogGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, innerR, cw * 0.5, ch * 0.5, outerR);
    fogGrad.addColorStop(0, isHeavy ? "rgba(101, 163, 13, 0.06)" : "rgba(132, 204, 22, 0.02)");
    fogGrad.addColorStop(0.62, isHeavy ? "rgba(77, 124, 15, 0.22)" : "rgba(101, 163, 13, 0.10)");
    fogGrad.addColorStop(1, `rgba(${isHeavy ? "54, 83, 20" : "77, 124, 15"}, ${fogAlpha.toFixed(3)})`);
    ctx.fillStyle = fogGrad;
    ctx.fillRect(0, 0, cw, ch);

    // 輕量飄浮毒霧孢子點（固定數學軌跡，零陣列配置、零 GC 負擔）
    const pCount = isHeavy ? 14 : 7;
    ctx.fillStyle = isHeavy ? "rgba(190, 242, 100, 0.34)" : "rgba(190, 242, 100, 0.22)";
    for (let i = 0; i < pCount; i++) {
      const t = now * 0.00028 + i * 1.73;
      const px = ((Math.sin(t * 1.3 + i * 2.1) * 0.48 + 0.5) * cw) | 0;
      const py = (((1 - ((t * 0.35 + i * 0.19) % 1)) * ch)) | 0;
      const sz = (i % 3 === 0) ? 4 : 2;
      ctx.fillRect(px, py, sz, sz);
    }

    // 濾毒歸零或未戴面具受毒害紅綠警告閃爍
    if (!maskOn || filterPct <= 0) {
      const warnPulse = 0.5 + 0.5 * Math.sin(now * 0.011);
      const dmgGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, Math.min(cw, ch) * 0.22, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.72);
      dmgGrad.addColorStop(0, "rgba(220, 38, 38, 0)");
      dmgGrad.addColorStop(1, `rgba(220, 38, 38, ${(0.18 + warnPulse * 0.24).toFixed(3)})`);
      ctx.fillStyle = dmgGrad;
      ctx.fillRect(0, 0, cw, ch);
    }
  }

  // 2) 防毒面具護目鏡橡膠邊框（僅覆蓋極外緣，絕不遮擋準心與 HUD 按鈕）
  if (maskOn) {
    const rimGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, Math.min(cw, ch) * 0.38, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.72);
    rimGrad.addColorStop(0, "rgba(2, 6, 23, 0)");
    rimGrad.addColorStop(0.76, "rgba(2, 6, 23, 0.22)");
    rimGrad.addColorStop(1, "rgba(2, 6, 23, 0.74)");
    ctx.fillStyle = rimGrad;
    ctx.fillRect(0, 0, cw, ch);

    // 四角像素橡膠壓邊＋底部口鼻罩拱形剪影
    const c = Math.max(18, Math.round(Math.min(cw, ch) * 0.055));
    ctx.fillStyle = "rgba(9, 13, 22, 0.78)";
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(c * 2.2, 0); ctx.lineTo(0, c * 1.5); ctx.closePath();
    ctx.moveTo(cw, 0); ctx.lineTo(cw - c * 2.2, 0); ctx.lineTo(cw, c * 1.5); ctx.closePath();
    ctx.moveTo(0, ch); ctx.lineTo(c * 2.4, ch); ctx.lineTo(0, ch - c * 1.8); ctx.closePath();
    ctx.moveTo(cw, ch); ctx.lineTo(cw - c * 2.4, ch); ctx.lineTo(cw, ch - c * 1.8); ctx.closePath();
    ctx.fill();

    // 輕微呼吸微霧（濾毒低於 25% 時呼吸節奏加快）
    const breathSpeed = filterPct <= 25 ? 0.0052 : 0.0024;
    const breathAmt = Math.max(0, Math.sin(now * breathSpeed)) * (filterPct <= 25 ? 0.14 : 0.07);
    if (breathAmt > 0.01) {
      const mistGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.96, 8, cw * 0.5, ch * 0.96, Math.min(cw, ch) * 0.36);
      mistGrad.addColorStop(0, `rgba(226, 232, 240, ${breathAmt.toFixed(3)})`);
      mistGrad.addColorStop(1, "rgba(226, 232, 240, 0)");
      ctx.fillStyle = mistGrad;
      ctx.fillRect(0, ch * 0.55, cw, ch * 0.45);
    }
  }

  ctx.restore();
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
  } else if (actionFx.type === "gasmask_on") {
    drawGasMaskAction(ctx, cw, ch, p, true);
  } else if (actionFx.type === "gasmask_off") {
    drawGasMaskAction(ctx, cw, ch, p, false);
  } else if (actionFx.type === "filter_swap") {
    drawFilterSwapAction(ctx, cw, ch, p, leftHand);
  } else {
    drawInjectAction(ctx, cw, ch, actionFx.type, p, leftHand);
  }
  return hideRatio;
}
