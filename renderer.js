/**
 * GLOBAL AR HUNT V9.0 - Tactical AR Renderer & 75m Radar Engine
 * 陀螺儀動態地平線 | 平地距離俯角投影 | 8方向人物/NPC/雙層裝甲車 | 測試靶彈孔留痕 | 75m雷達
 */
(function (global) {
  "use strict";

  const EYE_HEIGHT_M = 1.55;      // 標準持機高度 (公尺)
  const BASE_HFOV_DEG = 62;       // 1x 預設水平視角 (度)
  const RADAR_RANGE_M = 75;       // 近距戰術雷達半徑 (公尺)
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  let canvas = null;
  let ctx = null;
  let radarCanvas = null;
  let radarCtx = null;
  let viewW = window.innerWidth;
  let viewH = window.innerHeight;
  let dpr = 1;

  // 視角歸正偏移量（供設定內的 🧭 視角歸正 使用）
  let headingOffsetDeg = 0;
  let pitchOffsetDeg = 0;

  // 畫面浮動傷害字、命中特效與本幀可見目標快取（供 game.js 精準判定落彈部位）
  const floatingTexts = [];
  let visibleTargets = [];
  let radarSweepAngle = 0;

  // 彈著點顏色對應（測試靶與實戰一致）
  const HIT_COLORS = {
    head:   "#fbbf24", // 金色：爆頭
    armor:  "#38bdf8", // 藍色：抗彈板吸收
    torso:  "#ef4444", // 紅色：軀幹肉傷
    limb:   "#fb923c", // 橘色：四肢致殘
    shield: "#9ca3af", // 灰色：防爆盾跳彈
    engine: "#f97316"  // 橘紅：裝甲車後方引擎弱點
  };

  // =========================================================================
  // 1. 初始化與自適應解析度（限制 DPR <= 2 保住手機 60 FPS）
  // =========================================================================
  function init() {
    canvas = document.getElementById("game-canvas");
    radarCanvas = document.getElementById("radar-canvas");
    if (canvas) ctx = canvas.getContext("2d");
    if (radarCanvas) radarCtx = radarCanvas.getContext("2d");

    resize();
    window.addEventListener("resize", resize);
  }

  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  /**
   * 🧭 一鍵視角歸正：將目前羅盤與仰角偏移校正回基準
   */
  function recenterView(rawHeadingDeg = 0, rawPitchDeg = 0) {
    pitchOffsetDeg = -rawPitchDeg;
    headingOffsetDeg = 0;
    if (global.Utils) {
      global.Utils.showTacticalAlert("🧭 羅盤與地平線已歸正", "", 1500);
    }
  }

  // =========================================================================
  // 2. 陀螺儀動態地平線 ＋ 平地公園距離俯角投影公式
  //    pitchDeg: 0 = 手機垂直舉平對準地平線；負值 = 低頭看地面；正值 = 抬頭看天空
  // =========================================================================
  function projectEntity(targetLat, targetLng, camera, realHeightM = 1.75) {
    const Utils = global.Utils;
    if (!Utils) return null;

    const dist = Math.max(1.5, Utils.haversineDist(camera.lat, camera.lng, targetLat, targetLng));
    if (dist > (camera.maxRenderDist || 160)) return null;

    const bearing = Utils.calcBearing(camera.lat, camera.lng, targetLat, targetLng);
    const viewHeading = Utils.normalizeAngle((camera.heading || 0) + headingOffsetDeg);
    const viewPitch = Utils.clamp((camera.pitch || 0) + pitchOffsetDeg, -65, 65);
    const zoom = Math.max(1, camera.zoom || 1);

    const hFov = BASE_HFOV_DEG / zoom;
    const vFov = hFov * (viewH / Math.max(1, viewW));

    const dYaw = Utils.angleDiff(bearing, viewHeading);
    // 超出水平視野過多直接剔除不繪製
    if (Math.abs(dYaw) > hFov * 0.85) return null;

    // 1. 水平螢幕座標 X
    const screenX = viewW * 0.5 + (dYaw / (hFov * 0.5)) * (viewW * 0.5);

    // 2. 腳底落點俯角（平地三角透視：遠處近 0° 踩地平線，近處下移到草地／螢幕下緣）
    const footAngleDeg = -Math.atan2(EYE_HEIGHT_M, dist) * RAD2DEG;
    const relPitchDeg = footAngleDeg - viewPitch;
    const footY = viewH * 0.5 - (relPitchDeg / (vFov * 0.5)) * (viewH * 0.5);

    // 3. 依真實物體高度與距離換算螢幕像素高度（保留 80m+ 最小可視保底）
    const angularHeightDeg = Math.atan2(realHeightM, dist) * RAD2DEG;
    const rawH = (angularHeightDeg / vFov) * viewH;
    const minH = realHeightM >= 2.2 ? 38 : (realHeightM <= 1.0 ? 18 : 28);
    const maxH = viewH * 1.15;
    const drawH = Utils.clamp(rawH, minH, maxH);

    // 垂直視野外剔除
    if (footY < -drawH * 0.5 || footY - drawH > viewH * 1.35) return null;

    return {
      dist,
      bearing,
      screenX,
      footY,
      drawH
    };
  }

  // =========================================================================
  // 3. 主渲染迴圈：繪製地平線微標、全 8 方向實體、測試靶彈孔與浮動傷害字
  // =========================================================================
  function renderFrame(scene, dt = 0.016) {
    if (!ctx) init();
    if (!ctx || !scene || !scene.camera) return;

    const cam = scene.camera;
    const Utils = global.Utils;
    const Sprites = global.Sprites;

    ctx.clearRect(0, 0, viewW, viewH);
    visibleTargets = [];

    // 1. 繪製極淡的兩側動態地平線刻度（協助玩家直覺感知手機仰角）
    drawHorizonTicks(cam);

    // 2. 彙整所有場上實體並依「距離由遠到近」排序（Painter's Algorithm）
    const renderQueue = [];

    // 撤離點光柱
    (scene.extractions || []).forEach((ex) => {
      const p = projectEntity(ex.lat, ex.lng, cam, 3.0);
      if (p) renderQueue.push({ kind: "extraction", data: ex, proj: p });
    });

    // 戰利品箱
    (scene.crates || []).forEach((cr) => {
      if (cr.opened) return;
      const p = projectEntity(cr.lat, cr.lng, cam, 0.78);
      if (p) renderQueue.push({ kind: "crate", data: cr, proj: p });
    });

    // 功能型 NPC（4 種模型，8 方向）
    (scene.npcs || []).forEach((npc) => {
      const p = projectEntity(npc.lat, npc.lng, cam, 1.75);
      if (p) renderQueue.push({ kind: "npc", data: npc, proj: p });
    });

    // 副本敵兵 / 重裝盾兵（8 方向）
    (scene.enemies || []).forEach((en) => {
      if (en.hp <= 0) return;
      const p = projectEntity(en.lat, en.lng, cam, 1.78);
      if (p) renderQueue.push({ kind: "enemy", data: en, proj: p });
    });

    // 真人 PVP / 隊友玩家（即時裝備紙娃娃，8 方向）
    (scene.players || []).forEach((pl) => {
      if (pl.hp <= 0) return;
      const p = projectEntity(pl.lat, pl.lng, cam, 1.78);
      if (p) renderQueue.push({ kind: "player", data: pl, proj: p });
    });

    // Chen 測試模式人形標靶（8 方向＋彈孔留痕）
    if (scene.dummy && scene.dummy.active) {
      const p = projectEntity(scene.dummy.lat, scene.dummy.lng, cam, 1.78);
      if (p) renderQueue.push({ kind: "dummy", data: scene.dummy, proj: p });
    }

    // 雙層 8 方向裝甲車 / 戰車
    (scene.vehicles || []).forEach((veh) => {
      if (veh.hp <= 0) return;
      const p = projectEntity(veh.lat, veh.lng, cam, veh.type === "tank" ? 2.7 : 2.5);
      if (p) renderQueue.push({ kind: "vehicle", data: veh, proj: p });
    });

    // 遠的先畫，近的後畫
    renderQueue.sort((a, b) => b.proj.dist - a.proj.dist);

    // 3. 依序繪製並記錄本幀判定框
    renderQueue.forEach((item) => {
      const { kind, data, proj } = item;

      if (kind === "extraction") {
        drawExtractionBeacon(proj, data);
        return;
      }

      if (kind === "crate") {
        Sprites.drawLootCrate(ctx, proj.screenX, proj.footY, proj.drawH, data.rarity || 1);
        if (proj.dist <= 22) {
          drawNameplate(proj.screenX, proj.footY - proj.drawH - 8, `📦 ${Math.round(proj.dist)}m`, "#fbbf24");
        }
        return;
      }

      if (kind === "vehicle") {
        const hullDir8 = Utils.calcRelativeDir8(proj.bearing, data.hullFacing || 0);
        const turretDir8 = Utils.calcRelativeDir8(proj.bearing, data.turretFacing || 0);
        Sprites.drawVehicle(ctx, proj.screenX, proj.footY, proj.drawH, hullDir8, turretDir8, data.type || "apc");

        const drawW = proj.drawH * (240 / 160);
        const topY = proj.footY - proj.drawH;
        drawEntityBar(proj.screenX, topY - 12, Math.min(110, drawW * 0.65), data.hp, data.maxHp || 1200, "#ef4444");
        const tag = `${data.name || "裝甲車"} ${Math.round(proj.dist)}m${hullDir8.isRearWeakspot ? " [引擎弱點]" : ""}`;
        drawNameplate(proj.screenX, topY - 22, tag, hullDir8.isRearWeakspot ? "#f97316" : "#f87171");

        visibleTargets.push({
          kind: "vehicle",
          entity: data,
          dist: proj.dist,
          dir8: hullDir8,
          bounds: { x: proj.screenX - drawW * 0.45, y: topY + proj.drawH * 0.2, w: drawW * 0.9, h: proj.drawH * 0.72 },
          isRearWeakspot: hullDir8.isRearWeakspot
        });
        return;
      }

      // 人形單位（NPC / 敵兵 / PVP 玩家 / 人形測試靶）皆共用 8 方向紙娃娃
      const facing = typeof data.facing === "number" ? data.facing : Utils.normalizeAngle(proj.bearing + 180);
      const dir8 = Utils.calcRelativeDir8(proj.bearing, facing);

      const spriteCfg = {
        faction: kind === "dummy" ? "dummy" : (data.faction || (kind === "player" ? (data.isAlly ? "ally" : "pvp") : "enemy")),
        npcRole: kind === "npc" ? data.role : null,
        backpackTag: data.backpackTag || "bp_none",
        vestTag: data.vestTag || "none",
        helmetTag: data.helmetTag || "none",
        weaponCat: data.weaponCat || "ar",
        visualTags: data.visualTags || [],
        shieldRaised: Boolean(data.shieldRaised)
      };

      Sprites.drawHumanoid(ctx, proj.screenX, proj.footY, proj.drawH, dir8, spriteCfg);

      const hitboxes = Sprites.getHumanoidHitboxes(proj.screenX, proj.footY, proj.drawH, dir8, spriteCfg.shieldRaised);

      // 人形測試靶：疊加彩色彈著點留痕（依比例固定在標靶身上）
      if (kind === "dummy" && Array.isArray(data.decals) && data.decals.length > 0) {
        drawDummyDecals(hitboxes, proj.screenX, data.decals);
      }

      // 頭頂血甲條與名稱距離
      const labelY = hitboxes.topY - 10;
      if (kind === "npc") {
        drawNameplate(proj.screenX, labelY, `💬 ${data.name || "NPC"} (${Math.round(proj.dist)}m)`, "#22d3ee");
      } else {
        if (data.armor > 0 && data.maxArmor > 0) {
          drawEntityBar(proj.screenX, labelY - 7, Math.min(72, hitboxes.drawW * 0.8), data.armor, data.maxArmor, "#38bdf8");
        }
        drawEntityBar(proj.screenX, labelY, Math.min(72, hitboxes.drawW * 0.8), data.hp, data.maxHp || 100, data.isAlly ? "#22d3ee" : "#ef4444");

        const dirBadge = kind === "dummy" ? ` [${dir8.label}]` : "";
        const titleColor = kind === "dummy" ? "#fbbf24" : (data.isAlly ? "#22d3ee" : "#fca5a5");
        drawNameplate(proj.screenX, labelY - 14, `${data.name || "目標"} ${Math.round(proj.dist)}m${dirBadge}`, titleColor);

        // 非隊友與非 NPC 才列入射擊判定清單（Chen 測試靶與敵對 PVP/PVE 皆可命中）
        if (!data.isAlly) {
          visibleTargets.push({
            kind,
            entity: data,
            dist: proj.dist,
            dir8,
            screenX: proj.screenX,
            footY: proj.footY,
            hitboxes
          });
        }
      }
    });

    // 4. 繪製浮動傷害數字
    updateAndDrawFloatingTexts(dt);

    // 5. 更新左上角 75m 戰術雷達
    drawRadar(scene, dt);
  }

  // =========================================================================
  // 4. 視覺輔助元件（地平線刻度、撤離光柱、測試靶彈孔、血條、浮動傷害字）
  // =========================================================================
  function drawHorizonTicks(cam) {
    const Utils = global.Utils;
    const zoom = Math.max(1, cam.zoom || 1);
    const vFov = (BASE_HFOV_DEG / zoom) * (viewH / Math.max(1, viewW));
    const viewPitch = Utils.clamp((cam.pitch || 0) + pitchOffsetDeg, -65, 65);
    const horizonY = viewH * 0.5 + (viewPitch / (vFov * 0.5)) * (viewH * 0.5);

    if (horizonY < 40 || horizonY > viewH - 40) return;

    ctx.save();
    ctx.strokeStyle = "rgba(34, 211, 238, 0.22)";
    ctx.lineWidth = 1;
    // 左右兩側短標線，不干擾中央準心
    ctx.beginPath();
    ctx.moveTo(16, horizonY);
    ctx.lineTo(42, horizonY);
    ctx.moveTo(viewW - 42, horizonY);
    ctx.lineTo(viewW - 16, horizonY);
    ctx.stroke();
    ctx.restore();
  }

  function drawExtractionBeacon(proj, ex) {
    ctx.save();
    const beamW = Math.max(18, proj.drawH * 0.25);
    const grad = ctx.createLinearGradient(proj.screenX, proj.footY - proj.drawH * 3, proj.screenX, proj.footY);
    grad.addColorStop(0, "rgba(34, 197, 94, 0)");
    grad.addColorStop(1, "rgba(34, 197, 94, 0.55)");
    ctx.fillStyle = grad;
    ctx.fillRect(proj.screenX - beamW / 2, proj.footY - proj.drawH * 3, beamW, proj.drawH * 3);

    ctx.strokeStyle = "#4ade80";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(proj.screenX, proj.footY, beamW * 0.9, Math.max(4, beamW * 0.22), 0, 0, Math.PI * 2);
    ctx.stroke();

    drawNameplate(proj.screenX, proj.footY - proj.drawH - 12, `🚁 撤離點 ${Math.round(proj.dist)}m`, "#4ade80");
    ctx.restore();
  }

  function drawDummyDecals(hitboxes, screenX, decals) {
    ctx.save();
    decals.forEach((d) => {
      const dx = screenX + d.nx * hitboxes.drawW;
      const dy = hitboxes.topY + d.ny * hitboxes.drawH;
      const color = HIT_COLORS[d.part] || "#ffffff";
      ctx.fillStyle = color;
      ctx.strokeStyle = "#090d12";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(dx, dy, Math.max(2.5, hitboxes.drawH * 0.018), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  function drawEntityBar(cx, y, w, val, maxVal, color) {
    const ratio = Math.max(0, Math.min(1, (val || 0) / Math.max(1, maxVal)));
    ctx.save();
    ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
    ctx.fillRect(cx - w / 2, y, w, 5);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w / 2, y, w * ratio, 5);
    ctx.restore();
  }

  function drawNameplate(cx, y, text, color) {
    ctx.save();
    ctx.font = "bold 11px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(9, 13, 18, 0.72)";
    const tw = ctx.measureText(text).width + 8;
    ctx.fillRect(cx - tw / 2, y - 11, tw, 14);
    ctx.fillStyle = color || "#ffffff";
    ctx.fillText(text, cx, y);
    ctx.restore();
  }

  function addDamageNumber(x, y, text, hitPart = "torso") {
    floatingTexts.push({
      x: x + (Math.random() - 0.5) * 24,
      y: y - 10,
      vy: -42,
      text: String(text),
      color: HIT_COLORS[hitPart] || "#ffffff",
      isCrit: hitPart === "head" || hitPart === "engine",
      life: 0.95,
      maxLife: 0.95
    });
  }

  function updateAndDrawFloatingTexts(dt) {
    if (floatingTexts.length === 0) return;
    ctx.save();
    ctx.textAlign = "center";
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const f = floatingTexts[i];
      f.life -= dt;
      if (f.life <= 0) {
        floatingTexts.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      ctx.globalAlpha = Math.max(0, f.life / f.maxLife);
      ctx.font = f.isCrit ? "900 18px sans-serif" : "700 14px sans-serif";
      ctx.strokeStyle = "#090d12";
      ctx.lineWidth = 3;
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  // =========================================================================
  // 5. 75m 近距戰術雷達繪製 (#radar-canvas)
  // =========================================================================
  function drawRadar(scene, dt) {
    if (!radarCtx || !radarCanvas || !scene || !scene.camera) return;
    const Utils = global.Utils;
    const cam = scene.camera;
    const w = radarCanvas.width;
    const h = radarCanvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const r = w / 2 - 4;

    radarCtx.clearRect(0, 0, w, h);

    // 距離同心圓 (25m / 50m / 75m)
    radarCtx.strokeStyle = "rgba(34, 211, 238, 0.22)";
    radarCtx.lineWidth = 1;
    [0.33, 0.66, 1.0].forEach((scale) => {
      radarCtx.beginPath();
      radarCtx.arc(cx, cy, r * scale, 0, Math.PI * 2);
      radarCtx.stroke();
    });

    // 玩家視野扇形（正上方）
    radarCtx.fillStyle = "rgba(34, 211, 238, 0.14)";
    radarCtx.beginPath();
    radarCtx.moveTo(cx, cy);
    radarCtx.arc(cx, cy, r, -Math.PI / 2 - 0.45, -Math.PI / 2 + 0.45);
    radarCtx.closePath();
    radarCtx.fill();

    // 掃描線
    radarSweepAngle = (radarSweepAngle + dt * 2.2) % (Math.PI * 2);
    radarCtx.strokeStyle = "rgba(34, 211, 238, 0.42)";
    radarCtx.beginPath();
    radarCtx.moveTo(cx, cy);
    radarCtx.lineTo(cx + Math.cos(radarSweepAngle) * r, cy + Math.sin(radarSweepAngle) * r);
    radarCtx.stroke();

    const viewHeading = Utils.normalizeAngle((cam.heading || 0) + headingOffsetDeg);

    function plotDot(lat, lng, color, size = 3.5, isSquare = false) {
      const dist = Utils.haversineDist(cam.lat, cam.lng, lat, lng);
      if (dist > RADAR_RANGE_M) return;
      const brng = Utils.calcBearing(cam.lat, cam.lng, lat, lng);
      const relRad = (Utils.angleDiff(brng, viewHeading) - 90) * DEG2RAD;
      const pr = (dist / RADAR_RANGE_M) * r;
      const px = cx + Math.cos(relRad) * pr;
      const py = cy + Math.sin(relRad) * pr;

      radarCtx.fillStyle = color;
      if (isSquare) {
        radarCtx.fillRect(px - size, py - size, size * 2, size * 2);
      } else {
        radarCtx.beginPath();
        radarCtx.arc(px, py, size, 0, Math.PI * 2);
        radarCtx.fill();
      }
    }

    (scene.extractions || []).forEach((ex) => plotDot(ex.lat, ex.lng, "#4ade80", 4.5, true));
    (scene.crates || []).forEach((cr) => { if (!cr.opened) plotDot(cr.lat, cr.lng, cr.rarity >= 4 ? "#c084fc" : "#fbbf24", 2.8); });
    (scene.npcs || []).forEach((npc) => plotDot(npc.lat, npc.lng, "#22d3ee", 3.5));
    (scene.enemies || []).forEach((en) => { if (en.hp > 0) plotDot(en.lat, en.lng, "#ef4444", 3.5); });
    (scene.players || []).forEach((pl) => { if (pl.hp > 0) plotDot(pl.lat, pl.lng, pl.isAlly ? "#38bdf8" : "#f87171", 4); });
    (scene.vehicles || []).forEach((veh) => { if (veh.hp > 0) plotDot(veh.lat, veh.lng, "#f97316", 5, true); });
    if (scene.dummy && scene.dummy.active) plotDot(scene.dummy.lat, scene.dummy.lng, "#fbbf24", 4, true);

    // 玩家中心點
    radarCtx.fillStyle = "#ffffff";
    radarCtx.beginPath();
    radarCtx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    radarCtx.fill();
  }

  // =========================================================================
  // 6. 準心散布／手抖／命中回饋控制（供 game.js & weapons_fx.js 呼叫）
  // =========================================================================
  let hitMarkerTimer = null;

  function updateCrosshair(spreadDeg = 1.5, swayX = 0, swayY = 0) {
    const el = document.getElementById("crosshair");
    if (!el) return;
    const scale = Math.max(0.7, Math.min(2.6, 0.75 + spreadDeg * 0.32));
    el.style.transform = `translate(${swayX.toFixed(1)}px, ${swayY.toFixed(1)}px) scale(${scale.toFixed(2)})`;
  }

  function flashHitMarker(hitPart = "torso") {
    const el = document.getElementById("hit-marker");
    if (!el) return;
    el.className = "";
    if (hitPart === "head" || hitPart === "engine") el.classList.add("headshot");
    else if (hitPart === "armor") el.classList.add("armor");
    else if (hitPart === "shield") el.classList.add("shield");
    el.classList.remove("hidden");

    clearTimeout(hitMarkerTimer);
    hitMarkerTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 140);
  }

  function getVisibleTargets() {
    return visibleTargets;
  }

  function getScreenCenter() {
    return { x: viewW * 0.5, y: viewH * 0.5 };
  }

  // 掛載至全域 window.Renderer
  global.Renderer = {
    init,
    resize,
    recenterView,
    projectEntity,
    renderFrame,
    addDamageNumber,
    updateCrosshair,
    flashHitMarker,
    getVisibleTargets,
    getScreenCenter
  };
})(window);
