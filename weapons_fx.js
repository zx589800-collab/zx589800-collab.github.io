/**
 * GLOBAL AR HUNT V9.0 - Ballistics, Hitbox Detection, Sway/Recoil & Weapon VFX
 * 三段部位落彈判定 | 8方向防爆盾繞側破防 | 殘血手抖與鎮靜劑 | 測試靶彈孔座標 | 槍口火光與彈道
 */
(function (global) {
  "use strict";

  // 準心與後座力即時狀態
  let swayPhase = 0;
  let currentSwayX = 0;
  let currentSwayY = 0;
  let recoilKickY = 0;
  let recoilSpreadBloom = 0;
  let currentSpreadDeg = 1.5;

  // 畫面特效佇列（槍口火光、曳光彈道、跳彈火花）
  const activeTracers = [];
  const activeSparks = [];
  let muzzleFlashTimer = 0;
  let muzzleFlashSilenced = false;
  let vignetteTimer = null;

  // =========================================================================
  // 1. 每幀更新：計算手抖、負重散布、鎮靜劑抑制與後座力回彈
  // =========================================================================
  function update(dt, playerState, weaponStats) {
    const now = Date.now();
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));

    // 後座力與連發散布自然回正
    recoilKickY *= Math.pow(0.04, safeDt);
    recoilSpreadBloom = Math.max(0, recoilSpreadBloom - safeDt * 4.2);
    if (muzzleFlashTimer > 0) muzzleFlashTimer = Math.max(0, muzzleFlashTimer - safeDt);

    // 狀態判定
    const hp = playerState ? (playerState.hp ?? 100) : 100;
    const isLowHp = hp <= 35;
    const isCrippled = Boolean(playerState && playerState.crippled);
    const isSedated = Boolean(playerState && playerState.sedativeUntil && now < playerState.sedativeUntil);
    const isScoped = Boolean(playerState && playerState.zoom && playerState.zoom > 1.0);

    // 負重散布倍率（由 Utils 計算，腎上腺素期間自動歸 1.0）
    const carry = playerState && playerState.carryStatus
      ? playerState.carryStatus
      : { spreadPenalty: 1.0 };

    // 基礎手抖振幅（像素）
    let swayAmp = isScoped ? 4.5 : 1.8;
    if (isLowHp) swayAmp += 7.5;        // 殘血手抖
    if (isCrippled) swayAmp += 6.0;     // 四肢致殘晃動
    if (carry.spreadPenalty > 1.2) swayAmp += 3.5;

    // 神經鎮靜劑：45 秒內大幅抑制 75% 晃動
    if (isSedated) {
      swayAmp *= 0.25;
    }

    swayPhase += safeDt * (isLowHp || isCrippled ? 6.5 : 2.6);
    currentSwayX = Math.sin(swayPhase * 1.15) * swayAmp;
    currentSwayY = Math.cos(swayPhase * 0.85) * swayAmp * 0.8 - recoilKickY;

    // 總準心散布（度）
    const baseSpread = weaponStats ? weaponStats.spread : 1.5;
    const scopeBonus = isScoped ? 0.65 : 1.0;
    currentSpreadDeg = Number(
      ((baseSpread * carry.spreadPenalty * scopeBonus) + recoilSpreadBloom).toFixed(2)
    );

    if (global.Renderer) {
      global.Renderer.updateCrosshair(currentSpreadDeg, currentSwayX, currentSwayY);
    }

    // 更新曳光彈與火花生命週期
    for (let i = activeTracers.length - 1; i >= 0; i--) {
      activeTracers[i].life -= safeDt;
      if (activeTracers[i].life <= 0) activeTracers.splice(i, 1);
    }
    for (let i = activeSparks.length - 1; i >= 0; i--) {
      const s = activeSparks[i];
      s.life -= safeDt;
      if (s.life <= 0) {
        activeSparks.splice(i, 1);
      } else {
        s.x += s.vx * safeDt;
        s.y += s.vy * safeDt;
        s.vy += 320 * safeDt;
      }
    }
  }

  // =========================================================================
  // 2. 開火與落彈判定主函式（支援單發、霰彈多彈丸、火箭反裝甲、8方向繞盾）
  // =========================================================================
  function fireShot(weaponStats, playerState) {
    if (!weaponStats || !global.Renderer) return [];

    const center = global.Renderer.getScreenCenter();
    const targets = global.Renderer.getVisibleTargets(); // 由遠到近排序

    // 觸發槍口火光與後座力上跳
    muzzleFlashTimer = weaponStats.silenced ? 0.035 : 0.065;
    muzzleFlashSilenced = Boolean(weaponStats.silenced);

    const recoilKick = (weaponStats.recoil || 1.0) * 6.5;
    recoilKickY = Math.min(34, recoilKickY + recoilKick);
    recoilSpreadBloom = Math.min(4.8, recoilSpreadBloom + (weaponStats.recoil || 1.0) * 0.45);

    // 霰彈槍單發拆為 8 顆彈丸，其餘武器為 1 發精準彈道
    const isShotgun = weaponStats.cat === "shotgun";
    const pelletCount = isShotgun ? 8 : 1;
    const perPelletDmg = isShotgun ? weaponStats.dmg / pelletCount : weaponStats.dmg;

    // 散布像素換算（每度約 9px）
    const spreadPx = Math.max(2, currentSpreadDeg * 9.0);
    const hitResults = [];

    for (let p = 0; p < pelletCount; p++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * spreadPx * (isShotgun ? 1.25 : 0.65);
      const shotX = center.x + currentSwayX + Math.cos(angle) * radius;
      const shotY = center.y + currentSwayY + Math.sin(angle) * radius;

      // 曳光彈視覺軌跡（起點依左右手習慣微偏右下或左下）
      const isLeftHand = global.Utils && global.Utils.getHand() === "left";
      const startX = isLeftHand ? center.x - 95 : center.x + 95;
      const startY = center.y + 160;
      activeTracers.push({
        x1: startX,
        y1: startY,
        x2: shotX,
        y2: shotY,
        color: weaponStats.cat === "launcher" ? "#f97316" : (weaponStats.silenced ? "#94a3b8" : "#fde047"),
        width: weaponStats.cat === "launcher" ? 4 : 1.8,
        life: 0.09,
        maxLife: 0.09
      });

      // 由近到遠（陣列尾端往前）檢查第一個命中的目標
      let hit = null;
      for (let i = targets.length - 1; i >= 0; i--) {
        const t = targets[i];
        hit = evaluateTargetHit(t, shotX, shotY, weaponStats, perPelletDmg);
        if (hit) break;
      }

      if (hit) {
        hitResults.push(hit);
        spawnImpactSparks(shotX, shotY, hit.hitPart);
      }
    }

    // 彙整多彈丸（如霰彈）或單發的畫面回饋
    if (hitResults.length > 0) {
      const primaryHit = hitResults.find((h) => h.hitPart === "head" || h.hitPart === "engine") || hitResults[0];
      const totalHpDmg = Math.round(hitResults.reduce((acc, h) => acc + h.hpDamage, 0));
      const totalArmorDmg = Math.round(hitResults.reduce((acc, h) => acc + h.armorDamage, 0));
      const totalShieldDmg = Math.round(hitResults.reduce((acc, h) => acc + h.shieldDamage, 0));

      global.Renderer.flashHitMarker(primaryHit.hitPart);

      // 跳出對應顏色的傷害字
      if (primaryHit.hitPart === "shield") {
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, `盾 -${totalShieldDmg}`, "shield");
      } else if (primaryHit.hitPart === "armor" && totalArmorDmg > 0) {
        const label = totalHpDmg > 0 ? `甲-${totalArmorDmg} / -${totalHpDmg}` : `甲 -${totalArmorDmg}`;
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, label, "armor");
      } else if (primaryHit.hitPart === "head") {
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, `爆頭 -${totalHpDmg}`, "head");
      } else if (primaryHit.hitPart === "engine") {
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, `引擎弱點 -${totalHpDmg}`, "engine");
      } else if (primaryHit.hitPart === "limb") {
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, `致殘 -${totalHpDmg}`, "limb");
      } else {
        global.Renderer.addDamageNumber(primaryHit.shotX, primaryHit.shotY, `-${totalHpDmg}`, "torso");
      }

      // 若成功繞到舉盾目標側／背面破防，彈出戰術提示
      if (primaryHit.flankBypass && global.Utils) {
        global.Utils.showTacticalAlert("⚡ " + global.Utils.t("flank_break"), "flank-bonus", 1200);
      }
    }

    return hitResults;
  }

  // =========================================================================
  // 3. 單一目標部位判定與穿甲計算核心
  // =========================================================================
  function evaluateTargetHit(target, shotX, shotY, weaponStats, rawDmg) {
    // --- A. 雙層 8 方向裝甲車 / 戰車 ---
    if (target.kind === "vehicle") {
      if (!pointInRect(shotX, shotY, target.bounds)) return null;

      const vehMult = weaponStats.vehicleDmgMult || 0.25;
      const rearMult = target.isRearWeakspot ? 2.2 : 1.0;
      const finalDmg = Math.max(1, Math.round(rawDmg * vehMult * rearMult));

      return {
        target,
        entity: target.entity,
        kind: "vehicle",
        hitPart: target.isRearWeakspot ? "engine" : "armor",
        hpDamage: finalDmg,
        armorDamage: 0,
        shieldDamage: 0,
        cripple: false,
        flankBypass: Boolean(target.isRearWeakspot),
        shotX,
        shotY,
        dist: target.dist,
        dirLabel: target.dir8 ? target.dir8.label : ""
      };
    }

    // --- B. 人形單位（PVP 玩家 / 副本敵兵 / 人形測試靶）---
    const hb = target.hitboxes;
    if (!hb) return null;
    const entity = target.entity;
    const dir8 = target.dir8;

    // 1. 優先判定防爆盾正面格擋（僅在正面扇區 0/1/7 存在 shield 判定框）
    if (hb.shield && pointInRect(shotX, shotY, hb.shield)) {
      const shieldDmg = Math.max(1, Math.round(rawDmg));
      return buildHumanoidHitResult(target, "shield", 0, 0, shieldDmg, false, false, shotX, shotY);
    }

    // 判斷是否繞到舉盾敵人的側面或背面
    const isFlankingShield = Boolean(entity.shieldRaised && dir8 && !dir8.isFrontShieldArc);

    // 2. 頭部判定（2.0x ~ 2.5x，無視軀幹抗彈板，僅受頭盔等級減傷）
    if (pointInRect(shotX, shotY, hb.head)) {
      let dmg = rawDmg * (weaponStats.headMult || 2.1);
      let helmetAbsorb = 0;

      if (entity.helmetArmor > 0) {
        const helmMeta = global.ItemDB ? global.ItemDB.getArmor(entity.helmetTag === "helm_lv2" ? "helmet_lv2" : "helmet_lv1") : null;
        const baseAbsorb = helmMeta ? helmMeta.absorbRate : 0.35;
        const effectiveAbsorb = Math.max(0.1, baseAbsorb * (1 - (weaponStats.armorPen || 0.3) * 0.55));
        helmetAbsorb = Math.min(entity.helmetArmor, Math.round(dmg * effectiveAbsorb));
        dmg = Math.max(1, dmg - helmetAbsorb);
      }

      return buildHumanoidHitResult(target, "head", Math.round(dmg), helmetAbsorb, 0, false, isFlankingShield, shotX, shotY);
    }

    // 3. 軀幹判定（1.0x，優先由 I 級 60% / II 級 75% 抗彈板吸收）
    if (pointInRect(shotX, shotY, hb.torso)) {
      const baseDmg = rawDmg;
      if (entity.armor > 0) {
        const isLv2 = entity.vestTag === "vest_lv2";
        const baseAbsorb = isLv2 ? 0.75 : 0.60;
        // 高穿甲彈（如 7.62 / .338）可部分穿透抗彈板
        const effectiveAbsorb = Math.max(0.2, baseAbsorb * (1 - (weaponStats.armorPen || 0.3) * 0.45));
        const armorDmg = Math.min(entity.armor, Math.max(1, Math.round(baseDmg * effectiveAbsorb)));
        const hpDmg = Math.max(1, Math.round(baseDmg - armorDmg));
        return buildHumanoidHitResult(target, "armor", hpDmg, armorDmg, 0, false, isFlankingShield, shotX, shotY);
      }
      return buildHumanoidHitResult(target, "torso", Math.max(1, Math.round(baseDmg)), 0, 0, false, isFlankingShield, shotX, shotY);
    }

    // 4. 四肢判定（0.75x，繞過抗彈板與防爆盾下緣，命中觸發致殘狀態）
    if (pointInRect(shotX, shotY, hb.limbs)) {
      const limbDmg = Math.max(1, Math.round(rawDmg * (weaponStats.limbMult || 0.75)));
      return buildHumanoidHitResult(target, "limb", limbDmg, 0, 0, true, false, shotX, shotY);
    }

    return null;
  }

  function buildHumanoidHitResult(target, hitPart, hpDamage, armorDamage, shieldDamage, cripple, flankBypass, shotX, shotY) {
    const hb = target.hitboxes;
    // 正規化彈著點相對座標（供人形測試靶記錄彈孔，隨距離縮放不跑位）
    const nx = (shotX - target.screenX) / Math.max(1, hb.drawW);
    const ny = (shotY - hb.topY) / Math.max(1, hb.drawH);

    return {
      target,
      entity: target.entity,
      kind: target.kind,
      hitPart,        // "head" | "armor" | "torso" | "limb" | "shield"
      hpDamage,
      armorDamage,
      shieldDamage,
      cripple,
      flankBypass,
      shotX,
      shotY,
      nx: Number(nx.toFixed(3)),
      ny: Number(ny.toFixed(3)),
      dist: target.dist,
      dirLabel: target.dir8 ? target.dir8.label : ""
    };
  }

  function pointInRect(px, py, rect) {
    return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
  }

  // =========================================================================
  // 4. 繪製槍口火光、曳光彈道與跳彈火花（掛在 Renderer.renderFrame 之後執行）
  // =========================================================================
  function spawnImpactSparks(x, y, hitPart) {
    const colorMap = {
      head: "#fbbf24",
      armor: "#38bdf8",
      torso: "#ef4444",
      limb: "#fb923c",
      shield: "#cbd5e1",
      engine: "#f97316"
    };
    const col = colorMap[hitPart] || "#ffffff";
    const count = hitPart === "shield" || hitPart === "armor" ? 7 : 4;

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 65 + Math.random() * 140;
      activeSparks.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 50,
        color: col,
        size: hitPart === "head" ? 3 : 2.2,
        life: 0.22 + Math.random() * 0.14
      });
    }
  }

  function renderFX(ctx) {
    if (!ctx || !global.Renderer) return;
    const center = global.Renderer.getScreenCenter();

    ctx.save();
    // 1. 曳光彈道
    activeTracers.forEach((tr) => {
      ctx.globalAlpha = Math.max(0, tr.life / tr.maxLife);
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = tr.width;
      ctx.beginPath();
      ctx.moveTo(tr.x1, tr.y1);
      ctx.lineTo(tr.x2, tr.y2);
      ctx.stroke();
    });

    // 2. 命中火花
    activeSparks.forEach((s) => {
      ctx.globalAlpha = Math.max(0, s.life * 3);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    });

    // 3. 槍口火光（消音器大幅減弱火光）
    if (muzzleFlashTimer > 0) {
      const isLeftHand = global.Utils && global.Utils.getHand() === "left";
      const fx = isLeftHand ? center.x - 86 : center.x + 86;
      const fy = center.y + 148;
      const rad = muzzleFlashSilenced ? 18 : 42;

      ctx.globalAlpha = muzzleFlashSilenced ? 0.35 : 0.85;
      const grad = ctx.createRadialGradient(fx, fy, 2, fx, fy, rad);
      grad.addColorStop(0, "#ffffff");
      grad.addColorStop(0.4, muzzleFlashSilenced ? "#94a3b8" : "#fbbf24");
      grad.addColorStop(1, "rgba(245, 158, 11, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(fx, fy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // =========================================================================
  // 5. 玩家受擊與致殘畫面濾鏡回饋
  // =========================================================================
  function triggerDamageVignette(isCrippled = false) {
    const el = document.getElementById("damage-vignette");
    if (!el) return;
    el.style.opacity = "0.85";
    clearTimeout(vignetteTimer);
    vignetteTimer = setTimeout(() => {
      el.style.opacity = isCrippled ? "0.45" : "0";
      el.classList.toggle("crippled", Boolean(isCrippled));
    }, 220);
  }

  function setCrippledVisual(active) {
    const el = document.getElementById("damage-vignette");
    if (!el) return;
    el.classList.toggle("crippled", Boolean(active));
    el.style.opacity = active ? "0.45" : "0";
  }

  function setScopeVisual(zoom = 1) {
    const el = document.getElementById("scope-overlay");
    if (!el) return;
    el.classList.toggle("hidden", zoom <= 1);
  }

  function getSpreadState() {
    return {
      spreadDeg: currentSpreadDeg,
      swayX: currentSwayX,
      swayY: currentSwayY
    };
  }

  // 掛載至全域 window.WeaponsFX
  global.WeaponsFX = {
    update,
    fireShot,
    renderFX,
    triggerDamageVignette,
    setCrippledVisual,
    setScopeVisual,
    getSpreadState
  };
})(window);
