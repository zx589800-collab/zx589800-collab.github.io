// ==========================================================
// GLOBAL AR HUNT V11.5 - 積分造型商店資料庫 (skins_data.js)
// 1. 全版本對齊 V11.5，8 款造型圖示改用原創像素語意鍵 (px:*)，被動標籤零 Emoji
// 2. 區分「純外觀造型 (cosmetic)」與「戰術造型 (tactical)」兩大類，生化防疫官同步標明喪屍毒霧抗性
// 3. 所有造型僅覆蓋 3D 人物外觀，100% 保留玩家原有頭盔、防彈衣與背包負重數值
// ==========================================================
import { getCurrentLang } from "./i18n.js?v=11.5";

export const SKINS_CATALOG = [
  {
    id: "skin_desert_ghost",
    category: "cosmetic",
    icon: "px:boonie",
    pricePts: 180,
    rarity: "精良",
    rarityColor: "#4ade80",
    name: { zh: "沙漠幽靈", "zh-CN": "沙漠幽灵", en: "Desert Ghost", ja: "デザートゴースト", ko: "데저트 고스트" },
    desc: {
      zh: "沙色奔尼帽配野戰迷彩與琥珀護目鏡，融入荒漠與城市沙塵地形。",
      en: "Sand boonie hat, desert combat fatigues, and amber tactical visor.",
      ja: "砂漠迷彩とブーニーハット、アンバーバイザーの軽装スタイル。",
    },
    perkLabel: "",
    perk: null,
    visual: {
      headStyle: "boonie", headCol: 0xb4976b, headAcc: 0x785d38,
      visorCol: 0xf59e0b,
      shirtStyle: "frog", shirtCol: 0xc2a878, shirtAcc: 0x8c734b,
      vestStyle: "rig", vestCol: 0x9c8256, vestAcc: 0x5c4a2d,
      pantsStyle: "kneepad", pantsCol: 0xa68c60, pantsAcc: 0x4b3c25,
      shoeStyle: "boot", shoeCol: 0x785d38, shoeAcc: 0x3f2e18,
      bagStyle: "medium", bagCol: 0x8c734b, bagAcc: 0x4b3c25,
    },
  },
  {
    id: "skin_arctic_wolf",
    category: "cosmetic",
    icon: "px:helmet",
    pricePts: 220,
    rarity: "精良",
    rarityColor: "#38bdf8",
    name: { zh: "極地雪狼", "zh-CN": "极地雪狼", en: "Arctic Wolf", ja: "アークティックウルフ", ko: "아크틱 울프" },
    desc: {
      zh: "純白雪地突擊服與冰藍光學鏡片，俐落高冷的極地特勤塗裝。",
      en: "Snow-white assault gear paired with icy blue tactical optics.",
      ja: "純白の雪原迷彩とアイスブルーバイザーの極地特務装備。",
    },
    perkLabel: "",
    perk: null,
    visual: {
      headStyle: "fast", headCol: 0xe2e8f0, headAcc: 0x94a3b8,
      visorCol: 0x38bdf8,
      shirtStyle: "tactical", shirtCol: 0xf1f5f9, shirtAcc: 0xcbd5e1,
      vestStyle: "plate", vestCol: 0xdbeafe, vestAcc: 0x64748b,
      pantsStyle: "kneepad", pantsCol: 0xe2e8f0, pantsAcc: 0x475569,
      shoeStyle: "tactical", shoeCol: 0x94a3b8, shoeAcc: 0x38bdf8,
      bagStyle: "medium", bagCol: 0xcbd5e1, bagAcc: 0x475569,
    },
  },
  {
    id: "skin_neon_cyber",
    category: "cosmetic",
    icon: "px:exo_helm",
    pricePts: 320,
    rarity: "史詩",
    rarityColor: "#22d3ee",
    name: { zh: "霓虹賽博", "zh-CN": "霓虹赛博", en: "Cyber Neon", ja: "サイバーネオン", ko: "사이버 네온" },
    desc: {
      zh: "消光黑奈米外甲搭配青藍自發光護目鏡與光條，夜戰辨識度拉滿。",
      en: "Matte-black nano armor lined with glowing cyan cybernetic accents.",
      ja: "マットブラックのナノ装甲にシアン発光ラインを備えた近未来スキン。",
    },
    perkLabel: "",
    perk: null,
    visual: {
      headStyle: "exo", headCol: 0x0f172a, headAcc: 0x22d3ee,
      visorCol: 0x22d3ee,
      shirtStyle: "exo", shirtCol: 0x111827, shirtAcc: 0x0891b2,
      vestStyle: "exo", vestCol: 0x0f172a, vestAcc: 0x22d3ee,
      pantsStyle: "exo", pantsCol: 0x111827, pantsAcc: 0x22d3ee,
      shoeStyle: "exo", shoeCol: 0x0f172a, shoeAcc: 0x22d3ee,
      bagStyle: "exo", bagCol: 0x0f172a, bagAcc: 0x22d3ee,
    },
  },
  {
    id: "skin_crimson_reaper",
    category: "cosmetic",
    icon: "px:altyn",
    pricePts: 380,
    rarity: "史詩",
    rarityColor: "#f43f5e",
    name: { zh: "緋紅死神", "zh-CN": "绯红死神", en: "Crimson Reaper", ja: "クリムゾンリーパー", ko: "크림슨 리퍼" },
    desc: {
      zh: "黑曜石重型阿爾金面罩與暗紅裝甲飾條，專為重火攻堅打造的威壓外觀。",
      en: "Obsidian Altyn visor and dark crimson heavy tactical armor.",
      ja: "漆黒のアルティンヘルメットと深紅の重装甲が放つ圧倒的威圧感。",
    },
    perkLabel: "",
    perk: null,
    visual: {
      headStyle: "altyn", headCol: 0x18181b, headAcc: 0x991b1b,
      visorCol: 0xf43f5e,
      shirtStyle: "combat", shirtCol: 0x27272a, shirtAcc: 0x7f1d1d,
      vestStyle: "heavy", vestCol: 0x18181b, vestAcc: 0x991b1b,
      pantsStyle: "armor", pantsCol: 0x18181b, pantsAcc: 0x7f1d1d,
      shoeStyle: "heavy", shoeCol: 0x09090b, shoeAcc: 0x991b1b,
      bagStyle: "large", bagCol: 0x18181b, bagAcc: 0x7f1d1d,
    },
  },
  {
    id: "skin_shadow_ops",
    category: "tactical",
    icon: "px:skin",
    pricePts: 520,
    rarity: "戰術",
    rarityColor: "#a855f7",
    name: { zh: "暗影特勤", "zh-CN": "暗影特勤", en: "Shadow Ops", ja: "シャドウオプス", ko: "섀도우 옵스" },
    desc: {
      zh: "全黑低可視度 FAST 戰術盔與輕量化護甲配置，專精快速換彈與室內突襲。",
      en: "Low-vis matte black FAST helmet & rig tuned for rapid reloads.",
      ja: "漆黒のFASTヘルメットと軽量装備。高速リロードに特化。",
    },
    perkLabel: "戰術被動：換彈速度 +5%",
    perk: { reloadSpeedBonus: 0.05 },
    visual: {
      headStyle: "fast", headCol: 0x0f172a, headAcc: 0x334155,
      visorCol: 0xa855f7,
      shirtStyle: "tactical", shirtCol: 0x090d16, shirtAcc: 0x1e293b,
      vestStyle: "plate", vestCol: 0x0f172a, vestAcc: 0x334155,
      pantsStyle: "kneepad", pantsCol: 0x090d16, pantsAcc: 0x1e293b,
      shoeStyle: "tactical", shoeCol: 0x090d16, shoeAcc: 0xa855f7,
      bagStyle: "small", bagCol: 0x0f172a, bagAcc: 0x334155,
    },
  },
  {
    id: "skin_biohazard",
    category: "tactical",
    icon: "px:biohazard",
    pricePts: 620,
    rarity: "戰術",
    rarityColor: "#eab308",
    name: { zh: "生化防疫官", "zh-CN": "生化防疫官", en: "Biohazard Unit", ja: "バイオハザード隊", ko: "바이오하자드 대원" },
    desc: {
      zh: "全封閉防化黃黑光學面罩，抗閃光濾鏡可減緩致盲並強化喪屍毒霧抗性。",
      en: "Sealed yellow/black hazmat exo suit with anti-flash & toxin visor.",
      ja: "密閉型防護スーツ。閃光軽減と毒霧耐性を備えた対バイオ仕様。",
    },
    perkLabel: "戰術被動：閃光致盲 -20% · 毒霧濾毒抗性 +25%",
    perk: { flashResist: 0.20, toxinResist: 0.25 },
    visual: {
      headStyle: "exo", headCol: 0xca8a04, headAcc: 0x4ade80,
      visorCol: 0x4ade80,
      shirtStyle: "combat", shirtCol: 0xeab308, shirtAcc: 0x18181b,
      vestStyle: "heavy", vestCol: 0x18181b, vestAcc: 0xca8a04,
      pantsStyle: "armor", pantsCol: 0xa16207, pantsAcc: 0x18181b,
      shoeStyle: "heavy", shoeCol: 0x18181b, shoeAcc: 0xeab308,
      bagStyle: "large", bagCol: 0x18181b, bagAcc: 0xeab308,
    },
  },
  {
    id: "skin_gold_commander",
    category: "tactical",
    icon: "px:crown",
    pricePts: 780,
    rarity: "傳說",
    rarityColor: "#facc15",
    name: { zh: "黃金指揮官", "zh-CN": "黄金指挥官", en: "Gold Commander", ja: "ゴールドコマンダー", ko: "골드 커맨더" },
    desc: {
      zh: "將官貝雷帽與黑金鍍層裝甲背心，戰場最高榮譽的象徵。",
      en: "Commander beret with obsidian-and-gold tactical plate armor.",
      ja: "指揮官ベレーと黒金プレートアーマー。戦場の最高栄誉の証。",
    },
    perkLabel: "戰術被動：戰利品變現與獎勵金幣 +10%",
    perk: { coinBonus: 0.10 },
    visual: {
      headStyle: "beret", headCol: 0x7f1d1d, headAcc: 0xfacc15,
      visorCol: 0xfde047,
      shirtStyle: "tactical", shirtCol: 0x18181b, shirtAcc: 0xca8a04,
      vestStyle: "exo", vestCol: 0x18181b, vestAcc: 0xfacc15,
      pantsStyle: "armor", pantsCol: 0x18181b, pantsAcc: 0xca8a04,
      shoeStyle: "exo", shoeCol: 0x09090b, shoeAcc: 0xfacc15,
      bagStyle: "exo", bagCol: 0x18181b, bagAcc: 0xfacc15,
    },
  },
  {
    id: "skin_titan_exo",
    category: "tactical",
    icon: "px:exo_suit",
    pricePts: 950,
    rarity: "傳說",
    rarityColor: "#fb923c",
    name: { zh: "泰坦外骨骼", "zh-CN": "泰坦外骨骼", en: "Titan Exo-Suit", ja: "タイタン外骨格", ko: "타이탄 엑소수트" },
    desc: {
      zh: "重型動力外骨骼框架與橘焰核心反應爐，提供輔助穩槍支撐。",
      en: "Heavy powered exoskeleton with molten-orange core stabilizer.",
      ja: "重装甲パワードスーツ。射撃時のブレを抑えるスタビライザー搭載。",
    },
    perkLabel: "戰術被動：槍身晃動 -10%",
    perk: { swayReduce: 0.10 },
    visual: {
      headStyle: "exo", headCol: 0x334155, headAcc: 0xf97316,
      visorCol: 0xfb923c,
      shirtStyle: "exo", shirtCol: 0x1e293b, shirtAcc: 0xf97316,
      vestStyle: "exo", vestCol: 0x334155, vestAcc: 0xf97316,
      pantsStyle: "exo", pantsCol: 0x1e293b, pantsAcc: 0xf97316,
      shoeStyle: "exo", shoeCol: 0x0f172a, shoeAcc: 0xf97316,
      bagStyle: "exo", bagCol: 0x334155, bagAcc: 0xf97316,
    },
  },
];

export const SKINS_MAP = new Map(SKINS_CATALOG.map((s) => [s.id, s]));

export function getSkinById(id) {
  if (!id) return null;
  return SKINS_MAP.get(String(id)) || null;
}

export function getSkinLocalizedName(skin, langOverride = null) {
  if (!skin) return "";
  const code = langOverride || getCurrentLang() || "zh";
  return skin.name?.[code] || skin.name?.en || skin.name?.zh || skin.id;
}

export function getSkinLocalizedDesc(skin, langOverride = null) {
  if (!skin) return "";
  const code = langOverride || getCurrentLang() || "zh";
  return skin.desc?.[code] || skin.desc?.en || skin.desc?.zh || "";
}

export function getEquippedSkinMeta(state) {
  if (!state?.equippedSkin) return null;
  return getSkinById(state.equippedSkin);
}
