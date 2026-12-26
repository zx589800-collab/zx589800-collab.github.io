// ==========================================================
// GLOBAL AR HUNT V11.5 - 全 110 支實槍與 47 款戰術配件 3D 外觀規格表與構型判定 (weapons_3d_specs.js)
// 1. 集中管理 9 大類共 110 支槍械真實配色、槍管長度偏移 (L) 與構型樣式 (style)
// 2. 集中管理寫實低面數體素風格全 47 款配件 3D 外觀規格表 (ATTACHMENT_3D_SPECS / getAttachment3DSpec) 與動態後座力／槍機反衝參數 (getWeaponRecoilProfile)
// 3. 完整保留換彈類型判定 (resolveReloadType)、泵動判定 (isPumpShotgunId) 與配件快取簽章 (makeModSignature)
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

// ── 寫實低面數體素風格全 47 款實體配件 3D 外觀規格表（零額外貼圖、共用材質低耗電） ──
export const ATTACHMENT_3D_SPECS = {
  // 瞄準鏡 (10)
  opt_rds:       { slot: "optic",  shape: "rds",       color: 0x1e293b, accent: 0xef4444, len: 0.075, height: 0.042 },
  opt_reflex:    { slot: "optic",  shape: "reflex",    color: 0x18181b, accent: 0x22c55e, len: 0.062, height: 0.044 },
  opt_mini:      { slot: "optic",  shape: "mini",      color: 0x27272a, accent: 0xf59e0b, len: 0.044, height: 0.028 },
  opt_holo:      { slot: "optic",  shape: "holo",      color: 0x1f2937, accent: 0xef4444, len: 0.088, height: 0.050 },
  opt_2x:        { slot: "optic",  shape: "prism",     color: 0x27272a, accent: 0x38bdf8, len: 0.105, height: 0.048 },
  opt_3x:        { slot: "optic",  shape: "prism3x",   color: 0x334155, accent: 0x2ef2b8, len: 0.125, height: 0.052 },
  opt_4x:        { slot: "optic",  shape: "acog",      color: 0x1e293b, accent: 0xef4444, len: 0.145, height: 0.054 },
  opt_canted:    { slot: "optic",  shape: "canted",    color: 0x1e293b, accent: 0x22c55e, len: 0.145, height: 0.054, hasCanted: true },
  opt_6x:        { slot: "optic",  shape: "lpvo",      color: 0x27272a, accent: 0x38bdf8, len: 0.195, height: 0.052 },
  opt_8x:        { slot: "optic",  shape: "sniper8x",  color: 0x0f172a, accent: 0x38bdf8, len: 0.245, height: 0.058 },

  // 槍口 (8)
  muz_fh:        { slot: "muzzle", shape: "fh",        color: 0x1e293b, accent: 0x64748b, len: 0.052, rad: 0.015, silenced: false },
  muz_comp:      { slot: "muzzle", shape: "comp",      color: 0x27272a, accent: 0x94a3b8, len: 0.062, rad: 0.017, silenced: false },
  muz_tac_brake: { slot: "muzzle", shape: "tac_brake", color: 0x334155, accent: 0x38bdf8, len: 0.068, rad: 0.018, silenced: false },
  muz_sup_cqb:   { slot: "muzzle", shape: "sup_cqb",   color: 0x1e293b, accent: 0x475569, len: 0.115, rad: 0.022, silenced: true },
  muz_breach:    { slot: "muzzle", shape: "breach",    color: 0x18181b, accent: 0xef4444, len: 0.072, rad: 0.020, silenced: false },
  muz_sup:       { slot: "muzzle", shape: "sup",       color: 0x18181b, accent: 0x334155, len: 0.170, rad: 0.022, silenced: true },
  muz_sup_hvy:   { slot: "muzzle", shape: "sup_hvy",   color: 0x3f3a2e, accent: 0xc2b280, len: 0.215, rad: 0.025, silenced: true },
  muz_ap:        { slot: "muzzle", shape: "ap_brake",  color: 0x64748b, accent: 0xfacc15, len: 0.082, rad: 0.024, silenced: false },

  // 握把 (7)
  grp_ang:       { slot: "grip",   shape: "angled",    color: 0x1e293b, accent: 0x475569 },
  grp_stubby:    { slot: "grip",   shape: "stubby",    color: 0x27272a, accent: 0x64748b },
  grp_vert:      { slot: "grip",   shape: "vert",      color: 0x18181b, accent: 0x334155 },
  grp_se5:       { slot: "grip",   shape: "se5",       color: 0x3f3a2e, accent: 0xc2b280 },
  grp_bcm:       { slot: "grip",   shape: "bcm",       color: 0x27272a, accent: 0x38bdf8 },
  grp_bipod:     { slot: "grip",   shape: "bipod",     color: 0x1e293b, accent: 0x94a3b8 },
  grp_hvy_bipod: { slot: "grip",   shape: "hvy_bipod", color: 0x0f172a, accent: 0x2ef2b8 },

  // 彈匣 (6)
  mag_quick:     { slot: "mag",    shape: "quick",     color: 0x1e293b, accent: 0x38bdf8 },
  mag_dual:      { slot: "mag",    shape: "dual",      color: 0x27272a, accent: 0xfacc15 },
  mag_ext:       { slot: "mag",    shape: "ext",       color: 0x1f2937, accent: 0x64748b },
  mag_ap_ext:    { slot: "mag",    shape: "ap_ext",    color: 0x18181b, accent: 0xef4444 },
  mag_casket:    { slot: "mag",    shape: "casket",    color: 0x334155, accent: 0xf59e0b },
  mag_drum:      { slot: "mag",    shape: "drum",      color: 0x18181b, accent: 0x475569 },

  // 槍托 (6)
  stk_fold:      { slot: "stock",  shape: "fold",      color: 0x27272a, accent: 0x64748b },
  stk_skel:      { slot: "stock",  shape: "skel",      color: 0x334155, accent: 0x94a3b8 },
  stk_tac:       { slot: "stock",  shape: "tac",       color: 0x1e293b, accent: 0x475569 },
  stk_ergo:      { slot: "stock",  shape: "ergo",      color: 0x27272a, accent: 0x38bdf8 },
  stk_cheek:     { slot: "stock",  shape: "cheek",     color: 0x3f3a2e, accent: 0xc2b280 },
  stk_prs:       { slot: "stock",  shape: "prs",       color: 0x18181b, accent: 0x2ef2b8 },

  // 側軌雷射 (5)
  las_red:       { slot: "laser",  shape: "red",       color: 0x18181b, beam: 0xef4444 },
  las_green:     { slot: "laser",  shape: "green",     color: 0x1e293b, beam: 0x22c55e },
  las_light:     { slot: "laser",  shape: "light",     color: 0x27272a, beam: 0xfef08a },
  las_peq:       { slot: "laser",  shape: "peq",       color: 0x8b7d5b, beam: 0x2ef2b8 },
  las_range:     { slot: "laser",  shape: "range",     color: 0x1e293b, beam: 0x38bdf8 },

  // 槍管／護木 (5)
  bar_cqb:       { slot: "barrel", shape: "cqb",       color: 0x1e293b, accent: 0x475569, lenDelta: -0.07 },
  bar_carbon:    { slot: "barrel", shape: "carbon",    color: 0x111827, accent: 0x38bdf8, lenDelta: -0.02 },
  bar_fluted:    { slot: "barrel", shape: "fluted",    color: 0x475569, accent: 0x94a3b8, lenDelta: 0.04 },
  bar_hvy:       { slot: "barrel", shape: "hvy",       color: 0x1f2937, accent: 0x64748b, lenDelta: 0.08 },
  bar_match:     { slot: "barrel", shape: "match",     color: 0xcbd5e1, accent: 0x2ef2b8, lenDelta: 0.10 },
};

export function getAttachment3DSpec(attId) {
  if (!attId) return null;
  return ATTACHMENT_3D_SPECS[String(attId)] || null;
}

// ── 動態後座與槍機反衝動畫曲線（隨槍種與已裝備配件即時微調） ──
export function getWeaponRecoilProfile(modelId = "rifle", rawWeaponId = "", equippedMods = null) {
  const up = String(rawWeaponId || "").toUpperCase();
  const baseByModel = {
    pistol:  { kickZ: 0.055, pitchUp: 0.14, rollSnap: 0.045, boltTravel: 0.048, recoverRate: 13.5 },
    smg:     { kickZ: 0.048, pitchUp: 0.095, rollSnap: 0.035, boltTravel: 0.042, recoverRate: 14.5 },
    rifle:   { kickZ: 0.068, pitchUp: 0.125, rollSnap: 0.042, boltTravel: 0.058, recoverRate: 11.8 },
    shotgun: { kickZ: 0.128, pitchUp: 0.24, rollSnap: 0.072, boltTravel: 0.068, recoverRate: 8.2 },
    lmg:     { kickZ: 0.075, pitchUp: 0.135, rollSnap: 0.052, boltTravel: 0.062, recoverRate: 10.2 },
    sniper:  { kickZ: 0.138, pitchUp: 0.25, rollSnap: 0.065, boltTravel: 0.078, recoverRate: 7.4 },
    rocket:  { kickZ: 0.165, pitchUp: 0.22, rollSnap: 0.040, boltTravel: 0.000, recoverRate: 6.5 },
    gl:      { kickZ: 0.115, pitchUp: 0.20, rollSnap: 0.048, boltTravel: 0.025, recoverRate: 8.0 },
  };
  const p = { ...(baseByModel[modelId] || baseByModel.rifle) };

  // 7.62 戰鬥步槍 (B*) 與精準射手 (D*) 增加紮實跳動感
  if (up.startsWith("B")) { p.kickZ *= 1.16; p.pitchUp *= 1.18; }
  else if (up.startsWith("D")) { p.kickZ *= 1.12; p.pitchUp *= 1.14; }

  // 依據已裝配的制退器／握把／槍托／重管縮減視覺後座上揚（讓改裝體感更直覺）
  const mods = equippedMods && typeof equippedMods === "object" ? equippedMods : null;
  if (mods) {
    let mult = 1.0;
    const dbGetAtt = typeof window !== "undefined" ? window.WeaponDB?.getAttachment : null;
    const allAtts = typeof window !== "undefined" && Array.isArray(window.ATTACHMENTS_DATA) ? window.ATTACHMENTS_DATA : null;
    if (typeof dbGetAtt === "function" || allAtts) {
      Object.values(mods).forEach((id) => {
        if (!id) return;
        const a = typeof dbGetAtt === "function"
          ? dbGetAtt(id)
          : allAtts.find((x) => x.id === id);
        const rm = Number(a?.mods?.recoilMult);
        if (Number.isFinite(rm) && rm > 0) mult *= rm;
      });
    } else {
      if (mods.muzzle) mult *= 0.88;
      if (mods.grip) mult *= 0.88;
      if (mods.stock) mult *= 0.90;
    }
    mult = Math.max(0.55, Math.min(1.15, mult));
    p.kickZ *= mult;
    p.pitchUp *= mult;
    p.rollSnap *= mult;
  }
  return p;
}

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
