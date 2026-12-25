// ==========================================================
// GLOBAL AR HUNT V11.5 - 低多邊形精細 3D 關節人物建模、防毒面具外觀、積分造型覆蓋、5 大喪屍與雙骨 IK (characters_3d.js)
// 1. 俐落啞光低多邊形戰術人物：頭盔（ARC 導軌／ComTac 耳機／NVG 支架／護目鏡）、JPC／防彈背心（胸前彈匣袋／對講機／陣營臂章）、戰術背包、護膝與軍靴層次
// 2. 新增 V11.5 喪屍感染區第三人稱防毒面具與雙側濾毒罐 3D 外觀 (gasMaskOn)，並讓內建消音槍 (S12/A12/D07) 於第三人稱自動呈現消音管
// 3. 髮型索引同步呈現多款低模髮型輪廓（平頭／側分／莫西干／短捲／女角馬尾、鮑伯與丸子頭），無頭盔或戴帽時更具辨識度
// 4. 保留 100% 既有功能（5 大喪屍、無人機、機械犬、積分造型、44 款服飾、雙骨 IK、DEM 高程與隱形材質回收）
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=11.5";
import { getSkinById } from "./skins_data.js?v=11.5";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const BUILTIN_SUPPRESSED_IDS = new Set(["S12", "A12", "D07"]);

const SKIN_PALETTE  = [0xf3c6a5, 0xe8b08a, 0xd4946a, 0xa86b43, 0x6f4428];
const HAIR_PALETTE  = [0x1e293b, 0x451a03, 0x92400e, 0xd97706, 0x94a3b8, 0xdc2626, 0x2563eb];
const SHIRT_PALETTE = [0x334155, 0x3f6212, 0x1e3a8a, 0x7f1d1d, 0x78350f, 0x0f766e, 0x475569, 0x18181b];
const PANTS_PALETTE = [0x1e293b, 0x365314, 0x44403c, 0x172554, 0x292524, 0x334155];
const SHOE_PALETTE  = [0x0f172a, 0x451a03, 0x334155, 0x1c1917];

const MOB_STYLE_MAP = {
  grunt:      { body: 0x334155, vest: 0x1e293b, visor: 0xf87171, helmet: 1, gun: "rifle" },
  shooter:    { body: 0x3f3f46, vest: 0x27272a, visor: 0xfb923c, helmet: 1, gun: "rifle" },
  flanker:    { body: 0x1f2937, vest: 0x111827, visor: 0xf59e0b, helmet: 1, gun: "smg" },
  commando:   { body: 0x1e293b, vest: 0x0f172a, visor: 0x38bdf8, helmet: 2, gun: "rifle" },
  sniper:     { body: 0x365314, vest: 0x1a2e05, visor: 0x4ade80, helmet: 1, gun: "sniper" },
  grenadier:  { body: 0x7c2d12, vest: 0x431407, visor: 0xfacc15, helmet: 2, gun: "gl" },
  shield:     { body: 0x1e3a8a, vest: 0x172554, visor: 0x38bdf8, helmet: 3, gun: "pistol", hasShield: true },
  medic:      { body: 0xe2e8f0, vest: 0x0f766e, visor: 0x4ade80, helmet: 1, gun: "smg", isMedic: true },
  rusher:     { body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfef08a, helmet: 1, gun: "smg" },
  drone:      { body: 0x334155, vest: 0x1e293b, visor: 0xef4444, helmet: 0, gun: "smg", isDrone: true },
  flamer:     { body: 0x9a3412, vest: 0x431407, visor: 0xfde047, helmet: 3, gun: "flamer", isFlamer: true },
  heavy_mg:   { body: 0x27272a, vest: 0x18181b, visor: 0xf97316, helmet: 3, gun: "lmg", isHeavyMg: true },
  jammer:     { body: 0x164e63, vest: 0x083344, visor: 0x22d3ee, helmet: 2, gun: "smg", isJammer: true },
  berserker:  { body: 0x991b1b, vest: 0x450a0a, visor: 0xfef08a, helmet: 1, gun: "smg", isDualWield: true },
  wardog:     { body: 0x334155, vest: 0x1e293b, visor: 0xef4444, helmet: 0, gun: "smg", isWardog: true },
  fpv_drone:  { body: 0x1e293b, vest: 0x0f172a, visor: 0xfef08a, helmet: 0, gun: "smg", isDrone: true, isFpv: true },
  juggernaut: { body: 0x18181b, vest: 0x27272a, visor: 0xf97316, helmet: 3, gun: "lmg", isHeavyMg: true, isJuggernaut: true },
  stealth:    { body: 0x1e293b, vest: 0x0f172a, visor: 0x38bdf8, helmet: 2, gun: "smg", isStealth: true },
  bomber:     { body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfacc15, helmet: 1, gun: "pistol", isBomber: true },
  boss:       { body: 0x18181b, vest: 0x991b1b, visor: 0xfde047, helmet: 3, gun: "lmg", isBoss: true },
  // 5 大喪屍
  z_walker:   { skin: 0x6b8e5e, body: 0x3f3f46, vest: 0x27272a, visor: 0xef4444, helmet: 0, gun: "pistol", isZombie: true },
  z_runner:   { skin: 0x7c9070, body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfacc15, helmet: 0, gun: "pistol", isZombie: true, isZombieRunner: true },
  z_spitter:  { skin: 0x4d7c0f, body: 0x1a2e05, vest: 0x365314, visor: 0x4ade80, helmet: 0, gun: "pistol", isZombie: true, isSpitter: true },
  z_bloater:  { skin: 0x5c7a49, body: 0x365314, vest: 0x4d7c0f, visor: 0x84cc16, helmet: 0, gun: "pistol", isZombie: true, isBloater: true },
  z_brute:    { skin: 0x3f4f3c, body: 0x18181b, vest: 0x450a0a, visor: 0xf97316, helmet: 2, gun: "pistol", isZombie: true, isBoss: true, isZombieBrute: true },
};

const characterPool = new Map();
const _targetPos = new THREE.Vector3();

// 雙骨 IK 共用暫存向量與四元數（零每幀記憶體配置）
const _vDown = new THREE.Vector3(0, -1, 0);
const _vDir1 = new THREE.Vector3();
const _vDir2 = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vTmp = new THREE.Vector3();
const _vElbow = new THREE.Vector3();
const _vHandR = new THREE.Vector3();
const _vHandL = new THREE.Vector3();
const _vGrip = new THREE.Vector3();
const _vRightPole = new THREE.Vector3(0.65, -0.65, 0.42);
const _vLeftPole = new THREE.Vector3(-0.55, -0.78, 0.32);
const _qArm = new THREE.Quaternion();
const _qFore = new THREE.Quaternion();
const _qWep = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _eulWep = new THREE.Euler(0, 0, 0, "YXZ");

function solveTwoBoneArm(shoulder, forearm, targetPos, poleDir, L1 = 0.26, L2 = 0.255) {
  _vDir1.subVectors(targetPos, shoulder.position);
  const rawD = _vDir1.length();
  const d = Math.max(0.08, Math.min(L1 + L2 - 0.004, rawD));
  if (rawD > 1e-5) _vDir1.divideScalar(rawD);
  else _vDir1.set(0, -1, 0);

  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  _vPole.copy(poleDir).addScaledVector(_vDir1, -poleDir.dot(_vDir1));
  if (_vPole.lengthSq() < 1e-5) _vPole.set(0, -1, 0);
  else _vPole.normalize();

  _vTmp.copy(_vDir1).multiplyScalar(cosA).addScaledVector(_vPole, sinA).normalize();
  _vElbow.copy(shoulder.position).addScaledVector(_vTmp, L1);

  _qArm.setFromUnitVectors(_vDown, _vTmp);
  shoulder.quaternion.copy(_qArm);

  _vDir2.subVectors(targetPos, _vElbow);
  if (_vDir2.lengthSq() > 1e-6) _vDir2.normalize();
  else _vDir2.copy(_vTmp);

  _qInv.copy(_qArm).invert();
  _vDir2.applyQuaternion(_qInv);
  _qFore.setFromUnitVectors(_vDown, _vDir2);
  forearm.quaternion.copy(_qFore);
}

function disposeRigClonedMaterials(rig) {
  if (!rig?.stealthMats?.length) return;
  for (const m of rig.stealthMats) {
    try { m.dispose?.(); } catch (_) {}
  }
  rig.stealthMats.length = 0;
}

function hashSeed(str) {
  const s = String(str || "0");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function getApparelPoolBySlot(slot) {
  if (typeof window === "undefined") return [];
  const db = window.ApparelDB;
  if (db) {
    if (typeof db.getBySlot === "function") {
      const res = db.getBySlot(slot);
      if (Array.isArray(res) && res.length) return res;
    }
    const all = typeof db.getAll === "function"
      ? db.getAll()
      : (Array.isArray(db.items) ? db.items : (Array.isArray(db.list) ? db.list : (Array.isArray(db.ITEMS) ? db.ITEMS : null)));
    if (Array.isArray(all) && all.length) {
      return all.filter((it) => it && (it.slot === slot || it.cat === slot || it.category === slot));
    }
  }
  if (Array.isArray(window.APPAREL_DATA)) {
    return window.APPAREL_DATA.filter((it) => it && (it.slot === slot || it.cat === slot || it.category === slot));
  }
  return [];
}

function pickApparelItem(slot, seedKey, { minTier = 1, maxTier = 5, preferStyles = null, excludeStyles = null } = {}) {
  const pool = getApparelPoolBySlot(slot);
  if (!pool.length) return null;

  let filtered = pool.filter((it) => {
    const t = Number(it.tier || 1);
    return t >= minTier && t <= maxTier;
  });
  if (!filtered.length) filtered = pool;

  if (Array.isArray(excludeStyles) && excludeStyles.length) {
    const clean = filtered.filter((it) => !excludeStyles.includes(it.style));
    if (clean.length) filtered = clean;
  }
  if (Array.isArray(preferStyles) && preferStyles.length) {
    const pref = filtered.filter((it) => preferStyles.includes(it.style));
    if (pref.length) filtered = pref;
  }

  const idx = hashSeed(`${seedKey}_${slot}`) % filtered.length;
  return filtered[idx] || null;
}

function pickColor(palette, idx, fallback) {
  const n = Number(idx);
  if (!Number.isFinite(n)) return fallback;
  return palette[((Math.floor(n) % palette.length) + palette.length) % palette.length];
}

function parseHexColor(val, fallback = 0x334155) {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string") {
    const s = val.trim().replace(/^#/, "");
    const n = parseInt(s, 16);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function addPart(parent, w, h, d, color, pos = null, opts = null, rot = null) {
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || {});
  const mesh = new THREE.Mesh(UNIT_BOX, mat);
  mesh.scale.set(w, h, d);
  if (pos) mesh.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(mesh);
  return mesh;
}

// ── 低多邊形第三人稱持槍（支援主武配件外觀同步：消音／瞄具／彈鼓／雷射／握把） ──
function buildHeldWeapon3D(gunType, accentCol = 0x38bdf8, weaponMods = null) {
  const g = new THREE.Group();
  let muzzleZ = -0.60;
  let muzzleY = 0.025;
  let isFlame = false;

  const mods = weaponMods && typeof weaponMods === "object" ? weaponMods : null;
  const muzStr = String(mods?.muzzle || "").toLowerCase();
  const hasSup = Boolean(muzStr && (muzStr.includes("sup") || muzStr.includes("sil")));
  const optStr = String(mods?.optic || "").toLowerCase();
  const magStr = String(mods?.mag || "").toLowerCase();
  const hasDrum = Boolean(magStr && magStr.includes("drum"));
  const hasLaser = Boolean(mods?.laser);
  const hasGrip = Boolean(mods?.grip);

  if (gunType === "pistol") {
    addPart(g, 0.044, 0.048, 0.22, 0x334155, [0, 0.024, -0.09], { metalness: 0.62, roughness: 0.36 });
    addPart(g, 0.038, 0.024, 0.20, 0x1e293b, [0, -0.008, -0.08], { roughness: 0.72 });
    addPart(g, 0.038, 0.092, 0.052, 0x18181b, [0, -0.044, 0.0], { roughness: 0.85 }, [0.16, 0, 0]);
    if (hasSup) {
      addPart(g, 0.034, 0.034, 0.14, 0x18181b, [0, 0.026, -0.26], { metalness: 0.45, roughness: 0.55 });
      muzzleZ = -0.34;
    } else {
      muzzleZ = -0.22;
    }
    if (optStr) {
      addPart(g, 0.030, 0.022, 0.042, 0x18181b, [0, 0.058, -0.05], { metalness: 0.55 });
      addPart(g, 0.012, 0.012, 0.012, accentCol, [0, 0.060, -0.06], { emissive: accentCol, emissiveIntensity: 1.1 });
    }
    muzzleY = 0.024;
  } else if (gunType === "rocket") {
    addPart(g, 0.095, 0.095, 0.86, 0x4d7c0f, [0, 0.08, -0.04], { roughness: 0.72, metalness: 0.22 });
    addPart(g, 0.125, 0.125, 0.14, 0x1e293b, [0, 0.08, 0.42], { roughness: 0.80 });
    addPart(g, 0.115, 0.115, 0.08, 0x1e293b, [0, 0.08, -0.46], { roughness: 0.75 });
    addPart(g, 0.102, 0.102, 0.06, 0xfacc15, [0, 0.08, -0.26], { roughness: 0.50 });
    addPart(g, 0.045, 0.10, 0.055, 0x1e293b, [0, 0.0, 0.0], { roughness: 0.84 });
    addPart(g, 0.042, 0.09, 0.050, 0x1e293b, [0, 0.005, -0.18], { roughness: 0.84 });
    addPart(g, 0.028, 0.055, 0.035, 0x334155, [-0.045, 0.15, -0.22], { metalness: 0.60 });
    muzzleZ = -0.54;
    muzzleY = 0.08;
  } else if (gunType === "flamer") {
    isFlame = true;
    addPart(g, 0.085, 0.095, 0.42, 0x431407, [0, 0.02, -0.14], { metalness: 0.52, roughness: 0.48 });
    addPart(g, 0.055, 0.055, 0.32, 0x9a3412, [0, 0.03, -0.46], { metalness: 0.62 });
    addPart(g, 0.070, 0.070, 0.06, 0xf97316, [0, 0.03, -0.62], { metalness: 0.68 });
    addPart(g, 0.075, 0.075, 0.16, 0xdc2626, [0, -0.06, -0.24], { roughness: 0.55 });
    muzzleZ = -0.68;
    muzzleY = 0.03;
  } else if (gunType === "sniper") {
    addPart(g, 0.052, 0.088, 0.23, 0x1e293b, [0, 0.01, 0.14], { roughness: 0.80 });
    addPart(g, 0.056, 0.030, 0.10, 0x0f172a, [0, 0.062, 0.12], { roughness: 0.78 }); // 貼腮托
    addPart(g, 0.055, 0.074, 0.44, 0x365314, [0, 0.02, -0.15], { roughness: 0.72 });
    addPart(g, 0.030, 0.030, 0.48, 0x475569, [0, 0.032, -0.52], { metalness: 0.72, roughness: 0.34 });
    addPart(g, 0.044, 0.044, 0.06, 0x1e293b, [0, 0.032, -0.76], { metalness: 0.68 }); // 制退器
    addPart(g, 0.046, 0.046, 0.28, 0x1e293b, [0, 0.088, -0.18], { metalness: 0.58 });
    addPart(g, 0.036, 0.036, 0.015, accentCol, [0, 0.088, -0.32], { emissive: accentCol, emissiveIntensity: 1.2 });
    if (hasSup) {
      addPart(g, 0.044, 0.044, 0.18, 0x18181b, [0, 0.032, -0.84], { metalness: 0.45, roughness: 0.55 });
      muzzleZ = -0.94;
    } else {
      muzzleZ = -0.80;
    }
    muzzleY = 0.032;
  } else if (gunType === "lmg") {
    addPart(g, 0.058, 0.095, 0.20, 0x1e293b, [0, 0.01, 0.14], { roughness: 0.80 });
    addPart(g, 0.085, 0.105, 0.48, 0x334155, [0, 0.02, -0.16], { metalness: 0.58, roughness: 0.46 });
    addPart(g, 0.038, 0.014, 0.34, 0x475569, [0, 0.076, -0.14], { metalness: 0.65 }); // 頂部導軌
    addPart(g, 0.042, 0.042, 0.34, 0x475569, [0, 0.03, -0.50], { metalness: 0.72 });
    addPart(g, 0.12, 0.11, 0.12, 0x4d7c0f, [0, -0.08, -0.18], { roughness: 0.76 });
    addPart(g, 0.05, 0.03, 0.04, 0xfde047, [-0.04, -0.02, -0.18], { metalness: 0.82 });
    muzzleZ = hasSup ? -0.82 : -0.69;
    if (hasSup) addPart(g, 0.052, 0.052, 0.16, 0x18181b, [0, 0.03, -0.73], { metalness: 0.45, roughness: 0.55 });
    muzzleY = 0.03;
  } else if (gunType === "shotgun") {
    addPart(g, 0.052, 0.088, 0.21, 0x78350f, [0, 0.005, 0.13], { roughness: 0.82 });
    addPart(g, 0.058, 0.072, 0.38, 0x334155, [0, 0.02, -0.12], { metalness: 0.55, roughness: 0.44 });
    addPart(g, 0.036, 0.036, 0.34, 0x475569, [0, 0.04, -0.44], { metalness: 0.70 });
    addPart(g, 0.032, 0.032, 0.30, 0x1e293b, [0, 0.005, -0.42], { metalness: 0.58 });
    addPart(g, 0.064, 0.055, 0.16, 0x78350f, [0, 0.005, -0.34], { roughness: 0.82 });
    muzzleZ = hasSup ? -0.76 : -0.63;
    if (hasSup) addPart(g, 0.048, 0.048, 0.14, 0x18181b, [0, 0.04, -0.68], { metalness: 0.45, roughness: 0.55 });
    muzzleY = 0.04;
  } else if (gunType === "gl") {
    addPart(g, 0.052, 0.088, 0.19, 0x1e293b, [0, 0.01, 0.12], { roughness: 0.80 });
    addPart(g, 0.11, 0.11, 0.18, 0x334155, [0, 0.02, -0.16], { metalness: 0.58 });
    addPart(g, 0.114, 0.06, 0.14, 0xeab308, [0, 0.02, -0.16], { metalness: 0.62 });
    addPart(g, 0.065, 0.065, 0.28, 0x475569, [0, 0.03, -0.38], { metalness: 0.64 });
    muzzleZ = -0.54;
    muzzleY = 0.03;
  } else if (gunType === "smg") {
    addPart(g, 0.046, 0.074, 0.16, 0x1e293b, [0, 0.015, 0.10], { roughness: 0.80 });
    addPart(g, 0.054, 0.072, 0.34, 0x334155, [0, 0.02, -0.14], { metalness: 0.52, roughness: 0.48 });
    addPart(g, 0.030, 0.012, 0.24, 0x64748b, [0, 0.060, -0.12], { metalness: 0.65 });
    if (hasDrum) {
      addPart(g, 0.105, 0.105, 0.07, 0x1e293b, [0, -0.065, -0.18], { metalness: 0.45 });
    } else {
      addPart(g, 0.032, 0.15, 0.045, 0x1e293b, [0, -0.08, -0.18], { metalness: 0.45 });
    }
    if (hasSup) {
      addPart(g, 0.040, 0.040, 0.16, 0x18181b, [0, 0.022, -0.39], { metalness: 0.45, roughness: 0.55 });
      muzzleZ = -0.48;
    } else {
      muzzleZ = -0.34;
    }
    if (optStr) {
      addPart(g, 0.038, 0.034, 0.068, 0x1e293b, [0, 0.080, -0.10], { metalness: 0.58 });
    }
    if (hasLaser) {
      addPart(g, 0.024, 0.024, 0.065, 0x1e293b, [0.038, 0.025, -0.24], { metalness: 0.55 });
    }
    muzzleY = 0.022;
  } else {
    // 突擊步槍 / 戰步：低多邊形精細化輪廓（托墊、上導軌、護木槽、斜彈匣與配件）
    addPart(g, 0.050, 0.092, 0.20, 0x1e293b, [0, 0.01, 0.14], { roughness: 0.78 });
    addPart(g, 0.054, 0.098, 0.024, 0x0f172a, [0, 0.01, 0.245], { roughness: 0.90 }); // 橡膠托墊
    addPart(g, 0.058, 0.076, 0.44, 0x334155, [0, 0.02, -0.16], { metalness: 0.52, roughness: 0.46 });
    addPart(g, 0.032, 0.012, 0.36, 0x64748b, [0, 0.062, -0.16], { metalness: 0.65 }); // 頂部導軌
    addPart(g, 0.030, 0.030, 0.26, 0x475569, [0, 0.025, -0.46], { metalness: 0.70 });
    if (hasDrum) {
      addPart(g, 0.125, 0.115, 0.075, 0x1e293b, [0, -0.065, -0.20], { metalness: 0.45 });
    } else {
      addPart(g, 0.036, 0.145, 0.062, 0x1e293b, [0, -0.075, -0.20], { metalness: 0.45 }, [-0.15, 0, 0]);
    }
    if (hasGrip) {
      addPart(g, 0.028, 0.082, 0.032, 0x1e293b, [0, -0.052, -0.32], { roughness: 0.82 });
    }
    if (hasLaser) {
      addPart(g, 0.026, 0.026, 0.075, 0x1e293b, [0.040, 0.028, -0.31], { metalness: 0.55 });
    }
    if (optStr.includes("6") || optStr.includes("8") || optStr.includes("4") || optStr.includes("acog")) {
      addPart(g, 0.044, 0.044, 0.18, 0x1e293b, [0, 0.088, -0.14], { metalness: 0.60 });
      addPart(g, 0.030, 0.030, 0.014, accentCol, [0, 0.088, -0.232], { emissive: accentCol, emissiveIntensity: 1.2 });
    } else {
      addPart(g, 0.042, 0.038, 0.08, 0x1e293b, [0, 0.080, -0.12], { metalness: 0.58 });
      addPart(g, 0.014, 0.014, 0.014, accentCol, [0, 0.082, -0.16], { emissive: accentCol, emissiveIntensity: 1.2 });
    }
    if (hasSup) {
      addPart(g, 0.042, 0.042, 0.18, 0x18181b, [0, 0.025, -0.64], { metalness: 0.45, roughness: 0.55 });
      muzzleZ = -0.75;
    } else {
      addPart(g, 0.038, 0.038, 0.05, 0x1e293b, [0, 0.025, -0.58], { metalness: 0.68 });
      muzzleZ = -0.62;
    }
    muzzleY = 0.025;
  }

  const muzzleFlash = new THREE.Group();
  muzzleFlash.position.set(0, muzzleY, muzzleZ);
  if (isFlame) {
    addPart(muzzleFlash, 0.22, 0.22, 0.65, 0xf97316, [0, 0, -0.32], {
      emissive: 0xea580c, emissiveIntensity: 2.8, opacity: 0.85, transparent: true,
    });
    addPart(muzzleFlash, 0.12, 0.12, 0.42, 0xfef08a, [0, 0, -0.20], {
      emissive: 0xfef08a, emissiveIntensity: 3.2, opacity: 0.94, transparent: true,
    });
  } else {
    const fSc = hasSup ? 0.42 : 1.0;
    addPart(muzzleFlash, 0.24 * fSc, 0.055 * fSc, 0.055 * fSc, hasSup ? 0xcbd5e1 : 0xfb923c, [0, 0, -0.04], {
      emissive: hasSup ? 0x94a3b8 : 0xf97316, emissiveIntensity: hasSup ? 1.4 : 2.6, opacity: hasSup ? 0.68 : 0.92, transparent: true,
    });
    addPart(muzzleFlash, 0.055 * fSc, 0.24 * fSc, 0.055 * fSc, hasSup ? 0xcbd5e1 : 0xfb923c, [0, 0, -0.04], {
      emissive: hasSup ? 0x94a3b8 : 0xf97316, emissiveIntensity: hasSup ? 1.4 : 2.6, opacity: hasSup ? 0.68 : 0.92, transparent: true,
    });
    addPart(muzzleFlash, 0.10 * fSc, 0.10 * fSc, 0.14 * fSc, hasSup ? 0xf8fafc : 0xfef08a, [0, 0, -0.06], {
      emissive: hasSup ? 0xe2e8f0 : 0xfef08a, emissiveIntensity: hasSup ? 1.8 : 3.0, opacity: 0.96, transparent: true,
    });
  }
  muzzleFlash.visible = false;
  g.add(muzzleFlash);
  g.userData.muzzleFlash = muzzleFlash;
  return g;
}

function buildRiotShield3D() {
  const g = new THREE.Group();
  addPart(g, 0.52, 0.96, 0.045, 0x1e293b, [0, 0, 0], { metalness: 0.58, roughness: 0.42 });
  addPart(g, 0.54, 0.05, 0.052, 0x0f172a, [0, 0.46, 0], { metalness: 0.68 });
  addPart(g, 0.54, 0.05, 0.052, 0x0f172a, [0, -0.46, 0], { metalness: 0.68 });
  addPart(g, 0.36, 0.18, 0.052, 0x7dd3fc, [0, 0.24, 0], {
    opacity: 0.52, transparent: true, roughness: 0.15, metalness: 0.3, emissive: 0x0284c7, emissiveIntensity: 0.35,
  });
  addPart(g, 0.46, 0.06, 0.054, 0x334155, [0, 0.08, 0], { metalness: 0.7 });
  addPart(g, 0.38, 0.022, 0.056, 0x38bdf8, [0, -0.02, 0], { emissive: 0x38bdf8, emissiveIntensity: 0.9 });
  return g;
}

// ── V11.5 第三人稱防毒面具與雙側濾毒罐（進駐喪屍感染區時穿戴顯示） ──
function buildGasMask3D(head) {
  // 橡膠呼吸器主罩體
  addPart(head, 0.260, 0.118, 0.085, 0x18181b, [0, 0.108, -0.125], { roughness: 0.85, metalness: 0.12 });
  // 中央排氣閥外蓋
  addPart(head, 0.088, 0.072, 0.042, 0x334155, [0, 0.098, -0.172], { metalness: 0.55, roughness: 0.48 });
  // 雙側旋入式濾毒罐＋綠色識別環
  [-1, 1].forEach((side) => {
    addPart(head, 0.078, 0.078, 0.088, 0x1f2937, [side * 0.142, 0.095, -0.142], { metalness: 0.42, roughness: 0.55 }, [0, side * -0.32, 0]);
    addPart(head, 0.082, 0.018, 0.092, 0x22c55e, [side * 0.145, 0.095, -0.148], { emissive: 0x16a34a, emissiveIntensity: 0.65 }, [0, side * -0.32, 0]);
  });
}

// ── 四軸無人機（偵察無人機 / FPV 自殺無人機） ──
function createDroneRig(profile) {
  const isFpv = Boolean(profile.isFpv);
  const sc = isFpv ? 0.78 : 1.0;
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, isFpv ? 1.35 : 1.45, 0);
  bodyPivot.scale.set(sc, sc, sc);
  root.add(bodyPivot);

  addPart(bodyPivot, 0.42, 0.16, 0.48, isFpv ? 0x0f172a : 0x1e293b, [0, 0, 0], { metalness: 0.65, roughness: 0.35 });
  addPart(bodyPivot, 0.34, 0.08, 0.36, 0x334155, [0, 0.10, 0], { metalness: 0.55 });
  addPart(bodyPivot, 0.18, 0.10, 0.08, 0x0f172a, [0, -0.01, -0.25], { metalness: 0.7 });
  const eyeMesh = addPart(bodyPivot, 0.11, 0.06, 0.04, profile.visorCol || 0xef4444, [0, -0.01, -0.29], {
    emissive: profile.visorCol || 0xef4444, emissiveIntensity: 1.8,
  });

  let blinkLed = null;
  let muzzleFlash = null;
  if (isFpv) {
    addPart(bodyPivot, 0.22, 0.20, 0.42, 0xdc2626, [0, -0.18, -0.04], { roughness: 0.45 });
    addPart(bodyPivot, 0.24, 0.22, 0.08, 0xfacc15, [0, -0.18, -0.14], { roughness: 0.4 });
    blinkLed = addPart(bodyPivot, 0.10, 0.10, 0.10, 0xef4444, [0, 0.16, 0], {
      emissive: 0xef4444, emissiveIntensity: 2.8,
    });
  } else {
    addPart(bodyPivot, 0.06, 0.06, 0.26, 0x475569, [0, -0.12, -0.14], { metalness: 0.75 });
    muzzleFlash = new THREE.Group();
    muzzleFlash.position.set(0, -0.12, -0.32);
    addPart(muzzleFlash, 0.20, 0.05, 0.05, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
    addPart(muzzleFlash, 0.05, 0.20, 0.05, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
    muzzleFlash.visible = false;
    bodyPivot.add(muzzleFlash);
  }

  const rotors = [];
  const armOffsets = [[-0.36, 0.04, -0.34], [0.36, 0.04, -0.34], [-0.36, 0.04, 0.34], [0.36, 0.04, 0.34]];
  armOffsets.forEach(([ax, ay, az]) => {
    addPart(bodyPivot, 0.06, 0.04, 0.44, 0x475569, [ax * 0.5, ay - 0.02, az * 0.5], { metalness: 0.6 }, [0, Math.atan2(ax, az), 0]);
    addPart(bodyPivot, 0.10, 0.09, 0.10, 0x0f172a, [ax, ay, az], { metalness: 0.7 });
    const rotor = new THREE.Group();
    rotor.position.set(ax, ay + 0.06, az);
    addPart(rotor, 0.46, 0.015, 0.045, 0x94a3b8, [0, 0, 0], { metalness: 0.5, opacity: 0.85, transparent: true });
    addPart(rotor, 0.045, 0.015, 0.46, 0x94a3b8, [0, 0, 0], { metalness: 0.5, opacity: 0.85, transparent: true });
    bodyPivot.add(rotor);
    rotors.push(rotor);
  });

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 1.92, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.08, 0.08, 0.08, 0xfde047, [Math.cos(ang) * 0.24, 0, Math.sin(ang) * 0.24], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  return {
    root, bodyPivot, isDrone: true, isFpv, rotors, eyeMesh, blinkLed, muzzleFlash, stunGroup,
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

// ── 四足武裝機械戰犬（Wardog） ──
function createWardogRig(profile) {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  addPart(bodyPivot, 0.34, 0.22, 0.86, 0x334155, [0, 0.48, 0], { metalness: 0.62, roughness: 0.38 });
  addPart(bodyPivot, 0.38, 0.14, 0.42, 0x1e293b, [0, 0.50, -0.10], { metalness: 0.68 });
  addPart(bodyPivot, 0.24, 0.18, 0.26, 0x1e293b, [0, 0.54, -0.50], { metalness: 0.65 });
  addPart(bodyPivot, 0.18, 0.06, 0.04, 0xef4444, [0, 0.55, -0.64], { emissive: 0xef4444, emissiveIntensity: 2.0 });
  addPart(bodyPivot, 0.12, 0.10, 0.38, 0x475569, [0, 0.66, -0.14], { metalness: 0.78 });
  const muzzleFlash = new THREE.Group();
  muzzleFlash.position.set(0, 0.66, -0.40);
  addPart(muzzleFlash, 0.18, 0.045, 0.045, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
  addPart(muzzleFlash, 0.045, 0.18, 0.045, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
  muzzleFlash.visible = false;
  bodyPivot.add(muzzleFlash);

  const makeDogLeg = (sx, sz) => {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.20, 0.42, sz * 0.32);
    bodyPivot.add(leg);
    addPart(leg, 0.08, 0.24, 0.09, 0x475569, [0, -0.12, 0], { metalness: 0.65 });
    addPart(leg, 0.065, 0.22, 0.07, 0x1e293b, [0, -0.32, 0.03], { metalness: 0.7 }, [0.16, 0, 0]);
    return leg;
  };
  const dogLegs = [makeDogLeg(-1, -1), makeDogLeg(1, -1), makeDogLeg(-1, 1), makeDogLeg(1, 1)];

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 0.96, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.07, 0.07, 0.07, 0xfde047, [Math.cos(ang) * 0.20, 0, Math.sin(ang) * 0.20], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  return {
    root, bodyPivot, isWardog: true, dogLegs, muzzleFlash, stunGroup,
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

// ── 低模髮型輪廓繪製（依性別與 hairIdx 呈現多種清晰髮型） ──
function buildHair3D(head, hairCol, hairIdx = 0, isFemale = false, underHat = false) {
  const variant = ((Math.floor(Number(hairIdx) || 0) % 5) + 5) % 5;
  if (underHat) {
    // 戴鴨舌帽／貝雷帽／奔尼帽時只露後腦與鬢角，女角馬尾由帽後透出
    addPart(head, 0.282, 0.10, 0.095, hairCol, [0, 0.175, 0.108], { roughness: 0.92 });
    if (isFemale && (variant === 0 || variant === 2 || variant === 4)) {
      addPart(head, 0.095, 0.18, 0.085, hairCol, [0, 0.12, 0.185], { roughness: 0.90 }, [0.22, 0, 0]);
    }
    return;
  }

  // 基礎頭頂覆蓋層
  addPart(head, 0.288, 0.085, 0.288, hairCol, [0, 0.295, 0.004], { roughness: 0.92 });
  addPart(head, 0.284, 0.155, 0.088, hairCol, [0, 0.198, 0.112], { roughness: 0.92 });

  if (isFemale) {
    if (variant === 0 || variant === 2) {
      // 戰術馬尾 + 側瀏海
      addPart(head, 0.288, 0.052, 0.06, hairCol, [0, 0.262, -0.126], { roughness: 0.92 });
      addPart(head, 0.092, 0.21, 0.082, hairCol, [0, 0.155, 0.188], { roughness: 0.90 }, [0.24, 0, 0]);
      addPart(head, 0.055, 0.036, 0.055, 0x0f172a, [0, 0.235, 0.165], { roughness: 0.75 });
    } else if (variant === 1 || variant === 3) {
      // 及肩鮑伯短髮
      addPart(head, 0.048, 0.22, 0.17, hairCol, [-0.142, 0.175, 0.03], { roughness: 0.92 });
      addPart(head, 0.048, 0.22, 0.17, hairCol, [0.142, 0.175, 0.03], { roughness: 0.92 });
      addPart(head, 0.288, 0.052, 0.06, hairCol, [0, 0.264, -0.126], { roughness: 0.92 });
    } else {
      // 高丸子包頭
      addPart(head, 0.115, 0.095, 0.105, hairCol, [0, 0.345, 0.095], { roughness: 0.92 });
      addPart(head, 0.286, 0.045, 0.055, hairCol, [0, 0.265, -0.125], { roughness: 0.92 });
    }
    return;
  }

  if (variant === 1) {
    // 側分戰術瀏海
    addPart(head, 0.20, 0.062, 0.075, hairCol, [-0.045, 0.282, -0.118], { roughness: 0.92 }, [0, 0, 0.12]);
  } else if (variant === 2) {
    // 莫西干脊冠
    addPart(head, 0.095, 0.072, 0.26, hairCol, [0, 0.355, -0.005], { roughness: 0.90 });
  } else if (variant === 3) {
    // 蓬鬆戰術微捲頂
    addPart(head, 0.255, 0.065, 0.245, hairCol, [0, 0.342, -0.015], { roughness: 0.92 });
    addPart(head, 0.292, 0.055, 0.065, hairCol, [0, 0.262, -0.128], { roughness: 0.92 });
  } else if (variant === 4) {
    // 兩側剃短平頭
    addPart(head, 0.245, 0.042, 0.245, hairCol, [0, 0.335, 0.002], { roughness: 0.92 });
  } else {
    // 經典俐落短髮
    addPart(head, 0.288, 0.05, 0.06, hairCol, [0, 0.265, -0.125], { roughness: 0.92 });
  }
}

// ── 精細頭部穿戴裝備（帽子 / 貝雷帽 / 奔尼帽 / 鋼盔 / FAST / Altyn / 奈米光學盔） ──
function buildHeadgear3D(head, profile) {
  const {
    hairCol, hairIdx, isFemale, visorCol, helmetTier, headStyle, headCol, headAcc,
    isBoss, isFlamer,
  } = profile;

  const hCol = headCol ?? (isBoss ? 0x7f1d1d : (isFlamer ? 0x9a3412 : (helmetTier >= 3 ? 0x1e293b : (helmetTier === 2 ? 0x334155 : 0x3f6212))));
  const aCol = headAcc ?? 0x1e293b;
  const style = headStyle || (helmetTier >= 3 ? "altyn" : (helmetTier === 2 ? "fast" : (helmetTier === 1 ? "helmet" : "none")));

  if (style === "none") {
    buildHair3D(head, hairCol, hairIdx, isFemale, false);
    return;
  }

  if (style === "cap") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true);
    addPart(head, 0.296, 0.105, 0.296, hCol, [0, 0.29, 0.004], { roughness: 0.86 });
    addPart(head, 0.255, 0.032, 0.255, hCol, [0, 0.345, 0.004], { roughness: 0.86 });
    addPart(head, 0.27, 0.024, 0.155, hCol, [0, 0.244, -0.188], { roughness: 0.85 }, [0.10, 0, 0]);
    addPart(head, 0.088, 0.048, 0.016, aCol, [0, 0.295, -0.150], { roughness: 0.65 }); // 魔鬼氈臂章位
    return;
  }

  if (style === "beanie") {
    addPart(head, 0.295, 0.13, 0.295, hCol, [0, 0.30, 0.005], { roughness: 0.94 });
    addPart(head, 0.310, 0.056, 0.310, aCol, [0, 0.248, 0.005], { roughness: 0.92 });
    addPart(head, 0.24, 0.045, 0.24, hCol, [0, 0.365, 0.01], { roughness: 0.94 });
    return;
  }

  if (style === "boonie") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true);
    addPart(head, 0.29, 0.10, 0.29, hCol, [0, 0.295, 0], { roughness: 0.88 });
    addPart(head, 0.302, 0.034, 0.302, aCol, [0, 0.265, 0], { roughness: 0.82 });
    addPart(head, 0.44, 0.022, 0.44, hCol, [0, 0.245, 0], { roughness: 0.88 });
    return;
  }

  if (style === "beret") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true);
    addPart(head, 0.308, 0.085, 0.308, hCol, [0.025, 0.295, 0], { roughness: 0.86 }, [0, 0, -0.16]);
    addPart(head, 0.296, 0.032, 0.296, 0x18181b, [0, 0.255, 0], { roughness: 0.78 });
    addPart(head, 0.046, 0.046, 0.016, aCol, [-0.07, 0.295, -0.154], { metalness: 0.82, roughness: 0.28 });
    return;
  }

  // 防彈頭盔基礎穹頂（切角階梯低模）
  addPart(head, 0.316, 0.135, 0.316, hCol, [0, 0.268, 0.005], { metalness: 0.28, roughness: 0.62 });
  addPart(head, 0.270, 0.042, 0.270, hCol, [0, 0.346, 0.005], { metalness: 0.28, roughness: 0.62 }); // 盔頂切面
  addPart(head, 0.306, 0.095, 0.19, hCol, [0, 0.184, 0.072], { metalness: 0.28, roughness: 0.62 });
  addPart(head, 0.282, 0.024, 0.04, 0x18181b, [0, 0.058, -0.05], { roughness: 0.88 }); // 下巴固定帶

  if (style === "helmet") {
    // 制式 ACH/MICH 鋼盔：護目鏡鬆緊帶＋盔前收納護目鏡
    addPart(head, 0.324, 0.030, 0.322, 0x18181b, [0, 0.268, 0.005], { roughness: 0.85 });
    addPart(head, 0.22, 0.064, 0.042, 0x0f172a, [0, 0.275, -0.162], { roughness: 0.55 });
    addPart(head, 0.185, 0.042, 0.048, aCol, [0, 0.275, -0.166], { roughness: 0.25, metalness: 0.45 });
  } else if (style === "fast") {
    // OPS-CORE FAST 特勤高切盔：ARC 側導軌＋ComTac 抗噪耳機＋麥克風桿＋雙管 NVG＋盔頂頻閃燈＋配重袋
    addPart(head, 0.336, 0.036, 0.19, aCol, [0, 0.232, -0.01], { metalness: 0.62, roughness: 0.42 });
    addPart(head, 0.050, 0.108, 0.098, 0x18181b, [-0.166, 0.162, 0.01], { roughness: 0.68 });
    addPart(head, 0.050, 0.108, 0.098, 0x18181b, [0.166, 0.162, 0.01], { roughness: 0.68 });
    addPart(head, 0.022, 0.016, 0.12, 0x0f172a, [-0.14, 0.11, -0.065], { metalness: 0.5 }); // 麥克風桿
    addPart(head, 0.115, 0.062, 0.082, 0x0f172a, [0, 0.312, -0.168], { metalness: 0.70 });
    addPart(head, 0.032, 0.032, 0.050, visorCol, [-0.032, 0.312, -0.208], { emissive: visorCol, emissiveIntensity: 1.0 });
    addPart(head, 0.032, 0.032, 0.050, visorCol, [0.032, 0.312, -0.208], { emissive: visorCol, emissiveIntensity: 1.0 });
    addPart(head, 0.13, 0.055, 0.045, aCol, [0, 0.255, 0.168], { roughness: 0.80 }); // 後腦配重電池袋
    addPart(head, 0.055, 0.024, 0.075, 0x334155, [0, 0.372, 0.01], { metalness: 0.55 }); // 頂部 IR 敵我識別燈
  } else if (style === "altyn") {
    addPart(head, 0.332, 0.192, 0.062, aCol, [0, 0.155, -0.155], { metalness: 0.65, roughness: 0.38 });
    addPart(head, 0.225, 0.042, 0.068, 0x090d16, [0, 0.195, -0.162], { roughness: 0.2, metalness: 0.8 });
    addPart(head, 0.046, 0.072, 0.062, 0x475569, [-0.172, 0.21, -0.02], { metalness: 0.72 });
    addPart(head, 0.046, 0.072, 0.062, 0x475569, [0.172, 0.21, -0.02], { metalness: 0.72 });
    addPart(head, 0.018, 0.14, 0.018, 0x64748b, [-0.175, 0.30, 0.02], { metalness: 0.8 }); // Altyn 通訊短天線
  } else if (style === "exo") {
    addPart(head, 0.332, 0.242, 0.322, hCol, [0, 0.185, -0.008], { metalness: 0.70, roughness: 0.28 });
    addPart(head, 0.272, 0.085, 0.046, aCol, [0, 0.20, -0.168], {
      emissive: aCol, emissiveIntensity: 1.4, roughness: 0.15,
    });
    addPart(head, 0.03, 0.12, 0.03, aCol, [0.175, 0.28, 0.02], { emissive: aCol, emissiveIntensity: 0.9 });
    addPart(head, 0.03, 0.08, 0.03, 0x94a3b8, [-0.175, 0.26, 0.02], { metalness: 0.8 });
  }
}

// ── 精細外衣／JPC／防彈背心建模（胸前彈匣袋、露頭彈匣、無線電 PTT 與陣營辨識章） ──
function buildVest3D(torso, profile, torsoW) {
  const {
    hasVest, vestCol, vestAcc, vestStyle, isMedic, isBoss, isHeavyMg, isJuggernaut, isAlly,
  } = profile;
  if (!hasVest && !vestStyle) return;

  const style = vestStyle || (isJuggernaut || isBoss ? "jugg" : (isHeavyMg ? "heavy" : "plate"));
  const vCol = vestCol ?? 0x1e293b;
  const aCol = vestAcc ?? 0x0f172a;

  if (style === "coat") {
    addPart(torso, torsoW + 0.032, 0.48, 0.26, vCol, [0, 0.25, 0], { roughness: 0.82 });
    addPart(torso, 0.024, 0.46, 0.02, aCol, [0, 0.25, -0.132], { metalness: 0.45 });
    addPart(torso, torsoW * 0.78, 0.075, 0.24, aCol, [0, 0.505, 0.01], { roughness: 0.80 });
    addPart(torso, 0.11, 0.10, 0.03, aCol, [-0.12, 0.15, -0.132], { roughness: 0.82 });
    addPart(torso, 0.11, 0.10, 0.03, aCol, [0.12, 0.15, -0.132], { roughness: 0.82 });
    return;
  }

  if (style === "rig") {
    addPart(torso, torsoW + 0.02, 0.22, 0.265, vCol, [0, 0.24, 0], { roughness: 0.82 });
    for (let i = -1; i <= 1; i++) {
      addPart(torso, 0.092, 0.13, 0.055, aCol, [i * 0.112, 0.21, -0.148], { roughness: 0.80 });
      addPart(torso, 0.058, 0.045, 0.032, 0x334155, [i * 0.112, 0.285, -0.148], { metalness: 0.35 });
    }
    addPart(torso, 0.065, 0.22, 0.255, aCol, [-0.14, 0.40, 0], { roughness: 0.82 });
    addPart(torso, 0.065, 0.22, 0.255, aCol, [0.14, 0.40, 0], { roughness: 0.82 });
    return;
  }

  if (style === "jpc") {
    // 輕量高機動 JPC 攜板背心（貼身護板＋三聯彈匣露頭＋骨架腰圍＋肩部 PTT）
    addPart(torso, torsoW * 0.84, 0.36, 0.275, vCol, [0, 0.28, 0], { roughness: 0.82, metalness: 0.14 });
    addPart(torso, torsoW + 0.025, 0.12, 0.255, aCol, [0, 0.18, 0], { roughness: 0.84 }); // 側腰包圍帶
    for (let i = -1; i <= 1; i++) {
      addPart(torso, 0.088, 0.12, 0.052, aCol, [i * 0.104, 0.19, -0.156], { roughness: 0.80 });
      addPart(torso, 0.054, 0.042, 0.032, 0x475569, [i * 0.104, 0.262, -0.154], { metalness: 0.4 });
    }
    addPart(torso, 0.15, 0.064, 0.028, aCol, [0, 0.36, -0.148], { roughness: 0.72 });
    addPart(torso, 0.072, 0.055, 0.28, aCol, [-0.135, 0.49, 0], { roughness: 0.78 });
    addPart(torso, 0.072, 0.055, 0.28, aCol, [0.135, 0.49, 0], { roughness: 0.78 });
    addPart(torso, 0.055, 0.075, 0.038, 0x0f172a, [-0.12, 0.41, -0.148], { metalness: 0.5 }); // PTT 通訊鈕
    addPart(torso, 0.062, 0.12, 0.045, 0x0f172a, [-0.17, 0.32, 0.138], { metalness: 0.55 });
    addPart(torso, 0.015, 0.26, 0.015, 0x94a3b8, [-0.18, 0.55, 0.13], { metalness: 0.8 });
    return;
  }

  const isHeavy = style === "heavy" || style === "jugg" || style === "exo" || isBoss || isHeavyMg || isJuggernaut;
  addPart(torso, torsoW + 0.04, isHeavy ? 0.42 : 0.37, isHeavy ? 0.30 : 0.28, vCol, [0, 0.27, 0], {
    roughness: style === "exo" ? 0.38 : 0.78, metalness: style === "exo" ? 0.65 : 0.18,
  });
  addPart(torso, torsoW * 0.78, 0.28, 0.028, aCol, [0, 0.28, -0.148], { roughness: 0.75, metalness: 0.22 });
  // 三聯胸前彈匣袋＋微露彈匣頂部（立體輪廓細節）
  for (let i = -1; i <= 1; i++) {
    addPart(torso, 0.092, 0.125, 0.052, aCol, [i * 0.112, 0.18, -0.165], { roughness: 0.80 });
    addPart(torso, 0.056, 0.042, 0.032, 0x334155, [i * 0.112, 0.255, -0.163], { metalness: 0.38 });
  }
  addPart(torso, 0.16, 0.068, 0.032, aCol, [0, 0.36, -0.158], { roughness: 0.72 });
  if (!isMedic && !isBoss && style !== "exo") {
    // 胸口低調識別條（友軍冷藍／敵軍中性灰）
    const patchCol = isAlly ? 0x38bdf8 : 0x64748b;
    addPart(torso, 0.10, 0.026, 0.014, patchCol, [0, 0.365, -0.175], { roughness: 0.65 });
  }
  addPart(torso, 0.09, 0.06, 0.295, aCol, [-0.15, 0.495, 0], { roughness: 0.76 });
  addPart(torso, 0.09, 0.06, 0.295, aCol, [0.15, 0.495, 0], { roughness: 0.76 });
  addPart(torso, 0.052, 0.072, 0.036, 0x0f172a, [-0.14, 0.42, -0.156], { metalness: 0.5 }); // 左肩通訊 PTT
  addPart(torso, 0.065, 0.12, 0.045, 0x0f172a, [-0.18, 0.33, 0.14], { metalness: 0.55 });
  addPart(torso, 0.016, 0.28, 0.016, 0x94a3b8, [-0.19, 0.57, 0.13], { metalness: 0.8 });

  if (isMedic) {
    addPart(torso, 0.14, 0.045, 0.025, 0xef4444, [0, 0.36, -0.172], { emissive: 0xef4444, emissiveIntensity: 0.6 });
    addPart(torso, 0.045, 0.14, 0.025, 0xef4444, [0, 0.36, -0.172], { emissive: 0xef4444, emissiveIntensity: 0.6 });
  }

  if (isHeavy) {
    const padCol = isBoss ? 0x991b1b : (style === "exo" ? vCol : aCol);
    addPart(torso, 0.18, 0.17, 0.29, padCol, [-0.30, 0.44, 0], { metalness: 0.52, roughness: 0.40 });
    addPart(torso, 0.18, 0.17, 0.29, padCol, [0.30, 0.44, 0], { metalness: 0.52, roughness: 0.40 });
    addPart(torso, 0.36, 0.11, 0.30, padCol, [0, 0.525, 0], { metalness: 0.55, roughness: 0.42 });
    addPart(torso, 0.30, 0.13, 0.045, padCol, [0, 0.055, -0.152], { metalness: 0.48 });
  }

  if (style === "exo") {
    addPart(torso, 0.11, 0.08, 0.032, aCol, [0, 0.35, -0.174], { emissive: aCol, emissiveIntensity: 1.5 });
    addPart(torso, 0.035, 0.46, 0.04, 0x475569, [-0.21, 0.29, 0.165], { metalness: 0.85, roughness: 0.25 });
    addPart(torso, 0.035, 0.46, 0.04, 0x475569, [0.21, 0.29, 0.165], { metalness: 0.85, roughness: 0.25 });
    addPart(torso, 0.06, 0.024, 0.24, aCol, [-0.30, 0.535, 0], { emissive: aCol, emissiveIntensity: 1.0 });
    addPart(torso, 0.06, 0.024, 0.24, aCol, [0.30, 0.535, 0], { emissive: aCol, emissiveIntensity: 1.0 });
  } else if (isBoss) {
    addPart(torso, 0.16, 0.08, 0.04, 0xfacc15, [0, 0.37, -0.172], { emissive: 0xca8a04, emissiveIntensity: 0.75, metalness: 0.8 });
  }
}

// ── 精細五階戰術背包建模（提把、束帶、水袋與頂部捲墊） ──
function buildBackpack3D(torso, profile) {
  const { bagTier, bagStyle, bagCol, bagAcc, isNpc, isMedic } = profile;
  const style = bagStyle || (bagTier >= 5 ? "exo" : (bagTier >= 4 ? "large" : (bagTier === 3 ? "medium" : (bagTier === 2 ? "small" : "waist"))));
  if (bagTier <= 0 && !bagStyle) return;

  const bCol = bagCol ?? (isNpc ? 0x6b21a8 : (isMedic ? 0xf8fafc : (bagTier >= 3 ? 0x365314 : 0x334155)));
  const aCol = bagAcc ?? 0x1e293b;

  if (style === "waist") {
    addPart(torso, 0.25, 0.12, 0.095, bCol, [0, 0.04, 0.172], { roughness: 0.84 });
    addPart(torso, 0.19, 0.048, 0.026, aCol, [0, 0.04, 0.222], { roughness: 0.76 });
    return;
  }

  if (style === "small") {
    addPart(torso, 0.28, 0.32, 0.13, bCol, [0, 0.29, 0.205], { roughness: 0.85 });
    addPart(torso, 0.22, 0.14, 0.04, aCol, [0, 0.22, 0.275], { roughness: 0.78 });
    addPart(torso, 0.29, 0.026, 0.138, 0x0f172a, [0, 0.34, 0.205], { roughness: 0.85 }); // 壓縮束帶
    addPart(torso, 0.12, 0.03, 0.04, aCol, [0, 0.46, 0.205], { roughness: 0.74 });
    return;
  }

  if (style === "medium") {
    addPart(torso, 0.34, 0.40, 0.17, bCol, [0, 0.30, 0.225], { roughness: 0.84 });
    addPart(torso, 0.26, 0.16, 0.05, aCol, [0, 0.22, 0.32], { roughness: 0.78 });
    addPart(torso, 0.35, 0.028, 0.178, 0x0f172a, [0, 0.34, 0.225], { roughness: 0.85 });
    addPart(torso, 0.075, 0.20, 0.11, aCol, [-0.205, 0.24, 0.22], { roughness: 0.82 });
    addPart(torso, 0.075, 0.20, 0.11, aCol, [0.205, 0.24, 0.22], { roughness: 0.82 });
    addPart(torso, 0.36, 0.09, 0.10, aCol, [0, 0.52, 0.22], { roughness: 0.88 });
    return;
  }

  addPart(torso, 0.38, 0.48, 0.22, bCol, [0, 0.31, 0.25], { roughness: style === "exo" ? 0.42 : 0.82, metalness: style === "exo" ? 0.55 : 0.12 });
  addPart(torso, 0.39, 0.10, 0.24, aCol, [0, 0.54, 0.25], { roughness: 0.76 });
  addPart(torso, 0.39, 0.030, 0.228, 0x0f172a, [0, 0.34, 0.25], { roughness: 0.85 });
  addPart(torso, 0.09, 0.26, 0.14, aCol, [-0.23, 0.26, 0.24], { roughness: 0.82 });
  addPart(torso, 0.09, 0.26, 0.14, aCol, [0.23, 0.26, 0.24], { roughness: 0.82 });
  addPart(torso, 0.28, 0.18, 0.05, aCol, [0, 0.22, 0.37], { roughness: 0.76 });

  if (style === "exo") {
    addPart(torso, 0.04, 0.62, 0.04, 0x64748b, [-0.20, 0.34, 0.16], { metalness: 0.85 });
    addPart(torso, 0.04, 0.62, 0.04, 0x64748b, [0.20, 0.34, 0.16], { metalness: 0.85 });
    addPart(torso, 0.18, 0.05, 0.03, aCol, [0, 0.42, 0.375], { emissive: aCol, emissiveIntensity: 1.5 });
  }
}

// ── 建立高辨識度低多邊形雙關節 3D 人物模型（腳底 y=0，身高 ~1.78m，正面朝 -Z） ──
export function createCharacterRig(profile) {
  if (profile.isDrone) return createDroneRig(profile);
  if (profile.isWardog) return createWardogRig(profile);

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const {
    skinCol, shirtCol, shirtAcc, shirtStyle,
    pantsCol, pantsAcc, pantsStyle,
    shoeCol, shoeAcc, shoeStyle,
    visorCol, gunType, weaponMods, isFemale,
    isNpc, isQuest, isBoss, isAlly,
    isFlamer, isJammer, isDualWield, isStealth, isBomber,
    isZombie, isBloater, isSpitter, isZombieRunner,
    hasGasMask,
  } = profile;

  const torsoW = isBloater ? 0.54 : (isFemale ? 0.38 : 0.42);
  const shoulderX = isBloater ? 0.33 : (isFemale ? 0.265 : 0.285);
  const isShortSleeve = shirtStyle === "tee";

  // 骨盆＋戰術腰帶＋腿掛槍套＋雜物袋
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.78, 0);
  bodyPivot.add(pelvis);
  addPart(pelvis, torsoW - 0.02, 0.14, 0.23, pantsCol, [0, 0.02, 0], { roughness: 0.86 });
  if (!isZombie) {
    addPart(pelvis, torsoW + 0.015, 0.056, 0.252, 0x1e293b, [0, 0.075, 0], { roughness: 0.76, metalness: 0.22 });
    addPart(pelvis, 0.085, 0.065, 0.055, 0x64748b, [0, 0.075, -0.125], { metalness: 0.72 });
    addPart(pelvis, 0.068, 0.135, 0.105, 0x1e293b, [torsoW * 0.52, -0.04, 0.01], { roughness: 0.78 });
    addPart(pelvis, 0.062, 0.115, 0.115, 0x334155, [-torsoW * 0.52, -0.02, 0.02], { roughness: 0.80 });
  }

  // 雙腿（含大腿側袋／護膝綁帶／層次軍靴）
  const pAcc = pantsAcc ?? 0x1e293b;
  const sAcc = shoeAcc ?? 0x090d16;
  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * (isFemale ? 0.105 : 0.115), 0.76, 0);
    bodyPivot.add(hip);
    addPart(hip, 0.165, 0.36, 0.175, pantsCol, [0, -0.18, 0], { roughness: 0.88 });
    if (pantsStyle === "armor" || pantsStyle === "exo") {
      addPart(hip, 0.182, 0.19, 0.188, pAcc, [0, -0.17, 0], { metalness: 0.50, roughness: 0.44 });
    } else if (!isZombie) {
      addPart(hip, 0.038, 0.135, 0.112, pAcc, [side * 0.088, -0.17, 0.01], { roughness: 0.84 });
      if (side === 1) {
        // 右腿戰術腿掛槍套固定帶
        addPart(hip, 0.174, 0.028, 0.184, 0x18181b, [0, -0.14, 0], { roughness: 0.82 });
      }
    }
    const kneeCol = (pantsStyle === "kneepad" || pantsStyle === "armor" || pantsStyle === "exo") ? pAcc : 0x1e293b;
    if (!isZombie) {
      addPart(hip, 0.172, 0.102, 0.048, kneeCol, [0, -0.34, -0.086], { roughness: 0.55, metalness: 0.25 });
      addPart(hip, 0.170, 0.026, 0.180, 0x18181b, [0, -0.34, 0.004], { roughness: 0.85 }); // 護膝後綁帶
    }

    const shin = new THREE.Group();
    shin.position.set(0, -0.36, 0);
    hip.add(shin);
    addPart(shin, 0.145, 0.27, 0.16, pantsCol, [0, -0.135, 0.005], { roughness: 0.88 });
    if (pantsStyle === "exo") {
      addPart(shin, 0.035, 0.30, 0.04, 0x64748b, [side * 0.085, -0.15, 0], { metalness: 0.85 });
      addPart(shin, 0.04, 0.05, 0.045, pAcc, [side * 0.088, -0.02, 0], { emissive: pAcc, emissiveIntensity: 1.0 });
    }

    const bootH = (shoeStyle === "boot" || shoeStyle === "heavy" || shoeStyle === "exo") ? 0.155 : 0.12;
    const bootY = -0.40 + bootH * 0.5;
    addPart(shin, 0.162, bootH, 0.245, shoeCol, [0, bootY, -0.028], { roughness: shoeStyle === "exo" ? 0.4 : 0.78, metalness: shoeStyle === "heavy" || shoeStyle === "exo" ? 0.42 : 0.1 });
    addPart(shin, 0.168, 0.036, 0.260, 0x090d16, [0, -0.382, -0.03], { roughness: 0.94 });
    addPart(shin, 0.154, 0.055, 0.08, sAcc, [0, -0.34, -0.125], { roughness: 0.58, metalness: 0.32 });
    if (shoeStyle === "exo" || shoeStyle === "tactical") {
      addPart(shin, 0.168, 0.022, 0.12, sAcc, [0, -0.345, -0.03], { emissive: sAcc, emissiveIntensity: shoeStyle === "exo" ? 1.2 : 0.5 });
    }
    return { hip, shin };
  };
  const leftLegObj = makeLeg(-1);
  const rightLegObj = makeLeg(1);

  // 軀幹＋衣服領口
  const torso = new THREE.Group();
  torso.position.set(0, 0.85, 0);
  bodyPivot.add(torso);
  addPart(torso, torsoW, 0.50, isBloater ? 0.36 : 0.23, shirtCol, [0, 0.25, 0], { roughness: 0.88 });
  addPart(torso, 0.195, 0.062, 0.195, shirtAcc ?? shirtCol, [0, 0.505, 0], { roughness: 0.82 });

  buildVest3D(torso, profile, torsoW);

  let bloaterGlow = null;
  let bomberLed = null;
  if (isBloater) {
    // 自爆毒屍：膨脹發光毒囊
    bloaterGlow = new THREE.Group();
    addPart(bloaterGlow, 0.38, 0.30, 0.20, 0x84cc16, [0, 0.22, -0.18], { emissive: 0x65a30d, emissiveIntensity: 1.5, roughness: 0.3 });
    addPart(bloaterGlow, 0.20, 0.20, 0.16, 0xa3e635, [-0.14, 0.34, 0.19], { emissive: 0x84cc16, emissiveIntensity: 1.8, roughness: 0.25 });
    addPart(bloaterGlow, 0.22, 0.22, 0.18, 0xfacc15, [0.13, 0.24, 0.20], { emissive: 0xeab308, emissiveIntensity: 1.8, roughness: 0.25 });
    torso.add(bloaterGlow);
  } else if (isSpitter) {
    // 毒液噴吐者：胸口與背部發光毒腺
    addPart(torso, 0.22, 0.18, 0.14, 0x4ade80, [0, 0.34, -0.14], { emissive: 0x22c55e, emissiveIntensity: 1.6, roughness: 0.25 });
    addPart(torso, 0.26, 0.26, 0.16, 0x22c55e, [0, 0.32, 0.18], { emissive: 0x16a34a, emissiveIntensity: 1.3, roughness: 0.3 });
  } else if (isBomber) {
    addPart(torso, 0.34, 0.46, 0.28, 0xdc2626, [0, 0.30, 0.24], { roughness: 0.45, metalness: 0.25 });
    addPart(torso, 0.36, 0.08, 0.30, 0xfacc15, [0, 0.34, 0.24], { roughness: 0.4 });
    bomberLed = addPart(torso, 0.12, 0.12, 0.12, 0xef4444, [0, 0.58, 0.24], {
      emissive: 0xef4444, emissiveIntensity: 2.6,
    });
  } else if (isFlamer) {
    addPart(torso, 0.14, 0.44, 0.14, 0xea580c, [-0.10, 0.30, 0.22], { metalness: 0.45, roughness: 0.4 });
    addPart(torso, 0.14, 0.44, 0.14, 0xea580c, [0.10, 0.30, 0.22], { metalness: 0.45, roughness: 0.4 });
    addPart(torso, 0.32, 0.05, 0.16, 0xfacc15, [0, 0.38, 0.22], { roughness: 0.5 });
  } else if (isJammer) {
    addPart(torso, 0.32, 0.36, 0.16, 0x083344, [0, 0.28, 0.21], { metalness: 0.55 });
    addPart(torso, 0.03, 0.52, 0.03, 0x94a3b8, [-0.11, 0.66, 0.21], { metalness: 0.8 });
    addPart(torso, 0.03, 0.52, 0.03, 0x94a3b8, [0.11, 0.66, 0.21], { metalness: 0.8 });
    addPart(torso, 0.07, 0.07, 0.07, 0x22d3ee, [-0.11, 0.92, 0.21], { emissive: 0x22d3ee, emissiveIntensity: 1.8 });
    addPart(torso, 0.07, 0.07, 0.07, 0x22d3ee, [0.11, 0.92, 0.21], { emissive: 0x22d3ee, emissiveIntensity: 1.8 });
  } else if (!isZombie) {
    buildBackpack3D(torso, profile);
  }

  // 頭部＋護目鏡／防毒面具／半面面罩／喪屍發光雙眼＋帽子／頭盔
  const head = new THREE.Group();
  head.position.set(0, 0.54, 0);
  torso.add(head);

  addPart(head, 0.14, 0.08, 0.14, skinCol, [0, 0.01, 0], { roughness: 0.88 });
  addPart(head, 0.265, 0.265, 0.265, skinCol, [0, 0.17, 0], { roughness: 0.88 });
  if (isZombie) {
    // 喪屍雙眼與血口／毒顎
    addPart(head, 0.055, 0.042, 0.035, visorCol, [-0.06, 0.20, -0.132], { emissive: visorCol, emissiveIntensity: 2.2 });
    addPart(head, 0.055, 0.042, 0.035, visorCol, [0.06, 0.20, -0.132], { emissive: visorCol, emissiveIntensity: 2.2 });
    const mouthCol = isSpitter || isBloater ? 0x4ade80 : 0x7f1d1d;
    addPart(head, 0.13, 0.055, 0.035, mouthCol, [0, 0.10, -0.13], {
      emissive: (isSpitter || isBloater) ? 0x22c55e : 0x000000,
      emissiveIntensity: (isSpitter || isBloater) ? 1.5 : 0,
    });
  } else {
    // 戰術護目鏡框＋半臉透氣面罩或感染區防毒面具
    addPart(head, 0.282, 0.082, 0.05, 0x0f172a, [0, 0.195, -0.125], { metalness: 0.45, roughness: 0.48 });
    addPart(head, 0.228, 0.054, 0.056, visorCol, [0, 0.195, -0.132], {
      emissive: visorCol, emissiveIntensity: isNpc || isQuest || isBoss || isAlly || isJammer || isFlamer || isStealth || profile.hasSkin ? 0.95 : 0.6, roughness: 0.2,
    });
    if (hasGasMask) {
      buildGasMask3D(head);
    } else if (!isNpc && (profile.helmetTier >= 2 || profile.headStyle === "fast" || profile.headStyle === "altyn")) {
      addPart(head, 0.272, 0.095, 0.155, 0x18181b, [0, 0.095, -0.062], { roughness: 0.90 }); // 下半臉戰術面罩
    }
  }
  buildHeadgear3D(head, profile);

  // 雙臂（含上臂陣營魔鬼氈臂章、肘護具、戰術手錶與指關節手套）
  const armSleeveCol = (isShortSleeve || isZombie) ? skinCol : (shirtAcc ?? shirtCol);
  const hasElbowPad = !isZombie && (shirtStyle === "combat" || shirtStyle === "frog" || shirtStyle === "tactical" || shirtStyle === "exo");
  const sleevePatchCol = isAlly ? 0x38bdf8 : (isNpc ? 0xc084fc : (isQuest ? 0xfacc15 : 0xef4444));
  const makeArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * shoulderX, 0.44, 0);
    torso.add(shoulder);
    addPart(shoulder, 0.132, 0.26, 0.138, shirtCol, [0, -0.13, 0], { roughness: 0.86 });
    if (!isZombie) {
      if (shirtStyle === "frog" || shirtStyle === "tactical" || shirtStyle === "exo") {
        addPart(shoulder, 0.142, 0.075, 0.146, shirtAcc ?? 0x1e293b, [0, -0.07, 0], { roughness: 0.78 });
      }
      // 魔鬼氈陣營識別臂章（極低面數提升敵我辨識度）
      addPart(shoulder, 0.016, 0.056, 0.068, 0x0f172a, [side * 0.070, -0.095, 0], { roughness: 0.82 });
      addPart(shoulder, 0.012, 0.022, 0.054, sleevePatchCol, [side * 0.074, -0.095, 0], {
        emissive: sleevePatchCol, emissiveIntensity: 0.45, roughness: 0.55,
      });
    }

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.26, 0);
    shoulder.add(forearm);
    addPart(forearm, 0.114, 0.23, 0.118, armSleeveCol, [0, -0.115, 0], { roughness: 0.86 });
    if (hasElbowPad) {
      addPart(forearm, 0.124, 0.075, 0.042, 0x1e293b, [0, -0.03, 0.055], { roughness: 0.62, metalness: 0.24 });
    }
    if (!isZombie && side === -1) {
      addPart(forearm, 0.122, 0.032, 0.124, 0x0f172a, [0, -0.195, 0], { metalness: 0.65 });
      addPart(forearm, 0.045, 0.024, 0.025, 0x2ef2b8, [-0.055, -0.195, -0.01], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });
    }
    const handCol = isZombie ? skinCol : 0x334155;
    addPart(forearm, 0.112, 0.095, 0.118, handCol, [0, -0.255, -0.01], { roughness: 0.82 });
    if (!isZombie) addPart(forearm, 0.116, 0.032, 0.052, 0x475569, [0, -0.24, -0.045], { metalness: 0.35 });
    return { shoulder, forearm };
  };
  const leftArmObj = makeArm(-1);
  const rightArmObj = makeArm(1);

  const shieldMesh = buildRiotShield3D();
  shieldMesh.position.set(0, -0.22, -0.06);
  shieldMesh.visible = Boolean(profile.hasShield);
  leftArmObj.forearm.add(shieldMesh);

  const weaponGroup = buildHeldWeapon3D(gunType, visorCol, weaponMods);
  weaponGroup.position.set(0, -0.245, 0);
  weaponGroup.visible = !isNpc && !isZombie;
  rightArmObj.forearm.add(weaponGroup);

  let leftWeaponGroup = null;
  let leftMuzzleFlash = null;
  if (isDualWield) {
    leftWeaponGroup = buildHeldWeapon3D("smg", visorCol);
    leftWeaponGroup.position.set(0.02, -0.24, -0.02);
    leftWeaponGroup.rotation.set(-Math.PI * 0.5, 0, 0);
    leftArmObj.forearm.add(leftWeaponGroup);
    leftMuzzleFlash = leftWeaponGroup.userData.muzzleFlash || null;
  }

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 1.98, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.08, 0.08, 0.08, 0xfde047, [Math.cos(ang) * 0.22, 0, Math.sin(ang) * 0.22], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  const chargeAura = addPart(root, 0.85, 0.08, 0.85, isJammer ? 0x22d3ee : 0xfacc15, [0, 0.06, 0], {
    emissive: isJammer ? 0x06b6d4 : 0xef4444, emissiveIntensity: 1.6, opacity: 0.65, transparent: true,
  });
  chargeAura.visible = Boolean(isJammer);

  const healCross = new THREE.Group();
  healCross.position.set(0, 2.05, 0);
  addPart(healCross, 0.24, 0.07, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  addPart(healCross, 0.07, 0.24, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  healCross.visible = false;
  root.add(healCross);

  const stealthMats = [];
  if (isStealth) {
    bodyPivot.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const m = obj.material.clone();
        m.transparent = true;
        m.opacity = 0.26;
        obj.material = m;
        stealthMats.push(m);
      }
    });
  }

  return {
    root, bodyPivot, torso, head,
    leftArm: leftArmObj.shoulder, leftForearm: leftArmObj.forearm,
    rightArm: rightArmObj.shoulder, rightForearm: rightArmObj.forearm,
    leftLeg: leftLegObj.hip, leftShin: leftLegObj.shin,
    rightLeg: rightLegObj.hip, rightShin: rightLegObj.shin,
    shieldMesh, weaponGroup, leftWeaponGroup,
    muzzleFlash: weaponGroup.userData.muzzleFlash || null,
    leftMuzzleFlash, stunGroup, chargeAura, healCross, bomberLed, bloaterGlow, stealthMats,
    gunType: gunType || "rifle",
    hasShield: Boolean(profile.hasShield),
    isDrone: false, isWardog: false,
    isDualWield: Boolean(isDualWield), isJammer: Boolean(isJammer),
    isStealth: Boolean(isStealth), isBomber: Boolean(isBomber),
    isZombie: Boolean(isZombie), isBloater: Boolean(isBloater),
    isSpitter: Boolean(isSpitter), isZombieRunner: Boolean(isZombieRunner),
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

// ── 依武器大類以雙骨 IK 精準鎖定右手抵肩＋左手托護木（服飾 3D 展示台與戰場共用） ──
function applyWeaponPoseCore(rig, { aiming = false, hasShield = false, sway = 0, kick = 0, applyStance = true }) {
  const gType = rig.gunType || "rifle";
  const isRocket = gType === "rocket";
  const isLmg = gType === "lmg" || gType === "flamer";
  const isGl = gType === "gl";
  const isPistol = gType === "pistol";

  if (applyStance) {
    const bladeY = hasShield ? -0.22 : (isPistol ? -0.08 : (isRocket ? -0.24 : -0.20));
    const leanBack = isRocket ? 0.05 : 0;
    rig.torso.rotation.set(leanBack, bladeY, 0);
    rig.head.rotation.set(-leanBack * 0.7, -bladeY, 0);

    const spreadZ = isLmg || isRocket ? 0.075 : 0.05;
    rig.leftLeg.rotation.set(0.09, 0, -spreadZ);
    rig.leftShin.rotation.set(-0.08, 0, 0);
    rig.rightLeg.rotation.set(-0.10, 0, spreadZ);
    rig.rightShin.rotation.set(-0.06, 0, 0);
    rig.bodyPivot.position.y = -0.01;
  }

  // 1) 舉盾＋手槍（左手平舉防爆盾護胸，右手探出射擊）
  if (hasShield) {
    _vHandL.set(-0.18, 0.28 + sway * 0.04, -0.34);
    solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vHandL, _vLeftPole);
    if (rig.shieldMesh) {
      _eulWep.set(0, 0.22, 0);
      _qWep.setFromEuler(_eulWep);
      _qArm.copy(rig.leftArm.quaternion).multiply(rig.leftForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.shieldMesh.position.set(0, -0.22, -0.06);
      rig.shieldMesh.quaternion.copy(_qInv).multiply(_qWep);
    }

    _vHandR.set(0.20, (aiming ? 0.34 : 0.27) + kick * 0.05 + sway * 0.04, aiming ? -0.35 : -0.29);
    solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);
    if (rig.weaponGroup) {
      _eulWep.set(kick * 0.35, 0.20, 0);
      _qWep.setFromEuler(_eulWep);
      _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.weaponGroup.position.set(0, -0.245, 0);
      rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
    }
    return;
  }

  // 2) 單純手槍（雙手胸前交握等腰射擊姿）
  if (isPistol) {
    _vHandR.set(0.02, (aiming ? 0.35 : 0.26) + kick * 0.05 + sway * 0.04, (aiming ? -0.38 : -0.33) + kick * 0.03);
    solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);

    _eulWep.set((aiming ? 0.0 : -0.12) + kick * 0.45, 0.08, 0);
    _qWep.setFromEuler(_eulWep);
    if (rig.weaponGroup) {
      _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.weaponGroup.position.set(0, -0.245, 0);
      rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
    }

    _vGrip.set(-0.025, -0.02, 0.005).applyQuaternion(_qWep).add(_vHandR);
    solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vGrip, _vLeftPole);
    return;
  }

  // 3) 火箭筒（右肩扛筒＋左手托前握把）
  if (isRocket) {
    _vHandR.set(0.16, 0.43 + kick * 0.04 + sway * 0.03, -0.17 + kick * 0.04);
    solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);

    _eulWep.set((aiming ? 0.06 : 0.02) + kick * 0.25, 0.24, 0);
    _qWep.setFromEuler(_eulWep);
    if (rig.weaponGroup) {
      _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.weaponGroup.position.set(0, -0.245, 0);
      rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
    }

    _vGrip.set(-0.02, 0.0, -0.17).applyQuaternion(_qWep).add(_vHandR);
    solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vGrip, _vLeftPole);
    return;
  }

  // 4) 輕機槍 / 噴火器（腰胸際穩固斜抱）
  if (isLmg) {
    _vHandR.set(0.12, (aiming ? 0.24 : 0.20) + kick * 0.03 + sway * 0.04, -0.16 + kick * 0.03);
    solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);

    _eulWep.set((aiming ? 0.02 : -0.08) + kick * 0.22, aiming ? 0.24 : 0.36, 0);
    _qWep.setFromEuler(_eulWep);
    if (rig.weaponGroup) {
      _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.weaponGroup.position.set(0, -0.245, 0);
      rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
    }

    _vGrip.set(-0.02, -0.02, -0.18).applyQuaternion(_qWep).add(_vHandR);
    solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vGrip, _vLeftPole);
    return;
  }

  // 5) 40mm 榴彈發射器（微仰角托舉）
  if (isGl) {
    _vHandR.set(0.10, (aiming ? 0.31 : 0.27) + kick * 0.04 + sway * 0.04, -0.16 + kick * 0.03);
    solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);

    _eulWep.set((aiming ? 0.16 : 0.08) + kick * 0.25, aiming ? 0.24 : 0.36, 0);
    _qWep.setFromEuler(_eulWep);
    if (rig.weaponGroup) {
      _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
      _qInv.copy(_qArm).invert();
      rig.weaponGroup.position.set(0, -0.245, 0);
      rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
    }

    _vGrip.set(-0.02, -0.02, -0.17).applyQuaternion(_qWep).add(_vHandR);
    solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vGrip, _vLeftPole);
    return;
  }

  // 6) 突擊步槍 / 衝鋒槍 / 霰彈槍 / 狙擊槍（右肘收肋抵肩、左手精準貼合護木）
  const gripZ = gType === "smg" ? -0.15 : -0.18;
  _vHandR.set(
    aiming ? 0.10 : 0.09,
    (aiming ? 0.35 : 0.30) + kick * 0.035 + sway * 0.035,
    -0.17 + kick * 0.03
  );
  solveTwoBoneArm(rig.rightArm, rig.rightForearm, _vHandR, _vRightPole);

  _eulWep.set((aiming ? 0.0 : -0.10) + kick * 0.24, aiming ? 0.22 : 0.36, 0);
  _qWep.setFromEuler(_eulWep);
  if (rig.weaponGroup) {
    _qArm.copy(rig.rightArm.quaternion).multiply(rig.rightForearm.quaternion);
    _qInv.copy(_qArm).invert();
    rig.weaponGroup.position.set(0, -0.245, 0);
    rig.weaponGroup.quaternion.copy(_qInv).multiply(_qWep);
  }

  _vGrip.set(-0.015, -0.015, gripZ).applyQuaternion(_qWep).add(_vHandR);
  solveTwoBoneArm(rig.leftArm, rig.leftForearm, _vGrip, _vLeftPole);
}

export function applyLowReadyPose(rig, sway = 0, applyStance = true) {
  applyWeaponPoseCore(rig, {
    aiming: false,
    hasShield: Boolean(rig.hasShield || rig.shieldMesh?.visible),
    sway,
    kick: 0,
    applyStance,
  });
}

export function buildProfileForPlayer(p, isAlly = false) {
  const app = p?.appearance || {};
  const eq = app.apparel || p?.equippedApparel || {};
  const db = typeof window !== "undefined" ? window.ApparelDB : null;

  const hd = db?.getById?.(eq.head);
  const sh = db?.getById?.(eq.shirt);
  const vs = db?.getById?.(eq.vest);
  const pt = db?.getById?.(eq.pants);
  const ft = db?.getById?.(eq.shoes);
  const bg = db?.getById?.(eq.bag);

  const isFemale = Number(app.gender || 0) === 1;
  const hairIdx = Number(app.hair ?? 1);
  const skinCol = pickColor(SKIN_PALETTE, app.skin ?? 0, 0xf3c6a5);
  const hairCol = pickColor(HAIR_PALETTE, hairIdx, 0x1e293b);

  let shirtCol = sh ? parseHexColor(sh.color, 0x334155) : pickColor(SHIRT_PALETTE, app.shirt ?? 0, 0x334155);
  let shirtAcc = sh ? parseHexColor(sh.accent, 0x1e293b) : 0x1e293b;
  let shirtStyle = sh?.style || "long";

  let pantsCol = pt ? parseHexColor(pt.color, 0x1e293b) : pickColor(PANTS_PALETTE, app.pants ?? 0, 0x1e293b);
  let pantsAcc = pt ? parseHexColor(pt.accent, 0x0f172a) : 0x1e293b;
  let pantsStyle = pt?.style || "cargo";

  let shoeCol = ft ? parseHexColor(ft.color, 0x0f172a) : pickColor(SHOE_PALETTE, app.shoes ?? 0, 0x0f172a);
  let shoeAcc = ft ? parseHexColor(ft.accent, 0x334155) : 0x334155;
  let shoeStyle = ft?.style || "boot";

  let hasArmor = (p?.armorHp || 0) > 0 || Boolean(vs);
  let vestCol = vs ? parseHexColor(vs.color, 0x1e293b) : (isAlly ? 0x1e3a8a : 0x1e293b);
  let vestAcc = vs ? parseHexColor(vs.accent, 0x0f172a) : 0x0f172a;
  let vestStyle = vs?.style || (hasArmor ? "plate" : "");

  const helmetTier = (p?.helmetHp || 0) > 0 ? Math.max(1, Number(p?.helmetTier || 1)) : 0;
  let headStyle = hd?.style || (helmetTier >= 3 ? "altyn" : (helmetTier === 2 ? "fast" : (helmetTier === 1 ? "helmet" : "none")));
  let headCol = hd ? parseHexColor(hd.color, 0x334155) : null;
  let headAcc = hd ? parseHexColor(hd.accent, 0x1e293b) : null;

  const bagTier = bg ? Number(bg.stats?.bagTier || bg.tier || 1) : Math.max(1, Math.min(4, Number(p?.bagTier || 1)));
  let bagStyle = bg?.style || "";
  let bagCol = bg ? parseHexColor(bg.color, 0x334155) : null;
  let bagAcc = bg ? parseHexColor(bg.accent, 0x1e293b) : null;

  let visorCol = isAlly ? 0x38bdf8 : 0xef4444;

  // 積分造型外觀覆蓋（僅覆蓋 3D 外觀，保留原有防甲／頭盔／負重數值）
  const skinId = String(p?.equippedSkin || "");
  const skinObj = skinId ? getSkinById(skinId) : null;
  const sv = skinObj?.visual || null;
  if (sv) {
    if (sv.headStyle) headStyle = sv.headStyle;
    if (sv.headCol != null) headCol = sv.headCol;
    if (sv.headAcc != null) headAcc = sv.headAcc;
    if (sv.visorCol != null) visorCol = sv.visorCol;
    if (sv.shirtStyle) shirtStyle = sv.shirtStyle;
    if (sv.shirtCol != null) shirtCol = sv.shirtCol;
    if (sv.shirtAcc != null) shirtAcc = sv.shirtAcc;
    if (sv.vestStyle) { vestStyle = sv.vestStyle; hasArmor = true; }
    if (sv.vestCol != null) vestCol = sv.vestCol;
    if (sv.vestAcc != null) vestAcc = sv.vestAcc;
    if (sv.pantsStyle) pantsStyle = sv.pantsStyle;
    if (sv.pantsCol != null) pantsCol = sv.pantsCol;
    if (sv.pantsAcc != null) pantsAcc = sv.pantsAcc;
    if (sv.shoeStyle) shoeStyle = sv.shoeStyle;
    if (sv.shoeCol != null) shoeCol = sv.shoeCol;
    if (sv.shoeAcc != null) shoeAcc = sv.shoeAcc;
    if (sv.bagStyle) bagStyle = sv.bagStyle;
    if (sv.bagCol != null) bagCol = sv.bagCol;
    if (sv.bagAcc != null) bagAcc = sv.bagAcc;
  }

  const hasShield = Boolean(p?.riotActive && (p?.riotHp || 0) > 0);
  const hasGasMask = Boolean(p?.gasMaskOn);
  const gunType = hasShield ? "pistol" : (p?.weaponModel || "rifle");
  const curWeaponId = p?.weaponId || (Array.isArray(p?.loadoutIds) ? (p.loadoutIds[p.weaponIdx ?? 0] || p.loadoutIds[0] || "") : "");
  const rawMods = p?.weaponMods || (curWeaponId && p?.equippedMods?.[curWeaponId]) || null;
  const builtInSup = BUILTIN_SUPPRESSED_IDS.has(String(curWeaponId || "").toUpperCase());
  const weaponMods = builtInSup ? { ...(rawMods || {}), muzzle: rawMods?.muzzle || "muz_sup" } : rawMods;
  const modSig = weaponMods ? `${weaponMods.muzzle || ""}_${weaponMods.optic || ""}_${weaponMods.mag || ""}_${weaponMods.grip || ""}_${weaponMods.laser || ""}` : "";
  const appSig = `${eq.head || ""}_${eq.shirt || ""}_${eq.vest || ""}_${eq.pants || ""}_${eq.shoes || ""}_${eq.bag || ""}`;
  const sig = `pl7_${skinId}_${isFemale ? 1 : 0}_${skinCol}_${hairCol}_${hairIdx}_${appSig}_${hasArmor ? 1 : 0}_${helmetTier}_${bagTier}_${isAlly ? 1 : 0}_${hasGasMask ? 1 : 0}_${gunType}_${modSig}`;

  return {
    sig, isFemale, skinCol, hairCol, hairIdx,
    shirtCol, shirtAcc, shirtStyle,
    pantsCol, pantsAcc, pantsStyle,
    shoeCol, shoeAcc, shoeStyle,
    vestCol, vestAcc, vestStyle, hasVest: hasArmor,
    headStyle, headCol, headAcc, helmetTier,
    bagTier, bagStyle, bagCol, bagAcc,
    visorCol, gunType, weaponMods, hasSkin: Boolean(sv), hasGasMask,
    isBoss: false, isMedic: false, isNpc: false, isQuest: false, isAlly, hasShield,
    isDrone: false, isFpv: false, isWardog: false, isFlamer: false, isHeavyMg: false,
    isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
    isZombie: false, isBloater: false, isSpitter: false, isZombieRunner: false,
  };
}

function buildProfileForEntity(item) {
  // ── 1) 路邊 NPC：從 ApparelDB 隨機混搭 T1~T3 生活／輕戰術裝（保留紫色護目鏡辨識） ──
  if (item.category === "npc") {
    const npc = item.raw;
    const app = npc.appearance || {};
    const seed = npc.id || npc.name || "npc";
    const isFemale = (hashSeed(`${seed}_g`) % 3) === 0;
    const hairIdx = app.hair ?? (hashSeed(`${seed}_hr`) % HAIR_PALETTE.length);
    const skinCol = pickColor(SKIN_PALETTE, app.skin ?? (hashSeed(`${seed}_sk`) % SKIN_PALETTE.length), 0xf3c6a5);
    const hairCol = pickColor(HAIR_PALETTE, hairIdx, 0x1e293b);

    const hd = pickApparelItem("head", seed, { minTier: 1, maxTier: 3, preferStyles: ["cap", "beanie", "boonie", "beret"] });
    const sh = pickApparelItem("shirt", seed, { minTier: 1, maxTier: 3 });
    const vs = pickApparelItem("vest", seed, { minTier: 1, maxTier: 3, preferStyles: ["coat", "rig", "plate"] });
    const pt = pickApparelItem("pants", seed, { minTier: 1, maxTier: 3 });
    const ft = pickApparelItem("shoes", seed, { minTier: 1, maxTier: 3 });
    const bg = pickApparelItem("bag", seed, { minTier: 1, maxTier: 3 });

    const appSig = `${hd?.id || ""}_${sh?.id || ""}_${vs?.id || ""}_${pt?.id || ""}_${ft?.id || ""}_${bg?.id || ""}`;
    const sig = `npc3_${isFemale ? 1 : 0}_${skinCol}_${hairCol}_${hairIdx}_${appSig}`;

    return {
      sig, isFemale, skinCol, hairCol, hairIdx,
      shirtCol: sh ? parseHexColor(sh.color, 0x4c1d95) : pickColor(SHIRT_PALETTE, app.shirt ?? 5, 0x4c1d95),
      shirtAcc: sh ? parseHexColor(sh.accent, 0x3b0764) : 0x3b0764,
      shirtStyle: sh?.style || "long",
      pantsCol: pt ? parseHexColor(pt.color, 0x1e293b) : pickColor(PANTS_PALETTE, app.pants ?? 0, 0x1e293b),
      pantsAcc: pt ? parseHexColor(pt.accent, 0x1e293b) : 0x1e293b,
      pantsStyle: pt?.style || "cargo",
      shoeCol: ft ? parseHexColor(ft.color, 0x0f172a) : pickColor(SHOE_PALETTE, app.shoes ?? 0, 0x0f172a),
      shoeAcc: ft ? parseHexColor(ft.accent, 0x1e293b) : 0x1e293b,
      shoeStyle: ft?.style || "boot",
      vestCol: vs ? parseHexColor(vs.color, 0x581c87) : 0x581c87,
      vestAcc: vs ? parseHexColor(vs.accent, 0x3b0764) : 0x3b0764,
      vestStyle: vs?.style || "coat",
      hasVest: true,
      headStyle: hd?.style || "cap",
      headCol: hd ? parseHexColor(hd.color, 0x581c87) : 0x581c87,
      headAcc: hd ? parseHexColor(hd.accent, 0xd8b4fe) : 0xd8b4fe,
      helmetTier: 0,
      bagTier: bg ? Number(bg.stats?.bagTier || bg.tier || 2) : 2,
      bagStyle: bg?.style || "small",
      bagCol: bg ? parseHexColor(bg.color, 0x6b21a8) : 0x6b21a8,
      bagAcc: bg ? parseHexColor(bg.accent, 0x3b0764) : 0x3b0764,
      visorCol: 0xd8b4fe,
      gunType: "pistol", weaponMods: null, hasGasMask: false,
      isBoss: false, isMedic: false, isNpc: true, isQuest: false, isAlly: false, hasShield: false,
      isDrone: false, isFpv: false, isWardog: false, isFlamer: false, isHeavyMg: false,
      isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
      isZombie: false, isBloater: false, isSpitter: false, isZombieRunner: false,
    };
  }

  // ── 2) 敵對生物與測試標靶（含 5 大喪屍） ──
  if (item.category === "mob" || item.category === "test") {
    const mob = item.raw;
    const rawKind = String(mob.kind || "grunt");
    const isZombie = Boolean(mob.isZombie || rawKind.startsWith("z_"));
    const isBoss = Boolean(mob.isBoss);
    const kindKey = isZombie
      ? (MOB_STYLE_MAP[rawKind] ? rawKind : "z_walker")
      : (isBoss ? "boss" : (MOB_STYLE_MAP[rawKind] ? rawKind : "grunt"));
    const st = MOB_STYLE_MAP[kindKey];

    // 喪屍專屬外觀（不套用特勤服飾，保留純粹喪屍辨識度）
    if (isZombie) {
      const isBrute = Boolean(st.isZombieBrute);
      const sig = `zmb_${kindKey}_${mob.tier || 1}`;
      return {
        sig, isFemale: false,
        skinCol: st.skin || 0x6b8e5e,
        hairCol: 0x18181b, hairIdx: 0,
        shirtCol: st.body,
        shirtAcc: st.vest,
        shirtStyle: "tee",
        pantsCol: 0x1f2937,
        pantsAcc: 0x0f172a,
        pantsStyle: "cargo",
        shoeCol: 0x18181b,
        shoeAcc: 0x090d16,
        shoeStyle: "boot",
        vestCol: st.vest,
        vestAcc: 0x090d16,
        vestStyle: isBrute ? "heavy" : "",
        hasVest: isBrute,
        headStyle: isBrute ? "helmet" : "none",
        headCol: isBrute ? 0x18181b : null,
        headAcc: isBrute ? 0x7f1d1d : null,
        helmetTier: isBrute ? 2 : 0,
        bagTier: 0, bagStyle: "", bagCol: null, bagAcc: null,
        visorCol: st.visor || 0xef4444,
        gunType: "pistol", weaponMods: null, hasGasMask: false,
        isBoss: Boolean(st.isBoss || isBoss),
        isMedic: false, isNpc: false, isQuest: false, isAlly: false, hasShield: false,
        isDrone: false, isFpv: false, isWardog: false, isFlamer: false, isHeavyMg: false,
        isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
        isZombie: true,
        isBloater: Boolean(st.isBloater || mob.isBloater),
        isSpitter: Boolean(st.isSpitter),
        isZombieRunner: Boolean(st.isZombieRunner),
      };
    }

    const hasArmor = (mob.armor || mob.armorHp || 0) > 0;
    const hasShield = Boolean(st.hasShield || (mob.riotActive && (mob.riotHp || 0) > 0));
    const isQuest = Boolean(mob.isRoadQuestMob);
    const visorCol = isQuest ? 0xfde047 : st.visor;

    if (st.isDrone || st.isWardog) {
      const sig = `mob_mech_${kindKey}_${st.isFpv ? 1 : 0}`;
      return {
        sig, isFemale: false, skinCol: 0xd4946a, hairCol: 0x1e293b, hairIdx: 0,
        shirtCol: st.body, shirtAcc: st.vest, shirtStyle: "combat",
        pantsCol: 0x1e293b, pantsAcc: 0x0f172a, pantsStyle: "kneepad",
        shoeCol: 0x0f172a, shoeAcc: 0x334155, shoeStyle: "boot",
        vestCol: st.vest, vestAcc: 0x0f172a, vestStyle: "plate", hasVest: false,
        headStyle: "none", headCol: null, headAcc: null, helmetTier: 0,
        bagTier: 0, bagStyle: "", bagCol: null, bagAcc: null,
        visorCol, gunType: st.gun, weaponMods: null, hasGasMask: false,
        isBoss: false, isMedic: false, isNpc: false, isQuest, isAlly: false, hasShield: false,
        isDrone: Boolean(st.isDrone), isFpv: Boolean(st.isFpv), isWardog: Boolean(st.isWardog),
        isFlamer: false, isHeavyMg: false, isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
        isZombie: false, isBloater: false, isSpitter: false, isZombieRunner: false,
      };
    }

    const seed = mob.id || `${kindKey}_${mob.tier || 1}`;
    const mobTier = Math.max(1, Math.min(7, Number(mob.tier || (isBoss ? 6 : 2))));
    const gearMinT = isBoss || st.isJuggernaut ? 4 : (mobTier >= 6 ? 4 : (mobTier >= 4 ? 3 : 1));
    const gearMaxT = isBoss || mobTier >= 6 ? 5 : (mobTier >= 4 ? 4 : (mobTier >= 3 ? 3 : 2));

    let headPref = null;
    let shirtPref = null;
    let vestPref = null;
    if (kindKey === "sniper") {
      headPref = ["boonie", "cap", "fast"];
      shirtPref = ["frog", "combat", "tactical"];
      vestPref = ["rig", "plate", "jpc"];
    } else if (isBoss || st.isJuggernaut) {
      headPref = mobTier >= 6 ? ["exo", "altyn"] : ["altyn", "fast"];
      vestPref = mobTier >= 6 ? ["exo", "jugg"] : ["jugg", "heavy"];
    } else if (st.isHeavyMg || st.isFlamer || hasShield) {
      headPref = ["altyn", "fast", "helmet"];
      vestPref = ["heavy", "jugg", "plate"];
    } else if (kindKey === "commando" || st.isStealth || st.isJammer) {
      headPref = ["fast", "exo", "beret"];
      shirtPref = ["tactical", "frog", "combat"];
      vestPref = ["jpc", "plate", "exo"];
    } else if (mobTier <= 2) {
      headPref = ["cap", "beanie", "boonie", "helmet"];
      vestPref = ["rig", "coat", "plate"];
    }

    const hd = pickApparelItem("head", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: headPref });
    const sh = st.isMedic ? null : pickApparelItem("shirt", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: shirtPref });
    const vs = st.isMedic ? null : pickApparelItem("vest", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: vestPref });
    const pt = pickApparelItem("pants", seed, { minTier: gearMinT, maxTier: gearMaxT });
    const ft = pickApparelItem("shoes", seed, { minTier: gearMinT, maxTier: gearMaxT });
    const bg = (st.isBomber || st.isFlamer || st.isJammer)
      ? null
      : pickApparelItem("bag", seed, { minTier: gearMinT, maxTier: gearMaxT });

    const helmetTier = mob.helmetTier || (isBoss ? 3 : (hasArmor ? Math.max(1, st.helmet) : st.helmet));
    const skinCol = pickColor(SKIN_PALETTE, hashSeed(`${seed}_sk`), 0xd4946a);
    const hairIdx = hashSeed(`${seed}_hr`) % HAIR_PALETTE.length;
    const hairCol = pickColor(HAIR_PALETTE, hairIdx, 0x1e293b);
    const appSig = `${hd?.id || ""}_${sh?.id || ""}_${vs?.id || ""}_${pt?.id || ""}_${ft?.id || ""}_${bg?.id || ""}`;
    const sig = `mob3_${kindKey}_${mobTier}_${hasArmor ? 1 : 0}_${helmetTier}_${isQuest ? 1 : 0}_${isBoss ? 1 : 0}_${appSig}`;

    return {
      sig, isFemale: false,
      skinCol, hairCol, hairIdx,
      shirtCol: isQuest ? 0x713f12 : (sh ? parseHexColor(sh.color, st.body) : st.body),
      shirtAcc: sh ? parseHexColor(sh.accent, st.vest) : st.vest,
      shirtStyle: sh?.style || "combat",
      pantsCol: pt ? parseHexColor(pt.color, 0x1e293b) : 0x1e293b,
      pantsAcc: pt ? parseHexColor(pt.accent, 0x0f172a) : 0x0f172a,
      pantsStyle: pt?.style || "kneepad",
      shoeCol: ft ? parseHexColor(ft.color, 0x0f172a) : 0x0f172a,
      shoeAcc: ft ? parseHexColor(ft.accent, 0x334155) : 0x334155,
      shoeStyle: ft?.style || "boot",
      vestCol: vs ? parseHexColor(vs.color, st.vest) : st.vest,
      vestAcc: vs ? parseHexColor(vs.accent, 0x0f172a) : 0x0f172a,
      vestStyle: vs?.style || (isBoss || st.isJuggernaut ? "jugg" : (st.isHeavyMg ? "heavy" : "plate")),
      hasVest: Boolean(vs) || hasArmor || isBoss || hasShield || st.isMedic || st.isFlamer || st.isHeavyMg || st.isJammer || st.isJuggernaut,
      headStyle: hd?.style || null,
      headCol: hd ? parseHexColor(hd.color, st.vest) : null,
      headAcc: hd ? parseHexColor(hd.accent, 0x1e293b) : null,
      helmetTier,
      bagTier: bg ? Number(bg.stats?.bagTier || bg.tier || 1) : (st.isMedic ? 2 : (isBoss || st.isHeavyMg ? 3 : 1)),
      bagStyle: bg?.style || "",
      bagCol: bg ? parseHexColor(bg.color, 0x334155) : null,
      bagAcc: bg ? parseHexColor(bg.accent, 0x1e293b) : null,
      visorCol, gunType: st.gun, weaponMods: st.isStealth ? { muzzle: "muz_sup" } : null, hasGasMask: false,
      isBoss,
      isMedic: Boolean(st.isMedic), isNpc: false, isQuest, isAlly: false, hasShield,
      isDrone: false, isFpv: false, isWardog: false,
      isFlamer: Boolean(st.isFlamer), isHeavyMg: Boolean(st.isHeavyMg), isJammer: Boolean(st.isJammer),
      isDualWield: Boolean(st.isDualWield), isJuggernaut: Boolean(st.isJuggernaut),
      isStealth: Boolean(st.isStealth), isBomber: Boolean(st.isBomber),
      isZombie: false, isBloater: false, isSpitter: false, isZombieRunner: false,
    };
  }

  return buildProfileForPlayer(item.raw, Boolean(item.isAlly));
}

function animateCharacterRig(rig, item, now) {
  const raw = item.raw;
  const tSec = now * 0.001;
  const isStunned = item.category === "mob" && now < (raw.stunUntil || 0);
  const timeToAtk = (raw.nextAttackAt && raw.nextAttackAt > now) ? (raw.nextAttackAt - now) : Infinity;

  if (rig.isDrone) {
    rig.stunGroup.visible = isStunned;
    if (isStunned) {
      rig.stunGroup.rotation.y = tSec * 5;
      rig.bodyPivot.position.y = 0.95 + Math.sin(tSec * 14) * 0.08;
      rig.bodyPivot.rotation.set(Math.sin(tSec * 11) * 0.35, 0, Math.cos(tSec * 9) * 0.35);
    } else {
      rig.bodyPivot.position.y = (rig.isFpv ? 1.32 : 1.48) + Math.sin(tSec * (rig.isFpv ? 7.5 : 4.2)) * 0.12;
      rig.bodyPivot.rotation.set(rig.isFpv ? -0.36 : -0.14, 0, Math.sin(tSec * 2.6) * 0.08);
    }
    const rotorSpin = isStunned ? tSec * 6 : tSec * (rig.isFpv ? 58 : 42);
    (rig.rotors || []).forEach((r, idx) => { r.rotation.y = (idx % 2 === 0 ? 1 : -1) * rotorSpin; });
    if (rig.blinkLed) rig.blinkLed.visible = Math.floor(now / 120) % 2 === 0;
    if (rig.muzzleFlash) {
      rig.muzzleFlash.visible = !isStunned && timeToAtk < 200;
      if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
    }
    return;
  }

  if (rig.isWardog) {
    rig.stunGroup.visible = isStunned;
    if (isStunned) {
      rig.stunGroup.rotation.y = tSec * 5;
      rig.bodyPivot.position.y = -0.06;
      rig.bodyPivot.rotation.set(0, 0, Math.sin(tSec * 10) * 0.18);
    } else {
      const gallop = tSec * 15;
      rig.bodyPivot.position.y = Math.abs(Math.sin(gallop)) * 0.07;
      rig.bodyPivot.rotation.set(Math.sin(gallop) * 0.08, 0, 0);
      const [fl, fr, bl, br] = rig.dogLegs || [];
      if (fl) fl.rotation.x = Math.sin(gallop) * 0.65;
      if (fr) fr.rotation.x = Math.sin(gallop + 0.5) * 0.65;
      if (bl) bl.rotation.x = Math.sin(gallop + Math.PI) * 0.65;
      if (br) br.rotation.x = Math.sin(gallop + Math.PI + 0.5) * 0.65;
    }
    if (rig.muzzleFlash) {
      rig.muzzleFlash.visible = !isStunned && timeToAtk < 160;
      if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
    }
    return;
  }

  // ── 喪屍專屬動作（前伸撲抓、蹣跚搖擺、狂奔前傾、毒囊脈動） ──
  if (rig.isZombie) {
    rig.stunGroup.visible = isStunned;
    if (rig.bloaterGlow) {
      const pulse = 1 + Math.sin(tSec * 7.5) * 0.12;
      rig.bloaterGlow.scale.set(pulse, pulse, pulse);
    }
    if (isStunned) {
      rig.stunGroup.rotation.y = tSec * 4.5;
      rig.torso.rotation.set(0.15, Math.sin(tSec * 6) * 0.15, Math.cos(tSec * 5) * 0.16);
      rig.head.rotation.set(0.25, Math.sin(tSec * 8) * 0.25, 0);
      rig.leftArm.rotation.set(0.7, 0, -0.3);
      rig.rightArm.rotation.set(0.7, 0, 0.3);
      return;
    }
    const isRun = Boolean(rig.isZombieRunner);
    const speed = isRun ? 11.5 : 4.8;
    const phase = tSec * speed;
    const legAmp = isRun ? 0.72 : 0.42;
    const lunge = timeToAtk < 420 ? Math.sin((1 - timeToAtk / 420) * Math.PI) * 0.55 : 0;

    rig.bodyPivot.position.y = Math.abs(Math.sin(phase)) * (isRun ? 0.075 : 0.032);
    rig.leftLeg.rotation.set(Math.sin(phase) * legAmp, 0, 0);
    rig.leftShin.rotation.set(-Math.max(0.06, -Math.sin(phase - 0.5)) * (isRun ? 0.85 : 0.45), 0, 0);
    rig.rightLeg.rotation.set(Math.sin(phase + Math.PI) * legAmp, 0, 0);
    rig.rightShin.rotation.set(-Math.max(0.06, -Math.sin(phase + Math.PI - 0.5)) * (isRun ? 0.85 : 0.45), 0, 0);

    rig.torso.rotation.set(isRun ? -0.26 : -0.14, Math.sin(phase) * 0.12, Math.sin(phase) * 0.08);
    rig.head.rotation.set(isRun ? 0.18 : 0.08, Math.sin(tSec * 3.2) * 0.15, Math.cos(phase) * 0.10);

    rig.leftArm.rotation.set(1.32 + Math.sin(phase) * 0.18 + lunge, -0.08, -0.10);
    rig.leftForearm.rotation.set(0.22 + lunge * 0.3, 0, 0);
    rig.rightArm.rotation.set(1.32 - Math.sin(phase) * 0.18 + lunge, 0.08, 0.10);
    rig.rightForearm.rotation.set(0.22 + lunge * 0.3, 0, 0);
    return;
  }

  const isCharging = item.category === "mob" && Boolean(raw.chargeEndAt && now < raw.chargeEndAt);
  const isDashing = item.category === "mob" && (now < (raw.dashUntil || 0) || raw.kind === "berserker" || raw.kind === "rusher" || raw.kind === "bomber");
  const isHealing = item.category === "mob" && raw.kind === "medic" && now < (raw.healFxUntil || 0);

  const isPlayerFiring = item.category === "player" && (
    now < (raw.localFireUntil || 0) || (raw.lastFireAt && (now - raw.lastFireAt) < 750)
  );
  const isMobAiming = item.category === "mob" && !isStunned && (
    (raw.kind === "sniper" && timeToAtk < 1200) ||
    (["shooter", "grunt", "heavy_mg", "juggernaut", "flamer", "jammer", "berserker", "commando", "stealth"].includes(raw.kind) && timeToAtk < 850)
  );
  const isThrowing = item.category === "mob" && !isStunned && raw.kind === "grenadier" && timeToAtk < 950;
  const hasShield = Boolean(raw.riotActive && (raw.riotHp || 0) > 0) || (item.category === "mob" && raw.kind === "shield");
  const moveState = raw.moveState || (isDashing ? "run" : (item.category === "mob" && !isStunned && !isMobAiming ? "walk" : "idle"));

  if (rig.isStealth && rig.stealthMats?.length) {
    const revealed = isStunned || isMobAiming || (item.dist || 99) <= 12;
    const targetOp = revealed ? 0.88 : (0.20 + Math.sin(tSec * 6) * 0.06);
    rig.stealthMats.forEach((m) => { m.opacity = targetOp; });
  }
  if (rig.bomberLed) rig.bomberLed.visible = Math.floor(now / 140) % 2 === 0;

  rig.hasShield = hasShield;
  rig.shieldMesh.visible = hasShield;
  rig.stunGroup.visible = isStunned;
  rig.chargeAura.visible = isCharging || Boolean(rig.isJammer && !isStunned);
  rig.healCross.visible = isHealing;

  const showFlash = Boolean(
    (isPlayerFiring && ((now - (raw.localFireTracerAt || 0)) < 180 || Math.floor(now / 85) % 2 === 0))
    || (isMobAiming && timeToAtk < (raw.kind === "flamer" ? 420 : 180))
  );
  if (rig.muzzleFlash) {
    rig.muzzleFlash.visible = showFlash && item.category !== "npc";
    if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
  }
  if (rig.leftMuzzleFlash) {
    rig.leftMuzzleFlash.visible = showFlash && rig.isDualWield;
    if (rig.leftMuzzleFlash.visible) rig.leftMuzzleFlash.rotation.z = -tSec * 36;
  }

  if (isStunned) rig.stunGroup.rotation.y = tSec * 4.5;
  if (rig.chargeAura.visible) {
    const pulse = 1 + Math.sin(tSec * (rig.isJammer ? 6 : 14)) * 0.25;
    rig.chargeAura.scale.set((rig.isJammer ? 1.25 : 0.95) * pulse, 0.06, (rig.isJammer ? 1.25 : 0.95) * pulse);
  }
  if (isHealing) {
    rig.healCross.position.y = 2.02 + Math.sin(tSec * 6) * 0.08;
    rig.healCross.rotation.y = tSec * 2.5;
  }

  if (isStunned) {
    rig.torso.rotation.set(0.10, Math.sin(tSec * 6) * 0.12, Math.cos(tSec * 5) * 0.14);
    rig.head.rotation.set(0.22, Math.sin(tSec * 8) * 0.24, 0);
    rig.leftLeg.rotation.set(0, 0, 0);
    rig.rightLeg.rotation.set(0, 0, 0);
    rig.leftShin.rotation.x = -0.08;
    rig.rightShin.rotation.x = -0.08;
    rig.leftArm.rotation.set(0.65, -0.2, -0.35);
    rig.leftForearm.rotation.set(1.15, -0.3, 0);
    rig.rightArm.rotation.set(0.35, 0.1, 0.25);
    rig.rightForearm.rotation.set(0.65, 0, 0);
    rig.bodyPivot.position.y = 0;
    return;
  }

  let legAmp = 0;
  let kneeAmp = 0;
  let speed = 2.2;
  let leanX = 0;
  let bobY = Math.sin(tSec * 2.4) * 0.012;

  if (moveState === "run") {
    legAmp = 0.68;
    kneeAmp = 0.92;
    speed = 10.2;
    leanX = -0.16;
    bobY = Math.abs(Math.sin(tSec * speed)) * 0.07;
  } else if (moveState === "walk") {
    legAmp = 0.38;
    kneeAmp = 0.52;
    speed = 5.8;
    leanX = -0.05;
    bobY = Math.abs(Math.sin(tSec * speed)) * 0.035;
  }

  const phase = tSec * speed;
  const lSwing = Math.sin(phase) * legAmp;
  const rSwing = Math.sin(phase + Math.PI) * legAmp;
  const lKnee = moveState === "idle" ? 0.08 : Math.max(0.05, -Math.sin(phase - 0.55)) * kneeAmp;
  const rKnee = moveState === "idle" ? 0.06 : Math.max(0.05, -Math.sin(phase + Math.PI - 0.55)) * kneeAmp;

  const isArmed = item.category !== "npc" && !rig.isDualWield && !isThrowing;
  const aimingNow = Boolean(isPlayerFiring || isMobAiming || isCharging);
  const gType = rig.gunType || "rifle";
  const baseBladeY = isArmed
    ? (hasShield ? -0.22 : (gType === "pistol" ? -0.08 : (gType === "rocket" ? -0.24 : (aimingNow ? -0.22 : -0.20))))
    : 0;
  const rocketLean = isArmed && gType === "rocket" ? 0.05 : 0;

  rig.bodyPivot.position.y = bobY;
  if (moveState === "idle" && isArmed) {
    const spreadZ = (gType === "lmg" || gType === "rocket" || gType === "flamer") ? 0.075 : 0.05;
    rig.leftLeg.rotation.set(0.09, 0, -spreadZ);
    rig.leftShin.rotation.set(-0.08, 0, 0);
    rig.rightLeg.rotation.set(-0.10, 0, spreadZ);
    rig.rightShin.rotation.set(-0.06, 0, 0);
  } else {
    rig.leftLeg.rotation.set(lSwing, 0, 0);
    rig.leftShin.rotation.set(-lKnee, 0, 0);
    rig.rightLeg.rotation.set(rSwing, 0, 0);
    rig.rightShin.rotation.set(-rKnee, 0, 0);
  }

  rig.torso.rotation.set(leanX + rocketLean, baseBladeY + Math.sin(phase) * (legAmp * 0.14), 0);
  rig.head.rotation.set(-(leanX + rocketLean) * 0.6, item.category === "npc" ? Math.sin(tSec * 1.1) * 0.22 : -baseBladeY, 0);

  if (item.category === "npc") {
    rig.leftArm.rotation.set(-lSwing * 0.75, 0, -0.08);
    rig.leftForearm.rotation.set(0.22 + Math.max(0, -lSwing) * 0.35, 0, 0);
    rig.rightArm.rotation.set(-rSwing * 0.75, 0, 0.08);
    rig.rightForearm.rotation.set(0.22 + Math.max(0, -rSwing) * 0.35, 0, 0);
  } else if (rig.isDualWield) {
    const kick = isMobAiming ? Math.sin(tSec * 32) * 0.12 : Math.sin(phase) * 0.12;
    rig.rightArm.rotation.set(0.86 + kick, 0.08, -0.06);
    rig.rightForearm.rotation.set(0.66, 0.04, 0);
    rig.leftArm.rotation.set(0.86 - kick, -0.08, 0.06);
    rig.leftForearm.rotation.set(0.66, -0.04, 0);
    if (rig.weaponGroup) rig.weaponGroup.rotation.set(-Math.PI * 0.5, -0.06, 0);
    if (rig.leftWeaponGroup) rig.leftWeaponGroup.rotation.set(-Math.PI * 0.5, 0.06, 0);
  } else if (isThrowing) {
    rig.rightArm.rotation.set(1.65, 0.15, 0.22);
    rig.rightForearm.rotation.set(0.75, 0, 0);
    rig.leftArm.rotation.set(0.28, -0.25, -0.12);
    rig.leftForearm.rotation.set(0.65, -0.2, 0);
  } else if (aimingNow) {
    const kick = isPlayerFiring
      ? Math.abs(Math.sin(tSec * 36)) * 0.10
      : (isCharging ? Math.sin(tSec * 18) * 0.05 : 0);
    applyWeaponPoseCore(rig, { aiming: true, hasShield, sway: 0, kick, applyStance: false });
  } else {
    const sway = Math.sin(phase) * (moveState === "run" ? 0.10 : (moveState === "walk" ? 0.05 : 0.012));
    applyWeaponPoseCore(rig, { aiming: false, hasShield, sway, kick: 0, applyStance: false });
  }
}

export function syncCharacters3D({ state, targets = [], npcs = [], now, dt, sizeBoost = 1 }) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return false;

  const safeDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0.001, dt)) : 0.016;
  const isIndoorMode = state?.aiMode === "indoor";
  const selfElev = state?.groundElev;
  const activeKeys = new Set();
  const items = [];

  for (const t of targets) {
    if (!t || t.dead || t.isVehicle || t.wallBlocked) continue;
    const raw = t.raw;
    const category = t.isMob ? "mob" : (t.isTest ? "test" : "player");
    const id = raw.uid || raw.id || `${category}_${items.length}`;
    const floorDiff = isIndoorMode ? ((raw.floor || state.floor || 1) - (state.floor || 1)) : 0;
    let elevDiffM = 0;
    if (!isIndoorMode) {
      if (typeof t.elevDiffM === "number" && Number.isFinite(t.elevDiffM)) {
        elevDiffM = t.elevDiffM;
      } else if (Number.isFinite(selfElev) && Number.isFinite(raw.groundElev)) {
        elevDiffM = Math.max(-120, Math.min(120, raw.groundElev - selfElev));
      }
    }

    items.push({
      key: `${category}_${id}`,
      category,
      raw,
      isAlly: Boolean(t.isAlly),
      lat: t.isTest ? raw.lat : (raw.dispLat ?? raw.lat),
      lng: t.isTest ? raw.lng : (raw.dispLng ?? raw.lng),
      floorDiff,
      elevDiffM,
      dist: t.dist,
      aiSnapped: Boolean(t.aiSnapped),
      aiWorldPos: t.aiWorldPos || null,
    });
  }

  for (const n of npcs) {
    if (!n || !n.raw) continue;
    items.push({
      key: `npc_${n.raw.id || items.length}`,
      category: "npc",
      raw: n.raw,
      isAlly: false,
      lat: n.raw.lat,
      lng: n.raw.lng,
      floorDiff: 0,
      elevDiffM: 0,
      dist: n.dist,
      aiSnapped: false,
      aiWorldPos: null,
    });
  }

  for (const item of items) {
    activeKeys.add(item.key);
    const profile = buildProfileForEntity(item);
    let rig = characterPool.get(item.key);

    if (!rig || rig.sig !== profile.sig) {
      if (rig) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
        disposeRigClonedMaterials(rig);
      }
      rig = createCharacterRig(profile);
      worldRoot.add(rig.root);
      characterPool.set(item.key, rig);
    }

    const wp = (item.aiSnapped && item.aiWorldPos)
      ? item.aiWorldPos
      : geoToWorldPos(state.lat, state.lng, item.lat, item.lng, item.floorDiff, item.elevDiffM);

    _targetPos.set(wp.x, wp.y, wp.z);
    if (!rig.curPos) {
      rig.curPos = _targetPos.clone();
    } else if (rig.curPos.distanceTo(_targetPos) > 8) {
      rig.curPos.copy(_targetPos);
    } else {
      const posAlpha = Math.min(1, safeDt * (item.aiSnapped ? 14 : 10));
      rig.curPos.lerp(_targetPos, posAlpha);
    }
    rig.root.position.copy(rig.curPos);

    const bossMult = item.category === "mob" && (item.raw.isBoss || item.raw.kind === "z_brute")
      ? 1.35
      : (item.category === "mob" && item.raw.kind === "juggernaut"
        ? 1.25
        : (item.category === "mob" && (item.raw.kind === "heavy_mg" || item.raw.kind === "flamer" || item.raw.kind === "z_bloater") ? 1.14 : 1));
    const boostMult = (item.category === "npc" || item.isAlly) ? 1 : sizeBoost;
    const finalScale = bossMult * boostMult;
    rig.root.scale.set(finalScale, finalScale, finalScale);

    let targetHeading = typeof item.raw.facing === "number" ? item.raw.facing : item.raw.heading;
    if (typeof targetHeading !== "number" || Number.isNaN(targetHeading)) {
      targetHeading = (Math.atan2(-rig.curPos.x, rig.curPos.z) * 180) / Math.PI;
    }
    const targetYaw = -targetHeading * DEG2RAD;
    if (rig.curYaw === null) {
      rig.curYaw = targetYaw;
    } else {
      let diff = ((targetYaw - rig.curYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      rig.curYaw += diff * Math.min(1, safeDt * 10);
    }
    rig.root.rotation.y = rig.curYaw;

    animateCharacterRig(rig, item, now);
  }

  for (const [key, rig] of characterPool.entries()) {
    if (!activeKeys.has(key)) {
      if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      disposeRigClonedMaterials(rig);
      characterPool.delete(key);
    }
  }

  return true;
}

export function clearCharacters3D() {
  const { worldRoot } = getScene3D();
  for (const rig of characterPool.values()) {
    if (worldRoot && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
    disposeRigClonedMaterials(rig);
  }
  characterPool.clear();
}
