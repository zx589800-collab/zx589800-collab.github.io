// ==========================================================
// tutorial.js v9.0
// 5 步分步驟互動新手教學模組（對齊 V9.0 戰術地圖、NPC 與裝甲巡邏導引）
// ==========================================================
import { $, clamp } from "./utils.js?v=9.0";

const TUT_STORAGE_KEY = "arhunt_tut_v1";

const TUTORIAL_STEPS = [
  {
    title: "🎯 步驟 1/5：對準測試標靶並開火",
    desc: "已為你開啟室內測試標靶！轉動手機瞄準前方標靶，按下右下角 <b>FIRE</b> 射擊。",
    targetId: "btn-fire",
  },
  {
    title: "🔄 步驟 2/5：熟悉戰術換彈",
    desc: "很好！現在點擊右下角的 <b>🔄 換彈</b> 按鈕補充彈匣，留意換彈節奏。",
    targetId: "btn-reload",
  },
  {
    title: "🛡️ 步驟 3/5：長壓舉起防爆盾",
    desc: "長壓左下角 <b>🛡️ 長壓舉盾</b> 會自動切換手槍並展開正面防爆盾，體驗護盾防護。",
    targetId: "btn-riot",
  },
  {
    title: "⚡ 步驟 4/5：投擲一枚閃光彈",
    desc: "點擊下方中央的 <b>⚡ 閃光</b> 投出閃光彈（教學期間自動補回 1 發，不消耗原本庫存）。",
    targetId: "btn-flash",
  },
  {
    title: "🗺️ 步驟 5/5：開啟戰術地圖查看副本與事件",
    desc: "最後點擊左上角 <b>雷達</b> 或右上角 <b>🗺️ 地圖</b> 查看公園副本、戰場 NPC 與裝甲巡邏，完訓立即領取 <b>+50 幣</b> 獎勵！",
    targetId: "btn-map",
  },
];

let deps = null;

export function initTutorial(options) {
  deps = options;
}

export function clearTutorialHighlight() {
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
  const stepObj = TUTORIAL_STEPS[idx];
  box?.classList.remove("hidden");
  if ($("tut-step-badge")) $("tut-step-badge").textContent = `🎓 新手訓練 ${idx + 1} / ${TUTORIAL_STEPS.length}`;
  if ($("tut-title")) $("tut-title").textContent = stepObj.title;
  if ($("tut-desc")) $("tut-desc").innerHTML = stepObj.desc;
  if ($("tut-progress-fill")) $("tut-progress-fill").style.width = `${((idx + 1) / TUTORIAL_STEPS.length) * 100}%`;

  const targetEl = stepObj.targetId ? $(stepObj.targetId) : null;
  if (targetEl) {
    targetEl.classList.add("tut-highlight");
    state.tutorial.highlightedEl = targetEl;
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
  deps.showToast?.("🎓 V9.0 新手互動教學已啟動，完成 5 步即可領取 +50 幣！", 2600);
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
    deps.showToast?.("🎉 新手訓練完成！獲得 +50 遊戲幣獎勵！", 3200);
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
