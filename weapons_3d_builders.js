// ==========================================================
// GLOBAL AR HUNT V11.5 - 第一人稱真 3D 寫實低多邊形全 110 支槍械與全 47 款實體配件建構器 (weapons_3d_builders.js)
// 1. 從 weapons_3d.js 模組化拆分：集中管理共用幾何快取 (UNIT_BOX / cylGeomCache)、機械結構積木、關節雙手、47 款實體配件與 9 大類 110 支實槍 Rig 建構
// 2. 逐一排查並修復全 110 支 3D 槍械模型幾何問題：
//    - 修正提把系槍枝 (FAMAS / G36C / ASh-12 / USAS-12 / MG36) 與 P90 前後準星／瞄具浮空問題
//    - 依各槍真實槍管軸高 barrelY 對齊槍口配件與火光（修正 KRISS Vector 低槍管、左輪與全霰彈槍槍口偏移、DP-12 雙管對稱制退器）
//    - 動態對齊內建消音槍 (MP5SD / AS VAL / VSS) 消音管末端與 zTip，消除槍口火光懸空或埋入
//    - 加裝槍口／槍托配件時自動隱藏預設制退器／預設槍托避免穿模，無托步槍 (Bullpup) 改為貼合式托墊強化不向後突出
//    - 精準計算 9 大類與全 10 款瞄具之真實 3D 瞄準軸高 (ironSightY)，支援全槍種真 3D 眼平機瞄
// ==========================================================
import {
  THREE, getVoxelMaterial, createVoxelBox,
} from "./scene3d.js?v=12.0";
import {
  THROWABLE_IDS, SIDEARM_GL_IDS, REVOLVER_GL_IDS, PUMP_GL_IDS,
  FRONT_LOAD_ROCKET_IDS, MAG_SHOTGUN_IDS, SILENCED_INTEGRAL_IDS,
  getWeaponSpec, getAttachment3DSpec, getWeaponRecoilProfile,
  resolveReloadType, isPumpShotgunId,
} from "./weapons_3d_specs.js?v=12.0";

const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vUpZ = new THREE.Vector3(0, 0, 1);

// 共用幾何快取：110 支低多邊形寫實像素風槍械零重複配置 VRAM，維持手機低功耗低發熱
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const cylGeomCache = new Map();
let cachedApertureRingGeom = null;

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
}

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

// ── 寫實低多邊形機械結構積木 ──

function addBarrelTube(parent, zFront, zBack, yCenter, rOuter = 0.011, color = 0x334155, opts = null) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addCylinder(parent, rOuter, rOuter, len, 8, color, [0, yCenter, zMid], opts || { metalness: 0.74, roughness: 0.30 }, [Math.PI / 2, 0, 0]);
  addCylinder(parent, rOuter * 0.60, rOuter * 0.60, 0.004, 8, 0x05070d, [0, yCenter, zFront - 0.001], { roughness: 0.96, metalness: 0.05 }, [Math.PI / 2, 0, 0]);
}

function addGasBlockAndTube(parent, zBlock, zBack, yBarrel, colBlock = 0x1e293b, colTube = 0x64748b) {
  const tubeLen = Math.max(0.04, zBack - zBlock);
  addBox(parent, 0.018, 0.026, 0.024, colBlock, [0, yBarrel + 0.011, zBlock], { metalness: 0.68, roughness: 0.35 });
  addCylinder(parent, 0.005, 0.005, tubeLen, 6, colTube, [0, yBarrel + 0.018, (zBlock + zBack) * 0.5], { metalness: 0.78, roughness: 0.28 }, [Math.PI / 2, 0, 0]);
}

function addRail(parent, zFront, zBack, yBase, width = 0.024) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addBox(parent, width, 0.007, len, 0x1e293b, [0, yBase + 0.0035, zMid], { metalness: 0.52, roughness: 0.42 });
  const step = 0.022;
  for (let z = zFront + 0.011; z <= zBack - 0.011; z += step) {
    addBox(parent, width * 0.90, 0.006, 0.011, 0x64748b, [0, yBase + 0.0095, z], { metalness: 0.6, roughness: 0.34 });
  }
}

function addSculptedHandguard(parent, zFront, zBack, yCenter, w, h, mainCol, accentCol, style = "mlok") {
  const len = Math.max(0.04, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addBox(parent, w, h * 0.68, len, mainCol, [0, yCenter, zMid], { roughness: 0.62, metalness: 0.34 });
  addBox(parent, w * 0.74, h, len, mainCol, [0, yCenter, zMid], { roughness: 0.60, metalness: 0.36 });
  addBox(parent, w * 0.92, h * 0.92, 0.014, accentCol, [0, yCenter, zBack - 0.007], { metalness: 0.62, roughness: 0.36 });
  addBox(parent, w * 0.88, h * 0.88, 0.010, accentCol, [0, yCenter, zFront + 0.005], { metalness: 0.62, roughness: 0.36 });

  if (style === "quad") {
    const railStep = 0.026;
    addBox(parent, w + 0.008, 0.012, len * 0.88, 0x1e293b, [0, yCenter, zMid], { metalness: 0.55 });
    for (let z = zFront + 0.020; z <= zBack - 0.020; z += railStep) {
      addBox(parent, w + 0.012, 0.009, 0.011, 0x475569, [0, yCenter, z], { metalness: 0.62 });
    }
    addBox(parent, 0.018, 0.007, len * 0.86, 0x1e293b, [0, yCenter - h * 0.5 - 0.002, zMid], { metalness: 0.55 });
  } else if (style === "wood") {
    addBox(parent, w + 0.004, 0.005, len * 0.88, 0x090d16, [0, yCenter + 0.002, zMid], { roughness: 0.92 });
    addBox(parent, w * 0.86, 0.010, len * 0.65, accentCol, [0, yCenter - h * 0.44, zMid], { roughness: 0.82 });
  } else {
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

function addReceiverDetails(parent, xHalf, yUpper, yLower, zPort, opts = {}) {
  const isAr = opts.isAr !== false;
  const isAk = Boolean(opts.isAk);
  const accDark = 0x0b101b;
  const steel = 0x475569;

  addBox(parent, 0.006, 0.020, 0.064, accDark, [xHalf - 0.001, yUpper, zPort], { roughness: 0.95, metalness: 0.05 });
  if (isAr) {
    addBox(parent, 0.004, 0.012, 0.060, 0x1e293b, [xHalf + 0.003, yUpper - 0.015, zPort], { metalness: 0.65 }, [0, 0, 0.35]);
    addBox(parent, 0.012, 0.016, 0.014, steel, [xHalf + 0.004, yUpper - 0.001, zPort + 0.042], { metalness: 0.62, roughness: 0.36 }, [0, -0.35, 0]);
    addCylinder(parent, 0.0055, 0.0065, 0.022, 6, steel, [xHalf + 0.005, yUpper - 0.008, zPort + 0.064], { metalness: 0.68 }, [Math.PI / 2, 0, -0.32]);
  }
  if (isAk) {
    addBox(parent, 0.006, 0.012, 0.095, 0x1e293b, [xHalf + 0.003, yLower + 0.008, zPort + 0.036], { metalness: 0.72 }, [0.06, 0, 0]);
    addBox(parent, 0.010, 0.008, 0.012, steel, [xHalf + 0.006, yLower + 0.004, zPort - 0.008], { metalness: 0.78 });
    addBox(parent, 0.007, 0.020, 0.092, 0x1e293b, [-xHalf - 0.003, yLower + 0.012, zPort + 0.018], { metalness: 0.65 });
  } else {
    addBox(parent, 0.007, 0.009, 0.024, steel, [-xHalf - 0.003, yLower + 0.002, zPort + 0.092], { metalness: 0.74 }, [-0.45, 0, 0]);
    addBox(parent, 0.006, 0.008, 0.020, steel, [xHalf + 0.003, yLower + 0.002, zPort + 0.092], { metalness: 0.74 }, [-0.45, 0, 0]);
    addBox(parent, 0.006, 0.022, 0.014, steel, [-xHalf - 0.003, yLower + 0.010, zPort - 0.010], { metalness: 0.72 });
  }
  addCylinder(parent, 0.0045, 0.0045, xHalf * 2 + 0.007, 6, 0x64748b, [0, yLower - 0.003, zPort - 0.052], { metalness: 0.75 }, [0, 0, Math.PI / 2]);
  addCylinder(parent, 0.0045, 0.0045, xHalf * 2 + 0.007, 6, 0x64748b, [0, yLower + 0.004, zPort + 0.112], { metalness: 0.75 }, [0, 0, Math.PI / 2]);
}

function addErgoGrip(parent, x, y, z, colMain = 0x1e293b, colAccent = 0x334155, tiltX = 0.18, h = 0.096) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.x = tiltX;
  addBox(g, 0.032, h, 0.044, colMain, [0, 0, 0], { roughness: 0.84, metalness: 0.08 });
  addBox(g, 0.036, h * 0.68, 0.030, colAccent, [0, -0.004, 0.002], { roughness: 0.92, metalness: 0.05 });
  addBox(g, 0.028, 0.010, 0.010, colMain, [0, h * 0.18, -0.022], { roughness: 0.84 });
  addBox(g, 0.035, 0.010, 0.048, 0x0f172a, [0, -h * 0.5, 0.002], { roughness: 0.75, metalness: 0.25 });
  parent.add(g);
  return g;
}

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
    // 正值 rotX 使 -Y 朝 -Z（槍口前方）自然彎曲，上下兩段在接縫處精準銜接零斷層
    const h1 = h * 0.52;
    const h2 = h * 0.54;
    const a1 = 0.05;
    const a2 = 0.20;
    const y1 = h * 0.19;

    const topSeg = new THREE.Group();
    topSeg.position.set(0, y1, 0);
    topSeg.rotation.x = a1;
    addBox(topSeg, w, h1, d, color, [0, 0, 0], matOpts);
    addBox(topSeg, w + 0.003, h1 * 0.68, 0.007, ribCol, [0, -0.002, -d * 0.22], { roughness: 0.55 });
    addBox(topSeg, w + 0.003, h1 * 0.68, 0.007, ribCol, [0, -0.002, d * 0.22], { roughness: 0.55 });
    g.add(topSeg);

    const jointY = y1 - (h1 * 0.5) * Math.cos(a1);
    const jointZ = -(h1 * 0.5) * Math.sin(a1);
    const y2 = jointY - (h2 * 0.5 - 0.004) * Math.cos(a2);
    const z2 = jointZ - (h2 * 0.5 - 0.004) * Math.sin(a2);

    const botSeg = new THREE.Group();
    botSeg.position.set(0, y2, z2);
    botSeg.rotation.x = a2;
    addBox(botSeg, w * 0.99, h2, d, color, [0, 0, 0], matOpts);
    addBox(botSeg, w + 0.003, h2 * 0.72, 0.007, ribCol, [0, 0, -d * 0.22], { roughness: 0.55 });
    addBox(botSeg, w + 0.003, h2 * 0.72, 0.007, ribCol, [0, 0, d * 0.22], { roughness: 0.55 });
    addBox(botSeg, w + 0.006, 0.013, d + 0.007, 0x1e293b, [0, -h2 * 0.5 - 0.004, 0], { metalness: 0.52 });
    if (translucent) {
      for (let i = 0; i < 2; i++) {
        addBox(topSeg, w * 0.55, 0.010, d * 0.72, 0xfacc15, [0, h1 * 0.16 - i * 0.024, 0], { metalness: 0.85, roughness: 0.22 });
        addBox(botSeg, w * 0.55, 0.010, d * 0.72, 0xfacc15, [0, h2 * 0.18 - i * 0.024, 0], { metalness: 0.85, roughness: 0.22 });
      }
    }
    g.add(botSeg);

    const tipDist = h2 * 0.5 + 0.008;
    parent.userData.magMeta = {
      w, h, d, curved: true,
      tipY: y2 - tipDist * Math.cos(a2),
      tipZ: z2 - tipDist * Math.sin(a2),
      tipRotX: a2,
    };
  } else {
    addBox(g, w, h, d, color, [0, -h * 0.10, 0], matOpts);
    addBox(g, w + 0.004, h * 0.76, 0.009, ribCol, [0, -h * 0.10, -d * 0.24], { roughness: 0.55 });
    addBox(g, w + 0.004, h * 0.76, 0.009, ribCol, [0, -h * 0.10, d * 0.24], { roughness: 0.55 });
    addBox(g, w + 0.006, 0.014, d + 0.008, 0x1e293b, [0, -h * 0.60, 0], { metalness: 0.52 });
    if (translucent) {
      for (let i = 0; i < 4; i++) {
        addBox(g, w * 0.55, 0.010, d * 0.72, 0xfacc15, [0, h * 0.22 - i * 0.024, 0], { metalness: 0.85, roughness: 0.22 });
      }
    }
    parent.userData.magMeta = {
      w, h, d, curved: false,
      tipY: -h * 0.60 - 0.006,
      tipZ: 0,
      tipRotX: 0,
    };
  }

  parent.add(g);
  return g;
}

function addDetailedStock(parent, style, mainCol, darkCol, zStart = 0.09) {
  const padCol = 0x0f172a;
  if (style === "scar") {
    addBox(parent, 0.044, 0.056, 0.024, darkCol, [0, 0.012, zStart + 0.012], { metalness: 0.55 });
    addBox(parent, 0.042, 0.052, 0.125, mainCol, [0, 0.012, zStart + 0.085], { roughness: 0.72 });
    addBox(parent, 0.046, 0.022, 0.088, mainCol, [0, 0.040, zStart + 0.078], { roughness: 0.68 });
    addBox(parent, 0.044, 0.088, 0.046, mainCol, [0, -0.008, zStart + 0.155], { roughness: 0.74 });
    addBox(parent, 0.048, 0.098, 0.020, padCol, [0, -0.008, zStart + 0.184], { roughness: 0.92 });
  } else if (style === "skeleton" || style === "fal") {
    addBox(parent, 0.040, 0.046, 0.018, 0x1e293b, [0, 0.010, zStart + 0.009], { metalness: 0.65 });
    addBox(parent, 0.014, 0.014, 0.155, mainCol, [0, 0.028, zStart + 0.092], { metalness: 0.65 });
    addBox(parent, 0.014, 0.014, 0.160, mainCol, [0, -0.018, zStart + 0.092], { metalness: 0.65 }, [0.22, 0, 0]);
    addBox(parent, 0.036, 0.088, 0.020, padCol, [0, 0.000, zStart + 0.172], { roughness: 0.90 });
  } else if (style === "wood" || style === "ak") {
    addBox(parent, 0.040, 0.068, 0.160, mainCol, [0, -0.008, zStart + 0.084], { roughness: 0.82 }, [-0.08, 0, 0]);
    addBox(parent, 0.034, 0.018, 0.120, darkCol, [0, 0.024, zStart + 0.076], { roughness: 0.78 }, [-0.06, 0, 0]);
    addBox(parent, 0.042, 0.080, 0.016, 0x1e293b, [0, -0.014, zStart + 0.166], { metalness: 0.72 });
  } else if (style === "sniper_thumb") {
    addBox(parent, 0.040, 0.026, 0.165, mainCol, [0, 0.026, zStart + 0.086], { roughness: 0.74 });
    addBox(parent, 0.044, 0.020, 0.092, 0x1e293b, [0, 0.046, zStart + 0.080], { roughness: 0.82 });
    addBox(parent, 0.036, 0.022, 0.165, mainCol, [0, -0.034, zStart + 0.086], { roughness: 0.74 });
    addBox(parent, 0.044, 0.092, 0.026, padCol, [0, -0.004, zStart + 0.174], { roughness: 0.92 });
  } else {
    addCylinder(parent, 0.015, 0.015, 0.145, 8, 0x334155, [0, 0.022, zStart + 0.070], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
    addBox(parent, 0.044, 0.056, 0.118, mainCol, [0, 0.004, zStart + 0.112], { roughness: 0.72 });
    addBox(parent, 0.048, 0.022, 0.104, darkCol, [0, 0.028, zStart + 0.110], { roughness: 0.68 });
    addBox(parent, 0.018, 0.026, 0.048, 0x1e293b, [0, -0.028, zStart + 0.106], { roughness: 0.8 });
    addBox(parent, 0.046, 0.092, 0.020, padCol, [0, -0.006, zStart + 0.174], { roughness: 0.92 });
  }
}

function addTriggerGuard(parent, zPos, yTop) {
  addBox(parent, 0.014, 0.006, 0.056, 0x1e293b, [0, yTop - 0.028, zPos], { metalness: 0.5 });
  addBox(parent, 0.014, 0.030, 0.007, 0x1e293b, [0, yTop - 0.014, zPos - 0.026], { metalness: 0.5 });
  addBox(parent, 0.005, 0.020, 0.007, 0x94a3b8, [0, yTop - 0.012, zPos - 0.004], { metalness: 0.78 }, [0.24, 0, 0]);
}

function addMuzzleBrake(parent, zTip, yCenter, r = 0.015, style = "brake") {
  if (style === "birdcage") {
    addCylinder(parent, r, r, 0.042, 8, 0x334155, [0, yCenter, zTip - 0.018], { metalness: 0.72, roughness: 0.30 }, [Math.PI / 2, 0, 0]);
    addBox(parent, r * 2.1, r * 0.55, 0.018, 0x06090f, [0, yCenter, zTip - 0.022]);
    addCylinder(parent, r * 0.58, r * 0.58, 0.004, 8, 0x05070d, [0, yCenter, zTip - 0.040], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
  } else if (style === "barrett") {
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

function addSlideSerrations(parent, slideW, yCenter, zStart, zEnd, count = 4) {
  const step = (zEnd - zStart) / Math.max(1, count - 1);
  for (let i = 0; i < count; i++) {
    addBox(parent, slideW + 0.0025, 0.018, 0.0032, 0x090d16, [0, yCenter, zStart + i * step], { roughness: 0.92, metalness: 0.1 });
  }
}

function addFrontSightPost(parent, ySight, zPos, color = 0x334155, accColor = 0x22c55e, style = "hood", baseY = null) {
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
  // 必要時補足底座支撐柱向下延伸至護木／槍管頂面，確保任何槍種前準星零浮空
  if (Number.isFinite(baseY) && (ySight - 0.022) > baseY) {
    const stemH = (ySight - 0.020) - baseY;
    addBox(parent, 0.014, stemH, 0.016, color, [0, baseY + stemH * 0.5, zPos], { metalness: 0.64 });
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

// ── V12-C 第一人稱雙手動態材質（同步玩家膚色與衣袖配色，採低多邊形半指戰術手套＋護指關節） ──
const fpSkinMat = new THREE.MeshStandardMaterial({ color: 0xe8b08a, roughness: 0.72, metalness: 0.04, flatShading: true });
const fpSleeveMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.88, metalness: 0.06, flatShading: true });
const fpGloveMat = new THREE.MeshStandardMaterial({ color: 0x2b3441, roughness: 0.76, metalness: 0.12, flatShading: true });

export function setFirstPersonHandTheme(skinHex = 0xe8b08a, sleeveHex = 0x1e293b) {
  if (Number.isFinite(skinHex)) fpSkinMat.color.setHex(skinHex);
  if (Number.isFinite(sleeveHex)) fpSleeveMat.color.setHex(sleeveHex);
}

// ── 3D 右手與關節式左手組裝（低多邊形半指戰術手套、露指膚色、碳纖護指關節與衣袖） ──
function buildRightHand(parent, gripX, gripY, gripZ) {
  const g = new THREE.Group();
  g.position.set(gripX, gripY, gripZ);
  // 掌背半指手套主體
  addBox(g, 0.064, 0.056, 0.064, fpGloveMat, [0.004, -0.004, 0.012]);
  // 碳纖護指關節塊與手背加強條
  addBox(g, 0.068, 0.016, 0.028, 0x111827, [0.004, 0.022, -0.004], { roughness: 0.42, metalness: 0.42 });
  addBox(g, 0.058, 0.008, 0.012, 0x475569, [0.004, 0.028, -0.006], { roughness: 0.38, metalness: 0.52 });
  // 露指食指（扣扳機）與中／無名指端（使用玩家膚色）
  addBox(g, 0.014, 0.014, 0.044, fpSkinMat, [0.026, 0.017, -0.036]);
  addBox(g, 0.016, 0.034, 0.020, fpSkinMat, [-0.016, -0.008, -0.024]);
  addBox(g, 0.016, 0.015, 0.028, fpSkinMat, [-0.024, 0.018, 0.004], null, [0, 0.32, 0]);
  // 露腕與戰術魔鬼氈束帶
  addBox(g, 0.058, 0.052, 0.026, fpSkinMat, [0.012, -0.016, 0.056], null, [0.20, -0.14, 0]);
  addBox(g, 0.068, 0.060, 0.018, 0x111827, [0.018, -0.024, 0.074], { roughness: 0.65 }, [0.22, -0.14, 0]);
  // 捲袖口與前臂衣袖（同步玩家服飾配色）
  addBox(g, 0.078, 0.074, 0.024, 0x334155, [0.024, -0.036, 0.094], { roughness: 0.84 }, [0.26, -0.18, 0]);
  addBox(g, 0.086, 0.082, 0.22, fpSleeveMat, [0.048, -0.078, 0.192], null, [0.34, -0.22, 0]);
  parent.add(g);
  return g;
}

function buildArticulatedLeftHand(parent) {
  const handGroup = new THREE.Group();
  // 半指手套掌身＋護指塊
  addBox(handGroup, 0.062, 0.048, 0.066, fpGloveMat, [0, 0, 0]);
  addBox(handGroup, 0.020, 0.016, 0.044, 0x111827, [-0.024, 0.010, -0.004], { roughness: 0.42, metalness: 0.42 });
  // 露指拇指與四指扣護木指端（玩家膚色）
  addBox(handGroup, 0.017, 0.016, 0.038, fpSkinMat, [-0.019, 0.025, -0.012]);
  addBox(handGroup, 0.016, 0.032, 0.048, fpSkinMat, [0.026, 0.006, -0.006]);
  // 手腕膚色＋戰術錶帶與發光數位錶面
  addBox(handGroup, 0.056, 0.048, 0.032, fpSkinMat, [-0.008, -0.010, 0.042]);
  addBox(handGroup, 0.066, 0.054, 0.016, 0x111827, [-0.010, -0.012, 0.056], { roughness: 0.65 });
  addBox(handGroup, 0.012, 0.022, 0.024, 0x0f172a, [-0.038, 0.002, 0.048], { metalness: 0.65 });
  addBox(handGroup, 0.006, 0.014, 0.016, 0x2ef2b8, [-0.042, 0.002, 0.048], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });

  const shellHolder = new THREE.Group();
  shellHolder.visible = false;
  handGroup.add(shellHolder);

  const quadShellHolder = new THREE.Group();
  quadShellHolder.visible = false;
  handGroup.add(quadShellHolder);

  const armGroup = new THREE.Group();
  const sleeve = createVoxelBox(0.080, 0.076, 1, fpSleeveMat, [0, 0, 0]);
  armGroup.add(sleeve);

  parent.add(armGroup);
  parent.add(handGroup);
  return { handGroup, armGroup, sleeve, shellHolder, quadShellHolder };
}

export function updateLeftForearm(armData, handPos, shoulderPos) {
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

// ── 輕機槍彈鏈弧線插值 ──
export function positionBeltLink(link, t, vib = 0) {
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

// ── 全 47 款實體 3D 配件組裝（依真實槍管軸高 barrelY 對齊，無托步槍與 DP-12 雙管零穿模） ──
function addAttachments3D(gunGroup, magGroup, ctx) {
  const {
    modelId, rawWeaponId, mods, zTip, topY, barrelY = 0.020,
    opticHost = null, opticZOffset = 0, isBullpupAny = false, isDp12 = false,
  } = ctx;
  if (!mods || typeof mods !== "object") return { finalTip: zTip, opticReticleY: null };
  if (THROWABLE_IDS.has(modelId)) return { finalTip: zTip, opticReticleY: null };

  const up = String(rawWeaponId || "").toUpperCase();
  const isPistol = modelId === "pistol";
  const isShotgun = modelId === "shotgun";
  const isLmg = modelId === "lmg";
  const isGl = modelId === "gl";
  const isRocket = modelId === "rocket";
  const scopeParent = opticHost || gunGroup;
  const scopeBaseY = opticHost ? 0.016 : topY;

  let effTip = zTip;
  let opticReticleY = null;

  // 1) 槍管／護木（5 款；跳過手槍／榴彈／火箭／內建消音槍與 DP-12 雙管）
  if (mods.barrel && !isPistol && !isGl && !isRocket && !isDp12 && !SILENCED_INTEGRAL_IDS.has(up)) {
    const bSpec = getAttachment3DSpec(mods.barrel);
    const shape = bSpec?.shape || "hvy";
    const bCol = bSpec?.color ?? 0x334155;
    const bAcc = bSpec?.accent ?? 0x64748b;
    const lenDelta = Number(bSpec?.lenDelta || 0);
    const barrelLen = Math.max(0.06, 0.09 + lenDelta);
    const midZ = zTip - barrelLen * 0.42;

    if (shape === "cqb") {
      addBox(gunGroup, 0.038, 0.040, 0.078, bCol, [0, barrelY, zTip + 0.03], { metalness: 0.56, roughness: 0.44 });
      addBarrelTube(gunGroup, zTip - 0.022, zTip + 0.014, barrelY, 0.011, bAcc, { metalness: 0.76, roughness: 0.28 });
      effTip = zTip + 0.020;
    } else if (shape === "carbon") {
      addCylinder(gunGroup, 0.018, 0.018, 0.11, 10, bCol, [0, barrelY, zTip - 0.015], { metalness: 0.35, roughness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.020, 0.020, 0.012, 10, bAcc, [0, barrelY, zTip - 0.065], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.030;
    } else if (shape === "fluted") {
      addCylinder(gunGroup, 0.015, 0.015, barrelLen + 0.04, 10, bCol, [0, barrelY, midZ], { metalness: 0.76, roughness: 0.26 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 3; i++) {
        addCylinder(gunGroup, 0.019, 0.019, 0.011, 10, bAcc, [0, barrelY, zTip - 0.02 - i * 0.028], { metalness: 0.82 }, [Math.PI / 2, 0, 0]);
      }
      effTip = zTip - 0.055;
    } else if (shape === "match") {
      addCylinder(gunGroup, 0.016, 0.016, barrelLen + 0.05, 10, bCol, [0, barrelY, zTip - 0.065], { metalness: 0.88, roughness: 0.18 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.021, 0.021, 0.016, 10, 0x1e293b, [0, barrelY, zTip - 0.02], { metalness: 0.62 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.018, 0.018, 0.010, 10, bAcc, [0, barrelY, zTip - 0.125], { emissive: bAcc, emissiveIntensity: 0.45 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.10;
    } else {
      addBarrelTube(gunGroup, zTip - 0.095, zTip + 0.010, barrelY, 0.014, bCol, { metalness: 0.68, roughness: 0.34 });
      addCylinder(gunGroup, 0.018, 0.018, 0.018, 8, bAcc, [0, barrelY, zTip - 0.015], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      effTip = zTip - 0.075;
    }
  }

  // 2) 槍口（8 款；DP-12 採雙管對稱安裝，其餘精準對齊 barrelY）
  if (mods.muzzle && !isGl && !isRocket && !SILENCED_INTEGRAL_IDS.has(up)) {
    const mSpec = getAttachment3DSpec(mods.muzzle);
    const mStr = String(mods.muzzle).toLowerCase();
    const shape = mSpec?.shape || ((mStr.includes("sup") || mStr.includes("sil")) ? "sup" : "comp");
    const mCol = mSpec?.color ?? 0x1e293b;
    const mAcc = mSpec?.accent ?? 0x64748b;

    if (isDp12) {
      const isSup = shape === "sup_cqb" || shape === "sup" || shape === "sup_hvy";
      const extLen = isSup ? 0.115 : 0.044;
      for (const sx of [-0.018, 0.018]) {
        addCylinder(gunGroup, isSup ? 0.0155 : 0.016, isSup ? 0.0155 : 0.016, extLen, 8, mCol, [sx, barrelY, effTip - extLen * 0.5], { metalness: 0.64, roughness: 0.36 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.0085, 0.0085, 0.004, 8, 0x05070d, [sx, barrelY, effTip - extLen - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      }
      effTip -= extLen;
    } else if (shape === "sup_cqb" || shape === "sup" || shape === "sup_hvy") {
      const sLen = isPistol
        ? (shape === "sup_cqb" ? 0.095 : 0.125)
        : (shape === "sup_cqb" ? 0.115 : (shape === "sup_hvy" ? 0.210 : 0.165));
      const sRad = shape === "sup_hvy" ? 0.021 : 0.018;
      addCylinder(gunGroup, sRad, sRad, sLen, 10, mCol, [0, barrelY, effTip - sLen * 0.5], { metalness: 0.56, roughness: 0.40 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, sRad * 0.55, sRad * 0.55, 0.004, 8, 0x05070d, [0, barrelY, effTip - sLen - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, sRad + 0.003, sRad + 0.003, 0.018, 10, mAcc, [0, barrelY, effTip - 0.014], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      if (shape === "sup_hvy") {
        addCylinder(gunGroup, sRad + 0.0025, sRad + 0.0025, 0.020, 10, mAcc, [0, barrelY, effTip - sLen * 0.45], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, sRad + 0.0025, sRad + 0.0025, 0.020, 10, mAcc, [0, barrelY, effTip - sLen * 0.78], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
      }
      effTip -= sLen;
    } else if (shape === "fh") {
      addCylinder(gunGroup, 0.014, 0.014, 0.048, 8, mCol, [0, barrelY, effTip - 0.024], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.028, 0.005, 0.022, mAcc, [0, barrelY, effTip - 0.042], { metalness: 0.76 });
      effTip -= 0.048;
    } else if (shape === "tac_brake") {
      addBox(gunGroup, 0.032, 0.028, 0.062, mCol, [0, barrelY, effTip - 0.030], { metalness: 0.68, roughness: 0.32 });
      addBox(gunGroup, 0.036, 0.010, 0.012, 0x090d16, [0, barrelY, effTip - 0.018]);
      addBox(gunGroup, 0.036, 0.010, 0.012, 0x090d16, [0, barrelY, effTip - 0.040]);
      addBox(gunGroup, 0.014, 0.006, 0.022, mAcc, [0, barrelY + 0.015, effTip - 0.030], { metalness: 0.76 });
      effTip -= 0.062;
    } else if (shape === "breach") {
      addCylinder(gunGroup, 0.022, 0.018, 0.066, 8, mCol, [0, barrelY, effTip - 0.032], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.008, 0.016, mAcc, [0, barrelY, effTip - 0.062], { metalness: 0.80 });
      addBox(gunGroup, 0.008, 0.044, 0.016, mAcc, [0, barrelY, effTip - 0.062], { metalness: 0.80 });
      effTip -= 0.068;
    } else if (shape === "ap_brake") {
      addBox(gunGroup, 0.064, 0.038, 0.074, mCol, [0, barrelY, effTip - 0.036], { metalness: 0.78, roughness: 0.25 });
      addBox(gunGroup, 0.068, 0.016, 0.016, 0x090d16, [0, barrelY, effTip - 0.022]);
      addBox(gunGroup, 0.068, 0.016, 0.016, 0x090d16, [0, barrelY, effTip - 0.048]);
      addBox(gunGroup, 0.036, 0.006, 0.068, mAcc, [0, barrelY + 0.021, effTip - 0.036], { metalness: 0.80 });
      effTip -= 0.074;
    } else {
      addMuzzleBrake(gunGroup, effTip, barrelY, 0.018, "brake");
      effTip -= 0.044;
    }
  }

  // 3) 瞄準鏡（10 款；支援帶導軌榴彈器安裝 1x 紅點，並回傳精準光點 Y 供 3D 眼平機瞄對齊）
  const allowGlOptic = isGl && (up === "R03" || up === "R06");
  if (mods.optic && !isRocket && (!isGl || allowGlOptic)) {
    const oSpec = getAttachment3DSpec(mods.optic);
    const oStr = String(mods.optic).toLowerCase();
    const shape = oSpec?.shape || (
      (oStr.includes("8") || oStr.includes("sniper")) ? "sniper8x"
        : (oStr.includes("6") ? "lpvo" : (oStr.includes("4") || oStr.includes("acog") ? "acog" : (oStr.includes("2") ? "prism" : "rds")))
    );
    const oCol = oSpec?.color ?? 0x1e293b;
    const oAcc = oSpec?.accent ?? 0xef4444;
    const zShift = (opticHost ? 0.13 : 0) + opticZOffset;
    const worldScopeBaseY = opticHost ? (0.054 + scopeBaseY) : scopeBaseY;

    if ((shape === "sniper8x" || shape === "lpvo") && !isPistol && !isShotgun && !isLmg && !isGl) {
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
      opticReticleY = worldScopeBaseY + 0.042;
    } else if ((shape === "acog" || shape === "canted" || shape === "prism" || shape === "prism3x") && !isPistol && !isShotgun && !isGl) {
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
      opticReticleY = worldScopeBaseY + 0.040;
    } else if (shape === "mini") {
      const zOpt = (isPistol ? -0.01 : -0.05) + zShift;
      addBox(scopeParent, 0.026, 0.008, 0.036, oCol, [0, scopeBaseY + 0.006, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.004, 0.018, 0.024, 0x334155, [-0.011, scopeBaseY + 0.018, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.004, 0.018, 0.024, 0x334155, [0.011, scopeBaseY + 0.018, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.026, 0.004, 0.024, 0x475569, [0, scopeBaseY + 0.028, zOpt], { metalness: 0.60 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.018, zOpt, oAcc);
      opticReticleY = worldScopeBaseY + 0.018;
    } else if (shape === "reflex") {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.032, 0.011, 0.058, oCol, [0, scopeBaseY + 0.009, zOpt], { metalness: 0.60 });
      addBox(scopeParent, 0.005, 0.032, 0.010, 0x334155, [-0.015, scopeBaseY + 0.028, zOpt - 0.014], { metalness: 0.65 });
      addBox(scopeParent, 0.005, 0.032, 0.010, 0x334155, [0.015, scopeBaseY + 0.028, zOpt - 0.014], { metalness: 0.65 });
      addBox(scopeParent, 0.034, 0.005, 0.010, 0x475569, [0, scopeBaseY + 0.044, zOpt - 0.014], { metalness: 0.65 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.028, zOpt - 0.014, oAcc);
      opticReticleY = worldScopeBaseY + 0.028;
    } else if (shape === "holo") {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.038, 0.016, 0.082, oCol, [0, scopeBaseY + 0.012, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.040, 0.018, 0.032, 0x334155, [0, scopeBaseY + 0.024, zOpt - 0.026], { metalness: 0.50 });
      addBox(scopeParent, 0.007, 0.034, 0.046, 0x334155, [-0.018, scopeBaseY + 0.036, zOpt + 0.008], { metalness: 0.60 });
      addBox(scopeParent, 0.007, 0.034, 0.046, 0x334155, [0.018, scopeBaseY + 0.036, zOpt + 0.008], { metalness: 0.60 });
      addBox(scopeParent, 0.044, 0.008, 0.046, 0x475569, [0, scopeBaseY + 0.052, zOpt + 0.008], { metalness: 0.60 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.034, zOpt + 0.008, oAcc);
      opticReticleY = worldScopeBaseY + 0.034;
    } else {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.028, 0.014, 0.046, 0x1e293b, [0, scopeBaseY + 0.010, zOpt], { metalness: 0.60 });
      addCylinder(scopeParent, 0.018, 0.018, 0.072, 10, oCol, [0, scopeBaseY + 0.032, zOpt], { metalness: 0.58, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
      addGlowSight(scopeParent, 0, scopeBaseY + 0.032, zOpt, oAcc);
      opticReticleY = worldScopeBaseY + 0.032;
    }
  }

  // 4) 握把／腳架（7 款）
  if (mods.grip && !isPistol && !isGl && !isRocket && up !== "S10") {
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

  // 5) 槍托（6 款；無托步槍改為貼合式加厚貼腮與橡膠緩衝墊，常規步槍／衝鋒／機槍／狙擊完整替換原槍托無重疊）
  if (mods.stock && !isPistol && !isGl && !isRocket) {
    const sSpec = getAttachment3DSpec(mods.stock);
    const shape = sSpec?.shape || "tac";
    const sCol = sSpec?.color ?? 0x334155;
    const sAcc = sSpec?.accent ?? 0x475569;

    if (isBullpupAny) {
      addBox(gunGroup, 0.056, 0.016, 0.096, sAcc, [0, 0.054, 0.09], { roughness: 0.72 });
      addBox(gunGroup, 0.058, 0.090, 0.024, 0x0f172a, [0, 0.012, 0.186], { roughness: 0.94 });
    } else if (shape === "fold") {
      addBox(gunGroup, 0.040, 0.044, 0.018, 0x1e293b, [0, 0.008, 0.09], { metalness: 0.65 });
      addBox(gunGroup, 0.014, 0.014, 0.175, sCol, [0, 0.024, 0.185], { metalness: 0.65 });
      addBox(gunGroup, 0.014, 0.014, 0.175, sCol, [0, -0.022, 0.185], { metalness: 0.65 });
      addBox(gunGroup, 0.036, 0.086, 0.020, 0x0f172a, [0, 0.000, 0.278], { roughness: 0.90 });
    } else if (shape === "skel") {
      addBox(gunGroup, 0.040, 0.044, 0.018, 0x1e293b, [0, 0.008, 0.09], { metalness: 0.65 });
      addBox(gunGroup, 0.020, 0.016, 0.175, sCol, [0, 0.026, 0.185], { metalness: 0.68 });
      addBox(gunGroup, 0.018, 0.016, 0.185, sAcc, [0, -0.014, 0.185], { metalness: 0.68 }, [0.28, 0, 0]);
      addBox(gunGroup, 0.038, 0.092, 0.022, 0x0f172a, [0, -0.004, 0.278], { roughness: 0.90 });
    } else if (shape === "cheek") {
      addCylinder(gunGroup, 0.015, 0.015, 0.11, 8, 0x334155, [0, 0.020, 0.135], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.046, 0.082, 0.145, sCol, [0, -0.004, 0.205], { roughness: 0.72 });
      addBox(gunGroup, 0.048, 0.024, 0.095, sAcc, [0, 0.042, 0.200], { roughness: 0.68 });
      addBox(gunGroup, 0.048, 0.096, 0.022, 0x0f172a, [0, -0.004, 0.282], { roughness: 0.90 });
    } else if (shape === "prs") {
      addBox(gunGroup, 0.044, 0.090, 0.185, sCol, [0, -0.006, 0.185], { roughness: 0.66 });
      addBox(gunGroup, 0.048, 0.026, 0.096, 0x334155, [0, 0.046, 0.185], { roughness: 0.60 });
      addCylinder(gunGroup, 0.012, 0.012, 0.052, 8, sAcc, [0, -0.066, 0.235], { metalness: 0.72 });
      addBox(gunGroup, 0.050, 0.104, 0.026, 0x0f172a, [0, -0.006, 0.285], { roughness: 0.92 });
    } else if (shape === "ergo") {
      addCylinder(gunGroup, 0.015, 0.015, 0.11, 8, 0x334155, [0, 0.020, 0.135], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.080, 0.145, sCol, [0, -0.004, 0.202], { roughness: 0.72 });
      addBox(gunGroup, 0.046, 0.014, 0.11, sAcc, [0, 0.036, 0.198], { metalness: 0.45 });
      addBox(gunGroup, 0.048, 0.094, 0.024, 0x0f172a, [0, -0.004, 0.278], { roughness: 0.90 });
    } else {
      addCylinder(gunGroup, 0.015, 0.015, 0.11, 8, 0x334155, [0, 0.020, 0.135], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.084, 0.140, sCol, [0, -0.004, 0.200], { roughness: 0.70 });
      addBox(gunGroup, 0.048, 0.096, 0.022, 0x0f172a, [0, -0.006, 0.276], { roughness: 0.90 });
    }
  }

  // 6) 側軌雷射／戰術燈／測距儀（5 款；含榴彈與火箭筒側掛支援）
  if (mods.laser) {
    const lSpec = getAttachment3DSpec(mods.laser);
    const shape = lSpec?.shape || "red";
    const lCol = lSpec?.color ?? 0x1e293b;
    const beamCol = lSpec?.beam ?? 0x22c55e;
    const zLas = isPistol ? -0.14 : (isGl ? -0.22 : (isRocket ? -0.26 : -0.28));
    const yLas = isPistol ? -0.014 : (isRocket ? 0.026 : Math.max(-0.006, barrelY - 0.004));
    const xLas = isPistol ? 0.024 : (isRocket ? 0.062 : 0.040);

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

  // 7) 彈匣（6 款：依 magMeta 精準對齊，鼓彈／四排清除原廠匣防穿模）
  if (mods.mag && magGroup && !magGroup.userData?.noMagMod && !isShotgun && !isLmg && !isGl && !isRocket && up !== "S06" && up !== "S10") {
    const mSpec = getAttachment3DSpec(mods.mag);
    const mStr = String(mods.mag).toLowerCase();
    const shape = mSpec?.shape || (mStr.includes("drum") ? "drum" : "ext");
    const mCol = mSpec?.color ?? 0x1e293b;
    const mAcc = mSpec?.accent ?? 0x38bdf8;
    const meta = magGroup.userData?.magMeta || {
      w: isPistol ? 0.025 : 0.032,
      h: isPistol ? 0.094 : 0.142,
      d: isPistol ? 0.036 : 0.060,
      curved: !isPistol,
      tipY: isPistol ? -0.062 : -0.090,
      tipZ: isPistol ? -0.010 : -0.018,
      tipRotX: 0.20,
    };

    if (!isPistol && shape === "drum") {
      magGroup.clear();
      addBox(magGroup, 0.030, 0.072, 0.050, mCol, [0, 0.024, 0], { metalness: 0.45, roughness: 0.55 });
      addCylinder(magGroup, 0.056, 0.056, 0.062, 12, mCol, [0, -0.042, 0], { metalness: 0.45, roughness: 0.55 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.059, 0.059, 0.010, 12, 0x0f172a, [0, -0.042, -0.026], { metalness: 0.52 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.059, 0.059, 0.010, 12, 0x0f172a, [0, -0.042, 0.026], { metalness: 0.52 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.022, 0.022, 0.068, 8, mAcc, [0, -0.042, 0], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
    } else if (!isPistol && shape === "dual") {
      const dx = meta.w + 0.010;
      const twin = new THREE.Group();
      twin.position.set(dx, 0, 0);
      addRealisticMag(twin, meta.w, meta.h, meta.d, mCol, { curved: meta.curved, ribColor: 0x1e293b });
      magGroup.add(twin);
      addBox(magGroup, dx + meta.w + 0.008, 0.024, meta.d + 0.008, mAcc, [dx * 0.5, 0.004, -0.002], { roughness: 0.55 }, [meta.curved ? 0.08 : 0, 0, 0]);
    } else if (!isPistol && shape === "casket") {
      magGroup.clear();
      addBox(magGroup, 0.032, 0.052, 0.056, mCol, [0, 0.036, 0], { metalness: 0.48, roughness: 0.48 });
      const cask = new THREE.Group();
      cask.position.set(0, -0.032, -0.006);
      cask.rotation.x = 0.08;
      addBox(cask, 0.054, 0.132, 0.066, mCol, [0, 0, 0], { metalness: 0.48, roughness: 0.45 });
      addBox(cask, 0.058, 0.016, 0.072, mAcc, [0, -0.068, 0], { metalness: 0.60 });
      magGroup.add(cask);
    } else {
      const tipG = new THREE.Group();
      tipG.position.set(0, meta.tipY, meta.tipZ);
      tipG.rotation.x = meta.tipRotX;
      const ew = meta.w + 0.004;
      const ed = meta.d + 0.004;
      if (shape === "quick") {
        addBox(tipG, ew, 0.022, ed, mAcc, [0, -0.010, 0], { roughness: 0.70 });
        addBox(tipG, ew * 0.62, 0.012, ed * 0.58, 0x090d16, [0, -0.013, 0]);
      } else if (shape === "ap_ext") {
        addBox(tipG, meta.w + 0.002, 0.046, meta.d + 0.002, mCol, [0, -0.022, 0], { metalness: 0.50 });
        addBox(tipG, ew + 0.002, 0.014, ed + 0.004, mAcc, [0, -0.048, 0], { emissive: mAcc, emissiveIntensity: 0.35 });
      } else {
        addBox(tipG, meta.w + 0.002, 0.040, meta.d + 0.002, mCol, [0, -0.019, 0], { metalness: 0.45 });
        addBox(tipG, ew, 0.012, ed + 0.002, 0x1e293b, [0, -0.040, 0], { metalness: 0.55 });
      }
      magGroup.add(tipG);
    }
  }

  return { finalTip: effTip, opticReticleY };
}

// ── 建立單一把寫實低多邊形 3D 武器與關節手部 Rig（涵蓋 9 大類 110 支槍械） ──
export function createWeaponRig(modelId, rawWeaponId, reloadType, equippedMods) {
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
  const hasMuzzleMod = Boolean(equippedMods?.muzzle && !SILENCED_INTEGRAL_IDS.has(up));
  const hasStockMod = Boolean(equippedMods?.stock && modelId !== "pistol" && modelId !== "gl" && modelId !== "rocket");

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
  let barrelY = 0.020;
  let ironSightY = 0.078;
  let opticZOffset = 0;
  let isBullpupAny = false;
  let isDp12 = false;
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
    barrelY = 0.030;
    gripPos = [0, -0.06, 0.04];
    if (modelId === "frag") {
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
  // [2] 手槍 Pistol（P01~P18）
  // =========================================================================
  } else if (modelId === "pistol") {
    const isRevolver = st === "revolver_hvy" || st === "revolver_rib";
    const isDeagle = st === "deagle";
    const isAuto = st === "g18c" || st === "m93r";
    const hasHammer = st === "1911" || st === "m9" || st === "cz75" || st === "usp" || st === "fnx45" || st === "m93r" || st === "staccato";
    topY = isRevolver ? 0.054 : (isDeagle ? 0.058 : (st === "alien" ? 0.042 : 0.048));
    barrelY = isRevolver ? 0.032 : (st === "alien" ? 0.022 : 0.028);
    ironSightY = isRevolver ? 0.058 : (topY + 0.008);
    zTip = -0.24 - dL;
    gripPos = [0, -0.064, 0.02];
    restHand.set(st === "m93r" ? -0.018 : -0.020, -0.072, st === "m93r" ? -0.11 : 0.016);
    magAnchor.set(0, -0.065, 0.02);
    boltAnchor.set(-0.024, 0.036, -0.05);
    hasMag = !isRevolver;

    addErgoGrip(gunGroup, 0, -0.054, 0.02, fMain, bDark, 0.20, 0.102);
    addBox(gunGroup, 0.024, 0.012, 0.026, bDark, [0, 0.006, 0.040], { metalness: 0.55 });
    addTriggerGuard(gunGroup, -0.042, -0.008);

    const frameLen = Math.abs(zTip) + 0.025;
    addBox(gunGroup, 0.034, 0.022, frameLen, bDark, [0, 0.004, zTip * 0.5 + 0.014], { metalness: 0.54, roughness: 0.42 });
    if (!isRevolver) {
      for (let rz = zTip + 0.022; rz <= -0.095; rz += 0.020) {
        addBox(gunGroup, 0.026, 0.005, 0.010, 0x090d16, [0, -0.008, rz]);
      }
      addBox(gunGroup, 0.006, 0.009, 0.026, 0x64748b, [-0.019, 0.009, -0.028], { metalness: 0.78 });
      addBox(gunGroup, 0.005, 0.007, 0.014, 0x64748b, [-0.019, 0.004, -0.088], { metalness: 0.78 });
    }

    if (isRevolver) {
      const rCyl = st === "revolver_hvy" ? 0.034 : 0.027;
      addCylinder(gunGroup, rCyl, rCyl, 0.072, 12, bMain, [0, 0.026, -0.074], { metalness: 0.80, roughness: 0.22 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        addBox(gunGroup, 0.006, 0.006, 0.056, 0x1e293b, [Math.cos(ang) * (rCyl - 0.002), 0.026 + Math.sin(ang) * (rCyl - 0.002), -0.074], { metalness: 0.5 });
      }
      addBox(gunGroup, 0.024, 0.012, 0.115, bMain, [0, 0.052, -0.068], { metalness: 0.76 });
      addBox(gunGroup, 0.012, 0.022, 0.014, 0x475569, [0, 0.044, 0.002], { metalness: 0.82 }, [-0.45, 0, 0]);
      addBarrelTube(gunGroup, zTip, -0.105, barrelY, st === "revolver_hvy" ? 0.015 : 0.012, bMain, { metalness: 0.80, roughness: 0.22 });
      addBox(gunGroup, st === "revolver_hvy" ? 0.024 : 0.018, 0.018, Math.abs(zTip) - 0.115, bDark, [0, 0.015, (zTip - 0.115) * 0.5], { metalness: 0.72 });
      addBox(gunGroup, 0.016, 0.012, Math.abs(zTip) - 0.11, bMain, [0, 0.046, (zTip - 0.11) * 0.5], { metalness: 0.78 });
      if (st === "revolver_rib") addHandguardVents(gunGroup, zTip + 0.025, -0.125, 0.046, 0.009);
      if (st === "revolver_hvy" && !hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.017, "brake");
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [-0.010, 0.057, -0.016], { metalness: 0.68 });
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [0.010, 0.057, -0.016], { metalness: 0.68 });
      addGlowSight(gunGroup, 0, ironSightY, zTip + 0.018, acc);
      ejectAnchor.position.set(rCyl + 0.006, 0.028, -0.075);
    } else {
      const slideLen = Math.abs(zTip) + 0.035;
      const slideW = isDeagle ? 0.046 : (st === "usp" || st === "fiveseven" ? 0.040 : 0.035);
      const slideH = isDeagle ? 0.038 : (st === "alien" ? 0.025 : 0.031);
      const slideY = st === "alien" ? 0.024 : 0.030;
      const slideZ = zTip * 0.5 + 0.016;

      addBox(boltGroup, slideW, slideH * 0.76, slideLen, bMain, [0, slideY - 0.002, slideZ], { metalness: 0.70, roughness: 0.28 });
      addBox(boltGroup, slideW * 0.76, slideH * 0.34, slideLen - 0.004, bMain, [0, slideY + slideH * 0.36, slideZ], { metalness: 0.72, roughness: 0.26 });

      addSlideSerrations(boltGroup, slideW, slideY, -0.024, 0.014, 5);
      if (st === "staccato" || st === "glock" || st === "fnx45" || st === "alien") {
        addSlideSerrations(boltGroup, slideW, slideY, zTip + 0.022, zTip + 0.054, 4);
      }

      const portLen = (st === "m9" || st === "m93r") ? 0.078 : 0.044;
      addBox(boltGroup, 0.010, 0.019, portLen, 0x090d16, [slideW * 0.44, slideY + 0.004, -0.068]);
      addBox(boltGroup, 0.020, 0.018, portLen * 0.88, 0xcbd5e1, [0.004, slideY + 0.002, -0.070], { metalness: 0.88, roughness: 0.18 });

      if (isDeagle) {
        addBox(gunGroup, 0.038, 0.040, 0.105, bMain, [0, 0.030, zTip + 0.054], { metalness: 0.78, roughness: 0.22 });
        addRail(gunGroup, zTip + 0.012, -0.105, 0.050, 0.020);
      }
      if (hasHammer) {
        addBox(gunGroup, 0.010, 0.018, 0.014, 0x475569, [0, 0.032, 0.036], { metalness: 0.82 }, [-0.42, 0, 0]);
      }
      if ((st === "staccato" || st === "fnx45") && !hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.014, "brake");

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
      addBarrelTube(gunGroup, zTip - 0.018, zTip + 0.040, barrelY, isDeagle ? 0.012 : 0.009, 0x94a3b8, { metalness: 0.86, roughness: 0.22 });

      const pMagLen = isAuto ? 0.136 : 0.094;
      const pMagTilt = 0.20;
      const pMagSub = new THREE.Group();
      pMagSub.position.set(0, -0.012, 0);
      pMagSub.rotation.x = pMagTilt;
      addBox(pMagSub, 0.025, pMagLen, 0.036, mCol, [0, 0, 0], { metalness: 0.58 });
      addBox(pMagSub, 0.030, 0.014, 0.044, 0x334155, [0, -pMagLen * 0.5 - 0.005, 0], { metalness: 0.62 });
      magGroup.add(pMagSub);
      const pTipDist = pMagLen * 0.5 + 0.010;
      magGroup.userData.magMeta = {
        w: 0.025, h: pMagLen, d: 0.036, curved: false,
        tipY: -0.012 - pTipDist * Math.cos(pMagTilt),
        tipZ: -pTipDist * Math.sin(pMagTilt),
        tipRotX: pMagTilt,
      };
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
      ejectAnchor.position.set(slideW * 0.5 + 0.006, 0.036, -0.065);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);

  // =========================================================================
  // [3] 衝鋒槍 SMG（S01~S13）
  // =========================================================================
  } else if (modelId === "smg") {
    const isP90 = st === "p90";
    const isBizon = st === "bizon";
    const isVector = st === "vector";
    const isGripMag = st === "uzi" || st === "mp7" || st === "sr2m";
    const isMp5 = st === "mp5" || st === "mp5sd";
    const isMp5sd = st === "mp5sd";
    isBullpupAny = isP90;

    topY = isP90 ? 0.072 : 0.056;
    barrelY = isVector ? 0.002 : (isBizon ? 0.024 : (isP90 ? 0.022 : (isMp5sd ? 0.018 : 0.020)));
    ironSightY = topY + 0.024;
    zTip = (isP90 ? -0.34 : (isGripMag ? -0.33 : (isMp5sd ? -0.46 : -0.40))) - dL;
    gripPos = [0, -0.072, 0.04];
    restHand.set(-0.024, isBizon ? -0.050 : -0.036, isGripMag ? -0.16 : -0.23);
    boltAnchor.set(-0.036, 0.034, -0.14);

    if (isP90) {
      opticZOffset = -0.15;
      addBox(gunGroup, 0.052, 0.052, 0.36, bMain, [0, 0.026, -0.06], { roughness: 0.64 });
      addBox(gunGroup, 0.044, 0.036, 0.14, fMain, [0, -0.018, -0.15], { roughness: 0.72 });
      addBox(gunGroup, 0.046, 0.064, 0.13, fMain, [0, -0.008, 0.14], { roughness: 0.78 });
      addBox(gunGroup, 0.048, 0.080, 0.020, 0x0f172a, [0, -0.006, 0.21], { roughness: 0.90 });
      addBox(gunGroup, 0.038, 0.026, 0.105, 0x1e293b, [0, 0.058, -0.215], { metalness: 0.58 });
      addRail(gunGroup, -0.265, -0.165, 0.070, 0.022);
      addBarrelTube(gunGroup, zTip, -0.22, barrelY, 0.011, 0x475569);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.014, "birdcage");
      topMag = true;
      magAnchor.set(0, 0.062, -0.06);
      magGroup.userData.noMagMod = true;
      addBox(magGroup, 0.042, 0.022, 0.22, mCol, [0, 0, 0], { opacity: 0.74, transparent: true, roughness: 0.25 });
      for (let i = 0; i < 6; i++) {
        addBox(magGroup, 0.034, 0.008, 0.014, 0xfacc15, [0, -0.002, -0.08 + i * 0.032], { metalness: 0.85, roughness: 0.20 });
      }
    } else if (isBizon) {
      addBox(gunGroup, 0.048, 0.048, 0.27, bMain, [0, 0.028, -0.05], { metalness: 0.56, roughness: 0.42 });
      addBox(gunGroup, 0.044, 0.030, 0.25, bDark, [0, -0.008, -0.05], { metalness: 0.52, roughness: 0.48 });
      addReceiverDetails(gunGroup, 0.024, 0.030, 0.002, -0.072, { isAr: false, isAk: true });
      addSculptedHandguard(gunGroup, -0.32, -0.17, 0.024, 0.044, 0.042, fMain, bDark, "mlok");
      addRail(gunGroup, -0.16, 0.06, 0.052, 0.022);
      addBarrelTube(gunGroup, zTip, -0.31, barrelY, 0.010, 0x334155);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.015, "brake");
      if (!hasStockMod) addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.08);
      magAnchor.set(0, -0.032, -0.24);
      magGroup.userData.noMagMod = true;
      addCylinder(magGroup, 0.033, 0.033, 0.24, 12, mCol, [0, 0, 0], { metalness: 0.58, roughness: 0.38 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.016, 12, 0x475569, [0, 0, -0.11], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.016, 12, 0x475569, [0, 0, 0.11], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      for (let rz = -0.07; rz <= 0.07; rz += 0.035) {
        addCylinder(magGroup, 0.0345, 0.0345, 0.007, 12, 0x1e293b, [0, 0, rz], { metalness: 0.5 }, [Math.PI / 2, 0, 0]);
      }
    } else if (isVector) {
      addBox(gunGroup, 0.050, 0.044, 0.29, bMain, [0, 0.032, -0.07], { metalness: 0.52, roughness: 0.42 });
      addBox(gunGroup, 0.046, 0.030, 0.18, bDark, [0, 0.000, -0.03], { roughness: 0.66 });
      addBox(gunGroup, 0.048, 0.108, 0.125, fMain, [0, -0.034, -0.19], { roughness: 0.68 }, [0.22, 0, 0]);
      addBox(gunGroup, 0.052, 0.022, 0.068, 0x1e293b, [0, -0.030, -0.19], { metalness: 0.45 }, [0.22, 0, 0]);
      addReceiverDetails(gunGroup, 0.025, 0.030, 0.002, -0.095, { isAr: false });
      addRail(gunGroup, -0.29, 0.06, 0.054, 0.024);
      addBarrelTube(gunGroup, zTip, -0.25, barrelY, 0.011, 0x334155);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.015, "birdcage");
      if (!hasStockMod) addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.07);
      magAnchor.set(0, -0.098, -0.18);
      const vSub = new THREE.Group();
      vSub.position.set(0, -0.01, 0);
      vSub.rotation.x = 0.22;
      addBox(vSub, 0.026, 0.168, 0.038, mCol, [0, 0, 0], { metalness: 0.48 });
      addBox(vSub, 0.030, 0.016, 0.044, 0x334155, [0, -0.088, 0], { metalness: 0.58 });
      magGroup.add(vSub);
      magGroup.userData.magMeta = {
        w: 0.026, h: 0.168, d: 0.038, curved: false,
        tipY: -0.01 - 0.094 * Math.cos(0.22),
        tipZ: -0.094 * Math.sin(0.22),
        tipRotX: 0.22,
      };
    } else if (isGripMag) {
      addBox(gunGroup, 0.046, 0.046, 0.27, bMain, [0, 0.026, -0.08], { metalness: 0.56, roughness: 0.40 });
      addBox(gunGroup, 0.038, 0.024, 0.25, bDark, [0, -0.006, -0.08], { roughness: 0.65 });
      addHandguardVents(gunGroup, -0.20, -0.12, 0.026, 0.023);
      addReceiverDetails(gunGroup, 0.023, 0.028, 0.000, -0.070, { isAr: false });
      addRail(gunGroup, -0.21, 0.05, 0.049, 0.022);
      if (st === "mp7" || st === "sr2m") {
        addBox(gunGroup, 0.022, 0.066, 0.024, fMain, [0, -0.044, -0.17], { roughness: 0.80 });
      }
      addBarrelTube(gunGroup, zTip, -0.20, barrelY, 0.010, 0x334155);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.014, "birdcage");
      if (!hasStockMod) {
        addCylinder(gunGroup, 0.005, 0.005, 0.13, 6, 0x64748b, [-0.022, 0.016, 0.11], { metalness: 0.78 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.005, 0.005, 0.13, 6, 0x64748b, [0.022, 0.016, 0.11], { metalness: 0.78 }, [Math.PI / 2, 0, 0]);
        addBox(gunGroup, 0.048, 0.064, 0.016, 0x1e293b, [0, 0.012, 0.176], { roughness: 0.88 });
      }
      magAnchor.set(0, -0.084, 0.035);
      const gmSub = new THREE.Group();
      gmSub.position.set(0, -0.015, 0);
      gmSub.rotation.x = 0.16;
      addBox(gmSub, 0.025, 0.155, 0.036, mCol, [0, 0, 0], { metalness: 0.52 });
      addBox(gmSub, 0.029, 0.014, 0.042, 0x334155, [0, -0.082, 0], { metalness: 0.58 });
      magGroup.add(gmSub);
      magGroup.userData.magMeta = {
        w: 0.025, h: 0.155, d: 0.036, curved: false,
        tipY: -0.015 - 0.088 * Math.cos(0.16),
        tipZ: -0.088 * Math.sin(0.16),
        tipRotX: 0.16,
      };
    } else if (isMp5) {
      addCylinder(gunGroup, 0.022, 0.022, 0.31, 8, bMain, [0, 0.034, -0.08], { metalness: 0.62, roughness: 0.36 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.044, 0.040, 0.25, bDark, [0, 0.004, -0.05], { metalness: 0.54, roughness: 0.44 });
      addBox(gunGroup, 0.036, 0.024, 0.056, bDark, [0, -0.026, -0.15], { metalness: 0.52 });
      addReceiverDetails(gunGroup, 0.022, 0.028, 0.000, -0.075, { isAr: false });
      addRail(gunGroup, -0.15, 0.05, 0.053, 0.020);
      addCylinder(gunGroup, 0.012, 0.012, 0.15, 8, 0x334155, [0, 0.046, -0.24], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      if (isMp5sd) {
        // 動態對齊 zTip 末端，消除 MP5SD 槍口火光與內建消音管間隙
        const sdStart = -0.20;
        const sdLen = Math.max(0.22, sdStart - zTip);
        const sdMid = (sdStart + zTip) * 0.5;
        addCylinder(gunGroup, 0.025, 0.025, sdLen, 10, 0x1e293b, [0, barrelY, sdMid], { metalness: 0.52, roughness: 0.56 }, [Math.PI / 2, 0, 0]);
        for (let rz = sdStart - 0.02; rz >= sdStart - 0.14; rz -= 0.024) {
          addCylinder(gunGroup, 0.027, 0.027, 0.009, 10, 0x0f172a, [0, barrelY, rz], { roughness: 0.85 }, [Math.PI / 2, 0, 0]);
        }
        addCylinder(gunGroup, 0.012, 0.012, 0.004, 8, 0x05070d, [0, barrelY, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      } else {
        addSculptedHandguard(gunGroup, -0.32, -0.18, 0.014, 0.044, 0.048, fMain, bDark, "mlok");
        addBarrelTube(gunGroup, zTip, -0.31, barrelY, 0.010, 0x334155);
        if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.014, "birdcage");
      }
      if (!hasStockMod) addDetailedStock(gunGroup, "skeleton", fDark, bDark, 0.08);
      magAnchor.set(0, -0.088, -0.15);
      addRealisticMag(magGroup, 0.026, 0.142, 0.040, mCol, { curved: true, ribColor: 0x1e293b });
    } else {
      addBox(gunGroup, 0.050, 0.042, 0.28, bMain, [0, 0.032, -0.06], { metalness: 0.56, roughness: 0.38 });
      addBox(gunGroup, 0.044, 0.032, 0.25, bDark, [0, -0.006, -0.06], { metalness: 0.48, roughness: 0.48 });
      addBox(gunGroup, 0.038, 0.024, 0.060, bDark, [0, -0.030, -0.15], { metalness: 0.48 });
      addReceiverDetails(gunGroup, 0.025, 0.030, -0.002, -0.075, { isAr: st === "mpx" });
      addSculptedHandguard(gunGroup, -0.32, -0.19, 0.016, 0.046, 0.052, fMain, bDark, st === "mpx" || st === "evo3" ? "mlok" : "quad");
      addRail(gunGroup, -0.31, 0.06, 0.053, 0.022);
      addBarrelTube(gunGroup, zTip, -0.31, barrelY, 0.010, 0x334155);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.014, "birdcage");
      if (!hasStockMod) addDetailedStock(gunGroup, st === "mpx" || st === "apc9" ? "skeleton" : "crane", fDark, bDark, 0.08);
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
      const rz = isP90 ? -0.175 : 0.03;
      const fz = isP90 ? -0.255 : (isGripMag ? -0.20 : -0.29);
      const sightBaseY = isP90 ? 0.070 : (isMp5 ? 0.045 : 0.042);
      addApertureRearSight(gunGroup, ironSightY, rz, 0x334155, acc);
      addFrontSightPost(gunGroup, ironSightY, fz, 0x334155, acc, "hood", sightBaseY);
    }
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isP90 ? 0.022 : 0.030, isP90 ? -0.018 : 0.026, -0.075);

  // =========================================================================
  // [4] 霰彈槍 Shotgun（SG01~SG11）
  // =========================================================================
  } else if (modelId === "shotgun") {
    const isMagSg = rt === "mag" || MAG_SHOTGUN_IDS.has(up);
    const isDrumSg = st === "aa12" || st === "usas12";
    const isBullpupSg = st === "ksg" || st === "dp12";
    const isUsas = st === "usas12";
    const isPump = !isMagSg;
    isBullpupAny = isBullpupSg;
    isDp12 = st === "dp12";

    topY = isUsas ? 0.092 : 0.056;
    barrelY = isBullpupSg && !isDp12 ? 0.030 : 0.032;
    ironSightY = isUsas ? 0.110 : 0.078;
    zTip = (isBullpupSg ? -0.44 : -0.54) - dL;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.038, isBullpupSg ? -0.22 : -0.28);
    magAnchor.set(0, -0.078, -0.13);
    boltAnchor.set(0.034, 0.026, isBullpupSg ? 0.02 : -0.08);
    hasMag = isMagSg;

    const rxW = isDp12 ? 0.066 : 0.052;
    const rxLen = isBullpupSg ? 0.34 : 0.26;
    addBox(gunGroup, rxW, 0.054, rxLen, bMain, [0, 0.018, -0.05], { metalness: 0.58, roughness: 0.38 });
    addBox(gunGroup, rxW * 0.78, 0.018, rxLen - 0.01, bMain, [0, 0.048, -0.05], { metalness: 0.62, roughness: 0.34 });
    addBox(gunGroup, rxW * 0.88, 0.024, rxLen * 0.86, bDark, [0, -0.012, -0.05], { metalness: 0.48 });
    const sgBoltZ = isBullpupSg ? 0.02 : -0.075;
    addBox(gunGroup, 0.008, 0.024, 0.074, 0x090d16, [rxW * 0.48, 0.024, sgBoltZ]);

    if (!isBullpupSg) {
      if (!hasStockMod) addDetailedStock(gunGroup, st === "sg_wood" ? "wood" : (st === "benelli" ? "crane" : "ak"), fMain, bDark, 0.08);
    } else {
      addBox(gunGroup, rxW * 0.90, 0.084, 0.022, 0x0f172a, [0, 0.008, 0.13], { roughness: 0.92 });
    }
    if (st === "spas12") {
      addBox(gunGroup, 0.044, 0.011, 0.24, 0x334155, [0, 0.068, -0.02], { metalness: 0.74 });
      addHandguardVents(gunGroup, -0.12, 0.08, 0.068, 0.022);
      addBox(gunGroup, 0.044, 0.028, 0.014, 0x1e293b, [0, 0.060, -0.14], { metalness: 0.68 });
    }
    if (isUsas) {
      addBox(gunGroup, 0.030, 0.016, 0.20, 0x1e293b, [0, 0.084, -0.06], { roughness: 0.70 });
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, 0.03]);
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, -0.15]);
      addRail(gunGroup, -0.15, 0.03, 0.091, 0.022);
    }
    addErgoGrip(gunGroup, 0, -0.062, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    addTriggerGuard(gunGroup, -0.008, -0.022);

    if (isDp12) {
      const dpLen = Math.abs(zTip) - 0.14;
      const dpMidZ = (zTip - 0.15) * 0.5;
      addCylinder(gunGroup, 0.014, 0.014, dpLen, 8, bDark, [-0.018, barrelY, dpMidZ], { metalness: 0.74 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.014, 0.014, dpLen, 8, bDark, [0.018, barrelY, dpMidZ], { metalness: 0.74 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.0085, 0.0085, 0.004, 8, 0x05070d, [-0.018, barrelY, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.0085, 0.0085, 0.004, 8, 0x05070d, [0.018, barrelY, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [-0.018, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [0.018, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addRail(gunGroup, -0.36, 0.08, 0.055, 0.030);
    } else if (isBullpupSg) {
      addBarrelTube(gunGroup, zTip, -0.15, barrelY, 0.014, bDark);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [-0.015, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.013, 0.013, 0.26, 8, 0x334155, [0.015, 0.000, -0.28], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addRail(gunGroup, -0.36, 0.08, 0.055, 0.026);
    } else {
      addBarrelTube(gunGroup, zTip, -0.17, barrelY, 0.014, bDark);
      addCylinder(gunGroup, 0.013, 0.013, 0.34, 8, 0x334155, [0, 0.002, -0.34], { metalness: 0.66, roughness: 0.34 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.032, 0.044, 0.016, 0x1e293b, [0, 0.017, -0.44], { metalness: 0.72 });
      if (st === "sg_heat" || st === "spas12") {
        addCylinder(gunGroup, 0.018, 0.018, 0.30, 8, 0x1e293b, [0, 0.034, -0.34], { metalness: 0.62 }, [Math.PI / 2, 0, 0]);
        addHandguardVents(gunGroup, -0.48, -0.20, 0.038, 0.018);
      }
      addRail(gunGroup, -0.16, 0.06, 0.055, 0.024);
      addBox(gunGroup, 0.008, 0.030, 0.105, 0x1e293b, [-0.029, 0.014, -0.056], { roughness: 0.75 });
      for (let i = 0; i < 4; i++) {
        addCylinder(gunGroup, 0.007, 0.007, 0.036, 6, 0xef4444, [-0.035, 0.014, -0.020 - i * 0.024], { roughness: 0.42 });
        addCylinder(gunGroup, 0.0075, 0.0075, 0.011, 6, 0xfacc15, [-0.035, -0.006, -0.020 - i * 0.024], { metalness: 0.85 });
      }
    }
    addBox(boltGroup, 0.014, 0.022, 0.068, 0xe2e8f0, [isDp12 ? 0.030 : 0.024, 0.024, sgBoltZ], { metalness: 0.88, roughness: 0.18 });
    gunGroup.add(boltGroup);

    if (isPump) {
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
      addApertureRearSight(gunGroup, ironSightY, 0.025, 0x334155, acc);
      const sgFrontZ = isUsas ? -0.145 : (isBullpupSg ? -0.35 : zTip + 0.030);
      const sgBaseY = isUsas ? 0.091 : (isBullpupSg ? 0.055 : barrelY + 0.012);
      addFrontSightPost(gunGroup, ironSightY, sgFrontZ, 0x334155, acc, "hood", sgBaseY);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isDp12 ? 0.038 : 0.032, 0.024, sgBoltZ);

  // =========================================================================
  // [5] 輕機槍 LMG（L01~L11）
  // =========================================================================
  } else if (modelId === "lmg") {
    const isBeltLmg = rt === "belt_lmg";
    const isMg36 = st === "mg36";
    topY = isMg36 ? 0.098 : 0.074;
    barrelY = st === "mg3" ? 0.022 : 0.024;
    ironSightY = isMg36 ? 0.116 : 0.098;
    zTip = -0.56 - dL;
    gripPos = [0, -0.078, 0.05];
    restHand.set(-0.032, -0.046, -0.28);
    magAnchor.set(isBeltLmg ? -0.012 : 0, -0.084, -0.14);
    boltAnchor.set(-0.044, 0.042, -0.08);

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
        addBox(magGroup, 0.106, 0.110, 0.116, mCol, [0, -0.01, 0], { roughness: 0.72 });
        addBox(magGroup, 0.110, 0.016, 0.118, 0x1e293b, [0, 0.036, 0], { metalness: 0.55 });
        addBox(magGroup, 0.110, 0.012, 0.022, 0x334155, [0, -0.010, -0.032], { metalness: 0.50 });
        addBox(magGroup, 0.110, 0.012, 0.022, 0x334155, [0, -0.010, 0.032], { metalness: 0.50 });
      }
    } else if (isMg36) {
      addBox(gunGroup, 0.032, 0.016, 0.22, 0x1e293b, [0, 0.090, -0.06], { roughness: 0.70 });
      addBox(gunGroup, 0.026, 0.032, 0.020, 0x1e293b, [0, 0.072, 0.04]);
      addBox(gunGroup, 0.026, 0.032, 0.020, 0x1e293b, [0, 0.072, -0.16]);
      addRail(gunGroup, -0.16, 0.04, 0.097, 0.024);
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [-0.048, -0.024, 0], { metalness: 0.50 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [0.048, -0.024, 0], { metalness: 0.50 }, [Math.PI / 2, 0, 0]);
      addBox(magGroup, 0.040, 0.080, 0.052, 0x334155, [0, 0.01, 0], { metalness: 0.50 });
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.035, 0x334155, acc);
    } else {
      addRail(gunGroup, -0.19, 0.07, 0.066, 0.028);
      addRealisticMag(magGroup, 0.034, 0.192, 0.064, mCol, { curved: true, ribColor: 0x451a03 });
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
    }

    if (st === "mg3") {
      addCylinder(gunGroup, 0.030, 0.030, 0.34, 10, bDark, [0, barrelY, -0.37], { metalness: 0.66 }, [Math.PI / 2, 0, 0]);
      addHandguardVents(gunGroup, -0.52, -0.22, barrelY, 0.030);
      addBarrelTube(gunGroup, zTip, -0.52, barrelY, 0.013, 0x334155);
    } else {
      addSculptedHandguard(gunGroup, -0.39, -0.19, 0.014, 0.062, 0.068, bDark, 0x1e293b, "quad");
      if (st === "pkp" || st === "m249" || st === "pkm" || st === "m240") {
        addBox(gunGroup, 0.016, 0.014, 0.16, 0x1e293b, [0.022, 0.076, -0.30], { roughness: 0.75 });
        addBox(gunGroup, 0.008, 0.032, 0.010, 0x475569, [0.022, 0.060, -0.23], { metalness: 0.72 });
        addBox(gunGroup, 0.008, 0.032, 0.010, 0x475569, [0.022, 0.060, -0.37], { metalness: 0.72 });
      }
      addBarrelTube(gunGroup, zTip, -0.38, barrelY, 0.014, 0x334155);
      addCylinder(gunGroup, 0.009, 0.009, 0.14, 8, 0x475569, [0, 0.002, -0.44], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.006, 0.006, 0.16, 6, 0x1e293b, [-0.034, -0.022, -0.33], { metalness: 0.70 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.006, 0.006, 0.16, 6, 0x1e293b, [0.034, -0.022, -0.33], { metalness: 0.70 }, [Math.PI / 2, 0, 0]);
    }
    if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.018, "brake");
    if (!hasStockMod) addDetailedStock(gunGroup, st === "pkm" || st === "rpk" ? "wood" : "crane", fMain, bDark, 0.09);
    addErgoGrip(gunGroup, 0, -0.068, 0.05, 0x1e293b, 0x334155, 0.18, 0.100);
    addTriggerGuard(gunGroup, -0.012, -0.026);
    addBox(boltGroup, 0.016, 0.024, 0.064, 0xcbd5e1, [0.034, 0.036, -0.07], { metalness: 0.88 });
    addBox(boltGroup, 0.028, 0.012, 0.016, 0x94a3b8, [-0.044, 0.042, -0.08], { metalness: 0.78 });
    gunGroup.add(boltGroup);
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    if (!equippedMods?.optic) {
      const lmgFrontZ = isMg36 ? -0.16 : -0.37;
      const lmgBaseY = isMg36 ? 0.097 : 0.048;
      addFrontSightPost(gunGroup, ironSightY, lmgFrontZ, 0x334155, acc, isMg36 ? "hood" : "a2", lmgBaseY);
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
    isBullpupAny = isBullpupSn;

    topY = isBarrett ? 0.062 : 0.054;
    barrelY = 0.022;
    ironSightY = topY + 0.038;
    zTip = (isBarrett ? -0.72 : (isBullpupSn ? -0.56 : -0.64)) - dL;
    gripPos = [0, -0.074, 0.05];
    restHand.set(-0.024, -0.042, -0.26);
    magAnchor.set(0, -0.074, isBullpupSn ? 0.11 : -0.11);
    boltAnchor.set(0.036, 0.028, isBullpupSn ? 0.06 : -0.01);

    const rxW = isBarrett ? 0.064 : 0.050;
    const rxLen = isBullpupSn ? 0.42 : 0.28;
    addBox(gunGroup, rxW, isBarrett ? 0.056 : 0.044, rxLen, bMain, [0, 0.026, -0.05], { metalness: 0.58, roughness: 0.36 });
    addBox(gunGroup, rxW * 0.88, 0.034, rxLen * 0.94, bDark, [0, -0.010, -0.05], { metalness: 0.46, roughness: 0.50 });
    addBox(gunGroup, rxW * 0.82, 0.022, 0.078, bDark, [0, -0.032, isBullpupSn ? 0.11 : -0.11], { metalness: 0.48 });
    addReceiverDetails(gunGroup, rxW * 0.5, 0.028, -0.006, isBullpupSn ? 0.06 : -0.06, { isAr: st === "sr25" || st === "mk12" || st === "scar20", isAk: st === "svd" || st === "vss" });

    if (st === "mk12") {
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
      // 動態對齊 VSS 內建消音管末端至 zTip
      const vssStart = -0.34;
      const vssLen = Math.max(0.22, vssStart - zTip);
      const vssMid = (vssStart + zTip) * 0.5;
      addCylinder(gunGroup, 0.022, 0.022, vssLen, 10, 0x1e293b, [0, barrelY, vssMid], { metalness: 0.56, roughness: 0.44 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.010, 0.010, 0.004, 8, 0x05070d, [0, barrelY, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
    } else {
      const bRad = isBarrett ? 0.016 : 0.012;
      addBarrelTube(gunGroup, zTip, -0.37, barrelY, bRad, bMain, { metalness: 0.78, roughness: 0.26 });
      if (!isBoltAction && !isBarrett) {
        addGasBlockAndTube(gunGroup, -0.44, -0.36, barrelY, 0x1e293b, 0x64748b);
      } else {
        addCylinder(gunGroup, bRad + 0.003, bRad + 0.003, 0.016, 8, 0x1e293b, [0, barrelY, -0.46], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      }
      if (!hasMuzzleMod) {
        if (isBarrett) addMuzzleBrake(gunGroup, zTip, barrelY, 0.022, "barrett");
        else addMuzzleBrake(gunGroup, zTip, barrelY, 0.018, "brake");
      }
    }

    addBox(gunGroup, 0.044, 0.016, 0.036, 0x1e293b, [0, -0.022, -0.38], { metalness: 0.62 });
    addCylinder(gunGroup, 0.006, 0.006, 0.13, 6, 0x334155, [-0.026, -0.026, -0.31], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
    addCylinder(gunGroup, 0.006, 0.006, 0.13, 6, 0x334155, [0.026, -0.026, -0.31], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);

    if (!isBullpupSn) {
      if (!hasStockMod) {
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
      }
    } else {
      const spareMag = addRealisticMag(gunGroup, 0.032, 0.086, 0.060, mCol, { curved: false, ribColor: 0x334155 });
      spareMag.position.set(0, -0.066, -0.15);
    }

    addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    addTriggerGuard(gunGroup, -0.010, -0.022);
    const snBoltZ = isBullpupSn ? 0.06 : -0.06;
    addBox(boltGroup, 0.016, 0.020, 0.054, 0xe2e8f0, [isBarrett ? 0.031 : 0.024, 0.024, snBoltZ], { metalness: 0.88, roughness: 0.18 });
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
  // [7] 榴彈發射器 GL（P13/P14/R01/R03/R06/R07/R10）
  // =========================================================================
  } else if (modelId === "gl") {
    const isSidearmGl = SIDEARM_GL_IDS.has(up);
    const isRevolverGl = rt === "revolver_gl" || REVOLVER_GL_IDS.has(up);
    const isPumpGl = rt === "pump_gl" || PUMP_GL_IDS.has(up);
    hasMag = false;
    barrelY = 0.024;

    if (isSidearmGl) {
      const isWood = up === "P13";
      topY = 0.064;
      ironSightY = 0.062;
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
      topY = isRg6 ? 0.090 : 0.064;
      ironSightY = isRg6 ? 0.096 : 0.106;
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
        opticZOffset = -0.26;
        addBox(gunGroup, 0.058, 0.078, 0.16, 0x27272a, [0, 0.012, 0.02], { roughness: 0.65 });
        addDetailedStock(gunGroup, "crane", 0x1e293b, 0x334155, 0.09);
        addCylinder(gunGroup, 0.031, 0.031, 0.25, 12, 0x475569, [0, 0.026, -0.35], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.021, 0.021, 0.005, 10, 0x05070d, [0, 0.026, -0.476], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
        addRail(gunGroup, -0.45, -0.22, 0.056, 0.034);
        addBox(gunGroup, 0.028, 0.088, 0.032, 0x1e293b, [0, -0.052, -0.29], { roughness: 0.82 });
        if (!equippedMods?.optic) {
          addBox(gunGroup, 0.042, 0.038, 0.092, 0x334155, [0, 0.104, -0.14], { metalness: 0.58 });
          addGlowSight(gunGroup, 0, 0.106, -0.14, 0xef4444);
        }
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
      ironSightY = 0.106;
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
      topY = isM79 ? 0.082 : 0.062;
      ironSightY = isM79 ? 0.076 : 0.068;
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
        opticZOffset = -0.18;
        addBox(glBarrelPivot, 0.028, 0.076, 0.032, 0x1e293b, [0, -0.054, -0.22], { roughness: 0.80 });
        addRail(glBarrelPivot, -0.34, -0.06, 0.052, 0.026);
        addGlowSight(glBarrelPivot, 0, 0.064, -0.34, 0xef4444);
      }
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.036, 0.020, -0.08);
    }

  // =========================================================================
  // [8] 反裝甲火箭筒 Rocket（R02 / R04 / R05 / R08 / R09）
  // =========================================================================
  } else if (modelId === "rocket") {
    topY = 0.072;
    barrelY = 0.026;
    ironSightY = 0.084;
    zTip = isFrontLoadRocket ? -0.58 : -0.46;
    gripPos = [0, -0.078, 0.04];
    restHand.set(-0.028, -0.064, -0.20);
    magAnchor.set(0, 0.026, isFrontLoadRocket ? -0.50 : 0.22);
    boltAnchor.set(-0.05, 0.03, -0.10);
    hasMag = false;

    if (up === "R02") {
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
  // [9] 突擊步槍 AR & 戰鬥步槍 BR（A01~A17, B01~B09）
  // =========================================================================
  } else {
    const isAk = st === "ak74" || st === "ak12" || st === "ak308" || st === "an94" || st === "asval";
    const isBullpup = st === "aug" || st === "famas" || st === "mdrx" || st === "ash12";
    const isScar = st === "scar" || st === "scar_h" || st === "bren2";
    const isCarryHandle = st === "famas" || st === "g36" || st === "ash12";
    const isStraightBr = st === "scar_h" || st === "fal" || st === "g3" || st === "hk417" || st === "xm7" || st === "m14" || st === "ak308";
    isBullpupAny = isBullpup;

    topY = isCarryHandle ? 0.094 : (isScar ? 0.068 : 0.058);
    barrelY = isAk ? (st === "asval" ? 0.020 : 0.018) : (isBullpup ? 0.022 : 0.020);
    ironSightY = topY + 0.022;
    zTip = (isBullpup ? -0.48 : -0.54) - dL;
    gripPos = isBullpup ? [0, -0.072, -0.04] : [0, -0.074, 0.05];
    restHand.set(-0.026, -0.038, -0.27);
    magAnchor.set(0, -0.082, isBullpup ? 0.12 : -0.14);
    boltAnchor.set(-0.036, 0.036, isBullpup ? -0.14 : -0.05);

    if (isAk) {
      addBox(gunGroup, 0.046, 0.038, 0.27, bMain, [0, 0.028, -0.05], { metalness: 0.60, roughness: 0.38 });
      addBox(gunGroup, 0.038, 0.014, 0.25, bMain, [0, 0.050, -0.05], { metalness: 0.62, roughness: 0.35 });
      addBox(gunGroup, 0.048, 0.036, 0.27, bDark, [0, -0.008, -0.05], { metalness: 0.56, roughness: 0.44 });
      addReceiverDetails(gunGroup, 0.024, 0.028, -0.004, -0.075, { isAr: false, isAk: true });

      const akHgStyle = (st === "ak12" || st === "ak308") ? "quad" : "wood";
      addSculptedHandguard(gunGroup, -0.37, -0.18, 0.012, 0.046, 0.050, fMain, bDark, akHgStyle);
      if (st === "ak12" || st === "ak308") addRail(gunGroup, -0.36, 0.06, 0.056, 0.024);

      if (st === "asval") {
        // 動態對齊 AS VAL 一體式消音管至 zTip
        const valStart = -0.31;
        const valLen = Math.max(0.20, valStart - zTip);
        const valMid = (valStart + zTip) * 0.5;
        addCylinder(gunGroup, 0.022, 0.022, valLen, 10, 0x1e293b, [0, barrelY, valMid], { metalness: 0.56, roughness: 0.44 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.010, 0.010, 0.004, 8, 0x05070d, [0, barrelY, zTip - 0.001], { roughness: 0.96 }, [Math.PI / 2, 0, 0]);
      } else {
        addBarrelTube(gunGroup, zTip, -0.36, barrelY, 0.011, 0x334155);
        addGasBlockAndTube(gunGroup, -0.40, -0.19, barrelY + 0.004, 0x1e293b, 0x475569);
        if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, 0.015, "brake");
      }
      if (!hasStockMod) addDetailedStock(gunGroup, st === "ak12" || st === "ak308" ? "crane" : (st === "asval" ? "skeleton" : "wood"), fDark, bDark, 0.08);
      addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.094);
    } else if (isBullpup) {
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
      addBarrelTube(gunGroup, zTip, -0.32, barrelY, st === "ash12" ? 0.017 : 0.011, bMain);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, st === "ash12" ? 0.022 : 0.015, st === "ash12" ? "brake" : "birdcage");
      addErgoGrip(gunGroup, 0, -0.064, -0.04, 0x1e293b, 0x334155, 0.16, 0.094);
    } else {
      const upperH = isScar ? 0.054 : 0.042;
      const upperY = isScar ? 0.034 : 0.030;
      addBox(gunGroup, 0.052, upperH, 0.27, bMain, [0, upperY, -0.05], { metalness: 0.58, roughness: 0.36 });
      addBox(gunGroup, 0.042, 0.012, 0.26, bMain, [0, upperY + upperH * 0.5 + 0.003, -0.05], { metalness: 0.62, roughness: 0.32 });
      addBox(gunGroup, 0.048, 0.034, 0.25, bDark, [0, -0.008, -0.05], { metalness: 0.48, roughness: 0.48 });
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
        addRail(gunGroup, -0.19, 0.03, 0.091, 0.022);
      } else {
        addRail(gunGroup, -0.17 - hgLen, 0.07, isScar ? 0.062 : 0.054, 0.024);
      }

      addBarrelTube(gunGroup, zTip, -0.17 - hgLen, barrelY, isStraightBr ? 0.012 : 0.011, 0x334155);
      addGasBlockAndTube(gunGroup, -0.19 - hgLen, -0.18, barrelY, 0x1e293b, 0x64748b);
      if (!hasMuzzleMod) addMuzzleBrake(gunGroup, zTip, barrelY, isStraightBr ? 0.016 : 0.015, isStraightBr ? "brake" : "birdcage");

      const stkStyle = isScar ? "scar" : (st === "fal" ? "fal" : (st === "g3" || st === "m14" ? "wood" : "crane"));
      if (!hasStockMod) addDetailedStock(gunGroup, stkStyle, isScar ? fMain : fDark, bDark, 0.08);
      addErgoGrip(gunGroup, 0, -0.064, 0.05, 0x1e293b, 0x334155, 0.18, 0.096);
    }

    addTriggerGuard(gunGroup, isBullpup ? -0.10 : -0.01, -0.024);
    const rfBoltZ = isBullpup ? 0.06 : -0.075;
    const rfBoltX = st === "ash12" ? 0.031 : 0.024;
    addBox(boltGroup, 0.014, 0.020, 0.062, 0xcbd5e1, [rfBoltX, 0.028, rfBoltZ], { metalness: 0.88, roughness: 0.18 });
    addBox(boltGroup, 0.030, 0.009, 0.013, 0x94a3b8, [-0.034, 0.036, isBullpup ? -0.14 : -0.05], { metalness: 0.78 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      const rearZ = isCarryHandle ? 0.02 : 0.03;
      const frontZ = isCarryHandle
        ? (st === "g36" ? -0.18 : -0.20)
        : (isBullpup ? -0.30 : (isAk ? -0.36 : -0.37));
      const sightBaseY = isCarryHandle ? 0.092 : (isScar ? 0.062 : 0.046);
      addApertureRearSight(gunGroup, ironSightY, rearZ, 0x334155, acc);
      addFrontSightPost(gunGroup, ironSightY, frontZ, 0x334155, acc, (!isCarryHandle && (st === "m4" || st === "t91" || isAk)) ? "a2" : "hood", sightBaseY);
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

  const attRes = addAttachments3D(gunGroup, magGroup, {
    modelId,
    rawWeaponId,
    mods: equippedMods,
    zTip,
    topY,
    barrelY,
    opticHost: topCoverPivot,
    opticZOffset,
    isBullpupAny,
    isDp12,
  });

  if (Number.isFinite(attRes.opticReticleY)) {
    ironSightY = attRes.opticReticleY;
  }

  const finalTip = attRes.finalTip ?? zTip;
  muzzleAnchor.position.set(0, barrelY, finalTip - 0.02);
  flashMesh.position.copy(muzzleAnchor.position);
  gunGroup.add(muzzleAnchor);
  gunGroup.add(ejectAnchor);
  gunGroup.add(flashMesh);

  const leftHandData = buildArticulatedLeftHand(gunGroup);
  if (modelId === "shotgun") {
    addCylinder(leftHandData.shellHolder, 0.009, 0.009, 0.048, 8, 0xef4444, [0, 0.024, -0.015], { roughness: 0.40 }, [Math.PI / 2, 0, 0]);
    addCylinder(leftHandData.shellHolder, 0.0095, 0.0095, 0.016, 8, 0xfacc15, [0, 0.024, 0.016], { metalness: 0.85 }, [Math.PI / 2, 0, 0]);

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
    barrelY,
    recoilProfile,
    isPump: isPumpShotgunId(modelId, rawWeaponId, rt),
    isSidearmGl: SIDEARM_GL_IDS.has(up),
    isSideOpenGl: up === "P14" || up === "R03",
    isFrontLoadRocket,
    reloadType: rt,
    modelId,
  };
}
