/**
 * GLOBAL AR HUNT V11.5 - Items, Backpacks, Armor, Supplies, 45 Craft Parts (Weapon + Gear) & 110 Loot Database (items_data.js)
 * 四階純重量背包 | 抗彈板與 250 MP 防爆盾 | 新增 V11.5 濾毒罐與復活針重量規格 | 45 種 T1~T5 槍械與防具材料 | 110 種白→金戰利品（全 px:* 像素圖示鍵）
 */
(function (global) {
  "use strict";

  const ITEMS_DATA_VERSION = "11.5";
  const HONOR_TO_COINS_RATE = 10; // 1 榮譽幣 = 10 戰爭信用

  // =========================================================================
  // 1. 稀有度光譜定義（白 → 綠 → 藍 → 紫 → 金）
  // =========================================================================
  const RARITY_TIERS = {
    1: { id: 1, key: "common",    color: "#d1d5db", name: { zh: "普通", en: "Common",    ja: "コモン" } },
    2: { id: 2, key: "uncommon",  color: "#4ade80", name: { zh: "精良", en: "Uncommon",  ja: "アンコモン" } },
    3: { id: 3, key: "rare",      color: "#60a5fa", name: { zh: "軍規", en: "Rare",      ja: "レア" } },
    4: { id: 4, key: "epic",      color: "#c084fc", name: { zh: "機密", en: "Epic",      ja: "エピック" } },
    5: { id: 5, key: "legendary", color: "#fbbf24", name: { zh: "珍品", en: "Legendary", ja: "レジェンド" } }
  };

  // =========================================================================
  // 2. 基礎負重背包規格（向後相容；更多可合成款式定義於 apparel_data.js）
  // =========================================================================
  const BACKPACKS_DATA = [
    {
      id: "bp_none",
      tier: 0,
      maxWeight: 35,
      selfWeight: 0,
      priceCR: 0,
      priceMP: 0,
      visualTag: "bp_none",
      name: { zh: "無背包（戰術腰包）", en: "No Backpack (Rig)", ja: "バックパックなし" }
    },
    {
      id: "bp_small",
      tier: 1,
      maxWeight: 45,
      selfWeight: 1.2,
      priceCR: 3500,
      priceMP: 0,
      visualTag: "bp_small",
      name: { zh: "I 級輕型突擊包", en: "Tier-1 Assault Pack", ja: "軽量アサルトパック" }
    },
    {
      id: "bp_medium",
      tier: 2,
      maxWeight: 60,
      selfWeight: 2.0,
      priceCR: 9500,
      priceMP: 0,
      visualTag: "bp_medium",
      name: { zh: "II 級野戰行軍包", en: "Tier-2 Field Pack", ja: "中型フィールドパック" }
    },
    {
      id: "bp_large",
      tier: 3,
      maxWeight: 70,
      selfWeight: 2.8,
      priceCR: 18500,
      priceMP: 40,
      visualTag: "bp_large",
      name: { zh: "III 級特勤重裝背囊", en: "Tier-3 Heavy Rucksack", ja: "大型特勤リュック" }
    }
  ];

  // =========================================================================
  // 3. 基礎防護裝備（向後相容；更多可合成防彈背心與頭盔定義於 apparel_data.js）
  // =========================================================================
  const ARMOR_DATA = {
    plate_lv1: {
      id: "plate_lv1",
      type: "armor_plate",
      tier: 2,
      maxDurability: 100,
      absorbRate: 0.60,
      weight: 2.5,
      priceCR: 1800,
      priceMP: 0,
      visualTag: "vest_lv1",
      name: { zh: "I 級鋼芯抗彈板", en: "Lv.1 Steel Plate", ja: "Lv.1 防弾プレート" }
    },
    plate_lv2: {
      id: "plate_lv2",
      type: "armor_plate",
      tier: 3,
      maxDurability: 200,
      absorbRate: 0.75,
      weight: 3.4,
      priceCR: 4200,
      priceMP: 0,
      visualTag: "vest_lv2",
      name: { zh: "II 級陶瓷複合抗彈板", en: "Lv.2 Ceramic Plate", ja: "Lv.2 セラミックプレート" }
    },
    helmet_lv1: {
      id: "helmet_lv1",
      type: "helmet",
      tier: 2,
      maxDurability: 60,
      absorbRate: 0.35,
      weight: 1.1,
      priceCR: 2200,
      priceMP: 0,
      visualTag: "helm_lv1",
      name: { zh: "FAST 戰術防彈頭盔", en: "FAST Tactical Helmet", ja: "FAST タクティカルヘルメット" }
    },
    helmet_lv2: {
      id: "helmet_lv2",
      type: "helmet",
      tier: 4,
      maxDurability: 110,
      absorbRate: 0.55,
      weight: 1.8,
      priceCR: 6800,
      priceMP: 25,
      visualTag: "helm_lv2",
      name: { zh: "Altyn 重型面罩頭盔", en: "Altyn Heavy Helmet", ja: "アルティン重装ヘルメット" }
    },
    riot_shield: {
      id: "riot_shield",
      type: "shield",
      tier: 4,
      maxDurability: 300,
      absorbRate: 1.0,
      sidearmOnly: true,
      weight: 6.5,
      priceCR: 0,
      priceMP: 250,
      visualTag: "riot_shield",
      name: { zh: "特勤防爆盾牌", en: "Tactical Ballistic Shield", ja: "特勤防弾シールド" }
    }
  };

  // =========================================================================
  // 4. 戰術補給品與特殊材料（含單重、堆疊上限與 V11.5 濾毒罐）
  // =========================================================================
  const SUPPLIES_DATA = {
    med_stim: {
      id: "med_stim",
      cat: "supply",
      tier: 1,
      radialSlot: "top",
      weight: 0.15,
      maxStack: 15,
      priceCR: 450,
      priceMP: 0,
      effect: { healHP: 55, useTime: 1.0 },
      name: { zh: "戰術急救針", en: "Med-Stim", ja: "救急アンプル" },
      desc: { zh: "快速回復 55 點 HP（冷卻 3 秒）", en: "Restores 55 HP (3s CD)", ja: "HPを55回復（CD 3秒）" }
    },
    sedative: {
      id: "sedative",
      cat: "supply",
      tier: 2,
      radialSlot: "right",
      weight: 0.12,
      maxStack: 12,
      priceCR: 650,
      priceMP: 0,
      effect: { antiShakeSec: 45, swayMult: 0.25, useTime: 1.0 },
      name: { zh: "神經鎮靜劑", en: "Sedative", ja: "鎮静剤" },
      desc: { zh: "45 秒內大幅抑制殘血手抖與開鏡晃動", en: "Suppresses hand tremor for 45s", ja: "45秒間、手ブレを大幅に抑制" }
    },
    adrenaline: {
      id: "adrenaline",
      cat: "supply",
      tier: 3,
      radialSlot: "left",
      weight: 0.15,
      maxStack: 10,
      priceCR: 900,
      priceMP: 0,
      effect: { cureCripple: true, ignoreOverweightSec: 40, speedBonus: 0.15, useTime: 1.0 },
      name: { zh: "戰鬥腎上腺素", en: "Adrenaline Shot", ja: "アドレナリン" },
      desc: { zh: "立刻解除四肢致殘，40 秒內無視高負重散布懲罰", en: "Cures cripple & ignores overweight spread for 40s", ja: "部位損傷を回復し、40秒間重量ペナルティを無効化" }
    },
    armor_plate: {
      id: "armor_plate",
      cat: "supply",
      tier: 2,
      radialSlot: "bottom",
      weight: 1.2,
      maxStack: 10,
      priceCR: 850,
      priceMP: 0,
      effect: { repairArmor: 100, useTime: 1.2 },
      name: { zh: "備用抗彈插板", en: "Spare Armor Plate", ja: "予備防弾プレート" },
      desc: { zh: "局內替換受損插板，回復 100 點抗彈板耐久（0 秒冷卻）", en: "Restores 100 armor durability (0s CD)", ja: "防弾プレート耐久を100回復（CDなし）" }
    },
    gas_filter: {
      id: "gas_filter",
      cat: "supply",
      tier: 1,
      weight: 0.15,
      maxStack: 12,
      priceCoins: 40,
      priceCR: 40,
      priceMP: 0,
      effect: { refillFilterPct: 100, useTime: 1.1 },
      name: { zh: "防毒濾毒罐", en: "Gas Mask Filter", ja: "防毒フィルター缶" },
      desc: { zh: "更換防毒面具濾毒罐並回復至 100%，抵禦重度／輕度感染區毒霧", en: "Replaces gas mask canister to 100% for toxic zones", ja: "防毒マスクのフィルターを交換し100%へ回復" }
    },
    tech_stone: {
      id: "tech_stone",
      cat: "material",
      tier: 4,
      weight: 0.2,
      maxStack: 30,
      priceCR: 0,
      priceMP: 30,
      effect: null,
      name: { zh: "技術祕石", en: "Tech Core Stone", ja: "技術秘石" },
      desc: { zh: "工作台打造槍械時可投入，提升成功率並提高失敗退料比例", en: "Boosts crafting success rate & refund ratio", ja: "武器製作の成功率と失敗時の返却率を上昇" }
    },
    weapon_blueprint: {
      id: "weapon_blueprint",
      cat: "material",
      tier: 4,
      weight: 0.05,
      maxStack: 20,
      priceCR: 0,
      priceMP: 50,
      effect: null,
      name: { zh: "加密武器設計圖", en: "Encrypted Blueprint", ja: "暗号化武器設計図" },
      desc: { zh: "解鎖頂級 T3/T4 實驗槍械的打造權限", en: "Unlocks T3/T4 weapon crafting recipes", ja: "T3/T4武器の製造レシピを解放" }
    },
    lottery_ticket: {
      id: "lottery_ticket",
      cat: "special",
      tier: 5,
      weight: 0,
      maxStack: 1,
      priceCoins: 100,
      effect: null,
      name: { zh: "月度續獎池彩券", en: "Monthly Jackpot Ticket", ja: "月間ジャックポット抽選券" },
      desc: { zh: "每月限購 1 張（0 kg），月底抽出 3 名幸運兒平分交易所抽成續獎池", en: "1 per month (0kg). 3 winners split the exchange tax pool.", ja: "月1枚限定（0kg）。月末に3名が取引所プールを山分け" }
    }
  };

  // 背包消耗品單重與堆疊上限對照表（供 shop.js 與 bag_ui.js 共用）
  const INV_ITEM_SPECS = {
    frag:          { weight: 0.42, maxStack: 15 },
    flash:         { weight: 0.35, maxStack: 15 },
    smoke:         { weight: 0.38, maxStack: 15 },
    med:           { weight: 0.15, maxStack: 15 },
    plate:         { weight: 1.20, maxStack: 10 },
    sedative:      { weight: 0.12, maxStack: 12 },
    apAmmo:        { weight: 0.55, maxStack: 10 },
    adrA:          { weight: 0.15, maxStack: 10 },
    adrB:          { weight: 0.15, maxStack: 10 },
    adrC:          { weight: 0.15, maxStack: 10 },
    reviveSyringe: { weight: 0.00, maxStack: 10 },
    gasFilter:     { weight: 0.15, maxStack: 12 },
    dungeonKey:    { weight: 0.05, maxStack: 10 },
    hellKey:       { weight: 0.08, maxStack: 10 },
  };

  // =========================================================================
  // 5. T1~T5 五級細項合成零件庫（共 45 種：30 種槍械五金 + 15 種紡織防具材料，全 px:* 圖示鍵）
  // =========================================================================
  function partItem(id, tier, icon, nameZh, nameEn, nameJa, weight, baseCoins, dropWeight, honorTrade = false, group = "weapon") {
    return {
      id,
      tier,
      group,
      icon,
      weight,
      maxStack: tier <= 2 ? 30 : (tier === 3 ? 20 : 12),
      baseCoins,
      baseHonor: honorTrade ? Math.max(1, Math.round(baseCoins / HONOR_TO_COINS_RATE)) : 0,
      honorTrade,
      dropWeight,
      name: { zh: nameZh, en: nameEn, ja: nameJa }
    };
  }

  const CRAFT_PARTS_DATA = [
    // ── [槍械五金零件] T1 普通基礎零件（6 種） ──
    partItem("p1_screw",  1, "px:part",     "工業螺絲組",     "Industrial Screws",      "工業ネジセット",       0.12,  18, 36, false, "weapon"),
    partItem("p1_spring", 1, "px:part",     "基礎復進彈簧",   "Recoil Spring",          "基本リコイルバネ",     0.10,  20, 34, false, "weapon"),
    partItem("p1_steel",  1, "px:plate",    "冷軋鋼板片",     "Cold-Rolled Steel",      "冷間圧延鋼板",         0.25,  22, 30, false, "weapon"),
    partItem("p1_wire",   1, "px:part",     "高張力鋼絲",     "High-Tension Wire",      "高張力ワイヤー",       0.14,  19, 32, false, "weapon"),
    partItem("p1_rubber", 1, "px:tape",     "耐油橡膠墊圈",   "Oil-Proof O-Rings",      "耐油ゴムパッキン",     0.08,  17, 35, false, "weapon"),
    partItem("p1_rivet",  1, "px:part",     "工業強化鉚釘",   "Industrial Rivets",      "強化リベット",         0.16,  21, 31, false, "weapon"),

    // ── [槍械五金零件] T2 精良戰術零件（6 種） ──
    partItem("p2_carbon", 2, "px:barrel",   "強化碳纖護管",   "Carbon Fiber Tube",      "強化カーボン管",       0.18,  45, 22, false, "weapon"),
    partItem("p2_bear",   2, "px:wrench",   "精密鋼珠軸承",   "Precision Bearing",      "精密ベアリング",       0.15,  50, 20, false, "weapon"),
    partItem("p2_alloy",  2, "px:plate",    "鋁合金機匣胚料", "Alloy Receiver Blank",   "アルミレシーバー材",   0.30,  55, 18, false, "weapon"),
    partItem("p2_rail",   2, "px:barrel",   "戰術魚骨導軌條", "Picatinny Rail Strip",   "ピカティニーレール",   0.22,  48, 21, false, "weapon"),
    partItem("p2_grip",   2, "px:grip",     "防滑聚合物握材", "Polymer Grip Mold",      "防滑ポリマー握把材",   0.16,  46, 21, false, "weapon"),
    partItem("p2_pin",    2, "px:part",     "淬火固定插銷組", "Hardened Detent Pins",   "焼入れ固定ピン組",     0.12,  52, 19, false, "weapon"),

    // ── [槍械五金零件] T3 軍規改裝零件（6 種） ──
    partItem("p3_lens",   3, "px:optic",    "軍規鍍膜鏡片",   "Mil-Spec Coated Lens",   "軍規光学レンズ",       0.12, 110, 12, false, "weapon"),
    partItem("p3_poly",   3, "px:stock",    "戰術聚合物組件", "Tactical Polymer Kit",   "戦術ポリマー部品",     0.22, 120, 11, false, "weapon"),
    partItem("p3_gas",    3, "px:sedative", "高壓導氣活塞",   "Gas Piston Assembly",    "高圧ガスピストン",     0.26, 130, 10, false, "weapon"),
    partItem("p3_trig",   3, "px:bolt",     "雙段式扳機總成", "Two-Stage Trigger Pack", "二段トリガー機構",     0.20, 125, 11, false, "weapon"),
    partItem("p3_chrome", 3, "px:barrel",   "鍍鉻膛線內襯",   "Chrome-Lined Rifling",   "クロムメッキ銃身内壁", 0.34, 135, 10, false, "weapon"),
    partItem("p3_optpcb", 3, "px:chip",     "微光瞄具電路板", "Optic Reticle PCB",      "光学照準制御基板",     0.10, 118, 11, false, "weapon"),

    // ── [槍械五金零件] T4 機密特勤零件（6 種，支援榮譽幣交易） ──
    partItem("p4_ti",     4, "px:shield",   "鈦合金槍機組",   "Titanium Bolt Group",    "チタンボルト組",       0.28, 260,  5, true, "weapon"),
    partItem("p4_chip",   4, "px:thermal",  "熱成像感測晶片", "Thermal Sensor Chip",    "サーマル制御チップ",   0.08, 290,  4, true, "weapon"),
    partItem("p4_barrel", 4, "px:barrel",   "氮化精密槍管胚", "Nitride Match Barrel",   "窒化精密バレル材",     0.45, 310,  4, true, "weapon"),
    partItem("p4_ceram",  4, "px:plate",    "航太陶瓷隔熱環", "Aero Ceramic Thermal",   "航空セラミック断熱環", 0.24, 275, 4.5, true, "weapon"),
    partItem("p4_servo",  4, "px:chip",     "穩像微調伺服組", "Stabilizer Micro-Servo", "スタビライザーサーボ", 0.18, 285, 4.2, true, "weapon"),
    partItem("p4_tispr",  4, "px:wrench",   "記憶鈦合金彈簧", "Memory Titanium Spring", "形状記憶チタンバネ",   0.14, 270, 4.8, true, "weapon"),

    // ── [槍械五金零件] T5 珍品實驗零件（6 種，極低掉落率，支援榮譽幣交易） ──
    partItem("p5_quant",  5, "px:gem",      "量子校準核心",   "Quantum Calib Core",     "量子較正コア",         0.15, 620, 2.0, true, "weapon"),
    partItem("p5_coil",   5, "px:bolt",     "實驗室超導線圈", "Superconductor Coil",    "超電導コイル",         0.32, 680, 1.5, true, "weapon"),
    partItem("p5_tung",   5, "px:crown",    "航太碳化鎢核心", "Tungsten Carbide Core",  "航空タングステン核",   0.50, 750, 1.0, true, "weapon"),
    partItem("p5_laser",  5, "px:laser",    "軍用雷射晶體棒", "Military Laser Crystal", "軍用レーザー結晶",     0.12, 660, 1.6, true, "weapon"),
    partItem("p5_nano",   5, "px:gem",      "奈米碳管強化層", "Carbon Nanotube Mesh",   "カーボンナノチューブ", 0.18, 710, 1.3, true, "weapon"),
    partItem("p5_cap",    5, "px:bolt",     "微型聚變電容組", "Micro-Fusion Capacitor", "超小型核融合コンデンサ",0.28, 790, 0.9, true, "weapon"),

    // ── [服飾／防具／包包材料] T1 基礎紡織料（3 種） ──
    partItem("g1_canvas",    1, "px:fabric",   "耐磨軍用帆布",   "Heavy Duty Canvas",     "耐久ミリタリー帆布",     0.18,  18, 34, false, "gear"),
    partItem("g1_webbing",   1, "px:fabric",   "尼龍戰術織帶",   "Nylon Tactical Webbing","ナイロン戦術ウェビング", 0.12,  17, 35, false, "gear"),
    partItem("g1_sole",      1, "px:boots",    "強化橡膠鞋底料", "Rubber Sole Compound",  "強化ラバーソール材",     0.24,  20, 31, false, "gear"),

    // ── [服飾／防具／包包材料] T2 戰術布料與扣具（3 種） ──
    partItem("g2_ripstop",   2, "px:jacket",   "防撕裂格紋布",   "Ripstop Tactical Cloth","リップストップ生地",     0.20,  46, 22, false, "gear"),
    partItem("g2_buckle",    2, "px:part",     "高強度快拆扣具", "Quick-Release Buckles", "高強度クイックバックル", 0.14,  48, 21, false, "gear"),
    partItem("g2_foam",      2, "px:fabric",   "減震緩衝泡棉墊", "Shock-Absorb Foam Pad", "衝撃吸収フォーム材",     0.16,  45, 22, false, "gear"),

    // ── [服飾／防具／包包材料] T3 軍規防彈與載具料（3 種） ──
    partItem("g3_kevlar",    3, "px:vest",     "克維拉防彈纖維", "Kevlar Ballistic Weave","ケブラー防弾繊維",       0.28, 125, 11, false, "gear"),
    partItem("g3_cordura",   3, "px:bag",      "考杜拉1000D軍布","1000D Cordura Fabric",  "コーデュラ1000D生地",    0.25, 115, 12, false, "gear"),
    partItem("g3_ceramic",   3, "px:plate",    "複合陶瓷防彈板", "Composite Ceramic Plate","複合セラミック防弾板",   0.45, 135, 10, false, "gear"),

    // ── [服飾／防具／包包材料] T4 特勤重甲材料（3 種，支援榮譽幣交易） ──
    partItem("g4_uhmwpe",    4, "px:armor",    "超高分子聚乙烯板","UHMWPE Armor Sheet",   "超高分子量ポリエチレン板",0.32, 280, 4.8, true, "gear"),
    partItem("g4_cfarmor",   4, "px:exo_vest", "碳纖維防爆護甲片","Carbon Armor Plate",   "カーボン防爆装甲片",     0.26, 270, 4.6, true, "gear"),
    partItem("g4_nomex",     4, "px:flame",    "阻燃特勤防焰布", "Nomex Flame Fabric",    "難燃ノーメックス生地",   0.22, 265, 4.8, true, "gear"),

    // ── [服飾／防具／包包材料] T5 頂級實驗防具材料（3 種，支援榮譽幣交易） ──
    partItem("g5_nanoweave", 5, "px:exo_suit", "奈米複合防彈織物","Nano Ballistic Weave", "ナノ複合防弾織物",       0.24, 680, 1.6, true, "gear"),
    partItem("g5_optcamo",   5, "px:skin",     "光學迷彩塗層布", "Optical Camo Mesh",     "光学迷彩コーティング布", 0.18, 720, 1.2, true, "gear"),
    partItem("g5_exoframe",  5, "px:bag_exo",  "輕量化外骨骼支架","Light Exo-Frame Strut", "軽量外骨格フレーム",     0.48, 780, 1.0, true, "gear"),
  ];

  // =========================================================================
  // 6. 雲端個人倉庫規格（純重量制 200kg 起，戰鬥受擊鎖定 60 秒）
  // =========================================================================
  const STASH_CONFIG = {
    baseWeight: 200,
    maxWeight: 500,
    combatLockCooldownSec: 60,
    upgrades: [
      { level: 1, maxWeight: 200, costCR: 0,     costMP: 0 },
      { level: 2, maxWeight: 260, costCR: 15000, costMP: 0 },
      { level: 3, maxWeight: 330, costCR: 32000, costMP: 20 },
      { level: 4, maxWeight: 410, costCR: 55000, costMP: 50 },
      { level: 5, maxWeight: 500, costCR: 90000, costMP: 100 }
    ]
  };

  // =========================================================================
  // 7. 110 種白→金全光譜戰利品資料庫（含 15 種可拆解防具／服飾戰利品，全 px:* 圖示鍵）
  // =========================================================================
  const LOOT_STACK_BY_TIER = { 1: 5, 2: 4, 3: 3, 4: 2, 5: 1 };

  function loot(id, tier, cat, nameZh, nameEn, nameJa, weight, sellCR, icon = "px:box", salvage = null) {
    return {
      id,
      tier,
      cat,
      icon,
      weight,
      maxStack: LOOT_STACK_BY_TIER[tier] || 3,
      sellCR,
      salvage,
      name: { zh: nameZh, en: nameEn, ja: nameJa }
    };
  }

  const LOOT_ITEMS_DATA = [
    // --- Tier 1 白色普通物資 (28 種: L01~L15, L51~L60, L96~L98) ---
    loot("L01", 1, "parts",       "戰術絕緣膠帶",   "Insulating Tape",      "絶縁テープ",           0.15,  180, "px:tape"),
    loot("L02", 1, "parts",       "散裝工業螺絲",   "Loose Screw Pack",     "ネジセット",           0.30,  210, "px:part"),
    loot("L03", 1, "parts",       "生鏽金屬彈簧",   "Rusty Metal Spring",   "金属スプリング",       0.25,  240, "px:part"),
    loot("L04", 1, "parts",       "尼龍束帶包",     "Zip Ties",             "結束バンド",           0.10,  160, "px:fabric"),
    loot("L05", 1, "junk",        "簡易打火機",     "Cricket Lighter",      "ライター",             0.08,  150, "px:flame"),
    loot("L06", 1, "parts",       "傘繩線軸",       "Paracord Spool",       "パラコード",           0.35,  280, "px:fabric"),
    loot("L07", 1, "parts",       "舊銅線捲",       "Copper Wire",          "銅線コイル",           0.40,  260, "px:part"),
    loot("L08", 1, "medical",     "無菌紗布捲",     "Sterile Bandage",      "滅菌包帯",             0.12,  220, "px:med"),
    loot("L09", 1, "medical",     "碘酒消毒棉片",   "Alcohol Swabs",        "消毒綿",               0.10,  190, "px:med"),
    loot("L10", 1, "electronics", "鹼性電池組",     "AA Battery Pack",      "乾電池パック",         0.20,  250, "px:bolt"),
    loot("L11", 1, "electronics", "破損計算機",     "Old Calculator",       "古い電卓",             0.25,  230, "px:chip"),
    loot("L12", 1, "junk",        "鋁合金水壺",     "Aluminum Canteen",     "アルミ水筒",           0.45,  290, "px:box"),
    loot("L13", 1, "parts",       "多功能摺疊刀",   "Pocket Knife",         "折り畳みナイフ",       0.22,  320, "px:sword"),
    loot("L14", 1, "parts",       "槍油保養罐",     "Gun Oil Spray",        "ガンオイル",           0.35,  340, "px:sedative"),
    loot("L15", 1, "intel",       "過期公園導覽圖", "Old Park Map",         "古い公園地図",         0.05,  170, "px:map"),
    loot("L51", 1, "junk",        "即期野戰牛肉罐", "Canned Field Beef",    "野戦牛肉缶詰",         0.48,  200, "px:box"),
    loot("L52", 1, "junk",        "舊棉布工作手套", "Worn Work Gloves",     "使い古しの軍手",       0.12,  155, "px:grip"),
    loot("L53", 1, "junk",        "生鏽老式鐵鎚",   "Rusty Hammer",         "錆びたハンマー",       0.85,  275, "px:wrench"),
    loot("L54", 1, "junk",        "刮花太陽眼鏡",   "Scratched Sunglasses", "傷ついたサングラス",   0.09,  185, "px:optic"),
    loot("L55", 1, "junk",        "破損有線耳機",   "Broken Earbuds",       "壊れたイヤホン",       0.08,  165, "px:sound"),
    loot("L56", 1, "junk",        "壓縮軍糧餅乾",   "Dry Ration Biscuits",  "乾パン携帯食",         0.30,  215, "px:box"),
    loot("L57", 1, "junk",        "塑膠密封工具盒", "Plastic Utility Box",  "プラ工具箱",           0.55,  245, "px:quota"),
    loot("L58", 1, "junk",        "舊式金屬門鎖",   "Old Metal Padlock",    "古い南京錠",           0.42,  235, "px:lock"),
    loot("L59", 1, "junk",        "空白防水筆記本", "Waterproof Notebook",  "防水メモ帳",           0.16,  195, "px:blueprint"),
    loot("L60", 1, "junk",        "螢光標記蠟筆組", "Marking Chalk Pack",   "マーキングチョーク",   0.14,  175, "px:part"),
    loot("L96", 1, "gear",        "軍用針線修補包", "Field Sewing Kit",     "軍用裁縫セット",       0.18,  220, "px:fabric", { partId: "g1_canvas", count: 2 }),
    loot("L97", 1, "gear",        "舊式帆布彈藥袋", "Worn Canvas Pouch",    "古い帆布ポーチ",       0.28,  240, "px:pouch",  { partId: "g1_webbing", count: 2 }),
    loot("L98", 1, "gear",        "磨損作戰靴鞋底", "Worn Combat Boot Sole","摩耗した靴底材",       0.36,  230, "px:boots",  { partId: "g1_sole", count: 2 }),

    // --- Tier 2 綠色精良物資 (25 種: L16~L27, L61~L70, L99~L101) ---
    loot("L16", 2, "parts",       "強化碳纖管",     "Carbon Tube",          "カーボンパイプ",       0.55,  620, "px:barrel"),
    loot("L17", 2, "parts",       "軍用活動扳手",   "Military Wrench",      "軍用レンチ",           0.80,  580, "px:wrench"),
    loot("L18", 2, "parts",       "高壓潤滑劑",     "High-Press Lube",      "高圧潤滑剤",           0.40,  640, "px:sedative"),
    loot("L19", 2, "medical",     "戰地止血帶",     "CAT Tourniquet",       "止血帯",               0.18,  720, "px:med"),
    loot("L20", 2, "medical",     "生理食鹽水袋",   "Saline Bag",           "生理食塩水",           0.50,  680, "px:med"),
    loot("L21", 2, "electronics", "高容量鋰電芯",   "Li-Ion Cell",          "リチウム電池",         0.30,  750, "px:bolt"),
    loot("L22", 2, "electronics", "軍規無線電天線", "Radio Antenna",        "無線アンテナ",         0.35,  790, "px:radio"),
    loot("L23", 2, "electronics", "微型電路板",     "Micro PCB",            "小型基板",             0.20,  820, "px:chip"),
    loot("L24", 2, "electronics", "破損測距儀",     "Damaged Rangefinder",  "破損距離計",           0.45,  880, "px:optic"),
    loot("L25", 2, "intel",       "特勤識別狗牌",   "PMC Dogtag",           "認識票",               0.05,  950, "px:medal"),
    loot("L26", 2, "valuable",    "銀質懷錶",       "Silver Pocket Watch",  "銀の懐中時計",         0.15,  920, "px:timer"),
    loot("L27", 2, "parts",       "克維拉纖維布",   "Kevlar Fabric",        "ケブラー繊維",         0.60,  860, "px:fabric", { partId: "g3_kevlar", count: 1 }),
    loot("L61", 2, "junk",        "LED 露營頭燈",   "LED Camping Headlamp", "LEDヘッドランプ",      0.24,  610, "px:flash"),
    loot("L62", 2, "electronics", "手搖應急發電機", "Hand-Crank Dynamo",    "手回し発電機",         0.95,  760, "px:bolt"),
    loot("L63", 2, "intel",       "黃銅軍用指北針", "Brass Field Compass",  "真鍮ミリタリーコンパス",0.22, 810, "px:compass"),
    loot("L64", 2, "junk",        "不鏽鋼戰術保溫瓶","Steel Vacuum Flask",  "ステンレス魔法瓶",     0.65,  670, "px:box"),
    loot("L65", 2, "valuable",    "刻花防風打火機", "Engraved Wind Lighter","彫刻オイルライター",   0.14,  890, "px:flame"),
    loot("L66", 2, "parts",       "折疊軍用工兵鏟", "Folding Entrench Tool","折りたたみシャベル",   1.25,  780, "px:wrench"),
    loot("L67", 2, "junk",        "老式底片相機",   "Vintage Film Camera",  "クラシックカメラ",     0.62,  940, "px:camera"),
    loot("L68", 2, "parts",       "鍛造合金登山扣", "Forged Carabiner Set", "鍛造カラビナ組",       0.28,  650, "px:link"),
    loot("L69", 2, "medical",     "戰地淨水濾芯",   "Field Water Filter",   "携帯浄水フィルター",   0.32,  730, "px:gas_filter"),
    loot("L70", 2, "valuable",    "復古銀製菸盒",   "Silver Cigarette Case","銀製シガレットケース", 0.20,  910, "px:box"),
    loot("L99",  2, "gear",       "破損迷彩作戰服", "Torn Camo Fatigues",   "破れた迷彩服",         0.55,  740, "px:shirt",  { partId: "g2_ripstop", count: 2 }),
    loot("L100", 2, "gear",       "戰術快拆扣具組", "Tactical Buckle Kit",  "戦術バックル組",       0.26,  720, "px:part",   { partId: "g2_buckle", count: 2 }),
    loot("L101", 2, "gear",       "特勤護目風鏡",   "Ballistic Goggles",    "特勤防弾ゴーグル",     0.24,  790, "px:optic",  { partId: "g2_foam", count: 2 }),

    // --- Tier 3 藍色軍規物資 (23 種: L28~L37, L71~L80, L102~L104) ---
    loot("L28", 3, "electronics", "軍用加密隨身碟", "Encrypted USB",        "暗号化USB",            0.08, 1850, "px:disk"),
    loot("L29", 3, "electronics", "光學鍍膜鏡片",   "Optical Lens",         "光学レンズ",           0.25, 1950, "px:optic"),
    loot("L30", 3, "electronics", "軍用對講機",     "Tactical Radio",       "軍用トランシーバー",   0.65, 2100, "px:radio"),
    loot("L31", 3, "parts",       "精密陀螺儀模組", "Gyro Module",          "ジャイロモジュール",   0.45, 2250, "px:compass"),
    loot("L32", 3, "parts",       "鈦合金槍機組件", "Titanium Bolt Part",   "チタンボルト部品",     0.70, 2400, "px:wrench"),
    loot("L33", 3, "medical",     "野戰手術工具組", "Field Surgery Kit",    "野戦手術キット",       0.90, 2300, "px:revive_syringe"),
    loot("L34", 3, "intel",       "裝甲車巡邏路線圖","APC Patrol Intel",    "装甲車巡回ルート",     0.10, 2600, "px:map"),
    loot("L35", 3, "electronics", "固態硬碟陣列",   "Military SSD",         "軍用SSD",              0.30, 2500, "px:disk"),
    loot("L36", 3, "valuable",    "紀念金幣",       "Commemorative Coin",   "記念金貨",             0.12, 2750, "px:coin"),
    loot("L37", 3, "parts",       "高純度火藥罐",   "Smokeless Powder",     "無煙火薬缶",           1.10, 2200, "px:frag"),
    loot("L71", 3, "electronics", "夜視儀光電倍增管","NVG Intensifier Tube","暗視装置増倍管",       0.48, 2450, "px:optic"),
    loot("L72", 3, "parts",       "防毒面具軍規濾罐","CBRN Gas Filter",     "防毒マスク濾過缶",     0.55, 1980, "px:gas_filter"),
    loot("L73", 3, "electronics", "雷射水平測距模組","Laser Level Module",  "レーザー水準器",       0.60, 2180, "px:laser"),
    loot("L74", 3, "electronics", "軍用掌上 GPS 機","Tactical Handheld GPS","軍用ハンディGPS",      0.38, 2350, "px:radio"),
    loot("L75", 3, "electronics", "高倍率軍用望遠鏡","Mil-Spec Binoculars", "軍用双眼鏡",           0.88, 2420, "px:optic"),
    loot("L76", 3, "valuable",    "軍規防水潛水錶", "Tactical Dive Watch",  "軍用防水腕時計",       0.18, 2680, "px:clock"),
    loot("L77", 3, "parts",       "精密數位游標卡尺","Digital Caliper",     "デジタルノギス",       0.36, 1920, "px:wrench"),
    loot("L78", 3, "valuable",    "古董純銀袖扣盒", "Antique Silver Cuffs", "アンティーク銀カフス", 0.22, 2550, "px:gem"),
    loot("L79", 3, "intel",       "基地門禁備用晶片","Base Access Chip",    "基地入館チップ",       0.06, 2320, "px:chip"),
    loot("L80", 3, "medical",     "冷凍血漿保溫罐", "Cryo Plasma Flask",    "冷凍血漿ボトル",       1.25, 2480, "px:sedative"),
    loot("L102", 3, "gear",       "破損戰術防彈背心","Damaged Carrier Vest","破損防弾ベスト残片",   1.45, 2280, "px:vest",  { partId: "g3_kevlar", count: 2 }),
    loot("L103", 3, "gear",       "軍規防水布捲",   "Mil-Spec Cordura Roll","軍規防水生地ロール",   0.92, 2120, "px:bag",   { partId: "g3_cordura", count: 2 }),
    loot("L104", 3, "gear",       "裂紋陶瓷抗彈片", "Cracked Ceramic Plate","ひび割れセラミック板", 1.60, 2360, "px:plate", { partId: "g3_ceramic", count: 2 }),

    // --- Tier 4 紫色機密物資 (19 種: L38~L45, L81~L88, L105~L107) ---
    loot("L38", 4, "electronics", "熱成像感測核心", "Thermal Sensor",       "サーマルセンサー",     0.60, 5200, "px:thermal"),
    loot("L39", 4, "electronics", "軍用衛星通訊器", "SatCom Terminal",      "衛星通信端末",         1.40, 5800, "px:radio"),
    loot("L40", 4, "intel",       "機密實驗室磁卡", "Lab Keycard",          "機密カードキー",       0.05, 6400, "px:key"),
    loot("L41", 4, "electronics", "無人機飛控晶片", "UAV Flight Chip",      "ドローン制御チップ",   0.25, 5500, "px:chip"),
    loot("L42", 4, "parts",       "裝甲車反應裝甲塊","ERA Armor Brick",     "爆発反応装甲",         3.20, 6100, "px:shield"),
    loot("L43", 4, "medical",     "實驗型再生血清", "Regen Serum",          "実験再生血清",         0.35, 5900, "px:med"),
    loot("L44", 4, "valuable",    "高階機械潛水錶", "Luxury Diver Watch",   "高級ダイバーズ時計",   0.20, 6800, "px:clock"),
    loot("L45", 4, "intel",       "特勤指揮部密碼本","Command Cipher",      "司令部暗号書",         0.40, 6200, "px:blueprint"),
    loot("L81", 4, "electronics", "加密黑金硬碟陣列","Encrypted Black Drive","暗号化HDDアレイ",     0.95, 6050, "px:disk"),
    loot("L82", 4, "electronics", "軍用無人機高壓電","UAV High-Volt Pack",  "軍用ドローン電池",     1.35, 5400, "px:bolt"),
    loot("L83", 4, "electronics", "光纖慣性陀螺儀", "Fiber Optic Gyro",     "光ファイバジャイロ",   0.78, 5750, "px:compass"),
    loot("L84", 4, "electronics", "旗艦運算顯示核心","Flagship GPU Core",   "ハイエンドGPU基板",    1.15, 6500, "px:chip"),
    loot("L85", 4, "parts",       "稀土釹磁鐵密封盒","Rare-Earth Magnet Box","希土類磁石ケース",    1.60, 5650, "px:box"),
    loot("L86", 4, "valuable",    "古董雕花純銀燭台","Antique Silver Stand","銀製アンティーク燭台", 1.10, 6350, "px:trophy"),
    loot("L87", 4, "valuable",    "瑞士精工懷舊懷錶","Swiss Chrono Watch",  "スイス製懐中時計",     0.22, 6950, "px:timer"),
    loot("L88", 4, "intel",       "機密衛星軌道藍圖","Orbital Relay Plans", "衛星軌道機密図",       0.12, 6150, "px:blueprint"),
    loot("L105", 4, "gear",       "特勤重裝甲殘片", "Heavy Armor Scrap",    "特勤重装甲残片",       1.95, 5900, "px:armor",  { partId: "g4_uhmwpe", count: 2 }),
    loot("L106", 4, "gear",       "碳纖頭盔外殼胚", "Carbon Helmet Shell",  "カーボンヘルメット殻", 0.95, 5700, "px:helmet", { partId: "g4_cfarmor", count: 2 }),
    loot("L107", 4, "gear",       "特勤阻燃衣料捲", "Nomex Suit Fabric",    "難燃特勤スーツ生地",   0.85, 5600, "px:flame",  { partId: "g4_nomex", count: 2 }),

    // --- Tier 5 金色頂級珍品 (15 種: L46~L50, L89~L95, L108~L110) ---
    loot("L46", 5, "valuable",    "999.9 軍儲金條", "24K Gold Bullion",     "純金インゴット",       1.00, 14500, "px:gold_bar"),
    loot("L47", 5, "electronics", "量子加密伺服器", "Quantum Drive",        "量子暗号ドライブ",     1.80, 16800, "px:disk"),
    loot("L48", 5, "valuable",    "未切割工業紅鑽", "Uncut Red Diamond",    "未研磨レッドダイヤ",   0.15, 18500, "px:gem"),
    loot("L49", 5, "intel",       "黑盒飛航記錄器", "Aircraft Black Box",   "ブラックボックス",     3.50, 19200, "px:box"),
    loot("L50", 5, "valuable",    "特勤金質勳章盒", "Golden Medal Case",    "特勤黄金勲章",         0.60, 22000, "px:medal"),
    loot("L89", 5, "valuable",    "古董帝王翡翠印章","Imperial Jade Seal",  "アンティーク翡翠印",   0.85, 17600, "px:gem"),
    loot("L90", 5, "valuable",    "罕見深海藍鑽原石","Raw Blue Diamond",    "ブルーダイヤ原石",     0.18, 20500, "px:gem"),
    loot("L91", 5, "intel",       "特勤機密公事包", "Classified Briefcase", "機密アタッシュケース", 2.40, 18800, "px:bag"),
    loot("L92", 5, "electronics", "衛星導航量子模組","SatNav Quantum Core", "衛星量子航法コア",     1.10, 16200, "px:chip"),
    loot("L93", 5, "valuable",    "純金鑲鑽懷錶盒", "Diamond Gold Watch",   "ダイヤ付純金時計",     0.45, 21400, "px:crown"),
    loot("L94", 5, "electronics", "實驗室超導儲存槽","Superconduct Vault",  "超電導ストレージ",     2.80, 17900, "px:bolt"),
    loot("L95", 5, "valuable",    "軍部榮譽黃金鷹像","Golden Eagle Statue", "黄金の鷲像",           2.20, 23500, "px:trophy"),
    loot("L108", 5, "gear",       "奈米防彈樣本箱", "Nano Armor Sample",    "ナノ防弾サンプル箱",   1.20, 17400, "px:exo_suit", { partId: "g5_nanoweave", count: 2 }),
    loot("L109", 5, "gear",       "光學匿蹤布料原型","Optical Camo Prototype","光学迷彩プロトタイプ", 0.90, 18900, "px:skin",     { partId: "g5_optcamo", count: 2 }),
    loot("L110", 5, "gear",       "外骨骼關節原型組","Exo-Frame Joint Kit", "外骨格関節モジュール", 2.10, 19600, "px:bag_exo",  { partId: "g5_exoframe", count: 2 }),
  ];

  // =========================================================================
  // 8. 統一查詢、配方計算、突圍補給掉落與負重懲罰計算工具（ItemDB）
  // =========================================================================
  const lootMap = Object.create(null);
  LOOT_ITEMS_DATA.forEach((item) => { lootMap[item.id] = item; });

  const backpackMap = Object.create(null);
  BACKPACKS_DATA.forEach((bp) => { backpackMap[bp.id] = bp; });

  const craftPartMap = Object.create(null);
  CRAFT_PARTS_DATA.forEach((pt) => { craftPartMap[pt.id] = pt; });

  function hashStr(str) {
    const s = String(str || "0");
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  const ItemDB = {
    version: ITEMS_DATA_VERSION,
    honorToCoinsRate: HONOR_TO_COINS_RATE,
    totalLootCount: LOOT_ITEMS_DATA.length,
    totalCraftPartsCount: CRAFT_PARTS_DATA.length,
    invSpecs: INV_ITEM_SPECS,

    getLoot(id) {
      return lootMap[id] || null;
    },

    getBackpack(id) {
      return backpackMap[id] || backpackMap["bp_none"];
    },

    getArmor(id) {
      return ARMOR_DATA[id] || null;
    },

    getSupply(id) {
      return SUPPLIES_DATA[id] || null;
    },

    getCraftPart(id) {
      return craftPartMap[id] || null;
    },

    getCraftPartsByTier(tier, group = null) {
      return CRAFT_PARTS_DATA.filter((pt) => pt.tier === tier && (!group || pt.group === group));
    },

    getItemUnitWeight(kind, id) {
      if (kind === "inv") return INV_ITEM_SPECS[id]?.weight ?? 0.25;
      if (kind === "craftPart") return craftPartMap[id]?.weight ?? 0.20;
      if (kind === "loot") return lootMap[id]?.weight ?? 0.35;
      if (kind === "bp" || kind === "brokenBp") return 0.05;
      if (kind === "special") return id === "lottery" ? 0 : (id === "techStones" ? 0.20 : 0.02);
      return 0.25;
    },

    getItemStackLimit(kind, idOrTier) {
      if (kind === "inv") return INV_ITEM_SPECS[idOrTier]?.maxStack ?? 15;
      if (kind === "craftPart") return craftPartMap[idOrTier]?.maxStack ?? 20;
      if (kind === "loot") {
        if (lootMap[idOrTier]) return lootMap[idOrTier].maxStack;
        return LOOT_STACK_BY_TIER[Number(idOrTier) || 1] || 3;
      }
      if (kind === "bp" || kind === "brokenBp") return 20;
      return 20;
    },

    /**
     * 依等級掉落率抽取細項零件（預設同時包含槍械零件與紡織防具材料）
     */
    rollCraftPart(maxTier = 5, minTier = 1, group = null) {
      const lo = Math.max(1, Math.min(5, minTier));
      const hi = Math.max(lo, Math.min(5, maxTier));
      const pool = CRAFT_PARTS_DATA.filter((pt) => pt.tier >= lo && pt.tier <= hi && (!group || pt.group === group));
      if (pool.length === 0) return CRAFT_PARTS_DATA[0];
      const totalW = pool.reduce((s, pt) => s + (pt.dropWeight || 1), 0);
      let r = Math.random() * totalW;
      for (const pt of pool) {
        r -= (pt.dropWeight || 1);
        if (r <= 0) return pt;
      }
      return pool[0];
    },

    /**
     * 槍枝合成細項零件配方（使用槍械五金零件，每把槍需 3~4 種材料）
     */
    getWeaponPartRecipe(tier = 1, isHeavy = false, weaponId = "") {
      const t = Math.max(1, Math.min(5, Number(tier) || 1));
      const partsOfTier = this.getCraftPartsByTier(t, "weapon");
      const len = partsOfTier.length || 1;
      const h = hashStr(weaponId || `W_${t}_${isHeavy ? 1 : 0}`);

      const pA = partsOfTier[h % len] || CRAFT_PARTS_DATA[0];
      const pB = partsOfTier[(h + 1) % len] || pA;
      const pC = partsOfTier[(h + 3) % len] || pB;

      const req = [
        { partId: pA.id, count: isHeavy ? t + 3 : t + 2 },
        { partId: pB.id, count: isHeavy ? t + 2 : t + 1 },
        { partId: pC.id, count: isHeavy ? Math.max(2, t + 1) : Math.max(1, t) }
      ];

      if (t >= 2) {
        const lowerPool = this.getCraftPartsByTier(t - 1, "weapon");
        if (lowerPool.length > 0) {
          const pLow = lowerPool[(h >>> 3) % lowerPool.length];
          req.push({ partId: pLow.id, count: isHeavy ? t + 2 : t + 1 });
        }
      }
      if (t >= 4 && isHeavy) {
        const t5Pool = this.getCraftPartsByTier(5, "weapon");
        if (t5Pool.length > 0) {
          req.push({ partId: t5Pool[(h >>> 5) % t5Pool.length].id, count: 1 });
        }
      }
      return req;
    },

    /**
     * 配件合成細項零件配方（使用槍械五金零件，每件配件需 2 種同階零件）
     */
    getAttachmentPartRecipe(tier = 1, attId = "") {
      const t = Math.max(1, Math.min(5, Number(tier) || 1));
      const partsOfTier = this.getCraftPartsByTier(t, "weapon");
      const len = partsOfTier.length || 1;
      const h = hashStr(attId || `ATT_${t}`);
      const pA = partsOfTier[(h + 2) % len] || CRAFT_PARTS_DATA[0];
      const pB = partsOfTier[(h + 4) % len] || pA;
      return [
        { partId: pA.id, count: Math.max(2, t + 1) },
        { partId: pB.id, count: Math.max(1, t) }
      ];
    },

    /**
     * 服飾／頭盔／防彈背心／包包合成配方（使用紡織／防具／載具材料，不需藍圖即可打造）
     */
    getApparelPartRecipe(tier = 1, slot = "shirt", itemId = "") {
      const t = Math.max(1, Math.min(5, Number(tier) || 1));
      const gearTier = this.getCraftPartsByTier(t, "gear");
      const len = gearTier.length || 1;
      const h = hashStr(itemId || `APP_${slot}_${t}`);
      const isArmorOrBag = slot === "vest" || slot === "bag" || slot === "head";

      const pA = gearTier[h % len] || CRAFT_PARTS_DATA[0];
      const pB = gearTier[(h + 1) % len] || pA;

      const req = [
        { partId: pA.id, count: isArmorOrBag ? t + 2 : t + 1 },
        { partId: pB.id, count: isArmorOrBag ? Math.max(2, t + 1) : Math.max(1, t) }
      ];

      if (t >= 2) {
        const lowerGear = this.getCraftPartsByTier(t - 1, "gear");
        if (lowerGear.length > 0) {
          req.push({ partId: lowerGear[(h >>> 2) % lowerGear.length].id, count: isArmorOrBag ? t + 1 : t });
        }
      }
      if (isArmorOrBag && t >= 3) {
        const metalPool = this.getCraftPartsByTier(Math.min(t, 4), "weapon");
        if (metalPool.length > 0) {
          req.push({ partId: metalPool[(h >>> 4) % metalPool.length].id, count: Math.max(1, t - 1) });
        }
      }
      return req;
    },

    /**
     * 突圍模式專用實戰補給掉落（以戰養戰：醫療針／抗彈板／投擲物／腎上腺素／濾毒罐／彈藥）
     */
    rollExtractionSupplyDrop(isHard = false) {
      const r = Math.random();
      if (r < 0.22) return { kind: "inv", id: "med", count: isHard ? 2 : 1, icon: "px:med", label: `醫療針劑 x${isHard ? 2 : 1}` };
      if (r < 0.42) return { kind: "inv", id: "plate", count: isHard ? 2 : 1, icon: "px:plate", label: `抗彈板 x${isHard ? 2 : 1}` };
      if (r < 0.48) return { kind: "inv", id: "gasFilter", count: 1, icon: "px:gas_filter", label: "防毒濾毒罐 x1" };
      if (r < 0.64) {
        const gPool = [
          { id: "frag",  icon: "px:frag",  label: "破片手榴彈" },
          { id: "flash", icon: "px:flash", label: "戰術閃光彈" },
          { id: "smoke", icon: "px:smoke", label: "戰術煙霧彈" },
        ];
        const g = gPool[Math.floor(Math.random() * gPool.length)];
        return { kind: "inv", id: g.id, count: 1, icon: g.icon, label: `${g.label} x1` };
      }
      if (r < 0.78) {
        const bPool = isHard
          ? [
              { id: "adrA",   icon: "px:adr_a",   label: "腎上腺素A" },
              { id: "adrB",   icon: "px:adr_b",   label: "腎上腺素B" },
              { id: "adrC",   icon: "px:adr_c",   label: "腎上腺素C" },
              { id: "apAmmo", icon: "px:ap_ammo", label: "穿甲彈匣" },
            ]
          : [
              { id: "sedative", icon: "px:sedative", label: "神經鎮靜劑" },
              { id: "adrB",     icon: "px:adr_b",    label: "腎上腺素B" },
              { id: "adrC",     icon: "px:adr_c",    label: "腎上腺素C" },
            ];
        const b = bPool[Math.floor(Math.random() * bPool.length)];
        return { kind: "inv", id: b.id, count: 1, icon: b.icon, label: `${b.label} x1` };
      }
      const ammoPool = isHard
        ? [
            { cal: "556", qty: 30, icon: "px:ammo_556", label: "5.56mm 彈藥 x30" },
            { cal: "762", qty: 20, icon: "px:ammo_762", label: "7.62mm 彈藥 x20" },
            { cal: "338", qty: 10, icon: "px:ammo_338", label: ".338 狙擊彈 x10" },
            { cal: "12g", qty: 12, icon: "px:ammo_12g", label: "12G 霰彈 x12" },
          ]
        : [
            { cal: "9mm", qty: 30, icon: "px:ammo_9mm", label: "9mm 彈藥 x30" },
            { cal: "556", qty: 30, icon: "px:ammo_556", label: "5.56mm 彈藥 x30" },
            { cal: "12g", qty: 8,  icon: "px:ammo_12g", label: "12G 霰彈 x8" },
            { cal: "762", qty: 15, icon: "px:ammo_762", label: "7.62mm 彈藥 x15" },
          ];
      const a = ammoPool[Math.floor(Math.random() * ammoPool.length)];
      return { kind: "ammo", id: a.cal, count: a.qty, icon: a.icon, label: a.label };
    },

    getAnyItem(id) {
      return lootMap[id] || craftPartMap[id] || SUPPLIES_DATA[id] || ARMOR_DATA[id] || backpackMap[id] || null;
    },

    getLootByTier(tier) {
      return LOOT_ITEMS_DATA.filter((item) => item.tier === tier);
    },

    rollRandomLoot(playerCount = 1, isHard = false) {
      const bonus = Math.min(0.18, Math.max(0, playerCount - 1) * 0.03) + (isHard ? 0.14 : 0);
      const r = Math.random();
      let tier = 1;
      if (r < 0.03 + bonus * 0.30)      tier = 5;
      else if (r < 0.12 + bonus * 0.55) tier = 4;
      else if (r < 0.30 + bonus * 0.80) tier = 3;
      else if (r < 0.58 + bonus)        tier = 2;
      else                              tier = 1;

      const pool = this.getLootByTier(tier);
      return pool[Math.floor(Math.random() * pool.length)];
    },

    calcCarryStatus(currentWeight, maxWeight, adrenalineActive = false) {
      const cap = Math.max(1, maxWeight || 35);
      const pct = Math.round((currentWeight / cap) * 100);
      let state = "light";
      let spreadPenalty = 1.0;
      let speedMult = 1.0;

      if (pct >= 100) {
        state = "overload";
        spreadPenalty = 1.65;
        speedMult = 0.65;
      } else if (pct >= 75) {
        state = "heavy";
        spreadPenalty = 1.30;
        speedMult = 0.85;
      } else if (pct >= 50) {
        state = "normal";
        spreadPenalty = 1.08;
        speedMult = 0.96;
      }

      if (adrenalineActive) {
        spreadPenalty = 1.0;
        speedMult = Math.max(1.0, speedMult + 0.15);
      }

      return {
        weight: Number(currentWeight.toFixed(2)),
        maxWeight: cap,
        pct,
        state,
        spreadPenalty,
        speedMult
      };
    }
  };

  // 掛載至全域 window
  global.HONOR_TO_COINS_RATE = HONOR_TO_COINS_RATE;
  global.RARITY_TIERS = RARITY_TIERS;
  global.BACKPACKS_DATA = BACKPACKS_DATA;
  global.ARMOR_DATA = ARMOR_DATA;
  global.SUPPLIES_DATA = SUPPLIES_DATA;
  global.INV_ITEM_SPECS = INV_ITEM_SPECS;
  global.CRAFT_PARTS_DATA = CRAFT_PARTS_DATA;
  global.STASH_CONFIG = STASH_CONFIG;
  global.LOOT_ITEMS_DATA = LOOT_ITEMS_DATA;
  global.ItemDB = ItemDB;
})(window);
