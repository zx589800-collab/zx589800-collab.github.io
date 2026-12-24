// ==========================================================
// GLOBAL AR HUNT V11 - 室內／室外 AI 人形視覺配對、近距貼框與本機 HSV 穿著比對引擎 (ai_matcher.js)
// 1. 修復「未拍照建檔卻開啟穿著特徵模式」誤把對手過濾成路人的 Bug：無建檔自動退回通用人形配對
// 2. 修復近距離（≤6m 或半身特寫）3D 腳底反投影偏移與縮框問題：近距改直接緊貼 AI 真人框，不縮框不漂移
// 3. 支援半身特寫純上衣比對（褲子出框自動忽略下半身）並放寬 12~15m 近距 GPS 誤差容錯
// ==========================================================
import { clamp, toRad } from "./utils.js?v=9.0";
import { THREE, isScene3DReady, getScene3D, projectWorldPointToScreen } from "./scene3d.js?v=10.0";

export const INDOOR_PRESENCE_MAX_M = 55;
export const INDOOR_CLOTHING_MAX_M = 40;

const AI_GRACE_MS = 650;
const INDOOR_AI_GRACE_MS = 820;
const INDOOR_CLOTHING_MIN_SIM = 0.60;
const INDOOR_CLOSEUP_CLOTHING_MIN_SIM = 0.42;
const INDOOR_WALL_CHECK_MAX_M = 55;
const ASSUMED_HUMAN_HEIGHT_M = 1.72;

const _rayVec = new THREE.Vector3();
const aiTrackMemory = new Map();

function hasValidClothingSig(sig) {
  return Boolean(sig && Array.isArray(sig.u) && sig.u.length > 0);
}

// ── 本機 HSV 穿著特徵比對（上衣 62% + 下半身 38%；半身特寫可傳 upperOnly = true 只比上衣） ──
export function compareClothingSig(sigA, sigB, upperOnly = false) {
  if (!hasValidClothingSig(sigA) || !hasValidClothingSig(sigB)) return 0;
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
  if (upperOnly) return uSim;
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
  const wantClothingMatch = Boolean(isIndoor && state.indoorMatchMode === "clothing");
  const indoorMaxRange = wantClothingMatch ? INDOOR_CLOTHING_MAX_M : INDOOR_PRESENCE_MAX_M;

  const realPlayers = playerEntries.filter((e) => !e.isTest && !e.dead);
  const aiBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
  aiBoxes.forEach((b) => { b._matchedUid = ""; b._matchSim = 0; b._isAlly = false; b._filteredBystander = false; });

  // 僅當附近同層玩家真的有人拍過穿著特徵時，才啟用嚴格路人過濾；無人建檔時自動走通用人形配對
  const anyTargetHasClothingSig = wantClothingMatch && realPlayers.some(
    (ent) => (ent.raw.floor || 1) === state.floor && ent.gpsDist <= indoorMaxRange && hasValidClothingSig(ent.raw.clothingSig)
  );

  const crowdDetected = aiBoxes.length > realPlayers.length && aiBoxes.length > 0;
  state.aiCrowdWarn = crowdDetected && !anyTargetHasClothingSig;

  const pairs = [];

  if (isIndoor) {
    realPlayers.forEach((ent, pIdx) => {
      if ((ent.raw.floor || 1) !== state.floor || ent.gpsDist > indoorMaxRange) return;
      const playerMoving = ent.raw.moveState === "walk" || ent.raw.moveState === "run";
      const prevMem = aiTrackMemory.get(ent.raw.uid);
      const hasMem = Boolean(prevMem && (now - prevMem.lastSeenAt) <= 1500);
      const memProj = (hasMem && !prevMem.direct2D && prevMem.worldPos)
        ? projectWorldFootToBox(prevMem.worldPos, viewW, ch, ent._mult)
        : null;
      const refX = memProj ? memProj.sx : (hasMem ? prevMem.sx : viewW * 0.5);
      const refY = memProj ? memProj.sy : (hasMem ? prevMem.sy : ch * 0.5);
      const targetHasSig = wantClothingMatch && hasValidClothingSig(ent.raw.clothingSig);
      const isCloseGps = ent.gpsDist <= 15;

      aiBoxes.forEach((b, bIdx) => {
        const bx = (b.x + b.w * 0.5) * viewW;
        const by = (b.y + b.h * 0.5) * ch;
        const estDist = estimateVisualDistM(b.h, fovV, zoom);
        const boxMoving = (b.speed || 0) >= 0.065;
        const isHalfBodyCloseUp = (b.y + b.h) >= 0.88 || b.h >= 0.56 || estDist <= 4.5;

        let clothSim = 0;
        if (targetHasSig && hasValidClothingSig(b.clothingSig)) {
          clothSim = compareClothingSig(b.clothingSig, ent.raw.clothingSig, isHalfBodyCloseUp);
          const minSim = isHalfBodyCloseUp ? INDOOR_CLOSEUP_CLOTHING_MIN_SIM : INDOOR_CLOTHING_MIN_SIM;
          if (clothSim < minSim) return;
        }

        // 室內 15m 內 GPS 方向誤差極大，改由畫面準心與既有追蹤記憶主導，不再受飄移 GPS 方位拉偏
        let score = hasMem
          ? Math.hypot(bx - refX, by - refY) * 0.68
          : (
            Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.34
            + ((!isCloseGps && ent.gpsVisible) ? Math.hypot(bx - ent.gpsSx, by - ent.sy) * 0.10 : 0)
          );

        if (clothSim > 0) {
          score -= clothSim * 180;
        } else {
          if (playerMoving !== boxMoving) score += crowdDetected ? 42 : 12;
          else if (playerMoving && boxMoving) score -= 20;
          score -= clamp(b.h * 52, 0, 44);
        }

        pairs.push({
          pIdx, bIdx, score, bx, by,
          bw: b.w * viewW, bh: b.h * ch,
          estDist, box: b, clothSim,
          isCloseUp: isHalfBodyCloseUp || estDist <= 6.0,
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

        const boxMoving = (b.speed || 0) >= 0.065;
        let motionPenalty = 0;
        if (playerMoving !== boxMoving) motionPenalty = crowdDetected ? 52 : 20;
        else if (playerMoving && boxMoving) motionPenalty = -16;

        const posCost = isCloseOutdoor
          ? Math.hypot(bx - viewW * 0.5, by - ch * 0.5) * 0.45
          : Math.hypot(bx - ent.gpsSx, by - ent.sy);
        const distPenalty = Math.abs(estDist - ent.gpsDist) * (isCloseOutdoor ? 1.2 : 2.4);

        pairs.push({
          pIdx, bIdx,
          score: posCost + motionPenalty + distPenalty,
          bx, by, bw: b.w * viewW, bh: b.h * ch,
          estDist, box: b, clothSim: 0,
          isCloseUp: isHalfBodyCloseUp || estDist <= 6.0,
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

    // 近距離（≤6m 或半身特寫）腳底已出畫面：直接貼合 AI 2D 真人框並微幅平滑，杜絕 3D 反投影偏移與縮框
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

  if (anyTargetHasClothingSig) {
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
