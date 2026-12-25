// ==========================================================
// GLOBAL AR HUNT V11 - 第一人稱真 3D BattleBit 寫實像素風全 110 支槍械、全 47 款實體配件、動態後座反衝、三種換彈與閒置觀賞 (weapons_3d.js)
// 1. 全面重製 9 大類共 110 支槍械槍身主體為 BattleBit Remastered 寫實低面數像素風格：
//    - 8 邊圓柱中空槍管＋導氣管／導氣箍、上下機匣倒角分層、內凹拋殼口／彈殼偏轉塊／拉柄／射選鈕與擴口彈匣井
//    - 雕塑化 M-LOK／四面魚骨護木、兩段式微彎加強筋彈匣、多構型戰術／鏤空／木托、手槍滑套防滑紋與三點夜光機瞄
// 2. 共用單位立方體與圓柱幾何快取 (UNIT_BOX / cylGeomCache)，大幅降低 GPU 緩衝配置、維持手機低功耗低發熱
// 3. 完整保留全 47 款實體 3D 配件、動態後座曲線 (getWeaponRecoilProfile)、三種換彈變體、絲滑四發快裝 (quadBlend)、
//    閒置觀賞、3D 拋殼、手槍真 3D 機瞄對齊、VR 雙眼視角、彈鏈供彈與榴彈／火箭機構
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, createVoxelBox, renderScene3D, projectViewmodelPointToScreen,
} from "./scene3d.js?v=10.0";
import { playReloadStage } from "./audio.js?v=10.0";
import {
  THROWABLE_IDS, SIDEARM_GL_IDS, REVOLVER_GL_IDS, PUMP_GL_IDS,
  FRONT_LOAD_ROCKET_IDS, MAG_SHOTGUN_IDS, SILENCED_INTEGRAL_IDS,
  getWeaponSpec, getAttachment3DSpec, getWeaponRecoilProfile,
  resolveReloadType, isPumpShotgunId, makeModSignature,
} from "./weapons_3d_specs.js?v=10.5.3";
import { spawnShell3D, stepShells3D } from "./shells_3d.js?v=10.5.5";

const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vUpZ = new THREE.Vector3(0, 0, 1);
const _vWorld = new THREE.Vector3();

// 共用幾何快取：讓 110 支高精度 BattleBit 風格槍械零重複配置 VRAM，省電降溫
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const cylGeomCache = new Map();
let cachedApertureRingGeom = null;

const rigCache = new Map();
const MAX_RIG_CACHE = 8;
let activeCacheKey = "";
let activeRig = null;

let adsBlend = 0;
let ironBlend = 0;
let quadBlend = 0;
const reloadAudioState = { key: "", s1: false, s2: false, s3: false, s4: false, s5: false };
let wasPumpReloading = false;
let postPumpRackUntil = 0;
let lastShotRec = 0;
let shotRollSign = 1;
let rocketFiredHideWarhead = false;

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
}

// ── 共用輕量幾何小工具（單位：公尺，槍口朝 -Z、上方 +Y、右側 +X） ──
function getSharedCylinderGeom(rTop, rBot, segs) {
  const safeTop = Math.max(0.0005, Number(rTop) || 0.01);
  const ratio = Math.max(0.05, Math.min(20, (Number(rBot) || safeTop) / safeTop));
  const key = `${segs}_${ratio.toFixed(3)}`;
  if (cylGeomCache.has(key)) return cylGeomCache.get(key);
  const geom = new THREE.CylinderGeometry(1, ratio, 1, segs);
  cylGeomCache.set(key, geom);
  return geom;
}

function addBox(parent, w, h, d, color, pos, opts = null, rot = null) {
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || {});
  const m = new THREE.Mesh(UNIT_BOX, mat);
  m.scale.set(w, h, d);
  if (pos) m.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(m);
  return m;
}

function addCylinder(parent, rTop, rBot, len, segs, color, pos, opts = null, rot = null) {
  const safeTop = Math.max(0.0005, Number(rTop) || 0.01);
  const geom = getSharedCylinderGeom(safeTop, rBot, segs);
  const mat = color?.isMaterial ? color : getVoxelMaterial(color, opts || { metalness: 0.55, roughness: 0.4 });
  const m = new THREE.Mesh(geom, mat);
  m.scale.set(safeTop, Math.max(0.001, Number(len) || 0.01), safeTop);
  if (pos) m.position.set(pos[0] || 0, pos[1] || 0, pos[2] || 0);
  if (rot) m.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  parent.add(m);
  return m;
}

// ── BattleBit Remastered 寫實低面數機械結構積木 ──

// 1) 圓柱中空槍管（8 邊精煉金屬圓管＋槍口螺紋套環＋深黑槍膛孔）
function addBarrelTube(parent, zFront, zBack, yCenter, rOuter = 0.011, color = 0x334155, opts = null) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addCylinder(parent, rOuter, rOuter, len, 8, color, [0, yCenter, zMid], opts || { metalness: 0.74, roughness: 0.30 }, [Math.PI / 2, 0, 0]);
  // 槍膛深黑內孔（近距離與檢視時呈現真實中空槍口）
  addCylinder(parent, rOuter * 0.60, rOuter * 0.60, 0.004, 8, 0x05070d, [0, yCenter, zFront - 0.001], { roughness: 0.96, metalness: 0.05 }, [Math.PI / 2, 0, 0]);
}

// 2) 導氣箍與上導氣管（步槍／機槍／射手步槍經典機械層次）
function addGasBlockAndTube(parent, zBlock, zBack, yBarrel, colBlock = 0x1e293b, colTube = 0x64748b) {
  const tubeLen = Math.max(0.04, zBack - zBlock);
  addBox(parent, 0.018, 0.026, 0.024, colBlock, [0, yBarrel + 0.011, zBlock], { metalness: 0.68, roughness: 0.35 });
  addCylinder(parent, 0.005, 0.005, tubeLen, 6, colTube, [0, yBarrel + 0.018, (zBlock + zBack) * 0.5], { metalness: 0.78, roughness: 0.28 }, [Math.PI / 2, 0, 0]);
}

// 3) 戰術皮卡汀尼頂導軌（分段齒槽）
function addRail(parent, zFront, zBack, yBase, width = 0.024) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addBox(parent, width, 0.007, len, 0x1e293b, [0, yBase + 0.0035, zMid], { metalness: 0.52, roughness: 0.42 });
  const step = 0.022;
  for (let z = zFront + 0.011; z <= zBack - 0.011; z += step) {
    addBox(parent, width * 0.90, 0.006, 0.011, 0x64748b, [0, yBase + 0.0095, z], { metalness: 0.6, roughness: 0.34 });
  }
}

// 4) 雕塑化八角／M-LOK／四面魚骨護木（打破方塊磚感，形成 BattleBit 標誌性斜面收邊）
function addSculptedHandguard(parent, zFront, zBack, yCenter, w, h, mainCol, accentCol, style = "mlok") {
  const len = Math.max(0.04, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  // 主體核心＋上下倒角斜面條，形成立體八角護木截面
  addBox(parent, w, h * 0.68, len, mainCol, [0, yCenter, zMid], { roughness: 0.62, metalness: 0.34 });
  addBox(parent, w * 0.74, h, len, mainCol, [0, yCenter, zMid], { roughness: 0.60, metalness: 0.36 });
  // 護木前後鋼環／連接螺母
  addBox(parent, w * 0.92, h * 0.92, 0.014, accentCol, [0, yCenter, zBack - 0.007], { metalness: 0.62, roughness: 0.36 });
  addBox(parent, w * 0.88, h * 0.88, 0.010, accentCol, [0, yCenter, zFront + 0.005], { metalness: 0.62, roughness: 0.36 });

  if (style === "quad") {
    // 經典 M4 / HK416 四面魚骨側軌＋底軌
    const railStep = 0.026;
    addBox(parent, w + 0.008, 0.012, len * 0.88, 0x1e293b, [0, yCenter, zMid], { metalness: 0.55 });
    for (let z = zFront + 0.020; z <= zBack - 0.020; z += railStep) {
      addBox(parent, w + 0.012, 0.009, 0.011, 0x475569, [0, yCenter, z], { metalness: 0.62 });
    }
    addBox(parent, 0.018, 0.007, len * 0.86, 0x1e293b, [0, yCenter - h * 0.5 - 0.002, zMid], { metalness: 0.55 });
  } else if (style === "wood") {
    // AK / 經典木質上下護木＋中間散熱縫
    addBox(parent, w + 0.004, 0.005, len * 0.88, 0x090d16, [0, yCenter + 0.002, zMid], { roughness: 0.92 });
    addBox(parent, w * 0.86, 0.010, len * 0.65, accentCol, [0, yCenter - h * 0.44, zMid], { roughness: 0.82 });
  } else {
    // 現代 M-LOK 雙排鏤空長槽＋底部短導軌
    for (let z = zFront + 0.022; z <= zBack - 0.022; z += 0.034) {
      addBox(parent, w + 0.004, 0.008, 0.020, 0x090d16, [0, yCenter + h * 0.14, z], { roughness: 0.92, metalness: 0.08 });
      addBox(parent, w + 0.004, 0.007, 0.018, 0x090d16, [0, yCenter - h * 0.16, z], { roughness: 0.92, metalness: 0.08 });
    }
    addBox(parent, 0.016, 0.006, len * 0.55, 0x1e293b, [0, yCenter - h * 0.5 - 0.002, zMid - 0.01], { metalness: 0.55 });
  }
}

function addHandguardVents(parent, zFront, zBack, yCenter, xHalf) {
  for (let z = zFront + 0.024; z <= zBack - 0.024; z += 0.032) {
    addBox(parent, xHalf * 2 + 0.004, 0.011, 0.016, 0x090d16, [0, yCenter, z], { roughness: 0.92, metalness: 0.08 });
  }
}

// 5) 機匣戰術機械細節（內凹拋殼口、防塵蓋、彈殼偏轉塊、輔助推機鈕、射選鈕、結合插銷）
function addReceiverDetails(parent, xHalf, yUpper, yLower, zPort, opts = {}) {
  const isAr = opts.isAr !== false;
  const isAk = Boolean(opts.isAk);
  const accDark = 0x0b101b;
  const steel = 0x475569;

  // 右側內凹拋殼口＋防塵蓋下緣
  addBox(parent, 0.006, 0.020, 0.064, accDark, [xHalf - 0.001, yUpper, zPort], { roughness: 0.95, metalness: 0.05 });
  if (isAr) {
    // 打開的防塵蓋片
    addBox(parent, 0.004, 0.012, 0.060, 0x1e293b, [xHalf + 0.003, yUpper - 0.015, zPort], { metalness: 0.65 }, [0, 0, 0.35]);
    // AR 經典三角形彈殼偏轉塊（Brass Deflector）與輔助推機鈕（Forward Assist）
    addBox(parent, 0.012, 0.016, 0.014, steel, [xHalf + 0.004, yUpper - 0.001, zPort + 0.042], { metalness: 0.62, roughness: 0.36 }, [0, -0.35, 0]);
    addCylinder(parent, 0.0055, 0.0065, 0.022, 6, steel, [xHalf + 0.005, yUpper - 0.008, zPort + 0.064], { metalness: 0.68 }, [Math.PI / 2, 0, -0.32]);
  }
  if (isAk) {
    // AK 招牌右側長條保險／射選撥片＋鉚釘
    addBox(parent, 0.006, 0.012, 0.095, 0x1e293b, [xHalf + 0.003, yLower + 0.008, zPort + 0.036], { metalness: 0.72 }, [0.06, 0, 0]);
    addBox(parent, 0.010, 0.008, 0.012, steel, [xHalf + 0.006, yLower + 0.004, zPort - 0.008], { metalness: 0.78 });
    // 左側燕尾槽鏡橋座
    addBox(parent, 0.007, 0.020, 0.092, 0x1e293b, [-xHalf - 0.003, yLower + 0.012, zPort + 0.018], { metalness: 0.65 });
  } else {
    // 左／右快慢機射選撥片與機匣前後結合插銷
    addBox(parent, 0.007, 0.009, 0.024, steel, [-xHalf - 0.003, yLower + 0.002, zPort + 0.092], { metalness: 0.74 }, [-0.45, 0, 0]);
    addBox(parent, 0.006, 0.008, 0.020, steel, [xHalf + 0.003, yLower + 0.002, zPort + 0.092], { metalness: 0.74 }, [-0.45, 0, 0]);
    // 左側網球拍無彈掛機釋放鈕
    addBox(parent, 0.006, 0.022, 0.014, steel, [-xHalf - 0.003, yLower + 0.010, zPort - 0.010], { metalness: 0.72 });
  }
  // 機匣結合插銷（前／後）
  addCylinder(parent, 0.0045, 0.0045, xHalf * 2 + 0.007, 6, 0x64748b, [0, yLower - 0.003, zPort - 0.052], { metalness: 0.75 }, [0, 0, Math.PI / 2]);
  addCylinder(parent, 0.0045, 0.0045, xHalf * 2 + 0.007, 6, 0x64748b, [0, yLower + 0.004, zPort + 0.112], { metalness: 0.75 }, [0, 0, Math.PI / 2]);
}

// 6) 人體工學握把（含指槽、掌心凸起與底座蓋）
function addErgoGrip(parent, x, y, z, colMain = 0x1e293b, colAccent = 0x334155, tiltX = 0.18, h = 0.096) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.x = tiltX;
  addBox(g, 0.032, h, 0.044, colMain, [0, 0, 0], { roughness: 0.84, metalness: 0.08 });
  // 兩側橡膠防滑嵌片
  addBox(g, 0.036, h * 0.68, 0.030, colAccent, [0, -0.004, 0.002], { roughness: 0.92, metalness: 0.05 });
  // 前緣指槽小突起
  addBox(g, 0.028, 0.010, 0.010, colMain, [0, h * 0.18, -0.022], { roughness: 0.84 });
  // 握把底部擴口蓋
  addBox(g, 0.035, 0.010, 0.048, 0x0f172a, [0, -h * 0.5, 0.002], { roughness: 0.75, metalness: 0.25 });
  parent.add(g);
  return g;
}

// 7) 兩段式寫實彈匣（支援彎匣 STANAG/AK、直匣 7.62、透明彈匣含可見銅彈）
function addRealisticMag(parent, w, h, d, color, opts = {}) {
  const curved = opts.curved !== false;
  const tiltZ = opts.tiltZ || 0;
  const translucent = Boolean(opts.translucent);
  const ribCol = opts.ribColor ?? 0x334155;
  const g = new THREE.Group();
  g.rotation.z = tiltZ;

  const matOpts = translucent
    ? { opacity: 0.72, transparent: true, roughness: 0.28, metalness: 0.15 }
    : { roughness: 0.60, metalness: 0.34 };

  if (curved) {
    // 上段直插彈匣井，下段向前彎折，呈現真實弧度
    addBox(g, w, h * 0.54, d, color, [0, h * 0.16, 0], matOpts, [-0.06, 0, 0]);
    addBox(g, w * 0.98, h * 0.54, d, color, [0, -h * 0.28, -0.014], matOpts, [-0.24, 0, 0]);
    // 側面加強筋（2 道）
    addBox(g, w + 0.004, h * 0.36, 0.008, ribCol, [0, -h * 0.24, -0.022], { roughness: 0.55 }, [-0.24, 0, 0]);
    addBox(g, w + 0.004, h * 0.36, 0.008, ribCol, [0, -h * 0.24, 0.002], { roughness: 0.55 }, [-0.24, 0, 0]);
    // 底部厚實防摔底板
    addBox(g, w + 0.006, 0.014, d + 0.008, 0x1e293b, [0, -h * 0.55, -0.025], { metalness: 0.52 }, [-0.24, 0, 0]);
  } else {
    addBox(g, w, h, d, color, [0, -h * 0.10, 0], matOpts);
    addBox(g, w + 0.004, h * 0.76, 0.009, ribCol, [0, -h * 0.10, -d * 0.24], { roughness: 0.55 });
    addBox(g, w + 0.004, h * 0.76, 0.009, ribCol, [0, -h * 0.10, d * 0.24], { roughness: 0.55 });
    addBox(g, w + 0.006, 0.014, d + 0.008, 0x1e293b, [0, -h * 0.60, 0], { metalness: 0.52 });
  }

  // 若為透明彈匣，內部放入可見黃銅子彈條
  if (translucent) {
    for (let i = 0; i < 4; i++) {
      addBox(g, w * 0.55, 0.010, d * 0.72, 0xfacc15, [0, 0.02 - i * 0.024, -0.004 - i * 0.002], { metalness: 0.85, roughness: 0.22 });
    }
  }
  parent.add(g);
  return g;
}

// 8) 多構型寫實槍托（Crane 伸縮托 / SCAR 折疊靴托 / 鏤空三角托 / 木托 / 狙擊貼腮托）
function addDetailedStock(parent, style, mainCol, darkCol, zStart = 0.09) {
  const padCol = 0x0f172a;
  if (style === "scar") {
    // SCAR 招牌折疊鉸鏈＋階梯式貼腮＋伸縮底座
    addBox(parent, 0.044, 0.056, 0.024, darkCol, [0, 0.012, zStart + 0.012], { metalness: 0.55 });
    addBox(parent, 0.042, 0.052, 0.125, mainCol, [0, 0.012, zStart + 0.085], { roughness: 0.72 });
    addBox(parent, 0.046, 0.022, 0.088, mainCol, [0, 0.040, zStart + 0.078], { roughness: 0.68 });
    addBox(parent, 0.044, 0.088, 0.046, mainCol, [0, -0.008, zStart + 0.155], { roughness: 0.74 });
    addBox(parent, 0.048, 0.098, 0.020, padCol, [0, -0.008, zStart + 0.184], { roughness: 0.92 });
  } else if (style === "skeleton" || style === "fal") {
    // 鏤空雙桿折疊托（FAL / AK-74M / MPX / 戰術折疊）
    addBox(parent, 0.040, 0.046, 0.018, 0x1e293b, [0, 0.010, zStart + 0.009], { metalness: 0.65 });
    addBox(parent, 0.014, 0.014, 0.155, mainCol, [0, 0.028, zStart + 0.092], { metalness: 0.65 });
    addBox(parent, 0.014, 0.014, 0.160, mainCol, [0, -0.018, zStart + 0.092], { metalness: 0.65 }, [0.22, 0, 0]);
    addBox(parent, 0.036, 0.088, 0.020, padCol, [0, 0.000, zStart + 0.172], { roughness: 0.90 });
  } else if (style === "wood" || style === "ak") {
    // 經典傾斜實木／聚合物槍托＋鋼製托底板
    addBox(parent, 0.040, 0.068, 0.160, mainCol, [0, -0.008, zStart + 0.084], { roughness: 0.82 }, [-0.08, 0, 0]);
    addBox(parent, 0.034, 0.018, 0.120, darkCol, [0, 0.024, zStart + 0.076], { roughness: 0.78 }, [-0.06, 0, 0]);
    addBox(parent, 0.042, 0.080, 0.016, 0x1e293b, [0, -0.014, zStart + 0.166], { metalness: 0.72 });
  } else if (style === "sniper_thumb") {
    // 狙擊步槍鏤空拇指孔托＋可調貼腮墊＋厚橡膠減震墊
    addBox(parent, 0.040, 0.026, 0.165, mainCol, [0, 0.026, zStart + 0.086], { roughness: 0.74 });
    addBox(parent, 0.044, 0.020, 0.092, 0x1e293b, [0, 0.046, zStart + 0.080], { roughness: 0.82 });
    addBox(parent, 0.036, 0.022, 0.165, mainCol, [0, -0.034, zStart + 0.086], { roughness: 0.74 });
    addBox(parent, 0.044, 0.092, 0.026, padCol, [0, -0.004, zStart + 0.174], { roughness: 0.92 });
  } else {
    // AR / M4 / HK416 經典 Crane SOPMOD 伸縮托（圓柱緩衝管＋斜坡貼腮＋鎖扣＋防滑底墊）
    addCylinder(parent, 0.015, 0.015, 0.145, 8, 0x334155, [0, 0.022, zStart + 0.070], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
    addBox(parent, 0.044, 0.056, 0.118, mainCol, [0, 0.004, zStart + 0.112], { roughness: 0.72 });
    addBox(parent, 0.048, 0.022, 0.104, darkCol, [0, 0.028, zStart + 0.110], { roughness: 0.68 });
    addBox(parent, 0.018, 0.026, 0.048, 0x1e293b, [0, -0.028, zStart + 0.106], { roughness: 0.8 });
    addBox(parent, 0.046, 0.092, 0.020, padCol, [0, -0.006, zStart + 0.174], { roughness: 0.92 });
  }
}

// 9) 扳機護圈與弧形扳機
function addTriggerGuard(parent, zPos, yTop) {
  addBox(parent, 0.014, 0.006, 0.056, 0x1e293b, [0, yTop - 0.028, zPos], { metalness: 0.5 });
  addBox(parent, 0.014, 0.030, 0.007, 0x1e293b, [0, yTop - 0.014, zPos - 0.026], { metalness: 0.5 });
  addBox(parent, 0.005, 0.020, 0.007, 0x94a3b8, [0, yTop - 0.012, zPos - 0.004], { metalness: 0.78 }, [0.24, 0, 0]);
}

// 10) 寫實低面數槍口制退器／鳥籠消焰器／戰車制退器
function addMuzzleBrake(parent, zTip, yCenter, r = 0.015, style = "brake") {
  if (style === "birdcage") {
    addCylinder(parent, r, r, 0.042, 8, 0x334155, [0, yCenter, zTip - 0.018], { metalness: 0.72, roughness: 0.30 }, [Math.PI / 2, 0, 0]);
    addBox(parent, r * 2.1, r * 0.55, 0.018, 0x06090f, [0, yCenter, zTip - 0.022]);
    addCylinder(parent, r * 0.58, r * 0.58, 0.004, 8, 0x05070d, [0, yCenter, zTip - 0.040], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
  } else if (style === "barrett") {
    // 巴雷特 M82 招牌雙室箭頭狀巨型制退器
    addBox(parent, 0.090, 0.044, 0.086, 0x1e293b, [0, yCenter, zTip - 0.024], { metalness: 0.74, roughness: 0.28 });
    addBox(parent, 0.094, 0.020, 0.018, 0x06090f, [0, yCenter, zTip - 0.008]);
    addBox(parent, 0.094, 0.020, 0.018, 0x06090f, [0, yCenter, zTip - 0.040]);
    addBox(parent, 0.036, 0.048, 0.088, 0x334155, [0, yCenter, zTip - 0.024], { metalness: 0.78 });
    addCylinder(parent, 0.013, 0.013, 0.005, 8, 0x05070d, [0, yCenter, zTip - 0.068], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
  } else {
    addBox(parent, r * 2.0, r * 1.85, 0.046, 0x334155, [0, yCenter, zTip - 0.020], { metalness: 0.70, roughness: 0.32 });
    addBox(parent, r * 2.1 + 0.004, r * 1.05, 0.009, 0x06090f, [0, yCenter, zTip - 0.012]);
    addBox(parent, r * 2.1 + 0.004, r * 1.05, 0.009, 0x06090f, [0, yCenter, zTip - 0.030]);
    addCylinder(parent, r * 0.55, r * 0.55, 0.004, 8, 0x05070d, [0, yCenter, zTip - 0.044], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
  }
}

// 11) 手槍滑套防滑紋（前／後鋸齒）
function addSlideSerrations(parent, slideW, yCenter, zStart, zEnd, count = 4) {
  const step = (zEnd - zStart) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    addBox(parent, slideW + 0.0025, 0.018, 0.0032, 0x090d16, [0, yCenter, zStart + i * step], { roughness: 0.92, metalness: 0.1 });
  }
}

// 12) 寫實前準星護翼（護環／A2 三角塔）
function addFrontSightPost(parent, ySight, zPos, color = 0x334155, accColor = 0x22c55e, style = "hood") {
  if (style === "a2") {
    addBox(parent, 0.016, 0.012, 0.028, color, [0, ySight - 0.024, zPos], { metalness: 0.68 });
    addBox(parent, 0.005, 0.024, 0.010, color, [-0.007, ySight - 0.008, zPos], { metalness: 0.70 });
    addBox(parent, 0.005, 0.024, 0.010, color, [0.007, ySight - 0.008, zPos], { metalness: 0.70 });
    addBox(parent, 0.004, 0.018, 0.005, 0x1e293b, [0, ySight - 0.010, zPos], { metalness: 0.75 });
  } else {
    addBox(parent, 0.020, 0.008, 0.016, color, [0, ySight - 0.018, zPos], { metalness: 0.65 });
    addBox(parent, 0.004, 0.022, 0.010, color, [-0.009, ySight - 0.006, zPos], { metalness: 0.68 });
    addBox(parent, 0.004, 0.022, 0.010, color, [0.009, ySight - 0.006, zPos], { metalness: 0.68 });
    addBox(parent, 0.004, 0.016, 0.006, 0x1e293b, [0, ySight - 0.009, zPos], { metalness: 0.72 });
  }
  addGlowSight(parent, 0, ySight, zPos, accColor);
}

function addGlowSight(parent, x, y, z, color) {
  addBox(parent, 0.0055, 0.0055, 0.0055, color, [x, y, z], { emissive: color, emissiveIntensity: 1.55, roughness: 0.2 });
}

function addApertureRearSight(parent, yCenter, zPos, color = 0x334155, accColor = 0x2ef2b8) {
  addBox(parent, 0.034, 0.008, 0.020, color, [0, yCenter - 0.015, zPos], { metalness: 0.58 });
  addBox(parent, 0.005, 0.024, 0.016, color, [-0.0185, yCenter - 0.002, zPos], { metalness: 0.65 });
  addBox(parent, 0.005, 0.024, 0.016, color, [0.0185, yCenter - 0.002, zPos], { metalness: 0.65 });
  if (!cachedApertureRingGeom) {
    cachedApertureRingGeom = new THREE.TorusGeometry(0.0125, 0.0028, 6, 14);
  }
  const ringMat = getVoxelMaterial(0x1e293b, { metalness: 0.74, roughness: 0.30 });
  const ringMesh = new THREE.Mesh(cachedApertureRingGeom, ringMat);
  ringMesh.position.set(0, yCenter, zPos);
  parent.add(ringMesh);
  addBox(parent, 0.0032, 0.0032, 0.0032, accColor, [-0.0135, yCenter, zPos + 0.0025], { emissive: accColor, emissiveIntensity: 1.15 });
  addBox(parent, 0.0032, 0.0032, 0.0032, accColor, [0.0135, yCenter, zPos + 0.0025], { emissive: accColor, emissiveIntensity: 1.15 });
}

// ── 3D 右手與關節式左手組裝（BattleBit 風格低多邊形戰術手套、碳纖護指關節與袖口） ──
function buildRightHand(parent, gripX, gripY, gripZ) {
  const g = new THREE.Group();
  g.position.set(gripX, gripY, gripZ);
  addBox(g, 0.068, 0.062, 0.072, 0x3f4959, [0.004, -0.005, 0.012], { roughness: 0.72, metalness: 0.10 });
  addBox(g, 0.072, 0.018, 0.036, 0x1e293b, [0.004, 0.022, -0.006], { roughness: 0.45, metalness: 0.38 });
  addBox(g, 0.062, 0.009, 0.014, 0x64748b, [0.004, 0.029, -0.008], { roughness: 0.40, metalness: 0.48 });
  // 食指延伸至扳機區
  addBox(g, 0.015, 0.016, 0.048, 0x64748b, [0.028, 0.018, -0.036], { roughness: 0.68 });
  // 手腕魔鬼氈護帶與作戰服前臂
  addBox(g, 0.074, 0.066, 0.044, 0x334155, [0.014, -0.020, 0.064], { roughness: 0.80 }, [0.22, -0.14, 0]);
  addBox(g, 0.078, 0.070, 0.014, 0x1e293b, [0.020, -0.030, 0.088], { roughness: 0.65 }, [0.22, -0.14, 0]);
  addBox(g, 0.088, 0.084, 0.22, 0x1e293b, [0.046, -0.075, 0.185], { roughness: 0.88 }, [0.34, -0.22, 0]);
  parent.add(g);
  return g;
}

function buildArticulatedLeftHand(parent) {
  const handGroup = new THREE.Group();
  addBox(handGroup, 0.066, 0.052, 0.072, 0x3f4959, [0, 0, 0], { roughness: 0.72, metalness: 0.10 });
  addBox(handGroup, 0.022, 0.018, 0.048, 0x1e293b, [-0.026, 0.010, -0.004], { roughness: 0.45, metalness: 0.38 });
  addBox(handGroup, 0.020, 0.018, 0.040, 0x64748b, [-0.020, 0.027, -0.010], { roughness: 0.68 });
  addBox(handGroup, 0.068, 0.056, 0.036, 0x334155, [-0.010, -0.012, 0.046], { roughness: 0.80 });
  // 戰術軍錶
  addBox(handGroup, 0.012, 0.022, 0.024, 0x0f172a, [-0.040, 0.002, 0.048], { metalness: 0.65 });
  addBox(handGroup, 0.006, 0.014, 0.016, 0x2ef2b8, [-0.044, 0.002, 0.048], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });

  const shellHolder = new THREE.Group();
  shellHolder.visible = false;
  handGroup.add(shellHolder);

  const quadShellHolder = new THREE.Group();
  quadShellHolder.visible = false;
  handGroup.add(quadShellHolder);

  const armGroup = new THREE.Group();
  const sleeve = createVoxelBox(0.080, 0.076, 1, 0x1e293b, [0, 0, 0], null, { roughness: 0.88, metalness: 0.05 });
  armGroup.add(sleeve);

  parent.add(armGroup);
  parent.add(handGroup);
  return { handGroup, armGroup, sleeve, shellHolder, quadShellHolder };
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

function buildMuzzleFlash3D() {
  const g = new THREE.Group();
  const matOut = getVoxelMaterial(0xfb923c, { emissive: 0xf97316, emissiveIntensity: 2.2, opacity: 0.88, transparent: true });
  const matIn = getVoxelMaterial(0xfef08a, { emissive: 0xfef08a, emissiveIntensity: 2.8, opacity: 0.96, transparent: true });
  g.add(createVoxelBox(0.14, 0.030, 0.030, matOut));
  g.add(createVoxelBox(0.030, 0.14, 0.030, matOut));
  g.add(createVoxelBox(0.030, 0.030, 0.16, matOut, [0, 0, -0.05]));
  g.add(createVoxelBox(0.052, 0.052, 0.052, matIn));
  g.visible = false;
  return g;
}

// ── BattleBit 風格全 47 款實體 3D 配件組裝（共用幾何與材質、零額外貼圖低耗電） ──
function addAttachments3D(gunGroup, magGroup, modelId, rawWeaponId, mods, zTip, topY, opticHost = null) {
  if (!mods || typeof mods !== "object") return zTip;
  if (modelId === "rocket" || modelId === "gl" || THROWABLE_IDS.has(modelId)) return zTip;
  const up = String(rawWeaponId || "").toUpperCase();
  const isPistol = modelId === "pistol";
  const isShotgun = modelId === "shotgun";
  const isLmg = modelId === "lmg";
  const scopeParent = opticHost || gunGroup;
  const scopeBaseY = opticHost ? 0.016 : topY;

  let effTip = zTip;

  // 1) 槍管／護木（5 款：CQB 短管 / 碳纖維輕管 / 凹槽散熱管 / 浮置重管 / 競賽冷鍛長管）
  if (mods.barrel && !isPistol && !SILENCED_INTEGRAL_IDS.has(up)) {
    const bSpec = getAttachment3DSpec(mods.barrel);
    const shape = bSpec?.shape || "hvy";
    const bCol = bSpec?.color ?? 0x334155;
    const bAcc = bSpec?.accent ?? 0x64748b;
    const lenDelta = Number(bSpec?.lenDelta || 0);
    const barrelLen = Math.max(0.06, 0.09 + lenDelta);
    const midZ = zTip - barrelLen * 0.42;

    if (shape === "cqb") {
      addBox(gunGroup, 0.038, 0.040, 0.078, bCol, [0, 0.019, zTip + 0.03], { metalness: 0.56, roughness: 0.44 });
      addBarrelTube(gunGroup, zTip - 0.022, zTip + 0.014, 0.019, 0.011, bAcc, { metalness: 0.76, roughness: 0.28 });
      effTip = zTip + 0.025;
    } else if (shape === "carbon") {
      addCylinder(gunGroup, 0.018, 0.018, 0.11, 10, bCol, [0, 0.019, zTip - 0.015], { metalness: 0.35, roughness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.020, 0.020, 0.012, 10, bAcc, [0, 0.019, zTip - 0.065], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.03;
    } else if (shape === "fluted") {
      addCylinder(gunGroup, 0.015, 0.015, barrelLen + 0.04, 10, bCol, [0, 0.019, midZ], { metalness: 0.76, roughness: 0.26 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 3; i++) {
        addCylinder(gunGroup, 0.019, 0.019, 0.011, 10, bAcc, [0, 0.019, zTip - 0.02 - i * 0.028], { metalness: 0.82 }, [Math.PI / 2, 0, 0]);
      }
      effTip = zTip - 0.055;
    } else if (shape === "match") {
      addCylinder(gunGroup, 0.016, 0.016, barrelLen + 0.05, 10, bCol, [0, 0.019, zTip - 0.065], { metalness: 0.88, roughness: 0.18 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.021, 0.021, 0.016, 10, 0x1e293b, [0, 0.019, zTip - 0.02], { metalness: 0.62 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.018, 0.018, 0.010, 10, bAcc, [0, 0.019, zTip - 0.125], { emissive: bAcc, emissiveIntensity: 0.45 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.10;
    } else {
      addBarrelTube(gunGroup, zTip - 0.095, zTip + 0.010, 0.019, 0.014, bCol, { metalness: 0.68, roughness: 0.34 });
      addCylinder(gunGroup, 0.018, 0.018, 0.018, 8, bAcc, [0, 0.019, zTip - 0.015], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.075;
    }
  }

  // 2) 槍口（8 款：防火帽 / 雙室制退器 / 補償器 / 短消音 / 鋸齒破門器 / 特勤消音 / 長狙擊消音 / 鈦合金重制退器）
  if (mods.muzzle && !SILENCED_INTEGRAL_IDS.has(up)) {
    const mSpec = getAttachment3DSpec(mods.muzzle);
    const mStr = String(mods.muzzle).toLowerCase();
    const shape = mSpec?.shape || ((mStr.includes("sup") || mStr.includes("sil")) ? "sup" : "comp");
    const mCol = mSpec?.color ?? 0x1e293b;
    const mAcc = mSpec?.accent ?? 0x64748b;

    if (shape === "sup_cqb" || shape === "sup" || shape === "sup_hvy") {
      const sLen = isPistol
        ? (shape === "sup_cqb" ? 0.095 : 0.125)
        : (shape === "sup_cqb" ? 0.115 : (shape === "sup_hvy" ? 0.210 : 0.165));
      const sRad = shape === "sup_hvy" ? 0.021 : 0.018;
      addCylinder(gunGroup, sRad, sRad, sLen, 10, mCol, [0, 0.020, effTip - sLen * 0.5], { metalness: 0.56, roughness: 0.40 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, sRad * 0.55, sRad * 0.55, 0.004, 8, 0x05070d, [0, 0.020, effTip - sLen - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, sRad + 0.003, sRad + 0.003, 0.018, 10, mAcc, [0, 0.020, effTip - 0.014], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      if (shape === "sup_hvy") {
        addCylinder(gunGroup, sRad + 0.0025, sRad + 0.0025, 0.020, 10, mAcc, [0, 0.020, effTip - sLen * 0.45], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, sRad + 0.0025, sRad + 0.0025, 0.020, 10, mAcc, [0, 0.020, effTip - sLen * 0.78], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
      }
      effTip -= sLen;
    } else if (shape === "fh") {
      addCylinder(gunGroup, 0.014, 0.014, 0.048, 8, mCol, [0, 0.019, effTip - 0.024], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.028, 0.005, 0.022, mAcc, [0, 0.019, effTip - 0.042], { metalness: 0.76 });
      effTip -= 0.048;
    } else if (shape === "tac_brake") {
      addBox(gunGroup, 0.032, 0.028, 0.062, mCol, [0, 0.019, effTip - 0.030], { metalness: 0.68, roughness: 0.32 });
      addBox(gunGroup, 0.036, 0.010, 0.012, 0x090d16, [0, 0.019, effTip - 0.018]);
      addBox(gunGroup, 0.036, 0.010, 0.012, 0x090d16, [0, 0.019, effTip - 0.040]);
      addBox(gunGroup, 0.014, 0.006, 0.022, mAcc, [0, 0.034, effTip - 0.030], { metalness: 0.76 });
      effTip -= 0.062;
    } else if (shape === "breach") {
      addCylinder(gunGroup, 0.022, 0.018, 0.066, 8, mCol, [0, 0.019, effTip - 0.032], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.008, 0.016, mAcc, [0, 0.019, effTip - 0.062], { metalness: 0.80 });
      addBox(gunGroup, 0.008, 0.044, 0.016, mAcc, [0, 0.019, effTip - 0.062], { metalness: 0.80 });
      effTip -= 0.068;
    } else if (shape === "ap_brake") {
      addBox(gunGroup, 0.064, 0.038, 0.074, mCol, [0, 0.019, effTip - 0.036], { metalness: 0.78, roughness: 0.25 });
      addBox(gunGroup, 0.068, 0.016, 0.016, 0x090d16, [0, 0.019, effTip - 0.022]);
      addBox(gunGroup, 0.068, 0.016, 0.016, 0x090d16, [0, 0.019, effTip - 0.048]);
      addBox(gunGroup, 0.036, 0.006, 0.068, mAcc, [0, 0.040, effTip - 0.036], { metalness: 0.80 });
      effTip -= 0.074;
    } else {
      addMuzzleBrake(gunGroup, effTip, 0.019, 0.018, "brake");
      effTip -= 0.044;
    }
  }

  // 3) 瞄準鏡（10 款：紅點 / 開放反射 / 微型手槍點 / 全息 / 2x / 3x / 4x ACOG / 側傾雙鏡 / 6x LPVO / 8x 狙擊鏡）
  if (mods.optic) {
    const oSpec = getAttachment3DSpec(mods.optic);
    const oStr = String(mods.optic).toLowerCase();
    const shape = oSpec?.shape || (
      (oStr.includes("8") || oStr.includes("sniper")) ? "sniper8x"
        : (oStr.includes("6") ? "lpvo" : (oStr.includes("4") || oStr.includes("acog") ? "acog" : (oStr.includes("2") ? "prism" : "rds")))
    );
    const oCol = oSpec?.color ?? 0x1e293b;
    const oAcc = oSpec?.accent ?? 0xef4444;
    const zShift = opticHost ? 0.13 : 0;

    if ((shape === "sniper8x" || shape === "lpvo") && !isPistol && !isShotgun && !isLmg) {
      const len = shape === "sniper8x" ? 0.24 : 0.19;
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.02 + zShift], { metalness: 0.62 });
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.14 + zShift], { metalness: 0.62 });
      addCylinder(scopeParent, 0.020, 0.020, len, 10, oCol, [0, scopeBaseY + 0.042, -0.09 + zShift], { metalness: 0.58, roughness: 0.34 }, [Math.PI / 2, 0, 0]);
      addCylinder(scopeParent, 0.011, 0.011, 0.018, 8, 0x475569, [0, scopeBaseY + 0.064, -0.08 + zShift], { metalness: 0.72 });
      addCylinder(scopeParent, 0.010, 0.010, 0.016, 8, 0x475569, [0.024, scopeBaseY + 0.042, -0.08 + zShift], { metalness: 0.72 }, [0, 0, Math.PI / 2]);
      if (shape === "sniper8x") {
        addCylinder(scopeParent, 0.029, 0.021, 0.078, 10, 0x334155, [0, scopeBaseY + 0.042, -0.22 + zShift], { metalness: 0.62 }, [Math.PI / 2, 0, 0]);
      } else {
        addBox(scopeParent, 0.006, 0.024, 0.008, oAcc, [-0.018, scopeBaseY + 0.056, -0.02 + zShift], { metalness: 0.72 }, [0, 0, 0.45]);
      }
      addBox(scopeParent, 0.028, 0.028, 0.008, oAcc, [0, scopeBaseY + 0.042, (len * 0.5 - 0.09) + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    } else if ((shape === "acog" || shape === "canted" || shape === "prism" || shape === "prism3x") && !isPistol && !isShotgun) {
      const len = shape === "prism" ? 0.11 : (shape === "prism3x" ? 0.13 : 0.15);
      addBox(scopeParent, 0.026, 0.016, 0.085, 0x1e293b, [0, scopeBaseY + 0.014, -0.07 + zShift], { metalness: 0.62 });
      addCylinder(scopeParent, shape === "acog" || shape === "canted" ? 0.025 : 0.021, 0.020, len, 10, oCol, [0, scopeBaseY + 0.040, -0.08 + zShift], { metalness: 0.56, roughness: 0.34 }, [Math.PI / 2, 0, 0]);
      if (shape === "acog" || shape === "canted") {
        addBox(scopeParent, 0.007, 0.006, 0.055, oAcc, [0, scopeBaseY + 0.064, -0.09 + zShift], { emissive: oAcc, emissiveIntensity: 1.2 });
      }
      addBox(scopeParent, 0.026, 0.026, 0.008, 0x38bdf8, [0, scopeBaseY + 0.040, (len * 0.5 - 0.08) + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.15 });
      if (shape === "canted") {
        const cGroup = new THREE.Group();
        cGroup.position.set(0.032, scopeBaseY + 0.028, -0.06 + zShift);
        cGroup.rotation.z = -Math.PI / 4;
        addBox(cGroup, 0.026, 0.008, 0.036, 0x1e293b, [0, 0, 0], { metalness: 0.65 });
        addBox(cGroup, 0.004, 0.020, 0.028, 0x334155, [-0.011, 0.012, 0], { metalness: 0.60 });
        addBox(cGroup, 0.004, 0.020, 0.028, 0x334155, [0.011, 0.012, 0], { metalness: 0.60 });
        addGlowSight(cGroup, 0, 0.012, 0, 0x22c55e);
        scopeParent.add(cGroup);
      }
    } else if (shape === "mini") {
      const zOpt = (isPistol ? -0.01 : -0.05) + zShift;
      addBox(scopeParent, 0.026, 0.008, 0.036, oCol, [0, scopeBaseY + 0.006, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.004, 0.018, 0.024, 0x334155, [-0.011, scopeBaseY + 0.018, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.004, 0.018, 0.024, 0x334155, [0.011, scopeBaseY + 0.018, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.026, 0.004, 0.024, 0x475569, [0, scopeBaseY + 0.028, zOpt], { metalness: 0.60 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.018, zOpt, oAcc);
    } else if (shape === "reflex") {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.032, 0.011, 0.058, oCol, [0, scopeBaseY + 0.009, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.005, 0.032, 0.010, 0x334155, [-0.015, scopeBaseY + 0.028, zOpt - 0.014], { metalness: 0.65 });
      addBox(scopeParent, 0.005, 0.032, 0.010, 0x334155, [0.015, scopeBaseY + 0.028, zOpt - 0.014], { metalness: 0.65 });
      addBox(scopeParent, 0.034, 0.005, 0.010, 0x475569, [0, scopeBaseY + 0.044, zOpt - 0.014], { metalness: 0.65 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.028, zOpt - 0.014, oAcc);
    } else if (shape === "holo") {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.038, 0.016, 0.082, oCol, [0, scopeBaseY + 0.012, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.040, 0.018, 0.032, 0x334155, [0, scopeBaseY + 0.024, zOpt - 0.026], { metalness: 0.50 });
      addBox(scopeParent, 0.007, 0.034, 0.046, 0x334155, [-0.018, scopeBaseY + 0.036, zOpt + 0.008], { metalness: 0.60 });
      addBox(scopeParent, 0.007, 0.034, 0.046, 0x334155, [0.018, scopeBaseY + 0.036, zOpt + 0.008], { metalness: 0.60 });
      addBox(scopeParent, 0.044, 0.008, 0.046, 0x475569, [0, scopeBaseY + 0.052, zOpt + 0.008], { metalness: 0.60 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.034, zOpt + 0.008, oAcc);
    } else {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.028, 0.014, 0.046, 0x1e293b, [0, scopeBaseY + 0.010, zOpt], { metalness: 0.60 });
      addCylinder(scopeParent, 0.018, 0.018, 0.072, 10, oCol, [0, scopeBaseY + 0.032, zOpt], { metalness: 0.58, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
      addGlowSight(scopeParent, 0, scopeBaseY + 0.032, zOpt, oAcc);
    }
  }

  // 4) 握把／腳架（7 款：直角 / 短握把 / 垂直 / SE-5 / BCM / 快拆腳架 / 重型狙擊腳架）
  if (mods.grip && !isPistol && up !== "S10") {
    const gSpec = getAttachment3DSpec(mods.grip);
    const shape = gSpec?.shape || "vert";
    const gCol = gSpec?.color ?? 0x1e293b;
    const gAcc = gSpec?.accent ?? 0x334155;

    if (shape === "angled") {
      addBox(gunGroup, 0.028, 0.024, 0.115, gCol, [0, -0.036, -0.25], { roughness: 0.78 });
      addBox(gunGroup, 0.026, 0.034, 0.056, gAcc, [0, -0.048, -0.27], { roughness: 0.76 }, [0.52, 0, 0]);
    } else if (shape === "stubby") {
      addCylinder(gunGroup, 0.014, 0.016, 0.048, 8, gCol, [0, -0.050, -0.25], { roughness: 0.82 });
      addCylinder(gunGroup, 0.016, 0.016, 0.010, 8, gAcc, [0, -0.072, -0.25], { metalness: 0.50 });
    } else if (shape === "se5") {
      addBox(gunGroup, 0.026, 0.060, 0.038, gCol, [0, -0.056, -0.25], { roughness: 0.75 }, [0.36, 0, 0]);
      addBox(gunGroup, 0.028, 0.016, 0.052, gAcc, [0, -0.032, -0.26], { roughness: 0.72 });
    } else if (shape === "bcm") {
      addBox(gunGroup, 0.024, 0.066, 0.028, gCol, [0, -0.058, -0.25], { roughness: 0.80 }, [-0.18, 0, 0]);
      addBox(gunGroup, 0.028, 0.010, 0.030, gAcc, [0, -0.088, -0.244], { roughness: 0.65 });
    } else if (shape === "bipod" || shape === "hvy_bipod") {
      const legLen = shape === "hvy_bipod" ? 0.145 : 0.120;
      const spreadX = shape === "hvy_bipod" ? 0.036 : 0.028;
      addBox(gunGroup, 0.044, 0.020, 0.038, gCol, [0, -0.032, -0.32], { metalness: 0.60 });
      addCylinder(gunGroup, 0.008, 0.007, legLen, 8, gCol, [-spreadX, -0.038, -0.255], { metalness: 0.65 }, [Math.PI / 2 + 0.08, 0, 0.08]);
      addCylinder(gunGroup, 0.008, 0.007, legLen, 8, gCol, [spreadX, -0.038, -0.255], { metalness: 0.65 }, [Math.PI / 2 + 0.08, 0, -0.08]);
      addBox(gunGroup, 0.016, 0.014, 0.016, gAcc, [-spreadX, -0.044, -0.255 + legLen * 0.5], { metalness: 0.50 });
      addBox(gunGroup, 0.016, 0.014, 0.016, gAcc, [spreadX, -0.044, -0.255 + legLen * 0.5], { metalness: 0.50 });
    } else {
      addBox(gunGroup, 0.026, 0.072, 0.028, gCol, [0, -0.062, -0.25], { roughness: 0.80 });
      addBox(gunGroup, 0.032, 0.012, 0.032, gAcc, [0, -0.096, -0.25], { roughness: 0.70 });
    }
  }

  // 5) 槍托（6 款：摺疊 / 鏤空 / 伸縮戰術 / 人體工學 / 可調貼腮 / PRS 狙擊托）
  if (mods.stock && !isPistol) {
    const sSpec = getAttachment3DSpec(mods.stock);
    const shape = sSpec?.shape || "tac";
    const sCol = sSpec?.color ?? 0x334155;
    const sAcc = sSpec?.accent ?? 0x475569;

    if (shape === "fold") {
      addBox(gunGroup, 0.014, 0.014, 0.145, sCol, [0, 0.022, 0.22], { metalness: 0.65 });
      addBox(gunGroup, 0.014, 0.014, 0.145, sCol, [0, -0.024, 0.22], { metalness: 0.65 });
      addBox(gunGroup, 0.034, 0.084, 0.020, 0x0f172a, [0, -0.002, 0.295], { roughness: 0.90 });
    } else if (shape === "skel") {
      addBox(gunGroup, 0.022, 0.016, 0.15, sCol, [0, 0.026, 0.22], { metalness: 0.68 });
      addBox(gunGroup, 0.018, 0.016, 0.16, sAcc, [0, -0.014, 0.22], { metalness: 0.68 }, [0.34, 0, 0]);
      addBox(gunGroup, 0.038, 0.092, 0.022, 0x0f172a, [0, -0.006, 0.295], { roughness: 0.90 });
    } else if (shape === "cheek") {
      addBox(gunGroup, 0.046, 0.086, 0.15, sCol, [0, -0.004, 0.22], { roughness: 0.72 });
      addBox(gunGroup, 0.048, 0.024, 0.095, sAcc, [0, 0.044, 0.21], { roughness: 0.68 });
      addBox(gunGroup, 0.048, 0.098, 0.022, 0x0f172a, [0, -0.006, 0.298], { roughness: 0.90 });
    } else if (shape === "prs") {
      addBox(gunGroup, 0.046, 0.096, 0.165, sCol, [0, -0.006, 0.225], { roughness: 0.66 });
      addBox(gunGroup, 0.048, 0.026, 0.092, 0x334155, [0, 0.048, 0.215], { roughness: 0.60 });
      addCylinder(gunGroup, 0.012, 0.012, 0.052, 8, sAcc, [0, -0.068, 0.26], { metalness: 0.72 });
      addBox(gunGroup, 0.050, 0.106, 0.026, 0x0f172a, [0, -0.006, 0.31], { roughness: 0.92 });
    } else if (shape === "ergo") {
      addBox(gunGroup, 0.044, 0.084, 0.145, sCol, [0, -0.004, 0.22], { roughness: 0.72 });
      addBox(gunGroup, 0.046, 0.014, 0.11, sAcc, [0, 0.036, 0.215], { metalness: 0.45 });
      addBox(gunGroup, 0.048, 0.096, 0.024, 0x0f172a, [0, -0.006, 0.295], { roughness: 0.90 });
    } else {
      addBox(gunGroup, 0.044, 0.088, 0.14, sCol, [0, -0.005, 0.22], { roughness: 0.70 });
      addBox(gunGroup, 0.048, 0.098, 0.022, 0x0f172a, [0, -0.008, 0.295], { roughness: 0.90 });
    }
  }

  // 6) 側軌雷射／戰術燈／測距儀（5 款）
  if (mods.laser) {
    const lSpec = getAttachment3DSpec(mods.laser);
    const shape = lSpec?.shape || "red";
    const lCol = lSpec?.color ?? 0x1e293b;
    const beamCol = lSpec?.beam ?? 0x22c55e;
    const zLas = isPistol ? -0.14 : -0.28;
    const yLas = isPistol ? -0.018 : 0.014;
    const xLas = isPistol ? 0.026 : 0.040;

    if (shape === "light") {
      addCylinder(gunGroup, 0.015, 0.014, 0.092, 10, lCol, [xLas, yLas, zLas], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.016, 0.016, 0.010, 10, beamCol, [xLas, yLas, zLas - 0.048], { emissive: beamCol, emissiveIntensity: 1.6 }, [Math.PI / 2, 0, 0]);
    } else if (shape === "range") {
      addBox(gunGroup, 0.030, 0.032, 0.082, lCol, [xLas + 0.004, yLas + 0.004, zLas], { metalness: 0.55 });
      addBox(gunGroup, 0.022, 0.018, 0.006, 0x38bdf8, [xLas + 0.004, yLas + 0.004, zLas + 0.042], { emissive: 0x0284c7, emissiveIntensity: 1.4 });
      addGlowSight(gunGroup, xLas + 0.004, yLas + 0.004, zLas - 0.042, beamCol);
    } else if (shape === "peq") {
      addBox(gunGroup, 0.032, 0.024, 0.084, lCol, [xLas + 0.003, yLas + 0.002, zLas], { roughness: 0.65 });
      addGlowSight(gunGroup, xLas - 0.003, yLas + 0.004, zLas - 0.044, beamCol);
      addGlowSight(gunGroup, xLas + 0.010, yLas + 0.004, zLas - 0.044, 0xef4444);
    } else {
      addBox(gunGroup, 0.024, 0.024, 0.078, lCol, [xLas, yLas, zLas], { metalness: 0.55 });
      addGlowSight(gunGroup, xLas, yLas, zLas - 0.040, beamCol);
    }
    if (shape !== "light") {
      addBox(gunGroup, 0.0025, 0.0025, 0.26, beamCol, [xLas, yLas, zLas - 0.175], {
        emissive: beamCol, emissiveIntensity: 1.8, opacity: 0.42, transparent: true,
      });
    }
  }

  // 7) 彈匣（6 款：快拔 / 雙聯並排 / 擴容 / 穿甲擴容 / 四排盒匣 / 彈鼓）
  if (mods.mag && magGroup && !isShotgun && !isLmg && up !== "S06" && up !== "S10") {
    const mSpec = getAttachment3DSpec(mods.mag);
    const mStr = String(mods.mag).toLowerCase();
    const shape = mSpec?.shape || (mStr.includes("drum") ? "drum" : "ext");
    const mCol = mSpec?.color ?? 0x1e293b;
    const mAcc = mSpec?.accent ?? 0x38bdf8;

    if (!isPistol && shape === "drum") {
      addCylinder(magGroup, 0.056, 0.056, 0.062, 12, mCol, [0, -0.036, 0], { metalness: 0.45, roughness: 0.55 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.022, 0.022, 0.068, 8, mAcc, [0, -0.036, 0], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
    } else if (!isPistol && shape === "dual") {
      addBox(magGroup, 0.030, 0.132, 0.060, mCol, [0.038, -0.012, 0], { roughness: 0.60, metalness: 0.35 }, [-0.12, 0, 0]);
      addBox(magGroup, 0.072, 0.022, 0.068, mAcc, [0.019, -0.014, -0.002], { roughness: 0.55 });
    } else if (!isPistol && shape === "casket") {
      addBox(magGroup, 0.054, 0.148, 0.068, mCol, [0, -0.022, 0], { metalness: 0.48, roughness: 0.45 }, [-0.08, 0, 0]);
      addBox(magGroup, 0.058, 0.016, 0.072, mAcc, [0, -0.092, -0.008], { metalness: 0.60 });
    } else if (shape === "quick") {
      addBox(magGroup, 0.036, 0.022, 0.052, mAcc, [0, -0.092, -0.012], { roughness: 0.70 });
      addBox(magGroup, 0.022, 0.012, 0.030, 0x090d16, [0, -0.094, -0.012]);
    } else if (shape === "ap_ext") {
      addBox(magGroup, 0.032, 0.062, 0.054, mCol, [0, -0.096, -0.014], { metalness: 0.50 });
      addBox(magGroup, 0.036, 0.014, 0.058, mAcc, [0, -0.124, -0.016], { emissive: mAcc, emissiveIntensity: 0.35 });
    } else {
      addBox(magGroup, 0.030, 0.052, 0.050, mCol, [0, -0.090, -0.010], { metalness: 0.45 });
    }
  }

  return effTip;
}

// ── 輕機槍彈鏈弧線插值 ──
function positionBeltLink(link, t, vib = 0) {
  const u = clamp01(t);
  let x, y, rz;
  if (u < 0.52) {
    const k = u / 0.52;
    const ease = k * k * (3 - 2 * k);
    x = lerp(-0.062, -0.044, ease) + vib * 0.002;
    y = lerp(-0.042, 0.056, k);
    rz = lerp(-1.38, -0.18, ease);
  } else {
    const k = (u - 0.52) / 0.48;
    x = lerp(-0.044, 0.032, k);
    y = 0.058 + Math.sin(k * Math.PI) * 0.004 + vib * 0.0015;
    rz = lerp(-0.18, 0.0, k);
  }
  link.position.set(x, y, -0.115);
  link.rotation.set(0, 0, rz);
}

// ── 建立單一把 BattleBit 寫實像素風 3D 武器與關節手部 Rig（涵蓋 9 大類 110 支槍械） ──
function createWeaponRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const root = new THREE.Group();
  const gunGroup = new THREE.Group();
  root.add(gunGroup);

  const spec = getWeaponSpec(rawWeaponId, modelId);
  const bMain = spec.b;
  const bDark = spec.d;
  const fMain = spec.f;
  const fDark = spec.d;
  const mCol = spec.m;
  const acc = spec.a;
  const dL = spec.L || 0;
  const st = spec.style || "";
  const up = String(rawWeaponId || "").toUpperCase();
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  const recoilProfile = getWeaponRecoilProfile(modelId, rawWeaponId, equippedMods);

  const magGroup = new THREE.Group();
  const pumpGroup = new THREE.Group();
  const boltGroup = new THREE.Group();
  let topCoverPivot = null;
  let beltGroup = null;
  let beltLinks = null;
  let glCylinderPivot = null;
  let glCylinderGroup = null;
  let glBarrelPivot = null;
  let warheadMesh = null;

  const muzzleAnchor = new THREE.Object3D();
  const ejectAnchor = new THREE.Object3D();
  const flashMesh = buildMuzzleFlash3D();

  let topY = 0.056;
  let ironSightY = 0.078;
  let zTip = -0.46;
  let hasMag = true;
  let topMag = false;
  let restHand = new THREE.Vector3(-0.024, -0.042, -0.25);
  let magAnchor = new THREE.Vector3(0, -0.08, -0.14);
  let boltAnchor = new THREE.Vector3(-0.032, 0.032, -0.06);
  let gripPos = [0, -0.072, 0.03];
  const isFrontLoadRocket = modelId === "rocket" && FRONT_LOAD_ROCKET_IDS.has(up);

  // =========================================================================
  // [1] 投擲物（破片手榴彈 / 煙霧彈 / 閃光震撼彈）
  // =========================================================================
  if (THROWABLE_IDS.has(modelId)) {
    hasMag = false;
    zTip = -0.18;
    gripPos = [0, -0.06, 0.04];
    if (modelId === "frag") {
      // M67 寫實低面數八角圓球彈體＋分段破片環＋引信握柄＋拉環
      addCylinder(gunGroup, 0.044, 0.044, 0.054, 8, 0x4d7c0f, [0, 0.022, -0.06], { roughness: 0.66 });
      addCylinder(gunGroup, 0.032, 0.044, 0.024, 8, 0x3f6212, [0, 0.061, -0.06], { roughness: 0.66 });
      addCylinder(gunGroup, 0.044, 0.030, 0.024, 8, 0x3f6212, [0, -0.017, -0.06], { roughness: 0.66 });
      addCylinder(gunGroup, 0.046, 0.046, 0.012, 8, 0xfacc15, [0, 0.040, -0.06], { roughness: 0.42 });
      addCylinder(gunGroup, 0.018, 0.020, 0.032, 8, 0x64748b, [0, 0.086, -0.06], { metalness: 0.72 });
      addBox(gunGroup, 0.030, 0.016, 0.026, 0x475569, [0.012, 0.098, -0.06], { metalness: 0.72 });
      addBox(gunGroup, 0.012, 0.088, 0.018, 0x94a3b8, [0.048, 0.052, -0.06], { metalness: 0.78 }, [0, 0, -0.14]);
      addCylinder(gunGroup, 0.015, 0.015, 0.005, 8, 0xe2e8f0, [-0.030, 0.094, -0.06], { metalness: 0.88 }, [Math.PI / 2, 0, 0]);
    } else if (modelId === "smoke") {
      addCylinder(gunGroup, 0.034, 0.034, 0.145, 10, 0x64748b, [0, 0.02, -0.06], { metalness: 0.45 });
      addCylinder(gunGroup, 0.036, 0.036, 0.010, 10, 0x334155, [0, 0.090, -0.06], { metalness: 0.65 });
      addCylinder(gunGroup, 0.036, 0.036, 0.010, 10, 0x334155, [0, -0.050, -0.06], { metalness: 0.65 });
      addCylinder(gunGroup, 0.0355, 0.0355, 0.026, 10, 0xf8fafc, [0, 0.036, -0.06], { roughness: 0.50 });
      addCylinder(gunGroup, 0.0355, 0.0355, 0.014, 10, 0x38bdf8, [0, 0.062, -0.06], { emissive: 0x0284c7, emissiveIntensity: 0.40 });
      addCylinder(gunGroup, 0.016, 0.018, 0.026, 8, 0x94a3b8, [0, 0.106, -0.06], { metalness: 0.75 });
      addBox(gunGroup, 0.010, 0.088, 0.016, 0x94a3b8, [0.042, 0.062, -0.06], { metalness: 0.76 }, [0, 0, -0.06]);
    } else {
      // M84 閃光彈：六角外殼＋兩圈深色洩壓孔
      addCylinder(gunGroup, 0.030, 0.030, 0.135, 6, 0xcbd5e1, [0, 0.02, -0.06], { metalness: 0.62, roughness: 0.35 });
      addCylinder(gunGroup, 0.033, 0.033, 0.012, 6, 0x334155, [0, 0.086, -0.06], { metalness: 0.72 });
      addCylinder(gunGroup, 0.033, 0.033, 0.012, 6, 0x334155, [0, -0.046, -0.06], { metalness: 0.72 });
      addCylinder(gunGroup, 0.0315, 0.0315, 0.018, 6, 0xfde047, [0, 0.056, -0.06], { emissive: 0xca8a04, emissiveIntensity: 0.45 });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        addBox(gunGroup, 0.008, 0.012, 0.008, 0x090d16, [Math.cos(ang) * 0.029, 0.016, -0.06 + Math.sin(ang) * 0.029]);
      }
      addCylinder(gunGroup, 0.015, 0.017, 0.024, 8, 0x475569, [0, 0.102, -0.06], { metalness: 0.74 });
      addBox(gunGroup, 0.010, 0.086, 0.016, 0x94a3b8, [0.038, 0.060, -0.06], { metalness: 0.76 });
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    muzzleAnchor.position.set(0, 0.03, zTip);
    ejectAnchor.position.set(0.05, 0.04, -0.04);

  // =========================================================================
  // [2] 手槍 Pistol（P01~P18：半自動／全自動滑套倒角防滑紋＋重型左輪浮雕彈巢）
  // =========================================================================
  } else if (modelId === "pistol") {
    const isRevolver = st === "revolver_hvy" || st === "revolver_rib";
    const isDeagle = st === "deagle";
    const isAuto = st === "g18c" || st === "m93r";
    const hasHammer = st === "1911" || st === "m9" || st === "cz75" || st === "usp" || st === "fnx45" || st === "m93r" || st === "staccato";
    topY = isDeagle ? 0.058 : (st === "alien" ? 0.042 : 0.048);
    ironSightY = isRevolver ? 0.056 : (topY + 0.008);
    zTip = -0.24 - dL;
    gripPos = [0, -0.064, 0.02];
    restHand.set(st === "m93r" ? -0.018 : -0.020, -0.072, st === "m93r" ? -0.11 : 0.016);
    magAnchor.set(0, -0.065, 0.02);
    boltAnchor.set(-0.024, 0.036, -0.05);
    hasMag = !isRevolver;

    // 雕塑握把＋掌心防滑片＋海狸尾護手＋扳機護圈
    addErgoGrip(gunGroup, 0, -0.054, 0.02, fMain, bDark, 0.20, 0.102);
    addBox(gunGroup, 0.024, 0.012, 0.026, bDark, [0, 0.006, 0.040], { metalness: 0.55 });
    addTriggerGuard(gunGroup, -0.042, -0.008);

    // 下槍身防塵蓋＋下方戰術附件短軌（3 齒）
    const frameLen = Math.abs(zTip) + 0.025;
    addBox(gunGroup, 0.034, 0.022, frameLen, bDark, [0, 0.004, zTip * 0.5 + 0.014], { metalness: 0.54, roughness: 0.42 });
    if (!isRevolver) {
      for (let rz = zTip + 0.022; rz <= -0.095; rz += 0.020) {
        addBox(gunGroup, 0.026, 0.005, 0.010, 0x090d16, [0, -0.008, rz]);
      }
      // 滑套釋放鈕＋分解撥片
      addBox(gunGroup, 0.006, 0.009, 0.026, 0x64748b, [-0.019, 0.009, -0.028], { metalness: 0.78 });
      addBox(gunGroup, 0.005, 0.007, 0.014, 0x64748b, [-0.019, 0.004, -0.088], { metalness: 0.78 });
    }

    if (isRevolver) {
      const rCyl = st === "revolver_hvy" ? 0.034 : 0.027;
      // 轉輪彈巢＋6 道凹槽刻紋＋前退殼桿
      addCylinder(gunGroup, rCyl, rCyl, 0.072, 12, bMain, [0, 0.026, -0.074], { metalness: 0.80, roughness: 0.22 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        addBox(gunGroup, 0.006, 0.006, 0.056, 0x1e293b, [Math.cos(ang) * (rCyl - 0.002), 0.026 + Math.sin(ang) * (rCyl - 0.002), -0.074], { metalness: 0.5 });
      }
      // 槍框上橋＋外露擊錘
      addBox(gunGroup, 0.024, 0.012, 0.115, bMain, [0, 0.052, -0.068], { metalness: 0.76 });
      addBox(gunGroup, 0.012, 0.022, 0.014, 0x475569, [0, 0.044, 0.002], { metalness: 0.82 }, [-0.45, 0, 0]);
      // 圓柱槍管＋重型配重下托＋頂部通氣瞄準肋條
      addBarrelTube(gunGroup, zTip, -0.105, 0.032, st === "revolver_hvy" ? 0.015 : 0.012, bMain, { metalness: 0.80, roughness: 0.22 });
      addBox(gunGroup, st === "revolver_hvy" ? 0.024 : 0.018, 0.018, Math.abs(zTip) - 0.115, bDark, [0, 0.015, (zTip - 0.115) * 0.5], { metalness: 0.72 });
      addBox(gunGroup, 0.016, 0.012, Math.abs(zTip) - 0.11, bMain, [0, 0.046, (zTip - 0.11) * 0.5], { metalness: 0.78 });
      if (st === "revolver_rib") addHandguardVents(gunGroup, zTip + 0.025, -0.125, 0.046, 0.009);
      if (st === "revolver_hvy") addMuzzleBrake(gunGroup, zTip, 0.032, 0.017, "brake");
      // 照門與前準星
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [-0.010, 0.055, -0.016], { metalness: 0.68 });
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [0.010, 0.055, -0.016], { metalness: 0.68 });
      addGlowSight(gunGroup, 0, ironSightY, zTip + 0.018, acc);
      ejectAnchor.position.set(rCyl + 0.006, 0.028, -0.075);
    } else {
      const slideLen = Math.abs(zTip) + 0.035;
      const slideW = isDeagle ? 0.046 : (st === "usp" || st === "fiveseven" ? 0.040 : 0.035);
      const slideH = isDeagle ? 0.038 : (st === "alien" ? 0.025 : 0.031);
      const slideY = st === "alien" ? 0.024 : 0.030;
      const slideZ = zTip * 0.5 + 0.016;

      // 雙層倒角滑套（BattleBit 招牌八角立體稜線）
      addBox(boltGroup, slideW, slideH * 0.76, slideLen, bMain, [0, slideY - 0.002, slideZ], { metalness: 0.70, roughness: 0.28 });
      addBox(boltGroup, slideW * 0.76, slideH * 0.34, slideLen - 0.004, bMain, [0, slideY + slideH * 0.36, slideZ], { metalness: 0.72, roughness: 0.26 });

      // 前後滑套拉柄防滑鋸齒紋
      addSlideSerrations(boltGroup, slideW, slideY, -0.024, 0.014, 5);
      if (st === "staccato" || st === "glock" || st === "fnx45" || st === "alien") {
        addSlideSerrations(boltGroup, slideW, slideY, zTip + 0.022, zTip + 0.054, 4);
      }

      // 內凹拋殼口與銀色膛室頂蓋（M9 為經典大面積開放式頂部）
      const portLen = (st === "m9" || st === "m93r") ? 0.078 : 0.044;
      addBox(boltGroup, 0.010, 0.019, portLen, 0x090d16, [slideW * 0.44, slideY + 0.004, -0.068]);
      addBox(boltGroup, 0.020, 0.018, portLen * 0.88, 0xcbd5e1, [0.004, slideY + 0.002, -0.070], { metalness: 0.88, roughness: 0.18 });

      // 沙漠之鷹三角形厚重槍口護罩
      if (isDeagle) {
        addBox(gunGroup, 0.038, 0.040, 0.105, bMain, [0, 0.030, zTip + 0.054], { metalness: 0.78, roughness: 0.22 });
        addRail(gunGroup, zTip + 0.012, -0.105, 0.050, 0.020);
      }
      // 外露擊錘
      if (hasHammer) {
        addBox(gunGroup, 0.010, 0.018, 0.014, 0x475569, [0, 0.032, 0.036], { metalness: 0.82 }, [-0.42, 0, 0]);
      }
      if (st === "staccato" || st === "fnx45") addMuzzleBrake(gunGroup, zTip, 0.028, 0.014, "brake");

      // 三點夜光機械準星（對齊 ironSightY）
      addBox(boltGroup, 0.006, 0.011, 0.010, 0x1e293b, [-0.011, topY + 0.005, 0.028], { metalness: 0.68 });
      addBox(boltGroup, 0.006, 0.011, 0.010, 0x1e293b, [0.011, topY + 0.005, 0.028], { metalness: 0.68 });
      addGlowSight(boltGroup, -0.011, ironSightY, 0.031, acc);
      addGlowSight(boltGroup, 0.011, ironSightY, 0.031, acc);
      addBox(boltGroup, 0.005, 0.011, 0.010, 0x1e293b, [0, topY + 0.005, zTip + 0.016], { metalness: 0.68 });
      addGlowSight(boltGroup, 0, ironSightY, zTip + 0.016, acc);
      gunGroup.add(boltGroup);

      if (st === "m93r") {
        addBox(gunGroup, 0.018, 0.064, 0.020, 0x1e293b, [0, -0.042, -0.11], { roughness: 0.82 }, [-0.22, 0, 0]);
      }
      // 露出式圓柱精鋼內槍管＋中空槍口
      addBarrelTube(gunGroup, zTip - 0.018, zTip + 0.040, 0.028, isDeagle ? 0.012 : 0.009, 0x94a3b8, { metalness: 0.86, roughness: 0.22 });

      // 手槍彈匣＋斜面底板
      addBox(magGroup, 0.025, isAuto ? 0.136 : 0.094, 0.036, mCol, [0, -0.012, 0], { metalness: 0.58 }, [0.20, 0, 0]);
      addBox(magGroup, 0.030, 0.014, 0.046, 0x334155, [0, isAuto ? -0.080 : -0.054, 0.010], { metalness: 0.62 }, [0.20, 0, 0]);
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
      ejectAnchor.position.set(slideW * 0.5 + 0.006, 0.036, -0.065);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);

  // =========================================================================
  // [3] 衝鋒槍 SMG（S01~S13：MP5 圓管機匣 / P90 透明頂匣 / Vector 斜匣 / Bizon 螺旋彈筒 / 現代魚骨）
  // =========================================================================
  } else if (modelId === "smg") {
    const isP90 = st === "p90";
    const isBizon = st === "bizon";
    const isVector = st === "vector";
    const isGripMag = st === "uzi" || st === "mp7" || st === "sr2m";
    const isMp5 = st === "mp5" || st === "mp5sd";
    const isMp5sd = st === "mp5sd";

    topY = isP90 ? 0.064 : 0.056;
    ironSightY = topY + 0.026;
    zTip = (isP90 ? -0.34 : (isGripMag ? -0.33 : (isMp5sd ? -0.46 : -0.40))) - dL;
    gripPos = [0, -0.072, 0.04];
    restHand.set(-0.024, isBizon ? -0.050 : -0.036, isGripMag ? -0.16 : -0.23);
    boltAnchor.set(-0.036, 0.034, -0.14);

    if (isP90) {
      // P90 雕塑無托槍身＋拇指握持鏤空＋頂部透明彈匣內含黃銅子彈
      addBox(gunGroup, 0.052, 0.052, 0.36, bMain, [0, 0.026, -0.06], { roughness: 0.64 });
      addBox(gunGroup, 0.044, 0.036, 0.14, fMain, [0, -0.018, -0.15], { roughness: 0.72 });
      addBox(gunGroup, 0.046, 0.064, 0.13, fMain, [0, -0.008, 0.14], { roughness: 0.78 });
      addBox(gunGroup, 0.048, 0.080, 0.020, 0x0f172a, [0, -0.006, 0.21], { roughness: 0.90 });
      addBox(gunGroup, 0.038, 0.022, 0.068, 0x1e293b, [0, 0.056, -0.22], { metalness: 0.58 });
      addRail(gunGroup, -0.26, -0.17, 0.066, 0.022);
      addBarrelTube(gunGroup, zTip, -0.22, 0.022, 0.011, 0x475569);
      addMuzzleBrake(gunGroup, zTip, 0.022, 0.014, "birdcage");
      topMag = true;
      magAnchor.set(0, 0.062, -0.09);
      addBox(magGroup, 0.042, 0.022, 0.24, mCol, [0, 0, 0], { opacity: 0.74, transparent: true, roughness: 0.25 });
      for (let i = 0; i < 6; i++) {
        addBox(magGroup, 0.034, 0.008, 0.014, 0xfacc15, [0, -0.002, -0.09 + i * 0.036], { metalness: 0.85, roughness: 0.20 });
      }
    } else if (isBizon) {
      addBox(gunGroup, 0.048, 0.048, 0.27, bMain, [0, 0.028, -0.05], { metalness: 0.56, roughness: 0.42 });
      addBox(gunGroup, 0.044, 0.030, 0.25, bDark, [0, -0.008, -0.05], { metalness: 0.52, roughness: 0.48 });
      addReceiverDetails(gunGroup, 0.024, 0.030, 0.002, -0.072, { isAr: false, isAk: true });
      addSculptedHandguard(gunGroup, -0.32, -0.17, 0.024, 0.044, 0.042, fMain, bDark, "mlok");
      addRail(gunGroup, -0.16, 0.06, 0.052, 0.022);
      addBarrelTube(gunGroup, zTip, -0.31, 0.024, 0.010, 0x334155);
      addMuzzleBrake(gunGroup, zTip, 0.024, 0.015, "brake");
      addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.08);
      magAnchor.set(0, -0.032, -0.24);
      addCylinder(magGroup, 0.033, 0.033, 0.24, 12, mCol, [0, 0, 0], { metalness: 0.58, roughness: 0.38 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.016, 12, 0x475569, [0, 0, -0.11], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.016, 12, 0x475569, [0, 0, 0.11], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      for (let rz = -0.07; rz <= 0.07; rz += 0.035) {
        addCylinder(magGroup, 0.0345, 0.0345, 0.007, 12, 0x1e293b, [0, 0, rz], { metalness: 0.5 }, [Math.PI / 2, 0, 0]);
      }
    } else if (isVector) {
      // KRISS Vector 招牌低槍管軸線＋深切斜向後座室
      addBox(gunGroup, 0.050, 0.044, 0.29, bMain, [0, 0.032, -0.07], { metalness: 0.52, roughness: 0.42 });
      addBox(gunGroup, 0.046, 0.030, 0.18, bDark, [0, 0.000, -0.03], { roughness: 0.66 });
      addBox(gunGroup, 0.048, 0.108, 0.125, fMain, [0, -0.034, -0.19], { roughness: 0.68 }, [0.22, 0, 0]);
      addBox(gunGroup, 0.052, 0.022, 0.068, 0x1e293b, [0, -0.030, -0.19], { metalness: 0.45 }, [0.22, 0, 0]);
      addReceiverDetails(gunGroup, 0.025, 0.030, 0.002, -0.095, { isAr: false });
      addRail(gunGroup, -0.29, 0.06, 0.054, 0.024);
      addBarrelTube(gunGroup, zTip, -0.25, 0.002, 0.011, 0x334155);
      addMuzzleBrake(gunGroup, zTip, 0.002, 0.015, "birdcage");
      addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.07);
      magAnchor.set(0, -0.098, -0.18);
      addBox(magGroup, 0.026, 0.168, 0.038, mCol, [0, -0.01, 0], { metalness: 0.48 }, [0.22, 0, 0]);
      addBox(magGroup, 0.030, 0.016, 0.044, 0x334155, [0, -0.092, -0.018], { metalness: 0.58 }, [0.22, 0, 0]);
    } else if (isGripMag) {
      // MP7 / UZI / SR-2M：緊湊倒角衝鋒機匣＋折疊前握把＋雙桿拉托
      addBox(gunGroup, 0.046, 0.046, 0.27, bMain, [0, 0.026, -0.08], { metalness: 0.56, roughness: 0.40 });
      addBox(gunGroup, 0.038, 0.024, 0.25, bDark, [0, -0.006, -0.08], { roughness: 0.65 });
      addHandguardVents(gunGroup, -0.20, -0.12, 0.026, 0.023);
      addReceiverDetails(gunGroup, 0.023, 0.028, 0.000, -0.070, { isAr: false });
      addRail(gunGroup, -0.21, 0.05, 0.049, 0.022);
      if (st === "mp7" || st === "sr2m") {
        addBox(gunGroup, 0.022, 0.066, 0.024, fMain, [0, -0.044, -0.17], { roughness: 0.80 });
      }
      addBarrelTube(gunGroup, zTip, -0.20, 0.020, 0.010, 0x334155);
      addMuzzleBrake(gunGroup, zTip, 0.020, 0.014, "birdcage");
      // 伸縮雙鋼絲拉托
      addCylinder(gunGroup, 0.005, 0.005, 0.13, 6, 0x64748b, [-0.022, 0.016, 0.11], { metalness: 0.78 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.005, 0.005, 0.13, 6, 0x64748b, [0.022, 0.016, 0.11], { metalness: 0.78 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.048, 0.064, 0.016, 0x1e293b, [0, 0.012, 0.176], { roughness: 0.88 });
      magAnchor.set(0, -0.084, 0.035);
      addBox(magGroup, 0.025, 0.155, 0.036, mCol, [0, -0.015, 0], { metalness: 0.52 }, [0.16, 0, 0]);
      addBox(magGroup, 0.029, 0.014, 0.042, 0x334155, [0, -0.092, 0.012], { metalness: 0.58 }, [0.16, 0, 0]);
    } else if (isMp5) {
      // MP5 / MP5SD 經典圓筒上機匣＋衝壓下機匣＋斜護木或一體式粗消音管
      addCylinder(gunGroup, 0.022, 0.022, 0.31, 8, bMain, [0, 0.034, -0.08], { metalness: 0.62, roughness: 0.36 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.040, 0.25, bDark, [0, 0.004, -0.05], { metalness: 0.54, roughness: 0.44 });
      addBox(gunGroup, 0.036, 0.024, 0.056, bDark, [0, -0.026, -0.15], { metalness: 0.52 });
      addReceiverDetails(gunGroup, 0.022, 0.028, 0.000, -0.075, { isAr: false });
      addRail(gunGroup, -0.15, 0.05, 0.053, 0.020);
      // 左前側 MP5 拉機柄導管
      addCylinder(gunGroup, 0.012, 0.012, 0.15, 8, 0x334155, [0, 0.046, -0.24], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      if (isMp5sd) {
        addCylinder(gunGroup, 0.025, 0.025, 0.24, 10, 0x1e293b, [0, 0.018, -0.34], { metalness: 0.52, roughness: 0.56 }, [Math.PI / 2, 0, 0]);
        for (let rz = -0.22; rz >= -0.34; rz -= 0.024) {
          addCylinder(gunGroup, 0.027, 0.027, 0.009, 10, 0x0f172a, [0, 0.018, rz], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
        }
        addCylinder(gunGroup, 0.012, 0.012, 0.004, 8, 0x05070d, [0, 0.018, -0.461], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      } else {
        addSculptedHandguard(gunGroup, -0.32, -0.18, 0.014, 0.044, 0.048, fMain, bDark, "mlok");
        addBarrelTube(gunGroup, zTip, -0.31, 0.020, 0.010, 0x334155);
        addMuzzleBrake(gunGroup, zTip, 0.020, 0.014, "birdcage");
      }
      addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.08);
      magAnchor.set(0, -0.088, -0.15);
      addRealisticMag(magGroup, 0.026, 0.142, 0.040, mCol, { curved: true, ribColor: 0x1e293b });
    } else {
      // 現代模組化衝鋒槍（UMP / Vityaz / MPX / APC9 / Scorpion EVO3）
      addBox(gunGroup, 0.050, 0.042, 0.28, bMain, [0, 0.032, -0.06], { metalness: 0.56, roughness: 0.38 });
      addBox(gunGroup, 0.044, 0.032, 0.25, bDark, [0, -0.006, -0.06], { metalness: 0.48, roughness: 0.48 });
      addBox(gunGroup, 0.038, 0.024, 0.060, bDark, [0, -0.030, -0.15], { metalness: 0.48 });
      addReceiverDetails(gunGroup, 0.025, 0.030, -0.002, -0.075, { isAr: st === "mpx" });
      addSculptedHandguard(gunGroup, -0.32, -0.19, 0.016, 0.046, 0.052, fMain, bDark, st === "mpx" || st === "evo3" ? "mlok" : "quad");
      addRail(gunGroup, -0.31, 0.06, 0.053, 0.022);
      addBarrelTube(gunGroup, zTip, -0.31, 0.019, 0.010, 0x334155);
      addMuzzleBrake(gunGroup, zTip, 0.019, 0.014, "birdcage");
      addDetailedStock(gunGroup, st === "mpx" || st === "apc9" ? "skeleton" : "crane", fDark, bDark, 0.08);
      magAnchor.set(0, -0.088, -0.15);
      const isStraightMag = st === "ump" || st === "apc9";
      addRealisticMag(magGroup, 0.027, 0.144, 0.042, mCol, {
        curved: !isStraightMag,
        translucent: st === "apc9",
        ribColor: 0x334155,
      });
    }

    addErgoGrip(gunGroup, 0, -0.062, 0.04, 0x1e293b, 0x334155, 0.16, 0.096);
    addTriggerGuard(gunGroup, -0.015, -0.020);
    addBox(boltGroup, 0.014, 0.020, 0.052, 0xcbd5e1, [0.022, 0.028, -0.075], { metalness: 0.88, roughness: 0.20 });
    addBox(boltGroup, 0.024, 0.009, 0.013, 0x94a3b8, [-0.034, 0.034, -0.14], { metalness: 0.78 });
    gunGroup.add(boltGroup);
    if (!equippedMods?.optic) {
      const fz = isGripMag ? -0.20 : -0.29;
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      addFrontSightPost(gunGroup, ironSightY, fz, 0x334155, acc, "hood");
    }
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isP90 ? 0.022 : 0.030, isP90 ? -0.018 : 0.026, -0.075);

  // =========================================================================
  // [4] 霰彈槍 Shotgun（SG01~SG11：雙圓柱槍管／彈倉管、穿孔散熱罩、側掛 4 發霰彈架、DP-12 雙管）
  // =========================================================================
  } else if (modelId === "shotgun") {
    const isMagSg = rt === "mag" || MAG_SHOTGUN_IDS.has(up);
    const isDrumSg = st === "aa12" || st === "usas12";
    const isBullpupSg = st === "ksg" || st === "dp12";
    const isPump = !isMagSg;
    topY = st === "usas12" ? 0.092 : 0.056;
    ironSightY = st === "usas12" ? 0.110 : 0.078;
    zTip = (isBullpupSg ? -0.44 : -0.54) - dL;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.038, isBullpupSg ? -0.22 : -0.28);
    magAnchor.set(0, -0.078, -0.13);
    boltAnchor.set(0.034, 0.026, isBullpupSg ? 0.02 : -0.08);
    hasMag = isMagSg;

    // 倒角霰彈機匣＋內凹拋殼口
    const rxW = st === "dp12" ? 0.066 : 0.052;
    const rxLen = isBullpupSg ? 0.34 : 0.26;
    addBox(gunGroup, rxW, 0.054, rxLen, bMain, [0, 0.018, -0.05], { metalness: 0.58, roughness: 0.38 });
    addBox(gunGroup, rxW * 0.78, 0.018, rxLen - 0.01, bMain, [0, 0.048, -0.05], { metalness: 0.62, roughness: 0.34 });
    addBox(gunGroup, rxW * 0.88, 0.024, rxLen * 0.86, bDark, [0, -0.012, -0.05], { metalness: 0.48 });
    const sgBoltZ = isBullpupSg ? 0.02 : -0.075;
    addBox(gunGroup, 0.008, 0.024, 0.074, 0x090d16, [rxW * 0.48, 0.024, sgBoltZ]);

    if (!isBullpupSg) {
      addDetailedStock(gunGroup, st === "sg_wood" ? "wood" : (st === "benelli" ? "crane" : "ak"), fMain, bDark, 0.08);
    } else {
      addBox(gunGroup, rxW * 0.90, 0.084, 0.022, 0x0f172a, [0, 0.008, 0.13], { roughness: 0.92 });
    }
    if (st === "spas12") {
      // SPAS-12 招牌頂部折疊金屬托與末端勾環
      addBox(gunGroup, 0.044, 0.011, 0.24, 0x334155, [0, 0.068, -0.02], { metalness: 0.74 });
      addHandguardVents(gunGroup, -0.12, 0.08, 0.068, 0.022);
      addBox(gunGroup, 0.044, 0.028, 0.014, 0x1e293b, [0, 0.060, -0.14], { metalness: 0.68 });
    }
    if (st === "usas12") {
      addBox(gunGroup, 0.030, 0.016, 0.20, 0x1e293b, [0, 0.084, -0.06], { roughness: 0.70 });
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, 0.03]);
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, -0.15]);
    }
    addErgoGrip(gunGroup, 0, -0.062, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    addTriggerGuard(gunGroup, -0.008, -0.022);

    if (st === "dp12") {
      // DP-12 雙聯圓柱槍管＋雙中空槍口＋雙彈倉管
      const dpLen = Math.abs(zTip) - 0.14;
      const dpMidZ = (zTip - 0.15) * 0.5;
      addCylinder(gunGroup, 0.014, 0.014, dpLen, 8, bDark, [-0.018, 0.032, dpMidZ], { metalness: 0.74 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.014, 0.014, dpLen, 8, bDark, [0.018, 0.032, dpMidZ], { metalness: 0.74 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.0085, 0.0085, 0.004, 8, 0x05070d, [-0.018, 0.032, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.0085, 0.0085, 0.004, 8, 0x05070d, [0.018, 0.032, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [-0.018, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [0.018, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addRail(gunGroup, -0.36, 0.08, 0.055, 0.030);
    } else if (isBullpupSg) {
      addBarrelTube(gunGroup, zTip, -0.15, 0.030, 0.014, bDark);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [-0.015, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [0.015, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addRail(gunGroup, -0.36, 0.08, 0.055, 0.026);
    } else {
      // 標準圓柱槍管＋圓柱下彈倉管＋前鋼箍固定夾
      addBarrelTube(gunGroup, zTip, -0.17, 0.032, 0.014, bDark);
      addCylinder(gunGroup, 0.013, 0.013, 0.34, 8, 0x334155, [0, 0.002, -0.34], { metalness: 0.66, roughness: 0.34 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.032, 0.044, 0.016, 0x1e293b, [0, 0.017, -0.44], { metalness: 0.72 });
      if (st === "sg_heat" || st === "spas12") {
        // 戰術多孔散熱護罩
        addCylinder(gunGroup, 0.018, 0.018, 0.30, 8, 0x1e293b, [0, 0.034, -0.34], { metalness: 0.62 }, [Math.PI / 2, 0, 0]);
        addHandguardVents(gunGroup, -0.48, -0.20, 0.038, 0.018);
      }
      addRail(gunGroup, -0.16, 0.06, 0.055, 0.024);
      // 左側 4 發快取霰彈座（紅彈殼＋黃銅底緣）
      addBox(gunGroup, 0.008, 0.030, 0.105, 0x1e293b, [-0.029, 0.014, -0.056], { roughness: 0.75 });
      for (let i = 0; i < 4; i++) {
        addCylinder(gunGroup, 0.007, 0.007, 0.036, 6, 0xef4444, [-0.035, 0.014, -0.020 - i * 0.024], { roughness: 0.42 });
        addCylinder(gunGroup, 0.0075, 0.0075, 0.011, 6, 0xfacc15, [-0.035, -0.006, -0.020 - i * 0.024], { metalness: 0.85 });
      }
    }
    addBox(boltGroup, 0.014, 0.022, 0.068, 0xe2e8f0, [st === "dp12" ? 0.030 : 0.024, 0.024, sgBoltZ], { metalness: 0.88, roughness: 0.18 });
    gunGroup.add(boltGroup);

    if (isPump) {
      // 防滑橫紋泵動護木
      const pz = isBullpupSg ? -0.22 : -0.28;
      addBox(pumpGroup, 0.052, 0.042, 0.145, fMain, [0, -0.004, pz], { roughness: 0.76 });
      for (let i = -2; i <= 2; i++) {
        addBox(pumpGroup, 0.055, 0.032, 0.006, 0x0f172a, [0, -0.004, pz + i * 0.024], { roughness: 0.90 });
      }
      gunGroup.add(pumpGroup);
    } else {
      addSculptedHandguard(gunGroup, -0.35, -0.17, 0.014, 0.050, 0.052, fMain, bDark, "quad");
      if (isDrumSg) {
        addCylinder(magGroup, 0.068, 0.068, 0.068, 14, mCol, [0, -0.024, 0], { metalness: 0.45, roughness: 0.50 }, [Math.PI / 2, 0, 0]);
        addCylinder(magGroup, 0.030, 0.030, 0.074, 10, 0x475569, [0, -0.024, 0], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      } else {
        addRealisticMag(magGroup, 0.040, 0.142, 0.072, mCol, { curved: false, ribColor: 0x334155 });
      }
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
    }

    if (!equippedMods?.optic) {
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      addFrontSightPost(gunGroup, ironSightY, zTip + 0.025, 0x334155, acc, "hood");
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(st === "dp12" ? 0.038 : 0.032, 0.024, sgBoltZ);

  // =========================================================================
  // [5] 輕機槍 LMG（L01~L11：圓柱快換重槍管、散熱穿孔護筒、上掀供彈蓋、10 發動態彈鏈與折疊腳架）
  // =========================================================================
  } else if (modelId === "lmg") {
    const isBeltLmg = rt === "belt_lmg";
    const isMg36 = st === "mg36";
    topY = 0.074;
    ironSightY = 0.098;
    zTip = -0.56 - dL;
    gripPos = [0, -0.078, 0.05];
    restHand.set(-0.032, -0.046, -0.28);
    magAnchor.set(isBeltLmg ? -0.012 : 0, -0.084, -0.14);
    boltAnchor.set(-0.044, 0.042, -0.08);

    // 雙層厚重機匣＋加強鉚釘側板
    addBox(gunGroup, 0.068, isBeltLmg ? 0.076 : 0.092, 0.30, bMain, [0, isBeltLmg ? 0.012 : 0.020, -0.06], { metalness: 0.58, roughness: 0.40 });
    addBox(gunGroup, 0.074, 0.022, 0.24, bDark, [0, -0.012, -0.06], { metalness: 0.50 });
    addReceiverDetails(gunGroup, 0.034, 0.036, 0.002, -0.070, { isAr: false, isAk: st === "rpk" || st === "pkm" || st === "pkp" });

    if (isBeltLmg) {
      addBox(gunGroup, 0.058, 0.010, 0.18, 0x090d16, [0, 0.052, -0.08], { roughness: 0.88 });
      addBox(gunGroup, 0.064, 0.010, 0.036, 0x334155, [0, 0.054, -0.12], { metalness: 0.72 });

      beltGroup = new THREE.Group();
      beltLinks = [];
      for (let i = 0; i < 10; i++) {
        const link = new THREE.Group();
        addCylinder(link, 0.005, 0.005, 0.034, 6, 0xfacc15, [0, 0, 0], { metalness: 0.88, roughness: 0.20 }, [Math.PI / 2, 0, 0]);
        addCylinder(link, 0.002, 0.0045, 0.014, 6, 0xea580c, [0, 0, -0.022], { metalness: 0.76, roughness: 0.26 }, [Math.PI / 2, 0, 0]);
        addBox(link, 0.013, 0.005, 0.011, 0x1e293b, [0, 0.003, 0.003], { metalness: 0.68 });
        positionBeltLink(link, i / 9, 0);
        beltGroup.add(link);
        beltLinks.push(link);
      }
      gunGroup.add(beltGroup);

      topCoverPivot = new THREE.Group();
      topCoverPivot.position.set(0, 0.054, -0.19);
      addBox(topCoverPivot, 0.068, 0.016, 0.26, bMain, [0, 0.008, 0.13], { metalness: 0.60, roughness: 0.36 });
      addBox(topCoverPivot, 0.076, 0.012, 0.022, 0x1e293b, [0, 0.006, 0.245], { metalness: 0.72 });
      addRail(topCoverPivot, 0.02, 0.23, 0.016, 0.028);
      if (!equippedMods?.optic) addApertureRearSight(topCoverPivot, ironSightY - 0.054, 0.22, 0x334155, acc);
      gunGroup.add(topCoverPivot);

      if (st === "lamg") {
        addCylinder(magGroup, 0.060, 0.060, 0.095, 12, mCol, [0, -0.01, 0], { roughness: 0.72 }, [Math.PI / 2, 0, 0]);
      } else {
        // 強化彈鏈盒（含加強肋條與快拆扣）
        addBox(magGroup, 0.106, 0.110, 0.116, mCol, [0, -0.01, 0], { roughness: 0.72 });
        addBox(magGroup, 0.110, 0.016, 0.118, 0x1e293b, [0, 0.036, 0], { metalness: 0.55 });
        addBox(magGroup, 0.110, 0.012, 0.022, 0x334155, [0, -0.010, -0.032], { metalness: 0.50 });
        addBox(magGroup, 0.110, 0.012, 0.022, 0x334155, [0, -0.010, 0.032], { metalness: 0.50 });
      }
    } else if (isMg36) {
      addRail(gunGroup, -0.19, 0.07, 0.066, 0.028);
      addBox(gunGroup, 0.032, 0.016, 0.22, 0x1e293b, [0, 0.092, -0.06], { roughness: 0.70 });
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [-0.048, -0.024, 0], { metalness: 0.50 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [0.048, -0.024, 0], { metalness: 0.50 }, [Math.PI / 2, 0, 0]);
      addBox(magGroup, 0.040, 0.080, 0.052, 0x334155, [0, 0.01, 0], { metalness: 0.50 });
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
    } else {
      addRail(gunGroup, -0.19, 0.07, 0.066, 0.028);
      addRealisticMag(magGroup, 0.034, 0.192, 0.064, mCol, { curved: true, ribColor: 0x451a03 });
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
    }

    if (st === "mg3") {
      // MG3 招牌圓筒多孔重機槍護筒
      addCylinder(gunGroup, 0.030, 0.030, 0.34, 10, bDark, [0, 0.022, -0.37], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addHandguardVents(gunGroup, -0.52, -0.22, 0.022, 0.030);
      addBarrelTube(gunGroup, zTip, -0.52, 0.022, 0.013, 0x334155);
    } else {
      addSculptedHandguard(gunGroup, -0.39, -0.19, 0.014, 0.062, 0.068, bDark, 0x1e293b, "quad");
      // 機槍提把（PKP / M249 / PKM / M240）
      if (st === "pkp" || st === "m249" || st === "pkm" || st === "m240") {
        addBox(gunGroup, 0.016, 0.014, 0.16, 0x1e293b, [0.022, 0.076, -0.30], { roughness: 0.75 });
        addBox(gunGroup, 0.008, 0.032, 0.010, 0x475569, [0.022, 0.060, -0.23], { metalness: 0.72 });
        addBox(gunGroup, 0.008, 0.032, 0.010, 0x475569, [0.022, 0.060, -0.37], { metalness: 0.72 });
      }
      // 重型圓柱快換槍管＋下導氣筒＋收折重型腳架
      addBarrelTube(gunGroup, zTip, -0.38, 0.024, 0.014, 0x334155);
      addCylinder(gunGroup, 0.009, 0.009, 0.14, 8, 0x475569, [0, 0.002, -0.44], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.006, 0.006, 0.16, 6, 0x1e293b, [-0.034, -0.022, -0.33], { metalness: 0.70 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.006, 0.006, 0.16, 6, 0x1e293b, [0.034, -0.022, -0.33], { metalness: 0.70 }, [Math.PI / 2, 0, 0]);
    }
    addMuzzleBrake(gunGroup, zTip, 0.024, 0.018, "brake");
    addDetailedStock(gunGroup, st === "pkm" || st === "rpk" ? "wood" : "crane", fMain, bDark, 0.09);
    addErgoGrip(gunGroup, 0, -0.068, 0.05, 0x1e293b, 0x334155, 0.18, 0.100);
    addTriggerGuard(gunGroup, -0.012, -0.026);
    addBox(boltGroup, 0.016, 0.024, 0.064, 0xcbd5e1, [0.034, 0.036, -0.07], { metalness: 0.88 });
    addBox(boltGroup, 0.028, 0.012, 0.016, 0x94a3b8, [-0.044, 0.042, -0.08], { metalness: 0.78 });
    gunGroup.add(boltGroup);
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    if (!equippedMods?.optic) {
      addFrontSightPost(gunGroup, ironSightY, -0.37, 0x334155, acc, "a2");
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.036, -0.07);

  // =========================================================================
  // [6] 精準射手步槍 DMR & 狙擊步槍 Sniper（D01~D10, SN01~SN11）
  // =========================================================================
  } else if (modelId === "sniper") {
    const isBarrett = st === "barrett";
    const isBullpupSn = st === "dsr1";
    const isVss = st === "vss";
    const isWood = st === "svd" || st === "sks" || st === "mosin";
    const isBoltAction = st === "bolt" || st === "mosin" || st === "awm" || st === "m200" || st === "axmc" || st === "sv98" || st === "dsr1";

    topY = isBarrett ? 0.062 : 0.054;
    ironSightY = topY + 0.038;
    zTip = (isBarrett ? -0.72 : (isBullpupSn ? -0.56 : -0.64)) - dL;
    gripPos = [0, -0.074, 0.05];
    restHand.set(-0.024, -0.042, -0.26);
    magAnchor.set(0, -0.074, isBullpupSn ? 0.11 : -0.11);
    boltAnchor.set(0.036, 0.028, isBullpupSn ? 0.06 : -0.01);

    // 上下雙層狙擊機匣＋倒角頂脊
    const rxW = isBarrett ? 0.064 : 0.050;
    const rxLen = isBullpupSn ? 0.42 : 0.28;
    addBox(gunGroup, rxW, isBarrett ? 0.056 : 0.044, rxLen, bMain, [0, 0.026, -0.05], { metalness: 0.58, roughness: 0.36 });
    addBox(gunGroup, rxW * 0.88, 0.034, rxLen * 0.94, bDark, [0, -0.010, -0.05], { metalness: 0.46, roughness: 0.50 });
    addBox(gunGroup, rxW * 0.82, 0.022, 0.078, bDark, [0, -0.032, isBullpupSn ? 0.11 : -0.11], { metalness: 0.48 });
    addReceiverDetails(gunGroup, rxW * 0.5, 0.028, -0.006, isBullpupSn ? 0.06 : -0.06, { isAr: st === "sr25" || st === "mk12" || st === "scar20", isAk: st === "svd" || st === "vss" });

    if (st === "mk12") {
      // MK12 圓筒多孔浮置護木
      addCylinder(gunGroup, 0.024, 0.024, 0.24, 10, fMain, [0, 0.018, -0.28], { metalness: 0.52 }, [Math.PI / 2, 0, 0]);
      addHandguardVents(gunGroup, -0.38, -0.18, 0.018, 0.024);
    } else if (isWood) {
      addSculptedHandguard(gunGroup, -0.39, -0.18, 0.012, 0.044, 0.052, fMain, bDark, "wood");
    } else {
      addSculptedHandguard(gunGroup, -0.40, -0.18, 0.014, 0.046, 0.054, fMain, bDark, "mlok");
    }
    addRail(gunGroup, -0.37, 0.06, topY - 0.004, 0.024);

    if (st === "m200" || st === "sv98") {
      addBox(gunGroup, 0.018, 0.014, 0.16, 0x334155, [0, 0.088, -0.24], { metalness: 0.68 });
      addBox(gunGroup, 0.012, 0.030, 0.012, 0x334155, [0, 0.070, -0.17], { metalness: 0.68 });
      addBox(gunGroup, 0.012, 0.030, 0.012, 0x334155, [0, 0.070, -0.31], { metalness: 0.68 });
    }

    if (isVss) {
      // VSS Vintorez 粗管一體式消音槍管
      addCylinder(gunGroup, 0.022, 0.022, 0.30, 10, 0x1e293b, [0, 0.022, -0.46], { metalness: 0.56, roughness: 0.44 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.010, 0.010, 0.004, 8, 0x05070d, [0, 0.022, -0.611], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
    } else {
      // 浮置重型圓柱狙擊槍管（含導氣箍或散熱加強環）
      const bRad = isBarrett ? 0.016 : 0.012;
      addBarrelTube(gunGroup, zTip, -0.37, 0.022, bRad, bMain, { metalness: 0.78, roughness: 0.26 });
      if (!isBoltAction && !isBarrett) {
        addGasBlockAndTube(gunGroup, -0.44, -0.36, 0.022, 0x1e293b, 0x64748b);
      } else {
        // 狙擊重管散熱箍環
        addCylinder(gunGroup, bRad + 0.003, bRad + 0.003, 0.016, 8, 0x1e293b, [0, 0.022, -0.46], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      }
      if (isBarrett) {
        addMuzzleBrake(gunGroup, zTip, 0.022, 0.022, "barrett");
      } else {
        addMuzzleBrake(gunGroup, zTip, 0.022, 0.018, "brake");
      }
    }

    // 收折式前腳架
    addBox(gunGroup, 0.044, 0.016, 0.036, 0x1e293b, [0, -0.022, -0.38], { metalness: 0.62 });
    addCylinder(gunGroup, 0.006, 0.006, 0.13, 6, 0x334155, [-0.026, -0.026, -0.31], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
    addCylinder(gunGroup, 0.006, 0.006, 0.13, 6, 0x334155, [0.026, -0.026, -0.31], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);

    if (!isBullpupSn) {
      const stockCol = isWood || isVss ? 0x78350f : fMain;
      if (st === "awm" || st === "svd" || st === "vss" || st === "axmc" || st === "sv98") {
        addDetailedStock(gunGroup, "sniper_thumb", stockCol, bDark, 0.08);
      } else if (st === "scar20") {
        addDetailedStock(gunGroup, "scar", stockCol, bDark, 0.08);
      } else if (isWood) {
        addDetailedStock(gunGroup, "wood", stockCol, bDark, 0.08);
      } else {
        addDetailedStock(gunGroup, "crane", stockCol, bDark, 0.08);
      }
    } else {
      // DSR-1 招牌前方備用彈匣槽
      const spareMag = addRealisticMag(gunGroup, 0.032, 0.086, 0.060, mCol, { curved: false, ribColor: 0x334155 });
      spareMag.position.set(0, -0.066, -0.15);
    }

    addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    addTriggerGuard(gunGroup, -0.010, -0.022);
    const snBoltZ = isBullpupSn ? 0.06 : -0.06;
    addBox(boltGroup, 0.016, 0.020, 0.054, 0xe2e8f0, [isBarrett ? 0.031 : 0.024, 0.024, snBoltZ], { metalness: 0.88, roughness: 0.18 });
    // 栓動狙擊球頭拉柄（帶下彎角度）
    addCylinder(boltGroup, 0.005, 0.005, 0.034, 6, 0xcbd5e1, [0.034, 0.022, snBoltZ + 0.048], { metalness: 0.86 }, [0, 0, Math.PI / 2 - (isBoltAction ? 0.35 : 0)]);
    addCylinder(boltGroup, 0.009, 0.009, 0.014, 8, 0x1e293b, [0.050, isBoltAction ? 0.016 : 0.022, snBoltZ + 0.048], { metalness: 0.72 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, topY + 0.012, -0.01], { metalness: 0.62 });
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, topY + 0.012, -0.14], { metalness: 0.62 });
      addCylinder(gunGroup, 0.020, 0.020, 0.24, 10, 0x334155, [0, topY + 0.038, -0.09], { metalness: 0.58, roughness: 0.34 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.027, 0.020, 0.064, 10, 0x334155, [0, topY + 0.038, -0.22], { metalness: 0.60 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.010, 0.010, 0.016, 8, 0x475569, [0, topY + 0.060, -0.08], { metalness: 0.72 });
      addBox(gunGroup, 0.028, 0.028, 0.008, 0x38bdf8, [0, topY + 0.038, 0.032], { emissive: 0x0284c7, emissiveIntensity: 0.90, roughness: 0.15 });
    }
    addRealisticMag(magGroup, isBarrett ? 0.042 : 0.032, isBarrett ? 0.125 : 0.096, isBarrett ? 0.094 : 0.066, mCol, { curved: false, ribColor: 0x334155 });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isBarrett ? 0.038 : 0.032, 0.026, snBoltZ);

  // =========================================================================
  // [7] 榴彈發射器 GL（P13/P14/R01/R03/R06/R07/R10：中空粗管、六發浮雕輪轉彈巢、階梯表尺）
  // =========================================================================
  } else if (modelId === "gl") {
    const isSidearmGl = SIDEARM_GL_IDS.has(up);
    const isRevolverGl = rt === "revolver_gl" || REVOLVER_GL_IDS.has(up);
    const isPumpGl = rt === "pump_gl" || PUMP_GL_IDS.has(up);
    hasMag = false;

    if (isSidearmGl) {
      const isWood = up === "P13";
      topY = 0.064;
      zTip = -0.32;
      gripPos = [0, -0.064, 0.03];
      restHand.set(-0.022, -0.068, -0.09);
      magAnchor.set(-0.02, 0.016, -0.12);
      boltAnchor.set(-0.03, 0.03, -0.10);

      addBox(gunGroup, 0.052, 0.064, 0.12, isWood ? 0x334155 : 0x1e293b, [0, 0.012, 0.0], { metalness: 0.58 });
      addErgoGrip(gunGroup, 0, -0.054, 0.035, isWood ? 0x78350f : 0x1e293b, 0x334155, 0.24, 0.094);
      addTriggerGuard(gunGroup, -0.022, -0.018);

      glBarrelPivot = new THREE.Group();
      glBarrelPivot.position.set(0, 0.004, -0.06);
      addCylinder(glBarrelPivot, 0.030, 0.030, 0.24, 12, 0x475569, [0, 0.022, -0.12], { metalness: 0.68, roughness: 0.32 }, [Math.PI / 2, 0, 0]);
      addCylinder(glBarrelPivot, 0.021, 0.021, 0.005, 10, 0x05070d, [0, 0.022, -0.241], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(glBarrelPivot, 0.033, 0.033, 0.018, 12, 0x334155, [0, 0.022, -0.016], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addBox(glBarrelPivot, 0.052, 0.032, 0.14, isWood ? 0x92400e : 0x334155, [0, -0.014, -0.09], { roughness: 0.78 });
      if (!isWood) addBox(glBarrelPivot, 0.024, 0.068, 0.026, 0x1e293b, [0, -0.056, -0.14], { roughness: 0.82 });
      addGlowSight(glBarrelPivot, 0, 0.058, -0.22, 0xfacc15);
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.034, 0.026, -0.07);
    } else if (isRevolverGl) {
      const isRg6 = up === "R07";
      topY = isRg6 ? 0.090 : 0.102;
      zTip = isRg6 ? -0.41 : -0.49;
      gripPos = [0, -0.074, 0.05];
      restHand.set(-0.024, -0.058, isRg6 ? -0.27 : -0.29);
      magAnchor.set(-0.045, 0.012, -0.14);
      boltAnchor.set(-0.05, 0.04, -0.14);

      if (isRg6) {
        addBox(gunGroup, 0.054, 0.074, 0.14, 0x334155, [0, 0.012, 0.02], { metalness: 0.60 });
        addDetailedStock(gunGroup, "skeleton", 0x475569, 0x1e293b, 0.09);
        addCylinder(gunGroup, 0.032, 0.032, 0.17, 12, 0x334155, [0, 0.026, -0.31], { metalness: 0.68, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.022, 0.022, 0.005, 10, 0x05070d, [0, 0.026, -0.397], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.036, 0.036, 0.022, 12, 0x1e293b, [0, 0.026, -0.39], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
        addBox(gunGroup, 0.034, 0.020, 0.24, 0x334155, [0, 0.084, -0.15], { metalness: 0.65 });
        addBox(gunGroup, 0.024, 0.044, 0.014, 0x475569, [0, 0.074, -0.34], { metalness: 0.70 });
        addGlowSight(gunGroup, 0, 0.096, -0.34, 0x22c55e);
        addBox(gunGroup, 0.026, 0.082, 0.030, 0x1e293b, [0, -0.052, -0.27], { roughness: 0.82 }, [-0.14, 0, 0]);
      } else {
        addBox(gunGroup, 0.058, 0.078, 0.16, 0x27272a, [0, 0.012, 0.02], { roughness: 0.65 });
        addDetailedStock(gunGroup, "crane", 0x1e293b, 0x334155, 0.09);
        addCylinder(gunGroup, 0.031, 0.031, 0.25, 12, 0x475569, [0, 0.026, -0.35], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.021, 0.021, 0.005, 10, 0x05070d, [0, 0.026, -0.476], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
        addRail(gunGroup, -0.45, -0.22, 0.056, 0.034);
        addBox(gunGroup, 0.028, 0.088, 0.032, 0x1e293b, [0, -0.052, -0.29], { roughness: 0.82 });
        addBox(gunGroup, 0.042, 0.038, 0.092, 0x334155, [0, 0.104, -0.14], { metalness: 0.58 });
        addGlowSight(gunGroup, 0, 0.106, -0.14, 0xef4444);
      }

      addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
      addTriggerGuard(gunGroup, -0.008, -0.022);

      glCylinderPivot = new THREE.Group();
      glCylinderPivot.position.set(0, 0.016, -0.14);
      glCylinderGroup = new THREE.Group();
      const cylLen = isRg6 ? 0.165 : 0.145;
      addCylinder(glCylinderGroup, 0.018, 0.018, cylLen, 10, 0x1e293b, [0, 0, 0], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const cx = Math.cos(ang) * 0.042;
        const cy = Math.sin(ang) * 0.042;
        addCylinder(glCylinderGroup, 0.022, 0.022, cylLen - 0.004, 10, isRg6 ? 0x475569 : 0x27272a, [cx, cy, 0], { metalness: 0.58, roughness: 0.38 }, [Math.PI / 2, 0, 0]);
        addCylinder(glCylinderGroup, 0.015, 0.015, cylLen + 0.006, 10, isRg6 ? 0x4d7c0f : 0xeab308, [cx, cy, -0.004], { metalness: 0.72, roughness: 0.28 }, [Math.PI / 2, 0, 0]);
      }
      glCylinderPivot.add(glCylinderGroup);
      gunGroup.add(glCylinderPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.064, 0.020, -0.14);
    } else if (isPumpGl) {
      topY = 0.094;
      zTip = -0.46;
      gripPos = [0, -0.072, 0.05];
      restHand.set(-0.024, -0.048, -0.28);
      magAnchor.set(-0.02, 0.01, -0.14);
      boltAnchor.set(-0.04, 0.04, -0.14);

      addBox(gunGroup, 0.058, 0.088, 0.18, 0x334155, [0, 0.022, 0.01], { metalness: 0.58 });
      addErgoGrip(gunGroup, 0, -0.062, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
      addTriggerGuard(gunGroup, -0.008, -0.022);
      addDetailedStock(gunGroup, "skeleton", 0x475569, 0x1e293b, 0.09);
      addCylinder(gunGroup, 0.028, 0.028, 0.34, 10, 0x475569, [0, 0.072, -0.25], { metalness: 0.60 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.026, 0.026, 0.36, 10, 0x1e293b, [0, 0.022, -0.27], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.018, 0.018, 0.005, 8, 0x05070d, [0, 0.022, -0.451], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addBox(pumpGroup, 0.066, 0.050, 0.15, 0x4b5563, [0, -0.012, -0.28], { roughness: 0.78 });
      gunGroup.add(pumpGroup);
      addGlowSight(gunGroup, 0, 0.106, -0.38, 0xfacc15);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.036, 0.020, -0.04);
    } else {
      const isM79 = up === "R01";
      topY = 0.082;
      zTip = -0.46;
      gripPos = [0, -0.072, 0.05];
      restHand.set(-0.024, -0.054, -0.26);
      magAnchor.set(-0.02, 0.01, -0.14);
      boltAnchor.set(-0.04, 0.04, -0.14);

      addBox(gunGroup, 0.056, 0.076, 0.16, isM79 ? 0x334155 : 0x1e293b, [0, 0.012, 0.02], { roughness: 0.62 });
      addDetailedStock(gunGroup, isM79 ? "wood" : "crane", isM79 ? 0x78350f : 0x1e293b, 0x334155, 0.09);
      addErgoGrip(gunGroup, 0, -0.062, 0.05, isM79 ? 0x78350f : 0x1e293b, 0x334155, isM79 ? 0.22 : 0.18, 0.094);
      addTriggerGuard(gunGroup, -0.008, -0.022);

      glBarrelPivot = new THREE.Group();
      glBarrelPivot.position.set(0, 0.006, -0.06);
      addCylinder(glBarrelPivot, 0.031, 0.031, 0.36, 12, 0x475569, [0, 0.020, -0.19], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addCylinder(glBarrelPivot, 0.022, 0.022, 0.005, 10, 0x05070d, [0, 0.020, -0.371], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addBox(glBarrelPivot, 0.054, 0.036, 0.18, isM79 ? 0x92400e : 0x334155, [0, -0.016, -0.16], { roughness: 0.78 });
      if (isM79) {
        addBox(glBarrelPivot, 0.034, 0.068, 0.012, 0x334155, [0, 0.072, -0.14], { metalness: 0.72 });
        addBox(glBarrelPivot, 0.020, 0.044, 0.014, 0x090d16, [0, 0.074, -0.14]);
        addGlowSight(glBarrelPivot, 0, 0.060, -0.35, 0xfacc15);
      } else {
        addBox(glBarrelPivot, 0.028, 0.076, 0.032, 0x1e293b, [0, -0.054, -0.22], { roughness: 0.80 });
        addRail(glBarrelPivot, -0.34, -0.06, 0.052, 0.026);
        addGlowSight(glBarrelPivot, 0, 0.064, -0.34, 0xef4444);
      }
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.036, 0.020, -0.08);
    }

  // =========================================================================
  // [8] 反裝甲火箭筒 Rocket（R02 RPG-7 / R04 卡爾古斯塔夫 / R05 標槍 / R08 AT4 / R09 NLAW）
  // =========================================================================
  } else if (modelId === "rocket") {
    topY = 0.072;
    zTip = isFrontLoadRocket ? -0.58 : -0.46;
    gripPos = [0, -0.078, 0.04];
    restHand.set(-0.028, -0.064, -0.20);
    magAnchor.set(0, 0.026, isFrontLoadRocket ? -0.50 : 0.22);
    boltAnchor.set(-0.05, 0.03, -0.10);
    hasMag = false;

    if (up === "R02") {
      // RPG-7 寫實鋼管＋木質隔熱護套＋喇叭尾噴口＋PG-7V 錐形破甲彈頭
      addCylinder(gunGroup, 0.030, 0.030, 0.64, 12, 0x475569, [0, 0.026, -0.12], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.039, 0.039, 0.24, 12, 0x92400e, [0, 0.026, -0.10], { roughness: 0.80 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.042, 0.042, 0.012, 12, 0x1e293b, [0, 0.026, -0.22], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.042, 0.042, 0.012, 12, 0x1e293b, [0, 0.026, 0.02], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.048, 0.030, 0.12, 12, 0x334155, [0, 0.026, 0.24], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.014, 0.044, 0.014, 0x1e293b, [0, 0.068, -0.40], { metalness: 0.72 });
      const wh = new THREE.Group();
      addCylinder(wh, 0.018, 0.050, 0.095, 10, 0x3f6212, [0, 0.026, -0.495], { roughness: 0.56 }, [-Math.PI / 2, 0, 0]);
      addCylinder(wh, 0.050, 0.024, 0.055, 10, 0x4d7c0f, [0, 0.026, -0.565], { roughness: 0.56 }, [-Math.PI / 2, 0, 0]);
      addCylinder(wh, 0.008, 0.012, 0.040, 8, 0x94a3b8, [0, 0.026, -0.605], { metalness: 0.78 }, [-Math.PI / 2, 0, 0]);
      gunGroup.add(wh);
      warheadMesh = wh;
    } else if (up === "R04") {
      addCylinder(gunGroup, 0.044, 0.044, 0.64, 12, 0x1e293b, [0, 0.026, -0.12], { metalness: 0.56, roughness: 0.44 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.034, 0.034, 0.006, 10, 0x05070d, [0, 0.026, -0.442], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.072, 0.044, 0.16, 12, 0x334155, [0, 0.026, 0.26], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.048, 0.048, 0.04, 12, 0x475569, [0, 0.026, -0.44], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.024, 0.048, 0.020, 0x334155, [0, 0.088, -0.22], { metalness: 0.60 });
      addBox(gunGroup, 0.024, 0.048, 0.020, 0x334155, [0, 0.088, -0.02], { metalness: 0.60 });
      addBox(gunGroup, 0.026, 0.020, 0.22, 0x1e293b, [0, 0.112, -0.12], { roughness: 0.75 });
      addCylinder(gunGroup, 0.022, 0.022, 0.16, 10, 0x334155, [-0.068, 0.046, -0.12], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addGlowSight(gunGroup, -0.068, 0.046, -0.038, 0x38bdf8);
    } else if (up === "R05") {
      addCylinder(gunGroup, 0.056, 0.056, 0.66, 12, 0x4d7c0f, [0, 0.026, -0.12], { roughness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.145, 0.145, 0.072, 0x1e293b, [0, 0.026, -0.44], { roughness: 0.85 });
      addBox(gunGroup, 0.145, 0.145, 0.068, 0x1e293b, [0, 0.026, 0.22], { roughness: 0.85 });
      addBox(gunGroup, 0.088, 0.096, 0.18, 0x334155, [-0.095, 0.032, -0.12], { metalness: 0.45, roughness: 0.55 });
      addBox(gunGroup, 0.042, 0.042, 0.012, 0x38bdf8, [-0.095, 0.050, -0.212], { emissive: 0x0284c7, emissiveIntensity: 1.0 });
      addBox(gunGroup, 0.036, 0.028, 0.012, 0x22c55e, [-0.095, 0.008, -0.212], { emissive: 0x16a34a, emissiveIntensity: 0.9 });
    } else if (up === "R09") {
      addCylinder(gunGroup, 0.052, 0.052, 0.62, 12, 0x3f6212, [0, 0.026, -0.11], { roughness: 0.62 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.132, 0.128, 0.13, 0xa16207, [0, 0.026, -0.39], { roughness: 0.72 });
      addBox(gunGroup, 0.136, 0.020, 0.035, 0xfacc15, [0, 0.026, -0.34], { roughness: 0.40 });
      addBox(gunGroup, 0.124, 0.118, 0.065, 0x334155, [0, 0.026, 0.21], { roughness: 0.75 });
      addBox(gunGroup, 0.042, 0.048, 0.11, 0x1e293b, [-0.072, 0.054, -0.14], { metalness: 0.60 });
      addGlowSight(gunGroup, -0.072, 0.054, -0.084, 0xef4444);
    } else {
      addCylinder(gunGroup, 0.044, 0.044, 0.66, 12, 0x4d7c0f, [0, 0.026, -0.12], { roughness: 0.60 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.046, 0.046, 0.038, 12, 0xfacc15, [0, 0.026, -0.34], { roughness: 0.40 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.046, 0.046, 0.016, 12, 0x0f172a, [0, 0.026, -0.31], { roughness: 0.60 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.056, 0.044, 0.08, 12, 0x1e293b, [0, 0.026, -0.45], { roughness: 0.80 }, [-Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.038, 0.038, 0.006, 10, 0x05070d, [0, 0.026, -0.491], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.062, 0.044, 0.12, 12, 0x1e293b, [0, 0.026, 0.24], { roughness: 0.80 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.020, 0.038, 0.016, 0x1e293b, [-0.024, 0.080, -0.26], { metalness: 0.60 });
      addGlowSight(gunGroup, -0.024, 0.094, -0.26, 0x22c55e);
    }

    addErgoGrip(gunGroup, 0, -0.056, -0.18, 0x1e293b, 0x334155, 0, 0.086);
    addErgoGrip(gunGroup, 0, -0.058, 0.04, 0x1e293b, 0x334155, 0.16, 0.090);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0, 0.026, isFrontLoadRocket ? -0.52 : 0.26);

  // =========================================================================
  // [9] 突擊步槍 AR & 戰鬥步槍 BR（A01~A17, B01~B09：寫實上下機匣、M-LOK／四面魚骨、圓柱槍管與導氣系統）
  // =========================================================================
  } else {
    const isAk = st === "ak74" || st === "ak12" || st === "ak308" || st === "an94" || st === "asval";
    const isBullpup = st === "aug" || st === "famas" || st === "mdrx" || st === "ash12";
    const isScar = st === "scar" || st === "scar_h" || st === "bren2";
    const isStraightBr = st === "scar_h" || st === "fal" || st === "g3" || st === "hk417" || st === "xm7" || st === "m14" || st === "ak308";

    topY = (st === "famas" || st === "g36" || st === "ash12") ? 0.088 : (isScar ? 0.068 : 0.058);
    ironSightY = topY + 0.024;
    zTip = (isBullpup ? -0.48 : -0.54) - dL;
    gripPos = isBullpup ? [0, -0.072, -0.04] : [0, -0.074, 0.05];
    restHand.set(-0.026, -0.038, -0.27);
    magAnchor.set(0, -0.082, isBullpup ? 0.12 : -0.14);
    boltAnchor.set(-0.036, 0.036, isBullpup ? -0.14 : -0.05);

    if (isAk) {
      // AK 系列：衝壓下機匣＋倒角防塵蓋＋右側長保險撥片＋上導氣筒＋45°導氣箍＋圓柱槍管
      addBox(gunGroup, 0.046, 0.038, 0.27, bMain, [0, 0.028, -0.05], { metalness: 0.60, roughness: 0.38 });
      addBox(gunGroup, 0.038, 0.014, 0.25, bMain, [0, 0.050, -0.05], { metalness: 0.62, roughness: 0.35 });
      addBox(gunGroup, 0.048, 0.036, 0.27, bDark, [0, -0.008, -0.05], { metalness: 0.56, roughness: 0.44 });
      addReceiverDetails(gunGroup, 0.024, 0.028, -0.004, -0.075, { isAr: false, isAk: true });

      const akHgStyle = (st === "ak12" || st === "ak308") ? "quad" : "wood";
      addSculptedHandguard(gunGroup, -0.37, -0.18, 0.012, 0.046, 0.050, fMain, bDark, akHgStyle);
      if (st === "ak12" || st === "ak308") addRail(gunGroup, -0.36, 0.06, 0.056, 0.024);

      if (st === "asval") {
        addCylinder(gunGroup, 0.022, 0.022, 0.26, 10, 0x1e293b, [0, 0.020, -0.44], { metalness: 0.56, roughness: 0.44 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.010, 0.010, 0.004, 8, 0x05070d, [0, 0.020, -0.571], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      } else {
        addBarrelTube(gunGroup, zTip, -0.36, 0.018, 0.011, 0x334155);
        addGasBlockAndTube(gunGroup, -0.40, -0.19, 0.022, 0x1e293b, 0x475569);
        addMuzzleBrake(gunGroup, zTip, 0.018, 0.015, "brake");
      }
      addDetailedStock(gunGroup, st === "ak12" || st === "ak308" ? "crane" : (st === "asval" ? "skeleton" : "wood"), fDark, bDark, 0.08);
      addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    } else if (isBullpup) {
      // 無托步槍（AUG / FAMAS / MDRX / ASh-12）：雙層流線包覆槍身＋前護木通風槽＋重型圓柱槍管
      const bpW = st === "ash12" ? 0.064 : 0.054;
      const bpH = st === "ash12" ? 0.092 : 0.080;
      addBox(gunGroup, bpW, bpH * 0.70, 0.50, fMain, [0, 0.014, -0.08], { roughness: 0.62 });
      addBox(gunGroup, bpW * 0.78, bpH * 0.34, 0.48, bMain, [0, 0.044, -0.08], { metalness: 0.50, roughness: 0.42 });
      addBox(gunGroup, bpW * 0.92, bpH * 0.96, 0.022, 0x0f172a, [0, 0.012, 0.176], { roughness: 0.92 });
      addHandguardVents(gunGroup, -0.31, -0.16, 0.018, bpW * 0.52);
      addReceiverDetails(gunGroup, bpW * 0.5, 0.028, -0.002, 0.06, { isAr: false });
      if (st === "famas" || st === "ash12") {
        addBox(gunGroup, 0.032, 0.015, 0.28, bMain, [0, 0.084, -0.08], { metalness: 0.56 });
        addBox(gunGroup, 0.024, 0.034, 0.022, bMain, [0, 0.064, 0.04]);
        addBox(gunGroup, 0.024, 0.034, 0.022, bMain, [0, 0.064, -0.20]);
        addRail(gunGroup, -0.21, 0.05, 0.091, 0.022);
      } else {
        addRail(gunGroup, -0.30, 0.08, 0.058, 0.026);
      }
      if (st === "aug") addBox(gunGroup, 0.024, 0.070, 0.026, 0x1e293b, [0, -0.056, -0.26], { roughness: 0.80 }, [-0.15, 0, 0]);
      addBarrelTube(gunGroup, zTip, -0.32, 0.022, st === "ash12" ? 0.017 : 0.011, bMain);
      addMuzzleBrake(gunGroup, zTip, 0.022, st === "ash12" ? 0.022 : 0.015, st === "ash12" ? "brake" : "birdcage");
      addErgoGrip(gunGroup, 0, -0.064, -0.04, 0x1e293b, 0x334155, 0.16, 0.094);
    } else {
      // M4 / HK416 / SCAR / MCX / Bren2 / T91 / T112 / QBZ191 / G36 / FAL / G3 / HK417 / XM7 / M14
      const upperH = isScar ? 0.054 : 0.042;
      const upperY = isScar ? 0.034 : 0.030;
      addBox(gunGroup, 0.052, upperH, 0.27, bMain, [0, upperY, -0.05], { metalness: 0.58, roughness: 0.36 });
      addBox(gunGroup, 0.042, 0.012, 0.26, bMain, [0, upperY + upperH * 0.5 + 0.003, -0.05], { metalness: 0.62, roughness: 0.32 });
      addBox(gunGroup, 0.048, 0.034, 0.25, bDark, [0, -0.008, -0.05], { metalness: 0.48, roughness: 0.48 });
      // 擴口彈匣井（Magwell）
      addBox(gunGroup, 0.046, 0.032, 0.076, bDark, [0, -0.034, -0.14], { metalness: 0.50 });
      addBox(gunGroup, 0.050, 0.009, 0.082, 0x1e293b, [0, -0.049, -0.14], { metalness: 0.62 });
      addReceiverDetails(gunGroup, 0.026, 0.028, -0.008, -0.075, { isAr: !isScar && st !== "g36" && st !== "fal" && st !== "g3" && st !== "m14" });

      const hgLen = (st === "t112" || st === "mcx" || st === "xm7" || st === "hk417") ? 0.24 : 0.20;
      const hgStyle = (st === "m4" || st === "hk416" || st === "scar" || st === "scar_h") ? "quad" : "mlok";
      addSculptedHandguard(gunGroup, -0.18 - hgLen, -0.18, 0.018, 0.048, 0.056, fMain, bDark, hgStyle);

      if (st === "g36") {
        addBox(gunGroup, 0.032, 0.016, 0.24, bMain, [0, 0.084, -0.08], { roughness: 0.65 });
        addBox(gunGroup, 0.024, 0.032, 0.020, bMain, [0, 0.064, 0.02]);
        addBox(gunGroup, 0.024, 0.032, 0.020, bMain, [0, 0.064, -0.18]);
      } else {
        addRail(gunGroup, -0.17 - hgLen, 0.07, isScar ? 0.062 : 0.054, 0.024);
      }

      addBarrelTube(gunGroup, zTip, -0.17 - hgLen, 0.020, isStraightBr ? 0.012 : 0.011, 0x334155);
      addGasBlockAndTube(gunGroup, -0.19 - hgLen, -0.18, 0.020, 0x1e293b, 0x64748b);
      addMuzzleBrake(gunGroup, zTip, 0.020, isStraightBr ? 0.016 : 0.015, isStraightBr ? "brake" : "birdcage");

      const stkStyle = isScar ? "scar" : (st === "fal" ? "fal" : (st === "g3" || st === "m14" ? "wood" : "crane"));
      addDetailedStock(gunGroup, stkStyle, isScar ? fMain : fDark, bDark, 0.08);
      addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.096);
    }

    addTriggerGuard(gunGroup, isBullpup ? -0.10 : -0.01, -0.024);
    const rfBoltZ = isBullpup ? 0.06 : -0.075;
    const rfBoltX = st === "ash12" ? 0.031 : 0.024;
    addBox(boltGroup, 0.014, 0.020, 0.062, 0xcbd5e1, [rfBoltX, 0.028, rfBoltZ], { metalness: 0.88, roughness: 0.18 });
    // 拉機柄（左側前拉或後方 T 型拉柄）
    addBox(boltGroup, 0.030, 0.009, 0.013, 0x94a3b8, [-0.034, 0.036, isBullpup ? -0.14 : -0.05], { metalness: 0.78 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      const frontZ = isBullpup ? -0.32 : -0.39;
      addFrontSightPost(gunGroup, ironSightY, frontZ, 0x334155, acc, (st === "m4" || st === "t91" || isAk) ? "a2" : "hood");
    }

    const magTiltZ = st === "an94" ? 0.26 : 0;
    addRealisticMag(magGroup, 0.032, isStraightBr ? 0.120 : 0.142, 0.062, mCol, {
      curved: !isStraightBr,
      tiltZ: magTiltZ,
      ribColor: isAk ? 0x1e293b : 0x334155,
    });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);

    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(rfBoltX + 0.008, 0.028, rfBoltZ);
  }

  if (equippedMods?.optic && modelId !== "rocket" && modelId !== "gl" && !THROWABLE_IDS.has(modelId)) {
    const oSpec = getAttachment3DSpec(equippedMods.optic);
    const optH = oSpec?.shape === "mini" ? 0.020 : 0.030;
    ironSightY = (topCoverPivot ? 0.070 : topY) + optH;
  }

  const finalTip = addAttachments3D(gunGroup, magGroup, modelId, rawWeaponId, equippedMods, zTip, topY, topCoverPivot) ?? zTip;
  muzzleAnchor.position.set(0, 0.022, finalTip - 0.02);
  flashMesh.position.copy(muzzleAnchor.position);
  gunGroup.add(muzzleAnchor);
  gunGroup.add(ejectAnchor);
  gunGroup.add(flashMesh);

  const leftHandData = buildArticulatedLeftHand(gunGroup);
  if (modelId === "shotgun") {
    addCylinder(leftHandData.shellHolder, 0.009, 0.009, 0.048, 8, 0xef4444, [0, 0.024, -0.015], { roughness: 0.40 }, [Math.PI / 2, 0, 0]);
    addCylinder(leftHandData.shellHolder, 0.0095, 0.0095, 0.016, 8, 0xfacc15, [0, 0.024, 0.016], { metalness: 0.85 }, [Math.PI / 2, 0, 0]);

    // 2×2 四發競技快裝彈束（Quad-load）
    [
      [-0.012, 0.022, -0.024],
      [0.012, 0.022, -0.024],
      [-0.012, 0.022, 0.028],
      [0.012, 0.022, 0.028],
    ].forEach(([qx, qy, qz]) => {
      addCylinder(leftHandData.quadShellHolder, 0.0085, 0.0085, 0.044, 6, 0xef4444, [qx, qy, qz - 0.006], { roughness: 0.38 }, [Math.PI / 2, 0, 0]);
      addCylinder(leftHandData.quadShellHolder, 0.009, 0.009, 0.014, 6, 0xfacc15, [qx, qy, qz + 0.020], { metalness: 0.88 }, [Math.PI / 2, 0, 0]);
    });
  } else if (modelId === "gl") {
    addCylinder(leftHandData.shellHolder, 0.018, 0.018, 0.072, 10, up === "R07" ? 0x4d7c0f : 0xeab308, [0, 0.026, -0.01], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
  } else if (modelId === "rocket") {
    if (isFrontLoadRocket) {
      addCylinder(leftHandData.shellHolder, 0.012, 0.050, 0.14, 10, 0x3f6212, [0, 0.026, -0.03], { roughness: 0.55 }, [-Math.PI / 2, 0, 0]);
    } else {
      addCylinder(leftHandData.shellHolder, 0.030, 0.030, 0.15, 10, 0x4d7c0f, [0, 0.026, -0.02], { roughness: 0.60 }, [Math.PI / 2, 0, 0]);
    }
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
    beltLinks,
    glCylinderPivot,
    glCylinderGroup,
    glBarrelPivot,
    warheadMesh,
    muzzleAnchor,
    ejectAnchor,
    flashMesh,
    leftHandData,
    anchors: { restHand, magAnchor, boltAnchor, shoulderPos, hasMag, topMag },
    ironSightY,
    recoilProfile,
    isPump: isPumpShotgunId(modelId, rawWeaponId, rt),
    isSidearmGl: SIDEARM_GL_IDS.has(up),
    isSideOpenGl: up === "P14" || up === "R03",
    isFrontLoadRocket,
    reloadType: rt,
    modelId,
  };
}

function getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const uidKey = rawWeaponId || modelId;
  const rt = resolveReloadType(modelId, uidKey, reloadType);
  const key = `v11bb2_${modelId}__${uidKey}__${rt}__${makeModSignature(equippedMods)}`;
  if (rigCache.has(key)) return { key, rig: rigCache.get(key) };

  if (rigCache.size >= MAX_RIG_CACHE) {
    const oldestKey = rigCache.keys().next().value;
    if (oldestKey) rigCache.delete(oldestKey);
  }
  const rig = createWeaponRig(modelId, uidKey, rt, equippedMods);
  rigCache.set(key, rig);
  return { key, rig };
}

function triggerStagedReloadAudio(rig, prog, reloadSessionKey, pumpReloadActive, reloadVariant = 1) {
  if (pumpReloadActive) return;
  if (reloadAudioState.key !== reloadSessionKey) {
    reloadAudioState.key = reloadSessionKey;
    reloadAudioState.s1 = false;
    reloadAudioState.s2 = false;
    reloadAudioState.s3 = false;
    reloadAudioState.s4 = false;
    reloadAudioState.s5 = false;
  }

  const rt = rig.reloadType || "mag";

  if (rt === "belt_lmg") {
    if (!reloadAudioState.s1 && prog >= 0.04) { reloadAudioState.s1 = true; playReloadStage("lmg_cover_open"); }
    if (!reloadAudioState.s2 && prog >= 0.22) { reloadAudioState.s2 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s3 && prog >= 0.46) { reloadAudioState.s3 = true; playReloadStage("lmg_belt_feed"); }
    if (!reloadAudioState.s4 && prog >= 0.72) { reloadAudioState.s4 = true; playReloadStage("lmg_cover_close"); }
    if (!reloadAudioState.s5 && prog >= 0.84) { reloadAudioState.s5 = true; playReloadStage("lmg_bolt_rack"); }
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

  if (reloadVariant === 2) {
    if (!reloadAudioState.s1 && prog >= 0.09) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s2 && prog >= 0.54) { reloadAudioState.s2 = true; playReloadStage("mag_in"); }
    if (!reloadAudioState.s3 && prog >= 0.68) {
      reloadAudioState.s3 = true;
      playReloadStage(rig.modelId === "pistol" ? "slide_rack" : "bolt_rack");
    }
    return;
  }

  if (reloadVariant === 3) {
    if (!reloadAudioState.s1 && prog >= 0.12) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s2 && prog >= 0.52) { reloadAudioState.s2 = true; playReloadStage("mag_in"); }
    if (!reloadAudioState.s3 && prog >= 0.74) {
      reloadAudioState.s3 = true;
      playReloadStage(rig.modelId === "pistol" ? "slide_rack" : "bolt_rack");
    }
    return;
  }

  if (!reloadAudioState.s1 && prog >= 0.14) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
  if (!reloadAudioState.s2 && prog >= 0.64) { reloadAudioState.s2 = true; playReloadStage("mag_in"); }
  if (!reloadAudioState.s3 && prog >= 0.78) {
    reloadAudioState.s3 = true;
    playReloadStage(rig.modelId === "pistol" ? "slide_rack" : "bolt_rack");
  }
}

function applyReloadAnimation(rig, reloadProg, now, opts = {}) {
  const {
    gunGroup, magGroup, pumpGroup, boltGroup, topCoverPivot, beltGroup, beltLinks,
    glCylinderPivot, glCylinderGroup, glBarrelPivot, warheadMesh,
    leftHandData, anchors, isPump, reloadType, modelId, isFrontLoadRocket,
  } = rig;
  const {
    reloadStartAt = 0,
    pumpReloadActive = false,
    pumpNextShellAt = 0,
    pumpShellIntervalMs = 480,
    glCylinderAngle = 0,
    reloadVariant = 1,
    quadLoadActive = false,
    quadPoseBlend = 0,
  } = opts;
  const p = clamp01(reloadProg);
  const lh = leftHandData.handGroup;
  const rest = anchors.restHand;
  const magA = anchors.magAnchor;
  const boltA = anchors.boltAnchor;

  leftHandData.shellHolder.visible = false;
  if (leftHandData.quadShellHolder) leftHandData.quadShellHolder.visible = false;
  magGroup.visible = true;
  magGroup.position.copy(magA);
  magGroup.rotation.set(0, 0, 0);
  boltGroup.position.set(0, 0, 0);
  pumpGroup.position.set(0, 0, 0);
  if (topCoverPivot) topCoverPivot.rotation.set(0, 0, 0);
  if (beltGroup) {
    beltGroup.visible = true;
    beltGroup.position.set(0, 0, 0);
    beltGroup.rotation.set(0, 0, 0);
  }
  if (beltLinks) {
    for (let i = 0; i < beltLinks.length; i++) {
      positionBeltLink(beltLinks[i], i / (beltLinks.length - 1), 0);
    }
  }
  if (glCylinderPivot) { glCylinderPivot.position.set(0, 0.016, -0.14); glCylinderPivot.rotation.set(0, 0, 0); }
  if (glBarrelPivot) glBarrelPivot.rotation.set(0, 0, 0);
  if (warheadMesh) warheadMesh.visible = p >= 0.76;

  let gunShiftX = 0;
  let gunDipY = 0;
  let gunShiftZ = 0;
  let gunRotX = 0;
  let gunRotZ = 0;
  let gunRotY = 0;
  let hx = rest.x, hy = rest.y, hz = rest.z;

  if (reloadType === "belt_lmg" && topCoverPivot) {
    const hold = p < 0.12 ? p / 0.12 : (p > 0.92 ? (1 - p) / 0.08 : 1);
    const slamKick = (p >= 0.74 && p <= 0.82) ? Math.sin(((p - 0.74) / 0.08) * Math.PI) : 0;
    const rackKick = (p >= 0.84 && p <= 0.94) ? Math.sin(((p - 0.84) / 0.10) * Math.PI) : 0;

    gunDipY = -hold * 0.052 - slamKick * 0.025;
    gunRotX = hold * 0.16 - slamKick * 0.10;
    gunRotZ = hold * 0.22 - rackKick * 0.08;
    gunRotY = hold * 0.15;

    let coverOpen = 0;
    if (p < 0.20) coverOpen = clamp01((p - 0.03) / 0.15);
    else if (p < 0.68) coverOpen = 1;
    else if (p < 0.82) coverOpen = 1 - Math.pow(clamp01((p - 0.68) / 0.14), 2);
    topCoverPivot.rotation.x = -coverOpen * 1.18;

    if (p >= 0.20 && p < 0.34) {
      const t = (p - 0.20) / 0.14;
      magGroup.position.set(magA.x, magA.y - t * 0.24, magA.z);
    } else if (p >= 0.34 && p < 0.38) {
      magGroup.visible = false;
    } else if (p >= 0.38 && p < 0.50) {
      const t = 1 - Math.pow(1 - (p - 0.38) / 0.12, 2);
      magGroup.position.set(magA.x, magA.y - (1 - t) * 0.24, magA.z);
    }

    if (beltGroup) {
      if (p < 0.48) {
        beltGroup.visible = false;
      } else if (p < 0.68) {
        const ft = 1 - Math.pow(1 - (p - 0.48) / 0.20, 2);
        beltGroup.visible = true;
        beltGroup.position.set(lerp(-0.08, 0, ft), lerp(-0.11, 0, ft), 0);
        beltGroup.rotation.set(0, 0, lerp(0.72, 0, ft));
      } else {
        beltGroup.visible = true;
        beltGroup.position.set(0, 0, 0);
        beltGroup.rotation.set(0, 0, 0);
      }
    }

    if (p < 0.20) {
      const t = p / 0.20;
      hx = lerp(rest.x, -0.02, t);
      hy = lerp(rest.y, 0.14, t);
      hz = lerp(rest.z, -0.04, t);
    } else if (p < 0.36) {
      const t = (p - 0.20) / 0.16;
      hx = lerp(-0.02, magA.x - 0.03, t);
      hy = lerp(0.14, magA.y - 0.20, t);
      hz = lerp(-0.04, magA.z, t);
    } else if (p < 0.50) {
      const t = (p - 0.36) / 0.14;
      hx = lerp(magA.x - 0.03, -0.085, t);
      hy = lerp(magA.y - 0.20, -0.03, t);
      hz = lerp(magA.z, -0.115, t);
    } else if (p < 0.68) {
      const t = 1 - Math.pow(1 - (p - 0.50) / 0.18, 2);
      hx = lerp(-0.085, 0.012, t);
      hy = lerp(-0.03, 0.072, t);
      hz = -0.115;
    } else if (p < 0.82) {
      const t = (p - 0.68) / 0.14;
      hx = lerp(0.012, -0.01, t);
      hy = lerp(0.17, 0.07, t);
      hz = lerp(-0.08, -0.02, t);
    } else if (p < 0.94) {
      const pull = Math.sin(((p - 0.82) / 0.12) * Math.PI);
      boltGroup.position.z = pull * 0.085;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.085;
    } else {
      const t = (p - 0.94) / 0.06;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  } else if (reloadType === "revolver_gl" && glCylinderPivot) {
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

    glCylinderPivot.position.set(-openAmt * 0.068, 0.012 - openAmt * 0.012, -0.14);
    glCylinderPivot.rotation.y = openAmt * 0.42;
    if (glCylinderGroup) glCylinderGroup.rotation.z = glCylinderAngle + sub * (Math.PI / 3);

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

    if (rig.isSideOpenGl) glBarrelPivot.rotation.y = openAmt * 0.72;
    else glBarrelPivot.rotation.x = -openAmt * 0.68;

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
    const elapsed = reloadStartAt > 0 ? Math.max(0, now - reloadStartAt) : 240;
    const tiltIn = clamp01(elapsed / 140);
    const interval = Math.max(150, pumpShellIntervalMs || 480);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);

    const insertKick = sub >= 0.80 ? Math.sin(((sub - 0.80) / 0.20) * Math.PI) * 0.016 : 0;
    const sShiftX = 0;
    const sDipY = -tiltIn * 0.045 + insertKick;
    const sRotX = tiltIn * 0.18 + insertKick * 2.2;
    const sRotZ = tiltIn * 0.36;
    const sRotY = tiltIn * 0.18;

    let shx = -0.01, shy = -0.14, shz = -0.07;
    if (sub < 0.24) {
      const t = sub / 0.24;
      shx = lerp(-0.01, -0.05, t);
      shy = lerp(-0.14, -0.23, t);
      shz = lerp(-0.07, -0.03, t);
    } else if (sub < 0.84) {
      const t = (sub - 0.24) / 0.60;
      const ease = 1 - Math.pow(1 - t, 2);
      shx = lerp(-0.05, 0.0, ease);
      shy = lerp(-0.23, -0.032, ease);
      shz = lerp(-0.03, -0.085, ease);
    } else {
      const t = (sub - 0.84) / 0.16;
      shx = lerp(0.0, -0.01, t);
      shy = lerp(-0.032, -0.14, t);
      shz = lerp(-0.085, -0.07, t);
    }

    const qb = modelId === "shotgun" ? clamp01(quadPoseBlend) : 0;
    if (qb > 0.005) {
      const p1 = (sub >= 0.08 && sub <= 0.48) ? Math.sin(((sub - 0.08) / 0.40) * Math.PI) : 0;
      const p2 = (sub >= 0.48 && sub <= 0.90) ? Math.sin(((sub - 0.48) / 0.42) * Math.PI) : 0;
      const shove = Math.max(p1, p2);
      const kick = shove * 0.020;

      const qShiftX = -tiltIn * 0.052;
      const qDipY = -tiltIn * 0.026 + kick;
      const qRotX = tiltIn * 0.22 + kick * 2.1;
      const qRotZ = tiltIn * 0.68 + shove * 0.06;
      const qRotY = tiltIn * 0.26;

      const qhx = lerp(-0.055, 0.004, shove);
      const qhy = lerp(-0.195, -0.028, shove);
      const qhz = lerp(-0.032, -0.092, shove);

      gunShiftX = lerp(sShiftX, qShiftX, qb);
      gunDipY = lerp(sDipY, qDipY, qb);
      gunRotX = lerp(sRotX, qRotX, qb);
      gunRotZ = lerp(sRotZ, qRotZ, qb);
      gunRotY = lerp(sRotY, qRotY, qb);
      hx = lerp(shx, qhx, qb);
      hy = lerp(shy, qhy, qb);
      hz = lerp(shz, qhz, qb);
    } else {
      gunShiftX = sShiftX;
      gunDipY = sDipY;
      gunRotX = sRotX;
      gunRotZ = sRotZ;
      gunRotY = sRotY;
      hx = shx;
      hy = shy;
      hz = shz;
    }

    if (quadLoadActive && modelId === "shotgun") {
      if (leftHandData.quadShellHolder) leftHandData.quadShellHolder.visible = sub < 0.50;
      leftHandData.shellHolder.visible = sub >= 0.50 && sub < 0.90;
    } else {
      leftHandData.shellHolder.visible = sub > 0.12 && sub < 0.84;
    }
  } else if (modelId === "rocket") {
    const wave = Math.sin(p * Math.PI);
    gunDipY = -wave * 0.05;
    gunRotX = wave * 0.14;
    gunRotZ = wave * 0.20;

    if (isFrontLoadRocket) {
      if (p < 0.22) {
        const t = p / 0.22;
        hx = lerp(rest.x, -0.02, t);
        hy = lerp(rest.y, 0.01, t);
        hz = lerp(rest.z, -0.66, t);
      } else if (p < 0.78) {
        const t = 1 - Math.pow(1 - (p - 0.22) / 0.56, 2);
        hx = lerp(-0.02, 0.0, t);
        hy = lerp(0.01, 0.004, t);
        hz = lerp(-0.66, -0.49, t);
        leftHandData.shellHolder.visible = t < 0.90;
      } else {
        const t = (p - 0.78) / 0.22;
        hx = lerp(0.0, rest.x, t);
        hy = lerp(0.004, rest.y, t);
        hz = lerp(-0.49, rest.z, t);
      }
    } else {
      if (p < 0.22) {
        const t = p / 0.22;
        hx = lerp(rest.x, -0.02, t);
        hy = lerp(rest.y, 0.01, t);
        hz = lerp(rest.z, 0.34, t);
      } else if (p < 0.78) {
        const t = 1 - Math.pow(1 - (p - 0.22) / 0.56, 2);
        hx = lerp(-0.02, 0.0, t);
        hy = lerp(0.01, 0.004, t);
        hz = lerp(0.34, 0.14, t);
        leftHandData.shellHolder.visible = t < 0.90;
      } else {
        const t = (p - 0.78) / 0.22;
        hx = lerp(0.0, rest.x, t);
        hy = lerp(0.004, rest.y, t);
        hz = lerp(0.14, rest.z, t);
      }
    }
  } else if (reloadVariant === 2) {
    // 第 2 種換彈變體（30%）：戰術高抬側翻甩匣＋拍擊機匣快換
    const hold = p < 0.10 ? p / 0.10 : (p > 0.88 ? (1 - p) / 0.12 : 1);
    const flick = (p >= 0.08 && p <= 0.26) ? Math.sin(((p - 0.08) / 0.18) * Math.PI) : 0;
    const slap = (p >= 0.64 && p <= 0.80) ? Math.sin(((p - 0.64) / 0.16) * Math.PI) : 0;

    gunShiftX = -hold * 0.052 + flick * 0.024;
    gunDipY = hold * 0.028 - flick * 0.030 + slap * 0.026;
    gunRotX = hold * 0.28 - flick * 0.16 + slap * 0.14;
    gunRotZ = -hold * 0.42 + flick * 0.58 + slap * 0.18;
    gunRotY = hold * 0.34 - flick * 0.18;

    const dir = anchors.topMag ? 1 : -1;
    if (p < 0.08) {
      const t = p / 0.08;
      hx = lerp(rest.x, magA.x - 0.02, t);
      hy = lerp(rest.y, magA.y - 0.04, t);
      hz = lerp(rest.z, magA.z, t);
    } else if (p < 0.28) {
      const t = (p - 0.08) / 0.20;
      magGroup.position.set(magA.x + t * 0.14, magA.y + dir * t * 0.28, magA.z + t * 0.06);
      magGroup.rotation.set(t * 0.85, 0, -t * 1.15);
      hx = lerp(magA.x - 0.02, magA.x - 0.07, t);
      hy = lerp(magA.y - 0.04, magA.y + dir * 0.24, t);
      hz = magA.z + 0.04;
    } else if (p < 0.36) {
      magGroup.visible = false;
      hx = magA.x - 0.07;
      hy = magA.y + dir * 0.26;
      hz = magA.z + 0.05;
    } else if (p < 0.58) {
      const t = (p - 0.36) / 0.22;
      const ease = 1 - Math.pow(1 - t, 3);
      const moveY = dir * (1 - ease) * 0.26;
      magGroup.position.set(magA.x - (1 - ease) * 0.03, magA.y + moveY, magA.z + (1 - ease) * 0.03);
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + (1 - ease) * 0.03;
    } else if (p < 0.80) {
      const st = (p - 0.58) / 0.22;
      const strike = Math.sin(st * Math.PI);
      boltGroup.position.z = strike * 0.065;
      hx = lerp(magA.x - 0.02, boltA.x - 0.03 + strike * 0.05, Math.min(1, st * 1.8));
      hy = lerp(magA.y, boltA.y + 0.015, Math.min(1, st * 1.8));
      hz = lerp(magA.z, boltA.z + strike * 0.03, Math.min(1, st * 1.8));
    } else {
      const t = (p - 0.80) / 0.20;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  } else if (reloadVariant === 3) {
    // 第 3 種換彈變體（30%）：近戰側傾撞匣快換（新匣前撞飛空匣＋俐落上推＋拉柄）
    const hold = p < 0.12 ? p / 0.12 : (p > 0.88 ? (1 - p) / 0.12 : 1);
    const bump = (p >= 0.12 && p <= 0.30) ? Math.sin(((p - 0.12) / 0.18) * Math.PI) : 0;
    const seat = (p >= 0.50 && p <= 0.64) ? Math.sin(((p - 0.50) / 0.14) * Math.PI) : 0;
    const rack = (p >= 0.72 && p <= 0.88) ? Math.sin(((p - 0.72) / 0.16) * Math.PI) : 0;

    gunShiftX = -hold * 0.038;
    gunDipY = -hold * 0.024 + seat * 0.026 - bump * 0.012;
    gunShiftZ = hold * 0.036 + rack * 0.018;
    gunRotX = hold * 0.09 + seat * 0.11 - bump * 0.08;
    gunRotY = -hold * 0.20 + rack * 0.10;
    gunRotZ = hold * 0.54 + bump * 0.14 - seat * 0.10;

    const dir = anchors.topMag ? 1 : -1;
    if (p < 0.12) {
      const t = p / 0.12;
      hx = lerp(rest.x, magA.x - 0.04, t);
      hy = lerp(rest.y, magA.y + dir * 0.14, t);
      hz = lerp(rest.z, magA.z + 0.05, t);
    } else if (p < 0.32) {
      const t = (p - 0.12) / 0.20;
      magGroup.position.set(magA.x - t * 0.06, magA.y + dir * t * 0.24, magA.z - t * 0.16);
      magGroup.rotation.set(-t * 1.05, 0, t * 0.55);
      hx = lerp(magA.x - 0.04, magA.x - 0.01, t);
      hy = lerp(magA.y + dir * 0.14, magA.y + dir * 0.20, Math.sin(t * Math.PI));
      hz = lerp(magA.z + 0.05, magA.z - 0.04, t);
    } else if (p < 0.38) {
      magGroup.visible = false;
      hx = magA.x - 0.02;
      hy = magA.y + dir * 0.22;
      hz = magA.z;
    } else if (p < 0.60) {
      const t = (p - 0.38) / 0.22;
      const ease = 1 - Math.pow(1 - t, 3);
      const moveY = dir * (1 - ease) * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z);
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z;
    } else if (p < 0.72) {
      const t = (p - 0.60) / 0.12;
      hx = lerp(magA.x - 0.02, boltA.x, t);
      hy = lerp(magA.y, boltA.y - 0.01, t);
      hz = lerp(magA.z, boltA.z, t);
    } else if (p < 0.88) {
      const pull = Math.sin(((p - 0.72) / 0.16) * Math.PI);
      boltGroup.position.z = pull * 0.080;
      hx = boltA.x;
      hy = boltA.y - 0.01;
      hz = boltA.z + pull * 0.080;
    } else {
      const t = (p - 0.88) / 0.12;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y - 0.01, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  } else {
    // 第 1 種標準換彈動作（40%）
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

  gunGroup.position.x += gunShiftX;
  gunGroup.position.y += gunDipY;
  gunGroup.position.z += gunShiftZ;
  gunGroup.rotation.x += gunRotX;
  gunGroup.rotation.y += gunRotY;
  gunGroup.rotation.z += gunRotZ;

  lh.visible = true;
  leftHandData.armGroup.visible = true;
  lh.position.set(hx, hy, hz);
  updateLeftForearm(leftHandData, lh.position, anchors.shoulderPos);
}

// ── 3D 閒置觀賞槍枝姿勢（抬槍靠中 → 左側機匣端詳 → 翻轉右側拋殼口端詳 → 回正） ──
function computeInspect3DOffset(prog) {
  const p = clamp01(prog);
  if (p <= 0 || p >= 1) return { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };
  if (p < 0.22) {
    const t = 1 - Math.pow(1 - p / 0.22, 2);
    return { x: -0.075 * t, y: 0.048 * t, z: 0.055 * t, rx: 0.12 * t, ry: 0.56 * t, rz: -0.22 * t };
  }
  if (p < 0.48) {
    const t = (p - 0.22) / 0.26;
    const bob = Math.sin(t * Math.PI);
    return { x: -0.075 - 0.008 * bob, y: 0.048 + 0.008 * bob, z: 0.055, rx: 0.12 + 0.05 * bob, ry: 0.56 + 0.12 * bob, rz: -0.22 - 0.06 * bob };
  }
  if (p < 0.80) {
    const t = (p - 0.48) / 0.32;
    const s = t * t * (3 - 2 * t);
    return {
      x: lerp(-0.075, -0.048, s),
      y: lerp(0.048, 0.036, s),
      z: lerp(0.055, 0.042, s),
      rx: lerp(0.12, 0.18, s),
      ry: lerp(0.56, -0.44, s),
      rz: lerp(-0.22, 0.36, s),
    };
  }
  const t = (p - 0.80) / 0.20;
  const e = 1 - t * t;
  return { x: -0.048 * e, y: 0.036 * e, z: 0.042 * e, rx: 0.18 * e, ry: -0.44 * e, rz: 0.36 * e };
}

export function updateAndRenderWeapon3D({
  cw, ch, dt = 0.016, now, modelId, rawWeaponId = "", reloadType = "",
  reloadVariant = 1, quadLoadActive = false,
  inspectUntil = 0, inspectStartAt = 0, inspectProg = 0, isInspecting = false,
  equippedMods = null, zoom = 1,
  ironSight = false, vrMode = false,
  reloadingUntil = 0, reloadMs = 1500, reloadStartAt = 0,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480,
  equipUntil = 0, equipMs = 600,
  actionHide = 0, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, recoil = 0,
  flashActive = false, flashStyle = "tactical", pumpSlide = 0,
  glCylinderAngle = 0, beltFeedPhase = 0,
  pendingShells3D = null,
}) {
  void inspectUntil;
  void inspectStartAt;
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) {
    return { rendered: false, muzzleScreen: null, ejectScreen: null };
  }

  const { vmRoot } = getScene3D();
  const safeDt = Math.min(0.08, Math.max(0.001, Number.isFinite(dt) ? dt : 0.016));
  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  const isEquipping = equipUntil > now && equipMs > 0;

  // 平滑四發快裝過渡權重：防止四發裝完切單發瞬間姿勢跳幀
  if (isReloading && modelId === "shotgun") {
    const targetQuad = quadLoadActive ? 1 : 0;
    quadBlend += (targetQuad - quadBlend) * Math.min(1, safeDt * (quadLoadActive ? 14 : 9.5));
    if (quadBlend < 0.004) quadBlend = 0;
    if (quadBlend > 0.996) quadBlend = 1;
  } else {
    quadBlend = 0;
  }

  const rec = clamp01(recoil);
  if (rec > 0.55 && lastShotRec <= 0.55) {
    shotRollSign = -shotRollSign;
    if (modelId === "rocket") rocketFiredHideWarhead = true;
  }
  if (modelId === "rocket") {
    if (isReloading) {
      const totalDur = reloadStartAt > 0 && reloadingUntil > reloadStartAt ? (reloadingUntil - reloadStartAt) : reloadMs;
      const prog = reloadStartAt > 0 ? clamp01((now - reloadStartAt) / Math.max(1, totalDur)) : clamp01(1 - (reloadingUntil - now) / Math.max(1, reloadMs));
      if (prog >= 0.76) rocketFiredHideWarhead = false;
    }
  } else {
    rocketFiredHideWarhead = false;
  }
  lastShotRec = rec;

  if (wasPumpReloading && !pumpReloadActive && (modelId === "shotgun" || reloadType === "pump_gl")) {
    postPumpRackUntil = now + 260;
  }
  wasPumpReloading = Boolean(pumpReloadActive && isReloading);

  const canSight = !hidden && !isReloading && !isEquipping && actionHide < 0.2
    && !THROWABLE_IDS.has(modelId) && !riotActive;
  const isIronMode = Boolean(ironSight || (zoom > 1.01 && zoom < 1.5));
  const wantAds = canSight && zoom >= 1.5 && !isIronMode;
  const wantIron = canSight && isIronMode;

  adsBlend += ((wantAds ? 1 : 0) - adsBlend) * Math.min(1, safeDt * (wantAds ? 11.5 : 13.5));
  if (adsBlend < 0.004) adsBlend = 0;
  if (adsBlend > 0.996) adsBlend = 1;
  const adsEase = adsBlend * adsBlend * (3 - 2 * adsBlend);

  ironBlend += ((wantIron ? 1 : 0) - ironBlend) * Math.min(1, safeDt * (wantIron ? 13.0 : 14.5));
  if (ironBlend < 0.004) ironBlend = 0;
  if (ironBlend > 0.996) ironBlend = 1;
  const ironEase = ironBlend * ironBlend * (3 - 2 * ironBlend);

  const scopeEl = document.getElementById("scope-overlay");
  if (scopeEl) {
    if (zoom >= 1.5 && !isIronMode && !hidden) {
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
    if (Array.isArray(pendingShells3D) && pendingShells3D.length > 0) {
      pendingShells3D.length = 0;
    }
    stepShells3D(safeDt);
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
  const vrScale = vrMode ? 0.88 : 1.0;

  const hipX = vrMode
    ? (riotActive ? 0.175 : 0.145)
    : (isLandscape ? (riotActive ? 0.30 : 0.27) : (riotActive ? 0.25 : 0.21));
  const hipY = vrMode
    ? (riotActive ? -0.22 : -0.20)
    : (isLandscape ? (riotActive ? -0.22 : -0.21) : (riotActive ? -0.25 : -0.24));
  const hipZ = vrMode
    ? -0.60
    : (isLandscape ? -0.52 : -0.56);

  // 機械瞄準舉槍位置：手槍直接以 3D 三點夜光準星對齊畫面中央；長槍置中托底銜接 2D 立體覘孔
  const isPistolIron = modelId === "pistol";
  const ironTargetY = isPistolIron
    ? -(rig.ironSightY || 0.056) * vrScale
    : -(rig.ironSightY || 0.078) * vrScale - 0.055;
  const ironTargetZ = isPistolIron
    ? (vrMode ? -0.42 : (isLandscape ? -0.34 : -0.38))
    : (vrMode ? -0.50 : (isLandscape ? -0.40 : -0.44));

  const combinedEase = Math.max(adsEase, ironEase);
  let baseX = lerp(hipX, 0.0, combinedEase);
  let baseY = adsEase >= ironEase
    ? lerp(hipY, -0.095, adsEase)
    : lerp(hipY, ironTargetY, ironEase);
  let baseZ = adsEase >= ironEase
    ? lerp(hipZ, -0.34, adsEase)
    : lerp(hipZ, ironTargetZ, ironEase);

  const tSec = now * 0.0022;
  const rawSway = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
  const sw = rawSway * (1 - combinedEase * 0.60);
  const swayX = Math.cos(tSec) * 0.006 * sw;
  const swayY = Math.sin(tSec * 2) * 0.006 * sw;

  // 殘血／重傷雙頻手部與槍身顫抖
  const tremorIntensity = clamp01((rawSway - 1.18) / 0.85);
  const tFast = now * 0.001;
  const tremScale = (1 - combinedEase * 0.32) * tremorIntensity;
  const tremX = tremScale > 0 ? (Math.sin(tFast * 8.4) * 0.55 + Math.cos(tFast * 19.3) * 0.45) * 0.011 * tremScale : 0;
  const tremY = tremScale > 0 ? (Math.cos(tFast * 6.9) * 0.55 + Math.sin(tFast * 16.7) * 0.45) * 0.009 * tremScale : 0;
  const tremPitch = tremScale > 0 ? Math.sin(tFast * 12.1) * 0.022 * tremScale : 0;
  const tremYaw = tremScale > 0 ? Math.cos(tFast * 10.6) * 0.018 * tremScale : 0;
  const tremRoll = tremScale > 0 ? Math.sin(tFast * 14.3) * 0.036 * tremScale : 0;

  let equipDipY = 0;
  let equipRotX = 0;
  if (isEquipping) {
    const ep = clamp01(1 - (equipUntil - now) / equipMs);
    const ease = 1 - Math.pow(1 - ep, 3);
    equipDipY = -(1 - ease) * 0.26;
    equipRotX = -(1 - ease) * 0.55;
  }

  // BattleBit 風格動態後座：依槍種與已裝配配件即時計算後坐位移、槍口上揚與俐落微滾轉
  const rp = rig.recoilProfile || { kickZ: 0.068, pitchUp: 0.125, rollSnap: 0.042, boltTravel: 0.058 };
  const ironRecDamp = 1 - ironEase * 0.40;
  const recEase = Math.pow(rec, 0.85);
  const recZ = recEase * rp.kickZ * 0.72 * ironRecDamp;
  const recPitch = recEase * rp.pitchUp * 0.78 * ironRecDamp;
  const recRoll = recEase * rp.rollSnap * shotRollSign * ironRecDamp;

  rig.root.position.set(
    (leftHand ? -1 : 1) * (baseX + swayX + tremX),
    baseY + swayY + tremY + equipDipY - actionHide * 0.32,
    baseZ + recZ
  );
  rig.root.scale.set((leftHand ? -1 : 1) * vrScale, vrScale, vrScale);

  const hipRotY = vrMode ? 0.16 : (isLandscape ? 0.12 : 0.10);
  rig.gunGroup.position.set(0, 0, 0);
  rig.gunGroup.rotation.set(
    lerp(0.04, 0.0, combinedEase) + equipRotX + recPitch + tremPitch - actionHide * 0.45,
    lerp(hipRotY, 0.0, combinedEase) + tremYaw,
    tremRoll + recRoll
  );

  const muzSpec = equippedMods?.muzzle ? getAttachment3DSpec(equippedMods.muzzle) : null;
  const isSupFlash = flashStyle === "suppressed" || Boolean(muzSpec?.silenced);
  rig.flashMesh.visible = Boolean(flashActive && !THROWABLE_IDS.has(modelId));
  if (rig.flashMesh.visible) {
    const fSc = (isSupFlash ? 0.36 : 0.96) * (1 - ironEase * 0.25);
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
    triggerStagedReloadAudio(rig, prog, sessionKey, pumpReloadActive, Number(reloadVariant || 1));
    applyReloadAnimation(rig, prog, now, {
      reloadStartAt,
      pumpReloadActive,
      pumpNextShellAt,
      pumpShellIntervalMs,
      glCylinderAngle,
      reloadVariant: Number(reloadVariant || 1),
      quadLoadActive: Boolean(quadLoadActive),
      quadPoseBlend: quadBlend,
    });
  } else {
    reloadAudioState.key = "";
    rig.magGroup.visible = true;
    rig.magGroup.position.copy(rig.anchors.magAnchor);
    rig.magGroup.rotation.set(0, 0, 0);
    if (rig.topCoverPivot) rig.topCoverPivot.rotation.set(0, 0, 0);

    if (rig.beltGroup) {
      rig.beltGroup.visible = true;
      rig.beltGroup.position.set(0, 0, 0);
      rig.beltGroup.rotation.set(0, 0, 0);
      if (rig.beltLinks && rig.beltLinks.length > 0) {
        const n = rig.beltLinks.length;
        const frac = ((beltFeedPhase % 1) + 1) % 1;
        for (let i = 0; i < n; i++) {
          const t = (i + frac) / n;
          const vib = rec > 0.08 ? Math.sin(now * 0.09 + i * 1.3) * rec : 0;
          positionBeltLink(rig.beltLinks[i], t, vib);
        }
      }
    }

    if (rig.glCylinderPivot) { rig.glCylinderPivot.position.set(0, 0.016, -0.14); rig.glCylinderPivot.rotation.set(0, 0, 0); }
    if (rig.glCylinderGroup) rig.glCylinderGroup.rotation.z = glCylinderAngle;
    if (rig.glBarrelPivot) rig.glBarrelPivot.rotation.set(0, 0, 0);
    if (rig.warheadMesh) rig.warheadMesh.visible = !rocketFiredHideWarhead;

    const postRackSlide = now < postPumpRackUntil
      ? Math.sin(clamp01(1 - (postPumpRackUntil - now) / 260) * Math.PI)
      : 0;
    const ps = rig.isPump ? clamp01(Math.max(pumpSlide, postRackSlide)) : 0;
    rig.pumpGroup.position.set(0, 0, ps * 0.085);
    rig.boltGroup.position.set(0, 0, Math.max(rec * (rp.boltTravel || 0.055), ps * 0.055));

    // 閒置觀賞槍枝動畫套用
    if (isInspecting && inspectProg > 0 && inspectProg < 1) {
      const ins = computeInspect3DOffset(inspectProg);
      rig.gunGroup.position.x += ins.x;
      rig.gunGroup.position.y += ins.y;
      rig.gunGroup.position.z += ins.z;
      rig.gunGroup.rotation.x += ins.rx;
      rig.gunGroup.rotation.y += ins.ry;
      rig.gunGroup.rotation.z += ins.rz;
    }

    const showLeft = !THROWABLE_IDS.has(modelId) && !((modelId === "pistol" || rig.isSidearmGl) && riotActive);
    rig.leftHandData.handGroup.visible = showLeft;
    rig.leftHandData.armGroup.visible = showLeft;
    rig.leftHandData.shellHolder.visible = false;
    if (rig.leftHandData.quadShellHolder) rig.leftHandData.quadShellHolder.visible = false;
    if (showLeft) {
      const r = rig.anchors.restHand;
      const handTremX = tremScale > 0 ? Math.sin(tFast * 21.5) * 0.004 * tremScale : 0;
      const handTremY = tremScale > 0 ? Math.cos(tFast * 18.2) * 0.004 * tremScale : 0;
      rig.leftHandData.handGroup.position.set(r.x + handTremX, r.y - ps * 0.008 + handTremY, r.z + ps * 0.085);
      updateLeftForearm(rig.leftHandData, rig.leftHandData.handGroup.position, rig.anchors.shoulderPos);
    }
  }

  rig.root.updateMatrixWorld(true);

  if (Array.isArray(pendingShells3D) && pendingShells3D.length > 0) {
    for (let i = 0; i < pendingShells3D.length; i++) {
      const sh = pendingShells3D[i];
      spawnShell3D({
        vmRoot,
        ejectAnchor: rig.ejectAnchor,
        modelId: sh.modelId || modelId,
        count: sh.count || 1,
        leftHand: Boolean(leftHand),
        vrMode: Boolean(vrMode),
        withBeltLink: Boolean(sh.withBeltLink),
      });
    }
    pendingShells3D.length = 0;
  }
  stepShells3D(safeDt);

  renderScene3D(cw, ch);

  rig.muzzleAnchor.getWorldPosition(_vWorld);
  const muzzleScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);
  rig.ejectAnchor.getWorldPosition(_vWorld);
  const ejectScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);

  return { rendered: true, muzzleScreen, ejectScreen };
}
