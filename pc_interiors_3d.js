// ==========================================================
// GLOBAL AR HUNT V12 - PC 3D 建築物室內動態生成、手電筒照明與窗戶/屋頂探頭系統 (pc_interiors_3d.js)
// 1. 依全球 OSM 建築屬性（buildingType/amenity/shop/office/military/railway）自動分型 8 大建築原型
// 2. 採確定性雜湊 PRNG（building.id + floor）組合 8 原型 x 12 隔間格局 x 8 裝潢色盤 x 8 家具配置 = 6,144 種組合
// 3. 嚴格 LRU 快取上限 2 棟建築；離開逾 85m 或遭淘汰時強制 geometry.dispose() / material.dispose() 守住 4GB VRAM
// 4. 支援 T 鍵手電筒（THREE.SpotLight）、F 鍵進出建築與樓梯上下樓（含頂樓屋頂），以及靠窗／天台探頭（stance: "peek"）
// ==========================================================
import { THREE, getScene3D, isScene3DReady, geoToWorldPos } from "./scene3d.js?v=12.0";
import { getCachedBuildings } from "./buildings.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

const MAX_CACHED_INTERIORS = 2;
const INTERIOR_EVICT_DIST_M = 85;
const FLOOR_HEIGHT_M = 3.2;

const ARCHETYPES = [
  "residential",
  "commercial",
  "office",
  "hospital",
  "school",
  "industrial",
  "station",
  "military",
];

// 8 套裝潢色盤（地板、牆面、天花板、門框/裝飾、家具主色）
const INTERIOR_PALETTES = [
  { floor: 0x8b6f4e, wall: 0xd8d4ca, ceil: 0xe6e4de, trim: 0x4b5563, prop: 0x5c4033 },
  { floor: 0x64748b, wall: 0xcbd5e1, ceil: 0xe2e8f0, trim: 0x334155, prop: 0x475569 },
  { floor: 0x9ca3af, wall: 0xe5e7eb, ceil: 0xf3f4f6, trim: 0x1f2937, prop: 0x374151 },
  { floor: 0x7c6a58, wall: 0xd6cfc2, ceil: 0xeae5dc, trim: 0x44403c, prop: 0x6b4f3a },
  { floor: 0x52525b, wall: 0xa1a1aa, ceil: 0xd4d4d8, trim: 0x27272a, prop: 0x3f3f46 },
  { floor: 0x4d5d53, wall: 0xb5c2b7, ceil: 0xd9e2da, trim: 0x2f3e34, prop: 0x3d4c41 },
  { floor: 0x6b7280, wall: 0xdbeafe, ceil: 0xeff6ff, trim: 0x1e3a5f, prop: 0x334e68 },
  { floor: 0x78716c, wall: 0xc7c2ba, ceil: 0xe7e5e4, trim: 0x57534e, prop: 0x44403c },
];

// 12 種室內隔間格局（相對局部座標 -0.5..+0.5 之間的內牆線段 [x1,z1,x2,z2]）
const ROOM_LAYOUTS = [
  [[0, -0.45, 0, 0.12], [-0.45, 0.12, -0.1, 0.12]],
  [[-0.12, -0.45, -0.12, 0.45], [-0.12, 0, 0.45, 0]],
  [[0.15, -0.45, 0.15, 0.45], [-0.45, -0.05, -0.05, -0.05]],
  [[-0.45, 0.05, 0.08, 0.05], [0.08, -0.45, 0.08, -0.08]],
  [[-0.2, -0.45, -0.2, 0.05], [0.2, -0.05, 0.2, 0.45]],
  [[-0.45, -0.15, 0.12, -0.15], [0.12, 0.15, 0.45, 0.15]],
  [[0, -0.45, 0, -0.08], [0, 0.14, 0, 0.45]],
  [[-0.45, 0, -0.14, 0], [0.14, 0, 0.45, 0]],
  [[-0.18, -0.45, -0.18, 0.18], [-0.18, 0.18, 0.22, 0.18]],
  [[0.18, -0.18, 0.18, 0.45], [-0.22, -0.18, 0.18, -0.18]],
  [[-0.25, -0.45, -0.25, 0.45], [0.25, -0.45, 0.25, 0.08]],
  [[-0.45, 0.2, 0.15, 0.2], [-0.15, -0.2, 0.45, -0.2]],
];

// 8 種家具／掩體配置（[nx, nz, w, h, d]）
const FURNITURE_SETS = [
  [[-0.28, -0.25, 1.8, 0.85, 0.9], [0.26, -0.22, 1.4, 1.6, 0.6], [0.24, 0.26, 1.5, 0.8, 0.9]],
  [[-0.3, 0.2, 2.1, 0.78, 0.85], [0.28, -0.28, 1.2, 1.8, 0.7], [-0.04, -0.28, 1.4, 0.82, 0.8]],
  [[-0.26, -0.26, 1.2, 1.9, 0.65], [0.28, 0.22, 2.0, 0.9, 0.75], [-0.26, 0.25, 1.1, 0.75, 1.1]],
  [[0.0, 0.0, 1.9, 0.85, 1.1], [-0.32, -0.24, 1.1, 1.7, 0.6], [0.32, -0.24, 1.1, 1.7, 0.6]],
  [[-0.28, -0.1, 0.9, 1.2, 2.2], [0.28, -0.1, 0.9, 1.2, 2.2], [0.0, 0.3, 1.6, 0.85, 0.75]],
  [[-0.25, -0.28, 2.2, 0.85, 0.8], [-0.25, 0.24, 1.8, 0.85, 0.8], [0.3, 0.0, 0.8, 1.85, 1.6]],
  [[-0.3, -0.28, 1.4, 0.95, 1.4], [0.28, 0.26, 1.4, 0.95, 1.4], [0.24, -0.24, 1.3, 1.5, 0.65]],
  [[-0.22, 0.22, 1.8, 1.1, 0.8], [0.25, -0.22, 1.8, 1.1, 0.8], [-0.28, -0.26, 1.0, 1.85, 0.7]],
];

const interiorCache = new Map(); // key -> { buildingId, floor, group, centerLat, centerLng, halfW, halfD, baseY, doorWorld, stairLocal, windowsLocal, wallsLocal, lastUsedAt, archetype, comboCode }
let flashlightLight = null;
let flashlightTarget = null;
let interiorRootGroup = null;

function hashStr(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function disposeGroupResources(group) {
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

function ensureInteriorRoot() {
  const ctx = getScene3D();
  if (!ctx || !ctx.scene) return null;
  if (!interiorRootGroup) {
    interiorRootGroup = new THREE.Group();
    interiorRootGroup.name = "pc_interiors_root";
    ctx.scene.add(interiorRootGroup);
  }
  return interiorRootGroup;
}

function evictInteriorKey(key) {
  const rec = interiorCache.get(key);
  if (!rec) return;
  if (rec.group && rec.group.parent) rec.group.parent.remove(rec.group);
  disposeGroupResources(rec.group);
  interiorCache.delete(key);
}

function enforceInteriorCacheBudget(keepKey = "") {
  if (interiorCache.size <= MAX_CACHED_INTERIORS) return;
  const entries = Array.from(interiorCache.entries())
    .filter(([k]) => k !== keepKey)
    .sort((a, b) => (a[1].lastUsedAt || 0) - (b[1].lastUsedAt || 0));
  while (interiorCache.size > MAX_CACHED_INTERIORS && entries.length > 0) {
    const [oldestKey] = entries.shift();
    evictInteriorKey(oldestKey);
  }
}

export function classifyBuildingArchetype(b) {
  if (!b) return "residential";
  const bt = String(b.buildingType || "").toLowerCase();
  const am = String(b.amenity || "").toLowerCase();
  const mil = String(b.military || "").toLowerCase();
  const rw = String(b.railway || "").toLowerCase();
  const aero = String(b.aeroway || "").toLowerCase();
  const shop = String(b.shop || "").toLowerCase();
  const office = String(b.office || "").toLowerCase();

  if (mil || bt === "barracks" || bt === "bunker" || bt === "military") return "military";
  if (rw === "station" || aero === "terminal" || bt === "train_station" || bt === "transportation") return "station";
  if (am === "hospital" || am === "clinic" || bt === "hospital") return "hospital";
  if (am === "school" || am === "university" || am === "college" || bt === "school" || bt === "university") return "school";
  if (bt === "industrial" || bt === "warehouse" || bt === "factory" || bt === "hangar") return "industrial";
  if (office || bt === "office" || am === "townhall" || am === "courthouse" || bt === "civic" || bt === "public") return "office";
  if (shop || bt === "commercial" || bt === "retail" || bt === "supermarket" || am === "marketplace") return "commercial";
  return "residential";
}

function getBuildingSpanMeters(b) {
  if (!b) return { halfW: 6, halfD: 6, levels: 2 };
  const cosLat = Math.max(0.25, Math.cos((b.centerLat * Math.PI) / 180));
  const rawW = Math.abs((b.maxLng - b.minLng) * 111320 * cosLat);
  const rawD = Math.abs((b.maxLat - b.minLat) * 111320);
  const halfW = clamp((Number.isFinite(rawW) && rawW > 4 ? rawW : (b.radiusM || 8) * 1.6) * 0.44, 4.2, 18.0);
  const halfD = clamp((Number.isFinite(rawD) && rawD > 4 ? rawD : (b.radiusM || 8) * 1.6) * 0.44, 4.2, 18.0);
  const levels = clamp(Math.round(b.levels || (b.heightM ? b.heightM / FLOOR_HEIGHT_M : 2) || 2), 1, 18);
  return { halfW, halfD, levels };
}

function computeBuildingDoorLatLng(b) {
  const { halfD } = getBuildingSpanMeters(b);
  const doorLat = b.centerLat - (halfD + 0.6) / 111320;
  return { lat: doorLat, lng: b.centerLng };
}

export function findNearestBuildingDoor(lat, lng, maxDistM = 7.5) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const buildings = getCachedBuildings();
  if (!Array.isArray(buildings) || buildings.length === 0) return null;
  let best = null;
  let bestDist = maxDistM;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b || b.isOpenCanopy || b.isElevatedPart) continue;
    const centerDist = distMeters(lat, lng, b.centerLat, b.centerLng);
    if (centerDist > (b.radiusM || 14) + maxDistM + 6) continue;
    const door = computeBuildingDoorLatLng(b);
    const dDoor = distMeters(lat, lng, door.lat, door.lng);
    const edgeDist = Math.max(0, centerDist - (b.radiusM || 8));
    const effectiveDist = Math.min(dDoor, edgeDist + 1.2);
    if (effectiveDist < bestDist) {
      bestDist = effectiveDist;
      best = { building: b, doorLat: door.lat, doorLng: door.lng, distM: effectiveDist };
    }
  }
  return best;
}

function buildInteriorMesh(building, floor, playerLat, playerLng, baseGroundAltM) {
  const { halfW, halfD, levels } = getBuildingSpanMeters(building);
  const archetype = classifyBuildingArchetype(building);
  const seed = hashStr(`${building.id || "b"}_F${floor}_${archetype}`);
  const archIdx = ARCHETYPES.indexOf(archetype) >= 0 ? ARCHETYPES.indexOf(archetype) : (seed % ARCHETYPES.length);
  const layoutIdx = (seed >>> 3) % ROOM_LAYOUTS.length;
  const paletteIdx = (seed >>> 7) % INTERIOR_PALETTES.length;
  const furnIdx = (seed >>> 11) % FURNITURE_SETS.length;
  const pal = INTERIOR_PALETTES[paletteIdx];
  const isRooftop = floor > levels;

  const group = new THREE.Group();
  const baseY = baseGroundAltM + (floor - 1) * FLOOR_HEIGHT_M;
  const pos = geoToWorldPos(building.centerLat, building.centerLng, playerLat, playerLng, baseY);
  group.position.set(pos.x, pos.y, pos.z);

  const floorMat = new THREE.MeshLambertMaterial({ color: isRooftop ? 0x52525b : pal.floor });
  const wallMat = new THREE.MeshLambertMaterial({ color: pal.wall });
  const trimMat = new THREE.MeshLambertMaterial({ color: pal.trim });
  const propMat = new THREE.MeshLambertMaterial({ color: pal.prop });
  const ceilMat = new THREE.MeshLambertMaterial({ color: pal.ceil });
  const stairMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8 });

  // 地板
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.18, halfD * 2), floorMat);
  floorMesh.position.set(0, -0.09, 0);
  group.add(floorMesh);

  const wallsLocal = [];
  const windowsLocal = [];

  if (isRooftop) {
    // 屋頂女兒牆（高度 1.15m，可供探頭狙擊）
    const parapetH = 1.15;
    const t = 0.28;
    const edges = [
      [0, -halfD, halfW * 2, parapetH, t],
      [0, halfD, halfW * 2, parapetH, t],
      [-halfW, 0, t, parapetH, halfD * 2],
      [halfW, 0, t, parapetH, halfD * 2],
    ];
    edges.forEach(([ex, ez, ew, eh, ed]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(ew, eh, ed), wallMat);
      m.position.set(ex, eh * 0.5, ez);
      group.add(m);
    });
    // 四邊天台探頭點
    windowsLocal.push(
      { x: 0, z: -halfD + 0.65, kind: "rooftop" },
      { x: 0, z: halfD - 0.65, kind: "rooftop" },
      { x: -halfW + 0.65, z: 0, kind: "rooftop" },
      { x: halfW - 0.65, z: 0, kind: "rooftop" }
    );
  } else {
    // 天花板
    const ceilMesh = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.14, halfD * 2), ceilMat);
    ceilMesh.position.set(0, FLOOR_HEIGHT_M - 0.07, 0);
    group.add(ceilMesh);

    // 外牆（南側留 1.8m 出入口門框，其餘三面留 1.05m 高腰窗框供探頭射擊）
    const wallT = 0.24;
    const sillH = 1.05;
    const headerH = 0.72;
    const doorW = Math.min(2.2, halfW * 0.45);
    const sideW = Math.max(0.5, halfW - doorW * 0.5);

    // 南側外牆左/右段 + 門楣
    const sLeft = new THREE.Mesh(new THREE.BoxGeometry(sideW, FLOOR_HEIGHT_M, wallT), wallMat);
    sLeft.position.set(-halfW + sideW * 0.5, FLOOR_HEIGHT_M * 0.5, halfD);
    group.add(sLeft);
    const sRight = new THREE.Mesh(new THREE.BoxGeometry(sideW, FLOOR_HEIGHT_M, wallT), wallMat);
    sRight.position.set(halfW - sideW * 0.5, FLOOR_HEIGHT_M * 0.5, halfD);
    group.add(sRight);
    const sTop = new THREE.Mesh(new THREE.BoxGeometry(doorW, 0.85, wallT), trimMat);
    sTop.position.set(0, FLOOR_HEIGHT_M - 0.425, halfD);
    group.add(sTop);

    // 北／西／東三面外牆（含低矮窗台與頂部楣樑，留出視野窗戶）
    const windowWalls = [
      { cx: 0, cz: -halfD, len: halfW * 2, alongX: true, peekX: 0, peekZ: -halfD + 0.75 },
      { cx: -halfW, cz: 0, len: halfD * 2, alongX: false, peekX: -halfW + 0.75, peekZ: 0 },
      { cx: halfW, cz: 0, len: halfD * 2, alongX: false, peekX: halfW - 0.75, peekZ: 0 },
    ];
    windowWalls.forEach((ww) => {
      const sill = new THREE.Mesh(
        new THREE.BoxGeometry(ww.alongX ? ww.len : wallT, sillH, ww.alongX ? wallT : ww.len),
        wallMat
      );
      sill.position.set(ww.cx, sillH * 0.5, ww.cz);
      group.add(sill);

      const head = new THREE.Mesh(
        new THREE.BoxGeometry(ww.alongX ? ww.len : wallT, headerH, ww.alongX ? wallT : ww.len),
        wallMat
      );
      head.position.set(ww.cx, FLOOR_HEIGHT_M - headerH * 0.5, ww.cz);
      group.add(head);

      // 左右窗柱
      const pSpan = ww.len * 0.24;
      [-1, 1].forEach((side) => {
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(ww.alongX ? pSpan : wallT, FLOOR_HEIGHT_M, ww.alongX ? wallT : pSpan),
          trimMat
        );
        pillar.position.set(
          ww.alongX ? side * (ww.len * 0.5 - pSpan * 0.5) : ww.cx,
          FLOOR_HEIGHT_M * 0.5,
          ww.alongX ? ww.cz : side * (ww.len * 0.5 - pSpan * 0.5)
        );
        group.add(pillar);
      });
      windowsLocal.push({ x: ww.peekX, z: ww.peekZ, kind: "window" });
    });

    // 室內隔間牆（依 ROOM_LAYOUTS 12 種格局）
    const layout = ROOM_LAYOUTS[layoutIdx];
    layout.forEach(([nx1, nz1, nx2, nz2]) => {
      const x1 = nx1 * halfW * 1.85;
      const z1 = nz1 * halfD * 1.85;
      const x2 = nx2 * halfW * 1.85;
      const z2 = nz2 * halfD * 1.85;
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 0.8) return;
      const mx = (x1 + x2) * 0.5;
      const mz = (z1 + z2) * 0.5;
      const rotY = Math.atan2(x2 - x1, z2 - z1);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.18, FLOOR_HEIGHT_M - 0.14, len), wallMat);
      wall.position.set(mx, (FLOOR_HEIGHT_M - 0.14) * 0.5, mz);
      wall.rotation.y = rotY;
      group.add(wall);
      wallsLocal.push({ x1, z1, x2, z2 });
    });

    // 室內家具與戰術掩體（依 FURNITURE_SETS 8 種配置）
    const furn = FURNITURE_SETS[furnIdx];
    furn.forEach(([nx, nz, fw, fh, fd]) => {
      const fx = nx * halfW * 1.5;
      const fz = nz * halfD * 1.5;
      const scaleW = clamp(fw, 0.7, halfW * 0.55);
      const scaleD = clamp(fd, 0.6, halfD * 0.55);
      const m = new THREE.Mesh(new THREE.BoxGeometry(scaleW, fh, scaleD), propMat);
      m.position.set(fx, fh * 0.5, fz);
      group.add(m);
    });
  }

  // 樓梯井標示區塊（東北角，供 F 鍵上/下樓或上頂樓）
  const stairX = halfW - 1.35;
  const stairZ = -halfD + 1.35;
  for (let s = 0; s < 5; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.34), stairMat);
    step.position.set(stairX, 0.11 + s * 0.26, stairZ + (s - 2) * 0.34);
    group.add(step);
  }

  return {
    buildingId: building.id,
    buildingName: building.name || archetype,
    archetype,
    comboCode: `${archIdx}-${layoutIdx}-${paletteIdx}-${furnIdx}`,
    floor,
    levels,
    isRooftop,
    group,
    centerLat: building.centerLat,
    centerLng: building.centerLng,
    halfW,
    halfD,
    baseY,
    doorLocal: { x: 0, z: halfD - 0.55 },
    stairLocal: { x: stairX, z: stairZ },
    windowsLocal,
    wallsLocal,
    lastUsedAt: Date.now(),
  };
}

function getOrCreateInteriorRecord(building, floor, playerLat, playerLng, baseGroundAltM) {
  const key = `${building.id}_F${floor}`;
  const existing = interiorCache.get(key);
  if (existing) {
    existing.lastUsedAt = Date.now();
    return existing;
  }
  const root = ensureInteriorRoot();
  if (!root) return null;
  const rec = buildInteriorMesh(building, floor, playerLat, playerLng, baseGroundAltM);
  root.add(rec.group);
  interiorCache.set(key, rec);
  enforceInteriorCacheBudget(key);
  return rec;
}

export function enterPcBuildingInterior(state, building, floor = 1) {
  if (!state || !building) return false;
  const { halfW, halfD, levels } = getBuildingSpanMeters(building);
  const clampedFloor = clamp(Math.round(floor || 1), 1, levels + 1);
  const groundAlt = Number.isFinite(state.groundElev) ? 0 : 0;
  state.pcInsideBuilding = {
    id: building.id,
    name: building.name || "",
    archetype: classifyBuildingArchetype(building),
    centerLat: building.centerLat,
    centerLng: building.centerLng,
    halfW,
    halfD,
    levels,
    floor: clampedFloor,
    isRooftop: clampedFloor > levels,
    buildingRef: building,
    baseAltM: groundAlt,
  };
  state.floor = clampedFloor;
  state.altitudeM = (clampedFloor - 1) * FLOOR_HEIGHT_M;
  state.outdoorState = clampedFloor > levels ? "outdoor" : "indoor";
  // 移動玩家至室內玄關（南門內側 1.4m）
  state.lat = building.centerLat - Math.max(0.5, halfD - 1.5) / 111320;
  state.lng = building.centerLng;
  return true;
}

export function exitPcBuildingInterior(state) {
  if (!state || !state.pcInsideBuilding) return false;
  const ib = state.pcInsideBuilding;
  const door = computeBuildingDoorLatLng(ib.buildingRef || ib);
  state.lat = door.lat - 1.4 / 111320;
  state.lng = door.lng;
  state.floor = 1;
  state.altitudeM = 0;
  state.stance = state.isCrouching ? "crouch" : "normal";
  state.pcPeekAnchor = null;
  state.pcInsideBuilding = null;
  state.outdoorState = "outdoor";
  return true;
}

export function stepInteriorFloor(state, delta) {
  if (!state || !state.pcInsideBuilding) return null;
  const ib = state.pcInsideBuilding;
  const maxFloor = (ib.levels || 1) + 1; // 頂樓屋頂 = levels + 1
  const nextFloor = clamp((ib.floor || 1) + (delta >= 0 ? 1 : -1), 1, maxFloor);
  if (nextFloor === ib.floor) return null;
  ib.floor = nextFloor;
  ib.isRooftop = nextFloor > (ib.levels || 1);
  state.floor = nextFloor;
  state.altitudeM = (nextFloor - 1) * FLOOR_HEIGHT_M;
  state.outdoorState = ib.isRooftop ? "outdoor" : "indoor";
  return { floor: nextFloor, isRooftop: ib.isRooftop, maxFloor };
}

export function getInteriorInteractHint(state) {
  if (!state || state.platform !== "pc" || state.pcVehicleKind) return null;
  if (!state.pcInsideBuilding) {
    const near = findNearestBuildingDoor(state.lat, state.lng, 6.8);
    if (!near) return null;
    return {
      action: "enter_building",
      label: `[F] 進入建築（${near.building.name || classifyBuildingArchetype(near.building)}）`,
      building: near.building,
    };
  }
  const ib = state.pcInsideBuilding;
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const lx = (state.lng - ib.centerLng) * 111320 * cosLat;
  const lz = -(state.lat - ib.centerLat) * 111320;
  const dDoor = Math.hypot(lx - 0, lz - (ib.halfD - 0.55));
  if (ib.floor === 1 && dDoor < 2.8) {
    return { action: "exit_building", label: "[F] 離開建築到街道" };
  }
  const stairX = ib.halfW - 1.35;
  const stairZ = -ib.halfD + 1.35;
  const dStair = Math.hypot(lx - stairX, lz - stairZ);
  if (dStair < 3.0) {
    const canUp = ib.floor <= ib.levels;
    const canDown = ib.floor > 1;
    const upText = ib.floor === ib.levels ? "上頂樓天台" : `上 ${ib.floor + 1}F`;
    const downText = `下 ${ib.floor - 1}F`;
    if (canUp && canDown) {
      return { action: "stairs_both", label: `[F] 樓梯（${upText} / Shift+F ${downText}）` };
    }
    if (canUp) return { action: "stairs_up", label: `[F] 樓梯：${upText}` };
    if (canDown) return { action: "stairs_down", label: `[F] 樓梯：${downText}` };
  }
  return null;
}

export function resolvePcInteriorMovement(state, curLat, curLng, nextLat, nextLng) {
  const ib = state?.pcInsideBuilding;
  if (!ib) return { lat: nextLat, lng: nextLng, blocked: false };
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const lx = (nextLng - ib.centerLng) * 111320 * cosLat;
  const lz = -(nextLat - ib.centerLat) * 111320;

  // 若於 1F 穿越正面門框，自動走出建築
  if (ib.floor === 1 && lz > ib.halfD + 0.35 && Math.abs(lx) <= 1.25) {
    exitPcBuildingInterior(state);
    return { lat: state.lat, lng: state.lng, blocked: false, exited: true };
  }

  // 若於天台越過女兒牆則允許跌落觸發 PC 2.7 掉落傷害
  if (ib.isRooftop && (Math.abs(lx) > ib.halfW + 0.65 || Math.abs(lz) > ib.halfD + 0.65)) {
    state.pcInsideBuilding = null;
    state.outdoorState = "outdoor";
    return { lat: nextLat, lng: nextLng, blocked: false, leftRoof: true };
  }

  const maxX = Math.max(1.2, ib.halfW - 0.55);
  const maxZ = Math.max(1.2, ib.halfD - 0.55);
  const clampedX = clamp(lx, -maxX, maxX);
  const clampedZ = clamp(lz, -maxZ, maxZ);
  const blocked = clampedX !== lx || clampedZ !== lz;
  return {
    lat: ib.centerLat - clampedZ / 111320,
    lng: ib.centerLng + clampedX / (111320 * cosLat),
    blocked,
  };
}

export function findNearestWindowOrRoofPeek(state) {
  const ib = state?.pcInsideBuilding;
  if (!ib) {
    if (state) {
      state.pcPeekAnchor = null;
      state.stance = state.isCrouching ? "crouch" : "normal";
    }
    return null;
  }
  const key = `${ib.id}_F${ib.floor}`;
  const rec = interiorCache.get(key);
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const lx = (state.lng - ib.centerLng) * 111320 * cosLat;
  const lz = -(state.lat - ib.centerLat) * 111320;
  const anchors = rec?.windowsLocal || [
    { x: 0, z: -ib.halfD + 0.75, kind: ib.isRooftop ? "rooftop" : "window" },
    { x: -ib.halfW + 0.75, z: 0, kind: ib.isRooftop ? "rooftop" : "window" },
    { x: ib.halfW - 0.75, z: 0, kind: ib.isRooftop ? "rooftop" : "window" },
  ];
  let best = null;
  let bestD = 2.0;
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const d = Math.hypot(lx - a.x, lz - a.z);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  state.pcPeekAnchor = best;
  const aimingOrLeaning = Boolean(state.scopeIdx > 0 || state.ironSightActive || state.pcLeanDir !== 0 || state.firing);
  if (best && aimingOrLeaning) {
    state.stance = "peek";
  } else {
    state.stance = state.isCrouching ? "crouch" : "normal";
  }
  return best;
}

export function togglePcFlashlight(state) {
  if (!state) return false;
  state.pcFlashlightOn = !state.pcFlashlightOn;
  return state.pcFlashlightOn;
}

function updateFlashlight3D(state) {
  const ctx = getScene3D();
  if (!ctx || !ctx.scene || !ctx.camera) return;
  const wantOn = Boolean(state.platform === "pc" && state.pcFlashlightOn && !state.pcVehicleKind);
  if (!wantOn) {
    if (flashlightLight) flashlightLight.visible = false;
    return;
  }
  if (!flashlightLight) {
    flashlightLight = new THREE.SpotLight(0xfff6dc, 2.4, 34, Math.PI / 5.2, 0.45, 1.4);
    flashlightTarget = new THREE.Object3D();
    ctx.scene.add(flashlightLight);
    ctx.scene.add(flashlightTarget);
    flashlightLight.target = flashlightTarget;
  }
  flashlightLight.visible = true;
  flashlightLight.position.copy(ctx.camera.position);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
  flashlightTarget.position.copy(ctx.camera.position).addScaledVector(fwd, 12);
}

export function syncPcInteriors3D(state) {
  if (!state || state.platform !== "pc" || !isScene3DReady()) return;
  updateFlashlight3D(state);

  // 清除離開玩家 > 85m 的室內快取，嚴格釋放顯存
  interiorCache.forEach((rec, key) => {
    const isCurrent = state.pcInsideBuilding && key === `${state.pcInsideBuilding.id}_F${state.pcInsideBuilding.floor}`;
    const d = distMeters(state.lat || 0, state.lng || 0, rec.centerLat, rec.centerLng);
    if (!isCurrent && d > INTERIOR_EVICT_DIST_M) {
      evictInteriorKey(key);
    }
  });

  if (!state.pcInsideBuilding) {
    interiorCache.forEach((rec) => {
      if (rec.group) rec.group.visible = false;
    });
    return;
  }

  const ib = state.pcInsideBuilding;
  const rec = getOrCreateInteriorRecord(ib.buildingRef || ib, ib.floor, state.lat, state.lng, ib.baseAltM || 0);
  if (!rec) return;

  interiorCache.forEach((entry, key) => {
    const active = key === `${ib.id}_F${ib.floor}`;
    if (entry.group) {
      entry.group.visible = active;
      if (active) {
        const pos = geoToWorldPos(entry.centerLat, entry.centerLng, state.lat, state.lng, entry.baseY);
        entry.group.position.set(pos.x, pos.y, pos.z);
      }
    }
  });

  findNearestWindowOrRoofPeek(state);
}

export function clearPcInteriors3D() {
  Array.from(interiorCache.keys()).forEach((k) => evictInteriorKey(k));
  if (flashlightLight && flashlightLight.parent) flashlightLight.parent.remove(flashlightLight);
  if (flashlightTarget && flashlightTarget.parent) flashlightTarget.parent.remove(flashlightTarget);
  flashlightLight = null;
  flashlightTarget = null;
}

export const INTERIOR_COMBO_COUNT = ARCHETYPES.length * ROOM_LAYOUTS.length * INTERIOR_PALETTES.length * FURNITURE_SETS.length;
