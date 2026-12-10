// ==========================================================
// renderer.js v9.5 (基於 v9.0.1 純增量更新)
// 1. 全單位升級 8 面視角 (resolveViewDir8)：副本敵軍、NPC 與真人玩家 8 面立體模型
// 2. 遮蔽物隱蔽隱藏：敵方處於遮蔽物且未露頭時，AR 與雷達完全不顯示且不可受擊
// 3. 接通 weapons_fx.js v9.5：一槍一模型、7 大配件紙娃娃、手持手榴彈與測距爆傷圈
// 4. 準心散佈圈對齊實際佈彈面積，並於測試模式正確顯示 ∞ 備彈
// ==========================================================
import { $, clamp, toRad, toDeg, distMeters, bearingDeg, diffDeg } from "./utils.js?v=9.0";
import { PARTY_COLORS, isAllyPlayer } from "./party.js?v=9.0";
import {
  SITE_TRIGGER_M, AIRDROP_TRIGGER_M, AIRDROP_LOOT_M,
  INTERACT_RANGE_NPC_M, INTERACT_RANGE_CRATE_M,
  getAllDungeonSites, getSiteVariant, getSiteStatus, canJoinActiveSlot, getV9SceneEntities,
} from "./dungeon.js?v=9.0";
import {
  drawPixelMob, drawArmoredVehicle, drawFieldNPC, drawLootCrate,
  drawPlayerAvatar, resolveViewDir8,
} from "./sprites.js?v=9.0";
import { MEDKIT_COIN_REWARD, MEDKIT_COIN_DAILY_MAX, ensureDailyReset, getActiveAdrenaline } from "./shop.js?v=9.0";
import { stepAndDrawWeaponFx } from "./weapons_fx.js?v=9.0";

export const RADAR_RANGE_M = 300;
export const AR_MAX_RANGE_M = 1000;
export const FOV_H_DEG = 58;
export const FOV_V_DEG = 46;
const FRAG_BLAST_M = 10;

const SITE_COLORS = {
  airdropNormal: "#f59e0b",
  airdropHard: "#ef4444",
  cooldown: "#64748b",
  active: "#facc15",
  activeSelf: "#38bdf8",
};

const CRATE_RADAR_COLORS = {
  1: "#d1d5db",
  2: "#4ade80",
  3: "#60a5fa",
  4: "#c084fc",
  5: "#fbbf24",
};

function resolveVariantColors(v) {
  if (v?.color) return { color: v.color, stroke: v.strokeColor || "#ffffff" };
  const id = v?.id || "";
  if (id === "tower_normal") return { color: "#6366f1", stroke: "#e0e7ff" };
  if (id === "tower_hard") return { color: "#a855f7", stroke: "#f3e8ff" };
  if (id === "tower_hell") return { color: "#dc2626", stroke: "#fef08a" };
  if (id === "boss_normal") return { color: "#ec4899", stroke: "#fce7f3" };
  if (id === "boss_hard") return { color: "#f97316", stroke: "#ffedd5" };
  if (id === "boss_hell") return { color: "#991b1b", stroke: "#fde047" };
  if (id === "extraction_park") return { color: "#10b981", stroke: "#d1fae5" };
  return { color: "#a855f7", stroke: "#ffffff" };
}

// V9.5：升級為 8 方位視角換算
function getEntityViewDir8(state, ent) {
  const facing = typeof ent.facing === "number" ? ent.facing : ent.heading;
  if (typeof facing !== "number" || Number.isNaN(facing)) return "front";
  const lat = ent.dispLat ?? ent.lat;
  const lng = ent.dispLng ?? ent.lng;
  return resolveViewDir8(facing, lat, lng, state.lat, state.lng);
}

function drawHorizonLine(ctx, state, cw, ch, zoom) {
  const fovV = FOV_V_DEG / zoom;
  const horY = ch / 2 + (state.pitch / fovV) * ch;
  if (horY < -24 || horY > ch + 24) return;

  ctx.save();
  ctx.strokeStyle = "rgba(46, 242, 184, 0.28)";
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(18, horY);
  ctx.lineTo(cw * 0.36, horY);
  ctx.moveTo(cw * 0.64, horY);
  ctx.lineTo(cw - 18, horY);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = "rgba(46, 242, 184, 0.55)";
  ctx.font = "bold 9px ui-monospace, SFMono-Regular, monospace";
  ctx.textAlign = "left";
  ctx.fillText("0° 地平線", 20, horY - 4);
  ctx.textAlign = "right";
  ctx.fillText(`${state.pitch >= 0 ? "+" : ""}${Math.round(state.pitch)}°`, cw - 20, horY - 4);
  ctx.restore();
}

export function projectGeo(state, lat, lng, floorDiff, cw, ch, zoom) {
  const dist = distMeters(state.lat, state.lng, lat, lng);
  const dH = diffDeg(bearingDeg(state.lat, state.lng, lat, lng), state.heading);
  const dV = toDeg(Math.atan2(floorDiff * 3.2, Math.max(dist, 1))) - state.pitch;
  return {
    dist,
    dH,
    dV,
    sx: cw / 2 + (dH / (FOV_H_DEG / zoom)) * cw,
    sy: ch / 2 - (dV / (FOV_V_DEG / zoom)) * ch,
    visible: Math.abs(dH) < (FOV_H_DEG / zoom) * 0.75,
  };
}

export function getProjectedTargets(state, cw, ch, zoom, now) {
  const list = [];
  const sizeBoost = getActiveAdrenaline(state, now) === "adrA" ? 1.3 : 1;

  // 1) 副本與隨機事件敵軍（含搜打撤與道路事件敵軍）
  if (Array.isArray(state.dungeonEnemies) && state.dungeonEnemies.length > 0) {
    state.dungeonEnemies.forEach((mob) => {
      if ((mob.hp ?? 0) <= 0) return;
      const mLat = mob.dispLat ?? mob.lat;
      const mLng = mob.dispLng ?? mob.lng;
      const p = projectGeo(state, mLat, mLng, (mob.floor || state.floor) - state.floor, cw, ch, zoom);
      if (!p.visible || p.dist > AR_MAX_RANGE_M) return;
      const sc = clamp(15 / Math.max(p.dist, 2), 0.18, 1) * Math.min(zoom, 2.2) * (mob.isBoss ? 1.35 : 1);
      const w = clamp(82 * sc * sizeBoost, 22, 128);
      const h = clamp(104 * sc * sizeBoost, 26, 148);
      list.push({ raw: mob, isMob: true, isVehicle: false, isTest: false, isAlly: false, ...p, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, dead: false });
    });
  }

  // 2) 巡邏裝甲車／戰車（納入可射擊目標）
  const v9 = getV9SceneEntities?.();
  if (v9 && Array.isArray(v9.vehicles)) {
    v9.vehicles.forEach((veh) => {
      if (!veh || (veh.hp ?? 0) <= 0) return;
      const vLat = veh.dispLat ?? veh.lat;
      const vLng = veh.dispLng ?? veh.lng;
      const p = projectGeo(state, vLat, vLng, (veh.floor || state.floor) - state.floor, cw, ch, zoom);
      if (!p.visible || p.dist > AR_MAX_RANGE_M) return;
      const sc = clamp(18 / Math.max(p.dist, 3), 0.22, 1.15) * Math.min(zoom, 2.2) * (veh.isTank ? 1.25 : 1.05);
      const w = clamp(128 * sc * sizeBoost, 34, 190);
      const h = clamp(96 * sc * sizeBoost, 26, 142);
      list.push({ raw: veh, isMob: false, isVehicle: true, isTest: false, isAlly: false, ...p, sx: p.sx, sy: p.sy, w, h, aiSnapped: false, dead: false });
    });
  }

  // 3) 真人玩家與測試標靶
  const pushOne = (raw, isTest) => {
    const isAlly = !isTest && isAllyPlayer(raw, state);
    // V9.5 遮蔽物隱蔽系統：敵方玩家躲在遮蔽物後且未露頭時，不顯示人物亦不可被命中
    if (!isTest && !isAlly && raw.inCover && !raw.peeking) return;

    const lat = isTest ? raw.lat : (raw.dispLat ?? raw.lat);
    const lng = isTest ? raw.lng : (raw.dispLng ?? raw.lng);
    const p = projectGeo(state, lat, lng, (raw.floor || 1) - state.floor, cw, ch, zoom);
    if (!p.visible || p.dist > AR_MAX_RANGE_M) return;

    const scale = clamp(14 / Math.max(p.dist, 2), 0.16, 1.08) * Math.min(zoom, 2.2);
    let w = clamp((isTest ? 84 : 78) * scale, isTest ? 24 : 18, isTest ? 116 : 96);
    let h = clamp((isTest ? 108 : 104) * scale, isTest ? 32 : 24, isTest ? 142 : 122);
    let sx = p.sx;
    let sy = p.sy;
    let aiSnapped = false;

    if (!isAlly && !isTest && !state.inDungeon && state.aiEnabled && state.aiBoxes.length && p.dist <= 55 * Math.sqrt(zoom) && Math.abs(p.dH) <= 24) {
      let best = null;
      let bestDist = 160;
      for (const b of state.aiBoxes) {
        const bx = (b.x + b.w / 2) * cw;
        const by = (b.y + b.h * 0.38) * ch;
        const dd = Math.hypot(bx - p.sx, by - p.sy);
        if (dd < bestDist) {
          bestDist = dd;
          best = { bx, by, bw: b.w * cw, bh: b.h * ch };
        }
      }
      if (best) {
        sx = best.bx;
        sy = best.by;
        w = clamp(best.bw * 0.72, 16, 86);
        h = clamp(best.bh * 0.75, 22, 114);
        aiSnapped = true;
      }
    }

    const mult = isAlly ? 1 : sizeBoost;
    list.push({
      raw,
      isMob: false,
      isVehicle: false,
      isTest,
      isAlly,
      ...p,
      sx,
      sy,
      w: w * mult,
      h: h * mult,
      aiSnapped,
      dead: !isTest && (raw.deadUntil || 0) > now,
    });
  };

  state.enemies.forEach((e) => pushOne(e, false));
  if (state.targetsEnabled) state.targets.forEach((t) => pushOne(t, true));
  return list;
}

export function drawRadar(state, now, rocketBlastM, dungeonSites = null) {
  const rc = $("radar-canvas");
  if (!rc) return;
  const ctx = rc.getContext("2d");
  const W = rc.width;
  const H = rc.height;
  const cx = W / 2;
  const cy = H / 2;
  const R = W / 2 - 4;

  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(46,242,184,0.22)";
  ctx.lineWidth = 1;
  [0.33, 0.66, 1].forEach((k) => {
    ctx.beginPath();
    ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
    ctx.stroke();
  });
  ctx.beginPath();
  ctx.moveTo(cx, 4);
  ctx.lineTo(cx, H - 4);
  ctx.moveTo(4, cy);
  ctx.lineTo(W - 4, cy);
  ctx.stroke();

  ctx.fillStyle = "rgba(46,242,184,0.12)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, -Math.PI / 2 - toRad(FOV_H_DEG / 2), -Math.PI / 2 + toRad(FOV_H_DEG / 2));
  ctx.closePath();
  ctx.fill();

  const nAng = toRad(-state.heading - 90);
  ctx.fillStyle = "#2ef2b8";
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx + Math.cos(nAng) * (R - 9), cy + Math.sin(nAng) * (R - 9) + 3);

  if (state.inDungeon && state.dungeon?.site) {
    const s = state.dungeon.site;
    const maxR = s.isAirdrop ? AIRDROP_TRIGGER_M : (s.radiusM || SITE_TRIGGER_M);
    const d = distMeters(state.lat, state.lng, s.lat, s.lng);
    const a = toRad(bearingDeg(state.lat, state.lng, s.lat, s.lng) - state.heading - 90);
    const sx = cx + Math.cos(a) * ((d / RADAR_RANGE_M) * R);
    const sy = cy + Math.sin(a) * ((d / RADAR_RANGE_M) * R);
    const zoneR = (maxR / RADAR_RANGE_M) * R;
    const isOob = Boolean(state.dungeon.oobUntil);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.strokeStyle = isOob ? "rgba(255, 77, 94, 0.92)" : "rgba(251, 191, 36, 0.55)";
    ctx.lineWidth = isOob ? 1.8 : 1.1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(sx, sy, zoneR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 火箭／重武或手榴彈測距預覽
  const isFragAim = Boolean(state.fragEquipped);
  if (state.rocketEquipped || isFragAim) {
    const aimDist = isFragAim ? clamp(state.fragDist ?? 18, 0, 30) : clamp(state.rocketDist, 0, RADAR_RANGE_M);
    const aimBlast = isFragAim ? FRAG_BLAST_M : rocketBlastM;
    const ry = cy - (aimDist / RADAR_RANGE_M) * R;
    const blastR = Math.max(4, (aimBlast / RADAR_RANGE_M) * R);
    const danger = aimDist <= aimBlast;
    ctx.save();
    ctx.strokeStyle = danger ? "#ff4d5e" : "#fb923c";
    ctx.fillStyle = danger ? "rgba(255,77,94,0.28)" : "rgba(251,146,60,0.22)";
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.arc(cx, ry, blastR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, ry);
    ctx.stroke();
    ctx.restore();
  }

  const plot = (lat, lng, color, size, strokeCol = null, lineW = 1.3) => {
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > RADAR_RANGE_M) return;
    const a = toRad(bearingDeg(state.lat, state.lng, lat, lng) - state.heading - 90);
    const r = (d / RADAR_RANGE_M) * R;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, size, 0, Math.PI * 2);
    ctx.fill();
    if (strokeCol) {
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = lineW;
      ctx.stroke();
    }
  };

  const sites = Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites();
  sites.forEach((s) => {
    if (s.isAirdrop) {
      plot(s.lat, s.lng, s.difficulty === "hard" ? SITE_COLORS.airdropHard : SITE_COLORS.airdropNormal, 3.2, "#ffffff");
      return;
    }
    const v = getSiteVariant(s, now);
    const vc = resolveVariantColors(v);
    const st = getSiteStatus(s, state, now);
    if (st.status === "cooldown") {
      plot(s.lat, s.lng, SITE_COLORS.cooldown, 3.0, "#cbd5e1", 1.1);
    } else if (st.status === "active") {
      plot(s.lat, s.lng, vc.color, 3.5, st.isMine ? SITE_COLORS.activeSelf : SITE_COLORS.active, 1.6);
    } else {
      const isHell = v.difficulty === "hell";
      plot(s.lat, s.lng, vc.color, isHell ? 3.8 : 3.2, vc.stroke, isHell ? 1.6 : 1.2);
    }
  });

  // 場景實體（戰利品箱、NPC、裝甲車）繪於雷達
  const v9 = getV9SceneEntities?.();
  if (v9) {
    (v9.crates || []).forEach((c) => {
      if (c && !c.opened) plot(c.lat, c.lng, CRATE_RADAR_COLORS[c.tier] || "#fbbf24", 2.8, "#0f172a", 1);
    });
    (v9.npcs || []).forEach((n) => {
      if (n) plot(n.lat, n.lng, PARTY_COLORS.npc || "#a855f7", 3.6, "#ffffff", 1.2);
    });
    (v9.vehicles || []).forEach((v) => {
      if (v && (v.hp ?? 0) > 0) plot(v.dispLat ?? v.lat, v.dispLng ?? v.lng, PARTY_COLORS.vehicle || "#f97316", 4.6, "#fef08a", 1.5);
    });
  }

  state.medkits.forEach((m) => plot(m.lat, m.lng, "#34d399", 2.4));
  state.enemies.forEach((e) => {
    if ((e.deadUntil || 0) > now) return;
    const ally = isAllyPlayer(e, state);
    // 敵人躲在遮蔽物後且未露頭時，不顯示於雷達
    if (!ally && e.inCover && !e.peeking) return;
    const lat = e.dispLat ?? e.lat;
    const lng = e.dispLng ?? e.lng;
    const shielded = Boolean(e.shieldOn || (e.riotActive && (e.riotHp || 0) > 0));
    if (ally) plot(lat, lng, PARTY_COLORS.ally, 3.8, shielded ? PARTY_COLORS.shield : "#ffffff");
    else plot(lat, lng, shielded ? PARTY_COLORS.shield : PARTY_COLORS.enemy, 3.5, shielded ? PARTY_COLORS.enemy : null);
  });

  if (Array.isArray(state.dungeonEnemies)) {
    state.dungeonEnemies.forEach((mob) => {
      if ((mob.hp ?? 1) <= 0) return;
      plot(mob.dispLat ?? mob.lat, mob.dispLng ?? mob.lng, PARTY_COLORS.dungeon, mob.isBoss ? 4.8 : 3.6, "#ffffff");
    });
  }
  if (state.targetsEnabled) {
    state.targets.forEach((t) => {
      const sh = Boolean(t.riotActive && (t.riotHp || 0) > 0);
      plot(t.lat, t.lng, sh ? PARTY_COLORS.shield : "#f59e0b", 3);
    });
  }
  if (Math.floor(now / 150) % 2 === 0) {
    state.flyingGrenades.forEach((g) => plot(g.lat, g.lng, g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#cbd5e1"), 3.5));
    state.flyingRockets.forEach((rk) => plot(rk.lat, rk.lng, "#fb923c", 4));
  }
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fill();
}

export function renderArFrame({
  state, now, dt, weapon, zoom, acLock, isSpectating,
  medkitPickupM, medkitHeal, riotMaxHp, rocketBlastM, calcRocketDamage,
  dungeonSites = null,
}) {
  const canvas = $("ar-canvas");
  if (!canvas) return;
  const cw = canvas.clientWidth || window.innerWidth;
  const ch = canvas.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  drawHorizonLine(ctx, state, cw, ch, zoom);

  if (state.aiEnabled && state.aiBoxes.length) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.setLineDash([4, 4]);
    state.aiBoxes.forEach((b) => ctx.strokeRect(b.x * cw, b.y * ch, b.w * cw, b.h * ch));
    ctx.restore();
  }

  const lootBtn = $("btn-open-airdrop");
  const nearBtn = $("btn-near-dungeon");
  if (lootBtn) {
    if (state.inDungeon && !isSpectating && state.dungeon?.site?.isAirdrop && state.dungeon.lootReady) {
      const ld = distMeters(state.lat, state.lng, state.dungeon.site.lat, state.dungeon.site.lng);
      lootBtn.classList.remove("hidden");
      lootBtn.classList.toggle("locked", acLock.locked);
      lootBtn.textContent = ld <= AIRDROP_LOOT_M
        ? `📦 開啟空投寶箱（${state.dungeon.difficulty === "hard" ? "300幣紅箱" : "200幣"}）`
        : `📦 空投箱在 ${ld.toFixed(1)}m 外（需走近 5m）`;
    } else {
      lootBtn.classList.add("hidden");
    }
  }

  if (nearBtn) {
    if (!state.inDungeon && now >= state.deadUntil) {
      const sites = Array.isArray(dungeonSites) ? dungeonSites : getAllDungeonSites();
      let nearest = null;
      for (const s of sites) {
        const d = distMeters(state.lat, state.lng, s.lat, s.lng);
        const maxD = s.isAirdrop ? AIRDROP_TRIGGER_M : SITE_TRIGGER_M;
        if ((s.isTest || d <= maxD) && (!nearest || d < nearest.dist)) nearest = { site: s, dist: d };
      }
      if (nearest) {
        const ns = nearest.site;
        const joinInfo = canJoinActiveSlot(ns, state, now);
        const v = getSiteVariant(ns, now);
        const icon = ns.icon || v.icon || "📦";
        if (joinInfo.hasTeamSlot) {
          nearBtn.className = "dungeon-near-btn is-join" + (acLock.locked ? " locked" : "");
          nearBtn.textContent = `👥 加入「${ns.name}」共鬥 (${Math.round(nearest.dist)}m) · 免鑰匙`;
        } else {
          const cls = ns.isAirdrop
            ? (ns.difficulty === "hard" ? "airdrop-hard" : "airdrop")
            : `v-${v.id}`;
          nearBtn.className = `dungeon-near-btn ${cls}` + (acLock.locked ? " locked" : "");
          nearBtn.textContent = ns.isAirdrop
            ? `${icon} ${ns.name} (${Math.round(nearest.dist)}m) · 點擊開啟`
            : (ns.isTest
              ? `🧪 ${ns.name} [${v.shortTag}] · 免冷卻測試`
              : `${v.icon} ${ns.name} [${v.shortTag}] (${Math.round(nearest.dist)}m) · 開啟`);
        }
        nearBtn.dataset.siteId = ns.id;
      } else {
        nearBtn.className = "dungeon-near-btn hidden";
        nearBtn.dataset.siteId = "";
      }
    } else {
      nearBtn.className = "dungeon-near-btn hidden";
      nearBtn.dataset.siteId = "";
    }
  }

  // V9.5 場景實體渲染：戰利品箱 + 8 面多樣化戰場 NPC + 近距離互動按鈕偵測
  const v9 = getV9SceneEntities?.();
  let nearestContext = null;
  if (v9) {
    (v9.crates || []).forEach((c) => {
      if (!c || c.opened) return;
      const p = projectGeo(state, c.lat, c.lng, 0, cw, ch, zoom);
      if (p.dist <= INTERACT_RANGE_CRATE_M && (!nearestContext || p.dist < nearestContext.dist)) {
        nearestContext = { type: "crate", target: c, dist: p.dist, label: `📦 搜索戰利品箱 (T${c.tier || 1} · ${p.dist.toFixed(1)}m)` };
      }
      if (!p.visible || p.dist > 140) return;
      const sc = clamp(12 / Math.max(p.dist, 1.5), 0.25, 1.1) * Math.min(zoom, 2);
      const cwCrate = clamp(68 * sc, 24, 96);
      const chCrate = clamp(68 * sc, 24, 96);
      drawLootCrate(ctx, c, p.sx - cwCrate / 2, p.sy - chCrate / 2, cwCrate, chCrate, now);
    });

    (v9.npcs || []).forEach((npc) => {
      if (!npc) return;
      const p = projectGeo(state, npc.lat, npc.lng, 0, cw, ch, zoom);
      if (p.dist <= INTERACT_RANGE_NPC_M && (!nearestContext || p.dist < nearestContext.dist)) {
        nearestContext = { type: "npc", target: npc, dist: p.dist, label: `💬 與 ${npc.name} 通訊 (${p.dist.toFixed(1)}m)` };
      }
      if (!p.visible || p.dist > 160) return;
      const sc = clamp(14 / Math.max(p.dist, 2), 0.22, 1.05) * Math.min(zoom, 2);
      const nw = clamp(78 * sc, 24, 112);
      const nh = clamp(98 * sc, 30, 134);
      const nx = p.sx - nw / 2;
      const ny = p.sy - nh / 2;
      const npcDir8 = getEntityViewDir8(state, npc);
      drawFieldNPC(ctx, npc, nx, ny, nw, nh, now, npcDir8);
      ctx.save();
      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.9)";
      ctx.shadowBlur = 3;
      ctx.fillStyle = "#e9d5ff";
      ctx.fillText(`💬 ${npc.name}`, p.sx, ny - 6);
      ctx.fillStyle = "#cbd5e1";
      ctx.fillText(`${Math.round(p.dist)}m`, p.sx, ny + nh + 12);
      ctx.restore();
    });

    v9.activeContext = nearestContext;
  }

  const ctxBtn = $("btn-context-action");
  if (ctxBtn) {
    if (nearestContext && !isSpectating && now >= state.deadUntil) {
      ctxBtn.classList.remove("hidden");
      ctxBtn.classList.toggle("locked", acLock.locked);
      ctxBtn.textContent = nearestContext.label;
    } else {
      ctxBtn.classList.add("hidden");
    }
  }

  let nearMed = null;
  state.medkits.forEach((m) => {
    const p = projectGeo(state, m.lat, m.lng, 0, cw, ch, zoom);
    if (p.dist <= medkitPickupM && (!nearMed || p.dist < nearMed.dist)) nearMed = p;
    if (!p.visible || p.dist > 120) return;
    const sz = clamp((10 / Math.max(p.dist, 1.5)) * 16, 7, 28);
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(p.sx - sz / 2, p.sy - sz / 2, sz, sz);
    ctx.strokeRect(p.sx - sz / 2 + sz * 0.22, p.sy - sz / 2 - sz * 0.22, sz, sz);
    ctx.fillStyle = "#34d399";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`MED ${Math.round(p.dist)}m`, p.sx, p.sy + sz / 2 + 12);
  });

  const pickBtn = $("btn-pickup-med");
  if (pickBtn) {
    if (nearMed && !isSpectating) {
      const daily = ensureDailyReset(state);
      const coinTag = daily.medCoinCount < MEDKIT_COIN_DAILY_MAX ? ` · +${MEDKIT_COIN_REWARD}幣` : "";
      pickBtn.classList.remove("hidden");
      pickBtn.classList.toggle("locked", acLock.locked);
      pickBtn.textContent = `＋ 拾取醫療包 (+${medkitHeal} HP${coinTag} · ${nearMed.dist.toFixed(1)}m)`;
    } else {
      pickBtn.classList.add("hidden");
    }
  }

  const adrAOn = getActiveAdrenaline(state, now) === "adrA";
  getProjectedTargets(state, cw, ch, zoom, now).forEach((t) => {
    if (t.dead) return;
    const x = t.sx - t.w / 2;
    const y = t.sy - t.h / 2;

    // 1) 雙層 8 面巡邏裝甲車／戰車
    if (t.isVehicle) {
      const veh = t.raw;
      const isCharging = Boolean(veh.chargeEndAt && now < veh.chargeEndAt);
      ctx.save();
      drawArmoredVehicle(ctx, veh, x, y, t.w, t.h, now, state.lat, state.lng);

      const bw = Math.max(46, t.w * 0.85);
      const barY = y - 10;
      ctx.fillStyle = "rgba(0,0,0,0.78)";
      ctx.fillRect(t.sx - bw / 2, barY, bw, 5.5);
      ctx.fillStyle = isCharging ? "#fde047" : "#f97316";
      ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(veh.hp / Math.max(1, veh.maxHp || 1), 0, 1), 5.5);
      if ((veh.maxArmor || 0) > 0) {
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp((veh.armor || 0) / veh.maxArmor, 0, 1), 3.5);
      }

      ctx.font = "bold 10.5px sans-serif";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.92)";
      ctx.shadowBlur = 3;
      ctx.fillStyle = isCharging ? "#fde047" : "#fed7aa";
      ctx.fillText(`🚜 ${veh.name || "裝甲載具"}${isCharging ? " ⚡主砲蓄力!" : ""}`, t.sx, barY - ((veh.maxArmor || 0) > 0 ? 8 : 4));
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(`${Math.round(t.dist)}m · HP ${Math.round(veh.hp)}`, t.sx, y + t.h + 12);
      ctx.restore();
      return;
    }

    // 2) 8 面副本與隨機事件敵軍
    if (t.isMob) {
      const mob = t.raw;
      const isStunned = now < (mob.stunUntil || 0);
      const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);
      const isDashing = now < (mob.dashUntil || 0);
      const isEnraged = Boolean(mob.enraged || (mob.isBoss && mob.maxHp > 0 && mob.hp / mob.maxHp <= 0.35));
      const timeToAtk = (mob.nextAttackAt && mob.nextAttackAt > now) ? (mob.nextAttackAt - now) : Infinity;
      const isAiming = !isStunned && ((mob.kind === "sniper" && timeToAtk < 1200) || ((mob.kind === "shooter" || mob.kind === "grunt") && timeToAtk < 850));
      const isThrowing = !isStunned && mob.kind === "grenadier" && timeToAtk < 950;
      const isHealing = !isStunned && mob.kind === "medic" && now < (mob.healFxUntil || 0);
      const viewDir8 = getEntityViewDir8(state, mob);

      ctx.save();
      drawPixelMob(ctx, mob, x, y, t.w, t.h, now, viewDir8);

      const bw = Math.max(34, t.w);
      const barY = isStunned ? y - 16 : y - 9;
      ctx.fillStyle = "rgba(0,0,0,0.75)";
      ctx.fillRect(t.sx - bw / 2, barY, bw, 5);
      ctx.fillStyle = isEnraged ? "#ef4444" : (mob.isBoss ? "#f59e0b" : "#e2e8f0");
      ctx.fillRect(t.sx - bw / 2, barY, bw * clamp(mob.hp / Math.max(1, mob.maxHp), 0, 1), 5);
      if (mob.maxArmor > 0) {
        ctx.fillStyle = PARTY_COLORS.shield;
        ctx.fillRect(t.sx - bw / 2, barY - 5, bw * clamp(mob.armor / mob.maxArmor, 0, 1), 3.5);
      }

      ctx.font = "bold 10px sans-serif";
      ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.92)";
      ctx.shadowBlur = 3;
      ctx.fillStyle = isCharging ? "#fde047"
        : (isStunned ? "#93c5fd"
          : (isEnraged ? "#fca5a5"
            : (isThrowing ? "#fb923c"
              : (isAiming ? "#fde047"
                : (isHealing ? "#4ade80" : "#ffffff")))));
      const stateTag = isCharging
        ? " ⚡蓄力中!"
        : (isStunned ? " 💫暈眩"
          : (isEnraged ? " 🔥狂暴"
            : (isThrowing ? " 💣擲彈!"
              : (isAiming ? " 🎯瞄準"
                : (isHealing ? " ⛑️治療"
                  : (isDashing ? " 💨突進" : ""))))));
      ctx.fillText(`⬛ ${mob.name}${stateTag}`, t.sx, barY - (mob.maxArmor > 0 ? 8 : 4));
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(`${Math.round(t.dist)}m · HP ${mob.hp}`, t.sx, y + t.h + 12);
      ctx.restore();
      return;
    }

    const hasShield = Boolean(t.raw.shieldOn || (t.raw.riotActive && (t.raw.riotHp || 0) > 0));
    const hasArmor = (t.raw.armorHp || 0) > 0;
    const hasHelmet = (t.raw.helmetHp || 0) > 0;

    // 3) 測試標靶（8 面立體模型）或 真人玩家／隊友（8 面自訂外觀模型）
    if (t.isTest) {
      const mockMob = {
        id: t.raw.id || "test_dummy",
        kind: (t.raw.riotActive && (t.raw.riotHp || 0) > 0) ? "shield" : (t.raw.kind || "grunt"),
        name: t.raw.codename || "測試標靶",
        hp: t.raw.hp ?? 100,
        maxHp: t.raw.maxHp ?? 100,
        armor: t.raw.riotActive ? (t.raw.riotHp || 0) : (t.raw.armorHp || 0),
        maxArmor: t.raw.riotActive ? 180 : 200,
        isBoss: false,
      };
      drawPixelMob(ctx, mockMob, x, y, t.w, t.h, now, "front");

      ctx.save();
      ctx.strokeStyle = "rgba(250, 204, 21, 0.35)";
      ctx.lineWidth = 1;
      const headY = y + t.h * 0.26;
      const legY = y + t.h * 0.68;
      ctx.beginPath();
      ctx.moveTo(x + 2, headY); ctx.lineTo(x + 9, headY);
      ctx.moveTo(x + t.w - 9, headY); ctx.lineTo(x + t.w - 2, headY);
      ctx.moveTo(x + 2, legY); ctx.lineTo(x + 9, legY);
      ctx.moveTo(x + t.w - 9, legY); ctx.lineTo(x + t.w - 2, legY);
      ctx.stroke();
      ctx.restore();
    } else {
      const pDir8 = getEntityViewDir8(state, t.raw);
      drawPlayerAvatar(ctx, t.raw, x, y, t.w, t.h, now, pDir8, t.isAlly);
    }

    const col = t.isAlly
      ? PARTY_COLORS.ally
      : (hasShield ? PARTY_COLORS.shield : (t.aiSnapped ? "#2ef2b8" : PARTY_COLORS.enemy));
    const cLen = Math.max(5, Math.min(14, t.w * 0.28));
    ctx.strokeStyle = col;
    ctx.lineWidth = (t.aiSnapped || (!t.isAlly && adrAOn) || t.isAlly) ? 2.2 : 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + cLen); ctx.lineTo(x, y); ctx.lineTo(x + cLen, y);
    ctx.moveTo(x + t.w - cLen, y); ctx.lineTo(x + t.w, y); ctx.lineTo(x + t.w, y + cLen);
    ctx.moveTo(x, y + t.h - cLen); ctx.lineTo(x, y + t.h); ctx.lineTo(x + cLen, y + t.h);
    ctx.moveTo(x + t.w - cLen, y + t.h); ctx.lineTo(x + t.w, y + t.h); ctx.lineTo(x + t.w, y + t.h - cLen);
    ctx.stroke();

    if (t.isAlly && hasShield) {
      ctx.save();
      ctx.strokeStyle = PARTY_COLORS.shield;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x - 3, y - 3, t.w + 6, t.h + 6);
      ctx.restore();
    } else if (t.aiSnapped) {
      ctx.save();
      ctx.strokeStyle = "#2ef2b8";
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(x - 2, y - 2, t.w + 4, t.h + 4);
      ctx.restore();
    }

    const bw = Math.max(30, t.w);
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(t.sx - bw / 2, y - 7, bw, 4);
    ctx.fillStyle = t.isAlly ? PARTY_COLORS.ally : PARTY_COLORS.enemy;
    ctx.fillRect(t.sx - bw / 2, y - 7, bw * clamp((t.raw.hp ?? 100) / 100, 0, 1), 4);

    let topBarY = y - 11;
    if (hasArmor) {
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp((t.raw.armorHp || 0) / 200, 0, 1), 3);
      topBarY -= 4;
    }
    if (t.raw.riotActive && (t.raw.riotHp || 0) > 0) {
      ctx.fillStyle = PARTY_COLORS.shield;
      ctx.fillRect(t.sx - bw / 2, topBarY, bw * clamp(t.raw.riotHp / riotMaxHp, 0, 1), 3);
      topBarY -= 4;
    }

    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = t.isAlly ? "#e0f2fe" : "#fff";
    const prefix = t.isAlly ? "[隊] " : (t.aiSnapped ? "🤖 " : "");
    const shMark = hasShield ? " 🛡️" : "";
    const helmMark = hasHelmet ? " 🪖" : "";
    const coverMark = t.isAlly && t.raw.inCover && !t.raw.peeking ? " 🧱" : "";
    const peekMark = t.raw.peeking ? " 👀" : "";
    ctx.fillText(`${prefix}${t.raw.codename || (t.isAlly ? "隊友" : "敵人")} [${t.raw.floor || 1}F]${helmMark}${shMark}${coverMark}${peekMark}`, t.sx, topBarY - 2);
    const accTag = !t.isTest && (t.raw.accuracy || 0) >= 18 ? ` (±${Math.round(t.raw.accuracy)}m)` : "";
    ctx.fillStyle = col;
    ctx.fillText(`${Math.round(t.dist)}m${accTag}`, t.sx, y + t.h + 12);
  });

  // 飛行中投擲物（閃光 / 煙霧 / 手榴彈）
  state.flyingGrenades.forEach((g) => {
    const prog = clamp((now - g.startMs) / Math.max(1, g.detonateAt - g.startMs), 0, 1);
    const pCur = projectGeo(state, g.fromLat + (g.lat - g.fromLat) * prog, g.fromLng + (g.lng - g.fromLng) * prog, Math.sin(prog * Math.PI) * 1.6, cw, ch, zoom);
    const pEnd = projectGeo(state, g.lat, g.lng, 0, cw, ch, zoom);
    const gCol = g.type === "flash" ? PARTY_COLORS.flash : (g.type === "frag" ? "#ef4444" : "#cbd5e1");
    const gIcon = g.type === "flash" ? "⚡" : (g.type === "frag" ? "💣" : "💨");
    if (pEnd.visible) {
      ctx.save();
      ctx.strokeStyle = gCol;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(pEnd.sx, pEnd.sy, g.type === "frag" ? 20 : 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = gCol;
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${gIcon} ${((g.detonateAt - now) / 1000).toFixed(1)}s`, pEnd.sx, pEnd.sy - 20);
    }
    if (pCur.visible) {
      ctx.fillStyle = gCol;
      ctx.beginPath();
      ctx.arc(pCur.sx, pCur.sy, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  state.flyingRockets.forEach((rk) => {
    const prog = clamp((now - rk.startMs) / Math.max(1, rk.detonateAt - rk.startMs), 0, 1);
    const tp = Math.max(0, prog - 0.14);
    const pCur = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * prog, rk.fromLng + (rk.lng - rk.fromLng) * prog, Math.sin(prog * Math.PI) * 0.9, cw, ch, zoom);
    const pTail = projectGeo(state, rk.fromLat + (rk.lat - rk.fromLat) * tp, rk.fromLng + (rk.lng - rk.fromLng) * tp, Math.sin(tp * Math.PI) * 0.9, cw, ch, zoom);
    if (pCur.visible) {
      ctx.save();
      ctx.strokeStyle = "rgba(251, 146, 60, 0.85)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(pTail.sx, pTail.sy);
      ctx.lineTo(pCur.sx, pCur.sy);
      ctx.stroke();
      ctx.fillStyle = "#fff7ed";
      ctx.beginPath();
      ctx.arc(pCur.sx, pCur.sy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });

  state.explosions.forEach((ex) => {
    const prog = clamp((now - ex.startMs) / Math.max(1, ex.endMs - ex.startMs), 0, 1);
    const p = projectGeo(state, ex.lat, ex.lng, 0, cw, ch, zoom);
    if (!p.visible && p.dist > rocketBlastM) return;
    const cxEx = p.dist < 2 ? cw / 2 : p.sx;
    const cyEx = p.dist < 2 ? ch / 2 : p.sy;
    const maxR = clamp((24 / Math.max(p.dist, 2)) * 85, 36, 220);
    ctx.save();
    ctx.globalAlpha = 1 - prog;
    ctx.fillStyle = "rgba(251, 146, 60, 0.55)";
    ctx.beginPath();
    ctx.arc(cxEx, cyEx, maxR * prog, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#fef08a";
    ctx.lineWidth = 4 * (1 - prog);
    ctx.stroke();
    ctx.restore();
  });

  state.smokes.forEach((s) => {
    const p = projectGeo(state, s.lat, s.lng, 0, cw, ch, zoom);
    if (!p.visible || p.dist > 80) return;
    const rad = clamp((14 / Math.max(p.dist, 2)) * 90, 24, 150);
    ctx.fillStyle = "rgba(180, 192, 198, 0.88)";
    for (let i = -2; i <= 2; i++) {
      ctx.fillRect(p.sx + i * rad * 0.25 - rad * 0.25, p.sy - rad * 0.45 + (i % 2) * 10, rad * 0.5, rad * 0.85);
    }
  });

  state.tracers.forEach((tr) => {
    ctx.save();
    ctx.globalAlpha = clamp((tr.endMs - now) / 220, 0, 1);
    ctx.strokeStyle = tr.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tr.x1, tr.y1);
    ctx.lineTo(tr.x2, tr.y2);
    ctx.stroke();
    ctx.fillStyle = tr.color;
    ctx.beginPath();
    ctx.arc(tr.x2, tr.y2, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(tr.label, tr.x2, tr.y2 - 8);
    ctx.restore();
  });

  const wModelId = weapon.modelId || weapon.id;
  const isFragMode = Boolean(state.fragEquipped);
  const isLauncherMode = Boolean(state.rocketEquipped || weapon.cat === "launcher");
  const curMods = (!isFragMode && !state.rocketEquipped) ? (state.equippedMods?.[weapon.id] || null) : null;

  stepAndDrawWeaponFx({
    ctx, cw, ch, dt, now,
    weaponId: isFragMode ? "frag" : (state.rocketEquipped ? "rocket" : wModelId),
    rawWeaponId: isFragMode ? "frag" : (state.rocketEquipped ? "rocket" : weapon.id),
    equippedMods: curMods,
    zoom,
    reloadingUntil: state.reloadingUntil,
    reloadMs: weapon.reloadMs,
    riotActive: state.riotActive,
    hidden: now < state.deadUntil || isSpectating,
    swayMult: state.swayMult || 1,
    leftHand: Boolean(state.leftHand),
  });

  if (isFragMode || isLauncherMode) {
    const aimDist = isFragMode ? clamp(state.fragDist ?? 18, 0, 30) : state.rocketDist;
    const blastM = isFragMode ? FRAG_BLAST_M : rocketBlastM;
    const danger = aimDist <= blastM;
    const col = danger ? "#ff4d5e" : "#fb923c";
    const ringR = clamp((blastM / Math.max(aimDist, 6)) * 95, 18, 92);
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = danger ? "rgba(255,77,94,0.14)" : "rgba(251,146,60,0.12)";
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, ringR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(cw / 2 - 14, ch / 2); ctx.lineTo(cw / 2 - 4, ch / 2);
    ctx.moveTo(cw / 2 + 4, ch / 2); ctx.lineTo(cw / 2 + 14, ch / 2);
    ctx.moveTo(cw / 2, ch / 2 - 14); ctx.lineTo(cw / 2, ch / 2 - 4);
    ctx.moveTo(cw / 2, ch / 2 + 4); ctx.lineTo(cw / 2, ch / 2 + 14);
    ctx.stroke();
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = col;
    const estSelfDmg = isFragMode
      ? calcRocketDamage(aimDist, FRAG_BLAST_M, 95, 35)
      : calcRocketDamage(aimDist, rocketBlastM, 90, 35);
    ctx.fillText(
      danger
        ? `⚠️ 過近 ${aimDist}m · 預估誤傷自己 -${estSelfDmg} HP`
        : `${isFragMode ? "💣 手榴彈" : "🚀 重武"}鎖定距離 ${aimDist}m（爆傷半徑 ${blastM}m）`,
      cw / 2,
      ch / 2 + ringR + 18
    );
    ctx.restore();
  } else {
    const adrC = getActiveAdrenaline(state, now) === "adrC";
    const swayPenalty = Math.max(1, state.swayMult || 1);
    const effSpread = (zoom > 1 ? state.spreadDeg * (wModelId === "sniper" ? 0.14 : 0.48) : state.spreadDeg) * (adrC ? 0.7 : 1) * swayPenalty;
    const spreadPx = clamp(effSpread * (cw / (FOV_H_DEG / zoom)), 9, Math.min(cw, ch) * 0.36);
    const crossCol = adrC ? "#60a5fa" : "#2ef2b8";
    ctx.save();
    ctx.strokeStyle = adrC ? "rgba(96, 165, 250, 0.55)" : "rgba(46, 242, 184, 0.5)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, spreadPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = crossCol;
    ctx.lineWidth = 2;
    const g = spreadPx * 0.55;
    ctx.beginPath();
    ctx.moveTo(cw / 2 - g - 8, ch / 2); ctx.lineTo(cw / 2 - g, ch / 2);
    ctx.moveTo(cw / 2 + g, ch / 2); ctx.lineTo(cw / 2 + g + 8, ch / 2);
    ctx.moveTo(cw / 2, ch / 2 - g - 8); ctx.lineTo(cw / 2, ch / 2 - g);
    ctx.moveTo(cw / 2, ch / 2 + g); ctx.lineTo(cw / 2, ch / 2 + g + 8);
    ctx.stroke();
    ctx.fillStyle = crossCol;
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, 2, 0, Math.PI * 2);
    ctx.fill();

    const curAmmo = state.ammo[state.weaponIdx] ?? 0;
    const reserveAmmo = state.devTestMode
      ? "∞"
      : (state.ammoReserve && weapon.ammo ? state.ammoReserve[weapon.ammo] : null);
    const isReloading = state.reloadingUntil > now;
    const ammoText = isReloading
      ? `${((state.reloadingUntil - now) / 1000).toFixed(1)}s`
      : (reserveAmmo !== null ? `${curAmmo}/${reserveAmmo}` : String(curAmmo));
    ctx.font = isReloading ? "800 13px ui-monospace, SFMono-Regular, monospace" : "800 18px ui-monospace, SFMono-Regular, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    ctx.shadowColor = "rgba(0, 0, 0, 0.92)";
    ctx.shadowBlur = 4;
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
    ctx.strokeText(ammoText, cw / 2 - 28, ch / 2 + 26);
    ctx.fillStyle = isReloading ? "#facc15" : (curAmmo === 0 ? "#ff4d5e" : "#e8f5f2");
    ctx.fillText(ammoText, cw / 2 - 28, ch / 2 + 26);
    ctx.restore();
  }
}
