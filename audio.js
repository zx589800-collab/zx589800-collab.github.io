// ==========================================================
// audio.js v8.7.0
// Web Audio 合成槍聲引擎與音效風格管理
// ==========================================================

export const SOUND_STYLE_KEY = "ar_sound_style";

export const SOUND_STYLES = [
  { id: "tactical", label: "寫實" },
  { id: "suppressed", label: "消音" },
  { id: "heavy", label: "重砲" },
];

let audioCtx = null;
let masterOut = null;
let noiseBuffer = null;
let getStyleFn = () => "tactical";

export function getInitialSoundStyle() {
  const saved = localStorage.getItem(SOUND_STYLE_KEY);
  return SOUND_STYLES.some((s) => s.id === saved) ? saved : "tactical";
}

export function saveSoundStyle(styleId) {
  if (!SOUND_STYLES.some((s) => s.id === styleId)) return false;
  localStorage.setItem(SOUND_STYLE_KEY, styleId);
  return true;
}

export function initAudio(getStyle) {
  if (typeof getStyle === "function") getStyleFn = getStyle;
}

export function ensureAudio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 18;
    comp.ratio.value = 6;
    comp.attack.value = 0.002;
    comp.release.value = 0.12;
    comp.connect(audioCtx.destination);
    masterOut = comp;

    const len = Math.floor(audioCtx.sampleRate * 1.5);
    noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  if (audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}

function playNoiseBurst(ctx, t, dur, filterType, freqStart, freqEnd, q, peakGain) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer;
  const flt = ctx.createBiquadFilter();
  flt.type = filterType;
  flt.Q.setValueAtTime(q, t);
  flt.frequency.setValueAtTime(Math.max(40, freqStart), t);
  flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur);

  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peakGain, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  src.connect(flt);
  flt.connect(g);
  g.connect(masterOut);
  src.start(t);
  src.stop(t + dur + 0.02);
}

function playOscPunch(ctx, t, dur, type, fStart, fEnd, peakGain) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(fStart, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(18, fEnd), t + dur);

  const g = ctx.createGain();
  g.gain.setValueAtTime(peakGain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

  osc.connect(g);
  g.connect(masterOut);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

export function playGunSound(weaponId, styleOverride) {
  try {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const style = styleOverride || getStyleFn();
    const isSup = style === "suppressed";
    const isHeavy = style === "heavy";
    const bassBoost = isHeavy ? 1.45 : (isSup ? 0.55 : 1);
    const freqScale = isSup ? 0.52 : (isHeavy ? 0.78 : 1);
    const tailScale = isSup ? 0.6 : (isHeavy ? 1.38 : 1);

    if (weaponId === "pistol") {
      playNoiseBurst(ctx, t, 0.095 * tailScale, "bandpass", 2400 * freqScale, 620 * freqScale, isSup ? 1.4 : 0.7, isSup ? 0.24 : 0.42);
      playOscPunch(ctx, t, 0.075, "triangle", 250 * freqScale, 68, 0.28 * bassBoost);
      if (isSup) playOscPunch(ctx, t + 0.025, 0.025, "square", 950, 420, 0.07);
    } else if (weaponId === "smg") {
      playNoiseBurst(ctx, t, 0.062 * tailScale, "bandpass", 1550 * freqScale, 460 * freqScale, isSup ? 1.6 : 0.9, isSup ? 0.18 : 0.28);
      playOscPunch(ctx, t, 0.052, "triangle", 190 * freqScale, 58, 0.2 * bassBoost);
    } else if (weaponId === "rifle") {
      playNoiseBurst(ctx, t, 0.16 * tailScale, "lowpass", 3600 * freqScale, 380 * freqScale, 0.6, isSup ? 0.26 : 0.52);
      playNoiseBurst(ctx, t, 0.045, "highpass", isSup ? 900 : 1800, 900, 0.8, isSup ? 0.08 : 0.22);
      playOscPunch(ctx, t, 0.11, "sawtooth", 175 * freqScale, 42, 0.3 * bassBoost);
    } else if (weaponId === "lmg") {
      playNoiseBurst(ctx, t, 0.2 * tailScale, "lowpass", 2500 * freqScale, 260 * freqScale, 0.7, isSup ? 0.28 : 0.58);
      playOscPunch(ctx, t, 0.13, "sawtooth", 142 * freqScale, 32, 0.36 * bassBoost);
      playOscPunch(ctx, t + 0.015, 0.035, "square", 720, 260, 0.09);
    } else if (weaponId === "sniper") {
      playNoiseBurst(ctx, t, 0.42 * tailScale, "lowpass", 4600 * freqScale, 170, 0.5, isSup ? 0.35 : 0.78);
      playOscPunch(ctx, t, 0.24 * tailScale, "sine", 150, 24, 0.52 * bassBoost);
      playOscPunch(ctx, t, 0.12, "sawtooth", 210 * freqScale, 45, 0.32 * bassBoost);
      if (!isSup) {
        playNoiseBurst(ctx, t + 0.11, 0.26 * tailScale, "bandpass", 920, 240, 0.8, 0.2);
        playNoiseBurst(ctx, t + 0.24, 0.32 * tailScale, "lowpass", 520, 140, 0.7, 0.12);
      }
      playOscPunch(ctx, t + 0.46, 0.03, "triangle", 1150, 620, 0.08);
      playOscPunch(ctx, t + 0.58, 0.035, "triangle", 760, 1320, 0.09);
    } else if (weaponId === "rocket_launch") {
      playOscPunch(ctx, t, 0.16, "sine", 130, 38, 0.42 * bassBoost);
      playNoiseBurst(ctx, t, 0.48, "bandpass", 360, 1350, 1.1, 0.44);
      playNoiseBurst(ctx, t + 0.14, 0.38, "lowpass", 1100, 220, 0.7, 0.28);
    } else if (weaponId === "rocket_boom") {
      playNoiseBurst(ctx, t, 0.75 * tailScale, "lowpass", 1150, 58, 0.6, 0.85);
      playOscPunch(ctx, t, 0.48, "sine", 95, 19, 0.62 * bassBoost);
      playOscPunch(ctx, t, 0.22, "square", 72, 22, 0.22);
    }
  } catch (_) {}
}

export function playTone(type) {
  try {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (type === "throw") playOscPunch(ctx, now, 0.14, "triangle", 340, 140, 0.16);
    else if (type === "flash") {
      playOscPunch(ctx, now, 1.35, "sine", 2850, 2600, 0.24);
      playNoiseBurst(ctx, now, 0.22, "highpass", 1600, 600, 0.6, 0.4);
    } else if (type === "boom") playGunSound("rocket_boom");
    else if (type === "hit") playOscPunch(ctx, now, 0.055, "sine", 980, 720, 0.14);
    else if (type === "tick") playOscPunch(ctx, now, 0.02, "triangle", 640, 480, 0.06);
  } catch (_) {}
}
