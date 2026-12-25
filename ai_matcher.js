// ==========================================================
// GLOBAL AR HUNT V11.5 - 室內／室外 AI 人形視覺配對、近距貼框、樓道±1層鎖定與衣物配件比對引擎 (ai_matcher.js)
// 1. 支援 4 種識別模式：通用人形 (generic)／衣物特徵 (clothing)／配件色塊 (accessory)／衣物＋配件雙重 (clothing_accessory)
// 2. 新增 V11.5 樓道交火與實境同層校正視覺鎖定：同層優先配對；樓層差 ±1 且近距 ≤18m（含樓梯過渡態）允許視線人形鎖定 (crossFloorVisualLock)
// 3. 保留近距離（≤6m 或半身特寫）2D 真人框直接貼合、室外 12m 近距容錯、指南針微調與自動清理過期追蹤快取
// ==========================================================
import { clamp, toRad } from "./utils.js?v=11.5";
import { THREE, isScene3DReady, getScene3D, projectWorldPointToScreen } from "./scene3d.js?v=11.5";

export const INDOOR_PRESENCE_MAX_M = 55;
export const INDOOR_CLOTHING_MAX_M = 40;
export const CROSS_FLOOR_VISUAL_MAX_M = 18;

const AI_GRACE_MS = 650;
const INDOOR_AI_GRACE_MS = 820;
const INDOOR_CLOTHING_MIN_SIM = 0.60;
const INDOOR_CLOSEUP_CLOTHING_MIN_SIM = 0.42;
const INDOOR_ACCESSORY_MIN_SIM = 0.54;
const INDOOR_CLOSEUP_ACCESSORY_MIN_SIM = 0.44;
const INDOOR_WALL_CHECK_MAX_M = 55;
const ASSUMED_HUMAN_HEIGHT_M = 1.72;

const _rayVec = new THREE.Vector3();
const aiTrackMemory = new Map();

function hasValidClothingSig(sig) {
  return Boolean(sig && Array.isArray(sig.u) && sig.u.length > 0);
}

function hasValidAccessorySig(sig) {
  return Boolean(sig && Array.isArray(sig.acc) && sig.acc.length > 0 && sig.accZone && sig.accZone !== "none");
}

function histIntersection(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let sumMin = 0;
  for (let i = 0; i < len; i++) {
    sumMin += Math.min(Math.max(0, Number(a[i]) || 0), Math.max(0, Number(b[i]) || 0));
  }
  return clamp(sumMin, 0, 1);
}

// ── 本機 HSV 穿著特徵比對（上衣 62% + 下半身 38%；半身特寫可傳 upperOnly = true 只比上衣） ──
export function compareClothingSig(sigA, sigB, upperOnly = false) {
  if (!hasValidClothingSig(sigA) || !hasValidClothingSig(sigB)) return 0;
  const uSim = histIntersection(sigA.u, sigB.u);
  if (upperOnly) return uSim;
  const hasLower = Array.isArray(sigA.l) && sigA.l.length > 0 && Array.isArray(sigB.l) && sigB.l.length > 0;
  if (!hasLower) return uSim;
  const lSim = histIntersection(sigA.l, sigB.l);
  return clamp(uSim * 0.62 + lSim * 0.38, 0, 1);
}

// ── 本機 HSV 配件色塊比對（依目標建檔部位 arm / head / chest 比對畫面人形對應區域） ──
export function compareAccessorySig(boxSig, targetSig) {
  if (!boxSig || !hasValidAccessorySig(targetSig)) return 0;
  const zone = targetSig.accZone;
  const zoneBins = boxSig.accZones?.[zone] || (boxSig.accZone === zone ? boxSig.acc : null);
  if (!Array.isArray(zoneBins) || zoneBins.length === 0) return 0;
  return histIntersection(zoneBins, targetSig.acc);
}

function evaluateFeatureMatch(boxSig, targetSig, matchMode, isCloseUp) {
  const wantCloth = matchMode === "clothing" || matchMode === "clothing_accessory";
  const wantAcc = matchMode === "accessory" || matchMode === "clothing_accessory";
  const hasCloth = wantCloth && hasValidClothingSig(targetSig);
  const hasAcc = wantAcc && hasValidAccessorySig(targetSig);

  if (!hasCloth && !hasAcc) {
    return { active: false, passed: true, sim: 0 };
  }
  if (!boxSig) {
    return { active: true, passed: false, sim: 0 };
  }

  let clothSim = 0;
  let accSim = 0;

  if (hasCloth && hasValidClothingSig(boxSig)) {
    clothSim = compareClothingSig(boxSig, targetSig, isCloseUp);
  }
  if (hasAcc) {
    accSim = compareAccessorySig(boxSig, targetSig);
  }

  if (hasCloth && hasAcc) {
    const minCloth = isCloseUp ? 0.38 : 0.50;
    const minAcc = isCloseUp ? 0.42 : 0.50;
    const combined = clamp(clothSim * 0.52 + accSim * 0.48, 0, 1);
    const passed = (clothSim >= minCloth && accSim >= minAcc) || combined >= (isCloseUp ? 0.52 : 0.62);
    return { active: true, passed, sim: combined };
  }

  if (hasAcc) {
    const minAcc = isCloseUp ? INDOOR_CLOSEUP_ACCESSORY_MIN_SIM : INDOOR_ACCESSORY_MIN_SIM;
    return { active: true, passed: accSim >= minAcc, sim: accSim };
  }

  const minCloth = isCloseUp ? INDOOR_CLOSEUP_CLOTHING_MIN_SIM : INDOOR_CLOTHING_MIN_SIM;
  return { active: true, passed: clothSim >= minCloth, sim: clothSim };
}

function estimateVisualDistM(boxHFrac, fovVDeg, zoom) {
  const hFrac = clamp(Number(boxHFrac) || 0.2, 0.04, 0.96);
  const effFovV = isScene3DReady() && getScene3D()?.worldCamera?.fov
    ? getScene3D().worldCamera.fov
    : clamp(fovVDeg / Math.max(1, zoom), 10, 115);
  const tanHalf = Math.max(0.08, Math.tan(toRad(effFovV * 0.5)));
  return clamp(ASSUMED_HUMAN_HEIGHT_M / (2 * tanHalf * hFrac), 1.5, 55);
}

function unprojectPersonFoot3D(footPxX, footPxY, cw, ch, distM) {
  if (!isScene3DReady() || !cw || !ch) return null;
  const cam = getScene3D()?.worldCamera;
  if (!cam) return null;
  const ndcX = (footPxX / cw) * 2 - 1;
  const ndcY = -(footPxY / ch) * 2 + 1;
  _rayVec.set(ndcX, ndcY, 0.5).unproject(cam);
  if (_rayVec.lengthSq() < 1e-6) return null;
  _rayVec.normalize().multiplyScalar(clamp(distM, 1.5, 60));
  return { x: _rayVec.x, y: _rayVec.y, z: _rayVec.z };
}

function projectWorldFootToBox(worldPos, cw, ch, mult = 1) {
  if (!worldPos || !isScene3DReady()) return null;
  const top = projectWorldPointToScreen(worldPos.x, worldPos.y + ASSUMED_HUMAN_HEIGHT_M * mult, worldPos.z, cw, ch);
  const bot = projectWorldPointToScreen(worldPos.x, worldPos.y, worldPos.z, cw, ch);
  if (!top || !bot || !top.inFront || !bot.inFront) return null;
  const h = clamp(Math.abs(bot.y - top.y), 24, Math.max(320, ch * 0.88));
  const w = clamp(h * 0.50, 16, Math.max(200, cw * 0.68));
  const sx = (top.x + bot.x) * 0.5;
  const sy = (top.y + bot.y) * 0.5;
  const visible = sx >= -w && sx <= cw + w && sy >= -h && sy <= ch + h;
  return { visible, sx, sy, w, h };
}

export function applyAiVisualMatching({ state, playerEntries, viewW, ch, fovH, fovV, zoom, now }) {
  const aiActive = Boolean(state.aiEnabled && !state.inDungeon && (state.aiMode === "indoor" || state.aiMode === "outdoor"));
  if (!aiActive) {
    state.aiCrowdWarn = false;
    if (aiTrackMemory.size > 0) aiTrackMemory.clear();
    return;
  }

  const isIndoor = state.aiMode === "indoor";
  const isOutdoor = state.aiMode === "outdoor";
  const matchMode = state.indoorMatchMode || "generic";
  const wantFeatureMatch = matchMode === "clothing" || matchMode === "accessory" || matchMode === "clothing_accessory";
  const indoorMaxRange = wantFeatureMatch ? INDOOR_CLOTHING_MAX_M : INDOOR_PRESENCE_MAX_M;
  const myFloor = Math.round(Number(state.floor || 1));
  const selfOnStairwell = Boolean(state.floorTransitionDir || (state.stairwellGraceUntil || 0) > now);

  const realPlayers = playerEntries.filter((e) => !e.isTest && !e.dead);
  const activeUids = new Set();
  realPlayers.forEach((e) => {
    e.crossFloorVisualLock = false;
    if (e.raw?.uid) activeUids.add(e.raw.uid);
  });

  // 定期清理已離線或死亡玩家的過期追蹤快取
  if (aiTrackMemory.size > activeUids.size) {
    for (const uid of aiTrackMemory.keys()) {
      if (!activeUids.has(uid)) aiTrackMemory.delete(uid);
    }
  }

  const aiBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
  aiBoxes.forEach((b) => { b._matchedUid = ""; b._matchSim = 0; b._isAlly = false; b._filteredBystander = false; });

  const targetHasModeSig = (sig) => {
    if (matchMode === "clothing") return hasValidClothingSig(sig);
    if (matchMode === "accessory") return hasValidAccessorySig(sig);
    if (matchMode === "clothing_accessory") return hasValidClothingSig(sig) || hasValidAccessorySig(sig);
    return false;
  };

  // 僅當附近同層或樓道±1層候選玩家真的有人建檔對應特徵時，才啟用嚴格路人過濾
  const anyTargetHasFilterSig = Boolean(
    isIndoor && wantFeatureMatch && realPlayers.some((ent) => {
      const fDiff = Math.abs(Math.round(Number(ent.raw.floor || 1)) - myFloor);
      const inRange = fDiff === 0 ? ent.gpsDist <= indoorMaxRange : (fDiff === 1 && ent.gpsDist <= CROSS_FLOOR_VISUAL_MAX_M);
      return inRange && targetHasModeSig(ent.raw.clothingSig);
    })
  );

  const crowdDetected = aiBoxes.length > realPlayers.length && aiBoxes.length > 0;
  state.aiCrowdWarn = crowdDetected && !anyTargetHasFilterSig;

  const pairs = [];

  if (isIndoor) {
    realPlayers.forEach((ent, pIdx) => {
      const tgtFloor = Math.round(Number(ent.raw.floor || 1));
      const floorDiff = Math.abs(tgtFloor - myFloor);
      const targetOnStairwell = Boolean(ent.raw.onStairwell || ent.raw.floorTransitionDir);
      const allowCrossFloor = floorDiff === 1 && ent.gpsDist <= CROSS_FLOOR_VISUAL_MAX_M
        && (selfOnStairwell || targetOnStairwell || ent.gpsDist <= 15);

      if (floorDiff > 1) return;
      if (floorDiff === 0 && ent.gpsDist > indoorMaxRange) return;
      if (floorDiff === 1 && !allowCrossFloor) return;

      const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";
      const prevMem = aiTrackMemory.get(ent.raw.uid);
      const hasMem = Boolean(prevMem && (now - prevMem.lastSeenAt) <= 1500);
      const memProj = (hasMem && !prevMem.direct2D && prevMem.worldPos)
        ? projectWorldFootToBox(prevMem.worldPos, viewW, ch, ent._mult)
        : null;
      const refX = memProj ? memProj.sx : (hasMem ? prevMem.sx : viewW * 0.5);
      const refY = memProj ? memProj.sy : (hasMem ? prevMem.sy : ch * 0.5);
      const isCloseGps = ent.gpsDist <= 15;

      aiBoxes.forEach((b, bIdx) => {
        const bx = (b.x + b.w * 0.5) * viewW;
        const by = (b.y + b.h * 0.5) * ch;
        const estDist = estimateVisualDistM(b.h, fovV, zoom);
        const boxMoving = (b.speed || 0) >= 0.065;
        const isHalfBodyCloseUp = (b.y + b.h) >= 0.88 || b.h >= 0.56 || estDist <= 4.5;

        const feat = wantFeatureMatch
          ? evaluateFeatureMatch(b.clothingSig, ent.raw.clothingSig, matchMode, isHalfBodyCloseUp)
          : { active: false, passed: true, sim: 0 };
        if (feat.active && !feat.passed) return;

        // 跨 ±1 層視覺配對時，要求畫面距離合理（防遠處路人誤配）並保留同層優先權
        if (floorDiff === 1 && estDist > CROSS_FLOOR_VISUAL_MAX_M + 4) return;

        let score = hasMem
          ? Math.hypot(bx - refX, by - refY) * 0.68
          : (
            Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.34
            + ((!isCloseGps && ent.gpsVisible) ? Math.hypot(bx - ent.gpsSx, by - ent.sy) * 0.10 : 0)
          );

        if (floorDiff === 1) score += 28;

        if (feat.active && feat.sim > 0) {
          score -= feat.sim * 190;
        } else {
          if (playerMoving !== boxMoving) score += crowdDetected ? 42 : 12;
          else if (playerMoving && boxMoving) score -= 20;
          score -= clamp(b.h * 52, 0, 44);
        }

        pairs.push({
          pIdx, bIdx, score, bx, by,
          bw: b.w * viewW, bh: b.h * ch,
          estDist, box: b, clothSim: feat.sim,
          isCloseUp: isHalfBodyCloseUp || estDist <= 6.0,
          crossFloor: floorDiff === 1,
        });
      });
    });
  } else if (isOutdoor) {
    realPlayers.forEach((ent, pIdx) => {
      const isCloseOutdoor = ent.gpsDist <= 12;
      if (!isCloseOutdoor && (!ent.gpsVisible || ent.gpsDist > 45 * Math.sqrt(zoom))) return;
      if (isCloseOutdoor && ent.gpsDist > 16) return;

      const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";
      const maxPxDist = isCloseOutdoor ? Math.max(viewW * 0.65, 280) : (crowdDetected ? 88 : 150);
      const maxAzDeg = isCloseOutdoor ? 48 : 14;

      aiBoxes.forEach((b, bIdx) => {
        const bx = (b.x + b.w * 0.5) * viewW;
        const by = (b.y + b.h * 0.5) * ch;
        const estDist = estimateVisualDistM(b.h, fovV, zoom);
        const isHalfBodyCloseUp = (b.y + b.h) >= 0.88 || b.h >= 0.56 || estDist <= 5.0;

        if (!isCloseOutdoor) {
          const dd = Math.hypot(bx - ent.gpsSx, by - ent.sy);
          if (dd > maxPxDist) return;
          const azErrDeg = Math.abs(((bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom));
          if (azErrDeg > maxAzDeg) return;
        } else if (ent.gpsVisible) {
          const azErrDeg = Math.abs(((bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom));
          if (azErrDeg > maxAzDeg && ent.gpsDist > 7) return;
        }

        const gpsTolM = Math.max(10, (Number(ent.raw.accuracy) || 15) * 0.7 + (Number(state.accuracy) || 15) * 0.55 + 7);
        if (Math.abs(estDist - ent.gpsDist) > gpsTolM) return;

        // 室外若開啟衣物／配件識別且目標已建檔，同樣納入加權評分（人多時順便過濾路人）
        const feat = wantFeatureMatch
          ? evaluateFeatureMatch(b.clothingSig, ent.raw.clothingSig, matchMode, isHalfBodyCloseUp)
          : { active: false, passed: true, sim: 0 };
        if (crowdDetected && feat.active && !feat.passed) return;

        const boxMoving = (b.speed || 0) >= 0.065;
        let motionPenalty = 0;
        if (playerMoving !== boxMoving) motionPenalty = crowdDetected ? 52 : 20;
        else if (playerMoving && boxMoving) motionPenalty = -16;

        const posCost = isCloseOutdoor
          ? Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.45
          : Math.hypot(bx - ent.gpsSx, by - ent.sy);
        const distPenalty = Math.abs(estDist - ent.gpsDist) * (isCloseOutdoor ? 1.2 : 2.4);
        const featBonus = feat.active ? -feat.sim * 120 : 0;

        pairs.push({
          pIdx, bIdx,
          score: posCost + motionPenalty + distPenalty + featBonus,
          bx, by, bw: b.w * viewW, bh: b.h * ch,
          estDist, box: b, clothSim: feat.sim,
          isCloseUp: isHalfBodyCloseUp || estDist <= 6.0,
          crossFloor: false,
        });
      });
    });
  }

  pairs.sort((a, b) => a.score - b.score);
  const usedPlayers = new Set();
  const usedBoxes = new Set();

  for (const pair of pairs) {
    if (usedPlayers.has(pair.pIdx) || usedBoxes.has(pair.bIdx)) continue;
    usedPlayers.add(pair.pIdx);
    usedBoxes.add(pair.bIdx);

    const ent = realPlayers[pair.pIdx];
    pair.box._matchedUid = ent.raw.uid || "";
    pair.box._matchSim = pair.clothSim || 0;
    pair.box._isAlly = Boolean(ent.isAlly);

    const prevMem = aiTrackMemory.get(ent.raw.uid);
    const boxSeenAt = pair.box.seenAt || 0;
    const isNewDetection = !prevMem || (boxSeenAt > 0 && boxSeenAt !== prevMem.boxSeenAt);

    let dist = prevMem?.dist ?? (isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65));
    let worldPos = prevMem?.worldPos || null;
    let sx = pair.bx;
    let sy = pair.by;
    let w = clamp(pair.bw * 0.86, 26, viewW * 0.78);
    let h = clamp(pair.bh * 0.94, 42, ch * 0.92);
    let visible = true;

    if (pair.isCloseUp) {
      dist = clamp(pair.estDist, 1.5, 12);
      if (prevMem && prevMem.direct2D && (now - prevMem.lastSeenAt) <= 900) {
        const jumpPx = Math.hypot(sx - prevMem.sx, sy - prevMem.sy);
        if (jumpPx < viewW * 0.35) {
          sx = prevMem.sx + (sx - prevMem.sx) * 0.72;
          sy = prevMem.sy + (sy - prevMem.sy) * 0.72;
          w = prevMem.w + (w - prevMem.w) * 0.65;
          h = prevMem.h + (h - prevMem.h) * 0.65;
        }
      }
      worldPos = null;
    } else {
      if (isNewDetection || !worldPos) {
        const isEdgeClipped = pair.box.y <= 0.04 || (pair.box.y + pair.box.h) >= 0.94;
        const rawDist = isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65);

        if (prevMem && (now - prevMem.lastSeenAt) <= 1500) {
          if (isEdgeClipped) {
            dist = prevMem.dist;
          } else {
            const dDiff = rawDist - prevMem.dist;
            dist = Math.abs(dDiff) >= 0.35 ? (prevMem.dist + clamp(dDiff, -1.2, 1.2) * 0.25) : prevMem.dist;
          }
        } else {
          dist = rawDist;
        }

        const footX = pair.bx;
        const footY = clamp(pair.by + pair.bh * 0.5, ch * 0.18, ch * 0.99);
        const rawWorldPos = unprojectPersonFoot3D(footX, footY, viewW, ch, dist);

        if (rawWorldPos && prevMem?.worldPos && (now - prevMem.lastSeenAt) <= 1200) {
          const d3d = Math.hypot(rawWorldPos.x - prevMem.worldPos.x, rawWorldPos.z - prevMem.worldPos.z);
          if (d3d < 4.5) {
            worldPos = {
              x: prevMem.worldPos.x + (rawWorldPos.x - prevMem.worldPos.x) * 0.52,
              y: prevMem.worldPos.y + (rawWorldPos.y - prevMem.worldPos.y) * 0.38,
              z: prevMem.worldPos.z + (rawWorldPos.z - prevMem.worldPos.z) * 0.52,
            };
          } else {
            worldPos = rawWorldPos;
          }
        } else {
          worldPos = rawWorldPos;
        }
      }

      const proj = projectWorldFootToBox(worldPos, viewW, ch, ent._mult);
      if (proj) {
        sx = proj.sx;
        sy = proj.sy;
        w = proj.w;
        h = proj.h;
        visible = proj.visible;
      } else {
        w = clamp(pair.bw * 0.80, 18, viewW * 0.65) * ent._mult;
        h = clamp(pair.bh * 0.92, 26, ch * 0.85) * ent._mult;
      }
    }

    ent.visible = visible;
    ent.aiSnapped = true;
    ent.wallBlocked = false;
    ent.crossFloorVisualLock = Boolean(pair.crossFloor);
    ent.aiDistM = dist;
    ent.dist = dist;
    ent.clothingMatchPct = pair.clothSim > 0 ? Math.round(pair.clothSim * 100) : 0;
    ent.sx = sx;
    ent.sy = sy;
    ent.w = w;
    ent.h = h;
    ent.aiWorldPos = worldPos;

    aiTrackMemory.set(ent.raw.uid, {
      sx, sy, w, h, dist, aiDistM: dist,
      clothingMatchPct: ent.clothingMatchPct,
      crossFloorVisualLock: Boolean(pair.crossFloor),
      worldPos, direct2D: pair.isCloseUp,
      boxSeenAt, lastSeenAt: now,
    });

    if (isOutdoor && !pair.isCloseUp && isNewDetection && !crowdDetected && ent.gpsDist >= 8) {
      const errDeg = ((pair.bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom);
      if (Math.abs(errDeg) >= 1.2 && Math.abs(errDeg) <= 18) {
        state.pendingCompassNudge = -errDeg * 0.04;
      }
    }
  }

  if (anyTargetHasFilterSig) {
    aiBoxes.forEach((b, bIdx) => {
      if (!usedBoxes.has(bIdx)) b._filteredBystander = true;
    });
  }

  const graceMs = isIndoor ? INDOOR_AI_GRACE_MS : AI_GRACE_MS;
  realPlayers.forEach((ent, pIdx) => {
    if (usedPlayers.has(pIdx)) return;
    const mem = aiTrackMemory.get(ent.raw.uid);
    if (mem && (now - mem.lastSeenAt) <= graceMs) {
      const proj = (!mem.direct2D && mem.worldPos) ? projectWorldFootToBox(mem.worldPos, viewW, ch, ent._mult) : null;
      ent.visible = proj ? proj.visible : true;
      ent.aiSnapped = true;
      ent.wallBlocked = false;
      ent.crossFloorVisualLock = Boolean(mem.crossFloorVisualLock);
      ent.sx = proj ? proj.sx : mem.sx;
      ent.sy = proj ? proj.sy : mem.sy;
      ent.w = proj ? proj.w : mem.w;
      ent.h = proj ? proj.h : mem.h;
      ent.dist = mem.dist;
      ent.aiDistM = mem.aiDistM;
      ent.clothingMatchPct = mem.clothingMatchPct || 0;
      ent.aiWorldPos = mem.worldPos;
    } else {
      aiTrackMemory.delete(ent.raw.uid);
      if (isIndoor && !ent.isAlly && ent.gpsDist <= INDOOR_WALL_CHECK_MAX_M) {
        ent.wallBlocked = true;
      }
    }
  });
}
