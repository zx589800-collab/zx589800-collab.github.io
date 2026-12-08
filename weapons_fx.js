// ==========================================================
// weapons_fx.js v8.6.2
// 純程式像素武器離屏快取 + 射擊後座力 + 槍口火光 + 拋殼粒子
// ==========================================================

const PALETTE = {
  ".": null,
  "k": "#0f172a", // 深黑描邊
  "d": "#1e293b", // 深鐵灰
  "m": "#475569", // 槍身灰
  "l": "#94a3b8", // 金屬亮邊
  "s": "#cbd5e1", // 高光銀
  "g": "#334155", // 握把暗灰
  "w": "#78350f", // 木托/戰術棕
  "t": "#92400e", // 棕亮面
  "o": "#3f6212", // 軍綠（火箭筒）
  "p": "#65a30d", // 軍綠亮面
  "r": "#dc2626", // 紅點/彈頭紅
  "y": "#facc15", // 黃銅/警示線
  "b": "#38bdf8", // 瞄具藍光
};

// 所有武器預設「槍口朝左、握把朝右」，繪製時再微傾指向準心
const WEAPON_SPRITES = {
  pistol: {
    scale: 6.2,
    muzzle: { x: 1, y: 4 },
    eject: { x: 9, y: 3 },
    recoilX: 14,
    recoilY: 8,
    recoilRot: 0.14,
    shellColor: "#facc15",
    shellSize: [6, 3],
    grid: [
      "....kkkkkkkkkk....",
      "...kssssssssssk...",
      "..kmmmmmmmmmmmmk..",
      ".kdddddmmddddmmk..",
      ".kddddddddddddmk..",
      "..kkkkkkkkkggmmk..",
      "........k..kgggk..",
      "........kkkkgggk..",
      "...........kggdk..",
      "..........kggdk...",
      "..........kggdk...",
      "..........kkkk....",
    ],
  },

  smg: {
    scale: 5.4,
    muzzle: { x: 0, y: 5 },
    eject: { x: 11, y: 4 },
    recoilX: 11,
    recoilY: 6,
    recoilRot: 0.09,
    shellColor: "#fde047",
    shellSize: [5, 3],
    grid: [
      "........kk........",
      "......kkkkkk......",
      "....kkllllllkkkk..",
      ".kkkmmmmmmmmmmmmk.",
      "kdddmmmmddmmmmmmkk",
      "kdddmmmmmmmmmmmmkk",
      ".kkkdddmmmmdddddmk",
      ".....kdk..kggk.kdk",
      ".....kdk..kggk.kk.",
      ".....kdk..kggk....",
      "....kdk...kggk....",
      "....kk....kkkk....",
    ],
  },

  rifle: {
    scale: 5.0,
    muzzle: { x: 0, y: 5 },
    eject: { x: 14, y: 4 },
    recoilX: 15,
    recoilY: 8,
    recoilRot: 0.11,
    shellColor: "#f59e0b",
    shellSize: [7, 3],
    grid: [
      "...........kkk............",
      "..........kbbbk...........",
      "........kkkkkkkk..........",
      ".....kkkllllllllkkkkkkk...",
      "kkkkkmmmmmmmmmmmmmmmmmmkk.",
      "kddddmmmmmmddmmmmmmmmddddk",
      "kkkkkdddmmmmmmmmddddddmmmk",
      ".......kkkk.kmmk.kggk.kkdk",
      "............kmmk.kggk..kkk",
      "...........kmmk..kggk.....",
      "...........kmmk..kkkk.....",
      "..........kkkk............",
    ],
  },

  lmg: {
    scale: 4.8,
    muzzle: { x: 0, y: 6 },
    eject: { x: 15, y: 5 },
    recoilX: 16,
    recoilY: 7,
    recoilRot: 0.10,
    shellColor: "#fbbf24",
    shellSize: [8, 3],
    grid: [
      "...........kkkkk..........",
      "..........k....k..........",
      ".......kkkkkkkkkkk........",
      "....kkklllllllllllkkkkk...",
      "kkkkmmmmmmmmmmmmmmmmmmmkk.",
      "kdddlmlmlmlmmddmmmmmmddddk",
      "kkkkddddmmmmmmmmddddddmmmk",
      "....kdk..kyyymmk.kggk.kkdk",
      "....kk...kmmmmmk.kggk..kkk",
      ".........kmmmmmk.kggk.....",
      ".........kdddddk.kkkk.....",
      ".........kkkkkkk..........",
    ],
  },

  sniper: {
    scale: 4.6,
    muzzle: { x: 0, y: 6 },
    eject: { x: 17, y: 5 },
    recoilX: 26,
    recoilY: 12,
    recoilRot: 0.18,
    shellColor: "#fb923c",
    shellSize: [9, 3.5],
    grid: [
      "...........kkkkkkkkkk........",
      "..........kbbddddddbbk.......",
      "...........kkkkkkkkkk........",
      ".............k....k..........",
      ".........kkkkllllllkkkk......",
      "kkkkkkkkkmmmmmmmmmmmmmmkkkk..",
      "kddddddddmmmmmmddmmwwwwwwwwk.",
      "kkkkkkkkkddddmmmmmwwttttttwwk",
      ".............kkk.kggk.kwwwwk.",
      "................kggk...kkkk..",
      "................kkkk.........",
    ],
  },

  rocket: {
    scale: 4.8,
    muzzle: { x: 1, y: 5 },
    eject: { x: 24, y: 5 },
    recoilX: 28,
    recoilY: 10,
    recoilRot: 0.16,
    shellColor: null, // 火箭改噴尾焰煙霧
    grid: [
      ".......kkk................",
      "......kbbbk...............",
      ".kkkk.kkkkk........kkkk...",
      "krrrkkoooooooooooookdddk..",
      "krrryypppppppppppppkddddk.",
      "krrryyoooooooooooookddddk.",
      "krrrkkoooooooooooookdddk..",
      ".kkkk.kkkkkdddkkkkk.kkkk..",
      "..........kgggk...........",
      "..........kgggk...........",
      "..........kkkkk...........",
    ],
  },
};

const spriteCache = new Map();
const MAX_SHELLS = 24;
const MAX_SMOKE = 16;

const fxState = {
  recoil: 0,         // 0 ~ 1
  flashUntil: 0,     // 槍口火光結束時間
  flashSeed: 0,      // 隨機火光形狀
  soundStyle: "tactical",
  lastWeaponId: "rifle",
  shells: [],
  puffs: [],
  lastEjectWorld: null,
};

function getWeaponCanvas(weaponId) {
  const id = WEAPON_SPRITES[weaponId] ? weaponId : "rifle";
  if (spriteCache.has(id)) return spriteCache.get(id);

  const spec = WEAPON_SPRITES[id];
  const rows = spec.grid.length;
  const cols = Math.max(...spec.grid.map((r) => r.length));
  const c = document.createElement("canvas");
  c.width = cols;
  c.height = rows;
  const g = c.getContext("2d");

  for (let y = 0; y < rows; y++) {
    const line = spec.grid[y];
    for (let x = 0; x < line.length; x++) {
      const col = PALETTE[line[x]];
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x, y, 1, 1);
    }
  }

  const cached = { canvas: c, cols, rows, spec };
  spriteCache.set(id, cached);
  return cached;
}

function spawnShell(weaponId) {
  const spec = WEAPON_SPRITES[weaponId];
  const origin = fxState.lastEjectWorld;
  if (!spec || !origin) return;

  if (!spec.shellColor) {
    // 火箭筒：從尾部噴出煙霧粒子
    for (let i = 0; i < 6; i++) {
      if (fxState.puffs.length >= MAX_SMOKE) fxState.puffs.shift();
      fxState.puffs.push({
        x: origin.x + (Math.random() - 0.5) * 10,
        y: origin.y + (Math.random() - 0.5) * 10,
        vx: 70 + Math.random() * 90,
        vy: 15 + Math.random() * 60,
        r: 6 + Math.random() * 8,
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
    vx: 110 + Math.random() * 110,
    vy: -(160 + Math.random() * 110),
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 12),
    w: sw,
    h: sh,
    color: spec.shellColor,
    life: 0,
    maxLife: 0.78,
  });
}

export function triggerWeaponFireFx(weaponId, soundStyle = "tactical") {
  fxState.lastWeaponId = weaponId;
  fxState.soundStyle = soundStyle;
  fxState.recoil = 1;
  fxState.flashSeed = Math.random();
  fxState.flashUntil = performance.now() + (soundStyle === "suppressed" ? 38 : 65);
  spawnShell(weaponId);
}

function drawMuzzleFlash(ctx, x, y, style, seed) {
  const isSup = style === "suppressed";
  const isHeavy = style === "heavy";
  const scale = isSup ? 0.45 : (isHeavy ? 1.35 : 1.0);
  const rOut = (16 + seed * 8) * scale;
  const rIn = (8 + seed * 4) * scale;

  ctx.save();
  ctx.translate(x, y);
  // 像素風格十字＋方形火光
  ctx.fillStyle = isSup ? "rgba(148, 163, 184, 0.72)" : "rgba(251, 146, 60, 0.88)";
  ctx.fillRect(-rOut, -rIn * 0.6, rOut * 1.4, rIn * 1.2);
  ctx.fillRect(-rIn * 0.7, -rOut * 0.8, rIn * 1.2, rOut * 1.6);

  ctx.fillStyle = isSup ? "rgba(226, 232, 240, 0.85)" : "#fef08a";
  ctx.fillRect(-rIn * 0.9, -rIn * 0.45, rIn * 1.1, rIn * 0.9);
  ctx.restore();
}

export function stepAndDrawWeaponFx({
  ctx, cw, ch, dt, now, weaponId, zoom = 1,
  reloadingUntil = 0, reloadMs = 1500, riotActive = false, hidden = false,
}) {
  // 更新粒子（即使切鏡也把舊彈殼跑完）
  for (let i = fxState.shells.length - 1; i >= 0; i--) {
    const s = fxState.shells[i];
    s.life += dt;
    if (s.life >= s.maxLife) { fxState.shells.splice(i, 1); continue; }
    s.vy += 760 * dt; // 重力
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
    p.r += 24 * dt;
  }

  // 後座力平滑回彈
  fxState.recoil = Math.max(0, fxState.recoil - dt * 8.5);

  // 開鏡或隱藏狀態不畫槍身（只把殘餘彈殼畫完）
  const drawGun = !hidden && zoom <= 1;

  if (drawGun) {
    const { canvas, cols, rows, spec } = getWeaponCanvas(weaponId);
    const scale = spec.scale * Math.min(1.15, Math.max(0.78, cw / 400));
    const drawW = cols * scale;
    const drawH = rows * scale;

    // 呼吸微晃
    const tSec = now * 0.0024;
    const swayX = Math.cos(tSec) * 2.5;
    const swayY = Math.sin(tSec * 2) * 3.0;

    // 換彈下沉與傾斜動畫
    let reloadDipY = 0;
    let reloadTilt = 0;
    if (reloadingUntil > now && reloadMs > 0) {
      const prog = 1 - Math.max(0, reloadingUntil - now) / reloadMs;
      const wave = Math.sin(Math.min(1, Math.max(0, prog)) * Math.PI);
      reloadDipY = wave * 54;
      reloadTilt = -wave * 0.35;
    }

    // 基準座標：避開右下角 FIRE 鈕與底部武器條，置於中下偏右
    const baseX = cw * (riotActive ? 0.78 : 0.74) + swayX;
    const baseY = ch * (riotActive ? 0.63 : 0.67) + swayY + reloadDipY;

    // 後座力位移（朝右下方踢回＋槍口上揚）
    const r = fxState.recoil;
    const kickX = r * spec.recoilX;
    const kickY = r * spec.recoilY;
    const angle = 0.24 + r * spec.recoilRot + reloadTilt;

    const originX = baseX + kickX;
    const originY = baseY + kickY;
    const offsetX = -drawW * 0.56;
    const offsetY = -drawH * 0.5;

    // 計算拋殼口的世界座標（供下一發開火產生彈殼）
    const ejLocalX = offsetX + spec.eject.x * scale;
    const ejLocalY = offsetY + spec.eject.y * scale;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    fxState.lastEjectWorld = {
      x: originX + ejLocalX * cos - ejLocalY * sin,
      y: originY + ejLocalX * sin + ejLocalY * cos,
    };

    ctx.save();
    ctx.translate(originX, originY);
    ctx.rotate(angle);
    ctx.imageSmoothingEnabled = false;

    // 槍口火光（在槍身下層或槍口處）
    if (performance.now() < fxState.flashUntil) {
      const mzX = offsetX + spec.muzzle.x * scale;
      const mzY = offsetY + spec.muzzle.y * scale;
      drawMuzzleFlash(ctx, mzX, mzY, fxState.soundStyle, fxState.flashSeed);
    }

    // 淡淡投影讓像素槍在亮底實景下也清楚
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(canvas, offsetX, offsetY, drawW, drawH);
    ctx.restore();
  }

  // 繪製拋出中的彈殼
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

  // 繪製火箭尾焰煙霧
  fxState.puffs.forEach((p) => {
    const alpha = Math.max(0, (1 - p.life / p.maxLife) * 0.55);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r);
    ctx.restore();
  });
}
