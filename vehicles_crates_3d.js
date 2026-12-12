// ==========================================================
// GLOBAL AR HUNT v10.0 - 3D 裝甲載具與軍規戰利品箱系統 (vehicles_crates_3d.js)
// 1. 裝甲運兵車 (APC) 與主戰坦克 (MBT)：車體依行進方向轉向、砲塔獨立鎖定玩家旋轉
// 2. 雙層裝甲視覺連動：外層護甲歸零時自動剝落側面反應裝甲板；主砲蓄力時砲口亮起警示光並連動後座
// 3. 軍規 3D 戰利品箱：依 T1~T5 稀有度顯示邊框與發光燈條，道路任務箱附帶旋轉金色信標
// 4. 全部件共用單一 Unit BoxGeometry，維持低面數體素風格與手機 60 FPS 流暢度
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

// ── 建立 3D 裝甲運兵車（APC，車頭朝 -Z，車底 y=0） ──
function createApcRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  // 8x8 輪組（左右各 4 顆越野裝甲輪＋輪轂）
  const wheelZ = [-1.45, -0.50, 0.50, 1.45];
  for (const side of [-1, 1]) {
    for (const wz of wheelZ) {
      addPart(hull, 0.34, 0.72, 0.72, 0x111827, [side * 1.12, 0.36, wz], { roughness: 0.92 });
      addPart(hull, 0.38, 0.34, 0.34, 0x475569, [side * 1.12, 0.36, wz], { metalness: 0.65, roughness: 0.35 });
    }
  }

  // 主裝甲車體
  addPart(hull, 2.08, 0.92, 4.10, 0x3f6212, [0, 0.92, 0], { roughness: 0.68, metalness: 0.25 });
  // 傾斜首上裝甲板＋前防撞桿
  addPart(hull, 2.02, 0.52, 0.78, 0x365314, [0, 0.98, -2.18], { roughness: 0.65, metalness: 0.3 }, [0.45, 0, 0]);
  addPart(hull, 2.16, 0.20, 0.22, 0x1e293b, [0, 0.62, -2.35], { metalness: 0.6 });
  // 駕駛防彈觀測窗＋頭燈
  addPart(hull, 0.68, 0.16, 0.08, 0x38bdf8, [-0.42, 1.24, -2.02], { emissive: 0x0284c7, emissiveIntensity: 0.75, roughness: 0.2 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef08a, [-0.82, 0.88, -2.26], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 0.22, 0.14, 0.08, 0xfef08a, [0.82, 0.88, -2.26], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  // 車尾登車跳板＋散熱網
  addPart(hull, 1.56, 0.74, 0.12, 0x334155, [0, 0.88, 2.08], { metalness: 0.5 });
  addPart(hull, 0.92, 0.10, 0.74, 0x1e293b, [0.46, 1.40, -1.15], { metalness: 0.55 });
  // 通訊天線
  addPart(hull, 0.03, 1.25, 0.03, 0x94a3b8, [-0.86, 1.98, 1.65], { metalness: 0.8 });

  // 側面附加反應裝甲板（外層護甲 > 0 時顯示）
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    addPart(armorGroup, 0.14, 0.56, 3.65, 0x334155, [side * 1.12, 0.96, 0], { metalness: 0.55, roughness: 0.45 });
    for (let z = -1.35; z <= 1.35; z += 0.90) {
      addPart(armorGroup, 0.18, 0.42, 0.76, 0x475569, [side * 1.14, 0.96, z], { metalness: 0.65, roughness: 0.35 });
    }
  }
  hull.add(armorGroup);

  // 獨立旋轉砲塔（30mm 機砲＋光電觀瞄＋同軸機槍）
  const turret = new THREE.Group();
  turret.position.set(0, 1.40, 0.15);
  hull.add(turret);

  addPart(turret, 1.24, 0.48, 1.45, 0x365314, [0, 0.24, 0], { roughness: 0.62, metalness: 0.32 });
  addPart(turret, 0.92, 0.22, 0.78, 0x334155, [0, 0.54, 0.18], { metalness: 0.5 });
  // 砲塔兩側煙霧彈發射器
  addPart(turret, 0.18, 0.18, 0.32, 0x1e293b, [-0.68, 0.30, -0.35], { metalness: 0.6 }, [-0.35, 0.25, 0]);
  addPart(turret, 0.18, 0.18, 0.32, 0x1e293b, [0.68, 0.30, -0.35], { metalness: 0.6 }, [-0.35, -0.25, 0]);
  // 觀瞄光學盒
  addPart(turret, 0.26, 0.22, 0.28, 0x1e293b, [0.38, 0.58, -0.32], { metalness: 0.6 });
  addPart(turret, 0.18, 0.12, 0.06, 0xf97316, [0.38, 0.58, -0.47], { emissive: 0xf97316, emissiveIntensity: 1.0 });

  // 砲管組（支援蓄力光效與後座）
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

  return { root, hull, turret, barrelGroup, armorGroup, chargeGlow, curHullYaw: null, curTurretYaw: null, kind: "apc" };
}

// ── 建立 3D 主戰坦克（MBT，車頭朝 -Z，車底 y=0） ──
function createTankRig() {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  root.add(hull);

  // 左右履帶總成＋負重輪
  for (const side of [-1, 1]) {
    addPart(hull, 0.56, 0.76, 4.95, 0x18181b, [side * 1.32, 0.38, 0], { roughness: 0.92, metalness: 0.25 });
    for (let wz = -1.95; wz <= 1.95; wz += 0.78) {
      addPart(hull, 0.60, 0.44, 0.44, 0x3f3f46, [side * 1.32, 0.32, wz], { metalness: 0.65, roughness: 0.4 });
    }
    // 履帶上緣擋泥板
    addPart(hull, 0.66, 0.14, 5.10, 0x44403c, [side * 1.32, 0.82, 0], { roughness: 0.65, metalness: 0.35 });
  }

  // 主複合裝甲車身
  addPart(hull, 2.24, 0.78, 4.80, 0x57534e, [0, 0.76, 0], { roughness: 0.62, metalness: 0.32 });
  // 首上楔形裝甲＋頭燈
  addPart(hull, 2.20, 0.46, 0.92, 0x44403c, [0, 0.82, -2.52], { roughness: 0.58, metalness: 0.38 }, [0.36, 0, 0]);
  addPart(hull, 0.22, 0.14, 0.10, 0xfef08a, [-0.95, 0.92, -2.52], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  addPart(hull, 0.22, 0.14, 0.10, 0xfef08a, [0.95, 0.92, -2.52], { emissive: 0xfacc15, emissiveIntensity: 1.1 });
  // 車尾動力艙散熱百葉
  addPart(hull, 1.88, 0.12, 1.10, 0x1c1917, [0, 1.18, 1.65], { metalness: 0.6 });
  // 雙通訊天線
  addPart(hull, 0.03, 1.45, 0.03, 0x94a3b8, [-0.92, 1.88, 2.15], { metalness: 0.8 });
  addPart(hull, 0.03, 1.25, 0.03, 0x94a3b8, [0.92, 1.78, 2.15], { metalness: 0.8 });

  // 側面 ERA 爆炸反應裝甲裙板（外層護甲 > 0 時顯示）
  const armorGroup = new THREE.Group();
  for (const side of [-1, 1]) {
    for (let z = -1.90; z <= 1.90; z += 0.76) {
      addPart(armorGroup, 0.16, 0.54, 0.68, 0x78716c, [side * 1.68, 0.66, z], { metalness: 0.55, roughness: 0.42 });
    }
  }
  hull.add(armorGroup);

  // 獨立旋轉主戰砲塔（低矮楔形＋尾艙＋車長機槍）
  const turret = new THREE.Group();
  turret.position.set(0, 1.18, -0.10);
  hull.add(turret);

  addPart(turret, 2.10, 0.62, 2.55, 0x57534e, [0, 0.31, 0.12], { roughness: 0.58, metalness: 0.38 });
  // 砲塔正面楔形強化甲
  addPart(turret, 1.96, 0.56, 0.66, 0x44403c, [0, 0.30, -1.24], { roughness: 0.52, metalness: 0.45 }, [0.22, 0, 0]);
  // 砲塔尾艙置物籃
  addPart(turret, 1.72, 0.42, 0.58, 0x292524, [0, 0.36, 1.58], { metalness: 0.55 });
  // 車長觀測塔＋遙控機槍
  addPart(turret, 0.58, 0.24, 0.58, 0x292524, [0.46, 0.72, 0.22], { metalness: 0.55 });
  addPart(turret, 0.10, 0.12, 0.76, 0x1e293b, [0.46, 0.88, -0.18], { metalness: 0.75 });
  // 砲長主瞄準鏡（紅橘色熱像儀亮點）
  addPart(turret, 0.32, 0.26, 0.32, 0x1e293b, [-0.52, 0.72, -0.78], { metalness: 0.65 });
  addPart(turret, 0.22, 0.14, 0.06, 0xef4444, [-0.52, 0.72, -0.95], { emissive: 0xef4444, emissiveIntensity: 1.2 });
  // 砲塔側邊煙霧彈發射器
  addPart(turret, 0.22, 0.20, 0.36, 0x1e293b, [-1.14, 0.36, -0.68], { metalness: 0.65 }, [-0.35, 0.3, 0]);
  addPart(turret, 0.22, 0.20, 0.36, 0x1e293b, [1.14, 0.36, -0.68], { metalness: 0.65 }, [-0.35, -0.3, 0]);

  // 120mm 滑膛主砲（含砲盾、抽煙裝置與砲口蓄力警示）
  const barrelGroup = new THREE.Group();
  barrelGroup.position.set(0, 0.34, -1.42);
  turret.add(barrelGroup);
  addPart(barrelGroup, 0.52, 0.38, 0.42, 0x292524, [0, 0, -0.12], { metalness: 0.65 });
  addPart(barrelGroup, 0.18, 0.18, 3.05, 0x44403c, [0, 0, -1.65], { metalness: 0.75, roughness: 0.28 });
  // 中段抽煙裝置（Bore Evacuator）
  addPart(barrelGroup, 0.28, 0.28, 0.62, 0x57534e, [0, 0, -1.48], { metalness: 0.7, roughness: 0.32 });
  addPart(barrelGroup, 0.22, 0.22, 0.18, 0x1c1917, [0, 0, -3.18], { metalness: 0.8 });
  const chargeGlow = addPart(barrelGroup, 0.42, 0.42, 0.46, 0xfde047, [0, 0, -3.28], {
    emissive: 0xef4444, emissiveIntensity: 2.6, opacity: 0.9, transparent: true,
  });
  chargeGlow.visible = false;

  return { root, hull, turret, barrelGroup, armorGroup, chargeGlow, curHullYaw: null, curTurretYaw: null, kind: "tank" };
}

// ── 建立 3D 軍規戰利品箱（底面 y=0，支援 T1~T5 與道路任務金色信標） ──
function createCrateRig(tier = 1, isQuest = false) {
  const root = new THREE.Group();
  const st = isQuest
    ? { body: 0x854d0e, lid: 0xca8a04, trim: 0x422006, glow: 0xfde047 }
    : (CRATE_TIER_STYLES[tier] || CRATE_TIER_STYLES[1]);

  // 箱體主體
  addPart(root, 0.86, 0.52, 0.56, st.body, [0, 0.26, 0], { roughness: 0.65, metalness: 0.28 });
  // 頂部強化箱蓋
  addPart(root, 0.92, 0.13, 0.62, st.lid, [0, 0.56, 0], { roughness: 0.58, metalness: 0.35 });
  // 四角防撞護條
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addPart(root, 0.08, 0.64, 0.08, st.trim, [sx * 0.43, 0.32, sz * 0.28], { metalness: 0.5 });
    }
  }
  // 前側雙金屬鎖扣
  addPart(root, 0.09, 0.16, 0.05, 0xcbd5e1, [-0.24, 0.48, -0.30], { metalness: 0.82, roughness: 0.25 });
  addPart(root, 0.09, 0.16, 0.05, 0xcbd5e1, [0.24, 0.48, -0.30], { metalness: 0.82, roughness: 0.25 });
  // 兩側提把
  addPart(root, 0.06, 0.12, 0.26, 0x1e293b, [-0.46, 0.34, 0], { metalness: 0.65 });
  addPart(root, 0.06, 0.12, 0.26, 0x1e293b, [0.46, 0.34, 0], { metalness: 0.65 });

  // 稀有度狀態發光燈條（前後皆可見）
  const glowStripF = addPart(root, 0.32, 0.055, 0.04, st.glow, [0, 0.56, -0.315], {
    emissive: st.glow, emissiveIntensity: 1.5, roughness: 0.2,
  });
  const glowStripB = addPart(root, 0.32, 0.055, 0.04, st.glow, [0, 0.56, 0.315], {
    emissive: st.glow, emissiveIntensity: 1.5, roughness: 0.2,
  });

  // 浮空信標（高階箱 T4/T5 或任務物資箱於上方顯示旋轉菱晶）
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

  // 1) 同步 3D 裝甲載具
  const activeVehKeys = new Set();
  for (let i = 0; i < vehicles.length; i++) {
    const item = vehicles[i];
    const veh = item?.raw;
    if (!veh || (veh.hp ?? 0) <= 0) continue;
    const key = `veh_${veh.id || i}`;
    const kind = veh.isTank ? "tank" : "apc";
    activeVehKeys.add(key);

    let rig = vehiclePool.get(key);
    if (!rig || rig.kind !== kind) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = kind === "tank" ? createTankRig() : createApcRig();
      worldRoot.add(rig.root);
      vehiclePool.set(key, rig);
    }

    const vLat = veh.dispLat ?? veh.lat;
    const vLng = veh.dispLng ?? veh.lng;
    const floorDiff = (veh.floor || state.floor) - state.floor;
    const wp = geoToWorldPos(state.lat, state.lng, vLat, vLng, floorDiff);

    // 引擎微幅怠速震動
    const engineVib = Math.sin(tSec * 22 + i) * 0.015;
    rig.root.position.set(wp.x, wp.y + engineVib, wp.z);
    rig.root.scale.set(sizeBoost, sizeBoost, sizeBoost);

    // 車體朝向（依載具行進方向平順轉向）
    let hullHeading = typeof veh.heading === "number" ? veh.heading : (typeof veh.facing === "number" ? veh.facing : null);
    const toPlayerYaw = -Math.atan2(-wp.x, wp.z);
    const targetHullYaw = hullHeading != null && !Number.isNaN(hullHeading) ? -hullHeading * DEG2RAD : (toPlayerYaw + 0.45);
    rig.curHullYaw = rig.curHullYaw === null ? targetHullYaw : lerpAngle(rig.curHullYaw, targetHullYaw, Math.min(1, safeDt * 6));
    rig.hull.rotation.y = rig.curHullYaw;

    // 砲塔獨立鎖定玩家方向（相對車體旋轉）
    const relTurretTarget = toPlayerYaw - rig.curHullYaw;
    rig.curTurretYaw = rig.curTurretYaw === null ? relTurretTarget : lerpAngle(rig.curTurretYaw, relTurretTarget, Math.min(1, safeDt * 5.5));
    rig.turret.rotation.y = rig.curTurretYaw;

    // 雙層裝甲狀態：外層護甲歸零時隱藏側面反應裝甲板
    rig.armorGroup.visible = (veh.armor ?? 0) > 0;

    // 主砲蓄力警示光與砲管微動
    const isCharging = Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
    rig.chargeGlow.visible = isCharging;
    if (isCharging) {
      const pulse = 0.85 + Math.sin(tSec * 18) * 0.35;
      rig.chargeGlow.scale.set(pulse, pulse, pulse);
      rig.barrelGroup.position.z = (kind === "tank" ? -1.42 : -0.72) + Math.sin(tSec * 26) * 0.04;
    } else {
      rig.barrelGroup.position.z = kind === "tank" ? -1.42 : -0.72;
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
    // 面向玩家偏一點斜角，立體感最佳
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
