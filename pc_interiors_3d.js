// ==========================================================
// GLOBAL AR HUNT V12 - PC 3D 建築物室內動態生成、手電筒照明與窗戶/屋頂探頭系統 (pc_interiors_3d.js)
// 1. 依全球 OSM 建築屬性（buildingType/amenity/shop/office/military/railway）自動分型 8 大建築原型
// 2. 採確定性雜湊 PRNG（building.id + floor）組合 8 原型 x 12 隔間格局 x 8 裝潢色盤 x 8 家具配置 = 6,144 種組合
// 3. 嚴格 LRU 快取上限 2 棟建築；離開逾 85m 或遭淘汰時強制 geometry.dispose() / material.dispose() 守住 4GB VRAM
// 4. 支援 T 鍵手電筒（THREE.SpotLight）、F 鍵進出建築與樓梯上下樓（含頂樓屋頂），以及靠窗／天台探頭（stance: "peek"）
// ==========================================================
import { THREE, getScene3D, isScene3DReady, geoToWorldPos, resetScene3DVisualState } from "./scene3d.js?v=12.0";
import {
  getCachedBuildings, resolveBuildingFloorBounds, stepFloorSkippingZero,
  formatBuildingFloorText, setArBuildingFloorOverride, getArBuildingFloorOverride,
  isPointInsideAnyBuilding, snapToNearestRoadOutsideBuildings,
} from "./buildings.js?v=12.0";
import { isPointInsidePcBuilding3D, pushOutOfPcBuildings3D } from "./pc_world_3d.js?v=12.0";
import { distMeters, clamp } from "./utils.js?v=12.0";

const MAX_CACHED_INTERIORS = 2;
const INTERIOR_EVICT_DIST_M = 85;
const FLOOR_HEIGHT_M = 3.2;
const BUILDING_STATE_TTL_MS = 10 * 60 * 1000;
const BUILDING_SYNC_PROXIMITY_M = 100;
const BUILDING_SYNC_FLUSH_MS = 4000;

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
  const host = ctx?.worldRoot || ctx?.worldScene;
  if (!host) return null;
  if (!interiorRootGroup) {
    interiorRootGroup = new THREE.Group();
    interiorRootGroup.name = "pc_interiors_root";
    host.add(interiorRootGroup);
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
  if (!b) return { halfW: 5.5, halfD: 5.5, levels: 2, minFloor: 1, maxFloor: 2, boundsSource: "fallback" };
  const cosLat = Math.max(0.25, Math.cos((b.centerLat * Math.PI) / 180));
  const rawW = Math.abs((b.maxLng - b.minLng) * 111320 * cosLat);
  const rawD = Math.abs((b.maxLat - b.minLat) * 111320);
  const maxByRadius = Number.isFinite(b.radiusM) && b.radiusM > 3 ? (b.radiusM * 0.84) : 16.5;
  const halfW = clamp(Math.min(maxByRadius, (Number.isFinite(rawW) && rawW > 4 ? rawW : (b.radiusM || 8) * 1.5) * 0.42), 3.8, 16.5);
  const halfD = clamp(Math.min(maxByRadius, (Number.isFinite(rawD) && rawD > 4 ? rawD : (b.radiusM || 8) * 1.5) * 0.42), 3.8, 16.5);
  const bounds = resolveBuildingFloorBounds(b);
  return {
    halfW,
    halfD,
    levels: bounds.maxFloor,
    minFloor: bounds.minFloor,
    maxFloor: bounds.maxFloor,
    boundsSource: bounds.source,
  };
}

export function floorToRelElevationM(floor) {
  const f = Math.round(Number(floor) || 1);
  if (f < 0) return f * FLOOR_HEIGHT_M; // B1 = -3.2m, B2 = -6.4m
  return Math.max(0, f - 1) * FLOOR_HEIGHT_M; // 1F = 0m, 2F = +3.2m
}

function computeBuildingDoorLatLng(b) {
  const { halfD } = getBuildingSpanMeters(b);
  const southEdgeLat = Number.isFinite(b?.minLat) ? Math.min(b.minLat, b.centerLat - halfD / 111320) : (b.centerLat - halfD / 111320);
  const doorLat = southEdgeLat - 0.9 / 111320;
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
  const { halfW, halfD, levels, minFloor } = getBuildingSpanMeters(building);
  const archetype = classifyBuildingArchetype(building);
  const seed = hashStr(`${building.id || "b"}_F${floor}_${archetype}`);
  const archIdx = ARCHETYPES.indexOf(archetype) >= 0 ? ARCHETYPES.indexOf(archetype) : (seed % ARCHETYPES.length);
  const layoutIdx = (seed >>> 3) % ROOM_LAYOUTS.length;
  const paletteIdx = (seed >>> 7) % INTERIOR_PALETTES.length;
  const furnIdx = (seed >>> 11) % FURNITURE_SETS.length;
  const pal = INTERIOR_PALETTES[paletteIdx];
  const isRooftop = floor > levels;

  const group = new THREE.Group();
  const baseY = (Number(baseGroundAltM) || 0) + floorToRelElevationM(floor);
  const pos = geoToWorldPos(playerLat, playerLng, building.centerLat, building.centerLng, 0, baseY);
  group.position.set(pos.x, pos.y, pos.z);

  const solidOpts = { side: THREE.DoubleSide, transparent: false, opacity: 1, depthWrite: true, depthTest: true };
  const floorMat = new THREE.MeshLambertMaterial({ color: isRooftop ? 0x52525b : pal.floor, ...solidOpts });
  const wallMat = new THREE.MeshLambertMaterial({ color: pal.wall, ...solidOpts });
  const trimMat = new THREE.MeshLambertMaterial({ color: pal.trim, ...solidOpts });
  const propMat = new THREE.MeshLambertMaterial({ color: pal.prop, ...solidOpts });
  const ceilMat = new THREE.MeshLambertMaterial({ color: pal.ceil, ...solidOpts });
  const stairMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8, ...solidOpts });

  const wallT = 0.30;
  const EPS = 0.008;

  // 地板：頂面精準置於 y = 0.000，外擴覆蓋至外牆中線外側（絕不透光，且與牆體無共面重疊）
  const floorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(halfW * 2 + wallT + 0.04, 0.22, halfD * 2 + wallT + 0.04),
    floorMat
  );
  floorMesh.position.set(0, -0.11, 0);
  group.add(floorMesh);

  const wallsLocal = [];
  const windowsLocal = [];
  const openWindows = []; // 記錄 2F+ 開放窗洞供跳出判定
  const doorOpenings = []; // 記錄所有室內門洞中心，嚴禁家具封堵
  const furnitureBoxes = [];
  const stairX = halfW - 1.35;
  const stairZ = -halfD + 1.35;

  if (isRooftop) {
    // 屋頂女兒牆（高度 0.98m 可按 Space 翻越跳出；南北牆包覆轉角、東西牆內縮避免轉角 Z-Fighting）
    const parapetH = 0.98;
    const t = wallT;
    const innerZSpan = Math.max(0.4, halfD * 2 - t - EPS);
    const edges = [
      [0, -halfD, halfW * 2 + t, parapetH, t],
      [0,  halfD, halfW * 2 + t, parapetH, t],
      [-halfW, 0, t, parapetH, innerZSpan],
      [ halfW, 0, t, parapetH, innerZSpan],
    ];
    edges.forEach(([ex, ez, ew, eh, ed]) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(ew, eh, ed), wallMat);
      m.position.set(ex, eh * 0.5 + EPS, ez);
      group.add(m);
    });
    // 四邊天台探頭點
    windowsLocal.push(
      { x: 0, z: -halfD + 0.65, kind: "rooftop" },
      { x: 0, z:  halfD - 0.65, kind: "rooftop" },
      { x: -halfW + 0.65, z: 0, kind: "rooftop" },
      { x:  halfW - 0.65, z: 0, kind: "rooftop" }
    );
  } else {
    // 天花板：底面精準置於 y = FLOOR_HEIGHT_M（完全不與內外牆共面交錯，0 閃爍）
    const ceilMesh = new THREE.Mesh(
      new THREE.BoxGeometry(halfW * 2 + wallT + 0.04, 0.22, halfD * 2 + wallT + 0.04),
      ceilMat
    );
    ceilMesh.position.set(0, FLOOR_HEIGHT_M + 0.11, 0);
    group.add(ceilMesh);

    // 外牆轉角密合原則：
    // - 南牆與北牆橫向延伸至 halfW * 2 + wallT（完全包覆四個牆角，杜絕垂直透光／透雨細縫）
    // - 東牆與西牆縱向精準夾於南北牆內側（halfD * 2 - wallT），僅留 0.002m 咬合不露出共面，徹底消滅 Z-Fighting！
    const outerXLen = halfW * 2 + wallT;
    const innerZLen = Math.max(0.4, halfD * 2 - wallT + 0.004);
    const sillH = 1.02;
    const headerH = 0.68;
    const wallFullH = FLOOR_HEIGHT_M - EPS * 2;
    const wallMidY = FLOOR_HEIGHT_M * 0.5;
    const doorW = floor === 1 ? clamp(halfW * 0.52, 1.6, 2.3) : 0;

    if (doorW > 0) {
      const sideW = Math.max(0.45, (outerXLen - doorW) * 0.5);
      const sLeft = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallFullH, wallT), wallMat);
      sLeft.position.set(-outerXLen * 0.5 + sideW * 0.5, wallMidY, halfD);
      group.add(sLeft);

      const sRight = new THREE.Mesh(new THREE.BoxGeometry(sideW, wallFullH, wallT), wallMat);
      sRight.position.set(outerXLen * 0.5 - sideW * 0.5, wallMidY, halfD);
      group.add(sRight);

      // 門楣獨立置於門洞左右兩側之間（絕不與 sLeft / sRight 重疊共面）
      const lintelH = 0.84;
      const sTop = new THREE.Mesh(new THREE.BoxGeometry(doorW - EPS, lintelH, wallT - EPS), trimMat);
      sTop.position.set(0, FLOOR_HEIGHT_M - lintelH * 0.5 - EPS, halfD);
      group.add(sTop);
      doorOpenings.push({ x: 0, z: halfD - 0.6 });
    } else {
      const sFull = new THREE.Mesh(new THREE.BoxGeometry(outerXLen, wallFullH, wallT), wallMat);
      sFull.position.set(0, wallMidY, halfD);
      group.add(sFull);
    }

    // 北／西／東三面外牆（地下室全封閉；地上層於兩柱之間獨立生成窗台與窗楣，0 共面重疊、0 Z-Fighting）
    const windowWalls = [
      { side: "north", cx: 0, cz: -halfD, len: outerXLen, alongX: true, peekX: 0, peekZ: -halfD + 0.75 },
      { side: "west",  cx: -halfW, cz: 0, len: innerZLen, alongX: false, peekX: -halfW + 0.75, peekZ: 0 },
      { side: "east",  cx:  halfW, cz: 0, len: innerZLen, alongX: false, peekX:  halfW - 0.75, peekZ: 0 },
    ];
    windowWalls.forEach((ww) => {
      if (floor < 1) {
        const solidWall = new THREE.Mesh(
          new THREE.BoxGeometry(ww.alongX ? ww.len : wallT, wallFullH, ww.alongX ? wallT : ww.len),
          wallMat
        );
        solidWall.position.set(ww.cx, wallMidY, ww.cz);
        group.add(solidWall);
        return;
      }

      // 兩側窗柱寬度（中間至少保留 >= 1.6m 開放窗洞，2F+ 支援跳出）
      const pSpan = clamp(ww.len * 0.24, 0.55, Math.max(0.55, (ww.len - 1.65) * 0.5));
      const winSpan = Math.max(0.8, ww.len - pSpan * 2);

      // 左右實心窗柱（完整樓高，僅佔兩端 pSpan）
      [-1, 1].forEach((sideSign) => {
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(ww.alongX ? pSpan : wallT, wallFullH, ww.alongX ? wallT : pSpan),
          trimMat
        );
        pillar.position.set(
          ww.alongX ? sideSign * (ww.len * 0.5 - pSpan * 0.5) : ww.cx,
          wallMidY,
          ww.alongX ? ww.cz : sideSign * (ww.len * 0.5 - pSpan * 0.5)
        );
        group.add(pillar);
      });

      // 中段窗台與窗楣：嚴格夾於兩柱內側（winSpan - EPS，與窗柱零重疊、零閃爍）
      const innerSpan = Math.max(0.2, winSpan - EPS);
      const sill = new THREE.Mesh(
        new THREE.BoxGeometry(ww.alongX ? innerSpan : (wallT - EPS), sillH - EPS, ww.alongX ? (wallT - EPS) : innerSpan),
        wallMat
      );
      sill.position.set(ww.cx, sillH * 0.5 + EPS * 0.5, ww.cz);
      group.add(sill);

      const head = new THREE.Mesh(
        new THREE.BoxGeometry(ww.alongX ? innerSpan : (wallT - EPS), headerH - EPS, ww.alongX ? (wallT - EPS) : innerSpan),
        wallMat
      );
      head.position.set(ww.cx, FLOOR_HEIGHT_M - headerH * 0.5 - EPS * 0.5, ww.cz);
      group.add(head);

      windowsLocal.push({ x: ww.peekX, z: ww.peekZ, kind: "window" });
      openWindows.push({
        side: ww.side,
        alongX: ww.alongX,
        halfOpenSpan: winSpan * 0.5,
      });
    });

    // 室內隔間牆（厚度 0.26m，上下各內縮 EPS 杜絕地板／天花板 Z-Fighting，並強制開出 >= 1.55m 寬門洞杜絕死胡同）
    const layout = ROOM_LAYOUTS[layoutIdx];
    const partWallT = 0.26;
    const partWallH = FLOOR_HEIGHT_M - EPS * 3;
    const partWallY = FLOOR_HEIGHT_M * 0.5;
    const innerBoundX = Math.max(0.8, halfW - wallT * 0.5 - 0.04);
    const innerBoundZ = Math.max(0.8, halfD - wallT * 0.5 - 0.04);
    const MIN_DOOR_GAP_M = 1.58; // 遠大於 1.2m 最低淨寬要求與玩家直徑 0.84m

    const addPartitionSeg = (ax, az, bx, bz, segIdx) => {
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.72) return;
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      // 避讓樓梯井口與南門玄關
      if (Math.hypot(mx - stairX, mz - stairZ) < 2.15) return;
      if (floor === 1 && Math.hypot(mx, mz - (halfD - 1.2)) < 2.05) return;
      // 若單段長度過長而橫切整個房間，強制於中段切出 1.6m 寬門洞保證所有房間必可進入
      if (len >= 3.6) {
        const ux = (bx - ax) / len;
        const uz = (bz - az) / len;
        const halfGap = MIN_DOOR_GAP_M * 0.5;
        const mid = len * 0.5;
        const leftEnd = mid - halfGap;
        const rightStart = mid + halfGap;
        doorOpenings.push({ x: ax + ux * mid, z: az + uz * mid });
        if (leftEnd >= 0.65) {
          addPartitionSeg(ax, az, ax + ux * leftEnd, az + uz * leftEnd, segIdx * 2 + 1);
        }
        if (len - rightStart >= 0.65) {
          addPartitionSeg(ax + ux * rightStart, az + uz * rightStart, bx, bz, segIdx * 2 + 2);
        }
        return;
      }
      const rotY = Math.atan2(bx - ax, bz - az);
      // 依線段索引做 0.004m 高度微差，兩面隔間牆 T 字相交處絕不共面閃爍
      const hJit = (segIdx % 2 === 0 ? 0 : -0.006);
      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(partWallT, partWallH + hJit, len + 0.04),
        wallMat
      );
      wall.position.set(mx, partWallY + hJit * 0.5, mz);
      wall.rotation.y = rotY;
      group.add(wall);
      wallsLocal.push({ x1: ax, z1: az, x2: bx, z2: bz, halfT: partWallT * 0.5 });
    };

    layout.forEach(([nx1, nz1, nx2, nz2], idx) => {
      const x1 = clamp(nx1 * halfW * 1.78, -innerBoundX, innerBoundX);
      const z1 = clamp(nz1 * halfD * 1.78, -innerBoundZ, innerBoundZ);
      const x2 = clamp(nx2 * halfW * 1.78, -innerBoundX, innerBoundX);
      const z2 = clamp(nz2 * halfD * 1.78, -innerBoundZ, innerBoundZ);
      // 若端點接近外牆但未貼合，留出 >= 1.55m 通道或直接貼緊外牆避免留出卡人窄縫
      const snapOrClear = (val, limit) => {
        const gap = limit - Math.abs(val);
        if (gap < 0.35) return Math.sign(val || 1) * limit;
        if (gap < MIN_DOOR_GAP_M) return Math.sign(val || 1) * Math.max(0, limit - MIN_DOOR_GAP_M);
        return val;
      };
      const sx1 = snapOrClear(x1, innerBoundX);
      const sz1 = snapOrClear(z1, innerBoundZ);
      const sx2 = snapOrClear(x2, innerBoundX);
      const sz2 = snapOrClear(z2, innerBoundZ);
      addPartitionSeg(sx1, sz1, sx2, sz2, idx);
    });

    // 室內家具與戰術掩體（自動避開所有門洞前方 1.35m 淨空、玄關與樓梯口，且底面抬高 EPS 消除地板共面閃爍）
    const furn = FURNITURE_SETS[furnIdx];
    furn.forEach(([nx, nz, fw, fh, fd]) => {
      const fx = clamp(nx * halfW * 1.42, -(innerBoundX - 0.9), innerBoundX - 0.9);
      const fz = clamp(nz * halfD * 1.42, -(innerBoundZ - 0.9), innerBoundZ - 0.9);
      const scaleW = clamp(fw, 0.7, Math.min(2.1, halfW * 0.45));
      const scaleD = clamp(fd, 0.6, Math.min(1.9, halfD * 0.45));
      if (Math.hypot(fx - stairX, fz - stairZ) < 2.45) return;
      if (Math.hypot(fx, fz - (halfD - 1.4)) < 2.35) return;
      // 檢查不可堵住任何隔間門洞（1.35m 淨空半徑）
      let blocksDoor = false;
      for (let dIdx = 0; dIdx < doorOpenings.length; dIdx++) {
        const op = doorOpenings[dIdx];
        if (Math.hypot(fx - op.x, fz - op.z) < 1.35 + Math.max(scaleW, scaleD) * 0.35) {
          blocksDoor = true;
          break;
        }
      }
      if (blocksDoor) return;
      // 檢查不可跨壓隔間牆（避免家具穿牆或堵死轉角）
      let hitsPartition = false;
      for (let wIdx = 0; wIdx < wallsLocal.length; wIdx++) {
        const w = wallsLocal[wIdx];
        const wx = w.x2 - w.x1, wz = w.z2 - w.z1;
        const l2 = wx * wx + wz * wz;
        if (l2 < 1e-5) continue;
        const u = clamp(((fx - w.x1) * wx + (fz - w.z1) * wz) / l2, 0, 1);
        const distW = Math.hypot(fx - (w.x1 + wx * u), fz - (w.z1 + wz * u));
        if (distW < Math.max(scaleW, scaleD) * 0.55 + 0.35) {
          hitsPartition = true;
          break;
        }
      }
      if (hitsPartition) return;
      const m = new THREE.Mesh(new THREE.BoxGeometry(scaleW, fh, scaleD), propMat);
      m.position.set(fx, fh * 0.5 + EPS, fz);
      group.add(m);
      furnitureBoxes.push({ x: fx, z: fz, halfW: scaleW * 0.5, halfD: scaleD * 0.5 });
    });
  }

  // 樓梯井標示區塊（東北角，供 F 鍵上/下樓、下地下室或上頂樓）
  for (let s = 0; s < 5; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.34), stairMat);
    step.position.set(stairX, 0.11 + EPS + s * 0.26, stairZ + (s - 2) * 0.34);
    group.add(step);
  }

  // 電梯井靜態結構（3 層以上或含地下室時固定生成於西北角，門板微凸 0.012m 避免 Z-Fighting）
  if (!isRooftop && (levels >= 3 || minFloor < 1) && halfW >= 5.2 && halfD >= 5.2) {
    const elevX = -halfW + 1.35;
    const elevZ = -halfD + 1.35;
    const shaftMat = new THREE.MeshLambertMaterial({ color: 0x334155, ...solidOpts });
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x94a3b8, ...solidOpts });
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.9, FLOOR_HEIGHT_M - 0.18, 1.9), shaftMat);
    box.position.set(elevX, (FLOOR_HEIGHT_M - 0.18) * 0.5 + EPS, elevZ);
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.15, 0.08), doorMat);
    door.position.set(elevX, 1.08 + EPS, elevZ + 0.99);
    group.add(box, door);
    furnitureBoxes.push({ x: elevX, z: elevZ, halfW: 0.96, halfD: 0.96 });
  }

  return {
    buildingId: building.id,
    buildingName: building.name || archetype,
    archetype,
    comboCode: `${archIdx}-${layoutIdx}-${paletteIdx}-${furnIdx}`,
    floor,
    levels,
    minFloor,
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
    openWindows,
    wallsLocal,
    furnitureBoxes,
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

function findSafeStreetExitFromBuilding(ib, fallbackLat, fallbackLng) {
  const b = ib?.buildingRef || ib;
  const cLat = Number(ib?.centerLat ?? b?.centerLat ?? fallbackLat);
  const cLng = Number(ib?.centerLng ?? b?.centerLng ?? fallbackLng);
  const door = computeBuildingDoorLatLng(b || ib);
  const baseLat = Number.isFinite(door?.lat) ? door.lat : cLat;
  const baseLng = Number.isFinite(door?.lng) ? door.lng : cLng;
  const cosLat = Math.max(0.25, Math.cos((baseLat * Math.PI) / 180));
  const isClear = (lt, lg) => (
    Number.isFinite(lt) && Number.isFinite(lg)
    && !isPointInsidePcBuilding3D(lt, lg, 1.05)
    && !isPointInsideAnyBuilding(lt, lg)
  );

  // 1) 優先嘗試正門外 1.8m ~ 6.0m 與四方位安全街邊
  const tryDirs = [[0, -1], [0.5, -1], [-0.5, -1], [1, 0], [-1, 0], [0, 1], [1, 1], [-1, 1]];
  const tryDists = [1.8, 3.2, 5.2, 8.5, 13.0];
  for (let d = 0; d < tryDists.length; d++) {
    const dist = tryDists[d];
    for (let k = 0; k < tryDirs.length; k++) {
      const [dx, dy] = tryDirs[k];
      const n = Math.hypot(dx, dy) || 1;
      const candLat = baseLat + ((dy / n) * dist) / 111320;
      const candLng = baseLng + ((dx / n) * dist) / (111320 * cosLat);
      if (isClear(candLat, candLng)) return { lat: candLat, lng: candLng };
    }
  }
  // 2) 外推碰撞體 + 吸附最近安全戶外道路
  const pushed = pushOutOfPcBuildings3D(baseLat, baseLng, baseLat - 0.0002, baseLng);
  if (pushed?.pushed && isClear(pushed.lat, pushed.lng)) return { lat: pushed.lat, lng: pushed.lng };
  const roadSnap = snapToNearestRoadOutsideBuildings(cLat, cLng, 95);
  if (roadSnap && Number.isFinite(roadSnap.lat) && isClear(roadSnap.lat, roadSnap.lng)) {
    return { lat: roadSnap.lat, lng: roadSnap.lng };
  }
  return pushed?.pushed ? { lat: pushed.lat, lng: pushed.lng } : { lat: baseLat - 2.2 / 111320, lng: baseLng };
}

export function enterPcBuildingInterior(state, building, floor = 1) {
  if (!state || !building) return false;
  const { halfW, halfD, levels, minFloor, maxFloor } = getBuildingSpanMeters(building);
  const rawF = Math.round(floor || 1);
  const clampedFloor = rawF === 0 ? 1 : clamp(rawF, minFloor, maxFloor + 1);
  const groundAlt = 0;
  state.pcInsideBuilding = {
    id: building.id,
    name: building.name || "",
    archetype: classifyBuildingArchetype(building),
    centerLat: building.centerLat,
    centerLng: building.centerLng,
    halfW,
    halfD,
    levels: maxFloor,
    minFloor,
    maxFloor,
    floor: clampedFloor,
    isRooftop: clampedFloor > maxFloor,
    buildingRef: building,
    baseAltM: groundAlt,
  };
  state.floor = clampedFloor;
  state.altitudeM = floorToRelElevationM(clampedFloor);
  state.isFalling = false;
  state.fallVelMps = 0;
  state.fallPeakAltM = state.altitudeM;
  state.outdoorState = clampedFloor > maxFloor ? "outdoor" : "indoor";
  state.flashBlindUntil = 0;
  const flashEl = typeof document !== "undefined" ? document.getElementById("flash-overlay") : null;
  if (flashEl) flashEl.style.opacity = "0";
  // 預建目標樓層室內幾何並將玩家安放於玄關安全落點（防嵌牆／防卡家具）
  const rec = getOrCreateInteriorRecord(building, clampedFloor, building.centerLat, building.centerLng, groundAlt);
  placePlayerAtSafeFloorLanding(state, state.pcInsideBuilding, rec, true);
  onEnterOrApproachBuildingSync(building.id, state);
  return true;
}

export function exitPcBuildingInterior(state) {
  if (!state || !state.pcInsideBuilding) return false;
  const ib = state.pcInsideBuilding;
  const leavingId = ib.id;
  const safeOut = findSafeStreetExitFromBuilding(ib, state.lat, state.lng);
  state.lat = safeOut.lat;
  state.lng = safeOut.lng;
  state.floor = 1;
  state.altitudeM = 0;
  state.stance = state.isCrouching ? "crouch" : "normal";
  state.pcPeekAnchor = null;
  state.pcInsideBuilding = null;
  state.outdoorState = "outdoor";
  state.flashBlindUntil = 0;
  const flashEl = typeof document !== "undefined" ? document.getElementById("flash-overlay") : null;
  if (flashEl) flashEl.style.opacity = "0";
  resetScene3DVisualState();
  onExitBuildingSync(leavingId, state);
  return true;
}

function placePlayerAtSafeFloorLanding(state, ib, rec, preferEntry = false) {
  const halfW = Number(rec?.halfW ?? ib.halfW ?? 4.5);
  const halfD = Number(rec?.halfD ?? ib.halfD ?? 4.5);
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const walls = Array.isArray(rec?.wallsLocal) ? rec.wallsLocal : [];
  const furn = Array.isArray(rec?.furnitureBoxes) ? rec.furnitureBoxes : [];
  const wallPad = 1.05;
  const maxX = Math.max(0.4, halfW - wallPad);
  const maxZ = Math.max(0.4, halfD - wallPad);

  const isSpotFree = (x, z) => {
    if (Math.abs(x) > maxX || Math.abs(z) > maxZ) return false;
    for (let i = 0; i < furn.length; i++) {
      const f = furn[i];
      if (Math.abs(x - f.x) < f.halfW + 0.55 && Math.abs(z - f.z) < f.halfD + 0.55) return false;
    }
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const wx = w.x2 - w.x1, wz = w.z2 - w.z1;
      const l2 = wx * wx + wz * wz;
      if (l2 < 1e-5) continue;
      const u = clamp(((x - w.x1) * wx + (z - w.z1) * wz) / l2, 0, 1);
      const d = Math.hypot(x - (w.x1 + wx * u), z - (w.z1 + wz * u));
      if (d < (w.halfT || 0.14) + 0.55) return false;
    }
    return true;
  };

  const stX = Number(rec?.stairLocal?.x ?? (halfW - 1.35));
  const stZ = Number(rec?.stairLocal?.z ?? (-halfD + 1.35));
  const cands = preferEntry
    ? [
        [0, clamp(halfD - 1.65, -maxZ, maxZ)],
        [0, 0],
        [-1.0, clamp(halfD - 1.8, -maxZ, maxZ)],
        [1.0, clamp(halfD - 1.8, -maxZ, maxZ)],
      ]
    : [
        [clamp(stX - 1.65, -maxX, maxX), clamp(stZ + 1.55, -maxZ, maxZ)],
        [clamp(stX - 2.1, -maxX, maxX), clamp(stZ + 0.6, -maxZ, maxZ)],
        [clamp(stX - 0.6, -maxX, maxX), clamp(stZ + 2.2, -maxZ, maxZ)],
        [0, 0],
        [0, clamp(halfD - 1.8, -maxZ, maxZ)],
      ];

  let chosen = cands[0];
  for (let i = 0; i < cands.length; i++) {
    if (isSpotFree(cands[i][0], cands[i][1])) {
      chosen = cands[i];
      break;
    }
  }
  const [lx, lz] = chosen;
  state.lat = ib.centerLat - lz / 111320;
  state.lng = ib.centerLng + lx / (111320 * cosLat);
  // 朝向室內開闊中央方向，避免一上樓就面貼牆面
  if (Math.hypot(lx, lz) > 0.35) {
    const yawDeg = ((Math.atan2(-lx, lz) * 180) / Math.PI + 360) % 360;
    if (Number.isFinite(yawDeg)) state.heading = yawDeg;
  }
}

export function stepInteriorFloor(state, delta) {
  if (!state || !state.pcInsideBuilding) return null;
  const ib = state.pcInsideBuilding;
  const bounds = resolveBuildingFloorBounds(ib.buildingRef || ib);
  ib.minFloor = bounds.minFloor;
  ib.maxFloor = bounds.maxFloor;
  ib.levels = bounds.maxFloor;
  const roofFloor = bounds.maxFloor + 1; // 頂樓天台 = maxFloor + 1
  const nextFloor = stepFloorSkippingZero(ib.floor || 1, delta >= 0 ? 1 : -1, bounds.minFloor, roofFloor);
  if (nextFloor === ib.floor) return null;
  ib.floor = nextFloor;
  ib.isRooftop = nextFloor > bounds.maxFloor;
  state.floor = nextFloor;
  state.altitudeM = floorToRelElevationM(nextFloor);
  state.isFalling = false;
  state.fallVelMps = 0;
  state.fallPeakAltM = state.altitudeM;
  state.stance = state.isCrouching ? "crouch" : "normal";
  state.pcPeekAnchor = null;
  state.outdoorState = ib.isRooftop ? "outdoor" : "indoor";
  // 先預建目標樓層地板與完整室內幾何，再傳送玩家至樓梯口開闊安全落點
  const rec = getOrCreateInteriorRecord(ib.buildingRef || ib, nextFloor, state.lat, state.lng, ib.baseAltM || 0);
  placePlayerAtSafeFloorLanding(state, ib, rec, false);
  return { floor: nextFloor, isRooftop: ib.isRooftop, maxFloor: roofFloor, minFloor: bounds.minFloor };
}

export function getInteriorInteractHint(state) {
  if (!state || state.platform !== "pc" || state.pcVehicleKind) return null;
  if (!state.pcInsideBuilding) {
    const near = findNearestBuildingDoor(state.lat, state.lng, 6.8);
    if (!near) return null;
    const bBounds = resolveBuildingFloorBounds(near.building);
    const rangeTag = bBounds.minFloor < 1
      ? `${formatBuildingFloorText(bBounds.minFloor)}~${formatBuildingFloorText(bBounds.maxFloor)}`
      : `1F~${formatBuildingFloorText(bBounds.maxFloor)}`;
    return {
      action: "enter_building",
      label: `[F] 進入建築（${near.building.name || classifyBuildingArchetype(near.building)} · ${rangeTag}）`,
      building: near.building,
    };
  }
  const ib = state.pcInsideBuilding;
  const bounds = resolveBuildingFloorBounds(ib.buildingRef || ib);
  ib.minFloor = bounds.minFloor;
  ib.maxFloor = bounds.maxFloor;
  ib.levels = bounds.maxFloor;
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
    const roofFloor = bounds.maxFloor + 1;
    const nextUp = stepFloorSkippingZero(ib.floor, 1, bounds.minFloor, roofFloor);
    const nextDown = stepFloorSkippingZero(ib.floor, -1, bounds.minFloor, roofFloor);
    const canUp = nextUp !== ib.floor;
    const canDown = nextDown !== ib.floor;
    const upText = nextUp > bounds.maxFloor ? "上頂樓天台" : `上 ${formatBuildingFloorText(nextUp)}`;
    const downText = `下 ${formatBuildingFloorText(nextDown)}`;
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
  if (!Number.isFinite(curLat) || !Number.isFinite(curLng) || !Number.isFinite(nextLat) || !Number.isFinite(nextLng)) {
    return { lat: ib.centerLat, lng: ib.centerLng, blocked: true };
  }
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const curX = (curLng - ib.centerLng) * 111320 * cosLat;
  const curZ = -(curLat - ib.centerLat) * 111320;
  const lx = (nextLng - ib.centerLng) * 111320 * cosLat;
  const lz = -(nextLat - ib.centerLat) * 111320;

  // 若於 1F 主動走過南側正門門框，安全離開建築至戶外道路（絕不落入白牆內）
  if (ib.floor === 1 && lz > ib.halfD + 0.35 && Math.abs(lx) <= 1.25) {
    exitPcBuildingInterior(state);
    return { lat: state.lat, lng: state.lng, blocked: false, exited: true };
  }

  const isJumpingOut = Boolean(state.isJumping || Number(state.jumpOffsetM || 0) >= 0.32);
  const triggerOutdoorDrop = (outLat, outLng) => {
    const leavingId = ib.id;
    const dropAlt = Math.max(1.2, Number(state.altitudeM || 0) + Number(state.jumpOffsetM || 0));
    state.pcInsideBuilding = null;
    state.outdoorState = "outdoor";
    state.floor = 1;
    state.stance = "normal";
    state.pcPeekAnchor = null;
    state.altitudeM = dropAlt;
    state.jumpOffsetM = 0;
    state.isJumping = false;
    state.jumpVelMps = 0;
    state.isFalling = true;
    state.fallPeakAltM = dropAlt;
    state.fallVelMps = 0;
    resetScene3DVisualState();
    onExitBuildingSync(leavingId, state);
    return { lat: outLat, lng: outLng, blocked: false, leftRoof: true };
  };

  // 1) 頂樓天台：按 Space 跳躍即可翻越 0.98m 女兒牆跳出至街道（嚴禁頂樓無限高空氣牆鎖死）
  if (ib.isRooftop) {
    const overEdge = Math.abs(lx) > ib.halfW + 0.12 || Math.abs(lz) > ib.halfD + 0.12;
    const nearEdge = Math.abs(lx) > ib.halfW - 0.62 || Math.abs(lz) > ib.halfD - 0.62;
    if (overEdge) {
      return triggerOutdoorDrop(nextLat, nextLng);
    }
    if (isJumpingOut && nearEdge) {
      // 跳躍翻越女兒牆：放行水平位移並在越界瞬間無縫切換至室外自由落體
      const pushScale = 1.0;
      const outX = Math.abs(lx) > ib.halfW - 0.62 ? (lx + Math.sign(lx || (lx - curX) || 1) * 0.45 * pushScale) : lx;
      const outZ = Math.abs(lz) > ib.halfD - 0.62 ? (lz + Math.sign(lz || (lz - curZ) || 1) * 0.45 * pushScale) : lz;
      const outLat = ib.centerLat - outZ / 111320;
      const outLng = ib.centerLng + outX / (111320 * cosLat);
      if (Math.abs(outX) > ib.halfW + 0.12 || Math.abs(outZ) > ib.halfD + 0.12) {
        return triggerOutdoorDrop(outLat, outLng);
      }
      return { lat: outLat, lng: outLng, blocked: false };
    }
  }

  // 2) 2F 以上開放窗戶／陽台：靠近窗洞按 Space 跳躍可翻越窗台跳出至室外街道
  const rec = interiorCache.get(`${ib.id}_F${ib.floor}`);
  if (!ib.isRooftop && ib.floor >= 2 && isJumpingOut) {
    const wins = Array.isArray(rec?.openWindows) ? rec.openWindows : [
      { side: "north", alongX: true, halfOpenSpan: Math.max(1.0, ib.halfW * 0.5) },
      { side: "west",  alongX: false, halfOpenSpan: Math.max(1.0, ib.halfD * 0.5) },
      { side: "east",  alongX: false, halfOpenSpan: Math.max(1.0, ib.halfD * 0.5) },
    ];
    for (let wi = 0; wi < wins.length; wi++) {
      const w = wins[wi];
      const inNorth = w.side === "north" && lz < -(ib.halfD - 0.88) && Math.abs(lx) <= w.halfOpenSpan + 0.25;
      const inWest  = w.side === "west"  && lx < -(ib.halfW - 0.88) && Math.abs(lz) <= w.halfOpenSpan + 0.25;
      const inEast  = w.side === "east"  && lx >  (ib.halfW - 0.88) && Math.abs(lz) <= w.halfOpenSpan + 0.25;
      if (inNorth || inWest || inEast) {
        const pushOutX = inWest ? -(ib.halfW + 0.85) : (inEast ? (ib.halfW + 0.85) : lx);
        const pushOutZ = inNorth ? -(ib.halfD + 0.85) : lz;
        const outLat = ib.centerLat - pushOutZ / 111320;
        const outLng = ib.centerLng + pushOutX / (111320 * cosLat);
        return triggerOutdoorDrop(outLat, outLng);
      }
    }
  }

  const playerR = 0.42;
  const maxX = Math.max(1.2, ib.halfW - 0.56);
  const maxZ = Math.max(1.2, ib.halfD - 0.56);
  let px = clamp(lx, -maxX, maxX);
  let pz = clamp(lz, -maxZ, maxZ);
  let blocked = px !== lx || pz !== lz;
  if (rec && !ib.isRooftop) {
    // 1) 內隔間牆（>=0.28m 厚）實體碰撞推出，嚴禁穿牆或單幀彈飛
    const walls = Array.isArray(rec.wallsLocal) ? rec.wallsLocal : [];
    for (let i = 0; i < walls.length; i++) {
      const w = walls[i];
      const minDist = playerR + Number(w.halfT || 0.14);
      const vx = w.x2 - w.x1;
      const vz = w.z2 - w.z1;
      const lenSq = vx * vx + vz * vz;
      const t = lenSq > 1e-6 ? clamp(((px - w.x1) * vx + (pz - w.z1) * vz) / lenSq, 0, 1) : 0;
      const cx = w.x1 + vx * t;
      const cz = w.z1 + vz * t;
      const dx = px - cx;
      const dz = pz - cz;
      const d = Math.hypot(dx, dz);
      if (d < minDist) {
        if (d > 1e-4) {
          const push = Math.min(0.6, minDist - d);
          px += (dx / d) * push;
          pz += (dz / d) * push;
        } else {
          px = clamp(curX, -maxX, maxX);
          pz = clamp(curZ, -maxZ, maxZ);
        }
        blocked = true;
      }
    }

    // 2) 室內家具掩體與電梯井 AABB 實體碰撞推出，嚴禁穿透物件或彈出外牆
    const boxes = Array.isArray(rec.furnitureBoxes) ? rec.furnitureBoxes : [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const ex = b.halfW + playerR;
      const ez = b.halfD + playerR;
      const dx = px - b.x;
      const dz = pz - b.z;
      if (Math.abs(dx) < ex && Math.abs(dz) < ez) {
        const penX = Math.min(0.6, ex - Math.abs(dx));
        const penZ = Math.min(0.6, ez - Math.abs(dz));
        if (penX < penZ) {
          px += dx >= 0 ? penX : -penX;
        } else {
          pz += dz >= 0 ? penZ : -penZ;
        }
        blocked = true;
      }
    }

    // 單幀位移安全護欄（防複合推擠瞬間彈飛），並再次夾緊外牆邊界
    const corrDist = Math.hypot(px - curX, pz - curZ);
    if (!Number.isFinite(corrDist) || corrDist > 1.45) {
      px = clamp(curX, -maxX, maxX);
      pz = clamp(curZ, -maxZ, maxZ);
    } else {
      px = clamp(px, -maxX, maxX);
      pz = clamp(pz, -maxZ, maxZ);
    }
  }

  return {
    lat: ib.centerLat - pz / 111320,
    lng: ib.centerLng + px / (111320 * cosLat),
    blocked,
  };
}

// ── 室內隔間牆與外牆連續碰撞射線檢測（供火箭／砲彈／榴彈／手榴彈逐幀 CCD 與爆風穿牆遮擋判定）──
export function raycastInteriorWall3D(state, lat1, lng1, alt1, lat2, lng2, alt2) {
  const ib = state?.pcInsideBuilding;
  if (!ib || ib.isRooftop) return null;
  const key = `${ib.id}_F${ib.floor}`;
  const rec = interiorCache.get(key);
  if (!rec) return null;
  const cosLat = Math.max(0.25, Math.cos((ib.centerLat * Math.PI) / 180));
  const x1 = (lng1 - ib.centerLng) * 111320 * cosLat;
  const z1 = -(lat1 - ib.centerLat) * 111320;
  const x2 = (lng2 - ib.centerLng) * 111320 * cosLat;
  const z2 = -(lat2 - ib.centerLat) * 111320;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const segLen = Math.hypot(dx, dz);
  const floorBase = Math.max(0, (ib.floor - 1) * (ib.floorH || 3.4));
  const ceilTop = floorBase + (ib.floorH || 3.4);

  const walls = [];
  // 四面實心外牆（排除南牆正門開口 ±1.4m）
  const hw = ib.halfW || 6;
  const hd = ib.halfD || 6;
  walls.push({ x1: -hw, z1: -hd, x2: hw, z2: -hd, halfT: 0.16 });
  walls.push({ x1: -hw, z1: -hd, x2: -hw, z2: hd, halfT: 0.16 });
  walls.push({ x1: hw, z1: -hd, x2: hw, z2: hd, halfT: 0.16 });
  walls.push({ x1: -hw, z1: hd, x2: -1.4, z2: hd, halfT: 0.16 });
  walls.push({ x1: 1.4, z1: hd, x2: hw, z2: hd, halfT: 0.16 });
  if (Array.isArray(rec.wallsLocal)) {
    for (let i = 0; i < rec.wallsLocal.length; i++) walls.push(rec.wallsLocal[i]);
  }

  const steps = clamp(Math.ceil(Math.max(segLen, Math.abs(alt2 - alt1)) / 0.3), 2, 48);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const px = x1 + dx * t;
    const pz = z1 + dz * t;
    const py = alt1 + (alt2 - alt1) * t;
    const prevT = (i - 1) / steps;
    const pLat = lat1 + (lat2 - lat1) * prevT;
    const pLng = lng1 + (lng2 - lng1) * prevT;
    const pAlt = alt1 + (alt2 - alt1) * prevT;

    // 撞到樓地板或天花板
    if (py >= ceilTop - 0.12 && alt1 < ceilTop - 0.12) {
      return { lat: pLat, lng: pLng, altM: ceilTop - 0.15, distM: segLen * prevT, t: prevT, normalE: 0, normalN: 0, isRoof: true };
    }
    for (let w = 0; w < walls.length; w++) {
      const seg = walls[w];
      const wx = seg.x2 - seg.x1;
      const wz = seg.z2 - seg.z1;
      const wLen2 = wx * wx + wz * wz;
      if (wLen2 < 1e-6) continue;
      const u = clamp(((px - seg.x1) * wx + (pz - seg.z1) * wz) / wLen2, 0, 1);
      const cx = seg.x1 + wx * u;
      const cz = seg.z1 + wz * u;
      const dist = Math.hypot(px - cx, pz - cz);
      if (dist <= (seg.halfT || 0.15) + 0.12) {
        const wLen = Math.sqrt(wLen2);
        let nE = -wz / wLen;
        let nN = -wx / wLen; // 注意：world Z = -North，所以 normalN = -nZ
        // 讓法線指向射線來源方向
        if (dx * nE + (-dz) * nN > 0) { nE = -nE; nN = -nN; }
        return {
          lat: pLat,
          lng: pLng,
          altM: Math.max(floorBase + 0.25, pAlt),
          distM: segLen * prevT,
          t: prevT,
          normalE: nE,
          normalN: nN,
          isRoof: false,
        };
      }
    }
  }
  return null;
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
  const scene = ctx?.worldScene;
  const cam = ctx?.worldCamera;
  if (!scene || !cam) return;
  const wantOn = Boolean(state.platform === "pc" && state.pcFlashlightOn && !state.pcVehicleKind);
  if (!wantOn) {
    if (flashlightLight) flashlightLight.visible = false;
    return;
  }
  if (!flashlightLight) {
    flashlightLight = new THREE.SpotLight(0xfff6dc, 2.4, 34, Math.PI / 5.2, 0.45, 1.4);
    flashlightTarget = new THREE.Object3D();
    scene.add(flashlightLight);
    scene.add(flashlightTarget);
    flashlightLight.target = flashlightTarget;
  }
  flashlightLight.visible = true;
  flashlightLight.position.copy(cam.position);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
  flashlightTarget.position.copy(cam.position).addScaledVector(fwd, 12);
}

export function syncPcInteriors3D(state) {
  if (!state || state.platform !== "pc" || !isScene3DReady()) return;
  updateFlashlight3D(state);
  stepBuildingDynamicSync(state, Date.now());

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
        // 相機已於 computeWorldCameraOffsets 沿 +Y 移動 state.altitudeM，室內群組 Y 基準須直接使用 entry.baseY（不可再減 altitudeM，否則 2F 以上地板會低於鏡頭 3.2m+！）
        const elevDiff = Number(entry.baseY) || 0;
        const pos = geoToWorldPos(state.lat, state.lng, entry.centerLat, entry.centerLng, 0, elevDiff);
        entry.group.position.set(pos.x, pos.y, pos.z);
      }
    }
  });

  findNearestWindowOrRoofPeek(state);
}

export function clearPcInteriors3D() {
  detachBuildingSync(false);
  Array.from(interiorCache.keys()).forEach((k) => evictInteriorKey(k));
  if (flashlightLight && flashlightLight.parent) flashlightLight.parent.remove(flashlightLight);
  if (flashlightTarget && flashlightTarget.parent) flashlightTarget.parent.remove(flashlightTarget);
  flashlightLight = null;
  flashlightTarget = null;
}

export const INTERIOR_COMBO_COUNT = ARCHETYPES.length * ROOM_LAYOUTS.length * INTERIOR_PALETTES.length * FURNITURE_SETS.length;

// ==========================================================
// 【補充規格 6】建築室內動態狀態「方案二」條件式省讀寫同步引擎
// 1. 單人（100m 內無其他玩家）：100% 本機記憶體 + localStorage（10 分鐘 TTL），0 Firestore 讀寫
// 2. 多人（100m 內有敵我或隊友）：僅進屋或距入口 <10m 時訂閱單一 buildings/{buildingId}，離屋立即退訂
// 3. 批次寫回：有髒資料時每 4 秒合併寫回 1 次，或離屋最後寫回 1 次（無變更 0 寫入）
// ==========================================================
let syncDeps = { db: null, fb: null, getState: null, onFloorBoundsChanged: null };
const localBuildingStates = new Map(); // buildingId -> { breachedWalls, lootedBoxes, clearedFloors, minFloor, maxFloor, floorSetterUid, expiresAt, updatedAt, dirty }
let activeSubBuildingId = "";
let activeSubUnsub = null;
let lastSyncStepMs = 0;
let lastFlushMs = 0;

function sanitizeBuildingDocId(buildingId) {
  return String(buildingId || "").replace(/[^a-zA-Z0-9_:-]/g, "_").slice(0, 60);
}

function readLocalBuildingState(buildingId, now = Date.now()) {
  const id = sanitizeBuildingDocId(buildingId);
  if (!id) return null;
  const mem = localBuildingStates.get(id);
  if (mem) {
    if (mem.expiresAt && now > mem.expiresAt) {
      localBuildingStates.delete(id);
    } else {
      return mem;
    }
  }
  try {
    const raw = localStorage.getItem(`ar_bldg_dyn_v12_${id}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (parsed.expiresAt && now > parsed.expiresAt)) {
      localStorage.removeItem(`ar_bldg_dyn_v12_${id}`);
      return null;
    }
    const rec = {
      breachedWalls: Array.isArray(parsed.breachedWalls) ? parsed.breachedWalls.slice(0, 32) : [],
      lootedBoxes: Array.isArray(parsed.lootedBoxes) ? parsed.lootedBoxes.slice(0, 32) : [],
      clearedFloors: Array.isArray(parsed.clearedFloors) ? parsed.clearedFloors.slice(0, 36) : [],
      minFloor: Number(parsed.minFloor) || 1,
      maxFloor: Number(parsed.maxFloor) || 1,
      floorSetterUid: String(parsed.floorSetterUid || ""),
      expiresAt: Number(parsed.expiresAt) || (now + BUILDING_STATE_TTL_MS),
      updatedAt: Number(parsed.updatedAt) || now,
      dirty: false,
    };
    localBuildingStates.set(id, rec);
    return rec;
  } catch (_) {
    return null;
  }
}

function persistLocalBuildingState(buildingId, rec) {
  const id = sanitizeBuildingDocId(buildingId);
  if (!id || !rec) return;
  localBuildingStates.set(id, rec);
  try {
    localStorage.setItem(`ar_bldg_dyn_v12_${id}`, JSON.stringify({
      breachedWalls: rec.breachedWalls,
      lootedBoxes: rec.lootedBoxes,
      clearedFloors: rec.clearedFloors,
      minFloor: rec.minFloor,
      maxFloor: rec.maxFloor,
      floorSetterUid: rec.floorSetterUid,
      expiresAt: rec.expiresAt,
      updatedAt: rec.updatedAt,
    }));
  } catch (_) {}
}

function ensureBuildingStateRecord(buildingId, now = Date.now()) {
  const existing = readLocalBuildingState(buildingId, now);
  if (existing) return existing;
  const rec = {
    breachedWalls: [],
    lootedBoxes: [],
    clearedFloors: [],
    minFloor: 1,
    maxFloor: 1,
    floorSetterUid: "",
    expiresAt: now + BUILDING_STATE_TTL_MS,
    updatedAt: now,
    dirty: false,
  };
  persistLocalBuildingState(buildingId, rec);
  return rec;
}

export function hasNearbyPlayersWithin100m(state) {
  if (!state || !Number.isFinite(state.lat) || !Number.isFinite(state.lng)) return false;
  const enemies = state.enemies;
  if (!enemies || typeof enemies.forEach !== "function") return false;
  let found = false;
  enemies.forEach((p) => {
    if (found || !p || p.uid === state.uid) return;
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return;
    if (distMeters(state.lat, state.lng, p.lat, p.lng) <= BUILDING_SYNC_PROXIMITY_M) {
      found = true;
    }
  });
  return found;
}

export function initInteriorSync(depsObj = {}) {
  syncDeps = { ...syncDeps, ...depsObj };
}

function applyRemoteBuildingDoc(buildingId, data) {
  if (!data || typeof data !== "object") return;
  const now = Date.now();
  const id = sanitizeBuildingDocId(buildingId);
  const exp = Number(data.expiresAt || 0);
  if (exp > 0 && now > exp) return;
  const local = ensureBuildingStateRecord(id, now);
  const mergeUniq = (a, b, maxLen) => {
    const s = new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]);
    return Array.from(s).slice(0, maxLen);
  };
  local.breachedWalls = mergeUniq(local.breachedWalls, data.breachedWalls, 32);
  local.lootedBoxes = mergeUniq(local.lootedBoxes, data.lootedBoxes, 32);
  local.clearedFloors = mergeUniq(local.clearedFloors, data.clearedFloors, 36);
  const rMin = Number(data.minFloor || 1);
  const rMax = Number(data.maxFloor || 1);
  const rSetter = String(data.floorSetterUid || "");
  if (rSetter && Number.isFinite(rMax) && rMax >= 1) {
    const prevOv = getArBuildingFloorOverride(buildingId, now);
    const updatedOv = setArBuildingFloorOverride(buildingId, rMin === 0 ? 1 : rMin, rMax, rSetter, exp);
    local.minFloor = updatedOv?.minFloor ?? local.minFloor;
    local.maxFloor = updatedOv?.maxFloor ?? local.maxFloor;
    local.floorSetterUid = updatedOv?.setterUid ?? rSetter;
    if (!prevOv || prevOv.minFloor !== local.minFloor || prevOv.maxFloor !== local.maxFloor) {
      try { syncDeps.onFloorBoundsChanged?.(buildingId, local.minFloor, local.maxFloor); } catch (_) {}
    }
  }
  local.expiresAt = Math.max(local.expiresAt || 0, exp || (now + BUILDING_STATE_TTL_MS));
  local.updatedAt = Math.max(local.updatedAt || 0, Number(data.updatedAt || now));
  persistLocalBuildingState(id, local);
}

async function flushBuildingStateToCloud(buildingId, state, force = false) {
  const id = sanitizeBuildingDocId(buildingId);
  if (!id || !syncDeps.db || !syncDeps.fb || !state?.uid) return false;
  if (!force && !hasNearbyPlayersWithin100m(state)) return false;
  const rec = readLocalBuildingState(id);
  if (!rec || !rec.dirty) return false;
  const now = Date.now();
  rec.expiresAt = Math.max(Number(rec.expiresAt || 0), now + BUILDING_STATE_TTL_MS);
  rec.updatedAt = now;
  rec.dirty = false;
  persistLocalBuildingState(id, rec);
  const payload = {
    breachedWalls: rec.breachedWalls.slice(0, 32),
    lootedBoxes: rec.lootedBoxes.slice(0, 32),
    clearedFloors: rec.clearedFloors.slice(0, 36),
    minFloor: rec.minFloor === 0 ? 1 : clamp(Math.round(rec.minFloor || 1), -5, 1),
    maxFloor: clamp(Math.round(rec.maxFloor || 1), 1, 30),
    floorSetterUid: String(rec.floorSetterUid || "").slice(0, 64),
    expiresAt: rec.expiresAt,
    updatedAt: rec.updatedAt,
  };
  const expireAt = typeof syncDeps.fb?.makeExpireAt === "function"
    ? syncDeps.fb.makeExpireAt(600000)
    : (syncDeps.fb?.Timestamp?.fromMillis ? syncDeps.fb.Timestamp.fromMillis(Date.now() + 600000) : null);
  if (expireAt) payload.expireAt = expireAt;
  try {
    const ref = syncDeps.fb.doc(syncDeps.db, "buildings", id);
    await syncDeps.fb.setDoc(ref, payload, { merge: true });
    return true;
  } catch (err) {
    console.warn("[InteriorSync] flush error:", err);
    return false;
  }
}

export function detachBuildingSync(flushFirst = false) {
  const prevId = activeSubBuildingId;
  const st = syncDeps.getState?.();
  if (flushFirst && prevId && st) {
    flushBuildingStateToCloud(prevId, st, false).catch(() => {});
  }
  if (activeSubUnsub) {
    try { activeSubUnsub(); } catch (_) {}
    activeSubUnsub = null;
  }
  activeSubBuildingId = "";
}

function attachBuildingSync(buildingId, state) {
  const id = sanitizeBuildingDocId(buildingId);
  if (!id || !syncDeps.db || !syncDeps.fb || !state?.uid) return;
  if (activeSubBuildingId === id && activeSubUnsub) return;
  detachBuildingSync(true);
  activeSubBuildingId = id;
  try {
    const ref = syncDeps.fb.doc(syncDeps.db, "buildings", id);
    activeSubUnsub = syncDeps.fb.onSnapshot(ref, (snap) => {
      if (snap && snap.exists && snap.exists()) {
        applyRemoteBuildingDoc(buildingId, snap.data());
      }
    }, () => {});
  } catch (_) {
    activeSubUnsub = null;
    activeSubBuildingId = "";
  }
}

function onEnterOrApproachBuildingSync(buildingId, state) {
  if (!buildingId || !state) return;
  readLocalBuildingState(buildingId);
  if (hasNearbyPlayersWithin100m(state)) {
    attachBuildingSync(buildingId, state);
  } else {
    // 單人模式嚴格 0 Firestore 讀寫
    detachBuildingSync(false);
  }
}

function onExitBuildingSync(buildingId, state) {
  if (!buildingId) return;
  if (state && hasNearbyPlayersWithin100m(state)) {
    flushBuildingStateToCloud(buildingId, state, false).catch(() => {});
  }
  detachBuildingSync(false);
}

function stepBuildingDynamicSync(state, now = Date.now()) {
  if (!state || !state.inGame || (now - lastSyncStepMs) < 1200) return;
  lastSyncStepMs = now;
  const ib = state.pcInsideBuilding;
  let targetId = ib?.id || "";
  if (!targetId && Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    const near = findNearestBuildingDoor(state.lat, state.lng, 10.0);
    if (near?.building?.id) targetId = near.building.id;
  }
  const hasPeers = hasNearbyPlayersWithin100m(state);
  if (targetId && hasPeers) {
    if (activeSubBuildingId !== sanitizeBuildingDocId(targetId)) {
      attachBuildingSync(targetId, state);
    }
    if ((now - lastFlushMs) >= BUILDING_SYNC_FLUSH_MS) {
      lastFlushMs = now;
      flushBuildingStateToCloud(targetId, state, false).catch(() => {});
    }
  } else if (activeSubUnsub) {
    // 無近距離玩家或離開建築 > 10m 立即退訂，保持 0 背景讀寫
    detachBuildingSync(hasPeers);
  }
}

export function getBuildingDynamicState(buildingId) {
  return ensureBuildingStateRecord(buildingId, Date.now());
}

export function recordBuildingBreach(buildingId, wallId, state = null) {
  if (!buildingId || !wallId) return false;
  const now = Date.now();
  const rec = ensureBuildingStateRecord(buildingId, now);
  if (!rec.breachedWalls.includes(wallId)) {
    rec.breachedWalls.push(String(wallId).slice(0, 32));
    if (rec.breachedWalls.length > 32) rec.breachedWalls.shift();
    rec.expiresAt = now + BUILDING_STATE_TTL_MS;
    rec.updatedAt = now;
    rec.dirty = true;
    persistLocalBuildingState(buildingId, rec);
  }
  return true;
}

export function recordBuildingLootBox(buildingId, boxId, state = null) {
  if (!buildingId || !boxId) return false;
  const now = Date.now();
  const rec = ensureBuildingStateRecord(buildingId, now);
  if (!rec.lootedBoxes.includes(boxId)) {
    rec.lootedBoxes.push(String(boxId).slice(0, 32));
    if (rec.lootedBoxes.length > 32) rec.lootedBoxes.shift();
    rec.expiresAt = now + BUILDING_STATE_TTL_MS;
    rec.updatedAt = now;
    rec.dirty = true;
    persistLocalBuildingState(buildingId, rec);
  }
  return true;
}

export function recordBuildingClearedFloor(buildingId, floor, state = null) {
  if (!buildingId) return false;
  const f = Math.round(Number(floor) || 1);
  if (f === 0) return false;
  const now = Date.now();
  const rec = ensureBuildingStateRecord(buildingId, now);
  if (!rec.clearedFloors.includes(f)) {
    rec.clearedFloors.push(f);
    if (rec.clearedFloors.length > 36) rec.clearedFloors.shift();
    rec.expiresAt = now + BUILDING_STATE_TTL_MS;
    rec.updatedAt = now;
    rec.dirty = true;
    persistLocalBuildingState(buildingId, rec);
  }
  return true;
}

export function publishArFloorBoundsToBuilding(buildingId, minFloor, maxFloor, state = null) {
  if (!buildingId) return null;
  const now = Date.now();
  const uid = String(state?.uid || "");
  const cleanMin = clamp(Math.round(Number(minFloor) || 1), -5, 1) || 1;
  const cleanMax = clamp(Math.round(Number(maxFloor) || 1), 1, 30);
  const ov = setArBuildingFloorOverride(buildingId, cleanMin, cleanMax, uid, now + BUILDING_STATE_TTL_MS);
  if (!ov) return null;
  const rec = ensureBuildingStateRecord(buildingId, now);
  rec.minFloor = ov.minFloor;
  rec.maxFloor = ov.maxFloor;
  rec.floorSetterUid = ov.setterUid;
  rec.expiresAt = ov.expiresAt;
  rec.updatedAt = now;
  rec.dirty = true;
  persistLocalBuildingState(buildingId, rec);
  try { syncDeps.onFloorBoundsChanged?.(buildingId, ov.minFloor, ov.maxFloor); } catch (_) {}
  if (state && hasNearbyPlayersWithin100m(state)) {
    flushBuildingStateToCloud(buildingId, state, false).catch(() => {});
  }
  return ov;
}

