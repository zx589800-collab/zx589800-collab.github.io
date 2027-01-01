// ==========================================================
// GLOBAL AR HUNT V12 (獨立戰術地圖模組 map.js)
// 1. 區分喪屍據點感染等級：26 處固定據點標示「重度感染·PvPvE」，12H 1.5km 隨機據點標示「輕度感染·合作 PvE」
// 2. 全面移除系統 Emoji，改採 pixel_icons.js?v=12.0 繪製原創像素圖示並對動態名稱進行 escHtml 防護
// 3. 完整保留自訂對戰房位面隔離與圓形範圍圈、OSM 建物樓層標記、國家視野、視窗拖曳補抓多邊形與 8 秒事件氣泡
// ==========================================================
import { clamp, escHtml } from "./utils.js?v=12.0";
import {
  getV9SceneEntities, getActiveExtractionPoint, getExtractionCycleInfo,
  isPointInPolygon, INTERACT_RANGE_EXTRACT_M, refreshViewportPolygons,
} from "./dungeon.js?v=12.0";
import {
  getCachedBuildings, subscribeBuildingsUpdated, refreshNearbyBuildings,
} from "./buildings.js?v=12.0";
import { getCountryFlag } from "./geo_region.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";

const TILE_URLS = {
  dark: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attr: "&copy; OpenStreetMap",
    label: "暗黑",
    darkFilter: true,
  },
  street: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attr: "&copy; OpenStreetMap",
    label: "街道",
    darkFilter: false,
  },
};

const COLORS = {
  self: "#2ef2b8",
  ally: "#38bdf8",
  enemy: "#ff4d5e",
  countryEnemy: "#fb7185",
  shield: "#22c55e",
  dungeonEnemy: "#0a0a0a",
  medkit: "#10b981",
  target: "#f59e0b",
  flash: "#fde047",
  smoke: "#cbd5e1",
  rocket: "#fb923c",
  vehicle: "#f97316",
  humvee: "#eab308",
  heli: "#ef4444",
  npc: "#a855f7",
  extract: "#22c55e",
  randomZombie: "#22c55e",
  customRoom: "#38bdf8",
  customRoomOob: "#ef4444",
};

const NEST_PHASE_COLORS = {
  dormant: "#a855f7",
  awakened: "#22c55e",
  enraged: "#ef4444",
};

const NEST_PHASE_LABELS = {
  dormant: "休眠孵化期（護膜無敵）",
  awakened: "覺醒防禦期（毒霧＋增援）",
  enraged: "狂暴核心暴露期（弱點外露）",
};

const CRATE_COLORS = {
  1: "#d1d5db",
  2: "#4ade80",
  3: "#60a5fa",
  4: "#c084fc",
  5: "#fbbf24",
};

const RADAR_RANGE_M = 300;
const RADAR_OUTER_M = 1200;
const ROCKET_BLAST_M = 15;
const SMOKE_RADIUS_M = 12;
const FOV_H_DEG = 58;
const UPDATE_INTERVAL_MS = 240;
const EVENT_TIP_DURATION_MS = 8000;
const FLOOR_LABEL_MIN_ZOOM = 16;
const VIEWPORT_POLY_MIN_ZOOM = 14;

let mapInst = null;
let tileLayer = null;
let tileMode = "dark";
try {
  tileMode = localStorage.getItem("ar_map_style") === "street" ? "street" : "dark";
} catch (_) {}
let isOpen = false;
let autoFollow = true;
let lastUpdateMs = 0;
let alertTimer = null;
let unsubBuildings = null;
let viewportPolyTimer = null;
let lastMapInCustomRoom = false;
let lastMapIndoorKey = "";

// 圖層群組（由下到上：1.5km 隨機感染區底層 → 建築 → 室內平面圖 → 視角錐 → 特效 → 國家據點 → 公園與據點 → 火箭 → 實體）
let selfMarker = null;
let selfAccCircle = null;
let radarCircle = null;
let radarOuterCircle = null;
let randomZombieGroup = null;
let fovCone = null;
let buildingGroup = null;
let indoorFloorplanGroup = null;
let fxGroup = null;
let rocketGroup = null;
let dungeonGroup = null;
let countryGroup = null;
let entityGroup = null;
let customTapMarker = null;
let pendingDungeonItems = [];

// 8 秒自動消失的單一事件訊息氣泡
let activeTipLayer = null;
let activeTipTimer = null;

let deps = null;

const $ = (id) => document.getElementById(id);

function iconKey(raw, fallback = "box") {
  const s = String(raw || "").trim();
  if (!s) return fallback;
  return s.startsWith("px:") ? s.slice(3) : s;
}

function nowMs() {
  return typeof deps?.now === "function" ? deps.now() : Date.now();
}

function fmtRemainMMSS(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return h > 0 ? `${h}h${m}m` : `${m}:${s}`;
}

function fmtDistLabel(distM) {
  const d = Math.max(0, Math.round(Number(distM) || 0));
  return d >= 1000 ? `${(d / 1000).toFixed(1)}km` : `${d}m`;
}

function scheduleViewportPolygonFetch() {
  if (!mapInst || !isOpen) return;
  if (deps?.getState?.()?.customRoomId) return;
  if (mapInst.getZoom() < VIEWPORT_POLY_MIN_ZOOM) return;
  if (viewportPolyTimer) clearTimeout(viewportPolyTimer);
  viewportPolyTimer = setTimeout(() => {
    viewportPolyTimer = null;
    if (!mapInst || !isOpen || mapInst.getZoom() < VIEWPORT_POLY_MIN_ZOOM) return;
    if (deps?.getState?.()?.customRoomId) return;
    const c = mapInst.getCenter();
    if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
      refreshViewportPolygons(c.lat, c.lng).catch(() => {});
    }
  }, 450);
}

function isHiddenByDungeon(state, lat, lng) {
  if (!state?.inDungeon || !state.dungeon?.site) return false;
  const s = state.dungeon.site;
  if (s.isRandomZombieZone) return false;
  if (Array.isArray(s.polygon) && s.polygon.length >= 3) {
    return isPointInPolygon(lat, lng, s.polygon);
  }
  const r = s.isAirdrop ? 65 : Math.max(85, s.radiusM || 80);
  return deps.distMeters(s.centerLat ?? s.lat, s.centerLng ?? s.lng, lat, lng) <= r;
}

function isSameCustomRoomPlane(state, other) {
  const myRoom = String(state?.customRoomId || "");
  const otherRoom = String(other?.customRoomId || "");
  return myRoom === otherRoom;
}

// ── 多重位面隔離判定（自訂對戰房 + 突圍內外 + 12H 隨機合作 PvE 位面 + 室內 CQB 內外） ──
function isSameCombatPlane(state, other) {
  if (!isSameCustomRoomPlane(state, other)) return false;

  const selfInIndoor = state?.aiMode === "indoor";
  if (selfInIndoor !== Boolean(other?.inIndoorCqb)) return false;

  if (state?.customRoomId) return true;

  const selfInExt = Boolean(state?.inDungeon && state.dungeon?.modeId === "extraction");
  const otherInExt = Boolean(other?.inExtraction);
  if (selfInExt !== otherInExt) return false;
  if (selfInExt && otherInExt) {
    const selfId = String(state.dungeon?.site?.id || "");
    const otherId = String(other.extractionSiteId || "");
    if (selfId && otherId && selfId !== otherId) return false;
  }

  const selfInRz = Boolean(state?.inDungeon && state.dungeon?.modeId === "random_zombie");
  const otherInRz = Boolean(other?.inRandomZombie);
  if (selfInRz !== otherInRz) return false;

  return true;
}

function clearTimedMapTip() {
  if (activeTipTimer) {
    clearTimeout(activeTipTimer);
    activeTipTimer = null;
  }
  if (activeTipLayer && mapInst) {
    try { mapInst.removeLayer(activeTipLayer); } catch (_) {}
  }
  activeTipLayer = null;
}

function showTimedMapTip(lat, lng, htmlContent, durationMs = EVENT_TIP_DURATION_MS) {
  if (!mapInst || !window.L || !htmlContent) return;
  clearTimedMapTip();
  const L = window.L;
  activeTipLayer = L.tooltip({
    permanent: true,
    direction: "top",
    offset: [0, -8],
    interactive: false,
  })
    .setLatLng([lat, lng])
    .setContent(htmlContent)
    .addTo(mapInst);

  activeTipTimer = setTimeout(() => {
    clearTimedMapTip();
  }, durationMs);
}

function checkIsAlly(player, state) {
  if (state?.customRoomId) {
    const mode = state.customRoom?.mode || "ffa";
    if (mode === "tdm") {
      const myTeam = String(state.customRoomTeam || "");
      const otherTeam = String(player?.customRoomTeam || "");
      return Boolean(myTeam && otherTeam && myTeam === otherTeam);
    }
    return false;
  }
  if (typeof deps?.isAlly === "function") return Boolean(deps.isAlly(player));
  return Boolean(state?.partyKey && player?.partyKey && player.partyKey === state.partyKey);
}

function buildConeLatLngs(lat, lng, headingDeg, rangeM, fovDeg) {
  const pts = [[lat, lng]];
  const steps = 10;
  const start = headingDeg - fovDeg / 2;
  for (let i = 0; i <= steps; i++) {
    const br = start + (fovDeg * i) / steps;
    const p = deps.offsetLatLng(lat, lng, rangeM, br);
    pts.push([p.lat, p.lng]);
  }
  pts.push([lat, lng]);
  return pts;
}

function resolveDungeonMarkerColor(item) {
  if (item.color) return item.color;
  if (item.isRandomZombieZone) return item.status === "cleared" ? "#64748b" : COLORS.randomZombie;
  if (item.isZombieClearSite) return NEST_PHASE_COLORS[item.nestPhase] || "#22c55e";
  if (item.isEnemy || item.type === "enemy") return COLORS.dungeonEnemy;
  if (item.isAirdrop) return item.difficulty === "hard" ? "#ef4444" : "#f59e0b";
  if (item.status === "cooldown") return "#64748b";
  if (item.status === "joinable") return "#38bdf8";
  const vid = item.variantId || "";
  if (vid === "extraction_park" || item.isLargePark) {
    return item.difficulty === "hard" ? "#f97316" : "#10b981";
  }
  if (vid === "tower_normal") return "#6366f1";
  if (vid === "tower_hard") return "#a855f7";
  if (vid === "tower_hell") return "#dc2626";
  if (vid === "boss_normal") return "#ec4899";
  if (vid === "boss_hard") return "#f97316";
  if (vid === "boss_hell") return "#991b1b";
  if (item.difficulty === "hell") return "#b91c1c";
  if (item.difficulty === "hard") return "#f97316";
  return "#a855f7";
}

// ── 繪製 OSM 建築物輪廓（§1.4 移除所有 ~2F 樓層標籤避免地圖擁擠卡頓） ──
function renderBuildingOverlay() {
  if (!buildingGroup || !mapInst || !window.L) return;
  const L = window.L;
  buildingGroup.clearLayers();

  const st = deps?.getState?.();
  if (st && (st.aiMode === "indoor" || st.inIndoorRoom)) return;

  const buildings = getCachedBuildings();
  if (!Array.isArray(buildings) || buildings.length === 0) return;

  const isDark = tileMode === "dark";

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;

    const strokeCol = isDark ? "#64748b" : "#475569";
    const fillCol = isDark ? "#334155" : "#64748b";

    L.polygon(b.polygon, {
      color: strokeCol,
      weight: 1,
      opacity: 0.55,
      fillColor: fillCol,
      fillOpacity: isDark ? 0.16 : 0.12,
      interactive: false,
    }).addTo(buildingGroup);
  }
}

// ── §1.4 室內 2D 向量建築平面圖模式（隱藏室外街道圖磚，顯示外牆／隔間／門洞／樓梯與樓層角標） ──
function syncMapIndoorFloorplan(state) {
  if (!mapInst || !window.L || !indoorFloorplanGroup) return;
  const L = window.L;
  const isIndoor = Boolean(state?.aiMode === "indoor" || state?.inIndoorRoom);
  const floorNum = Math.round(Number(state?.floor ?? 1));
  const floorText = floorNum < 0 ? `B${Math.abs(floorNum)}` : `${Math.max(1, floorNum)}F`;
  const portalCount = Array.isArray(state?.aiEntryPortals) ? state.aiEntryPortals.length : 0;
  const key = isIndoor ? `in_${floorNum}_${portalCount}_${Math.round((state.lat || 0) * 10000)}_${Math.round((state.lng || 0) * 10000)}` : "out";

  const container = mapInst.getContainer?.();
  if (container) container.classList.toggle("tac-map-indoor", isIndoor);
  if (tileLayer && typeof tileLayer.setOpacity === "function") {
    tileLayer.setOpacity(isIndoor ? 0 : 1);
  }

  if (key === lastMapIndoorKey) return;
  lastMapIndoorKey = key;
  indoorFloorplanGroup.clearLayers();

  if (!isIndoor) {
    renderBuildingOverlay();
    return;
  }

  if (buildingGroup) buildingGroup.clearLayers();
  if (!Number.isFinite(state?.lat) || !Number.isFinite(state?.lng)) return;

  const cosLat = Math.max(0.25, Math.cos((state.lat * Math.PI) / 180));
  const bldgs = getCachedBuildings();
  let targetPoly = null;
  let bestD = 38;
  for (let i = 0; i < bldgs.length; i++) {
    const b = bldgs[i];
    if (!b || b.isElevatedPart || b.isOpenCanopy || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    const d = deps.distMeters(state.lat, state.lng, b.centerLat, b.centerLng);
    if (d < bestD) { bestD = d; targetPoly = b.polygon; }
  }

  if (!targetPoly) {
    const dLat = 9.5 / 111320;
    const dLng = 11.5 / (111320 * cosLat);
    targetPoly = [
      [state.lat - dLat, state.lng - dLng],
      [state.lat - dLat, state.lng + dLng],
      [state.lat + dLat, state.lng + dLng],
      [state.lat + dLat, state.lng - dLng],
    ];
  }

  let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
  for (let i = 0; i < targetPoly.length; i++) {
    const lt = targetPoly[i][0], lg = targetPoly[i][1];
    if (lt < minLat) minLat = lt; if (lt > maxLat) maxLat = lt;
    if (lg < minLng) minLng = lg; if (lg > maxLng) maxLng = lg;
  }
  const midLat = (minLat + maxLat) * 0.5;
  const midLng = (minLng + maxLng) * 0.5;
  const spanLat = Math.max(0.00009, maxLat - minLat);
  const spanLng = Math.max(0.00009, maxLng - minLng);

  // 1) 建築外牆與深色藍圖地板
  L.polygon(targetPoly, {
    color: "#7dd3fc",
    weight: 2.6,
    opacity: 0.96,
    fillColor: "#0c1d31",
    fillOpacity: 0.92,
    interactive: false,
  }).addTo(indoorFloorplanGroup);

  // 2) 樓層內部隔間牆（預留門洞缺口）
  const gapLng = Math.min(spanLng * 0.14, 2.2 / (111320 * cosLat));
  const gapLat = Math.min(spanLat * 0.14, 2.2 / 111320);
  const splitOff = ((floorNum % 2 === 0) ? 0.13 : -0.13) * spanLng;
  const wallOpts = { color: "#38bdf8", weight: 1.8, opacity: 0.78, interactive: false };
  L.polyline([[midLat, minLng + spanLng * 0.04], [midLat, midLng - gapLng]], wallOpts).addTo(indoorFloorplanGroup);
  L.polyline([[midLat, midLng + gapLng], [midLat, maxLng - spanLng * 0.04]], wallOpts).addTo(indoorFloorplanGroup);
  L.polyline([[minLat + spanLat * 0.04, midLng + splitOff], [midLat - gapLat, midLng + splitOff]], wallOpts).addTo(indoorFloorplanGroup);
  L.polyline([[midLat + gapLat, midLng - splitOff], [maxLat - spanLat * 0.04, midLng - splitOff]], wallOpts).addTo(indoorFloorplanGroup);

  // 3) 樓梯間位置標示
  const stairLat = maxLat - spanLat * 0.18;
  const stairLng = maxLng - spanLng * 0.18;
  const stairIcon = L.divIcon({
    className: "map-indoor-stair-icon",
    html: `<div style="transform:translate(-50%,-50%);padding:1px 5px;border-radius:4px;background:rgba(15,23,42,0.92);border:1px solid #facc15;color:#fde047;font-size:10px;font-weight:800;white-space:nowrap;pointer-events:none;">樓梯 · ${escHtml(floorText)}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
  L.marker([stairLat, stairLng], { icon: stairIcon, interactive: false, keyboard: false }).addTo(indoorFloorplanGroup);

  // 4) 360° 掃描之門框與樓梯出入口標記
  const portals = Array.isArray(state?.aiEntryPortals) ? state.aiEntryPortals : [];
  for (let i = 0; i < portals.length; i++) {
    const pt = portals[i];
    if (!pt || !Number.isFinite(pt.bearing)) continue;
    const dM = clamp(Number(pt.distM || 8), 3, 24);
    const pos = deps.offsetLatLng(state.lat, state.lng, dM, pt.bearing);
    const isStair = pt.type === "stairs" || pt.kind === "stairs";
    L.circleMarker([pos.lat, pos.lng], {
      radius: 5.5,
      color: "#08121e",
      weight: 1.8,
      fillColor: isStair ? "#facc15" : "#38bdf8",
      fillOpacity: 0.96,
      interactive: false,
    }).addTo(indoorFloorplanGroup);
  }
}

function applyTileLayer() {
  if (!mapInst || !window.L) return;
  if (tileLayer) {
    mapInst.removeLayer(tileLayer);
    tileLayer = null;
  }
  const cfg = TILE_URLS[tileMode] || TILE_URLS.dark;
  tileLayer = window.L.tileLayer(cfg.url, {
    maxZoom: 19,
    attribution: cfg.attr,
  }).addTo(mapInst);
  const container = mapInst.getContainer?.();
  if (container) container.classList.toggle("tac-map-dark", Boolean(cfg.darkFilter));
  const btn = $("btn-map-style");
  if (btn) {
    btn.innerHTML = `${pxIconHtml("map", 13)} ${tileMode === "dark" ? "街道" : "暗黑"}`;
  }
  lastMapIndoorKey = "";
  renderBuildingOverlay();
}

function updateCountryBtn(st = deps?.getState?.()) {
  const btn = $("btn-map-country");
  if (!btn || !st) return;
  const on = Boolean(st.mapCountryView);
  const code = getCountryFlag(st.countryCode);
  btn.classList.toggle("active", on);
  btn.innerHTML = `${pxIconHtml("globe", 13)} ${on ? `[${escHtml(code)}] 國家：開` : "國家：關"}`;
}

function ensureMapInstance(state) {
  if (mapInst) return true;
  if (!window.L) {
    deps?.showToast?.("地圖套件載入失敗，請確認網路連線");
    return false;
  }
  const container = $("tac-map");
  if (!container) return false;

  const L = window.L;
  mapInst = L.map(container, {
    center: [state.lat, state.lng],
    zoom: 17,
    zoomControl: false,
    attributionControl: true,
    preferCanvas: true,
  });

  applyTileLayer();

  mapInst.on("dragstart", () => {
    autoFollow = false;
    updateFollowBtn();
  });

  mapInst.on("zoomend", () => {
    renderBuildingOverlay();
  });

  mapInst.on("moveend", () => {
    scheduleViewportPolygonFetch();
  });

  mapInst.on("click", (e) => {
    clearTimedMapTip();
    const st = deps.getState();
    const clickLat = e.latlng.lat;
    const clickLng = e.latlng.lng;
    const d = deps.distMeters(st.lat, st.lng, clickLat, clickLng);
    const br = Math.round(deps.bearingDeg(st.lat, st.lng, clickLat, clickLng));
    const rounded = Math.round(d);

    const info = $("map-dist-info");
    if (info) {
      info.textContent = `標記：${fmtDistLabel(rounded)} · ${String(br).padStart(3, "0")}°`;
    }

    if (customTapMarker) mapInst.removeLayer(customTapMarker);
    customTapMarker = L.circleMarker([clickLat, clickLng], {
      radius: 5,
      color: st.rocketEquipped ? COLORS.rocket : COLORS.self,
      weight: 2,
      fillOpacity: 0.4,
    }).addTo(mapInst);

    if (st.rocketEquipped) {
      const clampedDist = clamp(rounded, 0, RADAR_RANGE_M);
      deps.onSetRocketDist?.(clampedDist);
      deps.showToast?.(`已依地圖點選設定射距 ${clampedDist}m（方位 ${br}°）`, 1800);
      updateTacMap(st, true);
    }
  });

  // 最底層：12H 隨機喪屍據點 1.5km 範圍圈（永遠置於公園副本與建物下方，不攔截點擊）
  randomZombieGroup = L.layerGroup().addTo(mapInst);

  radarOuterCircle = L.circle([state.lat, state.lng], {
    radius: RADAR_OUTER_M,
    color: COLORS.self,
    weight: 1,
    opacity: 0.25,
    dashArray: "8 6",
    fill: false,
    interactive: false,
  }).addTo(mapInst);

  radarCircle = L.circle([state.lat, state.lng], {
    radius: RADAR_RANGE_M,
    color: COLORS.self,
    weight: 1,
    opacity: 0.45,
    dashArray: "5 5",
    fillColor: COLORS.self,
    fillOpacity: 0.03,
    interactive: false,
  }).addTo(mapInst);

  selfAccCircle = L.circle([state.lat, state.lng], {
    radius: Math.min(state.accuracy || 15, 120),
    color: COLORS.self,
    weight: 1,
    opacity: 0.3,
    fillColor: COLORS.self,
    fillOpacity: 0.08,
    interactive: false,
  }).addTo(mapInst);

  buildingGroup = L.layerGroup().addTo(mapInst);
  indoorFloorplanGroup = L.layerGroup().addTo(mapInst);

  fovCone = L.polygon(buildConeLatLngs(state.lat, state.lng, state.heading, 90, FOV_H_DEG), {
    color: COLORS.self,
    weight: 0,
    fillColor: COLORS.self,
    fillOpacity: 0.18,
    interactive: false,
  }).addTo(mapInst);

  fxGroup = L.layerGroup().addTo(mapInst);
  countryGroup = L.layerGroup().addTo(mapInst);
  dungeonGroup = L.layerGroup().addTo(mapInst);
  rocketGroup = L.layerGroup().addTo(mapInst);
  entityGroup = L.layerGroup().addTo(mapInst);

  selfMarker = L.circleMarker([state.lat, state.lng], {
    radius: 7,
    color: "#ffffff",
    weight: 2.5,
    fillColor: COLORS.self,
    fillOpacity: 1,
  }).addTo(mapInst);

  renderBuildingOverlay();
  renderDungeonMarkers();
  return true;
}

function updateFollowBtn() {
  const btn = $("btn-map-follow");
  if (!btn) return;
  btn.classList.toggle("active", autoFollow);
  btn.innerHTML = `${pxIconHtml("lock", 13)} ${autoFollow ? "跟隨：開" : "跟隨：關"}`;
}

function renderDungeonMarkers() {
  if (!dungeonGroup || !window.L) return;
  const L = window.L;
  const now = nowMs();
  dungeonGroup.clearLayers();
  if (randomZombieGroup) randomZombieGroup.clearLayers();

  // 自訂對戰房位面隔離：房內不顯示任何大世界公園副本與 1.5km 喪屍圈
  if (deps?.getState?.()?.customRoomId) return;

  pendingDungeonItems.forEach((item) => {
    if (item.isAirdrop && item.expiresAt && now >= item.expiresAt) return;
    const isEnemy = Boolean(item.isEnemy || item.type === "enemy");
    const isAirdrop = Boolean(item.isAirdrop);
    const isLargePark = Boolean(item.isLargePark || item.variantId === "extraction_park");
    const isRandomZombie = Boolean(item.isRandomZombieZone);
    const isFixedZombie = Boolean(item.isZombieClearSite);
    const col = resolveDungeonMarkerColor(item);

    // 0) 12H 隨機喪屍據點（半徑 1.5km 輕度感染·合作 PvE）
    if (isRandomZombie) {
      const isCleared = item.status === "cleared";
      const zCol = isCleared ? "#64748b" : "#22c55e";
      if (randomZombieGroup) {
        L.circle([item.lat, item.lng], {
          radius: item.radiusM || 1500,
          color: zCol,
          weight: 1.8,
          opacity: isCleared ? 0.28 : 0.52,
          dashArray: "10 8",
          fillColor: zCol,
          fillOpacity: isCleared ? 0.02 : 0.045,
          interactive: false,
        }).addTo(randomZombieGroup);
      }

      const m = L.circleMarker([item.lat, item.lng], {
        radius: 10,
        color: "#bbf7d0",
        weight: 2.8,
        fillColor: zCol,
        fillOpacity: 0.96,
      }).addTo(dungeonGroup);

      const remTxt = item.expiresAt ? fmtRemainMMSS(item.expiresAt - now) : "12H";
      const progTxt = item.progressText ? ` · ${escHtml(item.progressText)}` : "";
      const tipHtml = isCleared
        ? `${pxIconHtml("biohazard", 13)} ${escHtml(item.name)} · 本時段已清剿完畢（下輪倒數 ${remTxt}）`
        : `${pxIconHtml("biohazard", 13)} ${escHtml(item.name)} [1.5km 輕度感染·合作 PvE·禁 PvP] · 剩 ${remTxt}${progTxt}`;

      m.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        showTimedMapTip(item.lat, item.lng, tipHtml, EVENT_TIP_DURATION_MS);
        if (typeof item.onClick === "function") item.onClick(item);
      });
      return;
    }

    // 1) 固定喪屍清剿據點（重度感染·PvPvE ＋ 喪屍母巢 3 型態 ＋ OSM 多邊形貼合）
    if (isFixedZombie) {
      const phaseKey = item.nestPhase || "dormant";
      const phaseCol = NEST_PHASE_COLORS[phaseKey] || "#22c55e";
      const phaseLbl = item.nestPhaseLabel || NEST_PHASE_LABELS[phaseKey] || "休眠孵化期";
      if (Array.isArray(item.polygon) && item.polygon.length >= 3) {
        L.polygon(item.polygon, {
          color: phaseCol,
          weight: 2.4,
          dashArray: "5 4",
          fillColor: phaseCol,
          fillOpacity: 0.20,
          interactive: false,
        }).addTo(dungeonGroup);
      } else {
        L.circle([item.lat, item.lng], {
          radius: item.radiusM || 120,
          color: phaseCol,
          weight: 2.4,
          dashArray: "5 4",
          fillColor: phaseCol,
          fillOpacity: 0.20,
          interactive: false,
        }).addTo(dungeonGroup);
      }

      const m = L.circleMarker([item.lat, item.lng], {
        radius: 9.5,
        color: "#fde047",
        weight: 2.6,
        fillColor: phaseCol,
        fillOpacity: 0.98,
      }).addTo(dungeonGroup);

      const tipHtml = `${pxIconHtml("zombie", 13)} ${escHtml(item.name)} [重度感染·PvPvE] · 母巢：${escHtml(phaseLbl)}`;
      m.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        showTimedMapTip(item.lat, item.lng, tipHtml, EVENT_TIP_DURATION_MS);
        if (typeof item.onClick === "function") item.onClick(item);
      });
      return;
    }

    // 2) 大型公園突圍：繪製真實公園多邊形邊界與中心圖釘
    if (isLargePark && Array.isArray(item.polygon) && item.polygon.length >= 3) {
      const extCyc = getExtractionCycleInfo(now, item.id);
      const parkCol = extCyc.isHard ? "#f97316" : "#10b981";
      L.polygon(item.polygon, {
        color: parkCol,
        weight: 2.2,
        dashArray: "6 4",
        fillColor: parkCol,
        fillOpacity: 0.14,
        interactive: false,
      }).addTo(dungeonGroup);

      const pinLat = item.centerLat ?? item.lat;
      const pinLng = item.centerLng ?? item.lng;
      const m = L.circleMarker([pinLat, pinLng], {
        radius: 9,
        color: "#fef08a",
        weight: 2.6,
        fillColor: parkCol,
        fillOpacity: 0.98,
      }).addTo(dungeonGroup);

      const areaTxt = item.areaHa ? ` · ${item.areaHa}公頃` : "";
      const diffTxt = extCyc.isHard ? "困難 T5~T7" : "普通 T1~T4";
      const tipHtml = `${pxIconHtml("park", 13)} ${escHtml(item.name)} [突圍·${diffTxt}]${areaTxt} · 任一邊界 3m 開啟（${extCyc.remainMin}分後換難度）`;
      m.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        showTimedMapTip(pinLat, pinLng, tipHtml, EVENT_TIP_DURATION_MS);
        if (typeof item.onClick === "function") item.onClick(item);
      });
      return;
    }

    // 3) 中小型公園／空投（維持圓形不做多邊形貼合）
    const radiusM = item.radiusM || (!isEnemy ? (isAirdrop ? 50 : 65) : 0);
    if (radiusM) {
      L.circle([item.lat, item.lng], {
        radius: radiusM,
        color: isEnemy ? "#e2e8f0" : (isAirdrop ? "#fef08a" : col),
        weight: isAirdrop ? 2 : 1.5,
        dashArray: isAirdrop ? "6 4" : "4 4",
        fillColor: col,
        fillOpacity: isEnemy ? 0.28 : (isAirdrop ? 0.18 : 0.12),
        interactive: false,
      }).addTo(dungeonGroup);
    }

    const m = L.circleMarker([item.lat, item.lng], {
      radius: isAirdrop ? 10 : (isEnemy ? 7 : 8),
      color: isAirdrop ? "#fef08a" : "#ffffff",
      weight: isAirdrop ? 3 : (isEnemy ? 2.2 : 2),
      fillColor: col,
      fillOpacity: 0.96,
    }).addTo(dungeonGroup);

    const kIc = iconKey(item.icon, isAirdrop ? "airdrop" : "tower");
    const tipHtml = isAirdrop && item.expiresAt
      ? `${pxIconHtml(kIc, 13)} ${escHtml(item.name)} · 剩 ${fmtRemainMMSS(item.expiresAt - now)}`
      : `${pxIconHtml(kIc, 13)} ${escHtml(item.label || item.name || "")}`;

    m.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      if (tipHtml) showTimedMapTip(item.lat, item.lng, tipHtml, EVENT_TIP_DURATION_MS);
      if (typeof item.onClick === "function") {
        item.onClick(item);
      }
    });
  });
}

// ── 對外公開 API ──

export function initTacMap(options) {
  deps = options;

  if (!unsubBuildings) {
    unsubBuildings = subscribeBuildingsUpdated(() => {
      if (mapInst) renderBuildingOverlay();
    });
  }

  $("btn-map-close")?.addEventListener("click", () => closeTacMap());
  $("map-alert-banner")?.addEventListener("click", () => closeTacMap());

  $("btn-map-center")?.addEventListener("click", () => {
    const st = deps.getState();
    autoFollow = true;
    updateFollowBtn();
    if (mapInst) mapInst.setView([st.lat, st.lng], Math.max(mapInst.getZoom(), 17), { animate: true });
  });

  $("btn-map-follow")?.addEventListener("click", () => {
    autoFollow = !autoFollow;
    updateFollowBtn();
    if (autoFollow && mapInst) {
      const st = deps.getState();
      mapInst.panTo([st.lat, st.lng], { animate: true });
    }
  });

  $("btn-map-country")?.addEventListener("click", () => {
    const st = deps.getState();
    if (!st) return;
    if (st.customRoomId) {
      deps.showToast?.("自訂對戰房獨立位面中，已隔離大世界國家視野", 1600);
      return;
    }
    st.mapCountryView = !st.mapCountryView;
    updateCountryBtn(st);
    if (st.mapCountryView) {
      deps.onRefreshCountryView?.(true);
      deps.showToast?.(`[${getCountryFlag(st.countryCode)}] 已開啟國家視野：可縮放檢視同國在線敵人與活躍副本`, 2000);
    } else {
      deps.showToast?.("已切換為 11km 鄰近區域視野", 1500);
    }
    updateTacMap(st, true);
  });

  $("btn-map-style")?.addEventListener("click", () => {
    tileMode = tileMode === "dark" ? "street" : "dark";
    try { localStorage.setItem("ar_map_style", tileMode); } catch (_) {}
    applyTileLayer();
  });

  updateFollowBtn();
  updateCountryBtn();
}

let isTranslucentMode = false;

export function openTacMap(opts = null) {
  if (!deps) return;
  const st = deps.getState();
  const overlay = $("map-overlay");
  if (!overlay) return;

  isTranslucentMode = Boolean(opts && opts.translucent);
  overlay.classList.toggle("translucent-mode", isTranslucentMode);
  overlay.classList.remove("hidden");
  isOpen = true;
  autoFollow = true;
  updateFollowBtn();
  updateCountryBtn(st);

  const ok = ensureMapInstance(st);
  if (!ok) return;

  renderBuildingOverlay();
  renderDungeonMarkers();
  refreshNearbyBuildings(st.lat, st.lng, false);
  if (!st.customRoomId && st.mapCountryView) deps.onRefreshCountryView?.(false);

  mapInst.setView([st.lat, st.lng], 17, { animate: false });
  requestAnimationFrame(() => mapInst?.invalidateSize());
  setTimeout(() => mapInst?.invalidateSize(), 100);
  scheduleViewportPolygonFetch();
  updateTacMap(st, true);
}

export function closeTacMap() {
  const wasOpen = isOpen;
  isOpen = false;
  isTranslucentMode = false;
  if (viewportPolyTimer) {
    clearTimeout(viewportPolyTimer);
    viewportPolyTimer = null;
  }
  clearTimedMapTip();
  const overlay = $("map-overlay");
  if (overlay) {
    overlay.classList.add("hidden");
    overlay.classList.remove("translucent-mode");
  }
  $("map-alert-banner")?.classList.add("hidden");
  if (wasOpen) deps?.onTacMapClosed?.();
}

export function toggleTranslucentTacMap() {
  if (isOpen && isTranslucentMode) {
    closeTacMap();
    return false;
  }
  if (isOpen && !isTranslucentMode) {
    isTranslucentMode = true;
    $("map-overlay")?.classList.add("translucent-mode");
    requestAnimationFrame(() => mapInst?.invalidateSize());
    return true;
  }
  openTacMap({ translucent: true });
  return true;
}

export function isTacMapOpen() {
  return isOpen;
}

export function isTacMapTranslucent() {
  return isOpen && isTranslucentMode;
}

export function showMapAlert(text) {
  if (!isOpen) return;
  const banner = $("map-alert-banner");
  if (!banner) return;
  banner.innerHTML = `${pxIconHtml("warn", 14)} ${escHtml(text || "遭受攻擊！點此立即返回戰場")}`;
  banner.classList.remove("hidden");
  if (alertTimer) clearTimeout(alertTimer);
  alertTimer = setTimeout(() => banner.classList.add("hidden"), 4500);
}

export function setDungeonMarkers(items = []) {
  pendingDungeonItems = items;
  renderDungeonMarkers();
}

export function updateTacMap(state, force = false) {
  if (!isOpen || !mapInst || !window.L) return;
  const now = nowMs();
  if (!force && now - lastUpdateMs < UPDATE_INTERVAL_MS) return;
  lastUpdateMs = now;

  const L = window.L;
  const pos = [state.lat, state.lng];
  const isIndoor = Boolean(state.aiMode === "indoor" || state.inIndoorRoom);
  const myFloor = Math.round(Number(state.floor || 1));
  const inCustomRoom = Boolean(state?.customRoomId);

  syncMapIndoorFloorplan(state);

  if (inCustomRoom !== lastMapInCustomRoom) {
    lastMapInCustomRoom = inCustomRoom;
    renderDungeonMarkers();
  }

  selfMarker.setLatLng(pos);
  radarCircle.setLatLng(pos);
  if (radarOuterCircle) radarOuterCircle.setLatLng(pos);
  selfAccCircle.setLatLng(pos);
  selfAccCircle.setRadius(clamp(state.accuracy || 15, 4, 120));
  fovCone.setLatLngs(buildConeLatLngs(state.lat, state.lng, state.heading, 85, FOV_H_DEG));

  if (autoFollow) {
    mapInst.panTo(pos, { animate: false });
  }

  entityGroup.clearLayers();
  if (countryGroup) countryGroup.clearLayers();

  const bindClickTip = (marker, lat, lng, htmlContent) => {
    marker.on("click", (ev) => {
      L.DomEvent.stopPropagation(ev);
      showTimedMapTip(lat, lng, htmlContent, EVENT_TIP_DURATION_MS);
    });
  };

  // -1) 自訂對戰房圓形作戰範圍與中心標記
  let roomHudTxt = "";
  if (inCustomRoom && state.customRoom && Number.isFinite(state.customRoom.centerLat) && Number.isFinite(state.customRoom.centerLng)) {
    const rm = state.customRoom;
    const maxR = Number(rm.radiusM || 80);
    const dCenter = Math.round(deps.distMeters(state.lat, state.lng, rm.centerLat, rm.centerLng));
    const isOob = Boolean(state.customRoomOobUntil && now < state.customRoomOobUntil);
    const col = isOob ? COLORS.customRoomOob : COLORS.customRoom;
    roomHudTxt = isOob ? ` · 出界(${dCenter}/${maxR}m)` : ` · 範圍 ${dCenter}/${maxR}m`;

    L.circle([rm.centerLat, rm.centerLng], {
      radius: maxR,
      color: col,
      weight: isOob ? 3 : 2.4,
      dashArray: "8 6",
      fillColor: col,
      fillOpacity: isOob ? 0.14 : 0.08,
      interactive: false,
    }).addTo(entityGroup);

    const centerMk = L.circleMarker([rm.centerLat, rm.centerLng], {
      radius: 6.5,
      color: "#ffffff",
      weight: 2,
      fillColor: col,
      fillOpacity: 0.95,
    }).addTo(entityGroup);
    const modeLbl = rm.mode === "tdm" ? "紅藍隊死鬥" : "個人大亂鬥";
    bindClickTip(
      centerMk,
      rm.centerLat,
      rm.centerLng,
      `${pxIconHtml("sword", 13)} 對戰房 #${escHtml(rm.code || state.customRoomId)} (${modeLbl}) · 半徑 ${maxR}m · 距中心 ${dCenter}m`
    );
  }

  // -0.5) V12-B 工會據點戰作戰圈、外圍節點、主核心、防禦工事與 15 秒指揮官光柱信標
  const gw = state?.guildWarState;
  if (!inCustomRoom && state?.guildWarId && gw && gw.phase !== "ended" && Number.isFinite(gw.centerLat) && Number.isFinite(gw.centerLng)) {
    L.circle([gw.centerLat, gw.centerLng], {
      radius: Number(gw.radiusM || 110),
      color: "#facc15",
      weight: 2.5,
      dashArray: "7 5",
      fillColor: "#facc15",
      fillOpacity: 0.08,
      interactive: false,
    }).addTo(entityGroup);
    (gw.nodes || []).forEach((nd) => {
      if (!nd) return;
      const nMk = L.circleMarker([nd.lat, nd.lng], {
        radius: 6, color: "#0f172a", weight: 1.8,
        fillColor: nd.captured ? "#4ade80" : "#facc15", fillOpacity: 0.95,
      }).addTo(entityGroup);
      bindClickTip(nMk, nd.lat, nd.lng, `${pxIconHtml("flag", 12)} ${escHtml(nd.label)} · ${nd.captured ? "已佔領" : `${Math.round(nd.capturePct || 0)}%`}`);
    });
    if (gw.core) {
      const cMk = L.circleMarker([gw.core.lat, gw.core.lng], {
        radius: 7.5, color: "#ffffff", weight: 2,
        fillColor: gw.core.shieldBroken ? "#ef4444" : "#38bdf8", fillOpacity: 0.96,
      }).addTo(entityGroup);
      bindClickTip(cMk, gw.core.lat, gw.core.lng, `${pxIconHtml("fortress", 13)} ${escHtml(gw.core.label)} · ${gw.core.shieldBroken ? "護盾破除" : "護盾保護中"}`);
    }
    (gw.structures || []).forEach((s) => {
      if (!s || s.hp <= 0) return;
      if (s.kind === "mine" && s.ownerSide !== gw.side) return;
      L.circleMarker([s.lat, s.lng], {
        radius: 4.5, color: "#0f172a", weight: 1.2,
        fillColor: s.ownerSide === "defender" ? "#38bdf8" : "#ef4444", fillOpacity: 0.9,
      }).addTo(entityGroup);
    });
    (gw.beacons || []).forEach((bc) => {
      if (!bc || now >= bc.expiresAt) return;
      const bMk = L.circleMarker([bc.lat, bc.lng], {
        radius: 7, color: "#ffffff", weight: 2,
        fillColor: bc.color || "#facc15", fillOpacity: 0.92,
      }).addTo(entityGroup);
      bindClickTip(bMk, bc.lat, bc.lng, `${pxIconHtml("sparkle", 12)} 指揮信標：${escHtml(bc.label)} (${escHtml(bc.byName)})`);
    });
  }

  // 0) 突圍模式：每 10 分鐘輪換的公園內動態撤出口標示（對戰房內停用）
  let extractHudTxt = "";
  if (!inCustomRoom && state.inDungeon && state.dungeon?.modeId === "extraction") {
    const ex = getActiveExtractionPoint();
    if (ex) {
      const d = Math.round(deps.distMeters(state.lat, state.lng, ex.lat, ex.lng));
      const remTxt = fmtRemainMMSS((ex.expiresAt || now) - now);
      extractHudTxt = ` · 撤離 ${d}m(${remTxt})`;

      L.circle([ex.lat, ex.lng], {
        radius: INTERACT_RANGE_EXTRACT_M,
        color: COLORS.extract,
        weight: 2.2,
        dashArray: "5 4",
        fillColor: COLORS.extract,
        fillOpacity: 0.24,
        interactive: false,
      }).addTo(entityGroup);

      const exMk = L.circleMarker([ex.lat, ex.lng], {
        radius: 9.5,
        color: "#ffffff",
        weight: 2.8,
        fillColor: COLORS.extract,
        fillOpacity: 1,
      }).addTo(entityGroup);
      bindClickTip(exMk, ex.lat, ex.lng, `${pxIconHtml("door", 13)} 公園撤離點 · ${d}m · 剩 ${remTxt} 更換地點（靠近 ${INTERACT_RANGE_EXTRACT_M}m 撤離）`);
    }
  }

  // 0.5) 國家視野：繪製同國其他地區的活躍副本據點（對戰房內停用）
  if (!inCustomRoom && state.mapCountryView && countryGroup && Array.isArray(state.countryDungeonSlots) && state.countryDungeonSlots.length > 0) {
    const localIds = new Set(pendingDungeonItems.map((it) => String(it.id || "")));
    state.countryDungeonSlots.forEach((slot) => {
      if (!slot || !Number.isFinite(slot.lat) || !Number.isFinite(slot.lng)) return;
      if (localIds.has(String(slot.siteId || ""))) return;
      const d = deps.distMeters(state.lat, state.lng, slot.lat, slot.lng);
      const col = resolveDungeonMarkerColor({ status: slot.status, difficulty: slot.difficulty, variantId: `${slot.mode}_${slot.difficulty}` });
      const mk = L.circleMarker([slot.lat, slot.lng], {
        radius: 7,
        color: "#fef08a",
        weight: 2,
        fillColor: col,
        fillOpacity: 0.88,
      }).addTo(countryGroup);
      const statusTxt = slot.status === "active"
        ? `挑戰中 (${escHtml(slot.ownerName || "特勤")})`
        : "冷卻中";
      const code = getCountryFlag(slot.countryCode || state.countryCode);
      bindClickTip(mk, slot.lat, slot.lng, `[${escHtml(code)}] ${pxIconHtml("tower", 13)} ${escHtml(slot.siteName || "副本據點")} [${escHtml(slot.difficulty || "normal")}] · ${statusTxt} · ${fmtDistLabel(d)}`);
    });
  }

  // 1) 戰場隨機事件與 2) 醫療包（對戰房內徹底隱藏外界物件）
  if (!inCustomRoom) {
    const v9 = getV9SceneEntities?.();
    if (v9) {
      (v9.crates || []).forEach((c) => {
        if (!c || c.opened) return;
        if (state.inDungeon && !c.isExtractionDrop && !c.isNestLoot && isHiddenByDungeon(state, c.lat, c.lng)) return;
        const d = Math.round(deps.distMeters(state.lat, state.lng, c.lat, c.lng));
        const cCol = c.isNestLoot ? "#fbbf24" : (CRATE_COLORS[c.tier] || CRATE_COLORS[3]);
        const mk = L.circleMarker([c.lat, c.lng], {
          radius: c.isNestLoot ? 8 : 6,
          color: c.isNestLoot ? "#ef4444" : "#0f172a",
          weight: c.isNestLoot ? 2.4 : 1.8,
          fillColor: cCol,
          fillOpacity: 0.96,
        }).addTo(entityGroup);
        bindClickTip(
          mk,
          c.lat,
          c.lng,
          c.isNestLoot
            ? `${pxIconHtml("crown", 13)} 母巢高階戰利品箱（可 PvP 爭奪）· ${d}m`
            : `${pxIconHtml("box", 13)} T${c.tier || 1} 寶箱 · ${d}m`
        );
      });

      (v9.npcs || []).forEach((npc) => {
        if (!npc) return;
        if (state.inDungeon && isHiddenByDungeon(state, npc.lat, npc.lng)) return;
        const d = Math.round(deps.distMeters(state.lat, state.lng, npc.lat, npc.lng));
        const remTxt = npc.expiresAt ? ` · 剩 ${fmtRemainMMSS(npc.expiresAt - now)}` : "";
        const mk = L.circleMarker([npc.lat, npc.lng], {
          radius: 7.5,
          color: "#ffffff",
          weight: 2,
          fillColor: COLORS.npc,
          fillOpacity: 0.98,
        }).addTo(entityGroup);
        bindClickTip(mk, npc.lat, npc.lng, `${pxIconHtml("npc", 13)} ${escHtml(npc.name)} · ${d}m${remTxt}`);
      });

      (v9.vehicles || []).forEach((veh) => {
        if (!veh || (veh.hp ?? 0) <= 0) return;
        if (isIndoor && Math.round(Number(veh.floor ?? 1)) !== myFloor) return;
        const vLat = veh.dispLat ?? veh.lat;
        const vLng = veh.dispLng ?? veh.lng;
        const d = Math.round(deps.distMeters(state.lat, state.lng, vLat, vLng));
        const k = String(veh.kind || "");
        const iconKeyMap = {
          pickup: "vehicle", ugv: "ugv", humvee: "vehicle", apc: "apc", ifv: "apc", tank: "tank", heli: "heli",
        };
        const vIconKey = iconKeyMap[k] || (veh.isTank ? "tank" : "vehicle");
        const fillCol = k === "heli" ? COLORS.heli : ((k === "humvee" || k === "pickup") ? COLORS.humvee : COLORS.vehicle);
        const rad = (veh.isTank || k === "heli") ? 9.5 : ((k === "humvee" || k === "pickup" || k === "ugv") ? 7.5 : 8.5);
        const mk = L.circleMarker([vLat, vLng], {
          radius: rad,
          color: "#fef08a",
          weight: 2.4,
          fillColor: fillCol,
          fillOpacity: 0.98,
        }).addTo(entityGroup);
        bindClickTip(mk, vLat, vLng, `${pxIconHtml(vIconKey, 13)} [T${veh.tier || 3}] ${escHtml(veh.name)} · ${d}m`);
      });
    }

    state.medkits.forEach((m) => {
      const d = Math.round(deps.distMeters(state.lat, state.lng, m.lat, m.lng));
      const mk = L.circleMarker([m.lat, m.lng], {
        radius: 5,
        color: "#ecfdf5",
        weight: 1.5,
        fillColor: COLORS.medkit,
        fillOpacity: 0.95,
      }).addTo(entityGroup);
      bindClickTip(mk, m.lat, m.lng, `${pxIconHtml("med", 13)} 醫療包 · ${d}m`);
    });
  }

  // 3) 隊友與真人敵人（自訂對戰房嚴格只顯示同房玩家；室內嚴格隱藏異層敵人）
  const mergedPlayers = new Map();
  state.enemies.forEach((e, uid) => mergedPlayers.set(uid, { ...e, _isLocalCell: true }));
  if (!inCustomRoom && state.mapCountryView && state.countryPlayers instanceof Map) {
    state.countryPlayers.forEach((cp, uid) => {
      if (uid === state.uid || mergedPlayers.has(uid)) return;
      mergedPlayers.set(uid, { ...cp, _isLocalCell: false });
    });
  }

  let allyCount = 0;
  let visibleOnlineCount = 1;
  mergedPlayers.forEach((e) => {
    if (!isSameCustomRoomPlane(state, e)) return;
    const isAlly = checkIsAlly(e, state);
    if (isAlly) allyCount += 1;
    if ((e.deadUntil || 0) > now) return;
    if (!isAlly) {
      if (!isSameCombatPlane(state, e)) return;
      if (isIndoor && Math.round(Number(e.floor ?? 1)) !== myFloor) return;
      if (e.inCover && !e.peeking) return;
    }
    visibleOnlineCount += 1;

    const lat = e.dispLat ?? e.lat;
    const lng = e.dispLng ?? e.lng;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const d = deps.distMeters(state.lat, state.lng, lat, lng);
    const shielded = Boolean(e.shieldOn || (e.riotActive && (e.riotHp || 0) > 0));
    const shieldTag = shielded ? ` ${pxIconHtml("shield", 12)}` : "";
    const peekTag = e.peeking ? " [露頭]" : "";
    const codeTag = !inCustomRoom && !e._isLocalCell && e.countryCode ? `[${escHtml(getCountryFlag(e.countryCode))}] ` : "";
    const roomPrefix = inCustomRoom
      ? (state.customRoom?.mode === "tdm" ? (e.customRoomTeam === "red" ? "[紅] " : "[藍] ") : "[FFA] ")
      : (isAlly ? "[隊] " : "");

    if (isAlly) {
      const mk = L.circleMarker([lat, lng], {
        radius: 7.5,
        color: shielded ? COLORS.shield : "#ffffff",
        weight: shielded ? 2.6 : 1.8,
        fillColor: COLORS.ally,
        fillOpacity: 0.98,
      }).addTo(entityGroup);
      bindClickTip(mk, lat, lng, `${codeTag}${roomPrefix}${escHtml(e.codename || "隊友")} [${e.floor || 1}F]${shieldTag}${peekTag} · ${fmtDistLabel(d)}`);
    } else {
      const mk = L.circleMarker([lat, lng], {
        radius: e._isLocalCell ? 7 : 6,
        color: shielded ? COLORS.enemy : "#ffffff",
        weight: shielded ? 2.4 : 1.6,
        fillColor: shielded ? COLORS.shield : (e._isLocalCell ? COLORS.enemy : COLORS.countryEnemy),
        fillOpacity: e._isLocalCell ? 0.95 : 0.85,
      }).addTo(entityGroup);
      bindClickTip(mk, lat, lng, `${codeTag}${roomPrefix}${escHtml(e.codename || "敵人")} [${e.floor || 1}F]${shieldTag}${peekTag} · ${fmtDistLabel(d)}`);
    }
  });

  // 頂部狀態列
  const gpsEl = $("map-gps-info");
  if (gpsEl) {
    const accStr = state.hasGps ? `±${Math.round(state.accuracy)}m` : "--";
    const allyStr = allyCount > 0 ? ` · 隊友 ${allyCount}` : "";
    if (inCustomRoom) {
      gpsEl.textContent = `GPS ${accStr} · 房 #${state.customRoomId} (${visibleOnlineCount}人)${allyStr}${roomHudTxt}`;
    } else {
      const hasAirdrop = pendingDungeonItems.some((it) => it.isAirdrop && (!it.expiresAt || now < it.expiresAt));
      const dropStr = hasAirdrop ? " · 空投中" : "";
      const regionTag = state.mapCountryView
        ? `[${getCountryFlag(state.countryCode)}] ${state.countryCode || "全國"} ${visibleOnlineCount}人`
        : `附近 ${state.enemies.size + 1}人`;
      gpsEl.textContent = `GPS ${accStr} · ${String(Math.round(state.heading)).padStart(3, "0")}° · ${regionTag}${allyStr}${dropStr}${extractHudTxt}`;
    }
  }

  // 4) 副本敵人與喪屍母巢實體、5) 測試標靶（對戰房內徹底隱藏）
  if (!inCustomRoom) {
    if (state.dungeonEnemies && typeof state.dungeonEnemies.forEach === "function") {
      state.dungeonEnemies.forEach((mob) => {
        if ((mob.hp ?? 1) <= 0) return;
        if (isIndoor && Math.round(Number(mob.floor ?? 1)) !== myFloor) return;
        const d = Math.round(deps.distMeters(state.lat, state.lng, mob.lat, mob.lng));
        if (mob.isNest) {
          const pCol = NEST_PHASE_COLORS[mob.nestPhase] || "#a855f7";
          const pLbl = NEST_PHASE_LABELS[mob.nestPhase] || "休眠孵化期";
          const mk = L.circleMarker([mob.lat, mob.lng], {
            radius: 11,
            color: "#fde047",
            weight: 3,
            fillColor: pCol,
            fillOpacity: 0.98,
          }).addTo(entityGroup);
          bindClickTip(mk, mob.lat, mob.lng, `${pxIconHtml("biohazard", 13)} 喪屍母巢 [${pLbl}] · HP ${Math.round(mob.hp)}/${Math.round(mob.maxHp || 1)} · ${d}m`);
          return;
        }
        const mk = L.circleMarker([mob.lat, mob.lng], {
          radius: mob.isBoss ? 9 : 6.5,
          color: "#ffffff",
          weight: mob.isBoss ? 2.5 : 1.8,
          fillColor: COLORS.dungeonEnemy,
          fillOpacity: 0.96,
        }).addTo(entityGroup);
        bindClickTip(mk, mob.lat, mob.lng, `[T${mob.tier || 1}] ${escHtml(mob.name || "副本敵人")} · ${d}m`);
      });
    }

    if (state.targetsEnabled) {
      state.targets.forEach((t) => {
        const d = Math.round(deps.distMeters(state.lat, state.lng, t.lat, t.lng));
        const shielded = Boolean(t.riotActive && (t.riotHp || 0) > 0);
        const mk = L.circleMarker([t.lat, t.lng], {
          radius: 6,
          color: shielded ? COLORS.shield : "#fffbeb",
          weight: shielded ? 2.2 : 1.5,
          fillColor: shielded ? COLORS.shield : COLORS.target,
          fillOpacity: 0.9,
        }).addTo(entityGroup);
        bindClickTip(mk, t.lat, t.lng, `${escHtml(t.codename)}${shielded ? ` ${pxIconHtml("shield", 12)}` : ""} · ${d}m`);
      });
    }
  }

  // 6) 戰術特效（煙霧、手榴彈、火箭）
  fxGroup.clearLayers();
  state.smokes.forEach((s) => {
    L.circle([s.lat, s.lng], {
      radius: SMOKE_RADIUS_M,
      color: COLORS.smoke,
      weight: 1,
      fillColor: "#94a3b8",
      fillOpacity: 0.5,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingGrenades.forEach((g) => {
    if (isIndoor && g.floor != null && Math.round(Number(g.floor)) !== myFloor) return;
    L.circleMarker([g.lat, g.lng], {
      radius: 5,
      color: g.type === "flash" ? COLORS.flash : "#e2e8f0",
      weight: 2,
      fillColor: g.type === "flash" ? COLORS.flash : "#e2e8f0",
      fillOpacity: 0.75,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingRockets.forEach((rk) => {
    if (isIndoor && rk.floor != null && Math.round(Number(rk.floor)) !== myFloor) return;
    L.circle([rk.lat, rk.lng], {
      radius: ROCKET_BLAST_M,
      color: COLORS.rocket,
      weight: 1.5,
      dashArray: "3 3",
      fillColor: COLORS.rocket,
      fillOpacity: 0.25,
      interactive: false,
    }).addTo(fxGroup);
  });

  // 7) 裝備火箭預覽射線與 15m 爆傷圈
  rocketGroup.clearLayers();
  if (state.rocketEquipped) {
    const dest = deps.offsetLatLng(state.lat, state.lng, state.rocketDist, state.heading);
    const danger = state.rocketDist <= ROCKET_BLAST_M;
    const col = danger ? COLORS.enemy : COLORS.rocket;
    L.polyline([pos, [dest.lat, dest.lng]], {
      color: col,
      weight: 2,
      dashArray: "6 4",
      interactive: false,
    }).addTo(rocketGroup);
    L.circle([dest.lat, dest.lng], {
      radius: ROCKET_BLAST_M,
      color: col,
      weight: 2,
      dashArray: "4 3",
      fillColor: col,
      fillOpacity: danger ? 0.32 : 0.22,
      interactive: false,
    }).addTo(rocketGroup);
  }
}
