// ==========================================================
// GLOBAL AR HUNT V12 - 真 3D 火箭彈／飛彈軌跡、標槍／NLAW 鎖定系統、3D 載具爆炸碎片與工會戰 3D 工事／光柱模組 (projectiles_3d.js)
// 1. 依槍型實作差異化發射器彈道與鎖定機制：
//    - R05 FGM-148 標槍：2.2s 熱顯像鎖定載具／直升機 → 爬升 +28m 攻頂俯衝（無視坦克正面裝甲，+45% 載具傷害）
//    - R09 NLAW：1.1s PLOS 快速預測鎖定 → 低伸迫近攻頂（+25% 載具傷害）
//    - R02 RPG-7V2 / R04 卡爾古斯塔夫 / R08 AT4：真實 3D 火箭彈體＋尾焰＋體積煙霧軌跡與實物碰撞
//    - R01/R03/R06/R07/R10/P13/P14：40mm 拋物線榴彈實體彈丸
// 2. 真 3D 爆炸效果：多層膨脹火球＋衝擊波環＋滾動黑煙柱＋14 塊重力彈跳飛散金屬碎片
// 3. 同步渲染工會據點戰 3D 工事（沙包／混凝土／100°雷射機砲／近距地雷）與 15 秒指揮官戰術光柱信標
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=12.0";
import { clamp, distMeters } from "./utils.js?v=12.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_SPHERE = new THREE.SphereGeometry(1, 8, 6);
const UNIT_CONE = new THREE.ConeGeometry(1, 1, 8);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 8);
const UNIT_RING = new THREE.RingGeometry(0.65, 1.0, 20);
UNIT_RING.rotateX(-Math.PI * 0.5);

// ── 發射器型號專屬規格（取代單純線條敷衍）──
export const LAUNCHER_BALLISTIC_PROFILES = {
  TANK_SHELL: {
    id: "TANK_SHELL", name: "120mm 戰車砲彈", mode: "tank_shell",
    lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
    speedMps: 295, apexM: 0.35, vehDmgMult: 1.5, ignoreFrontArmor: false,
    bodyCol: 0xfef08a, tipCol: 0xffffff, scale: 1.0,
  },
  ROCKET_MISSILE: {
    id: "ROCKET_MISSILE", name: "載具反裝甲火箭／飛彈", mode: "rocket_missile",
    lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
    speedMps: 78, apexM: 2.8, vehDmgMult: 1.35, ignoreFrontArmor: false,
    bodyCol: 0x3f6212, tipCol: 0xf97316, scale: 1.15,
  },
  R05: {
    id: "R05", name: "FGM-148 標槍", mode: "javelin",
    lockCapable: true, lockTimeMs: 2200, lockConeDeg: 14, maxLockDistM: 300,
    speedMps: 58, apexM: 28, vehDmgMult: 1.45, ignoreFrontArmor: true,
    bodyCol: 0x3f6212, tipCol: 0xfacc15, scale: 1.25,
  },
  R09: {
    id: "R09", name: "NLAW 單兵反坦克", mode: "nlaw",
    lockCapable: true, lockTimeMs: 1100, lockConeDeg: 18, maxLockDistM: 220,
    speedMps: 76, apexM: 7.5, vehDmgMult: 1.25, ignoreFrontArmor: true,
    bodyCol: 0x334155, tipCol: 0xf97316, scale: 1.15,
  },
  R04: {
    id: "R04", name: "M3 卡爾古斯塔夫", mode: "ballistic",
    lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
    speedMps: 94, apexM: 3.2, vehDmgMult: 1.22, ignoreFrontArmor: false,
    bodyCol: 0x4d7c0f, tipCol: 0xef4444, scale: 1.15,
  },
  R02: {
    id: "R02", name: "RPG-7V2 火箭筒", mode: "ballistic",
    lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
    speedMps: 68, apexM: 5.8, vehDmgMult: 1.05, ignoreFrontArmor: false,
    bodyCol: 0x365314, tipCol: 0xca8a04, scale: 1.1,
  },
  R08: {
    id: "R08", name: "M136 AT4 火箭筒", mode: "ballistic",
    lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
    speedMps: 84, apexM: 4.0, vehDmgMult: 1.0, ignoreFrontArmor: false,
    bodyCol: 0x475569, tipCol: 0xeab308, scale: 1.05,
  },
};

export function getLauncherBallisticProfile(weaponId, isGl = false) {
  const id = String(weaponId || "").toUpperCase();
  if (id === "TANK_SHELL" || id === "TANK_120" || id === "TANK_CANNON") return LAUNCHER_BALLISTIC_PROFILES.TANK_SHELL;
  if (id === "ROCKET_MISSILE" || id === "IFV_ATGM" || id === "IFV_MISSILE" || id === "HELI_ROCKET" || id === "HELI_ROCKETS") {
    return LAUNCHER_BALLISTIC_PROFILES.ROCKET_MISSILE;
  }
  if (LAUNCHER_BALLISTIC_PROFILES[id]) return LAUNCHER_BALLISTIC_PROFILES[id];
  if (isGl || id === "P13" || id === "P14" || id === "R01" || id === "R03" || id === "R06" || id === "R07" || id === "R10") {
    return {
      id: id || "GL", name: "40mm 榴彈", mode: "grenade40",
      lockCapable: false, lockTimeMs: 0, lockConeDeg: 0, maxLockDistM: 0,
      speedMps: 42, apexM: 8.5, vehDmgMult: 0.75, ignoreFrontArmor: false,
      bodyCol: 0xca8a04, tipCol: 0x22c55e, scale: 0.72,
    };
  }
  return LAUNCHER_BALLISTIC_PROFILES.R02;
}

// ── 計算飛彈／砲彈／火箭於進度 p ∈ [0, 1] 時的 3D 世界位置（支援戰車砲彈低伸平直彈道與火箭重力弧線）──
export function evalProjectileWorldPos(rk, state, p, liveVehicles = []) {
  const selfFloor = Number.isFinite(state.floor) ? state.floor : 1;
  const startWp = geoToWorldPos(state.lat, state.lng, rk.fromLat, rk.fromLng, (rk.floor ?? selfFloor) - selfFloor, 0);
  const startAlt = Number.isFinite(rk.fromAltM) ? rk.fromAltM : 1.45;
  const startY = startWp.y + startAlt;

  let tgtLat = rk.lat;
  let tgtLng = rk.lng;
  let tgtAltM = Number(rk.targetAltM || 0.8);
  if (rk.lockedVehicleId && Array.isArray(liveVehicles)) {
    const tv = liveVehicles.find((v) => v && v.id === rk.lockedVehicleId && (v.hp > 0 || v.crashing));
    if (tv) {
      tgtLat = tv.dispLat ?? tv.lat;
      tgtLng = tv.dispLng ?? tv.lng;
      rk.lat = tgtLat;
      rk.lng = tgtLng;
      tgtAltM = tv.isHeli || tv.kind === "heli"
        ? (Number(tv.crashAltM ?? tv.altitudeM) || 14)
        : 1.35;
      rk.targetAltM = tgtAltM;
    }
  }

  const endWp = geoToWorldPos(state.lat, state.lng, tgtLat, tgtLng, (rk.floor ?? selfFloor) - selfFloor, 0);
  const endY = endWp.y + tgtAltM;
  const x = startWp.x + (endWp.x - startWp.x) * p;
  const z = startWp.z + (endWp.z - startWp.z) * p;

  let y;
  if (rk.mode === "tank_shell" || rk.projectileType === "tank_shell") {
    // 戰車 120mm 主砲：極高速平直彈道（僅微幅重力下墜）
    const arc = Math.sin(p * Math.PI) * 0.32;
    y = startY + (endY - startY) * p + arc;
  } else if (rk.mode === "javelin") {
    const apexY = Math.max(startY, endY) + (rk.apexM || 28);
    if (p < 0.42) {
      const t = p / 0.42;
      const ease = 1 - Math.pow(1 - t, 2.2);
      y = startY + (apexY - startY) * ease;
    } else {
      const t = (p - 0.42) / 0.58;
      const dive = Math.pow(t, 1.85);
      y = apexY + (endY - apexY) * dive;
    }
  } else if (rk.mode === "nlaw") {
    const arc = Math.sin(p * Math.PI) * (rk.apexM || 7.5);
    y = startY + (endY - startY) * p + arc;
  } else {
    const downward = startAlt > tgtAltM + 6;
    const arcH = downward ? Math.min(1.6, (rk.apexM || 3.0) * 0.25) : (rk.apexM || (rk.isGl ? 8.5 : 5.0));
    const arc = Math.sin(p * Math.PI) * arcH;
    y = startY + (endY - startY) * p + arc;
  }

  return { x, y, z };
}

// ── 3D 物件池 ──
const rocketMeshPool = new Map();
const missileRecyclePool = new Map(); // poolKey -> Array<entry>
const MAX_RECYCLE_PER_MODE = 8;
const smokeParticles = [];
const explosionBursts = [];
const scorchDecals = [];
const gwStructPool = new Map();
const gwBeaconPool = new Map();
const MAX_SMOKE_PARTICLES = 76;
const MAX_EXPLOSION_BURSTS = 14;
const MAX_SCORCH_DECALS = 50;
const METERS_PER_DEG_LAT = 111320;
let lastRefLat = null;
let lastRefLng = null;

function localXZToLatLng(x, z, refLat, refLng) {
  if (!Number.isFinite(refLat) || !Number.isFinite(refLng)) return null;
  const cosLat = Math.max(0.2, Math.cos(refLat * DEG2RAD));
  return {
    lat: refLat - z / METERS_PER_DEG_LAT,
    lng: refLng + x / (METERS_PER_DEG_LAT * cosLat),
  };
}

function createRocketMesh(prof) {
  const g = new THREE.Group();
  const s = prof.scale || 1.0;

  // 戰車主砲高速砲彈：細長高亮度白金針狀彈芯＋短尾焰線（絕不使用尾翼火箭模型與濃白煙）
  if (prof.mode === "tank_shell") {
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const core = new THREE.Mesh(UNIT_BOX, coreMat);
    core.scale.set(0.065, 0.065, 2.2);
    g.add(core);
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.78 });
    const glow = new THREE.Mesh(UNIT_BOX, glowMat);
    glow.position.set(0, 0, -1.6);
    glow.scale.set(0.11, 0.11, 3.8);
    g.add(glow);
    return { root: g, flame: null, flameInner: null, flameMat: glowMat, flameInnerMat: null, coreMat, baseScale: s };
  }

  if (prof.mode === "grenade40") {
    const body = new THREE.Mesh(UNIT_CYL, getVoxelMaterial(prof.bodyCol, { roughness: 0.45, metalness: 0.35 }));
    body.rotation.x = Math.PI * 0.5;
    body.scale.set(0.08 * s, 0.24 * s, 0.08 * s);
    g.add(body);
    const tip = new THREE.Mesh(UNIT_SPHERE, getVoxelMaterial(prof.tipCol, { roughness: 0.4, metalness: 0.2 }));
    tip.position.set(0, 0, 0.12 * s);
    tip.scale.set(0.082 * s, 0.082 * s, 0.11 * s);
    g.add(tip);
    return { root: g, flame: null, flameInner: null, flameMat: null, flameInnerMat: null, coreMat: null, baseScale: s };
  }

  // 火箭／飛彈彈體主筒（低面數實彈構型）
  const body = new THREE.Mesh(UNIT_CYL, getVoxelMaterial(prof.bodyCol, { roughness: 0.50, metalness: 0.38 }));
  body.rotation.x = Math.PI * 0.5;
  body.scale.set(0.10 * s, 1.02 * s, 0.10 * s);
  g.add(body);

  // 彈身白色識別環
  const band = new THREE.Mesh(UNIT_CYL, getVoxelMaterial(0xe2e8f0, { roughness: 0.45, metalness: 0.2 }));
  band.rotation.x = Math.PI * 0.5;
  band.position.set(0, 0, 0.18 * s);
  band.scale.set(0.104 * s, 0.12 * s, 0.104 * s);
  g.add(band);

  // 彈頭錐
  const nose = new THREE.Mesh(UNIT_CONE, getVoxelMaterial(prof.tipCol, { roughness: 0.35, metalness: 0.32 }));
  nose.rotation.x = Math.PI * 0.5;
  nose.position.set(0, 0, 0.62 * s);
  nose.scale.set(0.108 * s, 0.30 * s, 0.108 * s);
  g.add(nose);

  // 四片十字尾翼
  const finMat = getVoxelMaterial(0x1e293b, { roughness: 0.6, metalness: 0.4 });
  const finH = new THREE.Mesh(UNIT_BOX, finMat);
  finH.position.set(0, 0, -0.40 * s);
  finH.scale.set(0.38 * s, 0.028 * s, 0.20 * s);
  g.add(finH);
  const finV = new THREE.Mesh(UNIT_BOX, finMat);
  finV.position.set(0, 0, -0.40 * s);
  finV.scale.set(0.028 * s, 0.38 * s, 0.20 * s);
  g.add(finV);

  // 雙層發光推進尾焰（外層橘紅噴焰＋內層亮黃高溫焰芯）
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.90, depthWrite: false });
  const flame = new THREE.Mesh(UNIT_CONE, flameMat);
  flame.rotation.x = -Math.PI * 0.5;
  flame.position.set(0, 0, -0.78 * s);
  flame.scale.set(0.17 * s, 0.72 * s, 0.17 * s);
  g.add(flame);

  const flameInnerMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.96, depthWrite: false });
  const flameInner = new THREE.Mesh(UNIT_CONE, flameInnerMat);
  flameInner.rotation.x = -Math.PI * 0.5;
  flameInner.position.set(0, 0, -0.66 * s);
  flameInner.scale.set(0.095 * s, 0.44 * s, 0.095 * s);
  g.add(flameInner);

  return { root: g, flame, flameInner, flameMat, flameInnerMat, coreMat: null, baseScale: s };
}

function acquireRocketMesh(prof, worldRoot) {
  const poolKey = prof.id || prof.mode || "R02";
  const bucket = missileRecyclePool.get(poolKey);
  if (bucket && bucket.length > 0) {
    const reused = bucket.pop();
    reused.lastSmokeMs = 0;
    reused.root.visible = true;
    if (reused.root.parent !== worldRoot) worldRoot.add(reused.root);
    return reused;
  }
  const created = { ...createRocketMesh(prof), lastSmokeMs: 0, mode: prof.mode, poolKey };
  worldRoot.add(created.root);
  return created;
}

function releaseRocketMesh(entry, worldRoot) {
  if (!entry) return;
  const poolKey = entry.poolKey || entry.mode || "R02";
  let bucket = missileRecyclePool.get(poolKey);
  if (!bucket) {
    bucket = [];
    missileRecyclePool.set(poolKey, bucket);
  }
  if (bucket.length < MAX_RECYCLE_PER_MODE) {
    entry.root.visible = false;
    bucket.push(entry);
    return;
  }
  if (worldRoot && entry.root?.parent === worldRoot) worldRoot.remove(entry.root);
  entry.flameMat?.dispose?.();
  entry.flameInnerMat?.dispose?.();
  entry.coreMat?.dispose?.();
}

// ── 產生單顆 3D 體積煙霧／火焰粒子（鎖定真實世界經緯度，杜絕載具移動時煙霧跟著畫面跑）──
export function spawnSmokeOrFirePuff3D(x, y, z, opts = {}) {
  if (!isScene3DReady()) return;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return;
  if (smokeParticles.length >= MAX_SMOKE_PARTICLES) {
    const oldest = smokeParticles.shift();
    if (oldest?.mesh?.parent === worldRoot) worldRoot.remove(oldest.mesh);
    oldest?.mat?.dispose?.();
  }
  const isFire = Boolean(opts.isFire);
  const color = opts.color ?? (isFire ? 0xf97316 : 0x334155);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: opts.opacity ?? (isFire ? 0.85 : 0.55),
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(UNIT_SPHERE, mat);
  const baseR = Number(opts.radius || (isFire ? 0.35 : 0.28));
  mesh.position.set(x, y, z);
  mesh.scale.set(baseR, baseR, baseR);
  worldRoot.add(mesh);

  let geoLat = Number.isFinite(opts.lat) ? opts.lat : null;
  let geoLng = Number.isFinite(opts.lng) ? opts.lng : null;
  if ((geoLat === null || geoLng === null) && Number.isFinite(lastRefLat) && Number.isFinite(lastRefLng)) {
    const conv = localXZToLatLng(x, z, lastRefLat, lastRefLng);
    if (conv) { geoLat = conv.lat; geoLng = conv.lng; }
  }

  smokeParticles.push({
    mesh, mat,
    lat: geoLat,
    lng: geoLng,
    baseY: y,
    offX: 0,
    offY: 0,
    offZ: 0,
    vx: (Math.random() - 0.5) * (opts.spread || 0.9),
    vy: (opts.riseSpeed ?? (isFire ? 2.2 : 1.1)) + Math.random() * 0.8,
    vz: (Math.random() - 0.5) * (opts.spread || 0.9),
    baseR,
    growRate: opts.growRate ?? (isFire ? 1.4 : 2.1),
    age: 0,
    life: opts.life ?? (isFire ? 0.55 : 1.35),
    startOpacity: mat.opacity,
  });
}

// ── 產生真 3D 載具／火箭爆炸（嚴格錨定真實地理 lat/lng 座標，直升機／戰車高速移動絕不跟著畫面跑）──
export function spawnExplosion3D(state, lat, lng, altM = 1.0, scale = 1.0) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return;
  const { worldRoot } = getScene3D();
  if (!worldRoot || !state || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

  if (Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    lastRefLat = state.lat;
    lastRefLng = state.lng;
  }

  if (explosionBursts.length >= MAX_EXPLOSION_BURSTS) {
    const old = explosionBursts.shift();
    disposeExplosionBurst(old, worldRoot);
  }

  const safeAltM = Math.max(0.4, Number(altM) || 0.8);
  const wp = geoToWorldPos(state.lat, state.lng, lat, lng, 0, 0);
  const cx = wp.x, cy = wp.y + safeAltM, cz = wp.z;
  const group = new THREE.Group();
  group.position.set(cx, cy, cz);

  const coreMat = new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.96, depthWrite: false });
  const core = new THREE.Mesh(UNIT_SPHERE, coreMat);
  core.scale.setScalar(0.6 * scale);
  group.add(core);

  const fireMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.86, depthWrite: false });
  const fire = new THREE.Mesh(UNIT_SPHERE, fireMat);
  fire.scale.setScalar(0.9 * scale);
  group.add(fire);

  const ringMat = new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
  const ring = new THREE.Mesh(UNIT_RING, ringMat);
  ring.position.y = Math.max(-safeAltM + 0.16, -0.5);
  ring.scale.setScalar(0.8 * scale);
  group.add(ring);

  // 14 塊金屬飛散碎片（帶重力與地面彈跳）
  const debris = [];
  const debrisMat = getVoxelMaterial(0x1e293b, { roughness: 0.55, metalness: 0.5 });
  const hotDebrisMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });
  for (let i = 0; i < 14; i++) {
    const isHot = i < 5;
    const dm = new THREE.Mesh(UNIT_BOX, isHot ? hotDebrisMat : debrisMat);
    const sz = (0.14 + Math.random() * 0.24) * scale;
    dm.scale.set(sz * 1.4, sz * 0.6, sz);
    group.add(dm);
    const ang = Math.random() * Math.PI * 2;
    const spd = (5.5 + Math.random() * 11) * scale;
    debris.push({
      mesh: dm,
      vx: Math.cos(ang) * spd,
      vy: (5.0 + Math.random() * 9.5) * scale,
      vz: Math.sin(ang) * spd,
      rx: (Math.random() - 0.5) * 14,
      ry: (Math.random() - 0.5) * 14,
    });
  }

  worldRoot.add(group);
  explosionBursts.push({
    lat, lng, altM: safeAltM,
    group, core, coreMat, fire, fireMat, ring, ringMat, debris, hotDebrisMat,
    scale, floorOffsetY: -safeAltM + 0.16, age: 0, life: 1.55,
  });

  if (safeAltM <= 3.8) {
    spawnScorchDecal3D(state, lat, lng, 1.8 * scale, 0.06);
  }

  // 同步噴出 6 朵錨定世界座標的立體黑煙柱
  for (let i = 0; i < 6; i++) {
    const sx = cx + (Math.random() - 0.5) * 1.8 * scale;
    const sy = cy + Math.random() * 1.2 * scale;
    const sz = cz + (Math.random() - 0.5) * 1.8 * scale;
    const sGeo = localXZToLatLng(sx, sz, state.lat, state.lng);
    spawnSmokeOrFirePuff3D(sx, sy, sz, {
      lat: sGeo?.lat ?? lat,
      lng: sGeo?.lng ?? lng,
      color: i < 2 ? 0xdc2626 : 0x1e293b,
      radius: 0.75 * scale,
      riseSpeed: 2.6,
      spread: 2.2 * scale,
      growRate: 2.4,
      life: 1.9,
      opacity: 0.72,
    });
  }
}

function disposeExplosionBurst(b, worldRoot) {
  if (!b) return;
  if (b.group?.parent === worldRoot) worldRoot.remove(b.group);
  b.coreMat?.dispose?.();
  b.fireMat?.dispose?.();
  b.ringMat?.dispose?.();
  b.hotDebrisMat?.dispose?.();
}

// ── 建立工會戰 3D 工事模型（沙包／混凝土拒馬／100°雷射機砲／近距地雷）──
function createGuildStructureMesh(kind, ownerSide) {
  const g = new THREE.Group();
  const isDef = ownerSide === "defender";
  const accent = isDef ? 0x38bdf8 : 0xef4444;

  if (kind === "sandbag") {
    const bagMat = getVoxelMaterial(0xa1885d, 0.88, 0.05);
    for (let r = 0; r < 2; r++) {
      for (let c = -1; c <= 1; c++) {
        const b = new THREE.Mesh(UNIT_BOX, bagMat);
        b.position.set(c * 0.62, 0.22 + r * 0.34, 0);
        b.scale.set(0.58, 0.32, 0.44);
        g.add(b);
      }
    }
  } else if (kind === "barrier") {
    const concMat = getVoxelMaterial(0x64748b, 0.86, 0.1);
    const base = new THREE.Mesh(UNIT_BOX, concMat);
    base.position.set(0, 0.55, 0);
    base.scale.set(2.2, 1.1, 0.55);
    g.add(base);
    const stripe = new THREE.Mesh(UNIT_BOX, getVoxelMaterial(accent, 0.4, 0.2));
    stripe.position.set(0, 0.96, 0.29);
    stripe.scale.set(2.0, 0.14, 0.04);
    g.add(stripe);
  } else if (kind === "turret") {
    const legMat = getVoxelMaterial(0x334155, 0.6, 0.4);
    const stand = new THREE.Mesh(UNIT_CYL, legMat);
    stand.position.set(0, 0.55, 0);
    stand.scale.set(0.24, 1.1, 0.24);
    g.add(stand);
    const head = new THREE.Mesh(UNIT_BOX, getVoxelMaterial(0x1e293b, 0.5, 0.45));
    head.position.set(0, 1.25, 0);
    head.scale.set(0.62, 0.42, 0.85);
    g.add(head);
    const barrel = new THREE.Mesh(UNIT_CYL, getVoxelMaterial(0x94a3b8, 0.4, 0.7));
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 1.26, -0.68);
    barrel.scale.set(0.06, 0.85, 0.06);
    g.add(barrel);
    // 前方 100° 雷射警戒指示光束
    const laserMat = new THREE.MeshBasicMaterial({ color: accent, transparent: true, opacity: 0.36 });
    const laserL = new THREE.Mesh(UNIT_BOX, laserMat);
    laserL.position.set(-2.2, 1.22, -4.0);
    laserL.rotation.y = 0.48;
    laserL.scale.set(0.04, 0.04, 8.0);
    g.add(laserL);
    const laserR = new THREE.Mesh(UNIT_BOX, laserMat);
    laserR.position.set(2.2, 1.22, -4.0);
    laserR.rotation.y = -0.48;
    laserR.scale.set(0.04, 0.04, 8.0);
    g.add(laserR);
  } else if (kind === "mine") {
    const body = new THREE.Mesh(UNIT_CYL, getVoxelMaterial(0x334155, 0.65, 0.3));
    body.position.set(0, 0.06, 0);
    body.scale.set(0.24, 0.10, 0.24);
    g.add(body);
    const led = new THREE.Mesh(UNIT_SPHERE, new THREE.MeshBasicMaterial({ color: 0xef4444 }));
    led.position.set(0, 0.14, 0);
    led.scale.setScalar(0.06);
    g.add(led);
  }
  return g;
}

// ── 每幀同步所有 3D 飛行火箭彈、爆炸特效、煙霧粒子與工會戰 3D 工事／光柱 ──
export function syncProjectilesAndWar3D({ state, vehicles = [], guildWar = null, now, dt }) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot || !state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return false;

  const safeDt = Math.min(0.1, Number.isFinite(dt) ? dt : 0.016);
  const tSec = now * 0.001;
  lastRefLat = state.lat;
  lastRefLng = state.lng;

  // 1) 同步飛行中的 3D 火箭彈／標槍／NLAW／40mm 榴彈
  const activeRkKeys = new Set();
  const rockets = Array.isArray(state.flyingRockets) ? state.flyingRockets : [];
  for (let i = 0; i < rockets.length; i++) {
    const rk = rockets[i];
    if (!rk) continue;
    const key = rk.id || `rk_${rk.startMs}_${i}`;
    activeRkKeys.add(key);

    const p = clamp((now - rk.startMs) / Math.max(1, rk.detonateAt - rk.startMs), 0, 1);
    const curPos = evalProjectileWorldPos(rk, state, p, vehicles);
    const nextPos = evalProjectileWorldPos(rk, state, Math.min(1, p + 0.03), vehicles);
    rk._worldPos = curPos;

    let entry = rocketMeshPool.get(key);
    if (!entry) {
      const prof = getLauncherBallisticProfile(rk.weaponId, rk.isGl);
      entry = acquireRocketMesh(prof, worldRoot);
      rocketMeshPool.set(key, entry);
    }
    entry.root.visible = true;
    entry.root.position.set(curPos.x, curPos.y, curPos.z);
    entry.root.lookAt(nextPos.x, nextPos.y, nextPos.z);

    if (entry.flame) {
      const bs = entry.baseScale || 1.0;
      const flicker = 0.76 + Math.sin(tSec * 58 + i) * 0.28;
      entry.flame.scale.y = 0.72 * bs * flicker;
      if (entry.flameInner) entry.flameInner.scale.y = 0.44 * bs * (0.85 + Math.cos(tSec * 72 + i) * 0.22);
    }

    // 持續噴出真實世界鎖定 3D 軌跡：戰車砲彈僅留 0.25s 金橘短光絲、飛彈／火箭留 1.8s 白灰濃煙尾跡
    const isTankShell = rk.mode === "tank_shell" || rk.projectileType === "tank_shell";
    const isMissile = rk.mode === "rocket_missile" || rk.projectileType === "rocket_missile";
    const smokeInterval = isTankShell ? 24 : (rk.isGl ? 70 : (isMissile ? 22 : 30));
    if (now - entry.lastSmokeMs >= smokeInterval) {
      entry.lastSmokeMs = now;
      const smGeo = localXZToLatLng(curPos.x, curPos.z, state.lat, state.lng);
      if (isTankShell) {
        spawnSmokeOrFirePuff3D(curPos.x, curPos.y, curPos.z, {
          lat: smGeo?.lat,
          lng: smGeo?.lng,
          isFire: true,
          color: 0xf59e0b,
          radius: 0.08,
          riseSpeed: 0.08,
          spread: 0.08,
          growRate: 0.35,
          life: 0.25,
          opacity: 0.72,
        });
      } else if (isMissile) {
        // 白灰推進尾煙＋近距離橘紅噴焰火星
        spawnSmokeOrFirePuff3D(curPos.x, curPos.y, curPos.z, {
          lat: smGeo?.lat,
          lng: smGeo?.lng,
          color: (i + Math.floor(now / 22)) % 2 === 0 ? 0xe2e8f0 : 0x94a3b8,
          radius: 0.28,
          riseSpeed: 0.38,
          spread: 0.34,
          growRate: 2.15,
          life: 1.85,
          opacity: 0.72,
        });
      } else {
        spawnSmokeOrFirePuff3D(curPos.x, curPos.y, curPos.z, {
          lat: smGeo?.lat,
          lng: smGeo?.lng,
          color: rk.mode === "javelin" ? 0xe2e8f0 : (rk.isGl ? 0x94a3b8 : 0xdbeafe),
          radius: rk.isGl ? 0.14 : 0.26,
          riseSpeed: 0.42,
          spread: 0.36,
          growRate: 1.9,
          life: rk.isGl ? 0.55 : 1.75,
          opacity: rk.isGl ? 0.35 : 0.65,
        });
      }
    }
  }
  for (const [key, entry] of rocketMeshPool.entries()) {
    if (!activeRkKeys.has(key)) {
      releaseRocketMesh(entry, worldRoot);
      rocketMeshPool.delete(key);
    }
  }

  // 2) 更新 3D 體積煙霧／火焰粒子（每幀依真實地理經緯度重算相對座標）
  for (let i = smokeParticles.length - 1; i >= 0; i--) {
    const sp = smokeParticles[i];
    sp.age += safeDt;
    if (sp.age >= sp.life) {
      if (sp.mesh.parent === worldRoot) worldRoot.remove(sp.mesh);
      sp.mat.dispose();
      smokeParticles.splice(i, 1);
      continue;
    }
    const frac = sp.age / sp.life;
    sp.offX += sp.vx * safeDt;
    sp.offY += sp.vy * safeDt;
    sp.offZ += sp.vz * safeDt;
    if (Number.isFinite(sp.lat) && Number.isFinite(sp.lng)) {
      const wp = geoToWorldPos(state.lat, state.lng, sp.lat, sp.lng, 0, 0);
      sp.mesh.position.set(wp.x + sp.offX, sp.baseY + sp.offY, wp.z + sp.offZ);
    } else {
      sp.mesh.position.x += sp.vx * safeDt;
      sp.mesh.position.y += sp.vy * safeDt;
      sp.mesh.position.z += sp.vz * safeDt;
    }
    const r = sp.baseR * (1 + frac * sp.growRate);
    sp.mesh.scale.set(r, r, r);
    sp.mat.opacity = sp.startOpacity * (1 - frac);
  }

  // 2.5) 更新物件池焦黑彈坑／燒灼貼花（最多 50 處，超過 420m 自動隱藏並依世界座標錨定）
  for (let i = scorchDecals.length - 1; i >= 0; i--) {
    const dc = scorchDecals[i];
    dc.age += safeDt;
    if (dc.age >= dc.life) {
      if (dc.mesh.parent === worldRoot) worldRoot.remove(dc.mesh);
      dc.mat?.dispose?.();
      scorchDecals.splice(i, 1);
      continue;
    }
    const wp = geoToWorldPos(state.lat, state.lng, dc.lat, dc.lng, 0, 0);
    const d2 = wp.x * wp.x + wp.z * wp.z;
    dc.mesh.visible = d2 <= 420 * 420;
    if (dc.mesh.visible) {
      dc.mesh.position.set(wp.x, wp.y + dc.altM, wp.z);
      if (dc.life - dc.age < 5) {
        dc.mat.opacity = Math.max(0, dc.baseOpacity * ((dc.life - dc.age) / 5));
      }
    }
  }

  // 3) 更新 3D 載具／火箭爆炸火球、衝擊波與飛散碎片（每幀錨定原始爆炸經緯度，絕不跟著畫面或載具漂移）
  for (let i = explosionBursts.length - 1; i >= 0; i--) {
    const b = explosionBursts[i];
    b.age += safeDt;
    if (b.age >= b.life) {
      disposeExplosionBurst(b, worldRoot);
      explosionBursts.splice(i, 1);
      continue;
    }
    if (Number.isFinite(b.lat) && Number.isFinite(b.lng)) {
      const wp = geoToWorldPos(state.lat, state.lng, b.lat, b.lng, 0, 0);
      b.group.position.set(wp.x, wp.y + b.altM, wp.z);
    }
    const f = b.age / b.life;
    const coreScale = b.scale * (0.7 + Math.sin(Math.min(1, f * 2.4) * Math.PI * 0.5) * 2.3);
    b.core.scale.setScalar(coreScale);
    b.coreMat.opacity = Math.max(0, 1 - f * 2.2);

    const fireScale = b.scale * (1.0 + f * 4.4);
    b.fire.scale.setScalar(fireScale);
    b.fireMat.opacity = Math.max(0, 0.88 * (1 - f * 1.35));

    const ringScale = b.scale * (1.0 + f * 9.5);
    b.ring.scale.setScalar(ringScale);
    b.ringMat.opacity = Math.max(0, 0.8 * (1 - f * 1.6));

    for (let d = 0; d < b.debris.length; d++) {
      const db = b.debris[d];
      db.vy -= 14.5 * safeDt;
      db.mesh.position.x += db.vx * safeDt;
      db.mesh.position.y += db.vy * safeDt;
      db.mesh.position.z += db.vz * safeDt;
      if (db.mesh.position.y < b.floorOffsetY) {
        db.mesh.position.y = b.floorOffsetY;
        db.vy = Math.abs(db.vy) * 0.35;
        db.vx *= 0.65;
        db.vz *= 0.65;
      }
      db.mesh.rotation.x += db.rx * safeDt;
      db.mesh.rotation.y += db.ry * safeDt;
    }
  }

  // 4) 同步工會據點戰 3D 工事與 15 秒指揮官戰術光柱
  const activeStructKeys = new Set();
  const activeBeaconKeys = new Set();
  if (guildWar && guildWar.phase !== "ended") {
    const structs = Array.isArray(guildWar.structures) ? guildWar.structures : [];
    for (let i = 0; i < structs.length; i++) {
      const s = structs[i];
      if (!s || s.hp <= 0) continue;
      const d = distMeters(state.lat, state.lng, s.lat, s.lng);
      if (s.kind === "mine" && s.ownerSide !== guildWar.side && d > 8) continue;
      if (d > 140) continue;
      activeStructKeys.add(s.id);
      let mesh = gwStructPool.get(s.id);
      if (!mesh) {
        mesh = createGuildStructureMesh(s.kind, s.ownerSide);
        worldRoot.add(mesh);
        gwStructPool.set(s.id, mesh);
      }
      mesh.visible = true;
      const wp = geoToWorldPos(state.lat, state.lng, s.lat, s.lng, 0, 0);
      mesh.position.set(wp.x, wp.y, wp.z);
      mesh.rotation.y = -(Number(s.heading || 0) * DEG2RAD);
    }

    const beacons = Array.isArray(guildWar.beacons) ? guildWar.beacons : [];
    for (let i = 0; i < beacons.length; i++) {
      const bc = beacons[i];
      if (!bc || now >= bc.expiresAt) continue;
      activeBeaconKeys.add(bc.id);
      let mesh = gwBeaconPool.get(bc.id);
      if (!mesh) {
        const colHex = bc.type === "attack" ? 0xef4444 : (bc.type === "defend" ? 0x38bdf8 : 0xfacc15);
        const mat = new THREE.MeshBasicMaterial({ color: colHex, transparent: true, opacity: 0.42, depthWrite: false });
        mesh = new THREE.Mesh(UNIT_CYL, mat);
        mesh.scale.set(0.45, 36, 0.45);
        worldRoot.add(mesh);
        gwBeaconPool.set(bc.id, mesh);
      }
      mesh.visible = true;
      const wp = geoToWorldPos(state.lat, state.lng, bc.lat, bc.lng, 0, 0);
      mesh.position.set(wp.x, wp.y + 18, wp.z);
      const pulse = 0.38 + Math.sin(tSec * 6 + i) * 0.14;
      mesh.scale.x = pulse;
      mesh.scale.z = pulse;
    }
  }

  for (const [k, m] of gwStructPool.entries()) {
    if (!activeStructKeys.has(k)) {
      if (m.parent === worldRoot) worldRoot.remove(m);
      gwStructPool.delete(k);
    }
  }
  for (const [k, m] of gwBeaconPool.entries()) {
    if (!activeBeaconKeys.has(k)) {
      if (m.parent === worldRoot) worldRoot.remove(m);
      m.material?.dispose?.();
      gwBeaconPool.delete(k);
    }
  }

  // 5) 更新 3D 車載機砲／機槍／跳彈世界空間曳光彈
  for (let i = vehicleTracerBolts.length - 1; i >= 0; i--) {
    const vb = vehicleTracerBolts[i];
    vb.age += safeDt;
    if (vb.age >= vb.life) {
      if (vb.mesh.parent === worldRoot) worldRoot.remove(vb.mesh);
      if (vb.ownMat) vb.mesh.material?.dispose?.();
      vehicleTracerBolts.splice(i, 1);
      continue;
    }
    const u = Math.min(1, vb.age / vb.life);
    const curLat = vb.fromLat + (vb.toLat - vb.fromLat) * u;
    const curLng = vb.fromLng + (vb.toLng - vb.fromLng) * u;
    const curAlt = vb.fromAltM + (vb.toAltM - vb.fromAltM) * u;
    const wp = geoToWorldPos(state.lat, state.lng, curLat, curLng, 0, 0);
    vb.mesh.position.set(wp.x, wp.y + curAlt, wp.z);
    const nextU = Math.min(1, u + 0.05);
    const nWp = geoToWorldPos(
      state.lat, state.lng,
      vb.fromLat + (vb.toLat - vb.fromLat) * nextU,
      vb.fromLng + (vb.toLng - vb.fromLng) * nextU,
      0, 0
    );
    vb.mesh.lookAt(nWp.x, nWp.y + (vb.fromAltM + (vb.toAltM - vb.fromAltM) * nextU), nWp.z);
  }

  return true;
}

const vehicleTracerBolts = [];
let sharedVehBoltGeo = null;
let sharedVehBoltMat = null;
let sharedDecalGeo = null;

export function spawnVehicleTracer3D(state, fromLat, fromLng, fromAltM, toLat, toLng, toAltM, colorHex = 0xfef08a, customSpeedMps = 260) {
  if (!isScene3DReady() || !state) return;
  const { worldRoot } = getScene3D();
  if (!worldRoot || !Number.isFinite(fromLat) || !Number.isFinite(toLat)) return;
  if (vehicleTracerBolts.length >= 28) {
    const old = vehicleTracerBolts.shift();
    if (old?.mesh?.parent === worldRoot) worldRoot.remove(old.mesh);
    if (old?.ownMat) old.mesh.material?.dispose?.();
  }
  if (!sharedVehBoltGeo) {
    sharedVehBoltGeo = new THREE.BoxGeometry(0.085, 0.085, 2.8);
  }
  if (!sharedVehBoltMat) {
    sharedVehBoltMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  }
  const ownMat = colorHex !== 0xfef08a;
  const mat = ownMat ? new THREE.MeshBasicMaterial({ color: colorHex }) : sharedVehBoltMat;
  const mesh = new THREE.Mesh(sharedVehBoltGeo, mat);
  const wp = geoToWorldPos(state.lat, state.lng, fromLat, fromLng, 0, 0);
  mesh.position.set(wp.x, wp.y + fromAltM, wp.z);
  worldRoot.add(mesh);
  const dist = Math.max(8, distMeters(fromLat, fromLng, toLat, toLng));
  const life = clamp(dist / Math.max(60, customSpeedMps), 0.07, 0.42);
  vehicleTracerBolts.push({
    mesh, ownMat, fromLat, fromLng, fromAltM, toLat, toLng, toAltM, age: 0, life,
  });
}

// ── 戰車 120mm 主砲開火：雙側砲口制退器爆焰＋地面衝擊波塵環 (§2.4.1) ──
export function spawnTankMuzzleBlast3D(state, lat, lng, altM = 2.0, yawDeg = 0) {
  if (!isScene3DReady() || !state || !Number.isFinite(lat)) return;
  const wp = geoToWorldPos(state.lat, state.lng, lat, lng, 0, 0);
  const rad = yawDeg * DEG2RAD;
  const rightX = Math.cos(rad);
  const rightZ = Math.sin(rad);
  const cy = wp.y + altM;
  // 雙側砲口制退器橫向噴焰
  for (const side of [-1, 1]) {
    const px = wp.x + rightX * side * 0.65;
    const pz = wp.z + rightZ * side * 0.65;
    spawnSmokeOrFirePuff3D(px, cy, pz, {
      lat, lng, isFire: true, color: 0xfde047, radius: 0.45, riseSpeed: 0.4, spread: 1.8, growRate: 1.8, life: 0.22, opacity: 0.92,
    });
    spawnSmokeOrFirePuff3D(px + rightX * side * 0.6, cy, pz + rightZ * side * 0.6, {
      lat, lng, color: 0xcbd5e1, radius: 0.55, riseSpeed: 0.8, spread: 2.4, growRate: 2.0, life: 0.65, opacity: 0.55,
    });
  }
  // 地面衝擊波塵土環
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    spawnSmokeOrFirePuff3D(wp.x + Math.cos(a) * 1.6, wp.y + 0.35, wp.z + Math.sin(a) * 1.6, {
      lat, lng, color: 0x94a3b8, radius: 0.52, riseSpeed: 0.65, spread: 2.2, growRate: 2.2, life: 0.85, opacity: 0.48,
    });
  }
}

// ── 重甲跳彈 3D 視覺特效：彈道高角彈飛火花與金屬亮白火星 (§2.4.2) ──
export function spawnRicochetFx3D(state, hitLat, hitLng, hitAltM = 1.4, deflectYawDeg = 0, deflectPitchDeg = 28) {
  if (!isScene3DReady() || !state || !Number.isFinite(hitLat)) return;
  const distM = 28;
  const cosLat = Math.max(0.2, Math.cos(hitLat * DEG2RAD));
  const yRad = deflectYawDeg * DEG2RAD;
  const pRad = deflectPitchDeg * DEG2RAD;
  const horiz = distM * Math.cos(pRad);
  const endLat = hitLat + (Math.cos(yRad) * horiz) / METERS_PER_DEG_LAT;
  const endLng = hitLng + (Math.sin(yRad) * horiz) / (METERS_PER_DEG_LAT * cosLat);
  const endAltM = hitAltM + Math.sin(pRad) * distM;
  spawnVehicleTracer3D(state, hitLat, hitLng, hitAltM, endLat, endLng, endAltM, 0xffffff, 180);

  const wp = geoToWorldPos(state.lat, state.lng, hitLat, hitLng, 0, 0);
  for (let i = 0; i < 5; i++) {
    spawnSmokeOrFirePuff3D(wp.x, wp.y + hitAltM, wp.z, {
      lat: hitLat, lng: hitLng, isFire: true,
      color: i % 2 === 0 ? 0xffffff : 0xfacc15,
      radius: 0.16, riseSpeed: 2.8, spread: 4.2, growRate: 0.4, life: 0.34, opacity: 0.95,
    });
  }
}

// ── 水下射擊氣泡軌跡 (§2.10.4) ──
export function spawnUnderwaterBubbleTracer3D(state, fromLat, fromLng, fromAltM, toLat, toLng, toAltM) {
  if (!isScene3DReady() || !state || !Number.isFinite(fromLat) || !Number.isFinite(toLat)) return;
  const steps = 6;
  for (let i = 1; i <= steps; i++) {
    const u = i / (steps + 1);
    const lat = fromLat + (toLat - fromLat) * u;
    const lng = fromLng + (toLng - fromLng) * u;
    const alt = fromAltM + (toAltM - fromAltM) * u;
    const wp = geoToWorldPos(state.lat, state.lng, lat, lng, 0, 0);
    spawnSmokeOrFirePuff3D(wp.x, wp.y + alt, wp.z, {
      lat, lng, color: 0xbae6fd, radius: 0.09, riseSpeed: 1.5, spread: 0.25, growRate: 0.6, life: 0.55, opacity: 0.62,
    });
  }
}

// ── 焦黑彈坑／燒灼貼花物件池 (上限 50 處 FIFO 回收，§2.6.1) ──
export function spawnScorchDecal3D(state, lat, lng, radiusM = 1.8, altM = 0.06) {
  if (!isScene3DReady() || !state || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return;
  if (scorchDecals.length >= MAX_SCORCH_DECALS) {
    const old = scorchDecals.shift();
    if (old?.mesh?.parent === worldRoot) worldRoot.remove(old.mesh);
    old?.mat?.dispose?.();
  }
  if (!sharedDecalGeo) {
    sharedDecalGeo = new THREE.CircleGeometry(1, 14);
    sharedDecalGeo.rotateX(-Math.PI * 0.5);
  }
  const mat = new THREE.MeshBasicMaterial({
    color: 0x0f172a,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(sharedDecalGeo, mat);
  mesh.scale.setScalar(clamp(radiusM, 0.4, 4.5));
  const wp = geoToWorldPos(state.lat, state.lng, lat, lng, 0, 0);
  mesh.position.set(wp.x, wp.y + altM, wp.z);
  worldRoot.add(mesh);
  scorchDecals.push({ mesh, mat, lat, lng, altM, age: 0, life: 45, baseOpacity: 0.68 });
}

// ── 戰術表面命中反饋（水泥碎屑／地面塵土／木屑／金屬火花／水柱／飛彈點火尾焰，§2.6.1）──
export function spawnSurfaceImpactFx3D(state, lat, lng, altM = 0.8, surfaceType = "concrete") {
  if (!isScene3DReady() || !state || !Number.isFinite(lat)) return;
  const wp = geoToWorldPos(state.lat, state.lng, lat, lng, 0, 0);
  const cy = wp.y + altM;
  if (surfaceType === "water") {
    for (let i = 0; i < 4; i++) {
      spawnSmokeOrFirePuff3D(wp.x, cy, wp.z, {
        lat, lng, color: 0xe0f2fe, radius: 0.24, riseSpeed: 3.4, spread: 1.4, growRate: 1.6, life: 0.55, opacity: 0.72,
      });
    }
    return;
  }
  if (surfaceType === "missile_ignition") {
    spawnSmokeOrFirePuff3D(wp.x, cy, wp.z, {
      lat, lng, isFire: true, color: 0xf97316, radius: 0.36, riseSpeed: 0.3, spread: 1.2, growRate: 1.6, life: 0.24, opacity: 0.94,
    });
    for (let i = 0; i < 2; i++) {
      spawnSmokeOrFirePuff3D(wp.x, cy, wp.z, {
        lat, lng, color: i === 0 ? 0xe2e8f0 : 0x94a3b8, radius: 0.32, riseSpeed: 0.55, spread: 1.5, growRate: 2.1, life: 0.95, opacity: 0.68,
      });
    }
    return;
  }
  if (surfaceType === "dirt") {
    for (let i = 0; i < 4; i++) {
      spawnSmokeOrFirePuff3D(wp.x, cy, wp.z, {
        lat, lng, color: i % 2 === 0 ? 0xa8a29e : 0x78716c, radius: 0.28,
        riseSpeed: 1.55, spread: 1.85, growRate: 2.1, life: 0.68, opacity: 0.74,
      });
    }
    return;
  }
  const col = surfaceType === "metal" ? 0xfde047 : (surfaceType === "wood" ? 0x92400e : 0x94a3b8);
  const isFire = surfaceType === "metal";
  for (let i = 0; i < 3; i++) {
    spawnSmokeOrFirePuff3D(wp.x, cy, wp.z, {
      lat, lng, isFire, color: col, radius: isFire ? 0.12 : 0.22,
      riseSpeed: isFire ? 2.4 : 1.1, spread: isFire ? 3.0 : 1.4, growRate: isFire ? 0.5 : 1.7, life: isFire ? 0.28 : 0.52, opacity: 0.78,
    });
  }
  if (surfaceType === "explosive") {
    spawnScorchDecal3D(state, lat, lng, 2.2, 0.07);
  }
}

export function clearProjectilesAndWar3D() {
  const { worldRoot } = getScene3D();
  for (const e of rocketMeshPool.values()) {
    if (worldRoot && e.root?.parent === worldRoot) worldRoot.remove(e.root);
    e.flameMat?.dispose?.();
    e.flameInnerMat?.dispose?.();
    e.coreMat?.dispose?.();
  }
  rocketMeshPool.clear();
  for (const bucket of missileRecyclePool.values()) {
    for (const e of bucket) {
      if (worldRoot && e.root?.parent === worldRoot) worldRoot.remove(e.root);
      e.flameMat?.dispose?.();
      e.flameInnerMat?.dispose?.();
      e.coreMat?.dispose?.();
    }
  }
  missileRecyclePool.clear();
  for (const sp of smokeParticles) { if (worldRoot && sp.mesh?.parent === worldRoot) worldRoot.remove(sp.mesh); sp.mat?.dispose?.(); }
  smokeParticles.length = 0;
  for (const dc of scorchDecals) { if (worldRoot && dc.mesh?.parent === worldRoot) worldRoot.remove(dc.mesh); dc.mat?.dispose?.(); }
  scorchDecals.length = 0;
  for (const b of explosionBursts) disposeExplosionBurst(b, worldRoot);
  explosionBursts.length = 0;
  for (const vb of vehicleTracerBolts) {
    if (worldRoot && vb.mesh?.parent === worldRoot) worldRoot.remove(vb.mesh);
    if (vb.ownMat) vb.mesh.material?.dispose?.();
  }
  vehicleTracerBolts.length = 0;
  for (const m of gwStructPool.values()) if (worldRoot && m.parent === worldRoot) worldRoot.remove(m);
  gwStructPool.clear();
  for (const m of gwBeaconPool.values()) { if (worldRoot && m.parent === worldRoot) worldRoot.remove(m); m.material?.dispose?.(); }
  gwBeaconPool.clear();
}
