// ==========================================================
// GLOBAL AR HUNT V12 - Chen 測試者面板、新手漏斗報表與載具／道路演練快照模組 (dev_tools.js)
// 1. 管理測試者全權限模式（無限備彈、全槍械配件與服飾解鎖、無敵模式），關閉即還原原存檔
// 2. 全面移除 Emoji 改由 pixel_icons.js?v=12.0 繪製原創像素圖示，並補上漏斗報表欄位 escHtml 防呆
// 3. 合併測試載具雙還原函式共用邏輯，修復 restoreTestVehicleSession 漏還原 deaths 的問題
// 4. 完整保留近 7 日新手漏斗報表、測試載具與測試道路委託的狀態備份與結束還原
// ==========================================================
import { $, escHtml } from "./utils.js?v=12.0";
import { playTone } from "./audio.js?v=12.0";
import { DEFAULT_APPEARANCE } from "./sprites.js?v=12.0";
import { spawnArmoredVehicle, clearTestVehicles } from "./dungeon.js?v=12.0";
import { ensureApparelState } from "./bag_ui.js?v=12.0";
import { fetchFunnelReport } from "./analytics.js?v=12.0";
import {
  state, nowMs, MAX_HP, MAX_ARMOR_HP, RIOT_MAX_HP, FORCE_PROTECT_MS, HELMET_TIERS,
  getSlotWeapon, clearReloadState, createVitalsSnapshot, applyVitalsSnapshot,
  ensureCraftPartsObj, ensureTierBlueprints,
} from "./state.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const DEV_BAG_PRESETS = [
  { tier: 1, maxWeight: 35, label: "T1 基礎腰包 (35kg)" },
  { tier: 2, maxWeight: 50, label: "T2 突擊包 (50kg)" },
  { tier: 3, maxWeight: 68, label: "T3 行軍包 (68kg)" },
  { tier: 4, maxWeight: 88, label: "T4 遠征囊 (88kg)" },
  { tier: 5, maxWeight: 105, label: "T5 外骨骼囊 (105kg)" },
];

const DEV_ARMOR_PRESETS = [
  { level: 0, maxHp: 0, label: "無防彈衣 (0)" },
  { level: 1, maxHp: 140, label: "T1 戰術外套 (140)" },
  { level: 2, maxHp: 200, label: "T2 克維拉背心 (200)" },
  { level: 3, maxHp: 330, label: "T4 防爆重甲 (330)" },
  { level: 4, maxHp: 420, label: "T5 外骨骼重甲 (420)" },
];

let deps = {
  getDb: () => null,
  getFb: () => null,
  showToast: () => {},
  updateHudDom: () => {},
  syncSelf: () => {},
  syncDistanceWheelPanel: () => {},
  renderWeaponStrip: () => {},
  closeAllModals: () => {},
  captureAcLedger: () => {},
};

export function initDevTools(options = {}) {
  deps = { ...deps, ...options };
}

export function captureTestVehicleSnapshot() {
  if (!state.testVehicleSnapshot) {
    state.testVehicleSnapshot = { ...createVitalsSnapshot(), deaths: state.deaths };
  }
}

function finalizeTestVehicleRestore(toastMsg, toastMs, shouldSync) {
  state.deadUntil = 0;
  state.firing = false;
  state.riotActive = false;
  state.ironSightActive = false;
  state.lastDamagedAt = 0;
  state.hpRegenActive = false;
  $("death-overlay")?.classList.add("hidden");
  playTone("loot");
  deps.showToast(toastMsg, toastMs);
  deps.updateHudDom();
  if (shouldSync) deps.syncSelf(true);
}

export function restoreTestVehicleSnapshot(reason = "測試載具結束") {
  clearTestVehicles();
  const s = state.testVehicleSnapshot;
  if (!s) return;
  applyVitalsSnapshot(s);
  if (typeof s.deaths === "number") state.deaths = s.deaths;
  state.testVehicleSnapshot = null;
  finalizeTestVehicleRestore(
    `[測試] ${reason}：已立即回復測試前血量、護甲、護盾、彈藥與消耗品`,
    2600,
    false
  );
}

export function restoreTestVehicleSession(won = false) {
  clearTestVehicles();
  const s = state.testVehicleSnapshot;
  if (s) {
    applyVitalsSnapshot(s);
    if (typeof s.deaths === "number") state.deaths = s.deaths;
    state.testVehicleSnapshot = null;
  } else {
    state.hp = MAX_HP;
    state.armorHp = state.maxArmorHp || MAX_ARMOR_HP;
  }
  finalizeTestVehicleRestore(
    won
      ? "[測試] 測試載具已擊毀：血甲、護盾、彈藥與消耗品已 100% 回復"
      : "[測試] 測試載具演練結束（陣亡）：已立即復活並回復測試前所有狀態",
    2800,
    true
  );
}

export function captureTestRoadSnapshot() {
  if (!state.testRoadSnapshot) {
    state.testRoadSnapshot = {
      ...createVitalsSnapshot(),
      coins: state.coins, points: state.points, kills: state.kills, deaths: state.deaths,
      mobilePoints: state.mobilePoints, mobileKills: state.mobileKills,
      pcPoints: state.pcPoints, pcKills: state.pcKills,
    };
  }
}

export function restoreTestRoadSnapshot(completed = true) {
  const s = state.testRoadSnapshot;
  if (s) {
    applyVitalsSnapshot(s);
    state.coins = s.coins; state.points = s.points; state.kills = s.kills; state.deaths = s.deaths;
    state.mobilePoints = s.mobilePoints ?? state.mobilePoints;
    state.mobileKills = s.mobileKills ?? state.mobileKills;
    state.pcPoints = s.pcPoints ?? state.pcPoints;
    state.pcKills = s.pcKills ?? state.pcKills;
    state.testRoadSnapshot = null;
  }
  state.forcedShieldUntil = Math.max(state.forcedShieldUntil || 0, nowMs() + FORCE_PROTECT_MS);
  state.lastDamagedAt = 0; state.hpRegenActive = false;
  playTone("loot");
  deps.showToast(
    completed
      ? "[測試] 測試道路委託完成：已移除測試 NPC 並 100% 回復彈藥、道具與血甲（附 5 秒保護）"
      : "[測試] 測試道路委託已結束：已移除測試 NPC 並回復所有測試前狀態",
    2800
  );
  deps.updateHudDom();
  deps.syncSelf(true);
}

export function enterDevTestMode() {
  if (state.devTestMode) return;
  ensureApparelState(state);
  state.devBackupSnapshot = {
    coins: state.coins, points: state.points, ...createVitalsSnapshot(),
    mobilePoints: state.mobilePoints, mobileKills: state.mobileKills,
    pcPoints: state.pcPoints, pcKills: state.pcKills,
    bagTier: state.bagTier, maxBagWeight: state.maxBagWeight, hasRiotShield: state.hasRiotShield,
    ownedWeapons: state.ownedWeapons.slice(), loadoutIds: state.loadoutIds.slice(),
    equippedMods: JSON.parse(JSON.stringify(state.equippedMods || {})), ownedMods: state.ownedMods.slice(),
    ownedApparel: state.ownedApparel.slice(), equippedApparel: { ...state.equippedApparel },
    appearance: JSON.parse(JSON.stringify(state.appearance || DEFAULT_APPEARANCE)),
    revives: state.revives, techStones: state.techStones,
    craftParts: { ...ensureCraftPartsObj() }, tierBlueprints: { ...ensureTierBlueprints() },
    brokenBlueprints: state.brokenBlueprints,
  };
  state.devTestMode = true;
  for (let i = 0; i < 3; i++) {
    const sw = getSlotWeapon(i);
    if (sw) state.ammo[i] = sw.mag;
  }
  state.riotHp = RIOT_MAX_HP; state.riotBrokenUntil = 0;
  if (typeof state.gasFilterPct === "number") state.gasFilterPct = 100;
  deps.showToast("[測試] 測試者模式已開啟：備彈無限、全槍械配件與全服飾防具已解鎖", 2400);
}

export function exitDevTestMode(silent = false) {
  if (!state.devTestMode) return;
  state.devTestMode = false; state.devGodMode = false;
  clearReloadState();
  const b = state.devBackupSnapshot;
  if (b) {
    state.coins = b.coins; state.points = b.points; applyVitalsSnapshot(b);
    state.mobilePoints = b.mobilePoints ?? state.mobilePoints;
    state.mobileKills = b.mobileKills ?? state.mobileKills;
    state.pcPoints = b.pcPoints ?? state.pcPoints;
    state.pcKills = b.pcKills ?? state.pcKills;
    state.bagTier = b.bagTier; state.maxBagWeight = b.maxBagWeight; state.hasRiotShield = b.hasRiotShield;
    state.ownedWeapons = b.ownedWeapons.slice(); state.loadoutIds = b.loadoutIds.slice();
    state.equippedMods = JSON.parse(JSON.stringify(b.equippedMods || {})); state.ownedMods = b.ownedMods.slice();
    if (Array.isArray(b.ownedApparel)) state.ownedApparel = b.ownedApparel.slice();
    if (b.equippedApparel) state.equippedApparel = { ...b.equippedApparel };
    if (b.appearance) state.appearance = JSON.parse(JSON.stringify(b.appearance));
    state.revives = b.revives; state.techStones = b.techStones;
    state.craftParts = { ...b.craftParts }; state.tierBlueprints = { ...b.tierBlueprints };
    state.brokenBlueprints = b.brokenBlueprints;
    state.devBackupSnapshot = null;
  }
  state.weaponIdx = 0; state.ironSightActive = false;
  deps.captureAcLedger();
  if (!silent) deps.showToast("[測試] 測試者模式已關閉：所有信用、榮譽、服飾與裝備已恢復原樣", 2400);
}

async function loadChenFunnelReport(box) {
  if (!box) return;
  box.classList.remove("hidden");
  box.innerHTML = `<div class="muted">${pxIconHtml("chart", 12)} 正在讀取近 7 日新手漏斗資料…</div>`;
  const res = await fetchFunnelReport(deps.getDb(), deps.getFb(), 7);
  if (!res.ok) {
    box.innerHTML = `<div style="color:#fca5a5;">${pxIconHtml("warn", 12)} 無法讀取報表：${escHtml(res.error || "未知錯誤")}</div>`;
    return;
  }
  const base = Math.max(1, res.counts.lobby_open);
  const pct = (n) => `${Math.round((n / base) * 100)}%`;
  const brTxt = Object.entries(res.byBrowser)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}:${v}`)
    .join(" / ") || "無";
  const osTxt = Object.entries(res.byOs)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}:${v}`)
    .join(" / ") || "無";

  box.innerHTML = `
    <div style="font-weight:800;color:#7dd3fc;margin-bottom:4px;">${pxIconHtml("chart", 12)} 近 ${res.days} 日新手漏斗（共 ${res.total} 人次）</div>
    <div style="display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-size:11.5px;">
      <span>1. 開啟大廳</span><b>${res.counts.lobby_open} (100%)</b>
      <span>2. 通過 GPS 檢測</span><b>${res.counts.gps_passed} (${pct(res.counts.gps_passed)})</b>
      <span>3. 成功進入戰場</span><b>${res.counts.battle_enter} (${pct(res.counts.battle_enter)})</b>
      <span>4. 開出第一槍</span><b>${res.counts.first_shot} (${pct(res.counts.first_shot)})</b>
      <span>5. 遊玩滿 3 分鐘</span><b>${res.counts.stay_3min} (${pct(res.counts.stay_3min)})</b>
    </div>
    <div class="muted" style="margin-top:6px;font-size:11px;line-height:1.4;">
      <div>${pxIconHtml("warn", 11)} 內建瀏覽器 (脆/IG/FB/LINE)：<b>${res.webViewCount}</b> 人（其中進戰場 ${res.webViewEntered} 人）</div>
      <div>${pxIconHtml("globe", 11)} 瀏覽器分佈：${escHtml(brTxt)}</div>
      <div>${pxIconHtml("phone", 11)} 裝置分佈：${escHtml(osTxt)}</div>
    </div>
  `;
}

export function setupChenTesterPanel() {
  const panel = $("dev-chen-panel");
  if (!panel) return;
  panel.classList.toggle("hidden", !state.isDevChen);
  if (!state.isDevChen) return;
  const curArmorLvl = state.maxArmorHp >= 420 ? 4 : (state.maxArmorHp >= 330 ? 3 : (state.maxArmorHp >= 200 ? 2 : (state.maxArmorHp >= 140 ? 1 : 0)));

  panel.innerHTML = `
    <div style="color:#fde047;font-weight:800;margin-bottom:4px;">${pxIconHtml("wrench", 13)} Chen 測試者模式（關閉即全數還原原存檔）</div>
    <label class="toggle-row" style="padding:4px 0;"><span>開啟全權限（無限備彈/全槍械配件與全服飾解鎖）</span><input id="chk-chen-test-mode" type="checkbox" ${state.devTestMode ? "checked" : ""} /></label>
    ${state.devTestMode ? `
      <label class="toggle-row" style="padding:4px 0;"><span>${pxIconHtml("sparkle", 12)} 無敵模式（不受到任何傷害）</span><input id="chk-chen-god-mode" type="checkbox" ${state.devGodMode ? "checked" : ""} /></label>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0;font-size:11.5px;">
        <label>${pxIconHtml("bag", 12)} 背包等級<select id="sel-chen-bag" class="mini-select" style="width:100%;margin-top:2px;">${DEV_BAG_PRESETS.map((b) => `<option value="${b.tier}" ${state.bagTier === b.tier ? "selected" : ""}>${escHtml(b.label)}</option>`).join("")}</select></label>
        <label>${pxIconHtml("helmet", 12)} 頭盔等級<select id="sel-chen-helmet" class="mini-select" style="width:100%;margin-top:2px;"><option value="0" ${state.helmetTier === 0 ? "selected" : ""}>無頭盔</option><option value="1" ${state.helmetTier === 1 ? "selected" : ""}>T1 (60)</option><option value="2" ${state.helmetTier === 2 ? "selected" : ""}>T2 (100)</option><option value="3" ${state.helmetTier === 3 ? "selected" : ""}>T3 (150)</option></select></label>
        <label style="grid-column:1/-1;">${pxIconHtml("armor", 12)} 防彈衣等級<select id="sel-chen-armor" class="mini-select" style="width:100%;margin-top:2px;">${DEV_ARMOR_PRESETS.map((a) => `<option value="${a.level}" ${curArmorLvl === a.level ? "selected" : ""}>${escHtml(a.label)}</option>`).join("")}</select></label>
      </div>` : ""}
    <div class="dg-tool-row" style="margin:4px 0 6px 0;">
      <button type="button" class="btn-mini" id="btn-chen-spawn-pickup">${pxIconHtml("vehicle", 12)} 武裝皮卡</button>
      <button type="button" class="btn-mini" id="btn-chen-spawn-ugv">${pxIconHtml("ugv", 12)} 無人戰車</button>
      <button type="button" class="btn-mini" id="btn-chen-spawn-humvee">${pxIconHtml("vehicle", 12)} 悍馬車</button>
      <button type="button" class="btn-mini accent" id="btn-chen-spawn-apc">${pxIconHtml("apc", 12)} 裝甲車</button>
      <button type="button" class="btn-mini accent" id="btn-chen-spawn-ifv">${pxIconHtml("apc", 12)} 機砲步戰車</button>
      <button type="button" class="btn-mini gold" id="btn-chen-spawn-tank">${pxIconHtml("tank", 12)} 主戰坦克</button>
      <button type="button" class="btn-mini gold" id="btn-chen-spawn-heli">${pxIconHtml("heli", 12)} 武裝直升機</button>
    </div>
    <button type="button" class="btn-secondary small-btn" id="btn-chen-funnel-report" style="margin-top:4px;">${pxIconHtml("chart", 12)} 查看近 7 日新手漏斗報表</button>
    <div id="chen-funnel-report" class="hidden" style="margin-top:8px;padding:8px;border-radius:8px;background:rgba(15,23,42,0.75);border:1px solid rgba(56,189,248,0.35);"></div>`;

  panel.querySelector("#chk-chen-test-mode")?.addEventListener("change", (e) => {
    if (e.target.checked) enterDevTestMode(); else exitDevTestMode(false);
    setupChenTesterPanel(); deps.syncDistanceWheelPanel(); deps.renderWeaponStrip(); deps.updateHudDom();
  });
  panel.querySelector("#chk-chen-god-mode")?.addEventListener("change", (e) => {
    state.devGodMode = Boolean(e.target.checked); if (state.devGodMode) state.hp = MAX_HP;
    deps.showToast(state.devGodMode ? "[測試] 已開啟無敵模式（免疫所有傷害）" : "[測試] 已關閉無敵模式", 1500);
    deps.updateHudDom();
  });
  panel.querySelector("#sel-chen-bag")?.addEventListener("change", (e) => {
    const pick = DEV_BAG_PRESETS.find((b) => b.tier === Number(e.target.value)) || DEV_BAG_PRESETS[0];
    state.bagTier = pick.tier; state.maxBagWeight = pick.maxWeight;
    deps.showToast(`[測試] 測試背包已調整為 ${pick.label}`, 1400); deps.updateHudDom();
  });
  panel.querySelector("#sel-chen-helmet")?.addEventListener("change", (e) => {
    const t = Number(e.target.value) || 0;
    if (t <= 0) { state.helmetTier = 0; state.helmetHp = 0; state.helmetMaxHp = 0; }
    else { const hm = HELMET_TIERS[t] || HELMET_TIERS[1]; state.helmetTier = t; state.helmetMaxHp = hm.maxHp; state.helmetHp = hm.maxHp; }
    deps.showToast(`[測試] 測試頭盔已調整為 ${t > 0 ? `T${t}` : "無"}`, 1400); deps.updateHudDom();
  });
  panel.querySelector("#sel-chen-armor")?.addEventListener("change", (e) => {
    const pick = DEV_ARMOR_PRESETS.find((a) => a.level === Number(e.target.value)) || DEV_ARMOR_PRESETS[2];
    state.maxArmorHp = pick.maxHp || MAX_ARMOR_HP; state.armorHp = pick.maxHp;
    deps.showToast(`[測試] 測試防彈衣已調整為 ${pick.label}`, 1400); deps.updateHudDom();
  });

  const bindSpawnVeh = (btnId, kind, distM) => {
    panel.querySelector(btnId)?.addEventListener("click", () => {
      captureTestVehicleSnapshot();
      spawnArmoredVehicle(kind, state.lat, state.lng, state.heading, distM, { isTestEntity: true });
      deps.closeAllModals();
    });
  };
  bindSpawnVeh("#btn-chen-spawn-pickup", "pickup", 22);
  bindSpawnVeh("#btn-chen-spawn-ugv", "ugv", 20);
  bindSpawnVeh("#btn-chen-spawn-humvee", "humvee", 22);
  bindSpawnVeh("#btn-chen-spawn-apc", "apc", 24);
  bindSpawnVeh("#btn-chen-spawn-ifv", "ifv", 26);
  bindSpawnVeh("#btn-chen-spawn-tank", "tank", 28);
  bindSpawnVeh("#btn-chen-spawn-heli", "heli", 32);

  panel.querySelector("#btn-chen-funnel-report")?.addEventListener("click", () => {
    loadChenFunnelReport(panel.querySelector("#chen-funnel-report"));
  });
}
