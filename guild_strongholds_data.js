// ==========================================================
// GLOBAL AR HUNT V12 - 全台工會據點資料庫（火車站／縣市政府／鄉鎮市公所廣場）(guild_strongholds_data.js)
// 1. 涵蓋全台灣 22 縣市共 32 處實景據點（含花蓮火車站、花蓮縣政府、吉安／玉里鄉鎮公所與離島）
// 2. 分為三階據點：T3 火車站 (+220 債券/日 · 3 外圍節點)、T2 縣市政府 (+160 債券/日 · 2 外圍節點)、T1 鄉鎮市公所廣場 (+110 債券/日 · 2 外圍節點)
// 3. 單一工會上限佔領 1 座據點；提供確定性外圍節點、核心、進攻集結點與無主 AI 守軍工事佈局計算
// ==========================================================
import { distMeters, offsetLatLng } from "./utils.js?v=12.0";

export const STRONGHOLD_TIERS = {
  3: { tier: 3, kind: "station",  label: "火車站樞紐",     icon: "fortress", dailyBonds: 220, radiusM: 130, nodeCount: 3, coreHp: 3200, nodeHp: 1400, color: "#f59e0b" },
  2: { tier: 2, kind: "gov",      label: "縣市政府廣場",   icon: "tower",    dailyBonds: 160, radiusM: 115, nodeCount: 2, coreHp: 2400, nodeHp: 1100, color: "#38bdf8" },
  1: { tier: 1, kind: "township", label: "鄉鎮市公所廣場", icon: "flag",     dailyBonds: 110, radiusM: 100, nodeCount: 2, coreHp: 1800, nodeHp: 900,  color: "#4ade80" },
};

// ── 週末可開放工會戰時段（週六／週日 09:00～22:00，UTC+8）──
export const WEEKEND_WAR_SLOTS = [
  { id: "sat_09", day: 6, hour: 9,  label: "週六 09:00" },
  { id: "sat_11", day: 6, hour: 11, label: "週六 11:00" },
  { id: "sat_14", day: 6, hour: 14, label: "週六 14:00" },
  { id: "sat_16", day: 6, hour: 16, label: "週六 16:00" },
  { id: "sat_19", day: 6, hour: 19, label: "週六 19:00" },
  { id: "sat_21", day: 6, hour: 21, label: "週六 21:00" },
  { id: "sun_09", day: 0, hour: 9,  label: "週日 09:00" },
  { id: "sun_11", day: 0, hour: 11, label: "週日 11:00" },
  { id: "sun_14", day: 0, hour: 14, label: "週日 14:00" },
  { id: "sun_16", day: 0, hour: 16, label: "週日 16:00" },
  { id: "sun_19", day: 0, hour: 19, label: "週日 19:00" },
  { id: "sun_21", day: 0, hour: 21, label: "週日 21:00" },
];

function sh(id, name, county, tier, lat, lng) {
  const meta = STRONGHOLD_TIERS[tier] || STRONGHOLD_TIERS[1];
  return {
    id,
    name,
    county,
    tier: meta.tier,
    kind: meta.kind,
    lat,
    lng,
    radiusM: meta.radiusM,
    dailyBonds: meta.dailyBonds,
    nodeCount: meta.nodeCount,
    coreHp: meta.coreHp,
    nodeHp: meta.nodeHp,
  };
}

export const TAIWAN_GUILD_STRONGHOLDS = [
  // ── 北部 ──
  sh("sh_taipei_stn",   "台北火車站前廣場",     "台北市", 3, 25.04776, 121.51706),
  sh("sh_taipei_gov",   "台北市政府市民廣場",   "台北市", 2, 25.03754, 121.56443),
  sh("sh_banqiao_stn",  "板橋車站站前廣場",     "新北市", 3, 25.01432, 121.46372),
  sh("sh_newtaipei_gov","新北市政府市民廣場",   "新北市", 2, 25.01228, 121.46552),
  sh("sh_keelung_stn",  "基隆車站南站廣場",     "基隆市", 3, 25.13172, 121.73895),
  sh("sh_taoyuan_stn",  "桃園火車站前廣場",     "桃園市", 3, 24.98920, 121.31355),
  sh("sh_taoyuan_gov",  "桃園市政府府前廣場",   "桃園市", 2, 24.99363, 121.30098),
  sh("sh_hsinchu_stn",  "新竹火車站前廣場",     "新竹市", 3, 24.80168, 120.97162),
  sh("sh_zhubei_town",  "竹北市公所前廣場",     "新竹縣", 1, 24.83908, 121.00426),

  // ── 中部 ──
  sh("sh_miaoli_stn",   "苗栗火車站前廣場",     "苗栗縣", 3, 24.57002, 120.82246),
  sh("sh_taichung_stn", "台中火車站站前廣場",   "台中市", 3, 24.13684, 120.68496),
  sh("sh_taichung_gov", "台中市政府台灣大道廣場","台中市", 2, 24.16185, 120.64691),
  sh("sh_changhua_stn", "彰化火車站前廣場",     "彰化縣", 3, 24.08164, 120.53852),
  sh("sh_nantou_gov",   "南投縣政府廣場",       "南投縣", 2, 23.90264, 120.69049),
  sh("sh_puli_town",    "埔里鎮公所廣場",       "南投縣", 1, 23.96634, 120.96694),
  sh("sh_douliu_stn",   "斗六火車站前廣場",     "雲林縣", 3, 23.71179, 120.54108),

  // ── 南部 ──
  sh("sh_chiayi_stn",   "嘉義火車站前廣場",     "嘉義市", 3, 23.47912, 120.44114),
  sh("sh_tainan_stn",   "台南火車站前圓環廣場", "台南市", 3, 22.99714, 120.21297),
  sh("sh_tainan_gov",   "台南市政府永華廣場",   "台南市", 2, 22.99224, 120.18486),
  sh("sh_kaohsiung_stn","高雄火車站站前廣場",   "高雄市", 3, 22.63961, 120.30255),
  sh("sh_kaohsiung_gov","高雄市政府四維廣場",   "高雄市", 2, 22.62041, 120.31206),
  sh("sh_pingtung_stn", "屏東火車站前廣場",     "屏東縣", 3, 22.66931, 120.48619),
  sh("sh_hengchun_town","恆春鎮公所前廣場",     "屏東縣", 1, 22.00409, 120.74383),

  // ── 東部（特別涵蓋宜蘭、花蓮各鄉鎮與台東）──
  sh("sh_yilan_stn",    "宜蘭火車站丟丟噹廣場", "宜蘭縣", 3, 24.75447, 121.75824),
  sh("sh_luodong_town", "羅東鎮公所前廣場",     "宜蘭縣", 1, 24.67704, 121.76689),
  sh("sh_hualien_stn",  "花蓮火車站前廣場",     "花蓮縣", 3, 23.99297, 121.60117),
  sh("sh_hualien_gov",  "花蓮縣政府前廣場",     "花蓮縣", 2, 23.99124, 121.61977),
  sh("sh_jian_town",    "吉安鄉公所前廣場",     "花蓮縣", 1, 23.97212, 121.56468),
  sh("sh_yuli_town",    "玉里鎮公所前廣場",     "花蓮縣", 1, 23.33648, 121.31644),
  sh("sh_taitung_stn",  "台東火車站前廣場",     "台東縣", 3, 22.79325, 121.12321),

  // ── 離島 ──
  sh("sh_penghu_gov",   "澎湖縣政府前廣場",     "澎湖縣", 2, 23.56958, 119.56632),
  sh("sh_kinmen_town",  "金城鎮公所廣場",       "金門縣", 1, 24.43284, 118.31702),
];

export const STRONGHOLD_MAP = new Map(TAIWAN_GUILD_STRONGHOLDS.map((s) => [s.id, s]));

export function getAllGuildStrongholds() {
  return TAIWAN_GUILD_STRONGHOLDS;
}

export function getStrongholdById(siteId) {
  return STRONGHOLD_MAP.get(String(siteId || "")) || null;
}

export function getNearestStrongholds(lat, lng, limit = 16) {
  const hasPos = Number.isFinite(lat) && Number.isFinite(lng);
  return TAIWAN_GUILD_STRONGHOLDS
    .map((s) => ({
      ...s,
      distM: hasPos ? Math.round(distMeters(lat, lng, s.lat, s.lng)) : 999999,
    }))
    .sort((a, b) => a.distM - b.distM)
    .slice(0, Math.max(1, limit));
}

// ── 依據點中心產生確定性的外圍節點、核心、進攻集結點與 AI 預設防禦工事 ──
export function buildStrongholdBattleLayout(site, originLat = null, originLng = null) {
  if (!site) return null;
  // 若玩家於距離據點超過 200m 處以測試演練開啟，仍以據點座標為基準（除非傳入本地演練中心）
  const cLat = Number.isFinite(originLat) ? originLat : site.lat;
  const cLng = Number.isFinite(originLng) ? originLng : site.lng;
  const nodeCount = site.nodeCount || 2;
  const nodeAngles = nodeCount === 3 ? [30, 150, 270] : [60, 240];
  const nodeDist = Math.round((site.radiusM || 100) * 0.42);
  const nodeLabels = ["A 號外圍節點", "B 號外圍節點", "C 號外圍節點"];

  const nodes = nodeAngles.map((ang, idx) => {
    const p = offsetLatLng(cLat, cLng, nodeDist, ang);
    return {
      id: `node_${idx}`,
      label: nodeLabels[idx] || `節點 ${idx + 1}`,
      lat: p.lat,
      lng: p.lng,
      hp: site.nodeHp || 1000,
      maxHp: site.nodeHp || 1000,
      capturePct: 0,
      captured: false,
    };
  });

  const core = {
    id: "core",
    label: `${site.name}主核心`,
    lat: cLat,
    lng: cLng,
    hp: site.coreHp || 2400,
    maxHp: site.coreHp || 2400,
    capturePct: 0,
    shieldBroken: false,
    captured: false,
  };

  const rallyPos = offsetLatLng(cLat, cLng, Math.round((site.radiusM || 100) * 0.68), 200);
  const attackerRally = {
    id: "rally_atk",
    label: "進攻前線集結點",
    lat: rallyPos.lat,
    lng: rallyPos.lng,
  };

  // 無主據點 AI 守軍預設防禦工事（沙包＋拒馬＋定向機砲）
  const presetStructures = [
    { kind: "barrier", dist: 18, ang: 190, heading: 200 },
    { kind: "sandbag", dist: 24, ang: 135, heading: 140 },
    { kind: "turret",  dist: 26, ang: 225, heading: 210 },
    ...(nodeCount >= 3 ? [{ kind: "turret", dist: 28, ang: 35, heading: 30 }] : []),
  ].map((s, idx) => {
    const p = offsetLatLng(cLat, cLng, s.dist, s.ang);
    const hpMap = { sandbag: 450, barrier: 950, turret: 600, mine: 120 };
    const dmgMap = { sandbag: 0, barrier: 0, turret: 20, mine: 70 };
    return {
      id: `preset_${idx}`,
      kind: s.kind,
      name: s.kind === "turret" ? "守軍定向機砲" : (s.kind === "barrier" ? "守軍混凝土防線" : "守軍沙包掩體"),
      lat: p.lat,
      lng: p.lng,
      heading: s.heading,
      ownerSide: "defender",
      hp: hpMap[s.kind] || 500,
      maxHp: hpMap[s.kind] || 500,
      baseDmg: dmgMap[s.kind] || 0,
      lastFireAt: 0,
      blindedUntil: 0,
    };
  });

  return {
    centerLat: cLat,
    centerLng: cLng,
    radiusM: site.radiusM || 100,
    nodes,
    core,
    attackerRally,
    presetStructures,
  };
}
