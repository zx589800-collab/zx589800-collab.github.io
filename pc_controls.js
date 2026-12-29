// ==========================================================
// GLOBAL AR HUNT V12 - PC 鍵鼠操縱、擁有載具與武裝直升機飛行控制模組 (pc_controls.js)
// 1. WASD 移動＋Shift 衝刺＋滑鼠 PointerLock／拖曳轉向＋左鍵射擊＋右鍵開鏡＋R 換彈＋1/2/3 切槍
// 2. 7 款 PC 榮譽積分永久解鎖載具（皮卡／悍馬／無人戰車／裝甲車／步戰車／主戰坦克／武裝直升機）
// 3. 武裝直升機支援 Q/E（或 Ctrl/Space）0~58m 垂直升降，altitudeM 即時同步至 Firestore 讓手機 AR 玩家抬頭可見
// 4. 內建建物貼牆滑動碰撞與 28 m/s 移動速度防作弊鉗制
// ==========================================================
import { $, clamp, normDeg, escHtml, fmtMMSS } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { resolvePcMovementCollision } from "./pc_world_3d.js?v=12.0";
import { refreshNearbyBuildings } from "./buildings.js?v=12.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=12.0";
import { refreshLocalWeather } from "./weather_sky.js?v=12.0";

const METERS_PER_DEG_LAT = 111320;
const PC_FOOT_WALK_MPS = 4.8;
const PC_FOOT_SPRINT_MPS = 8.2;
const PC_MAX_SPEED_CLAMP_MPS = 28.0;
const HELI_CLIMB_MPS = 14.0;
export const HELI_MAX_ALT_M = 58;
export const PLATFORM_MODE_KEY = "ar_platform_mode_v12";

export const PC_VEHICLE_CATALOG = [
  {
    kind: "pickup",
    name: "武裝皮卡",
    icon: "vehicle",
    pointsCost: 400,
    callCoins: 120,
    maxSpeedMps: 22,
    hp: 380,
    armor: 180,
    cdMs: 10 * 60 * 1000,
    isHeli: false,
    desc: "高機動開放式機槍皮卡，適合城市街道快速轉場與偵察。",
  },
  {
    kind: "humvee",
    name: "悍馬裝甲車",
    icon: "vehicle",
    pointsCost: 650,
    callCoins: 180,
    maxSpeedMps: 20,
    hp: 480,
    armor: 260,
    cdMs: 12 * 60 * 1000,
    isHeli: false,
    desc: "均衡防彈車體與輕型機槍塔，適合團隊推進與據點壓制。",
  },
  {
    kind: "ugv",
    name: "無人履帶戰車",
    icon: "ugv",
    pointsCost: 900,
    callCoins: 240,
    maxSpeedMps: 15,
    hp: 620,
    armor: 340,
    cdMs: 12 * 60 * 1000,
    isHeli: false,
    desc: "低矮輪廓履帶式遙控戰車，正面抗穿甲能力佳。",
  },
  {
    kind: "apc",
    name: "八輪裝甲運兵車",
    icon: "apc",
    pointsCost: 1200,
    callCoins: 320,
    maxSpeedMps: 18,
    hp: 820,
    armor: 480,
    cdMs: 15 * 60 * 1000,
    isHeli: false,
    desc: "厚實複合裝甲車身，大幅提升據點突入生存能力。",
  },
  {
    kind: "ifv",
    name: "機砲步兵戰車",
    icon: "apc",
    pointsCost: 1600,
    callCoins: 450,
    maxSpeedMps: 17,
    hp: 1050,
    armor: 640,
    cdMs: 16 * 60 * 1000,
    isHeli: false,
    desc: "重型裝甲與 30mm 機砲火控系統，壓制力極強。",
  },
  {
    kind: "tank",
    name: "主戰坦克",
    icon: "tank",
    pointsCost: 2400,
    callCoins: 650,
    maxSpeedMps: 14,
    hp: 1500,
    armor: 950,
    cdMs: 20 * 60 * 1000,
    isHeli: false,
    desc: "頂級重裝甲與外掛反應裝甲塊，地面戰場終極堡壘。",
  },
  {
    kind: "heli",
    name: "武裝直升機",
    icon: "heli",
    pointsCost: 2800,
    callCoins: 800,
    maxSpeedMps: 26,
    hp: 950,
    armor: 420,
    cdMs: 20 * 60 * 1000,
    isHeli: true,
    desc: "支援 Q/E 垂直升降最高 58m，手機 AR 玩家抬頭即可於真實天空目擊！",
  },
];

export function getPcVehicleMeta(kind) {
  return PC_VEHICLE_CATALOG.find((v) => v.kind === kind) || null;
}

export function detectDefaultPlatform() {
  try {
    const saved = localStorage.getItem(PLATFORM_MODE_KEY);
    if (saved === "pc" || saved === "mobile") return saved;
  } catch (_) {}
  if (typeof window !== "undefined") {
    const ua = String(navigator.userAgent || "");
    const isMobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    const wideScreen = (window.innerWidth || 0) >= 920;
    const finePointer = Boolean(window.matchMedia?.("(pointer: fine)")?.matches);
    if (!isMobileUa && wideScreen && finePointer) return "pc";
  }
  return "mobile";
}

let deps = null;
const keysDown = new Set();
let mouseDragging = false;
let pointerLocked = false;
let lastMouseX = 0;
let lastMouseY = 0;
let lastWorldRefreshLat = null;
let lastWorldRefreshLng = null;
let listenersBound = false;

function isTypingTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

function isAnyModalOpen() {
  return Boolean(document.querySelector(".modal:not(.hidden)"));
}

export function initPcControls(injectedDeps) {
  deps = injectedDeps;
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;

  window.addEventListener("keydown", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame) return;
    if (isTypingTarget(ev.target)) return;
    const code = ev.code || "";
    keysDown.add(code);

    if (isAnyModalOpen()) {
      if (code === "Escape") {
        document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
      }
      return;
    }

    if (code === "KeyR") {
      ev.preventDefault();
      deps.triggerReload?.();
    } else if (code === "Digit1") {
      deps.selectWeaponSlot?.(0);
    } else if (code === "Digit2") {
      deps.selectWeaponSlot?.(1);
    } else if (code === "Digit3") {
      deps.selectWeaponSlot?.(2);
    } else if (code === "KeyB") {
      ev.preventDefault();
      deps.openBagModal?.();
    } else if (code === "KeyM") {
      ev.preventDefault();
      deps.openMapModal?.();
    } else if (code === "KeyV") {
      ev.preventDefault();
      openPcVehicleModal();
    } else if (code === "KeyT") {
      ev.preventDefault();
      deps.openTransitModal?.("taxi");
    } else if (code === "KeyG") {
      ev.preventDefault();
      deps.openGuildModal?.();
    } else if (code === "KeyF") {
      ev.preventDefault();
      deps.triggerInteract?.();
    } else if (code === "Space" && st.pcVehicleKind === "heli") {
      ev.preventDefault();
    }
  });

  window.addEventListener("keyup", (ev) => {
    keysDown.delete(ev.code || "");
  });

  window.addEventListener("blur", () => {
    keysDown.clear();
    mouseDragging = false;
    const st = deps?.getState?.();
    if (st) st.firing = false;
  });

  document.addEventListener("pointerlockchange", () => {
    const canvas = $("ar-canvas");
    pointerLocked = Boolean(canvas && document.pointerLockElement === canvas);
  });

  const canvas = $("ar-canvas");
  if (canvas) {
    canvas.addEventListener("mousedown", (ev) => {
      const st = deps?.getState?.();
      if (!st || st.platform !== "pc" || !st.inGame || isAnyModalOpen()) return;
      if (ev.button === 0) {
        if (!pointerLocked && canvas.requestPointerLock && ev.shiftKey) {
          try { canvas.requestPointerLock(); } catch (_) {}
        }
        mouseDragging = true;
        lastMouseX = ev.clientX;
        lastMouseY = ev.clientY;
        st.firing = true;
        deps.fireShot?.();
      } else if (ev.button === 2) {
        ev.preventDefault();
        deps.cycleScopeOrIron?.();
      }
    });

    canvas.addEventListener("contextmenu", (ev) => {
      const st = deps?.getState?.();
      if (st?.platform === "pc" && st?.inGame) ev.preventDefault();
    });
  }

  window.addEventListener("mouseup", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc") return;
    if (ev.button === 0) {
      mouseDragging = false;
      st.firing = false;
    }
  });

  window.addEventListener("mousemove", (ev) => {
    const st = deps?.getState?.();
    if (!st || st.platform !== "pc" || !st.inGame || isAnyModalOpen()) return;
    if (!pointerLocked && !mouseDragging) return;
    const dx = pointerLocked ? (ev.movementX || 0) : (ev.clientX - lastMouseX);
    const dy = pointerLocked ? (ev.movementY || 0) : (ev.clientY - lastMouseY);
    lastMouseX = ev.clientX;
    lastMouseY = ev.clientY;
    const sens = st.scopeIdx > 0 || st.ironSightActive ? 0.14 : 0.24;
    st.heading = normDeg((st.heading || 0) + dx * sens);
    st.pitch = clamp((st.pitch || 0) - dy * sens, -75, 75);
  });
}

export function stepPcControls(now, dt) {
  const st = deps?.getState?.();
  if (!st || st.platform !== "pc" || !st.inGame) return;
  const safeDt = clamp(Number(dt) || 0.016, 0.004, 0.08);

  if (now < (st.deadUntil || 0)) {
    st.speedKmh = 0;
    st.moveState = "idle";
    return;
  }

  if (isAnyModalOpen()) {
    st.speedKmh = 0;
    st.moveState = "idle";
    return;
  }

  // 鍵盤左右箭頭輔助微調視角
  if (keysDown.has("ArrowLeft")) st.heading = normDeg((st.heading || 0) - 95 * safeDt);
  if (keysDown.has("ArrowRight")) st.heading = normDeg((st.heading || 0) + 95 * safeDt);
  if (keysDown.has("ArrowUp")) st.pitch = clamp((st.pitch || 0) + 65 * safeDt, -75, 75);
  if (keysDown.has("ArrowDown")) st.pitch = clamp((st.pitch || 0) - 65 * safeDt, -75, 75);

  let fwd = 0;
  let right = 0;
  if (keysDown.has("KeyW")) fwd += 1;
  if (keysDown.has("KeyS")) fwd -= 1;
  if (keysDown.has("KeyD")) right += 1;
  if (keysDown.has("KeyA")) right -= 1;

  const veh = st.pcVehicleKind ? getPcVehicleMeta(st.pcVehicleKind) : null;
  const isHeli = Boolean(veh?.isHeli);

  // 武裝直升機 Q/E（或 Ctrl/Space）高度控制
  if (isHeli) {
    let climb = 0;
    if (keysDown.has("KeyE") || keysDown.has("Space")) climb += 1;
    if (keysDown.has("KeyQ") || keysDown.has("ControlLeft") || keysDown.has("ControlRight")) climb -= 1;
    st.altitudeM = clamp((Number(st.altitudeM) || 0) + climb * HELI_CLIMB_MPS * safeDt, 0, HELI_MAX_ALT_M);
  } else if ((st.altitudeM || 0) > 0) {
    st.altitudeM = Math.max(0, (Number(st.altitudeM) || 0) - 18 * safeDt);
  }

  const sprinting = keysDown.has("ShiftLeft") || keysDown.has("ShiftRight");
  const baseSpeed = veh
    ? (sprinting ? veh.maxSpeedMps : veh.maxSpeedMps * 0.72)
    : (sprinting ? PC_FOOT_SPRINT_MPS : PC_FOOT_WALK_MPS);
  const clampedSpeed = Math.min(PC_MAX_SPEED_CLAMP_MPS, baseSpeed);

  const mag = Math.hypot(fwd, right);
  if (mag > 0.01 && Number.isFinite(st.lat) && Number.isFinite(st.lng)) {
    const nf = fwd / mag;
    const nr = right / mag;
    const hRad = ((st.heading || 0) * Math.PI) / 180;
    // 北向 (north) 與東向 (east) 位移分量
    const northM = (nf * Math.cos(hRad) - nr * Math.sin(hRad)) * clampedSpeed * safeDt;
    const eastM = (nf * Math.sin(hRad) + nr * Math.cos(hRad)) * clampedSpeed * safeDt;

    const cosLat = Math.max(0.2, Math.cos((st.lat * Math.PI) / 180));
    const nextLat = st.lat + northM / METERS_PER_DEG_LAT;
    const nextLng = st.lng + eastM / (METERS_PER_DEG_LAT * cosLat);

    const col = resolvePcMovementCollision(st.lat, st.lng, nextLat, nextLng, st.altitudeM || 0);
    st.lat = col.lat;
    st.lng = col.lng;
    st.speedKmh = Number((clampedSpeed * 3.6).toFixed(1));
    st.moveState = sprinting || veh ? "run" : "walk";
    st.movingUntil = now + 450;
    st.vehicleShieldOn = false; // PC 載具不享手機行車無敵保護

    if (lastWorldRefreshLat === null || Math.hypot(st.lat - lastWorldRefreshLat, st.lng - lastWorldRefreshLng) > 0.0012) {
      lastWorldRefreshLat = st.lat;
      lastWorldRefreshLng = st.lng;
      refreshNearbyBuildings?.(st.lat, st.lng, false);
      refreshNearbyParkSites?.(st.lat, st.lng, false);
      refreshLocalWeather?.(st.lat, st.lng, false);
    }
  } else {
    st.speedKmh = 0;
    st.moveState = "idle";
    st.vehicleShieldOn = false;
  }
}

export function callOrTogglePcVehicle(kind) {
  const st = deps?.getState?.();
  if (!st || !deps) return false;
  const now = deps.now ? deps.now() : Date.now();

  if (st.platform !== "pc") {
    deps.showToast?.("載具駕駛僅支援 PC 虛擬街道模擬模式！", "warn");
    return false;
  }
  if (st.inIndoorCqb) {
    deps.showToast?.("室內近戰模式無法呼叫載具！", "warn");
    return false;
  }
  if (st.customRoomId) {
    deps.showToast?.("自訂對戰房內禁止呼叫 PC 載具！", "warn");
    return false;
  }

  // 收起／下機目前載具
  if (!kind || st.pcVehicleKind === kind) {
    if (!st.pcVehicleKind) return false;
    if (st.pcVehicleKind === "heli" && (st.altitudeM || 0) > 6) {
      deps.showToast?.("請先按 Q 降落至離地 6m 內再收起直升機！", "warn");
      return false;
    }
    const prevMeta = getPcVehicleMeta(st.pcVehicleKind);
    st.pcVehicleKind = "";
    st.pcVehicleHp = 0;
    st.pcVehicleArmor = 0;
    st.altitudeM = 0;
    deps.playTone?.("ok");
    deps.showToast?.(`已下車並收起 ${prevMeta?.name || "載具"}`, "ok");
    renderPcVehicleModal();
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
    return true;
  }

  const meta = getPcVehicleMeta(kind);
  if (!meta) return false;
  if (!Array.isArray(st.ownedPcVehicles)) st.ownedPcVehicles = [];
  if (!st.devTestMode && !st.ownedPcVehicles.includes(kind)) {
    deps.showToast?.(`尚未解鎖 ${meta.name}，請先至「榮譽積分商店」購買永久解鎖！`, "warn");
    return false;
  }

  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  const cdEnd = Number(st.pcVehicleCdUntil[kind] || 0);
  if (!st.devTestMode && now < cdEnd) {
    deps.showToast?.(`${meta.name} 整修冷卻中（剩餘 ${fmtMMSS(cdEnd - now)}）`, "warn");
    return false;
  }

  if (!st.devTestMode && (st.coins || 0) < meta.callCoins) {
    deps.showToast?.(`呼叫 ${meta.name} 需要 ${meta.callCoins} 戰爭信用（目前 ${st.coins || 0}）`, "warn");
    return false;
  }

  if (!st.devTestMode) {
    st.coins = Math.max(0, (st.coins || 0) - meta.callCoins);
  }
  st.pcVehicleKind = meta.kind;
  st.pcVehicleHp = meta.hp;
  st.pcVehicleMaxHp = meta.hp;
  st.pcVehicleArmor = meta.armor;
  st.pcVehicleMaxArmor = meta.armor;
  if (meta.isHeli) st.altitudeM = Math.max(4, Number(st.altitudeM || 0));
  else st.altitudeM = 0;

  deps.captureAcLedger?.();
  deps.playTone?.("ok");
  deps.showToast?.(
    meta.isHeli
      ? `已起飛 ${meta.name}！按 E/Space 上升、Q/Ctrl 下降（最高 ${HELI_MAX_ALT_M}m）`
      : `已部署駕駛 ${meta.name}（極速 ${Math.round(meta.maxSpeedMps * 3.6)} km/h）`,
    "ok",
  );
  $("modal-pc-vehicle")?.classList.add("hidden");
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
  return true;
}

export function onPcVehicleDestroyed() {
  const st = deps?.getState?.();
  if (!st || !st.pcVehicleKind) return;
  const meta = getPcVehicleMeta(st.pcVehicleKind);
  const now = deps?.now ? deps.now() : Date.now();
  if (!st.pcVehicleCdUntil || typeof st.pcVehicleCdUntil !== "object") st.pcVehicleCdUntil = {};
  if (meta) st.pcVehicleCdUntil[meta.kind] = now + meta.cdMs;
  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.altitudeM = 0;
  deps?.showToast?.(`${meta?.name || "載具"} 已被擊毀！進入整修冷卻。`, "danger");
  deps?.syncSelf?.(true);
}

export function openPcVehicleModal() {
  const modal = $("modal-pc-vehicle");
  if (!modal) return;
  modal.classList.remove("hidden");
  renderPcVehicleModal();
}

export function renderPcVehicleModal() {
  const body = $("pc-vehicle-body");
  const st = deps?.getState?.();
  if (!body || !st) return;
  const now = deps?.now ? deps.now() : Date.now();
  const owned = Array.isArray(st.ownedPcVehicles) ? st.ownedPcVehicles : [];

  const activeMeta = st.pcVehicleKind ? getPcVehicleMeta(st.pcVehicleKind) : null;
  let html = `
    <div class="coin-banner" style="margin-bottom:8px;">
      <div>
        <div class="muted">目前載具狀態 · 戰爭信用 ${st.devTestMode ? "∞" : (st.coins || 0)}</div>
        <div class="coin-balance">${pxIconHtml(activeMeta ? activeMeta.icon : "pc", 16)} <b>${activeMeta ? escHtml(activeMeta.name) : "徒步狀態"}</b>${activeMeta?.isHeli ? ` · 高度 ${Math.round(st.altitudeM || 0)}m` : ""}</div>
      </div>
      ${activeMeta ? `<button class="btn-outline" id="btn-pc-veh-dismount">下車／收起</button>` : `<button class="btn-outline" id="btn-pc-veh-go-shop">前往積分商店解鎖</button>`}
    </div>
    <div class="muted" style="font-size:11px;margin-bottom:8px;">
      操作提示：WASD 移動 · Shift 加速 · 滑鼠拖曳轉向 · 右鍵開鏡 · R 換彈 · 直升機 E/Space 爬升 / Q 下降（手機玩家反載具彈藥對 PC 載具 +30% 傷害）
    </div>
    <div class="shop-grid">
  `;

  PC_VEHICLE_CATALOG.forEach((v) => {
    const isOwned = Boolean(st.devTestMode || owned.includes(v.kind));
    const isActive = st.pcVehicleKind === v.kind;
    const cdEnd = Number(st.pcVehicleCdUntil?.[v.kind] || 0);
    const onCd = !st.devTestMode && now < cdEnd;
    let btnHtml = "";
    if (!isOwned) {
      btnHtml = `<button class="btn-outline btn-pc-veh-shop" data-kind="${v.kind}" style="font-size:11px;">需 ${v.pointsCost} 積分</button>`;
    } else if (isActive) {
      btnHtml = `<button class="btn-primary btn-pc-veh-act" data-kind="${v.kind}" style="font-size:11px;">下車／收起</button>`;
    } else if (onCd) {
      btnHtml = `<button class="btn-outline" disabled style="font-size:11px;">整修 ${fmtMMSS(cdEnd - now)}</button>`;
    } else {
      btnHtml = `<button class="btn-primary btn-pc-veh-act" data-kind="${v.kind}" style="font-size:11px;">呼叫 (${v.callCoins} 幣)</button>`;
    }

    html += `
      <div class="shop-card">
        <div class="shop-card-top">
          <span class="shop-card-name">${pxIconHtml(v.icon, 16)} ${escHtml(v.name)}</span>
          <span class="muted" style="font-size:10px;">${v.isHeli ? "高空 58m" : `${Math.round(v.maxSpeedMps * 3.6)} km/h`}</span>
        </div>
        <div class="muted" style="font-size:11px;line-height:1.45;">HP ${v.hp} · 外甲 ${v.armor}<br/>${escHtml(v.desc)}</div>
        <div class="shop-card-foot">
          <span class="muted" style="font-size:10px;">${isOwned ? "已永久解鎖" : `${v.pointsCost} 榮譽積分`}</span>
          ${btnHtml}
        </div>
      </div>
    `;
  });
  html += `</div>`;
  body.innerHTML = html;

  $("btn-pc-veh-dismount")?.addEventListener("click", () => callOrTogglePcVehicle(""));
  $("btn-pc-veh-go-shop")?.addEventListener("click", () => {
    $("modal-pc-vehicle")?.classList.add("hidden");
    deps.openShopPtsTab?.();
  });
  body.querySelectorAll(".btn-pc-veh-shop").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("modal-pc-vehicle")?.classList.add("hidden");
      deps.openShopPtsTab?.();
    });
  });
  body.querySelectorAll(".btn-pc-veh-act").forEach((btn) => {
    btn.addEventListener("click", () => callOrTogglePcVehicle(btn.dataset.kind || ""));
  });
}
