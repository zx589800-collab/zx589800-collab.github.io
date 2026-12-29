// ==========================================================
// GLOBAL AR HUNT V11.5 - 日／週任務（50/100 進度值獎勵）、10 大階梯成就與勳章被動系統 (missions.js)
// 1. 日任務／週任務採「戰備進度值 (0~100)」，達 50 與 100 可領取階段寶箱；每日簽到置頂 (+500 戰爭信用 / +25 進度)
// 2. 修復高階成就獎金 (25,000~150,000 幣) 領取後未同步防篡改帳本 (captureAcLedger) 導致誤判回滾的潛在 Bug
// 3. 全面移除系統 Emoji，20 枚勳章、10 大成就與日／週任務全數改採 px:* 原創像素圖示鍵並由 pixel_icons.js?v=12.0 繪製
// 4. 完整保留 10 階梯成就、20 枚被動勳章 (computeMedalPerks)、本機備份與所有既有匯出介面
// ==========================================================
import { $, escHtml } from "./utils.js?v=12.0";
import { ensureDailyReset } from "./shop.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { recordGuildMissionProgress } from "./guild.js?v=12.0";

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const LOCAL_MISSIONS_KEY = "ar_missions_backup_v11";

export const DAILY_SIGNIN_REWARD_COINS = 500;
export const ACHIEVEMENT_TIERS = [10, 50, 100, 500, 1000, 5000, 10000, 50000, 100000];
export const ACHIEVEMENT_TIER_COINS = [150, 400, 800, 2000, 5000, 12000, 25000, 60000, 150000];

function iconKey(raw, fallback = "medal") {
  const s = String(raw || "").trim();
  if (!s) return fallback;
  return s.startsWith("px:") ? s.slice(3) : s;
}

// ── 20 枚專屬勳章圖鑑（1,000 階初階勳章 / 100,000 階傳奇勳章，全 px:* 圖示鍵） ──
export const MEDAL_CATALOG = [
  { id: "medal_pvp_1",   achId: "kill_pvp",            tier: 1, icon: "px:medal",     name: "獵鷹之眼",   color: "#38bdf8", desc: "PvP 擊殺遊戲幣 +15%、換彈速度 +5%",      perk: { pvpCoinBonus: 0.15, reloadSpeedBonus: 0.05 } },
  { id: "medal_pvp_2",   achId: "kill_pvp",            tier: 2, icon: "px:crown",     name: "戰場死神",   color: "#fbbf24", desc: "PvP 擊殺遊戲幣 +40%、換彈速度 +12%",     perk: { pvpCoinBonus: 0.40, reloadSpeedBonus: 0.12 } },

  { id: "medal_zmb_1",   achId: "kill_zombie",         tier: 1, icon: "px:biohazard", name: "屍潮清道夫", color: "#4ade80", desc: "對喪屍與母巢傷害 +8%、抗毒減傷 +10%",    perk: { zombieDmgBonus: 0.08, toxinResist: 0.10 } },
  { id: "medal_zmb_2",   achId: "kill_zombie",         tier: 2, icon: "px:skull",     name: "末日終結者", color: "#f97316", desc: "對喪屍與母巢傷害 +20%、抗毒減傷 +25%",   perk: { zombieDmgBonus: 0.20, toxinResist: 0.25 } },

  { id: "medal_mob_1",   achId: "kill_mob",            tier: 1, icon: "px:optic",     name: "特勤精英",   color: "#60a5fa", desc: "對副本 AI 士兵與載具傷害 +8%",          perk: { mobDmgBonus: 0.08 } },
  { id: "medal_mob_2",   achId: "kill_mob",            tier: 2, icon: "px:trophy",    name: "傳奇傭兵",   color: "#facc15", desc: "對副本 AI 士兵與載具傷害 +20%",         perk: { mobDmgBonus: 0.20 } },

  { id: "medal_npc_1",   achId: "help_npc",            tier: 1, icon: "px:party",     name: "戰地義工",   color: "#c084fc", desc: "NPC 交易售價 +10%、委託遊戲幣 +15%",    perk: { npcSellBonus: 0.10, npcQuestBonus: 0.15 } },
  { id: "medal_npc_2",   achId: "help_npc",            tier: 2, icon: "px:sparkle",   name: "街頭傳奇",   color: "#f59e0b", desc: "NPC 交易售價 +25%、委託遊戲幣 +35%",    perk: { npcSellBonus: 0.25, npcQuestBonus: 0.35 } },

  { id: "medal_twr_1",   achId: "clear_tower",         tier: 1, icon: "px:tower",     name: "訊號衛士",   color: "#818cf8", desc: "防爆盾耐久上限 +15%",                   perk: { riotMaxHpBonus: 0.15 } },
  { id: "medal_twr_2",   achId: "clear_tower",         tier: 2, icon: "px:bolt",      name: "電磁主宰",   color: "#fbbf24", desc: "防爆盾耐久上限 +35%",                   perk: { riotMaxHpBonus: 0.35 } },

  { id: "medal_bos_1",   achId: "clear_boss",          tier: 1, icon: "px:boss",      name: "破陣先鋒",   color: "#f472b6", desc: "對 Boss 首領傷害 +10%",                 perk: { bossDmgBonus: 0.10 } },
  { id: "medal_bos_2",   achId: "clear_boss",          tier: 2, icon: "px:flame",     name: "屠龍統帥",   color: "#ef4444", desc: "對 Boss 首領傷害 +25%",                 perk: { bossDmgBonus: 0.25 } },

  { id: "medal_air_1",   achId: "clear_airdrop",       tier: 1, icon: "px:airdrop",   name: "空投獵人",   color: "#fb923c", desc: "寶箱與空投開出額外零件機率 +15%",       perk: { extraPartChance: 0.15 } },
  { id: "medal_air_2",   achId: "clear_airdrop",       tier: 2, icon: "px:gem",       name: "蒼穹掠奪者", color: "#38bdf8", desc: "寶箱與空投開出額外零件機率 +35%",       perk: { extraPartChance: 0.35 } },

  { id: "medal_ext_1",   achId: "enter_extraction",    tier: 1, icon: "px:park",      name: "突圍老兵",   color: "#34d399", desc: "背包負重上限 +5 kg",                    perk: { bagWeightBonus: 5 } },
  { id: "medal_ext_2",   achId: "enter_extraction",    tier: 2, icon: "px:compass",   name: "荒野之王",   color: "#fbbf24", desc: "背包負重上限 +15 kg",                   perk: { bagWeightBonus: 15 } },

  { id: "medal_fxz_1",   achId: "enter_fixed_zombie",  tier: 1, icon: "px:zombie",    name: "母巢剋星",   color: "#a855f7", desc: "母巢擊破保底獎勵 +15%",                 perk: { nestBonus: 0.15 } },
  { id: "medal_fxz_2",   achId: "enter_fixed_zombie",  tier: 2, icon: "px:fire",      name: "淨化指揮官", color: "#ef4444", desc: "母巢擊破保底獎勵 +35%",                 perk: { nestBonus: 0.35 } },

  { id: "medal_rz_1",    achId: "random_zombie_clear", tier: 1, icon: "px:shield",    name: "城市守護者", color: "#22c55e", desc: "12H 合作獎勵 +15%、醫療針回血 +10%",   perk: { randomZombieBonus: 0.15, medHealBonus: 0.10 } },
  { id: "medal_rz_2",    achId: "random_zombie_clear", tier: 2, icon: "px:trophy",    name: "區域英雄",   color: "#facc15", desc: "12H 合作獎勵 +35%、醫療針回血 +25%",   perk: { randomZombieBonus: 0.35, medHealBonus: 0.25 } },
];

export const MEDAL_MAP = new Map(MEDAL_CATALOG.map((m) => [m.id, m]));

export const ACHIEVEMENT_DEFS = [
  { id: "kill_pvp",            icon: "px:optic",     title: "真人獵殺者",       desc: "累計擊殺真人玩家次數",               medal1000: "medal_pvp_1", medal100k: "medal_pvp_2" },
  { id: "kill_zombie",         icon: "px:zombie",    title: "喪屍清剿專家",     desc: "累計擊殺喪屍次數",                   medal1000: "medal_zmb_1", medal100k: "medal_zmb_2" },
  { id: "kill_mob",            icon: "px:sword",     title: "戰術清場高手",     desc: "累計擊殺副本敵軍／載具次數",         medal1000: "medal_mob_1", medal100k: "medal_mob_2" },
  { id: "help_npc",            icon: "px:npc",       title: "街頭好幫手",       desc: "累計協助野外 NPC 完成委託／救援次數", medal1000: "medal_npc_1", medal100k: "medal_npc_2" },
  { id: "clear_tower",         icon: "px:tower",     title: "訊號塔守護者",     desc: "累計通關訊號塔守護副本次數",         medal1000: "medal_twr_1", medal100k: "medal_twr_2" },
  { id: "clear_boss",          icon: "px:boss",      title: "攻堅破陣師",       desc: "累計通關攻堅陣地 (Boss) 副本次數",   medal1000: "medal_bos_1", medal100k: "medal_bos_2" },
  { id: "clear_airdrop",       icon: "px:airdrop",   title: "高價值空投回收官", desc: "累計通關高價值空投副本次數",         medal1000: "medal_air_1", medal100k: "medal_air_2" },
  { id: "enter_extraction",    icon: "px:park",      title: "大型公園突圍者",   desc: "累計進入大型公園突圍副本次數",       medal1000: "medal_ext_1", medal100k: "medal_ext_2" },
  { id: "enter_fixed_zombie",  icon: "px:biohazard", title: "固定喪屍清剿先鋒", desc: "累計進入固定據點喪屍清剿副本次數",   medal1000: "medal_fxz_1", medal100k: "medal_fxz_2" },
  { id: "random_zombie_clear", icon: "px:shield",    title: "12H 區域清剿英雄", desc: "完成隨機喪屍清剿並領取額外獎勵次數", medal1000: "medal_rz_1",  medal100k: "medal_rz_2" },
];

export const DAILY_TASKS = [
  { id: "d_signin",  icon: "px:clock",   title: "每日作戰簽到",       eventKeys: ["daily_signin"],                                   goal: 1,  pts: 25, coins: DAILY_SIGNIN_REWARD_COINS, isSignIn: true },
  { id: "d_kills",   icon: "px:gun",     title: "清剿 5 名喪屍或敵軍", eventKeys: ["kill_zombie", "kill_mob", "kill_pvp"],            goal: 5,  pts: 25, coins: 120 },
  { id: "d_dungeon", icon: "px:tower",   title: "完成或投入 1 次副本", eventKeys: ["clear_tower", "clear_boss", "clear_airdrop", "enter_extraction", "enter_fixed_zombie", "random_zombie_clear"], goal: 1, pts: 25, coins: 150 },
  { id: "d_loot",    icon: "px:box",     title: "拾取 2 個寶箱或醫療包", eventKeys: ["loot_crate", "pickup_med"],                     goal: 2,  pts: 25, coins: 100 },
  { id: "d_npc",     icon: "px:npc",     title: "協助 1 次 NPC 或擊倒真人", eventKeys: ["help_npc", "kill_pvp"],                    goal: 1,  pts: 25, coins: 150 },
];

export const WEEKLY_TASKS = [
  { id: "w_signin",  icon: "px:timer",     title: "本週累積簽到 5 天",     eventKeys: ["daily_signin"],                                  goal: 5,  pts: 25, coins: 400 },
  { id: "w_kills",   icon: "px:skull",     title: "本週擊殺 40 名目標",    eventKeys: ["kill_zombie", "kill_mob", "kill_pvp"],           goal: 40, pts: 25, coins: 500 },
  { id: "w_dungeon", icon: "px:sword",     title: "本週參與 5 次副本作戰", eventKeys: ["clear_tower", "clear_boss", "clear_airdrop", "enter_extraction", "enter_fixed_zombie", "random_zombie_clear"], goal: 5, pts: 25, coins: 600 },
  { id: "w_zombie",  icon: "px:biohazard", title: "本週參與 3 次喪屍據點", eventKeys: ["enter_fixed_zombie", "random_zombie_clear"],     goal: 3,  pts: 25, coins: 550 },
  { id: "w_npc",     icon: "px:sparkle",   title: "本週協助 3 次野外 NPC", eventKeys: ["help_npc"],                                      goal: 3,  pts: 25, coins: 450 },
];

const DAILY_MILESTONES = {
  50:  { coins: 300, items: [{ id: "med", qty: 1, label: "急救針劑x1" }, { id: "plate", qty: 1, label: "抗彈板x1" }] },
  100: { coins: 600, items: [{ id: "dungeonKey", qty: 1, label: "初階鑰匙x1" }], parts: 2 },
};

const WEEKLY_MILESTONES = {
  50:  { coins: 1200, items: [{ id: "hellKey", qty: 1, label: "高階鑰匙x1" }], bpTier: "t2" },
  100: { coins: 2500, items: [{ id: "hellKey", qty: 2, label: "高階鑰匙x2" }], techStones: 2, bpTier: "t3" },
};

let deps = null;
let activeTab = "daily";

function getTaiwanDateKey(now = Date.now()) {
  const d = new Date(now + TZ_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function getTaiwanWeekKey(now = Date.now()) {
  const d = new Date(now + TZ_OFFSET_MS);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(d.getTime() - dow * 86400000);
  return `${monday.getUTCFullYear()}-W${String(monday.getUTCMonth() + 1).padStart(2, "0")}${String(monday.getUTCDate()).padStart(2, "0")}`;
}

export function getMedalMeta(medalId) {
  if (!medalId) return null;
  return MEDAL_MAP.get(String(medalId)) || null;
}

export function computeMedalPerks(state) {
  const empty = {
    pvpCoinBonus: 0, reloadSpeedBonus: 0, zombieDmgBonus: 0, toxinResist: 0,
    mobDmgBonus: 0, npcSellBonus: 0, npcQuestBonus: 0, riotMaxHpBonus: 0,
    bossDmgBonus: 0, extraPartChance: 0, bagWeightBonus: 0, nestBonus: 0,
    randomZombieBonus: 0, medHealBonus: 0,
  };
  if (!state) return empty;
  const meta = getMedalMeta(state.equippedMedal);
  const perks = meta?.perk ? { ...empty, ...meta.perk } : empty;
  state.medalPerks = perks;
  return perks;
}

export function ensureMissionsState(state, now = Date.now()) {
  if (!state) return null;
  const dayKey = getTaiwanDateKey(now);
  const weekKey = getTaiwanWeekKey(now);

  if (!state.missions || typeof state.missions !== "object") {
    try {
      const raw = localStorage.getItem(LOCAL_MISSIONS_KEY);
      if (raw) state.missions = JSON.parse(raw);
    } catch (_) {}
  }
  if (!state.missions || typeof state.missions !== "object") state.missions = {};

  if (!state.missions.daily || state.missions.daily.date !== dayKey) {
    state.missions.daily = {
      date: dayKey,
      progress: 0,
      counts: {},
      claimedTasks: {},
      claimed50: false,
      claimed100: false,
    };
  }
  if (!state.missions.weekly || state.missions.weekly.week !== weekKey) {
    state.missions.weekly = {
      week: weekKey,
      progress: 0,
      counts: {},
      claimedTasks: {},
      claimed50: false,
      claimed100: false,
    };
  }
  if (!state.missions.achievements || typeof state.missions.achievements !== "object") {
    state.missions.achievements = {};
  }
  ACHIEVEMENT_DEFS.forEach((a) => {
    const cur = state.missions.achievements[a.id];
    if (!cur || typeof cur !== "object") {
      state.missions.achievements[a.id] = { count: 0, claimedTierIdx: -1 };
    } else {
      cur.count = Math.max(0, Math.floor(Number(cur.count || 0)));
      cur.claimedTierIdx = Number.isFinite(cur.claimedTierIdx) ? cur.claimedTierIdx : -1;
    }
  });

  if (!Array.isArray(state.ownedMedals)) state.ownedMedals = [];
  if (typeof state.equippedMedal !== "string") state.equippedMedal = "";
  if (state.equippedMedal && !state.ownedMedals.includes(state.equippedMedal) && !state.devTestMode) {
    state.equippedMedal = "";
  }
  computeMedalPerks(state);
  return state.missions;
}

function saveMissionsBackup(state) {
  if (!state?.missions) return;
  try { localStorage.setItem(LOCAL_MISSIONS_KEY, JSON.stringify(state.missions)); } catch (_) {}
}

export function recordMissionProgress(state, eventKey, amount = 1) {
  if (!state || !eventKey || amount <= 0) return;
  const m = ensureMissionsState(state, deps?.now?.() || Date.now());
  const add = Math.max(1, Math.floor(Number(amount) || 1));

  // 1) 更新日任務與週任務進度
  DAILY_TASKS.forEach((tk) => {
    if (tk.eventKeys.includes(eventKey)) {
      m.daily.counts[tk.id] = Math.min(tk.goal, Number(m.daily.counts[tk.id] || 0) + add);
    }
  });
  WEEKLY_TASKS.forEach((tk) => {
    if (tk.eventKeys.includes(eventKey)) {
      m.weekly.counts[tk.id] = Math.min(tk.goal, Number(m.weekly.counts[tk.id] || 0) + add);
    }
  });

  // 2) 更新對應成就累計次數
  if (m.achievements[eventKey]) {
    m.achievements[eventKey].count += add;
  }

  saveMissionsBackup(state);
  updateMissionBadgeDom(state);
  recordGuildMissionProgress(state, eventKey, add);
}

export function hasClaimableMissionReward(state) {
  if (!state) return false;
  const m = ensureMissionsState(state, deps?.now?.() || Date.now());
  const daily = ensureDailyReset(state);
  if (!daily.signedIn) return true;

  for (const tk of DAILY_TASKS) {
    if (!tk.isSignIn && !m.daily.claimedTasks[tk.id] && Number(m.daily.counts[tk.id] || 0) >= tk.goal) return true;
  }
  if ((m.daily.progress >= 50 && !m.daily.claimed50) || (m.daily.progress >= 100 && !m.daily.claimed100)) return true;

  for (const tk of WEEKLY_TASKS) {
    if (!m.weekly.claimedTasks[tk.id] && Number(m.weekly.counts[tk.id] || 0) >= tk.goal) return true;
  }
  if ((m.weekly.progress >= 50 && !m.weekly.claimed50) || (m.weekly.progress >= 100 && !m.weekly.claimed100)) return true;

  for (const a of ACHIEVEMENT_DEFS) {
    const rec = m.achievements[a.id];
    const nextIdx = (rec?.claimedTierIdx ?? -1) + 1;
    if (nextIdx < ACHIEVEMENT_TIERS.length && (rec?.count || 0) >= ACHIEVEMENT_TIERS[nextIdx]) return true;
  }
  return false;
}

export function updateMissionBadgeDom(state = deps?.getState?.()) {
  const dot = $("mission-badge");
  if (!dot || !state) return;
  dot.classList.toggle("hidden", !hasClaimableMissionReward(state));
}

export function claimDailySignIn(state = deps?.getState?.()) {
  if (!state) return false;
  const daily = ensureDailyReset(state);
  const m = ensureMissionsState(state, deps?.now?.() || Date.now());
  if (daily.signedIn && m.daily.claimedTasks.d_signin) {
    deps?.showToast?.("今日已完成簽到！", 1500);
    return false;
  }
  daily.signedIn = true;
  m.daily.counts.d_signin = 1;
  m.daily.claimedTasks.d_signin = true;
  m.daily.progress = Math.min(100, Number(m.daily.progress || 0) + 25);
  m.weekly.counts.w_signin = Math.min(5, Number(m.weekly.counts.w_signin || 0) + 1);
  if (!state.devTestMode) state.coins = (state.coins || 0) + DAILY_SIGNIN_REWARD_COINS;

  deps?.captureAcLedger?.();
  saveMissionsBackup(state);
  deps?.playTone?.("loot");
  deps?.showToast?.(`每日簽到成功！+${DAILY_SIGNIN_REWARD_COINS} 戰爭信用 · 日任務進度值 +25`, 2400);
  renderMissionsModal();
  updateMissionBadgeDom(state);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
  return true;
}

function claimTaskReward(period, taskDef) {
  const st = deps?.getState?.();
  if (!st || !taskDef) return;
  if (taskDef.isSignIn) {
    claimDailySignIn(st);
    return;
  }
  const m = ensureMissionsState(st, deps?.now?.() || Date.now());
  const bucket = period === "weekly" ? m.weekly : m.daily;
  if (bucket.claimedTasks[taskDef.id]) return;
  if (Number(bucket.counts[taskDef.id] || 0) < taskDef.goal) {
    deps?.showToast?.("尚未達成任務條件", 1400);
    return;
  }
  bucket.claimedTasks[taskDef.id] = true;
  bucket.progress = Math.min(100, Number(bucket.progress || 0) + taskDef.pts);
  if (!st.devTestMode && taskDef.coins > 0) st.coins = (st.coins || 0) + taskDef.coins;

  deps?.captureAcLedger?.();
  saveMissionsBackup(st);
  deps?.playTone?.("loot");
  deps?.showToast?.(`任務完成！+${taskDef.coins} 幣 · ${period === "weekly" ? "週" : "日"}進度值 +${taskDef.pts}`, 2000);
  renderMissionsModal();
  updateMissionBadgeDom(st);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
}

function claimMilestoneReward(period, threshold) {
  const st = deps?.getState?.();
  if (!st) return;
  const m = ensureMissionsState(st, deps?.now?.() || Date.now());
  const bucket = period === "weekly" ? m.weekly : m.daily;
  const flagKey = threshold === 100 ? "claimed100" : "claimed50";
  if (bucket[flagKey]) return;
  if (Number(bucket.progress || 0) < threshold) {
    deps?.showToast?.(`進度值需達 ${threshold} 才可領取`, 1400);
    return;
  }
  const reward = (period === "weekly" ? WEEKLY_MILESTONES : DAILY_MILESTONES)[threshold];
  if (!reward) return;

  bucket[flagKey] = true;
  const tags = [];
  if (!st.devTestMode && reward.coins > 0) {
    st.coins = (st.coins || 0) + reward.coins;
    tags.push(`+${reward.coins}幣`);
  }
  if (Array.isArray(reward.items)) {
    st.inv = st.inv || {};
    reward.items.forEach((it) => {
      st.inv[it.id] = (st.inv[it.id] || 0) + it.qty;
      tags.push(it.label);
    });
  }
  if (reward.parts && deps?.grantRandomCraftParts) {
    const pts = deps.grantRandomCraftParts(st, reward.parts, 3, 1);
    if (pts?.length) tags.push(...pts);
  }
  if (reward.bpTier) {
    st.tierBlueprints = st.tierBlueprints || { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0 };
    st.tierBlueprints[reward.bpTier] = (st.tierBlueprints[reward.bpTier] || 0) + 1;
    tags.push(`${reward.bpTier.toUpperCase()}藍圖x1`);
  }
  if (reward.techStones) {
    st.techStones = (st.techStones || 0) + reward.techStones;
    tags.push(`祕石x${reward.techStones}`);
  }

  deps?.captureAcLedger?.();
  saveMissionsBackup(st);
  deps?.playTone?.("loot");
  deps?.showToast?.(`領取 ${period === "weekly" ? "週" : "日"}進度 ${threshold} 寶箱：${tags.join(" · ")}`, 2800);
  renderMissionsModal();
  updateMissionBadgeDom(st);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
}

function claimAchievementTier(achDef) {
  const st = deps?.getState?.();
  if (!st || !achDef) return;
  const m = ensureMissionsState(st, deps?.now?.() || Date.now());
  const rec = m.achievements[achDef.id];
  const nextIdx = (rec?.claimedTierIdx ?? -1) + 1;
  if (nextIdx >= ACHIEVEMENT_TIERS.length) return;
  const targetCnt = ACHIEVEMENT_TIERS[nextIdx];
  if ((rec?.count || 0) < targetCnt) {
    deps?.showToast?.(`尚未達成 ${targetCnt.toLocaleString()} 次條件`, 1400);
    return;
  }

  rec.claimedTierIdx = nextIdx;
  const coinBonus = ACHIEVEMENT_TIER_COINS[nextIdx] || 150;
  if (!st.devTestMode) st.coins = (st.coins || 0) + coinBonus;

  let unlockedMedal = null;
  if (targetCnt === 1000 && achDef.medal1000) {
    unlockedMedal = getMedalMeta(achDef.medal1000);
  } else if (targetCnt === 100000 && achDef.medal100k) {
    unlockedMedal = getMedalMeta(achDef.medal100k);
  }
  if (unlockedMedal) {
    if (!st.ownedMedals.includes(unlockedMedal.id)) st.ownedMedals.push(unlockedMedal.id);
    if (!st.equippedMedal) {
      st.equippedMedal = unlockedMedal.id;
      computeMedalPerks(st);
    }
  }

  deps?.captureAcLedger?.();
  saveMissionsBackup(st);
  deps?.playTone?.("loot");
  deps?.showToast?.(
    unlockedMedal
      ? `達成【${achDef.title} ${targetCnt.toLocaleString()}】！+${coinBonus.toLocaleString()} 幣 ＋ 解鎖勳章「${unlockedMedal.name}」（可至衣櫃配戴）`
      : `領取成就【${achDef.title} ${targetCnt.toLocaleString()}】：+${coinBonus.toLocaleString()} 戰爭信用`,
    3200
  );
  renderMissionsModal();
  updateMissionBadgeDom(st);
  deps?.updateHudDom?.();
  deps?.syncSelf?.(true);
}

export function initMissionsUi(options) {
  deps = options;
  document.querySelectorAll("#mission-tabs [data-mission-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeTab = btn.dataset.missionTab || "daily";
      renderMissionsModal();
    });
  });
}

export function openMissionsModal(tab = null) {
  if (tab) activeTab = tab;
  renderMissionsModal();
  deps?.openModal?.("modal-missions");
}

function renderProgressCardHtml(period, bucket) {
  const prog = Math.min(100, Number(bucket.progress || 0));
  const can50 = prog >= 50 && !bucket.claimed50;
  const can100 = prog >= 100 && !bucket.claimed100;
  const label = period === "weekly" ? "週戰備進度值" : "日戰備進度值";
  const r50Txt = period === "weekly" ? "+1200幣 / 高階鑰匙 / T2藍圖" : "+300幣 / 急救針 / 抗彈板";
  const r100Txt = period === "weekly" ? "+2500幣 / 高階鑰匙x2 / 祕石x2" : "+600幣 / 初階鑰匙 / 零件x2";
  const chkIc = pxIconHtml("check", 13);
  const boxIc = pxIconHtml("box", 13);
  const lockIc = pxIconHtml("lock", 13);
  return `
    <div class="stats-box" style="margin:0 0 10px 0;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <b>${pxIconHtml("bolt", 14)} ${label}</b>
        <b style="color:#2ef2b8;">${prog} / 100</b>
      </div>
      <div style="height:9px;border-radius:999px;background:rgba(148,163,184,0.22);overflow:hidden;margin-bottom:8px;">
        <div style="height:100%;width:${prog}%;background:linear-gradient(90deg,#38bdf8,#2ef2b8);transition:width 0.2s;"></div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button type="button" class="btn-mini ${can50 ? "gold" : ""} js-ms-claim" data-period="${period}" data-th="50" ${bucket.claimed50 || prog < 50 ? "disabled" : ""} style="padding:7px 6px;">
          ${bucket.claimed50 ? `${chkIc} 50 進度已領` : (can50 ? `${boxIc} 領取 50 進度` : `${lockIc} 50 進度寶箱`)}
          <div style="font-size:9.5px;opacity:0.85;margin-top:2px;">${r50Txt}</div>
        </button>
        <button type="button" class="btn-mini ${can100 ? "gold" : ""} js-ms-claim" data-period="${period}" data-th="100" ${bucket.claimed100 || prog < 100 ? "disabled" : ""} style="padding:7px 6px;">
          ${bucket.claimed100 ? `${chkIc} 100 進度已領` : (can100 ? `${boxIc} 領取 100 進度` : `${lockIc} 100 進度寶箱`)}
          <div style="font-size:9.5px;opacity:0.85;margin-top:2px;">${r100Txt}</div>
        </button>
      </div>
    </div>`;
}

export function renderMissionsModal() {
  const st = deps?.getState?.();
  const body = $("missions-body");
  if (!st || !body) return;
  const m = ensureMissionsState(st, deps?.now?.() || Date.now());
  const dailyReset = ensureDailyReset(st);

  document.querySelectorAll("#mission-tabs [data-mission-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.missionTab === activeTab);
  });

  const coinIc = pxIconHtml("coin", 12);
  const boltIc = pxIconHtml("bolt", 12);
  const chkIc = pxIconHtml("check", 12);

  if (activeTab === "daily" || activeTab === "weekly") {
    const isWeekly = activeTab === "weekly";
    const tasks = isWeekly ? WEEKLY_TASKS : DAILY_TASKS;
    const bucket = isWeekly ? m.weekly : m.daily;

    let html = renderProgressCardHtml(activeTab, bucket);
    html += `<div class="shop-list">`;
    tasks.forEach((tk, idx) => {
      const doneCnt = tk.isSignIn ? (dailyReset.signedIn ? 1 : 0) : Math.min(tk.goal, Number(bucket.counts[tk.id] || 0));
      const claimed = tk.isSignIn ? Boolean(dailyReset.signedIn && bucket.claimedTasks[tk.id]) : Boolean(bucket.claimedTasks[tk.id]);
      const ready = tk.isSignIn ? !claimed : (!claimed && doneCnt >= tk.goal);
      const tkIc = pxIconHtml(iconKey(tk.icon, "flag"), 14);
      html += `
        <div class="shop-item" style="${ready ? "border-color:rgba(250,204,21,0.65);" : ""}">
          <div class="shop-item-info">
            <b>${tkIc} ${escHtml(tk.title)}</b>（${doneCnt}/${tk.goal}）
            <div class="muted">獎勵：${coinIc} +${tk.coins} 戰爭信用 · ${boltIc} 進度值 +${tk.pts}</div>
          </div>
          <button type="button" class="btn-mini ${ready ? "gold" : ""} js-task-claim" data-idx="${idx}" ${!ready ? "disabled" : ""}>
            ${claimed ? `${chkIc} 已領取` : (tk.isSignIn ? `${pxIconHtml("clock", 12)} 立即簽到` : (ready ? "領取獎勵" : "進行中"))}
          </button>
        </div>`;
    });
    html += `</div>`;
    body.innerHTML = html;

    body.querySelectorAll(".js-ms-claim").forEach((btn) => {
      btn.addEventListener("click", () => claimMilestoneReward(btn.dataset.period, Number(btn.dataset.th)));
    });
    body.querySelectorAll(".js-task-claim").forEach((btn) => {
      btn.addEventListener("click", () => claimTaskReward(activeTab, tasks[Number(btn.dataset.idx)]));
    });
    return;
  }

  // 成就分頁（10 大成就階梯 10 → 50 → 100 → 500 → 1000(勳章) → 5000 → 10000 → 50000 → 100000(傳奇勳章)）
  const eqMedal = getMedalMeta(st.equippedMedal);
  const medalIc = pxIconHtml("medal", 14);
  const crownIc = pxIconHtml("crown", 13);
  let html = `
    <div class="stats-box" style="margin:0 0 10px 0;">
      <div>${medalIc} 目前配戴勳章：<b>${eqMedal ? `${pxIconHtml(iconKey(eqMedal.icon, "medal"), 14)} ${escHtml(eqMedal.name)}（${escHtml(eqMedal.desc)}）` : "尚未配戴（請至包包 → 服飾衣櫃裝備）"}</b></div>
      <div class="muted" style="margin-top:3px;">達成 <b>1,000 次</b> 解鎖初階勳章，達成 <b>100,000 次</b> 解鎖傳奇勳章；勳章會顯示於 PvP 頭頂與擊殺嘲諷！</div>
    </div>
    <div class="shop-list">`;

  ACHIEVEMENT_DEFS.forEach((a, idx) => {
    const rec = m.achievements[a.id] || { count: 0, claimedTierIdx: -1 };
    const nextIdx = rec.claimedTierIdx + 1;
    const allDone = nextIdx >= ACHIEVEMENT_TIERS.length;
    const target = allDone ? ACHIEVEMENT_TIERS[ACHIEVEMENT_TIERS.length - 1] : ACHIEVEMENT_TIERS[nextIdx];
    const coins = allDone ? 0 : ACHIEVEMENT_TIER_COINS[nextIdx];
    const ready = !allDone && rec.count >= target;
    const m1 = getMedalMeta(a.medal1000);
    const m2 = getMedalMeta(a.medal100k);
    const medalTag = target === 1000 && m1
      ? ` ＋ ${pxIconHtml(iconKey(m1.icon, "medal"), 12)} ${escHtml(m1.name)}`
      : (target === 100000 && m2 ? ` ＋ ${pxIconHtml(iconKey(m2.icon, "medal"), 12)} ${escHtml(m2.name)}` : "");

    html += `
      <div class="shop-item" style="${ready ? "border-color:rgba(250,204,21,0.75);" : ""}">
        <div class="shop-item-info">
          <b>${pxIconHtml(iconKey(a.icon, "trophy"), 14)} ${escHtml(a.title)}</b>（${rec.count.toLocaleString()} / ${target.toLocaleString()}）
          <div class="muted">${escHtml(a.desc)}</div>
          <div class="muted" style="color:${ready ? "#fde68a" : "#94a3b8"};">
            ${allDone ? `${crownIc} 全階梯成就已完成！` : `本階獎勵：${coinIc} +${coins.toLocaleString()} 幣${medalTag}`}
          </div>
        </div>
        <button type="button" class="btn-mini ${ready ? "gold" : ""} js-ach-claim" data-idx="${idx}" ${!ready ? "disabled" : ""}>
          ${allDone ? `${crownIc} 已滿階` : (ready ? "領取獎勵" : `${Math.min(99, Math.floor((rec.count / Math.max(1, target)) * 100))}%`)}
        </button>
      </div>`;
  });
  html += `</div>`;
  body.innerHTML = html;

  body.querySelectorAll(".js-ach-claim").forEach((btn) => {
    btn.addEventListener("click", () => claimAchievementTier(ACHIEVEMENT_DEFS[Number(btn.dataset.idx)]));
  });
}
