// ==========================================================
// GLOBAL AR HUNT V11.5 - 5 步驟新手互動訓練教學模組 (tutorial.js)
// 1. 全面對齊 V11.5 模組版本查詢字串，並將所有 Emoji 替換為原創像素圖示 (pixel_icons.js)
// 2. 步驟 3 替代引導同步更新為 V11.5 六頁籤整合背包（包包／配額／服飾／槍械／工作台／倉庫）與濾毒罐／復活針配額說明
// 3. 修復重播新手教學可無限重複領取 +50 戰爭信用之漏洞（僅首次完訓發放獎勵，重播仍可完整演練）
// 4. 完整保留 5 步索引與 game.js advanceTutorialIf(0~4) 介面相容與全部 5 項匯出
// ==========================================================
import { $, clamp } from "./utils.js?v=11.5";
import { pxIconHtml } from "./pixel_icons.js?v=11.5";

const TUT_STORAGE_KEY = "arhunt_tut_v1";

function hasCompletedTutorialOnce() {
  try {
    return localStorage.getItem(TUT_STORAGE_KEY) === "1";
  } catch (_) {
    return false;
  }
}

const TUTORIAL_STEPS = [
  {
    icon: "optic",
    title: "步驟 1/5：對準測試標靶並開火",
    desc: "已為你刷出室內測試標靶！轉動手機瞄準標靶，按下 <b>FIRE</b> 射擊（狙擊／射手步槍建議開鏡收束散布；走跑、殘血或配戴防毒面具會影響準心穩定度）。",
    targetId: "btn-fire",
  },
  {
    icon: "refresh",
    title: "步驟 2/5：熟悉戰術換彈",
    desc: `很好！現在點擊 <b>${pxIconHtml("refresh", 13)} 換彈</b> 按鈕補充彈匣（泵動式霰彈槍為逐發上膛，裝入 1 發以上即可隨時按射擊打斷開火）。`,
    targetId: "btn-reload",
  },
  {
    icon: "shield",
    title: "步驟 3/5：長壓舉起防爆盾",
    desc: `長壓 <b>${pxIconHtml("shield", 13)} 舉盾</b> 會自動切換副武手槍並展開正面防爆盾，破盾後須等 5 分鐘回復耐久。`,
    targetId: "btn-riot",
    // 未解鎖 250 分防爆盾時自動切換的替代步驟（避免卡關）
    fallback: {
      icon: "bag",
      title: "步驟 3/5：開啟整合背包與「配額」",
      desc: `點擊右上貼邊的 <b>${pxIconHtml("bag", 13)} 負重包包</b>，內含「包包／配額／服飾／槍械／工作台／倉庫」六大頁籤；戰場上快捷投擲物與用品（含腎上腺素 A/B/C、復活針與濾毒罐）皆須先於 <b>${pxIconHtml("quota", 13)} 配額</b> 裝填攜行量（防爆盾可於積分商店 250 分永久解鎖）。`,
      targetId: "btn-bag-dock",
    },
  },
  {
    icon: "flash",
    title: "步驟 4/5：手持並仰角投擲閃光彈",
    desc: `短按左下 <b>${pxIconHtml("flash", 13)} 道具</b>（長壓 0.2 秒可滑選煙霧／手榴彈／閃光）先「手持」閃光彈，調整鏡頭仰俯角控距（2～30m）或對準目標鎖定，再按 <b>THROW（射擊鍵）</b> 投出！（教學期間不扣庫存，記得背對閃光避免致盲）`,
    targetId: "btn-radial-gadget",
  },
  {
    icon: "map",
    title: "步驟 5/5：開啟街道雷達與戰術地圖",
    desc: `點擊左上 <b>150m 街道雷達</b>（圓點＝副本／NPC／寶箱、箭頭＝玩家敵人）或右上 <b>${pxIconHtml("map", 13)} 地圖</b>，查看 2km 公園副本、喪屍感染區與路邊 NPC（走近 5m 可對話並開啟上方任務追蹤卡），首次完訓立即領取 <b>+50 信用</b>！`,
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
  if ($("tut-step-badge")) {
    $("tut-step-badge").innerHTML = `${pxIconHtml("medal", 13)} 新手訓練 ${idx + 1} / ${TUTORIAL_STEPS.length}`;
  }
  if ($("tut-title")) {
    $("tut-title").innerHTML = `${pxIconHtml(stepObj.icon || "optic", 14)} ${stepObj.title}`;
  }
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
  if (!force && hasCompletedTutorialOnce()) return;
  state.tutorial.active = true;
  state.tutorial.step = 0;
  if (!state.targetsEnabled) {
    state.targetsEnabled = true;
    if ($("chk-targets")) $("chk-targets").checked = true;
    deps.spawnTestTargets?.();
  }
  deps.showToast?.("V11.5 新手互動教學已啟動，完成 5 步即可領取首次完訓獎勵！", 2600);
  applyTutorialStepUI();
}

export function finishTutorial(completed = true) {
  const state = deps?.getState?.();
  if (!state) return;
  const alreadyRewarded = hasCompletedTutorialOnce();
  state.tutorial.active = false;
  clearTutorialHighlight();
  $("tut-box")?.classList.add("hidden");
  try { localStorage.setItem(TUT_STORAGE_KEY, "1"); } catch (_) {}
  if (completed) {
    deps.playTone?.("hit");
    if (!alreadyRewarded) {
      state.coins += 50;
      deps.captureAcLedger?.();
      deps.showToast?.("新手訓練完成！獲得 +50 戰爭信用獎勵！", 3200);
      deps.updateHudDom?.();
      deps.syncSelf?.(true);
    } else {
      deps.showToast?.("新手訓練重播完成！", 2400);
    }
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
