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

const VALID_VEHICLE_KINDS = new Set(["humvee", "pickup", "ugv", "apc", "ifv", "heli", "tank", "taxi"]);
const RAPID_FIRE_KINDS = new Set(["humvee", "pickup", "ugv", "ifv"]);

const vehiclePool = new Map();
const cratePool = new Map();

function addPart(parent, w, h, d, color, pos = null, opts = null, rot = null) {
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || {});
  const mesh = new THREE.Mesh(UNIT_BOX, mat);
  mesh.scale.set(w, h, d);
  if (pos) mesh.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(mesh);
  return mesh;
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

// ── 1) 建立 3D 武裝悍馬突擊車（Humvee） ──
function createHumveeRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const wheelZ = [-1.22, 1.18];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.34, 0.68, 0.68, 0x111827, [side * 0.96, 0.34, wz], { roughness: 0.92 });
      addPart(hull, 0.38, 0.32, 0.32, 0x64748b, [side * 0.96, 0.34, wz], { metalness: 0.65, roughness: 0.35 });
    }
  }

  addPart(hull, 1.84, 0.56, 3.55, 0xa16207, [0, 0.66, 0], { roughness: 0.72, metalness: 0.18 });
  addPart(hull, 1.56, 0.42, 0.14, 0x1e293b, [0, 0.72, -1.78], { metalness: 0.6 });
  addPart(hull, 1.88, 0.24, 0.18, 0x0f172a, [0, 0.56, -1.88], { metalness: 0.7 });
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [-0.68, 0.74, -1.84], { emissive: 0xfacc15, emissiveIntensity: 1.2 });
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [0.68, 0.74, -1.84], { emissive: 0xfacc15, emissiveIntensity: 1.2 });

  addPart(hull, 1.78, 0.62, 1.72, 0x854d0e, [0, 1.22, 0.16], { roughness: 0.7, metalness: 0.2 });
  addPart(hull, 0.72, 0.34, 0.08, 0x38bdf8, [-0.42, 1.22, -0.71], { emissive: 0x0284c7, emissiveIntensity: 0.65, roughness: 0.2 });
  addPart(hull, 0.72, 0.34, 0.08, 0x38bdf8, [0.42, 1.22, -0.71], { emissive: 0x0284c7, emissiveIntensity: 0.65, roughness: 0.2 });
  addPart(hull, 0.06, 0.32, 1.28, 0x1e293b, [-0.90, 1.22, 0.16], { metalness: 0.5 });
  addPart(hull, 0.06, 0.32, 1.28, 0x1e293b, [0.90, 1.22, 0.16], { metalness: 0.5 });
  addPart(hull, 1.74, 0.44, 0.88, 0x854d0e, [0, 1.12, 1.32], { roughness: 0.72 }, [0.38, 0, 0]);
  addPart(hull, 0.56, 0.56, 0.24, 0x111827, [0, 0.78, 1.84], { roughness: 0.92 });
  addPart(hull, 0.025, 1.15, 0.025, 0x94a3b8, [-0.80, 1.78, 1.56], { metalness: 0.8 });

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.10, 0.52, 1.62, 0x475569, [side * 0.96, 0.96, 0.16], { metalness: 0.62, roughness: 0.38 });
  }
  addPart(armorGroup, 1.76, 0.18, 0.16, 0x334155, [0, 0.92, -1.86], { metalness: 0.65 });
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.54, 0.12);
  hull.add(turret);

  addPart(turret, 0.74, 0.12, 0.74, 0x334155, [0, 0.06, 0], { metalness: 0.65 });
  addPart(turret, 0.64, 0.46, 0.06, 0x475569, [0, 0.34, -0.34], { metalness: 0.65, roughness: 0.35 });
  addPart(turret, 0.06, 0.42, 0.32, 0x334155, [-0.34, 0.32, -0.20], { metalness: 0.6 }, [0, 0.25, 0]);
  addPart(turret, 0.06, 0.42, 0.32, 0x334155, [0.34, 0.32, -0.20], { metalness: 0.6 }, [0, -0.25, 0]);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.38, -0.32);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.14, 0.16, 0.46, 0x1e293b, [0, 0, -0.04], { metalness: 0.75 });
  addPart(barrelGroup, 0.14, 0.18, 0.18, 0x3f6212, [-0.14, -0.04, -0.04], { roughness: 0.75 });
  addPart(barrelGroup, 0.065, 0.065, 0.88, 0x475569, [0, 0.02, -0.68], { metalness: 0.8, roughness: 0.25 });

  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.02, -1.16], 1.0);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "humvee", barrelBaseZ: -0.32,
  };
}

// ── 2) 建立 3D 武裝增援皮卡（Pickup，開放貨斗＋後置重機槍） ──
function createPickupRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const wheelZ = [-1.26, 1.16];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.30, 0.64, 0.64, 0x111827, [side * 0.88, 0.32, wz], { roughness: 0.92 });
      addPart(hull, 0.34, 0.28, 0.28, 0x94a3b8, [side * 0.88, 0.32, wz], { metalness: 0.65 });
    }
  }

  // 底盤與引擎蓋（深灰綠戰術塗裝）
  addPart(hull, 1.66, 0.50, 3.65, 0x374151, [0, 0.62, 0], { roughness: 0.72, metalness: 0.22 });
  addPart(hull, 1.48, 0.36, 0.12, 0x111827, [0, 0.66, -1.84], { metalness: 0.6 });
  addPart(hull, 0.18, 0.12, 0.08, 0xfef08a, [-0.62, 0.68, -1.88], { emissive: 0xfacc15, emissiveIntensity: 1.2 });
  addPart(hull, 0.18, 0.12, 0.08, 0xfef08a, [0.62, 0.68, -1.88], { emissive: 0xfacc15, emissiveIntensity: 1.2 });

  // 前座駕駛艙＋擋風玻璃
  addPart(hull, 1.60, 0.64, 1.18, 0x4b5563, [0, 1.16, -0.32], { roughness: 0.68, metalness: 0.25 });
  addPart(hull, 1.44, 0.34, 0.08, 0x38bdf8, [0, 1.18, -0.92], { emissive: 0x0284c7, emissiveIntensity: 0.6, roughness: 0.2 });

  // 開放式後貨斗側板＋尾門＋防滾架
  addPart(hull, 0.10, 0.42, 1.56, 0x374151, [-0.78, 1.06, 1.02], { roughness: 0.72 });
  addPart(hull, 0.10, 0.42, 1.56, 0x374151, [0.78, 1.06, 1.02], { roughness: 0.72 });
  addPart(hull, 1.60, 0.42, 0.10, 0x374151, [0, 1.06, 1.78], { roughness: 0.72 });
  addPart(hull, 0.08, 0.64, 0.08, 0x1f2937, [-0.74, 1.38, 0.32], { metalness: 0.7 });
  addPart(hull, 0.08, 0.64, 0.08, 0x1f2937, [0.74, 1.38, 0.32], { metalness: 0.7 });
  addPart(hull, 1.56, 0.08, 0.08, 0x1f2937, [0, 1.68, 0.32], { metalness: 0.7 });

  // 外層改裝鋼板護甲
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.08, 0.48, 1.14, 0x64748b, [side * 0.86, 0.94, -0.32], { metalness: 0.65, roughness: 0.4 });
  }
  addPart(armorGroup, 1.68, 0.26, 0.14, 0x475569, [0, 0.56, -1.92], { metalness: 0.7 });
  hull.add(armorGroup);

  // 後貨斗腳架機槍塔
  const turret = new THREE.Group();
  turret.position.set(0, 1.32, 0.98);
  hull.add(turret);
  addPart(turret, 0.12, 0.52, 0.12, 0x1e293b, [0, -0.18, 0], { metalness: 0.7 });
  addPart(turret, 0.52, 0.38, 0.06, 0x475569, [0, 0.24, -0.22], { metalness: 0.65 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.28, -0.22);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.14, 0.16, 0.48, 0x111827, [0, 0, -0.04], { metalness: 0.78 });
  addPart(barrelGroup, 0.06, 0.06, 0.92, 0x475569, [0, 0.02, -0.68], { metalness: 0.82 });
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.02, -1.18], 0.95);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "pickup", barrelBaseZ: -0.22,
  };
}

// ── 3) 建立 3D 履帶無人戰車（UGV，低矮厚甲機器人＋遙控機槍） ──
function createUgvRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  for (const side of [-1, 1]) {
    addPart(hull, 0.30, 0.38, 1.65, 0x18181b, [side * 0.56, 0.19, 0], { roughness: 0.92, metalness: 0.25 });
    for (let wz = -0.62; wz <= 0.62; wz += 0.42) {
      addPart(hull, 0.34, 0.22, 0.22, 0x52525b, [side * 0.56, 0.16, wz], { metalness: 0.7 });
    }
  }

  // 低矮主裝甲車身（總高約 0.9m）
  addPart(hull, 0.88, 0.36, 1.48, 0x334155, [0, 0.36, 0], { metalness: 0.55, roughness: 0.38 });
  addPart(hull, 0.82, 0.20, 0.32, 0x1e293b, [0, 0.38, -0.82], { metalness: 0.65 }, [0.35, 0, 0]);
  // 正面紅色光學感測眼
  addPart(hull, 0.38, 0.09, 0.06, 0xef4444, [0, 0.44, -0.78], { emissive: 0xef4444, emissiveIntensity: 1.8 });
  addPart(hull, 0.02, 0.68, 0.02, 0x94a3b8, [-0.34, 0.82, 0.62], { metalness: 0.85 });

  // 側面厚甲裙板
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.08, 0.28, 1.52, 0x64748b, [side * 0.74, 0.30, 0], { metalness: 0.65, roughness: 0.35 });
  }
  hull.add(armorGroup);

  // 頂部遙控武器站 (RWS)
  const turret = new THREE.Group();
  turret.position.set(0, 0.56, -0.06);
  hull.add(turret);
  addPart(turret, 0.44, 0.22, 0.48, 0x1e293b, [0, 0.11, 0], { metalness: 0.65 });
  addPart(turret, 0.18, 0.18, 0.22, 0x0f172a, [0.24, 0.22, -0.06], { metalness: 0.7 });
  addPart(turret, 0.10, 0.08, 0.04, 0x38bdf8, [0.24, 0.22, -0.18], { emissive: 0x38bdf8, emissiveIntensity: 1.5 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(-0.08, 0.20, -0.20);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.12, 0.14, 0.38, 0x1e293b, [0, 0, -0.04], { metalness: 0.75 });
  addPart(barrelGroup, 0.055, 0.055, 0.78, 0x64748b, [0, 0.01, -0.56], { metalness: 0.85 });
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0.01, -0.98], 0.8);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "ugv", barrelBaseZ: -0.20,
  };
}

// ── 4) 建立 3D 裝甲運兵車（APC） ──
function createApcRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const wheelZ = [-1.45, -0.50, 0.50, 1.45];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.34, 0.72, 0.72, 0x111827, [side * 1.12, 0.36, wz], { roughness: 0.92 });
      addPart(hull, 0.38, 0.34, 0.34, 0x475569, [side * 1.12, 0.36, wz], { metalness: 0.65, roughness: 0.35 });
    }
  }

  addPart(hull, 2.08, 0.92, 4.10, 0x3f6212, [0, 0.92, 0], { roughness: 0.68, metalness: 0.25 });
  addPart(hull, 2.02, 0.52, 0.78, 0x365314, [0, 0.98, -2.18], { roughness: 0.65, metalness: 0.3 }, [0.45, 0, 0]);
  addPart(hull, 2.16, 0.20, 0.22, 0x1e293b, [0, 0.62, -2.35], { metalness: 0.6 });
  addPart(hull, 0.68, 0.16, 0.08, 0x38bdf8, [-0.42, 1.24, -2.02], { emissive: 0x0284c7, emissiveIntensity: 0.75, roughness: 0.2 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef08a, [-0.82, 0.88, -2.26], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef08a, [0.82, 0.88, -2.26], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 1.56, 0.74, 0.12, 0x334155, [0, 0.88, 2.08], { metalness: 0.5 });
  addPart(hull, 0.92, 0.10, 0.74, 0x1e293b, [0.46, 1.40, -1.15], { metalness: 0.55 });
  addPart(hull, 0.03, 1.25, 0.03, 0x94a3b8, [-0.86, 1.98, 1.65], { metalness: 0.8 });

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.14, 0.56, 3.65, 0x334155, [side * 1.12, 0.96, 0], { metalness: 0.55, roughness: 0.45 });
    for (let z = -1.35; z <= 1.35; z += 0.90) {
      addPart(armorGroup, 0.18, 0.42, 0.76, 0x475569, [side * 1.14, 0.96, z], { metalness: 0.65, roughness: 0.35 });
    }
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.40, 0.15);
  hull.add(turret);

  addPart(turret, 1.24, 0.48, 1.45, 0x365314, [0, 0.24, 0], { roughness: 0.62, metalness: 0.32 });
  addPart(turret, 0.92, 0.22, 0.78, 0x334155, [0, 0.54, 0.18], { metalness: 0.5 });
  addPart(turret, 0.18, 0.18, 0.32, 0x1e293b, [-0.68, 0.30, -0.35], { metalness: 0.6 }, [-0.35, 0.25, 0]);
  addPart(turret, 0.18, 0.18, 0.32, 0x1e293b, [0.68, 0.30, -0.35], { metalness: 0.6 }, [-0.35, -0.25, 0]);
  addPart(turret, 0.26, 0.22, 0.28, 0x1e293b, [0.38, 0.58, -0.32], { metalness: 0.6 });
  addPart(turret, 0.18, 0.12, 0.06, 0xf97316, [0.38, 0.58, -0.47], { emissive: 0xf97316, emissiveIntensity: 1.0 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.28, -0.72);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.24, 0.22, 0.36, 0x1e293b, [0, 0, -0.10], { metalness: 0.7 });
  addPart(barrelGroup, 0.11, 0.11, 1.65, 0x475569, [0, 0, -0.95], { metalness: 0.78, roughness: 0.28 });
  addPart(barrelGroup, 0.16, 0.16, 0.20, 0x1e293b, [0, 0, -1.80], { metalness: 0.8 });
  const chargeGlow = addPart(barrelGroup, 0.24, 0.24, 0.28, 0xfde047, [0, 0, -1.86], {
    emissive: 0xf97316, emissiveIntensity: 2.2, opacity: 0.88, transparent: true,
  });
  chargeGlow.visible = false;

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "apc", barrelBaseZ: -0.72,
  };
}

// ── 5) 建立 3D 機砲步兵戰車（IFV：履帶＋30mm機砲＋側掛反戰車飛彈箱） ──
function createIfvRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  for (const side of [-1, 1]) {
    addPart(hull, 0.48, 0.68, 4.35, 0x18181b, [side * 1.18, 0.34, 0], { roughness: 0.92, metalness: 0.25 });
    for (let wz = -1.65; wz <= 1.65; wz += 0.66) {
      addPart(hull, 0.52, 0.38, 0.38, 0x475569, [side * 1.18, 0.28, wz], { metalness: 0.65 });
    }
  }

  addPart(hull, 1.98, 0.88, 4.25, 0x475569, [0, 0.82, 0], { roughness: 0.62, metalness: 0.35 });
  addPart(hull, 1.92, 0.48, 0.84, 0x334155, [0, 0.86, -2.22], { roughness: 0.58, metalness: 0.4 }, [0.38, 0, 0]);
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [-0.78, 0.88, -2.28], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [0.78, 0.88, -2.28], { emissive: 0xfacc15, emissiveIntensity: 1.1 });

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.60; z <= 1.60; z += 0.80) {
      addPart(armorGroup, 0.16, 0.50, 0.72, 0x64748b, [side * 1.48, 0.66, z], { metalness: 0.6, roughness: 0.38 });
    }
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.28, 0.05);
  hull.add(turret);
  addPart(turret, 1.52, 0.54, 1.75, 0x334155, [0, 0.27, 0], { metalness: 0.45, roughness: 0.45 });
  // 砲塔右側雙聯裝反戰車飛彈發射箱 (TOW / Kornet)
  addPart(turret, 0.38, 0.42, 1.05, 0x3f6212, [0.96, 0.34, -0.10], { roughness: 0.65, metalness: 0.3 });
  addPart(turret, 0.28, 0.26, 0.08, 0xef4444, [0.96, 0.34, -0.64], { emissive: 0xef4444, emissiveIntensity: 0.9 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.30, -0.86);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.28, 0.24, 0.40, 0x1e293b, [0, 0, -0.10], { metalness: 0.75 });
  addPart(barrelGroup, 0.12, 0.12, 2.05, 0x475569, [0, 0, -1.16], { metalness: 0.82, roughness: 0.25 });
  const chargeGlow = buildCrossMuzzleFlash(barrelGroup, [0, 0, -2.24], 1.25);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "ifv", barrelBaseZ: -0.86,
  };
}

// ── 6) 建立 3D 武裝攻擊直升機（Heli：高空盤旋＋高速旋轉主／尾旋翼） ──
function createHeliRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  // 流線機身與雙座深藍座艙
  addPart(hull, 1.28, 1.15, 3.85, 0x334155, [0, 0.68, 0], { roughness: 0.55, metalness: 0.42 });
  addPart(hull, 1.12, 0.72, 1.48, 0x38bdf8, [0, 0.92, -1.78], { emissive: 0x0284c7, emissiveIntensity: 0.55, roughness: 0.2 }, [0.28, 0, 0]);
  addPart(hull, 0.92, 0.56, 0.78, 0x1e293b, [0, 0.58, -2.42], { metalness: 0.55 });

  // 兩側短翼、翼尖紅綠航行燈與多管火箭巢
  addPart(hull, 3.65, 0.16, 0.82, 0x475569, [0, 0.68, -0.15], { metalness: 0.45, roughness: 0.58 });
  addPart(hull, 0.16, 0.14, 0.16, 0xef4444, [-1.84, 0.70, -0.18], { emissive: 0xef4444, emissiveIntensity: 1.5 });
  addPart(hull, 0.16, 0.14, 0.16, 0x22c55e, [1.84, 0.70, -0.18], { emissive: 0x22c55e, emissiveIntensity: 1.5 });
  // 機鼻紅外線熱成像感測球 (FLIR)
  addPart(hull, 0.42, 0.36, 0.42, 0x1e293b, [0, 0.46, -2.56], { metalness: 0.65, roughness: 0.38 });
  addPart(hull, 0.20, 0.16, 0.08, 0x38bdf8, [0, 0.46, -2.78], { emissive: 0x0284c7, emissiveIntensity: 1.2 });
  for (const side of [-1, 1]) {
    addPart(hull, 0.44, 0.44, 1.12, 0x1e293b, [side * 1.48, 0.44, -0.20], { metalness: 0.65 });
    addPart(hull, 0.36, 0.36, 0.08, 0xef4444, [side * 1.48, 0.44, -0.78], { emissive: 0xef4444, emissiveIntensity: 1.0 });
    // 起落架滑橇
    addPart(hull, 0.10, 0.10, 2.85, 0x1e293b, [side * 0.82, -0.16, -0.10], { metalness: 0.75 });
    addPart(hull, 0.08, 0.48, 0.08, 0x1e293b, [side * 0.72, 0.08, -0.85], { metalness: 0.75 }, [0, 0, side * 0.25]);
    addPart(hull, 0.08, 0.48, 0.08, 0x1e293b, [side * 0.72, 0.08, 0.65], { metalness: 0.75 }, [0, 0, side * 0.25]);
  }

  // 尾桁＋垂直尾翼＋尾部防撞紅燈
  addPart(hull, 0.48, 0.52, 3.45, 0x334155, [0, 0.88, 3.35], { metalness: 0.42, roughness: 0.62 });
  addPart(hull, 0.18, 1.38, 0.68, 0x475569, [0, 1.36, 4.92], { metalness: 0.45, roughness: 0.60 }, [-0.22, 0, 0]);
  addPart(hull, 0.14, 0.14, 0.14, 0xef4444, [0, 2.04, 5.06], { emissive: 0xef4444, emissiveIntensity: 1.8 });

  // 外層複合裝甲板
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.12, 0.62, 2.25, 0x64748b, [side * 0.70, 0.66, -0.25], { metalness: 0.65, roughness: 0.35 });
  }
  hull.add(armorGroup);

  // 主旋翼（繞 Y 軸高速旋轉）
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 1.62, -0.10);
  addPart(mainRotor, 0.24, 0.48, 0.24, 0x1e293b, [0, -0.22, 0], { metalness: 0.8 });
  addPart(mainRotor, 6.80, 0.05, 0.24, 0x0f172a, [0, 0.04, 0], { metalness: 0.65 });
  addPart(mainRotor, 0.24, 0.05, 6.80, 0x0f172a, [0, 0.04, 0], { metalness: 0.65 });
  hull.add(mainRotor);

  // 尾旋翼（繞 X 軸高速旋轉）
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.24, 1.56, 4.96);
  addPart(tailRotor, 0.05, 1.35, 0.14, 0x0f172a, [0, 0, 0], { metalness: 0.7 });
  addPart(tailRotor, 0.05, 0.14, 1.35, 0x0f172a, [0, 0, 0], { metalness: 0.7 });
  hull.add(tailRotor);

  // 機鼻 30mm 鍊砲塔
  const turret = new THREE.Group();
  turret.position.set(0, 0.16, -1.95);
  hull.add(turret);
  addPart(turret, 0.34, 0.24, 0.38, 0x1e293b, [0, 0, 0], { metalness: 0.75 });

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, -0.04, -0.20);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.10, 0.10, 1.25, 0x475569, [0, 0, -0.62], { metalness: 0.82 });
  const chargeGlow = addPart(barrelGroup, 0.32, 0.32, 0.36, 0xfde047, [0, 0, -1.30], {
    emissive: 0xf97316, emissiveIntensity: 2.5, opacity: 0.9, transparent: true,
  });
  chargeGlow.visible = false;

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow, mainRotor, tailRotor,
    curHullYaw: null, curTurretYaw: null, kind: "heli", barrelBaseZ: -0.20,
  };
}

// ── 7) 建立 3D 主戰坦克（MBT） ──
function createTankRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  for (const side of [-1, 1]) {
    addPart(hull, 0.56, 0.76, 4.95, 0x18181b, [side * 1.32, 0.38, 0], { roughness: 0.92, metalness: 0.25 });
    for (let wz = -1.95; wz <= 1.95; wz += 0.78) {
      addPart(hull, 0.60, 0.44, 0.44, 0x3f3f46, [side * 1.32, 0.32, wz], { metalness: 0.65, roughness: 0.4 });
    }
    addPart(hull, 0.66, 0.14, 5.10, 0x44403c, [side * 1.32, 0.82, 0], { roughness: 0.65, metalness: 0.35 });
  }

  addPart(hull, 2.24, 0.78, 4.80, 0x57534e, [0, 0.76, 0], { roughness: 0.62, metalness: 0.32 });
  addPart(hull, 2.20, 0.46, 0.92, 0x44403c, [0, 0.82, -2.52], { roughness: 0.58, metalness: 0.38 }, [0.36, 0, 0]);
  addPart(hull, 0.22, 0.14, 0.10, 0xfef08a, [-0.95, 0.92, -2.52], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 0.22, 0.14, 0.10, 0xfef08a, [0.95, 0.92, -2.52], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 1.88, 0.12, 1.10, 0x1c1917, [0, 1.18, 1.65], { metalness: 0.6 });
  addPart(hull, 0.03, 1.45, 0.03, 0x94a3b8, [-0.92, 1.88, 2.15], { metalness: 0.8 });
  addPart(hull, 0.03, 1.25, 0.03, 0x94a3b8, [0.92, 1.78, 2.15], { metalness: 0.8 });

  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.90; z <= 1.90; z += 0.76) {
      addPart(armorGroup, 0.16, 0.54, 0.68, 0x78716c, [side * 1.68, 0.66, z], { metalness: 0.55, roughness: 0.42 });
    }
  }
  hull.add(armorGroup);

  const turret = new THREE.Group();
  turret.position.set(0, 1.18, -0.10);
  hull.add(turret);

  addPart(turret, 2.10, 0.62, 2.55, 0x57534e, [0, 0.31, 0.12], { roughness: 0.58, metalness: 0.38 });
  addPart(turret, 1.96, 0.56, 0.66, 0x44403c, [0, 0.30, -1.24], { roughness: 0.52, metalness: 0.45 }, [0.22, 0, 0]);
  addPart(turret, 1.72, 0.42, 0.58, 0x292524, [0, 0.36, 1.58], { metalness: 0.55 });
  addPart(turret, 0.58, 0.24, 0.58, 0x292524, [0.46, 0.72, 0.22], { metalness: 0.55 });
  addPart(turret, 0.10, 0.12, 0.76, 0x1e293b, [0.46, 0.88, -0.18], { metalness: 0.75 });
  addPart(turret, 0.32, 0.26, 0.32, 0x1e293b, [-0.52, 0.72, -0.78], { metalness: 0.65 });
  addPart(turret, 0.22, 0.14, 0.06, 0xef4444, [-0.52, 0.72, -0.95], { emissive: 0xef4444, emissiveIntensity: 1.2 });
  addPart(turret, 0.22, 0.20, 0.36, 0x1e293b, [-1.14, 0.36, -0.68], { metalness: 0.65 }, [-0.35, 0.3, 0]);
  addPart(turret, 0.22, 0.20, 0.36, 0x1e293b, [1.14, 0.36, -0.68], { metalness: 0.65 }, [-0.35, -0.3, 0]);

  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.34, -1.42);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.52, 0.38, 0.42, 0x292524, [0, 0, -0.12], { metalness: 0.65 });
  addPart(barrelGroup, 0.18, 0.18, 3.05, 0x44403c, [0, 0, -1.65], { metalness: 0.75, roughness: 0.28 });
  addPart(barrelGroup, 0.28, 0.28, 0.62, 0x57534e, [0, 0, -1.48], { metalness: 0.7, roughness: 0.32 });
  addPart(barrelGroup, 0.22, 0.22, 0.18, 0x1c1917, [0, 0, -3.18], { metalness: 0.8 });
  const chargeGlow = addPart(barrelGroup, 0.42, 0.42, 0.46, 0xfde047, [0, 0, -3.28], {
    emissive: 0xef4444, emissiveIntensity: 2.6, opacity: 0.9, transparent: true,
  });
  chargeGlow.visible = false;

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "tank", barrelBaseZ: -1.42,
  };
}

// ── 8) 建立 3D 台灣小黃計程車（路邊叫車上車專用） ──
function createTaxiRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  const wheelZ = [-1.18, 1.16];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.24, 0.56, 0.56, 0x111827, [side * 0.84, 0.28, wz], { roughness: 0.92 });
      addPart(hull, 0.28, 0.26, 0.26, 0xcbd5e1, [side * 0.84, 0.28, wz], { metalness: 0.72, roughness: 0.3 });
    }
  }
  // 經典台灣亮黃車身＋黑色保桿
  addPart(hull, 1.66, 0.48, 3.82, 0xfacc15, [0, 0.56, 0], { roughness: 0.42, metalness: 0.2 });
  addPart(hull, 1.68, 0.18, 0.18, 0x111827, [0, 0.40, -1.92], { roughness: 0.8 });
  addPart(hull, 1.68, 0.18, 0.18, 0x111827, [0, 0.40, 1.92], { roughness: 0.8 });
  // 頭燈與尾燈
  addPart(hull, 0.24, 0.12, 0.06, 0xfef9c3, [-0.58, 0.62, -1.93], { emissive: 0xfef08a, emissiveIntensity: 1.5 });
  addPart(hull, 0.24, 0.12, 0.06, 0xfef9c3, [0.58, 0.62, -1.93], { emissive: 0xfef08a, emissiveIntensity: 1.5 });
  addPart(hull, 0.26, 0.12, 0.06, 0xef4444, [-0.58, 0.62, 1.93], { emissive: 0xef4444, emissiveIntensity: 1.4 });
  addPart(hull, 0.26, 0.12, 0.06, 0xef4444, [0.58, 0.62, 1.93], { emissive: 0xef4444, emissiveIntensity: 1.4 });
  // 座艙與前後擋風玻璃
  addPart(hull, 1.52, 0.54, 1.86, 0xeab308, [0, 1.06, 0.08], { roughness: 0.45, metalness: 0.18 });
  addPart(hull, 1.38, 0.34, 0.08, 0x38bdf8, [0, 1.06, -0.86], { emissive: 0x0284c7, emissiveIntensity: 0.45, roughness: 0.2 });
  addPart(hull, 1.38, 0.30, 0.08, 0x38bdf8, [0, 1.06, 1.02], { emissive: 0x0284c7, emissiveIntensity: 0.35, roughness: 0.2 });
  addPart(hull, 0.05, 0.28, 1.42, 0x1e293b, [-0.77, 1.06, 0.08], { roughness: 0.25 });
  addPart(hull, 0.05, 0.28, 1.42, 0x1e293b, [0.77, 1.06, 0.08], { roughness: 0.25 });
  // 車頂發光 TAXI 燈箱
  addPart(hull, 0.54, 0.18, 0.24, 0xfef08a, [0, 1.42, -0.02], { emissive: 0xfacc15, emissiveIntensity: 2.0 });
  addPart(hull, 0.58, 0.04, 0.28, 0x111827, [0, 1.33, -0.02], { roughness: 0.7 });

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
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "taxi", barrelBaseZ: 0,
  };
}

function createVehicleRigByKind(kind) {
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
  const hasSelfElev = state.aiMode !== "indoor" && Number.isFinite(state.groundElev);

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

    const floorDiff = (veh.floor || selfFloor) - selfFloor;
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
      yOffset = curAlt;
      // 墜毀觸地瞬間觸發二次劇烈爆炸＋火焰衝擊波！
      if (cProg >= 1 && !veh.crashImpactDone) {
        veh.crashImpactDone = true;
        veh.crashing = false;
        veh.wrecked = true;
        spawnExplosion3D(state, vLat, vLng, 0.8, 2.2);
        if (Array.isArray(state.explosions)) {
          state.explosions.push({ lat: vLat, lng: vLng, altM: 0.8, scale: 2.2, startMs: now, endMs: now + 950 });
        }
      }
    } else if (isHeli && isWrecked) {
      yOffset = 0.22;
    } else if (isHeli && veh.isParked) {
      yOffset = 0.05;
    } else if (isHeli && veh.isSelfVehicle) {
      const selfAlt = Math.max(0, Number(veh.altitudeM || 0));
      yOffset = selfAlt + (selfAlt > 0.6 ? Math.sin(tSec * 2.4) * 0.18 : 0);
    } else if (isHeli) {
      yOffset = (Number(veh.altitudeM) || 14) + Math.sin(tSec * 2.4 + i) * 0.45;
    } else if (isWrecked || veh.isParked || veh.isTaxi) {
      yOffset = 0;
    } else {
      yOffset = Math.sin(tSec * 22 + i) * 0.015;
    }
    rig.root.position.set(wp.x, wp.y + yOffset, wp.z);
    rig.root.scale.set(safeBoost, safeBoost, safeBoost);

    const hullHeading = typeof veh.heading === "number" ? veh.heading : (typeof veh.facing === "number" ? veh.facing : null);
    const toPlayerYaw = -Math.atan2(-wp.x, wp.z);
    const targetHullYaw = hullHeading != null && Number.isFinite(hullHeading) ? -hullHeading * DEG2RAD : (toPlayerYaw + 0.45);
    rig.curHullYaw = (rig.curHullYaw === null || veh.isSelfVehicle)
      ? targetHullYaw
      : lerpAngle(rig.curHullYaw, targetHullYaw, Math.min(1, safeDt * 7));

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
        const hoverPitch = veh.isParked ? 0 : (veh.isSelfVehicle ? (veh.isMoving ? -0.10 : 0.02) : 0.14);
        rig.hull.rotation.x = hoverPitch;
        rig.hull.rotation.z = veh.isParked ? 0 : Math.sin(tSec * 1.6 + i) * (veh.isSelfVehicle ? 0.03 : 0.10);
        if (rig.mainRotor) rig.mainRotor.rotation.y = tSec * (veh.isParked ? 4.5 : 28);
        if (rig.tailRotor) rig.tailRotor.rotation.x = tSec * (veh.isParked ? 6.0 : 36);
      } else {
        rig.hull.rotation.x = 0;
        rig.hull.rotation.z = 0;
      }
    }

    if (isParkedOrSelf) {
      rig.turret.rotation.y = 0;
    } else {
      const relTurretTarget = toPlayerYaw - rig.curHullYaw;
      rig.curTurretYaw = rig.curTurretYaw === null ? relTurretTarget : lerpAngle(rig.curTurretYaw, relTurretTarget, Math.min(1, safeDt * 5.5));
      rig.turret.rotation.y = rig.curTurretYaw;
    }

    rig.armorGroup.visible = isAlive && (veh.armor ?? 0) > 0;

    const isCharging = isAlive && Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
    const isMgFiring = isAlive && RAPID_FIRE_KINDS.has(kind) && Boolean(veh.recoilUntil && now < veh.recoilUntil);
    rig.chargeGlow.visible = isCharging || isMgFiring;

    if (isMgFiring) {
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

    // 載具受損 (<35% HP)、墜毀中、或燃燒殘骸持續冒黑煙與火花
    const hpRatio = (veh.maxHp || 100) > 0 ? (veh.hp / (veh.maxHp || 100)) : 1;
    const smokeGap = isCrashing ? 65 : (isWrecked ? 120 : 210);
    if ((isCrashing || isWrecked || hpRatio < 0.35) && now - (rig.lastSmokeAt || 0) >= smokeGap) {
      rig.lastSmokeAt = now;
      const sx = wp.x + (Math.random() - 0.5) * 0.8;
      const sy = wp.y + yOffset + (isHeli ? 0.6 : 1.35);
      const sz = wp.z + (Math.random() - 0.5) * 0.8;
      spawnSmokeOrFirePuff3D(sx, sy, sz, {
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
        vehiclePool.delete(key);
      }
    }
  }

  // 2) 同步 3D 軍規戰利品箱
  const activeCrateKeys = new Set();
  for (let i = 0; i < crates.length; i++) {
    const c = crates[i]?.raw;
    if (!c || c.opened) continue;
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;

    const key = `crate_${c.id || i}`;
    const tier = Math.max(1, Math.min(5, Number(c.tier || 1)));
    const isQuest = Boolean(c.isRoadQuestItem);
    const sig = `${tier}_${isQuest ? 1 : 0}`;
    activeCrateKeys.add(key);

    let rig = cratePool.get(key);
    if (!rig || rig.sig !== sig) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = createCrateRig(tier, isQuest);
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
    rig.root.position.set(wp.x, wp.y, wp.z);
    rig.root.rotation.y = -Math.atan2(-wp.x, wp.z) + 0.38;

    if (rig.beacon) {
      rig.beacon.position.y = 0.96 + Math.sin(tSec * 3.4 + i) * 0.10;
      rig.beacon.rotation.y = tSec * 2.2;
    }
  }

  for (const [key, rig] of cratePool.entries()) {
    if (!activeCrateKeys.has(key)) {
      rig.root.visible = false;
      if (!rig.hiddenAt) rig.hiddenAt = now;
      if (now - rig.hiddenAt > 8500 || cratePool.size > 28) {
        if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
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
  }
  for (const rig of cratePool.values()) {
    if (worldRoot && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
  }
  vehiclePool.clear();
  cratePool.clear();
}
