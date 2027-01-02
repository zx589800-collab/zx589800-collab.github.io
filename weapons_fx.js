// ==========================================================
// GLOBAL AR HUNT V12 - weapons_fx.js（47 款實體配件特效同步、防毒面具舉鏡減速透傳、VR 雙眼動作同步與 3D/2D 雙引擎）
// 1. 全面對齊 ?v=12.0 匯入並透傳 adsSpeedMult 至 weapons_3d.js，同步支援全 9 大類真 3D 眼平機瞄與防毒面具開鏡 -15%
// 2. 補齊 VR 雙眼第一人稱動作繪製（補板／針劑／穿脫防毒面具／換濾毒罐雙眼同步裁切）與 2D 備援三種換彈變體左手動作
// 3. 移除 2D 備援熱路徑中的 ctx.shadowBlur 與冗餘未用匯入，完整保留四發快裝、閒置觀賞、DP-12 兩發一拉與 3D/2D 拋彈殼
// ==========================================================
import { drawFirstPersonActionFx } from "./action_fx.js?v=12.0";
import { updateAndRenderWeapon3D } from "./weapons_3d.js?v=12.0";
import {
  THROWABLE_IDS, SIDEARM_GL_IDS, REVOLVER_GL_IDS,
  MAG_SHOTGUN_IDS, SILENCED_INTEGRAL_IDS,
  getAttachment3DSpec, getWeaponRecoilProfile,
  resolveReloadType, isPumpShotgunId, makeModSignature,
} from "./weapons_3d_specs.js?v=12.0";

const W = 320;
const H = 260;
const OX = 205;
const OY = 178;

const GL_WEAPON_IDS = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);
const DOUBLE_PUMP_IDS = new Set(["SG10"]);
const BULLPUP_IDS = new Set(["A03", "A04", "A17", "B06", "B08"]);

function hexToCss(hex, fallback = "#334155") {
  if (typeof hex !== "number" || !Number.isFinite(hex)) return fallback;
  return "#" + (hex >>> 0).toString(16).padStart(6, "0");
}

function isMuzzleSuppressed(rawWeaponId = "", equippedMods = null, opts = null) {
  const rawUpper = String(rawWeaponId || "").toUpperCase();
  if (SILENCED_INTEGRAL_IDS.has(rawUpper)) return true;
  if (opts?.silenced) return true;
  const muzId = equippedMods?.muzzle || opts?.equippedMods?.muzzle || opts?.muzzleId || "";
  if (!muzId) return false;
  const spec = getAttachment3DSpec(muzId);
  if (spec?.silenced) return true;
  const low = String(muzId).toLowerCase();
  return low.includes("sup") || low.includes("sil");
}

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

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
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

function box(g, x0, x1, y0, y1, z0, z1, cTop, cSide, cBack) {
  quad(g, proj(x0, y1, z0), proj(x1, y1, z0), proj(x1, y1, z1), proj(x0, y1, z1), cTop);
  quad(g, proj(x0, y0, z0), proj(x1, y0, z0), proj(x1, y1, z0), proj(x0, y1, z0), cSide);
  quad(g, proj(x0, y0, z0), proj(x0, y1, z0), proj(x0, y1, z1), proj(x0, y0, z1), cBack);
}

// ── 像素細節輔助繪製器（2D 備援用） ──
function drawPicatinnyRail(g, x0, x1, yBase, zHalf = 3.2) {
  box(g, x0, x1, yBase, yBase + 1.4, -zHalf, zHalf, "#475569", "#334155", "#1e293b");
  for (let rx = x0 + 2; rx <= x1 - 5; rx += 7) {
    box(g, rx, rx + 3.8, yBase + 1.4, yBase + 3.0, -zHalf + 0.4, zHalf - 0.4, "#94a3b8", "#64748b", "#334155");
  }
}

function drawHandguardVents(g, x0, x1, y0, y1, zNear) {
  for (let vx = x0; vx <= x1 - 6; vx += 10) {
    box(g, vx, vx + 5.5, y0, y1, zNear - 0.5, zNear + 0.3, "#0f172a", "#020617", "#020617");
  }
}

function drawEjectionPort(g, x0, x1, y0, y1, zSide, boltPull = 0) {
  box(g, x0, x1, y0, y1, zSide - 0.5, zSide + 0.4, "#0f172a", "#020617", "#020617");
  const bx1 = Math.max(x0 + 3, x1 - 1 - boltPull * 12);
  box(g, x0 + 1, bx1, y0 + 1, y1 - 1, zSide - 0.3, zSide + 0.5, "#cbd5e1", "#94a3b8", "#475569");
}

function drawTriggerGuard(g, x0, x1, yTop) {
  box(g, x0, x1, yTop - 9, yTop - 7, -2.2, 2.2, "#334155", "#1e293b", "#0f172a");
  box(g, x1 - 2.5, x1, yTop - 9, yTop, -2.2, 2.2, "#334155", "#1e293b", "#0f172a");
  box(g, (x0 + x1) * 0.5 - 1.5, (x0 + x1) * 0.5 + 1.5, yTop - 6.5, yTop - 1, -1.2, 1.2, "#94a3b8", "#64748b", "#334155");
}

function drawMuzzleBrake(g, x0, yCenter, r = 3.8) {
  box(g, x0, x0 + 11, yCenter - r, yCenter + r, -r, r, "#475569", "#334155", "#0f172a");
  box(g, x0 + 2.5, x0 + 5, yCenter - r + 1.2, yCenter + r - 1.2, -r - 0.4, r + 0.4, "#0f172a", "#020617", "#020617");
  box(g, x0 + 7, x0 + 9.2, yCenter - r + 1.2, yCenter + r - 1.2, -r - 0.4, r + 0.4, "#0f172a", "#020617", "#020617");
}

function hashWeaponId(str) {
  const s = String(str || "A01");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TACTICAL_PALETTES = [
  { body: ["#64748b", "#475569", "#1e293b"], furn: ["#65a30d", "#4d7c0f", "#365314"], acc: "#2ef2b8" },
  { body: ["#52525b", "#3f3f46", "#18181b"], furn: ["#334155", "#1e293b", "#0f172a"], acc: "#38bdf8" },
  { body: ["#78716c", "#57534e", "#292524"], furn: ["#d97706", "#b45309", "#78350f"], acc: "#fde047" },
  { body: ["#94a3b8", "#64748b", "#334155"], furn: ["#475569", "#334155", "#1e293b"], acc: "#60a5fa" },
  { body: ["#475569", "#334155", "#0f172a"], furn: ["#92400e", "#78350f", "#451a03"], acc: "#fb923c" },
  { body: ["#cbd5e1", "#94a3b8", "#475569"], furn: ["#e2e8f0", "#cbd5e1", "#64748b"], acc: "#38bdf8" },
  { body: ["#57534e", "#44403c", "#1c1917"], furn: ["#a16207", "#854d0e", "#422006"], acc: "#facc15" },
  { body: ["#334155", "#1e293b", "#0f172a"], furn: ["#1d4ed8", "#1e40af", "#1e3a8a"], acc: "#93c5fd" },
  { body: ["#4b5563", "#374151", "#111827"], furn: ["#b91c1c", "#991b1b", "#450a0a"], acc: "#f87171" },
  { body: ["#6b7280", "#4b5563", "#1f2937"], furn: ["#0f766e", "#115e59", "#134e4a"], acc: "#2dd4bf" },
];

function getWeaponStyle(rawWeaponId, modelId) {
  const h = hashWeaponId(rawWeaponId || modelId);
  const pal = TACTICAL_PALETTES[h % TACTICAL_PALETTES.length];
  return {
    pal,
    arch: (h >>> 3) % 4,
    barrelDelta: ((h >>> 6) % 15) - 6,
    handguardStyle: (h >>> 10) % 3,
    stockStyle: (h >>> 12) % 3,
    receiverTall: ((h >>> 14) % 3) - 1,
  };
}

function drawBlockyRightHand(g, x = -6, y = -28) {
  box(g, x - 40, x - 14, y - 16, y + 3, -9.5, 11.5, "#1e293b", "#0f172a", "#020617");
  box(g, x - 16, x - 10, y - 14, y + 2, -9, 11, "#334155", "#1e293b", "#0f172a");
  box(g, x - 10, x + 11, y - 10, y + 9, -8, 10, "#475569", "#334155", "#1e293b");
  box(g, x - 4, x + 9, y + 6, y + 10.5, -7.5, 8.5, "#64748b", "#475569", "#1e293b");
  box(g, x + 8, x + 19, y + 2, y + 7, -6.5, -2.5, "#64748b", "#475569", "#334155");
}

function drawBlockyLeftHand(g, x = 58, y = -10, zOff = 0) {
  box(g, x - 18, x + 4, y - 28, y - 8, -28 + zOff, -10 + zOff, "#1e293b", "#0f172a", "#020617");
  box(g, x - 12, x + 8, y - 20, y - 4, -22 + zOff, -7 + zOff, "#334155", "#1e293b", "#0f172a");
  box(g, x - 6, x + 16, y - 10, y + 6, -13 + zOff, 6 + zOff, "#475569", "#334155", "#1e293b");
  box(g, x - 3, x + 13, y + 3, y + 7.5, -13.5 + zOff, -7 + zOff, "#64748b", "#475569", "#1e293b");
  box(g, x + 6, x + 17, y + 4, y + 10, -10 + zOff, -4 + zOff, "#64748b", "#475569", "#334155");
}

const WEAPON_SPECS = {
  pistol:  { scale: 1.95, muzzle: pObj(74, 8, 0),  grip: pObj(-6, -24, 0),  eject: pObj(26, 12, -6), recoilX: 8,  recoilY: 12, recoilScale: 0.08,  recoilRot: 0.09,  shellColor: "#facc15", shellSize: [7, 3.5] },
  smg:     { scale: 1.85, muzzle: pObj(108, 6, 0), grip: pObj(-12, -26, 0), eject: pObj(22, 10, -7), recoilX: 7,  recoilY: 10, recoilScale: 0.065, recoilRot: 0.06,  shellColor: "#fde047", shellSize: [6, 3] },
  shotgun: { scale: 1.84, muzzle: pObj(134, 7, 0), grip: pObj(-14, -26, 0), eject: pObj(24, 10, -8), recoilX: 13, recoilY: 17, recoilScale: 0.105, recoilRot: 0.1,   shellColor: "#ef4444", shellSize: [9.5, 4.5] },
  rifle:   { scale: 1.82, muzzle: pObj(136, 6, 0), grip: pObj(-14, -26, 0), eject: pObj(24, 10, -8), recoilX: 9,  recoilY: 13, recoilScale: 0.075, recoilRot: 0.075, shellColor: "#f59e0b", shellSize: [8, 3.5] },
  lmg:     { scale: 1.8,  muzzle: pObj(138, 6, 0), grip: pObj(-14, -26, 0), eject: pObj(24, 12, -9), recoilX: 10, recoilY: 12, recoilScale: 0.07,  recoilRot: 0.065, shellColor: "#fbbf24", shellSize: [9, 3.5] },
  sniper:  { scale: 1.66, muzzle: pObj(164, 6, 0), grip: pObj(-16, -26, 0), eject: pObj(16, 10, -8), recoilX: 14, recoilY: 18, recoilScale: 0.12,  recoilRot: 0.11,  shellColor: "#fb923c", shellSize: [10, 4] },
  gl:      { scale: 1.84, muzzle: pObj(118, 7, 0), grip: pObj(-14, -26, 0), eject: pObj(22, 10, -8), recoilX: 14, recoilY: 15, recoilScale: 0.10,  recoilRot: 0.09,  shellColor: "#eab308", shellSize: [10, 5.5] },
  rocket:  { scale: 1.82, muzzle: pObj(132, 8, 0), grip: pObj(-12, -26, 0), eject: pObj(-48, 8, 0),  recoilX: 16, recoilY: 16, recoilScale: 0.11,  recoilRot: 0.09,  shellColor: null },
  frag:    { scale: 1.9,  muzzle: pObj(36, 12, 0), grip: pObj(-4, -22, 0),  eject: pObj(20, 14, 4),  recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22, shellColor: null },
  smoke:   { scale: 1.9,  muzzle: pObj(36, 14, 0), grip: pObj(-4, -22, 0),  eject: pObj(20, 14, 4),  recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22, shellColor: null },
  flash:   { scale: 1.9,  muzzle: pObj(36, 14, 0), grip: pObj(-4, -22, 0),  eject: pObj(20, 14, 4),  recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22, shellColor: null },
};

export function resolveWeaponModelId(weaponId) {
  if (!weaponId) return "rifle";
  const raw = String(weaponId).trim();
  const low = raw.toLowerCase();
  if (WEAPON_SPECS[low]) return low;
  if (low === "frag" || low === "grenade") return "frag";
  if (low === "smoke" || low === "smoke_grenade") return "smoke";
  if (low === "flash" || low === "flashbang" || low === "stun") return "flash";
  if (low === "gl" || low === "40mm" || low === "grenade_launcher" || low === "revolver_gl" || low === "break_gl") return "gl";
  if (low === "ar" || low === "br" || low === "assault") return "rifle";
  if (low === "dmr" || low === "sr") return "sniper";
  if (low === "sg" || low === "shg") return "shotgun";
  if (low === "hg" || low === "sidearm") return "pistol";
  if (low === "mg") return "lmg";
  if (low === "launcher") return "rocket";

  const up = raw.toUpperCase();
  if (GL_WEAPON_IDS.has(up) || up.startsWith("GL")) return "gl";
  if (up.startsWith("SG")) return "shotgun";
  if (up.startsWith("SN")) return "sniper";
  const ch = up[0];
  if (ch === "P") return "pistol";
  if (ch === "S") return "smg";
  if (ch === "G") return "shotgun";
  if (ch === "A" || ch === "B") return "rifle";
  if (ch === "L" || ch === "M") return "lmg";
  if (ch === "D" || ch === "N") return "sniper";
  if (ch === "R") return "rocket";
  return "rifle";
}

function getWeaponAnimAnchors(modelId, rawWeaponId, reloadType = "") {
  const st = getWeaponStyle(rawWeaponId, modelId);
  const up = String(rawWeaponId || "").toUpperCase();
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  const arch = st.arch;

  if (modelId === "pistol") {
    const isRev = up === "P12" || up === "P16" || arch === 1;
    return {
      restHand: { x: 8, y: -22, z: -4 },
      magPos: { x: -4, y: -22, z: 0 },
      boltPos: { x: 20, y: 12, z: -6 },
      topMag: false,
      noMag: isRev,
    };
  }
  if (modelId === "smg") {
    if (arch === 1) {
      return {
        restHand: { x: 58, y: -10, z: 0 },
        magPos: { x: 28, y: 17, z: 0 },
        boltPos: { x: 42, y: 10, z: -8 },
        topMag: true,
        noMag: false,
      };
    }
    if (arch === 2) {
      return {
        restHand: { x: 58, y: -14, z: 0 },
        magPos: { x: 45, y: -26, z: 0 },
        boltPos: { x: 18, y: 12, z: -8 },
        topMag: false,
        noMag: false,
      };
    }
    return {
      restHand: { x: 56, y: -8, z: 0 },
      magPos: { x: 45, y: -22, z: 0 },
      boltPos: { x: 56, y: 12, z: -8 },
      topMag: false,
      noMag: false,
    };
  }
  if (modelId === "shotgun") {
    const isMagSg = rt === "mag" || MAG_SHOTGUN_IDS.has(up);
    return {
      restHand: { x: 74, y: -10, z: 0 },
      magPos: { x: 34, y: -20, z: 0 },
      boltPos: { x: 24, y: 11, z: -8 },
      topMag: false,
      noMag: !isMagSg,
    };
  }
  if (modelId === "rifle") {
    const isBullpup = BULLPUP_IDS.has(up) || arch === 2;
    if (isBullpup) {
      return {
        restHand: { x: 62, y: -10, z: 0 },
        magPos: { x: -36, y: -20, z: 0 },
        boltPos: { x: 34, y: 13, z: -8 },
        topMag: false,
        noMag: false,
      };
    }
    return {
      restHand: { x: 68, y: -8, z: 0 },
      magPos: { x: 37, y: -20, z: 0 },
      boltPos: { x: 12, y: 13, z: -8 },
      topMag: false,
      noMag: false,
    };
  }
  if (modelId === "lmg") {
    const lmgType = arch % 3;
    return {
      restHand: lmgType === 2 ? { x: 48, y: 16, z: 0 } : { x: 74, y: -8, z: 0 },
      magPos: { x: 38, y: -20, z: -2 },
      boltPos: { x: 18, y: 15, z: -9 },
      coverPos: { x: 14, y: 24, z: -6 },
      topMag: false,
      noMag: false,
      isBeltLmg: rt === "belt_lmg",
    };
  }
  if (modelId === "sniper") {
    return {
      restHand: { x: 66, y: -10, z: 0 },
      magPos: { x: 30, y: -18, z: 0 },
      boltPos: { x: 2, y: 10, z: 2 },
      topMag: false,
      noMag: false,
    };
  }
  if (modelId === "gl") {
    const isSidearmGl = SIDEARM_GL_IDS.has(up);
    return {
      restHand: isSidearmGl ? { x: 44, y: -16, z: -2 } : { x: 76, y: -12, z: 0 },
      magPos: isSidearmGl ? { x: 26, y: 0, z: -6 } : { x: 34, y: 2, z: -8 },
      boltPos: { x: 34, y: 12, z: -8 },
      topMag: false,
      noMag: true,
    };
  }
  return {
    restHand: { x: 52, y: -15, z: 0 },
    magPos: { x: -42, y: 6, z: -4 },
    boltPos: { x: 18, y: 10, z: -8 },
    topMag: false,
    noMag: true,
  };
}

const spriteCache = new Map();
const MAX_CACHE_ENTRIES = 64;
const MAX_SHELLS = 24;
const MAX_SMOKE = 16;

const fxState = {
  recoil: 0,
  flashUntil: 0,
  flashSeed: 0,
  soundStyle: "tactical",
  lastWeaponId: "rifle",
  lastRawWeaponId: "",
  lastLeftHand: false,
  lastRendered3D: false,
  pumpStartMs: 0,
  pumpDurMs: 440,
  pumpShellSpawned: false,
  pumpShellCount: 1,
  dp12ShotsSincePump: 0,
  glCylinderAngle: 0,
  glCylinderTarget: 0,
  beltFeedTarget: 0,
  beltFeedPhase: 0,
  shells: [],
  pendingShells: [],
  pendingShells3D: [],
  puffs: [],
  lastEjectWorld: null,
  lastEjectWeaponId: "",
  lastMuzzleWorld: null,
  lastViewport: { cw: 390, ch: 700 },
};

function drawPaperdollAttachments(g, id, mods, barrelEndX) {
  if (!mods || typeof mods !== "object") return;
  if (id === "rocket" || id === "gl" || THROWABLE_IDS.has(id)) return;
  const isPistol = id === "pistol";
  const isShotgun = id === "shotgun";
  const isLmg = id === "lmg";

  let barrelOffset = 0;
  if (mods.barrel && !isPistol) {
    const bSpec = getAttachment3DSpec(mods.barrel);
    const bCol = hexToCss(bSpec?.color, "#334155");
    const bAcc = hexToCss(bSpec?.accent, "#64748b");
    const bShape = bSpec?.shape || "hvy";
    barrelOffset = Math.round((Number(bSpec?.lenDelta || 0)) * 220);
    if (bShape === "cqb") {
      box(g, barrelEndX - 24, barrelEndX + barrelOffset, 2.5, 9.5, -4.0, 4.0, bAcc, bCol, "#0f172a");
    } else if (bShape === "fluted" || bShape === "match") {
      box(g, barrelEndX - 18, barrelEndX + 10 + barrelOffset, 2, 10.5, -4.6, 4.6, bAcc, bCol, "#0f172a");
      drawHandguardVents(g, barrelEndX - 14, barrelEndX + 6 + barrelOffset, 4, 8.5, -4.6);
    } else {
      box(g, barrelEndX - 18, barrelEndX + 10 + barrelOffset, 2, 10, -4.4, 4.4, bAcc, bCol, "#0f172a");
      box(g, barrelEndX - 4, barrelEndX + 8 + barrelOffset, 3, 9, -4.8, 4.8, "#64748b", bCol, "#1e293b");
    }
  }

  if (mods.muzzle) {
    const mSpec = getAttachment3DSpec(mods.muzzle);
    const mStr = String(mods.muzzle).toLowerCase();
    const shape = mSpec?.shape || ((mStr.includes("sup") || mStr.includes("sil")) ? "sup" : "comp");
    const isSup = Boolean(mSpec?.silenced) || shape.startsWith("sup") || mStr.includes("sup") || mStr.includes("sil");
    const mx0 = barrelEndX + (mods.barrel && !isPistol ? (8 + barrelOffset) : 0);
    const mCol = hexToCss(mSpec?.color, "#1e293b");
    const mAcc = hexToCss(mSpec?.accent, "#475569");
    if (isSup) {
      const supLen = shape === "sup_cqb" ? (isPistol ? 17 : 21) : (shape === "sup_hvy" ? (isPistol ? 28 : 38) : (isPistol ? 24 : 30));
      const rad = shape === "sup_hvy" ? 5.4 : 4.8;
      box(g, mx0, mx0 + supLen, 7 - rad, 7 + rad, -rad, rad, mAcc, mCol, "#0f172a");
      box(g, mx0 + 4, mx0 + 8, 7 - rad - 0.3, 7 + rad + 0.3, -rad - 0.2, rad + 0.2, "#475569", mAcc, "#0f172a");
      if (shape === "sup_hvy") {
        box(g, mx0 + supLen - 7, mx0 + supLen - 3, 7 - rad - 0.2, 7 + rad + 0.2, -rad - 0.2, rad + 0.2, "#64748b", mAcc, "#0f172a");
      }
    } else if (shape === "breach") {
      drawMuzzleBrake(g, mx0, 7, 5.0);
      box(g, mx0 + 11, mx0 + 15, 2.5, 4.2, -5.2, 5.2, "#94a3b8", "#64748b", "#334155");
      box(g, mx0 + 11, mx0 + 15, 9.8, 11.5, -5.2, 5.2, "#94a3b8", "#64748b", "#334155");
    } else if (shape === "ap_brake") {
      drawMuzzleBrake(g, mx0, 7, 5.4);
      box(g, mx0 + 10, mx0 + 14, 3, 11, -5.4, 5.4, mAcc, mCol, "#0f172a");
    } else {
      drawMuzzleBrake(g, mx0, 7, 4.6);
    }
  }

  if (mods.optic) {
    const oSpec = getAttachment3DSpec(mods.optic);
    const oStr = String(mods.optic).toLowerCase();
    const shape = oSpec?.shape || (
      (oStr.includes("8") || oStr.includes("sniper")) ? "sniper8x"
        : (oStr.includes("6") ? "lpvo" : (oStr.includes("4") || oStr.includes("acog") ? "acog" : (oStr.includes("2") ? "prism" : "rds")))
    );
    const topY = isLmg ? 20 : (isPistol ? 16 : 17);
    const oCol = hexToCss(oSpec?.color, "#334155");
    const oAcc = hexToCss(oSpec?.accent, "#ef4444");

    if ((shape === "sniper8x" || shape === "lpvo") && !isPistol && !isShotgun && !isLmg) {
      const tubeEnd = shape === "sniper8x" ? 74 : 62;
      box(g, 4, 12, topY, topY + 5, -4, 4, "#1e293b", "#0f172a", "#020617");
      box(g, 38, 46, topY, topY + 5, -4, 4, "#1e293b", "#0f172a", "#020617");
      box(g, -4, tubeEnd - 12, topY + 4, topY + 15, -6.5, 6.5, oCol, "#1e293b", "#0f172a");
      box(g, tubeEnd - 20, tubeEnd, topY + 2.5, topY + 16.5, -8.0, 8.0, "#475569", oCol, "#1e293b");
      box(g, 22, 30, topY + 15, topY + 19, -3, 3, "#64748b", "#475569", "#1e293b");
      box(g, -6, -4, topY + 6, topY + 13, -4.5, 4.5, "#7dd3fc", oAcc, "#0284c7");
    } else if ((shape === "acog" || shape === "prism3x" || shape === "prism" || shape === "canted") && !isPistol && !isShotgun) {
      box(g, 8, 36, topY, topY + 4, -4.2, 4.2, "#1e293b", "#0f172a", "#020617");
      box(g, 2, 44, topY + 3, topY + 14, -6.2, 6.2, "#475569", oCol, "#1e293b");
      box(g, 0, 2, topY + 5, topY + 12, -4.2, 4.2, "#7dd3fc", oAcc, "#0369a1");
      if (shape === "canted") {
        // 45° 側傾輔助紅點
        box(g, 24, 38, topY + 1, topY + 7, -11.5, -6.4, "#334155", "#1e293b", "#0f172a");
        box(g, 28, 31, topY + 3, topY + 5.5, -9.8, -7.8, "#22c55e", "#4ade80", "#16a34a");
      }
    } else if (shape === "mini") {
      box(g, 8, 22, topY, topY + 2.5, -4.2, 4.2, "#1e293b", "#0f172a", "#020617");
      box(g, 10, 20, topY + 2.5, topY + 8.5, -4.4, -2.8, oCol, "#1e293b", "#0f172a");
      box(g, 10, 20, topY + 2.5, topY + 8.5, 2.8, 4.4, oCol, "#1e293b", "#0f172a");
      box(g, 14, 16, topY + 4.5, topY + 6.5, -1, 1, oAcc, oAcc, oAcc);
    } else if (shape === "holo") {
      box(g, 4, 28, topY, topY + 3.5, -5.8, 5.8, "#1e293b", "#0f172a", "#020617");
      box(g, 6, 26, topY + 3.5, topY + 13, -6.2, -4.0, oCol, "#1e293b", "#0f172a");
      box(g, 6, 26, topY + 3.5, topY + 13, 4.0, 6.2, oCol, "#1e293b", "#0f172a");
      box(g, 6, 26, topY + 10.5, topY + 13.5, -6.2, 6.2, "#64748b", oCol, "#1e293b");
      box(g, 14, 17, topY + 6, topY + 9, -1.5, 1.5, oAcc, oAcc, oAcc);
    } else {
      box(g, 6, 26, topY, topY + 3, -5.2, 5.2, "#1e293b", "#0f172a", "#020617");
      box(g, 8, 24, topY + 3, topY + 11, -5.8, -3.6, "#475569", oCol, "#1e293b");
      box(g, 8, 24, topY + 3, topY + 11, 3.6, 5.8, "#475569", oCol, "#1e293b");
      if (shape !== "reflex") {
        box(g, 8, 24, topY + 9, topY + 11.5, -5.8, 5.8, "#64748b", oCol, "#1e293b");
      }
      box(g, 14, 17, topY + 5, topY + 7.5, -1.2, 1.2, oAcc, oAcc, oAcc);
    }
  }

  if (mods.grip && !isPistol) {
    const gSpec = getAttachment3DSpec(mods.grip);
    const shape = gSpec?.shape || "vert";
    const gCol = hexToCss(gSpec?.color, "#334155");
    if (shape === "bipod" || shape === "hvy_bipod") {
      box(g, 66, 94, -10, -3.5, -6.2, -3.4, "#475569", gCol, "#0f172a");
      box(g, 66, 94, -10, -3.5, 3.4, 6.2, "#475569", gCol, "#0f172a");
    } else if (shape === "angled" || shape === "se5") {
      box(g, 58, 82, -13, -4, -4.4, 4.4, "#475569", gCol, "#0f172a");
      box(g, 62, 74, -18, -11, -4.2, 4.2, gCol, "#1e293b", "#0f172a");
    } else if (shape === "stubby") {
      box(g, 64, 74, -17, -4, -4.4, 4.4, "#475569", gCol, "#0f172a");
    } else {
      box(g, 63, 75, -24, -4, -4.2, 4.2, "#475569", gCol, "#0f172a");
      box(g, 64, 74, -26, -22, -4.8, 4.8, "#64748b", gCol, "#0f172a");
    }
  }

  if (mods.stock && !isPistol) {
    const sSpec = getAttachment3DSpec(mods.stock);
    const shape = sSpec?.shape || "tac";
    const sCol = hexToCss(sSpec?.color, "#334155");
    if (shape === "fold" || shape === "skel") {
      box(g, -62, -24, 5, 11, -4.4, 4.4, "#64748b", sCol, "#0f172a");
      box(g, -62, -24, -10, -5, -4.0, 4.0, sCol, "#1e293b", "#0f172a");
      box(g, -66, -60, -12, 13, -5.5, 5.5, "#1e293b", "#0f172a", "#020617");
    } else {
      box(g, -66, -24, -12, 14, -6.8, 6.8, "#475569", sCol, "#0f172a");
      if (shape === "cheek" || shape === "prs") {
        box(g, -56, -32, 14, 18.5, -5.6, 5.6, "#64748b", "#334155", "#0f172a");
      }
      box(g, -68, -62, -14, 15, -7.2, 7.2, "#1e293b", "#0f172a", "#020617");
    }
  }

  if (mods.laser) {
    const lSpec = getAttachment3DSpec(mods.laser);
    const lCol = hexToCss(lSpec?.color, "#334155");
    const beamCss = hexToCss(lSpec?.beam, "#22c55e");
    const lx0 = isPistol ? 34 : 66;
    const ly0 = isPistol ? -6 : 2;
    const len = lSpec?.shape === "peq" || lSpec?.shape === "range" ? 26 : 22;
    box(g, lx0, lx0 + len, ly0, ly0 + 7.5, -12, -7.2, "#475569", lCol, "#0f172a");
    box(g, lx0 + len - 1, lx0 + len + 2.8, ly0 + 1.5, ly0 + 6, -10.8, -8.2, beamCss, beamCss, beamCss);
  }
}

function renderWeaponModel(g, id, rawWeaponId, equippedMods) {
  if (id === "frag") {
    drawBlockyRightHand(g, -2, -24);
    box(g, 14, 44, -6, 26, -12, 12, "#4d7c0f", "#3f6212", "#365314");
    for (let gy = -2; gy <= 20; gy += 7) {
      box(g, 13.4, 44.6, gy, gy + 2.2, -12.3, 12.3, "#365314", "#1a2e05", "#1a2e05");
    }
    box(g, 13.4, 44.6, 13, 17.5, -12.5, 12.5, "#facc15", "#eab308", "#a16207");
    box(g, 22, 36, 26, 35, -6, 6, "#64748b", "#475569", "#1e293b");
    box(g, 36, 46, 8, 33, -4, 4, "#94a3b8", "#64748b", "#334155");
    box(g, 12, 22, 27, 36, -13, -7, "#e2e8f0", "#cbd5e1", "#94a3b8");
    return;
  }
  if (id === "smoke") {
    drawBlockyRightHand(g, -2, -24);
    box(g, 16, 42, -10, 32, -10, 10, "#64748b", "#475569", "#1e293b");
    box(g, 15.5, 42.5, 10, 19, -10.4, 10.4, "#f8fafc", "#e2e8f0", "#cbd5e1");
    box(g, 15.5, 42.5, 22, 26, -10.4, 10.4, "#38bdf8", "#0284c7", "#0369a1");
    box(g, 22, 36, 32, 40, -5.5, 5.5, "#94a3b8", "#64748b", "#334155");
    box(g, 36, 45, 14, 38, -3.8, 3.8, "#cbd5e1", "#94a3b8", "#475569");
    box(g, 12, 21, 33, 41, -11, -6, "#fde047", "#facc15", "#ca8a04");
    return;
  }
  if (id === "flash") {
    drawBlockyRightHand(g, -2, -24);
    box(g, 16, 42, -8, 30, -9.5, 9.5, "#cbd5e1", "#94a3b8", "#475569");
    box(g, 15.5, 42.5, 16, 22, -10, 10, "#fde047", "#eab308", "#a16207");
    box(g, 15.5, 42.5, -2, 4, -10, 10, "#38bdf8", "#0284c7", "#0369a1");
    box(g, 20, 26, 7, 13, -10.2, -9.5, "#0f172a", "#0f172a", "#0f172a");
    box(g, 31, 37, 7, 13, -10.2, -9.5, "#0f172a", "#0f172a", "#0f172a");
    box(g, 22, 36, 30, 38, -5.5, 5.5, "#475569", "#334155", "#0f172a");
    box(g, 36, 44, 14, 36, -3.8, 3.8, "#94a3b8", "#64748b", "#334155");
    box(g, 12, 21, 31, 39, -11, -6, "#f8fafc", "#cbd5e1", "#94a3b8");
    return;
  }

  const st = getWeaponStyle(rawWeaponId, id);
  const [bTop, bSide, bBack] = st.pal.body;
  const [fTop, fSide, fBack] = st.pal.furn;
  const acc = st.pal.acc;
  const dL = st.barrelDelta;
  const arch = st.arch;

  if (id === "pistol") {
    const up = String(rawWeaponId || "").toUpperCase();
    const isRevolver = up === "P12" || up === "P16" || arch === 1;
    const isDeagle = up === "P10" || arch === 2;
    const isAutoPistol = up === "P07" || up === "P17" || arch === 3;
    if (isRevolver) {
      box(g, -18, 4, -34, -4, -4.8, 4.8, "#92400e", "#78350f", "#451a03");
      drawTriggerGuard(g, 6, 22, -2);
      drawBlockyRightHand(g, -4, -22);
      box(g, -10, 38, -2, 13, -5, 5, bTop, bSide, bBack);
      box(g, 12, 34, 0, 15, -9.4, 9.4, "#cbd5e1", "#94a3b8", "#475569");
      box(g, 15, 31, 5, 8, -9.8, -9.2, "#475569", "#334155", "#1e293b");
      box(g, 36, 82, 5, 13, -3.6, 3.6, bTop, bSide, bBack);
      box(g, 36, 80, 13, 16, -2.2, 2.2, "#94a3b8", "#64748b", "#334155");
      box(g, 74, 80, 16, 19.5, -1.5, 1.5, acc, acc, acc);
      drawPaperdollAttachments(g, id, equippedMods, 82);
      return;
    }
    if (isDeagle) {
      const endX = 82;
      box(g, -14, 10, -34, -2, -6, 6, "#334155", "#1e293b", "#0f172a");
      drawTriggerGuard(g, 12, 28, -4);
      drawBlockyRightHand(g, -4, -22);
      box(g, -14, endX, -4, 4, -6.2, 6.2, bSide, bBack, "#0f172a");
      box(g, -16, endX, 4, 19, -7.2, 7.2, "#e2e8f0", "#cbd5e1", "#64748b");
      drawEjectionPort(g, 20, 40, 10, 18, -7.2);
      box(g, 62, 78, 12, 18, -7.6, 7.6, "#1e293b", "#0f172a", "#020617");
      box(g, endX - 6, endX - 2, 19, 22, -1.6, 1.6, acc, acc, acc);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    const endX = (isAutoPistol ? 78 : 70) + Math.round(dL * 0.5);
    box(g, -14, 8, -32, -2, -5.2, 5.2, fTop, fSide, fBack);
    drawTriggerGuard(g, 10, 26, -4);
    drawBlockyRightHand(g, -4, -22);
    box(g, -14, endX - 6, -4, 3, -5.6, 5.6, bTop, bSide, bBack);
    box(g, -16, endX, 3, 15 + st.receiverTall, -6.2, 6.2, fTop, bTop, bSide);
    drawEjectionPort(g, 18, 36, 8, 14, -6.2);
    for (let sx = -10; sx <= 6; sx += 5) {
      box(g, sx, sx + 2, 5, 13, -6.5, -6.0, "#1e293b", "#0f172a", "#0f172a");
    }
    if (isAutoPistol) box(g, 38, 48, -18, -4, -3.6, 3.6, "#1e293b", "#0f172a", "#020617");
    box(g, endX, endX + 5, 5, 11, -3.2, 3.2, "#475569", "#334155", "#0f172a");
    box(g, -14, -10, 15, 18, -3.5, 3.5, "#334155", "#1e293b", acc);
    box(g, endX - 8, endX - 3, 15, 18.5, -1.6, 1.6, acc, acc, acc);
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "smg") {
    if (arch === 1) {
      const endX = 96;
      box(g, -36, 78, -10, 14, -7.8, 7.8, fTop, fSide, fBack);
      box(g, -30, 70, -4, 8, -8.2, -7.6, bSide, bBack, "#0f172a");
      drawHandguardVents(g, 36, 72, 2, 7, -7.8);
      box(g, 76, endX, 2, 10, -3.6, 3.6, "#475569", "#334155", "#0f172a");
      drawMuzzleBrake(g, endX - 4, 6, 4.0);
      drawTriggerGuard(g, 6, 22, -10);
      box(g, -14, 4, -28, -10, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -10, -24);
      if (!equippedMods?.optic) {
        box(g, 18, 44, 20, 28, -5, 5, "#334155", "#1e293b", "#0f172a");
        box(g, 28, 32, 23, 25, -1, 1, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    if (arch === 2) {
      const endX = 104;
      box(g, 76, endX, -2, 6, -3.8, 3.8, bSide, bBack, "#0f172a");
      drawMuzzleBrake(g, endX - 4, 2, 4.2);
      box(g, 34, 62, -24, 2, -7.5, 7.5, fTop, fSide, fBack);
      box(g, -18, 76, 0, 16, -8, 8, bTop, bSide, bBack);
      drawPicatinnyRail(g, -12, 70, 16, 3.4);
      drawEjectionPort(g, 12, 32, 6, 13, -8);
      box(g, -46, -18, 4, 12, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
      drawTriggerGuard(g, 2, 18, -2);
      box(g, -16, 0, -28, -2, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -10, -24);
      if (!equippedMods?.optic) {
        box(g, 10, 30, 19, 24, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
        box(g, 18, 21, 21, 23, -1, 1, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    const endX = 108 + dL;
    box(g, 82, endX, 2, 10, -3.5, 3.5, bSide, bBack, "#0f172a");
    drawMuzzleBrake(g, endX - 4, 6, 4.0);
    box(g, 46, 84, -4, 14, -7.2, 7.2, fTop, fSide, fBack);
    drawHandguardVents(g, 52, 80, 1, 7, -7.2);
    box(g, -18, 48, -6, 16 + st.receiverTall, -8, 8, bTop, bSide, bBack);
    drawPicatinnyRail(g, -12, 80, 16 + st.receiverTall, 3.2);
    drawEjectionPort(g, 12, 30, 5, 13, -8);
    if (arch === 3) box(g, -44, -18, 5, 11, -3.5, 3.5, "#64748b", "#475569", "#1e293b");
    else box(g, -46, -18, -5, 12, -5.5, 5.5, fTop, fSide, fBack);
    drawTriggerGuard(g, 2, 18, -6);
    box(g, -16, 0, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -10, -24);
    if (!equippedMods?.optic) {
      box(g, -10, -4, 19, 23, -4, 4, "#334155", "#1e293b", acc);
      box(g, 76, 82, 14, 21, -2.5, 2.5, "#475569", "#334155", acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "shotgun") {
    const up = String(rawWeaponId || "").toUpperCase();
    const isAutoSg = MAG_SHOTGUN_IDS.has(up);
    if (isAutoSg) {
      const endX = 136;
      box(g, 58, endX, 3, 14, -6.5, 6.5, bSide, bBack, "#0f172a");
      drawHandguardVents(g, 64, 118, 6, 11, -6.5);
      box(g, -24, 62, -6, 17, -8.5, 8.5, fTop, fSide, fBack);
      drawPicatinnyRail(g, -18, 108, 17, 3.6);
      drawEjectionPort(g, 14, 34, 6, 14, -8.5);
      box(g, -54, -24, -10, 14, -7, 7, fSide, fBack, "#0f172a");
      drawTriggerGuard(g, 0, 16, -6);
      box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
      if (!equippedMods?.optic) box(g, 6, 32, 20, 25, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    const endX = 134 + dL;
    box(g, 56, endX, 5.5, 13.5, -4.2, 4.2, bTop, bSide, bBack);
    box(g, 56, endX - 10, -2, 5.2, -3.8, 3.8, bSide, bBack, "#0f172a");
    box(g, endX - 22, endX - 15, -2.5, 14, -4.6, 4.6, "#334155", "#1e293b", "#0f172a");
    box(g, -22, 58, -6, 15 + st.receiverTall, -7.8, 7.8, bTop, bSide, bBack);
    drawPicatinnyRail(g, -14, 48, 15 + st.receiverTall, 3.2);
    drawEjectionPort(g, 14, 36, 5, 13, -7.8);
    for (let sx = 4; sx <= 28; sx += 8) {
      box(g, sx, sx + 5, -2, 8, -9.6, -7.8, "#ef4444", "#dc2626", "#facc15");
    }
    box(g, -54, -22, -10, 11, -6, 6, fTop, fSide, fBack);
    drawTriggerGuard(g, 0, 16, -6);
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, -14, -8, 18, 22, -4, 4, "#334155", "#1e293b", acc);
      box(g, endX - 10, endX - 4, 13.5, 18.5, -2, 2, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "rifle") {
    const up = String(rawWeaponId || "").toUpperCase();
    const isAk = up === "A02" || up === "A06" || up === "A15" || arch === 1;
    const isBullpup = BULLPUP_IDS.has(up) || arch === 2;
    const isScar = up.startsWith("B") || up === "A07" || arch === 3;
    if (isBullpup) {
      const endX = 128 + dL;
      box(g, 92, endX, 3, 9, -3, 3, bTop, bSide, bBack);
      drawMuzzleBrake(g, endX - 4, 6, 3.8);
      box(g, -52, 92, -6, 16, -8, 8, fTop, fSide, fBack);
      drawHandguardVents(g, 42, 86, 2, 8, -8);
      drawPicatinnyRail(g, -16, 86, 16, 3.4);
      drawEjectionPort(g, -24, -6, 5, 13, -8);
      drawTriggerGuard(g, 20, 34, -6);
      box(g, 4, 20, -28, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, 8, -24);
      if (!equippedMods?.optic) {
        box(g, -8, 62, 19, 25, -4.5, 4.5, bTop, bSide, bBack);
        box(g, 24, 28, 25, 28, -1.2, 1.2, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    if (isAk) {
      const endX = 138 + dL;
      box(g, 96, endX, 3, 8.5, -2.8, 2.8, "#475569", "#334155", "#0f172a");
      drawMuzzleBrake(g, endX - 4, 5.8, 3.8);
      box(g, 56, 110, 9, 14, -3.2, 3.2, "#64748b", "#475569", "#1e293b");
      box(g, 116, 124, 8.5, 19, -2.2, 2.2, "#334155", "#1e293b", "#0f172a");
      box(g, 52, 96, -2, 11.5, -7.2, 7.2, "#b45309", "#92400e", "#78350f");
      box(g, 56, 92, 4, 7, -7.6, -7.0, "#78350f", "#451a03", "#451a03");
      box(g, -22, 54, -5, 15, -7.8, 7.8, bTop, bSide, bBack);
      box(g, -18, 48, 15, 17.5, -6.2, 6.2, bSide, bBack, "#0f172a");
      drawEjectionPort(g, 14, 34, 6, 13, -7.8);
      box(g, -56, -22, -12, 10, -5.8, 5.8, "#92400e", "#78350f", "#451a03");
      drawTriggerGuard(g, 0, 16, -5);
      box(g, -18, -2, -28, -5, -4.8, 4.8, "#78350f", "#451a03", "#291202");
      drawBlockyRightHand(g, -12, -24);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    if (isScar) {
      const endX = 142 + dL;
      box(g, 104, endX, 3, 10, -3.2, 3.2, "#475569", "#334155", "#0f172a");
      drawMuzzleBrake(g, endX - 4, 6.5, 4.2);
      box(g, -22, 106, -5, 19, -8.5, 8.5, fTop, fSide, fBack);
      drawHandguardVents(g, 58, 100, 3, 10, -8.5);
      drawPicatinnyRail(g, -16, 102, 19, 3.6);
      drawEjectionPort(g, 14, 34, 7, 15, -8.5);
      box(g, -56, -22, -4, 15, -6.5, 6.5, fTop, fSide, fBack);
      box(g, -58, -42, -16, -4, -6.5, 6.5, fSide, fBack, "#0f172a");
      drawTriggerGuard(g, 0, 16, -5);
      box(g, -18, -2, -30, -5, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
      if (!equippedMods?.optic) {
        box(g, 8, 34, 22, 26, -5, 5, "#334155", "#1e293b", "#0f172a");
        box(g, 18, 22, 26, 29, -1.2, 1.2, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    const endX = 136 + dL;
    box(g, 102, endX - 4, 3, 9, -2.8, 2.8, bTop, bSide, bBack);
    drawMuzzleBrake(g, endX - 6, 6, 3.8);
    box(g, 104, 110, 9, 19.5, -2.2, 2.2, "#475569", "#334155", "#1e293b");
    box(g, 105, 108, 18, 21, -1.2, 1.2, acc, acc, acc);
    box(g, 52, 104, -3, 13.5, -7.2, 7.2, fTop, fSide, fBack);
    drawHandguardVents(g, 56, 98, 2, 8, -7.2);
    box(g, -22, 54, 3, 16 + st.receiverTall, -8.2, 8.2, bTop, bSide, bBack);
    box(g, -20, 52, -6, 3, -7.6, 7.6, fSide, bSide, bBack);
    box(g, 26, 48, -11, -3, -6.2, 6.2, bSide, bBack, "#0f172a");
    drawEjectionPort(g, 14, 34, 6, 13, -8.2);
    drawPicatinnyRail(g, -18, 100, 16 + st.receiverTall, 3.4);
    box(g, -54, -22, 2, 11, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
    box(g, -62, -34, -10, 12, -6.2, 6.2, fTop, fSide, fBack);
    drawTriggerGuard(g, 0, 16, -6);
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, -12, -4, 19, 24, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
      box(g, -9, -6, 23, 25, -1.2, 1.2, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "lmg") {
    const lmgType = arch % 3;
    const endX = 140 + dL;
    if (lmgType === 2) {
      box(g, 60, endX, 7, 12, -6, -1, "#64748b", "#475569", "#1e293b");
      box(g, 60, endX, 7, 12, 1, 6, "#64748b", "#475569", "#1e293b");
      box(g, 60, endX, 1, 6, -3, 3, "#475569", "#334155", "#0f172a");
      box(g, 100, 112, 0, 14, -7.5, 7.5, "#334155", "#1e293b", "#0f172a");
      box(g, 18, 56, 19, 26, -7, 7, "#334155", "#1e293b", "#0f172a");
      box(g, -26, 62, -8, 19, -11, 11, bTop, bSide, bBack);
      drawBlockyRightHand(g, -12, -24);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }
    box(g, 102, endX, 3, 10, -3.5, 3.5, bTop, bSide, bBack);
    drawMuzzleBrake(g, endX - 4, 6.5, 4.4);
    if (lmgType === 1) {
      box(g, 92, 124, -6, 2, -5.5, 5.5, "#1e293b", "#0f172a", "#020617");
    } else {
      box(g, 52, 82, 18, 25, -2.5, 2.5, "#334155", "#1e293b", "#0f172a");
    }
    box(g, 54, 104, -4, 14, -8.5, 8.5, bSide, bBack, "#0f172a");
    drawHandguardVents(g, 58, 98, 2, 9, -8.5);
    box(g, -24, 56, -7, 19 + st.receiverTall, -9.5, 9.5, bTop, bSide, bBack);
    drawPicatinnyRail(g, -18, 50, 19 + st.receiverTall, 3.8);
    drawEjectionPort(g, 14, 34, 8, 16, -9.5);
    box(g, -54, -24, -10, 14, -7, 7, fTop, fSide, fBack);
    drawTriggerGuard(g, 0, 16, -7);
    box(g, -18, -2, -30, -7, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, 2, 26, 22, 26, -6, 6, "#475569", "#334155", "#1e293b");
      box(g, 12, 15, 26, 28, -1, 1, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "sniper") {
    const snType = arch % 3;
    const endX = 164 + dL;
    if (snType === 1) {
      box(g, 92, endX - 16, 3, 12, -4.2, 4.2, bTop, bSide, bBack);
      box(g, endX - 18, endX + 4, 0, 15, -8, 8, "#334155", "#1e293b", "#0f172a");
      box(g, endX - 12, endX - 4, 3, 12, -8.4, 8.4, "#0f172a", "#020617", "#020617");
      box(g, -52, 94, -6, 15, -8.5, 8.5, fTop, fSide, fBack);
      drawHandguardVents(g, 48, 88, 3, 9, -8.5);
      drawPicatinnyRail(g, -20, 88, 15, 3.4);
      drawEjectionPort(g, 8, 28, 5, 12, -8.5);
      drawTriggerGuard(g, 0, 16, -6);
      box(g, -16, -2, -28, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
    } else if (snType === 2) {
      box(g, 96, endX - 6, 4, 10, -3, 3, "#475569", "#334155", "#0f172a");
      drawMuzzleBrake(g, endX - 8, 7, 4.6);
      box(g, 42, 102, -3, 12, -6.5, 6.5, bTop, bSide, bBack);
      drawHandguardVents(g, 48, 96, 2, 8, -6.5);
      box(g, -22, 44, -6, 14, -7, 7, fTop, fSide, fBack);
      drawPicatinnyRail(g, -18, 96, 14, 3.2);
      drawEjectionPort(g, 8, 26, 5, 11, -7);
      box(g, -56, -22, 4, 11, -5, 5, bSide, bBack, "#0f172a");
      box(g, -56, -46, -12, 4, -5, 5, bSide, bBack, "#0f172a");
      box(g, -56, -22, -12, -7, -4, 4, "#334155", "#1e293b", "#0f172a");
      drawTriggerGuard(g, -2, 14, -6);
      drawBlockyRightHand(g, -14, -24);
    } else {
      box(g, 100, endX - 10, 4, 10, -3, 3, bTop, bSide, bBack);
      drawMuzzleBrake(g, endX - 12, 7, 4.5);
      box(g, 92, 118, -6, 0, -6.5, 6.5, "#334155", "#1e293b", "#0f172a");
      box(g, 40, 102, -5, 11, -6.5, 6.5, fTop, fSide, fBack);
      box(g, -22, 44, -8, 13 + st.receiverTall, -7.5, 7.5, fTop, fSide, fBack);
      drawEjectionPort(g, 6, 24, 4, 11, -7.5);
      box(g, -56, -22, -12, 10, -6, 6, fSide, fBack, "#0f172a");
      drawTriggerGuard(g, -2, 14, -8);
      drawBlockyRightHand(g, -14, -24);
    }
    if (!equippedMods?.optic) {
      box(g, 2, 10, 15, 22, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, 44, 52, 15, 22, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, -8, 76, 21, 34, -6.5, 6.5, "#475569", "#334155", "#1e293b");
      box(g, 66, 86, 19.5, 35.5, -8, 8, "#64748b", "#475569", "#1e293b");
      box(g, 24, 34, 34, 38, -3, 3, "#64748b", "#475569", "#1e293b");
      box(g, -10, -8, 23, 32, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#38bdf8");
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "gl") {
    const up = String(rawWeaponId || "").toUpperCase();
    if (SIDEARM_GL_IDS.has(up)) {
      const isWood = up === "P13";
      box(g, 16, 78, 2, 16, -7.2, 7.2, "#475569", "#334155", "#0f172a");
      box(g, 74, 80, 1, 17, -7.8, 7.8, "#1e293b", "#0f172a", "#020617");
      if (isWood) {
        box(g, 18, 54, -4, 4, -7.6, 7.6, "#92400e", "#78350f", "#451a03");
        box(g, -20, 12, -30, 6, -5.5, 5.5, "#92400e", "#78350f", "#451a03");
      } else {
        box(g, 18, 58, -5, 4, -7.5, 7.5, "#334155", "#1e293b", "#0f172a");
        box(g, 42, 54, -20, -4, -4.2, 4.2, "#334155", "#1e293b", "#0f172a");
        box(g, -16, 4, -30, -2, -5.2, 5.2, "#334155", "#1e293b", "#0f172a");
      }
      box(g, -14, 20, -2, 15, -7.0, 7.0, bTop, bSide, bBack);
      box(g, 18, 28, 16, 20, -2.5, 2.5, "#eab308", "#ca8a04", "#854d0e");
      drawTriggerGuard(g, 2, 16, -2);
      drawBlockyRightHand(g, -6, -22);
      return;
    }

    const isRev = REVOLVER_GL_IDS.has(up);
    box(g, 62, 118, 2, 15, -7, 7, "#475569", "#334155", "#0f172a");
    box(g, 114, 120, 1, 16, -7.8, 7.8, "#1e293b", "#0f172a", "#020617");
    box(g, 70, 82, -20, 2, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
    if (isRev) {
      box(g, 6, 62, -14, 24, -19, 19, "#334155", "#1e293b", "#0f172a");
      box(g, 10, 58, -10, 20, -20.2, -19, "#475569", "#334155", "#1e293b");
      [-8, 3, 14].forEach((cy) => {
        box(g, 14, 54, cy, cy + 5, -20.8, -19.2, "#facc15", "#eab308", "#854d0e");
      });
      drawPicatinnyRail(g, 62, 110, 15, 4.2);
    } else {
      box(g, 10, 60, -10, 22, -16, 16, "#334155", "#1e293b", "#0f172a");
      box(g, 14, 56, -4, 16, -17.5, -16, "#eab308", "#ca8a04", "#854d0e");
    }
    box(g, -22, 12, -4, 16, -8, 8, fTop, fSide, fBack);
    box(g, -54, -22, -6, 12, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
    drawTriggerGuard(g, -2, 12, -4);
    box(g, -18, -2, -28, -4, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    box(g, 20, 44, isRev ? 24 : 22, isRev ? 31 : 29, -5, 5, "#475569", "#334155", "#1e293b");
    box(g, 30, 34, isRev ? 26 : 24, isRev ? 29 : 27, -1.2, 1.2, "#ef4444", "#ef4444", "#ef4444");
    return;
  }

  if (arch % 2 === 1) {
    box(g, 104, 138, 1, 17, -10, 10, "#4d7c0f", "#3f6212", "#365314");
    box(g, 134, 148, 4, 14, -6, 6, "#ef4444", "#dc2626", "#991b1b");
    box(g, -46, 106, 3, 15, -7, 7, "#475569", "#334155", "#1e293b");
    box(g, 2, 62, 1, 17, -9, 9, "#92400e", "#78350f", "#451a03");
    box(g, -56, -44, 0, 18, -10, 10, "#334155", "#1e293b", "#0f172a");
    box(g, -18, -4, -28, 2, -5, 5, "#92400e", "#78350f", "#451a03");
    drawBlockyRightHand(g, -10, -24);
    return;
  }

  box(g, 114, 134, 0, 16, -8, 8, "#ef4444", "#dc2626", "#991b1b");
  box(g, 120, 126, -0.5, 16.5, -8.4, 8.4, "#fde047", "#facc15", "#ca8a04");
  box(g, 100, 116, -4, 20, -12, 12, bTop, bSide, bBack);
  box(g, -46, 102, -3, 19, -11, 11, fTop, fSide, fBack);
  box(g, -54, -44, -4, 20, -12, 12, bTop, bSide, "#0f172a");
  box(g, 20, 48, 8, 22, -18, -11, "#475569", "#334155", "#1e293b");
  box(g, 18.5, 20, 11, 19, -16.5, -12.5, "#7dd3fc", "#38bdf8", "#38bdf8");
  box(g, 42, 56, -24, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  box(g, -18, -4, -28, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  drawBlockyRightHand(g, -10, -24);
}

function drawMagVoxel(g, modelId, rawWeaponId, equippedMods, dx = 0, dy = 0, dz = 0, beltFeedPhase = 0, hideBelt = false) {
  const st = getWeaponStyle(rawWeaponId, modelId);
  const [fTop, fSide, fBack] = st.pal.furn;
  const up = String(rawWeaponId || "").toUpperCase();
  const arch = st.arch;
  const mSpec = equippedMods?.mag ? getAttachment3DSpec(equippedMods.mag) : null;
  const modMag = equippedMods?.mag ? String(equippedMods.mag).toLowerCase() : "";
  const magShape = mSpec?.shape || (modMag.includes("drum") ? "drum" : (modMag ? "ext" : ""));
  const isDrum = magShape === "drum" || modMag.includes("drum") || modMag.includes("03") || modMag.includes("04");
  const isDual = magShape === "dual";
  const isQuad = magShape === "casket";
  const isApMag = magShape === "ap_ext";
  const isQuick = magShape === "quick";

  if (modelId === "pistol") {
    const ext = modMag ? 10 : (up === "P07" || up === "P17" || arch === 3 ? 10 : 0);
    box(g, -12 + dx, 6 + dx, -36 - ext + dy, -8 + dy, -4.4 + dz, 4.4 + dz, "#475569", "#334155", "#0f172a");
    box(g, -13 + dx, 7 + dx, -38 - ext + dy, -34 - ext + dy, -5.0 + dz, 5.0 + dz, "#64748b", "#475569", "#1e293b");
    return;
  }

  if (modelId === "smg") {
    if (arch === 1) {
      box(g, -10 + dx, 68 + dx, 14 + dy, 20 + dy, -6.5 + dz, 6.5 + dz, "rgba(250, 204, 21, 0.82)", "rgba(202, 138, 4, 0.76)", "#713f12");
      return;
    }
    if (isDrum) {
      box(g, 30 + dx, 54 + dx, -30 + dy, -4 + dy, -14 + dz, 14 + dz, "#334155", "#1e293b", "#0f172a");
      return;
    }
    const mh = (arch === 2 || arch === 3 || modMag) ? 44 : 36;
    box(g, 38 + dx, 52 + dx, -mh + dy, -4 + dy, -4.2 + dz, 4.2 + dz, "#475569", "#334155", "#0f172a");
    box(g, 37 + dx, 53 + dx, -mh - 3 + dy, -mh + dy, -4.8 + dz, 4.8 + dz, "#64748b", "#475569", "#1e293b");
    return;
  }

  if (modelId === "shotgun") {
    if (MAG_SHOTGUN_IDS.has(up)) {
      box(g, 24 + dx, 46 + dx, -34 + dy, -4 + dy, -6 + dz, 6 + dz, "#334155", "#1e293b", "#0f172a");
      box(g, 23 + dx, 47 + dx, -37 + dy, -33 + dy, -6.4 + dz, 6.4 + dz, "#64748b", "#475569", "#1e293b");
    }
    return;
  }

  if (modelId === "lmg") {
    const lmgType = arch % 3;
    if (lmgType === 1 || isDrum) {
      box(g, 24 + dx, 52 + dx, -34 + dy, -4 + dy, -15 + dz, 15 + dz, "#334155", "#1e293b", "#0f172a");
    } else {
      box(g, 20 + dx, 56 + dx, -32 + dy, -4 + dy, -13 + dz, 8 + dz, fTop, fSide, fBack);
      if (!hideBelt) {
        const frac = ((beltFeedPhase % 1) + 1) % 1;
        for (let i = 0; i < 5; i++) {
          const t = (i + frac) / 5;
          const by = lerp(-4, 15, t);
          const bz = lerp(-12, -7.5, t);
          box(g, 24 + dx, 42 + dx, by + dy, by + 3.2 + dy, bz - 2.2 + dz, bz + 2.2 + dz, "#fde047", "#eab308", "#a16207");
          box(g, 41 + dx, 47 + dx, by + 0.4 + dy, by + 2.8 + dy, bz - 1.5 + dz, bz + 1.5 + dz, "#fb923c", "#ea580c", "#9a3412");
        }
      }
    }
    return;
  }

  if (modelId === "sniper") {
    const ext = modMag ? 10 : 0;
    box(g, 18 + dx, 42 + dx, -26 - ext + dy, -6 + dy, -5 + dz, 5 + dz, "#334155", "#1e293b", "#0f172a");
    box(g, 17 + dx, 43 + dx, -29 - ext + dy, -25 - ext + dy, -5.5 + dz, 5.5 + dz, "#64748b", "#475569", "#1e293b");
    return;
  }

  const isAk = up === "A02" || up === "A06" || up === "A15" || arch === 1;
  const isBullpup = BULLPUP_IDS.has(up) || arch === 2;
  if (isDrum && !isBullpup) {
    box(g, 26 + dx, 48 + dx, -32 + dy, -6 + dy, -15 + dz, 15 + dz, "#334155", "#1e293b", "#0f172a");
    return;
  }
  const ext = (magShape === "ext" || isQuad || isApMag) ? 10 : 0;
  const zW = isQuad ? 7.2 : 4.6;
  if (isBullpup) {
    box(g, -46 + dx, -26 + dx, -34 - ext + dy, -4 + dy, -zW + dz, zW + dz, "#334155", "#1e293b", "#0f172a");
  } else if (isAk) {
    box(g, 30 + dx, 48 + dx, -22 + dy, -4 + dy, -zW + dz, zW + dz, "#92400e", "#78350f", "#451a03");
    box(g, 36 + dx, 54 + dx, -38 - ext + dy, -20 + dy, -zW + dz, zW + dz, "#78350f", "#451a03", "#291202");
  } else {
    box(g, 28 + dx, 46 + dx, -34 - ext + dy, -4 + dy, -zW + dz, zW + dz, "#475569", "#334155", "#1e293b");
    box(g, 31 + dx, 43 + dx, -28 - ext + dy, -10 + dy, -zW - 0.4 + dz, -zW + 0.2 + dz, "#64748b", "#475569", "#1e293b");
    box(g, 27 + dx, 47 + dx, -37 - ext + dy, -33 - ext + dy, -zW - 0.6 + dz, zW + 0.6 + dz, isQuick ? "#38bdf8" : "#64748b", "#334155", "#0f172a");
    if (isDual) {
      box(g, 28 + dx, 46 + dx, -36 + dy, -8 + dy, -13.5 + dz, -6.2 + dz, "#334155", "#1e293b", "#0f172a");
      box(g, 31 + dx, 43 + dx, -22 + dy, -16 + dy, -13.8 + dz, 4.8 + dz, "#64748b", "#475569", "#1e293b");
    }
    if (isApMag) {
      box(g, 27.5 + dx, 46.5 + dx, -26 - ext + dy, -22 - ext + dy, -zW - 0.5 + dz, zW + 0.5 + dz, "#f59e0b", "#d97706", "#92400e");
    }
  }
}

function drawDynamicMagazine(ctx, modelId, rawWeaponId, equippedMods, spec, scale, reloadProg, isReloading, isTopPass, reloadType = "", reloadVariant = 1) {
  if (THROWABLE_IDS.has(modelId)) return;
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  const anchors = getWeaponAnimAnchors(modelId, rawWeaponId, rt);
  if (anchors.noMag) return;
  if (Boolean(anchors.topMag) !== Boolean(isTopPass)) return;

  let dx = 0, dy = 0, dz = 0, alpha = 1;
  let hideBelt = false;
  if (isReloading) {
    const p = clamp01(reloadProg);
    if (rt === "belt_lmg") {
      hideBelt = p < 0.72;
      if (p >= 0.20 && p < 0.34) {
        const t = (p - 0.20) / 0.14;
        dy = -t * 58;
        alpha = 1 - t * 0.85;
      } else if (p >= 0.34 && p < 0.40) {
        return;
      } else if (p >= 0.40 && p < 0.52) {
        const t = (p - 0.40) / 0.12;
        const ease = 1 - Math.pow(1 - t, 2);
        dy = -(1 - ease) * 58;
      }
    } else if (reloadVariant === 3) {
      // 變體 3：近戰側傾撞匣快換（新匣直接頂落舊匣）
      const dir = anchors.topMag ? 1 : -1;
      if (p >= 0.14 && p < 0.34) {
        const t = (p - 0.14) / 0.20;
        dy = dir * t * 68;
        dx = -t * 14;
        dz = t * 12;
        alpha = 1 - t * 0.88;
      } else if (p >= 0.34 && p < 0.42) {
        return;
      } else if (p >= 0.42 && p < 0.64) {
        const t = (p - 0.42) / 0.22;
        const ease = 1 - Math.pow(1 - t, 3);
        dy = dir * (1 - ease) * 58;
        dx = (1 - ease) * 10;
      }
    } else if (reloadVariant === 2) {
      // 變體 2：戰術甩匣快換（快速甩出、更俐落直插）
      const dir = anchors.topMag ? 1 : -1;
      if (p >= 0.08 && p < 0.26) {
        const t = (p - 0.08) / 0.18;
        dy = dir * t * 76;
        dx = t * 18;
        dz = -t * 14;
        alpha = 1 - t * 0.9;
      } else if (p >= 0.26 && p < 0.36) {
        return;
      } else if (p >= 0.36 && p < 0.58) {
        const t = (p - 0.36) / 0.22;
        const ease = 1 - Math.pow(1 - t, 3);
        dy = dir * (1 - ease) * 68;
        dx = -(1 - ease) * 6;
      }
    } else {
      const dir = anchors.topMag ? 1 : -1;
      if (p < 0.14) {
        // 尚未拔出
      } else if (p < 0.36) {
        const t = (p - 0.14) / 0.22;
        dy = dir * t * 62;
        dx = -t * 10;
        alpha = 1 - t * 0.85;
      } else if (p < 0.46) {
        return;
      } else if (p < 0.70) {
        const t = (p - 0.46) / 0.24;
        const ease = 1 - Math.pow(1 - t, 2);
        dy = dir * (1 - ease) * 62;
        dx = -(1 - ease) * 8;
      }
    }
  }

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(-spec.grip.x * scale, -spec.grip.y * scale);
  ctx.scale(scale, scale);
  drawMagVoxel(ctx, modelId, rawWeaponId, equippedMods, dx, dy, dz, fxState.beltFeedPhase, hideBelt);
  ctx.restore();
}

// ── 2D 備援：彈鏈機槍四段開蓋＋左手「扶彈鏈上供彈槽」視覺 ──
function drawBeltLmgCoverAndChain(ctx, reloadProg, isReloading) {
  if (!isReloading) return;
  const p = clamp01(reloadProg);
  let openAmt = 0;
  if (p < 0.20) openAmt = p / 0.20;
  else if (p < 0.70) openAmt = 1;
  else if (p < 0.84) openAmt = 1 - (p - 0.70) / 0.14;
  else openAmt = 0;

  if (openAmt > 0.02) {
    box(ctx, -6, 48, 17, 20.5, -8.5, 8.5, "#0f172a", "#020617", "#020617");
    const liftY = openAmt * 38;
    const shiftX = openAmt * 22;
    box(ctx, -18 + shiftX, 46 + shiftX * 0.35, 19 + liftY * 0.45, 25 + liftY, -9, 9, "#64748b", "#475569", "#1e293b");
  }

  if (p >= 0.50 && p <= 0.76) {
    const liftT = clamp01((p - 0.50) / 0.18);
    const ease = 1 - Math.pow(1 - liftT, 2);
    const yBase = lerp(-6, 17.5, ease);
    const zPull = lerp(-24, -2, ease);
    for (let i = 0; i < 6; i++) {
      const bx = 4 + i * 7.2;
      const sag = (1 - ease) * Math.sin((i / 5) * Math.PI) * 5;
      box(ctx, bx, bx + 4.8, yBase - sag, yBase + 4.0 - sag, zPull - 5.5, zPull + 5.0, "#facc15", "#eab308", "#a16207");
      box(ctx, bx + 1.2, bx + 3.6, yBase + 0.7 - sag, yBase + 3.3 - sag, zPull + 4.0, zPull + 7.5, "#fb923c", "#ea580c", "#9a3412");
    }
  }
}

function drawDynamicLeftHandAndAction(
  ctx, modelId, rawWeaponId, spec, scale, reloadProg, isReloading, pumpSlide, now,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480, reloadType = "",
  reloadVariant = 1, quadLoadActive = false
) {
  if (THROWABLE_IDS.has(modelId)) return;
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  const anchors = getWeaponAnimAnchors(modelId, rawWeaponId, rt);
  const isPumpSg = isPumpShotgunId(modelId, rawWeaponId, rt);
  const st = getWeaponStyle(rawWeaponId, modelId);
  const [fTop, fSide, fBack] = st.pal.furn;

  ctx.save();
  ctx.translate(-spec.grip.x * scale, -spec.grip.y * scale);
  ctx.scale(scale, scale);

  if (rt === "belt_lmg") {
    drawBeltLmgCoverAndChain(ctx, reloadProg, isReloading);
  }

  if (isPumpSg && modelId === "shotgun") {
    const pullBack = clamp01(pumpSlide) * 28;
    box(ctx, 64 - pullBack, 102 - pullBack, -5.5, 6.2, -7.4, 7.4, fTop, fSide, fBack);
    for (let rx = 68; rx <= 94; rx += 8) {
      box(ctx, rx - pullBack, rx + 3 - pullBack, -4, 4, -7.8, -7.2, "#1e293b", "#0f172a", "#0f172a");
    }
  }

  const rest = anchors.restHand;
  let hx = rest.x;
  let hy = rest.y;
  let hz = rest.z;
  let showShellInHand = false;
  let showQuadBundle = false;
  let shellColor = "#ef4444";
  let boltSlide = 0;

  if (!isReloading) {
    if (isPumpSg) {
      hx = rest.x - clamp01(pumpSlide) * 28;
      hy = rest.y - clamp01(pumpSlide) * 3;
    }
    if (modelId !== "pistol") {
      drawBlockyLeftHand(ctx, hx, hy, hz);
    }
    ctx.restore();
    return;
  }

  const p = clamp01(reloadProg);

  if (rt === "belt_lmg") {
    const cov = anchors.coverPos || { x: 14, y: 24, z: -6 };
    const m = anchors.magPos;
    const b = anchors.boltPos;
    if (p < 0.20) {
      const t = p / 0.20;
      hx = lerp(rest.x, cov.x, t);
      hy = lerp(rest.y, cov.y + 20, t);
      hz = lerp(0, -6, t);
    } else if (p < 0.50) {
      const t = (p - 0.20) / 0.30;
      hx = lerp(cov.x, m.x, Math.min(1, t * 2));
      hy = lerp(cov.y + 8, m.y - 22, Math.sin(t * Math.PI));
      hz = -8;
    } else if (p < 0.70) {
      const t = (p - 0.50) / 0.20;
      hx = lerp(m.x - 4, 26, t);
      hy = lerp(-6, 21, t);
      hz = lerp(-18, -3, t);
    } else if (p < 0.84) {
      const t = (p - 0.70) / 0.14;
      hx = lerp(24, cov.x, t);
      hy = lerp(cov.y + 24, cov.y - 2, t);
      hz = -5;
    } else if (p < 0.94) {
      const t = Math.sin(((p - 0.84) / 0.10) * Math.PI);
      boltSlide = t;
      hx = b.x - t * 24;
      hy = b.y + 2;
      hz = -5;
    } else {
      const t = (p - 0.94) / 0.06;
      hx = lerp(b.x, rest.x, t);
      hy = lerp(b.y, rest.y, t);
      hz = lerp(-5, 0, t);
    }
  } else if (pumpReloadActive || rt === "revolver_gl" || rt === "pump_gl" || isPumpSg || (modelId === "shotgun" && anchors.noMag)) {
    const interval = Math.max(150, pumpShellIntervalMs || 480);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);
    if (quadLoadActive && modelId === "shotgun") {
      // 四發快裝（兩組雙發連推入倉）
      const half = (sub * 2) % 1;
      hx = lerp(16, 30, Math.sin(half * Math.PI));
      hy = lerp(-52, -8, Math.sin(half * Math.PI));
      showShellInHand = true;
      showQuadBundle = sub < 0.75;
    } else if (sub < 0.24) {
      const t = sub / 0.24;
      hx = lerp(22, 18, t);
      hy = lerp(-36, -54, t);
      showShellInHand = sub > 0.12;
    } else if (sub < 0.84) {
      const t = (sub - 0.24) / 0.60;
      hx = lerp(18, 28, t);
      hy = lerp(-54, -10, t);
      showShellInHand = true;
    } else {
      const t = (sub - 0.84) / 0.16;
      hx = lerp(28, 22, t);
      hy = lerp(-10, -36, t);
      showShellInHand = false;
    }
    shellColor = (modelId === "gl" || rt === "revolver_gl" || rt === "pump_gl") ? "#eab308" : "#ef4444";
  } else if (modelId === "gl" || modelId === "rocket") {
    const m = anchors.magPos;
    if (p < 0.16) {
      const t = p / 0.16;
      hx = lerp(rest.x, m.x, t);
      hy = lerp(rest.y, m.y - 10, t);
    } else if (p < 0.36) {
      const t = (p - 0.16) / 0.20;
      hx = m.x - t * 14;
      hy = m.y - 10 - t * 36;
    } else if (p < 0.76) {
      const t = (p - 0.36) / 0.40;
      hx = lerp(m.x - 24, m.x + 12, t);
      hy = lerp(m.y - 40, m.y + 2, t);
      showShellInHand = true;
      shellColor = modelId === "rocket" ? "#ef4444" : "#eab308";
    } else {
      const t = (p - 0.76) / 0.24;
      hx = lerp(m.x + 12, rest.x, t);
      hy = lerp(m.y + 2, rest.y, t);
    }
  } else {
    const m = anchors.magPos;
    const b = anchors.boltPos;
    const dir = anchors.topMag ? 1 : -1;

    if (reloadVariant === 3) {
      // 變體 3：近戰側傾撞匣快換（持新匣頂落舊匣 → 順勢插入 → 拉槍機）
      if (p < 0.14) {
        const t = p / 0.14;
        hx = lerp(rest.x, m.x + 12, t);
        hy = lerp(rest.y, m.y + dir * 32, t);
      } else if (p < 0.38) {
        const t = (p - 0.14) / 0.24;
        hx = lerp(m.x + 12, m.x - 10, Math.sin(t * Math.PI));
        hy = m.y + dir * lerp(32, 8, t);
      } else if (p < 0.64) {
        const t = (p - 0.38) / 0.26;
        const ease = 1 - Math.pow(1 - t, 3);
        hx = lerp(m.x + 8, m.x, ease);
        hy = m.y + dir * (1 - ease) * 52;
      } else if (p < 0.86) {
        const t = Math.sin(((p - 0.64) / 0.22) * Math.PI);
        boltSlide = t;
        hx = lerp(m.x, b.x - 10, t);
        hy = lerp(m.y, b.y + 2, t);
        hz = -5;
      } else {
        const t = (p - 0.86) / 0.14;
        hx = lerp(b.x - 6, rest.x, t);
        hy = lerp(b.y + 2, rest.y, t);
        hz = lerp(-5, 0, t);
      }
    } else if (reloadVariant === 2) {
      // 變體 2：戰術快換（快速甩匣＋俐落拍擊機匣釋放鈕）
      if (p < 0.24) {
        const t = p / 0.24;
        hx = lerp(rest.x, m.x - 6, t);
        hy = lerp(rest.y, m.y + dir * 48, t);
      } else if (p < 0.58) {
        const t = (p - 0.24) / 0.34;
        const ease = 1 - Math.pow(1 - t, 3);
        hx = lerp(m.x - 6, m.x, ease);
        hy = m.y + dir * (1 - ease) * 58;
      } else if (p < 0.76) {
        const t = Math.sin(((p - 0.58) / 0.18) * Math.PI);
        boltSlide = t;
        hx = lerp(m.x, b.x - 6, t);
        hy = lerp(m.y, b.y + 4, t);
        hz = -6;
      } else {
        const t = (p - 0.76) / 0.24;
        hx = lerp(b.x - 6, rest.x, t);
        hy = lerp(b.y + 4, rest.y, t);
        hz = lerp(-6, 0, t);
      }
    } else if (p < 0.14) {
      const t = p / 0.14;
      hx = lerp(rest.x, m.x, t);
      hy = lerp(rest.y, m.y, t);
    } else if (p < 0.36) {
      const t = (p - 0.14) / 0.22;
      hx = m.x - t * 10;
      hy = m.y + dir * t * 56;
    } else if (p < 0.46) {
      const t = (p - 0.36) / 0.10;
      hx = m.x - 10;
      hy = m.y + dir * (56 + Math.sin(t * Math.PI) * 10);
    } else if (p < 0.70) {
      const t = (p - 0.46) / 0.24;
      const ease = 1 - Math.pow(1 - t, 2);
      hx = lerp(m.x - 8, m.x, ease);
      hy = m.y + dir * (1 - ease) * 56;
    } else if (p < 0.78) {
      const t = (p - 0.70) / 0.08;
      hx = lerp(m.x, b.x, t);
      hy = lerp(m.y, b.y, t);
      hz = lerp(0, -4, t);
    } else if (p < 0.92) {
      const t = Math.sin(((p - 0.78) / 0.14) * Math.PI);
      boltSlide = t;
      hx = b.x - t * 22;
      hy = b.y + 2;
      hz = -4;
    } else {
      const t = (p - 0.92) / 0.08;
      hx = lerp(b.x, rest.x, t);
      hy = lerp(b.y, rest.y, t);
      hz = lerp(-4, 0, t);
    }
  }

  if (boltSlide > 0.02) {
    const b = anchors.boltPos;
    const bx = b.x - boltSlide * 20;
    box(ctx, bx - 4, bx + 10, b.y - 2, b.y + 3, -10, -6, "#cbd5e1", "#94a3b8", "#475569");
  }

  if (showShellInHand) {
    const len = modelId === "rocket" ? 28 : (modelId === "gl" ? 18 : 13);
    const rad = modelId === "rocket" ? 5.5 : (modelId === "gl" ? 5 : 3.4);
    if (showQuadBundle) {
      [
        [0, 0], [0, 7.5], [14, 0], [14, 7.5],
      ].forEach(([ox, oy]) => {
        box(ctx, hx - 2 + ox, hx + len + ox, hy + 2 + oy, hy + 2 + oy + rad * 1.8, -rad, rad, shellColor, shellColor, "#991b1b");
        box(ctx, hx - 5 + ox, hx - 1 + ox, hy + 2 + oy, hy + 2 + oy + rad * 1.8, -rad, rad, "#facc15", "#eab308", "#a16207");
      });
    } else {
      box(ctx, hx - 2, hx + len, hy + 4, hy + 4 + rad * 2, -rad, rad, shellColor, shellColor, "#991b1b");
      box(ctx, hx - 6, hx - 1, hy + 4, hy + 4 + rad * 2, -rad, rad, "#facc15", "#eab308", "#a16207");
    }
  }

  drawBlockyLeftHand(ctx, hx, hy, hz);
  ctx.restore();
}

function getWeaponCanvas(weaponId, rawWeaponId = "", equippedMods = null) {
  const rawUpper = String(rawWeaponId || "").toUpperCase();
  const modelId = (GL_WEAPON_IDS.has(rawUpper) || rawUpper.startsWith("GL")) ? "gl" : resolveWeaponModelId(weaponId);
  const uidKey = rawWeaponId || weaponId || modelId;
  const cacheKey = `v115px2d_${modelId}__${uidKey}__${makeModSignature(equippedMods)}`;

  if (spriteCache.has(cacheKey)) return spriteCache.get(cacheKey);
  if (spriteCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = spriteCache.keys().next().value;
    if (firstKey) spriteCache.delete(firstKey);
  }

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = false;
  renderWeaponModel(g, modelId, uidKey, equippedMods);

  const baseSpec = WEAPON_SPECS[modelId] || WEAPON_SPECS.rifle;
  const ejectOverride = (modelId === "rifle" && BULLPUP_IDS.has(rawUpper)) ? pObj(-16, 10, -8) : baseSpec.eject;
  const cached = { canvas: c, spec: { ...baseSpec, eject: ejectOverride } };
  spriteCache.set(cacheKey, cached);
  return cached;
}

function computeReloadPose(modelId, prog, reloadType = "", reloadVariant = 1, quadLoadActive = false) {
  const p = clamp01(prog);
  if (reloadType === "belt_lmg") {
    const hold = p < 0.14 ? p / 0.14 : (p > 0.90 ? (1 - p) / 0.10 : 1);
    const slam = (p >= 0.72 && p <= 0.80) ? Math.sin(((p - 0.72) / 0.08) * Math.PI) : 0;
    const rack = (p >= 0.84 && p <= 0.94) ? Math.sin(((p - 0.84) / 0.10) * Math.PI) : 0;
    return {
      dipY: hold * 26 + slam * 14 + rack * 6,
      shiftX: -hold * 12 + rack * 10,
      tilt: -hold * 0.18 + slam * 0.09 + rack * 0.06,
    };
  }
  if (modelId === "shotgun" || reloadType === "revolver_gl" || reloadType === "pump_gl") {
    const tiltIn = p < 0.14 ? p / 0.14 : (p > 0.90 ? (1 - p) / 0.10 : 1);
    if (quadLoadActive && modelId === "shotgun") {
      // 四發快裝：槍身顯著側翻朝內，並伴隨兩次俐落推進頓挫
      const doublePush = Math.sin(p * Math.PI * 2);
      return {
        dipY: tiltIn * 16 - Math.abs(doublePush) * 14,
        shiftX: -tiltIn * 30 + doublePush * 9,
        tilt: -tiltIn * 0.46 + doublePush * 0.10,
      };
    }
    const pump = (p >= 0.78 && p <= 0.94) ? Math.sin(((p - 0.78) / 0.16) * Math.PI) : 0;
    return { dipY: tiltIn * 24 - pump * 12, shiftX: -tiltIn * 18 + pump * 10, tilt: -tiltIn * 0.28 + pump * 0.10 };
  }
  if (reloadVariant === 3) {
    // 第 3 種換彈變體：近戰側傾撞匣快換
    const hold = p < 0.14 ? p / 0.14 : (p > 0.86 ? (1 - p) / 0.14 : 1);
    const knock = (p >= 0.32 && p <= 0.52) ? Math.sin(((p - 0.32) / 0.20) * Math.PI) : 0;
    const rack = (p >= 0.72 && p <= 0.88) ? Math.sin(((p - 0.72) / 0.16) * Math.PI) : 0;
    return {
      dipY: hold * 10 - knock * 14 + rack * 6,
      shiftX: -hold * 34 + knock * 16 + rack * 10,
      tilt: -hold * 0.42 + knock * 0.18 + rack * 0.08,
    };
  }
  if (reloadVariant === 2) {
    // 第 2 種換彈變體：戰術高抬側翻甩匣＋俐落拍擊上膛
    const flick = (p >= 0.06 && p <= 0.26) ? Math.sin(((p - 0.06) / 0.20) * Math.PI) : 0;
    const hold = p < 0.12 ? p / 0.12 : (p > 0.88 ? (1 - p) / 0.12 : 1);
    const slap = (p >= 0.56 && p <= 0.76) ? Math.sin(((p - 0.56) / 0.20) * Math.PI) : 0;
    return {
      dipY: -hold * 12 + flick * 22 - slap * 16,
      shiftX: -hold * 28 + flick * 18 + slap * 12,
      tilt: hold * 0.34 - flick * 0.48 - slap * 0.14,
    };
  }
  if (modelId === "pistol") {
    const wave = Math.sin(p * Math.PI);
    const snap = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
    return { dipY: wave * 28 - snap * 10, shiftX: -wave * 16, tilt: -wave * 0.34 + snap * 0.14 };
  }
  if (modelId === "lmg") {
    const wave = Math.sin(p * Math.PI);
    const slam = (p >= 0.78 && p <= 0.90) ? Math.sin(((p - 0.78) / 0.12) * Math.PI) : 0;
    return { dipY: wave * 36 + slam * 10, shiftX: -wave * 14, tilt: -wave * 0.24 + slam * 0.08 };
  }
  if (modelId === "gl" || modelId === "rocket") {
    const wave = Math.sin(p * Math.PI);
    const lock = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
    return { dipY: wave * 42 - lock * 12, shiftX: -wave * 18, tilt: -wave * 0.30 + lock * 0.12 };
  }
  const wave = Math.sin(p * Math.PI);
  const insertKick = (p >= 0.64 && p <= 0.73) ? Math.sin(((p - 0.64) / 0.09) * Math.PI) : 0;
  const boltKick = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
  return {
    dipY: wave * 32 - insertKick * 12 + boltKick * 7,
    shiftX: -wave * 18 + boltKick * 14,
    tilt: -wave * 0.28 + insertKick * 0.08 + boltKick * 0.10,
  };
}

// ── 閒置觀賞槍枝姿勢曲線（抬槍 → 左傾檢視機匣 → 右傾檢視拋殼口 → 回正） ──
function computeInspectPose(prog) {
  const p = clamp01(prog);
  if (p <= 0 || p >= 1) return { dipY: 0, shiftX: 0, tilt: 0 };
  if (p < 0.22) {
    const t = 1 - Math.pow(1 - p / 0.22, 2);
    return { dipY: -22 * t, shiftX: -34 * t, tilt: -0.28 * t };
  }
  if (p < 0.52) {
    const t = (p - 0.22) / 0.30;
    return {
      dipY: -22 - Math.sin(t * Math.PI) * 5,
      shiftX: -34 - Math.sin(t * Math.PI) * 6,
      tilt: -0.28 - Math.sin(t * Math.PI) * 0.10,
    };
  }
  if (p < 0.80) {
    const t = (p - 0.52) / 0.28;
    const smooth = t * t * (3 - 2 * t);
    return {
      dipY: lerp(-22, -10, smooth),
      shiftX: lerp(-34, -22, smooth),
      tilt: lerp(-0.28, 0.22, smooth),
    };
  }
  const t = (p - 0.80) / 0.20;
  const ease = 1 - t * t;
  return { dipY: -10 * ease, shiftX: -22 * ease, tilt: 0.22 * ease };
}

function computeWeaponTransform(
  cw, ch, spec, riotActive, recoil = 0, swayX = 0, swayY = 0,
  reloadDipY = 0, reloadTilt = 0, reloadShiftX = 0, vrMode = false
) {
  const safeW = Math.max(240, Number(cw) || 390);
  const safeH = Math.max(240, Number(ch) || 700);
  const isLandscape = safeW > safeH;

  let responsive;
  let baseX;
  let baseY;
  let aimX;
  let aimY;
  let motionScale;

  if (vrMode) {
    responsive = Math.min(0.76, Math.max(0.50, Math.min(safeW, safeH) / 520));
    baseX = safeW * (riotActive ? 0.78 : 0.72);
    baseY = safeH * (riotActive ? 0.92 : 0.95);
    aimX = safeW * 0.50;
    aimY = safeH * 0.48;
    motionScale = 0.65;
  } else if (isLandscape) {
    responsive = Math.min(0.86, Math.max(0.56, safeH / 480));
    baseX = safeW * (riotActive ? 0.85 : 0.80);
    baseY = safeH * (riotActive ? 0.96 : 1.02);
    aimX = safeW * 0.50;
    aimY = safeH * 0.44;
    motionScale = 0.72;
  } else {
    responsive = Math.min(1.16, Math.max(0.84, safeW / 390));
    baseX = safeW * (riotActive ? 0.96 : 0.91);
    baseY = safeH * (riotActive ? 0.94 : 0.96);
    aimX = safeW * 0.50;
    aimY = safeH * 0.50;
    motionScale = 1.0;
  }

  const scale = spec.scale * responsive * (1 + recoil * spec.recoilScale);
  const targetAngle = Math.atan2(baseY - aimY, baseX - aimX);
  const spriteAngle = Math.atan2(spec.grip.y - spec.muzzle.y, spec.grip.x - spec.muzzle.x);
  const angle = (targetAngle - spriteAngle) + recoil * spec.recoilRot + reloadTilt;

  const anchorX = baseX + (swayX + recoil * spec.recoilX + reloadShiftX) * motionScale;
  const anchorY = baseY + (swayY + recoil * spec.recoilY + reloadDipY) * motionScale;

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

export function getWeaponMuzzlePos(cw, ch, weaponId = "rifle", zoom = 1, riotActive = false, leftHand = false, ironSight = false) {
  const modelId = resolveWeaponModelId(weaponId);
  if (ironSight) return { x: cw / 2, y: ch * 0.58 };
  if (zoom > 1) return { x: cw / 2, y: ch * 0.82 };
  if (fxState.lastMuzzleWorld && fxState.lastWeaponId === modelId) {
    return fxState.lastMuzzleWorld;
  }
  const spec = WEAPON_SPECS[modelId] || WEAPON_SPECS.rifle;
  const mz = computeWeaponTransform(cw, ch, spec, riotActive, fxState.recoil).muzzle;
  return leftHand ? { x: cw - mz.x, y: mz.y } : mz;
}

function emitShellAtOrigin(modelId, count = 1) {
  const spec = WEAPON_SPECS[modelId];
  const origin = fxState.lastEjectWorld;
  if (!spec || !origin) return;
  if (THROWABLE_IDS.has(modelId)) return;

  const dirSign = fxState.lastLeftHand ? -1 : 1;
  const minDim = Math.min(fxState.lastViewport.cw || 390, fxState.lastViewport.ch || 700);
  const vScale = Math.max(0.68, Math.min(1.12, minDim / 410));

  if (!spec.shellColor) {
    for (let i = 0; i < 7; i++) {
      if (fxState.puffs.length >= MAX_SMOKE) fxState.puffs.shift();
      fxState.puffs.push({
        x: origin.x + (Math.random() - 0.5) * 14,
        y: origin.y + (Math.random() - 0.5) * 14,
        vx: dirSign * (40 + Math.random() * 80) * vScale,
        vy: (20 + Math.random() * 70) * vScale,
        r: (8 + Math.random() * 10) * vScale,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.25,
      });
    }
    return;
  }

  const [sw, sh] = spec.shellSize || [7, 3.5];
  const n = Math.max(1, Math.min(2, count));
  for (let k = 0; k < n; k++) {
    if (fxState.shells.length >= MAX_SHELLS) fxState.shells.shift();
    fxState.shells.push({
      x: origin.x + k * dirSign * 4,
      y: origin.y - k * 3,
      vx: dirSign * (95 + Math.random() * 85 + k * 24) * vScale,
      vy: -(140 + Math.random() * 75 + k * 18) * vScale,
      gravity: 780 * vScale,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 12),
      w: sw * vScale,
      h: sh * vScale,
      color: spec.shellColor,
      life: 0,
      maxLife: 0.68,
    });
  }
}

function spawnShell(weaponId, rawId = "", count = 1, withBeltLink = false) {
  const modelId = resolveWeaponModelId(weaponId);
  if (THROWABLE_IDS.has(modelId)) return;

  if (fxState.lastRendered3D) {
    fxState.pendingShells3D.push({ modelId, count, withBeltLink: Boolean(withBeltLink) });
    if (fxState.pendingShells3D.length > 8) fxState.pendingShells3D.shift();
    return;
  }

  const key = String(rawId || modelId);
  if (fxState.lastEjectWorld && fxState.lastEjectWeaponId === key) {
    emitShellAtOrigin(modelId, count);
  } else {
    fxState.pendingShells.push({ modelId, count });
    if (fxState.pendingShells.length > 4) fxState.pendingShells.shift();
  }
}

export function triggerWeaponFireFx(weaponId, soundStyle = "tactical", opts = {}) {
  const rawId = opts?.rawWeaponId || weaponId;
  const rawUpper = String(rawId || "").toUpperCase();
  const modelId = (GL_WEAPON_IDS.has(rawUpper) || rawUpper.startsWith("GL")) ? "gl" : resolveWeaponModelId(weaponId);
  const rt = resolveReloadType(modelId, rawId, opts?.reloadType || "");
  const isSup = Boolean(soundStyle === "suppressed" || isMuzzleSuppressed(rawUpper, opts?.equippedMods, opts));

  if (fxState.lastRawWeaponId !== rawUpper) {
    fxState.dp12ShotsSincePump = 0;
  }

  fxState.lastWeaponId = modelId;
  fxState.lastRawWeaponId = rawUpper;
  fxState.soundStyle = isSup ? "suppressed" : "tactical";
  fxState.recoil = 1;
  fxState.flashSeed = Math.random();
  fxState.flashUntil = THROWABLE_IDS.has(modelId)
    ? 0
    : performance.now() + (isSup ? 34 : 62);

  if (rt === "belt_lmg" || modelId === "lmg") {
    fxState.beltFeedTarget += 1;
  }

  if (rt === "revolver_gl") {
    fxState.glCylinderTarget += Math.PI / 3;
    return { pumped: false };
  }

  if (DOUBLE_PUMP_IDS.has(rawUpper)) {
    fxState.dp12ShotsSincePump += 1;
    if (fxState.dp12ShotsSincePump >= 2) {
      fxState.dp12ShotsSincePump = 0;
      fxState.pumpStartMs = performance.now() + 80;
      fxState.pumpDurMs = 460;
      fxState.pumpShellSpawned = false;
      fxState.pumpShellCount = 2;
      return { pumped: true };
    }
    return { pumped: false };
  }

  const isPump = Boolean(opts?.isPump) || rt === "pump_gl" || (modelId === "shotgun" && !opts?.isAuto && isPumpShotgunId(modelId, rawId, rt));
  if (isPump) {
    fxState.pumpStartMs = performance.now() + 80;
    fxState.pumpDurMs = 440;
    fxState.pumpShellSpawned = false;
    fxState.pumpShellCount = 1;
    return { pumped: true };
  }

  if (rt !== "break_gl") {
    spawnShell(modelId, rawId, 1, rt === "belt_lmg");
  }
  return { pumped: false };
}

function drawMuzzleFlash(ctx, x, y, style, seed) {
  const isSup = style === "suppressed";
  const sc = isSup ? 0.40 : 1.04;
  const rOut = (18 + seed * 9) * sc;
  const rIn = (9 + seed * 4) * sc;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(seed * Math.PI);
  if (isSup) {
    // 消音器：低調冷灰氣體小爆團（零高耗 blur）
    ctx.fillStyle = "rgba(148, 163, 184, 0.46)";
    ctx.fillRect(-rOut, -rIn * 0.55, rOut * 2, rIn * 1.1);
    ctx.fillRect(-rIn * 0.55, -rOut * 0.85, rIn * 1.1, rOut * 1.7);
    ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
    ctx.fillRect(-rIn * 0.6, -rIn * 0.6, rIn * 1.2, rIn * 1.2);
  } else {
    // 無消音：低面數體素風格利落多層十字火光＋熾白核心
    ctx.fillStyle = "rgba(249, 115, 22, 0.42)";
    ctx.fillRect(-rOut * 1.25, -rIn * 0.65, rOut * 2.5, rIn * 1.3);
    ctx.fillRect(-rIn * 0.65, -rOut * 1.25, rIn * 1.3, rOut * 2.5);
    ctx.fillStyle = "rgba(251, 146, 60, 0.92)";
    ctx.fillRect(-rOut, -rIn * 0.42, rOut * 2, rIn * 0.84);
    ctx.fillRect(-rIn * 0.42, -rOut, rIn * 0.84, rOut * 2);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(-rIn * 0.72, -rIn * 0.72, rIn * 1.44, rIn * 1.44);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(-rIn * 0.34, -rIn * 0.34, rIn * 0.68, rIn * 0.68);
  }
  ctx.restore();
}

export function stepAndDrawWeaponFx({
  ctx, cw, ch, dt, now, weaponId, rawWeaponId = "", reloadType = "",
  reloadVariant = 1, quadLoadActive = false, inspectUntil = 0, inspectStartAt = 0,
  equippedMods = null, zoom = 1,
  ironSight = false, adsSpeedMult = 1.0, vrMode = false,
  reloadingUntil = 0, reloadMs = 1500, reloadStartAt = 0,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480,
  equipUntil = 0, equipMs = 600,
  actionFx = null, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, isSprinting = false,
  crouchBlend = 0, jumpOffsetM = 0, jumpVelMps = 0, jumpLandDip = 0,
  pcVehicleKind = "", pcVehicleWeaponId = "", pcVehicleRecoil = 0, pcVehicleFlashActive = false,
  pcVehicleSteerAngle = 0, passengerGunLowered = false,
}) {
  if (!ctx || !Number.isFinite(cw) || !Number.isFinite(ch) || cw <= 0 || ch <= 0) return;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0.016;
  const safeAdsSpeedMult = Number.isFinite(adsSpeedMult) ? Math.max(0.4, Math.min(1.5, adsSpeedMult)) : 1.0;
  const rawUpper = String(rawWeaponId || "").toUpperCase();
  const modelId = (GL_WEAPON_IDS.has(rawUpper) || rawUpper.startsWith("GL")) ? "gl" : resolveWeaponModelId(weaponId);
  const uidKey = rawWeaponId || weaponId || modelId;
  const rt = resolveReloadType(modelId, uidKey, reloadType);

  if (fxState.lastViewport.cw !== cw || fxState.lastViewport.ch !== ch) {
    fxState.lastViewport = { cw, ch };
    fxState.lastEjectWorld = null;
    fxState.lastEjectWeaponId = "";
  }
  if (fxState.lastRawWeaponId !== rawUpper) {
    fxState.lastRawWeaponId = rawUpper;
    fxState.dp12ShotsSincePump = 0;
    fxState.lastEjectWeaponId = "";
  }

  fxState.lastWeaponId = modelId;
  fxState.lastLeftHand = Boolean(leftHand);
  fxState.glCylinderAngle += (fxState.glCylinderTarget - fxState.glCylinderAngle) * Math.min(1, safeDt * 14);
  fxState.beltFeedPhase += (fxState.beltFeedTarget - fxState.beltFeedPhase) * Math.min(1, safeDt * 24);

  for (let i = fxState.shells.length - 1; i >= 0; i--) {
    const s = fxState.shells[i];
    s.life += safeDt;
    if (s.life >= s.maxLife) { fxState.shells.splice(i, 1); continue; }
    s.vy += (s.gravity || 780) * safeDt;
    s.x += s.vx * safeDt;
    s.y += s.vy * safeDt;
    s.rot += s.vrot * safeDt;
  }
  for (let i = fxState.puffs.length - 1; i >= 0; i--) {
    const p = fxState.puffs[i];
    p.life += safeDt;
    if (p.life >= p.maxLife) { fxState.puffs.splice(i, 1); continue; }
    p.x += p.vx * safeDt;
    p.y += p.vy * safeDt;
    p.r += 28 * safeDt;
  }

  const recProf = getWeaponRecoilProfile(modelId, uidKey, equippedMods);
  const recDecay = recProf?.recoverRate || 9.2;
  fxState.recoil = Math.max(0, fxState.recoil - safeDt * recDecay);

  let actionHide = 0;
  if (!hidden && actionFx && actionFx.endAt > now) {
    if (vrMode) {
      // V11.5：VR 雙眼同步繪製補板／針劑／防毒面具／換濾毒罐動作
      const drawActionEye = (eyeOffsetX) => {
        ctx.save();
        ctx.translate(eyeOffsetX, 0);
        ctx.beginPath();
        ctx.rect(0, 0, cw, ch);
        ctx.clip();
        const hide = drawFirstPersonActionFx(ctx, cw, ch, actionFx, now, leftHand);
        ctx.restore();
        return hide;
      };
      actionHide = drawActionEye(0);
      drawActionEye(cw);
    } else {
      actionHide = drawFirstPersonActionFx(ctx, cw, ch, actionFx, now, leftHand);
    }
  }

  const drawGun = !hidden && (zoom <= 1 || ironSight) && actionHide < 0.96;
  const isPumpSg = isPumpShotgunId(modelId, uidKey, rt);
  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  if (isReloading) fxState.dp12ShotsSincePump = 0;

  const totalDur = reloadStartAt > 0 && reloadingUntil > reloadStartAt ? (reloadingUntil - reloadStartAt) : reloadMs;
  const reloadProg = isReloading
    ? (reloadStartAt > 0 ? clamp01((now - reloadStartAt) / Math.max(1, totalDur)) : clamp01(1 - (reloadingUntil - now) / Math.max(1, reloadMs)))
    : 0;

  const isInspecting = !isReloading && !riotActive && !ironSight && zoom <= 1
    && !THROWABLE_IDS.has(modelId) && inspectUntil > now && equipUntil <= now && actionHide <= 0.02;
  const inspectDur = Math.max(400, (inspectUntil - inspectStartAt) || 2200);
  const inspectProg = isInspecting ? clamp01((now - inspectStartAt) / inspectDur) : 0;

  let pumpSlide = 0;

  if (drawGun) {
    if (isReloading) {
      if (isPumpSg && !pumpReloadActive && reloadProg >= 0.78 && reloadProg <= 0.94) {
        pumpSlide = Math.sin(((reloadProg - 0.78) / 0.16) * Math.PI);
      }
    } else if (isPumpSg && fxState.pumpStartMs > 0) {
      const elapsed = performance.now() - fxState.pumpStartMs;
      if (elapsed >= 0 && elapsed <= fxState.pumpDurMs) {
        const pp = elapsed / fxState.pumpDurMs;
        pumpSlide = Math.sin(pp * Math.PI);
        if (pp >= 0.46 && !fxState.pumpShellSpawned) {
          fxState.pumpShellSpawned = true;
          spawnShell(modelId === "gl" ? "gl" : "shotgun", uidKey, fxState.pumpShellCount || 1, false);
        }
      } else if (elapsed > fxState.pumpDurMs) {
        fxState.pumpStartMs = 0;
      }
    }
  }

  const flashActive = performance.now() < fxState.flashUntil && !THROWABLE_IDS.has(modelId);
  const effectiveFlashStyle = (fxState.soundStyle === "suppressed" || isMuzzleSuppressed(uidKey, equippedMods))
    ? "suppressed"
    : fxState.soundStyle;

  // ── 優先走 Three.js 真 3D 第一人稱武器與 3D 拋彈殼渲染 ──
  let rendered3D = false;
  try {
    const res3d = updateAndRenderWeapon3D({
      cw, ch, dt: safeDt, now, modelId, rawWeaponId: uidKey, reloadType: rt,
      reloadVariant: Number(reloadVariant || 1),
      quadLoadActive: Boolean(quadLoadActive),
      inspectUntil, inspectStartAt, inspectProg, isInspecting,
      equippedMods, zoom,
      ironSight: Boolean(ironSight),
      adsSpeedMult: safeAdsSpeedMult,
      vrMode: Boolean(vrMode),
      reloadingUntil, reloadMs, reloadStartAt,
      pumpReloadActive, pumpNextShellAt, pumpShellIntervalMs,
      equipUntil, equipMs,
      actionHide, riotActive, hidden, swayMult, leftHand,
      recoil: fxState.recoil,
      flashActive, flashStyle: effectiveFlashStyle, pumpSlide,
      glCylinderAngle: fxState.glCylinderAngle,
      beltFeedPhase: fxState.beltFeedPhase,
      pendingShells3D: fxState.pendingShells3D,
      isSprinting: Boolean(isSprinting),
      crouchBlend: Number(crouchBlend || 0),
      jumpOffsetM: Number(jumpOffsetM || 0),
      jumpVelMps: Number(jumpVelMps || 0),
      jumpLandDip: Number(jumpLandDip || 0),
      pcVehicleKind: String(pcVehicleKind || ""),
      pcVehicleWeaponId: String(pcVehicleWeaponId || ""),
      pcVehicleRecoil: Number(pcVehicleRecoil || 0),
      pcVehicleFlashActive: Boolean(pcVehicleFlashActive),
      pcVehicleSteerAngle: Number(pcVehicleSteerAngle || 0),
      passengerGunLowered: Boolean(passengerGunLowered),
    });
    if (res3d?.rendered) {
      rendered3D = true;
      fxState.lastMuzzleWorld = res3d.muzzleScreen || null;
      if (res3d.ejectScreen) {
        fxState.lastEjectWorld = res3d.ejectScreen;
        fxState.lastEjectWeaponId = String(uidKey);
      }
    }
  } catch (_) {
    rendered3D = false;
  }

  fxState.lastRendered3D = rendered3D;

  // ── WebGL 不可用時自動無縫退回高精 2D 像素槍械與 2D 拋殼（載具模式下絕不畫步兵步槍）──
  if (!rendered3D && !pcVehicleKind) {
    if (fxState.pendingShells3D.length > 0) {
      while (fxState.pendingShells3D.length > 0) {
        const sh = fxState.pendingShells3D.shift();
        fxState.pendingShells.push({ modelId: sh.modelId, count: sh.count });
      }
    }

    if (drawGun) {
      const { canvas, spec } = getWeaponCanvas(modelId, uidKey, equippedMods);
      const tSec = now * 0.0022;
      const sw = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
      const swayX = Math.cos(tSec) * 2.5 * sw;
      const swayY = Math.sin(tSec * 2) * 2.8 * sw;

      const in2dAds = Boolean(ironSight || zoom > 1.01);
      const cr2d = in2dAds ? 0 : clamp01(crouchBlend);
      let extraDipY = actionHide * 220 + cr2d * 14 + (in2dAds ? 0 : clamp01(jumpLandDip) * 26 - clamp01((Number(jumpOffsetM || 0)) / 0.95) * 14) + (passengerGunLowered ? 62 : 0);
      let extraShiftX = -cr2d * 12;
      let extraTilt = actionHide * -0.35 + cr2d * 0.12 - (passengerGunLowered ? 0.24 : 0);

      if (equipUntil > now && equipMs > 0) {
        const ep = clamp01(1 - (equipUntil - now) / equipMs);
        const ease = 1 - Math.pow(1 - ep, 3);
        extraDipY += (1 - ease) * 195;
        extraTilt += -(1 - ease) * 0.42 + Math.sin(ep * Math.PI) * 0.05;
      }

      if (isReloading) {
        const pose = computeReloadPose(modelId, reloadProg, rt, Number(reloadVariant || 1), Boolean(quadLoadActive));
        extraDipY += pose.dipY;
        extraShiftX += pose.shiftX;
        extraTilt += pose.tilt;
      } else if (isInspecting) {
        const iPose = computeInspectPose(inspectProg);
        extraDipY += iPose.dipY;
        extraShiftX += iPose.shiftX;
        extraTilt += iPose.tilt;
      } else if (isPumpSg && pumpSlide > 0) {
        extraTilt += -pumpSlide * 0.18;
        extraDipY += pumpSlide * 14;
        extraShiftX += -pumpSlide * 8;
      } else if (isSprinting && !riotActive && zoom <= 1 && !ironSight && fxState.recoil < 0.14) {
        const rp = now * 0.0115;
        extraTilt += -0.28 + Math.sin(rp) * 0.06;
        extraDipY += 26 + Math.abs(Math.cos(rp)) * 12;
        extraShiftX += -26 + Math.sin(rp) * 14;
      }

      const tf = computeWeaponTransform(
        cw, ch, spec, riotActive, fxState.recoil, swayX, swayY, extraDipY, extraTilt, extraShiftX, Boolean(vrMode)
      );
      fxState.lastMuzzleWorld = leftHand ? { x: cw - tf.muzzle.x, y: tf.muzzle.y } : tf.muzzle;
      fxState.lastEjectWorld = leftHand ? { x: cw - tf.eject.x, y: tf.eject.y } : tf.eject;
      fxState.lastEjectWeaponId = String(uidKey);

      const draw2DGunEye = (eyeOffsetX) => {
        ctx.save();
        if (vrMode) {
          ctx.translate(eyeOffsetX, 0);
          ctx.beginPath();
          ctx.rect(0, 0, cw, ch);
          ctx.clip();
        }
        if (leftHand) {
          ctx.translate(cw - tf.anchorX, tf.anchorY);
          ctx.scale(-1, 1);
          ctx.rotate(tf.angle);
        } else {
          ctx.translate(tf.anchorX, tf.anchorY);
          ctx.rotate(tf.angle);
        }
        ctx.imageSmoothingEnabled = false;

        if (flashActive) {
          const mzLocalX = (spec.muzzle.x - spec.grip.x) * tf.scale;
          const mzLocalY = (spec.muzzle.y - spec.grip.y) * tf.scale;
          drawMuzzleFlash(ctx, mzLocalX, mzLocalY, effectiveFlashStyle, fxState.flashSeed);
        }

        drawDynamicMagazine(ctx, modelId, uidKey, equippedMods, spec, tf.scale, reloadProg, isReloading, false, rt, Number(reloadVariant || 1));
        ctx.drawImage(
          canvas,
          -spec.grip.x * tf.scale,
          -spec.grip.y * tf.scale,
          W * tf.scale,
          H * tf.scale
        );
        drawDynamicMagazine(ctx, modelId, uidKey, equippedMods, spec, tf.scale, reloadProg, isReloading, true, rt, Number(reloadVariant || 1));
        drawDynamicLeftHandAndAction(
          ctx, modelId, uidKey, spec, tf.scale, reloadProg, isReloading, pumpSlide, now,
          pumpReloadActive, pumpNextShellAt, pumpShellIntervalMs, rt, Number(reloadVariant || 1), Boolean(quadLoadActive)
        );
        ctx.restore();
      };

      if (vrMode) {
        draw2DGunEye(0);
        draw2DGunEye(cw);
      } else {
        draw2DGunEye(0);
      }
    } else {
      fxState.lastMuzzleWorld = null;
    }

    if (fxState.pendingShells.length > 0 && fxState.lastEjectWorld) {
      while (fxState.pendingShells.length > 0) {
        const item = fxState.pendingShells.shift();
        emitShellAtOrigin(item.modelId, item.count);
      }
    }
  } else {
    fxState.pendingShells.length = 0;
  }

  if (fxState.shells.length === 0 && fxState.puffs.length === 0) return;

  const drawShellsAndPuffs = (eyeOffsetX) => {
    ctx.save();
    if (vrMode) {
      ctx.translate(eyeOffsetX, 0);
      ctx.beginPath();
      ctx.rect(0, 0, cw, ch);
      ctx.clip();
    }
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

    fxState.puffs.forEach((p) => {
      const alpha = Math.max(0, (1 - p.life / p.maxLife) * 0.55);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(p.x - p.r / 2, p.y - p.r / 2, p.r, p.r);
      ctx.restore();
    });
    ctx.restore();
  };

  if (vrMode) {
    drawShellsAndPuffs(0);
    drawShellsAndPuffs(cw);
  } else {
    drawShellsAndPuffs(0);
  }
}
