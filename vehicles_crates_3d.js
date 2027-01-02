// ==========================================================
// GLOBAL AR HUNT V12 - 3D 全 7 種敵軍載具與軍規戰利品箱系統 (vehicles_crates_3d.js)
// 1. 完整支援 7 種 3D 載具：悍馬車(humvee)、武裝皮卡(pickup)、無人戰車(ugv)、裝甲車(apc)、機砲步戰車(ifv)、武裝直升機(heli)、主戰坦克(tank)
// 2. 版本對齊 V11.5，修正蓄力火光縮放未歸位、非有限座標防護，並支援戰利品箱室內樓層差與戶外 DEM 高程差對齊
// 3. 完整保留雙層裝甲板剝落、武裝直升機旋翼高速旋轉、連射十字火光、主砲蓄力後座與道路任務金色信標
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=12.0";
import { spawnSmokeOrFirePuff3D, spawnExplosion3D } from "./projectiles_3d.js?v=12.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

const CRATE_TIER_STYLES = {
  1: { body: 0x475569, lid: 0x64748b, trim: 0x1e293b, glow: 0xd1d5db },
  2: { body: 0x365314, lid: 0x4d7c0f, trim: 0x1a2e05, glow: 0x4ade80 },
  3: { body: 0x1e3a8a, lid: 0x2563eb, trim: 0x172554, glow: 0x60a5fa },
  4: { body: 0x4c1d95, lid: 0x6d28d9, trim: 0x2e1065, glow: 0xc084fc },
  5: { body: 0x78350f, lid: 0xb45309, trim: 0x451a03, glow: 0xfbbf24 },
};

const VALID_VEHICLE_KINDS = new Set(["motorcycle", "car", "humvee", "pickup", "ugv", "apc", "ifv", "heli", "tank", "taxi"]);
const RAPID_FIRE_KINDS = new Set(["humvee", "pickup", "ugv", "ifv", "apc", "heli"]);

const vehiclePool = new Map();
const cratePool = new Map();

const CYL_CACHE = new Map();
function getUnitCyl(segs = 10) {
  if (CYL_CACHE.has(segs)) return CYL_CACHE.get(segs);
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, segs);
  CYL_CACHE.set(segs, g);
  return g;
}

const TAPER_CACHE = new Map();
function getTaperCyl(topRatio = 0.55, segs = 8) {
  const key = `${topRatio}_${segs}`;
  if (TAPER_CACHE.has(key)) return TAPER_CACHE.get(key);
  const g = new THREE.CylinderGeometry(0.5 * topRatio, 0.5, 1, segs);
  TAPER_CACHE.set(key, g);
  return g;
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

function addCyl(parent, radius, len, color, pos = null, opts = null, rot = null, segs = 10) {
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || {});
  const mesh = new THREE.Mesh(getUnitCyl(segs), mat);
  mesh.scale.set(radius * 2, len, radius * 2);
  if (pos) mesh.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(mesh);
  return mesh;
}

function addTaper(parent, rBot, rTop, len, color, pos = null, opts = null, rot = null, segs = 8) {
  const ratio = Math.max(0.05, Math.min(2.5, rTop / Math.max(0.01, rBot)));
  const qRatio = Math.round(ratio * 20) / 20;
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || {});
  const mesh = new THREE.Mesh(getTaperCyl(qRatio, segs), mat);
  mesh.scale.set(rBot * 2, len, rBot * 2);
  if (pos) mesh.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(mesh);
  return mesh;
}

function addWheel(parent, x, y, z, radius, width, rimColor = 0x525861, wheelList = null, isFront = false) {
  // 外層轉向樞軸（前輪轉向用）＋內層滾動軸（車輪隨車速真實滾動）
  const steerPivot = new THREE.Group();
  steerPivot.position.set(x, y, z);
  parent.add(steerPivot);

  const spinGroup = new THREE.Group();
  steerPivot.add(spinGroup);

  addCyl(spinGroup, radius, width, 0x16191e, [0, 0, 0], { roughness: 0.94, metalness: 0.08 }, [0, 0, Math.PI * 0.5], 12);
  addCyl(spinGroup, radius * 0.58, width + 0.028, rimColor, [0, 0, 0], { roughness: 0.52, metalness: 0.48 }, [0, 0, Math.PI * 0.5], 8);
  addCyl(spinGroup, radius * 0.24, width + 0.055, 0x262b33, [0, 0, 0], { roughness: 0.58, metalness: 0.55 }, [0, 0, Math.PI * 0.5], 6);
  // 輪輻視覺標記，確保車輪滾動肉眼清晰可見
  addPart(spinGroup, width + 0.04, radius * 1.05, radius * 0.14, rimColor, [0, 0, 0], { roughness: 0.5, metalness: 0.5 });

  if (Array.isArray(wheelList)) {
    wheelList.push({ steerPivot, spinGroup, isFront });
  }
  return { steerPivot, spinGroup };
}

function addTrackUnit(parent, sideX, length, height, width, wheelCount, hullCol = 0x454a40) {
  const darkRubber = { roughness: 0.94, metalness: 0.14 };
  const darkMetal = { roughness: 0.54, metalness: 0.56 };
  const halfL = length * 0.5;
  const rWheel = height * 0.38;
  // 上下履帶本體＋前後導輪斜面包覆
  addPart(parent, width, 0.11, length - 0.32, 0x17191d, [sideX, height - 0.06, 0], darkRubber);
  addPart(parent, width, 0.11, length - 0.48, 0x17191d, [sideX, 0.06, 0], darkRubber);
  addPart(parent, width * 0.88, height * 0.56, length - 0.36, 0x20242a, [sideX, height * 0.48, 0], darkMetal);
  // 前後主動輪／誘導輪（高置切角呈現真實戰車履帶輪廓）
  addCyl(parent, rWheel * 0.92, width + 0.04, 0x3a4048, [sideX, height * 0.56, -halfL + 0.24], darkMetal, [0, 0, Math.PI * 0.5], 10);
  addCyl(parent, rWheel * 0.92, width + 0.04, 0x3a4048, [sideX, height * 0.56, halfL - 0.24], darkMetal, [0, 0, Math.PI * 0.5], 10);
  addPart(parent, width, 0.10, 0.56, 0x17191d, [sideX, height * 0.34, -halfL + 0.18], darkRubber, [0.78, 0, 0]);
  addPart(parent, width, 0.10, 0.56, 0x17191d, [sideX, height * 0.34, halfL - 0.18], darkRubber, [-0.78, 0, 0]);
  // 底部負重輪陣列
  const span = length - 1.15;
  for (let i = 0; i < wheelCount; i++) {
    const wz = -span * 0.5 + (wheelCount > 1 ? (i / (wheelCount - 1)) * span : 0);
    addCyl(parent, rWheel, width + 0.05, 0x14161a, [sideX, rWheel + 0.03, wz], darkRubber, [0, 0, Math.PI * 0.5], 10);
    addCyl(parent, rWheel * 0.62, width + 0.075, hullCol, [sideX, rWheel + 0.03, wz], darkMetal, [0, 0, Math.PI * 0.5], 8);
  }
}

function lerpAngle(cur, target, alpha) {
  const diff = ((target - cur + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return cur + diff * alpha;
}

function buildCrossMuzzleFlash(parent, pos, scale = 1.0) {
  const g = new THREE.Group();
  g.position.set(pos[0], pos[1], pos[2]);
  addPart(g, 0.34 * scale, 0.07 * scale, 0.07 * scale, 0xfb923c, [0, 0, -0.04], { emissive: 0xf97316, emissiveIntensity: 2.6, transparent: true, opacity: 0.92 });
  addPart(g, 0.07 * scale, 0.34 * scale, 0.07 * scale, 0xfb923c, [0, 0, -0.04], { emissive: 0xf97316, emissiveIntensity: 2.6, transparent: true, opacity: 0.92 });
  addPart(g, 0.14 * scale, 0.14 * scale, 0.18 * scale, 0xfef08a, [0, 0, -0.06], { emissive: 0xfef08a, emissiveIntensity: 3.0, transparent: true, opacity: 0.96 });
  g.visible = false;
  parent.add(g);
  return g;
}

// 低面數軍事乘員 3D 人物模型（暴露機槍位／貨斗機槍／機車騎士顯示，封閉艙位自動隱藏）
function createCrewOperator3D({ pose = "gunner", uniformHex = 0x4b553b } = {}) {
  const g = new THREE.Group();
  const uniMat = { roughness: 0.84, metalness: 0.08 };
  const vestMat = { roughness: 0.78, metalness: 0.14 };
  const skinMat = { roughness: 0.72, metalness: 0.04 };
  const gearMat = { roughness: 0.56, metalness: 0.34 };

  // 軀幹＋戰術背心＋護肩
  addPart(g, 0.38, 0.46, 0.22, uniformHex, [0, 0.42, 0], uniMat);
  addPart(g, 0.40, 0.36, 0.26, 0x2f3529, [0, 0.44, -0.01], vestMat);
  addPart(g, 0.26, 0.14, 0.07, 0x3b4232, [0, 0.38, -0.15], vestMat);

  // 頭部＋戰術頭盔＋護目鏡
  addPart(g, 0.22, 0.22, 0.22, 0xd9b38c, [0, 0.78, -0.01], skinMat);
  addPart(g, 0.27, 0.15, 0.28, 0x343b2c, [0, 0.87, 0.01], gearMat);
  addPart(g, 0.21, 0.065, 0.05, 0x0f172a, [0, 0.80, -0.12], { roughness: 0.2, metalness: 0.65 });

  // 雙臂（機槍握持姿勢或機車扶把姿勢）
  const armPitch = pose === "rider" ? 0.62 : 0.86;
  for (const side of [-1, 1]) {
    addPart(g, 0.11, 0.34, 0.11, uniformHex, [side * 0.22, 0.50, -0.16], uniMat, [armPitch, 0, side * 0.14]);
    addPart(g, 0.09, 0.09, 0.09, 0x1e2228, [side * 0.16, 0.54, -0.34], gearMat);
  }

  // 下半身（機車騎士或貨斗站立姿勢）
  if (pose === "rider") {
    for (const side of [-1, 1]) {
      addPart(g, 0.14, 0.38, 0.15, 0x343b30, [side * 0.14, 0.10, -0.08], uniMat, [-0.45, 0, 0]);
      addPart(g, 0.12, 0.34, 0.13, 0x1c2026, [side * 0.15, -0.16, -0.02], gearMat, [0.35, 0, 0]);
    }
  } else {
    for (const side of [-1, 1]) {
      addPart(g, 0.15, 0.36, 0.16, 0x343b30, [side * 0.10, 0.05, 0.02], uniMat);
    }
  }

  g.visible = false;
  return g;
}

// 裝甲載具車頂獨立 2 號機槍架（完全獨立於主砲塔旋轉與仰俯，附帶可縮艙 3D 機槍手與獨立槍口火光）
function buildRoofPintleMount(parent, mountPos) {
  const darkMetal = { roughness: 0.52, metalness: 0.58 };
  const matteOlive = { roughness: 0.80, metalness: 0.22 };

  const pintleGroup = new THREE.Group();
  pintleGroup.position.set(mountPos[0], mountPos[1], mountPos[2]);
  parent.add(pintleGroup);

  // 獨立旋轉機槍環與護盾支架
  addCyl(pintleGroup, 0.30, 0.12, 0x2a2f28, [0, 0.04, 0], darkMetal, null, 10);
  addPart(pintleGroup, 0.44, 0.30, 0.05, 0x3f4636, [0, 0.24, -0.26], matteOlive);

  const pintleBarrel = new THREE.Group();
  pintleBarrel.position.set(0, 0.30, -0.22);
  pintleGroup.add(pintleBarrel);
  addPart(pintleBarrel, 0.12, 0.14, 0.44, 0x1a1e24, [0, 0, -0.06], darkMetal);
  addPart(pintleBarrel, 0.14, 0.18, 0.20, 0x3f5422, [-0.14, -0.03, -0.04], matteOlive);
  addCyl(pintleBarrel, 0.032, 0.96, 0x3f4650, [0, 0.02, -0.68], { roughness: 0.42, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  const pintleFlash = buildCrossMuzzleFlash(pintleBarrel, [0, 0.02, -1.18], 0.88);

  const crewMesh = createCrewOperator3D({ pose: "gunner" });
  crewMesh.position.set(0, -0.18, 0.18);
  crewMesh.userData.baseY = -0.18;
  pintleGroup.add(crewMesh);

  return { pintleGroup, pintleBarrel, pintleFlash, crewMesh };
}

function disposeRigIfOwned(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (!obj || !obj.isMesh) return;
    if (obj.geometry && obj.geometry !== UNIT_BOX && obj.userData?.ownedGeom) {
      try { obj.geometry.dispose(); } catch (_) {}
    }
    if (obj.material && obj.userData?.ownedMat) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        try { m.map?.dispose?.(); m.dispose?.(); } catch (_) {}
      }
    }
  });
}

// ── 1) 建立 3D M1151 裝甲悍馬突擊車（Humvee） ──
function createHumveeRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  const wheels = [];
  root.add(hull);

  const matteOlive = { roughness: 0.84, metalness: 0.14 };
  const oliveShade = { roughness: 0.88, metalness: 0.12 };
  const darkMetal = { roughness: 0.60, metalness: 0.48 };
  const glassMat = { roughness: 0.24, metalness: 0.35, emissive: 0x162b3a, emissiveIntensity: 0.22 };

  const wheelZ = [-1.34, 1.26];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addWheel(hull, side * 1.04, 0.43, wz, 0.43, 0.38, 0x4b5342, wheels, wz < 0);
      addPart(hull, 0.36, 0.09, 0.86, 0x3a4131, [side * 1.02, 0.95, wz], oliveShade);
      addPart(hull, 0.36, 0.08, 0.32, 0x3a4131, [side * 1.02, 0.83, wz - 0.50], oliveShade, [-0.62, 0, 0]);
      addPart(hull, 0.36, 0.08, 0.32, 0x3a4131, [side * 1.02, 0.83, wz + 0.50], oliveShade, [0.62, 0, 0]);
    }
    addPart(hull, 0.18, 0.08, 1.72, 0x22262b, [side * 1.00, 0.48, -0.04], darkMetal);
    addPart(hull, 0.18, 0.14, 0.10, 0x22262b, [side * 1.02, 1.32, -0.68], darkMetal);
    addPart(hull, 0.04, 0.05, 0.16, 0x1b1f23, [side * 0.95, 1.02, -0.22], darkMetal);
    addPart(hull, 0.04, 0.05, 0.16, 0x1b1f23, [side * 0.95, 1.02, 0.54], darkMetal);
  }

  // 主車身與向前下斜引擎蓋（rotation.x < 0 確保前緣低於後緣）
  addPart(hull, 1.92, 0.52, 3.88, 0x5c6449, [0, 0.72, 0.02], matteOlive);
  addPart(hull, 1.64, 0.24, 1.24, 0x505840, [0, 1.02, -1.26], matteOlive, [-0.08, 0, 0]);
  addPart(hull, 1.08, 0.06, 0.52, 0x262b22, [0, 1.15, -1.22], darkMetal);
  addPart(hull, 1.56, 0.36, 0.10, 0x1c2024, [0, 0.78, -1.94], darkMetal);
  for (let gx = -0.52; gx <= 0.52; gx += 0.26) {
    addPart(hull, 0.05, 0.34, 0.12, 0x3b4232, [gx, 0.78, -1.96], matteOlive);
  }
  addPart(hull, 2.04, 0.22, 0.24, 0x1b1f23, [0, 0.56, -2.04], darkMetal);
  addPart(hull, 0.10, 0.48, 0.08, 0x1b1f23, [-0.54, 0.84, -2.08], darkMetal);
  addPart(hull, 0.10, 0.48, 0.08, 0x1b1f23, [0.54, 0.84, -2.08], darkMetal);
  addPart(hull, 1.18, 0.08, 0.08, 0x1b1f23, [0, 1.04, -2.08], darkMetal);
  addCyl(hull, 0.11, 0.08, 0xfef3c7, [-0.68, 0.82, -1.96], { emissive: 0xfde047, emissiveIntensity: 0.95 }, [Math.PI * 0.5, 0, 0], 10);
  addCyl(hull, 0.11, 0.08, 0xfef3c7, [0.68, 0.82, -1.96], { emissive: 0xfde047, emissiveIntensity: 0.95 }, [Math.PI * 0.5, 0, 0], 10);
  addPart(hull, 0.22, 0.10, 0.08, 0xef4444, [-0.74, 0.80, 1.96], { emissive: 0xef4444, emissiveIntensity: 1.0 });
  addPart(hull, 0.22, 0.10, 0.08, 0xef4444, [0.74, 0.80, 1.96], { emissive: 0xef4444, emissiveIntensity: 1.0 });

  // 雕塑座艙（獨立車頂板＋後掠防彈前窗柱）
  addPart(hull, 1.78, 0.10, 1.78, 0x4f573f, [0, 1.62, 0.14], matteOlive);
  addPart(hull, 1.74, 0.54, 1.70, 0x162430, [0, 1.29, 0.14], glassMat);
  for (const side of [-1, 1]) {
    addPart(hull, 0.10, 0.62, 0.10, 0x4c543c, [side * 0.86, 1.29, -0.72], matteOlive, [0.22, 0, 0]);
    addPart(hull, 0.10, 0.58, 0.14, 0x4c543c, [side * 0.86, 1.29, 0.12], matteOlive);
    addPart(hull, 0.10, 0.58, 0.16, 0x4c543c, [side * 0.86, 1.29, 0.96], matteOlive);
  }
  addPart(hull, 0.09, 0.56, 0.10, 0x4c543c, [0, 1.29, -0.73], matteOlive, [0.22, 0, 0]);
  addCyl(hull, 0.055, 0.92, 0x22262b, [0.94, 1.38, -0.78], darkMetal, null, 8);
  addPart(hull, 1.76, 0.44, 1.02, 0x485039, [0, 1.20, 1.40], matteOlive, [0.46, 0, 0]);
  addCyl(hull, 0.38, 0.24, 0x16191e, [0, 0.86, 2.04], { roughness: 0.94 }, [Math.PI * 0.5, 0, 0], 10);
  addCyl(hull, 0.20, 0.27, 0x4b5342, [0, 0.86, 2.04], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  addPart(hull, 0.024, 1.45, 0.024, 0x94a3b8, [-0.82, 1.98, 1.72], darkMetal);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.10, 0.52, 1.76, 0x3b4232, [side * 0.98, 1.00, 0.16], { roughness: 0.78, metalness: 0.28 });
  }
  addPart(armorGroup, 1.82, 0.20, 0.16, 0x333a2d, [0, 0.94, -1.98], darkMetal);
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.66, 0.12);
  hull.add(turret);
  addCyl(turret, 0.46, 0.14, 0x31372c, [0, 0.07, 0], darkMetal, null, 12);
  addPart(turret, 0.68, 0.48, 0.07, 0x454d38, [0, 0.34, -0.38], matteOlive);
  addPart(turret, 0.07, 0.44, 0.42, 0x3a4130, [-0.40, 0.32, -0.18], matteOlive, [0, 0.36, 0]);
  addPart(turret, 0.07, 0.44, 0.42, 0x3a4130, [0.40, 0.32, -0.18], matteOlive, [0, -0.36, 0]);
  addPart(turret, 0.56, 0.38, 0.07, 0x3a4130, [0, 0.30, 0.36], matteOlive);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.42, -0.36);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.15, 0.17, 0.54, 0x1e2228, [0, 0, -0.04], darkMetal);
  addPart(barrelGroup, 0.18, 0.22, 0.24, 0x3f5422, [-0.18, -0.04, -0.02], matteOlive);
  addCyl(barrelGroup, 0.042, 1.12, 0x3f4650, [0, 0.02, -0.78], { roughness: 0.44, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.02, -1.36], 1.05);
  const crewMesh = createCrewOperator3D({ pose: "gunner" });
  crewMesh.position.set(0, -0.10, 0.08);
  crewMesh.userData.baseY = -0.10;
  turret.add(crewMesh);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wheels, crewMesh,
    turretIsPintle: true,
    curHullYaw: null, curTurretYaw: null, kind: "humvee", barrelBaseZ: -0.36,
  };
}

// ── 2) 建立 3D 戰術武裝皮卡（Pickup） ──
function createPickupRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  const wheels = [];
  root.add(hull);

  const matteBody = { roughness: 0.78, metalness: 0.18 };
  const bodyShade = { roughness: 0.84, metalness: 0.15 };
  const darkMetal = { roughness: 0.60, metalness: 0.48 };
  const glassMat = { roughness: 0.24, metalness: 0.34, emissive: 0x162b3a, emissiveIntensity: 0.22 };

  const wheelZ = [-1.32, 1.18];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addWheel(hull, side * 0.92, 0.39, wz, 0.39, 0.32, 0x64748b, wheels, wz < 0);
      addPart(hull, 0.26, 0.09, 0.82, 0x262c34, [side * 0.91, 0.85, wz], darkMetal);
    }
    addPart(hull, 0.14, 0.07, 1.56, 0x22262c, [side * 0.90, 0.42, -0.06], darkMetal);
    addPart(hull, 0.18, 0.12, 0.10, 0x3b424c, [side * 0.92, 1.18, -0.78], darkMetal);
  }

  addPart(hull, 1.72, 0.48, 3.88, 0x525b66, [0, 0.66, 0], matteBody);
  addPart(hull, 1.58, 0.18, 1.16, 0x47505a, [0, 0.94, -1.34], bodyShade, [-0.08, 0, 0]);
  addPart(hull, 1.24, 0.30, 0.10, 0x161a20, [0, 0.70, -1.94], darkMetal);
  addPart(hull, 1.18, 0.04, 0.11, 0x94a3b8, [0, 0.75, -1.95], darkMetal);
  addPart(hull, 1.18, 0.04, 0.11, 0x94a3b8, [0, 0.65, -1.95], darkMetal);
  addPart(hull, 1.82, 0.20, 0.22, 0x1b1f25, [0, 0.48, -2.04], darkMetal);
  addPart(hull, 0.08, 0.40, 0.08, 0x1b1f25, [-0.46, 0.74, -2.08], darkMetal);
  addPart(hull, 0.08, 0.40, 0.08, 0x1b1f25, [0.46, 0.74, -2.08], darkMetal);
  addPart(hull, 1.00, 0.08, 0.08, 0x1b1f25, [0, 0.92, -2.08], darkMetal);
  addPart(hull, 0.24, 0.13, 0.08, 0xfef3c7, [-0.66, 0.74, -1.96], { emissive: 0xfacc15, emissiveIntensity: 1.05 });
  addPart(hull, 0.24, 0.13, 0.08, 0xfef3c7, [0.66, 0.74, -1.96], { emissive: 0xfacc15, emissiveIntensity: 1.05 });
  addPart(hull, 0.22, 0.14, 0.08, 0xef4444, [-0.72, 0.80, 1.94], { emissive: 0xef4444, emissiveIntensity: 1.1 });
  addPart(hull, 0.22, 0.14, 0.08, 0xef4444, [0.72, 0.80, 1.94], { emissive: 0xef4444, emissiveIntensity: 1.1 });

  // 雕塑化前座艙（後掠前擋＋A/B 柱）
  addPart(hull, 1.54, 0.10, 1.16, 0x525b66, [0, 1.52, -0.26], matteBody);
  addPart(hull, 1.50, 0.50, 1.10, 0x162430, [0, 1.22, -0.26], glassMat);
  addPart(hull, 1.48, 0.52, 0.09, 0x162430, [0, 1.22, -0.84], glassMat, [0.34, 0, 0]);
  for (const side of [-1, 1]) {
    addPart(hull, 0.09, 0.56, 0.09, 0x47505a, [side * 0.75, 1.22, -0.82], matteBody, [0.34, 0, 0]);
    addPart(hull, 0.10, 0.54, 0.14, 0x47505a, [side * 0.76, 1.22, 0.26], matteBody);
  }
  addPart(hull, 0.92, 0.08, 0.12, 0x1b1f25, [0, 1.60, -0.74], darkMetal);
  addPart(hull, 0.84, 0.05, 0.05, 0xe0f2fe, [0, 1.60, -0.80], { emissive: 0xfef08a, emissiveIntensity: 0.9 });

  addPart(hull, 0.12, 0.44, 1.62, 0x47505a, [-0.80, 1.10, 1.08], matteBody);
  addPart(hull, 0.12, 0.44, 1.62, 0x47505a, [0.80, 1.10, 1.08], matteBody);
  addPart(hull, 1.66, 0.44, 0.12, 0x47505a, [0, 1.10, 1.88], matteBody);
  addPart(hull, 0.24, 0.34, 0.36, 0x7f1d1d, [-0.56, 1.08, 1.56], matteBody);
  addPart(hull, 0.32, 0.26, 0.42, 0x3f5422, [0.52, 1.04, 1.52], matteBody);
  for (const side of [-1, 1]) {
    addCyl(hull, 0.045, 0.70, 0x1f242b, [side * 0.74, 1.44, 0.40], darkMetal, null, 8);
    addCyl(hull, 0.04, 0.78, 0x1f242b, [side * 0.74, 1.42, 0.78], darkMetal, [0.68, 0, 0], 6);
  }
  addCyl(hull, 0.045, 1.52, 0x1f242b, [0, 1.76, 0.40], darkMetal, [0, 0, Math.PI * 0.5], 8);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.08, 0.48, 1.24, 0x64748b, [side * 0.88, 0.98, -0.26], darkMetal);
  }
  addPart(armorGroup, 1.74, 0.24, 0.14, 0x3b424c, [0, 0.60, -2.06], darkMetal);
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.38, 1.04);
  hull.add(turret);
  addCyl(turret, 0.065, 0.58, 0x1e2228, [0, -0.18, 0], darkMetal, null, 8);
  addPart(turret, 0.60, 0.42, 0.06, 0x475569, [0, 0.26, -0.22], darkMetal);
  addPart(turret, 0.06, 0.36, 0.22, 0x3b4452, [-0.30, 0.24, -0.14], darkMetal, [0, 0.42, 0]);
  addPart(turret, 0.06, 0.36, 0.22, 0x3b4452, [0.30, 0.24, -0.14], darkMetal, [0, -0.42, 0]);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.30, -0.22);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.14, 0.16, 0.48, 0x181c22, [0, 0, -0.04], darkMetal);
  addCyl(barrelGroup, 0.036, 1.02, 0x475569, [0, 0.02, -0.72], { roughness: 0.44, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.02, -1.26], 0.95);
  const crewMesh = createCrewOperator3D({ pose: "gunner", uniformHex: 0x3b4450 });
  crewMesh.position.set(0, -0.22, 0.24);
  crewMesh.userData.baseY = -0.22;
  turret.add(crewMesh);

  const passengerMesh = createCrewOperator3D({ pose: "gunner", uniformHex: 0x3b4450 });
  passengerMesh.position.set(-0.46, 1.06, 1.46);
  passengerMesh.userData.baseY = 1.06;
  hull.add(passengerMesh);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wheels, crewMesh, passengerMesh,
    turretIsPintle: true,
    curHullYaw: null, curTurretYaw: null, kind: "pickup", barrelBaseZ: -0.22,
  };
}

// ── 3) 建立 3D 履帶無人戰車（UGV：修正前後斜甲為標準外凸楔形） ──
function createUgvRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const matteSteel = { roughness: 0.76, metalness: 0.30 };
  const darkMetal = { roughness: 0.56, metalness: 0.54 };

  for (const side of [-1, 1]) {
    addTrackUnit(hull, side * 0.62, 1.88, 0.44, 0.32, 4, 0x47525e);
    addPart(hull, 0.38, 0.07, 1.94, 0x3b444f, [side * 0.62, 0.48, 0], matteSteel);
  }

  addPart(hull, 0.96, 0.34, 1.58, 0x3b444f, [0, 0.42, 0], matteSteel);
  addPart(hull, 0.90, 0.24, 0.46, 0x2e3640, [0, 0.42, -0.88], matteSteel, [-0.46, 0, 0]);
  addPart(hull, 0.90, 0.22, 0.36, 0x2e3640, [0, 0.42, 0.84], matteSteel, [0.42, 0, 0]);
  addPart(hull, 0.42, 0.10, 0.08, 0x161a20, [0, 0.48, -0.96], darkMetal);
  addPart(hull, 0.32, 0.05, 0.06, 0x38bdf8, [0, 0.48, -1.00], { emissive: 0x38bdf8, emissiveIntensity: 1.4 });
  addPart(hull, 0.70, 0.08, 0.46, 0x1d232b, [0, 0.60, 0.46], darkMetal);
  addPart(hull, 0.02, 0.82, 0.02, 0x94a3b8, [-0.36, 0.96, 0.66], darkMetal);
  addPart(hull, 0.02, 0.62, 0.02, 0x94a3b8, [0.36, 0.86, 0.66], darkMetal);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.08, 0.30, 1.66, 0x56606d, [side * 0.82, 0.34, 0], matteSteel);
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 0.60, -0.06);
  hull.add(turret);
  addCyl(turret, 0.28, 0.12, 0x262d36, [0, 0.06, 0], darkMetal, null, 10);
  addPart(turret, 0.46, 0.24, 0.56, 0x333c47, [0, 0.20, 0.02], darkMetal);
  addPart(turret, 0.20, 0.20, 0.24, 0x161a20, [0.28, 0.28, -0.06], darkMetal);
  addCyl(turret, 0.065, 0.08, 0x38bdf8, [0.28, 0.28, -0.19], { emissive: 0x38bdf8, emissiveIntensity: 1.2 }, [Math.PI * 0.5, 0, 0], 8);
  addPart(turret, 0.18, 0.22, 0.30, 0x3f5422, [-0.28, 0.22, 0.02], matteSteel);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(-0.04, 0.26, -0.24);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.14, 0.16, 0.44, 0x1b2028, [0, 0, -0.04], darkMetal);
  addCyl(barrelGroup, 0.036, 0.96, 0x5a6470, [0, 0.01, -0.66], { roughness: 0.42, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  addCyl(barrelGroup, 0.052, 0.14, 0x1b2028, [0, 0.01, -1.16], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.01, -1.26], 0.85);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "ugv", barrelBaseZ: -0.24,
  };
}

// ── 4) 建立 3D 八輪裝甲運兵車（APC：修正前車首為標準外凸楔形「>」＋前兩軸轉向輪） ──
function createApcRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  const wheels = [];
  root.add(hull);

  const matteOlive = { roughness: 0.80, metalness: 0.20 };
  const oliveDark  = { roughness: 0.85, metalness: 0.18 };
  const darkMetal  = { roughness: 0.56, metalness: 0.52 };

  const wheelZ = [-1.58, -0.54, 0.52, 1.56];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addWheel(hull, side * 1.14, 0.45, wz, 0.45, 0.38, 0x3f4738, wheels, wz < 0);
    }
    addPart(hull, 0.38, 0.12, 4.22, 0x363e2e, [side * 1.12, 0.96, 0], oliveDark);
    addPart(hull, 0.18, 0.50, 4.02, 0x454f37, [side * 1.06, 1.24, 0.04], matteOlive, [0, 0, side * 0.28]);
    addPart(hull, 0.16, 0.28, 1.24, 0x2d3428, [side * 1.16, 1.26, 1.10], darkMetal);
  }

  // 主車身＋外凸楔形首上(-0.46)／首下(+0.52)裝甲（尖端朝前不內凹！）
  addPart(hull, 2.02, 0.72, 4.18, 0x4b563b, [0, 1.10, 0.06], matteOlive);
  addPart(hull, 2.06, 0.46, 4.10, 0x3e4831, [0, 0.72, 0.04], oliveDark);
  addPart(hull, 1.94, 0.22, 1.18, 0x444e36, [0, 1.22, -2.18], matteOlive, [-0.46, 0, 0]);
  addPart(hull, 1.92, 0.24, 0.78, 0x38412d, [0, 0.76, -2.28], oliveDark, [0.52, 0, 0]);
  addPart(hull, 2.12, 0.18, 0.22, 0x1e2429, [0, 0.96, -2.62], darkMetal);
  addPart(hull, 0.58, 0.22, 0.58, 0x3b4430, [-0.46, 1.54, -1.36], matteOlive);
  addPart(hull, 0.46, 0.10, 0.06, 0x1d3444, [-0.46, 1.56, -1.66], { roughness: 0.22, emissive: 0x0ea5e9, emissiveIntensity: 0.4 });
  addPart(hull, 0.72, 0.08, 0.86, 0x22272c, [0.44, 1.48, -1.30], darkMetal);
  addPart(hull, 0.22, 0.14, 0.08, 0xfef3c7, [-0.82, 1.06, -2.56], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef3c7, [0.82, 1.06, -2.56], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 1.56, 0.78, 0.14, 0x2f363c, [0, 1.00, 2.16], darkMetal);
  addPart(hull, 0.028, 1.55, 0.028, 0x94a3b8, [-0.88, 2.22, 1.82], darkMetal);
  addPart(hull, 0.028, 1.35, 0.028, 0x94a3b8, [0.88, 2.12, 1.82], darkMetal);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.35; z <= 1.35; z += 0.90) {
      addPart(armorGroup, 0.14, 0.48, 0.80, 0x4e593f, [side * 1.24, 1.02, z], { roughness: 0.74, metalness: 0.28 });
    }
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.48, 0.14);
  hull.add(turret);
  addPart(turret, 1.26, 0.46, 1.56, 0x424c34, [0, 0.24, 0.04], matteOlive);
  addPart(turret, 1.10, 0.42, 0.44, 0x38412d, [0, 0.24, -0.82], matteOlive, [0.30, 0, 0]);
  addPart(turret, 0.96, 0.20, 0.82, 0x30372b, [0, 0.54, 0.20], darkMetal);
  addCyl(turret, 0.22, 0.14, 0x262d22, [0.32, 0.58, 0.18], darkMetal, null, 8);
  for (const side of [-1, 1]) {
    addPart(turret, 0.16, 0.42, 1.38, 0x38412d, [side * 0.66, 0.24, 0.02], matteOlive, [0, 0, side * 0.24]);
    addCyl(turret, 0.045, 0.26, 0x1e242a, [side * 0.74, 0.34, -0.44], darkMetal, [-0.55, side * 0.35, 0], 6);
    addCyl(turret, 0.045, 0.26, 0x1e242a, [side * 0.74, 0.26, -0.34], darkMetal, [-0.55, side * 0.35, 0], 6);
  }

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.28, -0.84);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.28, 0.24, 0.40, 0x1e242a, [0, 0, -0.10], darkMetal);
  addCyl(barrelGroup, 0.056, 1.88, 0x47505c, [0, 0, -1.04], { roughness: 0.44, metalness: 0.72 }, [Math.PI * 0.5, 0, 0], 8);
  addCyl(barrelGroup, 0.086, 0.24, 0x1e242a, [0, 0, -1.96], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  // 同軸 7.62mm 機槍管
  addCyl(barrelGroup, 0.022, 0.95, 0x262d36, [0.18, 0.02, -0.68], darkMetal, [Math.PI * 0.5, 0, 0], 6);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0, -2.12], 1.15);
  const { pintleGroup, pintleBarrel, pintleFlash, crewMesh } = buildRoofPintleMount(turret, [0.32, 0.62, 0.18]);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wheels,
    pintleGroup, pintleBarrel, pintleFlash, crewMesh,
    curHullYaw: null, curTurretYaw: null, kind: "apc", barrelBaseZ: -0.84,
  };
}

// ── 5) 建立 3D 履帶機砲步兵戰車（IFV：修正首上／首下裝甲為標準外凸楔形「>」） ──
function createIfvRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const matteSlate = { roughness: 0.78, metalness: 0.24 };
  const slateDark  = { roughness: 0.84, metalness: 0.20 };
  const darkMetal  = { roughness: 0.55, metalness: 0.54 };

  for (const side of [-1, 1]) {
    addTrackUnit(hull, side * 1.20, 4.56, 0.72, 0.48, 6, 0x4b5563);
    addPart(hull, 0.56, 0.12, 4.66, 0x3b424b, [side * 1.20, 0.78, 0], slateDark);
  }

  addPart(hull, 1.98, 0.76, 4.24, 0x4c545d, [0, 1.00, 0.06], matteSlate);
  addPart(hull, 1.94, 0.24, 1.12, 0x3f4750, [0, 1.12, -2.24], matteSlate, [-0.46, 0, 0]);
  addPart(hull, 1.92, 0.24, 0.74, 0x333a42, [0, 0.68, -2.32], slateDark, [0.48, 0, 0]);
  addPart(hull, 1.76, 0.10, 0.88, 0x1e242c, [0.16, 1.38, -1.26], darkMetal);
  addPart(hull, 0.52, 0.20, 0.52, 0x3b424b, [-0.56, 1.44, -1.32], matteSlate);
  addPart(hull, 0.22, 0.14, 0.08, 0xfef3c7, [-0.82, 0.96, -2.54], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef3c7, [0.82, 0.96, -2.54], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 1.54, 0.72, 0.14, 0x2c333c, [0, 0.96, 2.20], darkMetal);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.64; z <= 1.64; z += 0.82) {
      addPart(armorGroup, 0.16, 0.50, 0.74, 0x5c6570, [side * 1.50, 0.70, z], matteSlate);
    }
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.40, 0.06);
  hull.add(turret);
  addPart(turret, 1.52, 0.52, 1.82, 0x3c434d, [0, 0.26, 0.04], matteSlate);
  addPart(turret, 1.38, 0.44, 0.52, 0x313842, [0, 0.26, -0.96], matteSlate, [0.28, 0, 0]);
  addPart(turret, 1.34, 0.34, 0.48, 0x2a3038, [0, 0.30, 1.12], darkMetal);
  addPart(turret, 0.32, 0.26, 0.32, 0x22272f, [-0.46, 0.62, -0.42], darkMetal);
  addPart(turret, 0.20, 0.12, 0.06, 0x38bdf8, [-0.46, 0.62, -0.59], { emissive: 0x38bdf8, emissiveIntensity: 1.0 });
  for (const side of [-1, 1]) {
    addPart(turret, 0.16, 0.46, 1.64, 0x333a44, [side * 0.78, 0.26, 0.02], matteSlate, [0, 0, side * 0.22]);
  }
  addPart(turret, 0.42, 0.46, 1.24, 0x454f38, [1.04, 0.36, -0.06], matteSlate);
  addCyl(turret, 0.10, 0.16, 0x161a20, [1.04, 0.46, -0.68], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  addCyl(turret, 0.10, 0.16, 0x161a20, [1.04, 0.26, -0.68], darkMetal, [Math.PI * 0.5, 0, 0], 8);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.28, -0.98);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.32, 0.24, 0.44, 0x1e242a, [0, 0, -0.10], darkMetal);
  addCyl(barrelGroup, 0.062, 2.24, 0x4b5563, [0, 0, -1.24], { roughness: 0.42, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  addCyl(barrelGroup, 0.092, 0.32, 0x262d36, [0, 0, -0.78], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  addCyl(barrelGroup, 0.088, 0.24, 0x1e242a, [0, 0, -2.36], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  // 同軸 7.62mm 機槍管
  addCyl(barrelGroup, 0.022, 1.05, 0x262d36, [0.22, 0.02, -0.72], darkMetal, [Math.PI * 0.5, 0, 0], 6);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0, -2.52], 1.25);
  const { pintleGroup, pintleBarrel, pintleFlash, crewMesh } = buildRoofPintleMount(turret, [0.46, 0.56, 0.24]);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    pintleGroup, pintleBarrel, pintleFlash, crewMesh,
    curHullYaw: null, curTurretYaw: null, kind: "ifv", barrelBaseZ: -0.98,
  };
}

// ── 6) 建立 3D AH-64 阿帕契式武裝攻擊直升機（Heli） ──
function createHeliRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const matteHeli = { roughness: 0.78, metalness: 0.22 };
  const heliDark  = { roughness: 0.84, metalness: 0.20 };
  const darkMetal = { roughness: 0.52, metalness: 0.58 };
  const canopyGlass = { roughness: 0.20, metalness: 0.42, emissive: 0x132a3a, emissiveIntensity: 0.26 };

  addPart(hull, 1.12, 0.82, 3.60, 0x3b443b, [0, 0.96, 0.12], matteHeli);
  addPart(hull, 0.86, 0.26, 3.30, 0x2f372f, [0, 0.48, 0.04], heliDark);
  addPart(hull, 1.46, 0.36, 2.75, 0x343d34, [0, 0.68, -0.30], matteHeli);
  addTaper(hull, 0.54, 0.26, 1.45, 0x353e35, [0, 0.86, -2.30], matteHeli, [-Math.PI * 0.5, 0, 0], 6);
  addCyl(hull, 0.24, 0.36, 0x252b26, [0, 0.84, -3.08], darkMetal, [Math.PI * 0.5, 0, 0], 8);
  addCyl(hull, 0.10, 0.14, 0x0f172a, [-0.10, 0.84, -3.26], { roughness: 0.18, metalness: 0.8 }, [Math.PI * 0.5, 0, 0], 8);
  addCyl(hull, 0.09, 0.14, 0x0f172a, [0.10, 0.84, -3.26], { roughness: 0.18, metalness: 0.8, emissive: 0x0ea5e9, emissiveIntensity: 0.35 }, [Math.PI * 0.5, 0, 0], 8);
  addCyl(hull, 0.11, 0.18, 0x2b322c, [0, 1.06, -3.06], darkMetal, null, 8);

  addPart(hull, 0.90, 0.44, 1.12, 0x162430, [0, 1.32, -1.48], canopyGlass, [-0.20, 0, 0]);
  addPart(hull, 0.96, 0.56, 1.24, 0x162430, [0, 1.54, -0.44], canopyGlass, [-0.04, 0, 0]);
  addPart(hull, 0.98, 0.09, 1.28, 0x2e362e, [0, 1.84, -0.46], matteHeli);
  addPart(hull, 0.94, 0.08, 1.04, 0x2e362e, [0, 1.56, -1.46], matteHeli, [-0.20, 0, 0]);
  for (const side of [-1, 1]) {
    addPart(hull, 0.07, 0.54, 0.07, 0x2e362e, [side * 0.46, 1.34, -1.96], matteHeli, [0.46, 0, 0]);
    addPart(hull, 0.07, 0.62, 0.08, 0x2e362e, [side * 0.48, 1.54, -1.04], matteHeli, [0.20, 0, 0]);
    addPart(hull, 0.07, 0.60, 0.09, 0x2e362e, [side * 0.49, 1.54, 0.14], matteHeli);
  }

  for (const side of [-1, 1]) {
    addCyl(hull, 0.28, 2.28, 0x303830, [side * 0.78, 1.38, 0.42], matteHeli, [Math.PI * 0.5, 0, 0], 8);
    addCyl(hull, 0.21, 0.26, 0x161a1d, [side * 0.78, 1.38, -0.76], darkMetal, [Math.PI * 0.5, 0, 0], 8);
    addPart(hull, 0.36, 0.30, 0.52, 0x232824, [side * 0.84, 1.38, 1.48], darkMetal);
  }
  addPart(hull, 0.86, 0.46, 1.85, 0x343d34, [0, 1.66, 0.68], matteHeli);

  for (const side of [-1, 1]) {
    addPart(hull, 1.68, 0.15, 0.94, 0x3b443b, [side * 1.18, 0.98, -0.10], matteHeli, [0, side * 0.12, side * -0.06]);
    addPart(hull, 0.08, 0.07, 0.12, side < 0 ? 0xef4444 : 0x22c55e, [side * 2.02, 0.96, -0.22], { emissive: side < 0 ? 0xef4444 : 0x22c55e, emissiveIntensity: 1.2 });
    addPart(hull, 0.12, 0.28, 0.64, 0x242a25, [side * 1.24, 0.80, -0.14], darkMetal);
    addCyl(hull, 0.22, 1.36, 0x2e352f, [side * 1.24, 0.58, -0.18], darkMetal, [Math.PI * 0.5, 0, 0], 10);
    addCyl(hull, 0.19, 0.06, 0x111518, [side * 1.24, 0.58, -0.87], darkMetal, [Math.PI * 0.5, 0, 0], 10);
    for (let t = 0; t < 4; t++) {
      const ang = (t / 4) * Math.PI * 2 + 0.4;
      addCyl(hull, 0.042, 0.09, 0x4b5563, [side * 1.24 + Math.cos(ang) * 0.095, 0.58 + Math.sin(ang) * 0.095, -0.88], darkMetal, [Math.PI * 0.5, 0, 0], 6);
    }
    addPart(hull, 0.10, 0.26, 0.58, 0x242a25, [side * 1.76, 0.78, -0.18], darkMetal);
    for (const my of [0.64, 0.48]) {
      addCyl(hull, 0.052, 1.44, 0x1c2024, [side * 1.76, my, -0.22], darkMetal, [Math.PI * 0.5, 0, 0], 8);
      addTaper(hull, 0.052, 0.015, 0.22, 0x3b424c, [side * 1.76, my, -1.04], darkMetal, [-Math.PI * 0.5, 0, 0], 6);
      addCyl(hull, 0.055, 0.06, 0xca8a04, [side * 1.76, my, -0.84], matteHeli, [Math.PI * 0.5, 0, 0], 6);
    }
    addPart(hull, 0.10, 0.56, 0.12, 0x222629, [side * 0.76, 0.46, -0.94], darkMetal, [0, 0, side * 0.34]);
    addWheel(hull, side * 0.90, 0.22, -0.94, 0.22, 0.18, 0x3b443b);
  }

  addTaper(hull, 0.38, 0.16, 4.10, 0x353e35, [0, 1.18, 3.72], matteHeli, [Math.PI * 0.5, 0, 0], 6);
  addPart(hull, 0.20, 1.56, 0.86, 0x3c453c, [0, 1.74, 5.58], matteHeli, [0.28, 0, 0]);
  addPart(hull, 1.84, 0.10, 0.48, 0x353e35, [0, 1.06, 5.26], matteHeli);
  addPart(hull, 0.09, 0.09, 0.09, 0xef4444, [0, 2.52, 5.80], { emissive: 0xef4444, emissiveIntensity: 1.5 });
  addPart(hull, 0.06, 0.56, 0.08, 0x222629, [0, 0.62, 5.36], darkMetal, [0.22, 0, 0]);
  addWheel(hull, 0, 0.16, 5.44, 0.16, 0.12, 0x3b443b);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.10, 0.52, 2.24, 0x485248, [side * 0.64, 0.98, -0.22], matteHeli);
  }
  hull.add(armorGroup);

  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 2.12, -0.06);
  addCyl(mainRotor, 0.14, 0.44, 0x1e2226, [0, -0.18, 0], darkMetal, null, 8);
  addCyl(mainRotor, 0.42, 0.18, 0x2d352e, [0, 0.16, 0], darkMetal, null, 10);
  addPart(mainRotor, 7.80, 0.045, 0.24, 0x14171c, [0, 0.04, 0], darkMetal);
  addPart(mainRotor, 0.24, 0.045, 7.80, 0x14171c, [0, 0.04, 0], darkMetal);
  const rotorBlurDisc = addCyl(mainRotor, 3.85, 0.015, 0x1e293b, [0, 0.03, 0], { transparent: true, opacity: 0.14, roughness: 0.9 }, null, 20);
  hull.add(mainRotor);

  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.24, 1.98, 5.62);
  addCyl(tailRotor, 0.10, 0.16, 0x1e2226, [0, 0, 0], darkMetal, [0, 0, Math.PI * 0.5], 8);
  addPart(tailRotor, 0.045, 1.54, 0.14, 0x14171c, [0, 0, 0], darkMetal, [0.22, 0, 0]);
  addPart(tailRotor, 0.045, 1.54, 0.14, 0x14171c, [0, 0, 0], darkMetal, [1.35, 0, 0]);
  hull.add(tailRotor);

  const turret = new THREE.Group();
  turret.position.set(0, 0.36, -1.96);
  hull.add(turret);
  addPart(turret, 0.34, 0.22, 0.44, 0x1e2228, [0, 0, 0], darkMetal);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, -0.04, -0.22);
  turret.add(barrelGroup);
  addCyl(barrelGroup, 0.048, 1.42, 0x454d58, [0, 0, -0.70], { roughness: 0.42, metalness: 0.74 }, [Math.PI * 0.5, 0, 0], 8);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0, -1.46], 1.15);
  const wingPodFlashL = buildCrossMuzzleFlash(hull, [-1.24, 0.58, -0.98], 1.32);
  const wingPodFlashR = buildCrossMuzzleFlash(hull, [1.24, 0.58, -0.98], 1.32);

  // 簡化開放側門射手 3D 人物（無多餘厚重開合槍門，僅於 3/4 號側門射手座位進駐時現身）
  const doorCrewL = createCrewOperator3D({ pose: "gunner", uniformHex: 0x334155 });
  doorCrewL.position.set(-0.58, 0.94, 0.62);
  doorCrewL.rotation.y = Math.PI * 0.5;
  hull.add(doorCrewL);
  const doorCrewR = createCrewOperator3D({ pose: "gunner", uniformHex: 0x334155 });
  doorCrewR.position.set(0.58, 0.94, 0.62);
  doorCrewR.rotation.y = -Math.PI * 0.5;
  hull.add(doorCrewR);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wingPodFlashL, wingPodFlashR,
    mainRotor, tailRotor, rotorBlurDisc, doorCrewL, doorCrewR,
    rotorAngle: 0, tailRotorAngle: 0,
    curHullYaw: null, curTurretYaw: null, kind: "heli", barrelBaseZ: -0.22,
  };
}

// ── 7) 建立 3D 主戰坦克（徹底修正首上／首下裝甲為標準外凸箭頭楔形「>」＋雙側同軸機槍） ──
function createTankRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const matteTank = { roughness: 0.78, metalness: 0.22 };
  const tankDark  = { roughness: 0.84, metalness: 0.18 };
  const darkMetal = { roughness: 0.52, metalness: 0.56 };

  for (const side of [-1, 1]) {
    addTrackUnit(hull, side * 1.36, 5.26, 0.80, 0.58, 7, 0x4d5044);
    addPart(hull, 0.68, 0.14, 5.38, 0x4a4c42, [side * 1.36, 0.86, 0], matteTank);
  }

  // 主車體＋標準外凸楔形首上(-0.36 前低後高)與首下(+0.54 前高後低收進車腹)，徹底消除內凹倒 V！
  addPart(hull, 2.24, 0.76, 4.92, 0x585a4d, [0, 0.84, 0.04], matteTank);
  addPart(hull, 2.18, 0.24, 1.32, 0x4d4f43, [0, 0.98, -2.56], matteTank, [-0.36, 0, 0]);
  addPart(hull, 2.16, 0.24, 0.78, 0x3e4036, [0, 0.54, -2.74], tankDark, [0.54, 0, 0]);
  addPart(hull, 0.24, 0.14, 0.10, 0xfef3c7, [-0.96, 1.00, -2.72], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 0.24, 0.14, 0.10, 0xfef3c7, [0.96, 1.00, -2.72], { emissive: 0xfacc15, emissiveIntensity: 0.95 });
  addPart(hull, 1.94, 0.12, 1.24, 0x222428, [0, 1.24, 1.72], darkMetal);
  addPart(hull, 1.88, 0.42, 0.12, 0x26292e, [0, 0.84, 2.52], darkMetal);
  addPart(hull, 0.028, 1.65, 0.028, 0x94a3b8, [-0.96, 2.02, 2.26], darkMetal);
  addPart(hull, 0.028, 1.45, 0.028, 0x94a3b8, [0.96, 1.92, 2.26], darkMetal);

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.96; z <= 1.96; z += 0.78) {
      addPart(armorGroup, 0.16, 0.56, 0.70, 0x67695b, [side * 1.72, 0.70, z], matteTank);
    }
  }
  hull.add(armorGroup);

  // 現代楔形複合裝甲砲塔（外凸箭頭臉頰）
  const turret = new THREE.Group();
  turret.position.set(0, 1.24, -0.08);
  hull.add(turret);

  addPart(turret, 2.16, 0.64, 2.66, 0x585a4d, [0, 0.32, 0.16], matteTank);
  addPart(turret, 0.96, 0.58, 0.82, 0x4b4d41, [-0.66, 0.31, -1.24], matteTank, [0.22, 0.32, 0]);
  addPart(turret, 0.96, 0.58, 0.82, 0x4b4d41, [0.66, 0.31, -1.24], matteTank, [0.22, -0.32, 0]);
  addPart(turret, 0.72, 0.54, 0.56, 0x3b3d34, [0, 0.31, -1.26], darkMetal);
  addPart(turret, 1.82, 0.44, 0.66, 0x353732, [0, 0.36, 1.72], darkMetal);
  for (const side of [-1, 1]) {
    addPart(turret, 0.16, 0.56, 2.38, 0x4f5145, [side * 1.12, 0.32, 0.18], matteTank, [0, 0, side * 0.18]);
    for (let s = 0; s < 3; s++) {
      addCyl(turret, 0.045, 0.28, 0x22262b, [side * 1.24, 0.42 - s * 0.06, -0.78 + s * 0.12], darkMetal, [-0.55, side * 0.38, 0], 6);
    }
  }
  const { pintleGroup, pintleBarrel, pintleFlash, crewMesh } = buildRoofPintleMount(turret, [0.50, 0.68, 0.22]);
  addPart(turret, 0.34, 0.28, 0.34, 0x262a2e, [-0.54, 0.74, -0.82], darkMetal);
  addPart(turret, 0.22, 0.14, 0.06, 0x38bdf8, [-0.54, 0.74, -1.00], { emissive: 0x38bdf8, emissiveIntensity: 0.9 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.34, -1.52);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.58, 0.40, 0.48, 0x333630, [0, 0, -0.14], darkMetal);
  addCyl(barrelGroup, 0.098, 3.42, 0x4b4d42, [0, 0, -1.84], { roughness: 0.46, metalness: 0.68 }, [Math.PI * 0.5, 0, 0], 10);
  addCyl(barrelGroup, 0.158, 0.72, 0x5d6052, [0, 0, -1.62], matteTank, [Math.PI * 0.5, 0, 0], 10);
  addCyl(barrelGroup, 0.122, 0.22, 0x1e2226, [0, 0, -3.52], darkMetal, [Math.PI * 0.5, 0, 0], 10);
  addPart(barrelGroup, 0.04, 0.16, 0.04, 0x94a3b8, [0, 0.16, -3.50], darkMetal);
  // 同軸 7.62mm 並列機槍管
  addCyl(barrelGroup, 0.024, 1.08, 0x262a2e, [0.24, 0.02, -0.68], darkMetal, [Math.PI * 0.5, 0, 0], 6);
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0, -3.68], 1.75);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    pintleGroup, pintleBarrel, pintleFlash, crewMesh,
    curHullYaw: null, curTurretYaw: null, kind: "tank", barrelBaseZ: -1.52,
  };
}

// ── 8) 共用民用房車／小黃計程車建構器（修正斜引擎蓋與後掠前擋＋4 輪滾動／前輪轉向） ──
function createSedanRigBase({ bodyHex = 0xeab308, shadeHex = 0xdca407, isTaxi = true } = {}) {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  const wheels = [];
  root.add(hull);

  const bodyMat  = { roughness: 0.54, metalness: 0.20 };
  const shadeMat = { roughness: 0.60, metalness: 0.16 };
  const darkTrim = { roughness: 0.80, metalness: 0.25 };
  const chromeMat = { roughness: 0.30, metalness: 0.78 };
  const glassMat = { roughness: 0.24, metalness: 0.35, emissive: 0x162432, emissiveIntensity: 0.22 };

  const wheelZ = [-1.24, 1.22];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addWheel(hull, side * 0.85, 0.33, wz, 0.33, 0.26, 0xcbd5e1, wheels, wz < 0);
      addPart(hull, 0.14, 0.10, 0.76, 0x22262c, [side * 0.86, 0.70, wz], darkTrim);
    }
    addPart(hull, 0.08, 0.12, 1.84, 0x22262c, [side * 0.86, 0.32, 0.0], darkTrim);
    addPart(hull, 0.04, 0.05, 0.16, 0x1e242c, [side * 0.88, 0.76, -0.26], darkTrim);
    addPart(hull, 0.04, 0.05, 0.16, 0x1e242c, [side * 0.88, 0.76, 0.44], darkTrim);
    addPart(hull, 0.18, 0.11, 0.12, bodyHex, [side * 0.94, 0.94, -0.64], bodyMat);
  }

  addPart(hull, 1.72, 0.44, 3.86, bodyHex, [0, 0.56, 0], bodyMat);
  addPart(hull, 1.64, 0.16, 1.18, shadeHex, [0, 0.80, -1.30], shadeMat, [-0.08, 0, 0]);
  addPart(hull, 1.64, 0.14, 0.92, shadeHex, [0, 0.82, 1.44], shadeMat, [0.06, 0, 0]);
  addPart(hull, 1.76, 0.22, 0.22, 0x1b2028, [0, 0.38, -1.96], darkTrim);
  addPart(hull, 1.76, 0.22, 0.22, 0x1b2028, [0, 0.38, 1.96], darkTrim);
  addPart(hull, 0.82, 0.22, 0.08, 0x171b22, [0, 0.62, -1.94], darkTrim);
  addPart(hull, 0.78, 0.04, 0.09, 0xe2e8f0, [0, 0.66, -1.96], chromeMat);
  addPart(hull, 0.78, 0.04, 0.09, 0xe2e8f0, [0, 0.58, -1.96], chromeMat);
  addPart(hull, 0.38, 0.14, 0.04, 0xf1f5f9, [0, 0.40, -2.07], { roughness: 0.5 });
  addPart(hull, 0.38, 0.14, 0.04, 0xf1f5f9, [0, 0.44, 2.07], { roughness: 0.5 });
  addPart(hull, 0.30, 0.14, 0.08, 0xfef9c3, [-0.62, 0.64, -1.94], { emissive: 0xfef08a, emissiveIntensity: 1.35 });
  addPart(hull, 0.30, 0.14, 0.08, 0xfef9c3, [0.62, 0.64, -1.94], { emissive: 0xfef08a, emissiveIntensity: 1.35 });
  addPart(hull, 0.16, 0.08, 0.06, 0xfde68a, [-0.64, 0.42, -2.04], { emissive: 0xfacc15, emissiveIntensity: 0.9 });
  addPart(hull, 0.16, 0.08, 0.06, 0xfde68a, [0.64, 0.42, -2.04], { emissive: 0xfacc15, emissiveIntensity: 0.9 });
  addPart(hull, 0.34, 0.14, 0.08, 0xef4444, [-0.60, 0.64, 1.94], { emissive: 0xef4444, emissiveIntensity: 1.25 });
  addPart(hull, 0.34, 0.14, 0.08, 0xef4444, [0.60, 0.64, 1.94], { emissive: 0xef4444, emissiveIntensity: 1.25 });

  // 流線車頂與正確後掠前擋(+0.42)／前傾後擋(-0.40)
  addPart(hull, 1.46, 0.12, 1.54, bodyHex, [0, 1.34, 0.08], bodyMat);
  addPart(hull, 1.44, 0.46, 1.50, 0x16212c, [0, 1.07, 0.08], glassMat);
  addPart(hull, 1.42, 0.48, 0.10, 0x16212c, [0, 1.08, -0.78], glassMat, [0.42, 0, 0]);
  addPart(hull, 1.42, 0.44, 0.10, 0x16212c, [0, 1.08, 0.96], glassMat, [-0.40, 0, 0]);
  for (const side of [-1, 1]) {
    addPart(hull, 0.09, 0.54, 0.09, shadeHex, [side * 0.72, 1.07, -0.76], bodyMat, [0.42, 0, 0]);
    addPart(hull, 0.09, 0.50, 0.12, 0x22262c, [side * 0.73, 1.07, 0.04], darkTrim);
    addPart(hull, 0.10, 0.52, 0.18, shadeHex, [side * 0.72, 1.07, 0.90], bodyMat, [-0.38, 0, 0]);
  }

  if (isTaxi) {
    addPart(hull, 0.58, 0.05, 0.26, 0x181c22, [0, 1.42, -0.02], darkTrim);
    addPart(hull, 0.52, 0.16, 0.20, 0xfef08a, [0, 1.52, -0.02], { emissive: 0xfacc15, emissiveIntensity: 1.9 });
  }

  const armorGroup = new THREE.Group();
  hull.add(armorGroup);
  const turret = new THREE.Group();
  hull.add(turret);
  const barrelGroup = new THREE.Group();
  turret.add(barrelGroup);
  const chargeGlow = new THREE.Group();
  chargeGlow.visible = false;
  barrelGroup.add(chargeGlow);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wheels,
    curHullYaw: null, curTurretYaw: null, kind: isTaxi ? "taxi" : "car", barrelBaseZ: 0,
  };
}

function createTaxiRig() {
  return createSedanRigBase({ bodyHex: 0xeab308, shadeHex: 0xdca407, isTaxi: true });
}

function createCarRig() {
  return createSedanRigBase({ bodyHex: 0x64748b, shadeHex: 0x475569, isTaxi: false });
}

// ── 9) 建立 3D 民用機動機車（Motorcycle：雙輪精準落地 Y=0、前叉龍頭轉向、雕塑油箱與雙排氣管） ──
function createMotorcycleRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  const wheels = [];
  root.add(hull);

  const frameMat = { roughness: 0.52, metalness: 0.45 };
  const tankMat  = { roughness: 0.42, metalness: 0.36 };
  const darkMetal = { roughness: 0.62, metalness: 0.52 };

  // 前後雙輪（半徑 0.33m，輪心 Y=0.33 確保輪底精準接地）
  addWheel(hull, 0, 0.33, -0.78, 0.33, 0.14, 0x94a3b8, wheels, true);
  addWheel(hull, 0, 0.33,  0.72, 0.33, 0.17, 0x94a3b8, wheels, false);

  // 主車架、引擎塊與雙側排氣管
  addPart(hull, 0.30, 0.34, 0.68, 0x262c34, [0, 0.48, 0.02], darkMetal);
  addPart(hull, 0.24, 0.12, 0.92, 0x334155, [0, 0.68, 0.16], frameMat);
  addCyl(hull, 0.055, 0.92, 0x94a3b8, [0.19, 0.34, 0.42], { roughness: 0.32, metalness: 0.76 }, [Math.PI * 0.5 - 0.14, 0, 0], 8);
  // 雕塑油箱與前後雙人坐墊
  addPart(hull, 0.38, 0.26, 0.62, 0x0f766e, [0, 0.86, -0.22], tankMat, [-0.10, 0, 0]);
  addPart(hull, 0.30, 0.14, 0.76, 0x181c22, [0, 0.82, 0.40], { roughness: 0.88, metalness: 0.05 });
  // 雙前叉避震、龍頭把手、儀表與大燈
  for (const side of [-1, 1]) {
    addCyl(hull, 0.032, 0.68, 0xcbd5e1, [side * 0.12, 0.64, -0.62], { roughness: 0.28, metalness: 0.8 }, [0.34, 0, 0], 6);
  }
  addCyl(hull, 0.025, 0.72, 0x1e242c, [0, 1.00, -0.46], darkMetal, [0, 0, Math.PI * 0.5], 6);
  addPart(hull, 0.22, 0.18, 0.16, 0x1e293b, [0, 0.92, -0.62], frameMat);
  addPart(hull, 0.18, 0.13, 0.06, 0xfef9c3, [0, 0.92, -0.71], { emissive: 0xfef08a, emissiveIntensity: 1.4 });
  addPart(hull, 0.14, 0.08, 0.06, 0xef4444, [0, 0.84, 0.82], { emissive: 0xef4444, emissiveIntensity: 1.2 });

  const armorGroup = new THREE.Group();
  hull.add(armorGroup);
  const turret = new THREE.Group();
  hull.add(turret);
  const barrelGroup = new THREE.Group();
  turret.add(barrelGroup);
  const chargeGlow = new THREE.Group();
  chargeGlow.visible = false;
  barrelGroup.add(chargeGlow);

  const crewMesh = createCrewOperator3D({ pose: "rider", uniformHex: 0x334155 });
  crewMesh.position.set(0, 0.80, 0.16);
  crewMesh.userData.baseY = 0.80;
  hull.add(crewMesh);

  const passengerMesh = createCrewOperator3D({ pose: "rider", uniformHex: 0x475569 });
  passengerMesh.position.set(0, 0.84, 0.54);
  passengerMesh.userData.baseY = 0.84;
  hull.add(passengerMesh);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, wheels, crewMesh, passengerMesh,
    curHullYaw: null, curTurretYaw: null, kind: "motorcycle", barrelBaseZ: 0,
  };
}

function createVehicleRigByKind(kind) {
  if (kind === "motorcycle") return createMotorcycleRig();
  if (kind === "car") return createCarRig();
  if (kind === "taxi") return createTaxiRig();
  if (kind === "tank") return createTankRig();
  if (kind === "heli") return createHeliRig();
  if (kind === "ifv") return createIfvRig();
  if (kind === "ugv") return createUgvRig();
  if (kind === "pickup") return createPickupRig();
  if (kind === "humvee") return createHumveeRig();
  return createApcRig();
}

// ── 建立 3D 軍規戰利品箱（底面 y=0，支援 T1~T5 與道路任務金色信標） ──
function createCrateRig(tier = 1, isQuest = false) {
  const root = new THREE.Group();
  const st = isQuest
    ? { body: 0x854d0e, lid: 0xca8a04, trim: 0x422006, glow: 0xfde047 }
    : (CRATE_TIER_STYLES[tier] || CRATE_TIER_STYLES[1]);

  addPart(root, 0.86, 0.52, 0.56, st.body, [0, 0.26, 0], { roughness: 0.65, metalness: 0.28 });
  addPart(root, 0.92, 0.13, 0.62, st.lid, [0, 0.56, 0], { roughness: 0.58, metalness: 0.35 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addPart(root, 0.08, 0.64, 0.08, st.trim, [sx * 0.43, 0.32, sz * 0.28], { metalness: 0.5 });
    }
  }
  addPart(root, 0.09, 0.16, 0.05, 0xcbd5e1, [-0.24, 0.48, -0.30], { metalness: 0.82, roughness: 0.25 });
  addPart(root, 0.09, 0.16, 0.05, 0xcbd5e1, [0.24, 0.48, -0.30], { metalness: 0.82, roughness: 0.25 });
  addPart(root, 0.06, 0.12, 0.26, 0x1e293b, [-0.46, 0.34, 0], { metalness: 0.65 });
  addPart(root, 0.06, 0.12, 0.26, 0x1e293b, [0.46, 0.34, 0], { metalness: 0.65 });

  const glowStripF = addPart(root, 0.32, 0.055, 0.04, st.glow, [0, 0.56, -0.315], {
    emissive: st.glow, emissiveIntensity: 1.5, roughness: 0.2,
  });
  const glowStripB = addPart(root, 0.32, 0.055, 0.04, st.glow, [0, 0.56, 0.315], {
    emissive: st.glow, emissiveIntensity: 1.5, roughness: 0.2,
  });

  let beacon = null;
  if (isQuest || tier >= 4) {
    beacon = addPart(root, 0.18, 0.18, 0.18, st.glow, [0, 0.96, 0], {
      emissive: st.glow, emissiveIntensity: 1.8, opacity: 0.92, transparent: true,
    }, [Math.PI * 0.25, 0, Math.PI * 0.25]);
  }

  return { root, glowStripF, glowStripB, beacon, sig: `${tier}_${isQuest ? 1 : 0}` };
}

// ── 建立 3D 軍規空投補給箱（底面貼齊 y=0，低面數加固框架＋降落傘吊環＋微弱閃爍 LED 燈，僅於 5m 內動態生成） ──
function createAirdropCrateRig(isHard = false) {
  const root = new THREE.Group();
  const bodyHex = isHard ? 0x7f1d1d : 0x3f4a32;
  const lidHex  = isHard ? 0x991b1b : 0x4d5a3d;
  const frameHex = 0x1e242b;
  const strapHex = 0x111827;
  const ledHex = isHard ? 0xef4444 : 0xf59e0b;

  // 底部滑橇防沉地＋主箱體＋頂蓋
  addPart(root, 1.18, 0.08, 0.16, frameHex, [0, 0.04, -0.34], { roughness: 0.72, metalness: 0.45 });
  addPart(root, 1.18, 0.08, 0.16, frameHex, [0, 0.04,  0.34], { roughness: 0.72, metalness: 0.45 });
  addPart(root, 1.12, 0.72, 0.84, bodyHex, [0, 0.44, 0], { roughness: 0.76, metalness: 0.24 });
  addPart(root, 1.18, 0.14, 0.90, lidHex, [0, 0.84, 0], { roughness: 0.68, metalness: 0.30 });

  // 四角軍規鋼製防撞護框
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addPart(root, 0.10, 0.84, 0.10, frameHex, [sx * 0.55, 0.48, sz * 0.41], { roughness: 0.52, metalness: 0.58 });
    }
  }
  // 十字空投綁帶與前側金屬扣鎖
  addPart(root, 0.11, 0.86, 0.92, strapHex, [-0.28, 0.48, 0], { roughness: 0.86, metalness: 0.14 });
  addPart(root, 0.11, 0.86, 0.92, strapHex, [ 0.28, 0.48, 0], { roughness: 0.86, metalness: 0.14 });
  addPart(root, 1.20, 0.10, 0.12, strapHex, [0, 0.46, -0.43], { roughness: 0.86, metalness: 0.14 });
  addPart(root, 1.20, 0.10, 0.12, strapHex, [0, 0.46,  0.43], { roughness: 0.86, metalness: 0.14 });
  addPart(root, 0.10, 0.18, 0.06, 0xcbd5e1, [-0.28, 0.66, -0.45], { roughness: 0.3, metalness: 0.82 });
  addPart(root, 0.10, 0.18, 0.06, 0xcbd5e1, [ 0.28, 0.66, -0.45], { roughness: 0.3, metalness: 0.82 });

  // 頂部降落傘掛鉤環＋微弱閃爍戰術信標 LED
  addPart(root, 0.26, 0.06, 0.26, frameHex, [0, 0.94, 0], { roughness: 0.5, metalness: 0.65 });
  addCyl(root, 0.04, 0.14, 0x94a3b8, [0, 1.02, 0], { roughness: 0.38, metalness: 0.78 }, [0, 0, Math.PI * 0.5], 8);
  const beacon = addPart(root, 0.12, 0.09, 0.12, ledHex, [0.36, 0.95, -0.24], {
    emissive: ledHex, emissiveIntensity: 1.9, roughness: 0.22,
  });

  return { root, beacon, isAirdropRig: true, sig: `airdrop_${isHard ? 1 : 0}` };
}

// ── 每幀同步所有 3D 載具與戰利品箱（回傳 true 代表 3D 已接管繪製） ──
export function syncVehiclesAndCrates3D({ state, vehicles = [], crates = [], now, dt, sizeBoost = 1 }) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot || !state) return false;
  if (!Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return true;

  const tSec = now * 0.001;
  const safeDt = Math.min(0.1, Number.isFinite(dt) ? dt : 0.016);
  const safeBoost = Number.isFinite(sizeBoost) && sizeBoost > 0 ? sizeBoost : 1;
  const selfFloor = Number.isFinite(state.floor) ? state.floor : 1;
  const isPcFlat = state.platform === "pc" && state.aiMode !== "indoor";
  const hasSelfElev = !isPcFlat && state.aiMode !== "indoor" && Number.isFinite(state.groundElev);
  const pcGroundLiftM = isPcFlat ? 0.13 : 0;

  // 1) 同步全 7 種 3D 載具（含 V12-B 直升機 2.5s 旋轉墜毀、殘骸燃燒與 <35% HP 冒黑煙）
  const activeVehKeys = new Set();
  for (let i = 0; i < vehicles.length; i++) {
    const item = vehicles[i];
    const veh = item?.raw;
    if (!veh) continue;
    const isAlive = (veh.hp ?? 0) > 0;
    const isCrashing = Boolean(veh.crashing);
    const isWrecked = Boolean(veh.wrecked);
    if (!isAlive && !isCrashing && !isWrecked) continue;
    const vLat = veh.dispLat ?? veh.lat;
    const vLng = veh.dispLng ?? veh.lng;
    if (!Number.isFinite(vLat) || !Number.isFinite(vLng)) continue;

    const key = `veh_${veh.id || i}`;
    const kind = VALID_VEHICLE_KINDS.has(veh.kind)
      ? veh.kind
      : (veh.isTank ? "tank" : (veh.isHeli ? "heli" : (veh.isHumvee ? "humvee" : "apc")));
    activeVehKeys.add(key);

    let rig = vehiclePool.get(key);
    if (!rig || rig.kind !== kind) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = createVehicleRigByKind(kind);
      rig.hiddenAt = 0;
      rig.lastSmokeAt = 0;
      worldRoot.add(rig.root);
      vehiclePool.set(key, rig);
    }
    rig.root.visible = true;
    rig.hiddenAt = 0;
    // 防護：強制維持所有載具車體與砲塔實體不透明（僅排除火光與旋翼殘影盤），杜絕進出建築後變透明隱形
    if (rig.hull) {
      rig.hull.visible = true;
      rig.hull.traverse((obj) => {
        if (!obj || !obj.isMesh || !obj.material) return;
        if (obj === rig.rotorBlurDisc || obj.parent === rig.chargeGlow || obj.parent === rig.pintleFlash || obj.parent === rig.wingPodFlashL || obj.parent === rig.wingPodFlashR) return;
        if (obj.material.transparent && obj.material.opacity < 0.99) {
          obj.material.transparent = false;
          obj.material.opacity = 1.0;
          obj.material.depthWrite = true;
        }
      });
    }

    // PC 模式相機已套用 state.altitudeM 樓層高程，戶外載具嚴禁再扣減 selfFloor 否則 2F 看窗外會被埋入地底 -3.2m！
    const floorDiff = state.platform === "pc" ? 0 : ((veh.floor || selfFloor) - selfFloor);
    const elevDiffM = hasSelfElev && Number.isFinite(veh.groundElev)
      ? (veh.groundElev - state.groundElev)
      : 0;
    const wp = geoToWorldPos(state.lat, state.lng, vLat, vLng, floorDiff, elevDiffM);

    const isHeli = kind === "heli";
    const isParkedOrSelf = Boolean(veh.isParked || veh.isSelfVehicle || veh.isTaxi);
    let yOffset = 0;
    if (isHeli && isCrashing) {
      const cProg = Math.min(1, Math.max(0, (now - (veh.crashStartMs || now)) / Math.max(500, veh.crashDurMs || 2500)));
      const startAlt = Number(veh.crashStartAltM ?? veh.altitudeM) || 16;
      const curAlt = Math.max(0.35, startAlt * (1 - Math.pow(cProg, 1.55)));
      veh.crashAltM = curAlt;
      yOffset = curAlt + pcGroundLiftM;
      // 墜毀觸地瞬間觸發二次劇烈爆炸＋火焰衝擊波！
      if (cProg >= 1 && !veh.crashImpactDone) {
        veh.crashImpactDone = true;
        veh.crashing = false;
        veh.wrecked = true;
        spawnExplosion3D(state, vLat, vLng, 0.8 + pcGroundLiftM, 2.2);
        if (Array.isArray(state.explosions)) {
          state.explosions.push({ lat: vLat, lng: vLng, altM: 0.8, scale: 2.2, startMs: now, endMs: now + 950 });
        }
      }
    } else if (isHeli && isWrecked) {
      yOffset = 0.22 + pcGroundLiftM;
    } else if (isHeli && veh.isParked) {
      const parkedAlt = Math.max(0.02, Number(veh.altitudeM || 0));
      yOffset = pcGroundLiftM + parkedAlt;
    } else if (isHeli && veh.isSelfVehicle) {
      const selfAlt = Math.max(0, Number(veh.altitudeM || 0));
      yOffset = pcGroundLiftM + selfAlt;
    } else if (isHeli) {
      yOffset = (Number(veh.altitudeM) || 14) + Math.sin(tSec * 1.9 + i) * 0.25;
    } else {
      // 徹底移除假上下正弦彈跳：貼齊路面積層並由懸吊俯仰／過彎側傾呈現重量感
      yOffset = pcGroundLiftM;
    }
    rig.root.position.set(wp.x, wp.y + yOffset, wp.z);
    rig.root.scale.set(safeBoost, safeBoost, safeBoost);

    const hullHeading = typeof veh.hullHeading === "number"
      ? veh.hullHeading
      : (typeof veh.heading === "number" ? veh.heading : (typeof veh.facing === "number" ? veh.facing : null));
    const toPlayerYaw = -Math.atan2(-wp.x, wp.z);
    const targetHullYaw = hullHeading != null && Number.isFinite(hullHeading) ? -hullHeading * DEG2RAD : (toPlayerYaw + 0.45);
    rig.curHullYaw = (rig.curHullYaw === null || veh.isSelfVehicle)
      ? targetHullYaw
      : lerpAngle(rig.curHullYaw, targetHullYaw, Math.min(1, safeDt * 7.5));

    // 驅動輪式載具車輪滾動與前輪轉向角度（零假彈跳）
    if (Array.isArray(rig.wheels) && rig.wheels.length > 0) {
      const spinRad = Number.isFinite(veh.wheelSpinRad)
        ? veh.wheelSpinRad
        : ((veh.isMoving ? tSec * 14 : 0));
      const steerRad = Number.isFinite(veh.steerAngle) ? (-veh.steerAngle * 0.44) : 0;
      for (let wIdx = 0; wIdx < rig.wheels.length; wIdx++) {
        const w = rig.wheels[wIdx];
        w.spinGroup.rotation.x = -spinRad;
        if (w.isFront) w.steerPivot.rotation.y = steerRad;
      }
    }

    if (isHeli && isCrashing) {
      const cElapsedSec = Math.max(0, (now - (veh.crashStartMs || now)) * 0.001);
      rig.hull.rotation.y = rig.curHullYaw + cElapsedSec * 10.8;
      rig.hull.rotation.x = 0.42 + Math.sin(cElapsedSec * 9) * 0.22;
      rig.hull.rotation.z = Math.cos(cElapsedSec * 11) * 0.48;
      if (rig.mainRotor) rig.mainRotor.rotation.y = tSec * 14;
      if (rig.tailRotor) rig.tailRotor.rotation.x = 0;
    } else if (isWrecked) {
      rig.hull.rotation.y = rig.curHullYaw;
      rig.hull.rotation.x = isHeli ? 0.25 : 0.06;
      rig.hull.rotation.z = isHeli ? 0.55 : -0.08;
    } else {
      rig.hull.rotation.y = rig.curHullYaw;
      if (isHeli) {
        const rpm = Number.isFinite(veh.rotorRpm)
          ? Math.max(0, Math.min(1, veh.rotorRpm))
          : (veh.isParked ? (veh.isDescending ? 0.92 : 0) : 1.0);
        const hoverPitch = veh.isParked
          ? (veh.isDescending ? 0.08 : 0)
          : (veh.isSelfVehicle
            ? (Number.isFinite(veh.pitchTilt) ? veh.pitchTilt : 0)
            : 0.14);
        const hoverRoll = veh.isParked
          ? 0
          : (veh.isSelfVehicle
            ? (Number.isFinite(veh.rollTilt) ? veh.rollTilt : 0)
            : Math.sin(tSec * 1.4 + i) * 0.08);
        rig.hull.rotation.x = hoverPitch;
        rig.hull.rotation.z = hoverRoll;
        rig.rotorAngle = ((rig.rotorAngle || 0) + safeDt * rpm * 34) % (Math.PI * 200);
        rig.tailRotorAngle = ((rig.tailRotorAngle || 0) + safeDt * rpm * 44) % (Math.PI * 200);
        if (rig.mainRotor) rig.mainRotor.rotation.y = rig.rotorAngle;
        if (rig.tailRotor) rig.tailRotor.rotation.x = rig.tailRotorAngle;
        if (rig.rotorBlurDisc) rig.rotorBlurDisc.visible = rpm >= 0.45;
      } else {
        const recoilPitch = (kind === "tank" && Number(veh.recoil || 0) > 0.01) ? (Number(veh.recoil) * 0.055) : 0;
        rig.hull.rotation.x = (veh.isSelfVehicle && Number.isFinite(veh.pitchTilt) ? veh.pitchTilt : 0) + recoilPitch;
        rig.hull.rotation.z = veh.isSelfVehicle && Number.isFinite(veh.rollTilt) ? veh.rollTilt : 0;
      }
    }

    if (rig.turretIsPintle) {
      // 悍馬車／武裝皮卡：車頂／貨斗獨立機槍架直接使用 pintleHeading／pintlePitch，與車頭方向完全解耦
      const pHead = typeof veh.pintleHeading === "number" && Number.isFinite(veh.pintleHeading)
        ? veh.pintleHeading
        : (typeof veh.turretHeading === "number" && Number.isFinite(veh.turretHeading) ? veh.turretHeading : null);
      if (veh.isSelfVehicle && pHead != null) {
        rig.turret.rotation.y = (-pHead * DEG2RAD) - rig.curHullYaw;
      } else if (isParkedOrSelf) {
        rig.turret.rotation.y = 0;
      } else {
        const relTurretTarget = toPlayerYaw - rig.curHullYaw;
        rig.curTurretYaw = rig.curTurretYaw === null ? relTurretTarget : lerpAngle(rig.curTurretYaw, relTurretTarget, Math.min(1, safeDt * 5.5));
        rig.turret.rotation.y = rig.curTurretYaw;
      }
      if (veh.isSelfVehicle && typeof veh.pintlePitch === "number" && Number.isFinite(veh.pintlePitch)) {
        rig.barrelGroup.rotation.x = veh.pintlePitch * DEG2RAD;
      } else {
        rig.barrelGroup.rotation.x = 0;
      }
    } else {
      if (veh.isSelfVehicle && typeof veh.turretHeading === "number" && Number.isFinite(veh.turretHeading)) {
        const targetTurretWorldYaw = -veh.turretHeading * DEG2RAD;
        rig.turret.rotation.y = targetTurretWorldYaw - rig.curHullYaw;
      } else if (isParkedOrSelf) {
        rig.turret.rotation.y = 0;
      } else {
        const relTurretTarget = toPlayerYaw - rig.curHullYaw;
        rig.curTurretYaw = rig.curTurretYaw === null ? relTurretTarget : lerpAngle(rig.curTurretYaw, relTurretTarget, Math.min(1, safeDt * 5.5));
        rig.turret.rotation.y = rig.curTurretYaw;
      }

      // 主砲管仰俯角同步
      if (veh.isSelfVehicle && typeof veh.turretPitch === "number" && Number.isFinite(veh.turretPitch)) {
        rig.barrelGroup.rotation.x = veh.turretPitch * DEG2RAD;
      } else {
        rig.barrelGroup.rotation.x = 0;
      }
    }

    // 裝甲車／步戰車／坦克之 2 號車頂獨立機槍架（完全獨立於主砲塔旋轉，且可縮艙隱藏）
    if (rig.pintleGroup) {
      if (veh.isSelfVehicle && typeof veh.pintleHeading === "number" && Number.isFinite(veh.pintleHeading)) {
        const targetPintleWorldYaw = -veh.pintleHeading * DEG2RAD;
        rig.pintleGroup.rotation.y = targetPintleWorldYaw - (rig.curHullYaw + rig.turret.rotation.y);
      } else {
        rig.pintleGroup.rotation.y = 0;
      }
      if (rig.pintleBarrel) {
        rig.pintleBarrel.rotation.x = (veh.isSelfVehicle && typeof veh.pintlePitch === "number" && Number.isFinite(veh.pintlePitch))
          ? veh.pintlePitch * DEG2RAD
          : 0;
      }
      if (rig.pintleFlash) {
        const pFlash = isAlive && Boolean(veh.pintleFlashUntil && now < veh.pintleFlashUntil);
        rig.pintleFlash.visible = pFlash;
        if (pFlash) rig.pintleFlash.rotation.z = tSec * 44;
      }
    }

    // 3D 暴露座位乘員人物顯示／隱藏（車頂／貨斗暴露機槍手、機車騎士、皮卡貨斗與直升機側門射手可視，封閉座艙與停放空車隱藏）
    if (rig.crewMesh) {
      const seatNum = Number(veh.seat || 1);
      const isPintleOccupied = veh.exposedRole === "pintle_gunner"
        || (rig.turretIsPintle && Number(veh.exposedSeat || 0) === 2)
        || (!rig.turretIsPintle && kind !== "motorcycle" && Number(veh.exposedSeat || 0) === 5);
      const showCrew = isAlive && !veh.isParked && (
        kind === "motorcycle"
          ? (seatNum === 1 || !veh.isSelfVehicle)
          : isPintleOccupied
      );
      rig.crewMesh.visible = showCrew;
      if (showCrew) {
        const baseY = Number(rig.crewMesh.userData?.baseY ?? -0.18);
        const duckDrop = veh.turretDuck ? -0.34 : 0;
        rig.crewMesh.position.y = baseY + duckDrop;
      }
    }
    if (rig.passengerMesh) {
      const seatNum = Number(veh.seat || 1);
      rig.passengerMesh.visible = isAlive && !veh.isParked && (
        (kind === "motorcycle" && seatNum === 2)
        || (kind === "pickup" && seatNum === 4)
      );
    }
    if (rig.doorCrewL) {
      rig.doorCrewL.visible = isAlive && !veh.isParked && kind === "heli" && Number(veh.seat || 1) === 3;
    }
    if (rig.doorCrewR) {
      rig.doorCrewR.visible = isAlive && !veh.isParked && kind === "heli" && Number(veh.seat || 1) === 4;
    }

    rig.armorGroup.visible = isAlive && (veh.armor ?? 0) > 0;

    // 武器槍口火光與後座嚴格分離：
    // - 直升機發射翼掛火箭彈 (wing_pod) 時，僅閃爍左／右火箭巢火光並生成翼下尾煙，絕不觸發機鼻 30mm 機砲火光或砲管後座！
    // - 悍馬／皮卡車頂機槍由 pintleFlashUntil 獨立驅動火光
    const isWingPodFlash = isHeli && isAlive && Boolean(veh.wingPodFlashUntil && now < veh.wingPodFlashUntil);
    if (rig.wingPodFlashL) {
      rig.wingPodFlashL.visible = isWingPodFlash && Number(veh.wingPodSide || 1) < 0;
      if (rig.wingPodFlashL.visible) rig.wingPodFlashL.rotation.z = tSec * 48;
    }
    if (rig.wingPodFlashR) {
      rig.wingPodFlashR.visible = isWingPodFlash && Number(veh.wingPodSide || 1) >= 0;
      if (rig.wingPodFlashR.visible) rig.wingPodFlashR.rotation.z = tSec * 48;
    }
    if (isWingPodFlash && now - (rig.lastPodSmokeAt || 0) > 130) {
      rig.lastPodSmokeAt = now;
      const sideSign = Number(veh.wingPodSide || 1) < 0 ? -1 : 1;
      const cosY = Math.cos(rig.curHullYaw || 0);
      const sinY = Math.sin(rig.curHullYaw || 0);
      const localX = sideSign * 1.24;
      const localZ = -1.05;
      const wx = wp.x + localX * cosY + localZ * sinY;
      const wz = wp.z - localX * sinY + localZ * cosY;
      spawnSmokeOrFirePuff3D(wx, wp.y + yOffset + 0.58, wz, {
        lat: vLat,
        lng: vLng,
        altM: yOffset + 0.58,
        isFire: false,
        color: 0xe2e8f0,
        radius: 0.32,
        riseSpeed: 0.65,
        spread: 0.35,
        growRate: 1.9,
        life: 0.55,
        opacity: 0.55,
      });
    }

    const suppressMainForWingPod = isHeli && veh.flashHardpoint === "wing_pod";
    const isCharging = isAlive && !suppressMainForWingPod && Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
    const isMgFiring = isAlive && !suppressMainForWingPod && (
      rig.turretIsPintle
        ? Boolean((veh.pintleFlashUntil && now < veh.pintleFlashUntil) || (veh.recoilUntil && now < veh.recoilUntil))
        : (RAPID_FIRE_KINDS.has(kind) && Boolean(veh.recoilUntil && now < veh.recoilUntil))
    );
    const recoilNorm = suppressMainForWingPod ? 0 : Math.max(0, Math.min(1, Number(veh.recoil || 0)));
    rig.chargeGlow.visible = isCharging || isMgFiring || recoilNorm > 0.65;

    if (recoilNorm > 0.01) {
      const kickM = kind === "tank" ? 0.42 : (kind === "ifv" || kind === "apc" ? 0.16 : 0.08);
      rig.barrelGroup.position.z = rig.barrelBaseZ + recoilNorm * kickM;
      rig.chargeGlow.scale.set(1, 1, 1);
    } else if (isMgFiring) {
      rig.chargeGlow.scale.set(1, 1, 1);
      rig.chargeGlow.rotation.z = tSec * 42;
      rig.barrelGroup.position.z = rig.barrelBaseZ + 0.06;
    } else if (isCharging) {
      const pulse = 0.85 + Math.sin(tSec * 18) * 0.35;
      rig.chargeGlow.scale.set(pulse, pulse, pulse);
      rig.barrelGroup.position.z = rig.barrelBaseZ + Math.sin(tSec * 26) * 0.04;
    } else {
      rig.chargeGlow.scale.set(1, 1, 1);
      rig.barrelGroup.position.z = rig.barrelBaseZ;
    }

    // 載具受損 (<35% HP)、墜毀中、或燃燒殘骸持續冒黑煙與火花（錨定地理經緯度，不跟隨鏡頭移動）
    const hpRatio = (veh.maxHp || 100) > 0 ? (veh.hp / (veh.maxHp || 100)) : 1;
    const smokeGap = isCrashing ? 65 : (isWrecked ? 120 : 210);
    if ((isCrashing || isWrecked || hpRatio < 0.35) && now - (rig.lastSmokeAt || 0) >= smokeGap) {
      rig.lastSmokeAt = now;
      const sx = wp.x + (Math.random() - 0.5) * 0.8;
      const sy = wp.y + yOffset + (isHeli ? 0.6 : 1.35);
      const sz = wp.z + (Math.random() - 0.5) * 0.8;
      spawnSmokeOrFirePuff3D(sx, sy, sz, {
        lat: vLat,
        lng: vLng,
        altM: yOffset + (isHeli ? 0.6 : 1.35),
        isFire: isCrashing || (isWrecked && Math.random() < 0.48),
        color: isCrashing ? (Math.random() < 0.5 ? 0xf97316 : 0x1e293b) : (isWrecked ? 0x111827 : 0x334155),
        radius: isCrashing ? 0.55 : (isWrecked ? 0.65 : 0.38),
        riseSpeed: isCrashing ? 1.8 : 2.3,
        spread: 0.7,
        growRate: 2.2,
        life: isCrashing ? 1.2 : 1.5,
        opacity: isWrecked ? 0.72 : 0.58,
      });
    }
  }

  for (const [key, rig] of vehiclePool.entries()) {
    if (!activeVehKeys.has(key)) {
      rig.root.visible = false;
      if (!rig.hiddenAt) rig.hiddenAt = now;
      if (now - rig.hiddenAt > 8500 || vehiclePool.size > 24) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
        disposeRigIfOwned(rig.root);
        vehiclePool.delete(key);
      }
    }
  }

  // 2) 同步 3D 軍規戰利品箱與 5m 內軍規空投補給箱（超過 5m 自動隱藏並回收）
  const activeCrateKeys = new Set();
  for (let i = 0; i < crates.length; i++) {
    const c = crates[i]?.raw;
    if (!c || c.opened) continue;
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;

    const isAirdrop = Boolean(c.isAirdrop);
    const key = isAirdrop ? `airdrop_${c.id || i}` : `crate_${c.id || i}`;
    const tier = Math.max(1, Math.min(5, Number(c.tier || 1)));
    const isQuest = Boolean(c.isRoadQuestItem);
    const sig = isAirdrop ? `airdrop_${c.isHard ? 1 : 0}` : `${tier}_${isQuest ? 1 : 0}`;
    activeCrateKeys.add(key);

    let rig = cratePool.get(key);
    if (!rig || rig.sig !== sig) {
      if (rig) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
        disposeRigIfOwned(rig.root);
      }
      rig = isAirdrop ? createAirdropCrateRig(Boolean(c.isHard)) : createCrateRig(tier, isQuest);
      rig.hiddenAt = 0;
      worldRoot.add(rig.root);
      cratePool.set(key, rig);
    }
    rig.root.visible = true;
    rig.hiddenAt = 0;

    const crateFloorDiff = (c.floor || selfFloor) - selfFloor;
    const crateElevDiffM = hasSelfElev && Number.isFinite(c.groundElev)
      ? (c.groundElev - state.groundElev)
      : 0;
    const wp = geoToWorldPos(state.lat, state.lng, c.lat, c.lng, crateFloorDiff, crateElevDiffM);
    rig.root.position.set(wp.x, wp.y + pcGroundLiftM, wp.z);
    rig.root.rotation.y = isAirdrop ? 0.32 : (-Math.atan2(-wp.x, wp.z) + 0.38);

    if (rig.beacon) {
      if (rig.isAirdropRig) {
        // 軍規空投箱微弱閃爍 LED 燈（箱體穩固貼地不懸空）
        const blink = 0.55 + 0.45 * Math.sin(tSec * 5.2);
        rig.beacon.scale.set(0.9 + blink * 0.22, 0.9 + blink * 0.22, 0.9 + blink * 0.22);
      } else {
        rig.beacon.position.y = 0.96 + Math.sin(tSec * 3.4 + i) * 0.10;
        rig.beacon.rotation.y = tSec * 2.2;
      }
    }
  }

  for (const [key, rig] of cratePool.entries()) {
    if (!activeCrateKeys.has(key)) {
      rig.root.visible = false;
      if (!rig.hiddenAt) rig.hiddenAt = now;
      const ttl = rig.isAirdropRig ? 2500 : 8500;
      if (now - rig.hiddenAt > ttl || cratePool.size > 28) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
        disposeRigIfOwned(rig.root);
        cratePool.delete(key);
      }
    }
  }

  return true;
}

export function clearVehiclesAndCrates3D() {
  const { worldRoot } = getScene3D();
  for (const rig of vehiclePool.values()) {
    if (worldRoot && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
    disposeRigIfOwned(rig.root);
  }
  for (const rig of cratePool.values()) {
    if (worldRoot && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
    disposeRigIfOwned(rig.root);
  }
  vehiclePool.clear();
  cratePool.clear();
}
