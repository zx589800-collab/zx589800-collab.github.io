// ==========================================================
// GLOBAL AR HUNT V12 - 硬派像素動漫風 3D 關節人物建模、動態臉部貼圖、12 髮型、男女體型、防毒面具、5 大喪屍與雙骨 IK (characters_3d.js)
// 1. 全面升級硬派寫實像素動漫風格：移除機械戰警式大護目鏡，改以 32×32 CanvasTexture（NearestFilter）繪製 8 種冷峻表情與 5 種喪屍末日臉部
// 2. 明確區分男／女特勤比例（肩寬、收腰、骨盆與四肢粗細），並支援 12 款分層 3D 像素髮型＋10 種髮色＋6 種膚色（含戴帽露瀏海／馬尾）
// 3. 套用至所有玩家、隨機路邊 NPC、敵方戰鬥 NPC 與 5 大喪屍，完整保留防毒面具、積分造型、44 款服飾、雙骨 IK、DEM 高程與隱形材質回收
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=12.0";
import { getSkinById } from "./skins_data.js?v=12.0";
import {
  APPEARANCE_OPTIONS, generateAppearanceFromSeed, drawPixelAnimeFace,
} from "./sprites.js?v=12.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const BUILTIN_SUPPRESSED_IDS = new Set(["S12", "A12", "D07"]);

const SKIN_PALETTE  = APPEARANCE_OPTIONS.skin.map((s) => s.hex);
const HAIR_PALETTE  = APPEARANCE_OPTIONS.hairColor.map((c) => c.hex);
const SHIRT_PALETTE = [0x334155, 0x3f6212, 0x1e3a8a, 0x7f1d1d, 0x78350f, 0x0f766e, 0x475569, 0x18181b];
const PANTS_PALETTE = [0x1e293b, 0x365314, 0x44403c, 0x172554, 0x292524, 0x334155];
const SHOE_PALETTE  = [0x0f172a, 0x451a03, 0x334155, 0x1c1917];

const faceMatCache = new Map();

function getPixelFaceMaterial(profile) {
  const isZ = Boolean(profile.isZombie);
  const zKind = profile.zombieKind || "z_walker";
  const key = isZ
    ? `z_${zKind}`
    : `h_${profile.isFemale ? 1 : 0}_${profile.skinIdx ?? 1}_${profile.hairColorIdx ?? 0}_${profile.expressionIdx ?? 0}_${profile.hairIdx === 4 ? 1 : 0}`;
  if (faceMatCache.has(key)) return faceMatCache.get(key);

  if (typeof document === "undefined") {
    const fallback = getVoxelMaterial(profile.skinCol ?? 0xecc0a0, { roughness: 0.88 });
    faceMatCache.set(key, fallback);
    return fallback;
  }

  const cvs = document.createElement("canvas");
  cvs.width = 32;
  cvs.height = 32;
  const ctx = cvs.getContext("2d");
  if (ctx) {
    drawPixelAnimeFace(ctx, 32, 32, {
      isZombie: isZ,
      zombieKind: zKind,
      isFemale: Boolean(profile.isFemale),
      skin: profile.skinIdx ?? 1,
      hairColor: profile.hairColorIdx ?? 0,
      expression: profile.expressionIdx ?? 0,
      skipHairline: profile.hairIdx === 4, // 莫西干兩側剃光不畫前額髮際線
    });
  }

  const tex = new THREE.CanvasTexture(cvs);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  if ("colorSpace" in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.86,
    metalness: 0.04,
  });
  faceMatCache.set(key, mat);
  return mat;
}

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

// ── 12 款分層硬派像素動漫 3D 髮型（支援無帽全貌與戴帽／戴盔時保留瀏海、鬢角、馬尾與狼尾） ──
function buildHair3D(head, hairCol, hairIdx = 0, isFemale = false, underHat = false, headW = 0.258) {
  const len = APPEARANCE_OPTIONS.hair.length;
  const idx = ((Math.floor(Number(hairIdx) || 0) % len) + len) % len;
  const style = APPEARANCE_OPTIONS.hair[idx]?.style || "textured";
  const w = headW + 0.022;
  const halfW = w * 0.5;
  const frontZ = -(headW * 0.5 + 0.012);
  const backZ = headW * 0.5 + 0.008;
  const matOpt = { roughness: 0.90, metalness: 0.04 };

  // 後腦與低層髮尾（戴帽與無帽皆可見）
  const addBackAndSides = () => {
    addPart(head, w * 0.96, 0.125, 0.075, hairCol, [0, 0.18, backZ - 0.018], matOpt);
    if (style === "ponytail") {
      // 高馬尾：髮束＋俐落髮圈＋兩段垂墜馬尾
      addPart(head, 0.056, 0.036, 0.056, 0xe11d48, [0, 0.235, backZ + 0.028], { roughness: 0.55 });
      addPart(head, 0.088, 0.145, 0.074, hairCol, [0, 0.165, backZ + 0.068], matOpt, [0.28, 0, 0]);
      addPart(head, 0.068, 0.125, 0.056, hairCol, [0, 0.048, backZ + 0.095], matOpt, [0.16, 0, 0]);
      // 臉頰微細修飾鬢角
      addPart(head, 0.030, 0.135, 0.042, hairCol, [-halfW + 0.006, 0.185, frontZ + 0.032], matOpt);
      addPart(head, 0.030, 0.135, 0.042, hairCol, [halfW - 0.006, 0.185, frontZ + 0.032], matOpt);
    } else if (style === "side_pony") {
      // 側綁馬尾：低側馬尾垂落右肩
      addPart(head, 0.050, 0.038, 0.050, 0x38bdf8, [halfW * 0.72, 0.155, backZ + 0.015], { roughness: 0.55 });
      addPart(head, 0.078, 0.215, 0.068, hairCol, [halfW * 0.88, 0.068, backZ + 0.030], matOpt, [0.12, 0, -0.18]);
      addPart(head, 0.032, 0.145, 0.044, hairCol, [-halfW + 0.005, 0.18, frontZ + 0.030], matOpt);
    } else if (style === "bun") {
      if (!underHat) {
        addPart(head, 0.112, 0.092, 0.105, hairCol, [0, 0.345, 0.072], matOpt);
        addPart(head, 0.122, 0.024, 0.115, 0x1e293b, [0, 0.302, 0.072], { roughness: 0.65 });
      } else {
        // 戴帽時低位後腦小丸子露出帽後
        addPart(head, 0.095, 0.082, 0.085, hairCol, [0, 0.165, backZ + 0.042], matOpt);
      }
      addPart(head, 0.028, 0.125, 0.038, hairCol, [-halfW + 0.006, 0.185, frontZ + 0.032], matOpt);
      addPart(head, 0.028, 0.125, 0.038, hairCol, [halfW - 0.006, 0.185, frontZ + 0.032], matOpt);
    } else if (style === "bob") {
      // 冷豔齊下巴俐落鮑伯
      addPart(head, 0.046, 0.215, 0.175, hairCol, [-halfW - 0.006, 0.172, 0.018], matOpt);
      addPart(head, 0.046, 0.215, 0.175, hairCol, [halfW + 0.006, 0.172, 0.018], matOpt);
      addPart(head, w + 0.012, 0.175, 0.082, hairCol, [0, 0.155, backZ - 0.008], matOpt);
    } else if (style === "long_str") {
      // 中長直髮：垂肩直順後髮＋雙側長鬢角
      addPart(head, 0.042, 0.285, 0.155, hairCol, [-halfW - 0.005, 0.135, 0.022], matOpt);
      addPart(head, 0.042, 0.285, 0.155, hairCol, [halfW + 0.005, 0.135, 0.022], matOpt);
      addPart(head, w + 0.010, 0.305, 0.078, hairCol, [0, 0.105, backZ + 0.006], matOpt, [0.06, 0, 0]);
    } else if (style === "wolf_m" || style === "wolf_f") {
      // 狼尾剪裁：外翹分層後頸髮尾＋俐落耳前碎鬢
      const sideH = style === "wolf_f" ? 0.185 : 0.155;
      addPart(head, 0.038, sideH, 0.088, hairCol, [-halfW - 0.002, 0.175, -0.012], matOpt, [0, 0, 0.05]);
      addPart(head, 0.038, sideH, 0.088, hairCol, [halfW + 0.002, 0.175, -0.012], matOpt, [0, 0, -0.05]);
      addPart(head, w * 0.92, 0.155, 0.078, hairCol, [0, 0.115, backZ + 0.008], matOpt, [0.14, 0, 0]);
      addPart(head, w * 1.06, 0.085, 0.058, hairCol, [0, 0.045, backZ + 0.022], matOpt, [0.22, 0, 0]);
    } else if (style !== "mohawk" && style !== "buzz") {
      // 一般男性戰術短髮鬢角
      addPart(head, 0.026, 0.095, 0.065, hairCol, [-halfW + 0.004, 0.205, 0.012], matOpt);
      addPart(head, 0.026, 0.095, 0.065, hairCol, [halfW - 0.004, 0.205, 0.012], matOpt);
    }
  };

  // 前額分層瀏海（不遮眼睛，保留冷峻眼神）
  const addBangs = () => {
    if (style === "buzz" || style === "slickback" || style === "mohawk") return;
    if (style === "sidepart") {
      addPart(head, w * 0.64, 0.056, 0.044, hairCol, [-0.036, 0.278, frontZ + 0.006], matOpt, [0, 0, 0.11]);
      addPart(head, w * 0.30, 0.036, 0.038, hairCol, [0.085, 0.285, frontZ + 0.010], matOpt, [0, 0, -0.08]);
    } else if (style === "textured" || style === "wolf_m" || style === "wolf_f") {
      // 碎蓋／狼尾鋸齒感分層前瀏海
      addPart(head, 0.088, 0.064, 0.040, hairCol, [-0.082, 0.268, frontZ + 0.004], matOpt, [0, 0, 0.08]);
      addPart(head, 0.076, 0.052, 0.042, hairCol, [0.002, 0.274, frontZ + 0.002], matOpt);
      addPart(head, 0.088, 0.060, 0.040, hairCol, [0.084, 0.268, frontZ + 0.004], matOpt, [0, 0, -0.08]);
    } else if (style === "bob") {
      addPart(head, w * 0.94, 0.054, 0.042, hairCol, [0, 0.270, frontZ + 0.004], matOpt);
    } else {
      // 女特勤微斜側瀏海（馬尾／丸子／中長直髮／側馬尾）
      addPart(head, w * 0.56, 0.054, 0.040, hairCol, [-0.046, 0.272, frontZ + 0.004], matOpt, [0, 0, 0.10]);
      addPart(head, w * 0.40, 0.044, 0.038, hairCol, [0.072, 0.276, frontZ + 0.006], matOpt, [0, 0, -0.08]);
    }
  };

  if (underHat) {
    addBackAndSides();
    if (isFemale || style === "textured" || style === "wolf_m" || style === "wolf_f") {
      addBangs();
    }
    return;
  }

  // 無帽：完整頭頂像素層次冠部
  if (style === "mohawk") {
    addPart(head, w * 0.92, 0.032, w * 0.92, hairCol, [0, 0.296, 0.004], matOpt);
    addPart(head, 0.082, 0.084, w * 0.96, hairCol, [0, 0.346, -0.006], matOpt);
    addPart(head, 0.062, 0.045, w * 0.72, hairCol, [0, 0.392, -0.010], matOpt);
  } else if (style === "buzz") {
    addPart(head, w * 0.96, 0.048, w * 0.96, hairCol, [0, 0.296, 0.003], matOpt);
  } else if (style === "slickback") {
    addPart(head, w, 0.078, w, hairCol, [0, 0.298, 0.008], matOpt);
    addPart(head, w * 0.86, 0.042, w * 0.84, hairCol, [0, 0.346, 0.022], matOpt, [-0.14, 0, 0]);
  } else {
    addPart(head, w, 0.078, w, hairCol, [0, 0.298, 0.004], matOpt);
    addPart(head, w * 0.84, 0.032, w * 0.84, hairCol, [0, 0.342, 0.004], matOpt);
  }

  addBackAndSides();
  addBangs();
}

// ── 精細頭部穿戴裝備（帽子 / 貝雷帽 / 奔尼帽 / 鋼盔 / FAST / Altyn / 奈米光學盔） ──
function buildHeadgear3D(head, profile, headW = 0.258) {
  const {
    hairCol, hairIdx, isFemale, visorCol, helmetTier, headStyle, headCol, headAcc,
    isBoss, isFlamer,
  } = profile;

  const hCol = headCol ?? (isBoss ? 0x7f1d1d : (isFlamer ? 0x9a3412 : (helmetTier >= 3 ? 0x1e293b : (helmetTier === 2 ? 0x334155 : 0x3f6212))));
  const aCol = headAcc ?? 0x1e293b;
  const style = headStyle || (helmetTier >= 3 ? "altyn" : (helmetTier === 2 ? "fast" : (helmetTier === 1 ? "helmet" : "none")));

  if (style === "none") {
    buildHair3D(head, hairCol, hairIdx, isFemale, false, headW);
    return;
  }

  if (style === "cap") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true, headW);
    addPart(head, 0.292, 0.100, 0.292, hCol, [0, 0.295, 0.004], { roughness: 0.86 });
    addPart(head, 0.252, 0.032, 0.252, hCol, [0, 0.348, 0.004], { roughness: 0.86 });
    addPart(head, 0.266, 0.022, 0.152, hCol, [0, 0.252, -0.186], { roughness: 0.85 }, [0.10, 0, 0]);
    addPart(head, 0.086, 0.044, 0.016, aCol, [0, 0.298, -0.148], { roughness: 0.65 });
    return;
  }

  if (style === "beanie") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true, headW);
    addPart(head, 0.292, 0.125, 0.292, hCol, [0, 0.305, 0.005], { roughness: 0.94 });
    addPart(head, 0.306, 0.052, 0.306, aCol, [0, 0.256, 0.005], { roughness: 0.92 });
    addPart(head, 0.238, 0.042, 0.238, hCol, [0, 0.368, 0.01], { roughness: 0.94 });
    return;
  }

  if (style === "boonie") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true, headW);
    addPart(head, 0.288, 0.098, 0.288, hCol, [0, 0.298, 0], { roughness: 0.88 });
    addPart(head, 0.298, 0.032, 0.298, aCol, [0, 0.270, 0], { roughness: 0.82 });
    addPart(head, 0.435, 0.020, 0.435, hCol, [0, 0.252, 0], { roughness: 0.88 });
    return;
  }

  if (style === "beret") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true, headW);
    addPart(head, 0.304, 0.082, 0.304, hCol, [0.025, 0.298, 0], { roughness: 0.86 }, [0, 0, -0.16]);
    addPart(head, 0.292, 0.030, 0.292, 0x18181b, [0, 0.260, 0], { roughness: 0.78 });
    addPart(head, 0.044, 0.044, 0.016, aCol, [-0.07, 0.298, -0.152], { metalness: 0.82, roughness: 0.28 });
    return;
  }

  // 防彈頭盔下保留露出髮尾／瀏海（非全罩式時）
  if (style === "helmet" || style === "fast") {
    buildHair3D(head, hairCol, hairIdx, isFemale, true, headW);
  }

  // 防彈頭盔基礎穹頂（切角階梯低模，略微上移完整露臉）
  addPart(head, 0.312, 0.128, 0.312, hCol, [0, 0.276, 0.005], { metalness: 0.28, roughness: 0.62 });
  addPart(head, 0.266, 0.040, 0.266, hCol, [0, 0.352, 0.005], { metalness: 0.28, roughness: 0.62 });
  addPart(head, 0.302, 0.092, 0.185, hCol, [0, 0.190, 0.072], { metalness: 0.28, roughness: 0.62 });
  addPart(head, 0.276, 0.022, 0.036, 0x18181b, [0, 0.056, -0.048], { roughness: 0.88 });

  if (style === "helmet") {
    // 制式 ACH/MICH 鋼盔：護目鏡收納於盔額上緣，保留清晰臉部表情
    addPart(head, 0.320, 0.028, 0.318, 0x18181b, [0, 0.276, 0.005], { roughness: 0.85 });
    addPart(head, 0.215, 0.058, 0.040, 0x0f172a, [0, 0.284, -0.160], { roughness: 0.55 });
    addPart(head, 0.180, 0.038, 0.046, aCol, [0, 0.284, -0.164], { roughness: 0.25, metalness: 0.45 });
  } else if (style === "fast") {
    // OPS-CORE FAST 特勤高切盔：ARC 導軌＋ComTac 耳機＋上掀雙管 NVG＋配重袋
    addPart(head, 0.330, 0.034, 0.185, aCol, [0, 0.240, -0.01], { metalness: 0.62, roughness: 0.42 });
    addPart(head, 0.048, 0.104, 0.094, 0x18181b, [-0.162, 0.166, 0.01], { roughness: 0.68 });
    addPart(head, 0.048, 0.104, 0.094, 0x18181b, [0.162, 0.166, 0.01], { roughness: 0.68 });
    addPart(head, 0.020, 0.015, 0.115, 0x0f172a, [-0.136, 0.112, -0.062], { metalness: 0.5 });
    addPart(head, 0.112, 0.058, 0.078, 0x0f172a, [0, 0.320, -0.165], { metalness: 0.70 });
    addPart(head, 0.030, 0.030, 0.048, visorCol, [-0.030, 0.320, -0.204], { emissive: visorCol, emissiveIntensity: 0.85 });
    addPart(head, 0.030, 0.030, 0.048, visorCol, [0.030, 0.320, -0.204], { emissive: visorCol, emissiveIntensity: 0.85 });
    addPart(head, 0.128, 0.052, 0.044, aCol, [0, 0.262, 0.166], { roughness: 0.80 });
    addPart(head, 0.054, 0.022, 0.072, 0x334155, [0, 0.376, 0.01], { metalness: 0.55 });
  } else if (style === "altyn") {
    addPart(head, 0.328, 0.190, 0.060, aCol, [0, 0.158, -0.152], { metalness: 0.65, roughness: 0.38 });
    addPart(head, 0.220, 0.042, 0.066, 0x090d16, [0, 0.198, -0.158], { roughness: 0.2, metalness: 0.8 });
    addPart(head, 0.044, 0.070, 0.060, 0x475569, [-0.168, 0.214, -0.02], { metalness: 0.72 });
    addPart(head, 0.044, 0.070, 0.060, 0x475569, [0.168, 0.214, -0.02], { metalness: 0.72 });
    addPart(head, 0.018, 0.14, 0.018, 0x64748b, [-0.172, 0.304, 0.02], { metalness: 0.8 });
  } else if (style === "exo") {
    addPart(head, 0.328, 0.240, 0.318, hCol, [0, 0.188, -0.008], { metalness: 0.70, roughness: 0.28 });
    addPart(head, 0.268, 0.082, 0.044, aCol, [0, 0.204, -0.165], {
      emissive: aCol, emissiveIntensity: 1.3, roughness: 0.15,
    });
    addPart(head, 0.03, 0.12, 0.03, aCol, [0.172, 0.284, 0.02], { emissive: aCol, emissiveIntensity: 0.85 });
    addPart(head, 0.03, 0.08, 0.03, 0x94a3b8, [-0.172, 0.264, 0.02], { metalness: 0.8 });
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

  const torsoW = isBloater ? 0.54 : (isFemale ? 0.355 : 0.44);
  const shoulderX = isBloater ? 0.33 : (isFemale ? 0.246 : 0.292);
  const headW = isFemale ? 0.246 : 0.258;
  const headH = isFemale ? 0.260 : 0.266;
  const headD = isFemale ? 0.246 : 0.258;
  const legW = isFemale ? 0.146 : 0.168;
  const shinW = isFemale ? 0.128 : 0.148;
  const armW = isFemale ? 0.110 : 0.134;
  const foreW = isFemale ? 0.096 : 0.116;
  const isShortSleeve = shirtStyle === "tee";

  // 骨盆＋戰術腰帶＋腿掛槍套＋雜物袋（女角微收腰＋修飾臀線）
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.78, 0);
  bodyPivot.add(pelvis);
  const pelvisW = isBloater ? torsoW - 0.02 : (isFemale ? torsoW + 0.020 : torsoW - 0.02);
  addPart(pelvis, pelvisW, 0.14, isFemale ? 0.232 : 0.230, pantsCol, [0, 0.02, 0], { roughness: 0.86 });
  if (!isZombie) {
    addPart(pelvis, pelvisW + 0.015, 0.052, 0.250, 0x1e293b, [0, 0.075, 0], { roughness: 0.76, metalness: 0.22 });
    addPart(pelvis, 0.080, 0.060, 0.052, 0x64748b, [0, 0.075, -0.124], { metalness: 0.72 });
    addPart(pelvis, 0.064, 0.130, 0.100, 0x1e293b, [pelvisW * 0.52, -0.04, 0.01], { roughness: 0.78 });
    addPart(pelvis, 0.058, 0.110, 0.110, 0x334155, [-pelvisW * 0.52, -0.02, 0.02], { roughness: 0.80 });
  }

  // 雙腿（含大腿側袋／護膝綁帶／層次軍靴）
  const pAcc = pantsAcc ?? 0x1e293b;
  const sAcc = shoeAcc ?? 0x090d16;
  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * (isFemale ? 0.100 : 0.116), 0.76, 0);
    bodyPivot.add(hip);
    addPart(hip, legW, 0.36, legW + 0.010, pantsCol, [0, -0.18, 0], { roughness: 0.88 });
    if (pantsStyle === "armor" || pantsStyle === "exo") {
      addPart(hip, legW + 0.016, 0.19, legW + 0.022, pAcc, [0, -0.17, 0], { metalness: 0.50, roughness: 0.44 });
    } else if (!isZombie) {
      addPart(hip, 0.036, 0.132, 0.108, pAcc, [side * (legW * 0.5 + 0.006), -0.17, 0.01], { roughness: 0.84 });
      if (side === 1) {
        addPart(hip, legW + 0.010, 0.026, legW + 0.018, 0x18181b, [0, -0.14, 0], { roughness: 0.82 });
      }
    }
    const kneeCol = (pantsStyle === "kneepad" || pantsStyle === "armor" || pantsStyle === "exo") ? pAcc : 0x1e293b;
    if (!isZombie) {
      addPart(hip, legW + 0.008, 0.100, 0.046, kneeCol, [0, -0.34, -(legW * 0.5 + 0.004)], { roughness: 0.55, metalness: 0.25 });
      addPart(hip, legW + 0.006, 0.024, legW + 0.014, 0x18181b, [0, -0.34, 0.004], { roughness: 0.85 });
    }

    const shin = new THREE.Group();
    shin.position.set(0, -0.36, 0);
    hip.add(shin);
    addPart(shin, shinW, 0.27, shinW + 0.014, pantsCol, [0, -0.135, 0.005], { roughness: 0.88 });
    if (pantsStyle === "exo") {
      addPart(shin, 0.034, 0.30, 0.04, 0x64748b, [side * (shinW * 0.5 + 0.012), -0.15, 0], { metalness: 0.85 });
      addPart(shin, 0.038, 0.048, 0.042, pAcc, [side * (shinW * 0.5 + 0.014), -0.02, 0], { emissive: pAcc, emissiveIntensity: 1.0 });
    }

    const bootH = (shoeStyle === "boot" || shoeStyle === "heavy" || shoeStyle === "exo") ? 0.155 : 0.12;
    const bootY = -0.40 + bootH * 0.5;
    const bootW = shinW + 0.016;
    addPart(shin, bootW, bootH, isFemale ? 0.228 : 0.245, shoeCol, [0, bootY, -0.026], { roughness: shoeStyle === "exo" ? 0.4 : 0.78, metalness: shoeStyle === "heavy" || shoeStyle === "exo" ? 0.42 : 0.1 });
    addPart(shin, bootW + 0.006, 0.036, isFemale ? 0.242 : 0.260, 0x090d16, [0, -0.382, -0.028], { roughness: 0.94 });
    addPart(shin, bootW - 0.008, 0.052, 0.076, sAcc, [0, -0.34, -0.120], { roughness: 0.58, metalness: 0.32 });
    if (shoeStyle === "exo" || shoeStyle === "tactical") {
      addPart(shin, bootW + 0.006, 0.022, 0.115, sAcc, [0, -0.345, -0.028], { emissive: sAcc, emissiveIntensity: shoeStyle === "exo" ? 1.2 : 0.5 });
    }
    return { hip, shin };
  };
  const leftLegObj = makeLeg(-1);
  const rightLegObj = makeLeg(1);

  // 軀幹＋衣服領口（男女體型分明：男角寬肩厚實、女角收腰修身）
  const torso = new THREE.Group();
  torso.position.set(0, 0.85, 0);
  bodyPivot.add(torso);
  if (isFemale && !isBloater) {
    addPart(torso, torsoW, 0.30, 0.215, shirtCol, [0, 0.34, 0], { roughness: 0.88 });
    addPart(torso, torsoW * 0.86, 0.21, 0.195, shirtCol, [0, 0.11, 0], { roughness: 0.88 });
    addPart(torso, torsoW * 0.90, 0.12, 0.048, shirtCol, [0, 0.34, -0.105], { roughness: 0.86 }, [0.16, 0, 0]);
    addPart(torso, 0.165, 0.056, 0.165, shirtAcc ?? shirtCol, [0, 0.502, 0], { roughness: 0.82 });
  } else {
    addPart(torso, torsoW, 0.50, isBloater ? 0.36 : 0.24, shirtCol, [0, 0.25, 0], { roughness: 0.88 });
    addPart(torso, 0.205, 0.062, 0.200, shirtAcc ?? shirtCol, [0, 0.505, 0], { roughness: 0.82 });
  }

  // 喪屍撕裂破衣下襬細節
  if (isZombie && !isBloater) {
    addPart(torso, torsoW * 0.34, 0.12, 0.03, shirtCol, [-torsoW * 0.28, -0.02, -0.11], { roughness: 0.94 }, [0, 0, 0.12]);
    addPart(torso, torsoW * 0.28, 0.14, 0.03, shirtAcc ?? 0x18181b, [torsoW * 0.24, -0.03, -0.11], { roughness: 0.94 }, [0, 0, -0.14]);
  }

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

  // 頭部＋32×32 硬派像素動漫臉部貼圖（移除機械戰警護目鏡，保留完整五官與表情）
  const head = new THREE.Group();
  head.position.set(0, 0.54, 0);
  torso.add(head);

  const neckW = isFemale ? 0.108 : 0.136;
  addPart(head, neckW, 0.085, neckW, skinCol, [0, 0.015, 0], { roughness: 0.88 });
  addPart(head, headW, headH, headD, skinCol, [0, 0.17, 0], { roughness: 0.88 });
  // 精細耳部剪影
  addPart(head, 0.024, 0.068, 0.044, skinCol, [-(headW * 0.5 + 0.008), 0.165, 0.008], { roughness: 0.88 });
  addPart(head, 0.024, 0.068, 0.044, skinCol, [headW * 0.5 + 0.008, 0.165, 0.008], { roughness: 0.88 });

  // 正面（朝 -Z）32×32 清晰像素動漫臉部平面（全體玩家／NPC／喪屍統一使用）
  const faceMat = getPixelFaceMaterial(profile);
  const facePlane = new THREE.Mesh(UNIT_PLANE, faceMat);
  facePlane.scale.set(headW, headH, 1);
  facePlane.position.set(0, 0.17, -(headD * 0.5 + 0.002));
  facePlane.rotation.y = Math.PI;
  head.add(facePlane);

  if (isZombie) {
    // 喪屍保留極細夜視發光瞳點，兼顧暗處辨識與像素動漫末日臉孔
    const eyeY = 0.17 + headH * 0.055;
    const eyeX = headW * 0.23;
    addPart(head, 0.024, 0.016, 0.010, visorCol, [-eyeX, eyeY, -(headD * 0.5 + 0.005)], { emissive: visorCol, emissiveIntensity: 1.8 });
    addPart(head, 0.024, 0.016, 0.010, visorCol, [eyeX, eyeY, -(headD * 0.5 + 0.005)], { emissive: visorCol, emissiveIntensity: 1.8 });
  } else if (hasGasMask) {
    buildGasMask3D(head);
  }
  buildHeadgear3D(head, profile, headW);

  // 雙臂（依性別調整粗細，含上臂陣營魔鬼氈臂章、肘護具、戰術手錶與手套）
  const armSleeveCol = (isShortSleeve || isZombie) ? skinCol : (shirtAcc ?? shirtCol);
  const hasElbowPad = !isZombie && (shirtStyle === "combat" || shirtStyle === "frog" || shirtStyle === "tactical" || shirtStyle === "exo");
  const sleevePatchCol = isAlly ? 0x38bdf8 : (isNpc ? 0xc084fc : (isQuest ? 0xfacc15 : 0xef4444));
  const makeArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * shoulderX, 0.44, 0);
    torso.add(shoulder);
    addPart(shoulder, armW, 0.26, armW + 0.006, shirtCol, [0, -0.13, 0], { roughness: 0.86 });
    if (!isZombie) {
      if (shirtStyle === "frog" || shirtStyle === "tactical" || shirtStyle === "exo") {
        addPart(shoulder, armW + 0.010, 0.075, armW + 0.014, shirtAcc ?? 0x1e293b, [0, -0.07, 0], { roughness: 0.78 });
      }
      // 魔鬼氈陣營識別臂章（取代臉部發光護目鏡作為敵我辨識）
      addPart(shoulder, 0.016, 0.056, 0.068, 0x0f172a, [side * (armW * 0.5 + 0.004), -0.095, 0], { roughness: 0.82 });
      addPart(shoulder, 0.012, 0.024, 0.054, sleevePatchCol, [side * (armW * 0.5 + 0.008), -0.095, 0], {
        emissive: sleevePatchCol, emissiveIntensity: 0.55, roughness: 0.52,
      });
    }

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.26, 0);
    shoulder.add(forearm);
    addPart(forearm, foreW, 0.23, foreW + 0.004, armSleeveCol, [0, -0.115, 0], { roughness: 0.86 });
    if (hasElbowPad) {
      addPart(forearm, foreW + 0.010, 0.075, 0.040, 0x1e293b, [0, -0.03, foreW * 0.48], { roughness: 0.62, metalness: 0.24 });
    }
    if (!isZombie && side === -1) {
      addPart(forearm, foreW + 0.008, 0.030, foreW + 0.010, 0x0f172a, [0, -0.195, 0], { metalness: 0.65 });
      addPart(forearm, 0.042, 0.022, 0.024, 0x2ef2b8, [-(foreW * 0.48), -0.195, -0.01], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });
    }
    const handCol = isZombie ? skinCol : 0x334155;
    const handW = foreW - 0.002;
    addPart(forearm, handW, 0.092, handW + 0.006, handCol, [0, -0.255, -0.01], { roughness: 0.82 });
    if (!isZombie) addPart(forearm, handW + 0.004, 0.030, 0.048, 0x475569, [0, -0.24, -0.042], { metalness: 0.35 });
    return { shoulder, forearm };
  };
  const leftArmObj = makeArm(-1);
  const rightArmObj = makeArm(1);

  let shieldMesh = null;
  if (!isZombie && !isNpc) {
    shieldMesh = buildRiotShield3D();
    shieldMesh.position.set(0, -0.22, -0.06);
    shieldMesh.visible = Boolean(profile.hasShield);
    leftArmObj.forearm.add(shieldMesh);
  }

  let weaponGroup = null;
  if (!isZombie && !isNpc) {
    weaponGroup = buildHeldWeapon3D(gunType, visorCol, weaponMods);
    weaponGroup.position.set(0, -0.245, 0);
    rightArmObj.forearm.add(weaponGroup);
  }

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

  let chargeAura = null;
  if (!isZombie && !isNpc) {
    chargeAura = addPart(root, 0.85, 0.08, 0.85, isJammer ? 0x22d3ee : 0xfacc15, [0, 0.06, 0], {
      emissive: isJammer ? 0x06b6d4 : 0xef4444, emissiveIntensity: 1.6, opacity: 0.65, transparent: true,
    });
    chargeAura.visible = Boolean(isJammer);
  }

  let healCross = null;
  if (profile.isMedic) {
    healCross = new THREE.Group();
    healCross.position.set(0, 2.05, 0);
    addPart(healCross, 0.24, 0.07, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
    addPart(healCross, 0.07, 0.24, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
    healCross.visible = false;
    root.add(healCross);
  }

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
    muzzleFlash: weaponGroup?.userData?.muzzleFlash || null,
    leftMuzzleFlash, stunGroup, chargeAura, healCross, bomberLed, bloaterGlow, stealthMats,
    gunType: gunType || "rifle",
    hasShield: Boolean(profile.hasShield),
    isDrone: false, isWardog: false,
    isDualWield: Boolean(isDualWield), isJammer: Boolean(isJammer),
    isStealth: Boolean(isStealth), isBomber: Boolean(isBomber),
    isZombie: Boolean(isZombie), isBloater: Boolean(isBloater),
    isSpitter: Boolean(isSpitter), isZombieRunner: Boolean(isZombieRunner),
    curPos: null, curYaw: null, hiddenAt: 0, sig: profile.sig,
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
  const skinIdx = ((Math.floor(Number(app.skin ?? 1)) % SKIN_PALETTE.length) + SKIN_PALETTE.length) % SKIN_PALETTE.length;
  const hairLen = APPEARANCE_OPTIONS.hair.length;
  const hairIdx = ((Math.floor(Number(app.hair ?? 2)) % hairLen) + hairLen) % hairLen;
  const hairColorIdx = ((Math.floor(Number(app.hairColor ?? 0)) % HAIR_PALETTE.length) + HAIR_PALETTE.length) % HAIR_PALETTE.length;
  const exprLen = APPEARANCE_OPTIONS.expression.length;
  const expressionIdx = ((Math.floor(Number(app.expression ?? 0)) % exprLen) + exprLen) % exprLen;
  const skinCol = SKIN_PALETTE[skinIdx] ?? 0xecc0a0;
  const hairCol = HAIR_PALETTE[hairColorIdx] ?? 0x1a1f2c;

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
  const sig = `pl8_${skinId}_${isFemale ? 1 : 0}_${skinIdx}_${hairIdx}_${hairColorIdx}_${expressionIdx}_${appSig}_${hasArmor ? 1 : 0}_${helmetTier}_${bagTier}_${isAlly ? 1 : 0}_${hasGasMask ? 1 : 0}_${gunType}_${modSig}`;

  return {
    sig, isFemale, skinIdx, skinCol, hairIdx, hairColorIdx, hairCol, expressionIdx,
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
    isZombie: false, zombieKind: "", isBloater: false, isSpitter: false, isZombieRunner: false,
  };
}

function buildProfileForEntity(item) {
  // ── 1) 路邊隨機 NPC：完整像素動漫男女外觀、多樣髮型／髮色／表情＋輕戰術裝 ──
  if (item.category === "npc") {
    const npc = item.raw;
    const seed = npc.id || npc.name || "npc";
    const gen = generateAppearanceFromSeed(seed);
    const app = { ...gen, ...(npc.appearance || {}) };
    const isFemale = Number(app.gender || 0) === 1;
    const skinIdx = ((Math.floor(Number(app.skin ?? 1)) % SKIN_PALETTE.length) + SKIN_PALETTE.length) % SKIN_PALETTE.length;
    const hairLen = APPEARANCE_OPTIONS.hair.length;
    const hairIdx = ((Math.floor(Number(app.hair ?? 0)) % hairLen) + hairLen) % hairLen;
    const hairColorIdx = ((Math.floor(Number(app.hairColor ?? 0)) % HAIR_PALETTE.length) + HAIR_PALETTE.length) % HAIR_PALETTE.length;
    const exprLen = APPEARANCE_OPTIONS.expression.length;
    const expressionIdx = ((Math.floor(Number(app.expression ?? 0)) % exprLen) + exprLen) % exprLen;
    const skinCol = SKIN_PALETTE[skinIdx] ?? 0xecc0a0;
    const hairCol = HAIR_PALETTE[hairColorIdx] ?? 0x1a1f2c;

    const bareHead = (hashSeed(`${seed}_bh`) % 5) < 2; // 40% 不戴帽直接展現完整髮型
    const hd = bareHead ? null : pickApparelItem("head", seed, { minTier: 1, maxTier: 3, preferStyles: ["cap", "beanie", "boonie", "beret"] });
    const sh = pickApparelItem("shirt", seed, { minTier: 1, maxTier: 3 });
    const vs = pickApparelItem("vest", seed, { minTier: 1, maxTier: 3, preferStyles: ["coat", "rig", "plate"] });
    const pt = pickApparelItem("pants", seed, { minTier: 1, maxTier: 3 });
    const ft = pickApparelItem("shoes", seed, { minTier: 1, maxTier: 3 });
    const bg = pickApparelItem("bag", seed, { minTier: 1, maxTier: 3 });

    const appSig = `${hd?.id || "none"}_${sh?.id || ""}_${vs?.id || ""}_${pt?.id || ""}_${ft?.id || ""}_${bg?.id || ""}`;
    const sig = `npc4_${isFemale ? 1 : 0}_${skinIdx}_${hairIdx}_${hairColorIdx}_${expressionIdx}_${appSig}`;

    return {
      sig, isFemale, skinIdx, skinCol, hairIdx, hairColorIdx, hairCol, expressionIdx,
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
      headStyle: hd?.style || "none",
      headCol: hd ? parseHexColor(hd.color, 0x581c87) : null,
      headAcc: hd ? parseHexColor(hd.accent, 0xd8b4fe) : null,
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
      isZombie: false, zombieKind: "", isBloater: false, isSpitter: false, isZombieRunner: false,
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

    // 喪屍末日像素動漫外觀（保留男女剪影變化、殘破髮型與 5 種專屬末日臉孔）
    if (isZombie) {
      const zSeed = mob.id || `${kindKey}_${mob.tier || 1}`;
      const zGen = generateAppearanceFromSeed(zSeed);
      const isBrute = Boolean(st.isZombieBrute);
      const isBloater = Boolean(st.isBloater || mob.isBloater);
      const isFemale = !isBrute && !isBloater && (Number(mob.appearance?.gender ?? zGen.gender) === 1);
      const zHairIdx = isBrute ? 0 : (mob.appearance?.hair ?? zGen.hair);
      const zHairPalette = [0x1c2026, 0x2b2420, 0x3a3d35, 0x474f4c, 0x3d2226];
      const zHairCol = zHairPalette[hashSeed(`${zSeed}_zh`) % zHairPalette.length];
      const sig = `zmb2_${kindKey}_${mob.tier || 1}_${isFemale ? 1 : 0}_${zHairIdx}_${zHairCol}`;
      return {
        sig, isFemale,
        skinIdx: 0, skinCol: st.skin || 0x6b8e5e,
        hairIdx: zHairIdx, hairColorIdx: 0, hairCol: zHairCol, expressionIdx: 0,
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
        isZombie: true, zombieKind: kindKey,
        isBloater,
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
        sig, isFemale: false, skinIdx: 2, skinCol: 0xd4946a, hairIdx: 0, hairColorIdx: 0, hairCol: 0x1e293b, expressionIdx: 0,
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
        isZombie: false, zombieKind: "", isBloater: false, isSpitter: false, isZombieRunner: false,
      };
    }

    const seed = mob.id || `${kindKey}_${mob.tier || 1}`;
    const mobTier = Math.max(1, Math.min(7, Number(mob.tier || (isBoss ? 6 : 2))));
    const gearMinT = isBoss || st.isJuggernaut ? 4 : (mobTier >= 6 ? 4 : (mobTier >= 4 ? 3 : 1));
    const gearMaxT = isBoss || mobTier >= 6 ? 5 : (mobTier >= 4 ? 4 : (mobTier >= 3 ? 3 : 2));

    const genApp = generateAppearanceFromSeed(seed);
    const mergedApp = { ...genApp, ...(mob.appearance || {}) };
    const heavyMaleOnly = Boolean(st.isJuggernaut || st.isHeavyMg || st.isFlamer);
    const isFemale = !heavyMaleOnly && Number(mergedApp.gender || 0) === 1;
    const skinIdx = ((Math.floor(Number(mergedApp.skin ?? 1)) % SKIN_PALETTE.length) + SKIN_PALETTE.length) % SKIN_PALETTE.length;
    const hairLen = APPEARANCE_OPTIONS.hair.length;
    const hairIdx = ((Math.floor(Number(mergedApp.hair ?? 0)) % hairLen) + hairLen) % hairLen;
    const hairColorIdx = ((Math.floor(Number(mergedApp.hairColor ?? 0)) % HAIR_PALETTE.length) + HAIR_PALETTE.length) % HAIR_PALETTE.length;
    const exprLen = APPEARANCE_OPTIONS.expression.length;
    const expressionIdx = ((Math.floor(Number(mergedApp.expression ?? 1)) % exprLen) + exprLen) % exprLen;
    const skinCol = SKIN_PALETTE[skinIdx] ?? 0xdda37b;
    const hairCol = HAIR_PALETTE[hairColorIdx] ?? 0x1a1f2c;

    let headPref = null;
    let shirtPref = null;
    let vestPref = null;
    if (kindKey === "sniper") {
      headPref = ["boonie", "cap", "beret", "fast"];
      shirtPref = ["frog", "combat", "tactical"];
      vestPref = ["rig", "plate", "jpc"];
    } else if (isBoss || st.isJuggernaut) {
      headPref = mobTier >= 6 ? ["exo", "altyn"] : ["altyn", "fast"];
      vestPref = mobTier >= 6 ? ["exo", "jugg"] : ["jugg", "heavy"];
    } else if (st.isHeavyMg || st.isFlamer || hasShield) {
      headPref = ["altyn", "fast", "helmet"];
      vestPref = ["heavy", "jugg", "plate"];
    } else if (kindKey === "commando" || st.isStealth || st.isJammer) {
      headPref = ["fast", "beret", "cap"];
      shirtPref = ["tactical", "frog", "combat"];
      vestPref = ["jpc", "plate", "exo"];
    } else if (mobTier <= 2) {
      headPref = ["cap", "beanie", "boonie", "beret"];
      vestPref = ["rig", "coat", "plate"];
    }

    const allowBareMob = !isBoss && !st.isJuggernaut && !st.isHeavyMg && !st.isFlamer && !hasShield && (hashSeed(`${seed}_bm`) % 3 === 0);
    const hd = allowBareMob ? null : pickApparelItem("head", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: headPref });
    const sh = st.isMedic ? null : pickApparelItem("shirt", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: shirtPref });
    const vs = st.isMedic ? null : pickApparelItem("vest", seed, { minTier: gearMinT, maxTier: gearMaxT, preferStyles: vestPref });
    const pt = pickApparelItem("pants", seed, { minTier: gearMinT, maxTier: gearMaxT });
    const ft = pickApparelItem("shoes", seed, { minTier: gearMinT, maxTier: gearMaxT });
    const bg = (st.isBomber || st.isFlamer || st.isJammer)
      ? null
      : pickApparelItem("bag", seed, { minTier: gearMinT, maxTier: gearMaxT });

    const helmetTier = allowBareMob ? 0 : (mob.helmetTier || (isBoss ? 3 : (hasArmor ? Math.max(1, st.helmet) : st.helmet)));
    const appSig = `${hd?.id || "none"}_${sh?.id || ""}_${vs?.id || ""}_${pt?.id || ""}_${ft?.id || ""}_${bg?.id || ""}`;
    const sig = `mob4_${kindKey}_${mobTier}_${isFemale ? 1 : 0}_${skinIdx}_${hairIdx}_${hairColorIdx}_${expressionIdx}_${hasArmor ? 1 : 0}_${helmetTier}_${isQuest ? 1 : 0}_${isBoss ? 1 : 0}_${appSig}`;

    return {
      sig, isFemale,
      skinIdx, skinCol, hairIdx, hairColorIdx, hairCol, expressionIdx,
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
      headStyle: allowBareMob ? "none" : (hd?.style || null),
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
      isZombie: false, zombieKind: "", isBloater: false, isSpitter: false, isZombieRunner: false,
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
  if (rig.shieldMesh) rig.shieldMesh.visible = hasShield;
  if (rig.stunGroup) rig.stunGroup.visible = isStunned;
  if (rig.chargeAura) rig.chargeAura.visible = isCharging || Boolean(rig.isJammer && !isStunned);
  if (rig.healCross) rig.healCross.visible = isHealing;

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

  if (isStunned && rig.stunGroup) rig.stunGroup.rotation.y = tSec * 4.5;
  if (rig.chargeAura && rig.chargeAura.visible) {
    const pulse = 1 + Math.sin(tSec * (rig.isJammer ? 6 : 14)) * 0.25;
    rig.chargeAura.scale.set((rig.isJammer ? 1.25 : 0.95) * pulse, 0.06, (rig.isJammer ? 1.25 : 0.95) * pulse);
  }
  if (isHealing && rig.healCross) {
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

  const isCrouch = Boolean(raw.isCrouching || moveState === "crouch" || moveState === "crouch_walk");
  const rawJumpOff = Math.max(0, Number(raw.jumpOffsetM || 0));
  const isJump = Boolean(raw.isJumping || moveState === "jump" || rawJumpOff > 0.08);
  const targetCrouch = isCrouch && !isJump ? 1 : 0;
  rig._crouchBlend = Number.isFinite(rig._crouchBlend)
    ? rig._crouchBlend + (targetCrouch - rig._crouchBlend) * Math.min(1, 0.26)
    : targetCrouch;
  const targetJumpLift = isJump ? Math.max(0.42, Math.min(1.15, rawJumpOff || 0.72)) : 0;
  rig._jumpLift = Number.isFinite(rig._jumpLift)
    ? rig._jumpLift + (targetJumpLift - rig._jumpLift) * Math.min(1, 0.34)
    : targetJumpLift;

  const cb = rig._crouchBlend;
  const jLift = rig._jumpLift;
  const isCrouchWalk = moveState === "crouch_walk" || (isCrouch && (moveState === "walk" || moveState === "run"));

  let legAmp = 0;
  let kneeAmp = 0;
  let speed = 2.2;
  let leanX = 0;
  let bobY = Math.sin(tSec * 2.4) * 0.012;

  if (isJump) {
    legAmp = 0;
    kneeAmp = 0;
    speed = 3.0;
    leanX = -0.14;
    bobY = 0;
  } else if (isCrouchWalk) {
    legAmp = 0.26;
    kneeAmp = 0.36;
    speed = 4.6;
    leanX = -0.06;
    bobY = Math.abs(Math.sin(tSec * speed)) * 0.022;
  } else if (moveState === "run") {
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

  const crouchLean = -0.24 * cb;
  rig.bodyPivot.position.y = jLift > 0.03 ? jLift : (bobY - 0.36 * cb);

  if (jLift > 0.08) {
    // 跳躍騰空收腿動作：前腿屈膝上提、後腿微屈蓄力
    const airFactor = Math.min(1, jLift / 0.45);
    rig.leftLeg.rotation.set(0.78 * airFactor, 0, -0.06);
    rig.leftShin.rotation.set(-1.28 * airFactor, 0, 0);
    rig.rightLeg.rotation.set(-0.32 * airFactor, 0, 0.06);
    rig.rightShin.rotation.set(-0.84 * airFactor, 0, 0);
  } else if (cb > 0.04) {
    // 蹲姿／蹲走：雙膝深彎壓低重心，移動時以低姿碎步前進
    const walkStrL = isCrouchWalk ? lSwing * 0.85 : 0.14 * cb;
    const walkStrR = isCrouchWalk ? rSwing * 0.85 : -0.18 * cb;
    rig.leftLeg.rotation.set(0.86 * cb + walkStrL, 0, -0.07 * cb);
    rig.leftShin.rotation.set(-(1.38 * cb + lKnee * 0.4), 0, 0);
    rig.rightLeg.rotation.set(0.76 * cb + walkStrR, 0, 0.07 * cb);
    rig.rightShin.rotation.set(-(1.32 * cb + rKnee * 0.4), 0, 0);
  } else if (moveState === "idle" && isArmed) {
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

  const rawLean = Number(item?.raw?.leanBlend ?? item?.raw?.lean ?? 0);
  const clampedLean = Math.max(-1, Math.min(1, Number.isFinite(rawLean) ? rawLean : 0));
  rig.curLean = Number.isFinite(rig.curLean)
    ? rig.curLean + (clampedLean - rig.curLean) * 0.22
    : clampedLean;
  const isWindowPeek = item?.raw?.stance === "peek";
  const peekRollZ = -rig.curLean * 0.30 + (isWindowPeek ? 0.14 : 0); // ~17° 左右側身或窗台探頭傾角
  rig.torso.position.x = rig.curLean * 0.22;

  const totalLeanX = leanX + rocketLean + crouchLean + (isWindowPeek ? 0.18 : 0);
  rig.torso.rotation.set(totalLeanX, baseBladeY + Math.sin(phase) * (legAmp * 0.14), peekRollZ);
  rig.head.rotation.set(-totalLeanX * 0.72, item.category === "npc" ? Math.sin(tSec * 1.1) * 0.22 : -baseBladeY, -peekRollZ * 0.35);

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
    const sway = Math.sin(phase) * (moveState === "run" ? 0.10 : (moveState === "walk" || isCrouchWalk ? 0.045 : 0.012));
    applyWeaponPoseCore(rig, { aiming: false, hasShield, sway, kick: 0, applyStance: false });
  }
}

const RIG_IDLE_TTL_MS = 8500;
const MAX_WARM_RIGS = 48;
const MAX_NEW_RIGS_PER_FRAME = 3;
const entityProfileCache = new Map();

function getCachedEntityProfile(item) {
  if (item.category === "player") return buildProfileForEntity(item);
  const raw = item.raw || {};
  const cacheKey = item.category === "npc"
    ? `npc_${item.key}`
    : `${item.key}_${raw.kind || ""}_${raw.tier || 1}_${(raw.armor || raw.armorHp || 0) > 0 ? 1 : 0}_${raw.helmetTier || 0}_${raw.isBoss ? 1 : 0}_${raw.isRoadQuestMob ? 1 : 0}`;
  const hit = entityProfileCache.get(cacheKey);
  if (hit) return hit;
  const prof = buildProfileForEntity(item);
  if (entityProfileCache.size >= 140) {
    const oldest = entityProfileCache.keys().next().value;
    if (oldest) entityProfileCache.delete(oldest);
  }
  entityProfileCache.set(cacheKey, prof);
  return prof;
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
    if (!t) continue;
    t._has3DRig = false;
    if (t.dead || t.isVehicle || t.wallBlocked) continue;
    const raw = t.raw;
    const category = t.isMob ? "mob" : (t.isTest ? "test" : "player");
    const id = raw.uid || raw.id || `${category}_${items.length}`;
    const floorDiff = state.platform === "pc"
      ? (raw.pcInsideBuilding ? Math.max(0, Number(raw.floor || 1) - 1) : 0)
      : (isIndoorMode ? ((raw.floor || state.floor || 1) - (state.floor || 1)) : 0);
    let elevDiffM = 0;
    if (!isIndoorMode && state?.platform !== "pc") {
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
      targetRef: t,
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
    n._has3DRig = false;
    items.push({
      key: `npc_${n.raw.id || items.length}`,
      category: "npc",
      raw: n.raw,
      targetRef: n,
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

  const maxNewPerFrame = state?.platform === "pc" ? 10 : MAX_NEW_RIGS_PER_FRAME;
  const pcGroundLiftM = (state?.platform === "pc" && !isIndoorMode) ? 0.14 : 0;

  // 有未建構新骨架時依距離由近到遠分幀建構（桌機提高至 10 隻/幀，確保敵群與玩家即時現身）
  let hasUnbuilt = false;
  for (let i = 0; i < items.length; i++) {
    if (!characterPool.has(items[i].key)) { hasUnbuilt = true; break; }
  }
  if (hasUnbuilt && items.length > maxNewPerFrame) {
    items.sort((a, b) => (a.dist || 999) - (b.dist || 999));
  }

  let createdThisFrame = 0;
  for (const item of items) {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
    activeKeys.add(item.key);
    let rig = characterPool.get(item.key);
    try {
      const profile = getCachedEntityProfile(item);
      if (!rig || rig.sig !== profile.sig) {
        if (!rig && createdThisFrame >= maxNewPerFrame) continue;
        if (rig) {
          if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
          disposeRigClonedMaterials(rig);
        }
        rig = createCharacterRig(profile);
        rig.hiddenAt = 0;
        worldRoot.add(rig.root);
        characterPool.set(item.key, rig);
        createdThisFrame += 1;
      }

      const wasHidden = !rig.root.visible;
      rig.root.visible = true;
      rig.hiddenAt = 0;

      const wp = (item.aiSnapped && item.aiWorldPos)
        ? item.aiWorldPos
        : geoToWorldPos(state.lat, state.lng, item.lat, item.lng, item.floorDiff, item.elevDiffM);

      // 近距離防貼鏡頭穿模保護（水平距 < 0.85m 時微推至安全近距，防止整屏過繪拖垮手機 GPU）
      let wx = wp.x;
      let wz = wp.z;
      if (!item.aiSnapped) {
        const horizD = Math.hypot(wx, wz);
        if (horizD > 0.001 && horizD < 0.85) {
          const push = 0.85 / horizD;
          wx *= push;
          wz *= push;
        }
      }

      _targetPos.set(wx, wp.y + (item.floorDiff === 0 ? pcGroundLiftM : 0), wz);
      // PvE 生物／NPC／標靶本身已以 60FPS 連續移動，直接對齊真實世界座標，杜絕相機相對 lerp 造成的轉向／移動飄移
      if (item.category !== "player" || !rig.curPos || wasHidden || rig.curPos.distanceTo(_targetPos) > 6) {
        if (!rig.curPos) rig.curPos = _targetPos.clone();
        else rig.curPos.copy(_targetPos);
      } else {
        const posAlpha = Math.min(1, safeDt * 14);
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
      if (item.targetRef) item.targetRef._has3DRig = true;
    } catch (_) {
      if (item.targetRef) item.targetRef._has3DRig = false;
    }
  }

  // 離開視野時僅隱藏並保留於熱池 8.5 秒（快速轉身回看零重建、零 GC 停頓）
  for (const [key, rig] of characterPool.entries()) {
    if (!activeKeys.has(key)) {
      rig.root.visible = false;
      if (!rig.hiddenAt) rig.hiddenAt = now;
      if ((now - rig.hiddenAt) > RIG_IDLE_TTL_MS || characterPool.size > MAX_WARM_RIGS) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
        disposeRigClonedMaterials(rig);
        characterPool.delete(key);
      }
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
  entityProfileCache.clear();
}
