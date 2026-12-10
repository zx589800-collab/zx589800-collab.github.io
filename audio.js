// ==========================================================
// GLOBAL AR HUNT v9.0 - 純 Web Audio API 合成戰術音效模組 (audio.js)
// 0 音檔流量 / 支援 寫實・消音・重砲 三風格
// V9.0 新增：霰彈槍聲、75 槍 ID 自動映射、爆頭脆響、裝甲跳彈、戰車主砲音效
// ==========================================================

export const SOUND_STYLES = [
  { id: "tactical",   label: "寫實戰術" },
  { id: "suppressed", label: "消音特戰" },
  { id: "heavy",      label: "重砲震撼" },
];

const STYLE_KEY = "ar_sound_style_v1";
const MUTE_KEY = "ar_sound_muted_v1";

let audioCtx = null;
let noiseBuf = null;
let currentStyle = localStorage.getItem(STYLE_KEY) || "tactical";
let muted = localStorage.getItem(MUTE_KEY) === "1";

if (!SOUND_STYLES.some((s) => s.id === currentStyle)) {
  currentStyle = "tactical";
}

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

function getNoiseBuffer(ctx) {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const len = Math.floor(ctx.sampleRate * 1.2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBuf = buf;
  return buf;
}

export function unlockAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
}

export function getSoundStyle() {
  return currentStyle;
}

export function setSoundStyle(style) {
  if (!SOUND_STYLES.some((s) => s.id === style)) return currentStyle;
  currentStyle = style;
  try { localStorage.setItem(STYLE_KEY, style); } catch (_) {}
  return currentStyle;
}

export function isAudioMuted() {
  return muted;
}

export function setAudioMuted(val) {
  muted = Boolean(val);
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (_) {}
  return muted;
}

function resolveAudioWeaponId(weaponId) {
  if (!weaponId) return "rifle";
  const raw = String(weaponId).trim();
  const low = raw.toLowerCase();
  if (["pistol", "smg", "shotgun", "rifle", "lmg", "sniper", "rocket"].includes(low)) return low;
  if (low === "ar" || low === "assault") return "rifle";
  if (low === "dmr" || low === "sr") return "sniper";
  if (low === "sg" || low === "shg") return "shotgun";
  if (low === "hg" || low === "sidearm") return "pistol";
  if (low === "mg") return "lmg";
  const ch = raw[0]?.toUpperCase();
  if (ch === "P") return "pistol";
  if (ch === "S") return "smg";
  if (ch === "G") return "shotgun";
  if (ch === "A") return "rifle";
  if (ch === "L" || ch === "M") return "lmg";
  if (ch === "D" || ch === "N") return "sniper";
  if (ch === "R") return "rocket";
  return "rifle";
}

// ── 槍枝與火箭合成音效 ──
export function playGunshot(weaponId = "rifle", styleOverride = null) {
  const ctx = getCtx();
  if (!ctx) return;

  const id = resolveAudioWeaponId(weaponId);
  const style = styleOverride || currentStyle;
  const now = ctx.currentTime;

  const isSup = style === "suppressed" && id !== "rocket";
  const isHeavy = style === "heavy";

  const presets = {
    pistol:  { dur: 0.14, freq: 185, endFreq: 55,  noiseCut: 2400, gain: 0.34 },
    smg:     { dur: 0.11, freq: 210, endFreq: 70,  noiseCut: 2800, gain: 0.30 },
    shotgun: { dur: 0.28, freq: 115, endFreq: 32,  noiseCut: 1650, gain: 0.52 },
    rifle:   { dur: 0.17, freq: 160, endFreq: 48,  noiseCut: 2200, gain: 0.38 },
    lmg:     { dur: 0.20, freq: 135, endFreq: 40,  noiseCut: 1900, gain: 0.42 },
    sniper:  { dur: 0.34, freq: 105, endFreq: 28,  noiseCut: 2600, gain: 0.54 },
    rocket:  { dur: 0.48, freq: 92,  endFreq: 26,  noiseCut: 900,  gain: 0.50 },
  };
  const p = presets[id] || presets.rifle;

  const dur = isSup ? p.dur * 0.62 : (isHeavy ? p.dur * 1.25 : p.dur);
  const masterGain = p.gain * (isSup ? 0.55 : (isHeavy ? 1.22 : 1.0));

  // 1) 槍機／火藥低頻衝擊
  const osc = ctx.createOscillator();
  const oscGain = ctx.createGain();
  osc.type = isHeavy ? "sawtooth" : "triangle";
  osc.frequency.setValueAtTime(isSup ? p.freq * 1.35 : (isHeavy ? p.freq * 0.8 : p.freq), now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, p.endFreq), now + dur * 0.75);

  oscGain.gain.setValueAtTime(masterGain * 0.75, now);
  oscGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.85);
  osc.connect(oscGain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + dur);

  // 2) 火藥爆裂白噪音
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = isSup ? "bandpass" : "lowpass";
  filter.frequency.setValueAtTime(isSup ? 1200 : (isHeavy ? p.noiseCut * 0.78 : p.noiseCut), now);
  filter.frequency.exponentialRampToValueAtTime(isSup ? 450 : 280, now + dur);

  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(masterGain, now);
  nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

  src.connect(filter).connect(nGain).connect(ctx.destination);
  src.start(now);
  src.stop(now + dur + 0.02);
}

// ── V9.0 專屬獨立音效函式 ──
export function playHeadshot() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // 清脆鋼盔擊穿「叮！」雙高頻泛音
  [1880, 2760].forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = idx === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(freq, now + idx * 0.022);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.14 + idx * 0.022);
    g.gain.setValueAtTime(0.26, now + idx * 0.022);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16 + idx * 0.022);
    osc.connect(g).connect(ctx.destination);
    osc.start(now + idx * 0.022);
    osc.stop(now + 0.18 + idx * 0.022);
  });
}

export function playRicochet() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // 防爆盾／裝甲跳彈滑音「鏘—」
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
  osc.connect(bp).connect(g).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.21);
}

export function playCannon() {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // 裝甲車／戰車主砲超低頻震波
  const osc = ctx.createOscillator();
  const og = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(88, now);
  osc.frequency.exponentialRampToValueAtTime(22, now + 0.55);
  og.gain.setValueAtTime(0.62, now);
  og.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
  osc.connect(og).connect(ctx.destination);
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
  src.connect(lp).connect(ng).connect(ctx.destination);
  src.start(now);
  src.stop(now + 0.78);
}

// ── 通用戰術回饋音效 ──
export function playTone(type = "hit") {
  if (type === "headshot") { playHeadshot(); return; }
  if (type === "ricochet") { playRicochet(); return; }
  if (type === "cannon")   { playCannon(); return; }

  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  const beep = (freq, dur, vol = 0.2, oscType = "sine", delay = 0, endFreq = null) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = oscType;
    osc.frequency.setValueAtTime(freq, now + delay);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + delay + dur);
    g.gain.setValueAtTime(vol, now + delay);
    g.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
    osc.connect(g).connect(ctx.destination);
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
  } else if (type === "reload") {
    beep(420, 0.05, 0.18, "square", 0, 260);
    beep(620, 0.06, 0.18, "square", 0.11, 840);
  } else if (type === "empty") {
    beep(310, 0.035, 0.16, "square", 0, 180);
  } else if (type === "shield") {
    playRicochet();
  } else if (type === "flash") {
    beep(2450, 0.38, 0.22, "sine", 0, 2100);
  } else if (type === "smoke") {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.setValueAtTime(1800, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    src.connect(hp).connect(g).connect(ctx.destination);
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
