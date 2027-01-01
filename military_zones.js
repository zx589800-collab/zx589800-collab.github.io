// ==========================================================
// GLOBAL AR HUNT V12 - 全球 OSM 軍事基地／空軍基地／軍民合用機場三區分流與防空設施系統 (military_zones.js)
// 1. 100% 依全球 OSM landuse=military / military=* / aeroway=* 標籤驅動，嚴禁任何地點或座標硬編碼
// 2. 面積過濾門檻：以平面鞋帶公式計算多邊形面積，小於 1,500 平方公尺者自動排除，避免零星紀念碑誤判為軍營
// 3. 軍民合用機場三區分流：自動切分 民航航廈安全區 (civil_terminal) / 共用跑道管制區 (shared_runway) / 軍用停機坪禁區 (military_apron)
// 4. 完整營區 3D 結構：可爆破突破圍牆段、道路交叉口自動柵欄與哨亭、可破壞通訊塔（斷援）與旋轉防空雷達（斷防空鎖定）
// 5. 三段式哨兵警戒（警告 -> 警戒 -> 敵對），嚴格遵守玩家自動保護開關 (shieldOn)；破壞軍事設施僅發放金幣/零件/彈藥（零榮譽積分）
// ==========================================================
import { THREE, getScene3D, isScene3DReady, geoToWorldPos } from "./scene3d.js?v=12.0";
import { getCachedLanduses, getCachedBuildings, getCachedRoads } from "./buildings.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

export const MILITARY_MIN_AREA_SQM = 1500;
const ZONE_EVICT_DIST_M = 500;

const zoneMeshCache = new Map(); // zoneId -> { zone, group, walls[], commsTower, aaRadar, radarDishMesh, gateArmMesh, gateOpenT, lastSeenAt }
let militaryRootGroup = null;

function disposeGroup(group) {
  if (!group) return;
  group.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === "function") {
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

function ensureMilitaryRoot() {
  const ctx = getScene3D();
  const host = ctx?.worldRoot || ctx?.worldScene;
  if (!host) return null;
  if (!militaryRootGroup) {
    militaryRootGroup = new THREE.Group();
    militaryRootGroup.name = "military_zones_root";
    host.add(militaryRootGroup);
  }
  return militaryRootGroup;
}

export function computePolygonAreaSqM(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return 0;
  let sumLat = 0;
  for (let i = 0; i < polygon.length; i++) sumLat += polygon[i][0];
  const refLat = sumLat / polygon.length;
  const cosLat = Math.max(0.15, Math.cos((refLat * Math.PI) / 180));
  let area2 = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const x1 = polygon[j][1] * 111320 * cosLat;
    const y1 = polygon[j][0] * 111320;
    const x2 = polygon[i][1] * 111320 * cosLat;
    const y2 = polygon[i][0] * 111320;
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
    const d = distMeters(refLat, refLng, lu.centerLat, lu.centerLng);
    if (d > ZONE_EVICT_DIST_M + 160) continue;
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

  // 若周邊僅有軍民合用跑道與航廈（尚未含 military_apron 內），也建立跑道警戒參照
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

function findGatePointOnPerimeter(zone, roads) {
  const poly = zone.polygon;
  let best = { lat: poly[0][0], lng: poly[0][1], nextLat: poly[1][0], nextLng: poly[1][1] };
  let bestDist = Infinity;
  const roadList = Array.isArray(roads) ? roads : [];
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    const midLat = (p1[0] + p2[0]) * 0.5;
    const midLng = (p1[1] + p2[1]) * 0.5;
    for (let r = 0; r < roadList.length; r++) {
      const pts = roadList[r]?.points;
      if (!Array.isArray(pts)) continue;
      for (let k = 0; k < pts.length; k += Math.max(1, Math.floor(pts.length / 6))) {
        const d = distMeters(midLat, midLng, pts[k][0], pts[k][1]);
        if (d < bestDist) {
          bestDist = d;
          best = { lat: midLat, lng: midLng, nextLat: p2[0], nextLng: p2[1] };
        }
      }
    }
  }
  return best;
}

function buildMilitaryZone3D(zone, playerLat, playerLng) {
  const group = new THREE.Group();
  const wallMat = new THREE.MeshLambertMaterial({ color: 0x6b7280 });
  const breachMat = new THREE.MeshLambertMaterial({ color: 0x854d0e });
  const guardMat = new THREE.MeshLambertMaterial({ color: 0x4b5563 });
  const gateBarMat = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
  const steelMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });
  const radarMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });

  const roads = getCachedRoads();
  const gatePt = findGatePointOnPerimeter(zone, roads);
  const walls = [];

  // 1) 軍營實景圍牆（每隔數段配置一塊可爆破突破牆段，道路交叉口保留大門通道）
  if (zone.subZone !== "shared_runway") {
    const poly = zone.polygon;
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i];
      const p2 = poly[(i + 1) % poly.length];
      const segLen = distMeters(p1[0], p1[1], p2[0], p2[1]);
      if (segLen < 3 || segLen > 260) continue;
      const midLat = (p1[0] + p2[0]) * 0.5;
      const midLng = (p1[1] + p2[1]) * 0.5;
      const isGateSeg = distMeters(midLat, midLng, gatePt.lat, gatePt.lng) < 12;
      if (isGateSeg) continue;

      const w1 = geoToWorldPos(p1[0], p1[1], zone.centerLat, zone.centerLng, 0);
      const w2 = geoToWorldPos(p2[0], p2[1], zone.centerLat, zone.centerLng, 0);
      const dx = w2.x - w1.x;
      const dz = w2.z - w1.z;
      const len3d = Math.hypot(dx, dz);
      const rotY = Math.atan2(dx, dz);
      const destructible = (i % 3 === 1);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 2.75, len3d),
        destructible ? breachMat : wallMat
      );
      mesh.position.set((w1.x + w2.x) * 0.5, 1.375, (w1.z + w2.z) * 0.5);
      mesh.rotation.y = rotY;
      group.add(mesh);
      if (destructible) {
        walls.push({
          id: `${zone.id}_wall_${i}`,
          lat: midLat,
          lng: midLng,
          hp: 260,
          maxHp: 260,
          destroyed: false,
          mesh,
        });
      }
    }
  }

  // 2) 大門哨亭 + 自動起降柵欄
  const gPos = geoToWorldPos(gatePt.lat, gatePt.lng, zone.centerLat, zone.centerLng, 0);
  const guardhouse = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.7, 2.4), guardMat);
  guardhouse.position.set(gPos.x + 3.2, 1.35, gPos.z);
  group.add(guardhouse);

  const gatePivot = new THREE.Group();
  gatePivot.position.set(gPos.x + 1.8, 1.05, gPos.z);
  const gateArmMesh = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.14, 0.14), gateBarMat);
  gateArmMesh.position.set(-2.2, 0, 0);
  gatePivot.add(gateArmMesh);
  group.add(gatePivot);

  // 3) 可破壞通訊塔（破壞後阻止軍營增援波次）
  const commsLat = zone.centerLat + 0.00014;
  const commsLng = zone.centerLng - 0.00014;
  const cPos = geoToWorldPos(commsLat, commsLng, zone.centerLat, zone.centerLng, 0);
  const commsGroup = new THREE.Group();
  commsGroup.position.set(cPos.x, 0, cPos.z);
  const towerMast = new THREE.Mesh(new THREE.BoxGeometry(0.95, 13.5, 0.95), steelMat);
  towerMast.position.y = 6.75;
  commsGroup.add(towerMast);
  const towerCross = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.35, 0.35), steelMat);
  towerCross.position.y = 11.5;
  commsGroup.add(towerCross);
  group.add(commsGroup);

  // 4) 可破壞旋轉防空雷達（破壞後解除營區對空防空鎖定）
  const radarLat = zone.centerLat - 0.00014;
  const radarLng = zone.centerLng + 0.00016;
  const rPos = geoToWorldPos(radarLat, radarLng, zone.centerLat, zone.centerLng, 0);
  const radarGroup = new THREE.Group();
  radarGroup.position.set(rPos.x, 0, rPos.z);
  const radarBase = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2.6), guardMat);
  radarBase.position.y = 1.1;
  radarGroup.add(radarBase);
  const radarDishMesh = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.4, 0.32), radarMat);
  radarDishMesh.position.y = 3.2;
  radarGroup.add(radarDishMesh);
  group.add(radarGroup);

  const rootPos = geoToWorldPos(zone.centerLat, zone.centerLng, playerLat, playerLng, 0);
  group.position.set(rootPos.x, rootPos.y, rootPos.z);

  return {
    zone,
    group,
    walls,
    gatePt,
    gatePivot,
    gateOpenT: 0,
    commsTower: {
      id: `${zone.id}_comms`,
      lat: commsLat,
      lng: commsLng,
      hp: 420,
      maxHp: 420,
      destroyed: false,
      group: commsGroup,
    },
    aaRadar: {
      id: `${zone.id}_aaradar`,
      lat: radarLat,
      lng: radarLng,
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

export function syncMilitaryZones3D(state, now = Date.now(), dt = 0.016) {
  if (!state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return;
  const zones = collectActiveMilitaryZones(state.lat, state.lng);
  const activeIds = new Set(zones.map((z) => z.id));

  // 清除離開逾 500m 或已不在清單中的軍事基地模型，強制釋放顯存
  zoneMeshCache.forEach((rec, id) => {
    const d = distMeters(state.lat, state.lng, rec.zone.centerLat, rec.zone.centerLng);
    if (!activeIds.has(id) || d > ZONE_EVICT_DIST_M) {
      if (rec.group && rec.group.parent) rec.group.parent.remove(rec.group);
      disposeGroup(rec.group);
      zoneMeshCache.delete(id);
    }
  });

  if (state.platform !== "pc" || !isScene3DReady()) return;
  const root = ensureMilitaryRoot();
  if (!root) return;

  zones.forEach((z) => {
    let rec = zoneMeshCache.get(z.id);
    if (!rec) {
      rec = buildMilitaryZone3D(z, state.lat, state.lng);
      root.add(rec.group);
      zoneMeshCache.set(z.id, rec);
    }
    rec.lastSeenAt = now;
    const pos = geoToWorldPos(state.lat, state.lng, z.centerLat, z.centerLng, 0, 0);
    rec.group.position.set(pos.x, pos.y, pos.z);

    // 旋轉防空雷達盤
    if (rec.aaRadar && !rec.aaRadar.destroyed && rec.aaRadar.dishMesh) {
      rec.aaRadar.dishMesh.rotation.y += dt * 1.45;
    }

    // 大門自動起降柵欄（於警告階段或開啟自動保護時緩慢開合提示）
    if (rec.gatePivot) {
      const gateDist = distMeters(state.lat, state.lng, rec.gatePt.lat, rec.gatePt.lng);
      const wantOpen = gateDist < 12 && Boolean(state.shieldOn);
      rec.gateOpenT += ((wantOpen ? 1 : 0) - rec.gateOpenT) * clamp(dt * 4, 0, 1);
      rec.gatePivot.rotation.z = rec.gateOpenT * (Math.PI * 0.42);
    }
  });
}

export function getActiveMilitaryZoneInfo(state) {
  if (!state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return null;
  const zones = collectActiveMilitaryZones(state.lat, state.lng);
  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    // 若位於民航航廈安全半徑 65m 內，判為 civil_terminal（安全區不觸發敵對）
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

  // 嚴格遵守 §2.9.3：玩家開啟自動保護時完全免疫軍事區紅名仇恨與防空鎖定
  if (state.shieldOn) {
    state.militaryAlertStage = 1;
    return;
  }

  let rec = zoneMeshCache.get(info.zone.id);
  if (!rec) {
    // 手機 AR 端也維護純邏輯狀態（不建 3D 網格）
    rec = {
      zone: info.zone,
      group: null,
      walls: [],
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
    // 營區外緣 36m 內：第 1 段警告（勸離）
    rec.alertStage = 1;
    rec.enteredAt = 0;
    state.militaryAlertStage = 1;
    return;
  }

  if (!rec.enteredAt) rec.enteredAt = now;
  const elapsedMs = now - rec.enteredAt;
  const firedRecently = (now - (state.lastFireAt || 0)) < 15000;
  // 第 2 段警戒（0~6 秒），逾 6 秒或主動開火進入第 3 段全面敵對
  const stage = (firedRecently || elapsedMs >= 6000) ? 3 : 2;
  if (stage > rec.alertStage && typeof callbacks.onAlertStageChange === "function") {
    callbacks.onAlertStageChange(stage, info.label);
  }
  rec.alertStage = stage;
  state.militaryAlertStage = stage;

  // 防空雷達運作中且玩家駕駛直升機低空闖入禁區 -> 鎖定並防空射擊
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

  // 通訊塔存活時，每 28 秒呼叫增援（通知外層生成正規軍小隊）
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

  zoneMeshCache.forEach((rec) => {
    // 1) 可爆破圍牆段（僅爆裂物/重火力可破壞）
    if (isHeavy && Array.isArray(rec.walls)) {
      rec.walls.forEach((w) => {
        if (w.destroyed) return;
        const d = distMeters(lat, lng, w.lat, w.lng);
        if (d <= radiusM + 3.5) {
          w.hp -= dmg;
          hits++;
          if (w.hp <= 0) {
            w.destroyed = true;
            if (w.mesh) w.mesh.visible = false;
            if (typeof onReward === "function") {
              onReward({ kind: "wall_breach", label: "營區圍牆爆破缺口", coins: 40, partsT3: 1, ammoAutocannon: 0, rockets: 0 });
            }
          }
        }
      });
    }

    // 2) 通訊塔（子彈半傷、重火力全傷）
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

    // 3) 防空雷達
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
}
