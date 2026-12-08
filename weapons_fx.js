// ==========================================================
// weapons_fx.js v8.6.3
// 第一人稱 FPS 透視像素武器（離屏快取 + 1px 像素描邊）
// + 縱深後座力 + 槍口星芒火光 + 實體拋殼
// ==========================================================

const W = 96;
const H = 80;

const WEAPON_SPECS = {
  pistol: {
    scale: 2.35,
    muzzle: { x: 26, y: 20 },
    eject: { x: 50, y: 34 },
    recoilX: 10,
    recoilY: 14,
    recoilScale: 0.085,
    recoilRot: 0.09,
    shellColor: "#facc15",
    shellSize: [6, 3],
  },
  smg: {
    scale: 2.55,
    muzzle: { x: 18, y: 17 },
    eject: { x: 52, y: 39 },
    recoilX: 8,
    recoilY: 11,
    recoilScale: 0.065,
    recoilRot: 0.06,
    shellColor: "#fde047",
    shellSize: [5, 3],
  },
  rifle: {
    scale: 2.75,
    muzzle: { x: 11, y: 12 },
    eject: { x: 55, y: 41 },
    recoilX: 11,
    recoilY: 14,
    recoilScale: 0.08,
    recoilRot: 0.075,
    shellColor: "#f59e0b",
    shellSize: [7, 3],
  },
  lmg: {
    scale: 2.85,
    muzzle: { x: 10, y: 14 },
    eject: { x: 58, y: 43 },
    recoilX: 12,
    recoilY: 13,
    recoilScale: 0.075,
    recoilRot: 0.065,
    shellColor: "#fbbf24",
    shellSize: [8, 3],
  },
  sniper: {
    scale: 2.85,
    muzzle: { x: 8, y: 10 },
    eject: { x: 60, y: 44 },
    recoilX: 18,
    recoilY: 22,
    recoilScale: 0.13,
    recoilRot: 0.12,
    shellColor: "#fb923c",
    shellSize: [9, 3.5],
  },
  rocket: {
    scale: 2.85,
    muzzle: { x: 12, y: 13 },
    eject: { x: 86, y: 70 },
    recoilX: 20,
    recoilY: 18,
    recoilScale: 0.12,
    recoilRot: 0.10,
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

// 將離屏畫布硬邊像素化，並在外圍自動加上 1px 深色像素描邊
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

  // 1px 深色描邊 (#0b1120)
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
  // 右手戰術手套（握把處）
  quad(g, [x, y], [x + 20, y + 6], [x + 28, y + 24], [x + 4, y + 24], "#1e293b");
  quad(g, [x + 2, y + 3], [x + 18, y + 8], [x + 22, y + 18], [x + 6, y + 16], "#334155");
  // 指節護墊
  quad(g, [x + 4, y + 5], [x + 12, y + 7], [x + 11, y + 11], [x + 3, y + 9], "#475569");
}

function drawGloveLeft(g, x = 34, y = 44) {
  // 左手托槍戰術手套
  quad(g, [x - 8, y + 8], [x + 10, y], [x + 16, y + 10], [x - 2, y + 22], "#1e293b");
  quad(g, [x - 4, y + 7], [x + 8, y + 2], [x + 12, y + 9], [x, y + 16], "#334155");
}

function renderWeaponModel(g, id) {
  if (id === "pistol") {
    // 握把與雙手
    quad(g, [56, 46], [70, 50], [78, 78], [58, 78], "#1e293b");
    drawGloveLeft(g, 52, 54);
    drawGloveRight(g, 62, 54);
    // 槍身下框架（側面）
    quad(g, [30, 27], [60, 44], [58, 52], [28, 32], "#334155");
    // 滑套頂面（亮銀灰透視收束）
    quad(g, [28, 19], [36, 18], [68, 39], [56, 44], "#94a3b8");
    // 滑套左側（中灰）
    quad(g, [28, 19], [56, 44], [56, 50], [28, 26], "#475569");
    // 滑套後端（朝向鏡頭）
    quad(g, [56, 44], [68, 39], [68, 49], [56, 52], "#1e293b");
    // 照門三點夜光綠點
    g.fillStyle = "#2ef2b8";
    g.fillRect(58, 40, 2, 2);
    g.fillRect(64, 38, 2, 2);
    g.fillRect(32, 18, 2, 2);
    // 拋殼口暗槽
    quad(g, [44, 29], [51, 33], [48, 36], [42, 32], "#0f172a");
    return;
  }

  if (id === "smg") {
    // 垂直彈匣（往下微斜）
    quad(g, [40, 44], [48, 46], [44, 68], [36, 66], "#1e293b");
    drawGloveLeft(g, 34, 42);
    // 消音短槍管
    quad(g, [18, 15], [22, 14], [38, 25], [34, 28], "#334155");
    quad(g, [18, 15], [34, 28], [32, 32], [17, 19], "#1e293b");
    // 緊湊上機匣（頂面＋側面）
    quad(g, [32, 24], [42, 22], [80, 48], [66, 54], "#64748b");
    quad(g, [32, 24], [66, 54], [64, 64], [31, 34], "#334155");
    // 機匣後端（靠近鏡頭）
    quad(g, [66, 54], [80, 48], [84, 66], [66, 70], "#1e293b");
    // 頂部微型紅點鏡
    quad(g, [52, 32], [62, 30], [68, 36], [56, 39], "#1e293b");
    g.fillStyle = "#38bdf8";
    g.fillRect(58, 34, 3, 2);
    // 拋殼口
    quad(g, [48, 34], [55, 38], [52, 41], [46, 37], "#0f172a");
    drawGloveRight(g, 68, 56);
    return;
  }

  if (id === "rifle") {
    // 彎曲彈匣
    quad(g, [46, 50], [54, 52], [47, 74], [39, 71], "#1e293b");
    drawGloveLeft(g, 30, 36);
    // 槍管＋防火帽
    quad(g, [10, 11], [14, 10], [28, 20], [24, 22], "#475569");
    quad(g, [10, 11], [24, 22], [23, 25], [9, 14], "#1e293b");
    // 戰術魚骨護木（頂面＋側面）
    quad(g, [22, 19], [30, 17], [52, 33], [42, 37], "#64748b");
    quad(g, [22, 19], [42, 37], [40, 45], [21, 26], "#334155");
    // 上下機匣＋槍托延伸至右下角
    quad(g, [42, 33], [54, 30], [92, 58], [74, 65], "#475569");
    quad(g, [42, 33], [74, 65], [72, 76], [40, 46], "#1e293b");
    quad(g, [74, 65], [92, 58], [94, 78], [74, 78], "#0f172a");
    // 導軌反光刻痕
    g.fillStyle = "#94a3b8";
    for (let i = 0; i < 6; i++) {
      g.fillRect(28 + i * 5, 21 + i * 3.5, 3, 1.5);
    }
    // 全息紅點瞄具（EOTech 風格，從後方看）
    quad(g, [52, 28], [66, 25], [72, 36], [56, 40], "#1e293b");
    quad(g, [55, 30], [64, 28], [67, 35], [58, 37], "#0f172a");
    g.fillStyle = "#2ef2b8";
    g.fillRect(60, 32, 2, 2);
    // 拋殼口
    quad(g, [52, 39], [60, 44], [57, 47], [50, 42], "#0f172a");
    drawGloveRight(g, 70, 58);
    return;
  }

  if (id === "lmg") {
    // 左側大型軍綠彈箱
    quad(g, [34, 42], [54, 52], [50, 74], [30, 62], "#3f6212");
    quad(g, [34, 42], [44, 39], [60, 48], [54, 52], "#65a30d");
    // 黃銅彈鏈進入機匣
    g.fillStyle = "#facc15";
    for (let i = 0; i < 5; i++) {
      g.fillRect(42 + i * 3, 41 + i * 1.5, 2, 4);
    }
    drawGloveLeft(g, 26, 36);
    // 重型散熱槍管
    quad(g, [9, 13], [14, 11], [34, 24], [28, 28], "#64748b");
    quad(g, [9, 13], [28, 28], [26, 33], [8, 17], "#1e293b");
    // 粗壯方正機匣
    quad(g, [28, 23], [44, 19], [92, 54], [72, 62], "#64748b");
    quad(g, [28, 23], [72, 62], [70, 76], [28, 36], "#334155");
    quad(g, [72, 62], [92, 54], [94, 78], [72, 78], "#1e293b");
    // 機匣頂部散熱孔與導軌
    g.fillStyle = "#94a3b8";
    for (let i = 0; i < 5; i++) {
      g.fillRect(36 + i * 7, 25 + i * 4.5, 4, 2);
    }
    // 機械準星／重型照門
    quad(g, [60, 34], [74, 30], [78, 39], [64, 43], "#1e293b");
    g.fillStyle = "#facc15";
    g.fillRect(68, 34, 2, 2);
    drawGloveRight(g, 72, 58);
    return;
  }

  if (id === "sniper") {
    drawGloveLeft(g, 30, 38);
    // 超長精密槍管＋制退器
    quad(g, [6, 9], [10, 8], [38, 28], [34, 31], "#475569");
    quad(g, [6, 9], [34, 31], [32, 34], [5, 12], "#1e293b");
    // 戰術沙漠棕槍身與托腮板
    quad(g, [34, 28], [46, 25], [92, 60], [76, 68], "#92400e");
    quad(g, [34, 28], [76, 68], [74, 78], [33, 39], "#78350f");
    quad(g, [76, 68], [92, 60], [94, 78], [76, 78], "#451a03");
    // 拉機柄（向右伸出）
    quad(g, [66, 46], [76, 44], [78, 48], [68, 50], "#cbd5e1");
    // 大型狙擊倍鏡（從後方看圓形目鏡）
    quad(g, [30, 12], [40, 10], [70, 31], [58, 36], "#334155");
    quad(g, [30, 12], [58, 36], [56, 42], [29, 17], "#1e293b");
    // 倍鏡目鏡深藍玻璃
    quad(g, [58, 31], [70, 28], [72, 38], [60, 41], "#0f172a");
    quad(g, [61, 32], [68, 30], [69, 36], [62, 38], "#38bdf8");
    drawGloveRight(g, 72, 60);
    return;
  }

  // rocket（肩扛式軍綠火箭筒）
  // 圓筒前端紅彈頭
  quad(g, [9, 11], [15, 9], [20, 15], [13, 18], "#dc2626");
  g.fillStyle = "#facc15";
  g.fillRect(14, 13, 4, 2);
  // 粗壯火箭筒身（頂面亮綠＋側面深綠）
  quad(g, [14, 16], [28, 11], [94, 56], [74, 68], "#65a30d");
  quad(g, [14, 16], [74, 68], [68, 78], [11, 26], "#3f6212");
  quad(g, [74, 68], [94, 56], [94, 78], [70, 78], "#1e293b");
  // 前端黑護圈
  quad(g, [14, 16], [28, 11], [31, 14], [17, 20], "#1e293b");
  // 左側光學測距瞄具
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

function spawnShell(weaponId) {
  const spec = WEAPON_SPECS[weaponId];
  const origin = fxState.lastEjectWorld;
  if (!spec || !origin) return;

  if (!spec.shellColor) {
    // 火箭尾焰白煙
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
    vx: 130 + Math.random() * 110,
    vy: -(170 + Math.random() * 100),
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
    const responsive = Math.min(1.18, Math.max(0.82, cw / 390));
    const r = fxState.recoil;
    // FPS 縱深踢回：開火瞬間微幅放大模擬槍托踢向鏡頭
    const scale = spec.scale * responsive * (1 + r * spec.recoilScale);
    const drawW = W * scale;
    const drawH = H * scale;

    // 呼吸微晃
    const tSec = now * 0.0022;
    const swayX = Math.cos(tSec) * 3.0;
    const swayY = Math.sin(tSec * 2) * 3.2;

    // 換彈下沉與側傾
    let reloadDipY = 0;
    let reloadTilt = 0;
    if (reloadingUntil > now && reloadMs > 0) {
      const prog = 1 - Math.max(0, reloadingUntil - now) / reloadMs;
      const wave = Math.sin(Math.min(1, Math.max(0, prog)) * Math.PI);
      reloadDipY = wave * 76;
      reloadTilt = -wave * 0.28;
    }

    // 錨定在右下角（武器條上方），槍口自然指向中央準心
    const anchorX = cw * (riotActive ? 1.03 : 0.98) + swayX + r * spec.recoilX;
    const anchorY = ch * (riotActive ? 0.78 : 0.81) + swayY + r * spec.recoilY + reloadDipY;
    const angle = r * spec.recoilRot + reloadTilt;

    // 拋殼口世界座標
    const ejLocalX = (spec.eject.x - W) * scale;
    const ejLocalY = (spec.eject.y - H) * scale;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    fxState.lastEjectWorld = {
      x: anchorX + ejLocalX * cos - ejLocalY * sin,
      y: anchorY + ejLocalX * sin + ejLocalY * cos,
    };

    ctx.save();
    ctx.translate(anchorX, anchorY);
    ctx.rotate(angle);
    ctx.imageSmoothingEnabled = false;

    if (performance.now() < fxState.flashUntil) {
      const mzX = (spec.muzzle.x - W) * scale;
      const mzY = (spec.muzzle.y - H) * scale;
      drawMuzzleFlash(ctx, mzX, mzY, fxState.soundStyle, fxState.flashSeed);
    }

    ctx.shadowColor = "rgba(0, 0, 0, 0.52)";
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(canvas, -drawW, -drawH, drawW, drawH);
    ctx.restore();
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
