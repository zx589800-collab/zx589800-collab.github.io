// ==========================================================
// GLOBAL AR HUNT v10.5 - Three.js 雙層 3D 渲染底座 (scene3d.js)
// 1. 單一透明 WebGL 畫布 (#ar-3d-canvas) 同時驅動「AR 世界場景」與「第一人稱武器場景」
// 2. 方案一 DEM 隱藏高程支援：geoToWorldPos 支援戶外地表高程差 (elevDiffM) 與室內樓層差 (floorDiff)
// 3. 新增 VR 雙眼 SBS 立體渲染（左右眼雙視口＋IPD 瞳距視差與收斂），渲染後自動歸中矩陣維持精準命中
// 4. 新增頭手分離 3D 槍口指向連動 (setViewmodelAimOffset)，全槍械與槍口火光／曳光彈即時跟隨分離準心
// ==========================================================
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

export { THREE };

const DEG2RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111320;
const EYE_HEIGHT_M = 1.55;

const _vProj = new THREE.Vector3();
const _vCam = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vTarget = new THREE.Vector3();
const _mOrigProj = new THREE.Matrix4();

const engine = {
  ready: false,
  failed: false,
  canvas: null,
  renderer: null,
  worldScene: null,
  worldCamera: null,
  worldRoot: null,
  vmScene: null,
  vmCamera: null,
  vmRoot: null,
  lastW: 0,
  lastH: 0,
  lastDpr: 0,
  curFovH: 58,
  curFovV: 72,
  vrMode: false,
  ipdMm: 64,
  vrParallaxScale: 1.0,
  vrConvergenceM: 28,
  vmAimNormX: 0,
  vmAimNormY: 0,
};

const materialCache = new Map();

function addTacticalLights(scene) {
  const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x334155, 1.25);
  hemi.position.set(0, 12, 0);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(4, 9, 6);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x7dd3fc, 0.48);
  rim.position.set(-6, 4, -5);
  scene.add(rim);
}

export function initScene3D(canvasId = "ar-3d-canvas") {
  if (engine.ready) return true;
  if (engine.failed) return false;

  const canvas = document.getElementById(canvasId);
  if (!canvas) return false;

  try {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      premultipliedAlpha: true,
    });
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    // 1) AR 世界場景（3D 玩家／副本怪／NPC／裝甲車／寶箱）
    const worldScene = new THREE.Scene();
    const worldCamera = new THREE.PerspectiveCamera(50, 1, 0.2, 1200);
    worldCamera.rotation.order = "YXZ";
    const worldRoot = new THREE.Group();
    worldScene.add(worldRoot);
    addTacticalLights(worldScene);

    // 2) 第一人稱視角場景（3D 槍械、配件與關節雙手）
    const vmScene = new THREE.Scene();
    const vmCamera = new THREE.PerspectiveCamera(50, 1, 0.04, 20);
    const vmRoot = new THREE.Group();
    vmScene.add(vmRoot);
    addTacticalLights(vmScene);

    engine.canvas = canvas;
    engine.renderer = renderer;
    engine.worldScene = worldScene;
    engine.worldCamera = worldCamera;
    engine.worldRoot = worldRoot;
    engine.vmScene = vmScene;
    engine.vmCamera = vmCamera;
    engine.vmRoot = vmRoot;
    engine.ready = true;
    return true;
  } catch (err) {
    engine.failed = true;
    console.warn("[scene3d] WebGL 初始化失敗，自動維持 2D 渲染:", err?.message || err);
    return false;
  }
}

export function isScene3DReady() {
  return engine.ready;
}

export function getScene3D() {
  return engine;
}

export function getWorldCameraFovDeg() {
  return { fovH: engine.curFovH, fovV: engine.curFovV };
}

// ── v10.5 VR 雙眼 SBS 立體渲染設定 ──
export function setVrRenderOptions({ enabled, ipdMm, parallaxScale, convergenceM } = {}) {
  if (typeof enabled === "boolean") engine.vrMode = enabled;
  if (typeof ipdMm === "number" && Number.isFinite(ipdMm)) {
    engine.ipdMm = Math.max(48, Math.min(78, ipdMm));
  }
  if (typeof parallaxScale === "number" && Number.isFinite(parallaxScale)) {
    engine.vrParallaxScale = Math.max(0.2, Math.min(4.0, parallaxScale));
  }
  if (typeof convergenceM === "number" && Number.isFinite(convergenceM)) {
    engine.vrConvergenceM = Math.max(4, Math.min(80, convergenceM));
  }
}

export function getVrRenderOptions() {
  return {
    enabled: engine.vrMode,
    ipdMm: engine.ipdMm,
    parallaxScale: engine.vrParallaxScale,
    convergenceM: engine.vrConvergenceM,
  };
}

// ── v10.5 頭手分離 3D 第一人稱槍口偏移（normX: -0.4~0.4 右正；normY: -0.35~0.35 下正） ──
export function setViewmodelAimOffset(normX = 0, normY = 0) {
  engine.vmAimNormX = Math.max(-0.42, Math.min(0.42, Number(normX) || 0));
  engine.vmAimNormY = Math.max(-0.36, Math.min(0.36, Number(normY) || 0));
  if (engine.vmRoot) {
    engine.vmRoot.rotation.order = "YXZ";
    engine.vmRoot.rotation.y = -engine.vmAimNormX * 0.72;
    engine.vmRoot.rotation.x = -engine.vmAimNormY * 0.58;
    engine.vmRoot.position.x = engine.vmAimNormX * 0.16;
    engine.vmRoot.position.y = -engine.vmAimNormY * 0.12;
    engine.vmRoot.updateMatrixWorld(true);
  }
}

// ── 材質快取（避免重複配置 GPU 資源） ──
export function getVoxelMaterial(color, opts = {}) {
  const hex = typeof color === "number" ? color : new THREE.Color(color).getHex();
  const roughness = opts.roughness ?? 0.55;
  const metalness = opts.metalness ?? 0.25;
  const emissive = opts.emissive ?? 0x000000;
  const emissiveIntensity = opts.emissiveIntensity ?? 0;
  const opacity = opts.opacity ?? 1;
  const transparent = Boolean(opts.transparent || opacity < 1);
  const key = `${hex}_${roughness}_${metalness}_${emissive}_${emissiveIntensity}_${opacity}_${transparent ? 1 : 0}`;

  if (materialCache.has(key)) return materialCache.get(key);
  const mat = new THREE.MeshStandardMaterial({
    color: hex,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    opacity,
    transparent,
    flatShading: true,
  });
  materialCache.set(key, mat);
  return mat;
}

// ── 快速建立體素方塊 ──
export function createVoxelBox(w, h, d, colorOrMat, pos = null, rot = null, matOpts = null) {
  const geom = new THREE.BoxGeometry(w, h, d);
  const mat = colorOrMat?.isMaterial ? colorOrMat : getVoxelMaterial(colorOrMat, matOpts || {});
  const mesh = new THREE.Mesh(geom, mat);
  if (pos) mesh.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  return mesh;
}

// ── GPS 經緯度轉 Three.js 世界座標（+X 東、+Y 上、-Z 北；支援室內樓層差＋戶外 DEM 高程差） ──
export function geoToWorldPos(originLat, originLng, targetLat, targetLng, floorDiff = 0, elevDiffM = 0) {
  const cosLat = Math.max(0.2, Math.cos(originLat * DEG2RAD));
  const eastM = (targetLng - originLng) * METERS_PER_DEG_LAT * cosLat;
  const northM = (targetLat - originLat) * METERS_PER_DEG_LAT;
  const yM = (Number(floorDiff) || 0) * 3.2 + (Number(elevDiffM) || 0) - EYE_HEIGHT_M;
  return { x: eastM, y: yM, z: -northM };
}

// ── 同步畫布尺寸與橫／直屏透視相機 ──
function ensureRendererSize(cw, ch) {
  if (!engine.ready) return;
  const w = Math.max(1, Math.round(cw));
  const h = Math.max(1, Math.round(ch));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (w !== engine.lastW || h !== engine.lastH || dpr !== engine.lastDpr) {
    engine.lastW = w;
    engine.lastH = h;
    engine.lastDpr = dpr;
    engine.renderer.setPixelRatio(dpr);
    engine.renderer.setSize(w, h, false);
  }
}

export function syncWorldCamera({
  heading = 0, pitch = 0, zoom = 1, cw, ch,
  fovHPortrait = 58, fovHLandscape = 74, vrMode = null,
}) {
  if (!engine.ready || !cw || !ch) return;
  if (typeof vrMode === "boolean") engine.vrMode = vrMode;

  const effW = engine.vrMode ? cw * 0.5 : cw;
  const aspect = Math.max(0.2, effW / ch);
  const baseFovH = engine.vrMode ? 62 : (cw > ch ? fovHLandscape : fovHPortrait);
  const effFovH = Math.max(6, baseFovH / Math.max(1, zoom));
  const fovVRad = 2 * Math.atan(Math.tan((effFovH * DEG2RAD) / 2) / aspect);
  const fovVDeg = Math.max(8, Math.min(115, fovVRad / DEG2RAD));

  engine.curFovH = effFovH;
  engine.curFovV = fovVDeg;

  const cam = engine.worldCamera;
  if (Math.abs(cam.aspect - aspect) > 0.001 || Math.abs(cam.fov - fovVDeg) > 0.05) {
    cam.aspect = aspect;
    cam.fov = fovVDeg;
    cam.updateProjectionMatrix();
  }
  cam.position.set(0, 0, 0);
  cam.rotation.set(pitch * DEG2RAD, -heading * DEG2RAD, 0, "YXZ");
  cam.updateMatrixWorld(true);
}

export function syncViewmodelCamera(cw, ch) {
  if (!engine.ready || !cw || !ch) return;
  const effW = engine.vrMode ? cw * 0.5 : cw;
  const aspect = Math.max(0.2, effW / ch);
  const targetFov = engine.vrMode ? 52 : (cw > ch ? 46 : 56);
  const cam = engine.vmCamera;
  if (Math.abs(cam.aspect - aspect) > 0.001 || Math.abs(cam.fov - targetFov) > 0.05) {
    cam.aspect = aspect;
    cam.fov = targetFov;
    cam.updateProjectionMatrix();
  }
}

// ── 將 3D 世界座標點投影回 2D 螢幕像素（VR 模式下請傳入單眼寬度 cw/2） ──
export function projectWorldPointToScreen(x, y, z, cw, ch) {
  if (!engine.ready || !cw || !ch) return null;
  const cam = engine.worldCamera;
  _vCam.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
  const depth = -_vCam.z;
  if (depth < 0.25) return { x: -9999, y: -9999, inFront: false, depth };

  _vProj.set(x, y, z).project(cam);
  return {
    x: (_vProj.x * 0.5 + 0.5) * cw,
    y: (-_vProj.y * 0.5 + 0.5) * ch,
    inFront: true,
    depth,
  };
}

function applyOffAxisProjection(cam, eyeOffsetM, convergenceM) {
  _mOrigProj.copy(cam.projectionMatrix);
  const near = cam.near;
  const far = cam.far;
  const top = near * Math.tan(DEG2RAD * cam.fov * 0.5);
  const bottom = -top;
  const right = top * cam.aspect;
  const left = -right;
  const frustumShift = -(eyeOffsetM * near * 0.35) / Math.max(4.0, convergenceM);
  cam.projectionMatrix.makePerspective(left + frustumShift, right + frustumShift, top, bottom, near, far);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}

function restoreProjection(cam) {
  cam.projectionMatrix.copy(_mOrigProj);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
}

// ── 每幀執行雙層 3D 渲染（支援一般單屏 與 VR 雙眼 SBS 立體視差＋收斂對齊） ──
export function renderScene3D(cw, ch) {
  if (!engine.ready || !cw || !ch) return;
  ensureRendererSize(cw, ch);
  syncViewmodelCamera(cw, ch);
  const r = engine.renderer;

  if (!engine.vrMode) {
    r.setScissorTest(false);
    r.setViewport(0, 0, cw, ch);
    r.clear();
    if (engine.worldRoot.children.length > 0) {
      r.render(engine.worldScene, engine.worldCamera);
      r.clearDepth();
    }
    if (engine.vmRoot.children.length > 0) {
      r.render(engine.vmScene, engine.vmCamera);
    }
    return;
  }

  // VR 雙眼 SBS 平行融像優先渲染（降低近距手槍複視與雙眼拉扯）
  const halfW = Math.floor(cw * 0.5);
  const rightW = Math.max(1, cw - halfW);
  const baseHalfIpd = (engine.ipdMm || 64) * 0.0005;
  const halfIpd = baseHalfIpd * (engine.vrParallaxScale ?? 1.0) * 0.35;
  const wCam = engine.worldCamera;
  const vCam = engine.vmCamera;
  const origPos = wCam.position.clone();
  const origQuat = wCam.quaternion.clone();

  _vRight.set(1, 0, 0).applyQuaternion(origQuat);
  _vTarget.copy(origPos).addScaledVector(
    new THREE.Vector3(0, 0, -1).applyQuaternion(origQuat),
    engine.vrConvergenceM || 28
  );

  r.setScissorTest(false);
  r.setViewport(0, 0, cw, ch);
  r.clear();
  r.setScissorTest(true);

  // 左眼
  r.setViewport(0, 0, halfW, ch);
  r.setScissor(0, 0, halfW, ch);
  wCam.position.copy(origPos).addScaledVector(_vRight, -halfIpd);
  wCam.lookAt(_vTarget);
  applyOffAxisProjection(wCam, -halfIpd, engine.vrConvergenceM || 28);
  wCam.updateMatrixWorld(true);
  if (engine.worldRoot.children.length > 0) {
    r.render(engine.worldScene, wCam);
    r.clearDepth();
  }
  restoreProjection(wCam);

  vCam.position.set(0, 0, 0);
  vCam.quaternion.identity();
  vCam.updateMatrixWorld(true);
  if (engine.vmRoot.children.length > 0) {
    r.render(engine.vmScene, vCam);
  }

  // 右眼
  r.setViewport(halfW, 0, rightW, ch);
  r.setScissor(halfW, 0, rightW, ch);
  wCam.position.copy(origPos).addScaledVector(_vRight, halfIpd);
  wCam.lookAt(_vTarget);
  applyOffAxisProjection(wCam, halfIpd, engine.vrConvergenceM || 28);
  wCam.updateMatrixWorld(true);
  if (engine.worldRoot.children.length > 0) {
    r.render(engine.worldScene, wCam);
    r.clearDepth();
  }
  restoreProjection(wCam);

  vCam.position.set(0, 0, 0);
  vCam.quaternion.identity();
  vCam.updateMatrixWorld(true);
  if (engine.vmRoot.children.length > 0) {
    r.render(engine.vmScene, vCam);
  }

  // 渲染結束後歸中雙相機，避免影響 2D 投影與射擊命中計算
  wCam.position.set(0, 0, 0);
  wCam.quaternion.copy(origQuat);
  wCam.updateMatrixWorld(true);
  vCam.position.set(0, 0, 0);
  vCam.quaternion.identity();
  vCam.updateMatrixWorld(true);
  r.setScissorTest(false);
  r.setViewport(0, 0, cw, ch);
}

// ── 將 3D 視角內的局部點位（如槍口／拋殼口）投影回 2D 螢幕座標（VR 模式下傳入單眼寬度） ──
export function projectViewmodelPointToScreen(worldVec3, cw, ch) {
  if (!engine.ready || !worldVec3) return null;
  const v = worldVec3.clone().project(engine.vmCamera);
  return {
    x: (v.x * 0.5 + 0.5) * cw,
    y: (-v.y * 0.5 + 0.5) * ch,
  };
}
