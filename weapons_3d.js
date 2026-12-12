// ==========================================================
// GLOBAL AR HUNT v10.0 - 第一人稱真 3D 體素槍械與關節雙手 (weapons_3d.js)
// 1. 全槍種立體體素建模（魚骨導軌、散熱孔、拋殼窗、動態槍機／滑套、扳機護弓、夜光準星）
// 2. 配件紙娃娃即時 3D 組裝（紅點／中倍／高倍鏡、消音／制退、握把、彈鼓、槍托、雷射）
// 3. 關節式左手臂＋完整分段換彈（離護木 → 拔舊彈匣 → 插新彈匣 → 拉柄上膛 → 回護木）
// 4. 泵動霰彈槍逐發塞彈＋前後拉護木上膛、橫直屏原生透視適配與左手鏡像支援
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, createVoxelBox, renderScene3D, projectViewmodelPointToScreen,
} from "./scene3d.js?v=10.0";

const THROWABLE_IDS = new Set(["frag", "smoke", "flash"]);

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

function isPumpShotgunId(modelId, rawWeaponId) {
  if (modelId !== "shotgun") return false;
  const up = String(rawWeaponId || "").toUpperCase();
  return up !== "SG06" && up !== "SG07" && up !== "SG08";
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
  // 手掌（戰術手套）
  addBox(g, 0.068, 0.064, 0.072, 0x475569, [0.004, -0.005, 0.012], { roughness: 0.72, metalness: 0.1 });
  // 指節護塊
  addBox(g, 0.072, 0.020, 0.036, 0x64748b, [0.004, 0.022, -0.006], { roughness: 0.55, metalness: 0.25 });
  // 扳機指
  addBox(g, 0.016, 0.018, 0.046, 0x64748b, [0.028, 0.018, -0.036], { roughness: 0.68 });
  // 手腕護套＋戰術袖口
  addBox(g, 0.074, 0.068, 0.046, 0x334155, [0.014, -0.020, 0.066], { roughness: 0.8 }, [0.22, -0.14, 0]);
  addBox(g, 0.088, 0.084, 0.22, 0x1e293b, [0.046, -0.075, 0.185], { roughness: 0.88 }, [0.34, -0.22, 0]);
  parent.add(g);
  return g;
}

function buildArticulatedLeftHand(parent) {
  const handGroup = new THREE.Group();
  // 手掌
  addBox(handGroup, 0.068, 0.056, 0.076, 0x475569, [0, 0, 0], { roughness: 0.72, metalness: 0.1 });
  // 指節碳纖護塊
  addBox(handGroup, 0.022, 0.022, 0.052, 0x64748b, [-0.028, 0.012, -0.004], { roughness: 0.5, metalness: 0.3 });
  // 拇指（扣於護木／彈匣側邊）
  addBox(handGroup, 0.024, 0.022, 0.042, 0x64748b, [-0.022, 0.032, -0.010], { roughness: 0.68 });
  // 手腕（含戰術手錶亮點）
  addBox(handGroup, 0.070, 0.060, 0.040, 0x334155, [-0.010, -0.012, 0.050], { roughness: 0.8 });
  addBox(handGroup, 0.012, 0.022, 0.024, 0x0f172a, [-0.042, 0.002, 0.050], { metalness: 0.6 });
  addBox(handGroup, 0.006, 0.014, 0.016, 0x2ef2b8, [-0.046, 0.002, 0.050], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });

  // 動態彈藥容器（霰彈紅殼／榴彈／火箭頭，由左手直接握持）
  const shellHolder = new THREE.Group();
  shellHolder.visible = false;
  handGroup.add(shellHolder);

  // 獨立左前臂（每幀自動從手腕連向左下方肩膀，動作絕不斷節）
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

// ── 3D 配件紙娃娃組裝 ──
function addAttachments3D(gunGroup, magGroup, modelId, mods, zTip, topY) {
  if (!mods || typeof mods !== "object") return;
  if (modelId === "rocket" || modelId === "gl" || THROWABLE_IDS.has(modelId)) return;
  const isPistol = modelId === "pistol";
  const isShotgun = modelId === "shotgun";
  const isLmg = modelId === "lmg";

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
    if (isHigh && !isPistol && !isShotgun && !isLmg) {
      addBox(gunGroup, 0.024, 0.022, 0.022, 0x1e293b, [0, topY + 0.016, -0.02], { metalness: 0.6 });
      addBox(gunGroup, 0.024, 0.022, 0.022, 0x1e293b, [0, topY + 0.016, -0.14], { metalness: 0.6 });
      addBox(gunGroup, 0.042, 0.042, 0.24, 0x334155, [0, topY + 0.042, -0.09], { metalness: 0.55, roughness: 0.35 });
      addBox(gunGroup, 0.054, 0.054, 0.072, 0x475569, [0, topY + 0.042, -0.22], { metalness: 0.6 });
      addBox(gunGroup, 0.022, 0.016, 0.022, 0x64748b, [0, topY + 0.068, -0.08], { metalness: 0.7 });
      addBox(gunGroup, 0.032, 0.032, 0.008, 0x38bdf8, [0, topY + 0.042, 0.032], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    } else if (isMid && !isPistol && !isShotgun) {
      addBox(gunGroup, 0.026, 0.016, 0.085, 0x1e293b, [0, topY + 0.014, -0.07], { metalness: 0.6 });
      addBox(gunGroup, 0.044, 0.044, 0.15, 0x475569, [0, topY + 0.040, -0.08], { metalness: 0.55, roughness: 0.35 });
      addBox(gunGroup, 0.032, 0.032, 0.008, 0x38bdf8, [0, topY + 0.040, -0.002], { emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.15 });
    } else {
      const zOpt = isPistol ? 0.01 : -0.06;
      addBox(gunGroup, 0.036, 0.014, 0.066, 0x1e293b, [0, topY + 0.012, zOpt], { metalness: 0.6 });
      addBox(gunGroup, 0.008, 0.030, 0.054, 0x334155, [-0.017, topY + 0.032, zOpt], { metalness: 0.55 });
      addBox(gunGroup, 0.008, 0.030, 0.054, 0x334155, [0.017, topY + 0.032, zOpt], { metalness: 0.55 });
      addBox(gunGroup, 0.042, 0.008, 0.054, 0x475569, [0, topY + 0.046, zOpt], { metalness: 0.55 });
      addGlowSight(gunGroup, 0, topY + 0.030, zOpt, 0xef4444);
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
  if (mods.mag && magGroup && !isShotgun) {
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
function createWeaponRig(modelId, rawWeaponId, equippedMods) {
  const root = new THREE.Group();
  const gunGroup = new THREE.Group();
  root.add(gunGroup);

  const st = getWeaponStyle(rawWeaponId, modelId);
  const [bMain, bDark] = st.pal.body;
  const [fMain, fDark] = st.pal.furn;
  const acc = st.pal.acc;
  const dL = st.barrelDelta;
  const up = String(rawWeaponId || "").toUpperCase();
  const arch = st.arch;

  const magGroup = new THREE.Group();
  const pumpGroup = new THREE.Group();
  const boltGroup = new THREE.Group();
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
    const isRevolver = up === "P11" || up === "P12" || arch === 1;
    const isDeagle = up === "P08" || up === "P09" || arch === 2;
    const isAuto = up === "P07" || arch === 3;
    topY = isDeagle ? 0.058 : 0.048;
    zTip = isDeagle ? -0.30 : (isRevolver ? -0.31 : -0.25 + dL * 0.5);
    gripPos = [0, -0.062, 0.02];
    restHand.set(-0.046, -0.058, -0.01);
    magAnchor.set(0, -0.065, 0.02);
    boltAnchor.set(-0.026, 0.036, -0.04);
    hasMag = !isRevolver;

    // 握把與下槍身
    addBox(gunGroup, 0.034, 0.105, 0.056, isRevolver ? 0x78350f : fDark, [0, -0.052, 0.02], { roughness: 0.8 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.042, -0.008);
    addBox(gunGroup, 0.038, 0.026, Math.abs(zTip) + 0.03, bDark, [0, 0.004, zTip * 0.5 + 0.015], { metalness: 0.55 });

    if (isRevolver) {
      addBox(gunGroup, 0.062, 0.058, 0.072, 0x94a3b8, [0, 0.026, -0.075], { metalness: 0.75, roughness: 0.25 });
      addBox(gunGroup, 0.026, 0.030, Math.abs(zTip) - 0.10, bMain, [0, 0.032, (zTip - 0.11) * 0.5], { metalness: 0.7, roughness: 0.3 });
      addGlowSight(gunGroup, 0, 0.052, zTip + 0.018, acc);
    } else {
      // 動態滑套（開火與換彈時真實後移）
      const slideLen = Math.abs(zTip) + 0.04;
      const slideCol = isDeagle ? 0xdbeafe : bMain;
      addBox(boltGroup, isDeagle ? 0.048 : 0.040, isDeagle ? 0.042 : 0.034, slideLen, slideCol, [0, 0.032, zTip * 0.5 + 0.02], { metalness: 0.7, roughness: 0.28 });
      // 拋殼窗＋防滑鋸齒
      addBox(boltGroup, 0.010, 0.020, 0.044, 0x0f172a, [0.018, 0.038, -0.065]);
      addBox(boltGroup, 0.022, 0.022, 0.052, 0xcbd5e1, [0.004, 0.032, -0.068], { metalness: 0.85, roughness: 0.2 });
      addGlowSight(boltGroup, -0.010, topY + 0.006, 0.032, acc);
      addGlowSight(boltGroup, 0.010, topY + 0.006, 0.032, acc);
      addGlowSight(boltGroup, 0, topY + 0.006, zTip + 0.016, acc);
      gunGroup.add(boltGroup);
      // 內層槍管
      addBox(gunGroup, 0.020, 0.020, 0.05, 0x475569, [0, 0.028, zTip - 0.008], { metalness: 0.75 });
      // 動態彈匣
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
    // 動態槍機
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
    const isAutoSg = up === "SG07" || up === "SG08";
    const isDouble = up === "SG06";
    const isPump = isPumpShotgunId(modelId, rawWeaponId);
    topY = 0.056;
    zTip = -0.54 + dL;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.038, -0.28);
    magAnchor.set(0, -0.078, -0.13);
    boltAnchor.set(0.034, 0.026, -0.08);
    hasMag = isAutoSg;

    addBox(gunGroup, 0.056, 0.074, 0.26, bMain, [0, 0.014, -0.05], { metalness: 0.55, roughness: 0.4 });
    addBox(gunGroup, 0.042, 0.072, 0.16, isDouble ? 0x78350f : fDark, [0, -0.010, 0.16], { roughness: 0.8 }, [-0.08, 0, 0]);
    addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.008, -0.022);

    if (isDouble) {
      addBox(gunGroup, 0.026, 0.026, 0.36, bDark, [-0.015, 0.028, -0.35], { metalness: 0.7 });
      addBox(gunGroup, 0.026, 0.026, 0.36, bDark, [0.015, 0.028, -0.35], { metalness: 0.7 });
      addBox(gunGroup, 0.054, 0.034, 0.16, 0x92400e, [0, -0.002, -0.26], { roughness: 0.75 });
    } else {
      addBox(gunGroup, 0.030, 0.030, 0.38, bDark, [0, 0.032, -0.36], { metalness: 0.7, roughness: 0.3 });
      addBox(gunGroup, 0.026, 0.026, 0.34, 0x334155, [0, 0.002, -0.34], { metalness: 0.65, roughness: 0.35 });
      addRail(gunGroup, -0.16, 0.06, 0.051, 0.024);
      // 機匣側邊彈藥排（4 顆紅金霰彈殼）
      for (let i = 0; i < 4; i++) {
        addBox(gunGroup, 0.014, 0.036, 0.014, 0xef4444, [-0.034, 0.012, -0.02 - i * 0.024], { roughness: 0.45 });
        addBox(gunGroup, 0.015, 0.012, 0.015, 0xfacc15, [-0.034, -0.006, -0.02 - i * 0.024], { metalness: 0.8 });
      }
      // 動態槍機
      addBox(boltGroup, 0.014, 0.024, 0.068, 0xe2e8f0, [0.025, 0.024, -0.075], { metalness: 0.85, roughness: 0.2 });
      gunGroup.add(boltGroup);
    }

    if (isPump) {
      // 動態泵動護木（前後滑動）
      addBox(pumpGroup, 0.052, 0.044, 0.15, fMain, [0, -0.004, -0.28], { roughness: 0.75 });
      for (let z = -0.34; z <= -0.22; z += 0.024) {
        addBox(pumpGroup, 0.056, 0.032, 0.008, 0x0f172a, [0, -0.004, z]);
      }
      gunGroup.add(pumpGroup);
    } else if (isAutoSg) {
      addBox(gunGroup, 0.050, 0.054, 0.18, fMain, [0, 0.014, -0.26], { roughness: 0.7 });
      addBox(magGroup, 0.042, 0.14, 0.074, 0x1e293b, [0, -0.01, 0], { metalness: 0.4 });
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
    }

    if (!equippedMods?.optic) addGlowSight(gunGroup, 0, 0.056, zTip + 0.025, acc);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.026, -0.075);
  } else if (modelId === "lmg") {
    topY = 0.070;
    zTip = -0.56 + dL;
    gripPos = [0, -0.078, 0.05];
    restHand.set(-0.032, -0.046, -0.28);
    magAnchor.set(-0.012, -0.084, -0.14);
    boltAnchor.set(-0.044, 0.042, -0.08);

    addBox(gunGroup, 0.072, 0.094, 0.30, bMain, [0, 0.020, -0.06], { metalness: 0.55, roughness: 0.42 });
    addRail(gunGroup, -0.19, 0.07, 0.067, 0.028);
    addBox(gunGroup, 0.064, 0.072, 0.20, bDark, [0, 0.014, -0.29], { metalness: 0.5 });
    addHandguardVents(gunGroup, -0.38, -0.21, 0.020, 0.032);
    addBox(gunGroup, 0.030, 0.030, 0.18, 0x334155, [0, 0.024, -0.47], { metalness: 0.72 });
    addMuzzleBrake(gunGroup, zTip, 0.024, 0.020);
    addBox(gunGroup, 0.054, 0.088, 0.15, fDark, [0, 0.002, 0.16], { roughness: 0.78 });
    addBox(gunGroup, 0.038, 0.102, 0.054, 0x1e293b, [0, -0.068, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.012, -0.026);
    // 動態槍機
    addBox(boltGroup, 0.016, 0.026, 0.064, 0xcbd5e1, [0.034, 0.036, -0.07], { metalness: 0.85 });
    addBox(boltGroup, 0.028, 0.012, 0.016, 0x94a3b8, [-0.044, 0.042, -0.08], { metalness: 0.75 });
    gunGroup.add(boltGroup);
    // 彈鏈盒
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
    // 摺疊兩腳架
    addBox(gunGroup, 0.056, 0.020, 0.09, 0x1e293b, [0, -0.024, -0.38], { metalness: 0.6 });
    addBox(gunGroup, 0.042, 0.084, 0.16, fDark, [0, -0.004, 0.16], { roughness: 0.76 });
    addBox(gunGroup, 0.034, 0.095, 0.050, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.010, -0.022);
    // 栓動拉機柄
    addBox(boltGroup, 0.016, 0.022, 0.054, 0xe2e8f0, [0.024, 0.024, -0.06], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.036, 0.012, 0.012, 0xcbd5e1, [0.034, 0.026, -0.01], { metalness: 0.85 });
    addBox(boltGroup, 0.018, 0.018, 0.018, 0x94a3b8, [0.052, 0.024, -0.01], { metalness: 0.85 });
    gunGroup.add(boltGroup);
    // 預設 4x 狙擊鏡（未裝額外瞄具時顯示）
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
    topY = 0.088;
    zTip = -0.46;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.058, -0.28);
    magAnchor.set(-0.02, 0.01, -0.14);
    boltAnchor.set(-0.04, 0.04, -0.14);
    hasMag = false;

    addBox(gunGroup, 0.056, 0.076, 0.16, fMain, [0, 0.012, 0.02], { roughness: 0.68 });
    addBox(gunGroup, 0.118, 0.118, 0.16, 0x334155, [0, 0.016, -0.14], { metalness: 0.55, roughness: 0.4 });
    addBox(gunGroup, 0.122, 0.068, 0.13, 0xeab308, [0, 0.016, -0.14], { metalness: 0.65, roughness: 0.35 });
    addBox(gunGroup, 0.058, 0.058, 0.24, 0x475569, [0, 0.024, -0.34], { metalness: 0.65 });
    addBox(gunGroup, 0.064, 0.064, 0.024, 0x1e293b, [0, 0.024, -0.455], { metalness: 0.7 });
    addBox(gunGroup, 0.028, 0.082, 0.032, 0x1e293b, [0, -0.048, -0.28], { roughness: 0.8 });
    addBox(gunGroup, 0.042, 0.068, 0.14, 0x334155, [0, 0.004, 0.16], { roughness: 0.75 });
    addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.008, -0.022);
    addBox(gunGroup, 0.038, 0.034, 0.08, 0x475569, [0, 0.092, -0.14], { metalness: 0.55 });
    addGlowSight(gunGroup, 0, 0.094, -0.14, 0xef4444);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.068, 0.020, -0.14);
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
    // 紅色反裝甲彈頭
    addBox(gunGroup, 0.072, 0.072, 0.096, 0xdc2626, [0, 0.026, -0.50], { roughness: 0.4, metalness: 0.3 });
    addBox(gunGroup, 0.076, 0.076, 0.018, 0xfde047, [0, 0.026, -0.49], { roughness: 0.35 });
    // 側面光學瞄具
    addBox(gunGroup, 0.036, 0.052, 0.11, 0x334155, [-0.068, 0.044, -0.12], { metalness: 0.6 });
    addBox(gunGroup, 0.024, 0.032, 0.008, 0x38bdf8, [-0.068, 0.044, -0.062], { emissive: 0x0284c7, emissiveIntensity: 0.9 });
    addBox(gunGroup, 0.034, 0.088, 0.046, 0x1e293b, [0, -0.056, -0.18], { roughness: 0.82 });
    addBox(gunGroup, 0.036, 0.092, 0.048, 0x1e293b, [0, -0.058, 0.04], { roughness: 0.82 }, [0.16, 0, 0]);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0, 0.026, 0.25);
  } else {
    // rifle（M4A1 / AK / Bullpup / SCAR）
    const isAk = up === "A02" || up === "A03" || arch === 1;
    const isBullpup = up === "A08" || up === "A09" || arch === 2;
    const isScar = up.startsWith("B") || arch === 3;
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
      // M4A1 / SCAR 雙層上下機匣＋戰術魚骨護木
      addBox(gunGroup, 0.056, 0.046, 0.27, bMain, [0, 0.030, -0.05], { metalness: 0.55, roughness: 0.38 });
      addBox(gunGroup, 0.050, 0.036, 0.25, bDark, [0, -0.010, -0.05], { metalness: 0.45, roughness: 0.5 });
      addBox(gunGroup, 0.044, 0.030, 0.074, bDark, [0, -0.034, -0.14], { metalness: 0.45 });
      addBox(gunGroup, 0.048, 0.060, 0.20, fMain, [0, 0.018, -0.28], { roughness: 0.62 });
      addHandguardVents(gunGroup, -0.37, -0.20, 0.020, 0.025);
      addRail(gunGroup, -0.37, 0.07, isScar ? 0.055 : 0.052, 0.024);
      addBox(gunGroup, 0.022, 0.022, 0.17, 0x334155, [0, 0.020, -0.46], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.020, 0.016);
      // 緩衝管＋伸縮槍托
      addBox(gunGroup, 0.028, 0.028, 0.14, 0x334155, [0, 0.024, 0.14], { metalness: 0.6 });
      addBox(gunGroup, 0.044, 0.088, 0.11, fDark, [0, -0.002, 0.21], { roughness: 0.76 });
      addBox(gunGroup, 0.034, 0.096, 0.048, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    }

    addTriggerGuard(gunGroup, isBullpup ? -0.10 : -0.01, -0.024);
    // 動態槍機＋拉機柄
    addBox(boltGroup, 0.014, 0.022, 0.062, 0xcbd5e1, [0.025, 0.028, -0.075], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.030, 0.010, 0.014, 0x94a3b8, [-0.034, 0.036, isBullpup ? -0.14 : -0.05], { metalness: 0.75 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.026, 0.024, 0.020, 0x334155, [0, topY + 0.018, 0.03]);
      addBox(gunGroup, 0.016, 0.034, 0.016, 0x334155, [0, 0.056, -0.39]);
      addGlowSight(gunGroup, 0, 0.076, -0.39, acc);
    }

    // 動態彈匣（含加強肋條與底板）
    const magCol = isAk ? 0x78350f : 0x334155;
    addBox(magGroup, 0.032, 0.140, 0.062, magCol, [0, -0.012, 0], { roughness: 0.62, metalness: 0.35 }, [-0.14, 0, 0]);
    addBox(magGroup, 0.036, 0.016, 0.068, 0x475569, [0, -0.082, -0.012], { metalness: 0.5 });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);

    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.030, -0.075);
  }

  const finalTip = addAttachments3D(gunGroup, magGroup, modelId, equippedMods, zTip, topY) ?? zTip;
  muzzleAnchor.position.set(0, 0.022, finalTip - 0.02);
  flashMesh.position.copy(muzzleAnchor.position);
  gunGroup.add(muzzleAnchor);
  gunGroup.add(ejectAnchor);
  gunGroup.add(flashMesh);

  // 建立左手關節組（掛在 gunGroup 內，確保手與槍身同步傾斜）
  const leftHandData = buildArticulatedLeftHand(gunGroup);
  // 預先放一顆霰彈殼／榴彈／火箭頭在左手殼槽中（換彈時才顯示）
  if (modelId === "shotgun") {
    addBox(leftHandData.shellHolder, 0.018, 0.018, 0.048, 0xef4444, [0, 0.024, -0.015], { roughness: 0.4 });
    addBox(leftHandData.shellHolder, 0.019, 0.019, 0.016, 0xfacc15, [0, 0.024, 0.016], { metalness: 0.85 });
  } else if (modelId === "gl") {
    addBox(leftHandData.shellHolder, 0.036, 0.036, 0.072, 0xeab308, [0, 0.026, -0.01], { metalness: 0.65 });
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
    muzzleAnchor,
    ejectAnchor,
    flashMesh,
    leftHandData,
    anchors: { restHand, magAnchor, boltAnchor, shoulderPos, hasMag, topMag },
    isPump: isPumpShotgunId(modelId, rawWeaponId),
    modelId,
  };
}

function getOrCreateRig(modelId, rawWeaponId, equippedMods) {
  const uidKey = rawWeaponId || modelId;
  const key = `${modelId}__${uidKey}__${makeModSignature(equippedMods)}`;
  if (rigCache.has(key)) return { key, rig: rigCache.get(key) };

  if (rigCache.size >= MAX_RIG_CACHE) {
    const oldestKey = rigCache.keys().next().value;
    if (oldestKey) rigCache.delete(oldestKey);
  }
  const rig = createWeaponRig(modelId, uidKey, equippedMods);
  rigCache.set(key, rig);
  return { key, rig };
}

// ── 完整分段換彈動畫（雙手關節＋彈匣插拔＋拉柄上膛） ──
function applyReloadAnimation(rig, reloadProg, now, pumpSlide) {
  const { gunGroup, magGroup, pumpGroup, boltGroup, leftHandData, anchors, isPump, modelId } = rig;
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

  // 1) 槍身自然傾斜，讓玩家清楚看見左手換彈與拉柄動作
  let gunDipY = 0;
  let gunRotX = 0;
  let gunRotZ = 0;
  let gunRotY = 0;
  let hx = rest.x, hy = rest.y, hz = rest.z;

  if (isPump || (modelId === "shotgun" && !anchors.hasMag)) {
    const tiltIn = p < 0.14 ? p / 0.14 : (p > 0.90 ? (1 - p) / 0.10 : 1);
    gunDipY = -tiltIn * 0.045;
    gunRotX = tiltIn * 0.18;
    gunRotZ = tiltIn * 0.36;
    gunRotY = tiltIn * 0.18;

    if (p < 0.14) {
      const t = p / 0.14;
      hx = lerp(rest.x, -0.01, t);
      hy = lerp(rest.y, -0.18, t);
      hz = lerp(rest.z, -0.06, t);
    } else if (p < 0.78) {
      // 配合 0.48s 逐發裝填週期，左手反覆將紅金霰彈殼推入下方進彈口
      const sub = (now % 480) / 480;
      if (sub < 0.58) {
        const t = sub / 0.58;
        hx = lerp(-0.04, 0.0, t);
        hy = lerp(-0.22, -0.036, t);
        hz = lerp(-0.04, -0.08, t);
      } else {
        const t = (sub - 0.58) / 0.42;
        hx = lerp(0.0, -0.04, t);
        hy = lerp(-0.036, -0.22, t);
        hz = lerp(-0.08, -0.04, t);
      }
      leftHandData.shellHolder.visible = sub < 0.62;
    } else if (p < 0.94) {
      // 最後一發裝完：左手回護木前後泵動上膛
      const s = Math.sin(((p - 0.78) / 0.16) * Math.PI);
      pumpGroup.position.z = s * 0.085;
      boltGroup.position.z = s * 0.055;
      hx = rest.x;
      hy = rest.y;
      hz = rest.z + s * 0.085;
    } else {
      hx = rest.x; hy = rest.y; hz = rest.z;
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
    // 彈匣槍械（步槍／衝鋒／狙擊／機槍／手槍／自動霰彈）
    const wave = Math.sin(p * Math.PI);
    const slapKick = (p >= 0.66 && p <= 0.74) ? Math.sin(((p - 0.66) / 0.08) * Math.PI) : 0;
    const boltKick = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;

    gunDipY = -wave * 0.055 + slapKick * 0.022;
    gunRotX = wave * 0.20 + slapKick * 0.08;
    gunRotZ = wave * 0.34 - boltKick * 0.10;
    gunRotY = wave * 0.24;

    const dir = anchors.topMag ? 1 : -1;
    if (p < 0.14) {
      // 階段 1：左手離開護木，伸向彈匣
      const t = p / 0.14;
      hx = lerp(rest.x, magA.x - 0.02, t);
      hy = lerp(rest.y, magA.y, t);
      hz = lerp(rest.z, magA.z, t);
    } else if (p < 0.36) {
      // 階段 2：握住舊彈匣向下拔出（P90 向上拔出）
      const t = (p - 0.14) / 0.22;
      const moveY = dir * t * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + t * 0.03);
      magGroup.rotation.z = t * 0.25;
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + t * 0.03;
    } else if (p < 0.46) {
      // 階段 3：丟棄舊彈匣（彈匣井明顯變空），左手下探取新彈匣
      magGroup.visible = false;
      const t = (p - 0.36) / 0.10;
      hx = magA.x - 0.03;
      hy = magA.y + dir * (0.24 + Math.sin(t * Math.PI) * 0.05);
      hz = magA.z + 0.04;
    } else if (p < 0.70) {
      // 階段 4：左手拿著新彈匣向上推入彈匣井並拍緊
      const t = (p - 0.46) / 0.24;
      const ease = 1 - Math.pow(1 - t, 2);
      const moveY = dir * (1 - ease) * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + (1 - ease) * 0.03);
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + (1 - ease) * 0.03;
    } else if (p < 0.78) {
      // 階段 5：左手移至拉機柄／手槍滑套
      const t = (p - 0.70) / 0.08;
      hx = lerp(magA.x - 0.02, boltA.x, t);
      hy = lerp(magA.y, boltA.y, t);
      hz = lerp(magA.z, boltA.z, t);
    } else if (p < 0.92) {
      // 階段 6：向後拉動拉機柄／滑套上膛再釋放
      const pull = Math.sin(((p - 0.78) / 0.14) * Math.PI);
      boltGroup.position.z = pull * 0.075;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.075;
    } else {
      // 階段 7：左手流暢回到護木握持位置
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
  cw, ch, now, modelId, rawWeaponId = "", equippedMods = null, zoom = 1,
  reloadingUntil = 0, reloadMs = 1500, equipUntil = 0, equipMs = 600,
  actionHide = 0, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, recoil = 0,
  flashActive = false, flashStyle = "tactical", pumpSlide = 0,
}) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) {
    return { rendered: false, muzzleScreen: null, ejectScreen: null };
  }

  const { vmRoot } = getScene3D();
  const drawGun = !hidden && zoom <= 1 && actionHide < 0.96;

  if (!drawGun) {
    if (activeRig) activeRig.root.visible = false;
    renderScene3D(cw, ch);
    return { rendered: true, muzzleScreen: null, ejectScreen: null };
  }

  const { key, rig } = getOrCreateRig(modelId, rawWeaponId, equippedMods);
  if (activeCacheKey !== key) {
    if (activeRig && activeRig.root.parent === vmRoot) vmRoot.remove(activeRig.root);
    vmRoot.add(rig.root);
    activeRig = rig;
    activeCacheKey = key;
  }
  rig.root.visible = true;

  // 橫直屏自然持槍基準（橫屏收斂於右下方，直屏居中偏右，絕不擋準心）
  const isLandscape = cw > ch;
  const baseX = isLandscape ? (riotActive ? 0.30 : 0.27) : (riotActive ? 0.25 : 0.21);
  const baseY = isLandscape ? (riotActive ? -0.22 : -0.21) : (riotActive ? -0.25 : -0.24);
  const baseZ = isLandscape ? -0.52 : -0.56;

  const tSec = now * 0.0022;
  const sw = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
  const swayX = Math.cos(tSec) * 0.006 * sw;
  const swayY = Math.sin(tSec * 2) * 0.006 * sw;

  let equipDipY = 0;
  let equipRotX = 0;
  if (equipUntil > now && equipMs > 0) {
    const ep = clamp01(1 - (equipUntil - now) / equipMs);
    const ease = 1 - Math.pow(1 - ep, 3);
    equipDipY = -(1 - ease) * 0.26;
    equipRotX = -(1 - ease) * 0.55;
  }

  const rec = clamp01(recoil);
  const recZ = rec * (modelId === "shotgun" || modelId === "sniper" || modelId === "rocket" ? 0.075 : 0.042);
  const recPitch = rec * (modelId === "shotgun" || modelId === "sniper" ? 0.14 : 0.075);

  rig.root.position.set(
    (leftHand ? -1 : 1) * (baseX + swayX),
    baseY + swayY + equipDipY - actionHide * 0.32,
    baseZ + recZ
  );
  rig.root.scale.set(leftHand ? -1 : 1, 1, 1);

  // 基礎持槍角度（槍口微微收向中央準心）
  rig.gunGroup.position.set(0, 0, 0);
  rig.gunGroup.rotation.set(
    0.04 + equipRotX + recPitch - actionHide * 0.45,
    isLandscape ? 0.12 : 0.10,
    0
  );

  // 槍口火光（消音器縮小、重砲放大）
  rig.flashMesh.visible = Boolean(flashActive && !THROWABLE_IDS.has(modelId));
  if (rig.flashMesh.visible) {
    const fSc = flashStyle === "suppressed" ? 0.42 : (flashStyle === "heavy" ? 1.35 : 0.95);
    rig.flashMesh.scale.set(fSc, fSc, fSc);
    rig.flashMesh.rotation.z = (now * 0.05) % Math.PI;
  }

  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  if (isReloading) {
    const prog = clamp01(1 - (reloadingUntil - now) / reloadMs);
    applyReloadAnimation(rig, prog, now, pumpSlide);
  } else {
    // 非換彈：彈匣歸位、開火時槍機／滑套真實後座、泵動霰彈槍護木＋左手前後滑動
    rig.magGroup.visible = true;
    rig.magGroup.position.copy(rig.anchors.magAnchor);
    rig.magGroup.rotation.set(0, 0, 0);

    const ps = rig.isPump ? clamp01(pumpSlide) : 0;
    rig.pumpGroup.position.set(0, 0, ps * 0.085);
    rig.boltGroup.position.set(0, 0, Math.max(rec * 0.045, ps * 0.055));

    const showLeft = !THROWABLE_IDS.has(modelId) && !(modelId === "pistol" && riotActive);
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
