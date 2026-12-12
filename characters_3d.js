// ==========================================================
// GLOBAL AR HUNT v10.0 - 3D 關節人物建模與骨架動畫系統 (characters_3d.js)
// 1. 升級雙關節骨架（上臂＋手肘前臂、大腿＋膝蓋小腿），徹底消除直臂「殭屍走」與僵硬直腿
// 2. 修正舉盾防爆盾傾斜平放與槍口局部軸向，確保防爆盾垂直立於身前、槍口精準朝前
// 3. 支援真人玩家／隊友／T1~T7 副本敵軍／Boss／路邊 NPC／測試標靶 360° 順暢轉向與紙娃娃裝備
// 4. 全部件共用單一 Unit BoxGeometry，進出視野零 GPU 記憶體洩漏，維持手機高幀率
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, geoToWorldPos,
} from "./scene3d.js?v=10.0";

const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

// 對應玩家外觀索引的安全調色盤（膚色／髮色／上衣／褲子／戰術靴）
const SKIN_PALETTE  = [0xf3c6a5, 0xe8b08a, 0xd4946a, 0xa86b43, 0x6f4428];
const HAIR_PALETTE  = [0x1e293b, 0x451a03, 0x92400e, 0xd97706, 0x94a3b8, 0xdc2626, 0x2563eb];
const SHIRT_PALETTE = [0x334155, 0x3f6212, 0x1e3a8a, 0x7f1d1d, 0x78350f, 0x0f766e, 0x475569, 0x18181b];
const PANTS_PALETTE = [0x1e293b, 0x365314, 0x44403c, 0x172554, 0x292524, 0x334155];
const SHOE_PALETTE  = [0x0f172a, 0x451a03, 0x334155, 0x1c1917];

const MOB_STYLE_MAP = {
  grunt:     { body: 0x334155, vest: 0x1e293b, visor: 0xf87171, helmet: 1, gun: "rifle" },
  shooter:   { body: 0x3f3f46, vest: 0x27272a, visor: 0xfb923c, helmet: 1, gun: "rifle" },
  sniper:    { body: 0x365314, vest: 0x1a2e05, visor: 0x4ade80, helmet: 1, gun: "sniper" },
  grenadier: { body: 0x7c2d12, vest: 0x431407, visor: 0xfacc15, helmet: 2, gun: "gl" },
  shield:    { body: 0x1e3a8a, vest: 0x172554, visor: 0x38bdf8, helmet: 3, gun: "pistol", hasShield: true },
  medic:     { body: 0xe2e8f0, vest: 0x0f766e, visor: 0x4ade80, helmet: 1, gun: "smg", isMedic: true },
  rusher:    { body: 0x7f1d1d, vest: 0x450a0a, visor: 0xfef08a, helmet: 1, gun: "smg" },
  boss:      { body: 0x18181b, vest: 0x991b1b, visor: 0xfde047, helmet: 3, gun: "lmg", isBoss: true },
};

const characterPool = new Map();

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
  if (gunType === "pistol") {
    addPart(g, 0.045, 0.055, 0.22, 0x334155, [0, 0.02, -0.09], { metalness: 0.65, roughness: 0.35 });
    addPart(g, 0.040, 0.095, 0.055, 0x1e293b, [0, -0.04, 0.0], { roughness: 0.8 });
    return g;
  }
  if (gunType === "sniper") {
    addPart(g, 0.055, 0.075, 0.42, 0x365314, [0, 0.02, -0.14], { roughness: 0.65 });
    addPart(g, 0.032, 0.032, 0.48, 0x475569, [0, 0.03, -0.52], { metalness: 0.75, roughness: 0.3 });
    addPart(g, 0.045, 0.045, 0.26, 0x1e293b, [0, 0.088, -0.18], { metalness: 0.6 });
    addPart(g, 0.036, 0.036, 0.015, accentCol, [0, 0.088, -0.31], { emissive: accentCol, emissiveIntensity: 1.2 });
    return g;
  }
  if (gunType === "lmg") {
    addPart(g, 0.085, 0.105, 0.48, 0x334155, [0, 0.02, -0.16], { metalness: 0.6 });
    addPart(g, 0.042, 0.042, 0.34, 0x475569, [0, 0.03, -0.50], { metalness: 0.75 });
    addPart(g, 0.12, 0.11, 0.12, 0x4d7c0f, [0, -0.08, -0.18], { roughness: 0.7 });
    addPart(g, 0.05, 0.03, 0.04, 0xfde047, [-0.04, -0.02, -0.18], { metalness: 0.85 });
    return g;
  }
  if (gunType === "gl") {
    addPart(g, 0.11, 0.11, 0.18, 0x334155, [0, 0.02, -0.16], { metalness: 0.6 });
    addPart(g, 0.114, 0.06, 0.14, 0xeab308, [0, 0.02, -0.16], { metalness: 0.65 });
    addPart(g, 0.065, 0.065, 0.28, 0x475569, [0, 0.03, -0.38], { metalness: 0.65 });
    return g;
  }
  if (gunType === "smg") {
    addPart(g, 0.055, 0.075, 0.34, 0x334155, [0, 0.02, -0.14], { metalness: 0.55 });
    addPart(g, 0.032, 0.15, 0.045, 0x1e293b, [0, -0.08, -0.18], { metalness: 0.45 });
    return g;
  }
  // rifle（預設突擊步槍）
  addPart(g, 0.058, 0.078, 0.44, 0x334155, [0, 0.02, -0.16], { metalness: 0.55, roughness: 0.42 });
  addPart(g, 0.030, 0.030, 0.26, 0x475569, [0, 0.025, -0.46], { metalness: 0.72 });
  addPart(g, 0.036, 0.14, 0.062, 0x1e293b, [0, -0.075, -0.20], { metalness: 0.45 }, [-0.15, 0, 0]);
  addPart(g, 0.042, 0.038, 0.08, 0x1e293b, [0, 0.075, -0.12], { metalness: 0.6 });
  addPart(g, 0.014, 0.014, 0.014, accentCol, [0, 0.078, -0.16], { emissive: accentCol, emissiveIntensity: 1.2 });
  return g;
}

function buildRiotShield3D() {
  const g = new THREE.Group();
  // 防爆盾外框（深鋼灰）
  addPart(g, 0.52, 0.96, 0.045, 0x1e293b, [0, 0, 0], { metalness: 0.6, roughness: 0.4 });
  // 上方透明防彈觀察窗
  addPart(g, 0.36, 0.18, 0.052, 0x7dd3fc, [0, 0.24, 0], {
    opacity: 0.52, transparent: true, roughness: 0.15, metalness: 0.3, emissive: 0x0284c7, emissiveIntensity: 0.35,
  });
  // 中央防護強化條與發光條
  addPart(g, 0.46, 0.06, 0.054, 0x334155, [0, 0.08, 0], { metalness: 0.7 });
  addPart(g, 0.38, 0.022, 0.056, 0x38bdf8, [0, -0.02, 0], { emissive: 0x38bdf8, emissiveIntensity: 0.9 });
  return g;
}

// ── 建立高辨識度雙關節 3D 人物模型（腳底 y=0，身高 ~1.78m，正面朝 -Z） ──
export function createCharacterRig(profile) {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const {
    skinCol, hairCol, shirtCol, pantsCol, shoeCol,
    vestCol, visorCol, helmetTier, hasVest, bagTier,
    gunType, isBoss, isMedic, isNpc, isQuest, isAlly,
  } = profile;

  // 1) 骨盆與戰術腰帶（y = 0.78）
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.78, 0);
  bodyPivot.add(pelvis);
  addPart(pelvis, 0.40, 0.14, 0.23, pantsCol, [0, 0.02, 0], { roughness: 0.82 });
  addPart(pelvis, 0.42, 0.055, 0.25, 0x1e293b, [0, 0.075, 0], { roughness: 0.7, metalness: 0.2 });
  addPart(pelvis, 0.08, 0.065, 0.05, 0x475569, [0, 0.075, -0.125], { metalness: 0.65 }); // 腰帶扣
  addPart(pelvis, 0.06, 0.14, 0.10, 0x1e293b, [0.22, -0.04, 0.01], { roughness: 0.75 }); // 右腿槍套

  // 2) 左右雙關節腿（大腿樞軸＋膝蓋小腿樞軸）
  const makeLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.115, 0.76, 0);
    bodyPivot.add(hip);
    // 大腿＋戰術護膝
    addPart(hip, 0.165, 0.36, 0.175, pantsCol, [0, -0.18, 0], { roughness: 0.85 });
    addPart(hip, 0.175, 0.105, 0.045, 0x1e293b, [0, -0.34, -0.085], { roughness: 0.6, metalness: 0.2 });
    // 膝蓋關節（小腿＋作戰靴）
    const shin = new THREE.Group();
    shin.position.set(0, -0.36, 0);
    hip.add(shin);
    addPart(shin, 0.145, 0.29, 0.16, pantsCol, [0, -0.14, 0.005], { roughness: 0.85 });
    addPart(shin, 0.16, 0.13, 0.25, shoeCol, [0, -0.335, -0.03], { roughness: 0.75 });
    return { hip, shin };
  };
  const leftLegObj = makeLeg(-1);
  const rightLegObj = makeLeg(1);

  // 3) 上半身軀幹（樞軸在腰部，跑步／瞄準時可自然前傾）
  const torso = new THREE.Group();
  torso.position.set(0, 0.85, 0);
  bodyPivot.add(torso);

  // 基礎上衣
  addPart(torso, 0.42, 0.50, 0.23, shirtCol, [0, 0.25, 0], { roughness: 0.82 });

  // 防彈背心（Plate Carrier）＋ 胸前彈匣袋 ＋ 無線電天線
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

  // Boss 重甲護肩與金色胸甲徽記
  if (isBoss) {
    addPart(torso, 0.18, 0.16, 0.28, 0x991b1b, [-0.30, 0.44, 0], { metalness: 0.55, roughness: 0.35 });
    addPart(torso, 0.18, 0.16, 0.28, 0x991b1b, [0.30, 0.44, 0], { metalness: 0.55, roughness: 0.35 });
    addPart(torso, 0.16, 0.08, 0.04, 0xfacc15, [0, 0.37, -0.155], { emissive: 0xca8a04, emissiveIntensity: 0.75, metalness: 0.8 });
  }

  // 戰術背包（依 bagTier 1~4 變大）
  if (bagTier > 0) {
    const bw = 0.28 + bagTier * 0.03;
    const bh = 0.30 + bagTier * 0.04;
    const bd = 0.11 + bagTier * 0.03;
    const bCol = isNpc ? 0x6b21a8 : (isMedic ? 0xf8fafc : (bagTier >= 3 ? 0x365314 : 0x334155));
    addPart(torso, bw, bh, bd, bCol, [0, 0.28, 0.14 + bd * 0.5], { roughness: 0.82 });
    addPart(torso, bw * 0.82, 0.08, 0.03, 0x1e293b, [0, 0.20, 0.14 + bd + 0.01], { roughness: 0.7 });
  }

  // 4) 頭部樞軸（含臉部、護目鏡、髮型、T1~T3 戰術頭盔）
  const head = new THREE.Group();
  head.position.set(0, 0.54, 0);
  torso.add(head);

  addPart(head, 0.14, 0.08, 0.14, skinCol, [0, 0.01, 0], { roughness: 0.8 });
  addPart(head, 0.27, 0.27, 0.27, skinCol, [0, 0.17, 0], { roughness: 0.78 });
  addPart(head, 0.285, 0.085, 0.05, 0x0f172a, [0, 0.195, -0.125], { metalness: 0.5 });
  addPart(head, 0.23, 0.056, 0.056, visorCol, [0, 0.195, -0.132], {
    emissive: visorCol, emissiveIntensity: isNpc || isQuest || isBoss || isAlly ? 0.9 : 0.6, roughness: 0.2,
  });

  if (helmetTier >= 1) {
    const hCol = isBoss ? 0x7f1d1d : (helmetTier >= 3 ? 0x1e293b : (helmetTier === 2 ? 0x334155 : 0x3f6212));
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

  // 5) 左右雙關節手臂（肩關節上臂＋手肘關節前臂與手套）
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

  // 防爆盾掛載於左前臂，加上垂直補償角確保舉盾時直立護在身前
  const shieldMesh = buildRiotShield3D();
  shieldMesh.position.set(-0.04, -0.18, -0.10);
  shieldMesh.rotation.set(-1.50, 0.18, 0);
  shieldMesh.visible = Boolean(profile.hasShield);
  leftArmObj.forearm.add(shieldMesh);

  // 手持 3D 武器掛載於右前臂手掌（-π/2 確保前臂前伸時槍口筆直朝前 -Z）
  const weaponGroup = buildHeldWeapon3D(gunType, visorCol);
  weaponGroup.position.set(-0.02, -0.25, -0.02);
  weaponGroup.rotation.set(-Math.PI * 0.5, 0, 0);
  weaponGroup.visible = !isNpc;
  rightArmObj.forearm.add(weaponGroup);

  // 6) 狀態特效群組（暈眩轉星、Boss 蓄力光環、醫護兵治療十字）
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

  const chargeAura = addPart(root, 0.85, 0.08, 0.85, 0xfacc15, [0, 0.06, 0], {
    emissive: 0xef4444, emissiveIntensity: 1.6, opacity: 0.72, transparent: true,
  });
  chargeAura.visible = false;

  const healCross = new THREE.Group();
  healCross.position.set(0, 2.05, 0);
  addPart(healCross, 0.24, 0.07, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  addPart(healCross, 0.07, 0.24, 0.07, 0x4ade80, [0, 0, 0], { emissive: 0x22c55e, emissiveIntensity: 1.3 });
  healCross.visible = false;
  root.add(healCross);

  return {
    root,
    bodyPivot,
    torso,
    head,
    leftArm: leftArmObj.shoulder,
    leftForearm: leftArmObj.forearm,
    rightArm: rightArmObj.shoulder,
    rightForearm: rightArmObj.forearm,
    leftLeg: leftLegObj.hip,
    leftShin: leftLegObj.shin,
    rightLeg: rightLegObj.hip,
    rightShin: rightLegObj.shin,
    shieldMesh,
    weaponGroup,
    stunGroup,
    chargeAura,
    healCross,
    curYaw: null,
    sig: profile.sig,
  };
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
  const sig = `pl_${skinCol}_${hairCol}_${shirtCol}_${pantsCol}_${shoeCol}_${hasArmor ? 1 : 0}_${helmetTier}_${bagTier}_${isAlly ? 1 : 0}`;
  return {
    sig, skinCol, hairCol, shirtCol, pantsCol, shoeCol,
    vestCol: isAlly ? 0x1e3a8a : 0x1e293b,
    visorCol,
    helmetTier,
    hasVest: hasArmor,
    bagTier,
    gunType: hasShield ? "pistol" : "rifle",
    isBoss: false, isMedic: false, isNpc: false, isQuest: false, isAlly, hasShield,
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
      skinCol: 0xd4946a,
      hairCol: 0x1e293b,
      shirtCol: isQuest ? 0x713f12 : st.body,
      pantsCol: 0x1e293b,
      shoeCol: 0x0f172a,
      vestCol: st.vest,
      visorCol,
      helmetTier,
      hasVest: hasArmor || isBoss || hasShield || st.isMedic,
      bagTier: st.isMedic ? 2 : (isBoss ? 3 : 1),
      gunType: st.gun,
      isBoss,
      isMedic: Boolean(st.isMedic),
      isNpc: false,
      isQuest,
      isAlly: false,
      hasShield,
    };
  }

  return buildProfileForPlayer(item.raw, Boolean(item.isAlly));
}

function animateCharacterRig(rig, item, now) {
  const raw = item.raw;
  const tSec = now * 0.001;
  const isStunned = item.category === "mob" && now < (raw.stunUntil || 0);
  const isCharging = item.category === "mob" && Boolean(raw.chargeEndAt && now < raw.chargeEndAt);
  const isDashing = item.category === "mob" && now < (raw.dashUntil || 0);
  const isHealing = item.category === "mob" && raw.kind === "medic" && now < (raw.healFxUntil || 0);
  const timeToAtk = (raw.nextAttackAt && raw.nextAttackAt > now) ? (raw.nextAttackAt - now) : Infinity;
  const isAiming = item.category === "mob" && !isStunned && (
    (raw.kind === "sniper" && timeToAtk < 1200) ||
    ((raw.kind === "shooter" || raw.kind === "grunt") && timeToAtk < 850)
  );
  const isThrowing = item.category === "mob" && !isStunned && raw.kind === "grenadier" && timeToAtk < 950;
  const hasShield = Boolean(raw.riotActive && (raw.riotHp || 0) > 0) || (item.category === "mob" && raw.kind === "shield");
  const moveState = raw.moveState || (isDashing ? "run" : (item.category === "mob" && !isStunned && !isAiming ? "walk" : "idle"));

  rig.shieldMesh.visible = hasShield;
  rig.stunGroup.visible = isStunned;
  rig.chargeAura.visible = isCharging;
  rig.healCross.visible = isHealing;

  if (isStunned) rig.stunGroup.rotation.y = tSec * 4.5;
  if (isCharging) {
    const pulse = 1 + Math.sin(tSec * 14) * 0.22;
    rig.chargeAura.scale.set(0.95 * pulse, 0.08, 0.95 * pulse);
  }
  if (isHealing) {
    rig.healCross.position.y = 2.02 + Math.sin(tSec * 6) * 0.08;
    rig.healCross.rotation.y = tSec * 2.5;
  }

  // 暈眩狀態：低頭扶額晃動
  if (isStunned) {
    rig.torso.rotation.set(0.10, Math.sin(tSec * 6) * 0.12, Math.cos(tSec * 5) * 0.14);
    rig.head.rotation.set(0.22, Math.sin(tSec * 8) * 0.24, 0);
    rig.leftLeg.rotation.x = 0;
    rig.rightLeg.rotation.x = 0;
    rig.leftShin.rotation.x = -0.08;
    rig.rightShin.rotation.x = -0.08;
    rig.leftArm.rotation.set(0.65, 0.2, -0.35);
    rig.leftForearm.rotation.set(1.15, 0.3, 0);
    rig.rightArm.rotation.set(0.35, -0.1, 0.25);
    rig.rightForearm.rotation.set(0.65, 0, 0);
    rig.bodyPivot.position.y = 0;
    return;
  }

  // 雙關節步伐（大腿擺動＋小腿自然向後屈膝）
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

  // 雙關節手臂姿態（上臂自然微垂＋手肘彎曲收於胸前，徹底告別殭屍直臂）
  if (item.category === "npc") {
    rig.leftArm.rotation.set(-lSwing * 0.75, 0, -0.08);
    rig.leftForearm.rotation.set(0.22 + Math.max(0, -lSwing) * 0.35, 0, 0);
    rig.rightArm.rotation.set(-rSwing * 0.75, 0, 0.08);
    rig.rightForearm.rotation.set(0.22 + Math.max(0, -rSwing) * 0.35, 0, 0);
  } else if (isCharging) {
    rig.rightArm.rotation.set(0.62, -0.12, 0.12);
    rig.rightForearm.rotation.set(0.95 + Math.sin(tSec * 18) * 0.06, -0.15, 0);
    rig.leftArm.rotation.set(0.68, 0.38, -0.10);
    rig.leftForearm.rotation.set(0.88, 0.35, 0);
  } else if (isThrowing) {
    rig.rightArm.rotation.set(1.65, -0.15, 0.22);
    rig.rightForearm.rotation.set(0.75, 0, 0);
    rig.leftArm.rotation.set(0.28, 0.25, -0.12);
    rig.leftForearm.rotation.set(0.65, 0.2, 0);
  } else if (hasShield) {
    rig.leftArm.rotation.set(0.38, 0.26, -0.06);
    rig.leftForearm.rotation.set(1.12, 0.24, 0);
    rig.shieldMesh.rotation.set(-1.50, 0.18, 0);
    rig.rightArm.rotation.set(0.55, -0.10, 0.08);
    rig.rightForearm.rotation.set(0.98, 0, 0);
  } else if (moveState === "run") {
    const sway = Math.sin(phase) * 0.12;
    rig.rightArm.rotation.set(0.26 + sway, -0.25, 0.12);
    rig.rightForearm.rotation.set(1.08, -0.45, 0);
    rig.leftArm.rotation.set(0.32 - sway, 0.45, -0.08);
    rig.leftForearm.rotation.set(1.05, 0.55, 0);
  } else if (isAiming || item.category === "test") {
    rig.rightArm.rotation.set(0.56, -0.12, 0.06);
    rig.rightForearm.rotation.set(1.00, -0.18, 0);
    rig.leftArm.rotation.set(0.52, 0.46, -0.06);
    rig.leftForearm.rotation.set(0.98, 0.42, 0);
  } else {
    const sway = Math.sin(phase) * (moveState === "walk" ? 0.08 : 0.02);
    rig.rightArm.rotation.set(0.24 + sway, -0.16, 0.08);
    rig.rightForearm.rotation.set(0.84, -0.22, 0);
    rig.leftArm.rotation.set(0.28 - sway, 0.42, -0.06);
    rig.leftForearm.rotation.set(0.82, 0.38, 0);
  }
}

// ── 每幀同步所有 3D 人物至世界場景（回傳 true 代表 3D 已接管人物繪製） ──
export function syncCharacters3D({ state, targets = [], npcs = [], now, dt, sizeBoost = 1 }) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) return false;
  const { worldRoot } = getScene3D();
  if (!worldRoot) return false;

  const activeKeys = new Set();
  const items = [];

  for (const t of targets) {
    if (!t || t.dead || t.isVehicle || t.aiSnapped) continue;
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

    // 1) GPS 經緯度換算 Three.js 真實 3D 世界座標
    const wp = geoToWorldPos(state.lat, state.lng, item.lat, item.lng, item.floorDiff);
    rig.root.position.set(wp.x, wp.y, wp.z);

    // 2) 體型縮放（Boss 1.35 倍、腎上腺素 A 型 1.3 倍）
    const bossMult = item.category === "mob" && item.raw.isBoss ? 1.35 : 1;
    const boostMult = (item.category === "npc" || item.isAlly) ? 1 : sizeBoost;
    const finalScale = bossMult * boostMult;
    rig.root.scale.set(finalScale, finalScale, finalScale);

    // 3) 360° 順暢朝向插值（0°=北=-Z、90°=東=+X → rotY = -heading * DEG2RAD）
    let targetHeading = typeof item.raw.facing === "number" ? item.raw.facing : item.raw.heading;
    if (typeof targetHeading !== "number" || Number.isNaN(targetHeading)) {
      targetHeading = (Math.atan2(-wp.x, wp.z) * 180) / Math.PI;
    }
    const targetYaw = -targetHeading * DEG2RAD;
    if (rig.curYaw === null) {
      rig.curYaw = targetYaw;
    } else {
      let diff = ((targetYaw - rig.curYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      rig.curYaw += diff * Math.min(1, dt * 10);
    }
    rig.root.rotation.y = rig.curYaw;

    // 4) 執行雙關節骨架動畫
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
