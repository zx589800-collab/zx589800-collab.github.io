// ==========================================================
// GLOBAL AR HUNT v10.0 - 第一人稱真 3D 體素槍械與關節雙手 (weapons_3d.js)
// 1. 全槍種立體體素建模（魚骨導軌、散熱孔、拋殼窗、動態槍機／滑套、扳機護弓、夜光準星）
// 2. 新增彈鏈機槍 3D 上匣蓋掀開＋黃銅彈鏈鋪入＋拍蓋＋上膛四段式寫實換彈與分段音效
// 3. 新增六發輪轉榴彈槍（M32 MGL / RG-6）3D 六孔轉輪彈巢、副武 40mm 折管／側開榴彈手槍與泵動榴彈
// 4. 保留 3D 舉槍瞄準（ADS）過渡、配件紙娃娃、橫直屏透視適配與左手鏡像
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, createVoxelBox, renderScene3D, projectViewmodelPointToScreen,
} from "./scene3d.js?v=10.0";
import { playReloadStage } from "./audio.js?v=10.0";

const THROWABLE_IDS = new Set(["frag", "smoke", "flash"]);
const SIDEARM_GL_IDS = new Set(["P13", "P14"]);
const REVOLVER_GL_IDS = new Set(["R06", "R07"]);
const BREAK_GL_IDS = new Set(["P13", "P14", "R01", "R03"]);
const PUMP_GL_IDS = new Set(["R10"]);
const BELT_LMG_IDS = new Set(["L02", "L03", "L05", "L06", "L07", "L08", "L09", "L10", "L11"]);
const MAG_SHOTGUN_IDS = new Set(["SG05", "SG06", "SG07", "SG08", "SG11"]);

const TACTICAL_PALETTES = [
  { body: [0x64748b, 0x334155], furn: [0x4d7c0f, 0x365314], acc: 0x2ef2b8 },
  { body: [0x52525b, 0x27272a], furn: [0x334155, 0x1e293b], acc: 0x38bdf8 },
  { body: [0x78716c, 0x44403c], furn: [0xd97706, 0x92400e], acc: 0xfde047 },
  { body: [0x94a3b8, 0x475569], furn: [0x334155, 0x1e293b], acc: 0x60a5fa },
  { body: [0x475569, 0x1e293b], furn: [0x92400e, 0x5c2808], acc: 0xfb923c },
  { body: [0xcbd5e1, 0x64748b], furn: [0xe2e8f0, 0x94a3b8], acc: 0x38bdf8 },
  { body: [0x57534e, 0x292524], furn: [0xa16207, 0x713f12], acc: 0xfacc15 },
  { body: [0x334155, 0x0f172a], furn: [0x1d4ed8, 0x1e3a8a], acc: 0x93c5fd },
  { body: [0x4b5563, 0x1f2937], furn: [0xb91c1c, 0x7f1d1d], acc: 0xf87171 },
  { body: [0x6b7280, 0x374151], furn: [0x0f766e, 0x115e59], acc: 0x2dd4bf },
];

const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vUpZ = new THREE.Vector3(0, 0, 1);
const _vWorld = new THREE.Vector3();

const rigCache = new Map();
const MAX_RIG_CACHE = 8;
let activeCacheKey = "";
let activeRig = null;

// ADS 舉槍過渡進度（0 = 腰射, 1 = 完全抵肩開鏡）
let adsBlend = 0;

// 換彈階段音效追蹤（避免重複觸發）
const reloadAudioState = { key: "", s1: false, s2: false, s3: false, s4: false };

// 泵動霰彈槍／輪轉榴彈裝滿最後一發後的收尾上膛／閉鎖計時
let wasPumpReloading = false;
let postPumpRackUntil = 0;

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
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

function getWeaponStyle(rawWeaponId, modelId) {
  const h = hashWeaponId(rawWeaponId || modelId);
  const pal = TACTICAL_PALETTES[h % TACTICAL_PALETTES.length];
  return {
    pal,
    arch: (h >>> 3) % 4,
    barrelDelta: (((h >>> 6) % 9) - 4) * 0.012,
  };
}

function resolveReloadType(modelId, rawWeaponId, explicitType = "") {
  if (explicitType) return explicitType;
  const up = String(rawWeaponId || "").toUpperCase();
  const dbW = typeof window !== "undefined" ? window.WeaponDB?.getWeapon?.(up) : null;
  if (dbW?.reloadType) return dbW.reloadType;
  if (BELT_LMG_IDS.has(up)) return "belt_lmg";
  if (REVOLVER_GL_IDS.has(up)) return "revolver_gl";
  if (BREAK_GL_IDS.has(up)) return "break_gl";
  if (PUMP_GL_IDS.has(up)) return "pump_gl";
  if (modelId === "shotgun" && !MAG_SHOTGUN_IDS.has(up)) return "pump";
  return "mag";
}

function isPumpShotgunId(modelId, rawWeaponId, reloadType = "") {
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  if (rt === "pump" || rt === "pump_gl") return true;
  if (modelId !== "shotgun") return false;
  const up = String(rawWeaponId || "").toUpperCase();
  return !MAG_SHOTGUN_IDS.has(up);
}

function makeModSignature(equippedMods) {
  if (!equippedMods || typeof equippedMods !== "object") return "none";
  const keys = Object.keys(equippedMods).filter((k) => equippedMods[k]).sort();
  return keys.length ? keys.map((k) => `${k}:${equippedMods[k]}`).join("|") : "none";
}

// ── 細節幾何小工具（單位：公尺，槍口朝 -Z、上方 +Y、右側 +X） ──
function addBox(parent, w, h, d, color, pos, opts = null, rot = null) {
  const m = createVoxelBox(w, h, d, color, pos, rot, opts);
  parent.add(m);
  return m;
}

function addRail(parent, zFront, zBack, yBase, width = 0.024) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addBox(parent, width, 0.008, len, 0x334155, [0, yBase + 0.004, zMid], { metalness: 0.5, roughness: 0.4 });
  const step = 0.024;
  for (let z = zFront + 0.012; z <= zBack - 0.012; z += step) {
    addBox(parent, width * 0.88, 0.007, 0.012, 0x64748b, [0, yBase + 0.011, z], { metalness: 0.55, roughness: 0.35 });
  }
}

function addHandguardVents(parent, zFront, zBack, yCenter, xHalf) {
  for (let z = zFront + 0.025; z <= zBack - 0.025; z += 0.036) {
    addBox(parent, xHalf * 2 + 0.004, 0.013, 0.018, 0x090d16, [0, yCenter, z], { roughness: 0.9, metalness: 0.1 });
  }
}

function addTriggerGuard(parent, zPos, yTop) {
  addBox(parent, 0.014, 0.007, 0.056, 0x1e293b, [0, yTop - 0.028, zPos], { metalness: 0.45 });
  addBox(parent, 0.014, 0.030, 0.008, 0x1e293b, [0, yTop - 0.014, zPos - 0.026], { metalness: 0.45 });
  addBox(parent, 0.006, 0.020, 0.007, 0x94a3b8, [0, yTop - 0.012, zPos - 0.004], { metalness: 0.7 }, [0.22, 0, 0]);
}

function addMuzzleBrake(parent, zTip, yCenter, r = 0.016) {
  addBox(parent, r * 2, r * 2, 0.044, 0x334155, [0, yCenter, zTip - 0.018], { metalness: 0.65, roughness: 0.35 });
  addBox(parent, r * 2 + 0.004, r * 1.15, 0.009, 0x090d16, [0, yCenter, zTip - 0.012]);
  addBox(parent, r * 2 + 0.004, r * 1.15, 0.009, 0x090d16, [0, yCenter, zTip - 0.028]);
}

function addGlowSight(parent, x, y, z, color) {
  addBox(parent, 0.007, 0.007, 0.007, color, [x, y, z], { emissive: color, emissiveIntensity: 1.4, roughness: 0.2 });
}

// ── 3D 右手與關節式左手組裝 ──
function buildRightHand(parent, gripX, gripY, gripZ) {
  const g = new THREE.Group();
  g.position.set(gripX, gripY, gripZ);
  addBox(g, 0.068, 0.064, 0.072, 0x475569, [0.004, -0.005, 0.012], { roughness: 0.72, metalness: 0.1 });
  addBox(g, 0.072, 0.020, 0.036, 0x64748b, [0.004, 0.022, -0.006], { roughness: 0.55, metalness: 0.25 });
  addBox(g, 0.016, 0.018, 0.046, 0x64748b, [0.028, 0.018, -0.036], { roughness: 0.68 });
  addBox(g, 0.074, 0.068, 0.046, 0x334155, [0.014, -0.020, 0.066], { roughness: 0.8 }, [0.22, -0.14, 0]);
  addBox(g, 0.088, 0.084, 0.22, 0x1e293b, [0.046, -0.075, 0.185], { roughness: 0.88 }, [0.34, -0.22, 0]);
  parent.add(g);
  return g;
}

function buildArticulatedLeftHand(parent) {
  const handGroup = new THREE.Group();
  addBox(handGroup, 0.068, 0.056, 0.076, 0x475569, [0, 0, 0], { roughness: 0.72, metalness: 0.1 });
  addBox(handGroup, 0.022, 0.022, 0.052, 0x64748b, [-0.028, 0.012, -0.004], { roughness: 0.5, metalness: 0.3 });
  addBox(handGroup, 0.024, 0.022, 0.042, 0x64748b, [-0.022, 0.032, -0.010], { roughness: 0.68 });
  addBox(handGroup, 0.070, 0.060, 0.040, 0x334155, [-0.010, -0.012, 0.050], { roughness: 0.8 });
  addBox(handGroup, 0.012, 0.022, 0.024, 0x0f172a, [-0.042, 0.002, 0.050], { metalness: 0.6 });
  addBox(handGroup, 0.006, 0.014, 0.016, 0x2ef2b8, [-0.046, 0.002, 0.050], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });

  const shellHolder = new THREE.Group();
  shellHolder.visible = false;
  handGroup.add(shellHolder);

  const armGroup = new THREE.Group();
  const sleeve = createVoxelBox(0.082, 0.078, 1, 0x1e293b, [0, 0, 0], null, { roughness: 0.88, metalness: 0.05 });
  armGroup.add(sleeve);

  parent.add(armGroup);
  parent.add(handGroup);
  return { handGroup, armGroup, sleeve, shellHolder };
}

function updateLeftForearm(armData, handPos, shoulderPos) {
  _vTmp1.copy(shoulderPos).sub(handPos);
  const len = Math.max(0.08, _vTmp1.length());
  _vTmp2.copy(handPos).add(shoulderPos).multiplyScalar(0.5);
  armData.armGroup.position.copy(_vTmp2);
  _vTmp1.normalize();
  armData.armGroup.quaternion.setFromUnitVectors(_vUpZ, _vTmp1);
  armData.sleeve.scale.set(1, 1, len);
}

// ── 3D 槍口火光（十字體素光束） ──
function buildMuzzleFlash3D() {
  const g = new THREE.Group();
  const matOut = getVoxelMaterial(0xfb923c, { emissive: 0xf97316, emissiveIntensity: 2.2, opacity: 0.88, transparent: true });
  const matIn = getVoxelMaterial(0xfef08a, { emissive: 0xfef08a, emissiveIntensity: 2.8, opacity: 0.96, transparent: true });
  g.add(createVoxelBox(0.14, 0.032, 0.032, matOut));
  g.add(createVoxelBox(0.032, 0.14, 0.032, matOut));
  g.add(createVoxelBox(0.032, 0.032, 0.16, matOut, [0, 0, -0.05]));
  g.add(createVoxelBox(0.055, 0.055, 0.055, matIn));
  g.visible = false;
  return g;
}

// ── 3D 配件紙娃娃組裝（彈鏈機槍瞄具改掛於上匣蓋，掀蓋時一起翻起） ──
function addAttachments3D(gunGroup, magGroup, modelId, mods, zTip, topY, opticHost = null) {
  if (!mods || typeof mods !== "object") return;
  if (modelId === "rocket" || modelId === "gl" || THROWABLE_IDS.has(modelId)) return;
  const isPistol = modelId === "pistol";
  const isShotgun = modelId === "shotgun";
  const isLmg = modelId === "lmg";
  const scopeParent = opticHost || gunGroup;
  const scopeBaseY = opticHost ? 0.016 : topY;

  let effTip = zTip;
  if (mods.barrel && !isPistol) {
    addBox(gunGroup, 0.026, 0.026, 0.09, 0x334155, [0, 0.018, zTip - 0.035], { metalness: 0.65, roughness: 0.35 });
    effTip -= 0.06;
  }
  if (mods.muzzle) {
    const mStr = String(mods.muzzle).toLowerCase();
    const isSup = mStr.includes("sup") || mStr.includes("sil") || mStr.includes("01") || mStr.includes("02");
    if (isSup) {
      const sLen = isPistol ? 0.11 : 0.14;
      addBox(gunGroup, 0.032, 0.032, sLen, 0x1e293b, [0, 0.018, effTip - sLen * 0.5], { metalness: 0.55, roughness: 0.45 });
      addBox(gunGroup, 0.036, 0.036, 0.018, 0x475569, [0, 0.018, effTip - 0.018], { metalness: 0.65 });
      effTip -= sLen;
    } else {
      addMuzzleBrake(gunGroup, effTip, 0.018, 0.020);
      effTip -= 0.04;
    }
  }
  if (mods.optic) {
    const oStr = String(mods.optic).toLowerCase();
    const isHigh = oStr.includes("8") || oStr.includes("6") || oStr.includes("sniper") || oStr.includes("04");
    const isMid = oStr.includes("4") || oStr.includes("2") || oStr.includes("acog") || oStr.includes("03");
    const zShift = opticHost ? 0.13 : 0;
    if (isHigh && !isPistol && !isShotgun && !isLmg) {
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.02 + zShift], { metalness: 0.6 });
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.14 + zShift], { metalness: 0.6 });
      addBox(scopeParent, 0.042, 0.042, 0.24, 0x334155, [0, scopeBaseY + 0.042, -0.09 + zShift], { metalness: 0.55, roughness: 0.35 });
      addBox(scopeParent, 0.054, 0.054, 0.072, 0x475569, [0, scopeBaseY + 0.042, -0.22 + zShift], { metalness: 0.6 });
      addBox(scopeParent, 0.022, 0.016, 0.022, 0x64748b, [0, scopeBaseY + 0.068, -0.08 + zShift], { metalness: 0.7 });
      addBox(scopeParent, 0.032, 0.032, 0.008, 0x38bdf8, [0, scopeBaseY + 0.042, 0.032 + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    } else if (isMid && !isPistol && !isShotgun) {
      addBox(scopeParent, 0.026, 0.016, 0.085, 0x1e293b, [0, scopeBaseY + 0.014, -0.07 + zShift], { metalness: 0.6 });
      addBox(scopeParent, 0.044, 0.044, 0.15, 0x475569, [0, scopeBaseY + 0.040, -0.08 + zShift], { metalness: 0.55, roughness: 0.35 });
      addBox(scopeParent, 0.032, 0.032, 0.008, 0x38bdf8, [0, scopeBaseY + 0.040, -0.002 + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.15 });
    } else {
      const zOpt = (isPistol ? 0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.036, 0.014, 0.066, 0x1e293b, [0, scopeBaseY + 0.012, zOpt], { metalness: 0.6 });
      addBox(scopeParent, 0.008, 0.030, 0.054, 0x334155, [-0.017, scopeBaseY + 0.032, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.008, 0.030, 0.054, 0x334155, [0.017, scopeBaseY + 0.032, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.042, 0.008, 0.054, 0x475569, [0, scopeBaseY + 0.046, zOpt], { metalness: 0.55 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.030, zOpt, 0xef4444);
    }
  }
  if (mods.grip && !isPistol) {
    addBox(gunGroup, 0.026, 0.072, 0.028, 0x1e293b, [0, -0.062, -0.25], { roughness: 0.8 });
    addBox(gunGroup, 0.032, 0.012, 0.032, 0x334155, [0, -0.096, -0.25], { roughness: 0.7 });
  }
  if (mods.stock && !isPistol) {
    addBox(gunGroup, 0.044, 0.088, 0.14, 0x334155, [0, -0.005, 0.22], { roughness: 0.7 });
    addBox(gunGroup, 0.048, 0.098, 0.022, 0x0f172a, [0, -0.008, 0.295], { roughness: 0.9 });
  }
  if (mods.laser) {
    const zLas = isPistol ? -0.14 : -0.28;
    const yLas = isPistol ? -0.018 : 0.014;
    addBox(gunGroup, 0.024, 0.024, 0.078, 0x1e293b, [0.040, yLas, zLas], { metalness: 0.55 });
    addGlowSight(gunGroup, 0.040, yLas, zLas - 0.040, 0x22c55e);
  }
  if (mods.mag && magGroup && !isShotgun && !isLmg) {
    const mStr = String(mods.mag).toLowerCase();
    if (!isPistol && (mStr.includes("drum") || mStr.includes("03") || mStr.includes("04"))) {
      addBox(magGroup, 0.11, 0.092, 0.074, 0x1e293b, [0, -0.036, 0], { metalness: 0.45, roughness: 0.55 });
    } else {
      addBox(magGroup, 0.030, 0.048, 0.048, 0x1e293b, [0, -0.088, 0], { metalness: 0.4 });
    }
  }
  return effTip;
}

// ── 建立單一把 3D 武器與關節手部 Rig ──
function createWeaponRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const root = new THREE.Group();
  const gunGroup = new THREE.Group();
  root.add(gunGroup);

  const st = getWeaponStyle(rawWeaponId, modelId);
  const [bMain, bDark] = st.pal.body;
  const [fMain, fDark] = st.pal.furn;
  const acc = st.pal.acc;
  const dL = st.barrelDelta;
  const up = String(rawWeaponId || "").toUpperCase();
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  const arch = st.arch;

  const magGroup = new THREE.Group();
  const pumpGroup = new THREE.Group();
  const boltGroup = new THREE.Group();
  let topCoverPivot = null;
  let beltGroup = null;
  let glCylinderPivot = null;
  let glCylinderGroup = null;
  let glBarrelPivot = null;

  const muzzleAnchor = new THREE.Object3D();
  const ejectAnchor = new THREE.Object3D();
  const flashMesh = buildMuzzleFlash3D();

  let topY = 0.056;
  let zTip = -0.46;
  let hasMag = true;
  let topMag = false;
  let restHand = new THREE.Vector3(-0.024, -0.042, -0.25);
  let magAnchor = new THREE.Vector3(0, -0.08, -0.14);
  let boltAnchor = new THREE.Vector3(-0.032, 0.032, -0.06);
  let gripPos = [0, -0.072, 0.03];

  if (THROWABLE_IDS.has(modelId)) {
    hasMag = false;
    zTip = -0.18;
    gripPos = [0, -0.06, 0.04];
    if (modelId === "frag") {
      addBox(gunGroup, 0.082, 0.105, 0.082, 0x4d7c0f, [0, 0.02, -0.06], { roughness: 0.65 });
      addBox(gunGroup, 0.086, 0.018, 0.086, 0xfacc15, [0, 0.05, -0.06], { roughness: 0.4 });
      addBox(gunGroup, 0.038, 0.034, 0.038, 0x64748b, [0, 0.085, -0.06], { metalness: 0.7 });
      addBox(gunGroup, 0.018, 0.082, 0.020, 0x94a3b8, [0.048, 0.04, -0.06], { metalness: 0.75 });
      addBox(gunGroup, 0.032, 0.032, 0.008, 0xe2e8f0, [-0.038, 0.086, -0.06], { metalness: 0.85 });
    } else if (modelId === "smoke") {
      addBox(gunGroup, 0.068, 0.145, 0.068, 0x64748b, [0, 0.02, -0.06], { metalness: 0.45 });
      addBox(gunGroup, 0.072, 0.028, 0.072, 0xf8fafc, [0, 0.04, -0.06], { roughness: 0.5 });
      addBox(gunGroup, 0.072, 0.014, 0.072, 0x38bdf8, [0, 0.066, -0.06], { emissive: 0x0284c7, emissiveIntensity: 0.4 });
      addBox(gunGroup, 0.034, 0.030, 0.034, 0x94a3b8, [0, 0.105, -0.06], { metalness: 0.7 });
      addBox(gunGroup, 0.016, 0.078, 0.018, 0xcbd5e1, [0.040, 0.058, -0.06], { metalness: 0.75 });
    } else {
      addBox(gunGroup, 0.064, 0.135, 0.064, 0xcbd5e1, [0, 0.02, -0.06], { metalness: 0.55 });
      addBox(gunGroup, 0.068, 0.022, 0.068, 0xfde047, [0, 0.058, -0.06], { emissive: 0xca8a04, emissiveIntensity: 0.5 });
      addBox(gunGroup, 0.068, 0.018, 0.068, 0x38bdf8, [0, -0.015, -0.06], { metalness: 0.4 });
      addBox(gunGroup, 0.034, 0.030, 0.034, 0x475569, [0, 0.100, -0.06], { metalness: 0.7 });
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    muzzleAnchor.position.set(0, 0.03, zTip);
    ejectAnchor.position.set(0.05, 0.04, -0.04);
  } else if (modelId === "pistol") {
    const isRevolver = up === "P12" || up === "P16" || arch === 1;
    const isDeagle = up === "P10" || arch === 2;
    const isAuto = up === "P07" || up === "P17" || arch === 3;
    topY = isDeagle ? 0.058 : 0.048;
    zTip = isDeagle ? -0.30 : (isRevolver ? -0.31 : -0.25 + dL * 0.5);
    gripPos = [0, -0.062, 0.02];
    restHand.set(-0.046, -0.058, -0.01);
    magAnchor.set(0, -0.065, 0.02);
    boltAnchor.set(-0.026, 0.036, -0.04);
    hasMag = !isRevolver;

    addBox(gunGroup, 0.034, 0.105, 0.056, isRevolver ? 0x78350f : fDark, [0, -0.052, 0.02], { roughness: 0.8 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.042, -0.008);
    addBox(gunGroup, 0.038, 0.026, Math.abs(zTip) + 0.03, bDark, [0, 0.004, zTip * 0.5 + 0.015], { metalness: 0.55 });

    if (isRevolver) {
      addBox(gunGroup, 0.062, 0.058, 0.072, 0x94a3b8, [0, 0.026, -0.075], { metalness: 0.75, roughness: 0.25 });
      addBox(gunGroup, 0.026, 0.030, Math.abs(zTip) - 0.10, bMain, [0, 0.032, (zTip - 0.11) * 0.5], { metalness: 0.7, roughness: 0.3 });
      addGlowSight(gunGroup, 0, 0.052, zTip + 0.018, acc);
    } else {
      const slideLen = Math.abs(zTip) + 0.04;
      const slideCol = isDeagle ? 0xdbeafe : bMain;
      addBox(boltGroup, isDeagle ? 0.048 : 0.040, isDeagle ? 0.042 : 0.034, slideLen, slideCol, [0, 0.032, zTip * 0.5 + 0.02], { metalness: 0.7, roughness: 0.28 });
      addBox(boltGroup, 0.010, 0.020, 0.044, 0x0f172a, [0.018, 0.038, -0.065]);
      addBox(boltGroup, 0.022, 0.022, 0.052, 0xcbd5e1, [0.004, 0.032, -0.068], { metalness: 0.85, roughness: 0.2 });
      addGlowSight(boltGroup, -0.010, topY + 0.006, 0.032, acc);
      addGlowSight(boltGroup, 0.010, topY + 0.006, 0.032, acc);
      addGlowSight(boltGroup, 0, topY + 0.006, zTip + 0.016, acc);
      gunGroup.add(boltGroup);
      addBox(gunGroup, 0.020, 0.020, 0.05, 0x475569, [0, 0.028, zTip - 0.008], { metalness: 0.75 });
      addBox(magGroup, 0.026, isAuto ? 0.125 : 0.096, 0.040, 0x334155, [0, -0.012, 0], { metalness: 0.55 }, [0.18, 0, 0]);
      addBox(magGroup, 0.032, 0.014, 0.048, 0x475569, [0, isAuto ? -0.072 : -0.056, 0.010], { metalness: 0.6 }, [0.18, 0, 0]);
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.032, 0.042, -0.065);
  } else if (modelId === "smg") {
    topY = arch === 1 ? 0.064 : 0.056;
    zTip = (arch === 1 ? -0.34 : -0.40) + dL;
    gripPos = [0, -0.072, 0.04];
    restHand.set(-0.024, -0.036, -0.22);
    boltAnchor.set(-0.036, 0.034, -0.14);

    addBox(gunGroup, 0.052, 0.076, 0.28, bMain, [0, 0.016, -0.06], { metalness: 0.5, roughness: 0.42 });
    addBox(gunGroup, 0.046, 0.060, 0.15, fMain, [0, 0.010, -0.25], { roughness: 0.68 });
    addHandguardVents(gunGroup, -0.31, -0.19, 0.014, 0.024);
    addRail(gunGroup, -0.30, 0.06, 0.054, 0.022);
    addBox(gunGroup, 0.022, 0.022, Math.abs(zTip) - 0.30, 0x334155, [0, 0.018, (zTip - 0.31) * 0.5], { metalness: 0.7 });
    addMuzzleBrake(gunGroup, zTip, 0.018, 0.015);
    addBox(gunGroup, 0.036, 0.066, 0.11, fDark, [0, 0.008, 0.14], { roughness: 0.78 });
    addBox(gunGroup, 0.034, 0.098, 0.050, 0x1e293b, [0, -0.062, 0.04], { roughness: 0.8 }, [0.16, 0, 0]);
    addTriggerGuard(gunGroup, -0.015, -0.020);
    addBox(boltGroup, 0.014, 0.022, 0.052, 0xcbd5e1, [0.023, 0.026, -0.075], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.024, 0.010, 0.014, 0x94a3b8, [-0.034, 0.034, -0.14], { metalness: 0.75 });
    gunGroup.add(boltGroup);
    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.024, 0.022, 0.018, 0x334155, [0, 0.072, 0.03]);
      addGlowSight(gunGroup, 0, 0.078, -0.29, acc);
    }

    if (arch === 1) {
      topMag = true;
      magAnchor.set(0, 0.064, -0.12);
      addBox(magGroup, 0.040, 0.022, 0.24, 0xfacc15, [0, 0, 0], { opacity: 0.82, transparent: true, roughness: 0.3 });
    } else {
      magAnchor.set(0, -0.088, -0.15);
      addBox(magGroup, 0.028, 0.145, 0.042, 0x1e293b, [0, -0.01, 0], { metalness: 0.45 }, [-0.10, 0, 0]);
      addBox(magGroup, 0.032, 0.016, 0.048, 0x475569, [0, -0.080, -0.008], { metalness: 0.55 });
    }
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.038, 0.028, -0.075);
  } else if (modelId === "shotgun") {
    const isMagSg = rt === "mag" || MAG_SHOTGUN_IDS.has(up);
    const isPump = !isMagSg;
    topY = 0.056;
    zTip = -0.54 + dL;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.038, -0.28);
    magAnchor.set(0, -0.078, -0.13);
    boltAnchor.set(0.034, 0.026, -0.08);
    hasMag = isMagSg;

    addBox(gunGroup, 0.056, 0.074, 0.26, bMain, [0, 0.014, -0.05], { metalness: 0.55, roughness: 0.4 });
    addBox(gunGroup, 0.042, 0.072, 0.16, fDark, [0, -0.010, 0.16], { roughness: 0.8 }, [-0.08, 0, 0]);
    addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.008, -0.022);

    addBox(gunGroup, 0.030, 0.030, 0.38, bDark, [0, 0.032, -0.36], { metalness: 0.7, roughness: 0.3 });
    addBox(gunGroup, 0.026, 0.026, 0.34, 0x334155, [0, 0.002, -0.34], { metalness: 0.65, roughness: 0.35 });
    addRail(gunGroup, -0.16, 0.06, 0.051, 0.024);
    for (let i = 0; i < 4; i++) {
      addBox(gunGroup, 0.014, 0.036, 0.014, 0xef4444, [-0.034, 0.012, -0.02 - i * 0.024], { roughness: 0.45 });
      addBox(gunGroup, 0.015, 0.012, 0.015, 0xfacc15, [-0.034, -0.006, -0.02 - i * 0.024], { metalness: 0.8 });
    }
    addBox(boltGroup, 0.014, 0.024, 0.068, 0xe2e8f0, [0.025, 0.024, -0.075], { metalness: 0.85, roughness: 0.2 });
    gunGroup.add(boltGroup);

    if (isPump) {
      addBox(pumpGroup, 0.052, 0.044, 0.15, fMain, [0, -0.004, -0.28], { roughness: 0.75 });
      for (let z = -0.34; z <= -0.22; z += 0.024) {
        addBox(pumpGroup, 0.056, 0.032, 0.008, 0x0f172a, [0, -0.004, z]);
      }
      gunGroup.add(pumpGroup);
    } else {
      addBox(gunGroup, 0.050, 0.054, 0.18, fMain, [0, 0.014, -0.26], { roughness: 0.7 });
      addBox(magGroup, 0.042, 0.14, 0.074, 0x1e293b, [0, -0.01, 0], { metalness: 0.4 });
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
    }

    if (!equippedMods?.optic) addGlowSight(gunGroup, 0, 0.056, zTip + 0.025, acc);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.026, -0.075);
  } else if (modelId === "lmg") {
    const isBeltLmg = rt === "belt_lmg";
    topY = 0.074;
    zTip = -0.56 + dL;
    gripPos = [0, -0.078, 0.05];
    restHand.set(-0.032, -0.046, -0.28);
    magAnchor.set(-0.012, -0.084, -0.14);
    boltAnchor.set(-0.044, 0.042, -0.08);

    // 機匣主體（彈鏈式留出上方進彈槽，由可掀式上匣蓋覆蓋）
    addBox(gunGroup, 0.072, isBeltLmg ? 0.078 : 0.094, 0.30, bMain, [0, isBeltLmg ? 0.012 : 0.020, -0.06], { metalness: 0.55, roughness: 0.42 });

    if (isBeltLmg) {
      // 進彈槽內部深色金屬床與進彈齒
      addBox(gunGroup, 0.058, 0.010, 0.18, 0x090d16, [0, 0.052, -0.08], { roughness: 0.85 });
      addBox(gunGroup, 0.064, 0.010, 0.036, 0x334155, [0, 0.054, -0.12], { metalness: 0.7 });

      // 動態黃銅子彈彈鏈（6 枚 7.62/5.56 黃銅彈殼＋銅尖彈頭＋金屬串聯環）
      beltGroup = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const bx = -0.040 + i * 0.015;
        addBox(beltGroup, 0.010, 0.010, 0.036, 0xfacc15, [bx, 0.058, -0.115], { metalness: 0.85, roughness: 0.22 });
        addBox(beltGroup, 0.008, 0.008, 0.014, 0xea580c, [bx, 0.058, -0.140], { metalness: 0.75, roughness: 0.28 });
        addBox(beltGroup, 0.013, 0.006, 0.012, 0x1e293b, [bx, 0.060, -0.110], { metalness: 0.65 });
      }
      gunGroup.add(beltGroup);

      // 可掀式上匣蓋樞軸（樞軸位於前端 z = -0.19, y = 0.054；rot.x < 0 時向正上方翻開）
      topCoverPivot = new THREE.Group();
      topCoverPivot.position.set(0, 0.054, -0.19);
      addBox(topCoverPivot, 0.070, 0.018, 0.26, bMain, [0, 0.009, 0.13], { metalness: 0.58, roughness: 0.38 });
      addBox(topCoverPivot, 0.076, 0.012, 0.022, 0x1e293b, [0, 0.006, 0.245], { metalness: 0.7 });
      addRail(topCoverPivot, 0.02, 0.23, 0.018, 0.028);
      if (!equippedMods?.optic) {
        addBox(topCoverPivot, 0.026, 0.018, 0.018, 0x334155, [0, 0.034, 0.21], { metalness: 0.6 });
      }
      gunGroup.add(topCoverPivot);
    } else {
      addRail(gunGroup, -0.19, 0.07, 0.067, 0.028);
    }

    addBox(gunGroup, 0.064, 0.072, 0.20, bDark, [0, 0.014, -0.29], { metalness: 0.5 });
    addHandguardVents(gunGroup, -0.38, -0.21, 0.020, 0.032);
    addBox(gunGroup, 0.030, 0.030, 0.18, 0x334155, [0, 0.024, -0.47], { metalness: 0.72 });
    addMuzzleBrake(gunGroup, zTip, 0.024, 0.020);
    addBox(gunGroup, 0.054, 0.088, 0.15, fDark, [0, 0.002, 0.16], { roughness: 0.78 });
    addBox(gunGroup, 0.038, 0.102, 0.054, 0x1e293b, [0, -0.068, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.012, -0.026);
    addBox(boltGroup, 0.016, 0.026, 0.064, 0xcbd5e1, [0.034, 0.036, -0.07], { metalness: 0.85 });
    addBox(boltGroup, 0.028, 0.012, 0.016, 0x94a3b8, [-0.044, 0.042, -0.08], { metalness: 0.75 });
    gunGroup.add(boltGroup);
    addBox(magGroup, 0.108, 0.112, 0.118, fMain, [0, -0.01, 0], { roughness: 0.72 });
    for (let i = -2; i <= 2; i++) {
      addBox(magGroup, 0.012, 0.036, 0.012, 0xfde047, [-0.042, 0.060, i * 0.020], { metalness: 0.85, roughness: 0.2 });
    }
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    if (!equippedMods?.optic) addGlowSight(gunGroup, 0, 0.086, -0.37, acc);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.048, 0.036, -0.07);
  } else if (modelId === "sniper") {
    topY = 0.054;
    zTip = -0.66 + dL;
    gripPos = [0, -0.074, 0.05];
    restHand.set(-0.024, -0.042, -0.26);
    magAnchor.set(0, -0.074, -0.11);
    boltAnchor.set(0.036, 0.028, -0.01);

    addBox(gunGroup, 0.052, 0.072, 0.28, fMain, [0, 0.014, -0.05], { roughness: 0.62 });
    addBox(gunGroup, 0.046, 0.056, 0.22, fDark, [0, 0.012, -0.28], { roughness: 0.68 });
    addHandguardVents(gunGroup, -0.37, -0.19, 0.016, 0.024);
    addRail(gunGroup, -0.36, 0.06, 0.049, 0.024);
    addBox(gunGroup, 0.024, 0.024, 0.28, bMain, [0, 0.022, -0.52], { metalness: 0.75, roughness: 0.28 });
    addMuzzleBrake(gunGroup, zTip, 0.022, 0.022);
    addBox(gunGroup, 0.056, 0.020, 0.09, 0x1e293b, [0, -0.024, -0.38], { metalness: 0.6 });
    addBox(gunGroup, 0.042, 0.084, 0.16, fDark, [0, -0.004, 0.16], { roughness: 0.76 });
    addBox(gunGroup, 0.034, 0.095, 0.050, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.010, -0.022);
    addBox(boltGroup, 0.016, 0.022, 0.054, 0xe2e8f0, [0.024, 0.024, -0.06], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.036, 0.012, 0.012, 0xcbd5e1, [0.034, 0.026, -0.01], { metalness: 0.85 });
    addBox(boltGroup, 0.018, 0.018, 0.018, 0x94a3b8, [0.052, 0.024, -0.01], { metalness: 0.85 });
    gunGroup.add(boltGroup);
    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, 0.066, -0.01], { metalness: 0.6 });
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, 0.066, -0.14], { metalness: 0.6 });
      addBox(gunGroup, 0.042, 0.042, 0.24, 0x334155, [0, 0.092, -0.09], { metalness: 0.55, roughness: 0.35 });
      addBox(gunGroup, 0.054, 0.054, 0.072, 0x475569, [0, 0.092, -0.22], { metalness: 0.6 });
      addBox(gunGroup, 0.032, 0.032, 0.008, 0x38bdf8, [0, 0.092, 0.032], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    }
    addBox(magGroup, 0.034, 0.096, 0.068, 0x1e293b, [0, -0.01, 0], { metalness: 0.5 });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.042, 0.028, -0.06);
  } else if (modelId === "gl") {
    const isSidearmGl = SIDEARM_GL_IDS.has(up);
    const isRevolverGl = rt === "revolver_gl" || REVOLVER_GL_IDS.has(up);
    const isPumpGl = rt === "pump_gl" || PUMP_GL_IDS.has(up);
    hasMag = false;

    if (isSidearmGl) {
      // ── 副武單手 40mm 榴彈手槍（P13 M79 截短海盜型 / P14 M320 單手戰術型） ──
      const isWood = up === "P13";
      topY = 0.064;
      zTip = -0.32;
      gripPos = [0, -0.064, 0.03];
      restHand.set(-0.038, -0.054, -0.14);
      magAnchor.set(-0.02, 0.016, -0.12);
      boltAnchor.set(-0.03, 0.03, -0.10);

      addBox(gunGroup, 0.052, 0.066, 0.12, bMain, [0, 0.012, 0.0], { metalness: 0.55 });
      addBox(gunGroup, 0.038, 0.096, 0.054, isWood ? 0x78350f : 0x1e293b, [0, -0.054, 0.035], { roughness: 0.82 }, [0.24, 0, 0]);
      addTriggerGuard(gunGroup, -0.022, -0.018);

      // 折管／側開式短槍管樞軸
      glBarrelPivot = new THREE.Group();
      glBarrelPivot.position.set(0, 0.004, -0.06);
      addBox(glBarrelPivot, 0.058, 0.058, 0.24, 0x475569, [0, 0.022, -0.12], { metalness: 0.68, roughness: 0.32 });
      addBox(glBarrelPivot, 0.064, 0.064, 0.022, 0x1e293b, [0, 0.022, -0.235], { metalness: 0.72 });
      addBox(glBarrelPivot, 0.054, 0.034, 0.14, isWood ? 0x92400e : 0x334155, [0, -0.014, -0.09], { roughness: 0.78 });
      if (!isWood) {
        addBox(glBarrelPivot, 0.024, 0.068, 0.026, 0x1e293b, [0, -0.056, -0.14], { roughness: 0.82 });
      }
      addGlowSight(glBarrelPivot, 0, 0.058, -0.22, 0xfacc15);
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.045, 0.026, -0.07);
    } else if (isRevolverGl) {
      // ── 六發輪轉榴彈槍（R06 M32 MGL / R07 RG-6） ──
      topY = 0.098;
      zTip = -0.48;
      gripPos = [0, -0.074, 0.05];
      restHand.set(-0.024, -0.058, -0.29);
      magAnchor.set(-0.045, 0.012, -0.14);
      boltAnchor.set(-0.05, 0.04, -0.14);

      addBox(gunGroup, 0.058, 0.078, 0.16, fMain, [0, 0.012, 0.02], { roughness: 0.68 });
      addBox(gunGroup, 0.044, 0.072, 0.15, 0x334155, [0, 0.004, 0.16], { roughness: 0.76 });
      addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
      addTriggerGuard(gunGroup, -0.008, -0.022);

      // 轉輪側擺外框樞軸（換彈時繞前方樞軸向左擺開）
      glCylinderPivot = new THREE.Group();
      glCylinderPivot.position.set(0, 0.016, -0.14);

      // 旋轉六孔轉輪本體（隨開火每次轉動 60°）
      glCylinderGroup = new THREE.Group();
      addBox(glCylinderGroup, 0.036, 0.036, 0.145, 0x1e293b, [0, 0, 0], { metalness: 0.65 });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const cx = Math.cos(ang) * 0.042;
        const cy = Math.sin(ang) * 0.042;
        // 彈巢外筒
        addBox(glCylinderGroup, 0.044, 0.044, 0.142, 0x334155, [cx, cy, 0], { metalness: 0.58, roughness: 0.38 }, [0, 0, ang]);
        // 40mm 金色榴彈彈頭
        addBox(glCylinderGroup, 0.030, 0.030, 0.150, 0xeab308, [cx, cy, -0.004], { metalness: 0.75, roughness: 0.25 }, [0, 0, ang]);
      }
      glCylinderPivot.add(glCylinderGroup);
      gunGroup.add(glCylinderPivot);

      // 前段粗管＋魚骨導軌＋垂直前握把
      addBox(gunGroup, 0.060, 0.060, 0.24, 0x475569, [0, 0.026, -0.35], { metalness: 0.65 });
      addBox(gunGroup, 0.066, 0.066, 0.024, 0x1e293b, [0, 0.026, -0.465], { metalness: 0.7 });
      addRail(gunGroup, -0.44, -0.24, 0.056, 0.032);
      addBox(gunGroup, 0.028, 0.084, 0.032, 0x1e293b, [0, -0.050, -0.29], { roughness: 0.82 });
      addBox(gunGroup, 0.040, 0.036, 0.085, 0x475569, [0, 0.102, -0.14], { metalness: 0.55 });
      addGlowSight(gunGroup, 0, 0.104, -0.14, 0xef4444);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.072, 0.020, -0.14);
    } else {
      // ── 主武單管折管／泵動榴彈（R01 M79 / R03 M320 / R10 GM-94） ──
      topY = 0.082;
      zTip = -0.46;
      gripPos = [0, -0.072, 0.05];
      restHand.set(-0.024, -0.054, -0.28);
      magAnchor.set(-0.02, 0.01, -0.14);
      boltAnchor.set(-0.04, 0.04, -0.14);

      addBox(gunGroup, 0.056, 0.076, 0.16, fMain, [0, 0.012, 0.02], { roughness: 0.68 });
      addBox(gunGroup, 0.042, 0.068, 0.14, 0x334155, [0, 0.004, 0.16], { roughness: 0.75 });
      addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
      addTriggerGuard(gunGroup, -0.008, -0.022);

      if (isPumpGl) {
        addBox(gunGroup, 0.056, 0.056, 0.34, 0x475569, [0, 0.024, -0.26], { metalness: 0.65 });
        addBox(gunGroup, 0.048, 0.048, 0.30, 0x334155, [0, 0.072, -0.24], { metalness: 0.55 });
        addBox(pumpGroup, 0.066, 0.052, 0.14, fDark, [0, -0.010, -0.28], { roughness: 0.78 });
        gunGroup.add(pumpGroup);
      } else {
        glBarrelPivot = new THREE.Group();
        glBarrelPivot.position.set(0, 0.006, -0.06);
        addBox(glBarrelPivot, 0.060, 0.060, 0.36, 0x475569, [0, 0.020, -0.19], { metalness: 0.65 });
        addBox(glBarrelPivot, 0.066, 0.066, 0.024, 0x1e293b, [0, 0.020, -0.365], { metalness: 0.7 });
        addBox(glBarrelPivot, 0.054, 0.036, 0.18, up === "R01" ? 0x92400e : 0x334155, [0, -0.016, -0.16], { roughness: 0.78 });
        addBox(glBarrelPivot, 0.028, 0.076, 0.032, 0x1e293b, [0, -0.054, -0.22], { roughness: 0.8 });
        addGlowSight(glBarrelPivot, 0, 0.060, -0.34, 0xef4444);
        gunGroup.add(glBarrelPivot);
      }

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.068, 0.020, -0.14);
    }
  } else if (modelId === "rocket") {
    topY = 0.072;
    zTip = -0.54;
    gripPos = [0, -0.078, 0.04];
    restHand.set(-0.028, -0.064, -0.20);
    magAnchor.set(0, 0.02, 0.18);
    boltAnchor.set(-0.05, 0.03, -0.10);
    hasMag = false;

    addBox(gunGroup, 0.096, 0.096, 0.66, fMain, [0, 0.026, -0.12], { roughness: 0.65, metalness: 0.25 });
    addBox(gunGroup, 0.112, 0.112, 0.062, bMain, [0, 0.026, -0.44], { metalness: 0.55 });
    addBox(gunGroup, 0.112, 0.112, 0.056, bDark, [0, 0.026, 0.21], { metalness: 0.55 });
    addBox(gunGroup, 0.072, 0.072, 0.096, 0xdc2626, [0, 0.026, -0.50], { roughness: 0.4, metalness: 0.3 });
    addBox(gunGroup, 0.076, 0.076, 0.018, 0xfde047, [0, 0.026, -0.49], { roughness: 0.35 });
    addBox(gunGroup, 0.036, 0.052, 0.11, 0x334155, [-0.068, 0.044, -0.12], { metalness: 0.6 });
    addBox(gunGroup, 0.024, 0.032, 0.008, 0x38bdf8, [-0.068, 0.044, -0.062], { emissive: 0x0284c7, emissiveIntensity: 0.9 });
    addBox(gunGroup, 0.034, 0.088, 0.046, 0x1e293b, [0, -0.056, -0.18], { roughness: 0.82 });
    addBox(gunGroup, 0.036, 0.092, 0.048, 0x1e293b, [0, -0.058, 0.04], { roughness: 0.82 }, [0.16, 0, 0]);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0, 0.026, 0.25);
  } else {
    // rifle（M4A1 / T91 / AK / Bullpup / SCAR）
    const isAk = up === "A02" || up === "A06" || up === "A15" || arch === 1;
    const isBullpup = up === "A03" || up === "A04" || up === "A17" || up === "B08" || arch === 2;
    const isScar = up.startsWith("B") || up === "A07" || arch === 3;
    topY = isScar ? 0.068 : 0.058;
    zTip = (isBullpup ? -0.48 : -0.54) + dL;
    gripPos = isBullpup ? [0, -0.072, -0.04] : [0, -0.074, 0.05];
    restHand.set(-0.026, -0.038, -0.27);
    magAnchor.set(0, -0.082, isBullpup ? 0.12 : -0.14);
    boltAnchor.set(-0.036, 0.036, isBullpup ? -0.14 : -0.05);

    if (isAk) {
      addBox(gunGroup, 0.052, 0.072, 0.27, bMain, [0, 0.014, -0.05], { metalness: 0.55, roughness: 0.42 });
      addBox(gunGroup, 0.048, 0.054, 0.19, 0x92400e, [0, 0.010, -0.28], { roughness: 0.78 });
      addBox(gunGroup, 0.024, 0.024, 0.18, 0x475569, [0, 0.044, -0.29], { metalness: 0.65 });
      addBox(gunGroup, 0.022, 0.022, 0.18, 0x334155, [0, 0.018, -0.46], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.018, 0.016);
      addBox(gunGroup, 0.042, 0.074, 0.15, 0x78350f, [0, -0.008, 0.15], { roughness: 0.8 }, [-0.08, 0, 0]);
      addBox(gunGroup, 0.034, 0.095, 0.048, 0x5c2808, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    } else if (isBullpup) {
      addBox(gunGroup, 0.058, 0.086, 0.50, fMain, [0, 0.014, -0.08], { roughness: 0.64 });
      addHandguardVents(gunGroup, -0.31, -0.16, 0.018, 0.030);
      addRail(gunGroup, -0.30, 0.08, 0.057, 0.026);
      addBox(gunGroup, 0.024, 0.024, 0.16, bMain, [0, 0.022, -0.41], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.022, 0.016);
      addBox(gunGroup, 0.034, 0.095, 0.048, 0x1e293b, [0, -0.064, -0.04], { roughness: 0.82 }, [0.16, 0, 0]);
    } else {
      addBox(gunGroup, 0.056, 0.046, 0.27, bMain, [0, 0.030, -0.05], { metalness: 0.55, roughness: 0.38 });
      addBox(gunGroup, 0.050, 0.036, 0.25, bDark, [0, -0.010, -0.05], { metalness: 0.45, roughness: 0.5 });
      addBox(gunGroup, 0.044, 0.030, 0.074, bDark, [0, -0.034, -0.14], { metalness: 0.45 });
      addBox(gunGroup, 0.048, 0.060, 0.20, fMain, [0, 0.018, -0.28], { roughness: 0.62 });
      addHandguardVents(gunGroup, -0.37, -0.20, 0.020, 0.025);
      addRail(gunGroup, -0.37, 0.07, isScar ? 0.055 : 0.052, 0.024);
      addBox(gunGroup, 0.022, 0.022, 0.17, 0x334155, [0, 0.020, -0.46], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.020, 0.016);
      addBox(gunGroup, 0.028, 0.028, 0.14, 0x334155, [0, 0.024, 0.14], { metalness: 0.6 });
      addBox(gunGroup, 0.044, 0.088, 0.11, fDark, [0, -0.002, 0.21], { roughness: 0.76 });
      addBox(gunGroup, 0.034, 0.096, 0.048, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    }

    addTriggerGuard(gunGroup, isBullpup ? -0.10 : -0.01, -0.024);
    addBox(boltGroup, 0.014, 0.022, 0.062, 0xcbd5e1, [0.025, 0.028, -0.075], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.030, 0.010, 0.014, 0x94a3b8, [-0.034, 0.036, isBullpup ? -0.14 : -0.05], { metalness: 0.75 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.026, 0.024, 0.020, 0x334155, [0, topY + 0.018, 0.03]);
      addBox(gunGroup, 0.016, 0.034, 0.016, 0x334155, [0, 0.056, -0.39]);
      addGlowSight(gunGroup, 0, 0.076, -0.39, acc);
    }

    const magCol = isAk ? 0x78350f : 0x334155;
    addBox(magGroup, 0.032, 0.140, 0.062, magCol, [0, -0.012, 0], { roughness: 0.62, metalness: 0.35 }, [-0.14, 0, 0]);
    addBox(magGroup, 0.036, 0.016, 0.068, 0x475569, [0, -0.082, -0.012], { metalness: 0.5 });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);

    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.030, -0.075);
  }

  const finalTip = addAttachments3D(gunGroup, magGroup, modelId, equippedMods, zTip, topY, topCoverPivot) ?? zTip;
  muzzleAnchor.position.set(0, 0.022, finalTip - 0.02);
  flashMesh.position.copy(muzzleAnchor.position);
  gunGroup.add(muzzleAnchor);
  gunGroup.add(ejectAnchor);
  gunGroup.add(flashMesh);

  const leftHandData = buildArticulatedLeftHand(gunGroup);
  if (modelId === "shotgun") {
    addBox(leftHandData.shellHolder, 0.018, 0.018, 0.048, 0xef4444, [0, 0.024, -0.015], { roughness: 0.4 });
    addBox(leftHandData.shellHolder, 0.019, 0.019, 0.016, 0xfacc15, [0, 0.024, 0.016], { metalness: 0.85 });
  } else if (modelId === "gl") {
    addBox(leftHandData.shellHolder, 0.036, 0.036, 0.072, 0xeab308, [0, 0.026, -0.01], { metalness: 0.65 });
    addBox(leftHandData.shellHolder, 0.038, 0.038, 0.022, 0x475569, [0, 0.026, 0.030], { metalness: 0.7 });
  } else if (modelId === "rocket") {
    addBox(leftHandData.shellHolder, 0.056, 0.056, 0.14, 0xdc2626, [0, 0.026, -0.02], { roughness: 0.4 });
  }

  const shoulderPos = new THREE.Vector3(-0.34, -0.34, 0.28);

  return {
    root,
    gunGroup,
    magGroup,
    pumpGroup,
    boltGroup,
    topCoverPivot,
    beltGroup,
    glCylinderPivot,
    glCylinderGroup,
    glBarrelPivot,
    muzzleAnchor,
    ejectAnchor,
    flashMesh,
    leftHandData,
    anchors: { restHand, magAnchor, boltAnchor, shoulderPos, hasMag, topMag },
    isPump: isPumpShotgunId(modelId, rawWeaponId, rt),
    isSidearmGl: SIDEARM_GL_IDS.has(up),
    isSideOpenGl: up === "P14" || up === "R03",
    reloadType: rt,
    modelId,
  };
}

function getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const uidKey = rawWeaponId || modelId;
  const rt = resolveReloadType(modelId, uidKey, reloadType);
  const key = `${modelId}__${uidKey}__${rt}__${makeModSignature(equippedMods)}`;
  if (rigCache.has(key)) return { key, rig: rigCache.get(key) };

  if (rigCache.size >= MAX_RIG_CACHE) {
    const oldestKey = rigCache.keys().next().value;
    if (oldestKey) rigCache.delete(oldestKey);
  }
  const rig = createWeaponRig(modelId, uidKey, rt, equippedMods);
  rigCache.set(key, rig);
  return { key, rig };
}

// ── 分階段機械換彈音效觸發（含彈鏈機槍四段開蓋、榴彈折管／轉輪） ──
function triggerStagedReloadAudio(rig, prog, reloadSessionKey, pumpReloadActive) {
  if (pumpReloadActive) return; // 泵動霰彈與輪轉榴彈逐發由 game.js 依塞彈節奏精準觸發
  if (reloadAudioState.key !== reloadSessionKey) {
    reloadAudioState.key = reloadSessionKey;
    reloadAudioState.s1 = false;
    reloadAudioState.s2 = false;
    reloadAudioState.s3 = false;
    reloadAudioState.s4 = false;
  }

  const rt = rig.reloadType || "mag";

  if (rt === "belt_lmg") {
    if (!reloadAudioState.s1 && prog >= 0.05) { reloadAudioState.s1 = true; playReloadStage("lmg_cover_open"); }
    if (!reloadAudioState.s2 && prog >= 0.24) { reloadAudioState.s2 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s3 && prog >= 0.42) { reloadAudioState.s3 = true; playReloadStage("lmg_belt_feed"); }
    if (!reloadAudioState.s4 && prog >= 0.66) {
      reloadAudioState.s4 = true;
      playReloadStage("lmg_cover_close");
      setTimeout(() => {
        if (reloadAudioState.key === reloadSessionKey) playReloadStage("lmg_bolt_rack");
      }, 280);
    }
    return;
  }

  if (rt === "break_gl" || rig.modelId === "gl") {
    if (!reloadAudioState.s1 && prog >= 0.12) { reloadAudioState.s1 = true; playReloadStage("gl_open"); }
    if (!reloadAudioState.s2 && prog >= 0.54) { reloadAudioState.s2 = true; playReloadStage("gl_shell_in"); }
    if (!reloadAudioState.s3 && prog >= 0.78) { reloadAudioState.s3 = true; playReloadStage("gl_close"); }
    return;
  }

  if (rig.modelId === "rocket") {
    if (!reloadAudioState.s1 && prog >= 0.16) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s2 && prog >= 0.62) { reloadAudioState.s2 = true; playReloadStage("shell_in"); }
    if (!reloadAudioState.s3 && prog >= 0.80) { reloadAudioState.s3 = true; playReloadStage("bolt_rack"); }
    return;
  }

  if (!reloadAudioState.s1 && prog >= 0.14) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
  if (!reloadAudioState.s2 && prog >= 0.64) { reloadAudioState.s2 = true; playReloadStage("mag_in"); }
  if (!reloadAudioState.s3 && prog >= 0.78) {
    reloadAudioState.s3 = true;
    playReloadStage(rig.modelId === "pistol" ? "slide_rack" : "bolt_rack");
  }
}

// ── 完整分段換彈動畫（雙手關節＋彈鏈機槍開蓋鋪鏈＋六發轉輪側開＋折管榴彈＋泵動逐發） ──
function applyReloadAnimation(rig, reloadProg, now, opts = {}) {
  const {
    gunGroup, magGroup, pumpGroup, boltGroup, topCoverPivot, beltGroup,
    glCylinderPivot, glCylinderGroup, glBarrelPivot,
    leftHandData, anchors, isPump, reloadType, modelId,
  } = rig;
  const {
    reloadStartAt = 0,
    pumpReloadActive = false,
    pumpNextShellAt = 0,
    pumpShellIntervalMs = 480,
    glCylinderAngle = 0,
  } = opts;
  const p = clamp01(reloadProg);
  const lh = leftHandData.handGroup;
  const rest = anchors.restHand;
  const magA = anchors.magAnchor;
  const boltA = anchors.boltAnchor;

  leftHandData.shellHolder.visible = false;
  magGroup.visible = true;
  magGroup.position.copy(magA);
  magGroup.rotation.set(0, 0, 0);
  boltGroup.position.set(0, 0, 0);
  pumpGroup.position.set(0, 0, 0);
  if (topCoverPivot) topCoverPivot.rotation.set(0, 0, 0);
  if (beltGroup) { beltGroup.visible = true; beltGroup.position.set(0, 0, 0); }
  if (glCylinderPivot) { glCylinderPivot.position.set(0, 0.016, -0.14); glCylinderPivot.rotation.set(0, 0, 0); }
  if (glBarrelPivot) glBarrelPivot.rotation.set(0, 0, 0);

  let gunDipY = 0;
  let gunRotX = 0;
  let gunRotZ = 0;
  let gunRotY = 0;
  let hx = rest.x, hy = rest.y, hz = rest.z;

  if (reloadType === "belt_lmg" && topCoverPivot) {
    // ── 彈鏈輕機槍四段式換彈：0~22% 掀上匣蓋 → 22~58% 換箱鋪彈鏈 → 58~78% 拍合上匣蓋 → 78~100% 拉柄上膛 ──
    const hold = p < 0.12 ? p / 0.12 : (p > 0.90 ? (1 - p) / 0.10 : 1);
    const slamKick = (p >= 0.72 && p <= 0.80) ? Math.sin(((p - 0.72) / 0.08) * Math.PI) : 0;
    const rackKick = (p >= 0.82 && p <= 0.94) ? Math.sin(((p - 0.82) / 0.12) * Math.PI) : 0;

    gunDipY = -hold * 0.055 - slamKick * 0.025;
    gunRotX = hold * 0.16 - slamKick * 0.10;
    gunRotZ = hold * 0.24 - rackKick * 0.08;
    gunRotY = hold * 0.16;

    // 1) 上匣蓋翻開角度（負 X 旋轉讓後方蓋體向上掀開 ~68°）
    let coverOpen = 0;
    if (p < 0.22) coverOpen = clamp01((p - 0.04) / 0.16);
    else if (p < 0.60) coverOpen = 1;
    else if (p < 0.76) coverOpen = 1 - Math.pow(clamp01((p - 0.60) / 0.16), 2);
    topCoverPivot.rotation.x = -coverOpen * 1.18;

    // 2) 彈藥箱拆裝（22%~36% 卸箱, 36%~50% 裝新箱）
    if (p >= 0.22 && p < 0.34) {
      const t = (p - 0.22) / 0.12;
      magGroup.position.set(magA.x, magA.y - t * 0.24, magA.z);
    } else if (p >= 0.34 && p < 0.40) {
      magGroup.visible = false;
    } else if (p >= 0.40 && p < 0.52) {
      const t = 1 - Math.pow(1 - (p - 0.40) / 0.12, 2);
      magGroup.position.set(magA.x, magA.y - (1 - t) * 0.24, magA.z);
    }

    // 3) 黃銅彈鏈拉上進彈槽鋪平（42%~60%）
    if (beltGroup) {
      if (p < 0.42) {
        beltGroup.visible = p < 0.24;
      } else if (p < 0.60) {
        const ft = 1 - Math.pow(1 - (p - 0.42) / 0.18, 2);
        beltGroup.visible = true;
        beltGroup.position.set(lerp(-0.11, 0, ft), lerp(-0.07, 0, ft), 0);
      } else {
        beltGroup.visible = true;
        beltGroup.position.set(0, 0, 0);
      }
    }

    // 4) 左手四段協作路徑
    if (p < 0.22) {
      const t = p / 0.22;
      hx = lerp(rest.x, -0.02, t);
      hy = lerp(rest.y, 0.14, t);
      hz = lerp(rest.z, -0.04, t);
    } else if (p < 0.36) {
      const t = (p - 0.22) / 0.14;
      hx = lerp(-0.02, magA.x - 0.03, t);
      hy = lerp(0.14, magA.y - 0.20, t);
      hz = lerp(-0.04, magA.z, t);
    } else if (p < 0.58) {
      const t = (p - 0.36) / 0.22;
      hx = lerp(magA.x - 0.05, 0.01, t);
      hy = lerp(magA.y - 0.14, 0.08, t);
      hz = lerp(magA.z, -0.11, t);
    } else if (p < 0.78) {
      const t = (p - 0.58) / 0.20;
      hx = lerp(0.01, -0.01, t);
      hy = lerp(0.18, 0.07, t);
      hz = lerp(-0.05, -0.02, t);
    } else if (p < 0.93) {
      const pull = Math.sin(((p - 0.78) / 0.15) * Math.PI);
      boltGroup.position.z = pull * 0.085;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.085;
    } else {
      const t = (p - 0.93) / 0.07;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  } else if (reloadType === "revolver_gl" && glCylinderPivot) {
    // ── 六發輪轉榴彈槍：轉輪側擺掀開＋逐發塞入 40mm 榴彈＋轉輪步進旋轉 ──
    const elapsed = reloadStartAt > 0 ? Math.max(0, now - reloadStartAt) : 260;
    const openAmt = clamp01(elapsed / 160);
    const interval = Math.max(200, pumpShellIntervalMs || 620);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);
    const insertKick = sub >= 0.78 ? Math.sin(((sub - 0.78) / 0.22) * Math.PI) * 0.018 : 0;

    gunDipY = -openAmt * 0.052 + insertKick;
    gunRotX = openAmt * 0.18;
    gunRotZ = openAmt * 0.34;
    gunRotY = openAmt * 0.22;

    // 轉輪向左側擺開方便塞彈
    glCylinderPivot.position.set(-openAmt * 0.068, 0.012 - openAmt * 0.012, -0.14);
    glCylinderPivot.rotation.y = openAmt * 0.42;
    if (glCylinderGroup) {
      glCylinderGroup.rotation.z = glCylinderAngle + sub * (Math.PI / 3);
    }

    if (sub < 0.26) {
      const t = sub / 0.26;
      hx = lerp(-0.08, -0.14, t);
      hy = lerp(-0.12, -0.22, t);
      hz = lerp(-0.10, -0.04, t);
      leftHandData.shellHolder.visible = sub > 0.12;
    } else if (sub < 0.82) {
      const t = 1 - Math.pow(1 - (sub - 0.26) / 0.56, 2);
      hx = lerp(-0.14, -0.065, t);
      hy = lerp(-0.22, 0.005, t);
      hz = lerp(-0.04, -0.10, t);
      leftHandData.shellHolder.visible = true;
    } else {
      const t = (sub - 0.82) / 0.18;
      hx = lerp(-0.065, -0.08, t);
      hy = lerp(0.005, -0.12, t);
      hz = lerp(-0.10, -0.10, t);
      leftHandData.shellHolder.visible = false;
    }
  } else if (reloadType === "break_gl" && glBarrelPivot) {
    // ── 折管／側開式 40mm 單發榴彈槍（M79 截短／M320 單手／主武 M79 & M320） ──
    const wave = Math.sin(p * Math.PI);
    const snap = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
    gunDipY = -wave * 0.05 + snap * 0.02;
    gunRotX = wave * 0.18 - snap * 0.10;
    gunRotZ = wave * 0.26;
    gunRotY = wave * 0.16;

    let openAmt = 0;
    if (p < 0.22) openAmt = p / 0.22;
    else if (p < 0.76) openAmt = 1;
    else if (p < 0.90) openAmt = 1 - (p - 0.76) / 0.14;

    if (rig.isSideOpenGl) {
      // M320：槍管向左側擺開
      glBarrelPivot.rotation.y = openAmt * 0.72;
    } else {
      // M79：槍管向下折開
      glBarrelPivot.rotation.x = -openAmt * 0.68;
    }

    if (p < 0.24) {
      const t = p / 0.24;
      hx = lerp(rest.x, -0.04, t);
      hy = lerp(rest.y, -0.08, t);
      hz = lerp(rest.z, -0.12, t);
    } else if (p < 0.42) {
      const t = (p - 0.24) / 0.18;
      hx = lerp(-0.04, -0.12, t);
      hy = lerp(-0.08, -0.22, t);
      hz = lerp(-0.12, -0.04, t);
      leftHandData.shellHolder.visible = t > 0.5;
    } else if (p < 0.74) {
      const t = 1 - Math.pow(1 - (p - 0.42) / 0.32, 2);
      hx = lerp(-0.12, -0.015, t);
      hy = lerp(-0.22, 0.012, t);
      hz = lerp(-0.04, -0.08, t);
      leftHandData.shellHolder.visible = t < 0.92;
    } else {
      const t = (p - 0.74) / 0.26;
      hx = lerp(-0.015, rest.x, t);
      hy = lerp(0.012, rest.y, t);
      hz = lerp(-0.08, rest.z, t);
    }
  } else if (pumpReloadActive || isPump || (modelId === "shotgun" && !anchors.hasMag)) {
    // ── 泵動霰彈槍／GM-94 泵動榴彈逐發裝填：1:1 鎖定 pumpNextShellAt ──
    const elapsed = reloadStartAt > 0 ? Math.max(0, now - reloadStartAt) : 240;
    const tiltIn = clamp01(elapsed / 140);
    const interval = Math.max(150, pumpShellIntervalMs || 480);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);

    const insertKick = sub >= 0.80 ? Math.sin(((sub - 0.80) / 0.20) * Math.PI) * 0.016 : 0;

    gunDipY = -tiltIn * 0.045 + insertKick;
    gunRotX = tiltIn * 0.18 + insertKick * 2.2;
    gunRotZ = tiltIn * 0.36;
    gunRotY = tiltIn * 0.18;

    if (sub < 0.24) {
      const t = sub / 0.24;
      hx = lerp(-0.01, -0.05, t);
      hy = lerp(-0.14, -0.23, t);
      hz = lerp(-0.07, -0.03, t);
      leftHandData.shellHolder.visible = sub > 0.12;
    } else if (sub < 0.84) {
      const t = (sub - 0.24) / 0.60;
      const ease = 1 - Math.pow(1 - t, 2);
      hx = lerp(-0.05, 0.0, ease);
      hy = lerp(-0.23, -0.032, ease);
      hz = lerp(-0.03, -0.085, ease);
      leftHandData.shellHolder.visible = true;
    } else {
      const t = (sub - 0.84) / 0.16;
      hx = lerp(0.0, -0.01, t);
      hy = lerp(-0.032, -0.14, t);
      hz = lerp(-0.085, -0.07, t);
      leftHandData.shellHolder.visible = false;
    }
  } else if (modelId === "gl" || modelId === "rocket") {
    const wave = Math.sin(p * Math.PI);
    gunDipY = -wave * 0.07;
    gunRotX = wave * 0.22;
    gunRotZ = wave * 0.28;
    if (p < 0.18) {
      const t = p / 0.18;
      hx = lerp(rest.x, magA.x - 0.03, t);
      hy = lerp(rest.y, magA.y - 0.04, t);
      hz = lerp(rest.z, magA.z, t);
    } else if (p < 0.38) {
      const t = (p - 0.18) / 0.20;
      hx = magA.x - 0.03 - t * 0.05;
      hy = magA.y - 0.04 - t * 0.18;
      hz = magA.z + t * 0.05;
    } else if (p < 0.78) {
      const t = (p - 0.38) / 0.40;
      hx = lerp(magA.x - 0.08, magA.x, t);
      hy = lerp(magA.y - 0.22, magA.y, t);
      hz = lerp(magA.z + 0.06, magA.z, t);
      leftHandData.shellHolder.visible = true;
    } else {
      const t = (p - 0.78) / 0.22;
      hx = lerp(magA.x, rest.x, t);
      hy = lerp(magA.y, rest.y, t);
      hz = lerp(magA.z, rest.z, t);
    }
  } else {
    // 彈匣槍械（步槍／衝鋒／狙擊／彈匣機槍／手槍／自動霰彈）
    const wave = Math.sin(p * Math.PI);
    const slapKick = (p >= 0.66 && p <= 0.74) ? Math.sin(((p - 0.66) / 0.08) * Math.PI) : 0;
    const boltKick = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;

    gunDipY = -wave * 0.055 + slapKick * 0.022;
    gunRotX = wave * 0.20 + slapKick * 0.08;
    gunRotZ = wave * 0.34 - boltKick * 0.10;
    gunRotY = wave * 0.24;

    const dir = anchors.topMag ? 1 : -1;
    if (p < 0.14) {
      const t = p / 0.14;
      hx = lerp(rest.x, magA.x - 0.02, t);
      hy = lerp(rest.y, magA.y, t);
      hz = lerp(rest.z, magA.z, t);
    } else if (p < 0.36) {
      const t = (p - 0.14) / 0.22;
      const moveY = dir * t * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + t * 0.03);
      magGroup.rotation.z = t * 0.25;
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + t * 0.03;
    } else if (p < 0.46) {
      magGroup.visible = false;
      const t = (p - 0.36) / 0.10;
      hx = magA.x - 0.03;
      hy = magA.y + dir * (0.24 + Math.sin(t * Math.PI) * 0.05);
      hz = magA.z + 0.04;
    } else if (p < 0.70) {
      const t = (p - 0.46) / 0.24;
      const ease = 1 - Math.pow(1 - t, 2);
      const moveY = dir * (1 - ease) * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + (1 - ease) * 0.03);
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + (1 - ease) * 0.03;
    } else if (p < 0.78) {
      const t = (p - 0.70) / 0.08;
      hx = lerp(magA.x - 0.02, boltA.x, t);
      hy = lerp(magA.y, boltA.y, t);
      hz = lerp(magA.z, boltA.z, t);
    } else if (p < 0.92) {
      const pull = Math.sin(((p - 0.78) / 0.14) * Math.PI);
      boltGroup.position.z = pull * 0.075;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.075;
    } else {
      const t = (p - 0.92) / 0.08;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  }

  gunGroup.position.y += gunDipY;
  gunGroup.rotation.x += gunRotX;
  gunGroup.rotation.y += gunRotY;
  gunGroup.rotation.z += gunRotZ;

  lh.visible = true;
  leftHandData.armGroup.visible = true;
  lh.position.set(hx, hy, hz);
  updateLeftForearm(leftHandData, lh.position, anchors.shoulderPos);
}

// ── 每幀更新並渲染 3D 第一人稱武器 ──
export function updateAndRenderWeapon3D({
  cw, ch, dt = 0.016, now, modelId, rawWeaponId = "", reloadType = "", equippedMods = null, zoom = 1,
  reloadingUntil = 0, reloadMs = 1500, reloadStartAt = 0,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480,
  equipUntil = 0, equipMs = 600,
  actionHide = 0, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, recoil = 0,
  flashActive = false, flashStyle = "tactical", pumpSlide = 0,
  glCylinderAngle = 0,
}) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) {
    return { rendered: false, muzzleScreen: null, ejectScreen: null };
  }

  const { vmRoot } = getScene3D();
  const safeDt = Math.min(0.08, Math.max(0.001, Number.isFinite(dt) ? dt : 0.016));
  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  const isEquipping = equipUntil > now && equipMs > 0;

  // 偵測泵動霰彈槍／泵動榴彈剛完成裝填：觸發一次拉護木上膛視覺動作
  if (wasPumpReloading && !pumpReloadActive && (modelId === "shotgun" || reloadType === "pump_gl")) {
    postPumpRackUntil = now + 260;
  }
  wasPumpReloading = Boolean(pumpReloadActive && isReloading);

  // ADS 舉槍瞄準平滑過渡（開鏡時將 3D 槍抬升至眼位，抵達後淡入瞄準鏡）
  const wantAds = !hidden && zoom > 1 && !isReloading && !isEquipping && actionHide < 0.2
    && !THROWABLE_IDS.has(modelId) && !riotActive;
  const adsSpeed = wantAds ? 11.5 : 13.5;
  adsBlend += ((wantAds ? 1 : 0) - adsBlend) * Math.min(1, safeDt * adsSpeed);
  if (adsBlend < 0.004) adsBlend = 0;
  if (adsBlend > 0.996) adsBlend = 1;
  const adsEase = adsBlend * adsBlend * (3 - 2 * adsBlend);

  const scopeEl = document.getElementById("scope-overlay");
  if (scopeEl) {
    if (zoom > 1 && !hidden) {
      const scopeAlpha = clamp01((adsBlend - 0.56) / 0.36);
      scopeEl.style.opacity = String(scopeAlpha.toFixed(3));
      scopeEl.style.transform = `scale(${(1.07 - scopeAlpha * 0.07).toFixed(3)})`;
    } else {
      scopeEl.style.opacity = "0";
      scopeEl.style.transform = "";
    }
  }

  const drawGun = !hidden && actionHide < 0.96 && adsBlend < 0.92;
  if (!drawGun) {
    if (activeRig) activeRig.root.visible = false;
    renderScene3D(cw, ch);
    return { rendered: true, muzzleScreen: null, ejectScreen: null };
  }

  const { key, rig } = getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods);
  if (activeCacheKey !== key) {
    if (activeRig && activeRig.root.parent === vmRoot) vmRoot.remove(activeRig.root);
    vmRoot.add(rig.root);
    activeRig = rig;
    activeCacheKey = key;
  }
  rig.root.visible = true;

  const isLandscape = cw > ch;
  const hipX = isLandscape ? (riotActive ? 0.30 : 0.27) : (riotActive ? 0.25 : 0.21);
  const hipY = isLandscape ? (riotActive ? -0.22 : -0.21) : (riotActive ? -0.25 : -0.24);
  const hipZ = isLandscape ? -0.52 : -0.56;

  const baseX = lerp(hipX, 0.0, adsEase);
  const baseY = lerp(hipY, -0.095, adsEase);
  const baseZ = lerp(hipZ, -0.34, adsEase);

  const tSec = now * 0.0022;
  const sw = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1)) * (1 - adsEase * 0.65);
  const swayX = Math.cos(tSec) * 0.006 * sw;
  const swayY = Math.sin(tSec * 2) * 0.006 * sw;

  let equipDipY = 0;
  let equipRotX = 0;
  if (isEquipping) {
    const ep = clamp01(1 - (equipUntil - now) / equipMs);
    const ease = 1 - Math.pow(1 - ep, 3);
    equipDipY = -(1 - ease) * 0.26;
    equipRotX = -(1 - ease) * 0.55;
  }

  const rec = clamp01(recoil);
  const recZ = rec * (modelId === "shotgun" || modelId === "sniper" || modelId === "rocket" || modelId === "gl" ? 0.075 : 0.042);
  const recPitch = rec * (modelId === "shotgun" || modelId === "sniper" || modelId === "gl" ? 0.14 : 0.075);

  rig.root.position.set(
    (leftHand ? -1 : 1) * (baseX + swayX),
    baseY + swayY + equipDipY - actionHide * 0.32,
    baseZ + recZ
  );
  rig.root.scale.set(leftHand ? -1 : 1, 1, 1);

  const hipRotY = isLandscape ? 0.12 : 0.10;
  rig.gunGroup.position.set(0, 0, 0);
  rig.gunGroup.rotation.set(
    lerp(0.04, 0.0, adsEase) + equipRotX + recPitch - actionHide * 0.45,
    lerp(hipRotY, 0.0, adsEase),
    0
  );

  rig.flashMesh.visible = Boolean(flashActive && !THROWABLE_IDS.has(modelId));
  if (rig.flashMesh.visible) {
    const fSc = flashStyle === "suppressed" ? 0.42 : (flashStyle === "heavy" ? 1.35 : 0.95);
    rig.flashMesh.scale.set(fSc, fSc, fSc);
    rig.flashMesh.rotation.z = (now * 0.05) % Math.PI;
  }

  if (isReloading) {
    const totalDur = reloadStartAt > 0 && reloadingUntil > reloadStartAt
      ? (reloadingUntil - reloadStartAt)
      : reloadMs;
    const prog = reloadStartAt > 0
      ? clamp01((now - reloadStartAt) / Math.max(1, totalDur))
      : clamp01(1 - (reloadingUntil - now) / Math.max(1, reloadMs));
    const sessionKey = `${reloadStartAt || reloadingUntil}_${rawWeaponId || modelId}`;
    triggerStagedReloadAudio(rig, prog, sessionKey, pumpReloadActive);
    applyReloadAnimation(rig, prog, now, {
      reloadStartAt,
      pumpReloadActive,
      pumpNextShellAt,
      pumpShellIntervalMs,
      glCylinderAngle,
    });
  } else {
    reloadAudioState.key = "";
    rig.magGroup.visible = true;
    rig.magGroup.position.copy(rig.anchors.magAnchor);
    rig.magGroup.rotation.set(0, 0, 0);
    if (rig.topCoverPivot) rig.topCoverPivot.rotation.set(0, 0, 0);
    if (rig.beltGroup) { rig.beltGroup.visible = true; rig.beltGroup.position.set(0, 0, 0); }
    if (rig.glCylinderPivot) { rig.glCylinderPivot.position.set(0, 0.016, -0.14); rig.glCylinderPivot.rotation.set(0, 0, 0); }
    if (rig.glCylinderGroup) rig.glCylinderGroup.rotation.z = glCylinderAngle;
    if (rig.glBarrelPivot) rig.glBarrelPivot.rotation.set(0, 0, 0);

    const postRackSlide = now < postPumpRackUntil
      ? Math.sin(clamp01(1 - (postPumpRackUntil - now) / 260) * Math.PI)
      : 0;
    const ps = rig.isPump ? clamp01(Math.max(pumpSlide, postRackSlide)) : 0;
    rig.pumpGroup.position.set(0, 0, ps * 0.085);
    rig.boltGroup.position.set(0, 0, Math.max(rec * 0.045, ps * 0.055));

    const showLeft = !THROWABLE_IDS.has(modelId) && !((modelId === "pistol" || rig.isSidearmGl) && riotActive);
    rig.leftHandData.handGroup.visible = showLeft;
    rig.leftHandData.armGroup.visible = showLeft;
    rig.leftHandData.shellHolder.visible = false;
    if (showLeft) {
      const r = rig.anchors.restHand;
      rig.leftHandData.handGroup.position.set(r.x, r.y - ps * 0.008, r.z + ps * 0.085);
      updateLeftForearm(rig.leftHandData, rig.leftHandData.handGroup.position, rig.anchors.shoulderPos);
    }
  }

  rig.root.updateMatrixWorld(true);
  renderScene3D(cw, ch);

  rig.muzzleAnchor.getWorldPosition(_vWorld);
  const muzzleScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);
  rig.ejectAnchor.getWorldPosition(_vWorld);
  const ejectScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);

  return { rendered: true, muzzleScreen, ejectScreen };
}
