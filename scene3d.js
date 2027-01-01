// ==========================================================
// GLOBAL AR HUNT V12 - Three.js 雙層 3D 渲染底座 (scene3d.js)
// 1. 全版本對齊 V11.5，單一透明 WebGL 畫布 (#ar-3d-canvas) 同時驅動「AR 世界場景」與「第一人稱武器場景」
// 2. 清除冗餘未使用之離軸投影函式與 VR 每幀無效 Vector3/Quaternion 配置，降低手機發熱與 GC 負擔
// 3. 優化行動端 WebGL DPR 上限（一般 1.75 / VR 1.5）並補上 webglcontextlost 保護
// 4. 完整保留 DEM 高程差／室內樓層差轉換、VR 雙眼平行 SBS 渲染、頭手分離槍口指向與材質快取
// ==========================================================
import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";

export { THREE };

const DEG2RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111320;
const EYE_HEIGHT_M = 1.55;

const _vProj = new THREE.Vector3();
const _vCam = new THREE.Vector3();
const _origPos = new THREE.Vector3();
const _origQuat = new THREE.Quaternion();

export const PC_QUALITY_KEY = "ar_pc_quality_v12";
export const PC_QUALITY_PRESETS = {
  high: {
    id: "high",
    label: "高（完整街景 · 400m）",
    maxDpr: 1.25,
    shadows: true,
    shadowMapSize: 1024,
    shadowRadiusM: 160,
    viewDistM: 400,
    fogBaseDensity: 0.0029,
    propDensity: 1.0,
    secondaryProps: true,
  },
  medium: {
    id: "medium",
    label: "中（預設 · GTX 1050 · 350m）",
    maxDpr: 1.15,
    shadows: true,
    shadowMapSize: 1024,
    shadowRadiusM: 120,
    viewDistM: 350,
    fogBaseDensity: 0.0036,
    propDensity: 0.65,
    secondaryProps: true,
  },
  low: {
    id: "low",
    label: "低（內顯保底 · 260m）",
    maxDpr: 1.0,
    shadows: false,
    shadowMapSize: 512,
    shadowRadiusM: 0,
    viewDistM: 260,
    fogBaseDensity: 0.0049,
    propDensity: 0.0,
    secondaryProps: false,
  },
};

function readSavedPcQuality() {
  try {
    const v = localStorage.getItem(PC_QUALITY_KEY);
    if (v && PC_QUALITY_PRESETS[v]) return v;
  } catch (_) {}
  return "medium";
}

const engine = {
  ready: false,
  failed: false,
  canvas: null,
  renderer: null,
  worldScene: null,
  worldCamera: null,
  worldRoot: null,
  worldKeyLight: null,
  worldHemiLight: null,
  vmScene: null,
  vmCamera: null,
  vmRoot: null,
  lastW: 0,
  lastH: 0,
  lastDpr: 0,
  curFovH: 58,
  curFovV: 72,
  vrMode: false,
  pcMode: false,
  pcQuality: readSavedPcQuality(),
  ipdMm: 64,
  vrParallaxScale: 1.0,
  vrConvergenceM: 28,
  vmAimNormX: 0,
  vmAimNormY: 0,
};

const materialCache = new Map();

function addTacticalLights(scene, isWorldScene = false) {
  const hemi = new THREE.HemisphereLight(0xf1f5f9, 0x334155, 1.22);
  hemi.position.set(0, 12, 0);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff4e6, 1.38);
  key.position.set(48, 76, 36);
  scene.add(key);

  const rim = new THREE.DirectionalLight(0x7dd3fc, 0.44);
  rim.position.set(-40, 28, -35);
  scene.add(rim);

  if (isWorldScene) {
    engine.worldHemiLight = hemi;
    engine.worldKeyLight = key;
    scene.add(key.target);
    key.target.position.set(0, 0, 0);
  }
}

export function getPcQualityPreset() {
  return PC_QUALITY_PRESETS[engine.pcQuality] || PC_QUALITY_PRESETS.medium;
}

export function applyPcShadowAndCameraBudget() {
  if (!engine.ready || !engine.renderer) return;
  const preset = getPcQualityPreset();
  const useShadows = Boolean(engine.pcMode && preset.shadows);
  engine.renderer.shadowMap.enabled = useShadows;
  if (useShadows) {
    engine.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  const key = engine.worldKeyLight;
  if (key) {
    key.castShadow = useShadows;
    if (useShadows) {
      const r = preset.shadowRadiusM || 120;
      key.shadow.mapSize.set(preset.shadowMapSize || 1024, preset.shadowMapSize || 1024);
      key.shadow.camera.near = 4;
      key.shadow.camera.far = Math.max(240, r * 2.6);
      key.shadow.camera.left = -r;
      key.shadow.camera.right = r;
      key.shadow.camera.top = r;
      key.shadow.camera.bottom = -r;
      key.shadow.bias = -0.0006;
      key.shadow.normalBias = 0.06;
      key.shadow.camera.updateProjectionMatrix();
    }
  }
  if (engine.worldCamera) {
    const farM = engine.pcMode ? Math.max(460, preset.viewDistM + 140) : 1200;
    if (Math.abs(engine.worldCamera.far - farM) > 1) {
      engine.worldCamera.far = farM;
      engine.worldCamera.updateProjectionMatrix();
    }
  }
  engine.lastDpr = 0; // 觸發下一幀依新畫質重設 pixelRatio
}

export function setPcRenderQuality(tier, pcModeActive = null) {
  if (typeof pcModeActive === "boolean") engine.pcMode = pcModeActive;
  if (tier && PC_QUALITY_PRESETS[tier]) {
    engine.pcQuality = tier;
    try { localStorage.setItem(PC_QUALITY_KEY, tier); } catch (_) {}
  }
  applyPcShadowAndCameraBudget();
  return getPcQualityPreset();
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
    renderer.shadowMap.enabled = false;

    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      engine.contextLost = true;
      console.warn("[scene3d] WebGL context lost，暫停 3D 繪製等待自動恢復");
    }, false);
    canvas.addEventListener("webglcontextrestored", () => {
      engine.contextLost = false;
      engine.lastW = 0;
      engine.lastH = 0;
      console.info("[scene3d] WebGL context restored");
    }, false);

    // 1) AR 世界場景（3D 玩家／副本怪／NPC／裝甲車／寶箱）
    const worldScene = new THREE.Scene();
    const worldCamera = new THREE.PerspectiveCamera(50, 1, 0.35, 1200);
    worldCamera.rotation.order = "YXZ";
    const worldRoot = new THREE.Group();
    worldScene.add(worldRoot);
    addTacticalLights(worldScene, true);

    // 2) 第一人稱視角場景（3D 槍械、配件與關節雙手）
    const vmScene = new THREE.Scene();
    const vmCamera = new THREE.PerspectiveCamera(50, 1, 0.04, 20);
    const vmRoot = new THREE.Group();
    vmScene.add(vmRoot);
    addTacticalLights(vmScene, false);

    engine.canvas = canvas;
    engine.renderer = renderer;
    engine.worldScene = worldScene;
    engine.worldCamera = worldCamera;
    engine.worldRoot = worldRoot;
    engine.vmScene = vmScene;
    engine.vmCamera = vmCamera;
    engine.vmRoot = vmRoot;
    engine.contextLost = false;
    engine.ready = true;
    applyPcShadowAndCameraBudget();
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

// ── 強制重置 3D 曝光、霧氣、背景、燈光與相機有限值（杜絕 NaN／白畫面／水下霧氣殘留）──
export function resetScene3DVisualState() {
  if (!engine.ready) return;
  if (engine.renderer) {
    engine.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    engine.renderer.toneMappingExposure = 1.08;
    engine.renderer.setClearColor(0x000000, 0);
  }
  if (engine.worldScene) {
    engine.worldScene.fog = null;
    engine.worldScene.background = null;
  }
  if (engine.worldKeyLight) {
    engine.worldKeyLight.intensity = 1.25;
  }
  if (engine.worldHemiLight) {
    engine.worldHemiLight.intensity = 1.15;
  }
  if (engine.worldCamera) {
    const p = engine.worldCamera.position;
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      p.set(0, 0, 0);
    }
    const r = engine.worldCamera.rotation;
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y) || !Number.isFinite(r.z)) {
      r.set(0, 0, 0, "YXZ");
    }
    engine.worldCamera.updateMatrixWorld(true);
  }
}

export function getWorldCameraFovDeg() {
  return { fovH: engine.curFovH, fovV: engine.curFovV };
}

// ── VR 雙眼 SBS 立體渲染設定 ──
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

// ── 頭手分離 3D 第一人稱槍口偏移（normX: -0.4~0.4 右正；normY: -0.35~0.35 下正） ──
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

// ── 同步畫布尺寸與橫／直屏透視相機（PC 嚴格鎖定 1.0~1.25 DPR 符合 GTX 1050 4GB VRAM 預算）──
function ensureRendererSize(cw, ch) {
  if (!engine.ready || engine.contextLost) return;
  const w = Math.max(1, Math.round(cw));
  const h = Math.max(1, Math.round(ch));
  const maxDpr = engine.pcMode
    ? clampDpr(getPcQualityPreset().maxDpr, 1.0, 1.25)
    : (engine.vrMode ? 1.30 : (w >= 1360 ? 1.35 : 1.45));
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  if (w !== engine.lastW || h !== engine.lastH || dpr !== engine.lastDpr) {
    engine.lastW = w;
    engine.lastH = h;
    engine.lastDpr = dpr;
    engine.renderer.setPixelRatio(dpr);
    engine.renderer.setSize(w, h, false);
  }
}

function clampDpr(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Number(v) || lo));
}

export function syncWorldCamera({
  heading = 0, pitch = 0, zoom = 1, cw, ch,
  fovHPortrait = 58, fovHLandscape = 74, vrMode = null,
  camOffsetX = 0, camOffsetY = 0, camOffsetZ = 0, camRoll = 0,
}) {
  if (!engine.ready || engine.contextLost || !cw || !ch) return;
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
  cam.position.set(
    Number.isFinite(camOffsetX) ? camOffsetX : 0,
    Number.isFinite(camOffsetY) ? camOffsetY : 0,
    Number.isFinite(camOffsetZ) ? camOffsetZ : 0
  );
  const rollRad = Number.isFinite(camRoll) ? camRoll * DEG2RAD : 0;
  cam.rotation.set(pitch * DEG2RAD, -heading * DEG2RAD, rollRad, "YXZ");
  cam.updateMatrixWorld(true);
}

export function syncViewmodelCamera(cw, ch) {
  if (!engine.ready || engine.contextLost || !cw || !ch) return;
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
  if (!engine.ready || engine.contextLost || !cw || !ch) return null;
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

// ── 每幀執行雙層 3D 渲染（支援一般單屏與 VR 雙眼 SBS 平行雙視口，零每幀物件配置） ──
export function renderScene3D(cw, ch) {
  if (!engine.ready || engine.contextLost || !cw || !ch) return;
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

  const halfW = Math.floor(cw * 0.5);
  const rightW = Math.max(1, cw - halfW);
  const wCam = engine.worldCamera;
  const vCam = engine.vmCamera;
  _origPos.copy(wCam.position);
  _origQuat.copy(wCam.quaternion);

  r.setScissorTest(false);
  r.setViewport(0, 0, cw, ch);
  r.clear();
  r.setScissorTest(true);

  // 左眼
  r.setViewport(0, 0, halfW, ch);
  r.setScissor(0, 0, halfW, ch);
  wCam.position.copy(_origPos);
  wCam.quaternion.copy(_origQuat);
  wCam.updateMatrixWorld(true);
  if (engine.worldRoot.children.length > 0) {
    r.render(engine.worldScene, wCam);
    r.clearDepth();
  }
  vCam.position.set(0, 0, 0);
  vCam.quaternion.identity();
  vCam.updateMatrixWorld(true);
  if (engine.vmRoot.children.length > 0) {
    r.render(engine.vmScene, vCam);
  }

  // 右眼
  r.setViewport(halfW, 0, rightW, ch);
  r.setScissor(halfW, 0, rightW, ch);
  wCam.position.copy(_origPos);
  wCam.quaternion.copy(_origQuat);
  wCam.updateMatrixWorld(true);
  if (engine.worldRoot.children.length > 0) {
    r.render(engine.worldScene, wCam);
    r.clearDepth();
  }
  vCam.position.set(0, 0, 0);
  vCam.quaternion.identity();
  vCam.updateMatrixWorld(true);
  if (engine.vmRoot.children.length > 0) {
    r.render(engine.vmScene, vCam);
  }

  // 渲染結束後歸中雙相機，避免影響 2D 投影與射擊命中計算
  wCam.position.set(0, 0, 0);
  wCam.quaternion.copy(_origQuat);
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
  _vProj.copy(worldVec3).project(engine.vmCamera);
  return {
    x: (_vProj.x * 0.5 + 0.5) * cw,
    y: (-_vProj.y * 0.5 + 0.5) * ch,
  };
}
