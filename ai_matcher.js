// ==========================================================
// GLOBAL AR HUNT v10.5.3 - 室內／室外 AI 人形視覺配對與本機 HSV 穿著比對引擎 (ai_matcher.js)
// 1. 室內雙模式（通用人形 vs. HSV 穿著特徵比對，<60% 自動過濾路人旁觀者）
// 2. 室外 5~45m 真人 3D 模型自動貼合、3D 射線反投影距離平滑與羅盤微調補償
// ==========================================================
import { clamp, toRad } from "./utils.js?v=9.0";
import { THREE, isScene3DReady, getScene3D, projectWorldPointToScreen } from "./scene3d.js?v=10.0";

export const INDOOR_PRESENCE_MAX_M = 55;
export const INDOOR_CLOTHING_MAX_M = 40;

const AI_GRACE_MS = 600;
const INDOOR_AI_GRACE_MS = 750;
const INDOOR_CLOTHING_MIN_SIM = 0.60;
const INDOOR_WALL_CHECK_MAX_M = 55;
const ASSUMED_HUMAN_HEIGHT_M = 1.72;

const _rayVec = new THREE.Vector3();
const aiTrackMemory = new Map();

// ── 本機 HSV 穿著特徵比對（上衣 62% + 下半身 38%，回傳 0~1 相似度） ──
export function compareClothingSig(sigA, sigB) {
  if (!sigA || !sigB || !Array.isArray(sigA.u) || !Array.isArray(sigB.u)) return 0;
  const histSim = (a, b) => {
    if (!Array.isArray(a) || !Array.isArray(b)) return 0;
    const len = Math.min(a.length, b.length);
    if (len === 0) return 0;
    let sumMin = 0;
    for (let i = 0; i < len; i++) {
      sumMin += Math.min(Math.max(0, Number(a[i]) || 0), Math.max(0, Number(b[i]) || 0));
    }
    return clamp(sumMin, 0, 1);
  };
  const uSim = histSim(sigA.u, sigB.u);
  const hasLower = Array.isArray(sigA.l) && sigA.l.length > 0 && Array.isArray(sigB.l) && sigB.l.length > 0;
  if (!hasLower) return uSim;
  const lSim = histSim(sigA.l, sigB.l);
  return clamp(uSim * 0.62 + lSim * 0.38, 0, 1);
}

function estimateVisualDistM(boxHFrac, fovVDeg, zoom) {
  const hFrac = clamp(Number(boxHFrac) || 0.2, 0.04, 0.96);
  const effFovV = isScene3DReady() && getScene3D()?.worldCamera?.fov
    ? getScene3D().worldCamera.fov
    : clamp(fovVDeg / Math.max(1, zoom), 10, 115);
  const tanHalf = Math.max(0.08, Math.tan(toRad(effFovV * 0.5)));
  return clamp(ASSUMED_HUMAN_HEIGHT_M / (2 * tanHalf * hFrac), 1.8, 55);
}

function unprojectPersonFoot3D(footPxX, footPxY, cw, ch, distM) {
  if (!isScene3DReady() || !cw || !ch) return null;
  const cam = getScene3D()?.worldCamera;
  if (!cam) return null;
  const ndcX = (footPxX / cw) * 2 - 1;
  const ndcY = -(footPxY / ch) * 2 + 1;
  _rayVec.set(ndcX, ndcY, 0.5).unproject(cam);
  if (_rayVec.lengthSq() < 1e-6) return null;
  _rayVec.normalize().multiplyScalar(clamp(distM, 1.8, 60));
  return { x: _rayVec.x, y: _rayVec.y, z: _rayVec.z };
}

function projectWorldFootToBox(worldPos, cw, ch, mult = 1) {
  if (!worldPos || !isScene3DReady()) return null;
  const top = projectWorldPointToScreen(worldPos.x, worldPos.y + ASSUMED_HUMAN_HEIGHT_M * mult, worldPos.z, cw, ch);
  const bot = projectWorldPointToScreen(worldPos.x, worldPos.y, worldPos.z, cw, ch);
  if (!top || !bot || !top.inFront || !bot.inFront) return null;
  const h = clamp(Math.abs(bot.y - top.y), 24, 280);
  const w = clamp(h * 0.50, 16, 175);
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
  const useClothingMatch = Boolean(isIndoor && state.indoorMatchMode === "clothing");
  const indoorMaxRange = useClothingMatch ? INDOOR_CLOTHING_MAX_M : INDOOR_PRESENCE_MAX_M;

  const realPlayers = playerEntries.filter((e) => !e.isTest && !e.dead);
  const aiBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
  aiBoxes.forEach((b) => { b._matchedUid = ""; b._matchSim = 0; b._isAlly = false; b._filteredBystander = false; });

  const crowdDetected = aiBoxes.length > realPlayers.length && aiBoxes.length > 0;
  state.aiCrowdWarn = crowdDetected && !useClothingMatch;

  const pairs = [];

  if (isIndoor) {
    realPlayers.forEach((ent, pIdx) => {
      if ((ent.raw.floor || 1) !== state.floor || ent.gpsDist > indoorMaxRange) return;
      const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";
      const prevMem = aiTrackMemory.get(ent.raw.uid);
      const hasMem = Boolean(prevMem && (now - prevMem.lastSeenAt) <= 1500);
      const memProj = (hasMem && prevMem.worldPos) ? projectWorldFootToBox(prevMem.worldPos, viewW, ch, ent._mult) : null;
      const refX = memProj ? memProj.sx : (hasMem ? prevMem.sx : viewW * 0.5);
      const refY = memProj ? memProj.sy : (hasMem ? prevMem.sy : ch * 0.5);

      aiBoxes.forEach((b, bIdx) => {
        const bx = (b.x + b.w * 0.5) * viewW;
        const by = (b.y + b.h * 0.5) * ch;
        const estDist = estimateVisualDistM(b.h, fovV, zoom);
        const boxMoving = (b.speed || 0) >= 0.065;

        let clothSim = 0;
        if (useClothingMatch) {
          if (!ent.raw.clothingSig || !b.clothingSig) return;
          clothSim = compareClothingSig(b.clothingSig, ent.raw.clothingSig);
          if (clothSim < INDOOR_CLOTHING_MIN_SIM) return;
        }

        let score = hasMem
          ? Math.hypot(bx - refX, by - refY) * 0.72
          : Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.30 + (ent.gpsVisible ? Math.hypot(bx - ent.gpsSx, by - ent.sy) * 0.10 : 30);

        if (useClothingMatch) {
          score -= clothSim * 180;
        } else {
          if (playerMoving !== boxMoving) score += crowdDetected ? 48 : 16;
          else if (playerMoving && boxMoving) score -= 22;
          score -= clamp(b.h * 45, 0, 36);
        }

        pairs.push({ pIdx, bIdx, score, bx, by, bw: b.w * viewW, bh: b.h * ch, estDist, box: b, clothSim });
      });
    });
  } else if (isOutdoor) {
    const maxPxDist = crowdDetected ? 88 : 140;
    const maxAzDeg = 12;

    realPlayers.forEach((ent, pIdx) => {
      if (!ent.gpsVisible || ent.gpsDist < 2.5 || ent.gpsDist > 45 * Math.sqrt(zoom)) return;
      const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";

      aiBoxes.forEach((b, bIdx) => {
        const bx = (b.x + b.w * 0.5) * viewW;
        const by = (b.y + b.h * 0.5) * ch;
        const dd = Math.hypot(bx - ent.gpsSx, by - ent.sy);
        if (dd > maxPxDist) return;

        const azErrDeg = Math.abs(((bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom));
        if (azErrDeg > maxAzDeg) return;

        const estDist = estimateVisualDistM(b.h, fovV, zoom);
        const gpsTolM = Math.max(8, (Number(ent.raw.accuracy) || 15) * 0.65 + (Number(state.accuracy) || 15) * 0.5 + 6);
        if (Math.abs(estDist - ent.gpsDist) > gpsTolM) return;

        const boxMoving = (b.speed || 0) >= 0.065;
        let motionPenalty = 0;
        if (playerMoving !== boxMoving) motionPenalty = crowdDetected ? 58 : 26;
        else if (playerMoving && boxMoving) motionPenalty = -16;

        const distPenalty = Math.abs(estDist - ent.gpsDist) * 2.4;
        pairs.push({ pIdx, bIdx, score: dd + motionPenalty + distPenalty, bx, by, bw: b.w * viewW, bh: b.h * ch, estDist, box: b, clothSim: 0 });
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
    const isNewDetection = !prevMem || !prevMem.worldPos || (boxSeenAt > 0 && boxSeenAt !== prevMem.boxSeenAt);

    let worldPos = prevMem?.worldPos || null;
    let dist = prevMem?.dist ?? (isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65));

    if (isNewDetection) {
      const isEdgeClipped = pair.box.y <= 0.04 || (pair.box.y + pair.box.h) >= 0.94;
      const rawDist = isIndoor ? pair.estDist : (ent.gpsDist * 0.35 + pair.estDist * 0.65);

      if (prevMem && (now - prevMem.lastSeenAt) <= 1500) {
        if (isEdgeClipped) {
          dist = prevMem.dist;
        } else {
          const dDiff = rawDist - prevMem.dist;
          dist = Math.abs(dDiff) >= 0.35 ? (prevMem.dist + clamp(dDiff, -1.2, 1.2) * 0.22) : prevMem.dist;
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
            x: prevMem.worldPos.x + (rawWorldPos.x - prevMem.worldPos.x) * 0.48,
            y: prevMem.worldPos.y + (rawWorldPos.y - prevMem.worldPos.y) * 0.35,
            z: prevMem.worldPos.z + (rawWorldPos.z - prevMem.worldPos.z) * 0.48,
          };
        } else {
          worldPos = rawWorldPos;
        }
      } else {
        worldPos = rawWorldPos;
      }
    }

    const proj = projectWorldFootToBox(worldPos, viewW, ch, ent._mult);
    const sx = proj ? proj.sx : pair.bx;
    const sy = proj ? proj.sy : pair.by;
    const w = proj ? proj.w : clamp(pair.bw * 0.78, 18, 175) * ent._mult;
    const h = proj ? proj.h : clamp(pair.bh * 0.92, 26, 280) * ent._mult;

    ent.visible = proj ? proj.visible : true;
    ent.aiSnapped = true;
    ent.wallBlocked = false;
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
      worldPos, boxSeenAt, lastSeenAt: now,
    });

    if (isOutdoor && isNewDetection && !crowdDetected && ent.gpsDist >= 6) {
      const errDeg = ((pair.bx - ent.gpsSx) / Math.max(1, viewW)) * (fovH / zoom);
      if (Math.abs(errDeg) >= 1.2 && Math.abs(errDeg) <= 18) {
        state.pendingCompassNudge = -errDeg * 0.04;
      }
    }
  }

  if (useClothingMatch) {
    aiBoxes.forEach((b, bIdx) => {
      if (!usedBoxes.has(bIdx)) b._filteredBystander = true;
    });
  }

  const graceMs = isIndoor ? INDOOR_AI_GRACE_MS : AI_GRACE_MS;
  realPlayers.forEach((ent, pIdx) => {
    if (usedPlayers.has(pIdx)) return;
    const mem = aiTrackMemory.get(ent.raw.uid);
    if (mem && (now - mem.lastSeenAt) <= graceMs) {
      const proj = projectWorldFootToBox(mem.worldPos, viewW, ch, ent._mult);
      ent.visible = proj ? proj.visible : true;
      ent.aiSnapped = true;
      ent.wallBlocked = false;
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
