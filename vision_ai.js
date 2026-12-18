// ==========================================================
// GLOBAL AR HUNT V11 - 純本機 AI 人形偵測、360° 空間掃描、鏡頭室內外判定與門框轉換點 (vision_ai.js)
// 1. 升級室內／戶外 AI 判定：整合 OSM 建物多邊形 + GPS 精度 + 鏡頭天空／天花板視覺特徵
// 2. 強化 360° 門框判讀：加入落地延伸與水平窗台／玻璃窗過濾，排除透明窗戶誤判且不影響小門
// 3. 修復喪屍圍城與遭遇戰卡頓：PvE 戰鬥期間自動暫停高耗能 COCO-SSD，保留每 3 秒超輕量動態室內外檢測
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

// ── V11 輕量環境與門框取樣畫布（24x18，不吃 GPU） ──
let envSampleCanvas = null;
let envSampleCtx = null;
let lastEnvSampleMs = 0;
let lastCamEnvMetrics = { skyRatio: 0, topMean: 110, fullMean: 110, edgeScore: 0, bestDoorX: 0.5, warmRatio: 0, valid: false };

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
  completed: false,
};

let lastDynamicEnvCheckMs = 0;
let dynamicEnvStreakMode = "";
let dynamicEnvStreakCount = 0;

export function initVisionAi(options = {}) {
  deps = { ...deps, ...options };
  if (!Array.isArray(state.aiEntryPortals)) state.aiEntryPortals = [];
  if (!state.aiEnvSuggestion) state.aiEnvSuggestion = { mode: "unknown", confidence: 0, reason: "" };
}

export function resetCoverSampleState() {
  coverAmbientMean = null;
  coverDarkStreak = 0;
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

// ── V11 樓層設定與微調 ──
export function setSpaceFloor(nextFloor, silent = false) {
  const f = clamp(Math.round(Number(nextFloor) || 1), -5, 99);
  state.floor = f;
  syncAiModeUi();
  if (!silent) deps.showToast(`🏢 目前樓層已設定為 ${f}F`, 1400);
  deps.syncSelf?.(true);
  return f;
}

export function adjustSpaceFloor(delta = 1, silent = false) {
  return setSpaceFloor((Number(state.floor) || 1) + Number(delta || 0), silent);
}

// ── V11 輕量鏡頭特徵取樣：天空比例、亮度、暖色室內光源與「落地門框（排除窗戶）」邊緣 ──
function sampleEnvCameraMetrics(force = false) {
  const now = nowMs();
  if (!force && now - lastEnvSampleMs < 750) return lastCamEnvMetrics;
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
    const midColLums = new Float32Array(W); // y: 4..11（門與窗皆會出現的區域）
    const botColLums = new Float32Array(W); // y: 12..17（僅落地門／小門延續，窗戶下方為實牆或桌沿）
    const colSkyPixels = new Uint8Array(W); // 偵測單欄是否有戶外天空／過曝玻璃光

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        fullSum += lum;
        if (r > b + 14 && lum > 55 && lum < 235) warmPixels += 1;

        const isBlueSky = b > r + 14 && b > 115 && lum > 95;
        const isBrightOvercastSky = lum > 205 && Math.abs(r - b) < 16 && b >= r - 6;

        if (y >= 4 && y <= 11) {
          midColLums[x] += lum / 8;
          if (isBlueSky || isBrightOvercastSky) colSkyPixels[x] += 1;
        } else if (y >= 12 && y <= 17) {
          botColLums[x] += lum / 6;
        }

        // 上半部 1/3 畫面檢查天空特徵（藍天或高亮度均勻戶外天光）
        if (y < 6) {
          topSum += lum;
          topCnt += 1;
          if (isBlueSky || isBrightOvercastSky) skyPixels += 1;
        }
      }
    }

    // 落地門框判讀：檢查垂直邊緣是否從中段延續至底段，並排除水平窗台與高亮度玻璃窗
    // 使用 x-2 / x+2 鄰域比對，讓小門／窄門也能保有足夠垂直對比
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

      const sillEdge = Math.abs(midColLums[x] - botColLums[x]); // 窗台或桌沿水平切線強度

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

    const total = W * H;
    lastCamEnvMetrics = {
      skyRatio: topCnt > 0 ? skyPixels / topCnt : 0,
      topMean: topCnt > 0 ? topSum / topCnt : 110,
      fullMean: fullSum / total,
      warmRatio: warmPixels / total,
      edgeScore: maxDoorScore,
      bestDoorX,
      valid: true,
    };
    if (coverAmbientMean == null) coverAmbientMean = Math.max(lastCamEnvMetrics.fullMean, 12);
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
        reasons.push("室內亮度特徵");
      }
    }
  } else if ((coverAmbientMean ?? 110) < 42) {
    indoorScore += 18;
    reasons.push("環境光線偏暗");
  }

  // 若掃描 360° 過程中有累積投票，納入輔助判斷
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
    updatedAt: nowMs(),
  };
  return state.aiEnvSuggestion;
}

// ── V11 360° 旋轉掃描與門框／入口方位紀錄 ──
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
    completed: false,
  };
  detectEnvironmentSuggestion(true);
  return getSpaceScanState();
}

export function stepSpaceScan360(now = nowMs()) {
  if (!spaceScan.active) return getSpaceScanState();

  const curH = Number.isFinite(state.heading) ? state.heading : 0;
  if (spaceScan.lastHeading != null) {
    const delta = Math.abs(diffDeg(curH, spaceScan.lastHeading));
    if (delta >= 0.8 && delta <= 45) {
      spaceScan.accumDeg = clamp(spaceScan.accumDeg + delta, 0, 360);
    }
  }
  spaceScan.lastHeading = curH;

  if (now - spaceScan.lastSampleAt >= 260) {
    spaceScan.lastSampleAt = now;
    const cam = sampleEnvCameraMetrics(true);
    const sug = detectEnvironmentSuggestion(false);
    if (sug.mode === "indoor") spaceScan.indoorVotes += 1;
    else spaceScan.outdoorVotes += 1;

    // 旋轉超過 15° 後才開始收錄落地門框候選點，避免 0° 剛開啟就誤把眼前螢幕／窗框當成門口
    if (spaceScan.accumDeg >= 15 && cam.valid && cam.edgeScore >= 26) {
      const headingDeg = Math.round(normDeg(curH + ((cam.bestDoorX - 0.5) * 52)));
      const exists = spaceScan.doorCandidates.find((c) => Math.abs(diffDeg(c.headingDeg, headingDeg)) < 42);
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
      if (spaceScan.doorCandidates.length > 4) spaceScan.doorCandidates.length = 4;
    }
  }

  if (spaceScan.accumDeg >= 330 && !spaceScan.completed) {
    spaceScan.completed = true;
    spaceScan.accumDeg = 360;
    commitScanPortalsToState(now);
  }
  return getSpaceScanState();
}

function commitScanPortalsToState(now = nowMs()) {
  const floor = Number(state.floor || 1);
  if (spaceScan.doorCandidates.length > 0) {
    state.aiEntryPortals = spaceScan.doorCandidates.slice(0, 2).map((c, idx) => ({
      id: `portal_scan_door_${floor}_${idx}`,
      kind: "door",
      label: `門框／入口 ${c.headingDeg}°`,
      headingDeg: c.headingDeg,
      floor,
      x: clamp(c.x || 0.5, 0.12, 0.88),
      y: 0.55,
      updatedAt: now,
    }));
  } else {
    const baseH = Math.round(normDeg(state.heading || 0));
    state.aiEntryPortals = [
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
      },
    ];
  }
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
    suggestion: state.aiEnvSuggestion || detectEnvironmentSuggestion(false),
    portals: Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals : [],
  };
}

// ── V11 設定內與副本內通用：依鏡頭＋位置自動切換「室內模式」或「室外（掩蔽）模式」 ──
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
      deps.showToast(`🏠 室內模式已啟用（${state.floor || 1}F · ${sug.reason}）`, 2200);
    }
    return { mode: "indoor", suggestion: sug };
  }

  // 室外（掩蔽）模式：開啟遮蔽物偵測，並啟用戶外模式（副本／喪屍中採輕量不開 COCO-SSD）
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
    deps.showToast(`🌲 室外（掩蔽）模式已啟用（${sug.reason}）`, 2200);
  }
  return { mode: "outdoor", suggestion: sug };
}

// ── V11 副本／戰鬥中動態判斷是否進出室內（每 3 秒一次超輕量取樣，防抖動） ──
export function stepDynamicEnvCheck(now = nowMs()) {
  if (!state.inGame || !isActivePveCombat()) return;
  if (now - lastDynamicEnvCheckMs < 3000) return;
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

  // 連續 2 次（約 6 秒）確認進出室內才切換，避免轉角或陰影誤切
  if (dynamicEnvStreakCount >= 2) {
    dynamicEnvStreakMode = "";
    dynamicEnvStreakCount = 0;
    applyAutoEnvMode({ forceMode: sug.mode, lightweight: true, silent: false });
  }
}

// ── V11 門框／入口轉換點分析（有門口標記門口；無門口則以可通行開口／通道為轉換點） ──
function updateEntryPortalsFromBoxes(boxes, now) {
  const floor = Number(state.floor || 1);
  // 若 360° 掃描已記錄真實門框方位點，保留掃描結果並同步樓層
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
        floor,
        x: 0.18,
        y: 0.58,
        updatedAt: now,
      },
      {
        id: `portal_entry_r_${floor}`,
        kind: "entry",
        label: "右側可通行入口",
        floor,
        x: 0.82,
        y: 0.58,
        updatedAt: now,
      }
    );
  }

  state.aiEntryPortals = portals;
  return portals;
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
  const sx = clamp(Math.floor(normBox.x * vw), 0, vw - 2);
  const sy = clamp(Math.floor(normBox.y * vh), 0, vh - 2);
  const sw = clamp(Math.floor(normBox.w * vw), 2, vw - sx);
  const sh = clamp(Math.floor(normBox.h * vh), 2, vh - sy);

  try {
    clothSampleCtx.drawImage(video, sx, sy, sw, sh, 0, 0, 48, 64);
    const data = clothSampleCtx.getImageData(0, 0, 48, 64).data;
    const upperBins = new Array(12).fill(0);
    const lowerBins = new Array(12).fill(0);
    let uTotal = 0, lTotal = 0;

    for (let y = 12; y < 58; y++) {
      const isUpper = y >= 12 && y <= 34;
      const isLower = y >= 36 && y <= 57;
      if (!isUpper && !isLower) continue;
      for (let x = 12; x < 36; x++) {
        const idx = (y * 48 + x) * 4;
        const { h, s, v } = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
        const bin = classifyHsvBin(h, s, v);
        if (isUpper) { upperBins[bin] += 1; uTotal += 1; }
        else { lowerBins[bin] += 1; lTotal += 1; }
      }
    }
    if (uTotal < 20) return null;

    const uNorm = upperBins.map((c) => Number((c / uTotal).toFixed(3)));
    const lNorm = lTotal >= 20 ? lowerBins.map((c) => Number((c / lTotal).toFixed(3))) : [];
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
  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor || 1}F`;
  if (!isIndoor && state.floor !== 1) state.floor = 1;

  const sug = detectEnvironmentSuggestion(false);
  const sugTxt = sug.mode === "indoor" ? `建議：室內（${sug.reason}）` : `建議：室外（${sug.reason}）`;

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = `狀態：正在下載純本機人形辨識模型（首次約 5~10 秒）· ${sugTxt}…`;
    } else if (isIndoor) {
      const portalCnt = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals.length : 0;
      statusEl.textContent = state.indoorMatchMode === "clothing"
        ? `狀態：🏠 室內穿著特徵模式（${state.floor || 1}F · 轉換點 ${portalCnt} 處 · <60% 過濾路人）`
        : `狀態：🏠 室內空間作戰模式（${state.floor || 1}F · 轉換點 ${portalCnt} 處 · 樓層 +- 已解鎖）`;
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = `狀態：🌲 室外（掩蔽）模式運行中（建築後方躲避＋${state.coverSystemEnabled ? "掩蔽偵測開" : "掩蔽偵測關"} · ${sugTxt}）`;
    } else {
      statusEl.textContent = `狀態：已關閉（${sugTxt}；室內模式開放樓層 +- 與出入口轉換點）`;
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
    if (!silent) deps.showToast("🚫 副本與突圍進行中請透過 360° 掃描或 AI 自動判定切換室內模式", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && !allowInDungeon && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    if (!silent) deps.showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換室內空間作戰模式`, 2200);
    return false;
  }

  if (mode === "off") {
    state.aiMode = "off";
    state.aiEnabled = false;
    state.aiBoxes = [];
    state.aiEntryPortals = [];
    state.aiCrowdWarn = false;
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

  // 輕量模式（供喪屍圍城／遭遇戰／副本使用）：直接啟用空間與樓層邏輯，不強載耗能 COCO-SSD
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
          ? `🏠 室內作戰模式已啟用（${state.floor || 1}F · 門框／入口轉換點就緒）`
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
          ? `🏠 室內空間作戰已啟動（${state.floor || 1}F · 門框／入口已設為上下樓轉換點${sug.mode === "indoor" ? " · AI 判定室內吻合" : ""}）`
          : `🌲 戶外 AI 真人模型貼合已啟動（5~45m 3D 貼合＋建築掩體 AI${sug.mode === "outdoor" ? " · AI 判定室外吻合" : ""}）`,
        2400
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
          ? `🏠 室內空間作戰已啟動（${state.floor || 1}F · 門框／入口已設為上下樓轉換點）`
          : "🌲 戶外 AI 真人模型貼合已啟動（5~45m 自動貼合 3D 角色）",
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
    state.floor = 1;
    syncAiModeUi();
    deps.syncSelf(true);
    if (!silent) deps.showToast("⚠️ 人形 AI 模型載入失敗，請檢查網路連線", 2200);
    return false;
  }
}

export function stepPersonAiDetection(now) {
  // 副本、喪屍圍城、遭遇戰進行中暫停高耗能 COCO-SSD 人形辨識，徹底避免 3D 戰鬥卡頓
  if (!state.aiEnabled || !aiModel || isActivePveCombat() || aiDetectBusy) {
    if (!state.aiEnabled) { state.aiBoxes = []; state.aiCrowdWarn = false; }
    return;
  }
  const isIndoor = state.aiMode === "indoor";
  const wantClothingSig = isIndoor && state.indoorMatchMode === "clothing";
  const detectInterval = isIndoor ? 200 : 280;
  if (now - lastAiDetectMs < detectInterval) return;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) return;
  lastAiDetectMs = now;
  aiDetectBusy = true;

  const minScore = isIndoor ? 0.36 : 0.44;
  aiModel.detect(video, 6, minScore)
    .then((preds) => {
      const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
      const doneNow = nowMs();
      const dtAi = lastAiResultMs > 0 ? clamp((doneNow - lastAiResultMs) / 1000, 0.12, 1.0) : 0.25;
      lastAiResultMs = doneNow;

      const prevBoxes = Array.isArray(state.aiBoxes) ? state.aiBoxes : [];
      const usedPrev = new Set();
      const nextBoxes = [];

      (preds || []).forEach((p) => {
        if (p.class !== "person") return;
        const x = p.bbox[0] / vw, y = p.bbox[1] / vh, w = p.bbox[2] / vw, h = p.bbox[3] / vh;
        const cx = x + w * 0.5, cy = y + h * 0.5;
        let bestIdx = -1, bestD = 0.22;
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

      if (isIndoor && nextBoxes.length === 0 && prevBoxes.length > 0) {
        state.aiBoxes = prevBoxes.filter((b) => doneNow - (b.seenAt || 0) <= 450);
      } else {
        state.aiBoxes = nextBoxes;
      }
      if (isIndoor) updateEntryPortalsFromBoxes(state.aiBoxes, doneNow);
    })
    .catch(() => {})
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
  if (!video || video.readyState < 2 || !video.videoWidth) {
    if (statusEl) statusEl.textContent = "⚠️ 相機尚未就緒，請確認鏡頭權限";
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

  if (statusEl) statusEl.textContent = "🔍 AI 人形驗證中…";
  try {
    const preds = await aiModel.detect(video, 5, 0.45);
    const persons = (preds || []).filter((p) => p.class === "person");
    if (persons.length === 0) {
      if (statusEl) statusEl.textContent = "❌ 畫面未偵測到清晰人形（禁止拍白牆／空景），請重新對準本人";
      playTone("empty");
      return;
    }

    persons.sort((a, b) => (b.bbox[2] * b.bbox[3]) - (a.bbox[2] * a.bbox[3]));
    const best = persons[0];
    const vw = video.videoWidth || 1, vh = video.videoHeight || 1;
    const normBox = { x: best.bbox[0] / vw, y: best.bbox[1] / vh, w: best.bbox[2] / vw, h: best.bbox[3] / vh };

    const sig = extractClothingSigFromVideo(video, normBox);
    if (!sig) {
      if (statusEl) statusEl.textContent = "❌ 特徵擷取失敗，請調整光線與距離再試";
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
  if (!state.coverSystemEnabled || state.aiMode === "indoor") {
    state.inCover = false;
    state.peeking = false;
    coverDarkStreak = 0;
    return;
  }
  const interval = isActivePveCombat() ? 420 : 260;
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

    const fingerCover = mean < 68 && stdDev < 9.5 && redRatio > 0.46;
    const suddenDrop = coverAmbientMean >= 26 && mean < coverAmbientMean * 0.38 && stdDev < 6.5;
    const flatOccluded = mean < 6 && stdDev < 2.2 && coverAmbientMean >= 18;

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
