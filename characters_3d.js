// ==========================================================
// GLOBAL AR HUNT v10.0 - 3D 關節人物建模與骨架動畫系統 (characters_3d.js 全 18 種敵軍 3D 完整版)
// 1. 新增 5 種新敵軍專屬 3D 模型與動畫：機械戰犬(四足奔跑)、FPV自殺機(綁彈俯衝)、重裝巨無霸(防爆厚甲)、光學迷彩特勤(動態破隱)、爆裂衝鋒兵(閃燈炸藥桶)
// 2. 保留偵察無人機、噴火重裝兵、重型機槍兵、電磁干擾兵、雙持狂戰士與全外觀玩家／NPC 模型
// 3. 支援室內／戶外 AI 射線反投影貼合（aiWorldPos）與 60 FPS 平滑位置插值，室內牆後自動隱藏
// 4. 匯出 applyLowReadyPose 供包包內 3D 展示台共用，確保戰場與包包持槍姿勢 100% 一致
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=10.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

const SKIN_PALETTE  = [0xf3c6a5, 0xe8b08a, 0xd4946a, 0xa86b43, 0x6f4428];
const HAIR_PALETTE  = [0x1e293b, 0x451a03, 0x92400e, 0xd97706, 0x94a3b8, 0xdc2626, 0x2563eb];
const SHIRT_PALETTE = [0x334155, 0x3f6212, 0x1e3a8a, 0x7f1d1d, 0x78350f, 0x0f766e, 0x475569, 0x18181b];
const PANTS_PALETTE = [0x1e293b, 0x365314, 0x44403c, 0x172554, 0x292524, 0x334155];
const SHOE_PALETTE  = [0x0f172a, 0x451a03, 0x334155, 0x1c1917];

const MOB_STYLE_MAP = {
  grunt:      { body: 0x334155, vest: 0x1e293b, visor: 0xf87171, helmet: 1, gun: "rifle" },
  shooter:    { body: 0x3f3f46, vest: 0x27272a, visor: 0xfb923c, helmet: 1, gun: "rifle" },
  flanker:    { body: 0x1f2937, vest: 0x111827, visor: 0xf59e0b, helmet: 1, gun: "smg" },
  commando:   { body: 0x1e293b, vest: 0x0f172a, visor: 0x38bdf8, helmet: 2, gun: "rifle" },
  sniper:     { body: 0x365314, vest: 0x1a2e05, visor: 0x4ade80, helmet: 1, gun: "sniper" },
  grenadier:  { body: 0x7c2d12, vest: 0x431407, visor: 0xfacc15, helmet: 2, gun: "gl" },
  shield:     { body: 0x1e3a8a, vest: 0x172554, visor: 0x38bdf8, helmet: 3, gun: "pistol", hasShield: true },
  medic:      { body: 0xe2e8f0, vest: 0x0f766e, visor: 0x4ade80, helmet: 1, gun: "smg", isMedic: true },
  rusher:     { body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfef08a, helmet: 1, gun: "smg" },
  drone:      { body: 0x334155, vest: 0x1e293b, visor: 0xef4444, helmet: 0, gun: "smg", isDrone: true },
  flamer:     { body: 0x9a3412, vest: 0x431407, visor: 0xfde047, helmet: 3, gun: "flamer", isFlamer: true },
  heavy_mg:   { body: 0x27272a, vest: 0x18181b, visor: 0xf97316, helmet: 3, gun: "lmg", isHeavyMg: true },
  jammer:     { body: 0x164e63, vest: 0x083344, visor: 0x22d3ee, helmet: 2, gun: "smg", isJammer: true },
  berserker:  { body: 0x991b1b, vest: 0x450a0a, visor: 0xfef08a, helmet: 1, gun: "smg", isDualWield: true },
  // 新增 5 種敵軍單位
  wardog:     { body: 0x334155, vest: 0x1e293b, visor: 0xef4444, helmet: 0, gun: "smg", isWardog: true },
  fpv_drone:  { body: 0x1e293b, vest: 0x0f172a, visor: 0xfef08a, helmet: 0, gun: "smg", isDrone: true, isFpv: true },
  juggernaut: { body: 0x18181b, vest: 0x27272a, visor: 0xf97316, helmet: 3, gun: "lmg", isHeavyMg: true, isJuggernaut: true },
  stealth:    { body: 0x1e293b, vest: 0x0f172a, visor: 0x38bdf8, helmet: 2, gun: "smg", isStealth: true },
  bomber:     { body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfacc15, helmet: 1, gun: "pistol", isBomber: true },
  boss:       { body: 0x18181b, vest: 0x991b1b, visor: 0xfde047, helmet: 3, gun: "lmg", isBoss: true },
};

const characterPool = new Map();
const _targetPos = new THREE.Vector3();

function pickColor(palette, idx, fallback) {
  const n = Number(idx);
  if (!Number.isFinite(n)) return fallback;
  return palette[((Math.floor(n) % palette.length) + palette.length) % palette.length];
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

function buildHeldWeapon3D(gunType, accentCol = 0x38bdf8) {
  const g = new THREE.Group();
  let muzzleZ = -0.60;
  let muzzleY = 0.025;
  let isFlame = false;

  if (gunType === "pistol") {
    addPart(g, 0.045, 0.055, 0.22, 0x334155, [0, 0.02, -0.09], { metalness: 0.65, roughness: 0.35 });
    addPart(g, 0.040, 0.095, 0.055, 0x1e293b, [0, -0.04, 0.0], { roughness: 0.8 });
    muzzleZ = -0.22;
    muzzleY = 0.02;
  } else if (gunType === "flamer") {
    isFlame = true;
    addPart(g, 0.085, 0.095, 0.42, 0x431407, [0, 0.02, -0.14], { metalness: 0.55, roughness: 0.45 });
    addPart(g, 0.055, 0.055, 0.32, 0x9a3412, [0, 0.03, -0.46], { metalness: 0.65 });
    addPart(g, 0.070, 0.070, 0.06, 0xf97316, [0, 0.03, -0.62], { metalness: 0.7 });
    addPart(g, 0.075, 0.075, 0.16, 0xdc2626, [0, -0.06, -0.24], { roughness: 0.5 });
    muzzleZ = -0.68;
    muzzleY = 0.03;
  } else if (gunType === "sniper") {
    addPart(g, 0.055, 0.075, 0.42, 0x365314, [0, 0.02, -0.14], { roughness: 0.65 });
    addPart(g, 0.032, 0.032, 0.48, 0x475569, [0, 0.03, -0.52], { metalness: 0.75, roughness: 0.3 });
    addPart(g, 0.045, 0.045, 0.26, 0x1e293b, [0, 0.088, -0.18], { metalness: 0.6 });
    addPart(g, 0.036, 0.036, 0.015, accentCol, [0, 0.088, -0.31], { emissive: accentCol, emissiveIntensity: 1.2 });
    muzzleZ = -0.78;
    muzzleY = 0.03;
  } else if (gunType === "lmg") {
    addPart(g, 0.085, 0.105, 0.48, 0x334155, [0, 0.02, -0.16], { metalness: 0.6 });
    addPart(g, 0.042, 0.042, 0.34, 0x475569, [0, 0.03, -0.50], { metalness: 0.75 });
    addPart(g, 0.12, 0.11, 0.12, 0x4d7c0f, [0, -0.08, -0.18], { roughness: 0.7 });
    addPart(g, 0.05, 0.03, 0.04, 0xfde047, [-0.04, -0.02, -0.18], { metalness: 0.85 });
    muzzleZ = -0.69;
    muzzleY = 0.03;
  } else if (gunType === "shotgun") {
    addPart(g, 0.058, 0.072, 0.38, 0x334155, [0, 0.02, -0.12], { metalness: 0.58, roughness: 0.4 });
    addPart(g, 0.036, 0.036, 0.34, 0x475569, [0, 0.04, -0.44], { metalness: 0.72 });
    addPart(g, 0.032, 0.032, 0.30, 0x1e293b, [0, 0.005, -0.42], { metalness: 0.6 });
    addPart(g, 0.064, 0.055, 0.16, 0x78350f, [0, 0.005, -0.36], { roughness: 0.78 });
    muzzleZ = -0.63;
    muzzleY = 0.04;
  } else if (gunType === "gl") {
    addPart(g, 0.11, 0.11, 0.18, 0x334155, [0, 0.02, -0.16], { metalness: 0.6 });
    addPart(g, 0.114, 0.06, 0.14, 0xeab308, [0, 0.02, -0.16], { metalness: 0.65 });
    addPart(g, 0.065, 0.065, 0.28, 0x475569, [0, 0.03, -0.38], { metalness: 0.65 });
    muzzleZ = -0.54;
    muzzleY = 0.03;
  } else if (gunType === "smg") {
    addPart(g, 0.055, 0.075, 0.34, 0x334155, [0, 0.02, -0.14], { metalness: 0.55 });
    addPart(g, 0.032, 0.15, 0.045, 0x1e293b, [0, -0.08, -0.18], { metalness: 0.45 });
    muzzleZ = -0.34;
    muzzleY = 0.02;
  } else {
    addPart(g, 0.052, 0.09, 0.18, 0x1e293b, [0, 0.01, 0.14], { roughness: 0.72 });
    addPart(g, 0.058, 0.078, 0.44, 0x334155, [0, 0.02, -0.16], { metalness: 0.55, roughness: 0.42 });
    addPart(g, 0.030, 0.030, 0.26, 0x475569, [0, 0.025, -0.46], { metalness: 0.72 });
    addPart(g, 0.036, 0.14, 0.062, 0x1e293b, [0, -0.075, -0.20], { metalness: 0.45 }, [-0.15, 0, 0]);
    addPart(g, 0.042, 0.038, 0.08, 0x1e293b, [0, 0.075, -0.12], { metalness: 0.6 });
    addPart(g, 0.014, 0.014, 0.014, accentCol, [0, 0.078, -0.16], { emissive: accentCol, emissiveIntensity: 1.2 });
    muzzleZ = -0.61;
    muzzleY = 0.025;
  }

  const muzzleFlash = new THREE.Group();
  muzzleFlash.position.set(0, muzzleY, muzzleZ);
  if (isFlame) {
    addPart(muzzleFlash, 0.22, 0.22, 0.65, 0xf97316, [0, 0, -0.32], {
      emissive: 0xea580c, emissiveIntensity: 2.8, opacity: 0.85, transparent: true,
    });
    addPart(muzzleFlash, 0.12, 0.12, 0.42, 0xfef08a, [0, 0, -0.20], {
      emissive: 0xfef08a, emissiveIntensity: 3.2, opacity: 0.94, transparent: true,
    });
  } else {
    addPart(muzzleFlash, 0.24, 0.055, 0.055, 0xfb923c, [0, 0, -0.04], {
      emissive: 0xf97316, emissiveIntensity: 2.6, opacity: 0.92, transparent: true,
    });
    addPart(muzzleFlash, 0.055, 0.24, 0.055, 0xfb923c, [0, 0, -0.04], {
      emissive: 0xf97316, emissiveIntensity: 2.6, opacity: 0.92, transparent: true,
    });
    addPart(muzzleFlash, 0.10, 0.10, 0.14, 0xfef08a, [0, 0, -0.06], {
      emissive: 0xfef08a, emissiveIntensity: 3.0, opacity: 0.96, transparent: true,
    });
  }
  muzzleFlash.visible = false;
  g.add(muzzleFlash);
  g.userData.muzzleFlash = muzzleFlash;
  return g;
}

function buildRiotShield3D() {
  const g = new THREE.Group();
  addPart(g, 0.52, 0.96, 0.045, 0x1e293b, [0, 0, 0], { metalness: 0.6, roughness: 0.4 });
  addPart(g, 0.36, 0.18, 0.052, 0x7dd3fc, [0, 0.24, 0], {
    opacity: 0.52, transparent: true, roughness: 0.15, metalness: 0.3, emissive: 0x0284c7, emissiveIntensity: 0.35,
  });
  addPart(g, 0.46, 0.06, 0.054, 0x334155, [0, 0.08, 0], { metalness: 0.7 });
  addPart(g, 0.38, 0.022, 0.056, 0x38bdf8, [0, -0.02, 0], { emissive: 0x38bdf8, emissiveIntensity: 0.9 });
  return g;
}

// ── 四軸無人機（偵察無人機 / FPV 自殺無人機） ──
function createDroneRig(profile) {
  const isFpv = Boolean(profile.isFpv);
  const sc = isFpv ? 0.78 : 1.0;
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, isFpv ? 1.35 : 1.45, 0);
  bodyPivot.scale.set(sc, sc, sc);
  root.add(bodyPivot);

  addPart(bodyPivot, 0.42, 0.16, 0.48, isFpv ? 0x0f172a : 0x1e293b, [0, 0, 0], { metalness: 0.65, roughness: 0.35 });
  addPart(bodyPivot, 0.34, 0.08, 0.36, 0x334155, [0, 0.10, 0], { metalness: 0.55 });
  addPart(bodyPivot, 0.18, 0.10, 0.08, 0x0f172a, [0, -0.01, -0.25], { metalness: 0.7 });
  const eyeMesh = addPart(bodyPivot, 0.11, 0.06, 0.04, profile.visorCol || 0xef4444, [0, -0.01, -0.29], {
    emissive: profile.visorCol || 0xef4444, emissiveIntensity: 1.8,
  });

  let blinkLed = null;
  let muzzleFlash = null;
  if (isFpv) {
    // FPV 自殺無人機：機腹綁定紅黃高爆彈頭＋閃爍紅光引信
    addPart(bodyPivot, 0.22, 0.20, 0.42, 0xdc2626, [0, -0.18, -0.04], { roughness: 0.45 });
    addPart(bodyPivot, 0.24, 0.22, 0.08, 0xfacc15, [0, -0.18, -0.14], { roughness: 0.4 });
    blinkLed = addPart(bodyPivot, 0.10, 0.10, 0.10, 0xef4444, [0, 0.16, 0], {
      emissive: 0xef4444, emissiveIntensity: 2.8,
    });
  } else {
    addPart(bodyPivot, 0.06, 0.06, 0.26, 0x475569, [0, -0.12, -0.14], { metalness: 0.75 });
    muzzleFlash = new THREE.Group();
    muzzleFlash.position.set(0, -0.12, -0.32);
    addPart(muzzleFlash, 0.20, 0.05, 0.05, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
    addPart(muzzleFlash, 0.05, 0.20, 0.05, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
    muzzleFlash.visible = false;
    bodyPivot.add(muzzleFlash);
  }

  const rotors = [];
  const armOffsets = [[-0.36, 0.04, -0.34], [0.36, 0.04, -0.34], [-0.36, 0.04, 0.34], [0.36, 0.04, 0.34]];
  armOffsets.forEach(([ax, ay, az]) => {
    addPart(bodyPivot, 0.06, 0.04, 0.44, 0x475569, [ax * 0.5, ay - 0.02, az * 0.5], { metalness: 0.6 }, [0, Math.atan2(ax, az), 0]);
    addPart(bodyPivot, 0.10, 0.09, 0.10, 0x0f172a, [ax, ay, az], { metalness: 0.7 });
    const rotor = new THREE.Group();
    rotor.position.set(ax, ay + 0.06, az);
    addPart(rotor, 0.46, 0.015, 0.045, 0x94a3b8, [0, 0, 0], { metalness: 0.5, opacity: 0.85, transparent: true });
    addPart(rotor, 0.045, 0.015, 0.46, 0x94a3b8, [0, 0, 0], { metalness: 0.5, opacity: 0.85, transparent: true });
    bodyPivot.add(rotor);
    rotors.push(rotor);
  });

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 1.92, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.08, 0.08, 0.08, 0xfde047, [Math.cos(ang) * 0.24, 0, Math.sin(ang) * 0.24], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  return {
    root, bodyPivot, isDrone: true, isFpv, rotors, eyeMesh, blinkLed, muzzleFlash, stunGroup,
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

// ── 新增：四足武裝機械戰犬（Wardog，低矮高速奔跑＋背載機槍） ──
function createWardogRig(profile) {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // 機械犬主軀幹（離地約 0.46m）
  addPart(bodyPivot, 0.34, 0.22, 0.86, 0x334155, [0, 0.48, 0], { metalness: 0.62, roughness: 0.38 });
  addPart(bodyPivot, 0.38, 0.14, 0.42, 0x1e293b, [0, 0.50, -0.10], { metalness: 0.68 });
  // 頭部感測器與紅光掃描眼
  addPart(bodyPivot, 0.24, 0.18, 0.26, 0x1e293b, [0, 0.54, -0.50], { metalness: 0.65 });
  addPart(bodyPivot, 0.18, 0.06, 0.04, 0xef4444, [0, 0.55, -0.64], { emissive: 0xef4444, emissiveIntensity: 2.0 });
  // 背部微型機槍
  addPart(bodyPivot, 0.12, 0.10, 0.38, 0x475569, [0, 0.66, -0.14], { metalness: 0.78 });
  const muzzleFlash = new THREE.Group();
  muzzleFlash.position.set(0, 0.66, -0.40);
  addPart(muzzleFlash, 0.18, 0.045, 0.045, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
  addPart(muzzleFlash, 0.045, 0.18, 0.045, 0xfb923c, [0, 0, -0.03], { emissive: 0xf97316, emissiveIntensity: 2.5, transparent: true, opacity: 0.9 });
  muzzleFlash.visible = false;
  bodyPivot.add(muzzleFlash);

  // 四條機械關節腿
  const makeDogLeg = (sx, sz) => {
    const leg = new THREE.Group();
    leg.position.set(sx * 0.20, 0.42, sz * 0.32);
    bodyPivot.add(leg);
    addPart(leg, 0.08, 0.24, 0.09, 0x475569, [0, -0.12, 0], { metalness: 0.65 });
    addPart(leg, 0.065, 0.22, 0.07, 0x1e293b, [0, -0.32, 0.03], { metalness: 0.7 }, [0.16, 0, 0]);
    return leg;
  };
  const dogLegs = [
    makeDogLeg(-1, -1), makeDogLeg(1, -1),
    makeDogLeg(-1, 1),  makeDogLeg(1, 1),
  ];

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 0.96, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.07, 0.07, 0.07, 0xfde047, [Math.cos(ang) * 0.20, 0, Math.sin(ang) * 0.20], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  return {
    root, bodyPivot, isWardog: true, dogLegs, muzzleFlash, stunGroup,
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

// ── 建立高辨識度雙關節 3D 人物模型（腳底 y=0，身高 ~1.78m，正面朝 -Z） ──
export function createCharacterRig(profile) {
  if (profile.isDrone) return createDroneRig(profile);
  if (profile.isWardog) return createWardogRig(profile);

  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const {
    skinCol, hairCol, shirtCol, pantsCol, shoeCol,
    vestCol, visorCol, helmetTier, hasVest, bagTier,
    gunType, isBoss, isMedic, isNpc, isQuest, isAlly,
    isFlamer, isHeavyMg, isJammer, isDualWield,
    isJuggernaut, isStealth, isBomber,
  } = profile;

  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.78, 0);
  bodyPivot.add(pelvis);
  addPart(pelvis, 0.40, 0.14, 0.23, pantsCol, [0, 0.02, 0], { roughness: 0.82 });
  addPart(pelvis, 0.42, 0.055, 0.25, 0x1e293b, [0, 0.075, 0], { roughness: 0.7, metalness: 0.2 });
  addPart(pelvis, 0.08, 0.065, 0.05, 0x475569, [0, 0.075, -0.125], { metalness: 0.65 });
  addPart(pelvis, 0.06, 0.14, 0.10, 0x1e293b, [0.22, -0.04, 0.01], { roughness: 0.75 });

  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.115, 0.76, 0);
    bodyPivot.add(hip);
    addPart(hip, 0.165, 0.36, 0.175, pantsCol, [0, -0.18, 0], { roughness: 0.85 });
    addPart(hip, 0.175, 0.105, 0.045, 0x1e293b, [0, -0.34, -0.085], { roughness: 0.6, metalness: 0.2 });
    const shin = new THREE.Group();
    shin.position.set(0, -0.36, 0);
    hip.add(shin);
    addPart(shin, 0.145, 0.29, 0.16, pantsCol, [0, -0.14, 0.005], { roughness: 0.85 });
    addPart(shin, 0.16, 0.13, 0.25, shoeCol, [0, -0.335, -0.03], { roughness: 0.75 });
    return { hip, shin };
  };
  const leftLegObj = makeLeg(-1);
  const rightLegObj = makeLeg(1);

  const torso = new THREE.Group();
  torso.position.set(0, 0.85, 0);
  bodyPivot.add(torso);

  addPart(torso, 0.42, 0.50, 0.23, shirtCol, [0, 0.25, 0], { roughness: 0.82 });

  if (hasVest) {
    addPart(torso, 0.45, 0.38, 0.28, vestCol, [0, 0.27, 0], { roughness: 0.72, metalness: 0.18 });
    for (let i = -1; i <= 1; i++) {
      addPart(torso, 0.095, 0.13, 0.055, 0x1e293b, [i * 0.115, 0.19, -0.155], { roughness: 0.75 });
    }
    addPart(torso, 0.09, 0.06, 0.29, 0x1e293b, [-0.15, 0.49, 0], { roughness: 0.7 });
    addPart(torso, 0.09, 0.06, 0.29, 0x1e293b, [0.15, 0.49, 0], { roughness: 0.7 });
    addPart(torso, 0.018, 0.26, 0.018, 0x94a3b8, [-0.19, 0.58, 0.11], { metalness: 0.8 });
    if (isMedic) {
      addPart(torso, 0.14, 0.045, 0.02, 0xef4444, [0, 0.36, -0.15], { emissive: 0xef4444, emissiveIntensity: 0.6 });
      addPart(torso, 0.045, 0.14, 0.02, 0xef4444, [0, 0.36, -0.15], { emissive: 0xef4444, emissiveIntensity: 0.6 });
    }
  }

  // Boss / 重型機槍兵 / 重裝巨無霸（Juggernaut）厚重肩甲與防爆護頸
  if (isBoss || isHeavyMg || isJuggernaut) {
    const padCol = isBoss ? 0x991b1b : (isJuggernaut ? 0x1e293b : 0x3f3f46);
    addPart(torso, 0.19, 0.18, 0.30, padCol, [-0.31, 0.44, 0], { metalness: 0.55, roughness: 0.35 });
    addPart(torso, 0.19, 0.18, 0.30, padCol, [0.31, 0.44, 0], { metalness: 0.55, roughness: 0.35 });
    if (isJuggernaut) {
      addPart(torso, 0.38, 0.14, 0.32, 0x27272a, [0, 0.53, 0], { metalness: 0.6, roughness: 0.4 }); // 防爆護頸領
      addPart(torso, 0.48, 0.16, 0.32, 0x27272a, [0, 0.08, 0], { metalness: 0.6 }); // 下腹防爆護甲
    }
    if (isBoss) {
      addPart(torso, 0.16, 0.08, 0.04, 0xfacc15, [0, 0.37, -0.155], { emissive: 0xca8a04, emissiveIntensity: 0.75, metalness: 0.8 });
    }
  }

  let bomberLed = null;
  if (isBomber) {
    // 爆裂衝鋒兵：背後大型紅色高爆炸藥桶＋黃色警示帶＋閃爍引信燈
    addPart(torso, 0.34, 0.46, 0.28, 0xdc2626, [0, 0.30, 0.24], { roughness: 0.45, metalness: 0.25 });
    addPart(torso, 0.36, 0.08, 0.30, 0xfacc15, [0, 0.34, 0.24], { roughness: 0.4 });
    bomberLed = addPart(torso, 0.12, 0.12, 0.12, 0xef4444, [0, 0.58, 0.24], {
      emissive: 0xef4444, emissiveIntensity: 2.6,
    });
  } else if (isFlamer) {
    addPart(torso, 0.14, 0.44, 0.14, 0xea580c, [-0.10, 0.30, 0.22], { metalness: 0.45, roughness: 0.4 });
    addPart(torso, 0.14, 0.44, 0.14, 0xea580c, [0.10, 0.30, 0.22], { metalness: 0.45, roughness: 0.4 });
    addPart(torso, 0.32, 0.05, 0.16, 0xfacc15, [0, 0.38, 0.22], { roughness: 0.5 });
  } else if (isJammer) {
    addPart(torso, 0.32, 0.36, 0.16, 0x083344, [0, 0.28, 0.21], { metalness: 0.55 });
    addPart(torso, 0.03, 0.52, 0.03, 0x94a3b8, [-0.11, 0.66, 0.21], { metalness: 0.8 });
    addPart(torso, 0.03, 0.52, 0.03, 0x94a3b8, [0.11, 0.66, 0.21], { metalness: 0.8 });
    addPart(torso, 0.07, 0.07, 0.07, 0x22d3ee, [-0.11, 0.92, 0.21], { emissive: 0x22d3ee, emissiveIntensity: 1.8 });
    addPart(torso, 0.07, 0.07, 0.07, 0x22d3ee, [0.11, 0.92, 0.21], { emissive: 0x22d3ee, emissiveIntensity: 1.8 });
  } else if (bagTier > 0) {
    const bw = 0.28 + bagTier * 0.03;
    const bh = 0.30 + bagTier * 0.04;
    const bd = 0.11 + bagTier * 0.03;
    const bCol = isNpc ? 0x6b21a8 : (isMedic ? 0xf8fafc : (bagTier >= 3 ? 0x365314 : 0x334155));
    addPart(torso, bw, bh, bd, bCol, [0, 0.28, 0.14 + bd * 0.5], { roughness: 0.82 });
    addPart(torso, bw * 0.82, 0.08, 0.03, 0x1e293b, [0, 0.20, 0.14 + bd + 0.01], { roughness: 0.7 });
  }

  const head = new THREE.Group();
  head.position.set(0, 0.54, 0);
  torso.add(head);

  addPart(head, 0.14, 0.08, 0.14, skinCol, [0, 0.01, 0], { roughness: 0.8 });
  addPart(head, 0.27, 0.27, 0.27, skinCol, [0, 0.17, 0], { roughness: 0.78 });
  addPart(head, 0.285, 0.085, 0.05, 0x0f172a, [0, 0.195, -0.125], { metalness: 0.5 });
  addPart(head, 0.23, 0.056, 0.056, visorCol, [0, 0.195, -0.132], {
    emissive: visorCol, emissiveIntensity: isNpc || isQuest || isBoss || isAlly || isJammer || isFlamer || isStealth ? 0.95 : 0.6, roughness: 0.2,
  });

  if (helmetTier >= 1) {
    const hCol = isBoss ? 0x7f1d1d : (isFlamer ? 0x9a3412 : (helmetTier >= 3 ? 0x1e293b : (helmetTier === 2 ? 0x334155 : 0x3f6212)));
    addPart(head, 0.31, 0.15, 0.31, hCol, [0, 0.265, 0.005], { metalness: 0.38, roughness: 0.5 });
    addPart(head, 0.30, 0.09, 0.18, hCol, [0, 0.18, 0.075], { metalness: 0.38, roughness: 0.5 });
    if (helmetTier >= 2) {
      addPart(head, 0.11, 0.06, 0.08, 0x0f172a, [0, 0.31, -0.165], { metalness: 0.7 });
      addPart(head, 0.032, 0.032, 0.04, visorCol, [-0.03, 0.31, -0.20], { emissive: visorCol, emissiveIntensity: 1.0 });
      addPart(head, 0.032, 0.032, 0.04, visorCol, [0.03, 0.31, -0.20], { emissive: visorCol, emissiveIntensity: 1.0 });
    }
    if (helmetTier >= 3) {
      addPart(head, 0.29, 0.09, 0.08, 0x334155, [0, 0.10, -0.125], { metalness: 0.55 });
    }
  } else {
    addPart(head, 0.29, 0.09, 0.29, hairCol, [0, 0.29, 0.005], { roughness: 0.9 });
    addPart(head, 0.285, 0.15, 0.09, hairCol, [0, 0.20, 0.11], { roughness: 0.9 });
  }

  const makeArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.285, 0.44, 0);
    torso.add(shoulder);
    addPart(shoulder, 0.135, 0.27, 0.14, shirtCol, [0, -0.13, 0], { roughness: 0.82 });

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.26, 0);
    shoulder.add(forearm);
    addPart(forearm, 0.118, 0.24, 0.122, 0x334155, [0, -0.12, 0], { roughness: 0.78 });
    addPart(forearm, 0.112, 0.095, 0.118, 0x475569, [0, -0.26, -0.01], { roughness: 0.7 });
    return { shoulder, forearm };
  };
  const leftArmObj = makeArm(-1);
  const rightArmObj = makeArm(1);

  const shieldMesh = buildRiotShield3D();
  shieldMesh.position.set(-0.04, -0.18, -0.10);
  shieldMesh.rotation.set(-1.50, -0.18, 0);
  shieldMesh.visible = Boolean(profile.hasShield);
  leftArmObj.forearm.add(shieldMesh);

  const weaponGroup = buildHeldWeapon3D(gunType, visorCol);
  weaponGroup.position.set(-0.02, -0.25, -0.02);
  weaponGroup.rotation.set(-Math.PI * 0.5, 0, 0);
  weaponGroup.visible = !isNpc;
  rightArmObj.forearm.add(weaponGroup);

  let leftWeaponGroup = null;
  let leftMuzzleFlash = null;
  if (isDualWield) {
    leftWeaponGroup = buildHeldWeapon3D("smg", visorCol);
    leftWeaponGroup.position.set(0.02, -0.25, -0.02);
    leftWeaponGroup.rotation.set(-Math.PI * 0.5, 0, 0);
    leftArmObj.forearm.add(leftWeaponGroup);
    leftMuzzleFlash = leftWeaponGroup.userData.muzzleFlash || null;
  }

  const stunGroup = new THREE.Group();
  stunGroup.position.set(0, 1.98, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i / 3) * Math.PI * 2;
    addPart(stunGroup, 0.08, 0.08, 0.08, 0xfde047, [Math.cos(ang) * 0.22, 0, Math.sin(ang) * 0.22], {
      emissive: 0xfacc15, emissiveIntensity: 1.4,
    });
  }
  stunGroup.visible = false;
  root.add(stunGroup);

  const chargeAura = addPart(root, 0.85, 0.08, 0.85, isJammer ? 0x22d3ee : 0xfacc15, [0, 0.06, 0], {
    emissive: isJammer ? 0x06b6d4 : 0xef4444, emissiveIntensity: 1.6, opacity: 0.65, transparent: true,
  });
  chargeAura.visible = Boolean(isJammer);

  const healCross = new THREE.Group();
  healCross.position.set(0, 2.05, 0);
  addPart(healCross, 0.24, 0.07, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  addPart(healCross, 0.07, 0.24, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  healCross.visible = false;
  root.add(healCross);

  // 光學迷彩特勤：複製獨立半透明材質，避免汙染全域快取
  const stealthMats = [];
  if (isStealth) {
    bodyPivot.traverse((obj) => {
      if (obj.isMesh && obj.material) {
        const m = obj.material.clone();
        m.transparent = true;
        m.opacity = 0.26;
        obj.material = m;
        stealthMats.push(m);
      }
    });
  }

  return {
    root, bodyPivot, torso, head,
    leftArm: leftArmObj.shoulder, leftForearm: leftArmObj.forearm,
    rightArm: rightArmObj.shoulder, rightForearm: rightArmObj.forearm,
    leftLeg: leftLegObj.hip, leftShin: leftLegObj.shin,
    rightLeg: rightLegObj.hip, rightShin: rightLegObj.shin,
    shieldMesh, weaponGroup, leftWeaponGroup,
    muzzleFlash: weaponGroup.userData.muzzleFlash || null,
    leftMuzzleFlash, stunGroup, chargeAura, healCross, bomberLed, stealthMats,
    isDrone: false, isWardog: false,
    isDualWield: Boolean(isDualWield), isJammer: Boolean(isJammer),
    isStealth: Boolean(isStealth), isBomber: Boolean(isBomber),
    curPos: null, curYaw: null, sig: profile.sig,
  };
}

export function applyLowReadyPose(rig, sway = 0) {
  rig.rightArm.rotation.set(0.28 + sway, 0.24, 0.14);
  rig.rightForearm.rotation.set(0.92, 0.36, 0);
  rig.leftArm.rotation.set(0.34 - sway, -0.34, -0.08);
  rig.leftForearm.rotation.set(0.70, -0.24, 0);
  if (rig.weaponGroup) {
    rig.weaponGroup.rotation.set(-1.32, 0.22, 0.16);
  }
}

export function buildProfileForPlayer(p, isAlly = false) {
  const app = p?.appearance || {};
  const skinCol = pickColor(SKIN_PALETTE, app.skin ?? 0, 0xf3c6a5);
  const hairCol = pickColor(HAIR_PALETTE, app.hair ?? 1, 0x1e293b);
  const shirtCol = pickColor(SHIRT_PALETTE, app.shirt ?? 0, 0x334155);
  const pantsCol = pickColor(PANTS_PALETTE, app.pants ?? 0, 0x1e293b);
  const shoeCol = pickColor(SHOE_PALETTE, app.shoes ?? 0, 0x0f172a);
  const hasArmor = (p?.armorHp || 0) > 0;
  const helmetTier = (p?.helmetHp || 0) > 0 ? Math.max(1, Number(p?.helmetTier || 1)) : 0;
  const bagTier = Math.max(1, Math.min(4, Number(p?.bagTier || 1)));
  const visorCol = isAlly ? 0x38bdf8 : 0xef4444;
  const hasShield = Boolean(p?.riotActive && (p?.riotHp || 0) > 0);
  const gunType = hasShield ? "pistol" : (p?.weaponModel || "rifle");
  const sig = `pl_${skinCol}_${hairCol}_${shirtCol}_${pantsCol}_${shoeCol}_${hasArmor ? 1 : 0}_${helmetTier}_${bagTier}_${isAlly ? 1 : 0}_${gunType}`;
  return {
    sig, skinCol, hairCol, shirtCol, pantsCol, shoeCol,
    vestCol: isAlly ? 0x1e3a8a : 0x1e293b, visorCol, helmetTier,
    hasVest: hasArmor, bagTier, gunType,
    isBoss: false, isMedic: false, isNpc: false, isQuest: false, isAlly, hasShield,
    isDrone: false, isFpv: false, isWardog: false, isFlamer: false, isHeavyMg: false,
    isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
  };
}

function buildProfileForEntity(item) {
  if (item.category === "npc") {
    const npc = item.raw;
    const app = npc.appearance || {};
    const skinCol = pickColor(SKIN_PALETTE, app.skin ?? 0, 0xf3c6a5);
    const hairCol = pickColor(HAIR_PALETTE, app.hair ?? 1, 0x1e293b);
    const shirtCol = pickColor(SHIRT_PALETTE, app.shirt ?? 5, 0x4c1d95);
    const pantsCol = pickColor(PANTS_PALETTE, app.pants ?? 0, 0x1e293b);
    const shoeCol = pickColor(SHOE_PALETTE, app.shoes ?? 0, 0x0f172a);
    const sig = `npc_${skinCol}_${hairCol}_${shirtCol}_${pantsCol}`;
    return {
      sig, skinCol, hairCol, shirtCol, pantsCol, shoeCol,
      vestCol: 0x581c87, visorCol: 0xd8b4fe, helmetTier: 0,
      hasVest: true, bagTier: 2, gunType: "pistol",
      isBoss: false, isMedic: false, isNpc: true, isQuest: false, isAlly: false, hasShield: false,
      isDrone: false, isFpv: false, isWardog: false, isFlamer: false, isHeavyMg: false,
      isJammer: false, isDualWield: false, isJuggernaut: false, isStealth: false, isBomber: false,
    };
  }

  if (item.category === "mob" || item.category === "test") {
    const mob = item.raw;
    const isBoss = Boolean(mob.isBoss);
    const kindKey = isBoss ? "boss" : (MOB_STYLE_MAP[mob.kind] ? mob.kind : "grunt");
    const st = MOB_STYLE_MAP[kindKey];
    const hasArmor = (mob.armor || mob.armorHp || 0) > 0;
    const hasShield = Boolean(st.hasShield || (mob.riotActive && (mob.riotHp || 0) > 0));
    const isQuest = Boolean(mob.isRoadQuestMob);
    const visorCol = isQuest ? 0xfde047 : st.visor;
    const helmetTier = mob.helmetTier || (isBoss ? 3 : (hasArmor ? Math.max(1, st.helmet) : st.helmet));
    const sig = `mob_${kindKey}_${hasArmor ? 1 : 0}_${helmetTier}_${isQuest ? 1 : 0}_${isBoss ? 1 : 0}`;
    return {
      sig,
      skinCol: 0xd4946a, hairCol: 0x1e293b,
      shirtCol: isQuest ? 0x713f12 : st.body,
      pantsCol: 0x1e293b, shoeCol: 0x0f172a,
      vestCol: st.vest, visorCol, helmetTier,
      hasVest: hasArmor || isBoss || hasShield || st.isMedic || st.isFlamer || st.isHeavyMg || st.isJammer || st.isJuggernaut,
      bagTier: st.isMedic ? 2 : (isBoss || st.isHeavyMg ? 3 : 1),
      gunType: st.gun, isBoss,
      isMedic: Boolean(st.isMedic), isNpc: false, isQuest, isAlly: false, hasShield,
      isDrone: Boolean(st.isDrone), isFpv: Boolean(st.isFpv), isWardog: Boolean(st.isWardog),
      isFlamer: Boolean(st.isFlamer), isHeavyMg: Boolean(st.isHeavyMg), isJammer: Boolean(st.isJammer),
      isDualWield: Boolean(st.isDualWield), isJuggernaut: Boolean(st.isJuggernaut),
      isStealth: Boolean(st.isStealth), isBomber: Boolean(st.isBomber),
    };
  }

  return buildProfileForPlayer(item.raw, Boolean(item.isAlly));
}

function animateCharacterRig(rig, item, now) {
  const raw = item.raw;
  const tSec = now * 0.001;
  const isStunned = item.category === "mob" && now < (raw.stunUntil || 0);
  const timeToAtk = (raw.nextAttackAt && raw.nextAttackAt > now) ? (raw.nextAttackAt - now) : Infinity;

  // 1) 四軸無人機（偵察無人機 / FPV 自殺機）
  if (rig.isDrone) {
    rig.stunGroup.visible = isStunned;
    if (isStunned) {
      rig.stunGroup.rotation.y = tSec * 5;
      rig.bodyPivot.position.y = 0.95 + Math.sin(tSec * 14) * 0.08;
      rig.bodyPivot.rotation.set(Math.sin(tSec * 11) * 0.35, 0, Math.cos(tSec * 9) * 0.35);
    } else {
      rig.bodyPivot.position.y = (rig.isFpv ? 1.32 : 1.48) + Math.sin(tSec * (rig.isFpv ? 7.5 : 4.2)) * 0.12;
      rig.bodyPivot.rotation.set(rig.isFpv ? -0.36 : -0.14, 0, Math.sin(tSec * 2.6) * 0.08);
    }
    const rotorSpin = isStunned ? tSec * 6 : tSec * (rig.isFpv ? 58 : 42);
    (rig.rotors || []).forEach((r, idx) => { r.rotation.y = (idx % 2 === 0 ? 1 : -1) * rotorSpin; });
    if (rig.blinkLed) rig.blinkLed.visible = Math.floor(now / 120) % 2 === 0;
    if (rig.muzzleFlash) {
      rig.muzzleFlash.visible = !isStunned && timeToAtk < 200;
      if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
    }
    return;
  }

  // 2) 四足機械戰犬高速奔跑動畫
  if (rig.isWardog) {
    rig.stunGroup.visible = isStunned;
    if (isStunned) {
      rig.stunGroup.rotation.y = tSec * 5;
      rig.bodyPivot.position.y = -0.06;
      rig.bodyPivot.rotation.set(0, 0, Math.sin(tSec * 10) * 0.18);
    } else {
      const gallop = tSec * 15;
      rig.bodyPivot.position.y = Math.abs(Math.sin(gallop)) * 0.07;
      rig.bodyPivot.rotation.set(Math.sin(gallop) * 0.08, 0, 0);
      const [fl, fr, bl, br] = rig.dogLegs || [];
      if (fl) fl.rotation.x = Math.sin(gallop) * 0.65;
      if (fr) fr.rotation.x = Math.sin(gallop + 0.5) * 0.65;
      if (bl) bl.rotation.x = Math.sin(gallop + Math.PI) * 0.65;
      if (br) br.rotation.x = Math.sin(gallop + Math.PI + 0.5) * 0.65;
    }
    if (rig.muzzleFlash) {
      rig.muzzleFlash.visible = !isStunned && timeToAtk < 160;
      if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
    }
    return;
  }

  // 3) 人形單位共用邏輯
  const isCharging = item.category === "mob" && Boolean(raw.chargeEndAt && now < raw.chargeEndAt);
  const isDashing = item.category === "mob" && (now < (raw.dashUntil || 0) || raw.kind === "berserker" || raw.kind === "rusher" || raw.kind === "bomber");
  const isHealing = item.category === "mob" && raw.kind === "medic" && now < (raw.healFxUntil || 0);

  const isPlayerFiring = item.category === "player" && (
    now < (raw.localFireUntil || 0) || (raw.lastFireAt && (now - raw.lastFireAt) < 750)
  );
  const isMobAiming = item.category === "mob" && !isStunned && (
    (raw.kind === "sniper" && timeToAtk < 1200) ||
    (["shooter", "grunt", "heavy_mg", "juggernaut", "flamer", "jammer", "berserker", "commando", "stealth"].includes(raw.kind) && timeToAtk < 850)
  );
  const isThrowing = item.category === "mob" && !isStunned && raw.kind === "grenadier" && timeToAtk < 950;
  const hasShield = Boolean(raw.riotActive && (raw.riotHp || 0) > 0) || (item.category === "mob" && raw.kind === "shield");
  const moveState = raw.moveState || (isDashing ? "run" : (item.category === "mob" && !isStunned && !isMobAiming ? "walk" : "idle"));

  // 光學迷彩動態透明度：距離 <= 12m、開火或暈眩時破隱顯形
  if (rig.isStealth && rig.stealthMats?.length) {
    const revealed = isStunned || isMobAiming || (item.dist || 99) <= 12;
    const targetOp = revealed ? 0.88 : (0.20 + Math.sin(tSec * 6) * 0.06);
    rig.stealthMats.forEach((m) => { m.opacity = targetOp; });
  }
  if (rig.bomberLed) rig.bomberLed.visible = Math.floor(now / 140) % 2 === 0;

  rig.shieldMesh.visible = hasShield;
  rig.stunGroup.visible = isStunned;
  rig.chargeAura.visible = isCharging || Boolean(rig.isJammer && !isStunned);
  rig.healCross.visible = isHealing;

  const showFlash = Boolean(
    (isPlayerFiring && ((now - (raw.localFireTracerAt || 0)) < 180 || Math.floor(now / 85) % 2 === 0))
    || (isMobAiming && timeToAtk < (raw.kind === "flamer" ? 420 : 180))
  );
  if (rig.muzzleFlash) {
    rig.muzzleFlash.visible = showFlash && item.category !== "npc";
    if (rig.muzzleFlash.visible) rig.muzzleFlash.rotation.z = tSec * 36;
  }
  if (rig.leftMuzzleFlash) {
    rig.leftMuzzleFlash.visible = showFlash && rig.isDualWield;
    if (rig.leftMuzzleFlash.visible) rig.leftMuzzleFlash.rotation.z = -tSec * 36;
  }

  if (isStunned) rig.stunGroup.rotation.y = tSec * 4.5;
  if (rig.chargeAura.visible) {
    const pulse = 1 + Math.sin(tSec * (rig.isJammer ? 6 : 14)) * 0.25;
    rig.chargeAura.scale.set((rig.isJammer ? 1.25 : 0.95) * pulse, 0.06, (rig.isJammer ? 1.25 : 0.95) * pulse);
  }
  if (isHealing) {
    rig.healCross.position.y = 2.02 + Math.sin(tSec * 6) * 0.08;
    rig.healCross.rotation.y = tSec * 2.5;
  }

  if (isStunned) {
    rig.torso.rotation.set(0.10, Math.sin(tSec * 6) * 0.12, Math.cos(tSec * 5) * 0.14);
    rig.head.rotation.set(0.22, Math.sin(tSec * 8) * 0.24, 0);
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.rotation.x = 0;
    rig.leftShin.rotation.x = -0.08;
    rig.rightShin.rotation.x = -0.08;
    rig.leftArm.rotation.set(0.65, -0.2, -0.35);
    rig.leftForearm.rotation.set(1.15, -0.3, 0);
    rig.rightArm.rotation.set(0.35, 0.1, 0.25);
    rig.rightForearm.rotation.set(0.65, 0, 0);
    rig.bodyPivot.position.y = 0;
    return;
  }

  let legAmp = 0;
  let kneeAmp = 0;
  let speed = 2.2;
  let leanX = 0;
  let bobY = Math.sin(tSec * 2.4) * 0.015;

  if (moveState === "run") {
    legAmp = 0.68;
    kneeAmp = 0.92;
    speed = 10.2;
    leanX = -0.16;
    bobY = Math.abs(Math.sin(tSec * speed)) * 0.07;
  } else if (moveState === "walk") {
    legAmp = 0.38;
    kneeAmp = 0.52;
    speed = 5.8;
    leanX = -0.05;
    bobY = Math.abs(Math.sin(tSec * speed)) * 0.035;
  }

  const phase = tSec * speed;
  const lSwing = Math.sin(phase) * legAmp;
  const rSwing = Math.sin(phase + Math.PI) * legAmp;
  const lKnee = moveState === "idle" ? 0.04 : Math.max(0.05, -Math.sin(phase - 0.55)) * kneeAmp;
  const rKnee = moveState === "idle" ? 0.04 : Math.max(0.05, -Math.sin(phase + Math.PI - 0.55)) * kneeAmp;

  rig.bodyPivot.position.y = bobY;
  rig.leftLeg.rotation.x = lSwing;
  rig.leftShin.rotation.x = -lKnee;
  rig.rightLeg.rotation.x = rSwing;
  rig.rightShin.rotation.x = -rKnee;

  rig.torso.rotation.set(leanX, Math.sin(phase) * (legAmp * 0.14), 0);
  rig.head.rotation.set(-leanX * 0.5, item.category === "npc" ? Math.sin(tSec * 1.1) * 0.22 : 0, 0);

  if (item.category === "npc") {
    rig.leftArm.rotation.set(-lSwing * 0.75, 0, -0.08);
    rig.leftForearm.rotation.set(0.22 + Math.max(0, -lSwing) * 0.35, 0, 0);
    rig.rightArm.rotation.set(-rSwing * 0.75, 0, 0.08);
    rig.rightForearm.rotation.set(0.22 + Math.max(0, -rSwing) * 0.35, 0, 0);
  } else if (rig.isDualWield) {
    const kick = isMobAiming ? Math.sin(tSec * 32) * 0.12 : Math.sin(phase) * 0.12;
    rig.rightArm.rotation.set(0.56 + kick, 0.08, -0.06);
    rig.rightForearm.rotation.set(0.88, 0.04, 0);
    rig.leftArm.rotation.set(0.56 - kick, -0.08, 0.06);
    rig.leftForearm.rotation.set(0.88, -0.04, 0);
    if (rig.weaponGroup) rig.weaponGroup.rotation.set(-Math.PI * 0.5, -0.06, 0);
    if (rig.leftWeaponGroup) rig.leftWeaponGroup.rotation.set(-Math.PI * 0.5, 0.06, 0);
  } else if (isCharging) {
    rig.rightArm.rotation.set(0.62, 0.12, -0.08);
    rig.rightForearm.rotation.set(0.95 + Math.sin(tSec * 18) * 0.06, 0.10, 0);
    rig.leftArm.rotation.set(0.66, -0.44, 0.10);
    rig.leftForearm.rotation.set(0.90, -0.34, 0);
    if (rig.weaponGroup) rig.weaponGroup.rotation.set(-Math.PI * 0.5, -0.22, 0);
  } else if (isThrowing) {
    rig.rightArm.rotation.set(1.65, 0.15, 0.22);
    rig.rightForearm.rotation.set(0.75, 0, 0);
    rig.leftArm.rotation.set(0.28, -0.25, -0.12);
    rig.leftForearm.rotation.set(0.65, -0.2, 0);
  } else if (hasShield) {
    const kick = isPlayerFiring ? Math.sin(tSec * 38) * 0.08 : 0;
    rig.leftArm.rotation.set(0.38, -0.26, 0.06);
    rig.leftForearm.rotation.set(1.12, -0.24, 0);
    rig.shieldMesh.rotation.set(-1.50, -0.18, 0);
    rig.rightArm.rotation.set(0.60 + kick, 0.08, -0.06);
    rig.rightForearm.rotation.set(0.96, 0.06, 0);
    if (rig.weaponGroup) rig.weaponGroup.rotation.set(-Math.PI * 0.5, -0.12, 0);
  } else if (isPlayerFiring || isMobAiming) {
    const kick = isPlayerFiring ? Math.abs(Math.sin(tSec * 36)) * 0.10 : 0;
    rig.rightArm.rotation.set(0.58 + kick, 0.16, -0.06);
    rig.rightForearm.rotation.set(0.98 - kick * 0.4, 0.10, 0);
    rig.leftArm.rotation.set(0.62 + kick * 0.6, -0.46, 0.10);
    rig.leftForearm.rotation.set(0.92, -0.34, 0);
    if (rig.weaponGroup) rig.weaponGroup.rotation.set(-Math.PI * 0.5, -0.24, 0);
  } else {
    const sway = Math.sin(phase) * (moveState === "run" ? 0.12 : (moveState === "walk" ? 0.06 : 0.015));
    applyLowReadyPose(rig, sway);
  }
}

export function syncCharacters3D({ state, targets = [], npcs = [], now, dt, sizeBoost = 1 }) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return false;

  const safeDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0.001, dt)) : 0.016;
  const activeKeys = new Set();
  const items = [];

  for (const t of targets) {
    if (!t || t.dead || t.isVehicle || t.wallBlocked) continue;
    const raw = t.raw;
    const category = t.isMob ? "mob" : (t.isTest ? "test" : "player");
    const id = raw.uid || raw.id || `${category}_${items.length}`;
    items.push({
      key: `${category}_${id}`,
      category,
      raw,
      isAlly: Boolean(t.isAlly),
      lat: t.isTest ? raw.lat : (raw.dispLat ?? raw.lat),
      lng: t.isTest ? raw.lng : (raw.dispLng ?? raw.lng),
      floorDiff: (raw.floor || state.floor) - state.floor,
      dist: t.dist,
      aiSnapped: Boolean(t.aiSnapped),
      aiWorldPos: t.aiWorldPos || null,
    });
  }

  for (const n of npcs) {
    if (!n || !n.raw) continue;
    items.push({
      key: `npc_${n.raw.id || items.length}`,
      category: "npc",
      raw: n.raw,
      isAlly: false,
      lat: n.raw.lat,
      lng: n.raw.lng,
      floorDiff: 0,
      dist: n.dist,
      aiSnapped: false,
      aiWorldPos: null,
    });
  }

  for (const item of items) {
    activeKeys.add(item.key);
    const profile = buildProfileForEntity(item);
    let rig = characterPool.get(item.key);

    if (!rig || rig.sig !== profile.sig) {
      if (rig && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      rig = createCharacterRig(profile);
      worldRoot.add(rig.root);
      characterPool.set(item.key, rig);
    }

    const wp = (item.aiSnapped && item.aiWorldPos)
      ? item.aiWorldPos
      : geoToWorldPos(state.lat, state.lng, item.lat, item.lng, item.floorDiff);

    _targetPos.set(wp.x, wp.y, wp.z);
    if (!rig.curPos) {
      rig.curPos = _targetPos.clone();
    } else if (rig.curPos.distanceTo(_targetPos) > 8) {
      rig.curPos.copy(_targetPos);
    } else {
      const posAlpha = Math.min(1, safeDt * (item.aiSnapped ? 14 : 10));
      rig.curPos.lerp(_targetPos, posAlpha);
    }
    rig.root.position.copy(rig.curPos);

    const bossMult = item.category === "mob" && item.raw.isBoss
      ? 1.35
      : (item.category === "mob" && item.raw.kind === "juggernaut"
        ? 1.25
        : (item.category === "mob" && (item.raw.kind === "heavy_mg" || item.raw.kind === "flamer") ? 1.12 : 1));
    const boostMult = (item.category === "npc" || item.isAlly) ? 1 : sizeBoost;
    const finalScale = bossMult * boostMult;
    rig.root.scale.set(finalScale, finalScale, finalScale);

    let targetHeading = typeof item.raw.facing === "number" ? item.raw.facing : item.raw.heading;
    if (typeof targetHeading !== "number" || Number.isNaN(targetHeading)) {
      targetHeading = (Math.atan2(-rig.curPos.x, rig.curPos.z) * 180) / Math.PI;
    }
    const targetYaw = -targetHeading * DEG2RAD;
    if (rig.curYaw === null) {
      rig.curYaw = targetYaw;
    } else {
      let diff = ((targetYaw - rig.curYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      rig.curYaw += diff * Math.min(1, safeDt * 10);
    }
    rig.root.rotation.y = rig.curYaw;

    animateCharacterRig(rig, item, now);
  }

  for (const [key, rig] of characterPool.entries()) {
    if (!activeKeys.has(key)) {
      if (rig.root.parent === worldRoot) worldRoot.remove(rig.root);
      characterPool.delete(key);
    }
  }

  return true;
}

export function clearCharacters3D() {
  const { worldRoot } = getScene3D();
  for (const rig of characterPool.values()) {
    if (worldRoot && rig.root.parent === worldRoot) worldRoot.remove(rig.root);
  }
  characterPool.clear();
}
