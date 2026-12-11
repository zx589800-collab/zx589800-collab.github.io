// ==========================================================
// tutorial.js v9.6
// 基於 v9.5 純增量更新：
// 1. 步驟 5「大型公園搜打撤」更名為「大型公園突圍」，並對齊 1200m 雷達與 V9.6 版本標示
// 2. 步驟 3 與步驟 4 同步補充 6 格投擲物 0 冷卻配置與榮譽幣商店說明
// 3. 完整保留原有 5 步索引與 game.js advanceTutorialIf(0~4) 介面相容
// ==========================================================
import { $, clamp } from "./utils.js?v=9.0";

const TUT_STORAGE_KEY = "arhunt_tut_v1";

const TUTORIAL_STEPS = [
  {
    title: "🎯 步驟 1/5：對準測試標靶並開火",
    desc: "已為你開啟室內測試標靶！轉動手機瞄準前方標靶，按下 <b>FIRE</b> 射擊（移動或殘血時會影響準心穩定度）。",
    targetId: "btn-fire",
  },
  {
    title: "🔄 步驟 2/5：熟悉戰術換彈",
    desc: "很好！現在點擊 <b>🔄 換彈</b> 按鈕補充彈匣，留意換彈節奏。",
    targetId: "btn-reload",
  },
  {
    title: "🛡️ 步驟 3/5：長壓舉起防爆盾",
    desc: "長壓 <b>🛡️ 長壓舉盾</b> 會自動切換副武手槍並展開正面防爆盾，體驗護盾防護。",
    targetId: "btn-riot",
    // 未解鎖 250 分防爆盾時自動切換的替代步驟（避免卡關）
    fallback: {
      title: "🎒 步驟 3/5：開啟戰術背包與外觀紙娃娃",
      desc: "點擊右上貼邊的 <b>🎒 負重包包</b> 可配置 6 格投擲物、檢視五級零件與角色外觀、切換槍械工坊與個人倉庫（防爆盾可於榮譽幣商店 250 分永久解鎖）。",
      targetId: "btn-bag-dock",
    },
  },
  {
    title: "⚡ 步驟 4/5：使用雙原點道具投擲閃光彈",
    desc: "短按下方 <b>⚡ 道具</b> 原點投出閃光彈（0 冷卻，長壓 0.3 秒可展開煙霧彈與手榴彈，快捷欄上限 6 顆；教學期間不消耗庫存，記得背對閃光避免致盲）。",
    targetId: "btn-radial-gadget",
  },
  {
    title: "🗺️ 步驟 5/5：開啟戰術地圖查看副本與事件",
    desc: "最後點擊左上角 <b>1200m 雷達</b> 或右上角 <b>🗺️ 地圖</b> 查看公園／活動中心副本、大型公園突圍與道路隨機 NPC 事件，完訓立即領取 <b>+50 信用</b> 獎勵！",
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
  deps.showToast?.("🎓 V9.6 新手互動教學已啟動，完成 5 步即可領取 +50 戰爭信用！", 2600);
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
