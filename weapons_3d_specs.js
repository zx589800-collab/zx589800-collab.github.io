// ==========================================================
// GLOBAL AR HUNT v10.5.3 - 全 110 支實槍 3D 外觀規格表與構型判定 (weapons_3d_specs.js)
// 1. 集中管理 9 大類共 110 支槍械真實配色、槍管長度偏移 (L) 與構型樣式 (style)
// 2. 提供換彈類型判定 (resolveReloadType)、泵動判定 (isPumpShotgunId) 與配件快取簽章
// ==========================================================
export const THROWABLE_IDS = new Set(["frag", "smoke", "flash"]);
export const SIDEARM_GL_IDS = new Set(["P13", "P14"]);
export const REVOLVER_GL_IDS = new Set(["R06", "R07"]);
export const BREAK_GL_IDS = new Set(["P13", "P14", "R01", "R03"]);
export const PUMP_GL_IDS = new Set(["R10"]);
export const FRONT_LOAD_ROCKET_IDS = new Set(["R02"]);
export const BELT_LMG_IDS = new Set(["L02", "L03", "L05", "L06", "L07", "L08", "L09", "L10", "L11"]);
export const MAG_SHOTGUN_IDS = new Set(["SG05", "SG06", "SG07", "SG08", "SG11"]);
export const SILENCED_INTEGRAL_IDS = new Set(["A12", "D07", "S12"]);

// ── 全 110 支實槍獨立視覺規格表（依現實槍型配色、構型與專屬特徵定義） ──
export const REAL_WEAPON_SPECS = {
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

export function getWeaponSpec(rawWeaponId, modelId) {
  const up = String(rawWeaponId || "").toUpperCase();
  return REAL_WEAPON_SPECS[up] || {
    b: 0x334155, d: 0x1e293b, f: 0x27272a, m: 0x1e293b, a: 0x2ef2b8, L: 0, style: modelId || "m4",
  };
}

export function resolveReloadType(modelId, rawWeaponId, explicitType = "") {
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

export function isPumpShotgunId(modelId, rawWeaponId, reloadType = "") {
  const rt = resolveReloadType(modelId, rawWeaponId, reloadType);
  if (rt === "pump" || rt === "pump_gl") return true;
  if (modelId !== "shotgun") return false;
  const up = String(rawWeaponId || "").toUpperCase();
  return !MAG_SHOTGUN_IDS.has(up);
}

export function makeModSignature(equippedMods) {
  if (!equippedMods || typeof equippedMods !== "object") return "none";
  const keys = Object.keys(equippedMods).filter((k) => equippedMods[k]).sort();
  return keys.length ? keys.map((k) => `${k}:${equippedMods[k]}`).join("|") : "none";
}
