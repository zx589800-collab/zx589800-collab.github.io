/**
 * GLOBAL AR HUNT V11.5 - 服飾、防彈背心與多階包包獨立資料庫 (apparel_data.js)
 * 6 大類共 44 款：帽子/頭盔 (head)、衣服 (shirt)、外衣/防彈背心 (vest)、褲子 (pants)、鞋子 (shoes)、包包 (bag)
 * 全數移除系統 Emoji（全面改為 px:* 像素圖示代碼由 pixel_icons.js 繪製），完整保留合成與 3D／紙娃娃即時換裝資料
 */
(function (global) {
  "use strict";

  const APPAREL_DATA_VERSION = "11.5";

  const APPAREL_SLOTS = [
    { id: "head",  icon: "px:helmet", label: "帽子/頭盔" },
    { id: "shirt", icon: "px:shirt",  label: "衣服" },
    { id: "vest",  icon: "px:vest",   label: "外衣/防彈背心" },
    { id: "pants", icon: "px:pants",  label: "褲子" },
    { id: "shoes", icon: "px:boots",  label: "鞋子" },
    { id: "bag",   icon: "px:bag",    label: "包包" },
  ];

  function item(id, slot, tier, icon, nameZh, style, color, accent, stats = {}, starter = false) {
    return {
      id,
      slot,
      tier,
      icon,
      style,
      color,
      accent,
      starter,
      stats,
      name: { zh: nameZh },
    };
  }

  const APPAREL_DATA = [
    // ── 1. 帽子 / 頭盔 (head) ──
    item("hd_none",   "head", 1, "px:cap",       "經典戰術棒球帽",    "cap",     "#334155", "#94a3b8", { helmetHp: 0,   headReduce: 0,    desc: "輕便透氣，無防彈效果" }, true),
    item("hd_beanie", "head", 1, "px:beanie",    "暗灰針織特戰帽",    "beanie",  "#475569", "#cbd5e1", { helmetHp: 0,   headReduce: 0,    desc: "低調保暖，適合夜間行動" }, true),
    item("hd_boonie", "head", 1, "px:boonie",    "叢林迷彩奔尼帽",    "boonie",  "#3f6212", "#65a30d", { helmetHp: 0,   headReduce: 0,    desc: "寬帽簷遮陽偽裝" }),
    item("hd_beret",  "head", 2, "px:beret",     "特勤暗紅貝雷帽",    "beret",   "#991b1b", "#fbbf24", { helmetHp: 20,  headReduce: 0.20, desc: "內襯薄型防衝擊層（頭甲 20）" }),
    item("hd_pasgt",  "head", 2, "px:helmet",    "T1 PASGT 制式鋼盔", "helmet",  "#365314", "#1e293b", { helmetHp: 60,  headReduce: 0.40, helmetTier: 1, desc: "基礎防彈頭盔（頭甲 60 · 爆頭減傷 40%）" }),
    item("hd_fast",   "head", 3, "px:helmet",    "T2 FAST 高切特勤盔","fast",    "#a16207", "#1e293b", { helmetHp: 100, headReduce: 0.55, helmetTier: 2, desc: "附戰術導軌與耳機（頭甲 100 · 減傷 55%）" }),
    item("hd_altyn",  "head", 4, "px:altyn",     "T3 Altyn 重型面罩盔","altyn",  "#334155", "#64748b", { helmetHp: 150, headReduce: 0.70, helmetTier: 3, desc: "鈦合金重型防彈面罩（頭甲 150 · 減傷 70%）" }),
    item("hd_exo",    "head", 5, "px:exo_helm",  "T5 奈米光學戰術盔", "exo",     "#0f172a", "#38bdf8", { helmetHp: 210, headReduce: 0.78, helmetTier: 3, desc: "全包覆光學護目防彈盔（頭甲 210 · 減傷 78%）" }),

    // ── 2. 衣服 (shirt) ──
    item("sh_tee",    "shirt", 1, "px:shirt",    "基礎戰術短袖上衣",  "tee",     "#475569", "#334155", { desc: "標準新兵配發上衣" }, true),
    item("sh_od",     "shirt", 1, "px:shirt",    "軍綠野戰長袖衣",    "long",    "#3f6212", "#365314", { desc: "耐磨帆布野戰服" }, true),
    item("sh_urban",  "shirt", 2, "px:jacket",   "都市暗影拉鍊衫",    "combat",  "#1e293b", "#64748b", { desc: "防撕裂格紋布料，剪裁貼身" }),
    item("sh_desert", "shirt", 2, "px:shirt",    "沙漠卡其蛙服",      "frog",    "#a16207", "#78350f", { desc: "透氣排汗戰術作戰蛙服" }),
    item("sh_arctic", "shirt", 3, "px:jacket",   "極地白灰作戰服",    "combat",  "#cbd5e1", "#64748b", { desc: "高對比雪地／水泥塗裝" }),
    item("sh_nomex",  "shirt", 4, "px:flame",    "特勤阻燃防焰上衣",  "tactical","#7f1d1d", "#1e293b", { desc: "Nomex 阻燃特勤防焰材質" }),
    item("sh_stealth","shirt", 5, "px:exo_suit", "光學匿蹤複合戰衣",  "exo",     "#0f172a", "#2ef2b8", { desc: "奈米光學塗層高階作戰服" }),

    // ── 3. 外衣 / 防彈背心 (vest) ──
    item("vs_none",   "vest", 1, "px:vest",      "輕量戰術胸掛",       "rig",    "#334155", "#64748b", { maxArmorHp: 100, weight: 1.0, desc: "基礎輕量胸掛（護甲上限 100）" }, true),
    item("vs_jacket", "vest", 1, "px:jacket",    "都市防風戰術外套",   "coat",   "#1f2937", "#475569", { maxArmorHp: 140, weight: 1.5, desc: "內縫防割層夾克（護甲上限 140）" }),
    item("vs_kevlar", "vest", 2, "px:vest",      "T1 輕型克維拉背心",  "plate",  "#3f6212", "#1e293b", { maxArmorHp: 200, weight: 2.4, desc: "制式輕型防彈背心（護甲上限 200）" }, true),
    item("vs_jpc",    "vest", 3, "px:vest",      "T2 JPC 陶瓷插板背心","jpc",    "#92400e", "#334155", { maxArmorHp: 240, weight: 3.0, desc: "模組化多袋抗彈背心（護甲上限 240）" }),
    item("vs_6b43",   "vest", 3, "px:armor",     "T3 6B43 俄式重甲",   "heavy",  "#365314", "#0f172a", { maxArmorHp: 280, weight: 4.2, desc: "護肩＋護頸重型防彈甲（護甲上限 280）" }),
    item("vs_riot",   "vest", 4, "px:armor",     "T4 悍將特勤防爆甲",  "jugg",   "#1e293b", "#38bdf8", { maxArmorHp: 330, weight: 5.0, desc: "全包覆碳纖複合護甲（護甲上限 330）" }),
    item("vs_nomex",  "vest", 4, "px:flame",     "T4 阻燃特勤重背心",  "heavy",  "#450a0a", "#f59e0b", { maxArmorHp: 360, weight: 5.2, desc: "耐爆阻燃高防護背心（護甲上限 360）" }),
    item("vs_exo",    "vest", 5, "px:exo_vest",  "T5 奈米外骨骼重甲",  "exo",    "#0f172a", "#2ef2b8", { maxArmorHp: 420, weight: 4.5, desc: "奈米複合纖維＋動力承重（護甲上限 420）" }),

    // ── 4. 褲子 (pants) ──
    item("pt_cargo",  "pants", 1, "px:pants",    "基礎耐磨工裝褲",     "cargo",  "#1e293b", "#334155", { desc: "多口袋基礎耐磨長褲" }, true),
    item("pt_od",     "pants", 1, "px:pants",    "軍綠迷彩作戰褲",     "camo",   "#365314", "#1a2e05", { desc: "叢林軍綠野戰褲" }, true),
    item("pt_g3",     "pants", 2, "px:pants",    "G3 護膝戰術長褲",    "kneepad","#334155", "#0f172a", { desc: "整合硬質防撞護膝" }),
    item("pt_desert", "pants", 2, "px:pants",    "沙漠快乾特勤褲",     "kneepad","#a16207", "#451a03", { desc: "沙色高透氣特勤長褲" }),
    item("pt_arctic", "pants", 3, "px:pants",    "極地防風作戰褲",     "kneepad","#94a3b8", "#334155", { desc: "雪地塗裝加強護膝褲" }),
    item("pt_nomex",  "pants", 4, "px:flame",    "特勤阻燃防護褲",     "armor",  "#3f1d1d", "#1e293b", { desc: "防焰強化大腿護片" }),
    item("pt_exo",    "pants", 5, "px:exo_suit", "外骨骼助行戰術褲",   "exo",    "#0f172a", "#38bdf8", { desc: "附輕量化腿部助力支架" }),

    // ── 5. 鞋子 (shoes) ──
    item("ft_basic",  "shoes", 1, "px:shoes",    "基礎黑色作戰鞋",     "sneaker","#18181b", "#475569", { desc: "輕便基礎戰術鞋" }, true),
    item("ft_desert", "shoes", 1, "px:boots",    "沙漠麂皮軍靴",       "boot",   "#92400e", "#451a03", { desc: "耐磨防滑沙色高筒靴" }, true),
    item("ft_water",  "shoes", 2, "px:boots",    "軍規防水高筒靴",     "boot",   "#1e293b", "#0f172a", { desc: "全天候防水加厚鞋底" }),
    item("ft_assault","shoes", 3, "px:boots",    "輕量特勤突擊靴",     "tactical","#334155","#38bdf8", { desc: "減震緩壓輕量化戰靴" }),
    item("ft_carbon", "shoes", 4, "px:boots",    "碳纖防刺防爆靴",     "heavy",  "#0f172a", "#f59e0b", { desc: "碳纖維防穿刺強化護頭" }),
    item("ft_exo",    "shoes", 5, "px:exo_suit", "奈米減震動能戰靴",   "exo",    "#0f172a", "#2ef2b8", { desc: "頂級實驗減震動能靴" }),

    // ── 6. 包包 (bag) ──
    item("bg_waist",  "bag", 1, "px:pouch",      "基礎戰術腰包",       "waist",  "#334155", "#64748b", { maxWeight: 35,  selfWeight: 0.0, bagTier: 1, desc: "預設輕裝腰包（負重上限 35kg）" }, true),
    item("bg_sling",  "bag", 1, "px:bag",        "輕型單肩突擊包",     "small",  "#475569", "#94a3b8", { maxWeight: 42,  selfWeight: 0.9, bagTier: 1, desc: "機動單肩突擊袋（負重上限 42kg）" }),
    item("bg_assault","bag", 2, "px:bag",        "I 級輕型突擊背包",   "small",  "#3f6212", "#1e293b", { maxWeight: 50,  selfWeight: 1.2, bagTier: 2, desc: "耐磨格紋雙肩包（負重上限 50kg）" }),
    item("bg_field",  "bag", 2, "px:bag",        "II 級野戰行軍包",    "medium", "#92400e", "#451a03", { maxWeight: 60,  selfWeight: 1.8, bagTier: 3, desc: "多隔層野戰行軍包（負重上限 60kg）" }),
    item("bg_medic",  "bag", 3, "px:bag_med",    "特勤醫療大容量包",   "medium", "#991b1b", "#f8fafc", { maxWeight: 68,  selfWeight: 2.1, bagTier: 3, desc: "考杜拉軍規高容量包（負重上限 68kg）" }),
    item("bg_cordura","bag", 3, "px:bag",        "III 級 1000D 重裝包","large",  "#1e293b", "#38bdf8", { maxWeight: 76,  selfWeight: 2.5, bagTier: 4, desc: "軍規重型背負系統（負重上限 76kg）" }),
    item("bg_carbon", "bag", 4, "px:bag",        "IV 級碳纖遠征背囊",  "large",  "#0f172a", "#f59e0b", { maxWeight: 88,  selfWeight: 2.8, bagTier: 4, desc: "碳纖維內支架遠征囊（負重上限 88kg）" }),
    item("bg_exo",    "bag", 5, "px:bag_exo",    "V 級外骨骼重裝囊",   "exo",    "#0f172a", "#2ef2b8", { maxWeight: 105, selfWeight: 3.0, bagTier: 5, desc: "輕量化外骨骼承重背囊（負重上限 105kg）" }),
  ];

  const apparelMap = Object.create(null);
  APPAREL_DATA.forEach((a) => { apparelMap[a.id] = a; });

  const ApparelDB = {
    VERSION: APPAREL_DATA_VERSION,
    SLOTS: APPAREL_SLOTS,
    getAll() { return APPAREL_DATA; },
    getById(id) { return apparelMap[id] || null; },
    getBySlot(slot) {
      return APPAREL_DATA
        .filter((a) => a.slot === slot)
        .sort((a, b) => (a.tier - b.tier) || a.id.localeCompare(b.id));
    },
    getStarterIds() {
      return APPAREL_DATA.filter((a) => a.starter).map((a) => a.id);
    },
    getDefaultEquipped() {
      return {
        head: "hd_none",
        shirt: "sh_tee",
        vest: "vs_kevlar",
        pants: "pt_cargo",
        shoes: "ft_basic",
        bag: "bg_waist",
      };
    },
  };

  global.APPAREL_SLOTS = APPAREL_SLOTS;
  global.APPAREL_DATA = APPAREL_DATA;
  global.ApparelDB = ApparelDB;
})(window);
