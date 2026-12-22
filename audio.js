// ==========================================================
// GLOBAL AR HUNT V11 - 純 Web Audio API 真實槍聲、機械換彈與近爆耳鳴模組 (audio.js)
// 1. 移除高頻掃頻振盪器，全面改以濾波噪音脈衝＋低頻物理撞擊合成純粹機械換彈／拉槍機聲（零鳥叫聲）
// 2. 自動判定內建消音槍（S12/A12/D07）與加裝消音器（muz_sup）之寫實消音槍聲
// 3. 支援退匣／插匣／拉柄／霰彈逐發與四發快裝／槍枝檢視／彈鏈機槍／40mm 榴彈換彈音效
// 4. 修復閃光彈耳鳴過長與背對誤播：playTone("flash") 僅播爆閃音，耳鳴最高壓在 2.5 秒內並平滑收尾
// ==========================================================

export const SOUND_STYLES = [
  { id: "tactical", label: "寫實戰術" },
];

const MUTE_KEY = "ar_sound_muted_v1";

let audioCtx = null;
let masterFilter = null;
let masterGain = null;
let noiseBuf = null;
let shaperCurve = null;
let muted = localStorage.getItem(MUTE_KEY) === "1";

// 追蹤目前播放中的耳鳴節點，避免連環爆炸疊加破音或靜音後殘留
let activeTinnitusNodes = null;

const GL_WEAPON_IDS = new Set(["P13", "P14", "R01", "R03", "R06", "R07", "R10"]);
const BUILTIN_SUPPRESSED_IDS = new Set(["S12", "A12", "D07"]);

function getCtx() {
  if (muted) return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

// 共用主輸出匯流排：平時全頻直通，近爆耳鳴時可平滑壓低低通濾波與音量（聽感壓抑）
function getOutputNode(ctx) {
  if (!masterFilter || !masterGain || masterFilter.context !== ctx) {
    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = "lowpass";
    masterFilter.frequency.setValueAtTime(20000, ctx.currentTime);
    masterFilter.Q.value = 0.7;

    masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(1.0, ctx.currentTime);

    masterFilter.connect(masterGain).connect(ctx.destination);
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

// 軟飽和失真曲線：賦予槍聲火藥爆裂的真實厚度且不破音
function getSoftClipCurve() {
  if (shaperCurve) return shaperCurve;
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * 2.6);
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
  if (muted) stopBlastTinnitus();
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
  if (["pistol", "smg", "shotgun", "rifle", "lmg", "sniper", "rocket", "gl"].includes(low)) return low;
  if (low === "ar" || low === "br" || low === "assault") return "rifle";
  if (low === "dmr" || low === "sr") return "sniper";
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
  if (ch === "A" || ch === "B") return "rifle";
  if (ch === "L" || ch === "M") return "lmg";
  if (ch === "D" || ch === "N") return "sniper";
  if (ch === "R") return "rocket";
  return "rifle";
}

// ── 純噪音濾波脈衝（無音高、無鳥叫感：用於滑軌摩擦、卡榫清脆撞擊、彈鏈金屬聲） ──
function triggerMechNoise(ctx, startAt, dur, filterType, freq, q, gainPeak, attackSec = 0.003) {
  const out = getOutputNode(ctx);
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
  src.start(startAt, Math.random() * 0.7);
  src.stop(startAt + dur + 0.02);
}

// ── 低頻物理撞擊悶響（僅限 240Hz 以下，呈現金屬／槍身厚實撞擊感） ──
function triggerLowThud(ctx, startAt, freqStart, freqEnd, dur, gainPeak) {
  const out = getOutputNode(ctx);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(Math.min(260, freqStart), startAt);
  osc.frequency.exponentialRampToValueAtTime(Math.max(28, freqEnd), startAt + dur);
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
  const out = getOutputNode(ctx);

  // 1) 聽感壓抑（低通濾波壓悶＋音量短暫下壓後平滑恢復）
  const muffleFreq = Math.round(360 + (1 - closeness) * 950);
  const duckGain = Math.max(0.46, 0.84 - closeness * 0.34);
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

  void out;
  return Math.round(durSec * 1000);
}

// ── 寫實槍聲（支援自動判定內建消音或加裝消音器） ──
export function playGunshot(weaponId = "rifle", silencedOrOpts = false) {
  const ctx = getCtx();
  if (!ctx) return;

  const out = getOutputNode(ctx);
  const opts = (silencedOrOpts && typeof silencedOrOpts === "object") ? silencedOrOpts : null;
  const rawId = opts?.rawWeaponId || weaponId;
  const id = resolveAudioWeaponId(weaponId);
  const now = ctx.currentTime;

  const forcedSilenced = silencedOrOpts === true
    || silencedOrOpts === "suppressed"
    || Boolean(opts?.silenced)
    || isBuiltInSuppressedWeapon(rawId);
  const isSup = forcedSilenced && id !== "rocket" && id !== "gl";

  // 40mm 榴彈槍專屬「咚！」低沉發射悶響
  if (id === "gl") {
    triggerLowThud(ctx, now, 138, 36, 0.22, 0.60);
    triggerMechNoise(ctx, now, 0.20, "lowpass", 620, 1.1, 0.44);
    triggerMechNoise(ctx, now + 0.02, 0.032, "bandpass", 1900, 1.6, 0.14);
    return;
  }

  // 反裝甲火箭筒：點火噴焰＋尾流呼嘯
  if (id === "rocket") {
    triggerLowThud(ctx, now, 118, 28, 0.42, 0.58);
    triggerMechNoise(ctx, now, 0.56, "bandpass", 520, 0.85, 0.54, 0.02);
    triggerMechNoise(ctx, now + 0.03, 0.44, "highpass", 1350, 0.7, 0.22, 0.025);
    return;
  }

  const presets = {
    pistol:  { dur: 0.16, punchF: 210, punchEnd: 56, crackF: 2900, tailDur: 0.22, tailCut: 1600, gain: 0.38, mechDelay: 0.026 },
    smg:     { dur: 0.13, punchF: 230, punchEnd: 64, crackF: 3150, tailDur: 0.18, tailCut: 1850, gain: 0.34, mechDelay: 0.020 },
    shotgun: { dur: 0.30, punchF: 122, punchEnd: 30, crackF: 1950, tailDur: 0.46, tailCut: 1150, gain: 0.56, mechDelay: 0.042 },
    rifle:   { dur: 0.19, punchF: 175, punchEnd: 46, crackF: 2700, tailDur: 0.32, tailCut: 1550, gain: 0.44, mechDelay: 0.030 },
    lmg:     { dur: 0.22, punchF: 148, punchEnd: 38, crackF: 2350, tailDur: 0.36, tailCut: 1350, gain: 0.48, mechDelay: 0.034 },
    sniper:  { dur: 0.36, punchF: 112, punchEnd: 26, crackF: 3100, tailDur: 0.62, tailCut: 1450, gain: 0.58, mechDelay: 0.046 },
  };
  const p = presets[id] || presets.rifle;
  const pitchJitter = 0.96 + Math.random() * 0.08;

  // 消音槍聲專屬分層：低沉氣體壓縮悶響＋清脆槍機復位機械聲（無尖銳爆音）
  if (isSup) {
    const supGain = p.gain * (id === "sniper" ? 0.66 : (id === "shotgun" ? 0.68 : 0.56));
    const supMaster = ctx.createGain();
    supMaster.gain.setValueAtTime(supGain, now);
    supMaster.connect(out);

    // 1) 消音管內部氣體膨脹悶響（Puff）
    const puffSrc = ctx.createBufferSource();
    puffSrc.buffer = getNoiseBuffer(ctx);
    const puffFlt = ctx.createBiquadFilter();
    puffFlt.type = "lowpass";
    puffFlt.frequency.setValueAtTime((id === "sniper" || id === "shotgun" ? 720 : 880) * pitchJitter, now);
    puffFlt.frequency.exponentialRampToValueAtTime(180, now + 0.075);
    const puffG = ctx.createGain();
    puffG.gain.setValueAtTime(0.85, now);
    puffG.gain.exponentialRampToValueAtTime(0.001, now + (id === "sniper" ? 0.11 : 0.075));
    puffSrc.connect(puffFlt).connect(puffG).connect(supMaster);
    puffSrc.start(now, Math.random() * 0.5);
    puffSrc.stop(now + 0.13);

    // 2) 短促高壓氣流洩出（Tss）
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = getNoiseBuffer(ctx);
    const hissFlt = ctx.createBiquadFilter();
    hissFlt.type = "bandpass";
    hissFlt.frequency.setValueAtTime(1850 * pitchJitter, now);
    hissFlt.Q.value = 1.6;
    const hissG = ctx.createGain();
    hissG.gain.setValueAtTime(0.45, now);
    hissG.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
    hissSrc.connect(hissFlt).connect(hissG).connect(supMaster);
    hissSrc.start(now, Math.random() * 0.5);
    hissSrc.stop(now + 0.06);

    // 3) 低頻膛壓微震＋明顯的槍機循環金屬「喀」聲
    triggerLowThud(ctx, now, Math.min(200, p.punchF), 48, 0.065, supGain * 0.65);
    triggerMechNoise(ctx, now + p.mechDelay, 0.022, "bandpass", 2650 * pitchJitter, 1.9, supGain * 0.55, 0.002);
    triggerMechNoise(ctx, now + p.mechDelay + 0.018, 0.018, "highpass", 3400, 1.0, supGain * 0.30, 0.002);
    return;
  }

  // 標準寫實槍聲：軟飽和總線（避免爆音又能榨出火藥扎實度）
  const shaper = ctx.createWaveShaper();
  shaper.curve = getSoftClipCurve();
  const master = ctx.createGain();
  master.gain.setValueAtTime(p.gain, now);
  shaper.connect(master).connect(out);

  // 1) 超短火藥破空爆裂（Transient Crack）
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = getNoiseBuffer(ctx);
  const crackFlt = ctx.createBiquadFilter();
  crackFlt.type = "highpass";
  crackFlt.frequency.setValueAtTime(p.crackF * pitchJitter, now);
  crackFlt.Q.value = 0.8;
  const crackGain = ctx.createGain();
  const crackDur = id === "shotgun" || id === "sniper" ? 0.075 : 0.048;
  crackGain.gain.setValueAtTime(1.15, now);
  crackGain.gain.exponentialRampToValueAtTime(0.001, now + crackDur);
  crackSrc.connect(crackFlt).connect(crackGain).connect(shaper);
  crackSrc.start(now, Math.random() * 0.5);
  crackSrc.stop(now + crackDur + 0.01);

  // 2) 低頻膛壓衝擊波（Sub Punch）
  const punchOsc = ctx.createOscillator();
  const punchGain = ctx.createGain();
  punchOsc.type = "triangle";
  punchOsc.frequency.setValueAtTime(p.punchF * pitchJitter, now);
  punchOsc.frequency.exponentialRampToValueAtTime(Math.max(22, p.punchEnd), now + p.dur * 0.65);
  punchGain.gain.setValueAtTime(0.92, now);
  punchGain.gain.exponentialRampToValueAtTime(0.001, now + p.dur * 0.78);
  punchOsc.connect(punchGain).connect(shaper);
  punchOsc.start(now);
  punchOsc.stop(now + p.dur);

  // 3) 槍機復位純噪音金屬微響（無振盪器，不產生鳥叫感）
  const mechTime = now + p.mechDelay;
  triggerMechNoise(ctx, mechTime, 0.026, "bandpass", 2500 * pitchJitter, 2.0, 0.12, 0.002);

  // 4) 戶外空氣尾韻回音
  const tailSrc = ctx.createBufferSource();
  tailSrc.buffer = getNoiseBuffer(ctx);
  const tailFlt = ctx.createBiquadFilter();
  tailFlt.type = "lowpass";
  tailFlt.frequency.setValueAtTime(p.tailCut, now + 0.015);
  tailFlt.frequency.exponentialRampToValueAtTime(180, now + p.tailDur);
  const tailGain = ctx.createGain();
  tailGain.gain.setValueAtTime(0.0001, now);
  tailGain.gain.linearRampToValueAtTime(0.55, now + 0.018);
  tailGain.gain.exponentialRampToValueAtTime(0.001, now + p.tailDur);
  tailSrc.connect(tailFlt).connect(tailGain).connect(shaper);
  tailSrc.start(now, Math.random() * 0.5);
  tailSrc.stop(now + p.tailDur + 0.02);
}

// ── 純機械換彈／上膛／機槍開蓋彈鏈／榴彈轉輪／槍枝檢視擬真音效（零鳥叫聲） ──
export function playReloadStage(stage = "mag_in") {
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

// ── 專屬獨立音效函式 ──
export function playHeadshot() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

  [1880, 2760].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = idx === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(freq, now + idx * 0.022);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.14 + idx * 0.022);
    g.gain.setValueAtTime(0.26, now + idx * 0.022);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16 + idx * 0.022);
    osc.connect(g).connect(out);
    osc.start(now + idx * 0.022);
    osc.stop(now + 0.18 + idx * 0.022);
  });
}

export function playRicochet() {
  const ctx = getCtx();
  if (!ctx) return;
  const out = getOutputNode(ctx);
  const now = ctx.currentTime;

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
  if (type === "headshot") { playHeadshot(); return; }
  if (type === "ricochet") { playRicochet(); return; }
  if (type === "cannon")   { playCannon(); return; }
  if (type === "reload")   { playReloadStage("equip"); return; }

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
    beep(920, 0.055, 0.22, "triangle", 0, 520);
  } else if (type === "kill") {
    beep(740, 0.08, 0.24, "triangle", 0);
    beep(1180, 0.14, 0.26, "triangle", 0.075);
  } else if (type === "hurt") {
    beep(140, 0.16, 0.34, "sawtooth", 0, 55);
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
  } else if (type === "npc" || type === "loot") {
    beep(660, 0.07, 0.18, "sine", 0);
    beep(990, 0.11, 0.20, "sine", 0.065);
  } else {
    beep(680, 0.06, 0.16, "sine", 0);
  }
}
