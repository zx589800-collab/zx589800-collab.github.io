// ==========================================================
// GLOBAL AR HUNT V12 - PC 專屬付費大眾交通系統（計程車／台鐵車站／國內與國際航班）(transit.js)
// 1. 呼叫計程車：前往當前縣市內任意方位／地標（30~180 戰爭信用，2 分鐘冷卻）
// 2. 搭乘火車：全台 18 座台鐵主要車站跨縣市移動（100~450 戰爭信用，5 分鐘冷卻；若車站正處工會戰自動安全降落外圍 80m）
// 3. 機場航班：國內／離島航線（500~800 幣，8 分鐘冷卻）與 9 大國際航點（1,500~3,000 幣，15 分鐘冷卻）
// 4. 嚴格限定 PC 模擬模式，抵達後即時重新載入當地 OSM 建築／公園、Open-Meteo 天氣與當地時區晝夜！
// ==========================================================
import { $, distMeters, offsetLatLng, fmtMMSS, escHtml } from "./utils.js?v=12.0";
import { pxIconHtml } from "./pixel_icons.js?v=12.0";
import { refreshNearbyBuildings } from "./buildings.js?v=12.0";
import { refreshNearbyParkSites } from "./dungeon.js?v=12.0";
import { refreshLocalWeather } from "./weather_sky.js?v=12.0";
import { getStrongholdRecord } from "./guild_war.js?v=12.0";
import { TAIWAN_GUILD_STRONGHOLDS } from "./guild_strongholds_data.js?v=12.0";

const TAXI_CD_MS = 2 * 60 * 1000;
const TRAIN_CD_MS = 5 * 60 * 1000;
const DOMESTIC_FLIGHT_CD_MS = 8 * 60 * 1000;
const INTL_FLIGHT_CD_MS = 15 * 60 * 1000;

export const TAIWAN_TRA_STATIONS = [
  { id: "tra_keelung",  city: "基隆市", name: "基隆車站",   lat: 25.1318, lng: 121.7388 },
  { id: "tra_taipei",   city: "台北市", name: "台北車站",   lat: 25.0478, lng: 121.5170 },
  { id: "tra_banqiao",  city: "新北市", name: "板橋車站",   lat: 25.0143, lng: 121.4638 },
  { id: "tra_taoyuan",  city: "桃園市", name: "桃園車站",   lat: 24.9892, lng: 121.3135 },
  { id: "tra_zhongli",  city: "桃園市", name: "中壢車站",   lat: 24.9537, lng: 121.2257 },
  { id: "tra_hsinchu",  city: "新竹市", name: "新竹車站",   lat: 24.8016, lng: 120.9716 },
  { id: "tra_miaoli",   city: "苗栗縣", name: "苗栗車站",   lat: 24.5700, lng: 120.8223 },
  { id: "tra_taichung", city: "台中市", name: "台中車站",   lat: 24.1368, lng: 120.6850 },
  { id: "tra_changhua", city: "彰化縣", name: "彰化車站",   lat: 24.0816, lng: 120.5385 },
  { id: "tra_douliu",   city: "雲林縣", name: "斗六車站",   lat: 23.7118, lng: 120.5411 },
  { id: "tra_chiayi",   city: "嘉義市", name: "嘉義車站",   lat: 23.4791, lng: 120.4411 },
  { id: "tra_tainan",   city: "台南市", name: "台南車站",   lat: 22.9971, lng: 120.2129 },
  { id: "tra_zuoying",  city: "高雄市", name: "新左營車站", lat: 22.6874, lng: 120.3075 },
  { id: "tra_kaohsiung",city: "高雄市", name: "高雄車站",   lat: 22.6397, lng: 120.3021 },
  { id: "tra_pingtung", city: "屏東縣", name: "屏東車站",   lat: 22.6694, lng: 120.4862 },
  { id: "tra_yilan",    city: "宜蘭縣", name: "宜蘭車站",   lat: 24.7545, lng: 121.7582 },
  { id: "tra_hualien",  city: "花蓮縣", name: "花蓮車站",   lat: 23.9933, lng: 121.6015 },
  { id: "tra_taitung",  city: "台東縣", name: "台東車站",   lat: 22.7933, lng: 121.1232 },
];

export const DOMESTIC_AIRPORTS = [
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

export function initTransitSystem(injectedDeps) {
  deps = injectedDeps;
}

function getNearestStation(lat, lng) {
  let best = TAIWAN_TRA_STATIONS[1];
  let bestD = Infinity;
  TAIWAN_TRA_STATIONS.forEach((s) => {
    const d = distMeters(lat, lng, s.lat, s.lng);
    if (d < bestD) { bestD = d; best = s; }
  });
  return { station: best, distM: bestD };
}

function buildLocalTaxiDestinations(lat, lng) {
  const nearest = getNearestStation(lat, lng);
  const cityLabel = nearest.distM < 35000 ? nearest.station.city : "當地市區";
  const presets = [
    { id: "tx_n", name: `${cityLabel} · 北方街區 (600m)`,  ...offsetLatLng(lat, lng, 0, 600),   fare: 45 },
    { id: "tx_e", name: `${cityLabel} · 東方商業區 (600m)`, ...offsetLatLng(lat, lng, 90, 600),  fare: 45 },
    { id: "tx_s", name: `${cityLabel} · 南方幹道 (600m)`,   ...offsetLatLng(lat, lng, 180, 600), fare: 45 },
    { id: "tx_w", name: `${cityLabel} · 西方社區 (600m)`,   ...offsetLatLng(lat, lng, 270, 600), fare: 45 },
    { id: "tx_far_n", name: `${cityLabel} · 北區外環 (2.0km)`, ...offsetLatLng(lat, lng, 15, 2000),  fare: 110 },
    { id: "tx_far_s", name: `${cityLabel} · 南區外環 (2.0km)`, ...offsetLatLng(lat, lng, 195, 2000), fare: 110 },
  ];
  // 附上同縣市內已知車站與據點（距離 18km 內）
  TAIWAN_GUILD_STRONGHOLDS.forEach((sh) => {
    const d = distMeters(lat, lng, sh.lat, sh.lng);
    if (d >= 120 && d <= 18000) {
      const fare = Math.max(30, Math.min(180, Math.round(30 + (d / 1000) * 9)));
      presets.unshift({
        id: `tx_sh_${sh.id}`,
        name: `${sh.county} · ${sh.name} (${(d / 1000).toFixed(1)}km)`,
        lat: sh.lat,
        lng: sh.lng,
        fare,
        strongholdId: sh.id,
      });
    }
  });
  return presets.slice(0, 10);
}

function checkTransitGuards(st, now, mode) {
  if (st.platform !== "pc") {
    return "大眾交通系統僅供 PC 虛擬街道模式使用（手機請透過真實 GPS 移動）！";
  }
  if (now < (st.deadUntil || 0)) return "陣亡倒數中無法搭乘交通工具！";
  if (now < (st.shieldLockUntil || 0)) {
    return `交戰鎖定中無法搭車／登機（剩餘 ${fmtMMSS(st.shieldLockUntil - now)}）`;
  }
  if (st.inDungeon) return "副本戰鬥進行中無法使用大眾交通！";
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
  // 若目的地鄰近任何開戰中的工會據點，自動於外圍 80m 安全下車
  let targetSh = strongholdId ? TAIWAN_GUILD_STRONGHOLDS.find((s) => s.id === strongholdId) : null;
  if (!targetSh) {
    targetSh = TAIWAN_GUILD_STRONGHOLDS.find((s) => distMeters(lat, lng, s.lat, s.lng) < (s.radiusM || 65) + 20) || null;
  }
  if (targetSh) {
    const rec = getStrongholdRecord?.(targetSh.id);
    if (rec && (rec.phase === "battle" || rec.phase === "prep")) {
      const safePt = offsetLatLng(targetSh.lat, targetSh.lng, 135, (targetSh.radiusM || 65) + 80);
      return { lat: safePt.lat, lng: safePt.lng, diverted: true, siteName: targetSh.name };
    }
  }
  return { lat, lng, diverted: false, siteName: "" };
}

async function executeTransit(mode, dest) {
  const st = deps?.getState?.();
  if (!st || !deps || !dest) return;
  const now = deps.now ? deps.now() : Date.now();

  const guardErr = checkTransitGuards(st, now, mode);
  if (guardErr) {
    deps.showToast?.(guardErr, "warn");
    return;
  }

  const fare = Math.max(0, Number(dest.fare || 0));
  if (!st.devTestMode && (st.coins || 0) < fare) {
    deps.showToast?.(`戰爭信用不足！需要 ${fare} 幣（目前 ${st.coins || 0}）`, "warn");
    return;
  }

  if (!st.devTestMode) {
    st.coins = Math.max(0, (st.coins || 0) - fare);
  }

  // 自動收起 PC 載具並歸零高度
  st.pcVehicleKind = "";
  st.pcVehicleHp = 0;
  st.pcVehicleArmor = 0;
  st.altitudeM = 0;

  const safe = applyGuildWarSafeDrop(dest.lat, dest.lng, dest.strongholdId || "");
  st.lat = safe.lat;
  st.lng = safe.lng;

  if (!st.transitCdUntil || typeof st.transitCdUntil !== "object") {
    st.transitCdUntil = { taxi: 0, train: 0, flight: 0 };
  }
  const cdMs = mode === "taxi"
    ? TAXI_CD_MS
    : (mode === "train" ? TRAIN_CD_MS : (dest.isIntl ? INTL_FLIGHT_CD_MS : DOMESTIC_FLIGHT_CD_MS));
  if (!st.devTestMode) st.transitCdUntil[mode] = now + cdMs;

  deps.captureAcLedger?.();
  deps.playTone?.("ok");
  $("modal-transit")?.classList.add("hidden");

  const label = mode === "taxi" ? "計程車抵達" : (mode === "train" ? "火車到站" : "班機降落");
  deps.showToast?.(
    safe.diverted
      ? `${label}：${dest.name}（該據點交戰中，已於外圍 80m 安全下車）`
      : `${label}：${dest.name}（扣除 ${fare} 幣，正在同步當地街景與即時天氣）`,
    "ok",
  );

  // 即時重新整理當地 OSM 建物、公園、天氣與地理分區
  refreshNearbyBuildings?.(st.lat, st.lng, true);
  refreshNearbyParkSites?.(st.lat, st.lng, true);
  refreshLocalWeather?.(st.lat, st.lng, true);
  deps.updateGeoRegionState?.(true);
  deps.updateHudDom?.();
  deps.syncSelf?.(true);
}

export function openTransitModal(tab = "taxi") {
  const st = deps?.getState?.();
  if (st && st.platform !== "pc") {
    deps?.showToast?.("大眾交通轉場僅支援 PC 虛擬街道模式！", "warn");
    return;
  }
  currentTransitTab = tab || "taxi";
  const modal = $("modal-transit");
  if (modal) modal.classList.remove("hidden");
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
      <button class="shop-tab ${currentTransitTab === "taxi" ? "active" : ""}" data-ttab="taxi">${pxIconHtml("taxi", 14)} 計程車 (${cdText("taxi")})</button>
      <button class="shop-tab ${currentTransitTab === "train" ? "active" : ""}" data-ttab="train">${pxIconHtml("train", 14)} 台鐵車站 (${cdText("train")})</button>
      <button class="shop-tab ${currentTransitTab === "flight" ? "active" : ""}" data-ttab="flight">${pxIconHtml("plane", 14)} 機場航班 (${cdText("flight")})</button>
    </div>
  `;

  if (currentTransitTab === "taxi") {
    const list = buildLocalTaxiDestinations(lat, lng);
    html += `<div class="muted" style="font-size:11px;margin-bottom:6px;">呼叫計程車前往目前縣市內目標街區或據點（冷卻 2 分鐘，若據點開戰自動於外圍 80m 安全下車）：</div>`;
    html += `<div class="shop-grid">`;
    list.forEach((d, idx) => {
      html += `
        <div class="shop-card">
          <div class="shop-card-top"><span class="shop-card-name">${pxIconHtml("taxi", 14)} ${escHtml(d.name)}</span></div>
          <div class="shop-card-foot">
            <span class="muted">${d.fare} 戰爭信用</span>
            <button class="btn-primary btn-transit-go" data-mode="taxi" data-idx="${idx}" style="font-size:11px;">搭車前往</button>
          </div>
        </div>
      `;
    });
    html += `</div>`;
    body.innerHTML = html;
    body.querySelectorAll(".btn-transit-go").forEach((btn) => {
      btn.addEventListener("click", () => executeTransit("taxi", list[Number(btn.dataset.idx)]));
    });
  } else if (currentTransitTab === "train") {
    const trainList = TAIWAN_TRA_STATIONS.map((s) => {
      const km = distMeters(lat, lng, s.lat, s.lng) / 1000;
      const fare = Math.max(100, Math.min(450, Math.round(100 + km * 1.15)));
      return { ...s, km, fare };
    });
    html += `<div class="muted" style="font-size:11px;margin-bottom:6px;">全台 18 大主要車站跨縣市通行（100~450 幣，冷卻 5 分鐘；交戰車站外圍 80m 安全下車）：</div>`;
    html += `<div class="shop-grid">`;
    trainList.forEach((s, idx) => {
      html += `
        <div class="shop-card">
          <div class="shop-card-top">
            <span class="shop-card-name">${pxIconHtml("train", 14)} ${escHtml(s.name)}</span>
            <span class="muted" style="font-size:10px;">${escHtml(s.city)} · ${s.km.toFixed(0)}km</span>
          </div>
          <div class="shop-card-foot">
            <span class="muted">${s.fare} 戰爭信用</span>
            <button class="btn-primary btn-transit-go" data-mode="train" data-idx="${idx}" style="font-size:11px;">購票乘車</button>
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
    const domList = DOMESTIC_AIRPORTS.map((a) => ({ ...a, isIntl: false }));
    const intlList = INTERNATIONAL_AIRPORTS.map((a) => ({ ...a, isIntl: true }));
    html += `<div class="muted" style="font-size:11px;margin-bottom:6px;">國內／離島航線（500~800 幣，冷卻 8 分鐘）｜國際航線（1,500~3,000 幣，冷卻 15 分鐘，抵達同步當地天氣與晝夜）：</div>`;
    html += `<div class="bag-section-title">${pxIconHtml("plane", 14)} 國內／離島航線</div><div class="shop-grid" style="margin-bottom:10px;">`;
    domList.forEach((a, idx) => {
      html += `
        <div class="shop-card">
          <div class="shop-card-top">
            <span class="shop-card-name">${pxIconHtml("plane", 14)} ${escHtml(a.name)}</span>
            <span class="muted" style="font-size:10px;">${a.code}</span>
          </div>
          <div class="shop-card-foot">
            <span class="muted">${a.fare} 戰爭信用</span>
            <button class="btn-primary btn-transit-dom" data-idx="${idx}" style="font-size:11px;">登機起飛</button>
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
            <button class="btn-primary btn-transit-intl" data-idx="${idx}" style="font-size:11px;">國際航班</button>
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
