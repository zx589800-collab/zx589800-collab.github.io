/**
 * GLOBAL AR HUNT V9.0 - Map Scanner, Large Park Detector & Military Geofence
 * 軍事區 50~80m 局部裁切 | 面積 >= 8公頃大型平地公園判定 | PARK_WHITELIST | 本機快取零額度消耗
 */
(function (global) {
  "use strict";

  const CACHE_KEY = "gah_v9_osm_cache";
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 本機快取 24 小時

  // 核心地理門檻設定
  const MILITARY_BUFFER_M = 65;             // 軍事圍牆外擴安全緩衝帶（50m ~ 80m 區間）
  const LARGE_PARK_MIN_AREA_M2 = 80000;     // 大型平地公園門檻：8 公頃 (80,000 m²)
  const LARGE_PARK_MIN_SIDE_M = 300;        // 或長邊 >= 300 公尺
  const SCAN_RADIUS_M = 1200;               // 單次掃描半徑 1.2 km
  const RESCAN_MOVE_DIST_M = 280;           // 移動超過 280m 才重新掃描

  // OpenStreetMap Overpass 備援節點
  const OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter"
  ];

  // =========================================================================
  // 1. 軍事禁區中英雙語關鍵字黑名單 ＋ 山地陡坡公園排除詞
  // =========================================================================
  const MILITARY_KEYWORDS = [
    "營區", "基地", "軍營", "軍團", "憲兵", "海巡", "雷達", "要塞", "靶場",
    "彈藥庫", "空軍", "海軍", "陸軍", "後勤指揮部", "國防", "聯勤", "兵工廠",
    "military", "barracks", "air base", "naval base", "army", "fortress", "radar station"
  ];

  const STEEP_TERRAIN_KEYWORDS = [
    "登山步道", "山岳", "主峰", "峽谷", "陡坡", "懸崖", "peak", "mountain trail"
  ];

  // =========================================================================
  // 2. 大型平地公園手動白名單（日後可自行擴充在地公園，離線也能精準判定）
  // =========================================================================
  const PARK_WHITELIST = [
    {
      id: "wl_zhikaxuan",
      name: "知卡宣綠森林親水公園",
      lat: 23.9522,
      lng: 121.5841,
      radiusM: 240,
      areaHa: 18.0,
      isLargeFlatPark: true
    },
    {
      id: "wl_nanbin",
      name: "太平洋公園（南濱／北濱段）",
      lat: 23.9688,
      lng: 121.6115,
      radiusM: 280,
      areaHa: 20.0,
      isLargeFlatPark: true
    }
  ];

  // 離線保底已知營區中心（僅在 OSM 無圖資或離線時提供額外保護，有網時會與 OSM 多邊形合併）
  const MILITARY_FALLBACK_ZONES = [
    {
      id: "mil_nanpu_fallback",
      name: "南埔營區（緩衝保護）",
      lat: 23.9554,
      lng: 121.5868,
      radiusM: 120
    }
  ];

  // 執行期狀態
  let lastScanPos = null;
  let isScanning = false;
  let militaryZones = []; // { id, name, polygon: [{lat,lng}], center, radiusM }
  let parkZones = [];     // { id, name, polygon, center, areaHa, maxSpanM, isLargeFlatPark }
  let activePark = null;
  let inMilitaryBuffer = false;

  // =========================================================================
  // 3. 幾何運算工具（多邊形面積、長邊跨距、點在多邊形內、點到邊界距離）
  // =========================================================================
  const DEG2RAD = Math.PI / 180;
  const METERS_PER_LAT = 111320;

  function toLocalXY(lat, lng, refLat, refLng) {
    const x = (lng - refLng) * METERS_PER_LAT * Math.cos(refLat * DEG2RAD);
    const y = (lat - refLat) * METERS_PER_LAT;
    return { x, y };
  }

  function calcPolygonMetrics(poly) {
    if (!poly || poly.length < 3) {
      return { areaM2: 0, maxSpanM: 0, center: poly && poly[0] ? poly[0] : { lat: 0, lng: 0 } };
    }

    let sumLat = 0;
    let sumLng = 0;
    poly.forEach((p) => { sumLat += p.lat; sumLng += p.lng; });
    const refLat = sumLat / poly.length;
    const refLng = sumLng / poly.length;

    const pts = poly.map((p) => toLocalXY(p.lat, p.lng, refLat, refLng));

    // Shoelace 公式計算實際面積 (m²)
    let area2 = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      area2 += a.x * b.y - b.x * a.y;
      if (a.x < minX) minX = a.x;
      if (a.x > maxX) maxX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.y > maxY) maxY = a.y;
    }

    const areaM2 = Math.abs(area2) * 0.5;
    const maxSpanM = Math.max(maxX - minX, maxY - minY);
    return {
      areaM2,
      maxSpanM,
      center: { lat: refLat, lng: refLng }
    };
  }

  function pointInPolygon(lat, lng, poly) {
    if (!poly || poly.length < 3) return false;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].lng, yi = poly[i].lat;
      const xj = poly[j].lng, yj = poly[j].lat;
      const intersect = ((yi > lat) !== (yj > lat)) &&
        (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function distPointToSegmentM(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    }
    const projX = ax + t * dx;
    const projY = ay + t * dy;
    return Math.hypot(px - projX, py - projY);
  }

  function distToPolygonEdgeM(lat, lng, poly) {
    if (!poly || poly.length < 2) return Infinity;
    let minD = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const pa = toLocalXY(a.lat, a.lng, lat, lng);
      const pb = toLocalXY(b.lat, b.lng, lat, lng);
      const d = distPointToSegmentM(0, 0, pa.x, pa.y, pb.x, pb.y);
      if (d < minD) minD = d;
    }
    return minD;
  }

  // =========================================================================
  // 4. 軍事禁區判定（100% 封鎖本體 ＋ 65m 局部裁切緩衝帶）
  // =========================================================================
  function isMilitaryName(name) {
    if (!name) return false;
    const lower = String(name).toLowerCase();
    return MILITARY_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()));
  }

  function isSteepParkName(name) {
    if (!name) return false;
    const lower = String(name).toLowerCase();
    return STEEP_TERRAIN_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()));
  }

  /**
   * 檢查座標是否落入軍事本體或 50~80m 安全緩衝帶
   */
  function isMilitaryRestricted(lat, lng, bufferM = MILITARY_BUFFER_M) {
    const Utils = global.Utils;
    if (!Utils) return false;

    // 1. 檢查 OSM 掃描到的軍事區多邊形／點位
    for (let i = 0; i < militaryZones.length; i++) {
      const z = militaryZones[i];
      if (z.polygon && z.polygon.length >= 3) {
        if (pointInPolygon(lat, lng, z.polygon)) return true;
        if (distToPolygonEdgeM(lat, lng, z.polygon) <= bufferM) return true;
      } else if (z.center) {
        const d = Utils.haversineDist(lat, lng, z.center.lat, z.center.lng);
        if (d <= (z.radiusM || 60) + bufferM) return true;
      }
    }

    // 2. 檢查離線保底營區
    for (let i = 0; i < MILITARY_FALLBACK_ZONES.length; i++) {
      const fz = MILITARY_FALLBACK_ZONES[i];
      const d = Utils.haversineDist(lat, lng, fz.lat, fz.lng);
      if (d <= (fz.radiusM || 80) + bufferM) return true;
    }

    return false;
  }

  /**
   * 統一生成安全閘道：所有副本、撤離點、NPC、物資箱、裝甲車生成前必過此關
   */
  function isSafeSpawnZone(lat, lng) {
    return !isMilitaryRestricted(lat, lng, MILITARY_BUFFER_M);
  }

  /**
   * 局部裁切安全生成點挑選器（自動剔除靠近營區那一側的緩衝重疊區）
   */
  function findSafeSpawnPoint(centerLat, centerLng, minR = 12, maxR = 65, maxAttempts = 18) {
    const Utils = global.Utils;
    if (!Utils) return null;

    for (let i = 0; i < maxAttempts; i++) {
      const dist = minR + Math.random() * Math.max(1, maxR - minR);
      const bearing = Math.random() * 360;
      const candidate = Utils.offsetLatLng(centerLat, centerLng, dist, bearing);

      if (!isSafeSpawnZone(candidate.lat, candidate.lng)) continue;

      // 若目前位於有邊界多邊形的公園內，盡量保持生成點留在公園內部
      if (activePark && activePark.polygon && activePark.polygon.length >= 3) {
        if (!pointInPolygon(candidate.lat, candidate.lng, activePark.polygon) && i < maxAttempts - 4) {
          continue;
        }
      }
      return candidate;
    }
    return null;
  }

  // =========================================================================
  // 5. OpenStreetMap 周邊掃描與本機快取（零 Firebase 讀寫）
  // =========================================================================
  function loadLocalCache(lat, lng) {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || Date.now() - parsed.ts > CACHE_TTL_MS) return false;
      if (!global.Utils) return false;

      const d = global.Utils.haversineDist(lat, lng, parsed.lat, parsed.lng);
      if (d > RESCAN_MOVE_DIST_M * 1.5) return false;

      militaryZones = parsed.militaryZones || [];
      parkZones = parsed.parkZones || [];
      lastScanPos = { lat: parsed.lat, lng: parsed.lng };
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveLocalCache(lat, lng) {
    try {
      const payload = {
        ts: Date.now(),
        lat,
        lng,
        militaryZones,
        parkZones
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
    } catch (_) {
      // 忽略瀏覽器無痕模式配額錯誤
    }
  }

  function parseOverpassElements(elements) {
    const newMilitary = [];
    const newParks = [];

    (elements || []).forEach((el) => {
      const tags = el.tags || {};
      const name = tags.name || tags["name:zh"] || tags["name:en"] || "";
      const poly = Array.isArray(el.geometry)
        ? el.geometry.map((pt) => ({ lat: pt.lat, lng: pt.lon }))
        : null;
      const center = el.center
        ? { lat: el.center.lat, lng: el.center.lon }
        : (typeof el.lat === "number" ? { lat: el.lat, lng: el.lon } : null);

      const isMilTag =
        tags.landuse === "military" ||
        Boolean(tags.military) ||
        tags["aeroway"] === "aerodrome" && isMilitaryName(name);

      if (isMilTag || isMilitaryName(name)) {
        const metrics = poly ? calcPolygonMetrics(poly) : null;
        newMilitary.push({
          id: `osm_mil_${el.id}`,
          name: name || "軍事管制區",
          polygon: poly,
          center: center || (metrics ? metrics.center : null),
          radiusM: poly ? 0 : 75
        });
        return;
      }

      if (tags.leisure === "park" || tags.leisure === "recreation_ground" || tags.landuse === "recreation_ground") {
        if (isSteepParkName(name)) return;
        const metrics = poly ? calcPolygonMetrics(poly) : { areaM2: 15000, maxSpanM: 120, center: center || { lat: 0, lng: 0 } };
        const isLargeFlatPark =
          metrics.areaM2 >= LARGE_PARK_MIN_AREA_M2 ||
          metrics.maxSpanM >= LARGE_PARK_MIN_SIDE_M;

        newParks.push({
          id: `osm_park_${el.id}`,
          name: name || "開放公園區域",
          polygon: poly,
          center: center || metrics.center,
          areaHa: Number((metrics.areaM2 / 10000).toFixed(1)),
          maxSpanM: Math.round(metrics.maxSpanM),
          isLargeFlatPark
        });
      }
    });

    militaryZones = newMilitary;
    parkZones = newParks;
  }

  async function scanArea(lat, lng, force = false) {
    if (!global.Utils || isScanning) return getAreaStatus(lat, lng);

    if (!force && lastScanPos) {
      const moved = global.Utils.haversineDist(lat, lng, lastScanPos.lat, lastScanPos.lng);
      if (moved < RESCAN_MOVE_DIST_M) {
        return updatePlayerGeofence(lat, lng);
      }
    }

    if (!force && loadLocalCache(lat, lng)) {
      return updatePlayerGeofence(lat, lng);
    }

    isScanning = true;
    const query = `
      [out:json][timeout:12];
      (
        nwr["landuse"="military"](around:${SCAN_RADIUS_M},${lat},${lng});
        nwr["military"](around:${SCAN_RADIUS_M},${lat},${lng});
        way["leisure"="park"](around:${SCAN_RADIUS_M},${lat},${lng});
        relation["leisure"="park"](around:${SCAN_RADIUS_M},${lat},${lng});
        way["leisure"="recreation_ground"](around:${SCAN_RADIUS_M},${lat},${lng});
      );
      out center geom;
    `.trim();

    for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 9000);
        const res = await fetch(OVERPASS_ENDPOINTS[i], {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: "data=" + encodeURIComponent(query),
          signal: ctrl.signal
        });
        clearTimeout(timer);

        if (res.ok) {
          const json = await res.json();
          parseOverpassElements(json.elements);
          lastScanPos = { lat, lng };
          saveLocalCache(lat, lng);
          break;
        }
      } catch (_) {
        // 自動換下一個 Overpass 節點或沿用白名單／保底保護
      }
    }

    isScanning = false;
    return updatePlayerGeofence(lat, lng);
  }

  // =========================================================================
  // 6. 即時位置判定：大型平地公園識別 ＋ 軍事緩衝區 HUD 警示更新
  // =========================================================================
  function detectCurrentPark(lat, lng) {
    const Utils = global.Utils;
    if (!Utils) return null;

    // 1. 優先比對手動白名單 (PARK_WHITELIST)
    for (let i = 0; i < PARK_WHITELIST.length; i++) {
      const wp = PARK_WHITELIST[i];
      if (Utils.haversineDist(lat, lng, wp.lat, wp.lng) <= wp.radiusM) {
        return {
          id: wp.id,
          name: wp.name,
          center: { lat: wp.lat, lng: wp.lng },
          areaHa: wp.areaHa,
          isLargeFlatPark: Boolean(wp.isLargeFlatPark),
          polygon: null,
          fromWhitelist: true
        };
      }
    }

    // 2. 比對 OSM 掃描到的公園多邊形
    for (let i = 0; i < parkZones.length; i++) {
      const pk = parkZones[i];
      if (pk.polygon && pointInPolygon(lat, lng, pk.polygon)) {
        return pk;
      }
      if (pk.center && Utils.haversineDist(lat, lng, pk.center.lat, pk.center.lng) <= Math.max(80, (pk.maxSpanM || 100) * 0.5)) {
        return pk;
      }
    }

    return null;
  }

  function updatePlayerGeofence(lat, lng) {
    inMilitaryBuffer = isMilitaryRestricted(lat, lng, MILITARY_BUFFER_M);
    activePark = detectCurrentPark(lat, lng);

    const banner = document.getElementById("geofence-banner");
    if (banner) {
      banner.classList.toggle("hidden", !inMilitaryBuffer);
    }

    return getAreaStatus(lat, lng);
  }

  function getAreaStatus(lat, lng) {
    return {
      lat,
      lng,
      inMilitaryBuffer,
      safeToSpawn: !inMilitaryBuffer,
      activePark,
      isLargeExtractionPark: Boolean(activePark && activePark.isLargeFlatPark && !inMilitaryBuffer),
      militaryCount: militaryZones.length,
      parkCount: parkZones.length
    };
  }

  // 掛載至全域 window.MapSystem（並提供 GameMap 別名）
  const api = {
    MILITARY_BUFFER_M,
    LARGE_PARK_MIN_AREA_M2,
    PARK_WHITELIST,
    scanArea,
    updatePlayerGeofence,
    isMilitaryRestricted,
    isSafeSpawnZone,
    findSafeSpawnPoint,
    detectCurrentPark,
    getAreaStatus
  };

  global.MapSystem = api;
  global.GameMap = api;
})(window);
