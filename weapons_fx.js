// ==========================================================
// weapons_fx.js v8.7.1
// Unturned 風格純無框低多邊形方塊武器（三面明暗立體色塊）
// + 握把錨定射擊鍵下方、槍身直指準心 + 槍口火光與無框方塊拋殼
// ==========================================================

const W = 320;
const H = 260;
const OX = 205;
const OY = 178;

// 第一人稱軸測投影：+x 朝槍口(左上)、+y 朝上、+z 朝右(露左側面與背面)
function proj(x, y, z) {
  return [
    OX - x * 0.82 + y * 0.14 + z * 0.62,
    OY - x * 0.58 - y * 0.98 - z * 0.28,
  ];
}

function pObj(x, y, z) {
  const [px, py] = proj(x, y, z);
  return { x: px, y: py };
}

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

// 繪製純無框三面立體方塊（頂面 cTop / 左側面 cSide / 背面 cBack）
function box(g, x0, x1, y0, y1, z0, z1, cTop, cSide, cBack) {
  // 頂面 (y = y1)
  quad(g, proj(x0, y1, z0), proj(x1, y1, z0), proj(x1, y1, z1), proj(x0, y1, z1), cTop);
  // 左側面 (z = z0)
  quad(g, proj(x0, y0, z0), proj(x1, y0, z0), proj(x1, y1, z0), proj(x0, y1, z0), cSide);
  // 背面 (x = x0，正對玩家)
  quad(g, proj(x0, y0, z0), proj(x0, y1, z0), proj(x0, y1, z1), proj(x0, y0, z1), cBack);
}

// Unturned 招牌方塊手與袖口
function drawBlockyRightHand(g, x = -6, y = -28) {
  // 袖口
  box(g, x - 34, x - 8, y - 16, y + 4, -9, 11, "#334155", "#1e293b", "#0f172a");
  // 方塊手套
  box(g, x - 10, x + 12, y - 10, y + 10, -8, 10, "#475569", "#334155", "#1e293b");
}

function drawBlockyLeftHand(g, x = 58, y = -10) {
  // 前托袖口
  box(g, x - 12, x + 12, y - 22, y - 4, -22, -6, "#334155", "#1e293b", "#0f172a");
  // 前托方塊手套
  box(g, x - 6, x + 18, y - 10, y + 6, -12, 8, "#475569", "#334155", "#1e293b");
}

const WEAPON_SPECS = {
  pistol: {
    scale: 1.95,
    muzzle: pObj(74, 8, 0),
    grip: pObj(-6, -24, 0),
    eject: pObj(26, 12, 6),
    recoilX: 8,
    recoilY: 12,
    recoilScale: 0.08,
    recoilRot: 0.09,
    shellColor: "#facc15",
    shellSize: [7, 3.5],
  },
  smg: {
    scale: 1.85,
    muzzle: pObj(108, 6, 0),
    grip: pObj(-12, -26, 0),
    eject: pObj(22, 10, 7),
    recoilX: 7,
    recoilY: 10,
    recoilScale: 0.065,
    recoilRot: 0.06,
    shellColor: "#fde047",
    shellSize: [6, 3],
  },
  rifle: {
    scale: 1.82,
    muzzle: pObj(136, 6, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(18, 10, 8),
    recoilX: 9,
    recoilY: 13,
    recoilScale: 0.075,
    recoilRot: 0.075,
    shellColor: "#f59e0b",
    shellSize: [8, 3.5],
  },
  lmg: {
    scale: 1.8,
    muzzle: pObj(138, 6, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(16, 12, 9),
    recoilX: 10,
    recoilY: 12,
    recoilScale: 0.07,
    recoilRot: 0.065,
    shellColor: "#fbbf24",
    shellSize: [9, 3.5],
  },
  sniper: {
    scale: 1.66,
    muzzle: pObj(164, 6, 0),
    grip: pObj(-16, -26, 0),
    eject: pObj(14, 11, 8),
    recoilX: 14,
    recoilY: 18,
    recoilScale: 0.12,
    recoilRot: 0.11,
    shellColor: "#fb923c",
    shellSize: [10, 4],
  },
  rocket: {
    scale: 1.82,
    muzzle: pObj(132, 8, 0),
    grip: pObj(-12, -26, 0),
    eject: pObj(-48, 8, 0),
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

function renderWeaponModel(g, id) {
  if (id === "pistol") {
    // 握把與彈匣底板
    box(g, -14, 8, -32, -2, -5, 5, "#475569", "#334155", "#1e293b");
    box(g, -15, 9, -36, -32, -5.5, 5.5, "#64748b", "#475569", "#0f172a");
    drawBlockyRightHand(g, -4, -22);
    // 下機匣
    box(g, -14, 66, -4, 3, -5.5, 5.5, "#64748b", "#475569", "#1e293b");
    // 銀灰方塊滑套 (Unturned Colt/Cobra 風格)
    box(g, -16, 72, 3, 15, -6, 6, "#e2e8f0", "#94a3b8", "#64748b");
    // 槍口突出
    box(g, 72, 76, 5, 11, -3, 3, "#475569", "#334155", "#0f172a");
    // 拋殼窗凹槽色塊
    box(g, 20, 38, 12, 15.4, -2, 6.2, "#1e293b", "#0f172a", "#0f172a");
    // 夜光三點機械瞄具
    box(g, -15, -10, 15, 18.5, -5.5, -2, "#334155", "#1e293b", "#2ef2b8");
    box(g, -15, -10, 15, 18.5, 2, 5.5, "#334155", "#1e293b", "#2ef2b8");
    box(g, 64, 69, 15, 18.5, -1.6, 1.6, "#2ef2b8", "#10b981", "#059669");
    return;
  }

  if (id === "smg") {
    // 槍管與消音/制退口
    box(g, 82, 108, 2, 10, -3.5, 3.5, "#475569", "#334155", "#1e293b");
    // 垂直長條衝鋒槍彈匣 (Viper 風格)
    box(g, 38, 52, -38, -4, -4, 4, "#334155", "#1e293b", "#0f172a");
    drawBlockyLeftHand(g, 56, -8);
    // 前護木
    box(g, 46, 84, -4, 14, -7, 7, "#64748b", "#475569", "#334155");
    // 主機匣
    box(g, -18, 48, -6, 16, -8, 8, "#94a3b8", "#64748b", "#334155");
    // 折疊短槍托
    box(g, -42, -18, -4, 12, -5.5, 5.5, "#475569", "#334155", "#1e293b");
    // 握把與右手
    box(g, -16, 0, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -10, -24);
    // 方塊全息瞄具 (Holo Sight)
    box(g, 4, 28, 16, 20, -5, 5, "#475569", "#334155", "#1e293b");
    box(g, 6, 26, 20, 31, -6.5, 6.5, "#64748b", "#334155", "#1e293b");
    box(g, 5.5, 25, 22, 29, -4.5, 4.5, "#0f172a", "#0f172a", "#0f172a");
    box(g, 14, 17, 24.5, 26.5, -1, 1, "#38bdf8", "#38bdf8", "#38bdf8");
    return;
  }

  if (id === "rifle") {
    // 槍管與防火帽 (Maplestrike / Eaglefire 風格)
    box(g, 102, 132, 3, 9, -2.8, 2.8, "#64748b", "#475569", "#1e293b");
    box(g, 130, 138, 2, 10, -3.5, 3.5, "#475569", "#334155", "#0f172a");
    // 前準星三角柱
    box(g, 104, 110, 9, 20, -2, 2, "#475569", "#334155", "#1e293b");
    // 彈匣
    box(g, 28, 46, -34, -4, -4.5, 4.5, "#475569", "#334155", "#1e293b");
    drawBlockyLeftHand(g, 68, -8);
    // 軍綠戰術護木
    box(g, 52, 104, -3, 13, -7, 7, "#65a30d", "#4d7c0f", "#365314");
    // 頂部戰術導軌塊
    for (let rx = 56; rx <= 96; rx += 10) {
      box(g, rx, rx + 6, 13, 15.2, -3.5, 3.5, "#94a3b8", "#64748b", "#334155");
    }
    // 啞光灰黑主機匣
    box(g, -22, 54, -6, 16, -8, 8, "#64748b", "#475569", "#1e293b");
    // 軍綠戰術槍托
    box(g, -54, -22, -8, 12, -6, 6, "#65a30d", "#4d7c0f", "#365314");
    // 握把與右手
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    // 方塊紅點鏡 (Dot Sight)
    box(g, 4, 30, 16, 20, -5, 5, "#475569", "#334155", "#1e293b");
    box(g, 6, 28, 20, 32, -6.5, 6.5, "#475569", "#334155", "#1e293b");
    box(g, 5.5, 27, 22, 30, -4.5, 4.5, "#0f172a", "#0f172a", "#0f172a");
    box(g, 15, 18, 25, 27, -1, 1, "#2ef2b8", "#2ef2b8", "#2ef2b8");
    return;
  }

  if (id === "lmg") {
    // 重型長槍管 (Dragonfang 風格)
    box(g, 102, 138, 3, 10, -3.5, 3.5, "#64748b", "#475569", "#1e293b");
    // 大容量軍綠方塊彈箱
    box(g, 24, 58, -32, -2, -13, 8, "#65a30d", "#4d7c0f", "#365314");
    // 黃銅彈鏈方塊
    for (let bx = 28; bx <= 50; bx += 6) {
      box(g, bx, bx + 4, -2, 6, -11, -5, "#fde047", "#eab308", "#a16207");
    }
    drawBlockyLeftHand(g, 74, -8);
    // 重型散熱護木
    box(g, 54, 104, -4, 14, -8.5, 8.5, "#475569", "#334155", "#1e293b");
    // 厚實機匣
    box(g, -24, 56, -7, 19, -9.5, 9.5, "#64748b", "#475569", "#1e293b");
    // 重型槍托
    box(g, -54, -24, -10, 14, -7, 7, "#334155", "#1e293b", "#0f172a");
    // 握把與右手
    box(g, -18, -2, -30, -7, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    // 頂部方塊瞄具
    box(g, 2, 26, 19, 30, -6, 6, "#475569", "#334155", "#1e293b");
    box(g, 1.5, 25, 21, 28, -4, 4, "#0f172a", "#0f172a", "#0f172a");
    box(g, 12, 15, 23.5, 25.5, -1, 1, "#facc15", "#facc15", "#facc15");
    return;
  }

  if (id === "sniper") {
    // 經典 Timberwolf 風格：超長重型槍管 + 方塊制退器
    box(g, 100, 154, 4, 10, -3, 3, "#64748b", "#475569", "#1e293b");
    box(g, 152, 166, 2, 12, -5, 5, "#475569", "#334155", "#0f172a");
    // 收折兩腳架方塊
    box(g, 92, 118, -6, 0, -6.5, 6.5, "#334155", "#1e293b", "#0f172a");
    // 沙漠棕方塊長槍身與槍托
    drawBlockyLeftHand(g, 66, -10);
    box(g, 40, 102, -5, 11, -6.5, 6.5, "#d97706", "#b45309", "#78350f");
    box(g, -22, 44, -8, 13, -7.5, 7.5, "#d97706", "#b45309", "#78350f");
    box(g, -56, -22, -12, 10, -6, 6, "#b45309", "#92400e", "#451a03");
    // 狙擊彈匣
    box(g, 20, 38, -22, -8, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
    // 銀色方塊槍機拉柄
    box(g, -8, 4, 4, 9, 7.5, 15, "#e2e8f0", "#cbd5e1", "#64748b");
    drawBlockyRightHand(g, -14, -24);
    // 雙鏡環腳架
    box(g, 2, 10, 13, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
    box(g, 44, 52, 13, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
    // 超大方塊高倍狙擊鏡 (Timberwolf 招牌長方體瞄具)
    box(g, -8, 76, 20, 33, -6.5, 6.5, "#475569", "#334155", "#1e293b");
    box(g, 66, 86, 18.5, 34.5, -8, 8, "#64748b", "#475569", "#1e293b");
    // 後端天空藍鏡片
    box(g, -10, -8, 22, 31, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#38bdf8");
    return;
  }

  // rocket (Unturned Rocket Launcher 風格)
  // 亮紅彈頭 + 黃色警示環
  box(g, 114, 134, 0, 16, -8, 8, "#ef4444", "#dc2626", "#991b1b");
  box(g, 120, 126, -0.5, 16.5, -8.4, 8.4, "#fde047", "#facc15", "#ca8a04");
  // 前端喇叭口
  box(g, 100, 116, -4, 20, -12, 12, "#475569", "#334155", "#1e293b");
  // 軍綠方塊發射筒身
  drawBlockyLeftHand(g, 52, -16);
  box(g, -46, 102, -3, 19, -11, 11, "#65a30d", "#4d7c0f", "#365314");
  // 後端排氣口
  box(g, -54, -44, -4, 20, -12, 12, "#475569", "#334155", "#0f172a");
  // 側邊瞄準鏡盒
  box(g, 20, 48, 8, 22, -18, -11, "#475569", "#334155", "#1e293b");
  box(g, 18.5, 20, 11, 19, -16.5, -12.5, "#7dd3fc", "#38bdf8", "#38bdf8");
  // 雙握把與右手
  box(g, 42, 56, -24, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  box(g, -18, -4, -28, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  drawBlockyRightHand(g, -10, -24);
}

function getWeaponCanvas(weaponId) {
  const id = WEAPON_SPECS[weaponId] ? weaponId : "rifle";
  if (spriteCache.has(id)) return spriteCache.get(id);

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = true;
  renderWeaponModel(g, id);

  const cached = { canvas: c, spec: WEAPON_SPECS[id] };
  spriteCache.set(id, cached);
  return cached;
}

// 握把錨定在右下角 FIRE 射擊鍵下方，並讓槍身中軸與中央準心呈絕對一直線
function computeWeaponTransform(cw, ch, spec, riotActive, recoil = 0, swayX = 0, swayY = 0, reloadDipY = 0, reloadTilt = 0) {
  const responsive = Math.min(1.18, Math.max(0.84, cw / 390));
  const scale = spec.scale * responsive * (1 + recoil * spec.recoilScale);

  const baseX = cw * (riotActive ? 0.96 : 0.91);
  const baseY = ch * (riotActive ? 0.94 : 0.96);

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
  const [sw, sh] = spec.shellSize || [7, 3.5];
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
  ctx.fillStyle = isSup ? "rgba(148, 163, 184, 0.65)" : "rgba(251, 146, 60, 0.9)";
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
    ctx.imageSmoothingEnabled = true;

    if (performance.now() < fxState.flashUntil) {
      const mzLocalX = (spec.muzzle.x - spec.grip.x) * tf.scale;
      const mzLocalY = (spec.muzzle.y - spec.grip.y) * tf.scale;
      drawMuzzleFlash(ctx, mzLocalX, mzLocalY, fxState.soundStyle, fxState.flashSeed);
    }

    ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;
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

  // 無框方塊彈殼
  fxState.shells.forEach((s) => {
    const alpha = Math.max(0, 1 - s.life / s.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(s.x, s.y);
    ctx.rotate(s.rot);
    ctx.fillStyle = s.color;
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(-s.w / 2, -s.h / 2, s.w, s.h * 0.4);
    ctx.restore();
  });

  // 火箭尾煙方塊
  fxState.puffs.forEach((p) => {
    const alpha = Math.max(0, (1 - p.life / p.maxLife) * 0.55);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#e2e8f0";
    ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r);
    ctx.restore();
  });
}
