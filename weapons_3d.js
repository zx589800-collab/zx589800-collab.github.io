// ==========================================================
// GLOBAL AR HUNT V12 - 第一人稱真 3D 寫實低多邊形槍械動畫、全 9 大類真 3D 機瞄與開鏡減速控制器 (weapons_3d.js)
// 1. 模組化拆分建構邏輯至 weapons_3d_builders.js?v=12.0，本模組專注於 Rig 快取、真 3D 眼平機瞄、動態後座、三種換彈變體、四發快裝與觀賞動畫
// 2. 全面升級全 9 大類真 3D 眼平機瞄對齊：移除舊版長槍 -0.055 下壓偏移，全槍種（含 1x 紅點／全息／反射鏡）皆以實際 3D 準星軸高 (ironSightY) 置中對齊準心
// 3. 支援防毒面具開鏡減速係數 (adsSpeedMult，配戴防毒面具時為 0.85)，同步套用於光學開鏡 (adsBlend) 與真 3D 機瞄 (ironBlend)
// 4. 版本全面對齊 V11.5，清除所有第三方遊戲名稱與 Emoji，完整保留 3D 拋殼、VR 雙眼、左手模式與全部既有動畫
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D, getVoxelMaterial,
  renderScene3D, projectViewmodelPointToScreen,
} from "./scene3d.js?v=12.0";
import { playReloadStage } from "./audio.js?v=12.0";
import {
  THROWABLE_IDS, getAttachment3DSpec, resolveReloadType, makeModSignature,
} from "./weapons_3d_specs.js?v=12.0";
import {
  createWeaponRig, positionBeltLink, updateLeftForearm, setFirstPersonHandTheme,
} from "./weapons_3d_builders.js?v=12.0";
import { spawnShell3D, stepShells3D } from "./shells_3d.js?v=12.0";

export { setFirstPersonHandTheme };

const _vWorld = new THREE.Vector3();

const rigCache = new Map();
const MAX_RIG_CACHE = 8;
let activeCacheKey = "";
let activeRig = null;

let adsBlend = 0;
let ironBlend = 0;
let quadBlend = 0;
let sprintBlend = 0;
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

function getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const uidKey = rawWeaponId || modelId;
  const rt = resolveReloadType(modelId, uidKey, reloadType);
  const key = `v115_${modelId}__${uidKey}__${rt}__${makeModSignature(equippedMods)}`;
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

// ── V12 第一人稱載具砲手／座艙 3D 武器視角模型（參考裝甲砲塔右下角實物砲管＋防盾構圖）──
const vehicleVmCache = new Map();
let activeVehicleVmRig = null;

function createVehicleGunnerVmRig(kind) {
  const root = new THREE.Group();
  const barrelPivot = new THREE.Group();
  root.add(barrelPivot);

  const matteOlive = getVoxelMaterial(0x4b5340, { roughness: 0.80, metalness: 0.22 });
  const darkSteel = getVoxelMaterial(0x282e36, { roughness: 0.56, metalness: 0.52 });
  const gunMetal = getVoxelMaterial(0x3a414b, { roughness: 0.45, metalness: 0.68 });
  const boxAmmo = getVoxelMaterial(0x3d5227, { roughness: 0.82, metalness: 0.12 });
  const flashMat = getVoxelMaterial(0xfef08a, { emissive: 0xf97316, emissiveIntensity: 3.0, transparent: true, opacity: 0.94 });

  const mkBox = (p, w, h, d, mat, pos, rot = null) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    p.add(m);
    return m;
  };
  const mkCyl = (p, r, len, mat, pos, rot = null, segs = 10) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, segs), mat);
    m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    p.add(m);
    return m;
  };

  let muzzleZ = -1.25;
  let flashPos = [0, 0.02, -1.32];

  if (kind === "armored_driver") {
    // 裝甲載具 1 號純駕駛座（坦克／步戰車／裝甲車）：裝甲駕駛觀察窗＋戰術操縱軛＋儀表板，嚴禁出現主砲管或武裝準心
    const armorMat = getVoxelMaterial(0x283029, { roughness: 0.86, metalness: 0.24 });
    const dashMat = getVoxelMaterial(0x181e24, { roughness: 0.84, metalness: 0.22 });
    const gaugeMat = getVoxelMaterial(0x0f172a, { emissive: 0x22c55e, emissiveIntensity: 0.45 });
    const warnMat = getVoxelMaterial(0x0f172a, { emissive: 0x38bdf8, emissiveIntensity: 0.40 });

    // 上下裝甲觀測艙框與左右斜柱（清晰開闊前視窗）
    mkBox(root, 1.38, 0.14, 0.34, armorMat, [0, 0.42, -0.50], [0.06, 0, 0]);
    mkBox(root, 1.38, 0.22, 0.38, dashMat, [0, -0.38, -0.52], [0.12, 0, 0]);
    mkBox(root, 0.11, 0.84, 0.12, armorMat, [-0.62, 0.02, -0.50], [0, 0, -0.10]);
    mkBox(root, 0.11, 0.84, 0.12, armorMat, [ 0.62, 0.02, -0.50], [0, 0,  0.10]);
    // 數位駕駛儀表螢幕
    mkBox(root, 0.26, 0.09, 0.04, gaugeMat, [-0.26, -0.27, -0.49], [-0.24, 0.12, 0]);
    mkBox(root, 0.22, 0.09, 0.04, warnMat,  [ 0.26, -0.27, -0.49], [-0.24, -0.12, 0]);

    // 履帶／八輪雙手戰術駕駛操縱軛（隨 A/D 轉向旋轉）
    const steerGroup = new THREE.Group();
    steerGroup.position.set(0, -0.26, -0.42);
    steerGroup.rotation.set(0.28, 0, 0);
    root.add(steerGroup);
    mkBox(steerGroup, 0.34, 0.036, 0.032, darkSteel, [0, 0, 0]);
    mkCyl(steerGroup, 0.022, 0.14, gunMetal, [-0.16, 0.04, 0.01], [0, 0, 0.14], 8);
    mkCyl(steerGroup, 0.022, 0.14, gunMetal, [ 0.16, 0.04, 0.01], [0, 0, -0.14], 8);
    mkCyl(steerGroup, 0.048, 0.04, darkSteel, [0, -0.01, -0.02], [Math.PI * 0.5, 0, 0], 8);

    const flashMesh = new THREE.Group();
    flashMesh.visible = false;
    barrelPivot.add(flashMesh);
    const muzzleAnchor = new THREE.Object3D();
    barrelPivot.add(muzzleAnchor);
    return {
      root, barrelPivot, barrelBaseZ: 0, flashMesh, muzzleAnchor,
      steerGroup, isUnarmedCockpit: true,
    };
  }

  if (kind === "car" || kind === "taxi" || kind === "unarmed_driver") {
    // 民用汽車／小黃計程車／悍馬與皮卡 1 號駕駛座：乾淨前擋＋儀表板＋可轉動方向盤，嚴禁任何假砲管與綠彈箱
    const dashMat = getVoxelMaterial(0x1b2028, { roughness: 0.88, metalness: 0.14 });
    const wheelMat = getVoxelMaterial(0x11151c, { roughness: 0.78, metalness: 0.22 });
    const pillarMat = getVoxelMaterial(0x272d36, { roughness: 0.84, metalness: 0.18 });
    const gaugeMat = getVoxelMaterial(0x0f172a, { emissive: 0x38bdf8, emissiveIntensity: 0.42 });

    // 儀表台＋雙側 A 柱
    mkBox(root, 1.24, 0.18, 0.36, dashMat, [0, -0.38, -0.56], [0.10, 0, 0]);
    mkBox(root, 0.32, 0.10, 0.05, gaugeMat, [-0.14, -0.28, -0.52], [-0.20, 0, 0]);
    mkBox(root, 0.055, 0.82, 0.07, pillarMat, [-0.56, 0.02, -0.52], [0, 0, -0.24]);
    mkBox(root, 0.055, 0.82, 0.07, pillarMat, [ 0.56, 0.02, -0.52], [0, 0,  0.24]);

    // 可隨轉向微轉之方向盤（置於左側駕駛位，不遮擋中央視野）
    const steerGroup = new THREE.Group();
    steerGroup.position.set(-0.14, -0.24, -0.44);
    steerGroup.rotation.set(0.32, 0, 0);
    root.add(steerGroup);
    const rimR = 0.145;
    for (let s = 0; s < 12; s++) {
      const a = (s / 12) * Math.PI * 2;
      mkBox(steerGroup, 0.024, 0.078, 0.024, wheelMat, [Math.cos(a) * rimR, Math.sin(a) * rimR, 0], [0, 0, a]);
    }
    mkBox(steerGroup, 0.27, 0.026, 0.022, darkSteel, [0, -0.01, 0]);
    mkBox(steerGroup, 0.028, 0.13, 0.022, darkSteel, [0, -0.075, 0]);
    mkCyl(steerGroup, 0.044, 0.032, wheelMat, [0, 0, 0], [Math.PI * 0.5, 0, 0], 10);

    const flashMesh = new THREE.Group();
    flashMesh.visible = false;
    barrelPivot.add(flashMesh);
    const muzzleAnchor = new THREE.Object3D();
    barrelPivot.add(muzzleAnchor);
    return {
      root, barrelPivot, barrelBaseZ: 0, flashMesh, muzzleAnchor,
      steerGroup, isUnarmedCockpit: true,
    };
  }

  if (kind === "motorcycle") {
    // 機車 1 號駕駛位：乾淨龍頭把手、左右握把、儀表與前叉，嚴禁任何假砲管與綠彈箱
    const barMat = getVoxelMaterial(0x1f242c, { roughness: 0.56, metalness: 0.48 });
    const gripMat = getVoxelMaterial(0x111418, { roughness: 0.90, metalness: 0.08 });
    const dialMat = getVoxelMaterial(0x0f172a, { emissive: 0x22c55e, emissiveIntensity: 0.48 });

    const steerGroup = new THREE.Group();
    steerGroup.position.set(0, -0.26, -0.46);
    root.add(steerGroup);
    mkCyl(steerGroup, 0.016, 0.64, barMat, [0, 0, 0], [0, 0, Math.PI * 0.5], 8);
    mkCyl(steerGroup, 0.022, 0.14, gripMat, [-0.26, 0, 0.01], [0, 0, Math.PI * 0.5], 8);
    mkCyl(steerGroup, 0.022, 0.14, gripMat, [ 0.26, 0, 0.01], [0, 0, Math.PI * 0.5], 8);
    mkBox(steerGroup, 0.14, 0.085, 0.06, barMat, [0, 0.04, -0.05], [-0.36, 0, 0]);
    mkBox(steerGroup, 0.10, 0.055, 0.02, dialMat, [0, 0.045, -0.02], [-0.36, 0, 0]);
    mkCyl(steerGroup, 0.018, 0.24, darkSteel, [-0.09, -0.10, -0.04], [0.22, 0, 0], 8);
    mkCyl(steerGroup, 0.018, 0.24, darkSteel, [ 0.09, -0.10, -0.04], [0.22, 0, 0], 8);

    const flashMesh = new THREE.Group();
    flashMesh.visible = false;
    barrelPivot.add(flashMesh);
    const muzzleAnchor = new THREE.Object3D();
    barrelPivot.add(muzzleAnchor);
    return {
      root, barrelPivot, barrelBaseZ: 0, flashMesh, muzzleAnchor,
      steerGroup, isUnarmedCockpit: true, isMotoCockpit: true,
    };
  }

  if (kind === "heli_pilot") {
    // 直升機 1 號駕駛座：飛行儀表台＋雙側前擋支柱＋飛行操縱桿，僅負責飛行與翼掛火箭，嚴禁顯示機鼻機砲管！
    mkBox(root, 1.04, 0.15, 0.28, darkSteel, [0, -0.36, -0.50], [0.20, 0, 0]);
    mkBox(root, 0.24, 0.09, 0.04, getVoxelMaterial(0x0f172a, { emissive: 0x0ea5e9, emissiveIntensity: 0.48 }), [-0.24, -0.29, -0.48], [-0.30, 0.12, 0]);
    mkBox(root, 0.24, 0.09, 0.04, getVoxelMaterial(0x0f172a, { emissive: 0x22c55e, emissiveIntensity: 0.48 }), [ 0.24, -0.29, -0.48], [-0.30, -0.12, 0]);
    mkBox(root, 0.048, 0.80, 0.06, matteOlive, [-0.50, 0.02, -0.48], [0, 0, -0.22]);
    mkBox(root, 0.048, 0.80, 0.06, matteOlive, [ 0.50, 0.02, -0.48], [0, 0,  0.22]);
    mkBox(root, 1.06, 0.055, 0.08, matteOlive, [0, 0.40, -0.48]);
    // 中央飛行操縱桿（Cyclic）
    const steerGroup = new THREE.Group();
    steerGroup.position.set(0, -0.32, -0.38);
    root.add(steerGroup);
    mkCyl(steerGroup, 0.018, 0.18, darkSteel, [0, 0.06, 0], [0.16, 0, 0], 8);
    mkBox(steerGroup, 0.042, 0.065, 0.042, gunMetal, [0, 0.15, 0.02]);

    const flashMesh = new THREE.Group();
    flashMesh.visible = false;
    barrelPivot.add(flashMesh);
    const muzzleAnchor = new THREE.Object3D();
    barrelPivot.add(muzzleAnchor);
    return {
      root, barrelPivot, barrelBaseZ: 0, flashMesh, muzzleAnchor,
      steerGroup, isUnarmedCockpit: true,
    };
  }

  if (kind === "tank" || kind === "ifv" || kind === "apc" || kind === "ugv") {
    const isHeavy = kind === "tank";
    const rTube = isHeavy ? 0.072 : 0.044;
    const lenTube = isHeavy ? 1.38 : 1.18;
    // 右下角裝甲砲盾底座與復進機護套
    mkBox(root, 0.34, 0.24, 0.28, matteOlive, [0.34, -0.30, -0.42], [0.08, -0.18, 0.05]);
    mkBox(root, 0.22, 0.16, 0.18, darkSteel, [0.22, -0.26, -0.52], [0.04, -0.14, 0]);
    // 主砲管（朝畫面中央前方延伸，開火後座後縮）
    barrelPivot.position.set(0.28, -0.24, -0.54);
    barrelPivot.rotation.set(0.05, 0.16, 0);
    mkCyl(barrelPivot, rTube, lenTube, gunMetal, [0, 0, -lenTube * 0.5], [Math.PI * 0.5, 0, 0], 12);
    mkCyl(barrelPivot, rTube * 1.48, 0.28, matteOlive, [0, 0, -lenTube * 0.42], [Math.PI * 0.5, 0, 0], 10);
    mkCyl(barrelPivot, rTube * 1.24, 0.10, darkSteel, [0, 0, -lenTube], [Math.PI * 0.5, 0, 0], 10);
    // 同軸並列副機槍管
    mkCyl(barrelPivot, 0.016, 0.72, darkSteel, [-rTube * 1.7, -0.02, -0.40], [Math.PI * 0.5, 0, 0], 8);
    muzzleZ = -lenTube - 0.08;
    flashPos = [0, 0, muzzleZ];
  } else if (kind === "heli" || kind === "heli_gunner") {
    // 直升機 2 號副駕駛／30mm 機鼻砲手專屬座艙：TADS 光電瞄準台＋雙手砲手握把＋下緣 30mm 鏈砲
    mkBox(root, 0.90, 0.13, 0.24, darkSteel, [0, -0.35, -0.48], [0.22, 0, 0]);
    mkBox(root, 0.26, 0.10, 0.04, getVoxelMaterial(0x0f172a, { emissive: 0x38bdf8, emissiveIntensity: 0.52 }), [-0.22, -0.28, -0.46], [-0.26, 0.14, 0]);
    mkBox(root, 0.18, 0.10, 0.04, getVoxelMaterial(0x0f172a, { emissive: 0xf59e0b, emissiveIntensity: 0.46 }), [ 0.22, -0.28, -0.46], [-0.26, -0.14, 0]);
    // 砲手左右雙握把
    mkCyl(root, 0.018, 0.15, gunMetal, [-0.18, -0.25, -0.38], [0.18, 0, 0.10], 8);
    mkCyl(root, 0.018, 0.15, gunMetal, [ 0.18, -0.25, -0.38], [0.18, 0, -0.10], 8);
    // 右下方 30mm 機鼻鏈砲管
    barrelPivot.position.set(0.24, -0.28, -0.52);
    barrelPivot.rotation.set(0.06, 0.14, 0);
    mkCyl(barrelPivot, 0.028, 0.88, gunMetal, [0, 0, -0.46], [Math.PI * 0.5, 0, 0], 8);
    muzzleZ = -0.94;
    flashPos = [0, 0, muzzleZ];
  } else {
    // 暴露車頂／貨斗重機槍座（pintle_mg／humvee 2號／pickup 2號／tank·ifv·apc 5號）：機匣＋綠彈箱＋重槍管＋裝甲防盾
    mkBox(root, 0.18, 0.34, 0.04, matteOlive, [0.42, -0.18, -0.46], [0, -0.42, 0]);
    mkBox(root, 0.16, 0.26, 0.04, matteOlive, [-0.42, -0.22, -0.48], [0, 0.42, 0]);
    barrelPivot.position.set(0.25, -0.22, -0.50);
    barrelPivot.rotation.set(0.04, 0.16, 0);
    mkBox(barrelPivot, 0.095, 0.11, 0.34, darkSteel, [0, 0, -0.12]);
    mkBox(barrelPivot, 0.11, 0.13, 0.14, boxAmmo, [-0.10, -0.03, -0.10]);
    mkCyl(barrelPivot, 0.024, 0.86, gunMetal, [0, 0.015, -0.64], [Math.PI * 0.5, 0, 0], 8);
    mkCyl(barrelPivot, 0.038, 0.26, darkSteel, [0, 0.015, -0.36], [Math.PI * 0.5, 0, 0], 8);
    muzzleZ = -1.08;
    flashPos = [0, 0.015, muzzleZ];
  }

  const flashMesh = new THREE.Group();
  flashMesh.position.set(flashPos[0], flashPos[1], flashPos[2]);
  mkBox(flashMesh, 0.24, 0.055, 0.055, flashMat, [0, 0, 0]);
  mkBox(flashMesh, 0.055, 0.24, 0.055, flashMat, [0, 0, 0]);
  mkBox(flashMesh, 0.11, 0.11, 0.14, flashMat, [0, 0, -0.04]);
  flashMesh.visible = false;
  barrelPivot.add(flashMesh);

  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(flashPos[0], flashPos[1], flashPos[2]);
  barrelPivot.add(muzzleAnchor);

  return {
    root,
    barrelPivot,
    barrelBaseZ: barrelPivot.position.z,
    flashMesh,
    muzzleAnchor,
  };
}

function getOrCreateVehicleGunnerVmRig(kind) {
  const key = kind || "humvee";
  if (vehicleVmCache.has(key)) return vehicleVmCache.get(key);
  const rig = createVehicleGunnerVmRig(key);
  vehicleVmCache.set(key, rig);
  return rig;
}

export function updateAndRenderWeapon3D({
  cw, ch, dt = 0.016, now, modelId, rawWeaponId = "", reloadType = "",
  reloadVariant = 1, quadLoadActive = false,
  inspectUntil = 0, inspectStartAt = 0, inspectProg = 0, isInspecting = false,
  equippedMods = null, zoom = 1,
  ironSight = false, vrMode = false,
  adsSpeedMult = 1.0,
  reloadingUntil = 0, reloadMs = 1500, reloadStartAt = 0,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480,
  equipUntil = 0, equipMs = 600,
  actionHide = 0, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, recoil = 0,
  flashActive = false, flashStyle = "tactical", pumpSlide = 0,
  glCylinderAngle = 0, beltFeedPhase = 0,
  pendingShells3D = null,
  isSprinting = false,
  crouchBlend = 0, jumpOffsetM = 0, jumpVelMps = 0, jumpLandDip = 0,
  pcVehicleKind = "", pcVehicleWeaponId = "", pcVehicleRecoil = 0, pcVehicleFlashActive = false,
  pcVehicleSteerAngle = 0, passengerGunLowered = false,
}) {
  void inspectUntil;
  void inspectStartAt;
  void pcVehicleWeaponId;
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) {
    return { rendered: false, muzzleScreen: null, ejectScreen: null };
  }

  const { vmRoot } = getScene3D();
  const safeDt = Math.min(0.08, Math.max(0.001, Number.isFinite(dt) ? dt : 0.016));

  // V12：PC 第一人稱載具砲手／無武裝駕駛座視角
  if (pcVehicleKind) {
    if (activeRig) activeRig.root.visible = false;
    if (hidden) {
      if (activeVehicleVmRig) activeVehicleVmRig.root.visible = false;
      stepShells3D(safeDt);
      renderScene3D(cw, ch);
      return { rendered: true, muzzleScreen: null, ejectScreen: null };
    }
    const vRig = getOrCreateVehicleGunnerVmRig(pcVehicleKind);
    if (activeVehicleVmRig && activeVehicleVmRig !== vRig) {
      activeVehicleVmRig.root.visible = false;
    }
    if (vRig.root.parent !== vmRoot) vmRoot.add(vRig.root);
    activeVehicleVmRig = vRig;
    vRig.root.visible = true;

    const vib = Math.sin(now * 0.018) * 0.002;
    if (vRig.isUnarmedCockpit) {
      vRig.root.position.set(0, vib, 0);
      if (vRig.steerGroup) {
        const steer = clamp01(Math.abs(pcVehicleSteerAngle)) * Math.sign(pcVehicleSteerAngle || 0);
        if (vRig.isMotoCockpit) {
          vRig.steerGroup.rotation.y = -steer * 0.28;
        } else {
          vRig.steerGroup.rotation.z = -steer * 0.55;
        }
      }
      vRig.flashMesh.visible = false;
      vRig.root.updateMatrixWorld(true);
      stepShells3D(safeDt);
      renderScene3D(cw, ch);
      return { rendered: true, muzzleScreen: null, ejectScreen: null };
    }

    const vRec = clamp01(pcVehicleRecoil);
    vRig.barrelPivot.position.z = vRig.barrelBaseZ + vRec * 0.14;
    vRig.root.position.set(0, vib - vRec * 0.012, 0);
    vRig.flashMesh.visible = Boolean(pcVehicleFlashActive);
    if (vRig.flashMesh.visible) {
      const fSc = (pcVehicleKind === "tank" ? 1.45 : 1.05);
      vRig.flashMesh.scale.set(fSc, fSc, fSc);
      vRig.flashMesh.rotation.z = (now * 0.07) % Math.PI;
    }
    vRig.root.updateMatrixWorld(true);
    stepShells3D(safeDt);
    renderScene3D(cw, ch);
    vRig.muzzleAnchor.getWorldPosition(_vWorld);
    const muzzleScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);
    return { rendered: true, muzzleScreen, ejectScreen: null };
  }
  if (activeVehicleVmRig) activeVehicleVmRig.root.visible = false;

  const safeAdsSpeed = Math.max(0.4, Math.min(1.5, Number.isFinite(adsSpeedMult) ? adsSpeedMult : 1.0));
  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  const isEquipping = equipUntil > now && equipMs > 0;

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
    && !THROWABLE_IDS.has(modelId) && !riotActive && !passengerGunLowered;
  const isIronMode = Boolean(ironSight || (zoom > 1.01 && zoom < 1.5));
  const wantAds = canSight && zoom >= 1.5 && !isIronMode;
  const wantIron = canSight && isIronMode;

  // V11.5：配戴防毒面具時 (adsSpeedMult = 0.85) 同步減緩舉鏡與機瞄進入速度 15%
  const adsRate = wantAds ? (11.5 * safeAdsSpeed) : 13.5;
  adsBlend += ((wantAds ? 1 : 0) - adsBlend) * Math.min(1, safeDt * adsRate);
  if (adsBlend < 0.004) adsBlend = 0;
  if (adsBlend > 0.996) adsBlend = 1;
  const adsEase = adsBlend * adsBlend * (3 - 2 * adsBlend);

  const ironRate = wantIron ? (13.0 * safeAdsSpeed) : 14.5;
  ironBlend += ((wantIron ? 1 : 0) - ironBlend) * Math.min(1, safeDt * ironRate);
  if (ironBlend < 0.004) ironBlend = 0;
  if (ironBlend > 0.996) ironBlend = 1;
  const ironEase = ironBlend * ironBlend * (3 - 2 * ironBlend);

  // V12：雙平台持槍奔跑姿勢平滑混合（PC Shift 衝刺＋手機跑步偵測同步啟用，開火或開鏡立即切回射擊姿態）
  const wantSprint = Boolean(
    isSprinting && !hidden && !isReloading && !isEquipping
    && !wantAds && !wantIron && !riotActive && !passengerGunLowered
    && actionHide < 0.2 && rec < 0.14 && !THROWABLE_IDS.has(modelId)
  );
  sprintBlend += ((wantSprint ? 1 : 0) - sprintBlend) * Math.min(1, safeDt * (wantSprint ? 10.0 : 14.0));
  if (sprintBlend < 0.004) sprintBlend = 0;
  if (sprintBlend > 0.996) sprintBlend = 1;
  const sprintEase = sprintBlend * sprintBlend * (3 - 2 * sprintBlend);

  const scopeEl = document.getElementById("scope-overlay");
  if (scopeEl) {
    if (zoom >= 1.5 && !isIronMode && !hidden && !passengerGunLowered) {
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

  // V11.5 全 9 大類真 3D 眼平機瞄：無論手槍、衝鋒槍、霰彈、步槍、機槍、射手／狙擊皆以實際 3D 準星軸高對齊畫面中央
  const isPistolIron = modelId === "pistol";
  const ironTargetY = -(rig.ironSightY || (isPistolIron ? 0.056 : 0.078)) * vrScale;
  const ironTargetZ = isPistolIron
    ? (vrMode ? -0.42 : (isLandscape ? -0.34 : -0.38))
    : (vrMode ? -0.48 : (isLandscape ? -0.39 : -0.43));

  const combinedEase = Math.max(adsEase, ironEase);
  const baseX = lerp(hipX, 0.0, combinedEase);
  const baseY = adsEase >= ironEase
    ? lerp(hipY, -(rig.ironSightY || 0.092) * vrScale, adsEase)
    : lerp(hipY, ironTargetY, ironEase);
  const baseZ = adsEase >= ironEase
    ? lerp(hipZ, -0.34, adsEase)
    : lerp(hipZ, ironTargetZ, ironEase);

  const cr = clamp01(crouchBlend);
  // 關鍵修復：開鏡／機瞄（ADS）狀態嚴格歸零蹲姿 Viewmodel 位移與歪斜（蹲下僅降低世界相機高度，槍身絕對不跑位）
  const adsStanceMask = (wantAds || wantIron)
    ? Math.max(0, 1 - combinedEase * 2.2)
    : Math.max(0, 1 - combinedEase * 1.6);
  const crHip = cr * adsStanceMask;
  const airNorm = clamp01(Number(jumpOffsetM || 0) / 0.95);
  const velNorm = Math.max(-1, Math.min(1, Number(jumpVelMps || 0) / 5.6));
  const landDip = clamp01(jumpLandDip);

  const tSec = now * 0.0022;
  const rawSway = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
  const sw = rawSway * (1 - combinedEase * 0.60) * (1 - cr * 0.32);
  const swayX = Math.cos(tSec) * 0.006 * sw;
  const swayY = Math.sin(tSec * 2) * 0.006 * sw;

  const tremorIntensity = clamp01((rawSway - 1.18) / 0.85);
  const tFast = now * 0.001;
  const tremScale = (1 - combinedEase * 0.32) * tremorIntensity;
  const tremX = tremScale > 0 ? (Math.sin(tFast * 8.4) * 0.55 + Math.cos(tFast * 19.3) * 0.45) * 0.011 * tremScale : 0;
  const tremY = tremScale > 0 ? (Math.cos(tFast * 6.9) * 0.55 + Math.sin(tFast * 16.7) * 0.45) * 0.009 * tremScale : 0;
  const tremPitch = tremScale > 0 ? Math.sin(tFast * 12.1) * 0.022 * tremScale : 0;
  const tremYaw = tremScale > 0 ? Math.cos(tFast * 10.6) * 0.018 * tremScale : 0;
  const tremRoll = tremScale > 0 ? Math.sin(tFast * 14.3) * 0.036 * tremScale : 0;

  // 戰術橫胸奔跑姿態＋節奏步伐擺動
  const runPhase = now * 0.0115;
  const spBobX = Math.sin(runPhase) * 0.022 * sprintEase;
  const spBobY = Math.abs(Math.cos(runPhase)) * 0.018 * sprintEase;
  const spOffX = (isPistolIron ? -0.045 : -0.095) * sprintEase + spBobX;
  const spOffY = (isPistolIron ? -0.042 : -0.062) * sprintEase - spBobY;
  const spOffZ = (isPistolIron ? 0.015 : 0.032) * sprintEase;
  const spRotX = (isPistolIron ? 0.36 : 0.24) * sprintEase + Math.sin(runPhase * 2) * 0.04 * sprintEase;
  const spRotY = (isPistolIron ? 0.38 : 0.62) * sprintEase + Math.cos(runPhase) * 0.06 * sprintEase;
  const spRotZ = (isPistolIron ? -0.22 : -0.34) * sprintEase + Math.sin(runPhase) * 0.05 * sprintEase;

  // V12：腰射蹲姿微收斜托（開鏡／機瞄完全歸零不偏移）＋車速 > 40 km/h 乘員自然壓低槍口
  const lowerFactor = passengerGunLowered && !isReloading ? 1 : 0;
  const stanceOffX = -0.028 * crHip;
  const stanceOffY = -0.032 * crHip
    + (airNorm * 0.024 - velNorm * 0.028) * adsStanceMask
    - landDip * 0.065 * adsStanceMask
    - lowerFactor * 0.11;
  const stanceOffZ = 0.026 * crHip + landDip * 0.018 * adsStanceMask;
  const stanceRotX = -0.03 * crHip + (velNorm * 0.065) * adsStanceMask - landDip * 0.12 * adsStanceMask - lowerFactor * 0.38;
  const stanceRotZ = 0.15 * crHip + landDip * 0.055 * adsStanceMask;

  let equipDipY = 0;
  let equipRotX = 0;
  if (isEquipping) {
    const ep = clamp01(1 - (equipUntil - now) / equipMs);
    const ease = 1 - Math.pow(1 - ep, 3);
    equipDipY = -(1 - ease) * 0.26;
    equipRotX = -(1 - ease) * 0.55;
  }

  // 動態後座反衝：依槍種與已裝配配件即時計算後坐位移、槍口上揚與俐落微滾轉
  const rp = rig.recoilProfile || { kickZ: 0.068, pitchUp: 0.125, rollSnap: 0.042, boltTravel: 0.058 };
  const ironRecDamp = 1 - ironEase * 0.40;
  const recEase = Math.pow(rec, 0.85);
  const recZ = recEase * rp.kickZ * 0.72 * ironRecDamp;
  const recPitch = recEase * rp.pitchUp * 0.78 * ironRecDamp;
  const recRoll = recEase * rp.rollSnap * shotRollSign * ironRecDamp;

  rig.root.position.set(
    (leftHand ? -1 : 1) * (baseX + swayX + tremX + spOffX + stanceOffX),
    baseY + swayY + tremY + equipDipY + spOffY + stanceOffY - actionHide * 0.32,
    baseZ + recZ + spOffZ + stanceOffZ
  );
  rig.root.scale.set((leftHand ? -1 : 1) * vrScale, vrScale, vrScale);

  const hipRotY = vrMode ? 0.16 : (isLandscape ? 0.12 : 0.10);
  rig.gunGroup.position.set(0, 0, 0);
  rig.gunGroup.rotation.set(
    lerp(0.04, 0.0, combinedEase) + equipRotX + recPitch + tremPitch + spRotX + stanceRotX - actionHide * 0.45,
    lerp(hipRotY, 0.0, combinedEase) + tremYaw + spRotY,
    tremRoll + recRoll + spRotZ + stanceRotZ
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
