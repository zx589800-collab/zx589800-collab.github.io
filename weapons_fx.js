// ==========================================================
// weapons_fx.js v9.6
// 增量更新：
// 1. 新增煙霧彈 (smoke) 與閃光彈 (flash) 第一人稱手持立體模型
// 2. 新增各槍種專屬換彈動畫（退匣、推匣、拉柄／霰彈逐發塞彈／機槍換箱／重武裝填）
// 3. 新增換槍抬槍動畫（支援一般切槍與投後 -50% 速切）
// 4. 新增人物第一人稱「補抗彈板」與「打針（依藥劑變色）」動作特效
// 5. 修正 getWeaponStyle 位元右移為無號右移 (>>>)，防止負索引異常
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

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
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
  quad(g, proj(x0, y1, z0), proj(x1, y1, z0), proj(x1, y1, z1), proj(x0, y1, z1), cTop);
  quad(g, proj(x0, y0, z0), proj(x1, y0, z0), proj(x1, y1, z0), proj(x0, y1, z0), cSide);
  quad(g, proj(x0, y0, z0), proj(x0, y1, z0), proj(x0, y1, z1), proj(x0, y0, z1), cBack);
}

// 確定性字串雜湊（確保每把槍都有專屬且固定的結構變體與配色）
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
  box(g, x - 34, x - 8, y - 16, y + 4, -9, 11, "#334155", "#1e293b", "#0f172a");
  box(g, x - 10, x + 12, y - 10, y + 10, -8, 10, "#475569", "#334155", "#1e293b");
}

function drawBlockyLeftHand(g, x = 58, y = -10) {
  box(g, x - 12, x + 12, y - 22, y - 4, -22, -6, "#334155", "#1e293b", "#0f172a");
  box(g, x - 6, x + 18, y - 10, y + 6, -12, 8, "#475569", "#334155", "#1e293b");
}

const WEAPON_SPECS = {
  pistol: {
    scale: 1.95,
    muzzle: pObj(74, 8, 0),
    grip: pObj(-6, -24, 0),
    eject: pObj(26, 12, 6),
    recoilX: 8, recoilY: 12, recoilScale: 0.08, recoilRot: 0.09,
    shellColor: "#facc15", shellSize: [7, 3.5],
  },
  smg: {
    scale: 1.85,
    muzzle: pObj(108, 6, 0),
    grip: pObj(-12, -26, 0),
    eject: pObj(22, 10, 7),
    recoilX: 7, recoilY: 10, recoilScale: 0.065, recoilRot: 0.06,
    shellColor: "#fde047", shellSize: [6, 3],
  },
  shotgun: {
    scale: 1.84,
    muzzle: pObj(134, 7, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(20, 10, 8),
    recoilX: 13, recoilY: 17, recoilScale: 0.105, recoilRot: 0.1,
    shellColor: "#ef4444", shellSize: [9.5, 4.5],
  },
  rifle: {
    scale: 1.82,
    muzzle: pObj(136, 6, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(18, 10, 8),
    recoilX: 9, recoilY: 13, recoilScale: 0.075, recoilRot: 0.075,
    shellColor: "#f59e0b", shellSize: [8, 3.5],
  },
  lmg: {
    scale: 1.8,
    muzzle: pObj(138, 6, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(16, 12, 9),
    recoilX: 10, recoilY: 12, recoilScale: 0.07, recoilRot: 0.065,
    shellColor: "#fbbf24", shellSize: [9, 3.5],
  },
  sniper: {
    scale: 1.66,
    muzzle: pObj(164, 6, 0),
    grip: pObj(-16, -26, 0),
    eject: pObj(14, 11, 8),
    recoilX: 14, recoilY: 18, recoilScale: 0.12, recoilRot: 0.11,
    shellColor: "#fb923c", shellSize: [10, 4],
  },
  gl: {
    scale: 1.84,
    muzzle: pObj(118, 7, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(18, 10, 8),
    recoilX: 14, recoilY: 15, recoilScale: 0.10, recoilRot: 0.09,
    shellColor: "#eab308", shellSize: [10, 5.5],
  },
  rocket: {
    scale: 1.82,
    muzzle: pObj(132, 8, 0),
    grip: pObj(-12, -26, 0),
    eject: pObj(-48, 8, 0),
    recoilX: 16, recoilY: 16, recoilScale: 0.11, recoilRot: 0.09,
    shellColor: null,
  },
  frag: {
    scale: 1.9,
    muzzle: pObj(36, 12, 0),
    grip: pObj(-4, -22, 0),
    eject: pObj(20, 14, 4),
    recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22,
    shellColor: null,
  },
  smoke: {
    scale: 1.9,
    muzzle: pObj(36, 14, 0),
    grip: pObj(-4, -22, 0),
    eject: pObj(20, 14, 4),
    recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22,
    shellColor: null,
  },
  flash: {
    scale: 1.9,
    muzzle: pObj(36, 14, 0),
    grip: pObj(-4, -22, 0),
    eject: pObj(20, 14, 4),
    recoilX: 14, recoilY: -22, recoilScale: 0.06, recoilRot: -0.22,
    shellColor: null,
  },
};

const THROWABLE_IDS = new Set(["frag", "smoke", "flash"]);

export function resolveWeaponModelId(weaponId) {
  if (!weaponId) return "rifle";
  const raw = String(weaponId).trim();
  const low = raw.toLowerCase();
  if (WEAPON_SPECS[low]) return low;
  if (low === "frag" || low === "grenade") return "frag";
  if (low === "smoke" || low === "smoke_grenade") return "smoke";
  if (low === "flash" || low === "flashbang" || low === "stun") return "flash";
  if (low === "gl" || low === "40mm" || low === "grenade_launcher") return "gl";
  if (low === "ar" || low === "br" || low === "assault") return "rifle";
  if (low === "dmr" || low === "sr") return "sniper";
  if (low === "sg" || low === "shg") return "shotgun";
  if (low === "hg" || low === "sidearm") return "pistol";
  if (low === "mg") return "lmg";
  if (low === "launcher") return "rocket";

  const up = raw.toUpperCase();
  if (up.startsWith("GL")) return "gl";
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
  lastLeftHand: false,
  shells: [],
  puffs: [],
  lastEjectWorld: null,
  lastMuzzleWorld: null,
};

// ── 槍械配件紙娃娃疊加繪製（已套用槍種合理化過濾） ──
function drawPaperdollAttachments(g, id, mods, barrelEndX) {
  if (!mods || typeof mods !== "object") return;
  if (id === "rocket" || id === "gl" || THROWABLE_IDS.has(id)) return;
  const isPistol = id === "pistol";
  const isShotgun = id === "shotgun";
  const isLmg = id === "lmg";

  if (mods.barrel && !isPistol) {
    box(g, barrelEndX - 18, barrelEndX + 10, 2, 10, -4.4, 4.4, "#334155", "#1e293b", "#0f172a");
  }

  if (mods.muzzle) {
    const mStr = String(mods.muzzle).toLowerCase();
    const isSup = mStr.includes("sup") || mStr.includes("sil") || mStr.includes("01") || mStr.includes("02");
    const mx0 = barrelEndX + (mods.barrel && !isPistol ? 8 : 0);
    if (isSup) {
      box(g, mx0, mx0 + (isPistol ? 22 : 28), 3, 12, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
    } else {
      box(g, mx0, mx0 + 12, 2, 12, -5.2, 5.2, "#475569", "#334155", "#0f172a");
    }
  }

  if (mods.optic) {
    const oStr = String(mods.optic).toLowerCase();
    const topY = isLmg ? 19 : (isPistol ? 15 : 16);
    const isHigh = oStr.includes("8") || oStr.includes("6") || oStr.includes("sniper") || oStr.includes("04");
    const isMid = oStr.includes("4") || oStr.includes("2") || oStr.includes("acog") || oStr.includes("03");

    if (isHigh && !isPistol && !isShotgun && !isLmg) {
      box(g, -4, 62, topY + 3, topY + 15, -6.5, 6.5, "#334155", "#1e293b", "#0f172a");
      box(g, 54, 72, topY + 2, topY + 16, -7.8, 7.8, "#475569", "#334155", "#0f172a");
      box(g, -6, -4, topY + 5, topY + 13, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#0284c7");
    } else if (isMid && !isPistol && !isShotgun) {
      box(g, 2, 42, topY + 2, topY + 13, -6, 6, "#475569", "#334155", "#1e293b");
      box(g, 0, 2, topY + 4, topY + 11, -4, 4, "#38bdf8", "#0284c7", "#0369a1");
    } else {
      box(g, 4, 24, topY, topY + 9, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
      box(g, 12, 16, topY + 3.5, topY + 6, -1.2, 1.2, "#ef4444", "#ef4444", "#ef4444");
    }
  }

  if (mods.grip && !isPistol) {
    box(g, 64, 74, -22, -4, -4, 4, "#1e293b", "#0f172a", "#020617");
  }

  if (mods.mag && !isShotgun) {
    const mStr = String(mods.mag).toLowerCase();
    if (!isPistol && (mStr.includes("drum") || mStr.includes("03") || mStr.includes("04"))) {
      box(g, 26, 48, -32, -6, -15, 15, "#334155", "#1e293b", "#0f172a");
    } else if (isPistol) {
      box(g, -14, 4, -46, -32, -4.8, 4.8, "#1e293b", "#0f172a", "#020617");
    } else {
      box(g, 28, 46, -46, -24, -5, 5, "#1e293b", "#0f172a", "#020617");
    }
  }

  if (mods.stock && !isPistol) {
    box(g, -62, -24, -12, 14, -6.5, 6.5, "#475569", "#334155", "#0f172a");
  }

  if (mods.laser) {
    const lx0 = isPistol ? 34 : 66;
    const ly0 = isPistol ? -6 : 2;
    box(g, lx0, lx0 + 22, ly0, ly0 + 7, -11.5, -7.2, "#334155", "#1e293b", "#0f172a");
    box(g, lx0 + 21, lx0 + 24, ly0 + 1.5, ly0 + 5.5, -10.4, -8.2, "#22c55e", "#4ade80", "#16a34a");
  }
}

function renderWeaponModel(g, id, rawWeaponId, equippedMods) {
  // 手持破片手榴彈
  if (id === "frag") {
    drawBlockyRightHand(g, -2, -24);
    box(g, 14, 44, -6, 26, -12, 12, "#4d7c0f", "#3f6212", "#365314");
    box(g, 13.5, 44.5, 12, 17, -12.4, 12.4, "#facc15", "#eab308", "#a16207");
    box(g, 22, 36, 26, 35, -6, 6, "#64748b", "#475569", "#1e293b");
    box(g, 36, 46, 8, 33, -4, 4, "#94a3b8", "#64748b", "#334155");
    box(g, 12, 22, 27, 36, -13, -7, "#e2e8f0", "#cbd5e1", "#94a3b8");
    return;
  }

  // 手持煙霧彈（長柱形戰術煙霧罐＋淺灰白警示帶）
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

  // 手持閃光彈（金屬蜂巢孔罐體＋青黃高亮環）
  if (id === "flash") {
    drawBlockyRightHand(g, -2, -24);
    box(g, 16, 42, -8, 30, -9.5, 9.5, "#cbd5e1", "#94a3b8", "#475569");
    box(g, 15.5, 42.5, 16, 22, -10, 10, "#fde047", "#eab308", "#a16207");
    box(g, 15.5, 42.5, -2, 4, -10, 10, "#38bdf8", "#0284c7", "#0369a1");
    // 閃光排氣孔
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

  // ── 1. 手槍（4 種不同結構：左輪 / 沙鷹重管 / 緊湊衝鋒 / 制式半自動） ──
  if (id === "pistol") {
    const up = String(rawWeaponId || "").toUpperCase();
    const isRevolver = up === "P11" || up === "P12" || arch === 1;
    const isDeagle = up === "P08" || up === "P09" || arch === 2;
    const isAutoPistol = up === "P07" || arch === 3;

    if (isRevolver) {
      box(g, -18, 4, -34, -4, -4.8, 4.8, "#92400e", "#78350f", "#451a03");
      drawBlockyRightHand(g, -4, -22);
      box(g, -10, 38, -2, 13, -5, 5, bTop, bSide, bBack);
      box(g, 12, 34, 0, 15, -9.2, 9.2, "#cbd5e1", "#94a3b8", "#475569");
      box(g, 36, 82, 5, 13, -3.5, 3.5, bTop, bSide, bBack);
      box(g, 36, 80, 13, 15.5, -2, 2, "#94a3b8", "#64748b", "#334155");
      box(g, 74, 80, 15.5, 19, -1.5, 1.5, acc, acc, acc);
      drawPaperdollAttachments(g, id, equippedMods, 82);
      return;
    }

    if (isDeagle) {
      const endX = 82;
      box(g, -14, 10, -34, -2, -6, 6, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -4, -22);
      box(g, -14, endX, -4, 4, -6.2, 6.2, bSide, bBack, "#0f172a");
      box(g, -16, endX, 4, 19, -7.2, 7.2, "#e2e8f0", "#cbd5e1", "#64748b");
      box(g, 62, 78, 12, 18, -7.6, 7.6, "#1e293b", "#0f172a", "#020617");
      box(g, endX - 6, endX - 2, 19, 22, -1.6, 1.6, acc, acc, acc);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    const endX = (isAutoPistol ? 78 : 70) + Math.round(dL * 0.5);
    box(g, -14, 8, -32, -2, -5, 5, fTop, fSide, fBack);
    box(g, -15, 9, isAutoPistol ? -44 : -36, -32, -5.5, 5.5, bTop, bSide, bBack);
    drawBlockyRightHand(g, -4, -22);
    box(g, -14, endX - 6, -4, 3, -5.5, 5.5, bTop, bSide, bBack);
    box(g, -16, endX, 3, 15 + st.receiverTall, -6, 6, fTop, bTop, bSide);
    if (isAutoPistol) {
      box(g, 38, 48, -18, -4, -3.5, 3.5, "#1e293b", "#0f172a", "#020617");
    }
    box(g, endX, endX + 4, 5, 11, -3, 3, "#475569", "#334155", "#0f172a");
    box(g, endX - 8, endX - 3, 15, 18.5, -1.6, 1.6, acc, acc, acc);
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 2. 衝鋒槍 ──
  if (id === "smg") {
    if (arch === 1) {
      const endX = 96;
      drawBlockyLeftHand(g, 58, -10);
      box(g, -36, 78, -10, 14, -7.5, 7.5, fTop, fSide, fBack);
      box(g, -10, 68, 14, 20, -6.5, 6.5, "rgba(250, 204, 21, 0.78)", "rgba(202, 138, 4, 0.72)", "#713f12");
      box(g, 76, endX, 2, 10, -3.5, 3.5, "#475569", "#334155", "#0f172a");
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
      box(g, 34, 62, -26, 2, -7.5, 7.5, fTop, fSide, fBack);
      box(g, 38, 52, -44, -24, -4.5, 4.5, "#1e293b", "#0f172a", "#020617");
      drawBlockyLeftHand(g, 58, -14);
      box(g, -18, 76, 0, 16, -8, 8, bTop, bSide, bBack);
      box(g, -46, -18, 4, 12, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
      box(g, -16, 0, -28, -2, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -10, -24);
      if (!equippedMods?.optic) {
        box(g, 10, 30, 16, 22, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
        box(g, 18, 21, 18, 20, -1, 1, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    const endX = 108 + dL;
    box(g, 82, endX, 2, 10, -3.5, 3.5, bSide, bBack, "#0f172a");
    box(g, 38, 52, arch === 3 ? -44 : -36, -4, -4.2, 4.2, "#334155", "#1e293b", "#0f172a");
    drawBlockyLeftHand(g, 56, -8);
    box(g, 46, 84, -4, 14, -7, 7, fTop, fSide, fBack);
    box(g, -18, 48, -6, 16 + st.receiverTall, -8, 8, bTop, bSide, bBack);
    if (arch === 3) {
      box(g, -44, -18, 5, 11, -3.5, 3.5, "#64748b", "#475569", "#1e293b");
    } else {
      box(g, -44, -18, -5, 12, -5.5, 5.5, fTop, fSide, fBack);
    }
    box(g, -16, 0, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -10, -24);
    if (!equippedMods?.optic) {
      box(g, 4, 28, 16, 20, -5, 5, "#475569", "#334155", "#1e293b");
      box(g, 14, 17, 20, 23, -1, 1, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 3. 霰彈槍 ──
  if (id === "shotgun") {
    const sgType = arch % 3;
    if (sgType === 1) {
      const endX = 132;
      box(g, 48, endX, 4, 12, -7.5, -0.8, bTop, bSide, bBack);
      box(g, 48, endX, 4, 12, 0.8, 7.5, bTop, bSide, bBack);
      drawBlockyLeftHand(g, 70, -10);
      box(g, 46, 88, -3, 5, -7.8, 7.8, "#92400e", "#78350f", "#451a03");
      box(g, -18, 48, -5, 13, -7.5, 7.5, "#94a3b8", "#64748b", "#334155");
      box(g, -54, -18, -14, 9, -6, 6, "#92400e", "#78350f", "#451a03");
      drawBlockyRightHand(g, -12, -22);
      box(g, endX - 6, endX - 2, 12, 15.5, -1.5, 1.5, acc, acc, acc);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    if (sgType === 2) {
      const endX = 136;
      box(g, 58, endX, 3, 14, -6.5, 6.5, bSide, bBack, "#0f172a");
      box(g, 24, 46, -34, -4, -6, 6, "#1e293b", "#0f172a", "#020617");
      drawBlockyLeftHand(g, 74, -8);
      box(g, -24, 62, -6, 17, -8.5, 8.5, fTop, fSide, fBack);
      box(g, -54, -24, -10, 14, -7, 7, fSide, fBack, "#0f172a");
      box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
      if (!equippedMods?.optic) {
        box(g, 6, 32, 17, 23, -5, 5, "#334155", "#1e293b", "#0f172a");
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    const endX = 134 + dL;
    box(g, 56, endX, 5, 13, -4.2, 4.2, bTop, bSide, bBack);
    box(g, 56, endX - 10, -2, 5, -3.8, 3.8, bSide, bBack, "#0f172a");
    drawBlockyLeftHand(g, 74, -10);
    box(g, 64, 102, -5, 6, -7.2, 7.2, fTop, fSide, fBack);
    box(g, -22, 58, -6, 15 + st.receiverTall, -7.8, 7.8, bTop, bSide, bBack);
    for (let sx = 6; sx <= 30; sx += 8) {
      box(g, sx, sx + 5, -1, 9, -9.5, -7.8, "#ef4444", "#dc2626", "#facc15");
    }
    box(g, -54, -22, -10, 11, -6, 6, fTop, fSide, fBack);
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, -14, -8, 15, 20, -4, 4, "#334155", "#1e293b", acc);
      box(g, endX - 10, endX - 4, 13, 18, -2, 2, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 4. 突擊／戰鬥步槍 ──
  if (id === "rifle") {
    const up = String(rawWeaponId || "").toUpperCase();
    const isAk = up === "A02" || up === "A03" || arch === 1;
    const isBullpup = up === "A08" || up === "A09" || arch === 2;
    const isScar = up.startsWith("B") || arch === 3;

    if (isBullpup) {
      const endX = 128 + dL;
      box(g, 92, endX, 3, 9, -3, 3, bTop, bSide, bBack);
      box(g, -46, -26, -34, -4, -4.8, 4.8, "#1e293b", "#0f172a", "#020617");
      drawBlockyLeftHand(g, 62, -10);
      box(g, -52, 92, -6, 16, -8, 8, fTop, fSide, fBack);
      box(g, 4, 20, -28, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, 8, -24);
      if (!equippedMods?.optic) {
        box(g, -12, 66, 16, 23, -4.5, 4.5, bTop, bSide, bBack);
        box(g, 24, 28, 23, 26, -1.2, 1.2, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    if (isAk) {
      const endX = 138 + dL;
      box(g, 96, endX, 3, 8.5, -2.8, 2.8, "#475569", "#334155", "#0f172a");
      box(g, 60, 108, 9, 14, -3, 3, "#64748b", "#475569", "#1e293b");
      box(g, 118, 124, 8.5, 19, -2, 2, "#334155", "#1e293b", "#0f172a");
      box(g, 30, 48, -22, -4, -4.8, 4.8, "#92400e", "#78350f", "#451a03");
      box(g, 36, 54, -38, -20, -4.6, 4.6, "#78350f", "#451a03", "#291202");
      drawBlockyLeftHand(g, 68, -8);
      box(g, 52, 96, -2, 11, -7.2, 7.2, "#b45309", "#92400e", "#78350f");
      box(g, -22, 54, -5, 15, -7.8, 7.8, bTop, bSide, bBack);
      box(g, -54, -22, -12, 10, -5.8, 5.8, "#92400e", "#78350f", "#451a03");
      box(g, -18, -2, -28, -5, -4.8, 4.8, "#78350f", "#451a03", "#291202");
      drawBlockyRightHand(g, -12, -24);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    if (isScar) {
      const endX = 142 + dL;
      box(g, 104, endX, 3, 10, -3.2, 3.2, "#475569", "#334155", "#0f172a");
      box(g, 26, 48, -36, -6, -5.2, 5.2, "#334155", "#1e293b", "#0f172a");
      drawBlockyLeftHand(g, 70, -8);
      box(g, -22, 106, -5, 19, -8.5, 8.5, fTop, fSide, fBack);
      box(g, -56, -22, -4, 15, -6.5, 6.5, fTop, fSide, fBack);
      box(g, -58, -42, -16, -4, -6.5, 6.5, fSide, fBack, "#0f172a");
      box(g, -18, -2, -30, -5, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
      if (!equippedMods?.optic) {
        box(g, 8, 34, 19, 24, -5, 5, "#334155", "#1e293b", "#0f172a");
        box(g, 18, 22, 24, 27, -1.2, 1.2, acc, acc, acc);
      }
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    const endX = 136 + dL;
    box(g, 102, endX - 4, 3, 9, -2.8, 2.8, bTop, bSide, bBack);
    box(g, endX - 6, endX + 2, 2, 10, -3.5, 3.5, "#475569", "#334155", "#0f172a");
    box(g, 104, 110, 9, 19, -2, 2, "#475569", "#334155", "#1e293b");
    box(g, 28, 46, -34, -4, -4.5, 4.5, "#475569", "#334155", "#1e293b");
    drawBlockyLeftHand(g, 68, -8);
    box(g, 52, 104, -3, 13, -7, 7, fTop, fSide, fBack);
    for (let rx = 56; rx <= 96; rx += 10) {
      box(g, rx, rx + 6, 13, 15.2, -3.5, 3.5, "#94a3b8", "#64748b", "#334155");
    }
    box(g, -22, 54, -6, 16 + st.receiverTall, -8, 8, bTop, bSide, bBack);
    box(g, -54, -22, -8, 12, -6, 6, fTop, fSide, fBack);
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, 4, 28, 16, 20, -5, 5, "#475569", "#334155", "#1e293b");
      box(g, 15, 18, 20, 23, -1, 1, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 5. 輕機槍 ──
  if (id === "lmg") {
    const lmgType = arch % 3;
    const endX = 140 + dL;
    if (lmgType === 2) {
      box(g, 60, endX, 7, 12, -6, -1, "#64748b", "#475569", "#1e293b");
      box(g, 60, endX, 7, 12, 1, 6, "#64748b", "#475569", "#1e293b");
      box(g, 60, endX, 1, 6, -3, 3, "#475569", "#334155", "#0f172a");
      box(g, 100, 112, 0, 14, -7.5, 7.5, "#334155", "#1e293b", "#0f172a");
      drawBlockyLeftHand(g, 48, 16);
      box(g, 18, 56, 19, 26, -7, 7, "#334155", "#1e293b", "#0f172a");
      box(g, -26, 62, -8, 19, -11, 11, bTop, bSide, bBack);
      box(g, 12, 52, -32, -8, -14, 10, fTop, fSide, fBack);
      drawBlockyRightHand(g, -12, -24);
      drawPaperdollAttachments(g, id, equippedMods, endX);
      return;
    }

    box(g, 102, endX, 3, 10, -3.5, 3.5, bTop, bSide, bBack);
    if (lmgType === 1) {
      box(g, 24, 52, -34, -4, -15, 15, "#334155", "#1e293b", "#0f172a");
      box(g, 92, 124, -6, 2, -5.5, 5.5, "#1e293b", "#0f172a", "#020617");
    } else {
      box(g, 24, 58, -32, -2, -13, 8, fTop, fSide, fBack);
      for (let bx = 28; bx <= 50; bx += 6) {
        box(g, bx, bx + 4, -2, 6, -11, -5, "#fde047", "#eab308", "#a16207");
      }
      box(g, 52, 82, 16, 24, -2.5, 2.5, "#334155", "#1e293b", "#0f172a");
    }
    drawBlockyLeftHand(g, 74, -8);
    box(g, 54, 104, -4, 14, -8.5, 8.5, bSide, bBack, "#0f172a");
    box(g, -24, 56, -7, 19 + st.receiverTall, -9.5, 9.5, bTop, bSide, bBack);
    box(g, -54, -24, -10, 14, -7, 7, fTop, fSide, fBack);
    box(g, -18, -2, -30, -7, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, 2, 26, 19, 24, -6, 6, "#475569", "#334155", "#1e293b");
      box(g, 12, 15, 24, 26, -1, 1, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 6. 狙擊／射手槍 ──
  if (id === "sniper") {
    const snType = arch % 3;
    const endX = 164 + dL;
    if (snType === 1) {
      box(g, 92, endX - 16, 3, 12, -4.2, 4.2, bTop, bSide, bBack);
      box(g, endX - 18, endX + 4, 0, 15, -8, 8, "#334155", "#1e293b", "#0f172a");
      box(g, 16, 48, -28, -6, -6, 6, "#1e293b", "#0f172a", "#020617");
      drawBlockyLeftHand(g, 66, -10);
      box(g, -52, 94, -6, 15, -8.5, 8.5, fTop, fSide, fBack);
      box(g, -16, -2, -28, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -12, -24);
    } else if (snType === 2) {
      box(g, 96, endX - 6, 4, 10, -3, 3, "#475569", "#334155", "#0f172a");
      box(g, endX - 8, endX + 2, 2, 12, -5.5, 5.5, "#1e293b", "#0f172a", "#020617");
      drawBlockyLeftHand(g, 66, -10);
      box(g, 42, 102, -3, 12, -6.5, 6.5, bTop, bSide, bBack);
      box(g, -22, 44, -6, 14, -7, 7, fTop, fSide, fBack);
      box(g, -56, -22, 4, 11, -5, 5, bSide, bBack, "#0f172a");
      box(g, -56, -46, -12, 4, -5, 5, bSide, bBack, "#0f172a");
      box(g, -56, -22, -12, -7, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, 20, 38, -24, -6, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
      drawBlockyRightHand(g, -14, -24);
    } else {
      box(g, 100, endX - 10, 4, 10, -3, 3, bTop, bSide, bBack);
      box(g, endX - 12, endX + 2, 2, 12, -5, 5, "#475569", "#334155", "#0f172a");
      box(g, 92, 118, -6, 0, -6.5, 6.5, "#334155", "#1e293b", "#0f172a");
      drawBlockyLeftHand(g, 66, -10);
      box(g, 40, 102, -5, 11, -6.5, 6.5, fTop, fSide, fBack);
      box(g, -22, 44, -8, 13 + st.receiverTall, -7.5, 7.5, fTop, fSide, fBack);
      box(g, -56, -22, -12, 10, -6, 6, fSide, fBack, "#0f172a");
      box(g, 20, 38, -22, -8, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
      box(g, -8, 4, 4, 9, 7.5, 15, "#e2e8f0", "#cbd5e1", "#64748b");
      drawBlockyRightHand(g, -14, -24);
    }

    if (!equippedMods?.optic) {
      box(g, 2, 10, 14, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, 44, 52, 14, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, -8, 76, 20, 33, -6.5, 6.5, "#475569", "#334155", "#1e293b");
      box(g, 66, 86, 18.5, 34.5, -8, 8, "#64748b", "#475569", "#1e293b");
      box(g, -10, -8, 22, 31, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#38bdf8");
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // ── 7. 40mm 轉輪榴彈發射器 (gl) ──
  if (id === "gl") {
    box(g, 62, 118, 2, 15, -7, 7, "#475569", "#334155", "#0f172a");
    box(g, 114, 120, 1, 16, -7.8, 7.8, "#1e293b", "#0f172a", "#020617");
    drawBlockyLeftHand(g, 76, -12);
    box(g, 70, 82, -20, 2, -4.5, 4.5, "#334155", "#1e293b", "#0f172a");
    box(g, 10, 60, -10, 22, -16, 16, "#334155", "#1e293b", "#0f172a");
    box(g, 14, 56, -4, 16, -17.5, -16, "#eab308", "#ca8a04", "#854d0e");
    box(g, -22, 12, -4, 16, -8, 8, fTop, fSide, fBack);
    box(g, -54, -22, -6, 12, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
    box(g, -18, -2, -28, -4, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    box(g, 20, 44, 22, 29, -5, 5, "#475569", "#334155", "#1e293b");
    box(g, 30, 34, 24, 27, -1.2, 1.2, "#ef4444", "#ef4444", "#ef4444");
    return;
  }

  // ── 8. 反裝甲火箭筒 ──
  if (arch % 2 === 1) {
    box(g, 104, 138, 1, 17, -10, 10, "#4d7c0f", "#3f6212", "#365314");
    box(g, 134, 148, 4, 14, -6, 6, "#ef4444", "#dc2626", "#991b1b");
    drawBlockyLeftHand(g, 50, -14);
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
  drawBlockyLeftHand(g, 52, -16);
  box(g, -46, 102, -3, 19, -11, 11, fTop, fSide, fBack);
  box(g, -54, -44, -4, 20, -12, 12, bTop, bSide, "#0f172a");
  box(g, 20, 48, 8, 22, -18, -11, "#475569", "#334155", "#1e293b");
  box(g, 18.5, 20, 11, 19, -16.5, -12.5, "#7dd3fc", "#38bdf8", "#38bdf8");
  box(g, 42, 56, -24, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  box(g, -18, -4, -28, -3, -5, 5, "#334155", "#1e293b", "#0f172a");
  drawBlockyRightHand(g, -10, -24);
}

function makeModSignature(equippedMods) {
  if (!equippedMods || typeof equippedMods !== "object") return "none";
  const keys = Object.keys(equippedMods).filter((k) => equippedMods[k]).sort();
  if (keys.length === 0) return "none";
  return keys.map((k) => `${k}:${equippedMods[k]}`).join("|");
}

function getWeaponCanvas(weaponId, rawWeaponId = "", equippedMods = null) {
  const rawUpper = String(rawWeaponId || "").toUpperCase();
  const modelId = rawUpper.startsWith("GL") ? "gl" : resolveWeaponModelId(weaponId);
  const uidKey = rawWeaponId || weaponId || modelId;
  const cacheKey = `${modelId}__${uidKey}__${makeModSignature(equippedMods)}`;

  if (spriteCache.has(cacheKey)) return spriteCache.get(cacheKey);
  if (spriteCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = spriteCache.keys().next().value;
    if (firstKey) spriteCache.delete(firstKey);
  }

  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  g.imageSmoothingEnabled = true;
  renderWeaponModel(g, modelId, uidKey, equippedMods);

  const cached = { canvas: c, spec: WEAPON_SPECS[modelId] || WEAPON_SPECS.rifle };
  spriteCache.set(cacheKey, cached);
  return cached;
}

// ── V9.6 各槍種換彈姿態曲線（下沉／側傾／微震） ──
function computeReloadPose(modelId, prog) {
  const p = clamp01(prog);
  if (modelId === "shotgun") {
    // 霰彈槍：側傾露裝彈口 → 3 次逐發塞彈節奏 → 最後泵動上膛
    const tiltIn = p < 0.14 ? p / 0.14 : (p > 0.88 ? (1 - p) / 0.12 : 1);
    const pulse = (p >= 0.16 && p <= 0.78) ? Math.abs(Math.sin(((p - 0.16) / 0.62) * Math.PI * 3)) : 0;
    const pump = (p >= 0.80 && p <= 0.94) ? Math.sin(((p - 0.80) / 0.14) * Math.PI) : 0;
    return {
      dipY: tiltIn * 36 + pulse * 10 - pump * 16,
      shiftX: -tiltIn * 24 + pump * 12,
      tilt: -tiltIn * 0.36 + pump * 0.12,
    };
  }
  if (modelId === "pistol") {
    const wave = Math.sin(p * Math.PI);
    const snap = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
    return {
      dipY: wave * 42 - snap * 12,
      shiftX: -wave * 18,
      tilt: -wave * 0.42 + snap * 0.16,
    };
  }
  if (modelId === "lmg") {
    const wave = Math.sin(p * Math.PI);
    const slam = (p >= 0.78 && p <= 0.90) ? Math.sin(((p - 0.78) / 0.12) * Math.PI) : 0;
    return {
      dipY: wave * 54 + slam * 14,
      shiftX: -wave * 14,
      tilt: -wave * 0.28 + slam * 0.10,
    };
  }
  if (modelId === "gl" || modelId === "rocket") {
    const wave = Math.sin(p * Math.PI);
    const lock = (p >= 0.80 && p <= 0.94) ? Math.sin(((p - 0.80) / 0.14) * Math.PI) : 0;
    return {
      dipY: wave * 68 - lock * 14,
      shiftX: -wave * 20,
      tilt: -wave * 0.40 + lock * 0.15,
    };
  }
  // 步槍／衝鋒槍／狙擊槍：傾槍退匣 → 推入新匣微震 → 拉動槍機回彈
  const wave = Math.sin(p * Math.PI);
  const insertKick = (p >= 0.62 && p <= 0.72) ? Math.sin(((p - 0.62) / 0.10) * Math.PI) : 0;
  const boltKick = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
  return {
    dipY: wave * 46 - insertKick * 12 + boltKick * 8,
    shiftX: -wave * 20 + boltKick * 16,
    tilt: -wave * 0.34 + insertKick * 0.08 + boltKick * 0.12,
  };
}

// ── V9.6 繪製換彈中的動態彈匣／霰彈殼／火箭彈體／拉柄手勢 ──
function drawReloadPartsOverlay(ctx, modelId, spec, scale, prog) {
  const p = clamp01(prog);
  const ox = -spec.grip.x * scale;
  const oy = -spec.grip.y * scale;
  const px = (x, y, z = 0) => {
    const pt = proj(x, y, z);
    return [ox + pt[0] * scale, oy + pt[1] * scale];
  };

  ctx.save();
  if (modelId === "shotgun") {
    // 逐發塞入紅色霰彈殼
    if (p >= 0.16 && p <= 0.78) {
      const sub = ((p - 0.16) / 0.62 * 3) % 1;
      const [sx, sy] = px(22, -38 + sub * 36, -6);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(sx - 6 * scale, sy - 3 * scale, 12 * scale, 6 * scale);
      ctx.fillStyle = "#facc15";
      ctx.fillRect(sx - 6 * scale, sy - 3 * scale, 4 * scale, 6 * scale);
      // 左手托彈
      ctx.fillStyle = "#475569";
      ctx.fillRect(sx - 8 * scale, sy + 4 * scale, 18 * scale, 12 * scale);
    }
  } else if (modelId === "pistol") {
    if (p >= 0.14 && p <= 0.42) {
      const t = (p - 0.14) / 0.28;
      const [mx, my] = px(-4, -22 - t * 44, 0);
      ctx.globalAlpha = 1 - t * 0.85;
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(mx - 4 * scale, my - 10 * scale, 8 * scale, 22 * scale);
    } else if (p >= 0.46 && p <= 0.74) {
      const t = (p - 0.46) / 0.28;
      const [mx, my] = px(-4, -64 + t * 42, 0);
      ctx.fillStyle = "#334155";
      ctx.fillRect(mx - 4 * scale, my - 10 * scale, 8 * scale, 22 * scale);
      ctx.fillStyle = "#475569";
      ctx.fillRect(mx - 9 * scale, my + 8 * scale, 18 * scale, 12 * scale);
    }
  } else if (modelId === "lmg") {
    if (p >= 0.15 && p <= 0.42) {
      const t = (p - 0.15) / 0.27;
      const [mx, my] = px(38, -20 - t * 48, -4);
      ctx.globalAlpha = 1 - t * 0.8;
      ctx.fillStyle = "#365314";
      ctx.fillRect(mx - 14 * scale, my - 10 * scale, 28 * scale, 20 * scale);
    } else if (p >= 0.46 && p <= 0.76) {
      const t = (p - 0.46) / 0.30;
      const [mx, my] = px(38, -68 + t * 48, -4);
      ctx.fillStyle = "#4d7c0f";
      ctx.fillRect(mx - 14 * scale, my - 10 * scale, 28 * scale, 20 * scale);
      ctx.fillStyle = "#fde047";
      ctx.fillRect(mx - 10 * scale, my - 14 * scale, 20 * scale, 4 * scale);
      ctx.fillStyle = "#475569";
      ctx.fillRect(mx - 10 * scale, my + 8 * scale, 22 * scale, 12 * scale);
    }
  } else if (modelId === "gl" || modelId === "rocket") {
    if (p >= 0.24 && p <= 0.74) {
      const t = (p - 0.24) / 0.50;
      const [rx, ry] = px(-44 + t * 54, -22 + t * 28, -4);
      ctx.fillStyle = modelId === "rocket" ? "#ef4444" : "#eab308";
      ctx.fillRect(rx - 12 * scale, ry - 5 * scale, 24 * scale, 10 * scale);
      ctx.fillStyle = "#475569";
      ctx.fillRect(rx - 14 * scale, ry + 4 * scale, 18 * scale, 12 * scale);
    }
  } else {
    // 步槍／衝鋒槍／狙擊槍：退匣 → 推入新彈匣 → 拉動槍機
    if (p >= 0.12 && p <= 0.40) {
      const t = (p - 0.12) / 0.28;
      const [mx, my] = px(36, -20 - t * 56, 0);
      ctx.globalAlpha = 1 - t * 0.85;
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(mx - 6 * scale, my - 12 * scale, 12 * scale, 26 * scale);
    } else if (p >= 0.44 && p <= 0.72) {
      const t = (p - 0.44) / 0.28;
      const [mx, my] = px(36, -74 + t * 52, 0);
      ctx.fillStyle = "#334155";
      ctx.fillRect(mx - 6 * scale, my - 12 * scale, 12 * scale, 26 * scale);
      ctx.fillStyle = "#475569";
      ctx.fillRect(mx - 10 * scale, my + 10 * scale, 20 * scale, 13 * scale);
    } else if (p >= 0.76 && p <= 0.92) {
      const t = Math.sin(((p - 0.76) / 0.16) * Math.PI);
      const [bx, by] = px(18 - t * 24, 14, -8);
      ctx.fillStyle = "#475569";
      ctx.fillRect(bx - 8 * scale, by - 6 * scale, 18 * scale, 12 * scale);
    }
  }
  ctx.restore();
}

// ── V9.6 第一人稱「補抗彈板」與「打針」動作特效 ──
const INJECT_THEMES = {
  med:      { liquid: "#4ade80", cap: "#16a34a", glow: "rgba(74, 222, 128, 0.30)", tag: "急救針" },
  sedative: { liquid: "#38bdf8", cap: "#0284c7", glow: "rgba(56, 189, 248, 0.30)", tag: "鎮靜劑" },
  adrA:     { liquid: "#ef4444", cap: "#b91c1c", glow: "rgba(239, 68, 68, 0.32)", tag: "腎上腺 A" },
  adrB:     { liquid: "#facc15", cap: "#ca8a04", glow: "rgba(250, 204, 21, 0.32)", tag: "腎上腺 B" },
  adrC:     { liquid: "#3b82f6", cap: "#1d4ed8", glow: "rgba(59, 130, 246, 0.32)", tag: "腎上腺 C" },
};

function drawFirstPersonActionFx(ctx, cw, ch, actionFx, now, leftHand = false) {
  if (!actionFx || !actionFx.endAt || now >= actionFx.endAt) return 0;
  const dur = Math.max(200, actionFx.endAt - (actionFx.startAt || now));
  const p = clamp01((now - (actionFx.startAt || now)) / dur);

  // 槍身下收比例（0 = 正常持槍，1 = 完全下收讓位給動作）
  let hideRatio = 1;
  if (p < 0.14) hideRatio = p / 0.14;
  else if (p > 0.84) hideRatio = (1 - p) / 0.16;

  if (actionFx.type === "plate") {
    // 補抗彈板：由底部雙手托起陶瓷插板 → 推進胸甲插槽 → 青色裝甲鎖定微閃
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
    ctx.rotate((1 - rise) * -0.14 + (insert * 0.04));

    // 切角戰術抗彈插板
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

    // 內層陶瓷紋路與青色辨識條
    ctx.fillStyle = "#334155";
    ctx.fillRect(-hw * 0.74, -hh * 0.52, pw * 0.74, ph * 0.62);
    ctx.fillStyle = p >= 0.66 ? "#38bdf8" : "#0284c7";
    ctx.fillRect(-hw * 0.62, -hh * 0.25, pw * 0.62, 10);
    ctx.fillStyle = "#e0f2fe";
    ctx.font = "900 13px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.fillText("ARMOR PLATE", 0, hh * 0.16);

    // 左右戰術手套
    ctx.fillStyle = "#334155";
    ctx.fillRect(-hw - 20, -14, 28, 46);
    ctx.fillRect(hw - 8, -14, 28, 46);
    ctx.fillStyle = "#475569";
    ctx.fillRect(-hw - 12, -8, 22, 32);
    ctx.fillRect(hw - 10, -8, 22, 32);
    ctx.restore();

    // 裝甲卡榫鎖定光暈
    if (p >= 0.66 && p <= 0.94) {
      const ga = Math.sin(((p - 0.66) / 0.28) * Math.PI);
      const grad = ctx.createRadialGradient(cw / 2, ch * 0.65, cw * 0.12, cw / 2, ch * 0.65, cw * 0.7);
      grad.addColorStop(0, "rgba(56, 189, 248, 0)");
      grad.addColorStop(1, `rgba(56, 189, 248, ${(ga * 0.34).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);
    }
    return hideRatio;
  }

  // 打針動作（醫療針／鎮靜劑／腎上腺素 A/B/C）
  const theme = INJECT_THEMES[actionFx.type] || INJECT_THEMES.med;
  const enter = p < 0.30 ? (1 - Math.pow(1 - p / 0.30, 3)) : 1;
  const jab = p >= 0.30 && p < 0.44 ? Math.sin(((p - 0.30) / 0.14) * Math.PI * 0.5) : (p >= 0.44 && p < 0.82 ? 1 : 0);
  const plunge = p >= 0.42 && p <= 0.80 ? clamp01((p - 0.42) / 0.38) : (p > 0.80 ? 1 : 0);
  const exit = p > 0.80 ? (p - 0.80) / 0.20 : 0;

  const dirSign = leftHand ? -1 : 1;
  const sx = cw * (0.5 + dirSign * 0.22) + dirSign * ((1 - enter) * 140 + exit * 160 - jab * 28);
  const sy = ch * 0.72 + (1 - enter) * 150 + exit * 150 - jab * 14;
  const rot = dirSign * (-0.68 - jab * 0.12);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(rot);

  // 針頭
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(-2, -96, 4, 30);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-6, -68, 12, 10);

  // 透明針筒外管
  ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
  ctx.fillRect(-13, -58, 26, 86);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 2;
  ctx.strokeRect(-13, -58, 26, 86);

  // 針筒內藥液（隨推壓進度逐漸打入體內清空）
  const liqH = Math.max(0, 74 * (1 - plunge));
  if (liqH > 1) {
    ctx.fillStyle = theme.liquid;
    ctx.fillRect(-10, -54, 20, liqH);
    ctx.fillStyle = "rgba(255, 255, 255, 0.35)";
    ctx.fillRect(-7, -54, 5, liqH);
  }

  // 推桿與拇指壓柄（隨 plunge 往上推）
  const plungerY = 20 - plunge * 68;
  ctx.fillStyle = "#334155";
  ctx.fillRect(-10, plungerY - 6, 20, 7);
  ctx.fillStyle = "#94a3b8";
  ctx.fillRect(-4, plungerY, 8, 52);
  ctx.fillStyle = theme.cap;
  ctx.fillRect(-14, plungerY + 48, 28, 9);

  // 握持手套
  ctx.fillStyle = "#334155";
  ctx.fillRect(-22, -6, 44, 30);
  ctx.fillStyle = "#475569";
  ctx.fillRect(-18, -2, 36, 20);
  ctx.restore();

  // 藥液注入時的螢幕邊緣微光脈衝
  if (plunge > 0.1 && p < 0.96) {
    const pulse = Math.sin(plunge * Math.PI);
    const grad = ctx.createRadialGradient(cw / 2, ch / 2, cw * 0.2, cw / 2, ch / 2, cw * 0.78);
    grad.addColorStop(0, "rgba(0, 0, 0, 0)");
    grad.addColorStop(1, theme.glow);
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);
    ctx.restore();
  }

  return hideRatio;
}

function computeWeaponTransform(
  cw, ch, spec, riotActive, recoil = 0, swayX = 0, swayY = 0,
  reloadDipY = 0, reloadTilt = 0, reloadShiftX = 0
) {
  const safeW = Math.max(240, Number(cw) || 390);
  const safeH = Math.max(320, Number(ch) || 700);
  const responsive = Math.min(1.18, Math.max(0.84, safeW / 390));
  const scale = spec.scale * responsive * (1 + recoil * spec.recoilScale);

  const baseX = safeW * (riotActive ? 0.96 : 0.91);
  const baseY = safeH * (riotActive ? 0.94 : 0.96);

  const targetAngle = Math.atan2(baseY - safeH * 0.5, baseX - safeW * 0.5);
  const spriteAngle = Math.atan2(spec.grip.y - spec.muzzle.y, spec.grip.x - spec.muzzle.x);
  const angle = (targetAngle - spriteAngle) + recoil * spec.recoilRot + reloadTilt;

  const anchorX = baseX + swayX + recoil * spec.recoilX + reloadShiftX;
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

export function getWeaponMuzzlePos(cw, ch, weaponId = "rifle", zoom = 1, riotActive = false, leftHand = false) {
  const modelId = resolveWeaponModelId(weaponId);
  if (zoom > 1) return { x: cw / 2, y: ch * 0.82 };
  if (fxState.lastMuzzleWorld && fxState.lastWeaponId === modelId) {
    return fxState.lastMuzzleWorld;
  }
  const spec = WEAPON_SPECS[modelId] || WEAPON_SPECS.rifle;
  const mz = computeWeaponTransform(cw, ch, spec, riotActive, fxState.recoil).muzzle;
  return leftHand ? { x: cw - mz.x, y: mz.y } : mz;
}

function spawnShell(weaponId) {
  const modelId = resolveWeaponModelId(weaponId);
  const spec = WEAPON_SPECS[modelId];
  const origin = fxState.lastEjectWorld;
  if (!spec || !origin) return;
  if (THROWABLE_IDS.has(modelId)) return;

  const dirSign = fxState.lastLeftHand ? -1 : 1;

  if (!spec.shellColor) {
    for (let i = 0; i < 7; i++) {
      if (fxState.puffs.length >= MAX_SMOKE) fxState.puffs.shift();
      fxState.puffs.push({
        x: origin.x + (Math.random() - 0.5) * 14,
        y: origin.y + (Math.random() - 0.5) * 14,
        vx: dirSign * (40 + Math.random() * 80),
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
    vx: dirSign * (115 + Math.random() * 105),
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
  const modelId = resolveWeaponModelId(weaponId);
  fxState.lastWeaponId = modelId;
  fxState.soundStyle = soundStyle;
  fxState.recoil = 1;
  fxState.flashSeed = Math.random();
  fxState.flashUntil = THROWABLE_IDS.has(modelId)
    ? 0
    : performance.now() + (soundStyle === "suppressed" ? 36 : 62);
  spawnShell(modelId);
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
  ctx, cw, ch, dt, now, weaponId, rawWeaponId = "", equippedMods = null, zoom = 1,
  reloadingUntil = 0, reloadMs = 1500, equipUntil = 0, equipMs = 600,
  actionFx = null, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false,
}) {
  if (!ctx || !Number.isFinite(cw) || !Number.isFinite(ch) || cw <= 0 || ch <= 0) return;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0.016;
  const modelId = resolveWeaponModelId(weaponId);
  fxState.lastWeaponId = modelId;
  fxState.lastLeftHand = Boolean(leftHand);

  for (let i = fxState.shells.length - 1; i >= 0; i--) {
    const s = fxState.shells[i];
    s.life += safeDt;
    if (s.life >= s.maxLife) { fxState.shells.splice(i, 1); continue; }
    s.vy += 820 * safeDt;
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

  fxState.recoil = Math.max(0, fxState.recoil - safeDt * 9.2);

  // 第一人稱動作（補抗彈板／打針）優先計算槍身下收比例
  const actionHide = (!hidden && actionFx && actionFx.endAt > now)
    ? drawFirstPersonActionFx(ctx, cw, ch, actionFx, now, leftHand)
    : 0;

  const drawGun = !hidden && zoom <= 1 && actionHide < 0.96;

  if (drawGun) {
    const { canvas, spec } = getWeaponCanvas(modelId, rawWeaponId || weaponId, equippedMods);

    const tSec = now * 0.0022;
    const sw = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
    const swayX = Math.cos(tSec) * 2.5 * sw;
    const swayY = Math.sin(tSec * 2) * 2.8 * sw;

    let extraDipY = actionHide * 220;
    let extraShiftX = 0;
    let extraTilt = actionHide * -0.35;

    // 換槍抬槍動畫（由下方抬起並微微傾斜歸位）
    if (equipUntil > now && equipMs > 0) {
      const ep = clamp01(1 - (equipUntil - now) / equipMs);
      const ease = 1 - Math.pow(1 - ep, 3);
      extraDipY += (1 - ease) * 195;
      extraTilt += -(1 - ease) * 0.42 + Math.sin(ep * Math.PI) * 0.05;
    }

    // 專屬換彈動作
    const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
    let reloadProg = 0;
    if (isReloading) {
      reloadProg = clamp01(1 - (reloadingUntil - now) / reloadMs);
      const pose = computeReloadPose(modelId, reloadProg);
      extraDipY += pose.dipY;
      extraShiftX += pose.shiftX;
      extraTilt += pose.tilt;
    }

    const tf = computeWeaponTransform(
      cw, ch, spec, riotActive, fxState.recoil, swayX, swayY, extraDipY, extraTilt, extraShiftX
    );
    fxState.lastMuzzleWorld = leftHand ? { x: cw - tf.muzzle.x, y: tf.muzzle.y } : tf.muzzle;
    fxState.lastEjectWorld = leftHand ? { x: cw - tf.eject.x, y: tf.eject.y } : tf.eject;

    ctx.save();
    if (leftHand) {
      ctx.translate(cw - tf.anchorX, tf.anchorY);
      ctx.scale(-1, 1);
      ctx.rotate(tf.angle);
    } else {
      ctx.translate(tf.anchorX, tf.anchorY);
      ctx.rotate(tf.angle);
      ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
    }
    ctx.imageSmoothingEnabled = true;

    if (performance.now() < fxState.flashUntil && !THROWABLE_IDS.has(modelId)) {
      const mzLocalX = (spec.muzzle.x - spec.grip.x) * tf.scale;
      const mzLocalY = (spec.muzzle.y - spec.grip.y) * tf.scale;
      drawMuzzleFlash(ctx, mzLocalX, mzLocalY, fxState.soundStyle, fxState.flashSeed);
    }

    ctx.drawImage(
      canvas,
      -spec.grip.x * tf.scale,
      -spec.grip.y * tf.scale,
      W * tf.scale,
      H * tf.scale
    );

    if (isReloading) {
      drawReloadPartsOverlay(ctx, modelId, spec, tf.scale, reloadProg);
    }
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
}
