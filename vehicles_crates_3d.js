// ==========================================================
// GLOBAL AR HUNT v10.0 - 3D 裝甲載具（悍馬車／裝甲車／主戰坦克）與軍規戰利品箱系統 (vehicles_crates_3d.js)
// 1. 新增 3D「武裝悍馬突擊車 (Humvee)」：4x4 越野車體、車頂 360° 防彈護盾重機槍塔與連射火光
// 2. 裝甲運兵車 (APC) 與主戰坦克 (MBT)：車體依行進方向轉向、砲塔獨立鎖定玩家旋轉
// 3. 雙層裝甲視覺連動：外層護甲歸零時自動剝落側面裝甲板；主砲蓄力／機槍連射連動火光與後座
// 4. 軍規 3D 戰利品箱：依 T1~T5 稀有度顯示邊框與發光燈條，道路任務箱附帶旋轉金色信標
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=10.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

const CRATE_TIER_STYLES = {
  1: { body: 0x475569, lid: 0x64748b, trim: 0x1e293b, glow: 0xd1d5db },
  2: { body: 0x365314, lid: 0x4d7c0f, trim: 0x1a2e05, glow: 0x4ade80 },
  3: { body: 0x1e3a8a, lid: 0x2563eb, trim: 0x172554, glow: 0x60a5fa },
  4: { body: 0x4c1d95, lid: 0x6d28d9, trim: 0x2e1065, glow: 0xc084fc },
  5: { body: 0x78350f, lid: 0xb45309, trim: 0x451a03, glow: 0xfbbf24 },
};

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

// ── 建立 3D 武裝悍馬突擊車（Humvee，車頭朝 -Z，車底 y=0） ──
function createHumveeRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  // 4x4 越野寬輪與金屬輪轂
  const wheelZ = [-1.22, 1.18];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.34, 0.68, 0.68, 0x111827, [side * 0.96, 0.34, wz], { roughness: 0.92 });
      addPart(hull, 0.38, 0.32, 0.32, 0x64748b, [side * 0.96, 0.34, wz], { metalness: 0.65, roughness: 0.35 });
    }
  }

  // 底盤與寬扁引擎蓋（沙漠戰術黃塗裝）
  addPart(hull, 1.84, 0.56, 3.55, 0xa16207, [0, 0.66, 0], { roughness: 0.72, metalness: 0.18 });
  // 車頭水箱護罩＋前防撞牛欄＋頭燈
  addPart(hull, 1.56, 0.42, 0.14, 0x1e293b, [0, 0.72, -1.78], { metalness: 0.6 });
  addPart(hull, 1.88, 0.24, 0.18, 0x0f172a, [0, 0.56, -1.88], { metalness: 0.7 });
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [-0.68, 0.74, -1.84], { emissive: 0xfacc15, emissiveIntensity: 1.2 });
  addPart(hull, 0.20, 0.14, 0.08, 0xfef08a, [0.68, 0.74, -1.84], { emissive: 0xfacc15, emissiveIntensity: 1.2 });

  // 乘員座艙與雙片防彈擋風玻璃
  addPart(hull, 1.78, 0.62, 1.72, 0x854d0e, [0, 1.22, 0.16], { roughness: 0.7, metalness: 0.2 });
  addPart(hull, 0.72, 0.34, 0.08, 0x38bdf8, [-0.42, 1.22, -0.71], { emissive: 0x0284c7, emissiveIntensity: 0.65, roughness: 0.2 });
  addPart(hull, 0.72, 0.34, 0.08, 0x38bdf8, [0.42, 1.22, -0.71], { emissive: 0x0284c7, emissiveIntensity: 0.65, roughness: 0.2 });
  // 兩側車窗
  addPart(hull, 0.06, 0.32, 1.28, 0x1e293b, [-0.90, 1.22, 0.16], { metalness: 0.5 });
  addPart(hull, 0.06, 0.32, 1.28, 0x1e293b, [0.90, 1.22, 0.16], { metalness: 0.5 });
  // 斜背尾艙蓋＋車尾備胎＋通訊天線
  addPart(hull, 1.74, 0.44, 0.88, 0x854d0e, [0, 1.12, 1.32], { roughness: 0.72 }, [0.38, 0, 0]);
  addPart(hull, 0.56, 0.56, 0.24, 0x111827, [0, 0.78, 1.84], { roughness: 0.92 });
  addPart(hull, 0.025, 1.15, 0.025, 0x94a3b8, [-0.80, 1.78, 1.56], { metalness: 0.8 });

  // 側面附加輕型裝甲板（外層護甲 > 0 時顯示）
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.10, 0.52, 1.62, 0x475569, [side * 0.96, 0.96, 0.16], { metalness: 0.62, roughness: 0.38 });
  }
  addPart(armorGroup, 1.76, 0.18, 0.16, 0x334155, [0, 0.92, -1.86], { metalness: 0.65 });
  hull.add(armorGroup);

  // 車頂 360° 旋轉重機槍塔（含防彈護盾與 .50 重機槍）
  const turret = new THREE.Group();
  turret.position.set(0, 1.54, 0.12);
  hull.add(turret);

  // 槍塔底座環＋前側防彈護盾
  addPart(turret, 0.74, 0.12, 0.74, 0x334155, [0, 0.06, 0], { metalness: 0.65 });
  addPart(turret, 0.64, 0.46, 0.06, 0x475569, [0, 0.34, -0.34], { metalness: 0.65, roughness: 0.35 });
  addPart(turret, 0.06, 0.42, 0.32, 0x334155, [-0.34, 0.32, -0.20], { metalness: 0.6 }, [0, 0.25, 0]);
  addPart(turret, 0.06, 0.42, 0.32, 0x334155, [0.34, 0.32, -0.20], { metalness: 0.6 }, [0, -0.25, 0]);

  // .50 重機槍組（連射時後座震動＋槍口火光）
  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.38, -0.32);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.14, 0.16, 0.46, 0x1e293b, [0, 0, -0.04], { metalness: 0.75 });
  addPart(barrelGroup, 0.14, 0.18, 0.18, 0x3f6212, [-0.14, -0.04, -0.04], { roughness: 0.75 }); // 彈鏈箱
  addPart(barrelGroup, 0.065, 0.065, 0.88, 0x475569, [0, 0.02, -0.68], { metalness: 0.8, roughness: 0.25 });

  // 機槍口十字火光（連射瞬間點亮）
  const chargeGlow = new THREE.Group();
  chargeGlow.position.set(0, 0.02, -1.16);
  addPart(chargeGlow, 0.34, 0.07, 0.07, 0xfb923c, [0, 0, -0.04], { emissive: 0xf97316, emissiveIntensity: 2.6, transparent: true, opacity: 0.92 });
  addPart(chargeGlow, 0.07, 0.34, 0.07, 0xfb923c, [0, 0, -0.04], { emissive: 0xf97316, emissiveIntensity: 2.6, transparent: true, opacity: 0.92 });
  addPart(chargeGlow, 0.14, 0.14, 0.18, 0xfef08a, [0, 0, -0.06], { emissive: 0xfef08a, emissiveIntensity: 3.0, transparent: true, opacity: 0.96 });
  chargeGlow.visible = false;
  barrelGroup.add(chargeGlow);

  return {
    root, hull, turret, barrelGroup, armorGroup, chargeGlow,
    curHullYaw: null, curTurretYaw: null, kind: "humvee", barrelBaseZ: -0.32,
  };
}

// ── 建立 3D 裝甲運兵車（APC，車頭朝 -Z，車底 y=0） ──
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

// ── 建立 3D 主戰坦克（MBT，車頭朝 -Z，車底 y=0） ──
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
  if (!worldRoot) return false;

  const tSec = now * 0.001;
  const safeDt = Math.min(0.1, Number.isFinite(dt) ? dt : 0.016);

  // 1) 同步 3D 裝甲載具（悍馬車／裝甲車／主戰坦克）
  const activeVehKeys = new Set();
  for (let i = 0; i < vehicles.length; i++) {
    const item = vehicles[i];
    const veh = item?.raw;
    if (!veh || (veh.hp ?? 0) <= 0) continue;
    const key = `veh_${veh.id || i}`;
    const kind = veh.isTank ? "tank" : ((veh.isHumvee || veh.kind === "humvee") ? "humvee" : "apc");
    activeVehKeys.add(key);

    let rig = vehiclePool.get(key);
    if (!rig || rig.kind !== kind) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = kind === "tank" ? createTankRig() : (kind === "humvee" ? createHumveeRig() : createApcRig());
      worldRoot.add(rig.root);
      vehiclePool.set(key, rig);
    }

    const vLat = veh.dispLat ?? veh.lat;
    const vLng = veh.dispLng ?? veh.lng;
    const floorDiff = (veh.floor || state.floor) - state.floor;
    const wp = geoToWorldPos(state.lat, state.lng, vLat, vLng, floorDiff);

    const engineVib = Math.sin(tSec * 22 + i) * 0.015;
    rig.root.position.set(wp.x, wp.y + engineVib, wp.z);
    rig.root.scale.set(sizeBoost, sizeBoost, sizeBoost);

    let hullHeading = typeof veh.heading === "number" ? veh.heading : (typeof veh.facing === "number" ? veh.facing : null);
    const toPlayerYaw = -Math.atan2(-wp.x, wp.z);
    const targetHullYaw = hullHeading != null && !Number.isNaN(hullHeading) ? -hullHeading * DEG2RAD : (toPlayerYaw + 0.45);
    rig.curHullYaw = rig.curHullYaw === null ? targetHullYaw : lerpAngle(rig.curHullYaw, targetHullYaw, Math.min(1, safeDt * 6));
    rig.hull.rotation.y = rig.curHullYaw;

    const relTurretTarget = toPlayerYaw - rig.curHullYaw;
    rig.curTurretYaw = rig.curTurretYaw === null ? relTurretTarget : lerpAngle(rig.curTurretYaw, relTurretTarget, Math.min(1, safeDt * 5.5));
    rig.turret.rotation.y = rig.curTurretYaw;

    rig.armorGroup.visible = (veh.armor ?? 0) > 0;

    const isCharging = Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
    const isMgFiring = kind === "humvee" && Boolean(veh.recoilUntil && now < veh.recoilUntil);
    rig.chargeGlow.visible = isCharging || isMgFiring;

    if (isMgFiring) {
      rig.chargeGlow.rotation.z = tSec * 42;
      rig.barrelGroup.position.z = rig.barrelBaseZ + 0.06;
    } else if (isCharging) {
      const pulse = 0.85 + Math.sin(tSec * 18) * 0.35;
      rig.chargeGlow.scale.set(pulse, pulse, pulse);
      rig.barrelGroup.position.z = rig.barrelBaseZ + Math.sin(tSec * 26) * 0.04;
    } else {
      rig.barrelGroup.position.z = rig.barrelBaseZ;
    }
  }

  for (const [key, rig] of vehiclePool.entries()) {
    if (!activeVehKeys.has(key)) {
      if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      vehiclePool.delete(key);
    }
  }

  // 2) 同步 3D 軍規戰利品箱
  const activeCrateKeys = new Set();
  for (let i = 0; i < crates.length; i++) {
    const c = crates[i]?.raw;
    if (!c || c.opened) continue;
    const key = `crate_${c.id || i}`;
    const tier = Math.max(1, Math.min(5, Number(c.tier || 1)));
    const isQuest = Boolean(c.isRoadQuestItem);
    const sig = `${tier}_${isQuest ? 1 : 0}`;
    activeCrateKeys.add(key);

    let rig = cratePool.get(key);
    if (!rig || rig.sig !== sig) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = createCrateRig(tier, isQuest);
      worldRoot.add(rig.root);
      cratePool.set(key, rig);
    }

    const wp = geoToWorldPos(state.lat, state.lng, c.lat, c.lng, 0);
    rig.root.position.set(wp.x, wp.y, wp.z);
    rig.root.rotation.y = -Math.atan2(-wp.x, wp.z) + 0.38;

    if (rig.beacon) {
      rig.beacon.position.y = 0.96 + Math.sin(tSec * 3.4 + i) * 0.10;
      rig.beacon.rotation.y = tSec * 2.2;
    }
  }

  for (const [key, rig] of cratePool.entries()) {
    if (!activeCrateKeys.has(key)) {
      if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      cratePool.delete(key);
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
