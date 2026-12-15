// ==========================================================
// GLOBAL AR HUNT v10.5 - 藍牙手把控制、雙分離手把合併、頭手分離瞄準與震動回饋模組 (gamepad.js)
// 1. 原生 Gamepad API 輪詢＋熱插拔偵測，支援 Xbox / PS / Switch Pro / 手機伸縮手把
// 2. 雙分離手把自動合併（Android 同時連左右 Joy-Con 或兩支藍牙小手把時自動融合訊號）＋單手小手把兼容
// 3. 頭手分離瞄準系統：自由指派左／右搖桿控制 3D 槍口與準心偏移（±34% 水平 / ±26% 垂直），L3/R3 一鍵回正
// 4. 內建雙馬達震動回饋（開火、爆頭、受擊、爆炸、換彈完成）
// ==========================================================
import { clamp, normDeg } from "./utils.js?v=9.0";

const STICK_DEADZONE = 0.16;
const TRIGGER_THRESHOLD = 0.35;
const MAX_OFFSET_X = 0.34;
const MAX_OFFSET_Y = 0.26;

let deps = {
  getState: () => null,
  showToast: () => {},
  playTone: null,
  isModalOpen: () => false,
  onFirePress: null,
  onFireHold: null,
  onFireRelease: null,
  onReload: null,
  onCycleWeapon: null,
  onCycleScope: null,
  onRiotHoldStart: null,
  onRiotHoldEnd: null,
  onQuickFrag: null,
  onCycleThrowable: null,
  onUseSupply: null,
  onUseAdrenaline: null,
  onInteract: null,
  onFloorDelta: null,
  onToggleMap: null,
  onToggleMenuOrExitVr: null,
  onStatusChanged: null,
};

const padRuntime = {
  initialized: false,
  connected: false,
  count: 0,
  names: [],
  isSplitDual: false,
  isMiniPad: false,
  prevButtons: new Array(18).fill(false),
  fireHeld: false,
  riotHeld: false,
};

function applyDeadzone(rawVal, dz = STICK_DEADZONE) {
  const v = Number(rawVal) || 0;
  const abs = Math.abs(v);
  if (abs <= dz) return 0;
  const norm = (abs - dz) / (1 - dz);
  return Math.sign(v) * Math.pow(norm, 1.32);
}

function getConnectedGamepads() {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return [];
  const rawList = navigator.getGamepads() || [];
  const list = [];
  for (let i = 0; i < rawList.length; i++) {
    const gp = rawList[i];
    if (gp && gp.connected) list.push(gp);
  }
  return list;
}

function refreshConnectionSummary(pads, silent = false) {
  const count = pads.length;
  const connected = count > 0;
  const names = pads.map((p) => String(p.id || "藍牙手把").replace(/\s*\(.*?\)\s*/g, "").trim() || "藍牙手把");
  const isSplitDual = count >= 2;
  const isMiniPad = connected && !isSplitDual && (pads[0].buttons?.length || 0) < 10;

  const changed =
    padRuntime.connected !== connected ||
    padRuntime.count !== count ||
    padRuntime.isSplitDual !== isSplitDual ||
    padRuntime.isMiniPad !== isMiniPad;

  padRuntime.connected = connected;
  padRuntime.count = count;
  padRuntime.names = names;
  padRuntime.isSplitDual = isSplitDual;
  padRuntime.isMiniPad = isMiniPad;

  const st = deps.getState?.();
  if (st) st.gamepadConnected = connected;

  if (changed) {
    deps.onStatusChanged?.(getGamepadStatus());
    if (!silent) {
      if (connected) {
        const modeNote = isSplitDual
          ? "（雙分離手把已自動合併）"
          : (isMiniPad ? "（單手精簡模式）" : "");
        deps.showToast?.(`🎮 手把已連線：${names[0]}${modeNote}`, 2200);
      } else {
        deps.showToast?.("🎮 藍牙手把已中斷連線", 1800);
      }
    }
  }
}

export function initGamepad(options = {}) {
  deps = { ...deps, ...options };
  if (padRuntime.initialized) return;
  padRuntime.initialized = true;

  window.addEventListener("gamepadconnected", () => {
    refreshConnectionSummary(getConnectedGamepads(), false);
    triggerGamepadRumble("reload");
  });

  window.addEventListener("gamepaddisconnected", () => {
    const pads = getConnectedGamepads();
    if (pads.length === 0) {
      if (padRuntime.fireHeld) {
        padRuntime.fireHeld = false;
        deps.onFireRelease?.();
      }
      if (padRuntime.riotHeld) {
        padRuntime.riotHeld = false;
        deps.onRiotHoldEnd?.();
      }
      padRuntime.prevButtons.fill(false);
    }
    refreshConnectionSummary(pads, false);
  });

  refreshConnectionSummary(getConnectedGamepads(), true);
}

export function getGamepadStatus() {
  return {
    connected: padRuntime.connected,
    count: padRuntime.count,
    names: padRuntime.names.slice(),
    isSplitDual: padRuntime.isSplitDual,
    isMiniPad: padRuntime.isMiniPad,
  };
}

export function resetSplitAim(state = null) {
  const st = state || deps.getState?.();
  if (!st) return;
  st.aimOffsetX = 0;
  st.aimOffsetY = 0;
}

export function triggerGamepadRumble(type = "fire", state = null) {
  const st = state || deps.getState?.();
  if (st && st.gamepadVibrate === false) return;
  const pads = getConnectedGamepads();
  if (pads.length === 0) return;

  const PRESETS = {
    fire:      { duration: 55,  weakMagnitude: 0.35, strongMagnitude: 0.22 },
    headshot:  { duration: 110, weakMagnitude: 0.85, strongMagnitude: 0.55 },
    hit:       { duration: 140, weakMagnitude: 0.50, strongMagnitude: 0.85 },
    explosion: { duration: 260, weakMagnitude: 0.90, strongMagnitude: 1.00 },
    reload:    { duration: 65,  weakMagnitude: 0.40, strongMagnitude: 0.15 },
  };
  const fx = PRESETS[type] || PRESETS.fire;

  for (const gp of pads) {
    try {
      const act = gp.vibrationActuator || (Array.isArray(gp.hapticActuators) ? gp.hapticActuators[0] : null);
      if (act && typeof act.playEffect === "function") {
        act.playEffect("dual-rumble", {
          startDelay: 0,
          duration: fx.duration,
          weakMagnitude: fx.weakMagnitude,
          strongMagnitude: fx.strongMagnitude,
        }).catch(() => {});
      }
    } catch (_) {}
  }
}

// ── 合併多支手把（含雙分離 Joy-Con 與單手小手把）的輸入快照 ──
function readMergedInput(pads) {
  const btns = new Array(18).fill(false);
  const axes = [0, 0, 0, 0];

  if (pads.length === 1 && (pads[0].buttons?.length || 0) < 10) {
    // 單手迷你 VR 小手把精簡映射
    const gp = pads[0];
    const b = gp.buttons || [];
    const ax = gp.axes || [];
    btns[7] = Boolean(b[0]?.pressed || (b[0]?.value || 0) > TRIGGER_THRESHOLD); // 板機/A -> 開火
    btns[2] = Boolean(b[1]?.pressed); // B -> 換彈
    btns[3] = Boolean(b[2]?.pressed); // C -> 切槍
    btns[0] = Boolean(b[3]?.pressed); // D -> 場景互動
    btns[6] = Boolean(b[4]?.pressed); // 側鍵 -> 切倍率
    btns[4] = Boolean(b[5]?.pressed); // 側鍵 -> 急救
    axes[0] = ax[0] || 0;
    axes[1] = ax[1] || 0;
    return { btns, axes };
  }

  for (const gp of pads) {
    const b = gp.buttons || [];
    const len = Math.min(btns.length, b.length);
    for (let i = 0; i < len; i++) {
      const pressed = Boolean(b[i]?.pressed || (b[i]?.value || 0) > TRIGGER_THRESHOLD);
      if (pressed) btns[i] = true;
    }

    const ax = gp.axes || [];
    // 若是單支 Joy-Con 橫向/直向僅提供 2 軸，依序補入閒置搖桿槽位
    if (ax.length === 2 && pads.length >= 2) {
      const slotOffset = Math.abs(axes[0]) < 0.05 && Math.abs(axes[1]) < 0.05 ? 0 : 2;
      if (Math.abs(ax[0] || 0) > Math.abs(axes[slotOffset])) axes[slotOffset] = ax[0] || 0;
      if (Math.abs(ax[1] || 0) > Math.abs(axes[slotOffset + 1])) axes[slotOffset + 1] = ax[1] || 0;
    } else {
      for (let a = 0; a < Math.min(4, ax.length); a++) {
        if (Math.abs(ax[a] || 0) > Math.abs(axes[a])) axes[a] = ax[a] || 0;
      }
    }
  }

  return { btns, axes };
}

export function stepGamepad(state, dt = 0.016, now = Date.now()) {
  if (!state) return;
  const pads = getConnectedGamepads();
  refreshConnectionSummary(pads, false);

  if (pads.length === 0) {
    if (state.aimOffsetX || state.aimOffsetY) resetSplitAim(state);
    return;
  }

  const safeDt = Number.isFinite(dt) ? clamp(dt, 0.001, 0.1) : 0.016;
  const { btns, axes } = readMergedInput(pads);
  const justPressed = (idx) => Boolean(btns[idx] && !padRuntime.prevButtons[idx]);
  const modalOpen = Boolean(deps.isModalOpen?.());

  // 系統功能鍵（在彈窗開啟或 VR 模式下仍允許切換關閉）
  if (justPressed(9)) {
    deps.onToggleMenuOrExitVr?.();
  }
  if (justPressed(8)) {
    deps.onToggleMap?.();
  }

  // 若有開啟設定／商店／包包等彈窗，先暫停戰場射擊與搖桿輸入
  if (!state.inGame || modalOpen) {
    if (padRuntime.fireHeld) {
      padRuntime.fireHeld = false;
      deps.onFireRelease?.();
    }
    if (padRuntime.riotHeld) {
      padRuntime.riotHeld = false;
      deps.onRiotHoldEnd?.();
    }
    padRuntime.prevButtons = btns;
    return;
  }

  // ── 1) 頭手分離瞄準系統與視角微調 ──
  const splitEnabled = Boolean(state.aimSplitEnabled);
  const stickSide = state.aimStickSide === "left" ? "left" : "right";
  const sens = clamp(Number(state.aimSplitSens || 1.0), 0.4, 2.2);

  // L3 (10) 或 R3 (11) 按下：一鍵將分離槍口歸中
  if (justPressed(10) || justPressed(11)) {
    if (splitEnabled && (Math.abs(state.aimOffsetX || 0) > 0.01 || Math.abs(state.aimOffsetY || 0) > 0.01)) {
      resetSplitAim(state);
      deps.playTone?.("hit");
      deps.showToast?.("🎯 槍口準心已歸中對齊視線", 1100);
    }
  }

  // 開啟高倍鏡時自動歸中，避免視野偏移找不到目標
  if (!splitEnabled || (state.scopeIdx || 0) > 0) {
    if (state.aimOffsetX || state.aimOffsetY) resetSplitAim(state);
  }

  const leftX = applyDeadzone(axes[0]);
  const leftY = applyDeadzone(axes[1]);
  const rightX = applyDeadzone(axes[2]);
  const rightY = applyDeadzone(axes[3]);

  if (splitEnabled && (state.scopeIdx || 0) === 0) {
    const aimX = stickSide === "left" ? leftX : rightX;
    const aimY = stickSide === "left" ? leftY : rightY;
    const lookX = stickSide === "left" ? rightX : leftX;

    if (aimX !== 0 || aimY !== 0) {
      state.aimOffsetX = clamp((Number(state.aimOffsetX || 0)) + aimX * safeDt * 0.85 * sens, -MAX_OFFSET_X, MAX_OFFSET_X);
      state.aimOffsetY = clamp((Number(state.aimOffsetY || 0)) + aimY * safeDt * 0.68 * sens, -MAX_OFFSET_Y, MAX_OFFSET_Y);
    }
    if (lookX !== 0) {
      state.heading = normDeg((state.heading || 0) + lookX * safeDt * 95);
    }
  } else {
    // 頭手合一模式：任一搖桿水平推動可微調羅盤方位（方便坐姿或 VR 轉向）
    const yawStick = Math.abs(rightX) >= Math.abs(leftX) ? rightX : leftX;
    if (yawStick !== 0) {
      state.heading = normDeg((state.heading || 0) + yawStick * safeDt * 105);
    }
  }

  // ── 2) 板機與肩鍵戰鬥控制 ──
  // RT / R2 (7)：開火與連發
  const rtDown = Boolean(btns[7]);
  if (rtDown && !padRuntime.fireHeld) {
    padRuntime.fireHeld = true;
    deps.onFirePress?.();
  } else if (rtDown && padRuntime.fireHeld) {
    deps.onFireHold?.();
  } else if (!rtDown && padRuntime.fireHeld) {
    padRuntime.fireHeld = false;
    deps.onFireRelease?.();
  }

  // LT / L2 (6)：切換瞄準鏡倍率
  if (justPressed(6)) {
    deps.onCycleScope?.();
  }

  // RB / R1 (5)：持有防爆盾時長按舉盾，未持有則投擲手榴彈
  const rbDown = Boolean(btns[5]);
  if (state.hasRiotShield || state.devTestMode) {
    if (rbDown && !padRuntime.riotHeld) {
      padRuntime.riotHeld = true;
      deps.onRiotHoldStart?.();
    } else if (!rbDown && padRuntime.riotHeld) {
      padRuntime.riotHeld = false;
      deps.onRiotHoldEnd?.();
    }
  } else if (justPressed(5)) {
    deps.onQuickFrag?.();
  }

  // LB / L1 (4)：快捷使用恢復針劑
  if (justPressed(4)) {
    deps.onUseSupply?.("med");
  }

  // ── 3) 右側四顆主功能鍵（A/B/X/Y） ──
  if (justPressed(2)) deps.onReload?.();          // X / □：換彈
  if (justPressed(3)) deps.onCycleWeapon?.();     // Y / △：切換主／副武器
  if (justPressed(1)) deps.onCycleThrowable?.();  // B / ○：切換／取消投擲物
  if (justPressed(0)) deps.onInteract?.();        // A / ✕：場景互動（開箱／NPC／醫療包／撤離）

  // ── 4) 十字鍵（D-Pad）室內樓層與快捷補給 ──
  if (justPressed(12)) deps.onFloorDelta?.(1);          // 上：室內樓層 +1
  if (justPressed(13)) deps.onFloorDelta?.(-1);         // 下：室內樓層 -1
  if (justPressed(14)) deps.onUseSupply?.("plate");     // 左：快捷使用抗彈板
  if (justPressed(15)) deps.onUseAdrenaline?.();        // 右：快捷施打腎上腺素

  padRuntime.prevButtons = btns;
}
