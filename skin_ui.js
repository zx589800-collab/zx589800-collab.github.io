// ==========================================================
// GLOBAL AR HUNT V11.5 - 積分造型商店介面模組 (skin_ui.js)
// 1. 全版本對齊 V11.5，全面以像素圖示 (pxIconHtml) 取代 Emoji，提示文字維持純文字
// 2. 分類列升級為單排橫向可滑動 (h-scroll-tabs)，與商店／背包排版風格統一
// 3. 補齊自訂對戰房 (customRoomId) 鎖定防護與購買造型後的反作弊帳本同步 (captureAcLedger)
// ==========================================================
import { $, escHtml } from "./utils.js?v=11.5";
import {
  SKINS_CATALOG, getSkinById, getSkinLocalizedName, getSkinLocalizedDesc,
} from "./skins_data.js?v=11.5";
import { pxIconHtml } from "./pixel_icons.js?v=11.5";

let activeSkinFilter = "all";

function hexToCss(num, fallback = "#334155") {
  if (typeof num !== "number" || !Number.isFinite(num)) return fallback;
  return `#${num.toString(16).padStart(6, "0")}`;
}

function iconKey(raw, fallback = "skin") {
  const s = String(raw || "").trim();
  if (s.startsWith("px:")) return s.slice(3) || fallback;
  if (/^[a-z0-9_]+$/i.test(s)) return s;
  return fallback;
}

export function renderSkinShop(deps) {
  const wrap = $("skin-shop-container");
  if (!wrap || !deps) return;
  const st = deps.getState();
  if (!st) return;

  if (!Array.isArray(st.ownedSkins)) st.ownedSkins = [];
  const isDev = Boolean(st.devTestMode);
  const eqSkin = getSkinById(st.equippedSkin);
  const eqNameHtml = eqSkin
    ? `${pxIconHtml(iconKey(eqSkin.icon, "skin"), 13)} ${escHtml(getSkinLocalizedName(eqSkin))}`
    : "無（顯示原裝備外觀）";

  const filtered = SKINS_CATALOG.filter((sk) =>
    activeSkinFilter === "all" ? true : sk.category === activeSkinFilter
  );

  wrap.innerHTML = `
    <div class="coin-banner" style="margin-bottom:8px;">
      <div>
        <div class="muted">目前榮譽積分（副本／PvP 專屬）</div>
        <div class="coin-balance">${pxIconHtml("trophy", 14)} <b>${isDev ? "∞ (測試)" : Math.floor(st.points || 0)}</b> 分</div>
      </div>
      ${eqSkin
        ? `<button type="button" id="btn-unequip-skin" class="btn-mini">卸下造型</button>`
        : `<span class="party-count-chip">原裝備外觀</span>`}
    </div>
    <div class="muted center-note" style="margin-bottom:8px;">
      目前穿戴：<b>${eqNameHtml}</b> · 所有造型僅覆蓋 3D 外觀，<b>100% 保留原有頭盔／防彈衣／背包負重數值</b>
    </div>
    <div class="bag-cat-tabs h-scroll-tabs" style="margin-bottom:8px;flex-wrap:nowrap;overflow-x:auto;">
      <button type="button" class="style-pill ${activeSkinFilter === "all" ? "active" : ""}" data-skin-cat="all" style="flex-shrink:0;">${pxIconHtml("sparkle", 12)} 全部 (${SKINS_CATALOG.length})</button>
      <button type="button" class="style-pill ${activeSkinFilter === "cosmetic" ? "active" : ""}" data-skin-cat="cosmetic" style="flex-shrink:0;">${pxIconHtml("skin", 12)} 純外觀</button>
      <button type="button" class="style-pill ${activeSkinFilter === "tactical" ? "active" : ""}" data-skin-cat="tactical" style="flex-shrink:0;">${pxIconHtml("bolt", 12)} 戰術造型</button>
    </div>
    <div id="skin-shop-list" class="shop-list"></div>
  `;

  wrap.querySelector("#btn-unequip-skin")?.addEventListener("click", () => {
    if (st.inDungeon || st.customRoomId) {
      deps.showToast?.("副本、突圍與對戰房進行中禁止切換造型", 1800);
      return;
    }
    st.equippedSkin = "";
    deps.playTone?.("hit");
    deps.showToast?.("已卸下造型，恢復顯示原有防具與服飾外觀", 1600);
    renderSkinShop(deps);
    deps.updateHudDom?.();
    deps.syncSelf?.(true);
  });

  wrap.querySelectorAll("[data-skin-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeSkinFilter = btn.dataset.skinCat || "all";
      renderSkinShop(deps);
    });
  });

  const listEl = wrap.querySelector("#skin-shop-list");
  if (!listEl) return;

  filtered.forEach((sk) => {
    const owned = isDev || st.ownedSkins.includes(sk.id);
    const equipped = st.equippedSkin === sk.id;
    const canAfford = isDev || (st.points || 0) >= sk.pricePts;
    const v = sk.visual || {};
    const swHead = hexToCss(v.headCol, "#334155");
    const swVest = hexToCss(v.vestCol, "#1e293b");
    const swVisor = hexToCss(v.visorCol, "#38bdf8");

    const row = document.createElement("div");
    row.className = "shop-item";
    row.style.borderColor = equipped
      ? "rgba(46, 242, 184, 0.82)"
      : (sk.category === "tactical" ? "rgba(250, 204, 21, 0.45)" : "rgba(148, 163, 184, 0.25)");

    const perkHtml = sk.perkLabel
      ? `<div style="color:#fde047;font-size:11px;font-weight:700;margin-top:2px;">${escHtml(sk.perkLabel)}</div>`
      : "";

    let btnClass = "btn-mini accent";
    let btnHtml = isDev ? "免費穿戴" : `${pxIconHtml("trophy", 12)} ${sk.pricePts} 分`;
    if (equipped) {
      btnClass = "btn-mini";
      btnHtml = `${pxIconHtml("check", 12)} 穿戴中`;
    } else if (owned) {
      btnClass = "btn-mini gold";
      btnHtml = `${pxIconHtml("shirt", 12)} 穿戴`;
    } else if (!canAfford) {
      btnClass = "btn-mini accent cant-afford";
    }

    row.innerHTML = `
      <div class="shop-item-info">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <b style="color:${sk.rarityColor || "#fff"};">${pxIconHtml(iconKey(sk.icon, "skin"), 14)} ${escHtml(getSkinLocalizedName(sk))}</b>
          <span style="display:inline-flex;gap:3px;align-items:center;">
            <i style="width:9px;height:9px;border-radius:50%;background:${swHead};border:1px solid rgba(255,255,255,0.4);display:inline-block;"></i>
            <i style="width:9px;height:9px;border-radius:50%;background:${swVest};border:1px solid rgba(255,255,255,0.4);display:inline-block;"></i>
            <i style="width:9px;height:9px;border-radius:50%;background:${swVisor};border:1px solid rgba(255,255,255,0.4);display:inline-block;"></i>
          </span>
          <span class="muted" style="font-size:10px;">[${escHtml(sk.rarity)}]</span>
        </div>
        <div class="muted">${escHtml(getSkinLocalizedDesc(sk))}</div>
        ${perkHtml}
      </div>
      <button type="button" class="${btnClass} js-skin-act">${btnHtml}</button>
    `;

    row.querySelector(".js-skin-act")?.addEventListener("click", () => {
      if (st.inDungeon || st.customRoomId) {
        deps.showToast?.("副本、突圍與對戰房進行中禁止購買或切換造型", 1800);
        return;
      }
      if (equipped) {
        st.equippedSkin = "";
        deps.playTone?.("hit");
        deps.showToast?.(`已卸下【${getSkinLocalizedName(sk)}】`, 1500);
      } else if (owned) {
        st.equippedSkin = sk.id;
        deps.playTone?.("hit");
        deps.showToast?.(`已穿戴【${getSkinLocalizedName(sk)}】（3D 角色即時同步）`, 1800);
      } else {
        if ((st.points || 0) < sk.pricePts) {
          deps.showToast?.(`榮譽積分不足（需要 ${sk.pricePts} 分）`, 1500);
          return;
        }
        st.points -= sk.pricePts;
        if (!st.ownedSkins.includes(sk.id)) st.ownedSkins.push(sk.id);
        st.equippedSkin = sk.id;
        deps.captureAcLedger?.();
        deps.playTone?.("loot");
        deps.showToast?.(`已解鎖並穿戴【${getSkinLocalizedName(sk)}】！`, 2200);
      }
      renderSkinShop(deps);
      deps.updateHudDom?.();
      deps.syncSelf?.(true);
    });

    listEl.appendChild(row);
  });
}
