// ==========================================================
// GLOBAL AR HUNT V12 - PC 專屬實境大眾交通系統（路邊小黃＋縣市地圖選點／180m 嚴格車站／450m 嚴格機場）(transit.js)
// 1. 計程車：點擊「呼叫計程車」→ 3D 台灣小黃駛至馬路邊停靠 → 走近按 [F] 上車 → 跳出 Leaflet 縣市地圖點選任意地點（依距離計費）
// 2. 火車：嚴格要求位於台鐵車站 180m 內才可購票乘車，未在車站旁時顯示最近車站距離並禁用購票
// 3. 飛機：嚴格要求位於機場航廈 450m 內才可登機（含桃園國際機場 TPE、松山、台中、高雄、花蓮、台東、澎湖、金門及國際航點）
// 4. 抵達後自動同步當地 OSM 建築／公園、Open-Meteo 天氣與當地時區晝夜，並寫入 PC 存活座標
// ==========================================================
import { $, clamp, normDeg, distMeters, offsetLatLng, bearingDeg, fmtMMSS, escHtml } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { refreshNearbyBuildings, snapToNearestRoadOutsideBuildings } from "./buildings.js?v=12.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=12.0";
import { refreshLocalWeather } from "./weather_sky.js?v=12.0";
import { getStrongholdRecord } from "./guild_war.js?v=12.0";
import { TAIWAN_GUILD_STRONGHOLDS } from "./guild_strongholds_data.js?v=12.0";
import { savePcLastAlivePos, buildRoadNetworkApproachPath } from "./pc_controls.js?v=12.0";

const TAXI_CD_MS = 2 * 60 * 1000;
const TRAIN_CD_MS = 5 * 60 * 1000;
const DOMESTIC_FLIGHT_CD_MS = 8 * 60 * 1000;
const INTL_FLIGHT_CD_MS = 15 * 60 * 1000;

export const TRAIN_BOARD_MAX_M = 180;
export const AIRPORT_BOARD_MAX_M = 450;
export const TAXI_COUNTY_RADIUS_M = 25000; // 同縣市最大計程車載運半徑 25km

export const TAIWAN_TRA_STATIONS = [
  { id: "tra_keelung",  city: "基隆市", name: "基隆車站",   lat: 25.1314, lng: 121.7393 },
  { id: "tra_taipei",   city: "台北市", name: "台北車站",   lat: 25.0468, lng: 121.5171 },
  { id: "tra_banqiao",  city: "新北市", name: "板橋車站",   lat: 25.0138, lng: 121.4642 },
  { id: "tra_taoyuan",  city: "桃園市", name: "桃園車站",   lat: 24.9896, lng: 121.3137 },
  { id: "tra_zhongli",  city: "桃園市", name: "中壢車站",   lat: 24.9539, lng: 121.2254 },
  { id: "tra_hsinchu",  city: "新竹市", name: "新竹車站",   lat: 24.8020, lng: 120.9712 },
  { id: "tra_miaoli",   city: "苗栗縣", name: "苗栗車站",   lat: 24.5697, lng: 120.8226 },
  { id: "tra_taichung", city: "台中市", name: "台中車站",   lat: 24.1376, lng: 120.6844 },
  { id: "tra_changhua", city: "彰化縣", name: "彰化車站",   lat: 24.0819, lng: 120.5389 },
  { id: "tra_douliu",   city: "雲林縣", name: "斗六車站",   lat: 23.7114, lng: 120.5415 },
  { id: "tra_chiayi",   city: "嘉義市", name: "嘉義車站",   lat: 23.4793, lng: 120.4416 },
  { id: "tra_tainan",   city: "台南市", name: "台南車站",   lat: 22.9974, lng: 120.2121 },
  { id: "tra_zuoying",  city: "高雄市", name: "新左營車站", lat: 22.6879, lng: 120.3072 },
  { id: "tra_kaohsiung",city: "高雄市", name: "高雄車站",   lat: 22.6386, lng: 120.3022 },
  { id: "tra_pingtung", city: "屏東縣", name: "屏東車站",   lat: 22.6691, lng: 120.4867 },
  { id: "tra_yilan",    city: "宜蘭縣", name: "宜蘭車站",   lat: 24.7547, lng: 121.7576 },
  { id: "tra_hualien",  city: "花蓮縣", name: "花蓮車站",   lat: 23.9926, lng: 121.6024 },
  { id: "tra_taitung",  city: "台東縣", name: "台東車站",   lat: 22.7939, lng: 121.1236 },
];

export const DOMESTIC_AIRPORTS = [
  { id: "ap_tpe", code: "TPE", city: "桃園市", name: "桃園國際機場", lat: 25.0797, lng: 121.2342, fare: 550 },
  { id: "ap_tsa", code: "TSA", city: "台北市", name: "台北松山機場", lat: 25.0694, lng: 121.5525, fare: 550 },
  { id: "ap_rmq", code: "RMQ", city: "台中市", name: "台中國際機場", lat: 24.2647, lng: 120.6206, fare: 550 },
  { id: "ap_khh", code: "KHH", city: "高雄市", name: "高雄小港機場", lat: 22.5771, lng: 120.3500, fare: 600 },
  { id: "ap_hun", code: "HUN", city: "花蓮縣", name: "花蓮航空站",   lat: 24.0231, lng: 121.6178, fare: 550 },
  { id: "ap_ttt", code: "TTT", city: "台東縣", name: "台東豐年機場", lat: 22.7550, lng: 121.1017, fare: 600 },
  { id: "ap_mzg", code: "MZG", city: "澎湖縣", name: "澎湖馬公機場", lat: 23.5687, lng: 119.6283, fare: 720 },
  { id: "ap_knh", code: "KNH", city: "金門縣", name: "金門尚義機場", lat: 24.4279, lng: 118.3592, fare: 800 },
];

export const INTERNATIONAL_AIRPORTS = [
  { id: "ap_hnd", code: "HND", city: "日本·東京",   name: "東京羽田／新宿區", lat: 35.6895, lng: 139.6917, fare: 1600 },
  { id: "ap_kix", code: "KIX", city: "日本·大阪",   name: "大阪難波／梅田",   lat: 34.6937, lng: 135.5023, fare: 1550 },
  { id: "ap_icn", code: "ICN", city: "韓國·首爾",   name: "首爾明洞／首爾站", lat: 37.5547, lng: 126.9707, fare: 1500 },
  { id: "ap_hkg", code: "HKG", city: "香港",        name: "香港中環廣場",     lat: 22.2819, lng: 114.1588, fare: 1500 },
  { id: "ap_bkk", code: "BKK", city: "泰國·曼谷",   name: "曼谷暹羅廣場",     lat: 13.7460, lng: 100.5347, fare: 1750 },
  { id: "ap_sin", code: "SIN", city: "新加坡",      name: "新加坡濱海灣",     lat: 1.2834,  lng: 103.8607, fare: 1850 },
  { id: "ap_syd", code: "SYD", city: "澳洲·雪梨",   name: "雪梨環形碼頭",     lat: -33.8610,lng: 151.2108, fare: 2400 },
  { id: "ap_lhr", code: "LHR", city: "英國·倫敦",   name: "倫敦特拉法加廣場", lat: 51.5080, lng: -0.1281,  fare: 2800 },
  { id: "ap_jfk", code: "JFK", city: "美國·紐約",   name: "紐約時代廣場",     lat: 40.7580, lng: -73.9855, fare: 3000 },
];

let deps = null;
let currentTransitTab = "taxi";
let taxiMap = null;
let taxiCircle = null;
let taxiOriginMarker = null;
let taxiDestMarker = null;
let taxiPickedDest = null;

export function initTransitSystem(injectedDeps) {
  deps = injectedDeps;
}

export function getNearestTrainStation(lat, lng) {
  let best = TAIWAN_TRA_STATIONS[1];
  let bestD = Infinity;
  TAIWAN_TRA_STATIONS.forEach((s) => {
    const d = distMeters(lat, lng, s.lat, s.lng);
    if (d < bestD) { bestD = d; best = s; }
  });
  return { station: best, distM: bestD, inRange: bestD <= TRAIN_BOARD_MAX_M };
}

export function getNearestAirport(lat, lng) {
  const all = [...DOMESTIC_AIRPORTS, ...INTERNATIONAL_AIRPORTS];
  let best = all[0];
  let bestD = Infinity;
  all.forEach((a) => {
    const d = distMeters(lat, lng, a.lat, a.lng);
    if (d < bestD) { bestD = d; best = a; }
  });
  return { airport: best, distM: bestD, inRange: bestD <= AIRPORT_BOARD_MAX_M };
}

function calcTaxiFareByDist(distM) {
  const km = Math.max(0.1, distM / 1000);
  return Math.round(clamp(30 + km * 9, 30, 220));
}

function checkTransitGuards(st, now, mode) {
  if (st.platform !== "pc") {
    return "大眾交通系統僅供 PC 虛擬街道模式使用（手機請透過真實 GPS 移動）！";
  }
  if (now < (st.deadUntil || 0)) return "陣亡倒數中無法搭乘交通工具！";
  if (st.pcInsideBuilding) return "建築室內無法呼叫計程車或大眾交通，請先走出戶外道路！";
  if (st.swimming || st.underwater) return "水中無法呼叫計程車或搭乘大眾交通！請先游回岸邊";
  if (!st.devTestMode && (now - Number(st.lastCombatAt || 0) < 12000)) {
    const remSec = Math.max(1, Math.ceil((12000 - (now - Number(st.lastCombatAt || 0))) / 1000));
    return `交火戰鬥中無法呼叫載具或計程車（請脫戰 ${remSec} 秒後再試）`;
  }
  if (now < (st.shieldLockUntil || 0)) {
    return `交戰鎖定中無法搭車／登機（剩餘 ${fmtMMSS(st.shieldLockUntil - now)}）`;
  }
  if (st.inDungeon || st.inExtraction || st.inRandomZombie) return "副本戰鬥進行中無法使用大眾交通！";
  if (st.customRoomId) return "自訂對戰房內無法使用大眾交通！";
  if (st.guildWarId) return "工會據點戰進行中無法搭乘大眾交通！";

  const cds = st.transitCdUntil || {};
  const cdEnd = Number(cds[mode] || 0);
  if (!st.devTestMode && now < cdEnd) {
    return `此交通方式冷卻中（剩餘 ${fmtMMSS(cdEnd - now)}）`;
  }
  return "";
}

function applyGuildWarSafeDrop(lat, lng, strongholdId = "") {
  let targetSh = strongholdId ? TAIWAN_GUILD_STRONGHOLDS.find((s) => s.id === strongholdId) : null;
  if (!targetSh) {
    targetSh = TAIWAN_GUILD_STRONGHOLDS.find((s) => distMeters(lat, lng, s.lat, s.lng) < (s.radiusM || 65) + 20) || null;
  }
  if (targetSh) {
    const rec = getStrongholdRecord?.(targetSh.id);
    if (rec && (rec.phase === "battle" || rec.phase === "prep")) {
      const safePt = offsetLatLng(targetSh.lat, targetSh.lng, (targetSh.radiusM || 65) + 80, 135);
      return { lat: safePt.lat, lng: safePt.lng, diverted: true, siteName: targetSh.name };
    }
  }
  return { lat, lng, diverted: false, siteName: "" };
}

// ── 召喚 3D 台灣小黃計程車沿真實路網開到路邊（玩家走近按 F 上車後才開地圖選目的地）──
export function summonRoadsideTaxi() {
  const st = deps?.getState?.();
  if (!st || !deps) return false;
  const now = deps.now ? deps.now() : Date.now();
  const guardErr = checkTransitGuards(st, now, "taxi");
  if (guardErr) {
    deps.showToast?.(guardErr, 2200);
    return false;
  }
  if (st.pcVehicleKind) {
    deps.showToast?.("請先按 [F] 下車再呼叫計程車！", 2000);
    return false;
  }
  const head = Number(st.heading || 0);
  const approach = buildRoadNetworkApproachPath(st.lat, st.lng, head);
  if (!approach) {
    deps.showToast?.("附近無連通道路可供計程車駛入，請移步至街道路邊再呼叫！", 2400);
    return false;
  }
  const { targetPt, startPt, waypoints, arriveHead } = approach;

  st.pcTaxi = {
    lat: startPt.lat,
    lng: startPt.lng,
    startLat: startPt.lat,
    startLng: startPt.lng,
    targetLat: targetPt.lat,
    targetLng: targetPt.lng,
    roadPath: waypoints,
    heading: arriveHead,
    wheelSpinRad: 0,
    calledAt: now,
    arriveEndAt: now + 1850,
    arrived: false,
  };
  deps.playTone?.("ok");
  deps.closeAllModals?.();
  deps.showToast?.("已呼叫小黃計程車！車輛正沿真實路網開往路邊，停妥後請走近按 [F] 上車並選擇目的地", 3200);
  return true;
}

// ── 上車後開啟 Leaflet 縣市計程車目的地挑選地圖 ──
export function openTaxiDestinationMapModal() {
  const st = deps?.getState?.();
  if (!st || !deps) return;
  const lat = Number.isFinite(st.lat) ? st.lat : 25.0478;
  const lng = Number.isFinite(st.lng) ? st.lng : 121.5170;
  const nearTra = getNearestTrainStation(lat, lng);
  const nearAir = getNearestAirport(lat, lng);
  const cityLabel = nearTra.distM < 35000 ? nearTra.station.city : "當地縣市";

  taxiPickedDest = null;
  if ($("taxi-map-title")) $("taxi-map-title").textContent = `計程車導航 · ${cityLabel}範圍內自由點擊目的地`;
  if ($("taxi-map-info")) $("taxi-map-info").textContent = "請點擊藍色圓圈內（同縣市 25km 內）任意街道、車站或機場作為下車點";
  const goBtn = $("btn-taxi-map-go");
  if (goBtn) {
    goBtn.disabled = true;
    goBtn.textContent = "請先點擊地圖選擇目的地";
  }

  // 快捷導航鈕（若最近車站／機場在 25km 計程車範圍內，可一鍵鎖點直達搭火車／搭飛機！）
  const quickRow = $("taxi-map-quick");
  if (quickRow) {
    const qBtns = [];
    if (nearTra.distM <= TAXI_COUNTY_RADIUS_M && nearTra.distM > 50) {
      qBtns.push({ label: `直達 ${nearTra.station.name} (${(nearTra.distM / 1000).toFixed(1)}km)`, lat: nearTra.station.lat, lng: nearTra.station.lng, name: nearTra.station.name });
    }
    if (nearAir.distM <= TAXI_COUNTY_RADIUS_M && nearAir.distM > 80) {
      qBtns.push({ label: `直達 ${nearAir.airport.name} (${(nearAir.distM / 1000).toFixed(1)}km)`, lat: nearAir.airport.lat, lng: nearAir.airport.lng, name: nearAir.airport.name });
    }
    quickRow.innerHTML = qBtns.map((b, i) =>
      `<button type="button" class="btn-mini js-taxi-quick" data-idx="${i}">${escHtml(b.label)}</button>`
    ).join("");
    quickRow.querySelectorAll(".js-taxi-quick").forEach((btn) => {
      btn.addEventListener("click", () => {
        const b = qBtns[Number(btn.dataset.idx)];
        if (b) pickTaxiDestPoint(lat, lng, b.lat, b.lng, b.name);
      });
    });
  }

  deps.openModal?.("modal-taxi-map");

  if (goBtn) {
    const fresh = goBtn.cloneNode(true);
    goBtn.parentNode?.replaceChild(fresh, goBtn);
    fresh.addEventListener("click", () => {
      if (!taxiPickedDest) return;
      executeTransit("taxi", taxiPickedDest);
    });
  }

  setTimeout(() => {
    const mapDiv = $("taxi-dest-leaflet");
    if (!mapDiv || typeof window.L === "undefined") return;
    if (!taxiMap) {
      taxiMap = window.L.map(mapDiv, { zoomControl: true }).setView([lat, lng], 13);
      window.L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap",
        maxZoom: 19,
      }).addTo(taxiMap);
      taxiMap.on("click", (e) => {
        if (e?.latlng) pickTaxiDestPoint(lat, lng, e.latlng.lat, e.latlng.lng, "");
      });
    } else {
      taxiMap.invalidateSize();
      taxiMap.setView([lat, lng], 13);
    }
    setTimeout(() => { try { taxiMap?.invalidateSize(); } catch (_) {} }, 220);
    if (taxiCircle) taxiCircle.remove();
    if (taxiOriginMarker) taxiOriginMarker.remove();
    if (taxiDestMarker) { taxiDestMarker.remove(); taxiDestMarker = null; }
    taxiCircle = window.L.circle([lat, lng], {
      radius: TAXI_COUNTY_RADIUS_M,
      color: "#38bdf8",
      weight: 1.5,
      fillColor: "#38bdf8",
      fillOpacity: 0.06,
    }).addTo(taxiMap);
    taxiOriginMarker = window.L.circleMarker([lat, lng], {
      radius: 7, color: "#2ef2b8", fillColor: "#2ef2b8", fillOpacity: 0.9,
    }).addTo(taxiMap).bindTooltip("目前位置");
  }, 80);
}

function pickTaxiDestPoint(origLat, origLng, destLat, destLng, customName = "") {
  const d = distMeters(origLat, origLng, destLat, destLng);
  if (d > TAXI_COUNTY_RADIUS_M) {
    deps?.showToast?.(`超出同縣市計程車範圍 (${(TAXI_COUNTY_RADIUS_M / 1000).toFixed(0)}km)！跨縣市請搭車至火車站或機場`, 2400);
    return;
  }
  const fare = calcTaxiFareByDist(d);
  const label = customName || `指定地點 (${destLat.toFixed(4)}, ${destLng.toFixed(4)})`;
  taxiPickedDest = { name: label, lat: destLat, lng: destLng, fare };

  if (taxiMap && typeof window.L !== "undefined") {
    if (!taxiDestMarker) {
      taxiDestMarker = window.L.circleMarker([destLat, destLng], {
        radius: 8, color: "#facc15", fillColor: "#f59e0b", fillOpacity: 0.9, weight: 2.5,
      }).addTo(taxiMap);
    } else {
      taxiDestMarker.setLatLng([destLat, destLng]);
    }
  }
  if ($("taxi-map-info")) {
    $("taxi-map-info").textContent = `目的地：${label} · 距離 ${(d / 1000).toFixed(2)}km · 車資 ${fare} 戰爭信用`;
  }
  const goBtn = $("btn-taxi-map-go");
  if (goBtn) {
    goBtn.disabled = false;
    goBtn.textContent = `搭車出發 (${fare} 戰爭信用)`;
  }
}

async function executeTransit(mode, dest) {
  const st = deps?.getState?.();
  if (!st || !deps || !dest) return;
  const now = deps.now ? deps.now() : Date.now();

  const guardErr = checkTransitGuards(st, now, mode);
  if (guardErr) {
    deps.showToast?.(guardErr, 2200);
    return;
  }

  // 嚴格檢核車站／機場鄰近距離（避免不在車站或機場旁卻能憑空搭車／起飛）
  if (mode === "train") {
    const near = getNearestTrainStation(st.lat, st.lng);
    if (!near.inRange) {
      deps.showToast?.(`必須位於台鐵車站 ${TRAIN_BOARD_MAX_M}m 內才能搭火車！（最近：${near.station.name} · ${(near.distM / 1000).toFixed(2)}km）`, 2800);
      return;
    }
  } else if (mode === "flight") {
    const near = getNearestAirport(st.lat, st.lng);
    if (!near.inRange) {
      deps.showToast?.(`必須位於機場航廈 ${AIRPORT_BOARD_MAX_M}m 內才能搭機！（最近：${near.airport.name} · ${(near.distM / 1000).toFixed(2)}km）`, 2800);
      return;
    }
  }

  const fare = Math.max(0, Number(dest.fare || 0));
  if (!st.devTestMode && (st.coins || 0) < fare) {
    deps.showToast?.(`戰爭信用不足！需要 ${fare} 幣（目前 ${st.coins || 0}）`, 2000);
    return;
  }

  if (!st.devTestMode) {
    st.coins = Math.max(0, (st.coins || 0) - fare);
  }

  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.pcParkedVehicle = null;
  st.pcTaxi = null;
  st.altitudeM = 0;
  st.pcCamMode = "first";

  const safe = applyGuildWarSafeDrop(dest.lat, dest.lng, dest.strongholdId || "");
  st.lat = safe.lat;
  st.lng = safe.lng;
  savePcLastAlivePos(st.uid, st.lat, st.lng);

  if (!st.transitCdUntil || typeof st.transitCdUntil !== "object") {
    st.transitCdUntil = { taxi: 0, train: 0, flight: 0 };
  }
  const cdMs = mode === "taxi"
    ? TAXI_CD_MS
    : (mode === "train" ? TRAIN_CD_MS : (dest.isIntl ? INTL_FLIGHT_CD_MS : DOMESTIC_FLIGHT_CD_MS));
  if (!st.devTestMode) st.transitCdUntil[mode] = now + cdMs;

  deps.captureAcLedger?.();
  deps.playTone?.("ok");
  deps.closeAllModals?.();

  const label = mode === "taxi" ? "計程車抵達" : (mode === "train" ? "火車到站" : "班機降落");
  deps.showToast?.(
    safe.diverted
      ? `${label}：${dest.name}（該據點交戰中，已於外圍 80m 安全下車）`
      : `${label}：${dest.name}（扣除 ${fare} 幣，正在同步當地街景與即時天氣）`,
    3000
  );

  refreshNearbyBuildings?.(st.lat, st.lng, true)?.then?.(() => {
    const snapped = snapToNearestRoadOutsideBuildings(st.lat, st.lng, 120);
    if (snapped?.snapped) {
      st.lat = snapped.lat;
      st.lng = snapped.lng;
      savePcLastAlivePos(st.uid, st.lat, st.lng);
      deps.syncSelf?.(true);
    }
  });
  refreshNearbyParkSites?.(st.lat, st.lng, true);
  refreshLocalWeather?.(st.lat, st.lng, true);
  deps.updateGeoRegionState?.(true);
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

export function openTransitModal(tab = "taxi") {
  const st = deps?.getState?.();
  if (st && st.platform !== "pc") {
    deps?.showToast?.("大眾交通轉場僅支援 PC 虛擬街道模式！", 2000);
    return;
  }
  currentTransitTab = tab || "taxi";
  deps?.openModal?.("modal-transit");
  renderTransitModal();
}

export function renderTransitModal() {
  const body = $("transit-modal-body");
  const st = deps?.getState?.();
  if (!body || !st) return;
  const now = deps?.now ? deps.now() : Date.now();
  const lat = Number.isFinite(st.lat) ? st.lat : 25.0478;
  const lng = Number.isFinite(st.lng) ? st.lng : 121.5170;

  const cds = st.transitCdUntil || {};
  const cdText = (m) => {
    const rem = Number(cds[m] || 0) - now;
    return (!st.devTestMode && rem > 0) ? `冷卻 ${fmtMMSS(rem)}` : "可搭乘";
  };

  let html = `
    <div class="coin-banner" style="margin-bottom:8px;">
      <div>
        <div class="muted">PC 實境交通系統 · 目前戰爭信用</div>
        <div class="coin-balance">${pxIconHtml("coin", 16)} <b>${st.devTestMode ? "∞ (測試)" : (st.coins || 0)}</b></div>
      </div>
      <div class="muted" style="font-size:11px;text-align:right;">
        座標 ${lat.toFixed(4)}, ${lng.toFixed(4)}
      </div>
    </div>
    <div class="shop-tabs" style="margin-bottom:8px;">
      <button type="button" class="shop-tab ${currentTransitTab === "taxi" ? "active" : ""}" data-ttab="taxi">${pxIconHtml("taxi", 14)} 計程車 (${cdText("taxi")})</button>
      <button type="button" class="shop-tab ${currentTransitTab === "train" ? "active" : ""}" data-ttab="train">${pxIconHtml("train", 14)} 台鐵車站 (${cdText("train")})</button>
      <button type="button" class="shop-tab ${currentTransitTab === "flight" ? "active" : ""}" data-ttab="flight">${pxIconHtml("plane", 14)} 機場航班 (${cdText("flight")})</button>
    </div>
  `;

  if (currentTransitTab === "taxi") {
    const nearTra = getNearestTrainStation(lat, lng);
    const nearAir = getNearestAirport(lat, lng);
    const hasTaxiWaiting = Boolean(st.pcTaxi);
    const txDist = hasTaxiWaiting ? distMeters(lat, lng, st.pcTaxi.lat, st.pcTaxi.lng) : 0;

    html += `
      <div class="stats-box" style="margin-top:0;margin-bottom:10px;line-height:1.6;">
        <b>${pxIconHtml("taxi", 15)} 實境路邊叫車（縣市內自由點選目的地）</b><br/>
        <span class="muted" style="font-size:11.5px;">
          點擊下方「呼叫計程車」後，3D 台灣小黃將開到你面前的馬路邊停靠。<br/>
          走近車門按 <b>[F]</b> 上車後，會開啟地圖讓你自由點選同縣市（25km 內）任意街道、火車站或機場下車！
        </span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
        <button type="button" id="btn-call-roadside-taxi" class="btn-primary" style="flex:1;">
          ${pxIconHtml("taxi", 15)} ${hasTaxiWaiting ? `重新呼叫計程車到路邊（目前車距 ${txDist.toFixed(1)}m）` : "呼叫台灣小黃到路邊停靠"}
        </button>
        ${hasTaxiWaiting ? `<button type="button" id="btn-cancel-roadside-taxi" class="btn-secondary">取消叫車</button>` : ""}
      </div>
      <div class="muted" style="font-size:11px;line-height:1.5;">
        附近交通樞紐參考：最近台鐵 <b>${escHtml(nearTra.station.name)}</b>（${(nearTra.distM / 1000).toFixed(2)}km）｜最近機場 <b>${escHtml(nearAir.airport.name)}</b>（${(nearAir.distM / 1000).toFixed(2)}km）
      </div>
    `;
    body.innerHTML = html;
    $("btn-call-roadside-taxi")?.addEventListener("click", () => summonRoadsideTaxi());
    $("btn-cancel-roadside-taxi")?.addEventListener("click", () => {
      st.pcTaxi = null;
      deps.showToast?.("已取消路邊計程車預約", 1500);
      renderTransitModal();
    });
  } else if (currentTransitTab === "train") {
    const near = getNearestTrainStation(lat, lng);
    const canBoard = near.inRange;
    const trainList = TAIWAN_TRA_STATIONS.map((s) => {
      const km = distMeters(lat, lng, s.lat, s.lng) / 1000;
      const fare = Math.max(100, Math.min(450, Math.round(100 + km * 1.15)));
      return { ...s, km, fare };
    });

    html += canBoard
      ? `<div class="stats-box" style="margin:0 0 8px 0;border-color:rgba(46,242,184,0.45);color:#2ef2b8;font-size:12px;">已位於「${escHtml(near.station.name)}」站區內（距離 ${Math.round(near.distM)}m ≤ ${TRAIN_BOARD_MAX_M}m），可購票跨縣市乘車！</div>`
      : `<div class="stats-box" style="margin:0 0 8px 0;border-color:rgba(250,204,21,0.55);color:#fde047;font-size:12px;">
          尚未抵達台鐵車站附近（需於車站 ${TRAIN_BOARD_MAX_M}m 內才能購票搭車）。<br/>
          最近車站：<b>${escHtml(near.station.name)}</b>（距離 <b>${(near.distM / 1000).toFixed(2)}km</b>）— 請先步行、開車或呼叫計程車前往車站！
         </div>`;

    html += `<div class="shop-grid">`;
    trainList.forEach((s, idx) => {
      const isHere = s.id === near.station.id && canBoard;
      html += `
        <div class="shop-card">
          <div class="shop-card-top">
            <span class="shop-card-name">${pxIconHtml("train", 14)} ${escHtml(s.name)}</span>
            <span class="muted" style="font-size:10px;">${escHtml(s.city)} · ${s.km.toFixed(0)}km</span>
          </div>
          <div class="shop-card-foot">
            <span class="muted">${s.fare} 戰爭信用</span>
            <button type="button" class="${canBoard && !isHere ? "btn-primary" : "btn-secondary"} btn-transit-go" data-mode="train" data-idx="${idx}" ${!canBoard || isHere ? "disabled" : ""} style="font-size:11px;">${isHere ? "目前所在站" : (canBoard ? "購票乘車" : "需至車站內")}</button>
          </div>
        </div>
      `;
    });
    html += `</div>`;
    body.innerHTML = html;
    body.querySelectorAll(".btn-transit-go").forEach((btn) => {
      btn.addEventListener("click", () => executeTransit("train", trainList[Number(btn.dataset.idx)]));
    });
  } else {
    const near = getNearestAirport(lat, lng);
    const canBoard = near.inRange;
    const domList = DOMESTIC_AIRPORTS.map((a) => ({ ...a, isIntl: false }));
    const intlList = INTERNATIONAL_AIRPORTS.map((a) => ({ ...a, isIntl: true }));

    html += canBoard
      ? `<div class="stats-box" style="margin:0 0 8px 0;border-color:rgba(46,242,184,0.45);color:#2ef2b8;font-size:12px;">已位於「${escHtml(near.airport.name)}」航廈範圍內（距離 ${Math.round(near.distM)}m ≤ ${AIRPORT_BOARD_MAX_M}m），可購買國內／國際機票登機！</div>`
      : `<div class="stats-box" style="margin:0 0 8px 0;border-color:rgba(250,204,21,0.55);color:#fde047;font-size:12px;">
          尚未抵達機場附近（需於機場航廈 ${AIRPORT_BOARD_MAX_M}m 內才能辦理登機）。<br/>
          最近機場：<b>${escHtml(near.airport.name)}</b>（距離 <b>${(near.distM / 1000).toFixed(2)}km</b>）— 請先呼叫計程車或移動至機場！
         </div>`;

    html += `<div class="bag-section-title">${pxIconHtml("plane", 14)} 國內／離島航線</div><div class="shop-grid" style="margin-bottom:10px;">`;
    domList.forEach((a, idx) => {
      const isHere = a.id === near.airport.id && canBoard;
      html += `
        <div class="shop-card">
          <div class="shop-card-top">
            <span class="shop-card-name">${pxIconHtml("plane", 14)} ${escHtml(a.name)}</span>
            <span class="muted" style="font-size:10px;">${a.code}</span>
          </div>
          <div class="shop-card-foot">
            <span class="muted">${a.fare} 戰爭信用</span>
            <button type="button" class="${canBoard && !isHere ? "btn-primary" : "btn-secondary"} btn-transit-dom" data-idx="${idx}" ${!canBoard || isHere ? "disabled" : ""} style="font-size:11px;">${isHere ? "目前機場" : (canBoard ? "登機起飛" : "需至機場內")}</button>
          </div>
        </div>
      `;
    });
    html += `</div><div class="bag-section-title">${pxIconHtml("globe", 14)} 國際航線（全球實境同步）</div><div class="shop-grid">`;
    intlList.forEach((a, idx) => {
      html += `
        <div class="shop-card">
          <div class="shop-card-top">
            <span class="shop-card-name">${pxIconHtml("globe", 14)} ${escHtml(a.name)}</span>
            <span class="muted" style="font-size:10px;">${escHtml(a.city)}</span>
          </div>
          <div class="shop-card-foot">
            <span class="muted">${a.fare} 戰爭信用</span>
            <button type="button" class="${canBoard ? "btn-primary" : "btn-secondary"} btn-transit-intl" data-idx="${idx}" ${!canBoard ? "disabled" : ""} style="font-size:11px;">${canBoard ? "國際航班" : "需至機場內"}</button>
          </div>
        </div>
      `;
    });
    html += `</div>`;
    body.innerHTML = html;
    body.querySelectorAll(".btn-transit-dom").forEach((btn) => {
      btn.addEventListener("click", () => executeTransit("flight", domList[Number(btn.dataset.idx)]));
    });
    body.querySelectorAll(".btn-transit-intl").forEach((btn) => {
      btn.addEventListener("click", () => executeTransit("flight", intlList[Number(btn.dataset.idx)]));
    });
  }

  body.querySelectorAll("[data-ttab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentTransitTab = btn.dataset.ttab || "taxi";
      renderTransitModal();
    });
  });
}
