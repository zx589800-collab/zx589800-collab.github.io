// ==========================================================
// GLOBAL AR HUNT V11 - 純本機 AI 人形偵測、360° 空間掃描、鏡頭室內外判定與門框／樓梯轉換點 (vision_ai.js)
// 1. AI 統一判定室內／戶外：整合 OSM 建物多邊形 + GPS 精度 + 鏡頭天空／天花板／低光視覺特徵
// 2. 強化 360° 門框去重（55° 收斂）與樓梯轉接點偵測，並支援目前／最高（F）／最低（B?F）樓層範圍
// 3. 保留照片識別與前鏡頭人像偵測：放寬低光與多人容錯、節流降溫、切鏡安全降頻、偵測失敗與射擊完全解耦
// 4. 完整保留 COCO-SSD 人形模型、HSV 穿著特徵建檔、鏡頭遮蔽物偵測與室內 CQB 雙模式 UI
// ==========================================================
import { $, clamp, normDeg, diffDeg, distMeters, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import { playTone } from "./audio.js?v=10.0";
import { compareClothingSig } from "./ai_matcher.js?v=10.5.3";
import { state, nowMs, COVER_DETECT_KEY } from "./state.js?v=10.5.3";
import { isPointInsideAnyBuilding } from "./buildings.js?v=11.0";

const BIN_NAMES_ZH = ["黑", "灰", "白", "紅", "橘", "黃", "綠", "青", "藍", "紫", "粉", "棕"];

let deps = {
  showToast: () => {},
  syncSelf: () => {},
  hasCameraStream: () => false,
  isPveBusy: () => false,
};

let aiModel = null;
let aiLoading = false;
let aiDetectBusy = false;
let lastAiDetectMs = 0;
let lastAiResultMs = 0;

let clothSampleCanvas = null;
let clothSampleCtx = null;

let coverSampleCanvas = null;
let coverSampleCtx = null;
let lastCoverSampleMs = 0;
let coverAmbientMean = null;
let coverDarkStreak = 0;

// ── V11 輕量環境、門框與樓梯取樣畫布（24x18，低耗能） ──
let envSampleCanvas = null;
let envSampleCtx = null;
let lastEnvSampleMs = 0;
let lastCamEnvMetrics = {
  skyRatio: 0,
  topMean: 110,
  fullMean: 110,
  edgeScore: 0,
  stairScore: 0,
  bestDoorX: 0.5,
  warmRatio: 0,
  lowLight: false,
  valid: false,
};

// ── V11 360° 掃描狀態與副本動態室內外檢測狀態 ──
let spaceScan = {
  active: false,
  accumDeg: 0,
  lastHeading: null,
  startedAt: 0,
  lastSampleAt: 0,
  indoorVotes: 0,
  outdoorVotes: 0,
  doorCandidates: [],
  stairCandidates: [],
  completed: false,
};

let lastDynamicEnvCheckMs = 0;
let dynamicEnvStreakMode = "";
let dynamicEnvStreakCount = 0;

export function initVisionAi(options = {}) {
  deps = { ...deps, ...options };
  if (!Array.isArray(state.aiEntryPortals)) state.aiEntryPortals = [];
  if (!state.aiEnvSuggestion) state.aiEnvSuggestion = { mode: "unknown", confidence: 0, reason: "" };
  if (typeof state.maxFloor !== "number") state.maxFloor = 1;
  if (typeof state.minBasement !== "number") state.minBasement = 0;
  if (typeof state.aiDetectFailed !== "boolean") state.aiDetectFailed = false;
  if (!state.aiDetectStatus) state.aiDetectStatus = "off";
  if (typeof state.aiLowLight !== "boolean") state.aiLowLight = false;
}

export function resetCoverSampleState() {
  coverAmbientMean = null;
  coverDarkStreak = 0;
}

function isCameraInSwitchCooldown(now = nowMs()) {
  return Boolean(state.cameraSwitching) || now < (state.cameraSwitchCoolUntil || 0);
}

function isActivePveCombat() {
  if (state.inDungeon) return true;
  if (deps.isPveBusy?.()) return true;
  if (Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length > 0) {
    for (let i = 0; i < state.dungeonEnemies.length; i++) {
      const m = state.dungeonEnemies[i];
      if (m && m.hp > 0 && (m.isZombieHordeMob || m.isSkirmishMob)) return true;
    }
  }
  return false;
}

// ── V11 樓層格式化、上下界設定與換層空間重設 ──
export function formatFloorLabel(floor) {
  const n = Math.round(Number(floor) || 1);
  if (n < 0) return `B${Math.abs(n)}F`;
  return `${Math.max(1, n)}F`;
}

export function setSpaceFloorBounds(maxFloorInput, minBasementInput) {
  const rawMax = Math.round(Number(maxFloorInput));
  const rawMinB = Math.round(Number(minBasementInput));
  // 最高 0 或 1 皆視為 1F；最低 0 視為無地下層
  const maxFloor = Number.isFinite(rawMax) ? clamp(rawMax <= 1 ? 1 : rawMax, 1, 99) : (state.maxFloor || 1);
  const minBasement = Number.isFinite(rawMinB) ? clamp(rawMinB <= 0 ? 0 : rawMinB, 0, 10) : (state.minBasement || 0);
  state.maxFloor = maxFloor;
  state.minBasement = minBasement;
  const minAllowed = minBasement > 0 ? -minBasement : 1;
  let cur = Math.round(Number(state.floor) || 1);
  if (cur === 0) cur = 1;
  cur = clamp(cur, minAllowed, maxFloor);
  state.floor = cur;
  syncAiModeUi();
  return { maxFloor, minBasement, floor: cur };
}

export function resetFloorSpacePortals(floor = state.floor || 1) {
  const keptStairs = (Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [])
    .filter((p) => p && p.kind === "stairs")
    .slice(0, 2)
    .map((p) => ({ ...p, floor }));
  state.aiEntryPortals = keptStairs;
  spaceScan.doorCandidates = [];
  spaceScan.stairCandidates = [];
  return state.aiEntryPortals;
}

export function setSpaceFloor(nextFloor, silent = false) {
  const maxFloor = Math.max(1, Number(state.maxFloor) || 1);
  const minBasement = Math.max(0, Number(state.minBasement) || 0);
  const minAllowed = minBasement > 0 ? -minBasement : 1;
  const prevFloor = Math.round(Number(state.floor) || 1);
  let f = Math.round(Number(nextFloor) || 1);
  if (f === 0) f = prevFloor > 0 && minBasement > 0 ? -1 : 1;
  f = clamp(f, minAllowed, maxFloor);
  state.floor = f;

  // 上下樓換層時重設該層空間門框，保留既有樓梯轉接資訊
  if (prevFloor !== f && state.aiMode === "indoor") {
    resetFloorSpacePortals(f);
  }

  syncAiModeUi();
  if (!silent) deps.showToast(`🏢 目前樓層已設定為 ${formatFloorLabel(f)}`, 1400);
  deps.syncSelf?.(true);
  return f;
}

export function adjustSpaceFloor(delta = 1, silent = false) {
  const d = Math.round(Number(delta) || 0);
  const cur = Math.round(Number(state.floor) || 1);
  const minBasement = Math.max(0, Number(state.minBasement) || 0);
  if (cur === 1 && d < 0) {
    return setSpaceFloor(minBasement > 0 ? -1 : 1, silent);
  }
  if (cur === -1 && d > 0) {
    return setSpaceFloor(1, silent);
  }
  return setSpaceFloor(cur + d, silent);
}

// ── V11 輕量鏡頭特徵取樣：天空比例、低光旗標、暖色室內光源、落地門框與階梯邊緣 ──
function sampleEnvCameraMetrics(force = false) {
  const now = nowMs();
  if (isCameraInSwitchCooldown(now)) return lastCamEnvMetrics;
  const minInterval = (state.vrMode || state.aiLowLight) ? 1400 : 950;
  if (!force && now - lastEnvSampleMs < minInterval) return lastCamEnvMetrics;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth || !deps.hasCameraStream()) {
    return lastCamEnvMetrics;
  }
  lastEnvSampleMs = now;

  if (!envSampleCanvas) {
    envSampleCanvas = document.createElement("canvas");
    envSampleCanvas.width = 24;
    envSampleCanvas.height = 18;
    envSampleCtx = envSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!envSampleCtx) return lastCamEnvMetrics;

  try {
    const W = 24, H = 18;
    envSampleCtx.drawImage(video, 0, 0, W, H);
    const data = envSampleCtx.getImageData(0, 0, W, H).data;

    let topSum = 0, topCnt = 0, skyPixels = 0;
    let fullSum = 0, warmPixels = 0;
    const midColLums = new Float32Array(W); // y: 4..11
    const botColLums = new Float32Array(W); // y: 12..17
    const rowMidLums = new Float32Array(H); // 用於偵測樓梯連續水平階梯邊緣
    const colSkyPixels = new Uint8Array(W);

    for (let y = 0; y < H; y++) {
      let rowSum = 0;
      let rowCnt = 0;
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        fullSum += lum;
        if (r > b + 14 && lum > 55 && lum < 235) warmPixels += 1;

        const isBlueSky = b > r + 14 && b > 115 && lum > 95;
        const isBrightOvercastSky = lum > 205 && Math.abs(r - b) < 16 && b >= r - 6;

        if (x >= 5 && x <= W - 6) {
          rowSum += lum;
          rowCnt += 1;
        }
        if (y >= 4 && y <= 11) {
          midColLums[x] += lum / 8;
          if (isBlueSky || isBrightOvercastSky) colSkyPixels[x] += 1;
        } else if (y >= 12 && y <= 17) {
          botColLums[x] += lum / 6;
        }

        if (y < 6) {
          topSum += lum;
          topCnt += 1;
          if (isBlueSky || isBrightOvercastSky) skyPixels += 1;
        }
      }
      rowMidLums[y] = rowCnt > 0 ? rowSum / rowCnt : 0;
    }

    // 落地門框判讀：檢查垂直邊緣是否從中段延續至底段，並排除水平窗台與高亮度玻璃窗
    let maxDoorScore = 0;
    let bestDoorX = 0.5;
    for (let x = 3; x < W - 4; x++) {
      const midLeft = Math.abs(midColLums[x] - midColLums[x - 2]);
      const midRight = Math.abs(midColLums[x] - midColLums[x + 2]);
      const midCenter = Math.abs(midColLums[x] - (midColLums[x - 2] + midColLums[x + 2]) * 0.5);
      const midEdge = Math.max(midLeft, midRight) * 0.45 + midCenter * 0.55;

      const botLeft = Math.abs(botColLums[x] - botColLums[x - 2]);
      const botRight = Math.abs(botColLums[x] - botColLums[x + 2]);
      const botCenter = Math.abs(botColLums[x] - (botColLums[x - 2] + botColLums[x + 2]) * 0.5);
      const botEdge = Math.max(botLeft, botRight) * 0.45 + botCenter * 0.55;

      const sillEdge = Math.abs(midColLums[x] - botColLums[x]);

      const reachesFloor = botEdge >= 14 && botEdge >= midEdge * 0.45;
      const looksLikeWindowSill = sillEdge > 24 && botEdge < midEdge * 0.68;
      const looksLikeBrightWindow = (midColLums[x] > 188 && sillEdge > 18) || colSkyPixels[x] >= 2;

      if (reachesFloor && !looksLikeWindowSill && !looksLikeBrightWindow) {
        const doorScore = midEdge * 0.5 + botEdge * 0.5;
        if (doorScore > maxDoorScore) {
          maxDoorScore = doorScore;
          bestDoorX = (x + 0.5) / W;
        }
      }
    }

    // 簡易樓梯階梯邊緣分數：檢查下半部水平明暗交替跳變
    let stairTransitions = 0;
    let stairStrength = 0;
    let prevSign = 0;
    for (let y = 8; y < H - 1; y++) {
      const diff = rowMidLums[y + 1] - rowMidLums[y];
      if (Math.abs(diff) >= 7.5) {
        const sign = diff > 0 ? 1 : -1;
        if (prevSign !== 0 && sign !== prevSign) {
          stairTransitions += 1;
          stairStrength += Math.abs(diff);
        }
        prevSign = sign;
      }
    }
    const stairScore = stairTransitions >= 3 ? stairStrength / stairTransitions : 0;

    const total = W * H;
    const fullMean = fullSum / total;
    const lowLight = fullMean < 58;
    state.aiLowLight = lowLight;

    lastCamEnvMetrics = {
      skyRatio: topCnt > 0 ? skyPixels / topCnt : 0,
      topMean: topCnt > 0 ? topSum / topCnt : 110,
      fullMean,
      warmRatio: warmPixels / total,
      edgeScore: maxDoorScore,
      stairScore,
      bestDoorX,
      lowLight,
      valid: true,
    };
    if (coverAmbientMean == null) coverAmbientMean = Math.max(fullMean, 12);
  } catch (_) {}

  return lastCamEnvMetrics;
}

// ── V11 室內／戶外環境 AI 綜合判定（建物位置 + GPS 精度 + 鏡頭天空／室內光特徵） ──
export function detectEnvironmentSuggestion(forceCamSample = false) {
  const acc = Number(state.accuracy || 999);
  const hasGps = Boolean(state.hasGps);
  const inBuilding = Boolean(
    Number.isFinite(state.lat) && Number.isFinite(state.lng) && isPointInsideAnyBuilding(state.lat, state.lng)
  );
  const cam = sampleEnvCameraMetrics(forceCamSample);

  let indoorScore = 0;
  let outdoorScore = 0;
  const reasons = [];

  if (inBuilding) {
    indoorScore += 42;
    reasons.push("位於建物輪廓內");
  }
  if (!hasGps || acc > 26) {
    indoorScore += !hasGps ? 36 : 26;
    reasons.push(!hasGps ? "無戶外 GPS" : `GPS 誤差 ±${Math.round(acc)}m`);
  } else if (acc <= 10 && !inBuilding) {
    outdoorScore += 32;
    reasons.push(`GPS 精準 ±${Math.round(acc)}m`);
  }

  if (cam.valid) {
    if (cam.skyRatio >= 0.24) {
      outdoorScore += 44;
      reasons.push("鏡頭偵測戶外天空");
    } else if (cam.skyRatio <= 0.04) {
      indoorScore += 22;
      if (cam.warmRatio >= 0.25) {
        indoorScore += 16;
        reasons.push("室內天花板與暖色光源");
      } else if (cam.fullMean < 95) {
        indoorScore += 14;
        reasons.push(cam.lowLight ? "室內低光環境" : "室內亮度特徵");
      }
    }
  } else if ((coverAmbientMean ?? 110) < 42) {
    indoorScore += 18;
    reasons.push("環境光線偏暗");
  }

  if (spaceScan.active && (spaceScan.indoorVotes + spaceScan.outdoorVotes) >= 4) {
    if (spaceScan.indoorVotes > spaceScan.outdoorVotes) indoorScore += 18;
    else outdoorScore += 18;
  }

  const mode = indoorScore >= outdoorScore ? "indoor" : "outdoor";
  const diff = Math.abs(indoorScore - outdoorScore);
  const confidence = clamp(0.55 + diff / 110, 0.55, 0.96);
  const reason = reasons.length > 0
    ? reasons.slice(0, 2).join(" · ")
    : (mode === "indoor" ? "室內環境特徵吻合" : "室外開闊環境特徵");

  state.aiEnvSuggestion = {
    mode,
    confidence: Number(confidence.toFixed(2)),
    reason,
    inBuilding,
    skyRatio: Number((cam.skyRatio || 0).toFixed(2)),
    lowLight: Boolean(cam.lowLight),
    updatedAt: nowMs(),
  };
  return state.aiEnvSuggestion;
}

// ── V11 360° 旋轉掃描、門框 55° 去重與樓梯轉接口紀錄 ──
export function startSpaceScan360() {
  spaceScan = {
    active: true,
    accumDeg: 0,
    lastHeading: Number.isFinite(state.heading) ? state.heading : 0,
    startedAt: nowMs(),
    lastSampleAt: 0,
    indoorVotes: 0,
    outdoorVotes: 0,
    doorCandidates: [],
    stairCandidates: [],
    completed: false,
  };
  detectEnvironmentSuggestion(true);
  return getSpaceScanState();
}

export function stepSpaceScan360(now = nowMs()) {
  if (!spaceScan.active) return getSpaceScanState();
  if (isCameraInSwitchCooldown(now)) return getSpaceScanState();

  const curH = Number.isFinite(state.heading) ? state.heading : 0;
  if (spaceScan.lastHeading != null) {
    const delta = Math.abs(diffDeg(curH, spaceScan.lastHeading));
    if (delta >= 0.8 && delta <= 45) {
      spaceScan.accumDeg = clamp(spaceScan.accumDeg + delta, 0, 360);
    }
  }
  spaceScan.lastHeading = curH;

  if (now - spaceScan.lastSampleAt >= 320) {
    spaceScan.lastSampleAt = now;
    const cam = sampleEnvCameraMetrics(true);
    const sug = detectEnvironmentSuggestion(false);
    if (sug.mode === "indoor") spaceScan.indoorVotes += 1;
    else spaceScan.outdoorVotes += 1;

    // 旋轉超過 15° 後才收錄候選點，避免剛開啟時誤把眼前物件當門口
    if (spaceScan.accumDeg >= 15 && cam.valid) {
      // 門框候選去重門檻放寬為 55°（避免寬門框重複標成兩個假入口）
      if (cam.edgeScore >= 26) {
        const headingDeg = Math.round(normDeg(curH + ((cam.bestDoorX - 0.5) * 52)));
        const exists = spaceScan.doorCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 55);
        if (exists) {
          if (cam.edgeScore > exists.score) {
            exists.score = cam.edgeScore;
            exists.headingDeg = headingDeg;
            exists.x = cam.bestDoorX;
          }
        } else {
          spaceScan.doorCandidates.push({
            headingDeg,
            x: cam.bestDoorX,
            score: cam.edgeScore,
          });
        }
        spaceScan.doorCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.doorCandidates.length > 3) spaceScan.doorCandidates.length = 3;
      }

      // 樓梯轉接口候選（60° 去重）
      if (cam.stairScore >= 13 && sug.mode === "indoor") {
        const headingDeg = Math.round(normDeg(curH));
        const existsStair = spaceScan.stairCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 60);
        if (existsStair) {
          if (cam.stairScore > existsStair.score) {
            existsStair.score = cam.stairScore;
            existsStair.headingDeg = headingDeg;
          }
        } else {
          spaceScan.stairCandidates.push({ headingDeg, score: cam.stairScore });
        }
        spaceScan.stairCandidates.sort((a, b) => b.score - a.score);
        if (spaceScan.stairCandidates.length > 2) spaceScan.stairCandidates.length = 2;
      }
    }
  }

  if (spaceScan.accumDeg >= 330 && !spaceScan.completed) {
    spaceScan.completed = true;
    spaceScan.accumDeg = 360;
    commitScanPortalsToState(now);
  }
  return getSpaceScanState();
}

function dedupePortalsByHeading(list, minGapDeg = 55) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (!p) continue;
    const clash = out.find((o) => o.kind === p.kind && Math.abs(diffDeg(o.headingDeg ?? 0, p.headingDeg ?? 0)) < minGapDeg);
    if (!clash) out.push(p);
  }
  return out;
}

function commitScanPortalsToState(now = nowMs()) {
  const floor = Math.round(Number(state.floor || 1));
  const portals = [];

  if (spaceScan.doorCandidates.length > 0) {
    spaceScan.doorCandidates.slice(0, 2).forEach((c, idx) => {
      portals.push({
        id: `portal_scan_door_${floor}_${idx}`,
        kind: "door",
        label: `門框／入口 ${c.headingDeg}°`,
        headingDeg: c.headingDeg,
        floor,
        x: clamp(c.x || 0.5, 0.12, 0.88),
        y: 0.55,
        updatedAt: now,
      });
    });
  }

  if (spaceScan.stairCandidates.length > 0) {
    spaceScan.stairCandidates.slice(0, 2).forEach((c, idx) => {
      portals.push({
        id: `portal_scan_stairs_${floor}_${idx}`,
        kind: "stairs",
        label: `樓梯轉接 ${c.headingDeg}°`,
        headingDeg: c.headingDeg,
        floor,
        x: 0.5,
        y: 0.62,
        updatedAt: now,
      });
    });
  }

  if (portals.length === 0) {
    const baseH = Math.round(normDeg(state.heading || 0));
    portals.push(
      {
        id: `portal_scan_entry_l_${floor}`,
        kind: "entry",
        label: `可通行入口 ${normDeg(baseH - 90)}°`,
        headingDeg: Math.round(normDeg(baseH - 90)),
        floor,
        x: 0.18,
        y: 0.58,
        updatedAt: now,
      },
      {
        id: `portal_scan_entry_r_${floor}`,
        kind: "entry",
        label: `可通行入口 ${normDeg(baseH + 90)}°`,
        headingDeg: Math.round(normDeg(baseH + 90)),
        floor,
        x: 0.82,
        y: 0.58,
        updatedAt: now,
      }
    );
  }

  state.aiEntryPortals = dedupePortalsByHeading(portals, 55);
  return state.aiEntryPortals;
}

export function stopSpaceScan360(commitPortals = true) {
  if (commitPortals) commitScanPortalsToState(nowMs());
  spaceScan.active = false;
  return getSpaceScanState();
}

export function getSpaceScanState() {
  const pct = Math.round(clamp((spaceScan.accumDeg / 360) * 100, 0, 100));
  return {
    active: spaceScan.active,
    accumDeg: Math.round(spaceScan.accumDeg),
    pct,
    completed: spaceScan.completed,
    doorCount: spaceScan.doorCandidates.length,
    stairCount: spaceScan.stairCandidates.length,
    suggestion: state.aiEnvSuggestion || detectEnvironmentSuggestion(false),
    portals: Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [],
  };
}

// ── V11 AI 統一判定入口（取消手動室內外切換，統一由 AI 依鏡頭＋位置切換） ──
export async function applyAutoEnvMode(opts = {}) {
  const sug = detectEnvironmentSuggestion(true);
  const target = opts.forceMode || sug.mode;
  const silent = Boolean(opts.silent);

  if (target === "indoor") {
    if (opts.floor != null) setSpaceFloor(opts.floor, true);
    const ok = await setAiVisionMode("indoor", {
      allowInDungeon: true,
      lightweight: Boolean(opts.lightweight),
      silent: true,
    });
    if (ok && (!Array.isArray(state.aiEntryPortals) || state.aiEntryPortals.length === 0)) {
      commitScanPortalsToState(nowMs());
    }
    if (!silent) {
      deps.showToast(`🏠 AI 判定室內模式（${formatFloorLabel(state.floor || 1)} · ${sug.reason}）`, 2200);
    }
    return { mode: "indoor", suggestion: sug };
  }

  state.coverSystemEnabled = true;
  try { localStorage.setItem(COVER_DETECT_KEY, "1"); } catch (_) {}
  if ($("chk-cover-detect")) $("chk-cover-detect").checked = true;
  resetCoverSampleState();

  await setAiVisionMode("outdoor", {
    allowInDungeon: true,
    lightweight: Boolean(opts.lightweight || isActivePveCombat()),
    silent: true,
  });
  if (!silent) {
    deps.showToast(`🌲 AI 判定室外（掩蔽）模式（${sug.reason}）`, 2200);
  }
  return { mode: "outdoor", suggestion: sug };
}

// ── V11 副本／戰鬥中動態判斷是否進出室內（節流每 3.5 秒一次，切鏡期間安全跳過） ──
export function stepDynamicEnvCheck(now = nowMs()) {
  if (!state.inGame || !isActivePveCombat() || isCameraInSwitchCooldown(now)) return;
  if (now - lastDynamicEnvCheckMs < 3500) return;
  lastDynamicEnvCheckMs = now;

  const sug = detectEnvironmentSuggestion(true);
  if (sug.confidence < 0.68) return;

  const curIsIndoor = state.aiMode === "indoor";
  const wantIndoor = sug.mode === "indoor";
  if (curIsIndoor === wantIndoor) {
    dynamicEnvStreakMode = "";
    dynamicEnvStreakCount = 0;
    return;
  }

  if (dynamicEnvStreakMode === sug.mode) dynamicEnvStreakCount += 1;
  else {
    dynamicEnvStreakMode = sug.mode;
    dynamicEnvStreakCount = 1;
  }

  if (dynamicEnvStreakCount >= 2) {
    dynamicEnvStreakMode = "";
    dynamicEnvStreakCount = 0;
    applyAutoEnvMode({ forceMode: sug.mode, lightweight: true, silent: false });
  }
}

// ── V11 門框／入口轉換點分析（保留掃描結果並去重） ──
function updateEntryPortalsFromBoxes(boxes, now) {
  const floor = Math.round(Number(state.floor || 1));
  if (Array.isArray(state.aiEntryPortals) && state.aiEntryPortals.some((p) => p && String(p.id || "").startsWith("portal_scan_"))) {
    state.aiEntryPortals.forEach((p) => { p.floor = floor; p.updatedAt = now; });
    return state.aiEntryPortals;
  }

  const portals = [];
  (boxes || []).forEach((b, idx) => {
    const nearLeft = b.x < 0.16;
    const nearRight = (b.x + b.w) > 0.84;
    if (nearLeft || nearRight) {
      portals.push({
        id: `portal_door_${floor}_${idx}`,
        kind: "door",
        label: nearLeft ? "左側門口／通道" : "右側門口／通道",
        headingDeg: Math.round(normDeg((state.heading || 0) + (nearLeft ? -60 : 60))),
        floor,
        x: nearLeft ? 0.12 : 0.88,
        y: clamp(b.cy || 0.55, 0.2, 0.85),
        updatedAt: now,
      });
    }
  });

  if (portals.length === 0) {
    portals.push(
      {
        id: `portal_entry_l_${floor}`,
        kind: "entry",
        label: "左側可通行入口",
        headingDeg: Math.round(normDeg((state.heading || 0) - 90)),
        floor,
        x: 0.18,
        y: 0.58,
        updatedAt: now,
      },
      {
        id: `portal_entry_r_${floor}`,
        kind: "entry",
        label: "右側可通行入口",
        headingDeg: Math.round(normDeg((state.heading || 0) + 90)),
        floor,
        x: 0.82,
        y: 0.58,
        updatedAt: now,
      }
    );
  }

  state.aiEntryPortals = dedupePortalsByHeading(portals, 55);
  return state.aiEntryPortals;
}

function loadExternalScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const s = document.createElement("script");
    s.src = src; s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("腳本載入失敗"));
    document.head.appendChild(s);
  });
}

function rgbToHsv(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-5) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max <= 1e-5 ? 0 : d / max;
  return { h, s, v: max };
}

function classifyHsvBin(h, s, v) {
  if (v < 0.22) return 0;
  if (s < 0.18) return v > 0.72 ? 2 : 1;
  if (h < 15 || h >= 342) return v < 0.55 ? 11 : 3;
  if (h < 38) return v < 0.52 ? 11 : 4;
  if (h < 68) return 5;
  if (h < 155) return 6;
  if (h < 195) return 7;
  if (h < 258) return 8;
  if (h < 308) return 9;
  return 10;
}

function extractClothingSigFromVideo(video, normBox) {
  if (!video || !normBox || !video.videoWidth || !video.videoHeight) return null;
  if (!clothSampleCanvas) {
    clothSampleCanvas = document.createElement("canvas");
    clothSampleCanvas.width = 48;
    clothSampleCanvas.height = 64;
    clothSampleCtx = clothSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!clothSampleCtx) return null;

  const vw = video.videoWidth, vh = video.videoHeight;
  // 放寬框取邊界容錯（微幅向外留白 4%，降低半身／邊緣截斷偏差）
  const padX = normBox.w * 0.04;
  const padY = normBox.h * 0.04;
  const sx = clamp(Math.floor((normBox.x - padX) * vw), 0, vw - 2);
  const sy = clamp(Math.floor((normBox.y - padY) * vh), 0, vh - 2);
  const sw = clamp(Math.floor((normBox.w + padX * 2) * vw), 2, vw - sx);
  const sh = clamp(Math.floor((normBox.h + padY * 2) * vh), 2, vh - sy);

  try {
    clothSampleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, 48, 64);
    const data = clothSampleCtx.getImageData(0, 0, 48, 64).data;
    const upperBins = new Array(12).fill(0);
    const lowerBins = new Array(12).fill(0);
    let uTotal = 0, lTotal = 0;

    // 放寬取樣區域（容許半身照與略微偏移的人像）
    for (let y = 10; y < 60; y++) {
      const isUpper = y >= 10 && y <= 34;
      const isLower = y >= 36 && y <= 59;
      if (!isUpper && !isLower) continue;
      for (let x = 10; x < 38; x++) {
        const idx = (y * 48 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        const bin = classifyHsvBin(h, s, v);
        if (isUpper) { upperBins[bin] += 1; uTotal += 1; }
        else { lowerBins[bin] += 1; lTotal += 1; }
      }
    }
    if (uTotal < 12) return null;

    const uNorm = upperBins.map((c) => Number((c / uTotal).toFixed(3)));
    const lNorm = lTotal >= 12 ? lowerBins.map((c) => Number((c / lTotal).toFixed(3))) : [];
    const topU = uNorm.indexOf(Math.max(...uNorm));
    const topL = lNorm.length ? lNorm.indexOf(Math.max(...lNorm)) : -1;
    const summary = topL >= 0 ? `👕${BIN_NAMES_ZH[topU]} 👖${BIN_NAMES_ZH[topL]}` : `👕${BIN_NAMES_ZH[topU]}`;
    return { u: uNorm, l: lNorm, summary, updatedAt: nowMs() };
  } catch (_) {
    return null;
  }
}

export function syncAiModeUi() {
  const chkIndoor = $("chk-ai");
  const chkOutdoor = $("chk-outdoor-ai");
  const statusEl = $("ai-status");
  const portalEl = $("ai-portal-summary");
  const indoorPanel = $("indoor-cqb-panel");
  const selMatch = $("sel-indoor-match-mode");
  const scanRow = $("clothing-scan-row");
  const summaryEl = $("clothing-self-summary");
  const isIndoor = state.aiMode === "indoor";

  if (chkIndoor) chkIndoor.checked = isIndoor;
  if (chkOutdoor) chkOutdoor.checked = state.aiMode === "outdoor";
  indoorPanel?.classList.toggle("hidden", !isIndoor);
  if (selMatch) selMatch.value = state.indoorMatchMode || "generic";
  scanRow?.classList.toggle("hidden", !(isIndoor && state.indoorMatchMode === "clothing"));
  if (summaryEl) {
    summaryEl.textContent = state.clothingSig?.summary ? `已建檔：${state.clothingSig.summary}` : "尚未建檔";
  }

  $("floor-ctrl-wrap")?.classList.toggle("hidden", !isIndoor);
  if ($("hud-floor")) $("hud-floor").textContent = formatFloorLabel(state.floor || 1);
  if ($("scan-floor-val")) $("scan-floor-val").textContent = formatFloorLabel(state.floor || 1);
  if (!isIndoor && state.floor !== 1) state.floor = 1;

  if (portalEl) {
    const list = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [];
    const stairCnt = list.filter((p) => p && p.kind === "stairs").length;
    const doorCnt = list.filter((p) => p && p.kind === "door").length;
    portalEl.textContent = list.length > 0
      ? `門框／樓梯轉換點：門框 ${doorCnt} 處 · 樓梯 ${stairCnt} 處（總計 ${list.length}）`
      : "門框／入口轉換點：尚未掃描";
  }

  const sug = detectEnvironmentSuggestion(false);
  const sugTxt = sug.mode === "indoor" ? `建議：室內（${sug.reason}）` : `建議：室外（${sug.reason}）`;
  const detectNote = state.aiLowLight
    ? " · 低光已降頻容錯（射擊不受阻）"
    : (state.aiDetectFailed ? " · 暫無辨識框（地圖/方位圈兜底）" : "");

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = `狀態：正在下載純本機人形辨識模型… · ${sugTxt}`;
    } else if (isIndoor) {
      const portalCnt = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals.length : 0;
      statusEl.textContent = state.indoorMatchMode === "clothing"
        ? `狀態：🏠 室內穿著特徵模式（${formatFloorLabel(state.floor || 1)} · 轉換點 ${portalCnt} 處${detectNote}）`
        : `狀態：🏠 室內空間作戰模式（${formatFloorLabel(state.floor || 1)} · 轉換點 ${portalCnt} 處${detectNote}）`;
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = `狀態：🌲 室外（掩蔽）模式運行中（低頻節流 · ${sugTxt}${detectNote}）`;
    } else {
      statusEl.textContent = `狀態：AI 統一判定（${sugTxt}；室內外皆不可隔牆互射${detectNote}）`;
    }
  }
}

export async function setAiVisionMode(targetMode, opts = {}) {
  const mode = (targetMode === "indoor" || targetMode === "outdoor") ? targetMode : "off";
  const now = nowMs();
  const allowInDungeon = Boolean(opts.allowInDungeon);
  const lightweight = Boolean(opts.lightweight);
  const silent = Boolean(opts.silent);
  const sug = detectEnvironmentSuggestion(false);

  if (mode === "indoor" && state.inDungeon && !allowInDungeon) {
    syncAiModeUi();
    if (!silent) deps.showToast("🚫 副本進行中請透過 360° 掃描或 AI 統一判定", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && !allowInDungeon && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    if (!silent) deps.showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換空間模式`, 2200);
    return false;
  }

  if (mode === "off") {
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiEntryPortals = [];
    state.aiCrowdWarn = false;
    state.aiDetectFailed = false;
    state.aiDetectStatus = "off";
    state.floor = 1;
    syncAiModeUi();
    deps.syncSelf(true);
    return true;
  }

  if (mode === "indoor" && state.coverSystemEnabled) {
    state.coverSystemEnabled = false;
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    try { localStorage.setItem(COVER_DETECT_KEY, "0"); } catch (_) {}
    if ($("chk-cover-detect")) $("chk-cover-detect").checked = false;
  }

  if (lightweight || isActivePveCombat()) {
    state.aiMode = mode;
    state.aiEnabled = Boolean(aiModel);
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `🏠 室內作戰模式已啟用（${formatFloorLabel(state.floor || 1)} · 門框／樓梯轉換點就緒）`
          : "🌲 室外（掩蔽）模式已啟用（已開啟建築掩體 AI）",
        2000
      );
    }
    return true;
  }

  if (aiModel) {
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `🏠 室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}${sug.mode === "indoor" ? " · AI 判定室內吻合" : ""}）`
          : `🌲 戶外 AI 人像偵測已啟動（節流降溫模式${sug.mode === "outdoor" ? " · AI 判定室外吻合" : ""}）`,
        2200
      );
    }
    return true;
  }

  if (aiLoading) return false;
  aiLoading = true;
  syncAiModeUi();
  try {
    if (!window.tf) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    if (!window.cocoSsd) await loadExternalScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    aiLoading = false;
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) {
      deps.showToast(
        mode === "indoor"
          ? `🏠 室內空間作戰已啟動（${formatFloorLabel(state.floor || 1)}）`
          : "🌲 戶外 AI 人像偵測已啟動（節流降溫模式）",
        2200
      );
    }
    return true;
  } catch (_) {
    aiLoading = false;
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiEntryPortals = [];
    state.aiDetectFailed = true;
    state.aiDetectStatus = "no_match";
    state.floor = 1;
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) deps.showToast("⚠️ 人形 AI 模型載入失敗，射擊改由地圖／方位圈兜底", 2200);
    return false;
  }
}

export function stepPersonAiDetection(now) {
  // 副本／喪屍／遭遇戰中暫停高耗能 COCO-SSD，保留節流與降溫
  if (!state.aiEnabled || !aiModel || isActivePveCombat() || aiDetectBusy) {
    if (!state.aiEnabled) {
      state.aiBoxes = [];
      state.aiCrowdWarn = false;
      state.aiDetectFailed = false;
      state.aiDetectStatus = "off";
    }
    return;
  }

  // 切鏡防呆：VR 廣角／主鏡頭切換期間安全降頻略過，不卡死主迴圈
  if (isCameraInSwitchCooldown(now)) {
    state.aiDetectStatus = "switching";
    return;
  }

  const isIndoor = state.aiMode === "indoor";
  const wantClothingSig = isIndoor && state.indoorMatchMode === "clothing";
  // 低頻節流降溫：不每幀硬算，VR 與低光進一步拉長間隔
  let detectInterval = isIndoor ? 340 : 480;
  if (state.vrMode) detectInterval += 140;
  if (state.aiLowLight) detectInterval += 180;
  if (now - lastAiDetectMs < detectInterval) return;

  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) {
    state.aiDetectFailed = true;
    state.aiDetectStatus = "no_match";
    return;
  }

  lastAiDetectMs = now;
  aiDetectBusy = true;

  // 低光放寬偵測門檻（不硬拉解析度硬扛暗光）
  const minScore = isIndoor
    ? (state.aiLowLight ? 0.28 : 0.34)
    : (state.aiLowLight ? 0.36 : 0.42);

  aiModel.detect(video, 6, minScore)
    .then((preds) => {
      const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
      const doneNow = nowMs();
      const dtAi = lastAiResultMs > 0 ? clamp((doneNow - lastAiResultMs) / 1000, 0.16, 1.4) : 0.35;
      lastAiResultMs = doneNow;

      const prevBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
      const usedPrev = new Set();
      const nextBoxes = [];

      (preds || []).forEach((p) => {
        if (p.class !== "person") return;
        const x = p.bbox[0] / vw, y = p.bbox[1] / vh, w = p.bbox[2] / vw, h = p.bbox[3] / vh;
        const cx = x + w * 0.5, cy = y + h * 0.5;
        let bestIdx = -1, bestD = 0.26;
        for (let i = 0; i < prevBoxes.length; i++) {
          if (usedPrev.has(i)) continue;
          const d = Math.hypot(cx - prevBoxes[i].cx, cy - prevBoxes[i].cy);
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        let speed = 0;
        if (bestIdx >= 0) {
          usedPrev.add(bestIdx);
          speed = Math.hypot(cx - prevBoxes[bestIdx].cx, cy - prevBoxes[bestIdx].cy) / dtAi;
        }
        const boxObj = { x, y, w, h, cx, cy, speed, score: p.score || 0.5, seenAt: doneNow };
        if (wantClothingSig) boxObj.clothingSig = extractClothingSigFromVideo(video, boxObj);
        nextBoxes.push(boxObj);
      });

      const persistMs = isIndoor ? (state.aiLowLight ? 720 : 520) : 380;
      if (nextBoxes.length === 0 && prevBoxes.length > 0) {
        state.aiBoxes = prevBoxes.filter((b) => doneNow - (b.seenAt || 0) <= persistMs);
      } else {
        state.aiBoxes = nextBoxes;
      }

      // 拆開「偵測失敗」與「可射擊」：僅更新狀態指標，絕不鎖死開火
      state.aiDetectFailed = state.aiBoxes.length === 0;
      state.aiDetectStatus = state.aiBoxes.length > 0
        ? "ok"
        : (state.aiLowLight ? "low_light" : "no_match");

      if (isIndoor) updateEntryPortalsFromBoxes(state.aiBoxes, doneNow);
    })
    .catch(() => {
      state.aiDetectFailed = true;
      state.aiDetectStatus = state.aiLowLight ? "low_light" : "no_match";
    })
    .finally(() => { aiDetectBusy = false; });
}

export async function captureSelfClothingFeature() {
  const now = nowMs();
  if (state.inDungeon) {
    deps.showToast("🚫 副本／突圍進行中禁止修改穿著特徵", 2000);
    return;
  }
  if (now < (state.shieldLockUntil || 0)) {
    deps.showToast(`🔒 戰鬥鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止重拍穿著特徵`, 2200);
    return;
  }
  const video = $("cam-video");
  const statusEl = $("cloth-scan-status");
  if (!video || video.readyState < 2 || !video.videoWidth || isCameraInSwitchCooldown(now)) {
    if (statusEl) statusEl.textContent = "⚠️ 相機尚未就緒或正在切換鏡頭，請稍候再試";
    return;
  }

  if (!aiModel) {
    if (statusEl) statusEl.textContent = "⏳ 正在載入 AI 人形驗證模型…";
    const ok = await setAiVisionMode("indoor");
    if (!ok || !aiModel) {
      if (statusEl) statusEl.textContent = "⚠️ AI 模型載入失敗，無法進行人形驗證";
      return;
    }
  }

  if (statusEl) statusEl.textContent = "🔍 AI 人形驗證中（低光容錯模式）…";
  try {
    // 放寬照片識別人像門檻（容忍暗光、半身與輕微遮擋）
    const minScore = state.aiLowLight ? 0.24 : 0.30;
    const preds = await aiModel.detect(video, 6, minScore);
    const persons = (preds || []).filter((p) => p.class === "person");
    if (persons.length === 0) {
      if (statusEl) statusEl.textContent = "❌ 畫面未偵測到人形（可稍微退後或補光再試；不影響開火射擊）";
      playTone("empty");
      return;
    }

    const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
    // 多人同框時以「框面積＋接近畫面中心」加權，降低旁人干擾
    persons.sort((a, b) => {
      const scorePerson = (p) => {
        const area = (p.bbox[2] * p.bbox[3]) / (vw * vh);
        const cx = (p.bbox[0] + p.bbox[2] * 0.5) / vw;
        const centerBonus = Math.max(0.4, 1 - Math.abs(cx - 0.5) * 1.1);
        return area * centerBonus;
      };
      return scorePerson(b) - scorePerson(a);
    });
    const best = persons[0];
    const normBox = { x: best.bbox[0] / vw, y: best.bbox[1] / vh, w: best.bbox[2] / vw, h: best.bbox[3] / vh };

    const sig = extractClothingSigFromVideo(video, normBox);
    if (!sig) {
      if (statusEl) statusEl.textContent = "❌ 特徵擷取失敗，請微調距離再試";
      return;
    }

    const prevCanvas = $("cloth-scan-canvas");
    if (prevCanvas) {
      const pCtx = prevCanvas.getContext("2d");
      if (pCtx) {
        pCtx.clearRect(0, 0, prevCanvas.width, prevCanvas.height);
        pCtx.drawImage(video, best.bbox[0], best.bbox[1], best.bbox[2], best.bbox[3], 0, 0, prevCanvas.width, prevCanvas.height);
      }
    }

    let clashName = "";
    state.enemies.forEach((e) => {
      if (!e || !e.clothingSig || clashName) return;
      const d = distMeters(state.lat, state.lng, e.dispLat ?? e.lat, e.dispLng ?? e.lng);
      if (d <= 45 && compareClothingSig(sig, e.clothingSig) >= 0.78) {
        clashName = e.codename || "其他玩家";
      }
    });

    state.clothingSig = sig;
    if ($("cloth-scan-swatches")) {
      $("cloth-scan-swatches").innerHTML = `<span class="cloth-swatch-chip">✅ 已建檔：${escHtml(sig.summary)}</span>`;
    }
    if ($("clothing-self-summary")) $("clothing-self-summary").textContent = `已建檔：${sig.summary}`;
    if (statusEl) {
      statusEl.textContent = clashName
        ? `⚠️ 建檔成功 (${sig.summary})，但與「${clashName}」穿著高度相似（撞衫提醒）！`
        : `✅ 驗證通過！已儲存本人特徵 (${sig.summary})，純數字同步不傳照片`;
    }
    playTone("loot");
    deps.showToast(`👕 本人穿著特徵已建檔：${sig.summary}`, 2200);
    deps.syncSelf(true);
  } catch (_) {
    if (statusEl) statusEl.textContent = "⚠️ 驗證發生異常，請再試一次";
  }
}

export function sampleCoverCamera(now) {
  if (!state.coverSystemEnabled || state.aiMode === "indoor" || isCameraInSwitchCooldown(now)) {
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    return;
  }
  const interval = (isActivePveCombat() || state.vrMode) ? 620 : 420;
  if (now - lastCoverSampleMs < interval) return;
  lastCoverSampleMs = now;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !deps.hasCameraStream()) {
    state.inCover = false;
    coverDarkStreak = 0;
    return;
  }
  if (!coverSampleCanvas) {
    coverSampleCanvas = document.createElement("canvas");
    coverSampleCanvas.width = 16; coverSampleCanvas.height = 12;
    coverSampleCtx = coverSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  if (!coverSampleCtx) return;
  try {
    coverSampleCtx.drawImage(video, 0, 0, 16, 12);
    const data = coverSampleCtx.getImageData(0, 0, 16, 12).data;
    let sum = 0, sumSq = 0, rSum = 0, gSum = 0, bSum = 0;
    const n = 16 * 12;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sum += lum; sumSq += lum * lum;
      rSum += r; gSum += g; bSum += b;
    }
    const mean = sum / n;
    const stdDev = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
    const redRatio = rSum / Math.max(1, rSum + gSum + bSum);

    if (coverAmbientMean == null) coverAmbientMean = Math.max(mean, 12);

    // 室內低光環境下提高遮蔽觸發嚴格度，避免昏暗畫面被誤判為貼臉／手指遮蔽
    const fingerCover = mean < 68 && stdDev < 9.5 && redRatio > 0.46;
    const suddenDrop = coverAmbientMean >= 30 && mean < coverAmbientMean * 0.36 && stdDev < 6.0;
    const flatOccluded = mean < 6 && stdDev < 2.2 && coverAmbientMean >= 20;

    if (fingerCover || suddenDrop || flatOccluded) {
      coverDarkStreak = Math.min(6, coverDarkStreak + 1);
    } else {
      coverDarkStreak = 0;
      coverAmbientMean = coverAmbientMean * 0.90 + mean * 0.10;
    }

    const blocked = coverDarkStreak >= 2;
    const wasInCover = state.inCover;
    if (blocked) {
      state.inCover = true;
      state.peeking = false;
    } else {
      if (wasInCover) state.peekUntil = now + 2600;
      state.inCover = false;
      state.peeking = now < state.peekUntil || state.firing;
    }
  } catch (_) {}
}
