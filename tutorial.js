// ==========================================================
// tutorial.js v10.0
// 基於原檔增量更新：
// 1. 步驟 3 補上「🧰 配額」四頁籤說明（包包／配額／槍械／倉庫）與雙層腎上腺素補給概念
// 2. 步驟 4 修正為「短按手持 → 仰俯角／目標鎖定控距 → 按射擊鍵投出」，避免新手卡關
// 3. 步驟 5 同步 150m 街道雷達（圓點＝副本/NPC/寶箱、箭頭＝玩家敵人）、2km 據點掃描與常駐任務追蹤
// 4. 完整保留 5 步索引與 game.js advanceTutorialIf(0~4) 介面相容
// ==========================================================
import { $, clamp } from "./utils.js?v=9.0";

const TUT_STORAGE_KEY = "arhunt_tut_v1";

const TUTORIAL_STEPS = [
  {
    title: "🎯 步驟 1/5：對準測試標靶並開火",
    desc: "已為你刷出室內測試標靶！轉動手機瞄準標靶，按下 <b>FIRE</b> 射擊（狙擊／射手步槍建議開鏡收束散布；走跑或殘血會影響準心穩定度）。",
    targetId: "btn-fire",
  },
  {
    title: "🔄 步驟 2/5：熟悉戰術換彈",
    desc: "很好！現在點擊 <b>🔄 換彈</b> 按鈕補充彈匣（泵動式霰彈槍為逐發上膛，裝入 1 發以上即可隨時按射擊打斷開火）。",
    targetId: "btn-reload",
  },
  {
    title: "🛡️ 步驟 3/5：長壓舉起防爆盾",
    desc: "長壓 <b>🛡️ 舉盾</b> 會自動切換副武手槍並展開正面防爆盾，破盾後須等 5 分鐘回復耐久。",
    targetId: "btn-riot",
    // 未解鎖 250 分防爆盾時自動切換的替代步驟（避免卡關）
    fallback: {
      title: "🎒 步驟 3/5：開啟整合背包與「🧰 配額」",
      desc: "點擊右上貼邊的 <b>🎒 負重包包</b>，內含「包包／配額／槍械／倉庫」四頁籤；戰場上快捷投擲物與用品（含腎上腺素 A/B/C）皆須先於 <b>🧰 配額</b> 裝填攜行量（防爆盾可於積分商店 250 分永久解鎖）。",
      targetId: "btn-bag-dock",
    },
  },
  {
    title: "⚡ 步驟 4/5：手持並仰角投擲閃光彈",
    desc: "短按左下 <b>⚡ 道具</b>（長壓 0.2 秒可滑選煙霧／手榴彈／閃光）先「手持」閃光彈，調整鏡頭仰俯角控距（2～30m）或對準目標鎖定，再按 <b>THROW（射擊鍵）</b> 投出！（教學期間不扣庫存，記得背對閃光避免致盲）",
    targetId: "btn-radial-gadget",
  },
  {
    title: "🗺️ 步驟 5/5：開啟街道雷達與戰術地圖",
    desc: "點擊左上 <b>150m 街道雷達</b>（圓點＝副本／NPC／寶箱、箭頭＝玩家敵人）或右上 <b>🗺️ 地圖</b>，查看 2km 公園副本、大型公園突圍與路邊 NPC（走近 5m 可對話並開啟上方任務追蹤卡），完訓立即領取 <b>+50 信用</b>！",
    targetId: "btn-map",
  },
];

let deps = null;
let fallbackCleanup = null;

export function initTutorial(options) {
  deps = options;
}

function clearFallbackListener() {
  if (typeof fallbackCleanup === "function") {
    try { fallbackCleanup(); } catch (_) {}
    fallbackCleanup = null;
  }
}

export function clearTutorialHighlight() {
  clearFallbackListener();
  const state = deps?.getState?.();
  if (state?.tutorial?.highlightedEl) {
    state.tutorial.highlightedEl.classList.remove("tut-highlight");
    state.tutorial.highlightedEl = null;
  }
}

export function applyTutorialStepUI() {
  const state = deps?.getState?.();
  const box = $("tut-box");
  clearTutorialHighlight();
  if (!state?.tutorial?.active || !state.inGame) {
    box?.classList.add("hidden");
    return;
  }

  const idx = clamp(state.tutorial.step, 0, TUTORIAL_STEPS.length - 1);
  let stepObj = TUTORIAL_STEPS[idx];
  let usingFallback = false;

  // 步驟 3（索引 2）：未解鎖防爆盾且非測試模式時，改為引導點擊右上貼邊包包
  if (idx === 2 && !state.hasRiotShield && !state.devTestMode && stepObj.fallback) {
    stepObj = stepObj.fallback;
    usingFallback = true;
  }

  box?.classList.remove("hidden");
  if ($("tut-step-badge")) $("tut-step-badge").textContent = `🎓 新手訓練 ${idx + 1} / ${TUTORIAL_STEPS.length}`;
  if ($("tut-title")) $("tut-title").textContent = stepObj.title;
  if ($("tut-desc")) $("tut-desc").innerHTML = stepObj.desc;
  if ($("tut-progress-fill")) $("tut-progress-fill").style.width = `${((idx + 1) / TUTORIAL_STEPS.length) * 100}%`;

  const targetEl = stepObj.targetId ? $(stepObj.targetId) : null;
  if (targetEl) {
    targetEl.classList.add("tut-highlight");
    state.tutorial.highlightedEl = targetEl;

    if (usingFallback) {
      const onFallbackClick = () => {
        clearFallbackListener();
        advanceTutorialIf(2);
      };
      targetEl.addEventListener("click", onFallbackClick, { once: true });
      fallbackCleanup = () => targetEl.removeEventListener("click", onFallbackClick);
    }
  }
}

export function startTutorial(force = false) {
  const state = deps?.getState?.();
  if (!state) return;
  if (!force && localStorage.getItem(TUT_STORAGE_KEY) === "1") return;
  state.tutorial.active = true;
  state.tutorial.step = 0;
  if (!state.targetsEnabled) {
    state.targetsEnabled = true;
    if ($("chk-targets")) $("chk-targets").checked = true;
    deps.spawnTestTargets?.();
  }
  deps.showToast?.("🎓 V10.0 新手互動教學已啟動，完成 5 步即可領取 +50 戰爭信用！", 2600);
  applyTutorialStepUI();
}

export function finishTutorial(completed = true) {
  const state = deps?.getState?.();
  if (!state) return;
  state.tutorial.active = false;
  clearTutorialHighlight();
  $("tut-box")?.classList.add("hidden");
  try { localStorage.setItem(TUT_STORAGE_KEY, "1"); } catch (_) {}
  if (completed) {
    state.coins += 50;
    deps.playTone?.("hit");
    deps.showToast?.("🎉 新手訓練完成！獲得 +50 戰爭信用獎勵！", 3200);
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
  } else {
    deps.showToast?.("已略過新手教學（隨時可在「設定」重播）", 2000);
  }
}

export function advanceTutorialIf(expectedStep) {
  const state = deps?.getState?.();
  if (!state?.tutorial?.active || state.tutorial.step !== expectedStep) return;
  if (expectedStep >= TUTORIAL_STEPS.length - 1) {
    finishTutorial(true);
  } else {
    state.tutorial.step += 1;
    applyTutorialStepUI();
  }
}
