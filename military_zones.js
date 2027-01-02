// ==========================================================
// GLOBAL AR HUNT V12 - 全球 OSM 軍事基地圍牆、全地圖圍牆防穿建築裁切、大門衛哨亭、本地巡邏兵與實體物理碰撞 (military_zones.js)
// 1. 100% 依全球 OSM landuse=military / military=* / aeroway=* / barrier=wall|fence 標籤驅動，嚴禁任何地點硬編碼
// 2. 修正 geoToWorldPos 座標順序，嚴格沿真實 OSM 多邊形首尾相連生成貼地閉合雙面圍牆（底緣埋地 -0.2m、厚 0.48m、高 2.85m、InstancedMesh）
// 3. 全地圖圍牆防穿建築裁切：所有軍事圍牆與 barrier=wall/fence 生成前與外擴 0.4m 之建築多邊形做 2D 線段裁切，刪除穿入建築段並於外牆精準收口
// 4. 實體物理碰撞層：同步阻擋步兵、載具、子彈、火箭彈與投擲物；於最近外部道路邊切出 10m 大門（無碰撞供戰車通行）、配置門柱／衛哨亭與本地巡邏士兵 NPC
// 5. 進室內時自動隱藏外部圍牆，離場 >500m 嚴格 .dispose() 釋放顯存；全程 0 額外 Firestore 讀寫
// ==========================================================
import { THREE, getScene3D, isScene3DReady, geoToWorldPos } from "./scene3d.js?v=12.0";
import { getCachedLanduses, getCachedBuildings, getCachedRoads, getCachedBarriers, getBuildingLoadMeta } from "./buildings.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

export const MILITARY_MIN_AREA_SQM = 1500;
const ZONE_EVICT_DIST_M = 500;
const METERS_PER_DEG_LAT = 111320;
const DEG2RAD = Math.PI / 180;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

const zoneMeshCache = new Map(); // zoneId -> { zone, group, walls[], colliders[], guards[], commsTower, aaRadar, ... }
let militaryRootGroup = null;
let barrierRootGroup = null;
let barrierBuildSig = "";
let activeBarrierColliders = []; // [{ lat1, lng1, lat2, lng2, halfT, topM }]

function disposeGroup(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.isInstancedMesh && typeof obj.dispose === "function") {
      try { obj.dispose(); } catch (_) {}
    }
    if (obj.geometry && obj.geometry !== UNIT_BOX && typeof obj.geometry.dispose === "function") {
      try { obj.geometry.dispose(); } catch (_) {}
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (m && typeof m.dispose === "function") {
          try { m.dispose(); } catch (_) {}
        }
      });
    }
  });
}

function ensureMilitaryRoots() {
  const ctx = getScene3D();
  const host = ctx?.worldRoot || ctx?.worldScene;
  if (!host) return null;
  if (!militaryRootGroup) {
    militaryRootGroup = new THREE.Group();
    militaryRootGroup.name = "military_zones_root";
    host.add(militaryRootGroup);
  }
  if (!barrierRootGroup) {
    barrierRootGroup = new THREE.Group();
    barrierRootGroup.name = "map_barriers_root";
    host.add(barrierRootGroup);
  }
  return { militaryRootGroup, barrierRootGroup };
}

export function computePolygonAreaSqM(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return 0;
  let sumLat = 0;
  for (let i = 0; i < polygon.length; i++) sumLat += polygon[i][0];
  const refLat = sumLat / polygon.length;
  const cosLat = Math.max(0.15, Math.cos(refLat * DEG2RAD));
  let area2 = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const x1 = polygon[j][1] * METERS_PER_DEG_LAT * cosLat;
    const y1 = polygon[j][0] * METERS_PER_DEG_LAT;
    const x2 = polygon[i][1] * METERS_PER_DEG_LAT * cosLat;
    const y2 = polygon[i][0] * METERS_PER_DEG_LAT;
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) * 0.5;
}

function pointInPolygon(lat, lng, poly) {
  if (!Array.isArray(poly) || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i][0], xi = poly[i][1];
    const yj = poly[j][0], xj = poly[j][1];
    const inter = ((yi > lat) !== (yj > lat))
      && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (inter) inside = !inside;
  }
  return inside;
}

function distPointToRingMeters(lat, lng, ring, cosLat) {
  let minD2 = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ax = (a[1] - lng) * METERS_PER_DEG_LAT * cosLat;
    const ay = (a[0] - lat) * METERS_PER_DEG_LAT;
    const bx = (b[1] - lng) * METERS_PER_DEG_LAT * cosLat;
    const by = (b[0] - lat) * METERS_PER_DEG_LAT;
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 1e-6 ? clamp(((-ax) * dx + (-ay) * dy) / l2, 0, 1) : 0;
    const cx = ax + dx * t, cy = ay + dy * t;
    const d2 = cx * cx + cy * cy;
    if (d2 < minD2) minD2 = d2;
  }
  return Math.sqrt(minD2);
}

// 檢查座標是否落入外擴 padM（預設 0.4m）之任何實體建築多邊形內部
function isInsideExpandedBuildings(lat, lng, buildings, padM = 0.42) {
  if (!Array.isArray(buildings) || buildings.length === 0) return false;
  const padDeg = padM / METERS_PER_DEG_LAT;
  const cosLat = Math.max(0.2, Math.cos(lat * DEG2RAD));
  const padLngDeg = padDeg / cosLat;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b || b.isOpenCanopy || b.isElevatedPart || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    if (lat < b.minLat - padDeg || lat > b.maxLat + padDeg || lng < b.minLng - padLngDeg || lng > b.maxLng + padLngDeg) {
      continue;
    }
    if (pointInPolygon(lat, lng, b.polygon)) {
      if (Array.isArray(b.holes) && b.holes.some((h) => Array.isArray(h) && h.length >= 3 && pointInPolygon(lat, lng, h))) {
        continue;
      }
      return true;
    }
    if (padM > 0 && distPointToRingMeters(lat, lng, b.polygon, cosLat) <= padM) {
      return true;
    }
  }
  return false;
}

// 2D 線段裁切：切除穿入建築多邊形（外擴 0.4m）之區段，並以二分逼近精準收口於建築外牆
function clipSegmentOutsideBuildings(lat1, lng1, lat2, lng2, buildings, padM = 0.42) {
  const segLen = distMeters(lat1, lng1, lat2, lng2);
  if (!Number.isFinite(segLen) || segLen < 0.6) return [];
  if (!Array.isArray(buildings) || buildings.length === 0) {
    return [[lat1, lng1, lat2, lng2]];
  }
  // 先以線段包圍盒篩選可能相交的建築，確保 O(k) 高效能
  const padDeg = (padM + 0.6) / METERS_PER_DEG_LAT;
  const minLt = Math.min(lat1, lat2) - padDeg;
  const maxLt = Math.max(lat1, lat2) + padDeg;
  const minLg = Math.min(lng1, lng2) - padDeg * 1.4;
  const maxLg = Math.max(lng1, lng2) + padDeg * 1.4;
  const nearBldgs = [];
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b || b.isOpenCanopy || b.isElevatedPart || !Array.isArray(b.polygon) || b.polygon.length < 3) continue;
    if (b.maxLat < minLt || b.minLat > maxLt || b.maxLng < minLg || b.minLng > maxLg) continue;
    nearBldgs.push(b);
  }
  if (nearBldgs.length === 0) {
    return [[lat1, lng1, lat2, lng2]];
  }

  const samples = clamp(Math.ceil(segLen / 0.65), 4, 96);
  const insideAtT = (t) => isInsideExpandedBuildings(
    lat1 + (lat2 - lat1) * t,
    lng1 + (lng2 - lng1) * t,
    nearBldgs,
    padM
  );
  const refineBoundary = (tOut, tIn) => {
    let a = tOut, b = tIn;
    for (let k = 0; k < 5; k++) {
      const m = (a + b) * 0.5;
      if (insideAtT(m)) b = m;
      else a = m;
    }
    return a;
  };

  const outSegs = [];
  let inFree = !insideAtT(0);
  let segStartT = 0;
  for (let i = 1; i <= samples; i++) {
    const t = i / samples;
    const prevT = (i - 1) / samples;
    const curBlocked = insideAtT(t);
    if (inFree && curBlocked) {
      const endT = refineBoundary(prevT, t);
      if ((endT - segStartT) * segLen >= 0.65) {
        outSegs.push([
          lat1 + (lat2 - lat1) * segStartT,
          lng1 + (lng2 - lng1) * segStartT,
          lat1 + (lat2 - lat1) * endT,
          lng1 + (lng2 - lng1) * endT,
        ]);
      }
      inFree = false;
    } else if (!inFree && !curBlocked) {
      segStartT = refineBoundary(t, prevT);
      inFree = true;
    }
  }
  if (inFree && (1 - segStartT) * segLen >= 0.65) {
    outSegs.push([
      lat1 + (lat2 - lat1) * segStartT,
      lng1 + (lng2 - lng1) * segStartT,
      lat2,
      lng2,
    ]);
  }
  return outSegs;
}

function polygonBoundsOverlap(a, b, padDeg = 0.002) {
  if (!a || !b) return false;
  return !(
    (a.maxLat + padDeg) < b.minLat ||
    (a.minLat - padDeg) > b.maxLat ||
    (a.maxLng + padDeg) < b.minLng ||
    (a.minLng - padDeg) > b.maxLng
  );
}

// 全域演算法分類軍事區與軍民合用機場三區
export function collectActiveMilitaryZones(refLat, refLng) {
  const landuses = getCachedLanduses();
  const buildings = getCachedBuildings();
  if (!Array.isArray(landuses) || landuses.length === 0) return [];

  const milPolys = [];
  const aeroPolys = [];
  for (let i = 0; i < landuses.length; i++) {
    const lu = landuses[i];
    if (!lu || !Array.isArray(lu.polygon) || lu.polygon.length < 3) continue;
    const cLat = clamp(refLat, lu.minLat ?? lu.centerLat, lu.maxLat ?? lu.centerLat);
    const cLng = clamp(refLng, lu.minLng ?? lu.centerLng, lu.maxLng ?? lu.centerLng);
    const d = distMeters(refLat, refLng, cLat, cLng);
    if (d > ZONE_EVICT_DIST_M + 120) continue;
    if (lu.kind === "military") {
      const areaSqM = computePolygonAreaSqM(lu.polygon);
      if (areaSqM >= MILITARY_MIN_AREA_SQM) {
        milPolys.push({ ...lu, areaSqM });
      }
    } else if (lu.kind === "aeroway") {
      aeroPolys.push({ ...lu, areaSqM: computePolygonAreaSqM(lu.polygon) });
    }
  }

  const terminalBldgs = (Array.isArray(buildings) ? buildings : []).filter((b) =>
    b && (String(b.aeroway || "").toLowerCase() === "terminal" || String(b.buildingType || "").toLowerCase() === "terminal")
  );

  const zones = [];
  milPolys.forEach((mp) => {
    const nearAero = aeroPolys.filter((ap) => polygonBoundsOverlap(mp, ap, 0.0045));
    const hasTerminal = terminalBldgs.some((tb) => distMeters(mp.centerLat, mp.centerLng, tb.centerLat, tb.centerLng) < 420);
    const isAirbase = mp.subKind === "airfield" || nearAero.length > 0;
    const isDualUse = isAirbase && (hasTerminal || nearAero.some((ap) => ap.subKind === "terminal" || ap.subKind === "aerodrome"));
    zones.push({
      id: mp.id,
      name: mp.name || (isDualUse ? "軍民合用機場軍事禁區" : (isAirbase ? "空軍基地管制區" : "軍事營區管制區")),
      zoneKind: isDualUse ? "dual_use_airport" : (isAirbase ? "airbase" : "military_base"),
      subZone: isDualUse ? "military_apron" : "military_core",
      areaSqM: mp.areaSqM,
      centerLat: mp.centerLat,
      centerLng: mp.centerLng,
      minLat: mp.minLat, maxLat: mp.maxLat, minLng: mp.minLng, maxLng: mp.maxLng,
      polygon: mp.polygon,
      nearRunways: nearAero.filter((ap) => ap.subKind === "runway" || ap.subKind === "taxiway"),
      nearTerminals: terminalBldgs.filter((tb) => distMeters(mp.centerLat, mp.centerLng, tb.centerLat, tb.centerLng) < 480),
    });
  });

  aeroPolys.forEach((ap) => {
    if (ap.subKind !== "runway") return;
    const nearMil = zones.find((z) => polygonBoundsOverlap(z, ap, 0.0045));
    if (!nearMil) return;
    zones.push({
      id: `shared_rw_${ap.id}`,
      name: ap.name || "軍民合用跑道管制區",
      zoneKind: "dual_use_airport",
      subZone: "shared_runway",
      areaSqM: Math.max(MILITARY_MIN_AREA_SQM, ap.areaSqM || 2000),
      centerLat: ap.centerLat,
      centerLng: ap.centerLng,
      minLat: ap.minLat, maxLat: ap.maxLat, minLng: ap.minLng, maxLng: ap.maxLng,
      polygon: ap.polygon,
      nearRunways: [],
      nearTerminals: nearMil.nearTerminals || [],
    });
  });

  return zones;
}

// 找出離外部道路最近的圍牆邊與精準大門開口位置（確保邊長 >= 12m 時可切出 10m 寬大門供戰車進出）
function findGateOnPerimeter(zone, roads) {
  const poly = zone.polygon;
  const roadList = Array.isArray(roads) ? roads : [];
  let best = { edgeIdx: 0, t: 0.5, lat: (poly[0][0] + poly[1][0]) * 0.5, lng: (poly[0][1] + poly[1][1]) * 0.5, edgeLen: 20 };
  let bestDist = Infinity;

  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const edgeLen = distMeters(p1[0], p1[1], p2[0], p2[1]);
    if (edgeLen < 6) continue;
    const probes = edgeLen > 30 ? [0.25, 0.5, 0.75] : [0.5];
    for (let pi = 0; pi < probes.length; pi++) {
      const t = probes[pi];
      const lat = p1[0] + (p2[0] - p1[0]) * t;
      const lng = p1[1] + (p2[1] - p1[1]) * t;
      if (roadList.length === 0) {
        if (edgeLen > best.edgeLen || bestDist === Infinity) {
          bestDist = 50;
          best = { edgeIdx: i, t, lat, lng, edgeLen };
        }
        continue;
      }
      for (let r = 0; r < roadList.length; r++) {
        const pts = roadList[r]?.points;
        if (!Array.isArray(pts) || roadList[r].isRail) continue;
        const step = Math.max(1, Math.floor(pts.length / 8));
        for (let k = 0; k < pts.length; k += step) {
          const d = distMeters(lat, lng, pts[k][0], pts[k][1]);
          if (d < bestDist) {
            bestDist = d;
            best = { edgeIdx: i, t, lat, lng, edgeLen };
          }
        }
      }
    }
  }
  return best;
}

// 本地低面數巡邏士兵 3D 模型（物件群組輕量複用、離場統一 .dispose()）
function createPatrolGuardMesh() {
  const g = new THREE.Group();
  const camoMat = new THREE.MeshLambertMaterial({ color: 0x3f4f32, side: THREE.DoubleSide });
  const vestMat = new THREE.MeshLambertMaterial({ color: 0x262f22, side: THREE.DoubleSide });
  const skinMat = new THREE.MeshLambertMaterial({ color: 0xd9a780, side: THREE.DoubleSide });
  const helmMat = new THREE.MeshLambertMaterial({ color: 0x2f3b28, side: THREE.DoubleSide });
  const gunMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, side: THREE.DoubleSide });

  const leftLeg = new THREE.Mesh(UNIT_BOX, camoMat);
  leftLeg.scale.set(0.18, 0.72, 0.20);
  leftLeg.position.set(-0.12, 0.36, 0);
  const rightLeg = new THREE.Mesh(UNIT_BOX, camoMat);
  rightLeg.scale.set(0.18, 0.72, 0.20);
  rightLeg.position.set(0.12, 0.36, 0);
  const torso = new THREE.Mesh(UNIT_BOX, vestMat);
  torso.scale.set(0.46, 0.62, 0.26);
  torso.position.set(0, 1.03, 0);
  const head = new THREE.Mesh(UNIT_BOX, skinMat);
  head.scale.set(0.24, 0.26, 0.24);
  head.position.set(0, 1.48, 0);
  const helm = new THREE.Mesh(UNIT_BOX, helmMat);
  helm.scale.set(0.30, 0.16, 0.30);
  helm.position.set(0, 1.62, 0);
  const rifle = new THREE.Mesh(UNIT_BOX, gunMat);
  rifle.scale.set(0.08, 0.10, 0.85);
  rifle.position.set(0.24, 1.05, 0.32);

  g.add(leftLeg, rightLeg, torso, head, helm, rifle);
  g.userData = { leftLeg, rightLeg };
  return g;
}

function findSafeInteriorPoint(zone, candLat, candLng, buildings) {
  if (!isInsideExpandedBuildings(candLat, candLng, buildings, 0.7)) {
    return { lat: candLat, lng: candLng };
  }
  const cosLat = Math.max(0.2, Math.cos(candLat * DEG2RAD));
  for (const r of [3, 6, 10, 15, 22]) {
    for (let a = 0; a < 8; a++) {
      const rad = (a * Math.PI) / 4;
      const lt = candLat + (Math.cos(rad) * r) / METERS_PER_DEG_LAT;
      const lg = candLng + (Math.sin(rad) * r) / (METERS_PER_DEG_LAT * cosLat);
      if (pointInPolygon(lt, lg, zone.polygon) && !isInsideExpandedBuildings(lt, lg, buildings, 0.7)) {
        return { lat: lt, lng: lg };
      }
    }
  }
  return { lat: candLat, lng: candLng };
}

function buildMilitaryZone3D(zone, playerLat, playerLng) {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x6b7280, side: THREE.DoubleSide });
  const breachMat = new THREE.MeshLambertMaterial({ color: 0x7c5328, side: THREE.DoubleSide });
  const wireMat = new THREE.MeshLambertMaterial({ color: 0x475569, side: THREE.DoubleSide });
  const guardMat = new THREE.MeshLambertMaterial({ color: 0x4b5563, side: THREE.DoubleSide });
  const roofMat = new THREE.MeshLambertMaterial({ color: 0x334155, side: THREE.DoubleSide });
  const winMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
  const gateBarMat = new THREE.MeshLambertMaterial({ color: 0xdc2626, side: THREE.DoubleSide });
  const steelMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8, side: THREE.DoubleSide });
  const radarMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1, side: THREE.DoubleSide });

  const roads = getCachedRoads() || [];
  const buildings = getCachedBuildings() || [];
  const gateInfo = findGateOnPerimeter(zone, roads);
  const walls = [];
  const colliders = [];

  const WALL_THICK_M = 0.48;
  const WALL_VIS_H = 2.85;
  const WALL_BURY_M = 0.20;
  const WALL_TOTAL_H = WALL_VIS_H + WALL_BURY_M;
  const WALL_CENTER_Y = WALL_TOTAL_H * 0.5 - WALL_BURY_M;
  const GATE_WIDTH_M = 10.0; // 8m ~ 12m 大門開口供戰車通行

  // 輔助：把經緯度轉為以 zone.centerLat/Lng 為原點之本地 XZ（修正正確引數順序！）
  const toLocalXZ = (lt, lg) => {
    const p = geoToWorldPos(zone.centerLat, zone.centerLng, lt, lg, 0, 0);
    return { x: p.x, z: p.z };
  };

  const solidWallEntries = [];
  const breachWallEntries = [];
  const wireEntries = [];
  let gatePillarA = null;
  let gatePillarB = null;
  let gateEdgeDir = { dx: 1, dz: 0 };

  // 1) 沿 OSM 完整多邊形外框生成閉合實體圍牆，精準切開 10m 大門並對所有建築做 2D 線段裁切
  if (zone.subZone !== "shared_runway") {
    const poly = zone.polygon;
    let segSerial = 0;
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const rawLen = distMeters(p1[0], p1[1], p2[0], p2[1]);
      if (!Number.isFinite(rawLen) || rawLen < 0.8) continue;

      // 若為大門所在邊，將該邊於門中心 ±5m 切分為左右兩段，保留 10m 無碰撞通道
      const rawSubSegs = [];
      if (i === gateInfo.edgeIdx) {
        const wA = toLocalXZ(p1[0], p1[1]);
        const wB = toLocalXZ(p2[0], p2[1]);
        const elen = Math.hypot(wB.x - wA.x, wB.z - wA.z) || 1;
        gateEdgeDir = { dx: (wB.x - wA.x) / elen, dz: (wB.z - wA.z) / elen };
        const halfGapT = Math.min(0.45, (GATE_WIDTH_M * 0.5) / Math.max(1, rawLen));
        const tLeft = Math.max(0, gateInfo.t - halfGapT);
        const tRight = Math.min(1, gateInfo.t + halfGapT);
        const gLatL = p1[0] + (p2[0] - p1[0]) * tLeft;
        const gLngL = p1[1] + (p2[1] - p1[1]) * tLeft;
        const gLatR = p1[0] + (p2[0] - p1[0]) * tRight;
        const gLngR = p1[1] + (p2[1] - p1[1]) * tRight;
        gatePillarA = toLocalXZ(gLatL, gLngL);
        gatePillarB = toLocalXZ(gLatR, gLngR);
        if (tLeft * rawLen >= 1.0) rawSubSegs.push([p1[0], p1[1], gLatL, gLngL]);
        if ((1 - tRight) * rawLen >= 1.0) rawSubSegs.push([gLatR, gLngR, p2[0], p2[1]]);
      } else {
        rawSubSegs.push([p1[0], p1[1], p2[0], p2[1]]);
      }

      // 逐段再以 <= 24m 切分並執行 2D 建築外框裁切，絕不穿入任何建築
      for (let sIdx = 0; sIdx < rawSubSegs.length; sIdx++) {
        const [aLat, aLng, bLat, bLng] = rawSubSegs[sIdx];
        const clipped = clipSegmentOutsideBuildings(aLat, aLng, bLat, bLng, buildings, 0.42);
        for (let cIdx = 0; cIdx < clipped.length; cIdx++) {
          const [cLat1, cLng1, cLat2, cLng2] = clipped[cIdx];
          const cLen = distMeters(cLat1, cLng1, cLat2, cLng2);
          const pieces = Math.max(1, Math.ceil(cLen / 22));
          for (let p = 0; p < pieces; p++) {
            const t0 = p / pieces;
            const t1 = (p + 1) / pieces;
            const sLat1 = cLat1 + (cLat2 - cLat1) * t0;
            const sLng1 = cLng1 + (cLng2 - cLng1) * t0;
            const sLat2 = cLat1 + (cLat2 - cLat1) * t1;
            const sLng2 = cLng1 + (cLng2 - cLng1) * t1;
            const w1 = toLocalXZ(sLat1, sLng1);
            const w2 = toLocalXZ(sLat2, sLng2);
            const dx = w2.x - w1.x;
            const dz = w2.z - w1.z;
            const len3d = Math.hypot(dx, dz);
            if (!Number.isFinite(len3d) || len3d < 0.5) continue;
            const rotY = Math.atan2(dx, dz);
            const mx = (w1.x + w2.x) * 0.5;
            const mz = (w1.z + w2.z) * 0.5;
            const destructible = (segSerial % 4 === 2) && len3d >= 4.0;
            const wallRec = {
              id: `${zone.id}_wall_${segSerial}`,
              lat: (sLat1 + sLat2) * 0.5,
              lng: (sLng1 + sLng2) * 0.5,
              hp: 260,
              maxHp: 260,
              destroyed: false,
              destructible,
              instIdx: destructible ? breachWallEntries.length : solidWallEntries.length,
              instMesh: null,
            };
            const colRec = {
              lat1: sLat1, lng1: sLng1, lat2: sLat2, lng2: sLng2,
              halfT: WALL_THICK_M * 0.5 + 0.08,
              topM: WALL_VIS_H + 0.25,
              wallRec,
            };
            colliders.push(colRec);
            if (destructible) {
              breachWallEntries.push({ mx, mz, len3d, rotY, wallRec });
              walls.push(wallRec);
            } else {
              solidWallEntries.push({ mx, mz, len3d, rotY });
            }
            wireEntries.push({ mx, mz, len3d, rotY });
            segSerial++;
          }
        }
      }
    }
  }

  const dummy = new THREE.Object3D();
  if (solidWallEntries.length > 0) {
    const instSolid = new THREE.InstancedMesh(UNIT_BOX, wallMat, solidWallEntries.length);
    solidWallEntries.forEach((e, idx) => {
      dummy.position.set(e.mx, WALL_CENTER_Y, e.mz);
      dummy.rotation.set(0, e.rotY, 0);
      dummy.scale.set(WALL_THICK_M, WALL_TOTAL_H, e.len3d + 0.14);
      dummy.updateMatrix();
      instSolid.setMatrixAt(idx, dummy.matrix);
    });
    instSolid.instanceMatrix.needsUpdate = true;
    instSolid.frustumCulled = false;
    group.add(instSolid);
  }
  let breachInstMesh = null;
  if (breachWallEntries.length > 0) {
    breachInstMesh = new THREE.InstancedMesh(UNIT_BOX, breachMat, breachWallEntries.length);
    breachWallEntries.forEach((e, idx) => {
      dummy.position.set(e.mx, WALL_CENTER_Y, e.mz);
      dummy.rotation.set(0, e.rotY, 0);
      dummy.scale.set(WALL_THICK_M + 0.04, WALL_TOTAL_H, e.len3d + 0.08);
      dummy.updateMatrix();
      breachInstMesh.setMatrixAt(idx, dummy.matrix);
      e.wallRec.instMesh = breachInstMesh;
      e.wallRec.instIdx = idx;
    });
    breachInstMesh.instanceMatrix.needsUpdate = true;
    breachInstMesh.frustumCulled = false;
    group.add(breachInstMesh);
  }
  if (wireEntries.length > 0) {
    const instWire = new THREE.InstancedMesh(UNIT_BOX, wireMat, wireEntries.length);
    wireEntries.forEach((e, idx) => {
      dummy.position.set(e.mx, WALL_VIS_H + 0.18, e.mz);
      dummy.rotation.set(0, e.rotY, 0);
      dummy.scale.set(0.18, 0.34, e.len3d);
      dummy.updateMatrix();
      instWire.setMatrixAt(idx, dummy.matrix);
    });
    instWire.instanceMatrix.needsUpdate = true;
    instWire.frustumCulled = false;
    group.add(instWire);
  }

  // 2) 大門門柱 ＋ 實體衛哨亭 (Guard Post) ＋ 自動起降柵欄
  const gPos = toLocalXZ(gateInfo.lat, gateInfo.lng);
  const gYaw = Math.atan2(gateEdgeDir.dx, gateEdgeDir.dz);
  const perpX = gateEdgeDir.dz;
  const perpZ = -gateEdgeDir.dx;
  // 確保衛哨亭置於營區內側
  const toCenterDot = (-gPos.x) * perpX + (-gPos.z) * perpZ;
  const inSign = toCenterDot >= 0 ? 1 : -1;

  if (gatePillarA && gatePillarB) {
    [gatePillarA, gatePillarB].forEach((gp) => {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.6, 0.95), guardMat);
      pil.position.set(gp.x, 1.65, gp.z);
      pil.rotation.y = gYaw;
      group.add(pil);
    });
  }

  // 實體衛哨亭（含屋簷、觀察窗與防彈基座）
  const ghOffsetX = (gatePillarB ? gatePillarB.x : gPos.x + gateEdgeDir.dx * 5.2) + perpX * inSign * 2.2;
  const ghOffsetZ = (gatePillarB ? gatePillarB.z : gPos.z + gateEdgeDir.dz * 5.2) + perpZ * inSign * 2.2;
  const guardPostGroup = new THREE.Group();
  guardPostGroup.position.set(ghOffsetX, 0, ghOffsetZ);
  guardPostGroup.rotation.y = gYaw;
  const gpBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.75, 2.4), guardMat);
  gpBody.position.y = 1.28;
  const gpRoof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 3.0), roofMat);
  gpRoof.position.y = 2.78;
  const gpWin = new THREE.Mesh(new THREE.BoxGeometry(2.66, 0.72, 1.75), winMat);
  gpWin.position.y = 1.85;
  guardPostGroup.add(gpBody, gpRoof, gpWin);
  group.add(guardPostGroup);

  const gatePivot = new THREE.Group();
  const pivotBase = gatePillarB || { x: gPos.x + gateEdgeDir.dx * 4.5, z: gPos.z + gateEdgeDir.dz * 4.5 };
  gatePivot.position.set(pivotBase.x, 1.08, pivotBase.z);
  gatePivot.rotation.y = gYaw;
  const gateArmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, GATE_WIDTH_M * 0.85), gateBarMat);
  gateArmMesh.position.set(0, 0, -GATE_WIDTH_M * 0.42);
  gatePivot.add(gateArmMesh);
  group.add(gatePivot);

  // 3) 可破壞通訊塔（破壞後阻止軍營增援波次）
  const commsPt = findSafeInteriorPoint(zone, zone.centerLat + 0.00014, zone.centerLng - 0.00014, buildings);
  const cPos = toLocalXZ(commsPt.lat, commsPt.lng);
  const commsGroup = new THREE.Group();
  commsGroup.position.set(cPos.x, 0, cPos.z);
  const towerMast = new THREE.Mesh(new THREE.BoxGeometry(0.95, 13.5, 0.95), steelMat);
  towerMast.position.y = 6.6;
  const towerCross = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.35, 0.35), steelMat);
  towerCross.position.y = 11.4;
  commsGroup.add(towerMast, towerCross);
  group.add(commsGroup);

  // 4) 可破壞旋轉防空雷達（破壞後解除營區對空防空鎖定）
  const radarPt = findSafeInteriorPoint(zone, zone.centerLat - 0.00014, zone.centerLng + 0.00016, buildings);
  const rPos = toLocalXZ(radarPt.lat, radarPt.lng);
  const radarGroup = new THREE.Group();
  radarGroup.position.set(rPos.x, 0, rPos.z);
  const radarBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2.6), guardMat);
  radarBase.position.y = 1.0;
  const radarDishMesh = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.4, 0.32), radarMat);
  radarDishMesh.position.y = 3.1;
  radarGroup.add(radarBase, radarDishMesh);
  group.add(radarGroup);

  // 5) 本地巡邏士兵 NPC（1 名大門衛哨 ＋ 3~4 名營區內巡邏兵，避開建築內部，0 Firestore 讀寫）
  const guards = [];
  const cosLat = Math.max(0.2, Math.cos(zone.centerLat * DEG2RAD));
  const localToLatLng = (lx, lz) => ({
    lat: zone.centerLat - lz / METERS_PER_DEG_LAT,
    lng: zone.centerLng + lx / (METERS_PER_DEG_LAT * cosLat),
  });

  // 5a) 大門衛哨兵（駐守衛哨亭前）
  const sentryLocX = gPos.x + perpX * inSign * 2.4;
  const sentryLocZ = gPos.z + perpZ * inSign * 2.4;
  const sentryGeo = findSafeInteriorPoint(zone, localToLatLng(sentryLocX, sentryLocZ).lat, localToLatLng(sentryLocX, sentryLocZ).lng, buildings);
  const sentryXZ = toLocalXZ(sentryGeo.lat, sentryGeo.lng);
  const sentryMesh = createPatrolGuardMesh();
  sentryMesh.position.set(sentryXZ.x, 0, sentryXZ.z);
  sentryMesh.rotation.y = Math.atan2(-perpX * inSign, -perpZ * inSign);
  group.add(sentryMesh);
  guards.push({
    mesh: sentryMesh,
    isSentry: true,
    waypoints: [sentryXZ],
    wpIdx: 0,
    x: sentryXZ.x,
    z: sentryXZ.z,
    phase: 0,
  });

  // 5b) 營區內動線巡邏兵（從多邊形頂點向營區中心內縮 32% 建立巡邏迴圈，每個路徑點避開建築內部）
  const patrolRing = [];
  const pStep = Math.max(1, Math.floor(zone.polygon.length / 8));
  for (let i = 0; i < zone.polygon.length; i += pStep) {
    const v = zone.polygon[i];
    const pLat = v[0] * 0.68 + zone.centerLat * 0.32;
    const pLng = v[1] * 0.68 + zone.centerLng * 0.32;
    if (!isInsideExpandedBuildings(pLat, pLng, buildings, 0.9)) {
      patrolRing.push(toLocalXZ(pLat, pLng));
    }
  }
  if (patrolRing.length >= 2) {
    const numPatrols = Math.min(4, Math.max(2, Math.floor(patrolRing.length / 2)));
    for (let gIdx = 0; gIdx < numPatrols; gIdx++) {
      const startIdx = Math.floor((gIdx / numPatrols) * patrolRing.length);
      const startPt = patrolRing[startIdx];
      const m = createPatrolGuardMesh();
      m.position.set(startPt.x, 0, startPt.z);
      group.add(m);
      guards.push({
        mesh: m,
        isSentry: false,
        waypoints: patrolRing,
        wpIdx: (startIdx + 1) % patrolRing.length,
        x: startPt.x,
        z: startPt.z,
        phase: gIdx * 1.7,
      });
    }
  }

  const rootPos = geoToWorldPos(playerLat, playerLng, zone.centerLat, zone.centerLng, 0, 0);
  group.position.set(rootPos.x, rootPos.y, rootPos.z);

  return {
    zone,
    group,
    walls,
    colliders,
    guards,
    gatePt: { lat: gateInfo.lat, lng: gateInfo.lng },
    gatePivot,
    gateOpenT: 0,
    commsTower: {
      id: `${zone.id}_comms`,
      lat: commsPt.lat,
      lng: commsPt.lng,
      hp: 420,
      maxHp: 420,
      destroyed: false,
      group: commsGroup,
    },
    aaRadar: {
      id: `${zone.id}_aaradar`,
      lat: radarPt.lat,
      lng: radarPt.lng,
      hp: 380,
      maxHp: 380,
      destroyed: false,
      group: radarGroup,
      dishMesh: radarDishMesh,
    },
    alertStage: 0,
    enteredAt: 0,
    lastAaAttackAt: 0,
    lastReinforceAt: 0,
    lastSeenAt: Date.now(),
  };
}

// ── 全地圖一般圍牆／圍籬 (barrier=wall|fence) InstancedMesh 與防穿建築裁切建置 ──
function rebuildMapBarriers3D(refLat, refLng) {
  if (!barrierRootGroup) return;
  while (barrierRootGroup.children.length > 0) {
    const ch = barrierRootGroup.children[0];
    barrierRootGroup.remove(ch);
    disposeGroup(ch);
  }
  activeBarrierColliders = [];

  const barriers = getCachedBarriers?.() || [];
  if (barriers.length === 0) return;
  const buildings = getCachedBuildings() || [];
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x8b867b, side: THREE.DoubleSide });
  const fenceMat = new THREE.MeshLambertMaterial({ color: 0x475569, side: THREE.DoubleSide });

  const wallSegs = [];
  const fenceSegs = [];
  const toLocalXZ = (lt, lg) => geoToWorldPos(refLat, refLng, lt, lg, 0, 0);

  for (let i = 0; i < barriers.length && (wallSegs.length + fenceSegs.length) < 420; i++) {
    const br = barriers[i];
    if (!br || !Array.isArray(br.points) || br.points.length < 2) continue;
    const isFence = br.kind === "fence";
    const wallH = isFence ? 2.2 : 2.65;
    const thick = isFence ? 0.40 : 0.46;
    const nPts = br.points.length;
    for (let j = 0; j < nPts - 1; j++) {
      const p1 = br.points[j];
      const p2 = br.points[j + 1];
      const clipped = clipSegmentOutsideBuildings(p1[0], p1[1], p2[0], p2[1], buildings, 0.40);
      for (let c = 0; c < clipped.length; c++) {
        const [aLat, aLng, bLat, bLng] = clipped[c];
        if (distMeters(refLat, refLng, (aLat + bLat) * 0.5, (aLng + bLng) * 0.5) > 340) continue;
        const w1 = toLocalXZ(aLat, aLng);
        const w2 = toLocalXZ(bLat, bLng);
        const dx = w2.x - w1.x, dz = w2.z - w1.z;
        const len3d = Math.hypot(dx, dz);
        if (!Number.isFinite(len3d) || len3d < 0.6) continue;
        const entry = {
          mx: (w1.x + w2.x) * 0.5,
          mz: (w1.z + w2.z) * 0.5,
          len3d,
          rotY: Math.atan2(dx, dz),
          h: wallH + 0.20,
          y: (wallH + 0.20) * 0.5 - 0.20,
          thick,
        };
        if (isFence) fenceSegs.push(entry);
        else wallSegs.push(entry);
        activeBarrierColliders.push({
          lat1: aLat, lng1: aLng, lat2: bLat, lng2: bLng,
          halfT: thick * 0.5 + 0.08,
          topM: wallH + 0.2,
        });
      }
    }
  }

  const dummy = new THREE.Object3D();
  const buildInst = (list, mat) => {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(UNIT_BOX, mat, list.length);
    list.forEach((e, idx) => {
      dummy.position.set(e.mx, e.y, e.mz);
      dummy.rotation.set(0, e.rotY, 0);
      dummy.scale.set(e.thick, e.h, e.len3d + 0.08);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    barrierRootGroup.add(inst);
  };
  buildInst(wallSegs, wallMat);
  buildInst(fenceSegs, fenceMat);
  barrierRootGroup.userData = { refLat, refLng };
}

// ── 實體圍牆物理碰撞查詢（供 pc_world_3d.js 整合，同步阻擋步兵／載具／子彈／火箭／投擲物）──
function collectAllActiveWallColliders() {
  const out = [];
  for (let i = 0; i < activeBarrierColliders.length; i++) out.push(activeBarrierColliders[i]);
  zoneMeshCache.forEach((rec) => {
    if (!Array.isArray(rec.colliders)) return;
    for (let i = 0; i < rec.colliders.length; i++) {
      const c = rec.colliders[i];
      if (c.wallRec && c.wallRec.destroyed) continue;
      out.push(c);
    }
  });
  return out;
}

function pointHitsWallSegment(lat, lng, altM, col, extraRadiusM = 0.55) {
  if (altM >= (col.topM || 2.95)) return false;
  const cosLat = Math.max(0.2, Math.cos(lat * DEG2RAD));
  const ax = (col.lng1 - lng) * METERS_PER_DEG_LAT * cosLat;
  const ay = (col.lat1 - lat) * METERS_PER_DEG_LAT;
  const bx = (col.lng2 - lng) * METERS_PER_DEG_LAT * cosLat;
  const by = (col.lat2 - lat) * METERS_PER_DEG_LAT;
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 1e-6 ? clamp(((-ax) * dx + (-ay) * dy) / l2, 0, 1) : 0;
  const cx = ax + dx * t, cy = ay + dy * t;
  const lim = (col.halfT || 0.30) + extraRadiusM;
  return (cx * cx + cy * cy) < lim * lim;
}

export function resolveWallMovementCollision(curLat, curLng, nextLat, nextLng, altM = 0, radiusM = 0.65) {
  const cols = collectAllActiveWallColliders();
  if (cols.length === 0) return { lat: nextLat, lng: nextLng, collided: false };
  const curAlt = Math.max(0, Number(altM || 0));

  const hitsAny = (lt, lg) => {
    for (let i = 0; i < cols.length; i++) {
      if (pointHitsWallSegment(lt, lg, curAlt, cols[i], radiusM)) return true;
    }
    return false;
  };
  const sweepHits = (aLat, aLng, bLat, bLng) => {
    for (let s = 1; s <= 4; s++) {
      const t = s / 4;
      if (hitsAny(aLat + (bLat - aLat) * t, aLng + (bLng - aLng) * t)) return true;
    }
    return false;
  };

  if (!sweepHits(curLat, curLng, nextLat, nextLng)) {
    return { lat: nextLat, lng: nextLng, collided: false };
  }
  if (!sweepHits(curLat, curLng, nextLat, curLng)) {
    return { lat: nextLat, lng: curLng, collided: true };
  }
  if (!sweepHits(curLat, curLng, curLat, nextLng)) {
    return { lat: curLat, lng: nextLng, collided: true };
  }
  return { lat: curLat, lng: curLng, collided: true };
}

export function raycastWallHit(lat1, lng1, alt1, lat2, lng2, alt2) {
  const cols = collectAllActiveWallColliders();
  if (cols.length === 0) return null;
  if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) return null;
  const totalDistM = distMeters(lat1, lng1, lat2, lng2);
  if (totalDistM < 0.05) return null;

  const steps = clamp(Math.ceil(totalDistM / 0.40), 2, 72);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const lt = lat1 + (lat2 - lat1) * t;
    const lg = lng1 + (lng2 - lng1) * t;
    const al = alt1 + (alt2 - alt1) * t;
    for (let k = 0; k < cols.length; k++) {
      const col = cols[k];
      if (pointHitsWallSegment(lt, lg, al, col, 0.16)) {
        const prevT = Math.max(0, (i - 1) / steps);
        const pLat = lat1 + (lat2 - lat1) * prevT;
        const pLng = lng1 + (lng2 - lng1) * prevT;
        const pAlt = alt1 + (alt2 - alt1) * prevT;
        const cosLat = Math.max(0.2, Math.cos(lt * DEG2RAD));
        const wx = (col.lng2 - col.lng1) * cosLat;
        const wy = col.lat2 - col.lat1;
        const wLen = Math.hypot(wx, wy) || 1;
        let nE = -wy / wLen;
        let nN = wx / wLen;
        const rayE = (lng2 - lng1) * cosLat;
        const rayN = lat2 - lat1;
        if (rayE * nE + rayN * nN > 0) { nE = -nE; nN = -nN; }
        return {
          lat: pLat,
          lng: pLng,
          hitLat: lt,
          hitLng: lg,
          altM: Math.max(0.25, pAlt),
          distM: totalDistM * prevT,
          t: prevT,
          normalE: nE,
          normalN: nN,
          isRoof: false,
          isWall: true,
        };
      }
    }
  }
  return null;
}

export function syncMilitaryZones3D(state, now = Date.now(), dt = 0.016) {
  if (!state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return;
  const zones = collectActiveMilitaryZones(state.lat, state.lng);
  const activeIds = new Set(zones.map((z) => z.id));

  // 清除離開逾 500m 或已不在清單中的軍事基地模型，強制釋放顯存
  zoneMeshCache.forEach((rec, id) => {
    const cLat = clamp(state.lat, rec.zone.minLat ?? rec.zone.centerLat, rec.zone.maxLat ?? rec.zone.centerLat);
    const cLng = clamp(state.lng, rec.zone.minLng ?? rec.zone.centerLng, rec.zone.maxLng ?? rec.zone.centerLng);
    const d = distMeters(state.lat, state.lng, cLat, cLng);
    if (!activeIds.has(id) || d > ZONE_EVICT_DIST_M) {
      if (rec.group && rec.group.parent) rec.group.parent.remove(rec.group);
      disposeGroup(rec.group);
      zoneMeshCache.delete(id);
    }
  });

  if (state.platform !== "pc" || !isScene3DReady()) return;
  const roots = ensureMilitaryRoots();
  if (!roots) return;

  // 進入封閉建築室內（非天台、非探頭）時自動隱藏外部圍牆，杜絕任何外部圍牆穿入室內
  const insideEnclosed = Boolean(state.pcInsideBuilding && !state.pcInsideBuilding.isRooftop && state.stance !== "peek");
  roots.militaryRootGroup.visible = !insideEnclosed;
  roots.barrierRootGroup.visible = !insideEnclosed;

  // 同步全地圖 barrier=wall|fence 圍牆
  const meta = getBuildingLoadMeta?.() || { version: 0, barriersCount: 0 };
  const sig = `${meta.version}_${meta.barriersCount || 0}`;
  if (sig !== barrierBuildSig) {
    barrierBuildSig = sig;
    rebuildMapBarriers3D(state.lat, state.lng);
  }
  if (barrierRootGroup.userData && Number.isFinite(barrierRootGroup.userData.refLat)) {
    const bp = geoToWorldPos(state.lat, state.lng, barrierRootGroup.userData.refLat, barrierRootGroup.userData.refLng, 0, 0);
    barrierRootGroup.position.set(bp.x, bp.y, bp.z);
  }

  const safeDt = Math.min(0.08, Math.max(0.004, Number(dt || 0.016)));
  zones.forEach((z) => {
    let rec = zoneMeshCache.get(z.id);
    if (!rec) {
      rec = buildMilitaryZone3D(z, state.lat, state.lng);
      roots.militaryRootGroup.add(rec.group);
      zoneMeshCache.set(z.id, rec);
    }
    rec.lastSeenAt = now;
    const pos = geoToWorldPos(state.lat, state.lng, z.centerLat, z.centerLng, 0, 0);
    rec.group.position.set(pos.x, pos.y, pos.z);

    if (rec.aaRadar && !rec.aaRadar.destroyed && rec.aaRadar.dishMesh) {
      rec.aaRadar.dishMesh.rotation.y += safeDt * 1.45;
    }

    if (rec.gatePivot) {
      const gateDist = distMeters(state.lat, state.lng, rec.gatePt.lat, rec.gatePt.lng);
      const wantOpen = gateDist < 14 && (Boolean(state.shieldOn) || Boolean(state.pcVehicleKind));
      rec.gateOpenT += ((wantOpen ? 1 : 0) - rec.gateOpenT) * clamp(safeDt * 4, 0, 1);
      rec.gatePivot.rotation.x = rec.gateOpenT * (Math.PI * 0.44);
    }

    // 驅動本地巡邏士兵沿安全動線循環巡邏（0 Firestore 讀寫）
    if (Array.isArray(rec.guards)) {
      for (let gi = 0; gi < rec.guards.length; gi++) {
        const gd = rec.guards[gi];
        if (!gd || !gd.mesh) continue;
        if (gd.isSentry || !Array.isArray(gd.waypoints) || gd.waypoints.length < 2) {
          gd.phase += safeDt * 0.8;
          gd.mesh.rotation.y += Math.sin(gd.phase) * safeDt * 0.12;
          continue;
        }
        const target = gd.waypoints[gd.wpIdx];
        const dx = target.x - gd.x;
        const dz = target.z - gd.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.8) {
          gd.wpIdx = (gd.wpIdx + 1) % gd.waypoints.length;
        } else {
          const spd = 1.65;
          const step = Math.min(dist, spd * safeDt);
          gd.x += (dx / dist) * step;
          gd.z += (dz / dist) * step;
          gd.mesh.position.set(gd.x, 0, gd.z);
          gd.mesh.rotation.y = Math.atan2(dx, dz);
          gd.phase += safeDt * 6.2;
          const swing = Math.sin(gd.phase) * 0.42;
          if (gd.mesh.userData?.leftLeg) gd.mesh.userData.leftLeg.rotation.x = swing;
          if (gd.mesh.userData?.rightLeg) gd.mesh.userData.rightLeg.rotation.x = -swing;
        }
      }
    }
  });
}

export function getActiveMilitaryZoneInfo(state) {
  if (!state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return null;
  const zones = collectActiveMilitaryZones(state.lat, state.lng);
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const inCivilTerminal = Array.isArray(z.nearTerminals) && z.nearTerminals.some(
      (tb) => distMeters(state.lat, state.lng, tb.centerLat, tb.centerLng) <= 65
    );
    if (inCivilTerminal) {
      return {
        zone: z,
        subZone: "civil_terminal",
        label: "民航航廈安全區",
        inside: true,
        hostileAllowed: false,
      };
    }
    const inside = pointInPolygon(state.lat, state.lng, z.polygon);
    const edgeDist = distMeters(state.lat, state.lng, z.centerLat, z.centerLng);
    if (inside || edgeDist < 36) {
      return {
        zone: z,
        subZone: z.subZone,
        label: z.subZone === "shared_runway" ? "共用跑道管制區" : (z.name || "軍事禁區"),
        inside,
        hostileAllowed: true,
      };
    }
  }
  return null;
}

export function stepMilitaryZoneLogic(state, now = Date.now(), dt = 0.016, callbacks = {}) {
  if (!state || !state.loggedIn || state.inCustomRoom) {
    if (state) {
      state.militaryAlertStage = 0;
      state.militaryZoneName = "";
      state.militaryZoneKind = "";
    }
    return;
  }

  const info = getActiveMilitaryZoneInfo(state);
  if (!info || !info.hostileAllowed) {
    state.militaryAlertStage = 0;
    state.militaryZoneName = info ? info.label : "";
    state.militaryZoneKind = info ? info.subZone : "";
    return;
  }

  state.militaryZoneName = info.label;
  state.militaryZoneKind = info.subZone;

  if (state.shieldOn) {
    state.militaryAlertStage = 1;
    return;
  }

  let rec = zoneMeshCache.get(info.zone.id);
  if (!rec) {
    rec = {
      zone: info.zone,
      group: null,
      walls: [],
      colliders: [],
      guards: [],
      commsTower: { hp: 420, maxHp: 420, destroyed: false, lat: info.zone.centerLat, lng: info.zone.centerLng },
      aaRadar: { hp: 380, maxHp: 380, destroyed: false, lat: info.zone.centerLat, lng: info.zone.centerLng },
      alertStage: 0,
      enteredAt: 0,
      lastAaAttackAt: 0,
      lastReinforceAt: 0,
      lastSeenAt: now,
    };
    zoneMeshCache.set(info.zone.id, rec);
  }

  if (!info.inside) {
    rec.alertStage = 1;
    rec.enteredAt = 0;
    state.militaryAlertStage = 1;
    return;
  }

  if (!rec.enteredAt) rec.enteredAt = now;
  const elapsedMs = now - rec.enteredAt;
  const firedRecently = (now - (state.lastFireAt || 0)) < 15000;
  const stage = (firedRecently || elapsedMs >= 6000) ? 3 : 2;
  if (stage > rec.alertStage && typeof callbacks.onAlertStageChange === "function") {
    callbacks.onAlertStageChange(stage, info.label);
  }
  rec.alertStage = stage;
  state.militaryAlertStage = stage;

  if (stage >= 3 && rec.aaRadar && !rec.aaRadar.destroyed && state.pcVehicleKind === "heli" && (state.altitudeM || 0) >= 6) {
    state.militaryAaLockUntil = now + 2200;
    state.aaLockWarnUntil = now + 2200;
    state.aaLockSource = "營區防空雷達";
    if (now - (rec.lastAaAttackAt || 0) >= 4200) {
      rec.lastAaAttackAt = now;
      if (typeof callbacks.onMilitaryAaStrike === "function") {
        callbacks.onMilitaryAaStrike(32, info.label);
      }
    }
  }

  if (stage >= 3 && rec.commsTower && !rec.commsTower.destroyed && (now - (rec.lastReinforceAt || 0) >= 28000)) {
    rec.lastReinforceAt = now;
    if (typeof callbacks.onMilitaryReinforce === "function") {
      callbacks.onMilitaryReinforce(info.zone);
    }
  }
}

// 爆破／重火力破壞軍事區圍牆、通訊塔、防空雷達（發放非積分戰術獎勵：金幣、零件、機砲/火箭彈藥）
export function damageMilitaryStructuresInRadius(lat, lng, radiusM, dmg, weaponType = "bullet", onReward = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || dmg <= 0) return 0;
  const isHeavy = weaponType === "explosive" || weaponType === "rocket" || weaponType === "tank_shell" || weaponType === "autocannon";
  let hits = 0;
  const zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  zoneMeshCache.forEach((rec) => {
    if (isHeavy && Array.isArray(rec.walls)) {
      rec.walls.forEach((w) => {
        if (w.destroyed) return;
        const d = distMeters(lat, lng, w.lat, w.lng);
        if (d <= radiusM + 3.5) {
          w.hp -= dmg;
          hits++;
          if (w.hp <= 0) {
            w.destroyed = true;
            if (w.instMesh && Number.isFinite(w.instIdx)) {
              w.instMesh.setMatrixAt(w.instIdx, zeroMat);
              w.instMesh.instanceMatrix.needsUpdate = true;
            }
            if (typeof onReward === "function") {
              onReward({ kind: "wall_breach", label: "營區圍牆爆破缺口", coins: 40, partsT3: 1, ammoAutocannon: 0, rockets: 0 });
            }
          }
        }
      });
    }

    const ct = rec.commsTower;
    if (ct && !ct.destroyed && distMeters(lat, lng, ct.lat, ct.lng) <= radiusM + 3.8) {
      ct.hp -= isHeavy ? dmg : dmg * 0.45;
      hits++;
      if (ct.hp <= 0) {
        ct.destroyed = true;
        if (ct.group) ct.group.visible = false;
        if (typeof onReward === "function") {
          onReward({ kind: "comms_tower", label: "摧毀營區通訊塔（增援中斷）", coins: 180, partsT3: 2, ammoAutocannon: 24, rockets: 1 });
        }
      }
    }

    const ar = rec.aaRadar;
    if (ar && !ar.destroyed && distMeters(lat, lng, ar.lat, ar.lng) <= radiusM + 4.0) {
      ar.hp -= isHeavy ? dmg : dmg * 0.45;
      hits++;
      if (ar.hp <= 0) {
        ar.destroyed = true;
        if (ar.group) ar.group.visible = false;
        if (typeof onReward === "function") {
          onReward({ kind: "aa_radar", label: "摧毀防空雷達（解除防空鎖定）", coins: 220, partsT4: 1, ammoAutocannon: 30, rockets: 2 });
        }
      }
    }
  });

  return hits;
}

export function clearMilitaryZones3D() {
  zoneMeshCache.forEach((rec) => {
    if (rec.group && rec.group.parent) rec.group.parent.remove(rec.group);
    disposeGroup(rec.group);
  });
  zoneMeshCache.clear();
  if (barrierRootGroup) {
    while (barrierRootGroup.children.length > 0) {
      const ch = barrierRootGroup.children[0];
      barrierRootGroup.remove(ch);
      disposeGroup(ch);
    }
  }
  activeBarrierColliders = [];
  barrierBuildSig = "";
}
