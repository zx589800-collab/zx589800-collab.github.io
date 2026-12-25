// ==========================================================
// GLOBAL AR HUNT V11.5 - 獎勵廣告模組 (ads.js)
// 1. 取消看廣告復活機制（V11.5 改為 10 秒自動復活）；獎勵廣告僅用於「副本內死亡領取已得獎勵／戰利品 30% 純遊戲幣收益」
// 2. 試做期提供 15~20 秒模擬全螢幕獎勵廣告（切分頁自動暫停），並保留 Google H5 Games Ads (adBreak) 正式串接介面
// 3. 全面移除系統 Emoji，同步更新戰術情報卡片為 V11.5 內容（防毒濾毒罐、高階鑰匙、防爆盾、6 人組隊、腎上腺素）
// ==========================================================

// 未來通過 Google AdSense H5 Games Ads 審核後，將此開關改為 true 即可無縫切換
export const USE_GOOGLE_H5_ADS = false;
export const AD_MIN_SEC = 15;
export const AD_MAX_SEC = 20;
export const DUNGEON_SALVAGE_AD_RATE = 0.30;

const MOCK_AD_CARDS = [
  {
    icon: "shield",
    tag: "戰術情報 · 防爆盾",
    title: "面對 Boss 蓄力大招別硬扛",
    desc: "長壓左下角防爆盾可直接減傷 80%，或朝 25m 內投擲閃光彈中斷蓄力並暈眩 4 秒！",
  },
  {
    icon: "gasmask",
    tag: "戰術情報 · 感染區防毒",
    title: "進入喪屍據點務必備妥濾毒罐",
    desc: "固定據點為重度感染區、隨機據點為輕度感染區；商店可親民購入濾毒罐，避免毒霧持續扣血。",
  },
  {
    icon: "key",
    tag: "戰術情報 · 據點輪替",
    title: "地區公園據點每 4 小時全服輪替",
    desc: "高難度攻堅與突圍據點需消耗高階鑰匙，通關可得高額遊戲幣、積分與珍稀合成藍圖！",
  },
  {
    icon: "party",
    tag: "戰術情報 · 團隊作戰",
    title: "最多 6 人組隊免傷協同",
    desc: "登入大廳輸入相同隊號與密碼即可組隊，隊友槍枝與火箭免疫傷害，擊殺遊戲幣自動平分。",
  },
  {
    icon: "med",
    tag: "戰術情報 · 戰場補給",
    title: "腎上腺素三型靈活切換",
    desc: "A 型放大命中框、B 型加快換彈 30%、C 型縮小子彈散射 30%，同時限 1 種生效。",
  },
];

const $ = (id) => document.getElementById(id);

let playing = false;
let activeCancelFn = null;

export function isAdPlaying() {
  return playing;
}

export function cancelActiveAd() {
  if (typeof activeCancelFn === "function") {
    activeCancelFn();
  }
}

/**
 * 播放「副本內死亡領取 30% 遊戲幣收益」獎勵廣告
 * @param {{ salvageCoins?: number }} [options]
 * @returns {Promise<{ completed: boolean, skipped?: boolean, provider: "google" | "mock", reason?: string }>}
 */
export function showDungeonSalvageAd(options = {}) {
  if (playing) {
    return Promise.resolve({ completed: false, provider: "mock", reason: "廣告播放中" });
  }
  if (USE_GOOGLE_H5_ADS && typeof window.adBreak === "function") {
    return runGoogleRewardedAd(options);
  }
  return runMockRewardedAd(options);
}

// ── 預留：Google AdSense H5 Games Ads (adBreak) 正式串接 ──
function runGoogleRewardedAd(options = {}) {
  playing = true;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      playing = false;
      activeCancelFn = null;
      resolve(result);
    };

    try {
      window.adBreak({
        type: "reward",
        name: "dungeon_death_salvage_30",
        beforeAd: () => {},
        afterAd: () => {},
        beforeReward: (showAdFn) => {
          showAdFn();
        },
        adDismissed: () => {
          finish({ completed: false, skipped: true, provider: "google", reason: "提早關閉廣告，未領取 30% 遊戲幣收益" });
        },
        adViewed: () => {
          finish({ completed: true, provider: "google" });
        },
        adBreakDone: (placementInfo) => {
          if (settled) return;
          const st = placementInfo?.breakStatus || "";
          if (st === "viewed") {
            finish({ completed: true, provider: "google" });
          } else if (st === "dismissed") {
            finish({ completed: false, skipped: true, provider: "google", reason: "廣告未播完，未領取 30% 收益" });
          } else {
            // 無廣告填充或尚未就緒時，退回模擬倒數讓玩家仍可領取 30% 結算收益
            playing = false;
            runMockRewardedAd(options).then((res) => finish(res));
          }
        },
      });
    } catch (_) {
      playing = false;
      runMockRewardedAd(options).then((res) => finish(res));
    }
  });
}

// ── 試做期：15~20 秒模擬全螢幕獎勵廣告（切分頁自動暫停） ──
function runMockRewardedAd(options = {}) {
  const overlay = $("ad-overlay");
  if (!overlay) {
    return Promise.resolve({ completed: false, provider: "mock", reason: "找不到廣告畫面容器" });
  }

  playing = true;
  const salvageCoins = Math.max(0, Math.floor(Number(options?.salvageCoins || 0)));
  const totalSec = AD_MIN_SEC + Math.floor(Math.random() * (AD_MAX_SEC - AD_MIN_SEC + 1));
  const totalMs = totalSec * 1000;
  const card = MOCK_AD_CARDS[Math.floor(Math.random() * MOCK_AD_CARDS.length)];

  const tagEl = $("ad-card-tag");
  const titleEl = $("ad-card-title");
  const descEl = $("ad-card-desc");
  const timerEl = $("ad-countdown");
  const barEl = $("ad-progress-fill");
  const pauseEl = $("ad-pause-hint");
  const skipBtn = $("btn-ad-skip");

  if (tagEl) tagEl.textContent = salvageCoins > 0
    ? `${card.tag} · 觀看領取 +${salvageCoins} 遊戲幣 (30%)`
    : `${card.tag} · 副本 30% 收益結算`;
  if (titleEl) {
    titleEl.textContent = card.title;
    titleEl.dataset.pxIcon = card.icon || "";
  }
  if (descEl) descEl.textContent = card.desc;
  if (timerEl) timerEl.textContent = `剩餘 ${totalSec} 秒`;
  if (barEl) barEl.style.width = "0%";
  if (pauseEl) pauseEl.classList.add("hidden");
  if (skipBtn) {
    skipBtn.disabled = false;
    skipBtn.textContent = "放棄 30% 收益";
  }

  overlay.classList.remove("hidden");

  return new Promise((resolve) => {
    let elapsedMs = 0;
    let lastTick = performance.now();
    let timerId = null;
    let settled = false;

    const cleanup = () => {
      if (timerId) { clearInterval(timerId); timerId = null; }
      document.removeEventListener("visibilitychange", onVisChange);
      skipBtn?.removeEventListener("click", onSkip);
      overlay.classList.add("hidden");
      playing = false;
      activeCancelFn = null;
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onVisChange = () => {
      const hidden = document.hidden;
      if (pauseEl) pauseEl.classList.toggle("hidden", !hidden);
      if (!hidden) lastTick = performance.now();
    };

    const onSkip = () => {
      finish({ completed: false, skipped: true, provider: "mock", reason: "未看完廣告，放棄 30% 遊戲幣收益" });
    };

    activeCancelFn = () => {
      finish({ completed: false, skipped: true, provider: "mock", reason: "廣告已中斷" });
    };

    document.addEventListener("visibilitychange", onVisChange);
    skipBtn?.addEventListener("click", onSkip);

    timerId = setInterval(() => {
      const now = performance.now();
      if (document.hidden) {
        lastTick = now;
        if (pauseEl) pauseEl.classList.remove("hidden");
        return;
      }
      if (pauseEl) pauseEl.classList.add("hidden");
      elapsedMs += Math.min(500, Math.max(0, now - lastTick));
      lastTick = now;

      const remMs = Math.max(0, totalMs - elapsedMs);
      const remSec = Math.ceil(remMs / 1000);
      const pct = Math.min(100, (elapsedMs / totalMs) * 100);

      if (timerEl) timerEl.textContent = remSec > 0 ? `剩餘 ${remSec} 秒` : "觀看完成！";
      if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;

      if (elapsedMs >= totalMs) {
        if (skipBtn) skipBtn.disabled = true;
        clearInterval(timerId);
        timerId = null;
        setTimeout(() => finish({ completed: true, provider: "mock" }), 350);
      }
    }, 150);
  });
}
