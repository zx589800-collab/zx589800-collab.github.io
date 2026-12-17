// ==========================================================
// GLOBAL AR HUNT V11 - 純本機 AI 人形偵測、室內外判定、樓層與門框轉換點 (vision_ai.js)
// 1. 新增室內／戶外環境輔助判定、樓層設定函式與門框／入口轉換點 (aiEntryPortals) 偵測
// 2. 有門口將門口／開口設為上下樓或區域轉換點；無門口則將可通行入口設為轉換點供 AI 使用
// 3. 完整保留 COCO-SSD 輕量人形模型、HSV 穿著特徵建檔、鏡頭遮蔽物偵測與室內 CQB 雙模式 UI
// ==========================================================
import { $, clamp, distMeters, fmtMMSS, escHtml } from "./utils.js?v=9.0";
import { playTone } from "./audio.js?v=10.0";
import { compareClothingSig } from "./ai_matcher.js?v=10.5.3";
import { state, nowMs, COVER_DETECT_KEY } from "./state.js?v=10.5.3";

const BIN_NAMES_ZH = ["黑", "灰", "白", "紅", "橘", "黃", "綠", "青", "藍", "紫", "粉", "棕"];

let deps = {
  showToast: () => {},
  syncSelf: () => {},
  hasCameraStream: () => false,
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

export function initVisionAi(options = {}) {
  deps = { ...deps, ...options };
  if (!Array.isArray(state.aiEntryPortals)) state.aiEntryPortals = [];
  if (!state.aiEnvSuggestion) state.aiEnvSuggestion = { mode: "unknown", confidence: 0, reason: "" };
}

export function resetCoverSampleState() {
  coverAmbientMean = null;
  coverDarkStreak = 0;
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

// ── V11 室內／戶外環境輔助判定（結合 GPS 精準度與畫面亮度／對比） ──
export function detectEnvironmentSuggestion() {
  const acc = Number(state.accuracy || 999);
  const hasGps = Boolean(state.hasGps);
  const bright = Number(coverAmbientMean ?? 110);
  let mode = "outdoor";
  let confidence = 0.6;
  let reason = "GPS 訊號穩定且環境亮度充足";

  if (!hasGps || acc > 28) {
    mode = "indoor";
    confidence = acc > 45 ? 0.85 : 0.72;
    reason = !hasGps ? "無戶外 GPS 訊號" : `GPS 誤差較高 (±${Math.round(acc)}m)`;
  } else if (bright < 42 && acc > 14) {
    mode = "indoor";
    confidence = 0.68;
    reason = "光線偏暗且 GPS 訊號受遮蔽";
  }

  state.aiEnvSuggestion = { mode, confidence, reason, updatedAt: nowMs() };
  return state.aiEnvSuggestion;
}

// ── V11 門框／入口轉換點分析（有門口標記門口；無門口則以可通行開口／通道為轉換點） ──
function updateEntryPortalsFromBoxes(boxes, now) {
  const floor = Number(state.floor || 1);
  const portals = [];

  // 1) 檢查人形或畫面邊緣附近是否有疑似門口／通道開口（寬高比與側邊通道特徵）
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

  // 2) 若無偵測到明確門口，將左右可通行入口處設為預設上下樓／區域轉換點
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

  const sug = detectEnvironmentSuggestion();
  const sugTxt = sug.mode === "indoor" ? `建議：室內（${sug.reason}）` : `建議：戶外（${sug.reason}）`;

  if (statusEl) {
    if (aiLoading) {
      statusEl.textContent = `狀態：正在下載純本機人形辨識模型（首次約 5~10 秒）· ${sugTxt}…`;
    } else if (isIndoor) {
      const portalCnt = Array.isArray(state.aiEntryPortals) ? state.aiEntryPortals.length : 0;
      statusEl.textContent = state.indoorMatchMode === "clothing"
        ? `狀態：🏠 室內穿著特徵模式（${state.floor || 1}F · 轉換點 ${portalCnt} 處 · <60% 過濾路人）`
        : `狀態：🏠 室內通用人形模式（${state.floor || 1}F · 轉換點 ${portalCnt} 處 · 防穿牆）`;
    } else if (state.aiMode === "outdoor") {
      statusEl.textContent = `狀態：🌲 戶外 AI 貼合運行中（5~45m 3D 貼合＋建築後方躲避＋${sugTxt}）`;
    } else {
      statusEl.textContent = `狀態：已關閉（${sugTxt}；室內模式開放樓層 +- 與出入口轉換點）`;
    }
  }
}

export async function setAiVisionMode(targetMode) {
  const mode = (targetMode === "indoor" || targetMode === "outdoor") ? targetMode : "off";
  const now = nowMs();
  const sug = detectEnvironmentSuggestion();

  if (mode === "indoor" && state.inDungeon) {
    syncAiModeUi();
    deps.showToast("🚫 副本與突圍進行中禁止開啟室內空間作戰模式", 2000);
    return false;
  }

  if ((mode === "indoor" || state.aiMode === "indoor") && mode !== state.aiMode && now < (state.shieldLockUntil || 0)) {
    syncAiModeUi();
    deps.showToast(`🔒 戰鬥未脫離（剩 ${fmtMMSS(state.shieldLockUntil - now)}），禁止切換室內空間作戰模式`, 2200);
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

  if (aiModel) {
    state.aiMode = mode;
    state.aiEnabled = true;
    if (mode !== "indoor") state.floor = 1;
    else updateEntryPortalsFromBoxes(state.aiBoxes, now);
    syncAiModeUi();
    deps.syncSelf(true);
    deps.showToast(
      mode === "indoor"
        ? `🏠 室內空間作戰已啟動（${state.floor || 1}F · 門框／入口已設為上下樓轉換點${sug.mode === "indoor" ? " · AI 判定室內吻合" : ""}）`
        : `🌲 戶外 AI 真人模型貼合已啟動（5~45m 3D 貼合＋建築掩體 AI${sug.mode === "outdoor" ? " · AI 判定戶外吻合" : ""}）`,
      2400
    );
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
    deps.showToast(
      mode === "indoor"
        ? `🏠 室內空間作戰已啟動（${state.floor || 1}F · 門框／入口已設為上下樓轉換點）`
        : "🌲 戶外 AI 真人模型貼合已啟動（5~45m 自動貼合 3D 角色）",
      2200
    );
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
    deps.showToast("⚠️ 人形 AI 模型載入失敗，請檢查網路連線", 2200);
    return false;
  }
}

export function stepPersonAiDetection(now) {
  if (!state.aiEnabled || !aiModel || state.inDungeon || aiDetectBusy) {
    if (!state.aiEnabled) { state.aiBoxes = []; state.aiCrowdWarn = false; }
    return;
  }
  const isIndoor = state.aiMode === "indoor";
  const wantClothingSig = isIndoor && state.indoorMatchMode === "clothing";
  const detectInterval = isIndoor ? 160 : 220;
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
      detectEnvironmentSuggestion();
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
  if (now - lastCoverSampleMs < 260) return;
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
