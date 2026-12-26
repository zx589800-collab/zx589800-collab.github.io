// ==========================================================
// GLOBAL AR HUNT V11.5 - 第一人稱真 3D 體素拋彈殼與彈鏈節物理池 (shells_3d.js)
// 1. 全版本對齊 V11.5，直接從 weapons_3d.js 的 rig.ejectAnchor 3D 座標拋出，直屏／橫屏／機瞄／VR 雙眼零偏移
// 2. 新增分型物件回收池 (recyclePool)，連發射擊時複用既有 THREE.Group/Mesh，顯著降低行動端 GC 負擔與發熱
// 3. 完整保留黃銅瓶頸彈、12G 紅殼銅底、40mm 粗短彈筒、LMG 可散彈鏈節、火箭尾煙與上限 20 顆動態回收
// ==========================================================
import { THREE, getVoxelMaterial } from "./scene3d.js?v=11.5";

const MAX_ACTIVE_SHELLS = 20;
const MAX_RECYCLE_PER_KEY = 8;
const GRAVITY_MPS2 = -5.8;

const _tmpLocalPos = new THREE.Vector3();
const _tmpWorldPos = new THREE.Vector3();

let shellRoot = null;
const activeItems = [];

// ── 共用幾何體快取與物件回收池（避免連發開火重複配置 GPU／JS 記憶體） ──
const geomCache = new Map();
const recyclePool = new Map();

function getCylGeom(rTop, rBot, len, segs = 8) {
  const key = `c_${rTop}_${rBot}_${len}_${segs}`;
  if (geomCache.has(key)) return geomCache.get(key);
  const g = new THREE.CylinderGeometry(rTop, rBot, len, segs);
  g.rotateX(Math.PI * 0.5);
  geomCache.set(key, g);
  return g;
}

function getBoxGeom(w, h, d) {
  const key = `b_${w}_${h}_${d}`;
  if (geomCache.has(key)) return geomCache.get(key);
  const g = new THREE.BoxGeometry(w, h, d);
  geomCache.set(key, g);
  return g;
}

function getPoolKey(modelId, isBeltLink, isSmokePuff) {
  if (isSmokePuff) return "smoke";
  if (isBeltLink) return "link";
  if (modelId === "shotgun" || modelId === "gl" || modelId === "sniper" || modelId === "lmg") return modelId;
  if (modelId === "pistol" || modelId === "smg") return "pistol";
  return "rifle";
}

function buildShellMesh(modelId, isBeltLink = false, isSmokePuff = false) {
  const group = new THREE.Group();

  if (isSmokePuff) {
    const mat = getVoxelMaterial(0xcbd5e1, {
      transparent: true,
      opacity: 0.55,
      roughness: 0.95,
      metalness: 0.0,
    });
    const m = new THREE.Mesh(getBoxGeom(0.042, 0.042, 0.042), mat);
    group.add(m);
    return group;
  }

  if (isBeltLink) {
    const matLink = getVoxelMaterial(0x1e293b, { metalness: 0.72, roughness: 0.35 });
    const clip = new THREE.Mesh(getBoxGeom(0.014, 0.008, 0.016), matLink);
    const tab = new THREE.Mesh(getBoxGeom(0.006, 0.010, 0.008), matLink);
    tab.position.set(0.007, 0.003, 0);
    group.add(clip, tab);
    return group;
  }

  const matBrass = getVoxelMaterial(0xf59e0b, { metalness: 0.88, roughness: 0.22 });
  const matRim = getVoxelMaterial(0xfde047, { metalness: 0.92, roughness: 0.18 });
  const matHole = getVoxelMaterial(0x0f172a, { metalness: 0.2, roughness: 0.9 });

  if (modelId === "shotgun") {
    const matRed = getVoxelMaterial(0xdc2626, { metalness: 0.12, roughness: 0.45 });
    const hull = new THREE.Mesh(getCylGeom(0.0088, 0.0088, 0.028, 8), matRed);
    hull.position.z = -0.005;
    const brass = new THREE.Mesh(getCylGeom(0.0092, 0.0092, 0.011, 8), matBrass);
    brass.position.z = 0.013;
    const rim = new THREE.Mesh(getCylGeom(0.0102, 0.0102, 0.0025, 8), matRim);
    rim.position.z = 0.019;
    const mouth = new THREE.Mesh(getCylGeom(0.0068, 0.0068, 0.002, 8), matHole);
    mouth.position.z = -0.019;
    group.add(hull, brass, rim, mouth);
    return group;
  }

  if (modelId === "gl") {
    const matOlive = getVoxelMaterial(0xca8a04, { metalness: 0.75, roughness: 0.3 });
    const body = new THREE.Mesh(getCylGeom(0.014, 0.014, 0.032, 10), matOlive);
    const rim = new THREE.Mesh(getCylGeom(0.0155, 0.0155, 0.004, 10), matRim);
    rim.position.z = 0.016;
    const mouth = new THREE.Mesh(getCylGeom(0.0115, 0.0115, 0.002, 10), matHole);
    mouth.position.z = -0.016;
    group.add(body, rim, mouth);
    return group;
  }

  // 手槍 / 衝鋒槍 / 步槍 / 輕機槍 / 狙擊槍
  const isPistol = modelId === "pistol" || modelId === "smg";
  const isSniper = modelId === "sniper";
  const isLmg = modelId === "lmg";

  const r = isSniper ? 0.0064 : (isLmg ? 0.0054 : (isPistol ? 0.0046 : 0.0050));
  const bodyLen = isSniper ? 0.034 : (isLmg ? 0.028 : (isPistol ? 0.018 : 0.024));

  const body = new THREE.Mesh(getCylGeom(r, r, bodyLen, 8), matBrass);
  const rim = new THREE.Mesh(getCylGeom(r * 1.12, r * 1.12, 0.0024, 8), matRim);
  rim.position.z = bodyLen * 0.5 + 0.001;
  group.add(body, rim);

  if (!isPistol) {
    const neckLen = bodyLen * 0.36;
    const neck = new THREE.Mesh(getCylGeom(r * 0.68, r * 0.96, neckLen, 8), matBrass);
    neck.position.z = -(bodyLen * 0.5 + neckLen * 0.45);
    const mouth = new THREE.Mesh(getCylGeom(r * 0.52, r * 0.52, 0.002, 8), matHole);
    mouth.position.z = -(bodyLen * 0.5 + neckLen * 0.92);
    group.add(neck, mouth);
  } else {
    const mouth = new THREE.Mesh(getCylGeom(r * 0.74, r * 0.74, 0.002, 8), matHole);
    mouth.position.z = -(bodyLen * 0.5 + 0.0008);
    group.add(mouth);
  }

  return group;
}

function acquireShellMesh(modelId, isBeltLink = false, isSmokePuff = false) {
  const poolKey = getPoolKey(modelId, isBeltLink, isSmokePuff);
  const bucket = recyclePool.get(poolKey);
  if (bucket && bucket.length > 0) {
    const mesh = bucket.pop();
    mesh.scale.set(1, 1, 1);
    mesh.rotation.set(0, 0, 0);
    return { mesh, poolKey };
  }
  return { mesh: buildShellMesh(modelId, isBeltLink, isSmokePuff), poolKey };
}

function releaseShellItem(item) {
  if (!item?.mesh) return;
  if (item.mesh.parent) item.mesh.parent.remove(item.mesh);
  const key = item.poolKey;
  if (!key) return;
  let bucket = recyclePool.get(key);
  if (!bucket) {
    bucket = [];
    recyclePool.set(key, bucket);
  }
  if (bucket.length < MAX_RECYCLE_PER_KEY) {
    bucket.push(item.mesh);
  }
}

function ensureShellRoot(vmRoot) {
  const host = vmRoot?.parent || vmRoot;
  if (!host) return null;
  if (!shellRoot) {
    shellRoot = new THREE.Group();
    shellRoot.name = "Shells3DRoot";
  }
  if (shellRoot.parent !== host) {
    host.add(shellRoot);
  }
  return shellRoot;
}

function pushPoolItem(item) {
  if (!shellRoot) return;
  while (activeItems.length >= MAX_ACTIVE_SHELLS) {
    const old = activeItems.shift();
    releaseShellItem(old);
  }
  shellRoot.add(item.mesh);
  activeItems.push(item);
}

/**
 * 於 3D 槍械拋殼口即時生成 3D 體素彈殼
 * @param {object} params
 * @param {THREE.Object3D} params.vmRoot - scene3d 的 viewmodel 根節點
 * @param {THREE.Object3D} params.ejectAnchor - 當前 3D 槍械的拋殼口節點
 * @param {string} params.modelId - pistol / smg / rifle / shotgun / lmg / sniper / gl / rocket
 * @param {number} [params.count=1] - 拋殼數量（DP-12 雙管為 2）
 * @param {boolean} [params.leftHand=false] - 是否左手鏡像模式
 * @param {boolean} [params.vrMode=false] - 是否 VR 雙眼模式
 * @param {boolean} [params.withBeltLink=false] - 彈鏈機槍是否伴隨拋出彈鏈節
 */
export function spawnShell3D({
  vmRoot,
  ejectAnchor,
  modelId = "rifle",
  count = 1,
  leftHand = false,
  vrMode = false,
  withBeltLink = false,
}) {
  if (!vmRoot || !ejectAnchor) return;
  const root = ensureShellRoot(vmRoot);
  if (!root) return;

  ejectAnchor.getWorldPosition(_tmpWorldPos);
  _tmpLocalPos.copy(_tmpWorldPos);
  root.worldToLocal(_tmpLocalPos);

  const dirSign = leftHand ? -1 : 1;
  const vrDamp = vrMode ? 0.86 : 1.0;

  // 火箭筒：拋出 3D 尾焰硝煙塊
  if (modelId === "rocket") {
    for (let i = 0; i < 4; i++) {
      const { mesh, poolKey } = acquireShellMesh("rocket", false, true);
      mesh.position.set(
        _tmpLocalPos.x + (Math.random() - 0.5) * 0.04,
        _tmpLocalPos.y + (Math.random() - 0.5) * 0.04,
        _tmpLocalPos.z + (Math.random() - 0.5) * 0.04
      );
      const baseSc = 0.7 + Math.random() * 0.6;
      mesh.scale.set(baseSc, baseSc, baseSc);
      pushPoolItem({
        mesh,
        poolKey,
        isSmoke: true,
        vx: dirSign * (0.18 + Math.random() * 0.35),
        vy: 0.12 + Math.random() * 0.25,
        vz: 0.45 + Math.random() * 0.40,
        rx: (Math.random() - 0.5) * 4,
        ry: (Math.random() - 0.5) * 4,
        rz: (Math.random() - 0.5) * 4,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.18,
      });
    }
    return;
  }

  const n = Math.max(1, Math.min(2, Number(count) || 1));
  for (let k = 0; k < n; k++) {
    const { mesh, poolKey } = acquireShellMesh(modelId, false, false);
    const sc = vrMode ? 0.92 : 1.0;
    mesh.scale.set(sc, sc, sc);
    mesh.position.set(
      _tmpLocalPos.x + dirSign * k * 0.014,
      _tmpLocalPos.y + k * 0.008,
      _tmpLocalPos.z
    );
    mesh.rotation.set(
      (Math.random() - 0.5) * 0.6,
      (Math.random() - 0.5) * 0.6,
      (Math.random() - 0.5) * 0.6
    );

    const speedBoost = modelId === "shotgun" ? 0.88 : (modelId === "sniper" ? 0.82 : 1.0);
    pushPoolItem({
      mesh,
      poolKey,
      isSmoke: false,
      vx: dirSign * (0.95 + Math.random() * 0.55 + k * 0.18) * speedBoost * vrDamp,
      vy: (0.72 + Math.random() * 0.45 + k * 0.12) * speedBoost * vrDamp,
      vz: (0.14 + Math.random() * 0.32) * vrDamp,
      rx: (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 14),
      ry: (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 14),
      rz: (Math.random() > 0.5 ? 1 : -1) * (14 + Math.random() * 14),
      life: 0,
      maxLife: 0.66,
    });
  }

  // 彈鏈機槍：伴隨拋出一枚深灰金屬可散彈鏈節
  if (withBeltLink) {
    const { mesh: linkMesh, poolKey } = acquireShellMesh(modelId, true, false);
    linkMesh.position.set(
      _tmpLocalPos.x + dirSign * 0.012,
      _tmpLocalPos.y + 0.006,
      _tmpLocalPos.z - 0.010
    );
    pushPoolItem({
      mesh: linkMesh,
      poolKey,
      isSmoke: false,
      vx: dirSign * (0.68 + Math.random() * 0.38) * vrDamp,
      vy: (0.48 + Math.random() * 0.34) * vrDamp,
      vz: (0.08 + Math.random() * 0.22) * vrDamp,
      rx: (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 10),
      ry: (Math.random() > 0.5 ? 1 : -1) * (12 + Math.random() * 12),
      rz: (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 10),
      life: 0,
      maxLife: 0.60,
    });
  }
}

export function stepShells3D(dt) {
  if (activeItems.length === 0) return;
  const safeDt = Math.min(0.06, Math.max(0.001, Number(dt) || 0.016));

  for (let i = activeItems.length - 1; i >= 0; i--) {
    const it = activeItems[i];
    it.life += safeDt;
    if (it.life >= it.maxLife || it.mesh.position.y < -1.25) {
      releaseShellItem(it);
      activeItems.splice(i, 1);
      continue;
    }

    if (it.isSmoke) {
      it.mesh.position.x += it.vx * safeDt;
      it.mesh.position.y += it.vy * safeDt;
      it.mesh.position.z += it.vz * safeDt;
      it.mesh.rotation.x += it.rx * safeDt;
      it.mesh.rotation.y += it.ry * safeDt;
      const grow = 1 + safeDt * 2.4;
      it.mesh.scale.multiplyScalar(grow);
    } else {
      it.vy += GRAVITY_MPS2 * safeDt;
      it.mesh.position.x += it.vx * safeDt;
      it.mesh.position.y += it.vy * safeDt;
      it.mesh.position.z += it.vz * safeDt;
      it.mesh.rotation.x += it.rx * safeDt;
      it.mesh.rotation.y += it.ry * safeDt;
      it.mesh.rotation.z += it.rz * safeDt;
    }
  }
}

export function clearShells3D() {
  for (let i = activeItems.length - 1; i >= 0; i--) {
    releaseShellItem(activeItems[i]);
  }
  activeItems.length = 0;
}
