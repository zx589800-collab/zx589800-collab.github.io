// ==========================================================
// GLOBAL AR HUNT v10.5.2 - 第一人稱真 3D 體素槍械、立體中空覘孔機瞄與殘血手部抖動 (weapons_3d.js 上半部)
// 1. 內建全 110 支槍械真實外觀規格表 (REAL_WEAPON_SPECS)，涵蓋 9 大類真實塗裝、槍管、護木、槍托與專屬特徵
// 2. 新增立體中空覘孔（3D Torus 環形覘孔＋兩側護耳＋微光點），精準對齊前方準星與視野中央
// 3. 新增殘血／高壓狀態下 3D 槍身與雙手雙頻顫抖效果（鎮靜劑可有效抑震）
// 4. 完整保留拋殼口 3D 校準、輕機槍射擊彈鏈捲動進彈與左手扶鏈換彈動畫
// ==========================================================
import {
  THREE, initScene3D, isScene3DReady, getScene3D,
  getVoxelMaterial, createVoxelBox, renderScene3D, projectViewmodelPointToScreen,
} from "./scene3d.js?v=10.0";
import { playReloadStage } from "./audio.js?v=10.0";

const THROWABLE_IDS = new Set(["frag", "smoke", "flash"]);
const SIDEARM_GL_IDS = new Set(["P13", "P14"]);
const REVOLVER_GL_IDS = new Set(["R06", "R07"]);
const BREAK_GL_IDS = new Set(["P13", "P14", "R01", "R03"]);
const PUMP_GL_IDS = new Set(["R10"]);
const FRONT_LOAD_ROCKET_IDS = new Set(["R02"]);
const BELT_LMG_IDS = new Set(["L02", "L03", "L05", "L06", "L07", "L08", "L09", "L10", "L11"]);
const MAG_SHOTGUN_IDS = new Set(["SG05", "SG06", "SG07", "SG08", "SG11"]);
const SILENCED_INTEGRAL_IDS = new Set(["A12", "D07", "S12"]);

// ── 全 110 支實槍獨立視覺規格表（依現實槍型配色、構型與專屬特徵定義） ──
const REAL_WEAPON_SPECS = {
  // [1] 手槍 Pistol (P01 ~ P18)
  P01: { b: 0xc2b280, d: 0x8b7d5b, f: 0x3f3a2e, m: 0x1e293b, a: 0x22c55e, L: 0.00, style: "m9" },
  P02: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x334155, a: 0x22c55e, L: 0.00, style: "classic" },
  P03: { b: 0x334155, d: 0x1e293b, f: 0x78350f, m: 0x475569, a: 0xfacc15, L: 0.01, style: "1911" },
  P04: { b: 0x3f3f46, d: 0x27272a, f: 0x18181b, m: 0x27272a, a: 0x38bdf8, L: 0.01, style: "usp" },
  P05: { b: 0x27272a, d: 0x18181b, f: 0x18181b, m: 0x1e293b, a: 0x22c55e, L: -0.01, style: "glock" },
  P06: { b: 0x334155, d: 0x1e293b, f: 0x2563eb, m: 0x1e293b, a: 0xef4444, L: 0.01, style: "cz75" },
  P07: { b: 0x27272a, d: 0x18181b, f: 0x18181b, m: 0x1e293b, a: 0xef4444, L: 0.01, style: "g18c" },
  P08: { b: 0x3f3f46, d: 0x27272a, f: 0x1e293b, m: 0x334155, a: 0xfacc15, L: 0.00, style: "classic" },
  P09: { b: 0x1e293b, d: 0x334155, f: 0x0f172a, m: 0x334155, a: 0x38bdf8, L: 0.02, style: "fiveseven" },
  P10: { b: 0xe2e8f0, d: 0x94a3b8, f: 0x1e293b, m: 0x475569, a: 0xef4444, L: 0.05, style: "deagle" },
  P11: { b: 0x18181b, d: 0xca8a04, f: 0x27272a, m: 0x1e293b, a: 0x2ef2b8, L: 0.02, style: "alien" },
  P12: { b: 0xe2e8f0, d: 0x94a3b8, f: 0x18181b, m: 0x94a3b8, a: 0xef4444, L: 0.06, style: "revolver_hvy" },
  P13: { b: 0x334155, d: 0x475569, f: 0x78350f, m: 0xeab308, a: 0xfacc15, L: 0.00, style: "gl_m79_short" },
  P14: { b: 0x1e293b, d: 0x475569, f: 0x334155, m: 0xeab308, a: 0xef4444, L: 0.00, style: "gl_m320_side" },
  P15: { b: 0xc2b280, d: 0x8b7d5b, f: 0x5c5346, m: 0x334155, a: 0x22c55e, L: 0.02, style: "fnx45" },
  P16: { b: 0xdbeafe, d: 0x94a3b8, f: 0x78350f, m: 0x94a3b8, a: 0xfacc15, L: 0.04, style: "revolver_rib" },
  P17: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x1e293b, a: 0xef4444, L: 0.03, style: "m93r" },
  P18: { b: 0x18181b, d: 0x475569, f: 0x27272a, m: 0x334155, a: 0x2ef2b8, L: 0.02, style: "staccato" },

  // [2] 衝鋒槍 SMG (S01 ~ S13)
  S01: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0x22c55e, L: 0.00, style: "mp5" },
  S02: { b: 0x334155, d: 0x1e293b, f: 0x18181b, m: 0x1e293b, a: 0xfacc15, L: -0.04, style: "uzi" },
  S03: { b: 0x27272a, d: 0x18181b, f: 0x1f2937, m: 0x18181b, a: 0x38bdf8, L: 0.01, style: "ump" },
  S04: { b: 0x334155, d: 0x1e293b, f: 0x18181b, m: 0x1e293b, a: 0xef4444, L: 0.01, style: "vityaz" },
  S05: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x18181b, a: 0x2ef2b8, L: -0.03, style: "mp7" },
  S06: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0xfacc15, a: 0x2ef2b8, L: -0.02, style: "p90" },
  S07: { b: 0x27272a, d: 0x18181b, f: 0xd97706, m: 0x18181b, a: 0x38bdf8, L: -0.01, style: "vector" },
  S08: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x475569, a: 0x22c55e, L: 0.01, style: "mpx" },
  S09: { b: 0x3f3f46, d: 0x18181b, f: 0x18181b, m: 0xcbd5e1, a: 0x2ef2b8, L: -0.05, style: "apc9" },
  S10: { b: 0x334155, d: 0x1e293b, f: 0x18181b, m: 0x1e293b, a: 0xfacc15, L: 0.00, style: "bizon" },
  S11: { b: 0x475569, d: 0x1e293b, f: 0x334155, m: 0x64748b, a: 0x38bdf8, L: 0.00, style: "evo3" },
  S12: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0x2ef2b8, L: 0.06, style: "mp5sd" },
  S13: { b: 0x334155, d: 0x1e293b, f: 0x451a03, m: 0x18181b, a: 0xef4444, L: -0.04, style: "sr2m" },

  // [3] 突擊步槍 AR (A01 ~ A17)
  A01: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x334155, a: 0x22c55e, L: 0.00, style: "m4" },
  A02: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x78350f, a: 0xfacc15, L: 0.02, style: "ak74" },
  A03: { b: 0x334155, d: 0x1e293b, f: 0x3f6212, m: 0xd97706, a: 0x22c55e, L: 0.00, style: "aug" },
  A04: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x334155, a: 0x38bdf8, L: -0.02, style: "famas" },
  A05: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x475569, a: 0x22c55e, L: -0.03, style: "g36" },
  A06: { b: 0x27272a, d: 0x18181b, f: 0x18181b, m: 0x1e293b, a: 0xef4444, L: 0.01, style: "ak12" },
  A07: { b: 0xc2b280, d: 0x8b7d5b, f: 0xd4c391, m: 0x8b7d5b, a: 0x22c55e, L: 0.00, style: "scar" },
  A08: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x334155, a: 0x38bdf8, L: 0.00, style: "hk416" },
  A09: { b: 0xa16207, d: 0x334155, f: 0x854d0e, m: 0x27272a, a: 0x2ef2b8, L: 0.01, style: "mcx" },
  A10: { b: 0x3f3f46, d: 0x1e293b, f: 0x27272a, m: 0x1e293b, a: 0xfacc15, L: 0.00, style: "bren2" },
  A11: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x27272a, a: 0xef4444, L: 0.03, style: "an94" },
  A12: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x451a03, a: 0x2ef2b8, L: 0.02, style: "asval" },
  A13: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x334155, a: 0x22c55e, L: -0.01, style: "t91" },
  A14: { b: 0x27272a, d: 0x18181b, f: 0x334155, m: 0x27272a, a: 0x38bdf8, L: 0.01, style: "t112" },
  A15: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x1e293b, a: 0xfacc15, L: 0.01, style: "ak12" },
  A16: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x1e293b, a: 0x22c55e, L: 0.00, style: "qbz191" },
  A17: { b: 0xa16207, d: 0x334155, f: 0xc2b280, m: 0x27272a, a: 0x2ef2b8, L: 0.00, style: "mdrx" },

  // [4] 戰鬥步槍 BR (B01 ~ B09)
  B01: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x27272a, a: 0xfacc15, L: 0.02, style: "fal" },
  B02: { b: 0x27272a, d: 0x18181b, f: 0x365314, m: 0x334155, a: 0x22c55e, L: 0.04, style: "g3" },
  B03: { b: 0xc2b280, d: 0x8b7d5b, f: 0xd4c391, m: 0x8b7d5b, a: 0xfacc15, L: 0.03, style: "scar_h" },
  B04: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x1e293b, a: 0x38bdf8, L: 0.03, style: "hk417" },
  B05: { b: 0xb45309, d: 0x78350f, f: 0xd97706, m: 0x451a03, a: 0x2ef2b8, L: 0.03, style: "xm7" },
  B06: { b: 0x1f2937, d: 0x0f172a, f: 0x18181b, m: 0x18181b, a: 0xef4444, L: 0.00, style: "ash12" },
  B07: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x27272a, a: 0x22c55e, L: 0.01, style: "m14" },
  B08: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x27272a, a: 0x38bdf8, L: 0.01, style: "mdrx" },
  B09: { b: 0x27272a, d: 0x18181b, f: 0x18181b, m: 0x1e293b, a: 0xef4444, L: 0.02, style: "ak308" },

  // [5] 霰彈槍 Shotgun (SG01 ~ SG11)
  SG01: { b: 0x334155, d: 0x1e293b, f: 0x78350f, m: 0x1e293b, a: 0xfacc15, L: 0.00, style: "sg_wood" },
  SG02: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x1e293b, a: 0x22c55e, L: 0.01, style: "sg_heat" },
  SG03: { b: 0x27272a, d: 0x18181b, f: 0x334155, m: 0x1e293b, a: 0xef4444, L: 0.02, style: "spas12" },
  SG04: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x1e293b, a: 0x22c55e, L: 0.01, style: "benelli" },
  SG05: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0xfacc15, L: -0.02, style: "sg_mag" },
  SG06: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x18181b, a: 0x38bdf8, L: 0.00, style: "sg_mag" },
  SG07: { b: 0x94a3b8, d: 0x475569, f: 0xcbd5e1, m: 0x1e293b, a: 0x2ef2b8, L: 0.00, style: "aa12" },
  SG08: { b: 0x27272a, d: 0x18181b, f: 0x334155, m: 0x1e293b, a: 0x38bdf8, L: -0.02, style: "sg_mag" },
  SG09: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x1e293b, a: 0x22c55e, L: -0.06, style: "ksg" },
  SG10: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x1e293b, a: 0xef4444, L: -0.05, style: "dp12" },
  SG11: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0xfacc15, L: 0.01, style: "usas12" },

  // [6] 精準射手步槍 DMR (D01 ~ D10)
  D01: { b: 0x334155, d: 0x1e293b, f: 0x78350f, m: 0x1e293b, a: 0xfacc15, L: -0.04, style: "sks" },
  D02: { b: 0x64748b, d: 0x334155, f: 0x475569, m: 0x1e293b, a: 0x38bdf8, L: 0.00, style: "ebr" },
  D03: { b: 0x27272a, d: 0x18181b, f: 0x78350f, m: 0x1e293b, a: 0xef4444, L: 0.04, style: "svd" },
  D04: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0x22c55e, L: 0.00, style: "sr25" },
  D05: { b: 0x334155, d: 0x1e293b, f: 0x475569, m: 0x334155, a: 0x22c55e, L: -0.02, style: "mk12" },
  D06: { b: 0xa16207, d: 0x78350f, f: 0xc2b280, m: 0x451a03, a: 0x38bdf8, L: 0.01, style: "sr25" },
  D07: { b: 0x27272a, d: 0x18181b, f: 0x78350f, m: 0x1e293b, a: 0x2ef2b8, L: -0.06, style: "vss" },
  D08: { b: 0xc2b280, d: 0x8b7d5b, f: 0xa16207, m: 0x334155, a: 0x2ef2b8, L: 0.00, style: "sr25" },
  D09: { b: 0xc2b280, d: 0x8b7d5b, f: 0xd4c391, m: 0x8b7d5b, a: 0xfacc15, L: 0.03, style: "scar20" },
  D10: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0xef4444, L: 0.01, style: "sr25" },

  // [7] 狙擊步槍 Sniper (SN01 ~ SN11)
  SN01: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x1e293b, a: 0x22c55e, L: 0.00, style: "bolt" },
  SN02: { b: 0x334155, d: 0x1e293b, f: 0x78350f, m: 0x1e293b, a: 0xfacc15, L: 0.03, style: "mosin" },
  SN03: { b: 0x27272a, d: 0x18181b, f: 0x365314, m: 0x1e293b, a: 0x22c55e, L: 0.01, style: "bolt" },
  SN04: { b: 0x334155, d: 0x1e293b, f: 0x18181b, m: 0x1e293b, a: 0x38bdf8, L: 0.00, style: "bolt" },
  SN05: { b: 0x334155, d: 0x1e293b, f: 0x3f6212, m: 0x1e293b, a: 0x38bdf8, L: 0.03, style: "awm" },
  SN06: { b: 0x334155, d: 0x1e293b, f: 0x475569, m: 0x1e293b, a: 0x38bdf8, L: 0.06, style: "m200" },
  SN07: { b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x18181b, a: 0xef4444, L: 0.08, style: "barrett" },
  SN08: { b: 0xc2b280, d: 0x8b7d5b, f: 0xa16207, m: 0x334155, a: 0x2ef2b8, L: 0.04, style: "axmc" },
  SN09: { b: 0x27272a, d: 0x18181b, f: 0x15803d, m: 0x1e293b, a: 0x22c55e, L: 0.02, style: "sv98" },
  SN10: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0x38bdf8, L: -0.06, style: "dsr1" },
  SN11: { b: 0xc2b280, d: 0x334155, f: 0xb45309, m: 0x27272a, a: 0x2ef2b8, L: 0.04, style: "axmc" },

  // [8] 輕機槍 LMG (L01 ~ L11)
  L01: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x78350f, a: 0xfacc15, L: 0.03, style: "rpk" },
  L02: { b: 0x334155, d: 0x1e293b, f: 0x3f6212, m: 0x4d7c0f, a: 0x22c55e, L: 0.00, style: "m249" },
  L03: { b: 0x27272a, d: 0x18181b, f: 0x78350f, m: 0x365314, a: 0xfacc15, L: 0.03, style: "pkm" },
  L04: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x18181b, a: 0x22c55e, L: -0.02, style: "mg36" },
  L05: { b: 0x27272a, d: 0x18181b, f: 0x18181b, m: 0x3f6212, a: 0x38bdf8, L: 0.05, style: "m240" },
  L06: { b: 0x27272a, d: 0x18181b, f: 0x1e293b, m: 0x365314, a: 0xef4444, L: 0.03, style: "pkp" },
  L07: { b: 0xb45309, d: 0x78350f, f: 0xd97706, m: 0x451a03, a: 0x2ef2b8, L: 0.01, style: "xm250" },
  L08: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x365314, a: 0xfacc15, L: 0.06, style: "mg3" },
  L09: { b: 0x27272a, d: 0x18181b, f: 0x334155, m: 0x4d7c0f, a: 0x38bdf8, L: 0.01, style: "m249" },
  L10: { b: 0x334155, d: 0x1e293b, f: 0xa16207, m: 0x78350f, a: 0x22c55e, L: 0.00, style: "negev" },
  L11: { b: 0x334155, d: 0x1e293b, f: 0x1e293b, m: 0x27272a, a: 0x2ef2b8, L: 0.00, style: "lamg" },

  // [9] 反裝甲／榴彈發射器 Launcher (R01 ~ R10)
  R01: { b: 0x334155, d: 0x475569, f: 0x78350f, m: 0xeab308, a: 0xfacc15, L: 0.00, style: "gl_m79" },
  R02: { b: 0x475569, d: 0x334155, f: 0x92400e, m: 0x3f6212, a: 0xfacc15, L: 0.00, style: "rpg7" },
  R03: { b: 0x1e293b, d: 0x475569, f: 0x334155, m: 0xeab308, a: 0xef4444, L: 0.00, style: "gl_m320" },
  R04: { b: 0x1e293b, d: 0x334155, f: 0x475569, m: 0x4d7c0f, a: 0x38bdf8, L: 0.00, style: "carlgustaf" },
  R05: { b: 0x4d7c0f, d: 0x1e293b, f: 0x334155, m: 0x4d7c0f, a: 0x38bdf8, L: 0.00, style: "javelin" },
  R06: { b: 0x27272a, d: 0x475569, f: 0x1e293b, m: 0xeab308, a: 0xef4444, L: 0.00, style: "m32mgl" },
  R07: { b: 0x334155, d: 0x475569, f: 0x1e293b, m: 0x4d7c0f, a: 0x22c55e, L: 0.00, style: "rg6" },
  R08: { b: 0x4d7c0f, d: 0x1e293b, f: 0xfacc15, m: 0x4d7c0f, a: 0x22c55e, L: 0.00, style: "at4" },
  R09: { b: 0x3f6212, d: 0x334155, f: 0xa16207, m: 0x4d7c0f, a: 0xef4444, L: 0.00, style: "nlaw" },
  R10: { b: 0x334155, d: 0x475569, f: 0x4b5563, m: 0xeab308, a: 0xfacc15, L: 0.00, style: "gm94" },
};

const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vUpZ = new THREE.Vector3(0, 0, 1);
const _vWorld = new THREE.Vector3();

const rigCache = new Map();
const MAX_RIG_CACHE = 8;
let activeCacheKey = "";
let activeRig = null;

let adsBlend = 0;
let ironBlend = 0;
const reloadAudioState = { key: "", s1: false, s2: false, s3: false, s4: false };
let wasPumpReloading = false;
let postPumpRackUntil = 0;
let lastShotRec = 0;
let rocketFiredHideWarhead = false;

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function lerp(a, b, t) {
  return a + (b - a) * clamp01(t);
}

function getWeaponSpec(rawWeaponId, modelId) {
  const up = String(rawWeaponId || "").toUpperCase();
  return REAL_WEAPON_SPECS[up] || {
    b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x1e293b, a: 0x2ef2b8, L: 0, style: modelId || "m4",
  };
}

function resolveReloadType(modelId, rawWeaponId, explicitType = "") {
  if (explicitType) return explicitType;
  const up = String(rawWeaponId || "").toUpperCase();
  const dbW = typeof window !== "undefined" ? window.WeaponDB?.getWeapon?.(up) : null;
  if (dbW?.reloadType) return dbW.reloadType;
  if (BELT_LMG_IDS.has(up)) return "belt_lmg";
  if (REVOLVER_GL_IDS.has(up)) return "revolver_gl";
  if (BREAK_GL_IDS.has(up)) return "break_gl";
  if (PUMP_GL_IDS.has(up)) return "pump_gl";
  if (modelId === "shotgun" && !MAG_SHOTGUN_IDS.has(up)) return "pump";
  return "mag";
}

function isPumpShotgunId(modelId, rawWeaponId, reloadType = "") {
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  if (rt === "pump" || rt === "pump_gl") return true;
  if (modelId !== "shotgun") return false;
  const up = String(rawWeaponId || "").toUpperCase();
  return !MAG_SHOTGUN_IDS.has(up);
}

function makeModSignature(equippedMods) {
  if (!equippedMods || typeof equippedMods !== "object") return "none";
  const keys = Object.keys(equippedMods).filter((k) => equippedMods[k]).sort();
  return keys.length ? keys.map((k) => `${k}:${equippedMods[k]}`).join("|") : "none";
}

// ── 細節幾何小工具（單位：公尺，槍口朝 -Z、上方 +Y、右側 +X） ──
function addBox(parent, w, h, d, color, pos, opts = null, rot = null) {
  const m = createVoxelBox(w, h, d, color, pos, rot, opts);
  parent.add(m);
  return m;
}

function addCylinder(parent, rTop, rBot, len, segs, color, pos, opts = null, rot = null) {
  const geom = new THREE.CylinderGeometry(rTop, rBot, len, segs);
  const mat = getVoxelMaterial(color, opts || { metalness: 0.55, roughness: 0.4 });
  const m = new THREE.Mesh(geom, mat);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  parent.add(m);
  return m;
}

function addRail(parent, zFront, zBack, yBase, width = 0.024) {
  const len = Math.max(0.02, zBack - zFront);
  const zMid = (zFront + zBack) * 0.5;
  addBox(parent, width, 0.008, len, 0x334155, [0, yBase + 0.004, zMid], { metalness: 0.5, roughness: 0.4 });
  const step = 0.024;
  for (let z = zFront + 0.012; z <= zBack - 0.012; z += step) {
    addBox(parent, width * 0.88, 0.007, 0.012, 0x64748b, [0, yBase + 0.011, z], { metalness: 0.55, roughness: 0.35 });
  }
}

function addHandguardVents(parent, zFront, zBack, yCenter, xHalf) {
  for (let z = zFront + 0.025; z <= zBack - 0.025; z += 0.036) {
    addBox(parent, xHalf * 2 + 0.004, 0.013, 0.018, 0x090d16, [0, yCenter, z], { roughness: 0.9, metalness: 0.1 });
  }
}

function addTriggerGuard(parent, zPos, yTop) {
  addBox(parent, 0.014, 0.007, 0.056, 0x1e293b, [0, yTop - 0.028, zPos], { metalness: 0.45 });
  addBox(parent, 0.014, 0.030, 0.008, 0x1e293b, [0, yTop - 0.014, zPos - 0.026], { metalness: 0.45 });
  addBox(parent, 0.006, 0.020, 0.007, 0x94a3b8, [0, yTop - 0.012, zPos - 0.004], { metalness: 0.7 }, [0.22, 0, 0]);
}

function addMuzzleBrake(parent, zTip, yCenter, r = 0.016) {
  addBox(parent, r * 2, r * 2, 0.044, 0x334155, [0, yCenter, zTip - 0.018], { metalness: 0.65, roughness: 0.35 });
  addBox(parent, r * 2 + 0.004, r * 1.15, 0.009, 0x090d16, [0, yCenter, zTip - 0.012]);
  addBox(parent, r * 2 + 0.004, r * 1.15, 0.009, 0x090d16, [0, yCenter, zTip - 0.028]);
}

function addGlowSight(parent, x, y, z, color) {
  addBox(parent, 0.006, 0.006, 0.006, color, [x, y, z], { emissive: color, emissiveIntensity: 1.5, roughness: 0.2 });
}

// ── v10.5.2 立體中空覘孔（3D 環形覘孔＋兩側保護護耳＋微光點，機瞄時直接透過孔洞瞄準前方準星） ──
function addApertureRearSight(parent, yCenter, zPos, color = 0x334155, accColor = 0x2ef2b8) {
  // 底座與兩側護耳
  addBox(parent, 0.034, 0.008, 0.020, color, [0, yCenter - 0.015, zPos], { metalness: 0.55 });
  addBox(parent, 0.005, 0.024, 0.016, color, [-0.0185, yCenter - 0.002, zPos], { metalness: 0.62 });
  addBox(parent, 0.005, 0.024, 0.016, color, [0.0185, yCenter - 0.002, zPos], { metalness: 0.62 });
  // 中央立體中空覘孔環（內徑清晰透視，絕不擋準星）
  const ringGeom = new THREE.TorusGeometry(0.0125, 0.0028, 6, 14);
  const ringMat = getVoxelMaterial(0x1e293b, { metalness: 0.72, roughness: 0.32 });
  const ringMesh = new THREE.Mesh(ringGeom, ringMat);
  ringMesh.position.set(0, yCenter, zPos);
  parent.add(ringMesh);
  // 覘孔左右微光基準點（夜戰／室內也能快速對齊中心）
  addBox(parent, 0.0032, 0.0032, 0.0032, accColor, [-0.0135, yCenter, zPos + 0.0025], { emissive: accColor, emissiveIntensity: 1.15 });
  addBox(parent, 0.0032, 0.0032, 0.0032, accColor, [0.0135, yCenter, zPos + 0.0025], { emissive: accColor, emissiveIntensity: 1.15 });
}

// ── 3D 右手與關節式左手組裝 ──
function buildRightHand(parent, gripX, gripY, gripZ) {
  const g = new THREE.Group();
  g.position.set(gripX, gripY, gripZ);
  addBox(g, 0.068, 0.064, 0.072, 0x475569, [0.004, -0.005, 0.012], { roughness: 0.72, metalness: 0.1 });
  addBox(g, 0.072, 0.020, 0.036, 0x64748b, [0.004, 0.022, -0.006], { roughness: 0.55, metalness: 0.25 });
  addBox(g, 0.016, 0.018, 0.046, 0x64748b, [0.028, 0.018, -0.036], { roughness: 0.68 });
  addBox(g, 0.074, 0.068, 0.046, 0x334155, [0.014, -0.020, 0.066], { roughness: 0.8 }, [0.22, -0.14, 0]);
  addBox(g, 0.088, 0.084, 0.22, 0x1e293b, [0.046, -0.075, 0.185], { roughness: 0.88 }, [0.34, -0.22, 0]);
  parent.add(g);
  return g;
}

function buildArticulatedLeftHand(parent) {
  const handGroup = new THREE.Group();
  addBox(handGroup, 0.066, 0.054, 0.072, 0x475569, [0, 0, 0], { roughness: 0.72, metalness: 0.1 });
  addBox(handGroup, 0.022, 0.020, 0.048, 0x64748b, [-0.026, 0.010, -0.004], { roughness: 0.5, metalness: 0.3 });
  addBox(handGroup, 0.022, 0.020, 0.040, 0x64748b, [-0.020, 0.028, -0.010], { roughness: 0.68 });
  addBox(handGroup, 0.068, 0.058, 0.038, 0x334155, [-0.010, -0.012, 0.048], { roughness: 0.8 });
  addBox(handGroup, 0.012, 0.022, 0.024, 0x0f172a, [-0.040, 0.002, 0.048], { metalness: 0.6 });
  addBox(handGroup, 0.006, 0.014, 0.016, 0x2ef2b8, [-0.044, 0.002, 0.048], { emissive: 0x2ef2b8, emissiveIntensity: 1.0 });

  const shellHolder = new THREE.Group();
  shellHolder.visible = false;
  handGroup.add(shellHolder);

  const armGroup = new THREE.Group();
  const sleeve = createVoxelBox(0.080, 0.076, 1, 0x1e293b, [0, 0, 0], null, { roughness: 0.88, metalness: 0.05 });
  armGroup.add(sleeve);

  parent.add(armGroup);
  parent.add(handGroup);
  return { handGroup, armGroup, sleeve, shellHolder };
}

function updateLeftForearm(armData, handPos, shoulderPos) {
  _vTmp1.copy(shoulderPos).sub(handPos);
  const len = Math.max(0.08, _vTmp1.length());
  _vTmp2.copy(handPos).add(shoulderPos).multiplyScalar(0.5);
  armData.armGroup.position.copy(_vTmp2);
  _vTmp1.normalize();
  armData.armGroup.quaternion.setFromUnitVectors(_vUpZ, _vTmp1);
  armData.sleeve.scale.set(1, 1, len);
}

function buildMuzzleFlash3D() {
  const g = new THREE.Group();
  const matOut = getVoxelMaterial(0xfb923c, { emissive: 0xf97316, emissiveIntensity: 2.2, opacity: 0.88, transparent: true });
  const matIn = getVoxelMaterial(0xfef08a, { emissive: 0xfef08a, emissiveIntensity: 2.8, opacity: 0.96, transparent: true });
  g.add(createVoxelBox(0.14, 0.032, 0.032, matOut));
  g.add(createVoxelBox(0.032, 0.14, 0.032, matOut));
  g.add(createVoxelBox(0.032, 0.032, 0.16, matOut, [0, 0, -0.05]));
  g.add(createVoxelBox(0.055, 0.055, 0.055, matIn));
  g.visible = false;
  return g;
}

// ── 3D 配件紙娃娃組裝 ──
function addAttachments3D(gunGroup, magGroup, modelId, rawWeaponId, mods, zTip, topY, opticHost = null) {
  if (!mods || typeof mods !== "object") return zTip;
  if (modelId === "rocket" || modelId === "gl" || THROWABLE_IDS.has(modelId)) return zTip;
  const up = String(rawWeaponId || "").toUpperCase();
  const isPistol = modelId === "pistol";
  const isShotgun = modelId === "shotgun";
  const isLmg = modelId === "lmg";
  const scopeParent = opticHost || gunGroup;
  const scopeBaseY = opticHost ? 0.016 : topY;

  let effTip = zTip;
  if (mods.barrel && !isPistol && !SILENCED_INTEGRAL_IDS.has(up)) {
    addBox(gunGroup, 0.026, 0.026, 0.09, 0x334155, [0, 0.018, zTip - 0.035], { metalness: 0.65, roughness: 0.35 });
    effTip -= 0.06;
  }
  if (mods.muzzle && !SILENCED_INTEGRAL_IDS.has(up)) {
    const mStr = String(mods.muzzle).toLowerCase();
    const isSup = mStr.includes("sup") || mStr.includes("sil") || mStr.includes("01") || mStr.includes("02");
    if (isSup) {
      const sLen = isPistol ? 0.11 : 0.14;
      addCylinder(gunGroup, 0.017, 0.017, sLen, 10, 0x1e293b, [0, 0.020, effTip - sLen * 0.5], { metalness: 0.55, roughness: 0.45 }, [Math.PI / 2, 0, 0]);
      effTip -= sLen;
    } else {
      addMuzzleBrake(gunGroup, effTip, 0.018, 0.020);
      effTip -= 0.04;
    }
  }
  if (mods.optic) {
    const oStr = String(mods.optic).toLowerCase();
    const isHigh = oStr.includes("8") || oStr.includes("6") || oStr.includes("sniper") || oStr.includes("04");
    const isMid = oStr.includes("4") || oStr.includes("2") || oStr.includes("acog") || oStr.includes("03");
    const zShift = opticHost ? 0.13 : 0;
    if (isHigh && !isPistol && !isShotgun && !isLmg) {
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.02 + zShift], { metalness: 0.6 });
      addBox(scopeParent, 0.024, 0.022, 0.022, 0x1e293b, [0, scopeBaseY + 0.016, -0.14 + zShift], { metalness: 0.6 });
      addCylinder(scopeParent, 0.021, 0.021, 0.24, 10, 0x334155, [0, scopeBaseY + 0.042, -0.09 + zShift], { metalness: 0.55, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
      addCylinder(scopeParent, 0.028, 0.022, 0.072, 10, 0x475569, [0, scopeBaseY + 0.042, -0.22 + zShift], { metalness: 0.6 }, [Math.PI / 2, 0, 0]);
      addBox(scopeParent, 0.030, 0.030, 0.008, 0x38bdf8, [0, scopeBaseY + 0.042, 0.032 + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    } else if (isMid && !isPistol && !isShotgun) {
      addBox(scopeParent, 0.026, 0.016, 0.085, 0x1e293b, [0, scopeBaseY + 0.014, -0.07 + zShift], { metalness: 0.6 });
      addCylinder(scopeParent, 0.022, 0.022, 0.15, 10, 0x475569, [0, scopeBaseY + 0.040, -0.08 + zShift], { metalness: 0.55, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
      addBox(scopeParent, 0.030, 0.030, 0.008, 0x38bdf8, [0, scopeBaseY + 0.040, -0.002 + zShift], { emissive: 0x0284c7, emissiveIntensity: 0.85, roughness: 0.15 });
    } else {
      const zOpt = (isPistol ? -0.01 : -0.06) + zShift;
      addBox(scopeParent, 0.036, 0.014, 0.066, 0x1e293b, [0, scopeBaseY + 0.012, zOpt], { metalness: 0.6 });
      addBox(scopeParent, 0.008, 0.030, 0.054, 0x334155, [-0.017, scopeBaseY + 0.032, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.008, 0.030, 0.054, 0x334155, [0.017, scopeBaseY + 0.032, zOpt], { metalness: 0.55 });
      addBox(scopeParent, 0.042, 0.008, 0.054, 0x475569, [0, scopeBaseY + 0.046, zOpt], { metalness: 0.55 });
      addGlowSight(scopeParent, 0, scopeBaseY + 0.030, zOpt, 0xef4444);
    }
  }
  if (mods.grip && !isPistol && up !== "S10") {
    addBox(gunGroup, 0.026, 0.072, 0.028, 0x1e293b, [0, -0.062, -0.25], { roughness: 0.8 });
    addBox(gunGroup, 0.032, 0.012, 0.032, 0x334155, [0, -0.096, -0.25], { roughness: 0.7 });
  }
  if (mods.stock && !isPistol) {
    addBox(gunGroup, 0.044, 0.088, 0.14, 0x334155, [0, -0.005, 0.22], { roughness: 0.7 });
    addBox(gunGroup, 0.048, 0.098, 0.022, 0x0f172a, [0, -0.008, 0.295], { roughness: 0.9 });
  }
  if (mods.laser) {
    const zLas = isPistol ? -0.14 : -0.28;
    const yLas = isPistol ? -0.018 : 0.014;
    addBox(gunGroup, 0.024, 0.024, 0.078, 0x1e293b, [0.040, yLas, zLas], { metalness: 0.55 });
    addGlowSight(gunGroup, 0.040, yLas, zLas - 0.040, 0x22c55e);
  }
  if (mods.mag && magGroup && !isShotgun && !isLmg && up !== "S06" && up !== "S10") {
    const mStr = String(mods.mag).toLowerCase();
    if (!isPistol && (mStr.includes("drum") || mStr.includes("03") || mStr.includes("04"))) {
      addCylinder(magGroup, 0.056, 0.056, 0.062, 12, 0x1e293b, [0, -0.036, 0], { metalness: 0.45, roughness: 0.55 }, [Math.PI / 2, 0, 0]);
    } else {
      addBox(magGroup, 0.030, 0.048, 0.048, 0x1e293b, [0, -0.088, 0], { metalness: 0.4 });
    }
  }
  return effTip;
}
// ====== 上半部結束（請接續貼上下半部） ======
// ── 輕機槍彈鏈弧線插值（t: 0=彈箱左側出口 → 0.52=機匣左緣轉折 → 1.0=供彈槽右側） ──
function positionBeltLink(link, t, vib = 0) {
  const u = clamp01(t);
  let x, y, rz;
  if (u < 0.52) {
    const k = u / 0.52;
    const ease = k * k * (3 - 2 * k);
    x = lerp(-0.062, -0.044, ease) + vib * 0.002;
    y = lerp(-0.042, 0.056, k);
    rz = lerp(-1.38, -0.18, ease);
  } else {
    const k = (u - 0.52) / 0.48;
    x = lerp(-0.044, 0.032, k);
    y = 0.058 + Math.sin(k * Math.PI) * 0.004 + vib * 0.0015;
    rz = lerp(-0.18, 0.0, k);
  }
  link.position.set(x, y, -0.115);
  link.rotation.set(0, 0, rz);
}

// ── 建立單一把 3D 武器與關節手部 Rig（全 110 支實槍規格驅動＋立體中空覘孔） ──
function createWeaponRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const root = new THREE.Group();
  const gunGroup = new THREE.Group();
  root.add(gunGroup);

  const spec = getWeaponSpec(rawWeaponId, modelId);
  const bMain = spec.b;
  const bDark = spec.d;
  const fMain = spec.f;
  const fDark = spec.d;
  const mCol = spec.m;
  const acc = spec.a;
  const dL = spec.L || 0;
  const st = spec.style || "";
  const up = String(rawWeaponId || "").toUpperCase();
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);

  const magGroup = new THREE.Group();
  const pumpGroup = new THREE.Group();
  const boltGroup = new THREE.Group();
  let topCoverPivot = null;
  let beltGroup = null;
  let beltLinks = null;
  let glCylinderPivot = null;
  let glCylinderGroup = null;
  let glBarrelPivot = null;
  let warheadMesh = null;

  const muzzleAnchor = new THREE.Object3D();
  const ejectAnchor = new THREE.Object3D();
  const flashMesh = buildMuzzleFlash3D();

  let topY = 0.056;
  let ironSightY = 0.078;
  let zTip = -0.46;
  let hasMag = true;
  let topMag = false;
  let restHand = new THREE.Vector3(-0.024, -0.042, -0.25);
  let magAnchor = new THREE.Vector3(0, -0.08, -0.14);
  let boltAnchor = new THREE.Vector3(-0.032, 0.032, -0.06);
  let gripPos = [0, -0.072, 0.03];
  const isFrontLoadRocket = modelId === "rocket" && FRONT_LOAD_ROCKET_IDS.has(up);

  if (THROWABLE_IDS.has(modelId)) {
    hasMag = false;
    zTip = -0.18;
    gripPos = [0, -0.06, 0.04];
    if (modelId === "frag") {
      addBox(gunGroup, 0.082, 0.105, 0.082, 0x4d7c0f, [0, 0.02, -0.06], { roughness: 0.65 });
      addBox(gunGroup, 0.086, 0.018, 0.086, 0xfacc15, [0, 0.05, -0.06], { roughness: 0.4 });
      addBox(gunGroup, 0.038, 0.034, 0.038, 0x64748b, [0, 0.085, -0.06], { metalness: 0.7 });
      addBox(gunGroup, 0.018, 0.082, 0.020, 0x94a3b8, [0.048, 0.04, -0.06], { metalness: 0.75 });
      addBox(gunGroup, 0.032, 0.032, 0.008, 0xe2e8f0, [-0.038, 0.086, -0.06], { metalness: 0.85 });
    } else if (modelId === "smoke") {
      addCylinder(gunGroup, 0.034, 0.034, 0.145, 10, 0x64748b, [0, 0.02, -0.06], { metalness: 0.45 });
      addCylinder(gunGroup, 0.036, 0.036, 0.028, 10, 0xf8fafc, [0, 0.04, -0.06], { roughness: 0.5 });
      addCylinder(gunGroup, 0.036, 0.036, 0.014, 10, 0x38bdf8, [0, 0.066, -0.06], { emissive: 0x0284c7, emissiveIntensity: 0.4 });
      addBox(gunGroup, 0.034, 0.030, 0.034, 0x94a3b8, [0, 0.105, -0.06], { metalness: 0.7 });
    } else {
      addCylinder(gunGroup, 0.032, 0.032, 0.135, 10, 0xcbd5e1, [0, 0.02, -0.06], { metalness: 0.55 });
      addCylinder(gunGroup, 0.034, 0.034, 0.022, 10, 0xfde047, [0, 0.058, -0.06], { emissive: 0xca8a04, emissiveIntensity: 0.5 });
      addBox(gunGroup, 0.034, 0.030, 0.034, 0x475569, [0, 0.100, -0.06], { metalness: 0.7 });
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    muzzleAnchor.position.set(0, 0.03, zTip);
    ejectAnchor.position.set(0.05, 0.04, -0.04);
  } else if (modelId === "pistol") {
    const isRevolver = st === "revolver_hvy" || st === "revolver_rib";
    const isDeagle = st === "deagle";
    const isAuto = st === "g18c" || st === "m93r";
    topY = isDeagle ? 0.058 : (st === "alien" ? 0.042 : 0.048);
    ironSightY = isRevolver ? 0.056 : (topY + 0.008);
    zTip = -0.24 - dL;
    gripPos = [0, -0.064, 0.02];
    restHand.set(st === "m93r" ? -0.018 : -0.020, -0.072, st === "m93r" ? -0.11 : 0.016);
    magAnchor.set(0, -0.065, 0.02);
    boltAnchor.set(-0.024, 0.036, -0.05);
    hasMag = !isRevolver;

    addBox(gunGroup, 0.034, 0.105, 0.054, fMain, [0, -0.054, 0.02], { roughness: 0.8 }, [0.20, 0, 0]);
    addTriggerGuard(gunGroup, -0.042, -0.008);
    addBox(gunGroup, 0.036, 0.024, Math.abs(zTip) + 0.02, bDark, [0, 0.004, zTip * 0.5 + 0.012], { metalness: 0.52 });

    if (isRevolver) {
      const rCyl = st === "revolver_hvy" ? 0.035 : 0.028;
      addCylinder(gunGroup, rCyl, rCyl, 0.074, 10, bMain, [0, 0.026, -0.075], { metalness: 0.78, roughness: 0.22 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, st === "revolver_hvy" ? 0.032 : 0.022, 0.032, Math.abs(zTip) - 0.10, bMain, [0, 0.032, (zTip - 0.11) * 0.5], { metalness: 0.78, roughness: 0.22 });
      if (st === "revolver_rib") addHandguardVents(gunGroup, zTip + 0.03, -0.12, 0.046, 0.012);
      if (st === "revolver_hvy") addMuzzleBrake(gunGroup, zTip, 0.032, 0.018);
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [-0.011, 0.054, -0.02], { metalness: 0.65 });
      addBox(gunGroup, 0.005, 0.010, 0.010, 0x1e293b, [0.011, 0.054, -0.02], { metalness: 0.65 });
      addGlowSight(gunGroup, 0, ironSightY, zTip + 0.018, acc);
      ejectAnchor.position.set(rCyl + 0.006, 0.028, -0.075);
    } else {
      const slideLen = Math.abs(zTip) + 0.035;
      const slideW = isDeagle ? 0.048 : (st === "usp" || st === "fiveseven" ? 0.042 : 0.037);
      const slideH = isDeagle ? 0.042 : (st === "alien" ? 0.028 : 0.034);
      addBox(boltGroup, slideW, slideH, slideLen, bMain, [0, st === "alien" ? 0.024 : 0.031, zTip * 0.5 + 0.016], { metalness: 0.68, roughness: 0.28 });
      addBox(boltGroup, 0.010, 0.020, 0.044, 0x0f172a, [slideW * 0.45, 0.036, -0.065]);
      addBox(boltGroup, 0.020, 0.020, 0.050, 0xcbd5e1, [0.004, 0.031, -0.068], { metalness: 0.85, roughness: 0.2 });
      if (st === "staccato" || st === "fnx45") addMuzzleBrake(gunGroup, zTip, 0.028, 0.015);
      // 手槍三點式缺口照門（左右護塊＋中央缺口）
      addBox(boltGroup, 0.006, 0.011, 0.010, 0x1e293b, [-0.011, topY + 0.006, 0.028], { metalness: 0.65 });
      addBox(boltGroup, 0.006, 0.011, 0.010, 0x1e293b, [0.011, topY + 0.006, 0.028], { metalness: 0.65 });
      addGlowSight(boltGroup, -0.011, ironSightY, 0.031, acc);
      addGlowSight(boltGroup, 0.011, ironSightY, 0.031, acc);
      addGlowSight(boltGroup, 0, ironSightY, zTip + 0.016, acc);
      gunGroup.add(boltGroup);
      if (st === "m93r") {
        addBox(gunGroup, 0.020, 0.064, 0.022, 0x1e293b, [0, -0.042, -0.11], { roughness: 0.82 }, [-0.22, 0, 0]);
      }
      addBox(gunGroup, 0.020, 0.020, 0.045, 0x475569, [0, 0.028, zTip - 0.008], { metalness: 0.75 });
      addBox(magGroup, 0.026, isAuto ? 0.136 : 0.094, 0.038, mCol, [0, -0.012, 0], { metalness: 0.55 }, [0.20, 0, 0]);
      addBox(magGroup, 0.030, 0.014, 0.046, 0x475569, [0, isAuto ? -0.080 : -0.054, 0.010], { metalness: 0.6 }, [0.20, 0, 0]);
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
      ejectAnchor.position.set(slideW * 0.5 + 0.006, 0.036, -0.065);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
  } else if (modelId === "smg") {
    const isP90 = st === "p90";
    const isBizon = st === "bizon";
    const isVector = st === "vector";
    const isGripMag = st === "uzi" || st === "mp7" || st === "sr2m";
    const isMp5sd = st === "mp5sd";

    topY = isP90 ? 0.064 : 0.056;
    ironSightY = topY + 0.026;
    zTip = (isP90 ? -0.34 : (isGripMag ? -0.33 : (isMp5sd ? -0.46 : -0.40))) - dL;
    gripPos = [0, -0.072, 0.04];
    restHand.set(-0.024, isBizon ? -0.050 : -0.036, isGripMag ? -0.16 : -0.23);
    boltAnchor.set(-0.036, 0.034, -0.14);

    if (isP90) {
      addBox(gunGroup, 0.056, 0.088, 0.36, bMain, [0, 0.008, -0.06], { roughness: 0.65 });
      addBox(gunGroup, 0.048, 0.062, 0.14, fMain, [0, -0.008, 0.14], { roughness: 0.78 });
      addBox(gunGroup, 0.024, 0.024, 0.10, 0x475569, [0, 0.020, -0.28], { metalness: 0.7 });
      topMag = true;
      magAnchor.set(0, 0.062, -0.11);
      addBox(magGroup, 0.042, 0.022, 0.24, mCol, [0, 0, 0], { opacity: 0.82, transparent: true, roughness: 0.3 });
    } else if (isBizon) {
      addBox(gunGroup, 0.052, 0.072, 0.27, bMain, [0, 0.018, -0.05], { metalness: 0.55, roughness: 0.42 });
      addBox(gunGroup, 0.044, 0.046, 0.16, fMain, [0, 0.024, -0.24], { roughness: 0.72 });
      addRail(gunGroup, -0.16, 0.06, 0.054, 0.022);
      addBox(gunGroup, 0.024, 0.024, 0.14, 0x334155, [0, 0.024, -0.37], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.024, 0.016);
      addBox(gunGroup, 0.036, 0.066, 0.11, fDark, [0, 0.008, 0.14], { roughness: 0.78 });
      magAnchor.set(0, -0.032, -0.24);
      addCylinder(magGroup, 0.034, 0.034, 0.24, 14, mCol, [0, 0, 0], { metalness: 0.58, roughness: 0.38 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.018, 14, 0x475569, [0, 0, -0.11], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.036, 0.036, 0.018, 14, 0x475569, [0, 0, 0.11], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
    } else if (isVector) {
      addBox(gunGroup, 0.052, 0.072, 0.28, bMain, [0, 0.020, -0.06], { metalness: 0.5 });
      addBox(gunGroup, 0.050, 0.105, 0.13, fMain, [0, -0.034, -0.19], { roughness: 0.68 }, [0.22, 0, 0]);
      addRail(gunGroup, -0.28, 0.06, 0.056, 0.024);
      addBox(gunGroup, 0.022, 0.022, 0.14, 0x334155, [0, 0.002, -0.33], { metalness: 0.72 });
      addBox(gunGroup, 0.034, 0.058, 0.11, fDark, [0, 0.016, 0.14], { roughness: 0.78 });
      magAnchor.set(0, -0.095, -0.18);
      addBox(magGroup, 0.028, 0.165, 0.040, mCol, [0, -0.01, 0], { metalness: 0.45 }, [0.22, 0, 0]);
    } else if (isGripMag) {
      addBox(gunGroup, 0.048, 0.068, 0.26, bMain, [0, 0.018, -0.08], { metalness: 0.55 });
      addRail(gunGroup, -0.20, 0.04, 0.052, 0.022);
      if (st === "mp7" || st === "sr2m") addBox(gunGroup, 0.022, 0.066, 0.024, fMain, [0, -0.044, -0.17], { roughness: 0.8 });
      addBox(gunGroup, 0.022, 0.022, 0.12, 0x334155, [0, 0.020, -0.26], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.020, 0.015);
      addBox(gunGroup, 0.028, 0.042, 0.10, 0x334155, [0, 0.016, 0.10], { metalness: 0.6 });
      magAnchor.set(0, -0.082, 0.035);
      addBox(magGroup, 0.026, 0.155, 0.038, mCol, [0, -0.015, 0], { metalness: 0.5 }, [0.16, 0, 0]);
    } else {
      addBox(gunGroup, 0.052, 0.076, 0.28, bMain, [0, 0.016, -0.06], { metalness: 0.5, roughness: 0.42 });
      addBox(gunGroup, 0.046, 0.060, 0.15, fMain, [0, 0.010, -0.25], { roughness: 0.68 });
      addHandguardVents(gunGroup, -0.31, -0.19, 0.014, 0.024);
      addRail(gunGroup, -0.30, 0.06, 0.054, 0.022);
      if (isMp5sd) {
        addCylinder(gunGroup, 0.024, 0.024, 0.19, 12, 0x1e293b, [0, 0.018, -0.38], { metalness: 0.55, roughness: 0.48 }, [Math.PI / 2, 0, 0]);
      } else {
        addBox(gunGroup, 0.022, 0.022, Math.max(0.06, Math.abs(zTip) - 0.30), 0x334155, [0, 0.018, (zTip - 0.31) * 0.5], { metalness: 0.7 });
        addMuzzleBrake(gunGroup, zTip, 0.018, 0.015);
      }
      addBox(gunGroup, 0.036, 0.066, 0.11, fDark, [0, 0.008, 0.14], { roughness: 0.78 });
      magAnchor.set(0, -0.088, -0.15);
      const isStraightMag = st === "ump" || st === "apc9";
      addBox(magGroup, 0.028, 0.145, 0.042, mCol, [0, -0.01, 0], {
        metalness: 0.45, opacity: st === "apc9" ? 0.75 : 1, transparent: st === "apc9",
      }, [isStraightMag ? 0 : -0.12, 0, 0]);
      addBox(magGroup, 0.032, 0.016, 0.048, 0x475569, [0, -0.080, isStraightMag ? 0 : -0.010], { metalness: 0.55 });
    }

    addBox(gunGroup, 0.034, 0.098, 0.050, 0x1e293b, [0, -0.062, 0.04], { roughness: 0.8 }, [0.16, 0, 0]);
    addTriggerGuard(gunGroup, -0.015, -0.020);
    addBox(boltGroup, 0.014, 0.022, 0.052, 0xcbd5e1, [0.023, 0.026, -0.075], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.024, 0.010, 0.014, 0x94a3b8, [-0.034, 0.034, -0.14], { metalness: 0.75 });
    gunGroup.add(boltGroup);
    if (!equippedMods?.optic) {
      const fz = isGripMag ? -0.20 : -0.29;
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      addBox(gunGroup, 0.008, 0.024, 0.010, 0x334155, [0, ironSightY - 0.014, fz], { metalness: 0.6 });
      addGlowSight(gunGroup, 0, ironSightY, fz, acc);
    }
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isP90 ? 0.022 : 0.030, isP90 ? -0.018 : 0.026, -0.075);
  } else if (modelId === "shotgun") {
    const isMagSg = rt === "mag" || MAG_SHOTGUN_IDS.has(up);
    const isDrumSg = st === "aa12" || st === "usas12";
    const isBullpupSg = st === "ksg" || st === "dp12";
    const isPump = !isMagSg;
    topY = st === "usas12" ? 0.092 : 0.056;
    ironSightY = st === "usas12" ? 0.110 : 0.078;
    zTip = (isBullpupSg ? -0.44 : -0.54) - dL;
    gripPos = [0, -0.072, 0.05];
    restHand.set(-0.024, -0.038, isBullpupSg ? -0.22 : -0.28);
    magAnchor.set(0, -0.078, -0.13);
    boltAnchor.set(0.034, 0.026, isBullpupSg ? 0.02 : -0.08);
    hasMag = isMagSg;

    addBox(gunGroup, st === "dp12" ? 0.068 : 0.056, 0.074, isBullpupSg ? 0.34 : 0.26, bMain, [0, 0.014, -0.05], { metalness: 0.55, roughness: 0.4 });
    if (!isBullpupSg) addBox(gunGroup, 0.042, 0.072, 0.16, fMain, [0, -0.010, 0.16], { roughness: 0.8 }, [-0.08, 0, 0]);
    if (st === "spas12") {
      addBox(gunGroup, 0.044, 0.012, 0.24, 0x334155, [0, 0.068, -0.02], { metalness: 0.72 });
      addBox(gunGroup, 0.044, 0.026, 0.016, 0x1e293b, [0, 0.062, -0.14], { metalness: 0.65 });
    }
    if (st === "usas12") {
      addBox(gunGroup, 0.030, 0.016, 0.20, 0x1e293b, [0, 0.084, -0.06], { roughness: 0.7 });
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, 0.03]);
      addBox(gunGroup, 0.026, 0.034, 0.022, 0x1e293b, [0, 0.064, -0.15]);
    }
    addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.008, -0.022);

    if (st === "dp12") {
      addCylinder(gunGroup, 0.015, 0.015, 0.30, 10, bDark, [-0.017, 0.032, -0.30], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.015, 0.015, 0.30, 10, bDark, [0.017, 0.032, -0.30], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.056, 0.028, 0.26, 0x334155, [0, 0.000, -0.28], { metalness: 0.65 });
      addRail(gunGroup, -0.36, 0.08, 0.051, 0.030);
    } else if (isBullpupSg) {
      addBox(gunGroup, 0.048, 0.028, 0.28, bDark, [0, 0.030, -0.29], { metalness: 0.7 });
      addBox(gunGroup, 0.052, 0.028, 0.26, 0x334155, [0, 0.000, -0.28], { metalness: 0.65 });
      addRail(gunGroup, -0.36, 0.08, 0.051, 0.026);
    } else {
      addBox(gunGroup, 0.030, 0.030, 0.38, bDark, [0, 0.032, -0.36], { metalness: 0.7, roughness: 0.3 });
      if (st === "sg_heat" || st === "spas12") addHandguardVents(gunGroup, -0.50, -0.20, 0.036, 0.018);
      addBox(gunGroup, 0.026, 0.026, 0.34, 0x334155, [0, 0.002, -0.34], { metalness: 0.65, roughness: 0.35 });
      addRail(gunGroup, -0.16, 0.06, 0.051, 0.024);
      for (let i = 0; i < 4; i++) {
        addBox(gunGroup, 0.014, 0.036, 0.014, 0xef4444, [-0.034, 0.012, -0.02 - i * 0.024], { roughness: 0.45 });
        addBox(gunGroup, 0.015, 0.012, 0.015, 0xfacc15, [-0.034, -0.006, -0.02 - i * 0.024], { metalness: 0.8 });
      }
    }
    const sgBoltZ = isBullpupSg ? 0.02 : -0.075;
    addBox(boltGroup, 0.014, 0.024, 0.068, 0xe2e8f0, [st === "dp12" ? 0.031 : 0.025, 0.024, sgBoltZ], { metalness: 0.85, roughness: 0.2 });
    gunGroup.add(boltGroup);

    if (isPump) {
      addBox(pumpGroup, 0.054, 0.044, 0.14, fMain, [0, -0.004, isBullpupSg ? -0.22 : -0.28], { roughness: 0.75 });
      gunGroup.add(pumpGroup);
    } else {
      addBox(gunGroup, 0.050, 0.054, 0.18, fMain, [0, 0.014, -0.26], { roughness: 0.7 });
      if (isDrumSg) {
        addCylinder(magGroup, 0.068, 0.068, 0.068, 14, mCol, [0, -0.024, 0], { metalness: 0.45, roughness: 0.5 }, [Math.PI / 2, 0, 0]);
        addCylinder(magGroup, 0.030, 0.030, 0.072, 10, 0x475569, [0, -0.024, 0], { metalness: 0.6 }, [Math.PI / 2, 0, 0]);
      } else {
        addBox(magGroup, 0.042, 0.14, 0.074, mCol, [0, -0.01, 0], { metalness: 0.4 });
      }
      magGroup.position.copy(magAnchor);
      gunGroup.add(magGroup);
    }

    if (!equippedMods?.optic) {
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      addBox(gunGroup, 0.008, 0.030, 0.010, 0x334155, [0, ironSightY - 0.018, zTip + 0.025], { metalness: 0.6 });
      addGlowSight(gunGroup, 0, ironSightY, zTip + 0.025, acc);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(st === "dp12" ? 0.038 : 0.032, 0.024, sgBoltZ);
  } else if (modelId === "lmg") {
    const isBeltLmg = rt === "belt_lmg";
    const isMg36 = st === "mg36";
    topY = 0.074;
    ironSightY = 0.098;
    zTip = -0.56 - dL;
    gripPos = [0, -0.078, 0.05];
    restHand.set(-0.032, -0.046, -0.28);
    magAnchor.set(isBeltLmg ? -0.012 : 0, -0.084, -0.14);
    boltAnchor.set(-0.044, 0.042, -0.08);

    addBox(gunGroup, 0.072, isBeltLmg ? 0.078 : 0.094, 0.30, bMain, [0, isBeltLmg ? 0.012 : 0.020, -0.06], { metalness: 0.55, roughness: 0.42 });

    if (isBeltLmg) {
      addBox(gunGroup, 0.058, 0.010, 0.18, 0x090d16, [0, 0.052, -0.08], { roughness: 0.85 });
      addBox(gunGroup, 0.064, 0.010, 0.036, 0x334155, [0, 0.054, -0.12], { metalness: 0.7 });

      beltGroup = new THREE.Group();
      beltLinks = [];
      for (let i = 0; i < 10; i++) {
        const link = new THREE.Group();
        addBox(link, 0.010, 0.010, 0.034, 0xfacc15, [0, 0, 0], { metalness: 0.85, roughness: 0.22 });
        addBox(link, 0.008, 0.008, 0.013, 0xea580c, [0, 0, -0.022], { metalness: 0.75, roughness: 0.28 });
        addBox(link, 0.013, 0.005, 0.011, 0x1e293b, [0, 0.003, 0.003], { metalness: 0.65 });
        positionBeltLink(link, i / 9, 0);
        beltGroup.add(link);
        beltLinks.push(link);
      }
      gunGroup.add(beltGroup);

      topCoverPivot = new THREE.Group();
      topCoverPivot.position.set(0, 0.054, -0.19);
      addBox(topCoverPivot, 0.070, 0.018, 0.26, bMain, [0, 0.009, 0.13], { metalness: 0.58, roughness: 0.38 });
      addBox(topCoverPivot, 0.076, 0.012, 0.022, 0x1e293b, [0, 0.006, 0.245], { metalness: 0.7 });
      addRail(topCoverPivot, 0.02, 0.23, 0.018, 0.028);
      if (!equippedMods?.optic) addApertureRearSight(topCoverPivot, ironSightY - 0.054, 0.22, 0x334155, acc);
      gunGroup.add(topCoverPivot);

      if (st === "lamg") {
        addCylinder(magGroup, 0.060, 0.060, 0.095, 12, mCol, [0, -0.01, 0], { roughness: 0.7 }, [Math.PI / 2, 0, 0]);
      } else {
        addBox(magGroup, 0.108, 0.112, 0.118, mCol, [0, -0.01, 0], { roughness: 0.72 });
      }
    } else if (isMg36) {
      addRail(gunGroup, -0.19, 0.07, 0.067, 0.028);
      addBox(gunGroup, 0.032, 0.016, 0.22, 0x1e293b, [0, 0.092, -0.06], { roughness: 0.7 });
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [-0.048, -0.024, 0], { metalness: 0.5 }, [Math.PI / 2, 0, 0]);
      addCylinder(magGroup, 0.052, 0.052, 0.056, 12, mCol, [0.048, -0.024, 0], { metalness: 0.5 }, [Math.PI / 2, 0, 0]);
      addBox(magGroup, 0.040, 0.080, 0.052, 0x334155, [0, 0.01, 0], { metalness: 0.5 });
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
    } else {
      addRail(gunGroup, -0.19, 0.07, 0.067, 0.028);
      addBox(magGroup, 0.034, 0.195, 0.064, mCol, [0, -0.03, 0], { roughness: 0.68 }, [-0.16, 0, 0]);
      if (!equippedMods?.optic) addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
    }

    if (st === "mg3") {
      addCylinder(gunGroup, 0.030, 0.030, 0.34, 12, bDark, [0, 0.022, -0.37], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addHandguardVents(gunGroup, -0.52, -0.22, 0.022, 0.030);
    } else {
      addBox(gunGroup, 0.064, 0.072, 0.20, bDark, [0, 0.014, -0.29], { metalness: 0.5 });
      addHandguardVents(gunGroup, -0.38, -0.21, 0.020, 0.032);
      if (st === "pkp") addBox(gunGroup, 0.024, 0.022, 0.22, 0x334155, [0, 0.078, -0.32], { metalness: 0.65 });
      addBox(gunGroup, 0.030, 0.030, 0.18 + dL, 0x334155, [0, 0.024, -0.47 - dL * 0.5], { metalness: 0.72 });
    }
    addMuzzleBrake(gunGroup, zTip, 0.024, 0.020);
    addBox(gunGroup, 0.054, 0.088, 0.15, fMain, [0, 0.002, 0.16], { roughness: 0.78 });
    addBox(gunGroup, 0.038, 0.102, 0.054, 0x1e293b, [0, -0.068, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.012, -0.026);
    addBox(boltGroup, 0.016, 0.026, 0.064, 0xcbd5e1, [0.034, 0.036, -0.07], { metalness: 0.85 });
    addBox(boltGroup, 0.028, 0.012, 0.016, 0x94a3b8, [-0.044, 0.042, -0.08], { metalness: 0.75 });
    gunGroup.add(boltGroup);
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.008, 0.036, 0.010, 0x334155, [0, ironSightY - 0.020, -0.37], { metalness: 0.6 });
      addGlowSight(gunGroup, 0, ironSightY, -0.37, acc);
    }
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0.040, 0.036, -0.07);
  } else if (modelId === "sniper") {
    const isBarrett = st === "barrett";
    const isBullpupSn = st === "dsr1";
    const isVss = st === "vss";
    const isWood = st === "svd" || st === "sks" || st === "mosin";

    topY = isBarrett ? 0.062 : 0.054;
    ironSightY = topY + 0.038;
    zTip = (isBarrett ? -0.72 : (isBullpupSn ? -0.56 : -0.64)) - dL;
    gripPos = [0, -0.074, 0.05];
    restHand.set(-0.024, -0.042, -0.26);
    magAnchor.set(0, -0.074, isBullpupSn ? 0.11 : -0.11);
    boltAnchor.set(0.036, 0.028, isBullpupSn ? 0.06 : -0.01);

    addBox(gunGroup, isBarrett ? 0.066 : 0.052, isBarrett ? 0.086 : 0.072, isBullpupSn ? 0.42 : 0.28, bMain, [0, 0.014, -0.05], { roughness: 0.62 });
    if (st === "mk12") {
      addCylinder(gunGroup, 0.024, 0.024, 0.24, 12, fMain, [0, 0.018, -0.28], { metalness: 0.5 }, [Math.PI / 2, 0, 0]);
    } else {
      addBox(gunGroup, 0.046, 0.056, 0.22, fMain, [0, 0.012, -0.28], { roughness: 0.68 });
      addHandguardVents(gunGroup, -0.37, -0.19, 0.016, 0.024);
    }
    addRail(gunGroup, -0.36, 0.06, topY - 0.004, 0.024);

    if (st === "m200" || st === "sv98") {
      addBox(gunGroup, 0.022, 0.016, 0.16, 0x334155, [0, 0.088, -0.24], { metalness: 0.65 });
    }
    if (isVss) {
      addCylinder(gunGroup, 0.023, 0.023, 0.30, 12, 0x1e293b, [0, 0.022, -0.46], { metalness: 0.55, roughness: 0.45 }, [Math.PI / 2, 0, 0]);
    } else {
      addBox(gunGroup, isBarrett ? 0.032 : 0.024, isBarrett ? 0.032 : 0.024, 0.28 + Math.max(0, dL), bMain, [0, 0.022, -0.52 - Math.max(0, dL) * 0.5], { metalness: 0.75, roughness: 0.28 });
      if (isBarrett) {
        addBox(gunGroup, 0.092, 0.048, 0.082, 0x1e293b, [0, 0.022, zTip - 0.02], { metalness: 0.7 });
      } else {
        addMuzzleBrake(gunGroup, zTip, 0.022, 0.022);
      }
    }

    addBox(gunGroup, 0.056, 0.020, 0.09, 0x1e293b, [0, -0.024, -0.38], { metalness: 0.6 });
    if (!isBullpupSn) {
      const stockCol = isWood || isVss ? 0x78350f : fMain;
      if (st === "awm" || st === "svd" || st === "vss" || st === "axmc") {
        addBox(gunGroup, 0.040, 0.026, 0.16, stockCol, [0, 0.026, 0.16], { roughness: 0.76 });
        addBox(gunGroup, 0.040, 0.022, 0.16, stockCol, [0, -0.034, 0.16], { roughness: 0.76 });
        addBox(gunGroup, 0.044, 0.088, 0.028, 0x1e293b, [0, -0.004, 0.24], { roughness: 0.85 });
      } else {
        addBox(gunGroup, 0.042, 0.084, 0.16, stockCol, [0, -0.004, 0.16], { roughness: 0.76 });
      }
    } else {
      addBox(gunGroup, 0.034, 0.085, 0.062, mCol, [0, -0.066, -0.15], { metalness: 0.5 });
    }
    addBox(gunGroup, 0.034, 0.095, 0.050, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    addTriggerGuard(gunGroup, -0.010, -0.022);
    const snBoltZ = isBullpupSn ? 0.06 : -0.06;
    addBox(boltGroup, 0.016, 0.022, 0.054, 0xe2e8f0, [isBarrett ? 0.031 : 0.024, 0.024, snBoltZ], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.036, 0.012, 0.012, 0xcbd5e1, [0.034, 0.026, snBoltZ + 0.05], { metalness: 0.85 });
    gunGroup.add(boltGroup);
    if (!equippedMods?.optic) {
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, topY + 0.012, -0.01], { metalness: 0.6 });
      addBox(gunGroup, 0.024, 0.022, 0.020, 0x1e293b, [0, topY + 0.012, -0.14], { metalness: 0.6 });
      addCylinder(gunGroup, 0.021, 0.021, 0.24, 10, 0x334155, [0, topY + 0.038, -0.09], { metalness: 0.55, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.030, 0.030, 0.008, 0x38bdf8, [0, topY + 0.038, 0.032], { emissive: 0x0284c7, emissiveIntensity: 0.9, roughness: 0.15 });
    }
    addBox(magGroup, isBarrett ? 0.044 : 0.034, isBarrett ? 0.125 : 0.096, isBarrett ? 0.095 : 0.068, mCol, [0, -0.01, 0], { metalness: 0.5 });
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(isBarrett ? 0.038 : 0.032, 0.026, snBoltZ);
  } else if (modelId === "gl") {
    const isSidearmGl = SIDEARM_GL_IDS.has(up);
    const isRevolverGl = rt === "revolver_gl" || REVOLVER_GL_IDS.has(up);
    const isPumpGl = rt === "pump_gl" || PUMP_GL_IDS.has(up);
    hasMag = false;

    if (isSidearmGl) {
      const isWood = up === "P13";
      topY = 0.064;
      zTip = -0.32;
      gripPos = [0, -0.064, 0.03];
      restHand.set(-0.022, -0.068, -0.09);
      magAnchor.set(-0.02, 0.016, -0.12);
      boltAnchor.set(-0.03, 0.03, -0.10);

      addBox(gunGroup, 0.052, 0.066, 0.12, isWood ? 0x334155 : 0x1e293b, [0, 0.012, 0.0], { metalness: 0.55 });
      addBox(gunGroup, 0.038, 0.096, 0.054, isWood ? 0x78350f : 0x1e293b, [0, -0.054, 0.035], { roughness: 0.82 }, [0.24, 0, 0]);
      addTriggerGuard(gunGroup, -0.022, -0.018);

      glBarrelPivot = new THREE.Group();
      glBarrelPivot.position.set(0, 0.004, -0.06);
      addCylinder(glBarrelPivot, 0.030, 0.030, 0.24, 12, 0x475569, [0, 0.022, -0.12], { metalness: 0.68, roughness: 0.32 }, [Math.PI / 2, 0, 0]);
      addBox(glBarrelPivot, 0.054, 0.034, 0.14, isWood ? 0x92400e : 0x334155, [0, -0.014, -0.09], { roughness: 0.78 });
      if (!isWood) addBox(glBarrelPivot, 0.024, 0.068, 0.026, 0x1e293b, [0, -0.056, -0.14], { roughness: 0.82 });
      addGlowSight(glBarrelPivot, 0, 0.058, -0.22, 0xfacc15);
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.034, 0.026, -0.07);
    } else if (isRevolverGl) {
      const isRg6 = up === "R07";
      topY = isRg6 ? 0.090 : 0.102;
      zTip = isRg6 ? -0.41 : -0.49;
      gripPos = [0, -0.074, 0.05];
      restHand.set(-0.024, -0.058, isRg6 ? -0.27 : -0.29);
      magAnchor.set(-0.045, 0.012, -0.14);
      boltAnchor.set(-0.05, 0.04, -0.14);

      if (isRg6) {
        addBox(gunGroup, 0.054, 0.074, 0.14, 0x334155, [0, 0.012, 0.02], { metalness: 0.6 });
        addBox(gunGroup, 0.018, 0.018, 0.18, 0x475569, [0, 0.030, 0.17], { metalness: 0.72 });
        addBox(gunGroup, 0.018, 0.018, 0.18, 0x475569, [0, -0.022, 0.17], { metalness: 0.72 });
        addBox(gunGroup, 0.036, 0.088, 0.022, 0x1e293b, [0, 0.004, 0.26], { roughness: 0.85 });
        addCylinder(gunGroup, 0.032, 0.032, 0.17, 12, 0x334155, [0, 0.026, -0.31], { metalness: 0.68, roughness: 0.35 }, [Math.PI / 2, 0, 0]);
        addCylinder(gunGroup, 0.036, 0.036, 0.022, 12, 0x1e293b, [0, 0.026, -0.39], { metalness: 0.72 }, [Math.PI / 2, 0, 0]);
        addBox(gunGroup, 0.034, 0.020, 0.24, 0x334155, [0, 0.084, -0.15], { metalness: 0.65 });
        addBox(gunGroup, 0.024, 0.044, 0.014, 0x475569, [0, 0.074, -0.34], { metalness: 0.7 });
        addGlowSight(gunGroup, 0, 0.096, -0.34, 0x22c55e);
        addBox(gunGroup, 0.026, 0.082, 0.030, 0x1e293b, [0, -0.052, -0.27], { roughness: 0.82 }, [-0.14, 0, 0]);
      } else {
        addBox(gunGroup, 0.058, 0.078, 0.16, 0x27272a, [0, 0.012, 0.02], { roughness: 0.65 });
        addBox(gunGroup, 0.028, 0.028, 0.14, 0x334155, [0, 0.022, 0.14], { metalness: 0.6 });
        addBox(gunGroup, 0.044, 0.088, 0.10, 0x1e293b, [0, -0.002, 0.21], { roughness: 0.78 });
        addCylinder(gunGroup, 0.031, 0.031, 0.25, 12, 0x475569, [0, 0.026, -0.35], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
        addRail(gunGroup, -0.45, -0.22, 0.056, 0.034);
        addBox(gunGroup, 0.028, 0.088, 0.032, 0x1e293b, [0, -0.052, -0.29], { roughness: 0.82 });
        addBox(gunGroup, 0.042, 0.038, 0.092, 0x334155, [0, 0.104, -0.14], { metalness: 0.58 });
        addGlowSight(gunGroup, 0, 0.106, -0.14, 0xef4444);
      }

      addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
      addTriggerGuard(gunGroup, -0.008, -0.022);

      glCylinderPivot = new THREE.Group();
      glCylinderPivot.position.set(0, 0.016, -0.14);
      glCylinderGroup = new THREE.Group();
      const cylLen = isRg6 ? 0.165 : 0.145;
      addCylinder(glCylinderGroup, 0.018, 0.018, cylLen, 10, 0x1e293b, [0, 0, 0], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        const cx = Math.cos(ang) * 0.042;
        const cy = Math.sin(ang) * 0.042;
        addCylinder(glCylinderGroup, 0.022, 0.022, cylLen - 0.004, 10, isRg6 ? 0x475569 : 0x27272a, [cx, cy, 0], { metalness: 0.58, roughness: 0.38 }, [Math.PI / 2, 0, 0]);
        addCylinder(glCylinderGroup, 0.015, 0.015, cylLen + 0.006, 10, isRg6 ? 0x4d7c0f : 0xeab308, [cx, cy, -0.004], { metalness: 0.72, roughness: 0.28 }, [Math.PI / 2, 0, 0]);
      }
      glCylinderPivot.add(glCylinderGroup);
      gunGroup.add(glCylinderPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.064, 0.020, -0.14);
    } else if (isPumpGl) {
      topY = 0.094;
      zTip = -0.46;
      gripPos = [0, -0.072, 0.05];
      restHand.set(-0.024, -0.048, -0.28);
      magAnchor.set(-0.02, 0.01, -0.14);
      boltAnchor.set(-0.04, 0.04, -0.14);

      addBox(gunGroup, 0.058, 0.088, 0.18, 0x334155, [0, 0.022, 0.01], { metalness: 0.58 });
      addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
      addTriggerGuard(gunGroup, -0.008, -0.022);
      addBox(gunGroup, 0.020, 0.020, 0.16, 0x475569, [0, 0.046, 0.17], { metalness: 0.75 });
      addBox(gunGroup, 0.040, 0.082, 0.024, 0x1e293b, [0, 0.014, 0.25], { roughness: 0.85 });
      addCylinder(gunGroup, 0.028, 0.028, 0.34, 12, 0x475569, [0, 0.072, -0.25], { metalness: 0.6 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.026, 0.026, 0.36, 12, 0x1e293b, [0, 0.022, -0.27], { metalness: 0.68 }, [Math.PI / 2, 0, 0]);
      addBox(pumpGroup, 0.068, 0.052, 0.15, 0x4b5563, [0, -0.012, -0.28], { roughness: 0.78 });
      gunGroup.add(pumpGroup);
      addGlowSight(gunGroup, 0, 0.106, -0.38, 0xfacc15);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.036, 0.020, -0.04);
    } else {
      const isM79 = up === "R01";
      topY = 0.082;
      zTip = -0.46;
      gripPos = [0, -0.072, 0.05];
      restHand.set(-0.024, -0.054, -0.26);
      magAnchor.set(-0.02, 0.01, -0.14);
      boltAnchor.set(-0.04, 0.04, -0.14);

      addBox(gunGroup, 0.056, 0.076, 0.16, isM79 ? 0x334155 : 0x1e293b, [0, 0.012, 0.02], { roughness: 0.62 });
      if (isM79) {
        addBox(gunGroup, 0.046, 0.082, 0.18, 0x78350f, [0, -0.008, 0.18], { roughness: 0.8 }, [-0.10, 0, 0]);
        addBox(gunGroup, 0.036, 0.095, 0.052, 0x78350f, [0, -0.062, 0.05], { roughness: 0.82 }, [0.22, 0, 0]);
      } else {
        addBox(gunGroup, 0.024, 0.024, 0.16, 0x475569, [0, 0.020, 0.16], { metalness: 0.65 });
        addBox(gunGroup, 0.042, 0.084, 0.06, 0x1e293b, [0, 0.002, 0.24], { roughness: 0.8 });
        addBox(gunGroup, 0.036, 0.095, 0.052, 0x1e293b, [0, -0.062, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
      }
      addTriggerGuard(gunGroup, -0.008, -0.022);

      glBarrelPivot = new THREE.Group();
      glBarrelPivot.position.set(0, 0.006, -0.06);
      addCylinder(glBarrelPivot, 0.031, 0.031, 0.36, 12, 0x475569, [0, 0.020, -0.19], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(glBarrelPivot, 0.054, 0.036, 0.18, isM79 ? 0x92400e : 0x334155, [0, -0.016, -0.16], { roughness: 0.78 });
      if (isM79) {
        addBox(glBarrelPivot, 0.034, 0.068, 0.012, 0x334155, [0, 0.072, -0.14], { metalness: 0.7 });
        addGlowSight(glBarrelPivot, 0, 0.060, -0.35, 0xfacc15);
      } else {
        addBox(glBarrelPivot, 0.028, 0.076, 0.032, 0x1e293b, [0, -0.054, -0.22], { roughness: 0.8 });
        addRail(glBarrelPivot, -0.34, -0.06, 0.052, 0.026);
        addGlowSight(glBarrelPivot, 0, 0.064, -0.34, 0xef4444);
      }
      gunGroup.add(glBarrelPivot);

      buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
      ejectAnchor.position.set(0.036, 0.020, -0.08);
    }
  } else if (modelId === "rocket") {
    topY = 0.072;
    zTip = isFrontLoadRocket ? -0.58 : -0.46;
    gripPos = [0, -0.078, 0.04];
    restHand.set(-0.028, -0.064, -0.20);
    magAnchor.set(0, 0.026, isFrontLoadRocket ? -0.50 : 0.22);
    boltAnchor.set(-0.05, 0.03, -0.10);
    hasMag = false;

    if (up === "R02") {
      addCylinder(gunGroup, 0.030, 0.030, 0.64, 12, 0x475569, [0, 0.026, -0.12], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.039, 0.039, 0.24, 12, 0x92400e, [0, 0.026, -0.10], { roughness: 0.8 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.048, 0.030, 0.12, 12, 0x334155, [0, 0.026, 0.24], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.014, 0.042, 0.014, 0x1e293b, [0, 0.068, -0.40], { metalness: 0.7 });
      warheadMesh = addCylinder(gunGroup, 0.012, 0.052, 0.14, 12, 0x3f6212, [0, 0.026, -0.51], { roughness: 0.55 }, [-Math.PI / 2, 0, 0]);
    } else if (up === "R04") {
      addCylinder(gunGroup, 0.044, 0.044, 0.64, 12, 0x1e293b, [0, 0.026, -0.12], { metalness: 0.55, roughness: 0.45 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.072, 0.044, 0.16, 12, 0x334155, [0, 0.026, 0.26], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.048, 0.048, 0.04, 12, 0x475569, [0, 0.026, -0.44], { metalness: 0.7 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.024, 0.048, 0.020, 0x334155, [0, 0.088, -0.22], { metalness: 0.6 });
      addBox(gunGroup, 0.024, 0.048, 0.020, 0x334155, [0, 0.088, -0.02], { metalness: 0.6 });
      addBox(gunGroup, 0.026, 0.020, 0.22, 0x1e293b, [0, 0.112, -0.12], { roughness: 0.75 });
      addCylinder(gunGroup, 0.022, 0.022, 0.16, 10, 0x334155, [-0.068, 0.046, -0.12], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
      addGlowSight(gunGroup, -0.068, 0.046, -0.038, 0x38bdf8);
    } else if (up === "R05") {
      addCylinder(gunGroup, 0.056, 0.056, 0.66, 12, 0x4d7c0f, [0, 0.026, -0.12], { roughness: 0.65 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.145, 0.145, 0.072, 0x1e293b, [0, 0.026, -0.44], { roughness: 0.85 });
      addBox(gunGroup, 0.145, 0.145, 0.068, 0x1e293b, [0, 0.026, 0.22], { roughness: 0.85 });
      addBox(gunGroup, 0.088, 0.096, 0.18, 0x334155, [-0.095, 0.032, -0.12], { metalness: 0.45, roughness: 0.55 });
      addBox(gunGroup, 0.042, 0.042, 0.012, 0x38bdf8, [-0.095, 0.050, -0.212], { emissive: 0x0284c7, emissiveIntensity: 1.0 });
      addBox(gunGroup, 0.036, 0.028, 0.012, 0x22c55e, [-0.095, 0.008, -0.212], { emissive: 0x16a34a, emissiveIntensity: 0.9 });
    } else if (up === "R09") {
      addCylinder(gunGroup, 0.052, 0.052, 0.62, 12, 0x3f6212, [0, 0.026, -0.11], { roughness: 0.62 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.132, 0.128, 0.13, 0xa16207, [0, 0.026, -0.39], { roughness: 0.72 });
      addBox(gunGroup, 0.136, 0.020, 0.035, 0xfacc15, [0, 0.026, -0.34], { roughness: 0.4 });
      addBox(gunGroup, 0.124, 0.118, 0.065, 0x334155, [0, 0.026, 0.21], { roughness: 0.75 });
      addBox(gunGroup, 0.042, 0.048, 0.11, 0x1e293b, [-0.072, 0.054, -0.14], { metalness: 0.6 });
      addGlowSight(gunGroup, -0.072, 0.054, -0.084, 0xef4444);
    } else {
      addCylinder(gunGroup, 0.044, 0.044, 0.66, 12, 0x4d7c0f, [0, 0.026, -0.12], { roughness: 0.6 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.046, 0.046, 0.038, 12, 0xfacc15, [0, 0.026, -0.34], { roughness: 0.4 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.046, 0.046, 0.016, 12, 0x0f172a, [0, 0.026, -0.31], { roughness: 0.6 }, [Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.056, 0.044, 0.08, 12, 0x1e293b, [0, 0.026, -0.45], { roughness: 0.8 }, [-Math.PI / 2, 0, 0]);
      addCylinder(gunGroup, 0.062, 0.044, 0.12, 12, 0x1e293b, [0, 0.026, 0.24], { roughness: 0.8 }, [Math.PI / 2, 0, 0]);
      addBox(gunGroup, 0.020, 0.038, 0.016, 0x1e293b, [-0.024, 0.080, -0.26], { metalness: 0.6 });
      addGlowSight(gunGroup, -0.024, 0.094, -0.26, 0x22c55e);
    }

    addBox(gunGroup, 0.034, 0.088, 0.046, 0x1e293b, [0, -0.056, -0.18], { roughness: 0.82 });
    addBox(gunGroup, 0.036, 0.092, 0.048, 0x1e293b, [0, -0.058, 0.04], { roughness: 0.82 }, [0.16, 0, 0]);
    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(0, 0.026, isFrontLoadRocket ? -0.52 : 0.26);
  } else {
    // 突擊步槍 AR & 戰鬥步槍 BR（全 26 支依 REAL_WEAPON_SPECS 區分外型）
    const isAk = st === "ak74" || st === "ak12" || st === "ak308" || st === "an94" || st === "asval";
    const isBullpup = st === "aug" || st === "famas" || st === "mdrx" || st === "ash12";
    const isScar = st === "scar" || st === "scar_h" || st === "bren2";
    const isStraightBr = st === "scar_h" || st === "fal" || st === "g3" || st === "hk417" || st === "xm7" || st === "m14" || st === "ak308";

    topY = (st === "famas" || st === "g36" || st === "ash12") ? 0.088 : (isScar ? 0.068 : 0.058);
    ironSightY = topY + 0.024;
    zTip = (isBullpup ? -0.48 : -0.54) - dL;
    gripPos = isBullpup ? [0, -0.072, -0.04] : [0, -0.074, 0.05];
    restHand.set(-0.026, -0.038, -0.27);
    magAnchor.set(0, -0.082, isBullpup ? 0.12 : -0.14);
    boltAnchor.set(-0.036, 0.036, isBullpup ? -0.14 : -0.05);

    if (isAk) {
      addBox(gunGroup, 0.052, 0.072, 0.27, bMain, [0, 0.014, -0.05], { metalness: 0.55, roughness: 0.42 });
      addBox(gunGroup, 0.048, 0.054, 0.19, fMain, [0, 0.010, -0.28], { roughness: 0.78 });
      if (st === "ak12" || st === "ak308") addRail(gunGroup, -0.36, 0.06, 0.052, 0.024);
      if (st === "asval") {
        addCylinder(gunGroup, 0.022, 0.022, 0.26, 12, 0x1e293b, [0, 0.020, -0.44], { metalness: 0.55, roughness: 0.45 }, [Math.PI / 2, 0, 0]);
      } else {
        addBox(gunGroup, 0.024, 0.024, 0.18, 0x475569, [0, 0.044, -0.29], { metalness: 0.65 });
        addBox(gunGroup, 0.022, 0.022, 0.18 + Math.max(0, dL), 0x334155, [0, 0.018, -0.46 - Math.max(0, dL) * 0.5], { metalness: 0.72 });
        addMuzzleBrake(gunGroup, zTip, 0.018, 0.016);
      }
      addBox(gunGroup, 0.042, 0.074, 0.15, fDark, [0, -0.008, 0.15], { roughness: 0.8 }, [-0.08, 0, 0]);
      addBox(gunGroup, 0.034, 0.095, 0.048, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    } else if (isBullpup) {
      addBox(gunGroup, st === "ash12" ? 0.066 : 0.058, st === "ash12" ? 0.096 : 0.086, 0.50, fMain, [0, 0.014, -0.08], { roughness: 0.64 });
      addHandguardVents(gunGroup, -0.31, -0.16, 0.018, 0.030);
      if (st === "famas" || st === "ash12") {
        addBox(gunGroup, 0.032, 0.016, 0.28, bMain, [0, 0.084, -0.08], { metalness: 0.55 });
        addBox(gunGroup, 0.026, 0.034, 0.022, bMain, [0, 0.064, 0.04]);
        addBox(gunGroup, 0.026, 0.034, 0.022, bMain, [0, 0.064, -0.20]);
      } else {
        addRail(gunGroup, -0.30, 0.08, 0.057, 0.026);
      }
      if (st === "aug") addBox(gunGroup, 0.024, 0.070, 0.026, 0x1e293b, [0, -0.056, -0.26], { roughness: 0.8 }, [-0.15, 0, 0]);
      addBox(gunGroup, st === "ash12" ? 0.036 : 0.024, st === "ash12" ? 0.036 : 0.024, 0.16, bMain, [0, 0.022, -0.41], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.022, st === "ash12" ? 0.024 : 0.016);
      addBox(gunGroup, 0.034, 0.095, 0.048, 0x1e293b, [0, -0.064, -0.04], { roughness: 0.82 }, [0.16, 0, 0]);
    } else {
      addBox(gunGroup, 0.056, isScar ? 0.056 : 0.046, 0.27, bMain, [0, 0.030, -0.05], { metalness: 0.55, roughness: 0.38 });
      addBox(gunGroup, 0.050, 0.036, 0.25, bDark, [0, -0.010, -0.05], { metalness: 0.45, roughness: 0.5 });
      addBox(gunGroup, 0.044, 0.030, 0.074, bDark, [0, -0.034, -0.14], { metalness: 0.45 });
      addBox(gunGroup, 0.048, 0.060, st === "t112" || st === "mcx" ? 0.24 : 0.20, fMain, [0, 0.018, -0.28], { roughness: 0.62 });
      addHandguardVents(gunGroup, -0.37, -0.20, 0.020, 0.025);
      if (st === "g36") {
        addBox(gunGroup, 0.032, 0.016, 0.24, bMain, [0, 0.084, -0.08], { roughness: 0.65 });
        addBox(gunGroup, 0.024, 0.032, 0.020, bMain, [0, 0.064, 0.02]);
        addBox(gunGroup, 0.024, 0.032, 0.020, bMain, [0, 0.064, -0.18]);
      } else {
        addRail(gunGroup, -0.37, 0.07, isScar ? 0.058 : 0.052, 0.024);
      }
      addBox(gunGroup, 0.022, 0.022, 0.17 + Math.max(0, dL), 0x334155, [0, 0.020, -0.46 - Math.max(0, dL) * 0.5], { metalness: 0.72 });
      addMuzzleBrake(gunGroup, zTip, 0.020, 0.016);
      if (st === "fal") {
        addBox(gunGroup, 0.018, 0.018, 0.16, 0x334155, [0, 0.028, 0.16], { metalness: 0.65 });
        addBox(gunGroup, 0.018, 0.018, 0.16, 0x334155, [0, -0.024, 0.16], { metalness: 0.65 });
        addBox(gunGroup, 0.042, 0.084, 0.024, 0x1e293b, [0, 0.002, 0.24], { roughness: 0.85 });
      } else {
        addBox(gunGroup, 0.028, 0.028, 0.14, 0x334155, [0, 0.024, 0.14], { metalness: 0.6 });
        addBox(gunGroup, 0.044, isScar ? 0.098 : 0.088, 0.11, isScar ? fMain : fDark, [0, -0.002, 0.21], { roughness: 0.76 });
      }
      addBox(gunGroup, 0.034, 0.096, 0.048, 0x1e293b, [0, -0.064, 0.05], { roughness: 0.82 }, [0.18, 0, 0]);
    }

    addTriggerGuard(gunGroup, isBullpup ? -0.10 : -0.01, -0.024);
    const rfBoltZ = isBullpup ? 0.06 : -0.075;
    const rfBoltX = st === "ash12" ? 0.031 : 0.025;
    addBox(boltGroup, 0.014, 0.022, 0.062, 0xcbd5e1, [rfBoltX, 0.028, rfBoltZ], { metalness: 0.85, roughness: 0.2 });
    addBox(boltGroup, 0.030, 0.010, 0.014, 0x94a3b8, [-0.034, 0.036, isBullpup ? -0.14 : -0.05], { metalness: 0.75 });
    gunGroup.add(boltGroup);

    if (!equippedMods?.optic) {
      addApertureRearSight(gunGroup, ironSightY, 0.03, 0x334155, acc);
      const frontZ = isBullpup ? -0.32 : -0.39;
      addBox(gunGroup, 0.008, 0.034, 0.010, 0x334155, [0, ironSightY - 0.020, frontZ], { metalness: 0.6 });
      addGlowSight(gunGroup, 0, ironSightY, frontZ, acc);
    }

    const magTiltZ = st === "an94" ? 0.26 : 0;
    addBox(magGroup, 0.032, isStraightBr ? 0.118 : 0.140, 0.062, mCol, [0, -0.012, 0], { roughness: 0.62, metalness: 0.35 }, [isStraightBr ? 0 : -0.14, 0, magTiltZ]);
    addBox(magGroup, 0.036, 0.016, 0.068, 0x475569, [0, isStraightBr ? -0.072 : -0.082, isStraightBr ? 0 : -0.012], { metalness: 0.5 }, [0, 0, magTiltZ]);
    magGroup.position.copy(magAnchor);
    gunGroup.add(magGroup);

    buildRightHand(gunGroup, gripPos[0], gripPos[1], gripPos[2]);
    ejectAnchor.position.set(rfBoltX + 0.008, 0.028, rfBoltZ);
  }

  // 若裝有 1x 紅點／全息鏡，自動對齊紅點準星高度
  if (equippedMods?.optic && modelId !== "rocket" && modelId !== "gl" && !THROWABLE_IDS.has(modelId)) {
    ironSightY = (topCoverPivot ? 0.070 : topY) + 0.030;
  }

  const finalTip = addAttachments3D(gunGroup, magGroup, modelId, rawWeaponId, equippedMods, zTip, topY, topCoverPivot) ?? zTip;
  muzzleAnchor.position.set(0, 0.022, finalTip - 0.02);
  flashMesh.position.copy(muzzleAnchor.position);
  gunGroup.add(muzzleAnchor);
  gunGroup.add(ejectAnchor);
  gunGroup.add(flashMesh);

  const leftHandData = buildArticulatedLeftHand(gunGroup);
  if (modelId === "shotgun") {
    addBox(leftHandData.shellHolder, 0.018, 0.018, 0.048, 0xef4444, [0, 0.024, -0.015], { roughness: 0.4 });
    addBox(leftHandData.shellHolder, 0.019, 0.019, 0.016, 0xfacc15, [0, 0.024, 0.016], { metalness: 0.85 });
  } else if (modelId === "gl") {
    addCylinder(leftHandData.shellHolder, 0.018, 0.018, 0.072, 10, up === "R07" ? 0x4d7c0f : 0xeab308, [0, 0.026, -0.01], { metalness: 0.65 }, [Math.PI / 2, 0, 0]);
  } else if (modelId === "rocket") {
    if (isFrontLoadRocket) {
      addCylinder(leftHandData.shellHolder, 0.012, 0.052, 0.14, 10, 0x3f6212, [0, 0.026, -0.03], { roughness: 0.55 }, [-Math.PI / 2, 0, 0]);
    } else {
      addCylinder(leftHandData.shellHolder, 0.030, 0.030, 0.15, 10, 0x4d7c0f, [0, 0.026, -0.02], { roughness: 0.6 }, [Math.PI / 2, 0, 0]);
    }
  }

  const shoulderPos = new THREE.Vector3(-0.34, -0.34, 0.28);

  return {
    root,
    gunGroup,
    magGroup,
    pumpGroup,
    boltGroup,
    topCoverPivot,
    beltGroup,
    beltLinks,
    glCylinderPivot,
    glCylinderGroup,
    glBarrelPivot,
    warheadMesh,
    muzzleAnchor,
    ejectAnchor,
    flashMesh,
    leftHandData,
    anchors: { restHand, magAnchor, boltAnchor, shoulderPos, hasMag, topMag },
    ironSightY,
    isPump: isPumpShotgunId(modelId, rawWeaponId, rt),
    isSidearmGl: SIDEARM_GL_IDS.has(up),
    isSideOpenGl: up === "P14" || up === "R03",
    isFrontLoadRocket,
    reloadType: rt,
    modelId,
  };
}

function getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods) {
  const uidKey = rawWeaponId || modelId;
  const rt = resolveReloadType(modelId, uidKey, reloadType);
  const key = `v1052full110_${modelId}__${uidKey}__${rt}__${makeModSignature(equippedMods)}`;
  if (rigCache.has(key)) return { key, rig: rigCache.get(key) };

  if (rigCache.size >= MAX_RIG_CACHE) {
    const oldestKey = rigCache.keys().next().value;
    if (oldestKey) rigCache.delete(oldestKey);
  }
  const rig = createWeaponRig(modelId, uidKey, rt, equippedMods);
  rigCache.set(key, rig);
  return { key, rig };
}

function triggerStagedReloadAudio(rig, prog, reloadSessionKey, pumpReloadActive) {
  if (pumpReloadActive) return;
  if (reloadAudioState.key !== reloadSessionKey) {
    reloadAudioState.key = reloadSessionKey;
    reloadAudioState.s1 = false;
    reloadAudioState.s2 = false;
    reloadAudioState.s3 = false;
    reloadAudioState.s4 = false;
    reloadAudioState.s5 = false;
  }

  const rt = rig.reloadType || "mag";

  if (rt === "belt_lmg") {
    if (!reloadAudioState.s1 && prog >= 0.04) { reloadAudioState.s1 = true; playReloadStage("lmg_cover_open"); }
    if (!reloadAudioState.s2 && prog >= 0.22) { reloadAudioState.s2 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s3 && prog >= 0.46) { reloadAudioState.s3 = true; playReloadStage("lmg_belt_feed"); }
    if (!reloadAudioState.s4 && prog >= 0.72) { reloadAudioState.s4 = true; playReloadStage("lmg_cover_close"); }
    if (!reloadAudioState.s5 && prog >= 0.84) { reloadAudioState.s5 = true; playReloadStage("lmg_bolt_rack"); }
    return;
  }

  if (rt === "break_gl" || rig.modelId === "gl") {
    if (!reloadAudioState.s1 && prog >= 0.12) { reloadAudioState.s1 = true; playReloadStage("gl_open"); }
    if (!reloadAudioState.s2 && prog >= 0.54) { reloadAudioState.s2 = true; playReloadStage("gl_shell_in"); }
    if (!reloadAudioState.s3 && prog >= 0.78) { reloadAudioState.s3 = true; playReloadStage("gl_close"); }
    return;
  }

  if (rig.modelId === "rocket") {
    if (!reloadAudioState.s1 && prog >= 0.16) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
    if (!reloadAudioState.s2 && prog >= 0.62) { reloadAudioState.s2 = true; playReloadStage("shell_in"); }
    if (!reloadAudioState.s3 && prog >= 0.80) { reloadAudioState.s3 = true; playReloadStage("bolt_rack"); }
    return;
  }

  if (!reloadAudioState.s1 && prog >= 0.14) { reloadAudioState.s1 = true; playReloadStage("mag_out"); }
  if (!reloadAudioState.s2 && prog >= 0.64) { reloadAudioState.s2 = true; playReloadStage("mag_in"); }
  if (!reloadAudioState.s3 && prog >= 0.78) {
    reloadAudioState.s3 = true;
    playReloadStage(rig.modelId === "pistol" ? "slide_rack" : "bolt_rack");
  }
}

function applyReloadAnimation(rig, reloadProg, now, opts = {}) {
  const {
    gunGroup, magGroup, pumpGroup, boltGroup, topCoverPivot, beltGroup, beltLinks,
    glCylinderPivot, glCylinderGroup, glBarrelPivot, warheadMesh,
    leftHandData, anchors, isPump, reloadType, modelId, isFrontLoadRocket,
  } = rig;
  const {
    reloadStartAt = 0,
    pumpReloadActive = false,
    pumpNextShellAt = 0,
    pumpShellIntervalMs = 480,
    glCylinderAngle = 0,
  } = opts;
  const p = clamp01(reloadProg);
  const lh = leftHandData.handGroup;
  const rest = anchors.restHand;
  const magA = anchors.magAnchor;
  const boltA = anchors.boltAnchor;

  leftHandData.shellHolder.visible = false;
  magGroup.visible = true;
  magGroup.position.copy(magA);
  magGroup.rotation.set(0, 0, 0);
  boltGroup.position.set(0, 0, 0);
  pumpGroup.position.set(0, 0, 0);
  if (topCoverPivot) topCoverPivot.rotation.set(0, 0, 0);
  if (beltGroup) {
    beltGroup.visible = true;
    beltGroup.position.set(0, 0, 0);
    beltGroup.rotation.set(0, 0, 0);
  }
  if (beltLinks) {
    for (let i = 0; i < beltLinks.length; i++) {
      positionBeltLink(beltLinks[i], i / (beltLinks.length - 1), 0);
    }
  }
  if (glCylinderPivot) { glCylinderPivot.position.set(0, 0.016, -0.14); glCylinderPivot.rotation.set(0, 0, 0); }
  if (glBarrelPivot) glBarrelPivot.rotation.set(0, 0, 0);
  if (warheadMesh) warheadMesh.visible = p >= 0.76;

  let gunDipY = 0;
  let gunRotX = 0;
  let gunRotZ = 0;
  let gunRotY = 0;
  let hx = rest.x, hy = rest.y, hz = rest.z;

  if (reloadType === "belt_lmg" && topCoverPivot) {
    const hold = p < 0.12 ? p / 0.12 : (p > 0.92 ? (1 - p) / 0.08 : 1);
    const slamKick = (p >= 0.74 && p <= 0.82) ? Math.sin(((p - 0.74) / 0.08) * Math.PI) : 0;
    const rackKick = (p >= 0.84 && p <= 0.94) ? Math.sin(((p - 0.84) / 0.10) * Math.PI) : 0;

    gunDipY = -hold * 0.052 - slamKick * 0.025;
    gunRotX = hold * 0.16 - slamKick * 0.10;
    gunRotZ = hold * 0.22 - rackKick * 0.08;
    gunRotY = hold * 0.15;

    let coverOpen = 0;
    if (p < 0.20) coverOpen = clamp01((p - 0.03) / 0.15);
    else if (p < 0.68) coverOpen = 1;
    else if (p < 0.82) coverOpen = 1 - Math.pow(clamp01((p - 0.68) / 0.14), 2);
    topCoverPivot.rotation.x = -coverOpen * 1.18;

    if (p >= 0.20 && p < 0.34) {
      const t = (p - 0.20) / 0.14;
      magGroup.position.set(magA.x, magA.y - t * 0.24, magA.z);
    } else if (p >= 0.34 && p < 0.38) {
      magGroup.visible = false;
    } else if (p >= 0.38 && p < 0.50) {
      const t = 1 - Math.pow(1 - (p - 0.38) / 0.12, 2);
      magGroup.position.set(magA.x, magA.y - (1 - t) * 0.24, magA.z);
    }

    if (beltGroup) {
      if (p < 0.48) {
        beltGroup.visible = false;
      } else if (p < 0.68) {
        const ft = 1 - Math.pow(1 - (p - 0.48) / 0.20, 2);
        beltGroup.visible = true;
        beltGroup.position.set(lerp(-0.08, 0, ft), lerp(-0.11, 0, ft), 0);
        beltGroup.rotation.set(0, 0, lerp(0.72, 0, ft));
      } else {
        beltGroup.visible = true;
        beltGroup.position.set(0, 0, 0);
        beltGroup.rotation.set(0, 0, 0);
      }
    }

    if (p < 0.20) {
      const t = p / 0.20;
      hx = lerp(rest.x, -0.02, t);
      hy = lerp(rest.y, 0.14, t);
      hz = lerp(rest.z, -0.04, t);
    } else if (p < 0.36) {
      const t = (p - 0.20) / 0.16;
      hx = lerp(-0.02, magA.x - 0.03, t);
      hy = lerp(0.14, magA.y - 0.20, t);
      hz = lerp(-0.04, magA.z, t);
    } else if (p < 0.50) {
      const t = (p - 0.36) / 0.14;
      hx = lerp(magA.x - 0.03, -0.085, t);
      hy = lerp(magA.y - 0.20, -0.03, t);
      hz = lerp(magA.z, -0.115, t);
    } else if (p < 0.68) {
      const t = 1 - Math.pow(1 - (p - 0.50) / 0.18, 2);
      hx = lerp(-0.085, 0.012, t);
      hy = lerp(-0.03, 0.072, t);
      hz = -0.115;
    } else if (p < 0.82) {
      const t = (p - 0.68) / 0.14;
      hx = lerp(0.012, -0.01, t);
      hy = lerp(0.17, 0.07, t);
      hz = lerp(-0.08, -0.02, t);
    } else if (p < 0.94) {
      const pull = Math.sin(((p - 0.82) / 0.12) * Math.PI);
      boltGroup.position.z = pull * 0.085;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.085;
    } else {
      const t = (p - 0.94) / 0.06;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  } else if (reloadType === "revolver_gl" && glCylinderPivot) {
    const elapsed = reloadStartAt > 0 ? Math.max(0, now - reloadStartAt) : 260;
    const openAmt = clamp01(elapsed / 160);
    const interval = Math.max(200, pumpShellIntervalMs || 620);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);
    const insertKick = sub >= 0.78 ? Math.sin(((sub - 0.78) / 0.22) * Math.PI) * 0.018 : 0;

    gunDipY = -openAmt * 0.052 + insertKick;
    gunRotX = openAmt * 0.18;
    gunRotZ = openAmt * 0.34;
    gunRotY = openAmt * 0.22;

    glCylinderPivot.position.set(-openAmt * 0.068, 0.012 - openAmt * 0.012, -0.14);
    glCylinderPivot.rotation.y = openAmt * 0.42;
    if (glCylinderGroup) glCylinderGroup.rotation.z = glCylinderAngle + sub * (Math.PI / 3);

    if (sub < 0.26) {
      const t = sub / 0.26;
      hx = lerp(-0.08, -0.14, t);
      hy = lerp(-0.12, -0.22, t);
      hz = lerp(-0.10, -0.04, t);
      leftHandData.shellHolder.visible = sub > 0.12;
    } else if (sub < 0.82) {
      const t = 1 - Math.pow(1 - (sub - 0.26) / 0.56, 2);
      hx = lerp(-0.14, -0.065, t);
      hy = lerp(-0.22, 0.005, t);
      hz = lerp(-0.04, -0.10, t);
      leftHandData.shellHolder.visible = true;
    } else {
      const t = (sub - 0.82) / 0.18;
      hx = lerp(-0.065, -0.08, t);
      hy = lerp(0.005, -0.12, t);
      hz = lerp(-0.10, -0.10, t);
      leftHandData.shellHolder.visible = false;
    }
  } else if (reloadType === "break_gl" && glBarrelPivot) {
    const wave = Math.sin(p * Math.PI);
    const snap = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;
    gunDipY = -wave * 0.05 + snap * 0.02;
    gunRotX = wave * 0.18 - snap * 0.10;
    gunRotZ = wave * 0.26;
    gunRotY = wave * 0.16;

    let openAmt = 0;
    if (p < 0.22) openAmt = p / 0.22;
    else if (p < 0.76) openAmt = 1;
    else if (p < 0.90) openAmt = 1 - (p - 0.76) / 0.14;

    if (rig.isSideOpenGl) glBarrelPivot.rotation.y = openAmt * 0.72;
    else glBarrelPivot.rotation.x = -openAmt * 0.68;

    if (p < 0.24) {
      const t = p / 0.24;
      hx = lerp(rest.x, -0.04, t);
      hy = lerp(rest.y, -0.08, t);
      hz = lerp(rest.z, -0.12, t);
    } else if (p < 0.42) {
      const t = (p - 0.24) / 0.18;
      hx = lerp(-0.04, -0.12, t);
      hy = lerp(-0.08, -0.22, t);
      hz = lerp(-0.12, -0.04, t);
      leftHandData.shellHolder.visible = t > 0.5;
    } else if (p < 0.74) {
      const t = 1 - Math.pow(1 - (p - 0.42) / 0.32, 2);
      hx = lerp(-0.12, -0.015, t);
      hy = lerp(-0.22, 0.012, t);
      hz = lerp(-0.04, -0.08, t);
      leftHandData.shellHolder.visible = t < 0.92;
    } else {
      const t = (p - 0.74) / 0.26;
      hx = lerp(-0.015, rest.x, t);
      hy = lerp(0.012, rest.y, t);
      hz = lerp(-0.08, rest.z, t);
    }
  } else if (pumpReloadActive || isPump || (modelId === "shotgun" && !anchors.hasMag)) {
    const elapsed = reloadStartAt > 0 ? Math.max(0, now - reloadStartAt) : 240;
    const tiltIn = clamp01(elapsed / 140);
    const interval = Math.max(150, pumpShellIntervalMs || 480);
    const sub = pumpNextShellAt > 0
      ? clamp01(1 - (pumpNextShellAt - now) / interval)
      : ((now % interval) / interval);
    const insertKick = sub >= 0.80 ? Math.sin(((sub - 0.80) / 0.20) * Math.PI) * 0.016 : 0;

    gunDipY = -tiltIn * 0.045 + insertKick;
    gunRotX = tiltIn * 0.18 + insertKick * 2.2;
    gunRotZ = tiltIn * 0.36;
    gunRotY = tiltIn * 0.18;

    if (sub < 0.24) {
      const t = sub / 0.24;
      hx = lerp(-0.01, -0.05, t);
      hy = lerp(-0.14, -0.23, t);
      hz = lerp(-0.07, -0.03, t);
      leftHandData.shellHolder.visible = sub > 0.12;
    } else if (sub < 0.84) {
      const t = (sub - 0.24) / 0.60;
      const ease = 1 - Math.pow(1 - t, 2);
      hx = lerp(-0.05, 0.0, ease);
      hy = lerp(-0.23, -0.032, ease);
      hz = lerp(-0.03, -0.085, ease);
      leftHandData.shellHolder.visible = true;
    } else {
      const t = (sub - 0.84) / 0.16;
      hx = lerp(0.0, -0.01, t);
      hy = lerp(-0.032, -0.14, t);
      hz = lerp(-0.085, -0.07, t);
      leftHandData.shellHolder.visible = false;
    }
  } else if (modelId === "rocket") {
    const wave = Math.sin(p * Math.PI);
    gunDipY = -wave * 0.05;
    gunRotX = wave * 0.14;
    gunRotZ = wave * 0.20;

    if (isFrontLoadRocket) {
      if (p < 0.22) {
        const t = p / 0.22;
        hx = lerp(rest.x, -0.02, t);
        hy = lerp(rest.y, 0.01, t);
        hz = lerp(rest.z, -0.66, t);
      } else if (p < 0.78) {
        const t = 1 - Math.pow(1 - (p - 0.22) / 0.56, 2);
        hx = lerp(-0.02, 0.0, t);
        hy = lerp(0.01, 0.004, t);
        hz = lerp(-0.66, -0.49, t);
        leftHandData.shellHolder.visible = t < 0.90;
      } else {
        const t = (p - 0.78) / 0.22;
        hx = lerp(0.0, rest.x, t);
        hy = lerp(0.004, rest.y, t);
        hz = lerp(-0.49, rest.z, t);
      }
    } else {
      if (p < 0.22) {
        const t = p / 0.22;
        hx = lerp(rest.x, -0.02, t);
        hy = lerp(rest.y, 0.01, t);
        hz = lerp(rest.z, 0.34, t);
      } else if (p < 0.78) {
        const t = 1 - Math.pow(1 - (p - 0.22) / 0.56, 2);
        hx = lerp(-0.02, 0.0, t);
        hy = lerp(0.01, 0.004, t);
        hz = lerp(0.34, 0.14, t);
        leftHandData.shellHolder.visible = t < 0.90;
      } else {
        const t = (p - 0.78) / 0.22;
        hx = lerp(0.0, rest.x, t);
        hy = lerp(0.004, rest.y, t);
        hz = lerp(0.14, rest.z, t);
      }
    }
  } else {
    const wave = Math.sin(p * Math.PI);
    const slapKick = (p >= 0.66 && p <= 0.74) ? Math.sin(((p - 0.66) / 0.08) * Math.PI) : 0;
    const boltKick = (p >= 0.78 && p <= 0.92) ? Math.sin(((p - 0.78) / 0.14) * Math.PI) : 0;

    gunDipY = -wave * 0.055 + slapKick * 0.022;
    gunRotX = wave * 0.20 + slapKick * 0.08;
    gunRotZ = wave * 0.34 - boltKick * 0.10;
    gunRotY = wave * 0.24;

    const dir = anchors.topMag ? 1 : -1;
    if (p < 0.14) {
      const t = p / 0.14;
      hx = lerp(rest.x, magA.x - 0.02, t);
      hy = lerp(rest.y, magA.y, t);
      hz = lerp(rest.z, magA.z, t);
    } else if (p < 0.36) {
      const t = (p - 0.14) / 0.22;
      const moveY = dir * t * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + t * 0.03);
      magGroup.rotation.z = t * 0.25;
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + t * 0.03;
    } else if (p < 0.46) {
      magGroup.visible = false;
      const t = (p - 0.36) / 0.10;
      hx = magA.x - 0.03;
      hy = magA.y + dir * (0.24 + Math.sin(t * Math.PI) * 0.05);
      hz = magA.z + 0.04;
    } else if (p < 0.70) {
      const t = (p - 0.46) / 0.24;
      const ease = 1 - Math.pow(1 - t, 2);
      const moveY = dir * (1 - ease) * 0.24;
      magGroup.position.set(magA.x, magA.y + moveY, magA.z + (1 - ease) * 0.03);
      hx = magA.x - 0.02;
      hy = magA.y + moveY;
      hz = magA.z + (1 - ease) * 0.03;
    } else if (p < 0.78) {
      const t = (p - 0.70) / 0.08;
      hx = lerp(magA.x - 0.02, boltA.x, t);
      hy = lerp(magA.y, boltA.y, t);
      hz = lerp(magA.z, boltA.z, t);
    } else if (p < 0.92) {
      const pull = Math.sin(((p - 0.78) / 0.14) * Math.PI);
      boltGroup.position.z = pull * 0.075;
      hx = boltA.x;
      hy = boltA.y;
      hz = boltA.z + pull * 0.075;
    } else {
      const t = (p - 0.92) / 0.08;
      hx = lerp(boltA.x, rest.x, t);
      hy = lerp(boltA.y, rest.y, t);
      hz = lerp(boltA.z, rest.z, t);
    }
  }

  gunGroup.position.y += gunDipY;
  gunGroup.rotation.x += gunRotX;
  gunGroup.rotation.y += gunRotY;
  gunGroup.rotation.z += gunRotZ;

  lh.visible = true;
  leftHandData.armGroup.visible = true;
  lh.position.set(hx, hy, hz);
  updateLeftForearm(leftHandData, lh.position, anchors.shoulderPos);
}

export function updateAndRenderWeapon3D({
  cw, ch, dt = 0.016, now, modelId, rawWeaponId = "", reloadType = "", equippedMods = null, zoom = 1,
  ironSight = false,
  reloadingUntil = 0, reloadMs = 1500, reloadStartAt = 0,
  pumpReloadActive = false, pumpNextShellAt = 0, pumpShellIntervalMs = 480,
  equipUntil = 0, equipMs = 600,
  actionHide = 0, riotActive = false, hidden = false,
  swayMult = 1, leftHand = false, recoil = 0,
  flashActive = false, flashStyle = "tactical", pumpSlide = 0,
  glCylinderAngle = 0, beltFeedPhase = 0,
}) {
  if (!isScene3DReady() && !initScene3D("ar-3d-canvas")) {
    return { rendered: false, muzzleScreen: null, ejectScreen: null };
  }

  const { vmRoot } = getScene3D();
  const safeDt = Math.min(0.08, Math.max(0.001, Number.isFinite(dt) ? dt : 0.016));
  const isReloading = reloadingUntil > now && reloadMs > 0 && !THROWABLE_IDS.has(modelId);
  const isEquipping = equipUntil > now && equipMs > 0;

  const rec = clamp01(recoil);
  if (modelId === "rocket") {
    if (rec > 0.55 && lastShotRec <= 0.55) {
      rocketFiredHideWarhead = true;
    }
    if (isReloading) {
      const totalDur = reloadStartAt > 0 && reloadingUntil > reloadStartAt ? (reloadingUntil - reloadStartAt) : reloadMs;
      const prog = reloadStartAt > 0 ? clamp01((now - reloadStartAt) / Math.max(1, totalDur)) : clamp01(1 - (reloadingUntil - now) / Math.max(1, reloadMs));
      if (prog >= 0.76) rocketFiredHideWarhead = false;
    }
  } else {
    rocketFiredHideWarhead = false;
  }
  lastShotRec = rec;

  if (wasPumpReloading && !pumpReloadActive && (modelId === "shotgun" || reloadType === "pump_gl")) {
    postPumpRackUntil = now + 260;
  }
  wasPumpReloading = Boolean(pumpReloadActive && isReloading);

  // 區分「高倍光學瞄準鏡 (wantAds)」與「機械瞄準 (wantIron)」
  const canSight = !hidden && !isReloading && !isEquipping && actionHide < 0.2
    && !THROWABLE_IDS.has(modelId) && !riotActive;
  const wantAds = canSight && zoom > 1 && !ironSight;
  const wantIron = canSight && Boolean(ironSight);

  adsBlend += ((wantAds ? 1 : 0) - adsBlend) * Math.min(1, safeDt * (wantAds ? 11.5 : 13.5));
  if (adsBlend < 0.004) adsBlend = 0;
  if (adsBlend > 0.996) adsBlend = 1;
  const adsEase = adsBlend * adsBlend * (3 - 2 * adsBlend);

  ironBlend += ((wantIron ? 1 : 0) - ironBlend) * Math.min(1, safeDt * (wantIron ? 13.0 : 14.5));
  if (ironBlend < 0.004) ironBlend = 0;
  if (ironBlend > 0.996) ironBlend = 1;
  const ironEase = ironBlend * ironBlend * (3 - 2 * ironBlend);

  const scopeEl = document.getElementById("scope-overlay");
  if (scopeEl) {
    if (zoom > 1 && !ironSight && !hidden) {
      const scopeAlpha = clamp01((adsBlend - 0.56) / 0.36);
      scopeEl.style.opacity = String(scopeAlpha.toFixed(3));
      scopeEl.style.transform = `scale(${(1.07 - scopeAlpha * 0.07).toFixed(3)})`;
    } else {
      scopeEl.style.opacity = "0";
      scopeEl.style.transform = "";
    }
  }

  const drawGun = !hidden && actionHide < 0.96 && adsBlend < 0.92;
  if (!drawGun) {
    if (activeRig) activeRig.root.visible = false;
    renderScene3D(cw, ch);
    return { rendered: true, muzzleScreen: null, ejectScreen: null };
  }

  const { key, rig } = getOrCreateRig(modelId, rawWeaponId, reloadType, equippedMods);
  if (activeCacheKey !== key) {
    if (activeRig && activeRig.root.parent === vmRoot) vmRoot.remove(activeRig.root);
    vmRoot.add(rig.root);
    activeRig = rig;
    activeCacheKey = key;
  }
  rig.root.visible = true;

  const isLandscape = cw > ch;
  const hipX = isLandscape ? (riotActive ? 0.30 : 0.27) : (riotActive ? 0.25 : 0.21);
  const hipY = isLandscape ? (riotActive ? -0.22 : -0.21) : (riotActive ? -0.25 : -0.24);
  const hipZ = isLandscape ? -0.52 : -0.56;

  // 機械瞄準舉槍位置：將 3D 中空覘孔拉近並對齊視野正中央（X=0, Y=-ironSightY）
  const ironTargetY = -(rig.ironSightY || 0.078);
  const ironTargetZ = isLandscape ? -0.27 : -0.31;

  const combinedEase = Math.max(adsEase, ironEase);
  let baseX = lerp(hipX, 0.0, combinedEase);
  let baseY = adsEase >= ironEase
    ? lerp(hipY, -0.095, adsEase)
    : lerp(hipY, ironTargetY, ironEase);
  let baseZ = adsEase >= ironEase
    ? lerp(hipZ, -0.34, adsEase)
    : lerp(hipZ, ironTargetZ, ironEase);

  const tSec = now * 0.0022;
  const rawSway = Math.max(0.2, Math.min(3.0, Number(swayMult) || 1));
  const sw = rawSway * (1 - combinedEase * 0.60);
  const swayX = Math.cos(tSec) * 0.006 * sw;
  const swayY = Math.sin(tSec * 2) * 0.006 * sw;

  // v10.5.2 殘血／重傷雙頻手部與槍身顫抖（鎮靜劑可有效抑震；機瞄時仍保留明顯手抖）
  const tremorIntensity = clamp01((rawSway - 1.18) / 0.85);
  const tFast = now * 0.001;
  const tremScale = (1 - combinedEase * 0.32) * tremorIntensity;
  const tremX = tremScale > 0 ? (Math.sin(tFast * 8.4) * 0.55 + Math.cos(tFast * 19.3) * 0.45) * 0.011 * tremScale : 0;
  const tremY = tremScale > 0 ? (Math.cos(tFast * 6.9) * 0.55 + Math.sin(tFast * 16.7) * 0.45) * 0.009 * tremScale : 0;
  const tremPitch = tremScale > 0 ? Math.sin(tFast * 12.1) * 0.022 * tremScale : 0;
  const tremYaw = tremScale > 0 ? Math.cos(tFast * 10.6) * 0.018 * tremScale : 0;
  const tremRoll = tremScale > 0 ? Math.sin(tFast * 14.3) * 0.036 * tremScale : 0;

  let equipDipY = 0;
  let equipRotX = 0;
  if (isEquipping) {
    const ep = clamp01(1 - (equipUntil - now) / equipMs);
    const ease = 1 - Math.pow(1 - ep, 3);
    equipDipY = -(1 - ease) * 0.26;
    equipRotX = -(1 - ease) * 0.55;
  }

  const ironRecDamp = 1 - ironEase * 0.38;
  const recZ = rec * (modelId === "shotgun" || modelId === "sniper" || modelId === "rocket" || modelId === "gl" ? 0.075 : 0.042) * ironRecDamp;
  const recPitch = rec * (modelId === "shotgun" || modelId === "sniper" || modelId === "gl" ? 0.14 : 0.075) * ironRecDamp;

  rig.root.position.set(
    (leftHand ? -1 : 1) * (baseX + swayX + tremX),
    baseY + swayY + tremY + equipDipY - actionHide * 0.32,
    baseZ + recZ
  );
  rig.root.scale.set(leftHand ? -1 : 1, 1, 1);

  const hipRotY = isLandscape ? 0.12 : 0.10;
  rig.gunGroup.position.set(0, 0, 0);
  rig.gunGroup.rotation.set(
    lerp(0.04, 0.0, combinedEase) + equipRotX + recPitch + tremPitch - actionHide * 0.45,
    lerp(hipRotY, 0.0, combinedEase) + tremYaw,
    tremRoll
  );

  rig.flashMesh.visible = Boolean(flashActive && !THROWABLE_IDS.has(modelId));
  if (rig.flashMesh.visible) {
    const fSc = (flashStyle === "suppressed" ? 0.42 : 0.95) * (1 - ironEase * 0.25);
    rig.flashMesh.scale.set(fSc, fSc, fSc);
    rig.flashMesh.rotation.z = (now * 0.05) % Math.PI;
  }

  if (isReloading) {
    const totalDur = reloadStartAt > 0 && reloadingUntil > reloadStartAt
      ? (reloadingUntil - reloadStartAt)
      : reloadMs;
    const prog = reloadStartAt > 0
      ? clamp01((now - reloadStartAt) / Math.max(1, totalDur))
      : clamp01(1 - (reloadingUntil - now) / Math.max(1, reloadMs));
    const sessionKey = `${reloadStartAt || reloadingUntil}_${rawWeaponId || modelId}`;
    triggerStagedReloadAudio(rig, prog, sessionKey, pumpReloadActive);
    applyReloadAnimation(rig, prog, now, {
      reloadStartAt,
      pumpReloadActive,
      pumpNextShellAt,
      pumpShellIntervalMs,
      glCylinderAngle,
    });
  } else {
    reloadAudioState.key = "";
    rig.magGroup.visible = true;
    rig.magGroup.position.copy(rig.anchors.magAnchor);
    rig.magGroup.rotation.set(0, 0, 0);
    if (rig.topCoverPivot) rig.topCoverPivot.rotation.set(0, 0, 0);

    if (rig.beltGroup) {
      rig.beltGroup.visible = true;
      rig.beltGroup.position.set(0, 0, 0);
      rig.beltGroup.rotation.set(0, 0, 0);
      if (rig.beltLinks && rig.beltLinks.length > 0) {
        const n = rig.beltLinks.length;
        const frac = ((beltFeedPhase % 1) + 1) % 1;
        for (let i = 0; i < n; i++) {
          const t = (i + frac) / n;
          const vib = rec > 0.08 ? Math.sin(now * 0.09 + i * 1.3) * rec : 0;
          positionBeltLink(rig.beltLinks[i], t, vib);
        }
      }
    }

    if (rig.glCylinderPivot) { rig.glCylinderPivot.position.set(0, 0.016, -0.14); rig.glCylinderPivot.rotation.set(0, 0, 0); }
    if (rig.glCylinderGroup) rig.glCylinderGroup.rotation.z = glCylinderAngle;
    if (rig.glBarrelPivot) rig.glBarrelPivot.rotation.set(0, 0, 0);
    if (rig.warheadMesh) rig.warheadMesh.visible = !rocketFiredHideWarhead;

    const postRackSlide = now < postPumpRackUntil
      ? Math.sin(clamp01(1 - (postPumpRackUntil - now) / 260) * Math.PI)
      : 0;
    const ps = rig.isPump ? clamp01(Math.max(pumpSlide, postRackSlide)) : 0;
    rig.pumpGroup.position.set(0, 0, ps * 0.085);
    rig.boltGroup.position.set(0, 0, Math.max(rec * 0.045, ps * 0.055));

    const showLeft = !THROWABLE_IDS.has(modelId) && !((modelId === "pistol" || rig.isSidearmGl) && riotActive);
    rig.leftHandData.handGroup.visible = showLeft;
    rig.leftHandData.armGroup.visible = showLeft;
    rig.leftHandData.shellHolder.visible = false;
    if (showLeft) {
      const r = rig.anchors.restHand;
      const handTremX = tremScale > 0 ? Math.sin(tFast * 21.5) * 0.004 * tremScale : 0;
      const handTremY = tremScale > 0 ? Math.cos(tFast * 18.2) * 0.004 * tremScale : 0;
      rig.leftHandData.handGroup.position.set(r.x + handTremX, r.y - ps * 0.008 + handTremY, r.z + ps * 0.085);
      updateLeftForearm(rig.leftHandData, rig.leftHandData.handGroup.position, rig.anchors.shoulderPos);
    }
  }

  rig.root.updateMatrixWorld(true);
  renderScene3D(cw, ch);

  rig.muzzleAnchor.getWorldPosition(_vWorld);
  const muzzleScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);
  rig.ejectAnchor.getWorldPosition(_vWorld);
  const ejectScreen = projectViewmodelPointToScreen(_vWorld, cw, ch);

  return { rendered: true, muzzleScreen, ejectScreen };
}
