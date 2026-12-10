// ==========================================================
// weapons_fx.js v9.5
// 基於 v9.0 增量更新：
// 1. 修復左手模式勾選後槍械圖案消失問題（改為本地鏡像變換，避開行動端負縮放陰影渲染 Bug）
// 2. 一槍一原創輪廓（依槍枝 ID 確定性變化配色、槍管、護木、槍托與彈匣）
// 3. 槍械紙娃娃系統（即時繪製瞄具、消音器/槍口、握把、彈匣、槍托、雷射、槍管 7 大配件）
// 4. 新增手持手榴彈模型 (frag) 與修正 SG/SN/B 代碼映射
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
  quad(g, proj(x0, y1, z0), proj(x1, y1, z0), proj(x1, y1, z1), proj(x0, y1, z1), cTop);
  quad(g, proj(x0, y0, z0), proj(x1, y0, z0), proj(x1, y1, z0), proj(x0, y1, z0), cSide);
  quad(g, proj(x0, y0, z0), proj(x0, y1, z0), proj(x0, y1, z1), proj(x0, y0, z1), cBack);
}

// 確定性字串雜湊（確保每把槍都有專屬且固定的外觀輪廓與配色）
function hashWeaponId(str) {
  const s = String(str || "A01");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// 10 套原創戰術塗裝色票（槍身金屬 + 護木/槍托家具 + 細節亮點）
const TACTICAL_PALETTES = [
  { body: ["#64748b", "#475569", "#1e293b"], furn: ["#65a30d", "#4d7c0f", "#365314"], acc: "#2ef2b8" }, // 軍綠
  { body: ["#52525b", "#3f3f46", "#18181b"], furn: ["#334155", "#1e293b", "#0f172a"], acc: "#38bdf8" }, // 暗影黑
  { body: ["#78716c", "#57534e", "#292524"], furn: ["#d97706", "#b45309", "#78350f"], acc: "#fde047" }, // 沙漠沙
  { body: ["#94a3b8", "#64748b", "#334155"], furn: ["#475569", "#334155", "#1e293b"], acc: "#60a5fa" }, // 都市灰
  { body: ["#475569", "#334155", "#0f172a"], furn: ["#92400e", "#78350f", "#451a03"], acc: "#fb923c" }, // 經典胡桃木
  { body: ["#cbd5e1", "#94a3b8", "#475569"], furn: ["#e2e8f0", "#cbd5e1", "#64748b"], acc: "#38bdf8" }, // 極地白
  { body: ["#57534e", "#44403c", "#1c1917"], furn: ["#a16207", "#854d0e", "#422006"], acc: "#facc15" }, // 狼棕色
  { body: ["#334155", "#1e293b", "#0f172a"], furn: ["#1d4ed8", "#1e40af", "#1e3a8a"], acc: "#93c5fd" }, // 特勤深藍
  { body: ["#4b5563", "#374151", "#111827"], furn: ["#b91c1c", "#991b1b", "#450a0a"], acc: "#f87171" }, // 緋紅特戰
  { body: ["#6b7280", "#4b5563", "#1f2937"], furn: ["#0f766e", "#115e59", "#134e4a"], acc: "#2dd4bf" }, // 叢林青
];

function getWeaponStyle(rawWeaponId, modelId) {
  const h = hashWeaponId(rawWeaponId || modelId);
  const pal = TACTICAL_PALETTES[h % TACTICAL_PALETTES.length];
  return {
    pal,
    barrelDelta: ((h >> 4) % 15) - 6,      // -6 ~ +8 槍管長度微調
    handguardStyle: (h >> 8) % 3,          // 0: 導軌 1: 戰術散熱孔 2: 厚重護木
    stockStyle: (h >> 10) % 3,             // 0: 實心托 1: 鏤空折疊托 2: 伸縮戰術托
    magStyle: (h >> 12) % 3,               // 0: 標準 1: 加長/斜角 2: 雙排厚彈匣
    receiverTall: ((h >> 14) % 3) - 1,     // -1 ~ +1 機匣高度變化
  };
}

// Unturned 招牌方塊手與袖口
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
  shotgun: {
    scale: 1.84,
    muzzle: pObj(134, 7, 0),
    grip: pObj(-14, -26, 0),
    eject: pObj(20, 10, 8),
    recoilX: 13,
    recoilY: 17,
    recoilScale: 0.105,
    recoilRot: 0.1,
    shellColor: "#ef4444",
    shellSize: [9.5, 4.5],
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
  frag: {
    scale: 1.9,
    muzzle: pObj(36, 12, 0),
    grip: pObj(-4, -22, 0),
    eject: pObj(20, 14, 4),
    recoilX: 12,
    recoilY: -18,
    recoilScale: 0.06,
    recoilRot: -0.18,
    shellColor: null,
  },
};

// V9.5 75 槍代碼與分類自動映射（修正 SG/SN/B/GL 與手榴彈 frag）
export function resolveWeaponModelId(weaponId) {
  if (!weaponId) return "rifle";
  const raw = String(weaponId).trim();
  const low = raw.toLowerCase();
  if (WEAPON_SPECS[low]) return low;
  if (low === "frag" || low === "grenade") return "frag";
  if (low === "ar" || low === "br" || low === "assault") return "rifle";
  if (low === "dmr" || low === "sr") return "sniper";
  if (low === "sg" || low === "shg") return "shotgun";
  if (low === "hg" || low === "sidearm") return "pistol";
  if (low === "mg") return "lmg";
  if (low === "launcher" || low === "gl") return "rocket";

  const up = raw.toUpperCase();
  if (up.startsWith("SG")) return "shotgun";
  if (up.startsWith("SN")) return "sniper";
  if (up.startsWith("GL")) return "rocket";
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
const MAX_CACHE_ENTRIES = 48;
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

// ── 槍械配件紙娃娃疊加繪製（依 equippedMods 即時畫上 7 大部位） ──
function drawPaperdollAttachments(g, id, mods, barrelEndX) {
  if (!mods || typeof mods !== "object") return;
  const isPistol = id === "pistol";

  // 1) 加長槍管 / 護木 (barrel)
  if (mods.barrel && !isPistol) {
    box(g, barrelEndX - 18, barrelEndX + 10, 2, 10, -4.4, 4.4, "#334155", "#1e293b", "#0f172a");
  }

  // 2) 槍口配件 (muzzle)：消音器或制退器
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

  // 3) 瞄準具 (optic)
  if (mods.optic) {
    const oStr = String(mods.optic).toLowerCase();
    const topY = id === "lmg" ? 19 : (isPistol ? 15 : 16);
    if (oStr.includes("8") || oStr.includes("6") || oStr.includes("sniper") || oStr.includes("04")) {
      // 高倍長狙擊鏡
      box(g, -4, 62, topY + 3, topY + 15, -6.5, 6.5, "#334155", "#1e293b", "#0f172a");
      box(g, 54, 72, topY + 2, topY + 16, -7.8, 7.8, "#475569", "#334155", "#0f172a");
      box(g, -6, -4, topY + 5, topY + 13, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#0284c7");
    } else if (oStr.includes("4") || oStr.includes("2") || oStr.includes("acog") || oStr.includes("03")) {
      // 中倍光學瞄具
      box(g, 2, 42, topY + 2, topY + 13, -6, 6, "#475569", "#334155", "#1e293b");
      box(g, 0, 2, topY + 4, topY + 11, -4, 4, "#38bdf8", "#0284c7", "#0369a1");
    } else {
      // 反射紅點 / 全息鏡
      box(g, 4, 24, topY, topY + 9, -5.5, 5.5, "#334155", "#1e293b", "#0f172a");
      box(g, 12, 16, topY + 3.5, topY + 6, -1.2, 1.2, "#ef4444", "#ef4444", "#ef4444");
    }
  }

  // 4) 前握把 (grip)
  if (mods.grip && !isPistol) {
    box(g, 64, 74, -22, -4, -4, 4, "#1e293b", "#0f172a", "#020617");
  }

  // 5) 擴容彈匣 / 彈鼓 (mag)
  if (mods.mag) {
    const mStr = String(mods.mag).toLowerCase();
    if (!isPistol && (mStr.includes("drum") || mStr.includes("03") || mStr.includes("04"))) {
      box(g, 26, 48, -32, -6, -15, 15, "#334155", "#1e293b", "#0f172a");
    } else if (isPistol) {
      box(g, -14, 4, -46, -32, -4.8, 4.8, "#1e293b", "#0f172a", "#020617");
    } else {
      box(g, 28, 46, -46, -24, -5, 5, "#1e293b", "#0f172a", "#020617");
    }
  }

  // 6) 戰術槍托 (stock)
  if (mods.stock && !isPistol) {
    box(g, -62, -24, -12, 14, -6.5, 6.5, "#475569", "#334155", "#0f172a");
  }

  // 7) 側軌雷射 (laser)
  if (mods.laser) {
    const lx0 = isPistol ? 34 : 66;
    const ly0 = isPistol ? -6 : 2;
    box(g, lx0, lx0 + 22, ly0, ly0 + 7, -11.5, -7.2, "#334155", "#1e293b", "#0f172a");
    box(g, lx0 + 21, lx0 + 24, ly0 + 1.5, ly0 + 5.5, -10.4, -8.2, "#22c55e", "#4ade80", "#16a34a");
  }
}

function renderWeaponModel(g, id, rawWeaponId, equippedMods) {
  // 手持手榴彈模型（選擇手榴彈時顯示）
  if (id === "frag") {
    drawBlockyRightHand(g, -2, -24);
    // 破片手榴彈主體（軍綠方塊＋黃色警示帶）
    box(g, 14, 44, -6, 26, -12, 12, "#4d7c0f", "#3f6212", "#365314");
    box(g, 13.5, 44.5, 12, 17, -12.4, 12.4, "#facc15", "#eab308", "#a16207");
    // 引信頭與握片
    box(g, 22, 36, 26, 35, -6, 6, "#64748b", "#475569", "#1e293b");
    box(g, 36, 46, 8, 33, -4, 4, "#94a3b8", "#64748b", "#334155");
    // 銀色拉環
    box(g, 12, 22, 27, 36, -13, -7, "#e2e8f0", "#cbd5e1", "#94a3b8");
    return;
  }

  const st = getWeaponStyle(rawWeaponId, id);
  const [bTop, bSide, bBack] = st.pal.body;
  const [fTop, fSide, fBack] = st.pal.furn;
  const acc = st.pal.acc;
  const dL = st.barrelDelta;

  if (id === "pistol") {
    const endX = 72 + Math.round(dL * 0.6);
    box(g, -14, 8, -32, -2, -5, 5, fTop, fSide, fBack);
    box(g, -15, 9, -36, -32, -5.5, 5.5, bTop, bSide, bBack);
    drawBlockyRightHand(g, -4, -22);
    box(g, -14, endX - 6, -4, 3, -5.5, 5.5, bTop, bSide, bBack);
    box(g, -16, endX, 3, 15 + st.receiverTall, -6, 6, fTop, bTop, bSide);
    box(g, endX, endX + 4, 5, 11, -3, 3, "#475569", "#334155", "#0f172a");
    box(g, 20, 38, 12, 15.4, -2, 6.2, "#1e293b", "#0f172a", "#0f172a");
    box(g, -15, -10, 15, 18.5, -5.5, -2, "#334155", "#1e293b", acc);
    box(g, -15, -10, 15, 18.5, 2, 5.5, "#334155", "#1e293b", acc);
    box(g, endX - 8, endX - 3, 15, 18.5, -1.6, 1.6, acc, acc, acc);
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "smg") {
    const endX = 108 + dL;
    box(g, 82, endX, 2, 10, -3.5, 3.5, bSide, bBack, "#0f172a");
    const magBottom = st.magStyle === 1 ? -44 : -38;
    box(g, 38, 52 + (st.magStyle === 2 ? 4 : 0), magBottom, -4, -4.2, 4.2, "#334155", "#1e293b", "#0f172a");
    drawBlockyLeftHand(g, 56, -8);
    box(g, 46, 84, -4, 14, -7, 7, fTop, fSide, fBack);
    box(g, -18, 48, -6, 16 + st.receiverTall, -8, 8, bTop, bSide, bBack);
    if (st.stockStyle === 1) {
      box(g, -44, -18, 4, 11, -4, 4, "#475569", "#334155", "#1e293b");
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

  if (id === "shotgun") {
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

  if (id === "rifle") {
    const endX = 136 + dL;
    box(g, 102, endX - 4, 3, 9, -2.8, 2.8, bTop, bSide, bBack);
    box(g, endX - 6, endX + 2, 2, 10, -3.5, 3.5, "#475569", "#334155", "#0f172a");
    box(g, 104, 110, 9, 19, -2, 2, "#475569", "#334155", "#1e293b");
    const magW = st.magStyle === 2 ? 22 : 18;
    const magB = st.magStyle === 1 ? -40 : -34;
    box(g, 28, 28 + magW, magB, -4, -4.5, 4.5, "#475569", "#334155", "#1e293b");
    drawBlockyLeftHand(g, 68, -8);
    box(g, 52, 104, -3, 13 + (st.handguardStyle === 2 ? 2 : 0), -7, 7, fTop, fSide, fBack);
    if (st.handguardStyle === 0) {
      for (let rx = 56; rx <= 96; rx += 10) {
        box(g, rx, rx + 6, 13, 15.2, -3.5, 3.5, "#94a3b8", "#64748b", "#334155");
      }
    } else if (st.handguardStyle === 1) {
      for (let rx = 58; rx <= 94; rx += 12) {
        box(g, rx, rx + 7, 3, 8, -7.6, -7, "#0f172a", "#0f172a", "#0f172a");
      }
    }
    box(g, -22, 54, -6, 16 + st.receiverTall, -8, 8, bTop, bSide, bBack);
    if (st.stockStyle === 1) {
      box(g, -54, -22, 3, 12, -5.5, 5.5, fTop, fSide, fBack);
      box(g, -54, -46, -8, 3, -5.5, 5.5, fTop, fSide, fBack);
    } else {
      box(g, -54, -22, -8, 12, -6, 6, fTop, fSide, fBack);
    }
    box(g, -18, -2, -30, -6, -5, 5, "#334155", "#1e293b", "#0f172a");
    drawBlockyRightHand(g, -12, -24);
    if (!equippedMods?.optic) {
      box(g, 4, 28, 16, 20, -5, 5, "#475569", "#334155", "#1e293b");
      box(g, 15, 18, 20, 23, -1, 1, acc, acc, acc);
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  if (id === "lmg") {
    const endX = 138 + dL;
    box(g, 102, endX, 3, 10, -3.5, 3.5, bTop, bSide, bBack);
    box(g, 24, 58, -32, -2, -13, 8, fTop, fSide, fBack);
    for (let bx = 28; bx <= 50; bx += 6) {
      box(g, bx, bx + 4, -2, 6, -11, -5, "#fde047", "#eab308", "#a16207");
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

  if (id === "sniper") {
    const endX = 164 + dL;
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
    if (!equippedMods?.optic) {
      box(g, 2, 10, 13, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, 44, 52, 13, 21, -4, 4, "#334155", "#1e293b", "#0f172a");
      box(g, -8, 76, 20, 33, -6.5, 6.5, "#475569", "#334155", "#1e293b");
      box(g, 66, 86, 18.5, 34.5, -8, 8, "#64748b", "#475569", "#1e293b");
      box(g, -10, -8, 22, 31, -4.5, 4.5, "#7dd3fc", "#38bdf8", "#38bdf8");
    }
    drawPaperdollAttachments(g, id, equippedMods, endX);
    return;
  }

  // rocket / launcher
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
  const modelId = resolveWeaponModelId(weaponId);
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

// 握把錨定在射擊鍵下方，並讓槍身中軸與中央準心呈一直線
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
  if (modelId === "frag") return;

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
  fxState.flashUntil = modelId === "frag" ? 0 : performance.now() + (soundStyle === "suppressed" ? 36 : 62);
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
  reloadingUntil = 0, reloadMs = 1500, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false,
}) {
  const modelId = resolveWeaponModelId(weaponId);
  fxState.lastWeaponId = modelId;
  fxState.lastLeftHand = Boolean(leftHand);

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
    const { canvas, spec } = getWeaponCanvas(modelId, rawWeaponId || weaponId, equippedMods);

    const tSec = now * 0.0022;
    const sw = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
    const swayX = Math.cos(tSec) * 2.5 * sw;
    const swayY = Math.sin(tSec * 2) * 2.8 * sw;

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
    fxState.lastMuzzleWorld = leftHand ? { x: cw - tf.muzzle.x, y: tf.muzzle.y } : tf.muzzle;
    fxState.lastEjectWorld = leftHand ? { x: cw - tf.eject.x, y: tf.eject.y } : tf.eject;

    ctx.save();
    // 修復行動端左手鏡像消失：以錨點本地水平翻轉，並停用負縮放下的 shadowBlur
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

    if (performance.now() < fxState.flashUntil && modelId !== "frag") {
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
