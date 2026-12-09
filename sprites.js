/**
 * GLOBAL AR HUNT V9.0 - 8-Direction Paper Doll, NPC & Dual-Layer Vehicle Sprites
 * 8方向五層離屏快取紙娃娃 | 4種NPC模型與自動頭像 | 雙層8方向裝甲車/戰車 | 部位判定框同步
 */
(function (global) {
  "use strict";

  const SPRITE_W = 128;
  const SPRITE_H = 192;
  const VEH_W = 240;
  const VEH_H = 160;
  const MAX_CACHE_ENTRIES = 180;

  const spriteCache = new Map();

  function getCachedCanvas(key, w, h, drawFn) {
    if (spriteCache.has(key)) {
      return spriteCache.get(key);
    }
    if (spriteCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = spriteCache.keys().next().value;
      spriteCache.delete(oldestKey);
    }
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    drawFn(ctx, w, h);
    spriteCache.set(key, c);
    return c;
  }

  function clearCache() {
    spriteCache.clear();
  }

  // =========================================================================
  // 1. 陣營與角色配色表
  // =========================================================================
  const FACTION_PALETTES = {
    player:   { suit: "#2c3e50", pants: "#1f2937", accent: "#38bdf8", skin: "#e0b594" },
    ally:     { suit: "#1e3a5f", pants: "#172554", accent: "#22d3ee", skin: "#e0b594" },
    pvp:      { suit: "#3f2e2e", pants: "#27272a", accent: "#f87171", skin: "#d9a985" },
    enemy:    { suit: "#374151", pants: "#1f2937", accent: "#ef4444", skin: "#d4a373" },
    heavy:    { suit: "#27272a", pants: "#18181b", accent: "#f59e0b", skin: "#c89b74" },
    dummy:    { suit: "#334155", pants: "#1e293b", accent: "#fbbf24", skin: "#94a3b8" },
    // 4 種 NPC 專屬色票
    merchant:      { suit: "#27272a", pants: "#18181b", accent: "#f59e0b", skin: "#d6ad8c" },
    wounded_pmc:   { suit: "#2e4033", pants: "#1f2922", accent: "#4ade80", skin: "#e0b594" },
    intel_officer: { suit: "#1e293b", pants: "#0f172a", accent: "#38bdf8", skin: "#e0b594" },
    engineer:      { suit: "#42331f", pants: "#292014", accent: "#facc15", skin: "#d9a985" }
  };

  // =========================================================================
  // 2. 五層離屏人物繪製（basePose: 0正面, 1右前, 2正右, 3右後, 4背面）
  // =========================================================================
  function drawBackpackLayer(ctx, bpTag, basePose) {
    if (!bpTag || bpTag === "bp_none") return;

    const specs = {
      bp_small:  { w: 26, h: 34, color: "#4b5563", trim: "#6b7280" },
      bp_medium: { w: 34, h: 44, color: "#3f4d3b", trim: "#5c6f56" },
      bp_large:  { w: 42, h: 54, color: "#4a3f35", trim: "#786655" }
    };
    const bp = specs[bpTag] || specs.bp_small;

    ctx.save();
    let x = 64 - bp.w / 2;
    let y = 58;
    let drawW = bp.w;

    if (basePose === 0) {
      // 正面僅微露肩帶與側緣
      drawW = bp.w + 6;
      x = 64 - drawW / 2;
      y = 60;
    } else if (basePose === 1) {
      x = 64 - bp.w * 0.85;
      y = 58;
      drawW = bp.w * 0.72;
    } else if (basePose === 2) {
      x = 64 - bp.w * 0.92;
      y = 56;
      drawW = bp.w * 0.65;
    } else if (basePose === 3) {
      x = 64 - bp.w * 0.65;
      y = 56;
      drawW = bp.w * 0.9;
    } else {
      // 背面 (4)：完整呈現於最上層
      x = 64 - bp.w / 2;
      y = 54;
    }

    ctx.fillStyle = bp.color;
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, drawW, bp.h, 6);
    ctx.fill();
    ctx.stroke();

    // 背包戰術織帶
    ctx.fillStyle = bp.trim;
    ctx.fillRect(x + 4, y + 10, drawW - 8, 5);
    ctx.fillRect(x + 4, y + bp.h - 14, drawW - 8, 6);
    ctx.restore();
  }

  function drawArmorVest(ctx, vestTag, basePose) {
    if (!vestTag || vestTag === "none") return;
    const isLv2 = vestTag === "vest_lv2";
    const w = basePose === 2 ? 22 : (basePose === 1 || basePose === 3 ? 32 : 38);
    const h = 44;
    const x = 64 - w / 2;
    const y = 58;

    ctx.save();
    ctx.fillStyle = isLv2 ? "#1f2937" : "#374151";
    ctx.strokeStyle = isLv2 ? "#38bdf8" : "#9ca3af";
    ctx.lineWidth = isLv2 ? 2 : 1.5;
    roundRect(ctx, x, y, w, h, 5);
    ctx.fill();
    ctx.stroke();

    // 抗彈插板與彈匣袋輪廓
    if (basePose <= 2) {
      ctx.fillStyle = isLv2 ? "#0f172a" : "#1f2937";
      ctx.fillRect(x + 5, y + 8, w - 10, 14);
      ctx.fillStyle = "#4b5563";
      ctx.fillRect(x + 4, y + 26, w - 8, 12);
    }
    ctx.restore();
  }

  function drawHeadAndHelmet(ctx, cfg, pal, basePose) {
    const cx = 64;
    const cy = 34;

    ctx.save();
    // 頭型底色
    ctx.fillStyle = pal.skin;
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 正面 / 側前五官或護目鏡
    if (basePose === 0) {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(cx - 10, cy - 4, 20, 6); // 戰術護目鏡
      ctx.fillStyle = pal.accent;
      ctx.fillRect(cx - 8, cy - 2, 16, 2);
    } else if (basePose === 1) {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(cx - 2, cy - 4, 14, 6);
      ctx.fillStyle = pal.accent;
      ctx.fillRect(cx, cy - 2, 11, 2);
    } else if (basePose === 2) {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(cx + 4, cy - 4, 11, 6);
    }

    // 頭盔層
    const helm = cfg.helmetTag || "none";
    if (helm === "helm_lv1" || helm === "helm_lv2") {
      const isHeavy = helm === "helm_lv2";
      ctx.fillStyle = isHeavy ? "#1e293b" : "#374151";
      ctx.strokeStyle = isHeavy ? "#fbbf24" : "#111827";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy - 2, 17, Math.PI, 0, false);
      ctx.lineTo(cx + 17, cy + (isHeavy ? 6 : 1));
      ctx.lineTo(cx - 17, cy + (isHeavy ? 6 : 1));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Altyn 重型面罩狹縫
      if (isHeavy && basePose <= 2) {
        const slitX = basePose === 0 ? cx - 9 : (basePose === 1 ? cx - 2 : cx + 4);
        const slitW = basePose === 0 ? 18 : 11;
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(slitX, cy - 2, slitW, 3);
      }
    }

    // NPC 特殊頭部特徵（防毒面具 / 軍官帽 / 工程護目鏡）
    if (cfg.npcRole === "merchant") {
      // 深灰連帽＋防毒面具濾罐
      ctx.fillStyle = "#18181b";
      ctx.beginPath();
      ctx.arc(cx, cy - 1, 18, Math.PI * 0.88, Math.PI * 0.12, false);
      ctx.fill();
      if (basePose <= 2) {
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(cx + (basePose === 0 ? 0 : 8), cy + 6, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (cfg.npcRole === "intel_officer") {
      // 戰術軍官帽與耳麥
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(cx - 15, cy - 16, 30, 8);
      if (basePose <= 2) {
        ctx.fillRect(cx - 4, cy - 10, 22, 4); // 帽簷
      }
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(cx - 16, cy - 4, 4, 10);
    } else if (cfg.npcRole === "engineer") {
      // 工業黃色頭盔與護目鏡
      ctx.fillStyle = "#eab308";
      ctx.beginPath();
      ctx.arc(cx, cy - 4, 16, Math.PI, 0, false);
      ctx.fill();
      if (basePose <= 2) {
        ctx.fillStyle = "#22d3ee";
        ctx.fillRect(cx - 8 + basePose * 4, cy - 4, 16, 5);
      }
    }

    ctx.restore();
  }

  function drawWeaponLayer(ctx, cfg, basePose) {
    if (cfg.npcRole) return; // NPC 預設不持敵對武器
    const cat = cfg.weaponCat || "ar";
    const tags = cfg.visualTags || [];

    const lenMap = {
      pistol: 18, smg: 32, ar: 44, br: 48, shotgun: 46, dmr: 52, sniper: 62, lmg: 54, launcher: 56
    };
    const wLen = lenMap[cat] || 42;
    const isSuppressed = tags.includes("muz_sup");
    const hasScope = tags.some((t) => t.startsWith("optic_4x") || t.startsWith("optic_8x"));
    const hasDrum = tags.includes("mag_drum");
    const hasLaser = tags.some((t) => t.startsWith("las_"));

    ctx.save();
    // 依 8 方向決定槍身投影長與朝向
    let gx = 64;
    let gy = 82;
    let projLen = wLen;

    if (basePose === 0) {
      gx = 72;
      gy = 84;
      projLen = Math.max(12, wLen * 0.35); // 正面朝鏡頭縮短透視
    } else if (basePose === 1) {
      gx = 68;
      gy = 82;
      projLen = wLen * 0.78;
    } else if (basePose === 2) {
      gx = 56;
      gy = 80;
      projLen = wLen;
    } else if (basePose === 3) {
      gx = 58;
      gy = 78;
      projLen = wLen * 0.65;
    } else {
      // 背面僅露出微幅槍管尖端
      gx = 78;
      gy = 76;
      projLen = Math.max(10, wLen * 0.25);
    }

    // 槍身主體
    ctx.fillStyle = cat === "launcher" ? "#3f6212" : "#18181b";
    ctx.strokeStyle = "#4b5563";
    ctx.lineWidth = 1.5;
    ctx.fillRect(gx, gy - 4, projLen, cat === "launcher" ? 11 : 7);
    ctx.strokeRect(gx, gy - 4, projLen, cat === "launcher" ? 11 : 7);

    // 消音管
    if (isSuppressed) {
      ctx.fillStyle = "#334155";
      ctx.fillRect(gx + projLen, gy - 3, 12, 5);
    }
    // 高倍狙擊鏡
    if (hasScope && basePose >= 1 && basePose <= 3) {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(gx + 8, gy - 11, 18, 6);
    }
    // 戰術彈鼓
    if (hasDrum) {
      ctx.fillStyle = "#27272a";
      ctx.beginPath();
      ctx.arc(gx + projLen * 0.4, gy + 7, 6, 0, Math.PI * 2);
      ctx.fill();
    }
    // 紅光側軌雷射光點
    if (hasLaser && basePose <= 2) {
      ctx.fillStyle = "#ef4444";
      ctx.beginPath();
      ctx.arc(gx + projLen + (isSuppressed ? 12 : 1), gy - 1, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawRiotShieldLayer(ctx, basePose) {
    ctx.save();
    // 0/1/2 可見大面積防爆盾，3/4 僅見側緣
    let sw = 48;
    let sh = 92;
    let sx = 64 - sw / 2;
    let sy = 44;

    if (basePose === 1) {
      sw = 42;
      sx = 56;
    } else if (basePose === 2) {
      sw = 16;
      sx = 78;
    } else if (basePose === 3) {
      sw = 12;
      sx = 80;
    } else if (basePose === 4) {
      ctx.restore();
      return; // 背面完全看不到盾牌正面，突顯可背襲破防
    }

    ctx.fillStyle = "#111827";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2.5;
    roundRect(ctx, sx, sy, sw, sh, 6);
    ctx.fill();
    ctx.stroke();

    // 防彈觀察窗
    if (basePose <= 1) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.35)";
      ctx.fillRect(sx + 6, sy + 12, sw - 12, 12);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "bold 9px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("PMC", sx + sw / 2, sy + 52);
    }
    ctx.restore();
  }

  function drawNpcProps(ctx, role, basePose) {
    if (!role) return;
    ctx.save();
    if (role === "merchant") {
      // 身旁軍火手提箱
      ctx.fillStyle = "#27272a";
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 2;
      ctx.fillRect(88, 122, 26, 36);
      ctx.strokeRect(88, 122, 26, 36);
    } else if (role === "wounded_pmc") {
      // 腳邊綠色求救信號煙光暈
      const grad = ctx.createRadialGradient(96, 168, 2, 96, 152, 24);
      grad.addColorStop(0, "rgba(74, 222, 128, 0.85)");
      grad.addColorStop(1, "rgba(74, 222, 128, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(96, 152, 24, 0, Math.PI * 2);
      ctx.fill();
    } else if (role === "intel_officer" && basePose <= 2) {
      // 手持發光戰術平板
      ctx.fillStyle = "#0ea5e9";
      ctx.fillRect(72, 78, 18, 12);
    } else if (role === "engineer") {
      // 維修工具箱
      ctx.fillStyle = "#b45309";
      ctx.fillRect(86, 130, 24, 24);
    }
    ctx.restore();
  }

  function renderHumanoidOffscreen(cfg, basePose) {
    const key = [
      "hum",
      cfg.faction || "enemy",
      cfg.npcRole || "",
      cfg.backpackTag || "bp_none",
      cfg.vestTag || "none",
      cfg.helmetTag || "none",
      cfg.weaponCat || "ar",
      (cfg.visualTags || []).join(","),
      cfg.shieldRaised ? "sh1" : "sh0",
      basePose
    ].join("|");

    return getCachedCanvas(key, SPRITE_W, SPRITE_H, (ctx) => {
      const pal = FACTION_PALETTES[cfg.npcRole || cfg.faction] || FACTION_PALETTES.enemy;
      const isKneeling = cfg.npcRole === "wounded_pmc";
      const yOffset = isKneeling ? 22 : 0;

      ctx.save();
      ctx.translate(0, yOffset);

      // 背面以外，背包先畫在底層
      if (basePose <= 2) {
        drawBackpackLayer(ctx, cfg.backpackTag, basePose);
      }

      // --- 雙腿與軍靴 (Limbs) ---
      const legSpread = basePose === 2 ? 4 : 11;
      ctx.fillStyle = pal.pants;
      ctx.strokeStyle = "#090d12";
      ctx.lineWidth = 2;
      if (isKneeling) {
        roundRect(ctx, 44, 108, 18, 42, 6);
        ctx.fill(); ctx.stroke();
        roundRect(ctx, 64, 122, 24, 28, 6);
        ctx.fill(); ctx.stroke();
      } else {
        // 左腿
        roundRect(ctx, 64 - legSpread - 9, 108, 16, 62, 6);
        ctx.fill(); ctx.stroke();
        // 右腿
        roundRect(ctx, 64 + legSpread - 7, 108, 16, 62, 6);
        ctx.fill(); ctx.stroke();
        // 軍靴
        ctx.fillStyle = "#111827";
        ctx.fillRect(64 - legSpread - 10, 162, 18, 12);
        ctx.fillRect(64 + legSpread - 8, 162, 18, 12);
      }

      // --- 軀幹戰術服 (Torso) ---
      const torsoW = basePose === 2 ? 26 : (basePose === 1 || basePose === 3 ? 36 : 44);
      ctx.fillStyle = pal.suit;
      roundRect(ctx, 64 - torsoW / 2, 54, torsoW, 58, 8);
      ctx.fill();
      ctx.stroke();

      // 人形測試靶胸口與頭部標記環
      if (cfg.faction === "dummy" && basePose <= 1) {
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(64, 80, 12, 0, Math.PI * 2);
        ctx.stroke();
      }

      // --- 抗彈背心 ---
      drawArmorVest(ctx, cfg.vestTag, basePose);

      // --- 雙臂 ---
      ctx.fillStyle = pal.suit;
      if (basePose === 0 || basePose === 4) {
        roundRect(ctx, 64 - torsoW / 2 - 11, 58, 12, 44, 5);
        ctx.fill(); ctx.stroke();
        roundRect(ctx, 64 + torsoW / 2 - 1, 58, 12, 44, 5);
        ctx.fill(); ctx.stroke();
      } else {
        roundRect(ctx, 58, 62, 14, 38, 5);
        ctx.fill(); ctx.stroke();
      }

      // --- 頭部與頭盔 ---
      drawHeadAndHelmet(ctx, cfg, pal, basePose);

      // 側後與背面時，背包畫在最上層
      if (basePose >= 3) {
        drawBackpackLayer(ctx, cfg.backpackTag, basePose);
      }

      // --- 武器層 ---
      drawWeaponLayer(ctx, cfg, basePose);

      // --- 防爆盾層 ---
      if (cfg.shieldRaised) {
        drawRiotShieldLayer(ctx, basePose);
      }

      // --- NPC 專屬道具 ---
      drawNpcProps(ctx, cfg.npcRole, basePose);

      ctx.restore();
    });
  }

  /**
   * 將 8 方向人物繪製到主 Canvas（腳底對齊 footY，含腳底接觸陰影）
   */
  function drawHumanoid(ctx, screenX, footY, drawH, dir8, cfg) {
    const drawW = drawH * (SPRITE_W / SPRITE_H);
    const sprite = renderHumanoidOffscreen(cfg, dir8.basePose);

    ctx.save();
    // 1. 腳底接觸陰影（消除 2D 浮空感）
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.beginPath();
    ctx.ellipse(screenX, footY, drawW * 0.34, Math.max(3, drawH * 0.055), 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 依 8 方向鏡像繪製離屏快取人物
    ctx.translate(screenX, footY - drawH);
    if (dir8.mirror) {
      ctx.scale(-1, 1);
      ctx.drawImage(sprite, -drawW / 2, 0, drawW, drawH);
    } else {
      ctx.drawImage(sprite, -drawW / 2, 0, drawW, drawH);
    }
    ctx.restore();
  }

  /**
   * 擷取 NPC 胸像繪製到對話框 #npc-portrait-canvas
   */
  function renderNPCPortrait(npcRole, targetCanvas) {
    if (!targetCanvas) return;
    const sprite = renderHumanoidOffscreen({ faction: npcRole, npcRole }, 1);
    const ctx = targetCanvas.getContext("2d");
    ctx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    // 擷取上半身（頭＋肩＋裝備）
    ctx.drawImage(sprite, 22, 10, 84, 84, 0, 0, targetCanvas.width, targetCanvas.height);
  }

  // =========================================================================
  // 3. 精準三段部位判定框（與 8 方向模型等比縮放，含測試靶與 PVP/PVE）
  // =========================================================================
  function getHumanoidHitboxes(screenX, footY, drawH, dir8, shieldRaised) {
    const drawW = drawH * (SPRITE_W / SPRITE_H);
    const topY = footY - drawH;

    // 頭 / 軀幹 / 四肢區域
    const head = {
      x: screenX - drawW * 0.16,
      y: topY + drawH * 0.08,
      w: drawW * 0.32,
      h: drawH * 0.19
    };
    const torso = {
      x: screenX - drawW * 0.24,
      y: topY + drawH * 0.27,
      w: drawW * 0.48,
      h: drawH * 0.31
    };
    const limbs = {
      x: screenX - drawW * 0.30,
      y: topY + drawH * 0.58,
      w: drawW * 0.60,
      h: drawH * 0.40
    };

    // 防爆盾判定框（僅在正面扇區 0/1/7 生效，繞側或背襲自動失效）
    let shield = null;
    if (shieldRaised && dir8 && dir8.isFrontShieldArc) {
      shield = {
        x: screenX - drawW * 0.24,
        y: topY + drawH * 0.22,
        w: drawW * 0.48,
        h: drawH * 0.50
      };
    }

    return { head, torso, limbs, shield, topY, drawW, drawH };
  }

  // =========================================================================
  // 4. 雙層 8 方向裝甲車 / 主戰戰車（車身與砲塔分離繪製＋引擎弱點）
  // =========================================================================
  function renderVehicleHullOffscreen(type, basePose) {
    const key = `vhull|${type}|${basePose}`;
    return getCachedCanvas(key, VEH_W, VEH_H, (ctx) => {
      const isTank = type === "tank";
      const bodyColor = isTank ? "#3b4734" : "#475569";
      const darkTrim = "#1e293b";

      // 依視角縮放車身寬高比例
      const hullW = basePose === 0 || basePose === 4 ? 116 : (basePose === 2 ? 196 : 162);
      const hullH = isTank ? 54 : 62;
      const hx = (VEH_W - hullW) / 2;
      const hy = VEH_H - hullH - 22;

      // 履帶 / 8x8 裝甲輪
      ctx.fillStyle = "#111827";
      roundRect(ctx, hx + 6, hy + hullH - 12, hullW - 12, 24, 10);
      ctx.fill();

      // 輪轂細節
      ctx.fillStyle = "#374151";
      const wheelCount = basePose === 0 || basePose === 4 ? 2 : 4;
      for (let i = 0; i < wheelCount; i++) {
        const wx = hx + 22 + (i * (hullW - 44)) / Math.max(1, wheelCount - 1);
        ctx.beginPath();
        ctx.arc(wx, hy + hullH + 2, 9, 0, Math.PI * 2);
        ctx.fill();
      }

      // 裝甲車體
      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = darkTrim;
      ctx.lineWidth = 3;
      roundRect(ctx, hx, hy, hullW, hullH, 8);
      ctx.fill();
      ctx.stroke();

      // 正面車燈 (0/1)
      if (basePose <= 1) {
        ctx.fillStyle = "#fef08a";
        ctx.fillRect(hx + hullW - 22, hy + 14, 12, 8);
        if (basePose === 0) ctx.fillRect(hx + 10, hy + 14, 12, 8);
      }

      // 後方引擎散熱格柵弱點 (3/4 背面角度發橘紅微光)
      if (basePose >= 3) {
        ctx.fillStyle = "#9a3412";
        ctx.strokeStyle = "#f97316";
        ctx.lineWidth = 2;
        const ew = basePose === 4 ? 54 : 34;
        const ex = basePose === 4 ? VEH_W / 2 - ew / 2 : hx + 10;
        ctx.fillRect(ex, hy + 12, ew, 24);
        ctx.strokeRect(ex, hy + 12, ew, 24);
      }
    });
  }

  function renderVehicleTurretOffscreen(type, basePose) {
    const key = `vtur|${type}|${basePose}`;
    return getCachedCanvas(key, VEH_W, VEH_H, (ctx) => {
      const isTank = type === "tank";
      const turretW = basePose === 0 || basePose === 4 ? 62 : 84;
      const turretH = isTank ? 30 : 26;
      const tx = (VEH_W - turretW) / 2;
      const ty = VEH_H - (isTank ? 104 : 108);

      // 砲塔主體
      ctx.fillStyle = isTank ? "#4b5a42" : "#64748b";
      ctx.strokeStyle = "#0f172a";
      ctx.lineWidth = 2.5;
      roundRect(ctx, tx, ty, turretW, turretH, 7);
      ctx.fill();
      ctx.stroke();

      // 主砲管（依 8 方向透視長短）
      const barrelLen = isTank ? 74 : 48;
      let projLen = barrelLen;
      if (basePose === 0) projLen = 18;
      else if (basePose === 1 || basePose === 3) projLen = barrelLen * 0.72;
      else if (basePose === 4) projLen = 14;

      ctx.fillStyle = "#1f2937";
      if (basePose === 0) {
        // 砲口正對玩家
        ctx.beginPath();
        ctx.arc(VEH_W / 2, ty + 14, isTank ? 8 : 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (basePose === 4) {
        ctx.fillRect(VEH_W / 2 - 4, ty - 6, 8, 12);
      } else {
        ctx.fillRect(VEH_W / 2 + 10, ty + 10, projLen, isTank ? 8 : 5);
      }
    });
  }

  /**
   * 繪製雙層 8 方向載具（hullDir8 控制車身行進朝向，turretDir8 控制砲塔瞄準朝向）
   */
  function drawVehicle(ctx, screenX, footY, drawH, hullDir8, turretDir8, type = "apc") {
    const drawW = drawH * (VEH_W / VEH_H);
    const hullCanvas = renderVehicleHullOffscreen(type, hullDir8.basePose);
    const turretCanvas = renderVehicleTurretOffscreen(type, turretDir8.basePose);

    ctx.save();
    // 載具地面接觸陰影
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
    ctx.beginPath();
    ctx.ellipse(screenX, footY, drawW * 0.44, Math.max(5, drawH * 0.08), 0, 0, Math.PI * 2);
    ctx.fill();

    // 1. 繪製車身層
    ctx.save();
    ctx.translate(screenX, footY - drawH);
    if (hullDir8.mirror) ctx.scale(-1, 1);
    ctx.drawImage(hullCanvas, -drawW / 2, 0, drawW, drawH);
    ctx.restore();

    // 2. 獨立繪製砲塔層
    ctx.save();
    ctx.translate(screenX, footY - drawH);
    if (turretDir8.mirror) ctx.scale(-1, 1);
    ctx.drawImage(turretCanvas, -drawW / 2, 0, drawW, drawH);
    ctx.restore();

    ctx.restore();
  }

  // =========================================================================
  // 5. 戰利品箱與稀有度光柱繪製
  // =========================================================================
  function drawLootCrate(ctx, screenX, footY, drawH, rarityTier = 1) {
    const tierMeta = (global.RARITY_TIERS && global.RARITY_TIERS[rarityTier]) || { color: "#d1d5db" };
    const w = drawH * 1.15;
    const h = drawH * 0.72;

    ctx.save();
    // 稀有度垂直光柱（紫／金箱更明顯）
    if (rarityTier >= 3) {
      const grad = ctx.createLinearGradient(screenX, footY - h * 3.5, screenX, footY);
      grad.addColorStop(0, "rgba(255,255,255,0)");
      grad.addColorStop(1, tierMeta.color + "88");
      ctx.fillStyle = grad;
      ctx.fillRect(screenX - w * 0.25, footY - h * 3.5, w * 0.5, h * 3.5);
    }

    // 陰影
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.beginPath();
    ctx.ellipse(screenX, footY, w * 0.55, Math.max(3, h * 0.14), 0, 0, Math.PI * 2);
    ctx.fill();

    // 軍火箱體
    ctx.fillStyle = "#1f2937";
    ctx.strokeStyle = tierMeta.color;
    ctx.lineWidth = 2;
    roundRect(ctx, screenX - w / 2, footY - h, w, h, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = tierMeta.color;
    ctx.fillRect(screenX - w * 0.18, footY - h * 0.55, w * 0.36, Math.max(3, h * 0.14));
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  // 掛載至全域 window.Sprites
  global.Sprites = {
    drawHumanoid,
    drawVehicle,
    drawLootCrate,
    renderNPCPortrait,
    getHumanoidHitboxes,
    clearCache
  };
})(window);
