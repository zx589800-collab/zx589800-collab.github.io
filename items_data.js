/**
 * GLOBAL AR HUNT V9.6 - Items, Backpacks, Armor, Supplies, 5-Tier Craft Parts & 50 Loot Database
 * 四階背包 | 抗彈板與 250 MP 防爆盾 | 戰術藥劑 | T1~T5 五級細項零件庫 | 50種白→金戰利品 | 榮譽幣匯率(1:10)與彩券 | 三語支援
 */
(function (global) {
  "use strict";

  const ITEMS_DATA_VERSION = "9.6";
  const HONOR_TO_COINS_RATE = 10; // 定案：1 榮譽幣 = 10 戰爭信用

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
  // 2. 四階負重背包規格（無包 50格/35kg → 大型 120格/70kg）
  // =========================================================================
  const BACKPACKS_DATA = [
    {
      id: "bp_none",
      tier: 0,
      slots: 50,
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
      slots: 70,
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
      slots: 95,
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
      slots: 120,
      maxWeight: 70,
      selfWeight: 2.8,
      priceCR: 18500,
      priceMP: 40,
      visualTag: "bp_large",
      name: { zh: "III 級特勤重裝背囊", en: "Tier-3 Heavy Rucksack", ja: "大型特勤リュック" }
    }
  ];

  // =========================================================================
  // 3. 防護裝備（軀幹抗彈板、頭盔、250 MP 特勤防爆盾）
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
  // 4. 戰術補給品與特殊材料
  // =========================================================================
  const SUPPLIES_DATA = {
    med_stim: {
      id: "med_stim",
      cat: "supply",
      tier: 1,
      radialSlot: "top",
      weight: 0.15,
      maxStack: 10,
      priceCR: 450,
      priceMP: 0,
      effect: { healHP: 55, useTime: 1.8 },
      name: { zh: "戰術急救針", en: "Med-Stim", ja: "救急アンプル" },
      desc: { zh: "快速回復 55 點 HP", en: "Restores 55 HP quickly", ja: "HPを55回復" }
    },
    sedative: {
      id: "sedative",
      cat: "supply",
      tier: 2,
      radialSlot: "right",
      weight: 0.12,
      maxStack: 10,
      priceCR: 650,
      priceMP: 0,
      effect: { antiShakeSec: 45, swayMult: 0.25, useTime: 1.2 },
      name: { zh: "神經鎮靜劑", en: "Sedative", ja: "鎮静剤" },
      desc: { zh: "45 秒內大幅抑制殘血手抖與開鏡晃動", en: "Suppresses hand tremor for 45s", ja: "45秒間、手ブレを大幅に抑制" }
    },
    adrenaline: {
      id: "adrenaline",
      cat: "supply",
      tier: 3,
      radialSlot: "left",
      weight: 0.15,
      maxStack: 8,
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
      maxStack: 4,
      priceCR: 850,
      priceMP: 0,
      effect: { repairArmor: 100, useTime: 2.5 },
      name: { zh: "備用抗彈插板", en: "Spare Armor Plate", ja: "予備防弾プレート" },
      desc: { zh: "局內替換受損插板，回復 100 點抗彈板耐久", en: "Restores 100 armor plate durability", ja: "防弾プレート耐久を100回復" }
    },
    tech_stone: {
      id: "tech_stone",
      cat: "material",
      tier: 4,
      weight: 0.2,
      maxStack: 50,
      priceCR: 0,
      priceMP: 30,
      effect: null,
      name: { zh: "技術祕石", en: "Tech Core Stone", ja: "技術秘石" },
      desc: { zh: "軍械工作台打造槍械時可投入，提升成功率並提高失敗退料比例", en: "Boosts crafting success rate & refund ratio", ja: "武器製作の成功率と失敗時の返却率を上昇" }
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
      weight: 0,       // 不佔重量
      slots: 1,        // 佔 1 格
      maxStack: 1,     // 每人每月限購 1 張
      priceCoins: 100, // 遊戲幣商店 100 戰爭信用購買
      effect: null,
      name: { zh: "月度續獎池彩券", en: "Monthly Jackpot Ticket", ja: "月間ジャックポット抽選券" },
      desc: { zh: "每月限購 1 張（佔 1 格、0 kg），月底抽出 3 名幸運兒平分交易所抽成續獎池", en: "1 per month (1 slot, 0kg). 3 winners split the exchange tax pool.", ja: "月1枚限定（1枠・0kg）。月末に3名が取引所プールを山分け" }
    }
  };

  // =========================================================================
  // 5. V9.6 T1~T5 五級細項合成零件庫（每級 3 項，共 15 種，依等級決定掉落率）
  // =========================================================================
  function partItem(id, tier, icon, nameZh, nameEn, nameJa, weight, baseCoins, dropWeight, honorTrade = false) {
    return {
      id,
      tier,               // 1 ~ 5
      icon,
      weight,
      baseCoins,          // 交易所基準價（戰爭信用），玩家定價限 ±20%
      baseHonor: honorTrade ? Math.max(1, Math.round(baseCoins / HONOR_TO_COINS_RATE)) : 0,
      honorTrade,         // T4/T5 支援榮譽幣交易
      dropWeight,         // 同池抽取權重（等級越高越稀少）
      name: { zh: nameZh, en: nameEn, ja: nameJa }
    };
  }

  const CRAFT_PARTS_DATA = [
    // T1 普通基礎零件（高掉落率）
    partItem("p1_screw",  1, "🔩", "工業螺絲組",     "Industrial Screws",    "工業ネジセット",     0.12,  18, 36, false),
    partItem("p1_spring", 1, "🌀", "基礎復進彈簧",   "Recoil Spring",        "基本リコイルバネ",   0.10,  20, 34, false),
    partItem("p1_steel",  1, "🧱", "冷軋鋼板片",     "Cold-Rolled Steel",    "冷間圧延鋼板",       0.25,  22, 30, false),

    // T2 精良戰術零件
    partItem("p2_carbon", 2, "🥢", "強化碳纖護管",   "Carbon Fiber Tube",    "強化カーボン管",     0.18,  45, 22, false),
    partItem("p2_bear",   2, "⚙️", "精密鋼珠軸承",   "Precision Bearing",    "精密ベアリング",     0.15,  50, 20, false),
    partItem("p2_alloy",  2, "🪙", "鋁合金機匣胚料", "Alloy Receiver Blank", "アルミレシーバー材", 0.30,  55, 18, false),

    // T3 軍規改裝零件
    partItem("p3_lens",   3, "🔍", "軍規鍍膜鏡片",   "Mil-Spec Coated Lens", "軍規光学レンズ",     0.12, 110, 12, false),
    partItem("p3_poly",   3, "🧩", "戰術聚合物組件", "Tactical Polymer Kit", "戦術ポリマー部品",   0.22, 120, 11, false),
    partItem("p3_gas",    3, "🧪", "高壓導氣活塞",   "Gas Piston Assembly",  "高圧ガスピストン",   0.26, 130, 10, false),

    // T4 機密特勤零件（支援榮譽幣交易）
    partItem("p4_ti",     4, "🛡️", "鈦合金槍機組",   "Titanium Bolt Group",  "チタンボルト組",     0.28, 260,  5, true),
    partItem("p4_chip",   4, "💾", "熱成像感測晶片", "Thermal Sensor Chip",  "サーマル制御チップ", 0.08, 290,  4, true),
    partItem("p4_barrel", 4, "🔧", "氮化精密槍管胚", "Nitride Match Barrel", "窒化精密バレル材",   0.45, 310,  4, true),

    // T5 珍品實驗零件（極低掉落率，支援榮譽幣交易）
    partItem("p5_quant",  5, "💠", "量子校準核心",   "Quantum Calib Core",   "量子較正コア",       0.15, 620,  2, true),
    partItem("p5_coil",   5, "⚡", "實驗室超導線圈", "Superconductor Coil",  "超電導コイル",       0.32, 680,  1.5, true),
    partItem("p5_tung",   5, "👑", "航太碳化鎢核心", "Tungsten Carbide Core","航空タングステン核", 0.50, 750,  1, true),
  ];

  // =========================================================================
  // 6. 雲端倉庫規格（150 ~ 400 格，僅限安全區，戰鬥/PVP結束後鎖定 60 秒）
  // =========================================================================
  const STASH_CONFIG = {
    baseSlots: 150,
    maxSlots: 400,
    combatLockCooldownSec: 60,
    upgrades: [
      { level: 1, slots: 150, costCR: 0,     costMP: 0 },
      { level: 2, slots: 200, costCR: 15000, costMP: 0 },
      { level: 3, slots: 250, costCR: 32000, costMP: 20 },
      { level: 4, slots: 320, costCR: 55000, costMP: 50 },
      { level: 5, slots: 400, costCR: 90000, costMP: 100 }
    ]
  };

  // =========================================================================
  // 7. 50 種白→金全光譜戰利品資料庫（突圍核心物資）
  // =========================================================================
  function loot(id, tier, cat, nameZh, nameEn, nameJa, weight, sellCR) {
    return {
      id,
      tier,
      cat,
      slots: 1,
      weight,
      sellCR,
      name: { zh: nameZh, en: nameEn, ja: nameJa }
    };
  }

  const LOOT_ITEMS_DATA = [
    // --- Tier 1 白色普通物資 (15 種: L01 ~ L15) ---
    loot("L01", 1, "parts",       "戰術絕緣膠帶",   "Insulating Tape",    "絶縁テープ",         0.15,  180),
    loot("L02", 1, "parts",       "工業螺絲組",     "Screw Pack",         "ネジセット",         0.30,  210),
    loot("L03", 1, "parts",       "生鏽金屬彈簧",   "Metal Spring",       "金属スプリング",     0.25,  240),
    loot("L04", 1, "parts",       "尼龍束帶包",     "Zip Ties",           "結束バンド",         0.10,  160),
    loot("L05", 1, "parts",       "簡易打火機",     "Cricket Lighter",    "ライター",           0.08,  150),
    loot("L06", 1, "parts",       "傘繩線軸",       "Paracord Spool",     "パラコード",         0.35,  280),
    loot("L07", 1, "parts",       "舊銅線捲",       "Copper Wire",        "銅線コイル",         0.40,  260),
    loot("L08", 1, "medical",     "無菌紗布捲",     "Sterile Bandage",    "滅菌包帯",           0.12,  220),
    loot("L09", 1, "medical",     "碘酒消毒棉片",   "Alcohol Swabs",      "消毒綿",             0.10,  190),
    loot("L10", 1, "electronics", "鹼性電池組",     "AA Battery Pack",    "乾電池パック",       0.20,  250),
    loot("L11", 1, "electronics", "破損計算機",     "Old Calculator",     "古い電卓",           0.25,  230),
    loot("L12", 1, "parts",       "鋁合金水壺",     "Aluminum Canteen",   "アルミ水筒",         0.45,  290),
    loot("L13", 1, "parts",       "多功能摺疊刀",   "Pocket Knife",       "折り畳みナイフ",     0.22,  320),
    loot("L14", 1, "parts",       "槍油保養罐",     "Gun Oil Spray",      "ガンオイル",         0.35,  340),
    loot("L15", 1, "intel",       "過期公園導覽圖", "Old Park Map",       "古い公園地図",       0.05,  170),

    // --- Tier 2 綠色精良物資 (12 種: L16 ~ L27) ---
    loot("L16", 2, "parts",       "強化碳纖管",     "Carbon Tube",        "カーボンパイプ",     0.55,  620),
    loot("L17", 2, "parts",       "軍用活動扳手",   "Military Wrench",    "軍用レンチ",         0.80,  580),
    loot("L18", 2, "parts",       "高壓潤滑劑",     "High-Press Lube",    "高圧潤滑剤",         0.40,  640),
    loot("L19", 2, "medical",     "戰地止血帶",     "CAT Tourniquet",     "止血帯",             0.18,  720),
    loot("L20", 2, "medical",     "生理食鹽水袋",   "Saline Bag",         "生理食塩水",         0.50,  680),
    loot("L21", 2, "electronics", "高容量鋰電芯",   "Li-Ion Cell",        "リチウム電池",       0.30,  750),
    loot("L22", 2, "electronics", "軍規無線電天線", "Radio Antenna",      "無線アンテナ",       0.35,  790),
    loot("L23", 2, "electronics", "微型電路板",     "Micro PCB",          "小型基板",           0.20,  820),
    loot("L24", 2, "electronics", "破損測距儀",     "Damaged Rangefinder","破損距離計",         0.45,  880),
    loot("L25", 2, "intel",       "特勤識別狗牌",   "PMC Dogtag",         "認識票",             0.05,  950),
    loot("L26", 2, "valuable",    "銀質懷錶",       "Silver Pocket Watch","銀の懐中時計",       0.15,  920),
    loot("L27", 2, "parts",       "克維拉纖維布",   "Kevlar Fabric",      "ケブラー繊維",       0.60,  860),

    // --- Tier 3 藍色軍規物資 (10 種: L28 ~ L37) ---
    loot("L28", 3, "electronics", "軍用加密隨身碟", "Encrypted USB",      "暗号化USB",          0.08, 1850),
    loot("L29", 3, "electronics", "光學鍍膜鏡片",   "Optical Lens",       "光学レンズ",         0.25, 1950),
    loot("L30", 3, "electronics", "軍用對講機",     "Tactical Radio",     "軍用トランシーバー", 0.65, 2100),
    loot("L31", 3, "parts",       "精密陀螺儀模組", "Gyro Module",        "ジャイロモジュール", 0.45, 2250),
    loot("L32", 3, "parts",       "鈦合金槍機組件", "Titanium Bolt Part", "チタンボルト部品",   0.70, 2400),
    loot("L33", 3, "medical",     "野戰手術工具組", "Field Surgery Kit",  "野戦手術キット",     0.90, 2300),
    loot("L34", 3, "intel",       "裝甲車巡邏路線圖","APC Patrol Intel",  "装甲車巡回ルート",   0.10, 2600),
    loot("L35", 3, "electronics", "固態硬碟陣列",   "Military SSD",       "軍用SSD",            0.30, 2500),
    loot("L36", 3, "valuable",    "紀念金幣",       "Commemorative Coin", "記念金貨",           0.12, 2750),
    loot("L37", 3, "parts",       "高純度火藥罐",   "Smokeless Powder",   "無煙火薬缶",         1.10, 2200),

    // --- Tier 4 紫色機密物資 (8 種: L38 ~ L45) ---
    loot("L38", 4, "electronics", "熱成像感測核心", "Thermal Sensor",     "サーマルセンサー",   0.60, 5200),
    loot("L39", 4, "electronics", "軍用衛星通訊器", "SatCom Terminal",    "衛星通信端末",       1.40, 5800),
    loot("L40", 4, "intel",       "機密實驗室磁卡", "Lab Keycard",        "機密カードキー",     0.05, 6400),
    loot("L41", 4, "electronics", "無人機飛控晶片", "UAV Flight Chip",    "ドローン制御チップ", 0.25, 5500),
    loot("L42", 4, "parts",       "裝甲車反應裝甲塊","ERA Armor Brick",   "爆発反応装甲",       3.20, 6100),
    loot("L43", 4, "medical",     "實驗型再生血清", "Regen Serum",        "実験再生血清",       0.35, 5900),
    loot("L44", 4, "valuable",    "高階機械潛水錶", "Luxury Diver Watch", "高級ダイバーズ時計", 0.20, 6800),
    loot("L45", 4, "intel",       "特勤指揮部密碼本","Command Cipher",   "司令部暗号書",       0.40, 6200),

    // --- Tier 5 金色頂級珍品 (5 種: L46 ~ L50) ---
    loot("L46", 5, "valuable",    "999.9 軍儲金條", "24K Gold Bullion",   "純金インゴット",     1.00, 14500),
    loot("L47", 5, "electronics", "量子加密伺服器", "Quantum Drive",      "量子暗号ドライブ",   1.80, 16800),
    loot("L48", 5, "valuable",    "未切割工業紅鑽", "Uncut Red Diamond",  "未研磨レッドダイヤ", 0.15, 18500),
    loot("L49", 5, "intel",       "黑盒飛航記錄器", "Aircraft Black Box", "ブラックボックス",   3.50, 19200),
    loot("L50", 5, "valuable",    "特勤金質勳章盒", "Golden Medal Case",  "特勤黄金勲章",       0.60, 22000)
  ];

  // =========================================================================
  // 8. 統一查詢與負重懲罰計算工具（ItemDB）
  // =========================================================================
  const lootMap = Object.create(null);
  LOOT_ITEMS_DATA.forEach((item) => { lootMap[item.id] = item; });

  const backpackMap = Object.create(null);
  BACKPACKS_DATA.forEach((bp) => { backpackMap[bp.id] = bp; });

  const craftPartMap = Object.create(null);
  CRAFT_PARTS_DATA.forEach((pt) => { craftPartMap[pt.id] = pt; });

  const ItemDB = {
    version: ITEMS_DATA_VERSION,
    honorToCoinsRate: HONOR_TO_COINS_RATE,
    totalLootCount: LOOT_ITEMS_DATA.length,
    totalCraftPartsCount: CRAFT_PARTS_DATA.length,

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

    getCraftPartsByTier(tier) {
      return CRAFT_PARTS_DATA.filter((pt) => pt.tier === tier);
    },

    /**
     * 依等級掉落率抽取細項零件（等級越高權重越低）
     * @param {number} maxTier 允許掉落的最高階級 (1~5)
     * @param {number} minTier 允許掉落的最低階級 (1~5)
     */
    rollCraftPart(maxTier = 5, minTier = 1) {
      const lo = Math.max(1, Math.min(5, minTier));
      const hi = Math.max(lo, Math.min(5, maxTier));
      const pool = CRAFT_PARTS_DATA.filter((pt) => pt.tier >= lo && pt.tier <= hi);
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
     * 依槍枝等級產生對應的 T1~T5 細項零件需求配方
     */
    getWeaponPartRecipe(tier = 1, isHeavy = false) {
      const t = Math.max(1, Math.min(5, Number(tier) || 1));
      const partsOfTier = this.getCraftPartsByTier(t);
      const primary = partsOfTier[0] || CRAFT_PARTS_DATA[0];
      const secondary = partsOfTier[1] || primary;
      const req = [
        { partId: primary.id, count: isHeavy ? t + 2 : t + 1 },
        { partId: secondary.id, count: isHeavy ? t + 1 : Math.max(1, t) }
      ];
      // T4 以上重武額外需要 1 個 T5 珍品核心零件
      if (t >= 4 && isHeavy) {
        const t5Parts = this.getCraftPartsByTier(5);
        if (t5Parts[0]) req.push({ partId: t5Parts[0].id, count: 1 });
      }
      return req;
    },

    /**
     * 依配件等級產生細項零件需求
     */
    getAttachmentPartRecipe(tier = 1) {
      const t = Math.max(1, Math.min(5, Number(tier) || 1));
      const partsOfTier = this.getCraftPartsByTier(t);
      const picked = partsOfTier[2] || partsOfTier[0] || CRAFT_PARTS_DATA[0];
      return [{ partId: picked.id, count: Math.max(1, t) }];
    },

    getAnyItem(id) {
      return lootMap[id] || craftPartMap[id] || SUPPLIES_DATA[id] || ARMOR_DATA[id] || backpackMap[id] || null;
    },

    getLootByTier(tier) {
      return LOOT_ITEMS_DATA.filter((item) => item.tier === tier);
    },

    rollRandomLoot(playerCount = 1) {
      const bonus = Math.min(0.18, Math.max(0, playerCount - 1) * 0.03);
      const r = Math.random();
      let tier = 1;
      if (r < 0.03 + bonus * 0.25)      tier = 5;
      else if (r < 0.12 + bonus * 0.50) tier = 4;
      else if (r < 0.30 + bonus * 0.75) tier = 3;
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
  global.CRAFT_PARTS_DATA = CRAFT_PARTS_DATA;
  global.STASH_CONFIG = STASH_CONFIG;
  global.LOOT_ITEMS_DATA = LOOT_ITEMS_DATA;
  global.ItemDB = ItemDB;
})(window);
