/**
 * GLOBAL AR HUNT V9.0 - Logistics, 75-Weapon Armory, Cloud Stash & Dual-Currency Store
 * 4大主分頁：1.隨身整裝 | 2.軍械工作台(實體配件) | 3.雲端倉庫(150~400格/60秒鎖) | 4.補給功勳站(CR/MP)
 */
(function (global) {
  "use strict";

  let getPlayerState = null;
  let onStateChanged = null;
  let activeTab = "loadout";
  let armoryCatFilter = "ar";
  let selectedArmoryWeaponId = null;
  let stashDirty = false;

  // =========================================================================
  // 1. 初始化與面板事件綁定
  // =========================================================================
  function init(options = {}) {
    getPlayerState = options.getPlayerState || (() => null);
    onStateChanged = options.onStateChanged || (() => {});

    const btnOpen = document.getElementById("btn-open-logistics");
    const btnClose = document.getElementById("btn-close-logistics");
    if (btnOpen) btnOpen.addEventListener("click", () => open("loadout"));
    if (btnClose) btnClose.addEventListener("click", close);

    document.querySelectorAll(".logistics-tabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchTab(btn.getAttribute("data-tab") || "loadout");
      });
    });

    global.addEventListener("gah:langchange", () => {
      if (isOpen()) renderActiveTab();
    });
  }

  function isOpen() {
    const modal = document.getElementById("logistics-modal");
    return Boolean(modal && !modal.classList.contains("hidden"));
  }

  function open(tab = "loadout") {
    const modal = document.getElementById("logistics-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    stashDirty = false;
    switchTab(tab);
  }

  function close() {
    const modal = document.getElementById("logistics-modal");
    if (modal) modal.classList.add("hidden");

    // Firebase 單次寫入優化：關閉後勤面板時若倉庫或裝備有異動，統一批次同步
    if (stashDirty) {
      stashDirty = false;
      notifyChange({ syncCloud: true });
    }
  }

  function switchTab(tab) {
    activeTab = tab;
    document.querySelectorAll(".logistics-tabs .tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === tab);
    });
    document.querySelectorAll(".logistics-body .tab-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `tab-${tab}`);
    });
    renderActiveTab();
  }

  function notifyChange(opts = {}) {
    updateCurrencyHeader();
    if (typeof onStateChanged === "function") {
      onStateChanged(opts);
    }
    if (isOpen()) renderActiveTab();
  }

  function updateCurrencyHeader() {
    const ps = getPlayerState();
    if (!ps) return;
    const crEl = document.getElementById("ui-cr-val");
    const mpEl = document.getElementById("ui-mp-val");
    if (crEl) crEl.textContent = Math.floor(ps.cr || 0).toLocaleString();
    if (mpEl) mpEl.textContent = Math.floor(ps.mp || 0).toLocaleString();
  }

  function renderActiveTab() {
    updateCurrencyHeader();
    if (activeTab === "loadout") renderLoadoutTab();
    else if (activeTab === "armory") renderArmoryTab();
    else if (activeTab === "stash") renderStashTab();
    else if (activeTab === "shop") renderShopTab();
  }

  // =========================================================================
  // 2. 共用背包 / 倉庫輔助邏輯
  // =========================================================================
  function getUsedBagSlots(ps) {
    return (ps.bag || []).reduce((sum, item) => sum + (item.slots || 1), 0);
  }

  function getStashCapacity(ps) {
    const cfg = global.STASH_CONFIG || { baseSlots: 150, upgrades: [] };
    const lv = ps.stashLevel || 1;
    const found = (cfg.upgrades || []).find((u) => u.level === lv);
    return found ? found.slots : cfg.baseSlots;
  }

  function countItemInBag(ps, itemId) {
    return (ps.bag || []).reduce((acc, it) => (it.id === itemId ? acc + (it.qty || 1) : acc), 0);
  }

  function consumeItemFromBag(ps, itemId, qty = 1) {
    if (countItemInBag(ps, itemId) < qty) return false;
    let remain = qty;
    for (let i = ps.bag.length - 1; i >= 0 && remain > 0; i--) {
      if (ps.bag[i].id !== itemId) continue;
      const have = ps.bag[i].qty || 1;
      if (have <= remain) {
        remain -= have;
        ps.bag.splice(i, 1);
      } else {
        ps.bag[i].qty = have - remain;
        remain = 0;
      }
    }
    return true;
  }

  function addItemToBag(ps, itemObj) {
    const bp = global.ItemDB.getBackpack(ps.backpackId || "bp_none");
    const supplyMeta = global.ItemDB.getSupply(itemObj.id);
    const maxStack = supplyMeta ? (supplyMeta.maxStack || 10) : 1;

    // 可堆疊補給品優先合併
    if (maxStack > 1 && itemObj.kind !== "looted_weapon") {
      const existing = (ps.bag || []).find((it) => it.id === itemObj.id && (it.qty || 1) < maxStack);
      if (existing) {
        existing.qty = Math.min(maxStack, (existing.qty || 1) + (itemObj.qty || 1));
        return true;
      }
    }

    if (getUsedBagSlots(ps) >= bp.slots) {
      global.Utils.showTacticalAlert("🎒 隨身背包格數已滿！", "", 1800);
      return false;
    }

    ps.bag.push(Object.assign({ qty: 1, slots: 1 }, itemObj));
    return true;
  }

  function isStashCurrentlyLocked() {
    const ps = getPlayerState();
    if (ps && ps.inPvpCombat) return true;
    if (global.DungeonSystem && global.DungeonSystem.isStashLocked()) return true;
    return false;
  }

  // =========================================================================
  // 3. 分頁一：隨身整裝 (#tab-loadout)
  // =========================================================================
  function renderLoadoutTab() {
    const container = document.getElementById("tab-loadout");
    const ps = getPlayerState();
    if (!container || !ps || !global.WeaponDB || !global.ItemDB) return;

    const Utils = global.Utils;
    const bp = global.ItemDB.getBackpack(ps.backpackId || "bp_none");
    const carry = Utils.calcTotalCarryWeight(ps);
    const usedSlots = getUsedBagSlots(ps);
    const plateMeta = ps.armorPlateId ? global.ItemDB.getArmor(ps.armorPlateId) : null;
    const helmMeta = ps.helmetId ? global.ItemDB.getArmor(ps.helmetId) : null;
    const locked = isStashCurrentlyLocked();

    const slotNames = ["1. 手槍專槽 (舉盾可用)", "2. 主武器 A", "3. 主武器 B"];
    let html = `
      <div class="item-card rarity-3" style="margin-bottom:10px;">
        <div class="item-card-title">🎒 ${Utils.getLocalizedName(bp.name)} · 格數 ${usedSlots}/${bp.slots} · 負重 ${carry.weight}/${carry.maxWeight}kg (${carry.pct}%)</div>
        <div class="item-card-meta">
          抗彈板：${plateMeta ? Utils.getLocalizedName(plateMeta.name) : "未裝備"} (${Math.round(ps.armor || 0)}/${ps.maxArmor || 0}) ｜
          頭盔：${helmMeta ? Utils.getLocalizedName(helmMeta.name) : "未裝備"} ｜
          防爆盾：${ps.hasShield ? `已配發 (${Math.round(ps.shieldHp || 0)}/300)` : "未解鎖 (250 MP)"}
        </div>
      </div>

      <div style="font-size:12px;font-weight:700;color:#fbbf24;margin:8px 0 6px;">🔫 出戰槍槽（不佔背包格數，撤離失敗自動歸位）</div>
      <div class="item-grid" style="margin-bottom:10px;">
    `;

    for (let i = 0; i < 3; i++) {
      const entry = (ps.loadout || [])[i];
      const wMeta = entry && entry.id ? global.WeaponDB.getWeapon(entry.id) : null;
      const stats = wMeta ? global.WeaponDB.calcStats(entry.id, entry.attachments || {}) : null;
      const attCount = entry && entry.attachments ? Object.keys(entry.attachments).length : 0;

      html += `
        <div class="item-card rarity-${wMeta ? wMeta.tier : 1}">
          <div class="item-card-title">${slotNames[i]}</div>
          <div class="item-card-meta">
            ${wMeta ? `${wMeta.id} ${Utils.getLocalizedName(wMeta.name)}<br>傷害 ${stats.dmg} · 重量 ${stats.weight}kg · 配件 ${attCount}` : "空槽位（請至軍械工作台裝配）"}
          </div>
          <div class="item-card-actions">
            <button type="button" class="btn-action-sm" data-goto-armory="${i}">${wMeta ? "更換/改槍" : "前往裝配"}</button>
          </div>
        </div>
      `;
    }

    html += `</div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 6px;">
        <span style="font-size:12px;font-weight:700;color:#22d3ee;">📦 隨身背包物資 (${usedSlots}/${bp.slots})</span>
        <button type="button" id="btn-sell-all-bag-loot" class="btn-action-sm">💰 一鍵出售戰利品</button>
      </div>
      <div class="item-grid">
    `;

    if (!ps.bag || ps.bag.length === 0) {
      html += `<div class="item-card" style="grid-column:1/-1;text-align:center;color:#9ca3af;">背包目前是空的</div>`;
    } else {
      ps.bag.forEach((item, idx) => {
        const isLootedGun = item.kind === "looted_weapon";
        const meta = isLootedGun
          ? global.WeaponDB.getWeapon(item.id)
          : (global.ItemDB.getAnyItem(item.id) || global.WeaponDB.getAttachment(item.id));
        const tier = meta ? (meta.tier || 1) : 1;
        const name = meta ? Utils.getLocalizedName(meta.name) : item.id;
        const qty = item.qty || 1;
        const sellPrice = meta && meta.sellCR ? meta.sellCR * qty : (isLootedGun && meta ? Math.round((meta.priceCR || 1200) * 0.45) : 0);

        html += `
          <div class="item-card rarity-${tier}">
            <div class="item-card-title">${isLootedGun ? "🔫[局內] " : ""}${name} ${qty > 1 ? `x${qty}` : ""}</div>
            <div class="item-card-meta">重量 ${meta && meta.weight ? (meta.weight * qty).toFixed(2) : "0.2"}kg ${sellPrice ? `· 估值 ${sellPrice} CR` : ""}</div>
            <div class="item-card-actions">
              ${sellPrice > 0 ? `<button type="button" class="btn-action-sm" data-sell-bag="${idx}">售出</button>` : ""}
              ${!locked ? `<button type="button" class="btn-action-sm" data-to-stash="${idx}">存倉</button>` : ""}
              <button type="button" class="btn-danger-sm" data-drop-bag="${idx}">丟棄</button>
            </div>
          </div>
        `;
      });
    }

    html += `</div>`;
    container.innerHTML = html;

    // 綁定分頁一按鈕
    container.querySelectorAll("[data-goto-armory]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const slotIdx = Number(btn.getAttribute("data-goto-armory"));
        armoryCatFilter = slotIdx === 0 ? "pistol" : "ar";
        switchTab("armory");
      });
    });

    const btnSellAll = document.getElementById("btn-sell-all-bag-loot");
    if (btnSellAll) {
      btnSellAll.addEventListener("click", () => {
        const gained = sellAllLootInBag(ps, 1.0);
        Utils.showTacticalAlert(gained > 0 ? `💰 已出售背包戰利品，獲得 +${gained} CR` : "背包內沒有可出售的戰利品", "flank-bonus", 1800);
        if (gained > 0) {
          stashDirty = true;
          notifyChange();
        }
      });
    }

    container.querySelectorAll("[data-sell-bag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-sell-bag"));
        const item = ps.bag[idx];
        if (!item) return;
        const isGun = item.kind === "looted_weapon";
        const meta = isGun ? global.WeaponDB.getWeapon(item.id) : global.ItemDB.getAnyItem(item.id);
        const val = isGun && meta ? Math.round((meta.priceCR || 1200) * 0.45) : (meta && meta.sellCR ? meta.sellCR * (item.qty || 1) : 0);
        ps.cr = (ps.cr || 0) + val;
        ps.bag.splice(idx, 1);
        stashDirty = true;
        Utils.showTacticalAlert(`💰 售出獲得 +${val} CR`, "flank-bonus", 1400);
        notifyChange();
      });
    });

    container.querySelectorAll("[data-to-stash]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-to-stash"));
        moveBagToStash(ps, idx);
      });
    });

    container.querySelectorAll("[data-drop-bag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-drop-bag"));
        ps.bag.splice(idx, 1);
        stashDirty = true;
        notifyChange();
      });
    });
  }

  function sellAllLootInBag(ps, bonusMult = 1.0) {
    let gained = 0;
    for (let i = ps.bag.length - 1; i >= 0; i--) {
      const it = ps.bag[i];
      const lootMeta = global.ItemDB.getLoot(it.id);
      if (lootMeta) {
        gained += Math.round(lootMeta.sellCR * (it.qty || 1) * bonusMult);
        ps.bag.splice(i, 1);
      }
    }
    if (gained > 0) {
      ps.cr = (ps.cr || 0) + gained;
    }
    return gained;
  }

  // =========================================================================
  // 4. 分頁二：軍械工作台 (#tab-armory) - 75 槍械、打造與實體配件改裝
  // =========================================================================
  function renderArmoryTab() {
    const container = document.getElementById("tab-armory");
    const ps = getPlayerState();
    if (!container || !ps || !global.WeaponDB) return;

    const Utils = global.Utils;
    const isDev = Boolean(ps.devMode);
    const ownedWeapons = ps.ownedWeapons || [];
    const ownedAtts = ps.ownedAttachments || [];
    const weaponConfigs = ps.weaponConfigs || {};
    const stonesHave = countItemInBag(ps, "tech_stone") + (ps.stash || []).reduce((s, it) => (it.id === "tech_stone" ? s + (it.qty || 1) : s), 0);

    // 9 大槍械分類切換列
    let catHtml = `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px;">`;
    Object.values(global.WEAPON_CATEGORIES).forEach((cat) => {
      const active = cat.id === armoryCatFilter ? "active" : "";
      catHtml += `<button type="button" class="pill-btn ${active}" style="padding:5px 8px;font-size:11px;" data-armory-cat="${cat.id}">${Utils.getLocalizedName(cat.name)}</button>`;
    });
    catHtml += `</div>`;

    // 若已選定某把已擁有槍械，頂部顯示「實體配件改裝工作台」
    let modHtml = "";
    if (selectedArmoryWeaponId) {
      const wMeta = global.WeaponDB.getWeapon(selectedArmoryWeaponId);
      const isOwned = isDev || ownedWeapons.includes(selectedArmoryWeaponId);
      if (wMeta && isOwned) {
        const cfg = weaponConfigs[wMeta.id] || {};
        const stats = global.WeaponDB.calcStats(wMeta.id, cfg);
        modHtml += `
          <div class="item-card rarity-${wMeta.tier}" style="margin-bottom:10px;border-color:#22d3ee;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="item-card-title">🔧 實體改槍台：${wMeta.id} ${Utils.getLocalizedName(wMeta.name)}</div>
              <button type="button" class="btn-tiny" id="btn-close-modbench">收合</button>
            </div>
            <div class="item-card-meta">
              傷害 ${stats.dmg} ｜ 射速 ${stats.rpm} ｜ 彈匣 ${stats.mag} ｜ 散布 ${stats.spread}° ｜ 倍率 ${stats.zoom}x ｜ 重量 ${stats.weight}kg ${stats.silenced ? "｜🔇消音" : ""}
            </div>
            <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-top:6px;">
        `;
        wMeta.attachSlots.forEach((slot) => {
          const candidates = global.ATTACHMENTS_DATA.filter((a) => a.slot === slot && (isDev || ownedAtts.includes(a.id)));
          const currentAttId = cfg[slot] || "";
          modHtml += `
            <label style="font-size:11px;color:#9ca3af;display:flex;flex-direction:column;gap:3px;">
              <span>${slot.toUpperCase()} 槽位</span>
              <select class="tac-select" data-mod-weapon="${wMeta.id}" data-mod-slot="${slot}">
                <option value="">-- 原廠無配件 --</option>
                ${candidates.map((a) => `<option value="${a.id}" ${a.id === currentAttId ? "selected" : ""}>${Utils.getLocalizedName(a.name)}</option>`).join("")}
              </select>
            </label>
          `;
        });
        modHtml += `</div></div>`;
      }
    }

    const list = global.WeaponDB.getByCategory(armoryCatFilter);
    let gridHtml = `<div style="font-size:11px;color:#9ca3af;margin-bottom:6px;">持有技術祕石：💎 ${stonesHave} ${isDev ? "｜🛠️ Chen 測試模式：全 75 槍與全配件已免費解鎖" : ""}</div><div class="item-grid">`;

    list.forEach((w) => {
      const isOwned = isDev || ownedWeapons.includes(w.id);
      const cfg = weaponConfigs[w.id] || {};
      const stats = global.WeaponDB.calcStats(w.id, cfg);
      const isSidearm = w.slot === "sidearm";

      gridHtml += `
        <div class="item-card rarity-${w.tier}">
          <div class="item-card-title">${w.id} ${Utils.getLocalizedName(w.name)}</div>
          <div class="item-card-meta">
            傷 ${stats.dmg} · 速 ${stats.rpm} · 匣 ${stats.mag} · ${w.ammo.toUpperCase()} · ${stats.weight}kg
            ${w.craftStone > 0 && !isOwned ? `<br>需 💎 技術祕石 x${w.craftStone}` : ""}
          </div>
          <div class="item-card-actions" style="flex-wrap:wrap;">
            ${isOwned ? (
              isSidearm
                ? `<button type="button" class="btn-action-sm" data-equip-w="${w.id}" data-slot="0">裝配手槍槽</button>`
                : `<button type="button" class="btn-action-sm" data-equip-w="${w.id}" data-slot="1">主武A</button>
                   <button type="button" class="btn-action-sm" data-equip-w="${w.id}" data-slot="2">主武B</button>`
            ) + `<button type="button" class="btn-tiny" data-open-mod="${w.id}">改配件</button>`
              : `<button type="button" class="btn-action-sm" data-buy-w="${w.id}">${w.craftStone > 0 ? "打造" : "購買"} ${w.priceCR} CR</button>`
            }
          </div>
        </div>
      `;
    });

    gridHtml += `</div>`;
    container.innerHTML = catHtml + modHtml + gridHtml;

    // 綁定分類、改槍台、購買與裝配事件
    container.querySelectorAll("[data-armory-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        armoryCatFilter = btn.getAttribute("data-armory-cat");
        renderArmoryTab();
      });
    });

    const btnCloseMod = document.getElementById("btn-close-modbench");
    if (btnCloseMod) {
      btnCloseMod.addEventListener("click", () => {
        selectedArmoryWeaponId = null;
        renderArmoryTab();
      });
    }

    container.querySelectorAll("[data-open-mod]").forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedArmoryWeaponId = btn.getAttribute("data-open-mod");
        renderArmoryTab();
      });
    });

    container.querySelectorAll("[data-mod-weapon]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const wid = sel.getAttribute("data-mod-weapon");
        const slot = sel.getAttribute("data-mod-slot");
        const val = sel.value;
        if (!ps.weaponConfigs) ps.weaponConfigs = {};
        if (!ps.weaponConfigs[wid]) ps.weaponConfigs[wid] = {};
        if (val) ps.weaponConfigs[wid][slot] = val;
        else delete ps.weaponConfigs[wid][slot];

        // 同步更新目前出戰槽位裡的同款槍配件
        (ps.loadout || []).forEach((entry) => {
          if (entry && entry.id === wid) {
            entry.attachments = Object.assign({}, ps.weaponConfigs[wid]);
          }
        });
        stashDirty = true;
        notifyChange();
      });
    });

    container.querySelectorAll("[data-equip-w]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wid = btn.getAttribute("data-equip-w");
        const slotIdx = Number(btn.getAttribute("data-slot"));
        const cfg = (ps.weaponConfigs && ps.weaponConfigs[wid]) ? Object.assign({}, ps.weaponConfigs[wid]) : {};
        const stats = global.WeaponDB.calcStats(wid, cfg);
        ps.loadout[slotIdx] = { id: wid, attachments: cfg, magAmmo: stats.mag };
        stashDirty = true;
        Utils.showTacticalAlert(`🔫 已裝配 ${wid} 至槽位 ${slotIdx + 1}`, "flank-bonus", 1400);
        notifyChange();
      });
    });

    container.querySelectorAll("[data-buy-w]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const wid = btn.getAttribute("data-buy-w");
        const w = global.WeaponDB.getWeapon(wid);
        if (!w) return;
        if ((ps.cr || 0) < w.priceCR) {
          Utils.showTacticalAlert("CR 戰術信用點不足", "", 1600);
          return;
        }
        if (w.craftStone > 0) {
          if (!consumeStoneFromBagOrStash(ps, w.craftStone)) {
            Utils.showTacticalAlert(`技術祕石不足（需要 ${w.craftStone} 顆）`, "", 1800);
            return;
          }
        }
        ps.cr -= w.priceCR;
        if (!ps.ownedWeapons.includes(wid)) ps.ownedWeapons.push(wid);
        stashDirty = true;
        Utils.showTacticalAlert(`✅ 已解鎖軍械：${Utils.getLocalizedName(w.name)}`, "flank-bonus", 1800);
        notifyChange();
      });
    });
  }

  function consumeStoneFromBagOrStash(ps, need) {
    let have = countItemInBag(ps, "tech_stone");
    const stashStones = (ps.stash || []).reduce((s, it) => (it.id === "tech_stone" ? s + (it.qty || 1) : s), 0);
    if (have + stashStones < need) return false;

    const fromBag = Math.min(have, need);
    if (fromBag > 0) consumeItemFromBag(ps, "tech_stone", fromBag);

    let remain = need - fromBag;
    for (let i = (ps.stash || []).length - 1; i >= 0 && remain > 0; i--) {
      if (ps.stash[i].id !== "tech_stone") continue;
      const qty = ps.stash[i].qty || 1;
      if (qty <= remain) {
        remain -= qty;
        ps.stash.splice(i, 1);
      } else {
        ps.stash[i].qty = qty - remain;
        remain = 0;
      }
    }
    return true;
  }

  // =========================================================================
  // 5. 分頁三：雲端倉庫 (#tab-stash) - 150~400 格，戰鬥與結束後 60 秒嚴格鎖定
  // =========================================================================
  function renderStashTab() {
    const banner = document.getElementById("stash-lock-banner");
    const content = document.getElementById("stash-grid-content");
    const ps = getPlayerState();
    if (!content || !ps || !global.ItemDB) return;

    const Utils = global.Utils;
    const locked = isStashCurrentlyLocked();
    const remainSec = global.DungeonSystem ? global.DungeonSystem.getStashLockRemainingSec() : 0;

    if (banner) {
      banner.classList.toggle("hidden", !locked);
      if (locked) {
        banner.textContent = `🔒 副本／PVP 戰鬥中或結束後冷卻期間鎖定雲端倉庫（剩餘 ${remainSec} 秒）`;
      }
    }

    const cap = getStashCapacity(ps);
    const used = (ps.stash || []).length;
    const nextUpgrade = (global.STASH_CONFIG.upgrades || []).find((u) => u.level === (ps.stashLevel || 1) + 1);

    let html = `
      <div class="item-card rarity-3" style="margin-bottom:10px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div>
            <div class="item-card-title">🗄️ 雲端安全倉庫：${used} / ${cap} 格</div>
            <div class="item-card-meta">僅限安全區存取，撤離失敗時倉庫物資 100% 保留</div>
          </div>
          ${nextUpgrade ? `<button type="button" id="btn-upgrade-stash" class="btn-action-sm" ${locked ? "disabled" : ""}>擴充至 ${nextUpgrade.slots}格 (${nextUpgrade.costCR} CR${nextUpgrade.costMP ? ` + ${nextUpgrade.costMP} MP` : ""})</button>` : `<span style="font-size:11px;color:#4ade80;">已達最大 400 格</span>`}
        </div>
      </div>
      <div class="item-grid">
    `;

    if (!ps.stash || ps.stash.length === 0) {
      html += `<div class="item-card" style="grid-column:1/-1;text-align:center;color:#9ca3af;">雲端倉庫目前沒有存放物資</div>`;
    } else {
      ps.stash.forEach((item, idx) => {
        const meta = global.ItemDB.getAnyItem(item.id) || global.WeaponDB.getWeapon(item.id);
        const name = meta ? Utils.getLocalizedName(meta.name) : item.id;
        const tier = meta ? (meta.tier || 1) : 1;
        const qty = item.qty || 1;
        html += `
          <div class="item-card rarity-${tier}">
            <div class="item-card-title">${name} ${qty > 1 ? `x${qty}` : ""}</div>
            <div class="item-card-meta">${meta && meta.sellCR ? `估值 ${meta.sellCR * qty} CR` : "安全儲存中"}</div>
            <div class="item-card-actions">
              <button type="button" class="btn-action-sm" data-from-stash="${idx}" ${locked ? "disabled" : ""}>取出至背包</button>
            </div>
          </div>
        `;
      });
    }

    html += `</div>`;
    content.innerHTML = html;

    const btnUp = document.getElementById("btn-upgrade-stash");
    if (btnUp && nextUpgrade && !locked) {
      btnUp.addEventListener("click", () => {
        if ((ps.cr || 0) < nextUpgrade.costCR || (ps.mp || 0) < nextUpgrade.costMP) {
          Utils.showTacticalAlert("CR 或 MP 不足，無法擴充倉庫", "", 1800);
          return;
        }
        ps.cr -= nextUpgrade.costCR;
        ps.mp -= nextUpgrade.costMP;
        ps.stashLevel = nextUpgrade.level;
        stashDirty = true;
        Utils.showTacticalAlert(`🗄️ 雲端倉庫已擴充至 ${nextUpgrade.slots} 格！`, "flank-bonus", 2000);
        notifyChange();
      });
    }

    if (!locked) {
      content.querySelectorAll("[data-from-stash]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-from-stash"));
          moveStashToBag(ps, idx);
        });
      });
    }
  }

  function moveBagToStash(ps, bagIdx) {
    if (isStashCurrentlyLocked()) {
      global.Utils.showTacticalAlert("🔒 戰鬥鎖定期間無法存取雲端倉庫", "", 1800);
      return;
    }
    const cap = getStashCapacity(ps);
    if ((ps.stash || []).length >= cap) {
      global.Utils.showTacticalAlert("🗄️ 雲端倉庫格數已滿！", "", 1800);
      return;
    }
    const [item] = ps.bag.splice(bagIdx, 1);
    if (item) {
      ps.stash.push(item);
      stashDirty = true;
      notifyChange();
    }
  }

  function moveStashToBag(ps, stashIdx) {
    if (isStashCurrentlyLocked()) return;
    const item = ps.stash[stashIdx];
    if (!item) return;
    if (addItemToBag(ps, Object.assign({}, item))) {
      ps.stash.splice(stashIdx, 1);
      stashDirty = true;
      notifyChange();
    }
  }

  // =========================================================================
  // 6. 分頁四：補給功勳站 (#tab-shop) - 雙貨幣 CR / MP 與 250 MP 防爆盾
  // =========================================================================
  function renderShopTab() {
    const container = document.getElementById("tab-shop");
    const ps = getPlayerState();
    if (!container || !ps || !global.ItemDB || !global.WeaponDB) return;

    const Utils = global.Utils;
    let html = `
      <div style="font-size:12px;font-weight:700;color:#22d3ee;margin-bottom:6px;">🎖️ 特勤功勳專區 (MP 兌換)</div>
      <div class="item-grid" style="margin-bottom:12px;">
        <div class="item-card rarity-5">
          <div class="item-card-title">🛡️ 特勤防爆盾牌</div>
          <div class="item-card-meta">主動舉盾擋正面彈道（耐久300／配手槍）</div>
          <div class="item-card-actions">
            ${ps.hasShield
              ? `<span style="font-size:11px;color:#4ade80;">已永久配發</span>`
              : `<button type="button" class="btn-action-sm" data-buy-shield="1">250 MP 兌換</button>`}
          </div>
        </div>
        <div class="item-card rarity-4">
          <div class="item-card-title">💎 技術祕石 x1</div>
          <div class="item-card-meta">打造 T3/T4 頂級槍械核心材料</div>
          <div class="item-card-actions">
            <button type="button" class="btn-action-sm" data-buy-mp-item="tech_stone" data-cost="30">30 MP 兌換</button>
          </div>
        </div>
      </div>

      <div style="font-size:12px;font-weight:700;color:#fbbf24;margin-bottom:6px;">💉 戰術藥劑與防護插板 (CR)</div>
      <div class="item-grid" style="margin-bottom:12px;">
    `;

    ["med_stim", "sedative", "adrenaline", "armor_plate"].forEach((id) => {
      const s = global.ItemDB.getSupply(id);
      if (!s) return;
      html += `
        <div class="item-card rarity-${s.tier}">
          <div class="item-card-title">${Utils.getLocalizedName(s.name)}</div>
          <div class="item-card-meta">${Utils.getLocalizedName(s.desc)} · ${s.weight}kg</div>
          <div class="item-card-actions">
            <button type="button" class="btn-action-sm" data-buy-supply="${s.id}">${s.priceCR} CR</button>
          </div>
        </div>
      `;
    });

    html += `</div>
      <div style="font-size:12px;font-weight:700;color:#fbbf24;margin-bottom:6px;">🛡️ 軀幹抗彈板、頭盔與四階負重背包</div>
      <div class="item-grid" style="margin-bottom:12px;">
    `;

    ["plate_lv1", "plate_lv2", "helmet_lv1", "helmet_lv2"].forEach((id) => {
      const ar = global.ItemDB.getArmor(id);
      if (!ar) return;
      const isEquipped = ps.armorPlateId === id || ps.helmetId === id;
      html += `
        <div class="item-card rarity-${ar.tier}">
          <div class="item-card-title">${Utils.getLocalizedName(ar.name)}</div>
          <div class="item-card-meta">耐久 ${ar.maxDurability} · 吸傷 ${Math.round(ar.absorbRate * 100)}% · ${ar.weight}kg</div>
          <div class="item-card-actions">
            <button type="button" class="btn-action-sm" data-buy-armor="${ar.id}">
              ${isEquipped ? "補滿/重購" : "裝備"} ${ar.priceCR} CR${ar.priceMP ? ` + ${ar.priceMP} MP` : ""}
            </button>
          </div>
        </div>
      `;
    });

    global.BACKPACKS_DATA.filter((bp) => bp.tier > 0).forEach((bp) => {
      const isCur = ps.backpackId === bp.id;
      html += `
        <div class="item-card rarity-${bp.tier + 1}">
          <div class="item-card-title">🎒 ${Utils.getLocalizedName(bp.name)}</div>
          <div class="item-card-meta">${bp.slots} 格 · 負重上限 ${bp.maxWeight}kg</div>
          <div class="item-card-actions">
            ${isCur
              ? `<span style="font-size:11px;color:#4ade80;">目前裝備中</span>`
              : `<button type="button" class="btn-action-sm" data-buy-bp="${bp.id}">${bp.priceCR} CR${bp.priceMP ? ` + ${bp.priceMP} MP` : ""}</button>`}
          </div>
        </div>
      `;
    });

    html += `</div>
      <div style="font-size:12px;font-weight:700;color:#fbbf24;margin-bottom:6px;">📦 六大彈藥箱補給 (CR)</div>
      <div class="item-grid" style="margin-bottom:12px;">
    `;

    Object.values(global.AMMO_DATA).forEach((am) => {
      const cur = (ps.ammo && ps.ammo[am.id]) || 0;
      html += `
        <div class="item-card rarity-2">
          <div class="item-card-title">${Utils.getLocalizedName(am.name)} (+${am.packSize}發)</div>
          <div class="item-card-meta">現有 ${cur} 發 · 穿甲 ${Math.round(am.armorPen * 100)}%</div>
          <div class="item-card-actions">
            <button type="button" class="btn-action-sm" data-buy-ammo="${am.id}">${am.priceCR} CR</button>
          </div>
        </div>
      `;
    });

    html += `</div>
      <div style="font-size:12px;font-weight:700;color:#fbbf24;margin-bottom:6px;">🔧 實體槍械配件商店 (CR)</div>
      <div class="item-grid">
    `;

    global.ATTACHMENTS_DATA.forEach((att) => {
      const owned = Boolean(ps.devMode) || (ps.ownedAttachments || []).includes(att.id);
      html += `
        <div class="item-card rarity-${att.tier}">
          <div class="item-card-title">${Utils.getLocalizedName(att.name)}</div>
          <div class="item-card-meta">槽位 ${att.slot.toUpperCase()} · ${att.weight >= 0 ? "+" : ""}${att.weight}kg</div>
          <div class="item-card-actions">
            ${owned
              ? `<span style="font-size:11px;color:#4ade80;">已解鎖</span>`
              : `<button type="button" class="btn-action-sm" data-buy-att="${att.id}">${att.priceCR} CR</button>`}
          </div>
        </div>
      `;
    });

    html += `</div>`;
    container.innerHTML = html;

    // --- 綁定購買事件 ---
    const btnShield = container.querySelector("[data-buy-shield]");
    if (btnShield) {
      btnShield.addEventListener("click", () => {
        if ((ps.mp || 0) < 250) {
          Utils.showTacticalAlert("特勤功勳不足（需要 250 MP）", "", 1800);
          return;
        }
        ps.mp -= 250;
        ps.hasShield = true;
        ps.shieldHp = 300;
        stashDirty = true;
        Utils.showTacticalAlert("🛡️ 已兌換特勤防爆盾牌！戰鬥中點擊左下角可舉盾防禦", "flank-bonus", 2400);
        notifyChange();
      });
    }

    container.querySelectorAll("[data-buy-mp-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-buy-mp-item");
        const cost = Number(btn.getAttribute("data-cost") || 30);
        if ((ps.mp || 0) < cost) {
          Utils.showTacticalAlert("特勤功勳 MP 不足", "", 1600);
          return;
        }
        if (addItemToBag(ps, { id, qty: 1 })) {
          ps.mp -= cost;
          stashDirty = true;
          Utils.showTacticalAlert("✅ 功勳兌換成功", "flank-bonus", 1400);
          notifyChange();
        }
      });
    });

    container.querySelectorAll("[data-buy-supply]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = global.ItemDB.getSupply(btn.getAttribute("data-buy-supply"));
        if (!s) return;
        if ((ps.cr || 0) < s.priceCR) {
          Utils.showTacticalAlert("CR 戰術信用點不足", "", 1500);
          return;
        }
        if (addItemToBag(ps, { id: s.id, qty: 1 })) {
          ps.cr -= s.priceCR;
          stashDirty = true;
          notifyChange();
        }
      });
    });

    container.querySelectorAll("[data-buy-armor]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ar = global.ItemDB.getArmor(btn.getAttribute("data-buy-armor"));
        if (!ar) return;
        if ((ps.cr || 0) < ar.priceCR || (ps.mp || 0) < (ar.priceMP || 0)) {
          Utils.showTacticalAlert("CR 或 MP 不足", "", 1500);
          return;
        }
        ps.cr -= ar.priceCR;
        ps.mp -= (ar.priceMP || 0);
        if (ar.type === "armor_plate") {
          ps.armorPlateId = ar.id;
          ps.armor = ar.maxDurability;
          ps.maxArmor = ar.maxDurability;
        } else if (ar.type === "helmet") {
          ps.helmetId = ar.id;
          ps.helmetArmor = ar.maxDurability;
        }
        stashDirty = true;
        Utils.showTacticalAlert(`🛡️ 已裝備 ${Utils.getLocalizedName(ar.name)}`, "flank-bonus", 1600);
        notifyChange();
      });
    });

    container.querySelectorAll("[data-buy-bp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bp = global.ItemDB.getBackpack(btn.getAttribute("data-buy-bp"));
        if (!bp) return;
        if ((ps.cr || 0) < bp.priceCR || (ps.mp || 0) < (bp.priceMP || 0)) {
          Utils.showTacticalAlert("CR 或 MP 不足", "", 1500);
          return;
        }
        ps.cr -= bp.priceCR;
        ps.mp -= (bp.priceMP || 0);
        ps.backpackId = bp.id;
        stashDirty = true;
        Utils.showTacticalAlert(`🎒 已升級為 ${Utils.getLocalizedName(bp.name)}`, "flank-bonus", 1800);
        notifyChange();
      });
    });

    container.querySelectorAll("[data-buy-ammo]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const am = global.WeaponDB.getAmmo(btn.getAttribute("data-buy-ammo"));
        if (!am) return;
        if ((ps.cr || 0) < am.priceCR) {
          Utils.showTacticalAlert("CR 戰術信用點不足", "", 1500);
          return;
        }
        ps.cr -= am.priceCR;
        if (!ps.ammo) ps.ammo = {};
        ps.ammo[am.id] = (ps.ammo[am.id] || 0) + am.packSize;
        stashDirty = true;
        notifyChange();
      });
    });

    container.querySelectorAll("[data-buy-att]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const att = global.WeaponDB.getAttachment(btn.getAttribute("data-buy-att"));
        if (!att) return;
        if ((ps.cr || 0) < att.priceCR) {
          Utils.showTacticalAlert("CR 戰術信用點不足", "", 1500);
          return;
        }
        ps.cr -= att.priceCR;
        if (!ps.ownedAttachments.includes(att.id)) ps.ownedAttachments.push(att.id);
        stashDirty = true;
        Utils.showTacticalAlert(`🔧 已解鎖配件：${Utils.getLocalizedName(att.name)}`, "flank-bonus", 1600);
        notifyChange();
      });
    });
  }

  // 掛載至全域 window.ShopSystem 與 window.Shop
  const api = {
    init,
    open,
    close,
    isOpen,
    switchTab,
    renderActiveTab,
    addItemToBag,
    consumeItemFromBag,
    countItemInBag,
    sellAllLootInBag,
    getUsedBagSlots
  };

  global.ShopSystem = api;
  global.Shop = api;
})(window);
