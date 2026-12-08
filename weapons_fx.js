// ==========================================================
// weapons_fx.js v8.6.4
// 第一人稱 FPS 直線透視像素武器（握把錨定射擊鍵下方、槍身直指準心）
// + 縱深後座力 + 槍口火光 + 實體拋殼 + 槍口座標輸出
// ==========================================================

const W = 96;
const H = 80;

const WEAPON_SPECS = {
  pistol: {
    scale: 2.85,
    muzzle: { x: 28, y: 22 },
    grip: { x: 68, y: 68 },
    eject: { x: 47, y: 32 },
    recoilX: 8,
    recoilY: 12,
    recoilScale: 0.08,
    recoilRot: 0.09,
    shellColor: "#facc15",
    shellSize: [6, 3],
  },
  smg: {
    scale: 3.15,
    muzzle: { x: 18, y: 17 },
    grip: { x: 76, y: 66 },
    eject: { x: 51, y: 37 },
    recoilX: 7,
    recoilY: 10,
    recoilScale: 0.065,
    recoilRot: 0.06,
    shellColor: "#fde047",
    shellSize: [5, 3],
  },
  rifle: {
    scale: 3.3,
    muzzle: { x: 10, y: 12 },
    grip: { x: 84, y: 70 },
    eject: { x: 55, y: 42 },
    recoilX: 9,
    recoilY: 13,
    recoilScale: 0.075,
    recoilRot: 0.075,
    shellColor: "#f59e0b",
    shellSize: [7, 3],
  },
  lmg: {
    scale: 3.35,
    muzzle: { x: 9, y: 14 },
    grip: { x: 84, y: 70 },
    eject: { x: 58, y: 43 },
    recoilX: 10,
    recoilY: 12,
    recoilScale: 0.07,
    recoilRot: 0.065,
    shellColor: "#fbbf24",
    shellSize: [8, 3],
  },
  sniper: {
    scale: 3.45,
    muzzle: { x: 6, y: 10 },
    grip: { x: 85, y: 71 },
    eject: { x: 60, y: 44 },
    recoilX: 14,
    recoilY: 18,
    recoilScale: 0.12,
    recoilRot: 0.11,
    shellColor: "#fb923c",
    shellSize: [9, 3.5],
  },
  rocket: {
    scale: 3.3,
    muzzle: { x: 11, y: 13 },
    grip: { x: 84, y: 70 },
    eject: { x: 92, y: 74 },
    recoilX: 16,
    recoilY: 16,
    recoilScale: 0.11,
    recoilRot: 0.09,
    shellColor: null,
  },
};

const spriteCache = new Map();
const MAX_SHELLS = 24;
const MAX_SMOKE = 16;

const fxState = {
  recoil: 0,
  flashUntil: 0,
  flashSeed: 0,
  soundStyle: "tactical",
  lastWeaponId: "rifle",
  shells: [],
  puffs: [],
  lastEjectWorld: null,
  lastMuzzleWorld: null,
};

function quad(g, p1, p2, p3, p4, color) {
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(p1[0], p1[1]);
  g.lineTo(p2[0], p2[1]);
  g.lineTo(p3[0], p3[1]);
  g.lineTo(p4[0], p4[1]);
  g.closePath();
  g.fill();
}

function pixelizeAndOutline(c) {
  const g = c.getContext("2d");
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  const solid = new Uint8Array(W * H);

  for (let i = 0; i < W * H; i++) {
    const a = d[i * 4 + 3];
    if (a >= 110) {
      d[i * 4 + 3] = 255;
      solid[i] = 1;
    } else {
      d[i * 4 + 3] = 0;
    }
  }

  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const idx = y * W + x;
      if (solid[idx]) continue;
      if (solid[idx - 1] || solid[idx + 1] || solid[idx - W] || solid[idx + W]) {
        const p = idx * 4;
        d[p] = 11;
        d[p + 1] = 17;
        d[p + 2] = 32;
        d[p + 3] = 255;
      }
    }
  }
  g.putImageData(img, 0, 0);
}

function drawGloveRight(g, x = 66, y = 56) {
  quad(g, [x, y], [x + 20, y + 6], [x + 28, y + 24], [x + 4, y + 24], "#1e293b");
  quad(g, [x + 2, y + 3], [x + 18, y + 8], [x + 22, y + 18], [x + 6, y + 16], "#334155");
  quad(g, [x + 4, y + 5], [x + 12, y + 7], [x + 11, y + 11], [x + 3, y + 9], "#475569");
}

function drawGloveLeft(g, x = 34, y = 44) {
  quad(g, [x - 8, y + 8], [x + 10, y], [x + 16, y + 10], [x - 2, y + 22], "#1e293b");
  quad(g, [x - 4, y + 7], [x + 8, y + 2], [x + 12, y + 9], [x, y + 16], "#334155");
}

function renderWeaponModel(g, id) {
  if (id === "pistol") {
    quad(g, [56, 46], [70, 50], [78, 78], [58, 78], "#1e293b");
    drawGloveLeft(g, 52, 54);
    drawGloveRight(g, 62, 54);
    quad(g, [30, 27], [60, 44], [58, 52], [28, 32], "#334155");
    quad(g, [28, 19], [36, 18], [68, 39], [56, 44], "#94a3b8");
    quad(g, [28, 19], [56, 44], [56, 50], [28, 26], "#475569");
    quad(g, [56, 44], [68, 39], [68, 49], [56, 52], "#1e293b");
    g.fillStyle = "#2ef2b8";
    g.fillRect(58, 40, 2, 2);
    g.fillRect(64, 38, 2, 2);
    g.fillRect(32, 18, 2, 2);
    quad(g, [44, 29], [51, 33], [48, 36], [42, 32], "#0f172a");
    return;
  }

  if (id === "smg") {
    quad(g, [40, 44], [48, 46], [44, 68], [36, 66], "#1e293b");
    drawGloveLeft(g, 34, 42);
    quad(g, [18, 15], [22, 14], [38, 25], [34, 28], "#334155");
    quad(g, [18, 15], [34, 28], [32, 32], [17, 19], "#1e293b");
    quad(g, [32, 24], [42, 22], [80, 48], [66, 54], "#64748b");
    quad(g, [32, 24], [66, 54], [64, 64], [31, 34], "#334155");
    quad(g, [66, 54], [80, 48], [84, 66], [66, 70], "#1e293b");
    quad(g, [52, 32], [62, 30], [68, 36], [56, 39], "#1e293b");
    g.fillStyle = "#38bdf8";
    g.fillRect(58, 34, 3, 2);
    quad(g, [48, 34], [55, 38], [52, 41], [46, 37], "#0f172a");
    drawGloveRight(g, 68, 56);
    return;
  }

  if (id === "rifle") {
    quad(g, [46, 50], [54, 52], [47, 74], [39, 71], "#1e293b");
    drawGloveLeft(g, 30, 36);
    quad(g, [10, 11], [14, 10], [28, 20], [24, 22], "#475569");
    quad(g, [10, 11], [24, 22], [23, 25], [9, 14], "#1e293b");
    quad(g, [22, 19], [30, 17], [52, 33], [42, 37], "#64748b");
    quad(g, [22, 19], [42, 37], [40, 45], [21, 26], "#334155");
    quad(g, [42, 33], [54, 30], [92, 58], [74, 65], "#475569");
    quad(g, [42, 33], [74, 65], [72, 76], [40, 46], "#1e293b");
    quad(g, [74, 65], [92, 58], [94, 78], [74, 78], "#0f172a");
    g.fillStyle = "#94a3b8";
    for (let i = 0; i < 6; i++) {
      g.fillRect(28 + i * 5, 21 + i * 3.5, 3, 1.5);
    }
    quad(g, [52, 28], [66, 25], [72, 36], [56, 40], "#1e293b");
    quad(g, [55, 30], [64, 28], [67, 35], [58, 37], "#0f172a");
    g.fillStyle = "#2ef2b8";
    g.fillRect(60, 32, 2, 2);
    quad(g, [52, 39], [60, 44], [57, 47], [50, 42], "#0f172a");
    drawGloveRight(g, 70, 58);
    return;
  }

  if (id === "lmg") {
    quad(g, [34, 42], [54, 52], [50, 74], [30, 62], "#3f6212");
    quad(g, [34, 42], [44, 39], [60, 48], [54, 52], "#65a30d");
    g.fillStyle = "#facc15";
    for (let i = 0; i < 5; i++) {
      g.fillRect(42 + i * 3, 41 + i * 1.5, 2, 4);
    }
    drawGloveLeft(g, 26, 36);
    quad(g, [9, 13], [14, 11], [34, 24], [28, 28], "#64748b");
    quad(g, [9, 13], [28, 28], [26, 33], [8, 17], "#1e293b");
    quad(g, [28, 23], [44, 19], [92, 54], [72, 62], "#64748b");
    quad(g, [28, 23], [72, 62], [70, 76], [28, 36], "#334155");
    quad(g, [72, 62], [92, 54], [94, 78], [72, 78], "#1e293b");
    g.fillStyle = "#94a3b8";
    for (let i = 0; i < 5; i++) {
      g.fillRect(36 + i * 7, 25 + i * 4.5, 4, 2);
    }
    quad(g, [60, 34], [74, 30], [78, 39], [64, 43], "#1e293b");
    g.fillStyle = "#facc15";
    g.fillRect(68, 34, 2, 2);
    drawGloveRight(g, 72, 58);
    return;
  }

  if (id === "sniper") {
    drawGloveLeft(g, 30, 38);
    quad(g, [6, 9], [10, 8], [38, 28], [34, 31], "#475569");
    quad(g, [6, 9], [34, 31], [32, 34], [5, 12], "#1e293b");
    quad(g, [34, 28], [46, 25], [92, 60], [76, 68], "#92400e");
    quad(g, [34, 28], [76, 68], [74, 78], [33, 39], "#78350f");
    quad(g, [76, 68], [92, 60], [94, 78], [76, 78], "#451a03");
    quad(g, [66, 46], [76, 44], [78, 48], [68, 50], "#cbd5e1");
    quad(g, [30, 12], [40, 10], [70, 31], [58, 36], "#334155");
    quad(g, [30, 12], [58, 36], [56, 42], [29, 17], "#1e293b");
    quad(g, [58, 31], [70, 28], [72, 38], [60, 41], "#0f172a");
    quad(g, [61, 32], [68, 30], [69, 36], [62, 38], "#38bdf8");
    drawGloveRight(g, 72, 60);
    return;
  }

  // rocket
  quad(g, [9, 11], [15, 9], [20, 15], [13, 18], "#dc2626");
  g.fillStyle = "#facc15";
  g.fillRect(14, 13, 4, 2);
  quad(g, [14, 16], [28, 11], [94, 56], [74, 68], "#65a30d");
  quad(g, [14, 16], [74, 68], [68, 78], [11, 26], "#3f6212");
  quad(g, [74, 68], [94, 56], [94, 78], [70, 78], "#1e293b");
  quad(g, [14, 16], [28, 11], [31, 14], [17, 20], "#1e293b");
  quad(g, [28, 36], [42, 34], [46, 48], [32, 50], "#1e293b");
  g.fillStyle = "#38bdf8";
  g.fillRect(34, 39, 5, 4);
  drawGloveLeft(g, 38, 52);
  drawGloveRight(g, 70, 62);
}

function getWeaponCanvas(weaponId) {
  const id = WEAPON_SPECS[weaponId] ? weaponId : "rifle";
  if (spriteCache.has(id)) return spriteCache.get(id);

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  renderWeaponModel(g, id);
  pixelizeAndOutline(c);

  const cached = { canvas: c, spec: WEAPON_SPECS[id] };
  spriteCache.set(id, cached);
  return cached;
}

// 計算握把錨點與槍身旋轉角，確保從「射擊鍵下方握把」到「中央準心」呈絕對一直線
function computeWeaponTransform(cw, ch, spec, riotActive, recoil = 0, swayX = 0, swayY = 0, reloadDipY = 0, reloadTilt = 0) {
  const responsive = Math.min(1.18, Math.max(0.84, cw / 390));
  const scale = spec.scale * responsive * (1 + recoil * spec.recoilScale);

  // 握把基準點置於右下角 FIRE 射擊鍵下方
  const baseX = cw * (riotActive ? 0.96 : 0.91);
  const baseY = ch * (riotActive ? 0.94 : 0.96);

  // 讓槍身中軸（grip -> muzzle）精準對齊「base -> 螢幕中央準心 (cw/2, ch/2)」直線
  const targetAngle = Math.atan2(baseY - ch * 0.5, baseX - cw * 0.5);
  const spriteAngle = Math.atan2(spec.grip.y - spec.muzzle.y, spec.grip.x - spec.muzzle.x);
  const angle = (targetAngle - spriteAngle) + recoil * spec.recoilRot + reloadTilt;

  const anchorX = baseX + swayX + recoil * spec.recoilX;
  const anchorY = baseY + swayY + recoil * spec.recoilY + reloadDipY;

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const mzLocalX = (spec.muzzle.x - spec.grip.x) * scale;
  const mzLocalY = (spec.muzzle.y - spec.grip.y) * scale;
  const muzzle = {
    x: anchorX + mzLocalX * cos - mzLocalY * sin,
    y: anchorY + mzLocalX * sin + mzLocalY * cos,
  };

  const ejLocalX = (spec.eject.x - spec.grip.x) * scale;
  const ejLocalY = (spec.eject.y - spec.grip.y) * scale;
  const eject = {
    x: anchorX + ejLocalX * cos - ejLocalY * sin,
    y: anchorY + ejLocalX * sin + ejLocalY * cos,
  };

  return { scale, anchorX, anchorY, angle, muzzle, eject };
}

export function getWeaponMuzzlePos(cw, ch, weaponId = "rifle", zoom = 1, riotActive = false) {
  if (zoom > 1) return { x: cw / 2, y: ch * 0.82 };
  if (fxState.lastMuzzleWorld && fxState.lastWeaponId === weaponId) {
    return fxState.lastMuzzleWorld;
  }
  const spec = WEAPON_SPECS[weaponId] || WEAPON_SPECS.rifle;
  return computeWeaponTransform(cw, ch, spec, riotActive, fxState.recoil).muzzle;
}

function spawnShell(weaponId) {
  const spec = WEAPON_SPECS[weaponId];
  const origin = fxState.lastEjectWorld;
  if (!spec || !origin) return;

  if (!spec.shellColor) {
    for (let i = 0; i < 7; i++) {
      if (fxState.puffs.length >= MAX_SMOKE) fxState.puffs.shift();
      fxState.puffs.push({
        x: origin.x + (Math.random() - 0.5) * 14,
        y: origin.y + (Math.random() - 0.5) * 14,
        vx: 40 + Math.random() * 80,
        vy: 20 + Math.random() * 70,
        r: 8 + Math.random() * 10,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.25,
      });
    }
    return;
  }

  if (fxState.shells.length >= MAX_SHELLS) fxState.shells.shift();
  const [sw, sh] = spec.shellSize || [6, 3];
  fxState.shells.push({
    x: origin.x,
    y: origin.y,
    vx: 115 + Math.random() * 105,
    vy: -(165 + Math.random() * 95),
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 12),
    w: sw,
    h: sh,
    color: spec.shellColor,
    life: 0,
    maxLife: 0.72,
  });
}

export function triggerWeaponFireFx(weaponId, soundStyle = "tactical") {
  fxState.lastWeaponId = weaponId;
  fxState.soundStyle = soundStyle;
  fxState.recoil = 1;
  fxState.flashSeed = Math.random();
  fxState.flashUntil = performance.now() + (soundStyle === "suppressed" ? 36 : 62);
  spawnShell(weaponId);
}

function drawMuzzleFlash(ctx, x, y, style, seed) {
  const isSup = style === "suppressed";
  const isHeavy = style === "heavy";
  const sc = isSup ? 0.45 : (isHeavy ? 1.35 : 1.0);
  const rOut = (18 + seed * 8) * sc;
  const rIn = (9 + seed * 4) * sc;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(seed * Math.PI);
  ctx.fillStyle = isSup ? "rgba(148, 163, 184, 0.68)" : "rgba(251, 146, 60, 0.9)";
  ctx.fillRect(-rOut, -rIn * 0.45, rOut * 2, rIn * 0.9);
  ctx.fillRect(-rIn * 0.45, -rOut, rIn * 0.9, rOut * 2);
  ctx.fillStyle = isSup ? "rgba(226, 232, 240, 0.85)" : "#fef08a";
  ctx.fillRect(-rIn * 0.75, -rIn * 0.75, rIn * 1.5, rIn * 1.5);
  ctx.restore();
}

export function stepAndDrawWeaponFx({
  ctx, cw, ch, dt, now, weaponId, zoom = 1,
  reloadingUntil = 0, reloadMs = 1500, riotActive = false, hidden = false,
}) {
  fxState.lastWeaponId = weaponId;

  for (let i = fxState.shells.length - 1; i >= 0; i--) {
    const s = fxState.shells[i];
    s.life += dt;
    if (s.life >= s.maxLife) { fxState.shells.splice(i, 1); continue; }
    s.vy += 820 * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.vrot * dt;
  }
  for (let i = fxState.puffs.length - 1; i >= 0; i--) {
    const p = fxState.puffs[i];
    p.life += dt;
    if (p.life >= p.maxLife) { fxState.puffs.splice(i, 1); continue; }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.r += 28 * dt;
  }

  fxState.recoil = Math.max(0, fxState.recoil - dt * 9.2);

  const drawGun = !hidden && zoom <= 1;

  if (drawGun) {
    const { canvas, spec } = getWeaponCanvas(weaponId);

    const tSec = now * 0.0022;
    const swayX = Math.cos(tSec) * 2.5;
    const swayY = Math.sin(tSec * 2) * 2.8;

    let reloadDipY = 0;
    let reloadTilt = 0;
    if (reloadingUntil > now && reloadMs > 0) {
      const prog = 1 - Math.max(0, reloadingUntil - now) / reloadMs;
      const wave = Math.sin(Math.min(1, Math.max(0, prog)) * Math.PI);
      reloadDipY = wave * 76;
      reloadTilt = -wave * 0.25;
    }

    const tf = computeWeaponTransform(
      cw, ch, spec, riotActive, fxState.recoil, swayX, swayY, reloadDipY, reloadTilt
    );
    fxState.lastMuzzleWorld = tf.muzzle;
    fxState.lastEjectWorld = tf.eject;

    ctx.save();
    ctx.translate(tf.anchorX, tf.anchorY);
    ctx.rotate(tf.angle);
    ctx.imageSmoothingEnabled = false;

    if (performance.now() < fxState.flashUntil) {
      const mzLocalX = (spec.muzzle.x - spec.grip.x) * tf.scale;
      const mzLocalY = (spec.muzzle.y - spec.grip.y) * tf.scale;
      drawMuzzleFlash(ctx, mzLocalX, mzLocalY, fxState.soundStyle, fxState.flashSeed);
    }

    ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(
      canvas,
      -spec.grip.x * tf.scale,
      -spec.grip.y * tf.scale,
      W * tf.scale,
      H * tf.scale
    );
    ctx.restore();
  } else {
    fxState.lastMuzzleWorld = null;
  }

  fxState.shells.forEach((s) => {
    const alpha = Math.max(0, 1 - s.life / s.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(-s.w / 2 - 1, -s.h / 2 - 1, s.w + 2, s.h + 2);
    ctx.fillStyle = s.color;
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.restore();
  });

  fxState.puffs.forEach((p) => {
    const alpha = Math.max(0, (1 - p.life / p.maxLife) * 0.55);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r);
    ctx.restore();
  });
}
