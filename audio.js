// ==========================================================
// GLOBAL AR HUNT V11.5 - 純 Web Audio API 擬真多層次槍聲、戰術命中／金屬擊殺回饋、防毒面具與濾毒罐、機械換彈與近爆耳鳴模組 (audio.js)
// 1. 多層次程序化槍聲（超短破空瞬態＋口徑火藥主體＋膛壓重擊＋機械槍機循環＋空氣尾韻），細分 BR／DMR／AR／SMG／手槍／霰彈／機槍／狙擊／榴彈／火箭
// 2. 100% 純數學原創合成：極致乾脆瞬態命中 (hit_enemy / armor_hit / armor_break / headshot) ＋ 沉重終結重擊＋金屬銅鈴擊殺 (kill / headshot_kill)
// 3. 新增 V11.5 喪屍感染區專屬音效：防毒面具穿戴／卸下密封音 (gasmask_on / gasmask_off)、濾毒罐旋卸鎖定 (filter_swap)、濾毒耗盡警示與毒霧嗆咳 (filter_warn / toxic_cough)
// 4. 主輸出匯流排維持輕量動態壓縮器 (DynamicsCompressor)、內建消音 (S12/A12/D07) 判定、零鳥叫純機械換彈與近爆耳鳴控制
// ==========================================================

export const SOUND_STYLES = [
  { id: "tactical", label: "寫實戰術" },
];

const MUTE_KEY = "ar_sound_muted_v1";

function readInitialMuted() {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(MUTE_KEY) === "1";
  } catch (_) {
    return false;
  }
}

let audioCtx = null;
let masterFilter = null;
let masterComp = null;
let masterGain = null;
let noiseBuf = null;
let shaperCurve = null;
let muted = readInitialMuted();

// 追蹤目前播放中的耳鳴節點，避免連環爆炸疊加破音或靜音後殘留
let activeTinnitusNodes = null;

const GL_WEAPON_IDS = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);
const BUILTIN_SUPPRESSED_IDS = new Set(["S12", "A12", "D07"]);

function getCtx() {
  if (muted) return null;
  if (!audioCtx) {
    const Ctor = (typeof window !== "undefined") && (window.AudioContext || window.webkitAudioContext);
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function suspendAudioEngine() {
  try { stopVehicleEngineAudio(); } catch (_) {}
  try {
    if (activeTinnitusNodes) {
      activeTinnitusNodes.osc?.stop?.();
      activeTinnitusNodes.gain?.disconnect?.();
      activeTinnitusNodes = null;
    }
  } catch (_) {}
  try {
    if (audioCtx && audioCtx.state === "running") {
      audioCtx.suspend().catch(() => {});
    }
  } catch (_) {}
}

// 共用主輸出匯流排：低通濾波（耳鳴壓抑用）→ 輕量壓縮器（防連發破音）→ 主音量 → destination
function getOutputNode(ctx) {
  if (!masterFilter || !masterGain || masterFilter.context !== ctx) {
    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.setValueAtTime(20000, ctx.currentTime);
    masterFilter.Q.value = 0.7;

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1.0, ctx.currentTime);

    if (typeof ctx.createDynamicsCompressor === "function") {
      masterComp = ctx.createDynamicsCompressor();
      masterComp.threshold.setValueAtTime(-10, ctx.currentTime);
      masterComp.knee.setValueAtTime(12, ctx.currentTime);
      masterComp.ratio.setValueAtTime(5, ctx.currentTime);
      masterComp.attack.setValueAtTime(0.003, ctx.currentTime);
      masterComp.release.setValueAtTime(0.12, ctx.currentTime);
      masterFilter.connect(masterComp).connect(masterGain).connect(ctx.destination);
    } else {
      masterComp = null;
      masterFilter.connect(masterGain).connect(ctx.destination);
    }
  }
  return masterFilter;
}

function getNoiseBuffer(ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.6);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuf = buf;
  return buf;
}

// 軟飽和失真曲線：賦予槍聲火藥爆裂的真實厚度與衝擊力且不破音
function getSoftClipCurve() {
  if (shaperCurve) return shaperCurve;
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * 2.8);
  }
  shaperCurve = curve;
  return curve;
}

export function unlockAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
}

export function getSoundStyle() {
  return "tactical";
}

export function setSoundStyle() {
  return "tactical";
}

export function isAudioMuted() {
  return muted;
}

export function stopBlastTinnitus() {
  if (activeTinnitusNodes) {
    const { osc1, osc2, gain } = activeTinnitusNodes;
    try {
      const ctx = audioCtx;
      if (ctx) {
        const t = ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0.0001, t, 0.03);
        osc1.stop(t + 0.09);
        osc2.stop(t + 0.09);
      } else {
        osc1.stop();
        osc2.stop();
      }
    } catch (_) {}
    activeTinnitusNodes = null;
  }
  if (audioCtx && masterFilter && masterGain) {
    try {
      const t = audioCtx.currentTime;
      masterFilter.frequency.cancelScheduledValues(t);
      masterFilter.frequency.setTargetAtTime(20000, t, 0.05);
      masterGain.gain.cancelScheduledValues(t);
      masterGain.gain.setTargetAtTime(1.0, t, 0.05);
    } catch (_) {}
  }
}

export function setAudioMuted(val) {
  muted = Boolean(val);
  if (muted) {
    stopBlastTinnitus();
    stopVehicleEngineAudio();
  }
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (_) {}
  return muted;
}

export function isBuiltInSuppressedWeapon(weaponId) {
  if (!weaponId) return false;
  return BUILTIN_SUPPRESSED_IDS.has(String(weaponId).trim().toUpperCase());
}

function resolveAudioWeaponId(weaponId) {
  if (!weaponId) return "rifle";
  const raw = String(weaponId).trim();
  const low = raw.toLowerCase();
  if (["pistol", "smg", "shotgun", "rifle", "br", "dmr", "lmg", "sniper", "rocket", "gl"].includes(low)) return low;
  if (low === "ar" || low === "assault") return "rifle";
  if (low === "sr") return "sniper";
  if (low === "sg" || low === "shg") return "shotgun";
  if (low === "hg" || low === "sidearm") return "pistol";
  if (low === "mg") return "lmg";
  if (low === "40mm" || low === "grenade_launcher" || low === "revolver_gl" || low === "break_gl") return "gl";

  const up = raw.toUpperCase();
  if (GL_WEAPON_IDS.has(up) || up.startsWith("GL")) return "gl";
  if (up.startsWith("SG")) return "shotgun";
  if (up.startsWith("SN")) return "sniper";
  const ch = up[0];
  if (ch === "P") return "pistol";
  if (ch === "S") return "smg";
  if (ch === "G") return "shotgun";
  if (ch === "A") return "rifle";
  if (ch === "B") return "br";
  if (ch === "L" || ch === "M") return "lmg";
  if (ch === "D") return "dmr";
  if (ch === "N") return "sniper";
  if (ch === "R") return "rocket";
  return "rifle";
}

// ── 純噪音濾波脈衝（無音高、無鳥叫感：用於滑軌摩擦、卡榫清脆撞擊、彈鏈金屬聲、破空瞬態） ──
function triggerMechNoise(ctx, startAt, dur, filterType, freq, q, gainPeak, attackSec = 0.003, dest = null) {
  const out = dest || getOutputNode(ctx);
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const flt = ctx.createBiquadFilter();
  flt.type = filterType;
  flt.frequency.setValueAtTime(Math.max(60, freq), startAt);
  flt.Q.value = q;

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(gainPeak, startAt + Math.min(attackSec, dur * 0.3));
  g.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);

  src.connect(flt).connect(g).connect(out);
  const maxOffset = Math.max(0, Math.min(0.7, 1.5 - dur));
  src.start(startAt, Math.random() * maxOffset);
  src.stop(startAt + dur + 0.02);
}

// ── 低頻物理撞擊悶響（僅限 260Hz 以下，呈現金屬／槍身厚實撞擊感） ──
function triggerLowThud(ctx, startAt, freqStart, freqEnd, dur, gainPeak, dest = null) {
  const out = dest || getOutputNode(ctx);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(Math.min(260, freqStart), startAt);
  osc.frequency.exponentialRampToValueAtTime(Math.max(24, freqEnd), startAt + dur);
  g.gain.setValueAtTime(0.0001, startAt);
  g.gain.linearRampToValueAtTime(gainPeak, startAt + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);
  osc.connect(g).connect(out);
  osc.start(startAt);
  osc.stop(startAt + dur + 0.015);
}

// ── 近爆耳鳴與聽感壓抑（手榴彈 / 榴彈 / 火箭彈 / 閃光彈；閃光彈上限壓在 2.5 秒內） ──
export function playBlastTinnitus(options = {}) {
  const ctx = getCtx();
  if (!ctx) return 0;

  const type = String(options.type || "frag").toLowerCase();
  const maxRadiusM = Math.max(1, Number(options.maxRadiusM) || (type === "rocket" ? 16 : 12));
  const distM = Math.max(0, Number(options.distM) || 0);
  if (distM > maxRadiusM) return 0;

  const baseSec = Math.max(0.5, Number(options.baseSec) || 2.5);
  const rawCloseness = typeof options.intensity === "number"
    ? options.intensity
    : (1 - distM / maxRadiusM);
  const closeness = Math.max(0.12, Math.min(1, rawCloseness));

  let typeMult = 1.0;
  let gainScale = 1.0;
  if (type === "rocket") {
    typeMult = 1.12;
    gainScale = 1.08;
  } else if (type === "gl" || type === "grenade_launcher") {
    typeMult = 1.04;
    gainScale = 1.02;
  } else if (type === "flash") {
    const directLook = Boolean(options.directLook);
    typeMult = directLook ? 0.92 : 0.55;
    gainScale = directLook ? 0.95 : 0.50;
  }

  const maxCapSec = type === "flash" ? 2.5 : 3.4;
  const durSec = Math.max(0.75, Math.min(maxCapSec, baseSec * (0.35 + 0.65 * closeness) * typeMult));
  const ringPeak = Math.min(0.20, (0.05 + 0.12 * closeness) * gainScale);

  // 先平滑收掉前一段耳鳴，防止連環爆炸破音
  stopBlastTinnitus();

  const now = ctx.currentTime;
  getOutputNode(ctx);

  // 1) 聽感壓抑（低通濾波壓悶＋音量短暫下壓後平滑恢復）
  const muffleFreq = Math.round(360 + (1 - closeness) * 950);
  const duckGain = Math.max(0.46, 0.84 - closeness * 0.34);
  if (masterFilter && masterGain) {
    try {
      masterFilter.frequency.cancelScheduledValues(now);
      masterFilter.frequency.setValueAtTime(Math.max(300, masterFilter.frequency.value || 20000), now);
      masterFilter.frequency.exponentialRampToValueAtTime(muffleFreq, now + 0.05);
      masterFilter.frequency.setValueAtTime(muffleFreq, now + durSec * 0.25);
      masterFilter.frequency.exponentialRampToValueAtTime(20000, now + durSec);

      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(Math.max(0.2, masterGain.gain.value || 1.0), now);
      masterGain.gain.linearRampToValueAtTime(duckGain, now + 0.05);
      masterGain.gain.linearRampToValueAtTime(1.0, now + durSec);
    } catch (_) {}
  }

  // 2) 非閃光彈（手榴彈 / 榴彈 / 火箭彈）補一段近爆耳壓低頻悶震
  if (type !== "flash") {
    triggerLowThud(ctx, now, type === "rocket" ? 96 : 112, 26, 0.34, Math.min(0.48, 0.22 + closeness * 0.26));
  }

  // 3) 高頻耳鳴純音＋微弱泛音（直通 destination，不受低通壓抑濾掉）
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const ringGain = ctx.createGain();
  const harmonicGain = ctx.createGain();

  const baseFreq = type === "flash" ? 3950 : (type === "rocket" ? 3450 : 3720);
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(baseFreq, now);
  osc1.frequency.linearRampToValueAtTime(baseFreq - 180, now + durSec);

  osc2.type = "sine";
  osc2.frequency.setValueAtTime(baseFreq * 1.48, now);
  harmonicGain.gain.setValueAtTime(0.18, now);

  ringGain.gain.setValueAtTime(0.0001, now);
  ringGain.gain.linearRampToValueAtTime(ringPeak, now + 0.04);
  ringGain.gain.setValueAtTime(ringPeak * 0.85, now + durSec * 0.20);
  ringGain.gain.exponentialRampToValueAtTime(0.0005, now + durSec);

  osc1.connect(ringGain);
  osc2.connect(harmonicGain).connect(ringGain);
  ringGain.connect(ctx.destination);

  osc1.start(now);
  osc2.start(now);
  osc1.stop(now + durSec + 0.03);
  osc2.stop(now + durSec + 0.03);

  const handle = { osc1, osc2, gain: ringGain };
  activeTinnitusNodes = handle;
  osc1.onended = () => {
    if (activeTinnitusNodes === handle) activeTinnitusNodes = null;
  };

  return Math.round(durSec * 1000);
}

// ── 多層次寫實戰術槍聲（支援 10 大口徑曲線、自動判定內建消音或加裝消音器） ──
export function playGunshot(weaponId = "rifle", silencedOrOpts = false) {
  const ctx = getCtx();
  if (!ctx) return;

  const out = getOutputNode(ctx);
  const opts = (silencedOrOpts && typeof silencedOrOpts === "object") ? silencedOrOpts : null;
  const rawId = opts?.rawWeaponId || weaponId;
  // 優先使用 rawId 判斷細分口徑（例如 B01 戰步 / D01 射手），失敗再退回 modelId
  const id = (rawId && rawId !== weaponId) ? resolveAudioWeaponId(rawId) : resolveAudioWeaponId(weaponId);
  const now = ctx.currentTime;

  const volScale = typeof opts?.volume === "number" ? Math.max(0.15, Math.min(1.2, opts.volume)) : 1.0;

  const forcedSilenced = silencedOrOpts === true
    || silencedOrOpts === "suppressed"
    || Boolean(opts?.silenced)
    || isBuiltInSuppressedWeapon(rawId);
  const isSup = forcedSilenced && id !== "rocket" && id !== "gl";

  // 40mm 榴彈槍專屬「咚！」厚實膛口低沉發射悶響＋金屬撞針
  if (id === "gl") {
    triggerLowThud(ctx, now, 146, 34, 0.24, 0.62 * volScale);
    triggerMechNoise(ctx, now, 0.22, "lowpass", 660, 1.15, 0.46 * volScale, 0.002);
    triggerMechNoise(ctx, now + 0.018, 0.032, "bandpass", 2050, 1.8, 0.16 * volScale, 0.001);
    return;
  }

  // 反裝甲火箭筒：點火高壓噴焰＋長尾流呼嘯
  if (id === "rocket") {
    triggerLowThud(ctx, now, 122, 26, 0.44, 0.60 * volScale);
    triggerMechNoise(ctx, now, 0.58, "bandpass", 540, 0.85, 0.56 * volScale, 0.018);
    triggerMechNoise(ctx, now + 0.025, 0.46, "highpass", 1420, 0.72, 0.24 * volScale, 0.022);
    return;
  }

  // 各口徑分層參數（超短破空瞬態 + 中頻火藥主體 + 低頻膛壓 + 槍機循環 + 室外空氣尾韻）
  const presets = {
    pistol:  { dur: 0.15, punchF: 215, punchEnd: 56, bodyF: 1220, bodyDur: 0.048, crackF: 3250, crackDur: 0.026, tailDur: 0.20, tailCut: 1650, gain: 0.39, mechDelay: 0.024, mechF: 2850 },
    smg:     { dur: 0.12, punchF: 235, punchEnd: 64, bodyF: 1380, bodyDur: 0.038, crackF: 3500, crackDur: 0.022, tailDur: 0.16, tailCut: 1900, gain: 0.36, mechDelay: 0.018, mechF: 3150 },
    shotgun: { dur: 0.31, punchF: 118, punchEnd: 28, bodyF: 680,  bodyDur: 0.105, crackF: 2200, crackDur: 0.056, tailDur: 0.48, tailCut: 1150, gain: 0.58, mechDelay: 0.044, mechF: 2100 },
    rifle:   { dur: 0.18, punchF: 178, punchEnd: 46, bodyF: 980,  bodyDur: 0.062, crackF: 2950, crackDur: 0.034, tailDur: 0.30, tailCut: 1580, gain: 0.45, mechDelay: 0.028, mechF: 2650 },
    br:      { dur: 0.22, punchF: 152, punchEnd: 38, bodyF: 840,  bodyDur: 0.076, crackF: 2750, crackDur: 0.040, tailDur: 0.36, tailCut: 1460, gain: 0.50, mechDelay: 0.032, mechF: 2450 },
    lmg:     { dur: 0.23, punchF: 146, punchEnd: 36, bodyF: 810,  bodyDur: 0.080, crackF: 2550, crackDur: 0.042, tailDur: 0.37, tailCut: 1380, gain: 0.50, mechDelay: 0.034, mechF: 2350 },
    dmr:     { dur: 0.25, punchF: 142, punchEnd: 34, bodyF: 880,  bodyDur: 0.082, crackF: 3180, crackDur: 0.044, tailDur: 0.42, tailCut: 1520, gain: 0.52, mechDelay: 0.036, mechF: 2700 },
    sniper:  { dur: 0.36, punchF: 110, punchEnd: 24, bodyF: 720,  bodyDur: 0.115, crackF: 3350, crackDur: 0.058, tailDur: 0.64, tailCut: 1480, gain: 0.60, mechDelay: 0.048, mechF: 2550 },
  };
  const p = presets[id] || presets.rifle;
  const pitchJitter = 0.96 + Math.random() * 0.08;

  // ── 消音槍聲專屬分層（低沉消音管氣流「噗咻」＋清脆金屬槍機循環「喀」） ──
  if (isSup) {
    const supGain = p.gain * volScale * (id === "sniper" ? 0.66 : (id === "shotgun" ? 0.68 : 0.58));
    const supMaster = ctx.createGain();
    supMaster.gain.setValueAtTime(supGain, now);
    supMaster.connect(out);

    // 1) 消音管內部氣體膨脹悶響（Baffle Puff）
    const puffSrc = ctx.createBufferSource();
    puffSrc.buffer = getNoiseBuffer(ctx);
    const puffFlt = ctx.createBiquadFilter();
    puffFlt.type = "lowpass";
    puffFlt.frequency.setValueAtTime((id === "sniper" || id === "shotgun" ? 720 : 920) * pitchJitter, now);
    puffFlt.frequency.exponentialRampToValueAtTime(170, now + 0.072);
    const puffG = ctx.createGain();
    puffG.gain.setValueAtTime(0.88, now);
    puffG.gain.exponentialRampToValueAtTime(0.001, now + (id === "sniper" ? 0.115 : 0.074));
    puffSrc.connect(puffFlt).connect(puffG).connect(supMaster);
    puffSrc.start(now, Math.random() * 0.5);
    puffSrc.stop(now + 0.13);

    // 2) 短促高壓氣流洩出（Subsonic Thwip）
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = getNoiseBuffer(ctx);
    const hissFlt = ctx.createBiquadFilter();
    hissFlt.type = "bandpass";
    hissFlt.frequency.setValueAtTime(1950 * pitchJitter, now);
    hissFlt.Q.value = 1.8;
    const hissG = ctx.createGain();
    hissG.gain.setValueAtTime(0.46, now);
    hissG.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
    hissSrc.connect(hissFlt).connect(hissG).connect(supMaster);
    hissSrc.start(now, Math.random() * 0.5);
    hissSrc.stop(now + 0.055);

    // 3) 低頻膛壓微震＋明顯的槍機往復金屬「喀答」聲
    triggerLowThud(ctx, now, Math.min(200, p.punchF), 46, 0.062, supGain * 0.68);
    triggerMechNoise(ctx, now + p.mechDelay, 0.020, "bandpass", p.mechF * pitchJitter, 2.2, supGain * 0.58, 0.0015);
    triggerMechNoise(ctx, now + p.mechDelay + 0.017, 0.016, "highpass", 3600, 1.1, supGain * 0.34, 0.0015);
    return;
  }

  // ── 標準寫實多層次槍聲：軟飽和總線 ──
  const shaper = ctx.createWaveShaper();
  shaper.curve = getSoftClipCurve();
  const master = ctx.createGain();
  master.gain.setValueAtTime(p.gain * volScale, now);
  shaper.connect(master).connect(out);

  // 1) 超短火藥破空瞬態（標誌性清脆「啪」Crack）
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = getNoiseBuffer(ctx);
  const crackFlt = ctx.createBiquadFilter();
  crackFlt.type = "highpass";
  crackFlt.frequency.setValueAtTime(p.crackF * pitchJitter, now);
  crackFlt.Q.value = 0.85;
  const crackGain = ctx.createGain();
  crackGain.gain.setValueAtTime(1.22, now);
  crackGain.gain.exponentialRampToValueAtTime(0.001, now + p.crackDur);
  crackSrc.connect(crackFlt).connect(crackGain).connect(shaper);
  crackSrc.start(now, Math.random() * 0.5);
  crackSrc.stop(now + p.crackDur + 0.012);

  // 2) 中頻口徑火藥主體爆裂（Caliber Bark：讓步槍／戰步／狙擊各具厚實辨識度）
  const bodySrc = ctx.createBufferSource();
  bodySrc.buffer = getNoiseBuffer(ctx);
  const bodyFlt = ctx.createBiquadFilter();
  bodyFlt.type = "bandpass";
  bodyFlt.frequency.setValueAtTime(p.bodyF * pitchJitter, now);
  bodyFlt.frequency.exponentialRampToValueAtTime(Math.max(220, p.bodyF * 0.38), now + p.bodyDur);
  bodyFlt.Q.value = 1.15;
  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.95, now);
  bodyGain.gain.exponentialRampToValueAtTime(0.001, now + p.bodyDur);
  bodySrc.connect(bodyFlt).connect(bodyGain).connect(shaper);
  bodySrc.start(now, Math.random() * 0.5);
  bodySrc.stop(now + p.bodyDur + 0.015);

  // 3) 低頻膛壓衝擊波（Sub Punch）
  const punchOsc = ctx.createOscillator();
  const punchGain = ctx.createGain();
  punchOsc.type = "triangle";
  punchOsc.frequency.setValueAtTime(p.punchF * pitchJitter, now);
  punchOsc.frequency.exponentialRampToValueAtTime(Math.max(22, p.punchEnd), now + p.dur * 0.62);
  punchGain.gain.setValueAtTime(0.96, now);
  punchGain.gain.exponentialRampToValueAtTime(0.001, now + p.dur * 0.76);
  punchOsc.connect(punchGain).connect(shaper);
  punchOsc.start(now);
  punchOsc.stop(now + p.dur);

  // 4) 槍機復位＋彈殼拋出純噪音金屬微響（零振盪器，不產生鳥叫感）
  const mechTime = now + p.mechDelay;
  triggerMechNoise(ctx, mechTime, 0.022, "bandpass", p.mechF * pitchJitter, 2.2, 0.16 * volScale, 0.0015);
  triggerMechNoise(ctx, mechTime + 0.014, 0.014, "highpass", 4100, 1.1, 0.07 * volScale, 0.001);

  // 5) 戶外空氣尾韻回音（Open-Air Reflection Tail）
  const tailSrc = ctx.createBufferSource();
  tailSrc.buffer = getNoiseBuffer(ctx);
  const tailFlt = ctx.createBiquadFilter();
  tailFlt.type = "lowpass";
  tailFlt.frequency.setValueAtTime(p.tailCut, now + 0.014);
  tailFlt.frequency.exponentialRampToValueAtTime(165, now + p.tailDur);
  const tailGain = ctx.createGain();
  tailGain.gain.setValueAtTime(0.0001, now);
  tailGain.gain.linearRampToValueAtTime(0.56, now + 0.016);
  tailGain.gain.exponentialRampToValueAtTime(0.001, now + p.tailDur);
  tailSrc.connect(tailFlt).connect(tailGain).connect(shaper);
  tailSrc.start(now, Math.random() * 0.5);
  tailSrc.stop(now + p.tailDur + 0.02);
}

// ── V11.5 防毒面具穿戴／卸下、濾毒罐更換與毒霧警示音效 ──
export function playGasMaskCue(cue = "gasmask_on") {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  if (cue === "gasmask_on") {
    // 頭帶拉緊摩擦 → 矽膠面罩密合悶響 → 閥門短促濾氣吸氣
    triggerMechNoise(ctx, now, 0.14, "bandpass", 780, 1.3, 0.15, 0.02, out);
    triggerLowThud(ctx, now + 0.18, 145, 52, 0.075, 0.28, out);
    triggerMechNoise(ctx, now + 0.19, 0.09, "bandpass", 1120, 1.6, 0.18, 0.008, out);
    triggerMechNoise(ctx, now + 0.34, 0.24, "bandpass", 620, 1.8, 0.16, 0.05, out);
    return;
  }

  if (cue === "gasmask_off") {
    // 面罩邊緣脫開微響 → 頭帶回彈 → 順暢釋氣
    triggerLowThud(ctx, now, 130, 62, 0.048, 0.20, out);
    triggerMechNoise(ctx, now + 0.02, 0.065, "bandpass", 1420, 1.5, 0.17, 0.004, out);
    triggerMechNoise(ctx, now + 0.12, 0.16, "bandpass", 820, 1.3, 0.12, 0.02, out);
    return;
  }

  if (cue === "filter_swap") {
    // 1) 舊濾毒罐逆時針旋開（兩段螺紋棘齒聲）
    triggerMechNoise(ctx, now, 0.028, "bandpass", 2350, 2.0, 0.18, 0.002, out);
    triggerMechNoise(ctx, now + 0.075, 0.030, "bandpass", 2680, 2.0, 0.20, 0.002, out);
    triggerLowThud(ctx, now + 0.145, 160, 70, 0.040, 0.18, out);
    // 2) 新濾毒罐對位旋緊「喀答」鎖定＋進氣閥清氣嘶聲
    triggerMechNoise(ctx, now + 0.28, 0.042, "bandpass", 1980, 1.8, 0.20, 0.004, out);
    triggerLowThud(ctx, now + 0.36, 192, 60, 0.056, 0.30, out);
    triggerMechNoise(ctx, now + 0.362, 0.020, "bandpass", 2950, 2.1, 0.26, 0.001, out);
    triggerMechNoise(ctx, now + 0.43, 0.17, "bandpass", 1180, 1.6, 0.15, 0.025, out);
    return;
  }

  if (cue === "filter_warn") {
    // 低濾毒量短促雙響警示（低音量、不刺耳）
    [0, 0.11].forEach((dt) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(1180, now + dt);
      g.gain.setValueAtTime(0.0001, now + dt);
      g.gain.linearRampToValueAtTime(0.12, now + dt + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dt + 0.065);
      osc.connect(g).connect(out);
      osc.start(now + dt);
      osc.stop(now + dt + 0.075);
    });
    return;
  }

  if (cue === "toxic_cough") {
    // 濾毒耗盡吸入毒霧之低沉悶咳提示
    triggerLowThud(ctx, now, 138, 56, 0.095, 0.24, out);
    triggerMechNoise(ctx, now + 0.015, 0.12, "bandpass", 760, 2.2, 0.20, 0.012, out);
    triggerLowThud(ctx, now + 0.16, 126, 52, 0.085, 0.18, out);
    triggerMechNoise(ctx, now + 0.17, 0.10, "bandpass", 690, 2.1, 0.16, 0.010, out);
  }
}

// ── 純機械換彈／上膛／機槍開蓋彈鏈／榴彈轉輪／槍枝檢視擬真音效（零鳥叫聲） ──
export function playReloadStage(stage = "mag_in") {
  if (stage === "gasmask_on" || stage === "gasmask_off" || stage === "filter_swap") {
    playGasMaskCue(stage);
    return;
  }
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  if (stage === "mag_out") {
    triggerMechNoise(ctx, now, 0.014, "bandpass", 2600, 1.8, 0.24, 0.001);
    triggerLowThud(ctx, now, 165, 72, 0.028, 0.16);
    triggerMechNoise(ctx, now + 0.018, 0.085, "bandpass", 1350, 1.4, 0.15, 0.006);
    return;
  }

  if (stage === "mag_in") {
    triggerMechNoise(ctx, now, 0.055, "bandpass", 1250, 1.4, 0.14, 0.005);
    triggerLowThud(ctx, now + 0.048, 210, 62, 0.052, 0.34);
    triggerMechNoise(ctx, now + 0.050, 0.018, "bandpass", 2400, 1.6, 0.28, 0.001);
    triggerMechNoise(ctx, now + 0.064, 0.014, "highpass", 3600, 1.0, 0.20, 0.001);
    return;
  }

  if (stage === "bolt_rack" || stage === "slide_rack") {
    triggerMechNoise(ctx, now, 0.065, "bandpass", 1950, 1.5, 0.22, 0.004);
    triggerMechNoise(ctx, now + 0.045, 0.016, "bandpass", 3100, 1.9, 0.22, 0.001);
    triggerLowThud(ctx, now + 0.046, 175, 75, 0.026, 0.18);

    triggerMechNoise(ctx, now + 0.115, 0.042, "bandpass", 2250, 1.5, 0.24, 0.003);
    triggerLowThud(ctx, now + 0.132, 225, 58, 0.050, 0.36);
    triggerMechNoise(ctx, now + 0.134, 0.020, "bandpass", 2850, 1.6, 0.32, 0.001);
    triggerMechNoise(ctx, now + 0.142, 0.012, "highpass", 4200, 1.0, 0.18, 0.001);
    return;
  }

  // ── 彈鏈輕機槍四段式換彈音效 ──
  if (stage === "lmg_cover_open") {
    triggerMechNoise(ctx, now, 0.016, "bandpass", 2800, 1.8, 0.24, 0.001);
    triggerMechNoise(ctx, now + 0.022, 0.095, "bandpass", 980, 1.3, 0.19, 0.008);
    triggerLowThud(ctx, now + 0.105, 165, 52, 0.055, 0.30);
    triggerMechNoise(ctx, now + 0.106, 0.026, "bandpass", 1850, 1.5, 0.26, 0.002);
    return;
  }

  if (stage === "lmg_belt_feed") {
    triggerLowThud(ctx, now, 155, 48, 0.068, 0.36);
    triggerMechNoise(ctx, now + 0.005, 0.032, "bandpass", 1450, 1.4, 0.22, 0.002);
    [0.075, 0.135, 0.195, 0.255].forEach((offset, i) => {
      const f = 2700 + (i % 2) * 550;
      triggerMechNoise(ctx, now + offset, 0.016, "bandpass", f, 2.1, 0.22, 0.001);
      triggerLowThud(ctx, now + offset + 0.004, 150, 75, 0.018, 0.10);
    });
    return;
  }

  if (stage === "lmg_cover_close") {
    triggerMechNoise(ctx, now, 0.055, "lowpass", 1300, 1.2, 0.22, 0.004);
    triggerLowThud(ctx, now + 0.042, 185, 46, 0.075, 0.42);
    triggerMechNoise(ctx, now + 0.044, 0.024, "bandpass", 2250, 1.6, 0.32, 0.001);
    triggerMechNoise(ctx, now + 0.068, 0.016, "highpass", 3400, 1.1, 0.22, 0.001);
    return;
  }

  if (stage === "lmg_bolt_rack") {
    triggerMechNoise(ctx, now, 0.090, "bandpass", 1650, 1.4, 0.26, 0.005);
    triggerLowThud(ctx, now + 0.065, 160, 62, 0.038, 0.24);
    triggerMechNoise(ctx, now + 0.066, 0.020, "bandpass", 2650, 1.7, 0.25, 0.001);

    triggerMechNoise(ctx, now + 0.155, 0.055, "bandpass", 1950, 1.4, 0.28, 0.003);
    triggerLowThud(ctx, now + 0.172, 195, 48, 0.065, 0.40);
    triggerMechNoise(ctx, now + 0.174, 0.022, "bandpass", 2600, 1.6, 0.34, 0.001);
    return;
  }

  // ── 40mm 輪轉／折管榴彈槍換彈音效 ──
  if (stage === "gl_open") {
    triggerMechNoise(ctx, now, 0.018, "bandpass", 2400, 1.7, 0.24, 0.001);
    triggerMechNoise(ctx, now + 0.018, 0.085, "bandpass", 1100, 1.3, 0.18, 0.005);
    triggerLowThud(ctx, now + 0.088, 165, 60, 0.045, 0.24);
    return;
  }

  if (stage === "gl_shell_in") {
    triggerMechNoise(ctx, now, 0.045, "bandpass", 1050, 1.3, 0.16, 0.004);
    triggerLowThud(ctx, now + 0.036, 195, 68, 0.048, 0.30);
    triggerMechNoise(ctx, now + 0.042, 0.015, "bandpass", 2550, 1.8, 0.22, 0.001);
    return;
  }

  if (stage === "gl_close") {
    triggerMechNoise(ctx, now, 0.052, "bandpass", 1280, 1.3, 0.20, 0.004);
    triggerLowThud(ctx, now + 0.042, 190, 52, 0.064, 0.38);
    triggerMechNoise(ctx, now + 0.046, 0.020, "bandpass", 2650, 1.6, 0.28, 0.001);
    return;
  }

  if (stage === "pump_start") {
    triggerMechNoise(ctx, now, 0.065, "bandpass", 920, 1.3, 0.12, 0.006);
    return;
  }

  if (stage === "shell_in") {
    triggerMechNoise(ctx, now, 0.038, "bandpass", 1450, 1.4, 0.16, 0.003);
    triggerLowThud(ctx, now + 0.032, 180, 76, 0.032, 0.22);
    triggerMechNoise(ctx, now + 0.034, 0.014, "bandpass", 2850, 1.8, 0.24, 0.001);
    return;
  }

  if (stage === "shell_quad_in") {
    // 霰彈槍競技四發快裝（Quad-load）：兩組快速連續入倉「喀喀—喀喀」
    [0, 0.065, 0.165, 0.23].forEach((offset, idx) => {
      triggerMechNoise(ctx, now + offset, 0.030, "bandpass", 1550 + idx * 140, 1.5, 0.17, 0.002);
      triggerLowThud(ctx, now + offset + 0.022, 188, 72, 0.026, 0.22);
      triggerMechNoise(ctx, now + offset + 0.024, 0.012, "bandpass", 2950, 1.8, 0.24, 0.001);
    });
    return;
  }

  if (stage === "pump_rack") {
    triggerMechNoise(ctx, now, 0.068, "bandpass", 1750, 1.4, 0.26, 0.004);
    triggerLowThud(ctx, now + 0.048, 170, 66, 0.032, 0.22);
    triggerMechNoise(ctx, now + 0.050, 0.016, "bandpass", 2750, 1.7, 0.24, 0.001);

    triggerMechNoise(ctx, now + 0.135, 0.055, "bandpass", 2150, 1.5, 0.28, 0.003);
    triggerLowThud(ctx, now + 0.155, 205, 58, 0.048, 0.34);
    triggerMechNoise(ctx, now + 0.156, 0.020, "bandpass", 3100, 1.6, 0.30, 0.001);
    return;
  }

  if (stage === "inspect") {
    // 槍枝閒置檢視：輕微翻轉槍身與檢視機匣微響
    triggerMechNoise(ctx, now, 0.085, "bandpass", 920, 1.2, 0.10, 0.01);
    triggerMechNoise(ctx, now + 0.14, 0.024, "bandpass", 2150, 1.8, 0.11, 0.002);
    return;
  }

  if (stage === "equip") {
    triggerMechNoise(ctx, now, 0.075, "bandpass", 1050, 1.3, 0.13, 0.008);
    triggerMechNoise(ctx, now + 0.042, 0.014, "bandpass", 2200, 1.7, 0.12, 0.001);
    return;
  }

  if (stage === "scope_in" || stage === "scope_out") {
    const up = stage === "scope_in";
    triggerMechNoise(ctx, now, 0.032, "bandpass", up ? 1950 : 1450, 1.9, 0.10, 0.002);
    triggerLowThud(ctx, now + 0.008, up ? 145 : 120, 68, 0.018, 0.07);
  }
}

// ── 乾脆瞬態命中 ＋ 金屬銅鈴擊殺回饋（100% 純數學原創合成） ──

// 內部輔助：金屬銅鈴／彈殼泛音群（同時激發非整數倍金屬泛音＋微失諧閃爍光澤）
function triggerMetallicChime(ctx, startAt, baseFreq, partials, durScale, volScale, out) {
  partials.forEach((p) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.type || "sine";
    const f0 = baseFreq * p.ratio + (p.detuneHz || 0);
    const dur = p.dur * durScale;
    const peak = p.vol * volScale;
    osc.frequency.setValueAtTime(f0, startAt);
    if (p.drop) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(80, f0 * p.drop), startAt + dur);
    }
    g.gain.setValueAtTime(0.0001, startAt);
    g.gain.linearRampToValueAtTime(peak, startAt + 0.0014);
    g.gain.exponentialRampToValueAtTime(0.0005, startAt + dur);
    osc.connect(g).connect(out);
    osc.start(startAt);
    osc.stop(startAt + dur + 0.02);
  });
}

// 1) 乾脆瞬態一般命中（零音調嗶聲：極致短促「嗒／喀！」高頻拍擊＋肉體低中悶拍）
export function playHitmarker(strong = false) {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;
  const jitter = 0.96 + Math.random() * 0.08;

  // 第一層：超短高頻乾脆瞬態 Tick（3~12ms，利落穿透全自動槍聲）
  triggerMechNoise(
    ctx, now,
    strong ? 0.013 : 0.010,
    "bandpass",
    (strong ? 4450 : 4100) * jitter,
    1.55,
    strong ? 0.44 : 0.28,
    0.0005,
    out
  );

  // 第二層：乾脆中頻皮肉／布料拍擊 Thip（無旋律滑音，純實感打擊）
  triggerMechNoise(
    ctx, now,
    strong ? 0.024 : 0.017,
    "bandpass",
    (strong ? 1180 : 1380) * jitter,
    1.85,
    strong ? 0.40 : 0.24,
    0.0006,
    out
  );

  if (strong) {
    // 第三層：雙瞬態極微「tk!」咬合感＋短促胸腔悶震
    triggerMechNoise(ctx, now + 0.006, 0.009, "highpass", 3350 * jitter, 1.1, 0.26, 0.0005, out);
    triggerLowThud(ctx, now, 195, 68, 0.024, 0.24, out);
  }
}

// 2) 命中護甲回饋（乾脆命中 Tick ＋ 陶瓷／凱夫拉抗彈板空心悶敲）
export function playArmorHit() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;
  const jitter = 0.96 + Math.random() * 0.08;

  // 前置乾脆命中瞬態
  triggerMechNoise(ctx, now, 0.012, "bandpass", 4150 * jitter, 1.6, 0.36, 0.0005, out);
  // 抗彈板空心悶敲（藍甲撞擊辨識）
  triggerLowThud(ctx, now, 255, 105, 0.036, 0.28, out);
  triggerMechNoise(ctx, now, 0.032, "bandpass", 1420 * jitter, 4.0, 0.36, 0.0008, out);
  // 短收尾金屬／陶瓷硬板敲擊泛音（不拖泥帶水）
  triggerMetallicChime(ctx, now + 0.002, 1680 * jitter, [
    { ratio: 1.0,  dur: 0.048, vol: 0.16, drop: 0.88, type: "triangle" },
    { ratio: 1.54, dur: 0.034, vol: 0.09, drop: 0.90, type: "sine" },
  ], 1.0, 1.0, out);
}

// 3) 碎甲／破盾回饋（抗彈板爆裂重擊＋四段高頻陶瓷碎裂連響）
export function playArmorBreak() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  triggerLowThud(ctx, now, 225, 56, 0.078, 0.38, out);
  // 四段錯開的陶瓷／玻璃防彈板崩裂聲
  const shards = [
    { dt: 0.000, f: 3850, dur: 0.024, vol: 0.36 },
    { dt: 0.018, f: 5250, dur: 0.028, vol: 0.32 },
    { dt: 0.040, f: 6550, dur: 0.026, vol: 0.26 },
    { dt: 0.068, f: 4450, dur: 0.036, vol: 0.20 },
  ];
  shards.forEach((s) => {
    triggerMechNoise(ctx, now + s.dt, s.dur, "bandpass", s.f, 2.2, s.vol, 0.0006, out);
  });
  triggerMetallicChime(ctx, now + 0.006, 2520, [
    { ratio: 1.0,  dur: 0.105, vol: 0.16, drop: 0.56, type: "triangle" },
    { ratio: 1.62, dur: 0.080, vol: 0.11, drop: 0.62, type: "sine" },
  ], 1.0, 1.0, out);
}

// 4) 爆頭命中回饋（乾脆命中瞬態＋清脆骨頭／鋼盔碎裂「喀叮！」短促不拖尾）
export function playHeadshot() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;
  const jitter = 0.97 + Math.random() * 0.06;

  // 乾脆爆頭瞬態＋頭盔／顱骨脆響
  triggerMechNoise(ctx, now, 0.014, "bandpass", 4650 * jitter, 1.6, 0.44, 0.0005, out);
  triggerMechNoise(ctx, now, 0.028, "bandpass", 2350 * jitter, 1.8, 0.38, 0.0008, out);
  triggerLowThud(ctx, now, 210, 74, 0.034, 0.28, out);

  // 極短促清脆「Dink!」雙泛音（約 85ms 俐落收束）
  triggerMetallicChime(ctx, now + 0.002, 2860 * jitter, [
    { ratio: 1.0,  dur: 0.088, vol: 0.22, drop: 0.94, type: "sine" },
    { ratio: 1.53, dur: 0.066, vol: 0.14, drop: 0.95, type: "triangle" },
  ], 1.0, 1.0, out);
}

// 5) 金屬銅鈴擊殺確認音（「Cha-Ching!」沉重低頻收束＋同時激發之金屬銅鈴泛音閃爍）
export function playKillConfirm() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  // Phase 1 (0ms "Cha-")：沉重紮實的低頻終結重擊＋機械快門鎖扣瞬態
  triggerLowThud(ctx, now, 152, 42, 0.105, 0.42, out);
  triggerMechNoise(ctx, now, 0.015, "bandpass", 4150, 2.0, 0.36, 0.0005, out);
  triggerMechNoise(ctx, now, 0.022, "bandpass", 1620, 1.7, 0.28, 0.0008, out);

  // Phase 2 (+17ms "-Ching!")：非整數倍金屬銅鈴清脆泛音同時爆發＋微失諧閃爍尾韻
  const chimeAt = now + 0.017;
  // 金屬槌敲擊瞬間的高頻亮點，賦予實體敲擊感而非電子嗶音
  triggerMechNoise(ctx, chimeAt, 0.014, "highpass", 5200, 1.1, 0.22, 0.0005, out);
  triggerMetallicChime(ctx, chimeAt, 2160, [
    { ratio: 1.0,   detuneHz: 0,  dur: 0.31, vol: 0.22, type: "sine" },
    { ratio: 1.0,   detuneHz: 14, dur: 0.28, vol: 0.16, type: "sine" }, // 14Hz 微失諧產生清脆金屬閃爍光澤
    { ratio: 1.495, detuneHz: 0,  dur: 0.22, vol: 0.14, type: "sine" },
    { ratio: 2.37,  detuneHz: 0,  dur: 0.14, vol: 0.085, type: "sine" },
    { ratio: 3.41,  detuneHz: 0,  dur: 0.085, vol: 0.045, type: "sine" },
  ], 1.0, 1.0, out);
}

// 6) 爆頭擊殺終結音（清脆鋼盔「PING!」瞬間銜接明亮版「Cha-Ching!」終結音）
export function playKillHeadshot() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  // 0ms：清脆穿透＋鋼盔金屬「PING!」
  triggerLowThud(ctx, now, 168, 44, 0.11, 0.44, out);
  triggerMechNoise(ctx, now, 0.015, "bandpass", 4750, 1.8, 0.42, 0.0005, out);
  triggerMetallicChime(ctx, now + 0.002, 2840, [
    { ratio: 1.0,  detuneHz: 0,  dur: 0.15, vol: 0.22, type: "sine" },
    { ratio: 1.0,  detuneHz: 18, dur: 0.13, vol: 0.14, type: "sine" },
    { ratio: 1.58, detuneHz: 0,  dur: 0.11, vol: 0.12, type: "triangle" },
  ], 1.0, 1.0, out);

  // +32ms：昇華版雙層金屬銅鈴閃爍終結
  const chimeAt = now + 0.032;
  triggerMechNoise(ctx, chimeAt, 0.014, "highpass", 5500, 1.1, 0.22, 0.0005, out);
  triggerMetallicChime(ctx, chimeAt, 2340, [
    { ratio: 1.0,   detuneHz: 0,  dur: 0.34, vol: 0.23, type: "sine" },
    { ratio: 1.0,   detuneHz: 16, dur: 0.31, vol: 0.17, type: "sine" },
    { ratio: 1.50,  detuneHz: 0,  dur: 0.24, vol: 0.15, type: "sine" },
    { ratio: 2.36,  detuneHz: 0,  dur: 0.16, vol: 0.095, type: "sine" },
    { ratio: 3.38,  detuneHz: 0,  dur: 0.095, vol: 0.05, type: "sine" },
  ], 1.0, 1.0, out);
}

export function playRicochet() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  triggerMechNoise(ctx, now, 0.022, "bandpass", 3100, 2.2, 0.22, 0.001, out);

  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sawtooth";
  const startF = 1650 + Math.random() * 500;
  osc.frequency.setValueAtTime(startF, now);
  osc.frequency.exponentialRampToValueAtTime(480, now + 0.18);

  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(1400, now);
  bp.Q.value = 4.5;

  g.gain.setValueAtTime(0.24, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
  osc.connect(bp).connect(g).connect(out);
  osc.start(now);
  osc.stop(now + 0.21);
}

export function playCannon() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const og = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(88, now);
  osc.frequency.exponentialRampToValueAtTime(22, now + 0.55);
  og.gain.setValueAtTime(0.62, now);
  og.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
  osc.connect(og).connect(out);
  osc.start(now);
  osc.stop(now + 0.65);

  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(820, now);
  lp.frequency.exponentialRampToValueAtTime(110, now + 0.72);
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.55, now);
  ng.gain.exponentialRampToValueAtTime(0.001, now + 0.75);
  src.connect(lp).connect(ng).connect(out);
  src.start(now);
  src.stop(now + 0.78);
}

// ── 通用戰術回饋音效 ──
export function playTone(type = "hit") {
  if (type === "headshot")      { playHeadshot(); return; }
  if (type === "headshot_kill") { playKillHeadshot(); return; }
  if (type === "hit_enemy")     { playHitmarker(true); return; }
  if (type === "armor_hit")     { playArmorHit(); return; }
  if (type === "armor_break")   { playArmorBreak(); return; }
  if (type === "kill")          { playKillConfirm(); return; }
  if (type === "ricochet")      { playRicochet(); return; }
  if (type === "cannon")        { playCannon(); return; }
  if (type === "reload")        { playReloadStage("equip"); return; }
  if (type === "gasmask_on" || type === "gasmask_off" || type === "filter_swap" || type === "filter_warn" || type === "toxic_cough") {
    playGasMaskCue(type);
    return;
  }

  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  if (type === "empty") {
    triggerMechNoise(ctx, now, 0.014, "bandpass", 3200, 2.2, 0.26, 0.001);
    triggerLowThud(ctx, now, 180, 75, 0.018, 0.14);
    return;
  }

  const beep = (freq, dur, vol = 0.2, oscType = "sine", delay = 0, endFreq = null) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = oscType;
    osc.frequency.setValueAtTime(freq, now + delay);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + delay + dur);
    g.gain.setValueAtTime(vol, now + delay);
    g.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
    osc.connect(g).connect(out);
    osc.start(now + delay);
    osc.stop(now + delay + dur + 0.01);
  };

  if (type === "hit") {
    // 兼顧戰場清脆命中標記與 UI 點擊手感
    playHitmarker(false);
  } else if (type === "hurt") {
    triggerLowThud(ctx, now, 155, 48, 0.14, 0.34, out);
    beep(140, 0.16, 0.28, "sawtooth", 0, 55);
  } else if (type === "shield") {
    playRicochet();
  } else if (type === "flash") {
    // 僅播短促爆閃音，耳鳴統一交給 applyFlashEffectToSelf 依距離與視角觸發
    triggerLowThud(ctx, now, 160, 48, 0.14, 0.34);
    triggerMechNoise(ctx, now, 0.18, "highpass", 1900, 0.9, 0.28, 0.002);
  } else if (type === "smoke") {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(1800, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(hp).connect(g).connect(out);
    src.start(now);
    src.stop(now + 0.44);
  } else if (type === "explosion") {
    playCannon();
  } else if (type === "splash") {
    triggerLowThud(ctx, now, 130, 42, 0.16, 0.30, out);
    triggerMechNoise(ctx, now, 0.26, "bandpass", 920, 0.85, 0.34, 0.004, out);
    triggerMechNoise(ctx, now + 0.06, 0.32, "highpass", 1800, 0.7, 0.18, 0.015, out);
  } else if (type === "tree_fall") {
    // 樹幹斷裂脆響＋枝葉落地悶震
    triggerMechNoise(ctx, now, 0.085, "bandpass", 1650, 2.4, 0.36, 0.002, out);
    triggerMechNoise(ctx, now + 0.09, 0.14, "bandpass", 880, 1.4, 0.28, 0.006, out);
    triggerLowThud(ctx, now + 0.36, 108, 34, 0.28, 0.42, out);
    triggerMechNoise(ctx, now + 0.34, 0.36, "lowpass", 720, 0.8, 0.22, 0.012, out);
  } else if (type === "npc" || type === "loot") {
    beep(660, 0.07, 0.18, "sine", 0);
    beep(990, 0.11, 0.20, "sine", 0.065);
  } else {
    beep(680, 0.06, 0.16, "sine", 0);
  }
}

// ==========================================================
// V12 階段二：水下低通悶音濾波 ＋ 全載具／直升機程序化引擎音效系統
// ==========================================================
let underwaterMuffled = false;

export function setUnderwaterAudioMuffle(enabled) {
  const next = Boolean(enabled);
  if (next === underwaterMuffled) return;
  underwaterMuffled = next;
  if (!audioCtx || !masterFilter || activeTinnitusNodes) return;
  try {
    const t = audioCtx.currentTime;
    masterFilter.frequency.cancelScheduledValues(t);
    masterFilter.frequency.setTargetAtTime(next ? 460 : 20000, t, 0.08);
    masterFilter.Q.setTargetAtTime(next ? 1.4 : 0.7, t, 0.08);
  } catch (_) {}
}

let vehAudio = null;

function disposeVehicleEngineNodes() {
  if (!vehAudio) return;
  const va = vehAudio;
  vehAudio = null;
  try {
    const t = audioCtx ? audioCtx.currentTime : 0;
    if (va.master && audioCtx) {
      va.master.gain.cancelScheduledValues(t);
      va.master.gain.setTargetAtTime(0.0001, t, 0.04);
    }
    const stopAt = audioCtx ? t + 0.14 : 0;
    [va.osc1, va.osc2, va.lfo, va.servoOsc, va.noiseSrc].forEach((n) => {
      if (!n) return;
      try { n.stop(stopAt); } catch (_) { try { n.stop(); } catch (__) {} }
    });
    setTimeout(() => {
      try { va.master?.disconnect(); } catch (_) {}
    }, 180);
  } catch (_) {}
}

export function stopVehicleEngineAudio() {
  disposeVehicleEngineNodes();
}

function createVehicleEngineNodes(ctx, kind) {
  const out = getOutputNode(ctx);
  const t = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, t);
  master.connect(out);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(kind === "motorcycle" ? 780 : (kind === "heli" ? 560 : 340), t);
  filter.Q.value = kind === "heli" ? 1.2 : 1.8;
  filter.connect(master);

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const g1 = ctx.createGain();
  const g2 = ctx.createGain();

  if (kind === "motorcycle") {
    osc1.type = "sawtooth"; osc2.type = "square";
    g1.gain.setValueAtTime(0.32, t); g2.gain.setValueAtTime(0.14, t);
  } else if (kind === "car" || kind === "taxi") {
    osc1.type = "triangle"; osc2.type = "sawtooth";
    g1.gain.setValueAtTime(0.38, t); g2.gain.setValueAtTime(0.12, t);
  } else if (kind === "pickup" || kind === "humvee") {
    osc1.type = "sawtooth"; osc2.type = "triangle";
    g1.gain.setValueAtTime(0.34, t); g2.gain.setValueAtTime(0.24, t);
  } else if (kind === "heli") {
    osc1.type = "sawtooth"; osc2.type = "sine";
    g1.gain.setValueAtTime(0.18, t); g2.gain.setValueAtTime(0.22, t);
  } else {
    // tank / ifv / apc / ugv 重型柴油機
    osc1.type = "sawtooth"; osc2.type = "square";
    g1.gain.setValueAtTime(0.42, t); g2.gain.setValueAtTime(0.22, t);
  }

  osc1.connect(g1).connect(filter);
  osc2.connect(g2).connect(filter);
  osc1.start(t);
  osc2.start(t);

  // 螺旋槳葉片拍擊 LFO ＋ 氣流雜訊 或 重型履帶機械聲
  let lfo = null;
  let lfoGain = null;
  let noiseSrc = null;
  let noiseGain = null;
  let noiseFilter = null;
  let servoOsc = null;
  let servoGain = null;

  const isTracked = kind === "tank" || kind === "ifv" || kind === "apc" || kind === "ugv";
  if (kind === "heli" || isTracked) {
    noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = getNoiseBuffer(ctx);
    noiseSrc.loop = true;
    noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = "bandpass";
    noiseFilter.frequency.setValueAtTime(kind === "heli" ? 240 : 480, t);
    noiseFilter.Q.value = kind === "heli" ? 1.1 : 2.0;
    noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.001, t);
    noiseSrc.connect(noiseFilter).connect(noiseGain).connect(master);
    noiseSrc.start(t);
  }

  if (kind === "heli") {
    lfo = ctx.createOscillator();
    lfo.type = "sine";
    lfo.frequency.setValueAtTime(6.5, t);
    lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.14, t);
    lfo.connect(lfoGain).connect(noiseGain.gain);
    lfo.start(t);
  }

  if (isTracked) {
    servoOsc = ctx.createOscillator();
    servoOsc.type = "triangle";
    servoOsc.frequency.setValueAtTime(215, t);
    servoGain = ctx.createGain();
    servoGain.gain.setValueAtTime(0.0001, t);
    servoOsc.connect(servoGain).connect(master);
    servoOsc.start(t);
  }

  return {
    kind, ctx, master, filter, osc1, osc2, g1, g2,
    lfo, lfoGain, noiseSrc, noiseFilter, noiseGain,
    servoOsc, servoGain,
  };
}

export function updateVehicleEngineAudio(st) {
  if (muted || !st || !st.inGame || st.platform !== "pc" || !st.pcVehicleKind) {
    if (vehAudio) disposeVehicleEngineNodes();
    return;
  }
  const kind = String(st.pcVehicleKind);
  const ctx = getCtx();
  if (!ctx || ctx.state !== "running") return;

  if (!vehAudio || vehAudio.kind !== kind || vehAudio.ctx !== ctx) {
    disposeVehicleEngineNodes();
    vehAudio = createVehicleEngineNodes(ctx, kind);
  }

  const t = ctx.currentTime;
  const speedKmh = Math.max(0, Number(st.speedKmh || 0));
  const speedRatio = Math.max(0, Math.min(1, speedKmh / (kind === "heli" ? 130 : (kind === "motorcycle" ? 115 : 85))));

  if (kind === "heli") {
    const rpm = Math.max(0, Math.min(1, Number(st.pcHeliRotorRpm ?? 0)));
    if (rpm < 0.03) {
      vehAudio.master.gain.setTargetAtTime(0.0001, t, 0.08);
      return;
    }
    const turbineFreq = 120 + rpm * 290 + speedRatio * 55;
    vehAudio.osc1.frequency.setTargetAtTime(turbineFreq, t, 0.08);
    vehAudio.osc2.frequency.setTargetAtTime(turbineFreq * 2.02, t, 0.08);
    vehAudio.filter.frequency.setTargetAtTime(260 + rpm * 640, t, 0.08);
    if (vehAudio.lfo) vehAudio.lfo.frequency.setTargetAtTime(3.2 + rpm * 12.8 + speedRatio * 2.2, t, 0.08);
    if (vehAudio.noiseGain) vehAudio.noiseGain.gain.setTargetAtTime(0.04 + rpm * 0.16, t, 0.08);
    vehAudio.master.gain.setTargetAtTime(0.035 + rpm * 0.115, t, 0.08);
    return;
  }

  // 地面載具 RPM 與換檔聲線模擬
  const gearProgress = (speedRatio * 4.0) % 1.0;
  const rpmNorm = Math.min(1, 0.18 + speedRatio * 0.45 + gearProgress * 0.37);

  let baseHz = 44;
  let maxHz = 125;
  let vol = 0.075;
  if (kind === "motorcycle") {
    baseHz = 74; maxHz = 235; vol = 0.085;
  } else if (kind === "car" || kind === "taxi") {
    baseHz = 52; maxHz = 152; vol = 0.068;
  } else if (kind === "pickup" || kind === "humvee") {
    baseHz = 46; maxHz = 138; vol = 0.082;
  } else {
    // tank / ifv / apc / ugv
    baseHz = 32; maxHz = 86; vol = 0.105;
  }

  const f1 = baseHz + (maxHz - baseHz) * rpmNorm;
  vehAudio.osc1.frequency.setTargetAtTime(f1, t, 0.07);
  vehAudio.osc2.frequency.setTargetAtTime(f1 * (kind === "motorcycle" ? 1.5 : 2.0), t, 0.07);
  vehAudio.filter.frequency.setTargetAtTime(190 + rpmNorm * (kind === "motorcycle" ? 880 : 380), t, 0.07);
  vehAudio.master.gain.setTargetAtTime(vol * (0.58 + speedRatio * 0.55), t, 0.08);

  if (vehAudio.noiseGain && vehAudio.noiseFilter) {
    // 重型載具履帶與路面摩擦聲
    vehAudio.noiseGain.gain.setTargetAtTime(speedRatio > 0.04 ? (0.03 + speedRatio * 0.11) : 0.001, t, 0.09);
    vehAudio.noiseFilter.frequency.setTargetAtTime(280 + speedRatio * 420, t, 0.09);
  }
  if (vehAudio.servoGain && vehAudio.servoOsc) {
    // 砲塔旋轉電動伺服馬達聲
    const slew = Math.min(1, Math.abs(Number(st.pcTurretYawVel || 0)) / 42 + Math.abs(Number(st.pcTurretPitchVel || 0)) / 24);
    vehAudio.servoGain.gain.setTargetAtTime(slew > 0.08 ? slew * 0.045 : 0.0001, t, 0.05);
    vehAudio.servoOsc.frequency.setTargetAtTime(195 + slew * 95, t, 0.05);
  }
}

