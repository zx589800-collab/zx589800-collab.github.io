/**
 * GLOBAL AR HUNT V9.6 - Weapons, Ammo & Attachments Database
 * 75 支槍械（9大類、4階級）| 7大彈藥（40mm榴彈與火箭分離）| 7大實體配件 | 三語支援 (zh/en/ja)
 */
(function (global) {
  "use strict";

  const WEAPONS_DATA_VERSION = "9.6";

  // =========================================================================
  // 1. 槍械分類定義（9 大類：對齊 V9.6 基礎射程與初始倍鏡）
  // =========================================================================
  const WEAPON_CATEGORIES = {
    pistol:   { id: "pistol",   slot: "sidearm", shieldOk: true,  range: 90,   defaultScopes: [1],    name: { zh: "手槍",       en: "Pistol",         ja: "ハンドガン" } },
    smg:      { id: "smg",      slot: "primary", shieldOk: false, range: 180,  defaultScopes: [1],    name: { zh: "衝鋒槍",     en: "SMG",            ja: "サブマシンガン" } },
    ar:       { id: "ar",       slot: "primary", shieldOk: false, range: 420,  defaultScopes: [1],    name: { zh: "突擊步槍",   en: "Assault Rifle",  ja: "アサルトライフル" } },
    br:       { id: "br",       slot: "primary", shieldOk: false, range: 520,  defaultScopes: [1],    name: { zh: "戰鬥步槍",   en: "Battle Rifle",   ja: "バトルライフル" } },
    shotgun:  { id: "shotgun",  slot: "primary", shieldOk: false, range: 65,   defaultScopes: [1],    name: { zh: "霰彈槍",     en: "Shotgun",        ja: "ショットガン" } },
    dmr:      { id: "dmr",      slot: "primary", shieldOk: false, range: 720,  defaultScopes: [1, 2], name: { zh: "精準射手",   en: "DMR",            ja: "マークスマン" } },
    sniper:   { id: "sniper",   slot: "primary", shieldOk: false, range: 1000, defaultScopes: [1, 4], name: { zh: "狙擊步槍",   en: "Sniper Rifle",   ja: "スナイパー" } },
    lmg:      { id: "lmg",      slot: "primary", shieldOk: false, range: 450,  defaultScopes: [1],    name: { zh: "輕機槍",     en: "LMG",            ja: "軽機関銃" } },
    launcher: { id: "launcher", slot: "primary", shieldOk: false, range: 300,  defaultScopes: [1],    name: { zh: "反裝甲重武", en: "Launcher",       ja: "ランチャー" } }
  };

  // =========================================================================
  // 2. 七大彈藥資料庫（40mm 榴彈與反裝甲火箭獨立分開）
  // =========================================================================
  const AMMO_DATA = {
    "9mm": {
      id: "9mm",
      name: { zh: "9mm 戰術彈", en: "9x19mm Tactical", ja: "9mm タクティカル弾" },
      packSize: 30,
      priceCR: 120,
      weightPerRound: 0.012,
      armorPen: 0.28,
      vehicleDmgMult: 0.15
    },
    "556": {
      id: "556",
      name: { zh: "5.56mm NATO 彈", en: "5.56x45mm NATO", ja: "5.56mm NATO弾" },
      packSize: 30,
      priceCR: 240,
      weightPerRound: 0.018,
      armorPen: 0.52,
      vehicleDmgMult: 0.35
    },
    "762": {
      id: "762",
      name: { zh: "7.62mm 重型穿甲彈", en: "7.62mm Heavy AP", ja: "7.62mm 徹甲弾" },
      packSize: 20,
      priceCR: 320,
      weightPerRound: 0.026,
      armorPen: 0.72,
      vehicleDmgMult: 0.55
    },
    "12g": {
      id: "12g",
      name: { zh: "12G 獨頭／鹿彈", en: "12 Gauge Buck/Slug", ja: "12ゲージ散弾" },
      packSize: 12,
      priceCR: 180,
      weightPerRound: 0.045,
      armorPen: 0.35,
      vehicleDmgMult: 0.25
    },
    "338": {
      id: "338",
      name: { zh: ".338 狙擊穿甲彈", en: ".338 Lapua AP", ja: ".338 狙撃徹甲弾" },
      packSize: 10,
      priceCR: 450,
      weightPerRound: 0.048,
      armorPen: 0.92,
      vehicleDmgMult: 0.85
    },
    "40mm": {
      id: "40mm",
      name: { zh: "40mm 高爆榴彈", en: "40mm HE Grenade", ja: "40mm 榴弾" },
      packSize: 3,
      priceCR: 420,
      weightPerRound: 0.30,
      armorPen: 0.85,
      vehicleDmgMult: 1.65
    },
    "rocket": {
      id: "rocket",
      name: { zh: "高爆反裝甲火箭彈", en: "HEAT Anti-Armor", ja: "対戦車ロケット弾" },
      packSize: 1,
      priceCR: 600,
      weightPerRound: 1.8,
      armorPen: 1.0,
      vehicleDmgMult: 2.5
    }
  };

  // =========================================================================
  // 3. 七大實體配件資料庫（直接影響紙娃娃外觀與實戰數值）
  // 類別：optic / muzzle / grip / mag / stock / laser / barrel
  // =========================================================================
  const ATTACHMENTS_DATA = [
    // --- 瞄準鏡 (optic) ---
    { id: "opt_rds",   slot: "optic",  tier: 1, name: { zh: "紅點瞄準鏡",     en: "Red Dot Sight",    ja: "レッドドット" },       weight: 0.15, priceCR: 600,  visualTag: "optic_rds",   mods: { zoom: 1.25, spreadMult: 0.92 } },
    { id: "opt_holo",  slot: "optic",  tier: 2, name: { zh: "全息戰術鏡",     en: "Holographic",      ja: "ホロサイト" },         weight: 0.22, priceCR: 1100, visualTag: "optic_holo",  mods: { zoom: 1.5,  spreadMult: 0.88, recoilMult: 0.96 } },
    { id: "opt_2x",    slot: "optic",  tier: 2, name: { zh: "2x 戰術倍率鏡",  en: "2x Tactical",      ja: "2倍スコープ" },        weight: 0.28, priceCR: 1500, visualTag: "optic_2x",    mods: { zoom: 2.0,  spreadMult: 0.84 } },
    { id: "opt_4x",    slot: "optic",  tier: 3, name: { zh: "4x ACOG 光學鏡", en: "4x ACOG Optic",    ja: "4倍ACOG" },            weight: 0.42, priceCR: 2800, visualTag: "optic_4x",    mods: { zoom: 4.0,  spreadMult: 0.76, rangeMult: 1.15 } },
    { id: "opt_8x",    slot: "optic",  tier: 4, name: { zh: "8x 遠距狙擊鏡",  en: "8x Sniper Scope",  ja: "8倍狙撃スコープ" },    weight: 0.65, priceCR: 5200, visualTag: "optic_8x",    mods: { zoom: 8.0,  spreadMult: 0.65, rangeMult: 1.30 } },

    // --- 槍口 (muzzle) ---
    { id: "muz_fh",    slot: "muzzle", tier: 1, name: { zh: "戰術防火帽",     en: "Flash Hider",      ja: "フラッシュハイダー" }, weight: 0.10, priceCR: 500,  visualTag: "muz_fh",      mods: { recoilMult: 0.94, spreadMult: 0.95 } },
    { id: "muz_comp",  slot: "muzzle", tier: 2, name: { zh: "雙室制退器",     en: "Muzzle Brake",     ja: "マズルブレーキ" },     weight: 0.16, priceCR: 1400, visualTag: "muz_comp",    mods: { recoilMult: 0.84, spreadMult: 0.92 } },
    { id: "muz_sup",   slot: "muzzle", tier: 3, name: { zh: "特勤消音器",     en: "Tactical Suppressor", ja: "サプレッサー" },    weight: 0.35, priceCR: 3200, visualTag: "muz_sup",     mods: { recoilMult: 0.88, spreadMult: 0.90, silenced: true } },
    { id: "muz_ap",    slot: "muzzle", tier: 4, name: { zh: "鈦合金重型制退器", en: "Ti Heavy Brake", ja: "チタン制退器" },       weight: 0.24, priceCR: 4800, visualTag: "muz_ap",      mods: { recoilMult: 0.76, armorPenBonus: 0.05 } },

    // --- 握把 (grip) ---
    { id: "grp_ang",   slot: "grip",   tier: 1, name: { zh: "直角戰術握把",   en: "Angled Foregrip",  ja: "アングルグリップ" },   weight: 0.12, priceCR: 650,  visualTag: "grp_ang",     mods: { spreadMult: 0.90, recoilMult: 0.95 } },
    { id: "grp_vert",  slot: "grip",   tier: 2, name: { zh: "垂直穩定握把",   en: "Vertical Grip",    ja: "バーティカル" },       weight: 0.18, priceCR: 1500, visualTag: "grp_vert",    mods: { recoilMult: 0.85, spreadMult: 0.93 } },
    { id: "grp_bipod", slot: "grip",   tier: 3, name: { zh: "快拆戰術腳架",   en: "Tactical Bipod",   ja: "バイポッド" },         weight: 0.45, priceCR: 2900, visualTag: "grp_bipod",   mods: { recoilMult: 0.75, spreadMult: 0.80 } },

    // --- 彈匣 (mag) ---
    { id: "mag_quick", slot: "mag",    tier: 1, name: { zh: "快拔彈匣",       en: "Quickdraw Mag",    ja: "クイックマガジン" },   weight: 0.10, priceCR: 700,  visualTag: "mag_quick",   mods: { reloadMult: 0.82 } },
    { id: "mag_ext",   slot: "mag",    tier: 2, name: { zh: "擴容戰術彈匣",   en: "Extended Mag",     ja: "拡張マガジン" },       weight: 0.25, priceCR: 1800, visualTag: "mag_ext",     mods: { magMult: 1.35, reloadMult: 1.06 } },
    { id: "mag_drum",  slot: "mag",    tier: 4, name: { zh: "高容量戰術彈鼓", en: "Tactical Drum Mag", ja: "ドラムマガジン" },    weight: 0.75, priceCR: 4600, visualTag: "mag_drum",    mods: { magMult: 1.75, reloadMult: 1.18 } },

    // --- 槍托 (stock) ---
    { id: "stk_fold",  slot: "stock",  tier: 1, name: { zh: "輕量摺疊托",     en: "Folding Stock",    ja: "フォールディング" },   weight: 0.20, priceCR: 750,  visualTag: "stk_fold",    mods: { spreadMult: 0.93, reloadMult: 0.95 } },
    { id: "stk_tac",   slot: "stock",  tier: 2, name: { zh: "伸縮戰術槍托",   en: "Tactical Stock",   ja: "タクティカルストック" }, weight: 0.32, priceCR: 1650, visualTag: "stk_tac",   mods: { recoilMult: 0.86, spreadMult: 0.90 } },
    { id: "stk_prs",   slot: "stock",  tier: 4, name: { zh: "精準重型狙擊托", en: "PRS Precision Stock", ja: "PRS精密ストック" }, weight: 0.58, priceCR: 4200, visualTag: "stk_prs",   mods: { recoilMult: 0.78, spreadMult: 0.82 } },

    // --- 側軌雷射 (laser) ---
    { id: "las_red",   slot: "laser",  tier: 1, name: { zh: "紅光瞄準雷射",   en: "Red Laser",        ja: "レッドレーザー" },     weight: 0.12, priceCR: 800,  visualTag: "las_red",     mods: { spreadMult: 0.88 } },
    { id: "las_peq",   slot: "laser",  tier: 3, name: { zh: "AN/PEQ-15 複合模組", en: "AN/PEQ-15 Module", ja: "PEQ-15レーザー" }, weight: 0.22, priceCR: 3100, visualTag: "las_peq",   mods: { spreadMult: 0.78, recoilMult: 0.94 } },

    // --- 槍管／護木 (barrel) ---
    { id: "bar_cqb",   slot: "barrel", tier: 2, name: { zh: "CQB 短管護木",   en: "CQB Short Barrel", ja: "CQBショートバレル" },  weight: -0.25, priceCR: 1600, visualTag: "bar_cqb",   mods: { reloadMult: 0.92, spreadMult: 0.94, rangeMult: 0.90 } },
    { id: "bar_hvy",   slot: "barrel", tier: 3, name: { zh: "浮置重型長槍管", en: "Heavy Long Barrel", ja: "ヘビーバレル" },      weight: 0.55, priceCR: 3600, visualTag: "bar_hvy",    mods: { dmgMult: 1.12, rangeMult: 1.20, recoilMult: 0.90, armorPenBonus: 0.06 } }
  ];

  // =========================================================================
  // 4. 75 支槍械建構輔助器
  // =========================================================================
  const SLOTS_PISTOL   = ["optic", "muzzle", "mag", "laser"];
  const SLOTS_SMG      = ["optic", "muzzle", "grip", "mag", "stock", "laser"];
  const SLOTS_RIFLE    = ["optic", "muzzle", "grip", "mag", "stock", "laser", "barrel"];
  const SLOTS_SHOTGUN  = ["muzzle", "grip", "stock", "laser", "barrel"];
  const SLOTS_SNIPER   = ["optic", "muzzle", "grip", "mag", "stock", "barrel"];
  const SLOTS_LAUNCHER = ["optic", "laser"];

  function w(
    id, cat, tier, nameZh, nameEn, nameJa, ammo,
    dmg, rpm, mag, reload, spread, recoil, headMult,
    weight, priceCR, craftStone, attachSlots
  ) {
    const catMeta = WEAPON_CATEGORIES[cat];
    return {
      id,
      cat,
      tier,                                      // 1:白(制式) 2:藍(精良) 3:紫(特勤) 4:金(實驗/頂級)
      slot: catMeta.slot,                        // "sidearm" | "primary"
      shieldOk: catMeta.shieldOk,                // true 僅限手槍（舉防爆盾時可用）
      range: catMeta.range,                      // 基礎射程 (m)
      scopes: catMeta.defaultScopes.slice(),     // 初始可用倍鏡
      pellets: cat === "shotgun" ? 8 : 1,        // 霰彈槍 8 顆散射彈丸
      name: { zh: nameZh, en: nameEn, ja: nameJa },
      ammo,                                      // 對應 AMMO_DATA key
      dmg,                                       // 基礎軀幹傷害
      rpm,                                       // 射速（每分鐘發數）
      mag,                                       // 基礎彈匣容量
      reload,                                    // 基礎換彈秒數
      spread,                                    // 基礎準心散布（度）
      recoil,                                    // 後座力係數
      headMult,                                  // 爆頭倍率 (2.0 ~ 2.5)
      limbMult: 0.75,                            // 四肢倍率（命中腿部觸發致殘）
      weight,                                    // 裝備重量 (kg)
      priceCR,                                   // CR 商店售價（0 代表僅限打造／掉落）
      craftStone,                                // 工作台打造參考祕石數
      attachSlots: attachSlots.slice()           // 可裝配實體配件槽位
    };
  }

  // =========================================================================
  // 5. 全 75 支槍械資料庫（9 大類精準統計 = 75 支）
  // =========================================================================
  const WEAPONS_DATA = [
    // ---------- [1] 手槍 Pistol (12 支: P01 ~ P12) ----------
    w("P01", "pistol", 1, "M9A3 貝瑞塔",     "M9A3",            "M9A3",            "9mm", 28,  380, 15, 1.5, 1.6, 1.0, 2.0, 0.95, 1200,  0, SLOTS_PISTOL),
    w("P02", "pistol", 1, "P226 戰術型",     "SIG P226",        "P226",            "9mm", 30,  360, 15, 1.6, 1.5, 1.0, 2.0, 0.96, 1400,  0, SLOTS_PISTOL),
    w("P03", "pistol", 1, "M1911A1 經典",    "M1911A1",         "M1911A1",         "9mm", 36,  310,  8, 1.5, 1.4, 1.2, 2.1, 1.10, 1500,  0, SLOTS_PISTOL),
    w("P04", "pistol", 2, "USP-45 特勤型",   "HK USP-45",       "USP-45",          "9mm", 38,  340, 12, 1.6, 1.3, 1.1, 2.1, 0.92, 2800,  0, SLOTS_PISTOL),
    w("P05", "pistol", 2, "Glock 17 Gen5",   "Glock 17",        "G17",             "9mm", 31,  420, 17, 1.4, 1.4, 0.9, 2.0, 0.72, 2600,  0, SLOTS_PISTOL),
    w("P06", "pistol", 2, "CZ-75 暗影",      "CZ-75 Shadow",    "CZ-75",           "9mm", 33,  400, 18, 1.5, 1.2, 0.9, 2.1, 1.05, 3100,  0, SLOTS_PISTOL),
    w("P07", "pistol", 3, "G18C 全自動手槍", "Glock 18C",       "G18C",            "9mm", 26,  950, 19, 1.6, 2.3, 1.4, 2.0, 0.85, 6200,  2, SLOTS_PISTOL),
    w("P08", "pistol", 2, "MP-443 烏鴉",     "MP-443 Grach",    "MP-443",          "9mm", 32,  390, 18, 1.6, 1.4, 1.0, 2.0, 0.95, 2500,  0, SLOTS_PISTOL),
    w("P09", "pistol", 3, "FN Five-seveN",   "Five-seveN",      "Five-seveN",      "556", 39,  440, 20, 1.5, 1.1, 0.9, 2.2, 0.75, 6800,  2, SLOTS_PISTOL),
    w("P10", "pistol", 3, "沙漠之鷹 .50",    "Desert Eagle",    "デザートイーグル", "762", 68,  210,  7, 2.0, 1.7, 2.1, 2.4, 1.90, 7500,  3, SLOTS_PISTOL),
    w("P11", "pistol", 4, "Laugo Alien 競技","Laugo Alien",     "Laugo Alien",     "9mm", 42,  480, 17, 1.3, 0.9, 0.7, 2.3, 1.00, 12500, 4, SLOTS_PISTOL),
    w("P12", "pistol", 4, "S&W 500 麥格農",  "S&W Model 500",   "S&W M500",        "338", 92,  140,  5, 2.4, 1.5, 2.6, 2.5, 2.10, 14800, 5, SLOTS_PISTOL),

    // ---------- [2] 衝鋒槍 SMG (9 支: S01 ~ S09) ----------
    w("S01", "smg", 1, "MP5A3 經典衝鋒槍",   "MP5A3",           "MP5A3",           "9mm", 29,  800, 30, 2.1, 1.7, 0.9, 2.0, 2.6,  3200,  0, SLOTS_SMG),
    w("S02", "smg", 1, "UZI Pro 烏茲",       "UZI Pro",         "UZI Pro",         "9mm", 27,  880, 32, 2.0, 2.1, 1.1, 2.0, 2.2,  2900,  0, SLOTS_SMG),
    w("S03", "smg", 1, "UMP45 戰術型",       "UMP45",           "UMP45",           "9mm", 35,  620, 25, 2.2, 1.6, 1.0, 2.1, 2.5,  3500,  0, SLOTS_SMG),
    w("S04", "smg", 2, "PP-19 勇士",         "PP-19 Vityaz",    "PP-19",           "9mm", 32,  750, 30, 2.1, 1.6, 1.0, 2.0, 2.9,  4800,  0, SLOTS_SMG),
    w("S05", "smg", 2, "HK MP7A2",           "MP7A2",           "MP7A2",           "556", 31,  950, 40, 2.0, 1.5, 0.9, 2.1, 1.9,  5900,  1, SLOTS_SMG),
    w("S06", "smg", 3, "FN P90 TR",          "P90 TR",          "P90 TR",          "556", 33,  900, 50, 2.6, 1.5, 0.9, 2.1, 2.6,  8600,  2, SLOTS_SMG),
    w("S07", "smg", 3, "KRISS Vector 短劍",  "KRISS Vector",    "ベクター",        "9mm", 34, 1150, 33, 2.0, 1.8, 0.8, 2.1, 2.7,  9200,  3, SLOTS_SMG),
    w("S08", "smg", 3, "SIG MPX 戰術版",     "SIG MPX",         "SIG MPX",         "9mm", 35,  850, 30, 1.9, 1.3, 0.8, 2.2, 2.4,  8900,  2, SLOTS_SMG),
    w("S09", "smg", 4, "B&T APC9K Pro",      "B&T APC9K",       "APC9K",           "9mm", 39,  980, 30, 1.7, 1.1, 0.7, 2.2, 2.1, 15500,  5, SLOTS_SMG),

    // ---------- [3] 突擊步槍 Assault Rifle (12 支: A01 ~ A12) ----------
    w("A01", "ar", 1, "M4A1 卡賓槍",         "M4A1",            "M4A1",            "556", 38,  780, 30, 2.2, 1.3, 1.1, 2.1, 3.1,  4500,  0, SLOTS_RIFLE),
    w("A02", "ar", 1, "AK-74M 突擊步槍",     "AK-74M",          "AK-74M",          "556", 41,  650, 30, 2.4, 1.5, 1.3, 2.1, 3.4,  4200,  0, SLOTS_RIFLE),
    w("A03", "ar", 1, "AUG A3 無托步槍",     "AUG A3",          "AUG A3",          "556", 39,  720, 30, 2.5, 1.2, 1.0, 2.1, 3.6,  4800,  0, SLOTS_RIFLE),
    w("A04", "ar", 2, "FAMAS F1",            "FAMAS F1",        "FAMAS F1",        "556", 37,  920, 25, 2.4, 1.5, 1.2, 2.1, 3.6,  6400,  0, SLOTS_RIFLE),
    w("A05", "ar", 2, "HK G36C",             "G36C",            "G36C",            "556", 40,  750, 30, 2.2, 1.2, 1.0, 2.1, 3.0,  6800,  0, SLOTS_RIFLE),
    w("A06", "ar", 2, "AK-12 現代化型",      "AK-12",           "AK-12",           "556", 43,  700, 30, 2.3, 1.2, 1.1, 2.2, 3.3,  7400,  1, SLOTS_RIFLE),
    w("A07", "ar", 2, "FN SCAR-L",           "SCAR-L",          "SCAR-L",          "556", 42,  660, 30, 2.2, 1.0, 0.9, 2.2, 3.3,  7800,  1, SLOTS_RIFLE),
    w("A08", "ar", 3, "HK416A5 特勤步槍",    "HK416A5",         "HK416A5",         "556", 44,  850, 30, 2.0, 1.0, 1.0, 2.2, 3.2, 11800,  3, SLOTS_RIFLE),
    w("A09", "ar", 3, "SIG MCX Spear-LT",    "MCX Spear-LT",    "MCX Spear-LT",    "556", 45,  800, 30, 2.0, 0.9, 0.9, 2.2, 3.1, 12400,  3, SLOTS_RIFLE),
    w("A10", "ar", 3, "CZ Bren 2 Ms",        "CZ Bren 2",       "CZ Bren 2",       "762", 49,  720, 30, 2.1, 1.1, 1.2, 2.2, 3.3, 12900,  3, SLOTS_RIFLE),
    w("A11", "ar", 4, "AN-94 雙連發步槍",    "AN-94 Abakan",    "AN-94",           "556", 48,  900, 30, 2.2, 0.85,0.8, 2.3, 3.8, 19800,  6, SLOTS_RIFLE),
    w("A12", "ar", 4, "AS VAL Mod.4 消音",   "AS VAL Mod.4",    "AS VAL",          "762", 52,  900, 30, 2.0, 0.9, 0.9, 2.3, 2.8, 21500,  6, SLOTS_RIFLE),

    // ---------- [4] 戰鬥步槍 Battle Rifle (6 支: B01 ~ B06) ----------
    w("B01", "br", 2, "FN FAL OSW",          "FAL OSW",         "FAL OSW",         "762", 56,  600, 20, 2.5, 1.4, 1.6, 2.2, 4.1,  8200,  1, SLOTS_RIFLE),
    w("B02", "br", 2, "HK G3A3",             "HK G3A3",         "G3A3",            "762", 58,  550, 20, 2.7, 1.3, 1.6, 2.2, 4.4,  8500,  1, SLOTS_RIFLE),
    w("B03", "br", 3, "FN SCAR-H 重型",      "SCAR-H",          "SCAR-H",          "762", 62,  620, 20, 2.3, 1.1, 1.4, 2.3, 3.7, 13600,  3, SLOTS_RIFLE),
    w("B04", "br", 3, "HK417 精準戰步",      "HK417",           "HK417",           "762", 64,  580, 20, 2.3, 1.0, 1.4, 2.3, 4.2, 14200,  4, SLOTS_RIFLE),
    w("B05", "br", 4, "XM7 世代步槍",        "SIG XM7 Spear",   "XM7 Spear",       "762", 68,  700, 20, 2.1, 0.95,1.3, 2.4, 3.8, 22800,  6, SLOTS_RIFLE),
    w("B06", "br", 4, "ASh-12.7 重口徑",     "ASh-12.7",        "ASh-12.7",        "762", 82,  520, 20, 2.6, 1.4, 1.9, 2.4, 5.2, 24000,  7, SLOTS_RIFLE),

    // ---------- [5] 霰彈槍 Shotgun (8 支: SG01 ~ SG08，8 顆散射彈型、無倍鏡) ----------
    w("SG01", "shotgun", 1, "M870 戰術泵動", "Remington M870",  "M870",            "12g", 115,  75,  8, 3.2, 4.2, 2.2, 2.0, 3.4,  3400,  0, SLOTS_SHOTGUN),
    w("SG02", "shotgun", 1, "Mossberg 590A1","Mossberg 590A1",  "M590A1",          "12g", 120,  72,  8, 3.3, 4.0, 2.3, 2.0, 3.5,  3800,  0, SLOTS_SHOTGUN),
    w("SG03", "shotgun", 2, "SPAS-12 戰鬥霰彈","SPAS-12",       "SPAS-12",         "12g", 118, 165,  8, 3.4, 4.1, 2.1, 2.0, 4.2,  6500,  0, SLOTS_SHOTGUN),
    w("SG04", "shotgun", 2, "Benelli M4",    "Benelli M4",      "ベネリM4",        "12g", 124, 190,  7, 3.0, 3.6, 1.9, 2.1, 3.8,  7200,  1, SLOTS_SHOTGUN),
    w("SG05", "shotgun", 3, "Saiga-12K",     "Saiga-12K",       "サイガ12K",       "12g", 112, 260,  8, 2.5, 4.3, 2.0, 2.0, 3.6, 10800,  2, SLOTS_SHOTGUN),
    w("SG06", "shotgun", 3, "Vepr-12 獵豬",  "Vepr-12 Molot",   "Vepr-12",         "12g", 118, 280, 10, 2.6, 4.0, 2.0, 2.0, 4.1, 11600,  3, SLOTS_SHOTGUN),
    w("SG07", "shotgun", 4, "AA-12 全自動",  "AA-12 Auto",      "AA-12",           "12g", 105, 340, 20, 3.1, 4.5, 1.6, 2.0, 5.2, 18900,  5, SLOTS_SHOTGUN),
    w("SG08", "shotgun", 4, "Origin-12 特戰","Origin-12",       "Origin-12",       "12g", 116, 360, 12, 2.4, 3.9, 1.8, 2.1, 4.0, 20500,  6, SLOTS_SHOTGUN),

    // ---------- [6] 精準射手步槍 DMR (8 支: D01 ~ D08，初始 2x 倍鏡) ----------
    w("D01", "dmr", 1, "SKS 現代化改裝",     "SKS Tactical",    "SKS改",           "762", 58,  260, 10, 2.6, 1.1, 1.3, 2.2, 3.8,  4100,  0, SLOTS_RIFLE),
    w("D02", "dmr", 2, "M14 EBR 增強型",     "Mk14 EBR",        "M14 EBR",         "762", 68,  240, 20, 2.7, 0.9, 1.5, 2.3, 5.1,  7900,  1, SLOTS_RIFLE),
    w("D03", "dmr", 2, "SVD 德拉古諾夫",     "SVD Dragunov",    "SVD",             "762", 74,  210, 10, 2.5, 0.8, 1.6, 2.3, 4.3,  8400,  1, SLOTS_RIFLE),
    w("D04", "dmr", 3, "SR-25 奈特精準",     "KAC SR-25",       "SR-25",           "762", 76,  270, 20, 2.3, 0.7, 1.3, 2.3, 4.4, 13200,  3, SLOTS_RIFLE),
    w("D05", "dmr", 3, "Mk12 SPR 特種精準",  "Mk12 SPR",        "Mk12 SPR",        "556", 62,  340, 20, 2.1, 0.6, 0.9, 2.4, 4.0, 12500,  3, SLOTS_RIFLE),
    w("D06", "dmr", 3, "HK G28 巡邏精準",    "HK G28",          "G28",             "762", 79,  250, 20, 2.4, 0.6, 1.3, 2.4, 5.4, 14500,  4, SLOTS_RIFLE),
    w("D07", "dmr", 4, "VSS 絞絲機微聲",     "VSS Vintorez",    "VSS",             "762", 72,  420, 20, 2.0, 0.7, 0.9, 2.4, 2.9, 20800,  5, SLOTS_RIFLE),
    w("D08", "dmr", 4, "M110A1 CSASS",       "M110A1 CSASS",    "M110A1",          "762", 86,  280, 20, 2.2, 0.5, 1.2, 2.5, 4.1, 22400,  6, SLOTS_RIFLE),

    // ---------- [7] 狙擊步槍 Sniper Rifle (8 支: SN01 ~ SN08，基礎 1000m 射程、初始 4x 倍鏡) ----------
    w("SN01", "sniper", 1, "M700 雷明頓",    "Remington M700",  "M700",            "762",  98,  45,  5, 3.0, 0.5, 2.0, 2.4, 4.1,  5200,  0, SLOTS_SNIPER),
    w("SN02", "sniper", 1, "莫辛納甘戰術改", "Mosin-Nagant Mod","モシン・ナガン",  "762", 104,  42,  5, 3.4, 0.6, 2.2, 2.4, 4.3,  4800,  0, SLOTS_SNIPER),
    w("SN03", "sniper", 2, "M24 SWS 狙擊系統","M24 SWS",        "M24 SWS",         "762", 112,  48,  5, 2.9, 0.4, 1.9, 2.4, 5.4,  8900,  1, SLOTS_SNIPER),
    w("SN04", "sniper", 2, "Blaser R93 LRS2","R93 LRS2",        "R93 LRS2",        "338", 122,  56,  5, 2.7, 0.4, 2.0, 2.4, 4.8,  9800,  2, SLOTS_SNIPER),
    w("SN05", "sniper", 3, "AWM .338 冰霜",  "AWM .338",        "AWM .338",        "338", 142,  44,  5, 3.1, 0.3, 2.3, 2.5, 6.5, 16200,  4, SLOTS_SNIPER),
    w("SN06", "sniper", 3, "M200 干預型",    "CheyTac M200",    "M200",            "338", 152,  40,  7, 3.3, 0.25,2.4, 2.5, 9.8, 17800,  5, SLOTS_SNIPER),
    w("SN07", "sniper", 4, "巴雷特 M82A1",   "Barrett M82A1",   "バレットM82A1",   "338", 175,  90, 10, 3.8, 0.45,3.2, 2.5, 13.5,27500,  8, SLOTS_SNIPER),
    w("SN08", "sniper", 4, "AXMC .338 模組狙","AI AXMC .338",   "AXMC .338",       "338", 162,  52, 10, 2.8, 0.2, 2.1, 2.5, 6.8, 25800,  7, SLOTS_SNIPER),

    // ---------- [8] 輕機槍 LMG (7 支: L01 ~ L07) ----------
    w("L01", "lmg", 1, "RPK-74M 輕機槍",     "RPK-74M",         "RPK-74M",         "556", 41,  650, 45, 3.2, 1.9, 1.3, 2.0, 4.9,  6200,  0, SLOTS_RIFLE),
    w("L02", "lmg", 2, "M249 SAW 班用機槍",  "M249 SAW",        "M249 SAW",        "556", 39,  820,100, 4.4, 2.2, 1.4, 2.0, 7.5,  9600,  1, SLOTS_RIFLE),
    w("L03", "lmg", 2, "PKM 通用機槍",       "PKM",             "PKM",             "762", 52,  680,100, 4.6, 2.3, 1.7, 2.1, 8.2, 10400,  2, SLOTS_RIFLE),
    w("L04", "lmg", 3, "HK MG36",            "HK MG36",         "MG36",            "556", 43,  760,100, 3.6, 1.8, 1.2, 2.1, 4.8, 14200,  3, SLOTS_RIFLE),
    w("L05", "lmg", 3, "M240B 戰術機槍",     "M240B",           "M240B",           "762", 56,  720,100, 4.5, 2.0, 1.6, 2.1, 10.2,15800,  4, SLOTS_RIFLE),
    w("L06", "lmg", 4, "PKP 佩切涅格",       "PKP Pecheneg",    "PKPペチェネグ",   "762", 58,  740,100, 4.2, 1.8, 1.5, 2.2, 8.7, 23200,  6, SLOTS_RIFLE),
    w("L07", "lmg", 4, "XM250 次世代機槍",   "SIG XM250",       "XM250",           "762", 61,  800,100, 3.8, 1.5, 1.3, 2.2, 6.2, 26500,  7, SLOTS_RIFLE),

    // ---------- [9] 重型反裝甲／發射器 Launcher (5 支: R01~R05；R01/R03 改用 40mm 榴彈) ----------
    w("R01", "launcher", 1, "M79 榴彈發射器", "M79 Grenade",    "M79",             "40mm",   190, 28, 1, 2.6, 2.2, 2.0, 1.5, 2.9,  7500, 1, SLOTS_LAUNCHER),
    w("R02", "launcher", 2, "RPG-7V2 火箭筒", "RPG-7V2",        "RPG-7V2",         "rocket", 260, 22, 1, 3.4, 2.0, 2.5, 1.5, 6.3, 12800, 2, SLOTS_LAUNCHER),
    w("R03", "launcher", 2, "M320 戰術榴彈",  "M320 GLM",       "M320",            "40mm",   210, 34, 1, 2.3, 1.8, 1.8, 1.5, 1.8, 11500, 2, SLOTS_LAUNCHER),
    w("R04", "launcher", 3, "M3 卡爾古斯塔夫","Carl Gustaf M3", "カールグスタフ",  "rocket", 320, 20, 1, 3.8, 1.4, 2.6, 1.5, 8.5, 19500, 5, SLOTS_LAUNCHER),
    w("R05", "launcher", 4, "FGM-148 標槍",   "FGM-148 Javelin","ジャベリン",      "rocket", 420, 16, 1, 4.5, 0.8, 2.2, 1.5, 11.8,29800, 8, SLOTS_LAUNCHER)
  ];

  // =========================================================================
  // 6. 快速查詢索引與配件屬性計算工具（WeaponDB）
  // =========================================================================
  const weaponMap = Object.create(null);
  WEAPONS_DATA.forEach((item) => { weaponMap[item.id] = item; });

  const attachmentMap = Object.create(null);
  ATTACHMENTS_DATA.forEach((att) => { attachmentMap[att.id] = att; });

  function isAttachmentValidForWeapon(base, slot, att) {
    if (!base || !att || att.slot !== slot) return false;
    const zoom = Number(att.mods?.zoom || 1);
    if (base.cat === "pistol" && slot === "optic" && zoom >= 2) return false;
    if (base.cat === "shotgun" && ((slot === "optic" && zoom >= 2) || att.id === "mag_drum")) return false;
    if (base.cat === "lmg" && slot === "optic" && zoom > 2) return false;
    if (base.cat === "sniper" && att.id === "mag_drum") return false;
    if (base.cat === "launcher" && slot === "optic" && zoom > 1.5) return false;
    return true;
  }

  const WeaponDB = {
    version: WEAPONS_DATA_VERSION,
    totalCount: WEAPONS_DATA.length, // 75

    getWeapon(id) {
      return weaponMap[id] || null;
    },

    getAttachment(id) {
      return attachmentMap[id] || null;
    },

    getAmmo(ammoId) {
      return AMMO_DATA[ammoId] || AMMO_DATA["9mm"];
    },

    getByCategory(cat) {
      return WEAPONS_DATA.filter((item) => item.cat === cat);
    },

    getAllWeaponIds() {
      return WEAPONS_DATA.map((item) => item.id);
    },

    getAllAttachmentIds() {
      return ATTACHMENTS_DATA.map((att) => att.id);
    },

    /**
     * 計算裝配實體配件後的最終實戰數據（套用 V9.6 合理化配件限制與初始倍鏡）
     * @param {string} weaponId 槍枝 ID（如 "A01"）
     * @param {Object} equippedAttachments 例如 { optic: "opt_2x", muzzle: "muz_sup" }
     */
    calcStats(weaponId, equippedAttachments = {}) {
      const base = weaponMap[weaponId];
      if (!base) return null;
      const ammo = AMMO_DATA[base.ammo] || AMMO_DATA["9mm"];

      let dmgMult = 1.0;
      let spreadMult = 1.0;
      let recoilMult = 1.0;
      let reloadMult = 1.0;
      let magMult = 1.0;
      let rangeMult = 1.0;
      let zoom = base.scopes[base.scopes.length - 1] || 1.0;
      let armorPenBonus = (base.tier - 1) * 0.06;
      let totalWeight = base.weight;
      let silenced = (base.id === "A12" || base.id === "D07");
      const visualTags = [];

      Object.keys(equippedAttachments).forEach((slot) => {
        const attId = equippedAttachments[slot];
        if (!attId || !base.attachSlots.includes(slot)) return;
        const att = attachmentMap[attId];
        if (!isAttachmentValidForWeapon(base, slot, att)) return;

        totalWeight += att.weight;
        visualTags.push(att.visualTag);
        const m = att.mods || {};
        if (m.dmgMult)       dmgMult *= m.dmgMult;
        if (m.spreadMult)    spreadMult *= m.spreadMult;
        if (m.recoilMult)    recoilMult *= m.recoilMult;
        if (m.reloadMult)    reloadMult *= m.reloadMult;
        if (m.magMult)       magMult *= m.magMult;
        if (m.rangeMult)     rangeMult *= m.rangeMult;
        if (m.zoom && m.zoom > zoom) zoom = m.zoom;
        if (m.armorPenBonus) armorPenBonus += m.armorPenBonus;
        if (m.silenced)      silenced = true;
      });

      return {
        id: base.id,
        cat: base.cat,
        tier: base.tier,
        slot: base.slot,
        shieldOk: base.shieldOk,
        ammo: base.ammo,
        pellets: base.pellets,
        range: Math.round(base.range * rangeMult),
        dmg: Math.round(base.dmg * dmgMult),
        rpm: base.rpm,
        mag: Math.max(1, Math.round(base.mag * magMult)),
        reload: Number((base.reload * reloadMult).toFixed(2)),
        spread: Number((base.spread * spreadMult).toFixed(2)),
        recoil: Number((base.recoil * recoilMult).toFixed(2)),
        headMult: base.headMult,
        limbMult: base.limbMult,
        zoom,
        rangeMult: Number(rangeMult.toFixed(2)),
        armorPen: Number(Math.min(1.0, ammo.armorPen + armorPenBonus).toFixed(2)),
        vehicleDmgMult: ammo.vehicleDmgMult,
        weight: Number(Math.max(0.5, totalWeight).toFixed(2)),
        silenced,
        visualTags
      };
    }
  };

  // 掛載至全域 window 供現有模組直接呼叫
  global.WEAPON_CATEGORIES = WEAPON_CATEGORIES;
  global.AMMO_DATA = AMMO_DATA;
  global.ATTACHMENTS_DATA = ATTACHMENTS_DATA;
  global.WEAPONS_DATA = WEAPONS_DATA;
  global.WeaponDB = WeaponDB;
})(window);
